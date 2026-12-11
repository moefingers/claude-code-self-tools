/**
 * A reload the session asked for, waiting for its turn to end: the text that follows its confirmation once the
 * plugins have reloaded (absent: the confirmation alone).
 */
export type Queued = { resume?: string }

/**
 * A reload under way, written before the command runs so that the module the reload starts finds
 * it: what to resume with, and `at`, when it was written, in `$.clock.now()` milliseconds.
 */
export type Pending = Queued & {
  at: number
  /**
   * The person's message came after the reload was queued: the report says to answer it first, and gives the resume
   * only as what it was, never as the next step.
   * A mark alone: nothing of the message is kept.
   */
  turnSince?: true
  /**
   * #53: a /clear or a /resume ran before the reload, where no classic SessionStart reached the plugin, and its resume
   * was dropped at the session end: the module that reports the reload tells the model so.
   */
  dropped?: 'clear' | 'resume'
  /**
   * A /clear or a /resume ran before the reload reported: the conversation held now never asked for it, so the report
   * starts no turn there (notes alone).
   */
  moved?: true
}

/**
 * The plugin's session state. #53, shared/hooks/classic.ts: `classic`, true once a classic hook reached this process
 * (Claude Code's built-in guard isn't loaded here); `started`, the conversation whose start this process took up,
 * so a reload doesn't take it again.
 */
declare module 'claude-code' {
  interface PluginState {
    'self-reload': { queued: Queued | null; pending: Pending | null; classic: boolean | null; started: string | null }
  }
}
