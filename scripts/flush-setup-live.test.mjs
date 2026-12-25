// self-flush's setup, run for real: the elevated command line the plugin builds, the setup it carries, the task it makes, the
// task started, a second run, the refusals, the undo, and then the README's blocks by hand. It runs ONLY on a GitHub-hosted Windows runner, a throwaway machine
// where every process is administrator: win32, GITHUB_ACTIONS = "true" and RUNNER_ENVIRONMENT = "github-hosted", all three.
// Anywhere else it skips, saying so, and starts nothing: it makes a scheduled task, rewrites two folders under Program Files
// and ProgramData, and starts programs as administrator. Each child has a timeout and runs alone, one after another; none is a
// node process, so nothing can start this test again. At the end it undoes what it made, whatever happened.
// What it cannot catch: the SYSTEM script's first two statements (PATH and the module path) going missing. The script calls no
// command that PATH could answer, so a planted script never runs either way; the text test (self-flush.test.mjs) holds those two
// statements.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { ROOT } from './sync-shared.mjs'

const isRunner = process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
const skip = isRunner ? false : 'a GitHub-hosted Windows runner only (win32, GITHUB_ACTIONS=true, RUNNER_ENVIRONMENT=github-hosted): it makes a scheduled task and rewrites two folders as administrator'
// test-all.mjs runs `node --test scripts/*.test.mjs` in its first step, so this file is picked up with the others; the job
// that runs it has 30 minutes in all (check-windows.yml), so each test here may take 10 minutes at most.
const options = { skip, timeout: 600_000 }

const PLUGIN = join(ROOT, 'plugins', 'self-flush', 'hooks')
const lib = await import(pathToFileURL(join(PLUGIN, 'flush.ts')).href)
const texts = await import(pathToFileURL(join(PLUGIN, 'flush-text.ts')).href)

const [PROGRAM_FILES, PROGRAM_DATA] = lib.FOLDERS
const KEEP = `${PROGRAM_DATA}.keep`
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

/** One child, alone, with a timeout; its result, or an error naming it. `verbatim` hands the arguments as one string. */
function run(file, args, { input, timeout = 240_000, verbatim = false, env } = {}) {
  const done = spawnSync(file, args, { input, encoding: 'utf8', timeout, windowsHide: true, windowsVerbatimArguments: verbatim, env })
  if (done.error) throw new Error(`${file} ${args.join(' ').slice(0, 120)}: ${done.error.message}`)
  return done
}

/** A PowerShell script as the plugin runs one: Windows PowerShell by its full path, the script on standard input. */
function ps(script, timeout = 240_000) {
  const call = lib.powershellCall(script)
  return run(call.argv[0], call.argv.slice(1), { input: call.stdin, timeout })
}

/** The plugin's own check of what stands. */
function check() {
  const done = ps(lib.CHECK_SCRIPT)
  const read = lib.parseCheck(done.stdout)
  assert.ok(read !== undefined, `the check script answered: ${done.stdout} ${done.stderr}`)
  return read
}

let work
let sid
const setupPath = () => join(work, 'setup.ps1')

/** The setup, as the elevated command line the plugin builds: from cmd.exe by its literal path, its arguments verbatim. */
function setup(path = setupPath(), sha = texts.SETUP_SCRIPT_SHA256) {
  return run(lib.CMD, [lib.elevatedArguments(path, sha, sid)], { verbatim: true })
}

const logLines = () => (existsSync(lib.LOG_PATH) ? readFileSync(lib.LOG_PATH, 'utf8').split('\n').map(line => line.replace(/\r$/, '')).filter(line => line !== '') : [])
const icacls = path => run('C:\\Windows\\System32\\icacls.exe', [path]).stdout

const psq = text => `'${text.replace(/'/g, "''")}'`

/** The machine's own PATH as it was before this test planted a folder on it: put back, whatever state the test ends in. */
let savedMachinePath
function restoreMachinePath() {
  if (savedMachinePath === undefined) return
  ps(`[Environment]::SetEnvironmentVariable('Path', ${psq(savedMachinePath)}, 'Machine')`, 120_000)
  savedMachinePath = undefined
}

/** Starts the task, and waits (90 seconds at most) for a line the log did not have: its last line. */
function runTask() {
  // The last line before, not the number of lines: a flush that cuts the log shortens it.
  const before = logLines().slice(-1)[0]
  const started = run(lib.SCHTASKS, ['/run', '/tn', lib.TASK], { timeout: 60_000 })
  assert.equal(started.status, 0, `${started.stdout}${started.stderr}`)
  for (let poll = 0; poll < 45; poll += 1) {
    const lines = logLines()
    const last = lines.slice(-1)[0]
    if (last !== undefined && last !== before) return last
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000)
  }
  assert.fail('the log got no new line in 90 seconds')
}

/** Takes everything this test made away, whatever state it is in. Folders that hold nothing else are removed too. */
function cleanUp() {
  if (!isRunner) return
  try {
    restoreMachinePath()
  } catch {
    // The runner is thrown away.
  }
  try {
    ps(
      [
        "$ErrorActionPreference = 'SilentlyContinue'",
        `C:\\Windows\\System32\\schtasks.exe /delete /tn "\\MachineAdmin\\FlushPathProbe" /f`,
        ...lib.UNDO,
        `Remove-Item -LiteralPath '${PROGRAM_FILES}' -Recurse -Force`,
        `Remove-Item -LiteralPath '${PROGRAM_DATA}' -Recurse -Force`,
        `Remove-Item -LiteralPath '${KEEP}' -Recurse -Force`,
      ].join('\n'),
      120_000,
    )
  } catch {
    // The runner is thrown away.
  }
  if (work !== undefined) rmSync(work, { recursive: true, force: true })
}
after(cleanUp)

test('the setup file and the exact elevated command line: from the plugin\'s own function, nothing else', options, () => {
  work = mkdtempSync(join(tmpdir(), 'flush-setup-'))
  writeFileSync(setupPath(), texts.SETUP_SCRIPT_TEXT)
  assert.equal(sha256(readFileSync(setupPath())), texts.SETUP_SCRIPT_SHA256)
  const who = ps(lib.SID_SCRIPT)
  sid = who.stdout.trim()
  assert.match(sid, lib.SID)
  const args = lib.elevatedArguments(setupPath(), texts.SETUP_SCRIPT_SHA256, sid)
  assert.ok(args.startsWith('/d /s /c "cd /d C:\\Windows\\System32& set COR_ENABLE_PROFILING=& '), args.slice(0, 120))
  assert.ok(args.endsWith('"') && args.includes('& C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand '))
  assert.equal(lib.pasteLine(setupPath(), texts.SETUP_SCRIPT_SHA256, sid), `C:\\Windows\\System32\\cmd.exe ${args}`)
})

test('the setup, run as that command line: exit 0, the folders, the task, the script and its hash', options, () => {
  const done = setup()
  assert.equal(done.status, 0, `${done.stdout}\n${done.stderr}`)
  assert.match(done.stdout, /self-flush: set up\./)
  const now = check()
  const read = JSON.stringify(now)
  // The detailed checks come first, so the first part that differs is named; the plugin's own read comes last.
  assert.equal(now.scriptHash, texts.FLUSH_SCRIPT_SHA256, read)
  // The two folders: owned by Administrators; SYSTEM and Administrators in full control, Users read and run.
  assert.deepEqual(
    now.dirs.map(dir => [dir.path, dir.exists, dir.owner, [...dir.rules].sort()]),
    lib.FOLDERS.map(path => [path, true, 'S-1-5-32-544', ['Allow:S-1-5-18:2032127', 'Allow:S-1-5-32-544:2032127', 'Allow:S-1-5-32-545:1179817']]),
  )
  // The task: Windows PowerShell by its full path, SYSTEM, the highest privileges, one script; its owner and rights.
  assert.equal(now.command.toLowerCase(), lib.POWERSHELL.toLowerCase(), read)
  assert.equal(now.arguments, lib.TASK_ARGUMENTS, read)
  assert.ok(['S-1-5-18', 'SYSTEM'].includes(now.user.toUpperCase()), read)
  assert.equal(now.runLevel, 'HighestAvailable', read)
  assert.ok(lib.descriptorOk(now.sddl, sid), `the task's descriptor ${JSON.stringify(now.sddl)} for ${sid}: ${read}`)
  assert.match(now.sddl, /^O:(BA|S-1-5-32-544)/)
  assert.deepEqual(lib.differences(now, sid, texts.FLUSH_SCRIPT_SHA256), [], read)
  assert.equal(lib.kindOf(now, sid, texts.FLUSH_SCRIPT_SHA256), 'same', read)
  // Its Task Scheduler folder: owned by Administrators.
  const owner = ps("$s = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD')); $s.Connect(); $s.GetFolder('\\MachineAdmin').GetSecurityDescriptor(1)")
  assert.match(owner.stdout.trim(), /^O:(BA|S-1-5-32-544)/)
})

test('the task started: the log gets its flushed line', options, () => {
  const line = runTask()
  const parsed = lib.parseLine(line)
  assert.ok(parsed?.ok === true, `the flush: ${line}`)
  assert.match(line, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}Z flushed; available \d+ MB -> \d+ MB$/)
  // Free memory is read by a Windows call, so the number is real: not the 0 a failed reading is logged as.
  assert.ok(parsed.beforeMb > 0 && parsed.afterMb > 0, line)
})

test('the plugin\'s own wait script, against the real Task Scheduler: it starts the task and prints the line that run wrote', options, () => {
  // The run before this one has written its line, and may not have ended yet: a task still running would be joined.
  const idle = ps(
    [
      "$service = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD')); $service.Connect()",
      "for ($i = 0; $i -lt 60; $i++) { $state = $service.GetFolder('\\MachineAdmin').GetTask('FlushFileCache').State; if ($state -eq 3) { exit 0 }; Start-Sleep -Seconds 1 }",
      "[Console]::Error.WriteLine('state ' + $state); exit 1",
    ].join('\n'),
    120_000,
  )
  assert.equal(idle.status, 0, `the task was not Ready (3) within 60 seconds: ${idle.stderr}`)
  const before = logLines().slice(-1)[0]
  const done = ps(lib.START_AND_WAIT_SCRIPT, 120_000)
  assert.equal(done.status, 0, `${done.stdout}\n${done.stderr}`)
  const line = done.stdout.trim()
  assert.notEqual(line, before)
  assert.equal(line, logLines().slice(-1)[0])
  assert.ok(lib.parseLine(line)?.ok === true, line)
})

test('a command looked up on the machine PATH: Get-Date.ps1, Get-Counter.ps1 and others planted in a folder on the machine PATH are never run by the task', options, () => {
  const plant = join(work, 'plant')
  mkdirSync(plant)
  const marker = join(plant, 'marker.txt')
  for (const name of ['Get-Date', 'Get-Counter', 'New-Object', 'Start-Sleep', 'Add-Content', 'Get-CimInstance']) {
    writeFileSync(join(plant, `${name}.ps1`), `[IO.File]::AppendAllText(${psq(marker)}, ${psq(`${name} ran as `)} + [Environment]::UserName + [char]13 + [char]10)\n`)
  }
  savedMachinePath = ps("[Environment]::GetEnvironmentVariable('Path', 'Machine')").stdout.trim()
  try {
    // The plant goes LAST on the machine's PATH, as a folder a developer tool adds.
    ps(`[Environment]::SetEnvironmentVariable('Path', ${psq(`${savedMachinePath};${plant}`)}, 'Machine')`)
    // A control: a PowerShell given that PATH does run a planted Get-Date.ps1 for the bare name, so the plant works.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'path'))
    env.Path = `${process.env.PATH};${plant}`
    const control = run(lib.POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', 'Get-Date | Out-Null'], { env, timeout: 120_000 })
    assert.equal(existsSync(marker), true, `the control: the planted Get-Date.ps1 did not run (${control.status} ${control.stderr})`)
    rmSync(marker)
    // The premise: a task that runs as SYSTEM has the machine's PATH, the plant's folder in it.
    const out = join(plant, 'system-path.txt')
    const argument = `-NoProfile -NonInteractive -Command "[IO.File]::WriteAllText('${out}', $env:PATH)"`
    ps(
      [
        "$ErrorActionPreference = 'Stop'",
        `$action = New-ScheduledTaskAction -Execute ${psq(lib.POWERSHELL)} -Argument ${psq(argument)}`,
        "$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest",
        "[void](Register-ScheduledTask -TaskPath '\\MachineAdmin\\' -TaskName 'FlushPathProbe' -Action $action -Principal $principal -Force)",
        "Start-ScheduledTask -TaskPath '\\MachineAdmin\\' -TaskName 'FlushPathProbe'",
      ].join('\n'),
    )
    for (let poll = 0; poll < 30 && !existsSync(out); poll += 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000)
    assert.equal(existsSync(out), true, "the probe task, which runs as SYSTEM, wrote no file in 60 seconds")
    assert.ok(readFileSync(out, 'utf8').includes(plant), "a task that runs as SYSTEM has the machine's PATH, the planted folder in it")
    run(lib.SCHTASKS, ['/delete', '/tn', '\\MachineAdmin\\FlushPathProbe', '/f'], { timeout: 60_000 })
    // The flush task, started: it flushes, and not one of the planted scripts runs.
    const line = runTask()
    assert.ok(lib.parseLine(line)?.ok === true, `the flush: ${line}`)
    assert.equal(existsSync(marker), false, `a planted script ran as SYSTEM: ${existsSync(marker) ? readFileSync(marker, 'utf8') : ''}`)
  } finally {
    run(lib.SCHTASKS, ['/delete', '/tn', '\\MachineAdmin\\FlushPathProbe', '/f'], { timeout: 60_000 })
    restoreMachinePath()
  }
})

test('a second setup run keeps the log lines, and what it leaves is the same', options, () => {
  const before = logLines()
  assert.ok(before.length >= 1)
  const done = setup()
  assert.equal(done.status, 0, `${done.stdout}\n${done.stderr}`)
  assert.deepEqual(logLines(), before)
  const now = check()
  assert.deepEqual(lib.differences(now, sid, texts.FLUSH_SCRIPT_SHA256), [], JSON.stringify(now))
  assert.equal(lib.kindOf(now, sid, texts.FLUSH_SCRIPT_SHA256), 'same', JSON.stringify(now))
})

test('a refusal: C:\\ProgramData\\MachineAdmin as a junction ends with exit code 6, and nothing is changed', options, () => {
  const state = check()
  renameSync(PROGRAM_DATA, KEEP)
  const target = join(work, 'junction-target')
  mkdirSync(target)
  const targetBefore = icacls(target)
  try {
    const made = run(lib.CMD, ['/d', '/c', 'mklink', '/J', PROGRAM_DATA, target])
    assert.equal(made.status, 0, `${made.stdout}${made.stderr}`)
    const done = setup()
    assert.equal(done.status, 6, `${done.stdout}\n${done.stderr}`)
    assert.match(done.stdout, /is a link/)
    assert.equal(icacls(target), targetBefore, "the folder the junction leads to: its rights are as they were")
    assert.deepEqual(run('C:\\Windows\\System32\\cmd.exe', ['/d', '/c', 'dir', '/b', target]).stdout.trim(), '')
  } finally {
    rmdirSync(PROGRAM_DATA)
    renameSync(KEEP, PROGRAM_DATA)
  }
  assert.deepEqual(check(), state)
})

test('a refusal: C:\\ProgramData\\MachineAdmin as a folder that Users may write in ends with exit code 7, and nothing is changed', options, () => {
  const state = check()
  renameSync(PROGRAM_DATA, KEEP)
  try {
    mkdirSync(PROGRAM_DATA)
    const granted = run('C:\\Windows\\System32\\icacls.exe', [PROGRAM_DATA, '/grant', '*S-1-5-32-545:(OI)(CI)M'])
    assert.equal(granted.status, 0, `${granted.stdout}${granted.stderr}`)
    const before = icacls(PROGRAM_DATA)
    const done = setup()
    assert.equal(done.status, 7, `${done.stdout}\n${done.stderr}`)
    assert.match(done.stdout, /write in it|owned by another account/)
    assert.equal(icacls(PROGRAM_DATA), before, "the folder's rights are as they were")
  } finally {
    rmSync(PROGRAM_DATA, { recursive: true, force: true })
    renameSync(KEEP, PROGRAM_DATA)
  }
  assert.deepEqual(check(), state)
})

test('a refusal: a changed setup.ps1 ends with exit code 3 before anything runs, and nothing is changed', options, () => {
  const state = check()
  writeFileSync(setupPath(), `${texts.SETUP_SCRIPT_TEXT}\n# changed after the command line was made\n`)
  try {
    const done = setup(setupPath(), texts.SETUP_SCRIPT_SHA256)
    assert.equal(done.status, 3, `${done.stdout}\n${done.stderr}`)
    assert.match(done.stdout, /the setup file changed after it was made/)
  } finally {
    writeFileSync(setupPath(), texts.SETUP_SCRIPT_TEXT)
  }
  assert.deepEqual(check(), state)
})

test('the undo lines: the task, the script and the log are gone, and the two folders stay, closed', options, () => {
  ps(['$ErrorActionPreference = \'Stop\'', ...lib.UNDO].join('\n'))
  const query = run(lib.SCHTASKS, ['/query', '/tn', lib.TASK], { timeout: 60_000 })
  assert.notEqual(query.status, 0, 'the task is still there')
  assert.equal(existsSync(lib.SCRIPT_PATH), false, 'the script is still there')
  assert.equal(existsSync(lib.LOG_PATH), false, 'the log is still there')
  const now = check()
  assert.equal(now.task, false)
  assert.deepEqual(
    now.dirs.map(dir => [dir.path, dir.exists, lib.dirClosed(dir)]),
    lib.FOLDERS.map(path => [path, true, true]),
  )
})

// ---------------------------------------------------------------------------------------------
// The README's blocks by hand, each as its text stands there, run by Windows PowerShell as a whole script, with only
// $Source and $UserSid filled in. These come last: they start from what the undo above leaves.

/** The blocks of the README's by-hand section, by name, each exactly once. */
function blocks() {
  const readme = readFileSync(join(ROOT, 'plugins', 'self-flush', 'README.md'), 'utf8').replace(/\r/g, '')
  const start = readme.indexOf('### By hand, where the setup is blocked')
  const found = [...readme.slice(start, readme.indexOf('\n### ', start + 1)).matchAll(/^ *```powershell\n([^]*?)^ *```/gm)].map(match => match[1])
  assert.equal(found.length, 7)
  const [, clean, script, log, task, longer, redo] = found
  return { clean, script, log, task, longer, redo }
}

/** `text` with its one line `$<name> = '...'` given `value`. */
function filled(text, name, value) {
  const line = new RegExp(`^( *\\$${name} = )'.*'$`, 'gm')
  assert.equal((text.match(line) ?? []).length, 1, `one $${name} line`)
  return text.replace(line, (_all, head) => `${head}${psq(value)}`)
}

const saidTrue = done => done.stdout.split(/\r?\n/).filter(line => line !== '').at(-1) === 'True'

/** Runs a block to its end: its last line is True. */
function runBlock(name, text) {
  const done = ps(text)
  assert.ok(done.status === 0 && saidTrue(done), `the ${name} block: exit ${done.status}\n${done.stdout}\n${done.stderr}`)
}

/** The task's time limit and, by what they mean, its descriptor's and its folder's: each account's rights together. */
function taskState() {
  const done = ps(
    [
      "$ErrorActionPreference = 'Stop'",
      "$service = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD')); $service.Connect()",
      "$folder = $service.GetFolder('\\MachineAdmin'); $task = $folder.GetTask('FlushFileCache')",
      'function Get-Meaning([string]$sddl) { $d = New-Object Security.AccessControl.RawSecurityDescriptor($sddl); $rights = @{}; foreach ($ace in $d.DiscretionaryAcl) { $who = $ace.AceType.ToString() + \':\' + $ace.SecurityIdentifier.Value; $rights[$who] = [int]$rights[$who] -bor $ace.AccessMask }; return $d.Owner.Value + \' \' + (($rights.Keys | Sort-Object | ForEach-Object { $_ + \':\' + $rights[$_] }) -join \' \') }',
      '[ordered]@{ limit = [string]([xml]$task.Xml).Task.Settings.ExecutionTimeLimit; task = Get-Meaning $task.GetSecurityDescriptor(5); folder = Get-Meaning $folder.GetSecurityDescriptor(5) } | ConvertTo-Json -Compress',
    ].join('\n'),
  )
  assert.equal(done.status, 0, `${done.stdout}\n${done.stderr}`)
  return JSON.parse(done.stdout.trim().split(/\r?\n/).at(-1))
}

/** What the check reads of the task's action and principal; SYSTEM by either of its names. */
const whatRuns = now => [now.command, now.arguments, now.user.toUpperCase() === 'SYSTEM' ? 'S-1-5-18' : now.user, now.runLevel]

// An account that is nobody's: a later line of a block run with it would leave its SID in a descriptor.
const NOBODY = 'S-1-5-21-1111111111-2222222222-3333333333-1001'

test('by hand, the redo block after the undo lines: nothing of the setup is left, its Task Scheduler folder neither', options, () => {
  runBlock('redo', blocks().redo)
  const now = check()
  assert.deepEqual([now.task, now.file.exists, ...now.dirs.map(dir => dir.exists)], [false, false, false, false])
})

test('by hand, the 15-minute block with no task there stops at its first command', options, () => {
  const done = ps(filled(blocks().longer, 'UserSid', NOBODY))
  assert.ok(!saidTrue(done), `${done.stdout}\n${done.stderr}`)
  assert.match(done.stderr, /Get-ScheduledTask/)
  assert.doesNotMatch(done.stderr, /ExecutionTimeLimit/, 'the next line ran')
  assert.equal(check().task, false)
})

test('by hand, steps 2 to 5: each ends with True, the plugin\'s check reads the setup as its own, and the task flushes', options, () => {
  const { clean, script, log, task } = blocks()
  runBlock('step 2', clean)
  runBlock('step 3', filled(script, 'Source', join(ROOT, 'plugins', 'self-flush', 'script', 'flush-file-cache.ps1')))
  runBlock('step 4', log)
  runBlock('step 5', filled(task, 'UserSid', sid))
  const now = check()
  assert.deepEqual(lib.differences(now, sid, texts.FLUSH_SCRIPT_SHA256), [], JSON.stringify(now))
  const line = runTask()
  assert.ok(lib.parseLine(line)?.ok === true, `the flush: ${line}`)
})

test('by hand, step 5 with the task already there stops before it sets a descriptor', options, () => {
  const before = taskState()
  const done = ps(filled(blocks().task, 'UserSid', NOBODY))
  assert.ok(!saidTrue(done), `${done.stdout}\n${done.stderr}`)
  assert.match(done.stderr, /Register-ScheduledTask/)
  assert.deepEqual(taskState(), before)
})

test('by hand, the 15-minute block raises a 5-minute limit, and leaves the action, the principal and both descriptors as they were', options, () => {
  const asMade = taskState()
  const ran = whatRuns(check())
  const shortened = ps(
    [
      "$ErrorActionPreference = 'Stop'",
      "$task = Get-ScheduledTask -TaskPath '\\MachineAdmin\\' -TaskName 'FlushFileCache' -ErrorAction Stop",
      "$task.Settings.ExecutionTimeLimit = 'PT5M'",
      '[void](Set-ScheduledTask -InputObject $task -ErrorAction Stop)',
    ].join('\n'),
  )
  assert.equal(shortened.status, 0, `${shortened.stdout}\n${shortened.stderr}`)
  assert.equal(taskState().limit, 'PT5M')
  runBlock('15-minute', filled(blocks().longer, 'UserSid', sid))
  assert.deepEqual(taskState(), { ...asMade, limit: 'PT15M' })
  const now = check()
  assert.deepEqual(whatRuns(now), ran)
  assert.deepEqual(lib.differences(now, sid, texts.FLUSH_SCRIPT_SHA256), [], JSON.stringify(now))
})

test('by hand, the redo block takes away a setup made by hand, after the undo lines', options, () => {
  ps(lib.UNDO.join('\n'))
  runBlock('redo', blocks().redo)
  const now = check()
  assert.deepEqual([now.task, ...now.dirs.map(dir => dir.exists)], [false, false, false])
})
