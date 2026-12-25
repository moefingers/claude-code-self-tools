#!/usr/bin/env node
// dev-run: runs one dev server for a Claude Code session on a shared Windows machine, in place of a
// `next dev` the session starts by hand. It starts the server only when enough memory is free,
// restarts it every few minutes on the same port, stops it when free memory runs low and waits to
// start again, stops it for good after a stretch without a request, and claims a heavy-slot slot
// for each start's first compile. One log and one status file per runner. See README.md.
//
//   node dev-run.mjs --name <label> --dir <folder> --port <n> [options] -- <command> [args...]
//
// Windows only. Node's standard library only.
import { execFile, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { freemem, homedir } from 'node:os'
import { basename, delimiter, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'

export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
export const MAX_RESTART_MIN = 10
export const MAX_IDLE_MIN = 24 * 60
export const MAX_FLOOR_GB = 256
export const SLOT_COMPILE_MS = 3 * 60_000
const METHODS = 'GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS'
// A request line as Next prints it: " GET /path 200 in 12ms".
export const HIT_RE = String.raw`^\s*(?:${METHODS})\s+\S+\s+\d{3}\s+in\b`
// The end of a first compile, read case-sensitively. Next 16 prints "○ Compiling / ..." and then,
// for the first compile, only the request line: " GET / 200 in 1.2s (compile: ..., render: ...)".
// So a 2xx request line, not a 3xx (a redirect, say from a proxy to /login, comes before any page has
// compiled). Older Next (webpack) also prints " ✓ Compiled / in 3.1s", matched at the line's start,
// other than middleware's (or proxy's, or instrumentation's), which come before the page's own. So
// neither a request for /compiled nor the app's own output saying "compiled" counts. Not "Ready":
// Next prints it once it listens, before it compiles anything.
export const COMPILED_RE = String.raw`^\s*(?:${METHODS})\s+\S+\s+2\d\d\s+in\b|^\s*(?:\S{1,2}\s+)?Compiled\b(?!\s+\/(?:middleware|proxy|instrumentation)\b)`
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g
const FULL_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/ // a drive-absolute or UNC path
const SYS = join(FULL_PATH.test(process.env.SystemRoot ?? '') ? process.env.SystemRoot : 'C:\\Windows', 'System32')
const NETSTAT = join(SYS, 'NETSTAT.EXE')
const POWERSHELL = join(SYS, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const EXIT_CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129, SIGBREAK: 149 }
const SLOT_MODES = ['compile', 'life', 'off']

export const USAGE = `usage: node dev-run.mjs --name <label> --dir <folder> --port <n> [options] -- <command> [args...]

  --name <label>            a-z, 0-9 and -, up to 40 characters; names the log and the status file
  --dir <folder>            the project folder the command runs in
  --port <n>                the port the command's server listens on (the command must use it)
  --restart-min <n>         restart the server every n minutes (default 10, at most 10)
  --idle-min <n>            stop for good after n minutes of server time without a request (default 20, at most ${MAX_IDLE_MIN})
  --floor-gb <n>            GiB of free memory to start or restart at (default 6, at most ${MAX_FLOOR_GB})
  --compile-floor-gb <n>    GiB free before each start's first compile (default 9, at most ${MAX_FLOOR_GB}); the larger floor applies
  --stop-gb <n>             stop the server under n GiB free, then wait for the floor again (default 4)
  --slot[=compile|life|off] claim a heavy-slot slot for each start's first compile (the default), for
                            each whole run, or not at all
  --slot-script <path>      the full path of heavy-slot.sh, a file by that name, reached through no link
                            (default: $HEAVY_SLOT_SCRIPT); with neither, only --slot=off runs
  --hit <regex>             an output line that counts as a request (default: " GET /path 200 in 12ms")
  --compiled <regex>        an output line that ends the first compile (default: a 2xx/3xx request
                            line, or a "Compiled" line other than middleware's)`

export class UsageError extends Error {}

const NUMBERS = { port: 'port', 'restart-min': 'restartMin', 'idle-min': 'idleMin', 'floor-gb': 'floorGb', 'compile-floor-gb': 'compileFloorGb', 'stop-gb': 'stopGb' }
// --stop-only <file> is for tests, and so not in USAGE: it confines every stop, the runner's and its
// guard's, to the processes the file lists (see readStopOnly). It can only narrow what is stopped, and
// the file is only read, never run, so it is the one undocumented option parseArgs accepts.
const STRINGS = { name: 'name', dir: 'dir', hit: 'hit', compiled: 'compiled', 'slot-script': 'slotScript', 'stop-only': 'stopOnly' }

export function parseArgs(argv, env = process.env) {
  const o = { restartMin: 10, idleMin: 20, floorGb: 6, compileFloorGb: 9, stopGb: 4, hit: HIT_RE, compiled: COMPILED_RE, slot: 'compile', slotScript: null, stopOnly: null }
  const sep = argv.indexOf('--')
  if (sep < 0 || sep === argv.length - 1) throw new UsageError('give the server command after --')
  ;[o.command, ...o.args] = argv.slice(sep + 1)
  const flags = argv.slice(0, sep)
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i].startsWith('--')) throw new UsageError(`unexpected ${flags[i]}`)
    let [key, value] = flags[i].slice(2).split(/=(.*)/s, 2)
    if (key === 'slot') {
      o.slot = value ?? 'compile'
      continue
    }
    // Own keys only: a name inherited from Object.prototype (constructor, __proto__) is no option.
    if (!Object.hasOwn(NUMBERS, key) && !Object.hasOwn(STRINGS, key)) throw new UsageError(`unknown option ${flags[i]}`)
    if (value === undefined) value = flags[++i]
    if (value === undefined) throw new UsageError(`--${key} needs a value`)
    if (Object.hasOwn(STRINGS, key)) o[STRINGS[key]] = value
    else if (value.trim() === '' || !Number.isFinite(Number(value))) throw new UsageError(`--${key} takes a number, not ${value}`)
    else o[NUMBERS[key]] = Number(value)
  }
  if (!NAME_RE.test(o.name ?? '')) throw new UsageError(`--name must match ${NAME_RE.source}`)
  if (!o.dir) throw new UsageError('--dir is required')
  o.dir = resolve(o.dir)
  if (o.stopOnly !== null) o.stopOnly = resolve(o.stopOnly)
  if (!statSync(o.dir, { throwIfNoEntry: false })?.isDirectory()) throw new UsageError(`--dir ${o.dir} is not a folder`)
  if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) throw new UsageError('--port must be a whole number from 1 to 65535')
  if (!(o.restartMin > 0 && o.restartMin <= MAX_RESTART_MIN)) throw new UsageError(`--restart-min must be over 0 and at most ${MAX_RESTART_MIN}`)
  if (!(o.idleMin > 0 && o.idleMin <= MAX_IDLE_MIN)) throw new UsageError(`--idle-min must be over 0 and at most ${MAX_IDLE_MIN}`)
  if (!(o.stopGb >= 0 && o.floorGb >= o.stopGb && o.compileFloorGb >= 0)) throw new UsageError('the floors must be 0 or more, and --floor-gb at least --stop-gb')
  for (const [flag, value] of [['--floor-gb', o.floorGb], ['--compile-floor-gb', o.compileFloorGb]])
    if (value > MAX_FLOOR_GB) throw new UsageError(`${flag} must be at most ${MAX_FLOOR_GB}`)
  for (const key of ['hit', 'compiled']) {
    try {
      new RegExp(o[key], 'i')
    } catch (e) {
      throw new UsageError(`--${key}: ${e.message}`)
    }
  }
  if (!SLOT_MODES.includes(o.slot)) throw new UsageError(`--slot takes ${SLOT_MODES.join(', ')}`)
  if (o.slot !== 'off') {
    // Only a script named by the caller runs: no folder is searched for one. With none named, a run
    // without a slot has to be asked for: it compiles outside the queue that guards the machine's memory.
    const named = o.slotScript !== null ? ['--slot-script', o.slotScript] : env.HEAVY_SLOT_SCRIPT ? ['HEAVY_SLOT_SCRIPT', env.HEAVY_SLOT_SCRIPT] : null
    if (named === null) throw new UsageError("no heavy-slot.sh named: pass --slot-script <its full path> (or set HEAVY_SLOT_SCRIPT), or pass --slot=off to run without a slot; dev-run doesn't search for one")
    o.slotScript = checkSlotScript(...named)
    o.bash = findBash(env)
    if (!o.bash) throw new UsageError('no Git Bash to run heavy-slot.sh: install Git for Windows, or pass --slot=off')
  }
  Object.assign(o, resolveCommand(o.command, o.args, o.dir, env))
  return o
}

/**
 * The program to spawn, as a full path, without a shell: an .exe as it is; a .cmd or .bat shim
 * through cmd.exe. A bare name is looked up on PATH only, as PowerShell does, never in --dir: so a
 * node.cmd or node.exe in the project can't stand in for node, and the spawn never searches its
 * working folder. A path is taken from --dir. Not found is refused.
 */
export function resolveCommand(command, args, cwd, env = process.env) {
  // Only PATHEXT names when none is given: npm's extensionless shim beside a .cmd is a shell script
  // Windows can't run.
  const exts = extname(command) ? [''] : (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
  const bare = !/[\\/]/.test(command)
  const dirs = bare ? (env.PATH || '').split(delimiter).filter(d => isAbsolute(d)) : ['']
  const file = dirs.flatMap(d => exts.map(e => resolve(cwd, d, command + e))).find(p => statSync(p, { throwIfNoEntry: false })?.isFile())
  if (!file) throw new UsageError(bare ? `${command} is not on PATH (a program in --dir is never taken by its bare name; give its path)` : `no program at ${resolve(cwd, command)}`)
  if (!/\.(cmd|bat)$/i.test(file)) return { file, fileArgs: args, verbatim: false }
  const line = [file, ...args].map(a => {
    if (/["%!^&|<>\r\n]/.test(a)) throw new UsageError(`«${a}» has a character cmd.exe would read; run the program itself (for Next: node node_modules/next/dist/bin/next dev -p <port>)`)
    return a === '' || /[\s()]/.test(a) ? `"${a}"` : a
  })
  // cmd.exe by a full path: ComSpec when it is one, else Windows' own.
  const cmd = FULL_PATH.test(env.ComSpec ?? '') ? env.ComSpec : join(SYS, 'cmd.exe')
  return { file: cmd, fileArgs: ['/d', '/s', '/c', `"${line.join(' ')}"`], verbatim: true }
}

/**
 * The first link or junction on a path, itself or any folder above it, or null. A path that can't be
 * read counts as one.
 */
export function linkIn(path) {
  for (let p = resolve(path); ; p = dirname(p)) {
    if (isLink(p)) return p
    if (dirname(p) === p) return null
  }
}

/** Whether a path is itself a symbolic link or junction (Node's lstat reports both as links); unreadable counts as one. */
function isLink(path) {
  try {
    return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true
  } catch {
    return true
  }
}

/**
 * The heavy-slot.sh a caller named, with `from` (`--slot-script` or `HEAVY_SLOT_SCRIPT`) saying where:
 * a full path (Windows' or Git Bash's spelling) to an existing file called heavy-slot.sh, reached
 * through no symbolic link or junction. Anything else is refused. Returns the path, as Windows writes it.
 */
export function checkSlotScript(raw, from) {
  const path = fromBashPath(raw)
  if (!FULL_PATH.test(path))
    throw new UsageError(`${from} must be a full path, as Windows (C:\\path\\to\\heavy-slot.sh) or Git Bash (/c/path/to/heavy-slot.sh) writes it, not ${raw}`)
  const file = resolve(path)
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new UsageError(`no heavy-slot.sh at ${file}${from === 'HEAVY_SLOT_SCRIPT' ? ' (HEAVY_SLOT_SCRIPT)' : ''}`)
  if (basename(file).toLowerCase() !== 'heavy-slot.sh') throw new UsageError(`${from} must name a file called heavy-slot.sh, not ${basename(file)}`)
  const link = linkIn(file)
  if (link !== null) throw new UsageError(`${from} reaches heavy-slot.sh through a link or junction (${link}); give the path of the real file`)
  return file
}

/**
 * Git's bash, as a full path, so the spawn never searches a folder for it: from PATH's absolute
 * entries only, never System32's or WindowsApps' bash.exe, which start WSL.
 */
export function findBash(env = process.env) {
  const skip = [env.SystemRoot || 'C:\\Windows', 'WindowsApps'].map(s => s.toLowerCase())
  for (const d of (env.PATH || '').split(delimiter)) {
    if (!d || !isAbsolute(d) || skip.some(s => d.toLowerCase().includes(s))) continue
    if (existsSync(join(d, 'bash.exe'))) return join(d, 'bash.exe')
  }
  const git = join(env.ProgramFiles || 'C:\\Program Files', 'Git', 'bin', 'bash.exe')
  return FULL_PATH.test(git) && existsSync(git) ? git : null
}

/** A Git Bash path (/o/dir/file) as Windows writes it (O:\dir\file); any other path as it is. */
export function fromBashPath(path) {
  const m = /^\/([A-Za-z])(?:\/(.*))?$/.exec(path)
  return m ? `${m[1].toUpperCase()}:\\${(m[2] ?? '').replace(/\//g, '\\')}` : path
}

export function homeDir(env = process.env) {
  return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'claude-self-tools', 'dev-run')
}

export function exec(file, args) {
  return new Promise(res =>
    execFile(file, args, { windowsHide: true, timeout: 30_000 }, (err, stdout, stderr) =>
      res({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout: String(stdout), stderr: String(stderr) })))
}

// Killing a tree. Windows keeps a dead parent's id on its orphans and never checks it, and a later
// process can take that id: so `taskkill /T` takes strangers. Here the tree comes from one process
// snapshot, walked down by parent id, taking a child only when it was created at or after its parent
// (machine.ts's GET_PARENT rule): an older "child" is an orphan of the id's earlier owner. Each is then
// stopped by id, deepest first, through a handle on which its start time is checked again.
const START_TOLERANCE = 10_000 // FILETIME units, 1 ms: machine.ts's PROC_START_TOLERANCE
export const SNAPSHOT = "Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, CreationDate | ForEach-Object { if ($null -ne $_.CreationDate) { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToFileTimeUtc() } }"
export const createdScript = pid => `$p = Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId=${pid}' -Property CreationDate; if ($null -ne $p.CreationDate) { $p.CreationDate.ToFileTimeUtc() }`
const powershell = (command, run) => run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command])

/** Now, as a FILETIME (BigInt): the unit of a process's start time. */
export const nowFiletime = () => BigInt(Date.now()) * 10_000n + 116_444_736_000_000_000n

/** Every process, by id: { pid, ppid, created }, created a FILETIME as a BigInt. Null when unreadable. */
export async function snapshot(run = exec) {
  const { code, stdout } = await powershell(SNAPSHOT, run)
  if (code !== 0) return null
  const table = new Map()
  for (const m of stdout.matchAll(/^(\d+) (\d+) (\d+)\r?$/gm)) table.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), created: BigInt(m[3]) })
  return table
}

/**
 * A process's creation time (FILETIME, BigInt), or null when it is gone. The id names that process
 * only while its handle is held: a caller that has seen the process end since must drop the time.
 */
export async function processCreated(pid, run = exec) {
  if (!Number.isInteger(pid) || pid <= 0) return null
  const { stdout } = await powershell(createdScript(pid), run)
  return /^\d+$/.test(stdout.trim()) ? BigInt(stdout.trim()) : null
}

/**
 * The processes `root` (created at `rootCreated`) started, and theirs, deepest first, from a snapshot;
 * then the root itself with includeRoot, if it still runs. When the root is gone, what it started was
 * created before a later owner of its id started, and before the root ended (`endedAt`, when known):
 * the children of a later owner, even one already gone itself, are left out.
 */
export function treeOf(table, root, rootCreated, { includeRoot = false, endedAt = null } = {}) {
  const children = new Map()
  for (const p of table.values()) if (p.pid !== p.ppid) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p])
  const holder = table.get(root)
  const alive = holder?.created === rootCreated
  let takenAt = null
  for (const bound of [alive ? null : holder?.created, alive ? null : endedAt]) if (bound != null && (takenAt === null || bound < takenAt)) takenAt = bound
  const found = []
  const seen = new Set([root])
  const walk = (pid, created, depth, before) => {
    for (const c of children.get(pid) ?? []) {
      if (seen.has(c.pid)) continue
      if (c.created < created) continue // older than its parent: an orphan of the id's earlier owner
      if (before !== null && c.created >= before) continue // after the root's end: a later owner's
      seen.add(c.pid)
      found.push({ pid: c.pid, created: c.created, depth })
      walk(c.pid, c.created, depth + 1, null)
    }
  }
  walk(root, rootCreated, 1, takenAt)
  found.sort((a, b) => b.depth - a.depth)
  if (includeRoot && alive) found.push({ pid: root, created: rootCreated, depth: 0 })
  return found
}

/**
 * The fixed script that stops each target by id: it opens a handle on the process, checks its start
 * time against the snapshot's, and stops that same process through the handle. Never by name, never a tree.
 */
export function stopScript(targets) {
  return [
    `$targets = @(${targets.map(t => `'${t.pid}:${t.created}'`).join(', ')})`,
    'foreach ($t in $targets) {',
    "  $id, $ft = $t.Split(':')",
    '  $p = Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue',
    '  if ($null -eq $p) { "gone $id"; continue }',
    '  try { $null = $p.Handle; $now = $p.StartTime.ToFileTimeUtc() } catch { "unreadable $id"; continue }',
    `  if ([math]::Abs($now - [long]$ft) -gt ${START_TOLERANCE}) { "reused $id"; continue }`,
    '  try { Stop-Process -InputObject $p -Force -ErrorAction Stop; "stopped $id" } catch { "failed $id" }',
    '}',
  ].join('\n')
}

/**
 * The processes a test lets dev-run stop (`--stop-only <file>`), one "<pid> <start time>" per line.
 * Read only from a regular file, never a device or a pipe, which could block; a missing, unreadable
 * or malformed file, or anything that isn't a regular file, lists nothing, so every stop is refused.
 */
function readStopOnly(path) {
  try {
    if (!statSync(path).isFile()) return new Set()
    return new Set(readFileSync(path, 'utf8').replace(/^﻿/, '').split(/\r?\n/).map(l => l.trim()).filter(l => /^\d+ \d+$/.test(l)))
  } catch {
    return new Set()
  }
}

/**
 * Stops what `root` started, and theirs (and the root, with includeRoot), deepest first. With
 * `stopOnly`, a test's list, nothing runs unless every target is on it ({ refused } says why).
 */
export async function killTree(root, rootCreated, { includeRoot = false, endedAt = null, stopOnly = null, run = exec } = {}) {
  if (!Number.isInteger(root) || root <= 0 || root === process.pid || typeof rootCreated !== 'bigint') throw new Error(`refusing to walk from pid ${root}`)
  const table = await snapshot(run)
  if (!table) return { targets: null, results: [] }
  const targets = treeOf(table, root, rootCreated, { includeRoot, endedAt }).filter(t => t.pid !== process.pid)
  if (!targets.length) return { targets, results: [] }
  if (stopOnly !== null) {
    const listed = readStopOnly(stopOnly)
    if (!targets.every(t => listed.has(`${t.pid} ${t.created}`))) return { targets, results: [], refused: `not all of pid ${targets.map(t => t.pid).join(', ')} are listed in ${stopOnly}` }
  }
  const { stdout } = await powershell(stopScript(targets), run)
  return { targets, results: stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean) }
}

/** The ids of the processes listening on a TCP port (IPv4 or IPv6), or null when netstat fails. */
export async function portListeners(port, run = exec) {
  const { code, stdout } = await run(NETSTAT, ['-ano'])
  if (code !== 0) return null
  const pids = new Set()
  for (const line of stdout.split(/\r?\n/)) {
    const [proto, local, remote, , pid] = line.trim().split(/\s+/)
    // A listener's remote address ends in :0 (read that, not the state word, which is translated).
    if (/^TCP/i.test(proto) && local?.endsWith(`:${port}`) && /:0$/.test(remote ?? '') && pid) pids.add(Number(pid))
  }
  return [...pids]
}

/**
 * Claims a slot through heavy-slot.sh itself: bash runs `heavy-slot.sh read -r DEV_RUN_HOLD`, which
 * queues, waits and takes a slot as for any job, says "[heavy-slot] holding <slot>", and holds it
 * while `read` waits on this process's pipe. drop() ends the pipe: `read` returns, and heavy-slot's
 * own exit trap gives the slot back. If this process dies, Node's job ends bash with it, and
 * heavy-slot reclaims a slot whose holder is gone the next time a job looks for one.
 */
export function claimSlot({ script, cwd, bash, env = process.env, note = () => {}, stopOnly = null, run = exec }) {
  const child = spawn(bash, [script.replace(/\\/g, '/'), 'read', '-r', 'DEV_RUN_HOLD'], { cwd, env, stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true })
  child.stdin.on('error', () => {})
  let held = false
  let endedAt = null
  child.once('exit', () => (endedAt = nowFiletime()))
  const exited = new Promise(r => {
    child.once('exit', r)
    child.once('error', e => (note(`heavy-slot: ${e.message}`), r()))
  })
  const acquired = new Promise(res => {
    createInterface({ input: child.stderr, crlfDelay: Infinity }).on('line', line => {
      note(line)
      const m = /^\[heavy-slot\] holding (\S+) for:/.exec(line)
      if (m && !held) res(((held = true), m[1]))
    })
    exited.then(() => res(null))
  })
  return {
    pid: child.pid,
    child,
    acquired,
    async drop() {
      if (child.exitCode !== null || child.signalCode !== null) return
      // Still queued: stop the claim, bash through Node's handle, then what it started; heavy-slot
      // drops a ticket whose holder is gone. The start time is read first, before the pipe ends (bash
      // could end with it), and dropped if bash ended meanwhile: its id may be another process's by then.
      let created = held || !child.pid ? null : await processCreated(child.pid, run)
      if (child.exitCode !== null || child.signalCode !== null) created = null
      child.stdin.end()
      if (!held && child.pid) {
        child.kill()
        await exited
        if (created !== null) await killTree(child.pid, created, { endedAt, stopOnly, run })
      }
      await exited
    },
  }
}

export function writeJsonAtomic(path, value) {
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`)
  for (let i = 0; ; i++) {
    try {
      return renameSync(tmp, path)
    } catch (e) {
      // A reader holding the file open makes Windows refuse the replace for a moment.
      if (i >= 9 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
    }
  }
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

const gb = n => (Number.isFinite(n) ? n.toFixed(1) : 'unknown')

export class DevRun {
  constructor(o, deps = {}) {
    this.o = o
    this.d = {
      now: Date.now,
      sleep: ms => new Promise(r => setTimeout(r, ms)),
      freeGb: async () => freemem() / 2 ** 30, // GlobalMemoryStatusEx's available physical memory
      exec,
      spawn,
      claimSlot,
      portHolders: null,
      home: homeDir(),
      guard: true,
      out: line => process.stdout.write(`${line}\n`),
      err: line => process.stderr.write(`${line}\n`),
      ...deps,
    }
    mkdirSync(this.d.home, { recursive: true })
    this.logPath = join(this.d.home, `${o.name}.log`)
    this.statusPath = join(this.d.home, `${o.name}.json`)
    this.outPath = join(this.d.home, `${o.name}.out`)
    this.events = new EventEmitter()
    this.hitRe = new RegExp(o.hit, 'i')
    this.compiledRe = new RegExp(o.compiled) // case-sensitive: Next's "Compiled", not any "compiled"
    Object.assign(this, { state: 'waiting', child: null, pid: null, startedAt: null, lastHitAt: null, restarts: 0, lastReason: null })
    Object.assign(this, { idleAnchor: null, downSince: null, quickExits: 0, claim: null, slotName: null, stopReq: null, dirty: false })
    Object.assign(this, { rootCreated: null, rootEnded: () => null })
    this.stopSignal = new Promise(r => (this.wake = r))
  }

  requestStop(why) {
    if (this.stopReq) return
    this.stopReq = why
    this.log(`stop requested (${why})`)
    this.wake()
  }

  async run() {
    const { o } = this
    const fault = this.d.guard ? stateFilesFault(this.statusPath, this.logPath, this.d.home) : null
    if (fault !== null) throw new UsageError(`the guard that cleans up after a killed runner can't use the state folder: ${fault}`)
    try {
      if (statSync(this.logPath).size > 1 << 20) renameSync(this.logPath, `${this.logPath}.1`)
    } catch {}
    const prev = readJson(this.statusPath)
    if (prev?.state && prev.state !== 'stopped' && prev.runnerPid !== process.pid && alive(prev.runnerPid))
      throw new UsageError(`a runner named ${o.name} already runs (pid ${prev.runnerPid}); pick another --name`)
    this.log(`runner ${process.pid}: ${o.command} ${o.args.join(' ')} in ${o.dir}, port ${o.port}; restart every ${o.restartMin} min; ` +
      `idle exit after ${o.idleMin} min; start at ${this.startFloor()} GiB free (floor ${o.floorGb}, compile floor ${o.compileFloorGb}); ` +
      `stop under ${o.stopGb} GiB; heavy slot: ${o.slot}${o.slot === 'off' ? '' : ` through ${o.slotScript}`}`)
    this.write('waiting', 'starting', { must: true }) // the guard reads whose status file it is
    this.startGuard()
    let code
    try {
      code = await this.loop()
    } catch (e) {
      code = 1
      this.lastReason = `error: ${e?.message ?? e}`
      this.log(`error: ${e?.stack ?? e}`)
    }
    if (this.child) await this.stopServer(this.lastReason, true).catch(e => this.log(`error while stopping: ${e.message}`))
    await this.releaseSlot('runner ending')
    this.write('stopped')
    this.log(`runner ends (${code}): ${this.lastReason}`)
    await this.endGuard()
    return code
  }

  async loop() {
    const { o } = this
    if (!(await this.waitPortFree())) return this.finish(1, `port ${o.port} is in use by another process; not starting a second server on it`)
    for (;;) {
      if (!(await this.waitFloor())) return this.finish(EXIT_CODES[this.stopReq] ?? 0, this.stopReq)
      if (o.slot !== 'off') {
        const got = await this.takeSlot()
        if (got === 'stop') return this.finish(EXIT_CODES[this.stopReq] ?? 0, this.stopReq)
        if (got === 'fail') return this.finish(1, 'heavy-slot ended without giving a slot')
        if (got === 'retry') continue
      }
      await this.start()
      const end = await this.watch()
      await this.stopServer(end.reason, end.final)
      const clear = await this.waitPortFree()
      if (end.final) return this.finish(end.code, end.reason)
      if (!clear) return this.finish(1, `port ${o.port} is still in use 30 s after the stop`)
    }
  }

  finish(code, reason) {
    this.lastReason = reason
    return code
  }

  startFloor() {
    return Math.max(this.o.floorGb, this.o.compileFloorGb)
  }

  async mem() {
    try {
      const v = await this.d.freeGb()
      return Number.isFinite(v) ? v : NaN
    } catch (e) {
      this.log(`error reading free memory: ${e.message}`)
      return NaN
    }
  }

  nap(ms) {
    return Promise.race([this.d.sleep(ms), this.stopSignal])
  }

  async waitFloor() {
    const need = this.startFloor()
    let free = await this.mem()
    for (let polls = 0; !(free >= need); polls++) {
      if (this.stopReq) return false
      const why = `${gb(free)} GiB free, under the ${need} GiB start floor`
      if (polls === 0) this.write('waiting', why)
      this.log(`waiting for memory: ${why}`)
      await this.nap(15_000)
      free = await this.mem()
    }
    if (this.stopReq) return false
    this.log(`memory: ${gb(free)} GiB free, at or over the ${need} GiB start floor`)
    return true
  }

  async takeSlot() {
    const { o } = this
    this.log(`claiming a heavy slot ${o.slot === 'life' ? 'for the run' : 'for the first compile'}`)
    this.write('waiting', 'waiting for a heavy slot')
    checkSlotScript(o.slotScript, 'the slot script') // again at each claim: a folder on the way may have changed
    const claim = this.d.claimSlot({ script: o.slotScript, cwd: o.dir, bash: o.bash, note: line => this.log(line), stopOnly: o.stopOnly })
    const got = await Promise.race([claim.acquired, this.stopSignal.then(() => 'stop')])
    if (got === 'stop' || this.stopReq) {
      await claim.drop()
      return 'stop'
    }
    if (!got) return 'fail'
    this.claim = claim
    this.slotName = got
    this.log(`holding heavy slot ${got}`)
    this.writeStatus()
    const free = await this.mem()
    if (free >= this.startFloor()) return 'ok'
    await this.releaseSlot(`memory fell to ${gb(free)} GiB while waiting for the slot`)
    return 'retry'
  }

  async releaseSlot(why) {
    const claim = this.claim
    if (!claim) return
    this.claim = null
    this.log(`releasing heavy slot ${this.slotName}: ${why}`)
    this.slotName = null
    this.writeStatus()
    await claim.drop().catch(e => this.log(`error releasing the heavy slot: ${e.message}`))
  }

  async start() {
    const { o } = this
    const now = this.d.now()
    if (this.startedAt !== null) this.restarts++
    if (this.downSince === null) this.idleAnchor = now // the first start counts as a request
    else this.idleAnchor += now - this.downSince // the idle clock stands still while the server is down
    this.downSince = null
    this.spawnError = null
    // The server writes to a file, never to a pipe to this process: a Node server whose output pipe
    // breaks dies at once, and a dead root would leave its workers, and the port, to no one.
    try {
      if (statSync(this.outPath).size > 5 << 20) renameSync(this.outPath, `${this.outPath}.1`)
    } catch {}
    const fd = openSync(this.outPath, 'a')
    const from = fstatSync(fd).size
    this.rootCreated = null // never the last start's time beside a new id
    const spawnedAt = nowFiletime()
    let child
    try {
      child = this.d.spawn(o.file, o.fileArgs, { cwd: o.dir, stdio: ['ignore', fd, fd], windowsHide: true, windowsVerbatimArguments: o.verbatim })
    } finally {
      closeSync(fd)
    }
    child.on('error', e => {
      this.spawnError = e
      this.log(`error: ${e.message}`)
    })
    // When the root ended: nothing the walk takes from a dead root can be younger.
    let endedAt = null
    // The guard is told too, so that its bound is exact when the root died before the runner.
    child.once('exit', () => {
      endedAt = nowFiletime()
      if (child.pid) this.guardSay(`ended ${child.pid} ${endedAt}`)
    })
    this.rootEnded = () => endedAt
    this.untail = this.tail(child, from)
    this.child = child
    this.pid = child.pid ?? null
    this.startedAt = now
    // The guard knows the root at once, with the time just before the spawn as a lower bound on what
    // it can have started; then its real start time, read while it runs. A time read after the root
    // ended is dropped: by then its id may be a later process's.
    if (this.pid) this.guardSay(`spawned ${this.pid} ${spawnedAt}`)
    this.rootCreated = this.pid ? await processCreated(this.pid, this.d.exec) : null
    if (child.exitCode !== null || child.signalCode !== null) this.rootCreated = null
    if (this.rootCreated !== null) this.guardSay(`child ${this.pid} ${this.rootCreated}`)
    this.write('running')
    const created = this.rootCreated === null ? 'start time unknown' : `started ${new Date(Number(this.rootCreated / 10_000n) - 11_644_473_600_000).toISOString()}`
    this.log(`started pid ${this.pid}${this.restarts ? ` (restart ${this.restarts})` : ''}, ${created}: ${o.file} ${o.fileArgs.join(' ')}`)
    this.events.emit('start', { pid: this.pid, at: now })
  }

  /** Reads the server's new output lines every 100 ms; the function it returns reads the rest and stops. */
  tail(child, from) {
    const fd = openSync(this.outPath, 'r')
    const buf = Buffer.alloc(1 << 16)
    const text = new StringDecoder('utf8')
    let pos = from
    let carry = ''
    const pump = () => {
      for (let n; (n = readSync(fd, buf, 0, buf.length, pos)) > 0; ) {
        pos += n
        const lines = (carry + text.write(buf.subarray(0, n))).split(/\r?\n/)
        carry = lines.pop()
        for (const line of lines) this.onLine(line, child)
      }
    }
    const timer = setInterval(pump, 100)
    return () => {
      clearInterval(timer)
      try {
        pump()
        if (carry) this.onLine(carry, child)
      } finally {
        closeSync(fd)
      }
    }
  }

  onLine(raw, child) {
    if (child !== this.child) return
    this.d.out(raw)
    const line = raw.replace(ANSI, '')
    this.events.emit('line', line)
    if (this.hitRe.test(line)) {
      this.lastHitAt = this.idleAnchor = this.d.now()
      this.dirty = true
    }
    if (this.claim && this.o.slot === 'compile' && this.compiledRe.test(line)) void this.releaseSlot(`first compiled response: ${line.trim()}`)
  }

  async watch() {
    const { o } = this
    for (let tick = 1; ; tick++) {
      await this.nap(10_000)
      if (this.stopReq) return { reason: this.stopReq, final: true, code: EXIT_CODES[this.stopReq] ?? 0 }
      const now = this.d.now()
      const child = this.child
      if (this.spawnError || child.exitCode !== null || child.signalCode !== null) {
        const how = this.spawnError ? `could not start (${this.spawnError.message})` : `exited by itself (${child.exitCode ?? child.signalCode})`
        this.quickExits = now - this.startedAt < 60_000 ? this.quickExits + 1 : 0
        if (this.quickExits >= 3) return { reason: `the server ${how}, three times within a minute of starting`, final: true, code: 1 }
        return { reason: `the server ${how}`, final: false }
      }
      const free = await this.mem()
      if (tick % 6 === 0) this.log(`memory: ${gb(free)} GiB free`)
      if (free < o.stopGb) return { reason: `${gb(free)} GiB free, under the ${o.stopGb} GiB stop floor`, final: false }
      if (now - this.idleAnchor >= o.idleMin * 60_000) {
        this.log(`idle: no request for ${o.idleMin} min of server time; stopping for good`)
        return { reason: `idle: no request for ${o.idleMin} min`, final: true, code: 0 }
      }
      if (now - this.startedAt >= o.restartMin * 60_000) return { reason: `scheduled restart after ${o.restartMin} min`, final: false }
      if (this.claim && o.slot === 'compile' && now - this.startedAt >= SLOT_COMPILE_MS) await this.releaseSlot('no compiled response within 3 min')
      if (this.dirty) {
        this.dirty = false
        this.writeStatus()
      }
    }
  }

  async stopServer(reason, final) {
    const { child, pid } = this
    this.lastReason = reason
    if (!final) this.write('restarting')
    this.log(`stopping pid ${pid}: ${reason}`)
    if (pid && child.exitCode === null && child.signalCode === null) {
      child.kill() // the root through Node's own handle, so never a process that took its id
      const until = this.d.now() + 10_000
      while (child.exitCode === null && child.signalCode === null && this.d.now() < until) await this.d.sleep(250)
      if (child.exitCode === null && child.signalCode === null) this.log(`error: pid ${pid} still runs 10 s after it was stopped`)
    }
    if (pid) await this.stopStarted(pid)
    this.untail?.()
    this.untail = null
    await this.releaseSlot('server stopped')
    this.child = null
    this.pid = null
    this.downSince = this.d.now()
    this.guardSay('none')
    this.events.emit('stop', { pid, reason, at: this.d.now() })
  }

  /** Stops what the root started (and theirs), which a root that isn't Node leaves running. */
  async stopStarted(pid) {
    const created = this.rootCreated
    if (created === null) return this.log(`error: no start time for pid ${pid}, so what it started is left to the port wait`)
    const { targets, results, refused } = await killTree(pid, created, { endedAt: this.rootEnded(), stopOnly: this.o.stopOnly, run: this.d.exec })
    if (targets === null) this.log('error: could not read the process table, so what the server started is left to the port wait')
    else if (refused) this.log(`refused to stop what pid ${pid} started (--stop-only): ${refused}`)
    else if (targets.length) this.log(`stopped what pid ${pid} started, deepest first: ${results.join(', ')}`)
  }

  async portHolders() {
    try {
      return await (this.d.portHolders ?? (p => portListeners(p, this.d.exec)))(this.o.port)
    } catch {
      return null
    }
  }

  async waitPortFree() {
    const until = this.d.now() + 30_000
    for (;;) {
      const holders = await this.portHolders()
      if (holders?.length === 0) return true
      if (this.d.now() >= until) {
        this.log(`error: port ${this.o.port} is still in use after 30 s (${holders ? `pid ${holders.join(', ')}` : 'netstat failed'})`)
        return false
      }
      await this.d.sleep(1000)
    }
  }

  write(state, reason, opts) {
    this.state = state
    if (reason !== undefined) this.lastReason = reason
    this.writeStatus(opts)
  }

  writeStatus({ must = false } = {}) {
    const { o } = this
    const s = { v: 1, name: o.name, dir: o.dir, port: o.port, pid: this.pid, state: this.state, startedAt: this.startedAt, lastHitAt: this.lastHitAt,
      restarts: this.restarts, lastReason: this.lastReason, slot: this.slotName, runnerPid: process.pid, at: this.d.now() }
    try {
      writeJsonAtomic(this.statusPath, s)
    } catch (e) {
      this.log(`error writing ${this.statusPath}: ${e.message}`)
      if (must) throw e
    }
    this.events.emit('status', s)
  }

  log(msg) {
    try {
      appendFileSync(this.logPath, `${new Date(this.d.now()).toISOString()} ${msg}\n`)
    } catch {}
    this.d.err(`[dev-run ${this.o.name}] ${msg}`)
    this.events.emit('log', msg)
  }

  // The guard: a detached copy of this script that holds a pipe from the runner. When the runner
  // dies without stopping its server (killed outright, so no signal handler ran), the pipe ends and
  // the guard stops what is left of the server's tree (see guard). The entry runs only for a runner's own files (see checkGuardArgs).
  startGuard() {
    if (!this.d.guard) return
    const confined = this.o.stopOnly === null ? [] : [this.o.stopOnly]
    this.guardProc = spawn(process.execPath, [fileURLToPath(import.meta.url), '--guard', String(process.pid), this.statusPath, this.logPath, ...confined], {
      detached: true, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true,
    })
    this.guardProc.stdin.on('error', () => {})
    const lost = why => this.guardEnding || this.log(`error: the guard ended early (${why}); if this runner is killed outright, its server may live on`)
    this.guardProc.once('error', e => lost(e.message))
    this.guardProc.once('exit', (code, signal) => lost(signal ?? `exit ${code}`))
    this.guardProc.unref()
  }

  guardSay(line) {
    this.guardProc?.stdin.write(`${line}\n`)
  }

  endGuard() {
    const g = this.guardProc
    this.guardEnding = true
    return g ? new Promise(r => g.stdin.end('done\n', r)) : undefined
  }
}

export function wireSignals(runner, proc = process) {
  for (const sig of Object.keys(EXIT_CODES)) proc.on(sig, () => runner.requestStop(sig))
}

// The runner's server root usually dies with the runner: Node puts each child it spawns in a job
// that ends with it. A root that isn't Node (cmd.exe running a .cmd shim) has no such job, so what it
// started lives on, holding the port. The runner tells the guard, line by line: `spawned <pid> <time
// just before the spawn>`, then `child <pid> <real start time>`, `ended <pid> <time>` when it sees the
// root end, `none` once it has stopped the server, and `done` when it ends itself. If the pipe ends
// without `done`, the runner was killed: the guard stops what is left by the same age-checked walk as
// a stop, bounded above by the root's end (a dead root starts nothing): the time the runner saw, or
// else the pipe's end. It marks the status stopped.
const GUARD_MARGIN = 1_000_000n // FILETIME units, 100 ms: the root can end a moment after the pipe

export async function guard(lines, { runner, statusPath, logPath, stopOnly = null, run = exec, now = nowFiletime }) {
  let spawned = null
  let child = null
  let ended = null
  let done = false
  for await (const line of lines) {
    let m
    if ((m = /^spawned (\d+) (\d+)$/.exec(line))) [spawned, child, ended] = [{ pid: Number(m[1]), created: BigInt(m[2]) }, null, null]
    else if ((m = /^child (\d+) (\d+)$/.exec(line))) {
      if (Number(m[1]) === spawned?.pid) child = { pid: Number(m[1]), created: BigInt(m[2]) }
    } else if ((m = /^ended (\d+) (\d+)$/.exec(line))) {
      // Only the current root's end: a slow exit of an earlier root can follow a new spawn.
      if (Number(m[1]) === spawned?.pid) ended = BigInt(m[2])
    } else if (line === 'none') [spawned, child, ended] = [null, null, null]
    else if (line === 'done') done = true
  }
  if (done) return
  let endedAt = now() + GUARD_MARGIN
  if (ended !== null && ended < endedAt) endedAt = ended
  const note = msg => {
    try {
      appendFileSync(logPath, `${new Date().toISOString()} guard: ${msg}\n`)
    } catch {}
  }
  // The root's start time, or, if the runner died before it read it, the time just before the spawn,
  // which nothing the root started can precede. The root itself is stopped only when known exactly.
  const from = child ?? spawned
  let reason = 'no server was running'
  if (from) {
    const { targets, results, refused } = await killTree(from.pid, from.created, { includeRoot: child !== null, endedAt, stopOnly, run })
    const stopped = results.filter(r => r.startsWith('stopped ')).map(r => r.slice(8))
    if (targets === null) reason = 'the process table could not be read'
    else if (refused) reason = `its guard was refused the stop (--stop-only): ${refused}`
    else reason = stopped.length ? `its guard stopped pid ${stopped.join(', ')}` : 'its server ended with it'
    if (targets?.length && !refused) note(`runner ${runner} ended without stopping its server, pid ${from.pid}${child ? '' : ', before its start time was read'}: ${results.join(', ')}`)
  }
  note(`runner ${runner} ended; ${reason}`)
  const s = readJson(statusPath)
  if (s && !namesAnother(s, runner)) {
    try {
      writeJsonAtomic(statusPath, { ...s, pid: null, state: 'stopped', slot: null, lastReason: `runner ${runner} ended; ${reason}`, at: Date.now() })
    } catch {}
  }
}

/** Whether a status file says it is another runner's. One that can't be read, or names none, doesn't: a guard refused over a passing read error would leave its server running. */
function namesAnother(status, runner) {
  return Number.isInteger(status?.runnerPid) && status.runnerPid !== Number(runner)
}

/**
 * Why `--guard <runner pid> <status file> <log file> [stop-only file]` is refused, or null to run it.
 * The entry exists for a runner's own guard and touches only that runner's files, so it needs the
 * runner's pid to be its real parent's, files that stateFilesFault allows, and a status file that
 * names no other runner. Checked before anything is written or read from stdin.
 */
export function checkGuardArgs(args, { home = homeDir(), ppid = process.ppid } = {}) {
  const [runner, statusPath, logPath, stopOnly, ...more] = args
  if (more.length || ![runner, statusPath, logPath].every(a => typeof a === 'string') || (stopOnly !== undefined && typeof stopOnly !== 'string'))
    return 'it takes a runner pid, a status file, a log file and at most a stop-only file'
  if (!/^[1-9]\d{0,9}$/.test(runner) || Number(runner) !== ppid) return "it runs only as a runner's own guard: the runner's pid must be its parent's"
  const fault = stateFilesFault(statusPath, logPath, home)
  if (fault !== null) return fault
  return namesAnother(readJson(statusPath), runner) ? `${statusPath} is another runner's` : null
}

/**
 * Why a guard can't use these two files, or null: they must be `<name>.json` and `<name>.log`, one
 * valid --name, directly in the state folder (never elsewhere, never another file name), with no link
 * or junction on the files, the state folder or the folder that holds it. The runner asks the same
 * before it starts: a guard that refuses later is heard by no one.
 */
export function stateFilesFault(statusPath, logPath, home) {
  const stems = [[statusPath, '.json'], [logPath, '.log']].map(([p, ext]) => (basename(p).endsWith(ext) ? basename(p).slice(0, -ext.length) : null))
  if (stems[0] === null || stems[0] !== stems[1] || !NAME_RE.test(stems[0])) return 'its files must be <name>.json and <name>.log, with one name that passes the --name rule'
  const folder = resolve(home)
  for (const p of [resolve(statusPath), resolve(logPath), folder, dirname(folder)]) if (isLink(p)) return `${p} is a link or junction`
  for (const p of [statusPath, logPath]) {
    const file = resolve(p)
    if (dirname(file).toLowerCase() !== folder.toLowerCase()) return `${p} is not directly in the state folder`
    let st
    try {
      st = lstatSync(file, { throwIfNoEntry: false })
    } catch {
      return `${p} can't be read`
    }
    if (st && !st.isFile()) return `${p} is not a plain file`
  }
  return null
}

/** The `--guard` entry: refused (2, a line on stderr, nothing opened) unless checkGuardArgs allows it. */
export async function guardEntry(args, { home, ppid, lines, run = exec, err = line => console.error(line) } = {}) {
  const why = checkGuardArgs(args, { home, ppid })
  if (why !== null) return (err(`dev-run: --guard refused: ${why}`), 2)
  const [runner, statusPath, logPath, stopOnly] = args
  await guard(lines ?? createInterface({ input: process.stdin, crlfDelay: Infinity }), { runner, statusPath, logPath, stopOnly: stopOnly ?? null, run })
  return 0
}

async function main(argv) {
  if (argv[0] === '--guard') return guardEntry(argv.slice(1))
  if (argv[0] === '--help' || argv[0] === '-h') return void console.log(USAGE)
  if (process.platform !== 'win32') return (console.error('dev-run: Windows only for now'), 2)
  let runner
  try {
    runner = new DevRun(parseArgs(argv))
  } catch (e) {
    if (!(e instanceof UsageError)) throw e
    console.error(`dev-run: ${e.message}\n\n${USAGE}`)
    return 2
  }
  wireSignals(runner)
  try {
    return await runner.run()
  } catch (e) {
    console.error(`dev-run: ${e.message}`)
    return e instanceof UsageError ? 2 : 1
  }
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) process.exit((await main(process.argv.slice(2))) ?? 0)
