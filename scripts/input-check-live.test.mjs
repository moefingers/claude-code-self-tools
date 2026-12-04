// The input check's C# (the shared machine code's INPUT_CS), compiled and run by a real Windows PowerShell 5.1, as a
// launch runs it (Windows only): one Add-Type compiles the idle read and the keyboard listener together; the idle read
// answers; the listener, run for 300 ms, registers, listens, removes its registration and answers a count of key events
// with no error. On a machine where no one types in those 300 ms the count is 0; where someone does, it is that count.
// It reads no key and types none: a test that sent a key to check it is counted would type into whatever window has
// the focus. Run with `node --test "scripts/*.test.mjs"`.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { ROOT } from './sync-shared.mjs'

const machine = await import(pathToFileURL(join(ROOT, 'shared', 'hooks', 'machine.ts')).href)
const PS = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const SKIP = !(process.platform === 'win32' && existsSync(PS)) && 'Windows PowerShell only'

/** A PowerShell single-quoted literal. */
const psq = text => `'${String(text).split("'").join("''")}'`

/** Runs `script` as the plugins run theirs (powershellCall: the script on standard input), its exit code and output. */
function run(script) {
  const call = machine.powershellCall(PS, script)
  const done = spawnSync(call.argv[0], call.argv.slice(1), { input: call.stdin, encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  return { code: done.status, out: done.stdout ?? '', err: done.stderr ?? '' }
}

test('the input check compiles in one Add-Type, and its idle read and its 300 ms listen each answer with no error', { skip: SKIP }, () => {
  // The module path's reset first, as every script a launch runs has it: run from a terminal that puts PowerShell 7's
  // modules first (the hosted check runs from one), 5.1 would load 7's modules.
  const script = [
    machine.PSMODULEPATH_RESET,
    "$ErrorActionPreference = 'Stop'",
    `Add-Type -ErrorAction Stop -TypeDefinition ${psq(machine.INPUT_CS)}`,
    '$idle = [ClaudeSelfToolsInput]::IdleMs()',
    '$clock = [Diagnostics.Stopwatch]::StartNew()',
    '$keys = [ClaudeSelfToolsInput]::KeyEvents(300)',
    '$took = $clock.ElapsedMilliseconds',
    "$types = @(@('ClaudeSelfToolsInput', 'ClaudeSelfToolsKeys') | Where-Object { $null -ne ($_ -as [type]) })",
    "[Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject ([ordered]@{ idle = $idle; keys = $keys; took = $took; types = $types })))",
  ].join('\r\n')
  const ran = run(script)
  assert.equal(ran.code, 0, `${ran.out}${ran.err}`)
  const answer = JSON.parse(ran.out.trim().split(/\r?\n/).at(-1))
  // One class from the one compile: the idle read and the listener in it, no second class.
  assert.deepEqual([answer.types].flat(), ['ClaudeSelfToolsInput'])
  // The idle: a reading (a whole number of milliseconds, 0 or more), never -1.
  assert.ok(Number.isInteger(answer.idle) && answer.idle >= 0, `the idle read: ${JSON.stringify(answer)}`)
  // The listen: a count, never -1 (it couldn't listen, or couldn't remove its registration), after about 300 ms.
  assert.ok(Number.isInteger(answer.keys) && answer.keys >= 0, `the listen: ${JSON.stringify(answer)}`)
  assert.ok(answer.took >= 290 && answer.took < 5_000, `it listened for its 300 ms, and no longer than a moment past them: ${answer.took} ms`)
})

test('the launch script\'s own lines run it: the one compile, then the idle read and the listen through that one class', { skip: SKIP }, () => {
  // The lines a launch runs, with a Refuse that says its words and stops, as the launch script's does: the input check
  // answers go (no refusal) or one of INPUT_REFUSALS' words, never an error and never another word.
  const lines = machine.INPUT_LINES
  const script = [
    machine.PSMODULEPATH_RESET,
    "$ErrorActionPreference = 'Stop'",
    "function Refuse($code, $why) { [Console]::Out.WriteLine('refused ' + $code + ' ' + $why); exit 0 }",
    ...lines,
    "[Console]::Out.WriteLine('go')",
  ].join('\r\n')
  const ran = run(script)
  assert.equal(ran.code, 0, `${ran.out}${ran.err}`)
  const last = ran.out.trim().split(/\r?\n/).at(-1)
  const allowed = ['go', ...Object.values(machine.INPUT_REFUSALS).map(words => `refused input ${words}`)]
  assert.ok(allowed.includes(last), `the check answered: ${last}`)
  // Neither failed: the idle was read and, if it listened, the listen answered.
  assert.notEqual(last, `refused input ${machine.INPUT_REFUSALS.unread}`)
  assert.notEqual(last, `refused input ${machine.INPUT_REFUSALS.unheard}`)
})
