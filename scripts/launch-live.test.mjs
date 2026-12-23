// The launch scripts the machine code builds (launchScriptText), run for real on Windows (review F5):
// the whole script under the stub claude.exe (scripts/stub.mjs), so that it finds its caller's
// claude.exe by walking up as it does under Claude Code; and the new window's own script, run here in a
// hidden Windows PowerShell exactly as the window runs it (from its file, by -File, -ExecutionPolicy Bypass),
// against claude-launch.ps1 and the stub. Temporary folders only (USERPROFILE, LOCALAPPDATA and the
// config folder), and never a window: no test lets a script reach Start-Process, and each script run
// here has it replaced by a throw besides, or by a function that only records what the window would
// have been started with (recordWindow), so a fault can only fail a test. The last part runs a window's
// launch from end to end, its recorded command run hidden here: PowerShell 7 or 5.1 by the rule, the
// claude wrapper's verified copy, and a restart taken in the same window. Run with
// `node --test "scripts/*.test.mjs"`.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { compileStub, CORE_KEY, fence, HIVES, holder, noWindow, policySkip, recordWindow, underStub, WINDOWS_KEY, WINDOWS_POWERSHELL, stubWork, withPolicy } from './stub.mjs'
import { ROOT } from './sync-shared.mjs'

const machine = await import(pathToFileURL(join(ROOT, 'shared', 'hooks', 'machine.ts')).href)
const isWindows = process.platform === 'win32'
/**
 * Why a group whose every test runs a real window's script hidden, by -File, in Windows PowerShell can't run here
 * (this machine's own Group Policy for Windows PowerShell would stop that file before its first line), or false.
 */
const windowsPowerShellSkip = !isWindows ? 'Windows only' : policySkip(WINDOWS_POWERSHELL)

let work
let stub

before(() => {
  if (!isWindows) return
  work = stubWork('launch-live-')
  stub = compileStub(work)
})

after(() => {
  // A process still closing its window can hold a file for a moment on Windows (EPERM): retried, and a failure still throws.
  if (work !== undefined) rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
})

/**
 * A run's folders: a home whose .local\bin holds the stub, a LOCALAPPDATA (named `local`) and its state
 * folder, a config folder, the conversation's folder.
 */
function lab({ local = 'local' } = {}) {
  const root = mkdtempSync(join(work, 'run-'))
  const dirs = { root, home: join(root, 'home'), local: join(root, local), config: join(root, 'config'), other: join(root, 'config two'), folder: join(root, 'work folder') }
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true })
  mkdirSync(join(dirs.home, '.local', 'bin'), { recursive: true })
  copyFileSync(stub, join(dirs.home, '.local', 'bin', 'claude.exe'))
  return { ...dirs, state: join(dirs.local, 'claude-self-tools') }
}

/** The environment a run gets: the lab's folders only, and the markers Claude Code sets, so what the launcher clears shows. */
function envOf(dirs, extra = {}) {
  const keep = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'TEMP', 'TMP', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData', 'CommonProgramFiles']
  const env = {
    ...Object.fromEntries(keep.filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]])),
    PATH: [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'), process.env.SystemRoot ?? 'C:\\Windows', join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0')].join(';'),
    USERPROFILE: dirs.home,
    APPDATA: join(dirs.home, 'AppData', 'Roaming'),
    LOCALAPPDATA: dirs.local,
    CLAUDE_CONFIG_DIR: dirs.config,
    STUB_LOG: join(dirs.root, 'claude-runs.jsonl'),
    STUB_EXIT: '0',
    CLAUDE_PANE_TOKEN: '00000000-0000-4000-a000-0000000000ff',
    ...Object.fromEntries(machine.LAUNCH_ENV_CLEAR.map(name => [name, 'marker-test'])),
    ...extra,
  }
  fence(env, work)
  return env
}

/** The claude runs the stub logged in a lab (the stub claude.exe under .local\bin). */
const runsOf = dirs => {
  const log = join(dirs.root, 'claude-runs.jsonl')
  return existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
}

/** A resume's launch into the lab, under a fresh launch's claim. */
const launchInput = (dirs, change = {}) => ({
  powershell: WINDOWS_POWERSHELL,
  kind: 'resume',
  id: change.id ?? randomUUID(),
  folder: dirs.folder,
  claim: `launch:${randomUUID()}`,
  configDirs: [dirs.config],
  stateDir: dirs.state,
  where: { window: true },
  tool: 'self-switch',
  ...change,
})

/** A claim lock as TAKE_CLAIM writes one, naming `by`, by a process that isn't running with that start. */
const claimText = (by, pid) => JSON.stringify({ v: 1, by, pid, created: '1', at: Date.now(), transport: 'window' })

/** A session record as Claude Code writes one: `sessions\<pid>.json` of a config folder, naming the conversation the process holds. */
function writeRecord(dirs, pid, sessionId, procStart) {
  mkdirSync(join(dirs.config, 'sessions'), { recursive: true })
  writeFileSync(join(dirs.config, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, procStart, cwd: dirs.folder, status: 'idle', kind: 'interactive', version: '2.1.318' }))
}

/** A FILETIME a second later than `created`: the start time of another process that has this process's pid now. */
const aSecondOff = created => String(BigInt(created) + 10_000_000n)

/** The claim lock on `id`, written before a launch: `at` is `ageMs` ago; its creator is `pid` started at `created` (gone by default). */
function writeLock(dirs, id, { by = `launch:${randomUUID()}`, pid = 4, created = '1', ageMs = 0, ...rest } = {}) {
  mkdirSync(join(dirs.state, 'claims'), { recursive: true })
  const text = JSON.stringify({ v: 1, by, pid, created, at: Date.now() - ageMs, transport: 'window', ...rest })
  writeFileSync(machine.claimPath(dirs.state, id), text)
  return text
}

/**
 * One launch to this tab under a stub claude.exe, with the caller's own state set up by `setup(self)` (its pid and creation
 * time) before the script is built: the lock, the session records. Its answer, the launch's own claim, and the lock as it stands.
 */
async function attempt(dirs, id, setup = () => {}) {
  const token = randomUUID()
  let input
  const ran = await underStub({
    stub,
    work,
    env: envOf(dirs),
    script: self => {
      setup(self)
      input = launchInput(dirs, { id, where: { pane: { token } }, waitForExit: { pid: self.pid, created: self.created }, now: Date.now(), deadline: Date.now() + 60_000 })
      return machine.launchScriptText(input)
    },
  })
  const path = machine.claimPath(dirs.state, id)
  return { ran, answer: machine.parseLaunch(ran.stdout), input, lock: existsSync(path) ? readFileSync(path, 'utf8') : undefined }
}

const whyOf = ran => `${ran.stdout}${ran.stderr}`

describe('the claim lock a launch takes over (TAKE_CLAIM), run for real under a stub claude.exe', { skip: !isWindows && 'Windows only', concurrency: 2 }, () => {
  const MIN = 60_000

  test('the session that holds the conversation takes the claim, proved by its own record and its live process; no other process does', async () => {
    // It holds it: its record names the conversation, its procStart is its start, and it started after the lock was taken.
    {
      const dirs = lab()
      const id = randomUUID()
      const { answer, input, lock } = await attempt(dirs, id, self => {
        writeLock(dirs, id, { ageMs: 2 * MIN })
        writeRecord(dirs, self.pid, id, self.created)
      })
      assert.equal(answer.launched?.transport, 'pane', JSON.stringify(answer))
      assert.equal(JSON.parse(lock ?? '{}').by, input.claim)
    }
    // Its record names another conversation: refused, the lock left as it was.
    {
      const dirs = lab()
      const id = randomUUID()
      let held
      const { answer, lock } = await attempt(dirs, id, self => {
        held = writeLock(dirs, id, { ageMs: 2 * MIN })
        writeRecord(dirs, self.pid, randomUUID(), self.created)
      })
      assert.equal(answer.refused?.code, 'claim')
      assert.equal(lock, held)
    }
    // It started before the lock was taken: the lock is not the launch that made it.
    {
      const dirs = lab()
      const id = randomUUID()
      let held
      const { answer, lock } = await attempt(dirs, id, self => {
        held = writeLock(dirs, id, { ageMs: -2 * MIN })
        writeRecord(dirs, self.pid, id, self.created)
      })
      assert.equal(answer.refused?.code, 'claim')
      assert.equal(lock, held)
    }
    // No record of its own at all: nothing proves it holds the conversation.
    {
      const dirs = lab()
      const id = randomUUID()
      let held
      const { answer, lock } = await attempt(dirs, id, () => {
        held = writeLock(dirs, id, { ageMs: 2 * MIN })
      })
      assert.equal(answer.refused?.code, 'claim')
      assert.equal(lock, held)
    }
    // A running holder keeps the lock, whoever asks.
    {
      const dirs = lab()
      const id = randomUUID()
      const other = await holder({ stub, work, env: envOf(dirs), ms: 60_000 })
      try {
        let held
        const { answer, lock } = await attempt(dirs, id, self => {
          held = writeLock(dirs, id, { ageMs: 2 * MIN, holder: { pid: other.pid, created: other.created } })
          writeRecord(dirs, self.pid, id, self.created)
        })
        assert.equal(answer.refused?.code, 'claim')
        assert.equal(lock, held)
      } finally {
        other.stop()
      }
    }
  })

  test('a reused pid is no proof: a record whose procStart is another start, a creator or a holder whose pid runs with another start', async () => {
    // The record's procStart is a second off its process: that pid belongs to another process now.
    {
      const dirs = lab()
      const id = randomUUID()
      let held
      const { answer, lock } = await attempt(dirs, id, self => {
        held = writeLock(dirs, id, { ageMs: 2 * MIN })
        writeRecord(dirs, self.pid, id, aSecondOff(self.created))
      })
      assert.equal(answer.refused?.code, 'claim')
      assert.equal(lock, held)
    }
    // A creator whose pid runs (this caller's) with another start is not the caller's own claude.exe, and not alive: a new lock stands.
    {
      const dirs = lab()
      const id = randomUUID()
      let held
      const { answer, lock } = await attempt(dirs, id, self => {
        held = writeLock(dirs, id, { pid: self.pid, created: aSecondOff(self.created), ageMs: 2 * MIN })
      })
      assert.equal(answer.refused?.code, 'claim')
      assert.equal(lock, held)
    }
    // The same creator, the lock 16 minutes old: gone, so stale, and taken over.
    {
      const dirs = lab()
      const id = randomUUID()
      const { answer } = await attempt(dirs, id, self => writeLock(dirs, id, { pid: self.pid, created: aSecondOff(self.created), ageMs: 16 * MIN }))
      assert.equal(answer.launched?.transport, 'pane')
    }
    // A holder whose pid runs with another start holds nothing: the stale lock is taken over; the running one keeps it.
    for (const [wrongStart, taken] of [
      [true, true],
      [false, false],
    ]) {
      const dirs = lab()
      const id = randomUUID()
      const other = await holder({ stub, work, env: envOf(dirs), ms: 60_000 })
      try {
        const { answer } = await attempt(dirs, id, () => writeLock(dirs, id, { ageMs: 16 * MIN, holder: { pid: other.pid, created: wrongStart ? aSecondOff(other.created) : other.created } }))
        assert.equal(answer.launched?.transport === 'pane', taken, JSON.stringify(answer))
        if (!taken) assert.equal(answer.refused?.code, 'claim')
      } finally {
        other.stop()
      }
    }
  })

  test('a launch that never arrived frees its claim after 15 minutes though its creator lives; a restart\'s own claim does not', async () => {
    const dirs = lab()
    const other = await holder({ stub, work, env: envOf(dirs), ms: 120_000 })
    try {
      // The creator launched another conversation than the one it holds (its record names it): 14 minutes held, 16 taken.
      for (const [ageMs, taken] of [
        [14 * MIN, false],
        [16 * MIN, true],
      ]) {
        const id = randomUUID()
        const { answer } = await attempt(dirs, id, () => {
          writeRecord(dirs, other.pid, randomUUID(), other.created)
          writeLock(dirs, id, { pid: other.pid, created: other.created, ageMs })
        })
        assert.equal(answer.launched?.transport === 'pane', taken, `${ageMs / MIN} minutes: ${JSON.stringify(answer)}`)
        if (!taken) assert.equal(answer.refused?.code, 'claim')
      }
      // A self-restart's own claim: its creator's record names the conversation itself, so 16 minutes free nothing.
      {
        const id = randomUUID()
        let held
        const { answer, lock } = await attempt(dirs, id, () => {
          writeRecord(dirs, other.pid, id, other.created)
          held = writeLock(dirs, id, { pid: other.pid, created: other.created, ageMs: 16 * MIN })
        })
        assert.equal(answer.refused?.code, 'claim')
        assert.equal(lock, held)
      }
      // A creator with no record to read, one whose procStart is another start, or one whose sessionId is empty or not a
      // session id's shape: nothing says it launched it.
      for (const record of [undefined, 'off', 'empty', 'malformed', 'uppercase']) {
        const id = randomUUID()
        let held
        const { answer, lock } = await attempt(dirs, id, () => {
          rmSync(join(dirs.config, 'sessions', `${other.pid}.json`), { force: true })
          if (record === 'off') writeRecord(dirs, other.pid, randomUUID(), aSecondOff(other.created))
          if (record === 'empty') writeRecord(dirs, other.pid, '', other.created)
          if (record === 'malformed') writeRecord(dirs, other.pid, 'not a session id', other.created)
          if (record === 'uppercase') writeRecord(dirs, other.pid, randomUUID().toUpperCase(), other.created)
          held = writeLock(dirs, id, { pid: other.pid, created: other.created, ageMs: 16 * MIN })
        })
        assert.equal(answer.refused?.code, 'claim', `record ${record}`)
        assert.equal(lock, held)
      }
    } finally {
      other.stop()
    }
  })

  test('two launches of one conversation at once: exactly one gets the claim, from no lock and from one stale lock', async () => {
    for (const stale of [false, true]) {
      const dirs = lab()
      const id = randomUUID()
      if (stale) writeLock(dirs, id, { ageMs: 16 * MIN })
      const both = await Promise.all([attempt(dirs, id), attempt(dirs, id)])
      const won = both.filter(b => b.answer.launched?.transport === 'pane')
      const lost = both.filter(b => b.answer.refused?.code === 'claim')
      assert.equal(won.length, 1, both.map(b => whyOf(b.ran)).join('\n'))
      assert.equal(lost.length, 1, both.map(b => whyOf(b.ran)).join('\n'))
      assert.equal(JSON.parse(both[0].lock ?? '{}').by, won[0].input.claim, 'the lock names the winner')
    }
  })

  test('the refusal names who holds the claim, since when and when it frees, and no account or command line', async () => {
    const dirs = lab()
    const id = randomUUID()
    const other = `launch:${randomUUID()}`
    const { answer } = await attempt(dirs, id, () => writeLock(dirs, id, { by: other, pid: 4242, ageMs: MIN }))
    const why = answer.refused?.why ?? ''
    assert.equal(answer.refused?.code, 'claim')
    assert.match(why, /^self-switch: another switch, restart or launch holds the claim on this conversation \(claude\.exe 4242 took it at \d{4}-\d\d-\d\d \d\d:\d\d:\d\dZ \(UTC\); it frees no sooner than \d{4}-\d\d-\d\d \d\d:\d\d:\d\dZ \(UTC\), 15 minutes after that, and then when that process has exited or its own session record names another conversation\)$/)
    assert.ok(!why.includes(other) && !/[A-Za-z]:\\|@/.test(why), why)
  })
})

describe('the launch script, run under a stub claude.exe', { skip: !isWindows && 'Windows only', concurrency: 2 }, () => {
  test("this tab: the caller's claude.exe found above it, the claim taken, the ticket written whole, and the wrapper takes it", async () => {
    const dirs = lab()
    const id = randomUUID()
    const token = randomUUID()
    const now = Date.now()
    let input
    const ran = await underStub({
      stub,
      work,
      env: envOf(dirs),
      script: self => {
        input = launchInput(dirs, { id, where: { pane: { token } }, waitForExit: { pid: self.pid, created: self.created }, now, deadline: now + 60_000 })
        return machine.launchScriptText(input)
      },
    })
    assert.match(ran.stdout, new RegExp(`^claim ${input.claim}\\s*$`, 'm'), ran.stdout + ran.stderr)
    assert.match(ran.stdout, new RegExp(`^launched pane ${token}\\s*$`, 'm'))
    assert.deepEqual(machine.parseLaunch(ran.stdout), { launched: { transport: 'pane', label: token }, claim: input.claim })
    const lock = JSON.parse(readFileSync(machine.claimPath(dirs.state, id), 'utf8'))
    assert.equal(lock.by, input.claim)
    assert.equal(lock.pid, ran.self.pid)
    assert.equal(lock.transport, 'pane')
    const taken = machine.checkPaneTicket(readFileSync(machine.paneTicketPath(dirs.state, token), 'utf8'), token, Date.now())
    assert.deepEqual(taken, { ticket: { v: 1, token, resume: id, by: input.claim, dir: dirs.folder, at: now, configDirs: [dirs.config] } })
  })

  test('past its deadline: refused late, and no claim is there', async () => {
    const dirs = lab()
    const id = randomUUID()
    const token = randomUUID()
    const ran = await underStub({
      stub,
      work,
      env: envOf(dirs),
      script: self => machine.launchScriptText(launchInput(dirs, { id, where: { pane: { token } }, waitForExit: { pid: self.pid, created: self.created }, now: Date.now(), deadline: Date.now() - 1000 })),
    })
    assert.equal(machine.parseLaunch(ran.stdout).refused?.code, 'late', ran.stdout + ran.stderr)
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)))
    assert.ok(!existsSync(machine.paneTicketPath(dirs.state, token)))
  })

  test('the claim held by another launch: refused claim, the lock left as it was, no ticket', async () => {
    const dirs = lab()
    const id = randomUUID()
    const token = randomUUID()
    const other = `launch:${randomUUID()}`
    mkdirSync(join(dirs.state, 'claims'), { recursive: true })
    const held = claimText(other, 4)
    writeFileSync(machine.claimPath(dirs.state, id), held)
    const ran = await underStub({
      stub,
      work,
      env: envOf(dirs),
      script: self => machine.launchScriptText(launchInput(dirs, { id, where: { pane: { token } }, waitForExit: { pid: self.pid, created: self.created }, now: Date.now(), deadline: Date.now() + 60_000 })),
    })
    assert.equal(machine.parseLaunch(ran.stdout).refused?.code, 'claim', ran.stdout + ran.stderr)
    assert.equal(readFileSync(machine.claimPath(dirs.state, id), 'utf8'), held)
    assert.ok(!existsSync(machine.paneTicketPath(dirs.state, token)))
  })

  test('a process to wait for that is not the caller: refused wait, nothing taken', async () => {
    const dirs = lab()
    const id = randomUUID()
    const ran = await underStub({
      stub,
      work,
      env: envOf(dirs),
      script: self => machine.launchScriptText(launchInput(dirs, { id, where: { pane: { token: randomUUID() } }, waitForExit: { pid: self.pid, created: '1' }, now: Date.now() })),
    })
    assert.equal(machine.parseLaunch(ran.stdout).refused?.code, 'wait', ran.stdout + ran.stderr)
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)))
  })

  test('a ticket naming two config folders: a tab of pane file version 2 is refused before the claim; version 3 takes it (F4)', async () => {
    for (const [v, code] of [
      [2, 'pane'],
      [3, undefined],
    ]) {
      const dirs = lab()
      const id = randomUUID()
      const token = randomUUID()
      mkdirSync(join(dirs.state, 'panes'), { recursive: true })
      writeFileSync(machine.panePath(dirs.state, token), JSON.stringify({ v, pid: 1, started: '1' }))
      const ran = await underStub({
        stub,
        work,
        env: envOf(dirs),
        script: self => machine.launchScriptText(launchInput(dirs, { id, configDirs: [dirs.config, dirs.other], where: { pane: { token } }, waitForExit: { pid: self.pid, created: self.created }, now: Date.now(), deadline: Date.now() + 60_000 })),
      })
      const answer = machine.parseLaunch(ran.stdout)
      if (code === undefined) {
        assert.equal(answer.launched?.transport, 'pane', ran.stdout + ran.stderr)
      } else {
        assert.equal(answer.refused?.code, code, ran.stdout + ran.stderr)
        assert.match(answer.refused?.why ?? '', /pane file version 3/)
        assert.ok(!existsSync(machine.claimPath(dirs.state, id)), 'refused before the claim')
      }
    }
  })

  test("a ticket carrying Remote Control's name: a tab of pane file version 3 is refused before the claim; version 4 takes it, the name in its ticket", async () => {
    for (const [v, code] of [
      [3, 'pane'],
      [4, undefined],
    ]) {
      const dirs = lab()
      const id = randomUUID()
      const token = randomUUID()
      mkdirSync(join(dirs.state, 'panes'), { recursive: true })
      writeFileSync(machine.panePath(dirs.state, token), JSON.stringify({ v, pid: 1, started: '1' }))
      const ran = await underStub({
        stub,
        work,
        env: envOf(dirs),
        script: self => machine.launchScriptText(launchInput(dirs, { id, configDirs: [dirs.config], where: { pane: { token } }, waitForExit: { pid: self.pid, created: self.created }, now: Date.now(), deadline: Date.now() + 60_000, remoteControl: 'lane-x' })),
      })
      const answer = machine.parseLaunch(ran.stdout)
      if (code === undefined) {
        assert.equal(answer.launched?.transport, 'pane', ran.stdout + ran.stderr)
        assert.equal(JSON.parse(readFileSync(machine.paneTicketPath(dirs.state, token), 'utf8')).rc, 'lane-x')
      } else {
        assert.equal(answer.refused?.code, code, ran.stdout + ran.stderr)
        assert.match(answer.refused?.why ?? '', /pane file version 4, which passes the Remote Control name beside its resume/)
        assert.ok(!existsSync(machine.claimPath(dirs.state, id)), 'refused before the claim')
      }
    }
  })

  test("'auto' with no slot: the launcher put in place at its hash's own name, and the copy for use by hand, before the deadline refuses it (F2)", async () => {
    const dirs = lab()
    const id = randomUUID()
    const ran = await underStub({
      stub,
      work,
      env: envOf(dirs),
      script: self => noWindow(withPolicy(machine.launchScriptText(launchInput(dirs, { id, where: 'auto', waitForExit: { pid: self.pid, created: self.created }, now: Date.now(), deadline: Date.now() - 1000 })))),
    })
    assert.equal(machine.parseLaunch(ran.stdout).refused?.code, 'late', ran.stdout + ran.stderr)
    const installed = machine.launchScriptPath(dirs.state)
    assert.ok(installed.endsWith(`claude-launch-${machine.LAUNCH_SCRIPT_SHA256.slice(0, 8)}.ps1`))
    assert.equal(createHash('sha256').update(readFileSync(installed)).digest('hex'), machine.LAUNCH_SCRIPT_SHA256)
    assert.equal(readFileSync(machine.launchHandPath(dirs.state), 'utf8'), machine.LAUNCH_SCRIPT_TEXT)
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)))
  })

  test("'auto' with the claim held: refused claim after the install, and nothing placed", async () => {
    const dirs = lab()
    const id = randomUUID()
    mkdirSync(join(dirs.state, 'claims'), { recursive: true })
    writeFileSync(machine.claimPath(dirs.state, id), claimText(`launch:${randomUUID()}`, 4))
    const ran = await underStub({
      stub,
      work,
      env: envOf(dirs),
      script: self => noWindow(withPolicy(machine.launchScriptText(launchInput(dirs, { id, where: 'auto', waitForExit: { pid: self.pid, created: self.created }, now: Date.now(), deadline: Date.now() + 60_000 })))),
    })
    assert.equal(machine.parseLaunch(ran.stdout).refused?.code, 'claim', ran.stdout + ran.stderr)
    assert.ok(existsSync(machine.launchScriptPath(dirs.state)))
  })
})

/** The window's own script, out of a launch script: its single-quoted literal, quotes undoubled (as launch.test.ts reads it). */
function innerOf(script) {
  const from = script.indexOf("$inner = '") + "$inner = '".length
  let end = from
  for (let i = from; i < script.length; i += 1) {
    if (script[i] === "'" && script[i + 1] === "'") {
      i += 1
      continue
    }
    if (script[i] === "'") {
      end = i
      break
    }
  }
  assert.ok(end > from, 'the window script is in the launch script')
  return script.slice(from, end).split("''").join("'")
}

/**
 * The file a window's script deletes as its second line, right after it sets its launch's start signal: its own,
 * as the launch named it (windowScriptPath).
 */
function fileOf(inner) {
  const path = /^try \{ \$launchSignal = \[Threading\.EventWaitHandle\]::OpenExisting\('[^']+'\); [^\r\n]*\r\ntry \{ \[IO\.File\]::Delete\('([^']+)'\) \} catch \{ \}\r\n/.exec(inner)?.[1]
  assert.ok(path !== undefined, "the window's script sets its start signal, then deletes its own file")
  return path
}

/**
 * The window's script, run as Start-Process runs it, but hidden and here: written where the launch writes
 * it (UTF-8 with its byte order mark), then Windows PowerShell with -NoProfile -ExecutionPolicy Bypass
 * -File. Its Enter prompts are answered on standard input. Its output, its exit code, the claude runs it
 * made, and whether its file is still there once it has ended (`fileLeft`). `onOut`, when given, sees the
 * output so far each time more comes. `shell`: the interpreter, Windows PowerShell unless a test gives
 * PowerShell 7's pwsh.exe.
 */
function runWindow(inner, dirs, extra = {}, onOut = undefined, shell = WINDOWS_POWERSHELL) {
  const file = fileOf(inner)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, String.fromCharCode(0xfeff) + inner, 'utf8')
  const env = envOf(dirs, extra)
  return new Promise(resolve => {
    const child = spawn(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { env, cwd: dirs.root, windowsHide: true })
    let out = ''
    const more = chunk => {
      out += chunk
      onOut?.(out)
    }
    child.stdout.on('data', more)
    child.stderr.on('data', more)
    const timer = setTimeout(() => child.kill(), 90_000)
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ code, out, runs: runsOf(dirs), fileLeft: existsSync(file) })
    })
    child.stdin.end('\r\n\r\n\r\n')
  })
}

/** A window's launch in the lab, not waiting (no old process here), its claim in place, the launcher installed. */
function windowLab(change = {}) {
  const dirs = lab()
  const input = launchInput(dirs, { checks: { live: true, floor: true, input: true }, heavySlotRoot: null, maxSessions: 12, ...change })
  const inner = innerOf(machine.launchScriptText(input))
  mkdirSync(join(dirs.state, 'claims'), { recursive: true })
  writeFileSync(machine.claimPath(dirs.state, input.id), claimText(input.claim, 4))
  writeFileSync(machine.launchScriptPath(dirs.state), machine.LAUNCH_SCRIPT_TEXT)
  labs.set(input, dirs)
  return { dirs, input, inner }
}

/** The folders of a windowLab, by its input. */
const labs = new Map()
const windowLabDirs = input => labs.get(input)

describe("the window's own script, run as the window runs it (hidden, here)", { skip: windowsPowerShellSkip, concurrency: 2 }, () => {
  test('claude-launch.ps1 from its hashed name, with every config folder: claude --resume <id> in the folder, the launch environment applied', async () => {
    const { dirs, input, inner } = windowLab()
    const ran = await runWindow(inner, dirs)
    assert.equal(ran.runs.length, 1, ran.out)
    const [only] = ran.runs
    assert.deepEqual(only.args, ['--resume', input.id])
    assert.equal(only.cwd, dirs.folder)
    for (const name of [...machine.LAUNCH_ENV_CLEAR, ...machine.LAUNCH_ENV_DROP]) assert.ok(!only.env.includes(name), `${name} is cleared`)
    assert.equal(only.forceIsOne, true)
    assert.equal(only.reapIsOne, true)
    // The run ended within seconds: the window says how to resume by hand, and waits for Enter.
    assert.match(ran.out, /Claude Code ended \(exit code 0\)\./)
    assert.equal(ran.code, 0)
    // Its own file, the launch's alone, named by its claim: gone once it ran.
    assert.equal(fileOf(inner), machine.windowScriptPath(dirs.state, input.claim.slice('launch:'.length)))
    assert.equal(ran.fileLeft, false, 'the window deletes its own file')
  })

  test('a launcher whose hash changed after the launch put it there: not run, and the window says so', async () => {
    const { dirs, input, inner } = windowLab()
    writeFileSync(machine.launchScriptPath(dirs.state), `${machine.LAUNCH_SCRIPT_TEXT}# one line more\n`)
    const ran = await runWindow(inner, dirs)
    assert.equal(ran.runs.length, 0, ran.out)
    assert.match(ran.out, /claude-launch\.ps1 is not at .+ with the SHA-256 this plugin ships/)
    assert.ok(!existsSync(machine.claimPath(dirs.state, input.id)), 'a window that refuses gives the claim back (N5)')
    assert.match(ran.out, /Once it is safe, resume it yourself: & '.+claude-launch\.ps1' -Resume [0-9a-f-]{36} -Dir '.+'/)
    assert.equal(ran.code, 1)
    assert.equal(ran.fileLeft, false, 'a refusing window deletes its own file too')
  })

  test("a folder with a name past ASCII: read whole from the window's file (its byte order mark), and resumed there", async () => {
    const { dirs, input } = windowLab()
    const folder = join(dirs.root, 'café über 中')
    mkdirSync(folder)
    const inner = innerOf(machine.launchScriptText({ ...input, folder }))
    const ran = await runWindow(inner, dirs)
    assert.equal(ran.runs.length, 1, ran.out)
    assert.equal(ran.runs[0].cwd, folder)
  })

  test('a claim that names another launch: not run', async () => {
    const { dirs, input, inner } = windowLab()
    writeFileSync(machine.claimPath(dirs.state, input.id), claimText(`launch:${randomUUID()}`, 4))
    const ran = await runWindow(inner, dirs)
    assert.equal(ran.runs.length, 0, ran.out)
    assert.match(ran.out, /the claim on it no longer names this window/)
    assert.ok(existsSync(machine.claimPath(dirs.state, input.id)), "another's claim is left alone")
  })

  test('a folder that is gone: not run', async () => {
    const { dirs, input, inner } = windowLab()
    rmSync(dirs.folder, { recursive: true, force: true })
    const ran = await runWindow(inner, dirs)
    assert.equal(ran.runs.length, 0, ran.out)
    assert.match(ran.out, /its folder .+ is not there/)
    assert.ok(!existsSync(machine.claimPath(dirs.state, input.id)), 'a window that refuses gives the claim back (N5)')
  })

  test('claude-launch.ps1 that stops on an error is caught: the window says so and how to resume, and waits (F3)', async () => {
    // The script the window runs, hash and all, made to throw: a policy or a locked claude.exe does so.
    const { dirs, input } = windowLab()
    const inner = innerOf(machine.launchScriptText(input)).split('  & $launchPath -Resume').join("  throw 'claude.exe is locked by an update'; & $launchPath -Resume")
    const ran = await runWindow(inner, dirs)
    assert.equal(ran.runs.length, 0, ran.out)
    assert.match(ran.out, /claude-launch\.ps1 stopped on an error, so the session may not have resumed here: claude\.exe is locked by an update/)
    assert.match(ran.out, /Once it is safe, resume it yourself: & '.+claude-launch\.ps1' -Resume [0-9a-f-]{36} -Dir '.+'/)
    assert.equal(ran.code, 1)
  })

  test("D2: the launcher refusing (no claude.exe, its exit 2) or claude ending non-zero gives this launch's claim back; a normal end, even a short one, leaves it", async () => {
    const refused = windowLab()
    rmSync(join(refused.dirs.home, '.local', 'bin', 'claude.exe'))
    const nothing = await runWindow(refused.inner, refused.dirs)
    assert.equal(nothing.runs.length, 0, nothing.out)
    assert.match(nothing.out, /no claude\.exe was found/)
    assert.match(nothing.out, /Claude Code ended \(exit code 2\)\./)
    assert.ok(!existsSync(machine.claimPath(refused.dirs.state, refused.input.id)), `given back\n${nothing.out}`)
    assert.equal(nothing.code, 2, nothing.out)
    const ended = windowLab()
    const seven = await runWindow(ended.inner, ended.dirs, { STUB_EXIT: '7' })
    assert.equal(seven.runs.length, 1, seven.out)
    assert.ok(!existsSync(machine.claimPath(ended.dirs.state, ended.input.id)), `given back\n${seven.out}`)
    assert.equal(seven.code, 7, seven.out)
    const normal = windowLab()
    const zero = await runWindow(normal.inner, normal.dirs)
    assert.equal(zero.code, 0, zero.out)
    assert.ok(existsSync(machine.claimPath(normal.dirs.state, normal.input.id)), `left\n${zero.out}`)
  })
})

describe('S3: the window waits for the old process by its handle, keeps waiting, and records a refusal', { skip: windowsPowerShellSkip, concurrency: 2 }, () => {
  /** The window's first wait, shortened from 10 minutes to 2 seconds for the test: nothing else changes. */
  /** The window's looks, shortened from 30 s to 1 s, and its 10-minute line to 2 s, for the test: nothing else changes. */
  const shortWait = (inner, waitFor) => {
    const look = `$gone = Wait-Gone ${waitFor.pid} '${waitFor.created}' ${machine.WAIT_POLL_SECONDS}`
    const long = `$waitClock.Elapsed.TotalSeconds -ge ${machine.WAIT_SECONDS}`
    assert.ok(inner.includes(look) && inner.includes(long), 'the wait lines as the window has them')
    return inner.split(look).join(`$gone = Wait-Gone ${waitFor.pid} '${waitFor.created}' 1`).split(long).join('$waitClock.Elapsed.TotalSeconds -ge 2')
  }

  test('a process that outlasts the first wait is waited for until it goes, and then the session resumes (no refusal, no giving up)', async () => {
    const dirs = lab()
    // Kept running until the window has said it keeps waiting, however long the window takes to start
    // under load; stopped then, so the wait ends because the process went.
    const old = await holder({ stub, work, env: envOf(dirs), ms: 60_000 })
    try {
      const { inner, input } = windowLab({ waitForExit: { pid: old.pid, created: old.created }, checks: {} })
      void dirs
      const ran = await runWindow(shortWait(inner, { pid: old.pid, created: old.created }), windowLabDirs(input), {}, out => {
        if (out.includes('It has not exited after')) old.stop()
      })
      assert.match(ran.out, /It has not exited after 10 minutes\. This window keeps waiting while the move that opened it stands, and resumes the session when it goes\./)
      assert.doesNotMatch(ran.out, /still running/)
      assert.equal(ran.runs.length, 1, ran.out)
      assert.deepEqual(ran.runs[0].args, ['--resume', input.id])
    } finally {
      old.stop()
    }
  })

  test('a process id the system gave to another process is not the one waited for: no wait, the session resumes', async () => {
    const dirs = lab()
    const other = await holder({ stub, work, env: envOf(dirs), ms: 60_000 })
    try {
      // Its start time an hour off: the pid is another process's now.
      const waitFor = { pid: other.pid, created: String(BigInt(other.created) - 36_000_000_000n) }
      const { inner, input } = windowLab({ waitForExit: waitFor, checks: {} })
      const started = Date.now()
      const ran = await runWindow(inner, windowLabDirs(input))
      assert.equal(ran.runs.length, 1, ran.out)
      assert.ok(Date.now() - started < 60_000, 'no wait for the pid')
    } finally {
      other.stop()
    }
  })

  test('R4: a move taken back while the window waits (its claim released) ends the wait at once: refused, said and recorded', async () => {
    const dirs = lab()
    const old = await holder({ stub, work, env: envOf(dirs), ms: 60_000 })
    try {
      const waitFor = { pid: old.pid, created: old.created }
      const waiting = windowLab({ waitForExit: waitFor, checks: {} })
      const running = runWindow(shortWait(waiting.inner, waitFor), waiting.dirs)
      // A few looks in, the switch is taken back: its claim released.
      await new Promise(resolve => setTimeout(resolve, 5000))
      rmSync(machine.claimPath(waiting.dirs.state, waiting.input.id), { force: true })
      const taken = Date.now()
      const ran = await running
      assert.ok(Date.now() - taken < 20_000, `the wait ended at once, not when the old process went\n${ran.out}`)
      assert.equal(ran.runs.length, 0, ran.out)
      assert.match(ran.out, /the claim on it no longer names this window/)
      assert.match(machine.readRefused(readFileSync(machine.refusedPath(waiting.dirs.state, waiting.input.id), 'utf8'))?.why ?? '', /no longer names this window/)
    } finally {
      old.stop()
    }
  })

  test('R3 (delta): a claim that cannot be read for a moment (held open by a writer) keeps the window waiting; it resumes when the old process goes', async () => {
    const dirs = lab()
    const old = await holder({ stub, work, env: envOf(dirs), ms: 9000 })
    try {
      const waitFor = { pid: old.pid, created: old.created }
      const waiting = windowLab({ waitForExit: waitFor, checks: {} })
      const claim = machine.claimPath(waiting.dirs.state, waiting.input.id)
      // A writer holds the lock open, sharing nothing, for 4 seconds of the wait's looks.
      const blocker = spawn(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', `$s = [IO.File]::Open('${claim}', 'Open', 'ReadWrite', 'None'); Start-Sleep -Seconds 4; $s.Dispose()`], { windowsHide: true, stdio: 'ignore' })
      const ran = await runWindow(shortWait(waiting.inner, waitFor), waiting.dirs)
      blocker.kill()
      assert.doesNotMatch(ran.out, /no longer names this window/)
      assert.equal(ran.runs.length, 1, ran.out)
    } finally {
      old.stop()
    }
  })

  test('a refusal and an error are recorded at refused\\<id>.json for whoever comes looking; a run that resumes records none', async () => {
    const refused = windowLab()
    writeFileSync(machine.launchScriptPath(refused.dirs.state), `${machine.LAUNCH_SCRIPT_TEXT}# one line more\n`)
    await runWindow(refused.inner, refused.dirs)
    const record = machine.readRefused(readFileSync(machine.refusedPath(refused.dirs.state, refused.input.id), 'utf8'))
    assert.ok(record !== undefined, 'a record of its shape')
    assert.equal(record.id, refused.input.id)
    assert.equal(record.kind, 'resume')
    assert.equal(record.by, refused.input.claim)
    assert.equal(record.folder, refused.input.folder)
    assert.match(record.why, /claude-launch\.ps1 is not at .+ with the SHA-256 this plugin ships/)
    const threw = windowLab()
    const inner = threw.inner.split('  & $launchPath -Resume').join("  throw 'claude.exe is locked by an update'; & $launchPath -Resume")
    await runWindow(inner, threw.dirs)
    assert.match(machine.readRefused(readFileSync(machine.refusedPath(threw.dirs.state, threw.input.id), 'utf8'))?.why ?? '', /stopped on an error: claude\.exe is locked by an update/)
    // An early end with a code of its own, not the launcher's 2: recorded too, with the code.
    const ended = windowLab()
    await runWindow(ended.inner, ended.dirs, { STUB_EXIT: '9' })
    assert.match(machine.readRefused(readFileSync(machine.refusedPath(ended.dirs.state, ended.input.id), 'utf8'))?.why ?? '', /ended within a minute with exit code 9, so the conversation may not be running/)
    // Each also in a file of its own, the same record.
    const names = readdirSync(join(ended.dirs.state, 'refused'))
    const own = machine.unreadRefused(names, ended.input.id, '', Date.now())
    assert.equal(own.length, 1, names.join(', '))
    assert.equal(readFileSync(join(ended.dirs.state, 'refused', own[0]), 'utf8'), readFileSync(machine.refusedPath(ended.dirs.state, ended.input.id), 'utf8'))
    const fine = windowLab()
    await runWindow(fine.inner, fine.dirs)
    assert.ok(!existsSync(machine.refusedPath(fine.dirs.state, fine.input.id)), 'none for a run that resumed')
  })
})

// ---------------------------------------------------------------------------------------------
// A window's launch from end to end: the launch script run under the stub as a restart runs it (it waits
// for its caller), its Start-Process a recording function (stub.mjs's recordWindow: it opens nothing), and
// then the very command the window would have been started with, run here hidden: the interpreter the
// launch chose, the window script, claude-launch.ps1 -Wrapper, the claude wrapper's verified copy the
// launch put in place, and the stub as claude. The stub, as self-restart would, runs the probe under itself
// and leaves the wrapper a ticket, so the restart from that window is taken in that window.

const PWSH = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe')
const hasPwsh = existsSync(PWSH)
const SYSTEM_ROOT = process.env.SystemRoot ?? 'C:\\Windows'
/** The token a ticket is built with before the stub puts the tab's own in its place. */
const PLACEHOLDER = '00000000-0000-4000-8000-000000000000'
/** Where the launch script reads the Program Files folder: Windows' own name for it, never a variable. */
const PROGRAM_FILES = "[Environment]::GetFolderPath('ProgramFiles')"
/** The part of the interpreter rule that holds pwsh.exe's path to its shape. */
const SHAPE = `$pwsh -cmatch '${machine.PWSH_PATH.source.replace(/\$$/, '\\z')}'`
/** The line of the interpreter rule that holds pwsh.exe to version 7 or later. */
const VERSION = 'if ($pwshOk) { try { $pwshOk = [Diagnostics.FileVersionInfo]::GetVersionInfo($pwsh).FileMajorPart -ge 7 } catch { $pwshOk = $false } }'

/**
 * A launch script whose Program Files folder is `folder` (a test can't change Windows' own): the one place
 * the interpreter rule reads it, made a literal. With `aside` ('shape' or 'version'), that check of the
 * rule is set aside too, so the other is all that stands; with 'both', both are, so a pwsh.exe that is
 * there passes (a test's own file, never run: the window is only recorded).
 */
function withProgramFiles(script, folder, aside = undefined) {
  assert.equal(script.split(PROGRAM_FILES).length, 2, 'the interpreter rule reads the Program Files folder once')
  assert.ok(!/['"]/.test(folder))
  let placed = script.split(PROGRAM_FILES).join(`'${folder}'`)
  for (const [name, check, instead] of [
    ['shape', SHAPE, "$pwsh -cmatch '.'"],
    ['version', VERSION, ''],
  ]) {
    if (aside !== name && aside !== 'both') continue
    assert.equal(placed.split(check).length, 2, `the ${name} check is there once`)
    placed = placed.split(check).join(instead)
  }
  return placed
}

/**
 * The launch of a window that resumes `id` in its folder, run under the stub, its Start-Process recorded (as
 * `recorded` says: recordWindow's; by default a window that begins as a real one does): the answer, the input,
 * what the window was given, and what the watch did (`placed` or `killed`: its looks and the ms since the
 * first, measured inside the script). Group Policy from the test's own empty hives, unless `change` put
 * hives of its own in their place: a test not about Group Policy never depends on this machine's.
 */
async function launchWindow(dirs, id, extra, change = script => script, more = {}, recorded = {}) {
  const record = join(dirs.root, 'window.json')
  let input
  const ran = await underStub({
    stub,
    work,
    env: envOf(dirs, extra),
    script: self => {
      input = launchInput(dirs, { id, waitForExit: { pid: self.pid, created: self.created }, now: Date.now(), deadline: Date.now() + 60_000, tool: 'self-restart', ...more })
      const changed = change(machine.launchScriptText(input))
      return recordWindow(changed.includes(HIVES) ? withPolicy(changed) : changed, record, recorded)
    },
  })
  const read = path => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined)
  return { ran, input, answer: machine.parseLaunch(ran.stdout), window: read(record), placed: read(`${record}.placed`), killed: read(`${record}.killed`), file: machine.windowScriptPath(dirs.state, input.claim.slice('launch:'.length)) }
}

/**
 * The recorded window's command run here, hidden, as Start-Process would have started it. Its Enter prompts
 * are answered at once; or, with `enterAfter`, only once the output matches it and the window is still
 * running 1.5 s later (`waited`): a window that waits for Enter is still there, one that closed on it isn't.
 * With `verbatim`, the very command line Windows PowerShell 5.1's Start-Process builds: the program quoted,
 * then its arguments joined by a space, as they are, nothing quoted again.
 */
function openRecorded(window, dirs, extra, enterAfter = undefined, verbatim = false) {
  const env = envOf(dirs, extra)
  return new Promise(resolve => {
    // Windows PowerShell's Start-Process joins its arguments into one command line as they are, so the quotes
    // around the script's path are the command line's: by default spawn quotes for itself.
    const child = verbatim
      ? spawn(window.file, [window.args.join(' ')], { env, cwd: dirs.root, windowsHide: true, windowsVerbatimArguments: true, argv0: `"${window.file}"` })
      : spawn(
          window.file,
          window.args.map(arg => (/^".*"$/.test(arg) ? arg.slice(1, -1) : arg)),
          { env, cwd: dirs.root, windowsHide: true },
        )
    let out = ''
    let waited = false
    let answered = false
    const more = chunk => {
      out += chunk
      if (enterAfter === undefined || answered || !enterAfter.test(out)) return
      answered = true
      setTimeout(() => {
        waited = child.exitCode === null
        child.stdin.end('\r\n\r\n\r\n')
      }, 1500)
    }
    child.stdout.on('data', more)
    child.stderr.on('data', more)
    const timer = setTimeout(() => child.kill(), 150_000)
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ code, out, runs: runsOf(dirs), pid: child.pid, waited })
    })
    if (enterAfter === undefined) child.stdin.end('\r\n\r\n\r\n')
  })
}

/** A ticket the plugins write (paneTicket), for the stub to leave: {TOKEN} for the tab's token, "{NOW}" (or `at`) for its time. */
const ticketOf = (resume, by, dir, configDirs, at = '{NOW}') => {
  const built = JSON.parse(machine.paneTicket({ token: PLACEHOLDER, resume, by, dir, at: 1, configDirs }))
  return JSON.stringify({ ...built, token: '{TOKEN}', at })
}

/**
 * A restart's window, end to end: `programFiles` (the real one, or the Windows folder, of the standard
 * shape and with no PowerShell 7 in it), `restricted` (a Restricted execution policy for these processes
 * alone), `copy` ('ok', 'missing', 'changed': the wrapper's copy as the launch left it, or not), `plan` (the
 * tickets the stub leaves, by run, given the run's folders and the launch's input; by default one for the
 * same conversation, as self-restart would), `holdOther` (another claude.exe naming the second
 * conversation on its command line, all along), `enterAfter` (see openRecorded), `probe` (the stub runs
 * the probe under itself at each run), `exit` (each claude run's exit code), `more` (more of the launch's input,
 * given the run's folders: Remote Control and a first prompt, #63), `beforeOpen` (run between the launch and its window),
 * `local` (the LOCALAPPDATA folder's own name, so the state folder and the window's file are under it), `verbatim`
 * (see openRecorded). Its answer names the window's own file (`windowFile`), its bytes as the launch wrote them
 * (`written`), and whether it is still there once the window ran (`windowFileLeft`).
 */
async function windowRun({ programFiles = 'real', restricted = false, copy = 'ok', plan = (r, input) => ({ 1: ticketOf(r.id, input.claim, r.dirs.folder, [r.dirs.config]) }), holdOther = false, enterAfter = undefined, probe = true, exit = '0', more = () => ({}), beforeOpen = () => {}, local = 'local', verbatim = false } = {}) {
  const dirs = lab({ local })
  const id = randomUUID()
  const other = randomUUID()
  const otherFolder = join(dirs.root, 'other folder')
  mkdirSync(otherFolder)
  for (const [conversation, folder] of [
    [id, dirs.folder],
    [other, otherFolder],
  ]) {
    mkdirSync(join(dirs.config, 'projects', machine.projectName(folder)), { recursive: true })
    writeFileSync(join(dirs.config, 'projects', machine.projectName(folder), `${conversation}.jsonl`), '{"type":"user"}\n')
  }
  const extra = restricted ? { PSExecutionPolicyPreference: 'Restricted' } : {}
  // 'none': the Windows folder, of the standard shape (a drive and one folder) and with no PowerShell 7 in
  // it, so only the check that pwsh.exe is there turns the window to Windows PowerShell.
  if (programFiles !== 'real') assert.ok(machine.PWSH_PATH.test(machine.pwshPath(SYSTEM_ROOT)) && !existsSync(machine.pwshPath(SYSTEM_ROOT)), `${SYSTEM_ROOT} is of the shape, with no PowerShell 7 in it`)
  const launched = await launchWindow(dirs, id, extra, programFiles === 'real' ? undefined : script => withProgramFiles(script, SYSTEM_ROOT), more(dirs))
  // The window's own script, as the launch wrote it for the window to run.
  const windowFile = machine.windowScriptPath(dirs.state, launched.input.claim.slice('launch:'.length))
  const written = existsSync(windowFile) ? readFileSync(windowFile) : undefined
  const wrapperCopy = machine.wrapperScriptPath(dirs.state)
  const installed = existsSync(wrapperCopy) ? readFileSync(wrapperCopy) : undefined
  if (copy === 'missing') rmSync(wrapperCopy, { force: true })
  if (copy === 'changed') writeFileSync(wrapperCopy, `${machine.WRAPPER_SCRIPT_TEXT}# one line more\n`)
  // The stub, as self-restart would: the probe under itself, then a ticket for the wrapper.
  const planDir = join(dirs.root, 'plan')
  mkdirSync(planDir)
  for (const [n, text] of Object.entries(plan({ dirs, id, other, otherFolder }, launched.input))) writeFileSync(join(planDir, `${n}.json`), text)
  const probeIn = join(dirs.root, 'probe.ps1')
  writeFileSync(probeIn, machine.probeScript({ ids: [id, other], configDirs: [dirs.config] }))
  const call = machine.powershellCall(WINDOWS_POWERSHELL, '')
  const stubExtra = {
    STUB_PLAN: planDir,
    STUB_EXIT: exit,
    ...(probe ? { STUB_CHILD_EXE: call.argv[0], STUB_CHILD_ARGS: call.argv.slice(1).join(' '), STUB_CHILD_STDIN: probeIn, STUB_CHILD_OUT: join(dirs.root, 'probe-{RUN}.out'), STUB_CHILD_ERR: join(dirs.root, 'probe-{RUN}.err') } : {}),
  }
  beforeOpen(dirs)
  const held = holdOther ? await holder({ stub, work, env: envOf(dirs), args: ['--resume', other], ms: 120_000 }) : undefined
  try {
    const opened = launched.window === undefined ? undefined : await openRecorded(launched.window, dirs, { ...extra, ...stubExtra }, enterAfter, verbatim)
    const probeOf = n => {
      const path = join(dirs.root, `probe-${n}.out`)
      return existsSync(path) ? machine.parseProbe(readFileSync(path, 'utf8')) : { error: 'no probe output' }
    }
    return { dirs, id, other, otherFolder, launched, installed, opened, probeOf, held, windowFile, written, windowFileLeft: existsSync(windowFile) }
  } finally {
    held?.stop()
  }
}

/** A claim lock as a move's launch takes one, naming `by`, for the stub's ticket to a second conversation. */
const lockFor = (dirs, id, by) => {
  mkdirSync(join(dirs.state, 'claims'), { recursive: true })
  writeFileSync(machine.claimPath(dirs.state, id), claimText(by, 4))
}

/** Two FILETIMEs within 1 ms, as the plugins compare a pane file's start with its process's. */
const nearTicks = (a, b) => BigInt(a) - BigInt(b) <= 10_000n && BigInt(b) - BigInt(a) <= 10_000n

// Each test that runs the recorded window for real (windowRun) skips, saying why, where this machine's own Group
// Policy would stop the window's file in the interpreter it runs: PowerShell 7 when the launch would choose it
// here (its standard path, the launch's hives the test's own empty ones), Windows PowerShell otherwise. A test that
// only launches, never running the window, never skips for policy.
/** The skip of a test whose recorded window runs in the interpreter the launch chooses on this machine. */
const chosenShellSkip = isWindows && policySkip(hasPwsh ? PWSH : WINDOWS_POWERSHELL)
/** The skip of a test whose recorded window runs in Windows PowerShell (no PowerShell 7 to choose). */
const windowsShellSkip = isWindows && policySkip(WINDOWS_POWERSHELL)

describe("a window's launch, end to end: the interpreter it chose, the wrapper's verified copy, and the restart from it in the same window", { skip: !isWindows && 'Windows only', concurrency: 2 }, () => {
  test(`PowerShell 7 at its standard path${hasPwsh ? '' : ' (not on this machine: Windows PowerShell)'}: the window runs in it, claude right under it through the wrapper, and its restart comes back in it (pane)`, { skip: chosenShellSkip }, async () => {
    const r = await windowRun()
    const shell = hasPwsh ? PWSH : WINDOWS_POWERSHELL
    assert.equal(r.launched.answer.launched?.transport, 'window', r.launched.ran.stdout + r.launched.ran.stderr)
    // (c) The interpreter rule, and the command: -NoProfile, Bypass for the window's scripts, -File and the window's own file, quoted.
    assert.equal(r.launched.window.file.toLowerCase(), shell.toLowerCase())
    assert.deepEqual(r.launched.window.args, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', `"${r.windowFile}"`])
    // Written whole by the launch: UTF-8 with its byte order mark, the window's script and nothing else; gone once the window ran.
    assert.deepEqual([...(r.written ?? Buffer.alloc(0)).subarray(0, 3)], [0xef, 0xbb, 0xbf])
    assert.equal(r.written?.subarray(3).toString('utf8'), innerOf(machine.launchScriptText(r.launched.input)))
    assert.equal(r.windowFileLeft, false, 'the window deletes its own file')
    // The wrapper's copy put in place by the launch, at its hash's name, byte for byte.
    assert.equal(r.installed?.toString('utf8'), machine.WRAPPER_SCRIPT_TEXT)
    assert.equal(createHash('sha256').update(r.installed).digest('hex'), machine.WRAPPER_SCRIPT_SHA256)
    const { opened } = r
    assert.equal(opened.runs.length, 2, opened.out)
    const [first, second] = opened.runs
    // (a) claude.exe right under the window's PowerShell, a fresh token, the pane file (version 4, hosted) naming that process.
    assert.deepEqual(first.args, ['--resume', r.id])
    assert.equal(first.cwd, r.dirs.folder)
    assert.equal(first.parent?.pid, opened.pid, 'claude.exe runs right under the window')
    assert.equal(first.parent?.path?.toLowerCase(), shell.toLowerCase())
    assert.ok(first.token !== null && first.token !== '00000000-0000-4000-a000-0000000000ff', `a fresh CLAUDE_PANE_TOKEN (${first.token})`)
    const pane = machine.parsePane(first.pane ?? '')
    assert.ok(!('why' in pane) && pane.v === 5 && pane.pid === opened.pid && pane.hosted === true, `the pane file names the window, hosted (${first.pane})`)
    assert.ok(nearTicks(pane.started, first.parent.created), 'by its start too')
    // (d) The launch environment, NO_COLOR and the rest cleared; the token the wrapper's own.
    for (const name of [...machine.LAUNCH_ENV_CLEAR, 'PSExecutionPolicyPreference']) assert.ok(!first.env.includes(name), `${name} is cleared`)
    assert.ok(first.forceIsOne && first.reapIsOne)
    assert.ok(first.env.includes('CLAUDE_PANE_TOKEN'))
    // In PowerShell 7, the window leaves the module path as 7 makes it: no Windows PowerShell under the
    // window beside claude (5.1's folders alone would load 5.1's copies of 7's modules through one, all its life).
    if (hasPwsh) assert.deepEqual(first.shellSiblings, [], 'no powershell.exe under the PowerShell 7 window')
    // (e) The probe the restart would take, run under that claude.exe: this tab, by pickLaunchTransport and pickTransport alike.
    const probe = r.probeOf(1)
    assert.ok(!('error' in probe), JSON.stringify(probe))
    assert.equal(machine.paneFallback(probe, pane), undefined)
    assert.deepEqual(machine.pickLaunchTransport(probe, null, { replacing: true, pane: { token: first.token, pane }, configCount: 1, needsLeft: false }), { where: { pane: { token: first.token } } })
    assert.deepEqual(machine.pickTransport(probe, r.id, r.other, r.otherFolder, { token: first.token, pane }), { transport: 'pane', token: first.token, folder: r.otherFolder })
    // The restart itself: the ticket the plugins write (paneTicket, version 1), read by the window's copy, resumed in the same window.
    assert.deepEqual(second.args, ['--resume', r.id])
    assert.equal(second.parent?.pid, opened.pid, 'the restart runs in the same window')
    assert.equal(second.token, first.token)
    assert.equal(second.pane, first.pane)
    assert.equal(second.ticketPresent, false)
    assert.ok(opened.out.includes(`Resuming ${r.id} here, in ${r.dirs.folder}.`), opened.out)
    assert.ok(!opened.out.includes('the claude wrapper is not used'), opened.out)
  })

  test('no PowerShell 7 at its standard path, and a Restricted execution policy for these processes alone: the window is Windows PowerShell 5.1, and the wrapper works all the same', { skip: windowsShellSkip }, async () => {
    const r = await windowRun({ programFiles: 'none', restricted: true })
    assert.equal(r.launched.answer.launched?.transport, 'window', r.launched.ran.stdout + r.launched.ran.stderr)
    assert.equal(r.launched.window.file.toLowerCase(), WINDOWS_POWERSHELL.toLowerCase())
    const { opened } = r
    assert.equal(opened.runs.length, 2, opened.out)
    const [first, second] = opened.runs
    assert.equal(first.parent?.pid, opened.pid)
    assert.equal(first.parent?.path?.toLowerCase(), WINDOWS_POWERSHELL.toLowerCase())
    const pane = machine.parsePane(first.pane ?? '')
    assert.ok(!('why' in pane) && pane.pid === opened.pid, `the pane file names the window (${first.pane})`)
    assert.ok(!first.env.includes('PSExecutionPolicyPreference'), "the window's policy never reaches claude")
    assert.deepEqual(machine.pickLaunchTransport(r.probeOf(1), null, { replacing: true, pane: { token: first.token, pane }, configCount: 1, needsLeft: false }), { where: { pane: { token: first.token } } })
    assert.equal(second.parent?.pid, opened.pid, 'the restart runs in the same window')
    assert.deepEqual(second.args, ['--resume', r.id])
  })

  test("SW-L-5, WF-L-6: a LOCALAPPDATA named with a space and past ASCII: the window's own file under it, started by the very command line Windows PowerShell 5.1's Start-Process builds, found by -File, run, and gone", { skip: windowsShellSkip }, async () => {
    // Windows PowerShell by its known path (no PowerShell 7 to choose), and the recorded command run verbatim:
    // "<powershell.exe>" then the arguments joined by a space, the path's own quotes the only ones.
    const r = await windowRun({ local: 'app data é 中', plan: () => ({}), probe: false, programFiles: 'none', verbatim: true })
    assert.equal(r.launched.answer.launched?.transport, 'window', r.launched.ran.stdout + r.launched.ran.stderr)
    assert.ok(r.windowFile.includes('\\app data é 中\\claude-self-tools\\windows\\'), r.windowFile)
    assert.equal(r.launched.window.file.toLowerCase(), WINDOWS_POWERSHELL.toLowerCase())
    assert.deepEqual(r.launched.window.args, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', `"${r.windowFile}"`])
    assert.deepEqual([...(r.written ?? Buffer.alloc(0)).subarray(0, 3)], [0xef, 0xbb, 0xbf])
    const { opened } = r
    assert.equal(opened.runs.length, 1, opened.out)
    assert.deepEqual(opened.runs[0].args, ['--resume', r.id])
    assert.equal(r.windowFileLeft, false, 'the window read its file by that path, and deleted it')
  })

  test("a pwsh.exe under a Program Files folder not of the standard shape (a drive and one folder) is never the window's interpreter (the version check set aside, so the shape check stands alone)", async () => {
    const dirs = lab()
    // A file named pwsh.exe, where a folder deep in the temporary folder would put PowerShell 7: never run (the window is only recorded).
    // Not a program, so the version check would turn it away too: set aside, the shape check alone has to.
    const odd = mkdtempSync(join(work, 'odd-pf-'))
    mkdirSync(join(odd, 'PowerShell', '7'), { recursive: true })
    writeFileSync(join(odd, 'PowerShell', '7', 'pwsh.exe'), 'not a program')
    assert.ok(!machine.PWSH_PATH.test(machine.pwshPath(odd)))
    const launched = await launchWindow(dirs, randomUUID(), {}, script => withProgramFiles(script, odd, 'version'))
    assert.equal(launched.answer.launched?.transport, 'window', launched.ran.stdout + launched.ran.stderr)
    assert.equal(launched.window.file.toLowerCase(), WINDOWS_POWERSHELL.toLowerCase())
  })

  test('a pwsh.exe whose version is under 7 is never the window\'s interpreter (the shape check set aside, so the version check stands alone)', async () => {
    const dirs = lab()
    // The stub claude.exe, a program of version 0, where PowerShell 7 would be: never run (the window is only recorded).
    const old = mkdtempSync(join(work, 'old-pf-'))
    mkdirSync(join(old, 'PowerShell', '7'), { recursive: true })
    copyFileSync(stub, join(old, 'PowerShell', '7', 'pwsh.exe'))
    const launched = await launchWindow(dirs, randomUUID(), {}, script => withProgramFiles(script, old, 'shape'))
    assert.equal(launched.answer.launched?.transport, 'window', launched.ran.stdout + launched.ran.stderr)
    assert.equal(launched.window.file.toLowerCase(), WINDOWS_POWERSHELL.toLowerCase())
  })

  test("the wrapper's copy held open by another process while the launch puts it in place: the launch is never refused on it", async () => {
    const dirs = lab()
    const copy = machine.wrapperScriptPath(dirs.state)
    mkdirSync(dirs.state, { recursive: true })
    const ready = join(dirs.root, 'held.ready')
    // A writer that shares nothing, for the length of the launch: reading the copy's hash throws.
    const blocker = spawn(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', `$s = [IO.File]::Open('${copy}', 'OpenOrCreate', 'ReadWrite', 'None'); [IO.File]::WriteAllText('${ready}', 'held'); Start-Sleep -Seconds 30; $s.Dispose()`], { windowsHide: true, stdio: 'ignore' })
    try {
      const end = Date.now() + 20_000
      while (!existsSync(ready) && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 100))
      assert.ok(existsSync(ready), 'the copy is held')
      const launched = await launchWindow(dirs, randomUUID(), {})
      assert.equal(launched.answer.launched?.transport, 'window', launched.ran.stdout + launched.ran.stderr)
    } finally {
      blocker.kill()
    }
  })

  test('#63: a window launched with Remote Control under a name and a first prompt from a file: claude gets --remote-control <name>, then -- and the prompt, whole; the restart from that window resumes it with --resume <id> alone', { skip: chosenShellSkip }, async () => {
    const prompt = 'Brief: "resume, then report"\r\nKeep %PATH%, $x and `n as text -- all of it.'
    const r = await windowRun({
      more: dirs => {
        const promptFile = join(dirs.root, 'brief.txt')
        writeFileSync(promptFile, prompt)
        return { remoteControl: 'lane-n', promptFile }
      },
    })
    assert.equal(r.launched.answer.launched?.transport, 'window', r.launched.ran.stdout + r.launched.ran.stderr)
    const { opened } = r
    assert.equal(opened.runs.length, 2, opened.out)
    const [first, second] = opened.runs
    assert.deepEqual(first.args, ['--resume', r.id, '--remote-control', 'lane-n', '--', prompt])
    assert.equal(first.parent?.pid, opened.pid, 'through the wrapper, right under the window')
    // Sent once: the wrapper's restart in that window passes neither again.
    assert.deepEqual(second.args, ['--resume', r.id])
    assert.equal(second.parent?.pid, opened.pid)
  })

  test("#63: a window's launch whose prompt file is not there: refused 'prompt' before the claim, and no window", async () => {
    const dirs = lab()
    const id = randomUUID()
    const launched = await launchWindow(dirs, id, {}, undefined, { remoteControl: 'lane-n', promptFile: join(dirs.root, 'gone.txt') })
    assert.equal(launched.answer.refused?.code, 'prompt', launched.ran.stdout + launched.ran.stderr)
    assert.match(launched.answer.refused?.why ?? '', /the first prompt .+gone\.txt is not a file that is there$/)
    assert.equal(launched.answer.claim, undefined, 'no claim was taken')
    assert.equal(launched.window, undefined, 'no window')
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)))
  })

  test("#63, M1: a prompt the window would refuse (one bare word; a claude.cmd alone): the launch refuses 'prompt' with the real reason, before the claim, and opens no window", async () => {
    const dirs = lab()
    const id = randomUUID()
    const word = join(dirs.root, 'word.txt')
    writeFileSync(word, 'update')
    const refused = await launchWindow(dirs, id, {}, undefined, { promptFile: word })
    assert.equal(refused.answer.refused?.code, 'prompt', refused.ran.stdout + refused.ran.stderr)
    assert.match(refused.answer.refused?.why ?? '', /the first prompt .+word\.txt is one bare word, which claude runs as one of its own commands/)
    assert.equal(refused.answer.claim, undefined, 'no claim was taken')
    assert.equal(refused.window, undefined, 'no window')
    assert.ok(!existsSync(machine.claimPath(dirs.state, id)))
    // The same checks, for a claude only a batch file runs: the stub is the session here, and no claude.exe is where the window would look.
    const cmd = lab()
    rmSync(join(cmd.home, '.local'), { recursive: true, force: true })
    const bin = join(cmd.root, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'claude.cmd'), '@exit /b 9\r\n')
    const brief = join(cmd.root, 'brief.txt')
    writeFileSync(brief, 'a brief of two lines\r\nand more')
    const viaCmd = await launchWindow(cmd, randomUUID(), { PATH: [bin, join(SYSTEM_ROOT, 'System32'), SYSTEM_ROOT].join(';') }, undefined, { promptFile: brief })
    assert.equal(viaCmd.answer.refused?.code, 'prompt', viaCmd.ran.stdout + viaCmd.ran.stderr)
    assert.match(viaCmd.answer.refused?.why ?? '', /goes to claude\.exe alone, and the claude found here is .+claude\.cmd/)
    assert.equal(viaCmd.window, undefined)
  })

  test("#63, M1: a prompt file changed after the launch checked it: the window refuses it, records a refused prompt (never the last look), gives the claim back, offers no line that starts the session unbriefed, and waits", { skip: chosenShellSkip }, async () => {
    let file
    const r = await windowRun({
      more: dirs => {
        file = join(dirs.root, 'brief.txt')
        writeFileSync(file, 'a good brief of several words')
        return { remoteControl: 'lane-n', promptFile: file }
      },
      beforeOpen: () => writeFileSync(file, '/logout'),
      plan: () => ({}),
      probe: false,
      enterAfter: /its first prompt was refused/,
    })
    assert.equal(r.launched.answer.launched?.transport, 'window', r.launched.ran.stdout + r.launched.ran.stderr)
    const { opened } = r
    assert.equal(opened.runs.length, 0, opened.out)
    assert.equal(opened.code, machine.PROMPT_REFUSED_EXIT, opened.out)
    assert.equal(opened.waited, true, 'the window waited for Enter')
    assert.ok(!/yourself/.test(opened.out), opened.out)
    const record = machine.readRefused(readFileSync(machine.refusedPath(r.dirs.state, r.id), 'utf8'))
    assert.match(record?.why ?? '', /^claude-launch\.ps1 refused the first prompt .+brief\.txt, and started nothing: it starts with \//)
    assert.ok(!existsSync(machine.claimPath(r.dirs.state, r.id)), 'the claim is given back')
  })

  test("a switch from the window into another project's conversation: resumed in the same window, in that conversation's folder; the closing lines name it, not the window's first", { skip: chosenShellSkip }, async () => {
    // Each run ends with 1, so the window says how to resume by hand however long the runs took.
    const r = await windowRun({
      plan: (x, input) => {
        lockFor(x.dirs, x.other, input.claim)
        return { 1: ticketOf(x.other, input.claim, x.otherFolder, [x.dirs.config]) }
      },
      probe: false,
      exit: '1',
    })
    const { opened } = r
    assert.equal(opened.runs.length, 2, opened.out)
    const [first, second] = opened.runs
    assert.deepEqual(second.args, ['--resume', r.other])
    assert.equal(second.cwd, r.otherFolder)
    assert.equal(second.parent?.pid, opened.pid, 'in the same window')
    assert.equal(second.pane, first.pane)
    // Both runs end within seconds: the window says how to resume by hand, the conversation it resumed last.
    assert.ok(opened.out.includes(`-Resume ${r.other} -Dir '${r.otherFolder}'`), opened.out)
    assert.ok(!opened.out.includes(`-Resume ${r.id} `), opened.out)
  })

  for (const [name, setup] of [
    ['too old (an /exit held past 120 seconds)', { plan: (x, input) => ({ 1: ticketOf(x.id, input.claim, x.dirs.folder, [x.dirs.config], '{OLD}') }), why: /its time is not within the last 120 seconds/, conversation: x => x.id }],
    ['past the guard of 3 resumes within 30 seconds', { plan: (x, input) => Object.fromEntries([1, 2, 3, 4].map(n => [n, ticketOf(x.id, input.claim, x.dirs.folder, [x.dirs.config])])), why: /this window resumed 3 times within 30 seconds/, conversation: x => x.id, runs: 4 }],
    [
      'for a conversation open elsewhere (L2)',
      {
        plan: (x, input) => {
          lockFor(x.dirs, x.other, input.claim)
          return { 1: ticketOf(x.other, input.claim, x.otherFolder, [x.dirs.config]) }
        },
        holdOther: true,
        why: /it is open elsewhere: process \d+ names it on its command line \(L2\)/,
        conversation: x => x.other,
      },
    ],
  ]) {
    test(`a ticket the window's wrapper doesn't use, ${name}: the reason shown, the refusal recorded for that conversation, its claim given back, and the window kept open`, { skip: chosenShellSkip }, async () => {
      const r = await windowRun({ plan: setup.plan, holdOther: setup.holdOther === true, enterAfter: /was not resumed in this window/, probe: false })
      const { opened } = r
      const id = setup.conversation(r)
      assert.equal(opened.runs.length, setup.runs ?? 1, opened.out)
      // The wrapper's own line, the reason.
      assert.match(opened.out, new RegExp(`claude: the ticket to resume a session in this tab was not used: ${setup.why.source}`))
      // The window's line, and its wait for Enter: still there 1.5 s after it.
      assert.match(opened.out, new RegExp(`Session ${id} was not resumed in this window \\(${setup.why.source}\\)\\. The refusal is recorded at .+refused\\\\${id}\\.json\\.`))
      assert.equal(opened.waited, true, 'the window waited for Enter')
      assert.equal(opened.code, machine.WRAPPER_UNUSED_EXIT)
      const record = machine.readRefused(readFileSync(machine.refusedPath(r.dirs.state, id), 'utf8'))
      assert.ok(record !== undefined, 'a refused record of its shape')
      assert.equal(record.id, id)
      assert.equal(record.kind, 'resume')
      assert.equal(record.by, r.launched.input.claim)
      assert.match(record.why, /^the claude wrapper did not use the ticket to resume it in this window: /)
      assert.match(record.why, setup.why)
      // The move's claim on that conversation, given back: it named the ticket's.
      assert.ok(!existsSync(machine.claimPath(r.dirs.state, id)), 'the claim is given back')
    })
  }

  for (const copy of ['missing', 'changed']) {
    test(`the wrapper's copy ${copy === 'missing' ? 'gone' : 'changed'} after the launch put it there: claude starts directly in the window, and the window says why`, { skip: chosenShellSkip }, async () => {
      const r = await windowRun({ copy, plan: () => ({}), probe: false })
      const { opened } = r
      assert.equal(opened.runs.length, 1, opened.out)
      const [only] = opened.runs
      assert.deepEqual(only.args, ['--resume', r.id])
      assert.equal(only.parent?.pid, opened.pid)
      assert.equal(only.token, null)
      assert.equal(only.pane, null)
      const why = copy === 'missing' ? /its verified copy is not at .+claude-wrapper-[0-9a-f]{8}\.ps1/ : /is not the copy this launcher pins \(another SHA-256\)/
      const said = opened.out.split(/\r?\n/).filter(line => line.startsWith('claude-launch: the claude wrapper is not used: '))
      assert.equal(said.length, 1, opened.out)
      assert.match(said[0], why)
      assert.match(said[0], /\. Claude starts directly, so a restart from this session opens in a new window or tab\.$/)
    })
  }
})

describe("the window's own script file: left ones swept by a later launch", { skip: !isWindows && 'Windows only' }, () => {
  test('a later launch deletes only window scripts of the shape older than a stale claim, and writes its own whole', async () => {
    const dirs = lab()
    const folder = join(dirs.state, 'windows')
    mkdirSync(folder, { recursive: true })
    const old = (Date.now() - machine.CLAIM_STALE_MS - 60_000) / 1000
    const seed = (name, stale) => {
      const path = join(folder, name)
      writeFileSync(path, 'exit 9')
      if (stale) utimesSync(path, old, old)
      return path
    }
    const staleScript = seed(`${randomUUID()}.ps1`, true)
    const staleTemp = seed(`${randomUUID()}.ps1.${randomUUID().replaceAll('-', '')}.tmp`, true)
    const fresh = seed(`${randomUUID()}.ps1`, false)
    const otherName = seed('notes.ps1', true)
    const upper = seed(`${randomUUID().toUpperCase()}.ps1`, true)
    const launched = await launchWindow(dirs, randomUUID(), {})
    assert.equal(launched.answer.launched?.transport, 'window', launched.ran.stdout + launched.ran.stderr)
    assert.deepEqual([existsSync(staleScript), existsSync(staleTemp)], [false, false], 'stale ones of the shape are gone')
    assert.deepEqual([existsSync(fresh), existsSync(otherName), existsSync(upper)], [true, true, true], 'a fresh one, and any other name, are left')
    // Its own: the window was only recorded here, so its file is still there, whole, with the byte order mark.
    const own = machine.windowScriptPath(dirs.state, launched.input.claim.slice('launch:'.length))
    const bytes = readFileSync(own)
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf])
    assert.equal(bytes.subarray(3).toString('utf8'), innerOf(machine.launchScriptText(launched.input)))
    assert.deepEqual(launched.window.args, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', `"${own}"`])
  })
})

// ---------------------------------------------------------------------------------------------
// A Group Policy execution policy, read as the launch reads it but from hives of the test's own (never the
// registry, which a test may not write and whose real policy would change the answers), and a window's file
// the window never read. The window is only recorded, or its Start-Process throws: nothing opens. The hives
// and the keys: stub.mjs's withPolicy, HIVES, CORE_KEY and WINDOWS_KEY.

/** No PowerShell 7 (the Windows folder, of the standard shape and with none in it), and the hives given. */
const windowsOnly = hives => script => withPolicy(withProgramFiles(script, SYSTEM_ROOT), hives)

/**
 * A launch script with the floor's lines taken out: from `$freeKb = $null` through the cap's refusal (machine.ts
 * floorLines and COUNT_SESSIONS), so a case doesn't depend on this runner's memory or session count. The
 * `Test-Exited` definition among them stays, as RECHECK and other lines read it. Throws unless the whole floor is
 * there once, so a changed floor fails the case rather than passing a half-stripped script.
 */
const withoutFloor = script => {
  const lines = script.split('\n')
  const bare = line => line.replace(/\r$/, '')
  const start = lines.findIndex(line => bare(line) === '$freeKb = $null')
  const end = lines.findIndex(line => bare(line).startsWith("if ($room -ge 12) { Refuse 'cap'"))
  assert.ok(start >= 0 && end > start, 'the floor is in the launch script, from its memory line to its cap line')
  assert.equal(lines.filter(line => bare(line) === '$freeKb = $null').length, 1, 'the floor is there once')
  const floor = lines.slice(start, end + 1)
  assert.ok(floor.some(line => bare(line) === '$room = 0') && floor.some(line => bare(line).startsWith('$needBytes = ')), 'the floor holds its memory and session lines')
  return [...lines.slice(0, start), ...floor.filter(line => bare(line).startsWith('function Test-Exited(')), ...lines.slice(end + 1)].join('\n')
}

/** Nothing of the launch's in the state folder: no claim, no launcher or its hand copy, no wrapper's copy, no window script. */
function nothingWritten(dirs, input) {
  assert.deepEqual(
    [machine.claimPath(dirs.state, input.id), machine.launchScriptPath(dirs.state), machine.launchHandPath(dirs.state), machine.wrapperScriptPath(dirs.state), join(dirs.state, 'windows')].filter(path => existsSync(path)),
    [],
    'nothing written or claimed',
  )
}

/** The launch shell order in a lab's state folder, as self-switch's launch_shell writes it (machine.shellOrderText). */
function orderFile(dirs, order) {
  mkdirSync(dirs.state, { recursive: true })
  writeFileSync(machine.launchShellsPath(dirs.state), machine.shellOrderText(order, Date.now()))
}

/**
 * A transcript of conversation `id` in the lab's project for `folder`, written as Claude Code writes one: its owner row, last
 * written at `at`; with `from`, a copy on another account of conversation `from` (its derived-from row names it), which
 * Resolve-AccountCopy takes as the newer copy. Made-up account ids only.
 */
function writeConversation(dirs, folder, id, { at, from } = {}) {
  const project = join(dirs.config, 'projects', machine.projectName(folder))
  mkdirSync(project, { recursive: true })
  const when = new Date(at).toISOString()
  const rows = [
    from === undefined ? { type: 'custom-title', customTitle: 'x', sessionId: id } : { type: 'history-suppression', sessionId: id, cause: 'fork_inherit', ts: when },
    { type: 'session-owner', accountUuid: from === undefined ? '00000000-0000-4000-a000-0000000000a1' : '00000000-0000-4000-a000-0000000000b2', organizationUuid: '00000000-0000-4000-a000-0000000000c3', sessionId: id },
    { type: 'user', sessionId: id, timestamp: when, message: { content: 'x' } },
    ...(from === undefined ? [] : [{ type: 'derived-from', v: 1, sessionId: id, sessions: [{ type: 'claude_code_session', id: from, via: 'fork' }, { type: 'claude_code_session', id: from, via: 'compact' }] }]),
  ]
  const path = join(project, `${id}.jsonl`)
  writeFileSync(path, `${rows.map(row => JSON.stringify(row)).join('\n')}\n`)
  utimesSync(path, new Date(at), new Date(at))
}

/** cmd.exe, as a launch starts it: from System32 under the Windows folder. */
const CMD = join(SYSTEM_ROOT, 'System32', 'cmd.exe')

/**
 * A window the launch gave to cmd (the launch shell order's cmd host), recorded and never run: the answer says so, cmd.exe
 * from System32 got the batch file by /d /v:off /s /k, and the batch file is there, as the launch wrote it (no byte
 * order mark), resuming the conversation with the stub claude.exe the launch found; no window script was written.
 */
function assertCmdWindow(launched, dirs, name) {
  assert.equal(launched.answer.launched?.transport, 'window', `${name}\n${launched.ran.stdout}${launched.ran.stderr}`)
  assert.equal(launched.answer.host?.shell, 'cmd', name)
  assert.equal(launched.window.file.toLowerCase(), CMD.toLowerCase(), name)
  const uuid = launched.input.claim.slice('launch:'.length)
  const batch = machine.windowCmdPath(dirs.state, uuid)
  assert.deepEqual(launched.window.args, ['/d', '/v:off', '/s', '/k', `""${batch}""`], name)
  const bytes = readFileSync(batch)
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], `${name}: no byte order mark`)
  const text = bytes.toString('utf8')
  assert.ok(text.startsWith(`@echo off\r\n"${join(SYSTEM_ROOT, 'System32', 'chcp.com')}" 65001 >nul\r\ntype nul > "${machine.windowBeganPath(dirs.state, uuid)}"\r\n`), `${name}: its start marker first\n${text}`)
  assert.ok(text.includes(`\r\n"${join(dirs.home, '.local', 'bin', 'claude.exe')}" --resume ${launched.input.id}\r\n`), `${name}: the stub claude.exe the launch found\n${text}`)
  assert.ok(text.includes('\r\nset "CLAUDECODE="\r\n') && text.includes('\r\nset "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1"\r\n'), `${name}: the launch environment`)
  assert.ok(!existsSync(machine.windowScriptPath(dirs.state, uuid)), `${name}: no window script`)
}

describe('the launch shell order and Group Policy: read for the shell the window would run in, refused before anything is written or claimed when nothing in the order can host it', { skip: !isWindows && 'Windows only', concurrency: 2 }, () => {
  test("SW-L-5, as a run: Windows PowerShell's policy AllSigned (MachinePolicy) or Restricted (UserPolicy, EnableScripts 0), no PowerShell 7: refused policy under an order without cmd (no claim, no window, no file); a cmd window for this restart under the default order, recorded, never run", async () => {
    for (const [hives, said] of [
      [{ machine: { [WINDOWS_KEY]: { EnableScripts: 1, ExecutionPolicy: 'AllSigned' } } }, /powershell: its Group Policy execution policy is AllSigned, which runs no unsigned script file/],
      [{ user: { [WINDOWS_KEY]: { EnableScripts: 0 } } }, /powershell: its Group Policy execution policy is Restricted, which runs no unsigned script file/],
    ]) {
      const dirs = lab()
      orderFile(dirs, ['pwsh7', 'powershell'])
      const launched = await launchWindow(dirs, randomUUID(), {}, windowsOnly(hives))
      assert.equal(launched.answer.refused?.code, 'policy', launched.ran.stdout + launched.ran.stderr)
      assert.match(launched.answer.refused.why, /^self-restart: no shell in the launch order \(pwsh7, powershell; launch-shells\.json\) can host a new window here: pwsh7: PowerShell 7 is not at its standard path or in its Store package, of version 7 or later; /)
      assert.match(launched.answer.refused.why, said)
      assert.match(launched.answer.refused.why, /; cmd: not in the order$/)
      assert.equal(launched.answer.claim, undefined, 'no claim taken')
      assert.equal(launched.window, undefined, 'no window')
      nothingWritten(dirs, launched.input)
      // The default order: no PowerShell usable, so this restart's window is cmd's.
      const plain = lab()
      const cmd = await launchWindow(plain, randomUUID(), {}, windowsOnly(hives))
      assertCmdWindow(cmd, plain, JSON.stringify(hives))
      assert.match(cmd.answer.host.why, /^the launch order \(pwsh7, powershell, cmd; the default order, as there is no launch-shells\.json\) has no PowerShell usable here \(pwsh7: /)
      assert.match(cmd.answer.host.why, said)
    }
  })

  test('MachinePolicy wins over UserPolicy; an Undefined one, RemoteSigned, or hives that cannot be read: the window opens in Windows PowerShell', async () => {
    for (const hives of [
      { machine: { [WINDOWS_KEY]: { EnableScripts: 1, ExecutionPolicy: 'Unrestricted' } }, user: { [WINDOWS_KEY]: { EnableScripts: 1, ExecutionPolicy: 'AllSigned' } } },
      { user: { [WINDOWS_KEY]: { EnableScripts: 1, ExecutionPolicy: 'RemoteSigned' } } },
      // EnableScripts 1 with no policy beside it, and a key of PowerShell 7 alone: Undefined for Windows PowerShell.
      { machine: { [WINDOWS_KEY]: { EnableScripts: 1 } }, user: { [CORE_KEY]: { EnableScripts: 0 } } },
      { machine: 'Requested registry access is not allowed.', user: 'Requested registry access is not allowed.' },
    ]) {
      const dirs = lab()
      const launched = await launchWindow(dirs, randomUUID(), {}, windowsOnly(hives))
      assert.equal(launched.answer.launched?.transport, 'window', `${JSON.stringify(hives)}\n${launched.ran.stdout}${launched.ran.stderr}`)
      assert.equal(launched.window.file.toLowerCase(), WINDOWS_POWERSHELL.toLowerCase())
    }
  })

  test("PowerShell 7 at hand: its own policy, or Windows PowerShell's where it defers, decides; one that stops the file falls back to Windows PowerShell; both stopping it, this restart goes to cmd under the default order, and is refused under one without cmd", async () => {
    // A pwsh.exe of the test's own where PowerShell 7 would be, its path's shape and its version set aside: never run.
    const pf = mkdtempSync(join(work, 'pf-'))
    mkdirSync(join(pf, 'PowerShell', '7'), { recursive: true })
    const pwsh = join(pf, 'PowerShell', '7', 'pwsh.exe')
    writeFileSync(pwsh, 'not a program')
    const AllSigned = { EnableScripts: 1, ExecutionPolicy: 'AllSigned' }
    for (const [name, hives, expected] of [
      ['no policy', {}, pwsh],
      ["PowerShell 7's own RemoteSigned", { machine: { [CORE_KEY]: { EnableScripts: 1, ExecutionPolicy: 'RemoteSigned' } } }, pwsh],
      ["Windows PowerShell's AllSigned alone, which PowerShell 7 doesn't read", { machine: { [WINDOWS_KEY]: AllSigned } }, pwsh],
      ["PowerShell 7's own AllSigned", { machine: { [CORE_KEY]: AllSigned } }, WINDOWS_POWERSHELL],
      ["PowerShell 7's own Restricted (UserPolicy, EnableScripts 0), Windows PowerShell's RemoteSigned", { machine: { [WINDOWS_KEY]: { EnableScripts: 1, ExecutionPolicy: 'RemoteSigned' } }, user: { [CORE_KEY]: { EnableScripts: 0 } } }, WINDOWS_POWERSHELL],
      ['PowerShell 7 deferring to an Unrestricted Windows PowerShell, its own AllSigned passed over', { machine: { [CORE_KEY]: { ...AllSigned, UseWindowsPowerShellPolicySetting: 1 }, [WINDOWS_KEY]: { EnableScripts: 1, ExecutionPolicy: 'Unrestricted' } } }, pwsh],
      ['PowerShell 7 deferring to an AllSigned Windows PowerShell', { machine: { [CORE_KEY]: { EnableScripts: 1, ExecutionPolicy: 'Unrestricted', UseWindowsPowerShellPolicySetting: 1 }, [WINDOWS_KEY]: AllSigned } }, 'none'],
      ['both AllSigned by their own keys', { machine: { [CORE_KEY]: AllSigned }, user: { [WINDOWS_KEY]: AllSigned } }, 'none'],
    ]) {
      const dirs = lab()
      const launched = await launchWindow(dirs, randomUUID(), {}, script => withPolicy(withProgramFiles(script, pf, 'both'), hives))
      if (expected === 'none') {
        // Neither PowerShell can run the window's script: the default order's cmd hosts this restart's window.
        assertCmdWindow(launched, dirs, name)
        assert.match(launched.answer.host.why, /\(pwsh7: its Group Policy execution policy is AllSigned, which runs no unsigned script file; powershell: its Group Policy execution policy is AllSigned, which runs no unsigned script file\)/, name)
        // An order without cmd: refused, naming each.
        const held = lab()
        orderFile(held, ['powershell', 'pwsh7'])
        const refused = await launchWindow(held, randomUUID(), {}, script => withPolicy(withProgramFiles(script, pf, 'both'), hives))
        assert.equal(refused.answer.refused?.code, 'policy', `${name}\n${refused.ran.stdout}${refused.ran.stderr}`)
        assert.match(refused.answer.refused.why, /^self-restart: no shell in the launch order \(powershell, pwsh7; launch-shells\.json\) can host a new window here: powershell: its Group Policy execution policy is AllSigned, which runs no unsigned script file; pwsh7: its Group Policy execution policy is AllSigned, which runs no unsigned script file; cmd: not in the order$/, name)
        nothingWritten(held, refused.input)
        continue
      }
      assert.equal(launched.answer.launched?.transport, 'window', `${name}\n${launched.ran.stdout}${launched.ran.stderr}`)
      assert.equal(launched.window.file.toLowerCase(), expected.toLowerCase(), name)
      assert.equal(launched.answer.host, undefined, name)
    }
    // The order decides between the two PowerShells: Windows PowerShell first, where both could run the window.
    const first = lab()
    orderFile(first, ['powershell', 'pwsh7', 'cmd'])
    const launched = await launchWindow(first, randomUUID(), {}, script => withPolicy(withProgramFiles(script, pf, 'both'), {}))
    assert.equal(launched.window?.file.toLowerCase(), WINDOWS_POWERSHELL.toLowerCase(), launched.ran.stdout + launched.ran.stderr)
  })

  // M-2, as a run: a resume that is not a restart (no wait for an exit) takes cmd first under this order. A cmd window has no
  // account-copy resolver, so a resume whose id has a newer copy goes to Windows PowerShell; with no copy, cmd hosts it.
  // The floor and the input check are on, as every launch of another process requires. The floor's lines are stripped
  // (withoutFloor) so the cases don't depend on this runner's memory or sessions; the input check is waived for the test.
  // The cases test only which shell hosts the window.
  test('M-2: under an order that puts cmd first, a resume whose id has a newer account copy is hosted by Windows PowerShell, not cmd', async () => {
    const dirs = lab()
    orderFile(dirs, ['cmd', 'powershell'])
    const id = randomUUID()
    const now = Date.now()
    writeConversation(dirs, dirs.folder, id, { at: now - 120_000 })
    writeConversation(dirs, dirs.folder, randomUUID(), { at: now - 60_000, from: id })
    const launched = await launchWindow(dirs, id, {}, script => windowsOnly({})(withoutFloor(script)), { waitForExit: undefined, checks: { live: true, floor: true, input: { waivedBy: 'test' } }, heavySlotRoot: null, maxSessions: 12 })
    assert.equal(launched.answer.launched?.transport, 'window', launched.ran.stdout + launched.ran.stderr)
    assert.equal(launched.window.file.toLowerCase(), WINDOWS_POWERSHELL.toLowerCase())
    assert.equal(launched.answer.host, undefined)
  })

  test('M-2: under the same order, a resume with no newer copy is hosted by cmd (host cmd)', async () => {
    const dirs = lab()
    orderFile(dirs, ['cmd', 'powershell'])
    const id = randomUUID()
    writeConversation(dirs, dirs.folder, id, { at: Date.now() - 120_000 })
    // A list, and no .claude.json: the account look can't decide, and the window says so.
    mkdirSync(dirs.state, { recursive: true })
    writeFileSync(machine.skipOwnersPath(dirs.state), '{"v":1,"owners":["*"]}\n')
    const launched = await launchWindow(dirs, id, {}, script => windowsOnly({})(withoutFloor(script)), { waitForExit: undefined, checks: { live: true, floor: true, input: { waivedBy: 'test' } }, heavySlotRoot: null, maxSessions: 12 })
    assertCmdWindow(launched, dirs, 'no newer copy')
    const batch = readFileSync(machine.windowCmdPath(dirs.state, launched.input.claim.slice('launch:'.length)), 'utf8')
    assert.ok(batch.includes('\r\nsetlocal\r\necho Whether to skip the account prompt is unknown, so it is not skipped: .claude.json could not be read whole, or names no signed-in account.\r\n'), batch)
  })

  test('a restart under an order that puts cmd first: Windows PowerShell all the same while it can run the window (cmd hosts a move that replaces its caller only when no PowerShell can); a first prompt cmd would host refused policy, its why naming cmd\'s reason, nothing written', async () => {
    const dirs = lab()
    orderFile(dirs, ['cmd', 'powershell'])
    const launched = await launchWindow(dirs, randomUUID(), {}, windowsOnly({}))
    assert.equal(launched.answer.launched?.transport, 'window', launched.ran.stdout + launched.ran.stderr)
    assert.equal(launched.window.file.toLowerCase(), WINDOWS_POWERSHELL.toLowerCase())
    assert.equal(launched.answer.host, undefined)
    // No PowerShell usable, and a first prompt: cmd can't carry it (it would read % ^ & ! in the prompt), so nothing hosts
    // the window and the refusal is `policy`, with cmd's reason among each shell's.
    const prompted = lab()
    orderFile(prompted, ['cmd', 'powershell'])
    const promptFile = join(prompted.root, 'prompt.md')
    writeFileSync(promptFile, 'Read notes, then begin.')
    const refused = await launchWindow(prompted, randomUUID(), {}, windowsOnly({ machine: { [WINDOWS_KEY]: { EnableScripts: 1, ExecutionPolicy: 'AllSigned' } } }), { promptFile })
    assert.equal(refused.answer.refused?.code, 'policy', refused.ran.stdout + refused.ran.stderr)
    assert.match(refused.answer.refused.why, /cmd: a first prompt goes on claude's command line, and cmd would read % \^ & ! in it as its own/)
    nothingWritten(prompted, refused.input)
  })

  test("'auto': refused for the policy when it would open the window and nothing in the order can host it; never when it goes to this pane's slot, which opens none; cmd's window under the default order", async () => {
    const hives = { machine: { [WINDOWS_KEY]: { EnableScripts: 1, ExecutionPolicy: 'AllSigned' } } }
    const decide = 'if ($slotOk) { $by = "slot:" + $slot["id"]; $transport = "slot" } else { $transport = "window" }'
    for (const [name, slot, order] of [
      ['the window, an order without cmd', false, ['pwsh7', 'powershell']],
      ["this pane's slot", true, ['pwsh7', 'powershell']],
      ['the window, the default order', false, undefined],
    ]) {
      const dirs = lab()
      if (order !== undefined) orderFile(dirs, order)
      let input
      const record = join(dirs.root, 'window.json')
      const ran = await underStub({
        stub,
        work,
        env: envOf(dirs),
        script: self => {
          input = launchInput(dirs, { where: 'auto', waitForExit: { pid: self.pid, created: self.created }, now: Date.now(), deadline: Date.now() + 60_000 })
          const policed = withPolicy(withProgramFiles(machine.launchScriptText(input), SYSTEM_ROOT), hives)
          // The default order's window is recorded, never run; the others never reach a start.
          const script = order === undefined ? recordWindow(policed, record) : noWindow(policed)
          assert.equal(script.split(decide).length, 2, "'auto' decides once")
          // This pane's slot taken as verified (the lab runs none): what the script does once it has decided on it.
          return slot ? script.split(decide).join(`$slot = @{ id = '1-2' }; $by = "slot:" + $slot["id"]; $transport = "slot"`) : script
        },
      })
      const answer = machine.parseLaunch(ran.stdout)
      if (order === undefined) {
        assertCmdWindow({ ran, input, answer, window: existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')) : undefined }, dirs, name)
        continue
      }
      if (!slot) {
        assert.equal(answer.refused?.code, 'policy', `${name}\n${ran.stdout}${ran.stderr}`)
        nothingWritten(dirs, input)
        continue
      }
      assert.deepEqual(answer.launched, { transport: 'slot', label: '1-2' }, ran.stdout + ran.stderr)
      assert.ok(existsSync(join(dirs.state, 'slots', '1-2.next.json')), "the slot's record")
      assert.ok(!existsSync(join(dirs.state, 'windows')), 'no window script')
    }
  })
})

describe("a window's file the window never read: deleted by the launch, and only its own", { skip: !isWindows && 'Windows only', concurrency: 2 }, () => {
  test('Start-Process throwing once the file is in place: refused place, the claim given back, and the file gone', async () => {
    const dirs = lab()
    let input
    const ran = await underStub({
      stub,
      work,
      env: envOf(dirs),
      script: self => {
        input = launchInput(dirs, { waitForExit: { pid: self.pid, created: self.created }, now: Date.now(), deadline: Date.now() + 60_000 })
        // noWindow: a throw right before Start-Process, as one that fails throws, after the file was written and moved.
        return noWindow(windowsOnly({})(machine.launchScriptText(input)))
      },
    })
    const answer = machine.parseLaunch(ran.stdout)
    assert.equal(answer.refused?.code, 'place', ran.stdout + ran.stderr)
    assert.match(answer.refused.why, /a test never opens a window/)
    assert.equal(answer.claim, input.claim)
    assert.ok(!existsSync(machine.claimPath(dirs.state, input.id)), 'the claim given back')
    assert.ok(existsSync(join(dirs.state, 'windows')), 'the file was written')
    assert.ok(!existsSync(machine.windowScriptPath(dirs.state, input.claim.slice('launch:'.length))), 'and is gone')
  })

  test('a window withdrawn once placed (its claim taken back meanwhile): killed, refused late, and its file gone', async () => {
    const dirs = lab()
    const killed = join(dirs.root, 'killed')
    let input
    const ran = await underStub({
      stub,
      work,
      env: envOf(dirs),
      script: self => {
        input = launchInput(dirs, { waitForExit: { pid: self.pid, created: self.created }, now: Date.now(), deadline: Date.now() + 60_000 })
        const script = windowsOnly({})(machine.launchScriptText(input))
        assert.ok(!/\\Start-Process|Diagnostics\.Process\]::Start|ProcessStartInfo/.test(script), 'nothing reaches a process start past the function below')
        // A Start-Process of the test's own, defined first: it opens nothing; its window begins as a real one does (it
        // sets the launch's start signal), and the claim is taken back meanwhile (its lock deleted), so the launch
        // withdraws the window: its Kill recorded; it has no WaitForExit, which throws.
        return [
          'function Start-Process { param([string]$FilePath, [string[]]$ArgumentList, [switch]$PassThru)',
          `  [IO.File]::Delete('${machine.claimPath(dirs.state, input.id)}')`,
          `  $began = [Threading.EventWaitHandle]::OpenExisting('${machine.windowSignalName(input.claim.slice('launch:'.length))}'); try { [void]$began.Set() } finally { $began.Dispose() }`,
          `  [pscustomobject]@{ Id = 0; Handle = [IntPtr]::new(1) } | Add-Member -MemberType ScriptMethod -Name Kill -Value { [IO.File]::WriteAllText('${killed}', 'killed') } -PassThru`,
          '}',
          script,
        ].join('\r\n')
      },
    })
    const answer = machine.parseLaunch(ran.stdout)
    assert.equal(answer.refused?.code, 'late', ran.stdout + ran.stderr)
    assert.ok(existsSync(killed), 'the window killed')
    assert.ok(existsSync(join(dirs.state, 'windows')), 'the file was written')
    assert.ok(!existsSync(machine.windowScriptPath(dirs.state, input.claim.slice('launch:'.length))), 'and is gone')
  })

  test("SW-L-5: a file already at the window's own name: the move refuses to go over it, refused place, the claim given back, no window, and that file left as it was", async () => {
    const dirs = lab()
    const claim = `launch:${randomUUID()}`
    const own = machine.windowScriptPath(dirs.state, claim.slice('launch:'.length))
    mkdirSync(dirname(own), { recursive: true })
    writeFileSync(own, 'exit 9')
    const launched = await launchWindow(dirs, randomUUID(), {}, windowsOnly({}), { claim })
    assert.equal(launched.answer.refused?.code, 'place', launched.ran.stdout + launched.ran.stderr)
    assert.match(launched.answer.refused.why, /^self-restart: the launch could not be placed: /)
    assert.equal(launched.answer.claim, claim, 'the claim was taken')
    assert.ok(!existsSync(machine.claimPath(dirs.state, launched.input.id)), 'and given back')
    assert.equal(launched.window, undefined, 'no window')
    assert.equal(readFileSync(own, 'utf8'), 'exit 9', 'the file already there is left as it was: this run did not write it')
    assert.deepEqual(readdirSync(dirname(own)), [own.slice(dirname(own).length + 1)], 'no temporary left beside it')
  })
})

describe("WF-M-1, WF-M-2: a launch answers launched only on its window's start signal; a window that ended without it, or has not given it by the bound, is refused place", { skip: !isWindows && 'Windows only', concurrency: 2 }, () => {
  /** A window's launch in Windows PowerShell under no Group Policy, its window recorded as `recorded` says (recordWindow's). */
  const launchWith = (dirs, recorded) => launchWindow(dirs, randomUUID(), {}, windowsOnly({}), {}, recorded)

  test('a window that sets its start signal at once: placed, its watch ended at its first look', async () => {
    const dirs = lab()
    const r = await launchWith(dirs, {})
    assert.equal(r.answer.launched?.transport, 'window', r.ran.stdout + r.ran.stderr)
    assert.equal(r.placed?.looks, 1, `one look, measured in the script: ${JSON.stringify(r.placed)}`)
    assert.equal(r.killed, undefined, 'never ended')
    assert.ok(existsSync(r.file), 'its file left for the window, which reads it as it starts')
  })

  test('a window that ended at once without its start signal, its file still there (it never ran a line): refused place, the claim given back, the file gone', async () => {
    const dirs = lab()
    const r = await launchWith(dirs, { signals: false, ended: 1 })
    assert.equal(r.answer.refused?.code, 'place', r.ran.stdout + r.ran.stderr)
    assert.match(r.answer.refused.why, /^self-restart: the launch could not be placed: the window ended before its first line ran \(exit code 1; /)
    assert.equal(r.answer.claim, r.input.claim, 'the claim was taken')
    assert.ok(!existsSync(machine.claimPath(dirs.state, r.input.id)), 'and given back, so the session goes on')
    assert.ok(r.window !== undefined, 'the window was started')
    assert.ok(existsSync(join(dirs.state, 'windows')), 'its file was written')
    assert.ok(!existsSync(r.file), 'and is gone')
  })

  test('WF-M-1: a window that ended without its start signal while its file was already gone (someone else removed it): refused place, never taken as begun, the claim given back', async () => {
    const dirs = lab()
    const r = await launchWith(dirs, { signals: false, ended: 1, removesFile: true })
    assert.equal(r.answer.refused?.code, 'place', r.ran.stdout + r.ran.stderr)
    assert.match(r.answer.refused.why, /the window ended before its first line ran \(exit code 1; /)
    assert.equal(r.answer.claim, r.input.claim, 'the claim was taken')
    assert.ok(!existsSync(machine.claimPath(dirs.state, r.input.id)), 'and given back, so the session goes on')
    assert.ok(!existsSync(r.file), 'no file left')
  })

  test('a window that set its start signal, then ended: placed, never refused', async () => {
    const dirs = lab()
    const r = await launchWith(dirs, { ended: 0 })
    assert.equal(r.answer.launched?.transport, 'window', r.ran.stdout + r.ran.stderr)
    assert.ok(existsSync(machine.claimPath(dirs.state, r.input.id)), 'the claim kept for the window')
  })

  test('WF-M-2, WF-L-1: a window that has not set its start signal by WINDOW_START_MS: watched for the whole bound (measured in the script), ended through its handle, refused place, the claim given back, the file gone', async () => {
    const dirs = lab()
    const r = await launchWith(dirs, { signals: false })
    assert.equal(r.answer.refused?.code, 'place', r.ran.stdout + r.ran.stderr)
    assert.match(r.answer.refused.why, /^self-restart: the launch could not be placed: the window had not begun [\d.]+ s after it started(?: \((?:[\d.]+ GB of memory free(?:, CPU at \d+%)?|CPU at \d+%)\))?, so it was ended; the session goes on here, and trying again is reasonable$/)
    // Measured inside the script, by the recorded window: from the watch's first look to the window's Kill.
    assert.ok(r.killed !== undefined, 'the window was ended through its handle')
    assert.ok(r.killed.ms >= machine.WINDOW_START_MS - 100, `the watch waited for its bound before it ended the window: ${JSON.stringify(r.killed)}`)
    assert.ok(r.killed.looks > 1, `and looked more than once: ${JSON.stringify(r.killed)}`)
    assert.equal(r.placed, undefined, 'never placed')
    assert.equal(r.answer.claim, r.input.claim, 'the claim was taken')
    assert.ok(!existsSync(machine.claimPath(dirs.state, r.input.id)), 'and given back, so the session goes on')
    assert.ok(!existsSync(r.file), 'its file gone')
  })

  test("R2-I-2: a window not begun by the bound that is still there after its Kill: refused place, the words saying it could not be ended, its claim given back, so it resumes nothing (never \"ended\")", async () => {
    const dirs = lab()
    const r = await launchWith(dirs, { signals: false, survivesKill: true })
    assert.equal(r.answer.refused?.code, 'place', r.ran.stdout + r.ran.stderr)
    assert.match(r.answer.refused.why, /^self-restart: the launch could not be placed: the window had not begun [\d.]+ s after it started(?: \((?:[\d.]+ GB of memory free(?:, CPU at \d+%)?|CPU at \d+%)\))?, and could not be ended; its claim is given back, so it resumes nothing; the session goes on here, and trying again is reasonable$/)
    assert.ok(r.killed !== undefined, 'a Kill was tried, through its handle')
    assert.ok(!existsSync(machine.claimPath(dirs.state, r.input.id)), 'the claim given back')
    assert.ok(!existsSync(r.file), 'its file gone')
  })

  test("WF-M-1: an event of the start signal's name already there (not this launch's own): refused place before any window starts, the claim given back, the file gone", async () => {
    const dirs = lab()
    const claim = `launch:${randomUUID()}`
    const name = machine.windowSignalName(claim.slice('launch:'.length))
    // The event made first, in the launch's own process and session, by a line of the test's own before the script.
    const before = script => [`$planted = [Threading.EventWaitHandle]::new($false, [Threading.EventResetMode]::ManualReset, '${name}')`, windowsOnly({})(script)].join('\r\n')
    const r = await launchWindow(dirs, randomUUID(), {}, before, { claim })
    assert.equal(r.answer.refused?.code, 'place', r.ran.stdout + r.ran.stderr)
    assert.match(r.answer.refused.why, /the start signal Local\\claude-self-tools-window-[0-9a-f-]{36} was there already, and only an event this launch creates is its own/)
    assert.equal(r.window, undefined, 'no window started')
    assert.ok(!existsSync(machine.claimPath(dirs.state, r.input.id)), 'the claim given back')
    assert.ok(!existsSync(r.file), 'its file gone')
  })
})

// ---------------------------------------------------------------------------------------------
// R2-L-1: a real window, not a recorded one, sets its launch's start signal. The event is made as the launch makes it
// (the same name, machine.windowSignalName, and the same kind: manual reset, unset, this holder's own), in a Windows
// PowerShell of the test's own that holds it while the window's own file runs hidden by -File, as runWindow runs
// every real window here. No launch script runs: only the name and the kind are the launch's.

/**
 * Holds the start signal the launch whose claim is `claim` would create, in a hidden Windows PowerShell of the test's
 * own: created (refusing one already there, as the launch does), then waited on until it is set or `stop()` is
 * called; the holder then answers 'set' or 'unset' ('not-own' for one already there) and disposes it in its finally.
 * `stop()` answers that word; `kill()` ends the holder on any other path, which closes its handle with it.
 */
async function holdSignal(dirs, claim) {
  const name = machine.windowSignalName(claim.slice('launch:'.length))
  const [ready, stop, out] = ['signal.ready', 'signal.stop', 'signal.out'].map(file => join(dirs.root, file))
  for (const path of [ready, stop, out]) assert.ok(!/['"]/.test(path), 'paths without quotes')
  const script = [
    '$created = $false',
    `$signal = [Threading.EventWaitHandle]::new($false, [Threading.EventResetMode]::ManualReset, '${name}', [ref]$created)`,
    'try {',
    `  if (-not $created) { [IO.File]::WriteAllText('${out}', 'not-own'); exit 1 }`,
    `  [IO.File]::WriteAllText('${ready}', 'ready')`,
    '  $set = $false',
    '  $clock = [Diagnostics.Stopwatch]::StartNew()',
    `  while (-not $set -and -not [IO.File]::Exists('${stop}') -and $clock.ElapsedMilliseconds -lt 150000) { $set = $signal.WaitOne(100) }`,
    '  if (-not $set) { $set = $signal.WaitOne(0) }',
    `  [IO.File]::WriteAllText('${out}', $(if ($set) { 'set' } else { 'unset' }))`,
    '} finally { $signal.Dispose() }',
  ].join('\r\n')
  const child = spawn(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', machine.encodeCommand(script)], { windowsHide: true, stdio: 'ignore' })
  const closed = new Promise(resolve => child.on('close', resolve))
  const end = Date.now() + 30_000
  while (!existsSync(ready) && !existsSync(out) && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 50))
  // A holder that never got ready is ended here: the test that asked for it has no handle on it yet, and it
  // would go on to make the signal and wait its 150 s out after the test had failed.
  if (!existsSync(ready)) child.kill()
  assert.ok(existsSync(ready), `the holder holds the signal (${existsSync(out) ? readFileSync(out, 'utf8') : 'no answer'})`)
  return {
    stop: async () => {
      writeFileSync(stop, 'stop')
      await closed
      return existsSync(out) ? readFileSync(out, 'utf8') : 'no answer'
    },
    kill: () => child.kill(),
  }
}

describe("R2-L-1: the window's own first line, run for real, sets the signal its launch waits on", { skip: !isWindows && 'Windows only', concurrency: 2 }, () => {
  for (const [name, shell, skip] of [
    ['Windows PowerShell', WINDOWS_POWERSHELL, policySkip(WINDOWS_POWERSHELL)],
    ['PowerShell 7', PWSH, hasPwsh ? policySkip(PWSH) : `PowerShell 7 is not at its standard path on this machine (${PWSH})`],
  ]) {
    test(`in ${name}: the window's own first line, run for real, sets the signal its launch waits on`, { skip }, async () => {
      const { dirs, input, inner } = windowLab()
      const held = await holdSignal(dirs, input.claim)
      try {
        const ran = await runWindow(inner, dirs, {}, undefined, shell)
        assert.equal(await held.stop(), 'set', `the window's first line set its launch's start signal\n${ran.out}`)
        // Then its second line deleted its file: both ran (their order is the script's own, line 1 then line 2).
        assert.equal(ran.fileLeft, false, 'and its file is gone')
      } finally {
        held.kill()
      }
    })
  }
})
