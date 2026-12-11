/**
 * The reconnect of Claude in Chrome the session asked for, waiting for its turn to end: what follows its confirmation,
 * or its not-done line, in the message that starts the next turn once the reconnect has run (absent: that line alone).
 */
export type Queued = { resume?: string }

/**
 * A reconnect's not-done line, kept from its arm at the turn's end until its report, while the reconnect lives in one
 * module's memory, which a plugin reload loses: `id` names the reconnect, `line` is what the next module's start sends,
 * `at` when it was written (ms). `said`: a module's start sent it, so the module that held the reconnect, if it still
 * runs, stops without a word.
 */
export type Owed = { id: string; line: string; at: number; said?: true }

declare module 'claude-code' {
  interface PluginState {
    /**
     * `queued`: the reconnect waiting for its turn to end. `reconnects`: when this session queued each of its recent
     * reconnects (milliseconds since the epoch), which the cap of 3 in 10 minutes counts. `owed`: the owed lines of the
     * reconnects a module holds (Owed).
     */
    'self-chrome': { queued: Queued | null; reconnects: number[] | null; owed: Owed[] | null }
  }
}
