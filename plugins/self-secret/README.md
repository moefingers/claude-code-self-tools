# self-secret

Lets a session run a command with a secret it never sees. You paste the secret into a form in your own browser on this machine; it is checked before anything runs, handed to that one command in an environment variable, and masked in everything the command prints. A hold keeps it in memory for a while, so later commands run without another paste. Part of [claude-code-self-tools](../../README.md).

The command is `secret-run` (its local paste: there is nothing remote here, and nothing talks to a server of ours). The plugin ships it and keeps a stable path to it for use by hand; one tool hands a session the exact line to run. The plugin itself runs nothing, and no value ever passes through it.

## Tool

`secret_run_command` (Claude sees `mcp__self-secret__secret_run_command`) answers with the exact command line, for Bash and for PowerShell 7.3 or later (Standard argument passing), and what will happen when it runs. Both lines name the copy of secret-run that session loaded, so a session runs the version it has. It runs nothing itself.

- `mode`: `once` (the default: one paste, one command), `hold` (one paste, held for `minutes`, the first command run at once), `use-hold` (a command through the live hold, no paste), `end-hold`, `hold-status` or `list`.
- `profile`: one of your profiles (`list` shows them), or `generic`, which takes its prompt and check from `options`. Needed for `once`, `hold`, `use-hold` and `end-hold`.
- `minutes`: for `hold`, more than 0 and at most 120.
- `options`: more of secret-run's options, one word each, before the command (below). Never `--` (the line puts it before the command), a flag `mode` chooses (`--hold`, `--use-hold`, `--end-hold`, `--hold-status`, `--list`, `--help`, alone or as `--flag=value`), or `--profiles`: the line does what its mode says, with your own profiles.
- `command`: for `once`, `hold` and `use-hold`, the command to run with the secret, one word each, as its argv (no shell): `["gh", "secret", "set", "DEPLOY_TOKEN"]`.

A call is refused, saying why, when its parts don't make a line: an unknown mode, a profile name secret-run wouldn't take, `minutes` out of range or with another mode, no command for a mode that runs one, a command for one that doesn't, a word `options` may not hold, more than 256 words, or a word over 8,192 characters. What the words mean (whether a check URL is https, whether a profile exists) is secret-run's to judge when it runs; a usage mistake there exits 64 and runs nothing.

The PowerShell line is left out, saying why, when a word holds a double quote (`"`): Windows PowerShell 5.1, or PowerShell 7 with Legacy argument passing, would split that word into several, so secret-run could get options the line doesn't show. Use the Bash line then. On Windows the PowerShell line calls `node.exe` by that name, so a `node.cmd` earlier on `PATH` (which would hand the words to cmd.exe) is never what runs.

A subagent is refused by the tool: you paste at the main session's request, and should know which session asks. The subagent is told to return, saying which command needs which secret. That refusal is the tool's alone: secret-run can't tell who runs it, so a subagent (or any session) that writes the line itself, or runs `--use-hold` through a live hold, isn't stopped by it. The Bash permission prompt is where you see what runs.

## How a session asks

1. A command needs a secret the session doesn't have: an API key, a token, a password. The session never asks you to paste it into the chat.
2. It calls `secret_run_command`, and tells you what to paste and why. The form shows its title and prompt, and where the value goes ([below](#what-you-do-at-the-machine)); the session's message is how you know what the paste is for.
3. It runs the line with the Bash tool, in the foreground, with the Bash tool's longest timeout (600000 ms): the form waits 300 seconds for your paste unless `--timeout <seconds>` says otherwise.
4. What comes back to the session is the command's output, with the value masked as `[redacted]`, and its exit code. secret-run's own lines on stderr start with `secret-run:`.

Never allow-list secret-run (or `node` with its path) in your permission rules. The Bash permission prompt is where you read the command a session asks to run with your secret, and which check it names; allow-listed, any of them runs unread, and a hold runs commands without a paste.

A line for a one-off key, with no profile:

```
MSYS_NO_PATHCONV=1 node C:/path/to/.claude/plugins/cache/claude-code-self-tools/self-secret/0.2.1/tools/secret-run.mjs generic --prompt 'Paste a token that can set repository secrets' --check-url https://api.github.com/user --check-header 'Authorization: Bearer {value}' -- gh secret set DEPLOY_TOKEN
```

`MSYS_NO_PATHCONV=1` is there on Windows so that Git Bash hands every word over as written; it would rewrite a word that starts with a slash as a Windows path.

Its check goes to `api.github.com`, one of the built-in vendor hosts, so it runs as it is. A `--check-url` of any other host must be on the check hosts in your own profiles file (`"$checkHosts": ["api.example.com"]`), or the run is refused before the form opens ([Where a check may send the value](#where-a-check-may-send-the-value)).

## What you do at the machine

- **A window opens.** On Windows, when your default browser for http is Chrome or Edge, it is that browser's app window: small, with no tabs and no address bar. It asks for 520 by 560 pixels; a Chrome or Edge that is already running may give it a size of its own, and the browser chooses where it goes. Any other default browser on Windows, or one that can't be read, opens a tab in your default browser. On macOS 26 or later it is a tab in your default browser; before macOS 26, a tab in Chrome, Edge or Firefox, never Safari ([Opening the form](#opening-the-form)). On Linux it is what `xdg-open` opens. Either way the address is `http://<name>.localhost:<port>/?n=<nonce>`, where `<name>` is 32 random hex digits (128 bits), new each run, and it goes to the browser alone: secret-run says only that the form is opening, never its address or its name. The form is headed with the profile's title, with the prompt under it and, when the profile names one, a link to the page where the key is made (a new tab, which learns nothing of the form's address).
- **The form says where the value goes**, under the prompt, before you paste:
  - its check: `It is checked at <host>.` (the check URL's host as the URL parser reads it, an international name in its punycode form), `It is checked by a command on this machine:` and the command, or `It is not checked first.`;
  - always `Then it goes to:` and the command that gets it, its words as given (one in double quotes when it isn't plain), and for a hold `and to later commands for <minutes>.`;
  - for a profile from another file than your own profiles file (`--profiles`, or a folder `SELF_SECRET_HOME` names): `This profile comes from <path>, not from your own profiles file.`

  What comes from the command line or a file is shown as text, never markup: HTML-escaped; each run of two or more whitespace characters shown by its length (`⟨250 spaces⟩`), and each other character that can't be seen (controls, bidi and zero-width marks, line and paragraph separators, spaces other than the plain one) by its number (`<U+202E>`); past 200 characters, its first 100 and its last 100 with `…` between and its length after (`(10287 characters)`), so a command's end always shows; and set on one line of its own that scrolls and never wraps, so none of it can pass for the form's own words. The title and the prompt are shown by the same rule.
- **That address opens the form once.** Your browser's first visit trades its nonce for a cookie and moves on to `http://<name>.localhost:<port>/`; after that, the address finds nothing anywhere else, so a copy of it (a command line, the browser's history) is no use to anyone. That browser alone has the form.
- **The form is shown once, in that window.** A reload loses it: reloading the window, a tab the browser discarded and restored, or opening `http://<name>.localhost:<port>/` again shows a page that says the form can't be shown again, not the form, and nothing can be pasted until the form ends at its time; nothing runs then, and the command can be run again for a new form. It is shown once because the address, its name included, is in the command line of the program that opened it, where a process of yours can read it: a form drawn again for whatever loads that address in your browser could be filled in or cancelled by it. Without script, a second press of Submit while the first is being checked is answered with that check's outcome (the form again, or the end), so the form isn't lost to it.
- **Only the form's own page can submit or cancel.** The page carries two random tokens that exist in it alone, one for Submit and one for Cancel. Each is used once (a refused key's answer carries the next one for Submit), and a request without the right one is refused and changes nothing.
- **Paste the key and submit.** As you paste, the page says what it will trim (a line break at the end, spaces at the start) and whether the key has its shape; a paste with a space or a line break inside the key isn't put in at all. The field is masked, and it is not a password field, so the browser doesn't offer to save it. The page sends the key without leaving itself, so that its window can close itself after.
- **A wrong key is refused on the same page**, saying why (a shape it doesn't have, or the check's answer: `api.example.com answered 401 Unauthorized`), and the form asks again, the field empty for the next paste. Nothing runs until a key passes.
- **Cancel** ends it, and nothing runs. So does the timeout: a form you leave stops listening at its time, its port let go, and secret-run exits.
- **Once a key passes**, the page says it was received and what it reached (`the account <login>`, when the profile's check says), and stops answering. The command runs.
- **The window closes itself**: about 1.5 seconds after a key passes; at once on Cancel; at the form's timeout; and, when secret-run has stopped while the window was open (its call cut short, say), the next time you submit. A refused key leaves it open, so you can paste again; if no one does, the timeout closes it. While a key is being checked, Submit waits and Cancel still works; a timeout that comes then waits for the check's answer. Where the browser keeps it open all the same (it may, for a tab), the page says "Done. You can close this window." a moment later. Without script, the form posts as a plain form, as before, and its last page says you can close the window.
- Paste only when you expected the request: secret-run can't tell you which session asked, or what for. That is the session's message.

## Opening the form

The form's address names this machine by a new name under `.localhost` each run, and the browser must resolve that name to this machine itself. Chrome, Edge and Firefox (84 or later) do. A browser that asks the network's DNS for it instead could be sent somewhere else: a DNS server that answers any name (a hostile network, or a router or ISP that does) would send the window, at the form's exact address, to another host, where a look-alike page could take your paste. The form is never served at `127.0.0.1` or `localhost` instead.

- **macOS before 26.** Safari there asks the network's DNS for a `.localhost` name (macOS 26's Safari resolves it itself). So before macOS 26 secret-run never opens the form in your default browser: it opens it in Chrome, Edge or Firefox, the first of them installed in `/Applications` or `~/Applications` (`open -a`). With none of them, it opens nothing: the form ends at once, nothing runs (exit 1), and secret-run says why and points to `SECRET_PASTE_OPENER`. A macOS version that can't be read counts as before 26.
- **macOS 26 or later**: your default browser, by `open`.
- **Windows**: Chrome's or Edge's app window when one of them is your default browser, which resolves the name itself; any other default opens by `cmd /c start`. Firefox resolves the name itself; another browser that asks the network's DNS is a limit secret-run can't see.
- **Linux**: what `xdg-open` opens, which secret-run can't know. Chrome and Firefox resolve the name themselves, and for a browser that asks the system, `systemd-resolved` and `nss-myhostname` answer a `.localhost` name with this machine without asking the network. A browser that asks the network's DNS on a system with neither is a limit secret-run can't see.
- A browser that can't resolve the name at all can't reach the form; at its time the form ends, nothing runs (exit 1), and secret-run says the form's address was never opened.

The form's address goes to the program that opens your browser and to nothing else. When nothing opens it, no one can, so the form ends at once and nothing runs (exit 1). secret-run says why, and never the address:

- `SECRET_PASTE_NO_BROWSER` is set (to anything but empty): nothing is opened.
- The program that opens it couldn't start (`xdg-open` or `open` missing, say). The words give its error's code alone.
- On macOS before 26, none of Chrome, Edge or Firefox is installed (above).

To open it some other way, set `SECRET_PASTE_OPENER` to a Node.js script of yours. secret-run runs it with its own Node, the address as its one argument, and the environment a browser gets (the caller's, less [the value variables](#the-value-variables)), in place of the platform's own open. A script that opens a browser of your choosing:

```js
// my-opener.mjs
import { spawn } from "node:child_process";
spawn("/path/to/your/browser", [process.argv[2]], { detached: true, stdio: "ignore" }).unref();
```

There is no fallback that prints the address, writes it to a file or puts it on the clipboard: any of those is readable by the session that ran secret-run, which runs as you. The tests use `SECRET_PASTE_OPENER` too, with a script that hands them the address.

## Holds

`--hold <minutes>` (at most 120) keeps the value in the memory of a small broker process after it passes, and runs the first command at once. Later commands for the same profile run through it with `--use-hold`, without another paste: the broker runs each one itself, with the value in the profile's variable and its output masked, and streams back what it printed. The session never receives the value.

- A hold is for a named profile, never `generic` (one name would hold every generic secret).
- It serves only callers whose profile matches the one it was started for: its variable, check, shape and redaction patterns. A profile that differs only by its title, prompt or url uses it. With `--use-hold`, a name that is no profile in the profiles file uses the hold's own; any other refusal (a file that isn't yours alone, a profile whose variable can't hold a secret, a check that may not go where it says) stands, and nothing runs (exit 64).
- **The broker starts with only what it needs.** Its environment is a short list of the caller's variables, named once, each with its reason, in `tools/secret-run/hold.mjs` (`BROKER_ENV`), and on Windows `NoDefaultCurrentDirectoryInExePath`, set whatever the caller has (it keeps a command or a check named without a folder out of the current folder): what finds and starts a program (`PATH`; on Windows `PATHEXT`, `ComSpec` and `SystemRoot` too), the folders a program keeps its files in (the temporary and home folders; on Windows `APPDATA` and `LOCALAPPDATA` too), the time zone and the language, what a URL check's request reads (the proxy variables with `NODE_USE_ENV_PROXY`, `NODE_EXTRA_CA_CERTS` and `NODE_USE_SYSTEM_CA`), and the certificates a check's own program trusts (`SSL_CERT_FILE`, `SSL_CERT_DIR`). On Windows a name matches in any case. Never its caller's `NODE_OPTIONS` (under Node's permission model, Node puts that model's own flags there), never `NODE_TLS_REJECT_UNAUTHORIZED` (a hold's URL check always checks the certificate), and never a value variable, even one on the list ([The value variables](#the-value-variables), below). So when a hold starts inside another secret's run (`secret-run a --use-hold -- secret-run b --hold 60 -- …`), b's broker keeps no copy of a's value in the variable a's run filled, whatever profiles file a's run read; what it can't see is under that heading.
- **A held profile's check runs in the broker**, so a command check has the list's variables alone. One that needs another (`GNUPGHOME`, `SSH_AUTH_SOCK`, `XDG_CONFIG_HOME`) passes without `--hold` and fails with it; so may one that needs `ALL_PROXY`, `CURL_CA_BUNDLE` or, on Windows, `ProgramData` or `ProgramFiles`. The form says so, after every failure, a wrong key included: `that key didn't work (the check command exited 2: …; a held check has only the broker's list of variables)`. If a variable is what's missing, pasting the same key again won't help. The fix is in the check's command: it sets the variable it needs itself (a small script that sets `GNUPGHOME` and runs gpg, say).
- A command run through the hold has its own caller's environment, as before.
- It ends at its time, by the clock (a machine that slept past it wakes with it over); on `--end-hold <profile>`; when its record is removed; when masking fails for one of its commands, or can't be set up for one (its value is let go, and a new paste is needed); when its broker ends (signing out ends it). The broker holds for at most 120 minutes whatever it is asked.
- A command still running when it ends finishes, with the value: one started a minute before the end keeps it for as long as it runs (a shell fed from its stdin, say). The 120 minutes are how long the broker keeps it, not how long a command it started may.
- `--hold-status` lists each hold, its time left, and its uses by time and command name, never their arguments.
- A record names its broker's pid and that pid's start time (`created`). A broker that proves its token is the record's, whatever its pid now belongs to; only when the exchange fails to prove it (a hang-up or a timeout) is the start time read, and a record whose pid now started later is cleared. A record past its expiry is cleared before anything connects to its port.

## The value variables

No process secret-run starts, other than the command it was asked to run, gets a value variable: not the broker, a check's command (with a hold or without), the browser, nor on Windows `reg.exe` (which reads the default browser) or `taskkill.exe` (which ends a check out of time, or a command whose masking fails), nor elsewhere `ps` (which finds what such a command started). Windows PowerShell, which reads who owns the state folder and the profiles file, gets neither `SECRET` nor the marker's names; its first run comes before the profiles file is read, so it does get any profile's variable that is in the caller's environment (below). The value variables of a run are:

- `SECRET`, where `generic` puts its value;
- every name its caller's `SECRET_RUN_FILLED` records. Every command secret-run runs, once or through a hold, is given `SECRET_RUN_FILLED`: the names of the variables secret-run filled for it, its caller's first, comma-separated; secret-run writes no value in it. So a secret-run started inside another's command knows which variables an outer run filled, whatever profiles file that run read or hold it ran through;
- every variable a profile of the profiles file the run reads puts its value in.

The broker takes its list less these. The others take the caller's whole environment less these: a browser needs `DISPLAY`, `WAYLAND_DISPLAY`, `DBUS_SESSION_BUS_ADDRESS` and kin, and a check without a hold keeps the rest of what it had, but for the proxies' addresses when `NO_PROXY` goes (below), and on Windows it has `NoDefaultCurrentDirectoryInExePath` as well. `tools/secret-run/env.mjs` holds the rule.

What it can't see:

- **A variable that isn't a value variable keeps whatever the caller put in it.** A rule of names can't see values: proxy credentials already in `HTTPS_PROXY`, or a value an outer command copied into a variable no profile names, reach the broker when that name is on its list, and the browser, a check's command without a hold and PowerShell under any name.
- **Only secret-run 0.2.1 or later sets the marker.** A hold that an older one started is served by that one until it ends (120 minutes at most), whichever version a later command uses: what runs through it gets no marker, and its value may be in any variable. End it after an update (`--end-hold <profile>`). A value an older secret-run, another copy of it, or anything else put in a variable is left out only when a profile of the profiles file names that variable. A command may also change the marker it was given; it has the value anyway.
- **Windows PowerShell's first run comes before the profiles file is read** (it decides whether the file may be read), so it leaves out `SECRET` and the marker's names alone, and gets any profile's variable that is in the caller's environment. A later run, which looks at the state folder after a `--profiles` file was read, leaves out every value variable. Each ends within 60 seconds.
- **Some names come back, or have to stay as they are.** On Windows, Node gives every program it starts `HOMEDRIVE`, `HOMEPATH`, `LOGONSERVER`, `PATH`, `SYSTEMDRIVE`, `SYSTEMROOT`, `TEMP`, `USERDOMAIN`, `USERNAME`, `USERPROFILE` and `WINDIR` from its own environment when they're missing, and everywhere `NODE_V8_COVERAGE`, so none of them can be kept out (the broker alone isn't given the last). And Windows finds the program to run by `ComSpec`, `PATHEXT` and `NoDefaultCurrentDirectoryInExePath`, so leaving one of those out could run another program. And the state folder is found by `SELF_SECRET_HOME`, `LOCALAPPDATA`, `XDG_STATE_HOME` and `HOME`, so a secret-run inside a command would take a value in one for a folder's name. No profile may put its value in any of these, on any platform, in any case, nor in `SECRET_RUN_FILLED`: secret-run says why, and runs nothing (exit 64). None of them is ever a value variable either: a stale profile or marker that names one leaves it where it is.
- **A profile may put its value in a listed variable**, such as `HTTPS_PROXY` for a proxy's address with its password. A hold started inside that one's command then leaves the variable out of its broker. No URL check is made while it is set, held or not ([Where a check may send the value](#where-a-check-may-send-the-value)). Such a profile also keeps the caller's own `HTTPS_PROXY` out of the broker, the command checks and the browser of every run that reads its profiles file, nested or not: a command check behind that proxy (`curl`, `gh`) that passed before 0.2.1 now fails, and a browser started then runs without the proxy.
- **When `NO_PROXY` is a value variable, and it is set, the proxies' addresses go with it** (`HTTP_PROXY`, `HTTPS_PROXY` and `ALL_PROXY`, in either case): left alone, they would take in what their caller keeps from them, a check of this machine among it. The broker, the command checks and the browser then have no proxy. No URL check is made while a proxy is set at all.

## The stable command

For use by hand (a CLAUDE.md line, a script of yours), the plugin keeps a stable copy of the command in the state folder, so a path to it stays the same across the plugin's updates:

| Where | The command |
| :- | :- |
| Windows, Git Bash | `node "$LOCALAPPDATA/claude-self-tools/secret-run.mjs"` |
| Windows, PowerShell | `node "$env:LOCALAPPDATA\claude-self-tools\secret-run.mjs"` |
| macOS, Linux | `node "${XDG_STATE_HOME:-$HOME/.local/state}/claude-self-tools/secret-run.mjs"` |

It is a short file that starts an installed copy of the plugin (`tools/secret-run.mjs` in it) and says which version wrote it. A session writes it when it starts, but only from an installed copy (never a `--plugin-dir` folder, a worktree or a checkout, whose code is no release) and only where there is none or the one there says a lower version. So the shim follows the highest version installed, a session still on an older version never takes it back, and an unreviewed checkout never takes it over. The tool's lines never name it. A shim left naming a version that's gone fails, naming the missing file, and runs nothing; removing it is safe, and the next session of an installed version writes it again. It needs Node.js 20 or later on `PATH`, and on Windows Node.js 22 or later (libuv 1.48 or later): an earlier one looks for a program named without a folder in the current folder first, whatever secret-run sets, so there every run is refused before a form opens (exit 64), and only `--list`, `--hold-status`, `--end-hold` and `--help` answer. Its words, as `secret-run --help` prints them:

```
secret-run <profile> [--hold <minutes>] [--timeout <s>] [--redact <regex>]... -- <command...>
secret-run <profile> --use-hold [--redact <regex>]... -- <command...>
secret-run --end-hold <profile>
secret-run --hold-status
secret-run --list
secret-run generic --prompt <text> (--check-url <url> [--check-header "Name: {value}"]... [--check-status <code>]... | --check-cmd <cmd> | --no-check) [--shape <regex> --shape-says <words>] [--spaces-inside] [--url <https url>] [--env-var NAME] -- <command...>
```

- A command, or a check's program, named without a folder is looked for on `PATH` alone (0.2.1 or later, its holds included). On Windows that keeps out the current folder, which comes before `PATH` otherwise: name a program there by its path (`.\tool.exe`). The command's program is checked before any form opens. A path that names no file is refused with exit 127, "not found: <path>", on every platform. On Windows secret-run starts programs without a shell, so a batch shim such as `pnpm.cmd` can't be run: a command whose program is one, or is found only as one, is refused with exit 65 and the shim's path, and nothing is asked for. A path with no extension that has a shim beside it is refused as that shim. Pass the program the shim runs instead, such as the `.exe` beside it. A name nothing is found for is refused with exit 127, "not found on PATH". A profile's check command given as `argv` gets the same checks before the form, its words naming the check; a shell check and `generic`'s `--check-cmd` are not checked, since cmd.exe runs them.
- `--redact <regex>` masks more of what this run prints. `--timeout <s>` is how long the form waits (300 by default). `--profiles <file>` reads another profiles file than your own: its profiles run no command check, and their HTTP checks go only where `--check-url` may ([Where a check may send the value](#where-a-check-may-send-the-value)).
- `generic`: `--prompt` and exactly one of `--check-url` (with `--check-header` and `--check-status` as it needs; 200 by default), `--check-cmd` (a shell command that reads the value on its stdin and exits 0 when it is right) or `--no-check`. `--check-url` goes only to this machine, a built-in vendor host or a host on the check hosts in your own profiles file. The value is in `SECRET` unless `--env-var` names another variable. It runs once and is never held.
- Exit codes: the command's own; 1 nothing was run (cancelled, timed out, no browser opened the form, no hold), or, as its words then say, a hold took the command or stopped answering and it may be running; 4 the form couldn't listen; 64 a usage mistake, said on stderr, and nothing run; 65 the command's program, or a profile's check command, is a batch shim or script (Windows), refused before the form; 127 the command couldn't start, its program isn't on `PATH`, or its path names no file, all refused before the form when they are checked; 128 a signal ended it, its output couldn't be read, or its output couldn't be shown safely, which its words then say (with a hold, that ends the hold, as does masking that can't be set up for a command).

The plugin does nothing in a `claude --cloud` start process, which creates a cloud session and exits without running a turn here: its start writes no stable command. It is known by its own command line (`--cloud` among its arguments), read by one fixed Windows PowerShell script only when the stable command is due to be written, the one process the plugin starts; where that can't be read, it is written as above.

## Profiles

A profile names what a secret is for. Your profiles are your own: they live in your own profiles file, never in the plugin, and nothing ships but `generic` and an example ([`tools/secret-run/profiles.example.json`](tools/secret-run/profiles.example.json)). `secret-run --list` lists them and names the file. Without a file you have `generic` alone.

**Your own profiles file** is `secret-profiles.json` in the trust root: `<home>\AppData\Local\claude-self-tools` on Windows and `<home>/.local/state/claude-self-tools` elsewhere, where `<home>` is the home folder the system keeps for your account (`os.userInfo()`: on Windows the profile folder of the process's token, elsewhere your passwd entry's). No variable moves the trust root: not `SELF_SECRET_HOME`, `LOCALAPPDATA`, `APPDATA`, `USERPROFILE`, `XDG_STATE_HOME` or `HOME`.

**The state folder** keeps the holds and the stable command: `%LOCALAPPDATA%\claude-self-tools` on Windows, and `$XDG_STATE_HOME/claude-self-tools` (or `~/.local/state/claude-self-tools`) elsewhere; `SELF_SECRET_HOME` moves it. On most machines it is the trust root. A run reads one profiles file: the one `--profiles` names; else, while `SELF_SECRET_HOME` is set, `secret-profiles.json` in that folder; else your own. Only your own is yours in what follows: a profile from either of the others is from another file.

**The state folder, the trust root, and any profiles file, must be yours alone to change.** A profile says where a paste goes (its check) and what runs (a check's command), so secret-run reads none from a folder or file another account could change, and says which and why (exit 64, nothing run):

- elsewhere than Windows, one owned by another user than you or root, or that its group or others can write (`chmod go-w <path>` fixes yours), as OpenSSH holds its own files;
- on Windows, one owned by another account than you, SYSTEM or Administrators, or that an allow grant lets another account write (Users, Authenticated Users, Everyone).

So `SELF_SECRET_HOME` must name a folder only you can write. On Windows that rules out a folder on a second drive whose root lets every signed-in user change what is under it, as such drives often do; `%LOCALAPPDATA%` is yours alone. The same holds for a file named with `--profiles`.

A profile holds no secret. The file is a JSON object of profiles by name (lowercase letters, digits and hyphens, at most 64; keys that start with `$` are notes, and `$checkHosts` is the check hosts, below; `generic` is built in and can't be redefined). Here `$checkHosts` lets `generic`'s `--check-url https://api.example.com/...` run; the `github-token` profile, being in your own file, needs no entry, and `api.github.com` is built in:

```json
{
  "$checkHosts": ["api.example.com"],
  "github-token": {
    "title": "GitHub token",
    "envVar": "GH_TOKEN",
    "prompt": "Paste a GitHub token for the gh command that asked for it.",
    "url": "https://github.com/settings/personal-access-tokens",
    "pattern": "github",
    "check": {
      "type": "http",
      "url": "https://api.github.com/user",
      "headers": { "Authorization": "Bearer {value}", "User-Agent": "secret-run" },
      "expectStatus": [200],
      "reached": "the account {login}"
    }
  }
}
```

| Field | What it is |
| :- | :- |
| `title` | The form's heading (the name when left out). |
| `envVar` | The variable the command reads the value from. Required. Not one every program is given back (`PATH`, `TEMP`, `USERPROFILE`, `NODE_V8_COVERAGE` and the rest), nor one by which Windows finds the program to run (`ComSpec`, `PATHEXT`), nor one by which the state folder is found (`SELF_SECRET_HOME`, `LOCALAPPDATA`, `XDG_STATE_HOME`, `HOME`): [The value variables](#the-value-variables). Nor `SECRET_RUN_FILLED`; `--env-var` is held to the same. |
| `prompt` | What the form asks for. Required. |
| `url` | Optional: the page where the key is made, linked under the prompt. https, with no user name or password in it. |
| `check` | Required for a named profile: what the value must pass before anything runs (below). |
| `shape` | Optional: `{ "pattern": "<regex>", "says": "<words>" }`, the key's shape and the words the form finishes "it should ..." with. A value without it is refused before the check is asked. |
| `spacesInside` | Optional: `true` lets whitespace sit inside the value (a passphrase). Leading and trailing whitespace is always trimmed. |
| `pattern` | Optional: a kind of key from [`tools/secret-run/patterns.json`](tools/secret-run/patterns.json) (`github`, `neon`, `vercel-ai-gateway`), each from its vendor's documentation, which gives the shape, `spacesInside` and redaction patterns in its place. |
| `redact` | Optional: more regular expressions to mask in what the command prints (a pattern's come first). |

A check is one of:

- `{ "type": "http", "url": ..., "method": "GET", "headers": {...}, "expectStatus": [200], "reached": "...", "timeoutSeconds": 15 }`: a request made by secret-run itself, `{value}` where the value goes, in the path, query or headers only, never the host (a name lookup would carry it to a DNS server). The URL is https, or this machine. It passes when the status is one of `expectStatus`; `reached` is a template of dotted paths into its JSON answer (`{account.name}`) that the form and stderr show. It never follows a redirect: a 3xx answer fails the check, whatever `expectStatus` says, naming the host it pointed to (never its path or query), and the value goes nowhere else. It reads at most 1 MiB of the answer.
- `{ "type": "command", "argv": [...] }` or `{ "type": "command", "shell": "..." }`, `"timeoutSeconds": 30`: a command that reads the value on its stdin and exits 0 when it is right; its first line of output is what it reached, its last line of stderr why not. One that runs out of time is ended with every process it started. Only a profile of your own profiles file may have one.

What a check, or its command, says is scrubbed of the value before the form shows it.

### Where a check may send the value

A profile of your own profiles file sends the value where its check says: you wrote it. Any other check goes only to this machine (`127.0.0.1`, `localhost` or `[::1]`, at any port), to a built-in vendor host, or to a host on your check hosts: `generic`'s `--check-url`, and the HTTP check of a profile from another file (`--profiles`, or a folder `SELF_SECRET_HOME` names). A profile from another file may have no command check at all. Either is refused before the form opens (exit 64), naming the host alone, never the URL's path or query, and the ways on: add the host to your check hosts, use one of your own profiles, or run `generic` with `--no-check`; for a command check, put the profile in your own profiles file.

The built-in vendor hosts are `api.github.com`, `console.neon.tech`, `ai-gateway.vercel.sh`, `api.vercel.com`, `api.linear.app` and `api.cloudflare.com`, so a `generic` check to one of these vendors works as it is. Each matches exactly, at https's default port alone, and no name under it matches unless it is listed itself (`uploads.github.com` doesn't). The list is in the code (`VENDOR_HOSTS` in `tools/secret-run/check.mjs`), frozen, and no variable, option or file changes it. A check to any other host needs a named profile of your own, `--no-check`, or you adding the host to your check hosts.

A check that isn't from your own profiles file also sets no header that names the site its request goes to, which an edge serving many sites could route it by in place of the URL's host: `Host`, `:authority`, `Forwarded`, `X-Forwarded-Host`, `X-Original-Host` or `X-Host`, matched in any case and with any spacing around the name; nor a header with no name. It is refused before the form opens, naming the header. A profile of your own may set them.

No HTTP check is made, your own profiles' included, while secret-run's environment can send its request through another machine or have it trust another's certificate: `HTTP_PROXY`, `HTTPS_PROXY` or `ALL_PROXY` (in any case), `NODE_USE_ENV_PROXY`, `NODE_TLS_REJECT_UNAUTHORIZED`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `OPENSSL_CONF` or `OPENSSL_MODULES` set to anything, or `NODE_OPTIONS` (or Node's own options) naming `--use-env-proxy`, `--use-openssl-ca`, `--tls-…` or `--openssl-…`, read as Node reads them (`_` for `-` in a name, quotes dropped). The run is refused before the form opens, naming the variable, never its value: run secret-run without it, or use `--no-check`. Node reads these variables as it starts, before secret-run's first line, so a guard that reads the line a session runs (a coordinator's, say) refuses setting them on a secret-run line too. `NO_PROXY` alone is fine, and the command still gets its caller's environment whole. Node's `fetch` takes no TLS options of its own without the `undici` package, so the request trusts what Node trusts by default.

Only the built-in `generic` takes its prompt and check from the command line. A profile in any file that says `"fromCommandLine": true` is refused, your own file included.

The check hosts are a list in your own profiles file, under `$checkHosts`, which you add a host to yourself, and which adds to the built-in ones; the list in any other file is never read:

```json
{
  "$checkHosts": ["api.example.com", "keys.example.com:8443"],
  "github-token": { "...": "..." }
}
```

- An entry is a host name, written as the URL parser writes it: lower case, an international name in its punycode form (`xn--...`), no trailing dot, and no port unless it isn't 443. An entry written otherwise is refused, saying how to write it, and so is the whole list while it holds one.
- It matches exactly. A host listed with no port matches only https's default port; `host:port` matches only that port. A listed name with more after it (`https://api.example.com.evil.example/`) is the host `api.example.com.evil.example`, and a listed name in the query (`https://evil.example/?api.example.com`) leaves the host `evil.example`: each matches nothing but itself. A check URL with a user name or password in it is refused outright, whatever its host.
- No wildcards: one would let any name under a domain take the key.
- A file with no list lets no host but this machine and the built-in ones take a check that isn't your own.

## Threat model

**What it guards against:**

- **The value in the conversation.** You type it into a page in your browser, never the chat, so the session, its transcript and Claude's context never hold it. The plugin never touches it: its tool reads no secret and starts no process, and its answers hold only paths, the session's own words and fixed text. Nothing of a value crosses the plugin's events, which other plugins' hooks can see.
- **A command that prints it by accident.** Everything the command writes, on stdout and stderr, is held until its line is complete and masked before it goes on: the value, each of its lines, its upper and lower case, its URL and form encodings, its JSON escapes (as other encoders print them too: `\u` escapes past ASCII or for `<`, `>` and `&`, and `\/`), its string-literal and HTML escapes, base64 (padded and not), base64url and hex, its UTF-16, its stretch of any longer base64 blob (an HTTP Basic header), and its base64 and hex wrapped at the usual widths; and each profile's patterns. A value split across writes is still caught. secret-run's own words, the hold-status list and the hold's record hold no value either.
- **Anything off this machine.** The form listens on this machine's loopback addresses alone: 127.0.0.1, and ::1 at the same port where the machine has one, so no other program answers the form's name at either. The hold's broker listens on 127.0.0.1 alone.
- **What a page left in your browser before.** A service worker, cache or storage that a page left at `127.0.0.1`, at `localhost` or at any other name, on any port, belongs to another origin than the form's: the form's address names this machine by a new name each run (128 random bits under `.localhost`), and the form answers that name and port alone (any other `Host` gets 403 and no body), so nothing left elsewhere applies to it. Its cookie is kept for that name alone, and the answers that open the form also send `Clear-Site-Data: "storage"`.
- **Another web page, or a copy of the address.** The form's address carries a random 32-character nonce, which your browser's first visit trades for the form's cookie (HttpOnly, SameSite=Strict), and so spends. Every later request must carry that cookie; without it the answer is 404, so a copy of the address that leaked (the command line of the program that opened it, the history) is dead once your browser has opened it. secret-run never prints it. That program is the browser itself when the form opens as an app window, as it was `cmd /c start` before (and is `open` or `xdg-open` on macOS and Linux): a process of yours can read the address in that command line, and on Linux so can another user's, through `/proc`; a browser that wasn't running before keeps it there for as long as it runs. Its nonce is spent all the same. A web page can't learn either: the form tells no other page its address (a same-origin referrer policy; its link sends none), its link opens with no opener, and no page can frame it. A request for another Host (a DNS rebinding page) is refused, and so is a POST your browser marks as sent from another page (an `Origin` other than the form's own, `null` included, or its `Sec-Fetch-Site`), before anything else is looked at. The page's one script is allowed by its hash alone. It sends your paste by `fetch` to the form's own address, with the form's cookie and through the same checks as the form's own POST, and reads an answer that says only what happened (accepted, refused and why, cancelled, closed or expired), never the value; so the page never navigates, and its window, which keeps its one history entry, can close itself. The policy's `connect-src` is the form's own origin: the page can send nothing anywhere but to itself.
- **Another page at the form's own address.** Only the rendered form's tokens can submit or cancel: the page the form draws carries two random tokens (256 bits each) that exist in that page alone, each compared in constant time and used once, and the form is drawn once. A POST without the right token is refused (403, no body) and changes nothing. Every other answer at the form's address has no body, or is served with a policy of `sandbox` (no script, no form, no origin of its own) and `default-src 'none'`: the redirect that trades the nonce, the page that says the address was opened, the one that says the form is shown already, the end pages, the errors and the answers Node would give on its own. Every answer, the form's included, says `Cache-Control: no-store`, and the form's origin is new each run, so no answer an earlier server gave is kept for it. So nothing but the form's own page can run there. Only the browser that traded the nonce holds the cookie that draws the form, and it follows the trade's redirect to the form within that one navigation. A server at the form's name and another port is sent the form's cookie (a browser keeps cookies by host, not by port), but the cookie alone neither draws the form again nor submits or cancels it.
- **The browser keeping it.** The field is masked text, not a password field, so the browser offers no save; every answer says `no-store`.
- **A wrong or mistyped key.** It is trimmed, held to its shape, then checked, before anything runs; the check's HTTP request is https or this machine.
- **A value left behind.** It is never written down. A hold keeps it in one process's memory for at most 120 minutes (the broker caps it itself), though a command already running through it keeps its copy until it ends (Holds, above). No process secret-run starts but the command gets a value variable, with one exception, Windows PowerShell's first run ([The value variables](#the-value-variables), above, with what that can't see): so a secret another run put in the caller's environment isn't kept in the broker for the hold, nor in a browser that wasn't running and keeps its environment for as long as it runs, nor in a check's command, nor, on Windows, in `reg.exe` or `taskkill.exe`. Windows PowerShell gets neither `SECRET`, the marker's names nor, once the profiles file is read, any profile's variable; its first run (the ACL check) comes before the profiles file is read, so it does get any profile's variable that is in the caller's environment. A hold's start-time check (Holds) runs it with the run's variables left out, and starts it not at all where the profiles file can't be read. The broker's environment is a short list of its caller's variables, and `NODE_OPTIONS` isn't on it. On a Node that offers `--disable-sigusr1` (22.14 or later; on 23, 23.7 or later), no inspector signal reaches the broker either; on an older Node, a process of your own user could switch its inspector on. Its folder of records (port, pid, a random token, never the value) is yours alone (`icacls` on Windows, mode 700 elsewhere).
- **Profiles another account planted.** A state folder, trust root or profiles file another account owns or can write is refused before any profile in it is read (Profiles, above), so no one else can point a profile's check at their own server or command.
- **A check that sends the value where you didn't choose.** A session that names its own check (`generic`'s `--check-url`, or a `--profiles` file of its own) can send the value only to this machine, a built-in vendor host or a host on your check hosts, which only your own profiles file holds and no variable moves, and can run no command check from a file of its own ([Where a check may send the value](#where-a-check-may-send-the-value)). Nor can its headers name another site, nor its environment route the request through a proxy or have it trust another certificate. A check never follows a redirect. The form names where the value is checked and the command it goes to before you paste.
- **Another local process at a hold's port.** Each side proves it holds the hold's token (an HMAC of the other's nonce) before the other acts: a caller sends nothing but a nonce until the broker has proved itself, and a broker runs nothing for a caller that hasn't. What either can't read it refuses or hangs up on: a broker's hold goes on, and a caller takes what answered for no broker, or, once it has proved itself, for one that isn't answering. A record whose broker is gone is cleared, not used.
- **A program planted in the folder you work in.** On Windows a program started by name is looked for in the current folder first. secret-run never does that for a command or a check, held or not (0.2.1 or later, its holds included), whether or not its caller's terminal does. What the command itself then looks up is its own affair: it has its caller's environment (Claude Code sets `NoDefaultCurrentDirectoryInExePath` in it; a plain terminal doesn't). Nor can it cover the shell that starts it: in `cmd.exe`, from a terminal without that variable, `node` itself is looked for in the current folder first, so give its full path there. A folder on `PATH` that isn't a full path is still looked in, and a hold an older secret-run started looks in the current folder first until it ends, unless its terminal had that variable and its Node.js is 22 or later (libuv 1.48 or later).
- **The value in argv.** It is in the one variable of the one command, and in no command line: not secret-run's, not the broker's, not the command's, not the browser's (which holds the form's address alone).

**What it doesn't guard against:**

- **A command written to leak it.** The session chooses the command, and the command has the value. One that prints it in pieces, reversed, in some encoding not listed above, or sends it over the network or into a file, gets it out. So does any command run through a hold, which needs no paste. Masking is for accidents. Read the command a session asks to run with a secret; the Bash call shows it.
- **A look-alike form.** A session that can run commands could open a page of its own that looks like this one. Paste only when you expected the request.
- **A command you didn't read.** The tool refuses a subagent, but secret-run itself can't tell who runs it; and an allow-listed secret-run runs whatever a session writes. The Bash permission prompt is the place to read it.
- **A browser that asks the network's DNS for the form's name**, where secret-run can't tell which browser opens it (a default other than Chrome, Edge or Firefox on Windows, or what `xdg-open` opens on a Linux without `systemd-resolved` or `nss-myhostname`): a DNS server that answers any name could send the window to another host ([Opening the form](#opening-the-form)). On macOS before 26, where Safari does that, secret-run opens Chrome, Edge or Firefox instead, or nothing.
- **An opener you didn't choose.** The form's address goes to the program that opens the browser: the platform's own (found on `PATH`, or in the folders Windows names), or the script `SECRET_PASTE_OPENER` names ([Opening the form](#opening-the-form)). A command line that changes which program that is hands the address to that program. It may pass the address on, and open your window too; the address opens the form once, so only one of them gets the form. The Bash permission prompt shows it.
- **Anything running as you.** A process of your user can read the hold records (the token), talk to a broker, or read a process's memory. secret-run keeps the value from the session's view, not from your own account.
- **Your browser and clipboard.** An extension with access to the page can read the field; a clipboard history keeps what you copied.
- **The check's endpoint.** It receives the value: that is the check. Name only the vendor's own API, and list only such hosts in your check hosts: a built-in or listed host receives whatever value a session's `generic` check sends it. `generic`'s own `--check-cmd` is a command the session chose, as the command after `--` is.
- **The partial forms redaction misses:** hex with spaces between its bytes, a value with a colour code inside it or wrapped at some other width, the first part of a value alone, rot13, and its letters in a mix of cases of their own (all upper and all lower case are caught).
- **Memory written to disk** by the system (a swap file, a crash dump) while a hold is live.
- **A process that leaves the command's process tree keeps the value.** When masking fails, secret-run ends the command and the processes it finds the command started; one outside that tree isn't found, and keeps running with the value.

## What it keeps where

In the trust root: `secret-profiles.json` (yours, when you make it, with your check hosts). In the state folder, on most machines the same folder: `secret-run.mjs` (the stable command, for use by hand), and `secret-run/holds/<profile>.json` for each live hold: its profile, variable, fingerprint, port, pid, the pid's start time (`created`), a random token and its times. Nothing else, and never a value. The plugin's own store holds only the update check's answer.

## Update check

When Claude calls this plugin's tool, and the last check is 30 minutes old or there hasn't been one, the plugin checks whether a newer version is published. It fetches this plugin's `plugin.json` from the `main` branch of the repository its installed `plugin.json` names, [`plugins/self-secret/.claude-plugin/plugin.json`](https://raw.githubusercontent.com/moefingers/claude-code-self-tools/main/plugins/self-secret/.claude-plugin/plugin.json), and compares its `version` with the installed one.

- **A plain GET of a public file.** The plugin adds no headers, query or body, and sends nothing about you, the session or the machine. GitHub sees the request as it sees any web request: the address it comes from, the time, and the headers Claude Code sends on its own.
- **At most every 30 minutes.** The check's time and answer are kept in the plugin's own store, so a reload, or another session on this machine, uses that answer until it is 30 minutes old. Sessions that come due at the same moment each make their one request.
- **It never holds up the tool.** The check runs beside the call, which never waits on it. Offline, refused by policy, a 404, a rate limit, no answer within 5 seconds, or anything but a plain version such as `0.2.0` all mean no notice.
- **When a newer version is out**, a toast tells you, and the result of one of Claude's next calls ends with a line like this:

  > self-secret 0.1.0 is out of date (0.2.0 is published). To update, the person runs: claude plugin marketplace update claude-code-self-tools, then claude plugin update self-secret@claude-code-self-tools, then /reload-plugins in each open session (a new session loads the update on its own). Don't run these yourself unless the person asks.

  The line is fixed text. Only the two version numbers vary, and each must be three plain numbers. Nothing else from the fetched file reaches Claude. A session is told of each check once, and at most once every 30 minutes, not on every call, and the toast follows the same rule. A call carries only what an earlier check found: the call that starts a check doesn't wait for its answer.
- **Turn it off** with the plugin's `updateCheck` setting: `off` never checks. Set it in `/config`, or from your shell:

  ```
  echo '{"updateCheck":"off"}' | claude plugin configure self-secret@claude-code-self-tools --values-stdin
  ```

  which saves it in settings.json as `"pluginConfigs": { "self-secret@claude-code-self-tools": { "options": { "updateCheck": "off" } } }`. Nothing is checked while `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set, to any value, or for a subagent's call.

## Develop

secret-run's tests are Node tests beside it, run with the repository's other checks (`node scripts/test-all.mjs`), or alone:

```
node --test "plugins/self-secret/tools/secret-run/*.test.mjs"
```

They drive the form over HTTP as a browser would, and as the page's script does, against a stand-in check, with made-up values built at run time, a state folder of their own, and a trust root of their own, which they give secret-run only through `useTrustRoot` in `tools/secret-run/where.mjs`, in the test's own process or in a script that calls it and then imports `secret-run.mjs` (the testkit's `rootedCli`), never by a variable or an option; they never open a browser (their opener, `SECRET_PASTE_OPENER`, is a script that hands each address to the test; on Linux one starts a stand-in `xdg-open` of its own, to read the environment a browser is given), read the registry or read your profiles. How the form opens is held as a table (`browser.test.mjs`), and the page's script as text, since no browser runs there. The hooks module's tests run with `claude plugin test plugins/self-secret`.

## Install

```
/plugin marketplace add moefingers/claude-code-self-tools
/plugin install self-secret@claude-code-self-tools
```
