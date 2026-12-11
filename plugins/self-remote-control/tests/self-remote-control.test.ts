import { expect, mock, test } from 'claude-code/testing'
import type { On, RenderSurface } from 'claude-code'
import { confirmation, idleWords, notDoneLine, queuedLine, WHY_IDLE } from '../hooks/at-idle'

const TOOL = 'mcp__self-remote-control__remote_control'
const ENGINE = { plugin: 'engine', tier: 'core' } as const
const CONNECTED = 'Disconnect Remote Control'
const NOT_CONNECTED = 'Control this session from your phone or claude.ai/code'

type Options = {
  description?: string | null
  remoteControl?: string
  surfaces?: RenderSurface[]
  /** Commands the engine refuses. */
  refused?: readonly string[]
  /** A remote-control run while not connected doesn't connect. */
  failsToConnect?: boolean
  /** Why the engine drops a prompt a plugin submits; left out, it enters. */
  dropped?: string
  /**
   * The panel the remote-control command opens when it runs while connected: the person chooses Disconnect this
   * session there (`disconnects`); left out, no one chooses, and the session stays connected.
   */
  panel?: 'disconnects'
}

/**
 * The engine beneath the plugin. Its remote-control command, run while not connected, connects,
 * titled with its argument; run while connected, it opens its panel in the terminal, as the real one
 * does: the session stays connected unless the test's person chooses Disconnect this session there
 * (`panel`). Only `reconnect` runs it then. `rc` is what the command list shows for it (`description`
 * null: no such command in this session) and the title the app shows; `local` is the session's own
 * title, which /rename sets.
 */
function engine(on: On, { description = NOT_CONNECTED, remoteControl = 'false', surfaces = ['terminal'], refused = [], failsToConnect, dropped, panel }: Options = {}) {
  const commands: string[] = []
  const prompts: string[] = []
  const toasts: string[] = []
  const described: string[] = []
  /** Everything the plugin handed the engine, as JSON (the person's own prompts aside): where the no-leak test looks. */
  const seen: string[] = []
  /**
   * The person's prompts the test holds at the bottom (`hold`), by text, each entering or dropped when the test says, as
   * Claude Code holds one typed over a running turn until its own turn; and those it drops at once (`block`).
   */
  const plan = new Map<string, 'hold' | { drop: string }>()
  const held = new Map<string, (drop: string | undefined) => void>()
  const rc: { description: string | null; title?: string } = { description }
  const local: { title?: string } = {}
  /**
   * Reads the engine refuses, with why, while the test sets them: the attached surfaces, the command list, and the
   * session title kept in state (a step that throws).
   */
  const fails: { surfaces?: string; list?: string; title?: string } = {}
  const clock = mock.clock(on)
  const session = mock.session(on)
  on('state.get', (_, e, next) => (e.key === 'title' && fails.title !== undefined ? { deny: fails.title } : next(e)))
  on('state.set', (_, e, next) => (seen.push(JSON.stringify(e)), next(e)))
  on('ui.log', (_, e) => (seen.push(JSON.stringify(e)), { value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => (described.push(String(e.description)), { value: { tool: TOOL } }))
  on('ui.status', (_, e) => (seen.push(JSON.stringify(e)), { value: undefined }))
  on('ui.toast', (_, e) => {
    seen.push(JSON.stringify(e))
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('prompt.submit', async (_, e) => {
    const isPerson = e.origin.kind === 'composer' || e.origin.kind === 'bridge'
    if (!isPerson) seen.push(JSON.stringify(e))
    const planned = isPerson ? plan.get(e.text) : undefined
    if (planned === 'hold') {
      const drop = await new Promise<string | undefined>(resolve => held.set(e.text, resolve))
      if (drop !== undefined) return { drop }
    } else if (planned !== undefined) return { drop: planned.drop }
    if (!isPerson && dropped !== undefined) return { drop: dropped }
    prompts.push(e.text)
    return { text: e.text }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('classic.SessionStart', () => ({}))
  on('classic.UserPromptSubmit', () => ({}))
  on('classic.StopFailure', () => ({}))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('session.surfaces', () => (fails.surfaces === undefined ? { value: surfaces } : { deny: fails.surfaces }))
  on('config.list', () => ({
    value: [
      {
        key: 'remoteControl',
        label: 'Remote Control for all sessions',
        kind: 'choice',
        value: remoteControl,
        options: ['true', 'false', 'default'],
        provider: ENGINE,
        isLocked: false,
      },
    ],
  }))
  on('command.list', () =>
    fails.list !== undefined
      ? { deny: fails.list }
      : {
          value: [
            { name: 'compact', description: 'Clear conversation history but keep a summary in context', source: 'builtin' as const },
            ...(rc.description === null ? [] : [{ name: 'remote-control', description: rc.description, source: 'builtin' as const }]),
          ],
        },
  )
  on('command.run', (_, e, next) => {
    seen.push(JSON.stringify(e))
    commands.push(e.args === '' ? e.command : `${e.command} ${e.args}`)
    if (refused.includes(e.command)) return next(e)
    if (e.command === 'rename') local.title = e.args
    // Run while connected: its panel opens, and the person chooses Disconnect this session, when the test says so.
    if (e.command === 'remote-control' && rc.description === CONNECTED) {
      if (panel === 'disconnects') {
        rc.description = NOT_CONNECTED
        rc.title = undefined
      }
      return { text: '' }
    }
    if (e.command === 'remote-control' && rc.description !== CONNECTED && !failsToConnect) {
      rc.description = CONNECTED
      rc.title = e.args === '' ? undefined : e.args
    }
    return { text: '' }
  })
  /** Lets a held prompt enter, or drops it with `why`; the test then awaits its submit, the clock still. */
  const release = (text: string, why?: string) => {
    held.get(text)?.(why)
    held.delete(text)
  }
  return {
    commands,
    prompts,
    toasts,
    described,
    rc,
    local,
    fails,
    clock,
    session,
    seen,
    hold: (text: string) => void plan.set(text, 'hold'),
    block: (text: string, why: string) => void plan.set(text, { drop: why }),
    enter: (text: string) => release(text),
    drop: (text: string, why: string) => release(text, why),
  }
}

const start = { cwd: '/', surface: 'terminal', isInteractive: true } as const
const answered = { answer: 'done', durationMs: 1, isAborted: false, reason: 'answer' } as const

/** A prompt the person typed at the terminal (or, `bridge`, from the app): over the running turn `over`, else while idle. */
const typed = (text: string, over?: string, kind: 'composer' | 'bridge' = 'composer') => ({ text, wait: false, origin: { kind }, ...(over === undefined ? {} : { turnId: over }) })

const PLUGIN = 'self-remote-control'
/** An action's confirmation, saying what it did. */
const done = (what: string) => confirmation(PLUGIN, what)
/** An action's not-done line: what didn't run, and why. */
const notDone = (what: string, why: string) => notDoneLine(PLUGIN, what, why)
/** The not-done line an interrupted turn leaves as a note. */
const CANCELLED = "the turn didn't finish, so nothing ran"

const STALE_TOAST = 'Your message came after the Remote Control action was queued, so the model answers it before the resume.'
const STALE = "The person's message came after the Remote Control action was queued: answer it first."
/** The confirmation's turn when the person's message came after the arm: that message first, the resume only as asked. */
const staleSaid = (line: string, resume: string) => `${line} ${STALE} The resume you gave was: ${resume}`

test('status reports the connection, the title, the setting for all sessions and the attached clients', async ($, on) => {
  engine(on, { description: CONNECTED, remoteControl: 'false', surfaces: ['terminal'] })
  await $.session.start(start)

  const read = await $.tool.call({ tool: TOOL, action: 'status' })
  expect(read.result).toBe(
    'Remote Control: connected. Session title: not read yet (each prompt carries it). Remote Control for all sessions (/config remoteControl): false. Attached clients: terminal.',
  )
  await $.classic.UserPromptSubmit({ prompt: 'go', session_title: 'auth-refactor' })
  expect((await $.tool.call({ tool: TOOL, action: 'status' })).result).toMatch(/ Session title: "auth-refactor"\. /)
  await $.classic.UserPromptSubmit({ prompt: 'go on' })
  expect((await $.tool.call({ tool: TOOL, action: 'status' })).result).toMatch(/ Session title: none, /)
})

test('status says so when the reading is not one it knows, or there is no command', async ($, on) => {
  const { rc } = engine(on, { description: 'Something new' })
  await $.session.start(start)

  expect((await $.tool.call({ tool: TOOL, action: 'status' })).result).toMatch(/^Remote Control: unknown \(the remote-control command reads "Something new"\)\./)
  rc.description = null
  expect((await $.tool.call({ tool: TOOL, action: 'status' })).result).toMatch(/^Remote Control: unavailable in this session/)
})

test('connect runs the command once the turn ends, when not connected, and confirms it took', async ($, on) => {
  const { commands, toasts, prompts, clock, session } = engine(on)
  await $.session.start(start)

  const queued = await $.tool.call({ tool: TOOL, action: 'connect' })
  // One line: what is queued and the exact confirmation to wait for, then the one fact that varies (no title).
  expect(queued.result).toBe(
    `${queuedLine('Remote Control connect, with no name, after this turn', done('connected'))} The session has no title, so the app titles it from its conversation or a generated name: to title it, call rename too.`,
  )
  expect(commands).toEqual([])

  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(1000)
  expect(commands).toEqual(['remote-control'])
  expect(prompts).toEqual([])
  await clock.advance(3000)
  expect(toasts).toContain('Remote Control connected.')
  // The confirmation starts a turn of its own, with no resume asked for too.
  expect(prompts).toEqual(['self-remote-control: connected. You may continue.'])
  expect(session.appended()).toEqual([])
})

test('connect with a name connects under that name', async ($, on) => {
  const { commands, toasts, prompts, rc, clock } = engine(on)
  await $.session.start(start)
  await $.classic.UserPromptSubmit({ prompt: 'go', session_title: 'old title' })

  const queued = await $.tool.call({ tool: TOOL, action: 'connect', name: '  billing export  ' })
  expect(queued.result).toBe('Queued: Remote Control connect as "billing export" after this turn. Go idle until «self-remote-control: connected as "billing export". You may continue.».')
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual(['remote-control billing export'])
  expect(rc.title).toBe('billing export')
  expect(toasts).toContain('Remote Control connected as "billing export".')
  expect(prompts).toEqual([done('connected as "billing export"')])
})

test('connect without a name takes the session title, as the last prompt carried it', async ($, on) => {
  const { commands, prompts, rc, clock } = engine(on)
  await $.session.start(start)
  await $.classic.SessionStart({ source: 'resume', session_title: 'auth-refactor' })

  const queued = await $.tool.call({ tool: TOOL, action: 'connect' })
  expect(queued.result).toBe(queuedLine('Remote Control connect as "auth-refactor" (the session\'s title) after this turn', done('connected as "auth-refactor"')))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual(['remote-control auth-refactor'])
  expect(rc.title).toBe('auth-refactor')
  expect(prompts).toEqual([done('connected as "auth-refactor"')])
})

test('a prompt that carries no title clears it, and connect runs bare', async ($, on) => {
  const { commands, rc, clock } = engine(on)
  await $.session.start(start)
  await $.classic.SessionStart({ source: 'startup', session_title: 'old title' })
  await $.classic.UserPromptSubmit({ prompt: 'go' })

  await $.tool.call({ tool: TOOL, action: 'connect' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual(['remote-control'])
  expect(rc.title).toBeUndefined()
})

test("a subagent's prompt doesn't set the session title", async ($, on) => {
  const { commands, clock } = engine(on)
  await $.session.start(start)
  await $.classic.UserPromptSubmit({ prompt: 'go', session_title: 'main title' })
  await $.classic.UserPromptSubmit({ prompt: 'sub', agent_id: 'a1' })

  await $.tool.call({ tool: TOOL, action: 'connect' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual(['remote-control main title'])
})

test('connect never runs the command while connected', async ($, on) => {
  const { commands, rc, clock } = engine(on, { description: CONNECTED })
  await $.session.start(start)

  // Nothing queued, so nothing to wait for: the answer says so, and names no confirmation.
  const already = await $.tool.call({ tool: TOOL, action: 'connect' })
  expect(already.result).toBe('Remote Control is already connected; nothing is queued.')
  const named = await $.tool.call({ tool: TOOL, action: 'connect', name: 'billing export' })
  expect(named.result).toBe('Remote Control is already connected; nothing is queued. To title it "billing export", call rename.')
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual([])
  expect(rc.description).toBe(CONNECTED)
})

test('connect checks again at the turn end, and runs nothing if it connected meanwhile', async ($, on) => {
  const { commands, toasts, prompts, rc, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'connect' })
  rc.description = CONNECTED
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual([])
  expect(rc.description).toBe(CONNECTED)
  expect(toasts).toContain('Remote Control was already connected; nothing ran.')
  expect(prompts).toEqual([notDone('not connected', 'Remote Control was already connected, so nothing ran')])
})

test('connect refuses a reading it does not recognise, and when there is no command', async ($, on) => {
  const { commands, rc, clock } = engine(on, { description: 'Remote Control (beta)' })
  await $.session.start(start)

  const unknown = await $.tool.call({ tool: TOOL, action: 'connect' })
  expect(unknown.deny).toMatch(/doesn't recognise/)
  rc.description = null
  const missing = await $.tool.call({ tool: TOOL, action: 'connect' })
  expect(missing.deny).toMatch(/no remote-control command/)
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual([])
})

test('a reading that turns unknown by the turn end runs nothing, and its not-done line starts a turn', async ($, on) => {
  const { commands, toasts, prompts, rc, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'connect' })
  rc.description = 'Remote Control (beta)'
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual([])
  expect(toasts.some(t => t.startsWith('Remote Control not connected:'))).toBe(true)
  expect(prompts).toEqual([
    notDone(
      'not connected',
      `Can't tell whether Remote Control is connected: the remote-control command reads "Remote Control (beta)", which this plugin doesn't recognise. Run while connected, that command opens its panel and waits for the user, so it isn't run.`,
    ),
  ])
})

test('an interrupted turn cancels a queued connect, and its not-done line goes as a note, never a turn', async ($, on) => {
  const { commands, toasts, prompts, clock, session } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'connect' })
  await $.turn.complete({ ...answered, turnId: 't1', isAborted: true, reason: 'aborted' })
  await clock.advance(5000)
  expect(commands).toEqual([])
  expect(toasts.some(t => /cancelled/.test(t))).toBe(true)
  expect(prompts).toEqual([])
  expect(JSON.stringify(session.appended())).toContain(JSON.stringify(notDone('not connected', CANCELLED)))
})

test('a refused command is told to the person, and its not-done line starts a turn', async ($, on) => {
  const { toasts, prompts, clock } = engine(on, { refused: ['remote-control'] })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'connect' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(toasts.some(t => t.startsWith("Remote Control didn't connect:"))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-remote-control: not connected \(.+\)\. You may continue\.$/)
})

test('a subagent is refused', async ($, on) => {
  const { commands, clock } = engine(on)
  await $.session.start(start)

  expect((await $.tool.call({ tool: TOOL, action: 'status', agentId: 'a1' })).deny).toMatch(/subagent/)
  expect((await $.tool.call({ tool: TOOL, action: 'connect', agentId: 'a1' })).deny).toMatch(/subagent/)
  expect((await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export', agentId: 'a1' })).deny).toMatch(/subagent/)
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual([])
})

test('rename while connected runs /rename only, and confirms it', async ($, on) => {
  const { commands, toasts, prompts, rc, local, clock } = engine(on, { description: CONNECTED })
  await $.session.start(start)

  const queued = await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export' })
  expect(queued.result).toBe('Queued: rename to "billing export" after this turn. Go idle until «self-remote-control: renamed to "billing export". You may continue.».')
  expect(commands).toEqual([])
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(20000)
  expect(commands).toEqual(['rename billing export'])
  expect(local.title).toBe('billing export')
  expect(rc.description).toBe(CONNECTED)
  expect(toasts).toContain('Session renamed "billing export".')
  expect(prompts).toEqual([done('renamed to "billing export"')])
})

test('rename while not connected only renames, and does not connect', async ($, on) => {
  const { commands, toasts, rc, local, clock } = engine(on)
  await $.session.start(start)

  const queued = await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export' })
  expect(queued.result).toBe(queuedLine('rename to "billing export" after this turn', done('renamed to "billing export"')))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(20000)
  expect(commands).toEqual(['rename billing export'])
  expect(local.title).toBe('billing export')
  expect(rc.description).toBe(NOT_CONNECTED)
  expect(toasts).toContain('Session renamed "billing export".')
})

test('rename and connect in one turn rename, then connect under the new name, confirmed in one message', async ($, on) => {
  const { commands, rc, toasts, prompts, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export' })
  const connect = await $.tool.call({ tool: TOOL, action: 'connect' })
  const both = done('renamed to "billing export" and connected as "billing export"')
  expect(connect.result).toBe(queuedLine('rename to "billing export", then Remote Control connect as "billing export", after this turn', both))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(20000)
  expect(commands).toEqual(['rename billing export', 'remote-control billing export'])
  expect(rc.title).toBe('billing export')
  expect(toasts).toContain('Session renamed "billing export". Remote Control connected as "billing export".')
  expect(prompts).toEqual([both])
})

test('a refused rename runs nothing else, and its not-done line says so', async ($, on) => {
  const { commands, toasts, prompts, rc, clock } = engine(on, { refused: ['rename'] })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export' })
  await $.tool.call({ tool: TOOL, action: 'connect' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(20000)
  expect(commands).toEqual(['rename billing export'])
  expect(rc.description).toBe(NOT_CONNECTED)
  expect(toasts.some(t => t.startsWith('Session not renamed:'))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-remote-control: not renamed \(.+; nothing else ran, the Remote Control connect included\)\. You may continue\.$/)
})

test('rename needs a name on one line, within what /rename keeps', async ($, on) => {
  const { commands, clock } = engine(on, { description: CONNECTED })
  await $.session.start(start)

  expect((await $.tool.call({ tool: TOOL, action: 'rename' })).deny).toMatch(/`rename` needs `name`/)
  expect((await $.tool.call({ tool: TOOL, action: 'rename', name: '   ' })).deny).toMatch(/`rename` needs `name`/)
  expect((await $.tool.call({ tool: TOOL, action: 'rename', name: 'two\nlines' })).deny).toMatch(/one line/)
  expect((await $.tool.call({ tool: TOOL, action: 'rename', name: 'x'.repeat(201) })).deny).toMatch(/at most 200 characters/)
  expect((await $.tool.call({ tool: TOOL, action: 'connect', name: 'two\nlines' })).deny).toMatch(/one line/)
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(20000)
  expect(commands).toEqual([])
})

test('an interrupted turn cancels a queued rename, and its not-done line goes as a note', async ($, on) => {
  const { commands, toasts, prompts, clock, session } = engine(on, { description: CONNECTED })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export' })
  await $.turn.complete({ ...answered, turnId: 't1', isAborted: true, reason: 'aborted' })
  await clock.advance(20000)
  expect(commands).toEqual([])
  expect(toasts).toContain("Remote Control rename cancelled: the turn didn't finish.")
  expect(prompts).toEqual([])
  expect(JSON.stringify(session.appended())).toContain(JSON.stringify(notDone('not renamed', CANCELLED)))
})

test('with resume, the next turn starts with the confirmation and the resume after it, and the model gets no note', async ($, on) => {
  const { commands, prompts, toasts, clock, session } = engine(on)
  await $.session.start(start)

  const queued = await $.tool.call({ tool: TOOL, action: 'connect', name: 'billing export', resume: ' Tell the owner it is reachable. ' })
  // The resume isn't said back: the answer names only what is queued and the confirmation.
  expect(queued.result).toBe(queuedLine('Remote Control connect as "billing export" after this turn', done('connected as "billing export"')))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual(['remote-control billing export'])
  expect(toasts).toContain('Remote Control connected as "billing export".')
  expect(prompts).toEqual(['self-remote-control: connected as "billing export". You may continue. Resume: Tell the owner it is reachable.'])
  expect(session.appended()).toEqual([])
})

test('with resume, a rename starts the next turn with its confirmation', async ($, on) => {
  const { commands, prompts, clock } = engine(on, { description: CONNECTED })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export', resume: 'Carry on with the export.' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(20000)
  expect(commands).toEqual(['rename billing export'])
  expect(prompts).toEqual([`${done('renamed to "billing export"')} Resume: Carry on with the export.`])
})

test('with resume, a connect that does not take starts a turn with its not-done line, the resume after it', async ($, on) => {
  const { commands, prompts, toasts, rc, clock, session } = engine(on, { failsToConnect: true })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'connect', name: 'billing export', resume: 'Tell the owner how it went.' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(20000)
  expect(commands).toEqual(['remote-control billing export'])
  expect(rc.description).toBe(NOT_CONNECTED)
  expect(toasts).toContain('Remote Control: the command ran, but the session does not read as connected yet.')
  expect(prompts).toEqual([
    'self-remote-control: not connected (the remote-control command ran, but this session did not read as connected a few seconds later; check with remote_control status). You may continue. Resume: Tell the owner how it went.',
  ])
  expect(session.appended()).toEqual([])
})

test('a turn the engine drops falls back to the same words as a note', async ($, on) => {
  const { prompts, toasts, clock, session } = engine(on, { failsToConnect: true, dropped: 'a Stop hook blocked it' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'connect', name: 'billing export', resume: 'Tell the owner how it went.' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(20000)
  expect(prompts).toEqual([])
  expect(toasts).toContain('Not sent as a new turn: a Stop hook blocked it. The model reads it as a note on its next turn.')
  const said = notDone('not connected', 'the remote-control command ran, but this session did not read as connected a few seconds later; check with remote_control status')
  expect(JSON.stringify(session.appended())).toContain(JSON.stringify(`${said} Resume: Tell the owner how it went.`))
})

test('rename and connect in one turn keep the resume either one gave', async ($, on) => {
  const { prompts, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'connect', resume: 'Go on.' })
  const rename = await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export' })
  const both = done('renamed to "billing export" and connected as "billing export"')
  expect(rename.result).toBe(queuedLine('rename to "billing export", then Remote Control connect as "billing export", after this turn', both))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(20000)
  expect(prompts).toEqual([`${both} Resume: Go on.`])
})

test('an interrupted turn cancels the resume with what it queued: the note carries no resume', async ($, on) => {
  const { commands, prompts, clock, session } = engine(on, { description: CONNECTED })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export', resume: 'Go on.' })
  await $.turn.complete({ ...answered, turnId: 't1', isAborted: true, reason: 'aborted' })
  await clock.advance(20000)
  expect(commands).toEqual([])
  expect(prompts).toEqual([])
  expect(JSON.stringify(session.appended())).toContain(JSON.stringify(notDone('not renamed', CANCELLED)))
  expect(JSON.stringify(session.appended())).not.toContain('Go on.')
})

test("the owner's A: a rename starts the moment the turn's end returns, with no half-second beat", async ($, on) => {
  const { commands, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  expect(commands).toEqual([])
  await clock.advance(1)
  expect(commands).toHaveLength(1)
})

test('the description ends with the one instruction, naming the three confirmations; the old idle paragraph is gone', async ($, on) => {
  const { described } = engine(on)
  await $.session.start(start)
  const said = described.join(' ')
  const confirmed = ['connected as "<name>"', 'reconnected as "<name>"', 'renamed to "<name>"'].map(done).join('» or «')
  expect(said.endsWith(idleWords(confirmed))).toBe(true)
  expect(said).toContain(
    'Go idle and end every turn until you see «self-remote-control: connected as "<name>". You may continue.» or «self-remote-control: reconnected as "<name>". You may continue.» or «self-remote-control: renamed to "<name>". You may continue.» confirming it.',
  )
  expect(said).not.toContain('go idle at once')
  expect(said).not.toContain(WHY_IDLE)
})

test("the person's turn after a rename was queued, before it ran: the rename runs, and its confirmation's turn says to answer that message first", async ($, on) => {
  const { commands, prompts, toasts, session, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export', resume: 'Carry on with X.' })
  await $.prompt.submit(typed("stop, don't do X", 't1'))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await $.turn.start({ text: "stop, don't do X", turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(commands).toEqual(['rename billing export'])
  // The session idled on the person's message, waiting: the confirmation still starts a turn, never under `Resume:`.
  expect(prompts).toContain(staleSaid(done('renamed to "billing export"'), 'Carry on with X.'))
  expect(prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(toasts).toContain(STALE_TOAST)
  expect(session.appended()).toEqual([])
})

test("the person's turn after a connect was queued, before it ran: it connects, and its confirmation's turn says to answer that message first", async ($, on) => {
  const { commands, prompts, toasts, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'connect', name: 'billing export', resume: 'Carry on with X.' })
  await $.prompt.submit(typed("stop, don't do X", 't1'))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await $.turn.start({ text: "stop, don't do X", turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(5000)
  expect(commands).toEqual(['remote-control billing export'])
  expect(prompts).toContain(staleSaid(done('connected as "billing export"'), 'Carry on with X.'))
  expect(prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(toasts).toContain(STALE_TOAST)
})

test("the person's turn first, with no resume given: the confirmation's turn still says to answer that message first", async ($, on) => {
  const { prompts, toasts, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export' })
  await $.prompt.submit(typed('what are you doing?', 't1'))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await $.turn.start({ text: 'what are you doing?', turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(prompts).toContain(`${done('renamed to "billing export"')} ${STALE}`)
  expect(toasts).not.toContain(STALE_TOAST)
})

test("a task's notification turn first, not the person's: a rename's resume still follows its confirmation", async ($, on) => {
  const { prompts, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export', resume: 'Run the tests.' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  const note = '<task-notification>The tests finished: 3 failed.</task-notification>'
  await $.prompt.submit({ text: note, wait: false, origin: { kind: 'task-notification' } })
  await $.turn.start({ text: note, turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(prompts.filter(p => p.includes('Run the tests.'))).toEqual([`${done('renamed to "billing export"')} Resume: Run the tests.`])
})

test("two renames armed one after the other, the person's turn between them: the first's turn puts that message first, the second's resume follows its confirmation", async ($, on) => {
  const { prompts, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export', resume: 'First resume.' })
  await $.prompt.submit(typed("stop, don't do X", 't1'))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await $.turn.start({ text: "stop, don't do X", turnId: 't2' })
  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export two', resume: 'Second resume.' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(prompts).toContain(staleSaid(done('renamed to "billing export"'), 'First resume.'))
  expect(prompts.some(p => p.includes('Resume: First resume.'))).toBe(false)
  expect(prompts.filter(p => p.includes('Resume: Second resume.'))).toEqual([`${done('renamed to "billing export two"')} Resume: Second resume.`])
})

// reconnect: for a session connected under the wrong title. Its two steps, the disconnect (the panel the command opens
// while connected, where the person chooses Disconnect this session) and then the connect titled `name`, and its refusals.

test('reconnect: once the turn ends it opens the panel, and once the person disconnects it connects again titled name', async ($, on) => {
  const { commands, toasts, prompts, rc, clock } = engine(on, { description: CONNECTED, panel: 'disconnects' })
  rc.title = 'claude-host-quiet-river'
  await $.session.start(start)

  const queued = await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })
  expect(queued.deny).toBeUndefined()
  expect(queued.result).toBe('Queued: Remote Control reconnect as "lane-x" after this turn. Go idle until «self-remote-control: reconnected as "lane-x". You may continue.».')
  expect(commands).toEqual([])

  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(1)
  // The first step: the command bare, while connected, which opens the panel; and what to choose there.
  expect(commands).toEqual(['remote-control'])
  expect(toasts).toContain('Remote Control reconnect: choose "Disconnect this session" in the Remote Control panel in the terminal; the session then connects again as "lane-x".')
  expect(rc.description).toBe(NOT_CONNECTED)
  // The second: once it reads not connected, the connect titled with the name.
  await clock.advance(2000)
  expect(commands).toEqual(['remote-control', 'remote-control lane-x'])
  await clock.advance(3000)
  expect(rc.description).toBe(CONNECTED)
  expect(rc.title).toBe('lane-x')
  expect(toasts).toContain('Remote Control disconnected. Remote Control connected as "lane-x".')
  expect(prompts).toEqual([done('reconnected as "lane-x"')])
})

test('reconnect with no one choosing Disconnect: still connected 60 seconds on, nothing more runs, and the person and the model are told', async ($, on) => {
  const { commands, toasts, prompts, rc, clock } = engine(on, { description: CONNECTED })
  rc.title = 'claude-host-quiet-river'
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x', resume: 'Tell the owner how it went.' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(1)
  expect(commands).toEqual(['remote-control'])
  await clock.advance(58_000)
  expect(toasts.some(t => t.startsWith('Remote Control not reconnected:'))).toBe(false)
  await clock.advance(2_000)
  expect(commands).toEqual(['remote-control'])
  expect(rc.description).toBe(CONNECTED)
  expect(rc.title).toBe('claude-host-quiet-river')
  expect(toasts.some(t => t.startsWith('Remote Control not reconnected: it still reads connected 60 seconds on: Disconnect this session wasn\'t chosen in its panel'))).toBe(true)
  // Its not-done line starts a turn, the resume after it.
  expect(prompts.filter(p => p.startsWith('self-remote-control: not reconnected (it still reads connected 60 seconds on') && p.endsWith('). You may continue. Resume: Tell the owner how it went.'))).toHaveLength(1)
  // The lock went back: a connect queued later takes it.
  rc.description = NOT_CONNECTED
  await $.tool.call({ tool: TOOL, action: 'connect', name: 'lane-x' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(5000)
  expect(commands).toEqual(['remote-control', 'remote-control lane-x'])
})

test('reconnect refuses: no name, a name not of the session-name shape, not connected now (use connect), an unknown reading, no command, a subagent', async ($, on) => {
  const { commands, rc, clock } = engine(on, { description: CONNECTED, panel: 'disconnects' })
  await $.session.start(start)

  expect((await $.tool.call({ tool: TOOL, action: 'reconnect' })).deny).toMatch(/^`reconnect` needs `name`: the session name/)
  expect((await $.tool.call({ tool: TOOL, action: 'reconnect', name: '   ' })).deny).toMatch(/^`reconnect` needs `name`/)
  for (const name of ['Lane X', 'billing export', 'lane_x', '-lane', 'LANE', 'a'.repeat(41), 'two\nlines']) {
    expect([name, (await $.tool.call({ tool: TOOL, action: 'reconnect', name })).deny]).toEqual([name, expect.stringMatching(/^`reconnect` takes a session name, lowercase letters, digits and hyphens/)])
  }
  expect((await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x', agentId: 'a1' })).deny).toMatch(/subagent/)
  rc.description = NOT_CONNECTED
  expect((await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })).deny).toBe('Remote Control isn\'t connected now, so there is nothing to reconnect: use `connect` with `name` "lane-x".')
  rc.description = 'Remote Control (beta)'
  expect((await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })).deny).toMatch(/doesn't recognise/)
  rc.description = null
  expect((await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })).deny).toMatch(/no remote-control command/)
  // Nothing was queued: the turn's end runs nothing.
  rc.description = CONNECTED
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(70_000)
  expect(commands).toEqual([])
})

test('rename and reconnect in one turn: the rename, then the panel, then the connect under the new name, confirmed in one message', async ($, on) => {
  const { commands, toasts, prompts, rc, local, clock } = engine(on, { description: CONNECTED, panel: 'disconnects' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'rename', name: 'lane-x' })
  const queued = await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })
  const both = done('renamed to "lane-x" and reconnected as "lane-x"')
  expect(queued.result).toBe(queuedLine('rename to "lane-x", then Remote Control reconnect as "lane-x", after this turn', both))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(2001)
  await clock.advance(3000)
  expect(commands).toEqual(['rename lane-x', 'remote-control', 'remote-control lane-x'])
  expect(local.title).toBe('lane-x')
  expect(rc.title).toBe('lane-x')
  expect(toasts).toContain('Session renamed "lane-x". Remote Control disconnected. Remote Control connected as "lane-x".')
  expect(prompts).toEqual([both])
})

test('a reconnect that finds the session no longer connected runs only the connect, and its confirmation stands, saying so', async ($, on) => {
  const { commands, prompts, rc, clock } = engine(on, { description: CONNECTED, panel: 'disconnects' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })
  rc.description = NOT_CONNECTED
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual(['remote-control lane-x'])
  expect(prompts).toEqual([`${done('reconnected as "lane-x"')} Remote Control was not connected any more, so only the connect ran.`])
})

test('a reconnect whose panel command is refused: nothing more runs, and its not-done line starts a turn', async ($, on) => {
  const { commands, toasts, prompts, rc, clock } = engine(on, { description: CONNECTED, refused: ['remote-control'] })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(2001)
  expect(commands).toEqual(['remote-control'])
  expect(rc.description).toBe(CONNECTED)
  expect(toasts.some(t => t.startsWith('Remote Control not reconnected: the command that opens its panel was refused'))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-remote-control: not reconnected \(the command that opens its panel was refused \(.+\); Remote Control is still connected\)\. You may continue\.$/)
})

// The panel is Claude Code's terminal's: in VS Code and the Desktop app /remote-control while connected disconnects at once.
for (const surfaces of [['vscode'], ['desktop'], ['desktop', 'mobile'], []] as RenderSurface[][]) {
  test(`reconnect refuses where Claude Code's terminal doesn't draw the session (${surfaces.length === 0 ? 'no surface' : surfaces.join(', ')}): there /remote-control disconnects at once, with no choice`, async ($, on) => {
    const { commands, clock } = engine(on, { description: CONNECTED, panel: 'disconnects', surfaces })
    await $.session.start(start)
    const denied = await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })
    expect(denied.deny).toBe(
      `\`reconnect\` runs only where Claude Code's terminal draws the session (this one: ${surfaces.length === 0 ? 'no surface' : surfaces.join(', ')}). Elsewhere (VS Code, the Desktop app) /remote-control while connected disconnects at once, with no panel and no choice, and VS Code's takes no name, so reconnect isn't offered there: use rename, or disconnect and connect there yourself.`,
    )
    await $.turn.complete({ ...answered, turnId: 't1' })
    await clock.advance(70_000)
    expect(commands).toEqual([])
  })
}

test('reconnect in the terminal with a phone attached runs; one no longer drawn there by its turn end runs nothing, and says why', async ($, on) => {
  const shown: RenderSurface[] = ['terminal', 'mobile']
  const { commands, toasts, rc, clock } = engine(on, { description: CONNECTED, panel: 'disconnects', surfaces: shown })
  await $.session.start(start)
  expect((await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })).deny).toBeUndefined()
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(2001)
  await clock.advance(3000)
  expect(commands).toEqual(['remote-control', 'remote-control lane-x'])
  // The terminal read again right before the command: gone by then, nothing runs.
  expect((await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-y' })).deny).toBeUndefined()
  shown.splice(0, shown.length, 'vscode')
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(70_000)
  expect(commands).toEqual(['remote-control', 'remote-control lane-x'])
  expect(rc.description).toBe(CONNECTED)
  expect(toasts.some(t => t.startsWith("Remote Control not reconnected: `reconnect` runs only where Claude Code's terminal draws the session (this one: vscode)"))).toBe(true)
})

// A read that fails under the Remote Control lock refuses like any other: the lock goes back at once, never left to go
// stale, and the person and the model are told why.

/**
 * A read the engine refuses, as it reaches the plugin: the engine words the error with the plugin's name and the call
 * before the refusal's own words.
 */
const engineRefused = (call: string, said: string) => `self-remote-control: ${call}: ${said}`

test("a reconnect whose surfaces can't be read: refused at the call, and at its turn's end nothing runs, the lock goes back at once, and it says why", async ($, on) => {
  const { commands, toasts, prompts, rc, clock, fails } = engine(on, { description: CONNECTED, panel: 'disconnects' })
  await $.session.start(start)
  const unserved = 'the surfaces are not served here'
  const unread = `\`reconnect\` runs only where Claude Code's terminal draws the session, and where this one is drawn couldn't be read (${engineRefused('$.session.surfaces', unserved)}), so reconnect isn't run.`
  fails.surfaces = unserved
  expect((await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })).deny).toBe(unread)
  // Read at the call, then unread right before the command.
  fails.surfaces = undefined
  expect((await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })).deny).toBeUndefined()
  fails.surfaces = unserved
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(2001)
  expect(commands).toEqual([])
  expect(rc.description).toBe(CONNECTED)
  expect(toasts).toContain(`Remote Control not reconnected: ${unread}`)
  expect(prompts).toEqual([notDone('not reconnected', unread)])
  // The lock went back at once: a connect queued next takes it, well inside the 90 s a held lock stays fresh.
  fails.surfaces = undefined
  rc.description = NOT_CONNECTED
  await $.tool.call({ tool: TOOL, action: 'connect', name: 'lane-x' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(5000)
  expect(commands).toEqual(['remote-control lane-x'])
  expect(rc.title).toBe('lane-x')
})

test("a reconnect whose reading fails at its turn's end: nothing runs, the lock goes back at once, and it says why", async ($, on) => {
  const { commands, toasts, prompts, rc, clock, fails } = engine(on, { description: CONNECTED, panel: 'disconnects' })
  await $.session.start(start)
  expect((await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })).deny).toBeUndefined()
  const unserved = 'the command list is not served here'
  fails.list = unserved
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(2001)
  expect(commands).toEqual([])
  expect(rc.description).toBe(CONNECTED)
  const unknown = `Can't tell whether Remote Control is connected: the remote-control command reads "no reading: ${engineRefused('$.command.list', unserved)}", which this plugin doesn't recognise. Run while connected, that command opens its panel and waits for the user, so it isn't run.`
  expect(toasts).toContain(`Remote Control not reconnected: ${unknown}`)
  expect(prompts).toEqual([notDone('not reconnected', unknown)])
  // The lock went back at once: a connect queued next takes it.
  fails.list = undefined
  rc.description = NOT_CONNECTED
  await $.tool.call({ tool: TOOL, action: 'connect', name: 'lane-x' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(5000)
  expect(commands).toEqual(['remote-control lane-x'])
  expect(rc.title).toBe('lane-x')
})

test('a rename after a reconnect in the same turn is refused: the reconnect keeps the name it was given, and nothing is renamed', async ($, on) => {
  const { commands, rc, local, clock } = engine(on, { description: CONNECTED, panel: 'disconnects' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })
  const rename = await $.tool.call({ tool: TOOL, action: 'rename', name: 'Auth refactor' })
  expect(rename.deny).toBe(
    "A reconnect is queued this turn, as \"lane-x\": a rename now would change the name it connects under. Call rename first and reconnect after it (the session is then renamed to the reconnect's name), or rename in a later turn.",
  )
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(2001)
  await clock.advance(3000)
  expect(commands).toEqual(['remote-control', 'remote-control lane-x'])
  expect(rc.title).toBe('lane-x')
  expect(local.title).toBeUndefined()
})

test('an interrupted turn cancels a queued reconnect, and its not-done line goes as a note', async ($, on) => {
  const { commands, toasts, prompts, clock, session } = engine(on, { description: CONNECTED, panel: 'disconnects' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x' })
  await $.turn.complete({ ...answered, turnId: 't1', isAborted: true, reason: 'aborted' })
  await clock.advance(70_000)
  expect(commands).toEqual([])
  expect(toasts).toContain("Remote Control reconnect cancelled: the turn didn't finish.")
  expect(prompts).toEqual([])
  expect(JSON.stringify(session.appended())).toContain(JSON.stringify(notDone('not reconnected', CANCELLED)))
})

test('L1: a step that throws before its report sends the not-done line, the resume after it, and nothing more runs', async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'connect', resume: 'Tell the owner.' })
  // The connect reads the session's title as it starts: that read now fails, and the step throws.
  w.fails.title = 'the store is unavailable'
  await $.turn.complete({ ...answered, turnId: 't1' })
  await w.clock.advance(10_000)
  expect(w.commands).toEqual([])
  expect(w.prompts).toHaveLength(1)
  expect(w.prompts[0]).toMatch(/^self-remote-control: not connected \(it failed: .*the store is unavailable.*\)\. You may continue\. Resume: Tell the owner\.$/)
  expect(w.toasts.some(t => t.startsWith('Remote Control connect failed:'))).toBe(true)
})

test('M4: a plugin reload between the arm and the run loses the action: the next start sends its not-done line, and the old timer runs nothing', async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export', resume: 'Go on.' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  // The module the reload starts: its start finds the owed line, and sends it.
  await $.session.start(start)
  await w.clock.settle()
  await w.clock.advance(10_000)
  expect(w.commands).toEqual([])
  expect(w.prompts).toEqual([notDone('not renamed', 'the plugins reloaded before it ran')])
  // Sent once: a later start finds nothing owed.
  await $.session.start(start)
  await w.clock.settle()
  await w.clock.advance(10_000)
  expect(w.prompts).toHaveLength(1)
})

test('M4: a plugin reload while a reconnect waits for the panel: the next start says so, and the old looks stop and give the lock back', async ($, on) => {
  const w = engine(on, { description: CONNECTED })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'reconnect', name: 'lane-x', resume: 'Tell the owner.' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await w.clock.advance(1)
  expect(w.commands).toEqual(['remote-control'])
  await $.session.start(start)
  await w.clock.settle()
  await w.clock.advance(70_000)
  expect(w.prompts).toEqual([
    notDone('not reconnected', "the plugins reloaded while it waited for Disconnect this session in the Remote Control panel, so it won't connect again on its own; check with remote_control status"),
  ])
  // The lock went back: a connect queued later takes it.
  w.rc.description = NOT_CONNECTED
  await $.tool.call({ tool: TOOL, action: 'connect', name: 'lane-x' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await w.clock.advance(5000)
  expect(w.commands).toEqual(['remote-control', 'remote-control lane-x'])
})

test('M4: an action that reports before any reload leaves nothing owed: a later start sends nothing', async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'rename', name: 'billing export' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await w.clock.advance(1000)
  expect(w.prompts).toEqual([done('renamed to "billing export"')])
  await $.session.start(start)
  await w.clock.settle()
  await w.clock.advance(1000)
  expect(w.prompts).toHaveLength(1)
})

test('connect still never runs the command while connected, and the description says reconnect alone opens the panel', async ($, on) => {
  const { commands, described, clock } = engine(on, { description: CONNECTED, panel: 'disconnects' })
  await $.session.start(start)
  expect((await $.tool.call({ tool: TOOL, action: 'connect', name: 'lane-x' })).result).toMatch(/^Remote Control is already connected; nothing is queued\./)
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(5000)
  expect(commands).toEqual([])
  expect(described.join(' ')).toContain("Only `reconnect` runs /remote-control while connected, to open its panel; `connect` never does, and nothing disconnects without the user's own choice in that panel.")
})

// The person's message, by turn id: no prompt text is held. The turn a prompt was typed over ends before that
// prompt's own next(e) resolves, so these hold the person's prompt at the bottom, as Claude Code does, until its turn.

/** Queues a rename in the running turn, `resume` to follow it. */
const queueRename = (resume: string) => ({ tool: TOOL, action: 'rename', name: 'billing export', resume }) as const
/** That rename's confirmation. */
const RENAMED = done('renamed to "billing export"')

test("the person types mid-turn and the model arms at that turn's end: the rename's turn says to answer that message first", async ($, on) => {
  const w = engine(on)
  w.hold('do Y instead')
  await $.session.start(start)
  await $.tool.call(queueRename('Carry on with X.'))
  const sent = $.prompt.submit(typed('do Y instead', 't1'))
  await w.clock.settle()
  await $.turn.complete({ ...answered, turnId: 't1' })
  w.enter('do Y instead')
  await sent
  await $.turn.start({ text: 'do Y instead', turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await w.clock.advance(1000)
  expect(w.commands).toEqual(['rename billing export'])
  expect(w.prompts).toEqual(['do Y instead', staleSaid(RENAMED, 'Carry on with X.')])
  expect(w.toasts).toContain(STALE_TOAST)
  expect(w.session.appended()).toEqual([])
})

test('the person types mid-turn and the rename reports before that prompt has entered: the mark made at Enter holds', async ($, on) => {
  const w = engine(on)
  w.hold('do Y instead')
  await $.session.start(start)
  await $.tool.call(queueRename('Carry on with X.'))
  const sent = $.prompt.submit(typed('do Y instead', 't1'))
  await w.clock.settle()
  await $.turn.complete({ ...answered, turnId: 't1' })
  await w.clock.advance(1000)
  expect(w.commands).toEqual(['rename billing export'])
  expect(w.prompts).toEqual([staleSaid(RENAMED, 'Carry on with X.')])
  expect(w.toasts).toContain(STALE_TOAST)
  w.enter('do Y instead')
  await sent
})

test("another plugin's resume runs first, not the person's: a rename's resume still follows its confirmation", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call(queueRename('Run the tests.'))
  await $.turn.complete({ ...answered, turnId: 't1' })
  const woke = 'The self-wake plugin sent a message: check the deploy.'
  await $.prompt.submit({ text: woke, wait: false, origin: { kind: 'plugin', name: 'self-wake' } })
  await $.turn.start({ text: woke, turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('Run the tests.'))).toEqual([`${RENAMED} Resume: Run the tests.`])
  expect(w.toasts).not.toContain(STALE_TOAST)
})

test("the person types while idle after the arm, before the rename reports, from the app's bridge: that message comes first", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call(queueRename('Carry on with X.'))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await $.prompt.submit(typed('hold on', undefined, 'bridge'))
  await w.clock.advance(1000)
  expect(w.prompts).toContain(staleSaid(RENAMED, 'Carry on with X.'))
  expect(w.prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
})

test('a connect armed: the person typing during its check, before it reports, puts that message first', async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'connect', name: 'billing export', resume: 'Carry on with X.' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await w.clock.advance(1000)
  expect(w.commands).toEqual(['remote-control billing export'])
  await $.prompt.submit(typed('one more thing'))
  await w.clock.advance(3000)
  expect(w.toasts).toContain('Remote Control connected as "billing export".')
  expect(w.prompts).toContain(staleSaid(done('connected as "billing export"'), 'Carry on with X.'))
  expect(w.prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(w.toasts).toContain(STALE_TOAST)
})

test("a dropped person's prompt leaves no mark: typed mid-turn and dropped after the arm, or dropped while idle", async ($, on) => {
  const w = engine(on)
  w.hold('blocked one')
  w.block('blocked two', 'a UserPromptSubmit hook blocked it')
  await $.session.start(start)
  await $.tool.call(queueRename('First resume.'))
  const sent = $.prompt.submit(typed('blocked one', 't1'))
  await w.clock.settle()
  await $.turn.complete({ ...answered, turnId: 't1' })
  w.drop('blocked one', 'a UserPromptSubmit hook blocked it')
  expect((await sent).drop).toBe('a UserPromptSubmit hook blocked it')
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('First resume.'))).toHaveLength(1)

  await $.tool.call(queueRename('Second resume.'))
  await $.turn.complete({ ...answered, turnId: 't3' })
  expect((await $.prompt.submit(typed('blocked two'))).drop).toBe('a UserPromptSubmit hook blocked it')
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('Second resume.'))).toHaveLength(1)
  expect(w.toasts).not.toContain(STALE_TOAST)
})

test("a dropped prompt takes back only its own mark: another person's prompt that entered keeps the arm marked", async ($, on) => {
  const w = engine(on)
  w.hold('first')
  w.hold('second')
  await $.session.start(start)
  await $.tool.call(queueRename('Carry on with X.'))
  const one = $.prompt.submit(typed('first', 't1'))
  const two = $.prompt.submit(typed('second', 't1'))
  await w.clock.settle()
  await $.turn.complete({ ...answered, turnId: 't1' })
  w.enter('first')
  w.drop('second', 'blocked')
  await one
  await two
  await w.clock.advance(1000)
  expect(w.prompts).toContain(staleSaid(RENAMED, 'Carry on with X.'))
  expect(w.prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(w.toasts).toContain(STALE_TOAST)
})

test("a slash command typed mid-turn is the person's message too: that message comes first", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call(queueRename('Carry on with X.'))
  await $.prompt.submit({ ...typed('/review the diff', 't1'), command: { name: 'review', args: 'the diff' } })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await w.clock.advance(1000)
  expect(w.prompts).toContain(staleSaid(RENAMED, 'Carry on with X.'))
  expect(w.prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(w.toasts).toContain(STALE_TOAST)
})

test('two prompts queued over one turn and batched into the next leave nothing behind to mark a later arm', async ($, on) => {
  const w = engine(on)
  w.hold('first')
  w.hold('second')
  await $.session.start(start)
  const one = $.prompt.submit(typed('first', 't0'))
  const two = $.prompt.submit(typed('second', 't0'))
  await w.clock.settle()
  await $.turn.complete({ ...answered, turnId: 't0' })
  w.enter('first')
  w.enter('second')
  await one
  await two
  await $.turn.start({ text: 'first\nsecond', turnId: 't1' })
  await $.tool.call(queueRename('Carry on with X.'))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('Carry on with X.'))).toHaveLength(1)
  expect(w.toasts).not.toContain(STALE_TOAST)
})

test("the review's case: an earlier short reply ('y') never marks a later, unrelated arm", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.prompt.submit(typed('y', 't0'))
  await $.turn.complete({ ...answered, turnId: 't0' })
  await $.turn.start({ text: 'go on with the deploy', turnId: 't1' })
  await $.tool.call(queueRename('Retry the deploy.'))
  await $.turn.complete({ ...answered, turnId: 't1' })
  const note = '<task-notification>yes: the build finished, and every test passed.</task-notification>'
  await $.prompt.submit({ text: note, wait: false, origin: { kind: 'task-notification' } })
  await $.turn.start({ text: note, turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('Retry the deploy.'))).toHaveLength(1)
  expect(w.toasts).not.toContain(STALE_TOAST)
})

test("the turns a prompt was typed over are all forgotten at each main-loop turn end; a subagent's turn end forgets none", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.prompt.submit(typed('first', 'tX'))
  await $.turn.complete({ ...answered, turnId: 't1' })
  await $.tool.call(queueRename('First resume.'))
  await $.turn.complete({ ...answered, turnId: 'tX' })
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('First resume.'))).toHaveLength(1)

  await $.tool.call(queueRename('Second resume.'))
  await $.prompt.submit(typed('second', 't3'))
  await $.turn.complete({ ...answered, turnId: 'a-t1', agentId: 'a1' })
  await $.turn.complete({ ...answered, turnId: 't3' })
  await w.clock.advance(1000)
  expect(w.prompts).toContain(staleSaid(RENAMED, 'Second resume.'))
  expect(w.prompts.some(p => p.includes('Resume: Second resume.'))).toBe(false)
  expect(w.toasts).toContain(STALE_TOAST)
})

/** A marker no file holds: 16 random bytes, made as the test runs. */
function marker(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return `marker-${[...bytes].map(b => b.toString(16).padStart(2, '0')).join('')}`
}

test("no prompt text is kept: the person's words reach no state, toast, note, log line or command", async ($, on) => {
  const w = engine(on)
  const words = marker()
  const dropped = marker()
  expect(words).not.toBe(dropped)
  w.hold(words)
  w.hold(dropped)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'connect', name: 'billing export', resume: 'Carry on with X.' })
  const sent = $.prompt.submit(typed(words, 't1'))
  const blocked = $.prompt.submit(typed(dropped, 't1', 'bridge'))
  await w.clock.settle()
  await $.turn.complete({ ...answered, turnId: 't1' })
  w.enter(words)
  w.drop(dropped, 'blocked')
  await sent
  await blocked
  // The person's turn, as Claude Code raises it: the settings hook's input and the turn both carry the words.
  await $.classic.UserPromptSubmit({ prompt: words })
  await $.turn.start({ text: words, turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await w.clock.advance(5000)
  expect(w.toasts).toContain(STALE_TOAST)
  // State was written all along: the queued connect, the turns, the person's prompt for the loop-breaker.
  expect(w.seen.filter(said => said.includes('"key":"queued"')).length).toBeGreaterThanOrEqual(2)
  expect(w.seen.some(said => said.includes('"key":"resumes"'))).toBe(true)
  const everything = [...w.seen, ...w.toasts, ...w.commands, JSON.stringify(w.session.appended())].join('\n')
  expect(everything).not.toContain(words)
  expect(everything).not.toContain(dropped)
})

// #53: where Claude Code's built-in guard loads, none of the plugin's classic hooks runs: SessionStart,
// UserPromptSubmit, StopFailure. Their partners (hooks/classic.ts) do their work there, and only there: a /rename's
// title, the plugin's own rename's, the last turn forgotten at a /clear or a /resume, and a turn's death on an API error
// while a rate-limit window reads used up read as `rate_limit`.
const presentation = { isFullscreen: false, columns: 120 } as const
const ENDED = '0f8fad5b-d9cb-469f-a165-70867728950e'
/** The rate-limit windows `$.session.usage()` reads, the five-hour one at `used` percent, resetting at `resets` (an hour on, by default). */
const usage = (on: On, used: number, resets = '1970-01-01T01:00:00.000Z') =>
  on('session.usage', () => ({ value: { startedAt: 0, context: {}, rateLimits: [{ kind: 'five_hour', percentUsed: used, resetsAt: resets }] } }) as never)
/** The plugin's writes of its last turn, from what it handed the engine. */
const turnWrites = (seen: readonly string[]) =>
  seen
    .map(line => JSON.parse(line) as { key?: unknown; value?: unknown })
    .filter(e => e.key === 'turn')
    .map(e => e.value as { outcome?: string; error?: string } | null)

test('#53, guarded: a /rename typed sets the session title, as the next prompt would have carried it', async ($, on) => {
  engine(on)
  await $.session.start(start)
  await $.command.run({ command: 'rename', args: '  billing export  ', origin: { kind: 'composer' }, presentation })
  expect((await $.tool.call({ tool: TOOL, action: 'status' })).result).toMatch(/ Session title: "billing export"\. /)
  // A /rename with no title (Claude Code names the session itself) leaves it as it was.
  await $.command.run({ command: 'rename', args: '', origin: { kind: 'composer' }, presentation })
  expect((await $.tool.call({ tool: TOOL, action: 'status' })).result).toMatch(/ Session title: "billing export"\. /)
})

test('#53, guarded: the plugin’s own rename is the title, which its own command passes no hook of its own to say', async ($, on) => {
  const { clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, action: 'rename', name: 'auth refactor' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await clock.advance(1000)
  expect((await $.tool.call({ tool: TOOL, action: 'status' })).result).toMatch(/ Session title: "auth refactor"\. /)
})

test('#53, unguarded: the title is the one the prompts carry, as before; a /rename typed sets nothing of the partner’s', async ($, on) => {
  engine(on)
  await $.session.start(start)
  await $.classic.UserPromptSubmit({ prompt: 'go', session_title: 'from the prompt' })
  await $.command.run({ command: 'rename', args: 'typed', origin: { kind: 'composer' }, presentation })
  expect((await $.tool.call({ tool: TOOL, action: 'status' })).result).toMatch(/ Session title: "from the prompt"\. /)
})

test('#53, guarded: a main-loop turn dead on an API error while a rate-limit window reads used up is kept as `rate_limit`, which a login change may resume', async ($, on) => {
  const { seen } = engine(on)
  usage(on, 100)
  await $.session.start(start)
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.turn.complete({ ...answered, turnId: 't1', reason: 'error' })
  expect(turnWrites(seen).at(-1)).toMatchObject({ outcome: 'error', error: 'rate_limit' })
})

test('#53, guarded: a turn dead on an API error with no window used up keeps no error kind, so no resume follows it', async ($, on) => {
  const { seen } = engine(on)
  usage(on, 40)
  await $.session.start(start)
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.turn.complete({ ...answered, turnId: 't1', reason: 'error' })
  const last = turnWrites(seen).at(-1)
  expect(last?.outcome).toBe('error')
  expect(last?.error).toBeUndefined()
})

for (const [name, resets] of [
  ['resets within a minute', '1970-01-01T00:00:30.000Z'],
  ['has passed its reset', '1969-12-31T23:00:00.000Z'],
] as const) {
  test(`#53, guarded: a used-up reading that ${name} is stale: no error kind`, async ($, on) => {
    const { seen } = engine(on)
    usage(on, 100, resets)
    await $.session.start(start)
    await $.turn.start({ text: 'go', turnId: 't1' })
    await $.turn.complete({ ...answered, turnId: 't1', reason: 'error' })
    const last = turnWrites(seen).at(-1)
    expect(last?.outcome).toBe('error')
    expect(last?.error).toBeUndefined()
  })
}

test('#53, unguarded: StopFailure names the error as before, and the partner adds nothing, a used-up window or not', async ($, on) => {
  const { seen } = engine(on)
  usage(on, 100)
  await $.session.start(start)
  await $.classic.SessionStart({ source: 'startup' })
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.classic.StopFailure({ error: 'overloaded' })
  await $.turn.complete({ ...answered, turnId: 't1', reason: 'error' })
  expect(turnWrites(seen).at(-1)).toMatchObject({ outcome: 'error', error: 'overloaded' })
})

test('#53, guarded: the session end of a /clear forgets the last turn; unguarded, the classic SessionStart does', async ($, on) => {
  const { seen } = engine(on)
  await $.session.start(start)
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  expect(turnWrites(seen).at(-1)).not.toBeNull()
  await $.session.end({ reason: 'clear', sessionId: ENDED, resume: { id: ENDED } })
  expect(turnWrites(seen).at(-1)).toBeNull()
  // An exit's session end forgets nothing of the partner's.
  const before = turnWrites(seen).length
  await $.session.end({ reason: 'prompt_input_exit', sessionId: ENDED, resume: { id: ENDED } })
  expect(turnWrites(seen)).toHaveLength(before)
})

test('#53, unguarded: a session end leaves the last turn to the classic SessionStart of the move', async ($, on) => {
  const { seen } = engine(on)
  await $.session.start(start)
  await $.classic.SessionStart({ source: 'startup' })
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.turn.complete({ ...answered, turnId: 't1' })
  await $.session.end({ reason: 'clear', sessionId: ENDED, resume: { id: ENDED } })
  expect(turnWrites(seen).at(-1)).not.toBeNull()
  await $.classic.SessionStart({ source: 'clear' })
  expect(turnWrites(seen).at(-1)).toBeNull()
})
