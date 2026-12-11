/**
 * A reconnect the session asked for, waiting for its turn to end: the server, as /mcp lists it or
 * `all`, and the resume that follows the confirmation once the reconnect has run (absent: the
 * confirmation alone).
 */
export type Queued = { server: string; resume?: string }

/**
 * The line a reconnect owes while it is armed in this module's memory, from its turn's end until it reports: the
 * not-done line a new load of the plugin sends when a reload replaced the module, and with it the step, first. Before
 * the command runs, it says the reconnect didn't run; once it runs, that it ran unreported. `id`: the arm's own, as
 * this load named it; `at`: when it was armed, by the engine's clock. One per reconnect armed and not yet reported.
 */
export type Owed = { id: string; line: string; at: number }

declare module 'claude-code' {
  interface PluginState {
    'self-mcp': { queued: Queued | null; owed: Owed[] | null }
  }
}
