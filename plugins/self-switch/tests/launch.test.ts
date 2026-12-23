// The shared launcher (launch, in the shared machine code), as text: what each place's script checks,
// in what order, what it never does, and its answer; the transport a replacing launch picks; and the
// one helper that builds every path named by an id. No script runs here: scripts/claude-launch.test.mjs
// runs claude-launch.ps1 against a stub claude.exe.
import { describe, expect, test } from 'claude-code/testing'
import {
  ACCOUNT_CHECK,
  ACCOUNT_COPY_RESOLVE,
  ACCOUNT_SKIP_VAR,
  cmdWindowParts,
  LAUNCH_ENV_CLEAR,
  LAUNCH_ENV_DROP,
  LAUNCH_ENV_SET,
  windowBeganPath,
  windowCmdPath,
  asciiBase64,
  claimCheckScript,
  colorPath,
  type LaunchColor,
  idPath,
  INSTALL_HAND_COPY,
  INSTALL_LAUNCHER,
  launchHandPath,
  launchScriptPath,
  LAUNCH_SCRIPT_VERSION,
  PANE_LOOKS_VERSION,
  PANE_REMOTE_VERSION,
  PANE_VERSION,
  FIND_CLAUDE,
  PROMPT_CHECK,
  PROMPT_REFUSED_EXIT,
  launchFolderFault,
  launchFolderSaid,
  LAUNCH_SCRIPT_TEXT,
  idPathOrNone,
  launch,
  LAUNCH_SCRIPT_SHA256,
  launchScriptText,
  type LaunchChecks,
  type LaunchInput,
  lanesUpdateScript,
  leftScript,
  panePath,
  paneTicket,
  paneTicketPath,
  parseLaunch,
  parseProbe,
  pendingPath,
  paneNoLeft,
  pickLaunchTransport,
  type Probe,
  probeScript,
  PSMODULEPATH_RESET,
  RECHECK,
  releaseScript,
  selfcheckPath,
  SLOT_NOT_RECOGNISED,
  SLOT_SCRIPT_SHA256,
  STDIN_BOOTSTRAP,
  wakePath,
  PWSH_PATH,
  pwshPath,
  parsePane,
  readPlacement,
  WRAPPER_UNUSED_EXIT,
  WRAPPER_SCRIPT_SHA256,
  WRAPPER_SCRIPT_TEXT,
  windowScriptPath,
  windowSignalName,
  wrapperScriptPath,
  wtTabLine,
  wtTabLines,
  wtTabParts,
  WINDOW_SHELL_RULE,
  LAUNCH_ID,
  LAUNCH_DEADLINE_MS,
  placeAfter,
  WINDOW_START_MS,
} from '../hooks/machine'
import { decode, ELSEWHERE, ft, inSlot, LAUNCH, machine, NOW, PERMISSION_FLAGS, type RawProbe, REPO, T, W } from './fixtures'

const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const STATE = 'C:\\Users\\u\\AppData\\Local\\claude-self-tools'
const CONFIG = 'C:\\Users\\u\\.claude'
const OTHER_CONFIG = 'D:\\other cfg'
const TOKEN = '00000000-0000-4000-a000-000000000001'
const SLOT = `20-${ft(1)}`

/** A launch: T resumed in its folder, under a launch's claim, after this session's claude.exe 100. */
const input = (change: Partial<LaunchInput> = {}): LaunchInput => ({
  powershell: POWERSHELL,
  kind: 'resume',
  id: T,
  folder: ELSEWHERE,
  claim: LAUNCH,
  configDirs: [CONFIG, OTHER_CONFIG],
  stateDir: STATE,
  where: { window: true },
  waitForExit: { pid: 100, created: ft(2) },
  maxSessions: 12,
  heavySlotRoot: null,
  ...change,
})

/** A launch that waits for nothing: a steward's, or a start. */
function noWait(change: Partial<LaunchInput> = {}): LaunchInput {
  const { waitForExit, ...rest } = input(change)
  void waitForExit
  return rest
}

/** A start's launch: a new id and name in a window, its id checked new, after nothing. */
const START = noWait({ kind: 'start', name: 'lane-x', checks: { fresh: true, floor: true, input: true } })

/** The checks a launch of another process must ask for, typed as the launcher takes them (`input` is `true` or a waiver, never `false`). */
const ANOTHER: LaunchChecks = { floor: true, input: true, live: true }

/** Every place a launch goes in this version, one script each. */
const SCRIPTS: [string, string][] = [
  ['the window', launchScriptText(input())],
  ['the window, a left record checked', launchScriptText(input({ left: { exitAt: NOW - 60_000 } }))],
  ['the window, not waiting, NOT LIVE checked now', launchScriptText(noWait({ checks: ANOTHER }))],
  ['the window, a start', launchScriptText(START)],
  ['this tab', launchScriptText(input({ where: { pane: { token: TOKEN } }, now: NOW }))],
  ["this pane's slot", launchScriptText(input({ where: { slot: SLOT }, claim: `slot:${SLOT}` }))],
  ["'auto' (self-restart's)", launchScriptText(input({ id: W, folder: REPO, where: 'auto' }))],
  ['an idle slot elsewhere, a resume', launchScriptText(noWait({ where: { slot: SLOT }, claim: `slot:${SLOT}`, checks: ANOTHER, left: { size: 12, mtime: 34 } }))],
  ['an idle slot elsewhere, a start', launchScriptText(noWait({ kind: 'start', name: 'lane-x', where: { slot: SLOT }, claim: `slot:${SLOT}`, checks: { fresh: true, floor: true, input: true }, heavySlotRoot: 'O:\\heavy' }))],
  ['a tab, a resume that waits', launchScriptText(input({ where: { tab: { window: 'claude-1', title: 'tab one' } }, claim: `launch:${T}`, left: { exitAt: NOW - 60_000 } }))],
  ['a tab, a start', launchScriptText(noWait({ kind: 'start', name: 'lane-x', where: { tab: { window: 'claude-4', title: 'lane-x', pos: [960, 540], size: [160, 42] } }, claim: `launch:${T}`, checks: { fresh: true, floor: true, input: true } }))],
  ['a named window', launchScriptText(noWait({ where: { window: { name: 'claude-overflow', pos: [1920, 0], size: [140, 60] } }, claim: `launch:${T}`, checks: ANOTHER }))],
]

/** The window's own script, as it is put in the launch script: one single-quoted literal, its quotes doubled. */
function innerOf(script: string): string {
  const from = script.indexOf("$inner = '") + "$inner = '".length
  const to = script.indexOf("'\r\n", from + 1)
  let end = from
  // The literal ends at the first single quote that isn't doubled.
  for (let i = from; i < script.length; i += 1) {
    if (script[i] === "'" && script[i + 1] === "'") {
      i += 1
      continue
    }
    if (script[i] === "'") {
      end = i
      break
    }
  }
  expect(to).toBeGreaterThan(from)
  return script.slice(from, end).split("''").join("'")
}

/** The account look's lines, indented as they may be in a script. */
const LOOK: readonly string[] = ACCOUNT_CHECK.map(line => line.trim())
/** The look's own script blocks, by name: the very lines ACCOUNT_CHECK defines them with (none where it has none). */
const LOOK_BLOCKS = new Map(['at', 'uuid'].flatMap(name => LOOK.filter(line => line.startsWith('$' + name + ' = {')).map((line): [string, string] => [name, line])))
/**
 * The lines outside the look that may name either, for a value of their own: the copy resolver's, and those a launch with no
 * look has too (a start's). The look is a function that sets both names itself before it calls them, so these reach neither.
 */
const OTHER_NAMING: ReadonlySet<string> = new Set([...ACCOUNT_COPY_RESOLVE, ...launchScriptText(START).split('\r\n')].map(line => line.trim()))
/** Every way a script names $at or $uuid: any case, any scope, in braces or not. */
const BLOCK_NAMED = /\$\{?\s*(?:\w+:)?(?:at|uuid)\b\}?/gi
/** What sets a variable by its name in words: a -Variable cmdlet or parameter, their short names, the variable: drive. */
const VARIABLE_BY_NAME = /-(?:\w*variable|[oepwi]v)\b|\b(?:sv|nv|clv|rv)[ \t]|\bvariable:|\bpsvariable\b/i
/** The look's definition lines, and what is wrong in them: they call nothing but & $at, in $uuid. */
const DEFINITIONS: ReadonlySet<string> = new Set(LOOK_BLOCKS.values())
const DEFINITION_FAULTS = [...LOOK_BLOCKS]
  .filter(([name, definition]) => /&|Start-Process|Invoke|\biex\b|(?:^|[\s;{(|])\.\s/i.test(name === 'uuid' ? definition.replace('& $at ', '') : definition))
  .map(([name]) => 'the definition of $' + name + ' calls something')
/** What one line names, worked out once for each: a launch's long packed lines are the same in every script. */
const LINE_NAMES = new Map<string, { byName: boolean; named: { text: string; call: boolean }[] }>()
function lineNames(line: string): { byName: boolean; named: { text: string; call: boolean }[] } {
  const known = LINE_NAMES.get(line)
  if (known !== undefined) return known
  // A line with no $, no & and no word that sets a variable names neither.
  const names = !/[$&]|variable|v\b/i.test(line)
    ? { byName: false, named: [] }
    : { byName: VARIABLE_BY_NAME.test(line), named: [...line.matchAll(BLOCK_NAMED)].map(named => ({ text: named[0], call: line.slice(0, named.index).endsWith('& ') })) }
  LINE_NAMES.set(line, names)
  return names
}

/**
 * Each call (&) a launch script may not make: any but claude-launch.ps1's and the window's own PowerShell's. The
 * account look's own script blocks are no fault where the script holds the look whole, line for line, defines each block once,
 * by ACCOUNT_CHECK's own line, before its first call, and calls them nowhere outside the look; where the two lines
 * themselves call nothing but & $at, in $uuid; and where nothing else names either, by any spelling, but OTHER_NAMING's
 * lines, outside the look and as the plain variable.
 */
function callFaults(script: string): string[] {
  const faults: string[] = []
  const lines = script.split(/\r?\n/)
  // A line that says how to run it by hand is words, not a call. The rest is read joined: a call may be split over two lines.
  const code = lines.filter(line => !line.includes('Write-Host')).join('\n')
  const calls: string[] = code.match(/&\s*(\$\{[^}\r\n]*\}|\$[\w:]+|'[^'\r\n]*'|"[^"\r\n]*")/g) ?? []
  let blocks = 0
  for (const call of calls) {
    if (call === '& $launchPath' || call === '& $ownShell') continue
    if (call.startsWith('& $') && LOOK_BLOCKS.has(call.slice(3))) blocks += 1
    else faults.push('a call: ' + call)
  }
  if (blocks === 0) return faults
  const trimmed = lines.map(line => line.trim())
  const from = trimmed.findIndex((_, at) => LOOK.every((line, i) => trimmed[at + i] === line))
  if (from < 0) faults.push('the look is not whole, line for line')
  faults.push(...DEFINITION_FAULTS)
  for (const [name, definition] of LOOK_BLOCKS) {
    const at = trimmed.indexOf(definition)
    const first = trimmed.findIndex(line => line !== definition && line.includes('& $' + name))
    if (at < 0 || trimmed.indexOf(definition, at + 1) >= 0) faults.push('$' + name + ' is not defined once by the line in ACCOUNT_CHECK')
    if (first >= 0 && first < at) faults.push('$' + name + ' is called before its definition')
  }
  for (const [i, line] of trimmed.entries()) {
    const { byName, named } = lineNames(lines[i] ?? '')
    if (byName) faults.push('a variable set by its name: ' + line.slice(0, 80))
    if (DEFINITIONS.has(line)) continue
    const inLook = from >= 0 && i >= from && i < from + LOOK.length
    for (const { text, call } of named) {
      if (!LOOK_BLOCKS.has(text.slice(1)) || call !== inLook || (!inLook && !OTHER_NAMING.has(line))) faults.push(text + ' in a line not its own: ' + line.slice(0, 80))
    }
  }
  return faults
}

describe('launch(): one powershellCall, the script on standard input', () => {
  test('its argv is the fixed bootstrap, never the script (never back on -EncodedCommand of the script itself)', () => {
    for (const where of [{ window: true } as const, { pane: { token: TOKEN } }, { slot: SLOT }, 'auto' as const]) {
      const claim = typeof where === 'object' && 'slot' in where ? `slot:${SLOT}` : LAUNCH
      const call = launch(input({ where, claim, now: NOW }))
      expect(call.argv.slice(0, 4)).toEqual([POWERSHELL, '-NoProfile', '-NonInteractive', '-EncodedCommand'])
      expect(call.argv).toHaveLength(5)
      expect(decode(String(call.argv[4]))).toBe(STDIN_BOOTSTRAP)
      expect(call.stdin).toBe(launchScriptText(input({ where, claim, now: NOW })))
    }
  })

  test('every script resets PSModulePath to Windows PowerShell 5.1\'s own folders before anything else runs', () => {
    // Each element in parentheses: PowerShell's comma binds tighter than +, and would make one path of the three.
    expect(PSMODULEPATH_RESET).toBe(
      '$env:PSModulePath = @(([Environment]::GetFolderPath("MyDocuments") + "\\WindowsPowerShell\\Modules"), ([Environment]::GetFolderPath("ProgramFiles") + "\\WindowsPowerShell\\Modules"), ([Environment]::GetFolderPath("System") + "\\WindowsPowerShell\\v1.0\\Modules")) -join ";"',
    )
    const others = [
      probeScript({ ids: [T], configDirs: [CONFIG], stateDir: STATE, left: true }),
      releaseScript({ stateDir: STATE, id: T, by: LAUNCH }),
      claimCheckScript({ stateDir: STATE, id: T, by: LAUNCH, configDirs: [CONFIG] }),
      leftScript({ stateDir: STATE, id: T, how: 'exit', configDirs: [CONFIG], by: 'self-switch' }),
      lanesUpdateScript({ configDir: CONFIG, name: 'lane-x', entry: { session: T, folder: ELSEWHERE, ws: 'default', at: NOW } }),
    ]
    for (const script of [...SCRIPTS.map(([, s]) => s), ...others]) {
      const lines = script.split('\r\n')
      expect(lines.indexOf(PSMODULEPATH_RESET)).toBe(2)
      expect(lines.slice(0, 2)).toEqual(["$ErrorActionPreference = 'Stop'", "$ProgressPreference = 'SilentlyContinue'"])
    }
    // The window's own script too, first thing after it sets its start signal and deletes its file (.NET calls: no
    // module loads), in Windows PowerShell alone: in PowerShell 7, 5.1's folders alone would load 5.1's copies of 7's
    // own modules through a hidden Windows PowerShell, for the window's life.
    const window = innerOf(SCRIPTS[0]?.[1] ?? '').split('\r\n')
    expect(window[0]).toMatch(/^try \{ \$launchSignal = \[Threading\.EventWaitHandle\]::OpenExisting\('[^']+'\); /)
    expect(window[1]).toMatch(/^try \{ \[IO\.File\]::Delete\('[^']+'\) \} catch \{ \}$/)
    expect(window[4]).toBe(`if ($PSVersionTable.PSEdition -ne "Core") { ${PSMODULEPATH_RESET} }`)
  })

  test('nothing but claude-launch.ps1 is ever started as claude from PowerShell: no claude.exe called, no call but & $launchPath; a cmd window (the launch shell order) runs claude.exe from its batch file alone', () => {
    for (const [name, script] of SCRIPTS) {
      // FIND_CLAUDE's own line alone, where cmd may host a window: the claude.exe its batch file runs, found as claude-launch.ps1 finds it.
      const finds = script.match(/Get-Command -Name ['"]?claude[^\r\n]*/g) ?? []
      expect([name, finds.every(found => `  ${FIND_CLAUDE[6]?.trim()}`.endsWith(found)), finds.length <= 1, finds.length === 0 || script.includes('$cmdExe = ')]).toEqual([name, true, true, true])
      // The one claude line of a cmd window: in its batch file's text, after the path the launch found.
      const claudeLines = script.split('\r\n').filter(line => / --(resume|session-id) /.test(line))
      expect([name, claudeLines.every(line => /^' \+ \[char\]34 \+ \$exe \+ \[char\]34 \+ ' --(resume|session-id) [0-9a-f-]{36}/.test(line))]).toEqual([name, true])
      // And the window's own PowerShell once claude has ended cleanly: the slot runner, -Idle, never claude. And the account look's own script blocks.
      expect([name, callFaults(script)]).toEqual([name, []])
      if (script.includes('& $ownShell')) expect(script).toContain('& $ownShell -NoExit -NoProfile -ExecutionPolicy RemoteSigned -File $slotScript -Idle')
      // And no flag of claude's at all: claude-launch.ps1 takes -Resume/-Start, -Name and -Dir.
      expect(script).not.toMatch(/&\s+\$launchPath[^\r\n]*--/)
    }
    expect(launchScriptText(input())).toContain('& $launchPath -Resume $id -Dir $folder')
    expect(launchScriptText(START)).toContain('& $launchPath -Start $id -Name $name -Dir $folder')
  })

  test('the account look\'s own script blocks are the only other calls: any other call, a block with no definition, another definition or another value for either name is a fault', () => {
    // Both blocks, or a look that has neither.
    expect([0, 2]).toContain(LOOK_BLOCKS.size)
    const full = SCRIPTS[0]?.[1] ?? ''
    // A short script stands for the full one: its first lines, its own calls, every other line that names either, and the look whole.
    const lines = full.split('\r\n')
    const script = [...lines.slice(0, 3), ...lines.filter(line => line.includes('& $launchPath') || line.includes('& $ownShell')), ...[...OTHER_NAMING].filter(line => lineNames(line).named.length > 0), ...ACCOUNT_CHECK].join('\r\n')
    expect(callFaults(script)).toEqual([])
    expect(script).toContain('& $launchPath')
    for (const name of LOOK_BLOCKS.keys()) expect([name, script.includes(' = & $' + name + ' ')]).toEqual([name, true])
    // And the full script itself, for a few of the rows.
    const inFull: [string, string][] = [
      ['& $other', full + '\r\n& $other'],
      ['a call split over two lines', full + '\r\n&\r\n$other'],
      ...[...LOOK_BLOCKS].map(([name, definition]): [string, string] => ['another value for $' + name + ' in the look', full.replace(definition, () => definition + '\r\n$' + name + ' = { }')]),
    ]
    for (const [what, text] of inFull) expect([what, text !== full, callFaults(text).length > 0]).toEqual([what, true, true])
    for (const call of ['& $other', '&$other', '&\r\n$other', '& \r\n"claude"', '& ${at}', '& $script:at', '& $At $x', "& 'claude'", '& "claude"']) expect([call, callFaults(script + '\r\n' + call).length > 0]).toEqual([call, true])
    // With neither name defined, neither may be called.
    const bare = script.split('\r\n').filter(line => !LOOK.includes(line.trim())).join('\r\n')
    expect(callFaults(bare)).toEqual([])
    for (const call of ['& $at $x', '& $uuid $x']) expect([call, callFaults(bare + '\r\n' + call).length > 0]).toEqual([call, true])
    for (const [name, definition] of LOOK_BLOCKS) {
      expect(script.split(definition)).toHaveLength(2)
      const changed: [string, string][] = [
        ['no definition', script.replace(definition, () => '')],
        ['the definition a character off', script.replace(definition, () => definition.replace('param(', 'param( '))],
        ['the definition twice', script.replace(definition, () => definition + '\r\n' + definition)],
        ['the definition after its calls', script.replace(definition, () => '') + '\r\n' + definition],
        ['a call outside the look', script + '\r\n& $' + name + ' $x'],
        ['another value after the look, by a line no launch has', script + '\r\n$' + name + ' = 1'],
        ["another line's own value inside the look", script.replace(definition, () => definition + '\r\n' + ([...OTHER_NAMING].find(line => line.startsWith('$' + name + ' = ')) ?? ''))],
        ['a line of the look gone', script.replace('$clock.Restart()', () => '')],
        ...[
          '$NAME = { }', '$NAME = $null', '$NAME += 1', '$NAME.x = 1', '$x, $NAME = 1, 2', '$script:NAME = 1', '$Global:NAME = 1', '$variable:NAME = 1',
          '${NAME} = 1', '${script:NAME} = 1', 'foreach ($NAME in 1) { }', '[ref]$NAME', 'function f($NAME) { }', 'Set-Variable NAME 1', 'set-variable -Name NAME -Value 1',
          'New-Variable NAME 1', 'sv NAME 1', 'Set-Item variable:NAME 1', 'Get-Date -OutVariable NAME', 'Get-Date -ov NAME', '1 | Tee-Object -Variable NAME',
        ]
          .flatMap(line => [line.replace('NAME', name), line.replace('NAME', name.toUpperCase())])
          .flatMap((line): [string, string][] => [['in the look: ' + line, script.replace(definition, () => definition + '\r\n' + line)], ['after it: ' + line, script + '\r\n' + line]]),
      ]
      for (const [what, text] of changed) expect([name, what, text !== script, callFaults(text).length > 0]).toEqual([name, what, true, true])
    }
  })

  test('the window hands claude-launch.ps1 every config folder it read and the left record\'s stat, so its own last look is the same (F1)', () => {
    expect(innerOf(launchScriptText(input()))).toContain('  & $launchPath -Resume $id -Dir $folder -ConfigDir $configDirs -Wrapper -Hosted\r\n')
    expect(innerOf(launchScriptText(input({ left: { exitAt: NOW - 60_000 } })))).toContain(`  & $launchPath -Resume $id -Dir $folder -ConfigDir $configDirs -LeftExitAt '${NOW - 60_000}' -Wrapper -Hosted\r\n`)
    expect(innerOf(launchScriptText(input({ left: { size: 4096, mtime: NOW - 1000 } })))).toContain(`  & $launchPath -Resume $id -Dir $folder -ConfigDir $configDirs -LeftSize '4096' -LeftMtime '${NOW - 1000}' -Wrapper -Hosted\r\n`)
    expect(innerOf(launchScriptText(START))).toContain('  & $launchPath -Start $id -Name $name -Dir $folder -ConfigDir $configDirs -Wrapper -Hosted\r\n')
    expect(innerOf(launchScriptText(input()))).toContain(`$configDirs = @('${CONFIG}', '${OTHER_CONFIG}')`)
  })

  test('the run of claude-launch.ps1 is caught: an error (a policy, a locked claude.exe) is said with the way by hand, never a window that closes on it (F3)', () => {
    const inner = innerOf(SCRIPTS[0]?.[1] ?? '')
    const run = inner.indexOf('  & $launchPath -Resume')
    expect(inner.lastIndexOf('try {', run)).toBeGreaterThan(inner.indexOf('$started = Get-Date'))
    const caught = inner.indexOf('} catch {', run)
    expect(caught).toBeGreaterThan(run)
    expect(inner.slice(caught)).toMatch(/^\} catch \{\r\n  Use-Redirect\r\n  Write-Refused \("claude-launch\.ps1 stopped on an error: " \+ \$_\.Exception\.Message\)\r\n  Write-Host \("claude-launch\.ps1 stopped on an error, so the session may not have resumed here: " \+ \$_\.Exception\.Message\)\r\n  Write-Host \("Once it is safe, resume it yourself: " \+ "& '" \+ \$handPath \+ "' -Resume " \+ \$id \+ " -Dir '" \+ \$folder \+ "'"\)\r\n  Release-Claim\r\n  Read-Host "Press Enter to close this window" \| Out-Null\r\n  exit 1\r\n\}/)
  })

  test("no environment is changed but PSModulePath: the launch environment is claude-launch.ps1's, and a cmd window's batch file's alone", () => {
    for (const [, script] of SCRIPTS) {
      expect(script).not.toContain('SetEnvironmentVariable')
      expect(script).not.toMatch(/Remove-Item[^\r\n]*Env:|Set-Item[^\r\n]*Env:/)
      const sets = script.match(/\$env:\w+\s*=/g) ?? []
      // But the stamps a tab's process forwards to it: named, never a variable of the launch environment.
      expect(sets.every(set => ['$env:PSModulePath =', '$env:CLAUDE_SELF_TOOLS_WT_WINDOW =', '$env:CLAUDE_SELF_TOOLS_WT_TAB ='].includes(set))).toBe(true)
      // A cmd window's batch file sets it, line by line, for its own claude; no other line of the launch names one.
      // Exactly these lines (the launch environment, the stamps, the account skip), never any other `set "NAME=..."`.
      const expectedSets = new Set([
        'set "CLAUDE_SELF_TOOLS_WT_WINDOW="',
        'set "CLAUDE_SELF_TOOLS_WT_TAB="',
        ...[...LAUNCH_ENV_CLEAR, ...LAUNCH_ENV_DROP].map(name => `set "${name}="`),
        ...Object.entries(LAUNCH_ENV_SET).map(([name, value]) => `set "${name}=${value}"`),
        'set "CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1"',
      ])
      const outside = script.split('\r\n').filter(line => !expectedSets.has(line)).join('\r\n')
      for (const name of ['WT_SESSION', 'WT_PROFILE_ID', 'NO_COLOR', 'CLAUDECODE', 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP']) expect(outside).not.toContain(name)
    }
  })

  test('no permission flag, no Git Bash, no MSYS and no /proc in any script', () => {
    for (const [, script] of SCRIPTS) {
      for (const flag of PERMISSION_FLAGS) expect(script).not.toContain(flag)
      expect(script).not.toMatch(/\bbash(\.exe)?\b|\bsh\.exe\b|msys|\/proc\//i)
    }
  })

  test('claude-launch.ps1 only from its pinned place: the copy the launch carries put there when it is missing or has another SHA-256, refused only when that fails, before anything is taken or opened; checked again in the window right before it runs', () => {
    for (const script of [SCRIPTS[0]?.[1] ?? '', SCRIPTS[6]?.[1] ?? '']) {
      // Its own name, by its hash: plugins of another version write another file (F2).
      expect(script).toContain(`$launchPath = '${STATE}\\claude-launch-${LAUNCH_SCRIPT_SHA256.slice(0, 8)}.ps1'`)
      expect(script).toContain(`$handPath = '${STATE}\\claude-launch.ps1'`)
      // The copy it carries: LAUNCH_SCRIPT_TEXT's bytes, whole.
      expect(script).toContain(`$launcherCopy = '${asciiBase64(LAUNCH_SCRIPT_TEXT)}'`)
      for (const line of INSTALL_LAUNCHER) expect(script).toContain(line)
      for (const line of INSTALL_HAND_COPY) expect(script).toContain(line)
      // The copy for use by hand after the launcher is in place, and never refused on.
      const hand = script.indexOf(`Install-HandCopy $handPath $launchPath ${LAUNCH_SCRIPT_VERSION}`)
      expect(hand).toBeGreaterThan(script.indexOf("if ($null -ne $installWhy) { Refuse 'launcher'"))
      expect(script.slice(hand, script.indexOf('\r\n', hand))).not.toContain('Refuse')
      expect(INSTALL_HAND_COPY.join('\n')).not.toContain('Replace(')
      const install = script.indexOf(`$installWhy = Install-Launcher $launchPath $launcherCopy '${LAUNCH_SCRIPT_SHA256}'`)
      const early = script.indexOf("if ($null -ne $installWhy) { Refuse 'launcher'")
      expect(install).toBeGreaterThan(0)
      expect(early).toBeGreaterThan(install)
      expect(early).toBeLessThan(script.indexOf('$taken = New-Claim $claimPath $claimText'))
      // Written whole under another name, checked, then moved over: never written in place.
      expect(INSTALL_LAUNCHER.join('\n')).toContain('[IO.FileMode]::CreateNew')
      expect(INSTALL_LAUNCHER.join('\n')).toContain('[IO.File]::Replace($tmp, $path, [NullString]::Value)')
      expect(INSTALL_LAUNCHER.join('\n')).not.toMatch(/WriteAllBytes\(\$path|WriteAllText\(\$path|Set-Content|Out-File/)
      const inner = innerOf(script)
      expect(inner.indexOf(`(Get-Sha256 $launchPath) -cne '${LAUNCH_SCRIPT_SHA256}'`)).toBeLessThan(inner.indexOf('& $launchPath'))
      expect(inner.indexOf(`(Get-Sha256 $launchPath) -cne '${LAUNCH_SCRIPT_SHA256}'`)).toBeGreaterThan(inner.indexOf('$gone = Wait-Gone'))
      expect(script).toContain('[Security.Cryptography.SHA256]::Create()')
      expect(script).not.toContain('Get-FileHash')
    }
    // This tab and this pane's slot start nothing of their own: the wrapper and the slot runner do, after this process.
    for (const script of [SCRIPTS[4]?.[1] ?? '', SCRIPTS[5]?.[1] ?? '']) {
      expect(script).not.toContain('Start-Process')
      expect(script).not.toContain('& $launchPath')
    }
  })

  test("the window's interpreter: the launch shell order's first PowerShell usable here (PowerShell 7 at its standard path, of version 7 or later, or Windows PowerShell by its known path), chosen before the claim (with its Group Policy), used by Start-Process", () => {
    const script = SCRIPTS[0]?.[1] ?? ''
    const lines = script.split('\r\n').map(line => line.trim())
    const shell = lines.indexOf(`$windowShell = '${POWERSHELL}'`)
    // The Program Files folder as Windows names it, never the ProgramFiles variable a process can set.
    const path = lines.indexOf("try { $pwshProgramFiles = [Environment]::GetFolderPath('ProgramFiles').TrimEnd([char]92); $pwsh = $pwshProgramFiles + '\\PowerShell\\7\\pwsh.exe' } catch { $pwsh = $null; $pwshProgramFiles = $null }")
    const rule = lines.indexOf("$pwshOk = $null -ne $pwsh -and $pwsh -cmatch '^[A-Za-z]:\\\\[A-Za-z0-9_ -]{1,64}\\\\PowerShell\\\\7\\\\pwsh\\.exe\\z' -and (Test-Path -LiteralPath $pwsh -PathType Leaf)")
    const version = lines.indexOf('if ($pwshOk) { try { $pwshOk = [Diagnostics.FileVersionInfo]::GetVersionInfo($pwsh).FileMajorPart -ge 7 } catch { $pwshOk = $false } }')
    // The order read at the run, then walked: each PowerShell in its turn, its own Group Policy read.
    const order = lines.indexOf("$shellOrder = @('pwsh7', 'powershell', 'cmd')")
    const chosen = lines.indexOf("else { $windowHost = 'pwsh7'; $windowShell = $pwsh }")
    const windows = lines.indexOf("else { $windowHost = 'powershell'; $windowShell = $shellPowershell }")
    const claimed = lines.indexOf('$taken = New-Claim $claimPath $claimText')
    const start = lines.indexOf(`$window = Start-Process -FilePath $windowShell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $windowFile + '"') -PassThru`)
    expect([shell > 0, path > shell, rule > path, version > rule, order > version, chosen > order, windows > chosen, claimed > windows, start > claimed]).toEqual([true, true, true, true, true, true, true, true, true])
    expect(script).toContain(WINDOW_SHELL_RULE.join('\r\n'))
    expect(script).not.toContain('$env:ProgramFiles')
    // The rule's pattern is the machine code's PWSH_PATH, as POWERSHELL_PATH holds Windows PowerShell to its path.
    expect(script).toContain(PWSH_PATH.source.replace(/\$$/, '\\z'))
    expect(PWSH_PATH.test('C:\\Program Files\\PowerShell\\7\\pwsh.exe')).toBe(true)
    expect(pwshPath('C:\\Program Files\\')).toBe('C:\\Program Files\\PowerShell\\7\\pwsh.exe')
    for (const other of ['C:\\Program Files (x86)\\PowerShell\\7\\pwsh.exe', 'C:\\Program Files\\PowerShell\\6\\pwsh.exe', 'C:\\Program Files\\PowerShell\\7-preview\\pwsh.exe', 'pwsh.exe', 'C:\\a\\b\\PowerShell\\7\\pwsh.exe', "C:\\o'brien\\PowerShell\\7\\pwsh.exe", 'C:\\Program Files\\PowerShell\\7\\pwsh.exe.bak']) {
      expect([other, PWSH_PATH.test(other)]).toEqual([other, false])
    }
    // Only a window chooses: this tab and a slot open nothing.
    for (const script of [SCRIPTS[4]?.[1] ?? '', SCRIPTS[5]?.[1] ?? '']) expect(script).not.toContain('$windowShell')
  })

  test("a window's launch puts the claude wrapper's copy in place at its hash's name, never refused on; this tab and a slot don't", () => {
    for (const where of [{ window: true } as const, 'auto' as const]) {
      const script = launchScriptText(input({ where, waitForExit: { pid: 100, created: ft(1) }, now: NOW }))
      expect(script).toContain(`$wrapperPath = '${wrapperScriptPath(STATE)}'`)
      expect(script).toContain(`$wrapperCopy = '${asciiBase64(WRAPPER_SCRIPT_TEXT)}'`)
      // Whatever it throws, caught: a copy it can't put in place never refuses the launch.
      expect(script).toContain(`try { [void](Install-Launcher $wrapperPath $wrapperCopy '${WRAPPER_SCRIPT_SHA256}') } catch { }`)
      // After the launcher's own install, before the claim.
      expect(script.indexOf('[void](Install-Launcher $wrapperPath')).toBeGreaterThan(script.indexOf('$installWhy = Install-Launcher $launchPath'))
      expect(script.indexOf('[void](Install-Launcher $wrapperPath')).toBeLessThan(script.indexOf('"claim " + $by'))
    }
    expect(wrapperScriptPath(STATE)).toBe(`${STATE}\\claude-wrapper-${WRAPPER_SCRIPT_SHA256.slice(0, 8)}.ps1`)
    expect(wrapperScriptPath(STATE)).not.toBe(`${STATE}\\claude-wrapper.ps1`)
    expect(() => wrapperScriptPath(STATE, 'abc')).toThrow()
    for (const script of [SCRIPTS[4]?.[1] ?? '', SCRIPTS[5]?.[1] ?? '']) expect(script).not.toContain('$wrapperCopy')
  })

  test("the window after claude-launch.ps1: a ticket its wrapper didn't use is recorded for that ticket's conversation, its claim given back, said, and the window waits; the closing lines name the conversation resumed last", () => {
    for (const script of [SCRIPTS[0]?.[1] ?? '', SCRIPTS[3]?.[1] ?? '']) {
      const inner = innerOf(script)
      const lines = inner.split('\r\n')
      const emptied = lines.indexOf('$global:ClaudeLaunchUnused = $null')
      const run = lines.findIndex(line => line.startsWith('  & $launchPath'))
      const unused = lines.indexOf(`if ($code -eq ${WRAPPER_UNUSED_EXIT} -and $null -ne $global:ClaudeLaunchUnused) {`)
      const ended = lines.findIndex(line => line.startsWith('if ($code -ne 0 -or ((Get-Date) - $started).TotalSeconds -lt'))
      expect([emptied > 0, run > emptied, unused > run, ended > unused]).toEqual([true, true, true, true])
      const branch = lines.slice(unused, ended).join('\n')
      // The ticket's conversation, its claim and folder, each checked before it names a path.
      expect(branch).toContain('$refusedPath = Join-Path $stateDir ("refused\\" + $id + ".json")')
      expect(branch).toContain('$claimPath = Join-Path $stateDir ("claims\\" + $id + ".lock")')
      expect(branch.indexOf('Write-Refused $unusedWhy')).toBeGreaterThan(branch.indexOf('$by = if ($unused.by -is [string] -and $unused.by -cmatch'))
      expect(branch).toContain('if ($by -ne "") { Release-Claim }')
      expect(branch).toContain('Read-Host "Press Enter to close this window" | Out-Null')
      expect(branch.trimEnd().endsWith('exit $code\n}')).toBe(true)
      // After a move resumed here, the lines name the last conversation, and an early end's record is never the first one's.
      expect(inner).toContain('if ($null -ne $last -and $last.resume -is [string]')
      expect(inner).toContain('{ $id = $last.resume; $folder = $last.dir; $resumedHere = $true }')
      expect(inner).toContain('if ($code -ne 0 -and -not $resumedHere -and')
    }
    // A start's window: once it resumed a conversation, the line says to resume that one, not to start it again.
    expect(innerOf(SCRIPTS[3]?.[1] ?? '')).toContain(`Write-Host ("If the session did not " + $(if ($resumedHere) { "resume" } else { "start" }) + " here, do it yourself: " + $(if ($resumedHere) { "& '" + $handPath + "' -Resume " + $id + " -Dir '" + $folder + "'" } else { "& '" + $handPath + "' -Start " + $id + " -Name " + $name + " -Dir '" + $folder + "'" }))`)
    expect(WRAPPER_UNUSED_EXIT).toBe(3)
  })

  test('Windows PowerShell by its known path, -ExecutionPolicy Bypass for the window alone (it pins claude-launch.ps1 by its hash), the window script run by -File from its own file', () => {
    const script = SCRIPTS[0]?.[1] ?? ''
    expect(script).toContain(`$windowShell = '${POWERSHELL}'`)
    expect(script).toContain(`$window = Start-Process -FilePath $windowShell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $windowFile + '"') -PassThru`)
    // RemoteSigned alone where the window, once claude has ended cleanly, hands itself to the slot runner, as a tab runs it.
    const inner = innerOf(script)
    expect(script.split(inner.split("'").join("''")).join('')).not.toContain('RemoteSigned')
    expect(inner.split('RemoteSigned').length - 1).toBe(1)
    expect(inner).toContain('& $ownShell -NoExit -NoProfile -ExecutionPolicy RemoteSigned -File $slotScript -Idle')
    expect(script).not.toContain('$PSHOME')
    expect(() => launchScriptText(input({ powershell: 'C:\\evil\\powershell.exe' }))).toThrow()
    expect(() => launchScriptText(input({ powershell: 'powershell.exe' }))).toThrow()
  })

  test("the window's script: written whole to its own file, named by the launch's claim, with a byte order mark, then run by -File; never a self-unpacking bootstrap", () => {
    // An antivirus hooked into AMSI blocked the old window's -EncodedCommand (GZip, base64, [scriptblock]::Create) before a line ran.
    const windows: [string, string, string][] = [
      ['the window', SCRIPTS[0]?.[1] ?? '', LAUNCH],
      ['the window, a start', SCRIPTS[3]?.[1] ?? '', LAUNCH],
      ["'auto'", SCRIPTS[6]?.[1] ?? '', LAUNCH],
      ['a named window, its plain fallback', SCRIPTS[11]?.[1] ?? '', `launch:${T}`],
    ]
    for (const [name, script, claim] of windows) {
      for (const gone of ['GZipStream', 'FromBase64String($payload', '$unpack', '$encoded', "'-EncodedCommand'", '[scriptblock]::Create']) expect([name, script.includes(gone)]).toEqual([name, false])
      const file = windowScriptPath(STATE, claim.slice('launch:'.length))
      expect(script).toContain(`$windowPath = '${file}'`)
      const lines = script.split('\r\n').map(line => line.trim())
      const shell = lines.indexOf("else { $windowHost = 'pwsh7'; $windowShell = $pwsh }")
      const policy = lines.findIndex(line => line.startsWith("if ($null -eq $windowHost) { Refuse 'policy' ($tool + ': no shell in the launch order ("))
      const claimed = lines.indexOf('$taken = New-Claim $claimPath $claimText')
      const sweep = lines.findIndex(line => line.startsWith('try { if ([IO.Directory]::Exists($windowDir)) { foreach ($staleFile in [IO.Directory]::GetFiles($windowDir))'))
      const temp = lines.indexOf('$windowTemp = $windowPath + "." + [guid]::NewGuid().ToString("N") + ".tmp"')
      const bytes = lines.indexOf('[byte[]]$windowBytes = [Text.UTF8Encoding]::new($true).GetPreamble() + [Text.UTF8Encoding]::new($true).GetBytes($inner)')
      const open = lines.indexOf('$windowStream = [IO.File]::Open($windowTemp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)')
      const move = lines.indexOf('[IO.File]::Move($windowTemp, $windowPath)')
      const own = lines.indexOf('$windowFile = $windowPath')
      const start = lines.findIndex(line => line.startsWith('$window = Start-Process -FilePath $windowShell'))
      // The interpreter and its policy before the claim; the file after it, created anew, then the window.
      expect([name, shell > 0, policy > shell, claimed > policy, sweep > claimed, temp > sweep, bytes > temp, open > bytes, move > open, own > move, start > own]).toEqual([name, true, true, true, true, true, true, true, true, true, true])
      // Only this launch's file and its temporary, by LAUNCH_ID's shape and idPath's ending: no other name, and none newer than a stale claim.
      expect(lines[sweep]).toContain(`-cmatch '${LAUNCH_ID.source.replace(/\$$/, '')}\\.ps1(\\.[0-9a-f]{32}\\.tmp)?\\z'`)
      expect(lines[sweep]).toContain("-cmatch '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.ps1(\\.[0-9a-f]{32}\\.tmp)?\\z'")
      expect(lines[sweep]).toContain('.TotalMilliseconds -gt 900000)')
      expect(lines[policy]).toContain("Refuse 'policy'")
      expect(lines).toContain("if ($windowsPolicy -eq 'AllSigned' -or $windowsPolicy -eq 'Restricted') { $shellPassed += ('powershell: its Group Policy execution policy is ' + $windowsPolicy + ', which runs no unsigned script file') }")
      // The file this run's own from nothing until it is in place: what a failed place and a withdrawn window delete.
      expect(lines.indexOf('$windowFile = $null')).toBeLessThan(claimed)
      // The window sets its start signal first, then deletes its own file, by its literal path, before anything else.
      const first = innerOf(script).split('\r\n')
      expect(first[0]).toBe(`try { $launchSignal = [Threading.EventWaitHandle]::OpenExisting('${windowSignalName(claim.slice('launch:'.length))}'); try { [void]$launchSignal.Set() } finally { $launchSignal.Dispose() } } catch { }`)
      expect(first[1]).toBe(`try { [IO.File]::Delete('${file}') } catch { }`)
    }
    // Each launch its own file: the claim's uuid, checked by idPath; a slot's claim names none.
    expect(windowScriptPath(STATE, T)).toBe(`${STATE}\\windows\\${T}.ps1`)
    expect(() => windowScriptPath(STATE, `launch:${T}`)).toThrow()
    expect(() => windowScriptPath(STATE, '..\\x')).toThrow()
    expect(launchScriptText(input({ claim: `launch:${W}` }))).toContain(`$windowPath = '${STATE}\\windows\\${W}.ps1'`)
    // This tab and a slot write no window script.
    for (const script of [SCRIPTS[4]?.[1] ?? '', SCRIPTS[5]?.[1] ?? '']) expect(script).not.toMatch(/\$window(File|Path)/)
  })

  test("a window's file the window never read is deleted, and only one this run put in place: when Start-Process throws, and when a window placed late is withdrawn (killed)", () => {
    const failed = "} catch { $placeWhy = $_.Exception.Message; if ($null -ne $windowFile) { try { [IO.File]::Delete($windowFile) } catch { } }; Refuse 'place' ($tool + ': the launch could not be placed: ' + $placeWhy) }"
    const withdrawn = '  if ($transport -eq "window" -and $null -ne $window) { try { $window.Kill() } catch { }; if ($null -ne $windowFile) { try { [void]$window.WaitForExit(2000) } catch { }; try { [IO.File]::Delete($windowFile) } catch { } } }'
    for (const where of [{ window: true } as const, 'auto' as const, { window: { name: 'claude-overflow' } }]) {
      const script = launchScriptText(input({ where, deadline: NOW }))
      expect([where, script.includes(failed)]).toEqual([where, true])
      expect([where, script.includes(withdrawn)]).toEqual([where, true])
      // Its own only once the move put it in place: a temporary that failed, or a name already taken, is never this run's to delete.
      expect(script.indexOf('$windowFile = $windowPath')).toBeGreaterThan(script.indexOf('[IO.File]::Move($windowTemp, $windowPath)'))
      // A temporary this run created goes on any failure, and the error goes on to the place's catch.
      expect(script).toContain('} catch { try { [IO.File]::Delete($windowTemp) } catch { }; throw }')
    }
    // A tab and a slot write none, and their catch and withdrawal are as they were.
    for (const script of [launchScriptText(input({ where: { tab: { window: 'claude-1', title: 'tab one' } }, claim: `launch:${T}`, deadline: NOW })), launchScriptText(input({ where: { slot: SLOT }, claim: `slot:${SLOT}`, deadline: NOW }))]) {
      expect(script).toContain("} catch { Refuse 'place' ($tool + ': the launch could not be placed: ' + $_.Exception.Message) }")
      expect(script).not.toContain('$windowFile')
    }
  })

  test("WF-M-1, WF-M-2, R2-I-2: the window's start signal created for this launch alone before Start-Process, and the window watched for it: ended without it, or not begun by the bound (ended through its handle, said ended only once gone), thrown on (refused place); disposed on every path", () => {
    expect(WINDOW_START_MS).toBe(15_000)
    expect(WINDOW_START_MS).toBeLessThan(LAUNCH_DEADLINE_MS)
    for (const [script, claim] of [
      [SCRIPTS[0]?.[1] ?? '', LAUNCH],
      [SCRIPTS[6]?.[1] ?? '', LAUNCH],
      [SCRIPTS[11]?.[1] ?? '', `launch:${T}`],
    ] as const) {
      const lines = script.split('\r\n').map(line => line.trim())
      const named = lines.findIndex(line => line.startsWith('$windowSignalName = '))
      expect(lines.slice(named, named + 33)).toEqual([
        `$windowSignalName = '${windowSignalName(claim.slice('launch:'.length))}'`,
        '$windowSignalNew = $false',
        '$windowSignal = [Threading.EventWaitHandle]::new($false, [Threading.EventResetMode]::ManualReset, $windowSignalName, [ref]$windowSignalNew)',
        'try {',
        'if (-not $windowSignalNew) { throw ("the start signal " + $windowSignalName + " was there already, and only an event this launch creates is its own") }',
        // The host the launch shell order took: a PowerShell by -File, or cmd by its batch file, its start marker known not there first.
        "if ($windowHost -cne 'cmd') {",
        `$window = Start-Process -FilePath $windowShell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $windowFile + '"') -PassThru`,
        '} else {',
        "if ([IO.File]::Exists($windowBegan)) { throw ('the start marker ' + $windowBegan + ' was there already, and only a marker this launch' + [char]39 + 's window makes is its own') }",
        `$window = Start-Process -FilePath $cmdExe -ArgumentList '/d', '/v:off', '/s', '/k', ('""' + $windowFile + '""') -PassThru`,
        '}',
        '$windowHeld = $false',
        'try { $windowHeld = $null -ne $window.Handle } catch { $windowHeld = $false }',
        '$windowLimit = 15000',
        '$windowWatch = [Diagnostics.Stopwatch]::StartNew()',
        'while ($true) {',
        '$windowEnded = $false',
        'try { $windowEnded = $true -eq $window.HasExited } catch { $windowEnded = $false }',
        'if ($windowSignal.WaitOne(0) -or ($null -ne $windowBegan -and [IO.File]::Exists($windowBegan))) { break }',
        'if ($windowEnded) { $windowCode = "unknown"; if ($windowHeld) { try { $windowExit = $window.ExitCode; if ($null -ne $windowExit) { $windowCode = "" + $windowExit } } catch { } }; throw ("the window ended before its first line ran (exit code " + $windowCode + "; an antivirus or an execution policy may have stopped it)") }',
        'if ($windowWatch.ElapsedMilliseconds -ge $windowLimit) {',
        '$windowSecs = [math]::Round($windowWatch.Elapsed.TotalSeconds, 1)',
        '$windowGone = $false',
        'if ($windowHeld) { try { $window.Kill() } catch { }; try { [void]$window.WaitForExit(2000) } catch { }; try { $windowGone = $true -eq $window.HasExited } catch { $windowGone = $false } }',
        'Release-Claim; $taken = $false',
        'if ($windowGone) { throw ("the window had not begun " + $windowSecs + " s after it started" + (Get-LoadSaid) + ", so it was ended; the session goes on here, and trying again is reasonable") }',
        'throw ("the window had not begun " + $windowSecs + " s after it started" + (Get-LoadSaid) + ", and could not be ended; its claim is given back, so it resumes nothing; the session goes on here, and trying again is reasonable")',
        '}',
        '[void]$windowSignal.WaitOne(100)',
        '}',
        '} finally { $windowSignal.Dispose() }',
        '$placed = "window - " + $window.Id',
        'if ($null -ne $windowBegan) { try { [IO.File]::Delete($windowBegan) } catch { } }',
      ])
      // The throws are inside the place's try: its catch deletes the file and refuses `place`, the claim given back.
      const caught = script.indexOf("} catch { $placeWhy = $_.Exception.Message; if ($null -ne $windowFile)")
      expect([caught > script.indexOf('throw ("the window ended before its first line ran'), caught > script.indexOf('throw ("the window had not begun ')]).toEqual([true, true])
    }
    // With a deadline, the watch ends at the bound or the deadline, whichever comes first.
    expect(launchScriptText(input({ deadline: NOW }))).toContain(`\r\n    $windowLimit = 15000\r\n    $windowLimit = [math]::Min($windowLimit, [math]::Max(0, ${NOW} - [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))\r\n`)
    // A tab's wt.exe hands its tab over at once: no signal, no watch.
    const tab = launchScriptText(input({ where: { tab: { window: 'claude-1', title: 'tab one' } }, claim: `launch:${T}` }))
    expect([tab.includes('$windowWatch'), tab.includes('EventWaitHandle')]).toEqual([false, false])
  })

  test('the launch shell order and Group Policy: each PowerShell of the order read with its own policy, before anything is written or claimed; a place nothing in the order can host refused as policy, only where a window opens; cmd for a plain window alone', () => {
    const window = SCRIPTS[0]?.[1] ?? ''
    const lines = window.split('\r\n').map(line => line.trim())
    // The reader: HKLM, else HKCU, one line naming them; EnableScripts 0 is Restricted, 1 the ExecutionPolicy beside it; PowerShell 7's
    // key deferring to Windows PowerShell's by UseWindowsPowerShellPolicySetting; a read that fails is Undefined, never refused on.
    expect(window).toContain('$policyRoots = @([Microsoft.Win32.Registry]::LocalMachine, [Microsoft.Win32.Registry]::CurrentUser)')
    expect(window).toContain("if ($null -ne $key -and $core) { $defer = $key.GetValue('UseWindowsPowerShellPolicySetting'); if ($defer -is [int] -and $defer -eq 1) { $key.Dispose(); $key = $null; $key = $root.OpenSubKey('Software\\Policies\\Microsoft\\Windows\\PowerShell') } }")
    expect(window).toContain("if ($enable -eq '0') { $policy = 'Restricted' } elseif ($enable -eq '1') { $named = '' + $key.GetValue('ExecutionPolicy'); if ($named -ne '') { $policy = $named } }")
    expect(window).toContain("} catch { $policy = 'Undefined' } finally {")
    // Each PowerShell of the order in its turn, while its own policy runs the file; cmd's choice after the walk; else refused.
    const pwshRead = lines.indexOf("$pwshPolicy = Read-GroupPolicy 'Software\\Policies\\Microsoft\\PowerShellCore' $true")
    const chosen = lines.indexOf("else { $windowHost = 'pwsh7'; $windowShell = $pwsh }")
    const windowsRead = lines.indexOf("$windowsPolicy = Read-GroupPolicy 'Software\\Policies\\Microsoft\\Windows\\PowerShell' $false")
    const cmd = lines.indexOf("if ($null -eq $windowHost -and $cmdBefore -and $null -eq $cmdFault) { $windowHost = 'cmd'; $pwshOk = $false }")
    const refused = lines.findIndex(line => line.startsWith("if ($null -eq $windowHost) { Refuse 'policy' ($tool + ': no shell in the launch order (' + ($shellOrder -join ', ') + '; ' + $shellOrderFrom + ') can host a new window here: '"))
    // Before anything is written (the launcher, the wrapper's copy, the window's file) or claimed.
    const installed = lines.findIndex(line => line.startsWith('$installWhy = Install-Launcher $launchPath'))
    const claimed = lines.indexOf('$taken = New-Claim $claimPath $claimText')
    expect([pwshRead > 0, chosen > pwshRead, windowsRead > chosen, cmd > windowsRead, refused > cmd, installed > refused, claimed > installed]).toEqual([true, true, true, true, true, true, true])
    expect(window).not.toContain('Get-ExecutionPolicy')
    // A launch of another process takes cmd at its place in the order; one that replaces its caller (above) only when no PowerShell is usable.
    expect(SCRIPTS[3]?.[1] ?? '').toContain("\r\nif ($cmdBefore -and $null -eq $cmdFault) { $windowHost = 'cmd'; $pwshOk = $false }\r\n")
    // 'auto': the order walked, and refused on, only when it goes to the window, not this pane's slot (PowerShell 7's path
    // and the order read once, before its slot look); under an order of cmd alone, the window.
    const auto = SCRIPTS[6]?.[1] ?? ''
    const decided = auto.indexOf('if ($slotOk) { $by = "slot:" + $slot["id"]; $transport = "slot" } else { $transport = "window" }')
    const cmdAlone = auto.indexOf("if ($slotOk -and @($shellOrder | Where-Object { $_ -cne 'cmd' }).Count -eq 0) { $slotOk = $false; $slotFallback = ")
    const autoRead = auto.indexOf("\r\nif ($transport -eq 'window') {\r\n  $shellPowershell = $windowShell\r\n")
    const autoRefused = auto.indexOf("\r\nif ($transport -eq 'window') {\r\n  if ($null -eq $windowHost) { Refuse 'policy' ")
    expect([cmdAlone > 0, decided > cmdAlone, autoRead > decided, autoRefused > autoRead, auto.indexOf("Refuse 'policy'") < auto.indexOf('$taken = New-Claim'), auto.split("try { $pwshProgramFiles = [Environment]::GetFolderPath('ProgramFiles')").length, auto.split("$shellOrder = @('pwsh7', 'powershell', 'cmd')").length]).toEqual([true, true, true, true, true, 2, 2])
    // A named window chooses its host whichever way it opens (its tab runs in it, and so does its plain fallback); cmd only
    // for its plain fallback; refused when nothing hosts it, either way.
    for (const [name, script, after] of [
      ['a named window', SCRIPTS[11]?.[1] ?? '', '$slotFallback = $null'],
      ['a named window refused rather than a plain one', launchScriptText(noWait({ where: { window: { name: 'claude-overflow' } }, claim: `launch:${T}`, checks: ANOTHER, noPlainFallback: true })), "if ($slotAway) { Refuse 'slotscript'"],
    ] as const) {
      const chosen = script.indexOf(`\r\n$windowShell = '${POWERSHELL}'\r\ntry { $pwshProgramFiles = `)
      const cmdOnFallback = script.indexOf('\r\nif ($null -ne $slotFallback) {\r\n  $cmdExe = ')
      const refused = script.indexOf("\r\nif ($null -eq $windowHost) { Refuse 'policy' ($tool + ': no shell in the launch order (' + ($shellOrder -join ', ') + '; ' + $shellOrderFrom + ') can host a named window here: '")
      expect([name, chosen > script.indexOf(after), cmdOnFallback > chosen, refused > cmdOnFallback, refused < script.indexOf('$taken = New-Claim')]).toEqual([name, true, true, true, true])
    }
    // A tab's PowerShell by the order, PowerShell 7's own policy read first; refused when none is usable; cmd never.
    for (const script of [SCRIPTS[9]?.[1] ?? '', SCRIPTS[10]?.[1] ?? '']) {
      expect(script).toContain("$pwshPolicy = Read-GroupPolicy 'Software\\Policies\\Microsoft\\PowerShellCore' $true")
      expect(script).toContain("if ($null -eq $windowHost) { Refuse 'policy' ($tool + ': no shell in the launch order (' + ($shellOrder -join ', ') + '; ' + $shellOrderFrom + ') can host a tab here: '")
      expect(script).toContain("'cmd: ' + 'a tab runs its session through the slot runner, which is PowerShell'")
      expect([script.includes('$cmdExe'), script.includes("$windowHost = 'cmd'"), script.includes('$cmdText')]).toEqual([false, false, false])
      expect(script.indexOf("Refuse 'policy'")).toBeLessThan(script.indexOf('$taken = New-Claim'))
    }
    // A ticket starts no shell: no policy, no order. A slot's record reads no policy (its runner runs already), and is
    // refused only under an order that names no PowerShell, before its claim.
    const ticket = SCRIPTS[4]?.[1] ?? ''
    expect([ticket.includes('Read-GroupPolicy'), ticket.includes("Refuse 'policy'"), ticket.includes('$shellOrder')]).toEqual([false, false, false])
    for (const script of [SCRIPTS[5]?.[1] ?? '', SCRIPTS[7]?.[1] ?? '', SCRIPTS[8]?.[1] ?? '']) {
      expect(script).not.toContain('Read-GroupPolicy')
      const at = script.indexOf("if (@($shellOrder | Where-Object { $_ -cne 'cmd' }).Count -eq 0) { Refuse 'policy' ($tool + ': the launch order (")
      expect([at > script.indexOf("$shellOrder = @('pwsh7', 'powershell', 'cmd')"), at < script.indexOf('$taken = New-Claim')]).toEqual([true, true])
    }
  })

  test("a cmd window (the launch shell order's cmd): its batch file from checked literals, written whole, started by cmd.exe /d /v:off /s /k from System32, watched for its start marker; said in the answer", () => {
    const script = SCRIPTS[0]?.[1] ?? ''
    const parts = cmdWindowParts({ id: T, kind: 'resume', folder: ELSEWHERE, state: STATE, by: LAUNCH, launch: LAUNCH.slice('launch:'.length), system: 'C:\\Windows\\System32', waitFor: { pid: 100, created: ft(2) } })
    const q = (text: string): string => text.split("'").join("''")
    expect(script).toContain(`$cmdText = '${q(parts.head)}' + $(if ($cmdAccount) { '${q(parts.account)}' } else { '' }) + '${q(parts.middle)}' + [char]34 + $exe + [char]34 + '${q(parts.tail)}'`)
    // Its first lines: the code page, the start marker, then the launch environment, every name; the wait only for a launch that waits.
    expect(parts.head.split('\r\n').slice(0, 3)).toEqual(['@echo off', '"C:\\Windows\\System32\\chcp.com" 65001 >nul', `type nul > "${windowBeganPath(STATE, LAUNCH.slice('launch:'.length))}"`])
    for (const name of [...LAUNCH_ENV_CLEAR, ...LAUNCH_ENV_DROP]) expect(parts.head).toContain(`\r\nset "${name}="\r\n`)
    for (const [name, value] of Object.entries(LAUNCH_ENV_SET)) expect(parts.head).toContain(`\r\nset "${name}=${value}"\r\n`)
    expect(parts.account).toBe(`set "${ACCOUNT_SKIP_VAR}=1"\r\necho This conversation was started on another account or organization than this login, so its account prompt is skipped for this run.\r\n`)
    expect(parts.middle).toContain('\r\n:wait\r\n"C:\\Windows\\System32\\tasklist.exe" /FI "PID eq 100" /NH /FO CSV 2>nul | "C:\\Windows\\System32\\find.exe" """100""" >nul\r\n')
    expect(cmdWindowParts({ id: W, kind: 'start', name: 'lane-x', folder: ELSEWHERE, state: STATE, by: LAUNCH, launch: LAUNCH.slice('launch:'.length), system: 'C:\\Windows\\System32' }).middle).not.toContain('tasklist')
    expect(parts.middle).toContain(`"C:\\Windows\\System32\\findstr.exe" /l /c:"\\"by\\":\\"${LAUNCH}\\"" "${STATE}\\claims\\${T}.lock" >nul 2>nul\r\nif errorlevel 1 goto unclaimed\r\n`)
    expect(parts.tail.startsWith(` --resume ${T}\r\nif errorlevel 1 pause\r\n`)).toBe(true)
    expect(() => cmdWindowParts({ id: T, kind: 'resume', folder: 'C:\\100%\\x', state: STATE, by: LAUNCH, launch: LAUNCH.slice('launch:'.length), system: 'C:\\Windows\\System32' })).toThrow(/holds a % or a double quote/)
    // Written whole after the claim, as a window's script is (no byte order mark), and the launch's own.
    const claimed = script.indexOf('$taken = New-Claim $claimPath $claimText')
    const written = script.indexOf('[byte[]]$windowBytes = [Text.UTF8Encoding]::new($false).GetBytes($cmdText)')
    expect([written > claimed, script.indexOf('[IO.File]::Move($windowTemp, $cmdPath)') > written, script.indexOf('$windowFile = $cmdPath') > written]).toEqual([true, true, true])
    expect(script).toContain(`$cmdPath = '${windowCmdPath(STATE, LAUNCH.slice('launch:'.length))}'`)
    expect(windowCmdPath(STATE, W)).toBe(`${STATE}\\windows\\${W}.cmd`)
    expect(windowBeganPath(STATE, W)).toBe(`${STATE}\\windows\\${W}.began`)
    expect(() => windowCmdPath(STATE, LAUNCH)).toThrow()
    // Said, for a caller to relay; a window under PowerShell says nothing of its host.
    expect(parseLaunch(`claim ${LAUNCH}\r\nhost cmd the launch order (cmd; launch-shells.json) puts cmd first\r\nlaunched window - 7\r\n`)).toEqual({ launched: { transport: 'window', label: '-', pid: 7 }, claim: LAUNCH, host: { shell: 'cmd', why: 'the launch order (cmd; launch-shells.json) puts cmd first' } })
    // A first prompt's launch writes no batch file: cmd would read % ^ & ! in the prompt, so it is refused before the claim.
    expect(launchScriptText(input({ promptFile: 'C:\\x\\p.md' }))).not.toContain('$cmdText')
  })

  test('M-2: a cmd window resuming a conversation checks its account copy as claude-launch.ps1 does (cmdChoice carries ACCOUNT_COPY_RESOLVE): a newer copy names the reason and keeps cmd out; no copy leaves cmd as it was; a start is unchanged', () => {
    const REASON = 'a newer account copy of this conversation is what a resume opens, and a cmd window has no resolver for it'
    const resume = launchScriptText(input({ where: { window: true } }))
    const start = launchScriptText(START)
    // The resolver runs after claude.exe's path is found and checked, before cmd may host the window, and before the refusal `policy`.
    const found = resume.indexOf("'the path of the claude found here, '")
    const call = resume.indexOf('$cmdCopy = Resolve-AccountCopy $id ')
    const hosted = resume.indexOf("$windowHost = 'cmd'; $pwshOk = $false }")
    const refused = resume.indexOf('can host a new window here: ')
    expect([resume.includes('function Resolve-AccountCopy($id, $folder, $config) {'), found > 0, call > found, hosted > call, refused > hosted]).toEqual([true, true, true, true, true])
    // (a) A copy that moves the id: cmd's fault, said as the reason; the window goes to the next PowerShell (cmd's line needs no fault).
    expect(resume).toContain(`if ($cmdCopy.id -cne $id) { $cmdFault = '${REASON}' }`)
    expect(resume).toContain("} catch { $cmdFault = 'the account copy check could not run (' + $_.Exception.Message + ')' }")
    // (b) No copy: the same resolver, its fault unset, so the cmd line that follows is the one a resume had before.
    expect(resume).toContain("if ($null -eq $windowHost -and $cmdBefore -and $null -eq $cmdFault) { $windowHost = 'cmd'; $pwshOk = $false }")
    const lines = resume.split('\r\n')
    expect(lines.some((line, i) => line === 'if ($cmdBefore -and $null -eq $cmdFault) {' && (lines[i + 1] ?? '').startsWith('  try { $cmdCopy = Resolve-AccountCopy $id '))).toBe(true)
    // The copy check reads the folder and the first config folder the cmd window's prompt check reads.
    const copyArgs = /Resolve-AccountCopy \$id ('[^']*' '[^']*')/.exec(resume)?.[1]
    const promptArgs = /Test-AccountPrompt \$id ('[^']*' '[^']*')/.exec(resume)?.[1]
    expect(copyArgs).toBe(promptArgs)
    // (c) A start: no resolver, and cmd's line as it was.
    expect([start.includes('Resolve-AccountCopy'), start.includes("$windowHost = 'cmd'; $pwshOk = $false }")]).toEqual([false, true])
  })

  test("#145: a tab's PowerShell by the one interpreter rule, its line built from it: Windows PowerShell or PowerShell 7 at its standard path, and no other", () => {
    const PWSH = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'
    const STORE = 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.6.11.0_x64__8wekyb3d8bbwe\\pwsh.exe'
    const ALIAS = 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps\\Microsoft.PowerShell_8wekyb3d8bbwe\\pwsh.exe'
    const tab = { stateDir: STATE, window: 'claude-1', title: 'tab one', folder: ELSEWHERE, run: { resume: T, claim: `launch:${T}` } } as const
    const parts = wtTabParts(tab)
    // wtTabLine with each PowerShell, compared whole; every other path refused.
    const rows: [string, string, string][] = [
      ['Windows PowerShell by its known path', POWERSHELL, `${parts.head} ${POWERSHELL} ${parts.tail}`],
      ['PowerShell 7 at its standard path, quoted for its space', PWSH, `${parts.head} "${PWSH}" ${parts.tail}`],
      ['PowerShell 7 under a Program Files folder with no space', 'D:\\Apps\\PowerShell\\7\\pwsh.exe', `${parts.head} D:\\Apps\\PowerShell\\7\\pwsh.exe ${parts.tail}`],
      ['PowerShell 7 in its Microsoft Store package, quoted for its space', STORE, `${parts.head} "${STORE}" ${parts.tail}`],
      ['PowerShell 7 started through its Store App Execution Alias', ALIAS, `${parts.head} ${ALIAS} ${parts.tail}`],
    ]
    expect(rows.map(([name, powershell]) => [name, wtTabLine({ ...tab, powershell })])).toEqual(rows.map(([name, , line]) => [name, line]))
    expect(parts.head).toBe(`-w claude-1 nt --title "tab one" -d ${ELSEWHERE} --`)
    expect(parts.tail).toBe(`-NoExit -NoProfile -ExecutionPolicy RemoteSigned -File ${STATE}\\claude-slot.ps1 -Resume ${T} -Claim launch:${T} -Launcher ${LAUNCH_SCRIPT_SHA256}`)
    const refused = [
      ['a pwsh.exe in a Store package folder that is not the Store package', 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.6.11.0_x64__8wekyb3d8bbwe\\other.exe'],
      ['a Store-shaped folder with a wrong publisher id', 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.6.11.0_x64__abc\\pwsh.exe'],
      ['the shared pwsh.exe alias, which any package can hold', 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe'],
      ['a preview', 'C:\\Program Files\\PowerShell\\7-preview\\pwsh.exe'],
      ["scoop's", 'C:\\Users\\u\\scoop\\apps\\pwsh\\current\\pwsh.exe'],
      ['PowerShell 6', 'C:\\Program Files\\PowerShell\\6\\pwsh.exe'],
      ['a bare name', 'pwsh.exe'],
      ['Windows PowerShell elsewhere', 'C:\\evil\\powershell.exe'],
      ["32-bit Program Files'", 'C:\\Program Files (x86)\\PowerShell\\7\\pwsh.exe'],
    ] as const
    expect(refused.map(([name, powershell]) => [name, (() => { try { wtTabLine({ ...tab, powershell }); return 'taken' } catch { return 'refused' } })()])).toEqual(refused.map(([name]) => [name, 'refused']))
    // In the launch: the rule's lines, whole and in order, then the line built from the PowerShell it chose, then wt.
    for (const [name, script] of [
      ['a tab', SCRIPTS[9]?.[1] ?? ''],
      ['a tab, a start', SCRIPTS[10]?.[1] ?? ''],
      ['a named window', SCRIPTS[11]?.[1] ?? ''],
    ] as const) {
      const lines = script.split('\r\n').map(line => line.trim())
      const built = lines.findIndex(line => line.startsWith("$wtLine = '-w ") && line.includes("' + ' ' + $wtShell + ' ' + '-NoExit -NoProfile -ExecutionPolicy RemoteSigned -File "))
      const rule = script.indexOf(`\r\n${[`$windowShell = '${POWERSHELL}'`, ...WINDOW_SHELL_RULE].join('\r\n')}\r\n`)
      const shell = script.indexOf(`${wtTabLines({ head: '', tail: '' })[0] ?? ''}\r\n`)
      const order = [rule, shell, script.indexOf(lines[built] ?? '-'), script.indexOf('$window = Start-Process $wtExe -ArgumentList $wtLine -PassThru')]
      expect([name, built > 0 && order.every((n, i) => n > 0 && (i === 0 || n > (order[i - 1] ?? 0)))]).toEqual([name, true])
      // No PowerShell written into the line itself: it is the one the rule chose.
      expect([name, lines.filter(line => line.startsWith('$wtLine = ')).length, /\$wtLine = [^\r\n]*(powershell|pwsh)\.exe/.test(script)]).toEqual([name, 1, false])
    }
  })

  test("the place a caller tries next (placeAfter): past wt, slotscript or build the next; past policy a later ticket for this tab (its wrapper runs claude.exe itself), plain window or 'auto' (cmd may host a plain window); past anything else none", () => {
    const tab = { tab: { window: 'claude-4', title: 'x' } } as const
    const named = { window: { name: 'claude-overflow' } } as const
    const pane = { pane: { token: TOKEN } } as const
    expect(placeAfter([tab, named, { window: true }], 0, 'wt')).toBe(1)
    expect(placeAfter([tab, named, { window: true }], 1, 'slotscript')).toBe(2)
    expect(placeAfter([named, { window: true }], 0, 'build')).toBe(1)
    expect(placeAfter([named, { window: true }], 1, 'wt')).toBeUndefined()
    // Nothing in the launch shell order could host the place: a tab, a named window and a slot run the slot runner,
    // which is PowerShell, so the same order stops them too: passed over. A ticket, a plain window and 'auto' are tried.
    expect(placeAfter([named, { window: true }], 0, 'policy')).toBe(1)
    expect(placeAfter([named, tab, { window: true }], 0, 'policy')).toBe(2)
    expect(placeAfter([named, { window: { rect: [0, 0, 800, 600] } }, pane], 0, 'policy')).toBe(1)
    expect(placeAfter([named, tab, pane], 0, 'policy')).toBe(2)
    expect(placeAfter([tab, named, 'auto'], 1, 'policy')).toBe(2)
    expect(placeAfter([named, tab, { slot: SLOT }], 0, 'policy')).toBeUndefined()
    expect(placeAfter(['auto'], 0, 'policy')).toBeUndefined()
    for (const code of ['claim', 'place', 'launcher', 'live', 'late', undefined]) expect([code, placeAfter([tab, named, { window: true }], 0, code)]).toEqual([code, undefined])
  })
})

describe('the checks, the claim and the place, in one run, in that order', () => {
  test('the process waited for is this script\'s own claude.exe, by its pid and its start, before anything else is done', () => {
    for (const [, script] of SCRIPTS.filter(([name]) => !name.includes('not waiting') && !name.includes('a start') && !name.includes('elsewhere') && !name.includes('named window'))) {
      const wait = script.indexOf(`if ([long]$session.ProcessId -ne 100 -or [math]::Abs([long](Get-Created $session) - [long]'${ft(2)}') -gt 10000) { Refuse 'wait'`)
      expect(wait).toBeGreaterThan(0)
      expect(wait).toBeLessThan(script.indexOf('$taken = New-Claim'))
    }
  })

  test('a launch that waits takes its last look after the wait: in the window, RECHECK and the folder and the claim, then claude-launch.ps1', () => {
    const inner = innerOf(SCRIPTS[0]?.[1] ?? '')
    // F1: waited for by its handle, then looked at again until it goes (S3): no refusal for one still running.
    const wait = inner.search(/ {2}\$gone = Wait-Gone 100 '\d+' 30\r\n/)
    expect(wait).toBeGreaterThan(0)
    expect(inner.indexOf('  if ($claimSays -eq "gone" -or $claimSays -eq "other") { $refusal = ', wait)).toBeGreaterThan(wait)
    expect(inner).not.toContain('The old process is still running')
    // Read from the wait on: RECHECK has lines as plain as a closing brace, which the functions above it hold too.
    for (const line of RECHECK) expect(inner.indexOf(`    ${line}`, wait)).toBeGreaterThan(wait)
    expect(inner.indexOf('$lock.by -cne $by')).toBeGreaterThan(inner.indexOf(`    ${RECHECK[RECHECK.length - 1]}`, wait))
    expect(inner.indexOf('& $launchPath')).toBeGreaterThan(inner.indexOf('$lock.by -cne $by'))
    // waitForExit skipped: no wait, no last look after it. A test that plants it must fail here.
    expect(innerOf(launchScriptText(noWait({ checks: ANOTHER })))).not.toContain('Wait-Gone ')
  })

  test('a launch that does not wait checks NOT LIVE now (and the left record), before the claim; one that waits is refused that check', () => {
    const now = SCRIPTS[2]?.[1] ?? ''
    const recheck = now.indexOf(`  ${RECHECK[2]}`)
    expect(recheck).toBeGreaterThan(0)
    expect(recheck).toBeLessThan(now.indexOf("Refuse 'live' $live"))
    expect(now.indexOf("Refuse 'live' $live")).toBeLessThan(now.indexOf('$taken = New-Claim'))
    expect(() => launchScriptText(input({ checks: { live: true } }))).toThrow(/last look after the wait/)
  })

  test('a start: its id new in every config folder (transcripts, registry files, command lines), then the claim; its name checked', () => {
    const script = launchScriptText(START)
    const fresh = script.indexOf('$fresh = $null')
    expect(fresh).toBeGreaterThan(0)
    expect(fresh).toBeLessThan(script.indexOf('$taken = New-Claim'))
    // Every config folder's projects, not the first alone.
    expect(script).toContain(`$configDirs = @('${CONFIG}', '${OTHER_CONFIG}')`)
    expect(script).toContain('foreach ($dir in $configDirs) {\r\n  $projects = Join-Path $dir "projects"')
    expect(script).toContain('$text.IndexOf($id, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $fresh = "the registry file " + $f.Name + " names it" }')
    expect(script).toContain('"$($p.CommandLine)".IndexOf($id, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $fresh = "process " + $p.ProcessId + " names it on its command line" }')
    expect(script).toContain("if ($null -ne $fresh) { Refuse 'fresh' $fresh }")
    expect(script).toContain("$name = ''lane-x''")
    for (const name of ['', 'Lanex', 'lane x', "x'; calc", '-x', 'a'.repeat(41)]) expect(() => launchScriptText({ ...START, name })).toThrow()
    expect(() => launchScriptText({ ...START, checks: { floor: true, input: true } })).toThrow(/checks\.fresh/)
    expect(() => launchScriptText({ ...START, where: { pane: { token: TOKEN } }, now: NOW })).toThrow(/window/)
  })

  test('the claim is taken after every check, and a refusal after it gives it back first: nothing is written after a failed check', () => {
    for (const [, script] of SCRIPTS) {
      const claim = script.indexOf('$taken = New-Claim $claimPath $claimText')
      expect(claim).toBeGreaterThan(0)
      for (const refusal of ["Refuse 'session'", "Refuse 'wait'", "Refuse 'slot'", "Refuse 'pane'", "Refuse 'policy'", "Refuse 'launcher'", "Refuse 'live'", "Refuse 'fresh'"]) {
        const at = script.indexOf(refusal)
        if (at >= 0) expect(at).toBeLessThan(claim)
      }
      // What is placed comes after the claim.
      for (const place of ['[IO.File]::WriteAllText($temp, $text)', '$windowStream = [IO.File]::Open($windowTemp', '$windowSignal = [Threading.EventWaitHandle]::new(', '$window = Start-Process']) {
        const at = script.indexOf(place)
        if (at >= 0) expect(at).toBeGreaterThan(claim)
      }
      expect(script).toContain('function Refuse($code, $why) {\r\n  if ($taken) { Release-Claim }')
      expect(script).toContain('if ($null -ne $lock -and $lock.by -ceq $by) {\r\n      for ($try = 0; $try -lt 3; $try++) {\r\n        if ($try -gt 0) { Start-Sleep -Milliseconds 250 }\r\n        try { [IO.File]::Delete($claimPath); break } catch { }\r\n')
      // A window's launch deletes the file it put in place first (the message read before that delete's own catch).
      expect(script).toContain(
        script.includes('$windowFile = $null')
          ? "} catch { $placeWhy = $_.Exception.Message; if ($null -ne $windowFile) { try { [IO.File]::Delete($windowFile) } catch { } }; Refuse 'place' ($tool + ': the launch could not be placed: ' + $placeWhy) }"
          : "} catch { Refuse 'place' ($tool + ': the launch could not be placed: ' + $_.Exception.Message) }",
      )
    }
  })

  test("this tab: the ticket paneTicket builds, written whole after the claim the ticket names", () => {
    const script = SCRIPTS[4]?.[1] ?? ''
    // The ticket names every config folder this launch reads: the wrapper's last look reads them all.
    const ticket = paneTicket({ token: TOKEN, resume: T, by: LAUNCH, dir: ELSEWHERE, at: NOW, configDirs: [CONFIG, OTHER_CONFIG] })
    expect(JSON.parse(ticket).configDirs).toEqual([CONFIG, OTHER_CONFIG])
    expect(script).toContain(`$text = '${ticket}'`)
    expect(script).toContain(`$final = '${paneTicketPath(STATE, TOKEN)}'`)
    expect(script).toContain('[IO.File]::Replace($temp, $final, [NullString]::Value)')
    expect(script).toContain("$placed = 'pane " + TOKEN + "'")
    expect(() => launchScriptText(input({ where: { pane: { token: TOKEN } } }))).toThrow(/time/)
    expect(() => launchScriptText(input({ where: { pane: { token: 'not-a-token' } }, now: NOW }))).toThrow()
    expect(() => launchScriptText(noWait({ where: { pane: { token: TOKEN } }, now: NOW, checks: ANOTHER }))).toThrow(/replaces its caller/)
    // A move that rests on a left record: the ticket carries its stat, for the wrapper's last look (pane file version 3).
    const withLeft = launchScriptText(input({ where: { pane: { token: TOKEN } }, now: NOW, left: { exitAt: NOW - 60_000 } }))
    const leftTicket = paneTicket({ token: TOKEN, resume: T, by: LAUNCH, dir: ELSEWHERE, at: NOW, configDirs: [CONFIG, OTHER_CONFIG], left: { exitAt: NOW - 60_000 } })
    expect(withLeft).toContain(`$text = '${leftTicket}'`)
    expect(JSON.parse(leftTicket).left).toEqual({ exitAt: NOW - 60_000 })
    expect(() => launchScriptText(input({ where: { pane: { token: TOKEN } }, now: NOW, left: { size: 1.5, mtime: 1 } }))).toThrow()
  })

  test('a ticket naming more than one config folder, or carrying a left record\'s stat, needs pane file version 3, read by the launch itself before the claim, whatever its caller judged (F4)', () => {
    const versionRead = `if ($null -eq $paneV -or $paneV -lt ${PANE_LOOKS_VERSION}) { Refuse 'pane'`
    expect(PANE_LOOKS_VERSION).toBe(3)
    const two = SCRIPTS[4]?.[1] ?? ''
    const oneLeft = launchScriptText(input({ where: { pane: { token: TOKEN } }, now: NOW, configDirs: [CONFIG], left: { exitAt: NOW - 60_000 } }))
    for (const script of [two, oneLeft]) {
      expect(script).toContain(`$paneFile = '${panePath(STATE, TOKEN)}'`)
      expect(script).toContain('try { $paneDoc = [IO.File]::ReadAllText($paneFile) | ConvertFrom-Json; if ($paneDoc.v -is [ValueType]) { $paneV = [long]$paneDoc.v } } catch { $paneV = $null }')
      const read = script.indexOf(versionRead)
      expect(read).toBeGreaterThan(script.indexOf("$transport = 'pane'"))
      expect(read).toBeLessThan(script.indexOf('$taken = New-Claim $claimPath $claimText'))
      expect(script).toContain("s claude wrapper is not of pane file version 3, whose last look reads every config folder its ticket names and checks a left record")
    }
    // One config folder and no left record: a version 2 wrapper takes it, so nothing is read.
    expect(launchScriptText(input({ where: { pane: { token: TOKEN } }, now: NOW, configDirs: [CONFIG] }))).not.toContain('$paneFile')
  })

  test('a ticket carrying Remote Control\'s name needs pane file version 4, which passes it beside its resume: read by the launch itself before the claim, whatever its caller judged', () => {
    expect(PANE_REMOTE_VERSION).toBe(4)
    expect(PANE_VERSION).toBe(5)
    const versionRead = `if ($null -eq $paneV -or $paneV -lt ${PANE_REMOTE_VERSION}) { Refuse 'pane' ($tool + ': this tab' + [char]39 + 's claude wrapper is not of pane file version 4, which passes the Remote Control name beside its resume, and this move turns Remote Control on under one: copy the current claude-wrapper.ps1 into place') }`
    // One config folder and no left record: the name alone asks for the read.
    for (const configDirs of [[CONFIG], [CONFIG, OTHER_CONFIG]]) {
      const script = launchScriptText(input({ where: { pane: { token: TOKEN } }, now: NOW, configDirs, remoteControl: 'lane-x' }))
      const read = script.indexOf(versionRead)
      expect(read).toBeGreaterThan(script.indexOf("$transport = 'pane'"))
      expect(read).toBeLessThan(script.indexOf('$taken = New-Claim $claimPath $claimText'))
      // The ticket carries the name, last; the wrapper passes it as --remote-control <name>.
      expect(script).toContain(`$text = '${paneTicket({ token: TOKEN, resume: T, by: LAUNCH, dir: ELSEWHERE, at: NOW, configDirs, rc: 'lane-x' })}'`)
      expect(script).not.toContain('pane file version 3, whose last look')
    }
  })

  test("this pane's slot: its runner verified (the shipped hash, the id asked for) before the claim, then the record written whole", () => {
    const script = SCRIPTS[5]?.[1] ?? ''
    expect(script).toContain(`$slotOk = $slotHash -eq '${SLOT_SCRIPT_SHA256}'`)
    const check = script.indexOf(`if (-not $slotOk -or $slot["id"] -cne '${SLOT}')`)
    expect(check).toBeGreaterThan(0)
    expect(check).toBeLessThan(script.indexOf('$taken = New-Claim'))
    expect(script).toContain(`$final = '${STATE}\\slots\\${SLOT}.next.json'`)
    expect(script).toContain('$text = [ordered]@{ v = 1; resume = $id; folder = $folder; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); configDirs = [object[]]$configDirs; launcher = \'' + LAUNCH_SCRIPT_SHA256 + "' } | ConvertTo-Json -Compress -Depth 3")
    expect(() => launchScriptText(input({ where: { slot: SLOT } }))).toThrow(/slot's claim/)
    expect(() => launchScriptText(input({ where: { slot: '..\\x' }, claim: 'slot:1-2' }))).toThrow()
    // A verified runner is version 2: its last look checks a left record, carried in the record.
    expect(launchScriptText(input({ where: { slot: SLOT }, claim: `slot:${SLOT}`, left: { exitAt: NOW } }))).toContain(`; left = [ordered]@{ exitAt = ${NOW} } } | ConvertTo-Json -Compress -Depth 3`)
  })

  test('a launch of another process must ask for the floor and the input idle, and a resume for NOT LIVE: never a launch that skips them', () => {
    expect(() => launchScriptText(noWait({ checks: { live: true } }))).toThrow(/checks the floor and the input idle/)
    expect(() => launchScriptText(noWait({ checks: { live: true, floor: true } }))).toThrow(/checks the floor and the input idle/)
    expect(() => launchScriptText(noWait({ checks: { floor: true, input: true } }))).toThrow(/NOT LIVE/)
    // One that replaces its caller adds no process: no floor, and it may ask for the input idle.
    expect(launchScriptText(input())).not.toContain("Refuse 'memory'")
    expect(launchScriptText(input({ checks: { input: true } }))).toContain("Refuse 'input'")
  })

  test('every input is checked: ids, folders (quotes, a semicolon), config folders, claimants, names', () => {
    for (const id of ['', '..\\x', `${T}'`, T.toUpperCase()]) expect(() => launchScriptText(input({ id }))).toThrow()
    for (const folder of ["C:\\o'brien", 'C:\\a;b', 'C:\\a"b', 'relative', 'C:\\a\\..\\b']) expect(() => launchScriptText(input({ folder }))).toThrow()
    expect(() => launchScriptText(input({ configDirs: [] }))).toThrow()
    expect(() => launchScriptText(input({ configDirs: Array.from({ length: 9 }, (_, i) => `C:\\c${i}`) }))).toThrow()
    expect(() => launchScriptText(input({ claim: "launch:x'; calc" }))).toThrow()
    expect(() => launchScriptText(input({ name: "x'; calc" }))).toThrow(/not a session name/)
    expect(() => launchScriptText(input({ tool: "x'; calc" }))).toThrow()
    expect(() => launchScriptText(input({ waitForExit: { pid: -1, created: '1' } }))).toThrow()
  })

  test('a folder a launch never takes is said by its class of character', () => {
    const cases: [string, string][] = [
      ['C:\\a;b', 'holds a semicolon (;)'],
      ["C:\\o'brien", 'holds a quote (straight or typographic)'],
      [`C:\\a${String.fromCharCode(7)}b`, 'holds a control character'],
      ['C:\\a|b', 'holds a character Windows does not take in a folder name'],
      ['relative', 'is not an absolute folder'],
      ['C:\\a\\..\\b', "has a '.' or '..' part"],
    ]
    for (const [folder, said] of cases) {
      expect(launchFolderFault(folder)).toContain(said)
      expect(() => launchScriptText(input({ folder }))).toThrow(new RegExp(said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    }
    expect(launchFolderFault(ELSEWHERE)).toBeUndefined()
    expect(launchFolderSaid('C:\\a;b', 'holds a semicolon (;)')).toBe(
      `the folder "C:\\\\a;b" holds a semicolon (;), so a launch never takes it: it takes an absolute folder with no quote, control character, semicolon, < > | ? * or /, and no '.' or '..' part`,
    )
  })
})

describe('a deadline: a run its caller gave up on places nothing, and takes back what it placed late', () => {
  const DEADLINE = NOW + 20_000
  const late = (where: LaunchInput['where'], claim = LAUNCH) => launchScriptText(input({ where, claim, now: NOW, deadline: DEADLINE }))

  test('past the deadline before the claim: refused, nothing taken or placed', () => {
    for (const script of [late({ window: true }), late({ pane: { token: TOKEN } }), late({ slot: SLOT }, `slot:${SLOT}`), late('auto')]) {
      const check = script.indexOf(`if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -gt ${DEADLINE}) { Refuse 'late'`)
      expect(check).toBeGreaterThan(0)
      expect(check).toBeLessThan(script.indexOf('$taken = New-Claim $claimPath $claimText'))
    }
  })

  test('once placed, past the deadline or with the claim no longer its own: the ticket or the record written over as withdrawn, the claim given back (which turns a window away)', () => {
    for (const script of [late({ window: true }), late({ pane: { token: TOKEN } }), late({ slot: SLOT }, `slot:${SLOT}`), late('auto')]) {
      const after = script.indexOf(`if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -gt ${DEADLINE} -or $null -eq $lockNow -or $lockNow.by -cne $by) {`)
      expect(after).toBeGreaterThan(script.indexOf("} catch { Refuse 'place'"))
      // A lock another launch holds open for a moment (its takeover look) is read again before it counts as taken back; one gone counts at once.
      const read = script.indexOf('for ($look = 1; $look -le 4 -and $null -eq $lockNow; $look++) {')
      expect(read).toBeGreaterThan(script.indexOf("} catch { Refuse 'place'"))
      expect(read).toBeLessThan(after)
      expect(script).toContain('  if ($null -eq $lockNow -and $look -lt 4 -and [IO.File]::Exists($claimPath)) { Start-Sleep -Milliseconds 250 }')
      expect(after).toBeLessThan(script.indexOf('[Console]::Out.WriteLine("launched " + $placed)'))
      expect(script).toContain('  if ($null -ne $final -and $transport -ne "window") { try { [IO.File]::WriteAllText($final, \'{"v":1,"cancelled":true}\') } catch { } }')
      // Refuse gives the claim back, this run's having been taken.
      expect(script).toContain("  Refuse 'late' ($tool + ': the launch was placed past its deadline, or its claim was taken back meanwhile, so it is withdrawn')")
    }
    // Without a deadline, no such step.
    expect(launchScriptText(input())).not.toContain("Refuse 'late'")
    expect(() => launchScriptText(input({ deadline: Number.NaN }))).toThrow(/deadline/)
  })
})

describe('parseLaunch', () => {
  test('reads both answers, the claim and a fallback', () => {
    expect(parseLaunch(`claim ${LAUNCH}\r\nlaunched window - 17716\r\n`)).toEqual({ launched: { transport: 'window', label: '-', pid: 17716 }, claim: LAUNCH })
    expect(parseLaunch(`claim slot:${SLOT}\r\nlaunched slot ${SLOT}\r\n`)).toEqual({ launched: { transport: 'slot', label: SLOT }, claim: `slot:${SLOT}` })
    expect(parseLaunch(`claim ${LAUNCH}\r\nlaunched pane ${TOKEN}\r\n`)).toEqual({ launched: { transport: 'pane', label: TOKEN }, claim: LAUNCH })
    expect(parseLaunch(`claim ${LAUNCH}\r\nfallback slot hash unreadable: denied\r\nlaunched window - 9\r\n`)).toEqual({ launched: { transport: 'window', label: '-', pid: 9 }, claim: LAUNCH, fallback: 'slot hash unreadable: denied' })
    expect(parseLaunch('refused claim self-switch: another switch, restart or launch holds the claim on this conversation\r\n')).toEqual({
      refused: { code: 'claim', why: 'self-switch: another switch, restart or launch holds the claim on this conversation' },
    })
    // A refusal after the claim was taken (and given back) still names it.
    expect(parseLaunch(`claim ${LAUNCH}\r\nrefused place the launch could not be placed: denied\r\n`)).toEqual({ refused: { code: 'place', why: 'the launch could not be placed: denied' }, claim: LAUNCH })
    expect(parseLaunch(`claim ${LAUNCH}\r\nfallback slot hash unreadable: denied\r\nrefused place denied\r\n`)).toEqual({ refused: { code: 'place', why: 'denied' }, claim: LAUNCH, fallback: 'slot hash unreadable: denied' })
    expect(parseLaunch('')).toEqual({ error: 'the launch script printed no answer' })
    expect(parseLaunch('launched elsewhere x\r\n')).toEqual({ error: 'the launch script printed no answer' })
  })
})

describe('pickLaunchTransport: the coordinating note\'s order, for a launch that replaces its caller', () => {
  const probeOf = (change?: (probe: RawProbe) => void): Probe => {
    const parsed = parseProbe(`${JSON.stringify(machine(change))}\r\n`)
    if ('error' in parsed) throw new Error(parsed.error)
    return parsed
  }
  const PANE = { token: TOKEN, pane: { pid: 20, started: ft(1), v: 3 as const } }

  test('this tab first (its wrapper is claude.exe\'s parent), then this pane\'s slot, then a window saying why a slot runner was passed over', () => {
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: PANE, configCount: 1, needsLeft: false })).toEqual({ where: { pane: { token: TOKEN } } })
    expect(pickLaunchTransport(probeOf(p => inSlot(p)), null, { replacing: true, configCount: 1, needsLeft: false })).toEqual({ where: { slot: SLOT } })
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, configCount: 1, needsLeft: false })).toEqual({ where: { window: true } })
    expect(pickLaunchTransport(probeOf(p => inSlot(p, 'e'.repeat(64))), null, { replacing: true, configCount: 1, needsLeft: false })).toEqual({
      where: { window: true },
      fallback: "this pane's claude-slot.ps1 has another SHA-256 than the one shipped (an edited or older copy: copy the shipped script and restart the pane)",
    })
    expect(pickLaunchTransport(probeOf(p => (p.slotSeen = true)), null, { replacing: true, configCount: 1, needsLeft: false })).toEqual({ where: { window: true }, fallback: SLOT_NOT_RECOGNISED })
    // A pane file of another PowerShell: not this tab.
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: { token: TOKEN, pane: { pid: 21, started: ft(1), v: 3 } }, configCount: 1, needsLeft: false })).toEqual({ where: { window: true } })
    // A wrapper of version 2 reads its own config folder alone: not for a launch that reads two.
    const older = { token: TOKEN, pane: { pid: 20, started: ft(1), v: 2 as const } }
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: older, configCount: 1, needsLeft: false })).toEqual({ where: { pane: { token: TOKEN } } })
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: older, configCount: 2, needsLeft: false })).toEqual({ where: { window: true } })
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: PANE, configCount: 2, needsLeft: false })).toEqual({ where: { pane: { token: TOKEN } } })
  })

  test("a launch that rests on a left record: a tab of pane file version 3, or this pane's slot, whose runner of the shipped hash is version 2; else a window", () => {
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: PANE, configCount: 1, needsLeft: true })).toEqual({ where: { pane: { token: TOKEN } } })
    const older = { token: TOKEN, pane: { pid: 20, started: ft(1), v: 2 as const } }
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: older, configCount: 1, needsLeft: true })).toEqual({ where: { window: true } })
    expect(pickLaunchTransport(probeOf(p => inSlot(p)), null, { replacing: true, configCount: 1, needsLeft: true })).toEqual({ where: { slot: SLOT } })
    expect(paneNoLeft(older.pane)).toMatch(/pane file is version 2/)
    expect(paneNoLeft(PANE.pane)).toBeUndefined()
  })

  test("a launch that turns Remote Control on under a name: a tab of pane file version 4, whose wrapper passes it, or this pane's slot; else a window", () => {
    const current = { token: TOKEN, pane: { pid: 20, started: ft(1), v: 4 as const } }
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: current, configCount: 1, needsLeft: false, remoteControl: true })).toEqual({ where: { pane: { token: TOKEN } } })
    // A version 3 wrapper resumes with --resume alone: passed over for a new window when Remote Control is on, kept when it is off.
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: PANE, configCount: 1, needsLeft: false, remoteControl: true })).toEqual({ where: { window: true } })
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: PANE, configCount: 1, needsLeft: false })).toEqual({ where: { pane: { token: TOKEN } } })
    expect(pickLaunchTransport(probeOf(p => inSlot(p)), null, { replacing: true, pane: PANE, configCount: 1, needsLeft: false, remoteControl: true })).toEqual({ where: { slot: SLOT } })
  })

  test("a launch that names a model: a tab of pane file version 5, whose wrapper passes it, or this pane's slot; a version 4 pane is passed over for a window", () => {
    const five = { token: TOKEN, pane: { pid: 20, started: ft(1), v: 5 as const } }
    const four = { token: TOKEN, pane: { pid: 20, started: ft(1), v: 4 as const } }
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: five, configCount: 1, needsLeft: false, model: true })).toEqual({ where: { pane: { token: TOKEN } } })
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: four, configCount: 1, needsLeft: false, model: true })).toEqual({ where: { window: true } })
    // Without a model, a version 4 pane keeps its tab; with Remote Control alone, so does it.
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: four, configCount: 1, needsLeft: false })).toEqual({ where: { pane: { token: TOKEN } } })
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, pane: four, configCount: 1, needsLeft: false, remoteControl: true })).toEqual({ where: { pane: { token: TOKEN } } })
    // A slot comes before a version 4 tab, which can't pass the model: the slot's runner passes it.
    expect(pickLaunchTransport(probeOf(p => inSlot(p)), null, { replacing: true, pane: four, configCount: 1, needsLeft: false, model: true })).toEqual({ where: { slot: SLOT } })
  })

  test("a window a launch opened (its wrapper hosted): placement.json's places first when it names any, then this window; with none, this window; a tab typed in keeps its session", () => {
    const HOSTED = { token: TOKEN, pane: { ...PANE.pane, hosted: true as const } }
    const read = readPlacement(JSON.stringify({ v: 1, layout: [], restart: { prefer: ['slot', 'window'] }, launch: { prefer: ['window'], window: { name: 'claude-overflow' } } }))
    if (!('placement' in read)) throw new Error(read.errors.join('; '))
    const placed = read.placement
    // Hosted, with a placed window: that window first, then this one.
    for (const using of ['restart', 'launch'] as const) {
      expect(pickLaunchTransport(probeOf(), placed, { replacing: true, using, pane: HOSTED, configCount: 1, needsLeft: false, folder: ELSEWHERE, title: 'lane-x' })).toEqual({ where: { window: { name: 'claude-overflow' } }, then: [{ pane: { token: TOKEN } }] })
    }
    // Hosted, with no placement, or one that names no place: this window, as before.
    expect(pickLaunchTransport(probeOf(), null, { replacing: true, using: 'restart', pane: HOSTED, configCount: 1, needsLeft: false })).toEqual({ where: { pane: { token: TOKEN } } })
    const bare = readPlacement(JSON.stringify({ v: 1, layout: [] }))
    if (!('placement' in bare)) throw new Error(bare.errors.join('; '))
    expect(pickLaunchTransport(probeOf(), bare.placement, { replacing: true, using: 'restart', pane: HOSTED, configCount: 1, needsLeft: false })).toEqual({ where: { pane: { token: TOKEN } } })
    // Typed at a prompt (not hosted): this tab, whatever the placement.
    expect(pickLaunchTransport(probeOf(), placed, { replacing: true, using: 'restart', pane: PANE, configCount: 1, needsLeft: false, folder: ELSEWHERE, title: 'lane-x' })).toEqual({ where: { pane: { token: TOKEN } } })
    // A hosted pane file another PowerShell wrote: no pane at all, the placement's place, then a new window.
    expect(pickLaunchTransport(probeOf(), placed, { replacing: true, using: 'restart', pane: { token: TOKEN, pane: { pid: 21, started: ft(1), v: 3, hosted: true } }, configCount: 1, needsLeft: false, folder: ELSEWHERE, title: 'lane-x' })).toEqual({ where: { window: { name: 'claude-overflow' } }, then: [{ window: true }] })
    // The pane file says hosted only as "hosted": true.
    expect(parsePane(JSON.stringify({ v: 3, pid: 20, started: ft(1), hosted: true }))).toEqual({ pid: 20, started: ft(1), v: 3, hosted: true })
    expect(parsePane(JSON.stringify({ v: 3, pid: 20, started: ft(1), hosted: 'yes' }))).toEqual({ pid: 20, started: ft(1), v: 3 })
    expect(parsePane(JSON.stringify({ v: 3, pid: 20, started: ft(1) }))).toEqual({ pid: 20, started: ft(1), v: 3 })
  })

  test('configCount and needsLeft are required, never defaulted: a caller that leaves either out is refused, not given a weaker tab (F4)', () => {
    expect(() => pickLaunchTransport(probeOf(), null, { replacing: true, pane: PANE } as never)).toThrow(/1 to 8 config folders/)
    expect(() => pickLaunchTransport(probeOf(), null, { replacing: true, pane: PANE, configCount: 2 } as never)).toThrow(/needsLeft/)
    expect(() => pickLaunchTransport(probeOf(), null, { replacing: true, configCount: 0, needsLeft: false })).toThrow(/1 to 8/)
    expect(() => pickLaunchTransport(probeOf(), null, { replacing: true, configCount: 9, needsLeft: false })).toThrow(/1 to 8/)
    expect(() => pickLaunchTransport(probeOf(), null, { replacing: true, configCount: 1.5, needsLeft: false })).toThrow(/1 to 8/)
  })

})

describe('every path named by an id is built by one helper, which refuses any other id before joining', () => {
  const BAD = ['..\\x', '..%5cx', '../x', 'C:\\Windows\\x', `${T}x`, `${T.slice(0, 35)}`, T.toUpperCase(), `${T}\\..\\x`, '1'.repeat(80), '', '20-5\\..\\x']

  test('claims, left records, pokes, wake markers, pending markers, self-checks, the gate: session ids', () => {
    for (const file of ['claim', 'left', 'poke', 'wake', 'pending', 'selfcheck', 'gate'] as const) {
      expect(idPath(STATE, file, T).startsWith(`${STATE}\\`)).toBe(true)
      for (const id of BAD) expect(() => idPath(STATE, file, id)).toThrow()
      expect(() => idPath(STATE, file, SLOT)).toThrow()
      expect(() => idPath(STATE, file, 5)).toThrow()
    }
    expect(idPath(STATE, 'left', T)).toBe(`${STATE}\\left\\${T}.json`)
    expect(idPath(STATE, 'poke', T)).toBe(`${STATE}\\poke\\${T}.json`)
    expect(wakePath(STATE, T)).toBe(`${STATE}\\wake\\${T}.json`)
    expect(() => wakePath(STATE, '..\\x')).toThrow()
  })

  test('slots: a runner\'s id, `<pid>-<created>`; the wrapper\'s panes: a token', () => {
    expect(idPath(STATE, 'slotRecord', SLOT)).toBe(`${STATE}\\slots\\${SLOT}.next.json`)
    expect(idPath(STATE, 'slotBeacon', SLOT)).toBe(`${STATE}\\slots\\${SLOT}.state.json`)
    for (const id of [...BAD, T, '20-', '-5', `${'1'.repeat(11)}-5`]) expect(() => idPath(STATE, 'slotRecord', id)).toThrow()
    expect(idPath(STATE, 'pane', TOKEN)).toBe(`${STATE}\\panes\\${TOKEN}.json`)
    for (const id of BAD) expect(() => idPath(STATE, 'paneTicket', id)).toThrow()
  })

  test('the launcher\'s own path is named by its hash, refusing anything else; the copy for use by hand keeps the name the README gives', () => {
    expect(launchScriptPath(STATE)).toBe(`${STATE}\\claude-launch-${LAUNCH_SCRIPT_SHA256.slice(0, 8)}.ps1`)
    expect(launchScriptPath(STATE, 'ab'.repeat(32))).toBe(`${STATE}\\claude-launch-abababab.ps1`)
    for (const sha of ['', 'x', 'AB'.repeat(32), `${'ab'.repeat(32)}\\..`, '..\\x']) expect(() => launchScriptPath(STATE, sha)).toThrow(/not a SHA-256/)
    expect(launchHandPath(STATE)).toBe(`${STATE}\\claude-launch.ps1`)
  })

  test('the readers and writers that never throw get no path at all for another id', () => {
    for (const id of BAD) {
      expect(idPathOrNone(STATE, 'left', id)).toBeUndefined()
      expect(pendingPath(STATE, id)).toBeUndefined()
      expect(selfcheckPath(STATE, id)).toBeUndefined()
      expect(panePath(STATE, id)).toBeUndefined()
      expect(paneTicketPath(STATE, id)).toBeUndefined()
    }
  })
})

describe('launch(): Remote Control at launch, always under a name, at every place; a first prompt\'s file (#63), for a plain window alone', () => {
  const PROMPT = 'C:\\Users\\u\\briefs\\lane x.md'
  const RUN = '  & $launchPath -Resume $id -Dir $folder -ConfigDir $configDirs -Wrapper -Hosted'

  test('the window hands claude-launch.ps1 -RemoteControl <name> and -PromptFile <path>, after -Wrapper -Hosted, the prompt by its path alone', () => {
    const resumed = innerOf(launchScriptText(input({ remoteControl: 'lane-y' })))
    expect(resumed).toContain(`${RUN} -RemoteControl $rcName\r\n`)
    expect(resumed).toContain("\r\n$rcName = 'lane-y'\r\n")
    expect(innerOf(launchScriptText(input({ promptFile: PROMPT })))).toContain(`${RUN} -PromptFile $promptFile\r\n`)
    const both = innerOf(launchScriptText(input({ remoteControl: 'lane-y', promptFile: PROMPT })))
    expect(both).toContain(`${RUN} -RemoteControl $rcName -PromptFile $promptFile\r\n`)
    expect(both).toContain("\r\n$rcName = 'lane-y'\r\n")
    expect(both).toContain(`\r\n$promptFile = '${PROMPT}'\r\n`)
    // A start's `true` is its own name, given by name: claude-launch.ps1 never names it for the launch.
    const start = innerOf(launchScriptText({ ...START, remoteControl: true, promptFile: PROMPT }))
    expect(start).toContain('  & $launchPath -Start $id -Name $name -Dir $folder -ConfigDir $configDirs -Wrapper -Hosted -RemoteControl $rcName -PromptFile $promptFile\r\n')
    expect(start).toContain("\r\n$rcName = 'lane-x'\r\n")
    // No line passes a bare -RemoteControl, whatever was asked.
    for (const script of [resumed, both, start]) expect(script).not.toMatch(/-RemoteControl(\r\n| -PromptFile)/)
    // The by-hand lines name neither: a way back into the conversation, and a prompt goes once, by the launch.
    for (const line of both.split('\r\n').filter(line => line.includes('$handPath + "'))) expect(line).not.toMatch(/RemoteControl|PromptFile|rcName|promptFile/)
  })

  test('a resume takes a name (--name beside --resume, measured on 2.1.352), at every place; Remote Control `true` is that name, and throws without one', () => {
    for (const where of [{ window: true } as const, { pane: { token: TOKEN } }]) {
      expect(() => launchScriptText(input({ where, now: NOW, remoteControl: true }))).toThrow(/Remote Control at launch is `true` only with the launch's own `name`/)
    }
    expect(() => launchScriptText(input({ name: 'Lane X' }))).toThrow(/a resume's name is not a session name/)
    // The plain window: -Name $name beside -Resume, and Remote Control under it.
    const window = innerOf(launchScriptText(input({ name: 'lane-r', remoteControl: true })))
    expect(window).toContain('  & $launchPath -Resume $id -Name $name -Dir $folder -ConfigDir $configDirs -Wrapper -Hosted -RemoteControl $rcName\r\n')
    expect(window).toContain("\r\n$name = 'lane-r'\r\n")
    expect(window).toContain("\r\n$rcName = 'lane-r'\r\n")
    // This tab: the ticket's name.
    expect(launchScriptText(input({ where: { pane: { token: TOKEN } }, now: NOW, name: 'lane-r' }))).toContain(`$text = '${paneTicket({ token: TOKEN, resume: T, by: LAUNCH, dir: ELSEWHERE, at: NOW, configDirs: [CONFIG, OTHER_CONFIG], name: 'lane-r' })}'`)
    // A slot's record: name beside resume.
    expect(launchScriptText(input({ where: { slot: SLOT }, claim: `slot:${SLOT}`, name: 'lane-r' }))).toContain("$text = [ordered]@{ v = 1; resume = $id; name = 'lane-r'; folder = $folder; ")
    // A tab: -Name after -Resume on the slot runner's line.
    expect(launchScriptText(input({ where: { tab: { window: 'claude-1', title: 'tab one' } }, claim: `launch:${T}`, name: 'lane-r' }))).toContain(` -Resume ${T} -Name lane-r `)
  })

  test("a color is left at colorPath by the id, after the claim and before the place, and never refuses the launch; a color /color doesn't take throws", () => {
    const script = launchScriptText(input({ color: 'purple' }))
    const at = script.indexOf(`$colorPath = '${colorPath(STATE, T)}'`)
    expect(at).toBeGreaterThan(script.indexOf('[Console]::Out.WriteLine("claim " + $by)'))
    expect(at).toBeLessThan(script.indexOf('$inner = '))
    expect(script).toContain(`'{"v":1,"color":"purple","at":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + '}'`)
    // Its own try, which swallows a failure: never a Refuse.
    const line = script.split('\r\n').find(l => l.includes('$colorTemp = ')) ?? ''
    expect(line.startsWith('try { ') && line.endsWith(' } catch { }') && !line.includes('Refuse')).toBe(true)
    expect(launchScriptText(input({}))).not.toContain('$colorPath')
    expect(() => launchScriptText(input({ color: 'teal' as LaunchColor }))).toThrow(/a launch's color is one \/color takes/)
    expect(colorPath(STATE, T)).toBe(`${STATE}\\colors\\${T}.json`)
    expect(() => colorPath(STATE, 'not-an-id')).toThrow()
  })

  test('every place carries Remote Control\'s name: the ticket\'s rc, the record\'s rc, the tab\'s and the named window\'s -RemoteControl, the plain window\'s -RemoteControl $rcName, and \'auto\' either way', () => {
    const named = { remoteControl: 'lane-x' }
    // This tab: the ticket's rc, which the wrapper of pane file version 4 passes beside its resume.
    const pane = launchScriptText(input({ where: { pane: { token: TOKEN } }, now: NOW, ...named }))
    expect(pane).toContain(`$text = '${paneTicket({ token: TOKEN, resume: T, by: LAUNCH, dir: ELSEWHERE, at: NOW, configDirs: [CONFIG, OTHER_CONFIG], rc: 'lane-x' })}'`)
    // This pane's slot, and an idle slot elsewhere (a resume and a start): the record's rc, which the slot runner hands on.
    const RECORD_RC = "at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); rc = 'lane-x'; configDirs = [object[]]$configDirs; launcher = '"
    expect(launchScriptText(input({ where: { slot: SLOT }, claim: `slot:${SLOT}`, ...named }))).toContain(`$text = [ordered]@{ v = 1; resume = $id; folder = $folder; ${RECORD_RC}${LAUNCH_SCRIPT_SHA256}' } | ConvertTo-Json -Compress -Depth 3`)
    expect(launchScriptText(noWait({ kind: 'start', name: 'lane-x', where: { slot: SLOT }, claim: `slot:${SLOT}`, checks: { fresh: true, floor: true, input: true }, remoteControl: true }))).toContain(`$text = [ordered]@{ v = 1; start = $id; name = 'lane-x'; folder = $folder; ${RECORD_RC}${LAUNCH_SCRIPT_SHA256}' } | ConvertTo-Json -Compress`)
    // A tab, and a named window: -RemoteControl <name> on the slot runner's line, after the launcher.
    const tab = launchScriptText(input({ where: { tab: { window: 'claude-1', title: 'tab one' } }, claim: `launch:${T}`, ...named }))
    expect(tab).toContain(` -Claim launch:${T} -Launcher ${LAUNCH_SCRIPT_SHA256} -RemoteControl lane-x'`)
    const window = launchScriptText(noWait({ where: { window: { name: 'claude-overflow' } }, claim: `launch:${T}`, checks: ANOTHER, ...named }))
    expect(window).toContain(` -Launcher ${LAUNCH_SCRIPT_SHA256} -RemoteControl lane-x'`)
    // Its plain fallback, when Windows Terminal or the slot runner isn't there: the window's own -RemoteControl $rcName.
    expect(innerOf(window)).toContain(' -Wrapper -Hosted -RemoteControl $rcName\r\n')
    // 'auto': this pane's slot's record, or the window.
    const auto = launchScriptText(input({ id: W, folder: REPO, where: 'auto', ...named }))
    expect(auto).toContain(RECORD_RC)
    expect(innerOf(auto)).toContain("\r\n$rcName = 'lane-x'\r\n")
    // The tab's line: a session name only.
    expect(() => wtTabLine({ powershell: POWERSHELL, stateDir: STATE, window: 'claude-1', title: 'tab one', folder: ELSEWHERE, run: { resume: T, claim: `launch:${T}`, remoteControl: 'Lane X' } })).toThrow(/a tab's Remote Control name is a session name/)
  })

  test('without them, every script is what it was: no -RemoteControl, no -PromptFile, no prompt check', () => {
    for (const [, script] of SCRIPTS) {
      expect(script).not.toMatch(/RemoteControl|PromptFile|promptFile|rcName|Refuse 'prompt'/)
      if (script.includes("$inner = '")) expect(innerOf(script)).not.toMatch(/RemoteControl|PromptFile|promptFile|rcName/)
    }
  })

  test("M1: the launch runs claude-launch.ps1's own checks before the claim, as the window's interpreter will hand the prompt on, and refuses 'prompt' with the reason", () => {
    const script = launchScriptText(input({ promptFile: PROMPT }))
    // One list, in both: the script holds it line for line.
    expect(LAUNCH_SCRIPT_TEXT).toContain(`${PROMPT_CHECK.join('\n')}\n`)
    expect(LAUNCH_SCRIPT_TEXT).toContain(`${FIND_CLAUDE.join('\n')}\n`)
    expect(script).toContain(PROMPT_CHECK.join('\r\n'))
    expect(script).toContain(FIND_CLAUDE.join('\r\n'))
    const claim = script.indexOf('function New-Claim(')
    const rule = script.indexOf('$pwshOk = $null -ne $pwsh')
    const chosen = script.indexOf("\r\n$pwshOk = $windowHost -ceq 'pwsh7'\r\n")
    // A first prompt cmd would host is a fault of cmd's before the prompt is read (cmd would read % ^ & ! in it): the window goes to the next usable PowerShell, never refused `prompt` for it.
    const policy = script.indexOf("$cmdFault = 'a first prompt goes on claude''s command line, and cmd would read % ^ & ! in it as its own'")
    expect(script).not.toContain("if ($windowHost -ceq 'cmd') { Refuse 'prompt' ")
    const read = script.indexOf('$promptRead = Read-Prompt $promptFile (-not $pwshOk)')
    const refused = script.indexOf("if ($null -ne $promptRead.why) { Refuse 'prompt' ($tool + ': the first prompt ' + $promptFile + ' ' + $promptRead.why) }")
    const exe = script.indexOf("if ($null -ne $exe) { $exeWhy = Get-PromptExeFault $exe; if ($null -ne $exeWhy) { Refuse 'prompt'")
    expect(rule).toBeGreaterThan(0)
    expect(read).toBeGreaterThan(rule)
    expect(refused).toBeGreaterThan(read)
    expect(exe).toBeGreaterThan(refused)
    expect(exe).toBeLessThan(claim)
    // The interpreter rule is read once in the run, and the window's choice, its Group Policy read with it, is made
    // before the prompt is checked: the prompt is checked as the interpreter that will hand it on (a PowerShell 7
    // a policy turns away gives Windows PowerShell's checks).
    expect(script.split("GetFolderPath('ProgramFiles').TrimEnd").length - 1).toBe(1)
    expect([chosen > rule, policy > 0, read > chosen, read > policy]).toEqual([true, true, true, true])
  })

  test('M1: the window records a prompt refused after the launch as that, with its claim given back and no by-hand line', () => {
    const inner = innerOf(launchScriptText(input({ promptFile: PROMPT })))
    expect(PROMPT_REFUSED_EXIT).toBe(4)
    expect(inner).toContain('$global:ClaudeLaunchPromptRefused = $null\r\n')
    const from = inner.indexOf('if ($code -eq 4 -and $null -ne $global:ClaudeLaunchPromptRefused) {')
    expect(from).toBeGreaterThan(inner.indexOf('  & $launchPath'))
    const branch = inner.slice(from, inner.indexOf('  exit 4\r\n', from))
    expect(branch).toContain('Write-Refused ("claude-launch.ps1 refused the first prompt "')
    expect(branch).toContain('  Release-Claim\r\n')
    expect(branch).not.toContain('$handPath')
    expect(innerOf(launchScriptText(input()))).not.toContain('ClaudeLaunchPromptRefused')
  })

  test('a name is a session name, a path the launch folder rule\'s; anything else throws before a script is built', () => {
    for (const remoteControl of ['', 'Lane X', 'a'.repeat(41), 'x;y', false, 1] as unknown[]) expect(() => launchScriptText(input({ remoteControl } as unknown as Partial<LaunchInput>))).toThrow(/Remote Control at launch is true or a session name/)
    for (const promptFile of ['relative\\brief.md', 'C:\\a;b.md', "C:\\o'brien.md", 'C:\\a\\..\\b.md', 'C:\\a/b.md', `C:\\${'x'.repeat(240)}`]) expect(() => launchScriptText(input({ promptFile }))).toThrow(/the prompt file .+ so a launch never takes it/)
  })

  test("only a plain window takes a prompt's file: the claude wrapper's ticket, a slot's record, a tab, a named window and 'auto' throw; each takes Remote Control's name", () => {
    const places: [Partial<LaunchInput>, string][] = [
      [{ where: { pane: { token: TOKEN } }, now: NOW }, 'this tab'],
      [{ where: { slot: SLOT }, claim: `slot:${SLOT}` }, "this pane's slot"],
      [{ where: { tab: { window: 'claude-1', title: 'tab one' } }, claim: `launch:${T}` }, 'a tab'],
      [{ where: { window: { name: 'claude-overflow' } }, claim: `launch:${T}` }, 'a named window'],
      [{ id: W, folder: REPO, where: 'auto' }, "'auto'"],
    ]
    for (const [place, name] of places) {
      // The place itself is a launch it builds; only the prompt's file turns it away.
      expect(launchScriptText(input(place))).toContain("$ErrorActionPreference = 'Stop'")
      expect([name, launchScriptText(input({ ...place, remoteControl: 'lane-x' })).includes('lane-x')]).toEqual([name, true])
      let said = ''
      try {
        launchScriptText(input({ ...place, promptFile: PROMPT }))
      } catch (error) {
        said = String(error)
      }
      expect([name, said]).toEqual([name, expect.stringMatching(/a first prompt's file at launch goes to a plain window \(\{ window: true \}\) alone/)])
    }
  })
})
