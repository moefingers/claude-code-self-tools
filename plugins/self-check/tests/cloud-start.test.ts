// The shared `claude --cloud` start check (hooks/cloud-start.ts, #126) on a stand-in engine: what it runs, the words it
// takes, and that anything else acts as today.
//
// Canonical copy: shared/tests/cloud-start.test.ts. It is copied, identical, to the plugins named on the next
// line, each at tests/cloud-start.test.ts; `node scripts/sync-shared.mjs` writes them. Edit this copy only.
// Copies: self-check, self-desktop, self-reload, self-remote-control, self-restart, self-secret, self-switch, self-update, self-wake
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'
import { CLOUD_START_BOOTSTRAP, CLOUD_START_MS, CLOUD_START_SCRIPT, cloudStart, configureCloudStart, encodeCommand, isCloudStart, readCloudStart, unlessCloudStart } from '../hooks/cloud-start'

type Run = { argv: readonly string[]; stdin: unknown; timeoutMs: unknown }

/** A stand-in for the engine: SystemRoot as given, and a run that answers as given (or rejects). */
function stand(systemRoot: string | undefined, answer: { exitCode: number; stdout: string } | 'rejects' | 'refused-env') {
  const runs: Run[] = []
  const engine = {
    env: {
      get: async (name: string) => {
        if (answer === 'refused-env') throw new Error('refused')
        return name === 'SystemRoot' ? systemRoot : undefined
      },
    },
    process: {
      run: async (argv: readonly string[], init?: { stdin?: unknown; timeoutMs?: unknown }) => {
        runs.push({ argv, stdin: init?.stdin, timeoutMs: init?.timeoutMs })
        if (answer === 'rejects' || answer === 'refused-env') throw new Error('the command was refused')
        return { ...answer, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
      },
    },
  }
  return { $: engine as unknown as EngineInterface, runs }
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
  const cases: Array<[string, string | undefined, Parameters<typeof stand>[1]]> = [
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

test('the script answers one word and never writes the command line out', () => {
  expect([readCloudStart('cloud'), readCloudStart('session\n'), readCloudStart(' unknown \r\n'), readCloudStart(undefined), readCloudStart('cloud session')]).toEqual(['cloud', 'session', 'unknown', 'unknown', 'unknown'])
  const writes = CLOUD_START_SCRIPT.match(/\[Console\]::Out\.WriteLine\([^)]*\)/g) ?? []
  expect([...new Set(writes)].sort()).toEqual(["[Console]::Out.WriteLine('cloud')", "[Console]::Out.WriteLine('session')", "[Console]::Out.WriteLine('unknown')"])
  expect(CLOUD_START_SCRIPT).not.toMatch(/Write-(Host|Output)|Out-File|Set-Content/)
})
