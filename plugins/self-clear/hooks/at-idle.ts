// What a self tool that queues work for the session's idle moment says of it, and the message it sends once that work
// has run (#67). Claude Code runs a plugin's queued step only once the turn has ended and the session is idle, so a
// turn that goes on working after the call holds the step back, and with it whatever waits on it (a reconnect, a
// reload, the resume after it). So each such tool's description ends with one instruction: go idle and end every turn
// until its confirmation comes. And every path of the step ends with a message the session can match exactly: the
// confirmation once the step has run, or the not-done line when it can't run, both ending "You may continue.". The
// words live here, once, and scripts/at-idle.test.mjs holds every tool's description to them, a new tool's too.
//
// Canonical copy: shared/hooks/at-idle.ts. Each plugin named below carries an identical copy at
// plugins/<name>/hooks/at-idle.ts, written by `node scripts/sync-shared.mjs`; edit the canonical copy only.
// Copies: self-chrome, self-clear, self-color, self-compact, self-exit, self-mcp, self-reload, self-remote-control, self-restart, self-switch, self-wake

/** What every confirmation and not-done line ends with: the session's word that its wait is over. */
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

/** Why: the one rule behind every such tool. */
export const WHY_IDLE = 'What it queues runs only once your turn has ended and the session is idle, so anything done meanwhile pushes it back.'

/**
 * For a tool nothing waits on, which sends no confirmation (self-color): going idle after it would only halt the
 * session, with nothing to bring it back. It says WHY_IDLE, then this, in place of idleWords.
 */
export const NO_WAIT = 'Nothing waits on it, though, and nothing resumes the session after it: you need not end your turn for it; it runs at the next idle moment.'
