// claude-launch.ps1 (plugins/self-switch/slot/claude-launch.ps1), the one script that starts claude:
// its pinned hash and its version line; the launch environment it applies, equal to the machine code's
// LAUNCH_ENV_CLEAR, LAUNCH_ENV_DROP and LAUNCH_ENV_SET, right before claude, WT_SESSION and WT_PROFILE_ID
// never named; its argument checks before anything changes; -Lane through lanes.json, saying which
// conversation; its own last look (RECHECK and LEFT_RECHECK, line for line), by hand too, against a
// holder the stub plays. And a scan: nothing else in the repository starts
// claude but the claude wrapper, the person's own `claude`; the slot runner goes through this script.
// -Wrapper: the claude wrapper's copy the machine code carries (WRAPPER_SCRIPT_TEXT, the tools/ file byte
// for byte, pinned by WRAPPER_SCRIPT_SHA256 and by the script's own $WrapperSha256), checked by its bytes
// and run from them, before the last look. Then, on Windows, it runs for real in Windows PowerShell 5.1 and PowerShell 7 against
// the stub claude.exe (scripts/claude-wrapper-stub.cs, compiled into a temporary folder), whose
// USERPROFILE, LOCALAPPDATA and CLAUDE_CONFIG_DIR are temporary folders and whose PATH holds no claude
// (stub.mjs's fence), with and without the wrapper's copy, and under a Restricted execution policy set
// for the process alone; and faults are planted in a copy of the script, each caught. Run with
// `node --test "scripts/*.test.mjs"`.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { compileStub, fence, holder, stubWork } from './stub.mjs'
import { ROOT } from './sync-shared.mjs'

const LAUNCH = join(ROOT, 'plugins', 'self-switch', 'slot', 'claude-launch.ps1')
const bytes = readFileSync(LAUNCH)
const script = bytes.toString('utf8')
const machine = await import(pathToFileURL(join(ROOT, 'shared', 'hooks', 'machine.ts')).href)
const WRAPPER = join(ROOT, 'tools', 'claude-wrapper', 'claude-wrapper.ps1')
const wrapperBytes = readFileSync(WRAPPER)
const sha256 = data => createHash('sha256').update(data).digest('hex')
/** The one line said before a direct start with -Wrapper. */
const SAID_LINE = "if ($Wrapper) { Write-Host ('claude-launch: ' + $wrapperWhy + '. Claude starts directly, so a restart from this session opens in a new window or tab.') }"

const isWindows = process.platform === 'win32'
const SYSTEM_ROOT = process.env.SystemRoot ?? 'C:\\Windows'
const WINDOWS_POWERSHELL = join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const PWSH = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe')
const SHELLS = [
  ['Windows PowerShell 5.1', WINDOWS_POWERSHELL],
  ['PowerShell 7', PWSH],
].filter(([, path]) => existsSync(path))

test('the hash the plugins pin is the script\'s own, and the script is plain ASCII with LF line ends', () => {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), machine.LAUNCH_SCRIPT_SHA256)
  assert.ok(bytes.every(b => b < 128), 'Windows PowerShell 5.1 reads a file without a BOM as ANSI: keep it ASCII')
  assert.ok(!bytes.includes(13), 'committed with LF line ends (.gitattributes), so the hash is of that')
})

// Every reader hashes an embedded script through Get-Sha256, or reads the hand copy's version line, only up to 64 KB:
// past it, the launch refuses its own copy. Wrappers, slot runners and older releases still running keep that limit,
// so the script shrinks; the limit never grows.
test('each embedded script is under its readers\' size limit, with 1024 bytes to spare', () => {
  const limit = 65536
  assert.ok(machine.GET_SHA256.join('\n').includes(`.Length -gt ${limit}) { return $null }`), 'Get-Sha256 reads up to the limit this test holds')
  assert.ok(machine.INSTALL_HAND_COPY.join('\n').includes(`.Length -le ${limit} `), 'the hand copy is read up to the same limit')
  for (const path of [LAUNCH, join(ROOT, 'plugins', 'self-switch', 'slot', 'claude-slot.ps1'), join(ROOT, 'plugins', 'self-switch', 'slot', 'claude-layout.ps1'), WRAPPER]) {
    const size = statSync(path).size
    const name = relative(ROOT, path).split('\\').join('/')
    assert.ok(size <= limit - 1024, `${name} is ${size} bytes; its readers refuse over ${limit}, and it must leave 1024 to spare. Fix: shorten ${name} to ${limit - 1024} bytes or less (tighten comments, then repeated code), then run node scripts/embed-launch.mjs; never raise the limit.`)
  }
})

test('the copy the machine code carries (LAUNCH_SCRIPT_TEXT) is the script, byte for byte, and travels whole in base64', () => {
  assert.equal(machine.LAUNCH_SCRIPT_TEXT, script, 'run `node scripts/embed-launch.mjs` after an edit to claude-launch.ps1')
  assert.equal(createHash('sha256').update(machine.LAUNCH_SCRIPT_TEXT).digest('hex'), machine.LAUNCH_SCRIPT_SHA256)
  assert.equal(Buffer.from(machine.asciiBase64(machine.LAUNCH_SCRIPT_TEXT), 'base64').toString('utf8'), script)
  assert.throws(() => machine.asciiBase64('caf\u00e9'), /not ASCII/)
})

test('its version line is the machine code\'s LAUNCH_SCRIPT_VERSION: the copy kept for use by hand is replaced only by a higher one', () => {
  assert.equal(script.match(/^# claude-launch version (\d{1,6})$/gm)?.length, 1)
  assert.equal(Number(/^# claude-launch version (\d{1,6})$/m.exec(script)?.[1]), machine.LAUNCH_SCRIPT_VERSION)
  // The header says how it gets there: no one copies it.
  assert.ok(!/Copy it/.test(script))
  assert.ok(script.includes('# as claude-launch-<the first 8 hex digits of its SHA-256>.ps1, one file per version of the plugins,'))
})

test('its lists are the machine code\'s: LAUNCH_ENV_CLEAR (SESSION_MARKERS, NO_COLOR among them) and LAUNCH_ENV_DROP (CLAUDE_PANE_TOKEN among them) cleared, LAUNCH_ENV_SET set', () => {
  assert.ok(script.includes(`$Clear = ${machine.LAUNCH_ENV_CLEAR.map(name => `'${name}'`).join(', ')}\n`))
  assert.ok(script.includes(`$Drop = ${machine.LAUNCH_ENV_DROP.map(name => `'${name}'`).join(', ')}\n`))
  assert.deepEqual(machine.LAUNCH_ENV_DROP, ['PSExecutionPolicyPreference', 'CLAUDE_PANE_TOKEN'])
  assert.ok(script.includes('foreach ($n in $Drop) { [Environment]::SetEnvironmentVariable($n, [NullString]::Value, [EnvironmentVariableTarget]::Process) }'))
  assert.deepEqual(machine.LAUNCH_ENV_CLEAR, [...machine.SESSION_MARKERS])
  assert.ok(machine.LAUNCH_ENV_CLEAR.includes('NO_COLOR'))
  const set = Object.entries(machine.LAUNCH_ENV_SET).map(([name, value]) => `${name} = '${value}'`).join('; ')
  assert.ok(script.includes(`$Set = [ordered]@{ ${set} }\n`))
  assert.deepEqual(Object.keys(machine.LAUNCH_ENV_SET), ['CLAUDE_CODE_FORCE_SESSION_PERSISTENCE', 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP'])
})

test('WT_SESSION and WT_PROFILE_ID are never cleared or set; the REAP setting is never cleared', () => {
  const code = script.split('\n').filter(line => !line.trimStart().startsWith('#'))
  for (const name of ['WT_SESSION', 'WT_PROFILE_ID']) assert.ok(!code.some(line => line.includes(name)), `${name} is named only in comments`)
  assert.ok(!machine.LAUNCH_ENV_CLEAR.includes('CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP'))
  assert.ok(!machine.LAUNCH_ENV_CLEAR.includes('WT_SESSION') && !machine.LAUNCH_ENV_CLEAR.includes('WT_PROFILE_ID'))
  // Removed by [NullString]::Value (PowerShell would pass $null as "", which PowerShell 7 keeps), never set to $null.
  assert.ok(script.includes('foreach ($n in $Clear) { [Environment]::SetEnvironmentVariable($n, [NullString]::Value, [EnvironmentVariableTarget]::Process) }'))
  assert.ok(!/SetEnvironmentVariable\([^)]*,\s*\$null/.test(script))
})

test('the launch environment comes after the arguments, the module path, the folder and claude\'s path, and right before claude', () => {
  // The last check of the arguments (the first prompt's, after the folder's); claude's path, which can only
  // be looked for in the folder, is checked after it, and before the environment changes.
  const lastCheck = script.indexOf('  if ($null -ne $promptRead.why) { Stop-Prompt $promptRead.why }')
  assert.ok(script.indexOf("if ($Dir -and -not (Test-Folder $Dir)) { Stop-Launch") < lastCheck)
  const noClaude = script.indexOf("if ($null -eq $exe) { Stop-Launch 'no claude.exe was found")
  const look = script.indexOf('  $why = Get-Live $lookId $lookIn')
  const held = script.lastIndexOf('Stop-Launch')
  const modules = script.indexOf("  $env:PSModulePath = @(([Environment]::GetFolderPath('MyDocuments')")
  const location = script.indexOf('if ($Dir) { Set-Location -LiteralPath $Dir }')
  const pinned = script.indexOf("$pinned = Join-Path $env:USERPROFILE '.local\\bin\\claude.exe'")
  const clear = script.indexOf('foreach ($n in $Clear)')
  const policy = script.indexOf('foreach ($n in $Drop) { [Environment]::SetEnvironmentVariable($n, [NullString]::Value, [EnvironmentVariableTarget]::Process) }')
  const set = script.indexOf('foreach ($n in $Set.Keys)')
  const claude = script.indexOf('& $exe @claudeArgs')
  assert.ok(lastCheck > 0 && lastCheck < modules, 'every check of the arguments stops it before anything changes')
  assert.ok(noClaude > pinned && noClaude < clear, 'no claude found stops it before the environment changes')
  // The last look, right before the environment: held, it stops there, the last stop of all.
  assert.ok(look > noClaude && look < clear, 'the last look comes after claude is found, and before the environment')
  assert.ok(held > look && held < clear, 'a conversation held stops it before the environment changes')
  assert.ok(modules < location && location < pinned && pinned < clear, 'the module path, the folder and claude\'s path come first')
  assert.ok(clear < policy && policy < set && set < claude, 'then the environment, right before claude')
  // Nothing between the environment and claude could set a marker again: no profile, no module, no location.
  const between = script.slice(clear, claude)
  assert.ok(!/Set-Location|Import-Module|\$PROFILE|\. \$|Invoke-Expression/.test(between))
  // The module path only in Windows PowerShell 5.1: PowerShell 7 keeps its own.
  assert.ok(script.includes("if ($PSVersionTable.PSEdition -ne 'Core') {"))
})

test('claude is %USERPROFILE%\\.local\\bin\\claude.exe when it is there, else the first claude application on PATH; never a permission flag', () => {
  assert.ok(script.indexOf("$pinned = Join-Path $env:USERPROFILE '.local\\bin\\claude.exe'") < script.indexOf("@(Get-Command -Name 'claude' -CommandType Application -ErrorAction SilentlyContinue)"))
  assert.ok(script.includes('if ($null -eq $exe) {\n  $found = @(Get-Command'))
  const runs = script.split('\n').filter(line => line.includes('& $exe'))
  assert.deepEqual(runs.map(line => line.trim()), ['& $exe @claudeArgs'])
  // Its arguments: the launch's own, Remote Control, then '--' and the prompt; nothing else is ever added.
  const adds = script.split('\n').filter(line => /\$claudeArgs \+?=/.test(line)).map(line => line.trim())
  assert.deepEqual(adds, [
    '$claudeArgs = @()',
    "if ($Resume) { $claudeArgs += '--resume', $Resume } elseif ($Start) { $claudeArgs += '--session-id', $Start }",
    "if ($Model) { $claudeArgs += '--model', $Model }",
    "if ($Name) { $claudeArgs += '--name', $Name }",
    "$claudeArgs += '--remote-control'",
    'if ($RemoteControlName) { $claudeArgs += $RemoteControlName } elseif ($Name) { $claudeArgs += $Name }',
    "if ($null -ne $promptArg) { $claudeArgs += '--', $promptArg }",
  ])
  for (const flag of ['--permission-mode', '--dangerously-skip-permissions', 'bypassPermissions', 'acceptEdits', '--allow-dangerously']) assert.ok(!script.includes(flag))
  assert.ok(script.includes('exit $LASTEXITCODE'))
})

test('-Lane: the conversation and the folder from the entry, never from the name; its name given as --name; a transcript read only for its session-owner row', () => {
  assert.ok(script.includes('$Resume = $entry.session'))
  assert.ok(script.includes('$Dir = $entry.folder'))
  assert.ok(script.includes('  if (-not $Name) { $Name = $Lane }'))
  assert.ok(script.includes('foreach ($p in $doc.lanes.PSObject.Properties) { if ($p.Name -ceq $Lane) { $entry = $p.Value } }'))
  // The code lines that name a transcript: the left look's, which takes its size and time; the account look's, which reads
  // its first lines for the session-owner row alone (ACCOUNT_CHECK); and the account-copy resolver's and renamer's
  // (ACCOUNT_COPY_RESOLVE, ACCOUNT_COPY_RENAME). Comments and what the script says aside.
  const named = script.split('\n').filter(line => line.includes('.jsonl') && !line.trimStart().startsWith('#') && !line.includes('Write-Host'))
  const allowed = new Set([`    ${machine.LEFT_RECHECK[1]}`, ...machine.ACCOUNT_CHECK, ...machine.ACCOUNT_COPY_RESOLVE, ...machine.ACCOUNT_COPY_RENAME])
  assert.deepEqual(named.filter(line => !allowed.has(line)), [])
  assert.ok(named.includes(machine.ACCOUNT_CHECK.find(line => line.startsWith('    $tx = '))) &&named.includes(`    ${machine.LEFT_RECHECK[1]}`))
  assert.ok(!/Get-Content[^\n]*\$tx|ReadAll\w*\(\$tx/.test(script))
  assert.ok(script.includes("if ($Dir) { Stop-Launch '-Lane takes its folder from lanes.json: give no -Dir.' }"))
  // It says which conversation the name resolved to.
  assert.ok(script.includes("  Write-Host ('claude-launch: -Lane ' + $Lane + ' is conversation ' + $Resume + ', in ' + $Dir + '.')"))
})

test('its account look is ACCOUNT_CHECK, line for line, as the claude wrapper takes it; the variable it sets is a marker, cleared first', () => {
  assert.ok(script.includes(`${machine.ACCOUNT_CHECK.join('\n')}\n`), "run the machine code's ACCOUNT_CHECK into the script, line for line")
  const wrapper = readFileSync(join(ROOT, 'tools', 'claude-wrapper', 'claude-wrapper.ps1'), 'utf8')
  for (const line of machine.ACCOUNT_CHECK) assert.ok(wrapper.includes(`  ${line}\n`), `missing from the wrapper's account look: ${line}`)
  // F15: the account-copy resolver and renamer, line for line in both.
  for (const block of [machine.ACCOUNT_COPY_RESOLVE, machine.ACCOUNT_COPY_RENAME, machine.MOVE_REDIRECT]) {
    assert.ok(script.includes(`${block.join('\n')}\n`), "run the machine code's ACCOUNT_COPY_RESOLVE, ACCOUNT_COPY_RENAME and MOVE_REDIRECT into the script, line for line")
    assert.ok(wrapper.includes(`${block.map(line => `  ${line}`).join('\n')}\n`), "and into the wrapper's function, indented")
  }
  // The resolver runs before the last look, the renames after it.
  assert.ok(script.indexOf('$copy = Resolve-AccountCopy $Resume (Get-Location).ProviderPath $config') < script.indexOf('  $why = Get-Live $lookId $lookIn'))
  assert.ok(script.indexOf('  $moved = Rename-Superseded $old') > script.indexOf('  $why = Get-Live $lookId $lookIn'))
  // M2: the asked conversation's claim lock and color go with the redirect, after the last look holds and before the renames.
  // M-1: a copy another launch claimed stops the launch there, before the first rename and any move.
  const redirect = script.indexOf('if ($Resume -and $asked -cne $Resume) { $moveWhy = Move-Redirect $asked $Resume; if ($null -ne $moveWhy) { Stop-Launch $moveWhy } }')
  assert.ok(redirect > script.indexOf('  $why = Get-Live $lookId $lookIn') && redirect < script.indexOf('  $moved = Rename-Superseded $old'))
  assert.ok(script.indexOf('$asked = $Resume\n') < script.indexOf('$copy = Resolve-AccountCopy $Resume'))
  // L3: the variable is removed again once claude returns: through the wrapper (in the finally) and direct.
  assert.ok(script.includes('    [Environment]::SetEnvironmentVariable($AccountSkip, [NullString]::Value, [EnvironmentVariableTarget]::Process)\n  }\n'))
  assert.ok(script.includes('& $exe @claudeArgs\n# The account look\'s variable goes with its claude: a script run by hand never leaves it for the next claude typed.\n[Environment]::SetEnvironmentVariable($AccountSkip, [NullString]::Value, [EnvironmentVariableTarget]::Process)\nexit $LASTEXITCODE'))
  assert.ok(wrapper.includes("      $code = $LASTEXITCODE\n      Remove-Item -LiteralPath 'Env:CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG' -ErrorAction SilentlyContinue\n"), "the wrapper's claude returns, and the variable goes")
  // B: only the person's own list skips: read from skip-owners.json, 20 entries of 10 lowercase hex at most.
  assert.ok(machine.ACCOUNT_CHECK.some(line => line.includes("'claude-self-tools\\skip-owners.json'")))
  assert.equal(machine.skipOwnersPath('C:\\s'), 'C:\\s\\skip-owners.json')
  assert.ok(machine.ACCOUNT_CHECK.some(line => line.includes('$listed.Count -lt 1 -or $listed.Count -gt 20') && line.includes("'^([0-9a-f]{10}|\\*)\\z'")))
  assert.ok(machine.LAUNCH_ENV_CLEAR.includes(machine.ACCOUNT_SKIP_VAR))
  assert.ok(script.includes(`$AccountSkip = '${machine.ACCOUNT_SKIP_VAR}'`))
  assert.ok(script.includes(`$Colors = ${machine.COLORS.map(c => `'${c}'`).join(', ')}\n`))
  // Set after the environment is cleared, right before claude, and for a resume alone.
  const cleared = script.indexOf('foreach ($n in $Clear)')
  const skip = script.indexOf('if ($skipPrompt) {')
  assert.ok(cleared > 0 && skip > cleared && skip < script.indexOf('& $exe @claudeArgs'))
  // The look itself comes before the last look for the conversation open elsewhere.
  const looked = script.indexOf('$skipPrompt = $Resume -and $null -ne $config -and (Test-AccountPrompt $Resume (Get-Location).ProviderPath $config)\n')
  assert.ok(looked > 0 && looked < script.indexOf('  $why = Get-Live $lookId $lookIn'))
})

test('its last look is RECHECK and LEFT_RECHECK, line for line, as the window and the claude wrapper take it (F1, S1-3)', () => {
  for (const line of machine.RECHECK) assert.ok(script.includes(`    ${line}\n`), `missing from the launcher's last look: ${line}`)
  for (const line of machine.LEFT_RECHECK) assert.ok(script.includes(`    ${line}\n`), `missing from the launcher's left look: ${line}`)
  assert.ok(script.includes('function Get-Live($id, $configDirs) {\n  try {\n'))
  assert.ok(script.includes('function Test-Left($id, $configDirs, $leftSize, $leftMtime, $leftExitAt) {\n  $live = $null\n  try {\n'))
  // For -Resume, -Lane and -Start; this config folder, then each -ConfigDir, once each.
  assert.ok(script.includes('if ($Resume -or $Start) {\n  $lookId = $Resume'))
  assert.ok(script.includes("  foreach ($c in @($config) + @($ConfigDir | Where-Object { $null -ne $_ })) {"))
  assert.ok(script.includes("  if ($null -ne $why) { Stop-Launch ('conversation ' + $lookId + ' is not run here, so that two copies never write it: ' + $why + '.') }"))
})

test("the claude wrapper's copy (WRAPPER_SCRIPT_TEXT) is tools/claude-wrapper/claude-wrapper.ps1 byte for byte, pinned by WRAPPER_SCRIPT_SHA256 and by the script's own $WrapperSha256", () => {
  assert.equal(machine.WRAPPER_SCRIPT_TEXT, wrapperBytes.toString('utf8'), 'run `node scripts/embed-launch.mjs` after an edit to the wrapper')
  assert.equal(sha256(wrapperBytes), machine.WRAPPER_SCRIPT_SHA256)
  assert.ok(wrapperBytes.every(b => b < 128) && !wrapperBytes.includes(13), 'ASCII with LF line ends, so its hash is of that')
  assert.equal(script.match(/^\$WrapperSha256 = '([0-9a-f]{64})'$/m)?.[1], machine.WRAPPER_SCRIPT_SHA256)
  assert.equal(Buffer.from(machine.asciiBase64(machine.WRAPPER_SCRIPT_TEXT), 'base64').toString('utf8'), machine.WRAPPER_SCRIPT_TEXT)
  // Its own name beside the launcher, by its hash; never the person's claude-wrapper.ps1.
  const state = ['C:', 'x', 'claude-self-tools'].join('\\')
  assert.equal(machine.wrapperScriptPath(state), `${state}\\claude-wrapper-${machine.WRAPPER_SCRIPT_SHA256.slice(0, 8)}.ps1`)
  assert.ok(script.includes("$wrapperPath = Join-Path $env:LOCALAPPDATA ('claude-self-tools\\claude-wrapper-' + $WrapperSha256.Substring(0, 8) + '.ps1')"))
  const code = script.split('\n').filter(line => !line.trimStart().startsWith('#')).join('\n')
  assert.ok(!code.includes('claude-wrapper.ps1'), "the person's own copy is never named in code")
  assert.throws(() => machine.wrapperScriptPath(state, 'not-a-sha'), /not a SHA-256/)
  // The formats a window's copy and a profile's copy share: it writes the pane file of PANE_VERSION (5), and
  // reads the ticket of version 1 the plugins write (paneTicket), with its config folders, left record, Remote Control name and model.
  assert.equal(machine.PANE_VERSION, 5)
  assert.ok(machine.WRAPPER_SCRIPT_TEXT.includes("        elseif ($null -ne $t.model -and ($t.model -isnot [string] -or $t.model -cnotmatch $modelName)) { 'its model is not a model alias or id' }\n"))
  assert.ok(machine.WRAPPER_SCRIPT_TEXT.includes("  $modelName = '^[a-z][a-z0-9.-]{0,62}(\\[1m\\])?\\z'\n"))
  assert.ok(machine.WRAPPER_SCRIPT_TEXT.includes("        elseif ($null -ne $t.rc -and ($t.rc -isnot [string] -or $t.rc -cnotmatch $areaName)) { 'its Remote Control name is not a session name' }\n"))
  assert.ok(machine.WRAPPER_SCRIPT_TEXT.includes("  $areaName = '^[a-z0-9][a-z0-9-]{0,39}\\z'\n"))
  assert.ok(machine.WRAPPER_SCRIPT_TEXT.includes(`[ordered]@{ v = ${machine.PANE_VERSION}; pid = $PID; started = $started }`))
  assert.ok(machine.WRAPPER_SCRIPT_TEXT.includes("elseif (-not ((& $isNumber $t.v) -and $t.v -eq 1)) { 'it is not version 1' }"))
  assert.equal(JSON.parse(machine.paneTicket({ token: '00000000-0000-4000-8000-000000000000', resume: '00000000-0000-4000-8000-000000000001', by: 'launch:00000000-0000-4000-8000-000000000002', dir: state, at: 1, configDirs: [state] })).v, 1)
})

test("the wrapper's top level defines its claude function and nothing else, so loading it changes nothing until claude is called", () => {
  const lines = wrapperBytes.toString('utf8').split('\n')
  const open = lines.indexOf('function claude {')
  const close = lines.lastIndexOf('}')
  assert.ok(open > 0 && close > open)
  assert.deepEqual(lines.slice(0, open).filter(line => line !== '' && !line.startsWith('#')), [])
  assert.deepEqual(lines.slice(close + 1).filter(line => line !== ''), [])
})

test("-Wrapper: the copy's bytes read once, their SHA-256 checked, the function made from those same bytes (no file dot-sourced, no policy asked), before the last look; claude through it after the environment; said when it isn't used", () => {
  const read = script.indexOf('try { $wrapperBytes = [IO.File]::ReadAllBytes($wrapperPath) }')
  const hash = script.indexOf('$wrapperGot = [BitConverter]::ToString($hasher.ComputeHash($wrapperBytes))')
  const compare = script.indexOf('if ($wrapperGot -cne $WrapperSha256)')
  const load = script.indexOf('. ([scriptblock]::Create([Text.Encoding]::UTF8.GetString($wrapperBytes)))')
  const look = script.indexOf('  $why = Get-Live $lookId $lookIn')
  const clear = script.indexOf('foreach ($n in $Clear)')
  const via = script.indexOf('if ($Wrapper -and $null -eq $wrapperWhy) {')
  const said = script.indexOf(SAID_LINE)
  const direct = script.indexOf('& $exe @claudeArgs')
  const kept = script.indexOf('if ($null -eq $wrapperWhy) { $wrapperClaude = ${function:claude} }')
  assert.ok(read > 0 && read < hash && hash < compare && compare < load, 'read, hashed, compared, then loaded')
  assert.ok(load < kept && kept < look, 'the function it made kept right after, before the last look')
  assert.ok(load < look && look < clear && clear < via && via < said && said < direct, 'loaded before the last look; run through after the environment; said before a direct start')
  assert.equal(script.split('ReadAllBytes($wrapperPath)').length - 1, 1, 'read once')
  // Never by its path: a file dot-sourced asks the execution policy, and could change between the check and the run.
  const code = script.split('\n').filter(line => !line.trimStart().startsWith('#'))
  assert.deepEqual(code.filter(line => /(^|[;{]\s*)\.\s+[$'"]/.test(line.trim())), [], 'no file is dot-sourced')
  assert.deepEqual(code.filter(line => /Invoke-Expression|\biex\b|Import-Module/.test(line)), [])
  // By the function it made, never by the name, which an alias in the session that ran it would take.
  const runs = code.filter(line => /\$wrapperClaude( |\s*\})/.test(line) && line.includes('&'))
  assert.deepEqual(runs.map(line => line.trim()), ['& $wrapperClaude @claudeArgs'])
  assert.deepEqual(code.filter(line => /(^|[{;]\s*)claude( |\s*\}|$)/.test(line.trim())), [], 'claude is never called by its name')
  // Hosted when -Hosted says so (a launch's window, alone): the wrapper reads $ClaudeWrapperHosted in this
  // script's scope, set right before the call; what it leaves goes to the window.
  assert.match(script, /^param\(.*\[switch\]\$Wrapper, \[switch\]\$Hosted, \[switch\]\$RemoteControl, \[string\]\$PromptFile, \[string\]\$Color, \[string\]\$Model\)$/m)
  const host = script.indexOf('  $script:ClaudeWrapperHosted = [bool]$Hosted\n')
  assert.ok(host > via && host < script.indexOf('    & $wrapperClaude @claudeArgs\n'))
  assert.ok(script.includes('  $global:ClaudeLaunchLast = $script:ClaudeWrapperLast\n  $global:ClaudeLaunchUnused = $script:ClaudeWrapperUnused\n'))
  // The flag taken away once the wrapper returns, whatever it threw: a session that ran this by hand doesn't keep it.
  assert.ok(script.includes('  } finally {\n    $script:ClaudeWrapperHosted = $null\n'))
  assert.ok(script.includes(`  if ($null -ne $script:ClaudeWrapperUnused) { exit ${machine.WRAPPER_UNUSED_EXIT} }\n  exit $code\n`))
  assert.equal(machine.WRAPPER_UNUSED_EXIT, 3)
  for (const flag of ['--permission-mode', '--dangerously-skip-permissions', 'bypassPermissions']) assert.ok(!script.includes(flag))
  // The wrapper runs as from a prompt: this script's Stop is lifted first. A native exit code is never an error here.
  assert.ok(script.slice(via, said).includes("  $ErrorActionPreference = 'Continue'\n"))
  assert.ok(script.includes('$PSNativeCommandUseErrorActionPreference = $false\n'))
  // A slot runner never asks for it: it has its own loop.
  assert.ok(!readFileSync(join(ROOT, 'plugins', 'self-switch', 'slot', 'claude-slot.ps1'), 'utf8').includes('-Wrapper'))
})

test("-RemoteControl and -PromptFile (#63): checked in step 1, before anything changes; the prompt built by the C runtime's rules; '--' quoted; arguments handed on unchanged ('Legacy') right before claude", () => {
  // The Remote Control name is the first positional parameter: PowerShell has no parameter whose value may be left out.
  assert.match(script, /^param\(\[string\]\$RemoteControlName, \[string\]\$Resume, /m)
  const modules = script.indexOf("  $env:PSModulePath = @(([Environment]::GetFolderPath('MyDocuments')")
  for (const line of [
    "if ($args.Count -gt 0) { Stop-Launch ('it takes no argument ' + $args[0] + '.') }",
    "  if (-not $RemoteControl) { Stop-Launch ('a word on its own (' + $RemoteControlName + ') is a Remote Control name, and goes after -RemoteControl.') }",
    "  if ($RemoteControlName -cnotmatch $AreaName) { Stop-Launch '-RemoteControl takes a name of lowercase letters, digits and hyphens.' }",
    '  if ($null -ne $promptRead.why) { Stop-Prompt $promptRead.why }',
    '$claudeArgs = @()',
  ]) {
    const at = script.indexOf(line)
    assert.ok(at > 0 && at < modules, `in step 1, before anything changes: ${line}`)
  }
  // The first prompt's checks are PROMPT_CHECK, line for line, as is finding claude (FIND_CLAUDE): a launch's own run reads a prompt by these same lines.
  const check = machine.PROMPT_CHECK.join('\n')
  assert.ok(script.includes(`${check}\n`), 'run the machine code\'s PROMPT_CHECK into the script, line for line')
  assert.ok(script.includes(`${machine.FIND_CLAUDE.join('\n')}\n`))
  // The file read as UTF-8 text, strictly (a byte that isn't UTF-8 throws), its size checked before it is read; never run.
  assert.ok(check.includes('else { $prompt = [Text.UTF8Encoding]::new($false, $true).GetString($raw) }'))
  assert.ok(check.indexOf('[IO.FileInfo]::new($path).Length -le 65536') < check.indexOf('[IO.File]::ReadAllBytes($path)'))
  assert.deepEqual([machine.PROMPT_BYTES, machine.PROMPT_CHARS, machine.PROMPT_REFUSED_EXIT], [65536, 15000, 4])
  // A refused prompt has its own exit code, and leaves why for the window; never the last look's 2.
  assert.ok(script.includes("function Stop-Prompt($why) {\n  $global:ClaudeLaunchPromptRefused = $why\n  Write-Host ('claude-launch: -PromptFile ' + $PromptFile + ' ' + $why + '. Nothing was started.')\n  exit 4\n}\n"))
  // H1: a prompt goes to an .exe alone, checked once claude is found, before the environment changes.
  const exeCheck = script.indexOf('if ($null -ne $promptArg) { $exeWhy = Get-PromptExeFault $exe; if ($null -ne $exeWhy) { Stop-Prompt $exeWhy } }')
  assert.ok(exeCheck > script.indexOf("if ($null -eq $exe) { Stop-Launch 'no claude.exe was found") && exeCheck < script.indexOf('foreach ($n in $Clear)'))
  const code = script.split('\n').filter(line => !line.trimStart().startsWith('#'))
  assert.deepEqual(code.filter(line => /Invoke-Expression|\biex\b|\[scriptblock\]::Create\(\$prompt|& \$prompt|\. \$prompt/.test(line)), [], 'the prompt is never run')
  // By the C runtime's rules: in double quotes, a run of backslashes before a quote doubled and the quote escaped, a run at the end doubled.
  assert.ok(check.includes(`    $arg = '"' + (($prompt -replace '(\\\\*)"', '$1$1\\"') -replace '(\\\\+)\\z', '$1$1') + '"'\n`))
  // Windows PowerShell 5.1 alone: where its own quotes would go around the built argument, it gets the argument without
  // its outer quotes (its own put them back); where it would quote that too, the prompt is refused. Before anything changes.
  assert.ok(check.includes("function Test-Quoted51($text) {\n  $quoted = $false\n  foreach ($c in $text.ToCharArray()) {\n    if ($c -eq [char]'\"') { $quoted = -not $quoted }\n    elseif ([char]::IsWhiteSpace($c) -and -not $quoted) { return $true }\n  }\n  return $false\n}\n"))
  assert.ok(script.includes("  $promptRead = Read-Prompt $PromptFile ($PSVersionTable.PSEdition -ne 'Core')\n"))
  assert.ok(check.includes('    if ($as51 -and (Test-Quoted51 $arg)) {\n      $inner = $arg.Substring(1, $arg.Length - 2)\n      if (Test-Quoted51 $inner) { $arg = $inner }\n'))
  // '--' only as a quoted string: a bare -- is PowerShell's own end of parameters, and a function (the wrapper) never gets it.
  assert.deepEqual(code.filter(line => /(^|\s)--(\s|$)/.test(line)), [])
  // Right before claude, after the launch environment: PowerShell 7 hands the arguments on as 5.1 does, unchanged.
  const legacy = script.indexOf("$PSNativeCommandArgumentPassing = 'Legacy'\n")
  assert.ok(legacy > script.indexOf('foreach ($n in $Set.Keys)') && legacy < script.indexOf('if ($Wrapper -and $null -eq $wrapperWhy) {'))
  assert.equal(script.split('$PSNativeCommandArgumentPassing').length - 1, 2, 'set once, and named once in the header')
  // The byte order mark compared as a character: .NET Framework's StartsWith compares by culture, where U+FEFF starts every text.
  assert.ok(!/StartsWith\(/.test(code.join('\n')))
  assert.ok(script.includes('  if ($prompt.Length -gt 0 -and $prompt[0] -eq [char]0xfeff) { $prompt = $prompt.Substring(1) }\n'))
})

test("every PSModulePath reset sets Windows PowerShell 5.1's three module folders, not one path made of them", { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const lineOf = (text, name) => {
    const lines = text.split('\n').filter(line => /^\s*\$env:PSModulePath = /.test(line))
    assert.equal(lines.length, 1, `${name} resets the module path once`)
    return lines[0].trim()
  }
  const resets = [
    ['the machine code (PSMODULEPATH_RESET)', machine.PSMODULEPATH_RESET],
    ['claude-launch.ps1', lineOf(script, 'claude-launch.ps1')],
  ]
  // claude-slot.ps1 and claude-layout.ps1 reset the module path only under Windows PowerShell; tab-shell.test.mjs
  // runs those lines in 5.1 and in 7, and slot-runner.test.mjs and placement.test.mjs pin their text.
  for (const [name, line] of resets) {
    const ran = spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', `${line}; $env:PSModulePath`], { encoding: 'utf8', windowsHide: true })
    const folders = ran.stdout.trim().split(';')
    assert.equal(folders.length, 3, `${name}: ${ran.stdout.trim()}`)
    assert.ok(folders.every(folder => /^[A-Za-z]:\\.+\\Modules$/.test(folder) && !folder.includes(' C:\\')), `${name}: ${ran.stdout.trim()}`)
  }
})

/** Every file of the repository that could start claude: scripts, the plugins' hooks, the tools. */
function sources(dir = ROOT) {
  return readdirSync(dir).flatMap(name => {
    if (name === 'node_modules' || name.startsWith('.') || name === 'types') return []
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(ps1|ts|mjs)$/.test(name) && !/\.test\.(ts|mjs)$/.test(name) && !name.endsWith('.fixture.ts') ? [path] : []
  })
}

test("nothing but claude-launch.ps1 starts claude, but the claude wrapper and a cmd window's batch file; the slot runner runs it; each list of what to clear is the one list", () => {
  const starters = []
  for (const path of sources()) {
    // The machine code carries claude-launch.ps1 itself (LAUNCH_SCRIPT_TEXT) and the claude wrapper
    // (WRAPPER_SCRIPT_TEXT), byte for byte (the tests above): the same starters, not others. Everything
    // else in it is scanned.
    let text = readFileSync(path, 'utf8')
    for (const name of ['LAUNCH_SCRIPT_TEXT', 'WRAPPER_SCRIPT_TEXT']) {
      const from = text.indexOf(`export const ${name} = [`)
      if (from !== -1) text = text.slice(0, from) + text.slice(text.indexOf("].join('\\n')", from))
    }
    const code = text
      .split('\n')
      .filter(line => !/^\s*(#|\/\/|\*)/.test(line))
      .join('\n')
    // A PowerShell call of a claude (& $exe, & $claude.Source, & '...claude.exe'), or an argv that starts
    // a claude session (--resume, --session-id). `claude plugin ...` (scripts/test-all.mjs) starts none.
    if (/&\s*(\$exe\b|\$claude\.Source\b|'[^'\n]*claude(\.exe)?')|\[\s*['"]claude(\.exe)?['"]\s*,\s*\[?\s*['"]--(resume|session-id)|--resume ['"]?\$id/.test(code)) starters.push(relative(ROOT, path).split('\\').join('/'))
  }
  assert.deepEqual(starters.sort(), ['plugins/self-switch/slot/claude-launch.ps1', 'tools/claude-wrapper/claude-wrapper.ps1'])
  // The one other start of claude: a cmd window's batch file (the launch shell order's cmd host), which the machine code
  // builds from checked literals around the claude.exe path its launch found (cmdWindowParts), never a PowerShell call.
  const ids = ['00000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000002']
  const batch = machine.cmdWindowParts({ id: ids[0], kind: 'resume', folder: 'C:\\work', state: 'C:\\state', by: `launch:${ids[1]}`, launch: ids[1], system: 'C:\\Windows\\System32' })
  assert.match(batch.tail, new RegExp(`^ --resume ${ids[0]}\\r\\nif errorlevel 1 pause\\r\\n`))
  assert.ok(!/--(resume|session-id)/.test(batch.head + batch.account + batch.middle), 'claude once, at the end of its middle part')
  // The slot runner holds no such list; the wrapper and the layout script clear exactly the launch environment's, never a WT name.
  const slot = readFileSync(join(ROOT, 'plugins', 'self-switch', 'slot', 'claude-slot.ps1'), 'utf8')
  const layout = readFileSync(join(ROOT, 'plugins', 'self-switch', 'slot', 'claude-layout.ps1'), 'utf8')
  const wrapper = readFileSync(join(ROOT, 'tools', 'claude-wrapper', 'claude-wrapper.ps1'), 'utf8')
  assert.ok(!slot.includes('$Markers') && !slot.includes('NO_COLOR'))
  // No inheritance: every launch path strips the account variable before anything adds it. The slot runner runs claude through the
  // launcher alone (which clears it first) and names it nowhere; the layout script clears it with the rest; a cmd window's batch
  // clears it in its head, ahead of the account part.
  assert.ok(!slot.includes('ACCOUNT_DIALOG') && layout.includes("'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG'") && !layout.includes("SetEnvironmentVariable('CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG', '1'"))
  assert.ok(batch.head.includes(`\r\nset "${machine.ACCOUNT_SKIP_VAR}="\r\n`) && batch.account.startsWith(`set "${machine.ACCOUNT_SKIP_VAR}=1"\r\n`))
  assert.ok(layout.includes(`$Clear = ${machine.LAUNCH_ENV_CLEAR.map(name => `'${name}'`).join(', ')}\n`))
  assert.ok(wrapper.includes(`$markers = ${machine.LAUNCH_ENV_CLEAR.map(name => `'${name}'`).join(', ')}\n`))
  // The plugins start no process but Windows PowerShell and git: never claude.
  for (const plugin of ['self-switch', 'self-restart', 'self-wake', 'self-exit', 'self-check']) {
    const text = readFileSync(join(ROOT, 'plugins', plugin, 'hooks', 'register.ts'), 'utf8')
    assert.ok(!/process\.(run|spawn)\(\s*\[\s*['"]claude/.test(text), `${plugin} starts claude itself`)
  }
})

test('self-switch writes a left record only from its SessionStart (in place), its partner at the take-up of an in-place move, and right before its own /exit; never at a session end (LR11)', () => {
  // A typed /exit, a crash or a kill never reaches any of them: the 10-minute rule stands for those.
  const text = readFileSync(join(ROOT, 'plugins', 'self-switch', 'hooks', 'register.ts'), 'utf8')
  assert.ok(!/classic\.SessionEnd/.test(text))
  assert.equal(text.split('writeLeft($, ').length - 1, 3)
  assert.ok(text.includes("$.clock.after(LEFT_SETTLE_MS, () => void writeLeft($, left, 'in-place'))"))
  assert.ok(text.includes("await writeLeft($, ctx.own, 'exit', own)"))
  // #53: where Claude Code's built-in guard keeps the classic SessionStart from the plugin, its partner writes the in-place
  // record once `$.session.id()` names the conversation a /clear or /resume moved to (tookMove), as that SessionStart would.
  const took = text.slice(text.indexOf('async function tookMove('))
  assert.ok(took.slice(0, took.indexOf('\n}\n')).includes("$.clock.after(LEFT_SETTLE_MS, () => void writeLeft($, previous, 'in-place'))"))
  // Its session.end hook only notes the move (and takes back an armed switch): it writes no record itself.
  const ends = text.slice(text.indexOf("on('session.end'"))
  const end = ends.slice(0, ends.indexOf('}).catch('))
  assert.ok(end.length > 0 && !end.includes('writeLeft') && !end.includes('leftScript'))
  // self-restart writes none (review gap 5).
  const restart = readFileSync(join(ROOT, 'plugins', 'self-restart', 'hooks', 'register.ts'), 'utf8')
  assert.ok(!restart.includes('leftScript'))
})

// ---------------------------------------------------------------------------------------------
// Live, against the stub.

let work
let stub

before(() => {
  if (!isWindows) return
  work = stubWork('claude-launch-test-')
  stub = compileStub(work)
})

after(() => {
  if (work !== undefined) rmSync(work, { recursive: true, force: true })
})

/** A folder of its own for one run: a home whose .local\bin holds the stub, a LOCALAPPDATA, a config folder, a work folder. */
function lab() {
  const root = mkdtempSync(join(work, 'run-'))
  const dirs = { root, home: join(root, 'home'), local: join(root, 'local'), config: join(root, 'config'), work: join(root, 'work with space'), start: join(root, 'start') }
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true })
  mkdirSync(join(dirs.home, '.local', 'bin'), { recursive: true })
  copyFileSync(stub, join(dirs.home, '.local', 'bin', 'claude.exe'))
  return dirs
}

/** A run's environment: the lab's folders, and the markers, NO_COLOR, CLAUDE_PANE_TOKEN and WT_* set, so what changes shows. */
function envOf(dirs, extra = {}) {
  const keep = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'TEMP', 'TMP', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData', 'CommonProgramFiles']
  const env = {
    ...Object.fromEntries(keep.filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]])),
    PATH: [join(SYSTEM_ROOT, 'System32'), SYSTEM_ROOT, join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0'), join(PWSH, '..')].join(';'),
    USERPROFILE: dirs.home,
    APPDATA: join(dirs.home, 'AppData', 'Roaming'),
    LOCALAPPDATA: dirs.local,
    CLAUDE_CONFIG_DIR: dirs.config,
    STUB_LOG: join(dirs.root, 'log.jsonl'),
    STUB_EXIT: '7',
    WT_SESSION: 'wt-test',
    WT_PROFILE_ID: 'wt-profile-test',
    CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP: '0',
    CLAUDE_PANE_TOKEN: '00000000-0000-4000-a000-0000000000ff',
    ...Object.fromEntries(machine.LAUNCH_ENV_CLEAR.map(name => [name, 'marker-test'])),
    ...extra,
  }
  // Never outside the temporary folder: a run that found the real claude.exe would start Claude Code.
  for (const name of ['USERPROFILE', 'LOCALAPPDATA', 'CLAUDE_CONFIG_DIR']) {
    if (typeof env[name] !== 'string' || !env[name].startsWith(work)) throw new Error(`${name} must be in the test's temporary folder`)
  }
  fence(env, work)
  return env
}

/**
 * The script run as a window runs it, -ExecutionPolicy Bypass (here by -File), in envOf's environment;
 * or, with `restricted`, under -ExecutionPolicy Restricted for this process alone, the script made a
 * script block from its text (a file can't run under Restricted), as the window's own bootstrap runs one.
 * Its exit code, output, the claude runs the stub logged, and the shell's own pid.
 */
function run(shell, dirs, args, { script: path = LAUNCH, extra = {}, restricted = false, prelude = undefined, timeoutMs = 60_000 } = {}) {
  const env = envOf(dirs, extra)
  const quoted = args.map(arg => (arg.startsWith('-') ? arg : `'${arg}'`)).join(' ')
  // `prelude`: commands run first in the same session (a person's alias, say), then the script by its path.
  const argv = restricted
    ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Restricted', '-Command', `& ([scriptblock]::Create([IO.File]::ReadAllText('${path}'))) ${quoted}`]
    : prelude !== undefined
      ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `${prelude}; & '${path}' ${quoted}; exit $LASTEXITCODE`]
      : ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path, ...args]
  if (restricted || prelude !== undefined) assert.ok(![path, ...args].some(arg => arg.includes("'")), 'no quote in a value spliced into the command')
  return new Promise(resolve => {
    const child = spawn(shell, argv, { env, cwd: dirs.start, windowsHide: true })
    let stdout = ''
    child.stdout.on('data', chunk => (stdout += chunk))
    child.stderr.on('data', chunk => (stdout += chunk))
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.on('close', code => {
      clearTimeout(timer)
      const log = join(dirs.root, 'log.jsonl')
      const runs = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
      resolve({ code, stdout, runs, pid: child.pid })
    })
  })
}

/** The claude wrapper's copy in a lab, where a launch that opens a window puts it: `text` (the carried copy, unless a fault is planted) under the name of `sha`. */
function placeWrapper(dirs, text = machine.WRAPPER_SCRIPT_TEXT, sha = machine.WRAPPER_SCRIPT_SHA256) {
  const path = machine.wrapperScriptPath(join(dirs.local, 'claude-self-tools'), sha)
  mkdirSync(join(dirs.local, 'claude-self-tools'), { recursive: true })
  writeFileSync(path, text)
  return path
}

/** The pane file's start and its process's, 1 ms apart at most, as the plugins compare them. */
const near = (a, b) => {
  const apart = BigInt(a) - BigInt(b)
  return apart <= 10_000n && apart >= -10_000n
}

/**
 * What a launch through the claude wrapper must look like in claude's process, beside launched()'s: claude
 * runs right under the PowerShell that ran the script (`shell`, process `pid`), with a fresh
 * CLAUDE_PANE_TOKEN, not the one inherited, and the wrapper's pane file (version 4) naming that PowerShell
 * by its id and start; everything else of the launch environment as without it.
 */
function throughWrapper(result, args, cwd, shell, { hosted = false } = {}) {
  const found = launched({ ...result, runs: result.runs.map(r => ({ ...r, env: r.env.filter(name => name !== 'CLAUDE_PANE_TOKEN') })) }, args, cwd)
  const check = (ok, what) => {
    if (!ok) found.push(what)
  }
  const [only] = result.runs
  if (only === undefined) return found
  check(only.parent?.pid === result.pid, `claude.exe's parent is the PowerShell that ran the launch (${only.parent?.pid}, the shell ${result.pid})`)
  check(only.parent?.path?.toLowerCase() === shell.toLowerCase(), `that PowerShell is ${shell} (${only.parent?.path})`)
  check(only.env.includes('CLAUDE_PANE_TOKEN') && typeof only.token === 'string' && only.token !== '00000000-0000-4000-a000-0000000000ff', `claude carries a fresh CLAUDE_PANE_TOKEN (${only.token})`)
  const pane = only.pane === null ? undefined : machine.parsePane(only.pane)
  check(pane !== undefined && !('why' in pane) && pane.v === 5 && pane.hosted === (hosted ? true : undefined), `the pane file is written, version 5, ${hosted ? 'hosted' : 'not hosted'} (${only.pane})`)
  if (pane !== undefined && !('why' in pane) && only.parent) {
    check(pane.pid === only.parent.pid, `the pane file names claude.exe's parent (${pane.pid})`)
    check(near(pane.started, only.parent.created), `the pane file's start is that process's (${pane.started}, ${only.parent.created})`)
  }
  check(!result.stdout.includes('the claude wrapper is not used'), `nothing says the wrapper is not used (${result.stdout.slice(0, 300)})`)
  return found
}

/** A person's alias named claude, in the session that runs the script: it would print its arguments and run nothing. */
const ALIAS = 'Set-Alias -Name claude -Value Write-Output -Scope Global'

/**
 * A conversation of a lab's own, ready for the wrapper's tickets: its transcript under the work folder's
 * project, and the claim lock on it naming a launch's claim; and the stub's plan (STUB_PLAN) of `tickets`,
 * each a ticket the plugins write (paneTicket) for that conversation, `at` its time (the stub's {NOW}, {OLD}).
 */
function ticketLab(dirs, tickets, at = '{NOW}') {
  const id = randomUUID()
  const by = `launch:${randomUUID()}`
  const project = join(dirs.config, 'projects', machine.projectName(dirs.work))
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, `${id}.jsonl`), '{"type":"user"}\n')
  mkdirSync(join(dirs.local, 'claude-self-tools', 'claims'), { recursive: true })
  writeFileSync(join(dirs.local, 'claude-self-tools', 'claims', `${id}.lock`), JSON.stringify({ v: 1, by, pid: 4, created: '1', at: Date.now(), transport: 'pane' }))
  const plan = join(dirs.root, 'plan')
  mkdirSync(plan, { recursive: true })
  const built = JSON.parse(machine.paneTicket({ token: '00000000-0000-4000-8000-000000000000', resume: id, by, dir: dirs.work, at: 1, configDirs: [dirs.config] }))
  for (let n = 1; n <= tickets; n++) writeFileSync(join(plan, `${n}.json`), JSON.stringify({ ...built, token: '{TOKEN}', at }))
  return { id, by, plan }
}

/** A ticket too old for the wrapper, in a run hosted by the script at `path` (-Hosted, as a launch's window runs it): its result. */
async function unusedTicket(shell, path = LAUNCH) {
  const dirs = lab()
  placeWrapper(dirs)
  const t = ticketLab(dirs, 1, '{OLD}')
  return run(shell, dirs, ['-Resume', t.id, '-Dir', dirs.work, '-Wrapper', '-Hosted'], { script: path, extra: { STUB_PLAN: t.plan } })
}

/**
 * Eleven moves out of one run, 10.5 seconds apart (past the 30-second guard), hosted (-Hosted) or by hand: its
 * result. In the wrapper's copy with its short run made 5 seconds, pinned as its own (review round 1), so each
 * 10.5-second session is a long one and starts the run cap's count again: only a cap in all could stop them.
 */
async function manyMoves(shell, { hosted = true } = {}) {
  const dirs = lab()
  const made = shortMade(5)
  placeWrapper(dirs, made.text, made.sha)
  const t = ticketLab(dirs, 11)
  return run(shell, dirs, ['-Resume', t.id, '-Dir', dirs.work, '-Wrapper', ...(hosted ? ['-Hosted'] : [])], { script: made.launcher, extra: { STUB_PLAN: t.plan, STUB_SLEEP_MS: '10500' }, timeoutMs: 240_000 })
}

/** The claude wrapper's copy with its hourly cap made `cap`, and a launcher that pins it as its own (a test needs no hour). */
function cappedAt(cap) {
  const CAP = '  $hourCap = 30\n'
  assert.ok(machine.WRAPPER_SCRIPT_TEXT.includes(CAP), 'the cap is 30 within any hour')
  const text = machine.WRAPPER_SCRIPT_TEXT.replace(CAP, `  $hourCap = ${cap}\n`)
  const sha = sha256(text)
  return { text, sha, launcher: planted(`$WrapperSha256 = '${machine.WRAPPER_SCRIPT_SHA256}'`, `$WrapperSha256 = '${sha}'`) }
}

/**
 * The claude wrapper's copy with its short run made `secs` seconds, and a launcher that pins it as its own
 * (review round 1): a session that runs longer starts the run cap's count again.
 */
function shortMade(secs) {
  const SHORT = '  $shortSecs = 300\n'
  assert.ok(machine.WRAPPER_SCRIPT_TEXT.includes(SHORT), 'a short run is one under 300 seconds')
  const text = machine.WRAPPER_SCRIPT_TEXT.replace(SHORT, `  $shortSecs = ${secs}\n`)
  const sha = sha256(text)
  return { text, sha, launcher: planted(`$WrapperSha256 = '${machine.WRAPPER_SCRIPT_SHA256}'`, `$WrapperSha256 = '${sha}'`) }
}

/** A direct start with -Wrapper: claude.exe as without it (no token, no pane file), and one line saying why. */
function directSaid(result, args, why) {
  const found = launched(result, args, undefined)
  const [only] = result.runs
  if (only !== undefined && (only.token !== null || only.pane !== null)) found.push(`no token and no pane file (${only.token}, ${only.pane})`)
  const said = result.stdout.split(/\r?\n/).filter(line => line.startsWith('claude-launch: the claude wrapper is not used: '))
  if (said.length !== 1 || !why.test(said[0]) || !said[0].endsWith('. Claude starts directly, so a restart from this session opens in a new window or tab.')) found.push(`one line says why it is not used (${JSON.stringify(said)})`)
  return found
}

/** What a launch must look like in claude's process: the args, the folder, the environment. */
function launched(result, args, cwd) {
  const found = []
  const check = (ok, what) => {
    if (!ok) found.push(what)
  }
  const [only, more] = result.runs
  check(only !== undefined && more === undefined, `claude ran once (${result.runs.length}): ${result.stdout.slice(0, 400)}`)
  if (only === undefined) return found
  check(JSON.stringify(only.args) === JSON.stringify(args), `claude's arguments are exactly ${JSON.stringify(args)} (${JSON.stringify(only.args)})`)
  if (cwd !== undefined) check(only.cwd === cwd, `in its folder (${only.cwd})`)
  for (const name of [...machine.LAUNCH_ENV_CLEAR, ...machine.LAUNCH_ENV_DROP]) check(!only.env.includes(name), `${name} is cleared`)
  for (const name of ['WT_SESSION', 'WT_PROFILE_ID']) check(only.env.includes(name), `${name} is kept`)
  check(only.forceIsOne === true, 'CLAUDE_CODE_FORCE_SESSION_PERSISTENCE is 1')
  check(only.reapIsOne === true, 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP is 1')
  check(result.code === 7, `its exit code is claude's (${result.code})`)
  return found
}

/** A copy of the script with `from` made `to`, for a planted fault. */
function planted(from, to) {
  assert.ok(script.includes(from), `the fault's anchor is in the script: ${from}`)
  const path = join(mkdtempSync(join(work, 'fault-')), 'claude-launch.ps1')
  writeFileSync(path, script.split(from).join(to))
  return path
}

/** A prompt file in a lab: `text` (a string, written as UTF-8 with no byte order mark; or the bytes themselves); its path. */
function promptIn(dirs, text, name = 'prompt.txt') {
  const path = join(dirs.root, name)
  writeFileSync(path, text)
  return path
}

/** `each` over `items`, `size` at a time: a machine of many sessions runs few PowerShells at once. */
async function inBatches(items, size, each) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(each))
}

/** A lab with no claude.exe in .local\\bin and claude only as a claude.cmd on its PATH (`path`), as an npm install leaves it: the batch file runs the stub. */
function cmdLab() {
  const dirs = lab()
  rmSync(join(dirs.home, '.local'), { recursive: true, force: true })
  const bin = join(dirs.root, 'bin')
  mkdirSync(bin)
  copyFileSync(stub, join(bin, 'stub-of-claude.exe'))
  writeFileSync(join(bin, 'claude.cmd'), `@"${join(bin, 'stub-of-claude.exe')}" %*\r\n`)
  return { ...dirs, bin, path: [bin, join(SYSTEM_ROOT, 'System32'), SYSTEM_ROOT].join(';') }
}

/** A brief as a coordinator writes one: quotes, a line break, and what a shell would expand. */
const BRIEF = 'Brief: build "#63", then report.\r\nKeep $env:USERPROFILE, %PATH% and `n as text -- all of it.'

/**
 * The prompts that must reach claude as one argument, every character as the file holds it (#63): what Windows
 * PowerShell 5.1 would split or PowerShell 7 escape twice without the C runtime's rules and 'Legacy', and what a
 * shell would expand.
 */
const HARD = [
  ['double quotes', 'He said "hi" and "bye"'],
  ['backslashes before a quote', 'a\\"b, c\\\\"d and e\\\\\\"f'],
  ['a trailing backslash', 'ends in C:\\folder\\'],
  ['two trailing backslashes', 'ends in two\\\\'],
  // Where Windows PowerShell 5.1 would put quotes of its own around the built argument (a space after an odd number
  // of quotes), and is given it without its outer ones: a quoted phrase first, an inch mark on one of two lines, and
  // a trailing backslash after an odd quote (5.1 doubles no backslash of its own).
  ['a quoted phrase first', '"Quoted phrase" then more'],
  ['an inch mark on one of two lines', 'It is 5" long\r\nand more'],
  ['a trailing backslash after an odd quote', 'a x" y\\'],
  ['%VAR%', 'never %PATH% or %USERPROFILE%'],
  ['$var', 'never $env:USERPROFILE, $x or $(Get-Date)'],
  ['backticks', 'a `n backtick and a `" one'],
  ['; | & < > ( ) ^', 'one; two | three & four < five > six (seven) ^eight'],
  ['non-ASCII text', 'caf\u00e9, \u65e5\u672c\u8a9e, \u03a9 and \ud83d\ude00'],
  ['a leading -', '-p --dangerously-skip-permissions is only text here'],
  ['a leading @', '@README.md read this first'],
  ['line breaks, a lone CR and a tab', 'line one\r\nline two\n\tindented\rafter a lone CR'],
  ['spaces at both ends', '  padded  '],
  ['a -- inside', 'before -- after'],
  ['a leading --', '--help is only text here'],
  ["a ' and a ! inside", "it's fine! and a /path/ too"],
  ['one word and a full stop', 'continue.'],
  ['one word and the line break an editor adds', 'continue\r\n'],
  ["&&, braces, '', $(1+1) and zero-width characters", "a && b { c } '' $(1+1) zero​width‍join"],
]

/** Prompts in which every space, tab and line break comes after an odd number of '"': PowerShell 7 delivers them; Windows PowerShell 5.1 can't hand any argument on that is one of them, and the script refuses them there. */
const ODD_QUOTED = [
  ['quoted whole', '"all of it quoted"'],
  ['a quote never closed', '"never closed, and\ta tab'],
  ['no-break spaces alone', '"quoted\u00a0with\u00a0them'],
]

describe('claude-launch.ps1, run for real against the stub', { skip: !isWindows && 'Windows only', concurrency: true }, () => {
  for (const [name, shell] of SHELLS) {
    describe(name, { concurrency: 3 }, () => {
      test('-Resume <id> -Dir <folder>: claude --resume <id> there, the environment cleared and set, WT_* kept', async () => {
        const dirs = lab()
        const id = randomUUID()
        assert.deepEqual(launched(await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work]), ['--resume', id], dirs.work), [])
      })

      test('-Start <id> -Name <name>: claude --session-id <id> --name <name>', async () => {
        const dirs = lab()
        const id = randomUUID()
        assert.deepEqual(launched(await run(shell, dirs, ['-Start', id, '-Name', 'lane-x', '-Dir', dirs.work]), ['--session-id', id, '--name', 'lane-x'], dirs.work), [])
      })

      test('-Resume <id> -Name <name>: claude --resume <id> --name <name> (a resume takes --name, measured on 2.1.352)', async () => {
        const dirs = lab()
        const id = randomUUID()
        assert.deepEqual(launched(await run(shell, dirs, ['-Resume', id, '-Name', 'lane-r', '-Dir', dirs.work]), ['--resume', id, '--name', 'lane-r'], dirs.work), [])
        const rc = lab()
        assert.deepEqual(launched(await run(shell, rc, ['-Resume', id, '-Name', 'lane-r', '-Dir', rc.work, '-RemoteControl']), ['--resume', id, '--name', 'lane-r', '--remote-control', 'lane-r'], rc.work), [])
      })

      test('-Model <model>: claude --model <model> right after --resume <id> or --session-id <id>, before --name and --remote-control', async () => {
        const id = randomUUID()
        for (const model of ['opus', 'claude-opus-5-6', 'claude-sonnet-5-5[1m]']) {
          const resume = lab()
          assert.deepEqual(launched(await run(shell, resume, ['-Resume', id, '-Model', model, '-Name', 'lane-r', '-Dir', resume.work, '-RemoteControl']), ['--resume', id, '--model', model, '--name', 'lane-r', '--remote-control', 'lane-r'], resume.work), [])
          const started = lab()
          assert.deepEqual(launched(await run(shell, started, ['-Start', id, '-Name', 'lane-x', '-Model', model, '-Dir', started.work]), ['--session-id', id, '--model', model, '--name', 'lane-x'], started.work), [])
        }
      })

      test("the account look: CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 for this claude and what it starts only when the prompt would show AND both accounts' owner hashes are in the person's own list; never otherwise, whatever the launching session's environment held", async () => {
        const owner = { account: '11111111-1111-4111-8111-111111111111', org: '22222222-2222-4222-8222-222222222222' }
        const login = { account: '33333333-3333-4333-8333-333333333333', org: '44444444-4444-4444-8444-444444444444' }
        const hashOf = account => createHash('sha256').update(account).digest('hex').slice(0, 10)
        const [ownerHash, loginHash] = [hashOf(owner.account), hashOf(login.account)]
        const pair = `login:${owner.account}:${owner.org}>login:${login.account}:${login.org}`
        const another = { oauthAccount: { accountUuid: login.account, organizationUuid: login.org, emailAddress: 'new@example.com' }, approvedAccountMoves: {} }
        const both = { v: 1, owners: [ownerHash, loginHash] }
        const cases = [
          { what: 'another account, not remembered, both in the list', claude: another, list: both, skip: true },
          { what: 'another account, not remembered, no list file', claude: another, skip: false },
          { what: 'an empty list', claude: another, list: { v: 1, owners: [] }, skip: false },
          { what: 'a conversation owned outside the list', claude: another, list: { v: 1, owners: [loginHash, hashOf('55555555-5555-4555-8555-555555555555')] }, skip: false },
          { what: 'a login outside the list', claude: another, list: { v: 1, owners: [ownerHash] }, skip: false },
          { what: 'a bad entry (not 10 lowercase hex) makes the list empty', claude: another, list: { v: 1, owners: [ownerHash, loginHash, ownerHash.toUpperCase()] }, skip: false },
          { what: 'more than 20 entries make the list empty', claude: another, list: { v: 1, owners: [ownerHash, loginHash, ...Array.from({ length: 19 }, (_, i) => `${i}`.padStart(10, '0'))] }, skip: false },
          { what: 'another version of the file', claude: another, list: { v: 2, owners: [ownerHash, loginHash] }, skip: false },
          { what: 'a list that is not a list', claude: another, list: { v: 1, owners: `${ownerHash},${loginHash}` }, skip: false },
          { what: 'the wildcard alone: every account skips', claude: another, list: { v: 1, owners: ['*'] }, skip: true, said: 'every account (*)' },
          { what: 'the wildcard with one hash of the pair: still every account', claude: another, list: { v: 1, owners: ['*', loginHash] }, skip: true, said: 'every account (*)' },
          { what: 'a pair in the list says the list, not the wildcard', claude: another, list: both, skip: true, said: 'both accounts are in your skip-owners list' },
          { what: 'the wildcard beside a bad entry: the list is empty', claude: another, list: { v: 1, owners: ['*', ownerHash.toUpperCase()] }, skip: false },
          { what: 'the wildcard for a remembered pair: the prompt shows as before', claude: { ...another, approvedAccountMoves: { [pair]: true } }, list: { v: 1, owners: ['*'] }, skip: false },
          { what: 'a file that is not JSON', claude: another, listText: '[[ not json', skip: false },
          { what: 'another account, remembered, both in the list', claude: { ...another, approvedAccountMoves: { [pair]: true } }, list: both, skip: false },
          { what: 'the same account, both in the list', claude: { oauthAccount: { accountUuid: owner.account, organizationUuid: owner.org, emailAddress: 'old@example.com' } }, list: both, skip: false },
          { what: 'no login read, both in the list', claude: null, list: both, skip: false },
        ]
        for (const c of cases) {
          const dirs = lab()
          const id = randomUUID()
          const project = join(dirs.config, 'projects', dirs.work.replace(/[^A-Za-z0-9]/g, '-'))
          mkdirSync(project, { recursive: true })
          writeFileSync(join(project, `${id}.jsonl`), `${JSON.stringify({ type: 'custom-title', customTitle: 'x', sessionId: id })}\n${JSON.stringify({ type: 'session-owner', accountUuid: owner.account, organizationUuid: owner.org, sessionId: id })}\n`)
          if (c.claude !== null) writeFileSync(join(dirs.config, '.claude.json'), JSON.stringify(c.claude))
          if (c.list !== undefined || c.listText !== undefined) {
            mkdirSync(join(dirs.local, 'claude-self-tools'), { recursive: true })
            writeFileSync(machine.skipOwnersPath(join(dirs.local, 'claude-self-tools')), c.listText ?? JSON.stringify(c.list))
          }
          // The launching session's own environment holds the variable already (envOf sets every marker): it is never inherited.
          const result = await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work])
          assert.equal(result.runs.length, 1, `${c.what}: claude ran (${result.stdout.slice(0, 300)})`)
          assert.deepEqual(result.runs[0].args, ['--resume', id], c.what)
          assert.equal(result.runs[0].env.includes('CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG'), c.skip, `${c.what}: the variable ${c.skip ? 'set' : 'not set'}`)
          assert.equal(/its account prompt is skipped/.test(result.stdout), c.skip, `${c.what}: said only when skipped`)
          if (c.said !== undefined) assert.ok(result.stdout.includes(c.said), `${c.what}: the reason says what the skip came from`)
          assert.ok(!result.stdout.includes(ownerHash) && !result.stdout.includes(owner.account) && !result.stdout.includes(login.account), `${c.what}: no account id or hash is printed`)
          // What the look couldn't read is said, by the file's name; a look that decided says nothing of it.
          const unread = /so it is not skipped: (.*?)\./.exec(result.stdout)?.[0] ?? ''
          const names = { 'a file that is not JSON': 'skip-owners.json', 'no login read, both in the list': '.claude.json' }
          assert.ok(names[c.what] === undefined ? unread === '' : result.stdout.includes(`so it is not skipped: ${names[c.what]} could not be read`), `${c.what}: ${unread || 'nothing said'}`)
        }
      })

      test("the account look reads beside a writer and reads each file again for 2 seconds: a file locked and freed skips; one locked for good, half-written or empty doesn't, and the file is named; no list file is silent", async () => {
        const dirs = lab()
        const driver = join(dirs.root, 'look.ps1')
        const row = (owner, org) => `${JSON.stringify({ type: 'session-owner', accountUuid: owner, organizationUuid: org })}\n`
        const account = JSON.stringify({ oauthAccount: { accountUuid: 'cccccccc-0000', organizationUuid: 'dddddddd-0000' } })
        const hash10 = text => createHash('sha256').update(text).digest('hex').slice(0, 10)
        const real = '"oauthAccount":{"accountUuid":"cccccccc-0000","organizationUuid":"dddddddd-0000"}'
        const other = '"oauthAccount":{"accountUuid":"eeeeeeee-0000","organizationUuid":"ffffffff-0000"}'
        const none = '.claude.json names no single signed-in account'
        const torn = '.claude.json could not be read whole'
        /** What .claude.json holds, and what the look then says ('' is a skip). */
        const shapes = [
          ['another object with an oauthAccount before it', `{"cache":{${other}},${real}}`, ''],
          ['another object with an oauthAccount after it', `{${real},"cache":{${other}}}`, ''],
          ['the words in a string before it', `{"note":"\\"oauthAccount\\":{\\"accountUuid\\":\\"eeeeeeee-0000\\"}",${real}}`, ''],
          ['an object in the account', '{"oauthAccount":{"flags":{},"accountUuid":"cccccccc-0000","more":{"a":{"b":1}},"organizationUuid":"dddddddd-0000"}}', ''],
          ['another accountUuid in an object of the account, first', '{"oauthAccount":{"was":{"accountUuid":"eeeeeeee-0000","organizationUuid":"ffffffff-0000"},"accountUuid":"cccccccc-0000","organizationUuid":"dddddddd-0000"}}', ''],
          ['a brace in a name', '{"oauthAccount":{"displayName":"a } b {{","accountUuid":"cccccccc-0000","organizationUuid":"dddddddd-0000"}}', ''],
          ['a quote and a backslash in a name', '{"oauthAccount":{"displayName":"a \\" } b \\\\","accountUuid":"cccccccc-0000","organizationUuid":"dddddddd-0000"}}', ''],
          ['a list of objects before it', `{"list":[{"x":1},{${other}}],${real}}`, ''],
          ['only another object has one', `{"cache":{${other}}}`, none],
          ['the words in a string alone', '{"note":"oauthAccount"}', none],
          ['no account', '{"oauthAccount":null}', none],
          ['torn after the account', `{${real},"projects":{"a":{`, torn],
          ['torn in a string that holds a brace', `{${real},"note":"a }`, torn],
          ['something after the object', `{${real}}}`, torn],
          // A parse takes the last of two keys, and reads an escape in a key: either names no single account.
          ['a second account after it', `{"oauthAccount":{"accountUuid":"cccccccc-0000","organizationUuid":"dddddddd-0000","more":{}},${other}}`, none],
          ['a later null', `{${real},"oauthAccount":null}`, none],
          ['a later key with an escape', `{${real},${other.replace('oauthA', '\\u006fauthA')}}`, none],
          ['any own key with an escape', `{${real},"caf\\u00e9":1}`, none],
          ['the account id twice', '{"oauthAccount":{"accountUuid":"cccccccc-0000","organizationUuid":"dddddddd-0000","accountUuid":"eeeeeeee-0000"}}', none],
          ['the organization id twice', '{"oauthAccount":{"accountUuid":"cccccccc-0000","organizationUuid":"dddddddd-0000","organizationUuid":"ffffffff-0000"}}', none],
          ['a key of the account with an escape', '{"oauthAccount":{"accountUuid":"cccccccc-0000","organizationUuid":"dddddddd-0000","\\u0061ccountUuid":"eeeeeeee-0000"}}', none],
          ['an escape in a value, and in a key further in', `{"n":"\\u0041","cache":{"\\u0041":1},${real}}`, ''],
          ['a key that differs only in case', `{${other.replace('oauthA', 'OauthA')},${real}}`, ''],
          ['every kind of value, with white space', `{ "a" : null , "b" : -1.5e+3 , "c" : [ ] , "d" : true , ${real} }`, ''],
          ['an empty object', '{}', none],
          // Not JSON at the top level, or in the account: not whole.
          ['a comment', `{/* */${real}}`, torn],
          ['a comment that holds an account', `{// ${other},\n${real}}`, torn],
          ['a comment in the account', '{"oauthAccount":{/* */"accountUuid":"cccccccc-0000","organizationUuid":"dddddddd-0000"}}', none],
          ['a comma at the end', `{${real},}`, torn],
          ['no comma between two keys', `{"a":1 ${real}}`, torn],
          ['a word that is no value', `{"a":undefined,${real}}`, torn],
          ['a list', `[{${real}}]`, torn],
        ]
        /** The look's three copies, each its file's own text: this machine code's, claude-launch.ps1's and the claude wrapper's. */
        const textIn = (text, from, to) => { const at = text.indexOf(from); assert.ok(at >= 0); return text.slice(at + 1, text.indexOf(to, at) + to.length) }
        const copies = [
          ['machine.ts', machine.ACCOUNT_CHECK.join('\n')],
          ['claude-launch.ps1', textIn(script, '\nfunction Test-AccountPrompt(', '\n}\n')],
          ['claude-wrapper.ps1', textIn(wrapperBytes.toString('utf8'), '\n  function Test-AccountPrompt(', '\n  }\n')],
        ]
        /** What the transcript's owner row holds, and what the look then says ('' is a skip): read as the login is, and the first one alone. */
        const unowned = "the conversation's first owner row names no single account"
        const owners = [
          ['the owner after other rows', '{"type":"user","m":{"type":"session-owner","accountUuid":"eeeeeeee-0000","organizationUuid":"ffffffff-0000"}}\n{"type":"session-owner","accountUuid":"aaaaaaaa-0000","organizationUuid":"bbbbbbbb-0000"}', ''],
          ['the owner id twice', '{"type":"session-owner","accountUuid":"aaaaaaaa-0000","organizationUuid":"bbbbbbbb-0000","accountUuid":"eeeeeeee-0000"}', unowned],
          ['a first owner row with no id, then one with both', '{"type":"session-owner","accountUuid":null,"organizationUuid":"bbbbbbbb-0000"}\n{"type":"session-owner","accountUuid":"aaaaaaaa-0000","organizationUuid":"bbbbbbbb-0000"}', unowned],
        ]
        const lines = [
          "$ErrorActionPreference = 'Stop'",
          ...machine.ACCOUNT_CHECK,
          "$folder = 'C:\\probe\\work'",
          "$id = '11111111-2222-4333-8444-555555555555'",
          "$project = Join-Path $env:CLAUDE_CONFIG_DIR ('projects\\' + ($folder -replace '[^A-Za-z0-9]', '-'))",
          '[void][IO.Directory]::CreateDirectory($project)',
          "[void][IO.Directory]::CreateDirectory((Join-Path $env:LOCALAPPDATA 'claude-self-tools'))",
          "$tx = Join-Path $project ($id + '.jsonl')",
          "$account = Join-Path $env:CLAUDE_CONFIG_DIR '.claude.json'",
          "$list = Join-Path $env:LOCALAPPDATA 'claude-self-tools\\skip-owners.json'",
          `function Reset { [IO.File]::WriteAllText($tx, '${row('aaaaaaaa-0000', 'bbbbbbbb-0000').trim()}' + [char]10); [IO.File]::WriteAllText($account, '${account}'); [IO.File]::WriteAllText($list, '{"v":1,"owners":["*"]}') }`,
          "function Hold($path, $ms) { $ps = [PowerShell]::Create().AddScript({ param($p, $ms) $s = $null; for ($i = 0; $i -lt 500 -and $null -eq $s; $i++) { try { $s = [IO.File]::Open($p, 'Open', 'ReadWrite', 'None') } catch { Start-Sleep -Milliseconds 10 } }; Start-Sleep -Milliseconds $ms; $s.Dispose() }).AddArgument($path).AddArgument($ms); $at = $ps.BeginInvoke(); $until = [DateTime]::UtcNow.AddSeconds(20); while ($true) { try { [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite').Dispose() } catch { break }; if ([DateTime]::UtcNow -gt $until) { throw ('never seen locked: ' + $path) }; Start-Sleep -Milliseconds 10 }; return @{ ps = $ps; at = $at } }",
          'function Free($h) { [void]$h.ps.EndInvoke($h.at); $h.ps.Dispose() }',
          "function Say($name) { $got = Test-AccountPrompt $id $folder $env:CLAUDE_CONFIG_DIR; Write-Host ('ROW ' + $name + '|' + $got + '|' + $global:AccountSkipWhy) }",
          "foreach ($f in @($tx, $account, $list)) { Reset; $h = Hold $f 800; Say ('freed ' + (Split-Path $f -Leaf)); Free $h }",
          "foreach ($f in @($tx, $account, $list)) { Reset; $h = Hold $f 4000; Say ('held ' + (Split-Path $f -Leaf)); Free $h }",
          "Reset; [IO.File]::WriteAllText($tx, '{\"type\":\"cus'); Say 'half transcript'",
          `Reset; [IO.File]::WriteAllText($account, '${account.slice(0, -1)}'); Say 'half login'`,
          "Reset; [IO.File]::WriteAllText($list, '{\"v\":1,'); Say 'half list'",
          "Reset; [IO.File]::WriteAllText($list, ''); Say 'empty list file'",
          'foreach ($f in @($tx, $account, $list)) { Reset; [IO.File]::Delete($f); Say (\'missing \' + (Split-Path $f -Leaf)) }',
          "Reset; [IO.File]::WriteAllText($tx, '{\"type\":\"user\"}' + [char]10); Say 'whole, no owner row'",
          "Reset; [IO.File]::WriteAllText($list, '{\"v\":1,\"owners\":[]}'); Say 'empty list'",
          "Reset; $w = [IO.File]::Open($account, 'Open', 'ReadWrite', 'ReadWrite'); Say 'a writer beside'; $w.Dispose()",
          // Each file has 2 seconds of its own: one held through most of them leaves the next its whole time.
          "Reset; $h2 = Hold $account 2900; $h = Hold $tx 1700; Say 'the transcript held, then the login'; Free $h; Free $h2",
          "Reset; $h2 = Hold $list 2900; $h = Hold $account 1700; Say 'the login held, then the list'; Free $h; Free $h2",
          // The list names the two accounts, and no other: a login read off anything but the file's own key skips nothing. For
          // each copy of the look, its text from its own file; nothing is held here, so each waits 300 ms, not 2 seconds.
          ...copies.flatMap(([copy, text]) => [
            text.replaceAll('-ge 2000)', '-ge 300)'),
            ...owners.map(([name, rows]) => `Reset; [IO.File]::WriteAllText($list, '{"v":1,"owners":["${hash10('aaaaaaaa-0000')}","${hash10('cccccccc-0000')}"]}'); [IO.File]::WriteAllText($tx, '${rows}' + [char]10); Say '${copy}: ${name}'`),
            ...shapes.map(([name, text]) => `Reset; [IO.File]::WriteAllText($list, '{"v":1,"owners":["${hash10('aaaaaaaa-0000')}","${hash10('cccccccc-0000')}"]}'); [IO.File]::WriteAllText($account, '${text}'); Say '${copy}: ${name}'`),
          ]),
        ]
        for (const [copy, text] of copies) assert.equal(text.split('-ge 2000)').length, 4, `${copy}: a limit for each of the three files`)
        writeFileSync(driver, lines.join('\n'))
        const result = await run(shell, dirs, [], { script: driver, timeoutMs: 300_000 })
        const got = result.stdout.split(/\r?\n/).filter(line => line.startsWith('ROW ')).map(line => line.slice(4))
        const tx = '11111111-2222-4333-8444-555555555555.jsonl'
        const unread = { [tx]: "the conversation's transcript could not be read whole", '.claude.json': torn, 'skip-owners.json': 'skip-owners.json could not be read' }
        const files = Object.keys(unread)
        assert.deepEqual(got, [
          ...files.map(f => `freed ${f}|True|`),
          ...files.map(f => `held ${f}|False|${unread[f]}`),
          `half transcript|False|${unread[tx]}`,
          `half login|False|${unread['.claude.json']}`,
          `half list|False|${unread['skip-owners.json']}`,
          `empty list file|False|${unread['skip-owners.json']}`,
          // No list file is an empty list: nothing to say.
          ...files.map(f => `missing ${f}|False|${f === 'skip-owners.json' ? '' : unread[f]}`),
          'whole, no owner row|False|',
          'empty list|False|',
          'a writer beside|True|',
          'the transcript held, then the login|True|',
          'the login held, then the list|True|',
          ...copies.flatMap(([copy]) => [
            ...owners.map(([name, , why]) => `${copy}: ${name}|${why === '' ? 'True' : 'False'}|${why}`),
            ...shapes.map(([name, , why]) => `${copy}: ${name}|${why === '' ? 'True' : 'False'}|${why}`),
          ]),
        ], result.stdout)
      })

      test("F15, account copies: a resume goes to the conversation's newest copy on another account, through copies of copies, never a same-owner branch; the ones it supersedes renamed -old, never over a file, never while held", async () => {
        const ORG = '99999999-9999-4999-8999-999999999999'
        const OA = '11111111-1111-4111-8111-111111111111'
        const OB = '22222222-2222-4222-8222-222222222222'
        const T0 = Date.now() - 3_600_000
        const projectOf = dirs => join(dirs.config, 'projects', dirs.work.replace(/[^A-Za-z0-9]/g, '-'))
        /**
         * A transcript in the lab's project: its first row (a history-suppression for a fork), its owner (account `owner`, organization `org`),
         * and a derived-from row naming `from` (via fork), or `lineage`: every source it lists, its direct source last (a copy lists its whole
         * lineage, measured on 2.1.352); last written at `at`.
         */
        const transcript = (dirs, id, { owner, org = ORG, from, lineage, at }) => {
          mkdirSync(projectOf(dirs), { recursive: true })
          const sources = lineage ?? (from === undefined ? undefined : [from])
          const rows = [
            sources === undefined ? { type: 'custom-title', customTitle: 'x', sessionId: id } : { type: 'history-suppression', sessionId: id, cause: 'fork_inherit', ts: new Date(at).toISOString() },
            { type: 'session-owner', accountUuid: owner, organizationUuid: org, sessionId: id },
            { type: 'user', sessionId: id, timestamp: new Date(at).toISOString(), message: { content: 'x' } },
            ...(sources === undefined ? [] : [{ type: 'derived-from', v: 1, sessionId: id, sessions: [...sources.map(source => ({ type: 'claude_code_session', id: source, via: 'fork' })), { type: 'claude_code_session', id: sources[sources.length - 1], via: 'compact' }] }]),
          ]
          const path = join(projectOf(dirs), `${id}.jsonl`)
          writeFileSync(path, `${rows.map(r => JSON.stringify(r)).join('\n')}\n`)
          utimesSync(path, new Date(at), new Date(at))
          return path
        }
        const there = (dirs, name) => existsSync(join(projectOf(dirs), name))
        const renamed = dirs => {
          const log = join(dirs.local, 'claude-self-tools', 'renamed.jsonl')
          return existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
        }

        // A -> B, a copy on another account: B is resumed; A, and its folder, renamed -old, its bytes whole.
        {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          const size = statSync(transcript(dirs, a, { owner: OA, at: T0 })).size
          mkdirSync(join(projectOf(dirs), a))
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', b]], result.stdout)
          assert.match(result.stdout, new RegExp(`conversation ${a} was copied to another account; its newest copy, ${b}, is resumed`))
          assert.ok(!there(dirs, `${a}.jsonl`) && there(dirs, `${a}-old.jsonl`) && there(dirs, `${a}-old`) && !there(dirs, a), result.stdout)
          assert.equal(statSync(join(projectOf(dirs), `${a}-old.jsonl`)).size, size)
          assert.deepEqual(renamed(dirs).map(r => [r.from, r.to, r.resumed]), [[`${a}.jsonl`, `${a}-old.jsonl`, b]])
        }
        // A -> B -> A again (the accounts come full circle): the newest copy is resumed; A and B renamed.
        {
          const dirs = lab()
          const [a, b, a2] = [randomUUID(), randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          transcript(dirs, a2, { owner: OA, from: b, at: T0 + 120_000 })
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', a2]], result.stdout)
          assert.ok(there(dirs, `${a}-old.jsonl`) && there(dirs, `${b}-old.jsonl`) && there(dirs, `${a2}.jsonl`), result.stdout)
        }
        // A same-owner branch (a /branch, a --fork-session) is never followed, and nothing is renamed.
        {
          const dirs = lab()
          const [a, c] = [randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, c, { owner: OA, from: a, at: T0 + 60_000 })
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', a]], result.stdout)
          assert.ok(there(dirs, `${a}.jsonl`) && there(dirs, `${c}.jsonl`) && renamed(dirs).length === 0)
        }
        // The old conversation held (a process names it): the copy is resumed, the old transcript left as it is, said.
        {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          const held = await holder({ stub, work, env: envOf(dirs), args: ['--resume', a] })
          try {
            const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
            assert.deepEqual(result.runs.map(r => r.args), [['--resume', b]], result.stdout)
            assert.ok(there(dirs, `${a}.jsonl`) && !there(dirs, `${a}-old.jsonl`), result.stdout)
            assert.match(result.stdout, new RegExp(`${a}\\.jsonl is not renamed: it is open elsewhere: process ${held.pid} names it on its command line`))
          } finally {
            held.stop()
          }
        }
        // -old taken already: -old-2, and the file there is untouched.
        {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          writeFileSync(join(projectOf(dirs), `${a}-old.jsonl`), 'kept\n')
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', b]], result.stdout)
          assert.equal(readFileSync(join(projectOf(dirs), `${a}-old.jsonl`), 'utf8'), 'kept\n')
          assert.ok(there(dirs, `${a}-old-2.jsonl`) && !there(dirs, `${a}.jsonl`), result.stdout)
        }
        const OC = '33333333-3333-4333-8333-333333333333'
        const ORG2 = '88888888-8888-4888-8888-888888888888'
        const stateOf = dirs => join(dirs.local, 'claude-self-tools')
        // An owner as the resolver keeps it: the first 16 lowercase hex digits of SHA-256 over `account:organization`.
        const hashOf = raw => createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 16)
        // H1, a copy lists its whole lineage: A (owner X), its same-owner branch A' (a /branch), and A' copied to owner Y as A'c, whose
        // sources are [A, A']. Resuming A stays on A and renames nothing; resuming A' goes to A'c, and A' alone is renamed.
        for (const asked of ['a', 'branch']) {
          const dirs = lab()
          const ids = { a: randomUUID(), branch: randomUUID(), copy: randomUUID() }
          transcript(dirs, ids.a, { owner: OA, at: T0 })
          transcript(dirs, ids.branch, { owner: OA, from: ids.a, at: T0 + 60_000 })
          transcript(dirs, ids.copy, { owner: OB, lineage: [ids.a, ids.branch], at: T0 + 120_000 })
          const result = await run(shell, dirs, ['-Resume', ids[asked], '-Dir', dirs.work])
          if (asked === 'a') {
            assert.deepEqual(result.runs.map(r => r.args), [['--resume', ids.a]], result.stdout)
            assert.ok(there(dirs, `${ids.a}.jsonl`) && there(dirs, `${ids.branch}.jsonl`) && there(dirs, `${ids.copy}.jsonl`) && renamed(dirs).length === 0, `the original stays, nothing is renamed: ${result.stdout}`)
          } else {
            assert.deepEqual(result.runs.map(r => r.args), [['--resume', ids.copy]], result.stdout)
            assert.ok(there(dirs, `${ids.branch}-old.jsonl`) && there(dirs, `${ids.a}.jsonl`) && !there(dirs, `${ids.branch}.jsonl`), result.stdout)
            assert.deepEqual(renamed(dirs).map(r => r.from), [`${ids.branch}.jsonl`])
          }
        }
        // An original newer than its copy stays: it is the newest of the family, and nothing is renamed.
        {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 + 120_000 })
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', a]], result.stdout)
          assert.ok(there(dirs, `${a}.jsonl`) && there(dirs, `${b}.jsonl`) && renamed(dirs).length === 0, result.stdout)
        }
        // Two sibling copies of one original: the newer is resumed, the original is superseded, and the other sibling stays.
        {
          const dirs = lab()
          const [a, older, newer] = [randomUUID(), randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, older, { owner: OB, from: a, at: T0 + 60_000 })
          transcript(dirs, newer, { owner: OC, from: a, at: T0 + 120_000 })
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', newer]], result.stdout)
          assert.ok(there(dirs, `${a}-old.jsonl`) && there(dirs, `${older}.jsonl`) && there(dirs, `${newer}.jsonl`) && !there(dirs, `${older}-old.jsonl`), result.stdout)
          assert.deepEqual(renamed(dirs).map(r => r.from), [`${a}.jsonl`])
        }
        // L6: two copies written at the same time: the greater id is resumed, whatever the order the files are listed in.
        {
          const dirs = lab()
          // The two ends of the id order, each with a tail of its own: the launcher refuses an id that any process on the machine names, and
          // the shells' tests run at once, so one fixed id here would be resumed by two runs at the same time.
          const [a, low, high] = [randomUUID(), `00000000-0000-4000-8000-${randomUUID().slice(24)}`, `ffffffff-ffff-4fff-8fff-${randomUUID().slice(24)}`]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, low, { owner: OB, from: a, at: T0 + 60_000 })
          transcript(dirs, high, { owner: OC, from: a, at: T0 + 60_000 })
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', high]], result.stdout)
        }
        // L5: a copy that changes only the organization is a copy (the account and the organization are compared as a pair).
        {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, org: ORG, at: T0 })
          transcript(dirs, b, { owner: OA, org: ORG2, from: a, at: T0 + 60_000 })
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', b]], result.stdout)
          assert.ok(there(dirs, `${a}-old.jsonl`), result.stdout)
          assert.ok(!result.stdout.includes(OA) && !result.stdout.includes(ORG2), 'no account or organization id is printed')
        }
        // M1: an id renamed -old still reaches its copy, through the last line of renamed.jsonl that names it (a lanes.json entry, a resume line, by hand).
        {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.ok(!there(dirs, `${a}.jsonl`) && there(dirs, `${a}-old.jsonl`))
          const again = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(again.runs.map(r => r.args), [['--resume', b], ['--resume', b]], again.stdout)
          assert.match(again.stdout, new RegExp(`conversation ${a} was copied to another account; its newest copy, ${b}, is resumed`))
          assert.equal(renamed(dirs).length, 1, 'nothing more is renamed')
        }
        // M2, L1: the asked conversation's claim lock and color go with the redirect; a copy that has a claim of its own leaves the asked one's where it is, and then nothing is renamed (its lock is held).
        for (const copyHeld of [false, true]) {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          const claims = join(stateOf(dirs), 'claims')
          const colors = join(stateOf(dirs), 'colors')
          mkdirSync(claims, { recursive: true })
          mkdirSync(colors, { recursive: true })
          const claim = JSON.stringify({ v: 1, by: `launch:${randomUUID()}`, pid: 4, created: '1', at: Date.now(), transport: 'window' })
          const other = JSON.stringify({ v: 1, by: `launch:${randomUUID()}`, pid: 4, created: '1', at: Date.now(), transport: 'window' })
          const color = JSON.stringify({ v: 1, color: 'cyan', at: Date.now() })
          writeFileSync(join(claims, `${a}.lock`), claim)
          writeFileSync(join(colors, `${a}.json`), color)
          if (copyHeld) writeFileSync(join(claims, `${b}.lock`), other)
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          if (copyHeld) {
            // M-1: the copy's claim lock is another launch's, so the launch stops before any rename or move: nothing runs, the
            // colors stay as they were, and the asked conversation keeps its claim (no -old rename: its lock was never taken).
            assert.equal(result.code, 2, result.stdout)
            assert.deepEqual(result.runs, [], result.stdout)
            assert.match(result.stdout, new RegExp(`claude-launch: conversation ${b}, the newer account copy of ${a}, is claimed by another launch.*Nothing was started\\.`))
            assert.equal(readFileSync(join(colors, `${a}.json`), 'utf8'), color, 'the asked conversation keeps its color')
            assert.equal(existsSync(join(colors, `${b}.json`)), false, 'the copy gets no color')
            assert.equal(readFileSync(join(claims, `${a}.lock`), 'utf8'), claim, "the asked conversation's claim stays")
            assert.equal(readFileSync(join(claims, `${b}.lock`), 'utf8'), other, "the copy's own claim is not taken over")
            assert.ok(there(dirs, `${a}.jsonl`) && !there(dirs, `${a}-old.jsonl`), `nothing is renamed: ${result.stdout}`)
            continue
          }
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', b]], result.stdout)
          assert.equal(existsSync(join(colors, `${a}.json`)), false, 'the color left the asked conversation')
          assert.equal(readFileSync(join(colors, `${b}.json`), 'utf8'), color, 'the color is the copy')
          assert.equal(readFileSync(join(claims, `${b}.lock`), 'utf8'), claim, "the copy has the asked conversation's claim")
          assert.equal(existsSync(join(claims, `${a}.lock`)), false, 'and the asked one holds none')
          assert.ok(there(dirs, `${a}-old.jsonl`), result.stdout)
        }
        // L-a: a copy's claim lock that is stale (its creator isn't running, and it is older than 15 minutes) is taken over, as
        // TAKE_CLAIM takes one: the asked conversation's claim moves onto it, and the copy resumes.
        {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          const claims = join(stateOf(dirs), 'claims')
          mkdirSync(claims, { recursive: true })
          const claim = JSON.stringify({ v: 1, by: `launch:${randomUUID()}`, pid: 4, created: '1', at: Date.now(), transport: 'window' })
          writeFileSync(join(claims, `${a}.lock`), claim)
          writeFileSync(join(claims, `${b}.lock`), JSON.stringify({ v: 1, by: `launch:${randomUUID()}`, pid: 4, created: '1', at: Date.now() - 16 * 60_000, transport: 'window' }))
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', b]], result.stdout)
          assert.equal(readFileSync(join(claims, `${b}.lock`), 'utf8'), claim, "the copy has the asked conversation's claim, over the stale lock")
          assert.equal(existsSync(join(claims, `${a}.lock`)), false, 'and the asked one holds none')
        }
        // L-a, running: an old copy lock (16 minutes) whose creator, or whose holder, is a process that is running is not taken over:
        // the launch stops as for a held copy (exit 2, nothing started, the lock left as it was). A Test-Creator that always answers
        // "not running" would take it over, so this case fails then.
        for (const who of ['creator', 'holder']) {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          const claims = join(stateOf(dirs), 'claims')
          mkdirSync(claims, { recursive: true })
          // The asked conversation holds its claim, as in M-2 above, so the redirect reaches the copy's lock (Open-Stale-Claim).
          writeFileSync(join(claims, `${a}.lock`), JSON.stringify({ v: 1, by: `launch:${randomUUID()}`, pid: 4, created: '1', at: Date.now(), transport: 'window' }))
          const live = await holder({ stub, work, env: envOf(dirs) })
          try {
            const lock = JSON.stringify({
              v: 1,
              by: `launch:${randomUUID()}`,
              ...(who === 'creator' ? { pid: live.pid, created: live.created } : { pid: 4, created: '1', holder: { pid: live.pid, created: live.created } }),
              at: Date.now() - 16 * 60_000,
              transport: 'window',
            })
            writeFileSync(join(claims, `${b}.lock`), lock)
            const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
            assert.equal(result.code, 2, `${who}: ${result.stdout}`)
            assert.deepEqual(result.runs, [], `${who}: ${result.stdout}`)
            assert.match(result.stdout, new RegExp(`claude-launch: conversation ${b}, the newer account copy of ${a}, is claimed by another launch.*Nothing was started\\.`))
            assert.equal(readFileSync(join(claims, `${b}.lock`), 'utf8'), lock, `${who}: the old copy lock is left as it was`)
            assert.ok(there(dirs, `${a}.jsonl`) && !there(dirs, `${a}-old.jsonl`), `${who}: nothing is renamed`)
          } finally {
            live.stop()
          }
        }
        // L2: a folder that can't be renamed is said, and logged with "dir":false; the transcript is renamed all the same.
        {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          mkdirSync(join(projectOf(dirs), a))
          const handle = openSync(join(projectOf(dirs), a, 'held.txt'), 'w')
          try {
            const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
            assert.deepEqual(result.runs.map(r => r.args), [['--resume', b]], result.stdout)
            assert.ok(there(dirs, `${a}-old.jsonl`) && there(dirs, a), result.stdout)
            assert.match(result.stdout, new RegExp(`${a}\\.jsonl is renamed with an -old name, but its folder was not renamed`))
            assert.deepEqual(renamed(dirs).map(r => r.dir), [false])
          } finally {
            closeSync(handle)
          }
        }
        // L4: what is read of each transcript is kept by its length and last write, in a small file of the state folder.
        {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          const size = statSync(transcript(dirs, a, { owner: OA, at: T0 })).size
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          const cache = JSON.parse(readFileSync(join(stateOf(dirs), 'resolve-cache.json'), 'utf8'))
          assert.equal(cache.v, 2)
          assert.deepEqual([cache.e[a].n, cache.e[a].o, cache.e[a].f], [size, hashOf(`${OA}:${ORG}`), false])
          assert.deepEqual([cache.e[b].o, cache.e[b].f, cache.e[b].s, cache.e[b].d], [hashOf(`${OB}:${ORG}`), true, true, a], 'the copy: its owner as a hash, a fork, its direct source read')
          assert.ok(statSync(join(stateOf(dirs), 'resolve-cache.json')).size < 4096)
          // L-3: the file holds the owners only as hashes: no account:organization pair, no account id, no organization id.
          const text = readFileSync(join(stateOf(dirs), 'resolve-cache.json'), 'utf8')
          for (const raw of [`${OA}:${ORG}`, `${OB}:${ORG}`, OA, OB, ORG]) assert.ok(!text.includes(raw), `the cache holds a raw id: ${raw}`)
        }
        // L-3: an entry whose boolean is the string "false" is not trusted, so its transcript is read again. The planted entry names
        // a wrong direct source: a trusted entry leaves the copy out of its family and resumes the original; a fresh read resumes the copy.
        {
          const dirs = lab()
          const [a, b, wrong] = [randomUUID(), randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          const file = join(stateOf(dirs), 'resolve-cache.json')
          const cache = JSON.parse(readFileSync(file, 'utf8'))
          cache.e[b] = { ...cache.e[b], s: 'false', d: wrong }
          writeFileSync(file, JSON.stringify(cache))
          // The first run renamed a's transcript to a-old.jsonl; put a's own transcript back, so this run resolves from a as it is
          // (with it gone, renamed.jsonl's follow starts at b, and b's direct source is never read).
          transcript(dirs, a, { owner: OA, at: T0 })
          // The run list is the stub's log, which holds every run of this lab: clear it so this run's list is its own claude alone.
          rmSync(join(dirs.root, 'log.jsonl'), { force: true })
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', b]], result.stdout)
          const after = JSON.parse(readFileSync(file, 'utf8'))
          assert.deepEqual([after.e[b].s, after.e[b].d], [true, a], 'the entry was read again and rewritten')
        }
        // L-3: a cache of the old version (1) is ignored whole, and what is written in its place holds no raw owner.
        {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          transcript(dirs, a, { owner: OA, at: T0 })
          transcript(dirs, b, { owner: OB, from: a, at: T0 + 60_000 })
          mkdirSync(stateOf(dirs), { recursive: true })
          writeFileSync(join(stateOf(dirs), 'resolve-cache.json'), JSON.stringify({ v: 1, e: { [a]: { n: 1, t: '1', o: `${OA}:${ORG}`, f: false, s: false, d: null } } }))
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', b]], result.stdout)
          const text = readFileSync(join(stateOf(dirs), 'resolve-cache.json'), 'utf8')
          assert.ok(!text.includes(`${OA}:${ORG}`), 'the old version\'s raw owner is gone after the run')
          assert.equal(JSON.parse(text).v, 2)
        }
        // L-4 cache fix: a transcript with no owner row is cached with owner null, and that entry is trusted on the next run (not read again).
        {
          const dirs = lab()
          const a = randomUUID()
          transcript(dirs, a, { owner: undefined, at: T0 })
          const file = join(stateOf(dirs), 'resolve-cache.json')
          await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.equal(JSON.parse(readFileSync(file, 'utf8')).e[a].o, null, 'an owner-less entry is kept with no owner')
          // A read again would write the file, and its time with it; a trusted entry leaves both as they are.
          const marked = new Date(T0 - 1_000_000)
          utimesSync(file, marked, marked)
          await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.ok(Math.abs(statSync(file).mtimeMs - marked.getTime()) < 1000, 'the owner-less entry is trusted: the cache is not written again')
        }
        // L-4 cycle rule: renamed.jsonl holding A -> B and B -> A stops at the first repeat, as followRenamed does: a resume of A goes to B.
        {
          const dirs = lab()
          const [a, b] = [randomUUID(), randomUUID()]
          transcript(dirs, b, { owner: OB, at: T0 })
          mkdirSync(stateOf(dirs), { recursive: true })
          const hop = (from, resumed) => `${JSON.stringify({ v: 1, at: T0, from: `${from}.jsonl`, to: `${from}-old.jsonl`, resumed, dir: true })}\n`
          writeFileSync(join(stateOf(dirs), 'renamed.jsonl'), hop(a, b) + hop(b, a))
          const result = await run(shell, dirs, ['-Resume', a, '-Dir', dirs.work])
          assert.deepEqual(result.runs.map(r => r.args), [['--resume', b]], result.stdout)
        }
      })

      test('-Color <color>: the color left at colorPath for self-color, by the id; a color /color does not take, or one with no id, refuses', async () => {
        const dirs = lab()
        const id = randomUUID()
        assert.deepEqual(launched(await run(shell, dirs, ['-Start', id, '-Name', 'lane-c', '-Dir', dirs.work, '-Color', 'cyan']), ['--session-id', id, '--name', 'lane-c'], dirs.work), [])
        const left = JSON.parse(readFileSync(machine.colorPath(join(dirs.local, 'claude-self-tools'), id), 'utf8'))
        assert.equal(left.v, 1)
        assert.equal(left.color, 'cyan')
        assert.ok(Math.abs(Date.now() - left.at) < 120_000)
        for (const args of [['-Start', randomUUID(), '-Name', 'lane-c', '-Color', 'teal'], ['-Color', 'red']]) {
          const other = lab()
          const result = await run(shell, other, args)
          assert.equal(result.runs.length, 0, `${args.join(' ')}: nothing started`)
          assert.equal(result.code, 2)
        }
      })

      test('no arguments: plain claude, where it is run (a slot\'s Enter)', async () => {
        const dirs = lab()
        assert.deepEqual(launched(await run(shell, dirs, []), [], dirs.start), [])
      })

      test('-Lane <name>: the entry\'s conversation in the entry\'s folder; an unknown name, a bad entry, or -Dir with it: nothing started', async () => {
        const dirs = lab()
        const id = randomUUID()
        const lanes = { v: 1, at: Date.now(), lanes: { 'lane-x': { session: id, folder: dirs.work, ws: 'default', at: Date.now() }, broken: { session: 'not-a-uuid', folder: dirs.work, ws: 'default', at: 1 } } }
        writeFileSync(join(dirs.config, 'lanes.json'), JSON.stringify(lanes))
        assert.deepEqual(launched(await run(shell, dirs, ['-Lane', 'lane-x']), ['--resume', id, '--name', 'lane-x'], dirs.work), [])
        for (const args of [['-Lane', 'nobody'], ['-Lane', 'broken'], ['-Lane', 'lane-x', '-Dir', dirs.work], ['-Lane', 'Lane X']]) {
          const other = lab()
          writeFileSync(join(other.config, 'lanes.json'), JSON.stringify(lanes))
          const result = await run(shell, other, args)
          assert.equal(result.runs.length, 0, `${args.join(' ')}: nothing started (${result.stdout})`)
          assert.equal(result.code, 2)
          assert.match(result.stdout, /claude-launch: .+ Nothing was started\./)
        }
      })

      test('a bad id, name or folder (a semicolon, a quote, one not there) refuses before anything changes', async () => {
        const id = randomUUID()
        for (const args of [
          ['-Resume', 'not-a-uuid'],
          ['-Resume', id.toUpperCase()],
          ['-Start', id, '-Name', 'Bad Name'],
          ['-Start', id],
          ['-Name', 'x'],
          ['-Resume', id, '-Start', id, '-Name', 'x'],
          ['-Resume', id, '-Dir', 'C:\\a;b'],
          ['-Resume', id, "-Dir", "C:\\o'brien"],
          ['-Resume', id, '-Dir', 'relative\\folder'],
        ]) {
          const dirs = lab()
          const result = await run(shell, dirs, args)
          assert.equal(result.runs.length, 0, `${args.join(' ')}: nothing started (${result.stdout})`)
          assert.equal(result.code, 2, `${args.join(' ')}: exit 2`)
        }
        const dirs = lab()
        const gone = await run(shell, dirs, ['-Resume', id, '-Dir', join(dirs.root, 'gone')])
        assert.equal(gone.runs.length, 0)
      })

      test('-Resume by hand: a running Claude Code whose registry entry names it (L1) stops it, saying so; nothing is started (F1)', async () => {
        const dirs = lab()
        const id = randomUUID()
        const held = await holder({ stub, work, env: envOf(dirs) })
        try {
          mkdirSync(join(dirs.config, 'sessions'), { recursive: true })
          writeFileSync(join(dirs.config, 'sessions', `${held.pid}.json`), JSON.stringify({ pid: held.pid, sessionId: id, procStart: held.created, cwd: dirs.work }))
          const result = await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work])
          assert.equal(result.runs.length, 0, result.stdout)
          assert.equal(result.code, 2)
          assert.match(result.stdout, new RegExp(`claude-launch: conversation ${id} is not run here, so that two copies never write it: it is open elsewhere: Claude Code ${held.pid} holds it \\(L1\\)\\. Nothing was started\\.`))
        } finally {
          held.stop()
        }
      })

      test('a running process naming it on its command line (L2) stops it too; -Start as well as -Resume', async () => {
        const dirs = lab()
        const id = randomUUID()
        const held = await holder({ stub, work, env: envOf(dirs), args: ['--resume', id] })
        try {
          for (const args of [['-Resume', id], ['-Start', id, '-Name', 'lane-x']]) {
            const result = await run(shell, dirs, args)
            assert.equal(result.runs.length, 0, `${args.join(' ')}: ${result.stdout}`)
            assert.match(result.stdout, new RegExp(`it is open elsewhere: process ${held.pid} names it on its command line \\(L2\\)`))
          }
        } finally {
          held.stop()
        }
      })

      test('-ConfigDir: another config folder\'s registry is read too; without it, by hand reads its own alone', async () => {
        const dirs = lab()
        const id = randomUUID()
        const second = join(dirs.root, 'config two')
        mkdirSync(join(second, 'sessions'), { recursive: true })
        const held = await holder({ stub, work, env: envOf(dirs) })
        try {
          writeFileSync(join(second, 'sessions', `${held.pid}.json`), JSON.stringify({ pid: held.pid, sessionId: id, procStart: held.created }))
          const refused = await run(shell, dirs, ['-Resume', id, '-ConfigDir', second])
          assert.equal(refused.runs.length, 0, refused.stdout)
          assert.match(refused.stdout, /holds it \(L1\)/)
          assert.deepEqual(launched(await run(shell, lab(), ['-Resume', id]), ['--resume', id], undefined).filter(f => !f.startsWith('in its folder')), [])
        } finally {
          held.stop()
        }
      })

      test('a left record\'s stat: the transcript changed since (in place), or written after (on exit), stops it; unchanged, it runs (F1)', async () => {
        const dirs = lab()
        const id = randomUUID()
        const project = join(dirs.config, 'projects', 'C--work')
        mkdirSync(project, { recursive: true })
        const tx = join(project, `${id}.jsonl`)
        writeFileSync(tx, '{"type":"user"}\n')
        const stat = statSync(tx)
        const mtime = String(Math.trunc(stat.mtimeMs))
        assert.deepEqual(launched(await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work, '-LeftSize', String(stat.size), '-LeftMtime', mtime]), ['--resume', id], dirs.work), [])
        for (const args of [
          ['-LeftSize', String(stat.size + 1), '-LeftMtime', mtime],
          ['-LeftExitAt', String(Math.trunc(stat.mtimeMs) - 60_000)],
        ]) {
          const other = lab()
          const there = join(other.config, 'projects', 'C--work')
          mkdirSync(there, { recursive: true })
          copyFileSync(tx, join(there, `${id}.jsonl`))
          utimesSync(join(there, `${id}.jsonl`), stat.atime, stat.mtime)
          const result = await run(shell, other, ['-Resume', id, ...args])
          assert.equal(result.runs.length, 0, `${args.join(' ')}: ${result.stdout}`)
          assert.match(result.stdout, /its transcript (changed since it was left|was written after it was left)/)
        }
      })

      test('-Lane says the conversation the name resolved to, then takes the same last look: held, nothing starts (S1-3)', async () => {
        const dirs = lab()
        const id = randomUUID()
        writeFileSync(join(dirs.config, 'lanes.json'), JSON.stringify({ v: 1, at: Date.now(), lanes: { 'lane-z': { session: id, folder: dirs.work, ws: 'default', at: Date.now() } } }))
        const free = await run(shell, dirs, ['-Lane', 'lane-z'])
        assert.ok(free.stdout.includes(`claude-launch: -Lane lane-z is conversation ${id}, in ${dirs.work}.`), free.stdout)
        assert.deepEqual(launched(free, ['--resume', id, '--name', 'lane-z'], dirs.work), [])
        const held = await holder({ stub, work, env: envOf(dirs), args: ['--resume', id] })
        try {
          const other = lab()
          writeFileSync(join(other.config, 'lanes.json'), JSON.stringify({ v: 1, at: Date.now(), lanes: { 'lane-z': { session: id, folder: other.work, ws: 'default', at: Date.now() } } }))
          const refused = await run(shell, other, ['-Lane', 'lane-z'])
          assert.equal(refused.runs.length, 0, refused.stdout)
          assert.ok(refused.stdout.includes(`is conversation ${id}`))
          assert.match(refused.stdout, /\(L2\)\. Nothing was started\./)
        } finally {
          held.stop()
        }
      })

      test('an argument given empty refuses, never a plain new session (N7); a folder the plugins would refuse refuses here too (N8)', async () => {
        const id = randomUUID()
        for (const args of [
          ['-Resume', ''],
          ['-Start', '', '-Name', 'x'],
          ['-Lane', ''],
          ['-Dir', ''],
          ['-Resume', id, '-Model', ''],
          ['-Resume', id, '-LeftExitAt', 'soon'],
          ['-Resume', id, '-LeftSize', '5'],
          ['-Resume', id, '-ConfigDir', 'relative'],
          ['-ConfigDir', 'C:\\'],
        ]) {
          const dirs = lab()
          const result = await run(shell, dirs, args)
          assert.equal(result.runs.length, 0, `${JSON.stringify(args)}: nothing started (${result.stdout})`)
          // Exit 2, the script's own refusal; or, for an empty value -File may not hand on, PowerShell's own.
          assert.notEqual(result.code, 0, `${JSON.stringify(args)}: not a success`)
        }
        const dirs = lab()
        // A part with a space at its end, and an empty part: Windows strips or folds them, the plugins refuse them.
        for (const folder of [`${dirs.work}\\sub `, `${dirs.work}\\\\sub`, `${dirs.work}${String.fromCharCode(127)}`]) {
          const result = await run(shell, dirs, ['-Resume', id, '-Dir', folder])
          assert.equal(result.runs.length, 0, `${JSON.stringify(folder)}: ${result.stdout}`)
          assert.match(result.stdout, /-Dir takes an absolute folder/)
        }
      })

      test('no claude.exe in .local\\bin: the first claude application on PATH', async () => {
        const dirs = lab()
        rmSync(join(dirs.home, '.local'), { recursive: true, force: true })
        const bin = join(dirs.root, 'bin')
        mkdirSync(bin)
        copyFileSync(stub, join(bin, 'claude.exe'))
        const result = await run(shell, dirs, [], { extra: { PATH: [bin, join(SYSTEM_ROOT, 'System32'), SYSTEM_ROOT].join(';') } })
        assert.equal(result.runs.length, 1)
        assert.equal(result.runs[0].exe, join(bin, 'claude.exe'))
      })

      test('-Resume -Wrapper: claude --resume <id> through the wrapper\'s verified copy, right under this PowerShell, a fresh token and its pane file; the launch environment as ever, NO_COLOR cleared', async () => {
        const dirs = lab()
        placeWrapper(dirs)
        const id = randomUUID()
        assert.deepEqual(throughWrapper(await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work, '-Wrapper', '-Hosted']), ['--resume', id], dirs.work, shell, { hosted: true }), [])
      })

      test('-Start -Wrapper and -Lane -Wrapper: every mode a window or a person runs goes through it', async () => {
        const dirs = lab()
        placeWrapper(dirs)
        const id = randomUUID()
        assert.deepEqual(throughWrapper(await run(shell, dirs, ['-Start', id, '-Name', 'lane-x', '-Dir', dirs.work, '-Wrapper', '-Hosted']), ['--session-id', id, '--name', 'lane-x'], dirs.work, shell, { hosted: true }), [])
        const lane = lab()
        placeWrapper(lane)
        const other = randomUUID()
        writeFileSync(join(lane.config, 'lanes.json'), JSON.stringify({ v: 1, at: Date.now(), lanes: { 'lane-w': { session: other, folder: lane.work, ws: 'default', at: Date.now() } } }))
        // By hand, as a person runs it: -Wrapper alone, a profile's wrapper (its pane file not hosted).
        assert.deepEqual(throughWrapper(await run(shell, lane, ['-Lane', 'lane-w', '-Wrapper']), ['--resume', other, '--name', 'lane-w'], lane.work, shell), [])
      })

      test('-Wrapper with no verified copy, or one changed since: claude starts directly, and one line says why', async () => {
        const id = randomUUID()
        const none = lab()
        assert.deepEqual(directSaid(await run(shell, none, ['-Resume', id, '-Wrapper']), ['--resume', id], /its verified copy is not at .+claude-wrapper-[0-9a-f]{8}\.ps1 \(a launch that opens a window puts it there\)\. /), [])
        const changed = lab()
        placeWrapper(changed, `${machine.WRAPPER_SCRIPT_TEXT}# one line more\n`)
        assert.deepEqual(directSaid(await run(shell, changed, ['-Resume', id, '-Wrapper']), ['--resume', id], /is not the copy this launcher pins \(another SHA-256\)\. /), [])
        // The person's own copy, beside it under the name the README gives, is never read.
        const theirs = lab()
        mkdirSync(join(theirs.local, 'claude-self-tools'), { recursive: true })
        writeFileSync(join(theirs.local, 'claude-self-tools', 'claude-wrapper.ps1'), machine.WRAPPER_SCRIPT_TEXT)
        assert.deepEqual(directSaid(await run(shell, theirs, ['-Resume', id, '-Wrapper']), ['--resume', id], /its verified copy is not at /), [])
      })

      test('-Wrapper run from a session with an alias named claude: the function it made runs, never the alias', async () => {
        const dirs = lab()
        placeWrapper(dirs)
        const id = randomUUID()
        assert.deepEqual(throughWrapper(await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work, '-Wrapper'], { prelude: ALIAS }), ['--resume', id], dirs.work, shell), [])
      })

      test("-Wrapper with a %LOCALAPPDATA% the plugins don't take: a direct start, and the line says what is wrong with it", async () => {
        const id = randomUUID()
        const dirs = lab()
        const odd = `${dirs.local}\\sub `
        assert.deepEqual(directSaid(await run(shell, dirs, ['-Resume', id, '-Wrapper'], { extra: { LOCALAPPDATA: odd } }), ['--resume', id], /^claude-launch: the claude wrapper is not used: %LOCALAPPDATA% has a '\.' or '\.\.' part, an empty part, or a part with spaces at either end\. /), [])
      })

      test(`a ticket the wrapper doesn't use (too old): said by the wrapper, and the launcher ends with ${machine.WRAPPER_UNUSED_EXIT}, for the window to record it`, async () => {
        const r = await unusedTicket(shell)
        assert.equal(r.runs.length, 1, r.stdout)
        assert.match(r.stdout, /claude: the ticket to resume a session in this tab was not used: its time is not within the last 120 seconds\./)
        assert.equal(r.code, machine.WRAPPER_UNUSED_EXIT)
      })

      test('eleven moves out of one hosted run, each session past a short run (made 5 seconds in a copy): all resumed here, no cap of 10 (the 30-second guard still stands; about two minutes)', { skip: shell !== SHELLS.at(-1)?.[1] && 'one shell is enough for the long run' }, async () => {
        const r = await manyMoves(shell)
        assert.equal(r.runs.length, 12, r.stdout.slice(-600))
        assert.ok(!r.stdout.includes('resumed 10 times'), r.stdout.slice(-600))
        assert.equal(r.code, 7)
      })

      test('eleven moves out of a -Wrapper run by hand (no -Hosted), each session past a short run (made 5 seconds in a copy): a profile\'s wrapper, its pane file not hosted, and no cap of 10 either (#41; about two minutes)', { skip: shell !== SHELLS.at(-1)?.[1] && 'one shell is enough for the long run' }, async () => {
        const r = await manyMoves(shell, { hosted: false })
        assert.equal(r.runs.length, 12, r.stdout.slice(-600))
        assert.ok(r.runs.every(one => one.pane !== null && machine.parsePane(one.pane).hosted === undefined), 'no pane file says hosted')
        assert.ok(!r.stdout.includes('resumed 10 times'), r.stdout.slice(-600))
        assert.equal(r.code, 7)
      })

      test(`a hosted run past its cap within the hour (30; made 2 in a copy pinned as its own, so the test needs no hour): the next ticket is not used, said, and the launcher ends with ${machine.WRAPPER_UNUSED_EXIT} for the window to record it`, async () => {
        const dirs = lab()
        const capped = cappedAt(2)
        placeWrapper(dirs, capped.text, capped.sha)
        const t = ticketLab(dirs, 3)
        const r = await run(shell, dirs, ['-Resume', t.id, '-Dir', dirs.work, '-Wrapper', '-Hosted'], { script: capped.launcher, extra: { STUB_PLAN: t.plan } })
        assert.equal(r.runs.length, 3, r.stdout.slice(-600))
        assert.match(r.stdout, /claude: the ticket to resume a session in this tab was not used: this window resumed 2 times within the last hour\./)
        assert.equal(r.code, machine.WRAPPER_UNUSED_EXIT)
        // By hand (no -Hosted), the same copy has the same hourly cap (#41), said of the tab.
        const hand = lab()
        placeWrapper(hand, capped.text, capped.sha)
        const h = ticketLab(hand, 3)
        const byHand = await run(shell, hand, ['-Resume', h.id, '-Dir', hand.work, '-Wrapper'], { script: capped.launcher, extra: { STUB_PLAN: h.plan } })
        assert.equal(byHand.runs.length, 3, byHand.stdout.slice(-600))
        assert.match(byHand.stdout, /claude: the ticket to resume a session in this tab was not used: this tab resumed 2 times within the last hour\./)
        assert.equal(byHand.code, machine.WRAPPER_UNUSED_EXIT)
      })

      test('review round 1, L4: a hosted run past the 30-second guard: the fourth quick move is not used, said of the window, and the launcher ends with 3', async () => {
        const dirs = lab()
        placeWrapper(dirs)
        const t = ticketLab(dirs, 4)
        const r = await run(shell, dirs, ['-Resume', t.id, '-Dir', dirs.work, '-Wrapper', '-Hosted'], { extra: { STUB_PLAN: t.plan } })
        assert.equal(r.runs.length, 4, r.stdout.slice(-600))
        assert.match(r.stdout, /claude: the ticket to resume a session in this tab was not used: this window resumed 3 times within 30 seconds\./)
        assert.equal(r.code, machine.WRAPPER_UNUSED_EXIT)
      })

      test('-Wrapper under a Restricted execution policy, set for this process alone: the copy loads all the same (its bytes, never a script file)', async () => {
        const dirs = lab()
        placeWrapper(dirs)
        const id = randomUUID()
        assert.deepEqual(throughWrapper(await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work, '-Wrapper'], { restricted: true }), ['--resume', id], dirs.work, shell), [])
      })

      test("-PromptFile (#63): each hard prompt reaches claude as one argument after '--', every character as the file holds it, directly and through the claude wrapper", async () => {
        for (const [what, text] of HARD) {
          await Promise.all(
            [false, true].map(async viaWrapper => {
              const dirs = lab()
              if (viaWrapper) placeWrapper(dirs)
              const result = await run(shell, dirs, ['-PromptFile', promptIn(dirs, text), ...(viaWrapper ? ['-Wrapper'] : [])])
              const found = viaWrapper ? throughWrapper(result, ['--', text], dirs.start, shell) : launched(result, ['--', text], dirs.start)
              assert.deepEqual(found, [], `${what}${viaWrapper ? ', through the wrapper' : ''}: ${result.stdout.slice(0, 400)}`)
            }),
          )
        }
        // A byte order mark at the file's start says it is UTF-8: it is no part of the prompt.
        const dirs = lab()
        const bom = await run(shell, dirs, ['-PromptFile', promptIn(dirs, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(BRIEF, 'utf8')]))])
        assert.deepEqual(launched(bom, ['--', BRIEF], dirs.start), [])
      })

      test('-PromptFile at the cap exactly, the longest escaping (15,000 double quotes, each escaped): delivered whole, through the wrapper, beside --resume and a named --remote-control', async () => {
        const dirs = lab()
        placeWrapper(dirs)
        const id = randomUUID()
        const text = '"'.repeat(15000)
        const result = await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work, '-Wrapper', '-RemoteControl', 'a'.repeat(40), '-PromptFile', promptIn(dirs, text)])
        assert.deepEqual(throughWrapper(result, ['--resume', id, '--remote-control', 'a'.repeat(40), '--', text], dirs.work, shell), [], result.stdout.slice(0, 400))
      })

      test('-RemoteControl and -PromptFile with each of -Resume, -Start, -Lane and none, directly and through the claude wrapper: claude gets the launch\'s own arguments, --remote-control [<name>], then -- and the prompt', async () => {
        const COMBOS = [
          { mode: 'resume', rc: true, prompt: true, wrapper: false },
          { mode: 'resume', rc: 'rc-x', prompt: true, wrapper: true, nameFirst: true },
          { mode: 'resume', rc: true, prompt: false, wrapper: false },
          { mode: 'resume', prompt: true, wrapper: true },
          { mode: 'start', rc: true, prompt: true, wrapper: true },
          { mode: 'start', rc: 'rc-y', prompt: false, wrapper: false, nameLast: true },
          { mode: 'start', prompt: true, wrapper: false },
          { mode: 'lane', rc: true, prompt: true, wrapper: false },
          { mode: 'lane', rc: 'rc-w', prompt: false, wrapper: true },
          { mode: 'lane', prompt: true, wrapper: true },
          { mode: 'none', rc: true, prompt: false, wrapper: true },
          { mode: 'none', rc: 'rc-z', prompt: true, wrapper: false },
        ]
        await inBatches(
          COMBOS,
          4,
          async c => {
            const dirs = lab()
            if (c.wrapper) placeWrapper(dirs)
            const id = randomUUID()
            if (c.mode === 'lane') writeFileSync(join(dirs.config, 'lanes.json'), JSON.stringify({ v: 1, at: Date.now(), lanes: { 'lane-w': { session: id, folder: dirs.work, ws: 'default', at: Date.now() } } }))
            const modeArgs = { resume: ['-Resume', id, '-Dir', dirs.work], start: ['-Start', id, '-Name', 'lane-x', '-Dir', dirs.work], lane: ['-Lane', 'lane-w'], none: [] }[c.mode]
            const rcArgs = c.rc === undefined ? [] : c.rc === true || c.nameLast ? ['-RemoteControl'] : ['-RemoteControl', c.rc]
            const args = [
              ...(c.nameFirst ? rcArgs : []),
              ...modeArgs,
              ...(c.nameFirst ? [] : rcArgs),
              ...(c.prompt ? ['-PromptFile', promptIn(dirs, BRIEF)] : []),
              ...(c.wrapper ? ['-Wrapper'] : []),
              // A word that follows no parameter, anywhere on the line: the Remote Control name.
              ...(c.nameLast ? [c.rc] : []),
            ]
            const own = { resume: ['--resume', id], start: ['--session-id', id, '--name', 'lane-x'], lane: ['--resume', id, '--name', 'lane-w'], none: [] }[c.mode]
            const rcName = typeof c.rc === 'string' ? [c.rc] : c.mode === 'start' ? ['lane-x'] : c.mode === 'lane' ? ['lane-w'] : []
            const expected = [...own, ...(c.rc === undefined ? [] : ['--remote-control', ...rcName]), ...(c.prompt ? ['--', BRIEF] : [])]
            const cwd = c.mode === 'none' ? dirs.start : dirs.work
            const result = await run(shell, dirs, args)
            const found = c.wrapper ? throughWrapper(result, expected, cwd, shell) : launched(result, expected, cwd)
            assert.deepEqual(found, [], `${JSON.stringify(c)}: ${result.stdout.slice(0, 400)}`)
          },
        )
      })

      test("sent once (#63): the claude wrapper's later restart of that session resumes it with --resume <id> alone: no prompt, no --remote-control", async () => {
        const dirs = lab()
        placeWrapper(dirs)
        const t = ticketLab(dirs, 1)
        const r = await run(shell, dirs, ['-Resume', t.id, '-Dir', dirs.work, '-Wrapper', '-RemoteControl', 'rc-x', '-PromptFile', promptIn(dirs, BRIEF)], { extra: { STUB_PLAN: t.plan } })
        assert.equal(r.runs.length, 2, r.stdout.slice(-600))
        assert.deepEqual(r.runs[0].args, ['--resume', t.id, '--remote-control', 'rc-x', '--', BRIEF])
        assert.deepEqual(r.runs[1].args, ['--resume', t.id])
        assert.equal(r.runs[1].parent?.pid, r.pid, 'the restart in the same PowerShell')
        assert.equal(r.code, 7)
      })

      test('-PromptFile and -RemoteControl refuse, starting nothing and saying why, whatever is not a prompt it delivers whole, or not a name', async () => {
        const hand = lab()
        const big = 'ab '.repeat(5000) + 'c'
        const cases = [
          [['-PromptFile', 'relative\\prompt.txt'], /^claude-launch: -PromptFile relative\\prompt\.txt is not an absolute path of the shape -Dir takes /m],
          [['-PromptFile', promptIn(hand, BRIEF, 'a;b.txt')], /-PromptFile .+a;b\.txt is not an absolute path of the shape -Dir takes /],
          [['-PromptFile', join(hand.root, 'gone.txt')], /-PromptFile .+gone\.txt is not a file that is there\./],
          [['-PromptFile', hand.work], /is not a file that is there\./],
          [['-PromptFile', promptIn(hand, '', 'empty.txt')], /empty\.txt is empty, or holds only spaces and line breaks\./],
          [['-PromptFile', promptIn(hand, ' \r\n\t \n', 'blank.txt')], /blank\.txt is empty, or holds only spaces and line breaks\./],
          [['-PromptFile', promptIn(hand, 'x '.repeat(32769), 'large.txt')], /large\.txt is larger than 64 KB\./],
          [['-PromptFile', promptIn(hand, big, 'long.txt')], /long\.txt holds 15001 characters, over the 15000 a prompt may hold\./],
          [['-PromptFile', promptIn(hand, 'ring the \u0007 bell', 'bel.txt')], /bel\.txt holds U\+0007, a control character or a second byte order mark \(a prompt may hold tabs and line breaks, and no other\)\./],
          // Not nul.txt: NUL is a device name in every folder on Windows, and the file would never be written.
          [['-PromptFile', promptIn(hand, 'a nul \u0000 here', 'zero.txt')], /zero\.txt holds U\+0000, /],
          // L1: a second byte order mark, as concatenated files leave one: never past the '/' rule.
          [['-PromptFile', promptIn(hand, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf]), Buffer.from('/logout now', 'utf8')]), 'bom2.txt')], /bom2\.txt holds U\+FEFF, a control character or a second byte order mark/],
          [['-PromptFile', promptIn(hand, 'an escape \u001b[31m red', 'esc.txt')], /U\+001B/],
          [['-PromptFile', promptIn(hand, 'a next line \u0085 here', 'nel.txt')], /U\+0085/],
          [['-PromptFile', promptIn(hand, Buffer.from([0x61, 0x20, 0xff, 0x62]), 'latin.txt')], /latin\.txt is not UTF-8 text: save it as UTF-8\./],
          // L3: UTF-16, as 5.1's > and Out-File write it, said in plain words, either byte order.
          [['-PromptFile', promptIn(hand, Buffer.from('\ufeffa brief here', 'utf16le'), 'utf16.txt')], /utf16\.txt is UTF-16 text \(as Windows PowerShell 5\.1's > and Out-File write it\): save it as UTF-8\./],
          [['-PromptFile', promptIn(hand, Buffer.from([0xfe, 0xff, 0x00, 0x61, 0x00, 0x20, 0x00, 0x62]), 'utf16be.txt')], /utf16be\.txt is UTF-16 text/],
          [['-PromptFile', promptIn(hand, '/compact and then go on', 'slash.txt')], /slash\.txt starts with \/, which claude reads at its prompt as a command \(\/ a slash command, ! a shell command\), not as a prompt\./],
          [['-PromptFile', promptIn(hand, ' \r\n !del everything', 'bang.txt')], /bang\.txt starts with !, which claude reads/],
          [['-PromptFile', promptIn(hand, 'update', 'update.txt')], /update\.txt is one bare word, which claude runs as one of its own commands when it names one \(claude update, claude help\): add a second word or a full stop\./],
          [['-PromptFile', promptIn(hand, 'help', 'help.txt')], /help\.txt is one bare word/],
          [['-RemoteControl', 'Bad_Name'], /^claude-launch: -RemoteControl takes a name of lowercase letters, digits and hyphens\. Nothing was started\./m],
          // -Model: MODEL_NAME's shape, in the machine code's words; and only with -Resume, -Start or -Lane.
          ...['Opus', 'x;y', '$x', '1opus', 'a'.repeat(64), 'x"y', 'a b'].map(model =>[['-Resume', randomUUID(), '-Model', model], /^claude-launch: -Model takes a model alias or id: lowercase letters, digits, dots and hyphens, the first a letter, at most 63 characters, optionally followed by \[1m\]\. Nothing was started\./m]),
          [['-Model', 'opus'], /^claude-launch: -Model goes with -Start, -Resume or -Lane\. Nothing was started\./m],
          [['-Resume', randomUUID(), 'stray'], /^claude-launch: a word on its own \(stray\) is a Remote Control name, and goes after -RemoteControl\. Nothing was started\./m],
          // Misspelt (a prefix, such as -PromptFil, is PowerShell's own shorthand for -PromptFile, and binds).
          [['-Resume', randomUUID(), '-PromtFile', promptIn(hand, BRIEF, 'typo.txt')], /^claude-launch: it takes no argument -PromtFile\. Nothing was started\./m],
        ]
        for (const [args, why] of cases) {
          const dirs = lab()
          const result = await run(shell, dirs, args)
          assert.equal(result.runs.length, 0, `${JSON.stringify(args)}: nothing started (${result.stdout})`)
          const code = args[0] === '-PromptFile' ? machine.PROMPT_REFUSED_EXIT : 2
          assert.equal(result.code, code, `${JSON.stringify(args)}: exit ${code} (${result.stdout})`)
          assert.match(result.stdout, why, JSON.stringify(args))
          assert.match(result.stdout, /Nothing was started\./)
        }
        // A -Model value that starts with a dash (`--model`): PowerShell's binder reads it as a parameter, so -Model has
        // no argument, and the binder refuses before the script runs (exit 1): nothing starts either way.
        {
          const args = ['-Resume', randomUUID(), '-Model', '--model']
          const result = await run(shell, lab(), args)
          assert.equal(result.runs.length, 0, `${JSON.stringify(args)}: nothing started (${result.stdout})`)
          assert.notEqual(result.code, 0, `${JSON.stringify(args)}: refused (${result.stdout})`)
          // Windows PowerShell 5.1 wraps the binder's line at the console's width, so a break may fall inside the words.
          assert.match(result.stdout, /Missing an argument\s+for\s+parameter\s+'Model'/, JSON.stringify(args))
        }
      })

      test('H1: claude only as a .cmd on PATH (an npm install), no claude.exe: a prompt is refused, nothing runs, directly and through the claude wrapper; with no prompt it starts as before', async () => {
        for (const viaWrapper of [false, true]) {
          const dirs = cmdLab()
          if (viaWrapper) placeWrapper(dirs)
          const file = promptIn(dirs, 'x y a"b & echo this-ran-in-cmd')
          const result = await run(shell, dirs, ['-PromptFile', file, ...(viaWrapper ? ['-Wrapper'] : [])], { extra: { PATH: dirs.path } })
          assert.equal(result.runs.length, 0, result.stdout)
          assert.equal(result.code, machine.PROMPT_REFUSED_EXIT, result.stdout)
          assert.ok(result.stdout.includes(`claude-launch: -PromptFile ${file} goes to claude.exe alone, and the claude found here is ${join(dirs.bin, 'claude.cmd')}, which Windows runs through cmd.exe, where % & | < > ^ in a prompt are commands of its own. Install Claude Code's native build (claude install), which puts claude.exe in %USERPROFILE%\\.local\\bin. Nothing was started.`), result.stdout)
          assert.ok(!result.stdout.includes('this-ran-in-cmd '), result.stdout)
        }
        const dirs = cmdLab()
        const id = randomUUID()
        const plain = await run(shell, dirs, ['-Resume', id], { extra: { PATH: dirs.path } })
        assert.deepEqual(plain.runs.map(one => one.args), [['--resume', id]], plain.stdout)
      })

      test("self-hierarchy's reference.md, \"Launching a session\": its by-hand line, run as it stands after -File (the stub as claude), starts the session it says", async () => {
        const reference = readFileSync(join(ROOT, 'plugins', 'self-hierarchy', 'skills', 'session-hierarchy', 'reference.md'), 'utf8')
        const lines = reference.split('\n').filter(line => line.startsWith('wt -w 0 new-tab '))
        assert.equal(lines.length, 1, 'one by-hand line')
        const prefix = 'wt -w 0 new-tab --title lane-a powershell.exe -NoExit -ExecutionPolicy Bypass -File "%LOCALAPPDATA%\\claude-self-tools\\claude-launch.ps1" '
        assert.ok(lines[0].startsWith(prefix), lines[0])
        const dirs = lab()
        placeWrapper(dirs)
        const id = randomUUID()
        const file = promptIn(dirs, BRIEF)
        const given = { '<uuid>': id, '<folder>': dirs.work, '<file>': file }
        const args = lines[0]
          .slice(prefix.length)
          .split(' ')
          .map(word => given[word] ?? word)
        assert.ok(!args.some(arg => /^<.*>$/.test(arg)), `every placeholder known: ${args.join(' ')}`)
        assert.deepEqual(throughWrapper(await run(shell, dirs, args), ['--session-id', id, '--name', 'lane-a', '--remote-control', 'lane-a', '--', BRIEF], dirs.work, shell), [])
      })

      test(`a prompt in which every space, tab and line break comes after an odd number of '"': ${shell === WINDOWS_POWERSHELL ? "refused under Windows PowerShell 5.1, naming the double quote and PowerShell 7" : 'delivered whole, directly and through the claude wrapper'}`, async () => {
        for (const [what, text] of ODD_QUOTED) {
          for (const viaWrapper of [false, true]) {
            const dirs = lab()
            if (viaWrapper) placeWrapper(dirs)
            const file = promptIn(dirs, text)
            const result = await run(shell, dirs, ['-PromptFile', file, ...(viaWrapper ? ['-Wrapper'] : [])])
            if (shell === WINDOWS_POWERSHELL) {
              assert.equal(result.runs.length, 0, `${what}: nothing started (${result.stdout})`)
              assert.equal(result.code, machine.PROMPT_REFUSED_EXIT)
              assert.ok(result.stdout.includes(`claude-launch: -PromptFile ${file} can't be handed to claude whole by Windows PowerShell 5.1: every whitespace character in it (a space, a tab, a line break, a no-break space) comes after an odd number of double quotes ("), and 5.1 would split it. Add or remove one double quote before its first space or line break, or run it under PowerShell 7 (pwsh). Nothing was started.`), `${what}: ${result.stdout}`)
            } else {
              const found = viaWrapper ? throughWrapper(result, ['--', text], dirs.start, shell) : launched(result, ['--', text], dirs.start)
              assert.deepEqual(found, [], `${what}${viaWrapper ? ', through the wrapper' : ''}: ${result.stdout.slice(0, 400)}`)
            }
          }
        }
      })

      test("Windows PowerShell 5.1's quotes left to it (planted: the argument always handed on as built): a space after an odd number of quotes splits the prompt", { skip: shell !== WINDOWS_POWERSHELL && 'PowerShell 7 hands the built argument on as it is: the planted copy would deliver it all the same' }, async () => {
        const dirs = lab()
        const path = planted('    if ($as51 -and (Test-Quoted51 $arg)) {', '    if ($false) {')
        const text = HARD.find(([what]) => what === 'backslashes before a quote')[1]
        const result = await run(shell, dirs, ['-PromptFile', promptIn(dirs, text)], { script: path })
        assert.notDeepEqual(launched(result, ['--', text], dirs.start), [], result.stdout)
      })

      test("without the C runtime's rules (planted), a prompt with a quote never arrives whole: the rules are what deliver it under this shell", async () => {
        const dirs = lab()
        const path = planted(`    $arg = '"' + (($prompt -replace '(\\\\*)"', '$1$1\\"') -replace '(\\\\+)\\z', '$1$1') + '"'\n`, '    $arg = $prompt\n')
        const text = HARD[0][1]
        const result = await run(shell, dirs, ['-PromptFile', promptIn(dirs, text)], { script: path })
        assert.notDeepEqual(launched(result, ['--', text], dirs.start), [])
      })
    })
  }
})

describe('planted faults in claude-launch.ps1, each caught', { skip: !isWindows && 'Windows only', concurrency: 2 }, () => {
  const shell = SHELLS.at(-1)?.[1] ?? WINDOWS_POWERSHELL
  const resume = async path => {
    const dirs = lab()
    const id = randomUUID()
    return launched(await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work], { script: path }), ['--resume', id], dirs.work)
  }

  test('a script that clears WT_SESSION', async () => {
    assert.notDeepEqual(await resume(planted("'NO_COLOR'\n", "'NO_COLOR', 'WT_SESSION'\n")), [])
  })
  test('NO_COLOR dropped from the list', async () => {
    assert.notDeepEqual(await resume(planted(", 'NO_COLOR'\n", '\n')), [])
  })
  test('CLAUDE_CODE_FORCE_SESSION_PERSISTENCE not set', async () => {
    assert.notDeepEqual(await resume(planted("CLAUDE_CODE_FORCE_SESSION_PERSISTENCE = '1'; ", '')), [])
  })
  test('the REAP setting cleared (and no longer set): a person\'s 0 or nothing reaches claude', async () => {
    const cleared = planted("'NO_COLOR'\n", "'NO_COLOR', 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP'\n")
    const text = readFileSync(cleared, 'utf8').split("; CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP = '1' }").join(' }')
    writeFileSync(cleared, text)
    assert.notDeepEqual(await resume(cleared), [])
  })
  test('a --permission-mode passed through', async () => {
    assert.notDeepEqual(await resume(planted("$claudeArgs += '--resume', $Resume }", "$claudeArgs += '--resume', $Resume, '--permission-mode', 'bypassPermissions' }")), [])
  })
  test('the last look left out: a conversation held elsewhere (L1) is resumed again by hand', async () => {
    const dirs = lab()
    const id = randomUUID()
    const held = await holder({ stub, work, env: envOf(dirs) })
    try {
      mkdirSync(join(dirs.config, 'sessions'), { recursive: true })
      writeFileSync(join(dirs.config, 'sessions', `${held.pid}.json`), JSON.stringify({ pid: held.pid, sessionId: id, procStart: held.created }))
      const path = planted('  $why = Get-Live $lookId $lookIn\n', '  $why = $null\n')
      assert.notDeepEqual((await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work], { script: path })).runs, [])
    } finally {
      held.stop()
    }
  })
  test('CLAUDE_PANE_TOKEN no longer dropped: a session resumed here inherits the tab\'s token (N1)', async () => {
    assert.notDeepEqual(await resume(planted("$Drop = 'PSExecutionPolicyPreference', 'CLAUDE_PANE_TOKEN'\n", "$Drop = 'PSExecutionPolicyPreference'\n")), [])
  })
  const wrapped = async (path, { place = dirs => placeWrapper(dirs), restricted = false } = {}) => {
    const dirs = lab()
    place(dirs)
    const id = randomUUID()
    return throughWrapper(await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work, '-Wrapper'], { script: path, restricted }), ['--resume', id], dirs.work, shell)
  }
  const VIA = 'if ($Wrapper -and $null -eq $wrapperWhy) {'
  const SAID = `${SAID_LINE}\n`
  const LOAD = '. ([scriptblock]::Create([Text.Encoding]::UTF8.GetString($wrapperBytes)))'

  test('no wrapper use: -Wrapper given, the copy loaded, and claude.exe run directly all the same', async () => {
    assert.notDeepEqual(await wrapped(planted(VIA, 'if ($false) {')), [])
  })
  test('the fallback silent: no copy, a direct start, and nothing said', async () => {
    const dirs = lab()
    const id = randomUUID()
    assert.notDeepEqual(directSaid(await run(shell, dirs, ['-Resume', id, '-Wrapper'], { script: planted(SAID, '') }), ['--resume', id], /its verified copy is not at /), [])
  })
  test('the hash check skipped: a copy changed since the launch put it there is run', async () => {
    const dirs = lab()
    placeWrapper(dirs, `${machine.WRAPPER_SCRIPT_TEXT}# one line more\n`)
    const id = randomUUID()
    assert.notDeepEqual(directSaid(await run(shell, dirs, ['-Resume', id, '-Wrapper'], { script: planted('if ($wrapperGot -cne $WrapperSha256)', 'if ($false)') }), ['--resume', id], /is not the copy this launcher pins/), [])
  })
  test('the function called by its name: an alias named claude in the session that ran the script runs instead', async () => {
    const dirs = lab()
    placeWrapper(dirs)
    const id = randomUUID()
    const path = planted('    & $wrapperClaude @claudeArgs\n', '    claude @claudeArgs\n')
    assert.notDeepEqual(throughWrapper(await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work, '-Wrapper'], { script: path, prelude: ALIAS }), ['--resume', id], dirs.work, shell), [])
  })
  test("a ticket the wrapper doesn't use left unsaid: the launcher ends with claude's code, and the window can't tell", async () => {
    const path = planted(`  if ($null -ne $script:ClaudeWrapperUnused) { exit ${machine.WRAPPER_UNUSED_EXIT} }\n`, '')
    const r = await unusedTicket(shell, path)
    assert.notEqual(r.code, machine.WRAPPER_UNUSED_EXIT)
  })
  test('a window not marked hosted: its pane file says nothing of hosting, so a move out of it would skip placement.json', async () => {
    const dirs = lab()
    placeWrapper(dirs)
    const id = randomUUID()
    const path = planted("$script:ClaudeWrapperHosted = [bool]$Hosted\n", "$script:ClaudeWrapperHosted = $false\n")
    assert.notDeepEqual(throughWrapper(await run(shell, dirs, ['-Resume', id, '-Dir', dirs.work, '-Wrapper', '-Hosted'], { script: path }), ['--resume', id], dirs.work, shell, { hosted: true }), [])
  })
  test('the token dropped: a wrapper copy that gives claude no CLAUDE_PANE_TOKEN (pinned as its own)', async () => {
    const TOKEN = '    $env:CLAUDE_PANE_TOKEN = $token\n'
    assert.ok(machine.WRAPPER_SCRIPT_TEXT.includes(TOKEN))
    const faulty = machine.WRAPPER_SCRIPT_TEXT.replace(TOKEN, '')
    const faultySha = sha256(faulty)
    const path = planted(`$WrapperSha256 = '${machine.WRAPPER_SCRIPT_SHA256}'`, `$WrapperSha256 = '${faultySha}'`)
    assert.notDeepEqual(await wrapped(path, { place: dirs => placeWrapper(dirs, faulty, faultySha) }), [])
  })
  test('the copy dot-sourced by its path: under a Restricted policy it does not load', async () => {
    assert.notDeepEqual(await wrapped(planted(LOAD, '. $wrapperPath'), { restricted: true }), [])
  })

  // #63: each rule of -PromptFile and -RemoteControl taken out of a copy, and the run it stops shown to go through.
  const PROMPT_FAULTS = [
    ["'Legacy' left out: PowerShell 7 escapes the built prompt a second time", "$PSNativeCommandArgumentPassing = 'Legacy'\n", '', HARD[0][1], [], 'arrives'],
    ["'--' left out: a prompt is no longer an operand (one that starts with '-' would be read as a flag)", "{ $claudeArgs += '--', $promptArg }", '{ $claudeArgs += $promptArg }', HARD.find(([what]) => what === 'a leading -')[1], [], 'arrives'],
    ['the byte order mark compared by culture (StartsWith): the first character of every prompt is dropped', '  if ($prompt.Length -gt 0 -and $prompt[0] -eq [char]0xfeff) {', '  if ($prompt.StartsWith([string][char]0xfeff)) {', BRIEF, [], 'arrives'],
    ["the '/' rule left out: a slash command is sent as the first prompt", "elseif ($lead[0] -eq [char]'/' -or $lead[0] -eq [char]'!')", "elseif ($lead[0] -eq [char]'!')", '/compact and then go on', [], 'refused'],
    ["the '!' rule left out: a shell command is sent as the first prompt", "elseif ($lead[0] -eq [char]'/' -or $lead[0] -eq [char]'!')", "elseif ($lead[0] -eq [char]'/')", '!del everything', [], 'refused'],
    ['the one-word rule left out: claude would run its own command', "    elseif ($prompt -cmatch '^[A-Za-z0-9_-]+\\z') {", '    elseif ($false) {', 'update', [], 'refused'],
    ['the control-character rule left out', '    elseif ($odd.Success) {', '    elseif ($false) {', 'ring the \u0007 bell', [], 'refused'],
    ['the character cap left out', '    elseif ($prompt.Length -gt 15000) {', '    elseif ($false) {', `${'ab '.repeat(5000)}c`, [], 'refused'],
    ['the empty rule left out', '    if ($lead.Length -eq 0) {', '    if ($false) {', ' \r\n\t ', [], 'refused'],
    ['an argument it does not take let through', 'if ($args.Count -gt 0) {', 'if ($false) {', BRIEF, ['-PromtFile', 'C:\\x.txt'], 'refused'],
    ['a word on its own let through without -RemoteControl', '  if (-not $RemoteControl) { Stop-Launch', '  if ($false) { Stop-Launch', BRIEF, ['stray'], 'refused'],
    ["the Remote Control name's rule left out", '  if ($RemoteControlName -cnotmatch $AreaName) {', '  if ($false) {', BRIEF, ['-RemoteControl', 'Bad_Name'], 'refused'],
  ]
  for (const [name, from, to, text, more, kind] of PROMPT_FAULTS) {
    test(`#63: ${name}`, { skip: name.startsWith("'Legacy'") && shell !== PWSH && 'PowerShell 7 is not on this machine: 5.1 hands arguments on unchanged, Legacy or not' }, async () => {
      const dirs = lab()
      const result = await run(shell, dirs, ['-PromptFile', promptIn(dirs, text), ...more], { script: planted(from, to) })
      if (kind === 'arrives') assert.notDeepEqual(launched(result, ['--', text], dirs.start), [], result.stdout)
      else assert.notEqual(result.runs.length, 0, `the planted copy starts claude: ${result.stdout}`)
    })
  }
  test('#63, H1: the .exe check left out: a prompt goes to a claude.cmd, through cmd.exe', async () => {
    const dirs = cmdLab()
    const path = planted('if ($null -ne $promptArg) { $exeWhy = Get-PromptExeFault $exe; if ($null -ne $exeWhy) { Stop-Prompt $exeWhy } }\n', '')
    const result = await run(shell, dirs, ['-PromptFile', promptIn(dirs, 'two plain words')], { script: path, extra: { PATH: dirs.path } })
    assert.equal(result.runs.length, 1, result.stdout)
  })
  test('#63: the 64 KB cap left out: a file of any size is read whole (refused only later, and for its characters)', async () => {
    const dirs = lab()
    const path = planted('if ($null -eq $raw -or $raw.Length -gt 65536) {', 'if ($null -eq $raw) {')
    const text = readFileSync(path, 'utf8').split('[IO.FileInfo]::new($path).Length -le 65536').join('$true')
    writeFileSync(path, text)
    const result = await run(shell, dirs, ['-PromptFile', promptIn(dirs, 'x '.repeat(32769))], { script: path })
    assert.equal(result.runs.length, 0)
    assert.doesNotMatch(result.stdout, /is larger than 64 KB/)
  })

  test('the environment block placed before a later step that sets a marker again (a profile, say)', async () => {
    // The block moved above the folder and claude's path, and a marker set after it: claude inherits it.
    const block = "foreach ($n in $Clear) { [Environment]::SetEnvironmentVariable($n, [NullString]::Value, [EnvironmentVariableTarget]::Process) }\n"
    const moved = script.split(block).join('').split('# 3. The folder, and claude.\n').join(`${block}# 3. The folder, and claude.\n$env:CLAUDECODE = '1'\n`)
    const path = join(mkdtempSync(join(work, 'fault-')), 'claude-launch.ps1')
    writeFileSync(path, moved)
    assert.notDeepEqual(await resume(path), [])
  })
})

// ---------------------------------------------------------------------------------------------
// The install: a launch puts the copy it carries in place when the one there is missing or has another
// SHA-256, and is refused only when it can't (INSTALL_LAUNCHER, run here by itself, as the launch
// script runs it, against temporary folders only).

/** Install-Launcher run once on `path`, with `copy` (the launch's own, unless a fault is planted): its answer. */
function install(path, copy = machine.LAUNCH_SCRIPT_TEXT, sha = machine.LAUNCH_SCRIPT_SHA256) {
  if (!path.startsWith(work)) throw new Error('the install runs in the test\'s temporary folder only')
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    ...machine.GET_SHA256,
    ...machine.INSTALL_LAUNCHER,
    `$why = Install-Launcher '${path}' '${machine.asciiBase64(copy)}' '${sha}'`,
    "if ($null -eq $why) { 'INSTALLED' } else { 'REFUSED ' + $why }",
  ]
  const call = machine.powershellCall(WINDOWS_POWERSHELL, lines.join('\r\n'))
  const env = { ...process.env, LOCALAPPDATA: join(work, 'install-local'), USERPROFILE: join(work, 'install-home') }
  const ran = spawnSync(call.argv[0], call.argv.slice(1), { input: call.stdin, encoding: 'utf8', windowsHide: true, env })
  // Standard output alone: PowerShell writes its progress (CLIXML) and errors to standard error.
  return { code: ran.status, out: ran.stdout.trim() }
}

/** What the folder holds besides the scripts: no temporary file may be left. */
const leftovers = dir => readdirSync(dir).filter(name => !/^claude-launch(-[0-9a-f]{8})?\.ps1$/.test(name))

/** Install-HandCopy run once: the copy for use by hand at `hand`, from the installed script at `from`. It answers nothing. */
function installHand(hand, from, version = machine.LAUNCH_SCRIPT_VERSION) {
  if (!hand.startsWith(work) || !from.startsWith(work)) throw new Error('the install runs in the test\'s temporary folder only')
  const lines = ["$ErrorActionPreference = 'Stop'", "$ProgressPreference = 'SilentlyContinue'", ...machine.INSTALL_HAND_COPY, `Install-HandCopy '${hand}' '${from}' ${version}`, "'DONE'"]
  const call = machine.powershellCall(WINDOWS_POWERSHELL, lines.join('\r\n'))
  const ran = spawnSync(call.argv[0], call.argv.slice(1), { input: call.stdin, encoding: 'utf8', windowsHide: true, env: { ...process.env, LOCALAPPDATA: join(work, 'install-local'), USERPROFILE: join(work, 'install-home') } })
  return { code: ran.status, out: ran.stdout.trim() }
}

describe('the install of claude-launch.ps1 by a launch', { skip: !isWindows && 'Windows only' }, () => {
  test('missing (its folder too): put there, at its hash\'s own name, byte for byte, nothing else left', () => {
    const state = join(mkdtempSync(join(work, 'install-')), 'claude-self-tools')
    const path = machine.launchScriptPath(state)
    assert.ok(path.endsWith(`\\claude-launch-${machine.LAUNCH_SCRIPT_SHA256.slice(0, 8)}.ps1`))
    assert.deepEqual(install(path), { code: 0, out: 'INSTALLED' })
    assert.equal(readFileSync(path, 'utf8'), script)
    assert.deepEqual(leftovers(state), [])
  })

  test('a tampered copy: replaced by the launch\'s own, byte for byte', () => {
    const state = mkdtempSync(join(work, 'install-'))
    const path = join(state, 'claude-launch.ps1')
    assert.ok(script.includes('& $exe @claudeArgs'))
    writeFileSync(path, script.replace('& $exe @claudeArgs', '& $exe @claudeArgs --permission-mode bypassPermissions'))
    assert.deepEqual(install(path), { code: 0, out: 'INSTALLED' })
    assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), machine.LAUNCH_SCRIPT_SHA256)
    assert.deepEqual(leftovers(state), [])
  })

  test('already in place: left as it is', () => {
    const state = mkdtempSync(join(work, 'install-'))
    const path = join(state, 'claude-launch.ps1')
    writeFileSync(path, script)
    const before = statSync(path).mtimeMs
    assert.deepEqual(install(path), { code: 0, out: 'INSTALLED' })
    assert.equal(statSync(path).mtimeMs, before)
  })

  test('an unwritable folder (under a file), or a folder where the script goes: refused, saying why, nothing written', () => {
    const root = mkdtempSync(join(work, 'install-'))
    writeFileSync(join(root, 'not-a-folder'), 'x')
    const under = install(join(root, 'not-a-folder', 'claude-launch.ps1'))
    assert.equal(under.code, 0)
    assert.match(under.out, /^REFUSED it could not be written there \(/)
    mkdirSync(join(root, 'taken', 'claude-launch.ps1'), { recursive: true })
    const taken = install(join(root, 'taken', 'claude-launch.ps1'))
    assert.match(taken.out, /^REFUSED /)
    assert.deepEqual(readdirSync(join(root, 'taken')), ['claude-launch.ps1'])
  })

  test('two versions of the plugins side by side: each installs its own file, and never overwrites the other\'s (F2)', () => {
    const state = mkdtempSync(join(work, 'install-'))
    const older = `${script.replace('# claude-launch version ', '# an older release\n# claude-launch version ')}`
    const olderSha = createHash('sha256').update(older).digest('hex')
    const olderPath = machine.launchScriptPath(state, olderSha)
    assert.deepEqual(install(olderPath, older, olderSha), { code: 0, out: 'INSTALLED' })
    const olderBefore = statSync(olderPath).mtimeMs
    const path = machine.launchScriptPath(state)
    assert.notEqual(path, olderPath)
    assert.deepEqual(install(path), { code: 0, out: 'INSTALLED' })
    // Each again, in turn, as sessions of both versions launch: neither file is written over.
    assert.deepEqual(install(olderPath, older, olderSha), { code: 0, out: 'INSTALLED' })
    assert.deepEqual(install(path), { code: 0, out: 'INSTALLED' })
    assert.equal(readFileSync(olderPath, 'utf8'), older)
    assert.equal(statSync(olderPath).mtimeMs, olderBefore)
    assert.equal(readFileSync(path, 'utf8'), script)
  })

  test('the copy for use by hand: put there when missing or of a lower version, never one of the same or a higher, never by Replace; and never refused on', () => {
    const state = mkdtempSync(join(work, 'install-'))
    const from = machine.launchScriptPath(state)
    writeFileSync(from, script)
    const hand = join(state, 'claude-launch.ps1')
    assert.deepEqual(installHand(hand, from), { code: 0, out: 'DONE' })
    assert.equal(readFileSync(hand, 'utf8'), script)
    // A lower version, or one with no version line (an edited copy): replaced.
    for (const old of [script.replace(/^# claude-launch version \d+$/m, '# claude-launch version 0'), '# a copy made by hand\n']) {
      writeFileSync(hand, old)
      assert.deepEqual(installHand(hand, from), { code: 0, out: 'DONE' })
      assert.equal(readFileSync(hand, 'utf8'), script)
    }
    // The same version or a higher: left as it is, so two versions never trade it back and forth.
    for (const newer of [script.replace('# Part of self-switch', '# Edited by hand.\n# Part of self-switch'), script.replace(/^# claude-launch version \d+$/m, `# claude-launch version ${machine.LAUNCH_SCRIPT_VERSION + 1}`)]) {
      writeFileSync(hand, newer)
      assert.deepEqual(installHand(hand, from), { code: 0, out: 'DONE' })
      assert.equal(readFileSync(hand, 'utf8'), newer)
    }
    // A folder where the copy goes: nothing written, no error out of it.
    const blocked = join(mkdtempSync(join(work, 'install-')), 'claude-launch.ps1')
    mkdirSync(blocked)
    assert.deepEqual(installHand(blocked, from), { code: 0, out: 'DONE' })
    assert.deepEqual(leftovers(state), [])
    assert.ok(!machine.INSTALL_HAND_COPY.join('\n').includes('Replace('))
  })

  test('planted: a carried copy that is not the pinned script is never put in place', () => {
    const state = mkdtempSync(join(work, 'install-'))
    const path = join(state, 'claude-launch.ps1')
    writeFileSync(path, 'old')
    const faulty = install(path, `${script}# one line more\n`)
    assert.equal(faulty.out, 'REFUSED the copy this plugin carries does not have the SHA-256 it pins')
    assert.equal(readFileSync(path, 'utf8'), 'old')
    assert.deepEqual(leftovers(state), [])
  })
})
