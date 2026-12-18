// The machine code self-restart, self-switch, self-exit and self-check share: what runs on this
// machine, who holds which conversation, whether a session is at a safe point, what would make /exit
// ask, the fixed scripts that look and launch, and the files the coordinator reads.
//
// Canonical copy: shared/hooks/machine.ts. It is copied, identical, to the plugins named on the next
// line, at plugins/<name>/hooks/machine.ts; `node scripts/sync-shared.mjs` writes those copies and
// `node --test "scripts/*.test.mjs"` fails when one differs, or sits in a plugin not named. Edit the
// canonical copy only.
// Copies: self-check, self-chrome, self-color, self-exit, self-restart, self-switch, self-wake
//
// One self-contained module: it imports nothing but the engine's types, so another plugin (the
// coordinator's, agent-coordinator-3000) can vendor it byte for byte. Copies outside this repository
// are pinned by this file's SHA-256: any change here is a new hash there, made on purpose.
//
// What it holds:
// - The probe (probeScript, parseProbe): one fixed Windows PowerShell script, run by its known path as
//   an -EncodedCommand. Its only inputs are session ids (each a UUID, checked here) and folders (each
//   an absolute path with no quote or control character, checked here, then single-quote escaped).
//   It answers one JSON line: the process table (ids, parents, creation times, names, and for each a
//   class from a fixed busy list worked out from its command line, which never leaves the script, and
//   whether a pwsh or powershell is shaped like the PowerShell tool's parser; a shell under the session
//   read again 300 ms later, and dropped when gone),
//   the engine's session registry (six fields and the key names of each file; never cwd, name or
//   socket), the transcripts' project folders and times (never their contents), the claim locks, the
//   heavy-slot folders, free memory, and the claim lock it took, if asked to.
// - The rules (liveness, safePoint, pickTransport): pure functions of a probe, so they run on fixtures.
//   A conversation is NOT LIVE only when no evidence says it is live and nothing that should be read
//   couldn't be. A session is at a safe point only when nothing under it is busy and everything that
//   says so could be read: anything unread holds, and says why.
// - The launcher (launch, parseLaunch): the one function every plugin calls to start a Claude Code
//   process, for a restart, a switch, the coordinator's go or a steward's launch. It builds one script
//   that checks, takes the claim and places the launch in the same run: a ticket for the claude
//   wrapper's tab, a record for a slot (this pane's, or an idle one elsewhere), a named tab or window of
//   Windows Terminal running the slot runner, or a new window. The window runs its own script from a
//   file the launch writes for it alone (windowScriptPath), by -File, and sets a start signal the launch
//   created for it alone (windowSignalName) as its first line. It waits for the old
//   process when asked, reads the registry and process table again, checks the claim, and runs
//   claude-launch.ps1 (plugins/self-switch/slot/claude-launch.ps1, LAUNCH_SCRIPT_SHA256, installed by
//   its hash's name: launchScriptPath), the only script that starts claude: it takes the same last look
//   again, by hand too, then alone clears LAUNCH_ENV_CLEAR and LAUNCH_ENV_DROP and sets LAUNCH_ENV_SET
//   right before claude, passes claude only --resume or --session-id; --name <name> when the launch
//   names the session (a start always; a resume when asked); --remote-control <name> when the launch
//   turns Remote Control on (at any place: the window hands them to claude-launch.ps1, a slot's record
//   and a tab's line to the slot runner, which hands them on, and the claude wrapper's ticket to the
//   wrapper's own resume); and, when a plain window's launch asks, a first prompt read from a file;
//   never a permission flag. For a resume Claude Code's account prompt would stop, claude-launch.ps1
//   and the wrapper set ACCOUNT_SKIP_VAR for that claude and what it starts, only when both accounts are in the
//   person's own list (ACCOUNT_CHECK, skipOwnersPath), and remove it once claude returns. A launch's `color` is
//   left at colorPath for self-color. A window, and a tab's slot runner, runs in the first shell of the
//   launch shell order (SHELLS, launch-shells.json at launchShellsPath, read at each run: WINDOW_SHELL_RULE)
//   that can host it: PowerShell 7 at its standard path (PWSH_PATH), or Windows PowerShell, while its own
//   Group Policy execution policy runs an unsigned script file; or cmd.exe, for a plain window alone (the
//   launcher's comment below says when, and what it can't do). A PowerShell window runs claude through the
//   claude wrapper's verified copy (WRAPPER_SCRIPT_TEXT, wrapperScriptPath, claude-launch.ps1 -Wrapper), so
//   the session's later moves come back in that window; a cmd window runs claude from its own batch file
//   (cmdWindowParts).
// - Remote Control at a move (readRemoteControl, remoteTitle, remoteAtMove): a restart or a switch turns it
//   on in the process it places, under the session's kept title, when the session reads connected or the
//   setting for all sessions is on.
// - The left record (leftScript, the probe's `left`, liveness's waiver): a record, MAC'd under a local
//   key that never leaves the scripts, that a plugin moved its own process off a conversation; it
//   waives L3 and L5 for that conversation only, and the last look checks its transcript again.
// - Every file named by an id (idPath): claims, left records, pokes, wake markers, the pending marker,
//   the self-check record, the gate, the wrapper's panes, the slots' records and a window's own script,
//   each id shape-checked before a path is built.
// - The wake marker self-wake writes (wakePath, wakeMarker, readWakeMarker, readWake): S10w's read.
// - lanes.json (lanesPath, lanesUpdateScript, readLanes): a name's current conversation and folder.
// - The claim lock: %LOCALAPPDATA%\claude-self-tools\claims\<id>.lock, created with CreateNew by the
//   run that judges, holding { v, by, pid, created, at, transport }. `by` names the one that resumes:
//   `slot:<pid>-<created>` (a slot runner) or `launch:<uuid>` (one window, one in-place move, or one
//   ticket for the claude wrapper's tab).
//   It is stale when its creator (pid and creation time) isn't running and it is older than 15 minutes.
// - The slot runner's hash (SLOT_SCRIPT_SHA256): plugins/self-switch/slot/claude-slot.ps1, byte for
//   byte. A pane is used as a slot only when the script its parent runs has this hash. The probe's
//   slots mode reads every slot runner, its beacon, memory, heavy-slot, the session count and the
//   machine's input idle; floorOk and pickLaunchTransport judge them (the keyboard is listened to only in
//   a launch's own run, INPUT_LINES).
// - Placement (readPlacement, placementPath): the file the person edits, which the layout script reads too.
// - The trampoline (goStep, goRun, goAnswer, GO_VIA): a final command queued through a command of the plugin's own, whose
//   handler checks again when it is dequeued. It ships as 'direct'.
// - The claude wrapper's tab (tools/claude-wrapper/claude-wrapper.ps1, a `claude` function in the
//   person's PowerShell profile): its token and pane file (readPane, parsePane), whether this
//   claude.exe runs right under it (paneFallback), and the ticket it resumes from (paneTicket to build
//   one, checkPaneTicket for the rules the wrapper reads it by; paneScript writes it whole).
// - The gate file the coordinator writes (gatePath, readGate), and git's state (readGit).
// - The exit pre-check (exitBlockers, readExit): what would make a queued /exit stop at its
//   confirmation, or end work still running: session crons (the built-in CronList, through
//   $.tool.call once $.tool.check allows it), background jobs under the session (the probe's S6),
//   subagents, a pending wake-up. Anything it can't read is a blocker of its own ("can't tell: ..."),
//   never none.
// - The files the coordinator reads, each at an id-shaped path (pendingPath, selfcheckPath: a session
//   id, checked, or no path at all): the pending marker self-exit and self-restart keep while an exit
//   or restart is queued (readPending), and the last self-check's failed tools (readSelfcheck).
import type { EngineInterface, ProcessRunResult, Timer } from 'claude-code'

// ---------------------------------------------------------------------------------------------
// Inputs, and how they reach a script.

/** A session id `claude --resume` takes: a UUID, lowercase as Claude Code writes it. */
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The Windows folder as SystemRoot names it: a drive and one plain folder, such as C:\Windows. */
export const SYSTEM_ROOT = /^[A-Za-z]:\\[A-Za-z0-9_ -]{1,64}$/

/** A launch's own claim: what a tab's slot runner is told, and compares the lock with. */
export const LAUNCH_CLAIM = /^launch:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Who a claim lock names: a slot runner by its pid and creation time, or one launch by a UUID. */
export const CLAIM_BY = /^(?:slot:\d{1,10}-\d{1,20}|launch:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

/** Every quote PowerShell reads as a single quote: the straight one and the four curly ones. */
const SINGLE_QUOTES = /['\u2018\u2019\u201a\u201b]/g

/** Characters a folder given to a script may not hold: quotes of any kind, control characters, and what Windows refuses in a name. */
const UNSAFE = /["'\u2018\u2019\u201a\u201b\u201c\u201d\u201e<>|?*\u0000-\u001f\u007f-\u009f]/

/**
 * Whether `path` is fit to reach a script: a drive-absolute Windows path (C:\...), at most 240
 * characters, with no quote or control character, no `.` or `..` part, and only one colon, the drive's.
 */
export function isSafeFolder(path: unknown): path is string {
  if (typeof path !== 'string' || path.length < 3 || path.length > 240) return false
  if (!/^[A-Za-z]:\\/.test(path) || UNSAFE.test(path) || path.indexOf(':', 2) !== -1 || path.includes('/')) return false
  return path
    .slice(3)
    .split('\\')
    .every((part, i, all) => (part === '' ? i === all.length - 1 : part !== '.' && part !== '..' && part.trim() === part))
}

/** Why `path` is not a folder isSafeFolder takes, naming the class of character or part at fault; undefined when it is one. */
export function folderFault(path: unknown): string | undefined {
  if (isSafeFolder(path)) return undefined
  if (typeof path !== 'string') return 'is not text'
  if (path.length > 240) return 'is longer than 240 characters'
  if (path.length < 3 || !/^[A-Za-z]:\\/.test(path)) return 'is not an absolute folder (a drive letter, a colon and a backslash first)'
  if (/[\u0000-\u001f\u007f-\u009f]/.test(path)) return 'holds a control character'
  if (/["'\u2018-\u201e]/.test(path)) return 'holds a quote (straight or typographic)'
  if (/[<>|?*/]/.test(path) || path.indexOf(':', 2) !== -1) return 'holds a character Windows does not take in a folder name (< > | ? * / or a second colon)'
  return "has a '.' or '..' part, an empty part, or a part with spaces at either end"
}

/** Why a launch never takes `path` as the conversation's folder, naming the class at fault: folderFault's, or a semicolon. */
export function launchFolderFault(path: unknown): string | undefined {
  return folderFault(path) ?? ((path as string).includes(';') ? 'holds a semicolon (;)' : undefined)
}

/**
 * Why a folder or path never reaches Windows Terminal's command line, naming the class at fault:
 * launchFolderFault's, or a percent sign: WT expands environment variables in a tab's starting directory
 * and its command line, so a folder with % would name another folder than the one checked. A folder
 * that reaches no wt string (a slot's record, a plain window) may hold one.
 */
export function wtFolderFault(path: unknown): string | undefined {
  return launchFolderFault(path) ?? ((path as string).includes('%') ? 'holds a percent sign (%), which Windows Terminal expands' : undefined)
}

/** launchFolderFault as one sentence: what is wrong, and what a launch takes. */
export const launchFolderSaid = (path: unknown, fault: string): string =>
  `the folder ${JSON.stringify(path)} ${fault}, so a launch never takes it: it takes an absolute folder with no quote, control character, semicolon, < > | ? * or /, and no '.' or '..' part`

/** `text` inside a single-quoted PowerShell string: every quote PowerShell reads as one, doubled. */
export const psQuote = (text: string): string => text.replace(SINGLE_QUOTES, quote => quote + quote)

/** `text` as a single-quoted PowerShell literal. */
const literal = (text: string): string => `'${psQuote(text)}'`

/** Windows PowerShell by its known path under the Windows folder. */
export const powershellPath = (systemRoot: string): string => `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** `script` as PowerShell's -EncodedCommand takes it: UTF-16LE, then base64. */
export function encodeCommand(script: string): string {
  const bytes: number[] = []
  for (let i = 0; i < script.length; i += 1) {
    const unit = script.charCodeAt(i)
    bytes.push(unit & 0xff, unit >> 8)
  }
  return base64(bytes)
}

/** ASCII text's bytes in base64: what a script carries a file in. Throws on any other character. */
export function asciiBase64(text: string): string {
  const bytes: number[] = []
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i)
    if (unit > 0x7f) throw new Error('not ASCII text')
    bytes.push(unit)
  }
  return base64(bytes)
}

function base64(bytes: readonly number[]): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += BASE64.charAt((n >> 18) & 63) + BASE64.charAt((n >> 12) & 63)
    out += b === undefined ? '=' : BASE64.charAt((n >> 6) & 63)
    out += c === undefined ? '=' : BASE64.charAt(n & 63)
  }
  return out
}

/**
 * The one -EncodedCommand every generated script runs under: it reads standard input to its end, as
 * UTF-8, and runs it as one script block. A script on the command line itself, UTF-16LE in base64,
 * is 2.67 times its length, and the probe passed Windows' 32,767-character limit on a command line
 * (the process then never starts); on standard input it has no limit. Read whole, then run: never
 * PowerShell's own line-by-line reading of standard input, which breaks a block over several lines.
 */
export const STDIN_BOOTSTRAP =
  '& ([scriptblock]::Create([IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false)).ReadToEnd()))'

/**
 * How `$.process.run` runs `script`: Windows PowerShell by its known path, no profile, no prompts, the
 * fixed STDIN_BOOTSTRAP as its command, and the script on standard input. The command line is the
 * same few hundred characters whatever the script.
 */
export function powershellCall(powershell: string, script: string): { readonly argv: readonly string[]; readonly stdin: string } {
  return { argv: [powershell, '-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand(STDIN_BOOTSTRAP)], stdin: script }
}

/**
 * The engine's project folder name for a folder: every character but a letter or a digit becomes `-`
 * (O:\work\my_repo is O--work-my-repo). Undefined past 200 characters, where the engine shortens it.
 */
export function projectName(folder: string): string | undefined {
  const name = folder.replace(/[^A-Za-z0-9]/g, '-')
  return name.length > 200 ? undefined : name
}

/** Two project folder names, compared as Windows compares names: without regard to case. */
export const sameProject = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** This plugin family's folder under %LOCALAPPDATA%: claims, slot records and the coordinator's gate. */
export const stateFolder = (localAppData: string): string => `${localAppData.replace(/\\+$/, '')}\\claude-self-tools`

/** A tab's token, as the claude wrapper makes it ([guid]::NewGuid()): a lowercase UUID. */
export const PANE_TOKEN = SESSION_ID

/** A slot runner's id: its process id and its creation time (a FILETIME), `<pid>-<created>`. */
export const SLOT_ID = /^\d{1,10}-\d{1,20}$/

/** A launch's own id, the uuid of its claim (`launch:<uuid>`): a lowercase UUID. */
export const LAUNCH_ID = SESSION_ID

/**
 * Every file named by an id, its folder under the state folder and its ending. Each folder takes ids
 * of one shape: a conversation (SESSION_ID), a tab's token (PANE_TOKEN), a slot runner (SLOT_ID), or a
 * launch (LAUNCH_ID).
 */
const ID_FILES = {
  claim: { folder: 'claims', ending: '.lock', shape: SESSION_ID },
  left: { folder: 'left', ending: '.json', shape: SESSION_ID },
  leftLock: { folder: 'left', ending: '.lock', shape: SESSION_ID },
  poke: { folder: 'poke', ending: '.json', shape: SESSION_ID },
  wake: { folder: 'wake', ending: '.json', shape: SESSION_ID },
  pending: { folder: 'pending', ending: '.json', shape: SESSION_ID },
  selfcheck: { folder: 'selfcheck', ending: '.json', shape: SESSION_ID },
  gate: { folder: 'gate', ending: '.json', shape: SESSION_ID },
  refused: { folder: 'refused', ending: '.json', shape: SESSION_ID },
  color: { folder: 'colors', ending: '.json', shape: SESSION_ID },
  pane: { folder: 'panes', ending: '.json', shape: PANE_TOKEN },
  paneTicket: { folder: 'panes', ending: '.next.json', shape: PANE_TOKEN },
  slotRecord: { folder: 'slots', ending: '.next.json', shape: SLOT_ID },
  slotBeacon: { folder: 'slots', ending: '.state.json', shape: SLOT_ID },
  window: { folder: 'windows', ending: '.ps1', shape: LAUNCH_ID },
  windowCmd: { folder: 'windows', ending: '.cmd', shape: LAUNCH_ID },
  windowBegan: { folder: 'windows', ending: '.began', shape: LAUNCH_ID },
  prompt: { folder: 'prompts', ending: '.txt', shape: LAUNCH_ID },
} as const

/** The kinds of file named by an id. */
export type IdFile = keyof typeof ID_FILES

/** The folders under the state folder whose files are named by an id, each once: what scripts/id-paths.test.mjs scans for. */
export const ID_FOLDERS: readonly string[] = [...new Set(Object.values(ID_FILES).map(file => file.folder))]

/**
 * The one way a path is built from an id: `<state>\<folder>\<id><ending>`, after the id is checked to
 * be of its folder's shape. Throws on anything else (`..\x`, `..%5cx`, an absolute path, a too-long
 * id, a token where a session id goes), before any path is joined.
 */
export function idPath(state: string, file: IdFile, id: unknown): string {
  const { folder, ending, shape } = ID_FILES[file]
  if (typeof id !== 'string' || !shape.test(id)) throw new Error(`not an id for ${folder}\\: ${JSON.stringify(typeof id === 'string' ? id.slice(0, 80) : id)}`)
  return `${state}\\${folder}\\${id}${ending}`
}

/** idPath, or undefined for an id of another shape: for the readers and writers that never throw. */
export function idPathOrNone(state: string, file: IdFile, id: unknown): string | undefined {
  try {
    return idPath(state, file, id)
  } catch {
    return undefined
  }
}

/** The claim lock on conversation `id`. Throws on an id that isn't a session id. */
export const claimPath = (state: string, id: string): string => idPath(state, 'claim', id)

/** The record a slot runner reads when its claude exits, by the runner's id (`<pid>-<created>`). Throws on another id. */
export const slotRecordPath = (state: string, slot: string): string => idPath(state, 'slotRecord', slot)

/** The beacon a slot runner keeps, by the runner's id. Throws on another id. */
export const slotBeaconPath = (state: string, slot: string): string => idPath(state, 'slotBeacon', slot)

/**
 * A new window's own script, for the launch whose claim is `launch:<launch>`: written whole by that launch
 * and run by -File, then deleted by the window as it starts. Throws on an id that isn't a launch's.
 */
export const windowScriptPath = (state: string, launch: string): string => idPath(state, 'window', launch)

/**
 * A cmd window's batch file, for the launch whose claim is `launch:<launch>` (the shell order's cmd host): written whole
 * by that launch beside a window's own script and started by cmd.exe /k. cmd reads a batch file line by line while it
 * runs, so the window never deletes it: a later launch's sweep does, once it is older than CMD_FILE_STALE_MS. Throws on
 * an id that isn't a launch's.
 */
export const windowCmdPath = (state: string, launch: string): string => idPath(state, 'windowCmd', launch)

/**
 * The marker a cmd window creates as its first act (`type nul > "<file>"`), which its launch watches for in place of a
 * window's start signal (cmd can set no event). Its launch deletes it once seen; a sweep deletes one left behind.
 * Throws on an id that isn't a launch's.
 */
export const windowBeganPath = (state: string, launch: string): string => idPath(state, 'windowBegan', launch)

/**
 * A tab's first prompt, for the launch whose claim is `launch:<launch>` (#91): the file that launch writes the prompt's
 * text to, whole, and the tab's slot runner hands to claude-launch.ps1 -PromptFile, building the same path from its own
 * -Claim (never a path off its command line), then deletes once claude has ended. One a tab never read is deleted by
 * a later launch once it is older than a stale claim. Throws on an id that isn't a launch's.
 */
export const promptPath = (state: string, launch: string): string => idPath(state, 'prompt', launch)

/**
 * The two events a tab's slot runner sets once it has tried to place its own window (#91): `placed`, or `unplaced`
 * (it said why in its pane), each followed by the uuid of the launch's claim. Only the launch that opened the tab
 * creates them, unset, and waits on them (PLACE_WAIT_MS), so its next tab for that window comes after the place.
 */
export const PLACE_SIGNAL_PREFIX = { placed: 'Local\\claude-self-tools-placed-', unplaced: 'Local\\claude-self-tools-unplaced-' } as const

/** A place's signal for the launch whose claim is `launch:<launch>`. Throws on an id that isn't a launch's. */
export function placeSignalName(launch: string, said: 'placed' | 'unplaced'): string {
  if (!LAUNCH_ID.test(launch)) throw new Error(`not a launch's id: ${JSON.stringify(launch.slice(0, 80))}`)
  return `${PLACE_SIGNAL_PREFIX[said]}${launch}`
}

/** The start of a window's start signal's name, before the launch's uuid: an event in this session's own namespace (Local\). */
export const WINDOW_SIGNAL_PREFIX = 'Local\\claude-self-tools-window-'

/**
 * A new window's start signal, for the launch whose claim is `launch:<launch>`: a named event that launch alone
 * creates, unset, and the window sets as its first line. Throws on an id that isn't a launch's.
 */
export function windowSignalName(launch: string): string {
  if (!LAUNCH_ID.test(launch)) throw new Error(`not a launch's id: ${JSON.stringify(launch.slice(0, 80))}`)
  return `${WINDOW_SIGNAL_PREFIX}${launch}`
}

/** The one place the slot script is run from, by a tab, a window or the layout: never a path read off a command line (review gap 10). */
export const slotScriptPath = (state: string): string => `${state}\\claude-slot.ps1`

/** The file the person edits: which windows and tabs there are, and where a launch or a restart goes. */
export const placementPath = (state: string): string => `${state}\\placement.json`

/**
 * The launch shell order's file (SHELLS, readShellOrder): `{ "v": 1, "order": [...], "at": <ms> }`, which self-switch's
 * launch_shell tool writes whole and every launch script, and the layout script, read at their run.
 */
export const launchShellsPath = (state: string): string => `${state}\\launch-shells.json`

/**
 * The owners whose conversations a launch may skip Claude Code's account prompt for (ACCOUNT_CHECK): `{ "v": 1, "owners": [...] }`,
 * each an owner hash (OWNER_HASH). self-switch writes it whole at its own start from its `skipAccountPromptOwners` setting, which
 * only the person sets (settings_set refuses it: `owner only: /config by hand`); no tool writes it. The launch scripts and the
 * claude wrapper read it at their run, by the same rules (skipOwnersOf): anything else is an empty list, and an empty list skips nothing.
 */
export const skipOwnersPath = (state: string): string => `${state}\\skip-owners.json`

/** An owner hash as a `session-owner` row carries it: the first 10 hex digits, lowercase, of the SHA-256 of an account id. */
export const OWNER_HASH = /^[0-9a-f]{10}$/

/** The most owner hashes the list holds. */
export const SKIP_OWNERS_MAX = 20

/** The list's wildcard entry: every account. The scripts skip the prompt for any pair of accounts while the list holds it. */
export const EVERY_ACCOUNT = '*'

/**
 * The setting's value as the list in force: at most SKIP_OWNERS_MAX entries, each an owner hash or EVERY_ACCOUNT; anything else
 * (not a list, too long, any other entry) is an empty list. A list holding EVERY_ACCOUNT is that one entry, whatever else it holds. Pure.
 */
export function skipOwnersOf(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length > SKIP_OWNERS_MAX) return []
  if (!value.every(entry => typeof entry === 'string' && (entry === EVERY_ACCOUNT || OWNER_HASH.test(entry)))) return []
  const owners = [...new Set(value as string[])]
  return owners.includes(EVERY_ACCOUNT) ? [EVERY_ACCOUNT] : owners
}

/** skip-owners.json's text for `owners` (skipOwnersOf's answer): one line of JSON. Throws on a list skipOwnersOf would empty. */
export function skipOwnersText(owners: readonly string[]): string {
  if (skipOwnersOf(owners).length !== owners.length) throw new Error('not a list of owner hashes')
  return `${JSON.stringify({ v: 1, owners: [...owners] })}\n`
}

/** The coordinator's gate file for conversation `id`. Throws on an id that isn't a session id. */
export const gatePath = (state: string, id: string): string => idPath(state, 'gate', id)

/** The claude wrapper's pane file for the tab with `token`; undefined for a token that isn't one, so nothing else is joined into a path. */
export const panePath = (state: string, token: string): string | undefined => idPathOrNone(state, 'pane', token)

/** The ticket the claude wrapper reads when its claude exits, for the tab with `token`; undefined for a token that isn't one. */
export const paneTicketPath = (state: string, token: string): string | undefined => idPathOrNone(state, 'paneTicket', token)

/** The left record of conversation `id` (left\<id>.json). Throws on an id that isn't a session id. */
export const leftPath = (state: string, id: string): string => idPath(state, 'left', id)

/** The key the left records are MAC'd under: 32 random bytes, created once, read only inside the fixed scripts. */
export const leftKeyPath = (state: string): string => `${state}\\left.key`

/** The poke file of conversation `id` (the coordinator's, \u00a78). Throws on an id that isn't a session id. */
export const pokePath = (state: string, id: string): string => idPath(state, 'poke', id)

/** self-wake's marker for conversation `id`. Throws on an id that isn't a session id. */
export const wakePath = (state: string, id: string): string => idPath(state, 'wake', id)

/**
 * A refused launch's record: `<state>\refused\<conversation>.json`, what a window or a slot runner writes when it
 * refuses after the process that asked for it has gone, so the refusal reaches someone other than that window.
 * `{ v: 1, id, kind: 'resume' | 'start', by, at (milliseconds, a string), folder, why }`. The coordinator reads it;
 * until then a person, by hand (the README says how).
 */
export const refusedPath = (state: string, id: string): string => idPath(state, 'refused', id)

/** A refused record, checked; undefined when it isn't one. Each field is the script's, and this file is trusted no further than its shape. */
export type RefusedRecord = { readonly id: string; readonly kind: 'resume' | 'start'; readonly by: string; readonly at: number; readonly folder: string; readonly why: string }

export function readRefused(text: string): RefusedRecord | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    return undefined
  }
  if (typeof raw !== 'object' || raw === null) return undefined
  const { v, id, kind, by, at, folder, why } = raw as Record<string, unknown>
  if (v !== 1 || typeof id !== 'string' || !SESSION_ID.test(id) || (kind !== 'resume' && kind !== 'start') || typeof by !== 'string' || typeof at !== 'string' || !/^\d{1,16}$/.test(at) || typeof folder !== 'string' || typeof why !== 'string') return undefined
  return { id, kind, by, at: Number(at), folder, why: oneLine(why, 400) }
}

// ---------------------------------------------------------------------------------------------
// Another session's words, as data.

/** The most characters of another session's text a row carries, inside its quotes. */
export const QUOTED_MAX = 400

/** Line and paragraph breaks of every kind, and tabs: each run becomes one space. */
const BREAKS = /[\t\n\u000b\u000c\r\u0085\u2028\u2029]+/g

/**
 * What a reader can't see, dropped: control characters (Cc), format characters (Cf: bidi controls,
 * zero widths, the BOM, and the Unicode tag characters U+E0020-E007F, which carry text a model reads
 * and a person doesn't), private-use (Co) and unassigned (Cn) code points, and every default-ignorable
 * code point (variation selectors, the Hangul fillers, the combining grapheme joiner). By property,
 * with the `u` flag, so the planes past the first are covered too.
 */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}]/gu

/** `text` cut to `max` characters, the last an ellipsis, never splitting a surrogate pair. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text
  let kept = text.slice(0, max - 1)
  if (/[\ud800-\udbff]$/.test(kept)) kept = kept.slice(0, -1)
  return `${kept}\u2026`
}

/**
 * Another session's text as one line: every line break and tab a space, control and format
 * characters dropped, runs of spaces one, trimmed, at most `max` characters (an ellipsis last).
 */
export function oneLine(text: string, max = QUOTED_MAX): string {
  return cut(text.replace(BREAKS, ' ').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim(), max)
}

/**
 * Another session's text quoted as data: \u00abone line\u00bb, each \u00ab and \u00bb inside, and the backslash, escaped
 * with a backslash, so the quote can't be closed early. At most QUOTED_MAX characters inside the
 * quotes, escapes included; an escape is never cut in half.
 */
/**
 * What a script's output says, fit to show a person: one line, at most 300 characters. Of a PowerShell error record
 * (the `#< CLIXML` and `<Objs ...>` text Windows PowerShell writes to a redirected error stream, from its first
 * byte) only its message lines are kept, decoded; the record itself never. Empty when nothing is left.
 */
export function plainOutput(text: string): string {
  const cut = text.indexOf('#< CLIXML')
  const kept = (cut === -1 ? text : text.slice(0, cut)).replace(/<Objs\b[\s\S]*$/, '')
  // The error records' own words, where there are any: their message lines, never where in the script it stood.
  const said = cut === -1 ? [] : [...text.slice(cut).matchAll(/<S S="Error">([\s\S]*?)<\/S>/g)].map(m => clixmlText(m[1] ?? ''))
  const reasons = said.join('\n').split(/\r?\n/).filter(line => line.trim() !== '' && !/^\s*(\+|At line:|At char:|At .+:\d+ char:\d+|~+\s*$)/.test(line))
  return oneLine([kept, ...reasons].filter(part => part.trim() !== '').join(' '), 300)
}

/** A CLIXML string's text: its `_xHHHH_` escapes and XML entities undone. */
const clixmlText = (text: string): string =>
  text
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

export function quoted(text: string): string {
  let inside = oneLine(text, Number.MAX_SAFE_INTEGER).replace(/[\\\u00ab\u00bb]/g, c => `\\${c}`)
  if (inside.length > QUOTED_MAX) {
    inside = inside.slice(0, QUOTED_MAX - 1)
    const tail = /\\+$/.exec(inside)?.[0].length ?? 0
    if (tail % 2 === 1) inside = inside.slice(0, -1)
    if (/[\ud800-\udbff]$/.test(inside)) inside = inside.slice(0, -1)
    inside += '\u2026'
  }
  return `\u00ab${inside}\u00bb`
}

// ---------------------------------------------------------------------------------------------
// The fixed values the rules use.

/** How long the new window waits for the old process to exit, in seconds. */
export const WAIT_SECONDS = 600

/** A Claude Code that ends sooner than this after the resume, in seconds, is taken not to have resumed. */
export const SHORT_RUN_SECONDS = 10

/** A registry entry is current when its procStart is within this of its process's creation time: 1 ms, in FILETIME ticks. */
export const PROC_START_TOLERANCE = 10_000

/** A transcript written more recently than this is live evidence (L3). */
export const TRANSCRIPT_LIVE_MS = 10 * 60 * 1000

/** A heartbeat younger than this is live evidence (L5). */
export const HEARTBEAT_LIVE_MS = 5 * 60 * 1000

/** A claim lock whose creator has gone is stale once it is older than this (L6). */
export const CLAIM_STALE_MS = 15 * 60 * 1000

/** A slot record older than this is not honoured. */
export const SLOT_RECORD_MS = 120 * 1000

/** A ticket for the claude wrapper's tab older than this is not honoured, as a slot record isn't. */
export const PANE_TICKET_MS = 120 * 1000

/** A ticket whose time is further ahead of the wrapper's clock than this is not honoured either. */
export const PANE_AHEAD_MS = 5 * 1000

/** A gate file older than this is ignored. */
export const GATE_MS = 24 * 60 * 60 * 1000

/** How long each git read may take. */
export const GIT_TIMEOUT_MS = 5000

/**
 * An agent in one of these has ended: `completed`, `failed` or `killed`. Every other status is still to
 * report: `pending`, `running`, `waiting`, `idle` (a teammate between turns, which an exit ends without
 * a word), and any status a later Claude Code adds, so an unknown one holds rather than passes.
 */
export const AGENT_DONE: readonly string[] = ['completed', 'failed', 'killed']

/** Whether an agent of this status is still to report: any status but AGENT_DONE's. */
export const isBusyAgent = (status: string): boolean => !AGENT_DONE.includes(status)

/**
 * An agent in one of these is at its task, and reports on its own once done: `pending`, `running`,
 * `waiting`. Any other that holds (isBusyAgent) may never: an idle teammate, between turns until it is
 * stopped, or a status this code doesn't know (a terminal one a later Claude Code adds among them). It
 * holds all the same, and the hold says how to clear it: TaskStop, or exit by hand.
 */
export const AGENT_AT_WORK: readonly string[] = ['pending', 'running', 'waiting']

/**
 * How long after the SessionStart that named a conversation `$.session.id()` may still read the one
 * before (it lags the event, seen live on 2.1.318): within it, the event's id stands; past it,
 * `$.session.id()` is the conversation, so a disagreement that never resolves holds nothing for good.
 */
export const ID_LAG_MS = 15_000

/**
 * Whether a classic SessionStart of this source moves the process to the conversation it names: a
 * startup, a resume or a clear does. A fork's doesn't (the /fork background copy, a conversation moved
 * to the background: the foreground stays), nor does a compact's or a source not known here. Where a
 * fork's does move the foreground (/branch), idLag sees it: `$.session.id()` reads the fork's id.
 */
export const movesConversation = (source: unknown): boolean => source === 'startup' || source === 'resume' || source === 'clear'

/**
 * How `$.session.id()`, reading `own` at `now`, stands against `named`, the conversation the last
 * moving SessionStart named at `at`:
 * - `agrees`: they are one, or no event has named one;
 * - `lags`: it reads another, at most ID_LAG_MS after the event: the event's id stands;
 * - `stale`: it reads another past that, or the clock reads before the event: `own` is the conversation.
 */
export function idLag(named: string | undefined, at: number | undefined, own: string, now: number): 'agrees' | 'lags' | 'stale' {
  if (named === undefined || named === own) return 'agrees'
  const since = at === undefined ? Number.NaN : now - at
  return since >= 0 && since <= ID_LAG_MS ? 'lags' : 'stale'
}

/**
 * Every key a session registry file (`<config>\sessions\<pid>.json`) was seen to hold on Claude Code
 * 2.1.318. Any other key is logged once per process by name, and ignored: what liveness reads is
 * REGISTRY_FIELDS, checked strictly, and a new format is caught by REGISTRY_VERSION_MARKERS.
 */
export const REGISTRY_KEYS = [
  'pid',
  'sessionId',
  'cwd',
  'startedAt',
  'procStart',
  'version',
  'peerProtocol',
  'peerFeatures',
  'kind',
  'entrypoint',
  'pidDomain',
  'messagingSocketPath',
  'name',
  'nameSource',
  'status',
  'updatedAt',
  'statusUpdatedAt',
  'bridgeSessionId',
  'asksForConvertedSkills',
  'nameSince',
] as const

/**
 * The fields liveness reads from a registry file (L1): the process's id (also the file's name), the
 * conversation it holds, and its creation time. Each is strict: missing, of another type, or not of
 * its pattern, the file makes the verdict unknown, naming the field. procStart is a whole number, or
 * a string of digits, as Claude Code 2.1.318 writes it; compared exactly, never as a JavaScript number.
 */
export const REGISTRY_FIELDS = ['pid', 'sessionId', 'procStart'] as const

/**
 * Keys that would mark a new registry format: a file holding one makes the verdict unknown, naming it.
 * `version` isn't one: in today's shape it is Claude Code's own version, a string, and a `version` of
 * any other type refuses the same way.
 */
export const REGISTRY_VERSION_MARKERS = ['v', 'schema', 'schemaVersion', 'formatVersion', 'registryVersion'] as const

/**
 * How long a claude.exe must have run, before the snapshot that reads it, for its own registry entry
 * to outweigh its command line (L2): a fresh `claude --resume <id>` may write its first entry under
 * another id before it has loaded the conversation, and in that moment only its command line says so.
 */
export const LAUNCH_LINE_TRUSTED_AFTER_MS = 60_000

/** The SHA-256 of plugins/self-switch/slot/claude-slot.ps1, as it is committed. */
export const SLOT_SCRIPT_SHA256 = 'd60394aa191a6d10014b23cc93a447ef89f811009396db856b20da7adc625087'

/**
 * The SHA-256 of plugins/self-switch/slot/claude-layout.ps1, as it is committed: a release pin, tested and
 * printed in the README for the person to compare. Nothing runs that script but the person, by hand.
 */
export const LAYOUT_SCRIPT_SHA256 = '41523d5de67ba338ad636cf6b4c557379714655243f54dad2481fa48cee97942'

/** claude-layout.ps1 as this release ships it, byte for byte (ASCII, LF line ends): the copy self-switch places in the state folder at each start (placeShippedScripts), checked against LAYOUT_SCRIPT_SHA256. scripts/slot-runner.test.mjs holds it equal to plugins/self-switch/slot/claude-layout.ps1; after an edit to the script, run `node scripts/embed-launch.mjs`. */
export const LAYOUT_SCRIPT_TEXT = [
  "# claude-layout.ps1: opens the Windows Terminal windows and tabs placement.json names, each tab an idle",
  "# slot. Nothing runs it but you, by hand, once (or again after Windows Terminal lost its windows).",
  "#",
  "# Part of self-switch (claude-code-self-tools, plugins/self-switch/slot/claude-layout.ps1). Copy it,",
  "# unchanged, beside the slot runner, to %LOCALAPPDATA%\\claude-self-tools\\claude-layout.ps1. Then:",
  "#",
  "#   powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File \"%LOCALAPPDATA%\\claude-self-tools\\claude-layout.ps1\"          prints every command, runs none",
  "#   powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File \"%LOCALAPPDATA%\\claude-self-tools\\claude-layout.ps1\" -Apply   runs them",
  "#",
  "# -Placement <file> reads another file than %LOCALAPPDATA%\\claude-self-tools\\placement.json. The file's",
  "# presets ship as plugins/self-switch/slot/placement.example.json, four windows of generic lanes to rename:",
  "#   claude-1: lane-a, lane-b   claude-2: lane-c",
  "#   claude-3: lane-d, lane-e, lane-f   claude-4: overflow",
  "#",
  "# What it does:",
  "# - It checks the file by the rules of readPlacement in the plugins' machine code (one shared list of good",
  "#   and bad files holds the two equal): window names of letters, digits, _ and -, never 0, last, new, _quake,",
  "#   -1 or all digits; tab labels; folders absolute, there, with no quote, semicolon or % (Windows Terminal expands",
  "#   a % in them); positions and sizes in range; maximized true; a rect only for the plain window (a launch's or a",
  "#   restart's window with no name), never a named one; a grid (#91) of 1 to 16 named windows, each with one of a",
  "#   rect and maximized, and session names as its tabs, each name in one window once; unknown keys refused, naming",
  "#   them. Anything wrong, and it says what, and runs nothing. It opens nothing from the grid: self-switch's",
  "#   launch_sessions tool does that.",
  "# - It needs the slot runner at %LOCALAPPDATA%\\claude-self-tools\\claude-slot.ps1, with the SHA-256 the",
  "#   plugins ship, read by .NET; and with -Apply, Windows Terminal of 1.19 or later (it forwards a tab's",
  "#   environment, which the tab's stamp needs).",
  "# - For each window in order, for each tab, it sets CLAUDE_SELF_TOOLS_WT_WINDOW and CLAUDE_SELF_TOOLS_WT_TAB",
  "#   in its own process, then runs wt.exe, by its full path under %LOCALAPPDATA%\\Microsoft\\WindowsApps, by Start-Process with one quoted string: the window by its name,",
  "#   -M when it is maximized, its position and size, on the first tab only, and the tab running the slot runner with -Idle. So no",
  "#   tab starts a Claude Code: Enter does that, or a launch. 2 seconds between calls, since Windows Terminal",
  "#   creates a window by name asynchronously. A window of that name that is there already simply gains tabs.",
  "# - Each tab runs the slot runner in the PowerShell a launch's tab gets, by the plugins' own interpreter rule: the",
  "#   first of the launch shell order (%LOCALAPPDATA%\\claude-self-tools\\launch-shells.json, which self-switch's",
  "#   launch_shell tool writes; pwsh7, then powershell, by default) that can run it: PowerShell 7 at its standard path",
  "#   (%ProgramFiles%\\PowerShell\\7\\pwsh.exe, as Windows names Program Files), of version 7 or later, or Windows",
  "#   PowerShell, by its full path, each while its own Group Policy execution policy runs an unsigned script file. It",
  "#   says which. A tab runs the slot runner, which is PowerShell, so cmd never hosts one: with no PowerShell of the",
  "#   order usable, it stops, naming the order and why each was passed over.",
  "# - It clears NO_COLOR and the variables Claude Code sets in the processes it starts in its own process",
  "#   first, so the tabs don't inherit them when you run this from a session's shell. It never touches",
  "#   WT_SESSION or WT_PROFILE_ID. It never closes or changes a window; it never starts claude.",
  "#",
  "# Windows Terminal setting (your choice): firstWindowPreference \"persistedWindowLayout\" keeps the names,",
  "# positions and tabs across a restart of Windows Terminal. Without it, run this again.",
  "",
  "param([switch]$Apply, [switch]$WhatIf, [string]$Placement)",
  "",
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  "# Windows PowerShell 5.1's own module folders, in 5.1 alone (PSMODULEPATH_RESET in the plugins' machine code): in a",
  "# tab whose environment puts PowerShell 7's first, 5.1 loads 7's modules and loses cmdlets; in 7 they would load",
  "# 5.1's copies of 7's own modules.",
  "if ($PSVersionTable.PSEdition -ne 'Core') { $env:PSModulePath = @(([Environment]::GetFolderPath(\"MyDocuments\") + \"\\WindowsPowerShell\\Modules\"), ([Environment]::GetFolderPath(\"ProgramFiles\") + \"\\WindowsPowerShell\\Modules\"), ([Environment]::GetFolderPath(\"System\") + \"\\WindowsPowerShell\\v1.0\\Modules\")) -join \";\" }",
  "",
  "# The slot runner this release ships.",
  "$SlotSha = 'd60394aa191a6d10014b23cc93a447ef89f811009396db856b20da7adc625087'",
  "# Set by Claude Code in the processes it starts, and NO_COLOR: LAUNCH_ENV_CLEAR in the plugins' machine code.",
  "$Clear = 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_BRIDGE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_REMOTE_SESSION_ID', 'CLAUDE_JOB_DIR', 'AI_AGENT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS', 'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG', 'NO_COLOR'",
  "foreach ($n in $Clear) { [Environment]::SetEnvironmentVariable($n, [NullString]::Value, [EnvironmentVariableTarget]::Process) }",
  "",
  "function Stop-Layout($why) {",
  "  Write-Host ('claude-layout: ' + $why + ' Nothing was run.')",
  "  exit 2",
  "}",
  "",
  "function Get-Sha256($path) {",
  "  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $null }",
  "  if ([IO.FileInfo]::new($path).Length -gt 65536) { return $null }",
  "  $hasher = [Security.Cryptography.SHA256]::Create()",
  "  try { return [BitConverter]::ToString($hasher.ComputeHash([IO.File]::ReadAllBytes($path))).Replace(\"-\", \"\").ToLowerInvariant() } finally { $hasher.Dispose() }",
  "}",
  "",
  "# The rules of readPlacement in the plugins' machine code, in the same order.",
  "$script:Errors = New-Object System.Collections.ArrayList",
  "function Add-Fault($what) { [void]$script:Errors.Add($what) }",
  "function Test-Object($value) { return ($value -is [Management.Automation.PSCustomObject]) }",
  "# Whether the object has the key at all: a key given as null is there, as readPlacement reads it, and checked.",
  "function Test-Has($value, $name) { return ($null -ne $value.PSObject.Properties[$name]) }",
  "# A whole number however the JSON writes it (100, 100.0, 1e2), as readPlacement reads one: ConvertFrom-Json gives",
  "# Int32, Int64, Decimal or Double in Windows PowerShell 5.1 and Int64, Double or BigInteger in PowerShell 7, and",
  "# each is read as the double JSON.parse reads it, then held to whole, finite and the bounds. A string or a",
  "# boolean is no number.",
  "function Test-Whole($value, $low, $high) {",
  "  if ($null -eq $value -or @('System.Int32', 'System.Int64', 'System.Decimal', 'System.Double', 'System.Numerics.BigInteger') -cnotcontains $value.GetType().FullName) { return $false }",
  "  $number = [double]$value",
  "  return (-not [double]::IsNaN($number) -and -not [double]::IsInfinity($number) -and [math]::Floor($number) -eq $number -and $number -ge $low -and $number -le $high)",
  "}",
  "function Test-WindowName($name) { return ($name -is [string] -and $name -cmatch '^[A-Za-z0-9_-]{1,40}\\z' -and $name -notmatch '^-?\\d+\\z' -and $name -notmatch '^(new|last|_quake)\\z') }",
  "function Test-TabLabel($label) { return ($label -is [string] -and $label -cmatch '^[A-Za-z0-9 ._-]{1,40}\\z') }",
  "# A session's name, as --name and lanes.json take it: AREA_NAME in the plugins' machine code.",
  "function Test-SessionName($name) { return ($name -is [string] -and $name -cmatch '^[a-z0-9][a-z0-9-]{0,39}\\z') }",
  "function Test-Rect($rect) { return ($rect -is [array] -and $rect.Count -eq 4 -and (Test-Whole $rect[0] -32768 32768) -and (Test-Whole $rect[1] -32768 32768) -and (Test-Whole $rect[2] 320 32768) -and (Test-Whole $rect[3] 200 32768)) }",
  "function Test-Shape($path) {",
  "  if ($path -isnot [string] -or $path.Length -lt 3 -or $path.Length -gt 240) { return $false }",
  "  if ($path -cnotmatch '^[A-Za-z]:\\\\' -or $path -match '[\\x00-\\x1f\\x7f-\\x9f\\x22\\x27\\u2018-\\u201e<>|?*/]' -or $path.IndexOf(':', 2) -ge 0) { return $false }",
  "  $parts = $path.Substring(3).Split('\\')",
  "  for ($i = 0; $i -lt $parts.Count; $i++) {",
  "    if ($parts[$i] -eq '') { if ($i -ne $parts.Count - 1) { return $false } }",
  "    elseif ($parts[$i] -eq '.' -or $parts[$i] -eq '..' -or $parts[$i] -match '^[\\s\\ufeff]|[\\s\\ufeff]$') { return $false }",
  "  }",
  "  return $true",
  "}",
  "function Test-WtFolder($path) { return ((Test-Shape $path) -and $path.IndexOf(';') -lt 0 -and $path.IndexOf('%') -lt 0) }",
  "# A set of names, compared ordinal and ignoring case, never by culture (a bare @{} compares by the current culture's",
  "# rules, from memory: under tr-TR, I and i are two letters): window names and tab labels, as readPlacement folds them.",
  "function New-NameSet { return [System.Collections.Hashtable]::new([System.StringComparer]::OrdinalIgnoreCase) }",
  "function Test-Keys($value, $allowed, $where) {",
  "  foreach ($p in $value.PSObject.Properties) { if ($allowed -cnotcontains $p.Name) { Add-Fault ($where + ' has an unknown key ' + $p.Name) } }",
  "}",
  "function Test-Maximized($value, $where) {",
  "  if ((Test-Has $value 'maximized') -and -not ($value.maximized -is [bool] -and $value.maximized)) { Add-Fault ($where + ' has a maximized that is not true (leave it out for a window that is not maximized)') }",
  "}",
  "# A named window's place (a layout window's too): pos, size and maximized; a rect is not built for one.",
  "function Test-Place($value, $where) {",
  "  if ((Test-Has $value 'pos') -and -not ($value.pos -is [array] -and $value.pos.Count -eq 2 -and (Test-Whole $value.pos[0] -32768 32768) -and (Test-Whole $value.pos[1] -32768 32768))) { Add-Fault ($where + ' has a pos that is not two whole numbers within 32768') }",
  "  if ((Test-Has $value 'size') -and -not ($value.size -is [array] -and $value.size.Count -eq 2 -and (Test-Whole $value.size[0] 20 400) -and (Test-Whole $value.size[1] 5 200))) { Add-Fault ($where + ' has a size that is not 20-400 columns and 5-200 rows') }",
  "  Test-Maximized $value $where",
  "  if (Test-Has $value 'rect') { Add-Fault ($where + ' has a rect, which a named window does not take (not built): give it pos, in pixels, and size, in columns and rows') }",
  "}",
  "# The plain window's place (a window with no name): rect, maximized or both; never pos or size.",
  "function Test-Plain($value, $where) {",
  "  if ((Test-Has $value 'pos') -or (Test-Has $value 'size')) { Add-Fault ($where + ' has no name, so it is the plain window, which takes rect and maximized: pos and size are a named window''s') }",
  "  if ((Test-Has $value 'rect') -and -not (Test-Rect $value.rect)) { Add-Fault ($where + ' has a rect that is not four whole numbers [x, y, width, height]: x and y within 32768, a width of 320 to 32768 and a height of 200 to 32768') }",
  "  Test-Maximized $value $where",
  "  if (-not (Test-Has $value 'rect') -and -not (Test-Has $value 'maximized')) { Add-Fault ($where + ' has no name and no rect or maximized: name a window, or give the plain window its place') }",
  "}",
  "function Test-Prefer($value, $where) {",
  "  if (-not ($value -is [array] -and $value.Count -ge 1 -and $value.Count -le 3)) { Add-Fault ($where + '.prefer is not a list of slot, tab and window'); return }",
  "  $seen = @{}",
  "  foreach ($v in $value) {",
  "    if ($v -cnotin 'slot', 'tab', 'window') { Add-Fault ($where + '.prefer holds something other than slot, tab and window') }",
  "    elseif ($seen.ContainsKey($v)) { Add-Fault ($where + '.prefer holds ' + $v + ' twice') }",
  "    else { $seen[$v] = $true }",
  "  }",
  "}",
  "# A section's window: by its name, a named window of Windows Terminal; with none, the plain window's place.",
  "function Test-Window($value, $where) {",
  "  if (-not (Test-Object $value)) { Add-Fault ($where + '.window is not an object'); return }",
  "  Test-Keys $value @('name', 'pos', 'size', 'rect', 'maximized') ($where + '.window')",
  "  if (-not (Test-Has $value 'name')) { Test-Plain $value ($where + '.window'); return }",
  "  if (-not (Test-WindowName $value.name)) { Add-Fault ($where + '.window.name is not a name Windows Terminal takes as one') }",
  "  Test-Place $value ($where + '.window')",
  "}",
  "function Get-PlacementFaults($doc) {",
  "  if (-not (Test-Object $doc)) { Add-Fault 'it is not a JSON object'; return }",
  "  Test-Keys $doc @('v', 'layout', 'launch', 'restart', 'workspaces', 'limits', 'afterBoot', 'grid') 'the file'",
  "  if (-not (Test-Whole $doc.v 1 1)) { Add-Fault 'it is not version 1' }",
  "  if ($doc.layout -isnot [array]) { Add-Fault 'layout is not a list' }",
  "  else {",
  "    $names = New-NameSet",
  "    $at = 0",
  "    foreach ($w in $doc.layout) {",
  "      $here = 'layout[' + $at + ']'",
  "      $at++",
  "      if (-not (Test-Object $w)) { Add-Fault ($here + ' is not an object'); continue }",
  "      Test-Keys $w @('window', 'pos', 'size', 'maximized', 'rect', 'tabs', 'folder') $here",
  "      if (-not (Test-WindowName $w.window)) { Add-Fault ($here + '.window is not a name Windows Terminal takes as one') }",
  "      elseif ($names.ContainsKey($w.window)) { Add-Fault ($here + '.window names a window twice') }",
  "      else { $names[$w.window] = $true }",
  "      Test-Place $w $here",
  "      if (-not ($w.tabs -is [array] -and $w.tabs.Count -ge 1)) { Add-Fault ($here + '.tabs is not a list of tab labels') }",
  "      else {",
  "        $labels = New-NameSet",
  "        foreach ($t in $w.tabs) {",
  "          if (-not (Test-TabLabel $t)) { Add-Fault ($here + '.tabs holds something that is not a tab label') }",
  "          elseif ($labels.ContainsKey($t)) { Add-Fault ($here + '.tabs holds a label twice') }",
  "          else { $labels[$t] = $true }",
  "        }",
  "      }",
  "      if (-not (Test-WtFolder $w.folder)) { Add-Fault ($here + '.folder is not an absolute folder with no quote, semicolon or %') }",
  "      elseif (-not (Test-Path -LiteralPath $w.folder -PathType Container)) { Add-Fault ($here + '.folder is not there') }",
  "    }",
  "  }",
  "  if (Test-Has $doc 'launch') {",
  "    if (-not (Test-Object $doc.launch)) { Add-Fault 'launch is not an object' }",
  "    else {",
  "      Test-Keys $doc.launch @('prefer', 'tab', 'window') 'launch'",
  "      Test-Prefer $doc.launch.prefer 'launch'",
  "      if (Test-Has $doc.launch 'tab') {",
  "        if (-not (Test-Object $doc.launch.tab)) { Add-Fault 'launch.tab is not an object' }",
  "        else {",
  "          Test-Keys $doc.launch.tab @('window', 'maxTabs') 'launch.tab'",
  "          if (-not (Test-WindowName $doc.launch.tab.window)) { Add-Fault 'launch.tab.window is not a name Windows Terminal takes as one' }",
  "          elseif ($doc.launch.tab.window -ceq 'same') { Add-Fault 'launch.tab.window is same, which only restart.tab takes' }",
  "          if (-not (Test-Whole $doc.launch.tab.maxTabs 1 16)) { Add-Fault 'launch.tab.maxTabs is not a whole number from 1 to 16' }",
  "        }",
  "      }",
  "      if (Test-Has $doc.launch 'window') { Test-Window $doc.launch.window 'launch' }",
  "    }",
  "  }",
  "  if (Test-Has $doc 'restart') {",
  "    if (-not (Test-Object $doc.restart)) { Add-Fault 'restart is not an object' }",
  "    else {",
  "      Test-Keys $doc.restart @('prefer', 'tab', 'window') 'restart'",
  "      Test-Prefer $doc.restart.prefer 'restart'",
  "      if (Test-Has $doc.restart 'tab') {",
  "        if (-not (Test-Object $doc.restart.tab)) { Add-Fault 'restart.tab is not an object' }",
  "        else {",
  "          Test-Keys $doc.restart.tab @('window') 'restart.tab'",
  "          if ($doc.restart.tab.window -cne 'same' -and -not (Test-WindowName $doc.restart.tab.window)) { Add-Fault 'restart.tab.window is neither same nor a name Windows Terminal takes as one' }",
  "        }",
  "      }",
  "      if (Test-Has $doc.restart 'window') { Test-Window $doc.restart.window 'restart' }",
  "    }",
  "  }",
  "  if (Test-Has $doc 'workspaces') {",
  "    if (-not (Test-Object $doc.workspaces)) { Add-Fault 'workspaces is not an object' }",
  "    else {",
  "      foreach ($p in $doc.workspaces.PSObject.Properties) {",
  "        if (-not (Test-WindowName $p.Name)) { Add-Fault ('workspaces has a key that is not a window name: ' + $p.Name) }",
  "        if ($p.Value -isnot [string] -or $p.Value -cnotmatch '^(default|w_[a-z0-9]{12})\\z') { Add-Fault ('workspaces.' + $p.Name + ' is not a workspace id') }",
  "      }",
  "    }",
  "  }",
  "  if (Test-Has $doc 'limits') {",
  "    if (-not (Test-Object $doc.limits)) { Add-Fault 'limits is not an object' }",
  "    else {",
  "      Test-Keys $doc.limits @('minFreeGb', 'maxSessions') 'limits'",
  "      if ((Test-Has $doc.limits 'minFreeGb') -and -not (Test-Whole $doc.limits.minFreeGb 1 64)) { Add-Fault 'limits.minFreeGb is not a whole number from 1 to 64' }",
  "      if ((Test-Has $doc.limits 'maxSessions') -and -not (Test-Whole $doc.limits.maxSessions 1 40)) { Add-Fault 'limits.maxSessions is not a whole number from 1 to 40' }",
  "    }",
  "  }",
  "  if (Test-Has $doc 'afterBoot') {",
  "    if (-not (Test-Object $doc.afterBoot)) { Add-Fault 'afterBoot is not an object' }",
  "    else {",
  "      Test-Keys $doc.afterBoot @('fltFix') 'afterBoot'",
  "      if ((Test-Has $doc.afterBoot 'fltFix') -and -not ((Test-WtFolder $doc.afterBoot.fltFix) -and $doc.afterBoot.fltFix -match '\\.ps1\\z' -and (Test-Path -LiteralPath $doc.afterBoot.fltFix -PathType Leaf))) { Add-Fault 'afterBoot.fltFix is not an absolute .ps1 file that is there, with no quote, semicolon or %' }",
  "    }",
  "  }",
  "  # The grid (#91): checked here, and nothing opened from it. launch_sessions, a self-switch tool, opens its windows.",
  "  if (Test-Has $doc 'grid') {",
  "    if (-not (Test-Object $doc.grid)) { Add-Fault 'grid is not an object' }",
  "    else {",
  "      Test-Keys $doc.grid @('windows') 'grid'",
  "      $list = $doc.grid.windows",
  "      if (-not ($list -is [array] -and $list.Count -ge 1 -and $list.Count -le 16)) { Add-Fault 'grid.windows is not a list of 1 to 16 windows' }",
  "      else {",
  "        # Two window names that differ only in case are one here, as readPlacement reads them (New-NameSet).",
  "        $gridNames = New-NameSet",
  "        $gridSessions = New-NameSet",
  "        $at = 0",
  "        foreach ($w in $list) {",
  "          $here = 'grid.windows[' + $at + ']'",
  "          $at++",
  "          if (-not (Test-Object $w)) { Add-Fault ($here + ' is not an object'); continue }",
  "          Test-Keys $w @('window', 'rect', 'maximized', 'tabs') $here",
  "          if (-not (Test-WindowName $w.window)) { Add-Fault ($here + '.window is not a name Windows Terminal takes as one') }",
  "          elseif ($gridNames.ContainsKey($w.window)) { Add-Fault ($here + '.window names a window twice') }",
  "          else { $gridNames[$w.window] = $true }",
  "          if ((Test-Has $w 'rect') -and -not (Test-Rect $w.rect)) { Add-Fault ($here + ' has a rect that is not four whole numbers [x, y, width, height]: x and y within 32768, a width of 320 to 32768 and a height of 200 to 32768') }",
  "          Test-Maximized $w $here",
  "          if ((Test-Has $w 'rect') -and (Test-Has $w 'maximized')) { Add-Fault ($here + ' has both a rect and maximized: a grid window takes one of them') }",
  "          elseif (-not (Test-Has $w 'rect') -and -not (Test-Has $w 'maximized')) { Add-Fault ($here + ' has neither a rect nor maximized: a grid window takes one of them') }",
  "          if (Test-Has $w 'tabs') {",
  "            if (-not ($w.tabs -is [array] -and $w.tabs.Count -ge 1 -and $w.tabs.Count -le 16)) { Add-Fault ($here + '.tabs is not a list of 1 to 16 session names') }",
  "            else {",
  "              foreach ($t in $w.tabs) {",
  "                if (-not (Test-SessionName $t)) { Add-Fault ($here + '.tabs holds something that is not a session name (lowercase letters, digits and hyphens, as --name takes)') }",
  "                elseif ($gridSessions.ContainsKey($t)) { Add-Fault ($here + '.tabs names a session that a grid window names already') }",
  "                else { $gridSessions[$t] = $true }",
  "              }",
  "            }",
  "          }",
  "        }",
  "      }",
  "    }",
  "  }",
  "}",
  "",
  "# One element of wt's argument string, by Windows' quoting rules (CommandLineToArgvW): wrapped in double",
  "# quotes when it holds a space; refused when it holds a double quote, or would end a quoted element in a",
  "# backslash, which would escape the closing quote. wtArgument in the plugins' machine code.",
  "function ConvertTo-WtArgument($element) {",
  "  if ($element -eq '' -or $element.Contains('\"') -or $element.Contains(';') -or $element.Contains('%')) { Stop-Layout ('an argument for Windows Terminal is empty, or holds a double quote, a semicolon or a percent sign: ' + $element + '.') }",
  "  if ($element -notmatch '\\s') { return $element }",
  "  if ($element.EndsWith('\\')) { Stop-Layout ('an argument with a space ends in a backslash: ' + $element + '.') }",
  "  return '\"' + $element + '\"'",
  "}",
  "",
  "if ($Apply -and $WhatIf) { Stop-Layout 'give one of -Apply and -WhatIf.' }",
  "if (-not $env:LOCALAPPDATA -or -not $env:SystemRoot) { Stop-Layout '%LOCALAPPDATA% or %SystemRoot% is not set.' }",
  "$state = Join-Path $env:LOCALAPPDATA 'claude-self-tools'",
  "if (-not $Placement) { $Placement = Join-Path $state 'placement.json' }",
  "if (-not (Test-Path -LiteralPath $Placement -PathType Leaf)) { Stop-Layout ('there is no ' + $Placement + ': copy placement.example.json there, and edit it.') }",
  "$doc = $null",
  "try { $doc = [IO.File]::ReadAllText($Placement, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { Stop-Layout ($Placement + ' is not JSON.') }",
  "Get-PlacementFaults $doc",
  "if ($script:Errors.Count -gt 0) {",
  "  foreach ($e in $script:Errors) { Write-Host ('refused: ' + $e) }",
  "  Stop-Layout ($Placement + ' is not of its shape.')",
  "}",
  "",
  "$slotScript = Join-Path $state 'claude-slot.ps1'",
  "$powershell = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'",
  "if (-not (Test-WtFolder $slotScript)) { Stop-Layout ('the slot runner''s path holds a quote, a semicolon or a %: ' + $slotScript + '.') }",
  "if (-not (Test-WtFolder $powershell)) { Stop-Layout ('Windows PowerShell''s path holds a quote, a semicolon or a %: ' + $powershell + '.') }",
  "# The PowerShell each tab runs the slot runner in: READ_GROUP_POLICY and WINDOW_SHELL_RULE in the plugins' machine",
  "# code, line for line, written between the two marker lines below by scripts/embed-launch.mjs, never by hand. It reads",
  "# the launch shell order from $state, and leaves $windowShell $null when no PowerShell of the order can run a tab.",
  "$windowShell = $powershell",
  "# The interpreter rule begins.",
  "$policyRoots = @([Microsoft.Win32.Registry]::LocalMachine, [Microsoft.Win32.Registry]::CurrentUser)",
  "function Read-GroupPolicy($path, $core) {",
  "  foreach ($root in $policyRoots) {",
  "    $policy = 'Undefined'",
  "    $key = $null",
  "    try {",
  "      $key = $root.OpenSubKey($path)",
  "      if ($null -ne $key -and $core) { $defer = $key.GetValue('UseWindowsPowerShellPolicySetting'); if ($defer -is [int] -and $defer -eq 1) { $key.Dispose(); $key = $null; $key = $root.OpenSubKey('Software\\Policies\\Microsoft\\Windows\\PowerShell') } }",
  "      if ($null -ne $key) { $enable = '' + $key.GetValue('EnableScripts'); if ($enable -eq '0') { $policy = 'Restricted' } elseif ($enable -eq '1') { $named = '' + $key.GetValue('ExecutionPolicy'); if ($named -ne '') { $policy = $named } } }",
  "    } catch { $policy = 'Undefined' } finally { if ($null -ne $key) { try { $key.Dispose() } catch { } } }",
  "    if ($policy -ne 'Undefined') { return $policy }",
  "  }",
  "  return 'Undefined'",
  "}",
  "try { $pwsh = [Environment]::GetFolderPath('ProgramFiles').TrimEnd([char]92) + '\\PowerShell\\7\\pwsh.exe' } catch { $pwsh = $null }",
  "$pwshOk = $null -ne $pwsh -and $pwsh -cmatch '^[A-Za-z]:\\\\[A-Za-z0-9_ -]{1,64}\\\\PowerShell\\\\7\\\\pwsh\\.exe\\z' -and (Test-Path -LiteralPath $pwsh -PathType Leaf)",
  "if ($pwshOk) { try { $pwshOk = [Diagnostics.FileVersionInfo]::GetVersionInfo($pwsh).FileMajorPart -ge 7 } catch { $pwshOk = $false } }",
  "$shellOrder = @('pwsh7', 'powershell', 'cmd')",
  "$shellOrderFrom = 'the default order, as there is no launch-shells.json'",
  "$shellsDoc = $null",
  "try { if ($state -is [string] -and $state -ne '') { $shellsFile = $state.TrimEnd([char]92) + '\\launch-shells.json'; if ([IO.File]::Exists($shellsFile)) { $shellOrderFrom = 'the default order, as launch-shells.json is not of its shape'; $shellsDoc = [IO.File]::ReadAllText($shellsFile) | ConvertFrom-Json } } } catch { $shellsDoc = $null }",
  "function Test-ShellNumber($value) { return ($null -ne $value -and @('System.Int32', 'System.Int64', 'System.Decimal', 'System.Double', 'System.Numerics.BigInteger') -contains $value.GetType().FullName) }",
  "$shellsOk = $shellsDoc -is [Management.Automation.PSCustomObject]",
  "if ($shellsOk) { foreach ($shellsKey in @($shellsDoc.PSObject.Properties | ForEach-Object { $_.Name })) { if (@('v', 'order', 'at') -cnotcontains $shellsKey) { $shellsOk = $false } } }",
  "if ($shellsOk) { $shellsOk = (Test-ShellNumber $shellsDoc.v) -and [double]$shellsDoc.v -eq 1 -and ($null -eq $shellsDoc.PSObject.Properties['at'] -or (Test-ShellNumber $shellsDoc.at)) -and $shellsDoc.order -is [array] -and $shellsDoc.order.Count -ge 1 -and $shellsDoc.order.Count -le 3 }",
  "if ($shellsOk) { $shellsSeen = @(); foreach ($shellsName in $shellsDoc.order) { if ($shellsName -isnot [string] -or @('pwsh7', 'powershell', 'cmd') -cnotcontains $shellsName -or $shellsSeen -ccontains $shellsName) { $shellsOk = $false } else { $shellsSeen += $shellsName } } }",
  "if ($shellsOk) { $shellOrder = @($shellsDoc.order); $shellOrderFrom = 'launch-shells.json' }",
  "$shellPowershell = $windowShell",
  "$windowShell = $null",
  "$windowHost = $null",
  "$pwshPolicy = $null",
  "$windowsPolicy = $null",
  "$cmdBefore = $false",
  "$shellPassed = @()",
  "foreach ($shellName in $shellOrder) {",
  "  if ($null -ne $windowHost) { break }",
  "  if ($shellName -ceq 'cmd') { $cmdBefore = $true }",
  "  elseif ($shellName -ceq 'pwsh7' -and -not $pwshOk) { $shellPassed += 'pwsh7: PowerShell 7 is not at its standard path, of version 7 or later' }",
  "  elseif ($shellName -ceq 'pwsh7') {",
  "    $pwshPolicy = Read-GroupPolicy 'Software\\Policies\\Microsoft\\PowerShellCore' $true",
  "    if ($pwshPolicy -eq 'AllSigned' -or $pwshPolicy -eq 'Restricted') { $shellPassed += ('pwsh7: its Group Policy execution policy is ' + $pwshPolicy + ', which runs no unsigned script file') }",
  "    else { $windowHost = 'pwsh7'; $windowShell = $pwsh }",
  "  }",
  "  elseif ($shellName -ceq 'powershell') {",
  "    $windowsPolicy = Read-GroupPolicy 'Software\\Policies\\Microsoft\\Windows\\PowerShell' $false",
  "    if ($windowsPolicy -eq 'AllSigned' -or $windowsPolicy -eq 'Restricted') { $shellPassed += ('powershell: its Group Policy execution policy is ' + $windowsPolicy + ', which runs no unsigned script file') }",
  "    else { $windowHost = 'powershell'; $windowShell = $shellPowershell }",
  "  }",
  "}",
  "$pwshOk = $windowHost -ceq 'pwsh7'",
  "# The interpreter rule ends.",
  "$shell = $windowShell",
  "if ($null -eq $shell) { Stop-Layout ('no PowerShell in the launch order (' + ($shellOrder -join ', ') + '; ' + $shellOrderFrom + ') can run a tab''s slot runner here: ' + ((@($shellPassed) + @('cmd: a tab runs the slot runner, which is PowerShell')) -join '; ') + '. Put pwsh7 or powershell in the order (self-switch''s launch_shell), or allow its script files.') }",
  "# By its full path: a bare name would search the current folder too.",
  "$wtExe = Join-Path $env:LOCALAPPDATA 'Microsoft\\WindowsApps\\wt.exe'",
  "",
  "# Every tab's stamp and wt string, in order.",
  "$commands = New-Object System.Collections.ArrayList",
  "foreach ($w in $doc.layout) {",
  "  $first = $true",
  "  foreach ($tab in $w.tabs) {",
  "    $folder = $w.folder",
  "    if ($folder.Length -gt 3) { $folder = $folder.TrimEnd([char]92) }",
  "    $elements = @('-w', $w.window)",
  "    if ($first -and $w.maximized -eq $true) { $elements += @('-M') }",
  "    # Checked whole above, however the JSON wrote them (100.0, 1e2): written to wt as whole numbers, as wtTabLine writes them.",
  "    if ($first -and $null -ne $w.pos) { $elements += @('--pos', ('{0},{1}' -f [long][double]$w.pos[0], [long][double]$w.pos[1])) }",
  "    if ($first -and $null -ne $w.size) { $elements += @('--size', ('{0},{1}' -f [long][double]$w.size[0], [long][double]$w.size[1])) }",
  "    $elements += @('nt', '--title', $tab, '--suppressApplicationTitle', '-d', $folder, '--', $shell, '-NoExit', '-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', $slotScript, '-Idle')",
  "    $line = (@($elements | ForEach-Object { ConvertTo-WtArgument $_ }) -join ' ')",
  "    [void]$commands.Add([ordered]@{ window = $w.window; tab = $tab; line = $line })",
  "    $first = $false",
  "  }",
  "}",
  "",
  "if (-not $Apply) {",
  "  Write-Host ('claude-layout: -WhatIf, the default: ' + $commands.Count + ' tabs from ' + $Placement + ', nothing is run. -Apply runs these.')",
  "  Write-Host ('claude-layout: each tab runs the slot runner in ' + $shell)",
  "  if ((Get-Sha256 $slotScript) -cne $SlotSha) { Write-Host ('note: the slot runner is not at ' + $slotScript + ' with the SHA-256 this release ships; -Apply refuses until it is.') }",
  "  foreach ($c in $commands) { Write-Host ('[' + $c.window + ' / ' + $c.tab + '] wt.exe ' + $c.line) }",
  "  exit 0",
  "}",
  "",
  "# The slot runner, by its pinned place and hash, before anything opens.",
  "if ((Get-Sha256 $slotScript) -cne $SlotSha) { Stop-Layout ('the slot runner is not at ' + $slotScript + ' with the SHA-256 this release ships: copy it there, unchanged.') }",
  "$terminal = $null",
  "try {",
  "  $found = @(Get-AppxPackage -Name 'Microsoft.WindowsTerminal*' | ForEach-Object { [version]$_.Version } | Sort-Object -Descending)",
  "  if ($found.Count -gt 0) { $terminal = $found[0] }",
  "} catch { $terminal = $null }",
  "if ($null -eq $terminal -or $terminal -lt [version]'1.19') { Stop-Layout 'Windows Terminal of 1.19 or later is not installed: a tab''s stamp needs it to forward the environment.' }",
  "if (-not (Test-Path -LiteralPath $wtExe -PathType Leaf)) { Stop-Layout ('Windows Terminal is not at ' + $wtExe + ', where this script runs it from.') }",
  "",
  "Write-Host ('claude-layout: each tab runs the slot runner in ' + $shell)",
  "foreach ($c in $commands) {",
  "  $env:CLAUDE_SELF_TOOLS_WT_WINDOW = $c.window",
  "  $env:CLAUDE_SELF_TOOLS_WT_TAB = $c.tab",
  "  Write-Host ('[' + $c.window + ' / ' + $c.tab + '] wt.exe ' + $c.line)",
  "  Start-Process $wtExe -ArgumentList $c.line",
  "  Start-Sleep -Seconds 2",
  "}",
  "exit 0",
  "",
].join('\n')

/** claude-slot.ps1 as this release ships it, byte for byte (ASCII, LF line ends): the copy self-switch places in the state folder at each start (placeShippedScripts), checked against SLOT_SCRIPT_SHA256. scripts/slot-runner.test.mjs holds it equal to plugins/self-switch/slot/claude-slot.ps1; after an edit to the script, run `node scripts/embed-launch.mjs`. */
export const SLOT_SCRIPT_TEXT = [
  "# claude-slot.ps1: a Windows Terminal pane that runs Claude Code, and runs it again here when told to.",
  "#",
  "# Part of self-switch (claude-code-self-tools, plugins/self-switch/slot/claude-slot.ps1). Slot runner",
  "# version 4. Copy it, unchanged, to %LOCALAPPDATA%\\claude-self-tools\\claude-slot.ps1, and give a Windows",
  "# Terminal profile this command line (the layout script, claude-layout.ps1, makes such tabs too):",
  "#",
  "#   powershell.exe -NoExit -NoProfile -ExecutionPolicy RemoteSigned -File \"%LOCALAPPDATA%\\claude-self-tools\\claude-slot.ps1\" -Idle",
  "#",
  "# or the same line with PowerShell 7 at its standard path, \"%ProgramFiles%\\PowerShell\\7\\pwsh.exe\", in place of",
  "# powershell.exe: the plugins use a slot in either, and in no other pwsh.exe. The tabs a launch or the layout script",
  "# opens run in PowerShell 7 there when its Group Policy execution policy runs an unsigned script file, else in Windows",
  "# PowerShell 5.1.",
  "#",
  "# -Idle starts in the waiting loop: Enter starts a session here, so opening the tab starts nothing.",
  "# Without -Idle, it starts claude at once. -ExecutionPolicy RemoteSigned lets this unsigned local script",
  "# run where the policy is Restricted, Windows' default; claude-launch.ps1 clears it again before claude",
  "# starts, so claude and every PowerShell it starts get the machine's own policy.",
  "#",
  "# self-switch, self-restart and the coordinator use a pane as a slot only when the script it runs has the",
  "# SHA-256 they ship, so a copy that was edited is never used as one: that pane then works as a plain pane",
  "# does. After copying a new version, restart the slot panes: a pane keeps running the script it started with.",
  "#",
  "# Every claude it starts goes through claude-launch.ps1, and only the copy a launch put at its hash's own",
  "# name in the same folder, claude-launch-<the first 8 hex digits of its SHA-256>.ps1. A record's `launcher`",
  "# field, or -Launcher for a tab, names that SHA-256, from the plugin's pin; the runner reads the file's",
  "# hash again right before it runs it. A field missing, or a file with another hash, starts nothing and",
  "# says what to do. So a new launcher needs no new runner, and no pane needs a restart for one. Enter has",
  "# no record to name one: it runs the highest version among the copies there whose SHA-256 begins with the",
  "# digits in their name. It never runs claude-launch.ps1 itself: that copy is yours, to run by hand. It",
  "# holds no launch environment of its own: the launcher applies it.",
  "#",
  "# What it does:",
  "# - It keeps a beacon, %LOCALAPPDATA%\\claude-self-tools\\slots\\<pid>-<created>.state.json: idle or running,",
  "#   since when, the window and tab it was stamped with (CLAUDE_SELF_TOOLS_WT_WINDOW, _TAB, each checked,",
  "#   else left out), its config folder, which claude it runs, and the SHA-256 this process started from, which",
  "#   tells a launch what it really runs. It says running from before a tab's wait, so no launch takes it for idle. Written at its start, at each claude",
  "#   start and each time it goes idle. A launch of another session uses a slot only when it says idle.",
  "# - With -Start <uuid> -Name <name> -Claim launch:<uuid> -Launcher <sha256> (a tab a launch opened): the claim",
  "#   lock on that id must name that launch's own -Claim, so a later launch that took it over turns this tab",
  "#   away; console input pending refuses it, or claude would read it as its prompt; the id must be new on this machine, and its floor and cap below must hold; then",
  "#   claude --session-id <uuid> --name <name> here.",
  "# - With -Resume <uuid> [-Name <name>] -Claim launch:<uuid> -Launcher <sha256> (a tab a launch opened): the same claim and input; this folder must be that conversation's",
  "#   own (its project holds its transcript); no running Claude Code holds it (read right then), and, given",
  "#   a left record's stat (-LeftSize and -LeftMtime, or -LeftExitAt), its transcript is unchanged since; its",
  "#   floor and cap; then claude --resume <uuid> here, with --name <name> when -Name gives one. -WaitFor <pid>-<created> first waits for that process to",
  "#   exit, as long as this tab's claim holds (read at every look). -ConfigDirs \"<folder>|<folder>\" names other config folders the look reads.",
  "# - With -Place r<x>,<y>,<width>,<height> as well (#91: the first tab of a new window of placement.json's grid), it",
  "#   first places its own window there, before anything else that waits: PLACE_CS in the plugins' machine code, byte",
  "#   for byte ($PlaceCs), which finds its window from this process's own console and moves it only when that Windows",
  "#   Terminal window holds this console alone (a tab joining a window with other tabs places nothing). Its only inputs",
  "#   are those four whole numbers, checked here as a rect is (x and y within 32768, 320 to 32768 wide, 200 to 32768",
  "#   tall). Then it sets one of the two events its launch alone made for its -Claim (placed, or not: it says why here),",
  "#   so the launch's next tab for that window comes after the place. A failure is said here, and the tab goes on.",
  "# - With -Prompt as well (#91): its launch wrote a first prompt to prompts\\<the uuid of -Claim>.txt beside this",
  "#   script; it hands that file to claude-launch.ps1 -PromptFile, which reads and checks it, and deletes it once claude",
  "#   has ended, or when this tab refuses (its checks, or a launcher of another hash). The path is built from -Claim,",
  "#   never read off the command line.",
  "# - With -RemoteControl <name> as well: Remote Control on, under that name (a session name: lowercase letters,",
  "#   digits and hyphens), from the first connect; it hands claude-launch.ps1 -RemoteControl <name>.",
  "# - When Claude Code exits, it looks for the record a switch, a restart or a launch left for this pane:",
  "#   slots\\<pid>-<created>.next.json, where <pid> is this script's process id and <created> its creation",
  "#   time (a FILETIME), so a record names one run of one pane. It deletes the record before anything else,",
  "#   so a record is used once.",
  "# - You win: a record that arrives while console input is pending, or in the same poll as a key, is",
  "#   refused, deleted and said, and Enter still starts a session here.",
  "# - A record is honoured only when it is at most 120 seconds old, names an id (a UUID), a launcher by its",
  "#   SHA-256 and an existing folder with no quote or semicolon, and the claim lock on that id names this slot. A `resume` record's",
  "#   folder must be the conversation's own, no running Claude Code holds the conversation, and with a left",
  "#   record's stat its transcript is unchanged since; then claude --resume <id> in that folder, with --name <name>",
  "#   when the record names one (a session name). A `start`",
  "#   record names a name too, and its id must be new on this machine; then",
  "#   claude --session-id <id> --name <name> in that folder. A record's `rc`, when it has one, is a session",
  "#   name, and Remote Control comes on under it from the first connect (claude-launch.ps1 -RemoteControl <name>).",
  "# - Its own floor and cap, whatever a record or an argument says: before a start, or a -Resume, free",
  "#   memory of at least limits.minFreeGb (default 5) and fewer Claude Codes running than",
  "#   limits.maxSessions (default 12), from placement.json beside this script; before a `resume` record",
  "#   (a switch, which replaces a process), the cap only.",
  "# - A refusal is printed here, with the line to run by hand, and the claim it holds is given back, so the",
  "#   conversation doesn't read as held for 15 minutes on nothing. The launcher refusing (its exit 2), ending",
  "#   non-zero or throwing gives a tab's claim back too, and says that line. A record's only on a throw, saying",
  "#   it too: a session that ran in this pane and restarted holds that same claim, and its record, waiting",
  "#   here, needs it.",
  "# - With no record it waits: Enter starts a new Claude Code here, and a record that arrives meanwhile is",
  "#   honoured (it looks every 200 ms). Ctrl+C leaves the slot, at a PowerShell prompt.",
  "#",
  "# It passes claude no other argument but --name <name> and --remote-control <name>, when a record or its own",
  "# arguments name them: no permission flag of any kind. A resumed session starts in the mode a new session would.",
  "",
  "param([switch]$Idle, [string]$Start, [string]$Name, [string]$Resume, [string]$WaitFor, [string]$ConfigDirs, [string]$LeftSize, [string]$LeftMtime, [string]$LeftExitAt, [string]$Launcher, [string]$Claim, [string]$Place, [switch]$Prompt, [string]$RemoteControl)",
  "",
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  "# Windows PowerShell 5.1's own module folders, in 5.1 alone (PSMODULEPATH_RESET in the plugins' machine code): in a",
  "# tab whose environment puts PowerShell 7's first, 5.1 loads 7's modules and loses cmdlets; in 7 they would load",
  "# 5.1's copies of 7's own modules.",
  "if ($PSVersionTable.PSEdition -ne 'Core') { $env:PSModulePath = @(([Environment]::GetFolderPath(\"MyDocuments\") + \"\\WindowsPowerShell\\Modules\"), ([Environment]::GetFolderPath(\"ProgramFiles\") + \"\\WindowsPowerShell\\Modules\"), ([Environment]::GetFolderPath(\"System\") + \"\\WindowsPowerShell\\v1.0\\Modules\")) -join \";\" }",
  "",
  "$SessionId = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\z'",
  "$AreaName = '^[a-z0-9][a-z0-9-]{0,39}\\z'",
  "$ProcessRef = '^\\d{1,10}-\\d{1,20}\\z'",
  "$Whole = '^\\d{1,16}\\z'",
  "$Sha256 = '^[0-9a-f]{64}\\z'",
  "$LaunchClaim = '^launch:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\z'",
  "$MaxAgeMs = 120000",
  "$WaitSeconds = 600",
  "$DefaultMinFreeGb = 5",
  "$DefaultMaxSessions = 12",
  "# A tab's own window's place (#91): -Place's shape, the events its launch made (PLACE_SIGNAL_PREFIX in the plugins'",
  "# machine code), and the C# that places it (PLACE_CS, written here by scripts/embed-launch.mjs, never by hand).",
  "$PlaceArg = '^r(-?[0-9]{1,5}),(-?[0-9]{1,5}),([0-9]{1,5}),([0-9]{1,5})\\z'",
  "$PlacedSignal = 'Local\\claude-self-tools-placed-'",
  "$UnplacedSignal = 'Local\\claude-self-tools-unplaced-'",
  "$PlaceCs = 'using System; using System.Runtime.InteropServices; using System.Text; public static class ClaudeSelfToolsPlace { [StructLayout(LayoutKind.Sequential)] public struct Box { public int Left; public int Top; public int Right; public int Bottom; } [StructLayout(LayoutKind.Sequential)] public struct MonitorInfo { public uint Size; public Box Whole; public Box Work; public uint Flags; } [DllImport(\"kernel32.dll\")] static extern IntPtr GetConsoleWindow(); [DllImport(\"user32.dll\")] static extern IntPtr GetWindow(IntPtr window, uint relation); [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int size); [DllImport(\"user32.dll\")] static extern bool IsIconic(IntPtr window); [DllImport(\"user32.dll\")] static extern bool IsZoomed(IntPtr window); [DllImport(\"user32.dll\")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context); [DllImport(\"user32.dll\")] static extern IntPtr MonitorFromRect(ref Box rect, uint fallback); [DllImport(\"user32.dll\")] static extern bool GetMonitorInfoW(IntPtr monitor, ref MonitorInfo info); [DllImport(\"user32.dll\", SetLastError = true)] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags); [DllImport(\"user32.dll\")] static extern bool ShowWindowAsync(IntPtr window, int show); public delegate bool EachWindow(IntPtr found, IntPtr data); [DllImport(\"user32.dll\")] static extern bool EnumWindows(EachWindow each, IntPtr data); [DllImport(\"user32.dll\")] static extern bool GetWindowRect(IntPtr window, out Box box); [DllImport(\"dwmapi.dll\")] static extern int DwmGetWindowAttribute(IntPtr window, uint attribute, out Box value, int size); static string ClassOf(IntPtr window) { StringBuilder name = new StringBuilder(256); return GetClassNameW(window, name, name.Capacity) > 0 ? name.ToString() : \"\"; } static bool Same(IntPtr a, IntPtr b) { return (a.ToInt64() & 0xffffffffL) == (b.ToInt64() & 0xffffffffL); } public static int Hosted(IntPtr window, IntPtr console) { int count = 0; bool seen = false; EachWindow each = delegate(IntPtr found, IntPtr data) { if (ClassOf(found) == \"PseudoConsoleWindow\" && Same(GetWindow(found, 4), window)) { count++; if (Same(found, console)) seen = true; } return true; }; bool listed = EnumWindows(each, IntPtr.Zero); GC.KeepAlive(each); if (!listed) return -1; return seen ? count : -1; } static int Side(int d) { return d >= 2 && d <= 64 ? d : 0; } public static int[] Overhang(int left, int top, int right, int bottom, int frameLeft, int frameTop, int frameRight, int frameBottom) { return new int[] { Side(frameLeft - left), Side(right - frameRight), Side(bottom - frameBottom) }; } public static int[] BorderOf(IntPtr window) { Box rect; Box frame; if (!GetWindowRect(window, out rect) || DwmGetWindowAttribute(window, 9, out frame, Marshal.SizeOf(typeof(Box))) != 0) return new int[] { 0, 0, 0 }; return Overhang(rect.Left, rect.Top, rect.Right, rect.Bottom, frame.Left, frame.Top, frame.Right, frame.Bottom); } public static int[] Clamp(int x, int y, int width, int height, int left, int top, int right, int bottom, int borderLeft, int borderRight, int borderBottom) { left = left - borderLeft; right = right + borderRight; bottom = bottom + borderBottom; int w = Math.Min(width, right - left); int h = Math.Min(height, bottom - top); return new int[] { Math.Max(left, Math.Min(x, right - w)), Math.Max(top, Math.Min(y, bottom - h)), w, h }; } public static string Place(int x, int y, int width, int height, bool hasRect, bool maximized) { IntPtr console = GetConsoleWindow(); if (console == IntPtr.Zero) return \"it has no console window\"; string kind = ClassOf(console); IntPtr own = IntPtr.Zero; if (kind == \"ConsoleWindowClass\") own = console; else if (kind == \"PseudoConsoleWindow\") { own = GetWindow(console, 4); if (own == IntPtr.Zero || ClassOf(own) != \"CASCADIA_HOSTING_WINDOW_CLASS\") return \"its console is a pseudoconsole that no Windows Terminal window owns\"; int hosted = Hosted(own, console); if (hosted != 1) return \"its Windows Terminal window holds other tabs or panes, or its own console could not be counted among them (\" + hosted + \"), so it is left where it is\"; } else return \"its console window is of class \" + kind + \", neither the classic console nor Windows Terminal\"; if (!hasRect && maximized && IsZoomed(own) && !IsIconic(own)) return \"placed\"; if (IsIconic(own) || IsZoomed(own)) return \"it opened minimized or maximized, so it is left as it is\"; IntPtr before = SetThreadDpiAwarenessContext(new IntPtr(-4)); if (before == IntPtr.Zero) return \"per-monitor DPI awareness could not be set for its thread\"; try { if (hasRect) { Box asked = new Box(); asked.Left = x; asked.Top = y; asked.Right = x + width; asked.Bottom = y + height; MonitorInfo info = new MonitorInfo(); info.Size = (uint)Marshal.SizeOf(typeof(MonitorInfo)); IntPtr monitor = MonitorFromRect(ref asked, 2); if (monitor == IntPtr.Zero || !GetMonitorInfoW(monitor, ref info)) return \"the monitor for its rectangle could not be read\"; int[] border = BorderOf(own); int[] at = Clamp(x, y, width, height, info.Work.Left, info.Work.Top, info.Work.Right, info.Work.Bottom, border[0], border[1], border[2]); if (!SetWindowPos(own, IntPtr.Zero, at[0], at[1], at[2], at[3], 0x4214)) return \"SetWindowPos failed with error \" + Marshal.GetLastWin32Error(); } if (maximized && !ShowWindowAsync(own, 3)) return \"it could not be maximized\"; return \"placed\"; } finally { SetThreadDpiAwarenessContext(before); } } }'",
  "",
  "# This slot's id: its process id and creation time, as the probe reads them.",
  "$me = Get-CimInstance -ClassName Win32_Process -Filter \"ProcessId = $PID\" -Property ProcessId, CreationDate",
  "$slotId = '{0}-{1}' -f $PID, $me.CreationDate.ToFileTimeUtc()",
  "$state = Join-Path $env:LOCALAPPDATA 'claude-self-tools'",
  "$recordPath = Join-Path $state ('slots\\' + $slotId + '.next.json')",
  "$beaconPath = Join-Path $state ('slots\\' + $slotId + '.state.json')",
  "$placementPath = Join-Path $state 'placement.json'",
  "# The copy kept for you to run by hand: only ever named in a line printed for you. This script never runs it.",
  "$handCopy = Join-Path $state 'claude-launch.ps1'",
  "# This runner's own config folder: the one the claude it starts uses.",
  "$own = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME '.claude' }",
  "",
  "# The stamps a layout or an overflow tab carries: each checked, a bad one dropped.",
  "$stampWindow = $env:CLAUDE_SELF_TOOLS_WT_WINDOW",
  "if ($stampWindow -cnotmatch '^[A-Za-z0-9_-]{1,40}\\z' -or $stampWindow -match '^-?\\d+\\z' -or $stampWindow -match '^(new|last|_quake)\\z') { $stampWindow = $null }",
  "$stampTab = $env:CLAUDE_SELF_TOOLS_WT_TAB",
  "if ($stampTab -cnotmatch '^[A-Za-z0-9 ._-]{1,40}\\z') { $stampTab = $null }",
  "",
  "function Get-Sha256($path) {",
  "  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $null }",
  "  if ([IO.FileInfo]::new($path).Length -gt 65536) { return $null }",
  "  $hasher = [Security.Cryptography.SHA256]::Create()",
  "  try { return [BitConverter]::ToString($hasher.ComputeHash([IO.File]::ReadAllBytes($path))).Replace(\"-\", \"\").ToLowerInvariant() } finally { $hasher.Dispose() }",
  "}",
  "",
  "# Whether the process waited for has gone, by asking it (Test-Gone), and the wait for it by its handle (Wait-Gone):",
  "# TEST_GONE in the plugins' machine code, line for line. An exit code reads set tens of milliseconds before a process",
  "# is signaled and dropped from the table, so Wait-Process alone can return with it still listed.",
  "function Test-Gone($processId, $created) {",
  "  $h = $null",
  "  try { $h = [Diagnostics.Process]::GetProcessById([int]$processId); $other = $false; if ($created -and \"$created\" -ne \"0\") { try { $other = [math]::Abs($h.StartTime.ToFileTimeUtc() - [long]$created) -gt 10000 } catch { $other = $false } }; if ($other) { return $true }; return $h.HasExited }",
  "  catch { return ($_.Exception -is [ArgumentException] -or $_.Exception.InnerException -is [ArgumentException]) }",
  "  finally { if ($null -ne $h) { $h.Dispose() } }",
  "}",
  "function Wait-Gone($processId, $created, $seconds) {",
  "  $h = $null",
  "  try { $h = [Diagnostics.Process]::GetProcessById([int]$processId); $same = $true; if ($created -and \"$created\" -ne \"0\") { try { $same = [math]::Abs($h.StartTime.ToFileTimeUtc() - [long]$created) -le 10000 } catch { $same = $true } }; if ($same) { [void]$h.WaitForExit([int]$seconds * 1000) } } catch { } finally { if ($null -ne $h) { $h.Dispose() } }",
  "  return (Test-Gone $processId $created)",
  "}",
  "",
  "# The record of a refusal, for whoever comes looking: this tab may be the only place it is said, and nobody may be",
  "# watching it (a refused restart otherwise tells no one). <state>\\refused\\<conversation>.json: the coordinator",
  "# reads it; a person, by hand. Whole, and it never throws.",
  "function Write-Refused($id, $by, $kind, $folder, $said) {",
  "  try {",
  "    $final = Join-Path $state ('refused\\' + $id + '.json')",
  "    $text = [ordered]@{ v = 1; id = $id; kind = $kind; by = $by; at = [string][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); folder = [string]$folder; why = [string]$said } | ConvertTo-Json -Compress",
  "    $temp = $final + '.' + [guid]::NewGuid().ToString() + '.tmp'",
  "    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($final))",
  "    [IO.File]::WriteAllText($temp, $text)",
  "    try { if ([IO.File]::Exists($final)) { [IO.File]::Replace($temp, $final, [NullString]::Value) } else { [IO.File]::Move($temp, $final) } }",
  "    catch { [IO.File]::Delete($temp); throw }",
  "  } catch { }",
  "}",
  "",
  "function Test-Exited($p) { $h = $null; try { $h = [Diagnostics.Process]::GetProcessById([int]$p.ProcessId); return $h.HasExited } catch { return ($_.Exception -is [ArgumentException] -or $_.Exception.InnerException -is [ArgumentException]) } finally { if ($null -ne $h) { $h.Dispose() } } }",
  "",
  "# What this process runs: the file as it starts, once. A newer copy over it later changes nothing here.",
  "$ownSha = $null",
  "try { $ownSha = Get-Sha256 $PSCommandPath } catch { $ownSha = $null }",
  "",
  "# The claude claude-launch.ps1 finds, for the beacon: its first choice, else the first on PATH.",
  "function Get-ClaudePath {",
  "  try {",
  "    if ($env:USERPROFILE) {",
  "      $pinned = Join-Path $env:USERPROFILE '.local\\bin\\claude.exe'",
  "      if (Test-Path -LiteralPath $pinned -PathType Leaf) { return $pinned }",
  "    }",
  "    $found = @(Get-Command -Name 'claude' -CommandType Application -ErrorAction SilentlyContinue)",
  "    if ($found.Count -gt 0) { return $found[0].Source }",
  "  } catch { }",
  "  return $null",
  "}",
  "",
  "# The beacon, written whole. One that can't be written is no reason to stop: a slot with no beacon is",
  "# never picked for a launch.",
  "function Write-Beacon($now) {",
  "  try {",
  "    $beacon = [ordered]@{ v = 1; state = $now; since = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); configDir = $own }",
  "    if ($null -ne $stampWindow) { $beacon['window'] = $stampWindow }",
  "    if ($null -ne $stampTab) { $beacon['tab'] = $stampTab }",
  "    $used = Get-ClaudePath",
  "    if ($null -ne $used) { $beacon['claude'] = $used }",
  "    if ($null -ne $ownSha) { $beacon['sha256'] = $ownSha }",
  "    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($beaconPath))",
  "    $temp = $beaconPath + '.' + [guid]::NewGuid().ToString('N') + '.tmp'",
  "    [IO.File]::WriteAllText($temp, ($beacon | ConvertTo-Json -Compress))",
  "    try { if ([IO.File]::Exists($beaconPath)) { [IO.File]::Replace($temp, $beaconPath, [NullString]::Value) } else { [IO.File]::Move($temp, $beaconPath) } }",
  "    catch { [IO.File]::Delete($temp); throw }",
  "  } catch { }",
  "}",
  "",
  "# An absolute folder of the shape the plugins take (isSafeFolder in their machine code): a drive, a",
  "# colon and a backslash first; at most 240 characters; no quote of any kind, control character,",
  "# < > | ? * or /, and no second colon; no '.' or '..' part, no empty part but a last one, and no part",
  "# with spaces at either end.",
  "function Test-Shape($path) {",
  "  if ($path -isnot [string] -or $path.Length -lt 3 -or $path.Length -gt 240) { return $false }",
  "  if ($path -cnotmatch '^[A-Za-z]:\\\\' -or $path -match '[\\x00-\\x1f\\x7f-\\x9f\\x22\\x27\\u2018-\\u201e<>|?*/]' -or $path.IndexOf(':', 2) -ge 0) { return $false }",
  "  $parts = $path.Substring(3).Split('\\')",
  "  for ($i = 0; $i -lt $parts.Count; $i++) {",
  "    if ($parts[$i] -eq '') { if ($i -ne $parts.Count - 1) { return $false } }",
  "    elseif ($parts[$i] -eq '.' -or $parts[$i] -eq '..' -or $parts[$i] -match '^[\\s\\ufeff]|[\\s\\ufeff]$') { return $false }",
  "  }",
  "  return $true",
  "}",
  "",
  "# A folder a launch takes: of that shape, with no ';', and there.",
  "function Test-Folder($path) { return ((Test-Shape $path) -and $path.IndexOf(';') -lt 0 -and (Test-Path -LiteralPath $path -PathType Container)) }",
  "",
  "# Whether a running Claude Code holds conversation $id now: $null when none does, else why. RECHECK in",
  "# the plugins' machine code, line for line: the session registries of $configDirs and every process's",
  "# command line, read again. Anything it can't read counts as held.",
  "function Get-Live($id, $configDirs) {",
  "  try {",
  "    $live = $null",
  "    function Test-Exited($p) { $h = $null; try { $h = [Diagnostics.Process]::GetProcessById([int]$p.ProcessId); return $h.HasExited } catch { return ($_.Exception -is [ArgumentException] -or $_.Exception.InnerException -is [ArgumentException]) } finally { if ($null -ne $h) { $h.Dispose() } } }",
  "    $procs = @{}",
  "    foreach ($p in (Get-CimInstance -ClassName Win32_Process -Property ProcessId, Name, CreationDate, CommandLine)) { $procs[[int]$p.ProcessId] = $p }",
  "    $snapshotFt = [DateTime]::UtcNow.ToFileTimeUtc()",
  "    $elsewhere = @{}",
  "    foreach ($dir in $configDirs) {",
  "      $reg = Join-Path $dir \"sessions\"",
  "      if ($null -ne $live -or -not (Test-Path -LiteralPath $reg -PathType Container)) { continue }",
  "      foreach ($f in @(Get-ChildItem -LiteralPath $reg -Filter \"*.json\" -File -Force)) {",
  "        $p = $null",
  "        if ($f.BaseName -match \"^\\d{1,10}\\z\") { $p = $procs[[int]$f.BaseName] }",
  "        if ($null -eq $p -or $p.Name -ne \"claude.exe\") { continue }",
  "        if (Test-Exited $p) { continue }",
  "        $e = $null",
  "        for ($try = 1; $try -le 3 -and $null -eq $e; $try++) {",
  "          try { $e = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $e = $null }",
  "          if ($null -ne $e -and ($e.sessionId -isnot [string] -or $null -eq $e.procStart)) { $e = $null }",
  "          if ($null -eq $e -and $try -lt 3) { Start-Sleep -Milliseconds 250 }",
  "        }",
  "        if ($null -eq $e) { $live = \"whether it is open elsewhere is unknown: the registry file of Claude Code $($f.BaseName) could not be read, three times, or has another shape\"; break }",
  "        $near = $false",
  "        try { $near = [math]::Abs([double]$p.CreationDate.ToFileTimeUtc() - [double]$e.procStart) -le 10000 } catch { $near = $false }",
  "        if ($e.sessionId -eq $id) {",
  "          if ($near) { $live = \"it is open elsewhere: Claude Code $($f.BaseName) holds it (L1)\" } else { $live = \"it may be open elsewhere: the registry file of running Claude Code $($f.BaseName) names it, though its procStart is not that process start time (a stale file, or a format this check does not know)\" }",
  "          break",
  "        }",
  "        $named = $false",
  "        foreach ($prop in $e.PSObject.Properties) { if ($prop.Name -cne \"sessionId\" -and $prop.Name -cne \"cwd\" -and $prop.Name -cne \"name\" -and \"$(ConvertTo-Json -InputObject $prop.Value -Compress -Depth 8)\".IndexOf($id, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $named = $true } }",
  "        if ($named) { $live = \"it may be open elsewhere: the registry file of running Claude Code $($f.BaseName) names it outside its sessionId\"; break }",
  "        $pidOk = $false",
  "        try { $pidOk = [long]$e.pid -eq [long]$p.ProcessId } catch { $pidOk = $false }",
  "        if ($near -and $pidOk -and ($snapshotFt - [long]$p.CreationDate.ToFileTimeUtc()) -gt 600000000 -and $e.sessionId -match \"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\z\") { $elsewhere[[int]$p.ProcessId] = $true }",
  "      }",
  "    }",
  "    if ($null -eq $live) { foreach ($p in $procs.Values) { if ($null -eq $live -and $p.ProcessId -ne $PID -and -not $elsewhere.ContainsKey([int]$p.ProcessId) -and \"$($p.CommandLine)\" -match \"(^|[\\s\\x22])(--resume|--session-id|-r)(\\s+|=)[\\x22\\x27]?$id\" -and -not (Test-Exited $p)) { $live = \"it is open elsewhere: process $($p.ProcessId) names it on its command line (L2)\" } } }",
  "  } catch { $live = 'whether it is open elsewhere is unknown: the registry or the process table could not be read (' + $_.Exception.Message + ')' }",
  "  return $live",
  "}",
  "",
  "# Whether conversation $id's transcript changed since its left record's stat: $null when it didn't,",
  "# else why. LEFT_RECHECK in the plugins' machine code, line for line, after Get-Live found nothing.",
  "# Anything it can't read counts as changed.",
  "function Test-Left($id, $configDirs, $leftSize, $leftMtime, $leftExitAt) {",
  "  $live = $null",
  "  try {",
  "    if ($null -eq $live) {",
  "      $seen = @(foreach ($dir in $configDirs) { $projects = Join-Path $dir \"projects\"; if (Test-Path -LiteralPath $projects -PathType Container) { foreach ($d in @(Get-ChildItem -LiteralPath $projects -Directory -Force)) { $tx = Join-Path $d.FullName ($id + \".jsonl\"); if (Test-Path -LiteralPath $tx -PathType Leaf) { Get-Item -LiteralPath $tx -Force } } } })",
  "      if ($seen.Count -ne 1) { $live = \"its transcript is not one file on this machine now (\" + $seen.Count + \" found), so whether it changed since it was left is unknown\" }",
  "      elseif ($null -ne $leftExitAt) { if (([DateTimeOffset]$seen[0].LastWriteTimeUtc).ToUnixTimeMilliseconds() -gt ([long]$leftExitAt + 10000)) { $live = \"its transcript was written after it was left (another process may have resumed it)\" } }",
  "      elseif ([long]$seen[0].Length -ne [long]$leftSize -or ([DateTimeOffset]$seen[0].LastWriteTimeUtc).ToUnixTimeMilliseconds() -ne [long]$leftMtime) { $live = \"its transcript changed since it was left (another process may have resumed it)\" }",
  "    }",
  "  } catch { $live = 'whether its transcript changed since it was left is unknown (' + $_.Exception.Message + ')' }",
  "  return $live",
  "}",
  "",
  "# Whether id is new on this machine: $null when it is, else why. No transcript of it in any of",
  "# $configDirs' projects, and nothing holds it (the registries and the command lines, as above).",
  "function Get-NotFresh($id, $configDirs) {",
  "  try {",
  "    foreach ($dir in $configDirs) {",
  "      $projects = Join-Path $dir 'projects'",
  "      if (-not (Test-Path -LiteralPath $projects -PathType Container)) { continue }",
  "      foreach ($d in @(Get-ChildItem -LiteralPath $projects -Directory -Force)) {",
  "        if (Test-Path -LiteralPath (Join-Path $d.FullName ($id + '.jsonl')) -PathType Leaf) { return ('a transcript of it is already in the projects of ' + $dir) }",
  "      }",
  "    }",
  "  } catch { return 'whether it is new here is unknown: the projects could not be read (' + $_.Exception.Message + ')' }",
  "  return (Get-Live $id $configDirs)",
  "}",
  "",
  "# Get-Cli in the plugins' machine code, line for line: a claude.exe running a Claude Code command, which",
  "# holds no conversation and doesn't count as a session.",
  "function Get-Cli($p) {",
  "  if (\"$($p.Name)\".ToLowerInvariant() -ne \"claude.exe\") { return $false }",
  "  if (\"$($p.CommandLine)\" -notmatch '^\\s*(\"[^\"]*\"|\\S+)\\s*(?<rest>.*)$') { return $false }",
  "  $rest = $Matches[\"rest\"]",
  "  if ($rest -notmatch '^(plugin|mcp|doctor|update|install|config|auth|--version|-v|--help|-h)(\\s|$)') { return $false }",
  "  if ($rest -match '(^|\\s)(--resume|-r|--session-id|--continue|-c|-p|--print)(\\s|=|$)') { return $false }",
  "  return $true",
  "}",
  "",
  "# The limits this runner holds a start to: placement.json's, each value checked as readPlacement checks",
  "# it; absent, or not of its shape, the default. A whole number as ConvertFrom-Json gives one: Int32 in Windows",
  "# PowerShell 5.1, Int64 in PowerShell 7.",
  "function Test-WholeIn($value, $low, $high) { return (($value -is [int] -or $value -is [long]) -and $value -ge $low -and $value -le $high) }",
  "function Get-Limits {",
  "  $limits = @{ minFreeGb = $DefaultMinFreeGb; maxSessions = $DefaultMaxSessions }",
  "  try {",
  "    if (Test-Path -LiteralPath $placementPath -PathType Leaf) {",
  "      $doc = [IO.File]::ReadAllText($placementPath, [Text.Encoding]::UTF8) | ConvertFrom-Json",
  "      $given = $doc.limits",
  "      if (Test-WholeIn $given.minFreeGb 1 64) { $limits.minFreeGb = [int]$given.minFreeGb }",
  "      if (Test-WholeIn $given.maxSessions 1 40) { $limits.maxSessions = [int]$given.maxSessions }",
  "    }",
  "  } catch { }",
  "  return $limits",
  "}",
  "",
  "# Why this runner won't start a session now, or $null: its own floor (free memory, when $memory: a new",
  "# process) and cap (Claude Codes running, Claude Code's own commands left out, each counted once), read",
  "# through Win32. Anything it can't read refuses.",
  "function Get-FloorWhy($memory) {",
  "  $limits = Get-Limits",
  "  try {",
  "    if ($memory) {",
  "      $freeKb = [long](Get-CimInstance -ClassName Win32_OperatingSystem -Property FreePhysicalMemory).FreePhysicalMemory",
  "      if ($freeKb -lt ([long]$limits.minFreeGb * 1024 * 1024)) { return ('only ' + [math]::Round($freeKb / 1048576, 1) + ' GB of memory is free, under this slot''s floor of ' + $limits.minFreeGb + ' GB') }",
  "    }",
  "    $all = @{}",
  "    foreach ($p in (Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate, CommandLine)) { $all[[int]$p.ProcessId] = $p }",
  "    $count = 0",
  "    foreach ($p in $all.Values) {",
  "      # A Claude Code that has exited and is on its way out of the table is no session: it would refuse at the cap for nothing.",
  "      if ($p.Name -ne 'claude.exe' -or (Get-Cli $p) -or (Test-Exited $p)) { continue }",
  "      $up = $all[[int]$p.ParentProcessId]",
  "      if ($null -ne $up -and $up.Name -eq 'claude.exe' -and $up.CreationDate -le $p.CreationDate) { continue }",
  "      $count++",
  "    }",
  "    if ($count -ge $limits.maxSessions) { return ($count.ToString() + ' Claude Codes are running, at this slot''s cap of ' + $limits.maxSessions) }",
  "  } catch { return 'the free memory or the Claude Codes running could not be read (' + $_.Exception.Message + ')' }",
  "  return $null",
  "}",
  "",
  "# What the claim lock on conversation $id says of $by, for a wait: 'gone', 'other', 'ours', or 'unknown' (being",
  "# written, or a sharing violation: looked at again next time). Read sharing everything, so it never blocks a writer.",
  "function Get-ClaimSays($id, $by) {",
  "  $path = Join-Path $state ('claims\\' + $id + '.lock')",
  "  if (-not (Test-Path -LiteralPath $path)) { return 'gone' }",
  "  try {",
  "    $stream = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'ReadWrite, Delete')",
  "    try { $text = (New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)).ReadToEnd() } finally { $stream.Dispose() }",
  "    $lock = $text | ConvertFrom-Json",
  "    if ($null -ne $lock -and $lock.by -is [string]) { if ($lock.by -ceq $by) { return 'ours' } else { return 'other' } }",
  "  } catch { }",
  "  return 'unknown'",
  "}",
  "",
  "# Whether the claim lock on conversation $id names $by.",
  "function Test-Claim($id, $by) {",
  "  $lock = $null",
  "  try { $lock = [IO.File]::ReadAllText((Join-Path $state ('claims\\' + $id + '.lock')), [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { $lock = $null }",
  "  return ($null -ne $lock -and $lock.by -ceq $by)",
  "}",
  "",
  "# Whether conversation $id's transcript is under $folder's project, in this runner's own config folder:",
  "# the folder with every character but a letter or digit made a dash, as Claude Code names it. Never in",
  "# one a record or an argument names: they can't vouch for themselves.",
  "function Test-Project($folder, $id) {",
  "  $name = $folder -replace '[^A-Za-z0-9]', '-'",
  "  return ($name.Length -le 200 -and (Test-Path -LiteralPath (Join-Path $own ('projects\\' + $name + '\\' + $id + '.jsonl')) -PathType Leaf))",
  "}",
  "",
  "# The config folders a look reads: this runner's own first, then those given that are of a folder's shape,",
  "# each once. Reading more registries can only find a conversation held, never free it.",
  "function Join-Dirs($more) {",
  "  $dirs = @($own)",
  "  foreach ($d in @($more)) { if ((Test-Shape $d) -and @($dirs | Where-Object { $_.TrimEnd([char]92) -ieq $d.TrimEnd([char]92) }).Count -eq 0) { $dirs += $d } }",
  "  return ,$dirs",
  "}",
  "",
  "function Test-KeyPending { try { return [Console]::KeyAvailable } catch { return $false } }",
  "",
  "# Keys typed while a tab waited, read off: they were never for its Enter.",
  "function Clear-Keys { try { while ([Console]::KeyAvailable) { [void][Console]::ReadKey($true) } } catch { } }",
  "",
  "# Gives the claim back while it names $by: RELEASE_CLAIM in the plugins' machine code, line for line.",
  "function Release-Claim {",
  "  try { $stream = [IO.File]::Open($claimPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'Read, Delete') } catch { return }",
  "  try {",
  "    $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8, $true, 4096, $true)",
  "    $text = $reader.ReadToEnd()",
  "    $reader.Dispose()",
  "    $lock = $null",
  "    try { $lock = $text | ConvertFrom-Json } catch { $lock = $null }",
  "    if ($null -ne $lock -and $lock.by -ceq $by) {",
  "      for ($try = 0; $try -lt 3; $try++) {",
  "        if ($try -gt 0) { Start-Sleep -Milliseconds 250 }",
  "        try { [IO.File]::Delete($claimPath); break } catch { }",
  "      }",
  "    }",
  "  } catch { } finally { $stream.Dispose() }",
  "}",
  "# Never throws: what a caller says next is said whatever happens here, and a lock left behind goes stale.",
  "function Give-Back($id, $by) {",
  "  try {",
  "    $claimPath = Join-Path $state ('claims\\' + $id + '.lock')",
  "    Release-Claim",
  "  } catch { }",
  "}",
  "",
  "# The line that runs a refused conversation by hand: in its own folder, or --resume looks in another project.",
  "function Say-ByHand($id, $name, $folder) {",
  "  $dir = if (Test-Shape $folder) { \" -Dir '\" + $folder + \"'\" } else { '' }",
  "  if ($null -eq $name) { Write-Host ('Once it is safe, resume it yourself: & ''' + $handCopy + ''' -Resume ' + $id + $dir) }",
  "  elseif ($name -cmatch $AreaName) { Write-Host ('Once it is safe, start it yourself: & ''' + $handCopy + ''' -Start ' + $id + ' -Name ' + $name + $dir) }",
  "}",
  "",
  "# A refused record: its claim, this slot's, given back first, so that once this is said the lock is free; then",
  "# what was wrong, and the line to run it by hand.",
  "function Refuse-Record($text, $said) {",
  "  $r = $null",
  "  try { $r = $text | ConvertFrom-Json } catch { $r = $null }",
  "  $id = $null",
  "  if ($null -ne $r) { $id = if ($null -ne $r.start) { $r.start } else { $r.resume } }",
  "  $named = $id -is [string] -and $id -cmatch $SessionId",
  "  if ($named) { Give-Back $id ('slot:' + $slotId) }",
  "  if ($named) { Write-Refused $id ('slot:' + $slotId) $(if ($null -ne $r.start) { 'start' } else { 'resume' }) $r.folder $said }",
  "  Write-Host $said",
  "  if ($named) { Say-ByHand $id $(if ($null -ne $r.start) { \"$($r.name)\" } else { $null }) $r.folder }",
  "}",
  "",
  "# The record left for this pane, used once: $null, or what to run. $keyed: a key was read in this poll.",
  "function Get-Next($keyed) {",
  "  if (-not (Test-Path -LiteralPath $recordPath -PathType Leaf)) { return $null }",
  "  # Being written (a launch holds it open while it writes it): read and deleted at the next look.",
  "  $text = $null",
  "  $written = [datetime]::MinValue",
  "  try {",
  "    $written = [IO.File]::GetLastWriteTimeUtc($recordPath)",
  "    $text = [IO.File]::ReadAllText($recordPath, [Text.Encoding]::UTF8)",
  "    # Gone before anything is checked or run: a record is used once.",
  "    [IO.File]::Delete($recordPath)",
  "  } catch { return $null }",
  "  # You win: console input pending, or a key in this same poll, refuses it.",
  "  if ($keyed -or (Test-KeyPending)) {",
  "    Refuse-Record $text 'A record to run a conversation in this pane was refused: you were typing here. Nothing started.'",
  "    return $null",
  "  }",
  "  $why = $null",
  "  $record = $null",
  "  try { $record = $text | ConvertFrom-Json } catch { $why = 'it is not JSON' }",
  "  # A switch or restart that took its record back overwrote it so (a plugin can't delete a file).",
  "  if ($null -eq $why -and $null -ne $record -and $record.cancelled -is [bool] -and $record.cancelled) {",
  "    Write-Host 'The launch that left this record was withdrawn; nothing to do.'",
  "    return $null",
  "  }",
  "  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()",
  "  $id = $null",
  "  $isStart = $false",
  "  if ($null -eq $why -and ($null -eq $record -or $record.v -ne 1)) { $why = 'it is not version 1' }",
  "  if ($null -eq $why) {",
  "    if ($null -ne $record.start) { $isStart = $true; $id = $record.start } else { $id = $record.resume }",
  "    if ($isStart -and $null -ne $record.resume) { $why = 'it names both a start and a resume' }",
  "    elseif ($id -isnot [string] -or $id -cnotmatch $SessionId) { $why = 'it names no conversation by its id' }",
  "    elseif ($isStart -and ($record.name -isnot [string] -or $record.name -cnotmatch $AreaName)) { $why = 'it names no session name' }",
  "    elseif (-not $isStart -and $null -ne $record.name -and ($record.name -isnot [string] -or $record.name -cnotmatch $AreaName)) { $why = 'its name is not a session name' }",
  "  }",
  "  # Which launcher runs it: the SHA-256 the plugin pinned, whose copy the launch put at that hash's name.",
  "  if ($null -eq $why -and ($record.launcher -isnot [string] -or $record.launcher -cnotmatch $Sha256)) { $why = 'it names no launcher by its SHA-256, so a plugin older than this slot runner wrote it: update the plugins, then launch it again' }",
  "  if ($null -eq $why -and ($record.at -isnot [ValueType] -or ($now - [double]$record.at) -gt $MaxAgeMs -or ($now - [double]$record.at) -lt -5000 -or ([datetime]::UtcNow - $written).TotalMilliseconds -gt $MaxAgeMs)) { $why = 'it is more than 120 seconds old' }",
  "  if ($null -eq $why -and -not (Test-Folder $record.folder)) { $why = 'its folder is not an existing folder with no quote or semicolon' }",
  "  if ($null -eq $why -and -not $isStart -and -not (Test-Project $record.folder $id)) { $why = 'its folder is not that conversation''s own: no transcript of it under the folder''s project' }",
  "  # A left record's stat: a size and a time, or an exit time, whole numbers, nothing else.",
  "  $leftArgs = @{}",
  "  if ($null -eq $why -and $null -ne $record.left) {",
  "    if ($isStart) { $why = 'a start has no left record' }",
  "    else {",
  "      $keys = @($record.left.PSObject.Properties | ForEach-Object { $_.Name } | Sort-Object) -join ','",
  "      if ($keys -ceq 'mtime,size' -and \"$($record.left.size)\" -cmatch $Whole -and \"$($record.left.mtime)\" -cmatch $Whole) { $leftArgs = @{ LeftSize = \"$($record.left.size)\"; LeftMtime = \"$($record.left.mtime)\" } }",
  "      elseif ($keys -ceq 'exitAt' -and \"$($record.left.exitAt)\" -cmatch $Whole) { $leftArgs = @{ LeftExitAt = \"$($record.left.exitAt)\" } }",
  "      else { $why = 'its left record''s stat is not a size and a time, or an exit time' }",
  "    }",
  "  }",
  "  # Remote Control under a session name, when the move turns it on: the record's `rc`, handed to the launcher alone.",
  "  if ($null -eq $why -and $null -ne $record.rc -and ($record.rc -isnot [string] -or $record.rc -cnotmatch $AreaName)) { $why = 'its Remote Control name is not a session name' }",
  "  # Its own floor and cap: a start adds a process; a resume record replaces one.",
  "  if ($null -eq $why) { $why = Get-FloorWhy $isStart }",
  "  $dirs = Join-Dirs $(if ($null -ne $record) { @($record.configDirs) } else { @() })",
  "  if ($null -eq $why -and -not (Test-Claim $id ('slot:' + $slotId))) { $why = 'the claim lock on that conversation does not name this slot' }",
  "  if ($null -eq $why) {",
  "    if ($isStart) { $why = Get-NotFresh $id $dirs }",
  "    else {",
  "      $why = Get-Live $id $dirs",
  "      if ($null -eq $why -and $leftArgs.Count -gt 0) {",
  "        if ($leftArgs.ContainsKey('LeftExitAt')) { $why = Test-Left $id $dirs $null $null ([long]$leftArgs.LeftExitAt) }",
  "        else { $why = Test-Left $id $dirs ([long]$leftArgs.LeftSize) ([long]$leftArgs.LeftMtime) $null }",
  "      }",
  "    }",
  "  }",
  "  if ($null -ne $why) {",
  "    Refuse-Record $text ('A record to run a conversation in this pane was not used: ' + $why + '.')",
  "    return $null",
  "  }",
  "  $run = @{ Launcher = $record.launcher; Claim = ('slot:' + $slotId); Dir = $record.folder }",
  "  if ($dirs.Count -gt 1) { $run.ConfigDir = @($dirs[1..($dirs.Count - 1)]) }",
  "  if ($isStart) { $run.Start = $id; $run.Name = $record.name } else { $run.Resume = $id; if ($null -ne $record.name) { $run.Name = $record.name }; foreach ($k in $leftArgs.Keys) { $run[$k] = $leftArgs[$k] } }",
  "  if ($null -ne $record.rc) { $run.RemoteControl = $true; $run.RemoteControlName = $record.rc }",
  "  return $run",
  "}",
  "",
  "# This tab's own window, placed at -Place (#91): 'placed', or why not, said here too. PLACE_CS finds the window from this",
  "# process's console, and moves it only when that Windows Terminal window holds this console alone; it takes no handle,",
  "# name, title or process id from anywhere. Its inputs are -Place's four whole numbers, each checked here. Never throws.",
  "function Set-OwnPlace {",
  "  $said = 'not tried'",
  "  try {",
  "    if ($Claim -cnotmatch $LaunchClaim) { $said = '-Place goes with a launch''s own -Claim' }",
  "    elseif (-not ($Place -cmatch $PlaceArg)) { $said = '-Place takes r<x>,<y>,<width>,<height> in whole pixels' }",
  "    else {",
  "      $x = [int]$Matches[1]; $y = [int]$Matches[2]; $w = [int]$Matches[3]; $h = [int]$Matches[4]",
  "      if ([math]::Abs($x) -gt 32768 -or [math]::Abs($y) -gt 32768 -or $w -lt 320 -or $w -gt 32768 -or $h -lt 200 -or $h -gt 32768) { $said = '-Place is not a rect: x and y within 32768, a width of 320 to 32768 and a height of 200 to 32768' }",
  "      else {",
  "        Add-Type -ErrorAction Stop -TypeDefinition $PlaceCs",
  "        $said = [ClaudeSelfToolsPlace]::Place([int]$x, [int]$y, [int]$w, [int]$h, $true, $false)",
  "      }",
  "    }",
  "  } catch { $said = 'it could not be placed (' + $_.Exception.Message + ')' }",
  "  if ($said -cne 'placed') { Write-Host ('This window is not where placement.json''s grid puts it: ' + $said + '. The session goes on here.') }",
  "  return $said",
  "}",
  "",
  "# Tells the launch that opened this tab that its place was tried, by the event that launch made for its own -Claim:",
  "# placed, or not. Named from the checked -Claim alone; an event that is gone (the launch stopped waiting) is passed over.",
  "function Send-PlaceWord($said) {",
  "  if ($Claim -cnotmatch $LaunchClaim) { return }",
  "  $signalName = $(if ($said -ceq 'placed') { $PlacedSignal } else { $UnplacedSignal }) + $Claim.Substring(7)",
  "  try { $signal = [Threading.EventWaitHandle]::OpenExisting($signalName); try { [void]$signal.Set() } finally { $signal.Dispose() } } catch { }",
  "}",
  "",
  "# Deletes a first prompt's file (#91), its launch's own, by the path built from -Claim. Never throws.",
  "function Remove-Prompt($path) {",
  "  if ($null -ne $path) { try { [IO.File]::Delete($path) } catch { } }",
  "}",
  "",
  "# What this tab was opened to run (-Start or -Resume): $null, or what to run. Each checked; a refusal is",
  "# printed here, and the tab goes on as an idle slot.",
  "function Get-Asked {",
  "  $why = $null",
  "  if ($Name -and -not $Start -and -not $Resume) { $why = '-Name goes with -Start or -Resume' }",
  "  if ($Start -and $Resume) { $why = 'give one of -Start and -Resume' }",
  "  $id = $Resume",
  "  if ($Start) { $id = $Start }",
  "  if ($null -eq $why -and $id -cnotmatch $SessionId) { $why = 'its id is not a session id (a lowercase UUID)' }",
  "  if ($null -eq $why -and ($Start -or $Name) -and $Name -cnotmatch $AreaName) { $why = '-Name (which -Start takes) is lowercase letters, digits and hyphens' }",
  "  if ($null -eq $why -and $Launcher -cnotmatch $Sha256) { $why = 'it names no launcher by its SHA-256 (-Launcher), so a plugin older than this slot runner opened it: update the plugins, then launch it again' }",
  "  if ($null -eq $why -and $Claim -cnotmatch $LaunchClaim) { $why = 'it names no claim of its own (-Claim), so a plugin older than this slot runner opened it: update the plugins, then launch it again' }",
  "  # Remote Control under a session name (-RemoteControl), handed to the launcher alone.",
  "  if ($null -eq $why -and $RemoteControl -and $RemoteControl -cnotmatch $AreaName) { $why = '-RemoteControl takes a session name: lowercase letters, digits and hyphens' }",
  "  # A first prompt (#91): its launch's own file, by this tab's -Claim, never a path off the command line; claude-launch.ps1",
  "  # reads and checks it. Built whenever -Claim is a launch's, so a refusal below deletes it too.",
  "  $promptPath = $null",
  "  if ($Prompt -and $Claim -cmatch $LaunchClaim) { $promptPath = Join-Path $state ('prompts\\' + $Claim.Substring(7) + '.txt') }",
  "  if ($null -eq $why -and $Prompt -and ($null -eq $promptPath -or -not (Test-Path -LiteralPath $promptPath -PathType Leaf))) { $why = 'its launch''s first prompt is not there (prompts\\<the uuid of -Claim>.txt beside this script)' }",
  "  $named = @()",
  "  if ($null -eq $why -and $ConfigDirs) {",
  "    $named = @($ConfigDirs.Split('|'))",
  "    if (@($named | Where-Object { -not (Test-Shape $_) }).Count -gt 0) { $why = '-ConfigDirs takes absolute folders' }",
  "  }",
  "  $dirs = Join-Dirs $named",
  "  $leftArgs = @{}",
  "  if ($null -eq $why -and ($LeftSize -or $LeftMtime -or $LeftExitAt)) {",
  "    if (-not $Resume) { $why = 'a left record''s stat goes with -Resume' }",
  "    elseif ($LeftExitAt) { if ($LeftSize -or $LeftMtime -or $LeftExitAt -cnotmatch $Whole) { $why = '-LeftExitAt goes alone, a whole number' } else { $leftArgs = @{ LeftExitAt = $LeftExitAt } } }",
  "    elseif (-not $LeftSize -or -not $LeftMtime -or $LeftSize -cnotmatch $Whole -or $LeftMtime -cnotmatch $Whole) { $why = '-LeftSize and -LeftMtime go together, whole numbers' }",
  "    else { $leftArgs = @{ LeftSize = $LeftSize; LeftMtime = $LeftMtime } }",
  "  }",
  "  # The process this tab replaces, by its id and its start: waited for, however long it takes (the claim and the last look below still decide).",
  "  if ($null -eq $why -and $WaitFor) {",
  "    if (-not $Resume -or $WaitFor -cnotmatch $ProcessRef) { $why = '-WaitFor goes with -Resume, as <pid>-<created>' }",
  "    else {",
  "      $parts = $WaitFor.Split('-')",
  "      $old = Get-CimInstance -ClassName Win32_Process -Filter \"ProcessId = $([long]$parts[0])\" -Property ProcessId, CreationDate",
  "      if ($null -ne $old -and ($parts[1] -eq '0' -or [math]::Abs($old.CreationDate.ToFileTimeUtc() - [long]$parts[1]) -le 10000)) {",
  "        Write-Host ('Waiting for the old Claude Code process (' + $parts[0] + ') to exit, then resuming here.')",
  "        $waitClock = [Diagnostics.Stopwatch]::StartNew()",
  "        $toldLong = $false",
  "        $unread = 0",
  "        $gone = $false",
  "        while (-not $gone) {",
  "          $gone = Wait-Gone $parts[0] $parts[1] 30",
  "          if ($gone) { break }",
  "          # The claim at every look: a launch taken back (its claim released, or taken over) ends the wait at once.",
  "          $claimSays = Get-ClaimSays $id $Claim",
  "          if ($claimSays -eq 'unknown') { $unread++ } else { $unread = 0 }",
  "          if ($unread -ge 10) { $why = 'the claim lock on that conversation could not be read for 10 looks in a row (about 5 minutes), so whether the move that opened it still stands is unknown'; break }",
  "          if ($claimSays -eq 'gone' -or $claimSays -eq 'other') { $why = 'the claim lock on that conversation no longer names this tab''s launch: the move that opened it was taken back, or its time ran out'; break }",
  "          if (-not $toldLong -and $waitClock.Elapsed.TotalSeconds -ge $WaitSeconds) { $toldLong = $true; Write-Host ('It has not exited after ' + [int]($WaitSeconds / 60) + ' minutes. This tab keeps waiting while the move that opened it stands, and resumes the session when it goes. Close this tab to give up.') }",
  "          Start-Sleep -Seconds 1",
  "        }",
  "      }",
  "    }",
  "  }",
  "  if ($null -eq $why) { $why = Get-FloorWhy $true }",
  "  if ($null -eq $why -and -not (Test-Claim $id $Claim)) { $why = 'the claim lock on that conversation does not name this tab''s launch' }",
  "  $here = (Get-Location).ProviderPath",
  "  if ($null -eq $why -and $Resume -and -not (Test-Project $here $id)) { $why = 'this folder is not that conversation''s own: no transcript of it under the folder''s project' }",
  "  if ($null -eq $why) {",
  "    if ($Start) { $why = Get-NotFresh $id $dirs }",
  "    else {",
  "      $why = Get-Live $id $dirs",
  "      if ($null -eq $why -and $leftArgs.Count -gt 0) {",
  "        if ($leftArgs.ContainsKey('LeftExitAt')) { $why = Test-Left $id $dirs $null $null ([long]$leftArgs.LeftExitAt) }",
  "        else { $why = Test-Left $id $dirs ([long]$leftArgs.LeftSize) ([long]$leftArgs.LeftMtime) $null }",
  "      }",
  "    }",
  "  }",
  "  # You win: what was typed while this tab waited would land in claude's prompt, an Enter submitting it.",
  "  if ($null -eq $why -and (Test-KeyPending)) { $why = 'you were typing here, and claude would have read it as its prompt'; Clear-Keys }",
  "  if ($null -ne $why) {",
  "    # Its claim back first: once this is said, the lock is free.",
  "    if ($id -cmatch $SessionId -and $Claim -cmatch $LaunchClaim) { Give-Back $id $Claim }",
  "    if ($id -cmatch $SessionId) { Write-Refused $id $Claim $(if ($Start) { 'start' } else { 'resume' }) $here ('This tab did not run what it was opened for: ' + $why + '.') }",
  "    Remove-Prompt $promptPath",
  "    Write-Host ('This tab did not run what it was opened for: ' + $why + '.')",
  "    if ($id -cmatch $SessionId) { Say-ByHand $id $(if ($Start) { $Name } else { $null }) $here }",
  "    return $null",
  "  }",
  "  $run = @{ Launcher = $Launcher; Claim = $Claim; Dir = $here }",
  "  if ($dirs.Count -gt 1) { $run.ConfigDir = @($dirs[1..($dirs.Count - 1)]) }",
  "  if ($Start) { $run.Start = $id; $run.Name = $Name } else { $run.Resume = $id; if ($Name) { $run.Name = $Name }; foreach ($k in $leftArgs.Keys) { $run[$k] = $leftArgs[$k] } }",
  "  if ($null -ne $promptPath) { $run.PromptFile = $promptPath }",
  "  if ($RemoteControl) { $run.RemoteControl = $true; $run.RemoteControlName = $RemoteControl }",
  "  return $run",
  "}",
  "",
  "# What Enter runs, having no record to name a launcher: the SHA-256 of the highest version among the copies",
  "# launches put here, each only when its SHA-256 begins with the 8 hex digits in its name, so an edited copy",
  "# is passed over; $null when there is none. Never the copy kept for use by hand, whose name holds no digits.",
  "function Get-NewestLauncher {",
  "  $best = $null",
  "  $bestVersion = -1",
  "  try {",
  "    foreach ($f in @(Get-ChildItem -LiteralPath $state -Filter 'claude-launch-*.ps1' -File -Force)) {",
  "      if ($f.Name -cnotmatch '^claude-launch-([0-9a-f]{8})\\.ps1\\z') { continue }",
  "      $digits = $Matches[1]",
  "      $sha = Get-Sha256 $f.FullName",
  "      if ($null -eq $sha -or -not $sha.StartsWith($digits, [StringComparison]::Ordinal)) { continue }",
  "      if ([IO.File]::ReadAllText($f.FullName) -cnotmatch '(?m)^# claude-launch version (\\d{1,6})\\r?$') { continue }",
  "      if ([int]$Matches[1] -gt $bestVersion) { $best = $sha; $bestVersion = [int]$Matches[1] }",
  "    }",
  "  } catch { $best = $null }",
  "  return $best",
  "}",
  "",
  "# Runs claude through claude-launch.ps1, the one script that starts it, and the launch environment: the",
  "# copy at the name $run.Launcher gives, only with that SHA-256, read right before it runs (the threat model",
  "# is N9's in the plugins' machine code: it stops a stale or an edited copy). The launcher removes",
  "# PSExecutionPolicyPreference for claude's sake, in this same process; it is put back after, or the next",
  "# run of a launcher here would meet the machine's own policy (Restricted, by default).",
  "function Start-Claude($run) {",
  "  $sha = $run.Launcher",
  "  $held = $run.Claim",
  "  $run.Remove('Launcher')",
  "  $run.Remove('Claim')",
  "  if ($null -eq $sha) {",
  "    Write-Host ('Nothing started: no claude-launch-<hash>.ps1 in ' + $state + ' has the SHA-256 its name gives, and only such a copy starts claude here. A launch (a switch, a restart) puts one there, and the copy for you to run by hand, ' + $handCopy + ', beside it. Then leave this slot with Ctrl+C to run that.')",
  "    return",
  "  }",
  "  $launcherPath = Join-Path $state ('claude-launch-' + $sha.Substring(0, 8) + '.ps1')",
  "  # The redirect this run made, if any (claude-launch.ps1 sets it, and sets it to nothing when it has none): this run's alone.",
  "  # It is cleared before the hash check, so nothing sits between the check and the run.",
  "  $global:ClaudeLaunchRedirect = $null",
  "  $actual = $null",
  "  try { $actual = Get-Sha256 $launcherPath } catch { $actual = $null }",
  "  if ($actual -cne $sha) {",
  "    if ($run.ContainsKey('Resume')) { Give-Back $run.Resume $held } elseif ($run.ContainsKey('Start')) { Give-Back $run.Start $held }; if ($run.ContainsKey('Resume') -or $run.ContainsKey('Start')) { Write-Refused $(if ($run.ContainsKey('Start')) { $run.Start } else { $run.Resume }) $held $(if ($run.ContainsKey('Start')) { 'start' } else { 'resume' }) $run.Dir ('claude-launch.ps1 is missing at ' + $launcherPath + ', or does not have the SHA-256 ' + $sha) }",
  "    Write-Host ('Nothing started: ' + $launcherPath + ' does not have the SHA-256 ' + $sha + '. It is missing, or it changed after a launch put it there. Launch it again: a launch puts it back.')",
  "    if ($run.ContainsKey('Resume')) { Say-ByHand $run.Resume $null $run.Dir } elseif ($run.ContainsKey('Start')) { Say-ByHand $run.Start $run.Name $run.Dir }",
  "    if ($run.ContainsKey('PromptFile')) { Remove-Prompt $run.PromptFile }; return",
  "  }",
  "  Write-Beacon 'running'",
  "  $policy = [Environment]::GetEnvironmentVariable('PSExecutionPolicyPreference', [EnvironmentVariableTarget]::Process)",
  "  $global:LASTEXITCODE = 0 # this run's exit code below, not one an earlier run here left",
  "  $threw = $null; $ranFrom = Get-Date",
  "  try { & $launcherPath @run }",
  "  catch { $threw = $_.Exception.Message }",
  "  finally { [Environment]::SetEnvironmentVariable('PSExecutionPolicyPreference', $policy, [EnvironmentVariableTarget]::Process) }",
  "  $code = $LASTEXITCODE",
  "  # A first prompt goes once (#91): its file goes once claude has ended, whatever the end.",
  "  if ($run.ContainsKey('PromptFile')) { Remove-Prompt $run.PromptFile }",
  "  # Its claim back first: once this is said, the lock is free. A tab's is this launch's own, so it can be no one",
  "  # else's. A record's, slot:<id>, only on a throw: see the top of this file. Then the line to run it by hand.",
  "  $heldId = if ($run.ContainsKey('Resume')) { $run.Resume } elseif ($run.ContainsKey('Start')) { $run.Start } else { $null }",
  "  $gaveBack = $null -ne $heldId -and ($null -ne $threw -or ($held -cmatch $LaunchClaim -and $code -ne 0))",
  "  # A redirect moved the claim to the copy resumed: that copy's claim is the one given back, when it is a uuid.",
  "  $givenId = if ($global:ClaudeLaunchRedirect -is [string] -and $global:ClaudeLaunchRedirect -cmatch $SessionId) { $global:ClaudeLaunchRedirect } else { $heldId }",
  "  if ($gaveBack) { Give-Back $givenId $held }",
  "  if ($null -ne $heldId -and ($null -ne $threw -or ($code -eq 2 -and ((Get-Date) - $ranFrom).TotalSeconds -lt 60))) { Write-Refused $heldId $held $(if ($run.ContainsKey('Start')) { 'start' } else { 'resume' }) $run.Dir $(if ($null -ne $threw) { 'claude-launch.ps1 stopped on an error: ' + $threw } else { 'claude-launch.ps1 ended within a minute with exit code 2: its last look refused the conversation (open elsewhere, or no way to tell), or Claude Code could not start' }) }",
  "  if ($null -ne $threw) { Write-Host ('claude-launch.ps1 stopped on an error, so Claude Code may not have started here: ' + $threw) }",
  "  if ($gaveBack) { Say-ByHand $heldId $(if ($run.ContainsKey('Start')) { $run.Name } else { $null }) $run.Dir }",
  "  Write-Beacon 'idle'",
  "}",
  "",
  "try {",
  "  if ($Start -or $Resume -or $Name -or $WaitFor -or $Launcher -or $Claim -or $Place -or $Prompt -or $RemoteControl) {",
  "    # Its own window first, when its launch asked (#91): before anything that waits, so that launch's next tab comes after it.",
  "    if ($Place) { Send-PlaceWord (Set-OwnPlace) }",
  "    # A tab that waits to run what it was opened for is no idle slot: a launch's record would lie unread until",
  "    # that claude has gone, by when it is too old.",
  "    Write-Beacon 'running'",
  "    $asked = Get-Asked",
  "    if ($null -ne $asked) { Start-Claude $asked }",
  "    Write-Beacon 'idle'",
  "  } else {",
  "    Write-Beacon 'idle'",
  "    if (-not $Idle) { Start-Claude @{ Launcher = (Get-NewestLauncher) } }",
  "  }",
  "  $said = $false",
  "  while ($true) {",
  "    $next = Get-Next $false",
  "    if ($null -ne $next) {",
  "      if ($next.ContainsKey('Start')) { Write-Host ('Starting conversation ' + $next.Start + ' here.') } else { Write-Host ('Resuming conversation ' + $next.Resume + ' here.') }",
  "      Start-Claude $next",
  "      $said = $false",
  "      continue",
  "    }",
  "    if (-not $said) {",
  "      Write-Host 'Enter starts a new session here; Ctrl+C leaves this slot.'",
  "      $said = $true",
  "    }",
  "    $enter = $false",
  "    for ($i = 0; $i -lt 10 -and -not $enter; $i++) {",
  "      # One poll: every key waiting is read; a record seen in this same poll loses to it.",
  "      $keyed = $false",
  "      try { while ([Console]::KeyAvailable) { $keyed = $true; if ([Console]::ReadKey($true).Key -eq 'Enter') { $enter = $true } } } catch { }",
  "      if (Test-Path -LiteralPath $recordPath -PathType Leaf) {",
  "        if ($keyed) { [void](Get-Next $true) }",
  "        Start-Sleep -Milliseconds 50",
  "        break",
  "      }",
  "      if (-not $enter) { Start-Sleep -Milliseconds 200 }",
  "    }",
  "    if ($enter) {",
  "      Start-Claude @{ Launcher = (Get-NewestLauncher) }",
  "      $said = $false",
  "    }",
  "  }",
  "} finally {",
  "  # Ctrl+C: this script no longer reads records, though its process goes on at a prompt.",
  "  Write-Beacon 'left'",
  "}",
  "",
].join('\n')

/**
 * The input check of a launch of another process (PM2), so its new window never opens under someone typing: the whole
 * machine's input idle (any key, mouse move, wheel or click) of at least this long lets the launch go ahead. A reading
 * that fails is not idle.
 */
export const INPUT_QUIET_MS = 5_000

/**
 * Under INPUT_QUIET_MS, how long the launch listens for key events (KEY_SAMPLE_LINES): one key event in that
 * time refuses it, and nothing else does. The mouse, the wheel and clicks never refuse. A listen that fails refuses.
 */
export const KEY_SAMPLE_MS = 3_000

/** A slot takes a launch only once its beacon has said idle for this long. */
export const SLOT_IDLE_MIN_MS = 10_000

/** A launch of another process leaves at least this free (PM5). */
export const FLOOR_MIN_GB = 6

/** The largest running session's private bytes plus this must be free too: heavy-slot's own floor. */
export const HEAVY_FLOOR_GB = 4

/** The largest session, when no claude.exe's private bytes could be read. */
export const LARGEST_UNREAD_GB = 2

/** What the slot runner holds a start to, and a launch's cap, when placement.json names no limits. */
export const LIMITS_DEFAULT = { minFreeGb: 5, maxSessions: 12 } as const

/** The Windows Terminal a flag needs: names, pos and size, and a tab's stamps (it forwards the environment). */
export const WT_MIN = { names: '1.8', pos: '1.17', stamps: '1.19' } as const

/**
 * The SHA-256 of plugins/self-switch/slot/claude-launch.ps1, as it is committed: the only script that
 * starts claude. A window runs it only from launchScriptPath, with this hash, checked by .NET just
 * before it runs. scripts/embed-launch.mjs writes it.
 */
export const LAUNCH_SCRIPT_SHA256 = '90e1d6b8f1e4c0ac1fc78fd9d3f4120f961629466e790066122576d492d4101e'

/**
 * claude-launch.ps1's version, its `# claude-launch version <n>` line: one more with every change to the
 * script. The copy kept for use by hand (launchHandPath) is replaced only by a higher one, so plugins of
 * two versions never trade it back and forth. scripts/embed-launch.mjs writes it from the script.
 */
export const LAUNCH_SCRIPT_VERSION = 17

/**
 * Where a launch puts claude-launch.ps1 and a window runs it from: beside the slot runner, named by the
 * first 8 hex digits of its SHA-256 (`claude-launch-<sha8>.ps1`), so each version of the plugins has a
 * file of its own and never overwrites another's, however long sessions of two versions run side by
 * side. A slot runner runs it from there too, by the SHA-256 its record or argument names, so a new
 * launcher needs no new runner. Never a path read off a command line. Throws on a `sha` that isn't a SHA-256 in hex.
 */
export function launchScriptPath(state: string, sha: string = LAUNCH_SCRIPT_SHA256): string {
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error(`not a SHA-256: ${JSON.stringify(sha)}`)
  return `${state}\\claude-launch-${sha.slice(0, 8)}.ps1`
}

/**
 * The copy of claude-launch.ps1 kept for use by hand, under the name the README gives: the highest
 * version any launch has put there (LAUNCH_SCRIPT_VERSION). It is the person's alone: a window or a slot
 * runner never runs it, only ever naming it in a line printed for the person.
 */
export const launchHandPath = (state: string): string => `${state}\\claude-launch.ps1`

/** claude-launch.ps1 as this release ships it, byte for byte (ASCII, LF line ends): the copy a launch puts at launchScriptPath when the one there is missing or has another SHA-256. scripts/claude-launch.test.mjs holds it equal to plugins/self-switch/slot/claude-launch.ps1 and to LAUNCH_SCRIPT_SHA256; after an edit to the script, run `node scripts/embed-launch.mjs`. */
export const LAUNCH_SCRIPT_TEXT = [
  "# claude-launch.ps1: starts Claude Code as a top-level session. The one script in",
  "# claude-code-self-tools that runs claude: every launch (a restart's or a switch's window, the",
  "# coordinator's go, a steward's launch, a slot runner's every start, and you by hand) comes through it.",
  "# claude-launch version 17",
  "#",
  "# Part of self-switch (claude-code-self-tools, plugins/self-switch/slot/claude-launch.ps1). Nobody",
  "# copies it: a launch that opens a window puts the copy it carries in %LOCALAPPDATA%\\claude-self-tools,",
  "# as claude-launch-<the first 8 hex digits of its SHA-256>.ps1, one file per version of the plugins,",
  "# and the window runs it from there only when its SHA-256 is the one the plugins ship",
  "# (LAUNCH_SCRIPT_SHA256), checked right before it runs: that is the verified copy. The same launch keeps",
  "# claude-launch.ps1 there, once a first launch has run: the highest version any launch has carried (the",
  "# version line above), for you to run by hand. A slot runner runs the verified copy too, by the SHA-256 its",
  "# record or argument names. A window or a slot runner never runs the copy for use by hand.",
  "#",
  "# By hand, in a terminal:",
  "#   claude-launch.ps1 -Resume <session id> [-Name <name>] [-Dir <folder>]   resume a conversation",
  "#   claude-launch.ps1 -Start <session id> -Name <name> [-Dir <folder>]      start one with that id and name",
  "#   claude-launch.ps1 -Lane <name>                                           resume a session's current",
  "#                                                                            conversation, by its name",
  "#   claude-launch.ps1 [-Dir <folder>]                                        start a new session",
  "# Each of them takes -RemoteControl [<name>] and -PromptFile <file>, alone or together; each but the last",
  "# takes -Color <color>.",
  "# -Name is the session's name: claude --name, which sets its prompt box and terminal title (a resume's",
  "# too, over the title its conversation carries). -Lane gives the lane's name, unless -Name gives another.",
  "# -RemoteControl [<name>] starts the session with Remote Control on (claude --remote-control): under",
  "# <name>; else under the launch's own name (-Name, or the name with -Lane); else unnamed, and",
  "# Claude Code names it. A name is lowercase letters, digits and hyphens, as -Name's. PowerShell has no",
  "# parameter whose value may be left out, so the name is this script's first positional parameter",
  "# ($RemoteControlName): a word on the command line that follows no parameter of its own. Such a word",
  "# without -RemoteControl refuses, as does an argument the script doesn't take.",
  "# -PromptFile <file> gives the session its first prompt, once. The file is read as UTF-8 text and never",
  "# run; its text (a byte order mark at its start dropped) goes to claude as one argument, every character",
  "# as the file holds it, line breaks too. It refuses, starting nothing, a file that is not an absolute",
  "# path of the shape -Dir takes, is not there, is over 64 KB or not UTF-8, is empty or holds only spaces",
  "# and line breaks, holds over 15,000 characters (so that, every character escaped, claude's whole command",
  "# line stays under Windows' 32,767), holds a control character but tab, CR and LF or a second byte order",
  "# mark, starts (past spaces",
  "# and line breaks) with '/' or '!', which claude reads at its prompt as a slash command or a shell",
  "# command, or is one word of letters, digits, hyphens and underscores, which claude reads as one of its",
  "# own commands when it names one (claude update, claude help; a second word or a full stop gets past it).",
  "# It refuses when the claude found is not an .exe: a .cmd or .bat (an npm install's) runs through cmd.exe,",
  "# which reads % & | < > ^ in a prompt as its own. Under Windows PowerShell 5.1 alone, it also refuses a",
  "# prompt in which every whitespace character comes after an odd number of '\"' (one quoted whole, say):",
  "# 5.1 can't hand it on whole (step 6); PowerShell 7 delivers it. A prompt refused ends this script with",
  "# exit 4, the reason left for the window that ran it ($ClaudeLaunchPromptRefused). With -Resume or -Lane",
  "# too: it is how a resumed session is told why it was brought back.",
  "# -Color <color> (red, blue, green, yellow, purple, orange, pink, cyan, or default) is the session's prompt bar",
  "# color: written, right before claude, to %LOCALAPPDATA%\\claude-self-tools\\colors\\<id>.json (colorPath in the",
  "# plugins' machine code), which self-color reads at that session's start and applies once with /color. A",
  "# resumed conversation keeps the color it had without it.",
  "# With -Resume, -Start or -Lane, -ConfigDir <folder>[,<folder>...] names other config folders whose",
  "# session registries the last look reads too (a launch's window names every one it read). With -Resume,",
  "# -LeftSize <bytes> -LeftMtime <ms>, or -LeftExitAt <ms>, is a left record's stat, which the last look",
  "# checks the transcript against (a window passes it when its move rests on a left record).",
  "# -Wrapper runs claude through the claude wrapper's verified copy (below), so that a restart or a switch",
  "# out of the session comes back in this same window or tab. A launch's window always gives it; a slot",
  "# runner never does (it has its own loop). -Hosted, with -Wrapper, says this run hosts a window a launch",
  "# opened, and only that window's script passes it: the wrapper's pane file then says hosted. Hosted or",
  "# not, it resumes up to 30 times an hour, and stops a restart loop. Run by hand, -Wrapper alone keeps a",
  "# profile's ways.",
  "#",
  "# What it does, in order:",
  "# 1. It checks its arguments: a session id is a lowercase UUID; a name is lowercase letters, digits and",
  "#    hyphens; a folder is an absolute folder of the shape the plugins take (no quote, control character,",
  "#    < > | ? * / or ';', no '.' or '..' part, no empty part, no part with spaces at either end), and is",
  "#    there; an argument given empty, or one it doesn't take, refuses. -Lane reads lanes.json in the config",
  "#    folder (CLAUDE_CONFIG_DIR, else %USERPROFILE%\\.claude), takes that name's conversation and folder",
  "#    from its entry, and says which. A Remote Control name is a name; a color one of the nine; the",
  "#    prompt file is read, and its text checked, as above. Anything else stops it, saying why, before it",
  "#    changes anything.",
  "# 2. In Windows PowerShell 5.1, it sets PSModulePath to 5.1's own module folders: in a tab whose",
  "#    environment puts PowerShell 7's first, 5.1 loads 7's modules and loses cmdlets.",
  "# 3. It goes to the folder, and finds claude: %USERPROFILE%\\.local\\bin\\claude.exe when it is there,",
  "#    else the first claude application on PATH. With -Wrapper, it loads the claude wrapper's verified",
  "#    copy (tools/claude-wrapper/claude-wrapper.ps1 in claude-code-self-tools, its `claude` function):",
  "#    %LOCALAPPDATA%\\claude-self-tools\\claude-wrapper-<the first 8 hex digits of its SHA-256>.ps1, which",
  "#    every launch that opens a window puts there, as it puts this script. It reads the file's bytes once,",
  "#    checks their SHA-256 against $WrapperSha256 below (WRAPPER_SCRIPT_SHA256 in the plugins' machine",
  "#    code), and defines the function from those same bytes, so what runs is what was checked; execution",
  "#    policy is not asked (a script block made from text), so it works under any policy, Restricted too.",
  "#    The copy in your profile (claude-wrapper.ps1, unpinned) is never read here. A copy that is missing,",
  "#    has another SHA-256 or doesn't load is said in one line, and claude starts directly, as without",
  "#    -Wrapper: a restart from that session then opens in a new window or tab.",
  "#    For -Resume and -Lane, first the conversation's newest account copy (Resolve-AccountCopy, ACCOUNT_COPY_RESOLVE in",
  "#    the plugins' machine code): when a resume on another account once took \"Copy to <account> and continue\", the copy",
  "#    is resumed, the newest of a chain of them, and said; never a same-owner fork. A copy joins a conversation only through",
  "#    its own direct source, and an id renamed -old reaches its copy through renamed.jsonl in the state folder.",
  "# 4. The last look, for -Resume, -Lane and -Start, as a launch's window and the claude wrapper take it",
  "#    (RECHECK and LEFT_RECHECK in the plugins' machine code, line for line): no running Claude Code holds",
  "#    the conversation, read again from the session registry of the config folder and of each -ConfigDir,",
  "#    and from every process's command line; with a left record's stat, its transcript unchanged since.",
  "#    Anything it can't read counts as held. Held, it stops, saying by what, and starts nothing: two",
  "#    copies would both write the conversation. Then each transcript the resumed copy supersedes is renamed",
  "#    <id>-old (Rename-Superseded, ACCOUNT_COPY_RENAME): only while nothing holds it, read again right then with its claim",
  "#    lock held through the look and the move, never over a file (-old-2, -old-3, ...), its folder with it; a rename Windows",
  "#    refuses is skipped, and a folder it refuses is said. Each rename is a line of renamed.jsonl in the state folder. Before",
  "#    the renames, the asked conversation's claim lock and color move to the copy resumed (Move-Redirect).",
  "# 5. Right before claude, the launch environment. It removes the variables Claude Code sets in the",
  "#    processes it starts (a claude that inherits them is nested, and saves no transcript), NO_COLOR",
  "#    among them; PSExecutionPolicyPreference (an -ExecutionPolicy on the command line that ran this",
  "#    script was for this script alone); and CLAUDE_PANE_TOKEN (the claude wrapper's token for the tab a",
  "#    session ran in: one resumed here has no tab of its own). It sets",
  "#    CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1 and CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1. It never",
  "#    touches WT_SESSION or WT_PROFILE_ID: Claude Code reads WT_SESSION to draw its prompt and its links.",
  "#    For a resume, when Claude Code's account prompt (\"This session belongs to another account\") would",
  "#    stop it (Test-AccountPrompt, ACCOUNT_CHECK in the plugins' machine code: the conversation's",
  "#    session-owner row is another account or organization than the login's, and the pair is not among",
  "#    those Claude Code was told not to ask about again) and both accounts are in the person's own list (skip-owners.json,",
  "#    the skipAccountPromptOwners setting), it sets CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 for this claude and what it",
  "#    starts, and says so; otherwise the prompt shows. `--allow-account-switch`",
  "#    answers it for `claude -p` alone (measured, 2.1.352). The variable is among those cleared above, so",
  "#    no launch inherits it, and it is removed again once claude returns. With -Color, the color's file.",
  "# 6. It runs claude with --resume <id>, or --session-id <id>, or neither; --name <name> with any of them",
  "#    when a name is given (-Name, or -Lane's); then, as asked, --remote-control [<name>]; then '--' and the",
  "#    prompt. Never a permission flag, so the",
  "#    session starts in the mode a new one would. Its exit code is claude's. '--' ends claude's options: a prompt that",
  "#    starts with '-' is a prompt, and --remote-control or --resume, whose values may be left out, never",
  "#    take the prompt for theirs. The prompt is one argument built by the C runtime's quoting rules (the",
  "#    whole in double quotes, each '\"' as '\\\"', a run of backslashes before one, or at the end, doubled),",
  "#    which claude.exe reads back as the text itself. $PSNativeCommandArgumentPassing is 'Legacy' for this",
  "#    script's calls, so PowerShell 7 hands it on as it is built (7's own escaping, on top of these rules,",
  "#    would escape it twice). Windows PowerShell 5.1 puts quotes of its own around an argument where it",
  "#    meets a whitespace character after an even number of '\"', counting the escaped ones too; so where",
  "#    it would, it is given the argument without its outer quotes, and its own put them back. A prompt",
  "#    in which every whitespace character comes after an odd number of '\"' is refused under 5.1: no",
  "#    argument it hands on is that prompt.",
  "#    With the wrapper loaded, it calls the wrapper's `claude` function, the one it just made (never by",
  "#    the name, which an alias would take), with those arguments, in this process: the wrapper gives",
  "#    claude a fresh CLAUDE_PANE_TOKEN and a pane file naming this PowerShell, claude.exe's own parent,",
  "#    marked hosted with -Hosted (placement.json, when it names a place, comes first for the next move;",
  "#    the same caps as in any tab), and when claude exits it resumes the ticket a restart or a",
  "#    switch left it, here. A",
  "#    ticket the wrapper doesn't use ends this script with exit 3, the reason left for the window that",
  "#    ran it ($ClaudeLaunchUnused), which records it and stays open; $ClaudeLaunchLast names the",
  "#    conversation the wrapper resumed last, for the window's closing lines. The wrapper gives these",
  "#    arguments to its first claude alone: a restart or a switch it takes later runs claude --resume <id>,",
  "#    with --name <name> and --remote-control <name> when that move's ticket names them, and nothing more,",
  "#    so the prompt is sent once; it takes the same account look first.",
  "#",
  "# The threat model: this script is pinned by its SHA-256 (the plugins' LAUNCH_SCRIPT_SHA256), and the",
  "# wrapper's copy it loads by $WrapperSha256, inside this pinned text; the bytes it hashes are the bytes",
  "# it runs. Both sit in %LOCALAPPDATA%\\claude-self-tools, which only the same user writes, who can as",
  "# well replace %USERPROFILE%\\.local\\bin\\claude.exe (this script runs it unpinned) or edit the profile:",
  "# the pins stop a stale or edited copy, not that user. The wrapper's copy runs at this process's own",
  "# level, as claude.exe does; it adds a function, not a power.",
  "",
  "param([string]$RemoteControlName, [string]$Resume, [string]$Start, [string]$Name, [string]$Dir, [string]$Lane, [string[]]$ConfigDir, [string]$LeftSize, [string]$LeftMtime, [string]$LeftExitAt, [switch]$Wrapper, [switch]$Hosted, [switch]$RemoteControl, [string]$PromptFile, [string]$Color)",
  "",
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  "# A native program's exit code is never an error here (PowerShell 7.3 and later can make one an error): a",
  "# claude that ends with 1 has run, and the wrapper's loop goes on after it.",
  "$PSNativeCommandUseErrorActionPreference = $false",
  "",
  "$SessionId = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\z'",
  "$AreaName = '^[a-z0-9][a-z0-9-]{0,39}\\z'",
  "$Whole = '^\\d{1,16}\\z'",
  "# The launch environment: LAUNCH_ENV_CLEAR, LAUNCH_ENV_DROP and LAUNCH_ENV_SET in the plugins' machine code.",
  "$Clear = 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_BRIDGE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_REMOTE_SESSION_ID', 'CLAUDE_JOB_DIR', 'AI_AGENT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS', 'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG', 'NO_COLOR'",
  "$Drop = 'PSExecutionPolicyPreference', 'CLAUDE_PANE_TOKEN'",
  "$Set = [ordered]@{ CLAUDE_CODE_FORCE_SESSION_PERSISTENCE = '1'; CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP = '1' }",
  "# The colors /color takes, and the variable that skips the account prompt: COLORS and ACCOUNT_SKIP_VAR in the plugins' machine code.",
  "$Colors = 'red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan', 'default'",
  "$AccountSkip = 'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG'",
  "# The claude wrapper's copy -Wrapper loads, by its SHA-256: WRAPPER_SCRIPT_SHA256 in the plugins' machine code.",
  "$WrapperSha256 = 'b5ccd16a0d208749cdb623babedc5693ec9cd9afdb8eefb2b3d3ac22d86c616c'",
  "",
  "function Stop-Launch($why) {",
  "  Write-Host ('claude-launch: ' + $why + ' Nothing was started.')",
  "  exit 2",
  "}",
  "",
  "# A first prompt refused: its own exit code (PROMPT_REFUSED_EXIT in the plugins' machine code), never the last",
  "# look's 2, and why, left in this process for the window that ran this script.",
  "function Stop-Prompt($why) {",
  "  $global:ClaudeLaunchPromptRefused = $why",
  "  Write-Host ('claude-launch: -PromptFile ' + $PromptFile + ' ' + $why + '. Nothing was started.')",
  "  exit 4",
  "}",
  "",
  "# An absolute folder of the shape the plugins take (isSafeFolder in their machine code): a drive, a",
  "# colon and a backslash first; at most 240 characters; no quote of any kind, control character,",
  "# < > | ? * or /, and no second colon; no '.' or '..' part, no empty part but a last one, and no part",
  "# with spaces at either end.",
  "function Test-Shape($path) {",
  "  if ($path -isnot [string] -or $path.Length -lt 3 -or $path.Length -gt 240) { return $false }",
  "  if ($path -cnotmatch '^[A-Za-z]:\\\\' -or $path -match '[\\x00-\\x1f\\x7f-\\x9f\\x22\\x27\\u2018-\\u201e<>|?*/]' -or $path.IndexOf(':', 2) -ge 0) { return $false }",
  "  $parts = $path.Substring(3).Split('\\')",
  "  for ($i = 0; $i -lt $parts.Count; $i++) {",
  "    if ($parts[$i] -eq '') { if ($i -ne $parts.Count - 1) { return $false } }",
  "    elseif ($parts[$i] -eq '.' -or $parts[$i] -eq '..' -or $parts[$i] -match '^[\\s\\ufeff]|[\\s\\ufeff]$') { return $false }",
  "  }",
  "  return $true",
  "}",
  "",
  "# A folder a launch takes: of that shape, with no ';', and there.",
  "function Test-Folder($path) { return ((Test-Shape $path) -and $path.IndexOf(';') -lt 0 -and (Test-Path -LiteralPath $path -PathType Container)) }",
  "",
  "# Whether a running Claude Code holds conversation $id now: $null when none does, else why. RECHECK in",
  "# the plugins' machine code, line for line: the session registries of $configDirs and every process's",
  "# command line, read again. Anything it can't read counts as held.",
  "function Get-Live($id, $configDirs) {",
  "  try {",
  "    $live = $null",
  "    function Test-Exited($p) { $h = $null; try { $h = [Diagnostics.Process]::GetProcessById([int]$p.ProcessId); return $h.HasExited } catch { return ($_.Exception -is [ArgumentException] -or $_.Exception.InnerException -is [ArgumentException]) } finally { if ($null -ne $h) { $h.Dispose() } } }",
  "    $procs = @{}",
  "    foreach ($p in (Get-CimInstance -ClassName Win32_Process -Property ProcessId, Name, CreationDate, CommandLine)) { $procs[[int]$p.ProcessId] = $p }",
  "    $snapshotFt = [DateTime]::UtcNow.ToFileTimeUtc()",
  "    $elsewhere = @{}",
  "    foreach ($dir in $configDirs) {",
  "      $reg = Join-Path $dir \"sessions\"",
  "      if ($null -ne $live -or -not (Test-Path -LiteralPath $reg -PathType Container)) { continue }",
  "      foreach ($f in @(Get-ChildItem -LiteralPath $reg -Filter \"*.json\" -File -Force)) {",
  "        $p = $null",
  "        if ($f.BaseName -match \"^\\d{1,10}\\z\") { $p = $procs[[int]$f.BaseName] }",
  "        if ($null -eq $p -or $p.Name -ne \"claude.exe\") { continue }",
  "        if (Test-Exited $p) { continue }",
  "        $e = $null",
  "        for ($try = 1; $try -le 3 -and $null -eq $e; $try++) {",
  "          try { $e = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $e = $null }",
  "          if ($null -ne $e -and ($e.sessionId -isnot [string] -or $null -eq $e.procStart)) { $e = $null }",
  "          if ($null -eq $e -and $try -lt 3) { Start-Sleep -Milliseconds 250 }",
  "        }",
  "        if ($null -eq $e) { $live = \"whether it is open elsewhere is unknown: the registry file of Claude Code $($f.BaseName) could not be read, three times, or has another shape\"; break }",
  "        $near = $false",
  "        try { $near = [math]::Abs([double]$p.CreationDate.ToFileTimeUtc() - [double]$e.procStart) -le 10000 } catch { $near = $false }",
  "        if ($e.sessionId -eq $id) {",
  "          if ($near) { $live = \"it is open elsewhere: Claude Code $($f.BaseName) holds it (L1)\" } else { $live = \"it may be open elsewhere: the registry file of running Claude Code $($f.BaseName) names it, though its procStart is not that process start time (a stale file, or a format this check does not know)\" }",
  "          break",
  "        }",
  "        $named = $false",
  "        foreach ($prop in $e.PSObject.Properties) { if ($prop.Name -cne \"sessionId\" -and $prop.Name -cne \"cwd\" -and $prop.Name -cne \"name\" -and \"$(ConvertTo-Json -InputObject $prop.Value -Compress -Depth 8)\".IndexOf($id, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $named = $true } }",
  "        if ($named) { $live = \"it may be open elsewhere: the registry file of running Claude Code $($f.BaseName) names it outside its sessionId\"; break }",
  "        $pidOk = $false",
  "        try { $pidOk = [long]$e.pid -eq [long]$p.ProcessId } catch { $pidOk = $false }",
  "        if ($near -and $pidOk -and ($snapshotFt - [long]$p.CreationDate.ToFileTimeUtc()) -gt 600000000 -and $e.sessionId -match \"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\z\") { $elsewhere[[int]$p.ProcessId] = $true }",
  "      }",
  "    }",
  "    if ($null -eq $live) { foreach ($p in $procs.Values) { if ($null -eq $live -and $p.ProcessId -ne $PID -and -not $elsewhere.ContainsKey([int]$p.ProcessId) -and \"$($p.CommandLine)\" -match \"(^|[\\s\\x22])(--resume|--session-id|-r)(\\s+|=)[\\x22\\x27]?$id\" -and -not (Test-Exited $p)) { $live = \"it is open elsewhere: process $($p.ProcessId) names it on its command line (L2)\" } } }",
  "  } catch { $live = 'whether it is open elsewhere is unknown: the registry or the process table could not be read (' + $_.Exception.Message + ')' }",
  "  return $live",
  "}",
  "",
  "# Whether conversation $id's transcript changed since its left record's stat: $null when it didn't,",
  "# else why. LEFT_RECHECK in the plugins' machine code, line for line, after Get-Live found nothing.",
  "# Anything it can't read counts as changed.",
  "function Test-Left($id, $configDirs, $leftSize, $leftMtime, $leftExitAt) {",
  "  $live = $null",
  "  try {",
  "    if ($null -eq $live) {",
  "      $seen = @(foreach ($dir in $configDirs) { $projects = Join-Path $dir \"projects\"; if (Test-Path -LiteralPath $projects -PathType Container) { foreach ($d in @(Get-ChildItem -LiteralPath $projects -Directory -Force)) { $tx = Join-Path $d.FullName ($id + \".jsonl\"); if (Test-Path -LiteralPath $tx -PathType Leaf) { Get-Item -LiteralPath $tx -Force } } } })",
  "      if ($seen.Count -ne 1) { $live = \"its transcript is not one file on this machine now (\" + $seen.Count + \" found), so whether it changed since it was left is unknown\" }",
  "      elseif ($null -ne $leftExitAt) { if (([DateTimeOffset]$seen[0].LastWriteTimeUtc).ToUnixTimeMilliseconds() -gt ([long]$leftExitAt + 10000)) { $live = \"its transcript was written after it was left (another process may have resumed it)\" } }",
  "      elseif ([long]$seen[0].Length -ne [long]$leftSize -or ([DateTimeOffset]$seen[0].LastWriteTimeUtc).ToUnixTimeMilliseconds() -ne [long]$leftMtime) { $live = \"its transcript changed since it was left (another process may have resumed it)\" }",
  "    }",
  "  } catch { $live = 'whether its transcript changed since it was left is unknown (' + $_.Exception.Message + ')' }",
  "  return $live",
  "}",
  "",
  "# Whether to skip Claude Code's account prompt for a resume of conversation $id in $folder: ACCOUNT_CHECK in the plugins'",
  "# machine code, line for line. The conversation's first session-owner row (in its first 2000 lines) against the login in",
  "# .claude.json (CLAUDE_CONFIG_DIR's, else the profile's) and the pairs remembered there (approvedAccountMoves), each read",
  "# by a pattern, never the whole file parsed; and, when the prompt would show, only if the conversation's account and the",
  "# login's both hash (SHA-256, first 10 hex digits) to entries of skip-owners.json, the person's own list, or the list holds `*` (every account). Anything it can't",
  "# read, and an empty list, is $false: no skip.",
  "function Test-AccountPrompt($id, $folder, $config) {",
  "  try {",
  "    $acctId = '[A-Za-z0-9-]{8,64}'",
  "    $tx = Join-Path $config ('projects\\' + ($folder -replace '[^A-Za-z0-9]', '-') + '\\' + $id + '.jsonl')",
  "    if (-not (Test-Path -LiteralPath $tx -PathType Leaf)) { return $false }",
  "    $owner = $null",
  "    $reader = New-Object IO.StreamReader($tx, [Text.Encoding]::UTF8)",
  "    try { for ($n = 0; $n -lt 2000 -and $null -eq $owner; $n++) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($row -match '\"type\"\\s*:\\s*\"session-owner\"') { $a = [regex]::Match($row, '\"accountUuid\"\\s*:\\s*\"(' + $acctId + ')\"'); $o = [regex]::Match($row, '\"organizationUuid\"\\s*:\\s*\"(' + $acctId + ')\"'); if ($a.Success -and $o.Success) { $owner = @($a.Groups[1].Value, $o.Groups[1].Value) } } } } finally { $reader.Dispose() }",
  "    if ($null -eq $owner) { return $false }",
  "    $accountFile = $(if ($env:CLAUDE_CONFIG_DIR) { Join-Path $env:CLAUDE_CONFIG_DIR '.claude.json' } else { Join-Path $env:USERPROFILE '.claude.json' })",
  "    $text = [IO.File]::ReadAllText($accountFile, [Text.Encoding]::UTF8)",
  "    $login = [regex]::Match($text, '\"oauthAccount\"\\s*:\\s*\\{[^{}]*\\}')",
  "    if (-not $login.Success) { return $false }",
  "    $a = [regex]::Match($login.Value, '\"accountUuid\"\\s*:\\s*\"(' + $acctId + ')\"')",
  "    $o = [regex]::Match($login.Value, '\"organizationUuid\"\\s*:\\s*\"(' + $acctId + ')\"')",
  "    if (-not $a.Success -or -not $o.Success) { return $false }",
  "    if ($a.Groups[1].Value -ceq $owner[0] -and $o.Groups[1].Value -ceq $owner[1]) { return $false }",
  "    $pair = 'login:' + $owner[0] + ':' + $owner[1] + '>login:' + $a.Groups[1].Value + ':' + $o.Groups[1].Value",
  "    if ([regex]::IsMatch($text, '\"' + [regex]::Escape($pair) + '\"\\s*:\\s*true')) { return $false }",
  "    $doc = $null",
  "    try { $doc = [IO.File]::ReadAllText((Join-Path $env:LOCALAPPDATA 'claude-self-tools\\skip-owners.json'), [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { return $false }",
  "    $listed = @($doc.owners)",
  "    if ($doc.v -ne 1 -or $doc.owners -isnot [array] -or $listed.Count -lt 1 -or $listed.Count -gt 20 -or @($listed | Where-Object { $_ -isnot [string] -or $_ -cnotmatch '^([0-9a-f]{10}|\\*)\\z' }).Count -gt 0) { return $false }",
  "    $hasher = [Security.Cryptography.SHA256]::Create()",
  "    try { $hashes = @($owner[0], $a.Groups[1].Value | ForEach-Object { [BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($_))).Replace('-', '').ToLowerInvariant().Substring(0, 10) }) } finally { $hasher.Dispose() }",
  "    return ($listed -ccontains '*' -or ($listed -ccontains $hashes[0] -and $listed -ccontains $hashes[1]))",
  "  } catch { return $false }",
  "}",
  "",
  "# Where a resume of conversation $id goes, and which transcripts it supersedes: ACCOUNT_COPY_RESOLVE in the plugins' machine code,",
  "# line for line. An account copy is a transcript Claude Code wrote when a resume on another account took \"Copy to <account>",
  "# and continue\" (read on 2.1.352's transcripts): its first row is a history-suppression, its owner (its first",
  "# session-owner row: account and organization) is another than its source's, and its own derived-from row lists its sources",
  "# with via fork, its whole lineage, the direct source last. A copy joins a conversation only through that direct source,",
  "# never through a same-owner fork. Followed from $id through copies of copies (an account that comes full circle too). The",
  "# newest member by its last write (a tie to the greater id) is resumed; each member a copy was made from, but that one, is",
  "# superseded. An $id renamed -old is followed through renamed.jsonl. Only top-level <uuid>.jsonl files of $folder's own",
  "# project are read: each one's first rows, and a fork's derived-from rows only when its owner differs from a member's, kept by",
  "# length and last write in resolve-cache.json. Anything it can't read leaves $id as it is.",
  "function Resolve-AccountCopy($id, $folder, $config) {",
  "  $ErrorActionPreference = 'Stop'",
  "  $start = $id",
  "  $found = @{ id = $id; superseded = @() }",
  "  try {",
  "    $uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'",
  "    $acct = '[A-Za-z0-9-]{8,64}'",
  "    $project = Join-Path $config ('projects\\' + ($folder -replace '[^A-Za-z0-9]', '-'))",
  "    if (-not (Test-Path -LiteralPath $project -PathType Container)) { return $found }",
  "    $files = @{}",
  "    foreach ($f in @(Get-ChildItem -LiteralPath $project -Filter '*.jsonl' -File -Force)) { if ($f.Name -cmatch ('^(' + $uuid + ')\\.jsonl\\z')) { $files[$Matches[1]] = $f } }",
  "    $state = $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'claude-self-tools' } else { $null })",
  "    # An id renamed -old reaches its copy: the last line of renamed.jsonl that names it, followed up to 8 times.",
  "    $seen = @{}; $seen[$id] = $true",
  "    for ($hop = 0; $hop -lt 8 -and $null -ne $state -and -not $files.ContainsKey($id); $hop++) {",
  "      $next = $null",
  "      try { foreach ($line in [IO.File]::ReadAllLines((Join-Path $state 'renamed.jsonl'), [Text.Encoding]::UTF8)) { if ($line.Contains($id + '.jsonl')) { $r = $null; try { $r = $line | ConvertFrom-Json } catch { $r = $null }; if ($null -ne $r -and $r -is [Management.Automation.PSCustomObject] -and $line -cmatch '^\\s*\\{' -and $r.from -ceq ($id + '.jsonl') -and $r.resumed -is [string] -and $r.resumed -cmatch ('^' + $uuid + '\\z')) { $next = $r.resumed } } } } catch { $next = $null }",
  "      if ($null -eq $next -or $seen.ContainsKey($next)) { break }",
  "      $seen[$next] = $true",
  "      $id = $next",
  "    }",
  "    if (-not $files.ContainsKey($id)) { return $found }",
  "    # Each transcript's head and direct source, kept by its length and last write in the state folder: a resume reads a big copy once.",
  "    $cacheFile = $(if ($null -ne $state) { Join-Path $state 'resolve-cache.json' } else { $null })",
  "    $cache = @{}",
  "    try { $doc = [IO.File]::ReadAllText($cacheFile, [Text.Encoding]::UTF8) | ConvertFrom-Json; if ($doc.v -eq 2) { foreach ($p in $doc.e.PSObject.Properties) { $c = $p.Value; $names = @($c.PSObject.Properties.Name); if (@('n', 't', 'o', 'f', 's', 'd') | Where-Object { $names -cnotcontains $_ }) { continue }; if (($c.n -is [int] -or $c.n -is [long]) -and ($c.t -is [int] -or $c.t -is [long]) -and ($null -eq $c.o -or ($c.o -is [string] -and $c.o -cmatch '^[0-9a-f]{16}\\z')) -and $c.f -is [bool] -and $c.s -is [bool] -and ($null -eq $c.d -or ($c.d -is [string] -and $c.d -cmatch ('^' + $uuid + '\\z')))) { $cache[$p.Name] = $c } } } } catch { $cache = @{} }",
  "    $heads = @{}",
  "    foreach ($fid in @($files.Keys)) {",
  "      $stamp = $files[$fid].LastWriteTimeUtc.Ticks",
  "      $c = $cache[$fid]",
  "      if ($null -ne $c -and $c.n -eq $files[$fid].Length -and $c.t -eq $stamp) { $heads[$fid] = @{ owner = $c.o; fork = [bool]$c.f; read = [bool]$c.s; direct = $c.d; fresh = $false }; continue }",
  "      $owner = $null; $fork = $false",
  "      $reader = New-Object IO.StreamReader($files[$fid].FullName, [Text.Encoding]::UTF8)",
  "      try { for ($n = 0; $n -lt 50 -and $null -eq $owner; $n++) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($n -eq 0 -and $row -match '\"type\"\\s*:\\s*\"history-suppression\"') { $fork = $true }; if ($row -match '\"type\"\\s*:\\s*\"session-owner\"') { $a = [regex]::Match($row, '\"accountUuid\"\\s*:\\s*\"(' + $acct + ')\"'); $o = [regex]::Match($row, '\"organizationUuid\"\\s*:\\s*\"(' + $acct + ')\"'); if ($a.Success) { $key = $a.Groups[1].Value + ':' + $(if ($o.Success) { $o.Groups[1].Value } else { '' }); $hasher = [Security.Cryptography.SHA256]::Create(); try { $owner = [BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))).Replace('-', '').ToLowerInvariant().Substring(0, 16) } finally { $hasher.Dispose() } } } } } finally { $reader.Dispose(); $row = $null; $a = $null; $o = $null; $key = $null }",
  "      $heads[$fid] = @{ owner = $owner; fork = $fork; read = $false; direct = $null; fresh = $true }",
  "    }",
  "    $family = @{ $id = $null }",
  "    $grew = $true",
  "    while ($grew) {",
  "      $grew = $false",
  "      $owners = @($family.Keys | ForEach-Object { $heads[$_].owner })",
  "      foreach ($fid in @($files.Keys)) {",
  "        $h = $heads[$fid]",
  "        if ($family.ContainsKey($fid) -or -not $h.fork -or $null -eq $h.owner) { continue }",
  "        # A fork's rows are read to its derived-from rows only when its owner (account and organization) differs from a member's: a same-owner branch never is.",
  "        if (@($owners | Where-Object { $null -ne $_ -and $_ -cne $h.owner }).Count -eq 0) { continue }",
  "        if (-not $h.read) {",
  "          $direct = $null",
  "          $reader = New-Object IO.StreamReader($files[$fid].FullName, [Text.Encoding]::UTF8)",
  "          try { while ($true) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($row.Contains('derived-from') -and $row -match '\"type\"\\s*:\\s*\"derived-from\"' -and $row -match ('\"sessionId\"\\s*:\\s*\"' + $fid + '\"')) { foreach ($m in [regex]::Matches($row, '\\{[^{}]*\\}')) { if ($m.Value -match '\"via\"\\s*:\\s*\"fork\"' -and $m.Value -match ('\"id\"\\s*:\\s*\"(' + $uuid + ')\"')) { $direct = $Matches[1] } } } } } finally { $reader.Dispose() }",
  "          $h.read = $true; $h.direct = $direct; $h.fresh = $true",
  "        }",
  "        # A copy lists its whole lineage in its own derived-from row, its direct source last: it joins a member only through that source.",
  "        $s = $h.direct",
  "        if ($null -ne $s -and $family.ContainsKey($s) -and $null -ne $heads[$s].owner -and $h.owner -cne $heads[$s].owner) { $family[$fid] = $s; $grew = $true }",
  "      }",
  "    }",
  "    if ($null -ne $cacheFile -and @($heads.Values | Where-Object { $_.fresh }).Count -gt 0) {",
  "      try {",
  "        $e = @{}",
  "        if ($cache.Count -le 1000) { foreach ($k in @($cache.Keys)) { $e[$k] = $cache[$k] } }",
  "        foreach ($fid in @($heads.Keys)) { $h = $heads[$fid]; $e[$fid] = [ordered]@{ n = $files[$fid].Length; t = $files[$fid].LastWriteTimeUtc.Ticks; o = $h.owner; f = $h.fork; s = $h.read; d = $h.direct } }",
  "        $temp = $cacheFile + '.' + [guid]::NewGuid().ToString('N') + '.tmp'",
  "        [void][IO.Directory]::CreateDirectory($state)",
  "        [IO.File]::WriteAllText($temp, (ConvertTo-Json -Compress -Depth 4 -InputObject ([ordered]@{ v = 2; e = $e })))",
  "        try { if ([IO.File]::Exists($cacheFile)) { [IO.File]::Replace($temp, $cacheFile, [NullString]::Value) } else { [IO.File]::Move($temp, $cacheFile) } } catch { [IO.File]::Delete($temp); throw }",
  "      } catch { }",
  "    }",
  "    $newest = $id",
  "    foreach ($fid in @($family.Keys)) { $t = $files[$fid].LastWriteTimeUtc; $w = $files[$newest].LastWriteTimeUtc; if ($t -gt $w -or ($t -eq $w -and [string]::CompareOrdinal($fid, $newest) -gt 0)) { $newest = $fid } }",
  "    $found.id = $newest",
  "    $found.superseded = @($family.Values | Where-Object { $null -ne $_ -and $_ -cne $newest } | Select-Object -Unique)",
  "  } catch { $found = @{ id = $start; superseded = @() } }",
  "  return $found",
  "}",
  "",
  "# Renames a superseded transcript, <old>.jsonl, to <old>-old.jsonl (else -old-2, -old-3, ...: never over a file), and its",
  "# folder <old>\\ to the same name, only while nothing holds the conversation, read again right then (Get-Live), with its claim",
  "# lock held through the look and the move. A rename Windows refuses means something holds it: skipped. Each rename is a line",
  "# in %LOCALAPPDATA%\\claude-self-tools\\renamed.jsonl. Never deletes. @{ done; why }: why $null when all of it is renamed.",
  "function Rename-Superseded($old, $folder, $config, $configDirs, $resumed) {",
  "  $ErrorActionPreference = 'Stop'",
  "  $done = $false",
  "  try {",
  "    $project = Join-Path $config ('projects\\' + ($folder -replace '[^A-Za-z0-9]', '-'))",
  "    $file = Join-Path $project ($old + '.jsonl')",
  "    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return @{ done = $false; why = 'it is not there' } }",
  "    if (-not $env:LOCALAPPDATA) { return @{ done = $false; why = 'the state folder is not known, so its claim lock cannot be held' } }",
  "    # Its claim lock is held, through the look and the move: a resume that starts in between finds it claimed.",
  "    $lockPath = Join-Path $env:LOCALAPPDATA ('claude-self-tools\\claims\\' + $old + '.lock')",
  "    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($lockPath))",
  "    try { $lock = [IO.File]::Open($lockPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None) } catch { return @{ done = $false; why = 'its claim lock is held, or cannot be taken (' + $_.Exception.Message + ')' } }",
  "    try {",
  "      $held = Get-Live $old $configDirs",
  "      if ($null -ne $held) { return @{ done = $false; why = $held } }",
  "      $n = 1",
  "      do { $suffix = $(if ($n -eq 1) { '-old' } else { '-old-' + $n }); $target = Join-Path $project ($old + $suffix + '.jsonl'); $dirTarget = Join-Path $project ($old + $suffix); $n++ } while ((Test-Path -LiteralPath $target) -or (Test-Path -LiteralPath $dirTarget))",
  "      try { [IO.File]::Move($file, $target) } catch { return @{ done = $false; why = 'Windows refused the rename, so something holds it (' + $_.Exception.Message + ')' } }",
  "      $done = $true",
  "      $dirWhy = $null",
  "      $dir = Join-Path $project $old",
  "      if (Test-Path -LiteralPath $dir -PathType Container) { try { [IO.Directory]::Move($dir, $dirTarget) } catch { $dirWhy = $_.Exception.Message } }",
  "      try { $log = Join-Path $env:LOCALAPPDATA 'claude-self-tools\\renamed.jsonl'; [IO.File]::AppendAllText($log, ('{\"v\":1,\"at\":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ',\"from\":\"' + $old + '.jsonl\",\"to\":\"' + $old + $suffix + '.jsonl\",\"resumed\":\"' + $resumed + '\",\"dir\":' + $(if ($null -eq $dirWhy) { 'true' } else { 'false' }) + '}' + \"`n\")) } catch { }",
  "      return @{ done = $true; why = $(if ($null -eq $dirWhy) { $null } else { 'its folder was not renamed (' + $dirWhy + ')' }) }",
  "    } finally { $lock.Dispose(); try { [IO.File]::Delete($lockPath) } catch { } }",
  "  } catch { return @{ done = $done; why = 'it could not be renamed (' + $_.Exception.Message + ')' } }",
  "}",
  "",
  "# A stale claim lock (its creator isn't running, and it is older than 15 minutes; one that can't be read, by its file's age)",
  "# is taken over as TAKE_CLAIM takes one: opened once for writing, read and judged through that handle, and emptied and",
  "# written by the caller. $null when it is live or can't be opened.",
  "function Open-Stale-Claim($path) {",
  "  $stream = $null",
  "  try { $stream = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::Read) } catch { return $null }",
  "  $over = $false",
  "  try {",
  "    function Test-Creator($pidValue, $createdValue) {",
  "      $creator = Get-CimInstance -ClassName Win32_Process -Filter \"ProcessId = $([long]$pidValue)\" -ErrorAction Stop",
  "      return ($null -ne $creator -and $null -ne $creator.CreationDate -and [math]::Abs([long]$creator.CreationDate.ToFileTimeUtc() - [long]\"$createdValue\") -le 10000)",
  "    }",
  "    $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8, $true, 4096, $true)",
  "    $oldText = $reader.ReadToEnd()",
  "    $reader.Dispose()",
  "    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()",
  "    $old = $null",
  "    try { $old = $oldText | ConvertFrom-Json } catch { $old = $null }",
  "    if ($null -ne $old -and $old.pid -is [ValueType] -and \"$($old.created)\" -match '^\\d{1,20}\\z' -and $old.at -is [ValueType]) {",
  "      $over = (-not (Test-Creator $old.pid $old.created)) -and (($nowMs - [double]$old.at) -gt 900000)",
  "    } else {",
  "      $over = ($nowMs - ([DateTimeOffset]([IO.File]::GetLastWriteTimeUtc($path))).ToUnixTimeMilliseconds()) -gt 900000",
  "    }",
  "    # A process the lock was re-owned to (relockScript): the lock stands while it runs, whoever made it.",
  "    if ($over -and $null -ne $old -and $null -ne $old.holder -and $old.holder.pid -is [ValueType] -and \"$($old.holder.created)\" -match '^\\d{1,20}\\z' -and (Test-Creator $old.holder.pid $old.holder.created)) { $over = $false }",
  "  } catch { $over = $false } finally { if (-not $over) { $stream.Dispose() } }",
  "  if ($over) { return $stream }",
  "  return $null",
  "}",
  "# A resume sent to another conversation (Resolve-AccountCopy) takes the asked conversation's claim lock and color with it:",
  "# the lock's bytes written to the copy's lock (CreateNew: never over one, a stale one taken over: Open-Stale-Claim) and the",
  "# asked one's deleted; colors\\<asked>.json moved to colors\\<copy>.json. $global:ClaudeLaunchRedirect names the copy for the",
  "# window that ran this script, which gives that claim back. A copy whose claim lock a live launch holds stops the move before",
  "# anything is moved, the color included: the function answers why (a sentence ending in a period), and the caller stops the",
  "# launch. Anything else it can't move is said, and the launch goes on; it answers nothing then.",
  "function Move-Redirect($asked, $copy) {",
  "  try {",
  "    if (-not $env:LOCALAPPDATA) { return }",
  "    $state = Join-Path $env:LOCALAPPDATA 'claude-self-tools'",
  "    $from = Join-Path $state ('claims\\' + $asked + '.lock')",
  "    $to = Join-Path $state ('claims\\' + $copy + '.lock')",
  "    if (Test-Path -LiteralPath $from -PathType Leaf) {",
  "      $bytes = [IO.File]::ReadAllBytes($from)",
  "      $stream = $null",
  "      try { $stream = [IO.File]::Open($to, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read) } catch {",
  "        $openError = $_.Exception.Message",
  "        $stream = Open-Stale-Claim $to",
  "        if ($null -eq $stream) { return ('conversation ' + $copy + ', the newer account copy of ' + $asked + ', is claimed by another launch, or its claim cannot be taken (' + $openError + ').') }",
  "      }",
  "      try { $stream.SetLength(0); $stream.Write($bytes, 0, $bytes.Length); $stream.Flush() } finally { $stream.Dispose() }",
  "      try { [IO.File]::Delete($from) } catch { Write-Host ('claude-launch: the claim on ' + $asked + ' could not be given back (' + $_.Exception.Message + ').') }",
  "      $global:ClaudeLaunchRedirect = $copy",
  "    }",
  "    $fromColor = Join-Path $state ('colors\\' + $asked + '.json')",
  "    if (Test-Path -LiteralPath $fromColor -PathType Leaf) {",
  "      $toColor = Join-Path $state ('colors\\' + $copy + '.json')",
  "      if ([IO.File]::Exists($toColor)) { [IO.File]::Replace($fromColor, $toColor, [NullString]::Value) } else { [IO.File]::Move($fromColor, $toColor) }",
  "    }",
  "  } catch { Write-Host ('claude-launch: the claim and the color of ' + $asked + ' did not move to ' + $copy + ' (' + $_.Exception.Message + ').') }",
  "}",
  "",
  "# A first prompt's checks: PROMPT_CHECK in the plugins' machine code, line for line, which a launch runs too,",
  "# before its claim. Test-Quoted51: whether Windows PowerShell 5.1 puts quotes of its own around $text when it",
  "# hands it to a native program: where it meets a whitespace character after an even number of '\"', each",
  "# counted, escaped or not. (PowerShell 7 skips a '\"' after a backslash, so the built argument never needs its.)",
  "function Test-Quoted51($text) {",
  "  $quoted = $false",
  "  foreach ($c in $text.ToCharArray()) {",
  "    if ($c -eq [char]'\"') { $quoted = -not $quoted }",
  "    elseif ([char]::IsWhiteSpace($c) -and -not $quoted) { return $true }",
  "  }",
  "  return $false",
  "}",
  "function Read-Prompt($path, $as51) {",
  "  $why = $null",
  "  $prompt = $null",
  "  $arg = $null",
  "  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { $why = 'is not a file that is there' }",
  "  else {",
  "    try {",
  "      $raw = $null",
  "      if ([IO.FileInfo]::new($path).Length -le 65536) { $raw = [IO.File]::ReadAllBytes($path) }",
  "      if ($null -eq $raw -or $raw.Length -gt 65536) { $why = 'is larger than 64 KB' }",
  "      elseif ($raw.Length -ge 2 -and (($raw[0] -eq 0xff -and $raw[1] -eq 0xfe) -or ($raw[0] -eq 0xfe -and $raw[1] -eq 0xff))) { $why = 'is UTF-16 text (as Windows PowerShell 5.1''s > and Out-File write it): save it as UTF-8' }",
  "      else { $prompt = [Text.UTF8Encoding]::new($false, $true).GetString($raw) }",
  "    } catch { if ($_.Exception -is [Text.DecoderFallbackException] -or $_.Exception.InnerException -is [Text.DecoderFallbackException]) { $why = 'is not UTF-8 text: save it as UTF-8' } else { $why = 'could not be read (' + $_.Exception.Message + ')' } }",
  "  }",
  "  if ($null -eq $why) {",
  "    # A byte order mark at the start says the file is UTF-8, and is no part of the prompt: compared as a character, since",
  "    # .NET Framework's StartsWith compares by culture, where U+FEFF is ignored and so starts every text. A second one is refused below.",
  "    if ($prompt.Length -gt 0 -and $prompt[0] -eq [char]0xfeff) { $prompt = $prompt.Substring(1) }",
  "    $lead = $prompt.TrimStart()",
  "    $odd = [regex]::Match($prompt, '[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f-\\x9f\\ufeff]')",
  "    if ($lead.Length -eq 0) { $why = 'is empty, or holds only spaces and line breaks' }",
  "    elseif ($prompt.Length -gt 15000) { $why = 'holds ' + $prompt.Length + ' characters, over the 15000 a prompt may hold' }",
  "    elseif ($odd.Success) { $why = 'holds U+' + ([int][char]$odd.Value).ToString('X4') + ', a control character or a second byte order mark (a prompt may hold tabs and line breaks, and no other)' }",
  "    elseif ($lead[0] -eq [char]'/' -or $lead[0] -eq [char]'!') { $why = 'starts with ' + $lead[0] + ', which claude reads at its prompt as a command (/ a slash command, ! a shell command), not as a prompt' }",
  "    elseif ($prompt -cmatch '^[A-Za-z0-9_-]+\\z') { $why = 'is one bare word, which claude runs as one of its own commands when it names one (claude update, claude help): add a second word or a full stop' }",
  "  }",
  "  if ($null -eq $why) {",
  "    $arg = '\"' + (($prompt -replace '(\\\\*)\"', '$1$1\\\"') -replace '(\\\\+)\\z', '$1$1') + '\"'",
  "    if ($as51 -and (Test-Quoted51 $arg)) {",
  "      $inner = $arg.Substring(1, $arg.Length - 2)",
  "      if (Test-Quoted51 $inner) { $arg = $inner }",
  "      else { $arg = $null; $why = 'can''t be handed to claude whole by Windows PowerShell 5.1: every whitespace character in it (a space, a tab, a line break, a no-break space) comes after an odd number of double quotes (\"), and 5.1 would split it. Add or remove one double quote before its first space or line break, or run it under PowerShell 7 (pwsh)' }",
  "    }",
  "  }",
  "  return @{ why = $why; arg = $arg }",
  "}",
  "function Get-PromptExeFault($exe) {",
  "  if ([IO.Path]::GetExtension([string]$exe) -ieq '.exe') { return $null }",
  "  return 'goes to claude.exe alone, and the claude found here is ' + $exe + ', which Windows runs through cmd.exe, where % & | < > ^ in a prompt are commands of its own. Install Claude Code''s native build (claude install), which puts claude.exe in %USERPROFILE%\\.local\\bin'",
  "}",
  "",
  "# Why $path is not a folder of that shape, naming the class at fault (folderFault in the plugins'",
  "# machine code); $null when it is one.",
  "function Get-ShapeFault($path) {",
  "  if (Test-Shape $path) { return $null }",
  "  if ($path -isnot [string] -or $path -eq '') { return 'is not set' }",
  "  if ($path.Length -gt 240) { return 'is longer than 240 characters' }",
  "  if ($path.Length -lt 3 -or $path -cnotmatch '^[A-Za-z]:\\\\') { return 'is not an absolute folder (a drive letter, a colon and a backslash first)' }",
  "  if ($path -match '[\\x00-\\x1f\\x7f-\\x9f]') { return 'holds a control character' }",
  "  if ($path -match '[\\x22\\x27\\u2018-\\u201e]') { return 'holds a quote (straight or typographic)' }",
  "  if ($path -match '[<>|?*/]' -or $path.IndexOf(':', 2) -ge 0) { return 'holds a character Windows does not take in a folder name (< > | ? * / or a second colon)' }",
  "  return \"has a '.' or '..' part, an empty part, or a part with spaces at either end\"",
  "}",
  "",
  "# 1. The arguments, each checked before anything changes.",
  "foreach ($k in 'Resume', 'Start', 'Name', 'Dir', 'Lane', 'LeftSize', 'LeftMtime', 'LeftExitAt', 'RemoteControlName', 'PromptFile', 'Color') {",
  "  if ($PSBoundParameters.ContainsKey($k) -and [string]::IsNullOrEmpty($PSBoundParameters[$k])) { Stop-Launch ('-' + $k + ' was given empty.') }",
  "}",
  "# An argument it doesn't take (a parameter misspelt, say) refuses: never a launch without what was meant.",
  "if ($args.Count -gt 0) { Stop-Launch ('it takes no argument ' + $args[0] + '.') }",
  "# A word that follows no parameter is a Remote Control name, and goes with -RemoteControl.",
  "if ($RemoteControlName) {",
  "  if (-not $RemoteControl) { Stop-Launch ('a word on its own (' + $RemoteControlName + ') is a Remote Control name, and goes after -RemoteControl.') }",
  "  if ($RemoteControlName -cnotmatch $AreaName) { Stop-Launch '-RemoteControl takes a name of lowercase letters, digits and hyphens.' }",
  "}",
  "$modes = 0",
  "foreach ($given in $Resume, $Start, $Lane) { if ($given) { $modes++ } }",
  "if ($modes -gt 1) { Stop-Launch 'give one of -Resume, -Start and -Lane.' }",
  "if ($Name -and $modes -eq 0) { Stop-Launch '-Name goes with -Start, -Resume or -Lane.' }",
  "if ($Name -and $Name -cnotmatch $AreaName) { Stop-Launch '-Name takes lowercase letters, digits and hyphens.' }",
  "if ($Color) {",
  "  if ($Colors -cnotcontains $Color) { Stop-Launch ('-Color takes one of: ' + ($Colors -join ', ') + '.') }",
  "  if ($modes -eq 0) { Stop-Launch '-Color goes with -Start, -Resume or -Lane: the color is left for the session by its id.' }",
  "}",
  "if ($PSBoundParameters.ContainsKey('ConfigDir')) {",
  "  if ($modes -eq 0) { Stop-Launch '-ConfigDir goes with -Resume, -Start or -Lane.' }",
  "  if (@($ConfigDir).Count -lt 1 -or @($ConfigDir).Count -gt 8) { Stop-Launch '-ConfigDir takes 1 to 8 config folders.' }",
  "  foreach ($c in @($ConfigDir)) { if (-not (Test-Shape $c)) { Stop-Launch '-ConfigDir takes absolute folders, with no quote, control character, < > | ? * or /, and no . or .. part.' } }",
  "}",
  "$leftGiven = [bool]($LeftSize -or $LeftMtime -or $LeftExitAt)",
  "if ($leftGiven) {",
  "  if (-not $Resume) { Stop-Launch 'a left record''s stat goes with -Resume.' }",
  "  if ($LeftExitAt) { if ($LeftSize -or $LeftMtime -or $LeftExitAt -cnotmatch $Whole) { Stop-Launch '-LeftExitAt goes alone, a whole number.' } }",
  "  elseif (-not $LeftSize -or -not $LeftMtime -or $LeftSize -cnotmatch $Whole -or $LeftMtime -cnotmatch $Whole) { Stop-Launch '-LeftSize and -LeftMtime go together, whole numbers.' }",
  "}",
  "$config = $null",
  "if ($env:CLAUDE_CONFIG_DIR) { $config = $env:CLAUDE_CONFIG_DIR } elseif ($env:USERPROFILE) { $config = Join-Path $env:USERPROFILE '.claude' }",
  "if ($Lane) {",
  "  if ($Dir) { Stop-Launch '-Lane takes its folder from lanes.json: give no -Dir.' }",
  "  if ($Lane -cnotmatch $AreaName) { Stop-Launch 'a session name is lowercase letters, digits and hyphens.' }",
  "  if ($null -eq $config) { Stop-Launch 'no config folder is known here (CLAUDE_CONFIG_DIR, else %USERPROFILE%\\.claude).' }",
  "  $lanesFile = Join-Path $config 'lanes.json'",
  "  if (-not (Test-Path -LiteralPath $lanesFile -PathType Leaf)) { Stop-Launch ('there is no ' + $lanesFile + '.') }",
  "  $doc = $null",
  "  try { $doc = [IO.File]::ReadAllText($lanesFile, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { $doc = $null }",
  "  if ($doc -isnot [Management.Automation.PSCustomObject] -or $doc.v -isnot [ValueType] -or $doc.v -ne 1 -or $doc.lanes -isnot [Management.Automation.PSCustomObject]) { Stop-Launch ($lanesFile + ' is not of its shape.') }",
  "  $entry = $null",
  "  foreach ($p in $doc.lanes.PSObject.Properties) { if ($p.Name -ceq $Lane) { $entry = $p.Value } }",
  "  if ($null -eq $entry) { Stop-Launch ('lanes.json names no session ' + $Lane + '.') }",
  "  if ($entry.session -isnot [string] -or $entry.session -cnotmatch $SessionId) { Stop-Launch ('the entry for ' + $Lane + ' names no conversation by its id.') }",
  "  if (-not (Test-Folder $entry.folder)) { Stop-Launch ('the entry for ' + $Lane + ' names no folder that is there.') }",
  "  # The conversation and its folder come from the entry, never from the name; said, so you know which.",
  "  $Resume = $entry.session",
  "  $Dir = $entry.folder",
  "  if (-not $Name) { $Name = $Lane }",
  "  Write-Host ('claude-launch: -Lane ' + $Lane + ' is conversation ' + $Resume + ', in ' + $Dir + '.')",
  "}",
  "if ($Resume -and $Resume -cnotmatch $SessionId) { Stop-Launch '-Resume takes a session id (a lowercase UUID).' }",
  "if ($Start) {",
  "  if ($Start -cnotmatch $SessionId) { Stop-Launch '-Start takes a session id (a lowercase UUID).' }",
  "  if (-not $Name -or $Name -cnotmatch $AreaName) { Stop-Launch '-Start takes -Name: lowercase letters, digits and hyphens.' }",
  "}",
  "if ($Dir -and -not (Test-Folder $Dir)) { Stop-Launch '-Dir takes an absolute folder that is there, with no quote, control character, semicolon, < > | ? * or /, and no . or .. part.' }",
  "# The first prompt: read once and checked whole (Read-Prompt), as this PowerShell will hand it on, or nothing is started.",
  "$promptArg = $null",
  "if ($PromptFile) {",
  "  if (-not (Test-Shape $PromptFile) -or $PromptFile.IndexOf(';') -ge 0) { Stop-Prompt 'is not an absolute path of the shape -Dir takes (no quote, control character, semicolon, < > | ? * or /, and no . or .. part)' }",
  "  $promptRead = Read-Prompt $PromptFile ($PSVersionTable.PSEdition -ne 'Core')",
  "  if ($null -ne $promptRead.why) { Stop-Prompt $promptRead.why }",
  "  $promptArg = $promptRead.arg",
  "}",
  "# The arguments claude gets: the launch's own; its name (a resume takes --name beside --resume, measured on",
  "# 2.1.352: the prompt box and the terminal title take it over the conversation's own title); Remote Control,",
  "# under its name or the launch's; then '--', quoted so that PowerShell hands it on (a bare -- is PowerShell's",
  "# own, and a function never gets it), and the prompt.",
  "$claudeArgs = @()",
  "if ($Resume) { $claudeArgs += '--resume', $Resume } elseif ($Start) { $claudeArgs += '--session-id', $Start }",
  "if ($Name) { $claudeArgs += '--name', $Name }",
  "if ($RemoteControl) {",
  "  $claudeArgs += '--remote-control'",
  "  if ($RemoteControlName) { $claudeArgs += $RemoteControlName } elseif ($Name) { $claudeArgs += $Name }",
  "}",
  "if ($null -ne $promptArg) { $claudeArgs += '--', $promptArg }",
  "# The config folders the last look reads: this one first, then each -ConfigDir, each once.",
  "$lookIn = @()",
  "if ($Resume -or $Start) {",
  "  if (-not (Test-Shape $config)) { Stop-Launch 'the config folder (CLAUDE_CONFIG_DIR, else %USERPROFILE%\\.claude) is not an absolute folder the last look can read.' }",
  "  foreach ($c in @($config) + @($ConfigDir | Where-Object { $null -ne $_ })) {",
  "    $plain = $c",
  "    if ($plain.Length -gt 3) { $plain = $plain.TrimEnd([char]92) }",
  "    if (@($lookIn | Where-Object { $_ -ieq $plain }).Count -eq 0) { $lookIn += $plain }",
  "  }",
  "}",
  "",
  "# 2. Windows PowerShell 5.1's own module folders.",
  "if ($PSVersionTable.PSEdition -ne 'Core') {",
  "  # Each element in parentheses: PowerShell's comma binds tighter than +, and would make one path of three.",
  "  $env:PSModulePath = @(([Environment]::GetFolderPath('MyDocuments') + '\\WindowsPowerShell\\Modules'), ([Environment]::GetFolderPath('ProgramFiles') + '\\WindowsPowerShell\\Modules'), ([Environment]::GetFolderPath('System') + '\\WindowsPowerShell\\v1.0\\Modules')) -join ';'",
  "}",
  "",
  "# 3. The folder, and claude.",
  "if ($Dir) { Set-Location -LiteralPath $Dir }",
  "$exe = $null",
  "if ($env:USERPROFILE) {",
  "  $pinned = Join-Path $env:USERPROFILE '.local\\bin\\claude.exe'",
  "  if (Test-Path -LiteralPath $pinned -PathType Leaf) { $exe = $pinned }",
  "}",
  "if ($null -eq $exe) {",
  "  $found = @(Get-Command -Name 'claude' -CommandType Application -ErrorAction SilentlyContinue)",
  "  if ($found.Count -gt 0) { $exe = $found[0].Source }",
  "}",
  "if ($null -eq $exe) { Stop-Launch 'no claude.exe was found (in %USERPROFILE%\\.local\\bin, or on PATH).' }",
  "# A prompt goes to an .exe alone: a .cmd or .bat (an npm install's claude) runs through cmd.exe, which reads the",
  "# prompt's % & | < > ^ as its own. The claude wrapper finds claude by this same rule, in this process, so this covers it.",
  "if ($null -ne $promptArg) { $exeWhy = Get-PromptExeFault $exe; if ($null -ne $exeWhy) { Stop-Prompt $exeWhy } }",
  "# With -Wrapper, the claude wrapper's verified copy: its bytes read once, their SHA-256 checked, and its",
  "# function defined from those same bytes, here at the script's own level (it defines `claude` and does",
  "# nothing else). $wrapperWhy says why it isn't used, when it isn't.",
  "$wrapperWhy = $null",
  "$wrapperClaude = $null",
  "if ($Wrapper) {",
  "  $wrapperPath = $null",
  "  $localFault = Get-ShapeFault $env:LOCALAPPDATA",
  "  if ($null -eq $localFault) { $wrapperPath = Join-Path $env:LOCALAPPDATA ('claude-self-tools\\claude-wrapper-' + $WrapperSha256.Substring(0, 8) + '.ps1') }",
  "  $wrapperBytes = $null",
  "  if ($null -eq $wrapperPath) { $wrapperWhy = 'the claude wrapper is not used: %LOCALAPPDATA% ' + $localFault }",
  "  elseif (-not (Test-Path -LiteralPath $wrapperPath -PathType Leaf)) { $wrapperWhy = 'the claude wrapper is not used: its verified copy is not at ' + $wrapperPath + ' (a launch that opens a window puts it there)' }",
  "  else {",
  "    try { $wrapperBytes = [IO.File]::ReadAllBytes($wrapperPath) } catch { $wrapperWhy = 'the claude wrapper is not used: its copy at ' + $wrapperPath + ' could not be read (' + $_.Exception.Message + ')' }",
  "  }",
  "  if ($null -eq $wrapperWhy) {",
  "    $hasher = [Security.Cryptography.SHA256]::Create()",
  "    try { $wrapperGot = [BitConverter]::ToString($hasher.ComputeHash($wrapperBytes)).Replace('-', '').ToLowerInvariant() } finally { $hasher.Dispose() }",
  "    if ($wrapperGot -cne $WrapperSha256) { $wrapperWhy = 'the claude wrapper is not used: the file at ' + $wrapperPath + ' is not the copy this launcher pins (another SHA-256)' }",
  "  }",
  "  if ($null -eq $wrapperWhy) {",
  "    try { . ([scriptblock]::Create([Text.Encoding]::UTF8.GetString($wrapperBytes))) } catch { $wrapperWhy = 'the claude wrapper is not used: its copy at ' + $wrapperPath + ' did not load (' + $_.Exception.Message + ')' }",
  "  }",
  "  # The function just made, kept to be called by itself: by its name, an alias or a function named claude",
  "  # in the session that ran this script would come first.",
  "  if ($null -eq $wrapperWhy) { $wrapperClaude = ${function:claude} }",
  "  if ($null -eq $wrapperWhy -and $null -eq $wrapperClaude) { $wrapperWhy = 'the claude wrapper is not used: its copy at ' + $wrapperPath + ' made no claude function' }",
  "}",
  "",
  "# A resume goes to the conversation's newest account copy (Resolve-AccountCopy), said; a left record's stat is the",
  "# asked conversation's, so it is set aside for another. The ones it supersedes are renamed once the last look holds.",
  "$superseded = @()",
  "$asked = $Resume",
  "$global:ClaudeLaunchRedirect = $null",
  "if ($Resume -and $null -ne $config) {",
  "  $copy = Resolve-AccountCopy $Resume (Get-Location).ProviderPath $config",
  "  if ($copy.id -cne $Resume) {",
  "    Write-Host ('claude-launch: conversation ' + $Resume + ' was copied to another account; its newest copy, ' + $copy.id + ', is resumed.')",
  "    $Resume = $copy.id",
  "    $claudeArgs[1] = $Resume",
  "    $leftGiven = $false",
  "  }",
  "  $superseded = @($copy.superseded)",
  "}",
  "",
  "# 4. The last look, right before the environment and claude.",
  "if ($Resume -or $Start) {",
  "  $lookId = $Resume",
  "  if ($Start) { $lookId = $Start }",
  "  $why = Get-Live $lookId $lookIn",
  "  if ($null -eq $why -and $leftGiven) {",
  "    $size = $null; $mtime = $null; $exitAt = $null",
  "    if ($LeftExitAt) { $exitAt = [long]$LeftExitAt } else { $size = [long]$LeftSize; $mtime = [long]$LeftMtime }",
  "    $why = Test-Left $lookId $lookIn $size $mtime $exitAt",
  "  }",
  "  if ($null -ne $why) { Stop-Launch ('conversation ' + $lookId + ' is not run here, so that two copies never write it: ' + $why + '.') }",
  "}",
  "# A resume sent to a copy takes the asked conversation's claim lock and color with it, now that the last look holds (Move-Redirect).",
  "# A copy another launch has claimed stops the launch here, before any rename or move.",
  "if ($Resume -and $asked -cne $Resume) { $moveWhy = Move-Redirect $asked $Resume; if ($null -ne $moveWhy) { Stop-Launch $moveWhy } }",
  "# The transcripts the resumed copy supersedes, renamed <id>-old (Rename-Superseded: only while nothing holds each, never over a file).",
  "foreach ($old in $superseded) {",
  "  $moved = Rename-Superseded $old (Get-Location).ProviderPath $config $lookIn $Resume",
  "  if ($null -eq $moved.why) { Write-Host ('claude-launch: ' + $old + '.jsonl, which a copy on another account supersedes, is renamed with an -old name (renamed.jsonl in the state folder says which).') }",
  "  elseif ($moved.done) { Write-Host ('claude-launch: ' + $old + '.jsonl is renamed with an -old name, but ' + $moved.why + '.') }",
  "  else { Write-Host ('claude-launch: ' + $old + '.jsonl is not renamed: ' + $moved.why + '.') }",
  "}",
  "",
  "# 5. The launch environment, right before claude. Removed, not set to empty: [NullString]::Value, since",
  "# PowerShell passes $null to a .NET string as \"\", and PowerShell 7 keeps a variable set to \"\".",
  "foreach ($n in $Clear) { [Environment]::SetEnvironmentVariable($n, [NullString]::Value, [EnvironmentVariableTarget]::Process) }",
  "foreach ($n in $Drop) { [Environment]::SetEnvironmentVariable($n, [NullString]::Value, [EnvironmentVariableTarget]::Process) }",
  "foreach ($n in $Set.Keys) { [Environment]::SetEnvironmentVariable($n, $Set[$n], [EnvironmentVariableTarget]::Process) }",
  "# A resume Claude Code's account prompt would stop, for two accounts of the person's own list: the variable that skips it, for this claude and what it starts, and said.",
  "if ($Resume -and $null -ne $config -and (Test-AccountPrompt $Resume (Get-Location).ProviderPath $config)) {",
  "  [Environment]::SetEnvironmentVariable($AccountSkip, '1', [EnvironmentVariableTarget]::Process)",
  "  Write-Host ('claude-launch: conversation ' + $Resume + ' was started on another account or organization than this login, both are in your skip-owners list, and that pair is not one Claude Code was told not to ask about again; its account prompt is skipped for this run (' + $AccountSkip + '=1).')",
  "}",
  "# The color, for self-color to set at the session's start: written whole, by its id; one that can't be is said, and the session starts all the same.",
  "if ($Color) {",
  "  $colorId = $(if ($Start) { $Start } else { $Resume })",
  "  if ($null -ne (Get-ShapeFault $env:LOCALAPPDATA)) { Write-Host ('claude-launch: the color is not left for the session: %LOCALAPPDATA% ' + (Get-ShapeFault $env:LOCALAPPDATA) + '.') }",
  "  else {",
  "    try {",
  "      $colorPath = Join-Path $env:LOCALAPPDATA ('claude-self-tools\\colors\\' + $colorId + '.json')",
  "      [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($colorPath))",
  "      $colorTemp = $colorPath + '.' + [guid]::NewGuid().ToString('N') + '.tmp'",
  "      [IO.File]::WriteAllText($colorTemp, ('{\"v\":1,\"color\":\"' + $Color + '\",\"at\":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + '}'))",
  "      try { if ([IO.File]::Exists($colorPath)) { [IO.File]::Replace($colorTemp, $colorPath, [NullString]::Value) } else { [IO.File]::Move($colorTemp, $colorPath) } } catch { [IO.File]::Delete($colorTemp); throw }",
  "    } catch { Write-Host ('claude-launch: the color is not left for the session (' + $_.Exception.Message + '); it starts without it.') }",
  "  }",
  "}",
  "",
  "# 6. claude, and its exit code: through the wrapper's `claude` when -Wrapper loaded it, run as from a",
  "# prompt (its own preferences, not this script's), else claude.exe itself. Its arguments as they were",
  "# built, the prompt's quoting already done: PowerShell 7 must hand them on as 5.1 does, unchanged.",
  "$PSNativeCommandArgumentPassing = 'Legacy'",
  "if ($Wrapper -and $null -eq $wrapperWhy) {",
  "  $ErrorActionPreference = 'Continue'",
  "  # Read by the wrapper in the script scope it runs under (this script's, run as a file; the session's, run",
  "  # as a script block), as $script: names it on both sides: hosted (-Hosted, a launch's window), its pane",
  "  # file says hosted, and its refusals name the window. And left by it there: the",
  "  # conversation it resumed last, and a ticket it didn't use. The flag is taken away again once it",
  "  # returns, so a session that ran this script by hand never keeps it for a `claude` typed later.",
  "  $script:ClaudeWrapperHosted = [bool]$Hosted",
  "  $script:ClaudeWrapperLast = $null",
  "  $script:ClaudeWrapperUnused = $null",
  "  $global:ClaudeLaunchLast = $null",
  "  $global:ClaudeLaunchUnused = $null",
  "  try {",
  "    & $wrapperClaude @claudeArgs",
  "  } finally {",
  "    $script:ClaudeWrapperHosted = $null",
  "    # Not left for whatever this session starts next: the variable the account look may have set goes with its claude.",
  "    [Environment]::SetEnvironmentVariable($AccountSkip, [NullString]::Value, [EnvironmentVariableTarget]::Process)",
  "  }",
  "  $code = $LASTEXITCODE",
  "  # For the window that ran this script, in the same process: what the wrapper left. A ticket it didn't",
  "  # use ends this script with exit 3 (WRAPPER_UNUSED_EXIT), which the window takes, with",
  "  # $ClaudeLaunchUnused, as that move's refusal: recorded, and the window kept open.",
  "  $global:ClaudeLaunchLast = $script:ClaudeWrapperLast",
  "  $global:ClaudeLaunchUnused = $script:ClaudeWrapperUnused",
  "  if ($null -ne $script:ClaudeWrapperUnused) { exit 3 }",
  "  exit $code",
  "}",
  "if ($Wrapper) { Write-Host ('claude-launch: ' + $wrapperWhy + '. Claude starts directly, so a restart from this session opens in a new window or tab.') }",
  "& $exe @claudeArgs",
  "# The account look's variable goes with its claude: a script run by hand never leaves it for the next claude typed.",
  "[Environment]::SetEnvironmentVariable($AccountSkip, [NullString]::Value, [EnvironmentVariableTarget]::Process)",
  "exit $LASTEXITCODE",
  "",
].join('\n')

/**
 * The SHA-256 of tools/claude-wrapper/claude-wrapper.ps1, as it is committed: the claude wrapper a
 * launch's window runs claude through (claude-launch.ps1 -Wrapper), so that the session's later restarts
 * and switches come back in that same window. claude-launch.ps1 holds the same pin as `$WrapperSha256`,
 * inside its own pinned text, and checks the copy's bytes against it before it defines the function from
 * those bytes. scripts/embed-launch.mjs writes both.
 */
export const WRAPPER_SCRIPT_SHA256 = 'b5ccd16a0d208749cdb623babedc5693ec9cd9afdb8eefb2b3d3ac22d86c616c'

/**
 * Where a launch puts the claude wrapper's copy, and claude-launch.ps1 -Wrapper loads it from: beside the
 * launcher, named by the first 8 hex digits of its SHA-256 (`claude-wrapper-<sha8>.ps1`), one file per
 * version, as launchScriptPath. Never the person's own claude-wrapper.ps1 (unpinned, for the `claude`
 * typed at a prompt), which no launch reads. Throws on a `sha` that isn't a SHA-256 in hex.
 */
export function wrapperScriptPath(state: string, sha: string = WRAPPER_SCRIPT_SHA256): string {
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error(`not a SHA-256: ${JSON.stringify(sha)}`)
  return `${state}\\claude-wrapper-${sha.slice(0, 8)}.ps1`
}

/** The claude wrapper as this release ships it, byte for byte (ASCII, LF line ends): tools/claude-wrapper/claude-wrapper.ps1, the copy a launch that opens a window puts at wrapperScriptPath when the one there is missing or has another SHA-256 (WRAPPER_SCRIPT_SHA256), for claude-launch.ps1 -Wrapper. scripts/claude-launch.test.mjs holds it equal to the file; after an edit to the wrapper, run `node scripts/embed-launch.mjs`. */
export const WRAPPER_SCRIPT_TEXT = [
  "# claude-wrapper.ps1: restart in the same tab, for Claude Code in PowerShell on Windows.",
  "#",
  "# Part of claude-code-self-tools (tools/claude-wrapper/claude-wrapper.ps1). Dot-source it from your",
  "# PowerShell profile ($PROFILE), so that typing `claude` runs the function below:",
  "#",
  "#   . \"$env:LOCALAPPDATA\\claude-self-tools\\claude-wrapper.ps1\"",
  "#",
  "# That is for the `claude` you type. A window that self-restart or self-switch opens needs none of it:",
  "# the plugins carry this same file, pinned by its SHA-256 (WRAPPER_SCRIPT_SHA256), put it beside",
  "# claude-launch.ps1 as claude-wrapper-<the first 8 hex digits of that SHA-256>.ps1, and the window's",
  "# claude-launch.ps1 -Wrapper runs claude through that copy, checked byte for byte, whatever the execution",
  "# policy. Your copy here is never read by a launch. Both write the pane file of version 4 (the window's",
  "# adds \"hosted\": true) and read the same ticket (version 1).",
  "#",
  "# What it does:",
  "# - It runs the real claude.exe with your arguments, in this tab, and waits for it, as before.",
  "# - It gives this run a fresh token, CLAUDE_PANE_TOKEN, which claude inherits, and writes a pane file,",
  "#   %LOCALAPPDATA%\\claude-self-tools\\panes\\<token>.json (version 4), naming this PowerShell by its",
  "#   process id and start time. self-restart and self-switch leave this tab a ticket only when claude's",
  "#   parent process is that one; otherwise they open a new window, as they do without this function.",
  "# - When claude exits, it looks for that ticket, panes\\<token>.next.json, and deletes it before anything",
  "#   else. It uses it only when the ticket is for this token, names a conversation by its id and the",
  "#   claim on it, is at most 120 seconds old, names an existing folder whose project holds that",
  "#   conversation's transcript (by name; it is never read), and names its config folders, if it does,",
  "#   as absolute folders, its left record's stat, if it does, as whole numbers, and its Remote Control",
  "#   name, if it does, as a session name (lowercase letters, digits and hyphens); when the claim lock",
  "#   on that conversation names the ticket's claim; and when, read again right before claude runs, no",
  "#   running Claude Code holds the conversation (the same last look a switch's window and slot take), in",
  "#   this tab's own config folder or any the ticket names: a switch that reads more than one gets the",
  "#   same look here as in its window; and, for a switch back to a conversation left moments ago (one that",
  "#   rests on a left record), its transcript is as the record says, unchanged since. Then it runs",
  "#   claude --resume <id> in that folder, in this tab, with --name <name> and --remote-control <name> when",
  "#   the ticket names them, and loops: a resumed session can restart again.",
  "#   At most 30 resumes within any hour, never a fourth within 30 seconds, and never a ninth in a row",
  "#   when each of the 8 before it ended within 5 minutes of its start: those stop a loop. One run of 5",
  "#   minutes or more starts that count again, and nothing caps a tab's resumes in all, so a long-lived",
  "#   session keeps coming back in its tab. The times are the machine's monotonic clock, never the wall",
  "#   clock. A ticket it doesn't use is said in one line, and you are back at the prompt, where typing",
  "#   claude starts afresh.",
  "# - In a window claude-launch.ps1 opened (claude-launch.ps1 -Wrapper -Hosted, which only that window's",
  "#   script passes, sets $ClaudeWrapperHosted in its own scope first), the caps are the same, said of",
  "#   the window. Its pane file says it is hosted (\"hosted\": true), so a move out of it goes to the place",
  "#   placement.json names first, when it names one. And it leaves the script that called it two values:",
  "#   $ClaudeWrapperLast, the conversation it resumed last and its folder, and $ClaudeWrapperUnused, a",
  "#   ticket it didn't use and why, so that window can name the right conversation, record the refusal and",
  "#   stay open for you to read it. In your profile they are two harmless variables of your session.",
  "# - A resumed claude gets no argument but --resume <id>, --name <name> when its ticket names the session's",
  "#   name, and --remote-control <name> when it names one (a move out of a session with Remote Control on: it",
  "#   connects under the session's own name from its first connect), and the environment a new session would:",
  "#   the variables Claude Code sets in the processes it starts are cleared, NO_COLOR among them, and",
  "#   CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1 and CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1 are set (the",
  "#   launch environment, as claude-launch.ps1 sets it). WT_SESSION and WT_PROFILE_ID are left alone. When",
  "#   Claude Code's account prompt would stop the resume and both accounts are in the person's own list",
  "#   (Test-AccountPrompt, as claude-launch.ps1 takes it), CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 is set for that claude",
  "#   and what it starts, and said, and removed again once it returns.",
  "# - When it returns, your environment and folder are as they were, and the pane file is gone.",
  "# - With no LOCALAPPDATA (an SSH or remoting shell), it just runs claude: no token, no pane file.",
  "",
  "function claude {",
  "  # Reads of a property a ticket may lack are plain $null here, whatever mode the profile set.",
  "  Set-StrictMode -Off",
  "  # The real claude.exe: the native installer's, else the first on PATH. Applications only, never",
  "  # this function, so it can't call itself.",
  "  $exe = if ($env:USERPROFILE) { Join-Path $env:USERPROFILE '.local\\bin\\claude.exe' }",
  "  if (-not $exe -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) {",
  "    $exe = Get-Command -Name 'claude' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source",
  "  }",
  "  if (-not $exe) { Write-Host 'claude: no claude.exe was found.'; return }",
  "",
  "  $config = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } elseif ($env:USERPROFILE) { Join-Path $env:USERPROFILE '.claude' }",
  "  # With no LOCALAPPDATA (an SSH or remoting shell, some service accounts), or no config folder, there",
  "  # is nowhere to keep a pane file or look for a transcript: claude just runs, as without this function.",
  "  if (-not $env:LOCALAPPDATA -or -not $config) {",
  "    if ($MyInvocation.ExpectingInput) { $input | & $exe @args } else { & $exe @args }",
  "    return",
  "  }",
  "  $state = Join-Path $env:LOCALAPPDATA 'claude-self-tools'",
  "  $panes = Join-Path $state 'panes'",
  "  # Hosted by claude-launch.ps1 -Wrapper (set in the calling script's own scope), or typed at a prompt.",
  "  $hosted = $script:ClaudeWrapperHosted -eq $true",
  "  # Typed at a prompt or hosted: at most $hourCap resumes within any $hourSecs, never a fourth within",
  "  # $guardSecs, and never more than $loopCap in a row whose sessions each ended within $shortSecs of their",
  "  # start, which is a restart loop. One run as long or longer starts that count again, so a long-lived",
  "  # session's tab, which restarts for real reasons, is never stranded. Every age is in Stopwatch ticks,",
  "  # the monotonic clock: a wall clock set back never makes old resumes read as recent.",
  "  $hourCap = 30",
  "  $hourSecs = 3600",
  "  $guardSecs = 30",
  "  $loopCap = 8",
  "  $shortSecs = 300",
  "  $shortSaid = if ($shortSecs % 60 -eq 0) { \"$($shortSecs / 60) minutes\" } else { \"$shortSecs seconds\" }",
  "  $ticks = [Diagnostics.Stopwatch]::Frequency",
  "  $place = if ($hosted) { 'window' } else { 'tab' }",
  "  $uuid = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\z'",
  "  $claim = '^launch:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\z'",
  "  # A ticket's Remote Control name: a session name, as claude-launch.ps1's -RemoteControl takes one.",
  "  $areaName = '^[a-z0-9][a-z0-9-]{0,39}\\z'",
  "  # Set by Claude Code in the processes it starts, and NO_COLOR: a resumed claude must not inherit them.",
  "  $markers = 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_BRIDGE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_REMOTE_SESSION_ID', 'CLAUDE_JOB_DIR', 'AI_AGENT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS', 'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG', 'NO_COLOR'",
  "  # Set for a resumed claude: LAUNCH_ENV_SET in the plugins' machine code, as claude-launch.ps1 sets it.",
  "  $launchSet = [ordered]@{ CLAUDE_CODE_FORCE_SESSION_PERSISTENCE = '1'; CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP = '1' }",
  "  # Everything this function changes in the environment, kept to be put back when it returns.",
  "  $names = @('CLAUDE_PANE_TOKEN') + @($launchSet.Keys) + $markers",
  "  $saved = @{}",
  "  foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name) }",
  "  $isNumber = { param($x) $x -is [int] -or $x -is [long] -or $x -is [double] -or $x -is [decimal] }",
  "  # A ticket's config folders: 1 to 8, each an absolute folder of at most 240 characters with no quote",
  "  # or control character (the rule its own folder is read by).",
  "  $isFolders = { param($list) $list -is [array] -and $list.Count -ge 1 -and $list.Count -le 8 -and @($list | Where-Object { $_ -isnot [string] -or $_.Length -gt 240 -or $_ -cnotmatch '^[A-Za-z]:\\\\' -or $_ -match '[\\x00-\\x1f\"''\\u2018-\\u201e]' }).Count -eq 0 }",
  "  # A ticket's left record stat: { size, mtime } or { exitAt }, whole numbers, nothing else.",
  "  $isWhole = { param($x) (& $isNumber $x) -and $x -ge 0 -and [math]::Floor([double]$x) -eq [double]$x }",
  "  $isLeft = { param($l) if ($l -isnot [Management.Automation.PSCustomObject]) { return $false }; $keys = @($l.PSObject.Properties | ForEach-Object { $_.Name } | Sort-Object) -join ','; return (($keys -ceq 'mtime,size' -and (& $isWhole $l.size) -and (& $isWhole $l.mtime)) -or ($keys -ceq 'exitAt' -and (& $isWhole $l.exitAt))) }",
  "",
  "  # Whether a running Claude Code holds conversation $id now: $null when none does, else why. The last",
  "  # look a switch's window and the slot runner take before claude runs (RECHECK in the plugins' machine",
  "  # code), line for line: the session registries and every process's command line, read again.",
  "  # Anything it can't read counts as held.",
  "  function Get-Live($id, $configDirs) {",
  "    $ErrorActionPreference = 'Stop'",
  "    try {",
  "      $live = $null",
  "      function Test-Exited($p) { $h = $null; try { $h = [Diagnostics.Process]::GetProcessById([int]$p.ProcessId); return $h.HasExited } catch { return ($_.Exception -is [ArgumentException] -or $_.Exception.InnerException -is [ArgumentException]) } finally { if ($null -ne $h) { $h.Dispose() } } }",
  "      $procs = @{}",
  "      foreach ($p in (Get-CimInstance -ClassName Win32_Process -Property ProcessId, Name, CreationDate, CommandLine)) { $procs[[int]$p.ProcessId] = $p }",
  "      $snapshotFt = [DateTime]::UtcNow.ToFileTimeUtc()",
  "      $elsewhere = @{}",
  "      foreach ($dir in $configDirs) {",
  "        $reg = Join-Path $dir \"sessions\"",
  "        if ($null -ne $live -or -not (Test-Path -LiteralPath $reg -PathType Container)) { continue }",
  "        foreach ($f in @(Get-ChildItem -LiteralPath $reg -Filter \"*.json\" -File -Force)) {",
  "          $p = $null",
  "          if ($f.BaseName -match \"^\\d{1,10}\\z\") { $p = $procs[[int]$f.BaseName] }",
  "          if ($null -eq $p -or $p.Name -ne \"claude.exe\") { continue }",
  "          if (Test-Exited $p) { continue }",
  "          $e = $null",
  "          for ($try = 1; $try -le 3 -and $null -eq $e; $try++) {",
  "            try { $e = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $e = $null }",
  "            if ($null -ne $e -and ($e.sessionId -isnot [string] -or $null -eq $e.procStart)) { $e = $null }",
  "            if ($null -eq $e -and $try -lt 3) { Start-Sleep -Milliseconds 250 }",
  "          }",
  "          if ($null -eq $e) { $live = \"whether it is open elsewhere is unknown: the registry file of Claude Code $($f.BaseName) could not be read, three times, or has another shape\"; break }",
  "          $near = $false",
  "          try { $near = [math]::Abs([double]$p.CreationDate.ToFileTimeUtc() - [double]$e.procStart) -le 10000 } catch { $near = $false }",
  "          if ($e.sessionId -eq $id) {",
  "            if ($near) { $live = \"it is open elsewhere: Claude Code $($f.BaseName) holds it (L1)\" } else { $live = \"it may be open elsewhere: the registry file of running Claude Code $($f.BaseName) names it, though its procStart is not that process start time (a stale file, or a format this check does not know)\" }",
  "            break",
  "          }",
  "          $named = $false",
  "          foreach ($prop in $e.PSObject.Properties) { if ($prop.Name -cne \"sessionId\" -and $prop.Name -cne \"cwd\" -and $prop.Name -cne \"name\" -and \"$(ConvertTo-Json -InputObject $prop.Value -Compress -Depth 8)\".IndexOf($id, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $named = $true } }",
  "          if ($named) { $live = \"it may be open elsewhere: the registry file of running Claude Code $($f.BaseName) names it outside its sessionId\"; break }",
  "          $pidOk = $false",
  "          try { $pidOk = [long]$e.pid -eq [long]$p.ProcessId } catch { $pidOk = $false }",
  "          if ($near -and $pidOk -and ($snapshotFt - [long]$p.CreationDate.ToFileTimeUtc()) -gt 600000000 -and $e.sessionId -match \"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\z\") { $elsewhere[[int]$p.ProcessId] = $true }",
  "        }",
  "      }",
  "      if ($null -eq $live) { foreach ($p in $procs.Values) { if ($null -eq $live -and $p.ProcessId -ne $PID -and -not $elsewhere.ContainsKey([int]$p.ProcessId) -and \"$($p.CommandLine)\" -match \"(^|[\\s\\x22])(--resume|--session-id|-r)(\\s+|=)[\\x22\\x27]?$id\" -and -not (Test-Exited $p)) { $live = \"it is open elsewhere: process $($p.ProcessId) names it on its command line (L2)\" } } }",
  "    } catch { $live = 'whether it is open elsewhere is unknown: the registry or the process table could not be read (' + $_.Exception.Message + ')' }",
  "    return $live",
  "  }",
  "",
  "  # Whether conversation $id's transcript changed since the left record the ticket carries said how it",
  "  # was left: $null when it didn't, else why. The window's last look for a move that rests on a left",
  "  # record (LEFT_RECHECK in the plugins' machine code), line for line, after Get-Live found nothing.",
  "  # Anything it can't read counts as changed.",
  "  function Test-Left($id, $configDirs, $leftSize, $leftMtime, $leftExitAt) {",
  "    $ErrorActionPreference = 'Stop'",
  "    $live = $null",
  "    try {",
  "      if ($null -eq $live) {",
  "        $seen = @(foreach ($dir in $configDirs) { $projects = Join-Path $dir \"projects\"; if (Test-Path -LiteralPath $projects -PathType Container) { foreach ($d in @(Get-ChildItem -LiteralPath $projects -Directory -Force)) { $tx = Join-Path $d.FullName ($id + \".jsonl\"); if (Test-Path -LiteralPath $tx -PathType Leaf) { Get-Item -LiteralPath $tx -Force } } } })",
  "        if ($seen.Count -ne 1) { $live = \"its transcript is not one file on this machine now (\" + $seen.Count + \" found), so whether it changed since it was left is unknown\" }",
  "        elseif ($null -ne $leftExitAt) { if (([DateTimeOffset]$seen[0].LastWriteTimeUtc).ToUnixTimeMilliseconds() -gt ([long]$leftExitAt + 10000)) { $live = \"its transcript was written after it was left (another process may have resumed it)\" } }",
  "        elseif ([long]$seen[0].Length -ne [long]$leftSize -or ([DateTimeOffset]$seen[0].LastWriteTimeUtc).ToUnixTimeMilliseconds() -ne [long]$leftMtime) { $live = \"its transcript changed since it was left (another process may have resumed it)\" }",
  "      }",
  "    } catch { $live = 'whether its transcript changed since it was left is unknown (' + $_.Exception.Message + ')' }",
  "    return $live",
  "  }",
  "",
  "  # Whether to skip Claude Code's account prompt for the resume: claude-launch.ps1's Test-AccountPrompt (ACCOUNT_CHECK in",
  "  # the plugins' machine code), line for line: only when the prompt would show and both accounts are in the person's own",
  "  # list (skip-owners.json). Anything it can't read, and an empty list, answers $false: no skip.",
  "  function Test-AccountPrompt($id, $folder, $config) {",
  "    $ErrorActionPreference = 'Stop'",
  "    try {",
  "      $acctId = '[A-Za-z0-9-]{8,64}'",
  "      $tx = Join-Path $config ('projects\\' + ($folder -replace '[^A-Za-z0-9]', '-') + '\\' + $id + '.jsonl')",
  "      if (-not (Test-Path -LiteralPath $tx -PathType Leaf)) { return $false }",
  "      $owner = $null",
  "      $reader = New-Object IO.StreamReader($tx, [Text.Encoding]::UTF8)",
  "      try { for ($n = 0; $n -lt 2000 -and $null -eq $owner; $n++) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($row -match '\"type\"\\s*:\\s*\"session-owner\"') { $a = [regex]::Match($row, '\"accountUuid\"\\s*:\\s*\"(' + $acctId + ')\"'); $o = [regex]::Match($row, '\"organizationUuid\"\\s*:\\s*\"(' + $acctId + ')\"'); if ($a.Success -and $o.Success) { $owner = @($a.Groups[1].Value, $o.Groups[1].Value) } } } } finally { $reader.Dispose() }",
  "      if ($null -eq $owner) { return $false }",
  "      $accountFile = $(if ($env:CLAUDE_CONFIG_DIR) { Join-Path $env:CLAUDE_CONFIG_DIR '.claude.json' } else { Join-Path $env:USERPROFILE '.claude.json' })",
  "      $text = [IO.File]::ReadAllText($accountFile, [Text.Encoding]::UTF8)",
  "      $login = [regex]::Match($text, '\"oauthAccount\"\\s*:\\s*\\{[^{}]*\\}')",
  "      if (-not $login.Success) { return $false }",
  "      $a = [regex]::Match($login.Value, '\"accountUuid\"\\s*:\\s*\"(' + $acctId + ')\"')",
  "      $o = [regex]::Match($login.Value, '\"organizationUuid\"\\s*:\\s*\"(' + $acctId + ')\"')",
  "      if (-not $a.Success -or -not $o.Success) { return $false }",
  "      if ($a.Groups[1].Value -ceq $owner[0] -and $o.Groups[1].Value -ceq $owner[1]) { return $false }",
  "      $pair = 'login:' + $owner[0] + ':' + $owner[1] + '>login:' + $a.Groups[1].Value + ':' + $o.Groups[1].Value",
  "      if ([regex]::IsMatch($text, '\"' + [regex]::Escape($pair) + '\"\\s*:\\s*true')) { return $false }",
  "      $doc = $null",
  "      try { $doc = [IO.File]::ReadAllText((Join-Path $env:LOCALAPPDATA 'claude-self-tools\\skip-owners.json'), [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { return $false }",
  "      $listed = @($doc.owners)",
  "      if ($doc.v -ne 1 -or $doc.owners -isnot [array] -or $listed.Count -lt 1 -or $listed.Count -gt 20 -or @($listed | Where-Object { $_ -isnot [string] -or $_ -cnotmatch '^([0-9a-f]{10}|\\*)\\z' }).Count -gt 0) { return $false }",
  "      $hasher = [Security.Cryptography.SHA256]::Create()",
  "      try { $hashes = @($owner[0], $a.Groups[1].Value | ForEach-Object { [BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($_))).Replace('-', '').ToLowerInvariant().Substring(0, 10) }) } finally { $hasher.Dispose() }",
  "      return ($listed -ccontains '*' -or ($listed -ccontains $hashes[0] -and $listed -ccontains $hashes[1]))",
  "    } catch { return $false }",
  "  }",
  "",
  "  # Where a resume of conversation $id goes, and which transcripts it supersedes: ACCOUNT_COPY_RESOLVE in the plugins' machine code,",
  "  # line for line. An account copy is a transcript Claude Code wrote when a resume on another account took \"Copy to <account>",
  "  # and continue\" (read on 2.1.352's transcripts): its first row is a history-suppression, its owner (its first",
  "  # session-owner row: account and organization) is another than its source's, and its own derived-from row lists its sources",
  "  # with via fork, its whole lineage, the direct source last. A copy joins a conversation only through that direct source,",
  "  # never through a same-owner fork. Followed from $id through copies of copies (an account that comes full circle too). The",
  "  # newest member by its last write (a tie to the greater id) is resumed; each member a copy was made from, but that one, is",
  "  # superseded. An $id renamed -old is followed through renamed.jsonl. Only top-level <uuid>.jsonl files of $folder's own",
  "  # project are read: each one's first rows, and a fork's derived-from rows only when its owner differs from a member's, kept by",
  "  # length and last write in resolve-cache.json. Anything it can't read leaves $id as it is.",
  "  function Resolve-AccountCopy($id, $folder, $config) {",
  "    $ErrorActionPreference = 'Stop'",
  "    $start = $id",
  "    $found = @{ id = $id; superseded = @() }",
  "    try {",
  "      $uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'",
  "      $acct = '[A-Za-z0-9-]{8,64}'",
  "      $project = Join-Path $config ('projects\\' + ($folder -replace '[^A-Za-z0-9]', '-'))",
  "      if (-not (Test-Path -LiteralPath $project -PathType Container)) { return $found }",
  "      $files = @{}",
  "      foreach ($f in @(Get-ChildItem -LiteralPath $project -Filter '*.jsonl' -File -Force)) { if ($f.Name -cmatch ('^(' + $uuid + ')\\.jsonl\\z')) { $files[$Matches[1]] = $f } }",
  "      $state = $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'claude-self-tools' } else { $null })",
  "      # An id renamed -old reaches its copy: the last line of renamed.jsonl that names it, followed up to 8 times.",
  "      $seen = @{}; $seen[$id] = $true",
  "      for ($hop = 0; $hop -lt 8 -and $null -ne $state -and -not $files.ContainsKey($id); $hop++) {",
  "        $next = $null",
  "        try { foreach ($line in [IO.File]::ReadAllLines((Join-Path $state 'renamed.jsonl'), [Text.Encoding]::UTF8)) { if ($line.Contains($id + '.jsonl')) { $r = $null; try { $r = $line | ConvertFrom-Json } catch { $r = $null }; if ($null -ne $r -and $r -is [Management.Automation.PSCustomObject] -and $line -cmatch '^\\s*\\{' -and $r.from -ceq ($id + '.jsonl') -and $r.resumed -is [string] -and $r.resumed -cmatch ('^' + $uuid + '\\z')) { $next = $r.resumed } } } } catch { $next = $null }",
  "        if ($null -eq $next -or $seen.ContainsKey($next)) { break }",
  "        $seen[$next] = $true",
  "        $id = $next",
  "      }",
  "      if (-not $files.ContainsKey($id)) { return $found }",
  "      # Each transcript's head and direct source, kept by its length and last write in the state folder: a resume reads a big copy once.",
  "      $cacheFile = $(if ($null -ne $state) { Join-Path $state 'resolve-cache.json' } else { $null })",
  "      $cache = @{}",
  "      try { $doc = [IO.File]::ReadAllText($cacheFile, [Text.Encoding]::UTF8) | ConvertFrom-Json; if ($doc.v -eq 2) { foreach ($p in $doc.e.PSObject.Properties) { $c = $p.Value; $names = @($c.PSObject.Properties.Name); if (@('n', 't', 'o', 'f', 's', 'd') | Where-Object { $names -cnotcontains $_ }) { continue }; if (($c.n -is [int] -or $c.n -is [long]) -and ($c.t -is [int] -or $c.t -is [long]) -and ($null -eq $c.o -or ($c.o -is [string] -and $c.o -cmatch '^[0-9a-f]{16}\\z')) -and $c.f -is [bool] -and $c.s -is [bool] -and ($null -eq $c.d -or ($c.d -is [string] -and $c.d -cmatch ('^' + $uuid + '\\z')))) { $cache[$p.Name] = $c } } } } catch { $cache = @{} }",
  "      $heads = @{}",
  "      foreach ($fid in @($files.Keys)) {",
  "        $stamp = $files[$fid].LastWriteTimeUtc.Ticks",
  "        $c = $cache[$fid]",
  "        if ($null -ne $c -and $c.n -eq $files[$fid].Length -and $c.t -eq $stamp) { $heads[$fid] = @{ owner = $c.o; fork = [bool]$c.f; read = [bool]$c.s; direct = $c.d; fresh = $false }; continue }",
  "        $owner = $null; $fork = $false",
  "        $reader = New-Object IO.StreamReader($files[$fid].FullName, [Text.Encoding]::UTF8)",
  "        try { for ($n = 0; $n -lt 50 -and $null -eq $owner; $n++) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($n -eq 0 -and $row -match '\"type\"\\s*:\\s*\"history-suppression\"') { $fork = $true }; if ($row -match '\"type\"\\s*:\\s*\"session-owner\"') { $a = [regex]::Match($row, '\"accountUuid\"\\s*:\\s*\"(' + $acct + ')\"'); $o = [regex]::Match($row, '\"organizationUuid\"\\s*:\\s*\"(' + $acct + ')\"'); if ($a.Success) { $key = $a.Groups[1].Value + ':' + $(if ($o.Success) { $o.Groups[1].Value } else { '' }); $hasher = [Security.Cryptography.SHA256]::Create(); try { $owner = [BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))).Replace('-', '').ToLowerInvariant().Substring(0, 16) } finally { $hasher.Dispose() } } } } } finally { $reader.Dispose(); $row = $null; $a = $null; $o = $null; $key = $null }",
  "        $heads[$fid] = @{ owner = $owner; fork = $fork; read = $false; direct = $null; fresh = $true }",
  "      }",
  "      $family = @{ $id = $null }",
  "      $grew = $true",
  "      while ($grew) {",
  "        $grew = $false",
  "        $owners = @($family.Keys | ForEach-Object { $heads[$_].owner })",
  "        foreach ($fid in @($files.Keys)) {",
  "          $h = $heads[$fid]",
  "          if ($family.ContainsKey($fid) -or -not $h.fork -or $null -eq $h.owner) { continue }",
  "          # A fork's rows are read to its derived-from rows only when its owner (account and organization) differs from a member's: a same-owner branch never is.",
  "          if (@($owners | Where-Object { $null -ne $_ -and $_ -cne $h.owner }).Count -eq 0) { continue }",
  "          if (-not $h.read) {",
  "            $direct = $null",
  "            $reader = New-Object IO.StreamReader($files[$fid].FullName, [Text.Encoding]::UTF8)",
  "            try { while ($true) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($row.Contains('derived-from') -and $row -match '\"type\"\\s*:\\s*\"derived-from\"' -and $row -match ('\"sessionId\"\\s*:\\s*\"' + $fid + '\"')) { foreach ($m in [regex]::Matches($row, '\\{[^{}]*\\}')) { if ($m.Value -match '\"via\"\\s*:\\s*\"fork\"' -and $m.Value -match ('\"id\"\\s*:\\s*\"(' + $uuid + ')\"')) { $direct = $Matches[1] } } } } } finally { $reader.Dispose() }",
  "            $h.read = $true; $h.direct = $direct; $h.fresh = $true",
  "          }",
  "          # A copy lists its whole lineage in its own derived-from row, its direct source last: it joins a member only through that source.",
  "          $s = $h.direct",
  "          if ($null -ne $s -and $family.ContainsKey($s) -and $null -ne $heads[$s].owner -and $h.owner -cne $heads[$s].owner) { $family[$fid] = $s; $grew = $true }",
  "        }",
  "      }",
  "      if ($null -ne $cacheFile -and @($heads.Values | Where-Object { $_.fresh }).Count -gt 0) {",
  "        try {",
  "          $e = @{}",
  "          if ($cache.Count -le 1000) { foreach ($k in @($cache.Keys)) { $e[$k] = $cache[$k] } }",
  "          foreach ($fid in @($heads.Keys)) { $h = $heads[$fid]; $e[$fid] = [ordered]@{ n = $files[$fid].Length; t = $files[$fid].LastWriteTimeUtc.Ticks; o = $h.owner; f = $h.fork; s = $h.read; d = $h.direct } }",
  "          $temp = $cacheFile + '.' + [guid]::NewGuid().ToString('N') + '.tmp'",
  "          [void][IO.Directory]::CreateDirectory($state)",
  "          [IO.File]::WriteAllText($temp, (ConvertTo-Json -Compress -Depth 4 -InputObject ([ordered]@{ v = 2; e = $e })))",
  "          try { if ([IO.File]::Exists($cacheFile)) { [IO.File]::Replace($temp, $cacheFile, [NullString]::Value) } else { [IO.File]::Move($temp, $cacheFile) } } catch { [IO.File]::Delete($temp); throw }",
  "        } catch { }",
  "      }",
  "      $newest = $id",
  "      foreach ($fid in @($family.Keys)) { $t = $files[$fid].LastWriteTimeUtc; $w = $files[$newest].LastWriteTimeUtc; if ($t -gt $w -or ($t -eq $w -and [string]::CompareOrdinal($fid, $newest) -gt 0)) { $newest = $fid } }",
  "      $found.id = $newest",
  "      $found.superseded = @($family.Values | Where-Object { $null -ne $_ -and $_ -cne $newest } | Select-Object -Unique)",
  "    } catch { $found = @{ id = $start; superseded = @() } }",
  "    return $found",
  "  }",
  "",
  "  # Renames a superseded transcript, <old>.jsonl, to <old>-old.jsonl (else -old-2, -old-3, ...: never over a file), and its",
  "  # folder <old>\\ to the same name, only while nothing holds the conversation, read again right then (Get-Live), with its claim",
  "  # lock held through the look and the move. A rename Windows refuses means something holds it: skipped. Each rename is a line",
  "  # in %LOCALAPPDATA%\\claude-self-tools\\renamed.jsonl. Never deletes. @{ done; why }: why $null when all of it is renamed.",
  "  function Rename-Superseded($old, $folder, $config, $configDirs, $resumed) {",
  "    $ErrorActionPreference = 'Stop'",
  "    $done = $false",
  "    try {",
  "      $project = Join-Path $config ('projects\\' + ($folder -replace '[^A-Za-z0-9]', '-'))",
  "      $file = Join-Path $project ($old + '.jsonl')",
  "      if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return @{ done = $false; why = 'it is not there' } }",
  "      if (-not $env:LOCALAPPDATA) { return @{ done = $false; why = 'the state folder is not known, so its claim lock cannot be held' } }",
  "      # Its claim lock is held, through the look and the move: a resume that starts in between finds it claimed.",
  "      $lockPath = Join-Path $env:LOCALAPPDATA ('claude-self-tools\\claims\\' + $old + '.lock')",
  "      [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($lockPath))",
  "      try { $lock = [IO.File]::Open($lockPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None) } catch { return @{ done = $false; why = 'its claim lock is held, or cannot be taken (' + $_.Exception.Message + ')' } }",
  "      try {",
  "        $held = Get-Live $old $configDirs",
  "        if ($null -ne $held) { return @{ done = $false; why = $held } }",
  "        $n = 1",
  "        do { $suffix = $(if ($n -eq 1) { '-old' } else { '-old-' + $n }); $target = Join-Path $project ($old + $suffix + '.jsonl'); $dirTarget = Join-Path $project ($old + $suffix); $n++ } while ((Test-Path -LiteralPath $target) -or (Test-Path -LiteralPath $dirTarget))",
  "        try { [IO.File]::Move($file, $target) } catch { return @{ done = $false; why = 'Windows refused the rename, so something holds it (' + $_.Exception.Message + ')' } }",
  "        $done = $true",
  "        $dirWhy = $null",
  "        $dir = Join-Path $project $old",
  "        if (Test-Path -LiteralPath $dir -PathType Container) { try { [IO.Directory]::Move($dir, $dirTarget) } catch { $dirWhy = $_.Exception.Message } }",
  "        try { $log = Join-Path $env:LOCALAPPDATA 'claude-self-tools\\renamed.jsonl'; [IO.File]::AppendAllText($log, ('{\"v\":1,\"at\":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ',\"from\":\"' + $old + '.jsonl\",\"to\":\"' + $old + $suffix + '.jsonl\",\"resumed\":\"' + $resumed + '\",\"dir\":' + $(if ($null -eq $dirWhy) { 'true' } else { 'false' }) + '}' + \"`n\")) } catch { }",
  "        return @{ done = $true; why = $(if ($null -eq $dirWhy) { $null } else { 'its folder was not renamed (' + $dirWhy + ')' }) }",
  "      } finally { $lock.Dispose(); try { [IO.File]::Delete($lockPath) } catch { } }",
  "    } catch { return @{ done = $done; why = 'it could not be renamed (' + $_.Exception.Message + ')' } }",
  "  }",
  "",
  "  # A stale claim lock (its creator isn't running, and it is older than 15 minutes; one that can't be read, by its file's age)",
  "  # is taken over as TAKE_CLAIM takes one: opened once for writing, read and judged through that handle, and emptied and",
  "  # written by the caller. $null when it is live or can't be opened.",
  "  function Open-Stale-Claim($path) {",
  "    $stream = $null",
  "    try { $stream = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::Read) } catch { return $null }",
  "    $over = $false",
  "    try {",
  "      function Test-Creator($pidValue, $createdValue) {",
  "        $creator = Get-CimInstance -ClassName Win32_Process -Filter \"ProcessId = $([long]$pidValue)\" -ErrorAction Stop",
  "        return ($null -ne $creator -and $null -ne $creator.CreationDate -and [math]::Abs([long]$creator.CreationDate.ToFileTimeUtc() - [long]\"$createdValue\") -le 10000)",
  "      }",
  "      $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8, $true, 4096, $true)",
  "      $oldText = $reader.ReadToEnd()",
  "      $reader.Dispose()",
  "      $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()",
  "      $old = $null",
  "      try { $old = $oldText | ConvertFrom-Json } catch { $old = $null }",
  "      if ($null -ne $old -and $old.pid -is [ValueType] -and \"$($old.created)\" -match '^\\d{1,20}\\z' -and $old.at -is [ValueType]) {",
  "        $over = (-not (Test-Creator $old.pid $old.created)) -and (($nowMs - [double]$old.at) -gt 900000)",
  "      } else {",
  "        $over = ($nowMs - ([DateTimeOffset]([IO.File]::GetLastWriteTimeUtc($path))).ToUnixTimeMilliseconds()) -gt 900000",
  "      }",
  "      # A process the lock was re-owned to (relockScript): the lock stands while it runs, whoever made it.",
  "      if ($over -and $null -ne $old -and $null -ne $old.holder -and $old.holder.pid -is [ValueType] -and \"$($old.holder.created)\" -match '^\\d{1,20}\\z' -and (Test-Creator $old.holder.pid $old.holder.created)) { $over = $false }",
  "    } catch { $over = $false } finally { if (-not $over) { $stream.Dispose() } }",
  "    if ($over) { return $stream }",
  "    return $null",
  "  }",
  "  # A resume sent to another conversation (Resolve-AccountCopy) takes the asked conversation's claim lock and color with it:",
  "  # the lock's bytes written to the copy's lock (CreateNew: never over one, a stale one taken over: Open-Stale-Claim) and the",
  "  # asked one's deleted; colors\\<asked>.json moved to colors\\<copy>.json. $global:ClaudeLaunchRedirect names the copy for the",
  "  # window that ran this script, which gives that claim back. A copy whose claim lock a live launch holds stops the move before",
  "  # anything is moved, the color included: the function answers why (a sentence ending in a period), and the caller stops the",
  "  # launch. Anything else it can't move is said, and the launch goes on; it answers nothing then.",
  "  function Move-Redirect($asked, $copy) {",
  "    try {",
  "      if (-not $env:LOCALAPPDATA) { return }",
  "      $state = Join-Path $env:LOCALAPPDATA 'claude-self-tools'",
  "      $from = Join-Path $state ('claims\\' + $asked + '.lock')",
  "      $to = Join-Path $state ('claims\\' + $copy + '.lock')",
  "      if (Test-Path -LiteralPath $from -PathType Leaf) {",
  "        $bytes = [IO.File]::ReadAllBytes($from)",
  "        $stream = $null",
  "        try { $stream = [IO.File]::Open($to, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read) } catch {",
  "          $openError = $_.Exception.Message",
  "          $stream = Open-Stale-Claim $to",
  "          if ($null -eq $stream) { return ('conversation ' + $copy + ', the newer account copy of ' + $asked + ', is claimed by another launch, or its claim cannot be taken (' + $openError + ').') }",
  "        }",
  "        try { $stream.SetLength(0); $stream.Write($bytes, 0, $bytes.Length); $stream.Flush() } finally { $stream.Dispose() }",
  "        try { [IO.File]::Delete($from) } catch { Write-Host ('claude-launch: the claim on ' + $asked + ' could not be given back (' + $_.Exception.Message + ').') }",
  "        $global:ClaudeLaunchRedirect = $copy",
  "      }",
  "      $fromColor = Join-Path $state ('colors\\' + $asked + '.json')",
  "      if (Test-Path -LiteralPath $fromColor -PathType Leaf) {",
  "        $toColor = Join-Path $state ('colors\\' + $copy + '.json')",
  "        if ([IO.File]::Exists($toColor)) { [IO.File]::Replace($fromColor, $toColor, [NullString]::Value) } else { [IO.File]::Move($fromColor, $toColor) }",
  "      }",
  "    } catch { Write-Host ('claude-launch: the claim and the color of ' + $asked + ' did not move to ' + $copy + ' (' + $_.Exception.Message + ').') }",
  "  }",
  "",
  "  # This run: a fresh token, and the pane file naming this PowerShell by its process id and start time.",
  "  # If it can't be written, claude runs all the same, without a token: a restart opens a new window.",
  "  $token = [guid]::NewGuid().ToString()",
  "  $paneFile = Join-Path $panes \"$token.json\"",
  "  $ticketFile = Join-Path $panes \"$token.next.json\"",
  "  try {",
  "    [void][IO.Directory]::CreateDirectory($panes)",
  "    # Files a closed tab left behind (its PowerShell is gone), once they are a day old.",
  "    foreach ($old in @(Get-ChildItem -LiteralPath $panes -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-1) })) {",
  "      $owner = $null",
  "      try { $owner = [IO.File]::ReadAllText($old.FullName) | ConvertFrom-Json } catch { }",
  "      if (-not ((& $isNumber $owner.pid) -and (Get-Process -Id $owner.pid -ErrorAction SilentlyContinue))) { Remove-Item -LiteralPath $old.FullName -Force -ErrorAction SilentlyContinue }",
  "    }",
  "    $started = [string](Get-Process -Id $PID).StartTime.ToFileTimeUtc()",
  "    $paneText = [ordered]@{ v = 4; pid = $PID; started = $started }",
  "    if ($hosted) { $paneText['hosted'] = $true }",
  "    [IO.File]::WriteAllText($paneFile, (ConvertTo-Json -Compress -InputObject $paneText))",
  "    $env:CLAUDE_PANE_TOKEN = $token",
  "  } catch {",
  "    Write-Host \"claude: this tab's pane file was not written ($($_.Exception.Message)), so a restart opens a new window.\"",
  "  }",
  "",
  "  $resumes = @()",
  "  # Set when this ticket's Move-Redirect ran: the global's value before it, given back once the ticket is done.",
  "  $redirectSaved = $false; $redirectBefore = $null",
  "  # The resumes in a row whose session each ended within $shortSecs of its start.",
  "  $shortRuns = 0",
  "  $code = 0",
  "  Push-Location",
  "  try {",
  "    if ($MyInvocation.ExpectingInput) { $input | & $exe @args } else { & $exe @args }",
  "    $code = $LASTEXITCODE",
  "    while (Test-Path -LiteralPath $ticketFile -PathType Leaf) {",
  "      # Used once: read, then deleted before anything in it is checked or run.",
  "      $text = $null",
  "      try { $text = [IO.File]::ReadAllText($ticketFile) } catch { }",
  "      $deleted = $true",
  "      try { [IO.File]::Delete($ticketFile) } catch { $deleted = $false }",
  "      $t = $null",
  "      try { $t = $text | ConvertFrom-Json } catch { }",
  "      $age = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $(if (& $isNumber $t.at) { $t.at } else { 0 })",
  "      # A renamed -old id reaches its copy before the ticket is judged: the hops of Resolve-AccountCopy (renamed.jsonl's last line",
  "      # per hop, followed up to 8 times), so the lock, the transcript check and the last look read the copy.",
  "      if ($t -is [Management.Automation.PSCustomObject] -and $t.resume -is [string] -and $t.resume -cmatch $uuid -and $t.dir -is [string] -and $t.dir -cmatch '^[A-Za-z]:\\\\' -and $t.dir -notmatch '[\\x00-\\x1f\"''\\u2018-\\u201e]' -and $null -ne $state) {",
  "        $asked = $t.resume",
  "        $renamedProject = Join-Path $config ('projects\\' + ($t.dir -replace '[^A-Za-z0-9]', '-'))",
  "        $seen = @{}; $seen[$t.resume] = $true",
  "        for ($hop = 0; $hop -lt 8 -and -not (Test-Path -LiteralPath (Join-Path $renamedProject ($t.resume + '.jsonl')) -PathType Leaf); $hop++) {",
  "          $next = $null",
  "          try { foreach ($line in [IO.File]::ReadAllLines((Join-Path $state 'renamed.jsonl'), [Text.Encoding]::UTF8)) { if ($line.Contains($t.resume + '.jsonl')) { $r = $null; try { $r = $line | ConvertFrom-Json } catch { $r = $null }; if ($null -ne $r -and $r -is [Management.Automation.PSCustomObject] -and $line.TrimStart().StartsWith('{') -and $r.from -ceq ($t.resume + '.jsonl') -and $r.resumed -is [string] -and $r.resumed -cmatch ('^' + $uuid + '\\z')) { $next = $r.resumed } } } } catch { $next = $null }",
  "          if ($null -eq $next -or $seen.ContainsKey($next)) { break }",
  "          $seen[$next] = $true",
  "          $t.resume = $next",
  "        }",
  "        if ($t.resume -cne $asked) { Write-Host \"claude: $asked was renamed -old (an account copy supersedes it); resuming $($t.resume).\" }",
  "      }",
  "      # The claim lock on the conversation: a switch or restart took it, and the ticket names it.",
  "      $lock = $null",
  "      if ($t.resume -is [string] -and $t.resume -cmatch $uuid) { try { $lock = [IO.File]::ReadAllText((Join-Path $state \"claims\\$($t.resume).lock\")) | ConvertFrom-Json } catch { } }",
  "      $now = [Diagnostics.Stopwatch]::GetTimestamp()",
  "      $why = if (-not $deleted) { 'it could not be deleted' }",
  "        elseif ($t -isnot [Management.Automation.PSCustomObject] -or $text -notmatch '^\\s*\\{') { 'it is not a JSON object' }",
  "        elseif ($t.cancelled -is [bool] -and $t.cancelled) { 'it was withdrawn' }",
  "        elseif (-not ((& $isNumber $t.v) -and $t.v -eq 1)) { 'it is not version 1' }",
  "        elseif ($t.token -isnot [string] -or $t.token -cne $token) { 'it is for another tab' }",
  "        elseif ($t.resume -isnot [string] -or $t.resume -cnotmatch $uuid) { 'it names no conversation by its id' }",
  "        elseif ($t.by -isnot [string] -or $t.by -cnotmatch $claim) { 'it names no claim' }",
  "        elseif (-not (& $isNumber $t.at) -or $age -gt 120000 -or $age -lt -5000) { 'its time is not within the last 120 seconds' }",
  "        elseif ($t.dir -isnot [string] -or $t.dir -cnotmatch '^[A-Za-z]:\\\\' -or $t.dir -match '[\\x00-\\x1f\"''\\u2018-\\u201e]' -or -not (Test-Path -LiteralPath $t.dir -PathType Container)) { 'its folder is not an existing folder' }",
  "        elseif ($null -ne $t.configDirs -and -not (& $isFolders $t.configDirs)) { 'its config folders are not absolute folders' }",
  "        elseif ($null -ne $t.left -and -not (& $isLeft $t.left)) { 'its left record''s stat is not a size and a time, or an exit time' }",
  "        elseif ($null -ne $t.rc -and ($t.rc -isnot [string] -or $t.rc -cnotmatch $areaName)) { 'its Remote Control name is not a session name' }",
  "        elseif ($null -ne $t.name -and ($t.name -isnot [string] -or $t.name -cnotmatch $areaName)) { 'its name is not a session name' }",
  "        elseif (-not (Test-Path -LiteralPath (Join-Path $config ('projects\\' + ($t.dir -replace '[^A-Za-z0-9]', '-') + '\\' + $t.resume + '.jsonl')) -PathType Leaf)) { \"no transcript of it is under its folder's project\" }",
  "        elseif ($null -eq $lock -or $lock.by -cne $t.by) { 'the claim lock on that conversation does not name this ticket' }",
  "        elseif (@($resumes | Where-Object { ($now - $_) / $ticks -lt $hourSecs }).Count -ge $hourCap) { \"this $place resumed $hourCap times within the last hour\" }",
  "        elseif ($shortRuns -ge $loopCap) { \"this $place resumed $loopCap times in a row, each session ending within $shortSaid of its start, which is a restart loop; typing claude again starts the count afresh\" }",
  "        elseif (@($resumes | Where-Object { ($now - $_) / $ticks -lt $guardSecs }).Count -ge 3) { \"this $place resumed 3 times within $guardSecs seconds\" }",
  "      # The last look, right before claude runs: is the conversation open anywhere now? In this tab's own",
  "      # config folder and every one the ticket names, as the switch read them: reading more registries",
  "      # can only find the conversation held, never free it. Then, for a move that rests on a left record,",
  "      # its transcript as the record says.",
  "      # First, the conversation's newest account copy (Resolve-AccountCopy, as claude-launch.ps1 takes it): the one resumed,",
  "      # said; a left record's stat is the ticket's conversation's, so it is set aside for another.",
  "      $resumeId = $t.resume",
  "      $superseded = @()",
  "      if ($null -eq $why) {",
  "        $copy = Resolve-AccountCopy $t.resume $t.dir $config",
  "        if ($copy.id -cne $t.resume) { Write-Host \"claude: $($t.resume) was copied to another account; its newest copy, $($copy.id), is resumed.\"; $resumeId = $copy.id }",
  "        $superseded = @($copy.superseded)",
  "      }",
  "      if ($null -eq $why) {",
  "        $lookIn = @($config)",
  "        if ($null -ne $t.configDirs) { foreach ($dir in @($t.configDirs)) { if (@($lookIn | Where-Object { $_.TrimEnd('\\') -eq $dir.TrimEnd('\\') }).Count -eq 0) { $lookIn += $dir } } }",
  "        $why = Get-Live $resumeId $lookIn",
  "        if ($null -eq $why -and $null -ne $t.left -and $resumeId -ceq $t.resume) { $why = Test-Left $t.resume $lookIn $t.left.size $t.left.mtime $t.left.exitAt }",
  "      }",
  "      # A resume sent to a copy takes the asked conversation's claim lock and color with it, now that the last look holds",
  "      # (Move-Redirect). A copy another launch claimed stops this ticket's launch: nothing is started, and nothing is renamed.",
  "      # The global is saved here and given back after this ticket's claude (or on a refusal): a window's own give-back never",
  "      # points at a ticket's copy, and the value does not carry to the next ticket.",
  "      if ($null -eq $why -and $resumeId -cne $t.resume) {",
  "        $redirectBefore = $global:ClaudeLaunchRedirect",
  "        $redirectSaved = $true",
  "        $moveWhy = Move-Redirect $t.resume $resumeId",
  "        if ($null -ne $moveWhy) { $why = $moveWhy.TrimEnd('.') }",
  "      }",
  "      if ($null -ne $why) {",
  "        if ($redirectSaved) { $global:ClaudeLaunchRedirect = $redirectBefore; $redirectSaved = $false }",
  "        $hint = if ($t.resume -is [string] -and $t.resume -cmatch $uuid) { \" Once it is safe, resume it yourself: claude --resume $($t.resume)\" } else { '' }",
  "        Write-Host \"claude: the ticket to resume a session in this tab was not used: $why.$hint\"",
  "        # For the script that called this function (claude-launch.ps1 in a window): the ticket not used, and why.",
  "        $script:ClaudeWrapperUnused = [pscustomobject]@{ why = $why; resume = $(if ($t.resume -is [string] -and $t.resume -cmatch $uuid) { $t.resume } else { $null }); by = $(if ($t.by -is [string] -and $t.by -cmatch $claim) { $t.by } else { $null }); dir = $(if ($t.dir -is [string]) { $t.dir } else { $null }) }",
  "        break",
  "      }",
  "      $resumes += [Diagnostics.Stopwatch]::GetTimestamp()",
  "      # For the script that called this function: the conversation resumed last, and its folder.",
  "      $script:ClaudeWrapperLast = [pscustomobject]@{ resume = $resumeId; dir = $t.dir }",
  "      # The transcripts the resumed copy supersedes, renamed -old (Rename-Superseded: only while nothing holds each).",
  "      foreach ($old in $superseded) {",
  "        $moved = Rename-Superseded $old $t.dir $config $lookIn $resumeId",
  "        if ($null -eq $moved.why) { Write-Host \"claude: $old.jsonl, which a copy on another account supersedes, is renamed with an -old name (renamed.jsonl in the state folder says which).\" } elseif ($moved.done) { Write-Host \"claude: $old.jsonl is renamed with an -old name, but $($moved.why).\" } else { Write-Host \"claude: $old.jsonl is not renamed: $($moved.why).\" }",
  "      }",
  "      # The environment a new session gets: Claude Code's markers and NO_COLOR removed (not set to empty,",
  "      # which PowerShell 7 keeps), then the launch environment's set: transcripts on, shells not reaped.",
  "      foreach ($name in $markers) { Remove-Item -LiteralPath \"Env:$name\" -ErrorAction SilentlyContinue }",
  "      foreach ($name in $launchSet.Keys) { Set-Item -LiteralPath \"Env:$name\" -Value $launchSet[$name] }",
  "      Set-Location -LiteralPath $t.dir",
  "      # The account prompt Claude Code would stop this resume at, for two accounts of the person's own list: skipped for this claude and what it starts, and said.",
  "      if (Test-AccountPrompt $resumeId $t.dir $config) {",
  "        Set-Item -LiteralPath 'Env:CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG' -Value '1'",
  "        Write-Host \"claude: $resumeId was started on another account or organization than this login, both are in your skip-owners list; its account prompt is skipped for this run (CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1).\"",
  "      }",
  "      Write-Host \"Resuming $resumeId here, in $($t.dir).\"",
  "      $runStart = [Diagnostics.Stopwatch]::GetTimestamp()",
  "      # The session's name, when the ticket names it: --name beside --resume (measured on 2.1.352: the prompt box and",
  "      # the terminal title take it). Remote Control under that name, when the move turns it on: --remote-control",
  "      # <name>, so it connects under it from its first connect.",
  "      $named = @()",
  "      if ($null -ne $t.name) { $named = @('--name', $t.name) }",
  "      $remote = @()",
  "      if ($null -ne $t.rc) { $remote = @('--remote-control', $t.rc) }",
  "      & $exe --resume $resumeId @named @remote",
  "      $code = $LASTEXITCODE",
  "      Remove-Item -LiteralPath 'Env:CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG' -ErrorAction SilentlyContinue",
  "      if ($redirectSaved) { $global:ClaudeLaunchRedirect = $redirectBefore; $redirectSaved = $false }",
  "      if (([Diagnostics.Stopwatch]::GetTimestamp() - $runStart) / $ticks -lt $shortSecs) { $shortRuns++ } else { $shortRuns = 0 }",
  "    }",
  "  } finally {",
  "    Pop-Location",
  "    if ($redirectSaved) { $global:ClaudeLaunchRedirect = $redirectBefore }",
  "    foreach ($name in $names) {",
  "      if ($null -eq $saved[$name]) { Remove-Item -LiteralPath \"Env:$name\" -ErrorAction SilentlyContinue } else { Set-Item -LiteralPath \"Env:$name\" -Value $saved[$name] }",
  "    }",
  "    Remove-Item -LiteralPath $paneFile, $ticketFile -Force -ErrorAction SilentlyContinue",
  "  }",
  "  $global:LASTEXITCODE = $code",
  "}",
  "",
].join('\n')

/**
 * PowerShell 7 by its standard install path, `%ProgramFiles%\PowerShell\7\pwsh.exe`, as powershellPath
 * names Windows PowerShell: a drive, one plain folder, the fixed rest. A launch's window and tab run in it
 * when it is there and allowed and the launch shell order takes it (`pwsh7`, the interpreter rule,
 * WINDOW_SHELL_RULE); a slot runner counts in it there alone (SLOT_SHELL).
 */
export const PWSH_PATH = /^[A-Za-z]:\\[A-Za-z0-9_ -]{1,64}\\PowerShell\\7\\pwsh\.exe$/

/** PowerShell 7's standard path under the Program Files folder. */
export const pwshPath = (programFiles: string): string => `${programFiles.replace(/\\+$/, '')}\\PowerShell\\7\\pwsh.exe`

/**
 * Whether PowerShell 7 is at its standard path: `$pwshOk`, with its path in `$pwsh`. Its standard path under the
 * Program Files folder as Windows names it (never the ProgramFiles variable, which a process can set to anything), of
 * PWSH_PATH's shape, there, and a program of version 7 or later. The interpreter rule (WINDOW_SHELL_RULE) adds its
 * Group Policy and the launch shell order; the slot look (SLOT_SHELL) takes it as it is. A script runs it once.
 */
export const PWSH_RULE = [
  String.raw`try { $pwsh = [Environment]::GetFolderPath('ProgramFiles').TrimEnd([char]92) + '\PowerShell\7\pwsh.exe' } catch { $pwsh = $null }`,
  `$pwshOk = $null -ne $pwsh -and $pwsh -cmatch '${PWSH_PATH.source.replace(/\$$/, '\\z')}' -and (Test-Path -LiteralPath $pwsh -PathType Leaf)`,
  'if ($pwshOk) { try { $pwshOk = [Diagnostics.FileVersionInfo]::GetVersionInfo($pwsh).FileMajorPart -ge 7 } catch { $pwshOk = $false } }',
]

/**
 * The PowerShell a slot runner runs in (Test-SlotShell): Windows PowerShell (powershell.exe, by its name), or
 * PowerShell 7 at its standard path (`$slotPwsh`: PWSH_RULE's path when it passes; its Group Policy is not read, since a
 * runner already running has passed it), by the path Windows gives the process (ExecutablePath), compared whole,
 * ignoring case. A pwsh.exe anywhere else (the Store's, scoop's, a preview) runs no slot this code uses. Needs
 * PWSH_RULE's `$pwsh` and `$pwshOk` just before, and ExecutablePath in the process table.
 */
export const SLOT_SHELL = [
  '$slotPwsh = $null',
  'if ($pwshOk) { $slotPwsh = $pwsh }',
  'function Test-SlotShell($p) { return ($p.Name -eq "powershell.exe" -or ($p.Name -eq "pwsh.exe" -and $null -ne $slotPwsh -and "$($p.ExecutablePath)" -ieq $slotPwsh)) }',
]

/**
 * The first line of every generated script: $env:PSModulePath set to Windows PowerShell 5.1's own
 * module folders (the user's, Program Files', System32's). In a Windows Terminal tab whose environment
 * puts PowerShell 7's folders first, 5.1 loads 7's modules and loses cmdlets (Get-FileHash, live-checks
 * bug 2). Double quotes only, and no variable in them: the line goes inside a single-quoted string too.
 * Each element in parentheses: PowerShell's comma binds tighter than +, so without them the three made
 * one path (a test holds it to three). The window's script, claude-slot.ps1 and claude-layout.ps1, which
 * PowerShell 7 may run, set it only in Windows PowerShell, as claude-launch.ps1 does: in 7 it would load
 * 5.1's copies of 7's own modules through a hidden Windows PowerShell.
 */
export const PSMODULEPATH_RESET =
  '$env:PSModulePath = @(([Environment]::GetFolderPath("MyDocuments") + "\\WindowsPowerShell\\Modules"), ([Environment]::GetFolderPath("ProgramFiles") + "\\WindowsPowerShell\\Modules"), ([Environment]::GetFolderPath("System") + "\\WindowsPowerShell\\v1.0\\Modules")) -join ";"'
/**
 * The variables Claude Code sets in the processes it starts, which a top-level claude must not inherit:
 * the launcher clears these before `claude --resume`, and no other. From the environment-variables
 * reference (code.claude.com/docs/en/env-vars), each "set by Claude Code" or "set automatically":
 * CLAUDE_CODE_CHILD_SESSION (makes a claude nested: no transcript, left out of --resume), CLAUDECODE,
 * CLAUDE_CODE_SESSION_ID, CLAUDE_PID, CLAUDE_EFFORT, CLAUDE_CODE_BRIDGE_SESSION_ID (the old Remote
 * Control connection), CLAUDE_CODE_MESSAGING_SOCKET and CLAUDE_CODE_MESSAGING_TOKEN (each session
 * exports its own, "never one inherited from a parent"), CLAUDE_CODE_REMOTE and
 * CLAUDE_CODE_REMOTE_SESSION_ID (cloud sessions), CLAUDE_JOB_DIR (background sessions). Not in that
 * reference, but set by Claude Code 2.1.318 in its tools' processes, and in neither the user's
 * settings nor the Windows environment: AI_AGENT (`claude-code_<version>_agent`), CLAUDE_CODE_ENTRYPOINT,
 * CLAUDE_CODE_EXECPATH, CLAUDE_CODE_SESSION_ATTENDED. And CLAUDE_CODE_SSE_PORT, which an IDE's terminal sets:
 * a session restarted or switched out of one would hand the old process's IDE link to the new one.
 * And NO_COLOR, which Claude Code sets to 1 in its tool shells: a session started from one would draw
 * no colour. Set by Claude Code 2.1.352 in its tools' processes too: CLAUDE_CODE_CHILD_NOTES_DIR and
 * CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS. And ACCOUNT_SKIP_VAR, which a launch sets only when ACCOUNT_CHECK
 * passes for that launch: every launch path strips it first, and claude-launch.ps1 removes it after claude
 * returns (a cmd window's copy lives in that window's own cmd process), so a session's own later launches
 * never inherit it.
 * claude-launch.ps1 clears these (LAUNCH_ENV_CLEAR), and no other; the claude wrapper and the
 * layout script keep the same list (it is the person's own `claude`, and its tabs start idle). Never one a person sets otherwise; never
 * CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP (LAUNCH_ENV_SET keeps it on: the owner's choice); never
 * WT_SESSION or WT_PROFILE_ID (Claude Code's terminal detection reads WT_SESSION on Windows to draw its
 * Unicode prompt and its links: cleared, a resumed session showed `>` and no links).
 */
export const SESSION_MARKERS = [
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDECODE',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
  'CLAUDE_CODE_BRIDGE_SESSION_ID',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_REMOTE',
  'CLAUDE_CODE_REMOTE_SESSION_ID',
  'CLAUDE_JOB_DIR',
  'AI_AGENT',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS',
  'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG',
  'NO_COLOR',
] as const

/**
 * The variable that turns Claude Code's account prompt off ("This session belongs to another account"), named in its
 * changelog (2.1.339, 2.1.341) and not in its env-vars page. Measured on 2.1.352 (launch-refine, 2026-12-18): it skips
 * the prompt for an interactive `claude --resume`, where `--allow-account-switch` is ignored (it answers `claude -p`
 * alone). Set only when ACCOUNT_CHECK passes for a launch; a session marker, stripped first by every launch path.
 */
export const ACCOUNT_SKIP_VAR = 'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG'

/**
 * Whether a launch skips Claude Code's account prompt for a resume of conversation `$id` in `$folder`, run with the config
 * folder `$config` (PowerShell, a function: Test-AccountPrompt, answering $true to skip). claude-launch.ps1 and the claude
 * wrapper carry it line for line (the wrapper's indented in its function). It skips only when the prompt would show AND both
 * owners are in the person's own list. The prompt shows when the conversation was started on another account or
 * organization than the login's and that pair is not among those Claude Code was told not to ask about again: the
 * conversation's first `session-owner` row (in its first 2000 lines: its account and organization) against
 * `.claude.json`'s `oauthAccount` (CLAUDE_CONFIG_DIR's, else the profile's) and its `approvedAccountMoves` key
 * `login:<account>:<org>>login:<account>:<org>` (read on 2.1.352). Each is found by a pattern: the file is never parsed
 * whole (Windows PowerShell's ConvertFrom-Json refuses two keys that differ only in case, which a projects map can hold).
 * The list is skip-owners.json (skipOwnersPath, from the `skipAccountPromptOwners` setting): the conversation's account and
 * the login's account must each hash (SHA-256, the first 10 hex digits: OWNER_HASH) to an entry of it, or the list holds `*`
 * (EVERY_ACCOUNT), which skips for any pair; a file that is not `{ "v": 1, "owners": [1 to 20 owner hashes or "*"] }` is an empty list. Anything it can't read, and an empty list, answers $false:
 * no skip, and the prompt shows. No account id is shown or kept: only its hash is compared.
 */
export const ACCOUNT_CHECK = [
  'function Test-AccountPrompt($id, $folder, $config) {',
  '  try {',
  "    $acctId = '[A-Za-z0-9-]{8,64}'",
  "    $tx = Join-Path $config ('projects\\' + ($folder -replace '[^A-Za-z0-9]', '-') + '\\' + $id + '.jsonl')",
  '    if (-not (Test-Path -LiteralPath $tx -PathType Leaf)) { return $false }',
  '    $owner = $null',
  '    $reader = New-Object IO.StreamReader($tx, [Text.Encoding]::UTF8)',
  `    try { for ($n = 0; $n -lt 2000 -and $null -eq $owner; $n++) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($row -match '"type"\\s*:\\s*"session-owner"') { $a = [regex]::Match($row, '"accountUuid"\\s*:\\s*"(' + $acctId + ')"'); $o = [regex]::Match($row, '"organizationUuid"\\s*:\\s*"(' + $acctId + ')"'); if ($a.Success -and $o.Success) { $owner = @($a.Groups[1].Value, $o.Groups[1].Value) } } } } finally { $reader.Dispose() }`,
  '    if ($null -eq $owner) { return $false }',
  "    $accountFile = $(if ($env:CLAUDE_CONFIG_DIR) { Join-Path $env:CLAUDE_CONFIG_DIR '.claude.json' } else { Join-Path $env:USERPROFILE '.claude.json' })",
  '    $text = [IO.File]::ReadAllText($accountFile, [Text.Encoding]::UTF8)',
  `    $login = [regex]::Match($text, '"oauthAccount"\\s*:\\s*\\{[^{}]*\\}')`,
  '    if (-not $login.Success) { return $false }',
  `    $a = [regex]::Match($login.Value, '"accountUuid"\\s*:\\s*"(' + $acctId + ')"')`,
  `    $o = [regex]::Match($login.Value, '"organizationUuid"\\s*:\\s*"(' + $acctId + ')"')`,
  '    if (-not $a.Success -or -not $o.Success) { return $false }',
  '    if ($a.Groups[1].Value -ceq $owner[0] -and $o.Groups[1].Value -ceq $owner[1]) { return $false }',
  "    $pair = 'login:' + $owner[0] + ':' + $owner[1] + '>login:' + $a.Groups[1].Value + ':' + $o.Groups[1].Value",
  `    if ([regex]::IsMatch($text, '"' + [regex]::Escape($pair) + '"\\s*:\\s*true')) { return $false }`,
  '    $doc = $null',
  "    try { $doc = [IO.File]::ReadAllText((Join-Path $env:LOCALAPPDATA 'claude-self-tools\\skip-owners.json'), [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { return $false }",
  '    $listed = @($doc.owners)',
  `    if ($doc.v -ne 1 -or $doc.owners -isnot [array] -or $listed.Count -lt 1 -or $listed.Count -gt 20 -or @($listed | Where-Object { $_ -isnot [string] -or $_ -cnotmatch '^([0-9a-f]{10}|\\*)\\z' }).Count -gt 0) { return $false }`,
  '    $hasher = [Security.Cryptography.SHA256]::Create()',
  "    try { $hashes = @($owner[0], $a.Groups[1].Value | ForEach-Object { [BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($_))).Replace('-', '').ToLowerInvariant().Substring(0, 10) }) } finally { $hasher.Dispose() }",
  "    return ($listed -ccontains '*' -or ($listed -ccontains $hashes[0] -and $listed -ccontains $hashes[1]))",
  '  } catch { return $false }',
  '}',
] as const

/**
 * Where a resume of conversation `$id` goes, and which transcripts it supersedes (PowerShell, a function:
 * Resolve-AccountCopy $id $folder $config, answering @{ id; superseded }). claude-launch.ps1 and the claude wrapper carry it
 * line for line, before their last look. An account copy is the transcript Claude Code writes when a resume on another
 * account takes "Copy to <account> and continue" (read on 2.1.352's transcripts): its first row is a history-suppression,
 * its first session-owner row another account or organization than its source's (the pair, compared whole), and its own
 * derived-from row (the one whose sessionId is its own) lists its sources with `via: "fork"`, its whole lineage, the direct
 * source last. A copy joins a conversation only through that direct source. A same-owner fork (a /branch, a --fork-session)
 * is never followed. From `$id` through copies of copies, an account that comes full circle too; the newest member by its
 * last write (a tie to the greater id) is resumed, and each member a copy was made from, but that one, is superseded
 * (ACCOUNT_COPY_RENAME). An `$id` whose transcript is renamed -old is followed through the last line of renamed.jsonl
 * that names it. Only the top-level <uuid>.jsonl files of the folder's own project are read: each one's first rows, and a
 * fork's derived-from rows only when its owner differs from a member's; what is read of each, by its length and last
 * write, is kept in resolve-cache.json in the state folder (version 2). Owners are compared and kept only as hashes: the first
 * 16 lowercase hex digits of SHA-256 over `account:organization`, never an id. Anything it can't read
 * leaves `$id` as it is.
 */
export const ACCOUNT_COPY_RESOLVE = [
  "function Resolve-AccountCopy($id, $folder, $config) {",
  "  $ErrorActionPreference = 'Stop'",
  "  $start = $id",
  "  $found = @{ id = $id; superseded = @() }",
  "  try {",
  "    $uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'",
  "    $acct = '[A-Za-z0-9-]{8,64}'",
  "    $project = Join-Path $config ('projects\\' + ($folder -replace '[^A-Za-z0-9]', '-'))",
  "    if (-not (Test-Path -LiteralPath $project -PathType Container)) { return $found }",
  "    $files = @{}",
  "    foreach ($f in @(Get-ChildItem -LiteralPath $project -Filter '*.jsonl' -File -Force)) { if ($f.Name -cmatch ('^(' + $uuid + ')\\.jsonl\\z')) { $files[$Matches[1]] = $f } }",
  "    $state = $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'claude-self-tools' } else { $null })",
  "    # An id renamed -old reaches its copy: the last line of renamed.jsonl that names it, followed up to 8 times.",
  "    $seen = @{}; $seen[$id] = $true",
  "    for ($hop = 0; $hop -lt 8 -and $null -ne $state -and -not $files.ContainsKey($id); $hop++) {",
  "      $next = $null",
  "      try { foreach ($line in [IO.File]::ReadAllLines((Join-Path $state 'renamed.jsonl'), [Text.Encoding]::UTF8)) { if ($line.Contains($id + '.jsonl')) { $r = $null; try { $r = $line | ConvertFrom-Json } catch { $r = $null }; if ($null -ne $r -and $r -is [Management.Automation.PSCustomObject] -and $line -cmatch '^\\s*\\{' -and $r.from -ceq ($id + '.jsonl') -and $r.resumed -is [string] -and $r.resumed -cmatch ('^' + $uuid + '\\z')) { $next = $r.resumed } } } } catch { $next = $null }",
  "      if ($null -eq $next -or $seen.ContainsKey($next)) { break }",
  "      $seen[$next] = $true",
  "      $id = $next",
  "    }",
  "    if (-not $files.ContainsKey($id)) { return $found }",
  "    # Each transcript's head and direct source, kept by its length and last write in the state folder: a resume reads a big copy once.",
  "    $cacheFile = $(if ($null -ne $state) { Join-Path $state 'resolve-cache.json' } else { $null })",
  "    $cache = @{}",
  "    try { $doc = [IO.File]::ReadAllText($cacheFile, [Text.Encoding]::UTF8) | ConvertFrom-Json; if ($doc.v -eq 2) { foreach ($p in $doc.e.PSObject.Properties) { $c = $p.Value; $names = @($c.PSObject.Properties.Name); if (@('n', 't', 'o', 'f', 's', 'd') | Where-Object { $names -cnotcontains $_ }) { continue }; if (($c.n -is [int] -or $c.n -is [long]) -and ($c.t -is [int] -or $c.t -is [long]) -and ($null -eq $c.o -or ($c.o -is [string] -and $c.o -cmatch '^[0-9a-f]{16}\\z')) -and $c.f -is [bool] -and $c.s -is [bool] -and ($null -eq $c.d -or ($c.d -is [string] -and $c.d -cmatch ('^' + $uuid + '\\z')))) { $cache[$p.Name] = $c } } } } catch { $cache = @{} }",
  "    $heads = @{}",
  "    foreach ($fid in @($files.Keys)) {",
  "      $stamp = $files[$fid].LastWriteTimeUtc.Ticks",
  "      $c = $cache[$fid]",
  "      if ($null -ne $c -and $c.n -eq $files[$fid].Length -and $c.t -eq $stamp) { $heads[$fid] = @{ owner = $c.o; fork = [bool]$c.f; read = [bool]$c.s; direct = $c.d; fresh = $false }; continue }",
  "      $owner = $null; $fork = $false",
  "      $reader = New-Object IO.StreamReader($files[$fid].FullName, [Text.Encoding]::UTF8)",
  "      try { for ($n = 0; $n -lt 50 -and $null -eq $owner; $n++) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($n -eq 0 -and $row -match '\"type\"\\s*:\\s*\"history-suppression\"') { $fork = $true }; if ($row -match '\"type\"\\s*:\\s*\"session-owner\"') { $a = [regex]::Match($row, '\"accountUuid\"\\s*:\\s*\"(' + $acct + ')\"'); $o = [regex]::Match($row, '\"organizationUuid\"\\s*:\\s*\"(' + $acct + ')\"'); if ($a.Success) { $key = $a.Groups[1].Value + ':' + $(if ($o.Success) { $o.Groups[1].Value } else { '' }); $hasher = [Security.Cryptography.SHA256]::Create(); try { $owner = [BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))).Replace('-', '').ToLowerInvariant().Substring(0, 16) } finally { $hasher.Dispose() } } } } } finally { $reader.Dispose(); $row = $null; $a = $null; $o = $null; $key = $null }",
  "      $heads[$fid] = @{ owner = $owner; fork = $fork; read = $false; direct = $null; fresh = $true }",
  "    }",
  "    $family = @{ $id = $null }",
  "    $grew = $true",
  "    while ($grew) {",
  "      $grew = $false",
  "      $owners = @($family.Keys | ForEach-Object { $heads[$_].owner })",
  "      foreach ($fid in @($files.Keys)) {",
  "        $h = $heads[$fid]",
  "        if ($family.ContainsKey($fid) -or -not $h.fork -or $null -eq $h.owner) { continue }",
  "        # A fork's rows are read to its derived-from rows only when its owner (account and organization) differs from a member's: a same-owner branch never is.",
  "        if (@($owners | Where-Object { $null -ne $_ -and $_ -cne $h.owner }).Count -eq 0) { continue }",
  "        if (-not $h.read) {",
  "          $direct = $null",
  "          $reader = New-Object IO.StreamReader($files[$fid].FullName, [Text.Encoding]::UTF8)",
  "          try { while ($true) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($row.Contains('derived-from') -and $row -match '\"type\"\\s*:\\s*\"derived-from\"' -and $row -match ('\"sessionId\"\\s*:\\s*\"' + $fid + '\"')) { foreach ($m in [regex]::Matches($row, '\\{[^{}]*\\}')) { if ($m.Value -match '\"via\"\\s*:\\s*\"fork\"' -and $m.Value -match ('\"id\"\\s*:\\s*\"(' + $uuid + ')\"')) { $direct = $Matches[1] } } } } } finally { $reader.Dispose() }",
  "          $h.read = $true; $h.direct = $direct; $h.fresh = $true",
  "        }",
  "        # A copy lists its whole lineage in its own derived-from row, its direct source last: it joins a member only through that source.",
  "        $s = $h.direct",
  "        if ($null -ne $s -and $family.ContainsKey($s) -and $null -ne $heads[$s].owner -and $h.owner -cne $heads[$s].owner) { $family[$fid] = $s; $grew = $true }",
  "      }",
  "    }",
  "    if ($null -ne $cacheFile -and @($heads.Values | Where-Object { $_.fresh }).Count -gt 0) {",
  "      try {",
  "        $e = @{}",
  "        if ($cache.Count -le 1000) { foreach ($k in @($cache.Keys)) { $e[$k] = $cache[$k] } }",
  "        foreach ($fid in @($heads.Keys)) { $h = $heads[$fid]; $e[$fid] = [ordered]@{ n = $files[$fid].Length; t = $files[$fid].LastWriteTimeUtc.Ticks; o = $h.owner; f = $h.fork; s = $h.read; d = $h.direct } }",
  "        $temp = $cacheFile + '.' + [guid]::NewGuid().ToString('N') + '.tmp'",
  "        [void][IO.Directory]::CreateDirectory($state)",
  "        [IO.File]::WriteAllText($temp, (ConvertTo-Json -Compress -Depth 4 -InputObject ([ordered]@{ v = 2; e = $e })))",
  "        try { if ([IO.File]::Exists($cacheFile)) { [IO.File]::Replace($temp, $cacheFile, [NullString]::Value) } else { [IO.File]::Move($temp, $cacheFile) } } catch { [IO.File]::Delete($temp); throw }",
  "      } catch { }",
  "    }",
  "    $newest = $id",
  "    foreach ($fid in @($family.Keys)) { $t = $files[$fid].LastWriteTimeUtc; $w = $files[$newest].LastWriteTimeUtc; if ($t -gt $w -or ($t -eq $w -and [string]::CompareOrdinal($fid, $newest) -gt 0)) { $newest = $fid } }",
  "    $found.id = $newest",
  "    $found.superseded = @($family.Values | Where-Object { $null -ne $_ -and $_ -cne $newest } | Select-Object -Unique)",
  "  } catch { $found = @{ id = $start; superseded = @() } }",
  "  return $found",
  "}",
] as const

/**
 * The id a resume of `id` reaches through renamed.jsonl's `text`, by the rule ACCOUNT_COPY_RESOLVE follows in PowerShell:
 * each hop takes the last line whose `from` is exactly `<id>.jsonl` and whose `resumed` is a lowercase uuid, up to 8 hops,
 * and stops at a repeat. `id` unchanged when no line names it.
 */
export function followRenamed(text: string, id: string): string {
  let current = id
  const seen = new Set<string>([id])
  for (let hop = 0; hop < 8; hop += 1) {
    let next: string | undefined
    for (const line of text.split('\n')) {
      if (!line.includes(`${current}.jsonl`)) continue
      let row: unknown
      try {
        row = JSON.parse(line)
      } catch {
        continue
      }
      if (typeof row !== 'object' || row === null) continue
      const { from, resumed } = row as { readonly from?: unknown; readonly resumed?: unknown }
      if (from === `${current}.jsonl` && typeof resumed === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(resumed)) next = resumed
    }
    if (next === undefined || seen.has(next)) break
    seen.add(next)
    current = next
  }
  return current
}

/**
 * Renames a superseded transcript `<old>.jsonl` to `<old>-old.jsonl` (else `-old-2`, `-old-3`, ...: never over a file), and its
 * folder `<old>\` to the same name, only while nothing holds the conversation, read again right then (Get-Live, RECHECK); a
 * rename Windows refuses means something holds it, and is skipped. The conversation's claim lock is taken (CreateNew, no
 * sharing) before that look and held through the move, so a resume can't start in between; one already there skips the
 * rename. Each rename is a line of %LOCALAPPDATA%\claude-self-tools\renamed.jsonl, `"dir":false` when the folder's rename
 * failed. Never deletes. PowerShell, a function: Rename-Superseded $old $folder $config $configDirs $resumed, answering
 * @{ done; why }: `why` $null when all of it is renamed, else why not, `done` true when the transcript is renamed but not
 * its folder. Carried line for line as ACCOUNT_COPY_RESOLVE is.
 */
export const ACCOUNT_COPY_RENAME = [
  "function Rename-Superseded($old, $folder, $config, $configDirs, $resumed) {",
  "  $ErrorActionPreference = 'Stop'",
  "  $done = $false",
  "  try {",
  "    $project = Join-Path $config ('projects\\' + ($folder -replace '[^A-Za-z0-9]', '-'))",
  "    $file = Join-Path $project ($old + '.jsonl')",
  "    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return @{ done = $false; why = 'it is not there' } }",
  "    if (-not $env:LOCALAPPDATA) { return @{ done = $false; why = 'the state folder is not known, so its claim lock cannot be held' } }",
  "    # Its claim lock is held, through the look and the move: a resume that starts in between finds it claimed.",
  "    $lockPath = Join-Path $env:LOCALAPPDATA ('claude-self-tools\\claims\\' + $old + '.lock')",
  "    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($lockPath))",
  "    try { $lock = [IO.File]::Open($lockPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None) } catch { return @{ done = $false; why = 'its claim lock is held, or cannot be taken (' + $_.Exception.Message + ')' } }",
  "    try {",
  "      $held = Get-Live $old $configDirs",
  "      if ($null -ne $held) { return @{ done = $false; why = $held } }",
  "      $n = 1",
  "      do { $suffix = $(if ($n -eq 1) { '-old' } else { '-old-' + $n }); $target = Join-Path $project ($old + $suffix + '.jsonl'); $dirTarget = Join-Path $project ($old + $suffix); $n++ } while ((Test-Path -LiteralPath $target) -or (Test-Path -LiteralPath $dirTarget))",
  "      try { [IO.File]::Move($file, $target) } catch { return @{ done = $false; why = 'Windows refused the rename, so something holds it (' + $_.Exception.Message + ')' } }",
  "      $done = $true",
  "      $dirWhy = $null",
  "      $dir = Join-Path $project $old",
  "      if (Test-Path -LiteralPath $dir -PathType Container) { try { [IO.Directory]::Move($dir, $dirTarget) } catch { $dirWhy = $_.Exception.Message } }",
  "      try { $log = Join-Path $env:LOCALAPPDATA 'claude-self-tools\\renamed.jsonl'; [IO.File]::AppendAllText($log, ('{\"v\":1,\"at\":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ',\"from\":\"' + $old + '.jsonl\",\"to\":\"' + $old + $suffix + '.jsonl\",\"resumed\":\"' + $resumed + '\",\"dir\":' + $(if ($null -eq $dirWhy) { 'true' } else { 'false' }) + '}' + \"`n\")) } catch { }",
  "      return @{ done = $true; why = $(if ($null -eq $dirWhy) { $null } else { 'its folder was not renamed (' + $dirWhy + ')' }) }",
  "    } finally { $lock.Dispose(); try { [IO.File]::Delete($lockPath) } catch { } }",
  "  } catch { return @{ done = $done; why = 'it could not be renamed (' + $_.Exception.Message + ')' } }",
  "}",
] as const

/**
 * A resume sent to another conversation (Resolve-AccountCopy) takes the asked conversation's claim lock and color with it:
 * the lock's bytes written to the copy's lock (CreateNew, never over a live one) and the asked one's deleted; colors\<asked>.json
 * moved to colors\<copy>.json. `$global:ClaudeLaunchRedirect` names the copy for the window that ran the script, which gives
 * that claim back. A copy whose claim lock a live launch holds stops the move before anything is moved, the color
 * included: the function answers why (a sentence ending in a period), and the caller stops the launch. A stale lock on the
 * copy is taken over (Open-Stale-Claim, TAKE_CLAIM's rule). Anything else it can't move is said, and the launch goes on;
 * it answers nothing then. PowerShell, a function: Move-Redirect $asked $copy.
 * Carried line for line as ACCOUNT_COPY_RESOLVE is, in claude-launch.ps1 and the claude wrapper (indented there).
 */
export const MOVE_REDIRECT = [
  String.raw`# A stale claim lock (its creator isn't running, and it is older than 15 minutes; one that can't be read, by its file's age)`,
  String.raw`# is taken over as TAKE_CLAIM takes one: opened once for writing, read and judged through that handle, and emptied and`,
  String.raw`# written by the caller. $null when it is live or can't be opened.`,
  String.raw`function Open-Stale-Claim($path) {`,
  String.raw`  $stream = $null`,
  String.raw`  try { $stream = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::Read) } catch { return $null }`,
  String.raw`  $over = $false`,
  String.raw`  try {`,
  String.raw`    function Test-Creator($pidValue, $createdValue) {`,
  String.raw`      $creator = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $([long]$pidValue)" -ErrorAction Stop`,
  String.raw`      return ($null -ne $creator -and $null -ne $creator.CreationDate -and [math]::Abs([long]$creator.CreationDate.ToFileTimeUtc() - [long]"$createdValue") -le ${PROC_START_TOLERANCE})`,
  String.raw`    }`,
  String.raw`    $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8, $true, 4096, $true)`,
  String.raw`    $oldText = $reader.ReadToEnd()`,
  String.raw`    $reader.Dispose()`,
  String.raw`    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()`,
  String.raw`    $old = $null`,
  String.raw`    try { $old = $oldText | ConvertFrom-Json } catch { $old = $null }`,
  String.raw`    if ($null -ne $old -and $old.pid -is [ValueType] -and "$($old.created)" -match '^\d{1,20}\z' -and $old.at -is [ValueType]) {`,
  String.raw`      $over = (-not (Test-Creator $old.pid $old.created)) -and (($nowMs - [double]$old.at) -gt ${CLAIM_STALE_MS})`,
  String.raw`    } else {`,
  String.raw`      $over = ($nowMs - ([DateTimeOffset]([IO.File]::GetLastWriteTimeUtc($path))).ToUnixTimeMilliseconds()) -gt ${CLAIM_STALE_MS}`,
  String.raw`    }`,
  String.raw`    # A process the lock was re-owned to (relockScript): the lock stands while it runs, whoever made it.`,
  String.raw`    if ($over -and $null -ne $old -and $null -ne $old.holder -and $old.holder.pid -is [ValueType] -and "$($old.holder.created)" -match '^\d{1,20}\z' -and (Test-Creator $old.holder.pid $old.holder.created)) { $over = $false }`,
  String.raw`  } catch { $over = $false } finally { if (-not $over) { $stream.Dispose() } }`,
  String.raw`  if ($over) { return $stream }`,
  String.raw`  return $null`,
  String.raw`}`,
  "# A resume sent to another conversation (Resolve-AccountCopy) takes the asked conversation's claim lock and color with it:",
  "# the lock's bytes written to the copy's lock (CreateNew: never over one, a stale one taken over: Open-Stale-Claim) and the",
  "# asked one's deleted; colors\\<asked>.json moved to colors\\<copy>.json. $global:ClaudeLaunchRedirect names the copy for the",
  "# window that ran this script, which gives that claim back. A copy whose claim lock a live launch holds stops the move before",
  "# anything is moved, the color included: the function answers why (a sentence ending in a period), and the caller stops the",
  "# launch. Anything else it can't move is said, and the launch goes on; it answers nothing then.",
  "function Move-Redirect($asked, $copy) {",
  "  try {",
  "    if (-not $env:LOCALAPPDATA) { return }",
  "    $state = Join-Path $env:LOCALAPPDATA 'claude-self-tools'",
  "    $from = Join-Path $state ('claims\\' + $asked + '.lock')",
  "    $to = Join-Path $state ('claims\\' + $copy + '.lock')",
  "    if (Test-Path -LiteralPath $from -PathType Leaf) {",
  "      $bytes = [IO.File]::ReadAllBytes($from)",
  "      $stream = $null",
  "      try { $stream = [IO.File]::Open($to, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read) } catch {",
  "        $openError = $_.Exception.Message",
  "        $stream = Open-Stale-Claim $to",
  "        if ($null -eq $stream) { return ('conversation ' + $copy + ', the newer account copy of ' + $asked + ', is claimed by another launch, or its claim cannot be taken (' + $openError + ').') }",
  "      }",
  "      try { $stream.SetLength(0); $stream.Write($bytes, 0, $bytes.Length); $stream.Flush() } finally { $stream.Dispose() }",
  "      try { [IO.File]::Delete($from) } catch { Write-Host ('claude-launch: the claim on ' + $asked + ' could not be given back (' + $_.Exception.Message + ').') }",
  "      $global:ClaudeLaunchRedirect = $copy",
  "    }",
  "    $fromColor = Join-Path $state ('colors\\' + $asked + '.json')",
  "    if (Test-Path -LiteralPath $fromColor -PathType Leaf) {",
  "      $toColor = Join-Path $state ('colors\\' + $copy + '.json')",
  "      if ([IO.File]::Exists($toColor)) { [IO.File]::Replace($fromColor, $toColor, [NullString]::Value) } else { [IO.File]::Move($fromColor, $toColor) }",
  "    }",
  "  } catch { Write-Host ('claude-launch: the claim and the color of ' + $asked + ' did not move to ' + $copy + ' (' + $_.Exception.Message + ').') }",
  "}",
] as const

/** The colors /color takes (Claude Code's own list, 2.1.319), and `default`, which resets the prompt bar: a launch's `color`, and self-color's. */
export const COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan', 'default'] as const

/** A prompt bar color /color takes. */
export type LaunchColor = (typeof COLORS)[number]

/**
 * Where a launch leaves a session's prompt bar color, by the session's id (idPath), for self-color to read at that
 * session's start and apply once: `{ "v": 1, "color": "<color>", "at": <ms> }`, written whole. Throws on an id that
 * isn't a session id.
 */
export const colorPath = (state: string, id: string): string => idPath(state, 'color', id)

/**
 * The launch environment (\u00a75.9, D55), applied by claude-launch.ps1 alone, right before claude: these
 * cleared. SESSION_MARKERS, NO_COLOR among them (Claude Code sets it in its tool shells, so a tab
 * launched from one draws no colour). Never WT_SESSION or WT_PROFILE_ID, never the REAP setting.
 */
export const LAUNCH_ENV_CLEAR: readonly string[] = [...SESSION_MARKERS]

/**
 * The launch environment, set by claude-launch.ps1 right before claude: transcripts on whatever marker
 * a later Claude Code adds that LAUNCH_ENV_CLEAR doesn't clear yet; and the background-shell
 * memory-pressure reap kept off (the owner's choice, 2026-11-04: the page file carries the load).
 */
export const LAUNCH_ENV_SET: Readonly<Record<string, string>> = {
  CLAUDE_CODE_FORCE_SESSION_PERSISTENCE: '1',
  CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP: '1',
}

/**
 * Removed by claude-launch.ps1 as well, after LAUNCH_ENV_CLEAR (the slot runner, which runs it in its own
 * process, puts the first back for its next run): PSExecutionPolicyPreference (an -ExecutionPolicy on
 * the command line that ran the launcher was for it alone), and CLAUDE_PANE_TOKEN (the claude wrapper's
 * token for the tab a session ran in, which every process under that claude inherits: a session resumed
 * in a window or a slot has no tab of its own, and an inherited token would point its later restarts at
 * that tab's pane file).
 */
export const LAUNCH_ENV_DROP: readonly string[] = ['PSExecutionPolicyPreference', 'CLAUDE_PANE_TOKEN']

/** How long after a classic SessionStart for another conversation the arriving side writes the left record. */
export const LEFT_SETTLE_MS = 3000

/** An exiting process may append its last rows this long after its left record's `at`, and no longer. */
export const LEFT_EXIT_FLUSH_MS = 10_000

/** A left record older than this waives nothing. */
export const LEFT_MAX_AGE_MS = 600_000

/** A left record whose `at` is further ahead than this waives nothing. */
export const LEFT_AHEAD_MS = 5000

/** A heartbeat this long after a left record's `at` says the conversation ran again: no waiver. */
export const LEFT_BEAT_GRACE_MS = 10_000

/** A left record this recent, of the same id, how and process, is the same move: a second writer takes it as written (leftScript). */
export const LEFT_SAME_MOVE_MS = 30_000

// ---------------------------------------------------------------------------------------------
// PowerShell the scripts share. Each fragment is lines of Windows PowerShell 5.1.

/** A process's parent, while it is older than the child: a later process that took a gone parent's id is none. */
const GET_PARENT = [
  'function Get-Parent($child) {',
  '  $up = $table[[int]$child.ParentProcessId]',
  '  if ($null -ne $up -and $up.CreationDate -le $child.CreationDate) { return $up }',
  '  return $null',
  '}',
]

/**
 * A process's creation time as a FILETIME, 0 when the table has none (the idle and system processes),
 * as a decimal string: FILETIMEs pass 2^53, where a JavaScript number keeps multiples of 16 only, so
 * the answer never carries one as a number.
 */
const GET_CREATED = ['function Get-Created($p) { if ($null -eq $p.CreationDate) { return "0" } return [string][long]$p.CreationDate.ToFileTimeUtc() }']

/**
 * The slot runner this session's claude.exe runs under, when its parent is one: `$up` is that parent
 * (from the walk), and it counts only when it is Windows PowerShell, or PowerShell 7 at its standard path
 * (Test-SlotShell, SLOT_SHELL), running `-File ...\claude-slot.ps1`.
 * Sets `$slot` (pid, created, id = `<pid>-<created>`, path, sha256, and hashError when it couldn't be
 * hashed; created and id strings) and `$slotOk` (its script has the shipped hash). The hash is .NET's,
 * never Get-FileHash: in a Windows Terminal tab whose PSModulePath puts PowerShell 7's folders first,
 * Windows PowerShell 5.1 loads 7's Utility module, which has no Get-FileHash. A file over 64 KB isn't
 * read: it is no slot runner, and its hash error says so. `$slotSeen`: the parent runs claude-slot.ps1
 * some other way (a pwsh.exe elsewhere than its standard path, -f, a path the match doesn't take), so it is
 * no slot this code uses, and the fallback says so. Needs SLOT_SHELL.
 */
const FIND_SLOT = [
  '$slot = $null',
  '$slotOk = $false',
  '$slotStale = $false',
  '$slotSeen = $false',
  String.raw`if ($null -ne $session -and $null -ne $up -and (Test-SlotShell $up) -and "$($up.CommandLine)" -match "-File\s+(\x22?)(?<path>[A-Za-z]:\\[^\x22]*?\\claude-slot\.ps1)\1(\s|\z)") {`,
  '  $slotPath = $Matches["path"]',
  '  $slotHash = $null',
  '  $slotHashError = $null',
  '  try { if ([IO.FileInfo]::new($slotPath).Length -gt 65536) { throw "the file is over 64 KB, so it is not the slot runner" }; $hasher = [Security.Cryptography.SHA256]::Create(); try { $slotHash = [BitConverter]::ToString($hasher.ComputeHash([IO.File]::ReadAllBytes($slotPath))).Replace("-", "").ToLowerInvariant() } finally { $hasher.Dispose() } } catch { $slotHash = $null; $slotHashError = "$($_.Exception.Message)" }',
  '  $slotCreated = Get-Created $up',
  '  $slot = [ordered]@{ pid = [long]$up.ProcessId; created = $slotCreated; id = "$($up.ProcessId)-$slotCreated"; path = $slotPath; sha256 = $slotHash }',
  '  if ($null -ne $slotHashError) { $slot["hashError"] = $slotHashError }',
  `  $slotOk = $slotHash -eq '${SLOT_SCRIPT_SHA256}'`,
  // The file's hash says what a new run would be, not what this process runs: left with Ctrl+C it reads no
  // record, and started before a newer copy it runs older code. Its own beacon, by its id, says both.
  '  if ($slotOk) {',
  '    $slotLook = $null',
  '    if ($null -ne $state) { try { $slotLook = Get-Beacon ([IO.File]::ReadAllText((Join-Path $state ("slots\\" + $slot["id"] + ".state.json")), [Text.Encoding]::UTF8) | ConvertFrom-Json) } catch { $slotLook = $null } }',
  `    if ($null -eq $slotLook -or $slotLook["sha256"] -cne '${SLOT_SCRIPT_SHA256}') { $slotOk = $false; $slotStale = $true }`,
  '  }',
  '  $slot["live"] = $slotOk',
  String.raw`} elseif ($null -ne $session -and $null -ne $up -and ($up.Name -eq "powershell.exe" -or $up.Name -eq "pwsh.exe") -and "$($up.CommandLine)" -match "claude-slot\.ps1") { $slotSeen = $true }`,
]

/** Whether the error in a catch block is a sharing violation, a file already there, or another plain I/O failure. */
const IS_IO = '($_.Exception -is [IO.IOException] -or $_.Exception.InnerException -is [IO.IOException])'

/**
 * Takes the claim lock `$claimPath` for `$by`, with CreateNew, so of two that race one wins. A lock
 * already there is taken over only when it is this session's own (its creator is this claude.exe) or
 * stale (its creator isn't running and it is older than 15 minutes; one that can't be read, by its
 * file's age). The takeover is one exclusive handle, never a delete and a create: it opens the lock
 * for writing with no one else allowed to write it, reads and judges it through that handle, and
 * writes the new claim over it in place. A second taker can't open it meanwhile, and reports it held.
 * Needs `$table`, `$session`, `$by`, `$transport`, `$claimPath`; sets `$taken`.
 */
const TAKE_CLAIM = [
  'function New-Claim($path, $text) {',
  '  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))',
  '  try { $stream = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read) }',
  `  catch { if ${IS_IO} { return $false } throw }`,
  '  try { $bytes = [Text.Encoding]::UTF8.GetBytes($text); $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }',
  '  return $true',
  '}',
  'function Set-Claim($path, $text) {',
  '  try { $stream = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::Read) }',
  '  catch {',
  '    if ($_.Exception -is [IO.FileNotFoundException] -or $_.Exception.InnerException -is [IO.FileNotFoundException]) { return (New-Claim $path $text) }',
  `    if ${IS_IO} { return $false }`,
  '    throw',
  '  }',
  '  try {',
  '    $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8, $true, 4096, $true)',
  '    $oldText = $reader.ReadToEnd()',
  '    $reader.Dispose()',
  '    $old = $null',
  '    try { $old = $oldText | ConvertFrom-Json } catch { $old = $null }',
  '    $age = $nowMs - ([DateTimeOffset]([IO.File]::GetLastWriteTimeUtc($path))).ToUnixTimeMilliseconds()',
  '    $over = $false',
  '    if ($null -ne $old -and $old.pid -is [ValueType] -and "$($old.created)" -match "^\\d{1,20}\\z" -and $old.at -is [ValueType]) {',
  '      $creator = $table[[int]$old.pid]',
  `      $running = $null -ne $creator -and $null -ne $creator.CreationDate -and [math]::Abs([long]$creator.CreationDate.ToFileTimeUtc() - [long]"$($old.created)") -le ${PROC_START_TOLERANCE}`,
  `      $over = ($running -and [long]$old.pid -eq [long]$session.ProcessId) -or ((-not $running) -and ($nowMs - [double]$old.at) -gt ${CLAIM_STALE_MS})`,
  `    } else { $over = $age -gt ${CLAIM_STALE_MS} }`,
  // A process the lock was re-owned to (relockScript): the lock stands while it runs, whoever made it.
  '    if ($null -ne $old -and $null -ne $old.holder -and $old.holder.pid -is [ValueType] -and "$($old.holder.created)" -match "^\\d{1,20}\\z") {',
  '      $holds = $table[[int]$old.holder.pid]',
  `      if ($null -ne $holds -and $null -ne $holds.CreationDate -and [math]::Abs([long]$holds.CreationDate.ToFileTimeUtc() - [long]"$($old.holder.created)") -le ${PROC_START_TOLERANCE}) { $over = $false }`,
  '    }',
  '    if (-not $over) { return $false }',
  '    $bytes = [Text.Encoding]::UTF8.GetBytes($text)',
  '    $stream.SetLength(0)',
  '    $stream.Write($bytes, 0, $bytes.Length)',
  '    $stream.Flush()',
  '    return $true',
  '  } finally { $stream.Dispose() }',
  '}',
  '$nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()',
  '$claimText = [ordered]@{ v = 1; by = $by; pid = [long]$session.ProcessId; created = (Get-Created $session); at = $nowMs; transport = $transport } | ConvertTo-Json -Compress',
  '$taken = New-Claim $claimPath $claimText',
  'if (-not $taken) { $taken = Set-Claim $claimPath $claimText }',
]

/**
 * The last-moment re-check, in the launcher's window and the slot runner: whether a running Claude
 * Code holds conversation `$id` now, read from `$configDirs`' registries (L1) and every process's
 * command line (L2). Sets `$live`, null when nothing holds it, else a line saying why it isn't resumed.
 * A registry file of a running claude.exe that can't be read, or reads in another shape, is read again
 * twice, 250 ms apart (Claude Code may be rewriting it), and then counts as unknown, which resumes
 * nothing. The same rules as the probe's liveness: sessionId compared without regard to case; a file
 * that names `$id` in any key but sessionId, cwd and name refuses; and a command line naming `$id`
 * (L2) is passed over only for a claude.exe whose own registry file is current (its pid, and its
 * procStart within 1 ms of its start), well formed, and names another conversation, and which started
 * more than 60 s before the process table was read: a process started as `claude --resume <id>` keeps
 * that line after it switched in place to another, and a fresh one may not have written it yet. Anything else that can't be read throws, and a caller that catches it resumes nothing. No
 * single quote in these lines: the launcher carries each inside one. A running claude.exe whose file
 * names $id refuses whatever its procStart; the start time only words the line. procStart compares as a [double]:
 * a string of digits, as Claude Code 2.1.318 writes it, converts as a number does, and at today's
 * FILETIMEs a double is off by at most 32 ticks, well within the 1 ms tolerance.
 * A process that has exited by the time it would count, for L1 or L2, is passed over (Test-Exited):
 * it holds nothing, and the claude.exe a slot, a window or the claude wrapper just waited out names
 * the conversation on its command line. Asked only of the few that would count, never of the whole
 * table. Gone (GetProcessById: not running) is exited; a process that can't be asked (access denied),
 * or a pid another process has taken since, counts as before. On Windows 11 an exited process isn't
 * listed by Win32_Process even while a handle to it is open (seen in PowerShell 5.1 and 7), so this
 * is for a process that exits between the table's read and the look, or a Windows that lists one.
 */
/**
 * Whether a process of the table has exited, by asking it: one that has can still be listed for a moment after
 * its exit code reads. Anything but "no such process" that can't be read counts as still there. Needs `$p.ProcessId`.
 */
export const TEST_EXITED = 'function Test-Exited($p) { $h = $null; try { $h = [Diagnostics.Process]::GetProcessById([int]$p.ProcessId); return $h.HasExited } catch { return ($_.Exception -is [ArgumentException] -or $_.Exception.InnerException -is [ArgumentException]) } finally { if ($null -ne $h) { $h.Dispose() } } }'

export const RECHECK = [
  '$live = $null',
  TEST_EXITED,
  '$procs = @{}',
  'foreach ($p in (Get-CimInstance -ClassName Win32_Process -Property ProcessId, Name, CreationDate, CommandLine)) { $procs[[int]$p.ProcessId] = $p }',
  // The table's time, read as soon as it is: a process started less than 60 s before it keeps L2.
  '$snapshotFt = [DateTime]::UtcNow.ToFileTimeUtc()',
  // The claude.exe whose own registry file is current, well formed and names another conversation.
  '$elsewhere = @{}',
  'foreach ($dir in $configDirs) {',
  '  $reg = Join-Path $dir "sessions"',
  '  if ($null -ne $live -or -not (Test-Path -LiteralPath $reg -PathType Container)) { continue }',
  '  foreach ($f in @(Get-ChildItem -LiteralPath $reg -Filter "*.json" -File -Force)) {',
  '    $p = $null',
  String.raw`    if ($f.BaseName -match "^\d{1,10}\z") { $p = $procs[[int]$f.BaseName] }`,
  '    if ($null -eq $p -or $p.Name -ne "claude.exe") { continue }',
  '    if (Test-Exited $p) { continue }',
  '    $e = $null',
  '    for ($try = 1; $try -le 3 -and $null -eq $e; $try++) {',
  '      try { $e = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $e = $null }',
  '      if ($null -ne $e -and ($e.sessionId -isnot [string] -or $null -eq $e.procStart)) { $e = $null }',
  '      if ($null -eq $e -and $try -lt 3) { Start-Sleep -Milliseconds 250 }',
  '    }',
  '    if ($null -eq $e) { $live = "whether it is open elsewhere is unknown: the registry file of Claude Code $($f.BaseName) could not be read, three times, or has another shape"; break }',
  // A running claude.exe whose file names the id holds it, whatever its procStart: the start time only
  // words the line (a unit or a field that moved, procStartFt, must never read as free).
  '    $near = $false',
  `    try { $near = [math]::Abs([double]$p.CreationDate.ToFileTimeUtc() - [double]$e.procStart) -le ${PROC_START_TOLERANCE} } catch { $near = $false }`,
  '    if ($e.sessionId -eq $id) {',
  '      if ($near) { $live = "it is open elsewhere: Claude Code $($f.BaseName) holds it (L1)" } else { $live = "it may be open elsewhere: the registry file of running Claude Code $($f.BaseName) names it, though its procStart is not that process start time (a stale file, or a format this check does not know)" }',
  '      break',
  '    }',
  // Named in another key (cwd and name are free text): what that process holds is unclear.
  '    $named = $false',
  '    foreach ($prop in $e.PSObject.Properties) { if ($prop.Name -cne "sessionId" -and $prop.Name -cne "cwd" -and $prop.Name -cne "name" -and "$(ConvertTo-Json -InputObject $prop.Value -Compress -Depth 8)".IndexOf($id, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $named = $true } }',
  '    if ($named) { $live = "it may be open elsewhere: the registry file of running Claude Code $($f.BaseName) names it outside its sessionId"; break }',
  '    $pidOk = $false',
  '    try { $pidOk = [long]$e.pid -eq [long]$p.ProcessId } catch { $pidOk = $false }',
  String.raw`    if ($near -and $pidOk -and ($snapshotFt - [long]$p.CreationDate.ToFileTimeUtc()) -gt ` + `${LAUNCH_LINE_TRUSTED_AFTER_MS * 10_000}` + String.raw` -and $e.sessionId -match "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z") { $elsewhere[[int]$p.ProcessId] = $true }`,
  '  }',
  '}',
  // L2: a command line naming it, past a claude.exe whose own current entry names another conversation.
  String.raw`if ($null -eq $live) { foreach ($p in $procs.Values) { if ($null -eq $live -and $p.ProcessId -ne $PID -and -not $elsewhere.ContainsKey([int]$p.ProcessId) -and "$($p.CommandLine)" -match "(^|[\s\x22])(--resume|--session-id|-r)(\s+|=)[\x22\x27]?$id" -and -not (Test-Exited $p)) { $live = "it is open elsewhere: process $($p.ProcessId) names it on its command line (L2)" } } }`,
] as const

/**
 * The classes the probe gives a process from its command line (S2-S6), which never leaves the script:
 * `git` (git.exe and its helpers), `heavy-slot` (a shell running heavy-slot.sh), `dev` (next dev or
 * start, vite, Playwright, a browser under remote debugging), `build` (pnpm, npm, vitest, eslint, tsc),
 * `shell` (any other bash, sh, pwsh or powershell: a background job of the Bash, PowerShell or Monitor
 * tool; the PowerShell tool's parser at rest is a `shell` the rules pass over, toolParsers). Anything else
 * (an MCP server's node, cmd or conhost) has no class.
 */
export const PROCESS_CLASSES = ['git', 'heavy-slot', 'dev', 'build', 'shell'] as const
export type ProcessClass = (typeof PROCESS_CLASSES)[number]

/**
 * Whether a process is a claude.exe running a Claude Code command (`claude plugin ...`, `mcp`,
 * `doctor`, `update`, `install`, `config`, `auth`, `--version`, `--help`): its arguments start
 * with one, and name no conversation anywhere (no --resume, -r, --session-id, --continue, -c, -p or
 * --print). Such a run holds no conversation and has no registry entry: liveness counts it, and the
 * claude.exe it starts, as accounted. Only the answer leaves the script, never the command line.
 */
export const GET_CLI = [
  'function Get-Cli($p) {',
  '  if ("$($p.Name)".ToLowerInvariant() -ne "claude.exe") { return $false }',
  String.raw`  if ("$($p.CommandLine)" -notmatch '^\s*("[^"]*"|\S+)\s*(?<rest>.*)$') { return $false }`,
  '  $rest = $Matches["rest"]',
  String.raw`  if ($rest -notmatch '^(plugin|mcp|doctor|update|install|config|auth|--version|-v|--help|-h)(\s|$)') { return $false }`,
  String.raw`  if ($rest -match '(^|\s)(--resume|-r|--session-id|--continue|-c|-p|--print)(\s|=|$)') { return $false }`,
  '  return $true',
  '}',
]

/** The one folder, under the temp folder, every test stub claude.exe runs from (scripts/stub.mjs): what Get-Aside passes over. */
export const TEST_STUB_FOLDER = 'claude-self-tools-test-stubs'

/**
 * Get-Aside: a claude.exe that holds no conversation and has no registry entry, though it is no Claude Code
 * command: Claude Code's own daemon (`daemon ...`) and the pty host of a background session (`--bg-pty-host`),
 * which /fork and /background start, and a test stub, by its folder (TEST_STUB_FOLDER under the temp folder).
 * Liveness counts it as accounted, so that none refuses every switch on the machine while it runs; the session
 * count and the floor still count it. A second real install, or one under another config folder, is what the
 * unaccounted rule guards against, and stays unaccounted: only these three are passed over. Only the answer
 * leaves the script. Needs ExecutablePath in the table.
 */
export const GET_ASIDE = [
  'function Get-Aside($p) {',
  '  if ("$($p.Name)".ToLowerInvariant() -ne "claude.exe") { return $false }',
  `  if ("$($p.ExecutablePath)".StartsWith([IO.Path]::GetTempPath() + '${TEST_STUB_FOLDER}\\', [StringComparison]::OrdinalIgnoreCase)) { return $true }`,
  String.raw`  if ("$($p.CommandLine)" -notmatch '^\s*("[^"]*"|\S+)\s*(?<rest>.*)$') { return $false }`,
  String.raw`  return ($Matches["rest"] -match '^(daemon|--bg-pty-host)(\s|$)')`,
  '}',
]

/**
 * A claude.exe in its last 70 to 120 ms reads an empty command line, so Get-Cli can't tell it is a
 * Claude Code command, and it would read as unaccounted. Each claude.exe whose command line reads
 * empty is read again, once, 300 ms later: gone (or its pid another process's), it is dropped from
 * the table; there, it is read as it is then. Still empty, it stays, unaccounted: that fails closed.
 */
export const READ_BLANK_AGAIN = [
  '$blank = @($table.Values | Where-Object { $_.Name -eq "claude.exe" -and [string]::IsNullOrEmpty("$($_.CommandLine)") })',
  'if ($blank.Count -gt 0) {',
  '  Start-Sleep -Milliseconds 300',
  '  foreach ($b in $blank) {',
  '    $again = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $([int]$b.ProcessId)" -Property ProcessId, ParentProcessId, Name, CreationDate, CommandLine, ExecutablePath',
  '    if ($null -eq $again -or $again.CreationDate -ne $b.CreationDate) { $table.Remove([int]$b.ProcessId) } else { $table[[int]$b.ProcessId] = $again }',
  '  }',
  '}',
]

const GET_CLASS = [
  'function Get-Class($p) {',
  '  $n = "$($p.Name)".ToLowerInvariant()',
  '  $c = "$($p.CommandLine)"',
  '  if ($n -match "^git(-[a-z0-9-]+)?\\.exe\\z") { return "git" }',
  '  if ($n -eq "bash.exe" -or $n -eq "sh.exe") { if ($c -match "heavy-slot\\.sh") { return "heavy-slot" } return "shell" }',
  '  if ($n -eq "pwsh.exe" -or $n -eq "powershell.exe") { return "shell" }',
  '  if ($n -eq "pnpm.exe" -or $n -eq "npm.exe") { return "build" }',
  '  if ($n -eq "node.exe" -or $n -eq "bun.exe" -or $n -eq "cmd.exe") {',
  String.raw`    if ($c -match "\bnext(\.js)?[\x22\x27]?\s+(dev|start)\b|playwright|\bvite(\.js)?[\x22\x27]?(\s|\z)") { return "dev" }`,
  String.raw`    if ($c -match "vitest|eslint|\btsc(\.js)?\b|\bpnpm|npm-cli\.js|\bnpm(\.cmd)?(\s|\z)") { return "build" }`,
  '    return $null',
  '  }',
  '  if ($n -eq "chrome.exe" -or $n -eq "msedge.exe") { if ($c -match "--remote-debugging|ms-playwright") { return "dev" } return $null }',
  '  return $null',
  '}',
]

/**
 * The PowerShell tool's parser: a pwsh.exe (or powershell.exe) Claude Code starts right under its claude.exe as
 * `"<path>\pwsh.exe" -NoProfile -NonInteractive -NoLogo -EncodedCommand <bootstrap>` and keeps open between
 * PowerShell calls. It parses each command for the tool's permission check and runs none: it reads a frame from its
 * stdin, parses it, writes the answer, and waits for the next. Its only child is its console host (conhost.exe), and
 * Claude Code starts another when it next needs one. The tool's commands, and its background jobs, run elsewhere:
 * each in a pwsh.exe of its own (`-Command "$__claudeCodeScript = ..."`) under a cmd.exe under claude.exe.
 *
 * Its bootstrap, decoded, begins with PARSER_START and ends with PARSER_END, each read off a live parser (Claude Code
 * 2.1.347, Windows 11, 2026-12-15); PARSER_END is the same literal in 2.1.346, 2.1.347 and 2.1.348.
 */
export const PARSER_START = "trap{exit 1};$env:PSModulePath=$PSHOME+'/Modules';$env:PATH=$PSHOME;$ErrorActionPreference='SilentlyContinue';$parseScript={"
export const PARSER_END =
  `$known=[AppDomain]::CurrentDomain.GetAssemblies().Count;while($null -ne ($frame=$realInput.ReadLine())){$part=$frame.Split(' ');if($part.Count -ne 3 -or $part[2].Length -ne [int]$part[1]){exit 3};[Console]::SetIn([IO.StringReader]::new($part[2]));$answer=-join(&$parseScript);$count=[AppDomain]::CurrentDomain.GetAssemblies().Count;[Console]::Out.WriteLine($part[0]+" "+$answer.Length+" "+$answer+" "+($count-$known));[Console]::Out.Flush();$known=$count}`

/** What Get-Parser says of a pwsh.exe or powershell.exe: `exact`, the PowerShell tool's parser; `flags`, its command line alone. */
export type ParserShape = 'exact' | 'flags'

/**
 * Get-Parser: whether a pwsh.exe or powershell.exe is shaped like the PowerShell tool's parser (PARSER_START): `exact`
 * when its command line is the parser's, flag for flag and in that order, and its bootstrap, decoded, begins with
 * PARSER_START and ends with PARSER_END; `flags` when the command line is but the bootstrap isn't (another version's
 * parser, or another program started the same way); $null for any other process. Whether it is right under the
 * session's claude.exe, and alone there but its console host, the rules read off the table (toolParsers). Only the
 * answer leaves the script.
 */
export const GET_PARSER = [
  'function Get-Parser($p) {',
  '  $n = "$($p.Name)".ToLowerInvariant()',
  '  if ($n -ne "pwsh.exe" -and $n -ne "powershell.exe") { return $null }',
  String.raw`  if ("$($p.CommandLine)" -cnotmatch '^(?:"(?:[^"]*\\)?(?i:pwsh|powershell)\.(?i:exe)"|(?:[^\s"]*\\)?(?i:pwsh|powershell)\.(?i:exe)) -NoProfile -NonInteractive -NoLogo -EncodedCommand (?<b64>[A-Za-z0-9+/]+={0,2})\z') { return $null }`,
  '  $text = $null',
  '  try { $text = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($Matches["b64"])) } catch { return "flags" }',
  `  if ($text.StartsWith(${literal(PARSER_START)}, [StringComparison]::Ordinal) -and $text.EndsWith(${literal(PARSER_END)}, [StringComparison]::Ordinal)) { return "exact" }`,
  '  return "flags"',
  '}',
]

/**
 * A shell under this session that is gone a moment later is no job: another plugin's probe, a hook's helper. Each
 * `shell` (Get-Class) under `$session`, but the probe's own line up to it and an `exact` parser right under it
 * (Get-Parser), is read again, once, 300 ms later, as READ_BLANK_AGAIN reads a blank claude.exe: gone (or its pid
 * another process's), it is dropped from the table; there, it is read as it is then, and counts. No such shell, no
 * wait. Needs `$table`, `$session`, Get-Parent, Get-Class and Get-Parser.
 */
export const READ_SHELL_AGAIN = [
  '$againShells = New-Object System.Collections.ArrayList',
  'if ($null -ne $session) {',
  '  $againOwn = @{}',
  '  $againAt = $table[[int]$PID]',
  '  for ($againN = 0; $againN -lt 32 -and $null -ne $againAt -and [int]$againAt.ProcessId -ne [int]$session.ProcessId; $againN++) { $againOwn[[int]$againAt.ProcessId] = $true; $againAt = Get-Parent $againAt }',
  '  foreach ($p in @($table.Values)) {',
  '    if ($againOwn.ContainsKey([int]$p.ProcessId) -or (Get-Class $p) -ne "shell") { continue }',
  '    if ([int]$p.ParentProcessId -eq [int]$session.ProcessId -and (Get-Parser $p) -eq "exact") { continue }',
  '    $againAt = Get-Parent $p',
  '    for ($againN = 0; $againN -lt 32 -and $null -ne $againAt -and [int]$againAt.ProcessId -ne [int]$session.ProcessId; $againN++) { $againAt = Get-Parent $againAt }',
  '    if ($null -ne $againAt) { [void]$againShells.Add($p) }',
  '  }',
  '}',
  'if ($againShells.Count -gt 0) {',
  '  Start-Sleep -Milliseconds 300',
  '  foreach ($s in $againShells) {',
  '    $again = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $([int]$s.ProcessId)" -Property ProcessId, ParentProcessId, Name, CreationDate, CommandLine, ExecutablePath',
  '    if ($null -eq $again -or $again.CreationDate -ne $s.CreationDate) { $table.Remove([int]$s.ProcessId) } else { $table[[int]$s.ProcessId] = $again }',
  '  }',
  '}',
]

/**
 * The input check's C#, one class compiled by one Add-Type (one csc run), for the probe's idle read and a launch's
 * check alike (INPUT_CS_LINES):
 * - IdleMs: the machine's input idle, by GetLastInputInfo; a last input stamped later than the tick count reads as 0
 *   (idleMsOf), never as a wrap to about 49.7 days; -1 when it can't be read.
 * - KeyEvents(ms): the keyboard listened to for `ms`, by a Raw Input listener: a message-only window registered for the
 *   keyboard alone (usage page 1, usage 6) with RIDEV_INPUTSINK, so it hears keys whichever window has the focus. It
 *   reads each event's header alone (GetRawInputData with RID_HEADER: its kind), never the key or a character, and
 *   counts every keyboard event, a key a program injects too (a software KVM, a remote-control tool or an on-screen
 *   keyboard sends keys with no device). The mouse isn't registered, so nothing the mouse does is heard. No hook:
 *   nothing it does can block or delay a key. Its registration is removed and its window destroyed on every path;
 *   -1 when it couldn't listen, or couldn't remove its registration after.
 */
export const INPUT_CS = [
  'using System; using System.Diagnostics; using System.Runtime.InteropServices;',
  'public static class ClaudeSelfToolsInput {',
  '[StructLayout(LayoutKind.Sequential)] struct Last { public uint cbSize; public uint dwTime; }',
  '[DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Last last);',
  'public static long IdleMs() { Last last = new Last(); last.cbSize = (uint)Marshal.SizeOf(typeof(Last)); if (!GetLastInputInfo(ref last)) return -1; uint now = unchecked((uint)Environment.TickCount); if (last.dwTime > now) return 0; return now - last.dwTime; }',
  '[StructLayout(LayoutKind.Sequential)] struct Device { public ushort UsagePage; public ushort Usage; public uint Flags; public IntPtr Target; }',
  '[StructLayout(LayoutKind.Sequential)] struct Header { public uint Type; public uint Size; public IntPtr Source; public IntPtr Param; }',
  '[StructLayout(LayoutKind.Sequential)] struct Spot { public int X; public int Y; }',
  '[StructLayout(LayoutKind.Sequential)] struct Note { public IntPtr Window; public uint Message; public IntPtr WParam; public IntPtr LParam; public uint Time; public Spot At; }',
  '[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(uint exStyle, string className, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);',
  '[DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr window);',
  '[DllImport("user32.dll")] static extern bool RegisterRawInputDevices(Device[] devices, uint count, uint size);',
  '[DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr input, uint command, ref Header data, ref uint size, uint headerSize);',
  '[DllImport("user32.dll")] static extern bool PeekMessageW(out Note note, IntPtr window, uint min, uint max, uint remove);',
  '[DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref Note note);',
  '[DllImport("user32.dll")] static extern uint MsgWaitForMultipleObjects(uint count, IntPtr[] handles, bool all, uint ms, uint mask);',
  'public static int KeyEvents(int ms) {',
  '  IntPtr window = CreateWindowExW(0, "STATIC", null, 0, 0, 0, 0, 0, new IntPtr(-3), IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);',
  '  if (window == IntPtr.Zero) return -1;',
  '  Device[] keyboard = new Device[1];',
  '  keyboard[0].UsagePage = 1; keyboard[0].Usage = 6; keyboard[0].Flags = 0x100; keyboard[0].Target = window;',
  '  uint deviceSize = (uint)Marshal.SizeOf(typeof(Device));',
  '  bool listening = false; bool removed = true; int keys = -1;',
  '  try {',
  '    listening = RegisterRawInputDevices(keyboard, 1, deviceSize);',
  '    if (listening) keys = Listen(ms);',
  '  } finally {',
  '    if (listening) { keyboard[0].Flags = 0x1; keyboard[0].Target = IntPtr.Zero; removed = RegisterRawInputDevices(keyboard, 1, deviceSize); }',
  '    DestroyWindow(window);',
  '  }',
  '  return removed ? keys : -1;',
  '}',
  'static int Listen(int ms) {',
  '  uint headerSize = (uint)Marshal.SizeOf(typeof(Header));',
  '  int keys = 0;',
  '  Stopwatch clock = Stopwatch.StartNew();',
  '  while (clock.ElapsedMilliseconds < ms) {',
  '    Note note;',
  '    while (clock.ElapsedMilliseconds < ms && PeekMessageW(out note, IntPtr.Zero, 0, 0, 1)) {',
  '      bool read = true;',
  '      if (note.Message == 0x00FF) {',
  '        Header header = new Header(); uint size = headerSize;',
  '        read = GetRawInputData(note.LParam, 0x10000005, ref header, ref size, headerSize) == headerSize;',
  '        if (read && header.Type == 1) keys++;',
  '      }',
  '      DispatchMessageW(ref note);',
  '      if (!read) return -1;',
  '    }',
  '    long left = ms - clock.ElapsedMilliseconds;',
  '    if (left > 0) MsgWaitForMultipleObjects(0, null, false, (uint)left, 0x04FF);',
  '  }',
  '  return keys;',
  '}',
  '}',
].join(' ')

/**
 * The input check's one compile (INPUT_CS): `$inputCs`, true once the class is loaded. Every line that calls it runs
 * after this one; one that finds it false reads as a failed read.
 */
const INPUT_CS_LINES = [
  '$inputCs = $false',
  `try { Add-Type -ErrorAction Stop -TypeDefinition '${psQuote(INPUT_CS)}'; $inputCs = $true } catch { $inputCs = $false }`,
]

/**
 * The machine's input idle (INPUT_CS's IdleMs): `$inputIdleSec`, whole seconds, or $null when it can't be read, which
 * no launch takes as idle.
 */
const READ_INPUT_IDLE = [
  ...INPUT_CS_LINES,
  '$inputIdleSec = $null',
  'try {',
  '  if ($inputCs) {',
  '    $idleMs = [ClaudeSelfToolsInput]::IdleMs()',
  '    if ($idleMs -ge 0) { $inputIdleSec = [long][math]::Floor($idleMs / 1000) }',
  '  }',
  '} catch { $inputIdleSec = $null }',
]

/**
 * The idle GetLastInputInfo gives, as INPUT_CS's IdleMs computes it: the tick count less the last input's stamp,
 * both 32-bit milliseconds; a stamp later than the tick reads as 0, never as a wrap to about 49.7 days.
 */
export const idleMsOf = (tick: number, lastInput: number): number => (lastInput > tick ? 0 : tick - lastInput)

/** The keyboard listened to for KEY_SAMPLE_MS (INPUT_CS's KeyEvents, compiled by READ_INPUT_IDLE's one Add-Type): `$keyEvents`, the key events counted, or $null when it couldn't listen. */
const KEY_SAMPLE_LINES = [
  '$keyEvents = $null',
  'try {',
  `  if ($inputCs) { $heard = [ClaudeSelfToolsInput]::KeyEvents(${KEY_SAMPLE_MS}); if ($heard -ge 0) { $keyEvents = $heard } }`,
  '} catch { $keyEvents = $null }',
]

/** A heavy-slot ticket or holder older than this is stale, as heavy-slot.sh's HEAVY_SLOT_STALE_SECS says. */
const HEAVY_STALE_SECS = 3600

/**
 * heavy-slot.sh's slot folders, every one it can use, in the order it takes them: `.gate-lock`, then
 * `.gate-lock-2` up to `.gate-lock-<cap>`. Each is read whatever the cap, as a job that took a slot above a
 * cap lowered since runs to its end.
 */
export const HEAVY_SLOTS = ['.gate-lock', '.gate-lock-2', '.gate-lock-3', '.gate-lock-4'] as const

/** heavy-slot.sh's cap when its `.gate-cap` file is missing or holds no digit, and the most it reads there (more counts as this). */
export const HEAVY_CAP_DEFAULT = 2
export const HEAVY_CAP_MAX = HEAVY_SLOTS.length

/** The slot folders as a PowerShell list, for a `foreach`. */
const HEAVY_SLOT_LIST = HEAVY_SLOTS.map(s => `"${s}"`).join(', ')

/** The largest number bash's `[ ... -gt ... ]` reads (int64's): past it, every one of heavy-slot's tests of the cap fails. */
const BASH_INT_MAX = '9223372036854775807'

/**
 * `$heavyCap` from `$heavyCapText`, the `.gate-cap` file's text ($null with no file), line for line as
 * heavy-slot.sh's `slots()` reads it: `tr -dc '0-9'` keeps the digits, and none is HEAVY_CAP_DEFAULT
 * (`${cap:-2}`). bash's `[ "$cap" -gt 4 ]` then reads them as a base-10 integer, leading zeros and all, so
 * all zeros is 0. A value past int64's largest fails that test and every test after it, so heavy-slot uses no
 * slot at all: 0. More than HEAVY_CAP_MAX is HEAVY_CAP_MAX. Exported for the test that replays heavy-slot's
 * own lines against it.
 */
export const HEAVY_CAP_PARSE = [
  `$heavyCap = ${HEAVY_CAP_DEFAULT}`,
  '$heavyCapDigits = "$heavyCapText" -replace "[^0-9]", ""',
  'if ($heavyCapDigits.Length -gt 0) {',
  '  $heavyCapValue = $heavyCapDigits.TrimStart([char]48)',
  '  if ($heavyCapValue.Length -eq 0) { $heavyCap = 0 }',
  `  elseif ($heavyCapValue.Length -gt ${BASH_INT_MAX.length} -or ($heavyCapValue.Length -eq ${BASH_INT_MAX.length} -and [string]::CompareOrdinal($heavyCapValue, "${BASH_INT_MAX}") -gt 0)) { $heavyCap = 0 }`,
  `  else { $heavyCap = [int][math]::Min([long]${HEAVY_CAP_MAX}, [long]$heavyCapValue) }`,
  '}',
]

/**
 * heavy-slot's state, from its folders under `$heavyRoot`, by PowerShell alone (never bash, never MSYS):
 * - `$heavyWaiters`: the live tickets in .gate-queue. A ticket names its waiter by an MSYS pid, which
 *   Windows can't look up: it counts while a heavy-slot shell runs at all (the process table) and it is under
 *   an hour old, so a ticket a dead waiter left holds a launch only while another job runs, which clears it.
 * - `$heavyCap`: how many slots heavy-slot uses, from `.gate-cap` as heavy-slot reads it (HEAVY_CAP_PARSE).
 *   It is read in a try of its own: a cap that can't be read is null, with why in `$heavyCapError`, and no
 *   error of the folders, so S3 (a heavy job under this session) never stands on it. A floor never takes a
 *   null cap as free: floorOk waits on it, and floorLines refuses, naming `.gate-cap`.
 * - `$heavyBusy`: the slots held, of all HEAVY_SLOTS (0 to 4), so a job above a lowered cap still counts. A
 *   slot is held as heavy-slot's `stale()` reads it, by the Windows pid where the slot names one: its job runs
 *   (with no pid named, it may), and it is at most HEAVY_STALE_SECS old, by the time its owner file names (an
 *   owner file with no time is stale), else by the folder's own. So a hung job above a lowered cap, which
 *   heavy-slot never reclaims, stops holding launches after an hour, as it would stop holding a slot.
 * Needs `$table`; throws when the folders can't be read, and when `$heavyRoot` is no folder (a typo, a drive
 * not mounted yet): nothing found there is not nothing waiting.
 */
const READ_HEAVY = [
  'if (-not (Test-Path -LiteralPath $heavyRoot -PathType Container)) { throw ("no folder at " + $heavyRoot) }',
  '$heavyWaiters = 0',
  '$heavyBusy = 0',
  '$heavyCapFile = Join-Path $heavyRoot ".gate-cap"',
  '$heavyCapText = $null',
  '$heavyCapError = $null',
  'try { if (Test-Path -LiteralPath $heavyCapFile -PathType Leaf) { $heavyCapText = "$(Get-Content -LiteralPath $heavyCapFile -Raw)" } } catch { $heavyCapError = $_.Exception.Message }',
  ...HEAVY_CAP_PARSE,
  'if ($null -ne $heavyCapError) { $heavyCap = $null }',
  String.raw`$heavyShells = @($table.Values | Where-Object { "$($_.CommandLine)" -match "heavy-slot\.sh" }).Count`,
  '$heavyNow = [DateTime]::UtcNow',
  '$heavyQueue = Join-Path $heavyRoot ".gate-queue"',
  `if ($heavyShells -gt 0 -and (Test-Path -LiteralPath $heavyQueue -PathType Container)) { foreach ($t in @(Get-ChildItem -LiteralPath $heavyQueue -File -Force)) { if ($t.Name -match "^\\d+-\\d+\\z" -and ($heavyNow - $t.LastWriteTimeUtc).TotalSeconds -lt ${HEAVY_STALE_SECS}) { $heavyWaiters++ } } }`,
  `foreach ($s in ${HEAVY_SLOT_LIST}) {`,
  '  $d = Join-Path $heavyRoot $s',
  '  if (-not (Test-Path -LiteralPath $d -PathType Container)) { continue }',
  '  $wf = Join-Path $d "winpid"',
  '  $w = $null',
  String.raw`  if (Test-Path -LiteralPath $wf -PathType Leaf) { $w = "$(Get-Content -LiteralPath $wf -Raw)".Trim(); if ($w -notmatch "^\d{1,10}\z") { $w = $null } }`,
  // Its age as heavy-slot's stale() reads it: `<pid> <time> <folder>` in its owner file, else the folder's time.
  '  $of = Join-Path $d "owner"',
  '  $since = [IO.Directory]::GetLastWriteTimeUtc($d)',
  // bash's `$((now - ts))`: no time (or not a number) is 0, so stale; one past the last date .NET has is ahead of now.
  String.raw`  if (Test-Path -LiteralPath $of -PathType Leaf) { $o = @("$(Get-Content -LiteralPath $of -Raw)".Trim() -split "\s+"); $since = [DateTime]::MinValue; if ($o.Count -ge 2 -and $o[1] -match "^\d{1,18}\z") { $ts = [long]$o[1]; if ($ts -gt 253402300799) { $since = [DateTime]::MaxValue } else { $since = [DateTimeOffset]::FromUnixTimeSeconds($ts).UtcDateTime } } }`,
  `  if (($heavyNow - $since).TotalSeconds -le ${HEAVY_STALE_SECS} -and ($null -eq $w -or $null -ne $table[[int]$w])) { $heavyBusy++ }`,
  '}',
]

/**
 * The sessions running: every claude.exe but one running a Claude Code command (Get-Cli), and but one
 * another claude.exe started (a helper of its own, or what a command started). `$room`. Needs `$table`,
 * Get-Parent and Get-Cli.
 */
const COUNT_SESSIONS = [
  '$room = 0',
  TEST_EXITED,
  // A claude.exe that has exited and is on its way out of the table is no session: it would refuse at the cap for nothing.
  'foreach ($p in @($table.Values)) { if ($p.Name -ne "claude.exe" -or (Get-Cli $p) -or (Test-Exited $p)) { continue }; $above = Get-Parent $p; if ($null -ne $above -and $above.Name -eq "claude.exe") { continue }; $room++ }',
]

/** The fields of a beacon a reader takes, each checked; `$null` for one not of its shape. */
const GET_BEACON = [
  'function Get-Beacon($b) {',
  '  if ($b -isnot [Management.Automation.PSCustomObject] -or $b.v -isnot [ValueType] -or $b.v -ne 1) { return $null }',
  '  if (($b.state -cne "idle" -and $b.state -cne "running") -or $b.since -isnot [ValueType] -or $b.configDir -isnot [string] -or $b.configDir.Length -gt 240) { return $null }',
  '  $o = [ordered]@{ state = $b.state; since = [long]$b.since; configDir = $b.configDir }',
  String.raw`  if ($b.window -is [string] -and $b.window -cmatch "^[A-Za-z0-9_-]{1,40}\z") { $o["window"] = $b.window }`,
  String.raw`  if ($b.tab -is [string] -and $b.tab -cmatch "^[A-Za-z0-9 ._-]{1,40}\z") { $o["tab"] = $b.tab }`,
  String.raw`  if ($b.sha256 -is [string] -and $b.sha256 -cmatch "^[0-9a-f]{64}\z") { $o["sha256"] = $b.sha256 }`,
  '  return $o',
  '}',
]

/**
 * Every slot runner on the machine: each powershell.exe, or pwsh.exe at its standard path (Test-SlotShell), whose
 * command line runs `-File <absolute>\claude-slot.ps1` (its path stays here, read to be hashed, one .NET SHA-256 per
 * distinct path), with its id, the claude.exe it runs now, and its beacon, read only for a runner found running, by
 * its own pid and creation time, so a closed tab's beacon is never read. `$slotsOut`. Needs `$table`, `$state`,
 * Get-Created, Get-Parent, Get-Sha256, Get-Beacon and SLOT_SHELL.
 */
const READ_SLOTS = [
  '$slotsOut = New-Object System.Collections.ArrayList',
  '$hashes = @{}',
  '$childOf = @{}',
  'foreach ($p in @($table.Values)) { if ($p.Name -eq "claude.exe") { $above = Get-Parent $p; if ($null -ne $above) { $childOf[[int]$above.ProcessId] = [long]$p.ProcessId } } }',
  'foreach ($p in @($table.Values)) {',
  String.raw`  if (-not (Test-SlotShell $p) -or "$($p.CommandLine)" -notmatch "-File\s+(\x22?)(?<path>[A-Za-z]:\\[^\x22]*?\\claude-slot\.ps1)\1(\s|\z)") { continue }`,
  '  $slotPath = $Matches["path"]',
  '  if (-not $hashes.ContainsKey($slotPath)) { $slotHash = $null; try { $slotHash = Get-Sha256 $slotPath } catch { $slotHash = $null }; $hashes[$slotPath] = $slotHash }',
  '  $runnerCreated = Get-Created $p',
  '  $runnerId = "$($p.ProcessId)-$runnerCreated"',
  '  $runnerChild = $null',
  '  if ($childOf.ContainsKey([int]$p.ProcessId)) { $runnerChild = $childOf[[int]$p.ProcessId] }',
  '  $beacon = $null',
  '  if ($null -ne $state) { try { $beaconFile = Join-Path $state ("slots\\" + $runnerId + ".state.json"); if (Test-Path -LiteralPath $beaconFile -PathType Leaf) { $beacon = Get-Beacon ([IO.File]::ReadAllText($beaconFile, [Text.Encoding]::UTF8) | ConvertFrom-Json) } } catch { $beacon = $null } }',
  '  [void]$slotsOut.Add([ordered]@{ pid = [long]$p.ProcessId; created = $runnerCreated; id = $runnerId; sha256 = $hashes[$slotPath]; child = $runnerChild; beacon = $beacon })',
  '}',
]

/**
 * The claude.exe that hold a claim lock (relockScript: a launch stuck at a dialog keeps it, review gap 7):
 * for every lock on the machine, its `holder`, when that process runs with that start. `$holdersOut`, each
 * `{ id, pid, created }`. Needs `$table`, `$state`, `$errors` and Get-Created.
 */
const READ_HOLDERS = [
  '$holdersOut = New-Object System.Collections.ArrayList',
  'if ($null -ne $state) { try {',
  '  $claims = Join-Path $state "claims"',
  '  if (Test-Path -LiteralPath $claims -PathType Container) { foreach ($f in @(Get-ChildItem -LiteralPath $claims -Filter "*.lock" -File -Force)) {',
  String.raw`    if ($f.BaseName -cnotmatch "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z") { continue }`,
  '    $l = $null',
  '    try { $l = [IO.File]::ReadAllText($f.FullName, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { $l = $null }',
  String.raw`    if ($null -eq $l -or $null -eq $l.holder -or $l.holder.pid -isnot [ValueType] -or "$($l.holder.created)" -notmatch "^\d{1,20}\z") { continue }`,
  '    $held = $table[[int]$l.holder.pid]',
  `    if ($null -ne $held -and $held.Name -eq "claude.exe" -and [math]::Abs([long](Get-Created $held) - [long]"$($l.holder.created)") -le ${PROC_START_TOLERANCE}) { [void]$holdersOut.Add([ordered]@{ id = $f.BaseName; pid = [long]$held.ProcessId; created = (Get-Created $held) }) }`,
  '  } }',
  '} catch { [void]$errors.Add("locks:") } }',
]

// ---------------------------------------------------------------------------------------------
// The probe.

/** What the probe is asked: the conversations to look for, where, and optionally the one to claim. */
export type ProbeInput = {
  /** The conversations asked about (this session's own and the target): each a UUID. */
  readonly ids: readonly string[]
  /** Take the claim lock on this one (one of `ids`), in the same run. */
  readonly take?: string
  /** The config folders known on this machine, this session's own first; none for a probe of the process tree alone. */
  readonly configDirs: readonly string[]
  /** stateFolder(%LOCALAPPDATA%): where the claim locks are; absent, they are neither read nor taken. */
  readonly stateDir?: string
  /** The folder holding heavy-slot.sh's .gate-lock folders; null: this machine has none. Required with `slots`, whose answer says which it was (`heavyChecked`). */
  readonly heavySlotRoot?: string | null
  /** Read the left record of each asked-about conversation (needs `stateDir`), its MAC checked inside the script. */
  readonly left?: boolean
  /**
   * The steward's reading of the machine: every slot runner and its beacon, each claude.exe's private
   * bytes, heavy-slot's waiters and busy slots, the sessions running, the input idle, and every claim
   * lock's holder. Never a command line, a cwd or a name. Without it, the answer is as it always was.
   */
  readonly slots?: boolean
}

/**
 * The left record's fields, each a string checked against its pattern, and the text its MAC is over:
 * a fixed first line, then the fields in a fixed order, one a line. Neither a field nor the key can
 * hold a line break, so no two records share a text. Used by the writer (leftScript) and the reader
 * (the probe) alike.
 */
const LEFT_FIELDS = [
  'function Get-LeftText($f) { return "ac3k-left/1`n" + (@($f.id, $f.how, $f.pid, $f.created, $f.at, $f.dir, $f.project, $f.size, $f.mtime, $f.by, $f.go) -join "`n") }',
  'function Get-LeftMac($key, $text) { $h = [Security.Cryptography.HMACSHA256]::new($key); try { return [BitConverter]::ToString($h.ComputeHash([Text.Encoding]::UTF8.GetBytes($text))).Replace("-", "").ToLowerInvariant() } finally { $h.Dispose() } }',
]

/**
 * Reads a left record's fields from its parsed JSON: each a string of its pattern, or $null for the
 * whole record. Never a value that isn't checked leaves this function.
 */
const GET_LEFT_FIELDS = [
  'function Get-LeftFields($r) {',
  '  if ($r -isnot [Management.Automation.PSCustomObject] -or $r.v -isnot [ValueType] -or $r.v -ne 1) { return $null }',
  '  $t = $r.transcript',
  '  if ($t -isnot [Management.Automation.PSCustomObject]) { return $null }',
  '  $go = ""',
  '  if ($null -ne $r.go) { $go = $r.go }',
  '  $f = [ordered]@{ id = $r.id; how = $r.how; pid = $r.pid; created = $r.created; at = $r.at; dir = $t.dir; project = $t.project; size = $t.size; mtime = $t.mtime; by = $r.by; go = $go }',
  String.raw`  $rules = [ordered]@{ id = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z"; how = "^(in-place|exit)\z"; pid = "^\d{1,10}\z"; created = "^\d{1,20}\z"; at = "^\d{1,15}\z"; dir = "^[A-Za-z]:\\[^\x00-\x1f\x22\x27]{0,237}\z"; project = "^[A-Za-z0-9-]{1,200}\z"; size = "^\d{1,15}\z"; mtime = "^\d{1,15}\z"; by = "^(coordinator|self-switch)\z"; go = "^(wu_[a-z0-9]{1,40})?\z" }`,
  '  foreach ($k in $rules.Keys) { if ($f[$k] -isnot [string] -or $f[$k] -cnotmatch $rules[$k]) { return $null } }',
  '  return $f',
  '}',
]

/**
 * Which of `$ids` a registry file's parsed JSON `$e` names outside its sessionId, cwd and name (free
 * text: a session can work under a folder named for another conversation): `former`, each that is a
 * formerNames entry's sessionId exactly (the conversations Claude Code records this process held
 * earlier); and `mentions`, each found anywhere else, matched in each key's JSON without regard to
 * case. A formerNames that isn't a list, an entry that isn't an object, an entry's other keys and
 * their names, and a sessionId of another case or text are all searched as text, so they land in
 * `mentions`. The probe reads it, and so does the in-place last look of a return trip (RECHECK_SELF).
 */
const GET_MENTIONS = [
  'function Get-Mentions($e, $ids) {',
  '  $mentioned = New-Object System.Collections.ArrayList',
  '  $former = New-Object System.Collections.ArrayList',
  '  foreach ($prop in $e.PSObject.Properties) {',
  '    if ($prop.Name -ceq "sessionId" -or $prop.Name -ceq "cwd" -or $prop.Name -ceq "name") { continue }',
  '    $texts = New-Object System.Collections.ArrayList',
  '    $held = New-Object System.Collections.ArrayList',
  '    if ($prop.Name -ceq "formerNames" -and $prop.Value -is [Array]) {',
  '      foreach ($el in $prop.Value) {',
  '        if ($el -is [Management.Automation.PSCustomObject]) {',
  '          foreach ($q in $el.PSObject.Properties) {',
  '            if ($q.Name -ceq "sessionId" -and $q.Value -is [string]) { [void]$held.Add($q.Value) }',
  '            else { [void]$texts.Add($q.Name); [void]$texts.Add("$(ConvertTo-Json -InputObject $q.Value -Compress -Depth 8)") }',
  '          }',
  '        } else { [void]$texts.Add("$(ConvertTo-Json -InputObject $el -Compress -Depth 8)") }',
  '      }',
  '    } else { [void]$texts.Add("$(ConvertTo-Json -InputObject $prop.Value -Compress -Depth 8)") }',
  '    foreach ($a in $ids) {',
  '      if (-not $former.Contains($a) -and $held -ccontains $a) { [void]$former.Add($a) }',
  '      foreach ($t in @($texts) + @($held | Where-Object { $_ -cne $a })) { if (-not $mentioned.Contains($a) -and "$t".IndexOf($a, [StringComparison]::OrdinalIgnoreCase) -ge 0) { [void]$mentioned.Add($a) } }',
  '    }',
  '  }',
  '  return @{ mentions = $mentioned; former = $former }',
  '}',
]

function checkFolder(what: string, path: unknown): string {
  const fault = folderFault(path)
  if (fault !== undefined || !isSafeFolder(path)) throw new Error(`${what} ${JSON.stringify(path)} ${fault ?? 'is not a folder a script takes'}, so it is not an absolute folder a script takes (no quote, control character, < > | ? * or /, no '.' or '..' part)`)
  return path
}

function checkId(id: unknown): string {
  if (typeof id !== 'string' || !SESSION_ID.test(id)) throw new Error(`not a session id: ${JSON.stringify(id)}`)
  return id
}

/**
 * The lines that read the left record of each of `ids` (checked ids) under `state`: `$leftOut`, a list
 * of `{ asked, ok, ... macOk }`, the MAC compared inside the script with left.key, which never leaves
 * it. Needs `$configDirs` and `$errors`; adds `left:` to `$errors` when the records can't be read.
 */
function leftReadLines(state: string, ids: readonly string[]): string[] {
  return [
    `$leftKeyPath = ${literal(leftKeyPath(state))}`,
    // A list of pairs, each added whole: @(@(a, b)) would unroll one pair into its two strings.
    '$leftPaths = New-Object System.Collections.ArrayList',
    ...ids.map(id => `[void]$leftPaths.Add(@(${literal(id)}, ${literal(leftPath(state, id))}))`),
    ...LEFT_FIELDS,
    ...GET_LEFT_FIELDS,
    '$leftOut = New-Object System.Collections.ArrayList',
    'try {',
    '  $leftKey = $null',
    '  if (Test-Path -LiteralPath $leftKeyPath -PathType Leaf) { $leftKey = [IO.File]::ReadAllBytes($leftKeyPath); if ($leftKey.Length -ne 32) { $leftKey = $null } }',
    '  foreach ($pair in $leftPaths) {',
    '    $asked = $pair[0]',
    '    $lp = $pair[1]',
    '    if (-not (Test-Path -LiteralPath $lp -PathType Leaf)) { continue }',
    '    $o = [ordered]@{ asked = $asked; ok = $false }',
    '    $r = $null',
    '    try { if ((Get-Item -LiteralPath $lp -Force).Length -le 8192) { $r = [IO.File]::ReadAllText($lp, [Text.Encoding]::UTF8) | ConvertFrom-Json } } catch { $r = $null }',
    '    $f = Get-LeftFields $r',
    String.raw`    if ($null -ne $f -and $r.mac -is [string] -and $r.mac -cmatch "^[0-9a-f]{64}\z") {`,
    // The MAC is compared here, with the key read here: only whether it matched leaves the script.
    '      $macOk = $false',
    '      if ($null -ne $leftKey) { $macOk = (Get-LeftMac $leftKey (Get-LeftText $f)) -ceq $r.mac }',
    // The record's config folder, as an index into this probe's own; -1 when it reads none of them.
    '      $dirIndex = -1',
    '      for ($k = 0; $k -lt $configDirs.Count; $k++) { if ($configDirs[$k].TrimEnd([char]92).ToLowerInvariant() -eq $f.dir.TrimEnd([char]92).ToLowerInvariant()) { $dirIndex = $k } }',
    '      $o = [ordered]@{ asked = $asked; ok = $true; id = $f.id; how = $f.how; pid = [long]$f.pid; created = $f.created; at = [long]$f.at; transcript = [ordered]@{ dir = $dirIndex; project = $f.project; size = [long]$f.size; mtime = [long]$f.mtime }; by = $f.by; macOk = $macOk }',
    '      if ($f.go -ne "") { $o["go"] = $f.go }',
    '    }',
    '    [void]$leftOut.Add($o)',
    '  }',
    '} catch { [void]$errors.Add("left:") }',
    '$leftKey = $null',
  ]
}

/**
 * The left records of `ids` alone, as the probe reads them: `{ left: [...], errors: [...] }` on one
 * line, each record's MAC checked inside the script (only whether it matched leaves it). For a reader
 * that needs no process table. Throws on any input that isn't what it must be.
 */
export function leftReadScript(input: { readonly stateDir: string; readonly ids: readonly string[]; readonly configDirs: readonly string[] }): string {
  const state = checkFolder('the state folder', input.stateDir)
  const ids = input.ids.map(checkId)
  if (ids.length < 1 || ids.length > 8) throw new Error('the left records are read for 1 to 8 conversations')
  if (input.configDirs.length > 8) throw new Error('the left records are read with at most 8 config folders')
  const configDirs = input.configDirs.map(dir => checkFolder('a config folder', dir))
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    `$configDirs = @(${configDirs.map(literal).join(', ')})`,
    '$errors = New-Object System.Collections.ArrayList',
    ...leftReadLines(state, ids),
    '[ordered]@{ left = $leftOut; errors = $errors } | ConvertTo-Json -Compress -Depth 5',
  ].join('\r\n')
}

/** leftReadScript's answer, every record checked as the probe's are; `{ error }` naming the first that isn't. */
export function parseLeftRead(stdout: string): { readonly left: readonly LeftEntry[]; readonly unreadable: boolean } | { readonly error: string } {
  const line = stdout
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.startsWith('{'))
    .at(-1)
  if (line === undefined) return { error: 'the left records script printed no answer' }
  try {
    const top = fields(JSON.parse(line), 'the answer', ['left', 'errors'])
    const errors = list(top.errors, 'the errors')
    if (errors.some(e => e !== 'left:')) bad('an error is not one of the fixed list')
    return { left: list(top.left, 'the left records').map(leftEntry), unreadable: errors.length > 0 }
  } catch (err) {
    if (err instanceof Bad) return { error: `the left records' answer is not what it must be: ${err.message}` }
    if (err instanceof SyntaxError) return { error: "the left records' answer is not JSON" }
    throw err
  }
}

/** The probe script. Throws on any input that isn't what it must be, so nothing else is spliced in. */
export function probeScript(input: ProbeInput): string {
  if (input.slots === true && input.heavySlotRoot === undefined) throw new Error('the slots mode names its heavy-slot folder (null: this machine has none): heavySlotRoot')
  const ids = input.ids.map(checkId)
  if (ids.length < 1 || ids.length > 8) throw new Error('the probe asks about 1 to 8 conversations')
  const take = input.take === undefined ? undefined : checkId(input.take)
  if (take !== undefined && !ids.includes(take)) throw new Error('the probe claims only a conversation it asks about')
  if (input.configDirs.length > 8) throw new Error('the probe reads at most 8 config folders')
  const configDirs = input.configDirs.map(dir => checkFolder('a config folder', dir))
  const state = input.stateDir === undefined ? undefined : checkFolder('the state folder', input.stateDir)
  if (take !== undefined && state === undefined) throw new Error('the probe claims only with the state folder')
  const heavy = input.heavySlotRoot === undefined || input.heavySlotRoot === null ? undefined : checkFolder('the heavy-slot folder', input.heavySlotRoot)
  if (input.left === true && state === undefined) throw new Error('the probe reads left records only with the state folder')
  // Each asked-about conversation's left record, its path built here from the checked id.
  const leftRead = input.left === true && state !== undefined ? leftReadLines(state, ids) : []
  const slots = input.slots === true
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    `$ids = @(${ids.map(literal).join(', ')})`,
    `$configDirs = @(${configDirs.map(literal).join(', ')})`,
    `$state = ${state === undefined ? '$null' : literal(state)}`,
    `$heavyRoot = ${heavy === undefined ? '$null' : literal(heavy)}`,
    `$take = ${take === undefined ? '$null' : literal(take)}`,
    '$errors = New-Object System.Collections.ArrayList',
    // Every process once, by id: everything below reads only this table.
    '$table = @{}',
    `foreach ($p in (Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate, CommandLine, ExecutablePath${slots ? ', PrivatePageCount' : ''})) { $table[[int]$p.ProcessId] = $p }`,
    ...READ_BLANK_AGAIN,
    ...GET_PARENT,
    ...GET_CREATED,
    ...GET_CLASS,
    ...GET_PARSER,
    ...GET_CLI,
    ...GET_ASIDE,
    ...GET_BEACON,
    ...(slots ? GET_SHA256 : []),
    // This session's claude.exe: the nearest above the probe, then the top of an unbroken run of
    // claude.exe parents, so a helper process of the session's own is never taken for the session.
    '$session = $null',
    '$up = $null',
    '$at = $table[[int]$PID]',
    'for ($i = 0; $i -lt 8 -and $null -ne $at; $i++) {',
    '  $at = Get-Parent $at',
    "  if ($null -ne $at -and $at.Name -eq 'claude.exe') { $session = $at; break }",
    '}',
    'if ($null -ne $session) {',
    '  for ($i = 0; $i -lt 8; $i++) {',
    '    $up = Get-Parent $session',
    "    if ($null -eq $up -or $up.Name -ne 'claude.exe') { break }",
    '    $session = $up',
    '  }',
    '}',
    ...READ_SHELL_AGAIN,
    ...PWSH_RULE,
    ...SLOT_SHELL,
    ...FIND_SLOT,
    // Each process: its id, parent, creation time, name, class, whether it is a Claude Code command
    // (Get-Cli), and which asked-about ids its command line names after --resume, -r or --session-id.
    // The command line itself stays here.
    String.raw`$named = "(^|[\s\x22])(--resume|--session-id|-r)(\s+|=)[\x22\x27]?(${ids.join('|')})"`,
    '$procs = New-Object System.Collections.ArrayList',
    'foreach ($p in $table.Values) {',
    '  $o = [ordered]@{ pid = [long]$p.ProcessId; ppid = [long]$p.ParentProcessId; created = (Get-Created $p); name = "$($p.Name)" }',
    '  $cls = Get-Class $p',
    '  if ($null -ne $cls) { $o["cls"] = $cls }',
    '  $parser = Get-Parser $p',
    '  if ($null -ne $parser) { $o["parser"] = $parser }',
    '  if (Get-Cli $p) { $o["cli"] = $true }',
    '  if (Get-Aside $p) { $o["aside"] = $true }',
    ...(slots ? ['  if ($p.Name -eq "claude.exe" -and $null -ne $p.PrivatePageCount) { $o["privateBytes"] = [long]$p.PrivatePageCount }'] : []),
    '  $found = @([regex]::Matches("$($p.CommandLine)", $named, "IgnoreCase") | ForEach-Object { $_.Groups[4].Value.ToLowerInvariant() } | Select-Object -Unique)',
    '  if ($found.Count -gt 0) { $o["ids"] = [object[]]$found }',
    '  [void]$procs.Add($o)',
    '}',
    // The registry: per file, whether it parses, its key names, and seven values as their JSON types; a
    // value that is a list or an object comes as { nested = "list" } or { nested = "object" }, never as null.
    // And which of the asked-about ids it names in any key but sessionId, cwd and name (free text: a
    // session can work under a folder named for another conversation): as a formerNames entry's
    // sessionId (`former`), or anywhere else (`mentions`), by Get-Mentions: the ids, never a value.
    ...GET_MENTIONS,
    '$registry = New-Object System.Collections.ArrayList',
    'for ($k = 0; $k -lt $configDirs.Count; $k++) {',
    '  $reg = Join-Path $configDirs[$k] "sessions"',
    '  if (-not (Test-Path -LiteralPath $reg -PathType Container)) { continue }',
    '  try {',
    '    foreach ($f in @(Get-ChildItem -LiteralPath $reg -Filter "*.json" -File -Force)) {',
    String.raw`      if ($f.BaseName -notmatch "^\d{1,10}\z") { continue }`,
    '      $o = [ordered]@{ dir = $k; file = [long]$f.BaseName; ok = $false }',
    '      $e = $null',
    // Read again twice, 250 ms apart, when it doesn't parse: Claude Code may be rewriting it.
    '      for ($try = 1; $try -le 3 -and $e -isnot [Management.Automation.PSCustomObject]; $try++) {',
    '        if ($try -gt 1) { Start-Sleep -Milliseconds 250 }',
    '        try { $e = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $e = $null }',
    '      }',
    '      if ($e -is [Management.Automation.PSCustomObject]) {',
    '        $o["ok"] = $true',
    '        $o["keys"] = [object[]]@($e.PSObject.Properties | ForEach-Object { $_.Name })',
    '        foreach ($key in "pid", "sessionId", "procStart", "status", "statusUpdatedAt", "kind", "version") {',
    '          $prop = $e.PSObject.Properties | Where-Object { $_.Name -ceq $key } | Select-Object -First 1',
    '          if ($null -ne $prop) { $v = $prop.Value; if ($null -ne $v -and -not ($v -is [string] -or $v -is [ValueType])) { if ($v -is [Array]) { $v = [ordered]@{ nested = "list" } } else { $v = [ordered]@{ nested = "object" } } }; $o[$key] = $v }',
    '        }',
    '        $said = Get-Mentions $e $ids',
    '        if ($said.mentions.Count -gt 0) { $o["mentions"] = [object[]]$said.mentions }',
    '        if ($said.former.Count -gt 0) { $o["former"] = [object[]]$said.former }',
    '      }',
    '      [void]$registry.Add($o)',
    '    }',
    '  } catch { [void]$errors.Add("registry:$k") }',
    '}',
    // The transcripts: which project folder holds each asked-about conversation, and when it was written.
    '$transcripts = New-Object System.Collections.ArrayList',
    'for ($k = 0; $k -lt $configDirs.Count; $k++) {',
    '  $projects = Join-Path $configDirs[$k] "projects"',
    '  if (-not (Test-Path -LiteralPath $projects -PathType Container)) { continue }',
    '  try {',
    '    foreach ($d in @(Get-ChildItem -LiteralPath $projects -Directory -Force)) {',
    '      foreach ($id in $ids) {',
    '        $t = Join-Path $d.FullName ($id + ".jsonl")',
    '        if (Test-Path -LiteralPath $t -PathType Leaf) {',
    '          $item = Get-Item -LiteralPath $t -Force',
    '          $mtime = ([DateTimeOffset]$item.LastWriteTimeUtc).ToUnixTimeMilliseconds()',
    '          [void]$transcripts.Add([ordered]@{ id = $id; dir = $k; project = $d.Name; mtime = $mtime; size = [long]$item.Length })',
    '        }',
    '      }',
    '    }',
    '  } catch { [void]$errors.Add("transcripts:$k") }',
    '}',
    // heavy-slot.sh's slots, all of HEAVY_SLOTS whatever the cap: each one held, and the Windows pid of its job when it wrote one.
    '$heavy = $null',
    'if ($null -ne $heavyRoot) {',
    '  $heavy = New-Object System.Collections.ArrayList',
    '  try {',
    `    foreach ($s in ${HEAVY_SLOT_LIST}) {`,
    '      $d = Join-Path $heavyRoot $s',
    '      if (-not (Test-Path -LiteralPath $d -PathType Container)) { continue }',
    '      $w = $null',
    '      $wf = Join-Path $d "winpid"',
    String.raw`      if (Test-Path -LiteralPath $wf -PathType Leaf) { $t = "$(Get-Content -LiteralPath $wf -Raw)".Trim(); if ($t -match "^\d{1,10}\z") { $w = [long]$t } }`,
    '      [void]$heavy.Add([ordered]@{ slot = $s; winpid = $w })',
    '    }',
    '  } catch { [void]$errors.Add("heavy:") }',
    '}',
    '$freeKb = $null',
    'try { $freeKb = [long](Get-CimInstance -ClassName Win32_OperatingSystem -Property FreePhysicalMemory).FreePhysicalMemory } catch { [void]$errors.Add("memory:") }',
    ...(slots
      ? [
          ...READ_SLOTS,
          '$heavyWaiters = $null',
          '$heavyBusy = $null',
          '$heavyCap = $null',
          'if ($null -ne $heavyRoot) { try {',
          ...READ_HEAVY.map(line => `  ${line}`),
          '} catch { $heavyWaiters = $null; $heavyBusy = $null; $heavyCap = $null; if (-not $errors.Contains("heavy:")) { [void]$errors.Add("heavy:") } } }',
          ...COUNT_SESSIONS,
          ...READ_INPUT_IDLE,
          ...READ_HOLDERS,
        ]
      : []),
    // The claim, last but one: taken in this run, after everything above was read, so the snapshot
    // it is judged on and the lock are one. A slot runner of a verified script is named by its id;
    // otherwise one launch, by a fresh UUID.
    '$claim = $null',
    'if ($null -ne $take) {',
    '  if ($null -eq $session) { $claim = [ordered]@{ id = $take; taken = $false; why = "no-session" } }',
    '  else {',
    '    if ($slotOk) { $by = "slot:" + $slot["id"]; $transport = "slot" } else { $by = "launch:" + [guid]::NewGuid().ToString(); $transport = "window" }',
    '    $claimPath = Join-Path $state ("claims\\" + $take + ".lock")',
    ...TAKE_CLAIM.map(line => `    ${line}`),
    '    if ($taken) { $claim = [ordered]@{ id = $take; taken = $true; by = $by } } else { $claim = [ordered]@{ id = $take; taken = $false; why = "held" } }',
    '  }',
    '}',
    // The claim locks on the asked-about conversations, as they stand after the take.
    '$locks = New-Object System.Collections.ArrayList',
    'if ($null -ne $state) { try {',
    '  foreach ($id in $ids) {',
    '    $lp = Join-Path $state ("claims\\" + $id + ".lock")',
    '    if (-not (Test-Path -LiteralPath $lp -PathType Leaf)) { continue }',
    '    $o = [ordered]@{ id = $id; mtime = ([DateTimeOffset](Get-Item -LiteralPath $lp -Force).LastWriteTimeUtc).ToUnixTimeMilliseconds(); ok = $false }',
    '    $l = $null',
    '    try { $l = Get-Content -LiteralPath $lp -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $l = $null }',
    '    if ($l -is [Management.Automation.PSCustomObject]) {',
    '      $o["ok"] = $true',
    '      foreach ($key in "by", "pid", "created", "at", "transport") { $v = $l.$key; if ($v -is [string] -or $v -is [ValueType]) { $o[$key] = $v } }',
    String.raw`      if ($null -ne $l.holder -and $l.holder.pid -is [ValueType] -and "$($l.holder.created)" -match "^\d{1,20}\z") { $o["holder"] = [ordered]@{ pid = [long]$l.holder.pid; created = "$($l.holder.created)" } }`,
    '    }',
    '    [void]$locks.Add($o)',
    '  }',
    '} catch { [void]$errors.Add("locks:") } }',
    '$sessionOut = $null',
    'if ($null -ne $session) { $sessionOut = [ordered]@{ pid = [long]$session.ProcessId; created = (Get-Created $session) } }',
    ...leftRead,
    '$result = [ordered]@{ v = 1; self = [long]$PID; session = $sessionOut; slot = $slot; procs = $procs; registry = $registry; transcripts = $transcripts; locks = $locks; claim = $claim; heavy = $heavy; freeKb = $freeKb; errors = $errors }',
    'if ($slotSeen) { $result["slotSeen"] = $true }',
    ...(leftRead.length > 0 ? ['$result["left"] = $leftOut'] : []),
    ...(slots ? ['$result["heavyChecked"] = ($null -ne $heavyRoot)', '$result["slots"] = $slotsOut', '$result["heavyWaiters"] = $heavyWaiters', '$result["heavyBusy"] = $heavyBusy', '$result["heavyCap"] = $heavyCap', '$result["room"] = $room', '$result["inputIdleSec"] = $inputIdleSec', '$result["holders"] = $holdersOut'] : []),
    '$result | ConvertTo-Json -Compress -Depth 6',
  ].join('\r\n')
}

// ---------------------------------------------------------------------------------------------
// The probe's answer, every field checked.

/** `created` is a FILETIME as a decimal string, exact: compare it with ticks() and ticksApart(), never as a number. */
/** `cli`: a claude.exe running a Claude Code command (`claude plugin ...`), holding no conversation (Get-Cli). */
export type ProcessEntry = {
  readonly pid: number
  readonly ppid: number
  readonly created: string
  readonly name: string
  readonly cls?: ProcessClass
  readonly ids?: readonly string[]
  readonly cli?: true
  /** `aside`: a claude.exe of Claude Code's own /fork or /background machinery, or a test stub (Get-Aside): no registry entry, none needed. */
  readonly aside?: true
  /** A claude.exe's private bytes (Win32_Process.PrivatePageCount), from a probe in slots mode. */
  readonly privateBytes?: number
  /** `parser`: a pwsh.exe or powershell.exe `shell` shaped like the PowerShell tool's parser (Get-Parser); toolParsers judges it. */
  readonly parser?: ParserShape
}

/** A registry file, as its shape was judged: `ok` holds what L1 reads; `bad` says what's wrong with it. */
export type RegistryEntry =
  | {
      readonly dir: number
      readonly file: number
      readonly shape: 'ok'
      readonly pid: number
      readonly sessionId: string
      /** A FILETIME: a number, or a string of digits as Claude Code 2.1.318 writes it. */
      readonly procStart: number | string
      /** Keys not in REGISTRY_KEYS: ignored, and logged once per process by the plugin. */
      readonly extra: readonly string[]
      /**
       * The asked-about conversations it names in any key but sessionId, cwd and name, past `former`:
       * a conversation named there too, or named in a formerNames entry any other way, is here.
       */
      readonly mentions: readonly string[]
      /**
       * The asked-about conversations it names as the sessionId of a formerNames entry, exactly: Claude
       * Code's record of a conversation this process held earlier and left, which it holds no longer.
       */
      readonly former: readonly string[]
    }
  | { readonly dir: number; readonly file: number; readonly shape: 'bad'; readonly why: string }

/** A transcript's place and its last write; `size` in bytes, from a probe that reads it (every probe since the left record). */
export type Transcript = { readonly id: string; readonly dir: number; readonly project: string; readonly mtime: number; readonly size?: number }

/**
 * A left record as the probe read it for an asked-about conversation (`asked`): `ok: false` when it
 * isn't of its shape; otherwise its fields, `macOk` whether its MAC matched under left.key (read only
 * inside the script), and its transcript's config folder as an index into the probe's own (-1: none).
 */
export type LeftEntry =
  | { readonly asked: string; readonly ok: false }
  | {
      readonly asked: string
      readonly ok: true
      readonly id: string
      readonly how: 'in-place' | 'exit'
      readonly pid: number
      readonly created: string
      readonly at: number
      readonly transcript: { readonly dir: number; readonly project: string; readonly size: number; readonly mtime: number }
      readonly by: 'coordinator' | 'self-switch'
      readonly go?: string
      readonly macOk: boolean
    }

/** `holder`: the process the lock was re-owned to (relockScript): it isn't stale while that one runs. */
export type LockEntry =
  | { readonly id: string; readonly mtime: number; readonly ok: true; readonly by: string; readonly pid: number; readonly created: string; readonly at: number; readonly transport: string; readonly holder?: ProcessRef }
  | { readonly id: string; readonly mtime: number; readonly ok: false }

/** A slot runner's beacon, each field checked: idle or running, since when, its stamp when it has one, and its config folder. */
export type SlotBeacon = { readonly state: 'idle' | 'running'; readonly since: number; readonly window?: string; readonly tab?: string; readonly configDir: string; readonly sha256?: string }

/** A slot runner found running: its pid and creation FILETIME, its id, its script's hash, the claude.exe it runs now, and its beacon. */
export type SlotRunner = { readonly pid: number; readonly created: string; readonly id: string; readonly sha256: string | null; readonly child: number | null; readonly beacon: SlotBeacon | null }

/** A claude.exe a claim lock names as its holder, running with that start: it holds that lock's id. */
export type LockHolder = { readonly id: string; readonly pid: number; readonly created: string }

export type ClaimResult = { readonly id: string; readonly taken: true; readonly by: string } | { readonly id: string; readonly taken: false; readonly why: string }

/** The slot runner: its pid, its creation FILETIME and its id (`<pid>-<created>`) as exact strings, its script and that script's hash. */
export type SlotParent = { readonly pid: number; readonly created: string; readonly id: string; readonly path: string; readonly sha256: string | null; readonly hashError?: string; readonly live?: boolean }

export type HeavySlot = { readonly slot: (typeof HEAVY_SLOTS)[number]; readonly winpid: number | null }

/** What the probe couldn't read: a source, and for registry and transcripts the config folder's index. */
export type ProbeError = 'registry' | 'transcripts' | 'locks' | 'heavy' | 'memory' | 'left'

export type Probe = {
  readonly self: number
  readonly session: { readonly pid: number; readonly created: string } | null
  readonly slot: SlotParent | null
  /** The parent runs claude-slot.ps1 some other way than the slot runner this code recognises. */
  readonly slotSeen: boolean
  readonly procs: readonly ProcessEntry[]
  readonly registry: readonly RegistryEntry[]
  readonly transcripts: readonly Transcript[]
  readonly locks: readonly LockEntry[]
  readonly claim: ClaimResult | null
  readonly heavy: readonly HeavySlot[] | null
  readonly freeKb: number | null
  readonly errors: readonly { readonly source: ProbeError; readonly dir?: number }[]
  /** Every key a registry file held that isn't in REGISTRY_KEYS, each once: ignored, for the plugin to log. */
  readonly extraKeys: readonly string[]
  /** The asked-about conversations' left records, when the probe was asked to read them; null when it wasn't. */
  readonly left: readonly LeftEntry[] | null
  /** Every slot runner found running, from a probe in slots mode; null from any other. */
  readonly slots: readonly SlotRunner[] | null
  /** heavy-slot's live waiters, and its busy slots of all HEAVY_SLOTS (0 to 4); null with no heavy-slot folder, or none read. */
  readonly heavyWaiters: number | null
  readonly heavyBusy: number | null
  /** heavy-slot's cap, as its `.gate-cap` file says (0 to 4; 2 with none); null with no heavy-slot folder, or none read. */
  readonly heavyCap: number | null
  /** Slots mode: whether heavy-slot's folders were read (true), or the caller named none on this machine (false). */
  readonly heavyChecked?: boolean
  /** The sessions running (a Claude Code command left out), from a probe in slots mode. */
  readonly room: number | null
  /** Whole seconds since the machine's last input; null when unread, which no launch takes as idle. */
  readonly inputIdleSec: number | null
  /** Each claude.exe holding a claim lock, on any conversation, from a probe in slots mode. */
  readonly holders: readonly LockHolder[] | null
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isCount = (value: unknown, max = 2 ** 53): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
const isPid = (value: unknown): value is number => isCount(value, 0xffffffff)
/** A FILETIME as the probe prints it: a decimal string, so it stays exact past 2^53. */
const isTicks = (value: unknown): value is string => typeof value === 'string' && /^(0|[1-9]\d{0,19})$/.test(value)
const NAME = /^[^\u0000-\u001f\u007f]{1,260}$/
const PROJECT = /^[A-Za-z0-9-]{1,200}$/
const KEY = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/
const STATUS = /^[a-z][a-z_-]{0,31}$/
const SHA256 = /^[0-9a-f]{64}$/

class Bad extends Error {}
const bad = (what: string): never => {
  throw new Bad(what)
}

/** Only these keys, each of them there or optional. */
function fields(value: unknown, what: string, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!isRecord(value)) bad(`${what} is not an object`)
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) if (!required.includes(key) && !optional.includes(key)) bad(`${what} has an unknown field ${JSON.stringify(key)}`)
  for (const key of required) if (!(key in record)) bad(`${what} has no ${key}`)
  return record
}

const list = (value: unknown, what: string): unknown[] => (Array.isArray(value) ? value : bad(`${what} is not a list`))

/** What a value is, as a refusal names it: null, a nested object, a list, or its JavaScript type. */
const kindOf = (value: unknown): string => {
  if (value === null) return 'null'
  if (Array.isArray(value) || (isRecord(value) && value.nested === 'list')) return 'list'
  return typeof value === 'object' ? 'nested object' : typeof value
}

/**
 * One registry file's shape, judged by what liveness reads (REGISTRY_FIELDS), strictly: pid a whole
 * number equal to the file's name, sessionId a session id, procStart a whole number or a string of
 * digits. Missing or of another type, the file is `bad`, naming the field. A key of
 * REGISTRY_VERSION_MARKERS, or a `version` that isn't a string, is a new format: `bad` too, naming it.
 * Any other key is ignored, and listed in `extra` when it isn't in REGISTRY_KEYS. `mentions` are the
 * asked-about ids it names in any key but sessionId, cwd and name, which liveness reads (a
 * conversation named there is unknown); `former`, those it names as a formerNames entry's sessionId,
 * exactly (unknown too, but for a return trip of this very process: liveness).
 */
function registryShape(raw: Record<string, unknown>, dir: number, file: number): RegistryEntry {
  const no = (why: string): RegistryEntry => ({ dir, file, shape: 'bad', why })
  if (raw.ok !== true) return no("can't be parsed as a JSON object")
  const keys = list(raw.keys, 'a registry entry\'s keys')
  for (const key of keys) if (typeof key !== 'string' || !KEY.test(key)) return no('holds a key that is not a plain name')
  const names = keys as string[]
  for (const marker of REGISTRY_VERSION_MARKERS) if (names.includes(marker)) return no(`holds the key "${marker}", which marks a new format`)
  if ('version' in raw && typeof raw.version !== 'string') return no(`has a version that is a ${kindOf(raw.version)}, not Claude Code's version as a string`)
  for (const key of REGISTRY_FIELDS) if (!names.includes(key) || !(key in raw)) return no(`has no ${key}`)
  const { pid, sessionId, procStart } = raw
  if (typeof pid !== 'number') return no(`has a pid that is a ${kindOf(pid)}, not a number`)
  if (!isPid(pid) || pid !== file) return no('has a pid that is not its file\'s')
  if (typeof sessionId !== 'string') return no(`has a sessionId that is a ${kindOf(sessionId)}, not a string`)
  if (!SESSION_ID.test(sessionId)) return no('has a sessionId that is not a session id')
  if (typeof procStart === 'number') {
    if (!isCount(procStart, Number.MAX_VALUE)) return no('has a procStart that is not a whole number')
  } else if (typeof procStart === 'string') {
    if (!/^[0-9]{1,20}$/.test(procStart)) return no('has a procStart that is a string, but not of digits')
  } else return no(`has a procStart that is a ${kindOf(procStart)}, not a number or a string of digits`)
  const extra = names.filter(key => !(REGISTRY_KEYS as readonly string[]).includes(key))
  const mentions = 'mentions' in raw ? (raw.mentions as string[]) : []
  const former = 'former' in raw ? (raw.former as string[]) : []
  return { dir, file, shape: 'ok', pid, sessionId, procStart, extra, mentions, former }
}

/** A go's id, as a left record may name the coordinator's go it was written for. */
const GO_ID = /^wu_[a-z0-9]{1,40}$/

/** A beacon as the probe printed it, checked; null for one not of its shape, which counts as none: no launch picks that slot. */
function slotBeacon(value: unknown): SlotBeacon | null {
  if (!isRecord(value)) return null
  for (const key of Object.keys(value)) if (!['state', 'since', 'window', 'tab', 'configDir', 'sha256'].includes(key)) return null
  const { state, since, window, tab, configDir, sha256 } = value
  if ((state !== 'idle' && state !== 'running') || !isCount(since) || !isSafeFolder(configDir)) return null
  if (window !== undefined && !isWindowName(window)) return null
  if (tab !== undefined && (typeof tab !== 'string' || !TAB_LABEL.test(tab))) return null
  if (sha256 !== undefined && (typeof sha256 !== 'string' || !SHA256.test(sha256))) return null
  return { state, since, configDir, ...(window === undefined ? {} : { window: window as string }), ...(tab === undefined ? {} : { tab: tab as string }), ...(sha256 === undefined ? {} : { sha256: sha256 as string }) }
}

/** One left record as the probe printed it, every field checked. */
function leftEntry(value: unknown): LeftEntry {
  const l = fields(value, 'a left record', ['asked', 'ok'], ['id', 'how', 'pid', 'created', 'at', 'transcript', 'by', 'go', 'macOk'])
  if (typeof l.asked !== 'string' || !SESSION_ID.test(l.asked) || typeof l.ok !== 'boolean') bad('a left record names no asked-about id or shape flag')
  const asked = l.asked as string
  if (l.ok === false) {
    if (Object.keys(l).length !== 2) bad('a left record of no shape carries fields')
    return { asked, ok: false }
  }
  const f = fields(value, 'a left record', ['asked', 'ok', 'id', 'how', 'pid', 'created', 'at', 'transcript', 'by', 'macOk'], ['go'])
  if (typeof f.id !== 'string' || !SESSION_ID.test(f.id)) bad("a left record's id is not a session id")
  if (f.how !== 'in-place' && f.how !== 'exit') bad("a left record's how is neither in-place nor exit")
  if (!isPid(f.pid) || !isTicks(f.created) || !isCount(f.at)) bad("a left record's process or time is not plain")
  if (f.by !== 'coordinator' && f.by !== 'self-switch') bad("a left record's writer is neither the coordinator nor self-switch")
  if ('go' in f && (typeof f.go !== 'string' || !GO_ID.test(f.go))) bad("a left record's go is not a go's id")
  if (typeof f.macOk !== 'boolean') bad("a left record's MAC check is not a yes or no")
  const t = fields(f.transcript, "a left record's transcript", ['dir', 'project', 'size', 'mtime'])
  if (typeof t.dir !== 'number' || !Number.isInteger(t.dir) || t.dir < -1 || t.dir > 7) bad("a left record's config folder is not an index")
  if (typeof t.project !== 'string' || !PROJECT.test(t.project) || !isCount(t.size) || !isCount(t.mtime)) bad("a left record's transcript is not plain")
  return {
    asked,
    ok: true,
    id: f.id as string,
    how: f.how as 'in-place' | 'exit',
    pid: f.pid as number,
    created: f.created as string,
    at: f.at as number,
    transcript: { dir: t.dir as number, project: t.project as string, size: t.size as number, mtime: t.mtime as number },
    by: f.by as 'coordinator' | 'self-switch',
    ...(typeof f.go === 'string' ? { go: f.go } : {}),
    macOk: f.macOk as boolean,
  }
}

/** The probe's answer, every field checked; `{ error }` naming the first that isn't what it must be. */
export function parseProbe(stdout: string): Probe | { error: string } {
  const line = stdout
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.startsWith('{'))
    .at(-1)
  if (line === undefined) return { error: 'the probe printed no answer' }
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return { error: "the probe's answer is not JSON" }
  }
  try {
    const top = fields(raw, 'the answer', ['v', 'self', 'session', 'slot', 'procs', 'registry', 'transcripts', 'locks', 'claim', 'heavy', 'freeKb', 'errors'], ['slotSeen', 'left', 'slots', 'heavyChecked', 'heavyWaiters', 'heavyBusy', 'heavyCap', 'room', 'inputIdleSec', 'holders'])
    if ('slotSeen' in top && (top.slotSeen !== true || top.slot !== null)) bad('the answer says a slot runner was seen, but not as one')
    if (top.v !== 1) bad('the answer is not version 1')
    if (!isPid(top.self)) bad("the probe's own pid is not a pid")
    let session: Probe['session'] = null
    if (top.session !== null) {
      const s = fields(top.session, 'the session', ['pid', 'created'])
      if (!isPid(s.pid) || !isTicks(s.created)) bad('the session is not a pid and a time as a string')
      session = { pid: s.pid as number, created: s.created as string }
    }
    let slot: SlotParent | null = null
    if (top.slot !== null) {
      const s = fields(top.slot, 'the slot', ['pid', 'created', 'id', 'path', 'sha256'], ['hashError', 'live'])
      if ('live' in s && typeof s.live !== 'boolean') bad("the slot's live is not true or false")
      if ('hashError' in s && (typeof s.hashError !== 'string' || s.hashError.length > 2000)) bad("the slot's hash error is not a line of text")
      if (!isPid(s.pid) || !isTicks(s.created)) bad('the slot is not a pid and a time as a string')
      if (s.id !== `${s.pid}-${s.created}`) bad("the slot's id is not its pid and time")
      if (!isSafeFolder(s.path) || !/\\claude-slot\.ps1$/i.test(s.path as string)) bad("the slot's script is not a plain path")
      if (s.sha256 !== null && (typeof s.sha256 !== 'string' || !SHA256.test(s.sha256))) bad("the slot's hash is not a SHA-256")
      slot = {
        pid: s.pid as number,
        created: s.created as string,
        id: s.id as string,
        path: s.path as string,
        sha256: s.sha256 as string | null,
        ...(typeof s.hashError === 'string' ? { hashError: s.hashError } : {}),
        ...(typeof s.live === 'boolean' ? { live: s.live } : {}),
      }
    }
    const procs = list(top.procs, 'the processes').map((value): ProcessEntry => {
      const p = fields(value, 'a process', ['pid', 'ppid', 'created', 'name'], ['cls', 'ids', 'cli', 'aside', 'privateBytes', 'parser'])
      if ('privateBytes' in p && !isCount(p.privateBytes)) bad("a process's private bytes are not a number")
      if ('parser' in p && ((p.parser !== 'exact' && p.parser !== 'flags') || p.cls !== 'shell' || typeof p.name !== 'string' || !/^(pwsh|powershell)\.exe$/i.test(p.name))) {
        bad("a process is shaped like the PowerShell tool's parser but is not a pwsh.exe or powershell.exe shell")
      }
      if ('cli' in p && (p.cli !== true || typeof p.name !== 'string' || p.name.toLowerCase() !== 'claude.exe')) bad('a process is a Claude Code command but not a claude.exe')
      if ('aside' in p && (p.aside !== true || typeof p.name !== 'string' || p.name.toLowerCase() !== 'claude.exe')) bad("a process is set aside but not a claude.exe")
      if (!isPid(p.pid) || !isPid(p.ppid) || !isTicks(p.created)) bad('a process has no pid, parent or time as a string')
      if (typeof p.name !== 'string' || (p.name !== '' && !NAME.test(p.name))) bad("a process's name is not a plain name")
      if ('cls' in p && !(PROCESS_CLASSES as readonly unknown[]).includes(p.cls)) bad("a process's class is not one of the fixed list")
      const ids = 'ids' in p ? list(p.ids, "a process's ids") : undefined
      if (ids !== undefined && (ids.length === 0 || ids.some(id => typeof id !== 'string' || !SESSION_ID.test(id)))) bad("a process's ids are not session ids")
      return {
        pid: p.pid as number,
        ppid: p.ppid as number,
        created: p.created as string,
        name: p.name as string,
        ...('cls' in p ? { cls: p.cls as ProcessClass } : {}),
        ...(ids !== undefined ? { ids: ids as string[] } : {}),
        ...(p.cli === true ? { cli: true as const } : {}),
        ...(p.aside === true ? { aside: true as const } : {}),
        ...('privateBytes' in p ? { privateBytes: p.privateBytes as number } : {}),
        ...(p.parser === 'exact' || p.parser === 'flags' ? { parser: p.parser } : {}),
      }
    })
    const registry = list(top.registry, 'the registry').map((value): RegistryEntry => {
      const r = fields(value, 'a registry entry', ['dir', 'file', 'ok'], ['keys', 'pid', 'sessionId', 'procStart', 'status', 'statusUpdatedAt', 'kind', 'version', 'mentions', 'former'])
      if (!isCount(r.dir, 7) || !isPid(r.file) || typeof r.ok !== 'boolean') bad('a registry entry has no folder, file or parse flag')
      if ('mentions' in r && (r.ok !== true || !Array.isArray(r.mentions) || r.mentions.length > 8 || !r.mentions.every(m => typeof m === 'string' && SESSION_ID.test(m)))) {
        bad("a registry entry's mentions are not session ids")
      }
      if ('former' in r && (r.ok !== true || !Array.isArray(r.former) || r.former.length > 8 || !r.former.every(m => typeof m === 'string' && SESSION_ID.test(m)))) {
        bad("a registry entry's former conversations are not session ids")
      }
      if (r.ok === false && 'keys' in r) bad('a registry entry that did not parse has keys')
      return registryShape(r, r.dir as number, r.file as number)
    })
    const transcripts = list(top.transcripts, 'the transcripts').map((value): Transcript => {
      const t = fields(value, 'a transcript', ['id', 'dir', 'project', 'mtime'], ['size'])
      if (typeof t.id !== 'string' || !SESSION_ID.test(t.id) || !isCount(t.dir, 7)) bad('a transcript has no id or folder')
      if (typeof t.project !== 'string' || !PROJECT.test(t.project) || !isCount(t.mtime)) bad("a transcript's project or time is not plain")
      if ('size' in t && !isCount(t.size)) bad("a transcript's size is not a number of bytes")
      return { id: t.id as string, dir: t.dir as number, project: t.project as string, mtime: t.mtime as number, ...('size' in t ? { size: t.size as number } : {}) }
    })
    const locks = list(top.locks, 'the locks').map((value): LockEntry => {
      const l = fields(value, 'a lock', ['id', 'mtime', 'ok'], ['by', 'pid', 'created', 'at', 'transport', 'holder'])
      if (typeof l.id !== 'string' || !SESSION_ID.test(l.id) || !isCount(l.mtime) || typeof l.ok !== 'boolean') bad('a lock has no id, time or parse flag')
      const id = l.id as string
      const mtime = l.mtime as number
      const isWhole =
        l.ok === true &&
        typeof l.by === 'string' &&
        CLAIM_BY.test(l.by) &&
        isPid(l.pid) &&
        isTicks(l.created) &&
        isCount(l.at) &&
        typeof l.transport === 'string' &&
        STATUS.test(l.transport)
      if (!isWhole) return { id, mtime, ok: false }
      let holder: ProcessRef | undefined
      if ('holder' in l) {
        const h = fields(l.holder, "a lock's holder", ['pid', 'created'])
        if (!isPid(h.pid) || !isTicks(h.created)) bad("a lock's holder is not a pid and a time as a string")
        holder = { pid: h.pid as number, created: h.created as string }
      }
      return { id, mtime, ok: true, by: l.by as string, pid: l.pid as number, created: l.created as string, at: l.at as number, transport: l.transport as string, ...(holder === undefined ? {} : { holder }) }
    })
    let claim: ClaimResult | null = null
    if (top.claim !== null) {
      const c = fields(top.claim, 'the claim', ['id', 'taken'], ['by', 'why'])
      if (typeof c.id !== 'string' || !SESSION_ID.test(c.id)) bad('the claim names no session id')
      if (c.taken === true) {
        if (typeof c.by !== 'string' || !CLAIM_BY.test(c.by) || 'why' in c) bad('the claim taken names no claimant')
        claim = { id: c.id as string, taken: true, by: c.by as string }
      } else if (c.taken === false) {
        if (typeof c.why !== 'string' || !STATUS.test(c.why) || 'by' in c) bad('the claim not taken says no reason')
        claim = { id: c.id as string, taken: false, why: c.why as string }
      } else bad('the claim is neither taken nor not')
    }
    let heavy: HeavySlot[] | null = null
    if (top.heavy !== null) {
      heavy = list(top.heavy, 'the heavy slots').map((value): HeavySlot => {
        const h = fields(value, 'a heavy slot', ['slot', 'winpid'])
        if (!(HEAVY_SLOTS as readonly unknown[]).includes(h.slot)) bad("a heavy slot is not one of heavy-slot's folders")
        if (h.winpid !== null && !isPid(h.winpid)) bad("a heavy slot's winpid is not a pid")
        return { slot: h.slot as HeavySlot['slot'], winpid: h.winpid as number | null }
      })
    }
    if (typeof top.heavyChecked === 'boolean' && top.heavyChecked !== (heavy !== null)) bad('the answer says whether heavy-slot was read, and its heavy slots say otherwise')
    if (top.freeKb !== null && !isCount(top.freeKb)) bad('free memory is not a number')
    const errors = list(top.errors, 'the errors').map(value => {
      const m = typeof value === 'string' ? /^(registry|transcripts|locks|heavy|memory|left):(\d?)$/.exec(value) : null
      if (m === null) return bad('an error is not one of the fixed list')
      return m[2] === '' ? { source: m[1] as ProbeError } : { source: m[1] as ProbeError, dir: Number(m[2]) }
    })
    const extraKeys = [...new Set(registry.flatMap(entry => (entry.shape === 'ok' ? entry.extra : [])))]
    const left = 'left' in top ? list(top.left, 'the left records').map(leftEntry) : null
    const slots =
      'slots' in top
        ? list(top.slots, 'the slot runners').map((value): SlotRunner => {
            const s = fields(value, 'a slot runner', ['pid', 'created', 'id', 'sha256', 'child', 'beacon'])
            if (!isPid(s.pid) || !isTicks(s.created)) bad('a slot runner is not a pid and a time as a string')
            if (s.id !== `${s.pid}-${s.created}`) bad("a slot runner's id is not its pid and time")
            if (s.sha256 !== null && (typeof s.sha256 !== 'string' || !SHA256.test(s.sha256))) bad("a slot runner's hash is not a SHA-256")
            if (s.child !== null && !isPid(s.child)) bad("a slot runner's child is not a pid")
            return { pid: s.pid as number, created: s.created as string, id: s.id as string, sha256: s.sha256 as string | null, child: s.child as number | null, beacon: slotBeacon(s.beacon) }
          })
        : null
    const countOrNull = (key: string, what: string, max?: number): number | null => {
      const value = top[key]
      if (value === undefined || value === null) return null
      return isCount(value, max) ? value : bad(`${what} is not a count`)
    }
    const holders =
      'holders' in top
        ? list(top.holders, "the locks' holders").map((value): LockHolder => {
            const h = fields(value, "a lock's holder", ['id', 'pid', 'created'])
            if (typeof h.id !== 'string' || !SESSION_ID.test(h.id) || !isPid(h.pid) || !isTicks(h.created)) bad("a lock's holder is not an id, a pid and a time")
            return { id: h.id as string, pid: h.pid as number, created: h.created as string }
          })
        : null
    return {
      self: top.self as number,
      session,
      slot,
      slotSeen: top.slotSeen === true,
      procs,
      registry,
      transcripts,
      locks,
      claim,
      heavy,
      freeKb: top.freeKb as number | null,
      errors,
      extraKeys,
      left,
      slots,
      heavyWaiters: countOrNull('heavyWaiters', 'the heavy-slot waiters'),
      heavyBusy: countOrNull('heavyBusy', 'the heavy slots busy', HEAVY_SLOTS.length),
      heavyCap: countOrNull('heavyCap', "heavy-slot's cap", HEAVY_CAP_MAX),
      ...('heavyChecked' in top ? { heavyChecked: top.heavyChecked === true || (top.heavyChecked === false ? false : bad('the answer says neither that heavy-slot was read nor that it was not')) } : {}),
      room: countOrNull('room', 'the sessions running'),
      inputIdleSec: countOrNull('inputIdleSec', 'the input idle'),
      holders,
    }
  } catch (err) {
    if (err instanceof Bad) return { error: `the probe's answer is not what it must be: ${err.message}` }
    throw err
  }
}

// ---------------------------------------------------------------------------------------------
// The process tree.

const isClaude = (p: ProcessEntry): boolean => p.name.toLowerCase() === 'claude.exe'

/** A FILETIME, exact: from the probe's string, a registry's string of digits (Claude Code 2.1.318), or a registry number (a double already). */
export const ticks = (value: string | number): bigint => BigInt(typeof value === 'number' ? Math.trunc(value) : value)

/** How far apart two FILETIMEs are, in ticks, exactly. */
export function ticksApart(a: string | number, b: string | number): bigint {
  const d = ticks(a) - ticks(b)
  return d < BigInt(0) ? -d : d
}

/** Whether two FILETIMEs are within PROC_START_TOLERANCE (1 ms) of each other. */
const near = (a: string | number, b: string | number): boolean => ticksApart(a, b) <= BigInt(PROC_START_TOLERANCE)

const byPid = (probe: Probe): Map<number, ProcessEntry> => new Map(probe.procs.map(p => [p.pid, p]))

/** A process's parent, while it is older than its child; a process that took a gone parent's id is none. */
function parentOf(table: Map<number, ProcessEntry>, p: ProcessEntry): ProcessEntry | undefined {
  const up = table.get(p.ppid)
  return up !== undefined && up.pid !== p.pid && ticks(up.created) <= ticks(p.created) ? up : undefined
}

/** A FILETIME as a time a person reads: UTC, to the minute. */
const when = (filetime: number | string): string => new Date(Number(filetime) / 10_000 - 11_644_473_600_000).toISOString().slice(0, 16).replace('T', ' ')

/** How long ago, in whole minutes or seconds. */
const ago = (ms: number): string => (ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.max(0, Math.round(ms / 1000))} s`)

/** This session's own claude.exe in the table, when the probe found one and it is there. */
function sessionProcess(probe: Probe, table: Map<number, ProcessEntry>): ProcessEntry | undefined {
  if (probe.session === null) return undefined
  const p = table.get(probe.session.pid)
  return p !== undefined && isClaude(p) && p.created === probe.session.created ? p : undefined
}

/**
 * Everything running under this session's claude.exe, by the walk down that takes a child only when
 * its parent is older than it; the probe itself and what runs under it are left out.
 */
export function descendants(probe: Probe): ProcessEntry[] {
  const table = byPid(probe)
  const root = sessionProcess(probe, table)
  if (root === undefined) return []
  const own = new Set<number>()
  let at = table.get(probe.self)
  for (let i = 0; i < 16 && at !== undefined && at.pid !== root.pid; i += 1) {
    own.add(at.pid)
    at = parentOf(table, at)
  }
  const children = new Map<number, ProcessEntry[]>()
  for (const p of probe.procs) {
    const up = parentOf(table, p)
    if (up !== undefined) children.set(up.pid, [...(children.get(up.pid) ?? []), p])
  }
  const found: ProcessEntry[] = []
  const seen = new Set<number>([root.pid])
  let level = children.get(root.pid) ?? []
  for (let depth = 0; depth < 32 && level.length > 0; depth += 1) {
    const next: ProcessEntry[] = []
    for (const p of level) {
      if (seen.has(p.pid) || own.has(p.pid)) continue
      seen.add(p.pid)
      found.push(p)
      next.push(...(children.get(p.pid) ?? []))
    }
    level = next
  }
  return found
}

/** Why a process shaped like the PowerShell tool's parser still counts, when nothing runs under it. */
const PARSER_HELD = {
  flags: "its bootstrap isn't the one these plugins know",
  deeper: "it isn't right under this session's claude.exe",
} as const

/**
 * Each process under this session shaped like the PowerShell tool's parser (`parser`, Get-Parser), with why it still
 * counts as a job, or null for the parser at rest, which is no job: its bootstrap the known one (`exact`), right under
 * this session's claude.exe, and nothing under it but its console host (conhost.exe). It parses each PowerShell
 * command for the tool's permission check and runs none, and Claude Code keeps it open between calls. A background
 * PowerShell job is another process: a pwsh.exe running `-Command`, under a cmd.exe, which counts.
 */
export function toolParsers(probe: Probe): Map<number, string | null> {
  const table = byPid(probe)
  const root = sessionProcess(probe, table)
  const found = new Map<number, string | null>()
  if (root === undefined) return found
  for (const p of descendants(probe)) {
    if (p.parser === undefined) continue
    const child = probe.procs.find(c => c.name.toLowerCase() !== 'conhost.exe' && parentOf(table, c)?.pid === p.pid)
    found.set(
      p.pid,
      p.parser !== 'exact' ? PARSER_HELD.flags : parentOf(table, p)?.pid !== root.pid ? PARSER_HELD.deeper : child !== undefined ? `${child.name} ${child.pid} runs under it` : null,
    )
  }
  return found
}

/** A shell shaped like the PowerShell tool's parser that still counts (`why`, from toolParsers), as a refusal names it. */
const parserLikely = (p: ProcessEntry, why: string): string =>
  `${p.name} ${p.pid} runs under this session: by its command line it is likely the PowerShell tool's own parser shell, which Claude Code keeps open between PowerShell calls, but ${why}`

/** How to clear a shell parserLikely names: TaskStop when a task lists it, else its pid. */
const parserWay = (p: ProcessEntry): string =>
  `stop it with TaskStop if a task lists it, else end it by its PID (Stop-Process -Id ${p.pid}); Claude Code starts another parser when it next needs one`

// ---------------------------------------------------------------------------------------------
// Liveness: never two processes on one conversation.

/** The coordinator's word on a conversation (L4), in coordinated mode only. */
export type LaneEvidence = { readonly isLive: boolean; readonly why?: string } | 'unreachable'

/**
 * The verdict and every line of evidence. `waived`: a left record waived L3 and L5; the last look must
 * then check the transcript against it (a transport whose last look can't, refuses).
 */
export type Liveness = { readonly verdict: 'live' | 'not-live' | 'unknown'; readonly evidence: readonly string[]; readonly waived?: LeftStat }

/** Whether a claim lock no longer counts: its creator isn't running and it is older than 15 minutes. */
function isStale(lock: LockEntry, table: Map<number, ProcessEntry>, now: number): boolean {
  if (!lock.ok) return now - lock.mtime > CLAIM_STALE_MS
  const runs = (ref: ProcessRef): boolean => {
    const p = table.get(ref.pid)
    return p !== undefined && near(p.created, ref.created)
  }
  // A lock re-owned to a process stands while that process runs, however old it is (review gap 7).
  if (lock.holder !== undefined && runs(lock.holder)) return false
  return !runs({ pid: lock.pid, created: lock.created }) && now - lock.at > CLAIM_STALE_MS
}

/** The claude.exe a claim lock names as its holder, running with that start: each holds that lock's id, and only that. */
function lockHolders(probe: Probe, table: Map<number, ProcessEntry>): LockHolder[] {
  const fromLocks = probe.locks.flatMap((lock): LockHolder[] => (lock.ok && lock.holder !== undefined ? [{ id: lock.id, ...lock.holder }] : []))
  return [...fromLocks, ...(probe.holders ?? [])].filter(h => {
    const p = table.get(h.pid)
    return p !== undefined && isClaude(p) && near(p.created, h.created)
  })
}

/**
 * The keys of the probe's registry files not in REGISTRY_KEYS that `seen` doesn't hold yet: added to it,
 * and returned for the caller to log, so each new key name is logged once per process.
 */
export function newRegistryKeys(probe: Probe, seen: Set<string>): string[] {
  const fresh = probe.extraKeys.filter(key => !seen.has(key))
  for (const key of fresh) seen.add(key)
  return fresh
}

/**
 * Whether conversation `id` is live on this machine, from one probe (\u00a73.2 of the design):
 * - L1: a current registry entry (its pid a running claude.exe started within 1 ms of its procStart)
 *   holds it; an entry whose process has gone, or whose pid another process took, is ignored;
 * - L2: a process names it on its command line, unless it is a claude.exe started more than 60 s
 *   before the probe whose own current registry entry names another conversation (it was started with
 *   --resume <id>, and switched in place since);
 * - L3: its transcript was written less than 10 minutes ago;
 * - L4: the coordinator says its lane is live, or a claim of its names another (coordinated mode);
 * - L5: its heartbeat is younger than 5 minutes;
 * - L6: a claim lock on it that isn't `mine` and isn't stale.
 * Unknown, which refuses too: a source the probe couldn't read; a registry file of a running
 * claude.exe that can't be parsed, whose REGISTRY_FIELDS are missing or of another type, or that
 * marks a new format (registryShape), or that names `id` anywhere but its sessionId; a claude.exe
 * no current entry accounts for, itself or through an older ancestor, unless it runs a Claude Code
 * command or a claude.exe running one started it (`cli`); the coordinator unreachable; no transcript of it on this
 * machine, or more than one.
 */
/** Whether `p`, or a claude.exe in the unbroken run of claude.exe parents above it, runs a Claude Code command. */
function underCli(table: Map<number, ProcessEntry>, p: ProcessEntry): boolean {
  let at: ProcessEntry | undefined = p
  for (let i = 0; i < 8 && at !== undefined && isClaude(at); i += 1) {
    // A Claude Code command, or Claude Code's own /fork and /background machinery, or a test stub (Get-Aside).
    // A Claude Code command, and what it starts, are accounted. An aside process (Claude Code's own /fork daemon and
    // pty host, a test stub) only itself: a claude.exe under one is a session of its own, held to the rule.
    if (at.cli === true || (at === p && at.aside === true)) return true
    at = parentOf(table, at)
  }
  return false
}

/** A process, by its id and its creation time (a FILETIME, as the probe prints it). */
export type ProcessRef = { readonly pid: number; readonly created: string }

/**
 * What liveness may take into account besides the probe:
 * - `lane`: the coordinator's word (L4); `heartbeat`: the conversation's last beat (L5); `mine`: the
 *   claim this caller took (L6 passes over it);
 * - `self`: this very process, by its pid and creation time, when `id` is its own conversation (a lane
 *   restart, self-restart): its own registry entry and command line are no evidence against it, and its
 *   transcript writes and heartbeat (L3, L5) aren't read, but only while the probe sees it running with
 *   that start and its own current registry entry names `id`; otherwise L3 and L5 are read, saying why.
 *   Any other holder still is evidence, and an unknown stays unknown. And, with `left`, for a return
 *   trip in place (#31): its own current registry entry naming `id` only as a formerNames entry's
 *   sessionId (a conversation it held earlier) is no unknown, when the probe read one left record of
 *   `id`, of its shape, its MAC matched, naming `id`, by this pid and start. Another process's
 *   formerNames naming `id`, or this one's without that record, is unknown as before;
 * - `left`: take the probe's left record for `id` into account (\u00a73.4): it waives L3 and L5, and only
 *   those, under all six of its conditions; otherwise it is ignored, saying why.
 */
export type LivenessOptions = {
  readonly lane?: LaneEvidence
  readonly heartbeat?: { readonly at: number }
  readonly mine?: string
  readonly self?: ProcessRef
  readonly left?: boolean
}

/** Why a left record waives nothing, or undefined when it waives L3 and L5 (\u00a73.4's six conditions). */
function leftRefusal(probe: Probe, id: string, now: number, record: LeftEntry, table: Map<number, ProcessEntry>, current: Map<number, string[]>, heartbeat: { readonly at: number } | undefined): string | undefined {
  // 1. Its MAC, its version (the probe's shape check) and its id.
  if (!record.ok) return 'it is not of its shape'
  if (!record.macOk) return "its MAC doesn't match under this machine's key"
  if (record.id !== id) return `it names another conversation (${record.id})`
  // 2. Its age.
  if (record.at > now + LEFT_AHEAD_MS) return 'it is dated in the future'
  if (now - record.at > LEFT_MAX_AGE_MS) return `it is ${ago(now - record.at)} old, more than ${LEFT_MAX_AGE_MS / 60_000} minutes`
  // 3. The transcript, untouched since: one, in the recorded folder and project.
  const transcripts = probe.transcripts.filter(t => t.id === id)
  if (transcripts.length !== 1) return `${transcripts.length} transcripts of it are on this machine, not one`
  const t = transcripts[0] as Transcript
  if (record.transcript.dir !== t.dir || !sameProject(record.transcript.project, t.project)) return 'its transcript is in another config folder or project than the record names'
  if (record.how === 'in-place') {
    if (t.size === undefined || t.size !== record.transcript.size || t.mtime !== record.transcript.mtime) return 'the transcript changed since it was written'
  } else if (t.mtime > record.at + LEFT_EXIT_FLUSH_MS) return `the transcript was written ${ago(t.mtime - record.at)} after it`
  // 4. The old process no longer holds it.
  const old = table.get(record.pid)
  const oldRuns = old !== undefined && near(old.created, record.created)
  if (record.how === 'exit' && oldRuns) return `the process that left it (${record.pid}) is still running`
  if (record.how === 'in-place' && oldRuns) {
    const holds = current.get(record.pid)
    if (holds === undefined || holds.length === 0 || holds.includes(id)) return `the process that left it (${record.pid}) has no current registry entry naming another conversation`
  }
  // 5. No heartbeat after the leave.
  if (heartbeat !== undefined && heartbeat.at > record.at + LEFT_BEAT_GRACE_MS) return 'its heartbeat came after it'
  return undefined
}

export function liveness(probe: Probe, id: string, now: number, opts: LivenessOptions = {}): Liveness {
  const live: string[] = []
  const unknown: string[] = []
  const table = byPid(probe)
  /** Whether `pid` is this very process (opts.self), by its id and its creation time. */
  const isSelf = (pid: number): boolean => {
    if (opts.self === undefined || pid !== opts.self.pid) return false
    const p = table.get(pid)
    return p !== undefined && near(p.created, opts.self.created)
  }
  /**
   * Whether this very process left `id` (opts.self, with opts.left): the probe read one left record of
   * `id`, of its shape, its MAC matched, naming `id`, by this pid and start, as leftRefusal reads one.
   */
  const selfLeft = ((): boolean => {
    const self = opts.self
    if (self === undefined || opts.left !== true || !isSelf(self.pid) || probe.errors.some(e => e.source === 'left')) return false
    const records = (probe.left ?? []).filter(l => l.asked === id)
    const record = records[0]
    return records.length === 1 && record !== undefined && record.ok && record.macOk && record.id === id && record.pid === self.pid && near(record.created, self.created)
  })()
  for (const e of probe.errors) {
    if (e.source === 'registry') unknown.push(`unknown: the session registry of config folder ${e.dir ?? '?'} can't be read`)
    if (e.source === 'transcripts') unknown.push(`unknown: the transcripts of config folder ${e.dir ?? '?'} can't be read`)
    if (e.source === 'locks') unknown.push("unknown: the claim locks can't be read")
  }
  const current = new Set<number>()
  /** The probe's own process: its creation time is the snapshot's. */
  const snapshot = table.get(probe.self)
  /** The conversations each claude.exe's own current, well-formed registry entries name. */
  const holds = new Map<number, string[]>()
  /** This very process's formerNames naming `id`, with its left record of it: held earlier, said. */
  const earlier: string[] = []
  for (const entry of probe.registry) {
    const owner = table.get(entry.file)
    const isLiveClaude = owner !== undefined && isClaude(owner)
    if (entry.shape === 'bad') {
      if (isLiveClaude) unknown.push(`unknown: the registry file of running claude.exe ${entry.file} ${entry.why}`)
      continue
    }
    // Named outside its sessionId (a key this check doesn't read, or formerNames): what that process
    // holds is unclear. Save for a return trip in place (#31): this very process's own current file
    // naming it only as a formerNames entry's sessionId, with its own left record of it (selfLeft), is a
    // conversation it held earlier and left.
    if (isLiveClaude && entry.sessionId !== id && (entry.mentions.includes(id) || entry.former.includes(id))) {
      const heldEarlier = !entry.mentions.includes(id) && selfLeft && isSelf(entry.file) && near(owner.created, entry.procStart)
      if (heldEarlier) earlier.push(`held earlier, not now: the registry file of claude.exe ${entry.file}, this process, names it only in formerNames, and this process's left record says it left it`)
      else unknown.push(`unknown: the registry file of running claude.exe ${entry.file} names it outside its sessionId`)
    }
    if (!isLiveClaude || !near(owner.created, entry.procStart)) continue
    current.add(entry.pid)
    holds.set(entry.pid, [...(holds.get(entry.pid) ?? []), entry.sessionId])
    // This very process's own entry is no evidence against its own conversation; any other's is.
    if (entry.sessionId === id && !isSelf(entry.pid)) live.push(`L1: claude.exe ${entry.pid} (started ${when(entry.procStart)} UTC) holds it`)
  }
  for (const p of probe.procs) {
    if (!p.ids?.includes(id)) continue
    if (isSelf(p.pid)) continue
    // A claude.exe started as `claude --resume <id>` keeps that line after it switched in place: its own
    // current entry naming another conversation says it moved on. With none, or a bad one, L2 holds.
    // Only for one started more than 60 s before this snapshot (the probe's own start, from the same
    // process table): a fresh one may not have written the conversation it resumes yet.
    const held = holds.get(p.pid)
    const settled = snapshot !== undefined && ticks(snapshot.created) - ticks(p.created) > BigInt(LAUNCH_LINE_TRUSTED_AFTER_MS) * BigInt(10_000)
    if (settled && held !== undefined && held.length > 0 && held.every(other => other !== id)) continue
    live.push(`L2: ${p.name} ${p.pid} names it on its command line`)
  }
  // A claude.exe a claim lock was re-owned to (a launch stuck at a dialog, review gap 7): live for that
  // lock's id, and no unknown for any other.
  const holders = lockHolders(probe, table)
  const holdersIds = new Set(holders.map(h => h.pid))
  for (const h of holders) if (h.id === id && !isSelf(h.pid)) live.push(`L6: claude.exe ${h.pid} holds the claim lock on it (a launch that may be stuck at a dialog)`)
  for (const p of probe.procs) {
    if (!isClaude(p)) continue
    // A Claude Code command (claude plugin ..., --version), or a claude.exe it started: no conversation,
    // and no registry entry. L2 above still reads its command line.
    if (underCli(table, p)) continue
    let at: ProcessEntry | undefined = p
    let isAccounted = false
    for (let i = 0; i < 32 && at !== undefined && !isAccounted; i += 1) {
      isAccounted = current.has(at.pid) || holdersIds.has(at.pid)
      at = parentOf(table, at)
    }
    if (!isAccounted) unknown.push(`unknown: claude.exe ${p.pid} isn't in any registry this plugin knows (another config folder, or a version without one)`)
  }
  const transcripts = probe.transcripts.filter(t => t.id === id)
  if (transcripts.length === 0) unknown.push(`unknown: no transcript of ${id} is on this machine`)
  if (transcripts.length > 1) unknown.push(`unknown: ${transcripts.length} project folders hold a transcript of ${id}`)
  // L3 and L5, unless waived: by this very process (its own writes and beats), or by a left record.
  // `self` waives them only when this process is running, by its pid and its start, and its own current
  // registry entry names `id`: a process that moved in place to another conversation since, or one the
  // probe doesn't see, proves nothing about who wrote `id`'s transcript last.
  const waivers: string[] = []
  let waived = false
  const selfHolds = opts.self !== undefined && isSelf(opts.self.pid) && (holds.get(opts.self.pid) ?? []).includes(id)
  if (selfHolds && opts.self !== undefined) waivers.push(`L3 and L5 are not read: ${id} is this process's own conversation (claude.exe ${opts.self.pid})`)
  else if (opts.self !== undefined) {
    waivers.push(
      isSelf(opts.self.pid)
        ? `L3 and L5 are read: this process's own current registry entry (claude.exe ${opts.self.pid}) doesn't name ${id}, so it isn't known to be its own conversation`
        : `L3 and L5 are read: this process (claude.exe ${opts.self.pid}, started ${when(opts.self.created)} UTC) isn't running with that start, so ${id} isn't known to be its own conversation`,
    )
  }
  if (!selfHolds && opts.left === true) {
    const records = (probe.left ?? []).filter(l => l.asked === id)
    const record = records[0]
    if (probe.errors.some(e => e.source === 'left')) waivers.push("left record ignored: the left records can't be read")
    else if (record !== undefined) {
      const why = records.length > 1 ? 'the probe read more than one' : leftRefusal(probe, id, now, record, table, holds, opts.heartbeat)
      if (why === undefined && record.ok) {
        waived = true
        waivers.push(`L3 and L5 waived: it was left cleanly (${record.how}) by claude.exe ${record.pid} ${ago(now - record.at)} ago, and its transcript is untouched since`)
      } else waivers.push(`left record ignored: ${why ?? 'it is not of its shape'}`)
    }
  }
  const readsL3L5 = !selfHolds && !waived
  if (readsL3L5) for (const t of transcripts) if (now - t.mtime < TRANSCRIPT_LIVE_MS) live.push(`L3: its transcript was written ${ago(now - t.mtime)} ago`)
  if (opts.lane === 'unreachable') unknown.push("unknown: the coordinator can't be reached")
  else if (opts.lane?.isLive === true) live.push(`L4: ${opts.lane.why ?? 'the coordinator has its lane live'}`)
  if (readsL3L5 && opts.heartbeat !== undefined && now - opts.heartbeat.at < HEARTBEAT_LIVE_MS) live.push(`L5: its heartbeat is ${ago(now - opts.heartbeat.at)} old`)
  for (const lock of probe.locks) {
    if (lock.id !== id || (lock.ok && opts.mine !== undefined && lock.by === opts.mine) || isStale(lock, table, now)) continue
    live.push(lock.ok ? `L6: a claim lock on it names ${lock.by} (taken ${ago(now - lock.at)} ago)` : "L6: a claim lock on it can't be read and is less than 15 minutes old")
  }
  const verdict = live.length > 0 ? 'live' : unknown.length > 0 ? 'unknown' : 'not-live'
  const record = waived ? (probe.left ?? []).find(l => l.asked === id) : undefined
  const stat = record !== undefined && record.ok ? leftStat(record) : undefined
  return { verdict, evidence: [...live, ...unknown, ...earlier, ...waivers], ...(stat === undefined ? {} : { waived: stat }) }
}

/**
 * What the last look checks a left record's conversation against (\u00a73.4): in place, its transcript's
 * size and time as the record stat-ed them, exactly; on exit, its time no later than the record's
 * `at` plus LEFT_EXIT_FLUSH_MS.
 */
export type LeftStat = { readonly size: number; readonly mtime: number } | { readonly exitAt: number }

/** The last look's check for a left record. */
export const leftStat = (record: Extract<LeftEntry, { ok: true }>): LeftStat =>
  record.how === 'in-place' ? { size: record.transcript.size, mtime: record.transcript.mtime } : { exitAt: record.at }

// ---------------------------------------------------------------------------------------------
// The safe point.

/**
 * One tree the safe point reads for S11: the session's start folder (`start`); a worktree of the same
 * repository the caller named, or the session's own folder when it is one (`named`); or the session's
 * own folder when it is in another repository (`cwd`). Its branch (null when detached, or no
 * repository), its head commit (null when there is none yet), how many files are uncommitted, and the
 * fingerprint of that dirty state (fingerprintOf; null when it can't be read whole).
 */
export type TreeState = {
  readonly path: string
  readonly role: 'start' | 'named' | 'cwd'
  readonly branch: string | null
  readonly head: string | null
  readonly dirty: number
  readonly fingerprint: string | null
}

/**
 * Git's state where the session works: what's in flight in every worktree of its repos (S2), and each
 * tree S11 reads. Unreadable, it holds; `check` names the check a refusal belongs to (S11 for a named
 * tree that isn't a worktree of the start folder's repository; S2 otherwise).
 */
export type GitState =
  | { readonly isReadable: true; readonly markers: readonly string[]; readonly trees: readonly TreeState[] }
  | { readonly isReadable: false; readonly why: string; readonly check?: 'S2' | 'S11' }

/**
 * The start folder's dirty state when the conversation started (S11's baseline): the folder, its
 * fingerprint then, and when it was taken. Its dirt then holds only once the fingerprint has changed.
 */
export type Baseline = { readonly folder: string; readonly fingerprint: string; readonly at: number; readonly usedAt?: number }

export type AgentLike = { readonly status: string; readonly description?: string; readonly type?: string; readonly id?: string }

/** An agent's name as a hold says it: its task's description, else its type, else `an agent`; one line. */
export const agentName = (agent: AgentLike): string => oneLine(agent.description?.trim() ? agent.description.trim() : (agent.type ?? 'an agent'), 120)

/**
 * The subagents that hold (each isBusyAgent), as one clause naming them: `a subagent is still running
 * (Lint)` while each is at its task (AGENT_AT_WORK), else `2 subagents haven't ended (Lint; A teammate)`.
 */
export function agentsHeld(agents: readonly AgentLike[]): string {
  const n = agents.length
  const names = agents.map(agentName).join('; ')
  return agents.every(a => AGENT_AT_WORK.includes(a.status))
    ? `${n === 1 ? 'a subagent is' : `${n} subagents are`} still running (${names})`
    : `${n === 1 ? "a subagent hasn't" : `${n} subagents haven't`} ended (${names})`
}

/**
 * How to clear the subagents among `agents` that hold and won't report on their own (an idle teammate,
 * a status this code doesn't know), each named with its status; undefined when there are none. The hold
 * stands: TaskStop ends one, or the person exits by hand. Whether a reload clears one already gone from
 * `$.agent.list()` is unknown until G2, so it isn't offered.
 */
export function agentsWayOut(agents: readonly AgentLike[]): string | undefined {
  const stuck = agents.filter(a => isBusyAgent(a.status) && !AGENT_AT_WORK.includes(a.status))
  if (stuck.length === 0) return undefined
  const named = stuck.map(a => `${agentName(a)} (${oneLine(a.status, 40)})`)
  return stuck.length === 1
    ? `${named[0]} won't report on its own: stop it with TaskStop, or exit by hand`
    : `${named.join(', ')} won't report on their own: stop each with TaskStop, or exit by hand`
}

export type SafePoint = { readonly verdict: 'clear' | 'hold'; readonly reasons: readonly string[] }

const CHECK: Record<ProcessClass, (p: ProcessEntry) => string> = {
  git: p => `S2: ${p.name} ${p.pid} runs under this session (a git operation in flight)`,
  'heavy-slot': p => `S3: a heavy-slot job (${p.name} ${p.pid}) runs under this session`,
  dev: p => `S4: ${p.name} ${p.pid} under this session is a dev server, Playwright or a debugged browser`,
  build: p => `S6: ${p.name} ${p.pid} under this session is a build, test or lint`,
  shell: p => `S6: ${p.name} ${p.pid} runs under this session (a background job of the Bash, PowerShell or Monitor tool)`,
}

/**
 * Whether the session is at a safe point to end or switch (\u00a74 of the design): `hold` with a reason
 * line per check that stops it, `clear` only when every check could be read and none stops it.
 * - S1: a subagent that hasn't ended (isBusyAgent; one that won't report on its own is named with its
 *   status and how to clear it, agentsWayOut) (`agents`; a string says why they couldn't be read);
 * - S2: a git process under the session, or a git operation in flight in a worktree of its repos;
 * - S3: a heavy slot whose job's Windows pid runs under the session, or a heavy-slot job under it;
 * - S4: a dev server, Playwright or a debugged browser under it;
 * - S6: a build, test or lint under it, and any shell under it: a background job; but the PowerShell tool's parser
 *   at rest (toolParsers), and a shell the probe found gone 300 ms later (READ_SHELL_AGAIN);
 * - S11: uncommitted changes in a tree `git` read: in a named worktree, or the session's own folder,
 *   any (a worker's own tree must be clean); in the start folder, only once its fingerprint differs
 *   from `baseline`, taken when the conversation started (a shared checkout may carry changes that
 *   aren't this session's). With no baseline for that folder, its dirt holds, saying so.
 * `probe` is a string when the probe failed: why.
 */
export function safePoint(probe: Probe | string, git: GitState, agents: readonly AgentLike[] | string, baseline?: Baseline): SafePoint {
  const reasons: string[] = []
  if (typeof agents === 'string') reasons.push(`S1: the session's subagents can't be read (${agents})`)
  else {
    const busy = agents.filter(a => isBusyAgent(a.status))
    const way = agentsWayOut(busy)
    if (busy.length > 0) reasons.push(`S1: ${agentsHeld(busy)}${way === undefined ? '' : `; ${way}`}`)
  }
  if (typeof probe === 'string') reasons.push(`the machine probe failed (${probe}), so what runs under this session is unknown`)
  else {
    const table = byPid(probe)
    if (sessionProcess(probe, table) === undefined) reasons.push("this session's own claude.exe wasn't found above the probe, so what runs under it is unknown")
    else {
      const under = descendants(probe)
      const pids = new Set(under.map(p => p.pid))
      if (probe.errors.some(e => e.source === 'heavy')) reasons.push("S3: the heavy-slot folders can't be read")
      const held = (probe.heavy ?? []).filter(h => h.winpid !== null && pids.has(h.winpid))
      for (const h of held) reasons.push(`S3: this session holds heavy slot ${h.slot} (its job, Windows pid ${h.winpid}, runs under it)`)
      const heldPids = new Set(held.map(h => h.winpid))
      const parsers = toolParsers(probe)
      for (const p of under) {
        if (p.cls === undefined || (p.cls === 'heavy-slot' && heldPids.has(p.pid))) continue
        const parser = parsers.get(p.pid)
        // The PowerShell tool's parser at rest is no job; one shaped like it that still counts says what it likely is.
        if (parser === null) continue
        reasons.push(parser === undefined ? CHECK[p.cls](p) : `S6: ${parserLikely(p, parser)}: ${parserWay(p)}`)
      }
    }
  }
  if (!git.isReadable) reasons.push(git.check === 'S11' ? `S11: ${git.why}` : `S2: git's state can't be read (${git.why})`)
  else {
    for (const marker of git.markers) reasons.push(`S2: ${marker}`)
    for (const tree of git.trees) {
      const why = s11(tree, baseline)
      if (why !== undefined) reasons.push(why)
    }
  }
  return { verdict: reasons.length === 0 ? 'clear' : 'hold', reasons }
}

/** Two folders compared as Windows compares paths: either slash, no trailing one, without regard to case. */
export const sameFolder = (a: string, b: string): boolean => folderKey(a) === folderKey(b)
const folderKey = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

/** Why `tree`'s uncommitted changes hold (S11), or undefined when they don't. */
function s11(tree: TreeState, baseline: Baseline | undefined): string | undefined {
  if (tree.dirty === 0) return undefined
  const files = tree.dirty === 1 ? '1 file is' : `${tree.dirty} files are`
  if (tree.role === 'named') return `S11: ${files} uncommitted in ${tree.path}, dirty, no baseline: a named worktree must be clean (commit or stash them)`
  if (tree.role === 'cwd') return `S11: ${files} uncommitted in ${tree.path}, the folder this session works in, dirty, no baseline: commit or stash them, or the merger's anyway`
  if (baseline === undefined || !sameFolder(baseline.folder, tree.path)) {
    return `S11: ${files} uncommitted in ${tree.path}, the start folder, dirty, no baseline (this conversation started before one was kept, or it can't be read): commit or stash them, or the merger's anyway`
  }
  if (tree.fingerprint === null) return `S11: ${files} uncommitted in ${tree.path}, the start folder, and they can't be read whole to compare with the baseline: commit or stash them, or the merger's anyway`
  if (tree.fingerprint === baseline.fingerprint) return undefined
  return `S11: ${files} uncommitted in ${tree.path}, the start folder, dirty since this conversation started: commit or stash them, or the merger's anyway`
}

/** The files and folders in a git folder that say an operation is in flight. */
const IN_FLIGHT = ['index.lock', 'rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG']

/** Git by fixed argv in `folder`, with a 5-second bound. */
function gitIn($: EngineInterface, folder: string, args: readonly string[]): Promise<ProcessRunResult> {
  return $.process.run(['git', '--no-optional-locks', '-C', folder, ...args], { cwd: folder, timeoutMs: GIT_TIMEOUT_MS })
}

/** The most trees a caller may name besides the start folder. */
export const MAX_TREES = 8

/**
 * The trees a caller named, checked: each an absolute folder without quotes, and a worktree of the
 * same repository as `start`, by `git worktree list --porcelain` there (paths compared with either
 * slash and without regard to case, as Windows does). Anything else is refused, naming the path.
 */
export async function checkTrees($: EngineInterface, start: string, trees: readonly string[]): Promise<{ readonly trees: readonly string[] } | { readonly refusal: string }> {
  if (trees.length === 0) return { trees: [] }
  if (trees.length > MAX_TREES) return { refusal: `${trees.length} trees are named, more than ${MAX_TREES}` }
  for (const tree of trees) if (!isSafeFolder(tree)) return { refusal: `${JSON.stringify(tree)} is not an absolute folder without quotes or control characters` }
  try {
    const run = await gitIn($, start, ['worktree', 'list', '--porcelain'])
    if (run.exitCode !== 0 || run.isStdoutTruncated) return { refusal: `the worktrees of the repository at ${start}, the start folder, can't be listed (git worktree list exited ${run.exitCode}), so no tree can be named` }
    const known = run.stdout
      .split(/\r?\n/)
      .filter(line => line.startsWith('worktree '))
      .map(line => line.slice('worktree '.length).trim())
    const kept: string[] = []
    for (const tree of trees) {
      if (!known.some(path => sameFolder(path, tree))) return { refusal: `${tree} is not a worktree of the repository at ${start}, the start folder` }
      if (!kept.some(path => sameFolder(path, tree))) kept.push(tree)
    }
    return { trees: kept }
  } catch (err) {
    return { refusal: `the worktrees of the repository at ${start} can't be listed: ${err instanceof Error && err.message.trim() !== '' ? err.message.trim() : 'git did not answer'}` }
  }
}

/**
 * The git reads that fingerprint a tree's dirty state: the coordinator's (S5), each with the
 * repository's fsmonitor off, and the diff with no textconv, so that no setting of the repository's
 * own can hide a change from it.
 */
export const FINGERPRINT_READS = {
  status: ['-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '-z', '--untracked-files=all'],
  diff: ['-c', 'core.fsmonitor=false', 'diff', 'HEAD', '--no-ext-diff', '--no-textconv', '--no-color', '--binary'],
  untracked: ['-c', 'core.fsmonitor=false', 'ls-files', '--others', '--exclude-standard', '-z'],
} as const

/** The most untracked files a fingerprint stats; past it, the fingerprint can't be read whole. */
export const MAX_UNTRACKED = 50

/**
 * A tree's dirty state as one hash (SHA-256, hex), as the coordinator's S5 takes it: the porcelain
 * status, the diff against HEAD (binary included), and each untracked file's size and time, joined.
 * A further edit to a file already dirty changes it where the count doesn't. Null when any part can't
 * be read whole (a read that fails, an output past the engine's 4 MiB, more than 50 untracked files).
 * `status`, when given, is the status read already.
 */
export async function fingerprintOf($: EngineInterface, folder: string, status?: string): Promise<string | null> {
  try {
    let statusText = status
    if (statusText === undefined) {
      const run = await gitIn($, folder, FINGERPRINT_READS.status)
      if (run.exitCode !== 0 || run.isStdoutTruncated) return null
      statusText = run.stdout
    }
    const diff = await gitIn($, folder, FINGERPRINT_READS.diff)
    const untracked = await gitIn($, folder, FINGERPRINT_READS.untracked)
    if ([diff, untracked].some(run => run.exitCode !== 0 || run.isStdoutTruncated)) return null
    const names = untracked.stdout.split('\0').filter(name => name !== '')
    if (names.length > MAX_UNTRACKED) return null
    const stats: string[] = []
    for (const name of names) {
      const st = await $.fs.stat(`${folder}\\${name.replace(/\//g, '\\')}`)
      stats.push(`${name}\t${st.size}\t${st.mtimeMs}`)
    }
    const bytes = new TextEncoder().encode([statusText, diff.stdout, ...stats].join('\0\0'))
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

/** How many files a `status --porcelain=v1 -z` names: a rename or a copy carries its origin as one more field. */
export function countStatus(z: string): number {
  const fields = z.split('\0')
  let count = 0
  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i] as string
    if (field.length < 4) continue
    count += 1
    if (/[RC]/.test(field.slice(0, 2))) i += 1
  }
  return count
}

/**
 * One tree's state for S11: its status (porcelain, -z), branch, head and fingerprint. A start folder
 * outside any repository reads clean, with no branch or head; a named tree there, which checkTrees
 * found listed, is a broken worktree, and can't be read (S11). `why` when it can't be read.
 */
async function treeState($: EngineInterface, path: string, role: TreeState['role']): Promise<TreeState | { readonly why: string; readonly check?: 'S11' }> {
  const status = await gitIn($, path, FINGERPRINT_READS.status)
  if (status.exitCode !== 0) {
    if (/not a git repository/i.test(status.stderr)) {
      if (role === 'start') return { path, role, branch: null, head: null, dirty: 0, fingerprint: null }
      const what = role === 'named' ? `${path} is listed as a worktree of the start folder's repository, but git finds no repository there (a broken worktree)` : `git finds no repository in ${path}, the folder this session works in, though it found one a moment before`
      return { why: `${what}, so what it holds can't be read`, check: 'S11' }
    }
    return { why: `git status in ${path} exited ${status.exitCode}` }
  }
  if (status.isStdoutTruncated) return { why: `git status in ${path} printed more than can be read` }
  const branch = await gitIn($, path, ['branch', '--show-current'])
  const head = await gitIn($, path, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  const sha = head.stdout.trim()
  return {
    path,
    role,
    branch: branch.exitCode === 0 && branch.stdout.trim() !== '' ? branch.stdout.trim() : null,
    head: head.exitCode === 0 && /^[0-9a-f]{40}$/.test(sha) ? sha : null,
    dirty: countStatus(status.stdout),
    fingerprint: await fingerprintOf($, path, status.stdout),
  }
}

/**
 * Git's state for the safe point, each read by fixed argv with a 5-second bound:
 * - in every worktree of the repos of `start`, the named `trees` and `folders`, an operation in
 *   flight (S2);
 * - each tree's state for S11 (TreeState): the start folder's when `dirty`, every named tree's, and
 *   `cwd`'s, the session's own folder, always, when it is in another worktree than the start folder's
 *   (its top, by `git rev-parse --show-toplevel`): a worktree of the start folder's repository reads as
 *   named, one of another repository as `cwd`; outside any repository, nothing. A tree named that
 *   isn't a worktree of the start folder's repository makes the state unreadable for S11 (checkTrees);
 *   a named tree that is the start folder reads as named.
 * A folder outside any repo has nothing in flight and nothing dirty. Anything that can't be read
 * makes the state unreadable, which holds.
 */
export async function readGit(
  $: EngineInterface,
  opts: { readonly start: string; readonly trees?: readonly string[]; readonly cwd?: string; readonly folders?: readonly string[]; readonly dirty: boolean },
): Promise<GitState> {
  const git = (folder: string, args: readonly string[]) => gitIn($, folder, args)
  const markers: string[] = []
  const commons = new Set<string>()
  try {
    const checked = await checkTrees($, opts.start, opts.trees ?? [])
    if ('refusal' in checked) return { isReadable: false, why: checked.refusal, check: 'S11' }
    for (const folder of new Set([opts.start, ...checked.trees, ...(opts.folders ?? [])])) {
      const run = await git(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
      if (run.exitCode !== 0) {
        if (/not a git repository/i.test(run.stderr)) continue
        return { isReadable: false, why: `git rev-parse in ${folder} exited ${run.exitCode}` }
      }
      const common = run.stdout.trim()
      if (common === '' || commons.has(common.toLowerCase())) continue
      commons.add(common.toLowerCase())
      const gitDirs = [common]
      if (await $.fs.exists(`${common}/worktrees`)) {
        for (const entry of await $.fs.list(`${common}/worktrees`)) if (entry.kind === 'dir') gitDirs.push(`${common}/worktrees/${entry.name}`)
      }
      for (const dir of gitDirs) {
        const names = new Set((await $.fs.list(dir)).map(entry => entry.name))
        for (const name of IN_FLIGHT) if (names.has(name)) markers.push(`${name} in ${dir}: a git operation is in flight there`)
      }
    }
    const reads: { path: string; role: TreeState['role'] }[] = []
    if (opts.dirty && !checked.trees.some(tree => sameFolder(tree, opts.start))) reads.push({ path: opts.start, role: 'start' })
    for (const tree of checked.trees) reads.push({ path: tree, role: 'named' })
    // The session's own folder: when it is in another worktree than the start folder's, that tree too,
    // named or not. Not model input, so never refused: of another repository, it reads as `cwd`.
    // Outside any repository, nothing, unless it is a worktree the start folder's repository lists (a
    // broken one), which reads as named, and so holds.
    if (opts.cwd !== undefined && !sameFolder(opts.cwd, opts.start)) {
      const own = await git(opts.cwd, ['rev-parse', '--show-toplevel'])
      const outside = own.exitCode !== 0 && /not a git repository/i.test(own.stderr)
      if (own.exitCode !== 0 && !outside) return { isReadable: false, why: `git rev-parse in ${opts.cwd} exited ${own.exitCode}` }
      const top = outside ? opts.cwd : own.stdout.trim().replace(/\//g, '\\')
      const startTop = outside ? undefined : await git(opts.start, ['rev-parse', '--show-toplevel'])
      const isStart = startTop !== undefined && startTop.exitCode === 0 && sameFolder(startTop.stdout.trim(), top)
      if (!isStart && !reads.some(read => sameFolder(read.path, top))) {
        const listed = isSafeFolder(top) && !('refusal' in (await checkTrees($, opts.start, [top])))
        if (listed) reads.push({ path: top, role: 'named' })
        else if (!outside) reads.push({ path: top, role: 'cwd' })
      }
    }
    const trees: TreeState[] = []
    for (const read of reads) {
      const state = await treeState($, read.path, read.role)
      if ('why' in state) return { isReadable: false, why: state.why, ...(state.check === undefined ? {} : { check: state.check }) }
      trees.push(state)
    }
    return { isReadable: true, markers, trees }
  } catch (err) {
    return { isReadable: false, why: err instanceof Error && err.message.trim() !== '' ? err.message.trim() : 'git did not answer' }
  }
}

// ---------------------------------------------------------------------------------------------
// Transports.

/**
 * `fallback`, on a window: why this pane's slot runner wasn't used, when it runs in one. `pane`: the
 * claude wrapper's tab, by its token (a ticket, then /exit; the wrapper resumes it in the same tab).
 */
export type Transport =
  | { readonly transport: 'in-place' }
  | { readonly transport: 'slot'; readonly slot: string; readonly folder: string }
  | { readonly transport: 'pane'; readonly token: string; readonly folder: string }
  | { readonly transport: 'window'; readonly folder: string; readonly fallback?: string }

/** Why a parent that runs claude-slot.ps1 some other way isn't used as a slot. */
export const SLOT_NOT_RECOGNISED =
  "this pane runs claude-slot.ps1 some other way than the slot runner the plugin recognises (Windows PowerShell, or PowerShell 7 at its standard path, with -File and the script's absolute path), so it is no slot"

/** Why a slot runner found under this session isn't used, as the leaving row and the toast say it. */
export const SLOT_NOT_LIVE = "this pane's slot runner doesn't say it reads records at the shipped hash: it was left with Ctrl+C, or it runs an older copy (restart the pane)"

export function slotFallback(slot: SlotParent): string {
  if (slot.sha256 === null) return `slot hash unreadable: ${slot.hashError === undefined ? 'no reason given' : oneLine(slot.hashError, 200)}`
  if (slot.sha256 === SLOT_SCRIPT_SHA256) return SLOT_NOT_LIVE
  return "this pane's claude-slot.ps1 has another SHA-256 than the one shipped (an edited or older copy: copy the shipped script and restart the pane)"
}

/** Whether this pane's slot runner takes a record: the shipped hash on disk, and in the beacon of the process running it. */
export const slotVerified = (slot: SlotParent | null): boolean => slot !== null && slot.sha256 === SLOT_SCRIPT_SHA256 && slot.live === true

/**
 * How conversation `to` comes to this pane, from the probe that judged it (\u00a75.3 of the design):
 * - in place (`/resume`), only when this session's transcript and `to`'s sit in the same project
 *   folder of the same config folder, compared without regard to case;
 * - else in the slot this claude.exe runs under, only when its script has the shipped hash;
 * - else in this tab, by a ticket for the claude wrapper (`pane`: the session's CLAUDE_PANE_TOKEN and
 *   the pane file it names), only when the wrapper's PowerShell is this claude.exe's own parent
 *   (paneFallback), its last look reads the `configCount` config folders the switch reads (paneReads),
 *   and, for a move that turns Remote Control on under a name (`remote`), it passes that name (paneRemote);
 * - else a new window, with `fallback` saying why when this claude.exe runs under a slot runner that
 *   isn't used (slotFallback).
 * The slot, the tab and the window resume `to` in `folder` (its own, from its heartbeat): an absolute
 * folder whose project name is `to`'s project folder, in this session's own config folder.
 */
export function pickTransport(
  probe: Probe,
  from: string,
  to: string,
  folder: string | undefined,
  pane?: { readonly token: string; readonly pane: Pane },
  configCount = 1,
  remote = false,
): Transport | { refusal: string } {
  const own = probe.transcripts.filter(t => t.id === from)
  const target = probe.transcripts.filter(t => t.id === to)
  if (target.length !== 1) return { refusal: `${to} has ${target.length} transcripts on this machine, not one` }
  const there = target[0] as Transcript
  const here = own.length === 1 ? own[0] : undefined
  if (here !== undefined && here.dir === there.dir && sameProject(here.project, there.project)) return { transport: 'in-place' }
  if (there.dir !== 0) return { refusal: `${to} lives in another config folder than this session's, and a switch stays in one` }
  if (folder === undefined) return { refusal: `${to}'s folder isn't known here (it hasn't run with self-switch on this machine), and it lives in another project, so it can't be resumed in this pane` }
  if (!isSafeFolder(folder)) return { refusal: `${to}'s folder (${JSON.stringify(folder)}) is not an absolute folder without quotes or control characters` }
  const name = projectName(folder)
  if (name === undefined || !sameProject(name, there.project)) return { refusal: `${to}'s folder ${folder} is not where its transcript's project is (${there.project})` }
  const slot = probe.slot
  // The slot's id as the probe printed it: a FILETIME through a JavaScript number would not round-trip.
  if (slot !== null && slotVerified(slot)) return { transport: 'slot', slot: slot.id, folder }
  if (pane !== undefined && PANE_TOKEN.test(pane.token) && paneFallback(probe, pane.pane) === undefined && paneReads(pane.pane, configCount) === undefined && (!remote || paneRemote(pane.pane) === undefined)) return { transport: 'pane', token: pane.token, folder }
  if (slot !== null) return { transport: 'window', folder, fallback: slotFallback(slot) }
  if (probe.slotSeen) return { transport: 'window', folder, fallback: SLOT_NOT_RECOGNISED }
  return { transport: 'window', folder }
}

// ---------------------------------------------------------------------------------------------
// Remote Control at a move: whether a restart or a switch turns it on in the process it places, and under
// which name, so it connects under the session's own name from its first connect (launch()'s `remoteControl`).

/** The remote-control command's description while this session is connected, and while it is not, as Claude Code words them (self-remote-control reads the same). */
export const RC_CONNECTED = 'Disconnect Remote Control'
export const RC_NOT_CONNECTED = 'Control this session from your phone or claude.ai/code'

/** This session's Remote Control as a move reads it: connected or not, by the remote-control command's description (`unread` for anything else), and whether the setting for all sessions (`/config remoteControl`, or `remoteControlAtStartup`) turns it on. */
export type RemoteReading = { readonly state: 'connected' | 'not connected' | 'unread'; readonly forAll: boolean }

/** This session's Remote Control, read; never throws: a list that can't be read is `unread`, or the setting off. */
export async function readRemoteControl($: EngineInterface): Promise<RemoteReading> {
  let state: RemoteReading['state'] = 'unread'
  try {
    const command = (await $.command.list()).find(c => c.name === 'remote-control' && c.source === 'builtin')
    state = command?.description === RC_CONNECTED ? 'connected' : command?.description === RC_NOT_CONNECTED ? 'not connected' : 'unread'
  } catch {
    state = 'unread'
  }
  let forAll = false
  try {
    // `/config remoteControl` (read so on 2.1.352); the docs name the setting `remoteControlAtStartup`, read when that row is the one there.
    const rows = await $.config.list()
    const row = rows.find(r => r.key === 'remoteControl') ?? rows.find(r => r.key === 'remoteControlAtStartup')
    forAll = row !== undefined && String(row.value) === 'true'
  } catch {
    forAll = false
  }
  return { state, forAll }
}

/**
 * The name a move's Remote Control may come up under: the session's kept custom title (self-remote-control's
 * `title`, which `--name`, /rename or the app sets), when it is a session name (AREA_NAME), the one shape every
 * place a launch goes takes; else why none. A pure function.
 */
export function remoteTitle(title: unknown): { readonly name: string } | { readonly none: string } {
  if (typeof title !== 'string' || title === '') return { none: 'the session has no kept custom title (self-remote-control keeps the one --name or /rename sets)' }
  if (!AREA_NAME.test(title)) return { none: `the session's title "${oneLine(title, 80)}" is not a session name (lowercase letters, digits and hyphens), which is the one name every place a move goes takes` }
  return { name: title }
}

/**
 * Whether a move turns Remote Control on, under `name`: when this session reads connected now, or the setting for
 * all sessions turns it on in every session; else why not. A pure function.
 */
export function remoteAtMove(name: string, reading: RemoteReading): { readonly name: string } | { readonly none: string } {
  if (reading.state === 'connected' || reading.forAll) return { name }
  return { none: reading.state === 'unread' ? "this session's Remote Control couldn't be read, and the setting for all sessions is off" : 'Remote Control is off in this session, and the setting for all sessions is off' }
}

// ---------------------------------------------------------------------------------------------
// The launcher: launch(), the one function every plugin calls to start a Claude Code process.
//
// launch(input) builds one script, run by powershellCall (the script on standard input), that in one
// run: finds the caller's own claude.exe (and, for a launch that waits for it, checks it is the
// process named); checks what the caller asked for (NOT LIVE right now, a new id); takes the claim lock
// on the conversation; and places the launch:
// - `pane`: a ticket for the claude wrapper's tab, which resumes the conversation in the same tab once
//   the caller's claude has exited (its own checks: the claim, RECHECK); a ticket naming more than one
//   config folder, or a left record's stat, only for a wrapper of pane file version 3, read here;
// - `slot`: a record for a slot runner: this pane's, which resumes it in the same pane once the caller's
//   claude has exited, or an idle one elsewhere, its record written with CreateNew (the runner's own
//   checks: the claim, the project or a new id, RECHECK and the left record, its floor and cap), naming
//   the launcher it runs by LAUNCH_SCRIPT_SHA256;
// - `tab`: a tab in a named window of Windows Terminal (Start-Process of its full path with one quoted string),
//   running the slot runner with -Resume or -Start, -Claim and -Launcher, by the one place and hash it is run from;
// - `window`: a new window. With a name: as the tab, where Windows Terminal is new enough and the slot
//   runner in place; else, or with `true`, Start-Process of the host the launch shell order takes (below):
//   a PowerShell, with -File and the window's own script, written
//   whole for this launch alone at windowScriptPath (the uuid of its claim); that script sets its launch's
//   start signal (windowSignalName), then deletes its file, as it starts, waits for the caller's process
//   when asked, then RECHECKs (and the left record's stat), checks
//   the claim and the folder, checks claude-launch.ps1's SHA-256, and runs it, with every config folder
//   and the stat, so that its own last look is the same, and with -Wrapper: claude-launch.ps1 is the only
//   script that starts claude, the only place that holds the launch environment, and it runs claude
//   through the claude wrapper's verified copy, so the session's later moves come back in this window. It
//   is put in place first, at its hash's own name, which a slot runner runs too, and at the name a person
//   runs; the wrapper's copy beside it at its own hash's name (wrapperScriptPath), never refused on;
// - `auto`: this pane's slot when its runner is verified and takes the folder, else the window, decided
//   in the script (self-restart's choice).
// The launch shell order (SHELLS: pwsh7, powershell, cmd by default; launch-shells.json at launchShellsPath, which
// self-switch's launch_shell writes) is read in the launch's own run, never by its caller, and walked before anything is
// written or claimed. A PowerShell hosts while its own Group Policy execution policy runs an unsigned script file (a
// policy of AllSigned or Restricted would end the window on its error before the script's first line). A tab, a named
// window's tab and a slot's record run the slot runner, which is PowerShell: with no PowerShell of the order usable, a
// tab and a named window are refused `policy`, and a slot's record (or 'auto''s slot, which then goes to its window) is
// when the order names no PowerShell at all. cmd.exe hosts a plain window (a named window's plain fallback, 'auto''s
// window) alone: for a start or a resume of another process (no waitForExit), at its place in the order; for a move that
// replaces its caller (a restart, a switch: waitForExit), only when no PowerShell of the order is usable. Its window is
// `cmd.exe /d /v:off /s /k` of a batch file this launch writes at windowCmdPath (cmdWindowParts, from checked literals
// and claude.exe's path as FIND_CLAUDE finds it; a launch whose folder, state folder or claude path holds `%` never
// takes cmd), whose first act is a start marker (windowBeganPath) the watch takes for the start signal; it sets the
// console's code page to UTF-8, clears LAUNCH_ENV_CLEAR and LAUNCH_ENV_DROP and sets LAUNCH_ENV_SET (and ACCOUNT_SKIP_VAR
// when this run's ACCOUNT_CHECK says the account prompt would show), waits for the caller's process by tasklist when
// asked, checks the claim and the folder, and runs claude.exe with --resume or --session-id, --name and
// --remote-control as asked. What a cmd host can't do: the claude wrapper (a later restart or switch of that session
// opens a new window); a reusable slot (the window stays at a cmd prompt once claude ends, by /k); the last look
// (RECHECK and the left record need .NET: it rests on this launch's look a moment before, and the claim); a first prompt
// (cmd reads % ^ & ! in it: a launch with one never takes cmd, and falls to the next shell of the order that can host it); its own place (the plain window's
// `rect` and `maximized` are PowerShell's). A launch under cmd answers a `host cmd <why>` line (HOST_SAID). With nothing
// in the order able to host the place, the launch is refused `policy`, naming each shell passed over and why, before
// anything is written or claimed, and only where a window would open.
// Remote Control (`remoteControl`) goes to every place, always under a name (a session name): the window
// hands claude-launch.ps1 -RemoteControl <name>; a slot's record carries `rc`, and a tab's line -RemoteControl
// <name>, which the slot runner hands claude-launch.ps1; the claude wrapper's ticket carries `rc`, which the
// wrapper of pane file version 4 passes as --remote-control <name> beside its --resume, and a tab of an older
// one is refused `pane` for it. A plain window (`{ window: true }`, or placed: `{ window: { rect?, maximized? } }`)
// alone takes a first prompt's file (`promptFile`), handed to claude-launch.ps1 as -PromptFile: the prompt by its
// file's path, never its text, which no command line of the launch's carries (Windows Terminal's splits at `;`).
// A launch of another process (no waitForExit) must ask for the floor, and for the input idle or name the
// person's go that waives it (InputWaiver); each check asked for is read in this same run, right before the
// claim and the record: never a probe a moment before.
// It answers `launched <transport> <label> [<pid>]`, or `refused <code> <why>` (a lock it took given
// back first), and `claim <by>` once the lock is taken. Nothing is written after a failed check.
//
// The threat model (N9): a window hashes claude-launch.ps1 and then runs it by its path, a gap of
// milliseconds. A writer who can use it is the same OS user (T20), who can as well edit the unpinned
// claude-wrapper.ps1 in the same folder, which the person's profile dot-sources, or run claude itself.
// The hash stops a stale or edited copy, and names per version stop two versions of the plugins
// trading one file: not that user. So a slot record's `launcher` names a file, it doesn't authorise one:
// that same user can plant claude-launch-<its own digits>.ps1 and name it, or leave a high version for Enter.
// The window's claude wrapper (claude-launch.ps1 -Wrapper) adds no trust past that: it is never the
// person's unpinned claude-wrapper.ps1, but the copy this release carries (WRAPPER_SCRIPT_TEXT), put at
// wrapperScriptPath as the launcher is, and pinned inside claude-launch.ps1's own pinned text
// ($WrapperSha256 = WRAPPER_SCRIPT_SHA256), which reads its bytes once, hashes them, and defines the
// function from those same bytes: no gap at all between the check and the run. Execution policy is not
// asked for it (a script block made from text), as -ExecutionPolicy Bypass already stands for the
// launcher's: the pin is the stronger check. It runs at the window's own level, beside claude.exe, which
// the window runs from %USERPROFILE%\.local\bin unpinned. What it adds is the same tab for later moves:
// a pane file naming the window's PowerShell, and a ticket it reads by the same checks as in a tab (the
// claim, RECHECK, the left record), with the same caps as in a tab: 30 resumes within any hour, never a
// fourth within 30 seconds. Hosted (-Hosted, which only the window's script passes), its pane file says
// so: that is no power, and a -Wrapper run by hand is a profile's, as before.
// The window's own script (windowScriptPath) is a file too: the launch writes it whole under another name
// and moves it to the name its claim's uuid gives, then starts the window with -File, which reads it, and
// the window deletes it before its first check. Unlike claude-launch.ps1, which is pinned and hashed again
// right before it runs, this file is unpinned and unchecked between the write and the read (the window's
// start: estimated under a second, longer under an antivirus; not measured), and it is the code that makes
// the window's later checks, the launcher's hash among them. That is not the same gap, and it is acceptable:
// only the same OS user (or an administrator) can write there, and that user could as well replace the
// unpinned claude.exe the window runs. The same holds when the session is elevated: its window runs
// elevated, a file the same user's ordinary processes can write, as it runs claude.exe. It is made per
// launch, so there is nothing to pin. Its per-launch values (the id, the claim, the pid, the folders) are in
// it as checked literals, as they were on the command line. It was a self-unpacking -EncodedCommand (GZip,
// base64, [scriptblock]::Create) before, which an antivirus hooked into AMSI blocks as malicious content
// before a line of it runs; the script itself on the command line, as -EncodedCommand, is past Windows'
// 32,767 characters. The launch
// answers `launched` only once the window set its start signal (windowSignalName, its first line) within
// WINDOW_START_MS: a window that ended without setting it, or hadn't set it by then (and was ended), is
// refused `place`, so the caller's session goes on. The
// launch deletes the file itself then, when Start-Process fails and when it withdraws a window it placed
// late; one left behind all the same (by a window killed by someone else first, or by a launch its caller's
// timeout killed between its write and its watch's end) is deleted by a later launch once it is older than a
// stale claim.

/** A launch's answer: `launched <transport> <label> [<pid>]`. */
export const LAUNCH_ANSWER = /^launched (pane|slot|window|tab) ([A-Za-z0-9_.:-]{1,80})(?: (\d{1,10}))?\s*$/m

/** A launch's refusal: `refused <code> <why>`. */
export const LAUNCH_REFUSED = /^refused ([a-z]{1,20}) (.{1,1000}?)\s*$/m

/** The line naming the claim a launch took: `claim <by>`. */
export const CLAIMED = /^claim ((?:slot|launch):[0-9a-f-]{1,40})\s*$/m

/** The line a launch adds when it found this pane's slot runner but opened a window: why. */
export const FALLBACK = /^fallback (.{1,1000}?)\s*$/m

/** The line a tab's launch adds when its tab places its own window (#91): placed, unplaced (its pane says why), or unconfirmed (no word by the bound), and why. */
export const PLACE_SAID = /^place (placed|unplaced|unconfirmed)(?: (.{1,300}?))?\s*$/m

/** What a tab's launch said of its window's place (PLACE_SAID). */
export type PlaceSaid = { readonly said: 'placed' | 'unplaced' | 'unconfirmed'; readonly why?: string }

/** The line a window's launch adds when cmd hosts the window (the launch shell order's), and why, for a caller to relay. */
export const HOST_SAID = /^host (cmd) (.{1,1000}?)\s*$/m

/** What a window's launch said of its host when it isn't PowerShell (HOST_SAID). */
export type HostSaid = { readonly shell: 'cmd'; readonly why: string }

/**
 * Where a launch goes, in the order a caller tries them (the coordinating note, \u00a72):
 * - `{ pane: { token } }`: the caller's own tab, through the claude wrapper's ticket;
 * - `{ slot: id }`: a slot runner, by its id (`<pid>-<created>`): the caller's own pane's, for a launch
 *   that replaces its caller; else an idle one elsewhere;
 * - `{ tab: { window, title, pos?, size?, maximized? } }`: a tab in that named window, running the slot runner, under this launch's own claim;
 * - `{ window: { name, pos?, size?, maximized? } }`: a new named window, as the tab, where Windows Terminal can;
 * - `{ window: true }`: a new window, running claude-launch.ps1;
 * - `{ window: { rect?, maximized? } }`: that new window, which places itself (PlainPlace, windowPlaceLines);
 * - `'auto'`: this pane's slot when its runner is verified and takes the folder, else the window, unplaced.
 * The pane and 'auto' are for a launch that replaces its caller (`waitForExit`).
 */
export type LaunchWhere =
  | { readonly pane: { readonly token: string } }
  | { readonly slot: string }
  | { readonly tab: WtTab }
  | { readonly window: true | WtWindow | PlainPlace }
  | 'auto'

/** A window by placement: its name, and where it opens when it isn't there yet (`maximized`: wt's -M). */
export type WtWindow = { readonly name: string; readonly pos?: readonly [number, number]; readonly size?: readonly [number, number]; readonly maximized?: true }

/**
 * A tab by placement: the named window it goes in, its label, and where that window opens when it isn't there yet:
 * wt's `pos`, `size` and `maximized`, or `rect` (#91, a grid window's), alone, which wt can't give (it sizes a window
 * in cells): the tab's slot runner places its own window there (-Place, PLACE_CS) when that window holds its console
 * alone, so only the first tab of a new window moves it; a tab joining a window open already places nothing.
 */
export type WtTab = { readonly window: string; readonly title: string; readonly pos?: readonly [number, number]; readonly size?: readonly [number, number]; readonly maximized?: true; readonly rect?: PixelRect }

/** A rectangle in virtual-screen pixels, as SetWindowPos takes a window's: left, top, width, height. */
export type PixelRect = readonly [number, number, number, number]

/**
 * The plain window's place, which its own script sets (windowPlaceLines): `rect`, its window's rectangle, brought
 * onto the work area of the monitor that holds most of it (clampToMonitors); `maximized`, maximized, on the monitor
 * that holds `rect` when both are given. At least one. A window object with no name in placement.json.
 * Not built: `rect: "same"` (a session reading its own window's rectangle), a `rect` for a named window of layout[],
 * launch or restart (a grid window's is built, #91: the first tab of a new window places it, WtTab.rect), a place per
 * call from a tool's input, full screen and focus mode.
 */
export type PlainPlace = { readonly rect?: PixelRect; readonly maximized?: true }

/** A rect's bounds: x and y within 32768, as `pos`; a width and a height that still show a terminal, up to 32768. */
export const RECT_LIMITS = { coordinate: 32768, minWidth: 320, minHeight: 200, max: 32768 } as const

/** Whether `value` is a PixelRect within RECT_LIMITS: four whole numbers. */
export function isRect(value: unknown): value is PixelRect {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(n => typeof n === 'number' && Number.isInteger(n))) return false
  const [x, y, width, height] = value as number[]
  return Math.abs(x as number) <= RECT_LIMITS.coordinate && Math.abs(y as number) <= RECT_LIMITS.coordinate && (width as number) >= RECT_LIMITS.minWidth && (width as number) <= RECT_LIMITS.max && (height as number) >= RECT_LIMITS.minHeight && (height as number) <= RECT_LIMITS.max
}

/** Whether a place is the plain window (unplaced, or placed by its own script), not a named one, a tab, a slot or a ticket. */
export const isPlainWindow = (where: LaunchWhere): boolean => where !== 'auto' && 'window' in where && (where.window === true || !('name' in where.window))

/**
 * The checks the launch script makes in the same run as it places the launch:
 * - `live`: NOT LIVE now (RECHECK, and the left record's stat when given), for a launch that doesn't
 *   wait for its caller, which must ask for it; one that waits takes its last look after the wait;
 * - `fresh`: a start's id is new on this machine: no transcript in any config folder, no registry file
 *   and no command line names it. Required for a start;
 * - `floor`: free memory of at least max(6 GB, 4 GB + the largest session's private bytes), no heavy-slot
 *   waiter, fewer heavy slots busy than heavy-slot's cap, and the sessions under the cap, as floorOk reads them. Required of
 *   a launch of another process;
 * - `input`: the input check (PM2, inputVerdict): the machine's input idle for at least INPUT_QUIET_MS (5 s), or else
 *   no key event while the keyboard is listened to for KEY_SAMPLE_MS (3 s); a reading or a listen that
 *   fails refuses. The mouse, the wheel and clicks never refuse once it listens. Required
 *   of a launch of another process: `true`, or a waiver (InputWaiver) that names the person's go for this
 *   launch, which its caller checked at its source. One that replaces its caller may ask (a replacing
 *   fresh's window, PM6), and takes no waiver.
 */
export type LaunchChecks = { readonly live?: boolean; readonly fresh?: boolean; readonly floor?: boolean; readonly input?: true | InputWaiver }

/**
 * The input idle waived for one launch of another process (`checks.input`): the person's own go for it, which the
 * caller checked at its source before it asked, named by a plain label (INPUT_WAIVER_LABEL) for the caller's log.
 * The launch script then leaves out the input check (the idle's read, the keyboard's listen and their refusals), and nothing else: memory, heavy-slot,
 * the cap, NOT LIVE or a new id, the slot's checks and the claim are made as ever. The label never reaches the
 * script. This code never judges a go: it can't tell one from a forgery, so a caller without the person's go
 * asks for `true`.
 */
export type InputWaiver = { readonly waivedBy: string }

/** An input waiver's label: a lowercase letter, then lowercase letters, digits, `:`, `_` or `-`; 80 at most. */
export const INPUT_WAIVER_LABEL = /^[a-z][a-z0-9:_-]{0,79}$/

/** `checks.input` checked: `true`, or a waiver of exactly `{ waivedBy }` with a label of INPUT_WAIVER_LABEL's shape. Throws otherwise. */
function checkInputCheck(value: unknown): void {
  if (value === true) return
  const keys = isRecord(value) ? Object.keys(value) : []
  if (!isRecord(value) || keys.length !== 1 || keys[0] !== 'waivedBy' || typeof value.waivedBy !== 'string' || !INPUT_WAIVER_LABEL.test(value.waivedBy)) {
    throw new Error(`checks.input is true, or a waiver { waivedBy } naming the person's go as a plain label (INPUT_WAIVER_LABEL): ${JSON.stringify(value)}`)
  }
}

/** A launch: what is started, where, under which claim, after which checks. */
export type LaunchInput = {
  /** Windows PowerShell by its known path: powershellPath(SystemRoot). */
  readonly powershell: string
  /** Resume a conversation (`--resume <id>`), or start a new one (`--session-id <id>`). */
  readonly kind: 'resume' | 'start'
  readonly id: string
  /** The session's name (AREA_NAME), `--name <name>`: a start's, required; a resume's, optional (without it, the conversation keeps its own title). */
  readonly name?: string
  /** A prompt bar color (COLORS): the launch leaves it at colorPath, by the id, for self-color to set at the session's start. */
  readonly color?: LaunchColor
  /** The conversation's own folder: an absolute folder without quotes, control characters or `;`. */
  readonly folder: string
  /** The claimant the claim lock names: `launch:<uuid>` (a window, a pane), or `slot:<id>` (that slot). */
  readonly claim: string
  /** The config folders the checks read: 1 to 8. */
  readonly configDirs: readonly string[]
  /** stateFolder(%LOCALAPPDATA%). */
  readonly stateDir: string
  readonly where: LaunchWhere
  readonly checks?: LaunchChecks
  /** A left record's stat: the last look, wherever it is taken, refuses when the transcript changed since (\u00a73.4). */
  readonly left?: LeftStat
  /** The cap `checks.floor` holds the sessions to, named by the caller (placement.json's limits.maxSessions, else LIMITS_DEFAULT's): required with it. */
  readonly maxSessions?: number
  /** The folder holding heavy-slot.sh's .gate-lock folders; null: this machine has none. Required with `checks.floor`: left out, it would skip the rule without a word. */
  readonly heavySlotRoot?: string | null
  /** The caller's own claude.exe, which the pane, the slot or the window waits for before it resumes. */
  readonly waitForExit?: ProcessRef
  /** The pane's ticket's time: the caller's clock, now. */
  readonly now?: number
  /**
   * The last moment the launch may be placed (ms since the epoch): the caller's clock plus a margin
   * under its own timeout on the run. Past it, the script takes no claim and places nothing; and when
   * it finds itself past it, or its claim no longer its own, once it has placed the launch, it takes
   * the launch back (the ticket or the record written over as withdrawn, the claim given back), so a
   * run the caller gave up on never leaves a launch in place behind the caller's own withdrawal.
   */
  readonly deadline?: number
  /** Who launches, as a refusal names it: self-restart, self-switch, coordinator. */
  readonly tool?: string
  /**
   * A named window (`{ window: WtWindow }`) refuses for want of Windows Terminal (`wt`) or the slot
   * runner (`slotscript`), as a tab does, rather than opening a plain window in its stead: set when a
   * later place, a hosted window's own ticket (paneAfter), keeps the session better than a new window.
   */
  readonly noPlainFallback?: boolean
  /**
   * Remote Control at launch, under a name from its first connect: a session name (AREA_NAME), or `true` for the
   * launch's own `name` (`true` without one throws). At every place: the window passes claude-launch.ps1 -RemoteControl
   * <name>; a slot's record carries `rc` and a tab's line -RemoteControl <name>, for the slot runner to pass on;
   * the claude wrapper's ticket carries `rc`, which a wrapper of pane file version PANE_VERSION passes as
   * --remote-control <name> (the launch refuses `pane` for an older one).
   */
  readonly remoteControl?: true | string
  /**
   * A first prompt (claude-launch.ps1 -PromptFile): the path of a UTF-8 file whose text claude gets once, as
   * its first prompt. A path of launchFolderFault's shape (absolute, no quote, control character or `;`): it
   * travels as a path, never the text. The launch reads it before the claim, by claude-launch.ps1's own checks
   * (PROMPT_CHECK), and refuses (`prompt`), saying why, what the window would refuse, and a window the launch shell
   * order gives to cmd (cmd would read % ^ & ! in the prompt). Only with a plain window, placed or not: the claude
   * wrapper's ticket, a slot's record and a tab's line carry none.
   */
  readonly promptFile?: string
  /**
   * A first prompt's text, for a tab alone (#91, launch_sessions): the launch writes it whole to a file of its own
   * (promptPath, by its claim's uuid), reads it back by claude-launch.ps1's own checks (PROMPT_CHECK) as Windows
   * PowerShell will hand it on (a tab's slot runner runs in it), and refuses (`prompt`) before the claim what the tab
   * would refuse; the tab's line says -Prompt, and the runner builds the file's path from its own -Claim. The text is on
   * no wt or PowerShell command line: the launch script carries it on standard input, as a single-quoted literal, and the
   * file from there. claude-launch.ps1 gives it to claude after `--`, as -PromptFile does, so it is in claude.exe's
   * command line, which any process of the same user can read. Checked first by promptTextFault. Never with
   * `promptFile`, which is a plain window's.
   */
  readonly prompt?: string
}

/** A prompt's length past which claude-launch.ps1 refuses it (its command line stays under Windows' 32,767). */
export const PROMPT_MAX_CHARS = 15_000

/**
 * Why claude-launch.ps1 would refuse `text` as a first prompt, as far as text alone can tell (its Read-Prompt, which the
 * launch runs on the file too, decides): not text; over PROMPT_MAX_CHARS; a control character but tab, CR and LF, or a
 * byte order mark; empty or only spaces and line breaks; starting with / or !, which claude reads as a command; one bare
 * word, which claude runs as one of its own commands when it names one. Undefined when none of these.
 */
export function promptTextFault(text: unknown): string | undefined {
  if (typeof text !== 'string') return 'is not text'
  if (text.length > PROMPT_MAX_CHARS) return `holds ${text.length} characters, over the ${PROMPT_MAX_CHARS} a prompt may hold`
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufeff]/.test(text)) return 'holds a control character or a byte order mark (a prompt may hold tabs and line breaks, and no other)'
  const lead = text.trimStart()
  if (lead === '') return 'is empty, or holds only spaces and line breaks'
  if (lead.startsWith('/') || lead.startsWith('!')) return `starts with ${lead.charAt(0)}, which claude reads at its prompt as a command, not as a prompt`
  if (/^[A-Za-z0-9_-]+$/.test(text)) return 'is one bare word, which claude runs as one of its own commands when it names one: add a second word or a full stop'
  return undefined
}

/** Whether a place after the `n`th of `legs` is a tab's ticket: a named window there refuses rather than opening a plain one (noPlainFallback). */
export const paneAfter = (legs: readonly LaunchWhere[], n: number): boolean => legs.slice(n + 1).some(leg => typeof leg === 'object' && 'pane' in leg)

/**
 * The place a caller tries next, by its index in `legs`, once the `n`th was refused with `code`; undefined:
 * none, the refusal stands. For want of Windows Terminal or the slot runner (`wt`, `slotscript`), or a launch
 * that couldn't be built (`build`): the next place. For nothing in the launch shell order able to host the place
 * (`policy`: no PowerShell in it usable here, a Group Policy execution policy of AllSigned or Restricted stopping
 * the script file each would run, and cmd not able to host that place): the next place that is this tab's ticket, a
 * plain window or 'auto'. The claude wrapper of the ticket runs claude.exe itself (`& $exe --resume`) inside the
 * PowerShell already running, never a script file; a plain window, and 'auto''s window, may run under cmd where the
 * order names it (the launcher's comment says when). A tab, a named window and a slot's record run the slot runner,
 * which is PowerShell, so the same order stops them too: passed over. Any other refusal stands.
 */
export function placeAfter(legs: readonly LaunchWhere[], n: number, code: string | undefined): number | undefined {
  if (code === 'wt' || code === 'slotscript' || code === 'build') return n + 1 < legs.length ? n + 1 : undefined
  if (code !== 'policy') return undefined
  const next = legs.findIndex((leg, at) => at > n && (leg === 'auto' || 'pane' in leg || isPlainWindow(leg)))
  return next === -1 ? undefined : next
}

/** A launch's answer, read from the launch script's output. */
export type LaunchAnswer =
  | { readonly launched: { readonly transport: 'pane' | 'slot' | 'window' | 'tab'; readonly label: string; readonly pid?: number }; readonly claim?: string; readonly fallback?: string; readonly place?: PlaceSaid; readonly host?: HostSaid }
  | { readonly refused: { readonly code: string; readonly why: string }; readonly claim?: string }
  | { readonly error: string; readonly claim?: string }

/** The launch script's answer: launched, refused, or neither (`error`); with the claim it took, if it printed one. */
export function parseLaunch(stdout: string): LaunchAnswer {
  const claim = CLAIMED.exec(stdout)?.[1]
  const withClaim = claim === undefined ? {} : { claim }
  const refused = LAUNCH_REFUSED.exec(stdout)
  if (refused !== null) return { refused: { code: refused[1] as string, why: oneLine(refused[2] as string, 1000) }, ...withClaim }
  const launched = LAUNCH_ANSWER.exec(stdout)
  if (launched === null) return { error: 'the launch script printed no answer', ...withClaim }
  const fallback = FALLBACK.exec(stdout)?.[1]
  const place = PLACE_SAID.exec(stdout)
  const host = HOST_SAID.exec(stdout)
  return {
    launched: { transport: launched[1] as 'pane' | 'slot' | 'window' | 'tab', label: launched[2] as string, ...(launched[3] === undefined ? {} : { pid: Number(launched[3]) }) },
    ...withClaim,
    ...(fallback === undefined ? {} : { fallback: oneLine(fallback, 1000) }),
    ...(place === null ? {} : { place: { said: place[1] as PlaceSaid['said'], ...(place[2] === undefined ? {} : { why: oneLine(place[2], 300) }) } }),
    ...(host === null ? {} : { host: { shell: 'cmd' as const, why: oneLine(host[2] as string, 1000) } }),
  }
}

/**
 * How a caller runs a launch: a timeout of LAUNCH_RUN_MS on its `$.process.run`, and a deadline
 * LAUNCH_DEADLINE_MS after its clock's now, 10 s under it: a script that hasn't placed the launch by
 * then places nothing, and one that finds itself past it once placed takes it back. So a run the
 * caller gave up on (and took back, by its own withdrawal) can't leave a launch in place after.
 */
export const LAUNCH_RUN_MS = 30_000
export const LAUNCH_DEADLINE_MS = 20_000

/**
 * The input check's share of a launch's time: the keyboard's listen (KEY_SAMPLE_MS) and the one compile of its C#
 * (INPUT_CS, an estimate of 2 s). A launch that makes the check (`checks.input: true`) gets this much more of both its
 * deadline and its caller's run (inputCheckMs), so the check never eats into the time the rest of the launch had, and
 * the run stays 10 s past the deadline. A launch the person's go waived makes no check, and gets none.
 */
export const INPUT_CHECK_MS = KEY_SAMPLE_MS + 2_000

/** What a launch with these checks adds to LAUNCH_DEADLINE_MS and LAUNCH_RUN_MS: INPUT_CHECK_MS when it makes the input check, else 0. */
export const inputCheckMs = (checks: LaunchChecks | undefined): number => (checks?.input === true ? INPUT_CHECK_MS : 0)

/**
 * How long a launch watches a plain window it started, 100 ms at a time, for its start signal, which its
 * script's first line sets (windowSignalName), before it answers `launched` (reviews SW-M-2, WF-M-1, WF-M-2).
 * One rule, with no "placed anyway": a window that ended without setting it never ran its first line (an
 * antivirus, a Group Policy execution policy, an interpreter that failed to start), and one that hasn't set it
 * by this bound is ended (watchWindowStart); either way the launch is refused `place`, its claim given back,
 * and the caller's session goes on. Decided on principle, open to the owner's revision: a refusal that leaves
 * the session running is recoverable, a dead window after the caller exits is not.
 * 8 s is an estimate, not a measurement: a healthy window sets its signal at its first line, estimated to come
 * well within 8 s of its start in either PowerShell, so the bound costs it nothing; a machine slower than that
 * gets the refusal, and trying again is reasonable.
 * The sums, for a caller's run of LAUNCH_RUN_MS (30 s) with a deadline LAUNCH_DEADLINE_MS (20 s) after its
 * clock's now (each INPUT_CHECK_MS more for a launch that makes the input check, so the two stay 10 s apart): nothing is claimed past the deadline, so the window starts at about the deadline at the latest;
 * the watch ends at this bound or at the deadline, whichever comes first (a window that began after the
 * deadline would be withdrawn as late in any case); ending a window that hadn't begun waits at most 2 s for
 * it to go. So such a run ends by about the deadline + 2 s = 22 s, 8 s inside LAUNCH_RUN_MS. That sum assumes
 * the work between the deadline's check and Start-Process (the sweep, the file's write and move, the event,
 * the process's start) is fast: an antivirus scanning the new file or the new process can push it later, and
 * the run is then still bounded by its caller's timeout, which takes back a run it gave up on. A launch with
 * no deadline watches for this bound alone: at most 8 + 2 = 10 s past its Start-Process.
 */
export const WINDOW_START_MS = 8000

/** How long after a launch that failed its caller takes it back once more: a run killed at its timeout may have been writing still. */
export const LAUNCH_RETRY_MS = 3000

/** A session's name at a launch (`--name`), a lane's name in lanes.json: lowercase letters, digits and hyphens. */
export const AREA_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/

/** Windows PowerShell by its known path, as powershellPath(SystemRoot) gives it. */
const POWERSHELL_PATH = /^[A-Za-z]:\\[A-Za-z0-9_ -]{1,64}\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/

/** A caller's name in a refusal. */
const TOOL_NAME = /^[a-z][a-z0-9-]{0,30}$/

/** A file's SHA-256 by .NET, never Get-FileHash; $null when it isn't there or is over 64 KB. */
export const GET_SHA256 = [
  'function Get-Sha256($path) {',
  '  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $null }',
  '  if ([IO.FileInfo]::new($path).Length -gt 65536) { return $null }',
  '  $hasher = [Security.Cryptography.SHA256]::Create()',
  '  try { return [BitConverter]::ToString($hasher.ComputeHash([IO.File]::ReadAllBytes($path))).Replace("-", "").ToLowerInvariant() } finally { $hasher.Dispose() }',
  '}',
]

/**
 * Puts claude-launch.ps1 in place at its own name (launchScriptPath: no other version writes it) when it
 * is missing or has another SHA-256 than `$sha` (an edited copy): the copy the launch carries (`$b64`,
 * LAUNCH_SCRIPT_TEXT's bytes) written whole under another name in the same folder (CreateNew), checked,
 * then moved over the file there ([IO.File]::Replace, or Move when there is none), and read back.
 * Returns $null when the file at `$path` has `$sha` (already, or now), else why not; a write another
 * launch of the same version made meanwhile counts. Needs Get-Sha256.
 */
export const INSTALL_LAUNCHER = [
  'function Install-Launcher($path, $b64, $sha) {',
  '  if ((Get-Sha256 $path) -ceq $sha) { return $null }',
  '  $tmp = $path + "." + [guid]::NewGuid().ToString("N") + ".tmp"',
  '  $why = $null',
  '  try {',
  '    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))',
  '    $bytes = [Convert]::FromBase64String($b64)',
  '    $stream = [IO.File]::Open($tmp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)',
  '    try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }',
  '    if ((Get-Sha256 $tmp) -cne $sha) { $why = "the copy this plugin carries does not have the SHA-256 it pins" }',
  '    elseif (Test-Path -LiteralPath $path -PathType Leaf) { [IO.File]::Replace($tmp, $path, [NullString]::Value) }',
  '    else { [IO.File]::Move($tmp, $path) }',
  '  } catch { $why = "it could not be written there (" + $_.Exception.Message + ")" }',
  '  finally { try { if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) } } catch { } }',
  '  if ((Get-Sha256 $path) -ceq $sha) { return $null }',
  '  if ($null -eq $why) { $why = "it was written, but reads back with another SHA-256" }',
  '  return $why',
  '}',
]

/**
 * Keeps the copy for use by hand (`$hand`, launchHandPath) at the highest version any launch carries:
 * when it is missing, has no `# claude-launch version <n>` line, or says less than `$version`, the
 * installed script at `$from` (just checked by its hash) is copied there whole: a new file under another
 * name (CreateNew), the old one deleted, the new one moved in. Never [IO.File]::Replace, which would keep
 * a downloaded file's mark (Zone.Identifier) on the copy. One of the same or a higher version is left as
 * it is, so plugins of two versions never trade it back and forth. It never refuses a launch: whatever
 * goes wrong here, the window runs its own hashed copy all the same.
 */
export const INSTALL_HAND_COPY = [
  'function Install-HandCopy($hand, $from, $version) {',
  '  try {',
  '    $have = -1',
  '    if (Test-Path -LiteralPath $hand -PathType Leaf) {',
  '      $have = 0',
  String.raw`      if ([IO.FileInfo]::new($hand).Length -le 65536 -and [IO.File]::ReadAllText($hand) -cmatch '(?m)^# claude-launch version (\d{1,6})\r?$') { $have = [int]$Matches[1] }`,
  '    }',
  '    if ($have -ge $version) { return }',
  '    $tmp = $hand + "." + [guid]::NewGuid().ToString("N") + ".tmp"',
  '    try {',
  '      $bytes = [IO.File]::ReadAllBytes($from)',
  '      $stream = [IO.File]::Open($tmp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)',
  '      try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }',
  '      if ($have -ge 0) { [IO.File]::Delete($hand) }',
  '      [IO.File]::Move($tmp, $hand)',
  '    } finally { if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) } }',
  '  } catch { }',
  '}',
]

/**
 * The caller's claude.exe: the nearest above this script, then the top of its unbroken run of
 * claude.exe parents, so a helper process of the session's own is never taken for it. `$up` ends as
 * that claude.exe's own parent: the slot runner, when it runs in one. Needs `$table` and Get-Parent.
 */
const FIND_SESSION = [
  '$session = $null',
  '$up = $null',
  '$at = $table[[int]$PID]',
  'for ($i = 0; $i -lt 8 -and $null -ne $at; $i++) {',
  '  $at = Get-Parent $at',
  "  if ($null -ne $at -and $at.Name -eq 'claude.exe') { $session = $at; break }",
  '}',
  'if ($null -ne $session) {',
  '  for ($i = 0; $i -lt 8; $i++) {',
  '    $up = Get-Parent $session',
  "    if ($null -eq $up -or $up.Name -ne 'claude.exe') { break }",
  '    $session = $up',
  '  }',
  '}',
]

/**
 * A left record's last look (\u00a73.4), after RECHECK found nothing: `$live` says why when conversation
 * `$id`'s transcript, found anew in `$configDirs`, isn't one file, or changed since the record: in
 * place, its size or time differs; on exit, it was written after `exitAt` + LEFT_EXIT_FLUSH_MS. The
 * numbers are checked here before they are spliced in.
 */
export function leftRecheck(left: LeftStat): string[] {
  const stat =
    'size' in left
      ? (() => {
          if (!isCount(left.size) || !isCount(left.mtime)) throw new Error("a left record's stat is not a size and a time")
          return `$leftSize = ${left.size}; $leftMtime = ${left.mtime}; $leftExitAt = $null`
        })()
      : (() => {
          if (!isCount(left.exitAt)) throw new Error("a left record's exit time is not a time")
          return `$leftSize = $null; $leftMtime = $null; $leftExitAt = ${left.exitAt}`
        })()
  return [stat, ...LEFT_RECHECK]
}

/**
 * The left record's last look itself, the same lines in the launch's window and in the claude wrapper
 * (which reads `$leftSize`, `$leftMtime` and `$leftExitAt` off its ticket, checked as whole numbers):
 * after RECHECK found nothing, `$live` says why when conversation `$id`'s transcript, found anew in
 * `$configDirs`, isn't one file, or changed since the record: in place (`$leftSize`), its size or time
 * differs; on exit (`$leftExitAt`), it was written after it + LEFT_EXIT_FLUSH_MS.
 */
export const LEFT_RECHECK = [
  'if ($null -eq $live) {',
  '  $seen = @(foreach ($dir in $configDirs) { $projects = Join-Path $dir "projects"; if (Test-Path -LiteralPath $projects -PathType Container) { foreach ($d in @(Get-ChildItem -LiteralPath $projects -Directory -Force)) { $tx = Join-Path $d.FullName ($id + ".jsonl"); if (Test-Path -LiteralPath $tx -PathType Leaf) { Get-Item -LiteralPath $tx -Force } } } })',
  '  if ($seen.Count -ne 1) { $live = "its transcript is not one file on this machine now (" + $seen.Count + " found), so whether it changed since it was left is unknown" }',
  `  elseif ($null -ne $leftExitAt) { if (([DateTimeOffset]$seen[0].LastWriteTimeUtc).ToUnixTimeMilliseconds() -gt ([long]$leftExitAt + ${LEFT_EXIT_FLUSH_MS})) { $live = "its transcript was written after it was left (another process may have resumed it)" } }`,
  '  elseif ([long]$seen[0].Length -ne [long]$leftSize -or ([DateTimeOffset]$seen[0].LastWriteTimeUtc).ToUnixTimeMilliseconds() -ne [long]$leftMtime) { $live = "its transcript changed since it was left (another process may have resumed it)" }',
  '}',
]

/** A prompt file's cap on disk, and its text's: escaped by the C runtime's rules, at most 2n + 2 = 30,002 characters, so claude's whole command line stays under Windows' 32,767. */
export const PROMPT_BYTES = 65536
export const PROMPT_CHARS = 15000

/**
 * A first prompt's checks (#63), the same lines in claude-launch.ps1 (its step 1, by hand and in a window) and
 * in a launch's own run before the claim (`promptFile`), so the two can't drift: `Read-Prompt $path $as51`
 * reads the file once, as strict UTF-8 text, never runs it, and answers `@{ why; arg }`. `why` says what is
 * wrong, to follow the file's path in a sentence; else `arg` is the prompt as one argument, built by the C
 * runtime's quoting rules, and, with `$as51` (it goes through Windows PowerShell 5.1's call operator), handed
 * to 5.1 without its outer quotes where 5.1's own would go around it. `Get-PromptExeFault $exe` says why a
 * prompt can't go to that claude: only an .exe gets its argument as built, a .cmd or .bat runs through
 * cmd.exe, which reads % & | < > ^ in it. Needs nothing else.
 */
export const PROMPT_CHECK = [
  'function Test-Quoted51($text) {',
  '  $quoted = $false',
  '  foreach ($c in $text.ToCharArray()) {',
  `    if ($c -eq [char]'"') { $quoted = -not $quoted }`,
  '    elseif ([char]::IsWhiteSpace($c) -and -not $quoted) { return $true }',
  '  }',
  '  return $false',
  '}',
  'function Read-Prompt($path, $as51) {',
  '  $why = $null',
  '  $prompt = $null',
  '  $arg = $null',
  "  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { $why = 'is not a file that is there' }",
  '  else {',
  '    try {',
  '      $raw = $null',
  `      if ([IO.FileInfo]::new($path).Length -le ${PROMPT_BYTES}) { $raw = [IO.File]::ReadAllBytes($path) }`,
  `      if ($null -eq $raw -or $raw.Length -gt ${PROMPT_BYTES}) { $why = 'is larger than 64 KB' }`,
  "      elseif ($raw.Length -ge 2 -and (($raw[0] -eq 0xff -and $raw[1] -eq 0xfe) -or ($raw[0] -eq 0xfe -and $raw[1] -eq 0xff))) { $why = 'is UTF-16 text (as Windows PowerShell 5.1''s > and Out-File write it): save it as UTF-8' }",
  '      else { $prompt = [Text.UTF8Encoding]::new($false, $true).GetString($raw) }',
  "    } catch { if ($_.Exception -is [Text.DecoderFallbackException] -or $_.Exception.InnerException -is [Text.DecoderFallbackException]) { $why = 'is not UTF-8 text: save it as UTF-8' } else { $why = 'could not be read (' + $_.Exception.Message + ')' } }",
  '  }',
  '  if ($null -eq $why) {',
  '    # A byte order mark at the start says the file is UTF-8, and is no part of the prompt: compared as a character, since',
  "    # .NET Framework's StartsWith compares by culture, where U+FEFF is ignored and so starts every text. A second one is refused below.",
  '    if ($prompt.Length -gt 0 -and $prompt[0] -eq [char]0xfeff) { $prompt = $prompt.Substring(1) }',
  '    $lead = $prompt.TrimStart()',
  String.raw`    $odd = [regex]::Match($prompt, '[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ufeff]')`,
  "    if ($lead.Length -eq 0) { $why = 'is empty, or holds only spaces and line breaks' }",
  `    elseif ($prompt.Length -gt ${PROMPT_CHARS}) { $why = 'holds ' + $prompt.Length + ' characters, over the ${PROMPT_CHARS} a prompt may hold' }`,
  "    elseif ($odd.Success) { $why = 'holds U+' + ([int][char]$odd.Value).ToString('X4') + ', a control character or a second byte order mark (a prompt may hold tabs and line breaks, and no other)' }",
  "    elseif ($lead[0] -eq [char]'/' -or $lead[0] -eq [char]'!') { $why = 'starts with ' + $lead[0] + ', which claude reads at its prompt as a command (/ a slash command, ! a shell command), not as a prompt' }",
  String.raw`    elseif ($prompt -cmatch '^[A-Za-z0-9_-]+\z') { $why = 'is one bare word, which claude runs as one of its own commands when it names one (claude update, claude help): add a second word or a full stop' }`,
  '  }',
  '  if ($null -eq $why) {',
  String.raw`    $arg = '"' + (($prompt -replace '(\\*)"', '$1$1\"') -replace '(\\+)\z', '$1$1') + '"'`,
  '    if ($as51 -and (Test-Quoted51 $arg)) {',
  '      $inner = $arg.Substring(1, $arg.Length - 2)',
  '      if (Test-Quoted51 $inner) { $arg = $inner }',
  "      else { $arg = $null; $why = 'can''t be handed to claude whole by Windows PowerShell 5.1: every whitespace character in it (a space, a tab, a line break, a no-break space) comes after an odd number of double quotes (\"), and 5.1 would split it. Add or remove one double quote before its first space or line break, or run it under PowerShell 7 (pwsh)' }",
  '    }',
  '  }',
  '  return @{ why = $why; arg = $arg }',
  '}',
  'function Get-PromptExeFault($exe) {',
  "  if ([IO.Path]::GetExtension([string]$exe) -ieq '.exe') { return $null }",
  "  return 'goes to claude.exe alone, and the claude found here is ' + $exe + ', which Windows runs through cmd.exe, where % & | < > ^ in a prompt are commands of its own. Install Claude Code''s native build (claude install), which puts claude.exe in %USERPROFILE%\\.local\\bin'",
  '}',
]

/** claude-launch.ps1's exit code for a first prompt it refused (PROMPT_CHECK, or its path's shape), with `$ClaudeLaunchPromptRefused` saying why in the same process: never the last look's 2. */
export const PROMPT_REFUSED_EXIT = 4

/**
 * The claude claude-launch.ps1 runs, and the claude wrapper with it: %USERPROFILE%\.local\bin\claude.exe when it
 * is there, else the first claude application on PATH; `$exe`, or $null. The same lines in the script's step 3 and
 * in a launch's own run before the claim, for a first prompt (Get-PromptExeFault).
 */
export const FIND_CLAUDE = [
  '$exe = $null',
  'if ($env:USERPROFILE) {',
  String.raw`  $pinned = Join-Path $env:USERPROFILE '.local\bin\claude.exe'`,
  '  if (Test-Path -LiteralPath $pinned -PathType Leaf) { $exe = $pinned }',
  '}',
  'if ($null -eq $exe) {',
  "  $found = @(Get-Command -Name 'claude' -CommandType Application -ErrorAction SilentlyContinue)",
  '  if ($found.Count -gt 0) { $exe = $found[0].Source }',
  '}',
]

/**
 * A start's id is new on this machine: no transcript of it in any config folder's projects, no
 * registry file names it anywhere in its text, and no process but this script names it on its command
 * line. `$fresh` says why it isn't; a registry file that can't be read refuses too. Needs `$table`
 * (with command lines), `$configDirs` and `$id`.
 */
const FRESH_CHECK = [
  '$fresh = $null',
  'foreach ($dir in $configDirs) {',
  '  $projects = Join-Path $dir "projects"',
  '  if ($null -eq $fresh -and (Test-Path -LiteralPath $projects -PathType Container)) { foreach ($d in @(Get-ChildItem -LiteralPath $projects -Directory -Force)) { if (Test-Path -LiteralPath (Join-Path $d.FullName ($id + ".jsonl")) -PathType Leaf) { $fresh = "a transcript of it is already in the projects of " + $dir } } }',
  '  $reg = Join-Path $dir "sessions"',
  '  if ($null -eq $fresh -and (Test-Path -LiteralPath $reg -PathType Container)) { foreach ($f in @(Get-ChildItem -LiteralPath $reg -Filter "*.json" -File -Force)) { $text = $null; try { $text = [IO.File]::ReadAllText($f.FullName) } catch { $fresh = "the registry file " + $f.Name + " can not be read" }; if ($null -ne $text -and $text.IndexOf($id, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $fresh = "the registry file " + $f.Name + " names it" } } }',
  '}',
  'if ($null -eq $fresh) { foreach ($p in $table.Values) { if ($p.ProcessId -ne $PID -and "$($p.CommandLine)".IndexOf($id, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $fresh = "process " + $p.ProcessId + " names it on its command line" } } }',
]

/**
 * Gives back the claim lock this run took: read through a handle that keeps every writer out, and
 * deleted while it is held, only when it still names `$by`. A reader that has it open without sharing
 * delete makes the delete fail: tried twice more, 250 ms apart, as releaseScript does; then it is left, to
 * go stale. It never throws, so what its caller says next is said. Needs `$claimPath` and `$by`.
 */
export const RELEASE_CLAIM = [
  'function Release-Claim {',
  "  try { $stream = [IO.File]::Open($claimPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'Read, Delete') } catch { return }",
  '  try {',
  '    $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8, $true, 4096, $true)',
  '    $text = $reader.ReadToEnd()',
  '    $reader.Dispose()',
  '    $lock = $null',
  '    try { $lock = $text | ConvertFrom-Json } catch { $lock = $null }',
  '    if ($null -ne $lock -and $lock.by -ceq $by) {',
  '      for ($try = 0; $try -lt 3; $try++) {',
  '        if ($try -gt 0) { Start-Sleep -Milliseconds 250 }',
  '        try { [IO.File]::Delete($claimPath); break } catch { }',
  '      }',
  '    }',
  '  } catch { } finally { $stream.Dispose() }',
  '}',
]

/** Writes `$text` to `$final` whole: a temporary file beside it, then a move or a replace. */
const WRITE_WHOLE = [
  '$temp = $final + "." + [guid]::NewGuid().ToString() + ".tmp"',
  '[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($final))',
  '[IO.File]::WriteAllText($temp, $text)',
  // No backup file: [NullString]::Value, since PowerShell passes $null to a .NET string as "", which Replace refuses.
  'try { if ([IO.File]::Exists($final)) { [IO.File]::Replace($temp, $final, [NullString]::Value) } else { [IO.File]::Move($temp, $final) } }',
  'catch { [IO.File]::Delete($temp); throw }',
]

/**
 * One element of wt's argument string, by Windows' quoting rules (CommandLineToArgvW): wrapped in double
 * quotes when it holds a space. Throws on an empty one, one holding a double quote (it would end its
 * quotes), a semicolon (wt reads it as the next command, wherever it stands) or a percent sign (wt
 * expands it), and on a quoted one ending in a backslash, which would escape the closing quote.
 */
export function wtArgument(element: string): string {
  if (element === '' || /[";%]/.test(element)) throw new Error(`an argument for Windows Terminal is empty, or holds a double quote, a semicolon or a percent sign: ${JSON.stringify(element)}`)
  if (!/\s/.test(element)) return element
  if (element.endsWith('\\')) throw new Error(`an argument with a space ends in a backslash: ${JSON.stringify(element)}`)
  return `"${element}"`
}

/** A folder as wt's -d takes it: no trailing backslash, which would escape a closing quote; a drive's root keeps its own. */
export const wtFolder = (folder: string): string => (folder.length > 3 ? folder.replace(/\\+$/, '') : folder)

/**
 * What a tab's slot runner is opened to do. A start or a resume may carry `place` (#91: -Place, its own window's
 * rectangle, which it sets when that window holds its console alone, then says so to its launch), `prompt` (-Prompt:
 * its launch wrote a first prompt to promptPath for its claim, which the runner hands to claude-launch.ps1) and
 * `remoteControl` (-RemoteControl <name>: Remote Control on under that session name, which the runner hands on too).
 */
export type TabRun =
  | { readonly idle: true }
  | { readonly start: string; readonly name: string; readonly claim: string; readonly configDirs?: readonly string[]; readonly place?: PixelRect; readonly prompt?: true; readonly remoteControl?: string }
  | { readonly resume: string; readonly name?: string; readonly claim: string; readonly waitFor?: ProcessRef; readonly configDirs?: readonly string[]; readonly left?: LeftStat; readonly place?: PixelRect; readonly prompt?: true; readonly remoteControl?: string }

/**
 * A rect as the slot runner's -Place takes it: `r<x>,<y>,<width>,<height>`, checked by isRect first. The leading `r`
 * keeps a negative x from starting the value with a hyphen, which PowerShell's -File reads as a parameter's name
 * (from memory: its page was not read for this).
 */
export function placeArgument(rect: PixelRect): string {
  if (!isRect(rect)) throw new Error(`not a rect: ${JSON.stringify(rect)}`)
  return `r${rect[0]},${rect[1]},${rect[2]},${rect[3]}`
}

/**
 * The one string wt.exe is given for a tab (Start-Process's -ArgumentList, which joins an array with
 * spaces and quotes nothing): the window by name, its place when it isn't there yet (`-M`, maximized, then
 * `--pos` and `--size`: wt ignores all three for a window that is there already, #5's table), `nt` with the
 * title and the folder, `--`, then the tab's PowerShell (`powershell`: PowerShell 7 at its standard path, PWSH_PATH,
 * or Windows PowerShell by its known path; any other refused) running the slot script from its one place, and what
 * the tab is opened to do, each value pattern-checked, with the launcher it runs by this release's pin. Nothing else:
 * no prompt, no assignment, no permission flag. `-M` is `--maximized`, "Launches the terminal maximized"
 * (https://learn.microsoft.com/en-us/windows/terminal/command-line-arguments); with `--pos`, maximized on the monitor
 * that holds that point (measured in #5 on Windows Terminal 1.24, two monitors). The line is wtTabParts' head, the
 * PowerShell as one wt argument (wtArgument), and its tail: a launch script builds it the same way (wtTabLines), from
 * the PowerShell its interpreter rule chose.
 */
export function wtTabLine(input: WtTabInput & { readonly powershell: string }): string {
  if (!POWERSHELL_PATH.test(input.powershell) && !PWSH_PATH.test(input.powershell)) throw new Error(`not PowerShell 7 at its standard path, or Windows PowerShell by its known path: ${JSON.stringify(input.powershell)}`)
  const parts = wtTabParts(input)
  return `${parts.head} ${wtArgument(input.powershell)} ${parts.tail}`
}

/** What a tab's line is built from, but its PowerShell (wtTabLine). */
export type WtTabInput = { readonly stateDir: string; readonly window: string; readonly title: string; readonly pos?: readonly [number, number]; readonly size?: readonly [number, number]; readonly maximized?: true; readonly folder: string; readonly run: TabRun }

/**
 * A tab's line (wtTabLine) on either side of its PowerShell: `head`, the window, its place, `nt`, the title, the
 * folder and `--`; `tail`, the slot script and what the tab is opened to do. Each element checked and quoted as
 * wtArgument does; throws on anything that isn't what it must be.
 */
export function wtTabParts(input: WtTabInput): { readonly head: string; readonly tail: string } {
  if (!isWindowName(input.window)) throw new Error(`not a window Windows Terminal takes by name: ${JSON.stringify(input.window)}`)
  if (!TAB_LABEL.test(input.title)) throw new Error(`not a tab's label: ${JSON.stringify(input.title)}`)
  for (const [what, path] of [['the folder', input.folder], ['the state folder', input.stateDir]] as const) {
    const fault = wtFolderFault(path)
    if (fault !== undefined) throw new Error(`${what} ${JSON.stringify(path)} ${fault}, so it never reaches Windows Terminal`)
  }
  const place = (pair: readonly [number, number] | undefined, flag: string, ok: (a: number, b: number) => boolean): string[] => {
    if (pair === undefined) return []
    if (!ok(pair[0], pair[1])) throw new Error(`not a ${flag.slice(2)}: ${JSON.stringify(pair)}`)
    return [flag, `${pair[0]},${pair[1]}`]
  }
  const run = input.run
  const dirs = 'idle' in run || run.configDirs === undefined ? [] : run.configDirs
  for (const dir of dirs) {
    const fault = wtFolderFault(dir)
    if (fault !== undefined) throw new Error(`a config folder ${JSON.stringify(dir)} ${fault}, so it never reaches Windows Terminal`)
  }
  const named = dirs.length === 0 ? [] : ['-ConfigDirs', dirs.map(wtFolder).join('|')]
  // Per launch, never of the conversation: a later launch that takes the lock over turns this tab away.
  const claim = (by: string): string[] => {
    if (!LAUNCH_CLAIM.test(by)) throw new Error(`a tab's claim is a launch's own: ${JSON.stringify(by)}`)
    return ['-Claim', by]
  }
  let doing: string[]
  // #91: its own window's place and its first prompt, each after the launcher, only when asked; then Remote Control's name.
  const extra = (r: { readonly place?: PixelRect; readonly prompt?: true; readonly remoteControl?: string }): string[] => {
    if (r.prompt !== undefined && r.prompt !== true) throw new Error('a tab\'s prompt is true or left out')
    if (r.remoteControl !== undefined && !AREA_NAME.test(r.remoteControl)) throw new Error(`a tab's Remote Control name is a session name: ${JSON.stringify(r.remoteControl)}`)
    return [...(r.place === undefined ? [] : ['-Place', placeArgument(r.place)]), ...(r.prompt === true ? ['-Prompt'] : []), ...(r.remoteControl === undefined ? [] : ['-RemoteControl', r.remoteControl])]
  }
  if ('idle' in run) doing = ['-Idle']
  else if ('start' in run) {
    if (!SESSION_ID.test(run.start) || !AREA_NAME.test(run.name)) throw new Error('a tab starts a session id under a session name')
    doing = ['-Start', run.start, '-Name', run.name, ...named, ...claim(run.claim), '-Launcher', LAUNCH_SCRIPT_SHA256, ...extra(run)]
  } else {
    if (!SESSION_ID.test(run.resume)) throw new Error('a tab resumes a session id')
    if (run.name !== undefined && !AREA_NAME.test(run.name)) throw new Error("a resume's name is a session name")
    const waits = run.waitFor === undefined ? [] : ['-WaitFor', `${run.waitFor.pid}-${run.waitFor.created}`]
    const left = run.left === undefined ? [] : 'size' in run.left ? ['-LeftSize', String(run.left.size), '-LeftMtime', String(run.left.mtime)] : ['-LeftExitAt', String(run.left.exitAt)]
    doing = ['-Resume', run.resume, ...(run.name === undefined ? [] : ['-Name', run.name]), ...waits, ...named, ...left, ...claim(run.claim), '-Launcher', LAUNCH_SCRIPT_SHA256, ...extra(run)]
  }
  if (input.maximized !== undefined && input.maximized !== true) throw new Error(`maximized is true or left out: ${JSON.stringify(input.maximized)}`)
  // A window placed by its first tab takes wt's place of no other kind: one place, set one way.
  if (!('idle' in run) && run.place !== undefined && (input.pos !== undefined || input.size !== undefined || input.maximized !== undefined)) throw new Error("a tab that places its own window (-Place) takes no pos, size or maximized for wt")
  const head = [
    '-w',
    input.window,
    ...(input.maximized === true ? ['-M'] : []),
    ...place(input.pos, '--pos', (x, y) => isPos(x) && isPos(y)),
    ...place(input.size, '--size', isSize),
    'nt',
    '--title',
    input.title,
    '--suppressApplicationTitle',
    '-d',
    wtFolder(input.folder),
    '--',
  ]
  const tail = [
    '-NoExit',
    '-NoProfile',
    '-ExecutionPolicy',
    'RemoteSigned',
    '-File',
    slotScriptPath(input.stateDir),
    ...doing,
  ]
  return { head: head.map(wtArgument).join(' '), tail: tail.map(wtArgument).join(' ') }
}

/**
 * A tab's line in a launch script (`$wtLine`): wtTabParts' head, the PowerShell the interpreter rule chose
 * (`$windowShell`: Windows PowerShell by its known path, checked here, or PWSH_RULE's path, checked there) as one wt
 * argument, quoted as wtArgument quotes it (neither path can hold a quote, a semicolon or a percent sign, and each ends
 * in .exe), and the tail. wtTabLine with that PowerShell, built where the choice is made.
 */
export const wtTabLines = (parts: { readonly head: string; readonly tail: string }): string[] => [
  String.raw`$wtShell = $(if ($windowShell -match '\s') { [char]34 + $windowShell + [char]34 } else { $windowShell })`,
  `$wtLine = ${literal(parts.head)} + ' ' + $wtShell + ' ' + ${literal(parts.tail)}`,
]

/** A launch's input, checked; throws on anything that isn't what it must be, so nothing else is spliced in. */
function checkLaunch(input: LaunchInput) {
  if (!POWERSHELL_PATH.test(input.powershell)) throw new Error(`not Windows PowerShell by its known path: ${JSON.stringify(input.powershell)}`)
  const id = checkId(input.id)
  const folderWhy = launchFolderFault(input.folder)
  if (folderWhy !== undefined) throw new Error(launchFolderSaid(input.folder, folderWhy))
  const folder = checkFolder('the folder', input.folder)
  const state = checkFolder('the state folder', input.stateDir)
  if (input.configDirs.length < 1 || input.configDirs.length > 8) throw new Error('a launch reads 1 to 8 config folders')
  const configDirs = input.configDirs.map(dir => checkFolder('a config folder', dir))
  if (!CLAIM_BY.test(input.claim)) throw new Error(`not a claimant: ${JSON.stringify(input.claim)}`)
  const tool = input.tool ?? 'claude-self-tools'
  if (!TOOL_NAME.test(tool)) throw new Error(`not a tool's name: ${JSON.stringify(tool)}`)
  const checks = input.checks ?? {}
  const where = input.where
  const waitFor = input.waitForExit
  if (waitFor !== undefined && (!isPid(waitFor.pid) || !isTicks(waitFor.created))) throw new Error('the process to wait for is not a pid and a time as a string')
  if (checks.live === true && waitFor !== undefined) throw new Error('a launch that waits for its caller takes its last look after the wait, not now')
  // A launch of another process adds a process, in a pane or a window the person may be typing in: it asks for the
  // input idle, or names the person's go that waives it (InputWaiver); it never leaves it out.
  if (waitFor === undefined && (checks.floor !== true || checks.input === undefined)) throw new Error('a launch of another process checks the floor and the input idle (checks.floor, checks.input)')
  if (checks.input !== undefined) checkInputCheck(checks.input)
  if (waitFor !== undefined && checks.input !== undefined && checks.input !== true) throw new Error('an input waiver is for a launch of another process: one that replaces its caller has no input idle of its own to waive')
  if (waitFor === undefined && input.kind === 'resume' && checks.live !== true) throw new Error('a resume that waits for nothing checks NOT LIVE now (checks.live)')
  if (checks.floor === true && (input.heavySlotRoot === undefined || input.maxSessions === undefined)) throw new Error('a floor names its heavy-slot folder (null: this machine has none) and its cap: heavySlotRoot, maxSessions')
  const maxSessions = input.maxSessions ?? LIMITS_DEFAULT.maxSessions
  if (!isCount(maxSessions, 40) || maxSessions < 1) throw new Error(`the cap is not a whole number from 1 to 40: ${JSON.stringify(input.maxSessions)}`)
  const heavyRoot = input.heavySlotRoot === undefined || input.heavySlotRoot === null ? undefined : checkFolder('the heavy-slot folder', input.heavySlotRoot)
  if (input.kind === 'start') {
    if (typeof input.name !== 'string' || !AREA_NAME.test(input.name)) throw new Error(`a start's name is not a session name: ${JSON.stringify(input.name)}`)
    if (checks.fresh !== true) throw new Error('a start checks that its id is new (checks.fresh)')
    if (where === 'auto' || (typeof where === 'object' && 'pane' in where)) throw new Error("a start goes to a slot, a tab or a window: the claude wrapper's ticket and 'auto' resume")
    if (typeof where === 'object' && waitFor !== undefined && ('tab' in where || ('window' in where && !isPlainWindow(where)))) throw new Error('a start in a tab waits for nothing: only a resume in one does')
    if (input.left !== undefined) throw new Error('a left record is a resumed conversation\'s')
  } else if (input.kind === 'resume') {
    // A resume's name goes beside --resume (--name), measured on 2.1.352: the prompt box and the terminal title take it
    // over the title the conversation carries. Optional: without one, the conversation keeps its own.
    if (input.name !== undefined && (typeof input.name !== 'string' || !AREA_NAME.test(input.name))) throw new Error(`a resume's name is not a session name: ${JSON.stringify(input.name)}`)
    if (checks.fresh === true) throw new Error('a resume is not of a new id')
  } else throw new Error(`not a launch's kind: ${JSON.stringify(input.kind)}`)
  // Remote Control's name from the first connect, at every place: a session name, or the launch's own `name` for `true`.
  const remoteControl = input.remoteControl
  if (remoteControl !== undefined && remoteControl !== true && (typeof remoteControl !== 'string' || !AREA_NAME.test(remoteControl))) throw new Error(`Remote Control at launch is true or a session name: ${JSON.stringify(remoteControl)}`)
  if (remoteControl === true && input.name === undefined) throw new Error('Remote Control at launch is `true` only with the launch\'s own `name`, which it comes up under: give the name, or Remote Control\'s own')
  const rcName = remoteControl === undefined ? undefined : remoteControl === true ? (input.name as string) : remoteControl
  // A prompt bar color for self-color to set at the session's start: one /color takes.
  if (input.color !== undefined && !(COLORS as readonly string[]).includes(input.color)) throw new Error(`a launch's color is one /color takes (${COLORS.join(', ')}): ${JSON.stringify(input.color)}`)
  let label: string | undefined
  let ticket: string | undefined
  /** The string wt.exe is given, for a tab or a named window, on either side of its PowerShell (wtTabParts). */
  let wtParts: { readonly head: string; readonly tail: string } | undefined
  /** The tab's stamp, for a tab or a named window. */
  let stamp: { readonly window: string; readonly tab: string } | undefined
  // #91: a tab's own window's place (a grid window's rect) and its first prompt ride on its line; and Remote Control's name.
  const tabExtra = (place?: PixelRect): { place?: PixelRect; prompt?: true; remoteControl?: string } => ({ ...(place === undefined ? {} : { place }), ...(input.prompt === undefined ? {} : { prompt: true as const }), ...(rcName === undefined ? {} : { remoteControl: rcName }) })
  const tabRun = (place?: PixelRect): TabRun =>
    input.kind === 'start'
      ? { start: id, name: input.name as string, claim: input.claim, configDirs, ...tabExtra(place) }
      : { resume: id, ...(input.name === undefined ? {} : { name: input.name }), claim: input.claim, ...(waitFor === undefined ? {} : { waitFor }), configDirs, ...(input.left === undefined ? {} : { left: input.left }), ...tabExtra(place) }
  const tabOf = (tab: WtTab): { readonly head: string; readonly tail: string } => {
    if (!LAUNCH_CLAIM.test(input.claim)) throw new Error("a tab's or a named window's slot runner takes only a launch's own claim, launch:<uuid>")
    if (tab.rect !== undefined && !isRect(tab.rect)) throw new Error(`a tab's window's rect is not four whole numbers [x, y, width, height] in RECT_LIMITS: ${JSON.stringify(tab.rect)}`)
    return wtTabParts({ stateDir: state, window: tab.window, title: tab.title, ...(tab.pos === undefined ? {} : { pos: tab.pos }), ...(tab.size === undefined ? {} : { size: tab.size }), ...(tab.maximized === undefined ? {} : { maximized: tab.maximized }), folder, run: tabRun(tab.rect) })
  }
  /** The plain window's place, checked again here (readPlacement checked it): only checked numbers reach its script. */
  let place: PlainPlace | undefined
  if (where === 'auto') {
    if (waitFor === undefined) throw new Error("'auto' is for a launch that replaces its caller (waitForExit)")
    if (!input.claim.startsWith('launch:')) throw new Error("'auto' names a launch's claim; the slot's is its own")
  } else if ('tab' in where) {
    wtParts = tabOf(where.tab)
    stamp = { window: where.tab.window, tab: where.tab.title }
    label = where.tab.window
  } else if ('pane' in where) {
    if (waitFor === undefined) throw new Error('the pane is for a launch that replaces its caller (waitForExit)')
    if (!input.claim.startsWith('launch:')) throw new Error("the pane's ticket names a launch's claim")
    if (typeof input.now !== 'number') throw new Error("the pane's ticket needs the time")
    // The ticket names every config folder this launch reads, and the left record's stat when there is
    // one: the wrapper's last look (pane file version 3 and later) reads them all, and checks the transcript.
    // And Remote Control's name, which the wrapper of pane file version PANE_VERSION passes beside --resume; and the
    // session's name, which the current wrapper passes as --name (an older one resumes without it).
    ticket = paneTicket({ token: where.pane.token, resume: id, by: input.claim, dir: folder, at: input.now, configDirs, ...(input.left === undefined ? {} : { left: input.left }), ...(rcName === undefined ? {} : { rc: rcName }), ...(input.name === undefined ? {} : { name: input.name }) })
    label = where.pane.token
  } else if ('slot' in where) {
    idPath(state, 'slotRecord', where.slot)
    label = where.slot
    if (input.claim !== `slot:${where.slot}`) throw new Error("a slot's launch names that slot's claim")
  } else if ('window' in where) {
    if (!input.claim.startsWith('launch:')) throw new Error("a window names a launch's claim")
    if (where.window !== true && 'name' in where.window) {
      const named = where.window
      // A named window's rect is not built: a tab in it places it ({ tab: { window, title, rect } }, #91).
      if ('rect' in named) throw new Error('a named window takes no rect (not built): a tab in it takes one, { tab: { window, title, rect } }')
      wtParts = tabOf({ window: named.name, title: input.name ?? `resume-${id.slice(0, 8)}`, ...(named.pos === undefined ? {} : { pos: named.pos }), ...(named.size === undefined ? {} : { size: named.size }), ...(named.maximized === undefined ? {} : { maximized: named.maximized }) })
      stamp = { window: named.name, tab: input.name ?? `resume-${id.slice(0, 8)}` }
      label = named.name
    } else if (where.window !== true) place = checkPlainPlace(where.window)
  } else throw new Error('not a place to launch to')
  if (input.left !== undefined) leftRecheck(input.left)
  if (input.deadline !== undefined && !isCount(input.deadline)) throw new Error('the deadline is not a time')
  if (input.noPlainFallback !== undefined && typeof input.noPlainFallback !== 'boolean') throw new Error('noPlainFallback is true or false')
  const promptFile = input.promptFile
  if (promptFile !== undefined) {
    const fault = launchFolderFault(promptFile)
    if (fault !== undefined) throw new Error(`the prompt file ${JSON.stringify(promptFile)} ${fault}, so a launch never takes it: it takes an absolute path with no quote, control character, semicolon, < > | ? * or /, and no '.' or '..' part`)
  }
  // Only a plain window runs claude-launch.ps1 itself with a prompt's file: the wrapper's ticket, a slot's record and a tab's line carry none.
  if (promptFile !== undefined && !isPlainWindow(where)) throw new Error("a first prompt's file at launch goes to a plain window ({ window: true }) alone, placed or not: the claude wrapper's ticket, a slot's record and a tab's line carry none (a tab takes a prompt's text, `prompt`)")
  // #91: a first prompt's text goes to a tab alone, which its launch writes to a file of its own; never with a file of the caller's.
  const prompt = input.prompt
  if (prompt !== undefined) {
    if (typeof where !== 'object' || !('tab' in where)) throw new Error("a first prompt's text (`prompt`) goes to a tab alone: a plain window takes a file (`promptFile`)")
    if (promptFile !== undefined) throw new Error('a launch takes a prompt as text or as a file, not both')
    const fault = promptTextFault(prompt)
    if (fault !== undefined) throw new Error(`the first prompt ${fault}`)
  }
  /** A tab's own window's place (#91): the first tab of a new window sets it, and the launch waits for its word. */
  const tabPlace = typeof where === 'object' && 'tab' in where ? where.tab.rect : undefined
  return { id, folder, state, configDirs, tool, checks, where, waitFor, label, ticket, wtParts, stamp, maxSessions, heavyRoot, deadline: input.deadline, remoteControl: rcName, promptFile, place, prompt, tabPlace, color: input.color }
}

/** A plain window's place, checked: a rect within RECT_LIMITS, maximized true, at least one, nothing else. Throws otherwise. */
function checkPlainPlace(value: PlainPlace): PlainPlace {
  if (!isRecord(value)) throw new Error('the plain window\'s place is not an object')
  for (const key of Object.keys(value)) if (key !== 'rect' && key !== 'maximized') throw new Error(`the plain window's place has an unknown key ${key}: it takes rect and maximized (pos and size are a named window's)`)
  if (value.rect !== undefined && !isRect(value.rect)) throw new Error(`the plain window's rect is not four whole numbers [x, y, width, height] in RECT_LIMITS: ${JSON.stringify(value.rect)}`)
  if (value.maximized !== undefined && value.maximized !== true) throw new Error(`the plain window's maximized is true or left out: ${JSON.stringify(value.maximized)}`)
  if (value.rect === undefined && value.maximized === undefined) throw new Error("the plain window's place names neither a rect nor maximized")
  return { ...(value.rect === undefined ? {} : { rect: [value.rect[0], value.rect[1], value.rect[2], value.rect[3]] as const }), ...(value.maximized === undefined ? {} : { maximized: true as const }) }
}

/**
 * The floor, in the launch script's own run (`checks.floor`), by floorOk's rules and in its order: free
 * memory of at least max(6 GB, 4 GB + the largest session's private bytes; 2 GB when none could be read),
 * read through Win32; no heavy-slot waiter, fewer heavy slots busy than heavy-slot's cap (none at a cap of 0), read from heavy-slot's folders; the
 * sessions under the cap. Anything it can't read refuses. Needs `$table` (with PrivatePageCount),
 * Get-Parent, Get-Cli, and the `Refuse` function.
 */
function floorLines(heavyRoot: string | undefined, maxSessions: number): string[] {
  return [
    '$freeKb = $null',
    'try { $freeKb = [long](Get-CimInstance -ClassName Win32_OperatingSystem -Property FreePhysicalMemory).FreePhysicalMemory } catch { $freeKb = $null }',
    "if ($null -eq $freeKb) { Refuse 'memory' 'the free memory could not be read' }",
    '$largest = $null',
    'foreach ($p in @($table.Values)) { if ($p.Name -eq "claude.exe" -and $null -ne $p.PrivatePageCount -and -not (Get-Cli $p) -and ($null -eq $largest -or [long]$p.PrivatePageCount -gt $largest)) { $largest = [long]$p.PrivatePageCount } }',
    `if ($null -eq $largest) { $largest = [long]${LARGEST_UNREAD_GB} * 1073741824 }`,
    `$needBytes = [math]::Max([long]${FLOOR_MIN_GB} * 1073741824, [long]${HEAVY_FLOOR_GB} * 1073741824 + $largest)`,
    "if (($freeKb * 1024) -lt $needBytes) { Refuse 'memory' ('only ' + [math]::Round($freeKb / 1048576, 1) + ' GB of memory is free, under the ' + [math]::Round($needBytes / 1073741824, 1) + ' GB a launch leaves') }",
    ...(heavyRoot === undefined
      ? []
      : [
          `$heavyRoot = ${literal(heavyRoot)}`,
          'try {',
          ...READ_HEAVY.map(line => `  ${line}`),
          "} catch { Refuse 'heavy' ('the heavy-slot folders could not be read: ' + $_.Exception.Message) }",
          "if ($heavyWaiters -gt 0) { Refuse 'heavy' ($heavyWaiters.ToString() + ' heavy jobs are waiting, and they go first') }",
          // A cap that can't be read is no reading that a slot is free; it is the file's, never the folders'.
          `if ($null -eq $heavyCap) { Refuse 'heavy' ("heavy-slot's .gate-cap could not be read: " + $heavyCapError) }`,
          // At heavy-slot's cap no heavy job could start now, and a launch never goes ahead of one: 0 holds them all.
          "if ($heavyCap -eq 0) { Refuse 'heavy' 'heavy-slot holds every heavy job: its cap is 0' }",
          "if ($heavyBusy -ge $heavyCap) { Refuse 'heavy' ('every heavy slot is busy (slots held: ' + $heavyBusy.ToString() + '; heavy-slot''s cap: ' + $heavyCap.ToString() + ')') }",
        ]),
    ...COUNT_SESSIONS,
    `if ($room -ge ${maxSessions}) { Refuse 'cap' ($room.ToString() + ' sessions are running, at the cap of ${maxSessions}') }`,
  ]
}

/**
 * What the input check refuses with, word for word, in the launch script (INPUT_LINES) and in inputVerdict: the idle
 * unread; the keyboard not listened to; a key event while it listened.
 */
export const INPUT_REFUSALS = {
  unread: "the machine's input idle could not be read, and that is not idle",
  unheard: 'the keyboard could not be listened to, and that is not quiet',
  typed: `the person typed on this machine in the last ${KEY_SAMPLE_MS / 1000} seconds; a launch waits until the keyboard rests, so keystrokes don't land in its new window`,
} as const

/**
 * The input check's verdict on its two readings, the rule INPUT_LINES runs: the machine's input idle in milliseconds
 * (null: unread), then, only under INPUT_QUIET_MS, the key events heard in KEY_SAMPLE_MS (null: it couldn't
 * listen; undefined: not listened to). `go`, or the refusal's words.
 */
export function inputVerdict(idleMs: number | null, keyEvents?: number | null): { readonly go: true } | { readonly refuse: string } {
  if (idleMs === null) return { refuse: INPUT_REFUSALS.unread }
  if (idleMs >= INPUT_QUIET_MS) return { go: true }
  if (keyEvents === null || keyEvents === undefined) return { refuse: INPUT_REFUSALS.unheard }
  return keyEvents > 0 ? { refuse: INPUT_REFUSALS.typed } : { go: true }
}

/**
 * The input check, in the launch script's own run (`checks.input: true`), by inputVerdict's rule: an idle of at least
 * INPUT_QUIET_MS goes ahead; under it the keyboard is listened to for KEY_SAMPLE_MS, and a key event refuses.
 * A reading or a listen that fails refuses. A waiver (InputWaiver) leaves these lines out, and only these.
 */
export const INPUT_LINES: readonly string[] = [
  ...READ_INPUT_IDLE,
  `if ($null -eq $inputIdleSec) { Refuse 'input' '${psQuote(INPUT_REFUSALS.unread)}' }`,
  `if ($inputIdleSec -lt ${INPUT_QUIET_MS / 1000}) {`,
  ...KEY_SAMPLE_LINES.map(line => `  ${line}`),
  `  if ($null -eq $keyEvents) { Refuse 'input' '${psQuote(INPUT_REFUSALS.unheard)}' }`,
  `  if ($keyEvents -gt 0) { Refuse 'input' '${psQuote(INPUT_REFUSALS.typed)}' }`,
  '}',
]

/**
 * An idle slot elsewhere, in the launch script's own run: the runner by its id is running with that start, in
 * Windows PowerShell or PowerShell 7 at its standard path (Test-SlotShell), runs `-File ...\claude-slot.ps1` of the
 * shipped hash, has no claude.exe under it, and its beacon has said idle for at least 10 s. Sets `$slot`. Needs
 * `$table`, Get-Created, Get-Sha256, Get-Beacon, SLOT_SHELL, Refuse.
 */
function slotIdleLines(state: string, slot: string): string[] {
  const dash = slot.indexOf('-')
  const pid = slot.slice(0, dash)
  const created = slot.slice(dash + 1)
  return [
    `$runner = $table[[int]${pid}]`,
    `if ($null -eq $runner -or -not (Test-SlotShell $runner) -or (Get-Created $runner) -cne '${created}') { Refuse 'slot' 'that slot runner is no longer running' }`,
    String.raw`if ("$($runner.CommandLine)" -notmatch "-File\s+(\x22?)(?<path>[A-Za-z]:\\[^\x22]*?\\claude-slot\.ps1)\1(\s|\z)") { Refuse 'slot' 'that process runs no slot runner' }`,
    `if ((Get-Sha256 $Matches["path"]) -cne '${SLOT_SCRIPT_SHA256}') { Refuse 'slot' 'that slot runner has another SHA-256 than the one shipped' }`,
    `foreach ($p in @($table.Values)) { if ($p.Name -eq 'claude.exe' -and [long]$p.ParentProcessId -eq ${pid}) { Refuse 'slot' 'that slot runs a Claude Code already' } }`,
    '$slotBeacon = $null',
    `try { $slotBeacon = Get-Beacon ([IO.File]::ReadAllText(${literal(slotBeaconPath(state, slot))}, [Text.Encoding]::UTF8) | ConvertFrom-Json) } catch { $slotBeacon = $null }`,
    "if ($null -eq $slotBeacon -or $slotBeacon['state'] -cne 'idle') { Refuse 'slot' 'that slot''s beacon does not say idle' }",
    `if ($slotBeacon['sha256'] -cne '${SLOT_SCRIPT_SHA256}') { Refuse 'slot' 'that slot''s beacon does not say it runs the shipped hash: restart the pane' }`,
    `if (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [long]$slotBeacon['since']) -lt ${SLOT_IDLE_MIN_MS}) { Refuse 'slot' 'that slot went idle less than ${SLOT_IDLE_MIN_MS / 1000} seconds ago' }`,
    `$slot = [ordered]@{ id = '${slot}' }`,
  ]
}

/**
 * Windows Terminal's version, read after the PSModulePath reset (the Appx module is 5.1's): `$wtVersion`,
 * the highest of the Store's and the Preview's, `$null` when neither can be read. Never by running wt.
 */
const READ_WT_VERSION = [
  '$wtVersion = $null',
  "try { $wtFound = @(Get-AppxPackage -Name 'Microsoft.WindowsTerminal*' | ForEach-Object { [version]$_.Version } | Sort-Object -Descending); if ($wtFound.Count -gt 0) { $wtVersion = $wtFound[0] } } catch { $wtVersion = $null }",
]

/**
 * Whether the process waited for has gone, by asking it (Test-Gone), and the wait for it by its handle (Wait-Gone).
 * A process's exit code reads set as soon as its last user thread has ended, tens of milliseconds before the process
 * is signaled and dropped from the process table, and longer under load (no ceiling was found), so a wait that stops
 * at the exit code (Wait-Process) can return with the process still listed, and a look at the table then would find
 * it and refuse the launch for nothing. WaitForExit waits on the handle being signaled, past that gap. `$created` is
 * the process's start time (FILETIME as a string): a process id the system gave to another process reads as gone,
 * since it isn't the one waited for. A start time of "0" (one the probe couldn't read), or one this process can't
 * read, is waited for by the pid alone. Anything but "no such process" that can't be read counts as still there.
 */
export const TEST_GONE = [
  'function Test-Gone($processId, $created) {',
  '  $h = $null',
  '  try { $h = [Diagnostics.Process]::GetProcessById([int]$processId); $other = $false; if ($created -and "$created" -ne "0") { try { $other = [math]::Abs($h.StartTime.ToFileTimeUtc() - [long]$created) -gt 10000 } catch { $other = $false } }; if ($other) { return $true }; return $h.HasExited }',
  '  catch { return ($_.Exception -is [ArgumentException] -or $_.Exception.InnerException -is [ArgumentException]) }',
  '  finally { if ($null -ne $h) { $h.Dispose() } }',
  '}',
  'function Wait-Gone($processId, $created, $seconds) {',
  '  $h = $null',
  '  try { $h = [Diagnostics.Process]::GetProcessById([int]$processId); $same = $true; if ($created -and "$created" -ne "0") { try { $same = [math]::Abs($h.StartTime.ToFileTimeUtc() - [long]$created) -le 10000 } catch { $same = $true } }; if ($same) { [void]$h.WaitForExit([int]$seconds * 1000) } } catch { } finally { if ($null -ne $h) { $h.Dispose() } }',
  '  return (Test-Gone $processId $created)',
  '}',
]

/**
 * How soon claude-launch.ps1's exit code 2 counts as its own refusal, in seconds: its last look, under load (the
 * process table, then up to 3 reads 250 ms apart of each registry file it can't read), can take tens of seconds;
 * a Claude Code session that ends with 2 after longer is no refusal. Only a marker of the launcher's own (a later
 * version) tells them apart for sure.
 */
export const LAUNCH_REFUSED_SECONDS = 60

/**
 * claude-launch.ps1's exit code when the claude wrapper it hosted didn't use a ticket (a move out of the
 * window refused at the wrapper's checks: too old, the 3-in-30-seconds guard, 30 within an hour, open elsewhere...). The window
 * takes it as that move's refusal only together with what the launcher leaves in the same process,
 * `$ClaudeLaunchUnused` (the ticket's conversation, its claim and folder, and why): a Claude Code that ends
 * with 3 itself leaves none.
 */
export const WRAPPER_UNUSED_EXIT = 3

/** How many looks in a row a waiting window or tab may find its claim unreadable before it gives up: about 5 minutes. */
export const CLAIM_UNREAD_LOOKS = 10

/** How long the wait for an old process that outlasted the first wait looks each time, in seconds. */
export const WAIT_POLL_SECONDS = 30

/**
 * Writes the refused record of `$id` (read back by readRefused) to `$refusedPath`, whole: never throws, so what its
 * caller says next is said. Needs `$id`, `$by`, `$folder`, `$refusedPath`, `$refusedKind`.
 */
const WRITE_REFUSED = [
  'function Write-Refused($why) {',
  '  try {',
  '    $final = $refusedPath',
  '    $text = [ordered]@{ v = 1; id = $id; kind = $refusedKind; by = $by; at = [string][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); folder = $folder; why = [string]$why } | ConvertTo-Json -Compress',
  ...WRITE_WHOLE.map(line => `    ${line}`),
  '  } catch { }',
  '}',
]

// ---------------------------------------------------------------------------------------------
// The plain window places its own window (#5): the one thing a self tool does to a window. Only the window's
// own script acts, on the window it finds from its own console in its own process; nothing on the caller's
// side moves anything. Its only inputs are the checked numbers of a PlainPlace, as literals.

/** A rectangle as Windows gives one: left, top, right, bottom, in virtual-screen pixels. */
export type ScreenBox = readonly [number, number, number, number]

/** A monitor as GetMonitorInfo reads it: its rectangle and its work area, in virtual-screen coordinates. */
export type MonitorBox = { readonly monitor: ScreenBox; readonly work: ScreenBox }

/**
 * How far a window's rectangle may pass its work area, in pixels: on the left, on the right and at the bottom, in
 * that order. It is the window's own invisible resize border on each side, as PLACE_CS reads it (overhangOf), so a
 * window can sit flush against a screen edge (#90). Never the top: a window's border there is none on Windows 10
 * and 11 (from memory), and its frame is what a person drags.
 */
export type Overhang = readonly [number, number, number]

/** No overhang: the rectangle wholly inside the work area, as #89 placed it, and what a failed border read gives. */
export const NO_OVERHANG: Overhang = [0, 0, 0]

/** A border side PLACE_CS reads as one: 2 to 64 pixels. Less is none (a rounding, not a border); more is no border read. */
export const BORDER_LIMITS = { min: 2, max: 64 } as const

/**
 * A window's overhang from its rectangle as Windows keeps it (GetWindowRect) and its drawn frame (DWM's extended
 * frame bounds), both [left, top, right, bottom]: the frame's left minus the rectangle's, the rectangle's right minus
 * the frame's, the rectangle's bottom minus the frame's; a side outside BORDER_LIMITS reads as 0. PLACE_CS's Overhang,
 * line for line (scripts/window-place-live.test.mjs compares the two on Windows).
 */
export function overhangOf(rect: ScreenBox, frame: ScreenBox): Overhang {
  const side = (d: number): number => (d >= BORDER_LIMITS.min && d <= BORDER_LIMITS.max ? d : 0)
  return [side(frame[0] - rect[0]), side(rect[2] - frame[2]), side(rect[3] - frame[3])]
}

/**
 * `rect` within `work`, which may be passed by `border` (Overhang) on the left, the right and the bottom: no wider or
 * taller than that area, then moved the least that puts it wholly inside it. With no border, wholly inside the work
 * area, as #89 placed it. The arithmetic of PLACE_CS's Clamp, line for line (scripts/window-place-live.test.mjs
 * compares the two on Windows).
 */
export function clampToWork(rect: PixelRect, work: ScreenBox, border: Overhang = NO_OVERHANG): PixelRect {
  const [x, y, width, height] = rect
  const [left, top, right, bottom] = [work[0] - border[0], work[1], work[2] + border[1], work[3] + border[2]]
  const w = Math.min(width, right - left)
  const h = Math.min(height, bottom - top)
  return [Math.max(left, Math.min(x, right - w)), Math.max(top, Math.min(y, bottom - h)), w, h]
}

/**
 * A model, for the tests, of where the plain window's script puts `rect` among `monitors` (in the script, Windows'
 * MonitorFromRect picks the monitor, and only the clamp is this code's): on the work area of the monitor MonitorFromRect
 * picks with MONITOR_DEFAULTTONEAREST, clamped (clampToWork), so a rectangle wholly off every monitor still lands
 * on one. The pick as Microsoft's page states it (https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-monitorfromrect):
 * the monitor with the largest area of intersection with the rectangle. For a rectangle that meets none, the page
 * says only "the display monitor that is nearest to the rectangle": here the smallest gap between the two
 * rectangles (across plus down), ties to the first; a stand-in for Windows' own measure, which no page gives.
 * A rectangle across two monitors goes wholly onto the one that holds more of it, passing its work area by `border`
 * alone (clampToWork). The monitor is picked by `rect` as asked, before any clamp, as PLACE_CS asks MonitorFromRect.
 * Throws with no monitor.
 */
export function clampToMonitors(rect: PixelRect, monitors: readonly MonitorBox[], border: Overhang = NO_OVERHANG): PixelRect {
  if (monitors.length === 0) throw new Error('no monitor to place a window on')
  const [x, y, width, height] = rect
  const overlap = ([left, top, right, bottom]: ScreenBox): number => Math.max(0, Math.min(right, x + width) - Math.max(left, x)) * Math.max(0, Math.min(bottom, y + height) - Math.max(top, y))
  const gap = ([left, top, right, bottom]: ScreenBox): number => Math.max(0, left - (x + width), x - right) + Math.max(0, top - (y + height), y - bottom)
  let best = monitors[0] as MonitorBox
  for (const m of monitors) if (overlap(m.monitor) > overlap(best.monitor)) best = m
  if (overlap(best.monitor) === 0) for (const m of monitors) if (gap(m.monitor) < gap(best.monitor)) best = m
  return clampToWork(rect, best.work, border)
}

/** SetWindowPos's flags for the place: SWP_NOZORDER (0x0004) | SWP_NOACTIVATE (0x0010) | SWP_NOOWNERZORDER (0x0200) | SWP_ASYNCWINDOWPOS (0x4000). */
export const PLACE_SWP_FLAGS = 0x4214

/**
 * The C# the window compiles (Add-Type) to place its own window, one line, of C# 5 (Windows PowerShell 5.1's
 * compiler; PowerShell 7's takes it too). `Place` finds the window from the process's own console: GetConsoleWindow,
 * and that window itself when it is the classic console's (class ConsoleWindowClass), or, when it is a pseudoconsole's
 * (PseudoConsoleWindow), its owner by GetWindow(GW_OWNER = 4), only when that is a Windows Terminal window
 * (CASCADIA_HOSTING_WINDOW_CLASS, #5's table), and only when that window is its own alone: `Hosted` counts the
 * pseudoconsoles the window owns, and anything but exactly one, its own console, leaves it where it is (a window
 * with other tabs or panes in it holds other sessions; whether a terminal ever puts a new console there is no page's
 * to say, so the code does not rest on it). A classic console window holds one console, and is not counted. Asked only
 * to be maximized, a window maximized already (Windows Terminal's launchMode "maximized", say) is where it is asked:
 * "placed", and nothing is done. Anything else, or a window already minimized, or maximized when a rect is asked too:
 * nothing is done, and it says why. launchMode "maximizedFocus" is a maximized window with focus mode (Windows
 * Terminal's startup page: "a maximized window with focus mode enabled"), so, IsZoomed being true there (from memory),
 * it is treated as maximized: "placed" for maximized alone, nothing said; left as it is, its one line, for a rect. A
 * full-screen window (launchMode "fullscreen") is not told apart: from memory, full screen does not set WS_MAXIMIZE, so
 * IsZoomed is false and it is moved or maximized, and Windows Terminal's own idea of its state may then disagree with
 * the window's. Then per-monitor DPI awareness for its thread alone
 * (SetThreadDpiAwarenessContext(-4), DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2; Windows PowerShell 5.1 is DPI-unaware,
 * #5), put back as it was before it returns. With a rect: the monitor MonitorFromRect picks (MONITOR_DEFAULTTONEAREST,
 * 2), its work area (GetMonitorInfoW's rcWork), its own window's invisible border (BorderOf, #90: two reads of that one
 * window, GetWindowRect and DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS); the rectangle minus the drawn frame on
 * the left, the right and the bottom, Overhang's arithmetic, overhangOf's; a side under 2 px or over 64 px reads as none,
 * and a read that fails is no overhang at all), Clamp (clampToWork's arithmetic, passing the work area by that border
 * alone, so the drawn frame can sit flush against an edge and never past it), then SetWindowPos with
 * PLACE_SWP_FLAGS: no Z-order change, no activation, posted to the window's own thread rather than waited on. With
 * maximized: ShowWindowAsync(SW_MAXIMIZE = 3), after the rect when both are given, so it maximizes on that rect's
 * monitor and restores to the rect: so intended, and not seen until the guarded live run shows it. ShowWindow has no
 * maximize that doesn't activate (its page's table), so a maximized window is activated, and only after the compile,
 * 1 to 2 s after it opened (an estimate): when the person has moved on, that is a second activation, which from memory
 * the foreground lock likely refuses. Answers "placed", or why not, as one line of text.
 * It takes no handle, name, title or process id from outside. Its one listing of windows is `Hosted`, a pure read:
 * the number of pseudoconsole windows `window` owns, or -1 when `console` is not among them or the listing fails. It
 * lists the top-level windows once (EnumWindows, its callback held alive across the call), reads each one's class
 * name (GetClassNameW), reads the owner (GetWindow(GW_OWNER)) of those that are pseudoconsole windows, acts on none,
 * and is there to refuse, never to choose a target. No title is read. Handles are compared by their low 32 bits
 * (`Same`), the part of a window handle that is significant (Programming Guide for 64-bit Windows, "Interprocess
 * communication"). EnumWindows: https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-enumwindows,
 * which says: "This function is more reliable than calling the GetWindow function in a loop. An application that
 * calls GetWindow to perform this task risks being caught in an infinite loop or referencing a handle to a window
 * that has been destroyed." It also says that it "does not enumerate child windows", and that "For Windows 8 and later,
 * EnumWindows enumerates only top-level windows of desktop apps". From memory alone: the class name PseudoConsoleWindow;
 * that a pseudoconsole window is a top-level window of a desktop app (the console host), and so listed; and that every
 * pane of Windows Terminal has one, owned by its window (#5 measured the owner relation alone). A wrong memory there
 * lists none of them: the count is -1, and nothing is placed. The guarded live run is what shows the count is 1 in a
 * fresh window. Not measured either: whether the owner is set already when the
 * window's first lines run (Place reads it after Add-Type's compile; one that is not set yet leaves the window unplaced,
 * said in its one line, with no wait or retry).
 * Pages: GetConsoleWindow https://learn.microsoft.com/en-us/windows/console/getconsolewindow (in a pseudoconsole, "a
 * window handle for message queue purposes only"); GetWindow https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getwindow;
 * GetClassNameW https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getclassnamew; IsIconic
 * https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-isiconic; IsZoomed
 * https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-iszoomed; SetThreadDpiAwarenessContext
 * https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setthreaddpiawarenesscontext (NULL for a
 * context it refuses; Windows 10 1607 and later) and https://learn.microsoft.com/en-us/windows/win32/hidpi/dpi-awareness-context;
 * MonitorFromRect (above); GetMonitorInfoW https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getmonitorinfow
 * and MONITORINFO https://learn.microsoft.com/en-us/windows/win32/api/winuser/ns-winuser-monitorinfo; SetWindowPos
 * https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowpos; ShowWindowAsync
 * https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-showwindowasync and ShowWindow's values
 * https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-showwindow. GetWindowRect
 * https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getwindowrect ("the Window Rect now may include
 * invisible resize borders. To get the visible window bounds, not including the invisible resize borders, use
 * DwmGetWindowAttribute, specifying DWMWA_EXTENDED_FRAME_BOUNDS. Note that unlike the Window Rect, the DWM Extended
 * Frame Bounds are not adjusted for DPI": so both are read after the thread is made per-monitor aware, where neither is
 * virtualized; that they then agree is from memory, and the guarded live run is what shows it); DwmGetWindowAttribute
 * https://learn.microsoft.com/en-us/windows/win32/api/dwmapi/nf-dwmapi-dwmgetwindowattribute (dwmapi.dll; S_OK, 0, on
 * success, an HRESULT error otherwise) and DWMWINDOWATTRIBUTE
 * https://learn.microsoft.com/en-us/windows/win32/api/dwmapi/ne-dwmapi-dwmwindowattribute (DWMWA_EXTENDED_FRAME_BOUNDS
 * "Retrieves the extended frame bounds rectangle in screen space", a RECT; its value 9 counted from the page's list,
 * which gives DWMWA_NCRENDERING_ENABLED as 1 and the next eight in order). From memory alone, no page read:
 * the class names ConsoleWindowClass and PseudoConsoleWindow, MONITOR_DEFAULTTONEAREST's value 2 (its page names it
 * without a number), that a top-level window's "client coordinates" in SetWindowPos are the virtual screen's, and that
 * a window's border at the top is none (so the top never overhangs). The border is read where the window is before it
 * moves: on a monitor of another scale it may differ by a few pixels there (not measured).
 */
export const PLACE_CS = [
  'using System; using System.Runtime.InteropServices; using System.Text;',
  'public static class ClaudeSelfToolsPlace {',
  '[StructLayout(LayoutKind.Sequential)] public struct Box { public int Left; public int Top; public int Right; public int Bottom; }',
  '[StructLayout(LayoutKind.Sequential)] public struct MonitorInfo { public uint Size; public Box Whole; public Box Work; public uint Flags; }',
  '[DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();',
  '[DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint relation);',
  '[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int size);',
  '[DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);',
  '[DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);',
  '[DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);',
  '[DllImport("user32.dll")] static extern IntPtr MonitorFromRect(ref Box rect, uint fallback);',
  '[DllImport("user32.dll")] static extern bool GetMonitorInfoW(IntPtr monitor, ref MonitorInfo info);',
  '[DllImport("user32.dll", SetLastError = true)] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);',
  '[DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int show);',
  'public delegate bool EachWindow(IntPtr found, IntPtr data);',
  '[DllImport("user32.dll")] static extern bool EnumWindows(EachWindow each, IntPtr data);',
  '[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Box box);',
  '[DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, uint attribute, out Box value, int size);',
  'static string ClassOf(IntPtr window) { StringBuilder name = new StringBuilder(256); return GetClassNameW(window, name, name.Capacity) > 0 ? name.ToString() : ""; }',
  'static bool Same(IntPtr a, IntPtr b) { return (a.ToInt64() & 0xffffffffL) == (b.ToInt64() & 0xffffffffL); }',
  'public static int Hosted(IntPtr window, IntPtr console) { int count = 0; bool seen = false; EachWindow each = delegate(IntPtr found, IntPtr data) { if (ClassOf(found) == "PseudoConsoleWindow" && Same(GetWindow(found, 4), window)) { count++; if (Same(found, console)) seen = true; } return true; }; bool listed = EnumWindows(each, IntPtr.Zero); GC.KeepAlive(each); if (!listed) return -1; return seen ? count : -1; }',
  `static int Side(int d) { return d >= ${BORDER_LIMITS.min} && d <= ${BORDER_LIMITS.max} ? d : 0; }`,
  'public static int[] Overhang(int left, int top, int right, int bottom, int frameLeft, int frameTop, int frameRight, int frameBottom) { return new int[] { Side(frameLeft - left), Side(right - frameRight), Side(bottom - frameBottom) }; }',
  'public static int[] BorderOf(IntPtr window) { Box rect; Box frame; if (!GetWindowRect(window, out rect) || DwmGetWindowAttribute(window, 9, out frame, Marshal.SizeOf(typeof(Box))) != 0) return new int[] { 0, 0, 0 }; return Overhang(rect.Left, rect.Top, rect.Right, rect.Bottom, frame.Left, frame.Top, frame.Right, frame.Bottom); }',
  'public static int[] Clamp(int x, int y, int width, int height, int left, int top, int right, int bottom, int borderLeft, int borderRight, int borderBottom) { left = left - borderLeft; right = right + borderRight; bottom = bottom + borderBottom; int w = Math.Min(width, right - left); int h = Math.Min(height, bottom - top); return new int[] { Math.Max(left, Math.Min(x, right - w)), Math.Max(top, Math.Min(y, bottom - h)), w, h }; }',
  'public static string Place(int x, int y, int width, int height, bool hasRect, bool maximized) {',
  'IntPtr console = GetConsoleWindow();',
  'if (console == IntPtr.Zero) return "it has no console window";',
  'string kind = ClassOf(console);',
  'IntPtr own = IntPtr.Zero;',
  'if (kind == "ConsoleWindowClass") own = console;',
  'else if (kind == "PseudoConsoleWindow") { own = GetWindow(console, 4); if (own == IntPtr.Zero || ClassOf(own) != "CASCADIA_HOSTING_WINDOW_CLASS") return "its console is a pseudoconsole that no Windows Terminal window owns"; int hosted = Hosted(own, console); if (hosted != 1) return "its Windows Terminal window holds other tabs or panes, or its own console could not be counted among them (" + hosted + "), so it is left where it is"; }',
  'else return "its console window is of class " + kind + ", neither the classic console nor Windows Terminal";',
  'if (!hasRect && maximized && IsZoomed(own) && !IsIconic(own)) return "placed";',
  'if (IsIconic(own) || IsZoomed(own)) return "it opened minimized or maximized, so it is left as it is";',
  'IntPtr before = SetThreadDpiAwarenessContext(new IntPtr(-4));',
  'if (before == IntPtr.Zero) return "per-monitor DPI awareness could not be set for its thread";',
  'try {',
  'if (hasRect) {',
  'Box asked = new Box(); asked.Left = x; asked.Top = y; asked.Right = x + width; asked.Bottom = y + height;',
  'MonitorInfo info = new MonitorInfo(); info.Size = (uint)Marshal.SizeOf(typeof(MonitorInfo));',
  'IntPtr monitor = MonitorFromRect(ref asked, 2);',
  'if (monitor == IntPtr.Zero || !GetMonitorInfoW(monitor, ref info)) return "the monitor for its rectangle could not be read";',
  'int[] border = BorderOf(own);',
  'int[] at = Clamp(x, y, width, height, info.Work.Left, info.Work.Top, info.Work.Right, info.Work.Bottom, border[0], border[1], border[2]);',
  `if (!SetWindowPos(own, IntPtr.Zero, at[0], at[1], at[2], at[3], 0x${PLACE_SWP_FLAGS.toString(16)})) return "SetWindowPos failed with error " + Marshal.GetLastWin32Error();`,
  '}',
  'if (maximized && !ShowWindowAsync(own, 3)) return "it could not be maximized";',
  'return "placed";',
  '} finally { SetThreadDpiAwarenessContext(before); }',
  '}',
  '}',
].join(' ')

/**
 * The lines that place the plain window (PlainPlace), in its own script, right after its start signal, its
 * file's deletion and the module path: PLACE_CS compiled, then Place called with the place's checked numbers as
 * literals. Whatever fails is caught: the window says in one line what it could not do, and the session goes on.
 */
export function windowPlaceLines(place: PlainPlace): string[] {
  const rect = place.rect ?? [0, 0, 0, 0]
  if (place.rect !== undefined && !isRect(place.rect)) throw new Error(`not a rect: ${JSON.stringify(place.rect)}`)
  if (place.maximized !== undefined && place.maximized !== true) throw new Error('maximized is true or left out')
  if (place.rect === undefined && place.maximized === undefined) throw new Error('a place names a rect or maximized')
  const flag = (on: boolean): string => (on ? '$true' : '$false')
  return [
    '$placeSaid = "not tried"',
    'try {',
    `  Add-Type -ErrorAction Stop -TypeDefinition ${literal(PLACE_CS)}`,
    `  $placeSaid = [ClaudeSelfToolsPlace]::Place([int]${rect[0]}, [int]${rect[1]}, [int]${rect[2]}, [int]${rect[3]}, ${flag(place.rect !== undefined)}, ${flag(place.maximized === true)})`,
    '} catch { $placeSaid = "it could not be placed (" + $_.Exception.Message + ")" }',
    'if ($placeSaid -cne "placed") { Write-Host ("This window is not where placement.json puts it: " + $placeSaid + ". The session goes on here.") }',
  ]
}

/**
 * The new window's script, run by PowerShell 7 or Windows PowerShell 5.1 (the PowerShell the launch shell
 * order takes: WINDOW_SHELL_RULE) from its own file (`file`, windowScriptPath) after the launch script
 * has placed it: it sets its launch's start signal first (`signal`, windowSignalName), then deletes that
 * file, then waits
 * for the caller's process when asked; then, right before claude, reads the registry and the process
 * table again (RECHECK) and the left record's stat, and for a start that no transcript appeared;
 * checks that the claim lock still names this launch and that the folder is there; checks
 * claude-launch.ps1's SHA-256; and runs it, handing it every config folder this launch read and the
 * left record's stat, so that its own last look, right before claude, is this one again, and -Wrapper,
 * so that claude runs through the claude wrapper's verified copy (wrapperScriptPath) in this window's
 * PowerShell, and a later restart or switch of that session comes back here. A ticket that wrapper
 * doesn't use (claude-launch.ps1's WRAPPER_UNUSED_EXIT) is recorded for its own conversation, its claim
 * given back, said, and the window waits; once it resumed anything, the closing lines name the last
 * conversation. A run that
 * throws (a claude.exe an update holds, say) is caught and said, with the
 * way to resume by hand, never a window that closes on it. A clean end hands the window to the slot runner
 * (-Idle, from its pinned place and hash, as a child of this window's PowerShell), so it stays as an idle slot a
 * later launch may use. Values only as single-quoted literals or
 * checked numbers. With a `place`, the window places itself (windowPlaceLines) right after its module path, before
 * anything waits; without one, not a line of it is there.
 */
function windowScript(v: { id: string; kind: 'resume' | 'start'; name?: string; folder: string; state: string; configDirs: readonly string[]; by: string; file: string; signal: string; waitFor?: ProcessRef; left?: LeftStat; remoteControl?: string; promptFile?: string; place?: PlainPlace }): string {
  const resume = v.kind === 'resume'
  // A line that runs as it is printed: the script's whole path, and the folder quoted, whatever it holds
  // (neither can hold a quote). The copy kept for use by hand: the one this window pins may be what changed.
  const byHand = resume ? `"& '" + $handPath + "' -Resume " + $id + " -Dir '" + $folder + "'"` : `"& '" + $handPath + "' -Start " + $id + " -Name " + $name + " -Dir '" + $folder + "'"`
  // After claude ran: once the wrapper has resumed a conversation here, the lines name that one, the last,
  // in its own folder (`$id` and `$folder` are set to it); a start's window then says how to resume it.
  const resumeByHand = `"& '" + $handPath + "' -Resume " + $id + " -Dir '" + $folder + "'"`
  const byHandAfter = resume ? byHand : `$(if ($resumedHere) { ${resumeByHand} } else { ${byHand} })`
  const verbAfter = (resumeWord: string, startWord: string): string => (resume ? `"${resumeWord}"` : `$(if ($resumedHere) { "${resumeWord}" } else { "${startWord}" })`)
  const refusedAt = literal(idPath(v.state, 'refused', v.id))
  // The numbers were checked whole (leftRecheck) before they reach here.
  const leftArgs = v.left === undefined ? '' : 'size' in v.left ? ` -LeftSize '${v.left.size}' -LeftMtime '${v.left.mtime}'` : ` -LeftExitAt '${v.left.exitAt}'`
  // -Wrapper: claude through the claude wrapper's verified copy, in this window's own PowerShell, so the
  // session's later restarts and switches come back in this window (the `pane` transport). -Hosted: this
  // window exists to host them (its pane file says hosted, so a move out of it goes to placement.json's place first); only this
  // script passes it, so a -Wrapper run by hand keeps a profile's ways. Then Remote Control and the first
  // prompt, as the launch asked: Remote Control always under its name (checked, AREA_NAME), the file by its
  // path, never its text; claude-launch.ps1 checks both again, reads the file, and gives claude its text once.
  // The by-hand lines name neither: they are a way back into the conversation, and a prompt goes once, by the launch.
  const asked = `${v.remoteControl === undefined ? '' : ' -RemoteControl $rcName'}${v.promptFile === undefined ? '' : ' -PromptFile $promptFile'}`
  const runs = resume ? `& $launchPath -Resume $id${v.name === undefined ? '' : ' -Name $name'} -Dir $folder -ConfigDir $configDirs${leftArgs} -Wrapper -Hosted${asked}` : `& $launchPath -Start $id -Name $name -Dir $folder -ConfigDir $configDirs -Wrapper -Hosted${asked}`
  return [
    // The window began: its launch's start signal, set first, before anything that could fail or wait. The
    // event exists only while that launch watches for it: a window run by hand, or one that reaches this line
    // after the launch stopped watching, finds none, and goes on. .NET calls, the same in .NET Framework 4
    // (Windows PowerShell 5.1) and .NET (PowerShell 7) on Windows: EventWaitHandle.OpenExisting(String), Set(), Dispose().
    `try { $launchSignal = [Threading.EventWaitHandle]::OpenExisting(${literal(v.signal)}); try { [void]$launchSignal.Set() } finally { $launchSignal.Dispose() } } catch { }`,
    // -File has read this whole script before its first line runs: its file, this launch's alone, goes now,
    // whatever follows (a later launch deletes one left behind).
    `try { [IO.File]::Delete(${literal(v.file)}) } catch { }`,
    '$ErrorActionPreference = "Stop"',
    '$ProgressPreference = "SilentlyContinue"',
    // In Windows PowerShell alone, as claude-launch.ps1's step 2: in PowerShell 7, 5.1's module folders
    // alone on the path would load 5.1's copies of its own core modules, through a hidden Windows
    // PowerShell kept for the window's whole life (its compatibility session).
    `if ($PSVersionTable.PSEdition -ne "Core") { ${PSMODULEPATH_RESET} }`,
    // Its own window, placed where placement.json puts the plain window: before the wait, so it waits there.
    ...(v.place === undefined ? [] : windowPlaceLines(v.place)),
    // Its session is in no tab of a named window: the stamp of the one that launched it would send a later `same` there.
    '$env:CLAUDE_SELF_TOOLS_WT_WINDOW = $null',
    '$env:CLAUDE_SELF_TOOLS_WT_TAB = $null',
    `$id = '${v.id}'`,
    ...(v.name === undefined ? [] : [`$name = '${v.name}'`]),
    `$by = '${v.by}'`,
    `$folder = ${literal(v.folder)}`,
    `$configDirs = @(${v.configDirs.map(literal).join(', ')})`,
    `$claimPath = ${literal(claimPath(v.state, v.id))}`,
    `$launchPath = ${literal(launchScriptPath(v.state))}`,
    `$handPath = ${literal(launchHandPath(v.state))}`,
    `$stateDir = ${literal(v.state)}`,
    ...(v.remoteControl === undefined ? [] : [`$rcName = '${v.remoteControl}'`]),
    ...(v.promptFile === undefined ? [] : [`$promptFile = ${literal(v.promptFile)}`]),
    ...GET_SHA256,
    ...RELEASE_CLAIM,
    // The record of a refusal, for whoever comes looking (the coordinator, or a person, by hand): this
    // window may be the only place it is said. Written whole, and it never throws.
    `$refusedPath = ${refusedAt}`,
    `$refusedKind = '${resume ? 'resume' : 'start'}'`,
    ...WRITE_REFUSED,
    '$refusal = $null',
    ...(v.waitFor === undefined
      ? []
      : [
          ...TEST_GONE,
          `Write-Host ("Waiting for the old Claude Code process (${v.waitFor.pid}) to exit, then ${resume ? 'resuming' : 'starting'} session " + $id + " here.")`,
          // Looked at every WAIT_POLL_SECONDS until it goes, however long that takes; the claim read at each look, so a
          // move taken back (its claim released, or taken over) ends the wait at once. The last look below still decides.
          '$waitClock = [Diagnostics.Stopwatch]::StartNew()',
          '$toldLong = $false',
          '$unread = 0',
          '$gone = $false',
          'while (-not $gone) {',
          `  $gone = Wait-Gone ${v.waitFor.pid} '${v.waitFor.created}' ${WAIT_POLL_SECONDS}`,
          '  if ($gone) { break }',
          // Only a clear answer ends the wait: the claim gone, or naming another. One that can't be read now (being
          // written, a sharing violation) is looked at again next time; the claim check below still fails closed.
          '  $claimSays = "unknown"',
          '  if (-not (Test-Path -LiteralPath $claimPath)) { $claimSays = "gone" } else { try { $held = Get-Content -LiteralPath $claimPath -Raw -Encoding UTF8 | ConvertFrom-Json; if ($null -ne $held -and $held.by -is [string]) { $claimSays = $(if ($held.by -ceq $by) { "ours" } else { "other" }) } } catch { $claimSays = "unknown" } }',
          '  if ($claimSays -eq "gone" -or $claimSays -eq "other") { $refusal = "The session is not resumed here: the claim on it no longer names this window (the move that opened it was taken back, or its time ran out)."; break }',
          // One that can't be read look after look (a file no one can open) ends the wait too, saying so.
          '  if ($claimSays -eq "unknown") { $unread++ } else { $unread = 0 }',
          `  if ($unread -ge ${CLAIM_UNREAD_LOOKS}) { $refusal = "The session is not resumed here: the claim on it could not be read for ${CLAIM_UNREAD_LOOKS} looks in a row (about 5 minutes), so whether the move that opened it still stands is unknown."; break }`,
          `  if (-not $toldLong -and $waitClock.Elapsed.TotalSeconds -ge ${WAIT_SECONDS}) { $toldLong = $true; Write-Host "It has not exited after ${WAIT_SECONDS / 60} minutes. This window keeps waiting while the move that opened it stands, and ${resume ? 'resumes' : 'starts'} the session when it goes. Close this window to give up." }`,
          '  Start-Sleep -Seconds 1',
          '}',
        ]),
    // Right before claude: whether anything holds the conversation now (L1, L2), and the left record's stat.
    'if ($null -eq $refusal) {',
    '  $live = $null',
    '  try {',
    ...RECHECK.map(line => `    ${line}`),
    ...(v.left === undefined ? [] : leftRecheck(v.left).map(line => `    ${line}`)),
    ...(resume
      ? []
      : [
          '    if ($null -eq $live) { foreach ($dir in $configDirs) { $projects = Join-Path $dir "projects"; if (Test-Path -LiteralPath $projects -PathType Container) { foreach ($d in @(Get-ChildItem -LiteralPath $projects -Directory -Force)) { if (Test-Path -LiteralPath (Join-Path $d.FullName ($id + ".jsonl")) -PathType Leaf) { $live = "a transcript of it appeared since the launch" } } } } }',
        ]),
    '  } catch { $live = "whether it is open elsewhere is unknown: the registry or the process table could not be read (" + $_.Exception.Message + ")" }',
    '  if ($null -ne $live) { $refusal = "The session is not resumed here, so that two copies never write it: " + $live + "." }',
    '}',
    // The claim must still name this launch: another switch, restart or launch that took it over wins.
    'if ($null -eq $refusal) {',
    '  $lock = $null',
    '  try { $lock = Get-Content -LiteralPath $claimPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $lock = $null }',
    '  if ($null -eq $lock -or $lock.by -cne $by) { $refusal = "The session is not resumed here: the claim on it no longer names this window." }',
    '}',
    'if ($null -eq $refusal -and -not (Test-Path -LiteralPath $folder -PathType Container)) { $refusal = "The session is not resumed here: its folder " + $folder + " is not there." }',
    // claude-launch.ps1 from its pinned place only, its hash checked just before it runs.
    `if ($null -eq $refusal -and (Get-Sha256 $launchPath) -cne '${LAUNCH_SCRIPT_SHA256}') { $refusal = "The session is not resumed here: claude-launch.ps1 is not at " + $launchPath + " with the SHA-256 this plugin ships (it was changed after the launch put it there)." }`,
    // A window that refuses gives the claim back, while it still names this window, so the conversation
    // doesn't read as held for 15 minutes on nothing (N5).
    'if ($null -ne $refusal) {',
    '  Write-Refused $refusal',
    '  Write-Host $refusal',
    `  Write-Host ("Once it is safe, resume it yourself: " + ${byHand})`,
    '  Release-Claim',
    '  Read-Host "Press Enter to close this window" | Out-Null',
    '  exit 1',
    '}',
    '$started = Get-Date',
    '$code = 1',
    // What claude-launch.ps1 leaves in this process from the claude wrapper it hosts: the conversation it
    // resumed last, and a ticket it didn't use. Emptied first, so nothing older is read.
    '$global:ClaudeLaunchLast = $null',
    '$global:ClaudeLaunchUnused = $null',
    // A resume the launcher sent to the conversation's newest account copy took this window's claim with it: the copy's
    // claim is the one this window gives back, not the asked conversation's.
    '$global:ClaudeLaunchRedirect = $null',
    String.raw`function Use-Redirect { $copy = $global:ClaudeLaunchRedirect; if ($copy -is [string] -and $copy -cmatch "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z") { $script:claimPath = Join-Path $stateDir ("claims\" + $copy + ".lock") } }`,
    ...(v.promptFile === undefined ? [] : ['$global:ClaudeLaunchPromptRefused = $null']),
    'try {',
    `  ${runs}`,
    '  $code = $LASTEXITCODE',
    '  Use-Redirect',
    '} catch {',
    '  Use-Redirect',
    `  Write-Refused ("claude-launch.ps1 stopped on an error: " + $_.Exception.Message)`,
    `  Write-Host ("claude-launch.ps1 stopped on an error, so the session may not have ${resume ? 'resumed' : 'started'} here: " + $_.Exception.Message)`,
    `  Write-Host ("Once it is safe, ${resume ? 'resume' : 'start'} it yourself: " + ${byHand})`,
    '  Release-Claim',
    '  Read-Host "Press Enter to close this window" | Out-Null',
    '  exit 1',
    '}',
    // A first prompt claude-launch.ps1 refused (the file changed since the launch checked it): nothing ran.
    // Recorded as that, its claim given back, with no line that would start the session without its brief.
    ...(v.promptFile === undefined
      ? []
      : [
          `if ($code -eq ${PROMPT_REFUSED_EXIT} -and $null -ne $global:ClaudeLaunchPromptRefused) {`,
          '  Write-Refused ("claude-launch.ps1 refused the first prompt " + $promptFile + ", and started nothing: it " + [string]$global:ClaudeLaunchPromptRefused)',
          `  Write-Host "The session was not ${resume ? 'resumed' : 'started'} here: its first prompt was refused (the line above says why). Fix the file, then launch again."`,
          '  Release-Claim',
          '  Read-Host "Press Enter to close this window" | Out-Null',
          `  exit ${PROMPT_REFUSED_EXIT}`,
          '}',
        ]),
    // Once the wrapper has resumed a conversation here (a restart or a switch out of the first session),
    // the lines below name the last one, in its folder: never this window's first conversation.
    '$resumedHere = $false',
    '$last = $global:ClaudeLaunchLast',
    String.raw`if ($null -ne $last -and $last.resume -is [string] -and $last.resume -cmatch "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z" -and $last.dir -is [string] -and $last.dir -notmatch "[\x00-\x1f\x22\x27\u2018-\u201e]") { $id = $last.resume; $folder = $last.dir; $resumedHere = $true }`,
    // A ticket the wrapper didn't use (a move out of this window refused at its checks: claude-launch.ps1's
    // exit WRAPPER_UNUSED_EXIT, with what it left): recorded as that move's refusal, for its own
    // conversation, whose claim is given back while it still names that move; said; and the window waits,
    // so the reason the wrapper printed can be read.
    `if ($code -eq ${WRAPPER_UNUSED_EXIT} -and $null -ne $global:ClaudeLaunchUnused) {`,
    '  $unused = $global:ClaudeLaunchUnused',
    '  $unusedWhy = "the claude wrapper did not use the ticket to resume it in this window: " + [string]$unused.why',
    String.raw`  if ($unused.resume -is [string] -and $unused.resume -cmatch "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z") {`,
    '    $id = $unused.resume',
    "    $refusedKind = 'resume'",
    String.raw`    $refusedPath = Join-Path $stateDir ("refused\" + $id + ".json")`,
    String.raw`    $claimPath = Join-Path $stateDir ("claims\" + $id + ".lock")`,
    String.raw`    $folder = if ($unused.dir -is [string] -and $unused.dir -notmatch "[\x00-\x1f\x22\x27\u2018-\u201e]") { $unused.dir } else { "" }`,
    String.raw`    $by = if ($unused.by -is [string] -and $unused.by -cmatch "^launch:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z") { $unused.by } else { "" }`,
    '    Write-Refused $unusedWhy',
    '    if ($by -ne "") { Release-Claim }',
    '    Write-Host ("Session " + $id + " was not resumed in this window (" + [string]$unused.why + "). The refusal is recorded at " + $refusedPath + ".")',
    `    if ($folder -ne "" -and (Test-Path -LiteralPath $folder -PathType Container)) { Write-Host ("Once it is safe, resume it yourself: " + ${resumeByHand}) }`,
    '  } else {',
    '    Write-Host ("A session was not resumed in this window (" + [string]$unused.why + ").")',
    '  }',
    '  Read-Host "Press Enter to close this window" | Out-Null',
    '  exit $code',
    '}',
    // An error, or an end within seconds: the resume didn't take. Say how to resume by hand, and wait.
    `if ($code -ne 0 -or ((Get-Date) - $started).TotalSeconds -lt ${SHORT_RUN_SECONDS}) {`,
    // The launcher refused (its exit 2: its last look found the conversation open elsewhere, or no claude.exe): recorded.
    // Never once a conversation was resumed here: the launcher refuses only before its first claude.
    `  if ($code -eq 2 -and -not $resumedHere -and ((Get-Date) - $started).TotalSeconds -lt ${LAUNCH_REFUSED_SECONDS}) { Write-Refused "claude-launch.ps1 ended within a minute with exit code 2: its last look refused the conversation (open elsewhere, or no way to tell), or Claude Code could not start" }`,
    '  Write-Host "Claude Code ended (exit code $code)."',
    `  Write-Host ("If the session did not " + ${verbAfter('resume', 'start')} + " here, do it yourself: " + ${byHandAfter})`,
    // The launcher refused (its exit 2: nothing ran), or what ran has ended: this launch's own claim, so no one else's.
    '  if ($code -ne 0) { Release-Claim }',
    '  Read-Host "Press Enter to close this window" | Out-Null',
    '} else {',
    // A clean end: the window stays, as an idle slot. The slot runner from its one place, with the SHA-256 this release
    // ships (read right before), in this window's own PowerShell, as a child, so the plugins know it as a slot runner by
    // its command line, as they know a tab's; Enter there starts a session, and a later launch may use it. Otherwise the
    // window closes, saying why.
    `  $slotScript = ${literal(slotScriptPath(v.state))}`,
    `  if ((Get-Sha256 $slotScript) -ceq '${SLOT_SCRIPT_SHA256}') {`,
    '    Write-Host "This window stays as an idle slot: Enter starts a new session here, and a later launch may use it; Ctrl+C leaves it."',
    '    $ownShell = [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName',
    '    & $ownShell -NoExit -NoProfile -ExecutionPolicy RemoteSigned -File $slotScript -Idle',
    '  } else { Write-Host ("This window closes: the slot runner is not at " + $slotScript + " with the SHA-256 this release ships, so it does not stay as a slot.") }',
    '}',
    'exit $code',
  ].join('\r\n')
}

/** Where Group Policy sets PowerShell 7's execution policy, under HKLM and HKCU (its PowerShellCore ADMX). */
const PWSH_POLICY_KEY = 'Software\\Policies\\Microsoft\\PowerShellCore'

/** Where Group Policy sets Windows PowerShell's execution policy, under HKLM and HKCU. */
const WINDOWS_POLICY_KEY = 'Software\\Policies\\Microsoft\\Windows\\PowerShell'

/**
 * The execution policy Group Policy sets for one PowerShell, read from the registry as that PowerShell
 * reads it: MachinePolicy (HKLM) first, else UserPolicy (HKCU); in either, EnableScripts 0 is Restricted,
 * and 1 the ExecutionPolicy value beside it. PowerShell 7's key (`$core`) defers to Windows PowerShell's
 * in the same hive where its UseWindowsPowerShellPolicySetting is 1. A key or a value that isn't there, or
 * a read that fails, is Undefined: a launch is never refused on what it couldn't read. `$policyRoots` is
 * the one line naming the hives (a test puts its own in their place). Exported for the tests, which read this
 * machine's own with it to know whether a real window's script file could run here.
 */
export const READ_GROUP_POLICY = [
  '$policyRoots = @([Microsoft.Win32.Registry]::LocalMachine, [Microsoft.Win32.Registry]::CurrentUser)',
  'function Read-GroupPolicy($path, $core) {',
  '  foreach ($root in $policyRoots) {',
  "    $policy = 'Undefined'",
  '    $key = $null',
  '    try {',
  '      $key = $root.OpenSubKey($path)',
  `      if ($null -ne $key -and $core) { $defer = $key.GetValue('UseWindowsPowerShellPolicySetting'); if ($defer -is [int] -and $defer -eq 1) { $key.Dispose(); $key = $null; $key = $root.OpenSubKey('${WINDOWS_POLICY_KEY}') } }`,
  "      if ($null -ne $key) { $enable = '' + $key.GetValue('EnableScripts'); if ($enable -eq '0') { $policy = 'Restricted' } elseif ($enable -eq '1') { $named = '' + $key.GetValue('ExecutionPolicy'); if ($named -ne '') { $policy = $named } } }",
  "    } catch { $policy = 'Undefined' } finally { if ($null -ne $key) { try { $key.Dispose() } catch { } } }",
  "    if ($policy -ne 'Undefined') { return $policy }",
  '  }',
  "  return 'Undefined'",
  '}',
]

/**
 * The shells a launch may host a session in, by the names the launch shell order takes (launch-shells.json, self-switch's
 * launch_shell tool): `pwsh7`, PowerShell 7 at its standard path (PWSH_RULE) while its own Group Policy execution policy
 * runs an unsigned script file; `powershell`, Windows PowerShell 5.1 by its known path while its own does; `cmd`, cmd.exe
 * from the System32 folder, for a plain window alone (the launcher's comment says when, and what it can't do there).
 */
export const SHELLS = ['pwsh7', 'powershell', 'cmd'] as const

/** One of SHELLS. */
export type ShellName = (typeof SHELLS)[number]

/** The launch shell order when launch-shells.json is missing or not of its shape: SHELLS, in that order. */
export const SHELL_ORDER_DEFAULT: readonly ShellName[] = SHELLS

/** The launch shell order in force: the file's, or the default, with why the file's isn't. */
export type ShellOrder = { readonly order: readonly ShellName[]; readonly from: 'file' } | { readonly order: readonly ShellName[]; readonly from: 'default'; readonly why: string }

/** Why `order` is no launch shell order (1 to 3 of SHELLS, each once), to follow "it" in a sentence; undefined when it is one. */
export function shellOrderFault(order: unknown): string | undefined {
  if (!Array.isArray(order) || order.length < 1 || order.length > SHELLS.length) return `is not a list of 1 to ${SHELLS.length} of ${SHELLS.join(', ')}`
  const seen = new Set<string>()
  for (const name of order as unknown[]) {
    if (typeof name !== 'string' || !(SHELLS as readonly string[]).includes(name)) return `holds ${JSON.stringify(name)}, which is none of ${SHELLS.join(', ')}`
    if (seen.has(name)) return `holds ${name} twice`
    seen.add(name)
  }
  return undefined
}

/**
 * launch-shells.json's text read as the launch scripts read it (SHELL_ORDER_READ, the same rules): `{ "v": 1, "order":
 * [...], "at"?: <a number> }`, no other key, `order` 1 to 3 of SHELLS, each once; a byte order mark first is no part of
 * it. Anything else, or no file (`undefined`), is the default order, saying why. Pure.
 */
export function readShellOrder(text: string | undefined): ShellOrder {
  const fallback = (why: string): ShellOrder => ({ order: SHELL_ORDER_DEFAULT, from: 'default', why })
  if (text === undefined) return fallback('there is no launch-shells.json')
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\ufeff/, ''))
  } catch {
    return fallback('launch-shells.json is not JSON')
  }
  if (!isRecord(raw)) return fallback('launch-shells.json is not a JSON object')
  for (const key of Object.keys(raw)) if (key !== 'v' && key !== 'order' && key !== 'at') return fallback(`launch-shells.json has an unknown key ${key}`)
  if (raw.v !== 1) return fallback('launch-shells.json is not version 1')
  if (raw.at !== undefined && (typeof raw.at !== 'number' || !Number.isFinite(raw.at))) return fallback("launch-shells.json's at is not a number")
  const fault = shellOrderFault(raw.order)
  if (fault !== undefined) return fallback(`launch-shells.json's order ${fault}`)
  return { order: [...(raw.order as ShellName[])], from: 'file' }
}

/** launch-shells.json's text for `order`, written at `at` (ms since the epoch): one line of JSON. Throws on an order shellOrderFault refuses. */
export function shellOrderText(order: readonly ShellName[], at: number): string {
  const fault = shellOrderFault(order)
  if (fault !== undefined) throw new Error(`not a launch shell order: it ${fault}`)
  if (!Number.isFinite(at)) throw new Error(`not a time: ${JSON.stringify(at)}`)
  return `${JSON.stringify({ v: 1, order: [...order], at })}\n`
}

/**
 * The launch shell order, read at the script's run (readShellOrder's rules, line for line): `$shellOrder`, the names in
 * force, and `$shellOrderFrom`, where they came from (launch-shells.json, or the default and why). It never throws: a
 * file that is missing, unreadable or not of its shape is the default order. Reads `$state` (the state folder; unset,
 * the default order).
 */
export const SHELL_ORDER_READ = [
  `$shellOrder = @(${SHELL_ORDER_DEFAULT.map(name => `'${name}'`).join(', ')})`,
  "$shellOrderFrom = 'the default order, as there is no launch-shells.json'",
  '$shellsDoc = $null',
  String.raw`try { if ($state -is [string] -and $state -ne '') { $shellsFile = $state.TrimEnd([char]92) + '\launch-shells.json'; if ([IO.File]::Exists($shellsFile)) { $shellOrderFrom = 'the default order, as launch-shells.json is not of its shape'; $shellsDoc = [IO.File]::ReadAllText($shellsFile) | ConvertFrom-Json } } } catch { $shellsDoc = $null }`,
  "function Test-ShellNumber($value) { return ($null -ne $value -and @('System.Int32', 'System.Int64', 'System.Decimal', 'System.Double', 'System.Numerics.BigInteger') -contains $value.GetType().FullName) }",
  '$shellsOk = $shellsDoc -is [Management.Automation.PSCustomObject]',
  "if ($shellsOk) { foreach ($shellsKey in @($shellsDoc.PSObject.Properties | ForEach-Object { $_.Name })) { if (@('v', 'order', 'at') -cnotcontains $shellsKey) { $shellsOk = $false } } }",
  "if ($shellsOk) { $shellsOk = (Test-ShellNumber $shellsDoc.v) -and [double]$shellsDoc.v -eq 1 -and ($null -eq $shellsDoc.PSObject.Properties['at'] -or (Test-ShellNumber $shellsDoc.at)) -and $shellsDoc.order -is [array] -and $shellsDoc.order.Count -ge 1 -and $shellsDoc.order.Count -le 3 }",
  `if ($shellsOk) { $shellsSeen = @(); foreach ($shellsName in $shellsDoc.order) { if ($shellsName -isnot [string] -or @(${SHELLS.map(name => `'${name}'`).join(', ')}) -cnotcontains $shellsName -or $shellsSeen -ccontains $shellsName) { $shellsOk = $false } else { $shellsSeen += $shellsName } } }`,
  "if ($shellsOk) { $shellOrder = @($shellsDoc.order); $shellOrderFrom = 'launch-shells.json' }",
]

/**
 * The walk of the launch shell order over the PowerShells (after SHELL_ORDER_READ and PWSH_RULE): `$windowHost` becomes
 * the first of `pwsh7` and `powershell`, in the order's order, that is usable here (pwsh7: PWSH_RULE's `$pwshOk`, then
 * its own Group Policy execution policy runs an unsigned script file; powershell: its own does), and `$windowShell` its
 * path; neither usable, both are $null. `$windowShell` holds Windows PowerShell's path when the walk starts.
 * `$cmdBefore`: the order names cmd before the PowerShell chosen, or names it and none is chosen; the walk itself never
 * takes cmd (the launch decides where cmd may host, after it). `$shellPassed`: each PowerShell passed over, and why.
 * `$pwshOk` ends true only when pwsh7 is chosen, for the first prompt's checks. -File runs under the execution policy,
 * and a Group Policy one wins over -ExecutionPolicy Bypass, so a PowerShell whose policy is AllSigned or Restricted
 * would end the window on its error before its script's first line. Needs READ_GROUP_POLICY's Read-GroupPolicy.
 */
export const SHELL_ORDER_WALK = [
  '$shellPowershell = $windowShell',
  '$windowShell = $null',
  '$windowHost = $null',
  '$pwshPolicy = $null',
  '$windowsPolicy = $null',
  '$cmdBefore = $false',
  '$shellPassed = @()',
  'foreach ($shellName in $shellOrder) {',
  '  if ($null -ne $windowHost) { break }',
  "  if ($shellName -ceq 'cmd') { $cmdBefore = $true }",
  "  elseif ($shellName -ceq 'pwsh7' -and -not $pwshOk) { $shellPassed += 'pwsh7: PowerShell 7 is not at its standard path, of version 7 or later' }",
  "  elseif ($shellName -ceq 'pwsh7') {",
  `    $pwshPolicy = Read-GroupPolicy '${PWSH_POLICY_KEY}' $true`,
  "    if ($pwshPolicy -eq 'AllSigned' -or $pwshPolicy -eq 'Restricted') { $shellPassed += ('pwsh7: its Group Policy execution policy is ' + $pwshPolicy + ', which runs no unsigned script file') }",
  "    else { $windowHost = 'pwsh7'; $windowShell = $pwsh }",
  '  }',
  "  elseif ($shellName -ceq 'powershell') {",
  `    $windowsPolicy = Read-GroupPolicy '${WINDOWS_POLICY_KEY}' $false`,
  "    if ($windowsPolicy -eq 'AllSigned' -or $windowsPolicy -eq 'Restricted') { $shellPassed += ('powershell: its Group Policy execution policy is ' + $windowsPolicy + ', which runs no unsigned script file') }",
  "    else { $windowHost = 'powershell'; $windowShell = $shellPowershell }",
  '  }',
  '}',
  "$pwshOk = $windowHost -ceq 'pwsh7'",
]

/** The launch shell order, read and walked over the PowerShells: SHELL_ORDER_READ, then SHELL_ORDER_WALK. */
export const SHELL_ORDER_RULE = [...SHELL_ORDER_READ, ...SHELL_ORDER_WALK]

/**
 * The interpreter rule, the lines a launch runs where a window or a tab opens, and the layout script carries for its
 * tabs (scripts/embed-launch.mjs writes them between its marker lines): PWSH_RULE, then SHELL_ORDER_RULE, from
 * `$windowShell` set to Windows PowerShell by its known path, and `$state` to the state folder. It ends with the
 * PowerShell the order takes here in `$windowShell` ($null: none), never cmd: the layout's tabs and a launch's tabs run
 * the slot runner, which is PowerShell. Needs READ_GROUP_POLICY's Read-GroupPolicy. Exported for the live tests, which run
 * their windows in the shell a launch would give them by these very lines.
 */
export const WINDOW_SHELL_RULE = [...PWSH_RULE, ...SHELL_ORDER_RULE]

/**
 * How old a cmd window's batch file (or its start marker) must be before a later launch sweeps it: a day. cmd reads its
 * batch file line by line while the window runs (a wait for the old process, then claude, then its last lines), so one
 * swept while its window still ran would leave that window without its next line.
 */
export const CMD_FILE_STALE_MS = 24 * 60 * 60 * 1000

/**
 * Deletes the window scripts no window ran from `$windowDir` (one left by a launch whose caller's timeout killed
 * it between its write and its watch's end, or by a window killed by someone else before its first line): each
 * window deletes its own as it starts, and its launch deletes it on every refusal, so one older
 * than a stale claim is no one's. Only names of their shape (LAUNCH_ID's and the ending idPath gives them,
 * or the temporary's beside it), and never refused on. Then a cmd window's files the same way (windowCmdPath and its
 * temporary, windowBeganPath), once older than CMD_FILE_STALE_MS: cmd reads its batch file line by line while the window
 * runs, so the file stays while its session may.
 */
const SWEEP_WINDOW_FILES = [
  String.raw`try { if ([IO.Directory]::Exists($windowDir)) { foreach ($staleFile in [IO.Directory]::GetFiles($windowDir)) { if ([IO.Path]::GetFileName($staleFile) -cmatch '${LAUNCH_ID.source.replace(/\$$/, '')}${ID_FILES.window.ending.replace(/\./g, '\\.')}(\.[0-9a-f]{32}\.tmp)?\z' -and ([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($staleFile)).TotalMilliseconds -gt ${CLAIM_STALE_MS}) { try { [IO.File]::Delete($staleFile) } catch { } } } } } catch { }`,
  String.raw`try { if ([IO.Directory]::Exists($windowDir)) { foreach ($staleFile in [IO.Directory]::GetFiles($windowDir)) { if ([IO.Path]::GetFileName($staleFile) -cmatch '${LAUNCH_ID.source.replace(/\$$/, '')}(${ID_FILES.windowCmd.ending.replace(/\./g, '\\.')}(\.[0-9a-f]{32}\.tmp)?|${ID_FILES.windowBegan.ending.replace(/\./g, '\\.')})\z' -and ([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($staleFile)).TotalMilliseconds -gt ${CMD_FILE_STALE_MS}) { try { [IO.File]::Delete($staleFile) } catch { } } } } } catch { }`,
]

/**
 * Deletes the prompt files no tab read from `$promptDir` (#91): one whose tab was refused or never began. A tab's slot
 * runner deletes its own once claude has ended. Only names of their shape (LAUNCH_ID's, and the ending idPath gives
 * them), older than a stale claim, and never refused on.
 */
const SWEEP_PROMPT_FILES = [
  String.raw`try { if ([IO.Directory]::Exists($promptDir)) { foreach ($staleFile in [IO.Directory]::GetFiles($promptDir)) { if ([IO.Path]::GetFileName($staleFile) -cmatch '${LAUNCH_ID.source.replace(/\$$/, '')}${ID_FILES.prompt.ending.replace(/\./g, '\\.')}\z' -and ([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($staleFile)).TotalMilliseconds -gt ${CLAIM_STALE_MS}) { try { [IO.File]::Delete($staleFile) } catch { } } } } } catch { }`,
]

/**
 * How long a tab's launch waits for its slot runner to say it tried to place its own window (#91), placed or not:
 * its place's events (placeSignalName), 10 s at most, and never nearer its deadline than PLACE_DEADLINE_MARGIN_MS, so
 * the launch's own check after it (past the deadline, it withdraws) never takes a tab back for a slow place. An
 * estimate, not a measurement: Windows Terminal opens the tab and starts Windows PowerShell (about a second, from
 * memory), the runner reads its own start (Get-CimInstance) and compiles PLACE_CS (Add-Type: 1 to 2 s, #89's
 * estimate), then places. At the bound the launch answers `launched` all the same, its `place` line saying
 * `unconfirmed`: the tab runs, and the caller's next tab for that window may then arrive before the place, in
 * which case the runner counts two consoles in its window and places nothing, saying so in its pane.
 */
export const PLACE_WAIT_MS = 10_000

/** How near a launch's deadline its wait for a tab's place may run: what the checks after it need, an estimate. */
export const PLACE_DEADLINE_MARGIN_MS = 3000

/**
 * Writes `$inner` whole to `$windowPath`, then names it `$windowFile`: a temporary file beside it, created for
 * this run alone (CreateNew, never a file or a link already there), written, flushed and closed as
 * Install-Launcher writes its own, then moved to its name, never over another (an existing one refuses the
 * move, and is left as it is). UTF-8 with its byte order mark: Windows PowerShell 5.1 reads a script file
 * without one in the ANSI code page, which would garble a folder's non-ASCII name. A temporary this run
 * created goes again on any failure. `$windowFile`, from nothing until then, is what a failed place and a
 * withdrawn window delete: never a file this run didn't write.
 */
const WRITE_WINDOW_FILE = [
  '$windowTemp = $windowPath + "." + [guid]::NewGuid().ToString("N") + ".tmp"',
  '[void][IO.Directory]::CreateDirectory($windowDir)',
  '[byte[]]$windowBytes = [Text.UTF8Encoding]::new($true).GetPreamble() + [Text.UTF8Encoding]::new($true).GetBytes($inner)',
  '$windowStream = [IO.File]::Open($windowTemp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)',
  'try {',
  '  try { $windowStream.Write($windowBytes, 0, $windowBytes.Length); $windowStream.Flush($true) } finally { $windowStream.Dispose() }',
  '  [IO.File]::Move($windowTemp, $windowPath)',
  '} catch { try { [IO.File]::Delete($windowTemp) } catch { }; throw }',
  '$windowFile = $windowPath',
]

/**
 * A cmd window's batch file, as WRITE_WINDOW_FILE writes a window's script: `$cmdText` whole to `$cmdPath` through a
 * temporary created for this run alone, then `$windowFile`. UTF-8 with no byte order mark (cmd would read one as part of
 * its first command); the batch file's second line sets the console's code page to UTF-8 (65001), so the lines after it
 * read a folder's non-ASCII name whole.
 */
const WRITE_CMD_FILE = [
  '$windowTemp = $cmdPath + "." + [guid]::NewGuid().ToString("N") + ".tmp"',
  '[void][IO.Directory]::CreateDirectory($windowDir)',
  '[byte[]]$windowBytes = [Text.UTF8Encoding]::new($false).GetBytes($cmdText)',
  '$windowStream = [IO.File]::Open($windowTemp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)',
  'try {',
  '  try { $windowStream.Write($windowBytes, 0, $windowBytes.Length); $windowStream.Flush($true) } finally { $windowStream.Dispose() }',
  '  [IO.File]::Move($windowTemp, $cmdPath)',
  '} catch { try { [IO.File]::Delete($windowTemp) } catch { }; throw }',
  '$windowFile = $cmdPath',
]

/** A value a cmd window's batch file may not hold: cmd expands `%` in every line, and `"` would end a quoted path. */
const CMD_UNSAFE = /[%"]/

/**
 * A cmd window's batch file, from checked literals: `head` (the code page, the start marker, the title and the launch
 * environment), `account` (the account prompt's skip, put in only when the launch's own run of ACCOUNT_CHECK says the
 * prompt would show), `middle` (the wait for the old process, the claim, the folder) and, around claude.exe's path, which
 * the launch's run finds (FIND_CLAUDE), `tail` (its arguments, then the closing lines). Each part ends with CRLF. Throws on
 * a value that holds `%` or `"` (the caller checks first: such a launch never takes cmd).
 */
export function cmdWindowParts(v: { id: string; kind: 'resume' | 'start'; name?: string; folder: string; state: string; by: string; launch: string; system: string; waitFor?: ProcessRef; remoteControl?: string }): { readonly head: string; readonly account: string; readonly middle: string; readonly tail: string } {
  for (const [what, value] of [['the folder', v.folder], ['the state folder', v.state], ['the System32 folder', v.system]] as const) {
    if (CMD_UNSAFE.test(value)) throw new Error(`${what} ${JSON.stringify(value)} holds a % or a double quote, which a cmd window's batch file can't carry`)
  }
  if (!SESSION_ID.test(v.id) || !LAUNCH_ID.test(v.launch) || !CLAIM_BY.test(v.by)) throw new Error("a cmd window takes a session id and a launch's own claim")
  if (v.name !== undefined && !AREA_NAME.test(v.name)) throw new Error(`not a session name: ${JSON.stringify(v.name)}`)
  if (v.remoteControl !== undefined && !AREA_NAME.test(v.remoteControl)) throw new Error(`not a session name: ${JSON.stringify(v.remoteControl)}`)
  if (v.waitFor !== undefined && !isPid(v.waitFor.pid)) throw new Error('the process to wait for is not a pid')
  const sys = v.system.replace(/\\+$/, '')
  const resume = v.kind === 'resume'
  const doing = resume ? 'resumed' : 'started'
  const lines = (...all: string[]): string => all.map(line => `${line}\r\n`).join('')
  // The folder as `if exist` reads a folder: with its trailing backslash.
  const folderDir = v.folder.endsWith('\\') ? v.folder : `${v.folder}\\`
  const head = lines(
    '@echo off',
    `"${sys}\\chcp.com" 65001 >nul`,
    `type nul > "${windowBeganPath(v.state, v.launch)}"`,
    'setlocal',
    `title ${v.name ?? `resume-${v.id.slice(0, 8)}`}`,
    // Its session is in no tab of a named window, as a plain window's script says.
    'set "CLAUDE_SELF_TOOLS_WT_WINDOW="',
    'set "CLAUDE_SELF_TOOLS_WT_TAB="',
    ...[...LAUNCH_ENV_CLEAR, ...LAUNCH_ENV_DROP].map(name => `set "${name}="`),
    ...Object.entries(LAUNCH_ENV_SET).map(([name, value]) => `set "${name}=${value}"`),
  )
  const account = lines(`set "${ACCOUNT_SKIP_VAR}=1"`, 'echo This conversation was started on another account or organization than this login, so its account prompt is skipped for this run.')
  const pid = v.waitFor?.pid
  /** The line that looks for this launch's claim in the lock file: errorlevel 1 when the lock is gone or names another. */
  const claimLook = `"${sys}\\findstr.exe" /l /c:"\\"by\\":\\"${v.by}\\"" "${claimPath(v.state, v.id)}" >nul 2>nul`
  const middle = lines(
    ...(pid === undefined
      ? []
      : [
          `echo Waiting for the old Claude Code process ${pid} to exit, then ${resume ? 'resuming' : 'starting'} session ${v.id} here.`,
          // Running while tasklist lists it; gone only once tasklist, which answered, lists it no more: a tasklist that
          // fails is no reading that it has gone, and the wait goes on, at most WAIT_SECONDS rounds, one second each at least.
          // Each round reads the claim: a move taken back (its claim gone, or naming another) ends the wait at once.
          'set /a waits=0',
          ':wait',
          `"${sys}\\tasklist.exe" /FI "PID eq ${pid}" /NH /FO CSV 2>nul | "${sys}\\find.exe" """${pid}""" >nul`,
          'if not errorlevel 1 goto waitmore',
          `"${sys}\\tasklist.exe" /FI "PID eq ${pid}" /NH >nul 2>nul`,
          'if not errorlevel 1 goto gone',
          ':waitmore',
          claimLook,
          'if errorlevel 1 goto unclaimed',
          'set /a waits+=1',
          `if %waits% geq ${WAIT_SECONDS} goto waitedlong`,
          `"${sys}\\timeout.exe" /t 1 /nobreak >nul`,
          'goto wait',
          ':gone',
        ]),
    // The claim must still name this launch: another switch, restart or launch that took it over wins.
    claimLook,
    'if errorlevel 1 goto unclaimed',
    `if not exist "${folderDir}" goto nofolder`,
    `cd /d "${v.folder}"`,
    'if errorlevel 1 goto nofolder',
  )
  const args = [resume ? `--resume ${v.id}` : `--session-id ${v.id}`, ...(v.name === undefined ? [] : [`--name ${v.name}`]), ...(v.remoteControl === undefined ? [] : [`--remote-control ${v.remoteControl}`])].join(' ')
  const tail = lines(
    ` ${args}`,
    'if errorlevel 1 pause',
    'echo Claude Code ended. This window stays at a cmd prompt: close it, or type exit.',
    'goto :eof',
    ':unclaimed',
    `echo The session is not ${doing} here: the claim on it no longer names this window. Nothing was started.`,
    'pause',
    'exit /b 1',
    ...(pid === undefined
      ? []
      : [
          ':waitedlong',
          `echo The session is not ${doing} here: the old Claude Code process ${pid} had not exited after ${WAIT_SECONDS / 60} minutes. Nothing was started.`,
          'pause',
          'exit /b 1',
        ]),
    ':nofolder',
    `echo The session is not ${doing} here: its folder "${v.folder}" is not there. Nothing was started.`,
    'pause',
    'exit /b 1',
  )
  return { head, account, middle, tail }
}

/**
 * Watches `$window` until it begins: its first line sets `$windowSignal`, the event this launch alone created,
 * which nothing else can set for it (a file someone else removed could look like a begun window; this can't).
 * Each look reads whether the window has ended before whether the signal is set, so a window that ended
 * without setting it never ran its first line, whatever the timing, and whether its file is still there or
 * not. Between looks it waits on the signal, 100 ms at a time. The watch ends at WINDOW_START_MS, or at the
 * launch's `deadline` when that comes first. Not begun by then: the window is ended through the handle this
 * run holds (Kill, then up to 2 s for it to go), and whether it has gone is read again after that wait. With no
 * handle held (one that couldn't be read), it is not ended: a kill by process id could end another process
 * that took the id. A window that couldn't be ended (no handle, a Kill that failed, one not gone after the
 * wait), if it begins after all, finds no signal and its claim given back, so its own claim check resumes
 * nothing. Both the ended and the unbegun window throw, the words saying what happened, "ended" only when it
 * has gone: the place's catch deletes the file if it is there and refuses `place`, its claim given back, and
 * the caller's session goes on. `$windowHeld` is whether the window's Handle was read, taken at once so its
 * end and exit code are its own, never a later process's. A cmd window (the shell order's cmd host) can set no
 * event: its first act creates its start marker, `$windowBegan` (windowBeganPath, a file this run made sure was not
 * there before it started the window), and the watch takes either as the window begun, read after its end alike.
 */
function watchWindowStart(deadline: number | undefined): string[] {
  return [
    '$windowHeld = $false',
    'try { $windowHeld = $null -ne $window.Handle } catch { $windowHeld = $false }',
    `$windowLimit = ${WINDOW_START_MS}`,
    ...(deadline === undefined ? [] : [`$windowLimit = [math]::Min($windowLimit, [math]::Max(0, ${deadline} - [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))`]),
    '$windowWatch = [Diagnostics.Stopwatch]::StartNew()',
    'while ($true) {',
    '  $windowEnded = $false',
    '  try { $windowEnded = $true -eq $window.HasExited } catch { $windowEnded = $false }',
    '  if ($windowSignal.WaitOne(0) -or ($null -ne $windowBegan -and [IO.File]::Exists($windowBegan))) { break }',
    '  if ($windowEnded) { $windowCode = "unknown"; if ($windowHeld) { try { $windowExit = $window.ExitCode; if ($null -ne $windowExit) { $windowCode = "" + $windowExit } } catch { } }; throw ("the window ended before its first line ran (exit code " + $windowCode + "; an antivirus or an execution policy may have stopped it)") }',
    '  if ($windowWatch.ElapsedMilliseconds -ge $windowLimit) {',
    '    $windowSecs = [math]::Round($windowWatch.Elapsed.TotalSeconds, 1)',
    '    $windowGone = $false',
    '    if ($windowHeld) { try { $window.Kill() } catch { }; try { [void]$window.WaitForExit(2000) } catch { }; try { $windowGone = $true -eq $window.HasExited } catch { $windowGone = $false } }',
    '    if ($windowGone) { throw ("the window had not begun " + $windowSecs + " s after it started, so it was ended; the session goes on here, and trying again is reasonable") }',
    '    throw ("the window had not begun " + $windowSecs + " s after it started, and could not be ended; its claim is given back, so it resumes nothing; the session goes on here, and trying again is reasonable")',
    '  }',
    '  [void]$windowSignal.WaitOne(100)',
    '}',
  ]
}

/**
 * The launch: `{ argv, stdin }` for `$.process.run` (powershellCall: Windows PowerShell by its known
 * path, the fixed bootstrap, the script on standard input). Throws on any input that isn't what it
 * must be (checkLaunch), so nothing else is spliced into the script. Read the answer with parseLaunch.
 */
export function launch(input: LaunchInput): { readonly argv: readonly string[]; readonly stdin: string } {
  return powershellCall(input.powershell, launchScriptText(input))
}

/** The launch script itself: launch()'s standard input. */
export function launchScriptText(input: LaunchInput): string {
  const v = checkLaunch(input)
  const where = v.where
  const transport = where === 'auto' ? 'auto' : 'pane' in where ? 'pane' : 'slot' in where ? 'slot' : 'tab' in where ? 'tab' : 'window'
  /** A slot's record for a runner this launch doesn't run under: an idle slot elsewhere. */
  const elsewhere = where !== 'auto' && 'slot' in where && v.waitFor === undefined
  const usesWindow = transport === 'window' || transport === 'auto'
  // A window or 'auto' names a launch's claim (checkLaunch): its uuid names the window's own script, its file,
  // and its start signal.
  const windowed = usesWindow
    ? (() => {
        const launchId = input.claim.slice('launch:'.length)
        const file = windowScriptPath(v.state, launchId)
        const signal = windowSignalName(launchId)
        const inner = windowScript({ id: v.id, kind: input.kind, ...(input.name === undefined ? {} : { name: input.name }), folder: v.folder, state: v.state, configDirs: v.configDirs, by: input.claim, file, signal, ...(v.waitFor === undefined ? {} : { waitFor: v.waitFor }), ...(input.left === undefined ? {} : { left: input.left }), ...(v.remoteControl === undefined ? {} : { remoteControl: v.remoteControl }), ...(v.promptFile === undefined ? {} : { promptFile: v.promptFile }), ...(v.place === undefined ? {} : { place: v.place }) })
        return { file, signal, inner }
      })()
    : undefined
  const say = (line: string): string => `[Console]::Out.WriteLine(${line})`
  /**
   * Whether a window opens, as the script decides it (undefined: always, a plain window's launch). A named
   * window opens one only when it falls back to the plain window ($slotFallback says why); 'auto' only when
   * it doesn't go to this pane's slot. A ticket, a slot's record and a tab open none.
   */
  const opensWindow = transport === 'auto' ? "$transport -eq 'window'" : transport === 'window' && v.wtParts !== undefined ? '$null -ne $slotFallback' : undefined
  /** Lines that run only where a window opens: as they are for a plain window's launch, else inside the script's own test (opensWindow). */
  const whereWindowOpens = (body: readonly string[]): string[] => (opensWindow === undefined ? [...body] : [`if (${opensWindow}) {`, ...body.map(line => `  ${line}`), '}'])
  /** Whether this launch looks at a slot runner (this pane's, 'auto''s, or an idle one elsewhere): PWSH_RULE, SLOT_SHELL and the launch shell order's read run first, once. */
  const looksAtSlot = transport === 'slot' || transport === 'auto'
  /** Whether this launch may start a shell of its own: a window (plain, named or 'auto''s) or a tab. */
  const picksShell = windowed !== undefined || v.wtParts !== undefined
  /**
   * The host of a window or a tab, chosen before anything is claimed (the account-copy check it reads may first write
   * resolve-cache.json and create the state folder), by the launch shell order (SHELLS,
   * launch-shells.json, read at this run): its PowerShells walked in its order (WINDOW_SHELL_RULE: PowerShell 7 by its
   * standard path while its own Group Policy execution policy runs an unsigned script file; Windows PowerShell by its
   * known path while its own does). The window script, claude-launch.ps1, the claude wrapper and the slot runner run in
   * either; the wrapper's pane file names it. A tab and a named window choose always (a named window's tab and its plain
   * fallback both run in it); 'auto' only where its window opens, from the PWSH_RULE and the order its slot look read.
   * Where a window opens, cmd may then host it (cmdChoice). A first prompt's checks read `$pwshOk` as chosen here.
   */
  const chooseShell = !picksShell
    ? []
    : [
        '$windowShell = ' + literal(input.powershell),
        ...(transport === 'auto' ? whereWindowOpens(SHELL_ORDER_WALK) : WINDOW_SHELL_RULE),
      ]
  /** Windows' System32 folder, from Windows PowerShell's known path (POWERSHELL_PATH): cmd.exe's, and its tools'. */
  const system32 = input.powershell.slice(0, -'\\WindowsPowerShell\\v1.0\\powershell.exe'.length)
  /** A launch whose window cmd may host, as the order says: its folder and state folder hold no `%` (nor `"`, which no folder holds); else why not. */
  const cmdValueFault = [v.folder, v.state].find(value => CMD_UNSAFE.test(value))
  /** The folder and the first config folder a cmd window's account checks read: the same for the copy check (cmdChoice) and the prompt check (cmdWrite). */
  const cmdFolder = v.folder.length > 3 ? v.folder.replace(/\\+$/, '') : v.folder
  const cmdConfig = v.configDirs[0] as string
  /**
   * A cmd window's batch file (cmdWindowParts), for a launch whose window cmd may host: none for a first prompt's
   * launch (cmd would read % ^ & ! in the prompt: cmdChoice leaves cmd out for it, so its window never runs under cmd).
   */
  const cmdParts =
    windowed === undefined || cmdValueFault !== undefined || v.promptFile !== undefined
      ? undefined
      : cmdWindowParts({ id: v.id, kind: input.kind, ...(input.name === undefined ? {} : { name: input.name }), folder: v.folder, state: v.state, by: input.claim, launch: input.claim.slice('launch:'.length), system: system32, ...(v.waitFor === undefined ? {} : { waitFor: v.waitFor }), ...(v.remoteControl === undefined ? {} : { remoteControl: v.remoteControl }) })
  /**
   * Where a window opens, whether cmd hosts it (the launch shell order's cmd): for a start or a resume of another
   * process (no waitForExit), when the order names cmd before every PowerShell usable here; for a move that replaces its
   * caller (a restart, a switch), only when no PowerShell in the order is usable. And only when its batch file can carry
   * this launch (no `%` in the folder or the state folder), cmd.exe is in System32, and the claude it would run is a
   * claude.exe (FIND_CLAUDE, as claude-launch.ps1 finds it) whose path holds no `%`. A window under cmd runs claude itself
   * from its batch file (cmdWindowParts). `$hostWhy` says why, for the answer's `host cmd` line.
   */
  const cmdChoice =
    windowed === undefined
      ? []
      : whereWindowOpens([
          `$cmdExe = ${literal(`${system32}\\cmd.exe`)}`,
          `$cmdFault = ${cmdValueFault !== undefined ? literal(`the folder or the state folder (${cmdValueFault}) holds a %, which cmd reads as its own`) : v.promptFile !== undefined ? literal("a first prompt goes on claude's command line, and cmd would read % ^ & ! in it as its own") : '$null'}`,
          "if ($cmdBefore -and $null -eq $cmdFault -and -not (Test-Path -LiteralPath $cmdExe -PathType Leaf)) { $cmdFault = 'cmd.exe is not at ' + $cmdExe }",
          'if ($cmdBefore -and $null -eq $cmdFault) {',
          ...FIND_CLAUDE.map(line => `  ${line}`),
          "  if ($null -eq $exe) { $cmdFault = 'no claude.exe was found (in %USERPROFILE%\\.local\\bin, or on PATH) for it to run' }",
          "  elseif ([IO.Path]::GetExtension([string]$exe) -ine '.exe') { $cmdFault = 'the claude found here is ' + $exe + ', and a cmd window runs a claude.exe alone' }",
          "  elseif ($exe.IndexOf('%') -ge 0 -or $exe.IndexOf([char]34) -ge 0) { $cmdFault = 'the path of the claude found here, ' + $exe + ', holds a % or a double quote, which a batch file cannot carry' }",
          '}',
          // A resume goes to the conversation's newest account copy (ACCOUNT_COPY_RESOLVE, as claude-launch.ps1 takes it). A cmd
          // window has no resolver, so a copy that moves the id keeps cmd out: the window goes to the next PowerShell, or is refused.
          ...(input.kind === 'resume'
            ? [
                ...ACCOUNT_COPY_RESOLVE,
                'if ($cmdBefore -and $null -eq $cmdFault) {',
                `  try { $cmdCopy = Resolve-AccountCopy $id ${literal(cmdFolder)} ${literal(cmdConfig)}; if ($cmdCopy.id -cne $id) { $cmdFault = ${literal('a newer account copy of this conversation is what a resume opens, and a cmd window has no resolver for it')} } } catch { $cmdFault = 'the account copy check could not run (' + $_.Exception.Message + ')' }`,
                '}',
              ]
            : []),
          v.waitFor === undefined ? "if ($cmdBefore -and $null -eq $cmdFault) { $windowHost = 'cmd'; $pwshOk = $false }" :"if ($null -eq $windowHost -and $cmdBefore -and $null -eq $cmdFault) { $windowHost = 'cmd'; $pwshOk = $false }",
          "if ($windowHost -ceq 'cmd') { $hostWhy = 'the launch order (' + ($shellOrder -join ', ') + '; ' + $shellOrderFrom + ') ' + $(if ($null -ne $windowShell) { 'puts cmd before ' + $windowShell } else { 'has no PowerShell usable here' + $(if ($shellPassed.Count -gt 0) { ' (' + ($shellPassed -join '; ') + ')' } else { '' }) }) + '. Under cmd the session has no claude wrapper (a later restart or switch of it opens a new window), no place of its own and no first prompt, and its window stays at a cmd prompt once claude ends' }",
        ])
  /** What cmd says when nothing hosts a place: not in the order, or why it can't host it there. */
  const cmdSaid = (here: string | undefined): string => `$(if (-not $cmdBefore) { 'cmd: not in the order' } else { 'cmd: ' + ${here === undefined ? '$cmdFault' : literal(here)} })`
  /** The refusal `policy` where nothing in the order hosts a place: each shell passed over, and why. */
  const refuseNoHost = (place: string, cmd: string): string =>
    `if ($null -eq $windowHost) { Refuse 'policy' ($tool + ': no shell in the launch order (' + ($shellOrder -join ', ') + '; ' + $shellOrderFrom + ') can host ${place} here: ' + ((@($shellPassed) + @(${cmd})) -join '; ')) }`
  /**
   * The refusal `policy`, before anything is claimed, the old process still running (the account-copy check may first write
   * resolve-cache.json): nothing in the launch
   * order can host the place. A PowerShell whose Group Policy execution policy runs no unsigned script file (AllSigned,
   * Restricted) would end the window on its error before its script's first line, with the old process gone; a tab, a
   * named window's tab and a slot run the slot runner, which is PowerShell, so cmd never hosts them. A plain window, or
   * a named window's or 'auto''s where it opens one, refuses only where cmd can't host it either. A first prompt is never
   * hosted by cmd (cmd would read % ^ & ! in it as its own): cmdChoice names that as cmd's fault, and the window goes to the
   * next usable PowerShell, or is refused `policy` when there is none.
   */
  const refusePolicy =
    windowed === undefined
      ? v.wtParts === undefined
        ? []
        : [refuseNoHost('a tab', cmdSaid('a tab runs its session through the slot runner, which is PowerShell'))]
      : v.wtParts !== undefined
        ? [refuseNoHost('a named window', `$(if ($null -ne $slotFallback) { ${cmdSaid(undefined)} } else { ${cmdSaid("a named window's tab runs its session through the slot runner, which is PowerShell")} })`)]
        : whereWindowOpens([refuseNoHost('a new window', cmdSaid(undefined))])
  /** A slot's record under a launch order with no PowerShell in it: refused `policy` (a slot runs the slot runner, which is PowerShell). */
  const refuseSlot =
    transport === 'slot'
      ? [`if (@($shellOrder | Where-Object { $_ -cne 'cmd' }).Count -eq 0) { Refuse 'policy' ($tool + ': the launch order (' + ($shellOrder -join ', ') + '; ' + $shellOrderFrom + ') names no PowerShell, and a slot runs its session through the slot runner, which is PowerShell') }`]
      : []
  /**
   * A cmd window's batch file, written in the place's own run (after the claim), as a window's script is: the account
   * prompt's skip put in only when this run's own look (ACCOUNT_CHECK, on the first config folder) says the prompt would
   * stop the resume, and claude.exe's path as cmdChoice found and checked it.
   */
  const cmdWrite =
    cmdParts === undefined || windowed === undefined
      ? []
      : [
          `$windowBegan = ${literal(windowBeganPath(v.state, input.claim.slice('launch:'.length)))}`,
          `$cmdPath = ${literal(windowCmdPath(v.state, input.claim.slice('launch:'.length)))}`,
          '$cmdAccount = $false',
          ...(input.kind === 'resume'
            ? [...ACCOUNT_CHECK, `try { $cmdAccount = Test-AccountPrompt $id ${literal(cmdFolder)} ${literal(cmdConfig)} } catch { $cmdAccount = $false }`]
            : []),
          `$cmdText = ${literal(cmdParts.head)} + $(if ($cmdAccount) { ${literal(cmdParts.account)} } else { '' }) + ${literal(cmdParts.middle)} + [char]34 + $exe + [char]34 + ${literal(cmdParts.tail)}`,
          ...WRITE_CMD_FILE,
        ]
  /**
   * The window, placed: its script written whole to its own file, then started by Start-Process with -File,
   * then watched until it begins. Never a self-unpacking -EncodedCommand (GZip, base64, [scriptblock]::Create),
   * which an antivirus hooked into AMSI blocks before a line runs; nor the script itself on the command line,
   * which as -EncodedCommand is past Windows' 32,767 characters. Under cmd (the launch shell order's), its batch file
   * in place of the script, started by cmd.exe /d /v:off /s /k, and watched for its start marker too.
   */
  const openWindow =
    windowed === undefined
      ? []
      : [
          `$inner = ${literal(windowed.inner)}`,
          `$windowPath = ${literal(windowed.file)}`,
          '$windowDir = [IO.Path]::GetDirectoryName($windowPath)',
          ...SWEEP_WINDOW_FILES,
          ...(cmdParts === undefined ? WRITE_WINDOW_FILE : ["if ($windowHost -cne 'cmd') {", ...WRITE_WINDOW_FILE.map(line => `  ${line}`), '} else {', ...cmdWrite.map(line => `  ${line}`), '}']),
          // The window's start signal (windowSignalName): a named event, manual reset and not set, created now for
          // this launch alone. An event of that name already there is not this run's own: the place is refused, as
          // CreateNew refuses a file already there. Disposed on every path once the watch is over. .NET calls, in
          // .NET Framework 4 (Windows PowerShell 5.1, which runs this script): the constructor
          // EventWaitHandle(Boolean, EventResetMode, String, out Boolean), WaitOne(Int32) and Dispose().
          `$windowSignalName = ${literal(windowed.signal)}`,
          '$windowSignalNew = $false',
          '$windowSignal = [Threading.EventWaitHandle]::new($false, [Threading.EventResetMode]::ManualReset, $windowSignalName, [ref]$windowSignalNew)',
          'try {',
          '  if (-not $windowSignalNew) { throw ("the start signal " + $windowSignalName + " was there already, and only an event this launch creates is its own") }',
          // -ExecutionPolicy Bypass, for this window's scripts alone (claude-launch.ps1 clears it again before
          // claude): the window runs claude-launch.ps1 only with the SHA-256 it pins, checked right before, a
          // stronger check than RemoteSigned's; under RemoteSigned, a downloaded file's mark (Zone.Identifier)
          // on the script would make the run throw after the old process has gone. The claude wrapper's copy
          // asks no policy at all: claude-launch.ps1 checks its bytes and runs them. Windows PowerShell's
          // Start-Process joins the arguments into one command line as they are: the path goes in quotes (the
          // state folder holds none, and the path ends in .ps1, never a backslash).
          ...(cmdParts === undefined
            ? [`  $window = Start-Process -FilePath $windowShell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $windowFile + '"') -PassThru`]
            : [
                "  if ($windowHost -cne 'cmd') {",
                `    $window = Start-Process -FilePath $windowShell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $windowFile + '"') -PassThru`,
                '  } else {',
                // Its start marker, which only its window makes: one there already is not this launch's.
                "    if ([IO.File]::Exists($windowBegan)) { throw ('the start marker ' + $windowBegan + ' was there already, and only a marker this launch' + [char]39 + 's window makes is its own') }",
                // /d: no AutoRun; /v:off: ! is no expansion; /s /k with the path in doubled quotes: cmd strips the outer
                // pair and runs the quoted path, whatever it holds but % and ", and stays at its prompt once the file ends.
                `    $window = Start-Process -FilePath $cmdExe -ArgumentList '/d', '/v:off', '/s', '/k', ('""' + $windowFile + '""') -PassThru`,
                '  }',
              ]),
          ...watchWindowStart(v.deadline).map(line => `  ${line}`),
          '} finally { $windowSignal.Dispose() }',
          `$placed = "window - " + $window.Id`,
          ...(cmdParts === undefined ? [] : ['if ($null -ne $windowBegan) { try { [IO.File]::Delete($windowBegan) } catch { } }']),
        ]
  /** The uuid of a launch's own claim (launch:<uuid>): it names a tab's prompt file and its place's events. */
  const launchUuid = input.claim.startsWith('launch:') ? input.claim.slice('launch:'.length) : undefined
  /**
   * #91: a tab that places its own window (-Place): two events this launch alone creates, unset, before wt starts the
   * tab, as a window's start signal is made (an event of either name already there is not this run's own, and refuses
   * the place). The tab's slot runner sets one once it has tried (placeSignalName); this run waits for either, at most
   * PLACE_WAIT_MS and never nearer its deadline than PLACE_DEADLINE_MARGIN_MS, then says which in its `place` line. So
   * a caller's next tab for that window comes after the place, or after the bound. Nothing here acts on a window.
   */
  const placeEvents = v.tabPlace === undefined || launchUuid === undefined ? undefined : { placed: placeSignalName(launchUuid, 'placed'), unplaced: placeSignalName(launchUuid, 'unplaced') }
  const makePlaceEvents =
    placeEvents === undefined
      ? []
      : [
          '$placedNew = $false',
          '$unplacedNew = $false',
          `$placedSignal = [Threading.EventWaitHandle]::new($false, [Threading.EventResetMode]::ManualReset, ${literal(placeEvents.placed)}, [ref]$placedNew)`,
          `$unplacedSignal = [Threading.EventWaitHandle]::new($false, [Threading.EventResetMode]::ManualReset, ${literal(placeEvents.unplaced)}, [ref]$unplacedNew)`,
          'if (-not $placedNew -or -not $unplacedNew) { throw ("a place signal of this launch was there already, and only an event this launch creates is its own") }',
        ]
  const waitPlace =
    placeEvents === undefined
      ? []
      : [
          `$placeLimit = ${PLACE_WAIT_MS}`,
          ...(v.deadline === undefined ? [] : [`$placeLimit = [math]::Min($placeLimit, [math]::Max(0, ${v.deadline} - ${PLACE_DEADLINE_MARGIN_MS} - [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))`]),
          '$placeSeen = [Threading.WaitHandle]::WaitAny([Threading.WaitHandle[]]@($placedSignal, $unplacedSignal), [int]$placeLimit)',
          "if ($placeSeen -eq 0) { $placeSaid = 'placed' } elseif ($placeSeen -eq 1) { $placeSaid = 'unplaced its first tab did not place it, and says why in its pane' } else { $placeSaid = 'unconfirmed its first tab did not say within ' + [math]::Round($placeLimit / 1000, 1) + ' s that it had tried' }",
          '$placedSignal.Dispose()',
          '$unplacedSignal.Dispose()',
        ]
  /** A tab or a named window: its line in the PowerShell chosen (wtTabLines), its stamp set first (wt forwards it), the slot script's hash checked right before, then wt.exe with one string. */
  const openWt =
    v.wtParts === undefined || v.stamp === undefined
      ? []
      : [
          ...wtTabLines(v.wtParts),
          `$env:CLAUDE_SELF_TOOLS_WT_WINDOW = ${literal(v.stamp.window)}`,
          `$env:CLAUDE_SELF_TOOLS_WT_TAB = ${literal(v.stamp.tab)}`,
          ...makePlaceEvents,
          `if ((Get-Sha256 $slotScript) -cne '${SLOT_SCRIPT_SHA256}') { throw ("the slot runner is not at " + $slotScript + " with the SHA-256 this plugin ships") }`,
          '$window = Start-Process $wtExe -ArgumentList $wtLine -PassThru',
          ...waitPlace,
          `$placed = '${transport} ${v.label ?? ''}'`,
        ]
  const leftField = input.left === undefined ? '' : 'size' in input.left ? `; left = [ordered]@{ size = ${input.left.size}; mtime = ${input.left.mtime} }` : `; left = [ordered]@{ exitAt = ${input.left.exitAt} }`
  /** Remote Control's name (checked, AREA_NAME), which the slot runner hands claude-launch.ps1 as -RemoteControl <name>. */
  const rcField = v.remoteControl === undefined ? '' : `rc = '${v.remoteControl}'; `
  /** The slot's record: the conversation, its folder, when, Remote Control's name, the config folders the runner's re-check also reads, the launcher it runs by this release's pin (put in place below, before the record), and a left record's stat. */
  const writeRecord = [
    // The slot asked for, by the path built from its checked id; or, for 'auto', the slot found here,
    // whose id the script made of two numbers.
    where !== 'auto' && 'slot' in where ? `$final = ${literal(slotRecordPath(v.state, where.slot))}` : '$final = Join-Path $state ("slots\\" + $slot["id"] + ".next.json")',
    input.kind === 'start'
      ? `$text = [ordered]@{ v = 1; start = $id; name = '${input.name}'; folder = $folder; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); ${rcField}configDirs = [object[]]$configDirs; launcher = '${LAUNCH_SCRIPT_SHA256}' } | ConvertTo-Json -Compress`
      : `$text = [ordered]@{ v = 1; resume = $id; ${input.name === undefined ? '' : `name = '${input.name}'; `}folder = $folder; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); ${rcField}configDirs = [object[]]$configDirs; launcher = '${LAUNCH_SCRIPT_SHA256}'${leftField} } | ConvertTo-Json -Compress -Depth 3`,
    // A slot elsewhere: CreateNew, so that of a switch and a launch racing for it, one wins, and a record
    // already there refuses; the runner reads it only once this handle lets go. This pane's own: whole, by
    // a move or a replace (a withdrawn record of its own may sit there until claude exits).
    ...(elsewhere
      ? [
          '[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($final))',
          '$recordStream = [IO.File]::Open($final, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)',
          'try { $recordBytes = [Text.Encoding]::UTF8.GetBytes($text); $recordStream.Write($recordBytes, 0, $recordBytes.Length); $recordStream.Flush($true) } finally { $recordStream.Dispose() }',
        ]
      : WRITE_WHOLE),
    '$placed = "slot " + $slot["id"]',
  ]
  /** The claude wrapper's ticket, written whole. */
  const writeTicket = [
    `$final = ${literal(where !== 'auto' && 'pane' in where ? (paneTicketPath(v.state, where.pane.token) ?? '') : '')}`,
    `$text = ${literal(v.ticket ?? '')}`,
    ...WRITE_WHOLE,
    `$placed = 'pane ${v.label ?? ''}'`,
  ]
  /** This pane's slot runner, verified, and the folder its runner takes: absolute, no quote, the conversation's own. */
  const slotCheck = [
    ...GET_BEACON,
    ...FIND_SLOT,
    '$slotFallback = $null',
    'if ($null -ne $slot -and -not $slotOk) { if ($null -ne $slotHashError) { $slotFallback = "slot hash unreadable: " + $slotHashError } elseif ($slotStale) { $slotFallback = "this pane" + [char]39 + "s slot runner does not say it reads records at the shipped hash: it was left with Ctrl+C, or it runs an older copy (restart the pane)" } else { $slotFallback = "this pane" + [char]39 + "s claude-slot.ps1 has another SHA-256 than the one shipped" } }',
    'if ($slotSeen) { $slotFallback = "this pane runs claude-slot.ps1 some other way than the slot runner the plugin recognises (Windows PowerShell, or PowerShell 7 at its standard path, with -File and the script" + [char]39 + "s absolute path), so it is no slot" }',
    ...(input.kind === 'start'
      ? []
      : [
          'if ($slotOk) {',
          '  $projectName = [regex]::Replace($folder, "[^A-Za-z0-9]", "-")',
          '  $inProject = $false',
          '  foreach ($dir in $configDirs) { if ($projectName.Length -le 200 -and (Test-Path -LiteralPath (Join-Path $dir ("projects\\" + $projectName + "\\" + $id + ".jsonl")) -PathType Leaf)) { $inProject = $true } }',
          '  if (-not $inProject) { $slotOk = $false; $slotFallback = "the folder is not one the slot runner takes: no transcript of the conversation under its project" }',
          '}',
        ]),
  ]
  /** A tab or a named window: Windows Terminal new enough for a stamp, read after the module path's reset, and the slot script in its one place with the shipped hash. */
  const wtCheck =
    v.wtParts === undefined
      ? []
      : [
          ...READ_WT_VERSION,
          `$slotScript = ${literal(slotScriptPath(v.state))}`,
          // By its full path, under the state folder's parent: a bare name would search the conversation's own folder too.
          "$wtExe = Join-Path (Split-Path -Parent $state) 'Microsoft\\WindowsApps\\wt.exe'",
          `$wtOld = $null -eq $wtVersion -or $wtVersion -lt [version]'${WT_MIN.stamps}' -or -not (Test-Path -LiteralPath $wtExe -PathType Leaf)`,
          // #91: every tab's launch sweeps the prompt files no tab read, a prompt of its own or not (their folder, promptPath's).
          ...(launchUuid === undefined ? [] : [`$promptDir = [IO.Path]::GetDirectoryName(${literal(promptPath(v.state, launchUuid))})`, ...SWEEP_PROMPT_FILES]),
          `$slotAway = (Get-Sha256 $slotScript) -cne '${SLOT_SCRIPT_SHA256}'`,
          ...(transport === 'tab' || input.noPlainFallback === true
            ? [
                // A tab; or a named window with a better place after it than a plain window (a hosted
                // window's own ticket): refused, so the caller tries that place next.
                `if ($wtOld) { Refuse 'wt' ($tool + ': a ${transport === 'tab' ? 'tab' : 'named window'} needs Windows Terminal ${WT_MIN.stamps} or later') }`,
                "if ($slotAway) { Refuse 'slotscript' ($tool + ': the slot runner is not at ' + $slotScript + ' with the SHA-256 this plugin ships: copy it there, unchanged') }",
                ...(transport === 'tab' ? [] : ['$slotFallback = $null']),
              ]
            : [
                // A named window without them: the plain window, saying why.
                '$slotFallback = $null',
                `if ($wtOld) { $slotFallback = "Windows Terminal ${WT_MIN.stamps} or later is not here, so a plain window, not the one named" } elseif ($slotAway) { $slotFallback = "the slot runner is not at " + $slotScript + " with the SHA-256 this plugin ships, so a plain window, not the one named" }`,
              ]),
        ]
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    `$tool = '${v.tool}'`,
    `$id = '${v.id}'`,
    `$folder = ${literal(v.folder)}`,
    `$state = ${literal(v.state)}`,
    `$configDirs = @(${v.configDirs.map(literal).join(', ')})`,
    `$by = '${input.claim}'`,
    `$claimPath = ${literal(claimPath(v.state, v.id))}`,
    `$launchPath = ${literal(launchScriptPath(v.state))}`,
    `$handPath = ${literal(launchHandPath(v.state))}`,
    '$taken = $false',
    '$final = $null',
    '$window = $null',
    // #91: a tab's first prompt's file, once this run has written it: what a refusal deletes, and never a file this run didn't write.
    ...(v.prompt === undefined ? [] : ['$promptMade = $null']),
    // The window's own file, once this run has put it in place: what a failed place and a withdrawn window
    // delete, and never a file this run didn't write.
    ...(usesWindow ? ['$windowFile = $null'] : []),
    // A cmd window's start marker, once this run has named it (the shell order's cmd host): what the watch looks for.
    ...(usesWindow ? ['$windowBegan = $null'] : []),
    ...RELEASE_CLAIM,
    // A refusal: the lock this run took given back first, then one line, and nothing else.
    'function Refuse($code, $why) {',
    '  if ($taken) { Release-Claim }',
    ...(v.prompt === undefined ? [] : ['  if ($null -ne $promptMade) { try { [IO.File]::Delete($promptMade) } catch { } }']),
    '  [Console]::Out.WriteLine("refused " + $code + " " + (("" + $why) -split "\\r?\\n")[0])',
    '  exit 0',
    '}',
    ...GET_SHA256,
    // Every process once, by id: the walk up and the checks read only this table (ExecutablePath: which PowerShell a slot runner runs in).
    '$table = @{}',
    `foreach ($p in (Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate, CommandLine, ExecutablePath${v.checks.floor === true ? ', PrivatePageCount' : ''})) { $table[[int]$p.ProcessId] = $p }`,
    ...GET_PARENT,
    ...GET_CREATED,
    ...FIND_SESSION,
    `if ($null -eq $session) { Refuse 'session' ($tool + ': no claude.exe above this launch') }`,
    ...(v.waitFor === undefined
      ? []
      : [
          // The process the launch waits for is the caller's own claude.exe, by its id and its start.
          `if ([long]$session.ProcessId -ne ${v.waitFor.pid} -or [math]::Abs([long](Get-Created $session) - [long]'${v.waitFor.created}') -gt ${PROC_START_TOLERANCE}) { Refuse 'wait' ($tool + ': the process to wait for (${v.waitFor.pid}) is not the Claude Code this launch runs under') }`,
        ]),
    // The floor and the cap, read here, in the run that writes the record or opens the tab (the same-run
    // must-check): never a probe a moment before. The input check comes last, below.
    ...(v.checks.floor === true ? [...GET_CLI, ...floorLines(v.heavyRoot, v.maxSessions)] : []),
    // The PowerShell a slot runner may run in (SLOT_SHELL), from PowerShell 7's standard path (PWSH_RULE), read once;
    // and the launch shell order, read once: a slot runs its session in PowerShell, which an order of cmd alone excludes.
    ...(looksAtSlot ? [...PWSH_RULE, ...SLOT_SHELL, ...SHELL_ORDER_READ] : []),
    ...refuseSlot,
    ...(elsewhere ? [...GET_BEACON, ...slotIdleLines(v.state, where.slot), "$transport = 'slot'"] : []),
    ...((transport === 'slot' && !elsewhere) || transport === 'auto' ? slotCheck : []),
    // 'auto' under an order of cmd alone: this pane's slot runs PowerShell, so the window, where the order decides.
    ...(transport === 'auto' ? [`if ($slotOk -and @($shellOrder | Where-Object { $_ -cne 'cmd' }).Count -eq 0) { $slotOk = $false; $slotFallback = 'the launch order (' + ($shellOrder -join ', ') + '; ' + $shellOrderFrom + ') names no PowerShell, and this pane' + [char]39 + 's slot runs its session in PowerShell' }`] : []),
    ...(transport === 'slot' && !elsewhere
      ? [
          `if (-not $slotOk -or $slot["id"] -cne '${v.label}') { if ($null -eq $slotFallback) { $slotFallback = "this pane runs no slot runner, or another than the one asked for" }; Refuse 'slot' ($tool + ': ' + $slotFallback) }`,
          "$transport = 'slot'",
        ]
      : []),
    ...(transport === 'auto'
      ? ['if ($slotOk) { $by = "slot:" + $slot["id"]; $transport = "slot" } else { $transport = "window" }']
      : transport === 'pane'
        ? ["$transport = 'pane'"]
        : transport === 'window'
          ? ["$transport = 'window'"]
          : transport === 'tab'
            ? ["$transport = 'tab'"]
            : []),
    ...wtCheck,
    // A tab whose ticket names more than one config folder, or carries a left record's stat, needs the
    // wrapper of pane file version PANE_LOOKS_VERSION or later, whose last look reads them; one whose ticket
    // carries Remote Control's name, the wrapper of version PANE_VERSION, which passes it beside its resume:
    // read here, whatever the caller judged (a wrapper of version 2 reads its own config folder alone and
    // checks no left record; one of version 3 passes no Remote Control name).
    ...(where !== 'auto' && 'pane' in where && (v.configDirs.length > 1 || input.left !== undefined || v.remoteControl !== undefined)
      ? [
          `$paneFile = ${literal(panePath(v.state, where.pane.token) ?? '')}`,
          '$paneV = $null',
          'try { $paneDoc = [IO.File]::ReadAllText($paneFile) | ConvertFrom-Json; if ($paneDoc.v -is [ValueType]) { $paneV = [long]$paneDoc.v } } catch { $paneV = $null }',
          v.remoteControl === undefined
            ? `if ($null -eq $paneV -or $paneV -lt ${PANE_LOOKS_VERSION}) { Refuse 'pane' ($tool + ': this tab' + [char]39 + 's claude wrapper is not of pane file version ${PANE_LOOKS_VERSION}, whose last look reads every config folder its ticket names and checks a left record, and this move needs that: copy the current claude-wrapper.ps1 into place') }`
            : `if ($null -eq $paneV -or $paneV -lt ${PANE_VERSION}) { Refuse 'pane' ($tool + ': this tab' + [char]39 + 's claude wrapper is not of pane file version ${PANE_VERSION}, which passes the Remote Control name beside its resume, and this move turns Remote Control on under one: copy the current claude-wrapper.ps1 into place') }`,
        ]
      : []),
    // A window's or a tab's host, by the launch shell order: refused here, before anything is written or claimed, when
    // nothing in the order can host it (a Group Policy execution policy that would stop a PowerShell's script file, a
    // place cmd can't host).
    ...(picksShell ? READ_GROUP_POLICY : []),
    ...chooseShell,
    ...cmdChoice,
    ...refusePolicy,
    // claude-launch.ps1 in place at its own name, with the shipped hash, before anything is taken or
    // opened: the copy this launch carries is put there when the file is missing or has another hash;
    // refused only when it can't be. A slot or a tab runs that one too, by the hash its record or line
    // names: nothing else starts claude. Then the copy a person runs, never refused on.
    ...(transport !== 'pane'
      ? [
          `$launcherCopy = '${asciiBase64(LAUNCH_SCRIPT_TEXT)}'`,
          ...INSTALL_LAUNCHER,
          ...INSTALL_HAND_COPY,
          `$installWhy = Install-Launcher $launchPath $launcherCopy '${LAUNCH_SCRIPT_SHA256}'`,
          "if ($null -ne $installWhy) { Refuse 'launcher' ($tool + ': claude-launch.ps1 is not at ' + $launchPath + ' with the SHA-256 this plugin ships, and the copy it carries could not be put there: ' + $installWhy) }",
          `Install-HandCopy $handPath $launchPath ${LAUNCH_SCRIPT_VERSION}`,
        ]
      : []),
    // A window runs claude through the claude wrapper's copy (claude-launch.ps1 -Wrapper): put in place the
    // same way, at its own hash's name. Never refused on, whatever it throws (a copy another process holds
    // open, say: its first and last hash are read outside Install-Launcher's own try): a window without it
    // starts claude directly, and says so, as before.
    ...(usesWindow
      ? [
          `$wrapperPath = ${literal(wrapperScriptPath(v.state))}`,
          `$wrapperCopy = '${asciiBase64(WRAPPER_SCRIPT_TEXT)}'`,
          `try { [void](Install-Launcher $wrapperPath $wrapperCopy '${WRAPPER_SCRIPT_SHA256}') } catch { }`,
        ]
      : []),
    ...(v.checks.live === true
      ? [
          '$live = $null',
          'try {',
          ...RECHECK.map(line => `  ${line}`),
          ...(input.left === undefined ? [] : leftRecheck(input.left).map(line => `  ${line}`)),
          '} catch { $live = "whether it is open elsewhere is unknown: the registry or the process table could not be read (" + $_.Exception.Message + ")" }',
          "if ($null -ne $live) { Refuse 'live' $live }",
        ]
      : []),
    ...(v.checks.fresh === true ? [...FRESH_CHECK, "if ($null -ne $fresh) { Refuse 'fresh' $fresh }"] : []),
    // A first prompt, checked now by claude-launch.ps1's own lines (PROMPT_CHECK, FIND_CLAUDE), as the window's
    // interpreter will hand it on (chooseShell's choice, its Group Policy read): a prompt the window would refuse
    // opens no window, and says why. The window checks it again; a file changed since is refused there, with its
    // own exit code and record.
    ...(v.promptFile === undefined
      ? []
      : [
          `$promptFile = ${literal(v.promptFile)}`,
          ...PROMPT_CHECK,
          '$promptRead = Read-Prompt $promptFile (-not $pwshOk)',
          "if ($null -ne $promptRead.why) { Refuse 'prompt' ($tool + ': the first prompt ' + $promptFile + ' ' + $promptRead.why) }",
          ...FIND_CLAUDE,
          "if ($null -ne $exe) { $exeWhy = Get-PromptExeFault $exe; if ($null -ne $exeWhy) { Refuse 'prompt' ($tool + ': the first prompt ' + $promptFile + ' ' + $exeWhy) } }",
        ]),
    // #91: a tab's first prompt as text: written whole to this launch's own file (promptPath, by its claim's uuid; its
    // folder swept above, in every tab's launch), created new (CreateNew: never over a file already there, which is no
    // file of this run's), then read back by claude-launch.ps1's own checks as the tab's PowerShell will hand it on (the
    // interpreter rule's choice: its slot runner runs in it). A prompt the tab would refuse opens no tab, and says why; a refusal after this
    // deletes the file (Refuse). The text travels on this script's standard input, on no wt or PowerShell command line;
    // claude-launch.ps1 gives it to claude after `--`, as -PromptFile does, so it is in claude.exe's command line.
    ...(v.prompt === undefined || launchUuid === undefined
      ? []
      : [
          `$promptFile = ${literal(promptPath(v.state, launchUuid))}`,
          `$promptText = ${literal(v.prompt)}`,
          "try { [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($promptFile)); [byte[]]$promptBytes = [Text.UTF8Encoding]::new($false).GetBytes($promptText); $promptStream = [IO.File]::Open($promptFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None); $promptMade = $promptFile; try { $promptStream.Write($promptBytes, 0, $promptBytes.Length); $promptStream.Flush($true) } finally { $promptStream.Dispose() } } catch { Refuse 'prompt' ($tool + ': the first prompt could not be written to ' + $promptFile + ': ' + $_.Exception.Message) }",
          ...PROMPT_CHECK,
          '$promptRead = Read-Prompt $promptFile (-not $pwshOk)',
          "if ($null -ne $promptRead.why) { Refuse 'prompt' ($tool + ': the first prompt ' + $promptRead.why) }",
          ...FIND_CLAUDE,
          "if ($null -ne $exe) { $exeWhy = Get-PromptExeFault $exe; if ($null -ne $exeWhy) { Refuse 'prompt' ($tool + ': the first prompt ' + $exeWhy) } }",
        ]),
    // The input check, last of the checks, so the keyboard is heard right before the claim and the launch: what it
    // read is as fresh as it can be when the window opens. It alone may be waived (InputWaiver): its lines are left
    // out, and every other check stays.
    ...(v.checks.input === true ? INPUT_LINES : []),
    // Past the deadline the caller has given up on this run: nothing is taken or placed.
    ...(v.deadline === undefined ? [] : [`if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -gt ${v.deadline}) { Refuse 'late' ($tool + ': the launch came past its deadline, so nothing is placed') }`]),
    // The claim, taken in this run, after every check: of two launches that race, one wins.
    ...TAKE_CLAIM,
    "if (-not $taken) { Refuse 'claim' ($tool + ': another switch, restart or launch holds the claim on this conversation') }",
    say('"claim " + $by'),
    // The session's prompt bar color, left by its id for self-color to set at its start (colorPath): written whole, and
    // never a reason to refuse the launch.
    ...(v.color === undefined
      ? []
      : [
          `$colorPath = ${literal(colorPath(v.state, v.id))}`,
          `try { [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($colorPath)); $colorTemp = $colorPath + "." + [guid]::NewGuid().ToString("N") + ".tmp"; [IO.File]::WriteAllText($colorTemp, ('{"v":1,"color":"${v.color}","at":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + '}')); try { if ([IO.File]::Exists($colorPath)) { [IO.File]::Replace($colorTemp, $colorPath, [NullString]::Value) } else { [IO.File]::Move($colorTemp, $colorPath) } } catch { [IO.File]::Delete($colorTemp); throw } } catch { }`,
        ]),
    'try {',
    ...(transport === 'pane' ? writeTicket : transport === 'slot' ? writeRecord : transport === 'tab' ? openWt : transport === 'window' && v.wtParts === undefined ? openWindow : []).map(line => `  ${line}`),
    ...(transport === 'window' && v.wtParts !== undefined
      ? ['  if ($null -eq $slotFallback) {', ...openWt.map(line => `    ${line}`), '  } else {', ...openWindow.map(line => `    ${line}`), '  }']
      : []),
    ...(transport === 'auto'
      ? ['  if ($transport -eq "slot") {', ...writeRecord.map(line => `    ${line}`), '  } else {', ...openWindow.map(line => `    ${line}`), '  }']
      : []),
    // A window's file the window never got to read (Start-Process threw once it was in place, or the window
    // ended before its first line) goes with the refusal, never left for a later launch's sweep.
    usesWindow
      ? "} catch { $placeWhy = $_.Exception.Message; if ($null -ne $windowFile) { try { [IO.File]::Delete($windowFile) } catch { } }; Refuse 'place' ($tool + ': the launch could not be placed: ' + $placeWhy) }"
      : "} catch { Refuse 'place' ($tool + ': the launch could not be placed: ' + $_.Exception.Message) }",
    ...(v.deadline === undefined
      ? []
      : [
          // Placed: still within the deadline, and the claim still this launch's? Otherwise the caller
          // may have given up and withdrawn: the ticket or the record is written over as withdrawn and
          // the claim given back, which turns away a window placed already.
          '$lockNow = $null',
          'try { $lockNow = [IO.File]::ReadAllText($claimPath) | ConvertFrom-Json } catch { $lockNow = $null }',
          `if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -gt ${v.deadline} -or $null -eq $lockNow -or $lockNow.by -cne $by) {`,
          '  if ($null -ne $final -and $transport -ne "window") { try { [IO.File]::WriteAllText($final, \'{"v":1,"cancelled":true}\') } catch { } }',
          // A window placed already: it would only sit saying it waits, as long as its claim holds, for a launch
          // no one wants. A tab's wt.exe has handed its tab over by now: the released claim turns the tab away.
          // A plain window's file goes too, once the window has gone (one killed before it read the file would
          // leave it), never left for a later launch's sweep.
          usesWindow
            ? '  if ($transport -eq "window" -and $null -ne $window) { try { $window.Kill() } catch { }; if ($null -ne $windowFile) { try { [void]$window.WaitForExit(2000) } catch { }; try { [IO.File]::Delete($windowFile) } catch { } } }'
            : '  if ($transport -eq "window" -and $null -ne $window) { try { $window.Kill() } catch { } }',
          "  Refuse 'late' ($tool + ': the launch was placed past its deadline, or its claim was taken back meanwhile, so it is withdrawn')",
          '}',
        ]),
    ...(transport === 'auto' || (transport === 'window' && v.wtParts !== undefined) ? [`if ($transport -eq 'window' -and $null -ne $slotFallback) { ${say('"fallback " + ($slotFallback -split "\\r?\\n")[0]')} }`] : []),
    ...(placeEvents === undefined ? [] : [say('"place " + $placeSaid')]),
    // A window under cmd (the launch shell order's): said, with why, for the caller to relay (HOST_SAID).
    ...(cmdParts === undefined ? [] : [`if ($windowHost -ceq 'cmd') { ${say('"host cmd " + ($hostWhy -split "\\r?\\n")[0]')} }`]),
    say('"launched " + $placed'),
  ]
  return lines.join('\r\n')
}

// ---------------------------------------------------------------------------------------------
// Placement: the file the person edits (\u00a76.1), read by one pure function; the shared fixture
// (scripts/placement-fixture.json) holds this and the layout script's PowerShell validator equal.

/** A place a launch may go, in a `prefer` list. */
export type PlacementLeg = 'slot' | 'tab' | 'window'

/** A window of the layout: its name, where it opens (`maximized`: wt's -M), its tabs' labels, and the folder they start in. */
export type LayoutWindow = { readonly window: string; readonly pos?: readonly [number, number]; readonly size?: readonly [number, number]; readonly maximized?: true; readonly tabs: readonly string[]; readonly folder: string }

/** Where launches go: `tab.window` by name, at most `maxTabs` beyond the layout's; `window` a named one, or the plain window's place (no name). */
export type PlacementLaunch = { readonly prefer: readonly PlacementLeg[]; readonly tab?: { readonly window: string; readonly maxTabs: number }; readonly window?: WtWindow | PlainPlace }

/** Where a restart goes: `tab.window` by name, or `same`: the tab's own stamp's window; `window` as launch's. */
export type PlacementRestart = { readonly prefer: readonly PlacementLeg[]; readonly tab?: { readonly window: string }; readonly window?: WtWindow | PlainPlace }

/**
 * A window of the grid (#91): a named window of Windows Terminal, at its place when it is new (one of `rect`, its
 * rectangle as Windows keeps it, which its first tab sets; or `maximized`, wt's -M), and the sessions it holds, by
 * name, as tabs in that order (`tabs`: a fixed slot). With no `tabs`, a free cell: any session no fixed slot names
 * takes one, one window each (planGrid).
 */
export type GridWindow = { readonly window: string; readonly rect?: PixelRect; readonly maximized?: true; readonly tabs?: readonly string[] }

/** placement.json's grid: the windows launch_sessions opens a list of sessions into, in file order. */
export type Grid = { readonly windows: readonly GridWindow[] }

/** How many windows a grid holds (1 to 16), and how many sessions one grid window names as tabs (1 to 16). */
export const GRID_LIMITS = { windows: 16, tabs: 16 } as const

/** placement.json, read. `limits` as the file gives them: the slot runner's and a launch's defaults fill the rest. */
export type Placement = {
  readonly layout: readonly LayoutWindow[]
  readonly launch?: PlacementLaunch
  readonly restart?: PlacementRestart
  readonly workspaces?: Readonly<Record<string, string>>
  readonly limits?: { readonly minFreeGb?: number; readonly maxSessions?: number }
  readonly afterBoot?: { readonly fltFix?: string }
  readonly grid?: Grid
}

const isPos = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= 32768
const isSize = (cols: unknown, rows: unknown): boolean => typeof cols === 'number' && Number.isInteger(cols) && cols >= 20 && cols <= 400 && typeof rows === 'number' && Number.isInteger(rows) && rows >= 5 && rows <= 200
const isWholeIn = (value: unknown, low: number, high: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high

/**
 * placement.json's text, every field checked by \u00a76.1's rules: `{ placement }`, or `{ errors }` naming
 * each thing wrong; a bad file means no placement at all. Window names letters, digits, `_` and `-`, never
 * `0`, `last`, `new`, `-1` or all digits (a name WT reads as special, T-L6); tab labels; folders absolute,
 * with no quote, control character, `;` or `%` (that one is there, the layout script checks: this is pure);
 * `pos` within 32768, `size` 20 to 400 columns and 5 to 200 rows; `maximized` true, for a layout window and a
 * named one (wt's -M) and the plain window; `rect` (isRect: x and y within 32768, 320 to 32768 wide, 200 to 32768
 * tall) for the plain window alone, a `window` with no name, which takes rect, maximized or both and no pos or size
 * (a named window's rect is not built: refused, naming pos and size); `prefer` from the fixed set, each once;
 * `workspaces` window names to workspace ids; `limits.minFreeGb` 1 to 64, `limits.maxSessions` 1 to 40;
 * `afterBoot.fltFix` an absolute .ps1 of the same shape; `grid.windows` 1 to 16 windows (GRID_LIMITS), each a window
 * name once in the grid, exactly one of `rect` (isRect) and `maximized: true`, and `tabs`, when given, 1 to 16 session
 * names (AREA_NAME, as `--name` and lanes.json take them), each in one grid window once; unknown keys refused, naming them.
 */
export function readPlacement(text: string): { readonly placement: Placement } | { readonly errors: readonly string[] } {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\ufeff/, ''))
  } catch {
    return { errors: ['it is not JSON'] }
  }
  if (!isRecord(raw)) return { errors: ['it is not a JSON object'] }
  const errors: string[] = []
  const keys = (value: Record<string, unknown>, allowed: readonly string[], where: string): void => {
    for (const key of Object.keys(value)) if (!allowed.includes(key)) errors.push(`${where} has an unknown key ${key}`)
  }
  keys(raw, ['v', 'layout', 'launch', 'restart', 'workspaces', 'limits', 'afterBoot', 'grid'], 'the file')
  if (raw.v !== 1) errors.push('it is not version 1')
  /** A named window's place (a layout window's too): pos, size and maximized; a rect refused, as not built. */
  const placeOf = (value: Record<string, unknown>, where: string): { pos?: [number, number]; size?: [number, number]; maximized?: true } => {
    const out: { pos?: [number, number]; size?: [number, number]; maximized?: true } = {}
    if (value.pos !== undefined) {
      if (Array.isArray(value.pos) && value.pos.length === 2 && isPos(value.pos[0]) && isPos(value.pos[1])) out.pos = [value.pos[0], value.pos[1]]
      else errors.push(`${where} has a pos that is not two whole numbers within 32768`)
    }
    if (value.size !== undefined) {
      if (Array.isArray(value.size) && value.size.length === 2 && isSize(value.size[0], value.size[1])) out.size = [value.size[0] as number, value.size[1] as number]
      else errors.push(`${where} has a size that is not 20-400 columns and 5-200 rows`)
    }
    if (value.maximized !== undefined) {
      if (value.maximized === true) out.maximized = true
      else errors.push(`${where} has a maximized that is not true (leave it out for a window that is not maximized)`)
    }
    if (value.rect !== undefined) errors.push(`${where} has a rect, which a named window does not take (not built): give it pos, in pixels, and size, in columns and rows`)
    return out
  }
  /** The plain window's place (a window with no name): rect, maximized or both; never pos or size. */
  const plainOf = (value: Record<string, unknown>, where: string): PlainPlace => {
    const out: { rect?: PixelRect; maximized?: true } = {}
    if (value.pos !== undefined || value.size !== undefined) errors.push(`${where} has no name, so it is the plain window, which takes rect and maximized: pos and size are a named window's`)
    if (value.rect !== undefined) {
      if (isRect(value.rect)) out.rect = [value.rect[0], value.rect[1], value.rect[2], value.rect[3]]
      else errors.push(`${where} has a rect that is not four whole numbers [x, y, width, height]: x and y within 32768, a width of 320 to 32768 and a height of 200 to 32768`)
    }
    if (value.maximized !== undefined) {
      if (value.maximized === true) out.maximized = true
      else errors.push(`${where} has a maximized that is not true (leave it out for a window that is not maximized)`)
    }
    if (value.rect === undefined && value.maximized === undefined) errors.push(`${where} has no name and no rect or maximized: name a window, or give the plain window its place`)
    return out
  }
  const preferOf = (value: unknown, where: string): PlacementLeg[] => {
    if (!Array.isArray(value) || value.length < 1 || value.length > 3) {
      errors.push(`${where}.prefer is not a list of slot, tab and window`)
      return []
    }
    const seen: PlacementLeg[] = []
    for (const leg of value) {
      if (leg !== 'slot' && leg !== 'tab' && leg !== 'window') errors.push(`${where}.prefer holds something other than slot, tab and window`)
      else if (seen.includes(leg)) errors.push(`${where}.prefer holds ${leg} twice`)
      else seen.push(leg)
    }
    return seen
  }
  /** A section's window: by its name, a named window of Windows Terminal; with none, the plain window's place. */
  const windowOf = (value: unknown, where: string): WtWindow | PlainPlace | undefined => {
    if (!isRecord(value)) {
      errors.push(`${where}.window is not an object`)
      return undefined
    }
    keys(value, ['name', 'pos', 'size', 'rect', 'maximized'], `${where}.window`)
    if (value.name === undefined) return plainOf(value, `${where}.window`)
    if (!isWindowName(value.name)) errors.push(`${where}.window.name is not a name Windows Terminal takes as one`)
    return { name: value.name as string, ...placeOf(value, `${where}.window`) }
  }
  const layout: LayoutWindow[] = []
  if (!Array.isArray(raw.layout)) errors.push('layout is not a list')
  else {
    const names = new Set<string>()
    raw.layout.forEach((value: unknown, at: number) => {
      const here = `layout[${at}]`
      if (!isRecord(value)) {
        errors.push(`${here} is not an object`)
        return
      }
      keys(value, ['window', 'pos', 'size', 'maximized', 'rect', 'tabs', 'folder'], here)
      // Names and labels are compared ordinal and ignoring case (each is ASCII by its pattern), as the layout script's
      // OrdinalIgnoreCase hashtables compare them: whether Windows Terminal tells two apart by case is no page's to say.
      if (!isWindowName(value.window)) errors.push(`${here}.window is not a name Windows Terminal takes as one`)
      else if (names.has(value.window.toLowerCase())) errors.push(`${here}.window names a window twice`)
      else names.add(value.window.toLowerCase())
      const place = placeOf(value, here)
      const tabs: string[] = []
      const labels = new Set<string>()
      if (!Array.isArray(value.tabs) || value.tabs.length < 1) errors.push(`${here}.tabs is not a list of tab labels`)
      else {
        for (const tab of value.tabs) {
          if (typeof tab !== 'string' || !TAB_LABEL.test(tab)) errors.push(`${here}.tabs holds something that is not a tab label`)
          else if (labels.has(tab.toLowerCase())) errors.push(`${here}.tabs holds a label twice`)
          else {
            labels.add(tab.toLowerCase())
            tabs.push(tab)
          }
        }
      }
      if (wtFolderFault(value.folder) !== undefined) errors.push(`${here}.folder is not an absolute folder with no quote, semicolon or %`)
      layout.push({ window: value.window as string, ...place, tabs, folder: value.folder as string })
    })
  }
  let launch: PlacementLaunch | undefined
  if (raw.launch !== undefined) {
    if (!isRecord(raw.launch)) errors.push('launch is not an object')
    else {
      keys(raw.launch, ['prefer', 'tab', 'window'], 'launch')
      const prefer = preferOf(raw.launch.prefer, 'launch')
      let tab: PlacementLaunch['tab']
      if (raw.launch.tab !== undefined) {
        if (!isRecord(raw.launch.tab)) errors.push('launch.tab is not an object')
        else {
          keys(raw.launch.tab, ['window', 'maxTabs'], 'launch.tab')
          if (!isWindowName(raw.launch.tab.window)) errors.push('launch.tab.window is not a name Windows Terminal takes as one')
          else if (raw.launch.tab.window === 'same') errors.push('launch.tab.window is same, which only restart.tab takes')
          if (!isWholeIn(raw.launch.tab.maxTabs, 1, 16)) errors.push('launch.tab.maxTabs is not a whole number from 1 to 16')
          tab = { window: raw.launch.tab.window as string, maxTabs: raw.launch.tab.maxTabs as number }
        }
      }
      const window = raw.launch.window === undefined ? undefined : windowOf(raw.launch.window, 'launch')
      launch = { prefer, ...(tab === undefined ? {} : { tab }), ...(window === undefined ? {} : { window }) }
    }
  }
  let restart: PlacementRestart | undefined
  if (raw.restart !== undefined) {
    if (!isRecord(raw.restart)) errors.push('restart is not an object')
    else {
      keys(raw.restart, ['prefer', 'tab', 'window'], 'restart')
      const prefer = preferOf(raw.restart.prefer, 'restart')
      let tab: PlacementRestart['tab']
      if (raw.restart.tab !== undefined) {
        if (!isRecord(raw.restart.tab)) errors.push('restart.tab is not an object')
        else {
          keys(raw.restart.tab, ['window'], 'restart.tab')
          if (raw.restart.tab.window !== 'same' && !isWindowName(raw.restart.tab.window)) errors.push('restart.tab.window is neither same nor a name Windows Terminal takes as one')
          tab = { window: raw.restart.tab.window as string }
        }
      }
      const window = raw.restart.window === undefined ? undefined : windowOf(raw.restart.window, 'restart')
      restart = { prefer, ...(tab === undefined ? {} : { tab }), ...(window === undefined ? {} : { window }) }
    }
  }
  let workspaces: Record<string, string> | undefined
  if (raw.workspaces !== undefined) {
    if (!isRecord(raw.workspaces)) errors.push('workspaces is not an object')
    else {
      workspaces = {}
      for (const [name, value] of Object.entries(raw.workspaces)) {
        if (!isWindowName(name)) errors.push(`workspaces has a key that is not a window name: ${name}`)
        if (typeof value !== 'string' || !WORKSPACE_ID.test(value)) errors.push(`workspaces.${name} is not a workspace id`)
        else workspaces[name] = value
      }
    }
  }
  let limits: Placement['limits']
  if (raw.limits !== undefined) {
    if (!isRecord(raw.limits)) errors.push('limits is not an object')
    else {
      keys(raw.limits, ['minFreeGb', 'maxSessions'], 'limits')
      if (raw.limits.minFreeGb !== undefined && !isWholeIn(raw.limits.minFreeGb, 1, 64)) errors.push('limits.minFreeGb is not a whole number from 1 to 64')
      if (raw.limits.maxSessions !== undefined && !isWholeIn(raw.limits.maxSessions, 1, 40)) errors.push('limits.maxSessions is not a whole number from 1 to 40')
      limits = { ...(raw.limits.minFreeGb === undefined ? {} : { minFreeGb: raw.limits.minFreeGb as number }), ...(raw.limits.maxSessions === undefined ? {} : { maxSessions: raw.limits.maxSessions as number }) }
    }
  }
  let afterBoot: Placement['afterBoot']
  if (raw.afterBoot !== undefined) {
    if (!isRecord(raw.afterBoot)) errors.push('afterBoot is not an object')
    else {
      keys(raw.afterBoot, ['fltFix'], 'afterBoot')
      const flt = raw.afterBoot.fltFix
      if (flt !== undefined && (wtFolderFault(flt) !== undefined || !/\.ps1$/i.test(flt as string))) errors.push('afterBoot.fltFix is not an absolute .ps1 file that is there, with no quote, semicolon or %')
      afterBoot = flt === undefined ? {} : { fltFix: flt as string }
    }
  }
  let grid: Grid | undefined
  if (raw.grid !== undefined) {
    if (!isRecord(raw.grid)) errors.push('grid is not an object')
    else {
      keys(raw.grid, ['windows'], 'grid')
      const windows: GridWindow[] = []
      const list = raw.grid.windows
      if (!Array.isArray(list) || list.length < 1 || list.length > GRID_LIMITS.windows) errors.push(`grid.windows is not a list of 1 to ${GRID_LIMITS.windows} windows`)
      else {
        const names = new Set<string>()
        /** Every session a grid window names, in any window: a name is in one window once. */
        const sessions = new Set<string>()
        list.forEach((value: unknown, at: number) => {
          const here = `grid.windows[${at}]`
          if (!isRecord(value)) {
            errors.push(`${here} is not an object`)
            return
          }
          keys(value, ['window', 'rect', 'maximized', 'tabs'], here)
          // Two names that differ only in case are one here, as in layout[]: ordinal, ignoring case.
          if (!isWindowName(value.window)) errors.push(`${here}.window is not a name Windows Terminal takes as one`)
          else if (names.has(value.window.toLowerCase())) errors.push(`${here}.window names a window twice`)
          else names.add(value.window.toLowerCase())
          const out: { rect?: PixelRect; maximized?: true; tabs?: string[] } = {}
          if (value.rect !== undefined) {
            if (isRect(value.rect)) out.rect = [value.rect[0], value.rect[1], value.rect[2], value.rect[3]]
            else errors.push(`${here} has a rect that is not four whole numbers [x, y, width, height]: x and y within 32768, a width of 320 to 32768 and a height of 200 to 32768`)
          }
          if (value.maximized !== undefined) {
            if (value.maximized === true) out.maximized = true
            else errors.push(`${here} has a maximized that is not true (leave it out for a window that is not maximized)`)
          }
          if (value.rect !== undefined && value.maximized !== undefined) errors.push(`${here} has both a rect and maximized: a grid window takes one of them`)
          else if (value.rect === undefined && value.maximized === undefined) errors.push(`${here} has neither a rect nor maximized: a grid window takes one of them`)
          if (value.tabs !== undefined) {
            if (!Array.isArray(value.tabs) || value.tabs.length < 1 || value.tabs.length > GRID_LIMITS.tabs) errors.push(`${here}.tabs is not a list of 1 to ${GRID_LIMITS.tabs} session names`)
            else {
              const tabs: string[] = []
              for (const tab of value.tabs) {
                if (typeof tab !== 'string' || !AREA_NAME.test(tab)) errors.push(`${here}.tabs holds something that is not a session name (lowercase letters, digits and hyphens, as --name takes)`)
                else if (sessions.has(tab)) errors.push(`${here}.tabs names a session that a grid window names already`)
                else {
                  sessions.add(tab)
                  tabs.push(tab)
                }
              }
              out.tabs = tabs
            }
          }
          windows.push({ window: value.window as string, ...out })
        })
      }
      grid = { windows }
    }
  }
  if (errors.length > 0) return { errors }
  return { placement: { layout, ...(launch === undefined ? {} : { launch }), ...(restart === undefined ? {} : { restart }), ...(workspaces === undefined ? {} : { workspaces }), ...(limits === undefined ? {} : { limits }), ...(afterBoot === undefined ? {} : { afterBoot }), ...(grid === undefined ? {} : { grid }) } }
}

/**
 * placement.json under `state`, read with the engine: `placement`, or null when there is none; a bad
 * file means no placement, and `errors` says what is wrong with it. Never throws.
 */
export async function loadPlacement($: EngineInterface, state: string): Promise<{ readonly placement: Placement | null; readonly errors?: readonly string[] }> {
  try {
    const path = placementPath(state)
    if (!(await $.fs.exists(path))) return { placement: null }
    const text = await $.fs.read(path)
    if (typeof text !== 'string') return { placement: null, errors: ["it can't be read as text"] }
    const read = readPlacement(text)
    return 'errors' in read ? { placement: null, errors: read.errors } : { placement: read.placement }
  } catch (err) {
    return { placement: null, errors: [errorLine(err)] }
  }
}

/** A launch's memory floor, in KB, from a probe in slots mode: max(6 GB, 4 GB + the largest session's private bytes; 2 GB when none could be read). */
export function floorNeedKb(probe: Probe): number {
  const sizes = probe.procs.filter(p => isClaude(p) && p.cli !== true && p.privateBytes !== undefined).map(p => p.privateBytes as number)
  const largestKb = sizes.length === 0 ? LARGEST_UNREAD_GB * 1024 * 1024 : Math.max(...sizes) / 1024
  return Math.max(FLOOR_MIN_GB * 1024 * 1024, HEAVY_FLOOR_GB * 1024 * 1024 + largestKb)
}

/**
 * Whether a launch of another process may proceed, from a probe in slots mode: `ok`, or the first reason
 * it waits (PM5, \u00a75.6): `memory` (free under floorNeedKb, or unread), `heavy` (a heavy-slot waiter, as
 * many slots busy as heavy-slot's cap, heavy-slot's folders unread, or read with no count), `cap` (the sessions at `maxSessions`, or
 * unread). A pure function: only advisory, as the launch reads each again in its own run (checks.floor).
 */
export function floorOk(probe: Probe, maxSessions: number): 'ok' | 'memory' | 'heavy' | 'cap' {
  if (!isCount(maxSessions, 40) || maxSessions < 1) throw new Error(`the cap is not a whole number from 1 to 40: ${JSON.stringify(maxSessions)}`)
  if (probe.freeKb === null || probe.freeKb < floorNeedKb(probe)) return 'memory'
  if (probe.errors.some(e => e.source === 'heavy')) return 'heavy'
  // A reading that doesn't say whether heavy-slot was looked at isn't a floor's: only a named none skips it.
  if (probe.heavyChecked === undefined) return 'heavy'
  // Read, yet with no count: not a reading that says it's free. Only a named none has none.
  if (probe.heavyChecked && (probe.heavyWaiters === null || probe.heavyBusy === null || probe.heavyCap === null)) return 'heavy'
  if ((probe.heavyWaiters ?? 0) > 0) return 'heavy'
  // At heavy-slot's cap (its .gate-cap, 2 by default; 0 holds every job) no heavy job could start now, and a launch never goes ahead of one.
  if (probe.heavyChecked && probe.heavyBusy !== null && probe.heavyCap !== null && probe.heavyBusy >= probe.heavyCap) return 'heavy'
  if (probe.room === null || probe.room >= maxSessions) return 'cap'
  return 'ok'
}

/**
 * Whether the probe's input reading lets a launch of another process be tried (PM2): any reading but a failed one. An
 * idle of INPUT_QUIET_MS or more goes ahead, and under it the launch's own run listens to the keyboard (INPUT_LINES),
 * which a probe doesn't; a reading that failed is not idle.
 */
export const inputReadable = (probe: Probe): boolean => probe.inputIdleSec !== null

/**
 * The slot runners a launch of another process may use, first to last (\u00a75.5): the shipped hash; no
 * claude.exe under it; its beacon idle for at least 10 s; its window untagged, or tagged with this
 * workspace; its config folder the one asked for.
 */
export function idleSlots(probe: Probe, placement: Placement | null, opts: { readonly workspace?: string; readonly configDir: string; readonly now: number }): SlotRunner[] {
  return (probe.slots ?? [])
    .filter(slot => {
      const beacon = slot.beacon
      if (slot.sha256 !== SLOT_SCRIPT_SHA256 || slot.child !== null || beacon === null || beacon.state !== 'idle' || beacon.sha256 !== SLOT_SCRIPT_SHA256) return false
      if (opts.now - beacon.since < SLOT_IDLE_MIN_MS) return false
      if (!sameFolder(beacon.configDir, opts.configDir)) return false
      const tag = beacon.window === undefined ? undefined : placement?.workspaces?.[beacon.window]
      return tag === undefined || tag === opts.workspace
    })
    .sort((a, b) => a.pid - b.pid)
}

/** The overflow tabs in `window`: slots stamped with it whose tab isn't one of the layout's for it. */
function overflowTabs(probe: Probe, placement: Placement, window: string): number {
  const own = placement.layout.find(w => w.window === window)?.tabs ?? []
  return (probe.slots ?? []).filter(slot => slot.beacon?.window === window && !(slot.beacon.tab !== undefined && own.includes(slot.beacon.tab))).length
}

/** Where a launch goes, and the places to try if that one is refused for want of Windows Terminal or the slot script. */
export type LaunchPick = { readonly where: LaunchWhere; readonly fallback?: string; readonly then?: readonly LaunchWhere[] } | { readonly wait: 'input' | 'slot'; readonly why: string }

/** What pickLaunchTransport is told besides the probe and the placement. */
export type PickOptions = {
  /** A launch that replaces its caller: a restart, a switch out of this pane, the coordinator's go. */
  readonly replacing: boolean
  /** This tab's claude wrapper, when the session carries its token. */
  readonly pane?: { readonly token: string; readonly pane: Pane }
  /** How many config folders the launch reads (1 to 8: a tab of pane file version 2 reads one alone). */
  readonly configCount: number
  /** Whether the verdict rests on a left record (it waived L3 and L5). */
  readonly needsLeft: boolean
  /** Whether the launch turns Remote Control on under a name: a tab whose claude wrapper is older than pane file version PANE_VERSION passes none on its resume (paneRemote). */
  readonly remoteControl?: boolean
  /** The placement's section: `restart` for self-restart, else `launch`. */
  readonly using?: 'launch' | 'restart'
  /** This tab's stamp, as its environment says (`same`, and a tab's label). */
  readonly stamp?: { readonly window?: string; readonly tab?: string }
  /** A tab's label: the session's name for a start. */
  readonly title?: string
  /** The conversation's folder: one Windows Terminal would expand goes to no tab or named window. */
  readonly folder?: string
  /** The workspace a launch belongs to: a window tagged with another is passed over. Required of a launch of another process; one that replaces its caller names none. */
  readonly workspace?: string
  /** The config folder the conversation needs (a resume), or the machine's default (a start). */
  readonly configDir?: string
  /** Now, for how long a beacon has said idle. */
  readonly now?: number
  /** A launch that replaces its caller, whose tab or window waits while the input idle can't be read too (a replacing fresh, PM6). */
  readonly needsInput?: boolean
}

/** A tab or a window by the placement's section, in its `prefer` order: where a launch goes past a slot. */
function placedLegs(probe: Probe, placement: Placement | null, opts: PickOptions): { readonly legs: LaunchWhere[]; readonly why?: string } {
  if (placement === null) return { legs: [] }
  const using = opts.using ?? 'launch'
  const section = using === 'restart' ? placement.restart : placement.launch
  if (section === undefined) return { legs: [] }
  // A folder Windows Terminal would expand reaches no wt string: past the slot, a plain window.
  const fault = opts.folder === undefined ? undefined : wtFolderFault(opts.folder)
  if (fault !== undefined) return { legs: [], why: `its folder ${fault}, so no tab or named window` }
  const legs: LaunchWhere[] = []
  const said: string[] = []
  // A launch of another process always names one (pickLaunchTransport throws); a move of this session's own names none, and goes where it goes.
  const taggedElsewhere = (window: string): boolean => {
    const tag = placement.workspaces?.[window]
    return opts.workspace !== undefined && tag !== undefined && tag !== opts.workspace
  }
  for (const leg of section.prefer) {
    if (leg === 'tab' && section.tab !== undefined) {
      const window = section.tab.window === 'same' ? opts.stamp?.window : section.tab.window
      if (window === undefined || !isWindowName(window)) {
        said.push('this tab carries no window stamp')
        continue
      }
      if (taggedElsewhere(window)) {
        said.push(`window ${window} is tagged for another workspace`)
        continue
      }
      const maxTabs = 'maxTabs' in section.tab ? (section.tab as { maxTabs: number }).maxTabs : undefined
      if (maxTabs !== undefined && (probe.slots === null || overflowTabs(probe, placement, window) >= maxTabs)) {
        said.push(`window ${window} has no room for another overflow tab`)
        continue
      }
      const home = placement.layout.find(w => w.window === window)
      const title = section.tab.window === 'same' && opts.stamp?.tab !== undefined && TAB_LABEL.test(opts.stamp.tab) ? opts.stamp.tab : (opts.title ?? 'overflow')
      legs.push({ tab: { window, title, ...(home?.pos === undefined ? {} : { pos: home.pos }), ...(home?.size === undefined ? {} : { size: home.size }), ...(home?.maximized === undefined ? {} : { maximized: home.maximized }) } })
    }
    if (leg === 'window') {
      // A named window, or the plain window at its place (no name: no workspace tag can name it).
      const named = section.window ?? placement.launch?.window
      if (named !== undefined && 'name' in named && taggedElsewhere(named.name)) said.push(`window ${named.name} is tagged for another workspace`)
      else if (named !== undefined) legs.push({ window: named })
      else said.push('the placement names no window')
    }
  }
  return { legs, ...(said.length === 0 ? {} : { why: said.join('; ') }) }
}

/**
 * Where a launch goes, on the probe that judged it, in the coordinating note's order; a pure function.
 *
 * A launch that replaces its caller (`replacing`): this tab through the claude wrapper (its pane file's
 * PowerShell is this claude.exe's own parent, and its last look reads what the launch needs); else this
 * pane's slot, its script of the shipped hash; else the placement's tab or window in the section's
 * `prefer` order; else a new window, `fallback` saying why a slot runner found here wasn't used.
 *
 * A launch of another process: the machine's input idle read, whichever the place (PM2: a null reading is not idle,
 * `wait: 'input'`; the launch's own run makes the input check, inputVerdict); then, in `launch.prefer`'s order: the first idle slot (idleSlots);
 * a tab, with room in `maxTabs`; a window, when the placement allows it. With no placement: the first idle
 * slot, else today's window. Else `wait: 'slot'`.
 *
 * Two are required, never defaulted, so a caller can't leave out what weakens a tab's last look:
 * `configCount` (1 to 8), and `needsLeft`, whether the verdict rests on a left record. The launch itself
 * refuses a tab of pane file version 2 for either all the same. `remoteControl` passes over a tab whose wrapper
 * passes no Remote Control name (paneRemote); the launch refuses one all the same. Throws on a count that isn't 1 to 8. A launch
 * of another process names `configDir`, `now` and `workspace` too, or it throws: with no workspace, idleSlots
 * would pass over a tagged slot and the placed legs take a tagged tab or window instead.
 */
export function pickLaunchTransport(probe: Probe, placement: Placement | null, opts: PickOptions): LaunchPick {
  if (!Number.isInteger(opts.configCount) || opts.configCount < 1 || opts.configCount > 8) throw new Error(`a launch reads 1 to 8 config folders, not ${JSON.stringify(opts.configCount)}`)
  if (typeof opts.needsLeft !== 'boolean') throw new Error('needsLeft says whether the verdict rests on a left record: true or false')
  const notIdle: LaunchPick = { wait: 'input', why: INPUT_REFUSALS.unread }
  if (opts.replacing) {
    const tab = opts.pane
    const paneOk = tab !== undefined && PANE_TOKEN.test(tab.token) && paneFallback(probe, tab.pane) === undefined && paneReads(tab.pane, opts.configCount) === undefined && (!opts.needsLeft || paneNoLeft(tab.pane) === undefined) && (opts.remoteControl !== true || paneRemote(tab.pane) === undefined)
    // A window a launch opened (its wrapper hosted, the pane file says): the places placement.json names
    // come first, so a session that landed in a plain window only because its tab or named window was
    // refused goes back to it; this window is the fallback, before a new one. A tab you typed `claude`
    // in, or a window with no placement to follow, keeps the session, as ever. The plain window's place is
    // never one of them: this is a plain window already, and a new one each move would only add windows.
    const placedFirst = paneOk && tab.pane.hosted === true ? placedLegs(probe, placement, opts).legs.filter(leg => !isPlainWindow(leg)) : []
    if (paneOk && placedFirst.length === 0) return { where: { pane: { token: tab.token } } }
    const slot = probe.slot
    if (slot !== null && slotVerified(slot)) return { where: { slot: slot.id } }
    const fallback = slot !== null ? slotFallback(slot) : probe.slotSeen ? SLOT_NOT_RECOGNISED : undefined
    if (opts.needsInput === true && !inputReadable(probe)) return notIdle
    if (paneOk) {
      const [first, ...then] = [...placedFirst, { pane: { token: tab.token } } as const]
      return { where: first as LaunchWhere, then }
    }
    const { legs } = placedLegs(probe, placement, opts)
    const [first, ...then] = [...legs, { window: true } as const]
    return { where: first as LaunchWhere, ...(fallback === undefined ? {} : { fallback }), ...(then.length === 0 ? {} : { then }) }
  }
  if (!inputReadable(probe)) return notIdle
  if (opts.configDir === undefined || opts.now === undefined) throw new Error('a launch of another process names the config folder it needs, and now')
  if (opts.workspace === undefined) throw new Error('a launch of another process names its workspace: with none, the tags on tabs and windows would not hold it')
  const slots = idleSlots(probe, placement, { configDir: opts.configDir, now: opts.now, ...(opts.workspace === undefined ? {} : { workspace: opts.workspace }) })
  const first = slots[0]
  if (placement === null || placement.launch === undefined) return first !== undefined ? { where: { slot: first.id } } : { where: { window: true } }
  const { legs, why } = placedLegs(probe, placement, { ...opts, using: 'launch' })
  // Each place in the file's order: a slot where `prefer` names it, or the placed legs as they fall.
  const ordered: LaunchWhere[] = []
  for (const leg of placement.launch.prefer) {
    if (leg === 'slot' && first !== undefined) ordered.push({ slot: first.id })
    if (leg === 'tab') ordered.push(...legs.filter(place => typeof place === 'object' && 'tab' in place))
    if (leg === 'window') ordered.push(...legs.filter(place => typeof place === 'object' && 'window' in place))
  }
  const [next, ...then] = ordered
  if (next === undefined) return { wait: 'slot', why: `no slot is idle, and no tab or window is open to it${why === undefined ? '' : ` (${why})`}` }
  return { where: next, ...(then.length === 0 ? {} : { then }) }
}

/** The claim a place takes, when the place decides it: its slot's. Undefined: a launch's own, fresh for each launch, a tab's and a named window's too (the tab names it to its runner), so a later launch that takes the lock over turns an earlier one away. */
export function claimOf(where: LaunchWhere): string | undefined {
  return where !== 'auto' && 'slot' in where ? `slot:${where.slot}` : undefined
}

/** The label a tab or a named window gets for a resume, when the placement gives none: of letters, digits and a hyphen. */
export const resumeTitle = (id: string): string => `resume-${id.slice(0, 8)}`

// ---------------------------------------------------------------------------------------------
// The grid (#91): where launch_sessions opens each session of a list, a pure function of the list, the grid and the probe.

/**
 * A session launch_sessions is asked to open: its name (AREA_NAME), the conversation to resume (`id`) or none (a new one
 * under that name), its folder, a first prompt, whether Remote Control stays off (`remoteControl: false`; on by
 * default), and its prompt bar color.
 */
export type GridSession = { readonly name: string; readonly id?: string; readonly folder: string; readonly prompt?: string; readonly remoteControl?: boolean; readonly color?: LaunchColor }

/**
 * Where planGrid puts one session: its grid window; `new`, the first tab of a window that isn't open, which opens it at
 * its place (`rect`, which that tab sets, or `maximized`, wt's -M), or `join`, a tab in a window open already or opened
 * by an earlier step; and `by`, how the window was chosen: its fixed slot, a free cell, or overflow.
 */
export type GridStep = { readonly session: GridSession; readonly window: string; readonly opens: 'new' | 'join'; readonly place?: { readonly rect: PixelRect } | { readonly maximized: true }; readonly by: 'fixed' | 'free' | 'overflow' }

/** planGrid's answer: the steps in the order they run, the sessions no window takes and why, and what the caller is told besides. */
export type GridPlan = { readonly steps: readonly GridStep[]; readonly refused: readonly { readonly session: GridSession; readonly why: string }[]; readonly notes: readonly string[] }

/** How many sessions launch_sessions opens in one call. */
export const GRID_SESSIONS_MAX = 16

/**
 * The windows open now, by name: each live slot runner's beacon carries its tab's window stamp
 * (CLAUDE_SELF_TOOLS_WT_WINDOW); undefined when the probe could not read the slot runners. Compared exactly: a beacon
 * whose name differs only in case is not taken for a grid window, so the grid window is opened new, and its first
 * tab, landing in that window after all, counts two consoles and places nothing.
 */
export function openWindows(probe: Probe): ReadonlySet<string> | undefined {
  if (probe.slots === null) return undefined
  return new Set(probe.slots.flatMap(slot => (slot.beacon?.window === undefined ? [] : [slot.beacon.window])))
}

/**
 * Where each session of `sessions` goes in `grid`, given the windows open now (openWindows of the probe); a pure
 * function, in three passes, and the steps run in that order:
 * 1. fixed slots: each window with `tabs`, in file order, takes the sessions it names, in its tabs' order;
 * 2. free cells: every other session, in the list's order, takes a window without `tabs` that isn't open, one each,
 *    in file order (a free cell whose window holds a live slot is taken);
 * 3. overflow: the sessions past the free cells go as further tabs into those same free cells, in turn, in the same
 *    order; with no free cell, into the fixed windows, in turn, and a note says so; with neither, each is refused.
 * Never into a window the grid doesn't name. (A window seen open that closes before its join step is opened again by
 * that tab, unplaced: a race the plan can't see.) A window's first step is `new` (with
 * its place) unless it is open already; every later one `join`s it: what the plan says. The run reads it again as it
 * goes (launch_sessions' runGridSteps), so a step whose window's first tab was refused opens that window itself.
 * Throws on a list or a grid of another shape: a name or an id twice in the list, a name in two fixed slots, more than
 * GRID_SESSIONS_MAX sessions. The windows open must have been read: a caller with none to give refuses (Low 8).
 */
export function planGrid(sessions: readonly GridSession[], grid: Grid, open: ReadonlySet<string>): GridPlan {
  if (sessions.length > GRID_SESSIONS_MAX) throw new Error(`a grid launch opens at most ${GRID_SESSIONS_MAX} sessions`)
  const names = new Set<string>()
  const ids = new Set<string>()
  for (const s of sessions) {
    if (names.has(s.name)) throw new Error(`the list names ${s.name} twice`)
    names.add(s.name)
    if (s.id !== undefined) {
      if (ids.has(s.id)) throw new Error(`the list names conversation ${s.id} twice`)
      ids.add(s.id)
    }
  }
  const fixedOf = new Map<string, GridWindow>()
  for (const w of grid.windows) {
    for (const tab of w.tabs ?? []) {
      if (fixedOf.has(tab)) throw new Error(`the grid names ${tab} in two fixed slots`)
      fixedOf.set(tab, w)
    }
  }
  const notes: string[] = []
  const opened = new Set<string>(open)
  const steps: GridStep[] = []
  const refused: { session: GridSession; why: string }[] = []
  const step = (session: GridSession, w: GridWindow, by: GridStep['by']): void => {
    const isNew = !opened.has(w.window)
    opened.add(w.window)
    const place = !isNew ? undefined : w.rect !== undefined ? { rect: w.rect } : w.maximized === true ? { maximized: true as const } : undefined
    steps.push({ session, window: w.window, opens: isNew ? 'new' : 'join', ...(place === undefined ? {} : { place }), by })
  }
  // 1. Fixed slots.
  for (const w of grid.windows) for (const tab of w.tabs ?? []) {
    const session = sessions.find(s => s.name === tab)
    if (session !== undefined) step(session, w, 'fixed')
  }
  // 2. Free cells.
  const free = grid.windows.filter(w => w.tabs === undefined && !open.has(w.window))
  const rest = sessions.filter(s => !fixedOf.has(s.name))
  rest.slice(0, free.length).forEach((session, i) => step(session, free[i] as GridWindow, 'free'))
  // 3. Overflow.
  const over = rest.slice(free.length)
  const ring = free.length > 0 ? free : grid.windows.filter(w => w.tabs !== undefined)
  if (over.length > 0 && free.length === 0) {
    notes.push(ring.length > 0 ? `no free cell is left, so ${over.length === 1 ? 'one session goes' : `${over.length} sessions go`} as further tabs into the fixed windows, in turn` : 'no free cell is left, and the grid has no fixed window')
  }
  over.forEach((session, k) => {
    if (ring.length === 0) refused.push({ session, why: 'the grid has no free cell left and no fixed window, and a session never goes into a window the grid does not name' })
    else step(session, ring[k % ring.length] as GridWindow, 'overflow')
  })
  return { steps, refused, notes }
}

/** One line of a plan (launch_sessions with `plan: true`): the session, the window opened or joined, how, the tab's title, and resume or start. */
export function gridPlanLine(step: GridStep): string {
  const how = step.by === 'fixed' ? 'its fixed slot' : step.by === 'free' ? 'a free cell' : 'overflow'
  const where = step.opens === 'new' ? `opens window ${step.window}${step.place === undefined ? '' : 'rect' in step.place ? ` at [${step.place.rect.join(', ')}]` : ' maximized'}` : `joins window ${step.window}`
  const what = step.session.id === undefined ? 'starts a new session' : `resumes ${step.session.id}`
  return `${step.session.name}: ${where} (${how}), tab ${step.session.name}, ${what}${step.session.prompt === undefined ? '' : ', with a first prompt'}`
}

/**
 * Windows Terminal's version as a tab's launch reads it (READ_WT_VERSION, after the module path's reset, never by
 * running wt): one line, `wt <version>`, or `wt none` when neither the Store's nor the Preview's can be read.
 */
export function wtVersionScript(): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    ...READ_WT_VERSION,
    "[Console]::Out.WriteLine('wt ' + $(if ($null -eq $wtVersion) { 'none' } else { $wtVersion.ToString() }))",
  ].join('\r\n')
}

/** wtVersionScript's answer: undefined when Windows Terminal is WT_MIN.stamps or later, else why not. */
export function wtVersionFault(stdout: string): string | undefined {
  const line = /^wt (none|\d{1,5}(?:\.\d{1,9}){1,3})\s*$/m.exec(stdout)
  if (line === null) return "Windows Terminal's version could not be read"
  if (line[1] === 'none') return `Windows Terminal ${WT_MIN.stamps} or later is not installed (no version could be read)`
  const [major, minor] = (line[1] as string).split('.').map(Number) as [number, number]
  const [needMajor, needMinor] = WT_MIN.stamps.split('.').map(Number) as [number, number]
  if (major < needMajor || (major === needMajor && minor < needMinor)) return `Windows Terminal is ${line[1]}, older than the ${WT_MIN.stamps} a tab needs`
  return undefined
}

/**
 * Whether wt.exe is at the path a tab's launch runs it from, under the state folder's parent (never run): one line,
 * `wtexe yes` or `wtexe no`. Throws on a state folder a script doesn't take.
 */
export function wtExeScript(stateDir: string): string {
  const state = checkFolder('the state folder', stateDir)
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    `$state = ${literal(state)}`,
    "$wtExe = Join-Path (Split-Path -Parent $state) 'Microsoft\\WindowsApps\\wt.exe'",
    "[Console]::Out.WriteLine('wtexe ' + $(if (Test-Path -LiteralPath $wtExe -PathType Leaf) { 'yes' } else { 'no' }))",
  ].join('\r\n')
}

/** wtExeScript's answer: undefined when wt.exe is there, else why not. */
export function wtExeFault(stdout: string): string | undefined {
  const line = /^wtexe (yes|no)\s*$/m.exec(stdout)
  if (line === null) return 'whether wt.exe is there could not be read'
  return line[1] === 'yes' ? undefined : 'wt.exe is not at %LOCALAPPDATA%\\Microsoft\\WindowsApps, where a launch runs it from'
}


// ---------------------------------------------------------------------------------------------
// The claim lock: released, and checked at the last look.

/** The release script's answer: the lock removed, none there, one naming another, or one held by a taker throughout. */
export const RELEASED = /^(released|absent|not-ours|busy)\s*$/m

function checkClaim(input: { readonly stateDir: string; readonly id: string; readonly by: string }): { state: string; id: string; by: string } {
  const state = checkFolder('the state folder', input.stateDir)
  const id = checkId(input.id)
  if (!CLAIM_BY.test(input.by)) throw new Error(`not a claimant: ${JSON.stringify(input.by)}`)
  return { state, id, by: input.by }
}

/**
 * Removes the claim lock on `id`, only when it names `by`. It reads the lock through a handle that
 * lets no one else write it, and deletes it while still holding that handle, so it can never remove
 * a lock someone took over in between. A lock a taker holds, or one a reader has open so that it can't
 * be deleted yet, is tried again twice, 250 ms apart; then it is left in place (`busy`), which refuses
 * every other move until it goes stale, 15 minutes after its creator exits.
 * Throws on any input that isn't what it must be.
 */
export function releaseScript(input: { readonly stateDir: string; readonly id: string; readonly by: string }): string {
  const { state, id, by } = checkClaim(input)
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    `$path = ${literal(claimPath(state, id))}`,
    "$answer = 'busy'",
    "for ($try = 0; $try -lt 3 -and $answer -eq 'busy'; $try++) {",
    '  if ($try -gt 0) { Start-Sleep -Milliseconds 250 }',
    "  try { $stream = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'Read, Delete') }",
    '  catch {',
    "    if ($_.Exception -is [IO.FileNotFoundException] -or $_.Exception.InnerException -is [IO.FileNotFoundException] -or $_.Exception -is [IO.DirectoryNotFoundException] -or $_.Exception.InnerException -is [IO.DirectoryNotFoundException]) { $answer = 'absent'; continue }",
    `    if ${IS_IO} { continue }`,
    '    throw',
    '  }',
    '  try {',
    '    $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8, $true, 4096, $true)',
    '    $text = $reader.ReadToEnd()',
    '    $reader.Dispose()',
    '    $lock = $null',
    '    try { $lock = $text | ConvertFrom-Json } catch { $lock = $null }',
    // Deleted while this handle, which shares delete, still keeps every writer out.
    // A reader that has it open without sharing delete makes the delete fail: try again, then leave it.
    `    if ($null -eq $lock -or $lock.by -cne '${by}') { $answer = 'not-ours' } else { try { [IO.File]::Delete($path); $answer = 'released' } catch { if ${IS_IO} { $answer = 'busy' } else { throw } } }`,
    '  } finally { $stream.Dispose() }',
    '}',
    '$answer',
  ].join('\r\n')
}

/** The relock script's answer: the lock re-owned, none there, one naming another, or one held by a taker throughout. */
export const RELOCKED = /^(relocked|absent|not-ours|busy|held)\s*$/m

/**
 * Re-owns the claim lock on `id` to `holder` (review gap 7): a launch whose process is stuck at a dialog
 * keeps the conversation claimed, and the lock isn't stale while that process runs, whoever made it. Only
 * a lock naming this launch's `by`: read and rewritten through one handle that lets no one else write it,
 * every other field as it was. Throws on any input that isn't what it must be.
 */
export function relockScript(input: { readonly stateDir: string; readonly id: string; readonly by: string; readonly holder: ProcessRef }): string {
  const { state, id, by } = checkClaim(input)
  if (!isPid(input.holder.pid) || !isTicks(input.holder.created)) throw new Error('the holder is not a pid and a time as a string')
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    `$path = ${literal(claimPath(state, id))}`,
    "$answer = 'busy'",
    "for ($try = 0; $try -lt 3 -and $answer -eq 'busy'; $try++) {",
    '  if ($try -gt 0) { Start-Sleep -Milliseconds 250 }',
    '  try { $stream = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::Read) }',
    '  catch {',
    "    if ($_.Exception -is [IO.FileNotFoundException] -or $_.Exception.InnerException -is [IO.FileNotFoundException] -or $_.Exception -is [IO.DirectoryNotFoundException] -or $_.Exception.InnerException -is [IO.DirectoryNotFoundException]) { $answer = 'absent'; continue }",
    `    if ${IS_IO} { continue }`,
    '    throw',
    '  }',
    '  try {',
    '    $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8, $true, 4096, $true)',
    '    $text = $reader.ReadToEnd()',
    '    $reader.Dispose()',
    '    $lock = $null',
    '    try { $lock = $text | ConvertFrom-Json } catch { $lock = $null }',
    `    if ($null -eq $lock -or $lock.by -cne '${by}') { $answer = 'not-ours' }`,
    '    else {',
    // A different holder, still running, stays: two launches stuck under one `by` hold what each holds.
    `      $held = $false; if ($null -ne $lock.holder -and $lock.holder.pid -is [ValueType] -and "$($lock.holder.created)" -match '^\\d{1,20}\\z' -and -not ([long]$lock.holder.pid -eq ${input.holder.pid} -and "$($lock.holder.created)" -ceq '${input.holder.created}')) { $other = Get-CimInstance -ClassName Win32_Process -Filter ("ProcessId = " + [long]$lock.holder.pid) -Property ProcessId, CreationDate; if ($null -ne $other -and [math]::Abs($other.CreationDate.ToFileTimeUtc() - [long]"$($lock.holder.created)") -le ${PROC_START_TOLERANCE}) { $held = $true } }`,
    "      if ($held) { $answer = 'held' } else {",
    `      $bytes = [Text.Encoding]::UTF8.GetBytes(([ordered]@{ v = $lock.v; by = $lock.by; pid = $lock.pid; created = $lock.created; at = $lock.at; transport = $lock.transport; holder = [ordered]@{ pid = ${input.holder.pid}; created = '${input.holder.created}' } } | ConvertTo-Json -Compress -Depth 3))`,
    '      [void]$stream.Seek(0, [IO.SeekOrigin]::Begin)',
    '      $stream.SetLength(0)',
    '      $stream.Write($bytes, 0, $bytes.Length)',
    '      $stream.Flush()',
    "      $answer = 'relocked'",
    '      }',
    '    }',
    '  } finally { $stream.Dispose() }',
    '}',
    '$answer',
  ].join('\r\n')
}

/** The claim check's answer: the lock names the claimant, names another (or can't be read), or isn't there. */
export const CLAIM_CHECKED = /^(ours|not-ours|absent)\s*$/m

/** The claim check's other answer: the conversation is held, or may be, by another process now (L1, L2). */
export const CLAIM_CHECK_LIVE = /^live (.{1,1000}?)\s*$/m

/**
 * RECHECK for the in-place last look of a return trip (claimCheckScript's `self`, #31): one line more,
 * right before the refusal of a conversation named outside its sessionId. That refusal stands, but for
 * this very process's own current registry file (its pid, and its start as the file and the process
 * table both say) naming `$id` only as a formerNames entry's sessionId (Get-Mentions), while its own left
 * record of `$id` is there (`$selfLeft`): a conversation it held earlier and left, as liveness reads it.
 * Every other line is RECHECK's: the window's, the slot runner's, the claude wrapper's and
 * claude-launch.ps1's copies stay as they are, since none of them runs beside the process it checks.
 */
export const RECHECK_SELF: readonly string[] = (() => {
  const at = RECHECK.findIndex(line => line.startsWith('    if ($named) {'))
  if (at < 0) throw new Error("RECHECK has no refusal of a conversation named outside its sessionId")
  return [
    ...RECHECK.slice(0, at),
    `    if ($named -and $selfLeft -and [long]$f.BaseName -eq $selfPid -and $near) { $selfStart = $false; try { $selfStart = [long]$e.pid -eq $selfPid -and [math]::Abs([decimal]$p.CreationDate.ToFileTimeUtc() - [decimal]$selfCreated) -le ${PROC_START_TOLERANCE} } catch { $selfStart = $false }; $said = Get-Mentions $e @($id); if ($selfStart -and $said.former -ccontains $id -and $said.mentions.Count -eq 0) { $named = $false } }`,
    ...RECHECK.slice(at),
  ]
})()

/**
 * The lines RECHECK_SELF needs, before it: `$selfPid` and `$selfCreated` (this process, checked), Get-Mentions,
 * and `$selfLeft`, whether this process's left record of `id` is there, read as the probe reads it
 * (leftReadLines, its MAC checked inside the script): one record, of its shape, its MAC matched, naming
 * `id`, by this pid and start. Anything unread is no record.
 */
function selfLeftLines(state: string, id: string, self: ProcessRef): string[] {
  return [
    `$selfPid = ${self.pid}`,
    `$selfCreated = '${self.created}'`,
    '$errors = New-Object System.Collections.ArrayList',
    ...GET_MENTIONS,
    ...leftReadLines(state, [id]),
    '$selfLeft = $false',
    `try { if ($errors.Count -eq 0 -and $leftOut.Count -eq 1) { $l = $leftOut[0]; $selfLeft = ($l.ok -eq $true -and $l.macOk -eq $true -and $l.id -ceq $id -and [long]$l.pid -eq $selfPid -and [math]::Abs([decimal]$l.created - [decimal]$selfCreated) -le ${PROC_START_TOLERANCE}) } } catch { $selfLeft = $false }`,
  ]
}

/**
 * The last look before an in-place /resume, as the window and the slot take theirs: first the
 * re-check (RECHECK: L1 and L2 of `id`, from `configDirs`' registries and every process's command
 * line), and, with `left`, the left record's stat (leftRecheck: the transcript unchanged since it was
 * left), answering `live <why>` when anything holds it, changed or can't be read; then the claim lock
 * on `id`, whether it names `by`. With `self`, this process (its pid and creation time, as liveness's
 * `self`), the re-check is RECHECK_SELF: a return trip in place to a conversation this process held
 * earlier and left (its formerNames, and its left record) is not refused for that. Changes nothing.
 */
export function claimCheckScript(input: { readonly stateDir: string; readonly id: string; readonly by: string; readonly configDirs: readonly string[]; readonly left?: LeftStat; readonly self?: ProcessRef }): string {
  const { state, id, by } = checkClaim(input)
  if (input.configDirs.length < 1 || input.configDirs.length > 8) throw new Error('the claim check reads 1 to 8 config folders')
  const configDirs = input.configDirs.map(dir => checkFolder('a config folder', dir))
  const self = input.self
  if (self !== undefined && (!isPid(self.pid) || !isTicks(self.created))) throw new Error('this process is not a pid and a time as a string')
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    `$id = '${id}'`,
    `$configDirs = @(${configDirs.map(literal).join(', ')})`,
    ...(self === undefined ? [] : selfLeftLines(state, id, self)),
    '$live = $null',
    'try {',
    ...(self === undefined ? RECHECK : RECHECK_SELF).map(line => `  ${line}`),
    ...(input.left === undefined ? [] : leftRecheck(input.left).map(line => `  ${line}`)),
    '} catch { $live = "whether it is open elsewhere is unknown: the registry or the process table could not be read (" + $_.Exception.Message + ")" }',
    String.raw`if ($null -ne $live) { "live " + ($live -split "\r?\n")[0]; exit 0 }`,
    `$path = ${literal(claimPath(state, id))}`,
    "if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { 'absent'; exit 0 }",
    '$lock = $null',
    'try { $lock = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $lock = $null }',
    `if ($null -ne $lock -and $lock.by -ceq '${by}') { 'ours' } else { 'not-ours' }`,
  ].join('\r\n')
}

// ---------------------------------------------------------------------------------------------
// The claude wrapper's tab: a restart or a switch resumed in the same Windows Terminal tab.
//
// The claude wrapper (tools/claude-wrapper/claude-wrapper.ps1) is a `claude` function in the
// person's PowerShell profile. Each time `claude` is typed it gives claude.exe a fresh token,
// CLAUDE_PANE_TOKEN (a lowercase UUID), and writes a pane file, panePath(state, token):
// `{ "v": 4, "pid": <its PowerShell's process id>, "started": "<that process's start, a FILETIME>" }`.
// When claude exits, it looks for the ticket, paneTicketPath(state, token), deletes it before
// anything else, and runs `claude --resume <id>` in that tab (with `--remote-control <name>` when the
// ticket names Remote Control's name, `rc`) only when the ticket holds: the rules of
// checkPaneTicket, and on disk, its folder is there, its project holds the conversation's transcript,
// and the claim lock on the conversation names the ticket's claim (`by`); then, at most 30 resumes within
// any hour and never a fourth within 30 seconds; and last, right before claude runs, the same last look the slot
// runner and the window take (RECHECK, line for line): no running Claude Code holds the conversation,
// read from its own config folder and every config folder the ticket names (`configDirs`), as the
// window's and the slot's last looks read every one the switch reads.
// Then it loops: a resumed session can restart again.
//
// The token is no secret (it names the pane file, and every process under claude has it), so the
// claim and the last look are what keep a ticket from putting a second process on a conversation.
// The plugins write a ticket for a pane file of version 4, the wrapper that makes those checks, reads
// the ticket's config folders and passes its Remote Control name; of version 3 (the wrapper before
// that, which passes no Remote Control name) when the move passes Remote Control no name
// (paneRemote); or of version 2 (the one before that, which reads its own config folder alone) when the
// launch reads that one config folder alone as well (paneReads); an older or edited one gets a new
// window. And only when the pane file's process is this claude.exe's own parent (paneFallback): a
// claude started under another one inherits the token, but its parent is a tool's shell, and it gets a
// new window as before.

/**
 * The claude wrapper's pane file: the PowerShell that runs claude, by its process id and its start (a
 * FILETIME as an exact decimal string), and the wrapper's version: 4 passes a ticket's Remote Control
 * name beside its resume; 3 and 4 read every config folder a ticket names at their last look, 2 its own alone.
 */
export type Pane = {
  readonly pid: number
  readonly started: string
  readonly v: 2 | 3 | 4
  /**
   * The wrapper is hosted by claude-launch.ps1 -Wrapper -Hosted in a window a launch opened (`"hosted": true` in the
   * file), not typed at a prompt: a move out of it goes first to the place placement.json names, when it
   * names one (pickLaunchTransport), so a session in a window only because its tab was refused goes back.
   */
  readonly hosted?: true
}

/** The pane file's version that the current claude wrapper writes: the claim check, the last look, the ticket's config folders read, and its Remote Control name passed beside the resume. */
export const PANE_VERSION = 4

/** The pane file's version from which the wrapper's last look reads every config folder its ticket names and checks its left record. */
export const PANE_LOOKS_VERSION = 3

/**
 * A pane file's text, checked: `{ v: 4, pid, started }`, or version 3's or 2's; `why` naming what it isn't.
 * Version 1 is a wrapper without the claim check and the last look: no ticket for it.
 */
export function parsePane(text: string): Pane | { readonly why: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { why: "this tab's pane file is not JSON" }
  }
  if (isRecord(raw) && raw.v === 1) {
    return { why: "this tab's claude wrapper is an older one (its pane file is version 1), which checks neither the claim nor whether the conversation is open: copy the current claude-wrapper.ps1 into place" }
  }
  if (!isRecord(raw) || (raw.v !== PANE_VERSION && raw.v !== 3 && raw.v !== 2) || !isPid(raw.pid) || !isTicks(raw.started)) return { why: "this tab's pane file is not { v: 4, pid, started }" }
  return { pid: raw.pid as number, started: raw.started as string, v: raw.v as 2 | 3 | 4, ...(raw.hosted === true ? { hosted: true as const } : {}) }
}

/**
 * Why the claude wrapper's tab can't take a move that turns Remote Control on under a name, or undefined
 * when it can: the wrapper of pane file version PANE_VERSION passes the ticket's `rc` as --remote-control
 * <name> beside its --resume; an older one resumes with --resume alone, and Remote Control would come
 * back under whatever title Claude Code gives it.
 */
export function paneRemote(pane: Pane): string | undefined {
  if (pane.v >= PANE_VERSION) return undefined
  return `this tab's claude wrapper is an older one (its pane file is version ${pane.v}), which passes no Remote Control name on its resume, and this move turns Remote Control on under the session's name: copy the current claude-wrapper.ps1 into place`
}

/**
 * Why the claude wrapper's tab can't take a launch whose last look must read `configCount` config
 * folders, or undefined when it can: a wrapper of pane file version 2 reads its own config folder
 * alone, so it takes a launch that reads that one alone; version 3 and later read every one the ticket names.
 */
export function paneReads(pane: Pane, configCount: number): string | undefined {
  if (pane.v >= PANE_LOOKS_VERSION || configCount <= 1) return undefined
  return `this tab's claude wrapper is an older one (its pane file is version 2), whose last look reads its own config folder alone, and this move reads ${configCount}: copy the current claude-wrapper.ps1 into place`
}

/**
 * Why the claude wrapper's tab can't take a move that rests on a left record (it waived L3 and L5), or
 * undefined when it can: version 3 checks the transcript against the ticket's `left` at its last look.
 */
export function paneNoLeft(pane: Pane): string | undefined {
  if (pane.v >= PANE_LOOKS_VERSION) return undefined
  return "this tab's claude wrapper is an older one (its pane file is version 2), whose last look doesn't check a left record, and this move rests on one (a return trip soon after a switch): copy the current claude-wrapper.ps1 into place"
}

/**
 * The pane file of the tab with `token` (the session's CLAUDE_PANE_TOKEN, which the caller reads by
 * its literal name), read with the engine and checked; `why` when there is none, or it isn't one.
 */
export async function readPane($: EngineInterface, state: string, token: string): Promise<Pane | { readonly why: string }> {
  const path = panePath(state, token)
  if (path === undefined) return { why: 'CLAUDE_PANE_TOKEN is not a token the claude wrapper gives (a lowercase UUID)' }
  let text: unknown
  try {
    text = await $.fs.read(path)
  } catch {
    return { why: `this tab's pane file (${path}) can't be read` }
  }
  return typeof text === 'string' ? parsePane(text) : { why: `this tab's pane file (${path}) can't be read as text` }
}

/** The names the claude wrapper's PowerShell runs under. */
const POWERSHELL_NAME = /^(?:pwsh|powershell)\.exe$/i

/**
 * Why the claude wrapper's tab can't take a restart or a switch, or undefined when it can: the pane
 * file's process is this session's claude.exe's own parent (the parent of the top of its run of
 * claude.exe parents, older than it, from the probe's process table), a PowerShell, started when the
 * pane file says, within 1 ms (its id wasn't taken by another process since).
 */
export function paneFallback(probe: Probe, pane: Pane): string | undefined {
  const table = byPid(probe)
  const session = sessionProcess(probe, table)
  if (session === undefined) return "this session's own claude.exe wasn't found above the probe, so its parent can't be checked"
  const parent = parentOf(table, session)
  if (parent === undefined) return `the parent of claude.exe ${session.pid} isn't running`
  if (parent.pid !== pane.pid) return `the tab's claude wrapper (PowerShell ${pane.pid}) is not the parent of claude.exe ${session.pid}; ${parent.name} ${parent.pid} is`
  if (!POWERSHELL_NAME.test(parent.name)) return `the parent of claude.exe ${session.pid} is ${parent.name} ${parent.pid}, not PowerShell`
  if (!near(parent.created, pane.started)) return `the tab's pane file names process ${pane.pid}, but that process started at another time (another process took its id)`
  return undefined
}

/**
 * A ticket for the claude wrapper's tab: the tab's token, the conversation to resume, the claim lock's
 * claimant on it (`launch:<uuid>`), its folder, when (milliseconds since the epoch), and the config
 * folders its last look reads besides the wrapper's own (`configDirs`, 1 to 8; the plugins always
 * name them).
 */
export type PaneTicket = {
  readonly v: 1
  readonly token: string
  readonly resume: string
  readonly by: string
  readonly dir: string
  readonly at: number
  readonly configDirs?: readonly string[]
  /** A left record's stat, when the switch rests on one: the wrapper's last look checks the transcript against it (LEFT_RECHECK). */
  readonly left?: LeftStat
  /**
   * Remote Control's name (AREA_NAME), when the move turns it on: the wrapper of pane file version PANE_VERSION
   * passes it as --remote-control <name> beside its --resume, so the session connects under it from its first connect.
   */
  readonly rc?: string
  /** The session's name (AREA_NAME): the wrapper passes it as --name <name> beside its --resume; an older wrapper resumes without it. */
  readonly name?: string
}


/**
 * Why the claude wrapper doesn't use a ticket, each as it prints it, in the order it checks them; it
 * checks the folder's being there, the transcript and the lock on disk, past checkPaneTicket. Then come
 * its caps, and last the re-check (RECHECK), whose words are the slot runner's and the window's.
 */
export const PANE_WHY = {
  json: 'it is not a JSON object',
  withdrawn: 'it was withdrawn',
  version: 'it is not version 1',
  token: 'it is for another tab',
  resume: 'it names no conversation by its id',
  claim: 'it names no claim',
  age: 'its time is not within the last 120 seconds',
  dir: 'its folder is not an existing folder',
  configs: 'its config folders are not absolute folders',
  left: "its left record's stat is not a size and a time, or an exit time",
  rc: 'its Remote Control name is not a session name',
  name: 'its name is not a session name',
  transcript: "no transcript of it is under its folder's project",
  lock: 'the claim lock on that conversation does not name this ticket',
} as const

/** A drive-absolute folder with no quote of any kind or control character: the folder rule the wrapper and the slot runner read a record by. */
const TICKET_DIR = /^[A-Za-z]:\\/
const TICKET_DIR_UNSAFE = /[\u0000-\u001f"'\u2018-\u201e]/

/**
 * A ticket's text as the claude wrapper reads it, by the same rules in the same order: a JSON object;
 * not withdrawn (`cancelled: true`, which a switch or restart that took it back writes over it); `v`
 * the number 1; `token` exactly the tab's; `resume` a session id; `by` one launch's claim; `at` a
 * number within the last 120 seconds (and not more than 5 seconds ahead); `dir` a drive-absolute
 * folder with no quote or control character; `configDirs`, when there, a list of 1 to 8 such folders
 * (each at most 240 characters); `left`, when there, `{ size, mtime }` or `{ exitAt }` in whole
 * numbers and nothing else; `rc`, when there, a session name (AREA_NAME). The wrapper then checks on disk that `dir` is there,
 * that its project, in its own config folder, holds `<resume>.jsonl` (by name; it never reads it),
 * and that the claim lock on `resume` names `by`; then its caps; and right before claude runs, RECHECK,
 * then with `left` LEFT_RECHECK.
 */
export function checkPaneTicket(text: string, token: string, now: number): { readonly ticket: PaneTicket } | { readonly why: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { why: PANE_WHY.json }
  }
  if (!isRecord(raw)) return { why: PANE_WHY.json }
  if (raw.cancelled === true) return { why: PANE_WHY.withdrawn }
  if (raw.v !== 1) return { why: PANE_WHY.version }
  if (typeof raw.token !== 'string' || raw.token !== token) return { why: PANE_WHY.token }
  if (typeof raw.resume !== 'string' || !SESSION_ID.test(raw.resume)) return { why: PANE_WHY.resume }
  if (typeof raw.by !== 'string' || !LAUNCH_CLAIM.test(raw.by)) return { why: PANE_WHY.claim }
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at) || now - raw.at > PANE_TICKET_MS || now - raw.at < -PANE_AHEAD_MS) return { why: PANE_WHY.age }
  if (typeof raw.dir !== 'string' || !TICKET_DIR.test(raw.dir) || TICKET_DIR_UNSAFE.test(raw.dir)) return { why: PANE_WHY.dir }
  const dirs = raw.configDirs
  if (dirs !== undefined) {
    const isFolder = (dir: unknown): boolean => typeof dir === 'string' && dir.length <= 240 && TICKET_DIR.test(dir) && !TICKET_DIR_UNSAFE.test(dir)
    if (!Array.isArray(dirs) || dirs.length < 1 || dirs.length > 8 || !dirs.every(isFolder)) return { why: PANE_WHY.configs }
  }
  // No left record, or null, as the wrapper reads it ($null): no left record check.
  const absent = raw.left === undefined || raw.left === null
  const left = absent ? undefined : ticketLeft(raw.left)
  if (!absent && left === undefined) return { why: PANE_WHY.left }
  // No Remote Control name, or null, as the wrapper reads it ($null): --resume alone.
  const rc = raw.rc === undefined || raw.rc === null ? undefined : raw.rc
  if (rc !== undefined && (typeof rc !== 'string' || !AREA_NAME.test(rc))) return { why: PANE_WHY.rc }
  // No name, or null: --resume without --name.
  const name = raw.name === undefined || raw.name === null ? undefined : raw.name
  if (name !== undefined && (typeof name !== 'string' || !AREA_NAME.test(name))) return { why: PANE_WHY.name }
  return {
    ticket: {
      v: 1,
      token: raw.token as string,
      resume: raw.resume as string,
      by: raw.by as string,
      dir: raw.dir as string,
      at: raw.at as number,
      ...(dirs === undefined ? {} : { configDirs: dirs as string[] }),
      ...(left === undefined ? {} : { left }),
      ...(rc === undefined ? {} : { rc: rc as string }),
      ...(name === undefined ? {} : { name: name as string }),
    },
  }
}

/** A ticket's left record stat, as the wrapper takes it: `{ size, mtime }` or `{ exitAt }`, whole numbers, nothing else. */
function ticketLeft(raw: unknown): LeftStat | undefined {
  if (!isRecord(raw)) return undefined
  const keys = Object.keys(raw).sort().join(',')
  if (keys === 'mtime,size' && isCount(raw.size) && isCount(raw.mtime)) return { size: raw.size, mtime: raw.mtime }
  if (keys === 'exitAt' && isCount(raw.exitAt)) return { exitAt: raw.exitAt }
  return undefined
}

/** What a ticket is built from: all of PaneTicket but its version. */
export type PaneTicketInput = Omit<PaneTicket, 'v'>

/**
 * A ticket for the claude wrapper's tab, as JSON. Throws on anything the wrapper wouldn't take as of
 * `at` (checkPaneTicket), on a token that isn't one, and on a folder that isn't an absolute folder
 * without quotes or control characters (isSafeFolder), so nothing else is written.
 */
export function paneTicket(input: PaneTicketInput): string {
  if (!PANE_TOKEN.test(input.token)) throw new Error(`not a tab's token: ${JSON.stringify(input.token)}`)
  checkFolder("the ticket's folder", input.dir)
  if (input.configDirs !== undefined) for (const dir of input.configDirs) checkFolder("a ticket's config folder", dir)
  const text = JSON.stringify({
    v: 1,
    token: input.token,
    resume: input.resume,
    by: input.by,
    dir: input.dir,
    at: input.at,
    ...(input.configDirs === undefined ? {} : { configDirs: input.configDirs }),
    ...(input.left === undefined ? {} : { left: 'size' in input.left ? { size: input.left.size, mtime: input.left.mtime } : { exitAt: input.left.exitAt } }),
    ...(input.rc === undefined ? {} : { rc: input.rc }),
    ...(input.name === undefined ? {} : { name: input.name }),
  })
  const checked = checkPaneTicket(text, input.token, input.at)
  if ('why' in checked) throw new Error(`not a ticket the claude wrapper takes: ${checked.why}`)
  return text
}

/** The line the pane script ends with once the ticket is in place: `pane <token>`. */
export const PANE_WRITTEN = /^pane ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*$/m

/**
 * The script that leaves the claude wrapper's tab its ticket (paneTicket), written whole under
 * another name in the panes folder and then moved into place, so the wrapper never reads half of one.
 * With `claim` (self-restart's: no probe took one), it first takes the claim lock on the ticket's
 * conversation for the ticket's own claimant (`by`), in the same run, as the launcher does
 * (`claim <by>`), and writes no ticket when another holds it (exit 5). Without it, the claim the
 * ticket names is the probe's (self-switch's). Throws on any input that isn't what it must be.
 * The plugins write a ticket through launch() ({ pane }), which takes the claim and writes the same
 * ticket in one run; this stays for a caller that writes a ticket alone (the wrapper's tests).
 */
export function paneScript(input: { readonly stateDir: string; readonly ticket: PaneTicketInput; readonly claim?: boolean }): string {
  const state = checkFolder('the state folder', input.stateDir)
  const text = paneTicket(input.ticket)
  const { token, resume, by } = input.ticket
  const claim =
    input.claim === true
      ? [
          `$id = '${resume}'`,
          // The session's claude.exe, as the launcher finds it: the nearest above this script, then the
          // top of its unbroken run of claude.exe parents.
          '$table = @{}',
          'foreach ($p in (Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate, CommandLine)) { $table[[int]$p.ProcessId] = $p }',
          ...GET_PARENT,
          ...GET_CREATED,
          '$session = $null',
          '$at = $table[[int]$PID]',
          'for ($i = 0; $i -lt 8 -and $null -ne $at; $i++) {',
          '  $at = Get-Parent $at',
          "  if ($null -ne $at -and $at.Name -eq 'claude.exe') { $session = $at; break }",
          '}',
          "if ($null -eq $session) { 'self-restart: no claude.exe above this script'; exit 3 }",
          'for ($i = 0; $i -lt 8; $i++) {',
          '  $up = Get-Parent $session',
          "  if ($null -eq $up -or $up.Name -ne 'claude.exe') { break }",
          '  $session = $up',
          '}',
          `$by = '${by}'`,
          "$transport = 'pane'",
          '$claimPath = Join-Path $state ("claims\\" + $id + ".lock")',
          ...TAKE_CLAIM,
          'if (-not $taken) { "self-restart: another switch or restart holds the claim on this conversation ($claimPath), so it is not resumed"; exit 5 }',
          '"claim $by"',
        ]
      : []
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    `$state = ${literal(state)}`,
    `$token = '${token}'`,
    ...claim,
    '$panes = Join-Path $state "panes"',
    '[void][IO.Directory]::CreateDirectory($panes)',
    '$final = Join-Path $panes ($token + ".next.json")',
    '$temp = Join-Path $panes ($token + "." + [guid]::NewGuid().ToString() + ".tmp")',
    `[IO.File]::WriteAllText($temp, ${literal(text)})`,
    // No backup file: [NullString]::Value, since PowerShell passes $null to a .NET string as "", which Replace refuses.
    'try { if ([IO.File]::Exists($final)) { [IO.File]::Replace($temp, $final, [NullString]::Value) } else { [IO.File]::Move($temp, $final) } }',
    'catch { [IO.File]::Delete($temp); throw }',
    '"pane $token"',
  ].join('\r\n')
}

// ---------------------------------------------------------------------------------------------
// The coordinator's gate.

/**
 * The gate file the coordinator plugin writes at gatePath(state, <conversation>):
 * `{ "v": 1, "coordinated": true, "at": <milliseconds since the epoch> }`. `coordinated` means the
 * coordinator runs switches in that conversation; one older than a day is ignored. `bad`: there is a
 * file, but not of this shape, which refuses as `coordinated` does.
 */
export function readGate(text: string, now: number): 'coordinated' | 'open' | 'stale' | 'bad' {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return 'bad'
  }
  if (!isRecord(raw) || raw.v !== 1 || typeof raw.coordinated !== 'boolean') return 'bad'
  const at = typeof raw.at === 'number' ? raw.at : typeof raw.at === 'string' ? Date.parse(raw.at) : Number.NaN
  if (!Number.isFinite(at)) return 'bad'
  if (now - at > GATE_MS) return 'stale'
  return raw.coordinated ? 'coordinated' : 'open'
}

// ---------------------------------------------------------------------------------------------
// The exit pre-check: what would make a queued /exit stop at its confirmation, or end work still
// running. self-exit and self-restart read it at the call and again when the exit is armed, and
// refuse while anything stands, so that nothing is queued that /exit would meet a dialog over; the
// coordinator's ready_for_reboot reads the same.

/**
 * One job as the built-in CronList tool lists it: a session cron (CronCreate, ScheduleWakeup, /loop).
 * `durable`: CronCreate's durable job, which survives the exit (the session's others end with it).
 */
export type CronJob = {
  readonly id: string
  readonly humanSchedule?: string
  readonly cron?: string
  readonly prompt?: string
  readonly recurring?: boolean
  readonly durable?: boolean
}

/** A wake-up self-wake holds for this session: by its note when the caller has it, or by when it is due (its marker's `due`). */
export type WakeLike = { readonly note?: string; readonly due?: number }

/**
 * One in-flight task as the classic Stop hook's `background_tasks` lists it (hooks reference, Stop
 * input): its id, its type (`shell`, `monitor`, `subagent`, `workflow`, ...), its status, what it is.
 */
export type BackgroundTask = { readonly id: string; readonly type?: string; readonly status?: string; readonly description?: string }

/**
 * What exitBlockers reads. Each is what was read, or a string: why it couldn't be read.
 * - `crons`: CronList's jobs, or the Stop hook's `session_crons` (stopCrons).
 * - `busy`: the probe, whose S6 says what runs under this session, or why it failed. Absent where
 *   there is no probe to run (off Windows: the probe is a Windows PowerShell script), which looks at
 *   nothing and says nothing; a caller on Windows always passes it.
 * - `tasks`: the Stop hook's `background_tasks` (stopTasks), which tells a Monitor from a shell. Absent
 *   where the caller has none to read: no plugin's pre-check has one (a classic Stop hook in each would be
 *   a new gating hook, for work the process tree and the agent list mostly show already).
 * - `agents`: `$.agent.list()`.
 * - `wake`: self-wake's pending wake-up, null for none. Absent while nothing reads it.
 */
export type ExitInputs = {
  readonly crons: readonly CronJob[] | string
  readonly busy?: Probe | string
  readonly tasks?: readonly BackgroundTask[] | string
  readonly agents: readonly AgentLike[] | string
  readonly wake?: WakeLike | null | string
}

/** A task's status that is over: no blocker. */
const TASK_DONE = /^(completed|complete|done|failed|killed|stopped|cancelled|canceled)$/i

/** The Stop hook's `background_tasks`, each with a non-empty id; undefined when the value isn't of that shape. */
export function stopTasks(value: unknown): BackgroundTask[] | undefined {
  if (!Array.isArray(value)) return undefined
  const tasks: BackgroundTask[] = []
  for (const task of value) {
    if (!isRecord(task) || typeof task.id !== 'string' || task.id === '') return undefined
    tasks.push({
      id: task.id,
      ...(typeof task.type === 'string' ? { type: task.type } : {}),
      ...(typeof task.status === 'string' ? { status: task.status } : {}),
      ...(typeof task.description === 'string' ? { description: task.description } : {}),
    })
  }
  return tasks
}

/** The Stop hook's `session_crons` as CronJobs (its `schedule` as `cron`); undefined when the value isn't of that shape. */
export function stopCrons(value: unknown): CronJob[] | undefined {
  if (!Array.isArray(value)) return undefined
  const jobs: CronJob[] = []
  for (const job of value) {
    if (!isRecord(job) || typeof job.id !== 'string' || job.id === '') return undefined
    jobs.push({
      id: job.id,
      ...(typeof job.schedule === 'string' ? { cron: job.schedule } : {}),
      ...(typeof job.prompt === 'string' ? { prompt: job.prompt } : {}),
      ...(typeof job.recurring === 'boolean' ? { recurring: job.recurring } : {}),
      ...(typeof job.durable === 'boolean' ? { durable: job.durable } : {}),
    })
  }
  return jobs
}

/**
 * What stands in an exit's way: a session cron, a background job under the session (`shell`), a
 * subagent, a pending wake-up, or something that couldn't be read (`unknown`). `monitor` is kept for a
 * caller that can tell a Monitor's job from a Bash one: the probe can't (both are a shell under the
 * session), so from the probe a Monitor's job is a `shell`.
 */
export type ExitBlockerKind = 'cron' | 'shell' | 'monitor' | 'subagent' | 'wake' | 'unknown'

/** One blocker: its kind, its id when it has one (a cron's, a process's, an agent's), what it is, and how to stop it. */
export type ExitBlocker = { readonly kind: ExitBlockerKind; readonly id?: string; readonly what: string; readonly howToStop: string }

/** The process classes whose top-most process under the session is a background job: a shell, a build, a heavy-slot run. */
type JobClass = 'shell' | 'build' | 'heavy-slot'

/** What each job class is, as a blocker names it. */
const JOB_WHAT: Readonly<Record<JobClass, (p: ProcessEntry) => string>> = {
  shell: p => `the shell ${p.name} ${p.pid} runs under this session (a background job of the Bash, PowerShell or Monitor tool, or a tool call still finishing)`,
  build: p => `${p.name} ${p.pid} under this session is a build, test or lint`,
  'heavy-slot': p => `a heavy-slot job (${p.name} ${p.pid}) runs under this session`,
}

/**
 * How to clear a shell under the session: stop the job, or, when no background job was started, wait: a tool call
 * still finishing reads the same (self-check's check at a resume runs one for a few seconds).
 */
const SHELL_WAY = "stop it with TaskStop (the task id its Bash, PowerShell or Monitor call gave), or let it finish; if you started no background job, it is a tool call still finishing (self-check's check at a resume runs one): call again in a moment"

/** A process's job class, or undefined when its class is none of them. */
const jobClass = (p: ProcessEntry): JobClass | undefined => (p.cls === 'shell' || p.cls === 'build' || p.cls === 'heavy-slot' ? p.cls : undefined)

/** How an unreadable input is resolved: by reading it again, or by the person. */
const UNREADABLE = "call again in a moment; if it still can't be read, tell the person, who can act by hand"

/** An id as a blocker shows it: plain, or quoted when it holds anything but letters, digits, `-` and `_`. */
const idText = (id: string): string => (/^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : quoted(id))

/**
 * The top-most background jobs under this session: each process under it of a job class (S6's shell
 * and build, and a heavy-slot run) with no such process above it under the session, so a shell and
 * the build it runs are one job. A git, dev server or browser under the session alone is no job here
 * (Claude Code runs git of its own; an MCP server may be a browser): the safe point holds on those. The
 * PowerShell tool's parser at rest (null in `parsers`, toolParsers) is no job either.
 */
function busyJobs(probe: Probe, parsers: ReadonlyMap<number, string | null>): ProcessEntry[] {
  const under = descendants(probe)
  const table = byPid(probe)
  const pids = new Set(under.map(p => p.pid))
  const isJob = (p: ProcessEntry): boolean => jobClass(p) !== undefined && parsers.get(p.pid) !== null
  return under.filter(p => {
    if (!isJob(p)) return false
    let up = parentOf(table, p)
    for (let i = 0; i < 32 && up !== undefined && pids.has(up.pid); i += 1) {
      if (isJob(up)) return false
      up = parentOf(table, up)
    }
    return true
  })
}

/**
 * Everything that stands in an exit's way, each with how to stop it; empty only when every input
 * given could be read and none holds anything. An input that couldn't be read is a blocker of kind
 * `unknown` ("can't tell: ..."), never none. Pure: a function of what was read.
 */
export function exitBlockers(input: ExitInputs): ExitBlocker[] {
  const found: ExitBlocker[] = []
  const unknown = (what: string): void => {
    found.push({ kind: 'unknown', what: `can't tell ${what}`, howToStop: UNREADABLE })
  }
  if (typeof input.crons === 'string') unknown(`whether a session cron is set (${oneLine(input.crons, 300)})`)
  else {
    for (const job of input.crons) {
      const id = idText(job.id)
      const when = oneLine(job.humanSchedule ?? job.cron ?? 'its schedule', 80)
      const words = job.prompt === undefined ? '' : `: ${quoted(oneLine(job.prompt, 80))}`
      // A durable cron is named apart: it doesn't end with the session, so it would go on after the exit.
      const what = job.durable === true ? `durable cron ${id} (${when}${words}) is set, and survives the exit` : `cron ${id} (${when}${words}) is set to wake this session`
      found.push({ kind: 'cron', id: job.id, what, howToStop: `delete it with CronDelete (id ${id})` })
    }
  }
  if (input.busy !== undefined) {
    if (typeof input.busy === 'string') unknown(`what runs under this session: the machine probe failed (${oneLine(input.busy, 300)})`)
    else if (sessionProcess(input.busy, byPid(input.busy)) === undefined) unknown("what runs under this session: its own claude.exe wasn't found above the probe")
    else {
      const parsers = toolParsers(input.busy)
      for (const p of busyJobs(input.busy, parsers)) {
        // A shell shaped like the PowerShell tool's parser that still counts says what it likely is, and how to end it.
        const parser = parsers.get(p.pid)
        found.push({
          kind: 'shell',
          id: String(p.pid),
          what: typeof parser === 'string' ? parserLikely(p, parser) : JOB_WHAT[jobClass(p) ?? 'shell'](p),
          howToStop:
            typeof parser === 'string'
              ? parserWay(p)
              : (jobClass(p) ?? 'shell') === 'shell'
                ? SHELL_WAY
                : 'stop it with TaskStop (the task id its Bash, PowerShell or Monitor call gave), or let it finish',
        })
      }
    }
  }
  if (typeof input.tasks === 'string') unknown(`what background tasks are in flight (${oneLine(input.tasks, 300)})`)
  else if (input.tasks !== undefined) {
    for (const task of input.tasks) {
      if (task.status !== undefined && TASK_DONE.test(task.status)) continue
      const type = (task.type ?? 'shell').toLowerCase()
      // A subagent's task is the agents' list's to say; any other type is a job the exit would end.
      if (type === 'subagent') continue
      const id = idText(task.id)
      const described = oneLine(task.description ?? '', 80)
      const what = described === '' ? '' : ` (${quoted(described)})`
      found.push({
        kind: type === 'monitor' ? 'monitor' : 'shell',
        id: task.id,
        what: type === 'monitor' ? `a Monitor task ${id}${what} is running` : `a background ${oneLine(type, 40)} task ${id}${what} is running`,
        howToStop: `stop task ${id} with TaskStop, or let it finish`,
      })
    }
  }
  if (typeof input.agents === 'string') unknown(`whether a subagent is still running: the session's subagents can't be read (${oneLine(input.agents, 300)})`)
  else {
    for (const agent of input.agents) {
      if (!isBusyAgent(agent.status)) continue
      const name = agentName(agent)
      const id = typeof agent.id === 'string' && agent.id !== '' ? agent.id : undefined
      const stop = `stop it with TaskStop${id === undefined ? '' : ` (${idText(id)})`}`
      found.push({
        kind: 'subagent',
        ...(id === undefined ? {} : { id }),
        what: agent.status === 'running' ? `a subagent is still running (${name})` : `a subagent hasn't ended (${name}; ${oneLine(agent.status, 40)})`,
        // One at its task reports on its own; an idle teammate, or a status this code doesn't know, may
        // never: it still holds, and says how to clear it.
        howToStop: AGENT_AT_WORK.includes(agent.status) ? `wait for it to report, or ${stop}` : `${stop}, or exit by hand`,
      })
    }
  }
  if (typeof input.wake === 'string') unknown(`whether a wake-up is pending (${oneLine(input.wake, 300)})`)
  else if (input.wake !== undefined && input.wake !== null) {
    const said = [
      ...(input.wake.note === undefined ? [] : [quoted(oneLine(input.wake.note, 80))]),
      ...(input.wake.due === undefined || !Number.isFinite(input.wake.due) ? [] : [`due ${new Date(input.wake.due).toISOString().slice(0, 16).replace('T', ' ')} UTC`]),
    ]
    found.push({ kind: 'wake', what: `a wake-up is pending${said.length === 0 ? '' : ` (${said.join(', ')})`}`, howToStop: "cancel it with cancel_wake: it doesn't outlive this process" })
  }
  return found
}

/** The blockers as one line of a refusal: each what it is and how to stop it, `; ` between. */
export const blockersText = (blockers: readonly ExitBlocker[]): string => blockers.map(b => `${b.what}: ${b.howToStop}`).join('; ')

/** How long the pre-check's reads of the engine may each take: CronList's permission, its call, the agents. */
export const EXIT_READ_MS = 5000

/** How long the probe may take. */
export const PROBE_MS = 60_000

/** What an error says, as one line. */
const errorLine = (err: unknown): string => {
  const text = oneLine(err instanceof Error ? err.message : String(err), 300)
  return text === '' ? 'no reason given' : text
}

/**
 * `work`, or `undefined` once `ms` have passed on the engine's clock first. A timer, never a sleep, so
 * the wait isn't the calling hook's own time; `work` goes on, its late answer dropped.
 */
export async function within<T>($: EngineInterface, ms: number, work: Promise<T>): Promise<{ readonly value: T } | undefined> {
  let timer: Timer | undefined
  const late = new Promise<undefined>(resolve => {
    timer = $.clock.after(ms, () => resolve(undefined))
  })
  const answered = work.then(value => ({ value }))
  // A rejection after the wait has ended is no one's to see.
  answered.catch(() => undefined)
  try {
    return await Promise.race([answered, late])
  } finally {
    timer?.cancel()
  }
}

/** CronList's `jobs`, each with a non-empty id; undefined when the answer isn't of that shape. */
export function cronJobs(result: unknown): CronJob[] | undefined {
  if (!isRecord(result) || !Array.isArray(result.jobs)) return undefined
  const jobs: CronJob[] = []
  for (const job of result.jobs) {
    if (!isRecord(job) || typeof job.id !== 'string' || job.id === '') return undefined
    jobs.push({
      id: job.id,
      ...(typeof job.humanSchedule === 'string' ? { humanSchedule: job.humanSchedule } : {}),
      ...(typeof job.cron === 'string' ? { cron: job.cron } : {}),
      ...(typeof job.prompt === 'string' ? { prompt: job.prompt } : {}),
      ...(typeof job.recurring === 'boolean' ? { recurring: job.recurring } : {}),
      ...(typeof job.durable === 'boolean' ? { durable: job.durable } : {}),
    })
  }
  return jobs
}

/**
 * The session's crons, by the built-in CronList tool: first its permission verdict (`$.tool.check`,
 * which opens no dialog), then, only when that is `allow`, the call (`$.tool.call`), each within
 * EXIT_READ_MS. A string says why they couldn't be read: a verdict other than allow (the call would
 * ask, or is refused), a refusal, an error, no answer in time, or an answer of another shape.
 * The two shapes differ: `$.tool.check` takes the arguments under `input`, `$.tool.call` takes them
 * at the top level (CronList has none). A call with `input:` is an error result (`isError`), which
 * reads as unknown. Live (SS2): CronList answers `{ result: { jobs }, text }` mid-turn and at idle
 * from a timer, in about 20 ms, with no transcript row; it lists ScheduleWakeup and /loop jobs too.
 */
export async function readCrons($: EngineInterface, ms = EXIT_READ_MS): Promise<readonly CronJob[] | string> {
  const seconds = `${ms / 1000} s`
  try {
    const verdict = await within($, ms, $.tool.check({ tool: 'CronList', input: {} }))
    if (verdict === undefined) return `CronList's permission wasn't answered within ${seconds}`
    const { decision, reason } = verdict.value
    if (decision !== 'allow') return `CronList would ${decision === 'ask' ? 'ask for permission' : 'be refused'} here${typeof reason === 'string' && reason.trim() !== '' ? `: ${oneLine(reason, 200)}` : ''}`
    const ran = await within($, ms, $.tool.call({ tool: 'CronList' }))
    if (ran === undefined) return `CronList didn't answer within ${seconds}`
    const run = ran.value as { readonly deny?: string; readonly isError?: boolean; readonly result?: unknown; readonly text?: string }
    if (typeof run.deny === 'string') return `CronList was refused: ${oneLine(run.deny, 200)}`
    if (run.isError === true) return `CronList failed: ${oneLine(String(run.text ?? 'no reason given'), 200)}`
    return cronJobs(run.result) ?? "CronList answered in a shape this plugin doesn't know"
  } catch (err) {
    return `CronList didn't run: ${errorLine(err)}`
  }
}

/** The session's agents, or why they can't be read (no answer within EXIT_READ_MS among them). */
export async function readAgents($: EngineInterface, ms = EXIT_READ_MS): Promise<readonly AgentLike[] | string> {
  try {
    const listed = await within($, ms, $.agent.list())
    return listed === undefined ? `the list wasn't answered within ${ms / 1000} s` : listed.value
  } catch (err) {
    return errorLine(err)
  }
}

/**
 * The probe of this session's process tree alone (its id, no config folder, no claim), run as every
 * script is: Windows PowerShell by its known path, the script on standard input (powershellCall).
 * A string says why it failed.
 */
export async function runProbe($: EngineInterface, target: { readonly powershell: string; readonly id: string }): Promise<Probe | string> {
  try {
    const call = powershellCall(target.powershell, probeScript({ ids: [target.id], configDirs: [] }))
    const run = await $.process.run(call.argv, { stdin: call.stdin, timeoutMs: PROBE_MS })
    if (run.exitCode !== 0) {
      const err = plainOutput(run.stderr)
      return `it exited ${run.exitCode}${err === '' ? '' : `: ${err}`}`
    }
    const probe = parseProbe(run.stdout)
    return 'error' in probe ? probe.error : probe
  } catch (err) {
    return `it didn't run: ${errorLine(err)}`
  }
}

/**
 * What the exit pre-check reads, all at once: the crons, the agents, and the probe when `probe` says
 * where it runs from (a string there: why it can't run, which is passed on as the probe's failure;
 * absent: no probe, off Windows), and the wake-up of the conversation `more.wake` names.
 */
export async function readExit(
  $: EngineInterface,
  probe?: { readonly powershell: string; readonly id: string } | string,
  more: { readonly wake?: { readonly state: string; readonly id: string } } = {},
): Promise<ExitInputs> {
  const [crons, agents, busy, wake] = await Promise.all([
    readCrons($),
    readAgents($),
    probe === undefined || typeof probe === 'string' ? Promise.resolve(probe) : runProbe($, probe),
    more.wake === undefined ? Promise.resolve(undefined) : readWake($, more.wake.state, more.wake.id).then(exitWake),
  ])
  return { crons, agents, ...(busy === undefined ? {} : { busy }), ...(wake === undefined ? {} : { wake }) }
}

/** S10w's read as exitBlockers takes it: a pending wake-up by when it is due, null for none, why when unknown, which holds as pending does. */
export const exitWake = (read: WakeRead): WakeLike | null | string => (read.wake === 'pending' ? { due: read.due } : read.wake === 'none' ? null : read.why)

// ---------------------------------------------------------------------------------------------
// The files the coordinator reads: the pending marker, and the last self-check.

/** A pending marker older than this is ignored: the exit or restart it stood for didn't run, or ran without saying so. */
export const PENDING_MS = 15 * 60 * 1000

/** A pending marker whose `at` is further ahead of the reader's clock than this is bad: no marker holds forever. */
export const PENDING_AHEAD_MS = 60 * 1000

/** What a pending marker stands for. */
export type PendingKind = 'exit' | 'restart'

/**
 * The pending marker for conversation `id`: `<state>\pending\<id>.json`. Undefined for an id that
 * isn't a session id, so nothing else (`..\x`) is ever joined into a path.
 */
export const pendingPath = (state: string, id: string): string | undefined => idPathOrNone(state, 'pending', id)

/** The marker while an exit or restart is queued or armed: `{ v: 1, kind, at }`, `at` in milliseconds since the epoch. */
export const pendingMarker = (kind: PendingKind, at: number): string => JSON.stringify({ v: 1, kind, at })

/** The marker once the exit or restart ran or was cancelled. */
export const PENDING_DONE = JSON.stringify({ v: 1, done: true })

/**
 * A pending marker as the coordinator reads it: `pending` (an exit or restart is queued or armed,
 * and the marker is at most 15 minutes old: hold deliveries), `done` (it ran or was cancelled),
 * `stale` (older than 15 minutes), or `bad` (another shape, or an `at` more than a minute ahead of
 * `now`, which would otherwise hold deliveries for as long as it stays ahead). Only `pending` holds
 * anything.
 */
export function readPending(text: string, now: number): 'pending' | 'done' | 'stale' | 'bad' {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return 'bad'
  }
  if (!isRecord(raw) || raw.v !== 1) return 'bad'
  if (raw.done === true) return 'done'
  if (raw.kind !== 'exit' && raw.kind !== 'restart') return 'bad'
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at) || raw.at > now + PENDING_AHEAD_MS) return 'bad'
  return now - raw.at > PENDING_MS ? 'stale' : 'pending'
}

/**
 * Writes this conversation's pending marker: `kind` while an exit or restart is queued or armed,
 * null once it ran or was cancelled. Nothing is written where %LOCALAPPDATA% isn't a plain folder
 * (off Windows) or the session's id isn't a session id. Never throws: the marker is the
 * coordinator's hint, ignored after 15 minutes. Returns why a write failed, if one did.
 */
export async function markPending($: EngineInterface, kind: PendingKind | null): Promise<string | undefined> {
  try {
    const local = await $.env.get('LOCALAPPDATA')
    if (!isSafeFolder(local)) return undefined
    const path = pendingPath(stateFolder(local), await $.session.id())
    if (path === undefined) return undefined
    await $.fs.write(path, kind === null ? PENDING_DONE : pendingMarker(kind, await $.clock.now()))
    return undefined
  } catch (err) {
    return errorLine(err)
  }
}

/** The most tool names a self-check record carries. */
export const SELFCHECK_MAX = 8

/** A tool name a self-check record carries: Bash, PowerShell, or an MCP server by its tool-name spelling. */
export const SELFCHECK_NAME = /^(?:Bash|PowerShell|mcp:[A-Za-z0-9_-]{1,64})$/

/** The last self-check of conversation `id`: `<state>\selfcheck\<id>.json`. Undefined for an id that isn't a session id. */
export const selfcheckPath = (state: string, id: string): string | undefined => idPathOrNone(state, 'selfcheck', id)

/** A self-check record: `{ v: 1, at, failed }`, the failed tools by name only, at most SELFCHECK_MAX. */
export const selfcheckRecord = (at: number, failed: readonly string[]): string =>
  JSON.stringify({ v: 1, at, failed: failed.filter(name => SELFCHECK_NAME.test(name)).slice(0, SELFCHECK_MAX) })

/** A self-check record as the coordinator reads it: when, and the failed tools' names; undefined for another shape. */
export function readSelfcheck(text: string): { readonly at: number; readonly failed: readonly string[] } | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!isRecord(raw) || raw.v !== 1 || typeof raw.at !== 'number' || !Number.isFinite(raw.at) || !Array.isArray(raw.failed)) return undefined
  if (raw.failed.length > SELFCHECK_MAX || !raw.failed.every(name => typeof name === 'string' && SELFCHECK_NAME.test(name))) return undefined
  return { at: raw.at, failed: raw.failed as string[] }
}

// ---------------------------------------------------------------------------------------------
// The left record (\u00a73.4): a conversation this process left cleanly.
//
// `%LOCALAPPDATA%\claude-self-tools\left\<W>.json`:
// `{ v: 1, id, how, pid, created, at, transcript: { dir, project, size, mtime }, by, go?, mac }`, every
// value but `v` a string. `mac` is HMAC-SHA256, under left.key (32 random bytes, created once with
// CreateNew, read only inside the fixed scripts and never printed), over Get-LeftText's lines. The MAC
// binds the fields and stops stray or torn writes; it is no defence against the same OS user, who
// could as well run `claude --resume` (T20, D54). Written by leftScript, read by the probe (`left`),
// judged by liveness (`left: true`), and checked again at the last look (leftRecheck).

/** The left record script's answer: `left <id>`. A refusal is `refused <code> <why>`. */
export const LEFT_WRITTEN = /^left ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*$/m

/** What a left record is written for. */
export type LeftInput = {
  readonly stateDir: string
  /** The conversation this process left. */
  readonly id: string
  /** In place (a /resume or /clear: the arriving side writes it, LEFT_SETTLE_MS after the SessionStart), or exit (right before /exit). */
  readonly how: 'in-place' | 'exit'
  /** Where its transcript is found: 1 to 8 config folders. */
  readonly configDirs: readonly string[]
  /** Who writes it: the coordinator or self-switch. Never self-restart, which resumes its own conversation. */
  readonly by: 'coordinator' | 'self-switch'
  /** The coordinator's go it is written for. */
  readonly go?: string
  /** The leaving claude.exe, when the caller read it from a probe: it must be the one this script runs under. */
  readonly process?: ProcessRef
}

/**
 * The script that writes a left record for conversation `id`, left by the claude.exe this script runs
 * under: it finds that claude.exe (the nearest above, then the top of its run); stats the one
 * transcript of `id` in `configDirs` (none, or more than one, refuses); creates left.key with CreateNew
 * when it isn't there (32 bytes from RandomNumberGenerator; never replaced); and writes the record,
 * its MAC under the key, whole: a temporary file, then a move or a replace. Answers `left <id>`, or
 * `refused <code> <why>`. Throws on any input that isn't what it must be.
 */
export function leftScript(input: LeftInput): string {
  const state = checkFolder('the state folder', input.stateDir)
  const id = checkId(input.id)
  if (input.how !== 'in-place' && input.how !== 'exit') throw new Error(`not how a conversation is left: ${JSON.stringify(input.how)}`)
  if (input.by !== 'coordinator' && input.by !== 'self-switch') throw new Error('a left record is written by the coordinator or self-switch only: self-restart resumes its own conversation')
  if (input.configDirs.length < 1 || input.configDirs.length > 8) throw new Error('a left record reads 1 to 8 config folders')
  const configDirs = input.configDirs.map(dir => checkFolder('a config folder', dir))
  if (input.go !== undefined && !GO_ID.test(input.go)) throw new Error(`not a go's id: ${JSON.stringify(input.go)}`)
  const named = input.process
  if (named !== undefined && (!isPid(named.pid) || !isTicks(named.created))) throw new Error('the leaving process is not a pid and a time as a string')
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    `$id = '${id}'`,
    `$how = '${input.how}'`,
    `$by = '${input.by}'`,
    `$go = '${input.go ?? ''}'`,
    `$configDirs = @(${configDirs.map(literal).join(', ')})`,
    `$leftPath = ${literal(leftPath(state, id))}`,
    `$leftKeyPath = ${literal(leftKeyPath(state))}`,
    ...LEFT_FIELDS,
    ...GET_LEFT_FIELDS,
    '$table = @{}',
    'foreach ($p in (Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate)) { $table[[int]$p.ProcessId] = $p }',
    ...GET_PARENT,
    ...GET_CREATED,
    ...FIND_SESSION,
    "if ($null -eq $session) { 'refused session no claude.exe above this script'; exit 0 }",
    ...(named === undefined
      ? []
      : [
          `if ([long]$session.ProcessId -ne ${named.pid} -or [math]::Abs([long](Get-Created $session) - [long]'${named.created}') -gt ${PROC_START_TOLERANCE}) { 'refused process the process named is not the Claude Code this script runs under'; exit 0 }`,
        ]),
    // One writer at a time per conversation (the coordinator's go and this plugin both write this record): a lock
    // opened or made and held as a handle no one else may open, deleted when it closes or this process ends, as
    // lanes.json's is, from before the transcript is stat-ed to after the record is in place. So the stat, the look
    // for the same move and the write are one step, and a later writer stats the transcript after the earlier one has
    // written. A lock another holds is a sharing violation, waited for; one an OS crash left, held by no one, is
    // simply opened, and deleted when this one closes. The take-back (withdrawLeft, in self-switch) writes outside
    // it: it overwrites only an exit record of this very process, read just before, which neither writer's same-move
    // rule matches; a write that lands between its read and its overwrite is lost, which reads as no record (live for
    // 10 minutes), the safe side.
    `$leftLockPath = ${literal(idPath(state, 'leftLock', id))}`,
    '[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($leftLockPath))',
    '$leftLock = $null',
    'for ($try = 0; $try -lt 80 -and $null -eq $leftLock; $try++) {',
    '  try { $leftLock = [IO.FileStream]::new($leftLockPath, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None, 4096, [IO.FileOptions]::DeleteOnClose) }',
    `  catch { if (-not (${IS_IO} -or $_.Exception -is [UnauthorizedAccessException] -or $_.Exception.InnerException -is [UnauthorizedAccessException])) { throw }; Start-Sleep -Milliseconds 125 }`,
    '}',
    "if ($null -eq $leftLock) { 'refused lock another writer held this record for 10 seconds'; exit 0 }",
    // The transcript: exactly one, in the config folders given.
    '$found = New-Object System.Collections.ArrayList',
    'foreach ($dir in $configDirs) {',
    '  $projects = Join-Path $dir "projects"',
    '  if (-not (Test-Path -LiteralPath $projects -PathType Container)) { continue }',
    '  foreach ($d in @(Get-ChildItem -LiteralPath $projects -Directory -Force)) {',
    '    $t = Join-Path $d.FullName ($id + ".jsonl")',
    '    if (Test-Path -LiteralPath $t -PathType Leaf) { [void]$found.Add([ordered]@{ dir = $dir; project = $d.Name; item = (Get-Item -LiteralPath $t -Force) }) }',
    '  }',
    '}',
    'if ($found.Count -ne 1) { "refused transcript " + $found.Count + " transcripts of it are on this machine, not one"; exit 0 }',
    '$one = $found[0]',
    // The key: created once, never replaced. Its 32 bytes are written whole under another name (CreateNew),
    // then moved into place, which a key already there refuses: so a crash part way never leaves a torn
    // key where the records look for it. Then read.
    '[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($leftKeyPath))',
    '$keyTmp = $leftKeyPath + "." + [guid]::NewGuid().ToString("N") + ".tmp"',
    'try {',
    '  if (-not (Test-Path -LiteralPath $leftKeyPath -PathType Leaf)) {',
    '    $keyStream = [IO.File]::Open($keyTmp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)',
    '    try { $fresh = New-Object byte[] 32; $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); try { $rng.GetBytes($fresh) } finally { $rng.Dispose() }; $keyStream.Write($fresh, 0, 32); $keyStream.Flush($true) } finally { $keyStream.Dispose(); $fresh = $null }',
    '    [IO.File]::Move($keyTmp, $leftKeyPath)',
    '  }',
    `} catch { if (-not ${IS_IO}) { throw } } finally { try { if ([IO.File]::Exists($keyTmp)) { [IO.File]::Delete($keyTmp) } } catch { } }`,
    '$leftKey = $null',
    'for ($try = 0; $try -lt 3 -and $null -eq $leftKey; $try++) { if ($try -gt 0) { Start-Sleep -Milliseconds 100 }; try { $leftKey = [IO.File]::ReadAllBytes($leftKeyPath) } catch { $leftKey = $null } }',
    // A key of another length was cut short when it was made (by a version that wrote it in place): it
    // is never replaced, so it is said how to start again.
    "if ($null -eq $leftKey -or $leftKey.Length -ne 32) { $leftKey = $null; 'refused key the left key (' + $leftKeyPath + ') can not be read as 32 bytes: if it is there and not 32 bytes long, it was cut short when it was made; delete it, and the next record makes a new one (records made under it then waive nothing)'; exit 0 }",
    // The fields, each a string, as the reader checks them; then the MAC over them, and the key let go.
    '$f = [ordered]@{ id = $id; how = $how; pid = ([string][long]$session.ProcessId); created = (Get-Created $session); at = ([string][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()); dir = $one.dir; project = $one.project; size = ([string][long]$one.item.Length); mtime = ([string]([DateTimeOffset]$one.item.LastWriteTimeUtc).ToUnixTimeMilliseconds()); by = $by; go = $go }',
    '$mac = Get-LeftMac $leftKey (Get-LeftText $f)',
    '$leftKey = $null',
    '$record = [ordered]@{ v = 1; id = $f.id; how = $f.how; pid = $f.pid; created = $f.created; at = $f.at; transcript = [ordered]@{ dir = $f.dir; project = $f.project; size = $f.size; mtime = $f.mtime }; by = $f.by }',
    'if ($go -ne "") { $record["go"] = $go }',
    '$record["mac"] = $mac',
    '$final = $leftPath',
    '$text = $record | ConvertTo-Json -Compress -Depth 4',
    // The same move's record already there (the coordinator's go and this plugin each write one for an in-place go,
    // whichever gets here first): it stands, and this one counts as written. The same move: a record of its shape
    // under its MAC, by the other writer, of the same id and how, by this very process, over the same transcript size
    // and time, written within LEFT_SAME_MOVE_MS either side of this one; and when this write names a go, that go.
    // So a write without a go never replaces a record of the same move that has one, and a write with one replaces a
    // record without it. Any other record is replaced, as it always is; one that appears between the look and the
    // move (the move then fails: the file exists) is looked at again, and replaced when it isn't the same move.
    'function Test-SameLeft {',
    '  $e = $null',
    '  try { $e = Get-Content -LiteralPath $leftPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return $false }',
    '  $ef = Get-LeftFields $e',
    '  if ($null -eq $ef -or $e.mac -isnot [string]) { return $false }',
    '  if ($ef.id -cne $id -or $ef.how -cne $how -or $ef.pid -cne $f.pid -or $ef.created -cne $f.created -or $ef.size -cne $f.size -or $ef.mtime -cne $f.mtime -or $ef.by -ceq $by) { return $false }',
    '  if ($go -ne "" -and $ef.go -cne $go) { return $false }',
    '  $apart = $null',
    '  try { $apart = [math]::Abs([long]$f.at - [long]$ef.at) } catch { return $false }',
    `  if ($apart -gt ${LEFT_SAME_MOVE_MS}) { return $false }`,
    '  $sameKey = $null',
    '  try { $sameKey = [IO.File]::ReadAllBytes($leftKeyPath) } catch { return $false }',
    '  try { return ((Get-LeftMac $sameKey (Get-LeftText $ef)) -ceq $e.mac) } finally { $sameKey = $null }',
    '}',
    // Whole, by a temporary file and a move or a replace; the same move looked for at each try and again right before a
    // replace, so a record the other writer made a moment ago is never replaced unread. A move that fails (the other's
    // file appeared) is tried again, up to three times.
    '[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($final))',
    '$written = $false',
    'for ($try = 0; $try -lt 3 -and -not $written; $try++) {',
    '  if ($try -gt 0) { Start-Sleep -Milliseconds 100 }',
    '  if (Test-SameLeft) { "left " + $id; exit 0 }',
    '  $temp = $final + "." + [guid]::NewGuid().ToString() + ".tmp"',
    '  [IO.File]::WriteAllText($temp, $text)',
    '  try {',
    '    if ([IO.File]::Exists($final)) { if (Test-SameLeft) { [IO.File]::Delete($temp); "left " + $id; exit 0 }; [IO.File]::Replace($temp, $final, [NullString]::Value) } else { [IO.File]::Move($temp, $final) }',
    '    $written = $true',
    '  } catch { try { [IO.File]::Delete($temp) } catch { }; if ($try -ge 2) { throw } }',
    '}',
    'try { $leftLock.Dispose() } catch { }',
    '"left " + $id',
  ].join('\r\n')
}

// ---------------------------------------------------------------------------------------------
// self-wake's wake marker, and S10w: whether a wake-up is pending for a conversation.
//
// self-wake 0.2.0 writes `%LOCALAPPDATA%\claude-self-tools\wake\<conversation>.json` = `{ v: 1, armed,
// due?, at }` at the start of each conversation it runs in, when a wake-up is armed, when it fires, and
// when it is cancelled or replaced: `armed` true only while this process holds a timer for that
// conversation's wake-up. It overwrites the file; a plugin can't delete one.

/** The tool self-wake registers: in `$.tool.list()` when self-wake runs in this session. */
export const SELF_WAKE_TOOL = 'mcp__self-wake__wake_after'

/** The first self-wake that writes the markers S10w reads: a hold on a missing one names it. */
export const SELF_WAKE_MARKER_VERSION = '0.2.0'

/** A wake marker: whether a wake-up is armed for the conversation, when it is due, and when this was written (ms since the epoch). */
export type WakeMarker = { readonly armed: boolean; readonly due?: number; readonly at: number }

/** A wake marker's text: `{ v: 1, armed, due?, at }`; `due` only while armed. */
export const wakeMarker = (marker: WakeMarker): string =>
  JSON.stringify({ v: 1, armed: marker.armed, ...(marker.armed && marker.due !== undefined ? { due: marker.due } : {}), at: marker.at })

/** A wake marker's text, read strictly: undefined for anything not of its shape (one armed with no due among them). */
export function readWakeMarker(text: string): WakeMarker | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return undefined
  }
  if (!isRecord(raw) || raw.v !== 1 || typeof raw.armed !== 'boolean' || !isCount(raw.at)) return undefined
  for (const key of Object.keys(raw)) if (!['v', 'armed', 'due', 'at'].includes(key)) return undefined
  if (raw.armed) return isCount(raw.due) ? { armed: true, due: raw.due, at: raw.at } : undefined
  return 'due' in raw ? undefined : { armed: false, at: raw.at }
}

/**
 * The way out of an unknown S10w when self-wake is new enough already: a self-wake updated on disk but
 * not loaded yet writes no marker until /reload-plugins; one whose write failed writes it again at
 * cancel_wake.
 */
const WAKE_WAY_OUT = `if it is ${SELF_WAKE_MARKER_VERSION} or later already, run /reload-plugins (a self-wake updated but not yet loaded writes no marker), or call cancel_wake, which writes the marker again (and cancels any wake-up set)`

/** S10w's read of a conversation's wake-up: pending (and when), none (and why), or unknown (and why), which holds as pending does. */
export type WakeRead = { readonly wake: 'pending'; readonly due: number } | { readonly wake: 'none'; readonly why: string } | { readonly wake: 'unknown'; readonly why: string }

/**
 * Whether a wake-up is pending for conversation `id` (S10w, \u00a77.1): with self-wake in this session (its
 * tool in `$.tool.list()`), its marker says, armed or not; a marker that isn't there or doesn't parse,
 * or a tool list that can't be read, is unknown, and unknown holds. Without self-wake, there is nothing
 * to wait for.
 */
export async function readWake($: EngineInterface, state: string, id: string, other?: { readonly now: number }): Promise<WakeRead> {
  const path = idPathOrNone(state, 'wake', id)
  if (path === undefined) return { wake: 'unknown', why: `${JSON.stringify(id)} is not a session id` }
  let present: boolean
  try {
    present = (await $.tool.list()).some(tool => tool.name === SELF_WAKE_TOOL)
  } catch (err) {
    return { wake: 'unknown', why: `this session's tools can't be listed (${errorLine(err)})` }
  }
  if (!present) return { wake: 'none', why: 'self-wake is not in this session' }
  let text: unknown
  try {
    if (!(await $.fs.exists(path))) return { wake: 'unknown', why: `self-wake is on, but its marker for this conversation isn't there (${path}): update self-wake to ${SELF_WAKE_MARKER_VERSION} or later, which writes one; ${WAKE_WAY_OUT}` }
    text = await $.fs.read(path)
  } catch (err) {
    return { wake: 'unknown', why: `self-wake's marker for this conversation can't be read (${errorLine(err)}): self-wake ${SELF_WAKE_MARKER_VERSION} or later writes one this plugin reads; ${WAKE_WAY_OUT}` }
  }
  const marker = typeof text === 'string' ? readWakeMarker(text) : undefined
  if (marker === undefined) return { wake: 'unknown', why: `self-wake's marker for this conversation is not of its shape: update self-wake to ${SELF_WAKE_MARKER_VERSION} or later; ${WAKE_WAY_OUT}` }
  if (other !== undefined && marker.armed && marker.due !== undefined && wakeStale(marker, other.now)) {
    return { wake: 'unknown', why: `its marker says a wake-up was due at ${new Date(marker.due).toISOString().slice(0, 16).replace('T', ' ')} UTC, which has passed: the process that armed it is likely gone` }
  }
  return marker.armed && marker.due !== undefined ? { wake: 'pending', due: marker.due } : { wake: 'none', why: 'no wake-up is armed' }
}

/**
 * A wake-up should have fired this long ago before another session's read stops taking its marker's word:
 * the timer fires at `due` and rewrites the marker at once, so one still armed past this is a process
 * that exited with it armed. The session itself reads its own marker as it stands.
 */
export const WAKE_STALE_GRACE_MS = 5 * 60 * 1000

/** Whether an armed marker's wake-up is past due by more than the grace: for a reader other than the session itself (`readWake`'s `other`: the coordinator's pool). */
export const wakeStale = (marker: WakeMarker, now: number): boolean => marker.armed && marker.due !== undefined && marker.due < now - WAKE_STALE_GRACE_MS

/** The wake marker removal's answer: `removed` (no marker there now), or `kept <why>`. */
export const WAKE_REMOVED = /^(removed|kept)(?: (.{1,600}?))?\s*$/m

/**
 * Removes conversation `id`'s wake marker, so that S10w reads its wake-up as unknown, which holds: for
 * self-wake when it couldn't write the marker saying a wake-up is armed, and the marker left there says
 * none is (read as none, it would let a switch drop the wake-up). A plugin can't delete a file; this one
 * fixed script does, by the path wakePath builds. Throws on an id that isn't a session id.
 */
export function wakeRemoveScript(input: { readonly stateDir: string; readonly id: string }): string {
  const state = checkFolder('the state folder', input.stateDir)
  const path = wakePath(state, checkId(input.id))
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    `$path = ${literal(path)}`,
    '$why = "it is still there"',
    'for ($try = 0; $try -lt 3 -and [IO.File]::Exists($path); $try++) { if ($try -gt 0) { Start-Sleep -Milliseconds 200 }; try { [IO.File]::Delete($path) } catch { $why = $_.Exception.Message } }',
    'if ([IO.File]::Exists($path)) { "kept " + (("" + $why) -split "\\r?\\n")[0] } else { "removed" }',
  ].join('\r\n')
}

/** How long removing a wake marker may take. */
export const WAKE_REMOVE_MS = 15_000

/**
 * Runs wakeRemoveScript for conversation `id` under `state`, with Windows PowerShell by its known
 * path: whether no marker is there now. Never throws; anything that goes wrong is a marker kept.
 */
export async function removeWakeMarker($: EngineInterface, powershell: string, state: string, id: string): Promise<boolean> {
  try {
    const call = powershellCall(powershell, wakeRemoveScript({ stateDir: state, id }))
    const run = await $.process.run(call.argv, { stdin: call.stdin, timeoutMs: WAKE_REMOVE_MS })
    return run.exitCode === 0 && WAKE_REMOVED.exec(run.stdout)?.[1] === 'removed'
  } catch {
    return false
  }
}

/** S10w as a reason a go or a switch holds, or undefined when it doesn't. */
export function wakeHold(read: WakeRead): string | undefined {
  if (read.wake === 'pending') return `S10w: a wake-up is pending (due ${new Date(read.due).toISOString().slice(0, 16).replace('T', ' ')} UTC): cancel it with cancel_wake, or wait for it`
  if (read.wake === 'unknown') return `S10w: whether a wake-up is pending is unknown, and unknown holds: ${read.why}`
  return undefined
}

// ---------------------------------------------------------------------------------------------
// The trampoline (\u00a77.3): a final command that checks again when it is dequeued.
//
// `$.command.run` queues; a turn that enters right after the same-tick check runs first, and the command
// after it with no fresh safe point. So the plugin registers a command of its own at session.start,
// answers it with a command.run hook on that literal name (which never reads `next`, so validate lists it
// as answering its own command, not as a gate), and queues that, with a nonce, instead of the final
// command. Its handler runs when the engine dequeues it, after any racing turn: it checks again, and only
// then queues the real command, unawaited (awaiting would wait on the queue the handler itself holds);
// otherwise it withdraws what the switch or the restart placed. GO_VIA ships as 'direct': the plain
// command, as before. Flipping it is one commit, once the live checks M17a-d have passed.

/** How a final command runs. One constant: the flip to 'trampoline' is one commit, after M17a-d pass live. */
export const GO_VIA: 'trampoline' | 'direct' = 'direct'

/** One final command and what hangs on it. */
export type GoStep = {
  /** The command that ends the switch or the restart: `exit`, `resume`, `clear`. */
  readonly command: string
  readonly args?: string
  /** The conversation this step belongs to, by the event's id. */
  readonly conversation: string
  /** The conversation this process holds now. */
  readonly holds: () => Promise<string | undefined>
  /** The session's subagents, or why they can't be read. */
  readonly agents: () => Promise<readonly AgentLike[] | string>
  /** For an exit: the process tree alone, or why it can't be read. S2 to S6 hold on it. */
  readonly probe?: () => Promise<Probe | string>
  /** Right before the command, once every check has passed (self-switch's exit record). */
  readonly before?: () => Promise<void>
  /** After the command has run. */
  readonly after?: () => Promise<void>
  /** The command, or its queueing, failed. */
  readonly failed: (err: unknown) => Promise<void>
  /** It stood down: everything placed is taken back, saying why. Only ever on the trampoline. */
  readonly withdraw: (said: string) => Promise<void>
  /** What the handler answers when the command goes ahead. */
  readonly runs: string
}

/** The handler's answer when nothing is armed under that nonce: a person typed the command, or a stale queue entry. */
export const GO_NOTHING = 'Nothing to do.'

/** One plugin's trampoline: its command and its state, and the two marks of a main-loop turn. goRun and goAnswer act on it. */
export type Go = {
  /** The plugin's own command. */
  readonly name: string
  /** How this plugin's final commands run: GO_VIA, in what ships. */
  via: 'trampoline' | 'direct'
  /** How many main-loop turns have started: a turn since arming stands the step down. */
  epoch: number
  /** Whether a main-loop turn is running now. */
  running: boolean
  /** The step waiting for its command to be dequeued, under its nonce. */
  armed: { readonly nonce: string; readonly step: GoStep; readonly epoch: number } | undefined
  /** Each main-loop turn's start and end. */
  turnStarted: () => void
  turnEnded: () => void
}

/** 16 random hex digits: what the handler is told, so a person's typing or a stale entry acts on nothing. */
function goNonce(): string {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** A plugin's trampoline, for its command `name`: one per plugin. */
export function goStep(name: string): Go {
  const go: Go = {
    name,
    via: GO_VIA,
    epoch: 0,
    running: false,
    armed: undefined,
    turnStarted: () => {
      go.epoch += 1
      go.running = true
    },
    turnEnded: () => {
      go.running = false
    },
  }
  return go
}

/** Queues the step's command. */
function queueIt($: EngineInterface, step: GoStep): Promise<void> {
  return $.command.run({ command: step.command, ...(step.args === undefined ? {} : { args: step.args }) }).then(() => undefined)
}

/** Why a step stands down now, or undefined when it goes ahead: every check at dequeue. */
async function goRecheck(go: Go, at: { readonly step: GoStep; readonly epoch: number }): Promise<string | undefined> {
  const fresh = (): string | undefined => (go.epoch !== at.epoch || go.running ? 'a turn came first' : undefined)
  if (fresh() !== undefined) return fresh()
  if ((await at.step.holds()) !== at.step.conversation) return 'this session became another conversation'
  const agents = await at.step.agents()
  const busy = typeof agents === 'string' ? `its subagents can't be read (${agents})` : agents.some(a => isBusyAgent(a.status)) ? agentsHeld(agents.filter(a => isBusyAgent(a.status))) : undefined
  if (busy !== undefined) return busy
  if (at.step.probe !== undefined) {
    const safe = safePoint(await at.step.probe(), { isReadable: true, markers: [], trees: [] }, [])
    if (safe.verdict !== 'clear') return safe.reasons.join('; ')
  }
  return fresh()
}

/**
 * Runs `step`: the plain command, or through the trampoline. Never rejects: failures go to `step.failed`.
 * A plain function, as goAnswer is: the engine loads a hooks module only when `$` goes to a plain function's
 * argument, never to a method.
 */
export async function goRun($: EngineInterface, go: Go, step: GoStep): Promise<void> {
  if (go.via === 'direct') {
    try {
      await step.before?.()
      await queueIt($, step)
    } catch (err) {
      await step.failed(err)
      return
    }
    await step.after?.()
    return
  }
  const nonce = goNonce()
  go.armed = { nonce, step, epoch: go.epoch }
  try {
    await $.command.run({ command: go.name, args: nonce })
  } catch (err) {
    if (go.armed?.nonce === nonce) go.armed = undefined
    await step.failed(err)
  }
}

/** The command.run hook's answer: it never reads `next`. */
export async function goAnswer($: EngineInterface, go: Go, args: string): Promise<{ readonly text: string }> {
  const at = go.armed
  if (at === undefined || args.trim() !== at.nonce) return { text: GO_NOTHING }
  go.armed = undefined
  let said: string | undefined
  try {
    said = await goRecheck(go, at)
  } catch (err) {
    said = `the checks at dequeue failed (${errorLine(err)})`
  }
  if (said !== undefined) {
    await at.step.withdraw(said)
    return { text: `It stood down: ${oneLine(said, 300)}.` }
  }
  try {
    await at.step.before?.()
  } catch (err) {
    await at.step.failed(err)
    return { text: `It didn't run: ${errorLine(err)}.` }
  }
  // Never awaited: the command waits on the queue this handler holds. The test kit refuses even this ("called
  // from a command.run hook", a host check): if M17b shows the same live, a flip needs the design's Trampoline
  // C here, a timer that queues it, with a same-tick check first. Why GO_VIA stays 'direct' until then.
  void queueIt($, at.step)
    .then(
      () => at.step.after?.(),
      err => at.step.failed(err),
    )
    .catch(() => undefined)
  return { text: at.step.runs }
}

// ---------------------------------------------------------------------------------------------
// lanes.json (\u00a73.6, D65): each session name's current conversation, per machine.
//
// `<config folder>\lanes.json` = `{ v: 1, at, lanes: { "<name>": { session, folder, window?, tab?, ws,
// at } } }`: ids, folders, labels and a workspace id; no secret and no transcript content. A map, not
// an authority (T-L47): a launch from an entry checks the conversation as any launch does. Written one
// entry at a time by lanesUpdateScript, read by readLanes and claude-launch.ps1 -Lane.

/** A named window: letters, digits, `_` and `-`; never one WT reads as special (`0`, digits, `-1`, `new`, `last`). */
export const WINDOW_NAME = /^[A-Za-z0-9_-]{1,40}$/

/** Whether `name` is a window name WT takes as a name, never as `-w 0`, `-w -1`, `new` or `last`. */
export const isWindowName = (name: unknown): name is string => typeof name === 'string' && WINDOW_NAME.test(name) && !/^-?\d+$/.test(name) && !/^(?:new|last|_quake)$/i.test(name)

/** A tab's label. */
export const TAB_LABEL = /^[A-Za-z0-9 ._-]{1,40}$/

/** A workspace id, as the coordinator names one (lib/spaces.ts). */
export const WORKSPACE_ID = /^(?:default|w_[a-z0-9]{12})$/

/** One name's entry: its current conversation, that conversation's folder, its window and tab, the workspace, and when. */
export type LaneEntry = { readonly session: string; readonly folder: string; readonly window?: string; readonly tab?: string; readonly ws: string; readonly at: number }

/** lanes.json, read: when it was written, and its well-formed entries by name. */
export type Lanes = { readonly at: number; readonly lanes: Readonly<Record<string, LaneEntry>> }

/** lanes.json in config folder `configDir`. */
export const lanesPath = (configDir: string): string => `${configDir.replace(/\\+$/, '')}\\lanes.json`

/** An entry for `name`, checked: undefined when the name or any field isn't of its shape, or a field is unknown. */
export function laneEntry(name: unknown, value: unknown): LaneEntry | undefined {
  if (typeof name !== 'string' || !AREA_NAME.test(name) || !isRecord(value)) return undefined
  for (const key of Object.keys(value)) if (!['session', 'folder', 'window', 'tab', 'ws', 'at'].includes(key)) return undefined
  const { session, folder, window, tab, ws, at } = value
  if (typeof session !== 'string' || !SESSION_ID.test(session)) return undefined
  if (!isSafeFolder(folder) || folder.includes(';')) return undefined
  if (window !== undefined && !isWindowName(window)) return undefined
  if (tab !== undefined && (typeof tab !== 'string' || !TAB_LABEL.test(tab))) return undefined
  if (typeof ws !== 'string' || !WORKSPACE_ID.test(ws) || !isCount(at)) return undefined
  return { session, folder, ...(window === undefined ? {} : { window: window as string }), ...(tab === undefined ? {} : { tab: tab as string }), ws, at }
}

/** lanes.json's text, read: the file strict (`v` 1, `at`, `lanes`, nothing else), each entry checked, a malformed one dropped and the rest kept. */
export function readLanes(text: string): Lanes | { readonly error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { error: 'lanes.json is not JSON' }
  }
  if (!isRecord(raw) || raw.v !== 1) return { error: 'lanes.json is not version 1' }
  for (const key of Object.keys(raw)) if (!['v', 'at', 'lanes'].includes(key)) return { error: `lanes.json has an unknown field ${JSON.stringify(key)}` }
  if (!isCount(raw.at) || !isRecord(raw.lanes)) return { error: 'lanes.json has no time or no lanes' }
  const lanes: Record<string, LaneEntry> = {}
  for (const [name, value] of Object.entries(raw.lanes)) {
    const entry = laneEntry(name, value)
    if (entry !== undefined) lanes[name] = entry
  }
  return { at: raw.at, lanes }
}

/** The lanes script's answer: `lanes <name>`. A refusal is `refused <code> <why>`. */
export const LANES_WRITTEN = /^lanes ([a-z0-9][a-z0-9-]{0,39})\s*$/m

/**
 * The script that writes one name's entry into lanes.json, keeping every other entry as it is. A lock
 * (lanes.json.lock) held as a handle no one else may open, with DeleteOnClose, from before the read to
 * after the write: a second writer waits for it (40 tries, 250 ms apart), and a writer that dies lets
 * it go with its process, so no lock is ever stale; a lock file another left behind is simply opened.
 * Read, merge this entry (names compared exactly; one that isn't a session's name dropped), write a
 * temporary file, [IO.File]::Replace over the old one: a reader never sees half a file. A lanes.json
 * not of its shape is left as it is (refused, saying how to start again). Throws on a name, id, folder,
 * window, tab or workspace that isn't of its shape. The coordinator writes through this script too:
 * another lock of its own would not keep out this one's writers.
 */
export function lanesUpdateScript(input: { readonly configDir: string; readonly name: string; readonly entry: LaneEntry }): string {
  const configDir = checkFolder('the config folder', input.configDir)
  if (!AREA_NAME.test(input.name)) throw new Error(`not a session's name: ${JSON.stringify(input.name)}`)
  const entry = laneEntry(input.name, input.entry)
  if (entry === undefined) throw new Error(`not a lanes.json entry: ${JSON.stringify(input.entry)}`)
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    PSMODULEPATH_RESET,
    `$path = ${literal(lanesPath(configDir))}`,
    '$lockPath = $path + ".lock"',
    `$name = '${input.name}'`,
    `$entryText = ${literal(JSON.stringify(entry))}`,
    '[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))',
    '$lock = $null',
    'for ($try = 0; $try -lt 40 -and $null -eq $lock; $try++) {',
    '  try { $lock = [IO.FileStream]::new($lockPath, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None, 4096, [IO.FileOptions]::DeleteOnClose) }',
    // A lock file being deleted (another writer's, closed while a scanner still has it open) refuses
    // access rather than sharing: waited for, as a held one is.
    `  catch { if (-not (${IS_IO} -or $_.Exception -is [UnauthorizedAccessException] -or $_.Exception.InnerException -is [UnauthorizedAccessException])) { throw }; Start-Sleep -Milliseconds 250 }`,
    '}',
    "if ($null -eq $lock) { 'refused lock another writer held lanes.json for 10 seconds'; exit 0 }",
    'try {',
    // Names compared exactly, as readLanes does: a hashtable would fold a hand-written `Foo` and this
    // `foo` into one entry under the first spelling, which readLanes then drops.
    '  $lanes = [Collections.Specialized.OrderedDictionary]::new([StringComparer]::Ordinal)',
    '  if (Test-Path -LiteralPath $path -PathType Leaf) {',
    '    $doc = $null',
    '    try { $doc = [IO.File]::ReadAllText($path, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { $doc = $null }',
    "    if ($doc -isnot [Management.Automation.PSCustomObject] -or $doc.v -isnot [ValueType] -or $doc.v -ne 1 -or $doc.lanes -isnot [Management.Automation.PSCustomObject]) { 'refused file lanes.json is not of its shape, so it is left as it is: not JSON, not version 1, no lanes object, or two names in it that differ only in case. Fix it by hand, or move it aside (rename it lanes.json.bad), and the next write starts a new one'; exit 0 }",
    // Every other entry kept as it is, but one whose name isn't a session's name: readLanes drops it anyway.
    String.raw`    foreach ($p in $doc.lanes.PSObject.Properties) { if ($p.Name -cne $name -and $p.Name -cmatch '^[a-z0-9][a-z0-9-]{0,39}\z') { $lanes[$p.Name] = $p.Value } }`,
    '  }',
    '  $lanes[$name] = $entryText | ConvertFrom-Json',
    '  $final = $path',
    '  $text = [ordered]@{ v = 1; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); lanes = $lanes } | ConvertTo-Json -Compress -Depth 6',
    ...WRITE_WHOLE.map(line => `  ${line}`),
    '} finally { $lock.Dispose() }',
    '"lanes " + $name',
  ].join('\r\n')
}
