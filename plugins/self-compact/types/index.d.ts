/**
 * A compaction the session asked for, waiting for its turn to end: what the summary must keep; the session's `resume`,
 * which follows the confirmation (absent: the confirmation goes alone); `when` 'idle' when it waits for an idle session
 * (absent: between turns, the default); and `turnSince` true when a person's message came after it was queued, so the
 * confirmation says to answer that message first (kept across a compaction put off to a later turn's end).
 */
export type Queued = { keep: string; resume?: string; when?: 'idle'; turnSince?: true }

/** The not-done line a compaction armed in this module's memory owes the session, should a reload replace the module first. */
export type Owed = { line: string; at: number }

declare module 'claude-code' {
  interface PluginState {
    /**
     * `queued`: the compaction waiting for its turn to end. `owed`: while a compaction waits on this module's timer, the
     * not-done line the next module sends if a plugin reload replaces this one first. `reminded`: the keys of the
     * reminder levels in force (the conversation's own, set with compact_reminder, else the `compactReminder` setting's)
     * that the window had passed at the last answered turn end or when the levels changed (`40%`, or a token count as
     * digits). `warned`: the `compactReminder` value the session was last told is not levels, so it is said once.
     * `started`: true once this process has started, so a reload's session.start isn't taken for the process's first.
     */
    'self-compact': { queued: Queued | null; owed: Owed | null; reminded: string[] | null; warned: string | null; started: boolean | null }
  }
}
