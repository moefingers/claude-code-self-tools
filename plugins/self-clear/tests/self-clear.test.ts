import { expect, mock, test } from 'claude-code/testing'
import type { AgentInfo, AgentStatus, On } from 'claude-code'
import { idleWords } from '../hooks/at-idle'

/** The confirmation, word for word: the start of the cleared conversation's first prompt. */
const CLEARED = 'self-clear: cleared. You may continue.'

/** The not-done line when a turn started before the clear ran, as a turn of its own. */
const TURN_FIRST =
  'self-clear: not cleared (a new turn started before it ran). You may continue. The conversation is as it was; call clear_after_turn again at the next break.'

const TOOL = 'mcp__self-clear__clear_after_turn'

type Options = {
  /** What /clear does: start a new conversation under a new id, leave the session as it was, or be refused. */
  clear?: 'clears' | 'no-op' | 'refused'
  /** The session's agents and their status. */
  agents?: { description: string; status: AgentStatus }[]
  /** Why the engine drops a prompt a plugin submits; left out, it enters. */
  dropped?: string
  /**
   * A plugin's prompt starts its own turn, as Claude Code's does once it enters: the test hands the kit's turn start
   * (the kit doesn't start one on its own). Not awaited, as the engine runs that turn after the submit returns.
   */
  turnOf?: (text: string) => Promise<unknown>
  /** The store can't read the owed line: its read throws. */
  owedReadFails?: boolean
}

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

/** The engine beneath the plugin: its session id, its agents, and the commands and prompts it was asked for. */
function engine(on: On, { clear = 'clears', agents = [], dropped, turnOf, owedReadFails = false }: Options = {}) {
  const commands: string[] = []
  const prompts: string[] = []
  const toasts: string[] = []
  const described: string[] = []
  const world = { id: 'session-1', agents }
  const clock = mock.clock(on)
  const session = mock.session(on)
  on('state.get', async (_, e, next) => {
    // A refused read, as the kit fails a call: a hook's `{ deny }` (a hook that throws is skipped, never reaching the plugin).
    if (owedReadFails && (e as { key?: unknown }).key === 'owed') return { deny: 'the store is unreadable' }
    return next(e)
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: world.id }))
  on('tool.register', (_, e) => {
    described.push(String(e.description))
    return { value: { tool: TOOL } }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('agent.list', () => ({
    value: world.agents.map(listed),
  }))
  on('prompt.submit', (_, e) => {
    if (dropped !== undefined) return { drop: dropped }
    prompts.push(e.text)
    if (turnOf !== undefined) void turnOf(e.text)
    return { text: e.text }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('command.run', (_, e, next) => {
    commands.push(e.command)
    if (clear === 'refused') return next(e)
    if (clear === 'clears' && e.command === 'clear') world.id = 'session-2'
    return {}
  })
  return { commands, prompts, toasts, described, clock, session, world }
}

const start = { cwd: '/', surface: 'terminal', isInteractive: true } as const
const answered = { answer: 'done', durationMs: 1, turnId: 't1', isAborted: false, reason: 'answer' } as const

test('the clear runs only once the turn has ended, and the confirmation, then the handoff, is the first prompt after it', async ($, on) => {
  const { commands, prompts, toasts, clock } = engine(on)
  await $.session.start(start)

  const queued = await $.tool.call({ tool: TOOL, why: 'complete', handoff: ' Start ticket 42; notes in docs/42.md. ' })
  expect(queued.deny).toBeUndefined()
  // One line: what is queued, and the exact confirmation to wait for.
  expect(queued.result).toBe(`Queued: clear after this turn (why: complete). Go idle until «${CLEARED}».`)
  // Nothing runs while the turn does, however long it goes on: not at the call, not at the turn's
  // end, only after it.
  await clock.advance(60_000)
  expect(commands).toEqual([])
  await $.turn.complete(answered)
  expect(commands).toEqual([])
  await clock.advance(1000)
  expect(commands).toEqual(['clear'])
  expect(prompts).toEqual([`${CLEARED} Handoff: Start ticket 42; notes in docs/42.md.`])
  expect(toasts.some(t => /cleared/.test(t))).toBe(true)

  // Queued once, run once.
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(commands).toEqual(['clear'])
  expect(prompts).toHaveLength(1)
})

test('a call without a handoff is refused, and nothing is queued: `handoff` is still required', async ($, on) => {
  const { commands, clock } = engine(on)
  await $.session.start(start)

  for (const input of [{}, { handoff: '' }, { handoff: '   ' }, { handoff: 42 }]) {
    const refused = await $.tool.call({ tool: TOOL, why: 'complete', ...input })
    expect(refused.deny).toMatch(/handoff/)
  }
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual([])
})

/** The refusal of a clear that is neither complete nor contaminated, spelled out so that a change to it shows. */
const NOT_WHY =
  "A clear loses this session's memory of the whole story. Compact instead (compact_after_turn), or restart into the same conversation (restart_after_turn). Clear only when the work is complete (why: 'complete') or the context is contaminated (why: 'contaminated'), with the notes named in handoff."

test("a clear without why, or with any why but 'complete' or 'contaminated', is refused at the call: nothing is queued or armed", async ($, on) => {
  const { commands, prompts, session, clock } = engine(on)
  await $.session.start(start)

  for (const why of [undefined, 'tidy', '', ' complete', 'Complete', 'complete ', 'contaminated, and tidy', 7, true, ['complete'], null]) {
    const refused = await $.tool.call({ tool: TOOL, ...(why === undefined ? {} : { why }), handoff: 'Start ticket 42; notes in docs/42.md.' })
    expect(refused.deny).toBe(NOT_WHY)
  }
  // Not at the turn's end either: nothing was queued, so nothing runs.
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual([])
  expect(prompts).toEqual([])
  expect(session.appended()).toEqual([])
})

for (const [why, said] of [
  ['complete', 'its work is complete'],
  ['contaminated', 'its context was contaminated'],
] as const) {
  test(`why: '${why}' clears as before, and says why in the leaving row and the toast`, async ($, on) => {
    const { commands, prompts, toasts, session, clock } = engine(on)
    await $.session.start(start)

    const queued = await $.tool.call({ tool: TOOL, why, handoff: 'Start ticket 42; notes in docs/42.md.' })
    expect(queued.deny).toBeUndefined()
    expect(queued.result).toBe(`Queued: clear after this turn (why: ${why}). Go idle until «${CLEARED}».`)
    await $.turn.complete(answered)
    await clock.advance(1000)
    expect(commands).toEqual(['clear'])
    expect(prompts).toEqual([`${CLEARED} Handoff: Start ticket 42; notes in docs/42.md.`])
    const rows = session.appended().flatMap(row => ((row as { message?: { content?: { text?: unknown }[] } }).message?.content ?? []).map(block => String(block.text)))
    // The leaving row: the conversation's last before the clear.
    expect(rows).toEqual([
      `This conversation was cleared at its own request (clear_after_turn), because ${said} (why: ${why}). The cleared conversation starts from the handoff: Start ticket 42; notes in docs/42.md.`,
    ])
    expect(toasts).toContain(`Conversation cleared because ${said}; the confirmation and the handoff are its first prompt.`)
  })
}

test('the description leads with compacting and restarting, and names the two reasons a clear is for', async ($, on) => {
  const { described } = engine(on)
  await $.session.start(start)
  const [text] = described
  expect(text?.startsWith("Prefer compact_after_turn, which keeps a summary of this conversation, or restart_after_turn, which gives a fresh process and resumes this same conversation: a clear loses this session's memory of the whole story.")).toBe(true)
  expect(text).toContain("Only when `why` is 'complete'")
  expect(text).toContain("or 'contaminated'")
})

test('a clear that leaves the session as it was sends the not-done line, carrying the handoff, as a turn of its own', async ($, on) => {
  const { commands, prompts, toasts, clock } = engine(on, { clear: 'no-op' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual(['clear'])
  expect(toasts.some(t => /didn't take/.test(t))).toBe(true)
  // The handoff is not lost: the not-done line carries it.
  expect(prompts).toEqual([
    "self-clear: not cleared (it ran but didn't take: the session's id is unchanged). You may continue. The conversation is as it was, and the handoff was not sent. It was: Go on.",
  ])
})

test('a refused clear sends the not-done line: the conversation stands', async ($, on) => {
  const { prompts, toasts, clock } = engine(on, { clear: 'refused' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(toasts.some(t => /didn't run/.test(t))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-clear: not cleared \(.+\)\. You may continue\. The conversation is as it was\.$/)
})

test('a first prompt the engine drops is kept as a note for the next message', async ($, on) => {
  const { prompts, toasts, session, clock } = engine(on, { dropped: 'a Stop stands' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Start ticket 42.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(prompts).toEqual([])
  expect(toasts.some(t => /Not sent: a Stop stands/.test(t))).toBe(true)
  expect(JSON.stringify(session.appended())).toContain(`${CLEARED} Handoff: Start ticket 42.`)
})

test('a running subagent refuses the call, and one started before the turn ends cancels the clear', async ($, on) => {
  const { commands, prompts, toasts, world, clock } = engine(on, { agents: [{ description: 'Run the e2e suite', status: 'running' }] })
  await $.session.start(start)

  const refused = await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })
  expect(refused.deny).toMatch(/still running \(Run the e2e suite\)/)

  // It reported; the call queues. Then another starts before the turn ends: the clear doesn't run.
  world.agents = [{ description: 'Run the e2e suite', status: 'completed' }]
  expect((await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })).deny).toBeUndefined()
  world.agents = [{ description: 'Lint', status: 'pending' }]
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual([])
  expect(toasts.some(t => /Clear cancelled/.test(t))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-clear: not cleared \(a subagent is still running \(Lint\), .+\)\. You may continue\. The conversation is as it was; call clear_after_turn again once they have reported\.$/)
})

test('a message that starts a turn before the clear has run cancels it, and the not-done line follows as a turn of its own', async ($, on) => {
  const { commands, prompts, toasts, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })
  await $.turn.complete(answered)
  // The person's next message starts its turn before the queued command has run.
  await $.turn.start({ text: 'one more thing', turnId: 't2' })
  await clock.advance(60_000)
  expect(commands).toEqual([])
  expect(toasts.some(t => /Clear cancelled: a new turn started/.test(t))).toBe(true)
  expect(prompts).toEqual([TURN_FIRST])
})

test("M1: a subagent that stops the clear sends one line: that line's own turn finds nothing armed, and says nothing more", async ($, on) => {
  const { commands, prompts, toasts, world, clock } = engine(on, { turnOf: text => $.turn.start({ text, turnId: 't-line' }) })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })
  // A subagent starts before the clear runs: its stop sends the not-done line, whose prompt starts a turn.
  world.agents = [{ description: 'Lint', status: 'pending' }]
  await $.turn.complete(answered)
  await clock.advance(1000)
  await clock.settle()
  expect(commands).toEqual([])
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-clear: not cleared \(a subagent is still running \(Lint\), .+\)\. You may continue\./)
  expect(toasts.some(t => /a new turn started/.test(t))).toBe(false)
})

test('M4: a plugin reload between the arm and the clear: the new load says it did not run, once, and the replaced step stands down', async ($, on) => {
  const { commands, prompts, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })
  await $.turn.complete(answered)
  // The reload: the new load's start, before the half second is up (the replaced module's timer stands for the step it held).
  await $.session.start(start)
  await clock.settle()
  await clock.advance(1000)
  expect(commands).toEqual([])
  expect(prompts).toEqual([
    'self-clear: not cleared (the plugins reloaded before it ran). You may continue. The conversation is as it was; call clear_after_turn again at the next break.',
  ])
})

test('M4: a start with nothing owed says nothing, and a clear that ran leaves nothing owed for a later start', async ($, on) => {
  const { commands, prompts, clock } = engine(on)
  await $.session.start(start)
  await $.session.start(start)
  await clock.settle()
  expect(prompts).toEqual([])

  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual(['clear'])
  await $.session.start(start)
  await clock.settle()
  expect(prompts).toEqual([`${CLEARED} Handoff: Go on.`])
})

test('a throw before /clear runs (the store unreadable) still ends with the not-done line', async ($, on) => {
  const { commands, prompts, clock } = engine(on, { owedReadFails: true })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual([])
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-clear: not cleared \(the clear failed: .*unreadable.*\)\. You may continue\. The conversation is as it was\.$/)
})

test("a subagent's turn, starting or ending, leaves the queued clear alone", async ($, on) => {
  const { commands, toasts, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })
  // A subagent's turn ends before the main one: the clear stays queued, and doesn't run yet.
  await $.turn.complete({ ...answered, turnId: 'a-t1', agentId: 'a1' })
  await clock.advance(60_000)
  expect(commands).toEqual([])
  // The main turn ends; a subagent's turn that starts then doesn't take the clear back.
  await $.turn.complete(answered)
  await $.turn.start({ text: '', turnId: 'a-t2', agentId: 'a1' })
  await clock.advance(1000)
  expect(commands).toEqual(['clear'])
  expect(toasts.some(t => /cancelled/.test(t))).toBe(false)
})

test("an interrupted turn cancels the clear and its handoff; the not-done line is a note, never a turn over the person's stop", async ($, on) => {
  const { commands, prompts, toasts, session, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })
  await $.turn.complete({ ...answered, isAborted: true, reason: 'aborted' })
  await clock.advance(1000)
  expect(commands).toEqual([])
  expect(prompts).toEqual([])
  expect(toasts.some(t => /cancelled/.test(t))).toBe(true)
  expect(JSON.stringify(session.appended())).toContain("self-clear: not cleared (the turn didn't finish). You may continue.")
})

test('a subagent is refused, and nothing is queued', async ($, on) => {
  const { commands, clock } = engine(on)
  await $.session.start(start)

  const refused = await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.', agentId: 'a1' })
  expect(refused.deny).toMatch(/subagent/)
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual([])
})

test('a subagent that has not ended holds, whatever its status: an idle teammate, and a status this plugin does not know; it says how to clear one that will not report; one that has ended does not hold', async ($, on) => {
  const { world } = engine(on)
  await $.session.start(start)
  for (const status of ['idle', 'paused']) {
    world.agents = [{ status, description: 'A teammate' }] as never
    const refused = await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })
    expect(refused.deny).toContain('A teammate')
    expect(refused.deny).toContain(status)
    expect(refused.deny).toContain('TaskStop')
  }
  world.agents = [{ status: 'running', description: 'Lint' }] as never
  expect((await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })).deny).toContain('Lint')
  for (const status of ['completed', 'failed', 'killed']) {
    world.agents = [{ status, description: 'Lint' }] as never
    expect((await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Go on.' })).deny).toBeUndefined()
  }
})

test("the owner's design: the description says a clear runs only when the session is idle, why, and what a turn that starts first does", async ($, on) => {
  const { described } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const said = described.join(' ')
  expect(said).toContain('It runs only once the session is idle, and a turn that starts first cancels it; under a nonstop stream of work, call it again when the stream pauses.')
})

test('input already waiting at the turn\'s end: its turn starts after a step at once would have been queued, and the clear stands down, saying so, rather than run a turn late', async ($, on) => {
  const { commands, prompts, toasts, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Next: the docs, notes in notes.md.' })
  await $.turn.complete(answered)
  // A message typed during the turn was waiting: Claude Code runs it first, and its turn starts a moment later.
  await clock.advance(50)
  await $.turn.start({ text: 'one more thing', turnId: 't2' })
  await clock.advance(60_000)
  expect(commands).toEqual([])
  expect(toasts.some(t => /Clear cancelled: a new turn started/.test(t))).toBe(true)
  expect(prompts).toEqual([TURN_FIRST])
})

test('with nothing waiting, the clear starts half a second after the turn\'s end', async ($, on) => {
  const { commands, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, why: 'complete', handoff: 'Next: the docs, notes in notes.md.' })
  await $.turn.complete(answered)
  await clock.advance(499)
  expect(commands).toEqual([])
  await clock.advance(1)
  expect(commands).toEqual(['clear'])
})

test("the owner's ask: the description ends with one instruction, to go idle until its exact confirmation", async ($, on) => {
  const { described } = engine(on)
  await $.session.start(start)
  const said = described[0] ?? ''
  expect(said.endsWith(idleWords(CLEARED))).toBe(true)
  expect(said.endsWith('Go idle and end every turn until you see «self-clear: cleared. You may continue.» confirming it.')).toBe(true)
  expect(said).not.toContain('go idle at once')
})
