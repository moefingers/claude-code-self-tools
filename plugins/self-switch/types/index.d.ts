/**
 * A switch the session was asked for, waiting for its turn to end: the conversation to resume here
 * (a session id), why, where the leaving session's notes are, the message the resumed conversation's
 * first turn starts with (absent: the conversation switched to gets its arrival note alone; the leaving row
 * carries the confirmation either way), and the conversation that asked (its session id at the call): the
 * switch runs only while this session is still that one. `trees`: worktrees of the start folder's repository
 * the session worked in, checked clean before it moves (S11).
 */
export type Queued = { to: string; reason: string; notes: string; resume?: string; from: string; trees?: string[] }

/**
 * The not-done line a switch armed in memory owes while its run is under way (`$.state`, key `owedLine`): written as the
 * turn's end arms it, taken (compare-and-set) by the run right before its leaving row is kept or by its own not-done
 * line, or by the start of the module a plugin reload puts in its place, which sends it: the reload ended that run.
 */
export type OwedLine = { line: string; at: number }

/**
 * A switch under way, kept in the plugin's own store (`$.store`, key `switches`) by the conversation
 * it resumes, so that the copy of the plugin in the process that resumes it finds it: when it was
 * written (`$.clock.now()` milliseconds), the session it left, the claim lock's claimant, the
 * transport, why, the notes, and the first prompt.
 */
export type Ticket = {
  at: number
  from: string
  by: string
  transport: 'in-place' | 'slot' | 'pane' | 'window'
  reason: string
  notes: string
  resume?: string
  /** Why this pane's slot runner wasn't used, when the switch went to a new window instead. */
  fallback?: string
  /**
   * A session launch_sessions opened, not a switch: the ticket only gives its claim back when the session arrives
   * (no row, no toast), and its `from` is the launching session.
   */
  launched?: true
}

/**
 * A conversation's heartbeat, kept in the plugin's own store under `alive:<session id>`: when this
 * plugin last saw it running (at each turn's start and end, and every 2 minutes), the folder its
 * process started in, and that folder's project name. Liveness (L5) reads `at`; a switch to it reads
 * `folder`. Both are empty while the start folder isn't known (Claude Code emptied plugin state at a
 * /clear or /resume, and the folder the plugin started again in isn't known to be it): the beat goes on.
 */
export type Heartbeat = { at: number; folder: string; project: string }

/**
 * The folder the session started in, as the first session.start of this process gave it. Kept in
 * session state, so a reload of the plugin, which starts it again from wherever the session has
 * moved to, doesn't replace it.
 */
export type Folder = string | null

/**
 * How many times in a row a new turn has cancelled a queued switch to conversation `key`, before the
 * run began. Kept in session state; a run that begins clears it.
 */
export type Cancels = { key: string; count: number }

/**
 * The person's go for launches the input check refused (hooks/input-go.ts): its code, the conversation it was issued in,
 * the sessions it opens (each as goKey names it) and their names, when it was issued, the person's prompt that gave it
 * (its origin and when), and the sessions calls have launched with it (each as goKey names it, each once). Kept in
 * session state alone: Claude Code holds it in memory, and empties it at a /clear or a /resume.
 */
export type InputGo = {
  readonly code: string
  readonly conversation: string
  readonly sessions: readonly string[]
  readonly names: readonly string[]
  readonly issuedAt: number
  readonly given?: { readonly origin: string; readonly at: number }
  readonly used?: readonly string[]
}

/**
 * The plugin's session state. #53, shared/hooks/classic.ts: `classic`, true once a classic hook reached this process
 * (Claude Code's built-in guard isn't loaded here); `started`, the conversation whose start this process took up,
 * so a reload doesn't take it again. `inputGo`: the person's go, while one waits or lasts (hooks/input-go.ts).
 * `owedLine`: the not-done line of a switch armed in memory, while its run is under way (OwedLine).
 *
 * And the one value of another plugin's this plugin reads, never writes: self-remote-control's `title`, the
 * session's custom title as the last SessionStart or UserPromptSubmit carried it (null: none), which a switch
 * turns Remote Control on under. Its owner's contract (plugins/self-remote-control/types) declares the same shape.
 */
declare module 'claude-code' {
  interface PluginState {
    'self-switch': { queued: Queued | null; folder: Folder; cancels: Cancels | null; classic: boolean | null; started: string | null; inputGo: InputGo | null; owedLine: OwedLine | null }
    'self-remote-control': { title: string | null }
  }
}
