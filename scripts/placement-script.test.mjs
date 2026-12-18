// The placement script (plugins/self-switch/hooks/place.ts, placementScript) run for real in Windows PowerShell against a
// scratch folder. Windows only: it runs powershell.exe, and makes a junction with cmd's mklink.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { ROOT } from './sync-shared.mjs'

const isWindows = process.platform === 'win32'
const place = await import(pathToFileURL(join(ROOT, 'plugins', 'self-switch', 'hooks', 'place.ts')).href)
const machine = await import(pathToFileURL(join(ROOT, 'plugins', 'self-switch', 'hooks', 'machine.ts')).href)
const slotText = await import(pathToFileURL(join(ROOT, 'plugins', 'self-switch', 'hooks', 'slot-text.ts')).href)
const POWERSHELL = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const PIN = machine.SLOT_SCRIPT_SHA256
const TEXT = slotText.SLOT_SCRIPT_TEXT
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const SLOT = 'claude-slot.ps1'
const LOG_LINE = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z\tclaude-slot\.ps1\t(none|[0-9a-f]{64})\t[0-9a-f]{64}\r?$/

/** One placement of the shipped slot runner into `state`: the first line of the script's output, and its exit status. */
function place1(state, text = TEXT) {
  const script = place.placementScript({ state, name: SLOT, prefix: '# claude-slot version ', version: 1, pin: PIN, base64: machine.asciiBase64(text) })
  const call = machine.powershellCall(POWERSHELL, script)
  const run = spawnSync(call.argv[0], call.argv.slice(1), { input: call.stdin, encoding: 'utf8', timeout: 120_000, windowsHide: true })
  return place.placementOutcome(run.stdout ?? '')
}

/** A scratch state folder, and what is left in it: its file names. */
function scratch() {
  const state = mkdtempSync(join(tmpdir(), 'place-script-'))
  return { state, names: () => readdirSync(state).sort() }
}

test('the first placement: the shipped runner is written at the pin, no temporary file is left, and placed.log has one line', { skip: !isWindows && 'Windows only' }, () => {
  const { state, names } = scratch()
  try {
    assert.match(place1(state), /^placed none [0-9a-f]{64}$/)
    assert.equal(readFileSync(join(state, SLOT), 'utf8'), TEXT)
    assert.deepEqual(names(), [SLOT, 'placed.log'])
    const log = readFileSync(join(state, 'placed.log'), 'utf8').split('\n').filter(line => line !== '')
    assert.equal(log.length, 1)
    assert.match(log[0], LOG_LINE)
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
})

test('a replacement of an existing copy (the copy from an older release) keeps the bytes it replaces as .bak-<first 8 hex>, and leaves no temporary file', { skip: !isWindows && 'Windows only' }, () => {
  const { state, names } = scratch()
  try {
    const older = 'an older slot runner\n'
    writeFileSync(join(state, SLOT), older)
    assert.equal(place1(state), `placed ${sha256(Buffer.from(older))} ${PIN}`)
    assert.equal(readFileSync(join(state, SLOT), 'utf8'), TEXT)
    const bak = `${SLOT}.bak-${sha256(Buffer.from(older)).slice(0, 8)}`
    assert.equal(readFileSync(join(state, bak), 'utf8'), older)
    assert.deepEqual(names(), [SLOT, bak, 'placed.log'])
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
})

test('an existing .bak of that name is not overwritten by a placement', { skip: !isWindows && 'Windows only' }, () => {
  const { state } = scratch()
  try {
    const older = 'an older slot runner\n'
    const bak = `${SLOT}.bak-${sha256(Buffer.from(older)).slice(0, 8)}`
    writeFileSync(join(state, SLOT), older)
    writeFileSync(join(state, bak), 'the first copy kept\n')
    place1(state)
    assert.equal(readFileSync(join(state, bak), 'utf8'), 'the first copy kept\n')
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
})

test('a copy at the pin is left alone (same), and a copy at a higher version is left alone (kept): no write, no log line', { skip: !isWindows && 'Windows only' }, () => {
  const { state, names } = scratch()
  try {
    writeFileSync(join(state, SLOT), TEXT)
    assert.equal(place1(state), 'same')
    const newer = TEXT.replace('# claude-slot version 1', '# claude-slot version 2')
    writeFileSync(join(state, SLOT), newer)
    assert.equal(place1(state), 'kept')
    assert.equal(readFileSync(join(state, SLOT), 'utf8'), newer)
    assert.deepEqual(names(), [SLOT])
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
})

test('a copy at the same version with other bytes is edited or broken: replaced, and the bytes it had are kept as .bak', { skip: !isWindows && 'Windows only' }, () => {
  const { state, names } = scratch()
  try {
    const edited = TEXT.replace('# Part of self-switch', '# edited by hand\n# Part of self-switch')
    assert.notEqual(sha256(Buffer.from(edited)), PIN)
    writeFileSync(join(state, SLOT), edited)
    assert.equal(place1(state), `placed ${sha256(Buffer.from(edited))} ${PIN}`)
    assert.equal(readFileSync(join(state, SLOT), 'utf8'), TEXT)
    const bak = `${SLOT}.bak-${sha256(Buffer.from(edited)).slice(0, 8)}`
    assert.equal(readFileSync(join(state, bak), 'utf8'), edited)
    assert.deepEqual(names(), [SLOT, bak, 'placed.log'])
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
})

test('a junction at the target is refused: nothing is written, no temporary file, no log line', { skip: !isWindows && 'Windows only' }, () => {
  const { state, names } = scratch()
  const elsewhere = mkdtempSync(join(tmpdir(), 'place-target-'))
  try {
    execFileSync('cmd', ['/c', 'mklink', '/J', join(state, SLOT), elsewhere], { windowsHide: true })
    const outcome = place1(state)
    assert.match(outcome, /^failed: .*symbolic link or junction$/)
    assert.deepEqual(names(), [SLOT])
    assert.equal(existsSync(join(elsewhere)), true)
    assert.deepEqual(readdirSync(elsewhere), [])
  } finally {
    rmSync(state, { recursive: true, force: true })
    rmSync(elsewhere, { recursive: true, force: true })
  }
})

test('a failed rename places nothing: the copy there is as it was, no temporary file is left, and no log line', { skip: !isWindows && 'Windows only' }, () => {
  const { state, names } = scratch()
  try {
    const older = 'an older slot runner\n'
    writeFileSync(join(state, SLOT), older)
    chmodSync(join(state, SLOT), 0o444)
    const outcome = place1(state)
    assert.match(outcome, /^failed: /)
    assert.equal(readFileSync(join(state, SLOT), 'utf8'), older)
    assert.deepEqual(names().filter(name => name.endsWith('.tmp')), [])
    assert.deepEqual(names().filter(name => !name.includes('.bak-')), [SLOT])
  } finally {
    chmodSync(join(state, SLOT), 0o666)
    rmSync(state, { recursive: true, force: true })
  }
})
