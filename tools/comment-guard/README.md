# comment-guard

A GitHub Actions workflow for public repositories. It hides a comment on an issue, in a pull request's conversation or on a discussion whose text asks readers to download code and run it unread, or lures them to a download behind a password or offered as a fix. It closes and locks such an issue and locks such a discussion. Then it posts one reply that warns readers and notifies the owner.

The workflow is [`.github/workflows/comment-guard.yml`](../../.github/workflows/comment-guard.yml). It is reusable: this repository runs it on its own events, and another repository calls it from the [caller template](caller.yml), pinned to a commit of this one.

## What it flags

Its detector ([`comment-guard.mjs`](comment-guard.mjs)) reads the text and gives each finding a class and a rule, never a piece of the text.

**download-and-run**: a command that fetches code and runs it, by any route:

- PowerShell: `iex`, `Invoke-Expression`, `[scriptblock]::Create`, `Invoke-Command`, `InvokeScript`, or the call operator or dot-sourcing on something built (`& (...)`, `. (...)`), with a fetch on the same line (`irm`, `iwr`, `Invoke-RestMethod`, `Invoke-WebRequest`, `curl`, `wget`, `Net.WebClient`, `DownloadString`, `DownloadFile`, `Start-BitsTransfer`). `iex` hidden as ``i`e`x``, `('ie'+'x')`, `&(gcm i*x)`, `$env:comspec[4,15,25]-join''`, `[char]` codes, the format operator, or an alias made with `sal` or `Set-Alias`. A host built by `-f`, `+`, `-join`, `[char]` codes, `.Replace` or a variable changes nothing: what counts is that something fetches and something runs.
- A variable set from a fetch and run on a later line, and a download to a file that is then run (`DownloadFile` then `Start-Process`, `curl -o` then `bash`, `wget` then `chmod +x` and `./`).
- `powershell -EncodedCommand` (or `-enc`, `-e`, any prefix PowerShell takes) and `FromBase64String`: the base64 is decoded as text and judged.
- Windows' own programs: `mshta` of a URL or script, `regsvr32 /i:` a URL, `rundll32` of a URL or script, `certutil -urlcache`, `bitsadmin /transfer`, `msiexec` and the script hosts of a URL.
- POSIX shells: `curl` or `wget` piped into `sh`, `bash`, `zsh`, `python`, `node`, `perl`, `ruby`, `php`, `pwsh` or `cmd` (with `sudo` or not) when that program reads its input as a script; `bash <(curl ...)`, `source <(curl ...)`; `sh -c "$(curl ...)"`, `eval "$(curl ...)"`.
- One-line programs that fetch and run what they fetched (`python -c`, `node -e`, `perl -e`, `ruby -e`, `php -r`), and `deno run` of a URL.
- A lure to paste into Windows' Run box or a terminal ("press Win+R and paste", "open PowerShell and paste") with any of these, or with a fetch in a hidden window.

**archive-lure**: a link to a download, with a password or offered as a fix. A download is a link to a file host (MediaFire, MEGA, Gofile, Dropbox, 4shared, Pixeldrain, Catbox, transfer.sh, AnonFiles and their kin, Google Drive, OneDrive, Discord's file links, link shorteners), to an archive or a program (`.zip`, `.rar`, `.7z`, `.exe`, `.msi`, `.scr`, `.bat`, `.cmd`, `.ps1`, `.vbs`, `.js`, `.hta`, `.lnk`, `.iso` and the like), or to a file attached on GitHub (`github.com/user-attachments/files/...`).

Where the line is drawn: a link to a download alone is never flagged, so a log `.zip` or a project to reproduce a bug stays. It is flagged when the text gives a password for it (`password:`, `pass:`, `pwd:`, "the password is ...", "password-protected"), or offers it as a fix ("here is the fix", "this will fix it", "download the patch", "fix: <link>"). A link to a program is also flagged when the text tells the reader to download, install, open or run it. Words that report what the writer did ("when I run the installer") are not an offer.

Before it matches, the text is read as a reader would copy it: HTML character references decoded, HTML comments and inline tags dropped, zero-width, bidi and other hidden characters dropped, fullwidth and other look-alike letters read as plain ones (Unicode NFKC), curly quotes and dashes read as PowerShell reads them, code fences and backticks dropped, lowercase.

Never flagged: the owner's, a member's or a collaborator's text; a link into the repository owner's own namespace on GitHub (its releases, its source archives); and Claude Code's own install commands, exactly as its documentation gives them (`irm https://claude.ai/install.ps1 | iex` and the rest), so a report that quotes the installer stays. Only the exact command is set aside; anything else on its line is judged.

## Who is judged

Only authors whose `author_association` is not `OWNER`, `MEMBER` or `COLLABORATOR`. The workflow's job doesn't start for those three at all, and the script checks again. `dependabot[bot]`, `github-actions[bot]` and `renovate[bot]` are skipped.

## What it does on a flag

- **A comment** (on an issue, in a pull request's conversation, or on a discussion): hidden, as spam (GraphQL `minimizeComment`). Anyone can still show it. On a pull request that hide and the reply below are the only two calls: the pull request itself is never labelled, closed, locked, edited or reviewed, and no reviewer is requested.
- **An issue's text** (its body, or its title): labelled `suspected-malware` (the label is made the first time), closed as not planned, and locked as spam.
- **A discussion's text**: labelled `suspected-malware`, and locked as spam.
- **Then one reply** on the thread: that the comment was hidden (or the issue closed and locked, or the discussion locked) automatically because it asked readers to run a command that downloads code and runs it unread (or to open a password-protected download, or one offered as a fix); not to run it (or open it); that a reader who already did should treat that machine as compromised, disconnect it from the network and change their passwords from another device; and `cc @moefingers`. The reply never repeats the command, the host or the link. It starts with `<!-- comment-guard -->` and names, in a second hidden line, the comment it is for. An edit is hidden again when it still flags, but gets no second reply when the text it replaced (which the edit's event carries) flagged too: the guard replied then. No call reads the thread.
- **The job summary** gets the class, the rules and the comment's URL, never its text. A step that fails is named there, and the run fails.

## What it never does

It never deletes anything, never blocks anyone, never runs, fetches or opens anything from the text, and never checks out code. A comment the owner shows again is hidden again only if its author edits it and it still flags.

## What it doesn't cover

- **Pull request review comments** (on a diff), and a pull request's own description: not judged. A pull request from a fork runs with a token that only reads.
- **Private repositories**: only people with access can comment there, and each is a member or a collaborator, whose text is never judged.
- **Text in images, or in the file a link leads to**: it reads the text alone.
- **Notifications already sent**: GitHub emails a new comment at once, before the workflow runs. The guard's reply reaches the same people.

## Dry run

In this repository, **Actions**, **Comment guard**, **Run workflow**, with the text to judge. The run writes what it finds to the job summary and acts on nothing.

## Add it to a repository

1. Copy [`caller.yml`](caller.yml) to the repository as `.github/workflows/comment-guard.yml`.
2. Replace `<SHA>` with the full 40-character SHA of a commit of claude-code-self-tools that has the workflow, never a branch or a tag.

The caller passes no secret, and gives the job four permissions:

| Permission | Why |
| :- | :- |
| `issues: write` | To hide a comment on an issue and reply to it; to label, close and lock an issue; to make the `suspected-malware` label. |
| `pull-requests: write` | To hide a comment in a pull request's conversation and reply to it. GitHub counts those comments as the pull request's, not the issue's. |
| `discussions: write` | To hide a comment on a discussion and reply to it; to label and lock a discussion. |
| `contents: read` | Not needed by the guard, which reads no file. GitHub's docs name no permission a caller needs to call a workflow in a public repository. It is read-only, and the guard job asks for it too, so the two lists stay one. |

To take a later version of the guard, change the SHA: until then, nothing pushed here changes what the repository runs.

## How it is built

- **The detector is in the workflow.** Each script in the workflow carries the part of `comment-guard.mjs` between its two `comment-guard: inline` lines, byte for byte. GitHub reads a called workflow at the commit its caller names, so a caller runs that commit's detector and nothing else: there is no checkout, and no second ref to keep in step with the first. After an edit to `comment-guard.mjs`, run `node tools/comment-guard/embed.mjs`; the tests fail while a copy differs.
- **Untrusted text reaches only the script**, which reads it from `context.payload` (the dry run's from `context.payload.inputs`). No expression in the workflow reads an event's text, and there is no `run:` step.
- **Each action is pinned** to a full commit SHA, its version in a comment.
- **Permissions are per job**: the guard the four above, the dry run none. Each job has a timeout, and the guard runs one at a time for each comment, issue or discussion.

## Permission test

[`.github/workflows/comment-guard-permission-test.yml`](../../.github/workflows/comment-guard-permission-test.yml), from [`permission-test.mjs`](permission-test.mjs), shows what a token may do to a comment in a pull request's conversation: one with `issues: write` alone, and one with `pull-requests: write` beside it. Run it by hand in this repository (**Actions**, **Comment guard permission test**, **Run workflow**; only someone with write access can), with `comment_url`, the URL of a comment, `https://github.com/<owner>/<repo>/pull/<number>#issuecomment-<id>`.

1. **check the comment** (`issues: read`, `pull-requests: read`) reads the URL from the dispatch's payload and refuses it unless the comment is in this repository, in a pull request's conversation, written by the repository's owner (the owner as the event names it, the author and `OWNER` as the API gives them), on a pull request that is closed. Its outputs are the comment's node id and the pull request's number.
2. **issues write alone** (`issues: write`), then **issues and pull-requests write** (`issues: write`, `pull-requests: write`), one after the other, each: hides the comment as spam and, if GitHub allowed it, shows it again; posts one reply, fixed words that say it is this test; hides that reply as outdated; and writes whether GitHub allowed each step to its job summary. A job fails only when it leaves something it changed: the comment hidden, or its reply in view.

It never deletes anything and acts on no other comment. If the first job's steps are allowed on a pull request's comment, `pull-requests: write` isn't needed, and comes out of the caller and the guard job.

## Tests

[`checks.mjs`](checks.mjs) holds the checks and [`rows.mjs`](rows.mjs) the rows: texts the detector must flag and texts it must leave alone, each a string to read, never run, every host a command would fetch from `example.invalid`. The checks drive the guard and the permission test against a stand-in GitHub that records every call, and hold each event's calls to an exact list. [`comment-guard.test.mjs`](comment-guard.test.mjs) runs each check under `node --test`; `node scripts/test-all.mjs` runs them with the repository's other checks, on every pull request.
