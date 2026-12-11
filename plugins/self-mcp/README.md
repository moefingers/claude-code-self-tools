# self-mcp

Lets a session reconnect one of its MCP servers once the current turn ends, as `/mcp reconnect <server>` does, then carry on by itself. Useful when a server's tools stop answering and a reconnect is all it needs: a browser extension that dropped its connection, a local server that crashed or timed out. Part of [claude-code-self-tools](../../README.md).

## Tool

`reconnect_mcp_after_turn` (Claude sees `mcp__self-mcp__reconnect_mcp_after_turn`):

- `server`: the server's name as `/mcp` lists it, or `all` for every server that isn't connected. For a tool named `mcp__<server>__<tool>`, the name is usually `<server>`.
- `resume` (optional): what to try again; it follows the confirmation in the same message.

## How it behaves

- **The reconnect waits for the turn to end.** The call queues it; `/mcp reconnect <server>` runs once the turn ends with Claude's answer, and shows in the transcript as if you had typed it. That is the typed form of the `/mcp` menu's **Reconnect**, so no menu opens and nothing waits on you.
- **Claude idles until the confirmation.** The description ends with one instruction (`hooks/at-idle.ts`, the same words in every self tool that queues for the idle moment): "Go idle and end every turn until you see «self-mcp: /mcp reconnect <server> ran. You may continue.» confirming it." The call's answer is one line naming what is queued and that exact confirmation: `Queued: /mcp reconnect <server> after this turn. Go idle until «self-mcp: /mcp reconnect <server> ran. You may continue.»`.
- **Every path ends with a message Claude can match.** Once the command has run, the session sends itself the confirmation as a new turn, `self-mcp: /mcp reconnect <server> ran. You may continue.`, then `It said: …` when the command hands back text, then `Resume: <resume>` when one was given. When it can't run, the not-done line takes its place: `self-mcp: /mcp reconnect <server> not run (<why>). You may continue.`, the resume after it. A line the engine drops waits as a note for the next message.
- **No run ends without a line.** Anything that fails before the command runs (`the reconnect failed: <why>`) sends the not-done line too.
- **A plugin reload doesn't lose it.** From its turn's end until it reports, the reconnect lives in the plugin's memory, and a plugin reload (`/reload-plugins`, `reload_plugins_after_turn` or an update) replaces that memory. So meanwhile the plugin's store holds the line each armed reconnect owes. The reloaded plugin finds them at its start and sends each: `self-mcp: /mcp reconnect <server> not run (the plugins reloaded before it ran). You may continue.` when the command hadn't started, or `self-mcp: /mcp reconnect <server> not reported (the plugins reloaded while it ran; Claude Code's own line says whether it reconnected). You may continue.` when it had. The replaced step stands down: whichever takes a line first speaks, never both. The reloaded plugin doesn't run the reconnect itself, so Claude calls again.
- **The outcome is Claude Code's own line.** `/mcp reconnect` prints whether it reconnected (for example `Successfully reconnected to claude-in-chrome`) in the transcript, where you and Claude both read it. It hands the plugin no text, so the confirmation says the command ran, and that line says how.
- **Your message first.** Claude Code runs anything already waiting when the turn ends (a message you typed during it) before the reconnect. If you send a message after the reconnect was queued and before its toast says how it went (typed during the turn, or while it waits to run), Claude idles on it, waiting for the confirmation; the confirmation's turn then says to answer your message first, and gives the resume only as what was asked (`The resume you gave was: …`), never as `Resume:`. A toast says so. Only your own messages count, at the terminal or from the app, slash commands included; one that a hook blocks doesn't. Anything else first (a background task's notification, a wake-up, another plugin's message) leaves the resume as it was.
  - **It keeps none of your words.** The plugin tells your message by the turn it was typed over (the turn id Claude Code gives it), never by its text: no prompt text is held, stored or logged.
  - **One known limit:** a message Claude Code delivers into the running turn, which Claude has read already, counts too, while you are there to see the toast.
- **A reconnect starts the server's session over.** Whatever the server kept for this session is gone. Claude in Chrome, for one, no longer knows the session's tab group: the group stays open in Chrome, and the session makes a new one.
- **It reconnects, nothing more.** A server that needs sign-in, or one you turned off, stays yours to handle in `/mcp`.
- **An interrupted turn cancels it**, with a notice, and the not-done line goes to Claude as a note with your next message, never as a turn of its own: the interrupt is your stop.
- **Subagents can't use it.** A subagent that calls the tool is told to finish its piece and say which server needs a reconnect.

## Update check

When Claude calls one of this plugin's tools, and the last check is 30 minutes old or there hasn't been one, the plugin checks whether a newer version is published. It fetches this plugin's `plugin.json` from the `main` branch of the repository its installed `plugin.json` names, [`plugins/self-mcp/.claude-plugin/plugin.json`](https://raw.githubusercontent.com/moefingers/claude-code-self-tools/main/plugins/self-mcp/.claude-plugin/plugin.json), and compares its `version` with the installed one.

- **A plain GET of a public file.** The plugin adds no headers, query or body, and sends nothing about you, the session or the machine. GitHub sees the request as it sees any web request: the address it comes from, the time, and the headers Claude Code sends on its own.
- **At most every 30 minutes.** The check's time and answer are kept in the plugin's own store, so a reload, or another session on this machine, uses that answer until it is 30 minutes old. Sessions that come due at the same moment each make their one request.
- **It never holds up the tool.** The check runs beside the call, which never waits on it. Offline, refused by policy, a 404, a rate limit, no answer within 5 seconds, or anything but a plain version such as `0.2.0` all mean no notice.
- **When a newer version is out**, a toast tells you, and the result of one of Claude's next calls ends with a line like this:

  > self-mcp 0.1.1 is out of date (0.2.0 is published). To update, the person runs: claude plugin marketplace update claude-code-self-tools, then claude plugin update self-mcp@claude-code-self-tools, then /reload-plugins in each open session (a new session loads the update on its own). Don't run these yourself unless the person asks.

  The line is fixed text. Only the two version numbers vary, and each must be three plain numbers. Nothing else from the fetched file reaches Claude. A session is told of each check once, and at most once every 30 minutes, not on every call, and the toast follows the same rule. A call carries only what an earlier check found: the call that starts a check doesn't wait for its answer.
- **Turn it off** with the plugin's `updateCheck` setting: `off` never checks. Set it in `/config`, or from your shell:

  ```
  echo '{"updateCheck":"off"}' | claude plugin configure self-mcp@claude-code-self-tools --values-stdin
  ```

  which saves it in settings.json as `"pluginConfigs": { "self-mcp@claude-code-self-tools": { "options": { "updateCheck": "off" } } }`. Nothing is checked while `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set, to any value, or for a subagent's call.

## Install

```
/plugin marketplace add moefingers/claude-code-self-tools
/plugin install self-mcp@claude-code-self-tools
```
