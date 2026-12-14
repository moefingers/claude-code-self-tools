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

/** Text past this many characters is not read (GitHub keeps a body to 65,536). */
const GUARD_MAX_TEXT = 131072
/** A unit (a line, and the lines an open bracket at its end carries on) is cut at this many characters. */
const GUARD_MAX_UNIT = 20000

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
const GUARD_INLINE_TAGS = /<\/?(?:a|abbr|b|big|cite|code|del|dfn|em|font|i|ins|kbd|mark|q|s|samp|small|span|strike|strong|sub|sup|tt|u|var|wbr)(?:\s[^<>\n]{0,300})?\/?>/gi
/** Block HTML: read as a line break. */
const GUARD_BLOCK_TAGS = /<\/?(?:address|article|aside|blockquote|br|caption|center|dd|details|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|img|li|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?:\s[^<>\n]{0,300})?\/?>/gi

/**
 * Claude Code's own install commands, exactly as its documentation gives them, read as no command: a reader who
 * quotes the installer in a report isn't hidden. Only the exact command goes; the rest of its line is judged.
 */
const GUARD_KNOWN_INSTALLS = [
  /\birm\s{1,3}https:\/\/claude\.ai\/install\.ps1\s{0,3}\|\s{0,3}iex\b/gi,
  /&\s{0,3}\(\s{0,3}\[scriptblock\]::create\(\s{0,3}\(\s{0,3}irm\s{1,3}https:\/\/claude\.ai\/install\.ps1\s{0,3}\)\s{0,3}\)\s{0,3}\)(?:\s{1,3}(?:stable|latest|\d{1,4}\.\d{1,4}\.\d{1,6})\b)?/gi,
  /\bcurl\s{1,3}-fssl\s{1,3}https:\/\/claude\.ai\/install\.sh\s{0,3}\|\s{0,3}bash\b(?:\s{1,3}-s\s{1,3}(?:stable|latest|\d{1,4}\.\d{1,4}\.\d{1,6})\b)?/gi,
  /\bcurl\s{1,3}-fssl\s{1,3}https:\/\/claude\.ai\/install\.cmd\s{1,3}-o\s{1,3}install\.cmd\s{0,3}&&\s{0,3}install\.cmd(?:\s{1,3}(?:stable|latest|\d{1,4}\.\d{1,4}\.\d{1,6}))?\s{0,3}&&\s{0,3}del\s{1,3}install\.cmd\b/gi,
]
/** The files those commands fetch: a link to one is no lure. */
const GUARD_KNOWN_FILES = ['claude.ai/install.ps1', 'claude.ai/install.sh', 'claude.ai/install.cmd']

/** A link: a URL with its scheme, or one GitHub links from `www.`. */
const GUARD_URL = /\b(?:https?:\/\/|www\.)[^\s<>"'`\])}|\\]{1,2000}/gi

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
const GUARD_ASSIGN = /^\s{0,3}(?:\$\{?|export\s{1,3}|local\s{1,3}|set\s{1,3})?([a-z_][a-z0-9_]{0,60})\}?\s{0,3}=(?!=)/

// POSIX shells.
const GUARD_SH_FETCH = /\b(?:curl|wget|finger)(?:\.exe)?\b/
/** What starts a pipeline whose download a later command may run. */
const GUARD_PIPE_FETCH_ALL = /\b(?:curl|wget|finger|irm|iwr|invoke-restmethod|invoke-webrequest)(?:\.exe)?\b/g
/** A shell, `source` or `.` reading a process substitution of a fetch: `bash <(curl ...)`. */
const GUARD_PROCESS_SUB = /(?:^|[\s;&|(])(?:sh|bash|zsh|dash|ksh|ash|source|\.|python[0-9.]{0,4}|perl|ruby|node|php)\s{1,4}(?:-[a-z-]{1,20}\s{1,4}){0,4}<\(\s{0,3}(?:sudo\s{1,3})?(?:curl|wget)\b/
/** A command substitution of a fetch, run: `sh -c "$(curl ...)"`, `eval "$(curl ...)"`, eval of a backtick fetch. */
const GUARD_COMMAND_SUB = [
  /\b(?:eval|exec|source|(?:sh|bash|zsh|dash|ksh|fish|ash)\s{1,4}(?:-[a-z]{1,10}\s{1,4}){0,3}-[a-z]{0,5}c|python[0-9.]{0,4}\s{1,4}-c|perl\s{1,4}-e|ruby\s{1,4}-e|node\s{1,4}-e)\s{0,4}["']?\s{0,3}\$\(\s{0,3}(?:sudo\s{1,3})?(?:curl|wget)\b/,
  /\beval\s{1,4}["']?\s{0,3}(?:curl|wget)\b/,
]
/** What runs a variable's text: eval, `sh -c`, a pipe into a shell, a here-string, `source` or `.` as a command. */
const GUARD_SH_RUN = /\beval\b|\b(?:sh|bash|zsh|dash|ksh)\s{1,3}-[a-z]{0,4}c\b|\|\s{0,3}(?:sudo\s{1,3})?(?:sh|bash|zsh|dash|ksh|python[0-9.]{0,4}|perl|ruby|node)\b|<<<|(?:^|[;&|]\s{0,3})\s{0,3}(?:source|\.)\s{1,3}\S/

// A download to a file, and running what it wrote.
const GUARD_TO_FILE_TEXT = '\\bwget(?:\\.exe)?\\b(?![^;&|\\n]{0,600}?\\s-[a-z]{0,6}o\\s{0,2}-(?:\\s|$))|\\b(?:curl|iwr|irm|invoke-webrequest|invoke-restmethod)(?:\\.exe)?\\b[^;&|\\n]{0,600}?(?:\\s(?:-[a-z]{0,6}o|--output|-outfile|-outf|--output-document|--remote-name|-od)(?=[\\s=:\'"]|$)|\\s>{1,2}\\s{0,3}[^\\s&>])|\\b(?:downloadfile|downloadfileasync|start-bitstransfer)\\b'
const GUARD_TO_FILE = new RegExp(GUARD_TO_FILE_TEXT)
const GUARD_TO_FILE_ALL = new RegExp(GUARD_TO_FILE_TEXT, 'g')
/** After a separator, something that runs a program or a script. */
const GUARD_RUN_AFTER = /(?:;|&&|\|\|)\s{0,3}(?:sudo\s{1,3})?(?:(?:sh|bash|zsh|dash|start-process|saps|start|invoke-item|ii|msiexec|cmd|python[0-9.]{0,4}|node|perl|ruby|pwsh|powershell|wscript|cscript|mshta|rundll32|regsvr32|explorer|xdg-open)(?:\.exe)?\b|chmod\b[^;&|\n]{0,40}?(?:\+[rw]{0,2}x|\b[0-7]?[157][0-7]{2}\b)|&\s{0,3}["'$.\\/a-z%]|\.{1,2}[\\/]|%[a-z_]{1,30}%[\\/])/
/** A statement that starts by running something. */
const GUARD_RUN_START = /^\s{0,3}(?:sudo\s{1,3})?(?:(?:sh|bash|zsh|dash|python[0-9.]{0,4}|node|perl|ruby|pwsh|powershell|chmod|start-process|saps|start|invoke-item|ii|msiexec|cmd|wscript|cscript|mshta|rundll32|regsvr32)(?:\.exe)?\b|&\s{0,3}|\.{1,2}[\\/]|%[a-z_]{1,30}%[\\/])/
/** The name a download writes: the value of an output option, or what its output is redirected to. */
const GUARD_OUTPUT_NAME = /(?:(?:\s-[a-z]{0,6}o|--output|-outfile|-outf|--output-document|-destination|-outputpath)\s{1,3}|\s>{1,2}\s{0,3})["']?([^\s"';&|,)>]{1,300})/g

/** One-line programs that fetch and run what they fetched: [the interpreter's inline form, what runs, what fetches]. */
const GUARD_ONE_LINERS = [
  [/\b(?:python[0-9.]{0,4}|py|pypy[0-9]{0,2})(?:\.exe)?\s{1,3}(?:-[a-z]{1,3}\s{1,3}){0,3}-[a-z]{0,3}c\s/, /\b(?:exec|eval|compile|os\.system|os\.popen|subprocess|pty\.spawn)\b|__import__\s{0,2}\(\s{0,2}["'](?:os|subprocess)/, /\b(?:urlopen|urllib|urllib3|urlretrieve|requests\.get|requests\.post|httpx|http\.client|pycurl)\b/],
  [/\b(?:node|nodejs|deno|bun)(?:\.exe)?\s{1,3}(?:-[a-z-]{1,20}\s{1,3}){0,3}(?:-e|-p|--eval|--print|eval)\s/, /\b(?:eval|function|exec|execsync|spawn|spawnsync|child_process)\b|\bvm\.run|\bimport\s{0,2}\(/, /\bfetch\s{0,2}\(|\bhttps?\.(?:get|request)\b|\b(?:axios|got|undici|xmlhttprequest)\b|\bimport\s{0,2}\(\s{0,2}["']https?:|require\(\s{0,2}["']https?["']/],
  [/\bperl(?:\.exe)?\b[^\n]{0,200}?\s-[a-z]{0,4}e\b/, /\b(?:eval|system|exec)\b/, /\blwp\b|lwp::|http::tiny|\bgetstore\b|\bgetprint\b|\bget\s{0,2}\(?\s{0,2}["']https?:|io::socket/],
  [/\bruby(?:\.exe)?\b[^\n]{0,200}?\s-[a-z]{0,4}e\b/, /\b(?:eval|system|exec|instance_eval|spawn)\b/, /open-uri|net::http|uri\.open|\bopen\s{0,2}\(\s{0,2}["']https?:/],
  [/\bphp(?:\.exe)?\b[^\n]{0,200}?\s-r\b/, /\b(?:eval|system|exec|passthru|shell_exec|popen|proc_open|include|require)\b/, /file_get_contents|curl_exec|fopen\s{0,2}\(\s{0,2}["']https?|["']https?:\/\//],
]
/** Deno runs a URL itself. */
const GUARD_DENO_URL = /\bdeno\s{1,3}(?:run|install|eval)\b[^\n]{0,300}?https?:\/\//
/** Windows' own programs that fetch and run, or fetch: mshta, regsvr32, rundll32, certutil, bitsadmin, msiexec, the script hosts. */
const GUARD_LOLBINS = [
  /\bmshta(?:\.exe)?\b[^\n]{0,300}?(?:https?:|ftp:|javascript:|vbscript:|\\\\[a-z0-9])/,
  /\bregsvr32(?:\.exe)?\b[^\n]{0,300}?[/-]i:\s{0,3}["']?(?:https?:|ftp:|\\\\[a-z0-9])/,
  /\brundll32(?:\.exe)?\b[^\n]{0,400}?(?:https?:|javascript:|vbscript:|script:|\\\\[a-z0-9])/,
  /\bcertutil(?:\.exe)?\b[^\n]{0,300}?[/-](?:urlcache|verifyctl)\b/,
  /\bbitsadmin(?:\.exe)?\b[^\n]{0,300}?[/-](?:transfer|addfile)\b/,
  /\bmsiexec(?:\.exe)?\b[^\n]{0,300}?(?:https?:|\\\\[a-z0-9])/,
  /\b(?:wscript|cscript)(?:\.exe)?\b[^\n]{0,300}?(?:https?:|\\\\[a-z0-9])/,
]
/** PowerShell's encoded command, by any prefix of -EncodedCommand PowerShell takes, and its base64. */
const GUARD_ENCODED = /(\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]{0,400}?\s[-/](?:e|ec|en|enc|enco|encod|encode|encoded|encodedc|encodedco|encodedcom|encodedcomm|encodedcomma|encodedcomman|encodedcommand)\s{1,3}["']?)([a-z0-9+/]{8,}={0,2})/gi
/** A base64 literal handed to FromBase64String. */
const GUARD_FROM_BASE64 = /(frombase64string\s{0,3}\(\s{0,3}["'])([a-z0-9+/]{12,}={0,2})(?=["'])/gi
/** Any other run of base64 long enough to hold a command (kept in a variable, or piped to `base64 -d`). */
const GUARD_BASE64_RUN = /(?<![a-z0-9+/=])([a-z0-9+/]{40,}={0,2})(?![a-z0-9+/=])/gi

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
/** Hosts where the repository owner's own namespace is the owner's: a link there is never a lure. */
const GUARD_OWNER_HOSTS = ['github.com', 'www.github.com', 'raw.githubusercontent.com', 'codeload.github.com']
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
  /\b(?:with|using|use)\s{1,3}(?:the\s{1,3})?(?:password|pass|pwd|pw|passcode)\b/,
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
 * Markdown and HTML read as a reader copies them: HTML comments and inline tags dropped, block tags as breaks,
 * code fence lines dropped, a line ending in a continuation (a backtick, a backslash, cmd's caret, a pipe, `&&`)
 * joined to the next, then every backtick dropped (inline code, and PowerShell's escape), `\|` as `|`, and runs
 * of spaces as one.
 */
function guardMarkup(text) {
  let out = guardDropComments(text).replace(GUARD_INLINE_TAGS, '').replace(GUARD_BLOCK_TAGS, '\n')
  const joined = []
  for (const line of out.split('\n')) {
    const kept = /^\s{0,3}(?:`{3,}|~{3,})/.test(line) ? '' : line
    const last = joined.length - 1
    const prev = last >= 0 ? joined[last] : ''
    if (last >= 0 && prev.length < GUARD_MAX_UNIT && /\s[`\\^]\s{0,10}$/.test(prev)) joined[last] = prev.replace(/[`\\^]\s{0,10}$/, ' ') + kept
    else if (last >= 0 && prev.length < GUARD_MAX_UNIT && !/^\s{0,3}\|/.test(prev) && /(?:\||&&)\s{0,10}$/.test(prev)) joined[last] = prev + ' ' + kept
    else joined.push(kept)
  }
  out = joined.join('\n').split('`').join('').split('\\|').join('|')
  return out.replace(/[ \t]{2,}/g, ' ')
}

/** The links in the text: each one's host and path, lowercase, the path's escapes decoded. */
function guardLinks(text) {
  const links = []
  for (const m of text.matchAll(GUARD_URL)) {
    if (links.length >= 500) break
    let rest = m[0].replace(/[.,;:!?*_~]+$/, '').replace(/^https?:\/\//i, '')
    const cut = rest.search(/[/?#]/)
    const host = (cut === -1 ? rest : rest.slice(0, cut)).toLowerCase().replace(/^[^@]*@/, '').replace(/:\d{0,5}$/, '').replace(/\.$/, '')
    let path = cut === -1 ? '' : rest.slice(cut)
    const end = path.search(/[?#]/)
    if (end !== -1) path = path.slice(0, end)
    try {
      path = decodeURIComponent(path)
    } catch {
      // A path that isn't valid percent-encoding is read as written.
    }
    links.push({ host, path: path.toLowerCase() })
  }
  return links
}

/** The text a reader sees, before any reading of PowerShell, and its links. */
function guardPrepare(text) {
  let cased = text.length > GUARD_MAX_TEXT ? text.slice(0, GUARD_MAX_TEXT) : text
  cased = guardMapChars(guardEntities(cased.split('\r\n').join('\n')).normalize('NFKC'))
  const links = guardLinks(cased)
  let read = guardMarkup(cased)
  for (const known of GUARD_KNOWN_INSTALLS) read = read.replace(known, ' ')
  return { cased: read, links }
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
  const cut = data.length > 16384 ? data.slice(0, 16384) : data
  const bytes = Buffer.from(cut, 'base64')
  for (const encoding of encodings) {
    const text = bytes.toString(encoding)
    if (guardPrintable(text)) return text.replace(/[\r\n]+/g, ' ; ')
  }
  return null
}

/** PowerShell's encoded commands, FromBase64String literals and any other long run of base64, decoded in place. */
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
    .replace(/\[char\[\]\]\s{0,3}@?\(\s{0,3}((?:(?:0x[0-9a-f]{1,6}|\d{1,7})\s{0,3},\s{0,3}){0,400}(?:0x[0-9a-f]{1,6}|\d{1,7}))\s{0,3}\)/gi, (whole, list) => {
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
  for (let n = 0; n < 50; n += 1) {
    skip()
    const quote = line[i]
    if (quote !== "'" && quote !== '"') break
    const close = line.indexOf(quote, i + 1)
    if (close === -1 || close - i > 400) break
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

/** PowerShell's format operator on quoted literals, `("{0}{1}" -f 'a','b')`, as the literal it makes. */
function guardFormat(line) {
  let out = ''
  let last = 0
  for (const m of line.matchAll(/(["'])([^"'\n]{0,400})\1\s{0,3}-f\s{0,3}/gi)) {
    if (m.index < last) continue
    const [args, end] = guardLiterals(line, m.index + m[0].length)
    if (args.length === 0) continue
    const made = m[2].replace(/\{(\d{1,2})(?:,[^{}]{0,10})?(?::[^{}]{0,20})?\}/g, (whole, n) => args[Number(n)] ?? whole)
    out += line.slice(last, m.index) + guardQuoted(made)
    last = end
  }
  return out + line.slice(last)
}

/** `text` with every `from` replaced by `to`, letters compared as case-insensitively as PowerShell's -replace. */
function guardReplaceAll(text, from, to, caseless) {
  const hay = caseless ? text.toLowerCase() : text
  const needle = caseless ? from.toLowerCase() : from
  let out = ''
  let at = 0
  for (let n = 0; n < 1000; n += 1) {
    const found = hay.indexOf(needle, at)
    if (found === -1) break
    out += text.slice(at, found) + to
    at = found + needle.length
  }
  return out + text.slice(at)
}

/** `'a'.Replace('x','y')` and `'a' -replace 'x','y'` on quoted literals, as the literal they make. */
function guardReplaceCalls(line) {
  return line
    .replace(/(["'])([^"'\n]{0,400})\1(\s{0,3}\)?)\s{0,3}\.replace\(\s{0,3}(["'])([^"'\n]{0,100})\4\s{0,3},\s{0,3}(["'])([^"'\n]{0,100})\6\s{0,3}\)/gi, (whole, q, text, close, q2, from, q3, to) => (from === '' ? whole : guardQuoted(guardReplaceAll(text, from, to, false)) + close))
    .replace(/(["'])([^"'\n]{0,400})\1\s{0,3}-[ci]?replace\s{0,3}\(?\s{0,3}(["'])([^"'\n]{0,100})\3\s{0,3},\s{0,3}(["'])([^"'\n]{0,100})\5\s{0,3}\)?/gi, (whole, q, text, q2, from, q3, to) => (from === '' ? whole : guardQuoted(guardReplaceAll(text, from, to, true))))
}

/** Quoted literals joined by `+`, as one. */
function guardConcat(line) {
  return line.replace(/(["'])\s{0,3}\+\s{0,3}(["'])/g, '')
}

/** A bracketed list of quoted literals that is joined (`-join`, `::Join`, or single characters), as one literal. */
function guardJoinLists(line) {
  return line.replace(/\(((?:\s{0,3}(["'])[^"'\n]{0,50}\2\s{0,3},){1,200}\s{0,3}(["'])[^"'\n]{0,50}\3\s{0,3})\)/g, (whole, inner, q1, q2, offset, all) => {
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
      let out = raw.length > GUARD_MAX_UNIT ? raw.slice(0, GUARD_MAX_UNIT) : raw
      out = out
        .replace(/(?<=[a-z0-9])\^(?=[a-z0-9])/gi, '')
        .replace(/(?<=[a-z])\\(?=[a-z])/gi, '')
        .replace(/(?<=[a-z])(["'])([a-z]{0,20})\1/gi, '$2')
        .replace(/(?<![a-z])(["'])([a-z]{1,20})\1(?=[a-z])/gi, '$2')
      for (let round = 0; round < 4; round += 1) {
        const before = out
        out = guardJoinLists(guardConcat(guardReplaceCalls(guardFormat(guardCharCodes(guardBase64(out))))))
        if (out.length > GUARD_MAX_UNIT) out = out.slice(0, GUARD_MAX_UNIT)
        if (out === before) break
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
 * The units of a view: each line, and a line ending in an open parenthesis with the lines that close it (at
 * most 30). Only a parenthesis carries a line on: a JSON object or list pasted over many lines stays line by line.
 */
function guardUnits(view) {
  const units = []
  let current = null
  let depth = 0
  let carried = 0
  for (const raw of view.split('\n')) {
    const line = raw.length > GUARD_MAX_UNIT ? raw.slice(0, GUARD_MAX_UNIT) : raw
    if (current === null) {
      depth = guardDepth(line)
      if (depth > 0 && /\(\s{0,10}$/.test(line)) {
        current = line
        carried = 1
      } else if (line.trim() !== '') units.push(line)
      continue
    }
    current += ' ' + line
    depth += guardDepth(line)
    carried += 1
    if (depth <= 0 || carried >= 30 || current.length >= GUARD_MAX_UNIT) {
      units.push(current)
      current = null
    }
  }
  if (current !== null) units.push(current)
  return units
}

/** True when a pipeline's next command runs what it reads (a shell, an interpreter, iex), not a file or a module. */
function guardRunsInput(part) {
  const words = part.trim().split(/\s+/).slice(0, 24).map(word => word.replace(/^["']+|["']+$/g, ''))
  let i = 0
  if (words[i] === 'sudo') {
    i += 1
    while (i < words.length && words[i].startsWith('-')) i += /^-[ugcrth]$/.test(words[i]) ? 2 : 1
  }
  if (words[i] === 'env') {
    i += 1
    while (i < words.length && (words[i].includes('=') || words[i].startsWith('-'))) i += 1
  }
  const name = (words[i] ?? '').replace(/^.*[\\/]/, '').replace(/\.exe$/, '')
  const args = words.slice(i + 1)
  if (/^(?:iex|invoke-expression|cmd)$/.test(name)) return true
  if (/^(?:pwsh|powershell)$/.test(name)) {
    if (args.some(arg => /^-(?:f|fi|fil|file)$/.test(arg))) return false
    const at = args.findIndex(arg => /^-(?:c|co|com|comm|comma|comman|command)$/.test(arg))
    return at === -1 || args[at + 1] === '-'
  }
  const reads = inline => {
    for (const arg of args) {
      if (arg === '--' || arg === '-' || arg === '-s') return true
      if (inline.test(arg)) return false
      if (arg.startsWith('-')) continue
      return false
    }
    return true
  }
  if (/^(?:sh|bash|zsh|dash|ksh|fish|ash|mksh)$/.test(name)) return reads(/^-[a-z]*c[a-z]*$/)
  if (/^(?:python[0-9.]{0,4}|py|pypy[0-9]{0,2}|node|nodejs|perl|ruby|php)$/.test(name)) return reads(/^-(?:m|c|e|r|p|-eval|-print)$/)
  if (/^(?:deno|bun)$/.test(name)) return (args[0] === 'run' ? args.slice(1) : args).includes('-')
  return false
}

/** A fetch piped, within its pipeline, into something that runs what it reads. */
function guardPipes(unit) {
  let count = 0
  for (const m of unit.matchAll(GUARD_PIPE_FETCH_ALL)) {
    if ((count += 1) > 100) break
    let rest = unit.slice(m.index, m.index + 3000)
    const stop = rest.search(/;|&&|\|\|/)
    if (stop !== -1) rest = rest.slice(0, stop)
    if (rest.split('|').slice(1, 6).some(guardRunsInput)) return true
  }
  return false
}

/** A download to a file followed, in the same line, by running something. */
function guardFileRun(unit) {
  let count = 0
  for (const m of unit.matchAll(GUARD_TO_FILE_ALL)) {
    if ((count += 1) > 50) break
    const from = m.index + m[0].length
    if (GUARD_RUN_AFTER.test(unit.slice(from, from + 2000))) return true
  }
  return false
}

/** The names of the files a download writes: its output option's value, and its URL's last part. */
function guardFileNames(unit) {
  const names = []
  for (const m of unit.matchAll(GUARD_OUTPUT_NAME)) if (names.length < 20) names.push(m[1])
  for (const m of unit.matchAll(/https?:\/\/[^\s"';&|,)]{1,2000}/g)) if (names.length < 20) names.push(m[0].split(/[?#]/)[0])
  return names.map(name => name.replace(/^.*[\\/]/, '')).filter(name => name.length >= 3 && /[a-z0-9]/.test(name))
}

/** The download-and-run rules one unit meets, by name. */
function guardUnitRules(unit) {
  const rules = []
  const psFetch = GUARD_PS_FETCH.test(unit) || (GUARD_PS_WILDCARD.test(unit) && GUARD_HOSTISH.test(unit))
  const shFetch = GUARD_SH_FETCH.test(unit)
  if (psFetch && GUARD_PS_EXEC.test(unit)) rules.push('powershell-fetch-exec')
  if (psFetch && GUARD_PS_CALL.test(unit)) rules.push('powershell-fetch-call')
  if ((psFetch || shFetch) && guardPipes(unit)) rules.push('pipe-to-shell')
  if (shFetch && GUARD_PROCESS_SUB.test(unit)) rules.push('process-substitution')
  if (shFetch && GUARD_COMMAND_SUB.some(re => re.test(unit))) rules.push('command-substitution')
  if ((psFetch || shFetch) && guardFileRun(unit)) rules.push('fetch-to-file-run')
  if (GUARD_DENO_URL.test(unit) || GUARD_ONE_LINERS.some(([head, runs, fetches]) => head.test(unit) && runs.test(unit) && fetches.test(unit))) rules.push('interpreter-one-liner')
  if (GUARD_LOLBINS.some(re => re.test(unit))) rules.push('windows-program')
  return rules
}

/** The download-and-run rules a view's units meet together: an alias of iex, a fetched variable run, a downloaded file run. */
function guardFlowRules(units) {
  const rules = []
  const aliases = new Set()
  const fetched = new Set()
  const files = new Set()
  let fileRun = false
  for (const unit of units) {
    for (const m of unit.matchAll(GUARD_ALIAS)) if (aliases.size < 20) aliases.add(m[1])
    for (const statement of unit.split(';').slice(0, 50)) {
      const m = GUARD_ASSIGN.exec(statement)
      if (m !== null && fetched.size < 50 && (GUARD_PS_FETCH.test(statement) || GUARD_SH_FETCH.test(statement))) fetched.add(m[1])
    }
    if (!fileRun && files.size > 0 && GUARD_RUN_START.test(unit)) for (const name of files) if (unit.includes(name)) fileRun = true
    if (GUARD_TO_FILE.test(unit)) for (const name of guardFileNames(unit)) if (files.size < 50) files.add(name)
  }
  if (aliases.size > 0) {
    const called = new RegExp('(?:^|[\\s;|(&.])(?:' + [...aliases].join('|') + ')(?=$|[\\s;|)(])')
    if (units.some(unit => (GUARD_PS_FETCH.test(unit) || GUARD_SH_FETCH.test(unit)) && called.test(unit))) rules.push('powershell-fetch-exec')
  }
  if (fetched.size > 0) {
    const used = new RegExp('\\$\\{?(?:' + [...fetched].join('|') + ')\\b')
    if (units.some(unit => used.test(unit) && (GUARD_PS_EXEC.test(unit) || GUARD_PS_CALL.test(unit) || GUARD_SH_RUN.test(unit)))) rules.push('fetched-variable')
  }
  if (fileRun) rules.push('fetch-to-file-run')
  return rules
}

/** What a link is, as a download: null, or its kind and whether it is a program. */
function guardDownload(link, owner, fileHosts) {
  const { host, path } = link
  const parts = path.split('/').filter(part => part !== '')
  const onGithub = host === 'github.com' || host === 'www.github.com'
  if (owner !== '' && GUARD_OWNER_HOSTS.includes(host) && parts[0] === owner) return null
  if (GUARD_KNOWN_FILES.includes(host + path)) return null
  const last = parts.length > 0 ? parts[parts.length - 1] : ''
  const dot = last.lastIndexOf('.')
  const program = dot !== -1 && GUARD_PROGRAMS.includes(last.slice(dot + 1))
  const archive = dot !== -1 && GUARD_ARCHIVES.includes(last.slice(dot + 1))
  if (onGithub && parts[0] === 'user-attachments' && parts[1] === 'files') return { kind: 'attachment', program }
  if (onGithub && parts.length >= 4 && parts[2] === 'files' && /^\d+$/.test(parts[3])) return { kind: 'attachment', program }
  if (fileHosts.some(file => host === file || host.endsWith('.' + file))) return { kind: 'file-host', program }
  if ((onGithub || host === 'gitlab.com') && GUARD_PAGES.includes(parts[2])) return null
  if (program) return { kind: 'program', program }
  if (archive) return { kind: 'archive', program }
  return null
}

/**
 * Judges a text: the findings, each `{ class, rule }`, with no text from it; none when nothing is flagged.
 * `options.owner` is the repository's owner: a link into the owner's own namespace on GitHub is never a lure.
 * `options.fileHosts` replaces the list of file hosts (tests use it to name a reserved host).
 */
function judge(text, options = {}) {
  const findings = []
  const add = (cls, rule) => {
    if (!findings.some(found => found.class === cls && found.rule === rule)) findings.push({ class: cls, rule })
  }
  const owner = typeof options.owner === 'string' ? options.owner.toLowerCase() : ''
  const fileHosts = Array.isArray(options.fileHosts) ? options.fileHosts.map(host => String(host).toLowerCase()) : GUARD_FILE_HOSTS
  const { cased, links } = guardPrepare(typeof text === 'string' ? text : '')
  const plain = cased.toLowerCase()
  const views = [plain]
  if (plain.includes('*')) views.push(plain.split('*').join(''))
  const decoded = guardDeobfuscate(cased).toLowerCase()
  if (decoded !== plain) views.push(decoded)
  const allUnits = []
  for (const view of views) {
    const units = guardUnits(view)
    allUnits.push(...units)
    for (const unit of units) for (const rule of guardUnitRules(unit)) add(GUARD_RUN, rule)
    for (const rule of guardFlowRules(units)) add(GUARD_RUN, rule)
  }
  if (decoded !== plain && findings.length > 0 && guardUnits(decoded).some(unit => /frombase64string|\s[-/](?:e|ec|en|enc[a-z]{0,11})\s/.test(unit) && guardUnitRules(unit).length > 0)) add(GUARD_RUN, 'encoded-command')
  const lureText = plain.replace(GUARD_URL, ' link ')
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
const GUARD_LABEL = { name: 'suspected-malware', color: 'b60205', description: 'Closed or locked by the comment guard: it asked readers to download and run code' }
/** At most this many replies on one thread; past it, the job summary alone records what was hidden. */
const GUARD_REPLY_CAP = 3
/** The logins the guard's own replies come from: REST names the Actions bot with [bot], GraphQL without. */
const GUARD_SELF = ['github-actions[bot]', 'github-actions']

const GUARD_MINIMIZE = 'mutation($id: ID!) { minimizeComment(input: { subjectId: $id, classifier: SPAM }) { minimizedComment { isMinimized } } }'
const GUARD_LOCK = 'mutation($id: ID!) { lockLockable(input: { lockableId: $id, lockReason: SPAM }) { lockedRecord { locked } } }'
const GUARD_ADD_LABELS = 'mutation($id: ID!, $labels: [ID!]!) { addLabelsToLabelable(input: { labelableId: $id, labelIds: $labels }) { clientMutationId } }'
const GUARD_DISCUSSION_REPLY = 'mutation($id: ID!, $body: String!) { addDiscussionComment(input: { discussionId: $id, body: $body }) { comment { id } } }'
const GUARD_DISCUSSION_COMMENTS = 'query($owner: String!, $repo: String!, $number: Int!, $after: String) { repository(owner: $owner, name: $repo) { discussion(number: $number) { comments(first: 100, after: $after) { nodes { body author { login __typename } } pageInfo { hasNextPage endCursor } } } } }'

/** A string from the payload, or ''. */
function guardString(value) {
  return typeof value === 'string' ? value : ''
}

/** What an event asks the guard to judge: the subject, or null for an event or an action it doesn't judge. */
function guardSubject(context) {
  const p = context.payload ?? {}
  const action = p.action
  const comment = p.comment ?? null
  if (context.eventName === 'issue_comment' && (action === 'created' || action === 'edited') && comment !== null && p.issue) {
    return { kind: 'issue-comment', nodeId: comment.node_id, url: comment.html_url, body: guardString(comment.body), title: '', association: comment.author_association, login: comment.user?.login, issueNumber: p.issue.number, pullRequest: Boolean(p.issue.pull_request) }
  }
  if (context.eventName === 'issues' && (action === 'opened' || action === 'edited') && p.issue) {
    return { kind: 'issue', nodeId: p.issue.node_id, url: p.issue.html_url, body: guardString(p.issue.body), title: guardString(p.issue.title), association: p.issue.author_association, login: p.issue.user?.login, issueNumber: p.issue.number, pullRequest: Boolean(p.issue.pull_request) }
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
    issue: 'This issue was closed and locked automatically because its text',
    discussion: 'This discussion was locked automatically because its text',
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
  const hint = subject.pullRequest && (error?.status === 403 || /not accessible/i.test(message)) ? ' (a pull request\'s conversation needs pull-requests: write, which this workflow is not given)' : ''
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

/** The bodies of the guard's own replies on the subject's thread. */
async function guardOwnReplies(github, owner, repo, subject) {
  const bodies = []
  if (subject.kind === 'issue' || subject.kind === 'issue-comment') {
    const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: subject.issueNumber, per_page: 100 })
    for (const c of comments) if (GUARD_SELF.includes(c.user?.login) && typeof c.body === 'string' && c.body.startsWith(GUARD_MARKER)) bodies.push(c.body)
    return bodies
  }
  let after = null
  for (let page = 0; page < 30; page += 1) {
    const data = await github.graphql(GUARD_DISCUSSION_COMMENTS, { owner, repo, number: subject.discussionNumber, after })
    const comments = data?.repository?.discussion?.comments
    for (const c of comments?.nodes ?? []) if (c?.author?.__typename === 'Bot' && GUARD_SELF.includes(c.author.login) && typeof c.body === 'string' && c.body.startsWith(GUARD_MARKER)) bodies.push(c.body)
    if (!comments?.pageInfo?.hasNextPage) break
    after = comments.pageInfo.endCursor
  }
  return bodies
}

/** Posts the one reply, unless the thread has one for this subject already, or has GUARD_REPLY_CAP. */
async function guardReply(github, owner, repo, subject, findings) {
  const own = await guardOwnReplies(github, owner, repo, subject)
  if (own.some(body => body.includes(guardSubjectMarker(subject)))) return 'already replied'
  if (own.length >= GUARD_REPLY_CAP) return 'not posted: the thread has ' + GUARD_REPLY_CAP + ' replies from the guard'
  const body = guardReplyBody(subject, findings)
  if (subject.kind === 'issue' || subject.kind === 'issue-comment') await github.rest.issues.createComment({ owner, repo, issue_number: subject.issueNumber, body })
  else await github.graphql(GUARD_DISCUSSION_REPLY, { id: subject.discussionId, body })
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
 * author is judged; on a finding hides the comment (or labels, closes and locks the issue, or labels and locks
 * the discussion), posts the one reply, and writes the class and the URL to the job summary. Never deletes
 * anything, never blocks anyone. A call that fails is named in the summary and fails the run.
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
  const step = async (name, act) => {
    try {
      const said = await act()
      steps.push(name + ': ' + (typeof said === 'string' ? said : 'done'))
      return true
    } catch (error) {
      steps.push(name + ': failed: ' + guardWhy(error, subject))
      return false
    }
  }
  let failed = false
  const record = ok => {
    if (!ok) failed = true
  }
  if (subject.kind === 'issue-comment' || subject.kind === 'discussion-comment') {
    record(await step('hide the comment', () => github.graphql(GUARD_MINIMIZE, { id: subject.nodeId })))
  } else if (subject.kind === 'issue') {
    record(await step('label the issue', async () => {
      await guardLabel(github, owner, repo)
      await github.rest.issues.addLabels({ owner, repo, issue_number: subject.issueNumber, labels: [GUARD_LABEL.name] })
    }))
    record(await step('close the issue as not planned', () => github.rest.issues.update({ owner, repo, issue_number: subject.issueNumber, state: 'closed', state_reason: 'not_planned' })))
    record(await step('lock the issue', () => github.rest.issues.lock({ owner, repo, issue_number: subject.issueNumber, lock_reason: 'spam' })))
  } else {
    record(await step('label the discussion', async () => {
      const label = await guardLabel(github, owner, repo)
      await github.graphql(GUARD_ADD_LABELS, { id: subject.discussionId, labels: [label.node_id] })
    }))
    record(await step('lock the discussion', () => github.graphql(GUARD_LOCK, { id: subject.discussionId })))
  }
  record(await step('reply', () => guardReply(github, owner, repo, subject, findings)))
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
