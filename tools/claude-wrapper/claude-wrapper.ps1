# claude-wrapper.ps1: restart in the same tab, for Claude Code in PowerShell on Windows.
#
# Part of claude-code-self-tools (tools/claude-wrapper/claude-wrapper.ps1). Dot-source it from your
# PowerShell profile ($PROFILE), so that typing `claude` runs the function below:
#
#   . "$env:LOCALAPPDATA\claude-self-tools\claude-wrapper.ps1"
#
# That is for the `claude` you type. A window that self-restart or self-switch opens needs none of it:
# the plugins carry this same file, pinned by its SHA-256 (WRAPPER_SCRIPT_SHA256), put it beside
# claude-launch.ps1 as claude-wrapper-<the first 8 hex digits of that SHA-256>.ps1, and the window's
# claude-launch.ps1 -Wrapper runs claude through that copy, checked byte for byte, whatever the execution
# policy. Your copy here is never read by a launch. Both write the pane file of version 5 (the window's
# adds "hosted": true) and read the same ticket (version 1).
#
# What it does:
# - It runs the real claude.exe with your arguments, in this tab, and waits for it, as before.
# - It gives this run a fresh token, CLAUDE_PANE_TOKEN, which claude inherits, and writes a pane file,
#   %LOCALAPPDATA%\claude-self-tools\panes\<token>.json (version 5), naming this PowerShell by its
#   process id and start time. self-restart and self-switch leave this tab a ticket only when claude's
#   parent process is that one; otherwise they open a new window, as they do without this function.
# - When claude exits, it looks for that ticket, panes\<token>.next.json, and deletes it before anything
#   else. It uses it only when the ticket is for this token, names a conversation by its id and the
#   claim on it, is at most 120 seconds old, names an existing folder whose project holds that
#   conversation's transcript (by name; it is never read), and names its config folders, if it does,
#   as absolute folders, its left record's stat, if it does, as whole numbers, and its Remote Control
#   name, if it does, as a session name (lowercase letters, digits and hyphens); when the claim lock
#   on that conversation names the ticket's claim; and when, read again right before claude runs, no
#   running Claude Code holds the conversation (the same last look a switch's window and slot take), in
#   this tab's own config folder or any the ticket names: a switch that reads more than one gets the
#   same look here as in its window; and, for a switch back to a conversation left moments ago (one that
#   rests on a left record), its transcript is as the record says, unchanged since. Then it runs
#   claude --resume <id> in that folder, in this tab, with --model <model> (a model alias or id), --name <name> and
#   --remote-control <name> when the ticket names them, and loops: a resumed session can restart again.
#   At most 30 resumes within any hour, never a fourth within 30 seconds, and never a ninth in a row
#   when each of the 8 before it ended within 5 minutes of its start: those stop a loop. One run of 5
#   minutes or more starts that count again, and nothing caps a tab's resumes in all, so a long-lived
#   session keeps coming back in its tab. The times are the machine's monotonic clock, never the wall
#   clock. A ticket it doesn't use is said in one line, and you are back at the prompt, where typing
#   claude starts afresh.
# - In a window claude-launch.ps1 opened (claude-launch.ps1 -Wrapper -Hosted, which only that window's
#   script passes, sets $ClaudeWrapperHosted in its own scope first), the caps are the same, said of
#   the window. Its pane file says it is hosted ("hosted": true), so a move out of it goes to the place
#   placement.json names first, when it names one. And it leaves the script that called it two values:
#   $ClaudeWrapperLast, the conversation it resumed last and its folder, and $ClaudeWrapperUnused, a
#   ticket it didn't use and why, so that window can name the right conversation, record the refusal and
#   stay open for you to read it. In your profile they are two harmless variables of your session.
# - A resumed claude gets no argument but --resume <id>, --model <model> when its ticket names a model,
#   --name <name> when its ticket names the session's
#   name, and --remote-control <name> when it names one (a move out of a session with Remote Control on: it
#   connects under the session's own name from its first connect), and the environment a new session would:
#   the variables Claude Code sets in the processes it starts are cleared, NO_COLOR among them, and
#   CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1 and CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1 are set (the
#   launch environment, as claude-launch.ps1 sets it). WT_SESSION and WT_PROFILE_ID are left alone. When
#   Claude Code's account prompt would stop the resume and both accounts are in the person's own list
#   (Test-AccountPrompt, as claude-launch.ps1 takes it), CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 is set for that claude
#   and what it starts, and said, and removed again once it returns. When the look can't read a file, it says which.
# - When it returns, your environment and folder are as they were, and the pane file is gone.
# - With no LOCALAPPDATA (an SSH or remoting shell), it just runs claude: no token, no pane file.

function claude {
  # Reads of a property a ticket may lack are plain $null here, whatever mode the profile set.
  Set-StrictMode -Off
  # The real claude.exe: the native installer's, else the first on PATH. Applications only, never
  # this function, so it can't call itself.
  $exe = if ($env:USERPROFILE) { Join-Path $env:USERPROFILE '.local\bin\claude.exe' }
  if (-not $exe -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) {
    $exe = Get-Command -Name 'claude' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
  }
  if (-not $exe) { Write-Host 'claude: no claude.exe was found.'; return }

  $config = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } elseif ($env:USERPROFILE) { Join-Path $env:USERPROFILE '.claude' }
  # With no LOCALAPPDATA (an SSH or remoting shell, some service accounts), or no config folder, there
  # is nowhere to keep a pane file or look for a transcript: claude just runs, as without this function.
  if (-not $env:LOCALAPPDATA -or -not $config) {
    if ($MyInvocation.ExpectingInput) { $input | & $exe @args } else { & $exe @args }
    return
  }
  $state = Join-Path $env:LOCALAPPDATA 'claude-self-tools'
  $panes = Join-Path $state 'panes'
  # Hosted by claude-launch.ps1 -Wrapper (set in the calling script's own scope), or typed at a prompt.
  $hosted = $script:ClaudeWrapperHosted -eq $true
  # Typed at a prompt or hosted: at most $hourCap resumes within any $hourSecs, never a fourth within
  # $guardSecs, and never more than $loopCap in a row whose sessions each ended within $shortSecs of their
  # start, which is a restart loop. One run as long or longer starts that count again, so a long-lived
  # session's tab, which restarts for real reasons, is never stranded. Every age is in Stopwatch ticks,
  # the monotonic clock: a wall clock set back never makes old resumes read as recent.
  $hourCap = 30
  $hourSecs = 3600
  $guardSecs = 30
  $loopCap = 8
  $shortSecs = 300
  $shortSaid = if ($shortSecs % 60 -eq 0) { "$($shortSecs / 60) minutes" } else { "$shortSecs seconds" }
  $ticks = [Diagnostics.Stopwatch]::Frequency
  $place = if ($hosted) { 'window' } else { 'tab' }
  $uuid = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z'
  $claim = '^launch:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z'
  # A ticket's Remote Control name: a session name, as claude-launch.ps1's -RemoteControl takes one.
  $areaName = '^[a-z0-9][a-z0-9-]{0,39}\z'
  # A ticket's model: an alias or an id, as claude-launch.ps1's -Model takes one.
  $modelName = '^[a-z][a-z0-9.-]{0,62}(\[1m\])?\z'
  # Set by Claude Code in the processes it starts, and NO_COLOR: a resumed claude must not inherit them.
  $markers = 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_BRIDGE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_REMOTE_SESSION_ID', 'CLAUDE_JOB_DIR', 'AI_AGENT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS', 'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG', 'NO_COLOR'
  # Set for a resumed claude: LAUNCH_ENV_SET in the plugins' machine code, as claude-launch.ps1 sets it.
  $launchSet = [ordered]@{ CLAUDE_CODE_FORCE_SESSION_PERSISTENCE = '1'; CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP = '1' }
  # Everything this function changes in the environment, kept to be put back when it returns.
  $names = @('CLAUDE_PANE_TOKEN') + @($launchSet.Keys) + $markers
  $saved = @{}
  foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name) }
  $isNumber = { param($x) $x -is [int] -or $x -is [long] -or $x -is [double] -or $x -is [decimal] }
  # A ticket's config folders: 1 to 8, each an absolute folder of at most 240 characters with no quote
  # or control character (the rule its own folder is read by).
  $isFolders = { param($list) $list -is [array] -and $list.Count -ge 1 -and $list.Count -le 8 -and @($list | Where-Object { $_ -isnot [string] -or $_.Length -gt 240 -or $_ -cnotmatch '^[A-Za-z]:\\' -or $_ -match '[\x00-\x1f"''\u2018-\u201e]' }).Count -eq 0 }
  # A ticket's left record stat: { size, mtime } or { exitAt }, whole numbers, nothing else.
  $isWhole = { param($x) (& $isNumber $x) -and $x -ge 0 -and [math]::Floor([double]$x) -eq [double]$x }
  $isLeft = { param($l) if ($l -isnot [Management.Automation.PSCustomObject]) { return $false }; $keys = @($l.PSObject.Properties | ForEach-Object { $_.Name } | Sort-Object) -join ','; return (($keys -ceq 'mtime,size' -and (& $isWhole $l.size) -and (& $isWhole $l.mtime)) -or ($keys -ceq 'exitAt' -and (& $isWhole $l.exitAt))) }

  # Whether a running Claude Code holds conversation $id now: $null when none does, else why. The last
  # look a switch's window and the slot runner take before claude runs (RECHECK in the plugins' machine
  # code), line for line: the session registries and every process's command line, read again.
  # Anything it can't read counts as held.
  function Get-Live($id, $configDirs) {
    $ErrorActionPreference = 'Stop'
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

  # Whether conversation $id's transcript changed since the left record the ticket carries said how it
  # was left: $null when it didn't, else why. The window's last look for a move that rests on a left
  # record (LEFT_RECHECK in the plugins' machine code), line for line, after Get-Live found nothing.
  # Anything it can't read counts as changed.
  function Test-Left($id, $configDirs, $leftSize, $leftMtime, $leftExitAt) {
    $ErrorActionPreference = 'Stop'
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

  # Whether to skip Claude Code's account prompt for the resume: claude-launch.ps1's Test-AccountPrompt (ACCOUNT_CHECK in
  # the plugins' machine code), line for line: only when the prompt would show and both accounts are in the person's own
  # list (skip-owners.json). With no list file nothing is read or said. Else a file that is missing, locked, empty or
  # half-written is read again, for 2 seconds each.
  # Anything it still can't read answers $false, no skip, with the file named in $global:AccountSkipWhy; so does an empty list.
  function Test-AccountPrompt($id, $folder, $config) {
    $ErrorActionPreference = 'Stop'
    try {
      $acctId = '[A-Za-z0-9-]{8,64}'
      $str = '"[^"\\]*(?:\\.[^"\\]*)*"'
      $any = '(?>[{\[](?>[^{}\[\]"]+|' + $str + '|(?<d>[{\[])|(?<-d>[}\]]))*(?(d)(?!))[}\]])'
      $own = '\A\{\s*(?>(?:(?<k>' + $str + ')\s*:\s*(?<v>' + $str + '|' + $any + '|true|false|null|-?\d[\d.eE+-]*)\s*(?:,\s*(?=")|(?=\})))*)\}\z'
      $at = { param([string]$json, $key) $m = [regex]::Match($json, $own); if (-not $m.Success) { return }; $k = @($m.Groups['k'].Captures | ForEach-Object { $_.Value }); if (@($k -cmatch '\\u').Count -eq 0 -and @($k -ceq $key).Count -eq 1) { $m.Groups['v'].Captures[[array]::IndexOf($k, $key)].Value } else { '' } }
      $uuid = { param($json, $key) [regex]::Match("$(& $at $json $key)", '\A"(' + $acctId + ')"\z') }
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
            for ($n = 0; $n -lt 2000; $n++) { $row = $reader.ReadLine(); if ($null -eq $row) { break }; if ($row -cmatch '"session-owner"' -and (& $at $row '"type"') -ceq '"session-owner"') { $a = & $uuid $row '"accountUuid"'; $o = & $uuid $row '"organizationUuid"'; if ($a.Success -and $o.Success) { $owner = @($a.Groups[1].Value, $o.Groups[1].Value) } else { $owner = '' }; break } }
          } finally { $stream.Dispose() }
        } catch { $whole = $false }
        if ($null -ne $owner -or $whole -or $clock.ElapsedMilliseconds -ge 2000) { break }
        Start-Sleep -Milliseconds 200
      }
      if (-not $owner) { if ($null -ne $owner) { $global:AccountSkipWhy = 'the conversation''s first owner row names no single account' } elseif (-not $whole) { $global:AccountSkipWhy = 'the conversation''s transcript could not be read whole' }; return $false }
      $accountFile = $(if ($env:CLAUDE_CONFIG_DIR) { Join-Path $env:CLAUDE_CONFIG_DIR '.claude.json' } else { Join-Path $env:USERPROFILE '.claude.json' })
      $clock.Restart()
      while ($true) {
        $text = ''
        try {
          $stream = [IO.File]::Open($accountFile, [IO.FileMode]::Open, [IO.FileAccess]::Read, $share)
          try { $text = (New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)).ReadToEnd().Trim() } finally { $stream.Dispose() }
        } catch { $text = '' }
        $login = & $at $text '"oauthAccount"'
        $a = & $uuid $login '"accountUuid"'
        $o = & $uuid $login '"organizationUuid"'
        $whole = $null -ne $login
        if ($whole -and $a.Success -and $o.Success) { break }
        if ($clock.ElapsedMilliseconds -ge 2000) { $global:AccountSkipWhy = $(if ($whole) { '.claude.json names no single signed-in account' } else { '.claude.json could not be read whole' }); return $false }
        Start-Sleep -Milliseconds 200
      }
      if ($a.Groups[1].Value -ceq $owner[0] -and $o.Groups[1].Value -ceq $owner[1]) { return $false }
      $pair = 'login:' + $owner[0] + ':' + $owner[1] + '>login:' + $a.Groups[1].Value + ':' + $o.Groups[1].Value
      if ([regex]::IsMatch($text, '"' + [regex]::Escape($pair) + '"\s*:\s*true')) { return $false }
      $clock.Restart()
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

  # This run: a fresh token, and the pane file naming this PowerShell by its process id and start time.
  # If it can't be written, claude runs all the same, without a token: a restart opens a new window.
  $token = [guid]::NewGuid().ToString()
  $paneFile = Join-Path $panes "$token.json"
  $ticketFile = Join-Path $panes "$token.next.json"
  try {
    [void][IO.Directory]::CreateDirectory($panes)
    # Files a closed tab left behind (its PowerShell is gone), once they are a day old.
    foreach ($old in @(Get-ChildItem -LiteralPath $panes -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-1) })) {
      $owner = $null
      try { $owner = [IO.File]::ReadAllText($old.FullName) | ConvertFrom-Json } catch { }
      if (-not ((& $isNumber $owner.pid) -and (Get-Process -Id $owner.pid -ErrorAction SilentlyContinue))) { Remove-Item -LiteralPath $old.FullName -Force -ErrorAction SilentlyContinue }
    }
    $started = [string](Get-Process -Id $PID).StartTime.ToFileTimeUtc()
    $paneText = [ordered]@{ v = 5; pid = $PID; started = $started }
    if ($hosted) { $paneText['hosted'] = $true }
    [IO.File]::WriteAllText($paneFile, (ConvertTo-Json -Compress -InputObject $paneText))
    $env:CLAUDE_PANE_TOKEN = $token
  } catch {
    Write-Host "claude: this tab's pane file was not written ($($_.Exception.Message)), so a restart opens a new window."
  }

  $resumes = @()
  # Set when this ticket's Move-Redirect ran: the global's value before it, given back once the ticket is done.
  $redirectSaved = $false; $redirectBefore = $null
  # The resumes in a row whose session each ended within $shortSecs of its start.
  $shortRuns = 0
  $code = 0
  Push-Location
  try {
    if ($MyInvocation.ExpectingInput) { $input | & $exe @args } else { & $exe @args }
    $code = $LASTEXITCODE
    while (Test-Path -LiteralPath $ticketFile -PathType Leaf) {
      # Used once: read, then deleted before anything in it is checked or run.
      $text = $null
      try { $text = [IO.File]::ReadAllText($ticketFile) } catch { }
      $deleted = $true
      try { [IO.File]::Delete($ticketFile) } catch { $deleted = $false }
      $t = $null
      try { $t = $text | ConvertFrom-Json } catch { }
      $age = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $(if (& $isNumber $t.at) { $t.at } else { 0 })
      # A renamed -old id reaches its copy before the ticket is judged: the hops of Resolve-AccountCopy (renamed.jsonl's last line
      # per hop, followed up to 8 times), so the lock, the transcript check and the last look read the copy.
      if ($t -is [Management.Automation.PSCustomObject] -and $t.resume -is [string] -and $t.resume -cmatch $uuid -and $t.dir -is [string] -and $t.dir -cmatch '^[A-Za-z]:\\' -and $t.dir -notmatch '[\x00-\x1f"''\u2018-\u201e]' -and $null -ne $state) {
        $asked = $t.resume
        $renamedProject = Join-Path $config ('projects\' + ($t.dir -replace '[^A-Za-z0-9]', '-'))
        $seen = @{}; $seen[$t.resume] = $true
        for ($hop = 0; $hop -lt 8 -and -not (Test-Path -LiteralPath (Join-Path $renamedProject ($t.resume + '.jsonl')) -PathType Leaf); $hop++) {
          $next = $null
          try { foreach ($line in [IO.File]::ReadAllLines((Join-Path $state 'renamed.jsonl'), [Text.Encoding]::UTF8)) { if ($line.Contains($t.resume + '.jsonl')) { $r = $null; try { $r = $line | ConvertFrom-Json } catch { $r = $null }; if ($null -ne $r -and $r -is [Management.Automation.PSCustomObject] -and $line.TrimStart().StartsWith('{') -and $r.from -ceq ($t.resume + '.jsonl') -and $r.resumed -is [string] -and $r.resumed -cmatch ('^' + $uuid + '\z')) { $next = $r.resumed } } } } catch { $next = $null }
          if ($null -eq $next -or $seen.ContainsKey($next)) { break }
          $seen[$next] = $true
          $t.resume = $next
        }
        if ($t.resume -cne $asked) { Write-Host "claude: $asked was renamed -old (an account copy supersedes it); resuming $($t.resume)." }
      }
      # The claim lock on the conversation: a switch or restart took it, and the ticket names it.
      $lock = $null
      if ($t.resume -is [string] -and $t.resume -cmatch $uuid) { try { $lock = [IO.File]::ReadAllText((Join-Path $state "claims\$($t.resume).lock")) | ConvertFrom-Json } catch { } }
      $now = [Diagnostics.Stopwatch]::GetTimestamp()
      $why = if (-not $deleted) { 'it could not be deleted' }
        elseif ($t -isnot [Management.Automation.PSCustomObject] -or $text -notmatch '^\s*\{') { 'it is not a JSON object' }
        elseif ($t.cancelled -is [bool] -and $t.cancelled) { 'it was withdrawn' }
        elseif (-not ((& $isNumber $t.v) -and $t.v -eq 1)) { 'it is not version 1' }
        elseif ($t.token -isnot [string] -or $t.token -cne $token) { 'it is for another tab' }
        elseif ($t.resume -isnot [string] -or $t.resume -cnotmatch $uuid) { 'it names no conversation by its id' }
        elseif ($t.by -isnot [string] -or $t.by -cnotmatch $claim) { 'it names no claim' }
        elseif (-not (& $isNumber $t.at) -or $age -gt 120000 -or $age -lt -5000) { 'its time is not within the last 120 seconds' }
        elseif ($t.dir -isnot [string] -or $t.dir -cnotmatch '^[A-Za-z]:\\' -or $t.dir -match '[\x00-\x1f"''\u2018-\u201e]' -or -not (Test-Path -LiteralPath $t.dir -PathType Container)) { 'its folder is not an existing folder' }
        elseif ($null -ne $t.configDirs -and -not (& $isFolders $t.configDirs)) { 'its config folders are not absolute folders' }
        elseif ($null -ne $t.left -and -not (& $isLeft $t.left)) { 'its left record''s stat is not a size and a time, or an exit time' }
        elseif ($null -ne $t.rc -and ($t.rc -isnot [string] -or $t.rc -cnotmatch $areaName)) { 'its Remote Control name is not a session name' }
        elseif ($null -ne $t.name -and ($t.name -isnot [string] -or $t.name -cnotmatch $areaName)) { 'its name is not a session name' }
        elseif ($null -ne $t.model -and ($t.model -isnot [string] -or $t.model -cnotmatch $modelName)) { 'its model is not a model alias or id' }
        elseif (-not (Test-Path -LiteralPath (Join-Path $config ('projects\' + ($t.dir -replace '[^A-Za-z0-9]', '-') + '\' + $t.resume + '.jsonl')) -PathType Leaf)) { "no transcript of it is under its folder's project" }
        elseif ($null -eq $lock -or $lock.by -cne $t.by) { 'the claim lock on that conversation does not name this ticket' }
        elseif (@($resumes | Where-Object { ($now - $_) / $ticks -lt $hourSecs }).Count -ge $hourCap) { "this $place resumed $hourCap times within the last hour" }
        elseif ($shortRuns -ge $loopCap) { "this $place resumed $loopCap times in a row, each session ending within $shortSaid of its start, which is a restart loop; typing claude again starts the count afresh" }
        elseif (@($resumes | Where-Object { ($now - $_) / $ticks -lt $guardSecs }).Count -ge 3) { "this $place resumed 3 times within $guardSecs seconds" }
      # The last look, right before claude runs: is the conversation open anywhere now? In this tab's own
      # config folder and every one the ticket names, as the switch read them: reading more registries
      # can only find the conversation held, never free it. Then, for a move that rests on a left record,
      # its transcript as the record says.
      # First, the conversation's newest account copy (Resolve-AccountCopy, as claude-launch.ps1 takes it): the one resumed,
      # said; a left record's stat is the ticket's conversation's, so it is set aside for another.
      $resumeId = $t.resume
      $superseded = @()
      if ($null -eq $why) {
        $copy = Resolve-AccountCopy $t.resume $t.dir $config
        if ($copy.id -cne $t.resume) { Write-Host "claude: $($t.resume) was copied to another account; its newest copy, $($copy.id), is resumed."; $resumeId = $copy.id }
        $superseded = @($copy.superseded)
      }
      if ($null -eq $why) {
        # Whether to skip the account prompt, looked before the last look: it may wait 2 seconds for each file.
        $skipPrompt = Test-AccountPrompt $resumeId $t.dir $config
        $lookIn = @($config)
        if ($null -ne $t.configDirs) { foreach ($dir in @($t.configDirs)) { if (@($lookIn | Where-Object { $_.TrimEnd('\') -eq $dir.TrimEnd('\') }).Count -eq 0) { $lookIn += $dir } } }
        $why = Get-Live $resumeId $lookIn
        if ($null -eq $why -and $null -ne $t.left -and $resumeId -ceq $t.resume) { $why = Test-Left $t.resume $lookIn $t.left.size $t.left.mtime $t.left.exitAt }
      }
      # A resume sent to a copy takes the asked conversation's claim lock and color with it, now that the last look holds
      # (Move-Redirect). A copy another launch claimed stops this ticket's launch: nothing is started, and nothing is renamed.
      # The global is saved here and given back after this ticket's claude (or on a refusal): a window's own give-back never
      # points at a ticket's copy, and the value does not carry to the next ticket.
      if ($null -eq $why -and $resumeId -cne $t.resume) {
        $redirectBefore = $global:ClaudeLaunchRedirect
        $redirectSaved = $true
        $moveWhy = Move-Redirect $t.resume $resumeId
        if ($null -ne $moveWhy) { $why = $moveWhy.TrimEnd('.') }
      }
      if ($null -ne $why) {
        if ($redirectSaved) { $global:ClaudeLaunchRedirect = $redirectBefore; $redirectSaved = $false }
        $hint = if ($t.resume -is [string] -and $t.resume -cmatch $uuid) { " Once it is safe, resume it yourself: claude --resume $($t.resume)" } else { '' }
        Write-Host "claude: the ticket to resume a session in this tab was not used: $why.$hint"
        # For the script that called this function (claude-launch.ps1 in a window): the ticket not used, and why.
        $script:ClaudeWrapperUnused = [pscustomobject]@{ why = $why; resume = $(if ($t.resume -is [string] -and $t.resume -cmatch $uuid) { $t.resume } else { $null }); by = $(if ($t.by -is [string] -and $t.by -cmatch $claim) { $t.by } else { $null }); dir = $(if ($t.dir -is [string]) { $t.dir } else { $null }) }
        break
      }
      $resumes += [Diagnostics.Stopwatch]::GetTimestamp()
      # For the script that called this function: the conversation resumed last, and its folder.
      $script:ClaudeWrapperLast = [pscustomobject]@{ resume = $resumeId; dir = $t.dir }
      # The transcripts the resumed copy supersedes, renamed -old (Rename-Superseded: only while nothing holds each).
      foreach ($old in $superseded) {
        $moved = Rename-Superseded $old $t.dir $config $lookIn $resumeId
        if ($null -eq $moved.why) { Write-Host "claude: $old.jsonl, which a copy on another account supersedes, is renamed with an -old name (renamed.jsonl in the state folder says which)." } elseif ($moved.done) { Write-Host "claude: $old.jsonl is renamed with an -old name, but $($moved.why)." } else { Write-Host "claude: $old.jsonl is not renamed: $($moved.why)." }
      }
      # The environment a new session gets: Claude Code's markers and NO_COLOR removed (not set to empty,
      # which PowerShell 7 keeps), then the launch environment's set: transcripts on, shells not reaped.
      foreach ($name in $markers) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
      foreach ($name in $launchSet.Keys) { Set-Item -LiteralPath "Env:$name" -Value $launchSet[$name] }
      Set-Location -LiteralPath $t.dir
      # The account prompt Claude Code would stop this resume at, for two accounts of the person's own list: skipped for this claude and what it starts, and said.
      if ($skipPrompt) {
        Set-Item -LiteralPath 'Env:CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG' -Value '1'
        Write-Host "claude: $resumeId was started on another account or organization than this login, $($global:AccountSkipBy); its account prompt is skipped for this run (CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1)."
      }
      if ($global:AccountSkipWhy) { Write-Host "claude: ${resumeId}: whether to skip its account prompt is unknown, so it is not skipped: $($global:AccountSkipWhy)." }
      Write-Host "Resuming $resumeId here, in $($t.dir)."
      $runStart = [Diagnostics.Stopwatch]::GetTimestamp()
      # The session's name, when the ticket names it: --name beside --resume (measured on 2.1.352: the prompt box and
      # the terminal title take it). Remote Control under that name, when the move turns it on: --remote-control
      # <name>, so it connects under it from its first connect.
      $named = @()
      if ($null -ne $t.name) { $named = @('--name', $t.name) }
      $remote = @()
      if ($null -ne $t.rc) { $remote = @('--remote-control', $t.rc) }
      $modeled = @()
      if ($null -ne $t.model) { $modeled = @('--model', $t.model) }
      & $exe --resume $resumeId @modeled @named @remote
      $code = $LASTEXITCODE
      Remove-Item -LiteralPath 'Env:CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG' -ErrorAction SilentlyContinue
      if ($redirectSaved) { $global:ClaudeLaunchRedirect = $redirectBefore; $redirectSaved = $false }
      if (([Diagnostics.Stopwatch]::GetTimestamp() - $runStart) / $ticks -lt $shortSecs) { $shortRuns++ } else { $shortRuns = 0 }
    }
  } finally {
    Pop-Location
    if ($redirectSaved) { $global:ClaudeLaunchRedirect = $redirectBefore }
    foreach ($name in $names) {
      if ($null -eq $saved[$name]) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue } else { Set-Item -LiteralPath "Env:$name" -Value $saved[$name] }
    }
    Remove-Item -LiteralPath $paneFile, $ticketFile -Force -ErrorAction SilentlyContinue
  }
  $global:LASTEXITCODE = $code
}
