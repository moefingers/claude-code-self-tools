// The shared `claude --cloud` start check (hooks/cloud-start.ts, #126) on a stand-in engine: what it runs, the words it
// takes, that anything else acts as today, its own bound, and the one answer the plugins of a process share.
//
// Canonical copy: shared/tests/cloud-start.test.ts. It is copied, identical, to the plugins named on the next
// line, each at tests/cloud-start.test.ts; `node scripts/sync-shared.mjs` writes them. Edit this copy only.
// Copies: self-check, self-desktop, self-reload, self-remote-control, self-restart, self-secret, self-switch, self-update, self-wake
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'
import {
  CLAIM_MS,
  CLOUD_START_BOOTSTRAP,
  CLOUD_START_MS,
  CLOUD_START_SCRIPT,
  cloudStart,
  configureCloudStart,
  encodeCommand,
  GET_CLOUD_WORD,
  isCloudStart,
  pendingValue,
  readCloudStart,
  readShared,
  SHARED_POLL_MS,
  startCloudStart,
  unlessCloudStart,
  wordValue,
} from '../hooks/cloud-start'

/** This process's session id, and another's (a process that started this one, whose variable was inherited). */
const ID = '00000000-0000-4000-a000-0000000000c1'
const OTHER = '00000000-0000-4000-a000-0000000000c2'
/** This claude process's id (CLAUDE_PID), and another process's. */
const PID = '4242'
const OTHER_PID = '4343'
const SHARED = 'CLAUDE_SELF_TOOLS_CLOUD_START'

type Run = { argv: readonly string[]; stdin: unknown; timeoutMs: unknown }
type Answer = { exitCode: number; stdout: string } | 'rejects' | 'refused-env' | 'hangs'

/** Lets every promise ready now run. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve()
}

/** A clock in memory: its timers fire only when the test moves it. */
function clockOf(start = 1_000_000) {
  let time = start
  const timers: Array<{ at: number; fn: () => void; live: boolean }> = []
  const clock = {
    now: async () => time,
    after: (ms: number, fn: () => void) => {
      const timer = { at: time + ms, fn, live: true }
      timers.push(timer)
      return { cancel: () => void (timer.live = false) }
    },
  }
  /** Moves the clock on, firing each live timer due on the way, in order. */
  const advance = async (ms: number): Promise<void> => {
    const until = time + ms
    for (;;) {
      await flush()
      const due = timers.filter(t => t.live && t.at <= until).sort((a, b) => a.at - b.at)[0]
      if (due === undefined) break
      time = due.at
      due.live = false
      due.fn()
    }
    time = until
    await flush()
  }
  return { clock, advance, now: () => time }
}

/**
 * A stand-in for the engine: SystemRoot as given, and a run that answers as given (rejects, or never settles). With
 * `id`, the session's id; with `pid`, the claude process's id as `$.process.hookEnv()` gives it (CLAUDE_PID); with
 * `env`, a process environment the stand-in reads and writes (`set`: each write of it refused with `{ deny }`, or
 * failing; `afterSet`: what happens right after each write, as another plugin's write landing then); with `clock`, a
 * clock.
 */
function stand(
  systemRoot: string | undefined,
  answer: Answer,
  more: {
    id?: string
    pid?: string
    env?: Map<string, string>
    set?: 'denies' | 'throws'
    afterSet?: () => void
    clock?: ReturnType<typeof clockOf>['clock']
  } = {},
) {
  const runs: Run[] = []
  const env = more.env ?? new Map<string, string>()
  if (systemRoot !== undefined) env.set('SystemRoot', systemRoot)
  const engine = {
    env: {
      get: async (name: string) => {
        if (answer === 'refused-env') throw new Error('refused')
        return env.get(name)
      },
      set: async (name: string, value: string | undefined) => {
        if (more.env === undefined || more.set === 'throws') throw new Error('no environment to write in this test')
        if (more.set === 'denies') return { deny: 'a policy holds this variable' }
        if (value === undefined) env.delete(name)
        else env.set(name, value)
        more.afterSet?.()
        return {}
      },
    },
    process: {
      run: async (argv: readonly string[], init?: { stdin?: unknown; timeoutMs?: unknown }) => {
        runs.push({ argv, stdin: init?.stdin, timeoutMs: init?.timeoutMs })
        if (answer === 'hangs') return new Promise<never>(() => undefined)
        if (answer === 'rejects' || answer === 'refused-env') throw new Error('the command was refused')
        return { ...answer, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
      },
      hookEnv: async () => {
        if (more.pid === undefined) throw new Error("the plugin's data folder couldn't be made")
        return { CLAUDE_PID: more.pid }
      },
    },
    ...(more.id === undefined ? {} : { session: { id: async () => more.id } }),
    ...(more.clock === undefined ? {} : { clock: more.clock }),
  }
  return { $: engine as unknown as EngineInterface, runs, env }
}

const ran = (stdout: string, exitCode = 0) => ({ exitCode, stdout })

test('the check runs one fixed script in Windows PowerShell by its known path, from standard input, once per load', async () => {
  configureCloudStart()
  const { $, runs } = stand('C:\\Windows', ran('session\r\n'))
  expect(await cloudStart($)).toBe('session')
  expect(await isCloudStart($)).toBe(false)
  expect(await cloudStart($)).toBe('session')
  expect(runs).toEqual([
    {
      argv: ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand(CLOUD_START_BOOTSTRAP)],
      stdin: CLOUD_START_SCRIPT,
      timeoutMs: CLOUD_START_MS,
    },
  ])
  // A new load asks again.
  configureCloudStart()
  expect(await cloudStart($)).toBe('session')
  expect(runs).toHaveLength(2)
})

test('`cloud` is a `claude --cloud` start, and unlessCloudStart skips its work there', async () => {
  configureCloudStart()
  const { $ } = stand('C:\\Windows\\', ran('cloud\r\n'))
  expect(await isCloudStart($)).toBe(true)
  let done = 0
  await unlessCloudStart($, async () => void (done += 1))
  expect(done).toBe(0)
})

test('it fails safe: every answer but `cloud` acts as today, and so does a run that fails or a machine with no Windows folder', async () => {
  const cases: Array<[string, string | undefined, Answer]> = [
    ['session', 'C:\\Windows', ran('session\r\n')],
    ['the command line unread', 'C:\\Windows', ran('unknown\r\n')],
    ['an exit other than 0', 'C:\\Windows', ran('cloud\r\n', 1)],
    ['two lines', 'C:\\Windows', ran('cloud\r\nsession\r\n')],
    ['another word', 'C:\\Windows', ran('Cloud\r\n')],
    ['nothing written', 'C:\\Windows', ran('')],
    ['a run that rejects (refused, timed out)', 'C:\\Windows', 'rejects'],
    ['no SystemRoot (off Windows)', undefined, ran('cloud\r\n')],
    ['a SystemRoot that is no plain folder', 'C:\\Windows\\..\\x', ran('cloud\r\n')],
    ['the environment unread', 'C:\\Windows', 'refused-env'],
  ]
  const got: string[] = []
  for (const [name, root, answer] of cases) {
    configureCloudStart()
    const { $ } = stand(root, answer)
    let done = 0
    await unlessCloudStart($, async () => void (done += 1))
    got.push(`${name}: ${await isCloudStart($) ? 'skipped' : 'acts'} ${done}`)
  }
  expect(got).toEqual(cases.map(([name]) => `${name}: acts 1`))
})

test('its own bound: a run that never settles reads unknown CLOUD_START_MS later, by the engine\'s clock, and the gated work then runs', async () => {
  configureCloudStart()
  const time = clockOf()
  const { $, runs } = stand('C:\\Windows', 'hangs', { clock: time.clock })
  let done = 0
  const gated = unlessCloudStart($, async () => void (done += 1))
  await time.advance(CLOUD_START_MS - 1)
  expect(done).toBe(0)
  await time.advance(1)
  await gated
  expect(done).toBe(1)
  expect(await cloudStart($)).toBe('unknown')
  expect(runs).toHaveLength(1)
})

test('one answer per process: the first load claims and runs it, and shares it under the session id and the claude process id; the next load reads it and runs nothing', async () => {
  configureCloudStart()
  const time = clockOf()
  const env = new Map<string, string>()
  const first = stand('C:\\Windows', ran('cloud\r\n'), { id: ID, pid: PID, env, clock: time.clock })
  expect(await cloudStart(first.$)).toBe('cloud')
  expect(first.runs).toHaveLength(1)
  expect(env.get(SHARED)).toBe(wordValue(ID, PID, 'cloud'))
  expect(env.get(SHARED)).toBe(`${ID} ${PID} cloud`)
  // Another plugin's load in the same process: the same environment, the same session and process.
  configureCloudStart()
  const second = stand('C:\\Windows', ran('session\r\n'), { id: ID, pid: PID, env, clock: time.clock })
  expect(await cloudStart(second.$)).toBe('cloud')
  expect(second.runs).toEqual([])
})

test('a value whoever started the process set is no answer: the right session id under another process id, one with no process id, another session id; each ignored, and the check runs', async () => {
  const seeded = [
    ['the session id named ahead of time, another process id', wordValue(ID, OTHER_PID, 'cloud')],
    ['the session id, no process id', `${ID} cloud`],
    ['another session id (an inherited variable)', wordValue(OTHER, PID, 'cloud')],
    ['a pending claim of another process', pendingValue(ID, OTHER_PID, 1_000_000, 'other')],
  ] as const
  const got: string[] = []
  for (const [name, value] of seeded) {
    configureCloudStart()
    const time = clockOf()
    const env = new Map<string, string>([[SHARED, value]])
    const { $, runs } = stand('C:\\Windows', ran('session\r\n'), { id: ID, pid: PID, env, clock: time.clock })
    got.push(`${name}: ${await cloudStart($)}, ${runs.length} run, left ${env.get(SHARED) === wordValue(ID, PID, 'session') ? 'its own' : 'another'}`)
  }
  expect(got).toEqual(seeded.map(([name]) => `${name}: session, 1 run, left its own`))
})

test("where the claude process's id can't be read, nothing is shared: each load asks for itself and writes nothing", async () => {
  configureCloudStart()
  const time = clockOf()
  const env = new Map<string, string>([[SHARED, `${ID} cloud`]])
  const first = stand('C:\\Windows', ran('session\r\n'), { id: ID, env, clock: time.clock })
  expect(await cloudStart(first.$)).toBe('session')
  configureCloudStart()
  const second = stand('C:\\Windows', ran('session\r\n'), { id: ID, env, clock: time.clock })
  expect(await cloudStart(second.$)).toBe('session')
  expect([first.runs.length, second.runs.length]).toEqual([1, 1])
  expect(env.get(SHARED)).toBe(`${ID} cloud`)
})

test("a load that finds another plugin's pending check waits for its word, read every SHARED_POLL_MS, and runs nothing", async () => {
  configureCloudStart()
  const time = clockOf()
  const env = new Map<string, string>([[SHARED, pendingValue(ID, PID, time.now(), 'owner')]])
  const { $, runs } = stand('C:\\Windows', ran('session\r\n'), { id: ID, pid: PID, env, clock: time.clock })
  let answered: string | undefined
  void cloudStart($).then(word => (answered = word))
  await time.advance(SHARED_POLL_MS)
  expect(answered).toBeUndefined()
  env.set(SHARED, wordValue(ID, PID, 'cloud'))
  await time.advance(SHARED_POLL_MS)
  expect(answered).toBe('cloud')
  expect(runs).toEqual([])
})

test("two claims at once: the last one written stands; the load whose claim was written over waits for the other's word, and runs nothing", async () => {
  configureCloudStart()
  const time = clockOf()
  const env = new Map<string, string>()
  let isRaced = false
  const { $, runs } = stand('C:\\Windows', ran('session\r\n'), {
    id: ID,
    pid: PID,
    env,
    clock: time.clock,
    // Another plugin's claim lands right after this load's, before this load reads its own back.
    afterSet: () => {
      if (isRaced) return
      isRaced = true
      env.set(SHARED, pendingValue(ID, PID, time.now(), 'winner'))
    },
  })
  let answered: string | undefined
  void cloudStart($).then(word => (answered = word))
  await time.advance(SHARED_POLL_MS)
  expect(isRaced).toBe(true)
  expect(answered).toBeUndefined()
  expect(readShared(env.get(SHARED), ID, PID)).toEqual({ at: 1_000_000, token: 'winner' })
  // The winner's word lands; the waiting load takes it at its next read.
  env.set(SHARED, wordValue(ID, PID, 'cloud'))
  await time.advance(SHARED_POLL_MS)
  expect(answered).toBe('cloud')
  expect(runs).toEqual([])
})

test('an environment that refuses the write, or fails it, with the session id and the process id read: the load runs its own check, and nothing is written', async () => {
  const got: string[] = []
  for (const set of ['denies', 'throws'] as const) {
    configureCloudStart()
    const time = clockOf()
    const env = new Map<string, string>()
    const { $, runs } = stand('C:\\Windows', ran('cloud\r\n'), { id: ID, pid: PID, env, set, clock: time.clock })
    got.push(`${set}: ${await cloudStart($)}, ${runs.length} run, ${env.has(SHARED) ? 'written' : 'nothing written'}`)
  }
  expect(got).toEqual(['denies: cloud, 1 run, nothing written', 'throws: cloud, 1 run, nothing written'])
})

test('a pending check whose word never comes reads unknown CLOUD_START_MS later; one CLOUD_START_MS old already is taken over', async () => {
  configureCloudStart()
  const time = clockOf()
  const env = new Map<string, string>([[SHARED, pendingValue(ID, PID, time.now(), 'owner')]])
  const waiting = stand('C:\\Windows', ran('session\r\n'), { id: ID, pid: PID, env, clock: time.clock })
  let answered: string | undefined
  void cloudStart(waiting.$).then(word => (answered = word))
  await time.advance(CLOUD_START_MS)
  expect(answered).toBe('unknown')
  expect(waiting.runs).toEqual([])
  // The next load: the claim is that old now, its plugin gone mid-check; this load claims it and asks.
  configureCloudStart()
  const next = stand('C:\\Windows', ran('session\r\n'), { id: ID, pid: PID, env, clock: time.clock })
  expect(await cloudStart(next.$)).toBe('session')
  expect(next.runs).toHaveLength(1)
  expect(env.get(SHARED)).toBe(wordValue(ID, PID, 'session'))
})

test('startCloudStart waits for the claim alone, never the run: the pending claim is the process\'s at once, and its word lands later', async () => {
  configureCloudStart()
  const time = clockOf()
  const env = new Map<string, string>()
  const { $, runs } = stand('C:\\Windows', 'hangs', { id: ID, pid: PID, env, clock: time.clock })
  let started = false
  void startCloudStart($).then(() => (started = true))
  await time.advance(0)
  expect(started).toBe(true)
  expect(runs).toHaveLength(1)
  expect(readShared(env.get(SHARED), ID, PID)).toEqual({ at: time.now(), token: expect.stringMatching(/^[0-9a-z]+$/) })
  expect(CLAIM_MS).toBeLessThan(CLOUD_START_MS)
})

test("the shared value: a word or a pending claim under this session id and this claude process's id; anything else is none", () => {
  expect([
    readShared(`${ID} ${PID} cloud`, ID, PID),
    readShared(`${ID} ${PID} session`, ID, PID),
    readShared(`${ID} ${PID} unknown`, ID, PID),
    readShared(pendingValue(ID, PID, 36, 'abc'), ID, PID),
    readShared(`${ID} ${OTHER_PID} cloud`, ID, PID),
    readShared(`${ID} cloud`, ID, PID),
    readShared(`${OTHER} ${PID} cloud`, ID, PID),
    readShared(`${ID} ${PID} Cloud`, ID, PID),
    readShared(`${ID} ${PID} cloud extra`, ID, PID),
    readShared(`${ID} 0${PID} cloud`, ID, PID),
    readShared(undefined, ID, PID),
  ]).toEqual(['cloud', 'session', 'unknown', { at: 36, token: 'abc' }, undefined, undefined, undefined, undefined, undefined, undefined, undefined])
})

test('the script answers one word and never writes a command line out', () => {
  expect([readCloudStart('cloud'), readCloudStart('session\n'), readCloudStart(' unknown \r\n'), readCloudStart(undefined), readCloudStart('cloud session')]).toEqual(['cloud', 'session', 'unknown', 'unknown', 'unknown'])
  const writes = CLOUD_START_SCRIPT.match(/\[Console\]::Out\.WriteLine\(.*\)/g) ?? []
  expect([...new Set(writes)].sort()).toEqual(["[Console]::Out.WriteLine('unknown')", '[Console]::Out.WriteLine((Get-CloudWord "$($near.CommandLine)" "$($top.CommandLine)"))'])
  // Get-CloudWord returns one of the three words, and nothing else.
  expect(GET_CLOUD_WORD.join('\n').match(/return '[^']*'/g)).toEqual(["return 'cloud'", "return 'unknown'", "return 'session'"])
  expect(CLOUD_START_SCRIPT).not.toMatch(/Write-(Host|Output)|Out-File|Set-Content/)
})
