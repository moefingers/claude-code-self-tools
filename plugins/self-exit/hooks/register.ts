// A session ends itself once the current turn ends, as /exit does. The model calls exit_after_turn
// with `reason`, required, since an exit is irreversible for the session: nothing runs here again
// until someone resumes it. A command can't run while the turn the model is in waits on it, so the
// call is queued and the exit runs once the turn has ended with an answer. An interrupted turn
// cancels it. Only the main conversation exits this way, never a subagent, and only a session a
// person runs at a prompt: a -p run or an SDK host ends the session itself.
//
// The reason is logged twice before the command runs: as a row of the conversation, which the model
// reads when the session is resumed (`claude --resume`), together with the optional `note` for
// whoever resumes it; and as a transcript line the person sees, which the debug log keeps too. An exit
// that takes ends the session, so no confirmation can follow it: the row opens with the confirmation
// (at-idle.ts), and a session resumed later reads it there and doesn't wait. Every path that doesn't
// exit sends the not-done line, after that row when it was written.
//
// The pre-check (exitBlockers, in the shared machine code): it refuses while anything would make /exit
// stop at its confirmation, or end work still running: a session cron (the built-in CronList, read
// through $.tool.call once $.tool.check allows it, so never a dialog), a background job under the
// session (the probe's S6, on Windows), a subagent, a wake-up pending with self-wake (its marker;
// self-wake on with one that can't be read holds too). Each is named with how to stop it.
// Anything it can't read refuses too, saying so. It runs at the call, so nothing is queued while a
// blocker stands, and again when the exit is armed, right before the command.
//
// The pending marker: while the exit is queued or armed, %LOCALAPPDATA%\claude-self-tools\pending\
// <conversation>.json says so ({ v: 1, kind: 'exit', at }), and the coordinator holds its deliveries
// meanwhile, so that none starts a turn that would cancel the exit. It says done ({ v: 1, done: true })
// once the exit runs or is cancelled.
//
// The command waits for the session to be idle, so a message that arrives between the turn's end and
// the command would start a turn the exit then cuts off. A main-loop turn that starts before the
// command has started cancels the exit, as an interrupted turn does.
//
// The owed line: once armed, the exit lives only in this module's memory and its timer, and a plugin
// reload (/reload-plugins, run by reload_plugins_after_turn or an update) replaces both. So while it is
// armed, $.state holds the not-done line it owes (`owed`). The step's end takes it back by
// compare-and-set before it runs or says anything; the new module's session.start takes any it finds,
// writes the pending marker done and sends the line, so the session that waits hears the exit didn't
// run. Whichever takes it speaks; the other stands down. The new module never runs the exit itself: the
// guards (a turn that starts first, the pre-check, the half-second beat) lived in the module replaced.
import type { EngineInterface, Register } from 'claude-code'
import type { Owed, Queued } from '../types'
import { confirmation, idleWords, notDoneLine, queuedLine, RELOADED_FIRST } from './at-idle'
import { blockersText, exitBlockers, isSafeFolder, markPending, powershellPath, readExit, SESSION_ID, stateFolder, SYSTEM_ROOT } from './machine'
import type { PendingKind, ProbeTarget } from './machine'
import { configureUpdateCheck, loadUpdateCheck, withUpdateNotice } from './update-check'

const queued = { plugin: 'self-exit', key: 'queued' } as const
const owed = { plugin: 'self-exit', key: 'owed' } as const

const PLUGIN = 'self-exit'

/** The confirmation, at the start of the row written right before /exit, which a resumed session reads. */
const CONFIRMED = confirmation(PLUGIN, 'exited')

/** The not-done line, sent when the exit doesn't run or doesn't take. */
const notExited = (reason: string): string => notDoneLine(PLUGIN, 'not exited', reason)

/**
 * How long after the turn's end the exit waits before it starts: half a second. Claude Code queues a plugin's
 * command behind input already waiting when the turn ended (a message typed during it, a task notification), so a
 * command queued at once would run a turn late, after that input's turn. In the half second that input's turn
 * starts, and its turn.start takes the exit back, with the not-done line. A check when the command leaves the
 * queue can't stand in for it in 2.1.319: its re-entry rule leaves a plugin's own command.run hooks out of a
 * command the plugin raised outside a hook (`hooks module ... skipped: re-entry (the plugin's own code raised it)`).
 */
const SETTLE_MS = 500
/** How long after the exit command to look whether the session is still here. */
const CHECK_MS = 5000

const DESCRIPTION = [
  'Ends this session once the current turn ends, as /exit does: Claude Code closes, and nothing more happens here until someone resumes the session (claude --resume).',
  'Call it only when the person asked you to end the session, or your instructions say to close it once its work is done or handed off. Only at a finished break: never mid-merge, mid-push or mid-task. Never to get out of a task, and not to restart (restart_after_turn, if it is available, does that).',
  '`reason` (required) says why; it is recorded in the transcript. `note` is for whoever resumes this session: what was left, and where its notes are. Write your notes down first.',
  "It refuses while anything would make /exit stop at its confirmation or cut work off, naming each with how to stop it: a session cron (delete it with CronDelete), a background Bash, PowerShell or Monitor job (stop it with TaskStop), a subagent still running, a wake-up from wake_after still pending (cancel it with cancel_wake); and while any of that can't be read. Stop them, then call again.",
  'What still ends with the session: Remote Control (the phone and browser lose the session).',
  'It runs only once the session is idle, and a turn that starts first cancels it; under a nonstop stream of work, call it again when the stream pauses.',
  'An exit that takes ends the session, so the confirmation is in the row a resumed session reads.',
  idleWords(CONFIRMED),
].join(' ')

const SUBAGENT =
  "A subagent can't end the session. Finish your piece and return its result, saying the session can close: the main session can exit."

/** Whether a person is at this session's prompt; read at each session.start. */
let isInteractive = true

/**
 * The exit the last turn's end armed, until its command starts; a main-loop turn that starts first
 * takes it back. Module state, as the timer that runs it is.
 */
let armed: Queued | undefined

/** Whether this module wrote the owed line of the exit it holds armed, so the step's end takes it back. */
let owing = false

/** The line an exit owes while armed: what a new load of the plugin says when a reload replaced this module first. */
const RELOADED = `${notExited(RELOADED_FIRST)} The session goes on; call exit_after_turn again when the work is done.`

/** Trimmed text, or undefined when it is not a string or is blank. */
function text(raw: unknown): string | undefined {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  return trimmed === '' ? undefined : trimmed
}

/** Why a call was refused, as one line. */
function why(err: unknown): string {
  const said = (err instanceof Error ? err.message : String(err)).trim()
  return said === '' ? 'no reason given' : said
}

/** What is queued: `note` only when there is one, since stored state holds no undefined. */
const entry = (reason: string, note: string | undefined): Queued => (note === undefined ? { reason } : { reason, note })

/** Tells the model on its next turn, in a row it reads and the person doesn't see as typed. */
async function tellModel($: EngineInterface, note: string): Promise<void> {
  try {
    await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: note }] } })
  } catch {
    // The toast has told the person; there is no other way to reach the model.
  }
}

/**
 * Sends a not-done line as a new turn, so the session that idled waiting for the exit goes on. One the engine drops or
 * refuses is left as a note, which the next turn reads.
 */
async function sendLine($: EngineInterface, line: string): Promise<void> {
  try {
    const sent = await $.prompt.submit({ text: line })
    if (sent.drop === undefined) return
    $.ui.toast(`Not sent: ${sent.drop}. It waits as a note for the next message.`)
  } catch {
    $.ui.toast('Not sent; it waits as a note for the next message.')
  }
  await tellModel($, line)
}

/**
 * A variable of this process's environment, or undefined when unset or unreadable. `read` is the
 * engine's read with the variable's name written out: the engine lists the variables a module reads by
 * the literal names at its call sites.
 */
async function env(read: () => Promise<string | undefined>): Promise<string | undefined> {
  try {
    return await read()
  } catch {
    return undefined
  }
}

/**
 * Where the probe runs from: Windows PowerShell by its known path, for this session's id. Undefined
 * off Windows, where there is no probe; on Windows, a string says why it can't run, which refuses.
 */
async function probeTarget($: EngineInterface): Promise<ProbeTarget | string | undefined> {
  if ((await env(() => $.env.get('OS'))) !== 'Windows_NT') return undefined
  const root = await env(() => $.env.get('SystemRoot'))
  if (root === undefined || !SYSTEM_ROOT.test(root)) return `the Windows folder (SystemRoot) reads ${JSON.stringify(root ?? '')}, so PowerShell can't be found by its known path`
  let id: string
  try {
    id = await $.session.id()
  } catch (err) {
    return `this session's id can't be read: ${why(err)}`
  }
  if (!SESSION_ID.test(id)) return `this session's id (${JSON.stringify(id)}) is not a session id`
  // An exit judges no slot: the probe says only what runs under this session.
  return { powershell: powershellPath(root), id, state: null }
}

/** What stands in the exit's way now, each with how to stop it, as one line; undefined when nothing does. */
async function blockers($: EngineInterface): Promise<string | undefined> {
  const target = await probeTarget($)
  // This conversation's wake-up, by self-wake's marker: only where there are markers at all.
  const local = await env(() => $.env.get('LOCALAPPDATA'))
  const wake = typeof target === 'object' && isSafeFolder(local) ? { wake: { state: stateFolder(local), id: target.id } } : {}
  const found = exitBlockers(await readExit($, target, wake))
  return found.length === 0 ? undefined : blockersText(found)
}

/** The pending marker: `kind` while the exit is queued or armed, null once it ran or was cancelled. */
async function mark($: EngineInterface, kind: PendingKind | null): Promise<void> {
  const failed = await markPending($, kind)
  if (failed !== undefined) $.ui.log(`the pending marker wasn't written (${failed}); the coordinator ignores an old one after 15 minutes.`)
}

/**
 * The row the model reads when the session is resumed: the confirmation, why it asked to end, and the note. Written
 * before /exit runs, the last thing this session can write: where /exit leaves the session running (a background
 * session, /background) or doesn't take, the not-done line follows it.
 */
const record = ({ reason, note }: Queued): string =>
  `${CONFIRMED} This session asked to end here (exit_after_turn). Reason: ${reason}${note === undefined ? '' : ` Note for whoever resumes it: ${note}`}`

/** Writes the owed line as the exit is armed; false when the store refused it, and then nothing is owed. */
async function oweLine($: EngineInterface, line: string): Promise<boolean> {
  try {
    await $.state.set(owed, { line, at: await $.clock.now() })
    return true
  } catch {
    return false
  }
}

/**
 * Takes the owed line by compare-and-set, so one load alone speaks for it: undefined when none is there, or another
 * load took it first. Throws when the store can't be read.
 */
async function takeOwed($: EngineInterface): Promise<Owed | undefined> {
  for (let tries = 0; tries < 3; tries += 1) {
    const held = await $.state.get(owed)
    if (!held.value) return undefined
    if ((await $.state.set(owed, null, { ifVersion: held.version })).isSet) return held.value
  }
  return undefined
}

/**
 * The armed exit's end takes its owed line back, before it runs or says anything. False when a new load of the plugin
 * took it first (a reload replaced this module, and the new one said the exit didn't run): the step stands down.
 */
async function claimOwed($: EngineInterface): Promise<boolean> {
  if (!owing) return true
  owing = false
  return (await takeOwed($)) !== undefined
}

/**
 * At a load's start: an exit an earlier load armed and never ran, since a reload replaced it first, says so, and the
 * pending marker says done, so the coordinator delivers again.
 */
async function sayOwed($: EngineInterface): Promise<void> {
  let value: Owed | undefined
  try {
    value = await takeOwed($)
  } catch {
    return
  }
  if (value === undefined) return
  await mark($, null)
  $.ui.toast('Exit cancelled: the plugins reloaded before it ran.')
  await sendLine($, value.line)
}

/** How far an exit's run got, so a throw in it still ends with a line, or with none where the run already spoke. */
type Step = { value: Queued; isTaken: boolean; hasRun: boolean }

/** Logs the reason, then runs the exit; says so when it didn't run, or the session is still here after it. */
async function exitNow($: EngineInterface, step: Step): Promise<void> {
  const { value } = step
  if (armed !== value) return
  $.ui.status(undefined)
  // The pre-check again, right before the command: anything set since the call holds it.
  const stop = await blockers($)
  // A turn that started while the check above ran has taken it back, and said so.
  if (armed !== value) return
  // Taken before any line goes: that line's own turn then finds nothing armed, and says nothing more.
  armed = undefined
  step.isTaken = true
  // A new load of the plugin took the owed line first, and said the exit didn't run.
  if (!(await claimOwed($))) return
  if (stop !== undefined) {
    await mark($, null)
    $.ui.toast(`Exit cancelled: ${stop}.`)
    await sendLine($, `${notExited(stop)} The session goes on; stop them, then call exit_after_turn again.`)
    return
  }
  await tellModel($, record(value))
  $.ui.log(`Exiting at the session's own request: ${value.reason}`)
  $.ui.toast(`Exiting: ${value.reason}`)
  // Done as the exit runs: the coordinator delivers again, to whoever resumes the conversation.
  await mark($, null)
  // From here /exit's own paths speak: its refusal, and the session still open after it.
  step.hasRun = true
  try {
    await $.command.run({ command: 'exit' })
  } catch (err) {
    $.ui.toast(`Exit didn't run: ${why(err)}`)
    await sendLine($, `${notExited(why(err))} The session goes on.`)
    return
  }
  // An exit that took ends this module with the session, and this never fires.
  $.clock.after(CHECK_MS, () => {
    $.ui.toast('The exit ran, but the session is still open.')
    void sendLine($, `${notExited('it ran, but the session is still open: a dialog may have been answered no')} The session goes on.`)
  })
}

/**
 * Runs the armed exit, so that no run ends without a line: a throw before /exit ran (the store unreadable, say) writes
 * the pending marker done and sends the not-done line, after the confirmation row when it was written, unless a turn
 * that started first took the exit back and said so, or a new load of the plugin did. Once /exit has run, its own
 * paths speak.
 */
async function exitOrSay($: EngineInterface, value: Queued): Promise<void> {
  const step: Step = { value, isTaken: false, hasRun: false }
  try {
    await exitNow($, step)
  } catch (err) {
    if (step.hasRun) return
    if (!step.isTaken) {
      if (armed !== value) return
      armed = undefined
      try {
        if (!(await claimOwed($))) return
      } catch {
        // The store can't be read: the line goes all the same.
      }
    }
    $.ui.status(undefined)
    await mark($, null)
    $.ui.toast(`Exit didn't run: ${why(err)}`)
    await sendLine($, `${notExited(`the exit failed: ${why(err)}`)} The session goes on.`)
  }
}

/** A turn that started before the exit ran took it back: the not-done line, as a turn of its own after that one. */
async function cancelledByTurn($: EngineInterface): Promise<void> {
  try {
    // A new load of the plugin took the owed line first, said the exit didn't run, and wrote the marker done.
    if (!(await claimOwed($))) return
  } catch {
    // The store can't be read: the line goes all the same.
  }
  $.ui.toast('Exit cancelled: a new turn started before it ran.')
  await mark($, null)
  await sendLine($, `${notExited('a new turn started before it ran')} The session goes on; call exit_after_turn again when the work is done.`)
}

export const register: Register = (on, options) => {
  configureUpdateCheck('self-exit', options)

  // First, so it is outermost on this plugin's tools: it sees each answer, and adds the update
  // notice when one is due. It never waits on the check; see update-check.ts.
  on('tool.call', { tool: /^mcp__self-exit__/ }, async ($, e, next) => withUpdateNotice($, e, await next(e))).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    isInteractive = e.isInteractive
    await $.tool.register({
      name: 'exit_after_turn',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          reason: { type: 'string', description: 'Why the session ends: who asked, or what is done. Recorded in the transcript.' },
          note: {
            type: 'string',
            description: 'For whoever resumes this session: what was left, and where its notes are. Leave it out when there is nothing to pick up.',
          },
        },
        required: ['reason'],
        additionalProperties: false,
      },
      isDeferred: false,
    })
    loadUpdateCheck($)
    // An exit an earlier load of this plugin armed, and a reload replaced before it ran. Not awaited: a submitted
    // prompt starts its turn only once this start has finished.
    void sayOwed($)
    return started
  })

  on('tool.call', { tool: 'mcp__self-exit__exit_after_turn' }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: SUBAGENT }
    const input = e as { reason?: unknown; note?: unknown }
    const reason = text(input.reason)
    if (reason === undefined) return { deny: 'Say why the session ends (`reason`); it is recorded in the transcript.' }
    if (!isInteractive) return { deny: 'This session has no one at its prompt (a -p run or an SDK host), which ends it by itself; nothing to exit.' }
    // The pre-check at the call: nothing is queued while anything stands.
    const stop = await blockers($)
    if (stop !== undefined) {
      return { deny: `Not queued: ${stop}. Each would make /exit stop at its confirmation, or end with the session: stop them, then call again.` }
    }
    const note = text(input.note)
    await $.state.set(queued, entry(reason, note))
    await mark($, 'exit')
    $.ui.status('exit queued for when this turn ends')
    return { result: queuedLine('exit after this turn', CONFIRMED) }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'self-exit: queuing the exit failed; nothing is queued.' }))

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) return done
    const { value } = await $.state.get(queued)
    if (!value) return done
    await $.state.set(queued, null)
    if (e.isAborted || e.reason !== 'answer') {
      $.ui.status(undefined)
      $.ui.toast("Exit cancelled: the turn didn't finish.")
      await mark($, null)
      // A note, not a turn: the interrupt is the person's stop, and their next message carries it.
      await tellModel($, notExited("the turn didn't finish"))
      return done
    }
    // The owed line first, then the arm: a reload from here on leaves the line for the new load to send.
    owing = await oweLine($, RELOADED)
    armed = value
    await mark($, 'exit')
    $.clock.after(SETTLE_MS, () => void exitOrSay($, value))
    return done
  })

  // A message that starts a turn before the exit's command has started takes the exit back.
  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    if (e.agentId !== undefined || armed === undefined) return started
    armed = undefined
    $.ui.status(undefined)
    // A turn of its own after this one, which the session spends idle, waiting.
    void cancelledByTurn($)
    return started
  })
}
