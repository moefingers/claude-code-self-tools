# comment-guard

A GitHub Actions workflow for public repositories. It hides a comment on an issue, in a pull request's conversation or on a discussion whose text asks readers to download code and run it unread, or lures them to a download behind a password or offered as a fix. It labels and closes such an issue or discussion. Then it posts one reply that warns readers and notifies the owner. Everything it does can be undone.

The workflow is [`.github/workflows/comment-guard.yml`](../../.github/workflows/comment-guard.yml). It is reusable: this repository runs it on its own events, and another repository calls it from the [caller template](caller.yml), pinned to a commit of this one.

## What it flags

Its detector ([`comment-guard.mjs`](comment-guard.mjs)) reads the text and gives each finding a class and a rule, never a piece of the text.

**download-and-run**: a command that fetches code and runs it, by any route:

- PowerShell: `iex`, `Invoke-Expression`, `[scriptblock]::Create`, `Invoke-Command`, `InvokeScript`, or the call operator or dot-sourcing on something built (`& (...)`, `. (...)`), with a fetch on the same line (`irm`, `iwr`, `Invoke-RestMethod`, `Invoke-WebRequest`, `curl`, `wget`, `Net.WebClient`, `DownloadString`, `DownloadFile`, `Start-BitsTransfer`). `iex` hidden as ``i`e`x``, `('ie'+'x')`, `&(gcm i*x)`, `$env:comspec[4,15,25]-join''`, `[char]` codes, the format operator, or an alias made with `sal` or `Set-Alias`. A host built by `-f`, `+`, `-join`, `[char]` codes, `.Replace` or a variable changes nothing: what counts is that something fetches and something runs.
- A variable set from a fetch and run on a later line, and a download to a file that is then run: `DownloadFile` then `Start-Process`; `curl -o` or `> file` then `bash`; `irm ... | Out-File` or `| Set-Content` then `.\x.ps1`; `wget` then `chmod +x` and `./`; cmd's `curl -o ... & start ...`.
- `powershell -EncodedCommand` (or `-enc`, `-e`, any prefix PowerShell takes), `FromBase64String`, and any other run of base64: decoded as text and judged.
- Windows' own programs: `mshta` of a URL or script, `regsvr32 /i:` a URL, `rundll32` of a URL or script, `certutil -urlcache`, `bitsadmin /transfer`, `msiexec` and the script hosts of a URL.
- POSIX shells: `curl` or `wget` piped into `sh`, `bash`, `zsh`, `python`, `node`, `perl`, `ruby`, `php`, `pwsh`, `osascript` or `cmd` (through `sudo` or `/usr/bin/env` or not) when that program reads its input as a script; `bash <(curl ...)`, `source <(curl ...)`; a command substitution of a download handed to a shell, an interpreter or `eval` (`sh -c "$(curl ...)"`, `bash $(curl ...)`, `` sh -c `curl ...` ``, `` bash`curl ...` ``, `osascript -e "$(curl ...)"`), or run as the command itself (`$(curl ...)`, and in a code block a backtick one).
- One-line programs that fetch and run what they fetched (`python -c`, `node -e`, `perl -e`, `ruby -e`, `php -r`), and `deno run` of a URL.
- A lure to paste into Windows' Run box or a terminal ("press Win+R and paste", "open PowerShell and paste") with any of these, or with a fetch in a hidden window.

**archive-lure**: a link to a download, with a password or offered as a fix. A download is a link to a file host (MediaFire, MEGA, Gofile, Dropbox, 4shared, Pixeldrain, Catbox, transfer.sh, AnonFiles and their kin, Google Drive, OneDrive, Discord's file links, link shorteners), to an archive or a program (`.zip`, `.rar`, `.7z`, `.exe`, `.msi`, `.scr`, `.bat`, `.cmd`, `.ps1`, `.vbs`, `.js`, `.hta`, `.lnk`, `.iso` and the like, and any archive GitHub builds of a commit), or to a file attached on GitHub (`github.com/user-attachments/files/...`, and the older `github.com/<owner>/<repo>/files/...`).

Where the line is drawn: a link to a download alone is never flagged, so a log `.zip` or a project to reproduce a bug stays. It is flagged when the text gives a password for it (`password:`, `pass:`, `pwd:`, "the password is ...", "password-protected"), or offers it as a fix ("here is the fix", "this will fix it", "download the patch", "fix: <link>"). A link to a program is also flagged when the text tells the reader to download, install, open or run it. Words that report what the writer did ("when I run the installer") are not an offer.

**How it reads.** The text is read as a reader would copy it: HTML character references decoded, HTML comments and inline tags dropped, zero-width, bidi and other hidden characters dropped, fullwidth and other look-alike letters read as plain ones (Unicode NFKC), curly quotes and dashes read as PowerShell reads them, code fences and backticks dropped, lowercase. Each part a reader may copy on its own (inline code, a code block, `<code>` and its kin, bold and strikethrough, a link's label) is judged on its own as well as in its sentence, so prose after a command never hides it, and a program's name is read without the punctuation after it. The whole text is read, however long a line or a link is. A text over 262,144 characters, longer than GitHub keeps, is flagged as too large to judge.

**Never flagged:**

- the owner's, a member's or a collaborator's text;
- a link to the repository owner's releases (`github.com/<owner>/<repo>/releases/download/...`) or tag and branch archives (`.../archive/refs/tags/...`, `.../archive/refs/heads/...`). Nothing else in the owner's namespace counts as the owner's: GitHub serves a fork's commit, a pull request's head and a commit's archive under the original repository's path. The path is the one a browser resolves (`..` and `%2e%2e` taken), and a link whose path as written has a `.` or `..` segment, an encoded slash or backslash (`%2f`, `%5c`), or a backslash gets no exception at all;
- an official installer, exactly as its project documents it, over https: Claude Code's (`irm https://claude.ai/install.ps1 | iex`, with `-Uri` or not, and its shell, CMD and versioned forms), Homebrew's, uv's, nvm's (at a release tag), Scoop's, Chocolatey's, Bun's and NodeSource's. It is set aside only as a whole statement on its own: a line, or an inline code span with no other backtick in it, or a command between `;`, `&&`, `||` and `#`, with nothing piped in or out but its own `| bash` or `| iex`. A backtick never ends its statement (in a shell it substitutes a command), and a backtick or `$(` in a prompt before it voids it. Anything more on its statement, a look-alike host, or http, and it is judged. Scoop's own `irm get.scoop.sh | iex` names no scheme, so it fetches over http, and is judged.

## Who is judged

Only authors whose `author_association` is not `OWNER`, `MEMBER` or `COLLABORATOR`. The workflow's job doesn't start for those three at all, and the script checks again. `dependabot[bot]`, `github-actions[bot]` and `renovate[bot]` are skipped.

## What it does on a flag

- **A comment** (on an issue, in a pull request's conversation, or on a discussion): hidden, as spam (GraphQL `minimizeComment`). Anyone can still show it. On a pull request the only calls are a read of the thread, that hide and the reply below: the pull request itself is never labelled, closed, edited or reviewed, and no reviewer is requested.
- **An issue's text** (its body, or its title): labelled `suspected-malware` (the label is made the first time) and closed as not planned. It is not locked, so anyone can still reply.
- **A discussion's text**: labelled `suspected-malware` and closed as outdated (GraphQL `closeDiscussion`, which `discussions: write` allows). It is not locked.
- **Then one reply** on the thread: that the comment was hidden (or the issue or discussion closed) automatically because it asked readers to run a command that downloads code and runs it unread (or to open a password-protected download, or one offered as a fix); not to run it (or open it); that a reader who already did should treat that machine as compromised, disconnect it from the network and change their passwords from another device; and `cc @moefingers`. The reply never repeats the command, the host or the link. It starts with `<!-- comment-guard -->` and names, in a second hidden line, the comment it is for. Before it posts, the guard reads the thread: it doesn't reply again to a comment it has replied to (an edit is hidden again, with no second reply), and posts at most 3 replies on one thread. Only the Actions bot's replies count. The reply is posted once, never retried, so an error can't double it.
- **The job summary** gets the class, the rules and the comment's URL, never its text. A step that fails is named there, and the run fails.

**To undo a false flag:** show the comment again (its menu, **Unhide**), or reopen the issue or the discussion and remove the label. A comment shown again is hidden again only if its author edits it and it still flags.

## What it never does

It never locks, deletes or edits anything, never blocks anyone, never runs, fetches or opens anything from the text, and never checks out code.

## What it doesn't cover

- **Pull request review comments** (on a diff), and a pull request's own description: not judged. A pull request from a fork runs with a token that only reads.
- **Private repositories**: only people with access can comment there, and each is a member or a collaborator, whose text is never judged.
- **Text in images, or in the file a link leads to**: it reads the text alone. A "fix" link to a host it doesn't list, with no file type in its path, is not a download.
- **Notifications already sent**: GitHub emails a new comment at once, before the workflow runs. The guard's reply reaches the same people.

## Dry run

In this repository, **Actions**, **Comment guard**, **Run workflow**, with the text to judge. The run writes what it finds to the job summary and acts on nothing.

## Add it to a repository

1. Copy [`caller.yml`](caller.yml) to the repository as `.github/workflows/comment-guard.yml`.
2. Replace `<SHA>` with the full 40-character SHA of a commit on claude-code-self-tools' main branch that has the workflow, never a branch or a tag. GitHub also resolves a fork's commit under this repository's path, so check that the SHA is on main.

Run by hand (**Actions**, **Comment guard**, **Run workflow**, with the text to judge), the caller is a dry run that writes what it finds to the job summary and acts on nothing; only people with write access to the repository can start it.

The caller passes no secret, and gives the job four permissions:

| Permission | Why |
| :- | :- |
| `issues: write` | To read an issue's comments; to hide a comment on an issue and reply to it; to label and close an issue; to make the `suspected-malware` label. |
| `pull-requests: write` | To read a pull request's conversation, hide a comment there and reply to it. GitHub counts those comments as the pull request's, not the issue's. |
| `discussions: write` | To read a discussion's comments; to hide a comment on a discussion and reply to it; to label and close a discussion. |
| `contents: read` | Not needed by the guard, which reads no file. GitHub's docs name no permission a caller needs to call a workflow in a public repository. It is read-only, and the guard job asks for it too, so the two lists stay one. |

To take a later version of the guard, change the SHA: until then, nothing pushed here changes what the repository runs.

## How it is built

- **The detector is in the workflow.** Each script in the workflow carries the part of `comment-guard.mjs` between its two `comment-guard: inline` lines, byte for byte. GitHub reads a called workflow at the commit its caller names, so a caller runs that commit's detector and nothing else: there is no checkout, and no second ref to keep in step with the first. After an edit to `comment-guard.mjs`, run `node tools/comment-guard/embed.mjs`; the tests fail while a copy differs.
- **Untrusted text reaches only the script**, which reads it from `context.payload` (the dry run's from `context.payload.inputs`). No expression in the workflow reads an event's text, and there is no `run:` step.
- **Each action is pinned** to a full commit SHA, its version in a comment. Calls are retried twice on a server error, but for the reply.
- **Permissions are per job**: the guard the four above, the dry run none. Each job has a timeout, and the guard runs one at a time for each comment, issue or discussion.

## Permission test

[`.github/workflows/comment-guard-permission-test.yml`](../../.github/workflows/comment-guard-permission-test.yml), from [`permission-test.mjs`](permission-test.mjs), shows what a token may do to a comment in a pull request's conversation: one with `issues: write` alone, and one with `pull-requests: write` beside it. Run it by hand in this repository (**Actions**, **Comment guard permission test**, **Run workflow**; only someone with write access can), with `comment_url`, the URL of a comment, `https://github.com/<owner>/<repo>/pull/<number>#issuecomment-<id>`.

1. **check the comment** (`issues: read`, `pull-requests: read`) reads the URL from the dispatch's payload and refuses it unless the comment is in this repository, in a pull request's conversation, written by the repository's owner (the owner as the event names it, the author and `OWNER` as the API gives them), on a pull request that is closed. Its outputs are the comment's node id and the pull request's number.
2. **issues write alone** (`issues: write`), then **issues and pull-requests write** (`issues: write`, `pull-requests: write`), one after the other, each: hides the comment as spam and, if GitHub allowed it, shows it again; posts one reply, fixed words that say it is this test; hides that reply as outdated; and writes whether GitHub allowed each step to its job summary. When the first job leaves its reply in view, the second hides that one as outdated too. A job fails only when it leaves something it changed: the comment hidden, or a reply in view.

It never deletes anything and acts on no other comment. If the first job's steps are allowed on a pull request's comment, `pull-requests: write` isn't needed, and comes out of the caller and the guard job.

## Tests

[`checks.mjs`](checks.mjs) holds the checks and [`rows.mjs`](rows.mjs) the rows: texts the detector must flag and texts it must leave alone, each a string to read, never run, every host a command would fetch from `example.invalid` (official installers' rows name their own hosts). The checks drive the guard and the permission test against a stand-in GitHub that records every call, and hold each event's calls to an exact list. [`comment-guard.test.mjs`](comment-guard.test.mjs) runs each check under `node --test`; `node scripts/test-all.mjs` runs them with the repository's other checks, on every pull request.
