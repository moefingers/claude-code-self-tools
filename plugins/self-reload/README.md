# self-reload

Lets a session reload its own plugins once the current turn ends, as `/reload-plugins` does, then carry on by itself. Useful when the session edits a plugin and needs the change live, for example to try a tool it just changed. Part of [claude-code-self-tools](../../README.md).

## Tool

`reload_plugins_after_turn` (Claude sees `mcp__self-reload__reload_plugins_after_turn`):

- `resume` (optional): what to check or do next; it follows the confirmation in the message that starts the session's next turn.

## How it behaves

- **The reload waits for the turn to end.** The call queues it; `/reload-plugins` runs once the turn ends with Claude's answer, and shows in the transcript as if you had typed it.
- **Claude goes idle until the confirmation.** The description ends with the one instruction every self tool that queues for the idle moment ends with (`hooks/at-idle.ts`, the same in each), naming this tool's confirmation: `Go idle and end every turn until you see «self-reload: reloaded. You may continue.» confirming it.` The call answers one line: `Queued: plugin reload after this turn. Go idle until «self-reload: reloaded. You may continue.».`
- **Every reload ends with a message.** Once it has run, the session sends itself `self-reload: reloaded. You may continue.`, with `Resume: …` after it when `resume` was given, which starts a new turn; without `resume`, the confirmation alone. A message Claude Code won't take as a prompt goes to Claude as a note, word for word, and a toast says so.
- **Sent once, through its own reload.** The reload replaces this plugin's code too, so the pending reload, `resume` and all, is written to session state before the command runs. Whichever copy of the plugin is running when the reload is done sends the confirmation, once. A pending reload that no copy reports within ten minutes is taken up by the next start of the plugin, so the plugins did reload; only the report is late. It goes as a note with the next message, with a toast, never as a turn of its own: `self-reload: reloaded. You may continue. Its report came over 10 minutes after the reload was queued, so it is a note, not a turn of its own, and the resume isn't sent as the next step. The resume you gave was: …` (with no resume, the sentence ends after "a turn of its own").
- **Your message first, then no stale resume.** Claude Code runs anything already waiting when the turn ends (a message you typed during it) before the reload. If you send a message after the reload was queued and before its toast says how it went (typed during the turn, or while it waits to run), Claude idles on it, waiting for the confirmation, so the confirmation still starts a turn; but the `resume` isn't the next step, since your message came after Claude asked to resume. The message says so: `self-reload: reloaded. You may continue. The person's message came after the reload was queued: answer it first. The resume you gave was: …`, and a toast says the resume was held back. Only your own messages count, at the terminal or from the app, slash commands included; one that a hook blocks doesn't. Anything else first (a background task's notification, a wake-up, another plugin's message) leaves the resume as it was.
  - **It keeps none of your words.** The plugin tells your message by the turn it was typed over (the turn id Claude Code gives it), never by its text: no prompt text is held, stored or logged.
  - **One known limit:** a message Claude Code delivers into the running turn, which Claude has read already, counts too. That resume is then held back too, while you are there to see the toast.
  - **Through the reload too.** The mark is written into the pending reload in session state (no text, just the mark) once your message has entered, before its turn can end and the reload run, so the copy of the plugin the reload starts holds the resume back too.
- **A `/clear` or a `/resume` first drops the resume.** When a `/clear` or a `/resume` runs before the queued reload (typed, or run by another plugin), the session is another conversation by the time the reload runs, and Claude Code empties a plugin's session state. The reload still runs, but the conversation arrived at never asked for it: no confirmation starts a turn there. The resume, which was for the conversation that was left, is dropped, and a toast and a note to Claude say so. For a reload with no resume, nothing is said there.
- **A refused or skipped reload is reported.** If Claude Code refuses to run `/reload-plugins` for a plugin, or the command skips the reload (it does when the reload would change which MCP tools are loaded, until it is run with `--force`, which this plugin leaves to you), a toast says so, and the session sends itself the not-done line in place of the confirmation, `self-reload: not reloaded (<why>). You may continue.`, with the resume after it when there is one.
- **An interrupted turn cancels it**, with a notice. Claude reads `self-reload: not reloaded (the turn didn't finish). You may continue.` as a note with your next message, never as a turn of its own: the interrupt is your stop.
- **Subagents can't use it.** A subagent that calls the tool is told to finish its piece and say a reload is needed.
- **It does nothing in a `claude --cloud` start process.** That process creates a cloud session and exits without running a turn here, so its start sends no resume and takes no pending reload up. It is known by its own command line (`--cloud` among its arguments), read by one fixed Windows PowerShell script only when a reload left a resume; where that can't be read, the resume goes as above.

## Under Claude Code's built-in guard

Where Claude Code's built-in guard loads (a machine with managed settings, or a session signed in with `/login` to a Team or Enterprise plan), a plugin you install can't hook Claude Code's classic hook events, so this plugin's `classic.SessionStart` never runs there. Where the guard is loaded, and only there, the plugin does that hook's work on Claude Code's own events instead:

- **A `/clear` or a `/resume` before the queued reload** still drops its resume, at the end of the conversation it was for, and the toast says so. The reload still runs.
- **What it can't do there:** the note telling Claude why no resume came arrives with the reload's report, rather than at once; and when Claude Code empties the plugin's session state after the drop, the reload reports nothing (the toast has said it). Either way, no confirmation starts a turn in the conversation arrived at.

Where the guard isn't loaded, nothing changes. See [Under Claude Code's built-in guard](../../README.md#under-claude-codes-built-in-guard).

## Update check

When Claude calls one of this plugin's tools, and the last check is 30 minutes old or there hasn't been one, the plugin checks whether a newer version is published. It fetches this plugin's `plugin.json` from the `main` branch of the repository its installed `plugin.json` names, [`plugins/self-reload/.claude-plugin/plugin.json`](https://raw.githubusercontent.com/moefingers/claude-code-self-tools/main/plugins/self-reload/.claude-plugin/plugin.json), and compares its `version` with the installed one.

- **A plain GET of a public file.** The plugin adds no headers, query or body, and sends nothing about you, the session or the machine. GitHub sees the request as it sees any web request: the address it comes from, the time, and the headers Claude Code sends on its own.
- **At most every 30 minutes.** The check's time and answer are kept in the plugin's own store, so a reload, or another session on this machine, uses that answer until it is 30 minutes old. Sessions that come due at the same moment each make their one request.
- **It never holds up the tool.** The check runs beside the call, which never waits on it. Offline, refused by policy, a 404, a rate limit, no answer within 5 seconds, or anything but a plain version such as `0.2.0` all mean no notice.
- **When a newer version is out**, a toast tells you, and the result of one of Claude's next calls ends with a line like this:

  > self-reload 0.1.1 is out of date (0.2.0 is published). To update, the person runs: claude plugin marketplace update claude-code-self-tools, then claude plugin update self-reload@claude-code-self-tools, then /reload-plugins in each open session (a new session loads the update on its own). Don't run these yourself unless the person asks.

  The line is fixed text. Only the two version numbers vary, and each must be three plain numbers. Nothing else from the fetched file reaches Claude. A session is told of each check once, and at most once every 30 minutes, not on every call, and the toast follows the same rule. A call carries only what an earlier check found: the call that starts a check doesn't wait for its answer.
- **Turn it off** with the plugin's `updateCheck` setting: `off` never checks. Set it in `/config`, or from your shell:

  ```
  echo '{"updateCheck":"off"}' | claude plugin configure self-reload@claude-code-self-tools --values-stdin
  ```

  which saves it in settings.json as `"pluginConfigs": { "self-reload@claude-code-self-tools": { "options": { "updateCheck": "off" } } }`. Nothing is checked while `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set, to any value, or for a subagent's call.

## Install

```
/plugin marketplace add moefingers/claude-code-self-tools
/plugin install self-reload@claude-code-self-tools
```
