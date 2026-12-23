// The placement script (plugins/self-switch/hooks/place.ts, placementScript) run for real in Windows PowerShell against a scratch
// folder, and the table of the placed scripts' released versions. The table test runs everywhere; the placement tests are
// Windows only (they run powershell.exe and make junctions with cmd's mklink).
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
// The shipped runner's version line, read from its text: the next raise moves every test below with it.
const VERSION = place.placedVersion(TEXT, '# claude-slot version ')
assert.equal(typeof VERSION, 'number', 'the shipped runner has a version line')
/** The shipped runner with its version line set to `to`; the replace must change the text, or the test built nothing. */
const withVersion = to => {
  const text = TEXT.replace(`# claude-slot version ${VERSION}`, `# claude-slot version ${to}`)
  assert.notEqual(text, TEXT, 'the shipped text has its version line')
  return text
}
const SLOT = 'claude-slot.ps1'
const LOG_LINE = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z\tclaude-slot\.ps1\t(none|[0-9a-f]{64})\t[0-9a-f]{64}\r?$/
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

/**
 * The placed scripts as released: each file's version line and the SHA-256 of its bytes. A release that changes a script's bytes
 * raises its version line and updates its row here, in the same commit. The layout script carries the slot's hash too
 * (embed-launch.mjs rewrites its $SlotSha), so a slot change raises both.
 */
const RELEASED = [
  { name: 'claude-slot.ps1', version: 6, sha256: 'e1e1614afd5cb12a77130d6011d0e2efa4330a97555c1a06259afe1e67031dbc' },
  { name: 'claude-layout.ps1', version: 6, sha256: 'df717c194b453677cea94ef9493520b57905a269a7276e6a1f7f87220c49f993' },
]

/** Earlier releases a state folder may hold: a copy is replaced only by a higher version, so each row of RELEASED is above these. */
const EARLIER = [
  { name: 'claude-slot.ps1', version: 5, sha256: '0ab2c1546b07c8a21771a04af0998d3181d9b5c5472fab8d76c374b2b251dd66' },
  { name: 'claude-layout.ps1', version: 5, sha256: 'e881b54d9d032161871cddbb50990aefbae6c13b71c66a0e553b80afd9e4edc7' },
]

test('each released script is of a higher version than its earlier releases, so it replaces them in the state folder', () => {
  for (const earlier of EARLIER) {
    const row = RELEASED.find(r => r.name === earlier.name)
    assert.ok(row !== undefined && row.version > earlier.version && row.sha256 !== earlier.sha256, `${earlier.name}: version ${row?.version} would leave version ${earlier.version} in place; raise its version line above ${earlier.version}, run node scripts/embed-launch.mjs, and update its row in RELEASED`)
  }
})

test('a placed script whose bytes change raises its version line: the table of released versions holds', () => {
  const textOf = row => readFileSync(join(ROOT, 'plugins', 'self-switch', 'slot', row.name), 'utf8')
  const baseOf = row => row.name.replace(/\.ps1$/, '')
  const raised = row => textOf(row).replace(`# ${baseOf(row)} version ${row.version}`, `# ${baseOf(row)} version ${row.version + 1}`)
  const [slotRow, layoutRow] = RELEASED
  // The slot's hash as the table will hold it once its version is raised (embed-launch.mjs writes the layout's $SlotSha from it).
  const slotNow = sha256(Buffer.from(textOf(slotRow), 'utf8'))
  const slotFinal = slotNow === slotRow.sha256 ? slotRow.sha256 : sha256(Buffer.from(raised(slotRow), 'utf8'))
  for (const row of RELEASED) {
    const text = textOf(row)
    const sha = sha256(Buffer.from(text, 'utf8'))
    const version = place.placedVersion(text, `# ${baseOf(row)} version `)
    if (sha === row.sha256) {
      assert.equal(version, row.version, `${row.name}: its version line says ${version}, the table says ${row.version}`)
      continue
    }
    const slotNote = row === slotRow ? ` A slot change rewrites the layout script's copy of the slot hash ($SlotSha, embed-launch.mjs): raise "# ${baseOf(layoutRow)} version" in plugins/self-switch/slot/${layoutRow.name} too.` : ''
    if (version === undefined || version <= row.version) {
      // The bytes this row will have once raised: the layout's also carries the slot's final hash.
      const next = row === layoutRow ? raised(row).replace(/^\$SlotSha = '[0-9a-f]{64}'$/m, `$SlotSha = '${slotFinal}'`) : raised(row)
      const finalSha = sha256(Buffer.from(next, 'utf8'))
      assert.fail(`${row.name} changed (its SHA-256 is now ${sha}) without a higher version line. To fix: in plugins/self-switch/slot/${row.name} change "# ${baseOf(row)} version ${row.version}" to "# ${baseOf(row)} version ${row.version + 1}"; run node scripts/embed-launch.mjs; then in scripts/placement-script.test.mjs set RELEASED's ${row.name} row to version ${row.version + 1} and sha256 ${finalSha}.${slotNote}`)
    }
    assert.fail(`${row.name} changed (its SHA-256 is now ${sha}) and its version line is ${version}: update its row in RELEASED in scripts/placement-script.test.mjs to version ${version} and sha256 ${sha}.${slotNote}`)
  }
})

/** A scratch state folder, and what is left in it: its file names. */
function scratch() {
  const state = mkdtempSync(join(tmpdir(), 'place-script-'))
  return { state, names: () => readdirSync(state).sort() }
}

/** One placement of `text` (the shipped runner by default) into `state`: the script's whole output. */
function runPlacement(state, text = TEXT) {
  const script = place.placementScript({ state, name: SLOT, prefix: '# claude-slot version ', version: VERSION, pin: PIN, base64: machine.asciiBase64(text) }, machine.psQuote)
  const call = machine.powershellCall(POWERSHELL, script)
  const run = spawnSync(call.argv[0], call.argv.slice(1), { input: call.stdin, encoding: 'utf8', timeout: 120_000, windowsHide: true })
  return run.stdout ?? ''
}

/** The first line of a placement's output. */
const place1 = (state, text = TEXT) => place.placementOutcome(runPlacement(state, text))

/** A junction at `link` to `target` (a directory): no administrator needed. */
const junction = (link, target) => execFileSync('cmd', ['/c', 'mklink', '/J', link, target], { windowsHide: true })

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
    const newer = withVersion(VERSION + 1)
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

test('a copy at a lower version is replaced, and its bytes are kept as .bak', { skip: !isWindows && 'Windows only' }, () => {
  const { state, names } = scratch()
  try {
    const lower = withVersion(VERSION - 1)
    writeFileSync(join(state, SLOT), lower)
    assert.equal(place1(state), `placed ${sha256(Buffer.from(lower))} ${PIN}`)
    assert.equal(readFileSync(join(state, SLOT), 'utf8'), TEXT)
    assert.equal(names().filter(name => name.includes('.bak-')).length, 1)
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
})

test('a temporary copy whose bytes are not the pin is refused before the rename: failed, the target untouched, no temporary file left', { skip: !isWindows && 'Windows only' }, () => {
  const { state, names } = scratch()
  try {
    const older = 'an older slot runner\n'
    writeFileSync(join(state, SLOT), older)
    assert.equal(place1(state, 'other text\n'), 'failed: the new copy on disk does not have the SHA-256 it pins')
    assert.equal(readFileSync(join(state, SLOT), 'utf8'), older)
    assert.deepEqual(names().filter(name => name.endsWith('.tmp')), [])
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
})

test('a junction at the target is refused: nothing is written, no temporary file, no log line', { skip: !isWindows && 'Windows only' }, () => {
  const { state, names } = scratch()
  const elsewhere = mkdtempSync(join(tmpdir(), 'place-target-'))
  try {
    junction(join(state, SLOT), elsewhere)
    assert.match(place1(state), /^failed: .*symbolic link or junction$/)
    assert.deepEqual(names(), [SLOT])
    assert.deepEqual(readdirSync(elsewhere), [])
  } finally {
    rmSync(state, { recursive: true, force: true })
    rmSync(elsewhere, { recursive: true, force: true })
  }
})

test('a junction at the state folder is refused: nothing is written in the folder it points to', { skip: !isWindows && 'Windows only' }, () => {
  const base = mkdtempSync(join(tmpdir(), 'place-base-'))
  const elsewhere = mkdtempSync(join(tmpdir(), 'place-folder-'))
  const state = join(base, 'state')
  try {
    junction(state, elsewhere)
    assert.match(place1(state), /^failed: .*symbolic link or junction$/)
    assert.deepEqual(readdirSync(elsewhere), [])
  } finally {
    rmSync(base, { recursive: true, force: true })
    rmSync(elsewhere, { recursive: true, force: true })
  }
})

test('a junction at placed.log is refused before any write: the target is not written', { skip: !isWindows && 'Windows only' }, () => {
  const { state } = scratch()
  const elsewhere = mkdtempSync(join(tmpdir(), 'place-log-'))
  try {
    junction(join(state, 'placed.log'), elsewhere)
    assert.match(place1(state), /^failed: .*symbolic link or junction$/)
    assert.equal(existsSync(join(state, SLOT)), false)
    assert.deepEqual(readdirSync(elsewhere), [])
  } finally {
    rmSync(state, { recursive: true, force: true })
    rmSync(elsewhere, { recursive: true, force: true })
  }
})

test('a junction at the .bak name is refused: the copy it would keep is not written, and the copy there is as it was', { skip: !isWindows && 'Windows only' }, () => {
  const { state, names } = scratch()
  const elsewhere = mkdtempSync(join(tmpdir(), 'place-bak-'))
  try {
    const older = 'an older slot runner\n'
    const bak = `${SLOT}.bak-${sha256(Buffer.from(older)).slice(0, 8)}`
    writeFileSync(join(state, SLOT), older)
    junction(join(state, bak), elsewhere)
    assert.match(place1(state), /^failed: .*symbolic link or junction$/)
    assert.equal(readFileSync(join(state, SLOT), 'utf8'), older)
    assert.deepEqual(readdirSync(elsewhere), [])
    assert.deepEqual(names().filter(name => name.endsWith('.tmp')), [])
  } finally {
    rmSync(state, { recursive: true, force: true })
    rmSync(elsewhere, { recursive: true, force: true })
  }
})

test('a failed placed.log append does not turn a good placement into a failure: placed, with a warning line', { skip: !isWindows && 'Windows only' }, () => {
  const { state } = scratch()
  try {
    mkdirSync(join(state, 'placed.log'))
    const output = runPlacement(state).split(/\r?\n/)
    assert.match(output[0], /^placed none [0-9a-f]{64}$/)
    assert.ok(output.some(line => line.startsWith('warning: placed.log was not appended')))
    assert.equal(readFileSync(join(state, SLOT), 'utf8'), TEXT)
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
})

test('a state folder that does not exist yet is created by the first placement, and the second finds the pin and writes nothing',{ skip: !isWindows && 'Windows only' }, () => {
  const base = mkdtempSync(join(tmpdir(), 'place-new-'))
  const state = join(base, 'not-yet')
  try {
    assert.match(place1(state), /^placed none /)
    assert.equal(place1(state), 'same')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('a read-only copy whose rename fails places nothing: the copy is as it was, no temporary file, no log line', { skip: !isWindows && 'Windows only' }, () => {
  const { state, names } = scratch()
  try {
    const older = 'an older slot runner\n'
    writeFileSync(join(state, SLOT), older)
    chmodSync(join(state, SLOT), 0o444)
    assert.match(place1(state), /^failed: /)
    assert.equal(readFileSync(join(state, SLOT), 'utf8'), older)
    assert.deepEqual(names().filter(name => name.endsWith('.tmp')), [])
    assert.deepEqual(names().filter(name => !name.includes('.bak-')), [SLOT])
  } finally {
    chmodSync(join(state, SLOT), 0o666)
    rmSync(state, { recursive: true, force: true })
  }
})
