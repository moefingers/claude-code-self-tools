// Whether the command's program can be started by the spawn that runs it, before anything is asked for.
//
// secret-run starts the command with spawn and no shell (run.mjs). On Windows libuv looks up a name
// with no folder in the current folder (kept out by closeCurrentFolder), then in each folder of PATH,
// as NAME.com then NAME.exe, and as the name itself first when it has an extension. A name with a
// folder (a path, or a drive-relative one) gets no PATH search: it is tried as written when it has an
// extension, then with .com and .exe appended. A batch shim (.cmd, .bat) or a PowerShell script is
// never such a program, so spawn can't start it without a shell, and a shell would re-read the
// arguments (secret-run keeps none). So a program that only a shim is found for is refused here, before
// the form opens, naming the shim and what to pass instead. A name nothing is found for is refused the
// same way, and so is a path that is no file. Off Windows only the path check applies.

import { statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** Exit code of a command refused before the form opens because only a shim (or a script) names it. */
export const EXIT_SHIM = 65;
/** Exit code of a command whose program is not found at all (as a command that never starts). */
export const EXIT_NOT_FOUND = 127;

/** A refusal made before anything is asked for: its message says why, and its exit code is the run's. */
export class ProgramRefusal extends Error {
  constructor(message, exitCode) {
    super(message);
    this.exitCode = exitCode;
  }
}

const SHIM = /\.(cmd|bat|ps1)$/i;
/** The extensions a shim beside an extensionless path may have. */
const SHIM_EXTENSIONS = [".cmd", ".bat", ".ps1"];

/** The value of an environment variable by its name, whatever case it is written in (Windows names are not case-sensitive). */
function variable(env, name) {
  const key = Object.keys(env).find((k) => k.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
}

/**
 * PATH's folders in the order libuv reads them: split on ';', except that an entry opening with a quote
 * (" or ') runs to the ';' after its closing quote, and a leading and a trailing quote are each dropped
 * on their own. Nothing is trimmed. Empty entries are left out. Pure.
 */
export function pathFolders(env) {
  const raw = variable(env, "PATH") ?? "";
  const folders = [];
  let start = 0;
  while (start <= raw.length) {
    const quote = raw[start];
    const closing = quote === '"' || quote === "'" ? raw.indexOf(quote, start + 1) : -1;
    const semi = raw.indexOf(";", closing === -1 ? start : closing);
    const end = semi === -1 ? raw.length : semi;
    let dir = raw.slice(start, end);
    if (dir[0] === '"' || dir[0] === "'") dir = dir.slice(1);
    if (dir.at(-1) === '"' || dir.at(-1) === "'") dir = dir.slice(0, -1);
    if (dir) folders.push(dir);
    start = end + 1;
  }
  return folders;
}

/** cmd's extensions in PATHEXT's order, lower case, with .ps1 added so a PowerShell script is named too. */
export function pathExtensions(env) {
  const listed = (variable(env, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD")
    .split(";")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set([...listed, ".ps1"])];
}

/**
 * Whether a name has an extension as libuv reads it: its last part (after the last \, / or :) holds a
 * dot with at least one character after the first such dot. Pure.
 */
export const hasExtension = (name) => {
  const base = name.slice(Math.max(name.lastIndexOf("\\"), name.lastIndexOf("/"), name.lastIndexOf(":")) + 1);
  const dot = base.indexOf(".");
  return dot !== -1 && dot < base.length - 1;
};

/** What the spawn finds for a bare name: the first file libuv's search reaches, or null. Pure apart from isFile. */
export function spawnFinds(name, env, isFile) {
  for (const dir of pathFolders(env)) {
    const candidates = [...(hasExtension(name) ? [name] : []), `${name}.com`, `${name}.exe`];
    for (const file of candidates) {
      const path = join(dir, file);
      if (isFile(path)) return path;
    }
  }
  return null;
}

/** What cmd would find for a bare name: the first file PATH x PATHEXT reaches, named in lower case, or null. Pure apart from isFile. */
export function cmdFinds(name, env, isFile) {
  const exts = pathExtensions(env);
  for (const dir of pathFolders(env)) {
    const candidates = [...(hasExtension(name) ? [name] : []), ...exts.map((e) => name + e)];
    for (const file of candidates) {
      const path = join(dir, file);
      if (isFile(path)) return path;
    }
  }
  return null;
}

/** The default test whether a path is a file. */
const isFileHere = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** What to pass instead of the shim: the .exe of the same name beside it when there is one, else how to find the program it runs. */
function insteadOf(shim, isFile) {
  const beside = join(dirname(shim), basename(shim).replace(SHIM, "") + ".exe");
  return isFile(beside)
    ? `the .exe beside it, ${beside}`
    : "the .exe or `node <script>` the shim runs; read the shim to find it";
}

/** The refusal for a shim: its path, why secret-run can't run it, and what to pass instead. */
function shimRefusal(shim, isFile) {
  return new ProgramRefusal(
    `${shim} is a batch shim or script. secret-run starts programs without a shell, so it can't run one; pass ${insteadOf(shim, isFile)} instead. Nothing was run, and no form was opened.`,
    EXIT_SHIM,
  );
}

/**
 * Throws a ProgramRefusal unless the command's program (argv[0], as given after nativePath) can be
 * started by the spawn that runs it. env is the environment the command gets, platform and isFile
 * are injectable for tests. Returns nothing when it can.
 */
export function assertStartable(program, { env = process.env, platform = process.platform, isFile = isFileHere } = {}) {
  const win = platform === "win32";
  // A name with a folder (on Windows also a drive-relative one, such as O:tool.exe) is never searched on PATH.
  if (win ? /[\\/:]/.test(program) : /\//.test(program)) {
    if (!win) {
      if (!isFile(program)) throw new ProgramRefusal(`not found: ${program}; nothing was run, and no form was opened.`, EXIT_NOT_FOUND);
      return;
    }
    const literal = hasExtension(program);
    const tried = [...(literal ? [program] : []), `${program}.com`, `${program}.exe`];
    const hit = tried.find((path) => isFile(path));
    if (hit !== undefined) {
      if (SHIM.test(hit)) throw shimRefusal(hit, isFile);
      return;
    }
    // Extensionless, the spawn never tries the name as written: a shim beside it is named, so the paste isn't wasted.
    const beside = literal ? undefined : SHIM_EXTENSIONS.map((e) => program + e).find((path) => isFile(path));
    if (beside !== undefined) throw shimRefusal(beside, isFile);
    throw new ProgramRefusal(`not found: ${program}; nothing was run, and no form was opened.`, EXIT_NOT_FOUND);
  }
  if (!win) return;
  // The spawn's own search comes first: a program it finds is started, whatever cmd would find.
  const found = spawnFinds(program, env, isFile);
  if (found !== null) {
    if (SHIM.test(found)) throw shimRefusal(found, isFile);
    return;
  }
  const shim = cmdFinds(program, env, isFile);
  if (shim === null)
    throw new ProgramRefusal(`${program} not found on PATH; nothing was run, and no form was opened.`, EXIT_NOT_FOUND);
  if (SHIM.test(shim)) throw shimRefusal(shim, isFile);
  // Found only as a program with an extension the spawn doesn't start (not .com or .exe): say so, as not found.
  throw new ProgramRefusal(
    `${program} not found on PATH as a program the spawn starts (.com or .exe); nothing was run, and no form was opened.`,
    EXIT_NOT_FOUND,
  );
}
