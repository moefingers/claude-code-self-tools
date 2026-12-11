# self-wake

Lets a session wake itself later: some minutes (or seconds) after the turn ends, it sends itself a note that starts a turn of its own. Useful when the next step waits on something slow (a deploy, a long job, a check that reports later) that won't tell the session when it is done. Part of [claude-code-self-tools](../../README.md).

## Tools

`wake_after` (Claude sees `mcp__self-wake__wake_after`):

- `minutes`: how long after the turn ends, from 1 to 1440 (a day). A number outside that range is brought within it, and the result says so.
- `seconds`: in place of `minutes`, for a wait of under a few minutes, from 30 to 86400 (a day), brought within it the same way. Give one of the two: both, or neither, is refused, saying so (a field given as `null` counts as left out). A call with `minutes` works as it always did.
- `note` (required): what to check or do on waking. The session receives it as "Wake-up: <note>".

`cancel_wake` (Claude sees `mcp__self-wake__cancel_wake`), with no arguments: takes back the wake-up, if there is one.

## How it behaves

- **The wait starts when the turn ends.** The call queues the wake-up, and it is armed once the turn ends with Claude's answer, counting from then. If a turn is running when it fires, the note waits until the session is idle.
- **Claude ends this turn, and handles what comes meanwhile.** The wake-up arms at the turn's end and then runs on a timer that later turns don't hold back, and a wait can be a day long. So, unlike the self tools that wait for the session to be idle, its description never says to end every turn: it ends with words of its own (`wakeWords`, `hooks/at-idle.ts`): `End this turn now: the wait starts when it ends. The wake-up arrives as «Wake-up: <note>»; handle anything that arrives meanwhile, and call cancel_wake if the answer comes first.` The call answers one line, such as *Queued: a wake-up 5 minutes after this turn ends. End this turn now; it arrives as «Wake-up: check the deploy».*, and says which wake-up it replaces, if any.
- **The wake-up comes as a message.** It is sent as a prompt, a turn of its own; one the engine won't take that way goes to Claude as a note, word for word, read on the next turn. A wake-up that can't be taken from session state (below) sends `self-wake: not woken (<why>). You may continue.` in its place. Quitting Claude Code, or a `/resume` or a switch elsewhere, drops a wake-up with no message to the conversation that set it (below), which is why Claude is never told to idle until one comes.
- **One wake-up at a time.** A new one replaces the one before it, and the result says which. A replaced or cancelled wake-up sends nothing: the session's own call did it.
- **An interrupted turn drops the wake-up it asked for.** One armed in an earlier turn stands, and the notice says so. Claude reads *self-wake: not woken (the turn didn't finish, so this wake-up wasn't set…). You may continue.* as a note with the person's next message, never as a turn of its own: the interrupt is the person's stop.
- **It survives a reload of the plugin.** The wake-up is kept in session state; when the plugin's code reloads, it is armed again for the time left, or fires at once if that time has passed. It fires once.
- **It lasts as long as the session stays in its conversation.** Quitting Claude Code drops it.
- **A `/clear` carries it on.** The wake-up moves to the conversation the `/clear` starts, and fires there; that conversation's marker says it is armed, and the one left's says not. A `/branch` does the same, once the session's id reads the new branch (within about 15 seconds). Cancel it (`cancel_wake`) before a `/clear` if it was only for the conversation that ends.
- **A `/resume` or a switch to another conversation drops it.** It never fires into an unrelated task, nor waits hidden for a move back. A toast names it, with when it was due and its note; Claude reads only *self-wake: a wake-up from another conversation was dropped when this session moved here.*, so the other conversation's task doesn't carry over. That conversation never asked for a wake-up, so no not-done line goes there; the conversation that set it is no longer held, and nothing of the process can write to it. A `/resume` of the conversation it belongs to keeps it.
- **It outlives Claude Code emptying session state.** Claude Code empties a plugin's session state at a `/clear` or a `/resume` run inside the process, and no plugin start follows; a `/resume` may also bring back what the state held for that conversation before. The plugin keeps its own copy of the armed wake-up, loaded once, and from then on that copy stands: session state that reads otherwise is written over with it. So the timer, `cancel_wake` and a new `wake_after` still see the wake-up, and one that already fired never comes back.
- **The status line follows it.** It says *wake-up pending: …* while one is armed. A timer that loses the take to another write looks again a second later, the line still pinned; after 3 such misses the wake-up is dropped, and a toast and the not-done line say so. A timer that sends nothing leaves the line pinned to a wake-up still armed, or clears it.
- **It says whether a wake-up is armed, per conversation.** The plugin keeps `%LOCALAPPDATA%\claude-self-tools\wake\<conversation id>.json`, `{ "v": 1, "armed": true|false, "due"?: <ms>, "at": <ms> }`, written whole: at the start of each conversation the process holds (a startup, a `/resume`, a `/clear`; a fork's start writes the fork's marker and moves nothing, by the same rule [self-switch](../self-switch) reads it by: within 15 seconds of the SessionStart its id stands, and past that `$.session.id()` does), when a wake-up is armed or replaced, when it fires, when it is cancelled, and when a move carries it on or drops it. `armed` is true only while the process holds a timer for that conversation's wake-up. A wake-up keeps the conversation it belongs to (the one it was armed in, or the one a `/clear` carried it to), so after a reload (`/reload-plugins`) it is armed again for that one; a move to another conversation drops it, as above. The armed marker is written before the turn's end returns, so a switch queued in the same turn reads it; when the write fails it is tried once more, and when that fails too the marker is removed, also before the turn's end returns, by one fixed script (a plugin can't delete a file): self-wake on with no marker reads as unknown, which holds a switch. A toast says so, or, if it couldn't be removed either, that a switch may not see the wake-up and to cancel it before switching. [self-switch](../self-switch) and the coordinator read it: a wake-up armed holds a switch, which would drop it. The marker holds ids and times, nothing of the note.
- **Subagents can't use it.** A subagent is told to say what to check later and when, so the main session can set the wake-up.
- **It does nothing in a `claude --cloud` start process.** That process creates a cloud session and exits without running a turn here, so its start writes no wake marker. It is known by its own command line (`--cloud` among its arguments), read once per process by one fixed Windows PowerShell script, begun at the session's start; where that can't be read, the start writes the marker as above.

## Under Claude Code's built-in guard

Where Claude Code's built-in guard loads (a machine with managed settings, or a session signed in with `/login` to a Team or Enterprise plan), a plugin you install can't hook Claude Code's classic hook events, so this plugin's `classic.SessionStart` never runs there. Without it, nothing told the plugin that a `/resume` moved the session, and a wake-up set before it fired into the conversation moved to. Where the guard is loaded, and only there, the plugin does that hook's work on Claude Code's own events instead:

- **A `/clear` carries the wake-up on, and a `/resume` to another conversation drops it**, as before, once the session's id names the new conversation, within seconds. A wake-up that comes due meanwhile waits for that, so it never fires into the wrong conversation. One you set in the new conversation while the id still names the old one goes with the move.
- **What it can't do there:** for those seconds, the wake marker that self-switch, self-restart and self-exit read names the conversation left.

Where the guard isn't loaded, nothing changes. See [Under Claude Code's built-in guard](../../README.md#under-claude-codes-built-in-guard).

## Update check

When Claude calls one of this plugin's tools, and the last check is 30 minutes old or there hasn't been one, the plugin checks whether a newer version is published. It fetches this plugin's `plugin.json` from the `main` branch of the repository its installed `plugin.json` names, [`plugins/self-wake/.claude-plugin/plugin.json`](https://raw.githubusercontent.com/moefingers/claude-code-self-tools/main/plugins/self-wake/.claude-plugin/plugin.json), and compares its `version` with the installed one.

- **A plain GET of a public file.** The plugin adds no headers, query or body, and sends nothing about you, the session or the machine. GitHub sees the request as it sees any web request: the address it comes from, the time, and the headers Claude Code sends on its own.
- **At most every 30 minutes.** The check's time and answer are kept in the plugin's own store, so a reload, or another session on this machine, uses that answer until it is 30 minutes old. Sessions that come due at the same moment each make their one request.
- **It never holds up the tool.** The check runs beside the call, which never waits on it. Offline, refused by policy, a 404, a rate limit, no answer within 5 seconds, or anything but a plain version such as `0.2.0` all mean no notice.
- **When a newer version is out**, a toast tells you, and the result of one of Claude's next calls ends with a line like this:

  > self-wake 0.1.1 is out of date (0.2.0 is published). To update, the person runs: claude plugin marketplace update claude-code-self-tools, then claude plugin update self-wake@claude-code-self-tools, then /reload-plugins in each open session (a new session loads the update on its own). Don't run these yourself unless the person asks.

  The line is fixed text. Only the two version numbers vary, and each must be three plain numbers. Nothing else from the fetched file reaches Claude. A session is told of each check once, and at most once every 30 minutes, not on every call, and the toast follows the same rule. A call carries only what an earlier check found: the call that starts a check doesn't wait for its answer.
- **Turn it off** with the plugin's `updateCheck` setting: `off` never checks. Set it in `/config`, or from your shell:

  ```
  echo '{"updateCheck":"off"}' | claude plugin configure self-wake@claude-code-self-tools --values-stdin
  ```

  which saves it in settings.json as `"pluginConfigs": { "self-wake@claude-code-self-tools": { "options": { "updateCheck": "off" } } }`. Nothing is checked while `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set, to any value, or for a subagent's call.

## Install

```
/plugin marketplace add moefingers/claude-code-self-tools
/plugin install self-wake@claude-code-self-tools
```
