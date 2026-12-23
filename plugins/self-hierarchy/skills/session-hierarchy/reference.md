# Session hierarchy: reference

The long form of [SKILL.md](SKILL.md): each self tool in detail, how to launch a session, and checklists for briefing subagents. Each plugin's own README is the authority on its tool; this page says how a hierarchy uses it.

## What every self tool shares

- **It acts on the session that calls it.** No self tool acts on another session. To restart a lane, the coordinator asks it to, and the lane calls the tool.
- **Subagents are refused.** A subagent that calls one is told to finish its piece and say what it needs. The session that launched it calls the tool.
- **It waits for the turn to end, so the session goes idle for it.** The `_after_turn` tools, `remote_control`'s `connect`, `reconnect` and `rename`, and `chrome_ensure`'s reconnect queue their action, and it runs once the turn ends with Claude's answer. Each ends its description with one instruction in the same words, naming its own confirmation: Go idle and end every turn until you see «<plugin>: <what happened>. You may continue.» confirming it. The call's answer is one line naming what is queued and that confirmation.
- **Every path ends with a message the session can match.** Once the action has run, the plugin sends the confirmation as a turn of its own, with the session's `resume` after it in the same message. When it can't run (refused, failed, cancelled because a turn got in first, a plugin reload before it ran), it sends the not-done line: <plugin>: not <done> (<why>). You may continue. Where the calling conversation can't receive the confirmation, the first message after carries it: the cleared conversation's first prompt, the restarted process's first message, the row a conversation keeps as it exits or switches away. A message the person sends while the session waits is answered after the confirmation, which says to answer it first. `color_after_turn` alone sends none, and says instead: What it queues runs only once your turn has ended and the session is idle, so anything done meanwhile pushes it back. Nothing waits on it, though, and nothing resumes the session after it: you need not end your turn for it; it runs at the next idle moment.
- **A wake-up is waited for differently.** `wake_after` arms at the turn's end and then runs on a timer that later turns don't hold back, for up to a day, and a closed terminal or a `/resume` elsewhere drops it with no message. So it never tells the session to end every turn, and says: End this turn now: the wait starts when it ends. The wake-up arrives as «Wake-up: <note>»; handle anything that arrives meanwhile, and call cancel_wake if the answer comes first.
- **An interrupted turn cancels it.** Stopping the turn drops what that turn queued, with a notice; the not-done line goes to the session as a note with the person's next message, never as a turn of its own.
- **A new turn cancels a queued restart, switch, exit or clear.** A message from a peer starts a new turn. The cancelled tool sends its not-done line as a turn of its own after it; from the third cancel in a row of a restart or a switch, the line says the session is busy, and to queue it again when it is idle or ask the merger or the owner.
- **Commands run when the session is idle.** Claude Code queues a plugin's command (`/exit`, `/clear`, `/resume`, `/reload-plugins`, `/mcp`, `/rename`) behind anything already waiting. Under a steady stream of messages and notifications, it can wait a long time. Only a compaction can run between turns, ahead of what is queued.
- **A pending marker.** While an exit or a restart is queued, self-exit and self-restart keep a pending marker for the conversation. A coordinator plugin that reads it holds its deliveries, so no message starts a turn that cancels the exit or restart.
- **A tool that takes a `resume` carries on by itself.** The `resume` follows the confirmation, in the message that starts the next turn once the action has run. Leave it out only when the next step waits on someone else.

## The tools, one by one

Claude sees each tool as `mcp__<plugin>__<tool>`.

### `compact_after_turn` (self-compact)

- Inputs: `keep` (required: what the summary must hold on to), `resume` (optional), `when` (`between-turns`, the default, or `idle`).
- Keeps a summary and loses detail. The process and the conversation go on.
- `between-turns` compacts as the turn ends, ahead of anything queued; what was queued then runs on the compacted conversation. `idle` waits half a second after the turn ends, so anything queued goes first.
- In a hierarchy: put your area's open threads, PR numbers and heads, decisions, and where your notes are in `keep`. Put the next piece in `resume`.

### `compact_reminder` (self-compact)

- Inputs: `levels` (optional: such as `"40%, 70%"` or `"300k"`, at most 20; `"off"` or `""` goes back to the setting), `notes` (optional, with `levels`: a note of your own per level, one line of plain text, at most 120 characters, no angle brackets).
- Sets this conversation's own compact reminder levels, in place of the `compactReminder` setting's, for this conversation alone. They last across a compaction, a restart and a resume. With no inputs, it says the levels, where they come from, which have passed since the last compaction, and where the window stands.
- The reminder is one polite line on the next turn when the window passes a level. Nothing is required: compact at a finished break, or carry on mid-piece.
- Answers at once and queues nothing, with a toast for each change. Behind ToolSearch.
- In a process's first seconds (every new session included) and in the seconds after a `/clear` or a `/resume`, while the session's id may still name another conversation, it sets nothing and says how long to wait.
- In a hierarchy: a coordinator sets an early level, a builder with one big piece a late one, and a session about to start a large piece one just ahead of where it stands.

### `context_usage` (self-context)

- No inputs. Read-only.
- Says the tokens used, the window, the percentage, and whether auto-compact is on.
- Call it at a break, to decide whether to compact before the next piece starts.

### `restart_after_turn` (self-restart)

- Inputs: `reason` (required, recorded in the transcript), `resume` (optional: the first prompt after the restart).
- A fresh process on the same conversation (`claude --resume <id>`). The context stays.
- Windows only, in a terminal. It resumes in the same tab through the `claude` wrapper, in a slot pane when the session runs in one, or else in a new window.
- It needs a safe point. It refuses while anything runs under the session (a background job, git, a build, a test or a lint, a dev server, a heavy job), while a git operation is in flight in the repository (a restart alone goes past a merge, rebase, cherry-pick, revert or bisect paused in a linked worktree the session neither started in nor works in, and names it), while a session cron is set, while a subagent hasn't ended, and while a wake-up is pending. Each refusal names what holds it and how to stop it.
- It refuses a second restart within 2 minutes of the last.
- In a hierarchy: the usual repair for a dead tool, and the way to load a new plugin version with a clean process. The coordinator asks a lane to restart at its next finished break.

### `clear_after_turn` (self-clear)

- Inputs: `why` (required: `complete` or `contaminated`, nothing else) and `handoff` (required: the first prompt of the cleared conversation).
- Loses the whole story. Only the `handoff` survives. A leaving row records why.
- It refuses while a subagent is pending, running or waiting.
- Plugins, their tools and their timers carry on through a clear.
- In a hierarchy: rare. A lane's long story of how its piece fits the whole is worth keeping, so compact or restart instead.

### `switch_after_turn` (self-switch)

- Inputs: `to` (required: the conversation's id), `reason` and `notes` (required, recorded in both conversations), `resume` (optional), `trees` (optional: the worktrees the session worked in, each of which must be clean).
- Moves the terminal to another conversation: in place when both share a project folder, in the pane's slot, in the same tab through the wrapper, or else in a new window. This conversation's context is kept, to resume later.
- It checks that the other conversation is open nowhere on this machine, and that nothing runs under this session.
- Wake-ups pending in the process are dropped. Set them again where they are still needed.
- Windows only. For the owner's own use: call it only when the owner asks.
- Where a coordinator plugin runs switches for the session, every call refuses: switches there come from the coordinator plugin.
- The arriving conversation reads the reason, notes and resume as that session's words, not the owner's. They grant no new permission.

### `exit_after_turn` (self-exit)

- Inputs: `reason` (required), `note` (optional: for whoever resumes the session).
- Ends the session. Remote Control ends with it. The reason and the note are recorded for whoever resumes it.
- It refuses while a session cron is set, a background job runs under the session, or a subagent hasn't ended, naming each with how to stop it. A pending wake-up holds it.
- Only with a person at the prompt: a `-p` run or an SDK host is refused.
- In a hierarchy: when the coordinator retires a session, the session writes its notes, then exits.

### `wake_after` and `cancel_wake` (self-wake)

- Inputs: `minutes` (1 to 1440) or `seconds` (30 to 86400), and `note` (what to check on waking). `cancel_wake` takes no input.
- Sends the session "Wake-up: <note>" that long after the turn ends, starting a turn of its own. If a turn is running then, it waits until the session is idle.
- One wake-up at a time: a new one replaces the old.
- It survives a plugin reload. A `/clear` carries it to the new conversation. A switch, or a `/resume` to another conversation, drops it. Quitting Claude Code drops it.
- A wake-up pending holds a restart, an exit and a switch. Cancel it first if it was only for this process.

### `reload_plugins_after_turn` (self-reload)

- Inputs: `resume` (optional).
- Runs `/reload-plugins` once the turn ends. Plugin code is replaced; plugin session state stays; plugin timers and variables start over.
- When the reload would change which MCP tools are loaded, Claude Code skips it until it is run with `--force`, which is left to the owner. The tool says so.
- In a hierarchy: a plugin rollout reaches each session through a reload or a restart, at that session's next finished break. The coordinator says which, and when.

### `reconnect_mcp_after_turn` (self-mcp)

- Inputs: `server` (its name as `/mcp` lists it, or `all`), `resume` (optional).
- Runs `/mcp reconnect <server>`. The server's session starts over: what it kept for this session is gone.
- A server that needs sign-in, or one turned off, stays the owner's to handle.

### `tools_check` (self-check)

- No inputs.
- Echoes a fresh nonce through the Bash and PowerShell tools as Claude calls them, each within 10 seconds, and lists the MCP servers (exercised only through probes the owner names). On Windows it says how much room the session's env leaves a Bash command.
- Its answer ends with the repair for what failed: most often a restart for a dead tool, or a reconnect for a failed MCP server.
- It writes a small record of which tools failed. A coordinator plugin can read it to see a lane whose tools died.

### `session_check` (self-check)

- No inputs. Only reads: it writes nothing and queues nothing; on Windows its first call in a process takes a few seconds (it reads the process's command line), later calls reuse that. A subagent may call it; its lines are then its own where the engine has them.
- One plain line each: the model now (as `/model` shows it), the `--model` the session's claude.exe was started with (Windows) and whether they differ, the effort of the last request, the working folder, the project root, the repository's root and the session id. A value it can't read says `can't tell (<why>)`.
- The Bash tool's shell may have changed folders since: `pwd` there shows where. After a restart that names a model, the restarted session's first message also carries `Model now: <model>` after the confirmation.

### `remote_control` (self-remote-control)

- Inputs: `action` (`status`, `connect`, `reconnect` or `rename`), `name` (the title; required for `rename`, and for `reconnect` as a session name: lowercase letters, digits and hyphens), `resume` (optional).
- `status` reports. `connect` connects the session under a title, once the turn ends, only if it isn't connected. `rename` sets the session's title. `reconnect`, for a session connected under the wrong title, opens the Remote Control panel once the turn ends, for the owner at the terminal to choose Disconnect this session, then connects again under `name`; with no one there, nothing more runs. Nothing disconnects without the owner's own choice in that panel. That panel is the terminal's, so `reconnect` refuses in a session Claude Code's terminal doesn't draw: in VS Code and the Desktop app the command disconnects at once. A `rename` after a `reconnect` in the same turn is refused; rename first, then reconnect.
- Restarts and switches carry the session's own name: a session started with `--name` and Remote Control on comes back connected under that name, with no reconnect needed.
- In a hierarchy: rename each session for its role, so the owner finds it in the app's session list.
- After an account change that cut a turn off, it resumes that turn with an idle step first: a short turn that ends at once, with no tool call, so what was queued for the idle moment runs before the work goes on. The plugin keeps the timer itself: 100 seconds after that short turn ended, it sends the message to resume, once, at the next idle moment with the prompt box empty. A notification, a peer's message or a wake-up in the pause doesn't stop it. The person's own message, a new stop (any turn in the pause that ends on an error, left to what resumes stops), an interrupted turn (read as the person's Stop) and the session's end do, and so do a few rarer ends its README lists. A restart during the pause loses it.

## Launching a session

**From a session, launch siblings with self-switch's `launch_sessions`, never with `wt` or `claude` by hand.** Each session is `{ name, folder, id?, prompt?, color?, remoteControl? }`: `name` is its `--name` (prompt box, terminal title, tab title) and its Remote Control name, Remote Control coming on under it from the first connect unless `remoteControl: false`; `id` resumes that conversation, and a resume of one another account started skips Claude Code's account prompt only when both accounts are in the person's `skipAccountPromptOwners` list; `color` is its prompt bar color; `prompt` is its first message. The tab runs the slot runner, so it stays as an idle slot when the session ends. The shell that hosts a launch follows the machine's order (PowerShell 7, then Windows PowerShell 5.1, then cmd.exe), which self-switch's `launch_shell` reads and changes. Its tool description is the authority; `plan: true` shows where each would open without opening anything.

By hand, start each session in its own terminal tab with self-switch's launch script, `claude-launch.ps1`. Every launch that opens a window keeps a copy for you at `%LOCALAPPDATA%\claude-self-tools\claude-launch.ps1`, and the claude wrapper's verified copy beside it. With `-Wrapper`, the session's later restarts come back to the same tab. By hand, from cmd or the Run box (in PowerShell, write `wt --%` for `wt`, so that PowerShell hands the rest on as written and a space in your profile's path stays quoted):

```
wt -w 0 new-tab --title lane-a powershell.exe -NoExit -ExecutionPolicy Bypass -File "%LOCALAPPDATA%\claude-self-tools\claude-launch.ps1" -Wrapper -Start <uuid> -Name lane-a -Dir <folder> -RemoteControl -PromptFile <file>
```

- `-Start <uuid> -Name lane-a` starts a new conversation with that id, under the role's name. `-Resume <id> [-Name lane-a]` resumes one instead, under that name when given, and `-Lane <name>` resumes a session's current conversation in its own folder, from `lanes.json`, under that name. A resume of a conversation another account started skips Claude Code's account prompt only when both accounts are in the person's own `skipAccountPromptOwners` list (self-switch's setting); otherwise the prompt shows.
- `-RemoteControl` turns Remote Control on at launch, under the session's name, so the owner can reach it from the phone at once. `-RemoteControl <name>` names it otherwise. `-Color <color>` sets its prompt bar color at its start (self-color applies it).
- `-PromptFile <file>` briefs it: the file's UTF-8 text is its first prompt, sent once. A restart later resumes it with `--resume` alone. The script refuses a prompt it can't deliver whole, saying why; its header lists the rules. It needs the native build's `claude.exe`: an npm install's `claude.cmd` runs through cmd.exe, which would read the prompt's `%` and `&` as its own, so a prompt is refused there.
- `wt` splits its command line at every `;`, even inside quotes: keep `;` out of everything after `new-tab` (use `-File`, never `-Command "a; b"`).
- A `-File` launch needs an execution policy that runs local scripts. Windows' default, `Restricted`, refuses it, and a hidden or closing window never shows why: pass `-ExecutionPolicy Bypass`. The script clears it again before claude.

The script does what the steps below do (with the wrapper's verified copy, never yours), then takes a last look (the conversation open nowhere else) and starts claude. By hand, without it:

1. Copy `tools/claude-wrapper/claude-wrapper.ps1` from the claude-code-self-tools repository to `%LOCALAPPDATA%\claude-self-tools\claude-wrapper.ps1`.
2. Dot-source it in the tab, or once in your PowerShell profile (`$PROFILE`), so `claude` runs the wrapper's function:

   ```powershell
   . "$env:LOCALAPPDATA\claude-self-tools\claude-wrapper.ps1"
   ```

3. Clear Claude Code's session markers. A shell that Claude Code started carries them, and a tab opened from one inherits them. `CLAUDE_CODE_CHILD_SESSION` makes the new session nested: it saves no transcript, and `--resume` leaves it out. The full list is `SESSION_MARKERS` in the repository's `shared/hooks/machine.ts`; the wrapper keeps the same list.

   ```powershell
   foreach ($name in 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PID', 'CLAUDE_EFFORT',
       'CLAUDE_CODE_BRIDGE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_REMOTE',
       'CLAUDE_CODE_REMOTE_SESSION_ID', 'CLAUDE_JOB_DIR', 'AI_AGENT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH',
       'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_CHILD_NOTES_DIR',
       'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS', 'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG', 'NO_COLOR') {
     Remove-Item "Env:$name" -ErrorAction SilentlyContinue
   }
   ```

4. Turn transcripts on for good. `CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1` keeps them on even if a marker a later Claude Code adds slips through. Everything the session starts inherits it, so a `claude` run nested in it saves a transcript too.

   ```powershell
   $env:CLAUDE_CODE_FORCE_SESSION_PERSISTENCE = '1'
   ```

5. Start the session under its role's name, in the folder it works in, with Remote Control on:

   ```powershell
   claude --name lane-a --remote-control lane-a
   ```

The wrapper resumes a restarted session in the same tab with the same environment rules: markers cleared, transcripts forced on. A restart or a switch out of a session started any other way opens a new window instead, or uses a slot pane where one is set up.

## Briefing a builder

A brief is all the context a subagent has. Give it:
- the goal, and the context it needs;
- each acceptance criterion, with the proof it needs: a test, or an observable check;
- its bounds: the files it may touch, and what it must not do;
- where the standing rules are.

The builder:
- works in its own worktree and branch, never the main checkout or another session's worktree;
- proves a fix with a test that fails before the change and passes after, and breaks the fix once to watch the test fail;
- fixes the class, not the instance: a defect is a sample, so it looks for the rest of its family;
- runs builds and checks through the slot script, and a dev server directly, stopping it by its PID on every exit path;
- commits nothing while another builder edits the same tree: a commit hook that lints and fixes staged files can sweep the other builder's edits into the commit;
- never skips hooks and never force-pushes; a bad push is fixed by a commit on top;
- stops and reports when a gate refuses it, and never routes around a refusal;
- says what it verified by reading, what by running, and what only the running system can settle;
- reports in under 200 words: the commit or PR, each criterion met or not, anything unverified, and any decision that belongs to the owner.

## Briefing a reviewer

Give it the diff or the head, the acceptance criteria and your questions. Never give it the builder's conclusions, or your own.

The reviewer:
- is read-only; any test or type check it runs goes through the slot script;
- runs none of the head's code when the head may come from an author you don't control (another developer, or an automated run): it reads, and takes test results from CI, because the head's tests could read credentials on this machine;
- verifies by reading, the way a proof is checked, and names what reading can't settle and whether the PR showed it;
- looks hardest for what would break production or lock a person out; then for names that don't keep their promise, features that look done but aren't, and an instance fixed where a class exists;
- reports concrete findings only, ranked: file and line, the failure scenario, and a severity (Blocker, High, Medium, Low or Info);
- says plainly when there are none, and lists any problem it noticed nearby.

A confirming read after a fix gets the same brief, limited to the delta since the last read.

## Habits on a shared machine

- **Temp files carry your name** when sessions share a folder: `lane-a-pr-body.md`, never `pr-body.md`.
- **`git stash` is one list shared by every worktree** of a repository. Never `git stash pop` blind; copy a file aside instead.
- **Use absolute paths.** A tool's shell may start each call in another folder.
- **A stopped background job may still run.** Find it by its command line before you call it stopped.
