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
// of its unbroken run of claude.exe parents, reads that process's command line, splits it into arguments by Windows'
// rules (GET_WORDS), and answers one word: `cloud` when an argument before any bare `--` is `--cloud` or
// `--cloud=<value>`, `session` when none is, `unknown` when no claude.exe is above it or its command line reads empty.
// Only the word leaves the script, never the command line: another plugin's process.run hook sees a run's output.
//
// It fails safe: only `cloud` skips anything. No Windows folder (off Windows), a run that is refused, fails, exits
// other than 0, outlasts CLOUD_START_MS or answers anything but one of the words reads `unknown`, and the plugin acts
// as it always has.
//
// Read once per load of the plugin (configureCloudStart forgets it, at register), and only when a start-time step
// that would reach outside the process comes up: a start with none starts no check. Imports nothing but the engine's
// types, so scripts/*.test.mjs load it in Node.
import type { EngineInterface } from 'claude-code'

/** What the check found: a `claude --cloud` start, an ordinary session, or nothing it can tell. */
export type CloudStart = 'cloud' | 'session' | 'unknown'

/** How long the check's run may take; past it, the engine ends it, and the check reads `unknown`. */
export const CLOUD_START_MS = 15_000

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

/** The check's script: the walk to this session's claude.exe, then its command line's one word. */
export const CLOUD_START_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  PSMODULEPATH_RESET,
  ...GET_PROCESS,
  ...GET_WORDS,
  ...TEST_CLOUD,
  'try {',
  // The nearest claude.exe above this script, then the top of its unbroken run of claude.exe parents, so a helper
  // process of the session's own is never taken for the session (the machine code's walk).
  '  $session = $null',
  '  $at = Get-Proc $PID',
  '  for ($i = 0; $i -lt 8 -and $null -ne $at; $i++) {',
  '    $at = Get-Up $at',
  "    if ($null -ne $at -and \"$($at.Name)\" -eq 'claude.exe') { $session = $at; break }",
  '  }',
  "  if ($null -eq $session) { [Console]::Out.WriteLine('unknown'); exit 0 }",
  '  for ($i = 0; $i -lt 8; $i++) {',
  '    $up = Get-Up $session',
  "    if ($null -eq $up -or \"$($up.Name)\" -ne 'claude.exe') { break }",
  '    $session = $up',
  '  }',
  '  $line = "$($session.CommandLine)"',
  // A claude.exe in its last moments reads an empty command line: nothing to tell by.
  "  if ($line.Trim() -eq '') { [Console]::Out.WriteLine('unknown'); exit 0 }",
  "  if (Test-Cloud $line) { [Console]::Out.WriteLine('cloud') } else { [Console]::Out.WriteLine('session') }",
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

/** Whether this process is a `claude --cloud` start, as far as can be told: read once per load. Never rejects. */
export function cloudStart($: EngineInterface): Promise<CloudStart> {
  reading ??= check($)
  return reading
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
