// What self-flush runs and reads, as pure text and functions: the command lines, the elevated command and its paste line,
// the answers' parsing and the words the person reads. register.ts does the engine's work with them.
//
// Every program is named by a literal path: never %SystemRoot%, %ComSpec% or a variable as the session has it.
// It imports nothing, so scripts/*.test.mjs load it under plain Node.

/** Windows PowerShell 5.1, cmd.exe, schtasks.exe, by their known paths. */
export const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
export const CMD = 'C:\\Windows\\System32\\cmd.exe'
export const SCHTASKS = 'C:\\Windows\\System32\\schtasks.exe'

/** The task, the script it runs, and the log it writes: the names a task set up by hand, outside this plugin, may already use. */
export const TASK = '\\MachineAdmin\\FlushFileCache'
export const SCRIPT_PATH = 'C:\\Program Files\\MachineAdmin\\flush-file-cache.ps1'
export const LOG_PATH = 'C:\\ProgramData\\MachineAdmin\\flush-file-cache.log'
/** The folder Windows PowerShell and cmd.exe start in, and the PATH they are given. */
export const SYSTEM_FOLDER = 'C:\\Windows\\System32'
export const SYSTEM_PATH = 'C:\\Windows\\System32;C:\\Windows;C:\\Windows\\System32\\Wbem;C:\\Windows\\System32\\WindowsPowerShell\\v1.0'
/** What the task runs: the script by its full path, and nothing else. */
export const TASK_ARGUMENTS = `-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${SCRIPT_PATH}"`
export const FOLDERS = ['C:\\Program Files\\MachineAdmin', 'C:\\ProgramData\\MachineAdmin'] as const

/** The words of the one line a machine that isn't Windows is told, once. */
export const WINDOWS_ONLY = 'self-flush is for Windows only, so it adds nothing here. Linux and macOS hand this memory back by themselves. You can uninstall it.'
export const NOT_SET_UP = 'Not set up yet. Type /FlushFileCacheSetup once: Windows asks for permission, and you press Yes.'

/** How often a wait looks at the task and its log. */
export const POLL_MS = 2000
/** The polls of the tool's whole wait, a minute, and the fewest before any wait gives up on a task that isn't running. */
export const POLLS = 30
/** The polls of one of the command's processes: eight minutes. */
export const LEG_POLLS = 240
/** The most processes one command waits in: sixteen minutes, the task's time limit and one more, whatever limit a task has. */
export const COMMAND_LEGS = 2
/** The seconds by the clock after which a wait ends, whatever its polls: below its process's time, which starts PowerShell too. */
export const TOOL_SECONDS = 70
export const LEG_SECONDS = 510
/** The reads of the task's state that may fail in a row before a wait gives up on it. */
export const UNREAD_READS = 5
/** The result Task Scheduler records for a run it ended: at the task's time limit, say. */
export const CUT_OFF_RESULT = 267014
/** How long after a "still running" answer the next call still reports that run, and starts none. */
export const PENDING_MS = 60 * 60_000
/** A second call of the tool within this long answers with the last run. */
export const REPEAT_MS = 60_000
/** Plenty of free memory: at least this much, and a quarter of all. */
export const PLENTY_MB = 8 * 1024

// ---------------------------------------------------------------------------------------------
// Encoding.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Bytes in base64. */
export function base64(bytes: readonly number[]): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0
    const b = bytes[i + 1] ?? 0
    const c = bytes[i + 2] ?? 0
    const n = (a << 16) | (b << 8) | c
    out += ALPHABET.charAt((n >> 18) & 63) + ALPHABET.charAt((n >> 12) & 63)
    out += i + 1 < bytes.length ? ALPHABET.charAt((n >> 6) & 63) : '='
    out += i + 2 < bytes.length ? ALPHABET.charAt(n & 63) : '='
  }
  return out
}

/** A text's UTF-8 bytes in base64: what the elevated command carries the setup file's path in, whatever characters it has. */
export function utf8Base64(text: string): string {
  const bytes: number[] = []
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code < 0x80) bytes.push(code)
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63))
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
  }
  return base64(bytes)
}

/** What `powershell -EncodedCommand` takes: the text's UTF-16 little-endian bytes, in base64. */
export function encodeCommand(script: string): string {
  const bytes: number[] = []
  for (let i = 0; i < script.length; i += 1) {
    const unit = script.charCodeAt(i)
    bytes.push(unit & 0xff, unit >> 8)
  }
  return base64(bytes)
}

/** Reads a script whole from standard input, then runs it: never PowerShell's own line-by-line reading, which breaks a block. */
const STDIN_BOOTSTRAP = '& ([scriptblock]::Create([IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false)).ReadToEnd()))'

/** How `$.process.run` runs an unelevated `script`: Windows PowerShell by its known path, no profile, the script on standard input. */
export function powershellCall(script: string): { readonly argv: readonly string[]; readonly stdin: string } {
  return { argv: [POWERSHELL, '-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand(STDIN_BOOTSTRAP)], stdin: script }
}

// ---------------------------------------------------------------------------------------------
// The scripts that run as the person, unelevated.

/** The person's own SID. */
export const SID_SCRIPT = '[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'

/**
 * Free memory, the file cache's size and all memory, in whole MB, as one line of JSON. From the raw memory counters of WMI,
 * whose property names are the same on every Windows: a performance counter's name is translated on a Windows in another
 * language.
 */
export const MEMORY_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$memory = Get-CimInstance -ClassName Win32_PerfRawData_PerfOS_Memory',
  '$free = [int]$memory.AvailableMBytes',
  '$cache = [int]([double]$memory.SystemCacheResidentBytes / 1MB)',
  '$total = [int]((Get-CimInstance -ClassName Win32_ComputerSystem).TotalPhysicalMemory / 1MB)',
  `'{"freeMb":' + $free + ',"cacheMb":' + $cache + ',"totalMb":' + $total + '}'`,
].join('\n')

/**
 * A line the task writes, as one regular expression that PowerShell (the wait's poll, by -match) and parseLine both read: the
 * time, then a flush's numbers (groups 1 and 2) or a failure's words (group 3). Its groups are the only ones it has.
 */
export const LOG_LINE_PATTERN = '^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}Z (?:flushed; available (\\d{1,9}) MB -> (\\d{1,9}) MB|failed: (.{1,500}))$'
const LOG_LINE = new RegExp(LOG_LINE_PATTERN)

/**
 * The time the tool's one process has, past its POLLS polls, and the time each of the command's has, past its LEG_POLLS: the
 * most `$.process.run` gives. A wait is inside a process, so it is not the hook's own time (types: HookBudget).
 */
export const WAIT_TIMEOUT_MS = 90_000
export const LEG_TIMEOUT_MS = 600_000

/** A log line's stamp, and a run's start as the wait writes it: UTC, to the second. */
const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}Z$/

/**
 * Starts the task, or joins the run there is, and waits, all in one unelevated PowerShell. A task that is running or queued
 * is never started again. With `since` (a run's start, as an earlier wait said it) nothing is started either. Every POLL_MS
 * it reads the task's state, then the log's last line, and waits while the task runs, for `polls` polls and about `seconds`
 * by the clock at most; a task that isn't running ends the wait once it was seen running, or after POLLS polls. A state that
 * can't be read says nothing of the run: only UNREAD_READS of them in a row end the wait, and only once a state was read or
 * after POLLS polls. This run's line is one that differs from
 * the last line before, or is stamped at or after the run's start, and has the shape the task writes (LOG_LINE_PATTERN).
 * Exit 0 with that line on standard output; exit 2 when Windows wouldn't start the task (its words on standard error);
 * exit 3 when no new line came; exit 4 when a new line came that isn't the task's shape; exit 5 when the task still runs,
 * with its start on standard output (parseRunning); exit 6 when this run was ended (CUT_OFF_RESULT) with no line.
 */
export function waitScript({ polls, seconds, since = '' }: { readonly polls: number; readonly seconds: number; readonly since?: string }): string {
  if (since !== '' && !STAMP.test(since)) throw new Error(`not a run's start: ${JSON.stringify(since)}`)
  return [
    "$ErrorActionPreference = 'Continue'",
    `$log = '${LOG_PATH}'`,
    `$since = '${since}'`,
    'function Last-Line {',
    '  if (-not (Test-Path -LiteralPath $log)) { return \'\' }',
    '  $lines = @(Get-Content -LiteralPath $log -Encoding UTF8 -Tail 1)',
    "  if ($lines.Count -eq 0) { return '' }",
    '  return [string]$lines[0]',
    '}',
    '$service = $null',
    "try { $service = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD')); $service.Connect() } catch { }",
    // Read anew at each poll: what was read of a task does not change under it.
    "function Get-FlushTask { try { return $service.GetFolder('\\MachineAdmin').GetTask('FlushFileCache') } catch { return $null } }",
    // 2 is queued, 4 is running; 0 is unknown, which a task that can't be read counts as.
    'function Get-State($task) { try { return [int]$task.State } catch { return 0 } }',
    "function Get-Stamp($time) { return $time.ToUniversalTime().ToString('yyyy-MM-dd HH:mm:ss', [Globalization.CultureInfo]::InvariantCulture) + 'Z' }",
    "function Get-RunStamp($task) { if ($null -eq $task) { return '' }; return Get-Stamp $task.LastRunTime }",
    '$watch = [Diagnostics.Stopwatch]::StartNew()',
    // $task is the last one whose state was read.
    '$task = Get-FlushTask',
    '$state = Get-State $task',
    '$previous = Get-RunStamp $task',
    // The log's last line before, not its length: a flush that cuts the log also shortens it.
    '$before = Last-Line',
    '$isRunning = $state -eq 4 -or $state -eq 2',
    "$isSeen = $since -ne '' -or $isRunning",
    'if (-not $isSeen) {',
    `  $started = & '${SCHTASKS}' /run /tn '${TASK}' 2>&1`,
    '  if ($LASTEXITCODE -ne 0) { [Console]::Error.WriteLine((@($started) -join \' \').Trim()); exit 2 }',
    // A joined run's line may be there already, so its start says which lines are its own; a queued task has none yet.
    "} elseif ($since -eq '' -and $state -eq 4) { $since = $previous }",
    '$last = $before',
    '$unread = 0',
    // Whether a state was read at all in this wait: a task never read is watched through the log as one that never moved.
    '$isRead = $state -ne 0',
    `for ($poll = 1; $poll -le ${polls}; $poll++) {`,
    `  Start-Sleep -Milliseconds ${POLL_MS}`,
    '  $now = Get-FlushTask',
    '  $nowState = Get-State $now',
    // Read after the state, so a run seen ended has written all it will.
    '  $last = Last-Line',
    "  $isOfRun = $since -ne '' -and $last.Length -ge 20 -and [string]::CompareOrdinal($last.Substring(0, 20), $since) -ge 0",
    `  if (($last -ne $before -or $isOfRun) -and $last -match '${LOG_LINE_PATTERN}') { [Console]::Out.WriteLine($last); exit 0 }`,
    '  if ($nowState -eq 0) {',
    '    $unread++',
    `    if ($unread -ge ${UNREAD_READS} -and ($isRead -or $poll -ge ${POLLS})) { $isRunning = $false; break }`,
    '  } else {',
    '    $unread = 0',
    '    $isRead = $true',
    '    $task = $now',
    '    $state = $nowState',
    '    $isRunning = $state -eq 4 -or $state -eq 2',
    '    if ($isRunning) { $isSeen = $true }',
    `    if (-not $isRunning -and ($isSeen -or $poll -ge ${POLLS})) { break }`,
    '  }',
    `  if ($watch.Elapsed.TotalSeconds -ge ${seconds}) { break }`,
    '}',
    'if ($isRunning) {',
    '  $runAt = if ($state -eq 4) { $task.LastRunTime } else { [DateTime]::Now }',
    "  [Console]::Out.WriteLine('{\"since\":\"' + (Get-Stamp $runAt) + '\",\"at\":\"' + $runAt.ToString('HH:mm', [Globalization.CultureInfo]::InvariantCulture) + '\"}')",
    '  exit 5',
    '}',
    // A new line came that is not the task's shape: answered as such (exit 4), never as "no new line".
    'if ($last -ne $before) { exit 4 }',
    // Only a run this wait saw or started: an old result says nothing of a task that never moved.
    `if ($null -ne $task -and $task.LastTaskResult -eq ${CUT_OFF_RESULT} -and ($isSeen -or (Get-RunStamp $task) -cne $previous)) { exit 6 }`,
    'exit 3',
  ].join('\n')
}

/** The tool's wait, which starts the task unless it runs. */
export const START_AND_WAIT_SCRIPT = waitScript({ polls: POLLS, seconds: TOOL_SECONDS })

/** A run that still runs: its start (UTC, as `since` takes it) and that time on the PC's own clock. */
export type Running = { readonly since: string; readonly at: string }

/** The wait's one line for a task that still runs (exit 5), or undefined for anything else. */
export function parseRunning(stdout: string): Running | undefined {
  try {
    const found = JSON.parse(stdout.trim().split(/\r?\n/).pop() ?? '') as Record<string, unknown>
    if (typeof found.since !== 'string' || !STAMP.test(found.since) || typeof found.at !== 'string' || !/^\d{2}:\d{2}$/.test(found.at)) return undefined
    return { since: found.since, at: found.at }
  } catch {
    return undefined
  }
}

export const stillRunningWords = (at: string, again: string): string => `Still running since ${at}. ${again} again later to see the result.`
export const CUT_OFF_WORDS = "Windows ended the flush, most likely at the task's time limit, so it may not have finished. /FlushFileCacheSetup update gives a task with a shorter limit 15 minutes; it refuses a setup made by hand, and the plugin's README has the steps for that case."
/** After the result of a held run, where the tool was asked for a flush. */
export const NO_NEW_FLUSH_WORDS = 'No new flush was made: call flush_file_cache again to flush now.'
/** How long the elevated setup is waited for, the person's answer to Windows' prompt included. */
export const LAUNCH_TIMEOUT_MS = 180_000
/** A setup that gave no answer in that time: its elevated side may still be running. */
export const NO_SETUP_ANSWER_WORDS = 'No answer from the setup in 3 minutes: it may still finish. Type /FlushFileCacheSetup in a few minutes to see.'
/** Before the setup's question where a setup is already there. */
export const REDO_WORDS = "This sets it up again over the setup that is there: the task is registered anew, with a time limit of 15 minutes, and the script is written again (the log's own lines are kept)."
/** Before the result of a run an earlier answer called still running. */
export const finishedWords = (at: string): string => `The run started at ${at} has finished.`

/** What the setup's answer adds where security software may be what stopped it: the README's section by its name. */
export const BY_HAND_WORDS = 'If security software on this PC blocks that line too, ask whoever manages the PC to allow it, or uninstall the plugin there. With their approval, "By hand, where the setup is blocked" in the plugin\'s README has the steps.'

/** What is set up, read from outside: the task's action, its principal and its descriptor, and the installed script's SHA-256. */
export const CHECK_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$o = [ordered]@{ task = $false; command = ''; arguments = ''; user = ''; runLevel = ''; sddl = ''; scriptHash = ''; file = $null; dirs = @() }",
  'try {',
  "  $service = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD'))",
  '  $service.Connect()',
  "  $task = $service.GetFolder('\\MachineAdmin').GetTask('FlushFileCache')",
  '  $xml = [xml]$task.Xml',
  '  $o.task = $true',
  '  $o.command = [string]$xml.Task.Actions.Exec.Command',
  '  $o.arguments = [string]$xml.Task.Actions.Exec.Arguments',
  '  $o.user = [string]$xml.Task.Principals.Principal.UserId',
  '  $o.runLevel = [string]$xml.Task.Principals.Principal.RunLevel',
  '  $o.sddl = [string]$task.GetSecurityDescriptor(5)',
  '} catch { }',
  'try {',
  `  $bytes = [IO.File]::ReadAllBytes('${SCRIPT_PATH}')`,
  '  $hasher = [Security.Cryptography.SHA256]::Create()',
  "  $o.scriptHash = [BitConverter]::ToString($hasher.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant()",
  '} catch { }',
  // The script's file and the two folders, each with its owner and its entries.
  'function Get-Rights($path, [switch]$isFile) {',
  "  $found = [ordered]@{ path = $path; exists = $false; owner = ''; rules = @() }",
  '  try {',
  '    $security = if ($isFile) { [IO.File]::GetAccessControl($path) } else { [IO.Directory]::GetAccessControl($path) }',
  '    $found.exists = $true',
  '    $found.owner = $security.GetOwner([Security.Principal.SecurityIdentifier]).Value',
  "    $found.rules = @($security.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.AccessControlType.ToString() + ':' + $_.IdentityReference.Value + ':' + [int]$_.FileSystemRights })",
  '  } catch { }',
  '  return $found',
  '}',
  `$o.file = Get-Rights '${SCRIPT_PATH}' -isFile`,
  `foreach ($path in '${FOLDERS[0]}', '${FOLDERS[1]}') { $o.dirs += Get-Rights $path }`,
  '$o | ConvertTo-Json -Compress -Depth 5',
].join('\n')

/** Starts the elevated command, which asks Windows for permission, and waits for it: one line, its exit code or why it didn't start. */
export function launchScript(arguments_: string): string {
  if (arguments_.includes("'") || /[\r\n]/.test(arguments_)) throw new Error('the elevated arguments hold a quote or a line break')
  return [
    "$ErrorActionPreference = 'Stop'",
    'try {',
    `  $process = Start-Process -FilePath '${CMD}' -ArgumentList '${arguments_}' -WorkingDirectory '${SYSTEM_FOLDER}' -Verb RunAs -Wait -PassThru`,
    "  'exit ' + $process.ExitCode",
    "} catch { 'refused: ' + $_.Exception.Message }",
  ].join('\n')
}

// ---------------------------------------------------------------------------------------------
// The elevated command.

/** An account's SID as Windows writes it, which the elevated setup is given as a literal: a local or domain one, or a Microsoft Entra one; never a well-known one. */
export const SID = /^(?:S-1-5-21(?:-\d{1,10}){4}|S-1-12-1(?:-\d{1,10}){4})$/
const SHA256 = /^[0-9a-f]{64}$/
/** Where the setup file is put: any drive path, but for control characters and the ones Windows keeps out of a name. The command carries it in base64, so no character in it can break out. */
// eslint-disable-next-line no-control-regex
const SETUP_PATH = /^[A-Za-z]:\\[^\u0000-\u001f"<>|*?]{1,240}$/

/**
 * .NET's own variables, which load a program into the elevated process, cleared before PowerShell starts: profilers (as
 * COR_, CORECLR_, COMPLUS_ and DOTNET_ name them), the application domain manager, startup hooks, and the module path.
 * A wildcard (every COMPLUS_ variable) can't be cleared here: it needs another cmd.exe to list them, which would read its
 * AutoRun. A COMPLUS_ or DOTNET_ variable not named here is not cleared.
 */
export const CLEARED_VARIABLES = [
  'COR_ENABLE_PROFILING',
  'COR_PROFILER',
  'COR_PROFILER_PATH',
  'COR_PROFILER_PATH_32',
  'COR_PROFILER_PATH_64',
  'CORECLR_ENABLE_PROFILING',
  'CORECLR_PROFILER',
  'CORECLR_PROFILER_PATH',
  'CORECLR_PROFILER_PATH_32',
  'CORECLR_PROFILER_PATH_64',
  'COMPLUS_ENABLE_PROFILING',
  'COMPLUS_PROFILER',
  'COMPLUS_PROFILER_PATH',
  'COMPLUS_PROFILER_PATH_32',
  'COMPLUS_PROFILER_PATH_64',
  'COMPLUS_AppDomainManagerAsm',
  'COMPLUS_AppDomainManagerType',
  'COMPLUS_ProfAPI_ProfilerCompatibilitySetting',
  'COMPLUS_Version',
  'COMPLUS_InstallRoot',
  'COMPLUS_ApplicationMigrationRuntimeActivationConfigPath',
  'COMPLUS_DefaultVersion',
  'COMPLUS_OnlyUseLatestCLR',
  'COMPLUS_CLRLoadLogDir',
  // Settings of .NET Framework's own libraries (clr.dll, mscoreei.dll) that name a library to load or a file or folder.
  'COMPLUS_GCName',
  'COMPLUS_JitName',
  'COMPLUS_AltJit',
  'COMPLUS_AltJitName',
  'COMPLUS_AltJitNgen',
  'COMPLUS_NGen_JitName',
  'COMPLUS_MdaConfig',
  'COMPLUS_NGenAssemblyUsageLog',
  'COMPLUS_JitTimeLogFile',
  'COMPLUS_ShimHookLibrary',
  'COMPLUS_RegistryRoot',
  'COMPLUS_FodPath',
  'OAPERUSERTLIBREG',
  'DEVPATH',
  'APPDOMAIN_MANAGER_ASM',
  'APPDOMAIN_MANAGER_TYPE',
  'DOTNET_ENABLE_PROFILING',
  'DOTNET_PROFILER',
  'DOTNET_PROFILER_PATH',
  'DOTNET_PROFILER_PATH_32',
  'DOTNET_PROFILER_PATH_64',
  'DOTNET_STARTUP_HOOKS',
  'DOTNET_ADDITIONAL_DEPS',
  'DOTNET_SHARED_STORE',
  'PSExecutionPolicyPreference',
  '__PSLockdownPolicy',
  '__COMPAT_LAYER',
] as const

/** Set to a literal of Windows' own, in place of what the person's account holds. */
export const SET_VARIABLES = [
  ['TEMP', 'C:\\Windows\\Temp'],
  ['TMP', 'C:\\Windows\\Temp'],
  ['SystemRoot', 'C:\\Windows'],
  ['windir', 'C:\\Windows'],
] as const

/** Windows PowerShell's own module folder: the only one the elevated process is given. */
export const SYSTEM_MODULES = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules'

/**
 * What the elevated PowerShell runs, as a command (it is sent encoded): it reads the setup file's bytes once, compares their
 * SHA-256 with the one written here, and runs those same bytes from memory, never the file again. The setup file is the
 * plugin's own copy of SETUP_SCRIPT_TEXT; a program that changes it between the click and the read changes its hash, and
 * nothing runs. `sid` is the person's.
 */
export function bootstrap(setupPath: string, sha256: string, sid: string): string {
  if (!SETUP_PATH.test(setupPath) || setupPath.split('\\').includes('..')) throw new Error(`the setup file's path is not a drive path: ${JSON.stringify(setupPath)}`)
  if (!SHA256.test(sha256)) throw new Error('the setup file\'s SHA-256 is not 64 hex digits')
  if (!SID.test(sid)) throw new Error(`not a SID: ${JSON.stringify(sid)}`)
  return [
    // Windows PowerShell may add the person's own module folder at its start: only the system's stays.
    `$env:PSModulePath = '${SYSTEM_MODULES}'`,
    "$ErrorActionPreference = 'Stop'",
    `$path = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${utf8Base64(setupPath)}'))`,
    `$expected = '${sha256}'`,
    '$bytes = [IO.File]::ReadAllBytes($path)',
    '$hasher = [Security.Cryptography.SHA256]::Create()',
    "if (([BitConverter]::ToString($hasher.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant()) -cne $expected) { Write-Output 'self-flush: the setup file changed after it was made, so nothing was done.'; exit 3 }",
    `& ([scriptblock]::Create([Text.Encoding]::UTF8.GetString($bytes))) -UserSid '${sid}'`,
  ].join('; ')
}

/**
 * The body of the elevated command line, for `cmd.exe /d /s /c "<body>"`: .NET's variables cleared (a `set NAME=` before
 * the `&` empties it), the folder, PATH, module path, temp folders and Windows folder set to Windows' own, then Windows
 * PowerShell by its full path, with no profile, running the encoded bootstrap.
 *
 * What this does not cover: the names this list holds are the ones we know of, and an environment variable the person's
 * account holds under another name stays; PowerShell writes a small profile-timing file under the person's own
 * %LOCALAPPDATA% (a folder they can turn into a link: its content isn't theirs, so an administrator's write there
 * overwrites another file at worst); the registry's per-user "run as administrator" entry is read before this line runs;
 * and cmd.exe and PowerShell are the ones in C:\Windows\System32, which an administrator guards.
 */
export function elevatedBody(setupPath: string, sha256: string, sid: string): string {
  const clear = CLEARED_VARIABLES.map(name => `set ${name}=`)
  return [
    `cd /d ${SYSTEM_FOLDER}`,
    ...clear,
    `set PATH=${SYSTEM_PATH}`,
    `set PSModulePath=${SYSTEM_MODULES}`,
    'set PSModuleAnalysisCachePath=nul',
    ...SET_VARIABLES.map(([name, value]) => `set ${name}=${value}`),
    `${POWERSHELL} -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encodeCommand(bootstrap(setupPath, sha256, sid))}`,
  ].join('& ')
}

/** The arguments the elevated cmd.exe gets: no AutoRun (/d), and the body between its one pair of quotes (/s). */
export const elevatedArguments = (setupPath: string, sha256: string, sid: string): string => `/d /s /c "${elevatedBody(setupPath, sha256, sid)}"`

/** The one line for a terminal opened as administrator: the same command, from the same setup file. */
export const pasteLine = (setupPath: string, sha256: string, sid: string): string => `${CMD} ${elevatedArguments(setupPath, sha256, sid)}`

/** The setup file's name in the plugin's data folder. */
export const SETUP_FILE = 'setup.ps1'

/** The plugin's data folder (CLAUDE_PLUGIN_DATA) as a place for the setup file, or undefined when it can't be one. */
export function setupPathIn(dataFolder: string | undefined): string | undefined {
  if (dataFolder === undefined) return undefined
  const path = `${dataFolder.replace(/[\\/]+$/, '')}\\${SETUP_FILE}`
  return SETUP_PATH.test(path) && !path.split('\\').includes('..') ? path : undefined
}

/**
 * To undo it, in a terminal opened as administrator: the task, the script and the log, each by name, and each command by a
 * full path or its module's name (a bare command name is looked up on the person's own PATH first). The two folders may
 * hold other things, so they stay, empty and still closed to users.
 */
export const UNDO = [
  'C:\\Windows\\System32\\schtasks.exe /delete /tn "\\MachineAdmin\\FlushFileCache" /f',
  "Microsoft.PowerShell.Management\\Remove-Item -LiteralPath 'C:\\Program Files\\MachineAdmin\\flush-file-cache.ps1', 'C:\\ProgramData\\MachineAdmin\\flush-file-cache.log' -Force",
] as const
export const UNDO_NOTE = 'The two folders stay, empty and still closed to users (they may hold other things), and so do the empty Task Scheduler folder \\MachineAdmin and the setup file in the plugin\'s data folder: nothing else is removed.'

/**
 * What the person is told just before Windows' permission prompt, in two toasts: what is made, with what rights, where, and
 * that it can be undone; then which prompt to press Yes to. A program already running as the person can raise a prompt of
 * its own first, which looks the same: the details of the right one start with the line named here.
 */
export const PROMPT_WORDS = [
  'Setup makes a Windows task that runs a script with full system rights (as SYSTEM), kept under C:\\Program Files\\MachineAdmin, with its log under C:\\ProgramData\\MachineAdmin. It can be undone: the two lines for that are printed when it is done.',
  'Windows asks for permission next: one prompt only, named "Windows Command Processor", from Microsoft. Press Yes only if its details start with "C:\\Windows\\System32\\cmd.exe" /d /s /c "cd /d C:\\Windows\\System32. Press No to any other.',
] as const

/** The question asked just before the launch, which holds both texts; only the answer "Continue" starts the setup. */
// The first option is the one a dialog that resolves by itself would take: it is the one that changes nothing.
export const ASK_OPTIONS = ['Stop', 'Continue'] as const
export const ASK_QUESTION = `${PROMPT_WORDS[0]} ${PROMPT_WORDS[1]} Continue with the setup?`
/** Said when the answer was anything but "Continue", or the question was dismissed. */
export const NOT_STARTED = 'The setup was not started, and nothing was changed.'

/** What the elevated setup says when it refuses, by its exit code, with the way on. */
export const REFUSALS: Readonly<Record<number, string>> = {
  1: 'The setup stopped on an error. Open a terminal as administrator (Win+X, then Terminal (Admin)) and paste the one line below to see it.',
  3: 'The setup file changed between your click and the read, so nothing ran. Type /FlushFileCacheSetup again.',
  4: "Your account's SID was not one. Nothing was changed. Type /FlushFileCacheSetup again; if it keeps failing, update the plugin.",
  5: 'The setup ran without administrator rights. Nothing was changed. Type /FlushFileCacheSetup again and press Yes.',
  6: 'A link or a folder is in C:\\Program Files\\MachineAdmin or C:\\ProgramData\\MachineAdmin. The setup stopped there: a folder it made or closed before that stays, closed to users, and nothing else was changed. As administrator, look at what is in them, remove the link or folder, and type /FlushFileCacheSetup again.',
  7: 'One of the folders C:\\Program Files\\MachineAdmin and C:\\ProgramData\\MachineAdmin is owned by another account, or has an entry that lets others write in it: a folder made by hand under Program Files has one, for CREATOR OWNER. The setup stopped there: a folder it made or closed before that stays, closed to users, and nothing else was changed. As administrator, delete it (or take those rights away; for one made by hand, see "To redo a setup made by hand" in the plugin\'s README), and type /FlushFileCacheSetup again.',
  8: 'A folder appeared while the setup made it, and is not what the setup made. Nothing more was changed. As administrator, look at it and delete it, and type /FlushFileCacheSetup again.',
  9: "The setup's carried script is not the one it was made with. Nothing more was changed. Update the plugin and type /FlushFileCacheSetup again.",
  10: 'The script written under C:\\Program Files\\MachineAdmin is not the one the setup carries. Look at that folder as administrator, and type /FlushFileCacheSetup again.',
  11: 'The Task Scheduler folder \\MachineAdmin or its task FlushFileCache is owned by another account. Nothing was changed. As administrator, delete them in Task Scheduler, and type /FlushFileCacheSetup again.',
  12: 'Windows kept another owner, rights, action or principal on the task than the setup set, so the setup ended there. Undo it with the two lines below, and type /FlushFileCacheSetup again.',
  13: "Windows is not in C:\\Windows on this PC, where every path of this setup is, so nothing was changed. This plugin can't set it up here: you can uninstall it.",
}

/** The words for a window that was closed before the setup ended (Windows gives a negative exit code). */
export const CLOSED_WORDS = 'The elevated window was closed before the setup ended, so it may be half done. Type /FlushFileCacheSetup again (add update if it says it is set up another way).'

/** The launch script's one line, `exit <n>` or `refused: <why>`, as words; the code is undefined for a line that is no exit. */
export function launchWords(said: string): { readonly code: number | undefined; readonly words: string } {
  const exit = /^exit (-?\d{1,10})$/.exec(said.trim())
  if (exit === null) return { code: undefined, words: `you pressed No, or Windows couldn't show its permission prompt (${said.replace(/^refused:\s*/, '').slice(0, 200)})` }
  const code = Number(exit[1])
  if (code < 0) return { code, words: CLOSED_WORDS }
  return { code, words: REFUSALS[code] ?? `the setup ended with exit code ${code}` }
}

// ---------------------------------------------------------------------------------------------
// What is set up.

/** One of the two folders as the check reads it: its owner, and its allow entries as `Allow:<SID>:<rights>`. */
export type Dir = { readonly path: string; readonly exists: boolean; readonly owner: string; readonly rules: readonly string[] }

export type Check = {
  readonly task: boolean
  readonly command: string
  readonly arguments: string
  readonly user: string
  readonly runLevel: string
  readonly sddl: string
  readonly scriptHash: string
  /** The installed script's file, read as a folder is. */
  readonly file: Dir
  readonly dirs: readonly Dir[]
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const asDir = (value: unknown): Dir => {
  const d = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const rules = Array.isArray(d.rules) ? d.rules : typeof d.rules === 'string' ? [d.rules] : []
  return { path: text(d.path), exists: d.exists === true, owner: text(d.owner), rules: rules.filter((r): r is string => typeof r === 'string') }
}

/** The check script's one line of JSON, or undefined for anything else. */
export function parseCheck(stdout: string): Check | undefined {
  try {
    const found = JSON.parse(stdout.trim().split(/\r?\n/).pop() ?? '') as Record<string, unknown>
    if (typeof found !== 'object' || found === null || typeof found.task !== 'boolean') return undefined
    const dirs = Array.isArray(found.dirs) ? found.dirs : found.dirs === undefined || found.dirs === null ? [] : [found.dirs]
    return { task: found.task, command: text(found.command), arguments: text(found.arguments), user: text(found.user), runLevel: text(found.runLevel), sddl: text(found.sddl), scriptHash: text(found.scriptHash), file: asDir(found.file), dirs: dirs.map(asDir) }
  } catch {
    return undefined
  }
}

/** Rights that write, add, delete, change rights or take ownership, the generic ones and "maximum allowed" among them. */
const WRITE_BITS = 0x530d0156
const TRUSTED_INSTALLER = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
const isAdministrators = (sid: string): boolean => sid === 'S-1-5-32-544' || sid === 'S-1-5-18'

/** CREATOR OWNER, which no one holds: an entry for it only passes to what is made later, to whoever makes it. */
const CREATOR_OWNER = 'S-1-3-0'

/**
 * Whether a folder is closed: it is there, Administrators or SYSTEM own it, and no allow entry gives anyone else a right to
 * write. `isCreatorOwnerAllowed` passes over CREATOR OWNER's entry, which a folder under Program Files inherits: with no one
 * else able to write, only administrators, SYSTEM and TrustedInstaller can make anything there for it to apply to.
 */
export function dirClosed(dir: Dir | undefined, isCreatorOwnerAllowed = false): boolean {
  if (dir === undefined || !dir.exists || !isAdministrators(dir.owner)) return false
  for (const rule of dir.rules) {
    const [type, sid, mask] = rule.split(':')
    if (type !== 'Allow' || sid === undefined || mask === undefined) continue
    if (isAdministrators(sid) || sid === TRUSTED_INSTALLER || (isCreatorOwnerAllowed && sid === CREATOR_OWNER)) continue
    if ((Number(mask) & WRITE_BITS) !== 0 || !Number.isInteger(Number(mask))) return false
  }
  return true
}

/**
 * Whether the script's file is closed: it was read, Administrators, SYSTEM or TrustedInstaller own it (an owner may always
 * change a file's rights), and no allow entry gives anyone else a right to write. No entry is passed over on a file.
 */
export function fileClosed(file: Dir): boolean {
  return dirClosed(file.owner === TRUSTED_INSTALLER ? { ...file, owner: 'S-1-5-18' } : file)
}

const RIGHTS: Readonly<Record<string, number>> = { GA: 0x10000000, GR: 0x80000000, GW: 0x40000000, GX: 0x20000000, FA: 0x1f01ff, FR: 0x120089, FW: 0x120116, FX: 0x1200a0 }

/** An ACE's rights as a number: the sum of its two-letter names, or a hex number; undefined for any other text. */
function maskOf(rights: string): number | undefined {
  if (/^0x[0-9a-fA-F]{1,8}$/.test(rights)) return Number(rights)
  if (!/^([A-Z]{2})+$/.test(rights)) return undefined
  let mask = 0
  for (let i = 0; i < rights.length; i += 2) {
    const bit = RIGHTS[rights.slice(i, i + 2)]
    if (bit === undefined) return undefined
    mask = (mask | bit) >>> 0
  }
  return mask
}

/**
 * Whether an ACE's trustee is the person. SDDL writes a local account's well-known ones by alias: the built-in Administrator
 * (RID 500) as `LA` and the Guest (RID 501) as `LG`, so Task Scheduler gives the person's SID back under that alias. An
 * entry counts as the person's only if it writes nothing (see descriptorOk), so matching the alias is safe either way.
 */
function isPerson(who: string, sid: string): boolean {
  return who === sid || (who === 'LA' && /^S-1-5-21(?:-\d{1,10}){3}-500$/.test(sid)) || (who === 'LG' && /^S-1-5-21(?:-\d{1,10}){3}-501$/.test(sid))
}

/**
 * Whether a task's descriptor (owner and DACL as SDDL) is what the setup makes, by what its rights mean (Task Scheduler
 * keeps a descriptor in its own form: it may drop the protected flag, spell a generic right as its file-right equivalent,
 * or add a read entry for SYSTEM): owned by Administrators or SYSTEM; SYSTEM and Administrators in full control; the person
 * holding some right and none that writes, adds, deletes, changes rights or takes ownership; nobody else holding anything;
 * no entry a deny or inherited.
 */
export function descriptorOk(sddl: string, sid: string): boolean {
  const found = /^O:(?:BA|SY|S-1-5-32-544|S-1-5-18)(?:G:[A-Z0-9-]+?)?D:[A-Z]*((?:\([^()]*\))+)$/.exec(sddl.trim())
  if (found === null) return false
  const entries = (found[1] ?? '').slice(1, -1).split(')(').map(ace => ace.split(';'))
  let system = 0
  let admins = 0
  let person = 0
  for (const [type, flags, rights, object, inherited, who] of entries) {
    if (type !== 'A' || flags !== '' || object !== '' || inherited !== '' || rights === undefined || who === undefined) return false
    const mask = maskOf(rights)
    if (mask === undefined) return false
    if (who === 'SY' || who === 'S-1-5-18') system |= mask
    else if (who === 'BA' || who === 'S-1-5-32-544') admins |= mask
    else if (isPerson(who, sid) && (mask & WRITE_BITS) === 0) person |= mask
    else return false
  }
  const isFull = (rights: number): boolean => (rights & 0x1f01ff) === 0x1f01ff || (rights & 0x10000000) !== 0
  return isFull(system) && isFull(admins) && person !== 0
}

/**
 * What stands: nothing, this setup as it makes it, or another (a task set up by hand under the same names, or this one with something changed). The
 * same needs the task (its action, its principal, its descriptor with its owner), the script by `flushSha256` and its file
 * closed, and both folders closed.
 */
export function kindOf(check: Check, sid: string, flushSha256: string): 'none' | 'same' | 'other' {
  if (!check.task) return 'none'
  return differences(check, sid, flushSha256).length === 0 ? 'same' : 'other'
}

/**
 * Each part of what stands that is not what the setup makes, named with the value read: the task's command, arguments,
 * principal and run level, its descriptor, the installed script's SHA-256, and each folder's owner and rules. Empty when it
 * is all as made (kindOf's `same`). It holds only this PC's own task and folder facts, shown to its own owner.
 */
export function differences(check: Check, sid: string, flushSha256: string): string[] {
  if (!check.task) return ['the task is not there']
  const found: string[] = []
  const said = (value: string): string => JSON.stringify(value)
  if (check.command.toLowerCase() !== POWERSHELL.toLowerCase()) found.push(`the task's command is ${said(check.command)}, not ${said(POWERSHELL)}`)
  if (check.arguments !== TASK_ARGUMENTS) found.push(`the task's arguments are ${said(check.arguments)}, not ${said(TASK_ARGUMENTS)}`)
  if (!(check.user === 'S-1-5-18' || check.user.toUpperCase() === 'SYSTEM')) found.push(`the task runs as ${said(check.user)}, not SYSTEM`)
  if (check.runLevel !== 'HighestAvailable') found.push(`the task's run level is ${said(check.runLevel)}, not "HighestAvailable"`)
  if (check.scriptHash !== flushSha256) found.push(`the installed script's SHA-256 is ${said(check.scriptHash)}, not ${said(flushSha256)}`)
  if (!fileClosed(check.file)) found.push(check.file.exists ? `the file ${SCRIPT_PATH} is owned by ${said(check.file.owner)} with rules ${said(check.file.rules.join(' '))}, which is not closed to everyone but SYSTEM, Administrators and TrustedInstaller writing` : `the owner and rules of the file ${SCRIPT_PATH} were not read`)
  if (!descriptorOk(check.sddl, sid)) found.push(`the task's descriptor is ${said(check.sddl)}, which is not owned by Administrators or SYSTEM with SYSTEM and Administrators in full control and the person (${sid}) holding some right that writes nothing`)
  for (const path of FOLDERS) {
    const dir = check.dirs.find(entry => entry.path === path)
    // Program Files' inherited rights pass; the log's folder, under ProgramData, is not excused.
    if (!dirClosed(dir, path === FOLDERS[0])) found.push(dir === undefined ? `the folder ${path} was not read` : `the folder ${path} is ${dir.exists ? `owned by ${said(dir.owner)} with rules ${said(dir.rules.join(' '))}, which is not closed to everyone but SYSTEM and Administrators writing` : 'not there'}`)
  }
  return found
}

// ---------------------------------------------------------------------------------------------
// Memory and the log.

export type Memory = { readonly freeMb: number; readonly cacheMb: number; readonly totalMb: number }

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 100_000_000

/** The memory script's one line of JSON, or undefined for anything else. */
export function parseMemory(stdout: string): Memory | undefined {
  try {
    const found = JSON.parse(stdout.trim().split(/\r?\n/).pop() ?? '') as Record<string, unknown>
    if (!whole(found.freeMb) || !whole(found.cacheMb) || !whole(found.totalMb) || found.totalMb === 0) return undefined
    return { freeMb: found.freeMb, cacheMb: found.cacheMb, totalMb: found.totalMb }
  } catch {
    return undefined
  }
}

/** Plenty free: at least PLENTY_MB and a quarter of all memory. */
export const isPlenty = (m: Memory): boolean => m.freeMb >= PLENTY_MB && m.freeMb * 4 >= m.totalMb

/** Megabytes as gigabytes with one decimal (1024 MB to a GB). */
export const gb = (mb: number): string => (mb / 1024).toFixed(1)

export type Flushed = { readonly ok: true; readonly beforeMb: number; readonly afterMb: number } | { readonly ok: false; readonly why: string }

/** A log line the task wrote: `<UTC time>Z flushed; available <n> MB -> <m> MB` or `<UTC time>Z failed: <why>`. */
export function parseLine(line: string): Flushed | undefined {
  const found = LOG_LINE.exec(line.replace(/\r$/, ''))
  if (found === null) return undefined
  if (found[3] !== undefined) return { ok: false, why: found[3] }
  return { ok: true, beforeMb: Number(found[1]), afterMb: Number(found[2]) }
}

/** The log's lines, whole ones only. */
export const linesOf = (log: string): string[] => log.split('\n').filter(line => line.trim() !== '')

/** The one line the command prints. */
export const freeLine = (f: Flushed): string => (f.ok ? `Free memory: ${gb(f.beforeMb)} GB → ${gb(f.afterMb)} GB.` : `The flush failed: ${f.why}`)

/**
 * What /FlushFileCache says when its hook ran past its budget, so that no answer came in time: the log's last line, which
 * shows what the task last wrote, or that whether it ran can't be read. Never "didn't run": this can't know that. Pure.
 */
export function lateWords(lines: readonly string[]): string {
  const last = (lines.slice(-1)[0] ?? '').trim()
  return last === '' ? "No answer in time; whether it ran can't be read." : `No answer in time; the task's log shows: ${last.slice(0, 300)}`
}

/**
 * What /FlushFileCache says when the wait ended with no new line (its exit 3): that line of the log, if there is one, is from
 * an earlier run, so its numbers are not this run's. Pure.
 */
export function quietWords(lines: readonly string[]): string {
  const last = (lines.slice(-1)[0] ?? '').trim()
  return last === '' ? lateWords([]) : `No new line came within the wait; the log's last line, from an earlier run, is: ${last.slice(0, 300)}`
}
