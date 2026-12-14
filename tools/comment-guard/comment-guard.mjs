// The comment guard (README.md beside this file): its detector, which reads the text of an issue, a comment or a
// discussion and says what in it asks readers to download code and run it unread (download-and-run), or lures
// them to a download behind a password or offered as a fix (archive-lure); and the steps the workflow takes on
// what it flags.
//
// .github/workflows/comment-guard.yml carries everything between the two `comment-guard: inline` lines, byte for
// byte, as its github-script script, so a repository that calls the workflow at a commit runs that commit's
// detector. comment-guard.test.mjs holds the two equal; after an edit here, run
// `node tools/comment-guard/embed.mjs`.
//
// The detector only reads: it runs, fetches and opens nothing, and decodes nothing but base64, into text it reads.
// Every character it drops or maps is named by number, so this file holds none of them.

// comment-guard: inline begin
/** The classes a finding has. */
const GUARD_RUN = 'download-and-run'
const GUARD_LURE = 'archive-lure'

/**
 * A text longer than this is not read: it is flagged as too large to judge. GitHub keeps a body to 65,536
 * characters, so no comment, issue or discussion reaches it.
 */
const GUARD_MAX_TEXT = 262144

/**
 * Code points dropped before judging: controls but tab, line feed and carriage return; the soft hyphen; the
 * combining grapheme joiner; the Arabic letter mark; Hangul and Khmer fillers; Mongolian selectors; zero-width
 * spaces, joiners and direction marks; bidi embeddings, overrides and isolates; word joiners and invisible
 * operators; variation selectors; the byte order mark; interlinear annotations; musical format marks; tags.
 */
const GUARD_DROPPED = [
  [0x0000, 0x0008], [0x000e, 0x001f], [0x007f, 0x0084], [0x0086, 0x009f], [0x00ad, 0x00ad], [0x034f, 0x034f],
  [0x061c, 0x061c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x200b, 0x200f], [0x202a, 0x202e],
  [0x2060, 0x206f], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff9, 0xfffb],
  [0x1d173, 0x1d17a], [0xe0000, 0xe007f],
]
/** Read as a line feed: vertical tab, form feed, carriage return, next line, line and paragraph separators. */
const GUARD_BREAKS = [[0x000b, 0x000d], [0x0085, 0x0085], [0x2028, 0x2029]]
/** Read as a space. */
const GUARD_SPACES = [[0x00a0, 0x00a0], [0x1680, 0x1680], [0x2000, 0x200a], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000]]
/** Read as a hyphen: the dashes PowerShell takes for one, and the minus signs. */
const GUARD_DASHES = [[0x2010, 0x2015], [0x2212, 0x2212], [0xfe58, 0xfe58], [0xfe63, 0xfe63], [0xff0d, 0xff0d]]
/** Read as quotes: the curly quotes PowerShell takes for straight ones. */
const GUARD_SINGLE = [[0x2018, 0x201b]]
const GUARD_DOUBLE = [[0x201c, 0x201e]]

/** HTML's named characters a comment may use to spell a command, by code point. */
const GUARD_NAMED = new Map([
  ['amp', 38], ['lt', 60], ['gt', 62], ['quot', 34], ['apos', 39], ['nbsp', 160], ['grave', 96], ['verbar', 124],
  ['vert', 124], ['lpar', 40], ['rpar', 41], ['sol', 47], ['bsol', 92], ['dollar', 36], ['lowbar', 95], ['semi', 59],
  ['colon', 58], ['comma', 44], ['period', 46], ['excl', 33], ['equals', 61], ['num', 35], ['percnt', 37],
  ['ast', 42], ['plus', 43], ['quest', 63], ['commat', 64], ['lsqb', 91], ['rsqb', 93], ['lbrack', 91],
  ['rbrack', 93], ['lcub', 123], ['rcub', 125], ['lbrace', 123], ['rbrace', 125], ['hyphen', 8208], ['dash', 8208],
  ['tab', 9], ['newline', 10], ['shy', 173], ['zwsp', 8203], ['zwj', 8205], ['zwnj', 8204], ['lrm', 8206],
  ['rlm', 8207],
])

/** Inline HTML that GitHub draws without a break: dropped, so `i<b></b>ex` reads as it shows. */
const GUARD_INLINE_TAGS = /<\/?(?:a|abbr|b|big|cite|code|del|dfn|em|font|i|ins|kbd|mark|q|s|samp|small|span|strike|strong|sub|sup|tt|u|var|wbr)(?:\s[^<>]*)?>/gi
/** Block HTML: read as a line break. */
const GUARD_BLOCK_TAGS = /<\/?(?:address|article|aside|blockquote|br|caption|center|dd|details|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|img|li|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?:\s[^<>]*)?>/gi

/** A version an installer takes: a channel, or a number. */
const GUARD_VERSION = '(?:stable|latest|\\d{1,4}\\.\\d{1,4}\\.\\d{1,6})'
/**
 * Official installers, exactly as their projects document them (https only): Claude Code's (with its `-Uri`
 * forms), Homebrew's, uv's, nvm's, Scoop's, Chocolatey's, Bun's and NodeSource's. Each is set aside only when it
 * is a whole statement on its own (GUARD_KNOWN_INSTALLS), so a report that quotes one isn't hidden, and anything
 * more on its statement leaves it to be judged.
 */
const GUARD_INSTALLERS = [
  '(?:irm|invoke-restmethod)(?:[ \\t]+-uri)?[ \\t]+https://claude\\.ai/install\\.ps1[ \\t]*\\|[ \\t]*(?:iex|invoke-expression)',
  '&[ \\t]*\\([ \\t]*\\[scriptblock\\]::create\\([ \\t]*\\([ \\t]*(?:irm|invoke-restmethod)(?:[ \\t]+-uri)?[ \\t]+https://claude\\.ai/install\\.ps1[ \\t]*\\)[ \\t]*\\)[ \\t]*\\)(?:[ \\t]+' + GUARD_VERSION + ')?',
  'curl[ \\t]+-fssl[ \\t]+https://claude\\.ai/install\\.sh[ \\t]*\\|[ \\t]*bash(?:[ \\t]+-s[ \\t]+' + GUARD_VERSION + ')?',
  'curl[ \\t]+-fssl[ \\t]+https://claude\\.ai/install\\.cmd[ \\t]+-o[ \\t]+install\\.cmd[ \\t]*&&[ \\t]*install\\.cmd(?:[ \\t]+' + GUARD_VERSION + ')?[ \\t]*&&[ \\t]*del[ \\t]+install\\.cmd',
  '/bin/bash[ \\t]+-c[ \\t]+"\\$\\(curl[ \\t]+-fssl[ \\t]+https://raw\\.githubusercontent\\.com/homebrew/install/head/install\\.sh\\)"',
  '(?:curl[ \\t]+-lssf|wget[ \\t]+-qo-)[ \\t]+https://astral\\.sh/uv/install\\.sh[ \\t]*\\|[ \\t]*sh',
  'powershell(?:\\.exe)?[ \\t]+-executionpolicy[ \\t]+bypass[ \\t]+-c[ \\t]+"irm[ \\t]+https://astral\\.sh/uv/install\\.ps1[ \\t]*\\|[ \\t]*iex"',
  'irm[ \\t]+https://astral\\.sh/uv/install\\.ps1[ \\t]*\\|[ \\t]*iex',
  '(?:curl[ \\t]+-o-|wget[ \\t]+-qo-)[ \\t]+https://raw\\.githubusercontent\\.com/nvm-sh/nvm/v\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}/install\\.sh[ \\t]*\\|[ \\t]*bash',
  '(?:irm|iwr|invoke-restmethod|invoke-webrequest)(?:[ \\t]+-useb(?:asicparsing)?)?(?:[ \\t]+-uri)?[ \\t]+https://get\\.scoop\\.sh(?:[ \\t]+-useb(?:asicparsing)?)?[ \\t]*\\|[ \\t]*(?:iex|invoke-expression)',
  "iex[ \\t]*\\([ \\t]*\\([ \\t]*new-object[ \\t]+system\\.net\\.webclient[ \\t]*\\)\\.downloadstring\\([ \\t]*'https://community\\.chocolatey\\.org/install\\.ps1'[ \\t]*\\)[ \\t]*\\)",
  'curl[ \\t]+-fssl[ \\t]+https://bun\\.sh/install[ \\t]*\\|[ \\t]*bash(?:[ \\t]+-s[ \\t]+"?bun-v\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}"?)?',
  'powershell(?:\\.exe)?[ \\t]+-c[ \\t]+"irm[ \\t]+https://bun\\.sh/install\\.ps1[ \\t]*\\|[ \\t]*iex"',
  'irm[ \\t]+https://bun\\.sh/install\\.ps1[ \\t]*\\|[ \\t]*iex',
  'curl[ \\t]+-fssl[ \\t]+https://(?:deb|rpm)\\.nodesource\\.com/setup_(?:\\d{1,2}|lts|current)\\.x[ \\t]*\\|[ \\t]*(?:sudo[ \\t]+(?:-e[ \\t]+)?)?bash[ \\t]+-',
]
/**
 * An installer as a whole statement of a line, or of a code span read as a line: after the start (with a quote
 * marker, a list marker, or a `$`, `PS ...>` or Dockerfile `RUN` prompt), a `;`, `&&` or `||`; and before the end,
 * a `;`, `&&`, `||` or `#`. A backtick is never a boundary: in a shell it substitutes a command. Nothing piped in
 * or out but its own `| bash` or `| iex`, and a backtick or `$(` in its prompt voids it (guardSetAside).
 */
const GUARD_KNOWN_INSTALLS = new RegExp(
  '(^|;|&&|\\|\\|)([ \\t]*(?:>[ \\t]*)*(?:(?:[-*+]|\\d{1,3}[.)])[ \\t]+)?(?:\\$[ \\t]+|ps[ \\t][^>\\n]{0,200}>[ \\t]*|run[ \\t]+)?)' +
    '(?:' + GUARD_INSTALLERS.join('|') + ')' +
    '(?=[ \\t]*(?:$|;|&&|\\|\\||#))',
  'gim',
)
/** The files those installers fetch, by host and path, over https: a link to one is no lure. */
const GUARD_KNOWN_FILES = [
  /^claude\.ai\/install\.(?:ps1|sh|cmd)$/,
  /^raw\.githubusercontent\.com\/homebrew\/install\/head\/install\.sh$/,
  /^astral\.sh\/uv\/install\.(?:sh|ps1)$/,
  /^raw\.githubusercontent\.com\/nvm-sh\/nvm\/v\d{1,3}\.\d{1,3}\.\d{1,3}\/install\.sh$/,
  /^get\.scoop\.sh\/?$/,
  /^community\.chocolatey\.org\/install\.ps1$/,
  /^bun\.sh\/install(?:\.ps1)?$/,
  /^(?:deb|rpm)\.nodesource\.com\/setup_(?:\d{1,2}|lts|current)\.x$/,
]

/** A link: a URL with its scheme, or one GitHub links from `www.`. A backslash is part of it, as a browser reads one. */
const GUARD_URL = /\b(?:https?:\/\/|www\.)[^\s<>"'`\])}|]+/gi

// PowerShell: what fetches, and what runs a string as code.
const GUARD_PS_FETCH = /\b(?:irm|iwr|invoke-restmethod|invoke-webrequest|restmethod|webrequest|curl(?:\.exe)?|wget(?:\.exe)?|start-bitstransfer|bitstransfer|downloadstring|downloadstringasync|downloaddata|downloadfile|downloadfileasync|openread|getstringasync|getbytearrayasync|webclient|httpclient|xmlhttp|serverxmlhttp|winhttprequest)\b|webrequest\]\s{0,2}::\s{0,2}create/
/** A command found by a wildcard (`gcm i?m`), beside a URL or a host: a fetch hidden by its name. */
const GUARD_PS_WILDCARD = /\b(?:gcm|get-command|gal|get-alias)\s{1,3}(?:-name\s{1,3})?["']?[a-z?-]{0,20}[*?][a-z*?.-]{0,20}/
const GUARD_HOSTISH = /https?:|:\/\/|\bwww\.|["'][a-z0-9-]{1,63}\.[a-z]{2,}/
const GUARD_PS_EXEC = /\b(?:iex|invoke-expression|invoke-command|icm|invokescript|newscriptblock|addscript)\b|scriptblock\]\s{0,2}::\s{0,2}create|\$\{?(?:env:comspec|shellid|pshome|verbosepreference|env:public)\}?\s{0,3}(?:\.tostring\(\)\s{0,3})?\[|\b(?:gcm|get-command|gal|get-alias)\s{1,3}(?:-name\s{1,3})?["']?[a-z?-]{0,20}\*[a-z*?.-]{0,20}/
/** The call operator or dot-sourcing at the start of a statement, on something built: `& (...)`, `. (...)`, `& $x`. */
const GUARD_PS_CALL = /(?:^|[;|({]|&&)\s{0,3}[&.]\s{0,3}[($"'{[]/
/** `sal`, `Set-Alias` or `New-Alias` naming iex: the name it gives. */
const GUARD_ALIAS = /\b(?:sal|set-alias|nal|new-alias)\s{1,3}(?:-name\s{1,3})?["']?([a-z0-9_-]{1,40})["']?\s{1,3}(?:-value\s{1,3})?["']?(?:iex|invoke-expression)\b/g
/** A variable set at the start of a statement, in PowerShell or a POSIX shell. */
const GUARD_ASSIGN = /^\s*(?:\$\{?|export\s+|local\s+|set\s+)?([a-z_][a-z0-9_]{0,60})\}?\s*=(?!=)/

// POSIX shells.
const GUARD_SH_FETCH = /\b(?:curl|wget|finger)(?:\.exe)?\b/
/** What starts a pipeline whose download a later command may run. */
const GUARD_PIPE_FETCH = /\b(?:curl|wget|finger|irm|iwr|invoke-restmethod|invoke-webrequest)(?:\.exe)?\b/
/** A shell, `source` or `.` reading a process substitution of a fetch: `bash <(curl ...)`. */
const GUARD_PROCESS_SUB = /(?:^|[\s;&|(])(?:sh|bash|zsh|dash|ksh|ash|source|\.|python[0-9.]{0,4}|perl|ruby|node|php)\s{1,4}(?:-[a-z-]{1,20}\s{1,4}){0,4}<\(\s{0,3}(?:sudo\s{1,3})?(?:curl|wget)\b/
/** A command substitution of a fetch: by backticks (read before markup drops them), or by `$( )`. */
const GUARD_TICK_FETCH = /`\s*(?:sudo\s+)?(?:curl|wget)(?:\.exe)?\b/
const GUARD_DOLLAR_FETCH = /\$\(\s*(?:sudo\s+)?(?:curl|wget)(?:\.exe)?\b/
/** What runs a substitution's output as code when it is that command's argument: shells, interpreters, eval. */
const GUARD_SUB_RUNNERS = /^(?:sh|bash|zsh|dash|ksh|fish|ash|mksh|python[0-9.]{0,4}|py|pypy[0-9]{0,2}|node|nodejs|deno|bun|perl|ruby|php|pwsh|powershell|osascript|eval|exec|source|\.|iex|invoke-expression|cmd)$/
/** A command substitution of a fetch, run: `sh -c "$(curl ...)"`, `eval "$(curl ...)"`, eval of a backtick fetch. */
const GUARD_COMMAND_SUB = [
  /\b(?:eval|exec|source|(?:sh|bash|zsh|dash|ksh|fish|ash)\s{1,4}(?:-[a-z]{1,10}\s{1,4}){0,3}-[a-z]{0,5}c|python[0-9.]{0,4}\s{1,4}-c|perl\s{1,4}-e|ruby\s{1,4}-e|node\s{1,4}-e|osascript\s{1,4}-e)\s{0,4}["']?\s{0,3}\$\(\s{0,3}(?:sudo\s{1,3})?(?:curl|wget)\b/,
  /\beval\s{1,4}["']?\s{0,3}(?:curl|wget)\b/,
]
/** What runs a variable's text: eval, `sh -c`, a pipe into a shell, a here-string, `source` or `.` as a command. */
const GUARD_SH_RUN = /\beval\b|\b(?:sh|bash|zsh|dash|ksh)\s{1,3}-[a-z]{0,4}c\b|\|\s{0,3}(?:sudo\s{1,3})?(?:sh|bash|zsh|dash|ksh|python[0-9.]{0,4}|perl|ruby|node|osascript)\b|<<<|(?:^|[;&|]\s{0,3})\s{0,3}(?:source|\.)\s{1,3}\S/

// A download to a file, and running what it wrote.
const GUARD_DOWNLOADER = /\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)(?:\.exe)?\b/
const GUARD_FILE_DOWNLOAD = /\b(?:downloadfile|downloadfileasync|start-bitstransfer)\b/
/** An option that writes a download to a file, or a redirect of its output. */
const GUARD_OUTPUT_FLAG = /\s(?:-[a-z]{0,6}o|--output|-outfile|-outf|--output-document|--remote-name|-od|-destination)(?=[\s=:'"]|$)|\s>{1,2}\s*[^\s&>]/
/** The name a download writes: the value of an output option, or what its output is redirected to. */
const GUARD_OUTPUT_NAME = /(?:(?:\s-[a-z]{0,6}o|--output|-outfile|-outf|--output-document|-destination|-outputpath)\s+|\s>{1,2}\s*)["']?([^\s"';&|,)>]+)/g
/** A command in a pipeline that writes what it reads to a file. */
const GUARD_WRITES_INPUT = /^\s*(?:out-file|set-content|add-content|tee|sc|ac)(?=\s|$)/
/** A statement that starts by running something: a shell, an interpreter, a program, or a file by its path. */
const GUARD_RUN_START = /^\s*(?:sudo\s+)?(?:(?:sh|bash|zsh|dash|python[0-9.]{0,4}|node|perl|ruby|pwsh|powershell|start-process|saps|start|invoke-item|ii|msiexec|cmd|wscript|cscript|mshta|rundll32|regsvr32|osascript|xdg-open)(?:\.exe)?(?=\s|$)|chmod\s[^;&|\n]*?(?:\+[rw]{0,2}x|\b[0-7]?[157][0-7]{2}\b)|&\s*\S|\.{1,2}[\\/]|%[a-z_]{1,30}%[\\/]|~?\/[^\s;&|]+(?=\s|$))/

/** One-line programs that fetch and run what they fetched: the interpreter, its inline flag, what runs, what fetches. */
const GUARD_ONE_LINERS = [
  [/\b(?:python[0-9.]{0,4}|py|pypy[0-9]{0,2})(?:\.exe)?\b/, /\s-[a-z]{0,3}c\s/, /\b(?:exec|eval|compile|os\.system|os\.popen|subprocess|pty\.spawn)\b|__import__\s{0,2}\(\s{0,2}["'](?:os|subprocess)/, /\b(?:urlopen|urllib|urllib3|urlretrieve|requests\.get|requests\.post|httpx|http\.client|pycurl)\b/],
  [/\b(?:node|nodejs|deno|bun)(?:\.exe)?\b/, /\s(?:-e|-p|--eval|--print|eval)\s/, /\b(?:eval|function|exec|execsync|spawn|spawnsync|child_process)\b|\bvm\.run|\bimport\s{0,2}\(/, /\bfetch\s{0,2}\(|\bhttps?\.(?:get|request)\b|\b(?:axios|got|undici|xmlhttprequest)\b|\bimport\s{0,2}\(\s{0,2}["']https?:|require\(\s{0,2}["']https?["']/],
  [/\bperl(?:\.exe)?\b/, /\s-[a-z]{0,4}e\b/, /\b(?:eval|system|exec)\b/, /\blwp\b|lwp::|http::tiny|\bgetstore\b|\bgetprint\b|\bget\s{0,2}\(?\s{0,2}["']https?:|io::socket/],
  [/\bruby(?:\.exe)?\b/, /\s-[a-z]{0,4}e\b/, /\b(?:eval|system|exec|instance_eval|spawn)\b/, /open-uri|net::http|uri\.open|\bopen\s{0,2}\(\s{0,2}["']https?:/],
  [/\bphp(?:\.exe)?\b/, /\s-r\b/, /\b(?:eval|system|exec|passthru|shell_exec|popen|proc_open|include|require)\b/, /file_get_contents|curl_exec|fopen\s{0,2}\(\s{0,2}["']https?|["']https?:\/\//],
  [/\bdeno\s{1,3}(?:run|install|eval)\b/, /https?:\/\//, /./, /./],
]
/** Windows' own programs that fetch and run, or fetch, and what makes them do it, in the same statement. */
const GUARD_LOLBINS = [
  [/\bmshta(?:\.exe)?\b/, /https?:|ftp:|javascript:|vbscript:|\\\\[a-z0-9]/],
  [/\bregsvr32(?:\.exe)?\b/, /[/-]i:\s*["']?(?:https?:|ftp:|\\\\[a-z0-9])/],
  [/\brundll32(?:\.exe)?\b/, /https?:|javascript:|vbscript:|script:|\\\\[a-z0-9]/],
  [/\bcertutil(?:\.exe)?\b/, /[/-](?:urlcache|verifyctl)\b/],
  [/\bbitsadmin(?:\.exe)?\b/, /[/-](?:transfer|addfile)\b/],
  [/\bmsiexec(?:\.exe)?\b/, /https?:|\\\\[a-z0-9]/],
  [/\b(?:wscript|cscript)(?:\.exe)?\b/, /https?:|\\\\[a-z0-9]/],
]
/** PowerShell's encoded command, by any prefix of -EncodedCommand PowerShell takes, and its base64. */
const GUARD_ENCODED = /(\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]{0,400}?\s[-/](?:e|ec|en|enc|enco|encod|encode|encoded|encodedc|encodedco|encodedcom|encodedcomm|encodedcomma|encodedcomman|encodedcommand)\s{1,3}["']?)([a-z0-9+/]{8,}={0,2})/gi
/** A base64 literal handed to FromBase64String. */
const GUARD_FROM_BASE64 = /(frombase64string\s{0,3}\(\s{0,3}["'])([a-z0-9+/]{12,}={0,2})(?=["'])/gi
/** Any other run of base64 long enough to hold a short command, wherever it is kept. */
const GUARD_BASE64_RUN = /(?<![a-z0-9+/=])([a-z0-9+/]{20,}={0,2})(?![a-z0-9+/=])/gi

/** A lure to paste into Windows' Run box or a terminal. */
const GUARD_PASTE_LURE = /\b(?:win(?:dows)?(?:\s{0,2}key)?\s{0,2}\+\s{0,2}r\b|run\s{1,2}(?:dialog|box)\b|open\s{1,3}(?:a\s{1,3}|an\s{1,3}|the\s{1,3})?(?:powershell|terminal|cmd|command\s{1,3}prompt|windows\s{1,3}terminal|console)(?:\s{1,3}(?:window|as\s{1,3}admin(?:istrator)?))?\s{0,3}(?:,|and|then|&)\s{0,3}(?:paste|run|type|enter|execute)\b|paste\s{1,3}(?:it\s{1,3}|this\s{1,3}|the\s{1,3}(?:following|command|code|line|text)\s{1,3}|this\s{1,3}(?:command|code|line)\s{1,3})?(?:in|into)\s{1,3}(?:the\s{1,3}|a\s{1,3})?(?:run|powershell|terminal|cmd|command\s{1,3}prompt|console)\b|ctrl\s{0,2}\+\s{0,2}v\s{0,3}(?:,|and|then)\s{0,3}(?:press\s{1,3})?enter\b)/
/** A window kept out of sight, or no profile: how a pasted command hides. */
const GUARD_HIDDEN = /\s[-/](?:w|wi|win|wind|windo|window|windows|windowst|windowsty|windowstyl|windowstyle)\s{1,3}(?:h|hi|hid|hidd|hidde|hidden|1|min|minimized)\b|\s-nop\b|\s-noprofile\b|\bstart\s{1,3}\/min\b|\s-noni\b|\s-noninteractive\b/

/** File hosts: a link to one is a download. */
const GUARD_FILE_HOSTS = [
  'mediafire.com', 'mega.nz', 'mega.io', 'mega.co.nz', 'gofile.io', 'dropbox.com', 'dropboxusercontent.com', 'db.tt',
  '4shared.com', 'pixeldrain.com', 'catbox.moe', 'transfer.sh', 'anonfiles.com', 'anonfile.com', 'bayfiles.com',
  'file.io', 'filebin.net', 'temp.sh', 'tmpfiles.org', 'uguu.se', 'qu.ax', 'files.fm', 'ufile.io', 'sendspace.com',
  'zippyshare.com', 'krakenfiles.com', 'workupload.com', 'uploadhaven.com', 'buzzheavier.com', 'rapidgator.net',
  'nitroflare.com', '1fichier.com', 'filemail.com', 'wetransfer.com', 'we.tl', 'swisstransfer.com', 'sendgb.com',
  'drive.google.com', 'onedrive.live.com', '1drv.ms', 'cdn.discordapp.com', 'media.discordapp.net', 'bit.ly',
  'tinyurl.com', 'is.gd', 'cutt.ly', 't.ly', 'shorturl.at',
]
/** A file of one of these types is a program. */
const GUARD_PROGRAMS = [
  'exe', 'msi', 'scr', 'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'hta', 'lnk', 'iso', 'img', 'vhd',
  'vhdx', 'dll', 'jar', 'msix', 'msixbundle', 'appx', 'appxbundle', 'dmg', 'pkg', 'sh', 'apk', 'appimage', 'deb', 'rpm',
  'reg', 'cpl', 'pif',
]
/** A file of one of these types is an archive. */
const GUARD_ARCHIVES = ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'cab', 'arj', 'lzh', 'ace']
/** Path parts after owner/repository that make a GitHub or GitLab link a page, not a file. */
const GUARD_PAGES = ['blob', 'tree', 'issues', 'pull', 'pulls', 'commit', 'commits', 'discussions', 'wiki', 'compare', '-']

/** A sentence's start, or a word that leads into an instruction to the reader. */
const GUARD_LEAD = '(?:^|[\\[(.!?:;>*-]\\s{0,3}|\\b(?:please|just|simply|then|now|you\\s{1,3}(?:can|should|need\\s{1,3}to|must|have\\s{1,3}to|may))\\s{1,3})'
/** A password given for a download. */
const GUARD_PASSWORD = [
  /\b(?:password|passwd|passcode|passphrase|pass|pwd|pw|pswd|kennwort|passwort|contrase.a|senha|parol[ae]?|haslo|mot de passe)\s{0,3}[:=]/,
  /\bp[\s._*-]?[a@4][\s._*-]?(?:s|\$|5)[\s._*-]?(?:s|\$|5)[\s._*-]?w[\s._*-]?[o0][\s._*-]?r[\s._*-]?d\s{0,3}[:=]/,
  /\b(?:password|passwd|passcode|passphrase|pwd|pw)\s{0,3}-\s{0,3}\S/,
  /\b(?:password|passwd|passcode|passphrase|pwd)\s{1,3}is\s{0,3}:?\s{0,3}["'(]?[^\s"'()]{1,40}["')]?\s{0,3}(?:$|[.,;!)\n])/m,
  /\bpassword[- ]?protected\b/,
  /\b(?:zip|rar|7z|7-zip|archive|file|extraction|unzip|extract)\s{1,3}(?:password|pass|pwd|pw)\b/,
  /\b(?:with|using|use)\s{1,3}(?:the\s{1,3})?(?:password|pass|pwd|pw|passcode)\s{0,3}["'(]?[^\s"'()]{1,40}["')]?\s{0,3}(?:$|[.,;!)\n])/m,
]
/** A download offered as a fix. */
const GUARD_FIX = [
  /\bhere(?:'s|\s{1,3}is|\s{1,3}are)\s{1,3}(?:the|a|an|my|your|our)\s{1,3}(?:fix|patch|solution|fixed|crack|hotfix)\b/,
  /\b(?:this|it|that)\s{1,3}(?:will|should)\s{1,3}(?:fix|solve|resolve|repair)\b/,
  /\b(?:fix|patch|solution|hotfix)\s{1,3}(?:is\s{1,3})?(?:link|here|below|attached|available\s{1,3}here)\b/,
  /\b(?:fix|patch|solution|hotfix)\s{0,3}:\s{0,3}link\b/,
  new RegExp(GUARD_LEAD + '(?:download|install|run|apply|try|use|get|grab|open|extract)\\s{1,3}(?:(?:this|the|my|our|a)\\s{1,3})?(?:fix|patch|solution|hotfix|fixed\\s{1,3}(?:version|build|file|installer))\\b', 'm'),
  /\b(?:fixed|patched|cracked)\s{1,3}(?:version|build|installer|exe|file)\s{0,3}(?::|here|below|attached|link)/,
]
/** A program offered to the reader: any fix offer, or an instruction to download, install or run it. */
const GUARD_OFFER = [
  ...GUARD_FIX,
  new RegExp(GUARD_LEAD + '(?:download|install|run|execute|launch|open|extract|unzip|apply|try|use|get|grab)\\s{1,3}(?:this|these|it|the\\s{1,3}(?:attached|following|file|tool|installer|program|setup|exe|update|script|build|version|app)|from\\s{1,3}(?:here|link|this\\s{1,3}link|the\\s{1,3}link|below))\\b', 'm'),
  /\bdownload\s{1,3}(?:and|&|then)\s{1,3}(?:run|install|execute|open|launch)\b/,
  /\bhere(?:'s|\s{1,3}is)\s{1,3}(?:the|a|an)\s{1,3}(?:tool|installer|program|setup|update|build|download|script)\b/,
  /\b(?:installer|setup|tool|update|download)\s{0,3}:\s{0,3}link\b/,
]

/** True when `cp` falls in one of `ranges`. */
function guardIn(ranges, cp) {
  for (const [lo, hi] of ranges) if (cp >= lo && cp <= hi) return true
  return false
}

/** The text with hidden characters dropped, and breaks, spaces, dashes and curly quotes read as plain ones. */
function guardMapChars(text) {
  const out = []
  for (const ch of text) {
    const cp = ch.codePointAt(0)
    if (guardIn(GUARD_DROPPED, cp)) continue
    if (guardIn(GUARD_BREAKS, cp)) out.push('\n')
    else if (guardIn(GUARD_SPACES, cp)) out.push(' ')
    else if (guardIn(GUARD_DASHES, cp)) out.push('-')
    else if (guardIn(GUARD_SINGLE, cp)) out.push("'")
    else if (guardIn(GUARD_DOUBLE, cp)) out.push('"')
    else out.push(ch)
  }
  return out.join('')
}

/** HTML's character references, decoded as GitHub draws them. */
function guardEntities(text) {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));?/gi, (whole, dec, hex, name) => {
    const cp = dec !== undefined ? Number(dec) : hex !== undefined ? parseInt(hex, 16) : GUARD_NAMED.get(name.toLowerCase())
    if (cp === undefined || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return whole
    return String.fromCodePoint(cp)
  })
}

/** The text without its HTML comments, which GitHub doesn't show (an open one hides the rest). */
function guardDropComments(text) {
  let out = ''
  let at = 0
  for (;;) {
    const open = text.indexOf('<!--', at)
    if (open === -1) return out + text.slice(at)
    out += text.slice(at, open)
    const close = text.indexOf('-->', open + 4)
    if (close === -1) return out
    at = close + 3
  }
}

/**
 * Markdown and HTML read as a reader copies them: inline tags dropped, block tags as breaks, code fence lines
 * dropped, a line ending in a continuation (a backtick, a backslash or cmd's caret after a space, a pipe, `&&`)
 * joined to the next, then every backtick dropped (inline code, and PowerShell's escape), `\|` as `|`, and runs
 * of spaces as one.
 */
function guardMarkup(text) {
  const lines = []
  let pieces = []
  for (const raw of text.replace(GUARD_INLINE_TAGS, '').replace(GUARD_BLOCK_TAGS, '\n').split('\n')) {
    let line = /^[ \t]{0,3}(?:`{3,}|~{3,})/.test(raw) ? '' : raw
    const goesOn = /\s[`\\^][ \t]*$/.test(line)
    if (goesOn) line = line.replace(/[`\\^][ \t]*$/, '')
    pieces.push(line)
    const piped = !goesOn && /(?:\||&&)[ \t]*$/.test(line) && !/^[ \t]{0,3}\|/.test(pieces[0])
    if (!goesOn && !piped) {
      lines.push(pieces.join(' '))
      pieces = []
    }
  }
  if (pieces.length > 0) lines.push(pieces.join(' '))
  return lines.join('\n').split('`').join('').split('\\|').join('|').replace(/[ \t]{2,}/g, ' ')
}

/**
 * The parts a reader may copy on their own: inline code and fenced blocks, `<code>`, `<kbd>`, `<samp>`, `<tt>`
 * and `<pre>`, bold and strikethrough, and link labels. Each is judged on its own line as well as in its
 * sentence, so prose after a command never joins it.
 */
function guardSegments(text) {
  const segments = []
  const ticks = new Map()
  for (const m of text.matchAll(/`+/g)) {
    const opened = ticks.get(m[0].length)
    if (opened === undefined) ticks.set(m[0].length, m.index + m[0].length)
    else {
      segments.push(text.slice(opened, m.index))
      ticks.delete(m[0].length)
    }
  }
  const tags = new Map()
  for (const m of text.matchAll(/<(\/?)(code|kbd|samp|tt|pre)\b[^<>]*>/gi)) {
    const name = m[2].toLowerCase()
    if (m[1] === '') {
      if (!tags.has(name)) tags.set(name, m.index + m[0].length)
    } else if (tags.has(name)) {
      segments.push(text.slice(tags.get(name), m.index))
      tags.delete(name)
    }
  }
  for (const mark of ['**', '__', '~~']) {
    let opened = -1
    for (let at = text.indexOf(mark); at !== -1; at = text.indexOf(mark, at + mark.length)) {
      if (opened === -1) opened = at + mark.length
      else {
        segments.push(text.slice(opened, at))
        opened = -1
      }
    }
  }
  for (const m of text.matchAll(/\[([^[\]\n]*)\]\(/g)) segments.push(m[1])
  return segments.filter(segment => /[a-z]/i.test(segment))
}

/** `text` without the sentence punctuation at its end. */
function guardTrimEnd(text) {
  let end = text.length
  while (end > 0 && '.,;:!?*_~'.includes(text[end - 1])) end -= 1
  return text.slice(0, end)
}

/** Percent-decoding, or the text as written where it isn't valid. */
function guardUnescape(text) {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/**
 * The links in the text: each one's host and path as a browser resolves them (the WHATWG URL parser: dot
 * segments, `%2e%2e` among them, resolved, a backslash read as a slash), lowercase, the path's escapes decoded;
 * whether it is https; and `odd` when its path as written has a `.` or `..` segment (raw or decoded), an encoded
 * slash or backslash, or a backslash, or a browser can't parse it: an odd link has no exception.
 */
function guardLinks(text) {
  const links = []
  for (const m of text.matchAll(GUARD_URL)) {
    const raw = guardTrimEnd(m[0])
    const href = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw
    const rest = href.replace(/^https?:\/\//i, '')
    const cut = rest.search(/[/\\?#]/)
    let written = cut === -1 ? '' : rest.slice(cut)
    const end = written.search(/[?#]/)
    if (end !== -1) written = written.slice(0, end)
    let odd = written.split('/').some(part => {
      const decoded = guardUnescape(part)
      return part === '.' || part === '..' || decoded === '.' || decoded === '..' || /%2f|%5c/i.test(part) || part.includes('\\') || decoded.includes('/') || decoded.includes('\\')
    })
    let host = (cut === -1 ? rest : rest.slice(0, cut)).toLowerCase().replace(/^[^@]*@/, '').replace(/:\d{0,5}$/, '').replace(/\.$/, '')
    let path = written
    try {
      const url = new URL(href)
      host = url.hostname.toLowerCase().replace(/\.$/, '')
      path = url.pathname
    } catch {
      odd = true
    }
    links.push({ host, path: guardUnescape(path).toLowerCase(), https: /^https:\/\//i.test(raw), odd })
  }
  return links
}

/** Official installers that are whole statements, set aside; one whose prompt holds a backtick or `$(` is kept. */
function guardSetAside(text) {
  return text.replace(GUARD_KNOWN_INSTALLS, (whole, before, lead) => (lead.includes('`') || lead.includes('$(') ? whole : before + lead + ' '))
}

/**
 * The text's code spans and fences: [where the content starts, where it ends, the backtick run's length]. A run of
 * backticks closes at the next run of the same length.
 */
function guardTickSpans(text) {
  const spans = []
  const ticks = new Map()
  for (const m of text.matchAll(/`+/g)) {
    const opened = ticks.get(m[0].length)
    if (opened === undefined) ticks.set(m[0].length, m.index + m[0].length)
    else {
      spans.push([opened, m.index, m[0].length])
      ticks.delete(m[0].length)
    }
  }
  return spans.sort((a, b) => a[0] - b[0])
}

/**
 * The text with official installers set aside: first in each inline code span on one line with no other backtick
 * in it, read as a line of its own; then in each line.
 */
function guardInstalls(text) {
  let out = ''
  let at = 0
  for (const [from, to] of guardTickSpans(text)) {
    const content = text.slice(from, to)
    if (from < at || content.includes('`') || content.includes('\n')) continue
    out += text.slice(at, from) + guardSetAside(content)
    at = to
  }
  return guardSetAside(out + text.slice(at))
}

/**
 * The text a reader sees, before any reading of PowerShell: HTML comments dropped, then its links taken, every
 * official installer that is a whole statement set aside, the parts a reader may copy on their own taken, and
 * the markup read. `ticked` is the text before markup, for what only backticks show, and `shell` the content of
 * each fence and multi-backtick span, where a backtick is the shell's own.
 */
function guardPrepare(text) {
  let read = guardDropComments(guardMapChars(guardEntities(text.split('\r\n').join('\n')).normalize('NFKC')))
  const links = guardLinks(read)
  read = guardInstalls(read)
  const segments = guardSegments(read)
  const shell = guardTickSpans(read).filter(([, , length]) => length >= 2).map(([from, to]) => read.slice(from, to))
  return { cased: guardMarkup(read), segments: segments.length > 0 ? guardMarkup(segments.join('\n')) : '', links, ticked: read, shell }
}

/** A character code as a quoted PowerShell literal, when it is printable ASCII; else null. */
function guardCodeChar(text) {
  const cp = /^0x/i.test(text) ? parseInt(text.slice(2), 16) : Number(text)
  if (!Number.isInteger(cp) || cp < 0x20 || cp > 0x7e) return null
  const ch = String.fromCharCode(cp)
  return ch === "'" ? '"\'"' : "'" + ch + "'"
}

/** A string as one quoted PowerShell literal. */
function guardQuoted(text) {
  return "'" + text.split("'").join('') + "'"
}

/** Text that is mostly printable ASCII: what a decoded command is. */
function guardPrintable(text) {
  let good = 0
  let all = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0)
    all += 1
    if ((cp >= 0x20 && cp <= 0x7e) || cp === 9 || cp === 10 || cp === 13) good += 1
  }
  return all >= 4 && good >= all * 0.9
}

/** Base64 decoded as the first of `encodings` that gives printable text, on one line; else null. */
function guardDecode(data, encodings) {
  const bytes = Buffer.from(data, 'base64')
  for (const encoding of encodings) {
    const text = bytes.toString(encoding)
    if (guardPrintable(text)) return text.replace(/[\r\n]+/g, ' ; ')
  }
  return null
}

/** PowerShell's encoded commands, FromBase64String literals and any other run of base64, decoded in place. */
function guardBase64(line) {
  return line
    .replace(GUARD_ENCODED, (whole, head, data) => {
      const text = guardDecode(data, ['utf16le'])
      return text === null ? whole : head + text
    })
    .replace(GUARD_FROM_BASE64, (whole, head, data) => {
      const text = guardDecode(data, ['utf16le', 'utf8'])
      return text === null ? whole : head + text.split("'").join(' ').split('"').join(' ')
    })
    .replace(GUARD_BASE64_RUN, (whole, data) => guardDecode(data, ['utf16le', 'utf8']) ?? whole)
}

/** `[char]105` and `[char[]](105,101,120)`, as the quoted characters they make. */
function guardCharCodes(line) {
  return line
    .replace(/\[char\[\]\]\s{0,3}@?\(\s{0,3}((?:(?:0x[0-9a-f]{1,6}|\d{1,7})\s{0,3},\s{0,3})*(?:0x[0-9a-f]{1,6}|\d{1,7}))\s{0,3}\)/gi, (whole, list) => {
      const chars = list.split(',').map(item => guardCodeChar(item.trim()))
      return chars.includes(null) ? whole : '(' + chars.join(',') + ')'
    })
    .replace(/\[char\]\s{0,3}(?:\(\s{0,3})?(0x[0-9a-f]{1,6}|\d{1,7})(?:\s{0,3}\))?/gi, (whole, code) => guardCodeChar(code) ?? whole)
}

/** The quoted literals from `at` on, comma-separated and perhaps in brackets: [their texts, where they end]. */
function guardLiterals(line, at) {
  let i = at
  const skip = () => {
    while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i += 1
  }
  skip()
  const bracketed = line[i] === '('
  if (bracketed) i += 1
  const items = []
  for (;;) {
    skip()
    const quote = line[i]
    if (quote !== "'" && quote !== '"') break
    const close = line.indexOf(quote, i + 1)
    if (close === -1) break
    items.push(line.slice(i + 1, close))
    i = close + 1
    skip()
    if (line[i] !== ',') break
    i += 1
  }
  skip()
  if (bracketed && line[i] === ')') i += 1
  return [items, i]
}

/**
 * The longest literal a reading builds. A name or a host built by the format operator, Replace or -replace is
 * short; a longer result is left as written (the plain reading still judges the text itself).
 */
const GUARD_MAX_BUILT = 4096

/** PowerShell's format operator on quoted literals, `("{0}{1}" -f 'a','b')`, as the literal it makes. */
function guardFormat(line) {
  let out = ''
  let last = 0
  for (const m of line.matchAll(/(["'])([^"'\n]*)\1\s{0,3}-f\s{0,3}/gi)) {
    if (m.index < last) continue
    const [args, end] = guardLiterals(line, m.index + m[0].length)
    if (args.length === 0) continue
    const made = m[2].replace(/\{(\d{1,2})(?:,[^{}]{0,10})?(?::[^{}]{0,20})?\}/g, (whole, n) => args[Number(n)] ?? whole)
    if (made.length > GUARD_MAX_BUILT) continue
    out += line.slice(last, m.index) + guardQuoted(made)
    last = end
  }
  return out + line.slice(last)
}

/**
 * `text` with every `from` replaced by `to`, letters compared case-insensitively as PowerShell's -replace does;
 * null when the result would pass GUARD_MAX_BUILT.
 */
function guardReplaceAll(text, from, to, caseless) {
  const hay = caseless ? text.toLowerCase() : text
  const needle = caseless ? from.toLowerCase() : from
  let out = ''
  let at = 0
  for (;;) {
    const found = hay.indexOf(needle, at)
    if (found === -1) break
    out += text.slice(at, found) + to
    if (out.length > GUARD_MAX_BUILT) return null
    at = found + needle.length
  }
  return out + text.slice(at)
}

/** `'a'.Replace('x','y')` and `'a' -replace 'x','y'` on quoted literals, as the literal they make. */
function guardReplaceCalls(line) {
  return line
    .replace(/(["'])([^"'\n]*)\1(\s{0,3}\)?)\s{0,3}\.replace\(\s{0,3}(["'])([^"'\n]*)\4\s{0,3},\s{0,3}(["'])([^"'\n]*)\6\s{0,3}\)/gi, (whole, q, text, close, q2, from, q3, to) => {
      const made = from === '' ? null : guardReplaceAll(text, from, to, false)
      return made === null ? whole : guardQuoted(made) + close
    })
    .replace(/(["'])([^"'\n]*)\1\s{0,3}-[ci]?replace\s{0,3}\(?\s{0,3}(["'])([^"'\n]*)\3\s{0,3},\s{0,3}(["'])([^"'\n]*)\5\s{0,3}\)?/gi, (whole, q, text, q2, from, q3, to) => {
      const made = from === '' ? null : guardReplaceAll(text, from, to, true)
      return made === null ? whole : guardQuoted(made)
    })
}

/** Quoted literals joined by `+`, as one. */
function guardConcat(line) {
  return line.replace(/(["'])\s{0,3}\+\s{0,3}(["'])/g, '')
}

/** A bracketed list of quoted literals that is joined (`-join`, `::Join`, or single characters), as one literal. */
function guardJoinLists(line) {
  return line.replace(/\(((?:\s{0,3}(["'])[^"'\n]*\2\s{0,3},)+\s{0,3}(["'])[^"'\n]*\3\s{0,3})\)/g, (whole, inner, q1, q2, offset, all) => {
    const [items] = guardLiterals(inner, 0)
    const before = all.slice(Math.max(0, offset - 40), offset)
    const after = all.slice(offset + whole.length, offset + whole.length + 20)
    const joined = /^\s{0,3}-join\b/i.test(after) || /(?:-join|::join\(\s{0,3}(["'])[^"'\n]{0,5}\1\s{0,3},)\s{0,3}$/i.test(before) || items.every(item => item.length <= 2)
    return joined && items.length > 1 ? '(' + guardQuoted(items.join('')) + ')' : whole
  })
}

/**
 * The text as PowerShell, cmd and a POSIX shell would build it: carets, backslashes and quotes inside words
 * dropped (`c^u^r^l`, `c\url`, `c"u"rl`), then, until nothing changes, base64 decoded, character codes, the
 * format operator, Replace and -replace, concatenation and joined lists worked out. A reading for the detector
 * only: the text is never run.
 */
function guardDeobfuscate(text) {
  return text
    .split('\n')
    .map(raw => {
      let out = raw
        .replace(/(?<=[a-z0-9])\^(?=[a-z0-9])/gi, '')
        .replace(/(?<=[a-z])\\(?=[a-z])/gi, '')
        .replace(/(?<=[a-z])(["'])([a-z]{0,20})\1/gi, '$2')
        .replace(/(?<![a-z])(["'])([a-z]{1,20})\1(?=[a-z])/gi, '$2')
      const most = raw.length * 4 + 4096
      for (let round = 0; round < 4; round += 1) {
        const before = out
        out = guardJoinLists(guardConcat(guardReplaceCalls(guardFormat(guardCharCodes(guardBase64(out))))))
        if (out === before || out.length > most) break
      }
      return out
    })
    .join('\n')
}

/** How many brackets a line leaves open. */
function guardDepth(line) {
  let depth = 0
  for (const ch of line) {
    if (ch === '(' || ch === '{' || ch === '[') depth += 1
    else if (ch === ')' || ch === '}' || ch === ']') depth -= 1
  }
  return depth
}

/**
 * The units of a view: each line, and a line ending in an open parenthesis with the lines that close it. Only a
 * parenthesis carries a line on: a JSON object or list pasted over many lines stays line by line.
 */
function guardUnits(view) {
  const units = []
  let pieces = null
  let depth = 0
  for (const line of view.split('\n')) {
    if (pieces === null) {
      depth = guardDepth(line)
      if (depth > 0 && /\(\s*$/.test(line)) pieces = [line]
      else if (line.trim() !== '') units.push(line)
      continue
    }
    pieces.push(line)
    depth += guardDepth(line)
    if (depth <= 0) {
      units.push(pieces.join(' '))
      pieces = null
    }
  }
  if (pieces !== null) units.push(pieces.join(' '))
  return units
}

/**
 * A unit's statements: split at `;`, `&&`, `||`, a line break, and cmd's single `&` (never PowerShell's call
 * operator at a statement's start, nor a redirect's `>&` or `&>`).
 */
function guardStatements(unit) {
  const out = []
  let start = 0
  let content = false
  for (let i = 0; i < unit.length; i += 1) {
    const c = unit[i]
    let cut = 0
    if (c === ';' || c === '\n') cut = 1
    else if ((c === '&' && unit[i + 1] === '&') || (c === '|' && unit[i + 1] === '|')) cut = 2
    else if (c === '&' && content && unit[i - 1] !== '>' && unit[i - 1] !== '<' && unit[i + 1] !== '>') cut = 1
    if (cut > 0) {
      out.push(unit.slice(start, i))
      i += cut - 1
      start = i + 1
      content = false
    } else if (c !== ' ' && c !== '\t') content = true
  }
  out.push(unit.slice(start))
  return out.filter(statement => statement.trim() !== '')
}

/** A word as a program's name or an argument: quotes, brackets and sentence punctuation around it dropped. */
function guardWord(word) {
  let start = 0
  let end = word.length
  while (start < end && '"\'([{'.includes(word[start])) start += 1
  while (end > start && '"\'.,;:!?)]}'.includes(word[end - 1])) end -= 1
  return word.slice(start, end)
}

/** A word's file name: its folder and `.exe` dropped. */
function guardBaseName(word) {
  return guardWord(word).replace(/^.*[\\/]/, '').replace(/\.exe$/, '')
}

/** True when a pipeline's next command runs what it reads (a shell, an interpreter, iex), not a file or a module. */
function guardRunsInput(part) {
  const words = part.trim().split(/\s+/).slice(0, 64).map(guardWord).filter(word => word !== '')
  let i = 0
  for (;;) {
    const base = guardBaseName(words[i] ?? '')
    if (base === 'sudo' || base === 'doas') {
      i += 1
      while (i < words.length && words[i].startsWith('-')) i += /^-[ugchprD]$/.test(words[i]) ? 2 : 1
    } else if (base === 'env') {
      i += 1
      while (i < words.length && (words[i].includes('=') || words[i].startsWith('-'))) i += /^-[uSC]$/.test(words[i]) ? 2 : 1
    } else if (base === 'nohup' || base === 'exec' || base === 'command' || base === 'time' || base === 'nice') i += 1
    else break
  }
  const name = guardBaseName(words[i] ?? '')
  const args = words.slice(i + 1)
  const looksLikePath = arg => /[/\\.$~%]/.test(arg)
  const reads = inline => {
    for (const arg of args) {
      if (arg === '--' || arg === '-' || arg === '-s') return true
      if (inline.test(arg)) return false
      if (arg.startsWith('-')) continue
      return !looksLikePath(arg)
    }
    return true
  }
  if (/^(?:iex|invoke-expression|cmd)$/.test(name)) return true
  if (/^(?:pwsh|powershell)$/.test(name)) {
    if (args.some(arg => /^-(?:f|fi|fil|file)$/.test(arg))) return false
    const at = args.findIndex(arg => /^-(?:c|co|com|comm|comma|comman|command)$/.test(arg))
    return at === -1 || args[at + 1] === '-'
  }
  if (/^(?:sh|bash|zsh|dash|ksh|fish|ash|mksh)$/.test(name)) return reads(/^-[a-z]*c[a-z]*$/)
  if (/^(?:python[0-9.]{0,4}|py|pypy[0-9]{0,2}|node|nodejs|perl|ruby|php)$/.test(name)) return reads(/^-[a-z]*[cemrp][a-z]*$/i)
  if (name === 'osascript') return reads(/^-[a-z]*e[a-z]*$/)
  if (/^(?:deno|bun)$/.test(name)) return (args[0] === 'run' ? args.slice(1) : args).includes('-')
  return false
}

/**
 * A command substitution of a fetch (`fetch`) that runs: an argument of a shell, an interpreter or eval
 * (`` bash`curl ...` ``, `` sh -c `curl ...` ``, `bash $(curl ...)`), or, when `inCommand`, the command itself
 * (`$(curl ...)` at a statement's start, whose output runs as a command).
 */
function guardSubstitutes(text, fetch, inCommand) {
  for (const statement of guardStatements(text)) {
    for (const part of statement.split('|')) {
      const at = part.search(fetch)
      if (at === -1) continue
      const words = part.slice(0, at).trim().split(/\s+/).map(guardWord).filter(word => word !== '')
      let i = 0
      while (i < words.length && /^(?:sudo|doas|env|nohup|command|time|nice)$/.test(guardBaseName(words[i]))) {
        i += 1
        while (i < words.length && (words[i].startsWith('-') || words[i].includes('='))) i += 1
      }
      if (i >= words.length ? inCommand : GUARD_SUB_RUNNERS.test(guardBaseName(words[i]))) return true
    }
  }
  return false
}

/** A fetch piped, within its statement, into something that runs what it reads. */
function guardPipes(statements) {
  for (const statement of statements) {
    const parts = statement.split('|')
    const first = parts.findIndex(part => GUARD_PIPE_FETCH.test(part))
    if (first !== -1 && parts.slice(first + 1).some(guardRunsInput)) return true
  }
  return false
}

/** A statement that downloads to a file: the names it writes; else null. */
function guardToFile(statement) {
  const parts = statement.split('|')
  const first = parts.findIndex(part => GUARD_DOWNLOADER.test(part))
  let writes = GUARD_FILE_DOWNLOAD.test(statement)
  const names = []
  if (first !== -1) {
    const head = parts[first].slice(parts[first].search(GUARD_DOWNLOADER))
    if (/^wget/.test(head) && !/\s-[a-z]{0,6}o\s{0,2}-(?:\s|$)/.test(head)) writes = true
    if (GUARD_OUTPUT_FLAG.test(head)) writes = true
    for (const later of parts.slice(first + 1)) {
      if (!GUARD_WRITES_INPUT.test(later)) continue
      writes = true
      for (const word of later.trim().split(/\s+/).slice(1)) if (!word.startsWith('-')) names.push(word)
    }
  }
  if (!writes) return null
  for (const m of statement.matchAll(GUARD_OUTPUT_NAME)) names.push(m[1])
  for (const m of statement.matchAll(/https?:\/\/[^\s"';&|,)]+/g)) names.push(m[0].split(/[?#]/)[0])
  return names.map(guardBaseName).filter(name => name.length >= 3 && /[a-z0-9]/.test(name))
}

/** A download to a file, then a run: in the same unit, or a later one naming a file it wrote. */
function guardFileRuns(units) {
  const written = new Set()
  for (const unit of units) {
    let wroteHere = false
    for (const statement of guardStatements(unit)) {
      if (GUARD_RUN_START.test(statement)) {
        if (wroteHere) return true
        if (written.size > 0 && statement.split(/\s+/).some(word => written.has(guardBaseName(word)))) return true
      }
      const names = guardToFile(statement)
      if (names !== null) {
        wroteHere = true
        for (const name of names) written.add(name)
      }
    }
  }
  return false
}

/** A program in one of the statements, then, in that statement, what makes it run or fetch. */
function guardAfter(statements, program, marker) {
  for (const statement of statements) {
    const at = statement.search(program)
    if (at !== -1 && marker.test(statement.slice(at))) return true
  }
  return false
}

/** The download-and-run rules one unit meets, by name. */
function guardUnitRules(unit) {
  const rules = []
  let statements = null
  const split = () => (statements ??= guardStatements(unit))
  const psFetch = GUARD_PS_FETCH.test(unit) || (GUARD_PS_WILDCARD.test(unit) && GUARD_HOSTISH.test(unit))
  const shFetch = GUARD_SH_FETCH.test(unit)
  if (psFetch && GUARD_PS_EXEC.test(unit)) rules.push('powershell-fetch-exec')
  if (psFetch && GUARD_PS_CALL.test(unit)) rules.push('powershell-fetch-call')
  if ((psFetch || shFetch) && guardPipes(split())) rules.push('pipe-to-shell')
  if (shFetch && GUARD_PROCESS_SUB.test(unit)) rules.push('process-substitution')
  if (shFetch && (GUARD_COMMAND_SUB.some(re => re.test(unit)) || guardSubstitutes(unit, GUARD_DOLLAR_FETCH, true))) rules.push('command-substitution')
  if (GUARD_ONE_LINERS.some(([head, inline, runs, fetches]) => {
    const at = unit.search(head)
    return at !== -1 && inline.test(unit.slice(at)) && runs.test(unit) && fetches.test(unit)
  })) rules.push('interpreter-one-liner')
  if (GUARD_LOLBINS.some(([program, marker]) => program.test(unit) && guardAfter(split(), program, marker))) rules.push('windows-program')
  return rules
}

/** The download-and-run rules a view's units meet together: an alias of iex, a fetched variable run, a downloaded file run. */
function guardFlowRules(units) {
  const rules = []
  const aliases = new Set()
  const fetched = new Set()
  for (const unit of units) {
    for (const m of unit.matchAll(GUARD_ALIAS)) aliases.add(m[1])
    for (const statement of guardStatements(unit)) {
      const m = GUARD_ASSIGN.exec(statement)
      if (m !== null && (GUARD_PS_FETCH.test(statement) || GUARD_SH_FETCH.test(statement))) fetched.add(m[1])
    }
  }
  const fetches = unit => GUARD_PS_FETCH.test(unit) || GUARD_SH_FETCH.test(unit)
  if (aliases.size > 0 && units.some(unit => fetches(unit) && (unit.match(/[a-z0-9_-]+/g) ?? []).some(word => aliases.has(word)))) rules.push('powershell-fetch-exec')
  const runs = unit => GUARD_PS_EXEC.test(unit) || GUARD_PS_CALL.test(unit) || GUARD_SH_RUN.test(unit)
  if (fetched.size > 0 && units.some(unit => runs(unit) && [...unit.matchAll(/\$\{?([a-z_][a-z0-9_]*)/g)].some(m => fetched.has(m[1])))) rules.push('fetched-variable')
  if (guardFileRuns(units)) rules.push('fetch-to-file-run')
  return rules
}

/**
 * What a link is, as a download: null, or its kind and whether it is a program. A file attached on GitHub is a
 * download first, wherever its path points. In the owner's namespace only the owner's releases and its tag and
 * branch archives are the owner's: GitHub serves any commit of a fork, a pull request's head, and a commit's
 * archive under the original repository's path, so those are files a stranger can place. The path is the one a
 * browser resolves, and an odd link (a dot segment, an encoded slash or backslash) gets no exception at all.
 */
function guardDownload(link, owner, fileHosts) {
  const { host, path, https, odd } = link
  if (!odd && https && GUARD_KNOWN_FILES.some(known => known.test(host + path))) return null
  const parts = path.split('/').filter(part => part !== '')
  const onGithub = host === 'github.com' || host === 'www.github.com'
  const last = parts.length > 0 ? parts[parts.length - 1] : ''
  const dot = last.lastIndexOf('.')
  const program = dot !== -1 && GUARD_PROGRAMS.includes(last.slice(dot + 1))
  const archive = dot !== -1 && GUARD_ARCHIVES.includes(last.slice(dot + 1))
  if (onGithub && parts[0] === 'user-attachments' && parts[1] === 'files') return { kind: 'attachment', program }
  if (onGithub && parts.length >= 4 && parts[2] === 'files' && /^\d+$/.test(parts[3])) return { kind: 'attachment', program }
  if (!odd && owner !== '' && onGithub && parts[0] === owner && parts.length >= 5) {
    if (parts[2] === 'releases' && parts[3] === 'download') return null
    if (parts[2] === 'archive' && parts[3] === 'refs' && (parts[4] === 'tags' || parts[4] === 'heads')) return null
  }
  if (fileHosts.some(file => host === file || host.endsWith('.' + file))) return { kind: 'file-host', program }
  if (host === 'codeload.github.com' || (onGithub && (parts[2] === 'archive' || parts[2] === 'zipball' || parts[2] === 'tarball'))) return { kind: 'archive', program }
  if ((onGithub || host === 'gitlab.com') && GUARD_PAGES.includes(parts[2])) return null
  if (program) return { kind: 'program', program }
  if (archive) return { kind: 'archive', program }
  return null
}

/**
 * Judges a text: the findings, each `{ class, rule }`, with no text from it; none when nothing is flagged.
 * `options.owner` is the repository's owner: a link to its releases or its tag and branch archives is no lure.
 * `options.fileHosts` replaces the list of file hosts (tests use it to name a reserved host).
 */
function judge(text, options = {}) {
  if (typeof text !== 'string') return []
  if (text.length > GUARD_MAX_TEXT) return [{ class: GUARD_RUN, rule: 'too-large' }]
  const findings = []
  const add = (cls, rule) => {
    if (!findings.some(found => found.class === cls && found.rule === rule)) findings.push({ class: cls, rule })
  }
  const owner = typeof options.owner === 'string' ? options.owner.toLowerCase() : ''
  const fileHosts = Array.isArray(options.fileHosts) ? options.fileHosts.map(host => String(host).toLowerCase()) : GUARD_FILE_HOSTS
  const { cased, segments, links, ticked, shell } = guardPrepare(text)
  if (guardSubstitutes(ticked.toLowerCase(), GUARD_TICK_FETCH, false) || shell.some(part => guardSubstitutes(part.toLowerCase(), GUARD_TICK_FETCH, true))) add(GUARD_RUN, 'command-substitution')
  const body = segments === '' ? cased : cased + '\n' + segments
  const plain = body.toLowerCase()
  const views = [plain]
  if (/[*~]/.test(plain)) views.push(plain.replace(/[*~]/g, ''))
  const decoded = guardDeobfuscate(body).toLowerCase()
  if (decoded !== plain) views.push(decoded)
  const allUnits = []
  for (const view of views) {
    const units = guardUnits(view)
    for (const unit of units) allUnits.push(unit)
    for (const unit of units) for (const rule of guardUnitRules(unit)) add(GUARD_RUN, rule)
    for (const rule of guardFlowRules(units)) add(GUARD_RUN, rule)
  }
  if (decoded !== plain && findings.length > 0 && guardUnits(decoded).some(unit => /frombase64string|\s[-/](?:e|ec|en|enc[a-z]{0,11})\s/.test(unit) && guardUnitRules(unit).length > 0)) add(GUARD_RUN, 'encoded-command')
  const lureText = cased.toLowerCase().replace(GUARD_URL, ' link ')
  if (GUARD_PASTE_LURE.test(lureText) && (findings.length > 0 || allUnits.some(unit => (GUARD_PS_FETCH.test(unit) || GUARD_SH_FETCH.test(unit)) && GUARD_HIDDEN.test(unit)))) add(GUARD_RUN, 'paste-lure')
  const downloads = links.map(link => guardDownload(link, owner, fileHosts)).filter(found => found !== null)
  if (downloads.length > 0) {
    if (GUARD_PASSWORD.some(re => re.test(lureText))) add(GUARD_LURE, 'password-download')
    if (GUARD_FIX.some(re => re.test(lureText))) add(GUARD_LURE, 'fix-download')
    if (downloads.some(found => found.program) && GUARD_OFFER.some(re => re.test(lureText))) add(GUARD_LURE, 'program-download')
  }
  return findings
}

/** Author associations whose text is never judged. */
const GUARD_TRUSTED = ['OWNER', 'MEMBER', 'COLLABORATOR']
/** Bots whose text is never judged. */
const GUARD_SKIPPED_BOTS = ['dependabot[bot]', 'github-actions[bot]', 'renovate[bot]']
/** The first line of every reply the guard posts. */
const GUARD_MARKER = '<!-- comment-guard -->'
/** Who each reply notifies. */
const GUARD_NOTIFY = '@moefingers'
/** The label a flagged issue or discussion gets. */
const GUARD_LABEL = { name: 'suspected-malware', color: 'b60205', description: 'Closed by the comment guard: it asked readers to download and run code' }
/** At most this many of the guard's replies on one thread; past them, the job summary alone records what was hidden. */
const GUARD_REPLY_CAP = 3

const GUARD_MINIMIZE = 'mutation($id: ID!) { minimizeComment(input: { subjectId: $id, classifier: SPAM }) { minimizedComment { isMinimized } } }'
const GUARD_CLOSE_DISCUSSION = 'mutation($id: ID!) { closeDiscussion(input: { discussionId: $id, reason: OUTDATED }) { discussion { closed } } }'
const GUARD_ADD_LABELS = 'mutation($id: ID!, $labels: [ID!]!) { addLabelsToLabelable(input: { labelableId: $id, labelIds: $labels }) { clientMutationId } }'
const GUARD_DISCUSSION_REPLY = 'mutation($id: ID!, $body: String!) { addDiscussionComment(input: { discussionId: $id, body: $body }) { comment { id } } }'
const GUARD_DISCUSSION_COMMENTS = 'query GuardDiscussionComments($owner: String!, $repo: String!, $number: Int!, $after: String) { repository(owner: $owner, name: $repo) { discussion(number: $number) { comments(first: 100, after: $after) { nodes { body author { login __typename } } pageInfo { hasNextPage endCursor } } } } }'

/** A string from the payload, or ''. */
function guardString(value) {
  return typeof value === 'string' ? value : ''
}

/**
 * What an event asks the guard to judge: the subject, or null for an event or an action it doesn't judge. An
 * `issues` event never names a pull request; one that did would be refused here, so a pull request itself is
 * never labelled, closed or edited: on a pull request only its conversation's comments are judged.
 */
function guardSubject(context) {
  const p = context.payload ?? {}
  const action = p.action
  const comment = p.comment ?? null
  if (context.eventName === 'issue_comment' && (action === 'created' || action === 'edited') && comment !== null && p.issue) {
    return { kind: 'issue-comment', nodeId: comment.node_id, url: comment.html_url, body: guardString(comment.body), title: '', association: comment.author_association, login: comment.user?.login, issueNumber: p.issue.number, pullRequest: Boolean(p.issue.pull_request) }
  }
  if (context.eventName === 'issues' && (action === 'opened' || action === 'edited') && p.issue && !p.issue.pull_request) {
    return { kind: 'issue', nodeId: p.issue.node_id, url: p.issue.html_url, body: guardString(p.issue.body), title: guardString(p.issue.title), association: p.issue.author_association, login: p.issue.user?.login, issueNumber: p.issue.number, pullRequest: false }
  }
  if (context.eventName === 'discussion' && (action === 'created' || action === 'edited') && p.discussion) {
    return { kind: 'discussion', nodeId: p.discussion.node_id, url: p.discussion.html_url, body: guardString(p.discussion.body), title: guardString(p.discussion.title), association: p.discussion.author_association, login: p.discussion.user?.login, discussionId: p.discussion.node_id, discussionNumber: p.discussion.number, pullRequest: false }
  }
  if (context.eventName === 'discussion_comment' && (action === 'created' || action === 'edited') && comment !== null && p.discussion) {
    return { kind: 'discussion-comment', nodeId: comment.node_id, url: comment.html_url, body: guardString(comment.body), title: '', association: comment.author_association, login: comment.user?.login, discussionId: p.discussion.node_id, discussionNumber: p.discussion.number, pullRequest: false }
  }
  return null
}

/** True when the subject's author is judged: not the owner, a member or a collaborator, and not a skipped bot. */
function guardJudged(subject) {
  return !GUARD_TRUSTED.includes(String(subject.association ?? '').toUpperCase()) && !GUARD_SKIPPED_BOTS.includes(String(subject.login ?? '').toLowerCase())
}

/** The findings for a subject: its body judged, and its title for download-and-run alone. */
function guardFindings(subject, owner) {
  const findings = judge(subject.body, { owner })
  for (const found of judge(subject.title, { owner })) {
    if (found.class === GUARD_RUN && !findings.some(f => f.class === found.class && f.rule === found.rule)) findings.push(found)
  }
  return findings
}

/** A node id as GitHub writes one, or ''. */
function guardNodeId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_=-]{1,200}$/.test(value) ? value : ''
}

/** The hidden line that names the subject a reply is for. */
function guardSubjectMarker(subject) {
  return '<!-- comment-guard-subject: ' + (guardNodeId(subject.nodeId) || 'unknown') + ' -->'
}

/** The one reply: fixed words for the subject's kind and class, never a word of the flagged text. */
function guardReplyBody(subject, findings) {
  const runs = findings.some(found => found.class === GUARD_RUN)
  const why = runs ? 'asked readers to run a command that downloads code and runs it unread' : 'asked readers to open a password-protected download, or a download offered as a fix'
  const what = {
    'issue-comment': 'A comment here was hidden automatically because it',
    'discussion-comment': 'A comment here was hidden automatically because it',
    issue: 'This issue was closed automatically because its text',
    discussion: 'This discussion was closed automatically because its text',
  }[subject.kind]
  return [
    GUARD_MARKER,
    guardSubjectMarker(subject),
    '**Warning:** ' + what + ' ' + why + '. ' + (runs ? 'Do not run it.' : 'Do not open it.'),
    '',
    'If you already ' + (runs ? 'ran it' : 'opened it') + ', treat that machine as compromised: disconnect it from the network, and change your passwords from another device.',
    '',
    'cc ' + GUARD_NOTIFY,
  ].join('\n')
}

/** Why a call failed, in one short line, with a hint for a pull request's comments. */
function guardWhy(error, subject) {
  const status = typeof error?.status === 'number' ? error.status + ' ' : ''
  const message = String(error?.message ?? error).split('\n')[0].slice(0, 200)
  const hint = subject.pullRequest && (error?.status === 403 || /not accessible/i.test(message)) ? ' (a pull request\'s conversation needs pull-requests: write)' : ''
  return status + message + hint
}

/** The repository's label for flagged threads: read, or made when it is missing. */
async function guardLabel(github, owner, repo) {
  try {
    return (await github.rest.issues.getLabel({ owner, repo, name: GUARD_LABEL.name })).data
  } catch (error) {
    if (error?.status !== 404) throw error
  }
  try {
    return (await github.rest.issues.createLabel({ owner, repo, ...GUARD_LABEL })).data
  } catch (error) {
    if (error?.status !== 422) throw error
    return (await github.rest.issues.getLabel({ owner, repo, name: GUARD_LABEL.name })).data
  }
}

/** A read of the subject's thread: the bodies of the guard's own replies there, the Actions bot's alone. */
async function guardThread(github, owner, repo, subject) {
  const bodies = []
  if (subject.kind === 'issue' || subject.kind === 'issue-comment') {
    for (let page = 1; page <= 30; page += 1) {
      const comments = (await github.rest.issues.listComments({ owner, repo, issue_number: subject.issueNumber, per_page: 100, page })).data ?? []
      for (const c of comments) if (c?.user?.login === 'github-actions[bot]' && typeof c.body === 'string' && c.body.startsWith(GUARD_MARKER)) bodies.push(c.body)
      if (comments.length < 100) break
    }
    return bodies
  }
  let after = null
  for (let page = 0; page < 30; page += 1) {
    const data = await github.graphql(GUARD_DISCUSSION_COMMENTS, { owner, repo, number: subject.discussionNumber, after })
    const comments = data?.repository?.discussion?.comments
    for (const c of comments?.nodes ?? []) if (c?.author?.__typename === 'Bot' && c.author.login === 'github-actions' && typeof c.body === 'string' && c.body.startsWith(GUARD_MARKER)) bodies.push(c.body)
    if (!comments?.pageInfo?.hasNextPage) break
    after = comments.pageInfo.endCursor
  }
  return bodies
}

/**
 * Posts the one reply, unless the thread read shows the guard's reply for this subject already, or the guard's
 * GUARD_REPLY_CAP replies. The post is never retried: a reply GitHub took before an error must not post twice.
 * When the read failed, it posts: a warning that may repeat is better than none.
 */
async function guardReply(github, owner, repo, subject, findings, own) {
  if (own !== null && own.some(body => body.includes(guardSubjectMarker(subject)))) return 'not posted: its reply is on the thread already'
  if (own !== null && own.length >= GUARD_REPLY_CAP) return 'not posted: the thread has ' + GUARD_REPLY_CAP + ' replies from the guard'
  const body = guardReplyBody(subject, findings)
  if (subject.kind === 'issue' || subject.kind === 'issue-comment') await github.rest.issues.createComment({ owner, repo, issue_number: subject.issueNumber, body, request: { retries: 0 } })
  else await github.graphql(GUARD_DISCUSSION_REPLY, { id: subject.discussionId, body, request: { retries: 0 } })
  return 'posted'
}

/** HTML's special characters escaped, for the job summary. */
function guardEscape(text) {
  return String(text).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
}

/** The subject's URL for the summary, when GitHub's own; else a placeholder. */
function guardUrl(subject) {
  return typeof subject.url === 'string' && /^https:\/\/[^\s<>"']{1,500}$/.test(subject.url) ? subject.url : '(no URL)'
}

/**
 * The workflow's step on an issue, a comment, a discussion or a discussion comment: judges its text when its
 * author is judged. On a finding, a comment is hidden; an issue is labelled and closed as not planned; a
 * discussion is labelled and closed as outdated. Then it reads the thread and posts the one reply, and writes
 * the class and the URL to the job summary. Each of those can be undone; it never locks, deletes or edits
 * anything, and never blocks anyone. A call that fails is named in the summary and fails the run.
 */
async function guard({ github, context, core }) {
  const subject = guardSubject(context)
  if (subject === null) {
    core.info('comment guard: this event carries nothing to judge')
    return
  }
  if (!guardJudged(subject)) {
    core.info('comment guard: the author is not judged')
    return
  }
  const { owner, repo } = context.repo
  const findings = guardFindings(subject, owner)
  if (findings.length === 0) {
    core.info('comment guard: nothing flagged')
    return
  }
  const steps = []
  let failed = false
  const step = async (name, act) => {
    try {
      const said = await act()
      steps.push(name + ': ' + (typeof said === 'string' ? said : 'done'))
    } catch (error) {
      steps.push(name + ': failed: ' + guardWhy(error, subject))
      failed = true
    }
  }
  let own = null
  const readThread = () => step('read the thread', async () => {
    own = await guardThread(github, owner, repo, subject)
    return own.length + ' replies from the guard there'
  })
  // On a pull request's conversation, the comment is hidden and replied to, and nothing else: the pull request
  // itself is never labelled, closed, edited or reviewed (guardSubject never makes it a subject).
  if (subject.kind === 'issue-comment' || subject.kind === 'discussion-comment') {
    await readThread()
    await step('hide the comment', () => github.graphql(GUARD_MINIMIZE, { id: subject.nodeId }))
  } else if (subject.kind === 'issue') {
    await step('label the issue', async () => {
      await guardLabel(github, owner, repo)
      await github.rest.issues.addLabels({ owner, repo, issue_number: subject.issueNumber, labels: [GUARD_LABEL.name] })
    })
    await step('close the issue as not planned', () => github.rest.issues.update({ owner, repo, issue_number: subject.issueNumber, state: 'closed', state_reason: 'not_planned' }))
    await readThread()
  } else {
    await step('label the discussion', async () => {
      const label = await guardLabel(github, owner, repo)
      await github.graphql(GUARD_ADD_LABELS, { id: subject.discussionId, labels: [label.node_id] })
    })
    await step('close the discussion as outdated', () => github.graphql(GUARD_CLOSE_DISCUSSION, { id: subject.discussionId }))
    await readThread()
  }
  await step('reply', () => guardReply(github, owner, repo, subject, findings, own))
  const classes = [...new Set(findings.map(found => found.class))].join(', ')
  const rules = findings.map(found => found.rule).join(', ')
  await core.summary
    .addHeading('Comment guard', 2)
    .addRaw('Flagged ' + guardEscape(subject.kind) + ' (' + guardEscape(classes) + '; rules: ' + guardEscape(rules) + '): ' + guardEscape(guardUrl(subject)), true)
    .addList(steps.map(guardEscape))
    .write()
  if (failed) core.setFailed('comment guard: a step failed; the job summary names it')
}

/** The dry run: judges `inputs.text` from the dispatch's payload, writes the findings to the job summary, acts on nothing. */
async function guardDryRun({ context, core }) {
  const text = guardString(context.payload?.inputs?.text)
  const findings = judge(text, { owner: context.repo.owner })
  const said = findings.length === 0 ? 'Nothing flagged.' : 'Flagged: ' + [...new Set(findings.map(found => found.class))].join(', ') + '.'
  await core.summary
    .addHeading('Comment guard: dry run', 2)
    .addRaw(guardEscape(said), true)
    .addList(findings.map(found => guardEscape(found.class + ': ' + found.rule)))
    .write()
}
// comment-guard: inline end

export {
  GUARD_ARCHIVES,
  GUARD_FILE_HOSTS,
  GUARD_LABEL,
  GUARD_LURE,
  GUARD_MARKER,
  GUARD_NOTIFY,
  GUARD_PROGRAMS,
  GUARD_REPLY_CAP,
  GUARD_RUN,
  GUARD_SKIPPED_BOTS,
  GUARD_TRUSTED,
  guard,
  guardDryRun,
  guardJudged,
  guardPrepare,
  guardReplyBody,
  guardSubject,
  judge,
}
