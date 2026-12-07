# self-qr

Lets a session show you a QR code for anything it wants to hand you: a link most often, or text, a Wi-Fi network, a contact card, an email or a text message to send, a phone number, a place, or raw data. In the terminal it draws the code where you are looking, for your phone to scan; for a chat (the desktop app, the web, or your phone through Remote Control) it writes a PNG for the session to send you. A session can already give you a link in chat; this is for scanning one. Part of [claude-code-self-tools](../../README.md).

## Tool

`qr_show` (Claude sees `mcp__self-qr__qr_show`; it is found through tool search). It takes a `kind` and that kind's fields:

| `kind` | Fields | What the code holds |
| :- | :- | :- |
| `url` | `url` | The link as given, trimmed, with its scheme: `https://`, or any other (`otpauth://`, `mailto:`, ...). A bare `example.com` is refused: a phone reads it as text, not a link. |
| `text` | `text` | The text as given. |
| `wifi` | `ssid`, `security` (`WPA`, `WEP` or `nopass`), `hidden`, `password` | `WIFI:T:<security>;S:<ssid>;P:<password>;H:true;;`, each of `\ ; , : "` in the name and the password escaped with a backslash; no `P` for an open network, `H` only when hidden. `security` is `WPA` (WPA2 and WPA3 networks too) when a password is given, else `nopass`. |
| `contact` | `name`, and any of `phone`, `email`, `org`, `title`, `url`, `address`, `note` | A vCard 3.0, lines ended by CRLF: `N` (the whole name as the given name) and `FN`, then each field given. Text values have `\ ; ,` escaped and line breaks written `\n`; a phone number loses its spaces; a field given empty is left out. |
| `email` | `to` (one or more addresses, separated by commas), `subject`, `body` | `mailto:<to>?subject=...&body=...`, each address percent-encoded but for its `@`, the subject and body percent-encoded (a space is `%20`, a line break `%0D%0A`). |
| `sms` | `number`, `body` | `SMSTO:<number>:<body>`, or `SMSTO:<number>` with no body. |
| `tel` | `number` | `tel:<number>`. A number is digits with an optional leading `+`, and `- ( ) .` or spaces; its spaces are taken out. |
| `geo` | `lat`, `lon` | `geo:<lat>,<lon>`: up to seven decimals, no exponent. |
| `raw` | `data` | The data exactly as given. |

Options for every kind:

- `ecc`: error correction, `L`, `M`, `Q` or `H`. `M` (15%) by default, which a phone reads off a screen at a glance; `L` holds the most.
- `label`: a short caption shown with the code, never encoded. One line, 80 characters at most.
- `png`: `auto` (the default), `always` or `never`. See below.
- `scale`: the PNG's pixels per module, a whole number from 1 to 16; 8 by default.

## How it behaves

- **Where it shows: a row at the end of the transcript.** The plugin places a row there (`$.ui.place`) and draws it itself (`ui.render`, component `Placed`). Decided from the engine's types: of the surfaces a plugin has, a placed row is the one that holds many lines of fixed-width text at any terminal width, stays with the conversation where you are looking, and needs nothing of you. A toast goes in seconds; the status line and a log line are one line each, and a log line is dimmed, which spoils the code's contrast; a pane opened unasked waits undrawn below 144 columns. The session needn't repeat the code: its answer says it is on screen.
- **In the terminal: half blocks, black on white whatever the theme.** Two rows of modules to a line (`█ ▀ ▄` and a space), each line drawn with its foreground set to black and its background to white, so neither a light nor a dark theme inverts the code. A quiet zone of 4 modules all round. A code `n` modules wide takes `n + 8` columns and half as many lines, rounded up, and the row keeps 2 columns spare, since a line that wraps breaks the code. In a terminal narrower than that, the row says so in one line, naming the PNG when there is one; widen the window and the row draws again.
- **In an app** (the desktop app, the phone, VS Code), the same row draws the code as an SVG, black on white with its quiet zone, and the caption under it.
- **When nothing can draw the row** (no surface attached, or the row can't be placed), the answer says so and carries the half blocks as a fenced block for the session to show you, with a warning: a fenced block takes the chat's colours, so a dark theme shows it inverted, which some scanners refuse. The PNG is the sure form.
- **The PNG, for a chat.** Black on white, 1-bit grayscale, the quiet zone included, `scale` pixels per module. It goes in the plugin's own folder under your OS temp folder: `%TEMP%\self-qr` on Windows; elsewhere `$TMPDIR/self-qr`, else `/tmp/self-qr`, made so only you may enter it, and written into only when that folder is your own and no link. It is named `qr-<first 16 hex digits of the SHA-256 of its bytes>.png`: the same code makes the same file. Never in the project. The answer gives its absolute path and tells the session to send it to you with its file-sending tool (`SendUserFile`) when you are in a chat.
- **How the PNG is made and written.** The bytes are made in plain code: the signature, `IHDR`, one `IDAT` holding a zlib stream of stored deflate blocks (which need no compressor) with its Adler-32, and `IEND`, each chunk with its CRC-32. Claude Code's file write takes text only, so a local tool writes the bytes from base64: Windows PowerShell by its known path under `%SystemRoot%` on Windows, `/bin/sh` with `base64` elsewhere (its folder and path passed as arguments, never spliced into the script). If it can't be written, the answer says why; the code is still shown.
- **`png: auto` decides from where the session draws**, as Claude Code says (`$.session.surfaces()`): any surface but the terminal (the desktop app, the phone through Remote Control, VS Code, or one Claude Code doesn't name) means you read a chat, so it writes one; the terminal alone, none; and when Claude Code names no surface, or the list can't be read, it can't tell, so it writes one, as `always` does. `always` and `never` say.
- **The answer** says what was encoded (the kind and a few words), the code's version, size, error correction and mask, where it was shown, the caption, and the PNG: its path, or why there is none.
- **Refused, with one plain line each:** a kind it doesn't know; a field of another kind; a field the kind needs, missing; empty data (`text`, `url`, `ssid` and the rest only spaces; `data` empty); a field of the wrong type; a link with no scheme; an inconsistent Wi-Fi security and password; a phone number, an address or a coordinate that isn't one; an option out of range; text with half of a character pair; and too much for one code at the `ecc` asked, naming the limit, a lower `ecc` and a short link:

  > Too much for one QR code: 2332 bytes (byte mode), and a QR code holds at most 2331 bytes at ecc M. A lower ecc holds more (L holds 2953 bytes). Or encode a short link to it instead.

  The most a code holds (version 40), by what the text is made of: digits alone, the 45 characters of the alphanumeric set alone (capitals, digits, space and `$%*+-./:`), or UTF-8 bytes.

  | `ecc` | Digits | Alphanumeric | Bytes |
  | :- | -: | -: | -: |
  | `L` | 7089 | 4296 | 2953 |
  | `M` | 5596 | 3391 | 2331 |
  | `Q` | 3993 | 2420 | 1663 |
  | `H` | 3057 | 1852 | 1273 |

- **It answers at once** and queues nothing for the turn's end. Decided on principle, it is answered at `tool.call`, as self-color's and self-secret's tools are, with no permission prompt: it shows only what the session already holds, and writes only in its own temp folder.
- **Subagents can't use it.** A subagent is told to return what to encode in its result, for the main session to show you.
- **No toast.** The row is the announcement.
- **What a shown code holds stays in the plugin's memory**, never in Claude Code's session state, which every plugin can read. It keeps the last 16; an older row, or one placed before the plugin reloaded, draws one line saying the code is no longer held.

## A Wi-Fi password

- **Never shown back.** The answer, the caption, an app's description of the picture and every refusal mask it as `[password]`, wherever it appears; the plugin logs nothing else.
- **But the code carries it.** A Wi-Fi QR code, on screen or as a PNG, hands the password to anyone who scans it or receives the file. Show one only where that is what you want, and send the PNG only to whom you would tell the password.
- **No paste of the password in this version.** The password is a plain field you give in chat. Taking it through self-secret's local paste, so the session never sees it, is left out on purpose: a value secret-run holds must never go into a tool's output, a reply, the terminal or a sent file, and a QR code is all of those. Doing it safely needs a page on this machine alone that shows the code, which is out of this version's scope.

## The encoder

[uqr](https://github.com/unjs/uqr) 0.1.3 (MIT), its built `dist/index.mjs` as npm published it on 2026-04-03, vendored unchanged in `vendor/uqr/index.mjs` with its `LICENSE` beside it. A one-line header names the source, the version, the publish date and the file's SHA-256, `7f0e61c2f13bb3724edee7bfb876e13c54ac9ee4fcfa283c9fa93cfb1241c325`, which `scripts/self-qr.test.mjs` checks against the file below the header. `vendor/uqr/index.d.mts` types only what the plugin calls, written for it. The plugin encodes with the version chosen to fit, never boosting the error correction asked, and adds the quiet zone through uqr's border.

## Known limits

- **A terminal whose lines don't touch.** The half blocks join into a solid code only where the terminal's line spacing is 1; with more, thin light gaps run between lines. Phones read through small gaps; the PNG is the sure form.
- **A large code in a small window.** A code of a high version is wider than many terminals (version 40 takes 185 columns, and 2 spare): the row says so instead of drawing a broken code.
- **`png: auto` sees surfaces attached now.** A session you follow by Remote Control from time to time draws on the terminal alone while no phone is attached; ask for `png: always` then.
- **What has been shown, and what hasn't.** On a phone: the row Claude Code's terminal drew, in a session that loaded only this plugin from a folder and called the tool, scanned and opened its link; so did the PNGs of a link and of a long contact card, and the fenced half blocks, dark on light and inverted, shown in a monospace font. Not shown by any run: the plugin installed from the marketplace, the row an app draws, and a PNG sent through `SendUserFile`. Also run: the plugin's pure functions under Node (each kind's text, the refusals, the code for a fixed link, the PNG inflated by Node's zlib), and both writers, run once each into a folder of their own on Windows (PowerShell, and Git Bash's `/bin/sh` with `base64`), their bytes equal to the PNG made.

## Tests

`tests/self-qr.test.ts`, with the machine stood in: each kind's text and its escaping edge cases; every refusal's words; the capacity at each `ecc` and mode, one more refused; the code for a fixed link at `M` compared whole, row by row, with the probe's; the half blocks read back module by module, and the row's colours on the terminal; an app's SVG; CRC-32 and Adler-32 on their standard check values; the stored deflate stream read back by hand; the PNG's signature, `IHDR`, every chunk's CRC and every pixel against the code at three scales; the PNG's name and folder; `png: never`, `always` and `auto` (the terminal alone, a phone attached, no surface named, a list that can't be read); the writers' argument vectors and the bytes they are handed, on Windows and Linux; a writer that fails; a row that can't be placed; and the Wi-Fi password never in the answer, a refusal, the caption or an app's description. `tests/update-check.test.ts` is the shared update check's. `scripts/self-qr.test.mjs`, under Node: the PNG's stream inflated by Node's zlib and its CRCs by Node's crc32, pixel for pixel, and the vendored encoder against its hash.

## Update check

When Claude calls one of this plugin's tools, and the last check is 30 minutes old or there hasn't been one, the plugin checks whether a newer version is published. It fetches this plugin's `plugin.json` from the `main` branch of the repository its installed `plugin.json` names, [`plugins/self-qr/.claude-plugin/plugin.json`](https://raw.githubusercontent.com/moefingers/claude-code-self-tools/main/plugins/self-qr/.claude-plugin/plugin.json), and compares its `version` with the installed one.

- **A plain GET of a public file.** The plugin adds no headers, query or body, and sends nothing about you, the session or the machine. GitHub sees the request as it sees any web request: the address it comes from, the time, and the headers Claude Code sends on its own.
- **At most every 30 minutes.** The check's time and answer are kept in the plugin's own store, so a reload, or another session on this machine, uses that answer until it is 30 minutes old. Sessions that come due at the same moment each make their one request.
- **It never holds up the tool.** The check runs beside the call, which never waits on it. Offline, refused by policy, a 404, a rate limit, no answer within 5 seconds, or anything but a plain version such as `0.2.0` all mean no notice.
- **When a newer version is out**, a toast tells you, and the result of one of Claude's next calls ends with a line like this:

  > self-qr 0.1.0 is out of date (0.2.0 is published). To update, the person runs: claude plugin marketplace update claude-code-self-tools, then claude plugin update self-qr@claude-code-self-tools, then /reload-plugins in each open session (a new session loads the update on its own). Don't run these yourself unless the person asks.

  The line is fixed text. Only the two version numbers vary, and each must be three plain numbers. Nothing else from the fetched file reaches Claude. A session is told of each check once, and at most once every 30 minutes, not on every call, and the toast follows the same rule. A call carries only what an earlier check found: the call that starts a check doesn't wait for its answer.
- **Turn it off** with the plugin's `updateCheck` setting: `off` never checks. Set it in `/config`, or from your shell:

  ```
  echo '{"updateCheck":"off"}' | claude plugin configure self-qr@claude-code-self-tools --values-stdin
  ```

  which saves it in settings.json as `"pluginConfigs": { "self-qr@claude-code-self-tools": { "options": { "updateCheck": "off" } } }`. Nothing is checked while `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set, to any value, or for a subagent's call.

## Install

```
/plugin marketplace add moefingers/claude-code-self-tools
/plugin install self-qr@claude-code-self-tools
```
