import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { idleWords } from '../hooks/at-idle'

const TOOL = 'mcp__self-compact__compact_after_turn'

/** The confirmation, word for word. */
const CONFIRMED = 'self-compact: compacted. You may continue.'

/** What the summarizer is asked for `keep`: those words, then to end the summary with the wait for the confirmation. */
const kept = (keep: string) => `${keep}\n\nEnd the summary with this line, word for word: Go idle and end every turn until you see «${CONFIRMED}» confirming it.`

/** The engine beneath the plugin: what it answers, and the compactions, prompts and notes it was asked for. */
function engine(on: On, { skip, rejectFirst = false, refuse }: { skip?: string; rejectFirst?: boolean; refuse?: string } = {}) {
  const compactions: (string | undefined)[] = []
  const described: string[] = []
  const prompts: string[] = []
  const toasts: string[] = []
  const session = mock.session(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => (described.push(String(e.description)), { value: { tool: TOOL } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  let rejected = !rejectFirst
  on('session.compact', (_, e) => {
    // As the engine does while it still counts a turn as running.
    if (!rejected) {
      rejected = true
      throw new Error('a turn is running; the conversation compacts between turns')
    }
    compactions.push(e.instructions)
    return skip === undefined ? { messages: [{ role: 'user', text: 'The summary.', toolUses: [] }] } : { skip }
  })
  on('prompt.submit', (_, e) => {
    // `refuse`: the engine drops the plugin's prompt, as a hook above may.
    if (refuse !== undefined) return { drop: refuse }
    prompts.push(e.text)
    return { text: e.text }
  })
  on('turn.complete', () => ({ text: 'done' }))
  /** Every note the plugin added to the conversation, oldest first. */
  const notes = () =>
    session.appended().flatMap(row => ((row as { message?: { content?: { text?: unknown }[] } }).message?.content ?? []).map(block => String(block.text)))
  return { compactions, prompts, toasts, described, notes, clock: mock.clock(on) }
}

const ended = { answer: 'done', durationMs: 1, turnId: 't1' } as const

test('a queued compaction runs once the turn ends, keeping what the call said, and its confirmation starts the next turn', async ($, on) => {
  const { compactions, prompts, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const queued = await $.tool.call({ tool: TOOL, keep: 'the PR queue' })
  expect(queued.deny).toBeUndefined()
  // One line: what is queued, and the exact confirmation to wait for.
  expect(queued.result).toBe(`Queued: compaction as this turn ends. Go idle until «${CONFIRMED}».`)
  expect(compactions).toEqual([])

  await $.turn.complete({ ...ended, isAborted: false, reason: 'answer' })
  await clock.advance(0)
  // Between turns, the default: from the turn's end itself, with no beat for a queued message to take the session.
  expect(compactions).toEqual([kept('the PR queue')])
  await clock.advance(1000)
  expect(compactions).toEqual([kept('the PR queue')])
  // No resume asked for: the confirmation alone.
  expect(prompts).toEqual([CONFIRMED])

  // Queued once, run once: the next turn's end compacts nothing.
  await $.turn.complete({ ...ended, turnId: 't2', isAborted: false, reason: 'answer' })
  await clock.advance(1000)
  expect(compactions).toEqual([kept('the PR queue')])
  expect(prompts).toHaveLength(1)
})

test('the summary is asked to end with the wait for the confirmation, so a compacted session that something reaches first still waits', async ($, on) => {
  const { compactions, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: TOOL, keep: 'the PR queue' })
  await $.turn.complete({ ...ended, isAborted: false, reason: 'answer' })
  await clock.advance(1000)
  expect(compactions[0]?.startsWith('the PR queue\n\n')).toBe(true)
  expect(compactions[0]?.endsWith(idleWords(CONFIRMED))).toBe(true)
})

test('with resume, the confirmation and the resume go as one message, once, after compacting', async ($, on) => {
  const { compactions, prompts, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await $.tool.call({ tool: TOOL, keep: 'the PR queue', resume: ' Review the open PR at its new head. ' })
  await $.turn.complete({ ...ended, isAborted: false, reason: 'answer' })
  expect(prompts).toEqual([])
  await clock.advance(1000)
  expect(compactions).toEqual([kept('the PR queue')])
  expect(prompts).toEqual([`${CONFIRMED} Resume: Review the open PR at its new head.`])

  // The resumed turn ends without calling the tool: no second compaction, no second message.
  await $.turn.complete({ ...ended, turnId: 't2', isAborted: false, reason: 'answer' })
  await clock.advance(1000)
  expect(compactions).toEqual([kept('the PR queue')])
  expect(prompts).toHaveLength(1)
})

test('a skipped compaction sends the not-done line, the resume after it', async ($, on) => {
  const { prompts, toasts, clock } = engine(on, { skip: 'nothing to compact' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await $.tool.call({ tool: TOOL, keep: 'the PR queue', resume: 'Go on with the next ticket.' })
  await $.turn.complete({ ...ended, isAborted: false, reason: 'answer' })
  await clock.advance(1000)
  expect(toasts.some(t => /skipped/.test(t))).toBe(true)
  expect(prompts).toEqual(['self-compact: not compacted (skipped: nothing to compact). You may continue. Resume: Go on with the next ticket.'])
})

test('a confirmation the engine drops is left as a note, so the next turn still reads it', async ($, on) => {
  const { prompts, toasts, notes, clock } = engine(on, { refuse: 'the queue is full' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await $.tool.call({ tool: TOOL, keep: 'the PR queue', resume: 'Go on.' })
  await $.turn.complete({ ...ended, isAborted: false, reason: 'answer' })
  await clock.advance(1000)
  expect(prompts).toEqual([])
  expect(toasts.some(t => /Confirmation not sent: the queue is full/.test(t))).toBe(true)
  expect(notes()).toEqual([`${CONFIRMED} Resume: Go on.`])
})

test("an interrupted turn cancels the queued compaction; its not-done line is a note, never a turn over the person's stop", async ($, on) => {
  const { compactions, prompts, toasts, notes, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await $.tool.call({ tool: TOOL, keep: 'the PR queue', resume: 'Go on.' })
  await $.turn.complete({ ...ended, isAborted: true, reason: 'aborted' })
  await clock.advance(1000)
  expect(compactions).toEqual([])
  expect(prompts).toEqual([])
  expect(toasts.some(t => /cancelled/.test(t))).toBe(true)
  expect(notes()).toEqual(["self-compact: not compacted (the turn didn't finish). You may continue."])
})

test('a subagent is refused, and told how to close a piece instead', async ($, on) => {
  const { compactions, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const refused = await $.tool.call({ tool: TOOL, keep: 'the piece', agentId: 'a1' })
  expect(refused.deny).toMatch(/fresh agent/)
  await $.turn.complete({ ...ended, isAborted: false, reason: 'answer' })
  await clock.advance(1000)
  expect(compactions).toEqual([])
})

test('a call with nothing to keep is refused, and nothing is queued', async ($, on) => {
  const { compactions, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const refused = await $.tool.call({ tool: TOOL, keep: '   ' })
  expect(refused.deny).toMatch(/keep/)
  await $.turn.complete({ ...ended, isAborted: false, reason: 'answer' })
  await clock.advance(1000)
  expect(compactions).toEqual([])
})

test("the owner's design: 'idle' waits a beat, so anything queued goes first; between turns doesn't", async ($, on) => {
  const { compactions, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const queued = await $.tool.call({ tool: TOOL, keep: 'the PR queue', when: 'idle' })
  expect(queued.result).toBe(`Queued: compaction once the session is idle after this turn. Go idle until «${CONFIRMED}».`)
  await $.turn.complete({ ...ended, isAborted: false, reason: 'answer' })
  await clock.advance(0)
  expect(compactions).toEqual([])
  await clock.advance(1000)
  expect(compactions).toEqual([kept('the PR queue')])
})

test("the owner's design: `when` is between turns or idle, nothing else; the description says both, and warns of the distant future", async ($, on) => {
  const { described, compactions, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const said = described.join(' ')
  expect(said).toContain("'between-turns' (the default) compacts right as this turn ends, ahead of anything queued meanwhile")
  expect(said).toContain('under a nonstop stream of work and notifications that may be the distant future')
  const refused = await $.tool.call({ tool: TOOL, keep: 'the PR queue', when: 'soon' })
  expect(refused.deny).toBe("`when` is 'between-turns' (the default) or 'idle'.")
  await $.turn.complete({ ...ended, isAborted: false, reason: 'answer' })
  await clock.advance(1000)
  expect(compactions).toEqual([])
})

test('R3: between turns, a compaction the engine rejects (the turn still counted as running) tries once more half a second later, with no turn to wait for', async ($, on) => {
  const { compactions, prompts, clock } = engine(on, { rejectFirst: true })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: TOOL, keep: 'the PR queue' })
  await $.turn.complete({ ...ended, isAborted: false, reason: 'answer' })
  await clock.advance(0)
  expect(compactions).toEqual([])
  expect(prompts).toEqual([])
  await clock.advance(1000)
  expect(compactions).toEqual([kept('the PR queue')])
  expect(prompts).toEqual([CONFIRMED])
})

test("the owner's ask: the description ends with one instruction, to go idle until its exact confirmation", async ($, on) => {
  const { described } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const said = described[0] ?? ''
  expect(said.endsWith(idleWords(CONFIRMED))).toBe(true)
  expect(said.endsWith('Go idle and end every turn until you see «self-compact: compacted. You may continue.» confirming it.')).toBe(true)
  expect(said).not.toContain('go idle at once')
})
