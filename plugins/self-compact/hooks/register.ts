// A session compacts itself as it closes one piece of work and moves to the next. The model calls
// compact_after_turn with what the summary must keep; compaction can't run while a turn does ($.session.compact
// rejects then), so the call is queued and runs once the turn has ended. An interrupted turn
// cancels it. Only the main conversation compacts this way, never a subagent. Once compacted, the
// session sends itself the confirmation (at-idle.ts), a turn of its own, with `resume` after it; a
// compaction that can't run sends the not-done line. One per compaction, so a resumed turn compacts
// again only by calling the tool again. The summary is asked to end with the instruction to wait for
// the confirmation, so a compacted session that something else reaches first still waits for it. A
// person's message that came after the call (typed over the turn, or while the compaction waits) is
// such a thing: the session idles on it, so the confirmation's turn says to answer it first, and gives
// the resume only as what was asked, never as `Resume:` (the person's "stop" isn't answered by "go on").
//
// While a compaction waits on this module's timer ('idle', or the retry a beat after a rejection), a
// plugin reload would replace the module and its timer with no word. So `owed` in $.state holds the
// not-done line meanwhile; the module the reload starts sends it at its session.start, and the timer,
// should it still fire, finds the line taken and stands down. Each takes it with a compare-and-set.
//
// `when` (the owner's choice, given to the session): 'between-turns', the default, compacts from the turn's end
// itself, so it holds the session before a message queued during the turn can start its own; 'idle' waits a beat,
// as before, so anything queued goes first. Either way a turn that got there first puts it off to that turn's end.
// Compacting is the one step here Claude Code lets a plugin take between turns: a command (/exit, /clear,
// /resume, /reload-plugins, /mcp, /rename) is queued behind what is waiting, at the lowest priority.
//
// The compact reminder (#72, reminder.ts), off unless `compactReminder` sets context levels, adds one polite line to
// the session's next turn at a turn's end past a level, in case a session that finished a piece forgot to compact.
// compact_reminder (#76) sets a conversation's own levels in place of the setting's, or says where they stand.
import type { EngineInterface, Register } from 'claude-code'
import type { Owed, Queued } from '../types'
import { confirmation, followedBy, idleWords, notDoneLine, queuedLine, RELOADED_FIRST } from './at-idle'
import { configureMoving, moveBegins, startBegins } from './moving'
import { configureReminder, forgetReminded, MAX_LEVELS, NOTE_MAX, remind, reminderTool, sayWhyOff } from './reminder'
import { configureUpdateCheck, loadUpdateCheck, withUpdateNotice } from './update-check'

const queued = { plugin: 'self-compact', key: 'queued' } as const
const owed = { plugin: 'self-compact', key: 'owed' } as const

/** A beat after the turn's end, so the turn is no longer running when compaction starts. */
const SETTLE_MS = 500

const PLUGIN = 'self-compact'

/** The confirmation, sent once the compaction has run. */
const CONFIRMED = confirmation(PLUGIN, 'compacted')

/** The not-done line, sent when the compaction can't run. */
const notCompacted = (reason: string): string => notDoneLine(PLUGIN, 'not compacted', reason)

/** The not-done line a compaction on this module's timer owes the session, should a plugin reload come first. */
const RELOADED_LINE = notCompacted(RELOADED_FIRST)

/**
 * The person's message, known by the turn it came in over, never by its words: no prompt text is held, hashed or
 * logged (as self-mcp tells it). A prompt from the composer or the app's bridge (prompt.submit's origin) counts, from
 * its prompt.submit until it settles: one that comes while a compaction is armed marks that arm; one typed over a
 * running main-loop turn (prompt.submit's `turnId`) marks the arm that turn's end makes. The marks are made before
 * `next(e)`, and a prompt dropped beneath takes back its own. A task's notification, a peer's message and a plugin's
 * prompt have other origins, and a subagent's turn makes no arm.
 */
type Typed = { entered: boolean; arms: Set<Arm> }
/** One compaction armed at a turn's end: stale once a person's prompt that marked it entered, or while one in flight holds it. */
type Arm = { sure: boolean; marks: Set<Typed> }
/** The compactions armed and not yet confirmed. */
const openArms = new Set<Arm>()
/** The main-loop turns a person's prompt was typed over, each with those prompts. Emptied at each main-loop turn's end, once its arm is made. */
const typedOver = new Map<string, Set<Typed>>()

const isStale = (arm: Arm): boolean => arm.sure || arm.marks.size > 0

function mark(arm: Arm, typed: Typed): void {
  if (typed.entered) arm.sure = true
  else {
    arm.marks.add(typed)
    typed.arms.add(arm)
  }
}

/** At a person's prompt, before it enters: every open arm marked, and the turn it was typed over noted. */
function personTyped(turnId: string | undefined): Typed {
  const typed: Typed = { entered: false, arms: new Set() }
  for (const arm of openArms) mark(arm, typed)
  if (turnId !== undefined) typedOver.set(turnId, (typedOver.get(turnId) ?? new Set<Typed>()).add(typed))
  return typed
}

/** The prompt entered: what it marked stays marked. */
function personEntered(typed: Typed): void {
  typed.entered = true
  for (const arm of typed.arms) {
    arm.marks.delete(typed)
    arm.sure = true
  }
  typed.arms.clear()
}

/** The prompt was dropped: its marks taken back, and its turn no longer held for it. */
function personDropped(typed: Typed, turnId: string | undefined): void {
  for (const arm of typed.arms) arm.marks.delete(typed)
  typed.arms.clear()
  if (turnId === undefined) return
  const held = typedOver.get(turnId)
  held?.delete(typed)
  if (held?.size === 0) typedOver.delete(turnId)
}

/** At a main-loop turn's end: its arm, marked by the person's prompts typed over the turn. */
function armAt(turnId: string): Arm {
  const arm: Arm = { sure: false, marks: new Set() }
  for (const typed of typedOver.get(turnId) ?? []) mark(arm, typed)
  openArms.add(arm)
  return arm
}

/** An arm whose compaction has said how it went, or put off to a later turn, or that holds nothing: it is marked no more. */
function closeArm(arm: Arm): void {
  openArms.delete(arm)
  for (const typed of arm.marks) typed.arms.delete(arm)
  arm.marks.clear()
}

/** The line the summary ends with, so a compacted session still waits for its confirmation. */
const KEEP_WAITING = idleWords(CONFIRMED)

/** What the summarizer is asked: what the session said to keep, then to end the summary with KEEP_WAITING. */
const summaryInstructions = (keep: string): string => `${keep}\n\nEnd the summary with this line, word for word: ${KEEP_WAITING}`

const DESCRIPTION = [
  'Compacts this conversation once the current turn ends, as /compact does, so the next piece of work starts with room to go deep.',
  'Call it when you are closing one piece of work in your area and moving to the next: the piece merged or handed off, and its notes written where your notes live.',
  'Never mid-piece, and never when the next step needs detail the summary would drop.',
  "`keep` is what the summary must hold on to: your area's open threads, PR numbers and heads, decisions, and where your notes are.",
  '`resume` follows the confirmation: the next piece and where its details are. Leave it out only when the next step waits on someone else.',
  "`when`: 'between-turns' (the default) compacts right as this turn ends, ahead of anything queued meanwhile, which then runs on the compacted conversation; 'idle' compacts half a second after a turn ends, only if no turn has started by then, so anything queued goes first: under a nonstop stream of work and notifications that may be the distant future.",
  idleWords(CONFIRMED),
].join(' ')

/** compact_reminder: it answers at once and queues nothing, so it ends with no words about going idle. */
const REMINDER_DESCRIPTION = [
  "Sets this conversation's own compact reminder levels, in place of the compactReminder setting's, or says what they are now.",
  'The reminder is one polite line added to your next turn when the context window passes a level, pointing to compact_after_turn; nothing is required.',
  `\`levels\`: a comma-separated list of at most ${MAX_LEVELS}, each a percentage of the window (40%) or a token count (300k or 300000), such as "40%, 70%". "off" or "" drops this conversation's own levels, and the setting's stand again.`,
  'They last across a compaction, a restart and a resume of this conversation, and apply to no other.',
  `\`notes\` (optional, with \`levels\`): a note of your own for a level, one line of plain text (no angle brackets) of at most ${NOTE_MAX} characters, shown back to you with that level's reminder, such as {"60%": "write the notes file first"}.`,
  'Levels the window already stands past are marked reminded, with no line.',
  "In a process's first seconds (every new session included) and in the seconds after a /clear or a /resume, while the session's id may still name another conversation, it sets nothing and says how long to wait.",
  'With no arguments it says the levels, where they come from (this conversation or the setting), which have passed since the last compaction, and where the window stands.',
  'It answers at once and queues nothing.',
].join(' ')

/** When a compaction runs: as the turn ends (the default), or once the session is idle. */
const WHEN = ['between-turns', 'idle'] as const

/** What is queued: `resume`, `when` and `turnSince` only when they say something, since stored state holds no undefined. */
const entry = (keep: string, resume: string | undefined, when?: Queued['when'], turnSince = false): Queued => ({
  keep,
  ...(resume === undefined ? {} : { resume }),
  ...(when === 'idle' ? { when } : {}),
  ...(turnSince ? { turnSince: true as const } : {}),
})

/** Trimmed text, or undefined when it is not a string or is blank. */
function text(raw: unknown): string | undefined {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  return trimmed === '' ? undefined : trimmed
}

/** Tells the model on its next turn, in a row it reads and the person doesn't see as typed. */
async function tellModel($: EngineInterface, note: string): Promise<void> {
  try {
    await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: note }] } })
  } catch {
    // The toast has told the person; there is no other way to reach the model.
  }
}

/**
 * Sends a confirmation or not-done line as a new turn, so the session that idled waiting for it goes on. One the engine
 * drops or refuses is left as a note, which the next turn reads.
 */
async function sendLine($: EngineInterface, line: string): Promise<void> {
  try {
    const sent = await $.prompt.submit({ text: line })
    if (sent.drop === undefined) return
    $.ui.toast(`Confirmation not sent: ${sent.drop}. The model has it as a note.`)
  } catch {
    $.ui.toast('Confirmation not sent; the model has it as a note for the next message.')
  }
  await tellModel($, line)
}

/** While a compaction waits on this module's timer: the not-done line the next module sends, should a reload come first. */
async function oweLine($: EngineInterface): Promise<void> {
  await $.state.set(owed, { line: RELOADED_LINE, at: await $.clock.now() })
}

/** Takes the owed line, once, by compare-and-set: the line when this call took it, undefined when none is there. */
async function claimOwed($: EngineInterface): Promise<Owed | undefined> {
  const held = await $.state.get(owed)
  if (!held.value) return undefined
  return (await $.state.set(owed, null, { ifVersion: held.version })).isSet ? held.value : undefined
}

/**
 * The confirmation, or the not-done line, as a turn of its own. When a person's message came after the call, the
 * session idled on it, so the line says to answer it first, and gives the resume only as what was asked.
 */
function finalLine(line: string, resume: string | undefined, isPersonFirst: boolean): string {
  if (!isPersonFirst) return followedBy(line, 'Resume', resume)
  const asked = resume === undefined ? '' : ` The resume you gave was: ${resume}`
  return `${line} The person's message came after the compaction was queued: answer it first.${asked}`
}

/**
 * Runs the compaction, then sends its confirmation or not-done line. `owes`: it waited on this module's timer, so it
 * first takes the owed line; gone, the module a reload started has said it didn't run, and this stands down.
 */
async function compactNow($: EngineInterface, value: Queued, arm: Arm, retried = false, owes = false): Promise<void> {
  const { keep, resume, when } = value
  if (owes && (await claimOwed($)) === undefined) {
    closeArm(arm)
    return
  }
  $.ui.status(undefined)
  let skipped: string | undefined
  try {
    const done = await $.session.compact({ instructions: summaryInstructions(keep) })
    skipped = done.skip
  } catch {
    // Between turns, the engine may still count the turn as running: once more, a beat later, as 'idle' would.
    if (when !== 'idle' && !retried) {
      await oweLine($)
      $.clock.after(SETTLE_MS, () => void compactNow($, value, arm, true, true))
      return
    }
    // A turn started first (a queued message): run it when that turn ends, a person's message since kept on it.
    await $.state.set(queued, entry(keep, resume, when, value.turnSince === true || isStale(arm)))
    closeArm(arm)
    $.ui.status('compaction queued for when this turn ends')
    return
  }
  if (skipped !== undefined) $.ui.toast(`Compaction skipped: ${skipped}`)
  // Its own compaction ran: every compact reminder level reminds again at its next passing.
  else await forgetReminded($)
  const isPersonFirst = value.turnSince === true || isStale(arm)
  closeArm(arm)
  // The confirmation, or the not-done line for a skipped one, as a turn of its own; the resume after either.
  await sendLine($, finalLine(skipped === undefined ? CONFIRMED : notCompacted(`skipped: ${skipped}`), resume, isPersonFirst))
}

export const register: Register = (on, options) => {
  configureUpdateCheck('self-compact', options)
  configureReminder(options.compactReminder)
  configureMoving()

  // First, so it is outermost on this plugin's tools: it sees each answer, and adds the update
  // notice when one is due. It never waits on the check; see update-check.ts.
  on('tool.call', { tool: /^mcp__self-compact__/ }, async ($, e, next) => withUpdateNotice($, e, await next(e))).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.tool.register({
      name: 'compact_after_turn',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          keep: { type: 'string', description: 'What the summary must keep, as typed after /compact.' },
          resume: {
            type: 'string',
            description:
              'Follows the confirmation, in the message that starts your next turn once compacted: the next piece and where its details are. Leave it out only when the next step waits on someone else.',
          },
          when: {
            type: 'string',
            enum: [...WHEN],
            description:
              "'between-turns' (the default): as this turn ends, ahead of anything queued meanwhile, which then runs on the compacted conversation. 'idle': only at a turn's end that no turn follows within half a second; under a nonstop stream of work and notifications that may be the distant future.",
          },
        },
        required: ['keep'],
        additionalProperties: false,
      },
      isDeferred: false,
    })
    // Behind ToolSearch: a session sets its levels once in a while, and its name stays listed.
    await $.tool.register({
      name: 'compact_reminder',
      description: REMINDER_DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          levels: {
            type: 'string',
            description: 'This conversation\'s own levels, such as "40%, 70%" or "300k"; "off" or "" goes back to the setting. Leave it out to see where the levels stand.',
          },
          notes: {
            type: 'object',
            additionalProperties: { type: 'string' },
            description: `With \`levels\`: a note of your own by level, as written in \`levels\`, one line of at most ${NOTE_MAX} characters each.`,
          },
        },
        additionalProperties: false,
      },
      isDeferred: true,
    })
    loadUpdateCheck($)
    await startBegins($)
    await sayWhyOff($, options.compactReminder)
    // A compaction the module before this one held on its timer, cut off by a plugin reload: its not-done line, once.
    // Not awaited: a submitted prompt starts its turn only once this start has finished.
    const lost = await claimOwed($)
    if (lost !== undefined) void sendLine($, lost.line)
    return started
  })

  on('tool.call', { tool: 'mcp__self-compact__compact_after_turn' }, async ($, e) => {
    if (e.agentId !== undefined) {
      return {
        deny:
          "A subagent can't compact on demand; it compacts on its own near its context limit. To close a piece cleanly, finish it and return its result: the lead starts a fresh agent for the next piece.",
      }
    }
    const input = e as { keep?: unknown; resume?: unknown; when?: unknown }
    const keep = text(input.keep)
    if (keep === undefined) return { deny: 'Say what the summary must keep (`keep`).' }
    if (input.when !== undefined && !(WHEN as readonly unknown[]).includes(input.when)) return { deny: "`when` is 'between-turns' (the default) or 'idle'." }
    const when = input.when === 'idle' ? 'idle' : undefined
    const resume = text(input.resume)
    await $.state.set(queued, entry(keep, resume, when))
    $.ui.status('compaction queued for when this turn ends')
    return { result: queuedLine(when === 'idle' ? 'compaction once the session is idle after this turn' : 'compaction as this turn ends', CONFIRMED) }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'self-compact: queuing the compaction failed; nothing is queued.' }))

  on('tool.call', { tool: 'mcp__self-compact__compact_reminder' }, async ($, e) => {
    if (e.agentId !== undefined) {
      return {
        deny: "A subagent has no reminder levels of its own: the levels and the window's reading are the main conversation's. A subagent compacts on its own near its context limit; to close a piece cleanly, finish it and return its result.",
      }
    }
    return reminderTool($, e as { levels?: unknown; notes?: unknown })
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: 'self-compact: reading or writing the reminder levels failed. Call compact_reminder with no arguments to see where they stand.' },
  )

  // A /clear or a /resume: the id may read the conversation left for a few seconds (moving.ts).
  on('session.end', async ($, e, next) => {
    await moveBegins($, e)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    // This turn's arm, made at once, marked by the person's prompts typed over the turn; closed below if nothing is queued.
    const arm = armAt(e.turnId)
    typedOver.clear()
    let isArmed = false
    try {
      const done = await next(e)
      const { value } = await $.state.get(queued)
      if (!value) {
        // Nothing to compact: the compact reminder's moment, at a turn the model finished (an interrupted one is no break).
        if (!e.isAborted && e.reason === 'answer') await remind($)
        return done
      }
      await $.state.set(queued, null)
      if (e.isAborted || e.reason !== 'answer') {
        $.ui.status(undefined)
        $.ui.toast("Compaction cancelled: the turn didn't finish.")
        // A note, not a turn: the interrupt is the person's stop, and their next message carries it.
        await tellModel($, notCompacted("the turn didn't finish"))
        return done
      }
      isArmed = true
      // Between turns: now, in the turn's end itself, before a queued message's turn can take the session (the
      // compaction holds it while it runs). When idle: a beat later, so whatever is queued goes first, its line owed
      // meanwhile in case a plugin reload replaces this module and its timer.
      if (value.when === 'idle') {
        await oweLine($)
        $.clock.after(SETTLE_MS, () => void compactNow($, value, arm, false, true))
      } else void compactNow($, value, arm)
      return done
    } finally {
      if (!isArmed) closeArm(arm)
    }
  })

  // The person's message, at the terminal or from the app: it marks the arms it comes after (see Typed). No text is kept.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind !== 'composer' && e.origin.kind !== 'bridge') return next(e)
    const typed = personTyped(e.turnId)
    const done = await next(e)
    if (done.drop === undefined) personEntered(typed)
    else personDropped(typed, e.turnId)
    return done
  }).catch(($, e, next) => next(e))
}
