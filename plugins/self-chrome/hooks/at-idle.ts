// What a self tool that queues work for the session's idle moment says of it, and the message it sends once that work
// has run (#67). Claude Code runs a plugin's queued step only once the turn has ended and the session is idle, so a
// turn that goes on working after the call holds the step back, and with it whatever waits on it (a reconnect, a
// reload, the resume after it). So each such tool's description ends with one instruction: go idle and end every turn
// until its confirmation comes. And every path of the step ends with a message the session can match exactly: the
// confirmation once the step has run, or the not-done line when it can't run. Each starts with the plugin's name and
// has "You may continue." at the end of its fixed part; the session's own text (a resume) may follow in the same
// message. A wake-up is its own class: it runs on a timer that later turns don't hold back, so self-wake's words
// (wakeWords) say to end this turn only, and its wake-up message, `Wake-up: <note>`, is what comes. The words live
// here, once, and scripts/at-idle.test.mjs holds every tool's description to them, a new tool's too.
//
// Canonical copy: shared/hooks/at-idle.ts. Each plugin named below carries an identical copy at
// plugins/<name>/hooks/at-idle.ts, written by `node scripts/sync-shared.mjs`; edit the canonical copy only.
// Copies: self-chrome, self-clear, self-color, self-compact, self-exit, self-mcp, self-reload, self-remote-control, self-restart, self-switch, self-wake

/** The end of every confirmation's and not-done line's fixed part: the session's word that its wait is over. */
export const MAY_CONTINUE = 'You may continue.'

/** The instruction's opening words, before the confirmation it names. */
export const GO_IDLE = 'Go idle and end every turn until you see'

/** A reason as it goes in parentheses: trimmed, with no closing period; a blank one says so. */
const bare = (why: string): string => why.trim().replace(/[\s.]+$/, '') || 'no reason given'

/**
 * A tool's confirmation, sent once its step has run: `<plugin>: <done>. You may continue.`, such as
 * `self-compact: compacted. You may continue.`. Fixed for the tool, so a session can match it exactly; text the
 * session gave (a resume) follows it in the same message (followedBy).
 */
export const confirmation = (plugin: string, done: string): string => `${plugin}: ${done}. ${MAY_CONTINUE}`

/**
 * The tool's not-done line, sent when its step can't run (refused, failed, cancelled because a turn got in first,
 * timed out), so no session waits forever: `<plugin>: <not done> (<why>). You may continue.`, where `notDone` is the
 * confirmation's words said in the negative (`not compacted`).
 */
export const notDoneLine = (plugin: string, notDone: string, why: string): string => `${plugin}: ${notDone} (${bare(why)}). ${MAY_CONTINUE}`

/** The one instruction a queuing tool's description ends with, naming the confirmation it waits for. */
export const idleWords = (confirmed: string): string => `${GO_IDLE} «${confirmed}» confirming it.`

/** What a call that only queues answers: what is queued, and the exact confirmation to wait for. */
export const queuedLine = (what: string, confirmed: string): string => `Queued: ${what}. Go idle until «${confirmed}».`

/** A confirmation or not-done line, then the session's own text under its label (`Resume: <text>`), as one message. */
export const followedBy = (line: string, label: string, text: string | undefined): string => (text === undefined ? line : `${line} ${label}: ${text}`)

/**
 * The reason in a not-done line when a plugin reload came between a step's arming and its run: the reload replaced the
 * module that held the step and its timer, so the new module says the step didn't run rather than leave the wait open.
 */
export const RELOADED_FIRST = 'the plugins reloaded before it ran'

/**
 * The words a wake-up's description ends with (self-wake), in place of idleWords: its action arms at the turn's end and
 * then runs on a timer, so later turns don't delay it, and a wait may be a day long. So the session ends this turn only,
 * and handles whatever arrives meanwhile; it is never told to end every turn while a wake-up waits.
 */
export const wakeWords = (arrives: string): string =>
  `End this turn now: the wait starts when it ends. The wake-up arrives as «${arrives}»; handle anything that arrives meanwhile, and call cancel_wake if the answer comes first.`

/** What a wake-up's call answers: what is armed, and the message that will come. */
export const wakeQueuedLine = (what: string, arrives: string): string => `Queued: ${what}. End this turn now; it arrives as «${arrives}».`

/** Why: the one rule behind every such tool. */
export const WHY_IDLE = 'What it queues runs only once your turn has ended and the session is idle, so anything done meanwhile pushes it back.'

/**
 * For a tool nothing waits on, which sends no confirmation (self-color): going idle after it would only halt the
 * session, with nothing to bring it back. It says WHY_IDLE, then this, in place of idleWords.
 */
export const NO_WAIT = 'Nothing waits on it, though, and nothing resumes the session after it: you need not end your turn for it; it runs at the next idle moment.'
