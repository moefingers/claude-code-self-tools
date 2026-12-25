import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import {
  bootstrap,
  CLEARED_VARIABLES,
  CMD,
  descriptorOk,
  differences,
  dirClosed,
  elevatedArguments,
  elevatedBody,
  encodeCommand,
  gb,
  isPlenty,
  kindOf,
  launchWords,
  lateWords,
  LOG_LINE_PATTERN,
  LOG_PATH,
  POLLS,
  POLL_MS,
  START_AND_WAIT_SCRIPT,
  WAIT_TIMEOUT_MS,
  BY_HAND_WORDS,
  COMMAND_LEGS,
  CUT_OFF_WORDS,
  CHECK_SCRIPT,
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
  waitScript,
  quietWords,
  parseCheck,
  parseLine,
  pasteLine,
  POWERSHELL,
  ASK_OPTIONS,
  ASK_QUESTION,
  NOT_STARTED,
  PROMPT_WORDS,
  CLOSED_WORDS,
  MEMORY_SCRIPT,
  SID as SID_SHAPE,
  UNDO_NOTE,
  REFUSALS,
  SCHTASKS,
  SCRIPT_PATH,
  setupPathIn,
  TASK,
  TASK_ARGUMENTS,
  UNDO,
  utf8Base64,
  type Check,
} from '../hooks/flush'
import { FLUSH_SCRIPT_SHA256, SETUP_SCRIPT_SHA256, SETUP_SCRIPT_TEXT } from '../hooks/flush-text'
import { lateAnswer } from '../hooks/register'

const TOOL = 'mcp__self-flush__flush_file_cache'
const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
const presentation = { isFullscreen: false, columns: 120 } as const
/** /FlushFileCache as a plugin's own call runs it: it asks no origin. */
const FLUSH_RUN = { command: 'FlushFileCache', args: '', origin: { kind: 'plugin', name: 'test' }, presentation } as const
const NOW = Date.UTC(2026, 11, 21, 12, 0, 0)
const SID = 'S-1-5-21-1111111111-2222222222-3333333333-1001'
const DATA = 'C:\\Users\\u\\.claude\\plugins\\data\\self-flush'
const SETUP_PATH = `${DATA}\\setup.ps1`

/** The words a machine that isn't Windows is told, spelled out here so that a change to them shows. */
const WINDOWS_ONLY = 'self-flush is for Windows only, so it adds nothing here. Linux and macOS hand this memory back by themselves. You can uninstall it.'
const NOT_SET_UP = 'Not set up yet. Type /FlushFileCacheSetup once: Windows asks for permission, and you press Yes.'

/** The command line of every unelevated PowerShell the plugin runs: the fixed bootstrap, encoded, and the script on standard input. */
const STDIN_BOOTSTRAP = '& ([scriptblock]::Create([IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false)).ReadToEnd()))'
const POWERSHELL_ARGV = [POWERSHELL, '-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand(STDIN_BOOTSTRAP)]

/** UTF-16 little-endian base64 back to text, written out here: the test's own reading of what `-EncodedCommand` carries. */
function decode(b64: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const bytes: number[] = []
  let bits = 0
  let held = 0
  for (const ch of b64.replace(/=+$/, '')) {
    held = (held << 6) | alphabet.indexOf(ch)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((held >> bits) & 0xff)
    }
  }
  let out = ''
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8))
  return out
}

/** A folder as the setup leaves it: owned by Administrators; SYSTEM and Administrators in full control, Users read and run. */
const CLOSED = (path: string) => ({ path, exists: true, owner: 'S-1-5-32-544', rules: ['Allow:S-1-5-18:2032127', 'Allow:S-1-5-32-544:2032127', 'Allow:S-1-5-32-545:1179817'] })
const INSTALLED: Check = {
  task: true,
  command: POWERSHELL,
  arguments: TASK_ARGUMENTS,
  user: 'S-1-5-18',
  runLevel: 'HighestAvailable',
  sddl: `O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;${SID})`,
  scriptHash: FLUSH_SCRIPT_SHA256,
  file: CLOSED(SCRIPT_PATH),
  dirs: [CLOSED('C:\\Program Files\\MachineAdmin'), CLOSED('C:\\ProgramData\\MachineAdmin')],
}
/** A task set up by hand, outside this plugin, under the same names: pwsh 7, and another script. */
const HAND_MADE: Check = { ...INSTALLED, command: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', scriptHash: 'f'.repeat(64) }

type World = {
  platform?: 'windows' | 'macos' | 'linux' | 'wsl' | 'unknown'
  isHosted?: boolean
  /** The OS variable; Windows' when left out. */
  os?: string | null
  /** What the check reads; none when the task isn't there. After the launch: `afterLaunch`. */
  check?: Check | null
  afterLaunch?: Check | null
  /** What the launch answers: its one line. */
  launch?: string
  /** The launch's $ call is rejected, with this reason, after `launchTakesMs` by the clock. */
  launchRejects?: string
  launchTakesMs?: number
  /** The log's lines; the task adds `logged` when it is started. */
  log?: string[]
  logged?: string | null
  /** A flush that also cuts the log: the lines kept of it before the new line goes on. */
  cutTo?: number
  /** What Windows says when it won't start the task (the start is inside the wait's script: exit 2). */
  startFails?: string
  /** The wait's $ call is rejected (cut off at its timeout, say), with this reason. */
  waitRejects?: string
  /** The wait ends with this exit code, and words of its own. */
  waitExit?: number
  /** What the next waits answer, in turn; past them, the wait below. */
  waits?: { exit: number; out?: string }[]
  /** The log can't be read. */
  unreadable?: boolean
  /** The `schtasks /query` call is rejected, with this reason: the task is never started. */
  queryRejects?: string
  /** What the person answers the setup's question; "Continue" when left out. `dismissed`: the question is dismissed. */
  answer?: string
  /** Free memory, the cache and all memory, in MB. */
  memory?: { freeMb: number; cacheMb: number; totalMb: number }
}

/** The engine beneath the plugin, and everything the plugin ran, wrote, registered and toasted. */
function engine(on: On, world: World = {}) {
  const runs: { argv: string[]; stdin: string | undefined; timeoutMs: unknown }[] = []
  const toasts: string[] = []
  const asks: string[] = []
  const commands: { name: string; immediate: unknown; isTerminalOnly: unknown }[] = []
  const tools: string[] = []
  const writes: { path: string; data: string }[] = []
  const held = new Map<string, unknown>()
  const log = world.log ?? []
  let runCount = 0
  let check: Check | null = world.check === undefined ? null : world.check
  const out = (stdout: string, exitCode = 0, stderr = '') => ({ value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } })
  mock.env(on, world.os === null ? {} : { OS: world.os ?? 'Windows_NT' })
  const clock = mock.clock(on, { now: NOW })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'fe351ac5-c1fa-411e-a004-65d1f15b60bc' }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: world.platform ?? 'windows', isHosted: world.isHosted === true } }))
  on('tool.register', (_, e) => {
    tools.push(e.name)
    return { value: { tool: `mcp__self-flush__${e.name}` } }
  })
  on('command.register', (_, e) => {
    commands.push({ name: e.name, immediate: e.immediate, isTerminalOnly: e.isTerminalOnly })
    return { value: { command: e.name } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  // $.ui.ask is a call of Claude Code's own AskUserQuestion tool: the person's answer, or a dismissal. The answer is the
  // tool's own record (its questions, and each question's text to its answer), which the engine checks against its schema.
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    asks.push(JSON.stringify(e))
    if (world.answer === 'dismissed') return { deny: 'The question was dismissed.' }
    return { result: { questions: e.questions, answers: { [e.questions[0]?.question ?? '']: world.answer ?? 'Continue' } } }
  })
  on('store.get', (_, e) => ({ value: held.get(e.key) }))
  on('store.set', (_, e) => {
    held.set(e.key, JSON.parse(JSON.stringify(e.value)))
    return { value: undefined }
  })
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: DATA } }))
  on('fs.read', (_, e) => (e.path === LOG_PATH && world.unreadable !== true ? { value: log.map(line => `${line}\r\n`).join('') } : { deny: `ENOENT: ${e.path}` }))
  on('fs.write', (_, e) => {
    writes.push({ path: e.path, data: e.text })
    return { value: undefined }
  })
  on('process.run', async (_, e) => {
    const stdin = e.init?.stdin === undefined ? undefined : String(e.init.stdin)
    runs.push({ argv: [...e.argv], stdin, timeoutMs: e.init?.timeoutMs })
    if (e.argv[0] === SCHTASKS) {
      // The query is the only schtasks call of the command: the start is inside the wait's script.
      if (e.argv[1] === '/query' && world.queryRejects !== undefined) return { deny: world.queryRejects }
      if (e.argv[1] === '/query') return out('', check === null ? 1 : 0, check === null ? 'ERROR: The system cannot find the file specified.' : '')
      return out('', 1, 'the command makes no schtasks call of its own but its query')
    }
    if (stdin?.includes('function Get-FlushTask')) {
      const next = world.waits?.shift()
      if (next !== undefined) return out(next.out ?? '', next.exit)
      // The wait is cut off (a rejection of the $ call), or it answers with an exit code of its own.
      if (world.waitRejects !== undefined) return { deny: world.waitRejects }
      if (world.waitExit !== undefined) return out('', world.waitExit, 'the wait ended with words of its own')
      // The script: the last line before, the start (or its refusal, exit 2), then the poll for a last line that differs
      // and has the task's shape (LOG_LINE_PATTERN, which parseLine also reads).
      if (world.startFails !== undefined) return out('', 2, world.startFails)
      const before = log[log.length - 1]
      if (world.cutTo !== undefined) log.splice(0, Math.max(0, log.length - world.cutTo))
      // Each start adds a new line, with a later time: the script looks for a last line it has not seen.
      if (world.logged !== undefined && world.logged !== null) {
        runCount += 1
        log.push(world.logged.replace(/(\d{2}:\d{2}:)\d{2}Z/, (_all, head: string) => `${head}${String(runCount).padStart(2, '0')}Z`))
      }
      const last = log[log.length - 1]
      const shaped = last !== undefined && new RegExp(LOG_LINE_PATTERN).test(last)
      if (last === undefined || last === before) return out('', 3)
      // A new line that is not the task's shape: the script's exit 4, not "no new line".
      if (!shaped) return out('', 4, 'a new line the plugin does not read')
      return out(`${last}\r\n`)
    }
    if (stdin === '[Security.Principal.WindowsIdentity]::GetCurrent().User.Value') return out(`${SID}\r\n`)
    if (stdin?.includes("'{\"freeMb\":'")) return out(`${JSON.stringify(world.memory ?? { freeMb: 6144, cacheMb: 12288, totalMb: 32768 })}\r\n`)
    if (stdin?.includes('$o | ConvertTo-Json -Compress')) return out(`${JSON.stringify(check ?? { task: false })}\r\n`)
    if (stdin?.includes('-Verb RunAs')) {
      if (world.afterLaunch !== undefined) check = world.afterLaunch
      if (world.launchTakesMs !== undefined) await clock.advance(world.launchTakesMs)
      if (world.launchRejects !== undefined) return { deny: world.launchRejects }
      return out(`${world.launch ?? 'exit 0'}\r\n`)
    }
    return out('', 1, 'no such script')
  })
  /** Sets what stands now, as a change outside the plugin would. */
  const stand = (now: Check | null) => {
    check = now
  }
  return { runs, toasts, asks, commands, tools, writes, log, clock, stand }
}

const argvsOf = (runs: { argv: string[] }[]) => runs.map(r => r.argv)

// ---------------------------------------------------------------------------------------------
// Windows only: nothing registered, nothing run, one line once per machine.

test('on Windows: both commands and the tool are registered, and nothing is run or said', async ($, on) => {
  const { commands, tools, runs, toasts } = engine(on)
  await $.session.start(START)
  expect(commands).toEqual([
    { name: 'FlushFileCache', immediate: true, isTerminalOnly: undefined },
    { name: 'FlushFileCacheSetup', immediate: undefined, isTerminalOnly: true },
  ])
  expect(tools).toEqual(['flush_file_cache'])
  expect(runs).toEqual([])
  expect(toasts).toEqual([])
})

const ELSEWHERE: [string, World][] = [
  ['Linux', { platform: 'linux', os: null }],
  ['macOS', { platform: 'macos', os: null }],
  ['WSL', { platform: 'wsl', os: null }],
  ['a hosted session', { platform: 'linux', isHosted: true, os: null }],
  ['a hosted session that says Windows', { platform: 'windows', isHosted: true }],
  ['a platform Claude Code does not name', { platform: 'unknown', os: null }],
]

for (const [where, world] of ELSEWHERE) {
  test(`on ${where}: no command and no tool is registered, no process is started, and the line shows once over two starts`, async ($, on) => {
    const { commands, tools, runs, toasts } = engine(on, world)
    await $.session.start(START)
    await $.session.start(START)
    expect({ commands, tools, runs }).toEqual({ commands: [], tools: [], runs: [] })
    expect(toasts).toEqual([WINDOWS_ONLY])
  })
}

test('where each hook that would start a process asks again: a command or a tool called on another platform answers the same words and starts nothing', async ($, on) => {
  const { runs } = engine(on, { platform: 'linux', os: null })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toBe(WINDOWS_ONLY)
  expect((await $.command.run({ command: 'FlushFileCacheSetup', args: '', origin: { kind: 'composer' }, presentation })).text).toBe(WINDOWS_ONLY)
  expect((await $.tool.call({ tool: TOOL })).result).toBe(WINDOWS_ONLY)
  expect(runs).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// /FlushFileCache

test('/FlushFileCache with no task there says to set it up, after one query and nothing else', async ($, on) => {
  const { runs } = engine(on, { check: null })
  await $.session.start(START)
  const done = await $.command.run(FLUSH_RUN)
  expect(done.text).toBe(NOT_SET_UP)
  expect(argvsOf(runs)).toEqual([[SCHTASKS, '/query', '/tn', '\\MachineAdmin\\FlushFileCache']])
})

test('/FlushFileCache starts the task, reads the log for its new line and prints the free memory before and after', async ($, on) => {
  const { runs } = engine(on, { check: INSTALLED, log: ['2026-12-20 10:00:00Z flushed; available 100 MB -> 200 MB'], logged: '2026-12-21 12:00:01Z flushed; available 6144 MB -> 10650 MB' })
  await $.session.start(START)
  const done = await $.command.run(FLUSH_RUN)
  expect(done.text).toBe('Free memory: 6.0 GB → 10.4 GB.')
  // The query, then the one process that starts the task and waits for its line: its own timeout, not the hook's clock.
  expect(argvsOf(runs)).toEqual([[SCHTASKS, '/query', '/tn', '\\MachineAdmin\\FlushFileCache'], POWERSHELL_ARGV])
  expect(runs[1]?.stdin).toBe(waitScript({ polls: LEG_POLLS, seconds: LEG_SECONDS }))
  expect(runs[1]?.timeoutMs).toBe(LEG_TIMEOUT_MS)
})

test('a slow task: the poll loop is inside a wait\'s one process, whose timeout covers it; the mock answers at once, so this checks that shape, not a slow run', async ($, on) => {
  engine(on, { check: INSTALLED, log: ['2026-12-20 10:00:00Z flushed; available 100 MB -> 200 MB'], logged: '2026-12-21 12:00:01Z flushed; available 6144 MB -> 10650 MB' })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toBe('Free memory: 6.0 GB → 10.4 GB.')
  // The poll loop lives in the script: POLLS polls POLL_MS apart, which is more than 10 s, and the process has more time than that.
  expect(START_AND_WAIT_SCRIPT).toContain(`$poll -le ${POLLS}`)
  expect(START_AND_WAIT_SCRIPT).toContain(`Start-Sleep -Milliseconds ${POLL_MS}`)
  expect(POLLS * POLL_MS).toBeGreaterThan(10_000)
  expect(WAIT_TIMEOUT_MS).toBeGreaterThan(POLLS * POLL_MS)
  // No `$.clock` sleep in the command: the script's own loop is the only wait, ended by its own stopwatch too.
  expect(START_AND_WAIT_SCRIPT).not.toMatch(/clock/i)
  expect(START_AND_WAIT_SCRIPT).toContain(`$watch.Elapsed.TotalSeconds -ge ${TOOL_SECONDS}`)
})

test('/FlushFileCache when Windows will not start the task says why, from the script\'s own answer', async ($, on) => {
  engine(on, { check: INSTALLED, startFails: 'ERROR: Access is denied.' })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toBe('The flush didn\'t run: Windows would not start the task (ERROR: Access is denied.).')
})

test('the words past the budget: the log\'s last line when there is one, else that whether it ran can\'t be read; never "didn\'t run", and no doubled plugin name', () => {
  const line = '2026-12-21 12:00:01Z flushed; available 6144 MB -> 10650 MB'
  expect(lateWords(['older', line])).toBe(`No answer in time; the task's log shows: ${line}`)
  expect(lateWords([])).toBe("No answer in time; whether it ran can't be read.")
  expect(lateWords(['   '])).toBe("No answer in time; whether it ran can't be read.")
  for (const text of [lateWords([]), lateWords([line])]) {
    expect(text).not.toMatch(/didn't run/)
    expect(text).not.toMatch(/self-flush/)
  }
})

test('/FlushFileCache when the flush also cuts the log: the new last line is found though the log is shorter than before', async ($, on) => {
  const old = Array.from({ length: 6 }, (_, i) => `2026-12-20 10:00:0${i}Z flushed; available 100 MB -> 200 MB`)
  engine(on, { check: INSTALLED, log: old, cutTo: 2, logged: '2026-12-21 12:00:01Z flushed; available 6144 MB -> 10650 MB' })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toBe('Free memory: 6.0 GB → 10.4 GB.')
})

test('/FlushFileCache says why a failed flush failed, in the log own words', async ($, on) => {
  engine(on, { check: INSTALLED, logged: '2026-12-21 12:00:01Z failed: SetSystemFileCacheSize failed with Windows error 1314' })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toBe('The flush failed: SetSystemFileCacheSize failed with Windows error 1314')
})

test('/FlushFileCache when the task is not running and no new line came says so with the log (never "didn\'t run")', async ($, on) => {
  engine(on, { check: INSTALLED, logged: null })
  await $.session.start(START)
  // The script's loop ends with exit 3: no new line, and the log has none to show.
  expect((await $.command.run(FLUSH_RUN)).text).toBe("No answer in time; whether it ran can't be read.")
})

test('/FlushFileCache whose wait is rejected (cut off at its timeout) answers with the log\'s last line, not "didn\'t run"', async ($, on) => {
  const line = '2026-12-20 10:00:00Z flushed; available 100 MB -> 200 MB'
  engine(on, { check: INSTALLED, log: [line], waitRejects: 'the process was cut off at its timeout' })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toBe(`No answer in time; the task's log shows: ${line}`)
})

test('/FlushFileCache whose wait ends with another exit code answers with the log, not "didn\'t run"', async ($, on) => {
  const line = '2026-12-20 10:00:00Z flushed; available 100 MB -> 200 MB'
  engine(on, { check: INSTALLED, log: [line], waitExit: 5 })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toBe(`No answer in time; the task's log shows: ${line}`)
})

test('/FlushFileCache whose new log line the plugin does not read answers with the log, since the task may have written it', async ($, on) => {
  engine(on, { check: INSTALLED, logged: 'a line the task does not write' })
  await $.session.start(START)
  const text = (await $.command.run(FLUSH_RUN)).text
  expect(text).toBe("No answer in time; the task's log shows: a line the task does not write")
  expect(text).not.toMatch(/didn't run/)
})

test('/FlushFileCache, when the log cannot be read after a wait that gave no answer, says whether it ran can\'t be read', async ($, on) => {
  engine(on, { check: INSTALLED, waitRejects: 'cut off', unreadable: true })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toBe("No answer in time; whether it ran can't be read.")
})

/**
 * A stub of the one member the exported catch reads: `fs.read(path)`, answering the log's text for the log's path alone and
 * throwing for anything else (or when there is no text), as the engine's own read does for a file it can't read.
 */
const logEngine = (text?: string) =>
  ({
    fs: {
      read: async (path: string) => {
        if (path !== LOG_PATH || text === undefined) throw new Error('ENOENT')
        return text
      },
    },
  }) as unknown as Parameters<typeof lateAnswer>[0]

test('the command\'s .catch, exported: past its budget it reads the log\'s last line, and says it', async () => {
  const line = '2026-12-21 12:00:01Z flushed; available 6144 MB -> 10650 MB'
  expect(await lateAnswer(logEngine(`older\r\n${line}\r\n`))).toEqual({ text: `No answer in time; the task's log shows: ${line}` })
})

test('the command\'s .catch, exported: when the log can\'t be read it says whether it ran can\'t be read', async () => {
  expect(await lateAnswer(logEngine())).toEqual({ text: "No answer in time; whether it ran can't be read." })
})

test('the no-new-line words: the log\'s last line is said to be from an earlier run, and an empty log says whether it ran can\'t be read', () => {
  const line = '2026-12-20 10:00:00Z flushed; available 100 MB -> 200 MB'
  expect(quietWords([line])).toBe(`No new line came within the wait; the log's last line, from an earlier run, is: ${line}`)
  expect(quietWords([])).toBe("No answer in time; whether it ran can't be read.")
})

test('/FlushFileCache whose wait ends with no new line says the log\'s last line is from an earlier run, not this one', async ($, on) => {
  const line = '2026-12-20 10:00:00Z flushed; available 100 MB -> 200 MB'
  engine(on, { check: INSTALLED, log: [line], logged: null })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toBe(`No new line came within the wait; the log's last line, from an earlier run, is: ${line}`)
})

test('/FlushFileCache whose query is refused says the task did not run: it was never started', async ($, on) => {
  const { runs } = engine(on, { check: INSTALLED, queryRejects: 'the scheduler refused the query' })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toMatch(/^The flush didn't run: Windows couldn't be asked about the task \(/)
  expect(runs.some(r => r.stdin?.includes('function Get-FlushTask'))).toBe(false)
})

test('the tool shares the same wait: a wait with no new line answers as the command does, with the log\'s last line from an earlier run', async ($, on) => {
  const line = '2026-12-20 10:00:00Z flushed; available 100 MB -> 200 MB'
  engine(on, { check: INSTALLED, log: [line], logged: null, memory: { freeMb: 3072, cacheMb: 20480, totalMb: 32768 } })
  await $.session.start(START)
  const answer = await $.tool.call({ tool: TOOL })
  expect(answer.result).toBe(`No new line came within the wait; the log's last line, from an earlier run, is: ${line}`)
})

test('the tool with a wait cut off at its timeout answers with the log\'s last line, as the command does', async ($, on) => {
  const line = '2026-12-20 10:00:00Z flushed; available 100 MB -> 200 MB'
  engine(on, { check: INSTALLED, log: [line], waitRejects: 'cut off', memory: { freeMb: 3072, cacheMb: 20480, totalMb: 32768 } })
  await $.session.start(START)
  expect((await $.tool.call({ tool: TOOL })).result).toBe(`No answer in time; the task's log shows: ${line}`)
})

// ---------------------------------------------------------------------------------------------
// A flush that takes long.

const SINCE = '2026-12-21 12:00:00Z'
const STILL = { exit: 5, out: `{"since":"${SINCE}","at":"20:41"}\r\n` }
const DONE = { exit: 0, out: '2026-12-21 12:04:00Z flushed; available 6144 MB -> 10650 MB\r\n' }
const SHORT = { freeMb: 3072, cacheMb: 20480, totalMb: 32768 }
const PLENTY = { freeMb: 20480, cacheMb: 4096, totalMb: 32768 }
type Ran = { stdin: string | undefined; timeoutMs: unknown }
const waitsOf = (runs: Ran[]) => runs.filter(r => r.stdin?.includes('function Get-FlushTask')).map(r => [r.stdin, r.timeoutMs])

test('/FlushFileCache waits on while the task runs: a second process for the same run, which starts nothing', async ($, on) => {
  const { runs } = engine(on, { check: INSTALLED, waits: [STILL, DONE] })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toBe('Free memory: 6.0 GB → 10.4 GB.')
  expect(waitsOf(runs)).toEqual([
    [waitScript({ polls: LEG_POLLS, seconds: LEG_SECONDS }), LEG_TIMEOUT_MS],
    [waitScript({ polls: LEG_POLLS, seconds: LEG_SECONDS, since: SINCE }), LEG_TIMEOUT_MS],
  ])
})

test('/FlushFileCache whose task still runs at the cap says since when, after COMMAND_LEGS processes; the next call reports that run and starts nothing', async ($, on) => {
  const { runs } = engine(on, { check: INSTALLED, waits: [STILL, STILL, DONE] })
  await $.session.start(START)
  expect((await $.command.run(FLUSH_RUN)).text).toBe('Still running since 20:41. Type /FlushFileCache again later to see the result.')
  expect(waitsOf(runs)).toHaveLength(COMMAND_LEGS)
  expect((await $.command.run(FLUSH_RUN)).text).toBe('The run started at 20:41 has finished. Free memory: 6.0 GB → 10.4 GB. Type /FlushFileCache again to flush now.')
  expect(waitsOf(runs)[COMMAND_LEGS]).toEqual([waitScript({ polls: LEG_POLLS, seconds: LEG_SECONDS, since: SINCE }), LEG_TIMEOUT_MS])
})

test('the tool waits a minute in one process, then says the same; its next call reports the finished run, before the memory is asked about', async ($, on) => {
  const { runs } = engine(on, { check: INSTALLED, memory: SHORT, waits: [STILL, DONE] })
  await $.session.start(START)
  expect((await $.tool.call({ tool: TOOL })).result).toBe('Still running since 20:41. Call flush_file_cache again later to see the result.')
  expect(waitsOf(runs)).toEqual([[START_AND_WAIT_SCRIPT, WAIT_TIMEOUT_MS]])
  expect(WAIT_TIMEOUT_MS).toBeLessThan(120_000)
  const seen = runs.length
  const later = (await $.tool.call({ tool: TOOL })).result
  expect(waitsOf(runs.slice(seen))).toEqual([[waitScript({ polls: POLLS, seconds: TOOL_SECONDS, since: SINCE }), WAIT_TIMEOUT_MS]])
  expect(runs.slice(seen).some(r => r.stdin?.includes('freeMb'))).toBe(false)
  expect(later).toBe(`The run started at 20:41 has finished. Free memory before: 6.0 GB; after: 10.4 GB. ${NO_NEW_FLUSH_WORDS}`)
  expect(NO_NEW_FLUSH_WORDS).toBe('No new flush was made: call flush_file_cache again to flush now.')
})

test('a held run\'s answer is not kept as the last run: the call right after it flushes', async ($, on) => {
  const { runs } = engine(on, { check: INSTALLED, memory: SHORT, waits: [STILL, DONE, DONE] })
  await $.session.start(START)
  await $.tool.call({ tool: TOOL })
  await $.tool.call({ tool: TOOL })
  const seen = runs.length
  const next = String((await $.tool.call({ tool: TOOL })).result)
  expect(waitsOf(runs.slice(seen))).toEqual([[START_AND_WAIT_SCRIPT, WAIT_TIMEOUT_MS]])
  expect(next).toContain('Free memory before: 6.0 GB (read just before: 3.0 GB); after: 10.4 GB.')
  expect(next).not.toContain(NO_NEW_FLUSH_WORDS)
})

test('a held run whose wait fails is let go: the next call starts or joins as a first one does', async ($, on) => {
  const world: World = { check: INSTALLED, memory: SHORT, waits: [STILL] }
  const { runs } = engine(on, world)
  await $.session.start(START)
  await $.tool.call({ tool: TOOL })
  world.waitRejects = 'cut off'
  await $.tool.call({ tool: TOOL })
  delete world.waitRejects
  world.waits = [DONE]
  const seen = runs.length
  await $.tool.call({ tool: TOOL })
  expect(waitsOf(runs.slice(seen))).toEqual([[START_AND_WAIT_SCRIPT, WAIT_TIMEOUT_MS]])
})

test('the tool reports a held run even where memory is plenty by then, and a held run older than PENDING_MS is let go', async ($, on) => {
  const world: World = { check: INSTALLED, memory: SHORT, waits: [STILL, DONE] }
  const { runs, clock } = engine(on, world)
  await $.session.start(START)
  await $.tool.call({ tool: TOOL })
  world.memory = PLENTY
  expect((await $.tool.call({ tool: TOOL })).result).toBe(`The run started at 20:41 has finished. Free memory before: 6.0 GB; after: 10.4 GB. ${NO_NEW_FLUSH_WORDS}`)
  world.memory = SHORT
  world.waits = [STILL]
  await clock.advance(61_000)
  await $.tool.call({ tool: TOOL })
  await clock.advance(PENDING_MS)
  const seen = runs.length
  world.memory = PLENTY
  expect(String((await $.tool.call({ tool: TOOL })).result)).toMatch(/^Not run: /)
  expect(waitsOf(runs.slice(seen))).toEqual([])
})

test('a run Windows ended at its limit is named as that, by the command and the tool', async ($, on) => {
  engine(on, { check: INSTALLED, memory: SHORT, waits: [{ exit: 6 }, { exit: 6 }] })
  await $.session.start(START)
  expect(CUT_OFF_WORDS).toBe("Windows ended the flush, most likely at the task's time limit, so it may not have finished. /FlushFileCacheSetup update gives a task with a shorter limit 15 minutes; it refuses a setup made by hand, and the plugin's README has the steps for that case.")
  expect((await $.command.run(FLUSH_RUN)).text).toBe(CUT_OFF_WORDS)
  expect((await $.tool.call({ tool: TOOL })).result).toBe(CUT_OFF_WORDS)
})

test('the still-running line is read only in its shape, and a run\'s start goes into the wait only in its own', () => {
  expect(parseRunning(STILL.out)).toEqual({ since: SINCE, at: '20:41' })
  for (const out of ['', 'not json', '{"since":"x","at":"20:41"}', `{"since":"${SINCE}","at":"soon"}`]) expect(parseRunning(out)).toBeUndefined()
  expect(() => waitScript({ polls: 1, seconds: 1, since: "'; calc; '" })).toThrow(/not a run's start/)
})

test('a by-hand C:\\Program Files\\MachineAdmin with Program Files\' inherited rights matches; the log\'s folder is not excused, and no user\'s write passes', () => {
  const TI = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
  // What a new folder under C:\Program Files holds, as the check reads it.
  const inherited = [`Allow:${TI}:2032127`, `Allow:${TI}:268435456`, 'Allow:S-1-5-18:2032127', 'Allow:S-1-5-18:268435456', 'Allow:S-1-5-32-544:2032127', 'Allow:S-1-5-32-544:268435456', 'Allow:S-1-5-32-545:1179817', 'Allow:S-1-5-32-545:-1610612736', 'Allow:S-1-3-0:268435456', 'Allow:S-1-15-2-1:1179817', 'Allow:S-1-15-2-1:-1610612736', 'Allow:S-1-15-2-2:1179817', 'Allow:S-1-15-2-2:-1610612736']
  const at = (index: 0 | 1, rules: string[]) => ({ ...INSTALLED, dirs: INSTALLED.dirs.map((dir, i) => (i === index ? { ...dir, rules } : dir)) })
  expect(differences(at(0, inherited), SID, FLUSH_SCRIPT_SHA256)).toEqual([])
  expect(differences(at(1, inherited), SID, FLUSH_SCRIPT_SHA256)).toHaveLength(1)
  for (const rule of ['Allow:S-1-5-32-545:2', `Allow:${SID}:268435456`, 'Allow:S-1-3-4:268435456', 'Allow:S-1-3-1:268435456']) expect(differences(at(0, [...inherited, rule]), SID, FLUSH_SCRIPT_SHA256)).toHaveLength(1)
})

test('the script\'s file is read for its owner and rights: an owner or a write of anyone else\'s, CREATOR OWNER\'s too, is a difference that names the file', () => {
  const TI = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
  expect(CHECK_SCRIPT).toContain(`$o.file = Get-Rights '${SCRIPT_PATH}' -isFile`)
  expect(CHECK_SCRIPT).toContain('[IO.File]::GetAccessControl($path)')
  const file = (change: Partial<Check['file']>) => ({ ...INSTALLED, file: { ...INSTALLED.file, ...change } })
  for (const owner of ['S-1-5-18', 'S-1-5-32-544', TI]) expect(differences(file({ owner }), SID, FLUSH_SCRIPT_SHA256)).toEqual([])
  const rules = INSTALLED.file.rules
  for (const open of [file({ owner: SID }), file({ rules: [...rules, `Allow:${SID}:2032127`] }), file({ rules: [...rules, 'Allow:S-1-3-0:268435456'] }), file({ rules: [...rules, 'Allow:S-1-5-32-545:2'] })]) {
    const found = differences(open, SID, FLUSH_SCRIPT_SHA256)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain(`the file ${SCRIPT_PATH} is owned by ${JSON.stringify(open.file.owner)} with rules ${JSON.stringify(open.file.rules.join(' '))}`)
    expect(kindOf(open, SID, FLUSH_SCRIPT_SHA256)).toBe('other')
  }
  expect(differences(file({ exists: false }), SID, FLUSH_SCRIPT_SHA256)).toEqual([`the owner and rules of the file ${SCRIPT_PATH} were not read`])
  expect(parseCheck(JSON.stringify(INSTALLED))?.file).toEqual(INSTALLED.file)
  expect(parseCheck('{"task":false}')?.file.exists).toBe(false)
})

// ---------------------------------------------------------------------------------------------
// /FlushFileCacheSetup

const SETUP = { command: 'FlushFileCacheSetup', args: '', presentation } as const
const typed = (args = '') => ({ ...SETUP, args, origin: { kind: 'composer' } as const })

test('/FlushFileCacheSetup runs only for the person: a plugin, a bridge or any other origin gets a line and nothing starts', async ($, on) => {
  const { runs, writes } = engine(on)
  await $.session.start(START)
  for (const origin of [{ kind: 'plugin', name: 'another' }, { kind: 'bridge' }] as const) {
    const done = await $.command.run({ ...SETUP, origin })
    expect(done.text).toMatch(/^\/FlushFileCacheSetup is for you to type at this PC/)
  }
  expect({ runs, writes }).toEqual({ runs: [], writes: [] })
})

test('/FlushFileCacheSetup with the same setup there says so and changes nothing', async ($, on) => {
  const { writes, runs } = engine(on, { check: INSTALLED })
  await $.session.start(START)
  expect((await $.command.run(typed())).text).toBe(`Already set up, and it is this version's: nothing was changed. The task is ${TASK}.`)
  expect(writes).toEqual([])
  expect(runs.some(r => r.stdin?.includes('-Verb RunAs'))).toBe(false)
})

test('/FlushFileCacheSetup update over a setup that already matches asks, saying what it will do, and sets it up again; only the setup\'s own exit 0 counts', async ($, on) => {
  const world: World = { check: INSTALLED, launch: 'exit 0' }
  const { writes, runs, asks } = engine(on, world)
  await $.session.start(START)
  expect((await $.command.run(typed('update'))).text).toMatch(/^Set up\. Made: the task /)
  expect(String(asks[0])).toContain(JSON.stringify(`${REDO_WORDS} ${ASK_QUESTION}`).slice(1, -1))
  expect(REDO_WORDS).toContain('a time limit of 15 minutes')
  expect(writes).toEqual([{ path: SETUP_PATH, data: SETUP_SCRIPT_TEXT }])
  expect(runs.filter(r => r.stdin?.includes('-Verb RunAs'))).toHaveLength(1)
  // What stands still matches when Windows refused the prompt: it is not a setup done.
  world.launch = 'refused: The operation was canceled by the user.'
  expect((await $.command.run(typed('update'))).text).toMatch(/^Not set up again: /)
  world.launch = 'exit 7'
  expect((await $.command.run(typed('update'))).text).toMatch(/^Not set up again: .*a folder made by hand under Program Files/)
})

test('update over a matching setup that did not succeed says what stands now, on every failure', async ($, on) => {
  const world: World = { check: INSTALLED, launch: 'exit 0' }
  const { stand } = engine(on, world)
  await $.session.start(START)
  const update = async (launch: string, afterLaunch: Check | null) => {
    stand(INSTALLED)
    world.launch = launch
    world.afterLaunch = afterLaunch
    return (await $.command.run(typed('update'))).text
  }
  for (const launch of ['refused: no', 'exit 1', 'exit 7', 'exit 12']) {
    expect(await update(launch, INSTALLED)).toContain('The setup that was there still matches.')
    const changed = await update(launch, HAND_MADE)
    expect(changed).toContain("The setup that was there no longer matches: the task's command is ")
    // Exit code 12 has one way on: the undo lines it prints.
    if (launch === 'exit 12') expect(changed).not.toContain('tries again')
    else expect(changed).toContain('/FlushFileCacheSetup update tries again.')
    if (launch === 'exit 12') expect(changed).toContain('To undo it,')
  }
  expect(await update('exit 0', HAND_MADE)).toContain('/FlushFileCacheSetup update tries again.')
})

test('a setup not answered in its time says it may still finish, never that the person pressed No; a quick rejection does not', async ($, on) => {
  const world: World = { check: null, afterLaunch: null, launchRejects: 'the call was rejected', launchTakesMs: LAUNCH_TIMEOUT_MS }
  const { stand } = engine(on, world)
  await $.session.start(START)
  const late = (await $.command.run(typed())).text
  expect(late).toBe(NO_SETUP_ANSWER_WORDS)
  expect(late).not.toContain('pressed No')
  world.launchTakesMs = 1000
  expect((await $.command.run(typed())).text).toMatch(/^Not set up: /)
  // Over a matching setup the sentence on what stands claims no end.
  stand(INSTALLED)
  world.afterLaunch = INSTALLED
  world.launchTakesMs = LAUNCH_TIMEOUT_MS
  expect((await $.command.run(typed('update'))).text).toBe(`${NO_SETUP_ANSWER_WORDS} Right now the setup that was there still matches.`)
})

test('/FlushFileCacheSetup with a task set up by hand there says it works as it is, and that update replaces it; update replaces it', async ($, on) => {
  const { writes, runs } = engine(on, { check: HAND_MADE, afterLaunch: INSTALLED })
  await $.session.start(START)
  expect((await $.command.run(typed())).text).toMatch(/it works as it is\. Type \/FlushFileCacheSetup update to replace it with this plugin's\.$/)
  expect(writes).toEqual([])
  const updated = await $.command.run(typed('update'))
  expect(updated.text).toMatch(/^Set up\. Made: the task /)
  expect(writes).toEqual([{ path: SETUP_PATH, data: SETUP_SCRIPT_TEXT }])
  expect(runs.filter(r => r.stdin?.includes('-Verb RunAs'))).toHaveLength(1)
})

test('/FlushFileCacheSetup with nothing there writes the setup file, asks Windows for permission with the pinned command, checks the result from outside and says how to undo it', async ($, on) => {
  const { writes, runs, toasts, asks } = engine(on, { check: null, afterLaunch: INSTALLED })
  await $.session.start(START)
  const done = await $.command.run(typed())
  expect(writes).toEqual([{ path: SETUP_PATH, data: SETUP_SCRIPT_TEXT }])
  // What is made, with what rights, where, and that it can be undone, and which prompt to press Yes to: asked first, in one
  // question (a toast lasts about 4 seconds, and the prompt covers it), with the answers Continue and Stop.
  expect(toasts).toEqual([])
  expect(asks).toHaveLength(1)
  const asked = String(asks[0])
  expect(asked).toContain(JSON.stringify(ASK_QUESTION).slice(1, -1))
  for (const option of ASK_OPTIONS) expect(asked).toContain(option)
  expect(ASK_QUESTION).toBe(
    'Setup makes a Windows task that runs a script with full system rights (as SYSTEM), kept under C:\\Program Files\\MachineAdmin, with its log under C:\\ProgramData\\MachineAdmin. It can be undone: the two lines for that are printed when it is done. Windows asks for permission next: one prompt only, named "Windows Command Processor", from Microsoft. Press Yes only if its details start with "C:\\Windows\\System32\\cmd.exe" /d /s /c "cd /d C:\\Windows\\System32. Press No to any other. Continue with the setup?',
  )
  expect(ASK_QUESTION).toContain(PROMPT_WORDS[0])
  expect(ASK_QUESTION).toContain(PROMPT_WORDS[1])
  // The first option is the one that changes nothing: a dialog that resolves by itself takes it.
  expect([...ASK_OPTIONS]).toEqual(['Stop', 'Continue'])
  const launch = runs.find(r => r.stdin?.includes('-Verb RunAs'))
  expect(launch?.argv).toEqual(POWERSHELL_ARGV)
  expect(launch?.stdin).toBe(
    [
      "$ErrorActionPreference = 'Stop'",
      'try {',
      `  $process = Start-Process -FilePath '${CMD}' -ArgumentList '${elevatedArguments(SETUP_PATH, SETUP_SCRIPT_SHA256, SID)}' -WorkingDirectory 'C:\\Windows\\System32' -Verb RunAs -Wait -PassThru`,
      "  'exit ' + $process.ExitCode",
      "} catch { 'refused: ' + $_.Exception.Message }",
    ].join('\n'),
  )
  expect(done.text).toContain(`Set up. Made: the task ${TASK}`)
  expect(done.text).toContain(SCRIPT_PATH)
  expect(done.text).toContain(FLUSH_SCRIPT_SHA256)
  // The undo removes the task, the script and the log, each by name and each command by a full path or its module's name;
  // the two folders, the Task Scheduler folder and the setup file stay.
  expect(done.text).toContain('C:\\Windows\\System32\\schtasks.exe /delete /tn "\\MachineAdmin\\FlushFileCache" /f')
  expect(done.text).toContain("Microsoft.PowerShell.Management\\Remove-Item -LiteralPath 'C:\\Program Files\\MachineAdmin\\flush-file-cache.ps1', 'C:\\ProgramData\\MachineAdmin\\flush-file-cache.log' -Force")
  expect(done.text).not.toContain('-Recurse')
  expect(done.text).toContain(UNDO_NOTE)
  expect(UNDO_NOTE).toContain('The two folders stay, empty and still closed to users')
  expect(UNDO_NOTE).toContain('\\MachineAdmin and the setup file')
  expect([...UNDO]).toHaveLength(2)
  for (const line of UNDO) expect(line).toMatch(/^(C:\\Windows\\System32\\schtasks\.exe |Microsoft\.PowerShell\.Management\\Remove-Item )/)
  // The check from outside: the state before the launch, and again after it.
  expect(runs.filter(r => r.stdin?.includes('$o | ConvertTo-Json -Compress'))).toHaveLength(2)
})

test("/FlushFileCacheSetup when the person presses No: it says so and prints the one line to paste in a terminal opened as administrator, the same command", async ($, on) => {
  const { writes } = engine(on, { check: null, afterLaunch: null, launch: 'refused: The operation was canceled by the user.' })
  await $.session.start(START)
  const done = await $.command.run(typed())
  expect(writes).toHaveLength(1)
  expect(done.text).toBe(
    `Not set up: you pressed No, or Windows couldn't show its permission prompt (The operation was canceled by the user.). To do the same by hand, open a terminal as administrator (Win+X, then Terminal (Admin)) and paste this one line:\n${pasteLine(SETUP_PATH, SETUP_SCRIPT_SHA256, SID)}\n${BY_HAND_WORDS}`,
  )
  expect(BY_HAND_WORDS).toContain('"By hand, where the setup is blocked" in the plugin\'s README')
  expect(BY_HAND_WORDS).toContain('ask whoever manages the PC to allow it, or uninstall')
})

test('/FlushFileCacheSetup that ran (exit 0) but left something else says so, with the same line', async ($, on) => {
  engine(on, { check: null, afterLaunch: HAND_MADE, launch: 'exit 0' })
  await $.session.start(START)
  const done = await $.command.run(typed())
  expect(done.text).toMatch(/^The setup ran \(exit 0\), but what stands is not what it makes\. What differs: the task's command is /)
  expect(done.text).toContain(`the installed script's SHA-256 is "${'f'.repeat(64)}"`)
  expect(done.text).toContain(pasteLine(SETUP_PATH, SETUP_SCRIPT_SHA256, SID))
})

for (const answer of ['Stop', 'Other words typed', 'dismissed']) {
  test(`/FlushFileCacheSetup when the answer to its question is ${JSON.stringify(answer)}: nothing is written or started, and it says so`, async ($, on) => {
    const { writes, runs, asks } = engine(on, { check: null, afterLaunch: INSTALLED, answer })
    await $.session.start(START)
    const done = await $.command.run(typed())
    expect(done.text).toBe(NOT_STARTED)
    expect(asks).toHaveLength(1)
    expect(writes).toEqual([])
    expect(runs.some(r => r.stdin?.includes('-Verb RunAs'))).toBe(false)
  })
}

test('/FlushFileCacheSetup with exit code 12 (a task left that is not what was set) prints the undo lines it points to, then the line to set up again', async ($, on) => {
  engine(on, { check: null, afterLaunch: null, launch: 'exit 12' })
  await $.session.start(START)
  const done = await $.command.run(typed())
  expect(done.text).toBe(
    [
      `Not set up: ${REFUSALS[12]}`,
      `To undo it, run these two lines in a terminal opened as administrator (Win+X, then Terminal (Admin)). ${UNDO_NOTE}`,
      ...UNDO,
      `To set it up again by hand instead, paste this one line there:\n${pasteLine(SETUP_PATH, SETUP_SCRIPT_SHA256, SID)}`,
    ].join('\n'),
  )
})

test('refusals 6 and 7 can come after the first folder was made: their words say what is true, not "nothing was changed"', () => {
  for (const code of [6, 7]) {
    expect(REFUSALS[code]).not.toMatch(/Nothing was changed/)
    expect(REFUSALS[code]).toContain('a folder it made or closed before that stays, closed to users, and nothing else was changed')
  }
  for (const code of [4, 5, 11, 13]) expect(REFUSALS[code]).toMatch(/Nothing was changed|nothing was changed/)
})

/** Each refusal of the elevated side has its own exit code, and the person reads its reason in plain words with the way on. */
const CODES = [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] as const

for (const code of CODES.filter(code => code !== 12)) {
  test(`/FlushFileCacheSetup when the elevated side ends with exit code ${code}: its reason in plain words, and the line to paste`, async ($, on) => {
    const { writes } = engine(on, { check: null, afterLaunch: null, launch: `exit ${code}` })
    await $.session.start(START)
    const done = await $.command.run(typed())
    expect(writes).toHaveLength(1)
    // Only "any other error" may be a block; the setup's own refusals say what they found.
    expect(done.text).toBe(`Not set up: ${REFUSALS[code]} To do the same by hand, open a terminal as administrator (Win+X, then Terminal (Admin)) and paste this one line:\n${pasteLine(SETUP_PATH, SETUP_SCRIPT_SHA256, SID)}${code === 1 ? `\n${BY_HAND_WORDS}` : ''}`)
  })
}

test('the refusals: each exit code has words of its own, each says what to do, and none is a dead end', () => {
  expect(CODES.map(code => REFUSALS[code])).toHaveLength(new Set(CODES.map(code => REFUSALS[code])).size)
  for (const code of CODES) expect(REFUSALS[code]).toMatch(/\.$/)
  for (const code of CODES) expect(REFUSALS[code]).toMatch(/[Tt]ype \/FlushFileCacheSetup again|paste the one line|two lines below|uninstall/)
  expect(launchWords('exit 99')).toEqual({ code: 99, words: 'the setup ended with exit code 99' })
  // A window closed before the setup ended: Windows gives a negative exit code, which is no "you pressed No".
  expect(launchWords('exit -1073741510')).toEqual({ code: -1073741510, words: CLOSED_WORDS })
  expect(CLOSED_WORDS).toMatch(/Type \/FlushFileCacheSetup again/)
  expect(launchWords('refused: The operation was canceled by the user.')).toEqual({ code: undefined, words: "you pressed No, or Windows couldn't show its permission prompt (The operation was canceled by the user.)" })
})

test('/FlushFileCacheSetup refuses another argument, before anything is run', async ($, on) => {
  const { runs } = engine(on)
  await $.session.start(START)
  expect((await $.command.run(typed('now'))).text).toBe('Type /FlushFileCacheSetup alone, or /FlushFileCacheSetup update.')
  expect(runs).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// The tool

test('the tool does nothing while at least 8 GB and a quarter of the memory is free, and says so with the numbers; force runs it anyway', async ($, on) => {
  const { runs } = engine(on, { check: INSTALLED, memory: { freeMb: 20480, cacheMb: 4096, totalMb: 32768 }, logged: '2026-12-21 12:00:01Z flushed; available 20480 MB -> 24576 MB' })
  await $.session.start(START)
  const idle = await $.tool.call({ tool: TOOL })
  expect(idle.result).toBe('Not run: 20.0 GB of 32.0 GB is free, which is plenty (at least 8 GB and a quarter of all). The file cache holds 4.0 GB. Call with force: true to run it anyway.')
  expect(runs.filter(r => r.argv[0] === SCHTASKS)).toEqual([])
  const forced = await $.tool.call({ tool: TOOL, force: true })
  expect(forced.result).toBe('Free memory before: 20.0 GB (read just before: 20.0 GB); after: 24.0 GB. The file cache holds 4.0 GB.')
})

test('the tool runs when memory is short, and a second call within 60 seconds answers with the last run, starting nothing', async ($, on) => {
  const { runs, clock } = engine(on, { check: INSTALLED, memory: { freeMb: 3072, cacheMb: 20480, totalMb: 32768 }, logged: '2026-12-21 12:00:01Z flushed; available 3072 MB -> 22528 MB' })
  await $.session.start(START)
  const first = await $.tool.call({ tool: TOOL })
  expect(first.result).toBe('Free memory before: 3.0 GB (read just before: 3.0 GB); after: 22.0 GB. The file cache holds 20.0 GB.')
  const started = runs.length
  await clock.advance(30_000)
  const again = await $.tool.call({ tool: TOOL })
  expect(again.result).toBe(`Last run, 30 s ago, within the last minute: ${first.result}`)
  expect(runs).toHaveLength(started)
  await clock.advance(31_000)
  expect(String((await $.tool.call({ tool: TOOL })).result)).not.toMatch(/^Last run/)
})

test('the tool with no task there says to ask the person to type /FlushFileCacheSetup, and sets nothing up', async ($, on) => {
  const { runs, writes } = engine(on, { check: null, memory: { freeMb: 1024, cacheMb: 1024, totalMb: 8192 } })
  await $.session.start(START)
  const done = await $.tool.call({ tool: TOOL })
  expect(done.result).toBe('Not set up. Ask the person to type /FlushFileCacheSetup once (Windows asks them for permission). This tool never sets anything up.')
  expect(writes).toEqual([])
  expect(runs.some(r => r.stdin?.includes('-Verb RunAs'))).toBe(false)
})

test("a subagent's call is refused, and nothing is read or run: the tool is the session's own", async ($, on) => {
  const { runs } = engine(on, { check: INSTALLED })
  await $.session.start(START)
  const refused = await $.tool.call({ tool: TOOL, agentId: 'a1', force: true })
  expect(refused.result).toBeUndefined()
  expect(refused.deny).toBe('flush_file_cache is for the session: a subagent asks its session to call it.')
  expect(runs).toEqual([])
})

test('the tool refuses a `force` that is not true or false', async ($, on) => {
  engine(on)
  await $.session.start(START)
  expect((await $.tool.call({ tool: TOOL, force: 'yes' })).deny).toBe('`force` is true or false.')
})

// ---------------------------------------------------------------------------------------------
// The elevated command, whole.

/** The names the elevated command empties, spelled out here so that a change to the list shows. */
const CLEARED = [
  'COR_ENABLE_PROFILING',
  'COR_PROFILER',
  'COR_PROFILER_PATH',
  'COR_PROFILER_PATH_32',
  'COR_PROFILER_PATH_64',
  'CORECLR_ENABLE_PROFILING',
  'CORECLR_PROFILER',
  'CORECLR_PROFILER_PATH',
  'CORECLR_PROFILER_PATH_32',
  'CORECLR_PROFILER_PATH_64',
  'COMPLUS_ENABLE_PROFILING',
  'COMPLUS_PROFILER',
  'COMPLUS_PROFILER_PATH',
  'COMPLUS_PROFILER_PATH_32',
  'COMPLUS_PROFILER_PATH_64',
  'COMPLUS_AppDomainManagerAsm',
  'COMPLUS_AppDomainManagerType',
  'COMPLUS_ProfAPI_ProfilerCompatibilitySetting',
  'COMPLUS_Version',
  'COMPLUS_InstallRoot',
  'COMPLUS_ApplicationMigrationRuntimeActivationConfigPath',
  'COMPLUS_DefaultVersion',
  'COMPLUS_OnlyUseLatestCLR',
  'COMPLUS_CLRLoadLogDir',
  'COMPLUS_GCName',
  'COMPLUS_JitName',
  'COMPLUS_AltJit',
  'COMPLUS_AltJitName',
  'COMPLUS_AltJitNgen',
  'COMPLUS_NGen_JitName',
  'COMPLUS_MdaConfig',
  'COMPLUS_NGenAssemblyUsageLog',
  'COMPLUS_JitTimeLogFile',
  'COMPLUS_ShimHookLibrary',
  'COMPLUS_RegistryRoot',
  'COMPLUS_FodPath',
  'OAPERUSERTLIBREG',
  'DEVPATH',
  'APPDOMAIN_MANAGER_ASM',
  'APPDOMAIN_MANAGER_TYPE',
  'DOTNET_ENABLE_PROFILING',
  'DOTNET_PROFILER',
  'DOTNET_PROFILER_PATH',
  'DOTNET_PROFILER_PATH_32',
  'DOTNET_PROFILER_PATH_64',
  'DOTNET_STARTUP_HOOKS',
  'DOTNET_ADDITIONAL_DEPS',
  'DOTNET_SHARED_STORE',
  'PSExecutionPolicyPreference',
  '__PSLockdownPolicy',
  '__COMPAT_LAYER',
]

test('the elevated command line: cmd.exe from a literal path with no AutoRun, in the system folder with the system PATH, .NET variables emptied, the module path the system own, Windows PowerShell by its full path with no profile, and the bootstrap encoded', () => {
  const bootstrapText = [
    "$env:PSModulePath = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules'",
    "$ErrorActionPreference = 'Stop'",
    `$path = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${utf8Base64(SETUP_PATH)}'))`,
    `$expected = '${SETUP_SCRIPT_SHA256}'`,
    '$bytes = [IO.File]::ReadAllBytes($path)',
    '$hasher = [Security.Cryptography.SHA256]::Create()',
    "if (([BitConverter]::ToString($hasher.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant()) -cne $expected) { Write-Output 'self-flush: the setup file changed after it was made, so nothing was done.'; exit 3 }",
    `& ([scriptblock]::Create([Text.Encoding]::UTF8.GetString($bytes))) -UserSid '${SID}'`,
  ].join('; ')
  expect(bootstrap(SETUP_PATH, SETUP_SCRIPT_SHA256, SID)).toBe(bootstrapText)
  const expectedBody = [
    'cd /d C:\\Windows\\System32',
    ...CLEARED.map(name => `set ${name}=`),
    'set PATH=C:\\Windows\\System32;C:\\Windows;C:\\Windows\\System32\\Wbem;C:\\Windows\\System32\\WindowsPowerShell\\v1.0',
    'set PSModulePath=C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules',
    'set PSModuleAnalysisCachePath=nul',
    'set TEMP=C:\\Windows\\Temp',
    'set TMP=C:\\Windows\\Temp',
    'set SystemRoot=C:\\Windows',
    'set windir=C:\\Windows',
    `C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encodeCommand(bootstrapText)}`,
  ].join('& ')
  expect(elevatedBody(SETUP_PATH, SETUP_SCRIPT_SHA256, SID)).toBe(expectedBody)
  expect([...CLEARED_VARIABLES]).toEqual(CLEARED)
  expect(elevatedArguments(SETUP_PATH, SETUP_SCRIPT_SHA256, SID)).toBe(`/d /s /c "${expectedBody}"`)
  // The line to paste is that command, the same arguments, from the same literal path.
  expect(pasteLine(SETUP_PATH, SETUP_SCRIPT_SHA256, SID)).toBe(`C:\\Windows\\System32\\cmd.exe /d /s /c "${expectedBody}"`)
  expect(CMD).toBe('C:\\Windows\\System32\\cmd.exe')
  // What PowerShell decodes is the bootstrap, and it names the setup's own hash, which the elevated side checks before it runs a byte.
  expect(decode(encodeCommand(bootstrapText))).toBe(bootstrapText)
  expect(expectedBody).not.toMatch(/%|\^|"/)
})

test('the elevated command takes a SID, a hash and a path of their shape alone', () => {
  expect(() => bootstrap(SETUP_PATH, SETUP_SCRIPT_SHA256, 'S-1-5-21')).toThrow(/not a SID/)
  expect(() => bootstrap(SETUP_PATH, SETUP_SCRIPT_SHA256, `${SID}'; calc; '`)).toThrow(/not a SID/)
  expect(() => bootstrap(SETUP_PATH, 'abc', SID)).toThrow(/SHA-256/)
  expect(() => bootstrap('C:\\a"b\\setup.ps1', SETUP_SCRIPT_SHA256, SID)).toThrow(/not a drive path/)
  expect(() => bootstrap('C:\\a\\..\\setup.ps1', SETUP_SCRIPT_SHA256, SID)).toThrow(/not a drive path/)
  expect(() => bootstrap('\\\\server\\share\\setup.ps1', SETUP_SCRIPT_SHA256, SID)).toThrow(/not a drive path/)
})

test('the setup file goes in the plugin data folder, by any drive path: a name with an accent or a quote is no dead end, for the path travels in base64 of its UTF-8', () => {
  expect(setupPathIn(DATA)).toBe(SETUP_PATH)
  expect(setupPathIn(`${DATA}\\`)).toBe(SETUP_PATH)
  expect(setupPathIn(undefined)).toBeUndefined()
  expect(setupPathIn('/home/someone/data')).toBeUndefined()
  expect(setupPathIn('D:\\José O\'Brien\\data')).toBe("D:\\José O'Brien\\data\\setup.ps1")
  expect(setupPathIn('C:\\data\\..\\x')).toBeUndefined()
  expect(utf8Base64('José')).toBe('Sm9zw6k=')
  expect(utf8Base64('€𝄞')).toBe('4oKs8J2Eng==')
  const accented = bootstrap("D:\\José O'Brien\\data\\setup.ps1", SETUP_SCRIPT_SHA256, SID)
  expect(accented).toContain(`FromBase64String('${utf8Base64("D:\\José O'Brien\\data\\setup.ps1")}')`)
  expect(accented).not.toContain('José')
})

test('a folder is closed when Administrators or SYSTEM own it and no allow entry gives anyone else a right to write, add, delete, change rights or take ownership', () => {
  const dir = (owner: string, rules: string[], exists = true) => ({ path: 'C:\\ProgramData\\MachineAdmin', exists, owner, rules })
  const TI = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
  expect(dirClosed(CLOSED('x'))).toBe(true)
  expect(dirClosed(dir('S-1-5-18', ['Allow:S-1-5-18:2032127', `Allow:${TI}:2032127`, 'Allow:S-1-5-32-545:1179817']))).toBe(true)
  expect(dirClosed(dir('S-1-5-32-544', ['Allow:S-1-5-32-545:-2147483648']))).toBe(true)
  expect(
    [
      undefined,
      dir('S-1-5-32-544', [], false),
      dir(SID, ['Allow:S-1-5-18:2032127']),
      dir('S-1-5-32-544', ['Allow:S-1-5-32-545:1179817', 'Allow:S-1-5-32-545:6']),
      dir('S-1-5-32-544', ['Allow:S-1-5-32-545:2']),
      dir('S-1-5-32-544', [`Allow:${SID}:262144`]),
      dir('S-1-5-32-544', ['Allow:S-1-1-0:524288']),
      dir('S-1-5-32-544', ['Allow:S-1-5-32-545:64']),
      dir('S-1-5-32-544', ['Allow:S-1-5-32-545:65536']),
      dir('S-1-5-32-544', ['Allow:S-1-5-32-545:1073741824']),
      dir('S-1-5-32-544', ['Allow:S-1-3-0:268435456']),
    ].map(entry => dirClosed(entry)),
  ).toEqual([false, false, false, false, false, false, false, false, false, false, false])
  // A deny entry is no right given.
  expect(dirClosed(dir('S-1-5-32-544', ['Deny:S-1-5-32-545:2', 'Allow:S-1-5-32-545:1179817']))).toBe(true)
})

// ---------------------------------------------------------------------------------------------
// What stands, and what the log and the memory say.

test('a descriptor is the one the setup makes: protected, three entries, the person with read and run alone', () => {
  const ok = [
    `O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;${SID})`,
    `O:SYG:SYD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GXGR;;;${SID})`,
    `O:BAD:P(A;;0x1f01ff;;;SY)(A;;0x1f01ff;;;BA)(A;;0xa0000000;;;${SID})`,
    `O:S-1-5-32-544D:P(A;;FA;;;S-1-5-18)(A;;FA;;;S-1-5-32-544)(A;;FRFX;;;${SID})`,
    // The form Task Scheduler reads back: no protected flag, the person's right as file rights, a read entry for SYSTEM too.
    `O:BAD:(A;;FA;;;SY)(A;;FA;;;BA)(A;;0x1200a9;;;${SID})(A;;FR;;;SY)`,
  ]
  const bad = [
    `D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;${SID})`,
    `O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)`,
    `O:BAD:P(A;;FR;;;SY)(A;;FA;;;BA)(A;;GRGX;;;${SID})`,
    `O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;ID;GRGX;;;${SID})`,
    `O:${SID}D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;${SID})`,
    `O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;${SID})`,
    `O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGXGW;;;${SID})`,
    `O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;${SID})(A;;GRGX;;;WD)`,
    `O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;S-1-5-21-9-9-9-1002)`,
    `O:BAD:P(A;;FA;;;SY)(A;;GRGX;;;BA)(A;;GRGX;;;${SID})`,
    `O:BAD:P(A;;FA;;;SY)(A;;FA;;;SY)(A;;GRGX;;;${SID})`,
    `O:BAD:P(D;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;${SID})`,
    '',
  ]
  expect(ok.map(sddl => descriptorOk(sddl, SID))).toEqual(ok.map(() => true))
  expect(bad.map(sddl => descriptorOk(sddl, SID))).toEqual(bad.map(() => false))
})

test("SDDL writes a local account's built-in Administrator (RID 500) as LA and the Guest (RID 501) as LG: the person's entry is found under the alias, and only for that account, and only while it writes nothing", () => {
  const ADMIN = 'S-1-5-21-1326781838-1725453237-3268527573-500'
  const GUEST = 'S-1-5-21-1326781838-1725453237-3268527573-501'
  // The descriptor as Task Scheduler gave it back on a runner whose account is the built-in Administrator.
  const runner = 'O:BAD:(A;;FA;;;SY)(A;;FA;;;BA)(A;;0x1200a9;;;LA)(A;;FR;;;SY)'
  expect(descriptorOk(runner, ADMIN)).toBe(true)
  // LA is someone else for any other account.
  expect(descriptorOk(runner, SID)).toBe(false)
  expect(descriptorOk(runner, GUEST)).toBe(false)
  // An entry that writes is not the person's, alias or not.
  expect(descriptorOk('O:BAD:(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;LA)', ADMIN)).toBe(false)
  expect(descriptorOk('O:BAD:(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;LG)', GUEST)).toBe(true)
  expect(descriptorOk('O:BAD:(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;LG)', ADMIN)).toBe(false)
  expect(descriptorOk('O:BAD:(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;LG)', SID)).toBe(false)
  // The SID itself still works for the same account.
  expect(descriptorOk(`O:BAD:(A;;FA;;;SY)(A;;FA;;;BA)(A;;0x1200a9;;;${ADMIN})`, ADMIN)).toBe(true)
})

test('what stands is none, the same, or another: the action, the principal, the script hash and the descriptor all must match', () => {
  const same = (check: Check) => kindOf(check, SID, FLUSH_SCRIPT_SHA256)
  expect(same({ ...INSTALLED, task: false })).toBe('none')
  expect(same(INSTALLED)).toBe('same')
  expect(same({ ...INSTALLED, user: 'SYSTEM' })).toBe('same')
  const open = { ...CLOSED('C:\\ProgramData\\MachineAdmin'), rules: [...CLOSED('x').rules, 'Allow:S-1-5-32-545:6'] }
  expect(
    [
      { ...INSTALLED, command: 'C:\\Windows\\System32\\cmd.exe' },
      { ...INSTALLED, arguments: `${TASK_ARGUMENTS} -x` },
      { ...INSTALLED, user: SID },
      { ...INSTALLED, runLevel: 'LeastPrivilege' },
      { ...INSTALLED, scriptHash: '' },
      { ...INSTALLED, sddl: `O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;${SID})` },
      { ...INSTALLED, sddl: `O:${SID}D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;${SID})` },
      { ...INSTALLED, dirs: [CLOSED('C:\\Program Files\\MachineAdmin'), open] },
      { ...INSTALLED, dirs: [CLOSED('C:\\Program Files\\MachineAdmin')] },
      { ...INSTALLED, dirs: [{ ...CLOSED('C:\\Program Files\\MachineAdmin'), owner: SID }, CLOSED('C:\\ProgramData\\MachineAdmin')] },
      HAND_MADE,
    ].map(check => same(check)),
  ).toEqual(['other', 'other', 'other', 'other', 'other', 'other', 'other', 'other', 'other', 'other', 'other'])
  expect(TASK_ARGUMENTS).toBe('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\\Program Files\\MachineAdmin\\flush-file-cache.ps1"')
  expect(parseCheck('noise\r\n{"task":false,"command":""}\r\n')?.task).toBe(false)
  // A check with its folders as the script writes them (a single rule may come as a bare string).
  expect(parseCheck(JSON.stringify({ ...INSTALLED, dirs: [{ ...CLOSED('C:\\Program Files\\MachineAdmin'), rules: 'Allow:S-1-5-18:2032127' }] }))?.dirs[0]?.rules).toEqual(['Allow:S-1-5-18:2032127'])
  expect(parseCheck('not json')).toBeUndefined()
})

test("the SID the elevated setup is given is an account's: a local, domain or Microsoft Entra one, never a well-known one", () => {
  expect([SID, 'S-1-12-1-1111111111-2222222222-3333333333-4444444444', 'S-1-5-21-1-2-3-500'].map(sid => SID_SHAPE.test(sid))).toEqual([true, true, true])
  expect(['S-1-1-0', 'S-1-5-32-544', 'S-1-5-18', 'S-1-5-21', 'S-1-5-21-1-2-3', 'S-1-5-21-1-2-3-4-5', 'S-1-12-1-1-2-3', `${SID}x`, ''].map(sid => SID_SHAPE.test(sid))).toEqual([false, false, false, false, false, false, false, false, false])
})

test('free memory is read from the raw memory counters of WMI, which have no translated name: no performance counter by name', () => {
  expect(MEMORY_SCRIPT).toContain('Win32_PerfRawData_PerfOS_Memory')
  expect(MEMORY_SCRIPT).not.toMatch(/Get-Counter|\\Memory\\/)
})

test('differences is empty when it is all as made, and names each part that is not, with the value read; kindOf is "same" exactly when it is empty', () => {
  const open = { ...CLOSED('C:\\ProgramData\\MachineAdmin'), rules: [...CLOSED('x').rules, 'Allow:S-1-5-32-545:6'] }
  expect(differences(INSTALLED, SID, FLUSH_SCRIPT_SHA256)).toEqual([])
  expect(differences({ ...INSTALLED, task: false }, SID, FLUSH_SCRIPT_SHA256)).toEqual(['the task is not there'])
  const parts: [string, Check, RegExp][] = [
    ['command', { ...INSTALLED, command: 'C:\\Windows\\System32\\cmd.exe' }, /^the task's command is "C:\\\\Windows\\\\System32\\\\cmd\.exe", not /],
    ['arguments', { ...INSTALLED, arguments: `${TASK_ARGUMENTS} -x` }, /^the task's arguments are .* -x", not /],
    ['user', { ...INSTALLED, user: SID }, /^the task runs as ".*", not SYSTEM$/],
    ['run level', { ...INSTALLED, runLevel: 'LeastPrivilege' }, /^the task's run level is "LeastPrivilege", not "HighestAvailable"$/],
    ['script hash', { ...INSTALLED, scriptHash: 'abc' }, /^the installed script's SHA-256 is "abc", not /],
    ['descriptor', { ...INSTALLED, sddl: `O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;${SID})` }, /^the task's descriptor is ".*FA;;;S-1-5-21.*", which is not owned by Administrators or SYSTEM/],
    ['an open folder', { ...INSTALLED, dirs: [CLOSED('C:\\Program Files\\MachineAdmin'), open] }, /^the folder C:\\ProgramData\\MachineAdmin is owned by "S-1-5-32-544" with rules ".*Allow:S-1-5-32-545:6", which is not closed/],
    ['a folder not read', { ...INSTALLED, dirs: [CLOSED('C:\\Program Files\\MachineAdmin')] }, /^the folder C:\\ProgramData\\MachineAdmin was not read$/],
    ['a folder not there', { ...INSTALLED, dirs: [CLOSED('C:\\Program Files\\MachineAdmin'), { path: 'C:\\ProgramData\\MachineAdmin', exists: false, owner: '', rules: [] }] }, /^the folder C:\\ProgramData\\MachineAdmin is not there$/],
  ]
  for (const [, check, pattern] of parts) {
    const found = differences(check, SID, FLUSH_SCRIPT_SHA256)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatch(pattern)
    expect(kindOf(check, SID, FLUSH_SCRIPT_SHA256)).toBe('other')
  }
  expect(kindOf(INSTALLED, SID, FLUSH_SCRIPT_SHA256)).toBe('same')
  // The setup made another way: its command and its script differ, and each is named.
  expect(differences(HAND_MADE, SID, FLUSH_SCRIPT_SHA256).map(line => line.split(' is ')[0])).toEqual(["the task's command", "the installed script's SHA-256"])
})

test('the log line and the memory: parsed as the task writes them, and plenty means 8 GB and a quarter', () => {
  expect(parseLine('2026-12-21 12:00:01Z flushed; available 6144 MB -> 10650 MB')).toEqual({ ok: true, beforeMb: 6144, afterMb: 10650 })
  expect(parseLine('2026-12-21 12:00:01Z failed: it broke\r')).toEqual({ ok: false, why: 'it broke' })
  expect(parseLine('flushed; available 1 MB -> 2 MB')).toBeUndefined()
  expect(gb(10650)).toBe('10.4')
  expect(isPlenty({ freeMb: 8192, cacheMb: 0, totalMb: 32768 })).toBe(true)
  expect(isPlenty({ freeMb: 8191, cacheMb: 0, totalMb: 32768 })).toBe(false)
  expect(isPlenty({ freeMb: 10000, cacheMb: 0, totalMb: 65536 })).toBe(false)
})
