Windows only. Elsewhere this plugin registers no command and no tool, says one line once per machine, and does nothing.

# self-flush

Install: `/plugin install self-flush@claude-code-self-tools` (the marketplace is `moefingers/claude-code-self-tools`).

Windows keeps the files it has read in a system cache that can hold most of the memory. Emptying it needs administrator rights. This plugin lets you set that up once; after that, emptying the cache asks for no permission and raises no prompt.

- **`/FlushFileCacheSetup`**: you type it once. Windows asks for permission, and you press Yes. It makes a scheduled task that runs a fixed script as SYSTEM.
- **`/FlushFileCache`**: yours, any time (it runs at once, even while a turn runs). It starts that task, waits up to 60 seconds for the task's log line, and prints one line: `Free memory: 6.0 GB → 10.4 GB.`
- **The tool `flush_file_cache`**: for sessions. It reads the free memory and the cache's size first. With plenty free (at least 8 GB and a quarter of all memory) it does not run, and says so with the numbers, unless it is called with `force: true`. It answers the free memory before and after. A second call within 60 seconds answers with the last run. It never sets anything up: with no task there it says to ask you to type `/FlushFileCacheSetup`. A subagent can't call it: it asks its session to.

Not Windows (Linux, macOS, WSL, a hosted session): at each session start the plugin asks where the session runs first. Only on Windows does it register the two commands and the tool. A platform Claude Code doesn't name counts as Windows only when its `OS` variable says `Windows_NT`. Elsewhere it says, once per machine: "self-flush is for Windows only, so it adds nothing here. Linux and macOS hand this memory back by themselves. You can uninstall it." Each part that would start a process asks again, and refuses with the same words.

## The setup

`/FlushFileCacheSetup` runs only for a line typed in the terminal (`e.origin.kind === 'composer'`), never for a plugin, a session or a phone. A program that runs Claude Code in a terminal of its own can type the line too; the prompt that follows is the same fixed one. A program already running as you can also rewrite this plugin, or raise a Windows prompt of its own before the real one. Nothing here can stop that, as with every permission prompt, so press Yes only to the one the plugin describes: one prompt, named "Windows Command Processor", from Microsoft, whose details start with `"C:\Windows\System32\cmd.exe" /d /s /c "cd /d C:\Windows\System32`; press No to any other. `/FlushFileCacheSetup update` replaces a setup that is another version, a task set up by hand, outside this plugin, under the same names, included; without `update`, such a setup is left as it is, and the command says it works.

1. It reads what stands, from outside the elevated side (Windows PowerShell as you): the task's action, its principal, its security descriptor and the installed script's SHA-256. The same setup: it says so and changes nothing.
2. It asks you first, with the answers Continue and Stop: what is made (a task that runs a script with full system rights, where, and that it can be undone) and which prompt to press Yes to. Anything but Continue changes nothing and says so. After Continue it writes its setup script, `setup.ps1`, in the plugin's data folder, and asks Windows to run one command elevated.
3. When the command has ended it reads the result from outside again: the task, its descriptor and owner, the script's hash, and both folders' owner and rights. It prints what was set up and where, and how to undo it.
4. If you press No, or the prompt can't show, it says so and prints the one line to paste in a terminal opened as administrator (Win+X, then Terminal (Admin)). That line is the same command. When the elevated side refuses, each refusal ends with an exit code of its own (3, 4 to 13, and 1 for any other error; a window closed before the end reads as that, not as No). Exit code 12 leaves a task that is not what was set, so the plugin prints the undo lines it points to. Refusals 6 and 7 can come after the first folder was made or closed: that folder stays, closed to users. The plugin says in plain words what it found and the way on (`REFUSALS` in `hooks/flush.ts`). No refusal is a dead end.

### On a company-managed PC

Security software on a PC an organization manages may block the setup. Windows then answers "Access is denied" even after you press Yes on its prompt, and the line to paste in a terminal opened as administrator fails the same way. The elevated command has the shape such software is built to stop (cmd.exe emptying .NET's variables, then PowerShell with `-ExecutionPolicy Bypass` and an encoded script), though it does no harm. On such a PC, ask whoever manages it to allow it, or uninstall the plugin there.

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
3. Registers the task `\MachineAdmin\FlushFileCache`: `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\Program Files\MachineAdmin\flush-file-cache.ps1"`, as SYSTEM, highest privileges. The scheduler object is made by its class id, not by name.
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

The setup runs for real in CI, on a GitHub-hosted Windows runner (a throwaway machine where everything is administrator): `scripts/flush-setup-live.test.mjs` runs the exact elevated command line, checks both folders' and the task's owner and rights and the installed hash, starts the task and reads the log's `flushed; available` line, plants scripts named like PowerShell's commands in a folder on the machine's PATH and finds that the task runs none of them, runs the setup a second time (the log's lines stay), makes it refuse (a junction for the log's folder, exit code 6; a folder users may write in, exit code 7; a changed setup file, exit code 3) with nothing changed, and runs the undo lines. It runs only with all of `win32`, `GITHUB_ACTIONS=true` and `RUNNER_ENVIRONMENT=github-hosted`; anywhere else it skips and starts nothing. On the runner the command starts directly, already elevated, so Windows' own prompt, and the plugin's wait for the command it asks Windows to run, are held only by the tests of their text.
