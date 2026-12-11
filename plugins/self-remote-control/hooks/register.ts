// A session reads, turns on and names its own Remote Control: the link that lets the user follow and
// steer it from a phone or a browser, whose session list shows each session by its title. `status`
// reports. `connect` runs the remote-control command once the turn ends, only when this session is
// not connected, titled with the name it was given, else with the session's own title: the app takes
// a session's title as it connects. `rename` runs /rename once the turn ends and touches nothing
// else. `reconnect` is for a session connected under the wrong title: once the turn ends it
// disconnects Remote Control, then connects it again titled `name`. Once the action has run, the session's next turn
// starts with its confirmation (`self-remote-control: connected as "<name>". You may continue.`), or, when it can't run,
// its not-done line (`self-remote-control: not connected (<why>). You may continue.`), with the optional `resume` after
// either; the person gets a toast too.
//
// Run while this session is connected, the remote-control command doesn't disconnect: in the
// interactive terminal it opens the Remote Control panel (the session's link, Disconnect this session,
// Show QR code, Continue) and waits for the person. The plugin API has no other way to disconnect. So
// `connect` runs it only on a reading it recognises as "not connected", taken again right before it
// runs, and refuses on any reading it doesn't recognise; and `reconnect` alone runs it while
// connected, on purpose: the panel opens, the person chooses Disconnect this session, and once the
// session reads not connected (within LOCK_HOLD_MS) the plugin connects it again under `name`. With no
// one at the terminal, the panel stays open and nothing more runs, which the tool's description says. That
// panel is the terminal's alone: in VS Code and the Desktop app the command disconnects at once, so
// `reconnect` runs only in a session the terminal draws ($.session.surfaces(), outsideTerminal).
//
// The reading: the remote-control command's own description, which the engine works out from this
// session's connection each time it lists the command. It is the one place the API says whether
// this session is connected. The attached surfaces say which clients draw the session now (a
// connected session with no phone attached shows the terminal alone), session.attach and
// session.detach carry those same clients, and the `remoteControl` setting is the default for all
// sessions; none of them says whether this session is connected.
//
// The session's title: the custom title (`--name`, /rename, a hook's `sessionTitle`, a rename from
// the app) that the SessionStart and UserPromptSubmit hook inputs carry as `session_title`, kept in
// session state as each arrives; the API has no other read of it. A generated title is not a custom
// title and is not carried. With none, `connect` runs the command bare, as the person would.
//
// Only the main conversation acts this way, never a subagent. An interrupted turn cancels what it
// queued, its resume included; its not-done line goes to the model as a note on its next turn, never as a turn of its
// own, since the interrupt is the person's stop.
//
// After a login change, the session reconnects Remote Control and resumes a turn the change (or
// the limit before it) cut off, on its own: relogin.ts. A queued connect, a queued reconnect and that
// reconnect run the command only under the Remote Control lock, which the coordinator plugin takes
// too: rc-lock.ts.
//
// Where Claude Code's built-in guard passes over this plugin's classic hooks (#53: managed settings, or a Team or
// Enterprise login), none of the three reaches it: SessionStart, UserPromptSubmit and StopFailure. Their partners, on
// the engine's own events, do their work there instead, and only there (classic.ts): a /rename's title, as typed
// (command.run, and this plugin's own rename); at the session end of a /clear or a /resume, the last turn forgotten; and
// at a main-loop turn's death on an API error while a rate-limit window of the account reads used up, the error kind
// `rate_limit`, which a login change may resume. What the guard can't give them: a title set any other way (`--name`, a
// hook, the app) or carried by a resumed conversation, an error kind other than a used-up window's, and a fork's start.
//
// #126: a `claude --cloud` start process creates a cloud session and exits without a turn here. Its start connects
// nothing; and a login change seen while it runs reconnects nothing, takes no lock and resumes nothing (relogin.ts,
// cloud-start.ts).
import type { EngineInterface, Register, RenderSurface } from 'claude-code'
import type { Held, Owed, Queued } from '../types'
import { confirmation, followedBy, idleWords, notDoneLine, queuedLine, RELOADED_FIRST } from './at-idle'
import { configureCloudStart } from './cloud-start'
import { AREA_NAME, read, readNow, runRemoteControl, sessionTitle, why, type Reading } from './connection'
import { LOCK_HOLD_MS, releaseLock, takeLock } from './rc-lock'
import { aroundLogin, cancelPause, configureRelogin, forgetTurn, noteFailure, notePersonPrompt, noteServers, noteTurnEnd, noteTurnStart, openPause, rearmPause, restoreAfterMove, settlePause, startWatch } from './relogin'
import { type ClassicIo, classicRuns, classicSeen, configureClassic, moveBegins } from './classic'
import { configureUpdateCheck, loadUpdateCheck, withUpdateNotice } from './update-check'

const queued = { plugin: 'self-remote-control', key: 'queued' } as const
const title = { plugin: 'self-remote-control', key: 'title' } as const
const owedRef = { plugin: 'self-remote-control', key: 'owed' } as const

/**
 * When the connect or rename starts after the turn's end: at once, the moment the turn's end returns (the owner's A).
 * Input already waiting when the turn ended still runs first, since Claude Code queues a plugin's command behind it, and
 * the connect or rename then runs after that input's turn. The connect or rename itself does no harm late, but its
 * resume would: a person who typed "stop" meanwhile would be answered by the old "go on". And the session, waiting for
 * the confirmation, went idle on that message. So a message the person sent after the arm marks it, and the
 * confirmation's turn tells the model to answer that message first, the resume following only as what was asked (never
 * under `Resume:`). Anything else first (a task's notification, a wake-up, another plugin's prompt) leaves the resume as
 * it was. (self-clear, self-exit, self-restart and self-switch wait half a second instead, so that their step stands
 * down when something is waiting.)
 */
const TURN_END_MS = 0

/**
 * The person's message, known by the turn it came in over, never by its words: no prompt text is held, hashed or
 * logged. A prompt from the composer or the app's bridge (prompt.submit's origin) counts, from its prompt.submit until
 * it settles:
 * - one that comes while a connect or rename is armed marks that arm;
 * - one typed over a running main-loop turn (prompt.submit's `turnId`) marks the arm that turn's end makes, which comes
 *   before the prompt's own `next(e)` resolves ("once the prompt entered the session and its turn started"). So the
 *   marks are made before `next(e)`, and a prompt dropped beneath takes back its own, and only its own.
 * A task's notification, a peer's message and a plugin's prompt (this one's resume included) have other origins, and a
 * subagent's turn makes no arm. Known limit: a prompt the engine delivers into the running turn, which the model has
 * read already, marks the arm too, so that confirmation says to answer it first, while the person is there to see the
 * toast.
 */
type Typed = { entered: boolean; arms: Set<Arm> }
/**
 * One connect or rename armed at a turn's end: stale once a person's prompt that marked it entered, or while one in
 * flight holds it. `owed`: the id of its owed line in session state (see Owed), once that is written.
 */
type Arm = { sure: boolean; marks: Set<Typed>; owed?: string }
/** The actions armed and not yet reported. */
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

/** An arm whose action has reported, or that queued nothing: it is marked no more. */
function closeArm(arm: Arm): void {
  openArms.delete(arm)
  for (const typed of arm.marks) typed.arms.delete(arm)
  arm.marks.clear()
}

/** How long after a connect to look again, for whether it took. */
const CHECK_MS = 3000
/** While a connect that hasn't read connected holds the lock: how often to look again. */
const HOLD_LOOK_MS = 15_000
/** The longest title /rename keeps. */
const NAME_MAX = 200
/** How often a reconnect looks, once it has opened the Remote Control panel, for the session to read not connected. */
const DISCONNECT_LOOK_MS = 2000

/** The plugin's name, as its confirmations and not-done lines open with it. */
const PLUGIN = 'self-remote-control'

/**
 * The confirmations the description names, one per action: joined with "» or «", so the one instruction (idleWords,
 * which sets its confirmation in «») names all three.
 */
const CONFIRMED = ['connected as "<name>"', 'reconnected as "<name>"', 'renamed to "<name>"'].map(done => confirmation(PLUGIN, done)).join('» or «')

const DESCRIPTION = [
  'Reports on, connects, reconnects or renames this session for Remote Control: the link that lets the user follow and steer the session from a phone or a browser, whose session list shows each session by its title.',
  '`status` says whether this session is connected now, its title, what the Remote Control for all sessions setting holds, and which clients are attached.',
  "`connect` connects this session once the current turn ends, only if it is not connected then: titled `name` when given, else the session's own title (its /rename title) when it has one. The app takes the title as the session connects.",
  "`reconnect` is for a session connected under the wrong title: once the turn ends it disconnects Remote Control, then connects it again titled `name` (required: a session name, lowercase letters, digits and hyphens). Claude Code has no disconnect but its panel, so it runs /remote-control while connected, which opens that panel in the terminal; the person chooses Disconnect this session there within 60 seconds, and the session connects again under `name`. With no one at the terminal, the panel stays open and nothing more runs: call it only when the person is at the terminal, or says so. It refuses while not connected (use `connect`), and in a session Claude Code's terminal doesn't draw: in VS Code and the Desktop app, /remote-control while connected disconnects at once, with no panel and no choice (and VS Code's takes no name), so reconnect isn't offered there.",
  "`rename` is how to give the session a proper title, a few words on what it is working on: once the turn ends it runs /rename with `name`, and nothing else. If the session is connected and the app doesn't show the new title, the session needs reconnecting (`reconnect`), or renaming in the app. `rename` then `reconnect` in one turn renames the session, then reconnects it under the new name; a `rename` after a `reconnect` in the same turn is refused, as it would change the name the reconnect connects under.",
  'Call `status` when the user asks whether they can reach this session remotely, and `connect` when they ask to be able to, such as before stepping away, with a `name` unless the session already has a title.',
  "Only `reconnect` runs /remote-control while connected, to open its panel; `connect` never does, and nothing disconnects without the user's own choice in that panel.",
  "`connect`, `reconnect` and `rename` run once the turn has ended and the session is idle, behind anything already waiting (a message typed during this turn, a background task's notification).",
  '`resume` follows the confirmation in the same message: what to do next. Leave it out when the next step waits on someone else (the user, another session, a check).',
  '`status`, and a call that queues nothing, answer at once. A rename queued with a connect or a reconnect is confirmed in one message (`renamed to "<name>" and connected as "<name>"`), a connect with no name as `connected`; the queued answer names the exact confirmation.',
  idleWords(CONFIRMED),
].join(' ')

const SUBAGENT =
  "A subagent can't read or change the session's Remote Control. Finish your piece and return its result; the main session can connect."

/** How an action ended: a toast for the person, and for the model its confirmation or its not-done line. */
type Outcome = { toast: string; line: string }

/** A step of a queued action, as its not-done line names the one that didn't run. */
type Step = 'rename' | 'connect' | 'reconnect'

/** What the person's message after the arm makes the confirmation's turn say: that message comes first. */
const STALE = "The person's message came after the Remote Control action was queued: answer it first."
/** The person's toast for it, when there is a resume, which follows only as what was asked. */
const STALE_TOAST = 'Your message came after the Remote Control action was queued, so the model answers it before the resume.'

/** Trimmed text, or undefined when it is not a string or is blank. */
function text(raw: unknown): string | undefined {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  return trimmed === '' ? undefined : trimmed
}

/** Why `name` won't do as a title, or undefined when it will. */
function badName(name: string): string | undefined {
  if (/[\r\n]/.test(name)) return '`name` is a title on one line.'
  if (name.length > NAME_MAX) return `\`name\` is at most ${NAME_MAX} characters, as /rename keeps.`
  return undefined
}

/** ` as "<name>"`, or nothing when there is no name. */
const titled = (name: string | undefined) => (name === undefined ? '' : ` as "${name}"`)

/** Tells the model on its next turn, in a row it reads and the person doesn't see as typed. */
async function tellModel($: EngineInterface, note: string): Promise<void> {
  try {
    await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: note }] } })
  } catch {
    // The toast has told the person; there is no other way to reach the model.
  }
}

/** Starts the next turn with `said`; whether it was sent. */
async function submit($: EngineInterface, said: string): Promise<boolean> {
  try {
    const sent = await $.prompt.submit({ text: said })
    if (sent.drop === undefined) return true
    $.ui.toast(`Not sent as a new turn: ${sent.drop}. The model reads it as a note on its next turn.`)
  } catch {
    $.ui.toast('Not sent as a new turn; the model reads it as a note on its next turn.')
  }
  return false
}

/** What a queued action did, as its confirmation says it: the rename, then the connect (as `name`) or the reconnect. */
function doneWords(value: Queued, name: string | undefined): string {
  const parts: string[] = []
  if (value.rename) parts.push(`renamed to "${value.name}"`)
  if (reconnects(value)) parts.push(`reconnected as "${value.name ?? ''}"`)
  else if (value.connect) parts.push(name === undefined ? 'connected' : `connected as "${name}"`)
  return parts.join(' and ')
}

/** A queued action's confirmation, with what else happened after it when there is something. */
const confirmed = (value: Queued, name: string | undefined, detail?: string): string =>
  `${confirmation(PLUGIN, doneWords(value, name))}${detail === undefined ? '' : ` ${detail}`}`

/** A queued action's not-done line: a rename that ran before the step that didn't, then that step, then why. */
function notDone(value: Queued, step: Step, why: string): string {
  const ran = step !== 'rename' && value.rename ? `renamed to "${value.name}", ` : ''
  return notDoneLine(PLUGIN, `${ran}not ${step === 'rename' ? 'renamed' : step === 'connect' ? 'connected' : 'reconnected'}`, why)
}

/** The first step a queued action runs: what an interrupted turn kept from running. */
const firstStep = (value: Queued): Step => (value.rename ? 'rename' : reconnects(value) ? 'reconnect' : 'connect')

/**
 * Says how an action ended: a toast, then a turn of its own that opens with the confirmation or the not-done line, the
 * resume after it. When the person's message came after the arm, the session idled on it, so the turn says to answer
 * it first, and the resume follows only as what was asked. A turn that can't be sent leaves the same words as a note
 * for the next one. The arm is closed however it ends.
 */
async function report($: EngineInterface, { toast, line }: Outcome, resume: string | undefined, arm?: Arm): Promise<void> {
  try {
    // Its owed line, taken to speak for the action here: gone, a newer module's start spoke for it (sayOwed).
    if (arm?.owed !== undefined && !(await takeOwed($, arm.owed))) return
    $.ui.toast(toast)
    const isAfterPerson = arm !== undefined && isStale(arm)
    if (isAfterPerson && resume !== undefined) $.ui.toast(STALE_TOAST)
    const said = isAfterPerson ? `${line} ${STALE}${resume === undefined ? '' : ` The resume you gave was: ${resume}`}` : followedBy(line, 'Resume', resume)
    if (!(await submit($, said))) await tellModel($, said)
  } finally {
    if (arm !== undefined) closeArm(arm)
  }
}

/**
 * The owed lines (Owed): while a queued action is in this module's hands, from its arm at the turn's end until its
 * report, its not-done line waits in session state, which a plugin reload keeps and module memory, the action's timers
 * included, doesn't. The line says where the action stands: written at the arm (RELOADED_FIRST), and again as it reaches
 * each wait. A newer module's start sends each line it finds and marks it `said` (sayOwed). The module holding the
 * action takes its line back as it reports (report), and stops, without a word, at a line marked `said`: the session
 * has its not-done line already. A line that is gone was wiped by a /clear or a /resume (classic.ts): the action goes on
 * and reports as it would have.
 */

/** This module's own count of the actions it armed, for each owed line's id. */
let armedCount = 0

/**
 * Changes the owed lines with a compare-and-set, three tries: `change` answers the list as it should be, the same list
 * when nothing changes. Answers the list as it was before the change, or undefined when every try lost to another write.
 */
async function changeOwed($: EngineInterface, change: (list: readonly Owed[]) => readonly Owed[]): Promise<readonly Owed[] | undefined> {
  for (let tries = 0; tries < 3; tries += 1) {
    const held = await $.state.get(owedRef)
    const before = held.value ?? []
    const after = change(before)
    if (after === before) return before
    if ((await $.state.set(owedRef, after.length === 0 ? null : [...after], { ifVersion: held.version })).isSet) return before
  }
  return undefined
}

/** Writes an armed action's owed line; whether it was written. */
async function owe($: EngineInterface, id: string, line: string): Promise<boolean> {
  try {
    const at = await $.clock.now()
    return (await changeOwed($, list => [...list.filter(o => o.id !== id), { id, line, at }])) !== undefined
  } catch {
    return false
  }
}

/** Whether the owed lines mark an action's line `said`: a newer module's start sent it, so the action is no longer this module's. */
const isSaid = (list: readonly Owed[], id: string): boolean => list.some(o => o.id === id && o.said === true)

/**
 * Says where an action stands now, in its owed line; false when its line is marked `said`, so the action stops here.
 * A line that is gone (wiped by a /clear or a /resume) isn't written again, and a write that can't be made keeps the
 * line as it was: the action goes on either way.
 */
async function reowe($: EngineInterface, arm: Arm | undefined, line: string): Promise<boolean> {
  const id = arm?.owed
  if (id === undefined) return true
  try {
    const at = await $.clock.now()
    const before = await changeOwed($, list => (list.some(o => o.id === id && o.said !== true) ? list.map(o => (o.id === id ? { id, line, at } : o)) : list))
    return before === undefined || !isSaid(before, id)
  } catch {
    return true
  }
}

/** Whether an action is still this module's to run and report: false once a newer module's start sent its line. */
async function stillOwed($: EngineInterface, arm: Arm | undefined): Promise<boolean> {
  const id = arm?.owed
  if (id === undefined) return true
  try {
    return !isSaid((await $.state.get(owedRef)).value ?? [], id)
  } catch {
    return true
  }
}

/**
 * Takes an action's owed line out, to report here, or as the action stops; false when it was marked `said` (a newer
 * module's start sent it, so this module says nothing more).
 */
async function takeOwed($: EngineInterface, id: string): Promise<boolean> {
  try {
    const before = await changeOwed($, list => (list.some(o => o.id === id) ? list.filter(o => o.id !== id) : list))
    return before === undefined || !isSaid(before, id)
  } catch {
    return true
  }
}

/** An action this module stops, its line sent by a newer module's start: its arm closed, its line taken out. */
async function standDown($: EngineInterface, arm: Arm): Promise<void> {
  closeArm(arm)
  if (arm.owed !== undefined) await takeOwed($, arm.owed)
}

/**
 * At a module's start: the owed lines a module before it left, the actions it held lost with it (a plugin reload). Each
 * is sent as a turn of its own, so the session waiting for the action's confirmation goes on; one that can't be sent is
 * left as a note. No resume follows: the action it was for didn't finish. Each is kept, marked `said`, until a module
 * still holding it stops (standDown) or the next start; lines an earlier start marked are dropped.
 */
async function sayOwed($: EngineInterface): Promise<void> {
  const before = await changeOwed($, list => (list.length === 0 ? list : list.filter(o => o.said !== true).map(o => ({ ...o, said: true as const }))))
  for (const owed of before ?? []) {
    if (owed.said === true) continue
    $.ui.toast(`Remote Control: a queued action was lost to a plugin reload. ${owed.line}`)
    if (!(await submit($, owed.line))) await tellModel($, owed.line)
  }
}

/**
 * Runs a step of a queued action; one that throws before the action reported sends its not-done line (`it failed:
 * <why>`) for the step it was on (`step`), so the waiting session isn't left without one. The lock goes back first when
 * the step held it.
 */
async function orSay($: EngineInterface, value: Queued, arm: Arm, step: () => Step, run: () => Promise<void>, held?: Held): Promise<void> {
  try {
    await run()
  } catch (err) {
    if (held !== undefined) await releaseLock($, held)
    if (!openArms.has(arm)) return
    const at = step()
    await report($, { toast: `Remote Control ${at} failed: ${why(err)}`, line: notDone(value, at, `it failed: ${why(err)}`) }, value.resume, arm).catch(() => closeArm(arm))
  }
}

/** Why `connect` won't run the command on this reading. */
function refusal(reading: Reading): string {
  if (reading.state === 'unavailable') {
    return "This session has no remote-control command (it needs a claude.ai subscription, and a policy can turn it off), so there is nothing to connect."
  }
  if (reading.state === 'unknown') {
    return `Can't tell whether Remote Control is connected: the remote-control command reads "${reading.description}", which this plugin doesn't recognise. Run while connected, that command opens its panel and waits for the user, so it isn't run.`
  }
  return 'Remote Control is already connected; nothing is queued.'
}

/** Keeps the session's custom title as a hook input carries it: absent, the session has none. */
async function remember($: EngineInterface, e: { session_title?: string; agent_id?: string }): Promise<void> {
  if (e.agent_id !== undefined) return
  try {
    await $.state.set(title, text(e.session_title) ?? null)
  } catch {
    // The next prompt carries it again.
  }
}

async function status($: EngineInterface): Promise<string> {
  const [reading, rows, surfaces, held] = await Promise.all([read($), $.config.list(), $.session.surfaces(), $.state.get(title)])
  const connection =
    reading.state === 'unavailable'
      ? 'Remote Control: unavailable in this session (no remote-control command).'
      : reading.state === 'unknown'
        ? `Remote Control: unknown (the remote-control command reads "${reading.description}").`
        : `Remote Control: ${reading.state}.`
  const named =
    held.value === undefined
      ? 'Session title: not read yet (each prompt carries it).'
      : held.value === null
        ? 'Session title: none, so the app titles the session from its conversation or a generated name; give it one with rename.'
        : `Session title: "${held.value}".`
  const row = rows.find(r => r.key === 'remoteControl')
  const setting =
    row === undefined
      ? 'The Remote Control for all sessions setting is not listed in /config.'
      : `Remote Control for all sessions (/config remoteControl): ${String(row.value)}.`
  const attached = `Attached clients: ${surfaces.length === 0 ? 'none' : surfaces.join(', ')}.`
  return `${connection} ${named} ${setting} ${attached}`
}

/** What is queued, with `name` and `resume` only when there are some: stored state holds no undefined. */
function entry(connect: boolean, rename: boolean, name: string | undefined, resume: string | undefined): Queued {
  const extra = { ...(name === undefined ? {} : { name }), ...(resume === undefined ? {} : { resume }) }
  if (rename && name !== undefined) return { connect, rename: true, name, ...extra }
  return { connect: true, rename: false, ...extra }
}

/** Whether a queued action reconnects. */
const reconnects = (value: Queued | null): boolean => value !== null && 'reconnect' in value && value.reconnect === true

/**
 * Queues a reconnect under `name`, after a rename this turn already queued (renamed to `name` then); a connect
 * queued earlier gives way to it. Answers the call.
 */
async function queueReconnect($: EngineInterface, name: string, resume: string | undefined, earlier: Queued | null): Promise<string> {
  const kept = resume ?? earlier?.resume
  const renames = earlier?.rename === true
  const value: Queued = renames
    ? { connect: false, rename: true, name, reconnect: true, ...(kept === undefined ? {} : { resume: kept }) }
    : { connect: false, rename: false, reconnect: true, name, ...(kept === undefined ? {} : { resume: kept }) }
  await $.state.set(queued, value)
  $.ui.status(`Remote Control reconnects as "${name}" when this turn ends`)
  const first = renames ? `rename to "${name}", then ` : ''
  const replaced = earlier !== null && !renames && earlier.connect ? ' It takes the place of the connect queued earlier this turn.' : ''
  return `${queuedLine(`${first}Remote Control reconnect as "${name}"${renames ? ',' : ''} after this turn`, confirmed(value, name))}${replaced}`
}

/** Queues a connect, folded into a rename this turn already queued; answers the call with the exact confirmation. */
async function queueConnect($: EngineInterface, name: string | undefined, resume: string | undefined, earlier: Queued | null): Promise<string> {
  const value =
    earlier?.rename === true
      ? entry(true, true, name ?? earlier.name, resume ?? earlier.resume)
      : entry(true, false, name, resume ?? earlier?.resume)
  await $.state.set(queued, value)
  $.ui.status('Remote Control connects when this turn ends')
  // The title it connects under: the name given, else the session's own title as it reads now.
  const known = value.name ?? (await sessionTitle($))
  const what = value.rename
    ? `rename to "${value.name}", then Remote Control connect as "${value.name}", after this turn`
    : value.name !== undefined
      ? `Remote Control connect as "${value.name}" after this turn`
      : known !== undefined
        ? `Remote Control connect as "${known}" (the session's title) after this turn`
        : 'Remote Control connect, with no name, after this turn'
  const untitled = known === undefined ? ' The session has no title, so the app titles it from its conversation or a generated name: to title it, call rename too.' : ''
  return `${queuedLine(what, confirmed(value, known))}${untitled}`
}

/** Queues a rename, keeping a connect this turn already queued; answers the call. (A reconnect queued earlier this turn refuses the rename: the tool's call.) */
async function queueRename($: EngineInterface, name: string, resume: string | undefined, earlier: Queued | null): Promise<string> {
  const connect = earlier?.connect === true
  const value = entry(connect, true, name, resume ?? earlier?.resume)
  await $.state.set(queued, value)
  $.ui.status(`Session renamed "${name}" when this turn ends`)
  const what = connect ? `rename to "${name}", then Remote Control connect as "${name}", after this turn` : `rename to "${name}" after this turn`
  return queuedLine(what, confirmed(value, name))
}

/**
 * Why `reconnect` isn't offered in this session, or undefined when it is: it runs only where Claude Code's terminal
 * draws the session, whose /remote-control, run while connected, opens the panel for the person to choose Disconnect
 * this session. In VS Code and the Desktop app it disconnects at once, with no panel and no choice (VS Code's takes no
 * name either), so a reconnect there would disconnect unasked and report it wrong. Never throws: surfaces that can't
 * be read are no terminal, and refuse, so a reconnect holding the lock gives it back at once and says why.
 */
async function outsideTerminal($: EngineInterface): Promise<string | undefined> {
  let surfaces: readonly RenderSurface[]
  try {
    surfaces = await $.session.surfaces()
  } catch (err) {
    return `\`reconnect\` runs only where Claude Code's terminal draws the session, and where this one is drawn couldn't be read (${why(err)}), so reconnect isn't run.`
  }
  if (surfaces.includes('terminal')) return undefined
  const drawn = surfaces.length === 0 ? 'no surface' : surfaces.join(', ')
  return `\`reconnect\` runs only where Claude Code's terminal draws the session (this one: ${drawn}). Elsewhere (VS Code, the Desktop app) /remote-control while connected disconnects at once, with no panel and no choice, and VS Code's takes no name, so reconnect isn't offered there: use rename, or disconnect and connect there yourself.`
}

/** A window counts as used up only while it resets more than this far ahead: a reading past its reset is stale. */
const WINDOW_AHEAD_MS = 60_000

/**
 * #53, StopFailure's partner where no classic hook reaches this plugin: the API error kind a main-loop turn died of,
 * as far as the engine shows it, `rate_limit` while a rate-limit window of the account reads used up and resets more
 * than WINDOW_AHEAD_MS from now (the last response's reading; one past its reset, or with no reset named, is stale);
 * undefined otherwise, or when the windows can't be read (the error stays unknown, so no resume follows it).
 */
async function guardedFailure($: EngineInterface): Promise<string | undefined> {
  try {
    const [{ rateLimits }, now] = await Promise.all([$.session.usage(), $.clock.now()])
    const spent = rateLimits.some(w => typeof w.percentUsed === 'number' && w.percentUsed >= 100 && typeof w.resetsAt === 'string' && Date.parse(w.resetsAt) - now > WINDOW_AHEAD_MS)
    return spent ? 'rate_limit' : undefined
  } catch {
    return undefined
  }
}

/**
 * A queued action on its way, for its report: what was queued (its confirmation and its resume come from it), the
 * title the connect runs under, the step a failure from here on is not-done for (a reconnect's own connect is still the
 * reconnect's), what else its confirmation says, and its arm.
 */
type Job = { value: Queued; name: string | undefined; step: 'connect' | 'reconnect'; detail?: string; arm?: Arm }

/**
 * At the turn's end, once the timer fires: the action runs only while its owed line is still this module's (gone, a
 * newer module's start sent it, and nothing runs), and a step that throws says so (orSay).
 */
async function startQueued($: EngineInterface, value: Queued, arm: Arm): Promise<void> {
  if (!(await stillOwed($, arm))) {
    await standDown($, arm)
    return
  }
  const progress: { step: Step } = { step: firstStep(value) }
  await orSay($, value, arm, () => progress.step, () => runQueued($, value, arm, progress))
}

/**
 * The rename, then the connect or the reconnect if one is queued, then the report. `progress` names the step it is on,
 * for the not-done line of a step that throws.
 */
async function runQueued($: EngineInterface, value: Queued, arm: Arm, progress: { step: Step }): Promise<void> {
  $.ui.status(undefined)
  const reconnect = reconnects(value)
  if (value.rename) {
    try {
      await $.command.run({ command: 'rename', args: value.name })
    } catch (err) {
      const rest = value.connect ? '; nothing else ran, the Remote Control connect included' : reconnect ? '; nothing else ran, the Remote Control reconnect included' : ''
      await report($, { toast: `Session not renamed: ${why(err)}`, line: notDone(value, 'rename', `${why(err)}${rest}`) }, value.resume, arm)
      return
    }
    if (value.connect || reconnect) {
      // The rename ran: a step that fails from here is the connect's or the reconnect's, and so is the owed line.
      progress.step = reconnect ? 'reconnect' : 'connect'
      if (!(await reowe($, arm, notDone(value, progress.step, RELOADED_FIRST)))) {
        await standDown($, arm)
        return
      }
    }
    // #53: where no UserPromptSubmit reaches this plugin to carry the title, the rename it ran is the title (this
    // plugin's own command passes none of its own hooks).
    if (!(await classicRuns($, classicIo($)))) await remember($, { session_title: value.name })
    if (!value.connect && !reconnect) {
      await report($, { toast: `Session renamed "${value.name}".`, line: confirmed(value, undefined) }, value.resume, arm)
      return
    }
  }
  const lead = value.rename ? `Session renamed "${value.name}". ` : ''
  if (reconnect && value.name !== undefined) {
    await reconnectNow($, { value, name: value.name, step: 'reconnect', arm }, lead)
    return
  }
  await connectNow($, { value, name: value.name ?? (await sessionTitle($)), step: 'connect', arm }, lead)
}

/** Says how a job ended, with its resume, and closes its arm. */
function reportJob($: EngineInterface, job: Job, toast: string, line: string): Promise<void> {
  return report($, { toast, line }, job.value.resume, job.arm)
}

/**
 * Connects under the Remote Control lock (rc-lock.ts), only on a "not connected" reading taken once
 * the lock is held, then says whether it took, after `lead`. The lock is held until the session
 * reads connected, or LOCK_HOLD_MS.
 */
async function connectNow($: EngineInterface, job: Job, lead: string): Promise<void> {
  const taken = await takeLock($, await $.clock.now())
  if ('busy' in taken) {
    const busy = `${taken.busy}, so nothing ran; check with remote_control status`
    await reportJob($, job, `${lead}Remote Control: ${busy}.`, notDone(job.value, job.step, busy))
    return
  }
  await connectHeld($, taken.held, job, lead)
}

/** connectNow's steps once the lock is held: the reading taken now, the command only on "not connected", then the check. */
async function connectHeld($: EngineInterface, held: Held, job: Job, lead: string): Promise<void> {
  const taken = { held }
  const reading = await readNow($)
  if (reading.state === 'connected') {
    await releaseLock($, taken.held)
    await reportJob($, job, `${lead}Remote Control was already connected; nothing ran.`, notDone(job.value, job.step, 'Remote Control was already connected, so nothing ran'))
    return
  }
  if (reading.state !== 'not connected') {
    await releaseLock($, taken.held)
    await reportJob($, job, `${lead}Remote Control not connected: ${refusal(reading)}`, notDone(job.value, job.step, refusal(reading)))
    return
  }
  try {
    await runRemoteControl($, job.name)
  } catch (err) {
    await releaseLock($, taken.held)
    await reportJob($, job, `${lead}Remote Control didn't connect: ${why(err)}`, notDone(job.value, job.step, why(err)))
    return
  }
  // The wait for the check: a reload in it loses the check, and the owed line says the command ran.
  const waiting = notDone(job.value, job.step, 'the remote-control command ran, and the plugins reloaded before it checked whether this session connected; check with remote_control status')
  if (!(await reowe($, job.arm, waiting))) {
    await releaseLock($, taken.held)
    if (job.arm !== undefined) await standDown($, job.arm)
    return
  }
  $.clock.after(CHECK_MS, () => void checkJob($, job, () => checkConnected($, job, lead, taken.held), taken.held))
}

/**
 * A job's step on a timer: it runs only while the job is still this module's (once a newer module's start sent its
 * line, the lock goes back and nothing more runs), and one that throws sends its not-done line (orSay). A job with no
 * arm only closes on a throw.
 */
async function checkJob($: EngineInterface, job: Job, run: () => Promise<void>, held: Held): Promise<void> {
  const arm = job.arm
  if (arm === undefined) {
    await run().catch(() => undefined)
    return
  }
  if (!(await stillOwed($, arm))) {
    await releaseLock($, held)
    await standDown($, arm)
    return
  }
  await orSay($, job.value, arm, () => job.step, run, held)
}

/** Gives the lock back once the session reads connected, or once it has been held LOCK_HOLD_MS. */
async function holdUntilConnected($: EngineInterface, held: Held): Promise<void> {
  if ((await $.clock.now()) - held.at >= LOCK_HOLD_MS || (await readNow($)).state === 'connected') {
    await releaseLock($, held)
    return
  }
  $.clock.after(HOLD_LOOK_MS, () => void holdUntilConnected($, held))
}

async function checkConnected($: EngineInterface, job: Job, lead: string, held: Held): Promise<void> {
  const reading = await readNow($)
  if (reading.state === 'connected') {
    await releaseLock($, held)
    await reportJob($, job, `${lead}Remote Control connected${titled(job.name)}.`, confirmed(job.value, job.name, job.detail))
    return
  }
  $.clock.after(HOLD_LOOK_MS, () => void holdUntilConnected($, held))
  await reportJob(
    $,
    job,
    `${lead}Remote Control: the command ran, but the session does not read as connected yet.`,
    notDone(job.value, job.step, 'the remote-control command ran, but this session did not read as connected a few seconds later; check with remote_control status'),
  )
}

/**
 * The reconnect, at the turn's end, after `lead`: under the Remote Control lock, the disconnect, then the connect
 * titled `name`. Claude Code has no disconnect a plugin can run but the remote-control command's own panel: run
 * while connected, the command opens it in the terminal (the session's link, Disconnect this session, Show QR
 * code, Continue) and waits for the person. So, on a reading of connected taken once the lock is held, it runs
 * the command bare, which opens the panel, and says what to choose; then looks every DISCONNECT_LOOK_MS. Once the
 * session reads not connected, the connect runs as connectNow's does, under the same lock (connectHeld). Still
 * connected LOCK_HOLD_MS after the lock was taken (Continue chosen, or no one there), or the command refused:
 * the lock goes back, nothing more runs, and the report says why. A session that reads not connected already
 * needs no disconnect: the connect alone runs.
 */
async function reconnectNow($: EngineInterface, job: Job, lead: string): Promise<void> {
  const name = job.name ?? ''
  const taken = await takeLock($, await $.clock.now())
  if ('busy' in taken) {
    const busy = `${taken.busy}, so nothing ran; check with remote_control status`
    await reportJob($, job, `${lead}Remote Control: ${busy}.`, notDone(job.value, 'reconnect', busy))
    return
  }
  const held = taken.held
  // Neither read under the lock throws, so every refusal below gives the lock back at once: a reading that fails is
  // unknown (readNow), and surfaces that can't be read are no terminal (outsideTerminal).
  const reading = await readNow($)
  if (reading.state === 'not connected') {
    // Connected under `name` is what the reconnect is for: its confirmation stands, and says only the connect ran.
    const only = 'Remote Control was not connected any more, so only the connect ran.'
    await connectHeld($, held, { ...job, detail: only }, `${lead}${only} `)
    return
  }
  if (reading.state !== 'connected') {
    await releaseLock($, held)
    await reportJob($, job, `${lead}Remote Control not reconnected: ${refusal(reading)}`, notDone(job.value, 'reconnect', refusal(reading)))
    return
  }
  // The terminal again, right before the command: anywhere else it would disconnect at once (outsideTerminal).
  const notTerminal = await outsideTerminal($)
  if (notTerminal !== undefined) {
    await releaseLock($, held)
    await reportJob($, job, `${lead}Remote Control not reconnected: ${notTerminal}`, notDone(job.value, 'reconnect', notTerminal))
    return
  }
  // The wait for the person's choice in the panel: a reload in it loses the looks, so nothing connects again on its own.
  const waiting = notDone(
    job.value,
    'reconnect',
    "the plugins reloaded while it waited for Disconnect this session in the Remote Control panel, so it won't connect again on its own; check with remote_control status",
  )
  if (!(await reowe($, job.arm, waiting))) {
    await releaseLock($, held)
    if (job.arm !== undefined) await standDown($, job.arm)
    return
  }
  // The disconnect: the panel opens, and the person chooses. The command's own answer comes when the panel
  // closes, so the looks below never wait on it; a refusal of it is kept for the next look.
  let refused: string | undefined
  $.ui.toast(`Remote Control reconnect: choose "Disconnect this session" in the Remote Control panel in the terminal; the session then connects again as "${name}".`)
  void runRemoteControl($, undefined).catch((err: unknown) => {
    refused = why(err)
  })
  const look = async (): Promise<void> => {
    if (refused !== undefined) {
      await releaseLock($, held)
      const said = `the command that opens its panel was refused (${refused})`
      await reportJob($, job, `${lead}Remote Control not reconnected: ${said}.`, notDone(job.value, 'reconnect', `${said}; Remote Control is still connected`))
      return
    }
    if ((await readNow($)).state === 'not connected') {
      await connectHeld($, held, job, `${lead}Remote Control disconnected. `)
      return
    }
    if ((await $.clock.now()) - held.at >= LOCK_HOLD_MS) {
      await releaseLock($, held)
      const still = `it still reads connected ${LOCK_HOLD_MS / 1000} seconds on: Disconnect this session wasn't chosen in its panel (Continue was, or no one was at the terminal, where the panel may still be open), so nothing more ran`
      await reportJob(
        $,
        job,
        `${lead}Remote Control not reconnected: ${still}.`,
        notDone(job.value, 'reconnect', `${still}; the title stays as it was: rename may set it, or a reconnect again with the person at the terminal`),
      )
      return
    }
    $.clock.after(DISCONNECT_LOOK_MS, () => void checkJob($, job, look, held))
  }
  $.clock.after(DISCONNECT_LOOK_MS, () => void checkJob($, job, look, held))
}

/** #53: the shared partner code's two keys (classic.ts), in this plugin's own $.state, read and written here by name. */
const classicRef = { plugin: 'self-remote-control', key: 'classic' } as const
const startedRef = { plugin: 'self-remote-control', key: 'started' } as const

/** #53: this plugin's $.state, as the shared partner code reads and writes it (classic.ts, ClassicIo). */
function classicIo($: EngineInterface): ClassicIo {
  return {
    get: async key => (key === 'classic' ? (await $.state.get(classicRef)).value : (await $.state.get(startedRef)).value),
    set: (key, value) => (key === 'classic' ? $.state.set(classicRef, value === true) : $.state.set(startedRef, typeof value === 'string' ? value : null)),
  }
}

export const register: Register = (on, options) => {
  configureUpdateCheck('self-remote-control', options)
  configureRelogin(options)
  // #126: whether this process is a `claude --cloud` start, asked again by this load (cloud-start.ts).
  configureCloudStart()
  // #53: the classic hooks' partners, which act only where no classic hook reaches this process (classic.ts).
  configureClassic()

  // First, so it is outermost on this plugin's tools: it sees each answer, and adds the update
  // notice when one is due. It never waits on the check; see update-check.ts.
  on('tool.call', { tool: /^mcp__self-remote-control__/ }, async ($, e, next) => withUpdateNotice($, e, await next(e))).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.tool.register({
      name: 'remote_control',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'connect', 'reconnect', 'rename'],
            description:
              "`status` to report; `connect` to connect this session once the turn ends, if it is not connected; `reconnect` to disconnect it once the turn ends (the person chooses Disconnect this session in its panel, in the terminal) and connect it again titled `name`, for a session connected under the wrong title; `rename` to set the session's title (/rename) once the turn ends.",
          },
          name: {
            type: 'string',
            description: `The session's title: for \`rename\` (required), its new title; for \`connect\` (optional), the title it connects under, else the session's own. One line, at most ${NAME_MAX} characters: a few words on what the session is working on. For \`reconnect\` (required), a session name: lowercase letters, digits and hyphens, 40 at most.`,
          },
          resume: {
            type: 'string',
            description:
              'For `connect`, `reconnect` and `rename`: the message that starts your next turn once the action has run, after what happened: what to do next. Leave it out only when the next step waits on someone else.',
          },
        },
        required: ['action'],
        additionalProperties: false,
      },
      isDeferred: false,
    })
    loadUpdateCheck($)
    startWatch($)
    // #67: the pause an idle step left running before a reload, its timer armed again for the time left.
    void rearmPause($)
    void noteServers($)
    // The owed lines of actions a module before this one held when a plugin reload replaced it. Not awaited: a
    // submitted prompt's turn starts only once this start has finished.
    void sayOwed($).catch(() => undefined)
    return started
  })

  // #53: each classic hook says first, before anything is awaited, that classic hooks reach this process, and the
  // partners stand down (classic.ts).
  on('classic.SessionStart', async ($, e, next) => {
    void classicSeen($, classicIo($), e)
    const done = await next(e)
    await remember($, e)
    // The conversation it names; at a /clear or a /resume, the login record and the servers seen back from their mirrors.
    if (e.agent_id === undefined) await restoreAfterMove($, e.source, e.session_id)
    // Another conversation: its last turn isn't the one this plugin saw end.
    if (e.agent_id === undefined && (e.source === 'clear' || e.source === 'resume' || e.source === 'fork')) await forgetTurn($)
    return done
  })

  // The main conversation's turns, for whether a login change cut one off.
  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    if (e.agentId === undefined) {
      // #67: the idle step's own turn, named by this plugin's mark and the pause's record.
      await openPause($, e.text, e.turnId)
      await noteTurnStart($, e.text, e.turnId)
    }
    return started
  })

  on('classic.StopFailure', async ($, e, next) => {
    void classicSeen($, classicIo($))
    const done = await next(e)
    if (e.agent_id === undefined) await noteFailure($, String(e.error))
    return done
  })

  // A prompt the person typed, at the terminal or from the app: it marks the arms it comes after (see Typed), and a
  // resume the loop-breaker held may go again. No text is kept.
  on('prompt.submit', async ($, e, next) => {
    // #67: the owner's own ping from Slack is the person's too, for the pause alone: once it entered, the pause ends.
    if (e.origin.kind === 'slack-ping') {
      const pinged = await next(e)
      if (pinged.drop === undefined) await cancelPause($)
      return pinged
    }
    if (e.origin.kind !== 'composer' && e.origin.kind !== 'bridge') return next(e)
    const typed = personTyped(e.turnId)
    const done = await next(e)
    if (done.drop !== undefined) {
      personDropped(typed, e.turnId)
      return done
    }
    personEntered(typed)
    await notePersonPrompt($)
    // #67: the person's own prompt takes the session up again: the pause after an idle step is cancelled.
    await cancelPause($)
    return done
  }).catch(($, e, next) => next(e))

  // A /login here: a login change waits until its dialog has closed (relogin.ts).
  on('command.run', { command: 'login' }, ($, e, next) => aroundLogin($, () => next(e))).catch(($, e, next) => next(e))

  on('classic.UserPromptSubmit', async ($, e, next) => {
    void classicSeen($, classicIo($))
    const done = await next(e)
    await remember($, e)
    return done
  })

  // #53, UserPromptSubmit's partner where no classic hook reaches this plugin: a /rename's title, as typed. A /rename
  // with none (Claude Code names the session itself) leaves the title as it was.
  on('command.run', { command: 'rename' }, async ($, e, next) => {
    const done = await next(e)
    const name = text(e.args)
    if (name !== undefined && !(await classicRuns($, classicIo($)))) await remember($, { session_title: name })
    return done
  }).catch(($, e, next) => next(e))

  // #53, SessionStart's partner where no classic hook reaches this plugin: a /clear or a /resume makes the session
  // another conversation, whose last turn isn't the one this plugin saw end. After the engine's end step.
  on('session.end', async ($, e, next) => {
    const begun = await moveBegins($, classicIo($), e)
    const ended = await next(e)
    if (begun !== undefined) await forgetTurn($)
    // #67: the session ends, whatever its reason (an exit, a /clear, a /resume): no message ends a pause after it.
    await cancelPause($)
    return ended
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'mcp__self-remote-control__remote_control' }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: SUBAGENT }
    const input = e as { action?: unknown; name?: unknown; resume?: unknown }
    if (input.action === 'status') return { result: await status($) }
    if (input.action !== 'connect' && input.action !== 'reconnect' && input.action !== 'rename') return { deny: '`action` is `status`, `connect`, `reconnect` or `rename`.' }
    const name = text(input.name)
    if (name === undefined && input.action === 'rename') return { deny: "`rename` needs `name`: the session's new title." }
    if (name === undefined && input.action === 'reconnect') return { deny: '`reconnect` needs `name`: the session name Remote Control connects again under (lowercase letters, digits and hyphens).' }
    if (name !== undefined && input.action === 'reconnect' && !AREA_NAME.test(name)) return { deny: `\`reconnect\` takes a session name, lowercase letters, digits and hyphens (40 at most, a letter or digit first), as a session's own name is: ${JSON.stringify(name.slice(0, 80))} is not one.` }
    const bad = name === undefined ? undefined : badName(name)
    if (bad !== undefined) return { deny: bad }
    const resume = text(input.resume)
    const [reading, earlier] = await Promise.all([read($), $.state.get(queued)])
    if (input.action === 'rename' && name !== undefined) {
      // A rename after a reconnect in the same turn is refused, never folded in: the reconnect was given its name, checked
      // as a session name, to connect under; a rename now would put another title (any text) in its place, or leave the
      // session's own title and Remote Control's apart, which is the mismatch the reconnect is for. Rename first, then
      // reconnect, and the session is renamed to the reconnect's name.
      const armed = earlier.value ?? null
      if (reconnects(armed)) return { deny: `A reconnect is queued this turn, as "${armed?.name ?? ''}": a rename now would change the name it connects under. Call rename first and reconnect after it (the session is then renamed to the reconnect's name), or rename in a later turn.` }
      return { result: await queueRename($, name, resume, armed) }
    }
    if (input.action === 'reconnect' && name !== undefined) {
      if (reading.state === 'not connected') return { deny: `Remote Control isn't connected now, so there is nothing to reconnect: use \`connect\` with \`name\` "${name}".` }
      if (reading.state !== 'connected') return { deny: refusal(reading) }
      const notTerminal = await outsideTerminal($)
      if (notTerminal !== undefined) return { deny: notTerminal }
      return { result: await queueReconnect($, name, resume, earlier.value ?? null) }
    }
    if (reading.state === 'connected') {
      const retitle = name === undefined ? '' : ` To title it "${name}", call rename.`
      return { result: `${refusal(reading)}${retitle}` }
    }
    if (reading.state !== 'not connected') return { deny: refusal(reading) }
    return { result: await queueConnect($, name, resume, earlier.value ?? null) }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'self-remote-control: the call failed; nothing is queued.' }))

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    // This turn's arm, made at once, marked by the person's prompts typed over the turn; closed below if nothing is queued.
    const arm = armAt(e.turnId)
    typedOver.clear()
    let isArmed = false
    try {
      const done = await next(e)
      // #53, StopFailure's partner where no classic hook reaches this plugin: the error kind, as far as the engine shows it.
      if (e.reason === 'error' && !(await classicRuns($, classicIo($)))) {
        const kind = await guardedFailure($)
        if (kind !== undefined) await noteFailure($, kind)
      }
      await noteTurnEnd($, { reason: e.reason, durationMs: e.durationMs, turnId: e.turnId, ...(e.usage === undefined ? {} : { usage: e.usage }) })
      // #67: a turn ended: the idle step's own starts the pause's clock, and one that ended on an error (a new stop) or aborted ends the pause.
      await settlePause($, { turnId: e.turnId, reason: e.reason, isAborted: e.isAborted })
      void noteServers($)
      const { value } = await $.state.get(queued)
      if (!value) return done
      await $.state.set(queued, null)
      if (e.isAborted || e.reason !== 'answer') {
        $.ui.status(undefined)
        $.ui.toast(`Remote Control ${reconnects(value) ? 'reconnect' : value.rename ? 'rename' : 'connect'} cancelled: the turn didn't finish.`)
        // A note, never a turn of its own: the interrupt is the person's stop, and the person's next message carries it.
        await tellModel($, notDone(value, firstStep(value), "the turn didn't finish, so nothing ran"))
        return done
      }
      isArmed = true
      // Its owed line, kept while the action is in this module's hands: a plugin reload before it reports loses the
      // timer, and the next module's start sends the line (sayOwed). Not written: the action runs all the same.
      armedCount += 1
      const id = `${await $.clock.now()}-${armedCount}`
      if (await owe($, id, notDone(value, firstStep(value), RELOADED_FIRST))) arm.owed = id
      $.clock.after(TURN_END_MS, () => void startQueued($, value, arm))
      return done
    } finally {
      if (!isArmed) closeArm(arm)
    }
  })
}
