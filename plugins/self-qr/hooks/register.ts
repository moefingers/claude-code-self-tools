// self-qr: a session shows the person a QR code for anything it wants to hand them (a link, most often; text, a Wi-Fi
// network, a contact card, an email or text message to send, a phone number, a place, raw data), and writes a PNG of it
// for a chat. One tool, qr_show, answered at tool.call: it shows only what the session already holds and writes only
// in its own temp folder, so it is answered as self-color's and self-secret's tools are, with no permission prompt.
//
// Where it shows. Decided from the engine's types: a row the plugin places at the end of the transcript ($.ui.place),
// which it draws itself (ui.render, component Placed). Of the surfaces a plugin has, it is the one that holds many lines
// of fixed-width text at any terminal width, stays with the conversation where the person looks, and needs nothing of
// them: a toast goes in seconds, the status line and $.ui.log are one line (a log line dimmed, which spoils the code's
// contrast), and a pane opened unasked waits undrawn below 144 columns. The terminal draws the code in half blocks, two
// rows of modules to a line, with its colours set (black on white), so neither theme inverts it; a terminal narrower
// than the code gets one line saying so instead. An app (desktop, phone, VS Code) draws the same row as an SVG.
//
// The PNG. The engine's $.fs.write writes text only, so the bytes are made here in plain code (stored deflate blocks,
// which need no compressor) and written by a local tool from base64: Windows PowerShell by its known path on Windows,
// /bin/sh with base64 elsewhere. It goes in the plugin's own folder under the OS temp folder, named from the SHA-256
// of its bytes (crypto.subtle), never in the project. png: auto writes one when the session draws on any surface but
// the terminal, or when the engine names none (it can't tell then).
//
// What a code shows stays in this module's memory, never in the host's state, which every plugin can read: a Wi-Fi
// password is in the code. The last ROWS_KEPT are kept; an older row, or one placed before a reload of the plugin,
// draws a line saying so. Every word of the answer is in qr.ts, the password masked in all of it.
import type { EngineInterface, Register, RenderElement, RenderInput } from 'claude-code'
import {
  answerOf,
  base64Of,
  type Call,
  clip,
  type Code,
  codeOf,
  columnsNeeded,
  DARK,
  GONE,
  halfBlocks,
  KINDS,
  LIGHT,
  masked,
  MAX_SCALE,
  DEFAULT_SCALE,
  pngDecision,
  pngFolder,
  pngName,
  pngOf,
  type PngOutcome,
  pngPath,
  posixWrite,
  powershellPath,
  type Request,
  requestOf,
  ROWS_KEPT,
  SECURITIES,
  type Shown,
  SVG_MAX,
  svgOf,
  SYSTEM_ROOT,
  tooNarrow,
  windowsWrite,
  WRITTEN,
} from './qr'
import { configureUpdateCheck, loadUpdateCheck, withUpdateNotice } from './update-check'

const NAME = 'self-qr'
const TOOL = 'mcp__self-qr__qr_show'

/** How long the PNG's writer may take: Windows PowerShell's start comes first. */
const WRITE_MS = 30_000

const DESCRIPTION = [
  "Shows the person a QR code to scan with their phone: a link (the usual), text, a Wi-Fi network, a contact card, an email or a text message to send, a phone number, a place, or raw data. A session can give a link in chat by itself; this is for the person's phone.",
  "In a terminal it draws the code as a row at the end of the transcript, black on white whatever the theme, so you needn't repeat it; an app draws the same row as a picture.",
  'For a chat (the desktop app, the web, or the phone through Remote Control) it also writes a PNG to a temp folder and gives its path: send that file to the person with your file-sending tool (SendUserFile). png: auto (the default) decides from where the session draws; always or never say.',
  'kind and its fields: url {url, with its scheme}; text {text}; wifi {ssid, security WPA, WEP or nopass, hidden, password}; contact {name, and any of phone, email, org, title, url, address, note}; email {to, subject, body}; sms {number, body}; tel {number}; geo {lat, lon}; raw {data, encoded as given}.',
  `Options: ecc L, M, Q or H (M by default; L holds the most), label (a caption shown with the code, never encoded), scale (the PNG's pixels per module, ${DEFAULT_SCALE} by default, ${MAX_SCALE} at most).`,
  'A Wi-Fi password is never shown back, but the code carries it to anyone who scans it or receives the PNG.',
  "It answers at once and queues nothing for the turn's end.",
].join(' ')

const SUBAGENT = "A subagent can't show the person a QR code: return what to encode in your result, and the main session shows it."

/** A shown code, as its row draws it. */
type Row = {
  readonly grid: Code['grid']
  /** What the code holds, in a few words, the password masked: an app's description of the picture. */
  readonly alt: string
  readonly label?: string
  /** The PNG's path, when one was written: the narrow terminal's line names it. */
  readonly png?: string
}

/** The shown codes by row id, oldest first. */
const rows = new Map<string, Row>()

function keep(id: string, row: Row): void {
  rows.set(id, row)
  for (const oldest of rows.keys()) {
    if (rows.size <= ROWS_KEPT) break
    rows.delete(oldest)
  }
}

/** Why something failed, as one line. */
function why(err: unknown): string {
  const said = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim().slice(0, 300)
  return said === '' ? 'no reason given' : said
}

/**
 * A variable of this process's environment, or undefined when unset or unreadable. `read` is the engine's read with
 * the variable's name written out: the engine lists the variables a module reads by the literal names at its call sites.
 */
async function env(read: () => Promise<string | undefined>): Promise<string | undefined> {
  try {
    return await read()
  } catch {
    return undefined
  }
}

/** The surfaces the session draws on, as the engine says; undefined when it can't be read. */
async function surfacesOf($: EngineInterface): Promise<readonly string[] | undefined> {
  try {
    return await $.session.surfaces()
  } catch {
    return undefined
  }
}

/** Whether the session runs on Windows: the engine's platform, else Windows' own variable. */
async function isWindowsOf($: EngineInterface): Promise<boolean> {
  let platform: string | undefined
  try {
    platform = (await $.session.info()).platform
  } catch {
    // Read from the environment below.
  }
  if (platform === 'windows') return true
  if (platform !== undefined && platform !== 'unknown') return false
  return (await env(() => $.env.get('OS'))) === 'Windows_NT'
}

/** The first line of a writer's error output, at most 200 characters, or nothing. */
function errorSaid(stderr: string): string {
  const line = stderr.split(/\r?\n/).map(l => l.trim()).find(l => l !== '' && !l.startsWith('#< CLIXML'))
  return line === undefined ? '' : `: ${clip(line.replace(/<[^>]*>/g, ' ').replace(/_x000D__x000A_/g, ' '), 200)}`
}

/** Writes the code's PNG in the plugin's temp folder: where it went, or why it didn't. Never throws. */
async function writePng($: EngineInterface, request: Request, code: Code, chats: readonly string[]): Promise<PngOutcome> {
  try {
    const isWindows = await isWindowsOf($)
    const folder = pngFolder(isWindows, {
      TEMP: await env(() => $.env.get('TEMP')),
      TMP: await env(() => $.env.get('TMP')),
      TMPDIR: await env(() => $.env.get('TMPDIR')),
    })
    if (typeof folder !== 'string') return { kind: 'failed', why: folder.refusal }
    const bytes = pngOf(code.grid, request.scale)
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
    const path = pngPath(folder, pngName([...digest].map(b => b.toString(16).padStart(2, '0')).join('')), isWindows)
    let call: Call
    if (isWindows) {
      const root = await env(() => $.env.get('SystemRoot'))
      if (root === undefined || !SYSTEM_ROOT.test(root)) return { kind: 'failed', why: `Windows PowerShell can't be found by its known path: SystemRoot reads ${JSON.stringify(root ?? '')}` }
      call = windowsWrite(powershellPath(root), folder, path, base64Of(bytes))
    } else {
      call = posixWrite(folder, path, base64Of(bytes))
    }
    const run = await $.process.run(call.argv, { stdin: call.stdin, timeoutMs: WRITE_MS })
    if (run.exitCode !== 0 || !run.stdout.includes(WRITTEN)) return { kind: 'failed', why: `its writer exited ${run.exitCode}${errorSaid(run.stderr)}` }
    return { kind: 'written', path, side: code.grid.length * request.scale, scale: request.scale, chats }
  } catch (err) {
    return { kind: 'failed', why: `its writer didn't run (${why(err)})` }
  }
}

/** Places the code's row at the end of the transcript: shown, or why not. Never throws. */
async function place($: EngineInterface, row: Row): Promise<Shown> {
  const id = `qr-${crypto.randomUUID()}`
  keep(id, row)
  try {
    const placed = await $.ui.place({ id })
    if (placed.isPlaced) return { placed: true }
    // A row that stands for a surface yet to attach is drawn when one does; with none, nothing will draw it.
    if (placed.requestId === undefined) rows.delete(id)
    return { placed: false, why: `no surface draws it now (${clip(placed.reason, 200)})` }
  } catch (err) {
    rows.delete(id)
    return { placed: false, why: `its row couldn't be placed (${why(err)})` }
  }
}

/** Shows the code, writes its PNG when one is wanted, and answers. */
async function show($: EngineInterface, request: Request, code: Code): Promise<string> {
  const surfaces = request.png === 'never' ? [] : await surfacesOf($)
  const decided = pngDecision(request.png, surfaces)
  const png: PngOutcome = decided.write ? await writePng($, request, code, decided.chats) : { kind: 'skipped', why: decided.why }
  const shown = await place($, {
    grid: code.grid,
    alt: request.summary,
    ...(request.label === undefined ? {} : { label: request.label }),
    ...(png.kind === 'written' ? { png: png.path } : {}),
  })
  return answerOf(request, code, shown, png)
}

/**
 * The row's drawing: on the terminal, the half blocks in black on white and the caption, or a line when the code is
 * gone or wider than the terminal; in an app, the code as an SVG and the caption. Undefined on a surface it doesn't
 * know, which draws nothing of it.
 */
function drawRow($: EngineInterface, e: RenderInput<'Placed'>): RenderElement | undefined {
  const row = rows.get(e.props.id)
  if (e.surface === 'terminal') {
    const { Box, Text } = $.ui.resolve(e)
    if (row === undefined) return Text({ dimColor: true, children: GONE })
    const needed = columnsNeeded(row.grid)
    const columns = e.viewport?.columns
    if (columns !== undefined && needed > columns) return Text({ children: tooNarrow(needed, columns, row.png) })
    const code = halfBlocks(row.grid).map(line => Text({ color: DARK, backgroundColor: LIGHT, children: line }))
    return Box({ flexDirection: 'column', children: row.label === undefined ? code : [...code, Text({ children: row.label })] })
  }
  if (e.surface === 'desktop' || e.surface === 'mobile' || e.surface === 'vscode') {
    const { Box, Text, Svg } = $.ui.resolve(e)
    if (row === undefined) return Text({ dimColor: true, children: GONE })
    const source = svgOf(row.grid)
    const caption = row.label === undefined ? [] : [Text({ children: row.label })]
    if (source.length > SVG_MAX) return Box({ flexDirection: 'column', children: [Text({ children: `QR code: ${row.alt}. Too large to draw here: the PNG is the form to scan.` }), ...caption] })
    const side = Math.min(480, Math.max(200, row.grid.length * 4))
    return Box({ flexDirection: 'column', children: [Svg({ source, alt: `QR code: ${row.alt}`, width: side, height: side }), ...caption] })
  }
  return undefined
}

export const register: Register = (on, options) => {
  configureUpdateCheck(NAME, options)

  // First, so it is outermost on this plugin's tools: it sees each answer, and adds the update
  // notice when one is due. It never waits on the check; see update-check.ts.
  on('tool.call', { tool: /^mcp__self-qr__/ }, async ($, e, next) => withUpdateNotice($, e, await next(e))).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.tool.register({
      name: 'qr_show',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: [...KINDS], description: 'What the code is: url, text, wifi, contact, email, sms, tel, geo or raw. Each takes its own fields.' },
          url: { type: 'string', description: 'kind url: the link, with its scheme (https://example.com/page, or any other scheme). kind contact: a link on the card.' },
          text: { type: 'string', description: 'kind text: the text.' },
          ssid: { type: 'string', description: "kind wifi: the network's name." },
          security: { type: 'string', enum: [...SECURITIES], description: 'kind wifi: WPA (WPA2 and WPA3 too), WEP or nopass; WPA when a password is given, else nopass.' },
          hidden: { type: 'boolean', description: 'kind wifi: true when the network hides its name.' },
          password: { type: 'string', description: "kind wifi: the network's password. Never shown back; the code itself carries it." },
          name: { type: 'string', description: "kind contact: the person's or the place's name." },
          phone: { type: 'string', description: 'kind contact: a phone number.' },
          email: { type: 'string', description: 'kind contact: an email address.' },
          org: { type: 'string', description: 'kind contact: the organization.' },
          title: { type: 'string', description: 'kind contact: the job title.' },
          address: { type: 'string', description: 'kind contact: the postal address, on one line or several.' },
          note: { type: 'string', description: 'kind contact: a note.' },
          to: { type: 'string', description: 'kind email: the address to write to; several separated by commas.' },
          subject: { type: 'string', description: "kind email: the message's subject." },
          body: { type: 'string', description: "kind email or sms: the message's text." },
          number: { type: 'string', description: 'kind sms or tel: the phone number, with an optional leading +.' },
          lat: { type: 'number', description: 'kind geo: latitude, from -90 to 90.' },
          lon: { type: 'number', description: 'kind geo: longitude, from -180 to 180.' },
          data: { type: 'string', description: 'kind raw: the text to encode, exactly as given.' },
          ecc: { type: 'string', enum: ['L', 'M', 'Q', 'H'], description: 'Error correction: L (holds the most), M (the default, suits a screen), Q, H.' },
          label: { type: 'string', description: 'A short caption shown with the code, never encoded.' },
          png: { type: 'string', enum: ['auto', 'always', 'never'], description: 'auto (the default): a PNG when the session draws on any surface but the terminal, or the engine names none. always or never say.' },
          scale: { type: 'integer', minimum: 1, maximum: MAX_SCALE, description: `The PNG's pixels per module (${DEFAULT_SCALE} by default).` },
        },
        required: ['kind'],
        additionalProperties: false,
      },
      isDeferred: true,
    })
    loadUpdateCheck($)
    return started
  })

  on('tool.call', { tool: TOOL }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: SUBAGENT }
    const request = requestOf(e as unknown as Readonly<Record<string, unknown>>)
    if ('refusal' in request) return { deny: request.refusal }
    const code = codeOf(request.payload, request.ecc)
    if ('refusal' in code) return { deny: masked(code.refusal, request.secret) }
    return { result: await show($, request, code) }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'self-qr: showing the QR code failed; nothing was shown.' }))

  // The rows this plugin placed: every plugin's hook hears every row, so another's is passed on.
  on('ui.render', { component: 'Placed' }, ($, e, next) => {
    if (e.component !== 'Placed' || e.props.plugin !== NAME) return next(e)
    return drawRow($, e) ?? next(e)
  }).catch(($, e, next) => next(e))
}
