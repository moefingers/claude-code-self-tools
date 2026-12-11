import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { GO_IDLE, idleWords, WHY_IDLE } from '../hooks/at-idle'
import { CLOUD_START_SCRIPT } from '../hooks/cloud-start'

const TOOL = 'mcp__self-reload__reload_plugins_after_turn'
const HOUR = 60 * 60 * 1000

/**
 * The engine beneath the plugin. `reload` is what the reload command does: return (it left this
 * module in place), hang (it replaced this module, whose continuation never comes back in time), or
 * be refused. `refuse`: why the engine drops a prompt the plugin submits; left out, it enters.
 */
function engine(on: On, { reload = 'returns', cloud, refuse }: { reload?: 'returns' | 'hangs' | 'refused' | 'skips'; cloud?: 'cloud' | 'session'; refuse?: string } = {}) {
  // #126: the `claude --cloud` start check (cloud-start.ts): with `cloud`, the Windows folder is set and its run answers
  // that word; without, there is no Windows folder, so it reads unknown and the plugin acts as ever.
  const checks: string[] = []
  if (cloud !== undefined) {
    mock.env(on, { SystemRoot: 'C:\\Windows' })
    on('process.run', (_, e) => {
      if (e.init?.stdin !== CLOUD_START_SCRIPT) return { deny: 'no other process in this test' }
      checks.push(cloud)
      return { value: { exitCode: 0, stdout: `${cloud}\r\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
  }
  const commands: string[] = []
  const prompts: string[] = []
  const toasts: string[] = []
  /** Everything the plugin handed the engine, as JSON (the person's own prompts aside): where the no-leak test looks. */
  const seen: string[] = []
  /** The pending record as each write left it: what the next module would read. */
  const pendings: unknown[] = []
  /**
   * The person's prompts the test holds at the bottom (`hold`), by text, each entering or dropped when the test says, as
   * Claude Code holds one typed over a running turn until its own turn; and those it drops at once (`block`).
   */
  const plan = new Map<string, 'hold' | { drop: string }>()
  const held = new Map<string, (drop: string | undefined) => void>()
  const clock = mock.clock(on)
  const session = mock.session(on)
  on('state.set', (_, e, next) => {
    seen.push(JSON.stringify(e))
    if (e.key === 'pending') pendings.push(e.value)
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
    const planned = isPerson ? plan.get(e.text) : undefined
    if (planned === 'hold') {
      const drop = await new Promise<string | undefined>(resolve => held.set(e.text, resolve))
      if (drop !== undefined) return { drop }
    } else if (planned !== undefined) return { drop: planned.drop }
    if (!isPerson && refuse !== undefined) return { drop: refuse }
    prompts.push(e.text)
    return { text: e.text }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('command.run', async (_, e, next) => {
    seen.push(JSON.stringify(e))
    commands.push(e.command)
    if (reload === 'refused') return next(e)
    if (reload === 'hangs') await clock.sleep(HOUR)
    if (reload === 'skips') {
      return {
        text: 'Reloading would change the MCP tools, so your next message will re-read the whole conversation instead of using the cache. Run /reload-plugins --force to apply.',
      }
    }
    return { text: 'Reloaded 3 plugins.' }
  })
  /** Lets a held prompt enter, or drops it with `why`; the test then awaits its submit, the clock still. */
  const release = (text: string, why?: string) => {
    held.get(text)?.(why)
    held.delete(text)
  }
  return {
    checks,
    commands,
    prompts,
    toasts,
    clock,
    session,
    seen,
    pendings,
    hold: (text: string) => void plan.set(text, 'hold'),
    block: (text: string, why: string) => void plan.set(text, { drop: why }),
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

/** The tool's confirmation, which every reload that ran sends, resume or not. */
const CONFIRMED = 'self-reload: reloaded. You may continue.'
/** The paragraph every queuing tool's description ended with before the confirmation, which no description says now. */
const OLD_IDLE = 'go idle at once: end your turn, and do nothing more until it has run'
const STALE_TOAST = 'Resume held back: your message came after the reload was queued, so Claude answers it first.'
/** The report when the person's message came after the reload was queued: still a turn, the resume only as what it was. */
const stale = (resume: string, line = CONFIRMED) => `${line} The person's message came after the reload was queued: answer it first. The resume you gave was: ${resume}`

test('the reload runs once the turn ends, and the resume is sent once', async ($, on) => {
  const { commands, prompts, clock } = engine(on)
  await $.session.start(start)

  const queued = await $.tool.call({ tool: TOOL, resume: ' Try the edited tool. ' })
  expect(queued.deny).toBeUndefined()
  expect(commands).toEqual([])

  await $.turn.complete(answered)
  expect(commands).toEqual([])
  await clock.advance(1000)
  expect(commands).toEqual(['reload-plugins'])
  expect(prompts).toEqual([`${CONFIRMED} Resume: Try the edited tool.`])

  // A later start, and a later turn's end, send and run nothing more.
  await $.session.start(start)
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(commands).toEqual(['reload-plugins'])
  expect(prompts).toHaveLength(1)
})

test('a module the reload started sends the resume from its start, and only once', async ($, on) => {
  const { commands, prompts, clock } = engine(on, { reload: 'hangs' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, resume: 'Run the new tool once.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual(['reload-plugins'])
  expect(prompts).toEqual([])

  // The reloaded module starts: it finds the resume in $.state and sends it after the confirmation.
  await $.session.start(start)
  await clock.settle()
  expect(prompts).toEqual([`${CONFIRMED} Resume: Run the new tool once.`])

  // Another start, and the old module's command coming back at last, send nothing more.
  await $.session.start(start)
  await clock.advance(HOUR)
  expect(prompts).toHaveLength(1)
})

for (const cloud of ['cloud', 'session'] as const) {
  test(`#126: a start that finds a reload's record, where the check answers ${cloud}: ${cloud === 'cloud' ? 'nothing is sent, said or taken' : 'its resume is sent, as ever'}`, async ($, on) => {
    const { prompts, toasts, checks, clock } = engine(on, { reload: 'hangs', cloud })
    await $.session.start(start)
    // No record at the first start: nothing to ask.
    expect(checks).toEqual([])
    await $.tool.call({ tool: TOOL, resume: 'Run the new tool once.' })
    await $.turn.complete(answered)
    await clock.advance(1000)
    await $.session.start(start)
    await clock.settle()
    expect(prompts).toEqual(cloud === 'cloud' ? [] : [`${CONFIRMED} Resume: Run the new tool once.`])
    expect(toasts.includes('Plugins reloaded.')).toBe(cloud !== 'cloud')
    expect(checks).toEqual([cloud])
  })
}

test('without resume, the call answers one queued line, and the reload sends the confirmation alone', async ($, on) => {
  const { commands, prompts, toasts, clock } = engine(on)
  await $.session.start(start)

  const queued = await $.tool.call({ tool: TOOL })
  expect(queued.result).toBe(`Queued: plugin reload after this turn. Go idle until «${CONFIRMED}».`)
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual(['reload-plugins'])
  expect(prompts).toEqual([CONFIRMED])
  expect(toasts.some(t => /Plugins reloaded/.test(t))).toBe(true)
})

test('with resume, the call answers the same one queued line', async ($, on) => {
  engine(on)
  await $.session.start(start)
  expect((await $.tool.call({ tool: TOOL, resume: 'Try the edited tool.' })).result).toBe(`Queued: plugin reload after this turn. Go idle until «${CONFIRMED}».`)
})

test('a refused reload is told to the person, and the not-done line says it did not run, with the resume after it', async ($, on) => {
  const { prompts, toasts, clock } = engine(on, { reload: 'refused' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, resume: 'Go on.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(toasts.some(t => /didn't run/.test(t))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-reload: not reloaded \(the reload didn't run: .+\)\. You may continue\. Resume: Go on\.$/)
})

test('a reload the command skips is not called a reload: the not-done line says it was skipped', async ($, on) => {
  const { prompts, toasts, clock } = engine(on, { reload: 'skips' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, resume: 'Go on.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(toasts.some(t => t.startsWith('Plugin reload skipped:'))).toBe(true)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-reload: not reloaded \(skipped: .+--force to apply\)\. You may continue\. Resume: Go on\.$/)
})

test('a refused reload with no resume sends the not-done line alone, a turn of its own', async ($, on) => {
  const { prompts, clock, session } = engine(on, { reload: 'refused' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^self-reload: not reloaded \(the reload didn't run: .+\)\. You may continue\.$/)
  expect(JSON.stringify(session.appended())).not.toContain('not reloaded')
})

test('an interrupted turn cancels the reload and its resume; the not-done line is a note, never a turn', async ($, on) => {
  const { commands, prompts, toasts, clock, session } = engine(on)
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, resume: 'Go on.' })
  await $.turn.complete({ ...answered, isAborted: true, reason: 'aborted' })
  await clock.advance(1000)
  expect(commands).toEqual([])
  expect(prompts).toEqual([])
  expect(toasts.some(t => /cancelled/.test(t))).toBe(true)
  expect(JSON.stringify(session.appended())).toContain("self-reload: not reloaded (the turn didn't finish). You may continue.")
})

test("a report the engine won't take as a prompt goes to the model as a note, word for word", async ($, on) => {
  const { prompts, toasts, clock, session } = engine(on, { refuse: 'the session is closing' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, resume: 'Try the edited tool.' })
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(prompts).toEqual([])
  expect(toasts).toContain('Reload report not sent: the session is closing. It waits as a note for the next message.')
  expect(JSON.stringify(session.appended())).toContain(`${CONFIRMED} Resume: Try the edited tool.`)
})

test('a subagent is refused, and nothing is queued', async ($, on) => {
  const { commands, clock } = engine(on)
  await $.session.start(start)

  const refused = await $.tool.call({ tool: TOOL, resume: 'Go on.', agentId: 'a1' })
  expect(refused.deny).toMatch(/subagent/)
  await $.turn.complete(answered)
  await clock.advance(1000)
  expect(commands).toEqual([])
})

test('L3: a reload whose report comes over 10 minutes late says it reloaded, as a note, the resume only as what was asked', async ($, on) => {
  const { prompts, toasts, clock, session } = engine(on, { reload: 'hangs' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL, resume: 'Go on.' })
  await $.turn.complete(answered)
  await clock.advance(11 * 60 * 1000)
  // The module the reload started takes the record up: the plugins did reload.
  await $.session.start(start)
  await clock.settle()
  expect(prompts).toEqual([])
  expect(toasts).toContain('Plugins reloaded, over 10 minutes after the reload was queued: its resume is not sent as a turn.')
  const notes = JSON.stringify(session.appended())
  expect(notes).toContain(
    `${CONFIRMED} Its report came over 10 minutes after the reload was queued, so it is a note, not a turn of its own, and the resume isn't sent as the next step. The resume you gave was: Go on.`,
  )
  expect(notes).not.toContain('not reloaded')
  await clock.advance(HOUR)
  expect(prompts).toEqual([])
})

test('L3: with no resume, the late report is the confirmation as a note, saying why it is not a turn', async ($, on) => {
  const { prompts, clock, session } = engine(on, { reload: 'hangs' })
  await $.session.start(start)

  await $.tool.call({ tool: TOOL })
  await $.turn.complete(answered)
  await clock.advance(11 * 60 * 1000)
  await $.session.start(start)
  await clock.settle()
  expect(prompts).toEqual([])
  expect(JSON.stringify(session.appended())).toContain(`${CONFIRMED} Its report came over 10 minutes after the reload was queued, so it is a note, not a turn of its own.`)
})

test("the owner's design: the description says the tool runs only when the session is idle, behind anything waiting", async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const said = registeredDescriptions.at(-1) ?? ''
  expect(said).toContain(
    "It runs once the session is idle, behind anything already waiting (a message typed during this turn, a background task's notification), so a nonstop stream of work may hold it back a long time. Nothing waiting is lost.",
  )
})

test("the owner's A: the step starts the moment the turn's end returns, with no half-second beat", async ($, on) => {
  const { commands, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL })
  await $.turn.complete(answered)
  expect(commands).toEqual([])
  await clock.advance(1)
  expect(commands).toHaveLength(1)
})

test('the description ends with the one instruction: go idle until the confirmation', async ($, on) => {
  engine(on)
  await $.session.start(start)
  const said = registeredDescriptions.at(-1) ?? ''
  expect(said.endsWith(idleWords(CONFIRMED))).toBe(true)
  expect(said.endsWith(`${GO_IDLE} «${CONFIRMED}» confirming it.`)).toBe(true)
  expect(said).not.toContain(OLD_IDLE)
  expect(said).not.toContain(WHY_IDLE)
})

test("the person's turn after the reload was queued, before it ran: the reload runs, and its report still starts a turn, saying to answer the person first", async ($, on) => {
  const { commands, prompts, toasts, session, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, resume: 'Carry on with X.' })
  // The person types during the turn ("stop, don't do X"), over t1: it waits, and its turn runs first.
  await $.prompt.submit(typed("stop, don't do X", 't1'))
  await $.turn.complete(answered)
  await $.turn.start({ text: "stop, don't do X", turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(commands).toEqual(['reload-plugins'])
  // The session idled on the person's message, waiting for the confirmation: the report ends that wait, and the old
  // "go on" is never the next step.
  expect(prompts).toEqual(["stop, don't do X", stale('Carry on with X.')])
  expect(prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(toasts).toContain(STALE_TOAST)
  expect(JSON.stringify(session.appended())).not.toContain('Carry on with X.')
})

test("a task's notification turn first, not the person's: the resume still goes as a new message", async ($, on) => {
  const { commands, prompts, session, clock } = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, resume: 'Run the tests.' })
  await $.turn.complete(answered)
  const note = '<task-notification>The tests finished: 3 failed.</task-notification>'
  await $.prompt.submit({ text: note, wait: false, origin: { kind: 'task-notification' } })
  await $.turn.start({ text: note, turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await clock.advance(1000)
  expect(commands).toEqual(['reload-plugins'])
  expect(prompts).toEqual([note, `${CONFIRMED} Resume: Run the tests.`])
  expect(JSON.stringify(session.appended())).not.toContain('answer it first')
})

// The person's message, by turn id: no prompt text is held. The turn a prompt was typed over ends before that
// prompt's own next(e) resolves, so these hold the person's prompt at the bottom, as Claude Code does, until its turn.

test("the person types mid-turn and the model arms at that turn's end: the pending record is marked, and the resume is held back", async ($, on) => {
  const w = engine(on)
  w.hold('do Y instead')
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, resume: 'Carry on with X.' })
  const sent = $.prompt.submit(typed('do Y instead', 't1'))
  await w.clock.settle()
  await $.turn.complete(answered)
  // The arm is marked here at once; the record, which the module the reload starts reads, by the prompt's turn's start.
  expect(w.pendings).toEqual([{ resume: 'Carry on with X.', at: expect.any(Number) }])
  w.enter('do Y instead')
  await sent
  await $.turn.start({ text: 'do Y instead', turnId: 't2' })
  expect(w.pendings.at(-1)).toEqual({ resume: 'Carry on with X.', at: expect.any(Number), turnSince: true })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await w.clock.advance(1000)
  expect(w.prompts).toEqual(['do Y instead', stale('Carry on with X.')])
  expect(w.toasts).toContain(STALE_TOAST)
})

test('the mark survives the reload: the module it starts holds the resume back too', async ($, on) => {
  const w = engine(on, { reload: 'hangs' })
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, resume: 'Run the new tool once.' })
  await $.turn.complete(answered)
  await $.prompt.submit(typed('wait, not yet', undefined, 'bridge'))
  await w.clock.advance(1000)
  expect(w.commands).toEqual(['reload-plugins'])
  await $.session.start(start)
  await w.clock.settle()
  expect(w.prompts).toEqual(['wait, not yet', stale('Run the new tool once.')])
  expect(w.toasts).toContain(STALE_TOAST)
})

test("another plugin's resume runs first, not the person's: the resume still goes as a new message", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, resume: 'Run the tests.' })
  await $.turn.complete(answered)
  const woke = 'The self-wake plugin sent a message: check the deploy.'
  await $.prompt.submit({ text: woke, wait: false, origin: { kind: 'plugin', name: 'self-wake' } })
  await $.turn.start({ text: woke, turnId: 't2' })
  await $.turn.complete({ ...answered, turnId: 't2' })
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('Run the tests.'))).toHaveLength(1)
  expect(w.toasts).not.toContain(STALE_TOAST)
})

test('the person types while idle after the arm, before the reload reports: the record is marked, and the resume is held back', async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, resume: 'Carry on with X.' })
  await $.turn.complete(answered)
  await $.prompt.submit(typed('hold on'))
  expect(w.pendings.at(-1)).toEqual({ resume: 'Carry on with X.', at: expect.any(Number), turnSince: true })
  await w.clock.advance(1000)
  expect(w.prompts).toEqual(['hold on', stale('Carry on with X.')])
  expect(w.prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
})

test("a dropped person's prompt leaves no mark: the record is never marked, and the resume follows the confirmation", async ($, on) => {
  const w = engine(on)
  w.hold('blocked one')
  w.block('blocked two', 'a UserPromptSubmit hook blocked it')
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, resume: 'First resume.' })
  const sent = $.prompt.submit(typed('blocked one', 't1'))
  await w.clock.settle()
  await $.turn.complete(answered)
  w.drop('blocked one', 'a UserPromptSubmit hook blocked it')
  expect((await sent).drop).toBe('a UserPromptSubmit hook blocked it')
  expect(w.pendings).toEqual([{ resume: 'First resume.', at: expect.any(Number) }])
  await w.clock.advance(1000)
  expect(w.prompts).toEqual([`${CONFIRMED} Resume: First resume.`])

  await $.tool.call({ tool: TOOL, resume: 'Second resume.' })
  await $.turn.complete({ ...answered, turnId: 't3' })
  expect((await $.prompt.submit(typed('blocked two'))).drop).toBe('a UserPromptSubmit hook blocked it')
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('Second resume.'))).toHaveLength(1)
  expect(w.toasts).not.toContain(STALE_TOAST)
})

test("a dropped prompt takes back only its own mark: another person's prompt that entered marks the record", async ($, on) => {
  const w = engine(on)
  w.hold('first')
  w.hold('second')
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, resume: 'Carry on with X.' })
  const one = $.prompt.submit(typed('first', 't1'))
  const two = $.prompt.submit(typed('second', 't1'))
  await w.clock.settle()
  await $.turn.complete(answered)
  w.enter('first')
  w.drop('second', 'blocked')
  await one
  await two
  await $.turn.start({ text: 'first', turnId: 't2' })
  expect(w.pendings.at(-1)).toEqual({ resume: 'Carry on with X.', at: expect.any(Number), turnSince: true })
  await w.clock.advance(1000)
  expect(w.prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(w.prompts).toContain(stale('Carry on with X.'))
  expect(w.toasts).toContain(STALE_TOAST)
})

test('a prompt typed over the arm\'s turn and still in flight when the reload reports counts here: the resume is held back', async ($, on) => {
  const w = engine(on)
  w.hold('one more thing')
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, resume: 'Carry on with X.' })
  const sent = $.prompt.submit(typed('one more thing', 't1'))
  await w.clock.settle()
  await $.turn.complete(answered)
  await w.clock.advance(1000)
  expect(w.commands).toEqual(['reload-plugins'])
  expect(w.prompts).toEqual([stale('Carry on with X.')])
  expect(w.toasts).toContain(STALE_TOAST)
  w.enter('one more thing')
  await sent
})

test("a slash command typed mid-turn is the person's message too: the resume is held back", async ($, on) => {
  const w = engine(on)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, resume: 'Carry on with X.' })
  await $.prompt.submit({ ...typed('/review the diff', 't1'), command: { name: 'review', args: 'the diff' } })
  await $.turn.complete(answered)
  await w.clock.advance(1000)
  expect(w.prompts.some(p => p.includes('Resume: Carry on with X.'))).toBe(false)
  expect(w.prompts).toContain(stale('Carry on with X.'))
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
  await $.tool.call({ tool: TOOL, resume: 'Carry on with X.' })
  await $.turn.complete(answered)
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
  await $.tool.call({ tool: TOOL, resume: 'Retry the deploy.' })
  await $.turn.complete(answered)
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
  await $.turn.complete(answered)
  await $.tool.call({ tool: TOOL, resume: 'First resume.' })
  await $.turn.complete({ ...answered, turnId: 'tX' })
  await w.clock.advance(1000)
  expect(w.prompts.filter(p => p.includes('First resume.'))).toHaveLength(1)

  await $.tool.call({ tool: TOOL, resume: 'Second resume.' })
  await $.prompt.submit(typed('second', 't3'))
  await $.turn.complete({ ...answered, turnId: 'a-t1', agentId: 'a1' })
  await $.turn.complete({ ...answered, turnId: 't3' })
  await w.clock.advance(1000)
  expect(w.prompts.some(p => p.includes('Resume: Second resume.'))).toBe(false)
  expect(w.prompts).toContain(stale('Second resume.'))
  expect(w.toasts).toContain(STALE_TOAST)
})

/** A marker no file holds: 16 random bytes, made as the test runs. */
function marker(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return `marker-${[...bytes].map(b => b.toString(16).padStart(2, '0')).join('')}`
}

test("no prompt text is kept: the person's words reach no state, toast, note, log line or command", async ($, on) => {
  const w = engine(on, { reload: 'hangs' })
  const words = marker()
  const dropped = marker()
  expect(words).not.toBe(dropped)
  w.hold(words)
  w.hold(dropped)
  await $.session.start(start)
  await $.tool.call({ tool: TOOL, resume: 'Carry on with X.' })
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
  // The reload started its module: the mark it read, and the note it gave.
  await $.session.start(start)
  await w.clock.settle()
  expect(w.toasts).toContain(STALE_TOAST)
  expect(w.pendings.length).toBeGreaterThanOrEqual(2)
  const everything = [...w.seen, ...w.toasts, ...w.commands, JSON.stringify(w.pendings), JSON.stringify(w.session.appended())].join('\n')
  expect(everything).not.toContain(words)
  expect(everything).not.toContain(dropped)
})
