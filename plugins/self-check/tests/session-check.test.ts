// session_check against the engine's kit, fakes only: the session's model, folders, repository and id, the agent list, the
// requests the turn.step hook sees, and the two process runs (the probe that finds this session's claude.exe, and the read
// of its command line). No real process or file is touched; the session id was generated for these tests.
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { startedWithOf } from '../hooks/machine'

const TOOL = 'mcp__self-check__session_check'
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const LOCAL = 'C:\\Users\\u\\AppData\\Local'
const WINDOWS = { LOCALAPPDATA: LOCAL, OS: 'Windows_NT', SystemRoot: 'C:\\Windows' }
const PWD = "The Bash tool's shell may have changed folders since: `pwd` there shows where it is."

/** A FILETIME some seconds after a fixed start, as the probe prints it. */
const ft = (seconds: number): string => String(BigInt('134062345668901240') + BigInt(seconds) * BigInt(10_000_000))

/** The probe's answer: claude.exe 100, the probe (300) under it. */
const probeOf = (): string =>
  `${JSON.stringify({
    v: 1,
    self: 300,
    session: { pid: 100, created: ft(2) },
    slot: null,
    procs: [
      { pid: 100, ppid: 20, created: ft(2), name: 'claude.exe' },
      { pid: 300, ppid: 100, created: ft(900), name: 'powershell.exe', cls: 'shell' },
    ],
    registry: [],
    transcripts: [],
    locks: [],
    claim: null,
    heavy: null,
    freeKb: null,
    errors: [],
  })}\r\n`

/** What the command-line read prints for a claude.exe started with `commandLine`. */
const readOf = (commandLine: string): string => `commandline ${[...new TextEncoder().encode(commandLine)].map(b => b.toString(16).padStart(2, '0')).join('')}\r\n`

type Options = {
  model?: string
  /** The process environment: Windows by default. */
  env?: Record<string, string>
  /** What the probe prints, or `fails`. */
  probe?: string | 'fails'
  /** What the command-line read prints. */
  read?: string
  agents?: { id: string; model?: string; effort?: string; cwd: string; lastRequest?: { at: number; model: string; effort?: string } }[]
  /** Reads that are refused, by event name. */
  refused?: string[]
  repo?: string | null
}

/** The engine beneath the plugin, and what the plugin did to it. */
function engine(on: On, { model = 'claude-opus-5-5', env = WINDOWS, probe = probeOf(), read = readOf('"C:\\claude.exe" --model claude-opus-5-5'), agents = [], refused = [], repo = 'C:\\work\\repo' }: Options = {}) {
  const writes: string[] = []
  const prompts: string[] = []
  const runs: string[] = []
  const registered: { name: string; isReadOnly: boolean | undefined }[] = []
  /** Each request that reached the bottom of the step chain. */
  const reached: unknown[] = []
  mock.clock(on, { now: 1_000_000 })
  mock.session(on)
  mock.env(on, env)
  /** A refused read, as the kit fails a call: a hook's `{ deny }`. */
  const refusal = (name: string) => ({ deny: `${name} is refused` }) as never
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('session.id', () => ({ value: ID }))
  on('session.turns', () => ({ value: 0 }))
  on('session.info', () => ({ value: { transcriptPath: '' } }))
  on('session.model', (): never => (refused.includes('model') ? refusal('model') : ({ value: model } as never)))
  on('session.cwd', (): never => (refused.includes('cwd') ? refusal('cwd') : ({ value: 'C:\\work\\repo\\sub' } as never)))
  on('session.root', (): never => (refused.includes('root') ? refusal('root') : ({ value: 'C:\\work\\repo' } as never)))
  on('session.repo', (): never => ({ value: repo === null ? null : { root: repo, remote: null, isKnown: false } } as never))
  on('agent.list', (): never => (refused.includes('agents') ? refusal('agents') : ({ value: agents.map(a => ({ ...a, type: 'general-purpose', status: 'running', kind: 'local_agent', taskStatus: 'running', label: '', startTime: 0, tokenCount: 0, tokenSamples: [0], hasRow: false })) } as never)))
  on('tool.register', (_, e) => {
    registered.push({ name: String(e.name), isReadOnly: (e as { isReadOnly?: boolean }).isReadOnly })
    return { value: { tool: TOOL } }
  })
  on('tool.list', () => ({ value: [] }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('fs.write', (_, e) => {
    writes.push(e.path)
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)
    return { text: e.text }
  })
  on('process.run', (_, e) => {
    const stdin = String(e.init?.stdin ?? '')
    runs.push(stdin.includes("'commandline '") ? 'read' : 'probe')
    if (stdin.includes("'commandline '")) return { value: { exitCode: 0, stdout: read, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    if (probe === 'fails') return { value: { exitCode: 1, stdout: '', stderr: 'Get-CimInstance : Access denied', isStdoutTruncated: false, isStderrTruncated: false } }
    return { value: { exitCode: 0, stdout: probe, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // The bottom of a request: what the model answered, which the hook must pass on as it is.
  on('turn.step', async function* (_, e) {
    reached.push(e)
    return { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: null, usage: null } as never
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('classic.SessionStart', () => ({}))
  return { writes, prompts, runs, registered, reached }
}

const start = { cwd: 'C:\\work\\repo', surface: 'terminal', isInteractive: true } as const

/** One request of a loop (the main one unless `agentId` says), sent through the hook and read to its end. */
async function request($: Engine, e: { model: string; effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | number; agentId?: string }): Promise<void> {
  const stream = $.turn.step({ turnId: 't1', index: 0, messageCount: 3, ...e } as never)
  let step = await stream.next()
  while (step.done !== true) step = await stream.next()
}

async function ask($: Engine, agentId?: string): Promise<string> {
  const done = await $.tool.call(agentId === undefined ? { tool: TOOL } : { tool: TOOL, agentId })
  expect(done.deny).toBeUndefined()
  return String(done.result)
}

test('every line known: the model, what it was started with, the effort of the last request, the folders, the repository and the id', async ($, on) => {
  const { writes, prompts, runs } = engine(on)
  await $.session.start(start)
  await request($, { model: 'claude-opus-5-5', effort: 'high' })

  expect(await ask($)).toBe(
    [
      'Model: claude-opus-5-5',
      'Started with: --model claude-opus-5-5',
      'Effort: high (as of the last request)',
      'Working folder: C:\\work\\repo\\sub',
      'Project root: C:\\work\\repo',
      'Repository: C:\\work\\repo',
      `Session id: ${ID}`,
      PWD,
    ].join('\n'),
  )
  // It only reads: the probe and the one command-line read are all it runs.
  expect(runs).toEqual(['probe', 'read'])
  expect(writes).toEqual([])
  expect(prompts).toEqual([])
})

// The kit's layering: a test's own `on('turn.step', ...)` is the bottom of the chain, beneath the plugin's hook (as its
// `tool.call` hooks are beneath the plugin's: the plugin's hook sees the request first and the test's hook receives what
// the plugin's `next(e)` passed down). A call's stream gives the bottom's return value through the iterator's final
// `{ done: true, value }` and through `stream.result`; CI showed `stream.result` read only after a finished `for await`
// settling to `undefined`, so `result` is taken before the loop starts, and the row asks for the value on either
// channel (a value on neither fails it).
test('the hook passes each request on unchanged: the bottom receives what was sent, and the result comes back as the bottom returned it', async ($, on) => {
  const { reached } = engine(on)
  await $.session.start(start)
  const sent = { turnId: 't1', index: 0, messageCount: 3, model: 'claude-opus-5-5', effort: 'low' }
  const stream = $.turn.step(sent as never)
  const settled = stream.result
  let step = await stream.next()
  while (step.done !== true) step = await stream.next()
  const bottom = { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: null, usage: null }
  // The request reached the bottom as it was sent: no field changed, none added.
  expect(reached).toEqual([sent])
  // And the plugin's hook was on the path: it kept the request's effort.
  expect(await ask($)).toContain('Effort: low (as of the last request)')
  // The result is the bottom's, on the iterator's return or on `result`.
  expect([step.value, await settled]).toContainEqual(bottom)
})

test('the tool is registered read-only', async ($, on) => {
  const { registered } = engine(on)
  await $.session.start(start)
  expect(registered.find(r => r.name === 'session_check')?.isReadOnly).toBe(true)
})

test('a process\'s --model is read once: later calls reuse it, and run no process', async ($, on) => {
  const { runs } = engine(on)
  await $.session.start(start)
  const first = await ask($)
  const second = await ask($)
  expect(second).toBe(first)
  expect(runs).toEqual(['probe', 'read'])
})

for (const flag of ['--model claude-opus-4-1@20250805', '--model Opus', '--model=Opus']) {
  test(`a --model of another shape is told from none, and its value is never shown: ${flag}`, async ($, on) => {
    engine(on, { read: readOf(`claude.exe ${flag}`) })
    await $.session.start(start)
    const said = await ask($)
    expect(said).toContain('Started with: a --model of another shape (not shown)')
    expect(said).not.toContain('Opus')
    expect(said).not.toContain('20250805')
    expect(said).not.toContain('no --model')
  })
}

test('a secret-shaped --model is off-shape: told from none, and no part of it is in the answer', async ($, on) => {
  engine(on, { read: readOf('"C:\\claude.exe" --resume x --model sk-ant-api03-AbC_dEf-0123456789') })
  await $.session.start(start)
  const said = await ask($)
  expect(said).toContain('Started with: a --model of another shape (not shown)')
  for (const part of ['sk-ant', 'api03', 'AbC', 'dEf', '0123456789']) expect(said).not.toContain(part)
})

test("a valid --model is named, and no other flag or its secret-shaped value reaches the answer", async ($, on) => {
  engine(on, { read: readOf('"C:\\claude.exe" --resume x --model sonnet --append-system-prompt "token=ghp_AbCdEf0123456789" --name ANTHROPIC_API_KEY') })
  await $.session.start(start)
  const said = await ask($)
  expect(said).toContain('Started with: --model sonnet')
  for (const part of ['ghp_', 'AbCdEf', '0123456789', 'token=', 'append-system-prompt', '--resume', '--name', 'ANTHROPIC_API_KEY']) expect(said).not.toContain(part)
})

test("a model read or an agent list that fails leaves the call answering: can't tell, with the rest standing", async ($, on) => {
  engine(on, { refused: ['model', 'agents'], agents: [{ id: 'a1', cwd: 'C:\\work\\wt' }] })
  await $.session.start(start)
  const main = await ask($)
  expect(main).toMatch(/^Model: can't tell \(/)
  expect(main).toContain(`Session id: ${ID}`)
  const sub = await ask($, 'a1')
  expect(sub).toContain("Model (this subagent's): can't tell (the engine names none for it)")
  expect(sub).toMatch(/\nEffort: can't tell \(/)
  expect(sub).toContain(`Session id: ${ID}`)
})

test('a --model after the first prompt separator is no flag: none', async ($, on) => {
  engine(on, { read: readOf('claude.exe --resume x -- please --model Opus') })
  await $.session.start(start)
  expect(await ask($)).toContain("Started with: no --model (the settings' default)")
})

test('a linked worktree: the repository line says it is the main working tree\'s root', async ($, on) => {
  engine(on, { repo: 'C:\\main\\repo' })
  await $.session.start(start)
  expect(await ask($)).toContain("\nRepository (the main working tree's root; this session works in a linked worktree, not in it): C:\\main\\repo\n")
})

test('a --model that names another model says the model now differs', async ($, on) => {
  engine(on, { model: 'claude-sonnet-5-5' })
  await $.session.start(start)
  const said = await ask($)
  expect(said).toContain('Model: claude-sonnet-5-5\nStarted with: --model claude-opus-5-5\n')
  expect(said).toContain('The model now differs from the one this session started with (--model claude-opus-5-5)')
})

test('an alias that the model now plainly holds is no difference; one it does not hold may differ', async ($, on) => {
  engine(on, { model: 'claude-opus-5-5[1m]', read: readOf('claude.exe --model=opus') })
  await $.session.start(start)
  const same = await ask($)
  expect(same).toContain('Started with: --model opus')
  expect(same).not.toContain('differ')
})

test('an alias the model now does not hold says it may differ, never that it differs', async ($, on) => {
  engine(on, { model: 'claude-sonnet-5-5', read: readOf('claude.exe --model opus') })
  await $.session.start(start)
  const said = await ask($)
  expect(said).toContain('The model now may differ from the one this session started with (--model opus)')
  expect(said).not.toContain('now differs')
})

test("a start with no --model says the settings' default, and no difference", async ($, on) => {
  engine(on, { read: readOf('"C:\\claude.exe" --resume 0f8fad5b') })
  await $.session.start(start)
  const said = await ask($)
  expect(said).toContain("Started with: no --model (the settings' default)")
  expect(said).not.toContain('differ')
})

test("a command line the read finds empty says the same: no --model", async ($, on) => {
  engine(on, { read: 'none\r\n' })
  await $.session.start(start)
  expect(await ask($)).toContain("Started with: no --model (the settings' default)")
})

test("a process that is gone says can't tell, and why", async ($, on) => {
  engine(on, { read: 'gone\r\n' })
  await $.session.start(start)
  expect(await ask($)).toContain("Started with: can't tell (its process is gone, or was started at another time)")
})

test("a failed probe says can't tell, and the rest of the answer stands", async ($, on) => {
  engine(on, { probe: 'fails' })
  await $.session.start(start)
  const said = await ask($)
  expect(said).toMatch(/Started with: can't tell \(the process probe failed: it exited 1/)
  expect(said).toContain('Model: claude-opus-5-5')
  expect(said).toContain(`Session id: ${ID}`)
})

test("off Windows the start can't be told, and no process is run", async ($, on) => {
  const { runs } = engine(on, { env: { LOCALAPPDATA: LOCAL } })
  await $.session.start(start)
  expect(await ask($)).toContain("Started with: can't tell (not Windows)")
  expect(runs).toEqual([])
})

test("an effort never seen says can't tell and why; a request that carried none says so", async ($, on) => {
  engine(on)
  await $.session.start(start)
  expect(await ask($)).toMatch(/\nEffort: can't tell \(it is known only from a request of the model's loop, and none has been seen since this plugin loaded\)\n/)
  await request($, { model: 'claude-opus-5-5' })
  expect(await ask($)).toContain('\nEffort: none was sent with the last request (the model takes none, or none is set)\n')
  await request($, { model: 'claude-opus-5-5', effort: 'xhigh' })
  expect(await ask($)).toContain('\nEffort: xhigh (as of the last request)\n')
})

test("a read the engine refuses says can't tell, and the other lines stand; no repository says none", async ($, on) => {
  engine(on, { refused: ['model', 'cwd', 'root'], repo: null })
  await $.session.start(start)
  const said = await ask($)
  expect(said).toMatch(/^Model: can't tell \(/)
  expect(said).toMatch(/\nWorking folder: can't tell \(/)
  expect(said).toMatch(/\nProject root: can't tell \(/)
  expect(said).toContain('\nRepository: none\n')
  expect(said).toContain(`\nSession id: ${ID}\n`)
  // With no model to compare, no difference is claimed.
  expect(said).not.toContain('differ')
})

test("a subagent's call answers with its own model, effort and folder, and the main loop's model beside it", async ($, on) => {
  const { runs } = engine(on, { model: 'claude-opus-5-5', agents: [{ id: 'a1', model: 'claude-haiku-5-5', effort: 'low', cwd: 'C:\\work\\wt', lastRequest: { at: 1, model: 'claude-haiku-5-5', effort: 'low' } }] })
  await $.session.start(start)
  await request($, { model: 'claude-opus-5-5', effort: 'high' })
  await request($, { model: 'claude-haiku-5-5', effort: 'medium', agentId: 'a1' })
  // The main loop's call reads the process once; the subagent's call reuses it.
  await ask($)
  expect(runs).toEqual(['probe', 'read'])

  // What the engine lists as sent with its last request wins over the hook's own view of it.
  expect(await ask($, 'a1')).toBe(
    [
      "Model (this subagent's): claude-haiku-5-5",
      "Main loop's model: claude-opus-5-5",
      'Started with: --model claude-opus-5-5',
      'Effort: low (as sent with its last request)',
      "Working folder (this subagent's): C:\\work\\wt",
      'Project root: C:\\work\\repo',
      'Repository: C:\\work\\repo',
      `Session id: ${ID}`,
      PWD,
    ].join('\n'),
  )
  // The main loop's own effort is not the subagent's.
  expect(await ask($)).toContain('Effort: high (as of the last request)')
  expect(runs).toEqual(['probe', 'read'])
})

test("a subagent's call before any read runs no process, and its effort falls back to the hook's last request", async ($, on) => {
  const { runs } = engine(on, { agents: [{ id: 'a1', model: 'claude-haiku-5-5', cwd: 'C:\\work\\wt' }] })
  await $.session.start(start)
  await request($, { model: 'claude-haiku-5-5', effort: 'medium', agentId: 'a1' })
  const said = await ask($, 'a1')
  expect(said).toContain("Started with: not read in a subagent's call; the main loop's session_check answer has it")
  expect(said).toContain('Effort: medium (as of the last request)')
  expect(runs).toEqual([])
})

test('startedWithOf tells a model, none, a --model of another shape, and what it cannot read', () => {
  expect(startedWithOf(readOf('claude.exe --model opus'))).toEqual({ model: 'opus' })
  expect(startedWithOf(readOf('claude.exe --resume x'))).toEqual({ model: undefined })
  expect(startedWithOf('none\r\n')).toEqual({ model: undefined })
  expect(startedWithOf(readOf('claude.exe --model Opus'))).toEqual({ model: undefined, offShape: true })
  expect(startedWithOf(readOf('claude.exe --model=claude-opus-4-1@20250805'))).toEqual({ model: undefined, offShape: true })
  // A --model after the lone `--` is the first prompt's text; one with no value is no flag.
  expect(startedWithOf(readOf('claude.exe -- --model Opus'))).toEqual({ model: undefined })
  expect(startedWithOf(readOf('claude.exe --model'))).toEqual({ model: undefined })
  expect(startedWithOf('gone\r\n')).toEqual({ why: 'its process is gone, or was started at another time' })
  expect('why' in startedWithOf('garbage')).toBe(true)
})

test("a subagent the engine doesn't list, and that made no request, says can't tell for its model and effort", async ($, on) => {
  engine(on)
  await $.session.start(start)
  const said = await ask($, 'ghost')
  expect(said).toContain("Model (this subagent's): can't tell (the engine names none for it)")
  expect(said).toContain("Effort: can't tell (")
  expect(said).not.toContain('differ')
})
