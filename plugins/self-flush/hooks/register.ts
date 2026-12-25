// Windows keeps the files it has read in a system cache that can hold most of the memory; emptying it needs administrator
// rights. The person sets that up once (/FlushFileCacheSetup: Windows asks for permission, and they press Yes); after that,
// a scheduled task that runs as SYSTEM empties the cache when started, with no prompt and no elevation, from
// /FlushFileCache (the person's own) or the flush_file_cache tool (a session's, that skips it while memory is plentiful).
//
// Windows only: at session start the plugin asks where the session runs, and registers its two commands and its tool only
// on Windows. Elsewhere it says one line once per machine, and nothing else. Each hook that would start a process asks
// again, and refuses with the same words.
//
// The elevated side runs fixed text, shipped with the plugin (flush.ts, flush-text.ts): see the README.
import type { EngineInterface, Register } from 'claude-code'
import {
  ASK_OPTIONS,
  ASK_QUESTION,
  BY_HAND_WORDS,
  CHECK_SCRIPT,
  COMMAND_LEGS,
  CUT_OFF_WORDS,
  finishedWords,
  LEG_POLLS,
  LEG_SECONDS,
  LEG_TIMEOUT_MS,
  LAUNCH_TIMEOUT_MS,
  NO_NEW_FLUSH_WORDS,
  NO_SETUP_ANSWER_WORDS,
  REDO_WORDS,
  TOOL_SECONDS,
  parseRunning,
  PENDING_MS,
  POLLS,
  REFUSALS,
  stillRunningWords,
  waitScript,
  type Running,
  differences,
  elevatedArguments,
  freeLine,
  type Check,
  type Flushed,
  gb,
  isPlenty,
  kindOf,
  launchScript,
  launchWords,
  LOG_PATH,
  lateWords,
  linesOf,
  quietWords,
  MEMORY_SCRIPT,
  type Memory,
  NOT_SET_UP,
  parseCheck,
  parseLine,
  parseMemory,
  pasteLine,
  NOT_STARTED,
  powershellCall,
  REPEAT_MS,
  SCHTASKS,
  setupPathIn,
  SID,
  SID_SCRIPT,
  TASK,
  UNDO,
  UNDO_NOTE,
  WAIT_TIMEOUT_MS,
  WINDOWS_ONLY,
} from './flush'
import { FLUSH_SCRIPT_SHA256, SETUP_SCRIPT_SHA256, SETUP_SCRIPT_TEXT } from './flush-text'
import { configureUpdateCheck, loadUpdateCheck, withUpdateNotice } from './update-check'

const TOOL = 'mcp__self-flush__flush_file_cache'
/** The $.store key of the line a machine that isn't Windows is told. */
const SAID_KEY = 'windowsOnlySaid'

const DESCRIPTION = [
  'Empties the Windows file cache, which can hold most of the memory, and answers the free memory before and after.',
  'It needs no input but `force`. With plenty of memory free (at least 8 GB and a quarter of all) it does nothing and says so, unless `force` is true.',
  'It waits about a minute. A flush still running then is said to be, with its start time: call again later, which starts nothing and reports that run.',
  'A second call within a minute of a finished run answers with that run.',
  'It works only after the person has typed /FlushFileCacheSetup once; it never sets anything up itself.',
  'A subagent cannot call it: it asks its session to.',
].join(' ')

/** What a subagent's call is refused with: the self tools are the session's own. */
const SUBAGENT = 'flush_file_cache is for the session: a subagent asks its session to call it.'

const why = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/**
 * A variable of this process's environment, or undefined when unset or unreadable. `read` is the engine's read with the
 * variable's name written out: the engine lists the variables a module reads by the literal names at its call sites.
 */
async function env(read: () => Promise<string | undefined>): Promise<string | undefined> {
  try {
    return await read()
  } catch {
    return undefined
  }
}

/** Whether the session runs on Windows itself: not hosted, not WSL, not a platform Claude Code does not name. */
async function isWindows($: EngineInterface): Promise<boolean> {
  let platform: string | undefined
  let isHosted = false
  try {
    const info = await $.session.info()
    platform = info.platform
    isHosted = info.isHosted === true
  } catch {
    // Read from the environment below.
  }
  if (isHosted) return false
  if (platform === 'windows') return true
  return (platform === undefined || platform === 'unknown') && (await env(() => $.env.get('OS'))) === 'Windows_NT'
}

type Ran = { readonly ok: true; readonly out: string } | { readonly ok: false; readonly why: string }

/** An unelevated PowerShell script, run as the person; its output, or why it didn't answer. */
async function powershell($: EngineInterface, script: string, timeoutMs = 60_000): Promise<Ran> {
  try {
    const call = powershellCall(script)
    const ran = await $.process.run(call.argv, { stdin: call.stdin, timeoutMs })
    return ran.exitCode === 0 ? { ok: true, out: ran.stdout } : { ok: false, why: `its script ended with exit code ${ran.exitCode}${ran.stderr.trim() === '' ? '' : `: ${ran.stderr.trim().slice(0, 300)}`}` }
  } catch (err) {
    return { ok: false, why: why(err) }
  }
}

async function readMemory($: EngineInterface): Promise<Memory | undefined> {
  const ran = await powershell($, MEMORY_SCRIPT)
  return ran.ok ? parseMemory(ran.out) : undefined
}

async function readCheck($: EngineInterface): Promise<Check | undefined> {
  const ran = await powershell($, CHECK_SCRIPT)
  return ran.ok ? parseCheck(ran.out) : undefined
}

async function readSid($: EngineInterface): Promise<string | undefined> {
  const ran = await powershell($, SID_SCRIPT)
  const sid = ran.ok ? ran.out.trim() : ''
  return SID.test(sid) ? sid : undefined
}

async function readLog($: EngineInterface): Promise<string[]> {
  try {
    return linesOf(await $.fs.read(LOG_PATH))
  } catch {
    return []
  }
}

/**
 * What a start came to: `missing` (no task); `refused` (the task was never started: the query was refused, or the wait's script
 * exit 2, Windows wouldn't start it: the only answers that say the task didn't run); `quiet` (the wait ended with no new line:
 * its exit 3); `running` (it still runs: exit 5); `cut` (Windows ended the run: exit 6); `late` (any other answer, a rejected
 * wait or another code: the task may have run, so its log says); or `done`.
 */
type Outcome =
  | { readonly kind: 'missing' }
  | { readonly kind: 'refused'; readonly why: string }
  | { readonly kind: 'quiet' }
  | { readonly kind: 'late' }
  | { readonly kind: 'cut' }
  | { readonly kind: 'running'; readonly run: Running }
  | { readonly kind: 'done'; readonly result: Flushed }

/**
 * Starts the task, or joins the run there is (`since`: that run, and start nothing), and waits for the log's new line. Each
 * wait is one unelevated PowerShell (waitScript): a `$.clock` wait would count against the hook's own budget, and this does
 * not. The tool waits a minute (`isLong` false); the command waits while the task runs, in COMMAND_LEGS processes at most.
 */
async function flushNow($: EngineInterface, isLong: boolean, since?: string): Promise<Outcome> {
  // The query on its own: refused, the task was never started, and that is what "didn't run" says.
  const query = await $.process.run([SCHTASKS, '/query', '/tn', TASK], { timeoutMs: 30_000 }).then(
    answer => ({ exitCode: answer.exitCode, refused: undefined as string | undefined }),
    err => ({ exitCode: 1, refused: `Windows couldn't be asked about the task (${why(err)})` }),
  )
  if (query.refused !== undefined) return { kind: 'refused', why: query.refused }
  if (query.exitCode !== 0) return { kind: 'missing' }
  let run = since
  try {
    for (let leg = 1; ; leg += 1) {
      const call = powershellCall(waitScript({ polls: isLong ? LEG_POLLS : POLLS, seconds: isLong ? LEG_SECONDS : TOOL_SECONDS, since: run }))
      const ran = await $.process.run(call.argv, { stdin: call.stdin, timeoutMs: isLong ? LEG_TIMEOUT_MS : WAIT_TIMEOUT_MS })
      if (ran.exitCode === 2) return { kind: 'refused', why: `Windows would not start the task (${ran.stderr.trim().slice(0, 200) || 'exit code 2'})` }
      if (ran.exitCode === 3) return { kind: 'quiet' }
      if (ran.exitCode === 6) return { kind: 'cut' }
      if (ran.exitCode === 5) {
        const still = parseRunning(ran.stdout)
        if (still === undefined) return { kind: 'late' }
        if (!isLong || leg >= COMMAND_LEGS) return { kind: 'running', run: still }
        run = still.since
        continue
      }
      const added = ran.exitCode === 0 ? parseLine(ran.stdout.trim().split(/\r?\n/).pop() ?? '') : undefined
      return added === undefined ? { kind: 'late' } : { kind: 'done', result: added }
    }
  } catch {
    // A rejected wait (the process cut off at its timeout, say) doesn't say the task didn't run.
    return { kind: 'late' }
  }
}

/** The run a "still running" answer left, and when: the next call reports it, and starts none. */
type Held = { run?: Running & { readonly heldAt: number } }

/** The run held, while it is recent enough to be worth reporting. */
async function heldRun($: EngineInterface, held: Held): Promise<Running | undefined> {
  if (held.run === undefined) return undefined
  const age = (await $.clock.now()) - held.run.heldAt
  return age >= 0 && age < PENDING_MS ? held.run : undefined
}

/**
 * A wait, with what it came to kept in `held`: a run that still runs is held; one that ended, or whose wait failed, is let
 * go, so that the next call flushes (a task still running is joined by its state).
 */
async function flushAndHold($: EngineInterface, isLong: boolean, held: Held, earlier: Running | undefined): Promise<Outcome> {
  const done = await flushNow($, isLong, earlier?.since)
  if (done.kind === 'running') held.run = { ...done.run, heldAt: await $.clock.now() }
  else if (done.kind !== 'refused') held.run = undefined
  return done
}

/** What /FlushFileCache prints. */
async function flushCommand($: EngineInterface, held: Held): Promise<{ text: string }> {
  if (!(await isWindows($))) return { text: WINDOWS_ONLY }
  const earlier = await heldRun($, held)
  const done = await flushAndHold($, true, held, earlier)
  if (done.kind === 'missing') return { text: NOT_SET_UP }
  if (done.kind === 'refused') return { text: `The flush didn't run: ${done.why}.` }
  if (done.kind === 'running') return { text: stillRunningWords(done.run.at, 'Type /FlushFileCache') }
  if (done.kind === 'late') return { text: lateWords(await readLog($)) }
  const said = done.kind === 'cut' ? CUT_OFF_WORDS : done.kind === 'quiet' ? quietWords(await readLog($)) : freeLine(done.result)
  return { text: earlier === undefined ? said : `${finishedWords(earlier.at)} ${said} Type /FlushFileCache again to flush now.` }
}

/** The command's `.catch`: past its budget, no answer came in time, so the words come from the log's last line. */
export async function lateAnswer($: EngineInterface): Promise<{ text: string }> {
  return { text: lateWords(await readLog($)) }
}

const HOW_TO_ADMIN = 'Win+X, then Terminal (Admin)'

/** The words after a setup that didn't finish, with the one line that does the same in a terminal opened as administrator. */
const notDone = (reason: string, line: string, isMaybeBlocked: boolean): string =>
  `${reason} To do the same by hand, open a terminal as administrator (${HOW_TO_ADMIN}) and paste this one line:\n${line}${isMaybeBlocked ? `\n${BY_HAND_WORDS}` : ''}`

/**
 * What stands after an `update` over a matching setup that didn't succeed; an unanswered setup may still change it. Where
 * the way on is another (exit 12's undo lines), another try is not offered.
 */
function standsNow(after: Check | undefined, sid: string, isUnanswered: boolean, isTryAgain: boolean): string {
  if (after === undefined) return "What stands now couldn't be read."
  if (kindOf(after, sid, FLUSH_SCRIPT_SHA256) === 'same') return isUnanswered ? 'Right now the setup that was there still matches.' : 'The setup that was there still matches.'
  const found = differences(after, sid, FLUSH_SCRIPT_SHA256).join('; ')
  if (isUnanswered) return `Right now what stands doesn't match: ${found}.`
  return `The setup that was there no longer matches: ${found}.${isTryAgain ? ' /FlushFileCacheSetup update tries again.' : ''}`
}

/** What /FlushFileCacheSetup prints. */
async function setupCommand($: EngineInterface, args: string, origin: { readonly kind: string }): Promise<{ text: string }> {
  if (!(await isWindows($))) return { text: WINDOWS_ONLY }
  if (origin.kind !== 'composer') return { text: "/FlushFileCacheSetup is for you to type at this PC, in the terminal: Windows asks for permission, and only you can press Yes. It doesn't run for a plugin, a session or a phone." }
  const word = args.trim()
  if (word !== '' && word !== 'update') return { text: 'Type /FlushFileCacheSetup alone, or /FlushFileCacheSetup update.' }
  const sid = await readSid($)
  if (sid === undefined) return { text: "Couldn't read your account's SID from Windows PowerShell (C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe: this setup needs Windows in C:\\Windows), so nothing was set up." }
  const check = await readCheck($)
  if (check === undefined) return { text: "Couldn't read what is set up from Windows PowerShell, so nothing was changed." }
  const kind = kindOf(check, sid, FLUSH_SCRIPT_SHA256)
  if (kind === 'same' && word !== 'update') return { text: `Already set up, and it is this version's: nothing was changed. The task is ${TASK}.` }
  if (kind === 'other' && word !== 'update') return { text: `Already set up another way (the task ${TASK} exists, and it isn't this plugin's: ${differences(check, sid, FLUSH_SCRIPT_SHA256).join('; ')}): it works as it is. Type /FlushFileCacheSetup update to replace it with this plugin's.` }

  // What is made and with what rights, and which prompt to press Yes to, asked before anything is written or started: a toast
  // lasts about 4 seconds, and Windows' prompt dims the screen about a second after. Only "Continue" goes on.
  let answer = ''
  try {
    answer = await $.ui.ask(kind === 'none' ? ASK_QUESTION : `${REDO_WORDS} ${ASK_QUESTION}`, ASK_OPTIONS)
  } catch {
    answer = ''
  }
  if (answer !== 'Continue') return { text: NOT_STARTED }

  let data: string | undefined
  try {
    data = (await $.process.hookEnv()).CLAUDE_PLUGIN_DATA
  } catch {
    data = undefined
  }
  const setupPath = setupPathIn(data)
  if (setupPath === undefined) return { text: "The plugin's data folder isn't a plain Windows path, so there is nowhere safe to put the setup file. Nothing was changed." }
  try {
    await $.fs.write(setupPath, SETUP_SCRIPT_TEXT)
  } catch (err) {
    return { text: `Couldn't write the setup file (${why(err)}). Nothing was changed.` }
  }
  const line = pasteLine(setupPath, SETUP_SCRIPT_SHA256, sid)
  const startedAt = await $.clock.now()
  const ran = await powershell($, launchScript(elevatedArguments(setupPath, SETUP_SCRIPT_SHA256, sid)), LAUNCH_TIMEOUT_MS)
  // $.process.run rejects a command that is still running at its timeout, with no sign of its own but its message: a
  // rejection that took the whole time is that one (a second's slack for the two clocks).
  const isUnanswered = !ran.ok && (await $.clock.now()) - startedAt >= LAUNCH_TIMEOUT_MS - 1000
  const after = await readCheck($)
  const said = ran.ok ? ran.out.trim().split(/\r?\n/).pop() ?? '' : ran.why
  const words = launchWords(said)
  // Over a setup that already matched, what stands says nothing: only the setup's own exit code says it ran.
  if (after !== undefined && kindOf(after, sid, FLUSH_SCRIPT_SHA256) === 'same' && (kind !== 'same' || (ran.ok && words.code === 0))) {
    return {
      text: [
        `Set up. Made: the task ${TASK}, which runs as SYSTEM and which you start without a prompt; its script ${'C:\\Program Files\\MachineAdmin\\flush-file-cache.ps1'} (SHA-256 ${FLUSH_SCRIPT_SHA256}); and its log ${LOG_PATH}. Only administrators can change the two folders. Type /FlushFileCache to empty the cache.`,
        `To undo it, run these two lines in a terminal opened as administrator (${HOW_TO_ADMIN}). ${UNDO_NOTE}`,
        ...UNDO,
      ].join('\n'),
    }
  }
  // Over a setup that matched, every end but a success says what stands now.
  const stands = kind === 'same' ? ` ${standsNow(after, sid, isUnanswered, words.code !== 12)}` : ''
  if (isUnanswered) return { text: `${NO_SETUP_ANSWER_WORDS}${stands}` }
  const notSetUp = kind === 'same' ? 'Not set up again' : 'Not set up'
  if (!ran.ok || words.code === undefined) return { text: notDone(`${notSetUp}: ${words.words}.${stands}`, line, true) }
  if (words.code === 0) {
    if (kind === 'same') return { text: notDone(`The setup ran (exit 0), and it is not seen to have set it up.${stands}`, line, true) }
    // After the reason, what differs, so the person can see why.
    const differs = after === undefined ? '' : ` What differs: ${differences(after, sid, FLUSH_SCRIPT_SHA256).join('; ')}.`
    return { text: notDone(`The setup ran (exit 0), but what stands is not what it makes${after === undefined ? ", and Windows PowerShell couldn't read it back" : ''}.${differs}`, line, true) }
  }
  // Exit code 12 leaves a registered task that is not what was set: its words point to the undo lines, so they are printed.
  if (words.code === 12) {
    return {
      text: [
        `${notSetUp}: ${words.words}${stands}`,
        `To undo it, run these two lines in a terminal opened as administrator (${HOW_TO_ADMIN}). ${UNDO_NOTE}`,
        ...UNDO,
        `To set it up again by hand instead, paste this one line there:\n${line}`,
      ].join('\n'),
    }
  }
  // The setup's own refusals say what they found; any other end (1, "any other error", among them) may be a block.
  return { text: notDone(`${notSetUp}: ${words.words}${stands}`, line, words.code === 1 || REFUSALS[words.code] === undefined) }
}

/** The tool's answer. */
async function flushTool($: EngineInterface, force: boolean, last: { at: number; text: string } | undefined, held: Held): Promise<{ text: string; ran: boolean }> {
  if (!(await isWindows($))) return { text: WINDOWS_ONLY, ran: false }
  const now = await $.clock.now()
  if (last !== undefined && now >= last.at && now - last.at < REPEAT_MS) return { text: `Last run, ${Math.round((now - last.at) / 1000)} s ago, within the last minute: ${last.text}`, ran: false }
  // A run held is reported before the memory is asked about: its flush may be why there is plenty now.
  const earlier = await heldRun($, held)
  let memory: Memory | undefined
  if (earlier === undefined) {
    memory = await readMemory($)
    if (memory === undefined) return { text: "Couldn't read the free memory from Windows PowerShell, so nothing was done.", ran: false }
    if (!force && isPlenty(memory)) return { text: `Not run: ${gb(memory.freeMb)} GB of ${gb(memory.totalMb)} GB is free, which is plenty (at least 8 GB and a quarter of all). The file cache holds ${gb(memory.cacheMb)} GB. Call with force: true to run it anyway.`, ran: false }
  }
  const done = await flushAndHold($, false, held, earlier)
  if (done.kind === 'missing') return { text: 'Not set up. Ask the person to type /FlushFileCacheSetup once (Windows asks them for permission). This tool never sets anything up.', ran: false }
  if (done.kind === 'refused') return { text: `The flush didn't run: ${done.why}.`, ran: false }
  if (done.kind === 'running') return { text: stillRunningWords(done.run.at, 'Call flush_file_cache'), ran: false }
  if (done.kind === 'late') return { text: lateWords(await readLog($)), ran: false }
  const before = earlier === undefined ? '' : `${finishedWords(earlier.at)} `
  // A held run's answer is no flush of this call's: it says so, and is not kept as the last run.
  const after = earlier === undefined ? '' : ` ${NO_NEW_FLUSH_WORDS}`
  const isOwn = earlier === undefined
  if (done.kind === 'cut') return { text: `${before}${CUT_OFF_WORDS}${after}`, ran: false }
  if (done.kind === 'quiet') return { text: `${before}${quietWords(await readLog($))}${after}`, ran: false }
  if (!done.result.ok) return { text: `${before}The flush failed: ${done.result.why}${after}`, ran: isOwn }
  const readJustBefore = memory === undefined ? '' : ` (read just before: ${gb(memory.freeMb)} GB)`
  const cache = memory === undefined ? '' : ` The file cache holds ${gb(memory.cacheMb)} GB.`
  return { text: `${before}Free memory before: ${gb(done.result.beforeMb)} GB${readJustBefore}; after: ${gb(done.result.afterMb)} GB.${cache}${after}`, ran: isOwn }
}

/** The line a machine that isn't Windows is told, once per machine: kept in the plugin's own store. */
async function sayOnce($: EngineInterface): Promise<void> {
  try {
    if ((await $.store.get(SAID_KEY)) === true) return
    await $.store.set(SAID_KEY, true)
    $.ui.toast(WINDOWS_ONLY)
  } catch {
    // Silence: it is only a courtesy.
  }
}

export const register: Register = (on, options) => {
  configureUpdateCheck('self-flush', options)
  /** The last run the tool made: a second call within a minute answers with it. */
  let last: { at: number; text: string } | undefined
  /** A run an answer called still running, for the command and the tool alike. */
  const held: Held = {}

  on('tool.call', { tool: /^mcp__self-flush__/ }, async ($, e, next) => withUpdateNotice($, e, await next(e))).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if (!(await isWindows($))) {
      await sayOnce($)
      return started
    }
    await $.command.register({ name: 'FlushFileCache', description: 'Empties the Windows file cache, which can hold most of the memory, and says the free memory before and after.', immediate: true })
    await $.command.register({ name: 'FlushFileCacheSetup', description: 'Sets up /FlushFileCache once: Windows asks for permission, and you press Yes.', argumentHint: '[update]', isTerminalOnly: true })
    await $.tool.register({
      name: 'flush_file_cache',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: { force: { type: 'boolean', description: 'Run even when plenty of memory is free. Default false.' } },
        additionalProperties: false,
      },
      isDeferred: false,
    })
    loadUpdateCheck($)
    return started
  })

  // Past the hook's budget: its .catch has a grace of its own, where its $ calls are free, so it reads the log's last line.
  on('command.run', { command: 'FlushFileCache' }, $ => flushCommand($, held)).catch(lateAnswer)

  on('command.run', { command: 'FlushFileCacheSetup' }, ($, e) => setupCommand($, e.args, e.origin)).catch(() => ({ text: "The setup didn't run. Nothing was changed." }))

  on('tool.call', { tool: TOOL }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: SUBAGENT }
    const input = e as { force?: unknown }
    if (input.force !== undefined && typeof input.force !== 'boolean') return { deny: '`force` is true or false.' }
    const answer = await flushTool($, input.force === true, last, held)
    if (answer.ran) last = { at: await $.clock.now(), text: answer.text }
    return { result: answer.text }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'self-flush: the flush failed.' }))
}
