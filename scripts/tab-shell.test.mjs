// #145: the PowerShell a launch's tab and window, and the layout script's tabs, run the slot runner in, and the slot
// runners the plugins use, run for real in Windows PowerShell 5.1 (as the plugins run their scripts) with only their
// inputs stood in for:
// - the interpreter rule (READ_GROUP_POLICY, WINDOW_SHELL_RULE) and a tab's line built from its choice (wtTabLines):
//   the Program Files folder as a test's own (the one place the rule reads it), a pwsh.exe there or not, of version 7 or
//   under, and Group Policy from the test's own hives (stub.mjs's withPolicy);
// - which parent is a slot runner: Test-SlotShell (SLOT_SHELL) on stood-in processes, and the probe's slot look
//   (FIND_SLOT) over a stood-in process table (Get-CimInstance and Start-Sleep defined as functions, which PowerShell runs
//   before its cmdlets of the same name), PowerShell 7's standard path stood in for PWSH_RULE's reading;
// - the module path line of claude-slot.ps1 and claude-layout.ps1 in each PowerShell;
// - the layout script's choice, -WhatIf only: it prints and runs nothing.
// No file named pwsh.exe here is ever run: a copy of Windows PowerShell's program stands in for one of version 7 or
// later (its file version is Windows', 10), and a text file for one under 7. Each run is one PowerShell, one at a time,
// with a time limit. Run with `node --test "scripts/*.test.mjs"`.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { CORE_KEY, fence, policySkip, stubWork, WINDOWS_KEY, WINDOWS_POWERSHELL, withPolicy } from './stub.mjs'
import { ROOT } from './sync-shared.mjs'

const machine = await import(pathToFileURL(join(ROOT, 'shared', 'hooks', 'machine.ts')).href)
const isWindows = process.platform === 'win32'

/** Where the interpreter rule reads the Program Files folder: Windows' own name for it, never a variable. */
const PROGRAM_FILES = "[Environment]::GetFolderPath('ProgramFiles')"
/** The part of the rule that holds pwsh.exe's path to its shape, set aside for a test's own Program Files folder. */
const SHAPE = `$pwsh -cmatch '${machine.PWSH_PATH.source.replace(/\$$/, '\\z')}'`
/** PowerShell 7 at its standard path on a machine whose Program Files folder is C:\Program Files. */
const STANDARD = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'
/** PowerShell 7 at its standard path on this machine, run for the module path rows where it is there. */
const PWSH = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe')
const STATE = 'C:\\Users\\u\\AppData\\Local\\claude-self-tools'
const W = '6b1f0c2e-9d4a-4c7e-8f3b-2a5d7e9c1b04'
/** A tab a launch opens, but its PowerShell. */
const TAB = { stateDir: STATE, window: 'claude-1', title: 'tab one', folder: 'C:\\work\\my repo', run: { resume: W, claim: `launch:${W}` } }

const lit = text => `'${String(text).split("'").join("''")}'`
const BOM = String.fromCharCode(0xfeff)

let work
/** Program Files folders of the test's own: PowerShell 7 there (version 10), under 7 (a text file), and none. */
let pf

before(() => {
  if (!isWindows) return
  work = stubWork('tab-shell-')
  const folder = (name, pwsh) => {
    const dir = join(work, name)
    mkdirSync(join(dir, 'PowerShell', '7'), { recursive: true })
    if (pwsh === 'program') copyFileSync(WINDOWS_POWERSHELL, join(dir, 'PowerShell', '7', 'pwsh.exe'))
    if (pwsh === 'text') writeFileSync(join(dir, 'PowerShell', '7', 'pwsh.exe'), 'not a program')
    return dir
  }
  pf = { seven: folder('pf-seven', 'program'), old: folder('pf-old', 'text'), none: folder('pf-none', undefined) }
})

after(() => {
  if (work !== undefined) rmSync(work, { recursive: true, force: true })
})

/** Runs `script` from a file (a BOM first, so 5.1 reads it as UTF-8) in `shell`, no profile, within 60 s; its output. */
function ps(script, shell = WINDOWS_POWERSHELL) {
  const file = join(work, `run-${Math.random().toString(16).slice(2)}.ps1`)
  writeFileSync(file, BOM + script)
  const ran = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`)
  return ran.stdout
}

/** One `NAME=value` line of a run's output. */
const said = (out, name) => new RegExp(`^${name}=(.*?)\\r?$`, 'm').exec(out)?.[1]

/** `script` with the rule's Program Files folder made `folder`, its shape check set aside unless `shape`, and Group Policy from `hives`. */
function stoodIn(script, folder, hives, shape = false) {
  assert.equal(script.split(PROGRAM_FILES).length, 2, 'the rule reads the Program Files folder once')
  let placed = script.split(PROGRAM_FILES).join(lit(folder))
  if (!shape) {
    assert.equal(placed.split(SHAPE).length, 2, 'the shape check is there once')
    placed = placed.split(SHAPE).join("$pwsh -cmatch '.'")
  }
  return withPolicy(placed, hives)
}

describe("the interpreter rule, and a tab's line built from its choice", { skip: !isWindows && 'Windows only', concurrency: false }, () => {
  test('each row, compared whole: PowerShell 7 when it is there, of version 7 or later, and its Group Policy runs an unsigned script file; else Windows PowerShell 5.1, or none where neither runs one', () => {
    const parts = machine.wtTabParts(TAB)
    const allSigned = { EnableScripts: 1, ExecutionPolicy: 'AllSigned' }
    const rows = [
      ['PowerShell 7 there, of version 7 or later, no Group Policy', 'seven', {}, false, '7'],
      ['no pwsh.exe there', 'none', {}, false, '5.1'],
      ['a pwsh.exe of a version under 7', 'old', {}, false, '5.1'],
      ["PowerShell 7's Group Policy AllSigned (the machine's)", 'seven', { machine: { [CORE_KEY]: allSigned } }, false, '5.1'],
      ["PowerShell 7's Group Policy Restricted (scripts off, the user's)", 'seven', { user: { [CORE_KEY]: { EnableScripts: 0 } } }, false, '5.1'],
      ["PowerShell 7's Group Policy RemoteSigned", 'seven', { machine: { [CORE_KEY]: { EnableScripts: 1, ExecutionPolicy: 'RemoteSigned' } } }, false, '7'],
      ["PowerShell 7 deferring to Windows PowerShell's Group Policy, AllSigned (both stop the file: none)", 'seven', { machine: { [CORE_KEY]: { UseWindowsPowerShellPolicySetting: 1 }, [WINDOWS_KEY]: allSigned } }, false, 'none'],
      ["Windows PowerShell's Group Policy AllSigned alone", 'seven', { machine: { [WINDOWS_KEY]: allSigned } }, false, '7'],
      ['PowerShell 7 there, under a Program Files folder not of the standard shape (the shape check kept)', 'seven', {}, true, '5.1'],
    ]
    const got = rows.map(([name, folder, hives, shape]) => {
      // The tab line is built only where a shell was chosen, as the launch script builds it (after its refusal).
      const script = [...machine.READ_GROUP_POLICY, `$windowShell = ${lit(WINDOWS_POWERSHELL)}`, ...machine.WINDOW_SHELL_RULE, 'if ($null -ne $windowShell) {', ...machine.wtTabLines(parts), '}', '"SHELL=" + $windowShell', '"LINE=" + $wtLine'].join('\r\n')
      const out = ps(stoodIn(script, pf[folder], hives, shape))
      const shell = said(out, 'SHELL')
      assert.notEqual(shell, undefined, `${name}: no SHELL= line in the output:\n${out}`)
      const seven = join(pf[folder], 'PowerShell', '7', 'pwsh.exe')
      const chose = shell === WINDOWS_POWERSHELL ? '5.1' : shell === seven ? '7' : shell === '' ? 'none' : `other: ${shell}`
      const line = said(out, 'LINE')
      // No PowerShell usable (SHELL= empty, $windowShell $null): no tab line is built, and LINE= is empty.
      if (shell === '') return [name, chose, line === '']
      // The line: the head, the PowerShell chosen as one wt argument, the tail.
      return [name, chose, line === `${parts.head} ${machine.wtArgument(shell)} ${parts.tail}`]
    })
    assert.deepEqual(got, rows.map(([name, , , , chose]) => [name, chose, true]))
  })

  test("a tab's line in each PowerShell is wtTabLine's, whole; and wtTabLine refuses any other", () => {
    const parts = machine.wtTabParts(TAB)
    const rows = [
      ['Windows PowerShell by its known path', WINDOWS_POWERSHELL],
      ['PowerShell 7 at its standard path', STANDARD],
      ['PowerShell 7 in its Microsoft Store package', 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.6.11.0_x64__8wekyb3d8bbwe\\pwsh.exe'],
    ]
    const got = rows.map(([name, shell]) => {
      const out = ps([`$windowShell = ${lit(shell)}`, ...machine.wtTabLines(parts), '"LINE=" + $wtLine'].join('\r\n'))
      return [name, said(out, 'LINE') === machine.wtTabLine({ ...TAB, powershell: shell })]
    })
    assert.deepEqual(got, rows.map(([name]) => [name, true]))
    assert.ok(machine.wtTabLine({ ...TAB, powershell: STANDARD }).includes(` -- "${STANDARD}" -NoExit -NoProfile -ExecutionPolicy RemoteSigned -File `))
    for (const other of ['C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.6.11.0_x64__8wekyb3d8bbwe\\other.exe', 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.6.11.0_x64__abc\\pwsh.exe', 'C:\\Program Files\\PowerShell\\7-preview\\pwsh.exe', 'pwsh.exe']) {
      assert.throws(() => machine.wtTabLine({ ...TAB, powershell: other }), /not PowerShell 7 at its standard path or in its Store package, or Windows PowerShell by its known path/, other)
    }
  })
})

describe('the launch shell order: launch-shells.json read by the scripts as readShellOrder reads it, and walked over the PowerShells', { skip: !isWindows && 'Windows only', concurrency: false }, () => {
  /** A state folder of the test's own, holding `text` as launch-shells.json (none for undefined). */
  const stateWith = (name, text) => {
    const state = join(work, `state-${name}`)
    mkdirSync(state, { recursive: true })
    if (text !== undefined) writeFileSync(join(state, 'launch-shells.json'), text)
    return state
  }

  test('each file compared whole: the order and where it came from, as readShellOrder says', () => {
    const files = [
      undefined,
      '{"v":1,"order":["cmd"]}',
      '{"v":1,"order":["powershell","pwsh7"],"at":5}',
      `${BOM}{"v":1.0,"order":["cmd","pwsh7","powershell"]}`,
      'not json',
      '["cmd"]',
      '{"v":2,"order":["cmd"]}',
      '{"v":"1","order":["cmd"]}',
      '{"v":true,"order":["cmd"]}',
      '{"v":1,"order":["cmd"],"shells":1}',
      '{"v":1,"order":["cmd"],"at":"now"}',
      '{"v":1,"order":["cmd"],"at":null}',
      '{"v":1,"order":[]}',
      '{"v":1,"order":"cmd"}',
      '{"v":1}',
      '{"v":1,"order":["cmd","pwsh7","powershell","cmd"]}',
      '{"v":1,"order":["cmd","cmd"]}',
      '{"v":1,"order":["bash"]}',
      '{"v":1,"order":["Cmd"]}',
      '{"v":1,"order":[1]}',
    ]
    // One PowerShell for every file, stopping on errors as a launch script does: each read in a scope of its own, by the shipped lines.
    const script = [
      "$ErrorActionPreference = 'Stop'",
      ...files.map((text, i) => `& { $state = ${lit(stateWith(`read-${i}`, text))}\r\n${machine.SHELL_ORDER_READ.join('\r\n')}\r\n"row${i}=" + ($shellOrder -join ',') + ' ' + $(if ($shellOrderFrom -ceq 'launch-shells.json') { 'file' } else { 'default' }) }`),
    ].join('\r\n')
    const out = ps(script)
    const got = files.map((text, i) => [text, said(out, `row${i}`)])
    const want = files.map(text => {
      const read = machine.readShellOrder(text)
      return [text, `${read.order.join(',')} ${read.from}`]
    })
    assert.deepEqual(got, want)
  })

  test("each row compared whole: the PowerShell the order takes, whether it names cmd before it, and each one passed over", () => {
    const allSigned = { EnableScripts: 1, ExecutionPolicy: 'AllSigned' }
    const rows = [
      ['Windows PowerShell first, both there', 'seven', ['powershell', 'pwsh7'], {}, '5.1', 'False', ''],
      ['cmd alone: no PowerShell for a tab', 'seven', ['cmd'], {}, 'none', 'True', ''],
      ['PowerShell 7 alone, not there', 'none', ['pwsh7'], {}, 'none', 'False', 'pwsh7: PowerShell 7 is not at its standard path or in its Store package, of version 7 or later'],
      ['cmd first, then PowerShell 7: the walk takes PowerShell 7, cmd named before it', 'seven', ['cmd', 'pwsh7'], {}, '7', 'True', ''],
      ['the default order, no PowerShell 7 and Windows PowerShell AllSigned', 'none', undefined, { machine: { [WINDOWS_KEY]: allSigned } }, 'none', 'True', 'pwsh7: PowerShell 7 is not at its standard path or in its Store package, of version 7 or later|powershell: its Group Policy execution policy is AllSigned, which runs no unsigned script file'],
      ["the default order, PowerShell 7's own AllSigned", 'seven', undefined, { machine: { [CORE_KEY]: allSigned } }, '5.1', 'False', 'pwsh7: its Group Policy execution policy is AllSigned, which runs no unsigned script file'],
    ]
    const got = rows.map(([name, folder, order, hives], i) => {
      const state = stateWith(`walk-${i}`, order === undefined ? undefined : machine.shellOrderText(order, 1))
      const script = [...machine.READ_GROUP_POLICY, `$state = ${lit(state)}`, `$windowShell = ${lit(WINDOWS_POWERSHELL)}`, ...machine.WINDOW_SHELL_RULE, '"SHELL=" + $windowShell', '"CMD=" + $cmdBefore', '"PASSED=" + ($shellPassed -join "|")'].join('\r\n')
      const out = ps(stoodIn(script, pf[folder], hives))
      const shell = said(out, 'SHELL')
      const seven = join(pf[folder], 'PowerShell', '7', 'pwsh.exe')
      const chose = shell === WINDOWS_POWERSHELL ? '5.1' : shell === seven ? '7' : shell === '' ? 'none' : `other: ${shell}`
      return [name, chose, said(out, 'CMD'), said(out, 'PASSED')]
    })
    assert.deepEqual(got, rows.map(([name, , , , chose, cmd, passed]) => [name, chose, cmd, passed]))
  })
})

describe('which parent is a slot runner', { skip: !isWindows && 'Windows only', concurrency: false }, () => {
  test('Test-SlotShell, each process compared whole: Windows PowerShell by its name, PowerShell 7 at its standard path alone', () => {
    const rows = [
      ['Windows PowerShell', 'powershell.exe', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', true, 'slot'],
      ['Windows PowerShell, its path unread', 'powershell.exe', null, true, 'slot'],
      ['PowerShell 7 at its standard path', 'pwsh.exe', STANDARD, true, 'slot'],
      ['PowerShell 7 at its standard path, in other case', 'PWSH.EXE', STANDARD.toUpperCase(), true, 'slot'],
      ['PowerShell 7 at its standard path, where the rule finds none there', 'pwsh.exe', STANDARD, false, 'no'],
      ["the Store's pwsh.exe, where the rule takes it", 'pwsh.exe', 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.6.11.0_x64__8wekyb3d8bbwe\\pwsh.exe', true, 'slot', 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.6.11.0_x64__8wekyb3d8bbwe\\pwsh.exe'],
      ["the Store's pwsh.exe, where the rule takes none", 'pwsh.exe', 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.6.11.0_x64__8wekyb3d8bbwe\\pwsh.exe', false, 'no'],
      ['a preview', 'pwsh.exe', 'C:\\Program Files\\PowerShell\\7-preview\\pwsh.exe', true, 'no'],
      ["scoop's", 'pwsh.exe', 'C:\\Users\\u\\scoop\\apps\\pwsh\\current\\pwsh.exe', true, 'no'],
      ['a pwsh.exe whose path is unread', 'pwsh.exe', null, true, 'no'],
      ['cmd.exe', 'cmd.exe', 'C:\\Windows\\System32\\cmd.exe', true, 'no'],
    ]
    const lines = rows.map(([, name, path, ok, , pwsh], i) => [
      // As PWSH_RULE leaves them: `$pwshRun` is the path a running PowerShell 7 has, which SLOT_SHELL compares.
      `$pwshRun = ${lit(pwsh ?? STANDARD)}`,
      `$pwshOk = $${ok}`,
      ...machine.SLOT_SHELL,
      `"row${i}=" + $(if (Test-SlotShell ([pscustomobject]@{ Name = ${lit(name)}; ExecutablePath = ${path === null ? '$null' : lit(path)} })) { 'slot' } else { 'no' })`,
    ])
    const out = ps(lines.flat().join('\r\n'))
    assert.deepEqual(rows.map(([what], i) => [what, said(out, `row${i}`)]), rows.map(([what, , , , expected]) => [what, expected]))
  })

  /**
   * The probe's slot look (FIND_SLOT) over a stood-in table: this session's claude.exe 100 under `parent` (pid 20), the
   * probe under claude.exe; PowerShell 7's standard path stood in for PWSH_RULE's reading. 'slot' (a slot runner, its
   * script hashed: none is there, so its hash error says so), 'seen' (claude-slot.ps1 run some other way), or 'none'.
   */
  function slotLook(parent, stoodPath = STANDARD) {
    const [name, path, line] = parent
    const stood = ['$pwsh = ' + lit(stoodPath), '$pwshRun = ' + lit(stoodPath), '$pwshOk = $true'].join('\r\n')
    const probe = machine.probeScript({ ids: [W], configDirs: [] })
    assert.equal(probe.split(machine.PWSH_RULE.join('\r\n')).length, 2, 'the probe reads PowerShell 7 once')
    const out = ps([
      '$stubT0 = [DateTime]::new(2026, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)',
      'function New-StubProc($id, $parent, $seconds, $name, $line, $path) { [pscustomobject]@{ ProcessId = [uint32]$id; ParentProcessId = [uint32]$parent; Name = $name; CreationDate = $stubT0.AddSeconds($seconds); CommandLine = $line; ExecutablePath = $path } }',
      '$stubTable = @{}',
      `$stubTable[20] = New-StubProc 20 10 1 ${lit(name)} ${lit(line)} ${path === null ? '$null' : lit(path)}`,
      `$stubTable[100] = New-StubProc 100 20 2 'claude.exe' '"C:\\Users\\u\\.local\\bin\\claude.exe" --resume 00000000-0000-4000-a000-000000000001' 'C:\\Users\\u\\.local\\bin\\claude.exe'`,
      `$stubTable[[int]$PID] = New-StubProc $PID 100 900 'powershell.exe' ${lit(`${WINDOWS_POWERSHELL} -NoProfile -NonInteractive -EncodedCommand AAAA`)} ${lit(WINDOWS_POWERSHELL)}`,
      'function Get-CimInstance {',
      '  param([string]$ClassName, [string]$Filter, [string[]]$Property)',
      "  if ($ClassName -eq 'Win32_OperatingSystem') { return [pscustomobject]@{ FreePhysicalMemory = 1048576 } }",
      "  if ($ClassName -ne 'Win32_Process') { throw ('the stand-in answers no ' + $ClassName) }",
      '  if ([string]::IsNullOrEmpty($Filter)) { return @($stubTable.Values) }',
      "  if ($Filter -notmatch '^ProcessId = (\\d+)$') { throw ('the stand-in answers no filter ' + $Filter) }",
      '  return $stubTable[[int]$Matches[1]]',
      '}',
      'function Start-Sleep { param([int]$Milliseconds, [int]$Seconds) }',
      probe.split(machine.PWSH_RULE.join('\r\n')).join(stood),
    ].join('\r\n'))
    const answer = machine.parseProbe(out)
    assert.ok(!('error' in answer), `${'error' in answer ? answer.error : ''}\n${out}`)
    return answer.slot !== null ? 'slot' : answer.slotSeen ? 'seen' : 'none'
  }

  test("the probe's slot look, each parent compared whole: PowerShell 7 at its standard path or Windows PowerShell, -File and the script's absolute path", () => {
    const script = 'C:\\Users\\u\\AppData\\Local\\claude-self-tools\\claude-slot.ps1'
    const spaced = 'C:\\Users\\u x\\AppData\\Local\\claude-self-tools\\claude-slot.ps1'
    const store = 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.6.11.0_x64__8wekyb3d8bbwe\\pwsh.exe'
    const flags = '-NoExit -NoProfile -ExecutionPolicy RemoteSigned'
    const rows = [
      ['PowerShell 7 at its standard path, -File and an absolute path', ['pwsh.exe', STANDARD, `"${STANDARD}" ${flags} -File ${script} -Idle`], 'slot'],
      ['PowerShell 7 at its standard path, the path quoted', ['pwsh.exe', STANDARD, `"${STANDARD}" ${flags} -File "${spaced}" -Idle`], 'slot'],
      ["the Store's pwsh.exe, where the rule takes it, -File and an absolute path", ['pwsh.exe', store, `"${store}" ${flags} -File ${script} -Idle`], 'slot', store],
      ["the Store's pwsh.exe, where the rule takes none, -File and an absolute path", ['pwsh.exe', store, `"${store}" ${flags} -File ${script} -Idle`], 'seen'],
      ['a pwsh.exe whose path is unread', ['pwsh.exe', null, `pwsh.exe ${flags} -File ${script} -Idle`], 'seen'],
      ['PowerShell 7 at its standard path, -f', ['pwsh.exe', STANDARD, `"${STANDARD}" ${flags} -f ${script} -Idle`], 'seen'],
      ['PowerShell 7 at its standard path, a relative path', ['pwsh.exe', STANDARD, `"${STANDARD}" ${flags} -File claude-slot.ps1 -Idle`], 'seen'],
      ['Windows PowerShell, -File and an absolute path', ['powershell.exe', WINDOWS_POWERSHELL, `${WINDOWS_POWERSHELL} ${flags} -File ${script} -Idle`], 'slot'],
      ['Windows PowerShell, -f', ['powershell.exe', WINDOWS_POWERSHELL, `${WINDOWS_POWERSHELL} ${flags} -f ${script} -Idle`], 'seen'],
      ['a PowerShell 7 tab running no slot runner', ['pwsh.exe', STANDARD, `"${STANDARD}" -NoExit`], 'none'],
    ]
    assert.deepEqual(rows.map(([name, parent, , stoodPath]) => [name, slotLook(parent, stoodPath)]), rows.map(([name, , expected]) => [name, expected]))
  })
})

describe('the module path line of the slot runner and the layout script, in each PowerShell', { skip: !isWindows && 'Windows only', concurrency: false }, () => {
  /** The line, out of a script file: its one PSModulePath line. */
  const lineOf = file => {
    const text = readFileSync(join(ROOT, 'plugins', 'self-switch', 'slot', file), 'utf8')
    const lines = text.split('\n').filter(line => !line.startsWith('#') && line.includes('$env:PSModulePath ='))
    assert.equal(lines.length, 1, `${file} sets PSModulePath on one line`)
    return lines[0]
  }
  const run = (line, shell) => said(ps(['$env:PSModulePath = "X:\\made-by-its-host"', line, '"PATH=" + $env:PSModulePath'].join('\r\n'), shell), 'PATH')
  const own = () => said(ps([machine.PSMODULEPATH_RESET, '"PATH=" + $env:PSModulePath'].join('\r\n')), 'PATH')

  test("Windows PowerShell 5.1: set to its own three module folders", () => {
    const rows = ['claude-slot.ps1', 'claude-layout.ps1'].map(file => [file, run(lineOf(file), WINDOWS_POWERSHELL)])
    assert.deepEqual(rows, ['claude-slot.ps1', 'claude-layout.ps1'].map(file => [file, own()]))
  })

  test(`PowerShell 7 at its standard path: left as its host made it${existsSync(PWSH) ? '' : ' (not on this machine)'}`, { skip: (isWindows && !existsSync(PWSH) && 'PowerShell 7 is not at its standard path on this machine') || (isWindows && policySkip(PWSH)) }, () => {
    const rows = ['claude-slot.ps1', 'claude-layout.ps1'].map(file => [file, run(lineOf(file), PWSH)])
    assert.deepEqual(rows, [
      ['claude-slot.ps1', 'X:\\made-by-its-host'],
      ['claude-layout.ps1', 'X:\\made-by-its-host'],
    ])
  })
})

describe("the layout script's choice for its tabs, -WhatIf only", { skip: !isWindows && 'Windows only', concurrency: false }, () => {
  test('each row compared whole: the PowerShell it says, and every wt string running the slot runner in it', () => {
    const layout = readFileSync(join(ROOT, 'plugins', 'self-switch', 'slot', 'claude-layout.ps1'), 'utf8')
    const home = join(work, 'home')
    const local = join(work, 'local')
    const folder = join(work, 'a folder')
    mkdirSync(join(local, 'claude-self-tools'), { recursive: true })
    mkdirSync(folder, { recursive: true })
    const placement = join(work, 'placement.json')
    writeFileSync(placement, JSON.stringify({ v: 1, layout: [{ window: 'w1', tabs: ['t1', 't2'], folder }] }))
    const env = { SystemRoot: process.env.SystemRoot ?? 'C:\\Windows', USERPROFILE: home, LOCALAPPDATA: local, PATH: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'), NO_COLOR: '1' }
    fence(env, work)
    const rows = [
      ['PowerShell 7 there, of version 7 or later', 'seven', {}, '7'],
      ['no pwsh.exe there', 'none', {}, '5.1'],
      ['a pwsh.exe of a version under 7', 'old', {}, '5.1'],
      ["PowerShell 7's Group Policy AllSigned", 'seven', { machine: { [CORE_KEY]: { EnableScripts: 1, ExecutionPolicy: 'AllSigned' } } }, '5.1'],
    ]
    const got = rows.map(([name, which, hives], i) => {
      const copy = join(work, `layout-${i}.ps1`)
      writeFileSync(copy, stoodIn(layout, pf[which], hives))
      const ran = spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', copy, '-Placement', placement], { env, encoding: 'utf8', windowsHide: true, timeout: 60_000 })
      const out = `${ran.stdout}${ran.stderr}`
      const shell = /^claude-layout: each tab runs the slot runner in (.*?)\r?$/m.exec(out)?.[1]
      const seven = join(pf[which], 'PowerShell', '7', 'pwsh.exe')
      const chose = shell === WINDOWS_POWERSHELL ? '5.1' : shell === seven ? '7' : `other: ${shell}`
      const tabs = (out.match(/ wt\.exe .*$/gm) ?? []).map(line => line.includes(` -- ${machine.wtArgument(shell ?? '')} -NoExit -NoProfile -ExecutionPolicy RemoteSigned -File `))
      return [name, ran.status, chose, tabs]
    })
    assert.deepEqual(got, rows.map(([name, , , chose]) => [name, 0, chose, [true, true]]))
  })
})
