// A session restarts itself on Windows: once the current turn ends, it opens a new terminal window in
// the folder the session started in, exits, and the new window resumes the same conversation
// (`claude --resume <id>`, which finds the session under that folder's project) once the old process
// has gone. Useful after an account switch, a setting that takes effect
// at startup, or a plugin that won't reload. The model calls restart_after_turn with `reason`,
// required, since the exit is irreversible for this process; a command can't run while the turn the
// model is in waits on it, so the call is queued and the restart runs once the turn has ended with
// an answer. An interrupted turn cancels it. Only the main conversation restarts this way, never a
// subagent, and only one run in a terminal with a person at its prompt.
//
// The launch: one run of the shared launcher (launch, in the shared machine code; see launcher.ts), by
// Windows PowerShell's known path, its inputs the session's id (a UUID), the folder it started in, its
// config folder and its own claude.exe from the probe that judged the safe point. Nothing from the
// tool's input reaches the launch. It takes the claim lock on the conversation, so a switch moving it
// at the same time can't resume it too. The new window waits for this session's claude.exe to exit,
// then reads the session registry and the process table again, and resumes only when nothing else
// holds the conversation, so two copies never write one session; it runs claude-launch.ps1, the one
// script that starts claude, with the launch environment. When this session runs in a slot (a Windows
// Terminal pane running self-switch's claude-slot.ps1 of the shipped hash), the launch leaves the slot
// a record instead, and the slot resumes the session in the same pane once it has exited. The resumed
// session's copy of this plugin releases the claim lock. self-restart writes no left record: it
// resumes its own conversation.
//
// The tab, tried first: when this session was started through the claude wrapper (a `claude`
// function in the person's PowerShell profile, tools/claude-wrapper/claude-wrapper.ps1), it carries
// CLAUDE_PANE_TOKEN, and the wrapper's pane file names the PowerShell that runs it. When that
// PowerShell is this claude.exe's own parent (paneFallback, on the probe that judged the safe point),
// the launch ({ pane }) takes the claim lock and leaves the wrapper a ticket naming that claim,
// written whole and moved into place, and no window opens: once this session exits, the wrapper
// deletes the ticket, checks it (the claim lock must still name its claim, and right before claude
// runs, the window's last look: no running Claude Code holds the conversation), and runs
// `claude --resume <id>` in the same tab. Only a pane file of version 2, the wrapper that makes those
// checks, gets a ticket. Without a token, or with one whose pane file is older or doesn't name
// claude.exe's parent, the slot or the window, as before; a token's tab passed over is said in the
// log and in the row the restarted session reads.
//
// Remote Control: when the session reads connected, or the setting for all sessions is on, the launch turns it on
// in the process it places, under the session's kept custom title (self-remote-control's `title`, read here, never
// written) when that title is a session name, so the resumed session connects under it from its first connect; a
// tab whose wrapper passes no name on its resume (pane file version 3) is passed over for it (remoteOf, paneOf).
// Never --name beside --resume.
//
// The model: `--model <model>` goes right after `--resume <id>` at every place (the wrapper's ticket, the slot's record, a
// window's script; MODEL_NAME's shape, checked at the call and again by each script). The call's `model` names it; with none,
// the model this process was started with, read off its own command line (modelOf: `--model <x>` or `--model=<x>`; none when
// it has none); `default` drops it, so the session comes back on the settings' default. A tab whose claude wrapper passes no
// model (pane file version 4 or older) is passed over when one is named (paneOf), as for Remote Control.
//
// The placement: where no tab and no slot takes the restart, it follows placement.json's `restart.prefer`
// when the file reads: a tab in this tab's own window (`same`, from the stamp CLAUDE_SELF_TOOLS_WT_WINDOW
// in this process's environment; a hand-started tab has none, and falls through), or the placement's
// window, each running the slot runner, which waits for this process to exit; else today's window. Each
// is tried in turn while it is refused for want of Windows Terminal or the slot runner.
//
// The final command goes through the trampoline when GO_VIA says so (it ships as 'direct'): a command of
// this plugin's own, self-restart-go, whose hook never reads `next` and checks again when the engine
// dequeues it; a turn that came first stands the restart down.
//
// The first prompt never goes on a command line. It waits in the plugin's own store, under the
// session's id, and the copy of this plugin in the process that resumes the session sends it, once,
// at the classic SessionStart with `source: "resume"` for that id. One older than 15 minutes is
// dropped: the window had given up, and the session was resumed later by hand. Where Claude Code's
// built-in guard passes over this plugin's classic hooks (#52, #53: managed settings, or a Team or
// Enterprise login), no SessionStart reaches it: its partner (classic.ts, startPartner) takes the
// restart up instead, on the process's own first start only, 5 seconds after session.start and once `$.session.id()` names one conversation on two reads a second apart,
// unless a classic hook has arrived by then; an in-process /resume, from session.end and the id read
// as another (moveLook). Whichever comes first takes the record out of the store, so the first prompt
// is sent once.
//
// The confirmation: the session goes idle after the call until it reads «self-restart: restarted. You may continue.»
// (at-idle.ts). The first prompt opens with it, the resume after it, and is sent always, resume or not; when the restart
// named or kept a model (the launch carried `--model`), a line `Model now: <$.session.model() here>` comes between them
// (left out where the model can't be read); a record found
// stale says it as a note instead, since the session was resumed by hand. Every path where the restart doesn't go ahead
// sends the not-done line, «self-restart: not restarted (<why>). You may continue.», as a message of its own, so the
// session never waits forever; an interrupted turn's goes as a note, since the interrupt is the person's stop.
//
// The pre-check (exitBlockers, in the shared machine code), as self-exit's: it refuses while anything
// would make the exit stop at its confirmation, or end work still running: a session cron (the
// built-in CronList, read through $.tool.call once $.tool.check allows it, so never a dialog), a
// background job under the session (the probe's S6), a subagent, a wake-up pending with self-wake (its
// marker; one that can't be read holds); each named with how to stop it, and anything unreadable refuses
// too. It runs at the call, so nothing is queued while a blocker stands,
// and again when the restart is armed, with the rest of the safe point. A subagent is checked again
// right before the exit. And no restart loop: a session whose restart opened its window less than 2
// minutes ago is refused another, at the call and right before the launch (the plugin's store keeps
// when, by session id).
//
// The pending marker: while the restart is queued or armed, %LOCALAPPDATA%\claude-self-tools\pending\
// <conversation>.json says so ({ v: 1, kind: 'restart', at }), and the coordinator holds its
// deliveries meanwhile, so that none starts a turn that would cancel the restart. It says done
// ({ v: 1, done: true }) once the exit runs or the restart is cancelled; the resumed session gets the
// deliveries.
//
// The exit waits for the session to be idle, so a message that arrives between the turn's end and the
// exit would start a turn the exit then cuts off. A main-loop turn that starts before the exit has
// started cancels the restart, as an interrupted turn does. If the window has opened by then, it is
// left waiting, and the person and the model are told so.
//
// The start folder: where `claude --resume <id>` finds the conversation. Claude Code empties a plugin's
// `$.state` at an in-process /clear or /resume, and no session.start follows; a reload of the plugin then
// sets it again from wherever the session is. So the module keeps the first session.start's folder for the
// life of the process, `$.state` only the copy that outlives a reload; the module puts it back with a
// plain set at each main-loop classic SessionStart of a clear or a resume, and at a read that finds it
// empty (the wipe may land after that SessionStart). Before anything exits, and at the call, the folder is
// checked against the conversation's transcript (checkTranscript, start-folder.ts, which matches a long
// folder's shortened project folder as Claude Code names it); one that fails it gives way to
// `$.session.root()`, then `$.session.cwd()`, each only when it passes. When none does, the call is refused,
// saying why (nothing known; folders known, none holding the transcript; or the check couldn't run) and
// what to tell the person, who restarts by hand. Every refusal of what the launch needs comes at the call,
// and so does one while `$.session.id()` lags the move a SessionStart named (the id would be the left one's).
//
// #126: a `claude --cloud` start process creates a cloud session and exits without a turn here: a restart's welcome
// (its toast, its claim's release, its first prompt) is never taken up there (cloud-start.ts).
//
// #130: after a login change, the restarted session resumes on the login .claude.json records, and Claude Code would
// stop it at its account prompt ("This session belongs to another account"). The launch skips that prompt for the
// resumed process alone (claude-launch.ps1 and the claude wrapper: ACCOUNT_CHECK, CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1).
// The call's answer says so when the shared account code (account.ts: this session's own sign-in held against
// .claude.json's account, as self-chrome's account match reads them) finds the two differ; when it can't tell, nothing
// is said. No account, email or id is shown.
import type { EngineInterface, Register } from 'claude-code'
import type { Queued, Restart } from '../types'
import { ACCOUNT_PROMPT_SAID, readClaudeAccount, resumeMeets, sessionSignIn } from './account'
import { confirmation, followedBy, idleWords, notDoneLine, queuedLine, RELOADED_FIRST } from './at-idle'
import { configureCloudStart, isCloudStart } from './cloud-start'
import { go } from './go'
import { launch as buildLaunch, parseLaunch, powershellPath, RELEASED, releaseScript, SESSION_ID, stateFolder, SYSTEM_ROOT } from './launcher'
import type { AgentLike, LaunchInput, LaunchWhere, Pane, PendingKind, Placement, Probe, ProbeTarget } from './machine'
import { goAnswer, goRun, MODEL_DEFAULT, MODEL_NAME, modelAsked, modelOfRead, modelReadScript, paneModel, agentsHeld, agentsWayOut, blockersText, claimOf, exitBlockers, idLag, isBusyAgent, isSafeFolder, isWindowName, LAUNCH_DEADLINE_MS, LAUNCH_RETRY_MS, LAUNCH_RUN_MS, launchFolderFault, launchFolderSaid, loadPlacement, markPending, movesConversation, oneLine, paneAfter, paneFallback, paneRemote, placeAfter, paneTicketPath, pickLaunchTransport, plainOutput, powershellCall, quoted, readExit, readGit, readPane, readRemoteControl, remoteAtMove, remoteTitle, resumeTitle, runProbe, safePoint, SLOT_SCRIPT_SHA256, slotPassed, slotVerified, idPathOrNone, TAB_LABEL } from './machine'
import { checkTranscript, findTranscript, isProjectOf, type Transcript, transcriptFolder } from './start-folder'
import { type ClassicIo, classicSeen, configureClassic, firstStart, keepClassic, type Move, moveBegins, moveLook, movePending, startPartner, startTaken, takeOwedStart } from './classic'
import { configureUpdateCheck, loadUpdateCheck, withUpdateNotice } from './update-check'

const queued = { plugin: 'self-restart', key: 'queued' } as const
const folder = { plugin: 'self-restart', key: 'folder' } as const
const confirmedRef = { plugin: 'self-restart', key: 'startConfirmed' } as const
const cancelsKey = { plugin: 'self-restart', key: 'cancels' } as const
/** The not-done line a restart armed in memory owes while its run is under way (types: OwedLine). */
const owedKey = { plugin: 'self-restart', key: 'owedLine' } as const
/** The session's kept custom title: self-remote-control's own value, read here and never written (any plugin reads any value). */
const keptTitle = { plugin: 'self-remote-control', key: 'title' } as const

/** After this many cancels in a row by a new turn, the row says the session is busy. */
const BUSY_AFTER = 3

/** The plugin's store key for restarts under way, by session id. */
const RESTARTS = 'restarts'
/** The plugin's store key for when each session last opened a restart's window, by session id. */
const RECENT = 'recentRestarts'

/**
 * How long after the turn's end the restart waits before it starts: half a second. Claude Code queues a plugin's
 * command behind input already waiting when the turn ended (a message typed during it, a task notification), so a
 * command queued at once would run a turn late, after that input's turn. In the half second that input's turn
 * starts, and its turn.start takes the restart back, with a note to the model. A check when the command leaves the
 * queue can't stand in for it in 2.1.319: its re-entry rule leaves a plugin's own command.run hooks out of a
 * command the plugin raised outside a hook (`hooks module ... skipped: re-entry (the plugin's own code raised it)`).
 * The same half second goes before a resumed session gives its claim back and sends its first prompt.
 */
const SETTLE_MS = 500
/** How long after the exit command to look whether the session is still here. */
const CHECK_MS = 5000
/** How long releasing the claim lock may take. */
const RELEASE_MS = 15_000
/** How long a slot honours the record the launcher left it, in seconds. */
const SLOT_SECONDS = 120
/** A restart's first prompt older than this is dropped, not sent: a window that waited this long for the old process, the session resumed later by hand. */
const STALE_MS = 15 * 60 * 1000
/** The most restarts under way the store keeps. */
const MAX_KEPT = 50
/** A second restart of one session sooner than this after the first is refused: no restart loop. */
const LOOP_MS = 2 * 60 * 1000

/** The confirmation: the restarted session's first message opens with it, its resume after it. */
const CONFIRMED = confirmation('self-restart', 'restarted')

/** The not-done line every path of a restart that didn't go ahead ends with, saying why. */
const notRestarted = (why: string): string => notDoneLine('self-restart', 'not restarted', why)

/** The longest line naming what a restart left paused. */
const PAUSED_MAX = 600

const DESCRIPTION = [
  "Restarts this session once the current turn ends: when Claude Code was started through the claude wrapper (the `claude` function from claude-code-self-tools in the person's PowerShell profile), it restarts in this same terminal tab; otherwise it opens a new terminal window in the folder this session started in. This session exits, and the tab or the window resumes this same conversation (claude --resume <this session's id>) once this process has gone.",
  "Call it when a restart is the fix: the person switched accounts, changed a setting that takes effect at startup, or a plugin won't reload (try reload_plugins_after_turn first, if it is available). Only at a finished break: never mid-merge, mid-push or mid-task. Windows only, in a session run in a terminal.",
  '`reason` (required) is recorded in the transcript. `resume` follows the confirmation in the restarted session\'s first message: what to check or do next.',
  "`model` (optional) switches the session's model by restarting, with no /model confirmation prompt: a model alias (opus, sonnet, haiku, opusplan) or an id (claude-opus-5-6), optionally followed by [1m]; \"default\" drops the model the session was started with, so it comes back on the settings' default. Left out, the restarted session keeps the model this one was started with. Switch only when the person asks, or a brief names the model: the new model reads the whole context once on its first turn, at its own price.",
  'It refuses unless the session is at a safe point, naming each blocker with how to stop it: a session cron (CronDelete), a subagent still running, a pending wake_after (cancel_wake), anything running under this session (a background job, git, a build, a dev server, a heavy-slot job), a git operation in flight, or any of that unreadable. It refuses a second restart within 2 minutes of the last.',
  "One thing is left be, since this same conversation comes back: a merge, rebase, cherry-pick, revert or bisect paused in a linked worktree this session neither started in nor works in. The restart goes ahead, and the restarted session's first message names the worktree and what is paused there, in case it was this session's.",
  "Remote Control ends with this process; when it is on, the resumed session connects it again under the session's own title, when that title is a session name.",
  'It runs only once the session is idle, and a turn that starts first cancels it.',
  idleWords(CONFIRMED),
].join(' ')

const SUBAGENT =
  "A subagent can't restart the session. Finish your piece and return its result, saying a restart is needed and why: the main session can restart."

/** Whether this session runs in a terminal with a person at its prompt; read at each session.start. */
let isTerminal = true

/**
 * The restart the last turn's end armed, until its exit starts; a main-loop turn that starts first
 * takes it back. Module state, as the timer that runs it is.
 */
let armed: Queued | undefined

/**
 * The conversation this process holds, from each main-loop classic SessionStart's own id of a startup, a
 * resume or a clear (movesConversation; a fork's names another, and the foreground stays): the one a
 * ticket for the claude wrapper's tab resumes, and what `$.session.id()` is checked against while it lags
 * the move. Unknown after a reload of the plugin (no start since), when `$.session.id()` is read alone.
 */
let current: string | undefined
/** When the SessionStart that named `current` came, by the engine's clock; undefined once it was read from `$.session.id()`. */
let currentAt: number | undefined

/**
 * The folder this process started in, as the first session.start of this module found it (in `$.state`
 * after a reload, else the session's own): the copy that outlives a /clear or a /resume, which empty
 * `$.state`. Read first (startFolderOf).
 */
let startFolder: string | undefined
/**
 * Where the start folder came from: `$.state` (kept since an earlier start), this process's own startup
 * (its SessionStart of a startup seen in this module), or `reset`: a session.start that found `$.state`
 * empty and saw no startup, a reload after Claude Code emptied it, which sets it from wherever the session is.
 */
let startFolderFrom: 'state' | 'startup' | 'reset' | undefined
/**
 * Whether the start folder is known to be where this process started, so a paused operation elsewhere may be left
 * be: set at the process's first start (firstStart) or its SessionStart of a startup, and kept in `$.state` beside
 * the folder. Missing there, it reads as unconfirmed, so a reload after a wipe never confirms what it set.
 */
let startConfirmed = false
/** Whether this module saw the main loop's SessionStart of a startup: this process's first start. */
let sawStartup = false
/** Whether this module saw the main loop's SessionStart of a clear or a resume: Claude Code emptied `$.state` then. */
let sawMove = false

/** The transcript the last main-loop classic SessionStart of a startup, a resume, a clear or a compact named: what the start folder is checked against. */
let transcript: Transcript | undefined

/** The conversations whose restart is being taken up now (welcome): the classic SessionStart's or its partner's, one at a time. */
const welcoming = new Set<string>()

/** Whether the log has said this tab's claude wrapper is an older one: once per process. */
let toldOldWrapper = false
/** Whether the log has said what is wrong with placement.json: once per process. */
let toldPlacement = false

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

/** What is queued: `resume` and `model` only when there are some, since stored state holds no undefined. */
const entry = (reason: string, resume: string | undefined, model?: string): Queued => ({ reason, ...(resume === undefined ? {} : { resume }), ...(model === undefined ? {} : { model }) })

/** How long reading this session's own command line may take. */
const MODEL_READ_MS = 15_000

/**
 * The model the restarted claude starts with, or undefined for none (the settings' default): the one the call named
 * (`asked`, checked again here); `default` drops it; with none named, the one this process was started with, read off
 * its own command line (`--model <x>` or `--model=<x>`, MODEL_NAME's shape), and none when it was started with none or
 * the line can't be read. Never throws.
 */
async function modelOf($: EngineInterface, powershell: string, probe: Probe, asked: string | undefined): Promise<string | undefined> {
  if (asked === MODEL_DEFAULT) return undefined
  if (asked !== undefined) return MODEL_NAME.test(asked) ? asked : undefined
  const own = probe.session
  if (own === null) return undefined
  try {
    const call = powershellCall(powershell, modelReadScript(own.pid, own.created))
    const run = await $.process.run(call.argv, { stdin: call.stdin, timeoutMs: MODEL_READ_MS })
    return run.exitCode === 0 ? modelOfRead(run.stdout) : undefined
  } catch {
    return undefined
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Writes `{"v":1,"cancelled":true}` over a ticket or a slot's record at `path`, read first, only while it
 * is still this launch's (`ours`): nothing there (a run that wrote nothing), or one a newer launch wrote,
 * is left as it is. A plugin can't delete a file; one left is honoured only within 120 seconds, and
 * only with its claim, which the caller releases.
 */
async function withdrawIfOurs($: EngineInterface, path: string | undefined, ours: (raw: Record<string, unknown>) => boolean): Promise<void> {
  if (path === undefined) return
  try {
    const text = await $.fs.read(path)
    if (typeof text !== 'string') return
    const raw: unknown = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
    if (!isRecord(raw) || !ours(raw)) return
    await $.fs.write(path, JSON.stringify({ v: 1, cancelled: true }))
  } catch {
    // Not there, or not of its shape: nothing of this launch's to take back.
  }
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
 * Sends `line` as a message of its own, which starts a turn: the confirmation, or a not-done line. One the engine drops
 * or refuses goes in as a note instead, read on the session's next turn, so it is never lost.
 */
async function sendLine($: EngineInterface, line: string): Promise<boolean> {
  try {
    const sent = await $.prompt.submit({ text: line })
    if (sent.drop === undefined) return true
    $.ui.toast(`Not sent as a message (${sent.drop}): the model reads it as a note on its next turn.`)
  } catch {
    $.ui.toast('Not sent as a message: the model reads it as a note on its next turn.')
  }
  await tellModel($, line)
  return false
}

/**
 * The not-done line this plugin sent as a message while a turn ran (cancelled), until that message's own turn starts:
 * its text, when it was sent, and `over`: when the first turn ended after the send. A plugin's own message runs once the
 * session is idle, so it waits behind the turn that cancelled; its hold starts there. Its own turn takes nothing back
 * (turn.start), and a restart queued meanwhile waits for it (noticeWaits).
 */
let ownNotice: { readonly text: string; readonly at: number; readonly over?: number } | undefined
/** The number of held restarts a turn has taken back from the store: a notice's timer checks it, to see one was taken during its reads. */
let takeBacks = 0

/** How long a restart waits, from the end of the turn the notice waited behind, for the notice to start its turn. */
const NOTICE_MS = 60_000

/** Whether the plugin's own not-done line hasn't started its turn yet and its hold, from the end of the turn it waited behind, hasn't run out. */
function noticeWaits(now: number): boolean {
  if (ownNotice === undefined) return false
  return ownNotice.over === undefined || (now >= ownNotice.over && now - ownNotice.over < NOTICE_MS)
}

/**
 * Whether a turn's text is the plugin's own notice's turn: the notice's line, alone or after a prefix another plugin's
 * prompt.submit hook added. Text after the line (a person's message queued with it) is a message of its own. The engine's
 * turn.start carries no origin, so the line itself is the mark.
 */
function isOwnNotice(turnText: string, line: string): boolean {
  const text = turnText.trim()
  const mark = line.trim()
  const at = text.indexOf(mark)
  return at >= 0 && text.slice(at + mark.length).trim() === ''
}

/**
 * Arms a queued restart: the pending marker, the line it owes, and its run half a second on (restartOrSay). Used at the
 * end of a finished turn and by the timer at the end of a notice's hold.
 */
async function armQueued($: EngineInterface, value: Queued): Promise<void> {
  armed = value
  await mark($, 'restart')
  // The line this restart owes while it lives in this module alone: a plugin reload before it ends sends it (sayOwedAtStart).
  try {
    await $.state.set(owedKey, { line: notRestarted(RELOADED_FIRST), at: await $.clock.now() })
    if (armed === value) owedWritten.add(value)
    // A turn that took it back while the line was written has said its own: the record goes.
    else await takeOwed($)
  } catch {
    // Unwritten, a reload leaves no line for it; the run's own lines still go.
  }
  $.clock.after(SETTLE_MS, () => void restartOrSay($, value))
}

/**
 * The end of a notice's hold: a restart still queued, with no turn running, is armed now (a running turn's end arms it);
 * the notice's turn was not recognised, merged with another message, or never came.
 */
async function noticeLapsed($: EngineInterface, notice: { readonly text: string; readonly at: number }): Promise<void> {
  const held = (): boolean => ownNotice !== undefined && ownNotice.text === notice.text && ownNotice.at === notice.at
  if (!held()) return
  if (go.running) {
    ownNotice = undefined
    return
  }
  const taken = takeBacks
  try {
    const { value } = await $.state.get(queued)
    // A turn that started during the read took the held restart back (its turn.start clears the notice): nothing is left to arm.
    if (!held() || takeBacks !== taken) return
    if (!value || go.running) {
      ownNotice = undefined
      return
    }
    await $.state.set(queued, null)
    if (takeBacks !== taken) return
    if (go.running) {
      // A turn came while the value was cleared: it stays queued, and that turn's end arms it.
      await $.state.set(queued, value)
      ownNotice = undefined
      return
    }
    // Armed first (armed is set before its first await), and only then is the notice let go: a turn that starts from here
    // finds the restart armed, or finds nothing held, never a notice that is still waiting to arm.
    const arming = armQueued($, value)
    ownNotice = undefined
    await arming
  } catch {
    // The next turn's end arms what is still queued.
  }
}

/** The agents still to report (any that hasn't ended); undefined when the list can't be read. */
async function busyAgents($: EngineInterface): Promise<readonly AgentLike[] | undefined> {
  try {
    return (await $.agent.list()).filter(a => isBusyAgent(a.status))
  } catch {
    return undefined
  }
}

/**
 * Why a restart can't go ahead with these agents, or undefined when none is still to report. One that
 * won't report on its own (an idle teammate, a status not known here) holds too, saying how to clear it.
 */
function blocked(busy: readonly AgentLike[] | undefined): string | undefined {
  if (busy === undefined) return "the session's subagents can't be read, so whether any is still running is unknown"
  if (busy.length === 0) return undefined
  const way = agentsWayOut(busy)
  return `${agentsHeld(busy)}, and ${busy.length === 1 ? 'its work' : 'their work'} would end with this process${way === undefined ? '' : `; ${way}`}`
}

/** A variable of this process's environment, or undefined when unset or unreadable. */
async function env($: EngineInterface, read: () => Promise<string | undefined>): Promise<string | undefined> {
  try {
    return await read()
  } catch {
    return undefined
  }
}

/**
 * What stands in the exit's way now (the pre-check: crons, the probe's S6, subagents, a wake-up
 * pending), each with how to stop it, as one line; undefined when nothing does. Only for a launch that
 * could be planned: where it can't be (off Windows, an id claude --resume doesn't take, no folder that
 * holds the transcript), the call is refused before this.
 */
async function blockers($: EngineInterface, launch: ProbeTarget): Promise<string | undefined> {
  const found = exitBlockers(await readExit($, launch, await exitMore($, launch.id)))
  return found.length === 0 ? undefined : blockersText(found)
}

/** What the pre-check reads besides the machine: this conversation's wake-up. */
async function exitMore($: EngineInterface, id: string | undefined): Promise<{ readonly wake?: { readonly state: string; readonly id: string } }> {
  const local = await env($, () => $.env.get('LOCALAPPDATA'))
  return id !== undefined && isSafeFolder(local) ? { wake: { state: stateFolder(local), id } } : {}
}

/** Whether `folder` is plainly gone: `$.fs.stat` fails with ENOENT for a missing path alone, never for a refusal. */
async function isGone($: EngineInterface, folder: string): Promise<boolean> {
  try {
    await $.fs.stat(folder)
    return false
  } catch (err) {
    return /\bENOENT\b/.test(why(err))
  }
}

/**
 * The folders this session is known by besides where it resumes: `cwd`, the one it started in and its project root,
 * each when it reads and isn't gone (one that can't be read stays, so git's read of it holds). `started`: whether
 * the start folder is confirmed (startConfirmed) and there; without it nothing paused is left be.
 */
async function sessionFolders($: EngineInterface, cwd: string): Promise<{ readonly folders: readonly string[]; readonly started: boolean }> {
  const folders: string[] = []
  const add = async (folder: string): Promise<boolean> => {
    if (folder === '' || (await isGone($, folder))) return false
    folders.push(folder)
    return true
  }
  await add(cwd)
  let started = false
  try {
    const start = await startFolderOf($)
    if (start !== undefined) started = (await add(start)) && startConfirmed
  } catch {
    // Unknown: nothing paused is left be.
  }
  try {
    const root = await $.session.root()
    if (typeof root === 'string') await add(root)
  } catch {
    // One folder fewer to count as the session's.
  }
  return { folders, started }
}

/** What a restart left paused, as the first message says it (`said`, at most PAUSED_MAX) and as the log does (`full`). */
type PausedLines = { readonly said: string; readonly full: string }

function pausedLines(spared: readonly string[]): PausedLines {
  const line = (shown: number): string => {
    const more = spared.length - shown
    const named = shown === 0 ? `${more === 1 ? '1 paused operation' : `${more} paused operations`}, named in the log` : `${spared.slice(0, shown).join('; ')}${more === 0 ? '' : `; and ${more} more`}`
    return oneLine(`Left paused, in a worktree this session neither started in nor works in: ${named}. If this session paused it, finish it there.`, Number.MAX_SAFE_INTEGER)
  }
  let shown = spared.length
  while (shown > 0 && line(shown).length > PAUSED_MAX) shown -= 1
  return { said: line(shown), full: line(spared.length) }
}

/**
 * Why this session isn't at a safe point to exit, or undefined when it is. First the pre-check
 * (exitBlockers: a session cron, a background job under the session, a subagent, each with how to
 * stop it); then the shared safePoint, on the same probe of the process tree (this session's id, no
 * config folder, no claim) and git's state where the session started and works: git, a dev server or
 * a heavy-slot job under this claude.exe, or git in flight, holds it too. Anything that can't be read
 * holds it. At a safe point, the probe it judged on: its process table says whether this claude.exe
 * runs right under the claude wrapper's tab; and `paused`, the lines naming what git's read left be: an
 * operation paused in a worktree that isn't this session's (readGit's sparePaused, a restart's alone, and only
 * when the folder the session started in is known).
 */
async function notSafe($: EngineInterface, launch: ProbeTarget & { readonly cwd: string }): Promise<{ readonly unsafe: string } | { readonly probe: Probe; readonly paused?: PausedLines }> {
  const read = await readExit($, launch, await exitMore($, launch.id))
  const found = exitBlockers(read)
  if (found.length > 0) return { unsafe: blockersText(found) }
  let cwd: string
  try {
    cwd = await $.session.cwd()
  } catch (err) {
    return { unsafe: `this session's folder can't be read, so git's state there is unknown (${why(err)})` }
  }
  const known = await sessionFolders($, cwd)
  const git = await readGit($, { start: launch.cwd, folders: known.folders, dirty: false, sparePaused: known.started })
  // The probe and the agents were read whole above, or the pre-check would have held.
  const safe = safePoint(read.busy ?? 'it was not run', git, read.agents)
  if (safe.verdict !== 'clear') return { unsafe: `this session isn't at a safe point (${safe.reasons.join('; ')})` }
  if (typeof read.busy !== 'object') return { unsafe: 'the machine probe was not run, so what runs under this session is unknown' }
  const paused = git.isReadable && git.spared !== undefined ? pausedLines(git.spared) : undefined
  return { probe: read.busy, ...(paused === undefined ? {} : { paused }) }
}

/**
 * This tab's claude wrapper, when the restart can use it: the session carries CLAUDE_PANE_TOKEN, the
 * wrapper's pane file for it reads, and the PowerShell it names is this claude.exe's own parent on
 * `probe`, the one the safe point was judged on (paneFallback); and, when the restart turns Remote Control
 * on under `rcName`, the wrapper passes that name on its resume (paneRemote). `fallback` says why a session
 * with a token can't use its tab; undefined when it has none (it wasn't started through the wrapper).
 */
async function paneOf($: EngineInterface, launch: { id: string; cwd: string }, probe: Probe, rcName: string | undefined, model: string | undefined): Promise<{ readonly token: string; readonly state: string; readonly pane: Pane } | { readonly fallback: string } | undefined> {
  const token = await env($, () => $.env.get('CLAUDE_PANE_TOKEN'))
  if (token === undefined || token === '') return undefined
  const local = await env($, () => $.env.get('LOCALAPPDATA'))
  if (!isSafeFolder(local)) return { fallback: `%LOCALAPPDATA% reads ${JSON.stringify(local ?? '')}, not an absolute folder without quotes, so the tab's pane file can't be found` }
  if (current !== undefined && current !== launch.id) return { fallback: `this session's id reads ${launch.id}, but the start of this conversation named ${current}` }
  if (!isSafeFolder(launch.cwd)) return { fallback: `the folder this session started in (${JSON.stringify(launch.cwd)}) is not an absolute folder without quotes or control characters` }
  const state = stateFolder(local)
  const pane = await readPane($, state, token)
  if ('why' in pane) return { fallback: pane.why }
  if (pane.v < 3 && !toldOldWrapper) {
    toldOldWrapper = true
    $.ui.log("this tab's claude wrapper is an older one (its pane file is version 2): a session it resumes gets no CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP, and its last look reads less. Copy the current claude-wrapper.ps1 into place.")
  }
  const passed = paneFallback(probe, pane)
  if (passed !== undefined) return { fallback: passed }
  const unnamed = rcName === undefined ? undefined : paneRemote(pane)
  if (unnamed !== undefined) return { fallback: unnamed }
  const unmodeled = model === undefined ? undefined : paneModel(pane)
  return unmodeled === undefined ? { token, state, pane } : { fallback: unmodeled }
}

/**
 * Remote Control at this restart: the name it comes up under in the process the restart places, from its first
 * connect, or why none. The session's kept custom title (self-remote-control's `title`, read here, never written),
 * when it is a session name, and the session reads connected now or the setting for all sessions is on
 * (remoteTitle, remoteAtMove). Read the title first: with no name to give, Remote Control isn't read at all.
 */
async function remoteOf($: EngineInterface): Promise<{ readonly name: string } | { readonly none: string }> {
  let title: unknown
  try {
    title = (await $.state.get(keptTitle)).value
  } catch (err) {
    // Said as the other reads that fail here are (placement.json's, the wrapper's pane file): in the log, in its own words.
    const unread = `self-remote-control's kept title for this session couldn't be read (${why(err)})`
    $.ui.log(`${unread}, so the restart passes Remote Control no name: the process it places connects only if the setting for all sessions connects it, under a title Claude Code gives.`)
    return { none: unread }
  }
  const named = remoteTitle(title)
  return 'none' in named ? named : remoteAtMove(named.name, await readRemoteControl($))
}

/** placement.json, or null: a bad file means no placement, said in the log once. */
async function placementOf($: EngineInterface, state: string): Promise<Placement | null> {
  const read = await loadPlacement($, state)
  if (read.errors !== undefined && !toldPlacement) {
    toldPlacement = true
    $.ui.log(`placement.json is not of its shape, so it isn't used: ${oneLine(read.errors.join('; '), 400)}`)
  }
  return read.placement
}

/** This tab's stamp, as its environment says, each checked: what `tab: same` goes by. A hand-started tab has none. */
async function stampOf($: EngineInterface): Promise<{ readonly window?: string; readonly tab?: string }> {
  const window = await env($, () => $.env.get('CLAUDE_SELF_TOOLS_WT_WINDOW'))
  const tab = await env($, () => $.env.get('CLAUDE_SELF_TOOLS_WT_TAB'))
  return { ...(isWindowName(window) ? { window } : {}), ...(typeof tab === 'string' && TAB_LABEL.test(tab) ? { tab } : {}) }
}

/**
 * Where the launch keeps its files and reads its checks: the plugins' state folder under
 * %LOCALAPPDATA%, and this session's own config folder (CLAUDE_CONFIG_DIR, or %USERPROFILE%\.claude),
 * whose registry the window's last look reads; `refusal` when either isn't an absolute folder.
 */
async function places($: EngineInterface): Promise<{ readonly state: string; readonly configDirs: readonly string[] } | { readonly refusal: string }> {
  const local = await env($, () => $.env.get('LOCALAPPDATA'))
  if (!isSafeFolder(local)) return { refusal: `%LOCALAPPDATA% reads ${JSON.stringify(local ?? '')}, not an absolute folder without quotes, so the claim lock can't be kept` }
  const own = await configDirOf($)
  if ('refusal' in own) return own
  return { state: stateFolder(local), configDirs: [own.dir] }
}

/** This session's own config folder (CLAUDE_CONFIG_DIR, or %USERPROFILE%\.claude), whose projects hold its transcript; `refusal` when it isn't an absolute folder. */
async function configDirOf($: EngineInterface): Promise<{ readonly dir: string } | { readonly refusal: string }> {
  const configured = await env($, () => $.env.get('CLAUDE_CONFIG_DIR'))
  const profile = await env($, () => $.env.get('USERPROFILE'))
  const own = configured !== undefined && configured !== '' ? configured : profile === undefined ? undefined : `${profile}\\.claude`
  if (!isSafeFolder(own)) return { refusal: `this session's config folder (CLAUDE_CONFIG_DIR, or %USERPROFILE%\\.claude) reads ${JSON.stringify(own ?? '')}, not an absolute folder without quotes` }
  return { dir: own.replace(/\\+$/, '') }
}

/**
 * The folder this process started in: the module's copy, else the one `$.state` kept (after a reload, which
 * the module takes as its copy); undefined when neither knows it. A `$.state` read empty while the module
 * knows it is written back, with a plain set: Claude Code emptied it at a /clear or a /resume.
 */
async function startFolderOf($: EngineInterface): Promise<string | undefined> {
  const { value } = await $.state.get(folder)
  const kept = typeof value === 'string' && value !== '' ? value : undefined
  if (startFolder === undefined && kept !== undefined) {
    startFolder = kept
    startFolderFrom = 'state'
    startConfirmed = (await $.state.get(confirmedRef)).value === true
  }
  else if (kept === undefined && startFolder !== undefined) {
    await $.state.set(folder, startFolder)
    if (startConfirmed) await $.state.set(confirmedRef, true)
    // #53: the wipe took the word that classic hooks reach this process too: it goes back with the folder (classic.ts).
    await keepClassic($, classicIo($))
  }
  return startFolder
}

/** The start folder back in `$.state` from the module's copy, with a plain set: at a /clear's or a /resume's SessionStart, which may come before the wipe or after it. */
async function restoreFolder($: EngineInterface): Promise<void> {
  if (startFolder !== undefined) await $.state.set(folder, startFolder)
  if (startFolder !== undefined && startConfirmed) await $.state.set(confirmedRef, true)
  // #53: and the word that classic hooks reach this process, which the wipe takes too (classic.ts).
  await keepClassic($, classicIo($))
}

/** A folder this session is known by, and what it is to the session. */
type Known = { readonly role: 'the folder it started in' | 'where the plugin started again' | 'its project root' | 'its folder'; readonly folder: string }

/** `folder`'s parent, or undefined at a drive's root. */
function parentOf(folder: string): string | undefined {
  const trimmed = folder.replace(/\\+$/, '')
  const at = trimmed.lastIndexOf('\\')
  if (at < 0 || /^[A-Za-z]:$/.test(trimmed)) return undefined
  return at === 2 && /^[A-Za-z]:/.test(trimmed) ? `${trimmed.slice(0, 2)}\\` : trimmed.slice(0, at)
}

/** Of the known folders and their parents, the first whose project folder is named `name`; undefined when none is. */
function folderNamed(known: readonly Known[], name: string): string | undefined {
  for (const { folder } of known) {
    for (let up: string | undefined = folder; up !== undefined; up = parentOf(up)) {
      if (isProjectOf(name, up)) return up
    }
  }
  return undefined
}

/** The known folders as one phrase, each named once with every role it has: "C:\a (the folder it started in, its project root)". */
function knownText(known: readonly Known[]): string {
  const byFolder = new Map<string, { folder: string; roles: string[] }>()
  for (const { role, folder } of known) {
    const key = folder.toLowerCase()
    const seen = byFolder.get(key) ?? { folder, roles: [] }
    seen.roles.push(role)
    byFolder.set(key, seen)
  }
  return [...byFolder.values()].map(({ folder, roles }) => `${folder} (${roles.join(', ')})`).join(', nor ')
}

/**
 * Where `claude --resume <id>` finds this conversation, checked against its transcript before anything
 * exits (checkTranscript): the folder this process started in; else `$.session.root()`, then
 * `$.session.cwd()`, each only when it passes (a reload after the wipe set the start folder again from
 * wherever the session was, or it was lost). When none passes, why, in one of three words, each ending with
 * what to tell the person (the model can't exit by itself): no folder known at all; folders known, none of
 * them holding the transcript (named, with the project folder that does hold it when it can be found); or
 * the check couldn't run.
 */
async function resumeFolder($: EngineInterface, id: string): Promise<{ readonly folder: string } | { readonly refusal: string }> {
  const config = await configDirOf($)
  if ('refusal' in config) return config
  // Why the start folder isn't known, when it isn't: a cause only when it is the known one.
  let unread: string | undefined
  const reads: readonly [() => Known['role'], () => Promise<string | undefined>][] = [
    [() => (startFolderFrom === 'reset' ? 'where the plugin started again' : 'the folder it started in'), () => startFolderOf($)],
    [() => 'its project root', () => $.session.root()],
    [() => 'its folder', () => $.session.cwd()],
  ]
  const known: Known[] = []
  let unchecked: { readonly known: Known; readonly error: string } | undefined
  for (const [n, [roleOf, read]] of reads.entries()) {
    let found: string | undefined
    try {
      found = await read()
    } catch (err) {
      if (n === 0) unread = why(err)
      continue
    }
    const role = roleOf()
    if (typeof found !== 'string' || found === '') continue
    known.push({ role, folder: found })
    const checked = await checkTranscript($, found, id, [config.dir], transcript)
    if ('error' in checked) unchecked ??= { known: { role, folder: found }, error: checked.error }
    else if (checked.holds) return { folder: found }
  }
  const byHand = (where: string) => `Tell the person to restart by hand: exit (/exit), then run \`claude --resume ${id}\` in ${where}`
  if (unchecked !== undefined) {
    return { refusal: `whether ${unchecked.known.folder} (${unchecked.known.role}) holds this conversation's transcript can't be checked: ${unchecked.error}. ${byHand(`${unchecked.known.folder}, if that is the folder the session started in`)}` }
  }
  const project = transcriptFolder(transcript, id) ?? (await findTranscript($, id, [config.dir]))
  const kept = project === undefined ? '' : `; Claude Code keeps its transcript in ${project}`
  // The folder that project folder is named for, when a known folder or one of its parents is.
  const name = project === undefined ? undefined : project.slice(Math.max(project.lastIndexOf('\\'), project.lastIndexOf('/')) + 1)
  const named = name === undefined ? undefined : folderNamed(known, name)
  const where = name === undefined ? 'the folder the session started in' : named === undefined ? `the folder ${name} is named for` : `${named} (the folder ${name} is named for)`
  const cause = unread !== undefined ? `the plugin's session state can't be read (${unread})` : sawMove ? 'Claude Code emptied plugin state at a /clear or /resume' : "the plugin's session state holds none"
  if (known.length === 0) {
    return { refusal: `no folder of this session is known, not even the one it started in: ${cause}, and the session's folders can't be read${kept}. ${byHand(where)}` }
  }
  const lost = known.some(k => k.role === 'the folder it started in' || k.role === 'where the plugin started again') ? '' : `the folder it started in isn't known (${cause}), and `
  return { refusal: `${lost}none of this session's folders holds its transcript: not ${knownText(known)}${kept}. ${byHand(where)}` }
}

/** The pending marker: `kind` while the restart is queued or armed, null once it ran or was cancelled. */
async function mark($: EngineInterface, kind: PendingKind | null): Promise<void> {
  const failed = await markPending($, kind)
  if (failed !== undefined) $.ui.log(`the pending marker wasn't written (${failed}); the coordinator ignores an old one after 15 minutes.`)
}

/**
 * #130: what the restarted session meets at Claude Code's account prompt: 'prompt' when this session runs on another
 * account than the login a new claude process starts on (.claude.json's), as the shared account code reads the two
 * (Windows: a restart runs there alone); else 'unknown', the same account or no way to tell. Never throws.
 */
async function accountAtResume($: EngineInterface): Promise<'prompt' | 'unknown'> {
  try {
    return resumeMeets(await readClaudeAccount($, 'windows', await sessionSignIn($)))
  } catch {
    return 'unknown'
  }
}

/**
 * What the launch needs, each from the engine, never from the tool's input; or why it can't go ahead. `state`, the state
 * folder, is what the probe reads this pane's slot by (restartLegs): null when %LOCALAPPDATA% isn't an absolute folder,
 * and then no slot is used and the launch itself is refused, saying so (places).
 */
async function plan($: EngineInterface): Promise<(ProbeTarget & { readonly cwd: string }) | { readonly refusal: string }> {
  const os = await env($, () => $.env.get('OS'))
  if (os !== 'Windows_NT') return { refusal: 'a restart opens its new window only on Windows so far' }
  const root = await env($, () => $.env.get('SystemRoot'))
  if (root === undefined || !SYSTEM_ROOT.test(root)) {
    return { refusal: `the Windows folder (SystemRoot) reads ${JSON.stringify(root ?? '')}, not a drive and one plain folder, so PowerShell can't be found by its known path` }
  }
  let id: string
  try {
    id = await $.session.id()
  } catch (err) {
    return { refusal: `this session's id can't be read: ${why(err)}` }
  }
  if (!SESSION_ID.test(id)) return { refusal: `this session's id (${JSON.stringify(id)}) is not one claude --resume takes` }
  // #53: a /clear or a /resume a session end began, where no classic SessionStart named the conversation it moved to,
  // and `$.session.id()` doesn't read that one yet: a restart now would resume the conversation left.
  if (movePending()) {
    await lookForMove($)
    if (movePending()) {
      return { refusal: `this session's id reads ${id}, but a /clear or a /resume has just ended that conversation, and the id doesn't name the one it moved to yet: which one a restart would resume is unclear. Try again in a moment` }
    }
    try {
      id = await $.session.id()
    } catch (err) {
      return { refusal: `this session's id can't be read: ${why(err)}` }
    }
    if (!SESSION_ID.test(id)) return { refusal: `this session's id (${JSON.stringify(id)}) is not one claude --resume takes` }
  }
  // Right after a move, `$.session.id()` may still read the conversation left: the SessionStart's id stands
  // for ID_LAG_MS, and a restart then would resume the wrong one. Past that, the id is the conversation.
  if (current !== undefined && current !== id) {
    const now = await $.clock.now()
    if (idLag(current, currentAt, id, now) === 'lags') {
      const since = currentAt === undefined ? 1 : Math.max(1, Math.round((now - currentAt) / 1000))
      return { refusal: `this session's id reads ${id}, but its last SessionStart named ${current} ${secondsText(since)} ago: it is moving between conversations, so which one a restart would resume is unclear. Try again in a moment` }
    }
    current = id
    currentAt = undefined
  }
  // Where it started, not where it is now: `--resume <id>` looks the session up under the folder's project.
  const found = await resumeFolder($, id)
  if ('refusal' in found) return found
  const local = await env($, () => $.env.get('LOCALAPPDATA'))
  return { powershell: powershellPath(root), id, state: isSafeFolder(local) ? stateFolder(local) : null, cwd: found.folder }
}

/** The restarts under way in the store, each one checked; dropped: anything else, and those gone stale. */
async function restarts($: EngineInterface, now: number): Promise<Record<string, Restart>> {
  const stored = await $.store.get(RESTARTS)
  const kept: Record<string, Restart> = {}
  if (!isRecord(stored)) return kept
  for (const [id, value] of Object.entries(stored)) {
    if (!SESSION_ID.test(id) || !isRecord(value) || typeof value.at !== 'number' || typeof value.reason !== 'string') continue
    if (now - value.at > STALE_MS && now >= value.at) continue
    kept[id] = {
      at: value.at,
      reason: value.reason,
      ...(typeof value.resume === 'string' ? { resume: value.resume } : {}),
      ...(typeof value.claim === 'string' ? { claim: value.claim } : {}),
      ...(value.stood === true ? { stood: true as const } : {}),
      ...(typeof value.model === 'string' && MODEL_NAME.test(value.model) ? { model: value.model } : {}),
      ...(typeof value.paused === 'string' ? { paused: oneLine(value.paused, PAUSED_MAX) } : {}),
    }
  }
  return kept
}

/** Keeps this restart for the process that resumes the session, or takes it back (`value` null). */
async function keep($: EngineInterface, id: string, value: Restart | null): Promise<void> {
  const now = await $.clock.now()
  const all = await restarts($, now)
  delete all[id]
  const rest = Object.entries(all).slice(-(MAX_KEPT - 1))
  await $.store.set(RESTARTS, Object.fromEntries(value === null ? rest : [...rest, [id, value]]))
}

/** Says a restart didn't go ahead: a toast for the person, a note for the model. */
/** When the window of this session's last restart opened, if that was less than 2 minutes ago. */
async function lastRestart($: EngineInterface, id: string): Promise<number | undefined> {
  const [stored, now] = await Promise.all([$.store.get(RECENT), $.clock.now()])
  const at = isRecord(stored) ? stored[id] : undefined
  return typeof at === 'number' && now >= at && now - at < LOOP_MS ? at : undefined
}

/** Notes that this session's restart opened its window now; drops the notes 2 minutes old. */
async function noteRestart($: EngineInterface, id: string): Promise<void> {
  const [stored, now] = await Promise.all([$.store.get(RECENT), $.clock.now()])
  const kept: Record<string, number> = {}
  if (isRecord(stored)) {
    for (const [other, at] of Object.entries(stored)) {
      if (SESSION_ID.test(other) && typeof at === 'number' && now >= at && now - at < LOOP_MS) kept[other] = at
    }
  }
  kept[id] = now
  await $.store.set(RECENT, kept)
}

/** Why a restart this soon after the last is refused. */
/** A count of seconds, as words: "1 second", "5 seconds". */
const secondsText = (n: number): string => `${n} second${n === 1 ? '' : 's'}`

async function loop($: EngineInterface, at: number): Promise<string> {
  const seconds = Math.max(1, Math.round(((await $.clock.now()) - at) / 1000))
  return `this session restarted ${secondsText(seconds)} ago, and a second restart within 2 minutes is refused, so that restarts can't loop unattended`
}

/** The restarts this module armed with an owed line written for them (owedKey). */
const owedWritten = new WeakSet<Queued>()

/** The restarts whose owed line this module took: their own lines, the not-done ones and the run's, are theirs to say. */
const owedTaken = new WeakSet<Queued>()

/** Takes the owed line's record, if it is still there (compare-and-set): its line when this call took it. */
async function takeOwed($: EngineInterface): Promise<string | undefined> {
  const held = await $.state.get(owedKey)
  if (!held.value) return undefined
  return (await $.state.set(owedKey, null, { ifVersion: held.version })).isSet ? held.value.line : undefined
}

/**
 * Whether this module still speaks for `value`: true when it wrote no owed line for it (nothing to take), when it took
 * that line already, or when it takes it now. False when the line is gone: the module a plugin reload started took it,
 * and said the restart didn't run, so this one says nothing more and goes no further. A record that can't be read or
 * taken counts as this module's: a line said twice beats one never said.
 */
async function speaksFor($: EngineInterface, value: Queued): Promise<boolean> {
  if (!owedWritten.has(value) || owedTaken.has(value)) return true
  try {
    if ((await takeOwed($)) === undefined) return false
  } catch {
    // Unreadable: this module goes on, and says its own lines.
  }
  owedTaken.add(value)
  return true
}

/**
 * At a module's start: a restart the module before it armed and never finished (a plugin reload ended its run, with its
 * timer) owes its not-done line, which goes now, not awaited: a submitted prompt starts its turn only once the start is
 * done. The pending marker goes to done with it.
 */
async function sayOwedAtStart($: EngineInterface): Promise<void> {
  let line: string | undefined
  try {
    line = await takeOwed($)
  } catch {
    return
  }
  if (line === undefined) return
  await mark($, null)
  $.ui.toast("Restart didn't run: the plugins reloaded before it ran.")
  void sendLine($, line)
}

/**
 * Says an armed restart didn't go ahead: the pending marker done, a toast for the person, and for the model `line`, its
 * not-done line, sent as a message (sendLine); or, `asNote`, as a note, when a new turn took the restart back and that
 * turn's not-done line went already (cancelled). Only while this module speaks for it (speaksFor): after a plugin
 * reload the new module's start has said it.
 */
async function refuse($: EngineInterface, value: Queued, toast: string, line: string, asNote = false): Promise<void> {
  await mark($, null)
  if (!(await speaksFor($, value))) return
  $.ui.toast(toast)
  if (asNote) await tellModel($, line)
  else await sendLine($, line)
}

/**
 * The row the model reads in the restarted session: why it restarted, and, when this pane's slot
 * runner was passed over for `placed` (a new window, or the tab or window placement.json names), why, quoted;
 * when a tab with a claude wrapper's token was, why too.
 */
const record = ({ reason }: Queued, placed: string, fallback?: string, tab?: string): string =>
  `This session restarted at its own request (restart_after_turn). Reason: ${reason}${fallback === undefined ? '' : ` It restarted in ${placed}, not this pane's slot: ${quoted(fallback)}.`}${tab === undefined ? '' : ` It restarted in a new window, not in its tab through the claude wrapper: ${quoted(tab)}.`}`

/**
 * A queued restart that a new turn took back: its not-done line, sent as a message (sendLine), never lost silently.
 * Cancels are counted while they come in a row; from the third, the line says the session is busy: queue it again
 * when it is idle, or ask the merger or the owner.
 */
async function cancelled($: EngineInterface, value: Queued): Promise<void> {
  // After a plugin reload, the new module's start said it already.
  if (!(await speaksFor($, value))) return
  let count = 1
  try {
    const { value: last } = await $.state.get(cancelsKey)
    count = last !== null && last !== undefined && last.key === 'restart' ? last.count + 1 : 1
    await $.state.set(cancelsKey, { key: 'restart', count })
  } catch {
    // Counted or not, the line goes.
  }
  const busy = count >= BUSY_AFTER ? ` That is ${count} in a row: this session is busy. Queue it again when it's idle, or ask the merger or the owner.` : ''
  const line = `${notRestarted('a new turn started before this session exited')} Queue it again at the next finished break.${busy}`
  // Sent while a turn runs, so its own turn starts after that one: kept, so that turn takes nothing back.
  const notice = { text: line, at: await $.clock.now() }
  ownNotice = notice
  if (!(await sendLine($, line)) && ownNotice === notice) ownNotice = undefined
}

/**
 * Runs the armed restart (restartNow). One that fails outright, while still armed, ends with its not-done line too, so
 * the session, idle since the call, never waits forever.
 */
async function restartOrSay($: EngineInterface, value: Queued): Promise<void> {
  try {
    await restartNow($, value)
  } catch (err) {
    if (armed !== value) {
      $.ui.log(`the restart failed after it was taken back or had said how it went: ${why(err)}`)
      return
    }
    armed = undefined
    try {
      await refuse($, value, `Restart failed: ${why(err)}`, notRestarted(`the restart failed: ${why(err)}`))
    } catch {
      // Nothing more reaches the session.
    }
  }
}

/** Opens the window, then exits; says so at each step that didn't go ahead. */
async function restartNow($: EngineInterface, value: Queued): Promise<void> {
  if (armed !== value) return
  // The break held long enough for the run to start: the cancels in a row end here. A count that
  // can't be cleared never stops the run.
  try {
    await $.state.set(cancelsKey, null)
  } catch {
    // The next cancel counts on from it; nothing else depends on it.
  }
  $.ui.status(undefined)
  const busy = await busyAgents($)
  const stop = blocked(busy)
  if (stop !== undefined) {
    armed = undefined
    const once = busy !== undefined && agentsWayOut(busy) !== undefined ? 'they have ended' : 'they have reported'
    await refuse($, value, `Restart cancelled: ${stop}.`, `${notRestarted(stop)} Call restart_after_turn again once ${once}.`)
    return
  }
  const launch = await plan($)
  if ('refusal' in launch) {
    armed = undefined
    await refuse($, value, `Restart didn't run: ${launch.refusal}.`, notRestarted(launch.refusal))
    return
  }
  const lately = await lastRestart($, launch.id)
  if (lately !== undefined) {
    armed = undefined
    const said = await loop($, lately)
    await refuse($, value, `Restart didn't run: ${said}.`, `${notRestarted(said)} If a restart is still the fix, tell the person, who can restart by hand.`)
    return
  }
  // The pre-check again, and the safe point (S1-S6), as a switch's: nothing may still run under this
  // session when it exits, and no cron may make the exit ask.
  const judged = await notSafe($, launch)
  if ('unsafe' in judged) {
    armed = undefined
    await refuse($, value, `Restart didn't run: ${judged.unsafe}.`, `${notRestarted(judged.unsafe)} Call restart_after_turn again once they are done.`)
    return
  }
  // A turn that started while the checks above ran has taken it back, and said so.
  if (armed !== value) return
  const paused = judged.paused?.said
  if (judged.paused !== undefined) $.ui.log(judged.paused.full)
  // Remote Control under the session's own name in the process the restart places, from its first connect, when it is on.
  const remote = await remoteOf($)
  const rcName = 'name' in remote ? remote.name : undefined
  if ('none' in remote) $.ui.log(`the restart turns no Remote Control on under a name: ${remote.none}.`, { to: 'debug' })
  // The model the restarted claude starts with: the one the call named, none for `default`, else the one this process
  // was started with. A tab whose wrapper passes no model on its resume is passed over when one is named (paneOf).
  const model = await modelOf($, launch.powershell, judged.probe, value.model)
  // This tab's claude wrapper, tried first; without a token, or with one it can't use, the launcher.
  const pane = await paneOf($, launch, judged.probe, rcName, model)
  // A turn that started while the model's command line was read has taken it back, and said so: no record, no claim, no run.
  if (armed !== value) return
  const tabFallback = pane !== undefined && 'fallback' in pane ? oneLine(pane.fallback, 300) : undefined
  // Kept before the window opens: the process it starts reads it once this one has exited. This process has taken its
  // own start up: a reload of the plugin here never takes the record for a restart that arrived (#53, classic.ts).
  const kept: Restart = { at: await $.clock.now(), reason: value.reason, ...(value.resume === undefined ? {} : { resume: value.resume }), ...(model === undefined ? {} : { model }), ...(paused === undefined ? {} : { paused }) }
  await startTaken(classicIo($), launch.id)
  await keep($, launch.id, kept)
  let opened: string | undefined
  /** A new turn took the restart back before a run of the launcher: nothing was claimed or placed for it. */
  let withdrawn = false
  let slot: string | undefined
  let fallback: string | undefined
  /** Why the slot runner found over this session isn't used, by the probe that judged, or by the launch's own later look: said whatever the restart then did. */
  let passedSlot = slotPassed(judged.probe)
  let tab = false
  /** The place tried last was this tab's ticket (a hosted window tries placement.json's places first). */
  let triedTab = pane !== undefined && 'token' in pane
  /** Where the placement put it: a new tab, or a named window. */
  let placedAt: string | undefined
  /** The claim the ticket, the slot's record or the window holds, once it is in place. */
  let claimed: string | undefined
  // One run of the shared launcher (launch, machine.ts): it checks this is the claude.exe the probe
  // judged, takes the claim on this conversation for one launch, and places the restart: this tab's
  // ticket when the claude wrapper runs it; else this pane's slot when its runner is verified and takes
  // the folder; else a new window running claude-launch.ps1. The wrapper, the slot and the window each
  // resume only while the claim lock still names it, and right before claude look again.
  const site = await places($)
  const own = judged.probe.session
  const folderFault = launchFolderFault(launch.cwd)
  if ('refusal' in site) opened = site.refusal
  else if (folderFault !== undefined) opened = launchFolderSaid(launch.cwd, folderFault)
  else if (own === null) opened = "this session's own claude.exe wasn't found above the probe"
  else {
    /** The claim the script printed it took, once it took one. */
    let claim: string | undefined
    /** This launch's own claim: a fresh launch's, which the script names and takes, and a tab or a named window is told. */
    let ours = ''
    /** The run ended without a clean answer (an exit code, no answer, a timeout): it may have placed something. */
    let unclean = false
    // The places, in turn: this tab's wrapper; or this pane's slot ('auto' decides it in the script); or
    // placement.json's tab and window, then 'auto'. The next only when one is refused for want of Windows
    // Terminal or the slot runner; past `policy` (no shell of the launch order can host that place), this tab's
    // ticket, or a later plain window or 'auto', which may still go to cmd.exe (placeAfter).
    const legs = await restartLegs($, site.state, judged.probe, launch, pane, rcName !== undefined, model !== undefined)
    /** The place tried next (placeAfter): the ones before it are passed over. */
    let from = 0
    for (const [n, where] of legs.entries()) {
      if (n < from) continue
      triedTab = typeof where === 'object' && 'pane' in where
      ours = claimOf(where) ?? `launch:${crypto.randomUUID()}`
      claim = undefined
      unclean = false
      opened = undefined
      let refusedFor: string | undefined
      try {
        const now = await $.clock.now()
        const input: LaunchInput = {
          powershell: launch.powershell,
          kind: 'resume',
          id: launch.id,
          folder: launch.cwd,
          claim: ours,
          configDirs: site.configDirs,
          stateDir: site.state,
          where,
          waitForExit: { pid: own.pid, created: own.created },
          now,
          tool: 'self-restart',
          deadline: now + LAUNCH_DEADLINE_MS,
          // A named window with this tab's ticket after it (a hosted window): refused rather than a plain window.
          ...(paneAfter(legs, n) ? { noPlainFallback: true } : {}),
          // Remote Control under the session's own name from its first connect, at whichever place it goes.
          ...(rcName === undefined ? {} : { remoteControl: rcName }),
          // The model, as --model <model> right after --resume <id>, at whichever place it goes.
          ...(model === undefined ? {} : { model }),
        }
        let call: ReturnType<typeof buildLaunch>
        try {
          call = buildLaunch(input)
        } catch (err) {
          refusedFor = 'build'
          opened = `the launch can't be made: ${why(err)}`
          if (n === legs.length - 1) break
          $.ui.log(`the placed restart wasn't used: ${oneLine(opened, 300)}. The next place is tried.`)
          continue
        }
        // Right before the run: a turn that started meanwhile has taken the restart back, and said so.
        if (armed !== value) {
          withdrawn = true
          opened = 'a new turn started'
          break
        }
        const run = await $.process.run(call.argv, {
          stdin: call.stdin,
          cwd: launch.cwd,
          timeoutMs: LAUNCH_RUN_MS,
        })
        const answer = parseLaunch(run.stdout)
        claim = answer.claim
        if (run.exitCode !== 0 || !('launched' in answer)) {
          unclean = run.exitCode !== 0 || !('refused' in answer)
          refusedFor = 'refused' in answer ? answer.refused.code : undefined
          // 'auto' looks at this pane's slot for itself: why it passed over one the probe took.
          if (where === 'auto' && 'refused' in answer && answer.fallback !== undefined) passedSlot = oneLine(answer.fallback, 300)
          if (run.stderr.trim() !== '') $.ui.log(`the launcher's error output: ${oneLine(run.stderr, 2000)}`, { to: 'debug' })
          const said = 'refused' in answer ? answer.refused.why : plainOutput(`${run.stdout} ${run.stderr}`)
          const nothing = triedTab ? "the ticket for this tab wasn't written" : "the launcher didn't place the restart"
          opened = `${nothing} (${run.exitCode !== 0 ? `exit ${run.exitCode}` : 'refused'}${said === '' ? '' : `: ${said}`})`
        } else {
          const placed = answer.launched
          if (placed.transport === 'slot') slot = placed.label
          if (placed.transport === 'pane') tab = true
          if (placed.transport === 'tab') placedAt = `a new tab in window ${placed.label}`
          if (placed.transport === 'window' && placed.label !== '-') placedAt = `a new window, ${placed.label}`
          // The claim the launch took: the resumed session's copy of this plugin releases it.
          claimed = claim
          if (claim !== undefined) await keep($, launch.id, { ...kept, claim })
          // A slot runner found but not used: the launcher says why, and so does the restart.
          if (placed.transport === 'window' && answer.fallback !== undefined) fallback = oneLine(answer.fallback, 300)
        }
      } catch (err) {
        unclean = true
        opened = `the launcher didn't run: ${why(err)}`
      }
      if (opened === undefined) break
      const next = placeAfter(legs, n, refusedFor)
      if (next === undefined) break
      from = next
      $.ui.log(`the placed restart wasn't used: ${oneLine(opened, 300)}. The next place is tried.`)
    }
    // A claim taken for a launch that isn't in place is given back at once (a clean refusal gave back
    // its own already). After a run that ended without a clean answer, a ticket that may be there is
    // written over as withdrawn and this launch's claim released, and once more LAUNCH_RETRY_MS later: a
    // run killed at its timeout may still have been writing (its own deadline check takes back what it
    // placed late; this catches a write that slipped past it). This launch's own claim; and the slot's,
    // on this conversation, when 'auto' may have gone to this pane's slot (the run printed nothing).
    if (opened !== undefined && claim !== undefined && claim !== ours) await release($, launch.id, claim)
    if (opened !== undefined && !unclean && claim === ours) await release($, launch.id, ours)
    if (opened !== undefined && unclean) {
      const ticket = pane !== undefined && 'token' in pane ? paneTicketPath(site.state, pane.token) : undefined
      // 'auto' may have gone to this pane's slot: its record, and the slot's claim the script took on this
      // conversation, taken back too. By the hash on disk alone, not slotVerified: the script reads the beacon for
      // itself, later than the probe, and what isn't this launch's is left be either way.
      const autoSlot = ticket === undefined && judged.probe.slot !== null && judged.probe.slot.sha256 === SLOT_SCRIPT_SHA256 ? judged.probe.slot.id : undefined
      const autoRecord = autoSlot === undefined ? undefined : idPathOrNone(site.state, 'slotRecord', autoSlot)
      const given = ours
      const takeBack = async (first: boolean): Promise<void> => {
        // Each only while it is still this launch's: a ticket naming its claim, a record resuming this
        // conversation. A run that wrote nothing leaves nothing to withdraw. The slot's claim and record
        // aren't one launch's, so only the first time: a newer launch of the same conversation through
        // this slot, within the seconds of the retry, keeps its own.
        await withdrawIfOurs($, ticket, raw => raw.by === given)
        if (first) await withdrawIfOurs($, autoRecord, raw => raw.resume === launch.id)
        await release($, launch.id, given)
        if (first && autoSlot !== undefined) await release($, launch.id, `slot:${autoSlot}`)
      }
      await takeBack(true)
      $.clock.after(LAUNCH_RETRY_MS, () => void takeBack(false))
    }
  }
  if (opened === undefined) await noteRestart($, launch.id)
  if (opened !== undefined) {
    if (armed === value) armed = undefined
    await keep($, launch.id, null)
    // Taken back by a new turn, whose own line said so.
    if (withdrawn) return
    const nothing = triedTab ? 'nothing was left for this tab' : 'no window opened'
    const slotToo = passedSlot === undefined ? '' : `; and this pane's slot wasn't used: ${passedSlot}`
    if (passedSlot !== undefined) $.ui.log(`this pane's slot runner isn't used: ${passedSlot}. The restart was refused elsewhere too: ${oneLine(opened, 300)}`)
    await refuse($, value, `Restart didn't run: ${opened}${slotToo}`, notRestarted(`${nothing}: ${opened}${slotToo}`))
    return
  }
  /** Where the session resumes when it isn't a new window: this pane's slot, or this tab's claude wrapper. */
  const spot =
    slot !== undefined
      ? { Name: "This pane's slot", left: "left this pane's slot a record", it: 'the slot resumes it in this pane', session: 'the slot resumes the session in this pane', kept: 'the record' }
      : tab
        ? { Name: 'This tab', left: "left this tab's claude wrapper a ticket", it: 'the wrapper resumes it in this tab', session: 'the wrapper resumes the session in this tab', kept: 'the ticket' }
        : undefined
  // Right before the exit: a turn that started meanwhile, or a subagent, leaves the window waiting.
  const late = armed !== value ? 'a new turn started' : blocked(await busyAgents($))
  if (late !== undefined || armed !== value) {
    // A new turn took it back: that turn's not-done line went already (cancelled), so what was left is a note.
    const byTurn = armed !== value
    const stopped = late ?? 'a new turn started'
    armed = undefined
    // The ticket, the slot's record or the waiting window still resumes the session if it exits in
    // time, and holds the claim meanwhile: the record stays, with the claim, so that whichever process
    // resumes it releases it. Not the first prompt: the session went on, and it may be out of date. Marked `stood`: the
    // session already had its not-done line and went on, so a process that resumes it later reads the confirmation as a
    // note, never a turn of its own (welcome).
    await keep($, launch.id, claimed === undefined ? null : { at: kept.at, reason: kept.reason, claim: claimed, stood: true, ...(kept.paused === undefined ? {} : { paused: kept.paused }) })
    if (spot !== undefined) {
      await refuse(
        $,
        value,
        `Restart stopped before the exit: ${stopped}. ${spot.Name} resumes the session if it exits (/exit) within ${SLOT_SECONDS / 60} minutes.`,
        byTurn
          ? `The restart ${spot.left}, but this session didn't exit: ${stopped}. The session goes on. If it exits within ${SLOT_SECONDS / 60} minutes, ${spot.it}; after that ${spot.kept} is ignored.`
          : `${notRestarted(stopped)} The restart ${spot.left}: if this session exits within ${SLOT_SECONDS / 60} minutes, ${spot.it}; after that ${spot.kept} is ignored.`,
        byTurn,
      )
      return
    }
    await refuse(
      $,
      value,
      `Restart stopped before the exit: ${stopped}. Its window keeps waiting for this session to exit, and resumes it there when it does: exit (/exit) to resume there, or close the window to give up.`,
      byTurn
        ? `The restart's window opened, but this session didn't exit: ${stopped}. The session goes on. The window keeps waiting for this process to exit, and resumes the session there when it does; the person can close it to give up.`
        : `${notRestarted(stopped)} The restart's window opened, and keeps waiting for this process to exit, then resumes the session there; the person can close it to give up.`,
      byTurn,
    )
    return
  }
  armed = undefined
  const siteState = 'refusal' in site ? undefined : site.state
  /** What the launch placed, taken back: this tab's ticket or the slot's record while still this launch's, then the claim, whose release turns away a waiting tab or window, then the record. */
  const takePlacedBack = async (): Promise<void> => {
    if (tab && siteState !== undefined) {
      const token = await env($, () => $.env.get('CLAUDE_PANE_TOKEN'))
      await withdrawIfOurs($, token === undefined ? undefined : paneTicketPath(siteState, token), raw => raw.by === claimed)
    }
    if (slot !== undefined && siteState !== undefined) await withdrawIfOurs($, idPathOrNone(siteState, 'slotRecord', slot), raw => raw.resume === launch.id)
    if (claimed !== undefined) await release($, launch.id, claimed)
    await keep($, launch.id, null)
  }
  // Its owed line taken, or this run ended at a plugin reload, which said so: what it placed is taken back, saying nothing more.
  if (!(await speaksFor($, value))) {
    await takePlacedBack()
    await mark($, null)
    return
  }
  // A tab with a token, or a slot runner, that couldn't be used is said only when the restart went elsewhere.
  const passedTab = spot === undefined ? tabFallback : undefined
  if (spot === undefined && passedSlot !== undefined) {
    if (fallback !== undefined && fallback !== passedSlot) $.ui.log(`the launcher's own words on the place: ${fallback}.`)
    fallback = passedSlot
  }
  const elsewhere = placedAt ?? 'a new window'
  await tellModel($, record(value, elsewhere, fallback, passedTab))
  $.ui.log(`Restarting at the session's own request: ${value.reason}`)
  if (fallback !== undefined) $.ui.log(`this pane's slot runner isn't used: ${fallback}. A${elsewhere.slice(1)} resumes the session.`)
  if (passedTab !== undefined) $.ui.log(`this tab's claude wrapper isn't used: ${passedTab}. A new window resumes the session.`)
  const where = slot !== undefined ? "this pane's slot" : tab ? 'this tab' : elsewhere
  $.ui.toast(`Restarting: ${where} resumes this session once it has exited${fallback === undefined ? '' : `, not this pane's slot (${fallback})`}. ${value.reason}`)
  // Done as the exit runs: the coordinator delivers again, to the resumed session.
  await mark($, null)
  await goRun($, go, {
    command: 'exit',
    conversation: launch.id,
    holds: async () => current ?? (await $.session.id()),
    agents: async () => {
      try {
        return await $.agent.list()
      } catch (err) {
        return why(err)
      }
    },
    probe: () => runProbe($, launch),
    runs: `self-restart: /exit runs now; ${where} resumes this session once it has exited.`,
    // Stood down at dequeue (only through the trampoline): what was placed is taken back, and the
    // released claim turns away a waiting tab or window.
    withdraw: async said => {
      await takePlacedBack()
      await refuse($, value, `Restart stood down: ${said}.`, `${notRestarted(`it stood down when its exit came up: ${said}`)} What it had placed was taken back.`)
    },
    failed: async err => {
      if (spot !== undefined) {
        $.ui.toast(`Exit didn't run: ${why(err)}. ${spot.Name} resumes the session if it exits (/exit) within ${SLOT_SECONDS / 60} minutes.`)
        await sendLine($, `${notRestarted(`the exit didn't run: ${why(err)}`)} The restart ${spot.left}: if this process exits within ${SLOT_SECONDS / 60} minutes, ${spot.session}; after that this session goes on as it is.`)
        return
      }
      $.ui.toast(`Exit didn't run: ${why(err)}. The new window keeps waiting for this session to exit (/exit), and resumes it there when it does; close the window to give up.`)
      await sendLine(
        $,
        `${notRestarted(`the exit didn't run: ${why(err)}`)} The restart's new window keeps waiting for this process to exit, and then resumes the session there; the person can exit (/exit) for that, or close the window to give up. Until then this session goes on.`,
      )
    },
    after: async () => {
      // An exit that took ends this module with the session, and this never fires.
      $.clock.after(CHECK_MS, () => {
        const open = 'the exit ran, but the session is still open (a dialog may have been answered no)'
        if (tab) {
          $.ui.toast(`The exit ran, but the session is still open. This tab resumes it if it exits within ${SLOT_SECONDS / 60} minutes.`)
          void sendLine($, `${notRestarted(open)} If it exits within ${SLOT_SECONDS / 60} minutes, the wrapper resumes it in this tab; after that the ticket is ignored.`)
          return
        }
        $.ui.toast('The exit ran, but the session is still open. The new window keeps waiting for it to exit, and resumes it there when it does.')
        void sendLine($, `${notRestarted(open)} The new window waits for it to exit, then resumes it there.`)
      })
    },
  })
}

/**
 * The places a restart tries, in turn: this tab's claude wrapper, when it runs this claude.exe; else this
 * pane's slot, verified on the probe that judged (slotVerified: the shipped hash on disk alone isn't enough, as the
 * process there may run an older copy; 'auto' decides it in the script); else placement.json's
 * `restart.prefer` (a tab in this tab's own window, by its stamp, or the placement's window), then 'auto',
 * today's window, which says why the slot wasn't used. A hand-started tab has no stamp, and falls through. In a window a launch opened (its
 * wrapper hosted), placement.json's places come first when it names any, then that window again
 * (pickLaunchTransport): a session there only because its tab was refused goes back to it.
 */
async function restartLegs($: EngineInterface, state: string, probe: Probe, launch: { readonly id: string; readonly cwd: string }, pane: { readonly token: string; readonly pane: Pane } | { readonly fallback: string } | undefined, remoteControl: boolean, model: boolean): Promise<readonly LaunchWhere[]> {
  if (pane !== undefined && 'token' in pane) {
    const here: LaunchWhere = { pane: { token: pane.token } }
    if (pane.pane.hosted !== true) return [here]
    const placement = await placementOf($, state)
    if (placement === null) return [here]
    const stamp = await stampOf($)
    const placed = pickLaunchTransport(probe, placement, { replacing: true, using: 'restart', configCount: 1, needsLeft: false, remoteControl, model, stamp, title: stamp.tab ?? resumeTitle(launch.id), folder: launch.cwd, pane: { token: pane.token, pane: pane.pane } })
    return 'wait' in placed ? [here] : [placed.where, ...(placed.then ?? [])]
  }
  if (slotVerified(probe.slot)) return ['auto']
  const placement = await placementOf($, state)
  if (placement === null) return ['auto']
  const stamp = await stampOf($)
  const placed = pickLaunchTransport(probe, placement, { replacing: true, using: 'restart', configCount: 1, needsLeft: false, stamp, title: stamp.tab ?? resumeTitle(launch.id), folder: launch.cwd })
  if ('wait' in placed) return ['auto']
  return [...[placed.where, ...(placed.then ?? [])].filter(where => where === 'auto' || !('window' in where) || where.window !== true), 'auto']
}

/** Removes the claim lock the restart's launcher took, once the resumed session holds the conversation. */
async function release($: EngineInterface, id: string, claim: string): Promise<void> {
  try {
    const root = await $.env.get('SystemRoot')
    const local = await $.env.get('LOCALAPPDATA')
    if (root === undefined || !SYSTEM_ROOT.test(root) || !isSafeFolder(local)) return
    const call = powershellCall(powershellPath(root), releaseScript({ stateDir: stateFolder(local), id, by: claim }))
    const run = await $.process.run(call.argv, { stdin: call.stdin, timeoutMs: RELEASE_MS })
    const said = run.exitCode === 0 ? RELEASED.exec(run.stdout)?.[1] : undefined
    if (said !== 'released' && said !== 'absent' && said !== 'not-ours') {
      const what = said === 'busy' ? 'another process had it open throughout' : `exit ${run.exitCode}`
      $.ui.log(`the claim lock on ${id} wasn't released (${what}); it is left in place, and goes stale 15 minutes after the old process exited.`)
    }
  } catch (err) {
    $.ui.log(`the claim lock on ${id} wasn't released (${why(err)}); it goes stale 15 minutes after the old process exited.`)
  }
}

/** The model this restarted session runs on, as /model shows it, or undefined when it can't be read. Never throws. */
async function modelNow($: EngineInterface): Promise<string | undefined> {
  try {
    const model = await $.session.model()
    const said = typeof model === 'string' ? oneLine(model, 100) : ''
    return said === '' ? undefined : said
  } catch {
    return undefined
  }
}

/**
 * The restart's first prompt, sent: the confirmation word for word, then, when the restart named or kept a model
 * (`named`) and this session's model reads, `Model now: <model>` on a line of its own, then `paused` (notSafe) on its
 * own, then the resume text.
 */
async function sendFirst($: EngineInterface, resume: string | undefined, named: boolean, paused: string | undefined): Promise<void> {
  const model = named ? await modelNow($) : undefined
  if (model === undefined && paused === undefined) {
    await sendLine($, followedBy(CONFIRMED, 'Resume', resume))
    return
  }
  const head = [CONFIRMED, ...(model === undefined ? [] : [`Model now: ${model}`]), ...(paused === undefined ? [] : [paused])].join('\n')
  await sendLine($, resume === undefined ? head : `${head}\nResume: ${resume}`)
}

/** In the process that resumed a session: the restart's first prompt, if one waits for this session. */
async function welcome($: EngineInterface, id: unknown): Promise<void> {
  if (typeof id !== 'string' || !SESSION_ID.test(id)) return
  // One take-up at a time, the classic SessionStart's or its partner's (#53): the one that comes second finds the
  // record gone from the store.
  if (welcoming.has(id)) return
  welcoming.add(id)
  try {
    const stored = await $.store.get(RESTARTS)
    if (!isRecord(stored) || !(id in stored)) return
    // #126: a `claude --cloud` start takes no restart up: its record stays for the process that resumes the conversation.
    if (await isCloudStart($)) return
    const now = await $.clock.now()
    const all = await restarts($, now)
    const found = all[id]
    await keep($, id, null)
    if (found === undefined) {
      $.ui.toast("A restart's first prompt was dropped: the session came back more than 15 minutes after it.")
      // Resumed by hand, long after: the confirmation goes as a note, read with the person's message, never a turn of its own.
      await tellModel($, `${CONFIRMED} The restart's first prompt was dropped: the session came back more than 15 minutes after it.`)
      return
    }
    $.ui.toast(`Restarted: ${found.reason}`)
    // The claim lock the launcher took on this conversation: this process holds it now.
    const claim = found.claim
    if (claim !== undefined) $.clock.after(SETTLE_MS, () => void release($, id, claim))
    // A restart that stood down before its exit, which the person's own /exit then completed: the session had its
    // not-done line and went on, so nothing waits for this. The confirmation goes as a note, read with the next
    // message, never a turn of its own.
    if (found.stood === true) {
      await tellModel($, `${CONFIRMED} The restart had stood down before its exit; the session exited later, and resumed here.${found.paused === undefined ? '' : ` ${found.paused}`}`)
      return
    }
    // The confirmation, always, the resume after it. Later, not awaited: a prompt submitted from the start's hook would
    // wait on that hook.
    $.clock.after(SETTLE_MS, () => void sendFirst($, found.resume, found.model !== undefined, found.paused))
  } finally {
    welcoming.delete(id)
  }
}

/** #52, #53: whether a restart waits for conversation `id` in the store: the start partner takes such an id up sooner. */
async function restartWaits($: EngineInterface, id: string): Promise<boolean> {
  const stored = await $.store.get(RESTARTS)
  return isRecord(stored) && id in stored
}

/**
 * The transcript of conversation `id`, which the start folder is checked against, as `$.session.info()` names it,
 * where no classic SessionStart did (#53). Never throws.
 */
async function noteTranscript($: EngineInterface, id: string): Promise<void> {
  try {
    if (transcript?.id === id) return
    const { transcriptPath } = await $.session.info()
    if (typeof transcriptPath === 'string' && transcriptPath !== '') transcript = { id, path: transcriptPath }
  } catch {
    // The check finds the transcript by the conversation's id instead (findTranscript).
  }
}

/**
 * #52, #53: the classic SessionStart's work at this process's start, where no classic hook reached the plugin within
 * START_GRACE_MS of session.start (classic.ts, startPartner): the conversation's transcript, and the restart that
 * resumed it, taken up as the classic SessionStart with `source: "resume"` takes it (welcome): its toast, its claim
 * released and its first prompt sent. A conversation no restart left a record for finds nothing.
 */
async function guardedStart($: EngineInterface, id: string): Promise<void> {
  await noteTranscript($, id)
  await welcome($, id)
}

/**
 * #53: the classic SessionStart's work at an in-process /clear or /resume, where none reached the plugin: the move a
 * session end began, taken up at the first read of `$.session.id()` as another conversation (classic.ts, moveLook).
 * The start folder goes back into `$.state`, the new conversation's transcript is noted, and a /resume takes up a
 * restart waiting for the conversation it resumed, as that SessionStart would.
 */
async function moved($: EngineInterface, move: Move): Promise<void> {
  sawMove = true
  try {
    await restoreFolder($)
  } catch {
    // The next read that finds it empty puts it back.
  }
  await noteTranscript($, move.to)
  if (move.reason === 'resume') await welcome($, move.to)
}

/** #53: the shared partner code's two keys (classic.ts), in this plugin's own $.state, read and written here by name. */
const classicRef = { plugin: 'self-restart', key: 'classic' } as const
const startedRef = { plugin: 'self-restart', key: 'started' } as const

/** #53: this plugin's $.state, as the shared partner code reads and writes it (classic.ts, ClassicIo). */
function classicIo($: EngineInterface): ClassicIo {
  return {
    get: async key => (key === 'classic' ? (await $.state.get(classicRef)).value : (await $.state.get(startedRef)).value),
    set: (key, value) => (key === 'classic' ? $.state.set(classicRef, value === true) : $.state.set(startedRef, typeof value === 'string' ? value : null)),
  }
}

/** #53: a move a session end began, looked for now (classic.ts, moveLook), and taken up here when found (moved). */
function lookForMove($: EngineInterface): Promise<void> {
  return moveLook($, classicIo($), move => moved($, move))
}

export const register: Register = (on, options) => {
  configureUpdateCheck('self-restart', options)
  // #53: the classic SessionStart's partners, which act only where no classic hook reaches this process (classic.ts).
  configureClassic()
  // #126: whether this process is a `claude --cloud` start, asked again by this load (cloud-start.ts).
  configureCloudStart()

  // First, so it is outermost on this plugin's tools: it sees each answer, and adds the update
  // notice when one is due. It never waits on the check; see update-check.ts.
  on('tool.call', { tool: /^mcp__self-restart__/ }, async ($, e, next) => withUpdateNotice($, e, await next(e))).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    isTerminal = e.isInteractive && e.surface === 'terminal'
    // The first start's folder only: a reload starts the plugin again from wherever the session is now,
    // so it takes the one `$.state` kept. Kept in the module too: a /clear or a /resume empties `$.state`.
    const { value: first } = await $.state.get(folder)
    const kept = typeof first === 'string' && first !== '' ? first : undefined
    if (startFolder === undefined) {
      startFolder = kept ?? e.cwd
      startFolderFrom = kept !== undefined ? 'state' : sawStartup ? 'startup' : 'reset'
      // Read here, before anything else can count as input: a resumed or restarted process has no SessionStart of
      // a startup, and its first start is what says `e.cwd` is where it started.
      startConfirmed = kept !== undefined ? (await $.state.get(confirmedRef)).value === true : sawStartup || (await firstStart($))
    }
    if (kept === undefined) {
      await $.state.set(folder, startFolder)
      if (startConfirmed) await $.state.set(confirmedRef, true)
    }
    // The trampoline's command: registered whichever way GO_VIA says, so its hook answers a person's
    // typing or a stale entry, and validate sees it as a hook that answers its own command.
    try {
      await $.command.register({ name: 'self-restart-go', description: "self-restart's own step when it runs a restart. Typing it does nothing." })
    } catch (err) {
      $.ui.log(`self-restart's step command wasn't registered (${why(err)}); a restart through the trampoline then says so and doesn't run.`)
    }
    await $.tool.register({
      name: 'restart_after_turn',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          reason: { type: 'string', description: 'Why the session restarts: what changed, or what a restart fixes. Recorded in the transcript.' },
          resume: {
            type: 'string',
            description:
              'The message that starts your first turn in the restarted session: what to check or do next. Leave it out only when the next step waits on someone else.',
          },
          model: {
            type: 'string',
            description:
              'The model the restarted session runs on: an alias (opus, sonnet, haiku, opusplan) or an id (claude-opus-5-6), lowercase letters, digits, dots and hyphens, the first a letter, at most 63 characters, optionally followed by [1m]; "default" drops the session\'s model for the settings\' default. Leave it out to keep the current model. Switch only when the person asks, or a brief names the model: the new model reads the whole context once on its first turn, at its own price.',
          },
        },
        required: ['reason'],
        additionalProperties: false,
      },
      isDeferred: false,
    })
    loadUpdateCheck($)
    // A restart the module before this one armed, which a plugin reload ended: its not-done line goes now.
    await sayOwedAtStart($)
    // #52, #53: where the classic SessionStart doesn't reach this plugin, its partner takes this process's start up (a
    // restart's first prompt among it): only on the process's first start, never a reload or an enable partway through
    // a session. Awaited for its bounded reads (whether this is the first start), which must come before turn one; its
    // timers then wait START_GRACE_MS for a classic hook, and for the id to settle (sooner for an id a restart waits for).
    await startPartner($, classicIo($), id => guardedStart($, id), id => restartWaits($, id))
    return started
  })

  // #53: a /clear or a /resume, where no classic SessionStart will name the conversation it moves to: looked for from
  // here (moveLook), and taken up as that SessionStart would take it (moved). Before the engine's end step: a memory
  // read, a clock read and the look's timer, inside the session end's one short bound.
  on('session.end', async ($, e, next) => {
    await moveBegins($, classicIo($), e, move => moved($, move))
    return next(e)
  }).catch(($, e, next) => next(e))

  // The trampoline's handler. It never reads `next`: it answers its own command, and is no gate.
  on('command.run', { command: 'self-restart-go' }, ($, e) => goAnswer($, go, e.args)).catch(() => ({ text: "self-restart: the restart's step failed, so it did not run." }))

  // The process that resumed a session this plugin restarted: send that restart's first prompt. #53: first, before
  // anything is awaited, it says classic hooks reach this process, and the partners stand down (classic.ts).
  on('classic.SessionStart', async ($, e, next) => {
    void classicSeen($, classicIo($), e)
    const done = await next(e)
    // The conversation this process holds from here, by the event's own id: a startup's, a resume's or a clear's.
    if (e.agent_id === undefined && movesConversation(e.source) && typeof e.session_id === 'string' && SESSION_ID.test(e.session_id)) {
      current = e.session_id
      currentAt = await $.clock.now()
    }
    // Its transcript, which the start folder is checked against; a fork's names another conversation.
    if (e.agent_id === undefined && (movesConversation(e.source) || e.source === 'compact') && typeof e.session_id === 'string' && SESSION_ID.test(e.session_id) && typeof e.transcript_path === 'string' && e.transcript_path !== '') {
      transcript = { id: e.session_id, path: e.transcript_path }
    }
    // A /clear or a /resume empties `$.state`, now or a moment after: the start folder goes back in.
    // This process's own startup: a start folder set from its session.start is where it started.
    if (e.agent_id === undefined && e.source === 'startup') {
      sawStartup = true
      if (startFolderFrom === 'reset') {
        startFolderFrom = 'startup'
        startConfirmed = true
        try {
          await $.state.set(confirmedRef, true)
        } catch {
          // A reload then reads it as unconfirmed, which only holds more.
        }
      }
    }
    if (e.agent_id === undefined && (e.source === 'clear' || e.source === 'resume')) {
      sawMove = true
      try {
        await restoreFolder($)
      } catch {
        // The next read that finds it empty puts it back.
      }
    }
    if (e.agent_id !== undefined || e.source !== 'resume') return done
    try {
      await welcome($, e.session_id)
    } catch {
      // The person sees the resumed session waiting; nothing else to do.
    }
    return done
  })

  on('tool.call', { tool: 'mcp__self-restart__restart_after_turn' }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: SUBAGENT }
    const input = e as { reason?: unknown; resume?: unknown; model?: unknown }
    const reason = text(input.reason)
    if (reason === undefined) return { deny: 'Say why the session restarts (`reason`); it is recorded in the transcript.' }
    // The model's shape, before anything is queued: anything else is refused, saying the shape.
    const asked = modelAsked(input.model)
    if ('refusal' in asked) return { deny: `Not queued: ${asked.refusal}.` }
    if (!isTerminal) {
      return { deny: 'A restart opens a terminal window for a session run in a terminal with a person at its prompt; this one is not (a -p run, an SDK host, or an app).' }
    }
    // What the launch needs (Windows, an id claude --resume takes, the folder that holds its transcript):
    // where it can't be planned, nothing is queued, and the call says why.
    const launch = await plan($)
    if ('refusal' in launch) return { deny: `Not queued: ${launch.refusal}.` }
    // No restart loop: a session that restarted less than 2 minutes ago is refused another.
    const lately = await lastRestart($, launch.id)
    if (lately !== undefined) return { deny: `Not queued: ${await loop($, lately)}. If a restart is still the fix, tell the person, who can restart by hand.` }
    // The pre-check at the call: nothing is queued while anything stands.
    const stop = await blockers($, launch)
    if (stop !== undefined) {
      return { deny: `Not queued: ${stop}. Each would make the restart's exit stop at its confirmation, or end with this process: stop them, then call again.` }
    }
    const resume = text(input.resume)
    await $.state.set(queued, entry(reason, resume, asked.model))
    await mark($, 'restart')
    $.ui.status('restart queued for when this turn ends')
    // #130: the account prompt the launch skips for the restarted session, when this session's account and the login differ.
    const queuedSaid = noticeWaits(await $.clock.now())
      ? `${queuedLine('restart after this turn', CONFIRMED)} A not-restarted line of this plugin's own is still waiting to start its turn, so the restart is queued and runs at the end of the next turn.`
      : queuedLine('restart after this turn', CONFIRMED)
    return { result: (await accountAtResume($)) === 'prompt' ? `${queuedSaid} Note: ${ACCOUNT_PROMPT_SAID}.` : queuedSaid }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'self-restart: queuing the restart failed; nothing is queued.' }))

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) return done
    go.turnEnded()
    const now = await $.clock.now()
    // The plugin's own not-done line runs once the session is idle, so it waits behind the turn that cancelled: the
    // hold's clock starts at this first end after the send, never at the send.
    if (ownNotice !== undefined && ownNotice.over === undefined) {
      const notice = { ...ownNotice, over: now }
      ownNotice = notice
      $.clock.after(NOTICE_MS, () => void noticeLapsed($, notice))
    }
    const { value } = await $.state.get(queued)
    if (!value) return done
    const finished = !e.isAborted && e.reason === 'answer'
    // The line waits to start its turn: the restart stays queued and arms at the end of that turn, so the line's turn
    // never takes it back. One that never starts a turn is waited for NOTICE_MS, and a timer arms the restart then.
    if (finished && noticeWaits(now)) return done
    if (finished) ownNotice = undefined
    await $.state.set(queued, null)
    if (!finished) {
      $.ui.status(undefined)
      $.ui.toast("Restart cancelled: the turn didn't finish.")
      await mark($, null)
      // A note, never a message: the interrupt is the person's stop, and a message would start the model again over it.
      await tellModel($, notRestarted("the turn didn't finish"))
      return done
    }
    await armQueued($, value)
    return done
  })

  // A message that starts a turn before the restart's exit has started takes the restart back.
  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    // The turn of the plugin's own not-done line (cancelled) is no new turn: it takes nothing back and counts for nothing.
    const own = e.agentId === undefined && ownNotice !== undefined && typeof e.text === 'string' && isOwnNotice(e.text, ownNotice.text)
    if (own) {
      ownNotice = undefined
      go.running = true
    } else if (e.agentId === undefined) go.turnStarted()
    // #52, #53: a start whose id never settled (classic.ts): its restart is taken up now, its first prompt after this turn.
    if (e.agentId === undefined) void takeOwedStart($, classicIo($))
    if (own || e.agentId !== undefined) return started
    // A restart armed, or held for the notice (queued, nothing armed): a turn that is not the notice's takes it back.
    let value = armed
    if (value === undefined && ownNotice !== undefined) {
      try {
        const { value: held } = await $.state.get(queued)
        if (held) {
          // Counted and the notice cleared before the write: a notice's timer that reads meanwhile stands down.
          takeBacks += 1
          ownNotice = undefined
          await $.state.set(queued, null)
          value = held
        }
      } catch {
        // The store can't be read or written: the notice is dropped, so its timer stands down, the restart's marker is
        // cleared, and the person is told. What is still queued in the store is cleared where it can be.
        takeBacks += 1
        ownNotice = undefined
        $.ui.status(undefined)
        $.ui.toast('Restart cancelled: a new turn started before this session exited.')
        void mark($, null)
        try {
          await $.state.set(queued, null)
        } catch {
          // Nothing more can be cleared here; the notice is gone, so nothing arms it.
        }
        return started
      }
    }
    if (value === undefined) return started
    armed = undefined
    $.ui.status(undefined)
    $.ui.toast('Restart cancelled: a new turn started before this session exited.')
    void mark($, null)
    void cancelled($, value)
    return started
  })
}
