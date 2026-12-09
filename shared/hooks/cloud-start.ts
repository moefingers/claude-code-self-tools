// Whether this process is a `claude --cloud` start (#126): a short-lived local process that creates a cloud session,
// or sends one a message, and exits without running a turn here. Its plugins load, and their start runs; start-time
// work that reaches outside the process (a file or a store record written, a process started, a command, a prompt or
// a reconnect queued, Remote Control) is for a session that runs here, so each plugin skips it there.
//
// Canonical copy: shared/hooks/cloud-start.ts. It is copied, identical, to the plugins named on the next line, each
// at hooks/cloud-start.ts; `node scripts/sync-shared.mjs` writes them. Edit this copy only.
// Copies: self-check, self-desktop, self-reload, self-remote-control, self-restart, self-secret, self-switch, self-update, self-wake
//
// The engine doesn't say it: session.start's input (`cwd`, `surface`, `isInteractive`) and `$.session.info()` read
// the same for a `--cloud` start as for a session at the terminal. So the check reads the process's own command line,
// the way the shared machine code finds the session's claude.exe: one fixed Windows PowerShell script
// (CLOUD_START_SCRIPT), run as the machine code runs its scripts (Windows PowerShell by its known path, no profile,
// the fixed bootstrap, the script on standard input), walks up from itself to the nearest claude.exe, then to the top
// of its unbroken run of claude.exe parents, splits each one's command line into arguments by Windows' rules
// (GET_WORDS), and answers one word (GET_CLOUD_WORD): `cloud` when either holds an argument `--cloud` or
// `--cloud=<value>` before any bare `--`; else `unknown` when no claude.exe is above it or either command line reads
// empty; else `session`. Only the word leaves the script, never a command line: another plugin's process.run hook sees
// a run's output. An option whose value is exactly `--cloud` reads as the flag: the script knows no option's arity.
//
// It fails safe: only `cloud` skips anything. No Windows folder (off Windows), a run that is refused, fails, exits
// other than 0 or answers anything but one of the words reads `unknown`; so does a check that hasn't settled
// CLOUD_START_MS after it began, by the engine's clock (bounded), whatever the run does after. Then the plugin acts as
// it always has.
//
// One answer per process, shared by every plugin that carries this file: the process environment, which all of them
// read and write ($.env; a plugin's $.store is its own alone, and a file on disk), holds it in
// CLAUDE_SELF_TOOLS_CLOUD_START as `<session id> <pid> <word>`, or `<session id> <pid> pending:<when>.<token>` while
// the check runs. The pid is the claude process's own (CLAUDE_PID, as `$.process.hookEnv()` gives it), which no one
// can know before the process exists: whoever starts the process sets its environment before that, so a value it puts
// there (`claude --resume <id>` names the session id ahead of time) never carries this process's pid, and is ignored,
// whatever it says, as is one with no pid or another session id (a process this one starts inherits the variable).
// Only a value this process wrote is read. Where CLAUDE_PID can't be read, nothing is shared: the plugin asks for
// itself. The first plugin to ask, in the order Claude Code runs session.start's chain, claims it (pending, read back
// to see whose claim stands) and starts the run; the others read the word, or wait for the pending one (read every
// SHARED_POLL_MS, within CLOUD_START_MS). A claim CLOUD_START_MS old with no word (its plugin was unloaded mid-check) is
// taken over. Where the environment can't be read or written, the clock or the session id read, a plugin asks for
// itself, as if alone.
//
// self-wake and self-switch, whose start always needs the answer, start it at session.start before their `next`
// (startCloudStart), awaiting only the claim's reads and writes, never the run; so it is usually settled before any
// gate asks. The other plugins ask only when a start-time step that reaches outside the process comes up. Read once
// per load of a plugin (configureCloudStart forgets it, at register). Imports nothing but the engine's types, so
// scripts/*.test.mjs load it in Node.
import type { EngineInterface, Timer } from 'claude-code'

/** What the check found: a `claude --cloud` start, an ordinary session, or nothing it can tell. */
export type CloudStart = 'cloud' | 'session' | 'unknown'

/**
 * How long a check may take, its run and a wait for another plugin's alike; past it, the check reads `unknown`. The
 * run is also given it as its timeout, so the engine ends it then.
 */
export const CLOUD_START_MS = 15_000

/** How often a plugin waiting on another's pending check reads the process environment again. */
export const SHARED_POLL_MS = 100

/** How long startCloudStart waits on the claim's reads and writes before it lets the start go on. */
export const CLAIM_MS = 2000

/** The Windows folder as SystemRoot names it: a drive and one plain folder, such as C:\Windows. */
const SYSTEM_ROOT = /^[A-Za-z]:\\[A-Za-z0-9_ -]{1,64}$/

/** Windows PowerShell by its known path under the Windows folder. */
const powershellOf = (systemRoot: string): string => `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`

/**
 * The -EncodedCommand the script runs under: standard input read to its end, as UTF-8, and run as one script block
 * (the shared machine code's STDIN_BOOTSTRAP, word for word).
 */
export const CLOUD_START_BOOTSTRAP =
  '& ([scriptblock]::Create([IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false)).ReadToEnd()))'

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** `script` as PowerShell's -EncodedCommand takes it: UTF-16LE, then base64 (the machine code's encodeCommand). */
export function encodeCommand(script: string): string {
  const bytes: number[] = []
  for (let i = 0; i < script.length; i += 1) {
    const unit = script.charCodeAt(i)
    bytes.push(unit & 0xff, unit >> 8)
  }
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += BASE64.charAt((n >> 18) & 63) + BASE64.charAt((n >> 12) & 63)
    out += b === undefined ? '=' : BASE64.charAt((n >> 6) & 63)
    out += c === undefined ? '=' : BASE64.charAt(n & 63)
  }
  return out
}

/**
 * Windows PowerShell 5.1's own module folders, and no others (the machine code's PSMODULEPATH_RESET): started from a
 * PowerShell 7 tab, it would otherwise load 7's modules, Get-CimInstance's among them, and fail.
 */
const PSMODULEPATH_RESET =
  '$env:PSModulePath = @(([Environment]::GetFolderPath("MyDocuments") + "\\WindowsPowerShell\\Modules"), ([Environment]::GetFolderPath("ProgramFiles") + "\\WindowsPowerShell\\Modules"), ([Environment]::GetFolderPath("System") + "\\WindowsPowerShell\\v1.0\\Modules")) -join ";"'

/**
 * Get-Proc: one process by its id, with what the walk reads, or $null. Get-Up: a process's parent, only while the
 * parent is older than its child (a process that took a gone parent's id is none), as the machine code's Get-Parent.
 */
const GET_PROCESS = [
  'function Get-Proc([int]$id) { @(Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $id" -Property ProcessId, ParentProcessId, Name, CreationDate, CommandLine)[0] }',
  'function Get-Up($child) {',
  '  if ($null -eq $child -or [long]$child.ParentProcessId -le 0) { return $null }',
  '  $up = Get-Proc ([int]$child.ParentProcessId)',
  '  if ($null -ne $up -and $up.CreationDate -le $child.CreationDate) { return $up }',
  '  return $null',
  '}',
]

/**
 * Get-Words: a command line's arguments after the program's name, one to the pipeline each, by the rules a Windows
 * program's runtime splits them by: the name runs to the next quote when it starts with one, else to the first space
 * or tab; after it, spaces and tabs outside quotes end an argument; a quote begins or ends a quoted run (two quotes
 * inside one stand for one); backslashes are plain unless a quote follows them: then each two are one, and an odd one
 * left makes the quote plain. Characters by their codes ([char]34 a quote, [char]92 a backslash, [char]32 a space,
 * [char]9 a tab), so no quoting of this text can change them.
 */
export const GET_WORDS = [
  'function Get-Words([string]$line) {',
  '  $n = $line.Length',
  '  $i = 0',
  '  while ($i -lt $n -and ($line[$i] -eq [char]32 -or $line[$i] -eq [char]9)) { $i++ }',
  '  if ($i -lt $n -and $line[$i] -eq [char]34) {',
  '    $i++',
  '    while ($i -lt $n -and $line[$i] -ne [char]34) { $i++ }',
  '    $i++',
  '  } else {',
  '    while ($i -lt $n -and $line[$i] -ne [char]32 -and $line[$i] -ne [char]9) { $i++ }',
  '  }',
  '  $sb = New-Object System.Text.StringBuilder',
  '  $has = $false',
  '  $quoted = $false',
  '  while ($i -lt $n) {',
  '    $c = $line[$i]',
  '    if ($c -eq [char]92) {',
  '      $count = 0',
  '      while ($i -lt $n -and $line[$i] -eq [char]92) { $count++; $i++ }',
  '      if ($i -lt $n -and $line[$i] -eq [char]34) {',
  '        [void]$sb.Append([char]92, [int][Math]::Floor($count / 2))',
  '        if ($count % 2 -eq 1) { [void]$sb.Append([char]34); $i++ }',
  '      } else {',
  '        [void]$sb.Append([char]92, [int]$count)',
  '      }',
  '      $has = $true',
  '      continue',
  '    }',
  '    if ($c -eq [char]34) {',
  '      if ($quoted -and ($i + 1) -lt $n -and $line[$i + 1] -eq [char]34) { [void]$sb.Append([char]34); $i += 2 } else { $quoted = -not $quoted; $i++ }',
  '      $has = $true',
  '      continue',
  '    }',
  '    if (-not $quoted -and ($c -eq [char]32 -or $c -eq [char]9)) {',
  '      if ($has) { $sb.ToString(); [void]$sb.Clear(); $has = $false }',
  '      $i++',
  '      continue',
  '    }',
  '    [void]$sb.Append($c)',
  '    $has = $true',
  '    $i++',
  '  }',
  '  if ($has) { $sb.ToString() }',
  '}',
]

/** Test-Cloud: whether a command line's arguments hold `--cloud` (or `--cloud=<value>`) before any bare `--`. */
export const TEST_CLOUD = [
  'function Test-Cloud([string]$line) {',
  '  foreach ($word in @(Get-Words $line)) {',
  "    if ($word -ceq '--') { return $false }",
  "    if ($word -ceq '--cloud' -or $word.StartsWith('--cloud=', [StringComparison]::Ordinal)) { return $true }",
  '  }',
  '  return $false',
  '}',
]

/**
 * Get-CloudWord: the word for two command lines, the nearest claude.exe's and the top of its run's (the same line twice
 * when they are one process): `cloud` when either holds the flag; else `unknown` when either reads empty (a claude.exe
 * in its last moments reads so); else `session`.
 */
export const GET_CLOUD_WORD = [
  'function Get-CloudWord([string]$near, [string]$top) {',
  "  if ((Test-Cloud $near) -or (Test-Cloud $top)) { return 'cloud' }",
  "  if ($near.Trim() -eq '' -or $top.Trim() -eq '') { return 'unknown' }",
  "  return 'session'",
  '}',
]

/** The check's script: the walk to this session's claude.exe, then the one word for its command lines. */
export const CLOUD_START_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  PSMODULEPATH_RESET,
  ...GET_PROCESS,
  ...GET_WORDS,
  ...TEST_CLOUD,
  ...GET_CLOUD_WORD,
  'try {',
  // The nearest claude.exe above this script, then the top of its unbroken run of claude.exe parents, so a helper
  // process of the session's own is never taken for the session (the machine code's walk); both are read.
  '  $near = $null',
  '  $at = Get-Proc $PID',
  '  for ($i = 0; $i -lt 8 -and $null -ne $at; $i++) {',
  '    $at = Get-Up $at',
  "    if ($null -ne $at -and \"$($at.Name)\" -eq 'claude.exe') { $near = $at; break }",
  '  }',
  "  if ($null -eq $near) { [Console]::Out.WriteLine('unknown'); exit 0 }",
  '  $top = $near',
  '  for ($i = 0; $i -lt 8; $i++) {',
  '    $up = Get-Up $top',
  "    if ($null -eq $up -or \"$($up.Name)\" -ne 'claude.exe') { break }",
  '    $top = $up',
  '  }',
  '  [Console]::Out.WriteLine((Get-CloudWord "$($near.CommandLine)" "$($top.CommandLine)"))',
  "} catch { [Console]::Out.WriteLine('unknown') }",
].join('\r\n')

/** The check's answer from the script's standard output: its one word, else `unknown`. */
export function readCloudStart(stdout: unknown): CloudStart {
  if (typeof stdout !== 'string') return 'unknown'
  const lines = stdout
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line !== '')
  const only = lines.length === 1 ? lines[0] : undefined
  return only === 'cloud' || only === 'session' ? only : 'unknown'
}

/** A session id, as `claude --resume` takes it. */
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** A process id, as CLAUDE_PID gives one. */
const PID = /^[1-9]\d{0,9}$/

/**
 * The shared answer as the process environment holds it: a session id and the claude process's id, then a word, or a
 * pending claim: when it was made (the engine's clock, base 36) and its token.
 */
const SHARED = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}) ([1-9]\d{0,9}) (?:(cloud|session|unknown)|pending:([0-9a-z]{1,12})\.([0-9a-z]{1,16}))$/

/** What the process environment says for this process: its word, a pending claim (when made, and its token), or nothing. */
export type Shared = CloudStart | { readonly at: number; readonly token: string } | undefined

/**
 * The shared value read for session `id` in the claude process `pid`: a word, a pending claim, or nothing (absent,
 * another session's or another process's, one with no pid, malformed).
 */
export function readShared(value: unknown, id: string, pid: string): Shared {
  const found = typeof value === 'string' ? SHARED.exec(value) : null
  if (found === null || found[1] !== id || found[2] !== pid) return undefined
  if (found[3] !== undefined) return found[3] as CloudStart
  return { at: Number.parseInt(found[4] ?? '', 36), token: found[5] ?? '' }
}

/** The shared value of a word. */
export const wordValue = (id: string, pid: string, word: CloudStart): string => `${id} ${pid} ${word}`

/** The shared value of a pending claim made at `at` with `token`. */
export const pendingValue = (id: string, pid: string, at: number, token: string): string => `${id} ${pid} pending:${Math.max(0, Math.floor(at)).toString(36)}.${token}`

/** This load's check: undefined until a start-time step first asks. */
let reading: Promise<CloudStart> | undefined

/** At register: a new load asks again. */
export function configureCloudStart(): void {
  reading = undefined
}

/** The check itself: the script in Windows PowerShell, its one word; `unknown` on anything else. Never throws. */
async function check($: EngineInterface): Promise<CloudStart> {
  try {
    const root = (await $.env.get('SystemRoot'))?.replace(/\\+$/, '')
    if (root === undefined || !SYSTEM_ROOT.test(root)) return 'unknown'
    const ran = await $.process.run([powershellOf(root), '-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand(CLOUD_START_BOOTSTRAP)], {
      stdin: CLOUD_START_SCRIPT,
      timeoutMs: CLOUD_START_MS,
    })
    return ran.exitCode === 0 ? readCloudStart(ran.stdout) : 'unknown'
  } catch {
    return 'unknown'
  }
}

/** `work`'s answer, or `or` once `ms` have passed by the engine's clock (where there is one) without it. Never rejects. */
function within<T>($: EngineInterface, work: Promise<T>, ms: number, or: T): Promise<T> {
  return new Promise(resolve => {
    let timer: Timer | undefined
    try {
      timer = $.clock.after(ms, () => resolve(or))
    } catch {
      timer = undefined
    }
    work.then(
      value => {
        timer?.cancel()
        resolve(value)
      },
      () => {
        timer?.cancel()
        resolve(or)
      },
    )
  })
}

/** The session's id, when it reads as one; undefined otherwise. Never throws. */
async function sessionOf($: EngineInterface): Promise<string | undefined> {
  try {
    const id = await $.session.id()
    return typeof id === 'string' && SESSION.test(id) ? id : undefined
  } catch {
    return undefined
  }
}

/**
 * The claude process's own id (CLAUDE_PID, from `$.process.hookEnv()`, which also makes the plugin's data folder when it
 * isn't there), when it reads as one; undefined otherwise. Never throws.
 */
async function pidOf($: EngineInterface): Promise<string | undefined> {
  try {
    const pid = (await $.process.hookEnv()).CLAUDE_PID
    return typeof pid === 'string' && PID.test(pid) ? pid : undefined
  } catch {
    return undefined
  }
}

/** This process, as the shared value names it: its session id and the claude process's id. */
type Self = { readonly id: string; readonly pid: string }

/** The shared value for this process. Never throws: unread is nothing. */
async function sharedOf($: EngineInterface, self: Self): Promise<Shared> {
  try {
    return readShared(await $.env.get('CLAUDE_SELF_TOOLS_CLOUD_START'), self.id, self.pid)
  } catch {
    return undefined
  }
}

/** Writes the shared value; whether it was set. Never throws. */
async function share($: EngineInterface, value: string): Promise<boolean> {
  try {
    const done = await $.env.set('CLAUDE_SELF_TOOLS_CLOUD_START', value)
    return done.deny === undefined
  } catch {
    return false
  }
}

/** A wait of `ms` on the engine's clock; false when there is no clock to wait on. */
function pause($: EngineInterface, ms: number): Promise<boolean> {
  return new Promise(resolve => {
    try {
      $.clock.after(ms, () => resolve(true))
    } catch {
      resolve(false)
    }
  })
}

/** The engine's clock now, or undefined where there is none. Never throws. */
async function nowOf($: EngineInterface): Promise<number | undefined> {
  try {
    return await $.clock.now()
  } catch {
    return undefined
  }
}

/**
 * Another plugin's pending check in this process, waited for from `begun`: its word once the environment holds it,
 * read every SHARED_POLL_MS. `unknown` once CLOUD_START_MS have passed (the wait ends there, as the caller's bound
 * does). This load's own check instead when the claim is gone with no word, or there is no clock to wait on.
 */
async function waitShared($: EngineInterface, self: Self, begun: number): Promise<CloudStart> {
  for (;;) {
    if (!(await pause($, SHARED_POLL_MS))) return check($)
    const known = await sharedOf($, self)
    if (typeof known === 'string') return known
    if (known === undefined) return check($)
    const now = await nowOf($)
    if (now === undefined || now - begun >= CLOUD_START_MS) return 'unknown'
  }
}

/**
 * This load's answer: the process's shared one when another plugin of this process has it or is getting it, else this
 * load's own check, claimed and shared. `claimed` is called once the claim's reads and writes are done, before the run
 * or the wait. Without the session id, the claude process's id or the clock, nothing is shared: its own check alone.
 */
async function settle($: EngineInterface, claimed: () => void): Promise<CloudStart> {
  const id = await sessionOf($)
  const pid = id === undefined ? undefined : await pidOf($)
  const now = pid === undefined ? undefined : await nowOf($)
  if (id === undefined || pid === undefined || now === undefined) {
    claimed()
    return check($)
  }
  const self: Self = { id, pid }
  const known = await sharedOf($, self)
  if (typeof known === 'string') {
    claimed()
    return known
  }
  if (known !== undefined && now - known.at < CLOUD_START_MS) {
    claimed()
    return waitShared($, self, now)
  }
  // None of this process's, or a claim a load left unfinished: this load's claim, written, then read back. The last
  // claim written stands, and only its owner runs the check; the others wait for its word.
  const token = Math.random().toString(36).slice(2, 12) || 'x'
  const back = (await share($, pendingValue(id, pid, now, token))) ? await sharedOf($, self) : undefined
  claimed()
  if (typeof back === 'string') return back
  if (back !== undefined && back.token !== token) return waitShared($, self, now)
  const word = await check($)
  // Shared only where the claim was: an environment that took no write keeps nothing.
  if (back !== undefined) await share($, wordValue(id, pid, word))
  return word
}

/** Whether this process is a `claude --cloud` start, as far as can be told: read once per load, bounded. Never rejects. */
export function cloudStart($: EngineInterface): Promise<CloudStart> {
  reading ??= within<CloudStart>($, settle($, () => undefined), CLOUD_START_MS, 'unknown')
  return reading
}

/**
 * At session.start, awaited before `next(e)`, in a plugin whose start always needs the answer: this load's check begins
 * now (claimed for the process, or the shared one taken up), and this waits only for the claim's reads and writes, at
 * most CLAIM_MS, never for the run. Never rejects.
 */
export async function startCloudStart($: EngineInterface): Promise<void> {
  if (reading !== undefined) return
  let claimed: () => void = () => undefined
  const isClaimed = new Promise<void>(resolve => (claimed = resolve))
  reading = within<CloudStart>($, settle($, () => claimed()), CLOUD_START_MS, 'unknown')
  await within<void>($, isClaimed, CLAIM_MS, undefined)
}

/** True only when this process is known to be a `claude --cloud` start; an ordinary session, or one it can't tell, is false. */
export async function isCloudStart($: EngineInterface): Promise<boolean> {
  return (await cloudStart($)) === 'cloud'
}

/** Runs `work` unless this process is a `claude --cloud` start (#126): start-time work that reaches outside the process. */
export async function unlessCloudStart($: EngineInterface, work: () => Promise<unknown>): Promise<void> {
  if (await isCloudStart($)) return
  await work()
}
