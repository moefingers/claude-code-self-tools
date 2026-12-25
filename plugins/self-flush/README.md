Windows only. Elsewhere this plugin registers no command and no tool, says one line once per machine, and does nothing.

# self-flush

Install: `/plugin install self-flush@claude-code-self-tools` (the marketplace is `moefingers/claude-code-self-tools`).

Windows keeps the files it has read in a system cache that can hold most of the memory. Emptying it needs administrator rights. This plugin lets you set that up once; after that, emptying the cache asks for no permission and raises no prompt.

- **`/FlushFileCacheSetup`**: you type it once. Windows asks for permission, and you press Yes. It makes a scheduled task that runs a fixed script as SYSTEM.
- **`/FlushFileCache`**: yours, any time (it runs at once, even while a turn runs). It starts that task, waits for the task's log line while the task runs, and prints one line: `Free memory: 6.0 GB → 10.4 GB.`
- **The tool `flush_file_cache`**: for sessions. It reads the free memory and the cache's size first. With plenty free (at least 8 GB and a quarter of all memory) it does not run, and says so with the numbers, unless it is called with `force: true`. It answers the free memory before and after. A second call within 60 seconds of a finished run answers with that run. It never sets anything up: with no task there it says to ask you to type `/FlushFileCacheSetup`. A subagent can't call it: it asks its session to.

### How long it waits

A flush can take minutes on some PCs. The wait reads the task's state and the log's last line every 2 seconds.

- **The command** waits while the task runs, about 17 minutes at most (past the task's 15-minute limit), in up to two PowerShell processes that each wait 8 to 8.5 minutes and are cut off at 10.
- **The tool** waits about a minute (70 seconds by the clock at most), in one process cut off at 90 seconds, so that a session is not held.
- A task that isn't running and has written no new line ends either wait: at once when it was seen running, else after a minute. A state that can't be read counts as unknown: the wait ends on 5 such reads in a row, or, where none was ever read, after watching the log for a minute.
- A wait that ends with the task still running says `Still running since 20:41.` and to ask again later. The next call, command or tool, within an hour starts nothing: it waits for that run, or reports it when it has finished. The tool's answer then says that no new flush was made and to call again for one. (When a later run has already been cut off, or the PC's clock was set back, that report can be of another run.)
- A call while the task runs, however it was started, joins that run and starts nothing. (The tool reads the memory first, so with plenty free and no run of its own to report it says it did not run.)
- A run Windows ended with no log line (the task's last result 267014) is named: Windows ended the flush, most likely at the task's time limit, so it may not have finished. `/FlushFileCacheSetup update` gives a task with a shorter limit 15 minutes; it refuses a setup made by hand, and [By hand](#by-hand-where-the-setup-is-blocked) has the steps for that case.

Not Windows (Linux, macOS, WSL, a hosted session): at each session start the plugin asks where the session runs first. Only on Windows does it register the two commands and the tool. A platform Claude Code doesn't name counts as Windows only when its `OS` variable says `Windows_NT`. Elsewhere it says, once per machine: "self-flush is for Windows only, so it adds nothing here. Linux and macOS hand this memory back by themselves. You can uninstall it." Each part that would start a process asks again, and refuses with the same words.

## The setup

`/FlushFileCacheSetup` runs only for a line typed in the terminal (`e.origin.kind === 'composer'`), never for a plugin, a session or a phone. A program that runs Claude Code in a terminal of its own can type the line too; the prompt that follows is the same fixed one. A program already running as you can also rewrite this plugin, or raise a Windows prompt of its own before the real one. Nothing here can stop that, as with every permission prompt, so press Yes only to the one the plugin describes: one prompt, named "Windows Command Processor", from Microsoft, whose details start with `"C:\Windows\System32\cmd.exe" /d /s /c "cd /d C:\Windows\System32`; press No to any other. `/FlushFileCacheSetup update` replaces a setup that is another version, a task set up by hand, outside this plugin, under the same names, included; without `update`, such a setup is left as it is, and the command says it works. `update` also sets up again a setup that already matches, which gives a task with a 5-minute limit 15.

1. It reads what stands, from outside the elevated side (Windows PowerShell as you): the task's action, its principal, its security descriptor, the installed script's SHA-256, and the owner and rights of the script's file and both folders. The same setup: without `update`, it says so and changes nothing.
2. It asks you first, with the answers Continue and Stop: what is made (a task that runs a script with full system rights, where, and that it can be undone) and which prompt to press Yes to. Anything but Continue changes nothing and says so. After Continue it writes its setup script, `setup.ps1`, in the plugin's data folder, and asks Windows to run one command elevated.
3. When the command has ended it reads the result from outside again: the task, its descriptor and owner, the script's hash, and the owner and rights of the script's file and both folders. It prints what was set up and where, and how to undo it.

A setup with no answer after 3 minutes is said to be that, and may still finish; `/FlushFileCacheSetup` later shows what stands. An `update` over a matching setup that doesn't succeed says what stands now.

4. If you press No, or the prompt can't show, it says so and prints the one line to paste in a terminal opened as administrator (Win+X, then Terminal (Admin)). That line is the same command. When the elevated side refuses, each refusal ends with an exit code of its own (3, 4 to 13, and 1 for any other error; a window closed before the end reads as that, not as No). Exit code 12 leaves a task that is not what was set, so the plugin prints the undo lines it points to. Refusals 6 and 7 can come after the first folder was made or closed: that folder stays, closed to users. The plugin says in plain words what it found and the way on (`REFUSALS` in `hooks/flush.ts`). No refusal is a dead end.

### On a company-managed PC

Security software on a PC an organization manages may block the setup. Windows then answers "Access is denied" even after you press Yes on its prompt, and the line to paste in a terminal opened as administrator fails the same way. The elevated command has the shape such software is built to stop (cmd.exe emptying .NET's variables, then PowerShell with `-ExecutionPolicy Bypass` and an encoded script), though it does no harm. On such a PC, ask whoever manages it to allow it, or uninstall the plugin there.

### By hand, where the setup is blocked

**Only with the approval of whoever manages this PC, for making this setup on it by hand.** These steps make what the setup makes, as plain commands. If a step is blocked, stop there, and take it back to whoever manages the PC.

Paste each block whole. It stops at its first failure; go on only when it ends as its step says.

1. In an ordinary PowerShell window of your own (not as administrator), read your account's SID, and keep it for step 5:

   ```powershell
   [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
   ```

2. Open **Windows PowerShell** (not PowerShell 7) as administrator, and do the rest there. These steps start from nothing: no `MachineAdmin` folder in Program Files, in ProgramData or in Task Scheduler. This must print `True`. Otherwise stop, and have an administrator look at what is there.

   ```powershell
   & {
     $ErrorActionPreference = 'Stop'
     $env:PSModulePath = 'C:\Windows\System32\WindowsPowerShell\v1.0\Modules'
     if (Test-Path -LiteralPath 'C:\Program Files\MachineAdmin') { throw 'C:\Program Files\MachineAdmin is already there: stop.' }
     if (Test-Path -LiteralPath 'C:\ProgramData\MachineAdmin') { throw 'C:\ProgramData\MachineAdmin is already there: stop.' }
     $service = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD'))
     $service.Connect()
     if (@($service.GetFolder('\').GetFolders(0) | ForEach-Object { $_.Name }) -contains 'MachineAdmin') { throw 'The Task Scheduler folder \MachineAdmin is already there: stop.' }
     'True'
   }
   ```

3. Make the script's folder and copy the script into it. Put your user folder and the plugin's version in `$Source`. Copy the file, never move it: a moved file keeps the rights it had in your folder. This must end with `True`.

   ```powershell
   & {
     $ErrorActionPreference = 'Stop'
     $env:PSModulePath = 'C:\Windows\System32\WindowsPowerShell\v1.0\Modules'
     $Source = 'C:\Users\<you>\.claude\plugins\cache\claude-code-self-tools\self-flush\<version>\script\flush-file-cache.ps1'
     $Dir = 'C:\Program Files\MachineAdmin'
     $Script = 'C:\Program Files\MachineAdmin\flush-file-cache.ps1'
     if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { throw 'No file at $Source: put your user folder and the plugin''s version in it.' }
     if (Test-Path -LiteralPath $Dir) { throw 'The script folder is already there: stop.' }
     [void](New-Item -ItemType Directory -Path $Dir)
     C:\Windows\System32\icacls.exe $Dir /setowner '*S-1-5-32-544'
     if ($LASTEXITCODE -ne 0) { throw 'icacls failed: stop.' }
     Copy-Item -LiteralPath $Source -Destination $Script
     C:\Windows\System32\icacls.exe $Script /setowner '*S-1-5-32-544'
     if ($LASTEXITCODE -ne 0) { throw 'icacls failed: stop.' }
     C:\Windows\System32\icacls.exe $Script /reset
     if ($LASTEXITCODE -ne 0) { throw 'icacls failed: stop.' }
     if ((Get-FileHash -LiteralPath $Script -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant() -cne '2a15ab93ec855e296ad1a618d21710c3447a4d2fa1cdb2f06ea795f6f45a2832') { Remove-Item -LiteralPath $Script; throw 'The copy was not the shipped script, and was deleted: stop.' }
     'True'
   }
   ```

   The folder keeps the rights Program Files gives it: only administrators, SYSTEM and TrustedInstaller can write there. One of its entries is for CREATOR OWNER, which a new file turns into an entry for its owner. So the file's owner is set to Administrators first, and `/reset` then gives it what the folder hands down, with no entry for your own account.

4. Make the log's folder, closed to users from the moment it is there, and read it back. This must end with `True` before step 5.

   ```powershell
   & {
     $ErrorActionPreference = 'Stop'
     $env:PSModulePath = 'C:\Windows\System32\WindowsPowerShell\v1.0\Modules'
     $LogDir = 'C:\ProgramData\MachineAdmin'
     if ([IO.Directory]::Exists($LogDir)) { throw 'The log folder is already there: stop.' }
     $security = New-Object Security.AccessControl.DirectorySecurity
     $security.SetSecurityDescriptorSddlForm('O:BAG:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)')
     [void][IO.Directory]::CreateDirectory($LogDir, $security)
     $read = { param($s) 'owner ' + $s.GetOwner([Security.Principal.SecurityIdentifier]).Value + ' protected ' + $s.AreAccessRulesProtected + ' ' + (@($s.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.AccessControlType.ToString() + ':' + $_.IdentityReference.Value + ':' + [int]$_.FileSystemRights + ':' + $_.InheritanceFlags + ':' + $_.PropagationFlags } | Sort-Object) -join ' ') }
     $found = & $read ([IO.Directory]::GetAccessControl($LogDir))
     $found
     if ($found -cne (& $read $security)) { throw 'The log folder does not have the owner and rights it was to be made with: stop.' }
     'True'
   }
   ```

5. Register the task, then set its descriptor and its folder's, so that you can start it and not change it. Put the SID from step 1 in `$UserSid`.

   ```powershell
   & {
     $ErrorActionPreference = 'Stop'
     $env:PSModulePath = 'C:\Windows\System32\WindowsPowerShell\v1.0\Modules'
     $UserSid = 'S-1-5-21-...'
     if ($UserSid -notmatch '^S-1-(5-21|12-1)(-\d+){4}\z') { throw 'Put your SID from step 1 in $UserSid.' }
     $Shell = 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe'
     $TaskArguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\Program Files\MachineAdmin\flush-file-cache.ps1"'
     $action = New-ScheduledTaskAction -Execute $Shell -Argument $TaskArguments -ErrorAction Stop
     $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest -ErrorAction Stop
     $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -MultipleInstances IgnoreNew -ErrorAction Stop
     [void](Register-ScheduledTask -TaskPath '\MachineAdmin\' -TaskName 'FlushFileCache' -Action $action -Principal $principal -Settings $settings -Description 'Empties the system file cache. Takes no input. Log: C:\ProgramData\MachineAdmin\flush-file-cache.log' -ErrorAction Stop)
     $service = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD'))
     $service.Connect()
     $service.GetFolder('\MachineAdmin').GetTask('FlushFileCache').SetSecurityDescriptor(('O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;' + $UserSid + ')'), 0)
     $service.GetFolder('\MachineAdmin').SetSecurityDescriptor(('O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GR;;;' + $UserSid + ')'), 0)
     'True'
   }
   ```

6. Check it, with no administrator rights: in Claude Code, type `/FlushFileCacheSetup`. It reads the script's hash, the owner and rights of its file and both folders, and the task's action, principal and descriptor. `Already set up, and it is this version's` means they match. Otherwise it names what differs; if it asks whether to continue, answer Stop. Then `/FlushFileCache` works.

The two lines under [Files, and undoing it](#files-and-undoing-it) undo this too.

#### To give the task 15 minutes, by hand

For a task that is there with a shorter limit, where `/FlushFileCacheSetup update` is blocked, or refuses. In Windows PowerShell as administrator, with your SID from step 1 in `$UserSid`. It raises the limit and changes neither the task's action nor who it runs as. Task Scheduler writes the task anew, so the block then sets the two descriptors again, as step 5 does: for the one account in `$UserSid`, so another account that could start the task no longer can. It ends with `True` only when the task reads back with 15 minutes.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  $env:PSModulePath = 'C:\Windows\System32\WindowsPowerShell\v1.0\Modules'
  $UserSid = 'S-1-5-21-...'
  if ($UserSid -notmatch '^S-1-(5-21|12-1)(-\d+){4}\z') { throw 'Put your SID from step 1 in $UserSid.' }
  $task = Get-ScheduledTask -TaskPath '\MachineAdmin\' -TaskName 'FlushFileCache' -ErrorAction Stop
  $task.Settings.ExecutionTimeLimit = 'PT15M'
  [void](Set-ScheduledTask -InputObject $task -ErrorAction Stop)
  $service = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD'))
  $service.Connect()
  $service.GetFolder('\MachineAdmin').GetTask('FlushFileCache').SetSecurityDescriptor(('O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;' + $UserSid + ')'), 0)
  $service.GetFolder('\MachineAdmin').SetSecurityDescriptor(('O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GR;;;' + $UserSid + ')'), 0)
  if ((Get-ScheduledTask -TaskPath '\MachineAdmin\' -TaskName 'FlushFileCache' -ErrorAction Stop).Settings.ExecutionTimeLimit -cne 'PT15M') { throw 'The task still has another time limit than 15 minutes: stop.' }
  'True'
}
```

Then check it as in step 6.

#### To redo a setup made by hand

`/FlushFileCacheSetup update` refuses a folder made by hand (exit code 7: the folder under Program Files has an entry for CREATOR OWNER). To start again, run the two undo lines under [Files, and undoing it](#files-and-undoing-it), then this, as administrator. It deletes a folder only when it is empty, so one that holds anything but the script and the log stays, and it stops there. Then type `/FlushFileCacheSetup`, or follow the steps above again.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  $env:PSModulePath = 'C:\Windows\System32\WindowsPowerShell\v1.0\Modules'
  foreach ($path in 'C:\Program Files\MachineAdmin', 'C:\ProgramData\MachineAdmin') {
    if (-not (Test-Path -LiteralPath $path)) { continue }
    if (@(Get-ChildItem -LiteralPath $path -Force).Count -ne 0) { throw ($path + ' holds something else: stop, and have an administrator look at it.') }
    [IO.Directory]::Delete($path)
  }
  $service = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD'))
  $service.Connect()
  if (@($service.GetFolder('\').GetFolders(0) | ForEach-Object { $_.Name }) -contains 'MachineAdmin') { $service.GetFolder('\').DeleteFolder('MachineAdmin', 0) }
  'True'
}
```

### What runs elevated

The setup file lives in a folder any program of yours can write, so what is elevated is never the file: the command carries the file's SHA-256, and the elevated PowerShell reads the file's bytes once, compares their SHA-256, and runs those same bytes from memory.

```
C:\Windows\System32\cmd.exe /d /s /c "cd /d C:\Windows\System32& set COR_ENABLE_PROFILING=& set COR_PROFILER=& … & set PATH=C:\Windows\System32;C:\Windows;C:\Windows\System32\Wbem;C:\Windows\System32\WindowsPowerShell\v1.0& set PSModulePath=C:\Windows\System32\WindowsPowerShell\v1.0\Modules& set PSModuleAnalysisCachePath=nul& set TEMP=C:\Windows\Temp& set TMP=C:\Windows\Temp& set SystemRoot=C:\Windows& set windir=C:\Windows& C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand <the bootstrap, UTF-16 in base64>"
```

- cmd.exe and Windows PowerShell are named by literal paths, never `%SystemRoot%` or `%ComSpec%`. `/d` keeps cmd.exe from reading its AutoRun. It starts in `C:\Windows\System32` (also the working directory Windows is asked to give it) with a PATH of Windows' own folders, and PowerShell is given no analysis cache to write in your own folder.
- An elevated process of the same user still gets that user's environment, where any program can plant .NET's profiler and startup-hook variables. The line empties the ones we know of that load a program or name a library, a file or a folder (the profiler variables as `COR_`, `CORECLR_`, `COMPLUS_` and `DOTNET_` name them, the application domain manager, `DOTNET_STARTUP_HOOKS`, the variables that point .NET at another folder for a program's configuration or another runtime version, the settings of .NET Framework's own libraries that name a library to load, `OAPERUSERTLIBREG`, `DEVPATH`, `__PSLockdownPolicy`, `__COMPAT_LAYER`), sets `TEMP`, `TMP`, `SystemRoot` and `windir` to Windows' own folders, and sets the module path to Windows PowerShell's own folder, then starts PowerShell with no profile. The bootstrap sets `$env:PSModulePath` again as its first statement, since Windows PowerShell can add your own module folder at its start. What is left: a variable of the `COMPLUS_` or `DOTNET_` families that isn't in that list stays (emptying a whole family would need another cmd.exe to list them, which would read its AutoRun); PowerShell writes a small profile-timing file (`StartupProfileData-NonInteractive`) under your own `%LOCALAPPDATA%`, a folder you can turn into a link, so an administrator's write there can land on another file, with content that isn't yours; the per-user registry entry for "run as administrator" is read before the command runs; and a program already running as you can do everything you can.
- The bootstrap holds three literals: the setup file's path (as base64 of its UTF-8 text, so any drive path works, an accent or a quote in your user name included, and nothing in it can break out), its SHA-256, and your SID, which was read where you are signed in and checked against an account's SID shape (a local, domain or Microsoft Entra one, never a well-known one such as Everyone or Administrators). When another administrator's password is typed at the prompt, the elevated process is that administrator, and the SID is still yours.

`script/setup.ps1` then, in this order:

0. Refuses when the Task Scheduler folder `\MachineAdmin` or its task `FlushFileCache` exists and Administrators or SYSTEM don't own it (a program of yours may have made the folder first). Nothing has been changed by then.
1. The two folders. One that isn't there is made with its final rights in one step (owner Administrators; SYSTEM and Administrators in full control; Users read and run; nothing inherited) and read back, and it must be exactly that: a folder somebody slipped in meanwhile fails there. One that is there is refused unless it is no link, holds no link or folder, is owned by Administrators or SYSTEM, and no allow entry gives anyone but SYSTEM, Administrators or TrustedInstaller a right to write, add, delete, change rights or take ownership; then its rights are set as above and your own entry is removed. A folder that is already there is kept, not made again: a handle that a program opened on it while it was still loose outlives the change until the PC restarts, so restart it if you don't trust what had the folder open. `icacls` on a folder passes inherited rights on to the files in it; no file in it is opened or changed by name but the script and the log, so a hard link in it (which is no reparse point, and which the check for links can't see) is never opened.
2. `C:\Program Files\MachineAdmin\flush-file-cache.ps1`: an old one is deleted, the new one is created new (never written over), from the bytes the setup carries, checked against their SHA-256 before and read back in place after. The log, if there is one, is read (its last 256 KB, only lines of the log's own shape), deleted, and written again as a new file.
3. Registers the task `\MachineAdmin\FlushFileCache`: `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\Program Files\MachineAdmin\flush-file-cache.ps1"`, as SYSTEM, highest privileges, with a time limit of 15 minutes (a task set up with 5 minutes reads as the same setup; `/FlushFileCache` waits for either, and `/FlushFileCacheSetup update` gives it 15). The scheduler object is made by its class id, not by name.
4. Sets the descriptors of the task and its folder (`O:BA`, SYSTEM and Administrators in full control; you may read the task and start it, nothing more), then reads back the task's action and principal and the owner and rights of both, and refuses unless they mean the same. Task Scheduler keeps a descriptor in its own form (it may drop the protected flag, turn a generic right into its file-right equivalent, or add a read entry for SYSTEM), so the read-back checks what the rights mean.

## The six rules

They are the issue's safety list, narrowed to this one action, each held by a test (`scripts/self-flush.test.mjs` over the two scripts, `tests/self-flush.test.ts` over the command lines).

1. **Fixed code only.** What the task runs is the script the setup installed, in a folder only administrators can write, under Program Files. The task runs nothing from the plugin's folder.
2. **No input.** The task takes no argument, and its script reads no argument, file but its own log, environment variable or module of anyone's own. It calls no command of PowerShell at all but its own functions: a SYSTEM task gets the machine's PATH, which often holds a folder a user can write in, and PowerShell looks a command's name up on PATH before it loads the module that has it. So its first two statements set `PATH` and the module path to Windows' own, and the rest is .NET and Windows calls made through a dynamic assembly in memory (free memory included, which also has no counter name to translate). A test has PowerShell's own parser list the script's commands and holds each to be a function of the script, and a test on a GitHub-hosted Windows runner plants `Get-Date.ps1` and others in a folder on the machine's PATH and finds that none runs. The log is cut to its last 128 KB when it passes 256 KB.
3. **SYSTEM, by the interpreter's full path, with `-NoProfile`.** A task that runs as the same user loads that user's environment.
4. **The task's descriptor:** you may read it and start it, nothing more.
5. **The log's folder** `C:\ProgramData\MachineAdmin` is writable by administrators and SYSTEM only (you may read it).
6. **A change goes through the setup again.** A plugin update alone never changes what the task runs: the plugin's code only queries and starts the task, and its one write is the setup file.

## Files, and undoing it

- Task: `\MachineAdmin\FlushFileCache`. Script: `C:\Program Files\MachineAdmin\flush-file-cache.ps1`. Log: `C:\ProgramData\MachineAdmin\flush-file-cache.log`, one line per run: `<UTC time>Z flushed; available <n> MB -> <m> MB` or `<UTC time>Z failed: <why>`.
- To undo it, run these two lines in a terminal opened as administrator. They remove the task, the script and the log, each by name, and each command by a full path or its module's name (a bare command name is looked up on your own PATH first). The two folders may hold other things, so they stay, empty and still closed to users, and so do the empty Task Scheduler folder `\MachineAdmin` and the setup file in the plugin's data folder.

```
C:\Windows\System32\schtasks.exe /delete /tn "\MachineAdmin\FlushFileCache" /f
Microsoft.PowerShell.Management\Remove-Item -LiteralPath 'C:\Program Files\MachineAdmin\flush-file-cache.ps1', 'C:\ProgramData\MachineAdmin\flush-file-cache.log' -Force
```

## Settings, and the update check

`updateCheck` (on by default) is the same check every plugin of this marketplace has: when a tool of this plugin is called and the last check is 30 minutes old, it fetches the plugin's published `plugin.json` from GitHub (a plain GET of a public file) and says when a newer version is out.

## What ran

The setup runs for real in CI, on a GitHub-hosted Windows runner (a throwaway machine where everything is administrator): `scripts/flush-setup-live.test.mjs` runs the exact elevated command line, checks both folders' and the task's owner and rights and the installed hash, starts the task and reads the log's `flushed; available` line, plants scripts named like PowerShell's commands in a folder on the machine's PATH and finds that the task runs none of them, runs the setup a second time (the log's lines stay), makes it refuse (a junction for the log's folder, exit code 6; a folder users may write in, exit code 7; a changed setup file, exit code 3) with nothing changed, runs the undo lines, and then runs the blocks [by hand](#by-hand-where-the-setup-is-blocked) as they stand here: redo, steps 2 to 5, the 15-minute block, and the cases where a block has to stop. It runs only with all of `win32`, `GITHUB_ACTIONS=true` and `RUNNER_ENVIRONMENT=github-hosted`; anywhere else it skips and starts nothing. On the runner the command starts directly, already elevated, so Windows' own prompt, and the plugin's wait for the command it asks Windows to run, are held only by the tests of their text.
