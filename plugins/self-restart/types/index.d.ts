/**
 * A restart the session asked for, waiting for its turn to end: why, and the message the restarted
 * session's first turn starts with (absent: it waits for the next message).
 */
export type Queued = { reason: string; resume?: string }

/**
 * A restart under way, kept in the plugin's own store (`$.store`, key `restarts`) by session id, so
 * that the copy of the plugin in the process that resumes the session finds it: when it was written
 * (`$.clock.now()` milliseconds), why, the first prompt, and the claim lock's claimant (`slot:...` or
 * `launch:...`), which that copy releases.
 */
export type Restart = { at: number; reason: string; resume?: string; claim?: string }

/**
 * The folder the session started in, as the first session.start of this process gave it: where
 * `claude --resume <id>` finds the session. Kept in session state, so a reload of the plugin, which
 * starts it again from wherever the session has moved to (a worktree, /cd), doesn't replace it.
 */
export type Folder = string | null

/** How many times in a row a new turn has cancelled a queued restart before its run began; a run that begins clears it. */
export type Cancels = { key: string; count: number }

/**
 * The plugin's session state. #53, shared/hooks/classic.ts: `classic`, true once a classic hook reached this process
 * (Claude Code's built-in guard isn't loaded here); `started`, the conversation whose start this process took up,
 * so a reload doesn't take it again.
 *
 * And the one value of another plugin's this plugin reads, never writes: self-remote-control's `title`, the
 * session's custom title as the last SessionStart or UserPromptSubmit carried it (null: none), which a restart
 * turns Remote Control on under. Its owner's contract (plugins/self-remote-control/types) declares the same shape.
 */
declare module 'claude-code' {
  interface PluginState {
    'self-restart': { queued: Queued | null; folder: Folder; cancels: Cancels | null; classic: boolean | null; started: string | null }
    'self-remote-control': { title: string | null }
  }
}
