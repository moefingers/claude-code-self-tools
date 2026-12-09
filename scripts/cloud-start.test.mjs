// The shared `claude --cloud` start check (shared/hooks/cloud-start.ts, #126): its bootstrap and module path are the
// machine code's, word for word; its copies go to the plugins whose start it guards; and, on Windows, its script run
// for real in Windows PowerShell 5.1: the argument splitting over a table of command lines, compared whole, and the
// whole script under the stub claude.exe (scripts/stub.mjs) started with a table of arguments, as Claude Code runs a
// plugin's script. Run with `node --test "scripts/*.test.mjs"`.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { compileStub, stubWork, underStub, WINDOWS_POWERSHELL, withoutClaude } from './stub.mjs'
import { copies, ROOT } from './sync-shared.mjs'

const machine = await import(pathToFileURL(join(ROOT, 'shared', 'hooks', 'machine.ts')).href)
const cloud = await import(pathToFileURL(join(ROOT, 'shared', 'hooks', 'cloud-start.ts')).href)
const isWindows = process.platform === 'win32'

let work
let stub

before(() => {
  if (!isWindows) return
  work = stubWork('cloud-start-test-')
  stub = compileStub(work)
})

after(() => {
  if (work !== undefined) rmSync(work, { recursive: true, force: true })
})

test("the check runs as the machine code's scripts run: its bootstrap, its encoding and its module path, word for word", () => {
  assert.equal(cloud.CLOUD_START_BOOTSTRAP, machine.STDIN_BOOTSTRAP)
  for (const text of [cloud.CLOUD_START_BOOTSTRAP, cloud.CLOUD_START_SCRIPT, 'é ünïcode \u2019 x']) assert.equal(cloud.encodeCommand(text), machine.encodeCommand(text))
  assert.ok(cloud.CLOUD_START_SCRIPT.includes(machine.PSMODULEPATH_RESET), "the script sets Windows PowerShell's own module path first")
})

test('the check, and its tests, go to the plugins whose start it guards', () => {
  const to = copies()
    .filter(c => c.file === 'hooks/cloud-start.ts')
    .map(c => c.plugin)
    .sort()
  assert.deepEqual(to, ['self-check', 'self-desktop', 'self-reload', 'self-remote-control', 'self-restart', 'self-secret', 'self-switch', 'self-update', 'self-wake'])
  const tests = copies()
    .filter(c => c.file === 'tests/cloud-start.test.ts')
    .map(c => c.plugin)
    .sort()
  assert.deepEqual(tests, to)
})

/** Each command line, the arguments it splits into after the program's name, and whether it is a `--cloud` start. */
const LINES = [
  [String.raw`claude --cloud`, ['--cloud'], true],
  [String.raw`claude.exe --cloud "build the thing, then stop"`, ['--cloud', 'build the thing, then stop'], true],
  [String.raw`"C:\path to\claude.exe" --resume 00000000-0000-4000-a000-000000000001`, ['--resume', '00000000-0000-4000-a000-000000000001'], false],
  [String.raw`"C:\path to\claude.exe" -p --cloud session_x`, ['-p', '--cloud', 'session_x'], true],
  [String.raw`claude "--cloud"`, ['--cloud'], true],
  [String.raw`claude --cloud=env_1`, ['--cloud=env_1'], true],
  ['claude\t--cloud', ['--cloud'], true],
  [String.raw`claude -p "say --cloud now"`, ['-p', 'say --cloud now'], false],
  [String.raw`claude -p "a \"quoted\" --cloud"`, ['-p', 'a "quoted" --cloud'], false],
  [String.raw`claude \"--cloud\"`, ['"--cloud"'], false],
  [String.raw`claude -- --cloud`, ['--', '--cloud'], false],
  [String.raw`claude --cloudy --CLOUD -cloud`, ['--cloudy', '--CLOUD', '-cloud'], false],
  [String.raw`claude a\\b c\\\\"d e" f\\\"g`, [String.raw`a\\b`, String.raw`c\\d e`, String.raw`f\"g`], false],
  [String.raw`claude "" x "a""b" --cloud`, ['', 'x', 'a"b', '--cloud'], true],
  [String.raw`claude "a""b --cloud"`, ['a"b --cloud'], false],
  [String.raw`claude`, [], false],
  // The known limit: an option whose value is exactly `--cloud` reads as the flag (the split knows no option's arity).
  [String.raw`claude --append-system-prompt --cloud`, ['--append-system-prompt', '--cloud'], true],
]

/** The nearest claude.exe's command line and the top of its run's, and the word for them. */
const PAIRS = [
  ['claude --resume x', 'claude --resume x', 'session'],
  ['claude --cloud', 'claude --resume x', 'cloud'],
  ['claude -p x', 'claude --cloud "a brief"', 'cloud'],
  ['', 'claude --resume x', 'unknown'],
  ['claude --resume x', '', 'unknown'],
  ['', 'claude --cloud', 'cloud'],
  ['', '', 'unknown'],
]

test('Windows PowerShell 5.1 answers cloud when either the nearest claude.exe or the top of its run carries --cloud; unknown when either reads empty; else session', { skip: !isWindows && 'Windows PowerShell runs on Windows only' }, () => {
  const pairs = Buffer.from(JSON.stringify(PAIRS.map(([near, top]) => [near, top])), 'utf8').toString('base64')
  const script = [
    "$ErrorActionPreference = 'Stop'",
    ...cloud.GET_WORDS,
    ...cloud.TEST_CLOUD,
    ...cloud.GET_CLOUD_WORD,
    `$pairs = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${pairs}')) | ConvertFrom-Json`,
    'foreach ($p in $pairs) { [Console]::Out.WriteLine((Get-CloudWord ([string]$p[0]) ([string]$p[1]))) }',
  ].join('\r\n')
  const ran = spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', machine.encodeCommand(script)], { encoding: 'utf8', windowsHide: true, timeout: 120_000 })
  assert.equal(ran.status, 0, ran.stderr)
  const got = ran.stdout.split(/\r?\n/).filter(line => line.trim() !== '')
  assert.deepEqual(
    got.map((word, i) => [PAIRS[i]?.[0], PAIRS[i]?.[1], word]),
    PAIRS,
  )
})

test('Windows PowerShell 5.1 splits each command line into its arguments, and finds --cloud only as an argument before --', { skip: !isWindows && 'Windows PowerShell runs on Windows only' }, () => {
  const lines = Buffer.from(JSON.stringify(LINES.map(([line]) => line)), 'utf8').toString('base64')
  const script = [
    "$ErrorActionPreference = 'Stop'",
    ...cloud.GET_WORDS,
    ...cloud.TEST_CLOUD,
    `$lines = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${lines}')) | ConvertFrom-Json`,
    'foreach ($l in $lines) { [Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject ([ordered]@{ words = [object[]]@(Get-Words $l); cloud = [bool](Test-Cloud $l) }))) }',
  ].join('\r\n')
  const ran = spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', machine.encodeCommand(script)], { encoding: 'utf8', windowsHide: true, timeout: 120_000 })
  assert.equal(ran.status, 0, ran.stderr)
  const got = ran.stdout
    .split(/\r?\n/)
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line))
  assert.deepEqual(
    got.map((g, i) => [LINES[i]?.[0], g.words ?? [], g.cloud]),
    LINES.map(([line, words, isCloud]) => [line, words, isCloud]),
  )
})

/** The stub's own arguments, as node starts it (each quoted as Windows' rules need), and the check's word under it. */
const STARTS = [
  [['--cloud', 'build the thing, then stop'], 'cloud'],
  [['-p', '--cloud', 'session_x'], 'cloud'],
  [['--cloud=env_1'], 'cloud'],
  [['--name', 'a "quoted" name', '--cloud'], 'cloud'],
  [['--resume', '00000000-0000-4000-a000-000000000001'], 'session'],
  [['-p', 'say --cloud now'], 'session'],
  [['--', '--cloud'], 'session'],
  [[], 'session'],
]

test('the whole script under a claude.exe started with each argument list: one word, the command line never written out', { skip: !isWindows && 'Windows PowerShell runs on Windows only' }, async () => {
  const env = withoutClaude({ ...process.env, LOCALAPPDATA: join(work, 'local'), USERPROFILE: join(work, 'home') })
  const got = []
  for (const [args] of STARTS) {
    const ran = await underStub({ stub, work, env, script: cloud.CLOUD_START_SCRIPT, args })
    got.push([args, ran.stdout.trim()])
  }
  assert.deepEqual(got, STARTS)
})

test('with no claude.exe above it, the script never answers cloud', { skip: !isWindows && 'Windows PowerShell runs on Windows only' }, () => {
  const ran = spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', machine.encodeCommand(cloud.CLOUD_START_BOOTSTRAP)], { input: cloud.CLOUD_START_SCRIPT, encoding: 'utf8', windowsHide: true, timeout: 120_000 })
  assert.equal(ran.status, 0, ran.stderr)
  // `unknown` where no claude.exe runs above the test; `session` where this test runs under a Claude Code session's shell.
  assert.ok(['unknown', 'session'].includes(ran.stdout.trim()), ran.stdout)
})
