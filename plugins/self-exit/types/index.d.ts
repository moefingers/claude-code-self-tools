/**
 * An exit the session asked for, waiting for its turn to end: why, and a note for whoever resumes
 * the session (absent: none).
 */
export type Queued = { reason: string; note?: string }

/**
 * The line an exit owes while it is armed in this module's memory, after its turn ended and before /exit runs: the
 * not-done line a new load of the plugin sends when a reload replaced the module, and its timer, first. `at`: when it
 * was armed, by the engine's clock.
 */
export type Owed = { line: string; at: number }

declare module 'claude-code' {
  interface PluginState {
    'self-exit': { queued: Queued | null; owed: Owed | null }
  }
}
