import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { idleWords } from '../hooks/at-idle'

const TOOL = 'mcp__self-mcp__reconnect_mcp_after_turn'

/**
 * The engine beneath the plugin. `reconnect` is what /mcp reconnect does: show its outcome as its own
 * transcript line and hand back no text (`silent`, as Claude Code does), hand back text, be refused, or wait in
 * Claude Code's queue until the test lets it run (`held`, then `run()`). `owedFails`: set true, and the store's
 * read of the owed lines throws.
 */
function engine(on: On, { reconnect = 'silent' }: { reconnect?: 'silent' | 'reports' | 'refused' | 'held' } = {}) {
  const owedFails = { value: false }
  let letRun: (() => void) | undefined
  const commands: string[] = []
  const prompts: string[] = []
  const toasts: string[] = []
  /** Everything the plugin handed the engine, as JSON (the person's own prompts aside): where the no-leak test looks. */
  const seen: string[] = []
  /**
   * The person's prompts the test holds at the bottom (`hold`), by text, each entering or dropped when the test says, as
   * Claude Code holds one typed over a running turn until its own turn; and those it drops at once (`block`).
   */
  const plan = new Map<string, 'hold' | { drop: string }>()
  const held = new Map<string, (drop: string | undefined) => void>()
  /** The plugin's own prompts the engine drops, by text, with why (`refuse`). */
  const refused = new Map<string, string>()
  const clock = mock.clock(on)
  const session = mock.session(on)
  on('state.set', (_, e, next) => (seen.push(JSON.stringify(e)), next(e)))
  on('state.get', async (_, e, next) => {
    // A refused read, as the kit fails a call: a hook's `{ deny }` (a hook that throws is skipped, never reaching the plugin).
    if (owedFails.value && (e as { key?: unknown }).key === 'owed') return { deny: 'the store is unreadable' }
    return next(e)
  })
  on('ui.log', (_, e) => (seen.push(JSON.stringify(e)), { value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => (registeredDescriptions.push(String(e.description)), { value: { tool: TOOL } }))
  on('ui.status', (_, e) => (seen.push(JSON.stringify(e)), { value: undefined }))
  on('ui.toast', (_, e) => {
    seen.push(JSON.stringify(e))
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('prompt.submit', async (_, e) => {
    const isPerson = e.origin.kind === 'composer' || e.origin.kind === 'bridge'
    if (!isPerson) seen.push(JSON.stringify(e))
    const refusal = isPerson ? undefined : refused.get(e.text)
    if (refusal !== undefined) return { drop: refusal }
    const planned = isPerson ? plan.get(e.text) : undefined
    if (planned === 'hold') {
      const drop = await new Promise<string | undefined>(resolve => held.set(e.text, resolve))
      if (drop !== undefined) return { drop }
    } else if (planned !== undefined) return { drop: planned.drop }
    prompts.push(e.text)
    return { text: e.text }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('command.run', async (_, e, next) => {
    seen.push(JSON.stringify(e))
    commands.push(`${e.command} ${e.args}`)
    if (reconnect === 'refused') return next(e)
    if (reconnect === 'silent') return {}
    if (reconnect === 'held') {
      await new Promise<void>(resolve => (letRun = resolve))
      return {}
    }
    return { text: `Reconnected to ${e.args.replace(/^reconnect /, '')}.\n` }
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
    session,
    clock,
    seen,
    owedFails,
    /** Lets a `held` command run and return. */
    run: () => letRun?.(),
    hold: (text: string) => void plan.set(text, 'hold'),
    block: (text: string, why: string) => void plan.set(text, { drop: why }),
    refuse: (text: string, why: string) => void refused.set(text, why),
    enter: (text: string) => release(text),
    drop: (text: string, why: string) => release(text, why),
  }
}

const start = { cwd: '/', surface: 'terminal', isInteractive: true } as const
const answered = { answer: 'done', durationMs: 1, turnId: 't1', isAborted: false, reason: 'answer' } as const

/** Every description the plugin registered its tool with. */
const registeredDescriptions: string[] = []

/** A prompt the person typed at the terminal (or, `bridge`, from the app): over the running turn `over`, else while idle. */
const typed = (text: string, over?: string, kind: 'composer' | 'bridge' = 'composer') => ({ text, wait: false, origin: { kind }, ...(over === undefined ? {} : { turnId: over }) })

const STALE_TOAST = 'Your message came after the reconnect was queued: the model answers it first, before the resume.'

/** The confirmation for a server, word for word. */
const RAN = (server: string) => `self-mcp: /mcp reconnect ${server} ran. You may continue.`
/** The confirmation's turn when the person's message came after the arm: their message first, the resume as what was asked. */
const STALE = (resume: string, server = 'claude-in-chrome') =>
  `${RAN(server)} The person's message came after the reconnect was queued: answer it first. The resume you gave was: ${resume}`

test('the reconnect runs once the turn ends, and its confirmation starts the next turn, the resume after it', async ($, on) => {
  const { commands, prompts, clock } = engine(on)
  await $.session.start(start)

  const queued = await $.tool.call({ tool: TOOL, server: ' claude-in-chrome ', resume: ' Take the screenshot again. ' })
  expect(queued.deny).toBeUndefined()
  // One line: what is queued, and the exact confirmation to wait for.
  expect(queued.result).toBe(`Queued: /mcp reconnect claude-in-chrome after this turn. Go idle until «${RAN('claude-in-chrome')}».`)
  expect(commands).toEqual([])

  await $.turn.complete(answered)
  expect(commands).toEqual([])
  await clock.advance(1000)
  expect(commands).toEqual(['mcp reconnect claude-in-chrome'])
  expect(prompts).toEqual([`${RAN('claude-in-chrome')} Resume: Take the screenshot again.`])

  // A later turn's end runs nothing more.
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(commands).toHaveLength(1)
  expect(prompts).toHaveLength(1)
})

test('without resume, the confirmation still starts a turn, with any text the command hands back', async ($, on) => {
  const { commands, prompts, session, clock } = engine(on, { reconnect: 'reports' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, server: 'all' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual(['mcp reconnect all'])
  expect(prompts).toEqual([`${RAN('all')} It said: Reconnected to all.`])
  expect(JSON.stringify(session.appended())).not.toContain('self-mcp')
})

test('a refused reconnect sends the not-done line, the resume after it', async ($, on) => {
  const { prompts, toasts, clock } = engine(on, { reconnect: 'refused' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, server: 'chrome-1', resume: 'Go on.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(toasts.some(t => /didn't run/.test(t))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-mcp: \/mcp reconnect chrome-1 not run \([^)]+\)\. You may continue\. Resume: Go on\.$/)
})

test('a confirmation the engine drops is left as a note, so the next turn still reads it', async ($, on) => {
  const w = engine(on)
  w.refuse(`${RAN('chrome-1')} Resume: Go on.`, 'the queue is full')
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'chrome-1', resume: 'Go on.' })
  await $.turn.complete(answered)
  await w.clock.advance(1000)
  expect(w.prompts).toEqual([])
  expect(w.toasts.some(t => /Confirmation not sent: the queue is full/.test(t))).toBe(true)
  expect(JSON.stringify(w.session.appended())).toContain(`${RAN('chrome-1')} Resume: Go on.`)
})

test("an interrupted turn cancels the reconnect, and leaves the not-done line as a note, never a turn over the person's stop", async ($, on) => {
  const { commands, prompts, toasts, session, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, server: 'chrome-1', resume: 'Go on.' })
  await $.turn.complete({ ...answered, isAborted: true, reason: 'aborted' })
  await clock.advance(1000)
  expect(commands).toEqual([])
  expect(prompts).toEqual([])
  expect(toasts.some(t => /cancelled/.test(t))).toBe(true)
  expect(JSON.stringify(session.appended())).toContain("self-mcp: /mcp reconnect chrome-1 not run (the turn didn't finish). You may continue.")
})

test('M4: a plugin reload between the arm and the reconnect: the new load says it did not run, once, and the replaced step stands down', async ($, on) => {
  const { commands, prompts, clock } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Go on.' })
  await $.turn.complete(answered)
  // The reload: the new load's start, before the timer fires (the replaced module's timer stands for the step it held).
  await $.session.start(start)
  await clock.settle()
  await clock.advance(1000)
  expect(commands).toEqual([])
  expect(prompts).toEqual(['self-mcp: /mcp reconnect claude-in-chrome not run (the plugins reloaded before it ran). You may continue.'])
})

test('M4: a plugin reload while the command waits in the queue: the new load says it ran unreported, once, and the replaced step stands down', async ($, on) => {
  const w = engine(on, { reconnect: 'held' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Go on.' })
  await $.turn.complete(answered)
  await w.clock.advance(1)
  await w.clock.settle()
  expect(w.commands).toEqual(['mcp reconnect claude-in-chrome'])
  // The reload, while /mcp reconnect waits behind it in Claude Code's queue.
  await $.session.start(start)
  await w.clock.settle()
  w.run()
  await w.clock.advance(1000)
  expect(w.prompts).toEqual([
    "self-mcp: /mcp reconnect claude-in-chrome not reported (the plugins reloaded while it ran; Claude Code's own line says whether it reconnected). You may continue.",
  ])
})

test('M4: two reconnects armed at once each owe their own line, and a reload before either ran says both', async ($, on) => {
  const { commands, prompts, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'one' })
  await $.turn.complete(answered)
  await $.turn.start({ text: 'next', turnId: 't2' })
  await $.tool.call({ tool: TOOL, server: 'two' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await $.session.start(start)
  await clock.settle()
  await clock.advance(1000)
  expect(commands).toEqual([])
  expect(prompts).toEqual([
    'self-mcp: /mcp reconnect one not run (the plugins reloaded before it ran). You may continue.',
    'self-mcp: /mcp reconnect two not run (the plugins reloaded before it ran). You may continue.',
  ])
})

test('M4: a start with nothing owed says nothing, and a reconnect that reported leaves nothing owed for a later start', async ($, on) => {
  const { commands, prompts, clock } = engine(on)
  await $.session.start(start)
  await $.session.start(start)
  await clock.settle()
  expect(prompts).toEqual([])

  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual(['mcp reconnect claude-in-chrome'])
  await $.session.start(start)
  await clock.settle()
  expect(prompts).toEqual([RAN('claude-in-chrome')])
})

test('a throw before the command runs (the store unreadable) still ends with the not-done line', async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Go on.' })
  await $.turn.complete(answered)
  w.owedFails.value = true
  await w.clock.advance(1000)
  expect(w.commands).toEqual([])
  expect(w.prompts).toHaveLength(1)
  expect(w.prompts[0]).toMatch(/^self-mcp: \/mcp reconnect claude-in-chrome not run \(the reconnect failed: .*unreadable.*\)\. You may continue\.$/)
})

test('a server name must be given, on one line', async ($, on) => {
  engine(on)
  await $.session.start(start)
  expect((await $.tool.call({ tool: TOOL })).deny).toMatch(/server/)
  expect((await $.tool.call({ tool: TOOL, server: '  ' })).deny).toMatch(/server/)
  expect((await $.tool.call({ tool: TOOL, server: 'a\nreconnect b' })).deny).toMatch(/one line/)
})

test('a subagent is refused', async ($, on) => {
  const { commands, clock } = engine(on)
  await $.session.start(start)
  const call = await $.tool.call({ tool: TOOL, server: 'chrome-1', agentId: 'a1' })
  expect(call.deny).toMatch(/subagent/)
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual([])
})

test("the owner's design: the description says the tool runs only when the session is idle, and warns of the distant future", async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const said = registeredDescriptions.at(-1) ?? ''
  expect(said).toContain("It runs once the session is idle, behind anything already waiting (a message typed during this turn, a task's notification): under a nonstop stream of work, that may be the distant future.")
})

test("the owner's A: the step starts the moment the turn's end returns, with no half-second beat", async ($, on) => {
  const { commands, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome' })
  await $.turn.complete(answered)
  expect(commands).toEqual([])
  await clock.advance(1)
  expect(commands).toHaveLength(1)
})

test("the owner's ask: the description ends with one instruction, to go idle until its exact confirmation", async ($, on) => {
  engine(on)
  await $.session.start(start)
  const said = registeredDescriptions.at(-1) ?? ''
  expect(said.endsWith(idleWords('self-mcp: /mcp reconnect <server> ran. You may continue.'))).toBe(true)
  expect(said.endsWith('Go idle and end every turn until you see «self-mcp: /mcp reconnect <server> ran. You may continue.» confirming it.')).toBe(true)
  expect(said).not.toContain('go idle at once')
})

test("the person's turn after the reconnect was queued, before it ran: the confirmation still starts a turn, which answers that message first, the resume given only as what was asked", async ($, on) => {
  const { commands, prompts, toasts, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Carry on with X.' })
  await $.prompt.submit(typed("stop, don't do X", 't1'))
  await $.turn.complete(answered)
  await $.turn.start({ text: "stop, don't do X", turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(commands).toEqual(['mcp reconnect claude-in-chrome'])
  expect(prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(prompts).toContain(STALE('Carry on with X.'))
  expect(toasts).toContain(STALE_TOAST)
})

test('no turn after the arm: the resume is sent as before', async ($, on) => {
  const { prompts, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Carry on with X.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(prompts).toHaveLength(1)
})

test("a task's notification turn first, not the person's: the resume still goes as a new message", async ($, on) => {
  const { prompts, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Run the tests.' })
  await $.turn.complete(answered)
  const note = '<task-notification>The tests finished: 3 failed.</task-notification>'
  await $.prompt.submit({ text: note, wait: false, origin: { kind: 'task-notification' } })
  await $.turn.start({ text: note, turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(prompts.filter(p => p.includes('Run the tests.'))).toHaveLength(1)
})

test("two reconnects armed one after the other, the person's turn between them: the first's resume is only what was asked, the second's a resume", async ($, on) => {
  const { prompts, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'First resume.' })
  await $.prompt.submit(typed("stop, don't do X", 't1'))
  await $.turn.complete(answered)
  // The person's turn runs before the first reconnect, and arms a second one.
  await $.turn.start({ text: "stop, don't do X", turnId: 't2' })
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Second resume.' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(prompts.some(p => p.includes('Resume: First resume.'))).toBe(false)
  expect(prompts).toContain(STALE('First resume.'))
  expect(prompts.filter(p => p.includes('Resume: Second resume.'))).toHaveLength(1)
})

// The person's message, by turn id: no prompt text is held. The turn a prompt was typed over ends before that
// prompt's own next(e) resolves, so these hold the person's prompt at the bottom, as Claude Code does, until its turn.

test("the person types mid-turn and the model arms at that turn's end: the confirmation's turn answers that message first", async ($, on) => {
  const w = engine(on)
  w.hold('do Y instead')
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Carry on with X.' })
  // Typed over t1, which ends before the prompt enters.
  const sent = $.prompt.submit(typed('do Y instead', 't1'))
  await w.clock.settle()
  await $.turn.complete(answered)
  w.enter('do Y instead')
  await sent
  await $.turn.start({ text: 'do Y instead', turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await w.clock.advance(1000)
  expect(w.commands).toEqual(['mcp reconnect claude-in-chrome'])
  expect(w.prompts).toEqual(['do Y instead', STALE('Carry on with X.')])
  expect(w.toasts).toContain(STALE_TOAST)
})

test('the person types mid-turn and the reconnect reports before that prompt has entered: the mark made at Enter holds', async ($, on) => {
  const w = engine(on)
  w.hold('do Y instead')
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Carry on with X.' })
  const sent = $.prompt.submit(typed('do Y instead', 't1'))
  await w.clock.settle()
  await $.turn.complete(answered)
  // The reconnect runs and reports while the prompt, typed over t1, is still on its way in.
  await w.clock.advance(1000)
  expect(w.commands).toEqual(['mcp reconnect claude-in-chrome'])
  expect(w.prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(w.toasts).toContain(STALE_TOAST)
  w.enter('do Y instead')
  await sent
})

test("the person's message from the app (the bridge) counts as the terminal's does", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Carry on with X.' })
  await $.turn.complete(answered)
  await $.prompt.submit(typed('wait', undefined, 'bridge'))
  await w.clock.advance(1000)
  expect(w.prompts).toEqual(['wait', STALE('Carry on with X.')])
  expect(w.toasts).toContain(STALE_TOAST)
})

test("another plugin's resume runs first, not the person's: the resume still goes as a new message", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Run the tests.' })
  await $.turn.complete(answered)
  const woke = 'The self-wake plugin sent a message: check the deploy.'
  await $.prompt.submit({ text: woke, wait: false, origin: { kind: 'plugin', name: 'self-wake' } })
  await $.turn.start({ text: woke, turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('Run the tests.'))).toHaveLength(1)
  expect(w.toasts).not.toContain(STALE_TOAST)
})

test("the person types while idle after the arm, before the reconnect reports: the confirmation's turn answers that message first", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Carry on with X.' })
  await $.turn.complete(answered)
  await $.prompt.submit(typed('hold on'))
  await w.clock.advance(1000)
  expect(w.prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(w.prompts).toContain(STALE('Carry on with X.'))
})

test("a dropped person's prompt leaves no mark: typed mid-turn and dropped after the arm, or dropped while idle", async ($, on) => {
  const w = engine(on)
  w.hold('blocked one')
  w.block('blocked two', 'a UserPromptSubmit hook blocked it')
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'First resume.' })
  const sent = $.prompt.submit(typed('blocked one', 't1'))
  await w.clock.settle()
  await $.turn.complete(answered)
  // The arm was made marked by it; the drop beneath takes the mark back.
  w.drop('blocked one', 'a UserPromptSubmit hook blocked it')
  expect((await sent).drop).toBe('a UserPromptSubmit hook blocked it')
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('First resume.'))).toHaveLength(1)

  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Second resume.' })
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
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Carry on with X.' })
  const one = $.prompt.submit(typed('first', 't1'))
  const two = $.prompt.submit(typed('second', 't1'))
  await w.clock.settle()
  await $.turn.complete(answered)
  w.enter('first')
  w.drop('second', 'blocked')
  await one
  await two
  await w.clock.advance(1000)
  expect(w.prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(w.toasts).toContain(STALE_TOAST)
})

test("a slash command typed mid-turn is the person's message too: it is answered first", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Carry on with X.' })
  await $.prompt.submit({ ...typed('/review the diff', 't1'), command: { name: 'review', args: 'the diff' } })
  await $.turn.complete(answered)
  await w.clock.advance(1000)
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
  // t0 queues nothing; both prompts then enter, batched into one turn, t1, which queues the reconnect.
  await $.turn.complete({ ...answered, turnId: 't0' })
  w.enter('first')
  w.enter('second')
  await one
  await two
  await $.turn.start({ text: 'first\nsecond', turnId: 't1' })
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Carry on with X.' })
  await $.turn.complete(answered)
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('Carry on with X.'))).toHaveLength(1)
  expect(w.toasts).not.toContain(STALE_TOAST)
})

test("the review's case: an earlier short reply ('y') never marks a later, unrelated arm", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  // "y", typed over t0 and read inside it: no turn of its own.
  await $.prompt.submit(typed('y', 't0'))
  await $.turn.complete({ ...answered, turnId: 't0' })
  await $.turn.start({ text: 'go on with the deploy', turnId: 't1' })
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Retry the deploy.' })
  await $.turn.complete(answered)
  const note = '<task-notification>yes: the build finished, and every test passed.</task-notification>'
  await $.prompt.submit({ text: note, wait: false, origin: { kind: 'task-notification' } })
  await $.turn.start({ text: note, turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('Retry the deploy.'))).toHaveLength(1)
  expect(w.toasts).not.toContain(STALE_TOAST)
})

test('the turns a prompt was typed over are all forgotten at each main-loop turn end; a subagent\'s turn end forgets none', async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  // Typed over tX, a turn whose end never comes here: forgotten at t1's end all the same.
  await $.prompt.submit(typed('first', 'tX'))
  await $.turn.complete(answered)
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'First resume.' })
  await $.turn.complete({ ...answered, turnId: 'tX' })
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('First resume.'))).toHaveLength(1)

  // A subagent's turn ending meanwhile keeps the mark for the main loop's turn.
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Second resume.' })
  await $.prompt.submit(typed('second', 't3'))
  await $.turn.complete({ ...answered, turnId: 'a-t1', agentId: 'a1' })
  await $.turn.complete({ ...answered, turnId: 't3' })
  await w.clock.advance(1000)
  expect(w.prompts.some(p => p.includes('Resume: Second resume.'))).toBe(false)
  expect(w.prompts).toContain(STALE('Second resume.'))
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
  await $.tool.call({ tool: TOOL, server: 'claude-in-chrome', resume: 'Carry on with X.' })
  const sent = $.prompt.submit(typed(words, 't1'))
  const blocked = $.prompt.submit(typed(dropped, 't1', 'bridge'))
  await w.clock.settle()
  await $.turn.complete(answered)
  w.enter(words)
  w.drop(dropped, 'blocked')
  await sent
  await blocked
  await $.turn.start({ text: words, turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await w.clock.advance(1000)
  // The arm, its mark and its report all ran.
  expect(w.toasts).toContain(STALE_TOAST)
  // Every value written to state is among what was seen: the queued reconnect, then its clearing.
  expect(w.seen.filter(said => said.includes('"key":"queued"')).length).toBeGreaterThanOrEqual(2)
  const everything = [...w.seen, ...w.toasts, ...w.commands, JSON.stringify(w.session.appended())].join('\n')
  expect(everything).not.toContain(words)
  expect(everything).not.toContain(dropped)
})
