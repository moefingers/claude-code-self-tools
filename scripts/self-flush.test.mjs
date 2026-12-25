// self-flush's two scripts, read as text: what the task runs as SYSTEM (flush-file-cache.ps1) and what the person's setup
// runs elevated (setup.ps1), held to the six rules of the issue's safety list, narrowed to this one action. A fault planted
// in a copy of a script must show up in the same checks. The scripts are never run here. Run with
// `node --test "scripts/*.test.mjs"`.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { ROOT } from './sync-shared.mjs'

const PLUGIN = join(ROOT, 'plugins', 'self-flush')
const read = (...parts) => readFileSync(join(PLUGIN, ...parts))
const flushBytes = read('script', 'flush-file-cache.ps1')
const setupBytes = read('script', 'setup.ps1')
const flush = flushBytes.toString('utf8')
const setup = setupBytes.toString('utf8')
// flush-text.ts imports nothing, so plain Node loads it.
const texts = await import(pathToFileURL(join(PLUGIN, 'hooks', 'flush-text.ts')).href)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const codeOf = text => text.split('\n').filter(line => !line.trimStart().startsWith('#')).join('\n')

test('the embedded texts and their hashes are the scripts, byte for byte, in plain ASCII with LF line ends', () => {
  assert.equal(texts.FLUSH_SCRIPT_TEXT, flush)
  assert.equal(texts.SETUP_SCRIPT_TEXT, setup)
  assert.equal(texts.FLUSH_SCRIPT_SHA256, sha256(flushBytes), 'run node scripts/embed-flush.mjs')
  assert.equal(texts.SETUP_SCRIPT_SHA256, sha256(setupBytes), 'run node scripts/embed-flush.mjs')
  for (const [name, bytes] of [['flush-file-cache.ps1', flushBytes], ['setup.ps1', setupBytes]]) {
    assert.ok(bytes.every(b => b < 128), `${name}: Windows PowerShell 5.1 reads a file without a BOM as ANSI: keep it ASCII`)
    assert.ok(!bytes.includes(13), `${name}: committed with LF line ends (.gitattributes), so the hash is of that`)
  }
})

test('the setup carries the flush script whole: its bytes in base64 and the same SHA-256, which it checks before and after the write', () => {
  const b64 = /^\$FlushBase64 = '([A-Za-z0-9+/=]+)'$/m.exec(setup)?.[1]
  const sha = /^\$FlushSha256 = '([0-9a-f]{64})'$/m.exec(setup)?.[1]
  assert.ok(b64 !== undefined && sha !== undefined, 'both lines hold values')
  assert.deepEqual(Buffer.from(b64, 'base64'), flushBytes)
  assert.equal(sha, sha256(flushBytes))
  assert.equal((codeOf(setup).match(/\$FlushSha256/g) ?? []).length, 3, 'the line, and its two uses: the carried bytes before the write, and the file read back in place')
})

const WINDOWS_POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'

/**
 * What Windows PowerShell's own parser makes of a script, which it only parses: its errors, its functions, and each command
 * it would run, with the operator before it (`Ampersand` or `Dot` for a call operator or a dot-sourcing) and its name, null
 * where the name isn't a plain word. One child, with a timeout; Windows only.
 */
function parsed(text) {
  const script =
    '$t = [Console]::In.ReadToEnd(); $e = $null; $k = $null; $ast = [System.Management.Automation.Language.Parser]::ParseInput($t, [ref]$k, [ref]$e); ' +
    '$f = @($ast.FindAll({ param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true) | ForEach-Object { $_.Name }); ' +
    '$c = @($ast.FindAll({ param($a) $a -is [System.Management.Automation.Language.CommandAst] }, $true) | ForEach-Object { [pscustomobject]@{ name = $_.GetCommandName(); op = $_.InvocationOperator.ToString(); text = $_.Extent.Text } }); ' +
    'ConvertTo-Json -Compress -Depth 4 ([pscustomobject]@{ errors = @($e).Count; functions = $f; commands = $c })'
  const done = spawnSync(WINDOWS_POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script], { input: text, encoding: 'utf8', timeout: 90_000, windowsHide: true })
  assert.equal(done.status, 0, `the parse script ended with ${done.status}: ${done.stderr}`)
  const out = JSON.parse(done.stdout)
  return { errors: out.errors, functions: [].concat(out.functions ?? []), commands: [].concat(out.commands ?? []) }
}

/** The only calls the flush script makes on a file or a process: its own log, by its literal path. */
const ALLOWED_CALLS = ['[IO.FileInfo]::new($LogPath)', '[IO.File]::ReadAllBytes($LogPath)', '[IO.File]::WriteAllBytes($LogPath, $kept)', '[IO.File]::AppendAllText($LogPath, $line + "`r`n")']

/** Every check of the flush script (what the task runs as SYSTEM), each problem found. With `parser`, PowerShell's own parser lists its commands too (Windows only). */
function flushProblems(text, parser = process.platform === 'win32') {
  const problems = []
  const need = (ok, what) => {
    if (!ok) problems.push(what)
  }
  const code = codeOf(text)
  const statements = code.split('\n').filter(line => line.trim() !== '')
  // A SYSTEM task gets the machine's PATH, where a user may be able to write, and PowerShell looks a command up on PATH before it loads its module.
  need(statements[0] === "$env:PATH = 'C:\\Windows\\System32'" && statements[1] === "$env:PSModulePath = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules'", 'rule 1: the first two statements set PATH and the module path to Windows\' own')
  need((code.match(/\$env:/gi) ?? []).length === 2, 'rule 2: no other environment variable is read or set')
  need(!/^\s*param\s*\(/im.test(code) && !/\$args\b|\$PSBoundParameters|\$input\b/.test(code), 'rule 2: it takes no input')
  need(!/\[(System\.)?Environment\]|\$PSScriptRoot|\$MyInvocation|\$PSCommandPath/.test(code), 'rule 2: it reads no other environment, and no path of its own')
  // It calls no command of PowerShell at all: .NET and Windows calls only, so no name is looked up anywhere.
  need(!/Import-Module|Add-Type|Invoke-Expression|\biex\b|Get-Content|\bRead-Host\b|Start-Process|Invoke-WebRequest|Invoke-RestMethod|\bcurl\b|\bInvoke-Command\b|\[Reflection\.Assembly\]::Load|LoadFrom|LoadFile|-EncodedCommand|Get-Counter|Get-Date|Start-Sleep|Add-Content|New-Object|Get-CimInstance|Get-Item|Get-ChildItem|Test-Path|Resolve-Path|Set-Content|Out-File|\bNew-Item\b|(^|\s)>{1,2}\s/m.test(code), 'rule 1: it loads no module, compiles nothing, starts nothing, and names no command of PowerShell')
  // The only calls on a file or a process: its own log.
  let rest = code
  for (const call of ALLOWED_CALLS) rest = rest.split(call).join('')
  need(!/\[(System\.)?(IO|Diagnostics)\./.test(rest) && !/\bProcess\b|ProcessStartInfo|\.Start\(/.test(rest), "rule 1: no call on a file or a process but its log's: one append, and the cut of an old log")
  need((code.match(/AppendAllText/g) ?? []).length === 1, 'one append to the log')
  need(text.includes("$LogPath = 'C:\\ProgramData\\MachineAdmin\\flush-file-cache.log'\n"), 'the log, at its own name')
  need(/\$stamp \+ ' flushed; available ' \+ \$before \+ ' MB -> ' \+ \(Get-AvailableMB \$native\) \+ ' MB'/.test(code) && /\$stamp \+ ' failed: ' \+ \$why/.test(code), "the log's two lines, as the first, hand-made version wrote them")
  need(text.includes('[Reflection.Emit.AssemblyBuilderAccess]::Run') && text.includes("'GlobalMemoryStatusEx'"), 'its calls, free memory among them, go through a dynamic assembly in memory')
  need(text.includes("'SeIncreaseQuotaPrivilege'") && text.includes("'SetSystemFileCacheSize'"), 'the privilege and the call that flush the cache')
  need(code.includes('$LogLimit = 262144') && code.includes('$LogKept = 131072') && /\nLimit-Log\n/.test(code), 'a log past 256 KB is cut to its last 128 KB')
  need(/function Get-AvailableMB[^]*?catch \{ return 0 \}/.test(code) && code.includes('$before = Get-AvailableMB $native'), "a reading of free memory that fails is 0 and never stops the flush")
  if (parser) {
    const p = parsed(text)
    need(p.errors === 0, 'it parses')
    for (const c of p.commands) need(c.op === 'Unknown' && c.name !== null && p.functions.includes(c.name), `a command that is no function of the script, or a call operator: ${c.text}`)
  }
  return problems
}

test('the flush script: no command of PowerShell but its own functions, no input, no file but its log (rules 1 and 2, and no command looked up on PATH)', () => {
  assert.deepEqual(flushProblems(flush), [])
})

test("PowerShell's own parser lists the flush script's commands, and each is a function of the script: none by a call operator, a dot, a path or a name PATH could answer", { skip: process.platform !== 'win32' && 'PowerShell is Windows only' }, () => {
  const p = parsed(flush)
  assert.equal(p.errors, 0)
  assert.deepEqual(p.functions.sort(), ['Add-Call', 'Get-AvailableMB', 'Invoke-Flush', 'Invoke-Native', 'Limit-Log', 'New-Native', 'Stop-Native'])
  assert.ok(p.commands.length > 10)
  for (const c of p.commands) assert.ok(c.op === 'Unknown' && p.functions.includes(c.name), `${c.op} ${c.name}: ${c.text}`)
})

/** Every check of the setup (what runs elevated), each problem found. */
function setupProblems(text) {
  const problems = []
  const need = (ok, what) => {
    if (!ok) problems.push(what)
  }
  const code = codeOf(text)
  const at = needle => code.indexOf(needle)
  // 1. Fixed code, in a folder only administrators can write, under Program Files; nothing from the plugin's folder.
  need(text.includes("$Dir = 'C:\\Program Files\\MachineAdmin'\n") && text.includes("$Script = 'C:\\Program Files\\MachineAdmin\\flush-file-cache.ps1'\n"), 'rule 1: the script goes under Program Files')
  need(!/\$PSScriptRoot|\$MyInvocation|\$PSCommandPath|\$env:|CLAUDE_PLUGIN|Copy-Item|Get-Content|Invoke-Expression|\biex\b|Invoke-WebRequest|Start-BitsTransfer|WriteAllBytes/.test(code), 'rule 1: it reads nothing from the plugin folder or the environment, fetches nothing, and writes no file in place')
  need(code.includes('$bytes = [Convert]::FromBase64String($FlushBase64)\n') && code.includes('Write-NewFile $Script $bytes\n'), 'rule 1: what it writes is the bytes it carries, as a new file')
  need(code.includes('if ([IO.File]::Exists($Script)) { [IO.File]::Delete($Script) }\nWrite-NewFile $Script $bytes\n'), 'an old script is deleted first, never written over')
  need(code.includes('[IO.FileMode]::CreateNew'), 'a new file is created new, or not at all')
  need(!/Invoke-Icacls \$(Script|Log|entry)\b/.test(code) && !/setowner|\/reset/.test(code), 'no file that was not made here has its rights changed: only the two folders')
  // 2. The input is one SID, checked for its shape, and the elevation.
  need(/^param\(\[Parameter\(Mandatory = \$true\)\]\[string\]\$UserSid\)$/m.test(text) && (code.match(/^\s*param\s*\(/gm) ?? []).length === 1, 'rule 2: its one input is the SID')
  need(code.includes("if ($UserSid -cnotmatch '^(S-1-5-21(-\\d{1,10}){4}|S-1-12-1(-\\d{1,10}){4})\\z') { Stop-Setup 4"), "rule 2: the SID is checked against an account's SID shape, never a well-known one")
  need(code.includes("if ([Environment]::GetFolderPath([Environment+SpecialFolder]::Windows) -ine 'C:\\Windows') { Stop-Setup 13"), 'every literal path is under C:\\Windows: refused where Windows is elsewhere')
  need(code.includes('IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Stop-Setup 5'), 'it refuses to run without administrator rights')
  // 3. The task: SYSTEM, Windows PowerShell by its full path, -NoProfile.
  need(code.includes("$Shell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'") && code.includes('New-ScheduledTaskAction -Execute $Shell -Argument $TaskArguments'), 'rule 3: Windows PowerShell by its full path')
  need(code.includes("$TaskArguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"C:\\Program Files\\MachineAdmin\\flush-file-cache.ps1\"'"), 'rule 3: -NoProfile, and that one script, with no other argument')
  need(code.includes("New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest"), 'rule 3: as SYSTEM, with the highest privileges')
  need(!/-UserId \$|-User\b|-Password|Interactive -RunLevel/.test(code), 'rule 3: never as the person')
  // 4. The task's descriptor: owner Administrators, the person may read and start it; read back.
  need(code.includes("('O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;' + $UserSid + ')'), 0)") && code.includes("('O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GR;;;' + $UserSid + ')'), 0)"), "rule 4: the task's and its folder's descriptors, each with its owner")
  need(/GetFolder\('\\MachineAdmin'\)\.GetTask\('FlushFileCache'\)\.SetSecurityDescriptor/.test(code), 'rule 4: set on this task')
  need(/\nAssert-Task\nAssert-Descriptor /.test(code) && code.includes("-ceq 'HighestAvailable'") && code.includes('-ceq $TaskArguments') && code.includes("-ieq $Shell"), "rule 3 and 4: the task's action and principal are read back too")
  need(code.includes("Assert-Descriptor $service.GetFolder('\\MachineAdmin').GetTask('FlushFileCache').GetSecurityDescriptor(5) ") && code.includes("Assert-Descriptor $service.GetFolder('\\MachineAdmin').GetSecurityDescriptor(5) "), "rule 4: owner and rights read back after, for the task and its folder")
  need(code.includes('elseif ($sid -ceq $UserSid -and ($mask -band $WriteBits) -eq 0) { $personRights = $personRights -bor $mask }') && code.includes('if ($ace.AceType -ne [Security.AccessControl.AceType]::AccessAllowed) { $isOk = $false }') && code.includes('Stop-Setup 12'), "rule 4: the person holds some right and none that writes; no deny; nobody else")
  need(code.includes("[Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD'))") && !/-ComObject/.test(code), 'the scheduler object by its class id, not by name')
  // The task's own folder and the task: not owned by another account, before anything is changed.
  need(code.includes('$taskFolder.GetSecurityDescriptor(1)') && code.includes('$task.GetSecurityDescriptor(1)') && code.includes('Stop-Setup 11'), "the task folder's and the task's owner are read before anything is changed")
  // 5. The folders: made with their final rights in one step and read back exactly; one that is there is closed or refused.
  need(code.includes('Protect-Folder $LogDir') && code.includes("$LogDir = 'C:\\ProgramData\\MachineAdmin'"), "rule 5: the log's folder is protected like the script's")
  need(code.includes("$FolderSddl = 'O:BAG:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)'"), 'the folders: owner Administrators; SYSTEM and Administrators in full control, Users read and run; protected')
  const protect = code.slice(at('function Protect-Folder'), at('Protect-Folder $Dir\n'))
  need(protect.includes('[IO.Directory]::CreateDirectory($folder, $security)\n    Assert-Exact $folder\n    Assert-Plain $folder') && !/CreateDirectory\(\$folder\)/.test(code), 'a folder that is not there is made with its final rights in one step, and read back exactly')
  need(/Assert-Plain \$folder\n    Assert-Closed \$folder\n    Invoke-Icacls/.test(protect), 'a folder that is there is refused unless it is no link and closed, before any right is changed')
  need(/\/remove:g[^\n]*\n    Assert-Plain \$folder\n    Assert-Closed \$folder\n/.test(protect), 'and looked at again after')
  need(code.includes('$security.AreAccessRulesProtected') && code.includes('GetOwner([Security.Principal.SecurityIdentifier]).Value') && code.includes('Stop-Setup 8'), 'exactness: owner, protection and the entries')
  need(code.includes("-cne 'S-1-5-32-544' -and") === false && code.includes('function Test-Administrators') && code.includes('$WriteBits = 0x530D0156'), 'the owner is Administrators or SYSTEM, and the write rights are counted')
  need(code.includes("'*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX'") && code.includes('/inheritance:r') && code.includes("/remove:g ('*' + $UserSid)"), "rule 5: SYSTEM and Administrators in full control, Users read, the person's own entry removed, nothing inherited")
  need(/ReparsePoint/.test(code) && /\[IO\.Directory\]::Exists\(\$entry\)/.test(code), 'a link or a folder inside is refused')
  need(!/\/T\b/.test(code), 'icacls never recurses (/T)')
  need((code.match(/Invoke-Icacls \$[A-Za-z]+ \/L /g) ?? []).length === (code.match(/Invoke-Icacls \$[A-Za-z]+ /g) ?? []).length, 'icacls always on a link itself (/L), never through it')
  need(code.includes("$Icacls = 'C:\\Windows\\System32\\icacls.exe'"), 'icacls by its full path')
  // The log: its last 256 KB, only lines of its own shape, in a new file.
  need(code.includes('262144') && code.includes('$_ -cmatch $LogLine') && code.includes('Write-NewFile $Log '), "the log's own lines are kept in a new file")
  // Each refusal has its own exit code, and the plugin has words for each.
  const codes = [...new Set([...code.matchAll(/Stop-Setup (\d+) /g)].map(m => Number(m[1])))].sort((a, b) => a - b)
  need(codes.join() === '4,5,6,7,8,9,10,11,12,13', `the refusals' exit codes: ${codes.join()}`)
  // Order: the task's owner, the folders, the script, its hash again in place, the task, its descriptor, the read back.
  const order = ['$taskFolder.GetSecurityDescriptor(1)', 'Protect-Folder $Dir\n', 'Write-NewFile $Script $bytes\n', 'ReadAllBytes($Script)', 'Register-ScheduledTask', ".SetSecurityDescriptor(('O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX", "Assert-Descriptor $service"]
  const places = order.map(needle => code.indexOf(needle))
  need(places.every(p => p > 0) && places.every((p, i) => i === 0 || p > places[i - 1]), "the task's owner first, then the folders and their rights, then the script, its hash again in place, the task, its descriptor, the read back")
  need(at('Protect-Folder $Dir\n') > 0 && at('Protect-Folder $Dir\n') < at('Protect-Folder $LogDir\n'), 'the program files folder, then the log folder')
  return problems
}

test("the setup: fixed code, one input, SYSTEM by the interpreter's full path with -NoProfile, the descriptors with their owners, the folders made closed or refused, no link followed, no foreign file touched, the order (rules 1 to 5)", () => {
  assert.deepEqual(setupProblems(setup), [])
})

test("the plugin has words for every exit code the setup ends with, and for the command line's own (3) and any other error (1)", async () => {
  const lib = await import(pathToFileURL(join(PLUGIN, 'hooks', 'flush.ts')).href)
  const codes = [...new Set([...codeOf(setup).matchAll(/Stop-Setup (\d+) /g)].map(m => Number(m[1])))]
  assert.deepEqual(Object.keys(lib.REFUSALS).map(Number).sort((a, b) => a - b), [1, 3, ...codes].sort((a, b) => a - b))
  assert.ok(lib.bootstrap('C:\\x\\setup.ps1', 'a'.repeat(64), 'S-1-5-21-1-2-3-1001').includes('exit 3 }'), "the command line's own check ends with exit code 3")
})

test('a fault planted in a copy of a script shows in the same checks', () => {
  const faults = [
    ['setup: the task as the person', 'setup', "-UserId 'SYSTEM'", '-UserId $UserSid'],
    ['setup: no -NoProfile', 'setup', '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File', '-NonInteractive -ExecutionPolicy Bypass -File'],
    ['setup: pwsh 7 in place of Windows PowerShell', 'setup', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'],
    ['setup: the person may change the task', 'setup', "(A;;GRGX;;;' + $UserSid", "(A;;GA;;;' + $UserSid"],
    ['setup: a descriptor with no owner', 'setup', "('O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;'", "('D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;'"],
    ['setup: the descriptor not read back', 'setup', "Assert-Descriptor $service.GetFolder('\\MachineAdmin').GetTask('FlushFileCache').GetSecurityDescriptor(5) 'the task'\n", ''],
    ['setup: the person may write in the task', 'setup', '($mask -band $WriteBits) -eq 0) { $person', '($mask -band $WriteBits) -ge 0) { $person'],
    ['setup: the scheduler by name', 'setup', "[Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD'))", 'New-Object -ComObject Schedule.Service'],
    ['setup: the task folder\'s owner not read', 'setup', '$owners = @(Get-SddlOwner $taskFolder.GetSecurityDescriptor(1))', '$owners = @()'],
    ['setup: icacls through a link (/T)', 'setup', 'Invoke-Icacls $folder /L /remove:g', 'Invoke-Icacls $folder /L /T /remove:g'],
    ['setup: icacls not on the link itself', 'setup', 'Invoke-Icacls $folder /L /inheritance:r', 'Invoke-Icacls $folder /inheritance:r'],
    ['setup: rights changed on a file that is not ours', 'setup', 'Write-NewFile $Script $bytes\n', 'Write-NewFile $Script $bytes\nInvoke-Icacls $Script /L /reset /C /Q\n'],
    ['setup: a folder made with ProgramData\'s own rights', 'setup', '[IO.Directory]::CreateDirectory($folder, $security)', '[IO.Directory]::CreateDirectory($folder)'],
    ['setup: a new folder not read back', 'setup', '    Assert-Exact $folder\n    Assert-Plain $folder', '    Assert-Plain $folder'],
    ['setup: a folder that is there not checked as closed', 'setup', '    Assert-Closed $folder\n    # Nobody', '    # Nobody'],
    ['setup: the script written over the old one', 'setup', 'if ([IO.File]::Exists($Script)) { [IO.File]::Delete($Script) }\n', ''],
    ['setup: the script written in place', 'setup', 'Write-NewFile $Script $bytes\n', '[IO.File]::WriteAllBytes($Script, $bytes)\n'],
    ['setup: the task before the script', 'setup', '# 2. The script: new, checked before and after; the log\'s own lines kept in a new file.', 'Register-ScheduledTask -TaskPath x\n# 2. The script'],
    ['setup: the script copied from the plugin folder', 'setup', 'Write-NewFile $Script $bytes\n', 'Copy-Item "$PSScriptRoot\\flush-file-cache.ps1" $Script\n'],
    ['setup: the log folder left to its owner', 'setup', 'Protect-Folder $LogDir\n', ''],
    ['setup: two refusals under one exit code', 'setup', 'Stop-Setup 8 (', 'Stop-Setup 7 ('],
    ['setup: another input', 'setup', 'param([Parameter(Mandatory = $true)][string]$UserSid)', 'param([Parameter(Mandatory = $true)][string]$UserSid, [string]$Extra)'],
    ['setup: an SID of any shape', 'setup', "'^(S-1-5-21(-\\d{1,10}){4}|S-1-12-1(-\\d{1,10}){4})\\z'", "'^S-1-\\d{1,2}(-\\d{1,10}){1,15}\\z'"],
    ['setup: no check that Windows is in C:\\Windows', 'setup', 'if ([Environment]::GetFolderPath([Environment+SpecialFolder]::Windows) -ine \'C:\\Windows\') { Stop-Setup 13', 'if ($false) { Stop-Setup 13'],
    ['setup: the task\'s action and principal not read back', 'setup', '\nAssert-Task\n', '\n'],
    // The flush script: its first two statements (PATH and the module path), and faults planted in it (a call operator on a path, a dot-sourced script, a process started, another file written, a command by a bare name), each of which must fail a check.
    ['flush: PATH not set first', 'flush', "$env:PATH = 'C:\\Windows\\System32'\n", ''],
    ['flush: the module path not set second', 'flush', "$env:PSModulePath = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules'\n", ''],
    ['flush: another environment variable', 'flush', "$ErrorActionPreference = 'Stop'\n", "$ErrorActionPreference = 'Stop'\n$env:TEMP = 'C:\\x'\n"],
    ['flush: a script run by a call operator and a path', 'flush', "$ErrorActionPreference = 'Stop'\n", "$ErrorActionPreference = 'Stop'\n& 'C:\\Users\\Public\\x.ps1'\n", true],
    ['flush: the same, dot-sourced', 'flush', "$ErrorActionPreference = 'Stop'\n", "$ErrorActionPreference = 'Stop'\n. 'C:\\Users\\Public\\x.ps1'\n", true],
    ['flush: a process started', 'flush', "$ErrorActionPreference = 'Stop'\n", "$ErrorActionPreference = 'Stop'\n[Diagnostics.Process]::Start('C:\\Users\\Public\\x.exe')\n"],
    ['flush: another file written', 'flush', "$ErrorActionPreference = 'Stop'\n", "$ErrorActionPreference = 'Stop'\n[IO.File]::WriteAllText('C:\\Users\\Public\\x.txt', 'x')\n"],
    ['flush: a command by a bare name', 'flush', "$ErrorActionPreference = 'Stop'\n", "$ErrorActionPreference = 'Stop'\nGet-Date | Out-Null\n", true],
    ['flush: a command by a bare name PATH could answer, not on the list of names', 'flush', "$ErrorActionPreference = 'Stop'\n", "$ErrorActionPreference = 'Stop'\nHostname | Out-Null\n", true],
    ['flush: an argument', 'flush', "$ErrorActionPreference = 'Stop'\n", "param([string]$Log)\n$ErrorActionPreference = 'Stop'\n"],
    ['flush: compiles', 'flush', 'function New-Native {', 'function New-Native {\n  Add-Type -TypeDefinition $x'],
    ['flush: reads a file', 'flush', 'function Limit-Log {', 'function Limit-Log {\n  [IO.File]::ReadAllText(\'C:\\x\')'],
    ['flush: a log that grows for ever', 'flush', '\nLimit-Log\n', '\n'],
    ['flush: free memory read by a counter', 'flush', "$before = Get-AvailableMB $native", "$before = [int](Get-Counter '\\Memory\\Available MBytes').CounterSamples[0].CookedValue"],
  ]
  const baseline = { setup: setupProblems(setup), flush: flushProblems(flush) }
  for (const [name, which, from, to, needsParser] of faults) {
    if (needsParser === true && process.platform !== 'win32') continue
    const text = which === 'setup' ? setup : flush
    assert.equal(text.split(from).length - 1 >= 1, true, `${name}: the planted text is in the script once at least`)
    const planted = text.replace(from, () => to)
    assert.notEqual(planted, text, `${name}: changed nothing`)
    // Only a problem the unchanged script doesn't have counts: one that is always there would hide a check that caught nothing.
    const known = which === 'setup' ? baseline.setup : baseline.flush
    const found = (which === 'setup' ? setupProblems(planted) : flushProblems(planted)).filter(problem => !known.includes(problem))
    assert.ok(found.length > 0, `${name}: no check of its own failed`)
  }
})

test('rule 6: the plugin itself changes nothing the task runs: its code starts the task and reads, and writes only the setup file, which carries a hash', () => {
  const register = readFileSync(join(PLUGIN, 'hooks', 'register.ts'), 'utf8')
  const lib = readFileSync(join(PLUGIN, 'hooks', 'flush.ts'), 'utf8')
  const writes = register.match(/\$\.fs\.(write|remove|rename|copy)\(/g) ?? []
  assert.deepEqual(writes, ['$.fs.write('], 'one write')
  assert.ok(register.includes('await $.fs.write(setupPath, SETUP_SCRIPT_TEXT)'), 'the setup file, from the shipped text')
  assert.ok(!/Register-ScheduledTask|icacls/i.test(register), 'no task is made, and no right is changed, from the plugin')
  // The undo lines the plugin prints for the person (UNDO) are left out: one of them is a /delete for an administrator's own terminal.
  const withoutUndo = lib.replace(/export const UNDO = \[[^]*?\] as const/, '')
  assert.notEqual(withoutUndo, lib, 'the printed undo list was found')
  assert.ok(!/\/(create|change|delete)\b/i.test(register + withoutUndo), 'schtasks only queries and runs')
  // The query is the command's own; the start is inside the wait's one script (flush.ts START_AND_WAIT_SCRIPT). Both by name, alone.
  assert.ok(register.includes("[SCHTASKS, '/query', '/tn', TASK]"), 'the task is queried by name, alone')
  assert.ok(lib.includes("$started = & '${SCHTASKS}' /run /tn '${TASK}' 2>&1"), 'the task is started by name, alone, in the wait\'s script')
})

// The wait script itself, run by Windows PowerShell with a stand-in for Task Scheduler, the start, the clock's sleep and the
// log: no task is asked about or started. A scene says the task's state after each poll, and what it writes then.
const RUN_AT = '2026-12-01 12:00:00Z'
const OLD_LINE = '2026-12-01 09:00:00Z flushed; available 100 MB -> 200 MB'
const NEW_LINE = '2026-12-01 12:04:00Z flushed; available 6144 MB -> 10650 MB'

/** The wait script with its three outside parts swapped for the scene's, each found exactly once. */
function staged(lib, { polls, seconds = 600, since, log, scene }) {
  let script = lib.waitScript({ polls, seconds, since })
  const swap = (from, to) => {
    assert.equal(script.split(from).length, 2, `once in the wait script: ${from}`)
    script = script.replace(from, () => to)
  }
  swap(`$log = '${lib.LOG_PATH}'`, `$log = '${log.replace(/'/g, "''")}'`)
  swap("try { $service = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD')); $service.Connect() } catch { }", '$service = New-Service')
  swap(`$started = & '${lib.SCHTASKS}' /run /tn '${lib.TASK}' 2>&1`, '$started = Start-Stand')
  assert.ok(!script.includes('schtasks') && !script.includes('CLSID'), 'nothing left that reaches the scheduler')
  return [
    '$script:tick = 0',
    '$script:isStarted = $false',
    "$runAt = [DateTime]::new(2026, 12, 1, 12, 0, 0, [DateTimeKind]::Utc).ToLocalTime()",
    '$oldAt = $runAt.AddHours(-3)',
    `function Write-Line([string]$line) { [IO.File]::AppendAllText('${log.replace(/'/g, "''")}', $line + [Environment]::NewLine) }`,
    'function Start-Sleep { param([int]$Milliseconds) $script:tick++ }',
    "function Start-Stand { $script:isStarted = $true; $global:LASTEXITCODE = 0; [Console]::Error.WriteLine('started') }",
    `function Get-Scene([int]$tick) { ${scene} }`,
    'function New-Service {',
    '  $folder = New-Object psobject',
    '  $folder | Add-Member -MemberType ScriptMethod -Name GetTask -Value { param($name) return [pscustomobject](Get-Scene $script:tick) }',
    '  $service = New-Object psobject -Property @{ folder = $folder }',
    '  $service | Add-Member -MemberType ScriptMethod -Name GetFolder -Value { param($path) return $this.folder }',
    '  return $service',
    '}',
    script,
  ].join('\n')
}

const ready = (run, result = 0) => `@{ State = 3; LastRunTime = ${run}; LastTaskResult = ${result} }`
const running = '@{ State = 4; LastRunTime = $runAt; LastTaskResult = 267009 }'

// What a scene writes to standard error, where a throw would be caught by the wait script and never seen.
const MARK = "[Console]::Error.WriteLine('past its end')"
const UNREAD = "[Console]::Error.WriteLine('unread'); throw 'unreadable'"

const SCENES = [
  { name: 'a run that takes longer than a minute is waited for while it runs', polls: 240, scene: `if (-not $script:isStarted) { return ${ready('$oldAt')} }; if ($tick -lt 120) { return ${running} }; if ($tick -eq 120) { Write-Line '${NEW_LINE}'; $script:tick++ }; return ${ready('$runAt')}`, exit: 0, out: NEW_LINE, starts: true },
  { name: 'still running when the polls end: its start time', polls: 30, scene: `if (-not $script:isStarted) { return ${ready('$oldAt')} }; return ${running}`, exit: 5, out: /^\{"since":"2026-12-01 12:00:00Z","at":"\d\d:\d\d"\}$/, starts: true },
  { name: 'a task already running is joined, not started', polls: 30, scene: `if ($tick -lt 3) { return ${running} }; if ($tick -eq 3) { Write-Line '${NEW_LINE}'; $script:tick++ }; return ${ready('$runAt')}`, exit: 0, out: NEW_LINE, starts: false },
  { name: 'a joined run whose line is there already', polls: 30, log: NEW_LINE, scene: `if ($tick -lt 3) { return ${running} }; return ${ready('$runAt')}`, exit: 0, out: NEW_LINE, starts: false },
  { name: 'a run asked for that has finished: its line, at once', polls: 30, since: RUN_AT, log: NEW_LINE, scene: `if ($tick -gt 1) { ${MARK} }; return ${ready('$runAt')}`, exit: 0, out: NEW_LINE, starts: false },
  { name: "a run asked for that was ended with no line, an earlier run's line left", polls: 240, since: RUN_AT, scene: `return ${ready('$runAt', 267014)}`, exit: 6, starts: false },
  { name: 'a started run that Windows ends', polls: 240, scene: `if (-not $script:isStarted) { return ${ready('$oldAt')} }; if ($tick -lt 5) { return ${running} }; return ${ready('$runAt', 267014)}`, exit: 6, starts: true },
  { name: "an old run's cut-off result says nothing of a task that never moved", polls: 240, scene: `if ($tick -gt 30) { ${MARK} }; return ${ready('$oldAt', 267014)}`, exit: 3, starts: true },
  { name: 'a task that is not running and writes no line ends the wait after a minute', polls: 240, scene: `if ($tick -gt 30) { ${MARK} }; return ${ready('$oldAt')}`, exit: 3, starts: true },
  // A throw in a scene is a read of the task that fails: each says so on standard error.
  { name: 'four reads in a row that fail say nothing of the run', polls: 240, scene: `if (-not $script:isStarted) { return ${ready('$oldAt')} }; if ($tick -ge 3 -and $tick -le 6) { ${UNREAD} }; if ($tick -lt 10) { return ${running} }; if ($tick -eq 10) { Write-Line '${NEW_LINE}'; $script:tick++ }; return ${ready('$runAt')}`, exit: 0, out: NEW_LINE, starts: true, unread: 4 },
  { name: 'five reads in a row that fail end the wait', polls: 240, scene: `if (-not $script:isStarted) { return ${ready('$oldAt')} }; if ($tick -gt 7) { ${MARK} }; if ($tick -ge 3) { ${UNREAD} }; return ${running}`, exit: 3, starts: true, unread: 5 },
  { name: 'a task never read is watched through the log, and its line is found', polls: 240, scene: `if ($tick -eq 10) { Write-Line '${NEW_LINE}'; $script:tick++ }; ${UNREAD}`, exit: 0, out: NEW_LINE, starts: true, unread: 11 },
  { name: 'a task never read ends the wait after a minute', polls: 240, scene: `if ($tick -gt 30) { ${MARK} }; ${UNREAD}`, exit: 3, starts: true, unread: 31 },
  { name: 'the clock ends the wait before its polls do', polls: 240, seconds: 1, scene: `if ($tick -gt 20) { ${MARK} }; [Threading.Thread]::Sleep(300); if (-not $script:isStarted) { return ${ready('$oldAt')} }; return ${running}`, exit: 5, starts: true },
]

test('the wait script, run with a stand-in scheduler: it waits while the task runs, joins a run, says one still runs or was cut off', { skip: process.platform !== 'win32' && 'PowerShell is Windows only' }, async t => {
  const lib = await import(pathToFileURL(join(PLUGIN, 'hooks', 'flush.ts')).href)
  const folder = mkdtempSync(join(tmpdir(), 'flush-wait-'))
  try {
    for (const [index, scene] of SCENES.entries()) {
      await t.test(scene.name, () => {
        const log = join(folder, `${index}.log`)
        writeFileSync(log, `${OLD_LINE}\r\n${scene.log === undefined ? '' : `${scene.log}\r\n`}`)
        const call = lib.powershellCall(staged(lib, { ...scene, log }))
        const done = spawnSync(call.argv[0], call.argv.slice(1), { input: call.stdin, encoding: 'utf8', timeout: 90_000, windowsHide: true })
        assert.equal(done.status, scene.exit, `${done.stdout}${done.stderr}`)
        if (typeof scene.out === 'string') assert.equal(done.stdout.trim(), scene.out)
        else if (scene.out !== undefined) assert.match(done.stdout.trim(), scene.out)
        assert.equal(done.stderr.includes('started'), scene.starts, `started: ${done.stderr}`)
        assert.ok(!done.stderr.includes('past its end'), `the wait went on past where the scene ends it: ${done.stderr}`)
        assert.equal(done.stderr.split(/\r?\n/).filter(line => line === 'unread').length, scene.unread ?? 0, `reads that failed: ${done.stderr}`)
      })
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test("the setup gives the task 15 minutes, and the check doesn't read the limit, so a setup made with 5 minutes stays as made", async () => {
  const lib = await import(pathToFileURL(join(PLUGIN, 'hooks', 'flush.ts')).href)
  assert.ok(codeOf(setup).includes('-ExecutionTimeLimit (New-TimeSpan -Minutes 15) '))
  assert.ok(!/ExecutionTimeLimit/.test(lib.CHECK_SCRIPT))
  // The command waits past the task's limit: its processes' polls, in minutes.
  assert.ok((lib.COMMAND_LEGS * lib.LEG_POLLS * lib.POLL_MS) / 60_000 > 15)
  assert.ok(lib.COMMAND_LEGS * lib.LEG_SECONDS > 15 * 60)
  assert.ok(lib.LEG_POLLS * lib.POLL_MS < lib.LEG_TIMEOUT_MS && lib.LEG_TIMEOUT_MS <= 600_000, 'each process ends by itself, within what the engine gives')
  // By the clock too, well before the process is cut off: a poll takes longer than its sleep.
  assert.ok((lib.LEG_SECONDS + 60) * 1000 <= lib.LEG_TIMEOUT_MS && (lib.TOOL_SECONDS + 20) * 1000 <= lib.WAIT_TIMEOUT_MS)
  assert.ok(lib.START_AND_WAIT_SCRIPT.includes(`if ($watch.Elapsed.TotalSeconds -ge ${lib.TOOL_SECONDS}) { break }`))
})

test('the README\'s blocks by hand: each stops at a failure, the script keeps no right of the person\'s, and the two extra blocks', () => {
  const readme = read('README.md').toString('utf8').replace(/\r/g, '')
  const start = readme.indexOf('### By hand, where the setup is blocked')
  const section = readme.slice(start, readme.indexOf('\n### ', start + 1))
  const blocks = [...section.matchAll(/^ *```powershell\n([^]*?)^ *```/gm)].map(found => found[1].split('\n').map(line => line.trim()).filter(line => line !== ''))
  // The first reads the person's SID and changes nothing; every other one is one block that stops at its first failure.
  assert.equal(blocks.length, 7)
  for (const [index, lines] of blocks.slice(1).entries()) {
    assert.deepEqual([lines[0], lines[1], lines[2], lines.at(-1)], ['& {', "$ErrorActionPreference = 'Stop'", "$env:PSModulePath = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules'", '}'], `block ${index + 2}`)
    assert.equal(lines.at(-2), "'True'", `block ${index + 2} ends with True`)
    for (const [at, line] of lines.entries()) if (line.includes('icacls.exe')) assert.match(lines[at + 1], /^if \(\$LASTEXITCODE -ne 0\) \{ throw /, line)
  }
  const [, clean, script, log, task, longer, redo] = blocks.map(lines => lines.join('\n'))
  assert.ok(clean.includes("-contains 'MachineAdmin') { throw"), 'no Task Scheduler folder')
  // Owner first: what CREATOR OWNER becomes on the reset is the file's owner.
  const steps = ['Copy-Item -LiteralPath $Source -Destination $Script', "icacls.exe $Script /setowner '*S-1-5-32-544'", 'icacls.exe $Script /reset'].map(step => script.indexOf(step))
  assert.ok(steps.every((at, index) => at >= 0 && (index === 0 || at > steps[index - 1])), `copy, owner, reset: ${steps}`)
  assert.ok(!/Move-Item/.test(section))
  assert.ok(log.includes("throw 'The log folder is already there: stop.'") && log.indexOf('throw \'The log folder is already') < log.indexOf('CreateDirectory'))
  assert.ok(log.includes('if ($found -cne (& $read $security)) { throw'), 'the log folder is read back')
  assert.ok(task.includes("$UserSid -notmatch '^S-1-(5-21|12-1)(-\\d+){4}\\z'"))
  // The 15 minutes alone: no action, principal or registration, and both descriptors again with the setup's values.
  assert.ok(longer.includes("$task.Settings.ExecutionTimeLimit = 'PT15M'") && !/Register-ScheduledTask|New-ScheduledTask|-Action|-Principal/.test(longer))
  for (const found of setup.matchAll(/SetSecurityDescriptor\(\((.*)\), 0\)$/gm)) assert.ok(longer.includes(found[1]), found[1])
  assert.ok(redo.includes('[IO.Directory]::Delete($path)') && !/-Recurse/.test(redo), 'only an empty folder is deleted')
})

test('the README\'s steps by hand carry setup.ps1\'s own values, its approval first', () => {
  const readme = read('README.md').toString('utf8').replace(/\r/g, '')
  const start = readme.indexOf('### By hand, where the setup is blocked')
  assert.ok(start > readme.indexOf('### On a company-managed PC') && start > 0, "after today's advice")
  const section = readme.slice(start, readme.indexOf('\n### ', start + 1))
  assert.ok(section.split('\n').filter(line => line.trim() !== '')[1].startsWith('**Only with the approval of whoever manages this PC'), 'the approval is its first line')
  assert.ok(/If a step is blocked, stop there/.test(section))
  const value = name => new RegExp(`^\\$${name} = '(.*)'$`, 'm').exec(setup)[1]
  for (const name of ['Dir', 'LogDir', 'Script', 'Shell', 'TaskArguments', 'FolderSddl', 'FlushSha256']) assert.ok(section.includes(`'${value(name)}'`), `$${name}`)
  // The task's settings and description, and the two descriptors, as the setup's own lines write them.
  const settings = /New-ScheduledTaskSettingsSet .*$/m.exec(setup)[0]
  const principal = /New-ScheduledTaskPrincipal .*$/m.exec(setup)[0]
  const description = /-Description '[^']*'/.exec(setup)[0]
  for (const text of [settings, principal, description]) assert.ok(section.includes(text), text)
  const descriptors = [...setup.matchAll(/SetSecurityDescriptor\(\((.*)\), 0\)$/gm)].map(found => found[1])
  assert.equal(descriptors.length, 2)
  for (const text of descriptors) assert.ok(section.includes(text), text)
  // The scheduler object, by the class id the setup uses, and the log folder made with its rights in one step.
  for (const found of [/GetTypeFromCLSID\('[^']+'\)/.exec(setup)[0], '[IO.Directory]::CreateDirectory($LogDir, $security)', 'SetSecurityDescriptorSddlForm']) assert.ok(section.includes(found), found)
})

/**
 * What would let a block by hand go on past a failed command. A command that is a module's function (every ScheduledTasks
 * one, and Windows PowerShell's Get-FileHash) doesn't see a block's own $ErrorActionPreference: each call says Stop itself.
 */
function stopProblems(section) {
  const found = []
  for (const line of section.split('\n')) {
    const calls = (line.match(/\b(?:[A-Z][a-z]+-ScheduledTask[A-Za-z]*|Get-FileHash) -/g) ?? []).length
    const stops = (line.match(/ -ErrorAction Stop\b/g) ?? []).length
    if (calls > stops) found.push(`no -ErrorAction Stop: ${line.trim()}`)
  }
  return found
}

/** What the 15-minute block lacks to end with True only on a task that reads back with the limit, its descriptors set. */
function readBackProblems(section) {
  const block = section.slice(section.indexOf('#### To give the task 15 minutes, by hand'), section.indexOf('#### To redo a setup made by hand'))
  const at = text => block.indexOf(text)
  const back = at("-ErrorAction Stop).Settings.ExecutionTimeLimit -cne 'PT15M') { throw ")
  const order = [at('Set-ScheduledTask -InputObject $task'), back, at("\n  'True'")]
  const found = order.every((where, index) => where >= 0 && (index === 0 || where > order[index - 1])) ? [] : [`the limit is not read back between Set-ScheduledTask and True: ${order}`]
  if (back >= 0 && block.lastIndexOf('SetSecurityDescriptor') > at("\n  'True'")) found.push('True comes before a descriptor is set')
  return found
}

test('the README\'s blocks by hand stop at a ScheduledTasks command that fails, and the 15 minutes are read back', () => {
  const readme = read('README.md').toString('utf8').replace(/\r/g, '')
  const start = readme.indexOf('### By hand, where the setup is blocked')
  const section = readme.slice(start, readme.indexOf('\n### ', start + 1))
  assert.ok((section.match(/-ScheduledTask[A-Za-z]* -/g) ?? []).length >= 7, 'the calls are found at all')
  assert.deepEqual(stopProblems(section), [])
  assert.deepEqual(readBackProblems(section), [])
  // Each fails with its fix taken out.
  const calls = section.split('\n').filter(line => /-ScheduledTask[A-Za-z]* -|Get-FileHash -/.test(line))
  for (const line of calls) assert.equal(stopProblems(section.replace(line, () => line.replace(' -ErrorAction Stop', ''))).length, 1, line)
  const back = section.split('\n').find(line => line.includes('.Settings.ExecutionTimeLimit -cne'))
  assert.equal(readBackProblems(section.replace(back, () => '')).length, 1)
})

test('Windows only: the platform is asked first, and the commands and the tool are registered after it, only on Windows', () => {
  const register = readFileSync(join(PLUGIN, 'hooks', 'register.ts'), 'utf8')
  const start = register.slice(register.indexOf("on('session.start'"))
  assert.ok(start.indexOf('isWindows($)') > 0 && start.indexOf('isWindows($)') < start.indexOf('$.command.register'), 'the platform before the first command')
  assert.ok(start.indexOf('isWindows($)') < start.indexOf('$.tool.register'), 'and before the tool')
  assert.equal((register.match(/\$\.command\.register\(/g) ?? []).length, 2)
  // Each function that starts a process asks again.
  for (const name of ['flushCommand', 'setupCommand', 'flushTool']) {
    const body = register.slice(register.indexOf(`async function ${name}(`))
    assert.ok(body.slice(0, body.indexOf('\n}')).includes('if (!(await isWindows($)))'), `${name} asks the platform first`)
  }
  assert.ok(register.includes("(platform === undefined || platform === 'unknown') && (await env(() => $.env.get('OS'))) === 'Windows_NT'"), 'hosted, WSL and unknown count as not Windows')
})

test('the words: "Windows only." first in the manifest, the marketplace entry, the root README row and the plugin README', () => {
  const manifest = JSON.parse(read('.claude-plugin', 'plugin.json').toString('utf8'))
  assert.ok(manifest.description.startsWith('Windows only. '))
  const marketplace = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'))
  const entry = marketplace.plugins.find(p => p.name === 'self-flush')
  assert.ok(entry?.description.startsWith('Windows only. '))
  assert.equal(entry.source, './plugins/self-flush')
  const row = readFileSync(join(ROOT, 'README.md'), 'utf8').split('\n').find(line => line.startsWith('| [self-flush]'))
  assert.ok(row?.split('|')[3]?.trim().startsWith('Windows only. '), 'the root README row')
  assert.ok(read('README.md').toString('utf8').startsWith('Windows only.'), "the plugin's README, first words")
})
