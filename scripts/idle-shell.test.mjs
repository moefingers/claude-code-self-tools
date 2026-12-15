// The PowerShell tool's parser and short-lived shells, as the probe's own lines read them, run for real in Windows
// PowerShell 5.1 (as the plugins run the probe), with only the process table stood in for (#146):
// - Get-Parser: which command lines are the PowerShell tool's parser (`exact`), shaped like it (`flags`), or neither.
// - The whole probe over a stood-in table (Get-CimInstance and Start-Sleep defined as functions, which PowerShell runs
//   before its cmdlets of the same name): READ_SHELL_AGAIN reads each shell under the session again once, 300 ms later,
//   dropping one gone or whose pid another process took; the parser at rest is not read again; and the answer, judged
//   by exitBlockers and safePoint as self-exit, self-restart and self-switch judge it, holds on what still runs.
// Each run is one powershell.exe, one at a time, with a time limit. Run with `node --test "scripts/*.test.mjs"`.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { stubWork, WINDOWS_POWERSHELL } from './stub.mjs'
import { ROOT } from './sync-shared.mjs'

const machine = await import(pathToFileURL(join(ROOT, 'shared', 'hooks', 'machine.ts')).href)
const isWindows = process.platform === 'win32'

/** A session id made up for these tests. */
const W = '6b1f0c2e-9d4a-4c7e-8f3b-2a5d7e9c1b04'

/** `text` as -EncodedCommand carries it: UTF-16LE, base64. */
const encoded = text => Buffer.from(text, 'utf16le').toString('base64')

/** A bootstrap of the parser's shape: PARSER_START, a body, then PARSER_END. */
const BODY = "\nfunction Write-Result($Json) { $Json }\n};$realInput=[Console]::In;[Console]::SetIn([IO.StringReader]::new('YQ=='));$null=&$parseScript;"
const PARSER = encoded(machine.PARSER_START + BODY + machine.PARSER_END)
const PWSH = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'
const POWERSHELL = 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const FLAGS = '-NoProfile -NonInteractive -NoLogo -EncodedCommand'
/** The PowerShell tool's own command, as Claude Code runs each one (a background job too), under a cmd.exe. */
const TOOL_COMMAND = `"${PWSH}"  -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$__claudeCodeScript = $env:CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT; $env:CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT = $null"`

let work

before(() => {
  if (isWindows) work = stubWork('idle-shell-')
})

after(() => {
  if (work !== undefined) rmSync(work, { recursive: true, force: true })
})

/** Runs `script` in Windows PowerShell 5.1, as the plugins do (no profile, Bypass), within 60 s; its output. */
function ps(script) {
  const file = join(work, `run-${Math.random().toString(16).slice(2)}.ps1`)
  writeFileSync(file, script)
  const ran = spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`)
  return ran.stdout
}

/** `text` as a single-quoted PowerShell literal. */
const lit = text => `'${String(text).split("'").join("''")}'`

describe('Get-Parser: the PowerShell tool\'s parser by its command line and its bootstrap', { skip: !isWindows && 'Windows only' }, () => {
  test('each command line, compared whole', () => {
    const rows = [
      ["Claude Code's parser, pwsh.exe by its quoted path", 'pwsh.exe', `"${PWSH}" ${FLAGS} ${PARSER}`, 'exact'],
      ['the same in Windows PowerShell, its path unquoted', 'powershell.exe', `${POWERSHELL} ${FLAGS} ${PARSER}`, 'exact'],
      ['its name alone', 'pwsh.exe', `pwsh.exe ${FLAGS} ${PARSER}`, 'exact'],
      ['its name in capitals', 'PWSH.EXE', `"C:\\PS\\PWSH.EXE" ${FLAGS} ${PARSER}`, 'exact'],
      ['another bootstrap start', 'pwsh.exe', `"${PWSH}" ${FLAGS} ${encoded(`trap{exit 2};${BODY}${machine.PARSER_END}`)}`, 'flags'],
      ['another bootstrap end', 'pwsh.exe', `"${PWSH}" ${FLAGS} ${encoded(`${machine.PARSER_START}${BODY}while($true){}`)}`, 'flags'],
      ['the start and the end, but not at its start', 'pwsh.exe', `"${PWSH}" ${FLAGS} ${encoded(`Start-Job {};${machine.PARSER_START}${BODY}${machine.PARSER_END}`)}`, 'flags'],
      ['the start and the end, then more', 'pwsh.exe', `"${PWSH}" ${FLAGS} ${encoded(`${machine.PARSER_START}${BODY}${machine.PARSER_END};Start-Sleep 60`)}`, 'flags'],
      ['base64 that decodes to nothing whole', 'pwsh.exe', `"${PWSH}" ${FLAGS} QQ`, 'flags'],
      ['a flag more', 'pwsh.exe', `"${PWSH}" -NoProfile -NonInteractive -NoLogo -ExecutionPolicy Bypass -EncodedCommand ${PARSER}`, 'none'],
      ['the flags in another order', 'pwsh.exe', `"${PWSH}" -NonInteractive -NoProfile -NoLogo -EncodedCommand ${PARSER}`, 'none'],
      ['a flag in another case', 'pwsh.exe', `"${PWSH}" -noprofile -NonInteractive -NoLogo -EncodedCommand ${PARSER}`, 'none'],
      ['something after the bootstrap', 'pwsh.exe', `"${PWSH}" ${FLAGS} ${PARSER} -File x.ps1`, 'none'],
      ["the tool's own command (a background job too)", 'pwsh.exe', TOOL_COMMAND, 'none'],
      ["these plugins' own probe", 'powershell.exe', `${POWERSHELL} -NoProfile -NonInteractive -EncodedCommand ${encoded(machine.STDIN_BOOTSTRAP)}`, 'none'],
      ['a quoted path whose file only ends in pwsh.exe', 'pwsh.exe', `"C:\\tools\\notpwsh.exe" ${FLAGS} ${PARSER}`, 'none'],
      ["bash.exe with the parser's line", 'bash.exe', `"${PWSH}" ${FLAGS} ${PARSER}`, 'none'],
      ['no command line (another user\'s process)', 'pwsh.exe', '', 'none'],
    ]
    const lines = rows.map(([, name, line], i) => `$r = Get-Parser ([pscustomobject]@{ Name = ${lit(name)}; CommandLine = ${lit(line)} }); "row${i}=" + $(if ($null -eq $r) { 'none' } else { $r })`)
    const out = ps([...machine.GET_PARSER, ...lines].join('\r\n'))
    const got = rows.map(([what], i) => [what, new RegExp(`^row${i}=(\\w+)\\r?$`, 'm').exec(out)?.[1]])
    assert.deepEqual(got, rows.map(([what, , , expected]) => [what, expected]))
  })
})

/** The stood-in table: each row `[pid, parent, seconds after a fixed start, name, command line]`. */
function table(rows) {
  return rows.map(([id, parent, seconds, name, line]) => `$stubBefore[[int]${id}] = New-StubProc ${id} ${parent} ${seconds} ${lit(name)} ${lit(line)}`)
}

/**
 * The whole probe (this session's id, no config folder, no state: as the exit's pre-check runs it), over `before`
 * (rows of `table`; `$PID`, the probe, is put under the session's claude.exe 100), with Win32_Process read again from
 * `after`, a list of `[pid, seconds]` (a pid not in it is gone). Its answer, the pids read again, and the sleeps.
 */
function probeOver(before, after) {
  const out = ps([
    '$stubT0 = [DateTime]::new(2026, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)',
    'function New-StubProc($id, $parent, $seconds, $name, $line) { [pscustomobject]@{ ProcessId = [uint32]$id; ParentProcessId = [uint32]$parent; Name = $name; CreationDate = $stubT0.AddSeconds($seconds); CommandLine = $line; ExecutablePath = $null } }',
    '$stubBefore = @{}',
    '$stubAfter = @{}',
    '$stubAsked = New-Object System.Collections.ArrayList',
    '$stubSlept = New-Object System.Collections.ArrayList',
    ...table(before),
    `$stubBefore[[int]$PID] = New-StubProc $PID 100 900 'powershell.exe' ${lit(`${POWERSHELL} -NoProfile -NonInteractive -EncodedCommand ${encoded(machine.STDIN_BOOTSTRAP)}`)}`,
    ...after.map(([id, seconds]) => `$stubAfter[[int]${id}] = New-StubProc ${id} ($stubBefore[[int]${id}].ParentProcessId) ${seconds} ($stubBefore[[int]${id}].Name) ($stubBefore[[int]${id}].CommandLine)`),
    'function Get-CimInstance {',
    '  param([string]$ClassName, [string]$Filter, [string[]]$Property)',
    "  if ($ClassName -eq 'Win32_OperatingSystem') { return [pscustomobject]@{ FreePhysicalMemory = 1048576 } }",
    "  if ($ClassName -ne 'Win32_Process') { throw ('the stand-in answers no ' + $ClassName) }",
    '  if ([string]::IsNullOrEmpty($Filter)) { return @($stubBefore.Values) }',
    "  if ($Filter -notmatch '^ProcessId = (\\d+)$') { throw ('the stand-in answers no filter ' + $Filter) }",
    '  $stubId = [int]$Matches[1]',
    '  [void]$stubAsked.Add($stubId)',
    '  return $stubAfter[$stubId]',
    '}',
    'function Start-Sleep { param([int]$Milliseconds, [int]$Seconds) [void]$stubSlept.Add($Milliseconds) }',
    machine.probeScript({ ids: [W], configDirs: [] }),
    '"ASKED=" + ((@($stubAsked) | Sort-Object) -join ",")',
    '"SLEPT=" + (@($stubSlept) -join ",")',
  ].join('\r\n'))
  const probe = machine.parseProbe(out)
  assert.ok(!('error' in probe), `${'error' in probe ? probe.error : ''}\n${out}`)
  return { probe, asked: /^ASKED=(.*?)\r?$/m.exec(out)?.[1], slept: /^SLEPT=(.*?)\r?$/m.exec(out)?.[1] }
}

/** The session above the probe: Windows Terminal's powershell.exe 20, this session's claude.exe 100. */
const SESSION = [
  [20, 10, 1, 'powershell.exe', 'powershell.exe -NoExit'],
  [100, 20, 2, 'claude.exe', '"C:\\Users\\u\\.local\\bin\\claude.exe" --resume 00000000-0000-4000-a000-000000000001'],
]
/** The parser at rest, right under claude.exe 100, and its console host. */
const PARSER_AT_REST = [
  [600, 100, 600, 'pwsh.exe', `"${PWSH}" ${FLAGS} ${PARSER}`],
  [601, 600, 601, 'conhost.exe', '\\??\\C:\\WINDOWS\\system32\\conhost.exe 0x4'],
]

describe('the probe over a stood-in process table', { skip: !isWindows && 'Windows only', concurrency: false }, () => {
  test('row by row, compared whole: what the answer keeps, and what holds an exit, a restart and a switch', () => {
    const { probe, asked, slept } = probeOver(
      [
        ...SESSION,
        ...PARSER_AT_REST,
        // A background PowerShell job: cmd.exe, its console host, pwsh.exe -Command.
        [610, 100, 610, 'cmd.exe', `C:\\WINDOWS\\System32\\cmd.exe /d /s /c ""C:\\WINDOWS\\System32\\chcp.com" 65001 >nul & ${TOOL_COMMAND}"`],
        [611, 610, 611, 'conhost.exe', '\\??\\C:\\WINDOWS\\system32\\conhost.exe 0x4'],
        [612, 610, 612, 'pwsh.exe', TOOL_COMMAND],
        // A background Bash job.
        [615, 100, 615, 'bash.exe', '"C:\\Program Files\\Git\\bin\\bash.exe" -c -l "sleep 60"'],
        // Helpers, each a plugin's probe: gone 300 ms later; its pid another process's by then; still there.
        [620, 100, 620, 'powershell.exe', `${POWERSHELL} -NoProfile -NonInteractive -EncodedCommand ${encoded(machine.STDIN_BOOTSTRAP)}`],
        [625, 100, 625, 'powershell.exe', `${POWERSHELL} -NoProfile -NonInteractive -EncodedCommand ${encoded(machine.STDIN_BOOTSTRAP)}`],
        [630, 100, 630, 'powershell.exe', `${POWERSHELL} -NoProfile -NonInteractive -EncodedCommand ${encoded(machine.STDIN_BOOTSTRAP)}`],
        // Shaped like the parser by its flags alone: another bootstrap.
        [640, 100, 640, 'pwsh.exe', `"${PWSH}" ${FLAGS} ${encoded('trap{exit 1};Start-Sleep 60')}`],
        // Another session's parser, under its own claude.exe.
        [900, 20, 3, 'claude.exe', '"C:\\Users\\u\\.local\\bin\\claude.exe" --resume 00000000-0000-4000-a000-000000000002'],
        [650, 900, 650, 'pwsh.exe', `"${PWSH}" ${FLAGS} ${PARSER}`],
        // A heavy-slot job: its own class, never read again.
        [660, 100, 660, 'bash.exe', 'bash.exe /c/Users/u/.claude/tools/heavy-slot.sh pnpm test'],
      ],
      [[612, 612], [615, 615], [625, 999], [630, 630], [640, 640]],
    )
    assert.equal(asked, '612,615,620,625,630,640', 'each shell under the session read again, but the parser at rest')
    assert.equal(slept, '300', 'one wait of 300 ms')
    const exit = machine.exitBlockers({ crons: [], busy: probe, agents: [] }).map(b => b.id)
    const reasons = machine.safePoint(probe, { isReadable: true, markers: [], trees: [] }, []).reasons
    const row = (what, pid) => {
      const p = probe.procs.find(q => q.pid === pid)
      const named = p !== undefined && reasons.some(r => r.includes(`${p.name} ${pid}`))
      const exits = exit.includes(String(pid))
      return [what, p === undefined ? 'gone' : (p.parser ?? '-'), exits ? 'holds' : '-', exits || named ? 'holds' : '-', named ? 'holds' : '-']
    }
    assert.deepEqual(
      [
        row("the PowerShell tool's parser at rest", 600),
        row('a background PowerShell job', 612),
        row('a background Bash job', 615),
        row('a helper gone within 300 ms', 620),
        row('a helper whose pid another process took within 300 ms', 625),
        row('a helper still there 300 ms later', 630),
        row('shaped like the parser by its flags alone', 640),
        row("another session's parser", 650),
        row('a heavy-slot job', 660),
      ],
      [
        // what, in the answer (its parser mark), exit, restart, switch
        ["the PowerShell tool's parser at rest", 'exact', '-', '-', '-'],
        ['a background PowerShell job', '-', 'holds', 'holds', 'holds'],
        ['a background Bash job', '-', 'holds', 'holds', 'holds'],
        ['a helper gone within 300 ms', 'gone', '-', '-', '-'],
        ['a helper whose pid another process took within 300 ms', 'gone', '-', '-', '-'],
        ['a helper still there 300 ms later', '-', 'holds', 'holds', 'holds'],
        ['shaped like the parser by its flags alone', 'flags', 'holds', 'holds', 'holds'],
        ["another session's parser", 'exact', '-', '-', '-'],
        ['a heavy-slot job', '-', 'holds', 'holds', 'holds'],
      ],
    )
  })

  test('with nothing under the session but the parser at rest, nothing is read again and nothing waits; it is clear', () => {
    const { probe, asked, slept } = probeOver([...SESSION, ...PARSER_AT_REST, [400, 100, 400, 'node.exe', 'node.exe mcp-server.js']], [])
    assert.equal(asked, '')
    assert.equal(slept, '')
    assert.deepEqual(machine.exitBlockers({ crons: [], busy: probe, agents: [] }), [])
    assert.deepEqual(machine.safePoint(probe, { isReadable: true, markers: [], trees: [] }, []), { verdict: 'clear', reasons: [] })
  })

  test('READ_SHELL_AGAIN runs once the session is found, before anything reads the table for the answer', () => {
    const lines = machine.probeScript({ ids: [W], configDirs: [] }).split('\r\n')
    const at = lines.indexOf(machine.READ_SHELL_AGAIN[0])
    assert.ok(at > lines.indexOf('$session = $null') && at > lines.lastIndexOf('    $session = $up'), 'after the session walk')
    assert.ok(at < lines.indexOf('$slot = $null') && at < lines.indexOf('$procs = New-Object System.Collections.ArrayList'), 'before the slot and the answer')
    assert.deepEqual(lines.slice(at, at + machine.READ_SHELL_AGAIN.length), [...machine.READ_SHELL_AGAIN])
    assert.ok(lines.indexOf('function Get-Parser($p) {') < at, 'Get-Parser defined before it')
    assert.ok(lines.includes('  if ($null -ne $parser) { $o["parser"] = $parser }'), 'each process carries its mark')
  })
})
