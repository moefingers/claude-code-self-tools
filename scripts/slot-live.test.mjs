// The slot runner v2 and what a launch hands it, run for real on Windows against the stub claude.exe
// (scripts/stub.mjs), hidden, its USERPROFILE, LOCALAPPDATA and CLAUDE_CONFIG_DIR temporary folders (the
// harness refuses anything else), never a window, never wt.exe, never a real claude. It covers what text
// can't: a beacon as written, a `start` record and a `resume` record honoured, -Start and -Resume, the
// runner's own floor and cap, the left record at its last look, two runs in a row through
// claude-launch.ps1, by the hash a record or an argument names, never the hand copy; the probe's slots
// mode against a running runner; and the launch script's own run (an idle slot elsewhere, CreateNew) with
// its floor and input checks. Run with
// `node --test "scripts/*.test.mjs"`.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { freemem, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { compileStub, fence, holder, noWindow, policySkip, underStub, WINDOWS_POWERSHELL, stubWork, withPolicy } from './stub.mjs'
import { ROOT } from './sync-shared.mjs'

const machine = await import(pathToFileURL(join(ROOT, 'shared', 'hooks', 'machine.ts')).href)
const RUNNER = join(ROOT, 'plugins', 'self-switch', 'slot', 'claude-slot.ps1')
const isWindows = process.platform === 'win32'

let work
let stub

before(() => {
  if (!isWindows) return
  work = stubWork('slot-live-')
  stub = compileStub(work)
})
after(() => {
  if (work !== undefined) rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
})

/** A hand copy that says so if a slot runner ever runs it: a file beside it, and no claude. Of a version no launch replaces. */
const HAND_COPY = "# claude-launch version 999\nparam()\nSet-Content -LiteralPath (Join-Path $PSScriptRoot 'hand-copy-ran') -Value 'it ran'\n"
const handCopyRan = dirs => existsSync(join(dirs.state, 'hand-copy-ran'))
const sha256Of = text => createHash('sha256').update(text).digest('hex')
/** A launcher that isn't the release's, at the name its own hash gives, saying so if it runs. */
function otherLauncher(dirs, version, mark) {
  const text = `# claude-launch version ${version}\nparam()\nSet-Content -LiteralPath (Join-Path $PSScriptRoot '${mark}') -Value 'it ran'\n`
  const sha = sha256Of(text)
  const path = machine.launchScriptPath(dirs.state, sha)
  writeFileSync(path, text)
  return { path, sha, ran: () => existsSync(join(dirs.state, mark)) }
}
/** A launcher at the name its own hash gives that does only `body`, an exit or a throw. Its hash. */
function launcherDoing(dirs, version, body) {
  const text = `# claude-launch version ${version}\nparam()\n${body}\n`
  const sha = sha256Of(text)
  writeFileSync(machine.launchScriptPath(dirs.state, sha), text)
  return sha
}
/** The argument a launch's tab carries: this release's pin. */
const PIN = ['-Launcher', machine.LAUNCH_SCRIPT_SHA256]
/** And its own claim, as a launch names it on the line. */
const tab = by => ['-Claim', by, ...PIN]

/** One run's folders: a home whose .local\bin holds the stub, the state folder with the launcher at its hash's name, a hand copy no runner may run, and the runner, a config folder, the conversation's folder. */
function lab({ local = 'local' } = {}) {
  const root = mkdtempSync(join(work, 'run-'))
  const dirs = { root, home: join(root, 'home'), local: join(root, local), config: join(root, 'config'), other: join(root, 'config two'), folder: join(root, 'work folder') }
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true })
  mkdirSync(join(dirs.home, '.local', 'bin'), { recursive: true })
  copyFileSync(stub, join(dirs.home, '.local', 'bin', 'claude.exe'))
  const state = join(dirs.local, 'claude-self-tools')
  for (const sub of ['claims', 'slots']) mkdirSync(join(state, sub), { recursive: true })
  writeFileSync(machine.launchScriptPath(state), machine.LAUNCH_SCRIPT_TEXT)
  writeFileSync(machine.launchHandPath(state), HAND_COPY)
  copyFileSync(RUNNER, join(state, 'claude-slot.ps1'))
  // Where a launch looks for Windows Terminal, under this fence: a file that is never run.
  mkdirSync(join(dirs.local, 'Microsoft', 'WindowsApps'), { recursive: true })
  writeFileSync(join(dirs.local, 'Microsoft', 'WindowsApps', 'wt.exe'), '')
  // Limits no real machine's sessions or memory get in the way of: the tests that need others write their own.
  writeFileSync(machine.placementPath(state), JSON.stringify({ v: 1, layout: [], limits: { minFreeGb: 1, maxSessions: 40 } }))
  return { ...dirs, state, script: join(state, 'claude-slot.ps1') }
}

function envOf(dirs, extra = {}) {
  const keep = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'TEMP', 'TMP', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData', 'CommonProgramFiles']
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  const env = {
    ...Object.fromEntries(keep.filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]])),
    PATH: [join(root, 'System32'), root, join(root, 'System32', 'WindowsPowerShell', 'v1.0')].join(';'),
    USERPROFILE: dirs.home,
    APPDATA: join(dirs.home, 'AppData', 'Roaming'),
    LOCALAPPDATA: dirs.local,
    CLAUDE_CONFIG_DIR: dirs.config,
    STUB_LOG: join(dirs.root, 'claude-runs.jsonl'),
    STUB_EXIT: '0',
    ...Object.fromEntries(machine.LAUNCH_ENV_CLEAR.map(name => [name, 'marker-test'])),
    ...extra,
  }
  fence(env, work)
  return env
}

const runsOf = dirs => {
  const log = join(dirs.root, 'claude-runs.jsonl')
  return existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
}

/** The runner, started hidden with `args` in `cwd` (its stdin a pipe: no console, so no key is ever pending). */
function startRunner(dirs, args, { cwd = dirs.folder, env = {} } = {}) {
  const child = spawn(WINDOWS_POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', dirs.script, ...args], { env: envOf(dirs, env), cwd, windowsHide: true })
  let out = ''
  child.stdout.on('data', chunk => (out += chunk))
  child.stderr.on('data', chunk => (out += chunk))
  const stops = () => child.kill()
  return { child, stop: stops, out: () => out, id: () => beaconId(dirs, child.pid) }
}

/** The runner's id, off the beacon file it wrote: `<pid>-<created>`. */
function beaconId(dirs, pid) {
  const file = readdirSync(join(dirs.state, 'slots')).find(name => name.startsWith(`${pid}-`) && name.endsWith('.state.json'))
  return file === undefined ? undefined : file.slice(0, -'.state.json'.length)
}

const beaconOf = (dirs, id) => JSON.parse(readFileSync(machine.slotBeaconPath(dirs.state, id), 'utf8'))

/**
 * The PowerShell a launch's tab or named window runs the runner in on this machine, by the shipped rule's own lines
 * (READ_GROUP_POLICY, WINDOW_SHELL_RULE), with Group Policy from the test's own empty hives as each launch here reads
 * it (withPolicy): PowerShell 7 at its standard path when it is there, of version 7 or later, else Windows PowerShell.
 * Read once, in Windows PowerShell; never a fixed path.
 */
function ruleShell() {
  const script = withPolicy([...machine.READ_GROUP_POLICY, `$windowShell = '${WINDOWS_POWERSHELL}'`, ...machine.WINDOW_SHELL_RULE, '[Console]::Out.WriteLine($windowShell)'].join('\r\n'))
  const ran = spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', machine.encodeCommand(script)], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  assert.equal(ran.status, 0, ran.stderr)
  return ran.stdout.trim().split(/\r?\n/).at(-1)
}
const TAB_SHELL = isWindows ? ruleShell() : undefined

/** The machine's own input and memory stand aside: these tests are about the place, and must not depend on the person's keyboard. */
const steady = script =>
  script
    .replace('$idleMs = [ClaudeSelfToolsInput]::IdleMs()', '$idleMs = 120000')
    .replace('$needBytes = [math]::Max(', '$freeKb = [long]999999999; $needBytes = [math]::Max(')

/** A launch script with Windows Terminal's version given, and wt's one string written to a file: wt is never run. */
const fakeWt = (script, file) =>
  script
    .replace('$wtOld = $null -eq $wtVersion', "$wtVersion = [version]'1.22'; $wtOld = $null -eq $wtVersion")
    .split('$window = Start-Process $wtExe -ArgumentList $wtLine -PassThru')
    .join(`[IO.File]::WriteAllText('${file}', $wtLine); $window = $null`)

/** The string wt is handed, split as Windows splits a command line (CommandLineToArgvW). */
function argvOf(dirs, line) {
  const file = join(dirs.root, `split-${randomUUID()}.txt`)
  writeFileSync(file, line)
  const type = 'using System; using System.Runtime.InteropServices; public static class Argv { [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CommandLineToArgvW(string line, out int count); [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p); public static string[] Split(string line) { int n; IntPtr p = CommandLineToArgvW("x " + line, out n); string[] r = new string[n - 1]; for (int i = 1; i < n; i++) { r[i - 1] = Marshal.PtrToStringUni(Marshal.ReadIntPtr(p, i * IntPtr.Size)); } LocalFree(p); return r; } }'
  const script = `Add-Type -TypeDefinition '${type}'; ConvertTo-Json -Compress -InputObject ([Argv]::Split([IO.File]::ReadAllText('${file}')))`
  const ran = spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', machine.encodeCommand(script)], { env: envOf(dirs), encoding: 'utf8', windowsHide: true })
  assert.equal(ran.status, 0, ran.stderr)
  return JSON.parse(ran.stdout)
}

/** Waits for `check` to be true, up to `ms`. */
async function until(check, what, ms = 30_000) {
  const end = Date.now() + ms
  for (;;) {
    let ok = false
    try {
      ok = await check()
    } catch {
      ok = false
    }
    if (ok) return
    if (Date.now() > end) throw new Error(`never came: ${typeof what === 'function' ? what() : what}`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

const lockText = (by, pid = 4) => JSON.stringify({ v: 1, by, pid, created: '1', at: Date.now(), transport: 'slot' })
/** Writes the claim lock. A runner reading or releasing one holds it for a moment: tried again then, as the machine's own takers do. */
function claim(dirs, id, by) {
  for (let tries = 0; ; tries += 1) {
    try {
      writeFileSync(machine.claimPath(dirs.state, id), lockText(by))
      return
    } catch (err) {
      if (err.code !== 'EBUSY' || tries >= 40) throw err
      spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 50)'])
    }
  }
}
/** Writes conversation `id`'s transcript under `folder`'s project. */
function transcript(dirs, id, folder = dirs.folder, config = dirs.config) {
  const project = join(config, 'projects', machine.projectName(folder))
  mkdirSync(project, { recursive: true })
  const path = join(project, `${id}.jsonl`)
  writeFileSync(path, '{}\n')
  return path
}
/** Writes a record for slot `id`, naming this release's launcher as a launch does; `bare` names none. */
const record = (dirs, id, value, { bare = false } = {}) => writeFileSync(machine.slotRecordPath(dirs.state, id), JSON.stringify(bare ? value : { launcher: machine.LAUNCH_SCRIPT_SHA256, ...value }))
/** Placement limits no machine meets, or a cap that's no bar. */
const placement = (dirs, limits) => writeFileSync(machine.placementPath(dirs.state), JSON.stringify({ v: 1, layout: [], limits }))

describe('the slot runner, run for real against the stub', { skip: !isWindows && 'Windows only', concurrency: 3 }, () => {
  test('-Idle: starts nothing; its beacon says idle, with its stamp and config folder; a bad stamp is left out', async () => {
    const dirs = lab()
    const runner = startRunner(dirs, ['-Idle'], { env: { CLAUDE_SELF_TOOLS_WT_WINDOW: 'claude-4', CLAUDE_SELF_TOOLS_WT_TAB: 'bad;tab' } })
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const beacon = beaconOf(dirs, runner.id())
      assert.equal(beacon.state, 'idle')
      assert.equal(beacon.window, 'claude-4')
      assert.ok(!('tab' in beacon), 'a bad stamp is dropped')
      assert.equal(beacon.configDir, dirs.config)
      assert.match(beacon.claude, /claude\.exe$/)
      await new Promise(resolve => setTimeout(resolve, 1500))
      assert.equal(runsOf(dirs).length, 0, runner.out())
    } finally {
      runner.stop()
    }
  })

  test('a `start` record: deleted, then claude --session-id --name in its folder, through claude-launch.ps1, with the launch environment (REAP among it); a `resume` record after it, the launcher runs again', async () => {
    const dirs = lab()
    const runner = startRunner(dirs, ['-Idle'])
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const slot = runner.id()
      const fresh = randomUUID()
      claim(dirs, fresh, `slot:${slot}`)
      record(dirs, slot, { v: 1, start: fresh, name: 'lane-x', folder: dirs.folder, at: Date.now(), configDirs: [dirs.config] })
      await until(() => runsOf(dirs).length === 1, `the first run\n${runner.out()}`)
      const [first] = runsOf(dirs)
      assert.deepEqual(first.args, ['--session-id', fresh, '--name', 'lane-x'])
      assert.equal(first.cwd, dirs.folder)
      assert.equal(first.forceIsOne, true)
      assert.equal(first.reapIsOne, true)
      for (const name of [...machine.LAUNCH_ENV_CLEAR, ...machine.LAUNCH_ENV_DROP]) assert.ok(!first.env.includes(name), `${name} is cleared`)
      assert.ok(!existsSync(machine.slotRecordPath(dirs.state, slot)), 'the record is gone')
      await until(() => beaconOf(dirs, slot).state === 'idle', 'idle again')

      const old = randomUUID()
      transcript(dirs, old)
      claim(dirs, old, `slot:${slot}`)
      record(dirs, slot, { v: 1, resume: old, folder: dirs.folder, at: Date.now(), configDirs: [dirs.config, dirs.other] })
      await until(() => runsOf(dirs).length === 2, `the second run\n${runner.out()}`)
      assert.deepEqual(runsOf(dirs)[1].args, ['--resume', old])
    } finally {
      runner.stop()
    }
  })

  test("Remote Control's name: a `resume` record's rc, and a tab's -RemoteControl, reach claude as --remote-control <name> beside --resume, never --name; a record's name of another shape is refused, and nothing runs", async () => {
    const dirs = lab()
    const runner = startRunner(dirs, ['-Idle'])
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const slot = runner.id()
      const old = randomUUID()
      transcript(dirs, old)
      claim(dirs, old, `slot:${slot}`)
      record(dirs, slot, { v: 1, resume: old, folder: dirs.folder, at: Date.now(), rc: 'lane-x', configDirs: [dirs.config] })
      await until(() => runsOf(dirs).length === 1, `the run\n${runner.out()}`)
      assert.deepEqual(runsOf(dirs)[0].args, ['--resume', old, '--remote-control', 'lane-x'])
      await until(() => beaconOf(dirs, slot).state === 'idle', 'idle again')
      const other = randomUUID()
      transcript(dirs, other)
      claim(dirs, other, `slot:${slot}`)
      record(dirs, slot, { v: 1, resume: other, folder: dirs.folder, at: Date.now(), rc: 'Lane X', configDirs: [dirs.config] })
      await until(() => /its Remote Control name is not a session name/.test(runner.out()), `the refusal\n${runner.out()}`)
      assert.equal(runsOf(dirs).length, 1)
    } finally {
      runner.stop()
    }
    const id = randomUUID()
    transcript(dirs, id)
    const by = `launch:${randomUUID()}`
    claim(dirs, id, by)
    const tabbed = startRunner(dirs, ['-Resume', id, '-RemoteControl', 'lane-y', ...tab(by)])
    try {
      await until(() => runsOf(dirs).length === 2, `the tab's run\n${tabbed.out()}`)
      assert.deepEqual(runsOf(dirs)[1].args, ['--resume', id, '--remote-control', 'lane-y'])
    } finally {
      tabbed.stop()
    }
  })

  test('a record refused: too old, a bad name, a folder with a semicolon, no claim, a claim naming another, not new (a transcript in another config folder it names), held; each said, none run', async () => {
    const dirs = lab()
    const runner = startRunner(dirs, ['-Idle'])
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const slot = runner.id()
      const by = `slot:${slot}`
      const seen = (text, n) => until(() => (runner.out().match(text) ?? []).length >= n, `${text}\n${runner.out()}`)
      const old = randomUUID()
      claim(dirs, old, by)
      record(dirs, slot, { v: 1, start: old, name: 'x', folder: dirs.folder, at: Date.now() - 121_000 })
      await seen(/it is more than 120 seconds old/g, 1)
      const named = randomUUID()
      claim(dirs, named, by)
      record(dirs, slot, { v: 1, start: named, name: 'Not A Name', folder: dirs.folder, at: Date.now() })
      await seen(/it names no session name/g, 1)
      const semi = join(dirs.root, 'a;b')
      mkdirSync(semi)
      record(dirs, slot, { v: 1, start: named, name: 'x', folder: semi, at: Date.now() })
      await seen(/its folder is not an existing folder with no quote or semicolon/g, 1)
      const free = randomUUID()
      record(dirs, slot, { v: 1, start: free, name: 'x', folder: dirs.folder, at: Date.now() })
      await seen(/the claim lock on that conversation does not name this slot/g, 1)
      claim(dirs, free, `launch:${randomUUID()}`)
      record(dirs, slot, { v: 1, start: free, name: 'x', folder: dirs.folder, at: Date.now() })
      await seen(/the claim lock on that conversation does not name this slot/g, 2)
      const known = randomUUID()
      transcript(dirs, known, dirs.folder, dirs.other)
      claim(dirs, known, by)
      record(dirs, slot, { v: 1, start: known, name: 'x', folder: dirs.folder, at: Date.now(), configDirs: [dirs.other] })
      await seen(/a transcript of it is already in the projects of /g, 1)
      assert.equal(runsOf(dirs).length, 0, runner.out())
    } finally {
      runner.stop()
    }
  })

  test("its own floor: a `start` record under limits.minFreeGb is refused, a `resume` record isn't, which checks the cap only; the cap refuses both", async () => {
    if (freemem() >= 64 * 2 ** 30) return
    const dirs = lab()
    placement(dirs, { minFreeGb: 64, maxSessions: 40 })
    const runner = startRunner(dirs, ['-Idle'])
    const other = await holder({ stub, work, env: envOf(dirs) })
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const slot = runner.id()
      const fresh = randomUUID()
      claim(dirs, fresh, `slot:${slot}`)
      record(dirs, slot, { v: 1, start: fresh, name: 'x', folder: dirs.folder, at: Date.now() })
      await until(() => /under this slot's floor of 64 GB/.test(runner.out()), `the refusal\n${runner.out()}`)
      assert.equal(runsOf(dirs).filter(run => run.args.length > 0).length, 0)
      const old = randomUUID()
      transcript(dirs, old)
      claim(dirs, old, `slot:${slot}`)
      record(dirs, slot, { v: 1, resume: old, folder: dirs.folder, at: Date.now() })
      await until(() => runsOf(dirs).some(run => run.args[1] === old), `the resume\n${runner.out()}`)
      await until(() => beaconOf(dirs, slot).state === 'idle', 'idle again')
      // A cap of one, with the holder and whatever else this machine runs: at the cap, where a resume first waits.
      placement(dirs, { minFreeGb: 1, maxSessions: 1 })
      const again = randomUUID()
      transcript(dirs, again)
      claim(dirs, again, `slot:${slot}`)
      record(dirs, slot, { v: 1, resume: again, folder: dirs.folder, at: Date.now() })
      await until(() => /at this slot's cap of 1/.test(runner.out()), `the cap\n${runner.out()}`)
      assert.ok(!runsOf(dirs).some(run => run.args[1] === again))
    } finally {
      other.stop()
      runner.stop()
    }
  })

  test('-Start: the claim must name launch:<id>; the id must be new; then claude here, and the tab goes on as an idle slot', async () => {
    const dirs = lab()
    const bare = randomUUID()
    const wrong = startRunner(dirs, ['-Start', bare, '-Name', 'lane-x', ...tab(`launch:${bare}`)])
    try {
      await until(() => /does not name this tab's launch/.test(wrong.out()), `the refusal\n${wrong.out()}`)
      assert.equal(runsOf(dirs).length, 0)
    } finally {
      wrong.stop()
    }
    const badName = startRunner(dirs, ['-Start', randomUUID(), '-Name', 'Not A Name', ...tab(`launch:${randomUUID()}`)])
    try {
      await until(() => /-Name \(which -Start takes\) is lowercase letters/.test(badName.out()), `the refusal\n${badName.out()}`)
    } finally {
      badName.stop()
    }
    const fresh = randomUUID()
    claim(dirs, fresh, `launch:${fresh}`)
    const runner = startRunner(dirs, ['-Start', fresh, '-Name', 'lane-x', '-ConfigDirs', `${dirs.config}|${dirs.other}`, ...tab(`launch:${fresh}`)])
    try {
      await until(() => runsOf(dirs).length === 1, `the run\n${runner.out()}`)
      assert.deepEqual(runsOf(dirs)[0].args, ['--session-id', fresh, '--name', 'lane-x'])
      assert.equal(runsOf(dirs)[0].cwd, dirs.folder)
      await until(() => beaconOf(dirs, runner.id()).state === 'idle', 'idle after')
    } finally {
      runner.stop()
    }
  })

  test("-Resume: this folder must be its own; a holder refuses (L1, L2); a left record's stat is checked at the last look: changed refuses, unchanged runs", async () => {
    const dirs = lab()
    const id = randomUUID()
    const path = transcript(dirs, id)
    const by = `launch:${randomUUID()}`
    // A refusal gives the claim back: each of these is a launch of its own.
    claim(dirs, id, by)
    const elsewhere = startRunner(dirs, ['-Resume', id, ...tab(by)], { cwd: dirs.root })
    try {
      await until(() => /this folder is not that conversation's own/.test(elsewhere.out()), `the refusal\n${elsewhere.out()}`)
    } finally {
      elsewhere.stop()
    }
    const named = await holder({ stub, work, env: envOf(dirs), args: ['--resume', id] })
    claim(dirs, id, by)
    const held = startRunner(dirs, ['-Resume', id, ...tab(by)])
    try {
      await until(() => /it is open elsewhere: process \d+ names it on its command line \(L2\)/.test(held.out()), `the refusal\n${held.out()}`)
    } finally {
      held.stop()
      named.stop()
    }
    const when = new Date(Date.now() - 60_000)
    utimesSync(path, when, when)
    const mtime = Math.round(statSync(path).mtimeMs)
    claim(dirs, id, by)
    const changed = startRunner(dirs, ['-Resume', id, '-LeftSize', '999', '-LeftMtime', String(mtime), ...tab(by)])
    try {
      await until(() => /its transcript changed since it was left/.test(changed.out()), `the refusal\n${changed.out()}`)
      assert.equal(runsOf(dirs).length, 0)
    } finally {
      changed.stop()
    }
    const size = statSync(path).size
    claim(dirs, id, by)
    const runner = startRunner(dirs, ['-Resume', id, '-LeftSize', String(size), '-LeftMtime', String(mtime), ...tab(by)])
    try {
      await until(() => runsOf(dirs).length === 1, `the run\n${runner.out()}`)
      assert.deepEqual(runsOf(dirs)[0].args, ['--resume', id])
    } finally {
      runner.stop()
    }
  })

  test("a `resume` record with a left record's stat: the transcript changed since refuses it", async () => {
    const dirs = lab()
    const runner = startRunner(dirs, ['-Idle'])
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const slot = runner.id()
      const id = randomUUID()
      transcript(dirs, id)
      claim(dirs, id, `slot:${slot}`)
      record(dirs, slot, { v: 1, resume: id, folder: dirs.folder, at: Date.now(), left: { size: 999, mtime: 1 } })
      await until(() => /its transcript changed since it was left/.test(runner.out()), `the refusal\n${runner.out()}`)
      assert.equal(runsOf(dirs).length, 0)
    } finally {
      runner.stop()
    }
  })

  test('F1: two tabs waiting on one process, the second launch having taken the lock: only the one the lock names resumes; the other says so, and leaves the lock', async () => {
    const dirs = lab()
    const id = randomUUID()
    transcript(dirs, id)
    const old = await holder({ stub, work, env: envOf(dirs) })
    const first = `launch:${randomUUID()}`
    const second = `launch:${randomUUID()}`
    claim(dirs, id, second)
    const waits = ({ pid, created }) => ['-WaitFor', `${pid}-${created}`]
    const tabA = startRunner(dirs, ['-Resume', id, ...waits(old), ...tab(first)])
    const tabB = startRunner(dirs, ['-Resume', id, ...waits(old), ...tab(second)])
    const both = what => `${what}\nA:\n${tabA.out()}\nB:\n${tabB.out()}`
    try {
      await until(() => /Waiting for the old Claude Code/.test(tabA.out()) && /Waiting for the old Claude Code/.test(tabB.out()), () => both('both wait'))
      old.stop()
      await until(() => runsOf(dirs).length >= 1, () => both('the resume'))
      await until(() => /does not name this tab's launch/.test(tabA.out()), () => both('the first turned away'))
      assert.deepEqual(runsOf(dirs).map(run => run.args), [['--resume', id]], both('one copy writes it'))
      assert.equal(JSON.parse(readFileSync(machine.claimPath(dirs.state, id), 'utf8')).by, second, both('the one turned away leaves the lock that names the other'))
    } finally {
      old.stop()
      tabA.stop()
      tabB.stop()
    }
  })

  test('F1: a tab whose launch was withdrawn stays away when a later launch claims the conversation', async () => {
    const dirs = lab()
    const id = randomUUID()
    transcript(dirs, id)
    claim(dirs, id, `launch:${randomUUID()}`)
    const withdrawn = startRunner(dirs, ['-Resume', id, ...tab(`launch:${randomUUID()}`)])
    try {
      await until(() => /does not name this tab's launch/.test(withdrawn.out()), `turned away\n${withdrawn.out()}`)
      assert.equal(runsOf(dirs).length, 0)
    } finally {
      withdrawn.stop()
    }
  })

  test('F2: a tab that waits says running, so no launch takes it for idle; once it refuses, idle', async () => {
    const dirs = lab()
    const id = randomUUID()
    transcript(dirs, id)
    const old = await holder({ stub, work, env: envOf(dirs) })
    const runner = startRunner(dirs, ['-Resume', id, '-WaitFor', `${old.pid}-${old.created}`, ...tab(`launch:${randomUUID()}`)])
    try {
      await until(() => /Waiting for the old Claude Code/.test(runner.out()), `it waits\n${runner.out()}`)
      assert.equal(beaconOf(dirs, runner.id()).state, 'running')
      old.stop()
      await until(() => beaconOf(dirs, runner.id()).state === 'idle', `idle after\n${runner.out()}`)
      assert.equal(runsOf(dirs).length, 0)
    } finally {
      old.stop()
      runner.stop()
    }
  })

  test('F7: a tab that refuses gives its claim back and says the line to run, in its folder; a record that is refused does too', async () => {
    const dirs = lab()
    const id = randomUUID()
    const path = transcript(dirs, id)
    const by = `launch:${randomUUID()}`
    claim(dirs, id, by)
    const refused = startRunner(dirs, ['-Resume', id, '-LeftSize', '999', '-LeftMtime', String(Math.round(statSync(path).mtimeMs)), ...tab(by)])
    try {
      await until(() => /Once it is safe, resume it yourself: & '.+claude-launch\.ps1' -Resume [0-9a-f-]{36} -Dir '.+work folder'/.test(refused.out()), `the line\n${refused.out()}`)
      assert.ok(!existsSync(machine.claimPath(dirs.state, id)), 'given back')
    } finally {
      refused.stop()
    }
    // A lock naming another is not this one's to give back.
    const other = `launch:${randomUUID()}`
    claim(dirs, id, other)
    const elsewhere = startRunner(dirs, ['-Resume', id, ...tab(by)])
    try {
      await until(() => /does not name this tab's launch/.test(elsewhere.out()), elsewhere.out())
      assert.equal(JSON.parse(readFileSync(machine.claimPath(dirs.state, id), 'utf8')).by, other)
    } finally {
      elsewhere.stop()
    }
    const runner = startRunner(dirs, ['-Idle'])
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const slot = runner.id()
      claim(dirs, id, `slot:${slot}`)
      record(dirs, slot, { v: 1, resume: id, folder: dirs.folder, at: Date.now(), left: { size: 999, mtime: 1 } })
      await until(() => /Once it is safe, resume it yourself: & '.+claude-launch\.ps1' -Resume [0-9a-f-]{36} -Dir '.+work folder'/.test(runner.out()), `the line\n${runner.out()}`)
      assert.ok(!existsSync(machine.claimPath(dirs.state, id)), 'given back')
      assert.equal(runsOf(dirs).length, 0)
    } finally {
      runner.stop()
    }
  })

  test("D2: the launcher refusing, ending non-zero or throwing gives a tab's claim back, and a normal end doesn't; a record's goes back only on a throw, as a session that restarted in this pane holds that same claim", async () => {
    const dirs = lab()
    const throwing = launcherDoing(dirs, 1001, "throw 'claude.exe is locked by an update'")
    const ending = launcherDoing(dirs, 1002, 'exit 0')
    const refusing = launcherDoing(dirs, 1003, 'exit 2')
    const prompts = runner => (runner.out().match(/Enter starts a new session here/g) ?? []).length
    const held = id => existsSync(machine.claimPath(dirs.state, id))
    const tabRun = async (pin, env = {}) => {
      const id = randomUUID()
      const by = `launch:${randomUUID()}`
      claim(dirs, id, by)
      const opened = startRunner(dirs, ['-Start', id, '-Name', 'lane-x', '-Claim', by, '-Launcher', pin], { env })
      try {
        await until(() => prompts(opened) >= 1, () => `it goes on as an idle slot\n${opened.out()}`)
        return { held: held(id), said: opened.out() }
      } finally {
        opened.stop()
      }
    }
    const line = /Once it is safe, start it yourself: & '.+claude-launch\.ps1' -Start [0-9a-f-]{36} -Name lane-x -Dir '.+work folder'/
    const nonZero = await tabRun(machine.LAUNCH_SCRIPT_SHA256, { STUB_EXIT: '7' })
    assert.equal(runsOf(dirs).length, 1, nonZero.said)
    assert.equal(nonZero.held, false, `claude ending non-zero\n${nonZero.said}`)
    assert.match(nonZero.said, line)
    const normal = await tabRun(ending)
    assert.equal(normal.held, true, `a normal end\n${normal.said}`)
    assert.doesNotMatch(normal.said, line)
    const thrown = await tabRun(throwing)
    assert.equal(thrown.held, false, `a throw\n${thrown.said}`)
    assert.match(thrown.said, /stopped on an error, so Claude Code may not have started here: claude\.exe is locked by an update/)
    assert.match(thrown.said, line)
    // The launcher's own refusal, its exit 2: claude.exe missing, as mid-update. The line is what's left to recover by.
    rmSync(join(dirs.home, '.local', 'bin', 'claude.exe'), { maxRetries: 20, retryDelay: 250 })
    const refused = await tabRun(machine.LAUNCH_SCRIPT_SHA256)
    assert.match(refused.said, /no claude\.exe was found/)
    assert.equal(refused.held, false, `its exit 2\n${refused.said}`)
    assert.match(refused.said, line)
    // A record: slot:<id> is what a restart's record in this pane holds, so only a throw gives it back.
    const runner = startRunner(dirs, ['-Idle'])
    try {
      await until(() => runner.id() !== undefined && prompts(runner) >= 1, () => `the beacon\n${runner.out()}`)
      const slot = runner.id()
      const recordRun = async launcher => {
        const id = randomUUID()
        const before = prompts(runner)
        claim(dirs, id, `slot:${slot}`)
        record(dirs, slot, { v: 1, start: id, name: 'lane-x', folder: dirs.folder, at: Date.now(), launcher })
        await until(() => prompts(runner) > before, () => `it goes on\n${runner.out()}`)
        return held(id)
      }
      assert.equal(await recordRun(refusing), true, `its exit 2 leaves it\n${runner.out()}`)
      assert.equal(await recordRun(ending), true, `a normal end leaves it\n${runner.out()}`)
      assert.doesNotMatch(runner.out(), line, 'a claim it keeps says no line')
      assert.equal(await recordRun(throwing), false, `a throw gives it back\n${runner.out()}`)
      assert.match(runner.out(), /stopped on an error, so Claude Code may not have started here/)
      assert.match(runner.out(), line)
    } finally {
      runner.stop()
    }
  })

  test('D4: a give-back that fails never takes the refusal with it: the words and the line still come, and the runner goes on', async () => {
    const dirs = lab()
    const source = readFileSync(RUNNER, 'utf8')
    const faulty = source.replace('function Release-Claim {\n', "function Release-Claim {\n  throw 'an I/O error, as a read can meet'\n")
    assert.notEqual(faulty, source)
    const edited = { ...dirs, script: join(dirs.root, 'edited', 'claude-slot.ps1') }
    mkdirSync(join(dirs.root, 'edited'))
    writeFileSync(edited.script, faulty)
    const id = randomUUID()
    const path = transcript(dirs, id)
    const by = `launch:${randomUUID()}`
    claim(dirs, id, by)
    const refused = startRunner(edited, ['-Resume', id, '-LeftSize', '999', '-LeftMtime', String(Math.round(statSync(path).mtimeMs)), ...tab(by)])
    try {
      await until(() => /Enter starts a new session here/.test(refused.out()), () => `it goes on\n${refused.out()}`)
      assert.match(refused.out(), /This tab did not run what it was opened for/)
      assert.match(refused.out(), /Once it is safe, resume it yourself: & /)
      assert.ok(existsSync(machine.claimPath(dirs.state, id)), 'the lock stays, to go stale')
    } finally {
      refused.stop()
    }
  })

  test('D4: Release-Claim tries a delete again when a reader holds it up; held throughout, the lock stays, it never throws, and what follows runs. No timing: the reader lets go when a delete has failed', () => {
    const dirs = lab()
    const path = machine.claimPath(dirs.state, randomUUID())
    const by = `launch:${randomUUID()}`
    const run = (lines, { letsGo = false, named = by } = {}) => {
      writeFileSync(path, lockText(named))
      const script = [
        "$ErrorActionPreference = 'Stop'",
        `$claimPath = '${path}'`,
        `$by = '${by}'`,
        '$global:deletes = 0',
        '$global:reader = [IO.File]::Open($claimPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)',
        `function Delete-Lock { $global:deletes++; try { [IO.File]::Delete($claimPath) } catch { ${letsGo ? '$global:reader.Dispose(); ' : ''}throw } }`,
        ...lines.map(line => line.replace('[IO.File]::Delete($claimPath)', 'Delete-Lock')),
        'Release-Claim',
        '[Console]::Out.WriteLine("went on " + $global:deletes)',
      ].join('\r\n')
      const ran = spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', machine.encodeCommand(script)], { env: envOf(dirs), encoding: 'utf8', windowsHide: true })
      return { said: ran.stdout + ran.stderr, deletes: Number(/went on (\d+)/.exec(ran.stdout)?.[1]), there: existsSync(path) }
    }
    const again = run(machine.RELEASE_CLAIM, { letsGo: true })
    assert.deepEqual([again.deletes, again.there], [2, false], again.said)
    const held = run(machine.RELEASE_CLAIM)
    assert.deepEqual([held.deletes, held.there], [3, true], held.said)
    const other = run(machine.RELEASE_CLAIM, { named: `launch:${randomUUID()}` })
    assert.deepEqual([other.deletes, other.there], [0, true], other.said)
    // Planted: the delete tried once. The check above would see it.
    const once = run(machine.RELEASE_CLAIM.map(line => line.replace('$try -lt 3', '$try -lt 1')), { letsGo: true })
    assert.deepEqual([once.deletes, once.there], [1, true], once.said)
  })

  test('N5: eight other config folders named: the launcher is told those, adds its own, and runs', async () => {
    const dirs = lab()
    const eight = Array.from({ length: 8 }, (_, i) => { const dir = join(dirs.root, `config-${i}`); mkdirSync(dir); return dir })
    const runner = startRunner(dirs, ['-Idle'])
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const slot = runner.id()
      const id = randomUUID()
      transcript(dirs, id)
      claim(dirs, id, `slot:${slot}`)
      record(dirs, slot, { v: 1, resume: id, folder: dirs.folder, at: Date.now(), configDirs: eight })
      await until(() => runsOf(dirs).length === 1, `the run\n${runner.out()}`)
    } finally {
      runner.stop()
    }
  })
  test('which launcher: a record names it by its hash; that copy runs, and the hand copy beside it never does', async () => {
    const dirs = lab()
    const runner = startRunner(dirs, ['-Idle'])
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const slot = runner.id()
      const fresh = randomUUID()
      claim(dirs, fresh, `slot:${slot}`)
      record(dirs, slot, { v: 1, start: fresh, name: 'lane-x', folder: dirs.folder, at: Date.now() })
      await until(() => runsOf(dirs).length === 1, `the run\n${runner.out()}`)
      assert.deepEqual(runsOf(dirs)[0].args, ['--session-id', fresh, '--name', 'lane-x'])
      assert.ok(!handCopyRan(dirs), 'the hand copy is not run')
      // Another launcher, named by another record: that one runs, with no new runner and no restart of this pane.
      await until(() => beaconOf(dirs, slot).state === 'idle', 'idle again')
      const newer = otherLauncher(dirs, 1000, 'newer-ran')
      const next = randomUUID()
      claim(dirs, next, `slot:${slot}`)
      record(dirs, slot, { v: 1, start: next, name: 'lane-x', folder: dirs.folder, at: Date.now(), launcher: newer.sha })
      await until(newer.ran, `the other launcher\n${runner.out()}`)
      assert.equal(runsOf(dirs).length, 1, 'that launcher starts no claude, so no second run')
      assert.ok(!handCopyRan(dirs))
    } finally {
      runner.stop()
    }
  })

  test('planted, a missing field: a record with no launcher, or one not of a hash\'s shape, starts nothing and says what to do; so does a tab with no -Launcher', async () => {
    const dirs = lab()
    const runner = startRunner(dirs, ['-Idle'])
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const slot = runner.id()
      const old = randomUUID()
      transcript(dirs, old)
      claim(dirs, old, `slot:${slot}`)
      record(dirs, slot, { v: 1, resume: old, folder: dirs.folder, at: Date.now() }, { bare: true })
      const said = /it names no launcher by its SHA-256, so a plugin older than this slot runner wrote it: update the plugins, then launch it again/g
      await until(() => (runner.out().match(said) ?? []).length === 1, `the refusal\n${runner.out()}`)
      await until(() => /Once it is safe, resume it yourself: & '.+claude-launch\.ps1' -Resume /.test(runner.out()), `the line\n${runner.out()}`)
      for (const launcher of ['not-a-hash', machine.LAUNCH_SCRIPT_SHA256.toUpperCase(), 12]) {
        record(dirs, slot, { v: 1, resume: old, folder: dirs.folder, at: Date.now(), launcher })
        await until(() => !existsSync(machine.slotRecordPath(dirs.state, slot)), 'read')
      }
      await until(() => (runner.out().match(said) ?? []).length === 4, `each refused\n${runner.out()}`)
      assert.equal(runsOf(dirs).length, 0)
      assert.ok(!handCopyRan(dirs))
    } finally {
      runner.stop()
    }
    const fresh = randomUUID()
    claim(dirs, fresh, `launch:${fresh}`)
    const opened = startRunner(dirs, ['-Start', fresh, '-Name', 'lane-x', '-Claim', `launch:${fresh}`])
    try {
      await until(() => /it names no launcher by its SHA-256 \(-Launcher\), so a plugin older than this slot runner opened it: update the plugins, then launch it again/.test(opened.out()), `the refusal\n${opened.out()}`)
      assert.equal(runsOf(dirs).length, 0)
      assert.ok(!handCopyRan(dirs))
    } finally {
      opened.stop()
    }
    // F1: no -Claim of a launch's shape, the same.
    const named = startRunner(dirs, ['-Start', fresh, '-Name', 'lane-x', ...PIN])
    try {
      await until(() => /it names no claim of its own \(-Claim\), so a plugin older than this slot runner opened it/.test(named.out()), `the refusal\n${named.out()}`)
      assert.equal(runsOf(dirs).length, 0)
    } finally {
      named.stop()
    }
  })

  test('planted, a changed file: the copy at that name with another hash, or none there, starts nothing, says what to do, and the pane goes on; the hand copy is not the way out; a launch\'s copy put back runs', async () => {
    const dirs = lab()
    const runner = startRunner(dirs, ['-Idle'])
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const slot = runner.id()
      const path = machine.launchScriptPath(dirs.state)
      const old = randomUUID()
      transcript(dirs, old)
      claim(dirs, old, `slot:${slot}`)
      writeFileSync(path, `${machine.LAUNCH_SCRIPT_TEXT}# edited\n`)
      record(dirs, slot, { v: 1, resume: old, folder: dirs.folder, at: Date.now() })
      const said = /Nothing started: .+claude-launch-[0-9a-f]{8}\.ps1 does not have the SHA-256 [0-9a-f]{64}\. It is missing, or it changed after a launch put it there\. Launch it again: a launch puts it back\./g
      await until(() => (runner.out().match(said) ?? []).length === 1, `the refusal\n${runner.out()}`)
      await until(() => /Once it is safe, resume it yourself: & '.+claude-launch\.ps1' -Resume [0-9a-f-]{36} -Dir '.+'/.test(runner.out()), `the line\n${runner.out()}`)
      assert.ok(!existsSync(machine.claimPath(dirs.state, old)), 'a refusal gives the claim back')
      rmSync(path)
      claim(dirs, old, `slot:${slot}`)
      record(dirs, slot, { v: 1, resume: old, folder: dirs.folder, at: Date.now() })
      await until(() => (runner.out().match(said) ?? []).length === 2, `missing\n${runner.out()}`)
      assert.equal(runsOf(dirs).length, 0)
      assert.ok(!handCopyRan(dirs))
      assert.equal(beaconOf(dirs, slot).state, 'idle', 'nothing ran: never said running')
      writeFileSync(path, machine.LAUNCH_SCRIPT_TEXT)
      claim(dirs, old, `slot:${slot}`)
      record(dirs, slot, { v: 1, resume: old, folder: dirs.folder, at: Date.now() })
      await until(() => runsOf(dirs).length === 1, `put back\n${runner.out()}`)
      assert.deepEqual(runsOf(dirs)[0].args, ['--resume', old])
    } finally {
      runner.stop()
    }
  })

  test('planted, the hand copy: a runner edited to run it is caught by what the tests above read; this runner, with only a hand copy there, starts nothing', async () => {
    const dirs = lab()
    const faulty = readFileSync(RUNNER, 'utf8').replace("$launcherPath = Join-Path $state ('claude-launch-' + $sha.Substring(0, 8) + '.ps1')", '$launcherPath = $handCopy').replace('if ($actual -cne $sha) {', 'if ($false) {')
    assert.notEqual(faulty, readFileSync(RUNNER, 'utf8'))
    const edited = { ...dirs, script: join(dirs.root, 'edited', 'claude-slot.ps1') }
    mkdirSync(join(dirs.root, 'edited'))
    writeFileSync(edited.script, faulty)
    const fresh = randomUUID()
    claim(dirs, fresh, `launch:${fresh}`)
    const bad = startRunner(edited, ['-Start', fresh, '-Name', 'lane-x', ...tab(`launch:${fresh}`)])
    try {
      await until(() => handCopyRan(dirs), `the marker a run of the hand copy leaves\n${bad.out()}`)
    } finally {
      bad.stop()
    }
    rmSync(join(dirs.state, 'hand-copy-ran'))
    rmSync(machine.launchScriptPath(dirs.state))
    const again = randomUUID()
    claim(dirs, again, `launch:${again}`)
    const good = startRunner(dirs, ['-Start', again, '-Name', 'lane-x', ...tab(`launch:${again}`)])
    try {
      await until(() => /Nothing started: .+ does not have the SHA-256/.test(good.out()), `the refusal\n${good.out()}`)
      assert.ok(!handCopyRan(dirs))
      assert.equal(runsOf(dirs).length, 0)
    } finally {
      good.stop()
    }
  })

  test('no record, as at Enter: the highest version among the copies whose hash their name gives; an edited one passed over; only a hand copy there starts nothing, and says what to do', async () => {
    // Only a hand copy.
    const none = lab()
    rmSync(machine.launchScriptPath(none.state))
    const alone = startRunner(none, [])
    try {
      await until(() => /Nothing started: no claude-launch-<hash>\.ps1 in .+ has the SHA-256 its name gives, and only such a copy starts claude here\. A launch \(a switch, a restart\) puts one there, and the copy for you to run by hand, .+claude-launch\.ps1, beside it\./.test(alone.out()), `the words\n${alone.out()}`)
      assert.equal(runsOf(none).length, 0)
      assert.ok(!handCopyRan(none))
    } finally {
      alone.stop()
    }
    // An older copy and this release's: this release's runs, plain.
    const both = lab()
    const older = otherLauncher(both, 1, 'older-ran')
    const plain = startRunner(both, [])
    try {
      await until(() => runsOf(both).length === 1, `the run\n${plain.out()}`)
      assert.deepEqual(runsOf(both)[0].args, [])
      assert.ok(!older.ran())
      assert.ok(!handCopyRan(both))
    } finally {
      plain.stop()
    }
    // The highest version, edited after it was put there: passed over, and the next one runs.
    const edited = lab()
    const newest = otherLauncher(edited, 1000, 'newest-ran')
    writeFileSync(newest.path, `${readFileSync(newest.path, 'utf8')}# edited\n`)
    const passed = startRunner(edited, [])
    try {
      await until(() => runsOf(edited).length === 1, `the run\n${passed.out()}`)
      assert.ok(!newest.ran())
    } finally {
      passed.stop()
    }
    // The highest version, whole: it runs.
    const whole = lab()
    const highest = otherLauncher(whole, 1000, 'highest-ran')
    const top = startRunner(whole, [])
    try {
      await until(highest.ran, `the marker\n${top.out()}`)
      assert.equal(runsOf(whole).length, 0)
    } finally {
      top.stop()
    }
  })
})

describe('the cap and the refusals: a runner whose session count reads a process table of the test\'s own', { skip: !isWindows && 'Windows only', concurrency: 3 }, () => {
  /** A claude.exe's row, or another program's, as the count reads one. No parent of these ids runs. */
  const row = (pid, args, { ppid = 970_000, name = 'claude.exe', created = 200 } = {}) => `[pscustomobject]@{ ProcessId = ${pid}; ParentProcessId = ${ppid}; Name = '${name}'; CreationDate = [long]${created}; CommandLine = '"C:\\x\\${name}" ${args}' }`
  const SEARCH = row(980_001, '--ant-search-server')
  /** Session 900001's shell, and the `claude -p` that shell started. */
  const ONE_SHOT = [row(960_001, '-c x', { ppid: 900_001, name: 'bash.exe' }), row(960_002, '-p --model haiku', { ppid: 960_001, created: 300 })]
  const freedFile = dirs => join(dirs.root, 'freed')
  /** The shipped runner, its count reading `sessions` sessions (one fewer once freedFile is there) and `more` rows, at a cap of 15; `edits` change its text. */
  function counting(dirs, { sessions, more = [], waitMs = 60_000, edits = [] }) {
    placement(dirs, { minFreeGb: 1, maxSessions: 15 })
    let text = readFileSync(RUNNER, 'utf8')
    const swap = (from, to) => {
      assert.equal(text.split(from).length, 2, `once in the runner: ${from}`)
      text = text.split(from).join(to)
    }
    const running = `@(1..$(if (Test-Path -LiteralPath '${freedFile(dirs)}') { ${sessions - 1} } else { ${sessions} }) | ForEach-Object { [pscustomobject]@{ ProcessId = 900000 + $_; ParentProcessId = 970000; Name = 'claude.exe'; CreationDate = [long]100; CommandLine = '"C:\\x\\claude.exe" --resume' } })`
    for (const [from, to] of edits) swap(from, to)
    swap('(Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate, CommandLine)', `(${running} + @(${more.join('; ')}))`)
    // These ids are no process's, so each would read as one that has exited.
    swap(' -or (Get-Cli $p) -or (Test-Exited $p)) { continue }', ' -or (Get-Cli $p)) { continue }')
    swap('$CapWaitMs = 60000', `$CapWaitMs = ${waitMs}`)
    const script = join(dirs.root, 'edited', 'claude-slot.ps1')
    mkdirSync(join(dirs.root, 'edited'), { recursive: true })
    writeFileSync(script, text)
    return startRunner({ ...dirs, script }, ['-Idle'])
  }
  /** A valid resume record for `runner`'s pane, its claim and transcript with it. */
  async function ask(dirs, runner, id = randomUUID(), at = Date.now()) {
    await until(() => runner.id() !== undefined, 'the beacon')
    transcript(dirs, id)
    claim(dirs, id, `slot:${runner.id()}`)
    record(dirs, runner.id(), { v: 1, resume: id, folder: dirs.folder, at })
    return id
  }
  const refusals = dirs => (existsSync(join(dirs.state, 'refused')) ? readdirSync(join(dirs.state, 'refused')) : [])
  const latest = (dirs, id) => machine.readRefused(readFileSync(machine.refusedPath(dirs.state, id), 'utf8'))
  /** The own files a reader finds for `id` at `now`: a wait's, whose time is to come, only at a later one. */
  const unread = (dirs, id, now = Date.now()) => machine.unreadRefused(refusals(dirs), id, '', now)
  const refusedTimes = (runner, n) => until(() => (runner.out().match(/was not used: /g) ?? []).length === n, () => `refusal ${n}\n${runner.out()}`)

  for (const [name, more, edit] of [
    ['a search helper its session left behind', [SEARCH], ["  if ($rest -match '^--ant-search-server\\s*$') { return $true }\n", '']],
    ["a session's own claude -p, through its shell", ONE_SHOT, ['      if (Get-OneShot $p $all) { continue }\n', '']],
  ]) {
    test(`a cap of 15, 14 sessions and ${name}: a valid resume record runs; a runner that counts it refuses`, async () => {
      const counted = lab()
      const before = counting(counted, { sessions: 14, more, waitMs: 1000, edits: [edit] })
      try {
        await ask(counted, before)
        await until(() => /was not used: 15 Claude Codes are running, at this slot's cap of 15/.test(before.out()), () => `the refusal\n${before.out()}`)
        assert.equal(runsOf(counted).length, 0)
      } finally {
        before.stop()
      }
      const dirs = lab()
      const runner = counting(dirs, { sessions: 14, more, waitMs: 1000 })
      try {
        const id = await ask(dirs, runner)
        await until(() => runsOf(dirs).length === 1, () => `the run\n${runner.out()}`)
        assert.deepEqual(runsOf(dirs)[0].args, ['--resume', id])
        assert.doesNotMatch(runner.out(), /Looking again/)
      } finally {
        runner.stop()
      }
    })
  }

  for (const [name, more] of [
    ['a claude -p with no claude.exe above it', [row(960_002, '-p --model haiku')]],
    // Through its shell: one started directly by a claude.exe is left out whatever its command line says.
    ["a session another one's shell started, its first prompt holding a quoted -p", [ONE_SHOT[0], row(960_002, '--resume "a -p b"', { ppid: 960_001, created: 300 })]],
  ]) {
    test(`${name} counts: at the cap`, async () => {
      const dirs = lab()
      const runner = counting(dirs, { sessions: 14, more, waitMs: 1000 })
      try {
        await ask(dirs, runner)
        await refusedTimes(runner, 1)
        assert.match(runner.out(), /was not used: 15 Claude Codes are running, at this slot's cap of 15/)
        assert.equal(runsOf(dirs).length, 0)
      } finally {
        runner.stop()
      }
    })
  }

  test("a wait's record that can't be deleted: the resume is refused though there is room, never run with a refusal kept", async () => {
    const dirs = lab()
    const runner = counting(dirs, { sessions: 15, edits: [['try { [IO.File]::Delete($file); break }', "try { throw 'held' }"]] })
    try {
      const id = await ask(dirs, runner)
      await until(() => /Looking again/.test(runner.out()), () => `the wait\n${runner.out()}`)
      writeFileSync(freedFile(dirs), '')
      await refusedTimes(runner, 1)
      assert.match(latest(dirs, id).why, /the record its wait at the cap kept could not be deleted/)
      assert.equal(runsOf(dirs).length, 0)
    } finally {
      runner.stop()
    }
  })

  test('a runner killed while a resume waits at the cap: the refusal it kept is no refusal until its time, then says so; only in a file of its own', async () => {
    const dirs = lab()
    const runner = counting(dirs, { sessions: 15 })
    const asked = Date.now()
    let id
    try {
      id = await ask(dirs, runner)
      await until(() => refusals(dirs).some(name => name.endsWith('.json')), () => `the record of the wait\n${runner.out()}`)
      await until(() => /Looking again/.test(runner.out()), () => `the wait\n${runner.out()}`)
    } finally {
      const ended = new Promise(resolve => runner.child.once('exit', resolve))
      runner.stop()
      await ended
    }
    assert.equal(runsOf(dirs).length, 0)
    assert.deepEqual(unread(dirs, id), [], 'the resume could still have gone ahead')
    const [kept, ...rest] = unread(dirs, id, Date.now() + 90_000)
    assert.deepEqual(rest, [])
    const said = machine.readRefused(readFileSync(join(dirs.state, 'refused', kept), 'utf8'))
    assert.equal(said.id, id)
    assert.equal(said.kind, 'resume')
    assert.match(said.by, /^slot:\d+-\d+$/)
    assert.equal(said.folder, dirs.folder)
    assert.match(said.why, /This pane closed while the conversation waited here for room under the cap/)
    assert.ok(said.at >= asked + 90_000, 'due once the wait and the looks after it are over')
    assert.ok(!existsSync(machine.refusedPath(dirs.state, id)), 'never the latest, which every reader takes for a refusal')
  })

  test('at the cap, a resume waits, its pane saying running; a session that closes meanwhile makes room, and it resumes', async () => {
    const dirs = lab()
    const runner = counting(dirs, { sessions: 15 })
    try {
      const id = await ask(dirs, runner)
      await until(() => /Looking again for up to 60 seconds/.test(runner.out()), () => `the wait\n${runner.out()}`)
      assert.equal(beaconOf(dirs, runner.id()).state, 'running')
      assert.equal(runsOf(dirs).length, 0)
      writeFileSync(freedFile(dirs), '')
      await until(() => runsOf(dirs).length === 1, () => `the run\n${runner.out()}`)
      assert.deepEqual(runsOf(dirs)[0].args, ['--resume', id])
      assert.deepEqual(refusals(dirs), [])
      await until(() => beaconOf(dirs, runner.id()).state === 'idle', 'idle again')
    } finally {
      runner.stop()
    }
  })

  test('a start at the cap is refused at once, with no wait', async () => {
    const dirs = lab()
    const runner = counting(dirs, { sessions: 15 })
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const id = randomUUID()
      claim(dirs, id, `slot:${runner.id()}`)
      record(dirs, runner.id(), { v: 1, start: id, name: 'lane-x', folder: dirs.folder, at: Date.now() })
      await refusedTimes(runner, 1)
      assert.doesNotMatch(runner.out(), /Looking again/)
    } finally {
      runner.stop()
    }
  })

  test("the wait never outlives the claim, nor the record's 120 seconds", async () => {
    const dirs = lab()
    const runner = counting(dirs, { sessions: 15 })
    try {
      const id = await ask(dirs, runner)
      await until(() => /Looking again/.test(runner.out()), () => `the wait\n${runner.out()}`)
      rmSync(machine.claimPath(dirs.state, id))
      await refusedTimes(runner, 1)
      assert.match(latest(dirs, id).why, /no longer names this pane: the move was taken back/)
      assert.equal(unread(dirs, id, Number.MAX_SAFE_INTEGER).length, 1, "the wait's own record is taken back: one refusal, not two")
      const old = await ask(dirs, runner, randomUUID(), Date.now() - 112_000)
      await refusedTimes(runner, 2)
      assert.match(latest(dirs, old).why, /it is more than 120 seconds old/)
      assert.equal(runsOf(dirs).length, 0)
    } finally {
      runner.stop()
    }
  })

  test('each refusal of a conversation keeps a file of its own beside the latest; one a reader marked is deleted at the next, never an unread one; at 20 unread no more are added; the pane is idle again', async () => {
    const dirs = lab()
    const runner = counting(dirs, { sessions: 15, waitMs: 500 })
    try {
      const id = await ask(dirs, runner)
      await refusedTimes(runner, 1)
      await until(() => beaconOf(dirs, runner.id()).state === 'idle', 'idle again')
      const [first] = unread(dirs, id)
      const said = machine.readRefused(readFileSync(join(dirs.state, 'refused', first), 'utf8'))
      assert.equal(said.id, id)
      assert.equal(said.by, `slot:${runner.id()}`)
      assert.match(said.why, /was not used: 15 Claude Codes are running/)
      assert.deepEqual(latest(dirs, id), said)
      await ask(dirs, runner, id)
      await refusedTimes(runner, 2)
      const two = unread(dirs, id)
      assert.equal(two.length, 2)
      assert.equal(two[0], first, 'the first is still there')
      writeFileSync(machine.refusedSeenPath(dirs.state, id), machine.refusedSeenText([first]))
      await ask(dirs, runner, id)
      await refusedTimes(runner, 3)
      const after = unread(dirs, id)
      assert.equal(after.length, 2)
      assert.ok(!after.includes(first) && after.includes(two[1]), 'the one read is gone, the unread one is not')
      assert.deepEqual(latest(dirs, id), machine.readRefused(readFileSync(join(dirs.state, 'refused', after[1]), 'utf8')))
      assert.ok(!refusals(dirs).some(name => name.endsWith('.tmp')))
      const full = randomUUID()
      for (let i = 0; i < machine.REFUSED_UNREAD_MAX; i += 1) writeFileSync(machine.refusedOwnPath(dirs.state, `${full}.${1000 + i}-0000000a`), 'unread')
      await ask(dirs, runner, full)
      await refusedTimes(runner, 4)
      assert.equal(unread(dirs, full, Number.MAX_SAFE_INTEGER).length, machine.REFUSED_UNREAD_MAX)
      assert.match(latest(dirs, full).why, /15 Claude Codes are running/)
    } finally {
      runner.stop()
    }
  })

  test('the launcher ending early with any code but 0 leaves a refusal record, for a tab and for a record; a normal end leaves none, nor does a session a waiting record ended', async () => {
    const dirs = lab()
    const failing = launcherDoing(dirs, 1001, 'exit 9')
    const normal = launcherDoing(dirs, 1002, 'exit 0')
    const id = randomUUID()
    const by = `launch:${randomUUID()}`
    claim(dirs, id, by)
    const opened = startRunner(dirs, ['-Start', id, '-Name', 'lane-x', '-Claim', by, '-Launcher', failing])
    try {
      await until(() => existsSync(machine.refusedPath(dirs.state, id)), () => `the tab's record\n${opened.out()}`)
      assert.match(latest(dirs, id).why, /claude-launch\.ps1 ended within a minute with exit code 9, so the conversation may not be running/)
      assert.equal(latest(dirs, id).by, by)
      assert.equal(latest(dirs, id).kind, 'start')
    } finally {
      opened.stop()
    }
    const runner = startRunner(dirs, ['-Idle'])
    const prompts = () => (runner.out().match(/Enter starts a new session here/g) ?? []).length
    try {
      await until(() => runner.id() !== undefined && prompts() >= 1, 'the beacon')
      const slot = runner.id()
      const run = async launcher => {
        const next = randomUUID()
        const before = prompts()
        transcript(dirs, next)
        claim(dirs, next, `slot:${slot}`)
        record(dirs, slot, { v: 1, resume: next, folder: dirs.folder, at: Date.now(), launcher })
        await until(() => prompts() > before, () => `it goes on\n${runner.out()}`)
        return next
      }
      assert.match(latest(dirs, await run(failing)).why, /exit code 9/)
      assert.ok(!existsSync(machine.refusedPath(dirs.state, await run(normal))), 'a normal end')
      // The session left a record for this pane and ended, whatever its code: a restart, not a refusal.
      const restarting = launcherDoing(dirs, 1003, `[IO.File]::WriteAllText('${machine.slotRecordPath(dirs.state, slot)}', '{"v":1,"cancelled":true}')\nexit 9`)
      assert.ok(!existsSync(machine.refusedPath(dirs.state, await run(restarting))), 'a record waiting')
      assert.match(runner.out(), /The launch that left this record was withdrawn/)
    } finally {
      runner.stop()
    }
  })
})

describe("the probe's slots mode, and the launch's own run, against a running runner", { skip: !isWindows && 'Windows only', concurrency: 2 }, () => {
  for (const [name, change, live] of [
    ['its beacon as it runs', beacon => beacon, true],
    ['left with Ctrl+C', beacon => ({ ...beacon, state: 'left' }), false],
    ['still running an older copy', beacon => ({ ...beacon, sha256: 'e'.repeat(64) }), false],
    ['a beacon with no hash, as a runner of version 1 has none at all', ({ sha256, ...beacon }) => (void sha256, beacon), false],
  ]) {
    test(`F4: this pane's slot, ${name}: ${live ? 'verified' : 'not, so a window, saying why'}`, async () => {
      const dirs = lab()
      const child = mkdtempSync(join(work, 'child-'))
      const files = { self: join(child, 'self.json'), stdin: join(child, 'stdin.ps1'), out: join(child, 'out.txt'), err: join(child, 'err.txt') }
      const text = JSON.stringify(change({ v: 1, state: 'running', since: 1, configDir: dirs.config, sha256: machine.SLOT_SCRIPT_SHA256 }))
      const script = machine.probeScript({ ids: [randomUUID()], configDirs: [dirs.config], stateDir: dirs.state }).replace('$slot = $null', `foreach ($b in @(Get-ChildItem -LiteralPath '${join(dirs.state, 'slots')}' -Filter '*.state.json')) { [IO.File]::WriteAllText($b.FullName, '${text}') }; $slot = $null`)
      writeFileSync(files.stdin, script)
      const call = machine.powershellCall(WINDOWS_POWERSHELL, '')
      const runner = startRunner(dirs, [], { env: { STUB_SELF: files.self, STUB_CHILD_EXE: call.argv[0], STUB_CHILD_ARGS: call.argv.slice(1).join(' '), STUB_CHILD_STDIN: files.stdin, STUB_CHILD_OUT: files.out, STUB_CHILD_ERR: files.err } })
      try {
        await until(() => existsSync(files.out) && readFileSync(files.out, 'utf8').includes('"procs"'), `the probe\n${runner.out()}`)
        const probe = machine.parseProbe(readFileSync(files.out, 'utf8'))
        assert.ok(!('error' in probe), JSON.stringify(probe))
        assert.equal(probe.slot?.sha256, machine.SLOT_SCRIPT_SHA256)
        assert.equal(machine.slotVerified(probe.slot), live)
        const pick = machine.pickLaunchTransport(probe, null, { replacing: true, configCount: 1, needsLeft: false })
        assert.deepEqual(pick.where, live ? { slot: probe.slot.id } : { window: true })
        if (!live) assert.equal(pick.fallback, machine.SLOT_NOT_LIVE)
      } finally {
        runner.stop()
      }
    })
  }

  for (const [name, stateOf, changed] of [
    ['with the state folder: its slot, so a restart stays in its pane', dirs => dirs.state, script => script],
    ['with none: no slot, and why', () => null, script => script],
    // Half of it at the first read; its own again in place of the pause before the second.
    [
      'with the state folder, its beacon half-written at the first read: its slot, by the second',
      dirs => dirs.state,
      (script, dirs) =>
        script
          .replace('$slot = $null', () => `$torn = (Get-ChildItem -LiteralPath '${join(dirs.state, 'slots')}' -Filter '*.state.json').FullName; $whole = [IO.File]::ReadAllText($torn); [IO.File]::WriteAllText($torn, '{"v":1,'); $slot = $null`)
          .replace('if ($slotTry -eq 2) { Start-Sleep -Milliseconds 250 }', () => 'if ($slotTry -eq 2) { [IO.File]::WriteAllText($torn, $whole) }'),
    ],
    // Its own beacon there, and unreadable: half of one.
    ['with a beacon that is no JSON: no slot, and why', dirs => dirs.state, (script, dirs) => script.replace('$slot = $null', `foreach ($b in @(Get-ChildItem -LiteralPath '${join(dirs.state, 'slots')}' -Filter '*.state.json')) { [IO.File]::WriteAllText($b.FullName, '{"v":1,') }; $slot = $null`)],
  ]) {
    test(`the look a restart sends (runProbe), under a running slot runner and the beacon it wrote itself, ${name}`, async () => {
      const dirs = lab()
      const child = mkdtempSync(join(work, 'child-'))
      const files = { self: join(child, 'self.json'), stdin: join(child, 'stdin.ps1'), out: join(child, 'out.txt'), err: join(child, 'err.txt') }
      // What runProbe itself runs, taken from it: never a script built here.
      const calls = []
      const $ = { process: { run: async (argv, init) => (calls.push({ argv, stdin: init.stdin }), { exitCode: 1, stdout: '', stderr: 'taken, not run' }) } }
      await machine.runProbe($, { powershell: WINDOWS_POWERSHELL, id: randomUUID(), state: stateOf(dirs) })
      assert.equal(calls.length, 1)
      const [{ argv, stdin }] = calls
      writeFileSync(files.stdin, changed(stdin, dirs))
      const runner = startRunner(dirs, [], { env: { STUB_SELF: files.self, STUB_CHILD_EXE: argv[0], STUB_CHILD_ARGS: argv.slice(1).join(' '), STUB_CHILD_STDIN: files.stdin, STUB_CHILD_OUT: files.out, STUB_CHILD_ERR: files.err } })
      try {
        await until(() => existsSync(files.out) && readFileSync(files.out, 'utf8').includes('"procs"'), `the probe\n${runner.out()}`)
        const probe = machine.parseProbe(readFileSync(files.out, 'utf8'))
        assert.ok(!('error' in probe), JSON.stringify(probe))
        assert.equal(probe.slot?.sha256, machine.SLOT_SCRIPT_SHA256)
        const pick = machine.pickLaunchTransport(probe, null, { replacing: true, configCount: 1, needsLeft: false })
        if (name.startsWith('with the state folder')) {
          assert.ok(machine.slotVerified(probe.slot), JSON.stringify(probe.slot))
          assert.equal(machine.slotPassed(probe), undefined)
          assert.deepEqual(pick.where, { slot: probe.slot.id })
        } else {
          assert.ok(!machine.slotVerified(probe.slot), JSON.stringify(probe.slot))
          assert.deepEqual(pick.where, { window: true })
          assert.match(machine.slotPassed(probe), stateOf(dirs) === null ? /is unknown: the look was given no state folder$/ : /is unknown: its state file could not be read: ./)
        }
      } finally {
        runner.stop()
      }
    })
  }

  // The whole of a restart's move into its own pane: the look runProbe sends, then the 'auto' launch, both under the
  // stub claude the runner started, and each script as shipped, but for noWindow's guard on the window it must not take.
  test("a restart's 'auto' launch, its own run, under a running slot runner, with a placement that prefers a plain window at a rect: this pane's slot, its claim, and the conversation resumed there once, only after the session has gone", async () => {
    const dirs = lab()
    const id = randomUUID()
    transcript(dirs, id)
    writeFileSync(machine.placementPath(dirs.state), JSON.stringify({ v: 1, layout: [], restart: { prefer: ['window'], window: { rect: [-1600, 120, 1200, 800] } }, limits: { minFreeGb: 1, maxSessions: 40 } }))
    const { placement: placed, errors } = machine.readPlacement(readFileSync(machine.placementPath(dirs.state), 'utf8'))
    assert.equal(errors, undefined)
    const child = mkdtempSync(join(work, 'child-'))
    const at = name => join(child, name)
    const calls = []
    const $ = { process: { run: async (argv, init) => (calls.push({ argv, stdin: init.stdin }), { exitCode: 1, stdout: '', stderr: 'taken, not run' }) } }
    await machine.runProbe($, { powershell: WINDOWS_POWERSHELL, id: randomUUID(), state: dirs.state })
    const [{ argv, stdin }] = calls
    // The stub's one child runs each script handed to it, in turn, as Claude Code would: Windows PowerShell with the
    // same arguments, the script on standard input. The stub then ends once told to. The resumed run finds `began`, and does nothing.
    const driver = [
      "$ErrorActionPreference = 'Stop'",
      `if ([IO.File]::Exists('${at('began')}')) { exit 0 }`,
      `[IO.File]::WriteAllText('${at('began')}', '')`,
      `function Wait-File($path) { for ($i = 0; $i -lt 1200 -and -not [IO.File]::Exists($path) -and -not [IO.File]::Exists('${at('go')}'); $i++) { Start-Sleep -Milliseconds 50 } }`,
      `foreach ($run in '${at('look')}', '${at('launch')}') {`,
      "  Wait-File ($run + '.ps1')",
      "  if (-not [IO.File]::Exists($run + '.ps1')) { exit 0 }",
      `  Start-Process -FilePath '${argv[0]}' -ArgumentList '${argv.slice(1).join(' ')}' -NoNewWindow -Wait -RedirectStandardInput ($run + '.ps1') -RedirectStandardOutput ($run + '.tmp') -RedirectStandardError ($run + '.err')`,
      "  [IO.File]::Move(($run + '.tmp'), ($run + '.out'))",
      '}',
      `Wait-File '${at('go')}'`,
    ].join('\r\n')
    writeFileSync(at('driver.ps1'), driver)
    /** Hands the stub's child one script, whole, by a move; its answer. */
    const ran = async (name, script, runner) => {
      writeFileSync(at(`${name}.new`), script)
      renameSync(at(`${name}.new`), at(`${name}.ps1`))
      await until(() => existsSync(at(`${name}.out`)), () => `the ${name}\n${runner.out()}\n${existsSync(at('driver.err')) ? readFileSync(at('driver.err'), 'utf8') : ''}`, 60_000)
      return { stdout: readFileSync(at(`${name}.out`), 'utf8'), stderr: readFileSync(at(`${name}.err`), 'utf8') }
    }
    const runner = startRunner(dirs, [], { env: { STUB_SELF: at('self.json'), STUB_CHILD_EXE: argv[0], STUB_CHILD_ARGS: argv.slice(1).join(' '), STUB_CHILD_STDIN: at('driver.ps1'), STUB_CHILD_OUT: at('driver.out'), STUB_CHILD_ERR: at('driver.err') } })
    try {
      await until(() => existsSync(at('self.json')), () => `the session\n${runner.out()}`)
      const self = JSON.parse(readFileSync(at('self.json'), 'utf8'))
      // The resumed run writes its own there.
      rmSync(at('self.json'))
      const looked = await ran('look', stdin, runner)
      const probe = machine.parseProbe(looked.stdout)
      assert.ok(!('error' in probe), JSON.stringify(probe) + looked.stderr)
      assert.ok(machine.slotVerified(probe.slot), JSON.stringify(probe.slot))
      const slot = runner.id()
      assert.equal(probe.slot.id, slot)
      assert.deepEqual(machine.pickLaunchTransport(probe, placed, { replacing: true, using: 'restart', configCount: 1, needsLeft: false, folder: dirs.folder }), { where: { slot } }, 'the slot before the window the placement prefers')

      const now = Date.now()
      const input = { powershell: WINDOWS_POWERSHELL, kind: 'resume', id, folder: dirs.folder, claim: `launch:${randomUUID()}`, configDirs: [dirs.config], stateDir: dirs.state, where: 'auto', waitForExit: { pid: self.pid, created: self.created }, now, tool: 'self-restart', deadline: now + 60_000 }
      const launched = await ran('launch', noWindow(machine.launchScriptText(input)), runner)
      const answer = machine.parseLaunch(launched.stdout)
      assert.deepEqual(answer.launched, { transport: 'slot', label: slot }, launched.stdout + launched.stderr)
      assert.ok(launched.stdout.split(/\r?\n/).includes(`launched slot ${slot}`), launched.stdout)
      assert.equal(answer.fallback, undefined)
      assert.equal(answer.claim, `slot:${slot}`)
      assert.equal(JSON.parse(readFileSync(machine.claimPath(dirs.state, id), 'utf8')).by, `slot:${slot}`)
      assert.ok(!existsSync(join(dirs.state, 'windows')), 'no window script')
      // The session still runs: its record waits, and nothing is resumed.
      assert.equal(JSON.parse(readFileSync(machine.slotRecordPath(dirs.state, slot), 'utf8')).resume, id)
      assert.equal(runsOf(dirs).length, 0)

      writeFileSync(at('go'), '')
      await until(() => runsOf(dirs).length === 2, () => `the resume\n${runner.out()}`, 60_000)
      await until(() => beaconOf(dirs, slot).state === 'idle', () => `idle again\n${runner.out()}`)
      await new Promise(resolve => setTimeout(resolve, 1500))
      const runs = runsOf(dirs)
      assert.deepEqual(runs.map(run => run.args), [[], ['--resume', id]], runner.out())
      assert.equal(runs[1].cwd, dirs.folder)
      assert.equal(runs[1].parent.pid, runner.child.pid, 'in the same pane')
      assert.ok(!existsSync(machine.slotRecordPath(dirs.state, slot)), 'the record is used once')
    } finally {
      // So that the stub ends too, whatever failed.
      writeFileSync(at('go'), '')
      runner.stop()
    }
  })

  // The tab runs the runner in the PowerShell the rule chooses here (TAB_SHELL), by -File: skipped, saying why, where this
  // machine's own Group Policy for that PowerShell would stop that file. Its launch reads Group Policy from the test's own
  // empty hives, never this machine's.
  test('F6: a tab, its own run: the line wt is handed, split as Windows splits it, starts the real runner in the PowerShell the rule chose, which runs claude there; the folder and the state path hold spaces', { skip: policySkip(TAB_SHELL) }, async () => {
    const dirs = lab({ local: 'local app' })
    const fresh = randomUUID()
    const by = `launch:${randomUUID()}`
    const lineFile = join(dirs.root, 'wt-line.txt')
    const input = { powershell: WINDOWS_POWERSHELL, kind: 'start', id: fresh, name: 'lane-x', folder: dirs.folder, claim: by, configDirs: [dirs.config], stateDir: dirs.state, where: { tab: { window: 'claude-4', title: 'lane-x', pos: [960, 540], size: [160, 42] } }, checks: { floor: true, input: true, fresh: true }, maxSessions: 40, heavySlotRoot: null, tool: 'coordinator' }
    const ran = await underStub({ stub, work, env: envOf(dirs), script: () => noWindow(fakeWt(steady(withPolicy(machine.launchScriptText(input))), lineFile)) })
    const answer = machine.parseLaunch(ran.stdout)
    assert.deepEqual(answer.launched, { transport: 'tab', label: 'claude-4' }, ran.stdout + ran.stderr)
    assert.equal(answer.claim, by)
    const argv = argvOf(dirs, readFileSync(lineFile, 'utf8'))
    assert.deepEqual(argv.slice(0, 2), ['-w', 'claude-4'])
    assert.equal(argv[argv.indexOf('-d') + 1], dirs.folder)
    const inner = argv.slice(argv.indexOf('--') + 1)
    assert.equal(inner[0], TAB_SHELL, 'the PowerShell the interpreter rule chose on this machine')
    assert.equal(inner[inner.indexOf('-File') + 1], dirs.script)
    assert.equal(inner[inner.indexOf('-Claim') + 1], by)
    assert.equal(inner[inner.indexOf('-Launcher') + 1], machine.LAUNCH_SCRIPT_SHA256)
    const tabbed = spawn(inner[0], inner.slice(1), { env: envOf(dirs, { CLAUDE_SELF_TOOLS_WT_WINDOW: 'claude-4', CLAUDE_SELF_TOOLS_WT_TAB: 'lane-x' }), cwd: dirs.folder, windowsHide: true })
    let out = ''
    tabbed.stdout.on('data', chunk => (out += chunk))
    tabbed.stderr.on('data', chunk => (out += chunk))
    try {
      await until(() => runsOf(dirs).length === 1, () => `the run\n${out}`)
      assert.deepEqual(runsOf(dirs)[0].args, ['--session-id', fresh, '--name', 'lane-x'])
      assert.equal(runsOf(dirs)[0].cwd, dirs.folder)
      // Read until it reads: the runner may be replacing it as the stub exits.
      let beacon
      await until(() => (beacon = beaconOf(dirs, beaconId(dirs, tabbed.pid))) !== undefined, () => `the beacon\n${out}`)
      assert.equal(beacon.window, 'claude-4')
      assert.equal(beacon.sha256, machine.SLOT_SCRIPT_SHA256)
    } finally {
      tabbed.kill()
    }
  })

  // It runs the slot runner for real, by -File in the PowerShell the rule chooses here (TAB_SHELL): skipped, saying why,
  // where this machine's own Group Policy for that PowerShell would stop that file. Its launches read Group Policy from
  // the test's own empty hives, never this machine's.
  test('F6: a named window, its own run: the same runner by the same path; with no Windows Terminal there, the plain window', { skip: policySkip(TAB_SHELL) }, async () => {
    const dirs = lab({ local: 'local app' })
    const id = randomUUID()
    transcript(dirs, id)
    const by = `launch:${randomUUID()}`
    const lineFile = join(dirs.root, 'wt-line.txt')
    const input = { powershell: WINDOWS_POWERSHELL, kind: 'resume', id, folder: dirs.folder, claim: by, configDirs: [dirs.config], stateDir: dirs.state, where: { window: { name: 'claude-overflow', pos: [1920, 0], size: [140, 60] } }, checks: { floor: true, input: true, live: true }, maxSessions: 40, heavySlotRoot: null, tool: 'coordinator' }
    const ran = await underStub({ stub, work, env: envOf(dirs), script: () => noWindow(fakeWt(steady(withPolicy(machine.launchScriptText(input))), lineFile)) })
    assert.deepEqual(machine.parseLaunch(ran.stdout).launched, { transport: 'window', label: 'claude-overflow' }, ran.stdout + ran.stderr)
    const argv = argvOf(dirs, readFileSync(lineFile, 'utf8'))
    assert.deepEqual(argv.slice(0, 6), ['-w', 'claude-overflow', '--pos', '1920,0', '--size', '140,60'])
    const inner = argv.slice(argv.indexOf('--') + 1)
    assert.equal(inner[0], TAB_SHELL, 'the PowerShell the interpreter rule chose on this machine')
    const opened = spawn(inner[0], inner.slice(1), { env: envOf(dirs), cwd: argv[argv.indexOf('-d') + 1], windowsHide: true })
    let out = ''
    opened.stdout.on('data', chunk => (out += chunk))
    opened.stderr.on('data', chunk => (out += chunk))
    try {
      await until(() => runsOf(dirs).length === 1, () => `the run\n${out}`)
      assert.deepEqual(runsOf(dirs)[0].args, ['--resume', id])
    } finally {
      opened.kill()
    }
    // No Windows Terminal at its path: the plain window, which this test guards from opening.
    rmSync(join(dirs.local, 'Microsoft', 'WindowsApps', 'wt.exe'))
    const other = randomUUID()
    transcript(dirs, other)
    const plain = await underStub({ stub, work, env: envOf(dirs), script: () => noWindow(fakeWt(steady(withPolicy(machine.launchScriptText({ ...input, id: other }))), lineFile)) })
    assert.equal(machine.parseLaunch(plain.stdout).refused?.code, 'place', plain.stdout + plain.stderr)
    assert.match(plain.stdout, /a test never opens a window/)
  })

  test("F6: a named window with a better place after it (noPlainFallback: a hosted window's own ticket next): with no Windows Terminal there, or the slot runner away, it refuses before it takes the claim, never the plain window", async () => {
    const dirs = lab()
    const by = `launch:${randomUUID()}`
    const lineFile = join(dirs.root, 'wt-line.txt')
    const input = id => ({ powershell: WINDOWS_POWERSHELL, kind: 'resume', id, folder: dirs.folder, claim: by, configDirs: [dirs.config], stateDir: dirs.state, where: { window: { name: 'claude-overflow' } }, checks: { floor: true, input: true, live: true }, maxSessions: 40, heavySlotRoot: null, tool: 'self-restart', noPlainFallback: true })
    const placed = id => underStub({ stub, work, env: envOf(dirs), script: () => noWindow(fakeWt(steady(machine.launchScriptText(input(id))), lineFile)) })
    // The slot runner away (not at its one place): refused for it, as a tab is.
    const away = randomUUID()
    transcript(dirs, away)
    rmSync(join(dirs.state, 'claude-slot.ps1'))
    const noSlot = await placed(away)
    assert.equal(machine.parseLaunch(noSlot.stdout).refused?.code, 'slotscript', noSlot.stdout + noSlot.stderr)
    assert.ok(!existsSync(machine.claimPath(dirs.state, away)), 'no claim taken')
    copyFileSync(RUNNER, join(dirs.state, 'claude-slot.ps1'))
    // No Windows Terminal at its path: refused for it, nothing opened, no fallback.
    rmSync(join(dirs.local, 'Microsoft', 'WindowsApps', 'wt.exe'))
    const old = randomUUID()
    transcript(dirs, old)
    const noWt = await placed(old)
    const answer = machine.parseLaunch(noWt.stdout)
    assert.equal(answer.refused?.code, 'wt', noWt.stdout + noWt.stderr)
    assert.match(answer.refused?.why ?? '', /^self-restart: a named window needs Windows Terminal \d+\.\d+ or later$/)
    assert.ok(!/a test never opens a window|^fallback /m.test(noWt.stdout), noWt.stdout)
    assert.ok(!existsSync(machine.claimPath(dirs.state, old)), 'no claim taken')
    assert.ok(!existsSync(lineFile), 'wt was never handed a line')
  })
  test('every runner found, by its id and hash; a closed tab\'s beacon never read; an edited copy reads another hash; heavy-slot from its folders; a lock holder accounted as holding its id only; nothing but what the type names', async () => {
    const dirs = lab()
    const runner = startRunner(dirs, ['-Idle'])
    const editedDirs = { ...dirs, script: join(dirs.root, 'elsewhere', 'claude-slot.ps1') }
    mkdirSync(join(dirs.root, 'elsewhere'))
    writeFileSync(editedDirs.script, `${readFileSync(RUNNER, 'utf8')}# edited\n`)
    const edited = startRunner(editedDirs, ['-Idle'])
    const id = randomUUID()
    try {
      await until(() => runner.id() !== undefined && edited.id() !== undefined, 'the beacons')
      // A closed tab's beacon: its process isn't running.
      writeFileSync(machine.slotBeaconPath(dirs.state, '4-1'), JSON.stringify({ v: 1, state: 'idle', since: 1, configDir: dirs.config }))
      const heavy = join(dirs.root, 'heavy')
      mkdirSync(join(heavy, '.gate-queue'), { recursive: true })
      mkdirSync(join(heavy, '.gate-lock'))
      writeFileSync(join(heavy, '.gate-queue', '1-2'), '')
      const ran = await underStub({ stub, work, env: envOf(dirs), script: () => machine.probeScript({ ids: [id], configDirs: [dirs.config], stateDir: dirs.state, heavySlotRoot: heavy, slots: true }) })
      const probe = machine.parseProbe(ran.stdout)
      assert.ok(!('error' in probe), `${probe.error}\n${ran.stdout}${ran.stderr}`)
      const mine = probe.slots.find(s => s.id === runner.id())
      assert.equal(mine.sha256, machine.SLOT_SCRIPT_SHA256)
      assert.equal(mine.child, null)
      assert.equal(mine.beacon.state, 'idle')
      assert.equal(mine.beacon.configDir, dirs.config)
      assert.notEqual(probe.slots.find(s => s.id === edited.id()).sha256, machine.SLOT_SCRIPT_SHA256)
      assert.ok(!probe.slots.some(s => s.id === '4-1'), 'no runner, no beacon')
      assert.equal(probe.heavyBusy, 1)
      assert.equal(probe.heavyCap, 2, 'no .gate-cap: heavy-slot\'s default')
      // A ticket counts only while a heavy-slot shell runs: this very test may run under one.
      assert.ok(probe.heavyWaiters === 0 || probe.heavyWaiters === 1, String(probe.heavyWaiters))
      assert.equal(typeof probe.room, 'number')
      assert.ok(probe.inputIdleSec === null || Number.isInteger(probe.inputIdleSec))
      assert.ok(probe.procs.some(p => p.pid === ran.self.pid && typeof p.privateBytes === 'number'), 'the stub, a claude.exe, has private bytes')
      assert.ok(!ran.stdout.includes(dirs.script), 'the runner\'s path stays in the script')
    } finally {
      runner.stop()
      edited.stop()
    }
  })

  test("a launch to an idle slot elsewhere, its own run: the record with CreateNew; the runner runs it. A record there already refuses; a beacon idle under 10 s refuses; a slot that isn't running refuses", async () => {
    const dirs = lab()
    const runner = startRunner(dirs, ['-Idle'])
    try {
      await until(() => runner.id() !== undefined, 'the beacon')
      const slot = runner.id()
      const input = (id, change = {}) => ({ powershell: WINDOWS_POWERSHELL, kind: 'start', id, name: 'lane-x', folder: dirs.folder, claim: `slot:${slot}`, configDirs: [dirs.config], stateDir: dirs.state, where: { slot }, checks: { floor: true, input: true, fresh: true }, maxSessions: 40, heavySlotRoot: null, tool: 'coordinator', ...change })
      // Idle under 10 s.
      const soon = randomUUID()
      const early = await underStub({ stub, work, env: envOf(dirs), script: () => steady(machine.launchScriptText(input(soon))) })
      assert.equal(machine.parseLaunch(early.stdout).refused?.code, 'slot', early.stdout + early.stderr)
      assert.match(early.stdout, /less than 10 seconds ago/)
      assert.ok(!existsSync(machine.claimPath(dirs.state, soon)))
      // Idle long enough, by the beacon's own word.
      const beacon = beaconOf(dirs, slot)
      writeFileSync(machine.slotBeaconPath(dirs.state, slot), JSON.stringify({ ...beacon, since: Date.now() - 60_000 }))
      // A record there already refuses: CreateNew. A file the runner would take at once, so a folder of that name, which it passes over.
      const taken = randomUUID()
      mkdirSync(machine.slotRecordPath(dirs.state, slot))
      const second = await underStub({ stub, work, env: envOf(dirs), script: () => steady(machine.launchScriptText(input(taken))) })
      assert.equal(machine.parseLaunch(second.stdout).refused?.code, 'place', second.stdout + second.stderr)
      assert.ok(!existsSync(machine.claimPath(dirs.state, taken)), 'its claim given back')
      rmSync(machine.slotRecordPath(dirs.state, slot), { recursive: true })
      // The launcher isn't there yet: the launch puts it there, and its record names it.
      rmSync(machine.launchScriptPath(dirs.state))
      const fresh = randomUUID()
      const ran = await underStub({ stub, work, env: envOf(dirs), script: () => steady(machine.launchScriptText(input(fresh))) })
      assert.deepEqual(machine.parseLaunch(ran.stdout).launched, { transport: 'slot', label: slot }, ran.stdout + ran.stderr)
      await until(() => runsOf(dirs).length === 1, `the run\n${runner.out()}`)
      assert.deepEqual(runsOf(dirs)[0].args, ['--session-id', fresh, '--name', 'lane-x'])
      assert.ok(existsSync(machine.launchScriptPath(dirs.state)), 'the launch put its copy at its hash\'s name')
      assert.ok(!handCopyRan(dirs), 'and the runner ran that, by the hash the record named')
      // A slot that isn't running.
      const gone = await underStub({ stub, work, env: envOf(dirs), script: () => steady(machine.launchScriptText(input(randomUUID(), { where: { slot: '4-1' }, claim: 'slot:4-1' }))) })
      assert.equal(machine.parseLaunch(gone.stdout).refused?.code, 'slot', gone.stdout + gone.stderr)
    } finally {
      runner.stop()
    }
  })

  test('the launch reads its floor in its own run: free memory under the floor, and the cap, refuse before anything is taken; input not idle refuses when the keyboard is heard, or could not be listened to, and goes on when it is quiet', async () => {
    const dirs = lab()
    const id = randomUUID()
    const input = change => ({ powershell: WINDOWS_POWERSHELL, kind: 'start', id, name: 'lane-x', folder: dirs.folder, claim: `launch:${randomUUID()}`, configDirs: [dirs.config], stateDir: dirs.state, where: { window: true }, checks: { floor: true, input: true, fresh: true }, maxSessions: 12, heavySlotRoot: null, tool: 'coordinator', ...change })
    const low = await underStub({ stub, work, env: envOf(dirs), script: () => noWindow(machine.launchScriptText(input({}))).replace('$needBytes = [math]::Max(', '$freeKb = [long]1024; $needBytes = [math]::Max(') })
    assert.equal(machine.parseLaunch(low.stdout).refused?.code, 'memory', low.stdout + low.stderr)
    const cap = await underStub({ stub, work, env: envOf(dirs), script: () => noWindow(machine.launchScriptText(input({}))).replace('$needBytes = [math]::Max(', '$freeKb = [long]999999999; $needBytes = [math]::Max(').replace(/\$room -ge 12\b/, '$room -ge 0') })
    assert.equal(machine.parseLaunch(cap.stdout).refused?.code, 'cap', cap.stdout + cap.stderr)
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)), 'nothing taken')
    // Input 1 s ago, under the 5 s that goes ahead unheard, so the keyboard is listened to. The listen answers `heard`
    // (a key count, or -1 for a listen that failed) by this test's own edit of the text it runs: no person's keyboard,
    // and nothing the plugin ships, sets either reading. Each line it edits is in the script once, so an edit that
    // finds nothing fails here rather than running the real listen.
    const read = '$idleMs = [ClaudeSelfToolsInput]::IdleMs()'
    const listen = `[ClaudeSelfToolsInput]::KeyEvents(${machine.KEY_SAMPLE_MS})`
    const launchText = () => noWindow(machine.launchScriptText(input({ maxSessions: 40 }))).replace('$needBytes = [math]::Max(', '$freeKb = [long]999999999; $needBytes = [math]::Max(')
    const seen = launchText()
    for (const line of [read, listen]) assert.equal(seen.split(line).length - 1, 1, `the launch script holds ${line} once`)
    const recent = heard => launchText().replace(read, '$idleMs = 1000').replace(listen, String(heard))
    // A key heard while it listened refuses, in the check's own words.
    const typing = await underStub({ stub, work, env: envOf(dirs), script: () => recent(1) })
    assert.deepEqual(machine.parseLaunch(typing.stdout).refused, { code: 'input', why: machine.INPUT_REFUSALS.typed }, typing.stdout + typing.stderr)
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)), 'nothing taken')
    // A keyboard it couldn't listen to is not quiet.
    const unheard = await underStub({ stub, work, env: envOf(dirs), script: () => recent(-1) })
    assert.deepEqual(machine.parseLaunch(unheard.stdout).refused, { code: 'input', why: machine.INPUT_REFUSALS.unheard }, unheard.stdout + unheard.stderr)
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)), 'nothing taken')
    // Recent input with no key heard goes ahead: past the input check to the claim and the window, which this test
    // guards from opening, and the claim is given back.
    const quiet = await underStub({ stub, work, env: envOf(dirs), script: () => recent(0) })
    const went = machine.parseLaunch(quiet.stdout)
    assert.equal(went.refused?.code, 'place', quiet.stdout + quiet.stderr)
    assert.match(went.refused?.why ?? '', /a test never opens a window/)
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)), 'its claim given back')
  })

  test('D3: a heavy-slot root that is no folder is not free: the probe says it could not read it, floorOk waits, and the launch refuses in its own run', async () => {
    const dirs = lab()
    const id = randomUUID()
    const wrong = join(dirs.root, 'no such folder')
    const ran = await underStub({ stub, work, env: envOf(dirs), script: () => machine.probeScript({ ids: [id], configDirs: [dirs.config], stateDir: dirs.state, heavySlotRoot: wrong, slots: true }) })
    const probe = machine.parseProbe(ran.stdout)
    assert.ok(!('error' in probe), `${probe.error}\n${ran.stdout}${ran.stderr}`)
    assert.ok(probe.errors.some(e => e.source === 'heavy'), ran.stdout)
    assert.equal(probe.heavyChecked, true)
    assert.deepEqual([probe.heavyWaiters, probe.heavyBusy], [null, null])
    assert.equal(machine.floorOk({ ...probe, freeKb: 999_999_999 }, 40), 'heavy')
    const input = { powershell: WINDOWS_POWERSHELL, kind: 'start', id, name: 'lane-x', folder: dirs.folder, claim: `launch:${randomUUID()}`, configDirs: [dirs.config], stateDir: dirs.state, where: { window: true }, checks: { floor: true, input: true, fresh: true }, maxSessions: 40, heavySlotRoot: wrong, tool: 'coordinator' }
    const refused = await underStub({ stub, work, env: envOf(dirs), script: () => noWindow(machine.launchScriptText(input)).replace('$needBytes = [math]::Max(', '$freeKb = [long]999999999; $needBytes = [math]::Max(') })
    assert.equal(machine.parseLaunch(refused.stdout).refused?.code, 'heavy', refused.stdout + refused.stderr)
    assert.match(refused.stdout, /the heavy-slot folders could not be read: no folder at /)
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)), 'nothing taken')
  })

  test("#46: heavy-slot's cap read from .gate-cap as heavy-slot reads it, and its busy slots of all four; the launch waits at the cap, and a cap of 0 holds it", async () => {
    const dirs = lab()
    const id = randomUUID()
    const heavy = join(dirs.root, 'heavy')
    mkdirSync(join(heavy, '.gate-queue'), { recursive: true })
    // Three slots held (folders under an hour old, no winpid), the first one free: a count of two slots would read one.
    for (const s of ['.gate-lock-2', '.gate-lock-3', '.gate-lock-4']) mkdirSync(join(heavy, s))
    const capFile = join(heavy, '.gate-cap')
    const setCap = text => (text === undefined ? rmSync(capFile, { force: true }) : writeFileSync(capFile, text))
    const read = async text => {
      setCap(text)
      const ran = await underStub({ stub, work, env: envOf(dirs), script: () => machine.probeScript({ ids: [id], configDirs: [dirs.config], stateDir: dirs.state, heavySlotRoot: heavy, slots: true }) })
      const probe = machine.parseProbe(ran.stdout)
      assert.ok(!('error' in probe), `${probe.error}\n${ran.stdout}${ran.stderr}`)
      return probe
    }
    const none = await read(undefined)
    assert.deepEqual([none.heavyCap, none.heavyBusy], [2, 3], 'no file: the default cap, and all four slots read')
    assert.deepEqual(none.heavy.map(h => h.slot), ['.gate-lock-2', '.gate-lock-3', '.gate-lock-4'], "the probe's heavy list, for S3, reads all four too")
    assert.equal(machine.floorOk({ ...none, freeKb: 999_999_999 }, 40), 'heavy', 'three busy over a cap of 2')
    // As heavy-slot's `tr -dc '0-9'`: its digits; none (an empty file too), the default; over 4 is 4.
    for (const [text, cap] of [['3\r\n', 3], ['0', 0], ['12', 4], ['none', 2], ['', 2]]) assert.equal((await read(text)).heavyCap, cap, JSON.stringify(text))
    const four = await read('4\n')
    assert.deepEqual([four.heavyCap, four.heavyBusy], [4, 3])
    assert.equal(machine.floorOk({ ...four, freeKb: 999_999_999, room: 0 }, 40), 'ok', 'three busy under a cap of 4')
    // The launch's own run: at the cap it refuses, saying so; a cap of 0 says it holds every job; under the cap it goes on (to the sessions' cap, set to refuse here).
    const input = { powershell: WINDOWS_POWERSHELL, kind: 'start', id, name: 'lane-x', folder: dirs.folder, claim: `launch:${randomUUID()}`, configDirs: [dirs.config], stateDir: dirs.state, where: { window: true }, checks: { floor: true, input: true, fresh: true }, maxSessions: 40, heavySlotRoot: heavy, tool: 'coordinator' }
    const run = text => {
      setCap(text)
      return underStub({ stub, work, env: envOf(dirs), script: () => noWindow(machine.launchScriptText(input)).replace('$needBytes = [math]::Max(', '$freeKb = [long]999999999; $needBytes = [math]::Max(').replace(/\$room -ge 40\b/, '$room -ge 0') })
    }
    const full = await run('3')
    assert.equal(machine.parseLaunch(full.stdout).refused?.code, 'heavy', full.stdout + full.stderr)
    assert.match(full.stdout, /every heavy slot is busy \(slots held: 3; heavy-slot's cap: 3\)/)
    const held = await run('0')
    assert.equal(machine.parseLaunch(held.stdout).refused?.code, 'heavy', held.stdout + held.stderr)
    assert.match(held.stdout, /heavy-slot holds every heavy job: its cap is 0/)
    const room = await run('4')
    assert.equal(machine.parseLaunch(room.stdout).refused?.code, 'cap', room.stdout + room.stderr)
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)), 'nothing taken')
  })

  test("round 1, L1: the cap parsed as heavy-slot.sh's own slots() lines read it, replayed in Git's bash when it is here: leading zeros, all zeros, past int64", () => {
    const dir = mkdtempSync(join(work, 'caps-'))
    // [the file's text (undefined: no file), the slots heavy-slot uses]
    const table = [
      [undefined, 2], ['', 2], ['none', 2], ['3\r\n', 3], ['x-1', 1], ['0', 0], ['00', 0], ['0000000000', 0], ['0000000001', 1], ['0004', 4], ['12', 4], ['1 2', 4],
      ['00000000000000000000009', 4], ['9223372036854775807', 4], ['9223372036854775808', 0], ['99999999999999999999', 0],
    ]
    const files = table.map(([text], i) => {
      const path = join(dir, `cap-${i}`)
      if (text !== undefined) writeFileSync(path, text)
      return path
    })
    // The probe's own lines: the file read as READ_HEAVY reads it, then HEAVY_CAP_PARSE, once per file.
    const script = [
      "$ErrorActionPreference = 'Stop'",
      '$caps = @()',
      `foreach ($heavyCapFile in @(${files.map(f => `'${f}'`).join(', ')})) {`,
      '  $heavyCapText = $null',
      '  if (Test-Path -LiteralPath $heavyCapFile -PathType Leaf) { $heavyCapText = "$(Get-Content -LiteralPath $heavyCapFile -Raw)" }',
      ...machine.HEAVY_CAP_PARSE.map(line => `  ${line}`),
      '  $caps += $heavyCap',
      '}',
      "[Console]::Out.WriteLine(($caps -join ','))",
    ].join('\r\n')
    const ps = spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 60_000 })
    assert.equal(ps.stdout.trim(), table.map(([, cap]) => cap).join(','), ps.stderr)
    // heavy-slot.sh's slots(), byte for byte as it reads the cap, counted: the table is heavy-slot's own answer.
    const execPath = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim() ?? ''
    const bash = execPath === '' ? '' : join(execPath, '..', '..', '..', 'bin', 'bash.exe')
    if (bash === '' || !existsSync(bash)) return
    const SLOTS = [
      'CAP_FILE=$1',
      'slots() { # the slot names in use: .gate-lock, then .gate-lock-2 up to .gate-lock-<cap>; none at 0',
      '    local cap=2 i',
      '    [ -f "$CAP_FILE" ] && cap=$(tr -dc \'0-9\' < "$CAP_FILE")',
      '    cap=${cap:-2}',
      '    [ "$cap" -gt 4 ] && cap=4',
      '    [ "$cap" -ge 1 ] && echo .gate-lock',
      '    i=2',
      '    while [ "$i" -le "$cap" ]; do echo ".gate-lock-$i"; i=$((i + 1)); done',
      '  }',
      'slots 2>/dev/null | wc -l',
    ].join('\n')
    for (const [i, [text, cap]] of table.entries()) {
      const run = spawnSync(bash, ['-c', SLOTS, 'slots', files[i].replace(/\\/g, '/')], { encoding: 'utf8', timeout: 30_000 })
      assert.equal(Number(run.stdout.trim()), cap, `heavy-slot reads ${JSON.stringify(text)} as ${run.stdout.trim()} slots (${run.stderr})`)
    }
  })

  test("round 1, M1: a .gate-cap that can't be read is no cap: null, never an error of the folders, so a switch's S3 doesn't stand on it; floorOk waits, and the launch refuses naming .gate-cap", async () => {
    const dirs = lab()
    const id = randomUUID()
    const heavy = join(dirs.root, 'heavy')
    mkdirSync(join(heavy, '.gate-queue'), { recursive: true })
    mkdirSync(join(heavy, '.gate-lock'))
    writeFileSync(join(heavy, '.gate-cap'), '3\n')
    // The read throws, as an ACL that denies it or another process's exclusive handle would.
    const denied = text => text.replace('$heavyCapText = "$(Get-Content -LiteralPath $heavyCapFile -Raw)"', "$heavyCapText = \"$(throw 'Access to the path is denied.')\"")
    const ran = await underStub({ stub, work, env: envOf(dirs), script: () => denied(machine.probeScript({ ids: [id], configDirs: [dirs.config], stateDir: dirs.state, heavySlotRoot: heavy, slots: true })) })
    const probe = machine.parseProbe(ran.stdout)
    assert.ok(!('error' in probe), `${probe.error}\n${ran.stdout}${ran.stderr}`)
    assert.deepEqual([probe.heavyCap, probe.heavyBusy, probe.heavyWaiters !== null], [null, 1, true], 'the cap unread, the slots read')
    assert.ok(!probe.errors.some(e => e.source === 'heavy'), JSON.stringify(probe.errors))
    assert.ok(!machine.safePoint(probe, { isReadable: true, markers: [], trees: [] }, []).reasons.some(r => /heavy/.test(r)), 'no S3 for a cap')
    assert.equal(machine.floorOk({ ...probe, freeKb: 999_999_999, room: 0 }, 40), 'heavy', 'a cap unread is not free')
    const input = { powershell: WINDOWS_POWERSHELL, kind: 'start', id, name: 'lane-x', folder: dirs.folder, claim: `launch:${randomUUID()}`, configDirs: [dirs.config], stateDir: dirs.state, where: { window: true }, checks: { floor: true, input: true, fresh: true }, maxSessions: 40, heavySlotRoot: heavy, tool: 'coordinator' }
    const refused = await underStub({ stub, work, env: envOf(dirs), script: () => denied(noWindow(machine.launchScriptText(input))).replace('$needBytes = [math]::Max(', '$freeKb = [long]999999999; $needBytes = [math]::Max(') })
    assert.equal(machine.parseLaunch(refused.stdout).refused?.code, 'heavy', refused.stdout + refused.stderr)
    assert.match(refused.stdout, /heavy-slot's \.gate-cap could not be read: Access to the path is denied\./)
    assert.ok(!/heavy-slot folders could not be read/.test(refused.stdout), 'never the folders')
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)), 'nothing taken')
  })

  test("round 1, L2: a slot is held as heavy-slot's stale() reads it: a hung job above a lowered cap stops holding launches once its slot is an hour old", async () => {
    const dirs = lab()
    const id = randomUUID()
    const heavy = join(dirs.root, 'heavy')
    mkdirSync(join(heavy, '.gate-queue'), { recursive: true })
    writeFileSync(join(heavy, '.gate-cap'), '1')
    const now = Math.floor(Date.now() / 1000)
    // A job that still runs (this test's own process), holding slot 4 since before the cap went down to 1.
    const slot = (name, owner) => {
      mkdirSync(join(heavy, name), { recursive: true })
      writeFileSync(join(heavy, name, 'winpid'), String(process.pid))
      if (owner !== undefined) writeFileSync(join(heavy, name, 'owner'), owner)
    }
    slot('.gate-lock-4', `4242 ${now - 4000} /c/work\n`)
    // No owner file, its folder two hours old; and an owner file that names no time.
    slot('.gate-lock-3')
    utimesSync(join(heavy, '.gate-lock-3'), new Date(Date.now() - 7_200_000), new Date(Date.now() - 7_200_000))
    slot('.gate-lock-2', '4243\n')
    const read = async () => {
      const ran = await underStub({ stub, work, env: envOf(dirs), script: () => machine.probeScript({ ids: [id], configDirs: [dirs.config], stateDir: dirs.state, heavySlotRoot: heavy, slots: true }) })
      const probe = machine.parseProbe(ran.stdout)
      assert.ok(!('error' in probe), `${probe.error}\n${ran.stdout}${ran.stderr}`)
      return probe
    }
    const old = await read()
    assert.deepEqual([old.heavyCap, old.heavyBusy], [1, 0], 'all three stale, as heavy-slot would reclaim them')
    assert.equal(machine.floorOk({ ...old, freeKb: 999_999_999, room: 0 }, 40), 'ok')
    // The same job, its owner file's time under an hour: it holds the one slot the cap allows.
    writeFileSync(join(heavy, '.gate-lock-4', 'owner'), `4242 ${now - 60} /c/work\n`)
    const young = await read()
    assert.deepEqual([young.heavyCap, young.heavyBusy], [1, 1])
    assert.equal(machine.floorOk({ ...young, freeKb: 999_999_999, room: 0 }, 40), 'heavy')
  })

  test('relockScript: a different holder, still running, stays (N12); one gone, or the same, is replaced', async () => {
    const dirs = lab()
    const id = randomUUID()
    const by = `launch:${randomUUID()}`
    const run = holderRef => spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', machine.encodeCommand(machine.relockScript({ stateDir: dirs.state, id, by, holder: holderRef }))], { env: envOf(dirs), encoding: 'utf8', windowsHide: true })
    const stuck = await holder({ stub, work, env: envOf(dirs) })
    try {
      const mine = { pid: stuck.pid, created: stuck.created }
      writeFileSync(machine.claimPath(dirs.state, id), JSON.stringify({ ...JSON.parse(lockText(by)), holder: mine }))
      assert.equal(machine.RELOCKED.exec(run({ pid: 77, created: '134062345678901240' }).stdout)?.[1], 'held')
      assert.deepEqual(JSON.parse(readFileSync(machine.claimPath(dirs.state, id), 'utf8')).holder, mine)
      assert.equal(machine.RELOCKED.exec(run(mine).stdout)?.[1], 'relocked', 'the same one')
      writeFileSync(machine.claimPath(dirs.state, id), JSON.stringify({ ...JSON.parse(lockText(by)), holder: { pid: 4, created: '1' } }))
      assert.equal(machine.RELOCKED.exec(run(mine).stdout)?.[1], 'relocked', 'one gone')
    } finally {
      stuck.stop()
    }
  })

  test('relockScript: rewrites only a lock naming this launch, adds the holder, keeps the rest; a lock naming another, or none, is left alone', () => {
    const dirs = lab()
    const id = randomUUID()
    const by = `launch:${randomUUID()}`
    const run = input => spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', machine.encodeCommand(machine.relockScript(input))], { env: envOf(dirs), encoding: 'utf8', windowsHide: true })
    const holderRef = { pid: 77, created: '134062345678901240' }
    assert.equal(machine.RELOCKED.exec(run({ stateDir: dirs.state, id, by, holder: holderRef }).stdout)?.[1], 'absent')
    const other = lockText(`launch:${randomUUID()}`)
    writeFileSync(machine.claimPath(dirs.state, id), other)
    assert.equal(machine.RELOCKED.exec(run({ stateDir: dirs.state, id, by, holder: holderRef }).stdout)?.[1], 'not-ours')
    assert.equal(readFileSync(machine.claimPath(dirs.state, id), 'utf8'), other)
    const mine = lockText(by)
    writeFileSync(machine.claimPath(dirs.state, id), mine)
    assert.equal(machine.RELOCKED.exec(run({ stateDir: dirs.state, id, by, holder: holderRef }).stdout)?.[1], 'relocked')
    const lock = JSON.parse(readFileSync(machine.claimPath(dirs.state, id), 'utf8'))
    assert.deepEqual(lock.holder, holderRef)
    const was = JSON.parse(mine)
    for (const key of ['v', 'by', 'pid', 'created', 'at', 'transport']) assert.deepEqual(lock[key], was[key], key)
  })
})
