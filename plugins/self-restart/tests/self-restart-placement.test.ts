// self-restart and placement.json: `restart.prefer`, the stamp `tab: same` goes by, the place tried next
// when one is refused, and the trampoline of its /exit; and what the exit's pre-check reads besides the
// machine: a wake-up pending, and the turn's in-flight tasks. No script runs here.
import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { CLOUD_START_SCRIPT } from '../hooks/cloud-start'
import { go } from '../hooks/go'
import { goAnswer, GO_NOTHING, GO_VIA, placementPath, SLOT_NOT_LIVE, SLOT_SCRIPT_SHA256, wakeMarker, wakePath } from '../hooks/machine'

const TOOL = 'mcp__self-restart__restart_after_turn'
/** A transcript under the repo's project folder, in any config folder: where `claude --resume` finds the session. */
const TRANSCRIPT = /\\projects\\C--work-repo\\[0-9a-f-]{36}\.jsonl$/
const ID = '00000000-0000-4000-a000-000000000011'
const LOCAL = 'C:\\Users\\u\\AppData\\Local'
const STATE = `${LOCAL}\\claude-self-tools`
const FILE = JSON.stringify({ v: 1, layout: [], launch: { prefer: ['slot', 'tab', 'window'], tab: { window: 'claude-4', maxTabs: 2 }, window: { name: 'claude-overflow', pos: [1920, 0], size: [140, 60] } }, restart: { prefer: ['slot', 'tab', 'window'], tab: { window: 'same' } } })

/**
 * The path the plugin asked for, from the path a fake file hook is given. On Linux a Windows path (C:\...) is a relative
 * one, so the test kit resolves it against the plugin's folder before any hook sees it, as `<that folder>/C:\...`: that
 * prefix is taken off, and the drive and what follows it are what the plugin asked for. On Windows, and for a POSIX
 * path, the path is as given. Nothing is resolved with Node's path. (self-chrome's and self-switch's tests read it the
 * same way, #93 and #91.)
 */
const asked = (path: string): string => /^\/.*\/([A-Za-z]:\\[^/]*)$/.exec(path)?.[1] ?? path

/** A probe's answer: claude.exe 100 in a pane, the probe under it. */
const PROBE = `${JSON.stringify({
  v: 1,
  self: 300,
  session: { pid: 100, created: '134062345688901240' },
  slot: null,
  procs: [
    { pid: 20, ppid: 10, created: '134062345678901240', name: 'powershell.exe', cls: 'shell' },
    { pid: 100, ppid: 20, created: '134062345688901240', name: 'claude.exe' },
    { pid: 300, ppid: 100, created: '134062355668901240', name: 'powershell.exe', cls: 'shell' },
  ],
  registry: [],
  transcripts: [],
  locks: [],
  claim: null,
  heavy: null,
  freeKb: null,
  errors: [],
})}\r\n`

const SLOT = '20-134062345678901240'
/** The same, its PowerShell 20 a slot runner whose script on disk has the shipped hash; `live`, whether its own beacon says so too. */
const slotted = (live: boolean): string =>
  PROBE.replace('"slot":null', `"slot":${JSON.stringify({ pid: 20, created: '134062345678901240', id: SLOT, path: `${STATE}\\claude-slot.ps1`, sha256: SLOT_SCRIPT_SHA256, live })}`)

/** The same, as the real look judges it: live only when the look names the state folder the runner's beacon is in. */
const looked = (script: string): string => slotted(script.includes(`$state = '${STATE}'`))

/** `probe`: what the look prints, or what it prints for the script it was sent. `answers`: what the launcher's run prints, given its claim, in place of the window or the tab it would name; undefined takes that. */
type Options = { env?: Record<string, string>; placement?: string; probe?: string | ((script: string) => string); answers?: (by: string) => string; refuses?: (script: string) => string | undefined; wake?: string | null; exit?: 'exits' | 'stays'; busyFrom?: number }

function engine(on: On, { env = {}, placement, probe = PROBE, answers, refuses = () => undefined, wake, exit = 'stays', busyFrom }: Options = {}) {
  let probeCount = 0
  let releaseCount = 0
  const scripts: string[] = []
  const commands: { command: string; args?: string }[] = []
  const toasts: string[] = []
  const logs: string[] = []
  const prompts: string[] = []
  const registered: string[] = []
  const files = new Map<string, string>(placement === undefined ? [] : [[placementPath(STATE), placement]])
  const marker = wakePath(STATE, ID)
  const held = new Map<string, unknown>()
  const clock = mock.clock(on, { now: 1_000_000 })
  const session = mock.session(on)
  mock.env(on, { OS: 'Windows_NT', SystemRoot: 'C:\\Windows', LOCALAPPDATA: LOCAL, USERPROFILE: 'C:\\Users\\u', ...env })
  on('tool.check', { tool: 'CronList' }, () => ({ decision: 'allow' as const }))
  on('tool.call', { tool: 'CronList' }, () => ({ result: { jobs: [] }, text: '0 scheduled jobs.' }) as never)
  on('tool.list', () => ({ value: wake === undefined ? [] : [{ name: 'mcp__self-wake__wake_after', description: 'Wakes this session later.', mcp: true }] }))
  // This conversation's transcript, under the repo's project folder: the start folder holds it.
  // Each file hook reads the path the plugin asked for (asked): on Linux the kit hands it a C:\... path prefixed with the plugin's folder.
  on('fs.exists', (_, e) => {
    const path = asked(e.path)
    return { value: files.has(path) || (path === marker && typeof wake === 'string') || TRANSCRIPT.test(path) }
  })
  on('fs.read', (_, e) => {
    const path = asked(e.path)
    return files.has(path) ? { value: files.get(path) as string } : path === marker && typeof wake === 'string' ? { value: wake } : { deny: `ENOENT: ${path}` }
  })
  on('fs.write', (_, e) => {
    files.set(asked(e.path), e.text)
    return { value: undefined }
  })
  on('store.get', (_, e) => ({ value: held.get(e.key) }))
  on('store.set', (_, e) => {
    held.set(e.key, JSON.parse(JSON.stringify(e.value)))
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: ID }))
  on('session.cwd', () => ({ value: 'C:\\work\\repo' }))
  on('command.register', (_, e) => {
    registered.push(e.name)
    return { value: { command: e.name } }
  })
  on('tool.register', () => ({ value: { tool: TOOL } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(String(e.text))
    return { value: undefined }
  })
  on('agent.list', () => ({ value: [] }))
  // The confirmation or a not-done line the plugin sends.
  on('prompt.submit', (_, e) => {
    prompts.push(String(e.text))
    return { text: e.text }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('process.run', (_, e) => {
    const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const argv = e.argv as readonly string[]
    if (argv[0] === 'git') return { value: { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }
    const script = String(e.init?.stdin ?? '')
    // #126: the `claude --cloud` start check (cloud-start.ts), answered apart and kept out of `scripts`: an ordinary session.
    if (script === CLOUD_START_SCRIPT) return ok('session\r\n')
    // This session's own command line, read for its model (modelReadScript): started with none.
    if (script.includes('-Property ProcessId, CreationDate, CommandLine')) return ok('none\r\n')
    if (script.includes('$ids = @(')) {
      probeCount += 1
      if (busyFrom === undefined || probeCount < busyFrom) return ok(typeof probe === 'string' ? probe : probe(script))
      const raw = JSON.parse(PROBE) as { procs: unknown[] }
      raw.procs.push({ pid: 500, ppid: 100, created: '134062355668901241', name: 'bash.exe', cls: 'shell' })
      return ok(`${JSON.stringify(raw)}\r\n`)
    }
    if (script.includes("'not-ours'")) {
      releaseCount += 1
      return ok('released\r\n')
    }
    scripts.push(script)
    const by = /^\$by = '((?:launch|slot):[0-9a-f-]{1,40})'$/m.exec(script)?.[1] ?? 'none'
    const refused = refuses(script)
    if (refused !== undefined) return ok(`${refused}\r\n`)
    if (answers !== undefined) return ok(answers(by))
    if (script.includes('Start-Process $wtExe') && !script.includes('Start-Process -FilePath')) return ok(`claim ${by}\r\nlaunched tab claude-1\r\n`)
    if (script.includes('Start-Process $wtExe')) return ok(`claim ${by}\r\nlaunched window claude-overflow\r\n`)
    return ok(`claim ${by}\r\nlaunched window - 17716\r\n`)
  })
  /** The trampoline's own command, once queued: a test dequeues it, as the engine would. */
  const queuedGo = { args: '' }
  on('command.run', async (_, e) => {
    if (e.command === 'self-restart-go') {
      queuedGo.args = e.args
      return {}
    }
    commands.push({ command: e.command, ...(e.args ? { args: e.args } : {}) })
    if (exit === 'exits') await clock.sleep(3_600_000)
    return {}
  })
  return { scripts, commands, toasts, logs, prompts, registered, files, clock, session, held, probes: () => probeCount, released: () => releaseCount, queuedGo }
}

const start = { cwd: 'C:\\work\\repo', surface: 'terminal', isInteractive: true } as const
const answered = { answer: 'done', durationMs: 1, turnId: 't1', isAborted: false, reason: 'answer' } as const
const STAMP = { CLAUDE_SELF_TOOLS_WT_WINDOW: 'claude-1', CLAUDE_SELF_TOOLS_WT_TAB: 'lane-z' }

type TestDollar = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[0]

async function restart($: TestDollar, clock: { advance: (ms: number) => Promise<void> }): Promise<void> {
  expect((await $.tool.call({ tool: TOOL, reason: 'Testing.' })).deny).toBeUndefined()
  await $.turn.complete(answered)
  await clock.advance(1000)
}

test('tab: same goes by this tab\'s stamp: a tab in that window, running the slot runner, under the claim naming launch:<id>, waiting for this process', async ($, on) => {
  const { scripts, commands, toasts, clock } = engine(on, { env: STAMP, placement: FILE })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts).toHaveLength(1)
  const script = scripts[0] ?? ''
  // This restart's own claim, on the tab's line too: a later launch that takes the lock over turns this tab away.
  const by = /^\$by = '(launch:[0-9a-f-]{36})'\r?$/m.exec(script)?.[1]
  expect(by).not.toBe(`launch:${ID}`)
  expect(script).toContain(`-Claim ${by} `)
  expect(script).toContain('Start-Process $wtExe -ArgumentList $wtLine -PassThru')
  expect(script).toContain("$env:CLAUDE_SELF_TOOLS_WT_WINDOW = 'claude-1'")
  expect(script).toContain("$env:CLAUDE_SELF_TOOLS_WT_TAB = 'lane-z'")
  expect(script).toContain(`-Resume ${ID} -WaitFor 100-134062345688901240`)
  expect(commands).toEqual([{ command: 'exit' }])
  expect(toasts.join(' ')).toContain('a new tab in window claude-1 resumes this session')
})

test('a hand-started tab has no stamp: past the tab, to the placement\'s window', async ($, on) => {
  const { scripts, commands, clock } = engine(on, { placement: FILE })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts[0]).toContain('-w claude-overflow --pos 1920,0 --size 140,60 nt ')
  expect(commands).toEqual([{ command: 'exit' }])
})

test("the plain window's place (#5, a restart window with no name): one launch of the plain window, which places itself; the caller's lines move nothing", async ($, on) => {
  const placed = JSON.stringify({ v: 1, layout: [], restart: { prefer: ['window'], window: { rect: [-1600, 120, 1200, 800], maximized: true } } })
  const { scripts, commands, clock } = engine(on, { placement: placed })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts).toHaveLength(1)
  const script = scripts[0] ?? ''
  expect(script).toContain('$window = Start-Process -FilePath')
  expect(script).not.toContain('Start-Process $wtExe')
  expect(script).toContain("$transport = 'window'")
  // In the window's own script alone, as checked literals.
  const inner = script.indexOf("$inner = '")
  const call = script.indexOf('$placeSaid = [ClaudeSelfToolsPlace]::Place([int]-1600, [int]120, [int]1200, [int]800, $true, $true)')
  expect(inner).toBeGreaterThan(0)
  expect(call).toBeGreaterThan(inner)
  expect(script.indexOf('$windowPath = ')).toBeGreaterThan(call)
  expect(commands).toEqual([{ command: 'exit' }])
})

test('a stamp that is not of its shape counts as none', async ($, on) => {
  const { scripts, clock } = engine(on, { env: { CLAUDE_SELF_TOOLS_WT_WINDOW: 'last' }, placement: FILE })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts).toHaveLength(1)
  expect(scripts[0]).not.toContain('-w last')
})

test('no placement.json: today\'s window', async ($, on) => {
  const { scripts, clock } = engine(on, { env: STAMP })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts[0]).not.toContain('Start-Process $wtExe')
  expect(scripts[0]).toContain('$window = Start-Process -FilePath')
})

// A pane keeps the runner it started with. Once a newer one is on disk, the file's hash is the shipped one while the
// process there runs an older copy: its beacon tells, and such a pane is no slot.
const AUTO = 'if ($slotOk) { $by = "slot:" + $slot["id"]; $transport = "slot" } else { $transport = "window" }'

test("a pane still running an older slot runner, the shipped one on disk, a restart tab named: the restart goes to that tab", async ($, on) => {
  const { scripts, commands, toasts, clock } = engine(on, { env: STAMP, placement: FILE, probe: slotted(false) })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts).toHaveLength(1)
  expect(scripts[0]).toContain('-w claude-1 nt')
  expect(scripts[0]).not.toContain(AUTO)
  expect(commands).toEqual([{ command: 'exit' }])
  expect(toasts.join(' ')).toContain('a new tab in window claude-1 resumes this session')
})

for (const [name, placement] of [
  ['no placement.json', undefined],
  ['a placement.json that names no place for a restart', JSON.stringify({ v: 1, layout: [] })],
] as const) {
  test(`a pane still running an older slot runner, ${name}: a plain window, and the restart says why`, async ($, on) => {
    const { scripts, commands, toasts, logs, clock } = engine(on, {
      env: STAMP,
      ...(placement === undefined ? {} : { placement }),
      probe: slotted(false),
      answers: by => `claim ${by}\r\nlaunched window - 17716\r\nfallback ${SLOT_NOT_LIVE}\r\n`,
    })
    await $.session.start(start)
    await restart($, clock)
    expect(scripts).toHaveLength(1)
    expect(scripts[0]).toContain(AUTO)
    expect(scripts[0]).not.toContain('Start-Process $wtExe')
    // The launch's own look at the beacon gives that reason.
    expect(scripts[0]).toContain('} elseif ($slotStale) { $slotFallback = ')
    expect(commands).toEqual([{ command: 'exit' }])
    expect(toasts).toContain(`Restarting: a new window resumes this session once it has exited, not this pane's slot (${SLOT_NOT_LIVE}). Testing.`)
    expect(logs).toContain(`this pane's slot runner isn't used: ${SLOT_NOT_LIVE}. A new window resumes the session.`)
  })
}

test('a pane running the shipped slot runner keeps its place, whatever tab placement.json names', async ($, on) => {
  const { scripts, commands, toasts, clock } = engine(on, { env: STAMP, placement: FILE, probe: slotted(true), answers: () => `claim slot:${SLOT}\r\nlaunched slot ${SLOT}\r\n` })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts).toHaveLength(1)
  expect(scripts[0]).toContain(AUTO)
  expect(scripts[0]).not.toContain('Start-Process $wtExe')
  expect(commands).toEqual([{ command: 'exit' }])
  expect(toasts.join(' ')).toContain("this pane's slot resumes this session")
})

test("the restart's own look names the state folder, so a pane running the shipped slot runner keeps its place", async ($, on) => {
  const { scripts, commands, toasts, clock } = engine(on, { env: STAMP, placement: FILE, probe: looked, answers: () => `claim slot:${SLOT}\r\nlaunched slot ${SLOT}\r\n` })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts).toHaveLength(1)
  expect(scripts[0]).toContain(AUTO)
  expect(scripts[0]).not.toContain('Start-Process $wtExe')
  expect(commands).toEqual([{ command: 'exit' }])
  expect(toasts.join(' ')).toContain("this pane's slot resumes this session")
})

const NOT_BEGUN = 'the window had not begun 15.1 s after it started (3.1 GB of memory free, CPU at 98%), so it was ended; the session goes on here, and trying again is reasonable'

test("a slot runner passed over, and the window refused too: the not-restarted line, the toast and the log say both", async ($, on) => {
  const { commands, toasts, logs, prompts, clock } = engine(on, { probe: slotted(false), refuses: () => `refused place self-restart: the launch could not be placed: ${NOT_BEGUN}` })
  await $.session.start(start)
  await restart($, clock)
  expect(commands).toEqual([])
  expect(prompts).toHaveLength(1)
  for (const said of [prompts[0] ?? '', toasts.join('\n')]) {
    expect(said).toContain('the window had not begun 15.1 s after it started (3.1 GB of memory free, CPU at 98%)')
    expect(said).toContain(`; and this pane's slot wasn't used: ${SLOT_NOT_LIVE}`)
  }
  expect(prompts[0]).toMatch(/^self-restart: not restarted \(no window opened: /)
  expect(logs.some(line => line.startsWith(`this pane's slot runner isn't used: ${SLOT_NOT_LIVE}. The restart was refused elsewhere too: `))).toBe(true)
})

test("a slot the probe took and the launch's own look passed over, then the window refused: the launch's reason is said", async ($, on) => {
  const { commands, toasts, logs, prompts, clock } = engine(on, { probe: slotted(true), refuses: () => `fallback ${SLOT_NOT_LIVE}\r\nrefused place self-restart: the launch could not be placed: ${NOT_BEGUN}` })
  await $.session.start(start)
  await restart($, clock)
  expect(commands).toEqual([])
  expect(prompts).toHaveLength(1)
  for (const said of [prompts[0] ?? '', toasts.join('\n')]) expect(said).toContain(`; and this pane's slot wasn't used: ${SLOT_NOT_LIVE}`)
  expect(logs.some(line => line.startsWith(`this pane's slot runner isn't used: ${SLOT_NOT_LIVE}. The restart was refused elsewhere too: `))).toBe(true)
})

test('no slot runner over the session, and the window refused: nothing is said of a slot', async ($, on) => {
  const { prompts, logs, clock } = engine(on, { refuses: () => `refused place self-restart: the launch could not be placed: ${NOT_BEGUN}` })
  await $.session.start(start)
  await restart($, clock)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).not.toContain("this pane's slot")
  expect(logs.join('\n')).not.toContain("this pane's slot runner isn't used")
})

test("a slot runner passed over for the tab placement.json names: the restart says why, naming the tab", async ($, on) => {
  const { toasts, logs, session, clock } = engine(on, { env: STAMP, placement: FILE, probe: slotted(false) })
  await $.session.start(start)
  await restart($, clock)
  expect(toasts).toContain(`Restarting: a new tab in window claude-1 resumes this session once it has exited, not this pane's slot (${SLOT_NOT_LIVE}). Testing.`)
  expect(logs).toContain(`this pane's slot runner isn't used: ${SLOT_NOT_LIVE}. A new tab in window claude-1 resumes the session.`)
  expect(JSON.stringify(session.appended())).toContain("It restarted in a new tab in window claude-1, not this pane's slot: ")
})

test('a bad file means no placement: today\'s window, said once in the log', async ($, on) => {
  const { scripts, logs, clock } = engine(on, { env: STAMP, placement: JSON.stringify({ v: 1, layout: [{ window: '0', tabs: ['t'], folder: 'C:\\x' }] }) })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts[0]).not.toContain('Start-Process $wtExe')
  expect(logs.filter(line => line.startsWith('placement.json is not of its shape')).length).toBeLessThanOrEqual(1)
})

test('refused for want of Windows Terminal, or the slot runner: the next place, then today\'s window; nothing else moves on', async ($, on) => {
  let n = 0
  const { scripts, commands, clock } = engine(on, {
    env: STAMP,
    placement: FILE,
    refuses: () => {
      n += 1
      return n === 1 ? 'refused wt self-restart: a tab needs Windows Terminal 1.19 or later' : n === 2 ? 'refused slotscript self-restart: the slot runner is not in place' : undefined
    },
  })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts).toHaveLength(3)
  expect(scripts[0]).toContain('-w claude-1 nt')
  expect(scripts[1]).toContain('-w claude-overflow')
  expect(scripts[2]).not.toContain('Start-Process $wtExe')
  expect(commands).toEqual([{ command: 'exit' }])
})

test("a place the launch can't be built for (a config folder Windows Terminal would expand): the next place, not a refused restart (N3)", async ($, on) => {
  const { scripts, commands, clock } = engine(on, { env: { ...STAMP, CLAUDE_CONFIG_DIR: 'C:\\config%x' }, placement: FILE })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts).toHaveLength(1)
  expect(scripts[0]).toContain('$window = Start-Process -FilePath')
  expect(commands).toEqual([{ command: 'exit' }])
})

test("refused for a launch shell order nothing of which can host the named window: 'auto' after it is tried (its window may run under cmd), and nothing exits when it is refused too", async ($, on) => {
  let n = 0
  const POLICY = 'refused policy self-restart: a Group Policy execution policy runs no unsigned script file (Windows PowerShell AllSigned), and a new window runs its own script from one, so none is opened'
  const { scripts, commands, toasts, clock } = engine(on, {
    env: STAMP,
    placement: FILE,
    refuses: script => {
      n += 1
      // The tab for want of Windows Terminal; then each place that may open a plain window, for the policy.
      return n === 1 ? 'refused wt self-restart: a tab needs Windows Terminal 1.19 or later' : script.includes("Refuse 'policy'") ? POLICY : undefined
    },
  })
  await $.session.start(start)
  await restart($, clock)
  // The tab (wt), then the named window (policy), then 'auto' (policy too, in this fake).
  expect(scripts).toHaveLength(3)
  expect(scripts[1]).toContain('-w claude-overflow')
  expect(scripts[2]).not.toContain('-w claude-overflow')
  expect(scripts[2]).toContain('if ($slotOk) { $by = "slot:" + $slot["id"]; $transport = "slot" } else { $transport = "window" }')
  expect(commands).toEqual([])
  expect(toasts.join('\n')).toContain("Restart didn't run: the launcher didn't place the restart (refused: self-restart: a Group Policy execution policy runs no unsigned script file")
})

test('any other refusal stops the restart: nothing more is tried, and nothing exits', async ($, on) => {
  const { scripts, commands, clock } = engine(on, { env: STAMP, placement: FILE, refuses: () => 'refused claim self-restart: another holds the claim' })
  await $.session.start(start)
  await restart($, clock)
  expect(scripts).toHaveLength(1)
  expect(commands).toEqual([])
})

test('a wake-up pending, by self-wake\'s marker, refuses the restart at the call (S1-9)', async ($, on) => {
  const { clock } = engine(on, { wake: wakeMarker({ armed: true, due: 2_000_000, at: 1 }) })
  void clock
  await $.session.start(start)
  const refused = await $.tool.call({ tool: TOOL, reason: 'Testing.' })
  expect(refused.deny).toContain('a wake-up is pending')
})

test("the trampoline: GO_VIA ships as 'direct', its command registered all the same, and typing it does nothing", async ($, on) => {
  const { registered, commands } = engine(on)
  await $.session.start(start)
  expect(GO_VIA).toBe('direct')
  expect(go.via).toBe('direct')
  expect(registered).toContain('self-restart-go')
  expect((await $.command.run({ command: 'self-restart-go', args: 'typed by a person', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })).text).toBe(GO_NOTHING)
  expect(await goAnswer($ as never, go, 'typed')).toEqual({ text: GO_NOTHING })
  expect(commands).toEqual([])
})

// The plugin's hooks load apart from a test's modules, so a test can't flip the `go` they use: each case below
// asserts the GO_VIA that ships. With 'direct' (today) it checks the plain /exit, its first half; once GO_VIA itself
// is flipped to 'trampoline', the same case checks the dequeue instead, its second half. The S2 round ran the second
// halves against a copy of the plugin with the constant changed: the stand-down passes; the /exit does not yet, as the
// kit refuses a command from a command.run hook (M17b). On a flip, 'through it: dequeued' fails until the design's
// Trampoline C. The README's trampoline passage lists these cases with the flag.
type Case = readonly [name: string, body: Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>]
/** One case, by the GO_VIA that ships: `direct` today, `flipped` once it is 'trampoline'. Each half asserts; neither passes unchecked. */
function byVia(direct: Case, flipped: Case): void {
  const [name, body] = GO_VIA === 'trampoline' ? flipped : direct
  test(name, body)
}
/** What the engine does with the queued command: runs it, through the plugin's own hook. */
async function dequeue($: TestDollar, clock: { advance: (ms: number) => Promise<void> }, args: string): Promise<void> {
  await $.command.run({ command: 'self-restart-go', args, origin: { kind: 'plugin', name: 'self-restart' }, presentation: { isFullscreen: false, columns: 120 } })
  await clock.advance(1)
}

byVia(
  [
    "GO_VIA 'direct': /exit is queued as the turn ends, after the two looks at the process tree (the call's and the arm's); nothing goes through self-restart-go, and its command dequeued with no nonce runs nothing",
    async ($, on) => {
      const { probes, commands, clock, queuedGo } = engine(on)
      await $.session.start(start)
      await restart($, clock)
      expect(probes()).toBe(2)
      expect(commands).toEqual([{ command: 'exit' }])
      expect(queuedGo.args).toBe('')
      expect((await $.command.run({ command: 'self-restart-go', args: queuedGo.args, origin: { kind: 'plugin', name: 'self-restart' }, presentation: { isFullscreen: false, columns: 120 } })).text).toBe(GO_NOTHING)
      await clock.advance(1)
      expect(probes()).toBe(2)
      expect(commands).toEqual([{ command: 'exit' }])
    },
  ],
  [
    'through it: dequeued with nothing changed, /exit runs, after a look at the process tree',
    async ($, on) => {
      const { probes, commands, clock, queuedGo } = engine(on)
      await $.session.start(start)
      await restart($, clock)
      expect(commands).toEqual([])
      await dequeue($, clock, queuedGo.args)
      expect(probes()).toBe(3)
      expect(commands).toEqual([{ command: 'exit' }])
    },
  ],
)

byVia(
  [
    "GO_VIA 'direct': a job that starts under the session after the arm's look is never looked for: /exit runs on two looks, and the claim and the restart's record stay for the resumed session (the gap the trampoline closes)",
    async ($, on) => {
      const { probes, commands, toasts, released, held, clock } = engine(on, { busyFrom: 3 })
      await $.session.start(start)
      await restart($, clock)
      expect(probes()).toBe(2)
      expect(commands).toEqual([{ command: 'exit' }])
      expect(released()).toBe(0)
      expect(Object.keys((held.get('restarts') ?? {}) as Record<string, unknown>)).toEqual([ID])
      expect(toasts.join(' ')).not.toContain('Restart stood down')
    },
  ],
  [
    'through it: a job under this session at dequeue stands it down: no /exit, the claim released, the restart gone from the store, and said',
    async ($, on) => {
      const { commands, toasts, released, held, clock, queuedGo } = engine(on, { busyFrom: 3 })
      await $.session.start(start)
      await restart($, clock)
      await dequeue($, clock, queuedGo.args)
      expect(commands).toEqual([])
      expect(released()).toBeGreaterThan(0)
      expect(held.get('restarts')).toEqual({})
      expect(toasts.join(' ')).toContain('Restart stood down')
    },
  ],
)
