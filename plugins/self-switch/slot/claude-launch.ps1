# claude-launch.ps1: starts Claude Code as a top-level session. The one script in
# claude-code-self-tools that runs claude: every launch (a restart's or a switch's window, the
# coordinator's go, a steward's launch, a slot runner's every start, and you by hand) comes through it.
# claude-launch version 21
#
# Part of self-switch (claude-code-self-tools, plugins/self-switch/slot/claude-launch.ps1). Nobody
# copies it: a launch that opens a window puts the copy it carries in %LOCALAPPDATA%\claude-self-tools,
# as claude-launch-<the first 8 hex digits of its SHA-256>.ps1, one file per version of the plugins,
# and the window runs it from there only when its SHA-256 is the one the plugins ship
# (LAUNCH_SCRIPT_SHA256), checked right before it runs: that is the verified copy. The same launch keeps
# claude-launch.ps1 there, once a first launch has run: the highest version any launch has carried (the
# version line above), for you to run by hand. A slot runner runs the verified copy too, by the SHA-256 its
# record or argument names. A window or a slot runner never runs the copy for use by hand.
#
# By hand, in a terminal:
#   claude-launch.ps1 -Resume <session id> [-Name <name>] [-Dir <folder>]   resume a conversation
#   claude-launch.ps1 -Start <session id> -Name <name> [-Dir <folder>]      start one with that id and name
#   claude-launch.ps1 -Lane <name>                                           resume a session's current
#                                                                            conversation, by its name
#   claude-launch.ps1 [-Dir <folder>]                                        start a new session
# Each of them takes -RemoteControl [<name>] and -PromptFile <file>, alone or together; each but the last
# takes -Color <color> and -Model <model>.
# -Model <model> starts claude with --model <model>, beside --resume or --session-id: a model alias (opus,
# sonnet, haiku, opusplan) or an id (claude-opus-5-6), lowercase letters, digits, dots and hyphens, the first a
# letter, at most 63 characters, optionally followed by [1m]. Anything else refuses, starting nothing.
# -Name is the session's name: claude --name, which sets its prompt box and terminal title (a resume's
# too, over the title its conversation carries). -Lane gives the lane's name, unless -Name gives another.
# -RemoteControl [<name>] starts the session with Remote Control on (claude --remote-control): under
# <name>; else under the launch's own name (-Name, or the name with -Lane); else unnamed, and
# Claude Code names it. A name is lowercase letters, digits and hyphens, as -Name's. PowerShell has no
# parameter whose value may be left out, so the name is this script's first positional parameter
# ($RemoteControlName): a word on the command line that follows no parameter of its own. Such a word
# without -RemoteControl refuses, as does an argument the script doesn't take.
# -PromptFile <file> gives the session its first prompt, once. The file is read as UTF-8 text and never
# run; its text (a byte order mark at its start dropped) goes to claude as one argument, every character
# as the file holds it, line breaks too. It refuses, starting nothing, a file that is not an absolute
# path of the shape -Dir takes, is not there, is over 64 KB or not UTF-8, is empty or holds only spaces
# and line breaks, holds over 15,000 characters (so that, every character escaped, claude's whole command
# line stays under Windows' 32,767), holds a control character but tab, CR and LF or a second byte order
# mark, starts (past spaces
# and line breaks) with '/' or '!', which claude reads at its prompt as a slash command or a shell
# command, or is one word of letters, digits, hyphens and underscores, which claude reads as one of its
# own commands when it names one (claude update, claude help; a second word or a full stop gets past it).
# It refuses when the claude found is not an .exe: a .cmd or .bat (an npm install's) runs through cmd.exe,
# which reads % & | < > ^ in a prompt as its own. Under Windows PowerShell 5.1 alone, it also refuses a
# prompt in which every whitespace character comes after an odd number of '"' (one quoted whole, say):
# 5.1 can't hand it on whole (step 6); PowerShell 7 delivers it. A prompt refused ends this script with
# exit 4, the reason left for the window that ran it ($ClaudeLaunchPromptRefused). With -Resume or -Lane
# too: it is how a resumed session is told why it was brought back.
# -Color <color> (red, blue, green, yellow, purple, orange, pink, cyan, or default) is the session's prompt bar
# color: written, right before claude, to %LOCALAPPDATA%\claude-self-tools\colors\<id>.json (colorPath in the
# plugins' machine code), which self-color reads at that session's start and applies once with /color. A
# resumed conversation keeps the color it had without it.
# With -Resume, -Start or -Lane, -ConfigDir <folder>[,<folder>...] names other config folders whose
# session registries the last look reads too (a launch's window names every one it read). With -Resume,
# -LeftSize <bytes> -LeftMtime <ms>, or -LeftExitAt <ms>, is a left record's stat, which the last look
# checks the transcript against (a window passes it when its move rests on a left record).
# -Wrapper runs claude through the claude wrapper's verified copy (below), so that a restart or a switch
# out of the session comes back in this same window or tab. A launch's window always gives it; a slot
# runner never does (it has its own loop). -Hosted, with -Wrapper, says this run hosts a window a launch
# opened, and only that window's script passes it: the wrapper's pane file then says hosted. Hosted or
# not, it resumes up to 30 times an hour, and stops a restart loop. Run by hand, -Wrapper alone keeps a
# profile's ways.
#
# What it does, in order:
# 1. It checks its arguments: a session id is a lowercase UUID; a name is lowercase letters, digits and
#    hyphens; a folder is an absolute folder of the shape the plugins take (no quote, control character,
#    < > | ? * / or ';', no '.' or '..' part, no empty part, no part with spaces at either end), and is
#    there; an argument given empty, or one it doesn't take, refuses. -Lane reads lanes.json in the config
#    folder (CLAUDE_CONFIG_DIR, else %USERPROFILE%\.claude), takes that name's conversation and folder
#    from its entry, and says which. A Remote Control name is a name; a color one of the nine; the
#    prompt file is read, and its text checked, as above. Anything else stops it, saying why, before it
#    changes anything.
# 2. In Windows PowerShell 5.1, it sets PSModulePath to 5.1's own module folders: in a tab whose
#    environment puts PowerShell 7's first, 5.1 loads 7's modules and loses cmdlets.
# 3. It goes to the folder, and finds claude: %USERPROFILE%\.local\bin\claude.exe when it is there,
#    else the first claude application on PATH. With -Wrapper, it loads the claude wrapper's verified
#    copy (tools/claude-wrapper/claude-wrapper.ps1 in claude-code-self-tools, its `claude` function):
#    %LOCALAPPDATA%\claude-self-tools\claude-wrapper-<the first 8 hex digits of its SHA-256>.ps1, which
#    every launch that opens a window puts there, as it puts this script. It reads the file's bytes once,
#    checks their SHA-256 against $WrapperSha256 below (WRAPPER_SCRIPT_SHA256 in the plugins' machine
#    code), and defines the function from those same bytes, so what runs is what was checked; execution
#    policy is not asked (a script block made from text), so it works under any policy, Restricted too.
#    The copy in your profile (claude-wrapper.ps1, unpinned) is never read here. A copy that is missing,
#    has another SHA-256 or doesn't load is said in one line, and claude starts directly, as without
#    -Wrapper: a restart from that session then opens in a new window or tab.
#    For -Resume and -Lane, first the conversation's newest account copy (Resolve-AccountCopy, ACCOUNT_COPY_RESOLVE in
#    the plugins' machine code): when a resume on another account once took "Copy to <account> and continue", the copy
#    is resumed, the newest of a chain of them, and said; never a same-owner fork. A copy joins a conversation only through
#    its own direct source, and an id renamed -old reaches its copy through renamed.jsonl in the state folder.
# 4. The last look, for -Resume, -Lane and -Start, as a launch's window and the claude wrapper take it
#    (RECHECK and LEFT_RECHECK in the plugins' machine code, line for line): no running Claude Code holds
#    the conversation, read again from the session registry of the config folder and of each -ConfigDir,
#    and from every process's command line; with a left record's stat, its transcript unchanged since.
#    Anything it can't read counts as held. Held, it stops, saying by what, and starts nothing: two
#    copies would both write the conversation. Then each transcript the resumed copy supersedes is renamed
#    <id>-old (Rename-Superseded, ACCOUNT_COPY_RENAME): only while nothing holds it, read again right then with its claim
#    lock held through the look and the move, never over a file (-old-2, -old-3, ...), its folder with it; a rename Windows
#    refuses is skipped, and a folder it refuses is said. Each rename is a line of renamed.jsonl in the state folder. Before
#    the renames, the asked conversation's claim lock and color move to the copy resumed (Move-Redirect).
# 5. Right before claude, the launch environment. It removes the variables Claude Code sets in the
#    processes it starts (a claude that inherits them is nested, and saves no transcript), NO_COLOR
#    among them; PSExecutionPolicyPreference (an -ExecutionPolicy on the command line that ran this
#    script was for this script alone); and CLAUDE_PANE_TOKEN (the claude wrapper's token for the tab a
#    session ran in: one resumed here has no tab of its own). It sets
#    CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1 and CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1. It never
#    touches WT_SESSION or WT_PROFILE_ID: Claude Code reads WT_SESSION to draw its prompt and its links.
#    For a resume, when Claude Code's account prompt ("This session belongs to another account") would
#    stop it (Test-AccountPrompt, ACCOUNT_CHECK in the plugins' machine code: the conversation's
#    session-owner row is another account or organization than the login's, and the pair is not among
#    those Claude Code was told not to ask about again) and both accounts are in the person's own list (skip-owners.json,
#    the skipAccountPromptOwners setting), it sets CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 for this claude and what it
#    starts, and says so; otherwise the prompt shows, and when the look could not read a file it says which. `--allow-account-switch`
#    answers it for `claude -p` alone (measured, 2.1.352). The variable is among those cleared above, so
#    no launch inherits it, and it is removed again once claude returns. With -Color, the color's file.
# 6. It runs claude with --resume <id>, or --session-id <id>, or neither; --name <name> with any of them
#    when a name is given (-Name, or -Lane's); then, as asked, --remote-control [<name>]; then '--' and the
#    prompt. Never a permission flag, so the
#    session starts in the mode a new one would. Its exit code is claude's. '--' ends claude's options: a prompt that
#    starts with '-' is a prompt, and --remote-control or --resume, whose values may be left out, never
#    take the prompt for theirs. The prompt is one argument built by the C runtime's quoting rules (the
#    whole in double quotes, each '"' as '\"', a run of backslashes before one, or at the end, doubled),
#    which claude.exe reads back as the text itself. $PSNativeCommandArgumentPassing is 'Legacy' for this
#    script's calls, so PowerShell 7 hands it on as it is built (7's own escaping, on top of these rules,
#    would escape it twice). Windows PowerShell 5.1 puts quotes of its own around an argument where it
#    meets a whitespace character after an even number of '"', counting the escaped ones too; so where
#    it would, it is given the argument without its outer quotes, and its own put them back. A prompt
#    in which every whitespace character comes after an odd number of '"' is refused under 5.1: no
#    argument it hands on is that prompt.
#    With the wrapper loaded, it calls the wrapper's `claude` function, the one it just made (never by
#    the name, which an alias would take), with those arguments, in this process: the wrapper gives
#    claude a fresh CLAUDE_PANE_TOKEN and a pane file naming this PowerShell, claude.exe's own parent,
#    marked hosted with -Hosted (placement.json, when it names a place, comes first for the next move;
#    the same caps as in any tab), and when claude exits it resumes the ticket a restart or a
#    switch left it, here. A
#    ticket the wrapper doesn't use ends this script with exit 3, the reason left for the window that
#    ran it ($ClaudeLaunchUnused), which records it and stays open; $ClaudeLaunchLast names the
#    conversation the wrapper resumed last, for the window's closing lines. The wrapper gives these
#    arguments to its first claude alone: a restart or a switch it takes later runs claude --resume <id>,
#    with --name <name> and --remote-control <name> when that move's ticket names them, and nothing more,
#    so the prompt is sent once; it takes the same account look first.
#
# The threat model: this script is pinned by its SHA-256 (the plugins' LAUNCH_SCRIPT_SHA256), and the
# wrapper's copy it loads by $WrapperSha256, inside this pinned text; the bytes it hashes are the bytes
# it runs. Both sit in %LOCALAPPDATA%\claude-self-tools, which only the same user writes, who can as
# well replace %USERPROFILE%\.local\bin\claude.exe (this script runs it unpinned) or edit the profile:
# the pins stop a stale or edited copy, not that user. The wrapper's copy runs at this process's own
# level, as claude.exe does; it adds a function, not a power.

param([string]$RemoteControlName, [string]$Resume, [string]$Start, [string]$Name, [string]$Dir, [string]$Lane, [string[]]$ConfigDir, [string]$LeftSize, [string]$LeftMtime, [string]$LeftExitAt, [switch]$Wrapper, [switch]$Hosted, [switch]$RemoteControl, [string]$PromptFile, [string]$Color, [string]$Model)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# A native program's exit code is never an error here (PowerShell 7.3 and later can make one an error): a
# claude that ends with 1 has run, and the wrapper's loop goes on after it.
$PSNativeCommandUseErrorActionPreference = $false

$SessionId = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z'
$AreaName = '^[a-z0-9][a-z0-9-]{0,39}\z'
# A model alias or id: MODEL_NAME in the plugins' machine code.
$ModelName = '^[a-z][a-z0-9.-]{0,62}(\[1m\])?\z'
$Whole = '^\d{1,16}\z'
# The launch environment: LAUNCH_ENV_CLEAR, LAUNCH_ENV_DROP and LAUNCH_ENV_SET in the plugins' machine code.
$Clear = 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_BRIDGE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_REMOTE_SESSION_ID', 'CLAUDE_JOB_DIR', 'AI_AGENT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS', 'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG', 'NO_COLOR'
$Drop = 'PSExecutionPolicyPreference', 'CLAUDE_PANE_TOKEN'
$Set = [ordered]@{ CLAUDE_CODE_FORCE_SESSION_PERSISTENCE = '1'; CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP = '1' }
# The colors /color takes, and the variable that skips the account prompt: COLORS and ACCOUNT_SKIP_VAR in the plugins' machine code.
$Colors = 'red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan', 'default'
$AccountSkip = 'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG'
# The claude wrapper's copy -Wrapper loads, by its SHA-256: WRAPPER_SCRIPT_SHA256 in the plugins' machine code.
$WrapperSha256 = 'e42d13b9d47580c90aac77f7c95d23a61c0fa7c9297d5afd9cf7151404e352d6'

function Stop-Launch($why) {
  Write-Host ('claude-launch: ' + $why + ' Nothing was started.')
  exit 2
}

# A first prompt refused: its own exit code (PROMPT_REFUSED_EXIT in the plugins' machine code), never the last
# look's 2, and why, left in this process for the window that ran this script.
function Stop-Prompt($why) {
  $global:ClaudeLaunchPromptRefused = $why
  Write-Host ('claude-launch: -PromptFile ' + $PromptFile + ' ' + $why + '. Nothing was started.')
  exit 4
}

# An absolute folder of the shape the plugins take (isSafeFolder in their machine code): a drive, a
# colon and a backslash first; at most 240 characters; no quote of any kind, control character,
# < > | ? * or /, and no second colon; no '.' or '..' part, no empty part but a last one, and no part
# with spaces at either end.
function Test-Shape($path) {
  if ($path -isnot [string] -or $path.Length -lt 3 -or $path.Length -gt 240) { return $false }
  if ($path -cnotmatch '^[A-Za-z]:\\' -or $path -match '[\x00-\x1f\x7f-\x9f\x22\x27\u2018-\u201e<>|?*/]' -or $path.IndexOf(':', 2) -ge 0) { return $false }
  $parts = $path.Substring(3).Split('\')
  for ($i = 0; $i -lt $parts.Count; $i++) {
    if ($parts[$i] -eq '') { if ($i -ne $parts.Count - 1) { return $false } }
    elseif ($parts[$i] -eq '.' -or $parts[$i] -eq '..' -or $parts[$i] -match '^[\s\ufeff]|[\s\ufeff]$') { return $false }
  }
  return $true
}

# A folder a launch takes: of that shape, with no ';', and there.
function Test-Folder($path) { return ((Test-Shape $path) -and $path.IndexOf(';') -lt 0 -and (Test-Path -LiteralPath $path -PathType Container)) }

# Whether a running Claude Code holds conversation $id now: $null when none does, else why. RECHECK in
# the plugins' machine code, line for line: the session registries of $configDirs and every process's
# command line, read again. Anything it can't read counts as held.
function Get-Live($id, $configDirs) {
  try {
    $live = $null
    function Test-Exited($p) { $h = $null; try { $h = [Diagnostics.Process]::GetProcessById([int]$p.ProcessId); return $h.HasExited } catch { return ($_.Exception -is [ArgumentException] -or $_.Exception.InnerException -is [ArgumentException]) } finally { if ($null -ne $h) { $h.Dispose() } } }
    $procs = @{}
    foreach ($p in (Get-CimInstance -ClassName Win32_Process -Property ProcessId, Name, CreationDate, CommandLine)) { $procs[[int]$p.ProcessId] = $p }
    $snapshotFt = [DateTime]::UtcNow.ToFileTimeUtc()
    $elsewhere = @{}
    foreach ($dir in $configDirs) {
      $reg = Join-Path $dir "sessions"
      if ($null -ne $live -or -not (Test-Path -LiteralPath $reg -PathType Container)) { continue }
      foreach ($f in @(Get-ChildItem -LiteralPath $reg -Filter "*.json" -File -Force)) {
        $p = $null
        if ($f.BaseName -match "^\d{1,10}\z") { $p = $procs[[int]$f.BaseName] }
        if ($null -eq $p -or $p.Name -ne "claude.exe") { continue }
        if (Test-Exited $p) { continue }
        $e = $null
        for ($try = 1; $try -le 3 -and $null -eq $e; $try++) {
          try { $e = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $e = $null }
          if ($null -ne $e -and ($e.sessionId -isnot [string] -or $null -eq $e.procStart)) { $e = $null }
          if ($null -eq $e -and $try -lt 3) { Start-Sleep -Milliseconds 250 }
        }
        if ($null -eq $e) { $live = "whether it is open elsewhere is unknown: the registry file of Claude Code $($f.BaseName) could not be read, three times, or has another shape"; break }
        $near = $false
        try { $near = [math]::Abs([double]$p.CreationDate.ToFileTimeUtc() - [double]$e.procStart) -le 10000 } catch { $near = $false }
        if ($e.sessionId -eq $id) {
          if ($near) { $live = "it is open elsewhere: Claude Code $($f.BaseName) holds it (L1)" } else { $live = "it may be open elsewhere: the registry file of running Claude Code $($f.BaseName) names it, though its procStart is not that process start time (a stale file, or a format this check does not know)" }
          break
        }
        $named = $false
        foreach ($prop in $e.PSObject.Properties) { if ($prop.Name -cne "sessionId" -and $prop.Name -cne "cwd" -and $prop.Name -cne "name" -and "$(ConvertTo-Json -InputObject $prop.Value -Compress -Depth 8)".IndexOf($id, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $named = $true } }
        if ($named) { $live = "it may be open elsewhere: the registry file of running Claude Code $($f.BaseName) names it outside its sessionId"; break }
        $pidOk = $false
        try { $pidOk = [long]$e.pid -eq [long]$p.ProcessId } catch { $pidOk = $false }
        if ($near -and $pidOk -and ($snapshotFt - [long]$p.CreationDate.ToFileTimeUtc()) -gt 600000000 -and $e.sessionId -match "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z") { $elsewhere[[int]$p.ProcessId] = $true }
      }
    }
    if ($null -eq $live) { foreach ($p in $procs.Values) { if ($null -eq $live -and $p.ProcessId -ne $PID -and -not $elsewhere.ContainsKey([int]$p.ProcessId) -and "$($p.CommandLine)" -match "(^|[\s\x22])(--resume|--session-id|-r)(\s+|=)[\x22\x27]?$id" -and -not (Test-Exited $p)) { $live = "it is open elsewhere: process $($p.ProcessId) names it on its command line (L2)" } } }
  } catch { $live = 'whether it is open elsewhere is unknown: the registry or the process table could not be read (' + $_.Exception.Message + ')' }
  return $live
}

# Whether conversation $id's transcript changed since its left record's stat: $null when it didn't,
# else why. LEFT_RECHECK in the plugins' machine code, line for line, after Get-Live found nothing.
# Anything it can't read counts as changed.
function Test-Left($id, $configDirs, $leftSize, $leftMtime, $leftExitAt) {
  $live = $null
  try {
    if ($null -eq $live) {
      $seen = @(foreach ($dir in $configDirs) { $projects = Join-Path $dir "projects"; if (Test-Path -LiteralPath $projects -PathType Container) { foreach ($d in @(Get-ChildItem -LiteralPath $projects -Directory -Force)) { $tx = Join-Path $d.FullName ($id + ".jsonl"); if (Test-Path -LiteralPath $tx -PathType Leaf) { Get-Item -LiteralPath $tx -Force } } } })
      if ($seen.Count -ne 1) { $live = "its transcript is not one file on this machine now (" + $seen.Count + " found), so whether it changed since it was left is unknown" }
      elseif ($null -ne $leftExitAt) { if (([DateTimeOffset]$seen[0].LastWriteTimeUtc).ToUnixTimeMilliseconds() -gt ([long]$leftExitAt + 10000)) { $live = "its transcript was written after it was left (another process may have resumed it)" } }
      elseif ([long]$seen[0].Length -ne [long]$leftSize -or ([DateTimeOffset]$seen[0].LastWriteTimeUtc).ToUnixTimeMilliseconds() -ne [long]$leftMtime) { $live = "its transcript changed since it was left (another process may have resumed it)" }
    }
  } catch { $live = 'whether its transcript changed since it was left is unknown (' + $_.Exception.Message + ')' }
  return $live
}

# Whether to skip Claude Code's account prompt for a resume of conversation $id in $folder: ACCOUNT_CHECK in the plugins'
# machine code, line for line. The conversation's first session-owner row (in its first 2000 lines) against the login in
# .claude.json (CLAUDE_CONFIG_DIR's, else the profile's) and the pairs remembered there (approvedAccountMoves), each read
# by a pattern, never the whole file parsed; and, when the prompt would show, only if the conversation's account and the
# login's both hash (SHA-256, first 10 hex digits) to entries of skip-owners.json, the person's own list, or the list holds `*` (every account). With no list
# file the list is empty, and nothing is read, waited for or said. Else the three files are read beside a writer (FileShare ReadWrite and Delete), and one that is missing, locked, empty or half-written is read again,
# for 2 seconds in all. Anything it still can't read is $false, no skip, and $global:AccountSkipWhy names the file (no account id);
# an empty list is $false too, with nothing to say.
function Test-AccountPrompt($id, $folder, $config) {
  try {
    $acctId = '[A-Za-z0-9-]{8,64}'
    $tx = Join-Path $config ('projects\' + ($folder -replace '[^A-Za-z0-9]', '-') + '\' + $id + '.jsonl')
    $global:AccountSkipWhy = $null
    $list = Join-Path $env:LOCALAPPDATA 'claude-self-tools\skip-owners.json'
    if (-not (Test-Path -LiteralPath $list -PathType Leaf)) { return $false }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $share = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
    while ($true) {
      $owner = $null; $whole = $false
      try {
        $stream = [IO.File]::Open($tx, [IO.FileMode]::Open, [IO.FileAccess]::Read, $share)
        try {
          if ($stream.Length -gt 0) { [void]$stream.Seek(-1, [IO.SeekOrigin]::End); $whole = $stream.ReadByte() -eq 10; $stream.Position = 0 }
          $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)
          for ($n = 0; $n -lt 2000 -and $null -eq $owner; $n++) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($row -match '"type"\s*:\s*"session-owner"') { $a = [regex]::Match($row, '"accountUuid"\s*:\s*"(' + $acctId + ')"'); $o = [regex]::Match($row, '"organizationUuid"\s*:\s*"(' + $acctId + ')"'); if ($a.Success -and $o.Success) { $owner = @($a.Groups[1].Value, $o.Groups[1].Value) } } }
        } finally { $stream.Dispose() }
      } catch { $whole = $false }
      if ($null -ne $owner -or $whole -or $clock.ElapsedMilliseconds -ge 2000) { break }
      Start-Sleep -Milliseconds 200
    }
    if ($null -eq $owner) { if (-not $whole) { $global:AccountSkipWhy = 'the conversation''s transcript could not be read whole' }; return $false }
    $accountFile = $(if ($env:CLAUDE_CONFIG_DIR) { Join-Path $env:CLAUDE_CONFIG_DIR '.claude.json' } else { Join-Path $env:USERPROFILE '.claude.json' })
    while ($true) {
      $text = ''
      try {
        $stream = [IO.File]::Open($accountFile, [IO.FileMode]::Open, [IO.FileAccess]::Read, $share)
        try { $text = (New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)).ReadToEnd().Trim() } finally { $stream.Dispose() }
      } catch { $text = '' }
      $login = [regex]::Match($text, '"oauthAccount"\s*:\s*\{[^{}]*\}')
      $a = [regex]::Match($login.Value, '"accountUuid"\s*:\s*"(' + $acctId + ')"')
      $o = [regex]::Match($login.Value, '"organizationUuid"\s*:\s*"(' + $acctId + ')"')
      $bare = [regex]::Replace($text, '"[^"\\]*(?:\\.[^"\\]*)*"', '')
      if ($text.StartsWith('{') -and $text.EndsWith('}') -and $bare.Split('{').Count -eq $bare.Split('}').Count -and $a.Success -and $o.Success) { break }
      if ($clock.ElapsedMilliseconds -ge 2000) { $global:AccountSkipWhy = '.claude.json could not be read whole, or names no signed-in account'; return $false }
      Start-Sleep -Milliseconds 200
    }
    if ($a.Groups[1].Value -ceq $owner[0] -and $o.Groups[1].Value -ceq $owner[1]) { return $false }
    $pair = 'login:' + $owner[0] + ':' + $owner[1] + '>login:' + $a.Groups[1].Value + ':' + $o.Groups[1].Value
    if ([regex]::IsMatch($text, '"' + [regex]::Escape($pair) + '"\s*:\s*true')) { return $false }
    while ($true) {
      $doc = $null
      try {
        $stream = [IO.File]::Open($list, [IO.FileMode]::Open, [IO.FileAccess]::Read, $share)
        try { $doc = (New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)).ReadToEnd() | ConvertFrom-Json } finally { $stream.Dispose() }
      } catch { $doc = $null }
      if ($null -ne $doc -or $clock.ElapsedMilliseconds -ge 2000) { break }
      Start-Sleep -Milliseconds 200
    }
    if ($null -eq $doc) { $global:AccountSkipWhy = 'skip-owners.json could not be read'; return $false }
    $listed = @($doc.owners)
    if ($doc.v -ne 1 -or $doc.owners -isnot [array] -or $listed.Count -lt 1 -or $listed.Count -gt 20 -or @($listed | Where-Object { $_ -isnot [string] -or $_ -cnotmatch '^([0-9a-f]{10}|\*)\z' }).Count -gt 0) { return $false }
    $hasher = [Security.Cryptography.SHA256]::Create()
    try { $hashes = @($owner[0], $a.Groups[1].Value | ForEach-Object { [BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($_))).Replace('-', '').ToLowerInvariant().Substring(0, 10) }) } finally { $hasher.Dispose() }
    $global:AccountSkipBy = if ($listed -ccontains '*') { 'the skip-owners list says every account (*)' } else { 'both accounts are in your skip-owners list' }; return ($listed -ccontains '*' -or ($listed -ccontains $hashes[0] -and $listed -ccontains $hashes[1]))
  } catch { $global:AccountSkipWhy = 'the look stopped on an error'; return $false }
}

# Where a resume of conversation $id goes, and which transcripts it supersedes: ACCOUNT_COPY_RESOLVE in the plugins' machine code,
# line for line. An account copy is a transcript Claude Code wrote when a resume on another account took "Copy to <account>
# and continue" (read on 2.1.352's transcripts): its first row is a history-suppression, its owner (its first
# session-owner row: account and organization) is another than its source's, and its own derived-from row lists its sources
# with via fork, its whole lineage, the direct source last. A copy joins a conversation only through that direct source,
# never through a same-owner fork. Followed from $id through copies of copies (an account that comes full circle too). The
# newest member by its last write (a tie to the greater id) is resumed; each member a copy was made from, but that one, is
# superseded. An $id renamed -old is followed through renamed.jsonl. Only top-level <uuid>.jsonl files of $folder's own
# project are read: each one's first rows, and a fork's derived-from rows only when its owner differs from a member's, kept by
# length and last write in resolve-cache.json. Anything it can't read leaves $id as it is.
function Resolve-AccountCopy($id, $folder, $config) {
  $ErrorActionPreference = 'Stop'
  $start = $id
  $found = @{ id = $id; superseded = @() }
  try {
    $uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
    $acct = '[A-Za-z0-9-]{8,64}'
    $project = Join-Path $config ('projects\' + ($folder -replace '[^A-Za-z0-9]', '-'))
    if (-not (Test-Path -LiteralPath $project -PathType Container)) { return $found }
    $files = @{}
    foreach ($f in @(Get-ChildItem -LiteralPath $project -Filter '*.jsonl' -File -Force)) { if ($f.Name -cmatch ('^(' + $uuid + ')\.jsonl\z')) { $files[$Matches[1]] = $f } }
    $state = $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'claude-self-tools' } else { $null })
    # An id renamed -old reaches its copy: the last line of renamed.jsonl that names it, followed up to 8 times.
    $seen = @{}; $seen[$id] = $true
    for ($hop = 0; $hop -lt 8 -and $null -ne $state -and -not $files.ContainsKey($id); $hop++) {
      $next = $null
      try { foreach ($line in [IO.File]::ReadAllLines((Join-Path $state 'renamed.jsonl'), [Text.Encoding]::UTF8)) { if ($line.Contains($id + '.jsonl')) { $r = $null; try { $r = $line | ConvertFrom-Json } catch { $r = $null }; if ($null -ne $r -and $r -is [Management.Automation.PSCustomObject] -and $line -cmatch '^\s*\{' -and $r.from -ceq ($id + '.jsonl') -and $r.resumed -is [string] -and $r.resumed -cmatch ('^' + $uuid + '\z')) { $next = $r.resumed } } } } catch { $next = $null }
      if ($null -eq $next -or $seen.ContainsKey($next)) { break }
      $seen[$next] = $true
      $id = $next
    }
    if (-not $files.ContainsKey($id)) { return $found }
    # Each transcript's head and direct source, kept by its length and last write in the state folder: a resume reads a big copy once.
    $cacheFile = $(if ($null -ne $state) { Join-Path $state 'resolve-cache.json' } else { $null })
    $cache = @{}
    try { $doc = [IO.File]::ReadAllText($cacheFile, [Text.Encoding]::UTF8) | ConvertFrom-Json; if ($doc.v -eq 2) { foreach ($p in $doc.e.PSObject.Properties) { $c = $p.Value; $names = @($c.PSObject.Properties.Name); if (@('n', 't', 'o', 'f', 's', 'd') | Where-Object { $names -cnotcontains $_ }) { continue }; if (($c.n -is [int] -or $c.n -is [long]) -and ($c.t -is [int] -or $c.t -is [long]) -and ($null -eq $c.o -or ($c.o -is [string] -and $c.o -cmatch '^[0-9a-f]{16}\z')) -and $c.f -is [bool] -and $c.s -is [bool] -and ($null -eq $c.d -or ($c.d -is [string] -and $c.d -cmatch ('^' + $uuid + '\z')))) { $cache[$p.Name] = $c } } } } catch { $cache = @{} }
    $heads = @{}
    foreach ($fid in @($files.Keys)) {
      $stamp = $files[$fid].LastWriteTimeUtc.Ticks
      $c = $cache[$fid]
      if ($null -ne $c -and $c.n -eq $files[$fid].Length -and $c.t -eq $stamp) { $heads[$fid] = @{ owner = $c.o; fork = [bool]$c.f; read = [bool]$c.s; direct = $c.d; fresh = $false }; continue }
      $owner = $null; $fork = $false
      $reader = New-Object IO.StreamReader($files[$fid].FullName, [Text.Encoding]::UTF8)
      try { for ($n = 0; $n -lt 50 -and $null -eq $owner; $n++) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($n -eq 0 -and $row -match '"type"\s*:\s*"history-suppression"') { $fork = $true }; if ($row -match '"type"\s*:\s*"session-owner"') { $a = [regex]::Match($row, '"accountUuid"\s*:\s*"(' + $acct + ')"'); $o = [regex]::Match($row, '"organizationUuid"\s*:\s*"(' + $acct + ')"'); if ($a.Success) { $key = $a.Groups[1].Value + ':' + $(if ($o.Success) { $o.Groups[1].Value } else { '' }); $hasher = [Security.Cryptography.SHA256]::Create(); try { $owner = [BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))).Replace('-', '').ToLowerInvariant().Substring(0, 16) } finally { $hasher.Dispose() } } } } } finally { $reader.Dispose(); $row = $null; $a = $null; $o = $null; $key = $null }
      $heads[$fid] = @{ owner = $owner; fork = $fork; read = $false; direct = $null; fresh = $true }
    }
    $family = @{ $id = $null }
    $grew = $true
    while ($grew) {
      $grew = $false
      $owners = @($family.Keys | ForEach-Object { $heads[$_].owner })
      foreach ($fid in @($files.Keys)) {
        $h = $heads[$fid]
        if ($family.ContainsKey($fid) -or -not $h.fork -or $null -eq $h.owner) { continue }
        # A fork's rows are read to its derived-from rows only when its owner (account and organization) differs from a member's: a same-owner branch never is.
        if (@($owners | Where-Object { $null -ne $_ -and $_ -cne $h.owner }).Count -eq 0) { continue }
        if (-not $h.read) {
          $direct = $null
          $reader = New-Object IO.StreamReader($files[$fid].FullName, [Text.Encoding]::UTF8)
          try { while ($true) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($row.Contains('derived-from') -and $row -match '"type"\s*:\s*"derived-from"' -and $row -match ('"sessionId"\s*:\s*"' + $fid + '"')) { foreach ($m in [regex]::Matches($row, '\{[^{}]*\}')) { if ($m.Value -match '"via"\s*:\s*"fork"' -and $m.Value -match ('"id"\s*:\s*"(' + $uuid + ')"')) { $direct = $Matches[1] } } } } } finally { $reader.Dispose() }
          $h.read = $true; $h.direct = $direct; $h.fresh = $true
        }
        # A copy lists its whole lineage in its own derived-from row, its direct source last: it joins a member only through that source.
        $s = $h.direct
        if ($null -ne $s -and $family.ContainsKey($s) -and $null -ne $heads[$s].owner -and $h.owner -cne $heads[$s].owner) { $family[$fid] = $s; $grew = $true }
      }
    }
    if ($null -ne $cacheFile -and @($heads.Values | Where-Object { $_.fresh }).Count -gt 0) {
      try {
        $e = @{}
        if ($cache.Count -le 1000) { foreach ($k in @($cache.Keys)) { $e[$k] = $cache[$k] } }
        foreach ($fid in @($heads.Keys)) { $h = $heads[$fid]; $e[$fid] = [ordered]@{ n = $files[$fid].Length; t = $files[$fid].LastWriteTimeUtc.Ticks; o = $h.owner; f = $h.fork; s = $h.read; d = $h.direct } }
        $temp = $cacheFile + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
        [void][IO.Directory]::CreateDirectory($state)
        [IO.File]::WriteAllText($temp, (ConvertTo-Json -Compress -Depth 4 -InputObject ([ordered]@{ v = 2; e = $e })))
        try { if ([IO.File]::Exists($cacheFile)) { [IO.File]::Replace($temp, $cacheFile, [NullString]::Value) } else { [IO.File]::Move($temp, $cacheFile) } } catch { [IO.File]::Delete($temp); throw }
      } catch { }
    }
    $newest = $id
    foreach ($fid in @($family.Keys)) { $t = $files[$fid].LastWriteTimeUtc; $w = $files[$newest].LastWriteTimeUtc; if ($t -gt $w -or ($t -eq $w -and [string]::CompareOrdinal($fid, $newest) -gt 0)) { $newest = $fid } }
    $found.id = $newest
    $found.superseded = @($family.Values | Where-Object { $null -ne $_ -and $_ -cne $newest } | Select-Object -Unique)
  } catch { $found = @{ id = $start; superseded = @() } }
  return $found
}

# Renames a superseded transcript, <old>.jsonl, to <old>-old.jsonl (else -old-2, -old-3, ...: never over a file), and its
# folder <old>\ to the same name, only while nothing holds the conversation, read again right then (Get-Live), with its claim
# lock held through the look and the move. A rename Windows refuses means something holds it: skipped. Each rename is a line
# in %LOCALAPPDATA%\claude-self-tools\renamed.jsonl. Never deletes. @{ done; why }: why $null when all of it is renamed.
function Rename-Superseded($old, $folder, $config, $configDirs, $resumed) {
  $ErrorActionPreference = 'Stop'
  $done = $false
  try {
    $project = Join-Path $config ('projects\' + ($folder -replace '[^A-Za-z0-9]', '-'))
    $file = Join-Path $project ($old + '.jsonl')
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return @{ done = $false; why = 'it is not there' } }
    if (-not $env:LOCALAPPDATA) { return @{ done = $false; why = 'the state folder is not known, so its claim lock cannot be held' } }
    # Its claim lock is held, through the look and the move: a resume that starts in between finds it claimed.
    $lockPath = Join-Path $env:LOCALAPPDATA ('claude-self-tools\claims\' + $old + '.lock')
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($lockPath))
    try { $lock = [IO.File]::Open($lockPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None) } catch { return @{ done = $false; why = 'its claim lock is held, or cannot be taken (' + $_.Exception.Message + ')' } }
    try {
      $held = Get-Live $old $configDirs
      if ($null -ne $held) { return @{ done = $false; why = $held } }
      $n = 1
      do { $suffix = $(if ($n -eq 1) { '-old' } else { '-old-' + $n }); $target = Join-Path $project ($old + $suffix + '.jsonl'); $dirTarget = Join-Path $project ($old + $suffix); $n++ } while ((Test-Path -LiteralPath $target) -or (Test-Path -LiteralPath $dirTarget))
      try { [IO.File]::Move($file, $target) } catch { return @{ done = $false; why = 'Windows refused the rename, so something holds it (' + $_.Exception.Message + ')' } }
      $done = $true
      $dirWhy = $null
      $dir = Join-Path $project $old
      if (Test-Path -LiteralPath $dir -PathType Container) { try { [IO.Directory]::Move($dir, $dirTarget) } catch { $dirWhy = $_.Exception.Message } }
      try { $log = Join-Path $env:LOCALAPPDATA 'claude-self-tools\renamed.jsonl'; [IO.File]::AppendAllText($log, ('{"v":1,"at":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ',"from":"' + $old + '.jsonl","to":"' + $old + $suffix + '.jsonl","resumed":"' + $resumed + '","dir":' + $(if ($null -eq $dirWhy) { 'true' } else { 'false' }) + '}' + "`n")) } catch { }
      return @{ done = $true; why = $(if ($null -eq $dirWhy) { $null } else { 'its folder was not renamed (' + $dirWhy + ')' }) }
    } finally { $lock.Dispose(); try { [IO.File]::Delete($lockPath) } catch { } }
  } catch { return @{ done = $done; why = 'it could not be renamed (' + $_.Exception.Message + ')' } }
}

# A stale claim lock (its creator isn't running, and it is older than 15 minutes; one that can't be read, by its file's age)
# is taken over as TAKE_CLAIM takes one: opened once for writing, read and judged through that handle, and emptied and
# written by the caller. $null when it is live or can't be opened.
function Open-Stale-Claim($path) {
  $stream = $null
  try { $stream = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::Read) } catch { return $null }
  $over = $false
  try {
    function Test-Creator($pidValue, $createdValue) {
      $creator = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $([long]$pidValue)" -ErrorAction Stop
      return ($null -ne $creator -and $null -ne $creator.CreationDate -and [math]::Abs([long]$creator.CreationDate.ToFileTimeUtc() - [long]"$createdValue") -le 10000)
    }
    $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8, $true, 4096, $true)
    $oldText = $reader.ReadToEnd()
    $reader.Dispose()
    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $old = $null
    try { $old = $oldText | ConvertFrom-Json } catch { $old = $null }
    if ($null -ne $old -and $old.pid -is [ValueType] -and "$($old.created)" -match '^\d{1,20}\z' -and $old.at -is [ValueType]) {
      $over = (-not (Test-Creator $old.pid $old.created)) -and (($nowMs - [double]$old.at) -gt 900000)
    } else {
      $over = ($nowMs - ([DateTimeOffset]([IO.File]::GetLastWriteTimeUtc($path))).ToUnixTimeMilliseconds()) -gt 900000
    }
    # A process the lock was re-owned to (relockScript): the lock stands while it runs, whoever made it.
    if ($over -and $null -ne $old -and $null -ne $old.holder -and $old.holder.pid -is [ValueType] -and "$($old.holder.created)" -match '^\d{1,20}\z' -and (Test-Creator $old.holder.pid $old.holder.created)) { $over = $false }
  } catch { $over = $false } finally { if (-not $over) { $stream.Dispose() } }
  if ($over) { return $stream }
  return $null
}
# A resume sent to another conversation (Resolve-AccountCopy) takes the asked conversation's claim lock and color with it:
# the lock's bytes written to the copy's lock (CreateNew: never over one, a stale one taken over: Open-Stale-Claim) and the
# asked one's deleted; colors\<asked>.json moved to colors\<copy>.json. $global:ClaudeLaunchRedirect names the copy for the
# window that ran this script, which gives that claim back. A copy whose claim lock a live launch holds stops the move before
# anything is moved, the color included: the function answers why (a sentence ending in a period), and the caller stops the
# launch. Anything else it can't move is said, and the launch goes on; it answers nothing then.
function Move-Redirect($asked, $copy) {
  try {
    if (-not $env:LOCALAPPDATA) { return }
    $state = Join-Path $env:LOCALAPPDATA 'claude-self-tools'
    $from = Join-Path $state ('claims\' + $asked + '.lock')
    $to = Join-Path $state ('claims\' + $copy + '.lock')
    if (Test-Path -LiteralPath $from -PathType Leaf) {
      $bytes = [IO.File]::ReadAllBytes($from)
      $stream = $null
      try { $stream = [IO.File]::Open($to, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read) } catch {
        $openError = $_.Exception.Message
        $stream = Open-Stale-Claim $to
        if ($null -eq $stream) { return ('conversation ' + $copy + ', the newer account copy of ' + $asked + ', is claimed by another launch, or its claim cannot be taken (' + $openError + ').') }
      }
      try { $stream.SetLength(0); $stream.Write($bytes, 0, $bytes.Length); $stream.Flush() } finally { $stream.Dispose() }
      try { [IO.File]::Delete($from) } catch { Write-Host ('claude-launch: the claim on ' + $asked + ' could not be given back (' + $_.Exception.Message + ').') }
      $global:ClaudeLaunchRedirect = $copy
    }
    $fromColor = Join-Path $state ('colors\' + $asked + '.json')
    if (Test-Path -LiteralPath $fromColor -PathType Leaf) {
      $toColor = Join-Path $state ('colors\' + $copy + '.json')
      if ([IO.File]::Exists($toColor)) { [IO.File]::Replace($fromColor, $toColor, [NullString]::Value) } else { [IO.File]::Move($fromColor, $toColor) }
    }
  } catch { Write-Host ('claude-launch: the claim and the color of ' + $asked + ' did not move to ' + $copy + ' (' + $_.Exception.Message + ').') }
}

# A first prompt's checks: PROMPT_CHECK in the plugins' machine code, line for line, which a launch runs too,
# before its claim. Test-Quoted51: whether Windows PowerShell 5.1 puts quotes of its own around $text when it
# hands it to a native program: where it meets a whitespace character after an even number of '"', each
# counted, escaped or not. (PowerShell 7 skips a '"' after a backslash, so the built argument never needs its.)
function Test-Quoted51($text) {
  $quoted = $false
  foreach ($c in $text.ToCharArray()) {
    if ($c -eq [char]'"') { $quoted = -not $quoted }
    elseif ([char]::IsWhiteSpace($c) -and -not $quoted) { return $true }
  }
  return $false
}
function Read-Prompt($path, $as51) {
  $why = $null
  $prompt = $null
  $arg = $null
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { $why = 'is not a file that is there' }
  else {
    try {
      $raw = $null
      if ([IO.FileInfo]::new($path).Length -le 65536) { $raw = [IO.File]::ReadAllBytes($path) }
      if ($null -eq $raw -or $raw.Length -gt 65536) { $why = 'is larger than 64 KB' }
      elseif ($raw.Length -ge 2 -and (($raw[0] -eq 0xff -and $raw[1] -eq 0xfe) -or ($raw[0] -eq 0xfe -and $raw[1] -eq 0xff))) { $why = 'is UTF-16 text (as Windows PowerShell 5.1''s > and Out-File write it): save it as UTF-8' }
      else { $prompt = [Text.UTF8Encoding]::new($false, $true).GetString($raw) }
    } catch { if ($_.Exception -is [Text.DecoderFallbackException] -or $_.Exception.InnerException -is [Text.DecoderFallbackException]) { $why = 'is not UTF-8 text: save it as UTF-8' } else { $why = 'could not be read (' + $_.Exception.Message + ')' } }
  }
  if ($null -eq $why) {
    # A byte order mark at the start says the file is UTF-8, and is no part of the prompt: compared as a character, since
    # .NET Framework's StartsWith compares by culture, where U+FEFF is ignored and so starts every text. A second one is refused below.
    if ($prompt.Length -gt 0 -and $prompt[0] -eq [char]0xfeff) { $prompt = $prompt.Substring(1) }
    $lead = $prompt.TrimStart()
    $odd = [regex]::Match($prompt, '[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ufeff]')
    if ($lead.Length -eq 0) { $why = 'is empty, or holds only spaces and line breaks' }
    elseif ($prompt.Length -gt 15000) { $why = 'holds ' + $prompt.Length + ' characters, over the 15000 a prompt may hold' }
    elseif ($odd.Success) { $why = 'holds U+' + ([int][char]$odd.Value).ToString('X4') + ', a control character or a second byte order mark (a prompt may hold tabs and line breaks, and no other)' }
    elseif ($lead[0] -eq [char]'/' -or $lead[0] -eq [char]'!') { $why = 'starts with ' + $lead[0] + ', which claude reads at its prompt as a command (/ a slash command, ! a shell command), not as a prompt' }
    elseif ($prompt -cmatch '^[A-Za-z0-9_-]+\z') { $why = 'is one bare word, which claude runs as one of its own commands when it names one (claude update, claude help): add a second word or a full stop' }
  }
  if ($null -eq $why) {
    $arg = '"' + (($prompt -replace '(\\*)"', '$1$1\"') -replace '(\\+)\z', '$1$1') + '"'
    if ($as51 -and (Test-Quoted51 $arg)) {
      $inner = $arg.Substring(1, $arg.Length - 2)
      if (Test-Quoted51 $inner) { $arg = $inner }
      else { $arg = $null; $why = 'can''t be handed to claude whole by Windows PowerShell 5.1: every whitespace character in it (a space, a tab, a line break, a no-break space) comes after an odd number of double quotes ("), and 5.1 would split it. Add or remove one double quote before its first space or line break, or run it under PowerShell 7 (pwsh)' }
    }
  }
  return @{ why = $why; arg = $arg }
}
function Get-PromptExeFault($exe) {
  if ([IO.Path]::GetExtension([string]$exe) -ieq '.exe') { return $null }
  return 'goes to claude.exe alone, and the claude found here is ' + $exe + ', which Windows runs through cmd.exe, where % & | < > ^ in a prompt are commands of its own. Install Claude Code''s native build (claude install), which puts claude.exe in %USERPROFILE%\.local\bin'
}

# Why $path is not a folder of that shape, naming the class at fault (folderFault in the plugins'
# machine code); $null when it is one.
function Get-ShapeFault($path) {
  if (Test-Shape $path) { return $null }
  if ($path -isnot [string] -or $path -eq '') { return 'is not set' }
  if ($path.Length -gt 240) { return 'is longer than 240 characters' }
  if ($path.Length -lt 3 -or $path -cnotmatch '^[A-Za-z]:\\') { return 'is not an absolute folder (a drive letter, a colon and a backslash first)' }
  if ($path -match '[\x00-\x1f\x7f-\x9f]') { return 'holds a control character' }
  if ($path -match '[\x22\x27\u2018-\u201e]') { return 'holds a quote (straight or typographic)' }
  if ($path -match '[<>|?*/]' -or $path.IndexOf(':', 2) -ge 0) { return 'holds a character Windows does not take in a folder name (< > | ? * / or a second colon)' }
  return "has a '.' or '..' part, an empty part, or a part with spaces at either end"
}

# 1. The arguments, each checked before anything changes.
foreach ($k in 'Resume', 'Start', 'Name', 'Dir', 'Lane', 'LeftSize', 'LeftMtime', 'LeftExitAt', 'RemoteControlName', 'PromptFile', 'Color', 'Model') {
  if ($PSBoundParameters.ContainsKey($k) -and [string]::IsNullOrEmpty($PSBoundParameters[$k])) { Stop-Launch ('-' + $k + ' was given empty.') }
}
# An argument it doesn't take (a parameter misspelt, say) refuses: never a launch without what was meant.
if ($args.Count -gt 0) { Stop-Launch ('it takes no argument ' + $args[0] + '.') }
# A word that follows no parameter is a Remote Control name, and goes with -RemoteControl.
if ($RemoteControlName) {
  if (-not $RemoteControl) { Stop-Launch ('a word on its own (' + $RemoteControlName + ') is a Remote Control name, and goes after -RemoteControl.') }
  if ($RemoteControlName -cnotmatch $AreaName) { Stop-Launch '-RemoteControl takes a name of lowercase letters, digits and hyphens.' }
}
$modes = 0
foreach ($given in $Resume, $Start, $Lane) { if ($given) { $modes++ } }
if ($modes -gt 1) { Stop-Launch 'give one of -Resume, -Start and -Lane.' }
if ($Name -and $modes -eq 0) { Stop-Launch '-Name goes with -Start, -Resume or -Lane.' }
if ($Name -and $Name -cnotmatch $AreaName) { Stop-Launch '-Name takes lowercase letters, digits and hyphens.' }
if ($Color) {
  if ($Colors -cnotcontains $Color) { Stop-Launch ('-Color takes one of: ' + ($Colors -join ', ') + '.') }
  if ($modes -eq 0) { Stop-Launch '-Color goes with -Start, -Resume or -Lane: the color is left for the session by its id.' }
}
if ($Model) {
  if ($Model -cnotmatch $ModelName) { Stop-Launch '-Model takes a model alias or id: lowercase letters, digits, dots and hyphens, the first a letter, at most 63 characters, optionally followed by [1m].' }
  if ($modes -eq 0) { Stop-Launch '-Model goes with -Start, -Resume or -Lane.' }
}
if ($PSBoundParameters.ContainsKey('ConfigDir')) {
  if ($modes -eq 0) { Stop-Launch '-ConfigDir goes with -Resume, -Start or -Lane.' }
  if (@($ConfigDir).Count -lt 1 -or @($ConfigDir).Count -gt 8) { Stop-Launch '-ConfigDir takes 1 to 8 config folders.' }
  foreach ($c in @($ConfigDir)) { if (-not (Test-Shape $c)) { Stop-Launch '-ConfigDir takes absolute folders, with no quote, control character, < > | ? * or /, and no . or .. part.' } }
}
$leftGiven = [bool]($LeftSize -or $LeftMtime -or $LeftExitAt)
if ($leftGiven) {
  if (-not $Resume) { Stop-Launch 'a left record''s stat goes with -Resume.' }
  if ($LeftExitAt) { if ($LeftSize -or $LeftMtime -or $LeftExitAt -cnotmatch $Whole) { Stop-Launch '-LeftExitAt goes alone, a whole number.' } }
  elseif (-not $LeftSize -or -not $LeftMtime -or $LeftSize -cnotmatch $Whole -or $LeftMtime -cnotmatch $Whole) { Stop-Launch '-LeftSize and -LeftMtime go together, whole numbers.' }
}
$config = $null
if ($env:CLAUDE_CONFIG_DIR) { $config = $env:CLAUDE_CONFIG_DIR } elseif ($env:USERPROFILE) { $config = Join-Path $env:USERPROFILE '.claude' }
if ($Lane) {
  if ($Dir) { Stop-Launch '-Lane takes its folder from lanes.json: give no -Dir.' }
  if ($Lane -cnotmatch $AreaName) { Stop-Launch 'a session name is lowercase letters, digits and hyphens.' }
  if ($null -eq $config) { Stop-Launch 'no config folder is known here (CLAUDE_CONFIG_DIR, else %USERPROFILE%\.claude).' }
  $lanesFile = Join-Path $config 'lanes.json'
  if (-not (Test-Path -LiteralPath $lanesFile -PathType Leaf)) { Stop-Launch ('there is no ' + $lanesFile + '.') }
  $doc = $null
  try { $doc = [IO.File]::ReadAllText($lanesFile, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { $doc = $null }
  if ($doc -isnot [Management.Automation.PSCustomObject] -or $doc.v -isnot [ValueType] -or $doc.v -ne 1 -or $doc.lanes -isnot [Management.Automation.PSCustomObject]) { Stop-Launch ($lanesFile + ' is not of its shape.') }
  $entry = $null
  foreach ($p in $doc.lanes.PSObject.Properties) { if ($p.Name -ceq $Lane) { $entry = $p.Value } }
  if ($null -eq $entry) { Stop-Launch ('lanes.json names no session ' + $Lane + '.') }
  if ($entry.session -isnot [string] -or $entry.session -cnotmatch $SessionId) { Stop-Launch ('the entry for ' + $Lane + ' names no conversation by its id.') }
  if (-not (Test-Folder $entry.folder)) { Stop-Launch ('the entry for ' + $Lane + ' names no folder that is there.') }
  # The conversation and its folder come from the entry, never from the name; said, so you know which.
  $Resume = $entry.session
  $Dir = $entry.folder
  if (-not $Name) { $Name = $Lane }
  Write-Host ('claude-launch: -Lane ' + $Lane + ' is conversation ' + $Resume + ', in ' + $Dir + '.')
}
if ($Resume -and $Resume -cnotmatch $SessionId) { Stop-Launch '-Resume takes a session id (a lowercase UUID).' }
if ($Start) {
  if ($Start -cnotmatch $SessionId) { Stop-Launch '-Start takes a session id (a lowercase UUID).' }
  if (-not $Name -or $Name -cnotmatch $AreaName) { Stop-Launch '-Start takes -Name: lowercase letters, digits and hyphens.' }
}
if ($Dir -and -not (Test-Folder $Dir)) { Stop-Launch '-Dir takes an absolute folder that is there, with no quote, control character, semicolon, < > | ? * or /, and no . or .. part.' }
# The first prompt: read once and checked whole (Read-Prompt), as this PowerShell will hand it on, or nothing is started.
$promptArg = $null
if ($PromptFile) {
  if (-not (Test-Shape $PromptFile) -or $PromptFile.IndexOf(';') -ge 0) { Stop-Prompt 'is not an absolute path of the shape -Dir takes (no quote, control character, semicolon, < > | ? * or /, and no . or .. part)' }
  $promptRead = Read-Prompt $PromptFile ($PSVersionTable.PSEdition -ne 'Core')
  if ($null -ne $promptRead.why) { Stop-Prompt $promptRead.why }
  $promptArg = $promptRead.arg
}
# The arguments claude gets: the launch's own; its name (a resume takes --name beside --resume, measured on
# 2.1.352: the prompt box and the terminal title take it over the conversation's own title); Remote Control,
# under its name or the launch's; then '--', quoted so that PowerShell hands it on (a bare -- is PowerShell's
# own, and a function never gets it), and the prompt.
$claudeArgs = @()
if ($Resume) { $claudeArgs += '--resume', $Resume } elseif ($Start) { $claudeArgs += '--session-id', $Start }
if ($Model) { $claudeArgs += '--model', $Model }
if ($Name) { $claudeArgs += '--name', $Name }
if ($RemoteControl) {
  $claudeArgs += '--remote-control'
  if ($RemoteControlName) { $claudeArgs += $RemoteControlName } elseif ($Name) { $claudeArgs += $Name }
}
if ($null -ne $promptArg) { $claudeArgs += '--', $promptArg }
# The config folders the last look reads: this one first, then each -ConfigDir, each once.
$lookIn = @()
if ($Resume -or $Start) {
  if (-not (Test-Shape $config)) { Stop-Launch 'the config folder (CLAUDE_CONFIG_DIR, else %USERPROFILE%\.claude) is not an absolute folder the last look can read.' }
  foreach ($c in @($config) + @($ConfigDir | Where-Object { $null -ne $_ })) {
    $plain = $c
    if ($plain.Length -gt 3) { $plain = $plain.TrimEnd([char]92) }
    if (@($lookIn | Where-Object { $_ -ieq $plain }).Count -eq 0) { $lookIn += $plain }
  }
}

# 2. Windows PowerShell 5.1's own module folders.
if ($PSVersionTable.PSEdition -ne 'Core') {
  # Each element in parentheses: PowerShell's comma binds tighter than +, and would make one path of three.
  $env:PSModulePath = @(([Environment]::GetFolderPath('MyDocuments') + '\WindowsPowerShell\Modules'), ([Environment]::GetFolderPath('ProgramFiles') + '\WindowsPowerShell\Modules'), ([Environment]::GetFolderPath('System') + '\WindowsPowerShell\v1.0\Modules')) -join ';'
}

# 3. The folder, and claude.
if ($Dir) { Set-Location -LiteralPath $Dir }
$exe = $null
if ($env:USERPROFILE) {
  $pinned = Join-Path $env:USERPROFILE '.local\bin\claude.exe'
  if (Test-Path -LiteralPath $pinned -PathType Leaf) { $exe = $pinned }
}
if ($null -eq $exe) {
  $found = @(Get-Command -Name 'claude' -CommandType Application -ErrorAction SilentlyContinue)
  if ($found.Count -gt 0) { $exe = $found[0].Source }
}
if ($null -eq $exe) { Stop-Launch 'no claude.exe was found (in %USERPROFILE%\.local\bin, or on PATH).' }
# A prompt goes to an .exe alone: a .cmd or .bat (an npm install's claude) runs through cmd.exe, which reads the
# prompt's % & | < > ^ as its own. The claude wrapper finds claude by this same rule, in this process, so this covers it.
if ($null -ne $promptArg) { $exeWhy = Get-PromptExeFault $exe; if ($null -ne $exeWhy) { Stop-Prompt $exeWhy } }
# With -Wrapper, the claude wrapper's verified copy: its bytes read once, their SHA-256 checked, and its
# function defined from those same bytes, here at the script's own level (it defines `claude` and does
# nothing else). $wrapperWhy says why it isn't used, when it isn't.
$wrapperWhy = $null
$wrapperClaude = $null
if ($Wrapper) {
  $wrapperPath = $null
  $localFault = Get-ShapeFault $env:LOCALAPPDATA
  if ($null -eq $localFault) { $wrapperPath = Join-Path $env:LOCALAPPDATA ('claude-self-tools\claude-wrapper-' + $WrapperSha256.Substring(0, 8) + '.ps1') }
  $wrapperBytes = $null
  if ($null -eq $wrapperPath) { $wrapperWhy = 'the claude wrapper is not used: %LOCALAPPDATA% ' + $localFault }
  elseif (-not (Test-Path -LiteralPath $wrapperPath -PathType Leaf)) { $wrapperWhy = 'the claude wrapper is not used: its verified copy is not at ' + $wrapperPath + ' (a launch that opens a window puts it there)' }
  else {
    try { $wrapperBytes = [IO.File]::ReadAllBytes($wrapperPath) } catch { $wrapperWhy = 'the claude wrapper is not used: its copy at ' + $wrapperPath + ' could not be read (' + $_.Exception.Message + ')' }
  }
  if ($null -eq $wrapperWhy) {
    $hasher = [Security.Cryptography.SHA256]::Create()
    try { $wrapperGot = [BitConverter]::ToString($hasher.ComputeHash($wrapperBytes)).Replace('-', '').ToLowerInvariant() } finally { $hasher.Dispose() }
    if ($wrapperGot -cne $WrapperSha256) { $wrapperWhy = 'the claude wrapper is not used: the file at ' + $wrapperPath + ' is not the copy this launcher pins (another SHA-256)' }
  }
  if ($null -eq $wrapperWhy) {
    try { . ([scriptblock]::Create([Text.Encoding]::UTF8.GetString($wrapperBytes))) } catch { $wrapperWhy = 'the claude wrapper is not used: its copy at ' + $wrapperPath + ' did not load (' + $_.Exception.Message + ')' }
  }
  # The function just made, kept to be called by itself: by its name, an alias or a function named claude
  # in the session that ran this script would come first.
  if ($null -eq $wrapperWhy) { $wrapperClaude = ${function:claude} }
  if ($null -eq $wrapperWhy -and $null -eq $wrapperClaude) { $wrapperWhy = 'the claude wrapper is not used: its copy at ' + $wrapperPath + ' made no claude function' }
}

# A resume goes to the conversation's newest account copy (Resolve-AccountCopy), said; a left record's stat is the
# asked conversation's, so it is set aside for another. The ones it supersedes are renamed once the last look holds.
$superseded = @()
$asked = $Resume
$global:ClaudeLaunchRedirect = $null
if ($Resume -and $null -ne $config) {
  $copy = Resolve-AccountCopy $Resume (Get-Location).ProviderPath $config
  if ($copy.id -cne $Resume) {
    Write-Host ('claude-launch: conversation ' + $Resume + ' was copied to another account; its newest copy, ' + $copy.id + ', is resumed.')
    $Resume = $copy.id
    $claudeArgs[1] = $Resume
    $leftGiven = $false
  }
  $superseded = @($copy.superseded)
}

# Whether to skip the account prompt, looked before the last look: it may wait 2 seconds for a file.
$skipPrompt = $Resume -and $null -ne $config -and (Test-AccountPrompt $Resume (Get-Location).ProviderPath $config)

# 4. The last look, right before the environment and claude.
if ($Resume -or $Start) {
  $lookId = $Resume
  if ($Start) { $lookId = $Start }
  $why = Get-Live $lookId $lookIn
  if ($null -eq $why -and $leftGiven) {
    $size = $null; $mtime = $null; $exitAt = $null
    if ($LeftExitAt) { $exitAt = [long]$LeftExitAt } else { $size = [long]$LeftSize; $mtime = [long]$LeftMtime }
    $why = Test-Left $lookId $lookIn $size $mtime $exitAt
  }
  if ($null -ne $why) { Stop-Launch ('conversation ' + $lookId + ' is not run here, so that two copies never write it: ' + $why + '.') }
}
# A resume sent to a copy takes the asked conversation's claim lock and color with it, now that the last look holds (Move-Redirect).
# A copy another launch has claimed stops the launch here, before any rename or move.
if ($Resume -and $asked -cne $Resume) { $moveWhy = Move-Redirect $asked $Resume; if ($null -ne $moveWhy) { Stop-Launch $moveWhy } }
# The transcripts the resumed copy supersedes, renamed <id>-old (Rename-Superseded: only while nothing holds each, never over a file).
foreach ($old in $superseded) {
  $moved = Rename-Superseded $old (Get-Location).ProviderPath $config $lookIn $Resume
  if ($null -eq $moved.why) { Write-Host ('claude-launch: ' + $old + '.jsonl, which a copy on another account supersedes, is renamed with an -old name (renamed.jsonl in the state folder says which).') }
  elseif ($moved.done) { Write-Host ('claude-launch: ' + $old + '.jsonl is renamed with an -old name, but ' + $moved.why + '.') }
  else { Write-Host ('claude-launch: ' + $old + '.jsonl is not renamed: ' + $moved.why + '.') }
}

# 5. The launch environment, right before claude. Removed, not set to empty: [NullString]::Value, since
# PowerShell passes $null to a .NET string as "", and PowerShell 7 keeps a variable set to "".
foreach ($n in $Clear) { [Environment]::SetEnvironmentVariable($n, [NullString]::Value, [EnvironmentVariableTarget]::Process) }
foreach ($n in $Drop) { [Environment]::SetEnvironmentVariable($n, [NullString]::Value, [EnvironmentVariableTarget]::Process) }
foreach ($n in $Set.Keys) { [Environment]::SetEnvironmentVariable($n, $Set[$n], [EnvironmentVariableTarget]::Process) }
# A resume Claude Code's account prompt would stop, for two accounts of the person's own list: the variable that skips it, for this claude and what it starts, and said.
if ($skipPrompt) {
  [Environment]::SetEnvironmentVariable($AccountSkip, '1', [EnvironmentVariableTarget]::Process)
  Write-Host ('claude-launch: conversation ' + $Resume + ' was started on another account or organization than this login, ' + $global:AccountSkipBy + ', and that pair is not one Claude Code was told not to ask about again; its account prompt is skipped for this run (' + $AccountSkip + '=1).')
}
if ($Resume -and $null -ne $config -and $global:AccountSkipWhy) { Write-Host ('claude-launch: conversation ' + $Resume + ': whether to skip its account prompt is unknown, so it is not skipped: ' + $global:AccountSkipWhy + '.') }
# The color, for self-color to set at the session's start: written whole, by its id; one that can't be is said, and the session starts all the same.
if ($Color) {
  $colorId = $(if ($Start) { $Start } else { $Resume })
  if ($null -ne (Get-ShapeFault $env:LOCALAPPDATA)) { Write-Host ('claude-launch: the color is not left for the session: %LOCALAPPDATA% ' + (Get-ShapeFault $env:LOCALAPPDATA) + '.') }
  else {
    try {
      $colorPath = Join-Path $env:LOCALAPPDATA ('claude-self-tools\colors\' + $colorId + '.json')
      [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($colorPath))
      $colorTemp = $colorPath + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
      [IO.File]::WriteAllText($colorTemp, ('{"v":1,"color":"' + $Color + '","at":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + '}'))
      try { if ([IO.File]::Exists($colorPath)) { [IO.File]::Replace($colorTemp, $colorPath, [NullString]::Value) } else { [IO.File]::Move($colorTemp, $colorPath) } } catch { [IO.File]::Delete($colorTemp); throw }
    } catch { Write-Host ('claude-launch: the color is not left for the session (' + $_.Exception.Message + '); it starts without it.') }
  }
}

# 6. claude, and its exit code: through the wrapper's `claude` when -Wrapper loaded it, run as from a
# prompt (its own preferences, not this script's), else claude.exe itself. Its arguments as they were
# built, the prompt's quoting already done: PowerShell 7 must hand them on as 5.1 does, unchanged.
$PSNativeCommandArgumentPassing = 'Legacy'
if ($Wrapper -and $null -eq $wrapperWhy) {
  $ErrorActionPreference = 'Continue'
  # Read by the wrapper in the script scope it runs under (this script's, run as a file; the session's, run
  # as a script block), as $script: names it on both sides: hosted (-Hosted, a launch's window), its pane
  # file says hosted, and its refusals name the window. And left by it there: the
  # conversation it resumed last, and a ticket it didn't use. The flag is taken away again once it
  # returns, so a session that ran this script by hand never keeps it for a `claude` typed later.
  $script:ClaudeWrapperHosted = [bool]$Hosted
  $script:ClaudeWrapperLast = $null
  $script:ClaudeWrapperUnused = $null
  $global:ClaudeLaunchLast = $null
  $global:ClaudeLaunchUnused = $null
  try {
    & $wrapperClaude @claudeArgs
  } finally {
    $script:ClaudeWrapperHosted = $null
    # Not left for whatever this session starts next: the variable the account look may have set goes with its claude.
    [Environment]::SetEnvironmentVariable($AccountSkip, [NullString]::Value, [EnvironmentVariableTarget]::Process)
  }
  $code = $LASTEXITCODE
  # For the window that ran this script, in the same process: what the wrapper left. A ticket it didn't
  # use ends this script with exit 3 (WRAPPER_UNUSED_EXIT), which the window takes, with
  # $ClaudeLaunchUnused, as that move's refusal: recorded, and the window kept open.
  $global:ClaudeLaunchLast = $script:ClaudeWrapperLast
  $global:ClaudeLaunchUnused = $script:ClaudeWrapperUnused
  if ($null -ne $script:ClaudeWrapperUnused) { exit 3 }
  exit $code
}
if ($Wrapper) { Write-Host ('claude-launch: ' + $wrapperWhy + '. Claude starts directly, so a restart from this session opens in a new window or tab.') }
& $exe @claudeArgs
# The account look's variable goes with its claude: a script run by hand never leaves it for the next claude typed.
[Environment]::SetEnvironmentVariable($AccountSkip, [NullString]::Value, [EnvironmentVariableTarget]::Process)
exit $LASTEXITCODE
