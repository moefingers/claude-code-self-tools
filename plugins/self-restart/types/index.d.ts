/**
 * A restart the session asked for, waiting for its turn to end: why, and the text that follows the confirmation in
 * the restarted session's first message (absent: the confirmation alone, which is sent either way); `model`, when
 * the call named one: a model alias or id of MODEL_NAME's shape, or "default", which drops the model the session
 * was started with (absent: the restarted session keeps the model this process was started with).
 */
export type Queued = { reason: string; resume?: string; model?: string }

/**
 * A restart under way, kept in the plugin's own store (`$.store`, key `restarts`) by session id, so
 * that the copy of the plugin in the process that resumes the session finds it: when it was written
 * (`$.clock.now()` milliseconds), why, the first prompt, and the claim lock's claimant (`slot:...` or
 * `launch:...`), which that copy releases. `stood`: the restart stood down before its exit (the session
 * had its not-done line and went on), so the process that resumes it says the confirmation as a note, not a turn.
 * `model`: the model the restart named or kept (`--model`), which the restarted session's first message names again as
 * the model it runs on (absent: none was named or kept, and the message names none).
 * `paused`: the line naming what the restart left paused in a worktree that isn't the session's (a merge, a rebase
 * and the like), which the first message, or the note of a restart that stood down, says (absent: nothing was left).
 */
export type Restart = { at: number; reason: string; resume?: string; claim?: string; stood?: true; model?: string; paused?: string }

/**
 * The folder the session started in, as the first session.start of this process gave it: where
 * `claude --resume <id>` finds the session. Kept in session state, so a reload of the plugin, which
 * starts it again from wherever the session has moved to (a worktree, /cd), doesn't replace it.
 */
export type Folder = string | null

/** How many times in a row a new turn has cancelled a queued restart before its run began; a run that begins clears it. */
export type Cancels = { key: string; count: number }

/**
 * The not-done line a restart armed in memory owes while its run is under way (`$.state`, key `owedLine`): written as the
 * turn's end arms it, taken (compare-and-set) by the run right before its row is written or by its own not-done line,
 * or by the start of the module a plugin reload puts in its place, which sends it: the reload ended that run.
 */
export type OwedLine = { line: string; at: number }

/**
 * The plugin's session state. #53, shared/hooks/classic.ts: `classic`, true once a classic hook reached this process
 * (Claude Code's built-in guard isn't loaded here); `started`, the conversation whose start this process took up,
 * so a reload doesn't take it again. `owedLine`: the not-done line of a restart armed in memory, while its run is under
 * way (OwedLine). `startConfirmed`: true where the folder under `folder` is known to be where this process started;
 * absent, it isn't.
 *
 * And the one value of another plugin's this plugin reads, never writes: self-remote-control's `title`, the
 * session's custom title as the last SessionStart or UserPromptSubmit carried it (null: none), which a restart
 * turns Remote Control on under. Its owner's contract (plugins/self-remote-control/types) declares the same shape.
 */
declare module 'claude-code' {
  interface PluginState {
    'self-restart': { queued: Queued | null; folder: Folder; cancels: Cancels | null; classic: boolean | null; started: string | null; owedLine: OwedLine | null; startConfirmed: boolean | null }
    'self-remote-control': { title: string | null }
  }
}
