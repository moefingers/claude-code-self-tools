import { describe, expect, type Engine, mock, test } from 'claude-code/testing'
import type { AgentInfo, AgentStatus, On } from 'claude-code'
import { GO_IDLE, idleWords } from '../hooks/at-idle'
import { CLOUD_START_SCRIPT } from '../hooks/cloud-start'
import { encodeCommand, launchScriptText, SESSION_MARKERS } from '../hooks/launcher'
import { ACCOUNT_CHECK, ACCOUNT_COPY_RESOLVE, checkPaneTicket, cmdWindowParts, commandLineArguments, LAUNCH_ENV_CLEAR, LAUNCH_ENV_DROP, LAUNCH_ENV_SET, LAUNCH_SCRIPT_SHA256, type LaunchInput, MODEL_NAME, modelAsked, modelOfCommandLine, modelOfRead, modelReadScript, paneModel, paneTicket, SLOT_SCRIPT_SHA256, STDIN_BOOTSTRAP, wtTabParts } from '../hooks/machine'

const TOOL = 'mcp__self-restart__restart_after_turn'
/** The confirmation the session waits for after the call, word for word. */
const CONFIRMED = 'self-restart: restarted. You may continue.'
/** The not-done line a new turn's cancel sends. */
const CANCELLED = 'self-restart: not restarted (a new turn started before this session exited). You may continue. Queue it again at the next finished break.'
/** A transcript under the repo's project folder, in any config folder: where `claude --resume` finds the session. */
const TRANSCRIPT = /\\projects\\C--work-repo\\[0-9a-f-]{36}\.jsonl$/
const HOUR = 60 * 60 * 1000
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const WINDOWS = { OS: 'Windows_NT', SystemRoot: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', USERPROFILE: 'C:\\Users\\u' }

/** A path as these fakes compare it. */
const slashed = (path: string): string => path.replace(/\\/g, '/').toLowerCase()

/** The claim a launch script names (`$by`): a fresh launch's each time. */
const claimOf = (script: string): string => /^\$by = '(launch:[0-9a-f-]{36})'$/m.exec(script)?.[1] ?? 'none'

/**
 * self-restart's launch, as the shared launcher builds it for this session: its own id, the folder it
 * started in, its config folder, this pane's slot or a window ('auto'), after its own claude.exe 100.
 */
const restartInput = (claim: string): LaunchInput => ({
  powershell: POWERSHELL,
  kind: 'resume',
  id: ID,
  folder: 'C:\\work\\repo',
  claim,
  configDirs: ['C:\\Users\\u\\.claude'],
  stateDir: 'C:\\Users\\u\\AppData\\Local\\claude-self-tools',
  where: 'auto',
  waitForExit: { pid: 100, created: '134062345688901240' },
  now: 1_000_500,
  tool: 'self-restart',
  deadline: 1_000_500 + 20_000,
})

/** The launch script for one claim, as self-restart builds it. */
const RESTART = launchScriptText(restartInput('launch:00000000-0000-4000-a000-000000000004'))

type Run = { argv: readonly string[]; init?: Record<string, unknown> }

type Options = {
  /** The process's environment. */
  env?: Record<string, string>
  /** What `$.session.id()` reads. */
  id?: string
  /** What the launcher does: open the window, fail, or not start at all. */
  launcher?: 'opens' | 'fails' | 'throws'
  /** What /exit does: end the process (the call never comes back), come back with the session open, or be refused. */
  exit?: 'exits' | 'stays' | 'refused'
  /** The session's agents and their status. */
  agents?: { description: string; status: AgentStatus }[]
  /** What the plugin's store holds at the start. */
  store?: Record<string, unknown>
  /** How long the launcher takes to open the window, in milliseconds. */
  launchMs?: number
  /** How long reading this session's own command line (the model read) takes, in milliseconds. */
  readMs?: number
  /** This session's own claude.exe command line, as the model read finds it; absent: none. */
  commandLine?: string
  /** The marker in the git folder of another linked worktree, C:/work/side; absent: git finds no repository. */
  pausedElsewhere?: string
  /** How many such worktrees: C:/work/side, side2, side3 and on. */
  sides?: number
  /** What `$.session.info()` says of this load: `first`, no input yet in the process; `later`, some. Absent: it can't be read. */
  process?: 'first' | 'later'
  /** Plugin session state the load finds, by `<plugin>/<key>`: what an earlier load left. Absent: the kit's own. */
  state?: Record<string, unknown>
  /** A folder that is gone, and one that can't be read. */
  gone?: string
  unreadable?: string
  /** What `$.session.root()` reads, and `$.session.cwd()`. */
  root?: string
  cwd?: string
}

/** Base64 back to text, as PowerShell reads an -EncodedCommand: UTF-16LE. */
function decode(encoded: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const bytes: number[] = []
  const clean = encoded.replace(/=+$/, '')
  for (let i = 0; i < clean.length; i += 4) {
    const n = [0, 1, 2, 3].reduce((acc, k) => (acc << 6) | Math.max(0, alphabet.indexOf(clean.charAt(i + k) || 'A')), 0)
    bytes.push((n >> 16) & 255, (n >> 8) & 255, n & 255)
  }
  const used = Math.floor((clean.length * 6) / 8)
  let out = ''
  for (let i = 0; i + 1 < used; i += 2) out += String.fromCharCode((bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8))
  return out
}

/** The probe's answer for a session with nothing running under it: claude.exe 100 in a pane, the probe under it. */
const AT_REST = `${JSON.stringify({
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

/** The engine beneath the plugin: its environment, session id, store and agents; and what it was asked to run. */
function engine(on: On, { env = WINDOWS, id = ID, launcher = 'opens', exit = 'exits', agents = [], store = {}, launchMs = 0, readMs = 0, commandLine, pausedElsewhere, sides = 1, root, cwd = 'C:\\work\\repo', process: load, state: held0, gone, unreadable }: Options = {}) {
  const linked = ['side', ...Array.from({ length: sides - 1 }, (_, i) => `side${i + 2}`)]
  const runs: Run[] = []
  /** The scripts that read this session's own command line. */
  const reads: string[] = []
  const commands: string[] = []
  const prompts: string[] = []
  const toasts: string[] = []
  const described: string[] = []
  const logs: string[] = []
  const world = { id, agents }
  const held = new Map<string, unknown>(Object.entries(store))
  const clock = mock.clock(on, { now: 1_000_000 })
  const session = mock.session(on)
  mock.env(on, env)
  on('store.get', (_, e) => ({ value: held.get(e.key) }))
  on('store.set', (_, e) => {
    held.set(e.key, JSON.parse(JSON.stringify(e.value)))
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    held.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...held.keys()] }))
  // The pending marker's writes: taken, and not looked at here (self-restart-v2.test.ts reads them).
  on('fs.write', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: world.id }))
  on('tool.list', () => ({ value: [] }))
  // This conversation's transcript, under the repo's project folder: the start folder holds it.
  on('fs.exists', (_, e) => ({ value: TRANSCRIPT.test(e.path) || (pausedElsewhere !== undefined && slashed(e.path).endsWith('/.git/worktrees')) }))
  if (pausedElsewhere !== undefined) {
    on('fs.stat', (_, e) => {
      if (gone !== undefined && slashed(e.path) === slashed(gone)) return { deny: `$.fs.stat failed: ENOENT` }
      if (unreadable !== undefined && slashed(e.path) === slashed(unreadable)) return { deny: `$.fs.stat failed: EACCES` }
      return { value: { kind: 'dir' as const, size: 0, mtimeMs: 1, isLink: false } }
    })
    const entry = (name: string, kind: 'dir' | 'file') => ({ name, kind, size: 0, mtimeMs: 0, isLink: false })
    on('fs.list', (_, e) => ({ value: slashed(e.path).endsWith('/.git/worktrees') ? linked.map(name => entry(name, 'dir')) : /\/worktrees\/side\d*$/.test(slashed(e.path)) ? [entry(pausedElsewhere, 'file')] : [] }))
    on('fs.read', (_, e) => {
      const name = /\/worktrees\/(side\d*)\/gitdir$/.exec(slashed(e.path))?.[1]
      return name === undefined ? { deny: `ENOENT: ${e.path}` } : { value: `C:/work/${name}/.git\n` }
    })
  }
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.cwd', () => ({ value: cwd }))
  if (root !== undefined) on('session.root', () => ({ value: root }))
  if (load !== undefined) on('session.info', () => ({ value: { transcriptPath: '', ...(load === 'first' ? {} : { promptId: '5d0c4f7e-1a2b-4c3d-9e8f-001122334455' }) } }))
  const state = new Map<string, unknown>(Object.entries(held0 ?? {}))
  if (held0 !== undefined) {
    on('state.get', (_, e) => ({ value: { value: state.get(`${e.plugin}/${e.key}`), version: 1 } }))
    on('state.set', (_, e) => (state.set(`${e.plugin}/${e.key}`, e.value ?? null), { value: { isSet: true, version: 2 } }))
  }
  on('tool.register', (_, e) => (described.push(String(e.description)), { value: { tool: TOOL } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(String(e.text))
    return { value: undefined }
  })
  on('agent.list', () => ({
    value: world.agents.map(listed),
  }))
  // The pre-check's crons: CronList allowed, listing none (`as never`: its record's type is the engine's own).
  on('tool.check', { tool: 'CronList' }, () => ({ decision: 'allow' as const }))
  on('tool.call', { tool: 'CronList' }, (_, e) => ('input' in e ? { isError: true, result: 'InputValidationError', text: 'InputValidationError' } : { result: { jobs: [] }, text: 'No scheduled jobs.' }) as never)
  on('classic.SessionStart', () => ({}))
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)
    return { text: e.text }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('process.run', async (_, e) => {
    // The safe point's reads before the launch, answered as a machine at rest and kept out of `runs`,
    // which are the launcher's: git finds no repository, and the probe finds nothing under the session.
    if (e.argv[0] === 'git' && pausedElsewhere !== undefined) {
      const at = slashed(String(e.argv[e.argv.indexOf('-C') + 1]))
      // git fails in a folder that is gone too: a gone folder that were still asked would block.
      if ([unreadable, gone].some(f => f !== undefined && at === slashed(f))) return { value: { exitCode: 128, stdout: '', stderr: 'fatal: cannot change to the folder', isStdoutTruncated: false, isStderrTruncated: false } }
      if (at === 'c:/elsewhere') return { value: { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }
      const side = /^c:\/work\/(side\d*)$/.exec(at)?.[1]
      const said = e.argv.includes('--git-common-dir') ? 'C:/work/repo/.git' : e.argv.includes('--git-dir') ? `C:/work/repo/.git${side === undefined ? '' : `/worktrees/${side}`}` : side === undefined ? 'C:/work/repo' : `C:/work/${side}`
      return { value: { exitCode: 0, stdout: `${said}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (e.argv[0] === 'git') return { value: { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository (or any of the parent directories): .git', isStdoutTruncated: false, isStderrTruncated: false } }
    if (String(e.init?.stdin ?? '').includes('$ids = @(')) return { value: { exitCode: 0, stdout: AT_REST, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    // This session's own command line, read for the model it was started with (modelReadScript): answered apart, kept out of `runs`.
    if (String(e.init?.stdin ?? '').includes('-Property ProcessId, CreationDate, CommandLine')) {
      reads.push(String(e.init?.stdin ?? ''))
      if (readMs > 0) await clock.sleep(readMs)
      const hex = commandLine === undefined ? undefined : [...new TextEncoder().encode(commandLine)].map(b => b.toString(16).padStart(2, '0')).join('')
      return { value: { exitCode: 0, stdout: hex === undefined ? 'none\r\n' : `commandline ${hex}\r\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    // #126: the `claude --cloud` start check (cloud-start.ts), answered apart and kept out of `runs`: an ordinary session.
    if (e.init?.stdin === CLOUD_START_SCRIPT) return { value: { exitCode: 0, stdout: 'session\r\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    runs.push({ argv: [...e.argv], init: e.init === undefined ? undefined : { ...e.init } })
    if (launchMs > 0) await clock.sleep(launchMs)
    if (launcher === 'throws') return { deny: 'spawn EPERM' }
    if (launcher === 'fails') return { value: { exitCode: 3, stdout: 'self-restart: no claude.exe above this launcher\r\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    // The launch took the claim its script names, and opened a window.
    const by = claimOf(String(e.init?.stdin ?? ''))
    return { value: { exitCode: 0, stdout: `claim ${by}\r\nlaunched window - 17716\r\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('command.run', async (_, e, next) => {
    commands.push(e.command)
    if (exit === 'refused') return next(e)
    if (exit === 'exits') await clock.sleep(HOUR)
    return {}
  })
  return { runs, reads, commands, prompts, toasts, logs, described, clock, session, world, held, state }
}

const start = { cwd: 'C:\\work\\repo', surface: 'terminal', isInteractive: true } as const
const answered = { answer: 'done', durationMs: 1, turnId: 't1', isAborted: false, reason: 'answer' } as const

/** Text the tool's input carries that must never reach the launch. */
const HOSTILE = "C:\\evil\\claude.exe'; Remove-Item -Recurse C:\\ #"

/** #130: Claude Code's .claude.json for WINDOWS' home folder, where the shared account code reads the login. */
const CLAIM = 'C:\\Users\\u\\.claude.json'
const OLD_ACCOUNT = '11111111-aaaa-4bbb-8ccc-000000000001'
const NEW_ACCOUNT = '22222222-aaaa-4bbb-8ccc-000000000002'
const loginOf = (accountUuid: string): string => JSON.stringify({ numStartups: 3, oauthAccount: { accountUuid, emailAddress: 'someone@example.com', organizationUuid: 'org' } })

describe('#130: the restart after a login change says its launch skips Claude Code\'s account prompt for the resumed session; nothing when the accounts match or it can\'t tell', () => {
  const NOTE = " Note: this conversation belongs to another account than the one Claude Code is logged in as now. Its launch skips Claude Code's account prompt (\"This session belongs to another account\") for the resumed claude and what it starts (CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1) only when both accounts are in your skipAccountPrompt setting, so it then resumes unattended; otherwise the prompt shows and the resume waits at it. Its next turn goes to the account logged in now."
  const rows: [string, { kind: string; accountId?: string } | 'denied', string | undefined, boolean][] = [
    ['this session on another account than the login .claude.json records', { kind: 'claude.ai', accountId: OLD_ACCOUNT }, loginOf(NEW_ACCOUNT), true],
    ['the same account', { kind: 'claude.ai', accountId: NEW_ACCOUNT }, loginOf(NEW_ACCOUNT), false],
    ["the session's sign-in not told (a deny)", 'denied', loginOf(NEW_ACCOUNT), false],
    ['no .claude.json', { kind: 'claude.ai', accountId: OLD_ACCOUNT }, undefined, false],
    ['a .claude.json that is not JSON just now', { kind: 'claude.ai', accountId: OLD_ACCOUNT }, '{"oauthAccount": {', false],
    ['a .claude.json with no login', { kind: 'claude.ai', accountId: OLD_ACCOUNT }, JSON.stringify({ numStartups: 3 }), false],
    ['a session on an API key', { kind: 'api-key' }, loginOf(NEW_ACCOUNT), false],
    ['a session whose sign-in names no account id', { kind: 'oauth-token' }, loginOf(NEW_ACCOUNT), false],
  ]
  for (const [name, identity, claim, said] of rows) {
    test(name, async ($, on) => {
      engine(on)
      on('session.identity', () => (identity === 'denied' ? { deny: 'privacy: a plugin in the user tier is not told who the session is' } : { value: { kind: identity.kind, isVerified: false, ...(identity.accountId === undefined ? {} : { accountId: identity.accountId }) } }))
      on('fs.stat', (_, e) => (e.path === CLAIM && claim !== undefined ? { value: { kind: 'file' as const, size: claim.length, mtimeMs: 1, isLink: false } } : { deny: `ENOENT: ${e.path}` }))
      on('fs.read', (_, e) => (e.path === CLAIM && claim !== undefined ? { value: claim } : { deny: `ENOENT: ${e.path}` }))
      await $.session.start(start)
      const queued = await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
      expect(queued.deny).toBeUndefined()
      expect([name, queued.result]).toEqual([name, `Queued: restart after this turn. Go idle until «${CONFIRMED}».${said ? NOTE : ''}`])
      // No account, email or id is ever said.
      expect([name, /@|[0-9a-f]{8}-aaaa/.test(String(queued.result))]).toEqual([name, false])
    })
  }
})

test('the window opens only once the turn has ended, by the fixed path with nothing of the input, then the session exits', async ($, on) => {
  const { runs, commands, session, logs, held, prompts, clock } = engine(on)
  await $.session.start(start)

  const queued = await $.tool.call({
    tool: TOOL,
    reason: ` Switched accounts. ${HOSTILE} `,
    resume: ` Re-run the deploy check. ${HOSTILE} `,
    // Not in the schema, and never read: a path the input names is never launched.
    claude: 'C:\\evil\\claude.exe',
    powershell: 'C:\\evil\\powershell.exe',
    cwd: 'C:\\evil',
  })
  expect(queued.deny).toBeUndefined()
  // One line: what is queued, and the exact confirmation to wait for; nothing of the input echoed back.
  expect(queued.result).toBe(`Queued: restart after this turn. Go idle until «${CONFIRMED}».`)
  // Nothing runs while the turn does, however long it goes on: not at the call, not at the turn's
  // end, only after it.
  await clock.advance(60_000)
  expect(runs).toEqual([])
  expect(commands).toEqual([])
  await $.turn.complete(answered)
  expect(runs).toEqual([])
  expect(commands).toEqual([])
  await clock.advance(1000)

  expect(runs).toHaveLength(1)
  const [run] = runs
  expect(run?.argv[0]).toBe(POWERSHELL)
  expect(run?.argv.slice(1, 4)).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand'])
  expect(run?.argv).toHaveLength(5)
  // The folder the session started in, never one the input names.
  expect(run?.init?.cwd).toBe('C:\\work\\repo')
  // On standard input, under the fixed bootstrap: the command line is the same whatever the script.
  expect(decode(String(run?.argv[4]))).toBe(STDIN_BOOTSTRAP)
  const script = String(run?.init?.stdin)
  // The shared launcher's script for this session: its id, its folder, its own claude.exe, a fresh claim.
  expect(claimOf(script)).not.toBe('none')
  // The run comes half a second after the turn's end, a minute in: its deadline LAUNCH_DEADLINE_MS after that.
  expect(script).toBe(launchScriptText({ ...restartInput(claimOf(script)), now: 1_060_500, deadline: 1_060_500 + 20_000 }))
  expect(script).toContain(`$id = '${ID}'`)
  for (const part of ['evil', 'Remove-Item', 'Switched accounts', 'deploy check']) expect(JSON.stringify(run)).not.toContain(part)
  for (const part of ['evil', 'Remove-Item']) expect(script).not.toContain(part)

  expect(commands).toEqual(['exit'])
  expect(JSON.stringify(session.appended())).toContain('restarted at its own request (restart_after_turn). Reason: Switched accounts.')
  expect(logs.some(l => l.includes('Switched accounts.'))).toBe(true)
  // The first prompt waits in the store, under the session's id, for the process that resumes it: nothing is sent here.
  const kept = (held.get('restarts') as Record<string, { resume?: string; reason: string }>)[ID]
  expect(kept?.resume).toBe(`Re-run the deploy check. ${HOSTILE}`)
  expect(prompts).toEqual([])
})

test('the window opens in the folder the session started in, though the session has moved since', async ($, on) => {
  const { runs, clock } = engine(on)
  await $.session.start(start)
  // A worktree or /cd moves the session, and a plugin reload starts it again from there.
  await $.session.start({ ...start, cwd: 'C:\\work\\repo\\.claude\\worktrees\\feature' })

  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(runs).toHaveLength(1)
  expect(runs[0]?.init?.cwd).toBe('C:\\work\\repo')
})

/** Where the session started is known from this process's own startup, not only from the plugin's start. */
async function started($: Engine, cwd: string = start.cwd): Promise<void> {
  await $.session.start({ ...start, cwd })
  await $.classic.SessionStart({ source: 'startup', session_id: ID })
}
const LEFT = 'Left paused, in a worktree this session neither started in nor works in: a merge in C:/work/side. If this session paused it, finish it there.'

async function restarted($: Engine, clock: { advance: (ms: number) => Promise<void> }): Promise<void> {
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
}

test("a merge paused in another linked worktree doesn't hold the restart, and the line naming it is logged and kept for the restarted session", async ($, on) => {
  const { runs, logs, held, clock } = engine(on, { pausedElsewhere: 'MERGE_HEAD' })
  await started($)
  await restarted($, clock)
  expect(runs).toHaveLength(1)
  expect(logs).toContain(LEFT)
  expect((held.get('restarts') as Record<string, { paused?: string }>)[ID]?.paused).toBe(LEFT)
})

test('an index.lock in another linked worktree holds the restart', async ($, on) => {
  const { runs, clock } = engine(on, { pausedElsewhere: 'index.lock' })
  await started($)
  await restarted($, clock)
  expect(runs).toEqual([])
})

test("the folder the session started in is its own though the transcript is another's: its paused merge holds", async ($, on) => {
  const { runs, clock } = engine(on, { pausedElsewhere: 'MERGE_HEAD', root: 'C:\\work\\repo', cwd: 'C:\\elsewhere' })
  await started($, 'C:\\work\\side')
  await restarted($, clock)
  expect(runs).toEqual([])
})

/** What a restart that was refused says, wherever it says it. */
const said = (...heard: readonly (readonly unknown[])[]): string => heard.flat().map(String).join('\n')
const SIDE = /MERGE_HEAD in C:\/work\/repo\/\.git\/worktrees\/side/

// A process with no SessionStart of a startup: its first start is what confirms the folder it started in.
const LOADS: [string, (($: Engine) => Promise<unknown>) | undefined, Record<string, unknown>][] = [
  ['resumed', $ => $.classic.SessionStart({ source: 'resume', session_id: ID }), {}],
  ['restarted', $ => $.classic.SessionStart({ source: 'resume', session_id: ID }), { restarts: { [ID]: { at: 999_000, reason: 'Switched accounts.' } } }],
  ['with no classic hook', undefined, {}],
]
for (const [name, classic, store] of LOADS) {
  test(`a ${name} process leaves another lane's paused merge be`, async ($, on) => {
    const { runs, clock } = engine(on, { pausedElsewhere: 'MERGE_HEAD', process: 'first', store })
    await $.session.start(start)
    await classic?.($)
    await restarted($, clock)
    expect(runs).toHaveLength(1)
  })

  test(`a ${name} process holds on its own start folder's paused merge`, async ($, on) => {
    const { runs, toasts, prompts, logs, clock } = engine(on, { pausedElsewhere: 'MERGE_HEAD', process: 'first', store, root: 'C:\\work\\repo', cwd: 'C:\\elsewhere' })
    await $.session.start({ ...start, cwd: 'C:\\work\\side' })
    await classic?.($)
    await restarted($, clock)
    expect(runs).toEqual([])
    expect(said(toasts, prompts, logs)).toMatch(SIDE)
  })
}

test('a reload, after input, leaves the start folder unconfirmed: nothing paused is left be', async ($, on) => {
  const { runs, state, clock } = engine(on, { pausedElsewhere: 'MERGE_HEAD', process: 'later', state: {} })
  await $.session.start(start)
  await restarted($, clock)
  expect(runs).toEqual([])
  expect(state.get('self-restart/startConfirmed')).toBeUndefined()
})

test('a second reload after a wipe finds the folder without its word, and stays unconfirmed', async ($, on) => {
  const { runs, clock } = engine(on, { pausedElsewhere: 'MERGE_HEAD', process: 'first', state: { 'self-restart/folder': 'C:\\work\\repo' } })
  await $.session.start(start)
  await restarted($, clock)
  expect(runs).toEqual([])
})

test('a reload of a confirmed start reads it from the session state', async ($, on) => {
  const { runs, clock } = engine(on, { pausedElsewhere: 'MERGE_HEAD', process: 'later', state: { 'self-restart/folder': 'C:\\work\\repo', 'self-restart/startConfirmed': true } })
  await $.session.start(start)
  await restarted($, clock)
  expect(runs).toHaveLength(1)
})

test("a start folder that is gone doesn't block the restart, and nothing paused is its own to leave", async ($, on) => {
  const removed = { process: 'first' as const, root: 'C:\\work\\repo', gone: 'C:\\work\\removed' }
  const { runs, toasts, prompts, logs, clock } = engine(on, { pausedElsewhere: 'MERGE_HEAD', ...removed })
  await $.session.start({ ...start, cwd: removed.gone })
  await restarted($, clock)
  // Unconfirmed, so the paused merge holds; the folder that is gone is not asked, so it is no blocker of its own.
  expect(runs).toEqual([])
  expect(said(toasts, prompts, logs)).toMatch(SIDE)
  expect(said(toasts, prompts, logs)).not.toContain("git's state can't be read")
})

test('a removed start folder alone never blocks the restart', async ($, on) => {
  const { runs, clock } = engine(on, { pausedElsewhere: 'HEAD', process: 'first', root: 'C:\\work\\repo', gone: 'C:\\work\\removed' })
  await $.session.start({ ...start, cwd: 'C:\\work\\removed' })
  await restarted($, clock)
  expect(runs).toHaveLength(1)
})

test("a start folder that can't be read holds the restart", async ($, on) => {
  const { runs, toasts, prompts, logs, clock } = engine(on, { pausedElsewhere: 'MERGE_HEAD', process: 'first', root: 'C:\\work\\repo', unreadable: 'C:\\work\\locked' })
  await $.session.start({ ...start, cwd: 'C:\\work\\locked' })
  await restarted($, clock)
  expect(runs).toEqual([])
  expect(said(toasts, prompts, logs)).toContain("git's state can't be read")
})

test('a list too long for the line is cut with a count, and the log has it whole', async ($, on) => {
  const { runs, logs, held, clock } = engine(on, { pausedElsewhere: 'MERGE_HEAD', sides: 25 })
  await started($)
  await restarted($, clock)
  // 25 worktrees are many awaits: step on until the launch ran, within a bound.
  for (let i = 0; i < 20 && runs.length === 0; i++) await clock.advance(100)
  expect(runs).toHaveLength(1)
  const left = (held.get('restarts') as Record<string, { paused?: string }>)[ID]?.paused ?? ''
  expect(left.length).toBeLessThanOrEqual(600)
  expect(left).toMatch(/; and \d+ more\. If this session paused it, finish it there\.$/)
  expect(logs.some(line => line.includes('a merge in C:/work/side25. If this session'))).toBe(true)
})

test('a restart that stood down keeps what it left paused in its record', async ($, on) => {
  const { runs, held, clock } = engine(on, { pausedElsewhere: 'MERGE_HEAD', launchMs: 2000 })
  await started($)
  await restarted($, clock)
  expect(runs).toHaveLength(1)
  await $.turn.start({ text: 'one more thing', turnId: 't2' })
  await clock.advance(60_000)
  expect((held.get('restarts') as Record<string, { stood?: true; paused?: string }>)[ID]).toMatchObject({ stood: true, paused: LEFT })
})

test('a second restart within 2 minutes of the first is refused: no restart loop', async ($, on) => {
  const { runs, held, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(runs).toHaveLength(1)
  expect((held.get('recentRestarts') as Record<string, number>)[ID]).toBe(1_000_000 + 500)

  // The resumed session, a minute later, asks again: refused at the call.
  await clock.advance(60_000)
  const refused = await $.tool.call({ tool: TOOL, reason: 'Still broken.' })
  expect(refused.deny).toMatch(/restarted 6\d seconds ago.+within 2 minutes is refused/)

  // Past 2 minutes it may restart again.
  await clock.advance(60_000)
  expect((await $.tool.call({ tool: TOOL, reason: 'Still broken.' })).deny).toBeUndefined()
})

test('a restart that comes due within 2 minutes of the last opens no window, and sends its not-done line', async ($, on) => {
  const { runs, commands, toasts, prompts, held, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  // Another copy of the session restarted it meanwhile.
  held.set('recentRestarts', { [ID]: 1_000_000 })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(runs).toEqual([])
  expect(commands).toEqual([])
  expect(toasts.some(t => /within 2 minutes is refused/.test(t))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-restart: not restarted \(this session restarted \d+ seconds? ago, and a second restart within 2 minutes is refused, so that restarts can't loop unattended\)\. You may continue\. If a restart is still the fix, tell the person, who can restart by hand\.$/)
})

test('a call without a reason is refused, and nothing is queued', async ($, on) => {
  const { runs, commands, clock } = engine(on)
  await $.session.start(start)

  for (const input of [{}, { reason: '' }, { reason: '  ' }, { reason: 3 }, { resume: 'only a resume' }]) {
    const refused = await $.tool.call({ tool: TOOL, ...input })
    expect(refused.deny).toMatch(/reason/)
  }
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(runs).toEqual([])
  expect(commands).toEqual([])
})

describe('nothing is queued, launches or exits when what the launch needs is not what it must be: the call says why', () => {
  for (const [name, options, said] of [
    ['a session id that is not a UUID', { id: 'session-1' }, /^Not queued: this session's id \("session-1"\) is not one claude --resume takes\.$/],
    ['a session id with more spliced on', { id: `${ID}'; calc; '` }, /^Not queued: .+is not one claude --resume takes\.$/],
    ['an uppercase session id', { id: ID.toUpperCase() }, /^Not queued: .+is not one claude --resume takes\.$/],
    ['anything but Windows', { env: { SystemRoot: 'C:\\Windows' } }, /^Not queued: a restart opens its new window only on Windows so far\.$/],
    ['a Windows folder that is not a drive and one plain folder', { env: { OS: 'Windows_NT', SystemRoot: 'C:\\Windows\\..\\Users\\x' } }, /^Not queued: the Windows folder \(SystemRoot\)/],
    ['a Windows folder on a share', { env: { OS: 'Windows_NT', SystemRoot: '\\\\server\\share' } }, /^Not queued: the Windows folder \(SystemRoot\)/],
    ['no Windows folder at all', { env: { OS: 'Windows_NT' } }, /^Not queued: the Windows folder \(SystemRoot\)/],
    ['no config folder to find the transcript in', { env: { OS: 'Windows_NT', SystemRoot: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' } }, /^Not queued: this session's config folder \(CLAUDE_CONFIG_DIR, or %USERPROFILE%\\\.claude\) reads ""/],
  ] as const) {
    test(name, async ($, on) => {
      const { runs, commands, toasts, session, prompts, held, clock } = engine(on, options)
      await $.session.start(start)

      // Refused at the call, never "Queued" and refused after the turn.
      const refused = await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
      expect(refused.deny).toMatch(said)
      expect(refused.result).toBeUndefined()
      await $.turn.complete(answered)
      await clock.advance(1000)
      expect(runs).toEqual([])
      expect(commands).toEqual([])
      expect(toasts).toEqual([])
      // Nothing was queued, so there is nothing to confirm: the refusal itself is the answer.
      expect(session.appended()).toEqual([])
      expect(prompts).toEqual([])
      expect(held.get('restarts')).toBeUndefined()
    })
  }
})

test('the launch refuses anything but a session id, and a folder with a quote or a semicolon', () => {
  for (const id of ['', 'session-1', `${ID} `, `${ID}'`, ID.toUpperCase(), `${ID}\n`]) expect(() => launchScriptText({ ...restartInput('launch:00000000-0000-4000-a000-000000000004'), id })).toThrow()
  for (const folder of ["C:\\o'brien", 'C:\\a;b', 'C:\\a"b', 'relative']) expect(() => launchScriptText({ ...restartInput('launch:00000000-0000-4000-a000-000000000004'), folder })).toThrow()
  // claude-launch.ps1 runs claude: the window passes it the id and the folder, by name.
  expect(RESTART).toContain('& $launchPath -Resume $id -Dir $folder')
})

test('the launch script: quiet progress, parents older than their children, values as literals, a pause when the resume fails', () => {
  const script = RESTART
  // Windows PowerShell 5.1's module progress, as CLIXML, would fill the one-line failure.
  expect(script).toContain("$ProgressPreference = 'SilentlyContinue'")
  // Every step up the walk, both of them, takes a parent only while it is older than the child.
  expect(script).toContain('-Property ProcessId, ParentProcessId, Name, CreationDate')
  expect(script).toContain('if ($null -ne $up -and $up.CreationDate -le $child.CreationDate) { return $up }')
  expect(script.split('= Get-Parent $').length - 1).toBe(2)
  expect(script).not.toContain('$table[[int]$at.ParentProcessId]')
  // The id, the folder and the claim go in as single-quoted literals, checked before: nothing is escaped at run time.
  expect(script).toContain(`$folder = 'C:\\work\\repo'`)
  // But the carried blocks a cmd window rests on, the account prompt's look (ACCOUNT_CHECK) and a resume's account copy
  // (ACCOUNT_COPY_RESOLVE), each taking the folder's project name: no value escaped.
  const carried = [...ACCOUNT_CHECK, ...ACCOUNT_COPY_RESOLVE].map(check => check.trim())
  expect(script.split('\r\n').filter(line => !carried.includes(line.trim())).join('\r\n')).not.toContain('-replace')
  // An error, or an end within 10 seconds: the window says how to resume by hand, and waits.
  expect(script).toContain('$code = $LASTEXITCODE')
  expect(script).toContain('if ($code -ne 0 -or ((Get-Date) - $started).TotalSeconds -lt 10) {')
  // Inside the window's own literal, each quote doubled.
  expect(script).toContain(`"Once it is safe, resume it yourself: " + "& ''" + $handPath + "'' -Resume " + $id + " -Dir ''" + $folder + "''"`)
  // Four pauses: a refusal, a run of claude-launch.ps1 that stops on an error (caught), a ticket the window's
  // claude wrapper didn't use (recorded), and an end within seconds.
  expect(script.split('Read-Host "Press Enter to close this window"').length - 1).toBe(4)
  // A clean end: the window stays as an idle slot, the slot runner run as a child from its pinned place and hash; the
  // window's own PowerShell never sits at a prompt (-NoExit is the slot runner's alone).
  expect(script).toContain("} else {\r\n  $slotScript = ")
  expect(script).toContain(`if ((Get-Sha256 $slotScript) -ceq ''${SLOT_SCRIPT_SHA256}'') {`)
  expect(script).toContain('& $ownShell -NoExit -NoProfile -ExecutionPolicy RemoteSigned -File $slotScript -Idle')
  expect(script.split('-NoExit').length - 1).toBe(1)
})

test("the window leaves the launch environment to claude-launch.ps1, and a cmd window to its batch file: the launch clears and sets nothing itself", () => {
  // Claude Code's own markers, from the environment-variables reference and from what its tools' processes carry.
  expect(SESSION_MARKERS).toEqual([
    'CLAUDE_CODE_CHILD_SESSION',
    'CLAUDECODE',
    'CLAUDE_CODE_SESSION_ID',
    'CLAUDE_PID',
    'CLAUDE_EFFORT',
    'CLAUDE_CODE_BRIDGE_SESSION_ID',
    'CLAUDE_CODE_MESSAGING_SOCKET',
    'CLAUDE_CODE_MESSAGING_TOKEN',
    'CLAUDE_CODE_REMOTE',
    'CLAUDE_CODE_REMOTE_SESSION_ID',
    'CLAUDE_JOB_DIR',
    'AI_AGENT',
    'CLAUDE_CODE_ENTRYPOINT',
    'CLAUDE_CODE_EXECPATH',
    'CLAUDE_CODE_SESSION_ATTENDED',
    'CLAUDE_CODE_SSE_PORT',
    'CLAUDE_CODE_CHILD_NOTES_DIR',
    'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS',
    'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG',
    'NO_COLOR',
  ])
  // The list claude-launch.ps1 clears is that one (scripts/claude-launch.test.mjs reads the script).
  expect(LAUNCH_ENV_CLEAR).toEqual([...SESSION_MARKERS])
  const script = RESTART
  // The window sets and clears nothing: no marker, no NO_COLOR, no WT_SESSION or WT_PROFILE_ID, no REAP. A cmd window's
  // batch file (the launch shell order's cmd host) does, by its own `set` lines, from the same lists (cmdWindowParts).
  expect(script).not.toContain('SetEnvironmentVariable')
  // Exactly these lines (the launch environment, the stamps, the account skip), never any other `set "NAME=..."`.
  const expectedSets = new Set([
    'set "CLAUDE_SELF_TOOLS_WT_WINDOW="',
    'set "CLAUDE_SELF_TOOLS_WT_TAB="',
    ...[...LAUNCH_ENV_CLEAR, ...LAUNCH_ENV_DROP].map(name => `set "${name}="`),
    ...Object.entries(LAUNCH_ENV_SET).map(([name, value]) => `set "${name}=${value}"`),
  ])
  const outside = script.split('\r\n').filter(line => !expectedSets.has(line) && !line.includes(`'set "CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1"`)).join('\r\n')
  for (const name of [...SESSION_MARKERS, 'WT_SESSION', 'WT_PROFILE_ID', 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP', 'CLAUDE_CODE_FORCE_SESSION_PERSISTENCE']) expect(outside).not.toContain(name)
  const own = restartInput('launch:00000000-0000-4000-a000-000000000004')
  const batch = cmdWindowParts({ id: ID, kind: 'resume', folder: own.folder, state: own.stateDir, by: own.claim, launch: own.claim.slice('launch:'.length), system: 'C:\\Windows\\System32', waitFor: { pid: 100, created: '134062345688901240' } })
  for (const name of [...LAUNCH_ENV_CLEAR, 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP', 'CLAUDE_CODE_FORCE_SESSION_PERSISTENCE']) expect(batch.head).toContain(`\r\nset "${name}=`)
  expect(batch.head).not.toMatch(/WT_SESSION|WT_PROFILE_ID/)
  // claude-launch.ps1, from its pinned place (its hash's own name), after the wait and the last look.
  expect(script).toContain(`$launchPath = 'C:\\Users\\u\\AppData\\Local\\claude-self-tools\\claude-launch-${LAUNCH_SCRIPT_SHA256.slice(0, 8)}.ps1'`)
  expect(script.indexOf('& $launchPath -Resume $id -Dir $folder')).toBeGreaterThan(script.indexOf('$gone = Wait-Gone'))
})

test('the encoded command is the script as UTF-16LE base64', () => {
  expect(encodeCommand('dir')).toBe('ZABpAHIA')
  expect(encodeCommand('a')).toBe('YQA=')
  expect(decode(encodeCommand(RESTART))).toBe(RESTART)
})

for (const [launcher, said] of [
  ['fails', /exit 3: self-restart: no claude.exe above this launcher/],
  ['throws', /launcher didn't run: .*spawn EPERM/],
] as const) {
  test(`a launcher that ${launcher} opens no window and exits nothing, its first prompt is taken back, and its not-done line is sent`, async ($, on) => {
    const { commands, toasts, session, prompts, held, clock } = engine(on, { launcher })
    await $.session.start(start)

    await $.tool.call({ tool: TOOL, reason: 'Switched accounts.', resume: 'Go on.' })
    await $.turn.complete(answered)
    await clock.advance(1000)
    expect(commands).toEqual([])
    expect(toasts.some(t => /Restart didn't run/.test(t))).toBe(true)
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toMatch(/^self-restart: not restarted \(no window opened: /)
    expect(prompts[0]).toMatch(said)
    expect(prompts[0]?.endsWith('. You may continue.')).toBe(true)
    // Not the resume: the restart didn't happen.
    expect(prompts[0]).not.toContain('Go on.')
    expect(JSON.stringify(session.appended())).not.toMatch(/restarted at its own request/)
    expect(held.get('restarts')).toEqual({})
  })
}

test('an exit that does not run leaves the window waiting, and its not-done line says so', async ($, on) => {
  const { toasts, prompts, clock } = engine(on, { exit: 'refused' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(toasts.some(t => /Exit didn't run/.test(t))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-restart: not restarted \(the exit didn't run: .+\)\. You may continue\. /)
  // A window that outlasts its first wait keeps waiting: no word of giving up after 10 minutes.
  expect(prompts[0]).toMatch(/keeps waiting for this process to exit/)
  expect(prompts[0]).not.toMatch(/10 minutes|gives up and says so/)
})

test('the process that resumes the session sends the first prompt once, and only for that session', async ($, on) => {
  const { prompts, toasts, held, clock } = engine(on, {
    store: { restarts: { [ID]: { at: 1_000_000 - 60_000, reason: 'Switched accounts.', resume: 'Re-run the deploy check.' } } },
  })
  await $.session.start(start)

  // A fresh start, another session's resume, or a subagent's: nothing.
  await $.classic.SessionStart({ source: 'startup', session_id: ID })
  await $.classic.SessionStart({ source: 'resume', session_id: '11111111-2222-4333-8444-555555555555' })
  await $.classic.SessionStart({ source: 'resume', session_id: ID, agent_id: 'a1' })
  await clock.advance(1000)
  expect(prompts).toEqual([])

  await $.classic.SessionStart({ source: 'resume', session_id: ID })
  await clock.advance(1000)
  // The confirmation opens it, the resume after it.
  expect(prompts).toEqual([`${CONFIRMED} Resume: Re-run the deploy check.`])
  expect(toasts.some(t => /Restarted: Switched accounts\./.test(t))).toBe(true)
  expect(held.get('restarts')).toEqual({})

  // Resumed again later: nothing more.
  await $.classic.SessionStart({ source: 'resume', session_id: ID })
  await clock.advance(1000)
  expect(prompts).toHaveLength(1)
})

test('with no resume, the restarted session still gets the confirmation, alone, as its first message', async ($, on) => {
  const { prompts, session, held, clock } = engine(on, {
    store: { restarts: { [ID]: { at: 1_000_000 - 60_000, reason: 'Switched accounts.' } } },
  })
  await $.session.start(start)

  await $.classic.SessionStart({ source: 'resume', session_id: ID })
  // Half a second after the start's hook, not from inside it.
  expect(prompts).toEqual([])
  await clock.advance(1000)
  expect(prompts).toEqual([CONFIRMED])
  expect(session.appended()).toEqual([])
  expect(held.get('restarts')).toEqual({})
})

test('a first prompt waiting longer than 15 minutes is dropped: the confirmation goes as a note, never a turn of its own', async ($, on) => {
  const { prompts, toasts, session, held, clock } = engine(on, {
    store: { restarts: { [ID]: { at: 1_000_000 - 16 * 60_000, reason: 'Switched accounts.', resume: 'Go on.' } } },
  })
  await $.session.start(start)

  await $.classic.SessionStart({ source: 'resume', session_id: ID })
  await clock.advance(1000)
  expect(prompts).toEqual([])
  expect(toasts.some(t => /dropped/.test(t))).toBe(true)
  const rows = JSON.stringify(session.appended())
  expect(rows).toContain(`${CONFIRMED} The restart's first prompt was dropped: the session came back more than 15 minutes after it.`)
  expect(rows).not.toContain('Go on.')
  expect(held.get('restarts')).toEqual({})
})

test('a running subagent refuses the call, and one started before the turn ends cancels the restart', async ($, on) => {
  const { runs, commands, toasts, prompts, world, clock } = engine(on, { agents: [{ description: 'Run the e2e suite', status: 'running' }] })
  await $.session.start(start)

  const refused = await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  expect(refused.deny).toMatch(/still running \(Run the e2e suite\)/)

  world.agents = [{ description: 'Run the e2e suite', status: 'completed' }]
  expect((await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })).deny).toBeUndefined()
  world.agents = [{ description: 'Lint', status: 'running' }]
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(runs).toEqual([])
  expect(commands).toEqual([])
  expect(toasts.some(t => /Restart cancelled/.test(t))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-restart: not restarted \(a subagent is still running \(Lint\).*\)\. You may continue\. Call restart_after_turn again once they have reported\.$/)
})

test('a session not run in a terminal is refused', async ($, on) => {
  const { runs, clock } = engine(on)
  for (const how of [
    { cwd: '/', surface: null, isInteractive: false },
    { cwd: '/', surface: 'desktop', isInteractive: true },
  ] as const) {
    await $.session.start(how)
    expect((await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })).deny).toMatch(/terminal/)
  }
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(runs).toEqual([])
})

test('a message that starts a turn before the restart has begun cancels it, and its not-done line is sent', async ($, on) => {
  const { runs, commands, toasts, prompts, held, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.', resume: 'Go on.' })
  await $.turn.complete(answered)
  await $.turn.start({ text: 'one more thing', turnId: 't2' })
  await clock.advance(60_000)
  expect(runs).toEqual([])
  expect(commands).toEqual([])
  expect(toasts.some(t => /Restart cancelled: a new turn started/.test(t))).toBe(true)
  expect(prompts).toEqual([CANCELLED])
  expect(held.get('restarts')).toBeUndefined()
})

test('input already waiting at the turn\'s end: its turn starts after a step at once would have begun, and the restart stands down, saying so, rather than run a turn late', async ($, on) => {
  const { runs, commands, toasts, prompts, held, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.', resume: 'Go on.' })
  await $.turn.complete(answered)
  // A message typed during the turn was waiting: Claude Code runs it first, and its turn starts a moment later.
  await clock.advance(50)
  await $.turn.start({ text: 'one more thing', turnId: 't2' })
  await clock.advance(60_000)
  expect(runs).toEqual([])
  expect(commands).toEqual([])
  expect(toasts.some(t => /Restart cancelled: a new turn started/.test(t))).toBe(true)
  expect(prompts).toEqual([CANCELLED])
  expect(held.get('restarts')).toBeUndefined()
})

// The not-done line the plugin sends while a turn runs waits as input, and its own turn starts after that turn.
describe("the plugin's own not-done line takes nothing back", () => {
  const QUEUED_AGAIN = /queued and runs at the end of the next turn/

  test('T1 queues, a peer message cancels it, T2 queues again: the notice N1 starts its turn with no cancel and no second notice, and the restart arms at its end', async ($, on) => {
    const { runs, commands, toasts, prompts, clock } = engine(on)
    await $.session.start(start)

    await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
    await $.turn.complete(answered)
    await $.turn.start({ text: 'a peer message', turnId: 't2' })
    await clock.advance(100)
    expect(prompts).toEqual([CANCELLED])
    // T2 queues again while N1 waits: the answer says it runs at the end of the next turn, and T2's end arms nothing.
    const again = await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
    expect(String(again.result)).toMatch(QUEUED_AGAIN)
    await $.turn.complete({ ...answered, turnId: 't2' })
    await clock.advance(5000)
    expect(runs).toEqual([])
    expect(commands).toEqual([])
    // N1's own turn: no cancel, no second notice, no toast about a cancel.
    await $.turn.start({ text: CANCELLED, turnId: 't3' })
    await clock.advance(100)
    expect(prompts).toEqual([CANCELLED])
    expect(toasts.filter(t => /Restart cancelled/.test(t))).toHaveLength(1)
    // N1's turn queues it once more (the notice no longer waits: no note in the answer), and its end arms: one run.
    const third = await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
    expect(String(third.result)).not.toMatch(QUEUED_AGAIN)
    await $.turn.complete({ ...answered, turnId: 't3' })
    await clock.advance(1000)
    expect(runs).toHaveLength(1)
    expect(commands).toEqual(['exit'])
    expect(prompts).toEqual([CANCELLED])
  })

  test('a cancelling turn that runs 61 seconds: the hold starts at its end, not at the send, so the notice is one and the restart runs once', async ($, on) => {
    const { runs, commands, toasts, prompts, clock } = engine(on)
    await $.session.start(start)

    await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
    await $.turn.complete(answered)
    await $.turn.start({ text: 'a peer message that starts real work', turnId: 't2' })
    await clock.advance(100)
    expect(prompts).toEqual([CANCELLED])
    // The notice runs once the session is idle: T2 works on for a minute and more, then queues again and ends.
    await clock.advance(61_000)
    expect(String((await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })).result)).toMatch(QUEUED_AGAIN)
    await $.turn.complete({ ...answered, turnId: 't2' })
    await clock.advance(5000)
    expect(runs).toEqual([])
    // The notice's own turn: no cancel, no second notice.
    await $.turn.start({ text: CANCELLED, turnId: 't3' })
    await clock.advance(100)
    expect(prompts).toEqual([CANCELLED])
    expect(toasts.filter(t => /Restart cancelled/.test(t))).toHaveLength(1)
    await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
    await $.turn.complete({ ...answered, turnId: 't3' })
    await clock.advance(1000)
    expect(runs).toHaveLength(1)
    expect(commands).toEqual(['exit'])
    expect(prompts).toEqual([CANCELLED])
  })

  test("a notice's turn that never comes (or is not recognised): a timer arms the restart 60 seconds after the end of the turn it waited behind", async ($, on) => {
    const { runs, commands, prompts, clock } = engine(on)
    await $.session.start(start)

    await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
    await $.turn.complete(answered)
    await $.turn.start({ text: 'a peer message', turnId: 't2' })
    await clock.advance(100)
    expect(prompts).toEqual([CANCELLED])
    await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
    // Within the minute the turn's end leaves it queued.
    await $.turn.complete({ ...answered, turnId: 't2' })
    await clock.advance(30_000)
    expect(runs).toEqual([])
    // At the deadline, with no turn running, the timer arms it, with no turn end to do it.
    await clock.advance(31_000)
    expect(runs).toHaveLength(1)
    expect(commands).toEqual(['exit'])
  })

  // The notice's turn is told by its line: after a prefix another plugin's hook added it is the notice's (it takes nothing
  // back, and its end arms the restart); with a person's message after it, it is that message's turn, and a turn that
  // starts while the restart is held takes it back as it takes an armed one.
  for (const [name, text, takesBack] of [
    ["after a prefix another plugin's prompt.submit hook added: recognised, so its end arms the restart", `[from a hook] ${CANCELLED}`, false],
    ["merged with a person's message after it: a message of its own, which takes the held restart back", `${CANCELLED}\n\nactually, do this first`, true],
    ['not at all (a separate turn, the notice dropped): takes the held restart back', 'a person typed this', true],
  ] as const) {
    test(`the notice's line ${name}`, async ($, on) => {
      const { runs, commands, prompts, toasts, clock } = engine(on)
      await $.session.start(start)
      await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
      await $.turn.complete(answered)
      await $.turn.start({ text: 'a peer message', turnId: 't2' })
      await clock.advance(100)
      await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
      await $.turn.complete({ ...answered, turnId: 't2' })
      await clock.advance(1000)
      await $.turn.start({ text, turnId: 't3' })
      await $.turn.complete({ ...answered, turnId: 't3' })
      // Past the old hold's deadline too: its timer stands down when a new notice replaced it, and the restart is gone.
      await clock.advance(takesBack ? 120_000 : 1000)
      if (takesBack) {
        expect(runs).toEqual([])
        expect(commands).toEqual([])
        expect(toasts.filter(t => /Restart cancelled: a new turn started/.test(t))).toHaveLength(2)
        expect(prompts).toEqual([CANCELLED, CANCELLED])
      } else {
        expect(runs).toHaveLength(1)
        expect(commands).toEqual(['exit'])
        expect(prompts).toEqual([CANCELLED])
      }
    })
  }

  test('the cancel count is the real interrupts alone: three of them in a row still say busy, with the notices between them counting for nothing', async ($, on) => {
    const { runs, prompts, clock } = engine(on)
    await $.session.start(start)

    await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
    await $.turn.complete(answered)
    await $.turn.start({ text: 'peer 1', turnId: 'p1' })
    await clock.advance(100)
    for (const n of [2, 3]) {
      // The interrupting turn queues again and ends; the notice's turn runs, queues and ends; a new message cancels it.
      await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
      await $.turn.complete({ ...answered, turnId: `p${n - 1}` })
      await $.turn.start({ text: prompts.at(-1) ?? '', turnId: `n${n}` })
      await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
      await $.turn.complete({ ...answered, turnId: `n${n}` })
      await $.turn.start({ text: `peer ${n}`, turnId: `p${n}` })
      await clock.advance(100)
    }
    expect(runs).toEqual([])
    expect(prompts).toHaveLength(3)
    expect(prompts[0]).toBe(CANCELLED)
    expect(prompts[1]).toBe(CANCELLED)
    expect(prompts[2]).toBe(`${CANCELLED} That is 3 in a row: this session is busy. Queue it again when it's idle, or ask the merger or the owner.`)
  })

  test("a message that starts a turn while the model's command line is read takes the restart back: no launcher run, no claim, no record that stands", async ($, on) => {
    const { runs, commands, held, prompts, clock } = engine(on, { readMs: 3000 })
    await $.session.start(start)

    await $.tool.call({ tool: TOOL, reason: 'Switched accounts.', resume: 'Go on.' })
    await $.turn.complete(answered)
    await clock.advance(1000)
    await $.turn.start({ text: 'one more thing', turnId: 't2' })
    await clock.advance(60_000)
    expect(runs).toEqual([])
    expect(commands).toEqual([])
    expect(held.get('restarts')).toBeUndefined()
    expect(prompts).toEqual([CANCELLED])
  })
})

test('the description ends with the one instruction: go idle and end every turn until the confirmation, named exactly', async ($, on) => {
  const { described } = engine(on)
  await $.session.start(start)
  const said = described.join(' ')
  expect(said.endsWith(idleWords(CONFIRMED))).toBe(true)
  expect(said.endsWith(`${GO_IDLE} «${CONFIRMED}» confirming it.`)).toBe(true)
  // The long paragraph it replaced is gone.
  expect(said).not.toContain('go idle at once')
  expect(said).not.toContain('nonstop stream')
})

test('a message that starts a turn while the window opens stops the exit, and the window is said to wait', async ($, on) => {
  const { runs, commands, toasts, session, prompts, held, clock } = engine(on, { launchMs: 2000 })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.', resume: 'Go on.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(runs).toHaveLength(1)
  await $.turn.start({ text: 'one more thing', turnId: 't2' })
  await clock.advance(60_000)
  expect(commands).toEqual([])
  expect(toasts.some(t => /Restart stopped before the exit: a new turn started/.test(t))).toBe(true)
  // The new turn's cancel sent the not-done line once; what became of the window is a note after it, not a second line.
  expect(prompts).toEqual([CANCELLED])
  const rows = JSON.stringify(session.appended())
  expect(rows).toMatch(/window opened, but this session didn't exit: a new turn started/)
  expect(rows).not.toMatch(/restarted at its own request/)
  // The first prompt is taken back: the window may still resume the session if the person exits, and
  // the record keeps only the claim the window holds, for the process that resumes it to release, marked
  // stood down, so that process says the confirmation as a note.
  const LAUNCH = claimOf(String(runs[0]?.init?.stdin))
  expect(held.get('restarts')).toEqual({ [ID]: { at: 1_000_500, reason: 'Switched accounts.', claim: LAUNCH, stood: true } })
})

test('a subagent that starts while the window opens stops the exit, and the not-done line says the window waits', async ($, on) => {
  const { commands, toasts, prompts, world, clock } = engine(on, { launchMs: 2000 })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  world.agents = [{ description: 'Lint', status: 'running' }]
  await clock.advance(60_000)
  expect(commands).toEqual([])
  expect(toasts.some(t => /Restart stopped before the exit: a subagent is still running \(Lint\)/.test(t))).toBe(true)
  expect(prompts).toEqual([
    "self-restart: not restarted (a subagent is still running (Lint), and its work would end with this process). You may continue. The restart's window opened, and keeps waiting for this process to exit, then resumes the session there; the person can close it to give up.",
  ])
})

test("a subagent's turn, starting or ending, leaves the queued restart alone", async ($, on) => {
  const { runs, commands, toasts, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  // A subagent's turn ends before the main one: the restart stays queued, and doesn't run yet.
  await $.turn.complete({ ...answered, turnId: 'a-t1', agentId: 'a1' })
  await clock.advance(60_000)
  expect(runs).toEqual([])
  // The main turn ends; a subagent's turn that starts then doesn't take the restart back.
  await $.turn.complete(answered)
  await $.turn.start({ text: '', turnId: 'a-t2', agentId: 'a1' })
  await clock.advance(1000)
  expect(runs).toHaveLength(1)
  expect(commands).toEqual(['exit'])
  expect(toasts.some(t => /cancelled|stopped/.test(t))).toBe(false)
})

test("M4: a plugin reload between the arm and the run: the new module's start sends the not-done line, and the old run takes back what it placed and never exits", async ($, on) => {
  const { commands, prompts, toasts, held, session, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.', resume: 'Go on.' })
  await $.turn.complete(answered)
  // The reload's new module starts before the half-second beat: it finds the restart's owed line, and sends it.
  await $.session.start(start)
  await clock.advance(100)
  expect(prompts).toEqual(['self-restart: not restarted (the plugins reloaded before it ran). You may continue.'])
  expect(toasts).toContain("Restart didn't run: the plugins reloaded before it ran.")
  // The old run (alive here, as no reload kills it in the kit) finds its line taken right before its row: what it
  // placed is taken back, and it says nothing more, writes no row and runs no exit.
  await clock.advance(60_000)
  expect(commands).toEqual([])
  expect(prompts).toHaveLength(1)
  expect(JSON.stringify(session.appended())).not.toMatch(/restarted at its own request/)
  expect(held.get('restarts')).toEqual({})
})

test('M4: a restart past its row owes nothing: a later start sends no line', async ($, on) => {
  const { commands, prompts, clock } = engine(on, { exit: 'stays' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual(['exit'])
  await $.session.start(start)
  await clock.advance(100)
  expect(prompts.some(p => p.includes('the plugins reloaded before it ran'))).toBe(false)
})

test('an interrupted turn cancels the restart: its not-done line goes as a note, never a message that would start the model again', async ($, on) => {
  const { runs, commands, toasts, prompts, session, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, reason: 'Switched accounts.', resume: 'Go on.' })
  await $.turn.complete({ ...answered, isAborted: true, reason: 'aborted' })
  await clock.advance(1000)
  expect(runs).toEqual([])
  expect(commands).toEqual([])
  expect(toasts.some(t => /cancelled/.test(t))).toBe(true)
  expect(prompts).toEqual([])
  const rows = JSON.stringify(session.appended())
  expect(rows).toContain("self-restart: not restarted (the turn didn't finish). You may continue.")
  expect(rows).not.toContain('Go on.')
})

test('a subagent is refused, and nothing is queued', async ($, on) => {
  const { runs, clock } = engine(on)
  await $.session.start(start)

  const refused = await $.tool.call({ tool: TOOL, reason: 'Switched accounts.', agentId: 'a1' })
  expect(refused.deny).toMatch(/subagent/)
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(runs).toEqual([])
})

describe('`model`: a model alias or id of one strict shape, or "default"; anything else is refused before anything is queued, saying the shape', () => {
  const SHAPE = /a model alias or id: lowercase letters, digits, dots and hyphens, the first a letter, at most 63 characters, optionally followed by \[1m\]/
  const GOOD = ['opus', 'sonnet', 'haiku', 'opusplan', 'claude-opus-5-6', 'claude-sonnet-5-5[1m]', 'a'.repeat(63), 'default']
  const BAD: readonly unknown[] = ['', '--model', 'a b', 'x;y', 'x"y', '$x', 'a'.repeat(64), 'Opus', 'OPUS', '1opus', '-opus', 'opus[1m', 'opus[2m]', 'opus\n', 7, true, {}]

  test('the shape, as a pure check: the good names, and every refusal', () => {
    for (const good of GOOD) expect([good, modelAsked(good)]).toEqual([good, { model: good }])
    for (const bad of BAD) expect([bad, 'refusal' in modelAsked(bad)]).toEqual([bad, true])
    for (const good of GOOD.filter(g => g !== 'default')) expect(MODEL_NAME.test(good)).toBe(true)
    for (const bad of BAD) expect(typeof bad === 'string' && MODEL_NAME.test(bad)).toBe(false)
    expect(modelAsked(undefined)).toEqual({ model: undefined })
  })

  for (const good of GOOD) {
    test(`${good.length > 20 ? `${good.slice(0, 20)}...` : good} is queued`, async ($, on) => {
      engine(on)
      await $.session.start(start)
      const queued = await $.tool.call({ tool: TOOL, reason: 'Switch the model.', model: good })
      expect(queued.deny).toBeUndefined()
      expect(queued.result).toBe(`Queued: restart after this turn. Go idle until «${CONFIRMED}».`)
    })
  }

  test('each refusal says the shape, queues nothing, and nothing runs after the turn', async ($, on) => {
    const { runs, commands, clock, toasts, held } = engine(on)
    await $.session.start(start)
    for (const bad of BAD) {
      const refused = await $.tool.call({ tool: TOOL, reason: 'Switch the model.', model: bad })
      expect([bad, /^Not queued: `model` is /.test(String(refused.deny))]).toEqual([bad, true])
      expect([bad, SHAPE.test(String(refused.deny))]).toEqual([bad, true])
      expect(refused.result).toBeUndefined()
    }
    await $.turn.complete(answered)
    await clock.advance(1000)
    expect(runs).toEqual([])
    expect(commands).toEqual([])
    expect(toasts).toEqual([])
    expect(held.get('restarts')).toBeUndefined()
  })

  test('the tool takes `model` in its schema and says when to switch', async ($, on) => {
    const { described } = engine(on)
    await $.session.start(start)
    const said = described.join(' ')
    expect(said).toContain('`model`')
    expect(said).toContain('Switch only when the person asks, or a brief names the model')
    expect(said).toContain('reads the whole context once on its first turn, at its own price')
  })
})

describe("the restarted claude's model: the call's, else the one this process was started with, read off its own command line; `default` drops it", () => {
  const CLAUDE = '"C:\\Users\\u\\.local\\bin\\claude.exe"'
  // [name, this process's command line, the call's `model`, the model the restart's launch carries]
  const rows: [string, string | undefined, string | undefined, string | undefined][] = [
    ['named in the call', undefined, 'opus', 'opus'],
    ['named in the call, over the one this process was started with', `${CLAUDE} --model sonnet`, 'haiku', 'haiku'],
    ['kept from `--model <x>`', `${CLAUDE} --resume ${ID} --model sonnet --name lane-x`, undefined, 'sonnet'],
    ['kept from `--model=<x>`', `${CLAUDE} --model=claude-opus-5-6`, undefined, 'claude-opus-5-6'],
    ['kept with its [1m]', `${CLAUDE} --model claude-sonnet-5-5[1m]`, undefined, 'claude-sonnet-5-5[1m]'],
    ['kept from a quoted value', `${CLAUDE} --model "opus"`, undefined, 'opus'],
    ['none: started with none', `${CLAUDE} --resume ${ID}`, undefined, undefined],
    ['none: its command line cannot be read', undefined, undefined, undefined],
    ['none: a --model that is not of the shape is never passed on', `${CLAUDE} --model Opus`, undefined, undefined],
    ['none: a --model in the first prompt (after a lone --) is not a flag', `${CLAUDE} --resume ${ID} -- please explain --model opus`, undefined, undefined],
    ['`default` drops the one it was started with', `${CLAUDE} --model opus`, 'default', undefined],
  ]
  for (const [name, commandLine, asked, want] of rows) {
    test(name, async ($, on) => {
      const { runs, reads, clock } = engine(on, { ...(commandLine === undefined ? {} : { commandLine }) })
      await $.session.start(start)
      const queued = await $.tool.call({ tool: TOOL, reason: 'Switch the model.', ...(asked === undefined ? {} : { model: asked }) })
      expect(queued.deny).toBeUndefined()
      await $.turn.complete(answered)
      await clock.advance(1000)
      expect(runs).toHaveLength(1)
      const script = String(runs[0]?.init?.stdin)
      // The launch is the shared launcher's, for this session, carrying the model (or none) as data it checked.
      expect(script).toBe(launchScriptText({ ...restartInput(claimOf(script)), ...(want === undefined ? {} : { model: want }) }))
      if (want === undefined) {
        expect(script).not.toContain('-Model $model')
        expect(script).not.toContain("model = '")
      } else {
        // At every place this launch can go: a window's script passes -Model, and 'auto' leaves a slot a record with `model`.
        expect(script).toContain('-Model $model')
        expect(script).toContain(`model = '${want}'; `)
      }
      // Its own command line is read only when the call names no model.
      expect(reads).toHaveLength(asked === undefined ? 1 : 0)
      // Only the process's pid and start in a fixed script; never text of the input.
      for (const read of reads) expect(read).toContain('Win32_Process -Filter "ProcessId = 100"')
    })
  }

  test('a model of the shape only: the launch refuses anything else, whatever reaches it', () => {
    for (const model of ['', 'Opus', 'x y', "x'; calc; '", 'x"y', 'a'.repeat(64)]) {
      expect(() => launchScriptText({ ...restartInput('launch:00000000-0000-4000-a000-000000000004'), model })).toThrow(/model/)
    }
  })

  test('the command line read: both forms, the last one wins, a lone -- ends the flags, and only the shape passes', () => {
    expect(modelOfCommandLine('claude.exe --model opus')).toBe('opus')
    expect(modelOfCommandLine('claude.exe --model=opus')).toBe('opus')
    expect(modelOfCommandLine('claude.exe --model opus --model sonnet')).toBe('sonnet')
    expect(modelOfCommandLine('claude.exe --model claude-sonnet-5-5[1m] --resume x')).toBe('claude-sonnet-5-5[1m]')
    expect(modelOfCommandLine('claude.exe --resume x')).toBeUndefined()
    expect(modelOfCommandLine('claude.exe --model')).toBeUndefined()
    expect(modelOfCommandLine('claude.exe --modelx opus')).toBeUndefined()
    expect(modelOfCommandLine('claude.exe --model Opus')).toBeUndefined()
    expect(modelOfCommandLine('claude.exe --model x;y')).toBeUndefined()
    expect(modelOfCommandLine('claude.exe -- --model opus')).toBeUndefined()
    expect(modelOfCommandLine('')).toBeUndefined()
  })

  test('the command line is split into arguments as the C runtime does: a --model inside a quoted argument is text, never a flag', () => {
    expect(modelOfCommandLine('claude.exe --model opus "why does --model haiku fail"')).toBe('opus')
    expect(modelOfCommandLine('claude.exe "rename the --model flag"')).toBeUndefined()
    expect(modelOfCommandLine('claude.exe --append-system-prompt "never pass --model x"')).toBeUndefined()
    expect(modelOfCommandLine('claude.exe --model "opus"')).toBe('opus')
    expect(modelOfCommandLine('"C:\\Program Files\\claude\\claude.exe" --model sonnet')).toBe('sonnet')
    expect(modelOfCommandLine('claude.exe --model=haiku')).toBe('haiku')
    expect(modelOfCommandLine('claude.exe -- --model opus')).toBeUndefined()
    expect(modelOfCommandLine('claude.exe --resume x --model')).toBeUndefined()
    expect(modelOfCommandLine('claude.exe --model opus --model haiku')).toBe('haiku')
    // Backslash and quote: 2n+1 backslashes before a quote give a literal quote, so the argument stays one.
    expect(modelOfCommandLine('claude.exe "a\\"--model x"')).toBeUndefined()
    expect(modelOfCommandLine('claude.exe "a\\\\" --model opus')).toBe('opus')
    expect(commandLineArguments('claude.exe "a\\"--model x" b\\c')).toEqual(['a"--model x', 'b\\c'])
    expect(commandLineArguments('"C:\\Program Files\\claude\\claude.exe" one  "two words"')).toEqual(['one', 'two words'])
  })

  test('the read script: a pid and a start as numbers, nothing else; its answer is read as hex, so no command line is printed as it is', () => {
    const script = modelReadScript(100, '134062345688901240')
    expect(script).toContain('Win32_Process -Filter "ProcessId = 100"')
    expect(script).toContain("[double]'134062345688901240'")
    expect(() => modelReadScript(-1, '134062345688901240')).toThrow()
    expect(() => modelReadScript(100, "1'; calc; '")).toThrow()
    const hex = [...new TextEncoder().encode('claude.exe --model opus')].map(b => b.toString(16).padStart(2, '0')).join('')
    expect(modelOfRead(`commandline ${hex}\r\n`)).toBe('opus')
    expect(modelOfRead('none\r\n')).toBeUndefined()
    expect(modelOfRead('gone\r\n')).toBeUndefined()
    expect(modelOfRead('commandline zz')).toBeUndefined()
    expect(modelOfRead('')).toBeUndefined()
  })
})

describe('every path hands claude --model <model> beside --resume <id>, the value as data', () => {
  const MODEL = 'claude-sonnet-5-5[1m]'
  const CLAIM = 'launch:00000000-0000-4000-a000-000000000004'
  const own = restartInput(CLAIM)

  test("the claude wrapper's ticket carries `model`, checked as the wrapper checks it", () => {
    const token = '00000000-0000-4000-8000-0000000000aa'
    const text = paneTicket({ token, resume: ID, by: CLAIM, dir: own.folder, at: 1_000_000, configDirs: own.configDirs, model: MODEL })
    const written = JSON.parse(text) as Record<string, unknown>
    expect([written.v, written.resume, written.model]).toEqual([1, ID, MODEL])
    const checked = checkPaneTicket(text, token, 1_000_000)
    expect('ticket' in checked ? checked.ticket.model : checked.why).toBe(MODEL)
    // None: no field. One that is no model: refused, as the wrapper would.
    expect('model' in (JSON.parse(paneTicket({ token, resume: ID, by: CLAIM, dir: own.folder, at: 1_000_000 })) as Record<string, unknown>)).toBe(false)
    for (const model of ['Opus', 'x;y', '', 5, { a: 1 }]) {
      const raw = JSON.stringify({ ...written, model })
      const refused = checkPaneTicket(raw, token, 1_000_000)
      expect('why' in refused ? refused.why : 'taken').toBe('its model is not a model alias or id')
    }
    expect(() => paneTicket({ token, resume: ID, by: CLAIM, dir: own.folder, at: 1_000_000, model: 'Opus; calc' })).toThrow()
  })

  test("a tab's wrapper of an older pane file version is passed over for a launch that names a model", () => {
    expect(paneModel({ pid: 20, started: '134062345678901240', v: 5 })).toBeUndefined()
    expect(paneModel({ pid: 20, started: '134062345678901240', v: 4 })).toMatch(/pane file is version 4\), which passes no model on its resume/)
  })

  test("a slot's record carries `model`, and a tab's line -Model <model>, each beside the resume", () => {
    const script = launchScriptText({ ...own, model: MODEL })
    expect(script).toContain(`resume = $id; folder = $folder; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); model = '${MODEL}'; configDirs`)
    const tab = wtTabParts({ stateDir: own.stateDir, window: 'claude-1', title: 'resume-0f8fad5b', folder: own.folder, run: { resume: ID, claim: CLAIM, configDirs: own.configDirs, model: MODEL } })
    expect(tab.tail).toContain(`-Resume ${ID}`)
    expect(tab.tail).toContain(`-Model ${MODEL}`)
    expect(() => wtTabParts({ stateDir: own.stateDir, window: 'claude-1', title: 'resume-0f8fad5b', folder: own.folder, run: { resume: ID, claim: CLAIM, configDirs: own.configDirs, model: 'Opus' } })).toThrow(/model/)
  })

  test("a window's script passes claude-launch.ps1 -Model $model, the value a literal of its own", () => {
    const script = launchScriptText({ ...own, where: { window: true }, model: MODEL })
    expect(script).toContain('-Wrapper -Hosted -Model $model')
    // Inside the window script, which the launch script carries as one quoted literal (its quotes doubled).
    expect(script).toContain(`$model = ''${MODEL}''`)
  })

  test("a cmd window's batch file: --model <model> right after --resume <id>", () => {
    const batch = cmdWindowParts({ id: ID, kind: 'resume', folder: own.folder, state: own.stateDir, by: own.claim, launch: own.claim.slice('launch:'.length), system: 'C:\\Windows\\System32', model: MODEL, name: 'lane-x' })
    expect(batch.tail).toContain(` --resume ${ID} --model ${MODEL} --name lane-x\r\n`)
    expect(cmdWindowParts({ id: ID, kind: 'resume', folder: own.folder, state: own.stateDir, by: own.claim, launch: own.claim.slice('launch:'.length), system: 'C:\\Windows\\System32' }).tail).toContain(` --resume ${ID}\r\n`)
    expect(() => cmdWindowParts({ id: ID, kind: 'resume', folder: own.folder, state: own.stateDir, by: own.claim, launch: own.claim.slice('launch:'.length), system: 'C:\\Windows\\System32', model: 'x & calc' })).toThrow(/model/)
  })
})
