// self-restart in the claude wrapper's tab: a session started through the wrapper (CLAUDE_PANE_TOKEN,
// and a pane file naming the PowerShell that is its claude.exe's parent) restarts in the same tab, by
// a ticket and no window; any other falls back to the slot or the window, as before. The claim lock,
// the full safe point and the pending marker hold as they do for the window. Each is one run of the
// shared launcher (launch). The scripts answer from fixtures: nothing here starts a process.
import { expect, mock, test } from 'claude-code/testing'
import type { AgentInfo, AgentStatus, On } from 'claude-code'
import { CLOUD_START_SCRIPT } from '../hooks/cloud-start'
import { launchScriptText } from '../hooks/launcher'
import { checkPaneTicket, type LaunchInput, panePath, paneTicketPath, placementPath, quoted, SLOT_SCRIPT_SHA256, slotRecordPath } from '../hooks/machine'

const TOOL = 'mcp__self-restart__restart_after_turn'
/** A transcript under the repo's project folder, in any config folder: where `claude --resume` finds the session. */
const TRANSCRIPT = /\\projects\\C--work-repo\\[0-9a-f-]{36}\.jsonl$/
const HOUR = 60 * 60 * 1000
const ID = '00000000-0000-4000-a000-000000000001'
const OTHER = '00000000-0000-4000-a000-000000000002'
const TOKEN = '00000000-0000-4000-a000-000000000003'
const LOCAL = 'C:\\Users\\u\\AppData\\Local'
const STATE = `${LOCAL}\\claude-self-tools`
const REPO = 'C:\\work\\repo'
/** The PowerShell that runs this session's claude.exe 100: pid 20, started at this FILETIME. */
const SHELL_STARTED = '134062345678901240'
const PANE = JSON.stringify({ v: 2, pid: 20, started: SHELL_STARTED })
/** The time the restart runs at: the clock's start, and the half second after the turn's end. */
const AT = 1_000_500

/**
 * The path the plugin asked for, from the path a fake file hook is given. On Linux a Windows path (C:\...) is a relative
 * one, so the test kit resolves it against the plugin's folder before any hook sees it, as `<that folder>/C:\...`: that
 * prefix is taken off, and the drive and what follows it are what the plugin asked for. On Windows, and for a POSIX
 * path, the path is as given. Nothing is resolved with Node's path. (self-chrome's and self-switch's tests read it the
 * same way, #93 and #91.)
 */
const asked = (path: string): string => /^\/.*\/([A-Za-z]:\\[^/]*)$/.exec(path)?.[1] ?? path

/** A probe's answer: claude.exe 100 under PowerShell 20 in a tab, the probe under it, and `under`, what else runs under the session. */
const probeOf = (under: Record<string, unknown>[] = []) =>
  `${JSON.stringify({
    v: 1,
    self: 300,
    session: { pid: 100, created: '134062345688901240' },
    slot: null,
    procs: [
      { pid: 20, ppid: 10, created: SHELL_STARTED, name: 'pwsh.exe', cls: 'shell' },
      { pid: 21, ppid: 10, created: SHELL_STARTED, name: 'pwsh.exe', cls: 'shell' },
      { pid: 100, ppid: 20, created: '134062345688901240', name: 'claude.exe' },
      { pid: 300, ppid: 100, created: '134062355668901240', name: 'powershell.exe', cls: 'shell' },
      ...under,
    ],
    registry: [],
    transcripts: [],
    locks: [],
    claim: null,
    heavy: null,
    freeKb: null,
    errors: [],
  })}\r\n`

type Options = {
  /** The session's CLAUDE_PANE_TOKEN; none: not started through the wrapper. */
  token?: string
  /** The pane file's text; null: there is none (undefined takes the default, a version 2 pane file of the parent). */
  pane?: string | null
  /** What the probe answers. */
  probe?: string
  /** What the pane script does: writes the ticket, finds the claim held, fails after taking it, or fails after writing the ticket too. */
  paneScript?: 'writes' | 'held' | 'fails' | 'wrote-fails'
  /** The session's crons, as CronList lists them. */
  crons?: readonly { readonly id: string; readonly humanSchedule?: string }[]
  /** What /exit does. */
  exit?: 'exits' | 'refused'
  /**
   * What the launcher leaves: a window (`launched`) or this pane's slot a record (`slot`); or its run
   * times out after writing this pane's slot a record (`slot-late`: `$.process.run` throws, no answer); or
   * finds no Windows Terminal (`no-wt`): a tab, or a named window with a better place after it, refuses
   * (`wt`), and a named window alone opens a plain one, saying so, as the launch script does.
   */
  launcher?: 'window' | 'slot' | 'slot-late' | 'no-wt'
  /** A subagent starts while the pane script or the launcher runs: the restart stops right before its exit. */
  agentDuring?: boolean
  /** The session's kept custom title, self-remote-control's `title` (which the restart reads, never writes); left out, never read here. */
  title?: string | null
  /** The read of that title refused, with this reason (as the engine refuses a read it can't serve). */
  titleFails?: string
  /** This session's Remote Control, by the remote-control command's description, and the setting for all sessions; left out, neither is listed here. */
  rc?: { readonly state: 'connected' | 'not connected'; readonly forAll?: boolean }
  /** This session's own claude.exe command line, as the model read finds it; absent: none. */
  commandLine?: string
}

/** The engine's own row owner, as the /config list names it. */
const ENGINE = { plugin: 'engine', tier: 'core' } as const

/** The slot runner a `slot` launcher found: its id, and the claim it took. */
const SLOT = '20-134062345678901240'

/**
 * An agent as `$.agent.list()` answers it (AgentInfo, Claude Code 2.1.326): a subagent with the test's
 * description and status; its task's status by the engine's rule (`waiting` is a subagent whose turn
 * ended, `idle` a teammate between turns); zeros for its start and readings. The plugin reads its
 * status, description, type and id alone.
 */
const listed = (a: { description: string; status: AgentStatus }, i: number): AgentInfo => ({
  id: `a${i}`,
  type: 'general-purpose',
  ...a,
  kind: 'local_agent',
  taskStatus: a.status === 'waiting' ? 'completed' : a.status === 'idle' ? 'running' : a.status,
  label: a.description,
  startTime: 0,
  cwd: '/',
  tokenCount: 0,
  tokenSamples: [0],
  hasRow: false,
})

/** The engine beneath the plugin; and what it was asked to run and say. */
function engine(on: On, { token = TOKEN, pane = PANE, probe = probeOf(), paneScript: answer = 'writes', crons = [], exit = 'exits', launcher = 'window', agentDuring = false, title, titleFails, rc, commandLine }: Options = {}) {
  const prompts: string[] = []
  const agents: AgentInfo[] = []
  const scripts: string[] = []
  const kinds: string[] = []
  const described: string[] = []
  const commands: string[] = []
  const toasts: string[] = []
  const logs: string[] = []
  const writes: { path: string; text: string }[] = []
  /** The files the scripts wrote, and the plugin wrote over: what fs.read finds. */
  const files = new Map<string, string>()
  const held = new Map<string, unknown>()
  const world = { probe }
  const clock = mock.clock(on, { now: 1_000_000 })
  const session = mock.session(on)
  mock.env(on, { OS: 'Windows_NT', SystemRoot: 'C:\\Windows', LOCALAPPDATA: LOCAL, USERPROFILE: 'C:\\Users\\u', ...(token === '' ? {} : { CLAUDE_PANE_TOKEN: token }) })
  on('tool.check', { tool: 'CronList' }, () => ({ decision: 'allow' as const }))
  on('tool.call', { tool: 'CronList' }, (_, e) =>
    ('input' in e ? { isError: true, result: 'InputValidationError', text: 'InputValidationError' } : { result: { jobs: crons }, text: `${crons.length} scheduled jobs.` }) as never,
  )
  // Each file hook reads the path the plugin asked for (asked): on Linux the kit hands it a C:\... path prefixed with the plugin's folder.
  on('fs.read', (_, e) => {
    const path = asked(e.path)
    return files.has(path) ? { value: files.get(path) as string } : path === panePath(STATE, TOKEN) && pane !== null ? { value: pane } : { deny: `ENOENT: ${path}` }
  })
  on('fs.write', (_, e) => {
    const path = asked(e.path)
    writes.push({ path, text: e.text })
    files.set(path, e.text)
    return { value: undefined }
  })
  on('store.get', (_, e) => ({ value: held.get(e.key) }))
  on('store.set', (_, e) => {
    held.set(e.key, JSON.parse(JSON.stringify(e.value)))
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: ID }))
  on('tool.list', () => ({ value: [] }))
  // This conversation's transcript, under the repo's project folder: the start folder holds it.
  on('fs.exists', (_, e) => ({ value: files.has(asked(e.path)) || TRANSCRIPT.test(e.path) }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.cwd', () => ({ value: REPO }))
  on('tool.register', (_, e) => {
    described.push(String(e.description))
    return { value: { tool: TOOL } }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(String(e.text))
    return { value: undefined }
  })
  on('agent.list', () => ({ value: agents }))
  on('classic.SessionStart', () => ({}))
  // self-remote-control's kept title, as its owner keeps it, each read of another plugin's value recorded as the engine
  // got it; and this session's Remote Control, as the engine lists it.
  const foreignReads: { plugin: string; key: string; id?: string }[] = []
  if (title !== undefined || titleFails !== undefined) {
    on('state.get', (_, e, next) => {
      if (e.plugin === 'self-restart') return next(e)
      foreignReads.push({ plugin: e.plugin, key: e.key, ...(e.id === undefined ? {} : { id: String(e.id) }) })
      if (e.plugin !== 'self-remote-control' || e.key !== 'title') return next(e)
      return titleFails !== undefined ? { deny: titleFails } : { value: { value: title ?? null, version: 1 } }
    })
  }
  if (rc !== undefined) {
    on('command.list', () => ({
      value: [{ name: 'remote-control', description: rc.state === 'connected' ? 'Disconnect Remote Control' : 'Control this session from your phone or claude.ai/code', source: 'builtin' as const }],
    }))
    on('config.list', () => ({
      value: [{ key: 'remoteControl', label: 'Remote Control for all sessions', kind: 'choice', value: rc.forAll === true ? 'true' : 'false', options: ['true', 'false', 'default'], provider: ENGINE, isLocked: false }],
    }))
  }
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)
    return { text: e.text }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => {
    if (e.argv[0] === 'git') return { value: { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }
    const script = String(e.init?.stdin ?? '')
    // #126: the `claude --cloud` start check (cloud-start.ts), answered apart: an ordinary session.
    if (script === CLOUD_START_SCRIPT) return ok('session\r\n')
    // This session's own command line, read for its model (modelReadScript): started with none.
    if (script.includes('-Property ProcessId, CreationDate, CommandLine')) return ok(commandLine === undefined ? 'none\r\n' : `commandline ${[...new TextEncoder().encode(commandLine)].map(b => b.toString(16).padStart(2, '0')).join('')}\r\n`)
    if (script.includes('$ids = @(')) return ok(world.probe)
    // The shared launcher's script: for this tab when it places a ticket ({ pane }), else 'auto'.
    const kind = script.includes("$placed = 'pane ") ? 'pane' : script.includes("'not-ours'") ? 'release' : 'launcher'
    kinds.push(kind)
    scripts.push(script)
    if (kind === 'release') return ok('released\r\n')
    if (agentDuring) agents.push(listed({ description: 'Lint', status: 'running' }, 1))
    // The launch takes the claim its script names, and says so, as it does on the machine.
    const by = /^\$by = '(launch:[0-9a-f-]{36})'$/m.exec(script)?.[1] ?? 'none'
    if (kind === 'launcher' && launcher === 'slot-late') {
      // The record went in, then the run was killed at its timeout: no answer at all.
      files.set(slotRecordPath(STATE, SLOT), JSON.stringify({ v: 1, resume: ID, folder: REPO, at: AT, configDirs: ['C:\\Users\\u\\.claude'] }))
      return { deny: 'the process timed out after 30000 ms' }
    }
    if (kind === 'launcher' && launcher === 'no-wt' && script.includes('Start-Process $wtExe')) {
      return script.includes("Refuse 'wt'")
        ? ok('refused wt self-restart: a named window needs Windows Terminal 1.19 or later\r\n')
        : ok(`claim ${by}\r\nfallback Windows Terminal 1.19 or later is not here, so a plain window, not the one named\r\nlaunched window - 17716\r\n`)
    }
    if (kind === 'launcher') return ok(launcher === 'slot' ? `claim slot:${SLOT}\r\nlaunched slot ${SLOT}\r\n` : `claim ${by}\r\nlaunched window - 17716\r\n`)
    if (answer === 'held') return ok('refused claim self-restart: another switch, restart or launch holds the claim on this conversation\r\n')
    if (answer === 'fails') return ok(`claim ${by}\r\n`, 1)
    if (answer === 'wrote-fails') {
      files.set(paneTicketPath(STATE, TOKEN) ?? '', /^\s*\$text = '(\{.+\})'$/m.exec(script)?.[1] ?? '')
      return ok(`claim ${by}\r\n`, 1)
    }
    return ok(`claim ${by}\r\nlaunched pane ${TOKEN}\r\n`)
  })
  on('command.run', async (_, e, next) => {
    commands.push(e.command)
    if (exit === 'refused') return next(e)
    await clock.sleep(HOUR)
    return {}
  })
  /** The rows the model reads, as text. */
  const rows = () => session.appended().flatMap(row => ((row as { message?: { content?: { text?: unknown }[] } }).message?.content ?? []).map(block => String(block.text)))
  return { scripts, kinds, described, commands, toasts, logs, writes, files, held, world, clock, session, rows, prompts, foreignReads }
}

const start = { cwd: REPO, surface: 'terminal', isInteractive: true } as const
const answered = { answer: 'done', durationMs: 1, turnId: 't1', isAborted: false, reason: 'answer' } as const
const MARKER = `${STATE}\\pending\\${ID}.json`

/** The ticket for this tab, as the pane script writes it, but its claim (a fresh launch's each time). */
const TICKET = { token: TOKEN, resume: ID, dir: REPO, at: AT }

/** self-restart's launch, as the shared launcher builds it: this tab's ticket, or 'auto' (this pane's slot, else a window). */
const launchFor = (claim: string, where: LaunchInput['where']): LaunchInput => ({
  powershell: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  kind: 'resume',
  id: ID,
  folder: REPO,
  claim,
  configDirs: ['C:\\Users\\u\\.claude'],
  stateDir: STATE,
  where,
  waitForExit: { pid: 100, created: '134062345688901240' },
  now: AT,
  tool: 'self-restart',
  deadline: AT + 20_000,
})

/** The launch claim a launch script takes and a ticket names. */
const claimOf = (script: string | undefined): string => /^\$by = '(launch:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})'$/m.exec(script ?? '')?.[1] ?? 'none'

test('started through the claude wrapper: one script takes the claim and leaves this tab a ticket naming it, no window opens, and the session exits', async ($, on) => {
  const { scripts, kinds, commands, toasts, held, rows, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.', resume: 'Go on.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['pane'])
  const by = claimOf(scripts[0])
  expect(by).not.toBe('none')
  expect(scripts).toEqual([launchScriptText(launchFor(by, { pane: { token: TOKEN } }))])
  // The ticket: this tab's token, this session's id, the claim, the folder it started in, now; one the wrapper takes.
  const written = /^\s*\$text = '(\{.+\})'$/m.exec(scripts[0] ?? '')?.[1] ?? ''
  expect(TICKET.token).toBe(TOKEN)
  // It names this session's config folder: the wrapper's last look reads it, with its own.
  const configDirs = ['C:\\Users\\u\\.claude']
  expect(JSON.parse(written)).toEqual({ v: 1, token: TOKEN, resume: ID, by, dir: REPO, at: AT, configDirs })
  expect(checkPaneTicket(written, TOKEN, AT)).toEqual({ ticket: { v: 1, token: TOKEN, resume: ID, by, dir: REPO, at: AT, configDirs } })
  // A fresh launch's claim each time.
  expect(by).not.toBe('launch:00000000-0000-4000-a000-000000000004')
  // The claim, in the same run, before the ticket: for one launch, its transport the tab.
  const script = scripts[0] ?? ''
  expect(script.indexOf("$transport = 'pane'")).toBeGreaterThan(0)
  expect(script.indexOf('if (-not $taken) {')).toBeLessThan(script.indexOf('[IO.File]::WriteAllText($temp'))
  expect(script.indexOf('[IO.File]::Move($temp, $final)')).toBeGreaterThan(script.indexOf('[IO.File]::WriteAllText($temp'))
  expect(commands).toEqual(['exit'])
  expect(toasts).toContain('Restarting: this tab resumes this session once it has exited. Switched accounts.')
  expect((held.get('restarts') as Record<string, { claim?: string }>)[ID]?.claim).toBe(by)
  expect(rows().at(-1)).toBe('This session restarted at its own request (restart_after_turn). Reason: Switched accounts.')
})

/** A pane file the window's own wrapper writes: version 3, hosted by claude-launch.ps1 -Wrapper. */
const HOSTED = JSON.stringify({ v: 3, pid: 20, started: SHELL_STARTED, hosted: true })
/** placement.json naming a window for a restart (the launch section's, which a restart's falls back to). */
const PLACED = JSON.stringify({ v: 1, layout: [], restart: { prefer: ['window'] }, launch: { prefer: ['window'], window: { name: 'claude-overflow' } } })

test("in a window a launch opened (its wrapper hosted), placement.json naming a window: the restart goes there, not this window's ticket", async ($, on) => {
  const { scripts, kinds, files, clock } = engine(on, { pane: HOSTED })
  files.set(placementPath(STATE), PLACED)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['launcher'])
  expect(scripts[0]).toContain('Start-Process $wtExe -ArgumentList $wtLine')
  expect(scripts[0]).toContain("-w claude-overflow nt")
})

test("in a hosted window, placement.json naming a window, and no Windows Terminal: the named window refuses, and this window's ticket keeps the session, never a new plain window", async ($, on) => {
  const { scripts, kinds, files, toasts, clock } = engine(on, { pane: HOSTED, launcher: 'no-wt' })
  files.set(placementPath(STATE), PLACED)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['launcher', 'pane'])
  expect(scripts[0]).toContain("Refuse 'wt' ($tool + ': a named window needs Windows Terminal")
  expect(scripts[0]).toContain('Start-Process $wtExe -ArgumentList $wtLine')
  expect(toasts).toContain('Restarting: this tab resumes this session once it has exited. Switched accounts.')
})

test('a named window with nothing better after it (a tab typed in, or no hosted window): with no Windows Terminal, the plain window, as before', async ($, on) => {
  const { scripts, kinds, files, clock } = engine(on, { pane: null, launcher: 'no-wt' })
  files.set(placementPath(STATE), PLACED)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds[0]).toBe('launcher')
  expect(scripts[0]).toContain('Start-Process $wtExe -ArgumentList $wtLine')
  expect(scripts[0]).not.toContain("Refuse 'wt' ($tool + ': a named window")
})

test('in a hosted window with no placement: its ticket, the same window, as before', async ($, on) => {
  const hosted = engine(on, { pane: HOSTED })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await hosted.clock.advance(1000)
  expect(hosted.kinds).toEqual(['pane'])
})

test('in a tab typed in (its pane file not hosted), placement.json naming a window: still this tab', async ($, on) => {
  const typed = engine(on, { pane: JSON.stringify({ v: 3, pid: 20, started: SHELL_STARTED }) })
  typed.files.set(placementPath(STATE), PLACED)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await typed.clock.advance(1000)
  expect(typed.kinds).toEqual(['pane'])
})

test("the resumed session releases the tab's claim, once", async ($, on) => {
  const { scripts, kinds, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  await $.classic.SessionStart({ source: 'resume', session_id: ID })
  await clock.advance(1000)
  expect(kinds).toEqual(['pane', 'release'])
  expect(scripts[1]).toContain(`$lock.by -cne '${claimOf(scripts[0])}'`)
})

// The session's kept custom title, carried through the restart: Remote Control comes up under it in the process the
// restart places, from its first connect, when it is on (connected now, or on for all sessions) and the title is a
// session name. Never --name beside --resume: the name rides on Remote Control alone.

/** A pane file of the current wrapper (version 4), which passes a ticket's Remote Control name beside its resume. */
const PANE_4 = JSON.stringify({ v: 4, pid: 20, started: SHELL_STARTED })
/** A pane file of the wrapper before it (version 3), which passes none. */
const PANE_3 = JSON.stringify({ v: 3, pid: 20, started: SHELL_STARTED })

test("Remote Control connected, the session titled lane-x: the tab's ticket carries the name, for a wrapper of pane file version 4", async ($, on) => {
  const { scripts, kinds, commands, logs, clock, foreignReads } = engine(on, { pane: PANE_4, title: 'lane-x', rc: { state: 'connected' } })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['pane'])
  // The one read of another plugin's value, as the engine gets it: exactly self-remote-control's title, once, no family id.
  expect(foreignReads).toEqual([{ plugin: 'self-remote-control', key: 'title' }])
  const by = claimOf(scripts[0])
  expect(scripts).toEqual([launchScriptText({ ...launchFor(by, { pane: { token: TOKEN } }), remoteControl: 'lane-x' })])
  const written = /^\s*\$text = '(\{.+\})'$/m.exec(scripts[0] ?? '')?.[1] ?? ''
  expect(JSON.parse(written)).toEqual({ v: 1, token: TOKEN, resume: ID, by, dir: REPO, at: AT, configDirs: ['C:\\Users\\u\\.claude'], rc: 'lane-x' })
  // The launch itself reads the pane file for it, before the claim, whatever the restart judged.
  expect(scripts[0]).toContain('s claude wrapper is not of pane file version 4, which passes the Remote Control name beside its resume')
  // No --name rides with the resume: the ticket has no field for one.
  expect(written).not.toMatch(/"name"/)
  expect(commands).toEqual(['exit'])
  expect(logs.some(l => l.includes("claude wrapper isn't used"))).toBe(false)
})

test("Remote Control connected, a wrapper of pane file version 3, which passes no name: the tab is passed over, and the window carries -RemoteControl lane-x; the log and the row say why", async ($, on) => {
  const { scripts, kinds, logs, rows, clock } = engine(on, { pane: PANE_3, title: 'lane-x', rc: { state: 'connected' } })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['launcher'])
  // 'auto': this pane's slot's record carries rc, the window claude-launch.ps1 -RemoteControl $rcName.
  expect(scripts).toEqual([launchScriptText({ ...launchFor(claimOf(scripts[0]), 'auto'), remoteControl: 'lane-x' })])
  expect(scripts[0]).toContain("rc = 'lane-x'; configDirs = [object[]]$configDirs;")
  const why = "this tab's claude wrapper is an older one (its pane file is version 3), which passes no Remote Control name on its resume, and this move turns Remote Control on under the session's name: copy the current claude-wrapper.ps1 into place"
  expect(logs).toContain(`this tab's claude wrapper isn't used: ${why}. A new window resumes the session.`)
  expect(rows().at(-1)).toContain(`It restarted in a new window, not in its tab through the claude wrapper: ${quoted(why)}.`)
})

/** A pane file of the wrapper that passes a ticket's model beside its resume (version 5). */
const PANE_5 = JSON.stringify({ v: 5, pid: 20, started: SHELL_STARTED })
const MODEL_WHY = "this tab's claude wrapper is an older one (its pane file is version 4), which passes no model on its resume, and this move names one: copy the current claude-wrapper.ps1 into place"

test("a named model, a wrapper of pane file version 4, which passes no model: the tab is passed over, and the slot's record carries it; the log and the row say why", async ($, on) => {
  const { scripts, kinds, logs, rows, clock } = engine(on, { pane: PANE_4 })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switch the model.', model: 'opus' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['launcher'])
  expect(scripts).toEqual([launchScriptText({ ...launchFor(claimOf(scripts[0]), 'auto'), model: 'opus' })])
  expect(scripts[0]).toContain("model = 'opus'; configDirs = [object[]]$configDirs;")
  expect(scripts[0]).toContain('-Wrapper -Hosted -Model $model')
  expect(logs).toContain(`this tab's claude wrapper isn't used: ${MODEL_WHY}. A new window resumes the session.`)
  expect(rows().at(-1)).toContain(`It restarted in a new window, not in its tab through the claude wrapper: ${quoted(MODEL_WHY)}.`)
})

test("a named model, a wrapper of pane file version 5: the tab's ticket carries it, and the launch reads the version itself", async ($, on) => {
  const { scripts, kinds, clock } = engine(on, { pane: PANE_5 })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switch the model.', model: 'claude-sonnet-5-5[1m]' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['pane'])
  const by = claimOf(scripts[0])
  expect(scripts).toEqual([launchScriptText({ ...launchFor(by, { pane: { token: TOKEN } }), model: 'claude-sonnet-5-5[1m]' })])
  const written = /^\s*\$text = '(\{.+\})'$/m.exec(scripts[0] ?? '')?.[1] ?? ''
  expect(JSON.parse(written)).toEqual({ v: 1, token: TOKEN, resume: ID, by, dir: REPO, at: AT, configDirs: ['C:\\Users\\u\\.claude'], model: 'claude-sonnet-5-5[1m]' })
  expect(scripts[0]).toContain('which passes the model beside its resume')
})

test('a model kept from the session\'s own command line does what a named one does: the tab of version 5 carries it', async ($, on) => {
  const commandLine = '"C:\\Users\\u\\.local\\bin\\claude.exe" --model sonnet --name lane-x'
  const five = engine(on, { pane: PANE_5, commandLine })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Plugins reload.' })
  await $.turn.complete(answered)
  await five.clock.advance(1000)
  expect(five.kinds).toEqual(['pane'])
  expect(five.scripts).toEqual([launchScriptText({ ...launchFor(claimOf(five.scripts[0]), { pane: { token: TOKEN } }), model: 'sonnet' })])
})

test('a model kept from the command line, a wrapper of pane file version 4: the window carries it', async ($, on) => {
  const { scripts, kinds, logs, clock } = engine(on, { pane: PANE_4, commandLine: '"C:\\Users\\u\\.local\\bin\\claude.exe" --model=haiku' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Plugins reload.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['launcher'])
  expect(scripts).toEqual([launchScriptText({ ...launchFor(claimOf(scripts[0]), 'auto'), model: 'haiku' })])
  expect(logs).toContain(`this tab's claude wrapper isn't used: ${MODEL_WHY}. A new window resumes the session.`)
})

test('`default` in a wrapper tab of version 4: no model is named or kept, so the tab keeps the session', async ($, on) => {
  const { scripts, kinds, clock } = engine(on, { pane: PANE_4, commandLine: '"C:\\claude.exe" --model opus' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Back to the default.', model: 'default' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['pane'])
  expect(scripts).toEqual([launchScriptText(launchFor(claimOf(scripts[0]), { pane: { token: TOKEN } }))])
})

test('Remote Control on for all sessions, though not connected now: the name goes all the same', async ($, on) => {
  const { scripts, kinds, clock } = engine(on, { pane: PANE_4, title: 'lane-x', rc: { state: 'not connected', forAll: true } })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['pane'])
  expect(scripts).toEqual([launchScriptText({ ...launchFor(claimOf(scripts[0]), { pane: { token: TOKEN } }), remoteControl: 'lane-x' })])
})

test("a read of self-remote-control's kept title the engine refuses: said in the log, in its own words, and the restart goes on with no name", async ($, on) => {
  const { scripts, kinds, logs, clock, foreignReads } = engine(on, { pane: PANE_3, titleFails: 'another plugin\'s value is not served here', rc: { state: 'connected' } })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(foreignReads).toEqual([{ plugin: 'self-remote-control', key: 'title' }])
  const said = logs.filter(l => l.startsWith("self-remote-control's kept title for this session couldn't be read ("))
  expect(said).toHaveLength(1)
  expect(said[0]).toMatch(/another plugin's value is not served here[\s\S]*\), so the restart passes Remote Control no name: the process it places connects only if the setting for all sessions connects it, under a title Claude Code gives\.$/)
  // No name, so a wrapper of pane file version 3 keeps its tab, and nothing of Remote Control rides on the ticket.
  expect(kinds).toEqual(['pane'])
  expect(scripts).toEqual([launchScriptText(launchFor(claimOf(scripts[0]), { pane: { token: TOKEN } }))])
})

for (const [name, options] of [
  ['Remote Control off in the session and for all sessions', { pane: PANE_3, title: 'lane-x', rc: { state: 'not connected', forAll: false } }],
  ['a kept title that is no session name', { pane: PANE_3, title: 'Auth refactor', rc: { state: 'connected' } }],
  ['no kept title', { pane: PANE_3, title: null, rc: { state: 'connected' } }],
] as const) {
  test(`${name}: no Remote Control name anywhere, and a wrapper of pane file version 3 keeps its tab, as before`, async ($, on) => {
    const { scripts, kinds, logs, clock } = engine(on, options)
    await $.session.start(start)
    await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
    await $.turn.complete(answered)
    await clock.advance(1000)
    expect(kinds).toEqual(['pane'])
    expect(scripts).toEqual([launchScriptText(launchFor(claimOf(scripts[0]), { pane: { token: TOKEN } }))])
    expect(scripts[0]).not.toMatch(/RemoteControl|"rc"/)
    expect(logs.some(l => l.startsWith('the restart turns no Remote Control on under a name: '))).toBe(true)
  })
}

const SHELL_21 = JSON.stringify({ v: 2, pid: 21, started: SHELL_STARTED })
for (const [name, options, why] of [
  ['no CLAUDE_PANE_TOKEN (not started through the wrapper)', { token: '' }, undefined],
  ['a pane file naming another PowerShell than claude.exe\'s parent', { pane: SHELL_21 }, "the tab's claude wrapper (PowerShell 21) is not the parent of claude.exe 100; pwsh.exe 20 is"],
  ['a pane file whose process started at another time', { pane: JSON.stringify({ v: 2, pid: 20, started: '134062345698901240' }) }, "the tab's pane file names process 20, but that process started at another time (another process took its id)"],
  ['no pane file', { pane: null }, `this tab's pane file (${STATE}\\panes\\${TOKEN}.json) can't be read`],
  ['a pane file of another shape', { pane: '{"v":2}' }, "this tab's pane file is not { v: 5, pid, started }"],
  [
    'a version 1 pane file (an older wrapper, without the claim check and the last look), though its PowerShell is the parent',
    { pane: JSON.stringify({ v: 1, pid: 20, started: SHELL_STARTED }) },
    "this tab's claude wrapper is an older one (its pane file is version 1), which checks neither the claim nor whether the conversation is open: copy the current claude-wrapper.ps1 into place",
  ],
  ['a token that is no UUID', { token: 'not-a-token' }, 'CLAUDE_PANE_TOKEN is not a token the claude wrapper gives (a lowercase UUID)'],
  [
    "claude.exe's parent not a PowerShell",
    { probe: probeOf().replace('"name":"pwsh.exe","cls":"shell"}', '"name":"bash.exe","cls":"shell"}') },
    'the parent of claude.exe 100 is bash.exe 20, not PowerShell',
  ],
] as const) {
  test(`${name}: the window, as before${why === undefined ? ', saying nothing of a tab' : ', and the log and the row say why'}`, async ($, on) => {
    const { scripts, kinds, commands, logs, rows, clock } = engine(on, options)
    await $.session.start(start)
    await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
    await $.turn.complete(answered)
    await clock.advance(1000)
    expect(kinds).toEqual(['launcher'])
    expect(scripts).toEqual([launchScriptText(launchFor(claimOf(scripts[0]), 'auto'))])
    expect(commands).toEqual(['exit'])
    if (why === undefined) {
      expect(logs.some(l => l.includes('claude wrapper'))).toBe(false)
      expect(rows().some(r => r.includes('claude wrapper'))).toBe(false)
    } else {
      expect(logs).toContain(`this tab's claude wrapper isn't used: ${why}. A new window resumes the session.`)
      expect(rows().at(-1)).toContain(`It restarted in a new window, not in its tab through the claude wrapper: ${quoted(why)}.`)
    }
  })
}

test("a conversation whose start named another id than $.session.id() reads: refused at the call while the id may lag it; past that, the id stands, and the tab resumes it", async ($, on) => {
  const { kinds, clock } = engine(on)
  await $.session.start(start)
  await $.classic.SessionStart({ source: 'startup', session_id: OTHER })
  const refused = await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  expect(refused.deny).toMatch(new RegExp(`^Not queued: this session's id reads ${ID}, but its last SessionStart named ${OTHER} \\d+ seconds? ago: it is moving between conversations`))
  await clock.advance(16_000)
  expect((await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })).deny).toBeUndefined()
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['pane'])
})

test('the claim held by another switch or restart: no ticket, nothing exits, and the not-done line is sent', async ($, on) => {
  const { kinds, commands, toasts, prompts, held, clock } = engine(on, { paneScript: 'held' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['pane'])
  expect(commands).toEqual([])
  expect(toasts.some(t => t.startsWith("Restart didn't run: the ticket for this tab wasn't written (refused: self-restart: another switch, restart or launch holds the claim"))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-restart: not restarted \(nothing was left for this tab: the ticket for this tab wasn't written \(refused: /)
  expect(held.get('restarts')).toEqual({})
})

test("a ticket that isn't written after the claim was taken: the claim is given back at once, nothing exits, and no withdrawn ticket is left where none was written (N3)", async ($, on) => {
  const { kinds, scripts, commands, writes, clock } = engine(on, { paneScript: 'fails' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['pane', 'release'])
  expect(scripts[1]).toContain(`$lock.by -cne '${claimOf(scripts[0])}'`)
  expect(commands).toEqual([])
  // The next /exit typed in this tab would otherwise be told its ticket was withdrawn.
  await clock.advance(4000)
  expect(writes.filter(w => w.path === paneTicketPath(STATE, TOKEN))).toEqual([])
})

test('a ticket written by a run that then gave no clean answer: written over as withdrawn, being this launch\'s (N3)', async ($, on) => {
  const { kinds, writes, clock } = engine(on, { paneScript: 'wrote-fails' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual(['pane', 'release'])
  expect(writes.filter(w => w.path === paneTicketPath(STATE, TOKEN))).toEqual([{ path: paneTicketPath(STATE, TOKEN), text: '{"v":1,"cancelled":true}' }])
})

test("an 'auto' run that timed out after this pane's slot was verified: the slot's record written over as withdrawn, and the slot's claim released with this launch's (N4)", async ($, on) => {
  const slotted = probeOf().replace(
    '"slot":null',
    `"slot":${JSON.stringify({ pid: 20, created: SHELL_STARTED, id: SLOT, path: 'C:\\Users\\u\\AppData\\Local\\claude-self-tools\\claude-slot.ps1', sha256: SLOT_SCRIPT_SHA256, live: true })}`,
  )
  const { kinds, scripts, writes, commands, clock } = engine(on, { token: '', probe: slotted, launcher: 'slot-late' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual([])
  expect(kinds).toEqual(['launcher', 'release', 'release'])
  expect(scripts[1]).toContain(`$lock.by -cne '${claimOf(scripts[0])}'`)
  expect(scripts[2]).toContain(`$lock.by -cne 'slot:${SLOT}'`)
  expect(writes.filter(w => w.path === slotRecordPath(STATE, SLOT))).toEqual([{ path: slotRecordPath(STATE, SLOT), text: '{"v":1,"cancelled":true}' }])
  // Once more 3 s later: this launch's claim alone. The slot's claim and record aren't one launch's: a newer
  // launch through this slot, within those seconds, keeps its own. The record is not written again.
  await clock.advance(4000)
  expect(kinds).toEqual(['launcher', 'release', 'release', 'release'])
  expect(scripts[3]).toContain(`$lock.by -cne '${claimOf(scripts[0])}'`)
  expect(writes.filter(w => w.path === slotRecordPath(STATE, SLOT))).toHaveLength(1)
})

test('the full safe point holds first: a background job under the session, there by the time it is armed, writes no ticket and exits nothing', async ($, on) => {
  const { kinds, commands, prompts, world, writes, clock } = engine(on)
  await $.session.start(start)
  expect((await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })).deny).toBeUndefined()
  world.probe = probeOf([{ pid: 505, ppid: 100, created: '134062355678901240', name: 'bash.exe', cls: 'shell' }])
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual([])
  expect(commands).toEqual([])
  expect(prompts.at(-1)).toMatch(/^self-restart: not restarted \(.*the shell bash\.exe 505 runs under this session/)
  expect(writes.map(w => w.text).at(-1)).toBe('{"v":1,"done":true}')
})

test('the pre-check at the call: a session cron refuses it, and nothing is queued, written or run', async ($, on) => {
  const { kinds, writes, clock } = engine(on, { crons: [{ id: '7f3a9c21', humanSchedule: 'Every 5 minutes' }] })
  await $.session.start(start)
  expect((await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })).deny).toMatch(/^Not queued: cron 7f3a9c21/)
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(kinds).toEqual([])
  expect(writes).toEqual([])
})

for (const [where, options, toast, left] of [
  ['the tab', {}, "This tab resumes the session if it exits (/exit) within 2 minutes.", "The restart left this tab's claude wrapper a ticket: if this session exits within 2 minutes, the wrapper resumes it in this tab; after that the ticket is ignored."],
  ["this pane's slot", { token: '', launcher: 'slot' as const }, "This pane's slot resumes the session if it exits (/exit) within 2 minutes.", "The restart left this pane's slot a record: if this session exits within 2 minutes, the slot resumes it in this pane; after that the record is ignored."],
  ['a new window', { token: '' }, 'Its window keeps waiting for this session to exit, and resumes it there when it does: exit (/exit) to resume there, or close the window to give up.', "The restart's window opened, and keeps waiting for this process to exit, then resumes the session there; the person can close it to give up."],
] as const) {
  test(`a restart stopped right before its exit, ${where} already holding the claim: the record keeps the claim, and the session resumed there releases it`, async ($, on) => {
    const { scripts, kinds, commands, toasts, held, prompts, rows, clock } = engine(on, { ...options, agentDuring: true })
    await $.session.start(start)
    await $.tool.call({ tool: TOOL, reason: 'Switched accounts.', resume: 'Go on.' })
    await $.turn.complete(answered)
    await clock.advance(1000)
    expect(commands).toEqual([])
    expect(toasts).toContain(`Restart stopped before the exit: a subagent is still running (Lint), and its work would end with this process. ${toast}`)
    // The claim the ticket, the slot's record or the window holds.
    const claim = where === "this pane's slot" ? `slot:${SLOT}` : claimOf(scripts[0])
    // Kept, with the claim and marked stood down, but not the first prompt: the session went on.
    expect((held.get('restarts') as Record<string, unknown>)[ID]).toEqual({ at: 1_000_500, reason: 'Switched accounts.', claim, stood: true })
    // The not-done line, with what the place left waits for.
    const stopped = `self-restart: not restarted (a subagent is still running (Lint), and its work would end with this process). You may continue. ${left}`
    expect(prompts).toEqual([stopped])

    // L2: the person exits within 2 minutes, and the tab, the slot or the window resumes the session: its copy of the
    // plugin releases that claim, once, and leaves the confirmation as a note, never a turn of its own (nothing waits
    // for it: the session had its not-done line), and never the old resume.
    await $.classic.SessionStart({ source: 'resume', session_id: ID })
    await clock.advance(1000)
    expect(kinds.at(-1)).toBe('release')
    expect(scripts.at(-1)).toContain(`$lock.by -cne '${claim}'`)
    expect(prompts).toEqual([stopped])
    expect(rows()).toContain('self-restart: restarted. You may continue. The restart had stood down before its exit; the session exited later, and resumed here.')
    expect(rows().some(r => r.includes('Go on.'))).toBe(false)
    expect(held.get('restarts')).toEqual({})
  })
}

test('the pending marker: written at the call and the arm, done right before the exit', async ($, on) => {
  const { commands, writes, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual(['exit'])
  expect(writes.map(w => w.path)).toEqual([MARKER, MARKER, MARKER])
  expect(writes.map(w => w.text)).toEqual(['{"v":1,"kind":"restart","at":1000000}', '{"v":1,"kind":"restart","at":1000000}', '{"v":1,"done":true}'])
})

test('an exit that is refused: this tab resumes the session if it exits within 2 minutes, and the not-done line says so', async ($, on) => {
  const { commands, toasts, prompts, clock } = engine(on, { exit: 'refused' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual(['exit'])
  expect(toasts.some(t => /^Exit didn't run: .+\. This tab resumes the session if it exits \(\/exit\) within 2 minutes\.$/.test(t))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-restart: not restarted \(the exit didn't run: .+\)\. You may continue\. The restart left this tab's claude wrapper a ticket: if this process exits within 2 minutes, the wrapper resumes the session in this tab; after that this session goes on as it is\.$/)
})

test("the tool's description says it restarts in the same tab through the claude wrapper", async ($, on) => {
  const { described } = engine(on)
  await $.session.start(start)
  expect(described[0]).toContain('when Claude Code was started through the claude wrapper')
  expect(described[0]).toContain('it restarts in this same terminal tab')
})
