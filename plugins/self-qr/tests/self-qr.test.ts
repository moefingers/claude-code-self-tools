// self-qr's tests: each kind's text and its escaping, the refusals, a known code compared whole, the terminal's half
// blocks and their colours, an app's picture, the PNG's bytes, where the PNG goes and when, and the Wi-Fi password never
// shown back. The machine is stood in: no process runs and no file is written here. scripts/self-qr.test.mjs inflates the
// PNG's stream with Node's zlib and checks the vendored encoder against its recorded hash.
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import {
  adler32,
  answerOf,
  base64Of,
  BLOCKS,
  CAPACITY,
  capacitySaid,
  clip,
  codeOf,
  columnsNeeded,
  coordinate,
  crc32,
  DARK,
  ECCS,
  encodeCommand,
  GONE,
  geoText,
  halfBlocks,
  LIGHT,
  literal,
  mailtoText,
  masked,
  modeOf,
  PNG_SIGNATURE,
  pngDecision,
  pngFolder,
  pngName,
  pngOf,
  POSIX_SCRIPT,
  QUIET,
  requestOf,
  rowsOf,
  shown,
  smsText,
  STDIN_BOOTSTRAP,
  svgOf,
  telText,
  tooNarrow,
  utf8Length,
  vcardEscape,
  vcardText,
  wifiEscape,
  wifiText,
  zlibStored,
} from '../hooks/qr'

const TOOL = 'mcp__self-qr__qr_show'
const NOW = Date.UTC(2026, 11, 7)
const TEMP = 'C:\\Users\\u\\AppData\\Local\\Temp'
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const URL_TEXT = 'https://example.com/qr'

/**
 * The code for URL_TEXT at error correction M, as the vendored encoder made it in a probe (version 2, mask 6), without
 * its quiet zone: 1 dark, 0 light. A change to the encoder, the options or the quiet zone shows here row by row.
 */
const KNOWN = [
  '1111111010110010001111111',
  '1000001011001000101000001',
  '1011101010000110101011101',
  '1011101001011100101011101',
  '1011101010100110101011101',
  '1000001000111010101000001',
  '1111111010101010101111111',
  '0000000000010101100000000',
  '1001111110001000110010111',
  '1000000110001111110111110',
  '0010011011000101110111001',
  '0100110110010010011101111',
  '1111001000000001101100001',
  '1111010000101101100010010',
  '1111001100100101101011111',
  '1000100001101000011101101',
  '1000101011011100111110110',
  '0000000011010010100010110',
  '1111111011101010101010001',
  '1000001011110111100010000',
  '1011101011010101111110011',
  '1011101011001110111000011',
  '1011101000110101010011111',
  '1000001000111101000110111',
  '1111111010011100101001001',
]

/** The known code with its quiet zone: QUIET light rows above and below, QUIET light modules either side. */
const KNOWN_GRID = (() => {
  const blank = '0'.repeat(KNOWN.length + 2 * QUIET)
  const pad = '0'.repeat(QUIET)
  return [...Array<string>(QUIET).fill(blank), ...KNOWN.map(row => `${pad}${row}${pad}`), ...Array<string>(QUIET).fill(blank)]
})()

/** Every row of two tables that differs, by its index: a whole-table comparison that names each difference. */
function differences(expected: readonly string[], actual: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < Math.max(expected.length, actual.length); i += 1) {
    if (expected[i] !== actual[i]) out.push(`row ${i}: expected ${expected[i] ?? '(none)'}, got ${actual[i] ?? '(none)'}`)
  }
  return out
}

/** Standard base64 back to bytes. */
function fromBase64(text: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '')
  const out: number[] = []
  for (let i = 0; i < clean.length; i += 4) {
    const n = [0, 1, 2, 3].map(k => alphabet.indexOf(clean[i + k] ?? 'A'))
    const v = ((n[0] ?? 0) << 18) | ((n[1] ?? 0) << 12) | ((n[2] ?? 0) << 6) | (n[3] ?? 0)
    out.push((v >> 16) & 0xff)
    if (i + 2 < clean.length) out.push((v >> 8) & 0xff)
    if (i + 3 < clean.length) out.push(v & 0xff)
  }
  return Uint8Array.from(out)
}

const ascii = (text: string): Uint8Array => Uint8Array.from([...text].map(c => c.charCodeAt(0)))

/** A PNG's chunks, each with its type, data and stored CRC. */
function chunksOf(png: Uint8Array): { type: string; data: Uint8Array; crc: number; start: number }[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const out: { type: string; data: Uint8Array; crc: number; start: number }[] = []
  let at = 8
  while (at < png.length) {
    const length = view.getUint32(at)
    out.push({ type: String.fromCharCode(...png.subarray(at + 4, at + 8)), data: png.subarray(at + 8, at + 8 + length), crc: view.getUint32(at + 8 + length), start: at })
    at += 12 + length
  }
  return out
}

/** A zlib stream of stored deflate blocks, read back by hand: its bytes, or why it isn't one. */
function inflateStored(stream: Uint8Array): Uint8Array | string {
  if (stream[0] !== 0x78 || ((0x78 << 8) | (stream[1] ?? 0)) % 31 !== 0) return 'not a zlib header'
  const out: number[] = []
  let at = 2
  for (;;) {
    const head = stream[at] ?? 0xff
    if ((head & 0b110) !== 0) return `block at ${at} is not stored`
    const length = (stream[at + 1] ?? 0) | ((stream[at + 2] ?? 0) << 8)
    const complement = (stream[at + 3] ?? 0) | ((stream[at + 4] ?? 0) << 8)
    if ((length ^ 0xffff) !== complement) return `block at ${at}: length and its complement disagree`
    out.push(...stream.subarray(at + 5, at + 5 + length))
    at += 5 + length
    if ((head & 1) === 1) break
  }
  const bytes = Uint8Array.from(out)
  const sum = ((stream[at] ?? 0) * 2 ** 24) + ((stream[at + 1] ?? 0) << 16) + ((stream[at + 2] ?? 0) << 8) + (stream[at + 3] ?? 0)
  if (sum !== adler32(bytes)) return 'Adler-32 differs'
  if (at + 4 !== stream.length) return 'bytes after the checksum'
  return bytes
}

/** Every pixel of a 1-bit PNG's scanlines against the grid at `scale`: each one that differs (at most 10 named). */
function pixelDifferences(lines: Uint8Array, grid: readonly string[], scale: number): string[] {
  const side = grid.length * scale
  const stride = Math.ceil(side / 8)
  const out: string[] = []
  if (lines.length !== (stride + 1) * side) return [`${lines.length} bytes of scanlines, not ${(stride + 1) * side}`]
  for (let y = 0; y < side; y += 1) {
    if (lines[y * (stride + 1)] !== 0) out.push(`row ${y}: filter ${lines[y * (stride + 1)]}`)
    for (let x = 0; x < side; x += 1) {
      const bit = ((lines[y * (stride + 1) + 1 + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1
      const isDark = grid[Math.floor(y / scale)]?.[Math.floor(x / scale)] === '1'
      if ((bit === 0) !== isDark) out.push(`pixel ${x},${y}: ${bit === 0 ? 'black' : 'white'}`)
    }
  }
  return out.slice(0, 10)
}

type World = {
  platform?: 'windows' | 'linux' | 'macos'
  surfaces?: readonly ('terminal' | 'desktop' | 'mobile' | 'vscode')[] | 'fails'
  env?: Record<string, string>
  /** What the writer does: write (the default), exit 1 with an error, or never start. */
  writer?: 'writes' | 'fails' | 'throws'
  /** What placing the row answers: placed (the default), no surface, or a failure. */
  place?: 'placed' | 'no surface' | 'fails'
}

/** The engine beneath the plugin, and what the plugin ran, placed, registered and told. */
function engine(on: On, world: World = {}) {
  const runs: { argv: string[]; stdin: string }[] = []
  const placed: string[] = []
  const toasts: string[] = []
  const registered: { name: string; description: string; inputSchema: unknown; isDeferred: unknown }[] = []
  const isWindows = (world.platform ?? 'windows') === 'windows'
  mock.env(on, world.env ?? (isWindows ? { OS: 'Windows_NT', SystemRoot: 'C:\\Windows', TEMP } : {}))
  mock.clock(on, { now: NOW })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: world.platform ?? ('windows' as const), isHosted: false } }))
  on('session.surfaces', () => (world.surfaces === 'fails' ? { deny: 'no answer' } : { value: world.surfaces ?? (['terminal'] as const) }))
  on('tool.register', (_, e) => {
    registered.push({ name: e.name, description: String(e.description), inputSchema: e.inputSchema, isDeferred: e.isDeferred })
    return { value: { tool: `mcp__self-qr__${e.name}` } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('ui.place', (_, e) => {
    placed.push(e.id)
    if (world.place === 'fails') return { deny: 'the transcript is gone' }
    if (world.place === 'no surface') return { value: { isPlaced: false as const, reason: 'no-surface: nothing is attached' } }
    return { value: { isPlaced: true as const, requestId: e.id } }
  })
  on('process.run', (_, e) => {
    runs.push({ argv: [...e.argv], stdin: String(e.init?.stdin ?? '') })
    if (world.writer === 'throws') return { deny: 'the command could not start' }
    if (world.writer === 'fails') return { value: { exitCode: 1, stdout: '', stderr: 'Access to the path is denied.\r\n', isStdoutTruncated: false, isStderrTruncated: false } }
    return { value: { exitCode: 0, stdout: 'written\r\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { runs, placed, toasts, registered }
}

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
const VIEW = { columns: 120, rows: 40 } as const

/** A call's answer as text; it must not be refused. */
async function call($: Engine, input: Record<string, unknown>): Promise<string> {
  const done = await $.tool.call({ tool: TOOL, ...input })
  expect(done.deny).toBeUndefined()
  return String(done.result)
}

/** A call that must be refused: its words. */
async function refused($: Engine, input: Record<string, unknown>): Promise<string> {
  const done = await $.tool.call({ tool: TOOL, ...input })
  expect(done.result).toBeUndefined()
  return String(done.deny)
}

/** The bytes a run's writer was handed: from the Windows script's base64 literal, or from standard input elsewhere. */
function writtenBytes(run: { argv: string[]; stdin: string }): Uint8Array {
  const literalBase64 = /FromBase64String\('([A-Za-z0-9+/=]*)'\)/.exec(run.stdin)?.[1]
  return fromBase64(literalBase64 ?? run.stdin)
}

// ---------------------------------------------------------------------------------------------
// Each kind's text.

test('url and text: the link trimmed, any scheme; text as given', () => {
  const url = requestOf({ kind: 'url', url: '  https://example.com/a?b=c#d  ' })
  expect('refusal' in url ? url.refusal : url.payload).toBe('https://example.com/a?b=c#d')
  for (const link of ['http://example.com', 'tel:+15550100', 'mailto:ada@example.com', 'ftp://example.com/x']) {
    const r = requestOf({ kind: 'url', url: link })
    expect('refusal' in r ? r.refusal : r.payload).toBe(link)
  }
  const text = requestOf({ kind: 'text', text: ' two\nlines ' })
  expect('refusal' in text ? text.refusal : text.payload).toBe(' two\nlines ')
  const raw = requestOf({ kind: 'raw', data: 'BEGIN:VEVENT\r\nEND:VEVENT' })
  expect('refusal' in raw ? raw.refusal : raw.payload).toBe('BEGIN:VEVENT\r\nEND:VEVENT')
})

test('wifi: WIFI:T:...;S:...;P:...;H:...;; with \\ ; , : and " escaped, no P for an open network, H only when hidden', () => {
  expect(wifiEscape('a\\b;c,d:e"f')).toBe('a\\\\b\\;c\\,d\\:e\\"f')
  expect(wifiText('Home', 'WPA', 'pass word', false)).toBe('WIFI:T:WPA;S:Home;P:pass word;;')
  expect(wifiText('Cafe;Guest', 'WEP', 'k:e,y"\\', true)).toBe('WIFI:T:WEP;S:Cafe\\;Guest;P:k\\:e\\,y\\"\\\\;H:true;;')
  expect(wifiText('Open', 'nopass', undefined, false)).toBe('WIFI:T:nopass;S:Open;;')
  const asked = (input: Record<string, unknown>) => {
    const r = requestOf({ kind: 'wifi', ...input })
    return 'refusal' in r ? r.refusal : r.payload
  }
  // WPA when a password is given, nopass when none.
  expect(asked({ ssid: 'Home', password: 'p' })).toBe('WIFI:T:WPA;S:Home;P:p;;')
  expect(asked({ ssid: 'Home' })).toBe('WIFI:T:nopass;S:Home;;')
  expect(asked({ ssid: 'Home', password: '' })).toBe('WIFI:T:nopass;S:Home;;')
  expect(asked({ ssid: 'Home', security: 'WEP', password: 'p', hidden: true })).toBe('WIFI:T:WEP;S:Home;P:p;H:true;;')
  expect(asked({ ssid: 'Home', security: 'WPA' })).toBe('security WPA needs `password`; an open network is security nopass.')
  expect(asked({ ssid: 'Home', security: 'nopass', password: 'p' })).toBe('security nopass takes no `password`: leave it out, or say WPA or WEP.')
  expect(asked({ ssid: 'Home', security: 'WPA3', password: 'p' })).toBe('`security` must be WPA, WEP or nopass.')
  expect(asked({ ssid: 'Home', hidden: 'yes' })).toBe('`hidden` must be true or false.')
})

test('contact: a vCard 3.0, CRLF lines, text values escaped, empty fields left out', () => {
  expect(vcardEscape('a\\b;c,d\r\ne\nf\rg')).toBe('a\\\\b\\;c\\,d\\ne\\nf\\ng')
  expect(vcardText({ name: 'Ada Example' })).toBe(['BEGIN:VCARD', 'VERSION:3.0', 'N:;Ada Example;;;', 'FN:Ada Example', 'END:VCARD'].join('\r\n'))
  const r = requestOf({
    kind: 'contact',
    name: 'Ada Example, PhD',
    phone: '+1 555 0100',
    email: 'ada@example.com',
    org: 'Example; Inc',
    title: '',
    url: 'https://example.com/ada',
    address: '1 Example Way\nSpringfield',
    note: 'back\\slash',
  })
  expect('refusal' in r ? r.refusal : r.payload).toBe(
    [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:;Ada Example\\, PhD;;;',
      'FN:Ada Example\\, PhD',
      'ORG:Example\\; Inc',
      'TEL:+15550100',
      'EMAIL:ada@example.com',
      'URL:https://example.com/ada',
      'ADR:;;1 Example Way\\nSpringfield;;;;',
      'NOTE:back\\\\slash',
      'END:VCARD',
    ].join('\r\n'),
  )
  expect('refusal' in r ? r.refusal : r.summary).toBe('a contact card (vCard 3.0) for Ada Example, PhD, with phone, email, org, url, address and note')
  const badPhone = requestOf({ kind: 'contact', name: 'Ada', phone: 'call me' })
  expect('refusal' in badPhone ? badPhone.refusal : '').toBe('`phone` must be a phone number: digits, an optional leading +, and - ( ) . or spaces.')
  const badUrl = requestOf({ kind: 'contact', name: 'Ada', url: 'example.com/ada' })
  expect('refusal' in badUrl ? badUrl.refusal : '').toBe('`url` must be a whole link with its scheme and no spaces, such as https://example.com.')
})

test('email: mailto with each address kept and the subject and body percent-encoded, line breaks as CRLF', () => {
  expect(mailtoText(['ada@example.com'], undefined, undefined)).toBe('mailto:ada@example.com')
  expect(mailtoText(['ada@example.com', 'bob+x@example.com'], 'Hi & bye?', 'one\ntwo 100%')).toBe('mailto:ada@example.com,bob%2Bx@example.com?subject=Hi%20%26%20bye%3F&body=one%0D%0Atwo%20100%25')
  const r = requestOf({ kind: 'email', to: ' ada@example.com , bob@example.com ', subject: '', body: 'x' })
  expect('refusal' in r ? r.refusal : r.payload).toBe('mailto:ada@example.com,bob@example.com?body=x')
  for (const to of ['ada', 'ada@example.com bob@example.com', ',', 'a@b@c']) {
    const bad = requestOf({ kind: 'email', to })
    expect('refusal' in bad ? bad.refusal : to).toBe('`to` must be one or more email addresses, separated by commas.')
  }
})

test('sms, tel and geo: SMSTO:, tel: and geo:, numbers without their spaces, coordinates without an exponent', () => {
  expect(smsText('+1 555 0100', 'Hi: there')).toBe('SMSTO:+15550100:Hi: there')
  expect(smsText('555-0100', undefined)).toBe('SMSTO:555-0100')
  expect(telText('+1 (555) 010-0199')).toBe('tel:+1(555)010-0199')
  expect(geoText(40.7128, -74.006)).toBe('geo:40.7128,-74.006')
  expect([coordinate(1e-7), coordinate(-0), coordinate(90), coordinate(-12.3456789012)]).toEqual(['0.0000001', '0', '90', '-12.3456789'])
  const sms = requestOf({ kind: 'sms', number: '555 0100', body: '' })
  expect('refusal' in sms ? sms.refusal : sms.payload).toBe('SMSTO:5550100')
  for (const number of ['tel:555', 'abc', '+', '555#1']) {
    const bad = requestOf({ kind: 'tel', number })
    expect('refusal' in bad ? bad.refusal : number).toBe('`number` must be a phone number: digits, an optional leading +, and - ( ) . or spaces.')
  }
  const lat = requestOf({ kind: 'geo', lat: 91, lon: 0 })
  expect('refusal' in lat ? lat.refusal : '').toBe('`lat` must be a latitude, from -90 to 90.')
  const lon = requestOf({ kind: 'geo', lat: 0, lon: -180.5 })
  expect('refusal' in lon ? lon.refusal : '').toBe('`lon` must be a longitude, from -180 to 180.')
  const text = requestOf({ kind: 'geo', lat: '1', lon: 2 })
  expect('refusal' in text ? text.refusal : '').toBe('`lat` must be a number.')
})

test('the plain refusals: a kind, a field of another kind, a missing field, empty data, an option', () => {
  const said = (input: Record<string, unknown>) => {
    const r = requestOf(input)
    return 'refusal' in r ? r.refusal : 'not refused'
  }
  expect(said({})).toBe('`kind` must be one of: url, text, wifi, contact, email, sms, tel, geo or raw.')
  expect(said({ kind: 'link' })).toBe('`kind` must be one of: url, text, wifi, contact, email, sms, tel, geo or raw.')
  expect(said({ kind: 'url', url: 'https://example.com', ssid: 'x' })).toBe("kind url takes `url`; `ssid` isn't one of its fields.")
  expect(said({ kind: 'geo', lat: 1, lon: 2, text: 'x', data: 'y' })).toBe("kind geo takes `lat` and `lon`; `text` and `data` aren't among its fields.")
  expect(said({ kind: 'wifi' })).toBe('kind wifi needs `ssid`.')
  expect(said({ kind: 'geo', lat: 1 })).toBe('kind geo needs `lon`.')
  expect(said({ kind: 'url', url: '' })).toBe('`url` is empty: there is nothing to encode. Give the link.')
  expect(said({ kind: 'text', text: ' \n ' })).toBe('`text` is empty: there is nothing to encode. Give the text.')
  expect(said({ kind: 'raw', data: '' })).toBe('`data` is empty: there is nothing to encode. Give the data.')
  expect(said({ kind: 'contact', name: '  ' })).toBe("`name` is empty: there is nothing to encode. Give the contact's name.")
  expect(said({ kind: 'text', text: 7 })).toBe('`text` must be text.')
  expect(said({ kind: 'url', url: 'example.com' })).toBe('`url` must be a whole link with its scheme and no spaces, such as https://example.com/page (a bare example.com scans as text: use kind text for that).')
  expect(said({ kind: 'url', url: 'https://example.com/a b' })).toBe('`url` must be a whole link with its scheme and no spaces, such as https://example.com/page (a bare example.com scans as text: use kind text for that).')
  expect(said({ kind: 'text', text: 'x', ecc: 'm' })).toBe('`ecc` must be L, M, Q or H (M, the default, suits a screen).')
  expect(said({ kind: 'text', text: 'x', png: 'yes' })).toBe('`png` must be auto (the default), always or never.')
  for (const scale of [0, 17, 2.5, '8']) expect(said({ kind: 'text', text: 'x', scale })).toBe('`scale` must be a whole number of pixels per module, from 1 to 16 (8 by default).')
  expect(said({ kind: 'text', text: 'x', label: 3 })).toBe('`label` must be text.')
  // The engine's own keys ride along with a call and are no field.
  expect(said({ kind: 'text', text: 'x', tool: TOOL, tool_use_id: 't1', requestMeta: {} })).toBe('not refused')
})

test('options: M by default, a caption on one line and cut at 80 characters, never part of the text encoded', () => {
  const r = requestOf({ kind: 'text', text: 'x', label: ` a\n caption ${'y'.repeat(100)} ` })
  if ('refusal' in r) throw new Error(r.refusal)
  expect([r.ecc, r.png, r.scale, r.payload]).toEqual(['M', 'auto', 8, 'x'])
  expect(r.label).toBe(clip(` a\n caption ${'y'.repeat(100)} `, 80))
  expect(r.label?.length).toBe(80)
  expect(r.label?.startsWith('a caption yyy')).toBe(true)
  expect(r.label?.endsWith('\u2026')).toBe(true)
  const none = requestOf({ kind: 'text', text: 'x', label: '   ' })
  expect('refusal' in none ? none.refusal : none.label).toBeUndefined()
})

// ---------------------------------------------------------------------------------------------
// The code: capacity, a known vector, the half blocks, the SVG.

test('capacity: the most a code holds at each ecc, by mode; one more is refused, naming the limit, a lower ecc and a short link', () => {
  const unit = { numeric: '9', alphanumeric: 'A', byte: 'a' } as const
  for (const ecc of ECCS) {
    for (const mode of ['numeric', 'alphanumeric', 'byte'] as const) {
      const most = CAPACITY[mode][ecc]
      const fits = codeOf(unit[mode].repeat(most), ecc)
      expect('refusal' in fits ? `${mode} ${ecc}: ${fits.refusal}` : fits.version).toBe(40)
      const over = codeOf(unit[mode].repeat(most + 1), ecc)
      expect('refusal' in over ? over.refusal : 'encoded').toBe(capacitySaid(unit[mode].repeat(most + 1), ecc))
    }
  }
  expect(capacitySaid('a'.repeat(2332), 'M')).toBe(
    'Too much for one QR code: 2332 bytes (byte mode), and a QR code holds at most 2331 bytes at ecc M. A lower ecc holds more (L holds 2953 bytes). Or encode a short link to it instead.',
  )
  expect(capacitySaid('1'.repeat(7090), 'L')).toBe('Too much for one QR code: 7090 digits (numeric mode), and a QR code holds at most 7089 digits at ecc L. Or encode a short link to it instead.')
  // UTF-8 counts bytes: a three-byte character costs three.
  expect([utf8Length('a\u00e9\u20ac\u{1F600}'), modeOf('HTTPS://EXAMPLE.COM'), modeOf('0123'), modeOf('a')]).toEqual([10, 'alphanumeric', 'numeric', 'byte'])
  expect(codeOf('\u20ac'.repeat(778), 'M')).toEqual({ refusal: capacitySaid('\u20ac'.repeat(778), 'M') })
  expect(codeOf('a\uD800b', 'M')).toEqual({ refusal: 'The text holds half of a character pair (a lone surrogate), which has no UTF-8 form: nothing to encode it as.' })
})

test('a known vector: the code for a fixed link at M is the probe\'s, whole, with its quiet zone', () => {
  const code = codeOf(URL_TEXT, 'M')
  if ('refusal' in code) throw new Error(code.refusal)
  expect([code.version, code.ecc, code.mask, code.modules, code.grid.length]).toEqual([2, 'M', 6, 25, 33])
  expect(differences(KNOWN_GRID, rowsOf(code.grid))).toEqual([])
})

test('the half blocks: two rows of modules to a line, as wide as the code with its quiet zone, dark where a module is dark', () => {
  const code = codeOf(URL_TEXT, 'M')
  if ('refusal' in code) throw new Error(code.refusal)
  const lines = halfBlocks(code.grid)
  expect(lines).toHaveLength(17)
  expect(lines.every(line => [...line].length === 33)).toBe(true)
  // Each cell read back: its top half the row above, its bottom half the row below (light past the last row).
  const back: string[] = []
  for (let y = 0; y < 34; y += 1) {
    const line = [...(lines[Math.floor(y / 2)] ?? '')]
    back.push(line.map(cell => (y % 2 === 0 ? cell === BLOCKS.both || cell === BLOCKS.top : cell === BLOCKS.both || cell === BLOCKS.bottom) ? '1' : '0').join(''))
  }
  expect(differences([...KNOWN_GRID, '0'.repeat(33)], back)).toEqual([])
  // The quiet zone: two blank lines above, and two below.
  expect([lines[0], lines[1], lines[15], lines[16]]).toEqual(Array(4).fill(' '.repeat(33)))
  expect([DARK, LIGHT]).toEqual(['#000000', '#ffffff'])
})

test('the SVG: one unit per module, a white square under each row\'s dark runs, nothing but vector', () => {
  const svg = svgOf([[false, true, true, false], [true, false, false, true], [false, false, false, false], [true, true, true, true]])
  expect(svg).toBe(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4" shape-rendering="crispEdges"><rect width="4" height="4" fill="#ffffff"/><path fill="#000000" d="M1,0h2v1h-2zM0,1h1v1h-1zM3,1h1v1h-1zM0,3h4v1h-4z"/></svg>',
  )
})

// ---------------------------------------------------------------------------------------------
// The PNG's bytes.

test('the checksums: CRC-32 and Adler-32 on their standard check values', () => {
  expect(crc32(ascii('123456789'))).toBe(0xcbf43926)
  expect(crc32(ascii('IEND'))).toBe(0xae426082)
  expect(adler32(ascii('Wikipedia'))).toBe(0x11e60398)
  expect(adler32(new Uint8Array(0))).toBe(1)
  expect(base64Of(ascii('Man'))).toBe('TWFu')
  expect(base64Of(ascii('Ma'))).toBe('TWE=')
  expect(base64Of(ascii('M'))).toBe('TQ==')
})

test('the stored deflate stream: zlib header, blocks of at most 65535 bytes, the last one final, then the Adler-32', () => {
  const bytes = Uint8Array.from({ length: 70000 }, (_, i) => (i * 7) & 0xff)
  const stream = zlibStored(bytes)
  expect(stream.length).toBe(2 + 2 * 5 + 70000 + 4)
  expect([stream[0], stream[1], stream[2], stream[3], stream[4]]).toEqual([0x78, 0x01, 0, 0xff, 0xff])
  const back = inflateStored(stream)
  expect(typeof back === 'string' ? back : back.length).toBe(70000)
  expect(typeof back === 'string' ? back : back.every((b, i) => b === bytes[i])).toBe(true)
  const empty = inflateStored(zlibStored(new Uint8Array(0)))
  expect(typeof empty === 'string' ? empty : empty.length).toBe(0)
})

test('the PNG: its signature, IHDR (side, 1-bit grayscale), every chunk\'s CRC, and IDAT pixel for pixel against the code', () => {
  const code = codeOf(URL_TEXT, 'M')
  if ('refusal' in code) throw new Error(code.refusal)
  for (const scale of [1, 3, 8]) {
    const png = pngOf(code.grid, scale)
    expect([...png.subarray(0, 8)]).toEqual([...PNG_SIGNATURE])
    expect([...PNG_SIGNATURE]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const chunks = chunksOf(png)
    expect(chunks.map(c => c.type)).toEqual(['IHDR', 'IDAT', 'IEND'])
    expect(chunks.map(c => `${c.type} ${c.crc === crc32(png, c.start + 4, c.start + 8 + c.data.length)}`)).toEqual(['IHDR true', 'IDAT true', 'IEND true'])
    const ihdr = chunks[0]?.data ?? new Uint8Array(0)
    const view = new DataView(ihdr.buffer, ihdr.byteOffset, ihdr.byteLength)
    expect([view.getUint32(0), view.getUint32(4), ihdr[8], ihdr[9], ihdr[10], ihdr[11], ihdr[12]]).toEqual([33 * scale, 33 * scale, 1, 0, 0, 0, 0])
    const lines = inflateStored(chunks[1]?.data ?? new Uint8Array(0))
    if (typeof lines === 'string') throw new Error(lines)
    expect(pixelDifferences(lines, KNOWN_GRID, scale)).toEqual([])
  }
})

test('the PNG\'s name comes from its bytes\' hash, and its folder is the plugin\'s own under the OS temp folder', () => {
  expect(pngName('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef')).toBe('qr-0123456789abcdef.png')
  expect(pngFolder(true, { TEMP: `${TEMP}\\` })).toBe(`${TEMP}\\self-qr`)
  expect(pngFolder(true, { TMP: 'D:\\tmp' })).toBe('D:\\tmp\\self-qr')
  expect(pngFolder(true, {})).toEqual({ refusal: 'neither TEMP nor TMP is set, so there is no temp folder to write it in' })
  expect(pngFolder(true, { TEMP: 'temp' })).toEqual({ refusal: "the temp folder (TEMP) isn't a plain drive-absolute folder" })
  expect(pngFolder(false, {})).toBe('/tmp/self-qr')
  expect(pngFolder(false, { TMPDIR: '/var/folders/xy/T/' })).toBe('/var/folders/xy/T/self-qr')
  expect(pngFolder(false, { TMPDIR: 'relative' })).toEqual({ refusal: "the temp folder (TMPDIR) isn't a plain absolute folder" })
})

test('png: never writes none, always writes one, auto writes one unless the session draws on the terminal alone', () => {
  expect(pngDecision('never', ['desktop'])).toEqual({ write: false, why: 'png: never', chats: [] })
  expect(pngDecision('always', ['terminal'])).toEqual({ write: true, why: 'png: always', chats: [] })
  expect(pngDecision('always', ['terminal', 'mobile'])).toEqual({ write: true, why: 'png: always', chats: ['mobile'] })
  expect(pngDecision('auto', ['terminal'])).toEqual({ write: false, why: 'png: auto, and the session draws on the terminal alone', chats: [] })
  expect(pngDecision('auto', ['terminal', 'mobile', 'desktop'])).toEqual({ write: true, why: 'png: auto, and the session draws on mobile and desktop, where the person reads a chat', chats: ['mobile', 'desktop'] })
  expect(pngDecision('auto', ['vscode'])).toEqual({ write: true, why: 'png: auto, and the session draws on vscode, where the person reads a chat', chats: ['vscode'] })
  const cantTell = { write: true, why: "png: auto, and the engine names no surface this session draws on, so it can't tell where the person reads: written as for always", chats: [] }
  expect(pngDecision('auto', [])).toEqual(cantTell)
  expect(pngDecision('auto', undefined)).toEqual(cantTell)
})

test('the writers: PowerShell by its known path with the script on standard input; /bin/sh with the paths as arguments', () => {
  expect(literal("C:\\it's")).toBe("'C:\\it''s'")
  expect(encodeCommand('ab')).toBe(base64Of(Uint8Array.of(0x61, 0, 0x62, 0)))
  expect(STDIN_BOOTSTRAP).toContain('[Console]::OpenStandardInput()')
  expect(POSIX_SCRIPT).toBe(
    'umask 077 && mkdir -p -- "$1" && [ -d "$1" ] && [ ! -L "$1" ] && [ -O "$1" ] && { if base64 --decode </dev/null >/dev/null 2>&1; then base64 --decode; else base64 -d; fi; } > "$2" && echo written',
  )
})

// ---------------------------------------------------------------------------------------------
// The tool.

test('registered deferred, as qr_show, its schema naming every kind; the description says where it shows and what to send', async ($, on) => {
  const { registered } = engine(on)
  await $.session.start(START)
  const tool = registered.at(-1)
  expect(tool?.name).toBe('qr_show')
  expect(tool?.isDeferred).toBe(true)
  const schema = tool?.inputSchema as { properties: Record<string, { enum?: string[] }>; required: string[]; additionalProperties: boolean }
  expect(schema.properties.kind?.enum).toEqual(['url', 'text', 'wifi', 'contact', 'email', 'sms', 'tel', 'geo', 'raw'])
  expect(schema.required).toEqual(['kind'])
  expect(schema.additionalProperties).toBe(false)
  expect(Object.keys(schema.properties).sort()).toEqual(
    ['address', 'body', 'data', 'ecc', 'email', 'hidden', 'kind', 'label', 'lat', 'lon', 'name', 'note', 'number', 'org', 'password', 'phone', 'png', 'scale', 'security', 'ssid', 'subject', 'text', 'title', 'to', 'url'].sort(),
  )
  expect(tool?.description).toContain('SendUserFile')
  expect(tool?.description).toContain("queues nothing for the turn's end")
  expect(tool?.description).toContain('carries it to anyone who scans it')
})

test('a link in a terminal session: the row placed, no PNG, and the answer in full', async ($, on) => {
  const w = engine(on)
  await $.session.start(START)
  expect(await call($, { kind: 'url', url: URL_TEXT })).toBe(
    [
      'Encoded: the link https://example.com/qr (22 characters).',
      'QR code: version 2, 25 by 25 modules, error correction M, mask 6; 33 by 33 with its 4-module quiet zone.',
      "Shown: to the person, as a row at the end of this session's transcript: in the terminal as half blocks, black on white whatever the theme, 33 columns by 17 lines; in an app as a picture. It is on screen: don't repeat it.",
      'PNG: none (png: auto, and the session draws on the terminal alone). Call again with png: always for one.',
    ].join('\n'),
  )
  expect(w.placed).toHaveLength(1)
  expect(w.placed[0]).toMatch(/^qr-[0-9a-f-]{36}$/)
  expect(w.runs).toEqual([])
  expect(w.toasts).toEqual([])
})

test('the row on the terminal: the half blocks in black on white, every line, then the caption', async ($, on) => {
  const w = engine(on)
  await $.session.start(START)
  await call($, { kind: 'url', url: URL_TEXT, label: 'Docs' })
  const id = w.placed[0] ?? ''
  const ui = await $.ui.mount({ plugin: 'self-qr', surface: 'terminal', component: 'Placed', props: { id, plugin: 'self-qr' }, viewport: VIEW })
  const texts = await ui.findAll({ type: 'Text' })
  const code = codeOf(URL_TEXT, 'M')
  if ('refusal' in code) throw new Error(code.refusal)
  const lines = halfBlocks(code.grid)
  expect(texts).toHaveLength(lines.length + 1)
  expect(differences(lines, texts.slice(0, lines.length).map(t => t.text))).toEqual([])
  expect(texts.slice(0, lines.length).every(t => t.props.color === DARK && t.props.backgroundColor === LIGHT)).toBe(true)
  expect(texts.at(-1)?.text).toBe('Docs')
  expect(texts.at(-1)?.props.color).toBeUndefined()
})

test('the row on a terminal narrower than the code: one line saying so, with the PNG when there is one', async ($, on) => {
  const w = engine(on)
  await $.session.start(START)
  const path = /PNG: (\S+\.png),/.exec(await call($, { kind: 'url', url: URL_TEXT, png: 'always' }))?.[1]
  expect(path).toMatch(/^C:\\Users\\u\\AppData\\Local\\Temp\\self-qr\\qr-[0-9a-f]{16}\.png$/)
  const ui = await $.ui.mount({ plugin: 'self-qr', surface: 'terminal', component: 'Placed', props: { id: w.placed[0] ?? '', plugin: 'self-qr' }, viewport: { columns: 30, rows: 40 } })
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toEqual([tooNarrow(35, 30, path)])
  expect(tooNarrow(35, 30, path)).toBe(`QR code: it needs 35 columns and the terminal has 30. Widen the window to see it, or open the PNG at ${path ?? ''}.`)
  expect(tooNarrow(35, 30, undefined)).toBe('QR code: it needs 35 columns and the terminal has 30. Widen the window to see it.')
  // The code with its quiet zone, and two columns spare: 35 columns draw it, 34 don't.
  const code = codeOf(URL_TEXT, 'M')
  if ('refusal' in code) throw new Error(code.refusal)
  expect(columnsNeeded(code.grid)).toBe(35)
  const fits = await $.ui.mount({ plugin: 'self-qr', surface: 'terminal', component: 'Placed', props: { id: w.placed[0] ?? '', plugin: 'self-qr' }, viewport: { columns: 35, rows: 40 } })
  expect(await fits.findAll({ type: 'Text' })).toHaveLength(17)
  const short = await $.ui.mount({ plugin: 'self-qr', surface: 'terminal', component: 'Placed', props: { id: w.placed[0] ?? '', plugin: 'self-qr' }, viewport: { columns: 34, rows: 40 } })
  expect((await short.findAll({ type: 'Text' })).map(t => t.text)).toEqual([tooNarrow(35, 34, path)])
})

test('the row in an app: the code as an SVG with its description, then the caption; the same on the phone and in VS Code', async ($, on) => {
  const w = engine(on)
  await $.session.start(START)
  await call($, { kind: 'url', url: URL_TEXT, label: 'Docs', png: 'never' })
  const code = codeOf(URL_TEXT, 'M')
  if ('refusal' in code) throw new Error(code.refusal)
  for (const surface of ['desktop', 'mobile', 'vscode'] as const) {
    const ui = await $.ui.mount({ plugin: 'self-qr', surface, component: 'Placed', props: { id: w.placed[0] ?? '', plugin: 'self-qr' }, viewport: VIEW })
    const svg = await ui.find({ type: 'Svg' })
    expect(svg?.props.source).toBe(svgOf(code.grid))
    expect(svg?.props.alt).toBe('QR code: the link https://example.com/qr (22 characters)')
    expect([svg?.props.width, svg?.props.height]).toEqual([200, 200])
    expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toEqual(['Docs'])
  }
})

test('a row no longer held draws a line saying so; another plugin\'s row is passed on', async ($, on) => {
  engine(on)
  await $.session.start(START)
  const gone = await $.ui.mount({ plugin: 'self-qr', surface: 'terminal', component: 'Placed', props: { id: 'qr-gone', plugin: 'self-qr' }, viewport: VIEW })
  expect((await gone.findAll({ type: 'Text' })).map(t => t.text)).toEqual([GONE])
  const other = await $.ui.mount({ plugin: 'self-qr', surface: 'terminal', component: 'Placed', props: { id: 'qr-gone', plugin: 'another-plugin' }, viewport: VIEW })
  expect(await other.findAll({ type: 'Text' })).toEqual([])
})

test('no surface draws the row: the answer says so and carries the half blocks as a fenced block', async ($, on) => {
  engine(on, { place: 'no surface' })
  await $.session.start(START)
  const said = await call($, { kind: 'text', text: 'hello', png: 'never' })
  const code = codeOf('hello', 'M')
  if ('refusal' in code) throw new Error(code.refusal)
  expect(said).toContain('Shown: nowhere: no surface draws it now (no-surface: nothing is attached). Here it is as text instead')
  expect(said.endsWith(['', '```', ...halfBlocks(code.grid), '```'].join('\n'))).toBe(true)
})

test('a row that can\'t be placed: the answer says why and carries the half blocks', async ($, on) => {
  const w = engine(on, { place: 'fails' })
  await $.session.start(START)
  const said = await call($, { kind: 'text', text: 'hello', png: 'never' })
  expect(w.placed).toHaveLength(1)
  expect(said).toMatch(/\nShown: nowhere: its row couldn't be placed \(.+\)\. Here it is as text instead/)
  expect(said.endsWith('```')).toBe(true)
})

test('png: always in a terminal on Windows: PowerShell writes the PNG in TEMP\\self-qr, named by its hash, the bytes the code\'s', async ($, on) => {
  const w = engine(on)
  await $.session.start(START)
  const said = await call($, { kind: 'url', url: URL_TEXT, png: 'always', scale: 3 })
  expect(w.runs).toHaveLength(1)
  const run = w.runs[0] ?? { argv: [], stdin: '' }
  expect(run.argv.slice(0, 4)).toEqual([POWERSHELL, '-NoProfile', '-NonInteractive', '-EncodedCommand'])
  expect(run.argv[4]).toBe(encodeCommand(STDIN_BOOTSTRAP))
  const bytes = writtenBytes(run)
  const code = codeOf(URL_TEXT, 'M')
  if ('refusal' in code) throw new Error(code.refusal)
  expect([...bytes]).toEqual([...pngOf(code.grid, 3)])
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))].map(b => b.toString(16).padStart(2, '0')).join('')
  const path = `${TEMP}\\self-qr\\${pngName(hash)}`
  expect(run.stdin).toContain(`$folder = '${TEMP}\\self-qr'`)
  expect(run.stdin).toContain(`$path = '${path}'`)
  expect(said).toContain(
    `PNG: ${path}, 99 by 99 pixels (3 per module), black on white with the quiet zone. When the person reads this session in a chat (the desktop app, the web or the phone through Remote Control), send it to them with your file-sending tool (SendUserFile).`,
  )
})

test('png: auto with the phone attached writes one and says to send it; the terminal alone writes none; a surface list that can\'t be read writes one', async ($, on) => {
  const phone = engine(on, { surfaces: ['terminal', 'mobile'] })
  await $.session.start(START)
  expect(await call($, { kind: 'url', url: URL_TEXT })).toMatch(/\nPNG: \S+\.png, 264 by 264 pixels \(8 per module\), black on white with the quiet zone\. The person follows this session in mobile: send it to them with your file-sending tool \(SendUserFile\)\.$/)
  expect(phone.runs).toHaveLength(1)
})

test('png: auto when the engine names no surface, or the list can\'t be read: written, as for always', async ($, on) => {
  const w = engine(on, { surfaces: 'fails' })
  await $.session.start(START)
  expect(await call($, { kind: 'text', text: 'x' })).toMatch(/\nPNG: C:\\Users\\u\\AppData\\Local\\Temp\\self-qr\\qr-[0-9a-f]{16}\.png, /)
  expect(w.runs).toHaveLength(1)
})

test('png: auto with no surface named: written', async ($, on) => {
  const w = engine(on, { surfaces: [] })
  await $.session.start(START)
  await call($, { kind: 'text', text: 'x' })
  expect(w.runs).toHaveLength(1)
})

test('png: never, even with the desktop app attached: no process runs', async ($, on) => {
  const w = engine(on, { surfaces: ['desktop'] })
  await $.session.start(START)
  expect(await call($, { kind: 'text', text: 'x', png: 'never' })).toContain('\nPNG: none (png: never). Call again with png: always for one.')
  expect(w.runs).toEqual([])
})

test('on Linux: /bin/sh writes it under TMPDIR from base64 on standard input, the paths as arguments', async ($, on) => {
  const w = engine(on, { platform: 'linux', env: { TMPDIR: '/var/tmp/' } })
  await $.session.start(START)
  const said = await call($, { kind: 'url', url: URL_TEXT, png: 'always', scale: 1 })
  const run = w.runs[0] ?? { argv: [], stdin: '' }
  expect(run.argv.slice(0, 5)).toEqual(['/bin/sh', '-c', POSIX_SCRIPT, 'self-qr', '/var/tmp/self-qr'])
  expect(run.argv[5]).toMatch(/^\/var\/tmp\/self-qr\/qr-[0-9a-f]{16}\.png$/)
  expect(run.stdin.endsWith('\n')).toBe(true)
  const code = codeOf(URL_TEXT, 'M')
  if ('refusal' in code) throw new Error(code.refusal)
  expect([...writtenBytes(run)]).toEqual([...pngOf(code.grid, 1)])
  expect(said).toContain(`PNG: ${run.argv[5] ?? ''}, 33 by 33 pixels (1 per module)`)
})

test('a writer that fails, or can\'t start: the code is still shown, and the answer says why there is no PNG', async ($, on) => {
  const w = engine(on, { writer: 'fails' })
  await $.session.start(START)
  const said = await call($, { kind: 'text', text: 'x', png: 'always' })
  expect(said).toContain('\nPNG: not written: its writer exited 1: Access to the path is denied.')
  expect(said).not.toContain('denied..')
  expect(said).toContain("It is on screen: don't repeat it.")
  expect(w.placed).toHaveLength(1)
})

test('a writer that can\'t start', async ($, on) => {
  engine(on, { writer: 'throws' })
  await $.session.start(START)
  expect(await call($, { kind: 'text', text: 'x', png: 'always' })).toMatch(/\nPNG: not written: its writer didn't run \(.+\)\.$/)
})

test('no SystemRoot on Windows: no PowerShell to find, said', async ($, on) => {
  const w = engine(on, { env: { OS: 'Windows_NT', TEMP } })
  await $.session.start(START)
  expect(await call($, { kind: 'text', text: 'x', png: 'always' })).toContain('\nPNG: not written: Windows PowerShell can\'t be found by its known path: SystemRoot reads "".')
  expect(w.runs).toEqual([])
})

test('the Wi-Fi password is never in the answer, a refusal, the caption or the row, whatever it holds', async ($, on) => {
  const w = engine(on, { surfaces: ['terminal', 'mobile'] })
  await $.session.start(START)
  // Fake values, put together as the test runs: a literal beside a password field reads to secret scanners as a real one.
  const phrase = ['Sw0rd', ';fish', ':42'].join('')
  const said = await call($, { kind: 'wifi', ssid: 'Example Guest', password: phrase, hidden: true, label: `password ${phrase}` })
  expect(said).not.toContain(phrase)
  expect(said).not.toContain(wifiEscape(phrase))
  expect(said).toContain('Encoded: the Wi-Fi network "Example Guest" (WPA, hidden, its password given and not shown).')
  expect(said).toContain('Caption: password [password] (shown with the code, never encoded).')
  // The code itself carries it: the PNG was written, and the row draws the code.
  expect(w.runs).toHaveLength(1)
  const ui = await $.ui.mount({ plugin: 'self-qr', surface: 'mobile', component: 'Placed', props: { id: w.placed[0] ?? '', plugin: 'self-qr' }, viewport: VIEW })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts).toEqual(['password [password]'])
  expect(JSON.stringify((await ui.find({ type: 'Svg' }))?.props.alt)).not.toContain(phrase)
  // A password that is the network's name too is masked there as well.
  const net = ['hunter', '2net'].join('')
  const same = await call($, { kind: 'wifi', ssid: net, password: net, png: 'never' })
  expect(same).not.toContain(net)
  // Past capacity: the refusal names counts, never the password.
  const long = 'p'.repeat(2400)
  const over = await refused($, { kind: 'wifi', ssid: 'x', password: long })
  expect(over).toMatch(/^Too much for one QR code: \d+ bytes \(byte mode\), and a QR code holds at most 2331 bytes at ecc M\./)
  expect(over).not.toContain(long)
  expect(masked(`a ${phrase} b ${phrase}`, phrase)).toBe('a [password] b [password]')
  expect(masked('nothing', undefined)).toBe('nothing')
})

test('the Wi-Fi password is masked before a caption or a network name is shortened: no cut or squeezed space shows a part of it', () => {
  // Fake values, put together as the test runs.
  const spaced = ['Kp4', '  ', 'Zw9', '\t', 'Rm2'].join('')
  const squeezed = spaced.replace(/\s+/g, ' ')
  const tail = ['Qx7', 'Lm2', 'Rt5', 'Vb8'].join('')
  const ask = (password: string, ssid: string, label: string) => {
    const r = requestOf({ kind: 'wifi', ssid, password, label })
    if ('refusal' in r) throw new Error(r.refusal)
    return r
  }
  // A run of spaces and a tab: squeezed to one space first, it would no longer match the password as given.
  const a = ask(spaced, 'Example Guest', `pw ${spaced} here`)
  expect(a.label).toBe('pw [password] here')
  expect(`${a.label} ${a.summary}`).not.toContain(squeezed)
  // Cut at the caption's 80 characters first, its start would show.
  const b = ask(tail, 'Example Guest', `${'c'.repeat(74)} ${tail}`)
  expect(b.label).toBe(clip(`${'c'.repeat(74)} [password]`, 80))
  expect(b.label).not.toContain(tail.slice(0, 3))
  // A network name that holds it, cut at 60 characters.
  const c = ask(tail, `${'n'.repeat(55)}${tail}`, 'x')
  expect(c.summary).toContain(`the Wi-Fi network "${clip(`${'n'.repeat(55)}[password]`, 60)}"`)
  expect(c.summary).not.toContain(tail.slice(0, 3))
  // Squeezed spaces never put it together.
  expect(shown(`a ${spaced.replace(/\s+/g, '  ')} b`, 80, squeezed)).toBe('a [password] b')
  expect(shown(' plain\n text ', 80, undefined)).toBe('plain text')
})

test('refused at the call, with one plain line, and nothing placed or run: a subagent, a bad call, too much', async ($, on) => {
  const w = engine(on)
  await $.session.start(START)
  expect(await refused($, { kind: 'url', url: URL_TEXT, agentId: 'a1' })).toBe("A subagent can't show the person a QR code: return what to encode in your result, and the main session shows it.")
  expect(await refused($, { kind: 'wifi' })).toBe('kind wifi needs `ssid`.')
  expect(await refused($, { kind: 'text', text: '' })).toBe('`text` is empty: there is nothing to encode. Give the text.')
  expect(await refused($, { kind: 'text', text: 'a'.repeat(1700), ecc: 'Q' })).toBe(capacitySaid('a'.repeat(1700), 'Q'))
  expect(w.placed).toEqual([])
  expect(w.runs).toEqual([])
})

test('answerOf: the caption, the PNG skipped, and the fenced block when not shown', () => {
  const request = requestOf({ kind: 'tel', number: '555 0100', label: 'Front desk', png: 'never' })
  if ('refusal' in request) throw new Error(request.refusal)
  const code = codeOf(request.payload, request.ecc)
  if ('refusal' in code) throw new Error(code.refusal)
  const said = answerOf(request, code, { placed: false, why: 'no surface draws it now (none)' }, { kind: 'skipped', why: 'png: never' })
  expect(said.split('\n').slice(0, 5)).toEqual([
    'Encoded: the phone number 5550100.',
    `QR code: version ${code.version}, ${code.modules} by ${code.modules} modules, error correction M, mask ${code.mask}; ${code.grid.length} by ${code.grid.length} with its 4-module quiet zone.`,
    'Caption: Front desk (shown with the code, never encoded).',
    'Shown: nowhere: no surface draws it now (none). Here it is as text instead, to show the person as it is, in a monospaced font; it reads dark on light, so a dark theme shows it inverted, which some scanners refuse. The PNG is the sure form.',
    'PNG: none (png: never). Call again with png: always for one.',
  ])
})
