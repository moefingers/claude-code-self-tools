/**
 * Why a session clears its conversation: its work is complete (and documented), or its context is
 * contaminated. Nothing else clears: compact or restart instead.
 */
export type Why = 'complete' | 'contaminated'

/**
 * A clear the session asked for, waiting for its turn to end: why, and the handoff that is the first
 * prompt of the cleared conversation.
 */
export type Queued = { why: Why; handoff: string }

/**
 * The line a clear owes while it is armed in this module's memory, after its turn ended and before its command starts:
 * the not-done line a new load of the plugin sends when a reload replaced the module, and its timer, first. `at`: when
 * it was armed, by the engine's clock.
 */
export type Owed = { line: string; at: number }

declare module 'claude-code' {
  interface PluginState {
    'self-clear': { queued: Queued | null; owed: Owed | null }
  }
}
