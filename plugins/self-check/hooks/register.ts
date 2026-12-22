// A session checks that its own tools are alive. The model calls tools_check when a tool seems dead
// (one lane's Bash once answered every command with nothing, while bash.exe itself worked), and the
// plugin runs the same tools the model does, through the same door:
// - Bash and PowerShell: `$.tool.check` first, the engine's permission verdict, which opens no dialog;
//   only on `allow`, `$.tool.call` with a harmless echo of a fresh nonce (`echo selfcheck-<nonce>`,
//   `Write-Output selfcheck-<nonce>`), the same call the engine makes for the model's tool calls. Ok
//   only when the output holds the nonce within 10 s; an empty answer is "no output". Any other
//   verdict is "not tested", and nothing runs. Never bash.exe or powershell.exe started directly.
// - MCP servers: listed, from the tools the session has (`mcp__<server>__<tool>`). There is no ping
//   for an MCP server, so one is exercised only through a probe the person names in the `probes`
//   setting (`server=tool`, a tool that only reads), by `$.mcp.call` within 10 s: ok unless it
//   reports an error. Every other server is "listed, not exercised".
// - Bash's env: on Windows, how much room this session's env script leaves a Bash command, since
//   Claude Code inlines it into every call and Git Bash runs only the first 8,186 characters of one
//   (env-guard.ts): OK, AT RISK or BROKEN, on a line after Bash's.
// The answer is one line per tool; on a failure it says how to repair one: for a dead Bash whose env
// is at fault, the dedupe and a move of the PowerShell tool's directory and back, never a fresh
// process alone (a resume reads the same files); for any other dead tool, a fresh process.
//
// session_check says what the session runs on and in, one line each, and only reads: the model now (`$.session.model()`,
// as /model shows it; a subagent's own, from the engine's agent list or its last request), the `--model` this session's
// claude.exe was started with (Windows: the process the probe finds, its command line read by the shared machine code,
// startedWith, and only the model taken off it) and, when they plainly differ, a line saying so; the effort of the last
// request (the turn.step hook keeps each loop's last: no other plugin-side source holds it; none seen: can't tell); the
// working folder, the project root, the repository's root and the session id. A value that can't be read says so, and why.
// The permission mode is left out: only a classic hook's input carries it, and none reaches a process where Claude
// Code's built-in guard passes over the plugin's classic hooks.
//
// At resume, quietly: on the classic SessionStart with `source: "resume"`, 10 s later and once no
// turn is running, the same check runs, and only a failure is said: a toast, and one row the model
// reads with the next message (it never starts a turn). Under the load of a resume a tool can be slow
// to answer though it works, so a check whose every failure is a timeout runs once more, 45 s later,
// before anything is said or recorded; only a second failure is said. Any other failure is said at
// once. The `checkAtResume` setting turns that off.
//
// The env guard (the `envDedupe` setting, on by default): right after the SessionStart hooks beneath
// this plugin have run (every source: startup, resume, clear, compact, fork), and when a check finds
// the env AT RISK or BROKEN, this session's setup and sessionstart env files are deduped (env-guard.ts)
// once they total over 2 KB, under a 5-second deadline for starting any write. Why then: SessionStart hooks are what grows the files without end (Claude Code clears
// the cwdchanged and filechanged ones itself), and as settings hooks they sit beneath every hooks
// module in the classic chain, so after `next` they have all appended; Claude Code drops its cached
// copy of the script after each SessionStart, Setup, CwdChanged and FileChanged hook and builds it
// again only at the next Bash call, so a dedupe here is what that call reads. A dedupe in a check
// lands after the copy was built, so it takes effect when the copy is dropped again: the shell
// tool's directory moving, or the next start.
//
// Where Claude Code's built-in guard passes over this plugin's classic hooks (#53: managed settings, or a Team or
// Enterprise login), no SessionStart reaches it. Its partner does that hook's work there instead, and only there
// (classic.ts): at the process's own first start, 5 seconds after session.start (once the id settles) unless a classic hook arrives first, the env
// guard, and in a conversation that already has prompts (a resume), the quiet check RESUME_MS later; at an in-process
// /clear or /resume, from session.end and the first read of `$.session.id()` as another conversation, the env guard,
// and at a /resume the quiet check. What the guard can't give it: the moment right after the SessionStart hooks
// beneath have run (the partner's dedupe comes at its own time, so a hook that appends later is caught at the next
// start or check), and a compaction's or a fork's start, which no engine event names.
//
// Each check writes one record, %LOCALAPPDATA%\claude-self-tools\selfcheck\<conversation>.json:
// `{ v: 1, at, failed }`, the failed tools by name only, which the coordinator's lane report carries.
// Besides that record, the plugin writes only the deduped env files and their backups (.orig, once; .bak).
//
// #126: a `claude --cloud` start process creates a cloud session and exits without a turn here: a start's dedupe, when
// one is due, and the quiet check at resume are skipped there (cloud-start.ts). A dedupe that isn't due asks nothing.
import type { EngineInterface, Register, ToolInfo } from 'claude-code'
import type { CheckLine, EnvVerdict } from '../types'
import { configureCloudStart, isCloudStart } from './cloud-start'
import { dedupeFolder, envFolder, isDedupeDue, outcomeLine, readEnv, refusedFiles, rewritten } from './env-guard'
import type { DedupeOutcome, EnvReading } from './env-guard'
import { DEDUPE_OVER, dedupe, GIT_BASH_LIMIT, grouped, roomPhrase, verdictOf } from './env-rules'
import { isSafeFolder, oneLine, powershellPath, quoted, selfcheckPath, selfcheckRecord, SESSION_ID, startedWith, stateFolder, SYSTEM_ROOT, within } from './machine'
import { type ClassicIo, classicSeen, configureClassic, keepClassic, type Move, moveBegins, startPartner, type StartSource, takeOwedStart } from './classic'
import { configureUpdateCheck, loadUpdateCheck, withUpdateNotice } from './update-check'

const TOOL = 'mcp__self-check__tools_check'

/** How long each tool, and each probe, may take to answer. */
const CALL_MS = 10_000
/** How long after a resume the quiet check runs, once the session is idle. */
const RESUME_MS = 10_000
/** How long after a check at resume that only timed out its one retry runs, once the session is idle. */
const RETRY_MS = 45_000
/** A beat after a turn's end, so the turn is no longer running when a waiting check starts. */
const SETTLE_MS = 500

/** A probe as the setting names it: a server as its tools are named, `=`, and one of its tools. */
const PROBE = /^([A-Za-z0-9_-]{1,64})=([A-Za-z0-9_-]{1,128})$/
/** An MCP tool's name: its server, then the tool. */
const MCP_TOOL = /^mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_-]+)$/

/** The env guard's deadline: no write of a dedupe starts after it, at a session start or in a check. */
const ENV_MS = 5_000
/** How much longer a dedupe past its deadline is waited for: a write already under way, and putting a file back. */
const ENV_GRACE_MS = 5_000

/** What a failure adds when its cause isn't Bash's env: a fresh process usually repairs a dead tool. */
const RESTART_HINT =
  "A fresh process usually repairs a dead tool: restart_after_turn (self-restart; it needs a safe point). Where the coordinator runs, the merger can restart this lane (`next: 'restart'`)."
/** What a dead Bash adds when its env is at fault or unmeasured, and what an env at risk adds. */
const ENV_HINT = [
  "A Bash that runs nothing (no output, or `unexpected EOF` from a short command) is most often this session's env grown too long: Claude Code puts the session's env hook files (`~/.claude/session-env/<session>/*-hook-<n>.sh`) into every Bash call, and Git Bash drops everything past the call's 8,186th character, the command first (anthropics/claude-code#103861).",
  "The repair: dedupe those files, keeping each variable's last assignment, which leaves the same environment (self-check does it at each session start and in a check that finds the env at risk, while its envDedupe setting is on; the Bash env line says what it did), then have Claude Code read them again: in the main session, move the PowerShell tool's directory and back in two calls (`Set-Location ..`, then `Set-Location` to the folder it was in), and try Bash `echo ok`.",
  "A fresh process alone doesn't repair it: a resume reads the same files, unless the dedupe at its start shrinks them.",
].join(' ')
/**
 * The next step after a check's own dedupe: the dedupe doesn't drop Claude Code's cached copy of the
 * env script, a move of the shell's directory does.
 */
const AFTER_DEDUPE =
  "Claude Code still holds the old copy: now move the PowerShell tool's directory away and back, in two calls in the main session (`Set-Location ..`, then `Set-Location` to the folder it was in), then retry Bash"
/** What an env at risk adds when the dedupe refused a file: never a rewrite by hand. */
const REFUSED_HINT =
  "A file the Bash env line says was left as it was must not be edited by hand, with Bash, PowerShell or an edit tool: the dedupe couldn't show that a rewrite keeps the environment the same, and a wrong edit breaks every Bash call. Tell the person which file it is, so they can find the plugin that writes it."
/** What a check adds when an env file may be damaged: a restart reads it again, so the person puts it back. */
const DAMAGED_HINT =
  "An env file the Bash env line says may be damaged can break every Bash call, and a restart or a resume reads it again, so neither repairs it. Don't rewrite it by hand: tell the person, naming the file and its .bak (its text before the failed rewrite), so they can put it back."
/** What a failed MCP server adds: a reconnect may be all it needs. */
const MCP_HINT = 'An MCP server that failed may need only a reconnect: reconnect_mcp_after_turn (self-mcp).'

const DESCRIPTION = [
  "Checks that this session's own tools answer: it runs a harmless echo of a fresh nonce through the Bash and the PowerShell tools, as you would call them, each within 10 s, and checks the output holds it; on Windows it says how much room this session's env leaves a Bash command (Git Bash runs only the first 8,186 characters of a call); it lists the MCP servers whose tools are connected, and exercises a server only through a probe the person named in the plugin's settings.",
  'Call it when a tool seems dead (an empty result where there should be output, an `unexpected EOF` from a short command, a call that never answers), before working around it.',
  'It opens no permission dialog (a tool whose call would ask is "not tested"). It writes its own record of what failed and, when it finds the env at risk and the envDedupe setting is on, a deduped copy of this session\'s env hook files (the same environment, with backups).',
  'One line per tool: ok, or failed and why; on a failure it says how to repair it.',
].join(' ')

const SUBAGENT =
  "A subagent can't run the session's tool check. Finish your piece and return its result, saying which tool seemed dead: the main session can check."

const SESSION_TOOL = 'mcp__self-check__session_check'

const SESSION_DESCRIPTION = [
  "Reports what this session runs on and in, one plain line each: the model now (as /model shows it; in a subagent's call, that subagent's own), the --model this session's claude.exe was started with (read off its command line, on Windows) and whether the two differ, the effort level of the last request, the working folder, the project root, the repository's root and the session id.",
  'Call it after a restart that names a model, or to confirm which model, effort and folder a session runs on or in.',
  "It only reads: it writes nothing and queues nothing, so a subagent may call it. On Windows the first call in a process reads that process's command line, which takes a few seconds; later calls reuse what it read. A value it can't read says can't tell, and why; it never guesses.",
  "The Bash tool's shell may have changed folders: `pwd` there shows where it is.",
].join(' ')

/** What a request of the model's loop carried: the model it named and the effort it asked for (none: the model takes none, or none is set). */
type Step = { readonly model: string; readonly effort: string | number | undefined }

/** The last request of each loop, by agent id (the main loop's under ''), kept by the turn.step hook: the only plugin-side source of the effort in force. */
const steps = new Map<string, Step>()
/** How many loops' last requests are kept: the oldest go first. */
const MAX_STEPS = 64

/** Keeps the request `e` as its loop's last. Never throws. */
function stepSeen(e: { readonly agentId?: string; readonly model: string; readonly effort?: string | number }): void {
  try {
    const key = e.agentId ?? ''
    steps.delete(key)
    steps.set(key, { model: e.model, effort: e.effort })
    for (const old of [...steps.keys()]) {
      if (steps.size <= MAX_STEPS) break
      steps.delete(old)
    }
  } catch {
    // The effort line then says it can't tell.
  }
}

/** A model as compared: lowercase, without a [1m] suffix. */
const baseModel = (model: string): string => model.trim().toLowerCase().replace(/\[1m\]$/, '')

/**
 * How the model a session was started with (`--model`) and the one it runs now relate: `same`, `differ` (two ids that
 * name other models), or `may differ` (one side is an alias such as `opus`, which the other doesn't plainly contain).
 */
function modelRelation(started: string, now: string): 'same' | 'differ' | 'may differ' {
  const a = baseModel(started)
  const b = baseModel(now)
  if (a === b) return 'same'
  if (!a.startsWith('claude-') || !b.startsWith('claude-')) return a.includes(b) || b.includes(a) ? 'same' : 'may differ'
  return 'differ'
}

/** A value read from the engine as a line's text, or `can't tell (<why>)`. */
async function told($: EngineInterface, work: () => Promise<string | null | undefined>, none = "can't tell (no value)"): Promise<string> {
  try {
    const read = await within($, CALL_MS, work())
    if (read === undefined) return `can't tell (not answered within ${CALL_MS / 1000} s)`
    const text = typeof read.value === 'string' ? oneLine(read.value, 300) : ''
    return text === '' ? none : text
  } catch (err) {
    return `can't tell (${quoted(why(err))})`
  }
}

/** Where the process read runs from: Windows PowerShell by its known path, and this session's id; a string says why not. */
async function startedTarget($: EngineInterface): Promise<{ readonly powershell: string; readonly id: string } | string> {
  try {
    if ((await $.env.get('OS')) !== 'Windows_NT') return 'not Windows'
    const root = await $.env.get('SystemRoot')
    if (root === undefined || !SYSTEM_ROOT.test(root)) return "the Windows folder (SystemRoot) isn't a plain one"
    const id = await $.session.id()
    if (!SESSION_ID.test(id)) return "the session's id isn't a session id"
    return { powershell: powershellPath(root), id }
  } catch (err) {
    return `its inputs can't be read (${quoted(why(err))})`
  }
}

/** The `Started with:` line, and the `--model` it names when it names one. */
type StartedLine = { readonly line: string; readonly model?: string }

/**
 * What this process was started with, read once: a process's `--model` never changes, so the first read that could tell
 * (a model, none, or one of another shape) is kept for the process. A read that couldn't tell is made again.
 */
let startedKept: StartedLine | undefined

/** The `Started with:` line: the kept one, else read now (`read` false: not read, in a subagent's call, where the main loop's answer holds it). */
async function startedLine($: EngineInterface, read: boolean): Promise<StartedLine> {
  if (startedKept !== undefined) return startedKept
  if (!read) return { line: "Started with: not read in a subagent's call; the main loop's session_check answer has it" }
  const target = await startedTarget($)
  if (typeof target === 'string') return { line: `Started with: can't tell (${target})` }
  const got = await startedWith($, target)
  if ('why' in got) return { line: `Started with: can't tell (${oneLine(got.why, 200)})` }
  if (got.model !== undefined) return (startedKept = { line: `Started with: --model ${got.model}`, model: got.model })
  // An off-shape value is never printed.
  if (got.offShape === true) return (startedKept = { line: 'Started with: a --model of another shape (not shown)' })
  return (startedKept = { line: "Started with: no --model (the settings' default)" })
}

/**
 * The effort line. A subagent's own request as the engine lists it (`sent`: what was really sent; `none` inside when the
 * request carried none) comes first, then the hook's last request of the loop, then the effort set for the subagent.
 */
function effortLine(step: Step | undefined, set: string | number | undefined, sent?: { readonly effort: string | number | undefined }): string {
  const none = 'Effort: none was sent with the last request (the model takes none, or none is set)'
  if (sent !== undefined) return sent.effort === undefined ? none : `Effort: ${sent.effort} (as sent with its last request)`
  if (step !== undefined) return step.effort === undefined ? none : `Effort: ${step.effort} (as of the last request)`
  if (set !== undefined) return `Effort: ${set} (as set for this subagent; no request of its was seen)`
  return "Effort: can't tell (it is known only from a request of the model's loop, and none has been seen since this plugin loaded)"
}

/** The subagent `id` as the engine lists it: its model, its folder, the effort set for it and what its last request sent; undefined when it isn't listed or the list can't be read. */
async function agentOf(
  $: EngineInterface,
  id: string,
): Promise<{ readonly model?: string; readonly cwd?: string; readonly effort?: string | number; readonly sent?: { readonly effort: string | number | undefined } } | undefined> {
  try {
    const read = await within($, CALL_MS, $.agent.list())
    const found = read?.value.find(a => a.id === id)
    if (found === undefined) return undefined
    return {
      ...(found.model === undefined ? {} : { model: found.model }),
      ...(found.cwd === undefined ? {} : { cwd: found.cwd }),
      ...(found.effort === undefined ? {} : { effort: found.effort }),
      ...(found.lastRequest === undefined ? {} : { sent: { effort: found.lastRequest.effort } }),
    }
  } catch {
    return undefined
  }
}

/** Whether `inner` is `outer` or beneath it, as Windows reads paths: case and slash direction aside. */
function isWithin(inner: string, outer: string): boolean {
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const a = norm(inner)
  const b = norm(outer)
  return a === b || a.startsWith(`${b}/`)
}

/** The answer of session_check for the main loop, or for subagent `agentId`. */
async function sessionAnswer($: EngineInterface, agentId: string | undefined): Promise<string> {
  // Every read at once: none depends on another.
  const [agent, main, started, cwdRead, rootRead, repoRead, idRead] = await Promise.all([
    agentId === undefined ? Promise.resolve(undefined) : agentOf($, agentId),
    told($, () => $.session.model()),
    startedLine($, agentId === undefined),
    told($, () => $.session.cwd()),
    told($, () => $.session.root()),
    told($, async () => (await $.session.repo())?.root ?? 'none'),
    told($, () => $.session.id()),
  ])
  const step = steps.get(agentId ?? '')
  const lines: string[] = []
  if (agentId === undefined) {
    lines.push(`Model: ${main}`)
  } else {
    const own = agent?.model ?? step?.model
    lines.push(`Model (this subagent's): ${own === undefined ? "can't tell (the engine names none for it)" : own}`)
    lines.push(`Main loop's model: ${main}`)
  }
  lines.push(started.line)
  if (agentId === undefined && started.model !== undefined && !main.startsWith("can't tell")) {
    const relation = modelRelation(started.model, main)
    if (relation !== 'same') lines.push(`The model now ${relation === 'differ' ? 'differs from' : 'may differ from'} the one this session started with (--model ${started.model}): a /model switch or a fallback may have changed it.`)
  }
  lines.push(effortLine(step, agent?.effort, agent?.sent))
  const cwd = agentId !== undefined && typeof agent?.cwd === 'string' && agent.cwd !== '' ? oneLine(agent.cwd, 300) : cwdRead
  lines.push(`${agentId === undefined ? 'Working folder' : "Working folder (this subagent's)"}: ${cwd}`)
  lines.push(`Project root: ${rootRead}`)
  // The engine gives a worktree's repository as its main working tree's root: say so when the session's own folder lies elsewhere.
  const isLinked = repoRead !== 'none' && !repoRead.startsWith("can't tell") && !rootRead.startsWith("can't tell") && !isWithin(rootRead, repoRead)
  lines.push(
    isLinked
      ? `Repository (the main working tree's root; this session works in a linked worktree, not in it): ${repoRead}`
      : `Repository: ${repoRead}`,
  )
  lines.push(`Session id: ${idRead}`)
  lines.push("The Bash tool's shell may have changed folders since: `pwd` there shows where it is.")
  return lines.join('\n')
}

/** The plugin's settings, read at load. */
let checkAtResume = true
let envDedupe = true
let probes: readonly string[] = []

/**
 * The env files a dedupe may have left damaged (its rewrite and putting the file back both failed),
 * by env folder: a check says so, in place of the fresh-process hint, which can't repair them.
 */
const damaged = new Map<string, Set<string>>()

/** Whether a main-loop turn is running now: the quiet check waits for it to end. */
let inTurn = false
/** The conversation whose quiet check waits for the running turn to end, and whether it is the retry. */
let waiting: { readonly id: string; readonly retry: boolean } | undefined

/** What an error says, as one line. */
function why(err: unknown): string {
  const said = oneLine(err instanceof Error ? err.message : String(err), 200)
  return said === '' ? 'no reason given' : said
}

/** A fresh nonce: 16 hex digits. */
function nonce(): string {
  const bytes = new Uint8Array(8)
  try {
    crypto.getRandomValues(bytes)
  } catch {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('')
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a shell tool's call printed: its stdout when its record has one, else the text the model reads. */
function output(run: { readonly result?: unknown; readonly text?: string }): string {
  if (isRecord(run.result) && typeof run.result.stdout === 'string') return run.result.stdout
  return typeof run.text === 'string' ? run.text : ''
}

/**
 * One shell tool, checked: its permission verdict, then, on `allow` only, the echo of a fresh nonce,
 * within 10 s. `listed` false: the session has no such tool.
 */
async function shell($: EngineInterface, tool: 'Bash' | 'PowerShell', listed: boolean): Promise<CheckLine> {
  const line = (status: CheckLine['status'], said: string): CheckLine => ({ name: tool, status, said: `${tool}: ${said}` })
  if (!listed) return line('absent', "not among this session's tools")
  const token = `selfcheck-${nonce()}`
  const command = tool === 'Bash' ? `echo ${token}` : `Write-Output ${token}`
  try {
    const verdict = await within($, CALL_MS, $.tool.check({ tool, input: { command } }))
    if (verdict === undefined) return line('not-tested', `not tested: its permission wasn't answered within ${CALL_MS / 1000} s`)
    const { decision, reason } = verdict.value
    if (decision !== 'allow') return line('not-tested', `not tested: ${denied(decision, reason)}`)
  } catch (err) {
    return line('not-tested', `not tested: its permission can't be read (${quoted(why(err))})`)
  }
  try {
    // The tool's arguments at the top level, as `$.tool.call` takes them (`$.tool.check` takes them
    // under `input`); a call with `input:` is an error result, which fails.
    const description = 'Echo a nonce to check this tool answers'
    const call = tool === 'Bash' ? $.tool.call({ tool: 'Bash', command, description }) : $.tool.call({ tool: 'PowerShell', command, description })
    const ran = await within($, CALL_MS, call)
    if (ran === undefined) return { ...line('failed', `failed: timed out after ${CALL_MS / 1000} s`), timedOut: true }
    const run = ran.value as { readonly deny?: string; readonly isError?: boolean; readonly result?: unknown; readonly text?: string }
    // Text from outside the plugin (a hook's refusal, the tool's error, its output) is quoted, one
    // line: the row at resume carries it to the model as data.
    if (typeof run.deny === 'string') return line('not-tested', `not tested: refused (${quoted(oneLine(run.deny, 160))})`)
    if (run.isError === true) return line('failed', `failed: it reported an error (${quoted(oneLine(String(run.text ?? ''), 200))})`)
    const out = output(run)
    if (out.trim() === '') return line('failed', 'failed: no output')
    if (!out.includes(token)) return line('failed', `failed: the output didn't hold the nonce (it read ${quoted(oneLine(out, 80))})`)
    return line('ok', 'ok')
  } catch (err) {
    return line('failed', `failed: it didn't run (${quoted(why(err))})`)
  }
}

/** A permission verdict other than allow, as a line says it: the reason, if any, quoted. */
function denied(decision: string, reason: string | undefined): string {
  const because = typeof reason === 'string' && reason.trim() !== '' ? `: ${quoted(oneLine(reason, 160))}` : ''
  return `${decision === 'ask' ? 'needs permission' : 'refused by permissions'} (${decision}${because})`
}

/** The text an MCP result's first text block holds, if any. */
function firstText(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined
  for (const block of content) if (isRecord(block) && block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') return block.text
  return undefined
}

/**
 * The MCP servers: each listed one, by the tools the session has, and each a probe names. A server
 * is exercised only by its probe, and only when that tool is one of its listed tools.
 */
async function servers($: EngineInterface, tools: readonly ToolInfo[] | string): Promise<CheckLine[]> {
  if (typeof tools === 'string') return [{ name: 'MCP', status: 'failed', said: `MCP servers: failed: the session's tools can't be listed (${quoted(tools)})` }]
  const counts = new Map<string, number>()
  const names = new Set<string>()
  for (const t of tools) {
    const m = MCP_TOOL.exec(t.name)
    if (m === null) continue
    names.add(t.name)
    counts.set(m[1] as string, (counts.get(m[1] as string) ?? 0) + 1)
  }
  const lines: CheckLine[] = []
  const named = new Map<string, string>()
  for (const raw of probes) {
    const m = PROBE.exec(raw.trim())
    if (m === null) lines.push({ name: 'probe', status: 'not-tested', said: `probe ${quoted(oneLine(raw, 80))}: ignored, not server=tool` })
    else named.set(m[1] as string, m[2] as string)
  }
  const all = [...new Set([...counts.keys(), ...named.keys()])].sort()
  const checked = await Promise.all(
    all.map(async (server): Promise<CheckLine> => {
      const line = (status: CheckLine['status'], said: string): CheckLine => ({ name: `mcp:${server}`, status, said: `MCP server ${server}: ${said}` })
      const count = counts.get(server)
      const probe = named.get(server)
      if (count === undefined) return line('failed', `failed: not connected (no tools listed), so its probe ${probe} wasn't run`)
      const listed = `listed (${count} tool${count === 1 ? '' : 's'})`
      if (probe === undefined) return line('listed', `${listed}, not exercised`)
      if (!names.has(`mcp__${server}__${probe}`)) return line('not-tested', `${listed}; its probe ${probe} isn't one of its tools, so not exercised`)
      // `$.mcp.call` asks no permission, so the probe's verdict is asked first, as for the shells:
      // anything but allow is not tested, and nothing is called.
      try {
        const verdict = await within($, CALL_MS, $.tool.check({ tool: `mcp__${server}__${probe}`, input: {} }))
        if (verdict === undefined) return line('not-tested', `${listed}; not tested: its probe ${probe}'s permission wasn't answered within ${CALL_MS / 1000} s`)
        const { decision, reason } = verdict.value
        if (decision !== 'allow') return line('not-tested', `${listed}; not tested: its probe ${probe} ${denied(decision, reason)}`)
      } catch (err) {
        return line('not-tested', `${listed}; not tested: its probe ${probe}'s permission can't be read (${quoted(why(err))})`)
      }
      try {
        const ran = await within($, CALL_MS, $.mcp.call(server, probe, {}))
        if (ran === undefined) return { ...line('failed', `failed: its probe ${probe} timed out after ${CALL_MS / 1000} s`), timedOut: true }
        if (ran.value.isError) return line('failed', `failed: its probe ${probe} reported an error (${quoted(oneLine(firstText(ran.value.content) ?? '', 160))})`)
        return line('ok', `ok (probe ${probe})`)
      } catch (err) {
        return line('failed', `failed: its probe ${probe} didn't run (${quoted(why(err))})`)
      }
    }),
  )
  return [...lines, ...checked]
}

/**
 * The Bash env line of a check: the verdict on the env as Bash runs with it now (before any dedupe
 * the check makes), or no verdict when it couldn't be measured; `said` is the line.
 */
type EnvLine = { readonly verdict: EnvVerdict | undefined; readonly said: string; readonly hasRefused?: boolean; readonly damaged?: readonly string[] }

/** The files a dedupe left as they were, and why, as a phrase; empty when it left none. */
function leftAlone(outcome: DedupeOutcome): string {
  if (outcome.kind === 'under') return ''
  // The plugin's own words as they are; an error from outside it (another plugin's refusal) quoted.
  const left = outcome.files.flatMap(f => {
    if (!('left' in f) || f.left === 'nothing-to-drop') return []
    const said = [f.why ?? f.left.replace(/-/g, ' '), ...(f.error === undefined ? [] : [quoted(oneLine(f.error, 160))])].join(': ')
    return [`${f.name} (${said})`]
  })
  return left.length === 0 ? '' : `; left as ${left.length === 1 ? 'it was' : 'they were'}: ${left.join(', ')}`
}

/**
 * Measures the env script of the session whose env folder is `folder`, and when it is AT RISK or
 * BROKEN and the envDedupe setting is on, dedupes the folder (over 2 KB only) and says so; then names
 * each env file a dedupe may have left damaged, until it reads as plain assignments again.
 */
async function measureEnv($: EngineInterface, folder: string): Promise<EnvLine> {
  const line = await measureNow($, folder)
  const known = damaged.get(folder)
  for (const name of [...(known ?? [])]) {
    const text = await $.fs.read(`${folder}\\${name}`).catch(() => undefined)
    if (text !== undefined && !('refused' in dedupe(text))) known?.delete(name)
  }
  const names = [...(known ?? [])]
  if (names.length === 0) return line
  const note = names.map(name => `${name} may be damaged (a dedupe's rewrite and putting it back both failed; its earlier text is in ${name}.orig and ${name}.bak)`)
  return { ...line, damaged: names, said: `${line.said}. ${note.join('; ')}` }
}

/**
 * Records the files a dedupe of `folder` may have left damaged, and says so at once in a toast
 * naming each and its backups: every Bash call may fail until it is put back.
 */
function noteDamaged($: EngineInterface, folder: string, outcome: DedupeOutcome): void {
  if (outcome.kind !== 'done') return
  const names = outcome.files.flatMap(f => ('left' in f && f.left === 'restore-failed' ? [f.name] : []))
  if (names.length === 0) return
  const known = damaged.get(folder) ?? new Set<string>()
  for (const name of names) known.add(name)
  damaged.set(folder, known)
  for (const name of names) {
    $.ui.toast(`self-check: the env file ${name} may be damaged: the dedupe's rewrite failed, and so did putting it back. Its earlier text is in ${name}.orig and ${name}.bak. Every Bash call may fail until it is put back.`)
  }
}

/** The env line from what the env script measures now, and what a dedupe did about it. */
async function measureNow($: EngineInterface, folder: string): Promise<EnvLine> {
  let now: EnvReading
  try {
    now = await readEnv($, folder)
  } catch (err) {
    return { verdict: undefined, said: `Bash env: not measured: its files can't be read (${quoted(why(err))})` }
  }
  const verdict = verdictOf(now.inlined)
  const head = `Bash env: ${verdict}: every Bash call carries ${grouped(now.inlined)} characters of session env, ${roomPhrase(now.inlined)} before Git Bash's cut at ${grouped(GIT_BASH_LIMIT)}`
  if (verdict === 'OK') return { verdict, said: head }
  if (!envDedupe) return { verdict, said: `${head}. Not deduped: the envDedupe setting is off` }
  let outcome: DedupeOutcome | undefined
  try {
    outcome = await boundedDedupe($, folder)
  } catch (err) {
    return { verdict, said: `${head}. The dedupe failed (${quoted(why(err))})` }
  }
  if (outcome === undefined) return { verdict, said: `${head}. The dedupe didn't finish within ${(ENV_MS + ENV_GRACE_MS) / 1000} s; it starts no write after ${ENV_MS / 1000} s` }
  $.ui.log(outcomeLine(outcome), { to: 'debug' })
  noteDamaged($, folder, outcome)
  if (outcome.kind === 'under') return { verdict, said: `${head}. Not deduped: its setup and sessionstart files hold ${grouped(outcome.bytes)} bytes, at or under ${grouped(DEDUPE_OVER)}` }
  const hasRefused = refusedFiles(outcome).length > 0
  if (rewritten(outcome).length === 0) {
    const left = leftAlone(outcome)
    return { verdict, hasRefused, said: left === '' ? `${head}. Nothing to dedupe: each variable is set once` : `${head}. Not deduped${left}` }
  }
  let after: EnvReading
  try {
    after = await readEnv($, folder)
  } catch (err) {
    return { verdict, hasRefused, said: `${head}. Deduped now, but the files can't be read again (${quoted(why(err))})${leftAlone(outcome)}. ${AFTER_DEDUPE}` }
  }
  return {
    verdict,
    hasRefused,
    said: `${head}. Deduped now to ${grouped(after.inlined)} characters (${verdictOf(after.inlined)}), the same environment${leftAlone(outcome)}. ${AFTER_DEDUPE}`,
  }
}

/**
 * The dedupe of `folder` under the env guard's deadline: a timer marks it stopped at 5 s, so no
 * write starts after that; one already under way, and putting a file back after it, are waited for
 * 5 s more. Undefined when even that runs out; the flag stays set, so nothing more starts.
 */
async function boundedDedupe($: EngineInterface, folder: string): Promise<DedupeOutcome | undefined> {
  let isStopped = false
  const deadline = $.clock.after(ENV_MS, () => {
    isStopped = true
  })
  try {
    const done = await within($, ENV_MS + ENV_GRACE_MS, dedupeFolder($, folder, { stop: { isStopped: () => isStopped } }))
    return done?.value
  } finally {
    isStopped = true
    deadline.cancel()
  }
}

/** The Bash env line for session `id`: undefined off Windows, or where the session id isn't one. */
async function envOf($: EngineInterface, id: string | undefined): Promise<EnvLine | undefined> {
  let folder: string | undefined
  try {
    folder = await envFolder($, id)
  } catch {
    return undefined
  }
  if (folder === undefined) return undefined
  // Reading the files gets 10 s; a dedupe in between has its own deadline and grace on top.
  const bound = CALL_MS + ENV_MS + ENV_GRACE_MS
  try {
    const measured = await within($, bound, measureEnv($, folder))
    return measured?.value ?? { verdict: undefined, said: `Bash env: not measured: its files weren't read within ${bound / 1000} s` }
  } catch (err) {
    return { verdict: undefined, said: `Bash env: not measured (${quoted(why(err))})` }
  }
}

/** A check's lines: one per tool, in order (Bash, PowerShell, the MCP servers), and Bash's env line. */
type Checked = { readonly lines: CheckLine[]; readonly env: EnvLine | undefined }

/** The whole check, for session `id`. */
async function check($: EngineInterface, id: string | undefined): Promise<Checked> {
  let tools: readonly ToolInfo[] | string
  try {
    tools = await $.tool.list()
  } catch (err) {
    tools = why(err)
  }
  // Unlisted only when the list was read and lacks it; an unreadable list still tries the call.
  const has = (name: string): boolean => typeof tools === 'string' || tools.some(t => t.name === name)
  const bash = await shell($, 'Bash', has('Bash'))
  const env = bash.status === 'absent' ? undefined : await envOf($, id)
  const powershell = await shell($, 'PowerShell', has('PowerShell'))
  return { lines: [bash, powershell, ...(await servers($, tools))], env }
}

/** Whether a dead Bash is to be put down to its env: measured at risk, or not measured on Windows. */
function envSuspect(env: EnvLine | undefined): boolean {
  return env !== undefined && env.verdict !== 'OK'
}

/** The answer: a summary line, one line per tool (Bash's env after Bash), and how to repair what failed. */
function answer({ lines, env }: Checked): string {
  const failed = lines.filter(l => l.status === 'failed')
  const head = failed.length === 0 ? 'self-check: no tool failed.' : `self-check: ${failed.length} failed (${failed.map(l => l.name).join(', ')}).`
  const isBashDead = failed.some(l => l.name === 'Bash')
  const isEnvAtRisk = env?.verdict === 'AT RISK' || env?.verdict === 'BROKEN'
  const isDamaged = (env?.damaged?.length ?? 0) > 0
  const hints = [
    ...(isDamaged ? [DAMAGED_HINT] : []),
    ...(isEnvAtRisk || (isBashDead && envSuspect(env)) ? [ENV_HINT] : []),
    ...(isEnvAtRisk && env?.hasRefused === true ? [REFUSED_HINT] : []),
    ...(failed.some(l => l.name !== 'Bash') || (isBashDead && !envSuspect(env) && !isDamaged) ? [RESTART_HINT] : []),
    ...(failed.some(l => l.name.startsWith('mcp:')) ? [MCP_HINT] : []),
  ]
  const said = lines.flatMap(l => (l.name === 'Bash' && env !== undefined ? [l.said, env.said] : [l.said]))
  return [head, ...said, ...hints].join('\n')
}

/**
 * The env guard at a session start: dedupes session `id`'s setup and sessionstart files once they total over 2 KB, and
 * not in a `claude --cloud` start (#126), asked only once one is due. Never throws.
 */
async function guardAtStart($: EngineInterface, id: string | undefined): Promise<void> {
  try {
    const folder = await envFolder($, id)
    if (folder === undefined) return
    // Not due: the dedupe would leave every file as it is, and say nothing.
    if (!(await isDedupeDue($, folder))) return
    if (await isCloudStart($)) return
    const outcome = await boundedDedupe($, folder)
    if (outcome === undefined) $.ui.log(`session env: the dedupe didn't finish within ${(ENV_MS + ENV_GRACE_MS) / 1000} s; it starts no write after ${ENV_MS / 1000} s`, { to: 'debug' })
    else if (outcome.kind === 'done') {
      $.ui.log(outcomeLine(outcome), { to: 'debug' })
      noteDamaged($, folder, outcome)
    }
  } catch (err) {
    $.ui.log(`session env: the dedupe failed (${why(err)})`, { to: 'debug' })
  }
}

/** Writes the check's record for conversation `id`: the failed tools by name only. Never throws. */
async function record($: EngineInterface, id: string | undefined, lines: readonly CheckLine[]): Promise<void> {
  try {
    const local = await $.env.get('LOCALAPPDATA')
    if (!isSafeFolder(local) || id === undefined) return
    const path = selfcheckPath(stateFolder(local), id)
    if (path === undefined) return
    const failed = lines.filter(l => l.status === 'failed').map(l => l.name)
    await $.fs.write(path, selfcheckRecord(await $.clock.now(), failed))
  } catch (err) {
    $.ui.log(`the check's record wasn't written (${why(err)}).`)
  }
}

/** The session's id, or undefined when it can't be read. */
async function sessionId($: EngineInterface): Promise<string | undefined> {
  try {
    return await $.session.id()
  } catch {
    return undefined
  }
}

/**
 * The check at resume, once no turn is running: says nothing when every tool answered. A first check
 * whose every failure is a timeout (`retry` false) says and records nothing yet: it runs once more,
 * RETRY_MS later, and only that one's failures are said.
 */
async function atIdle($: EngineInterface, id: string, retry = false): Promise<void> {
  if (inTurn) {
    waiting = { id, retry }
    return
  }
  // A /clear or a switch since the resume: this process runs another conversation now, and the check
  // (its env folder above all) is not this one's to make.
  if ((await sessionId($)) !== id) return
  // #126: no check, and no record, in a `claude --cloud` start (cloud-start.ts).
  if (await isCloudStart($)) return
  const checked = await check($, id)
  const failed = checked.lines.filter(l => l.status === 'failed')
  const names = failed.map(l => l.name).join(', ')
  if (!retry && failed.length > 0 && failed.every(l => l.timedOut === true)) {
    $.ui.log(`self-check at resume: ${names} timed out; checking once more in ${RETRY_MS / 1000} s before saying so`, { to: 'debug' })
    $.clock.after(RETRY_MS, () => void atIdle($, id, true))
    return
  }
  await record($, id, checked.lines)
  if (failed.length === 0) {
    if (retry) $.ui.log('self-check at resume: slow at first; every tool answered on the retry', { to: 'debug' })
    return
  }
  $.ui.toast(
    failed.some(l => l.name === 'Bash') && (checked.env?.damaged?.length ?? 0) > 0
      ? `self-check at resume: ${names} failed. An env file may be damaged; the note Claude reads names it.`
      : failed.some(l => l.name === 'Bash') && envSuspect(checked.env)
      ? `self-check at resume: ${names} failed. Bash's session env may have grown too long; the note Claude reads says how to repair it.`
      : `self-check at resume: ${names} failed. A fresh process usually repairs a dead tool (restart_after_turn).`,
  )
  try {
    await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: `self-check ran at resume. ${answer(checked)}` }] } })
  } catch {
    // The toast has told the person.
  }
}

/**
 * The conversations whose quiet check at resume the partner scheduled (#53): the classic SessionStart of the same
 * resume, arriving after it, schedules none, so the check runs once.
 */
const partnerChecked = new Set<string>()

/**
 * #53: the classic SessionStart's work at this process's start, where no classic hook reached the plugin within
 * START_GRACE_MS of session.start (classic.ts, startPartner): the env guard, and in a conversation that already has
 * prompts (`--resume`, `--continue`), the quiet check RESUME_MS later.
 */
async function guardedStart($: EngineInterface, id: string, source: StartSource): Promise<void> {
  if (envDedupe) await guardAtStart($, id)
  if (!checkAtResume || source !== 'resume') return
  partnerChecked.add(id)
  $.clock.after(RESUME_MS, () => void atIdle($, id))
}

/**
 * #53: the classic SessionStart's work at an in-process /clear or /resume, where none reached the plugin (classic.ts,
 * moveLook): the env guard, and at a /resume the quiet check RESUME_MS later, for the conversation moved to.
 */
async function moved($: EngineInterface, move: Move): Promise<void> {
  if (envDedupe) await guardAtStart($, move.to)
  if (move.reason !== 'resume' || !checkAtResume) return
  partnerChecked.add(move.to)
  $.clock.after(RESUME_MS, () => void atIdle($, move.to))
}

/** #53: the shared partner code's two keys (classic.ts), in this plugin's own $.state, read and written here by name. */
const classicRef = { plugin: 'self-check', key: 'classic' } as const
const startedRef = { plugin: 'self-check', key: 'started' } as const

/** #53: this plugin's $.state, as the shared partner code reads and writes it (classic.ts, ClassicIo). */
function classicIo($: EngineInterface): ClassicIo {
  return {
    get: async key => (key === 'classic' ? (await $.state.get(classicRef)).value : (await $.state.get(startedRef)).value),
    set: (key, value) => (key === 'classic' ? $.state.set(classicRef, value === true) : $.state.set(startedRef, typeof value === 'string' ? value : null)),
  }
}

export const register: Register = (on, options) => {
  configureUpdateCheck('self-check', options)
  // #53: the classic SessionStart's partners, which act only where no classic hook reaches this process (classic.ts).
  configureClassic()
  // #126: whether this process is a `claude --cloud` start, asked again by this load (cloud-start.ts).
  configureCloudStart()
  partnerChecked.clear()
  checkAtResume = options.checkAtResume !== 'off'
  envDedupe = options.envDedupe !== 'off'
  damaged.clear()
  steps.clear()
  startedKept = undefined
  probes = Array.isArray(options.probes) ? options.probes.filter((p): p is string => typeof p === 'string') : []

  // First, so it is outermost on this plugin's tools: it sees each answer, and adds the update
  // notice when one is due. It never waits on the check; see update-check.ts.
  on('tool.call', { tool: /^mcp__self-check__/ }, async ($, e, next) => withUpdateNotice($, e, await next(e))).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.tool.register({
      name: 'tools_check',
      description: DESCRIPTION,
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'session_check',
      description: SESSION_DESCRIPTION,
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      isDeferred: false,
      isReadOnly: true,
    })
    loadUpdateCheck($)
    // #53: where the classic SessionStart doesn't reach this plugin, its partner takes this process's start up: only on
    // the process's first start, never a reload or an enable partway through a session. Awaited for its bounded reads
    // (whether this is the first start), which must come before turn one; its timers then wait START_GRACE_MS for a
    // classic hook, and for the id to settle.
    await startPartner($, classicIo($), (id, source) => guardedStart($, id, source))
    return started
  })

  // #53: a /clear or a /resume, where no classic SessionStart will name the conversation it moves to: looked for from
  // here (moveLook), and taken up as that SessionStart would take it (moved). Before the engine's end step: a memory
  // read, a clock read and the look's timer, inside the session end's one short bound.
  on('session.end', async ($, e, next) => {
    await moveBegins($, classicIo($), e, move => moved($, move))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: TOOL }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: SUBAGENT }
    const id = await sessionId($)
    const checked = await check($, id)
    await record($, id, checked.lines)
    return { result: answer(checked) }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'self-check: the check failed to run.' }))

  // A subagent may call it: it only reads, and its lines are the subagent's own where the engine has them.
  on('tool.call', { tool: SESSION_TOOL }, async ($, e) => ({ result: await sessionAnswer($, e.agentId) })).catch(($, e, next) => (next.called ? next(e) : { deny: 'self-check: session_check failed to run.' }))

  // The effort in force is known only from the model's requests: each loop's last is kept, and passed on untouched.
  on('turn.step', async function* ($, e, next) {
    stepSeen(e)
    return yield* next(e)
  })

  // After the SessionStart hooks beneath have run, of every source: the env guard, awaited, so the
  // session's first Bash call reads what it leaves; then, at a resume, the quiet check 10 s later. It
  // answers with what the chain beneath answered, always: a failure here passes the start through
  // unchanged.
  // #53: first, before anything is awaited, it says classic hooks reach this process, and the partners stand down; a
  // quiet check its partner already scheduled for this resume (it came after the partner's grace) isn't scheduled again.
  on('classic.SessionStart', async ($, e, next) => {
    void classicSeen($, classicIo($), e)
    const done = await next(e)
    if (e.agent_id !== undefined) return done
    if (envDedupe) await guardAtStart($, typeof e.session_id === 'string' ? e.session_id : await sessionId($))
    if (e.source !== 'resume' || !checkAtResume) return done
    const id = e.session_id
    if (partnerChecked.delete(id)) return done
    $.clock.after(RESUME_MS, () => void atIdle($, id))
    return done
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    if (e.agentId === undefined) inTurn = true
    // #53: the word that classic hooks reach this process, put back after a /clear's or a /resume's wipe (classic.ts);
    // and a start whose id never settled, taken up now.
    if (e.agentId === undefined) await keepClassic($, classicIo($))
    if (e.agentId === undefined) void takeOwedStart($, classicIo($))
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) return done
    inTurn = false
    const wait = waiting
    waiting = undefined
    if (wait !== undefined) $.clock.after(SETTLE_MS, () => void atIdle($, wait.id, wait.retry))
    return done
  })
}
