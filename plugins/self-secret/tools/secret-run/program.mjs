// Whether the command's program can be started by the spawn that runs it, before anything is asked for.
//
// secret-run starts the command with spawn and no shell (run.mjs). On Windows libuv looks a bare name up
// only as NAME.com, then NAME.exe, in each folder of PATH, in PATH's order (after the current folder,
// which heedsNoCurrentFolder keeps out of it); a name with an extension is tried as written first. A
// batch shim (.cmd, .bat) or a PowerShell script is never such a program, so spawn can't start it
// without a shell, and a shell would re-read the arguments (secret-run keeps none). So a program that
// only a shim is found for is refused here, before the form opens, naming the shim and the program
// to pass instead. A name that nothing is found for is refused the same way, and so is a path that is no
// file (on every platform). Off Windows the shim rules do not apply.

import { statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** Exit code of a command refused before the form opens because only a shim (or a script) names it. */
export const EXIT_SHIM = 65;
/** Exit code of a command whose program is not found on PATH at all (as a command that never starts). */
export const EXIT_NOT_FOUND = 127;

/** A refusal made before anything is asked for: its message says why, and its exit code is the run's. */
export class ProgramRefusal extends Error {
  constructor(message, exitCode) {
    super(message);
    this.exitCode = exitCode;
  }
}

const SHIM = /\.(cmd|bat|ps1)$/i;
const HAS_SEPARATOR = /[\\/]/;

/** The value of an environment variable by its name, whatever case it is written in (Windows names are not case-sensitive). */
function variable(env, name) {
  const key = Object.keys(env).find((k) => k.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
}

/** PATH's folders in order, quotes dropped (as libuv reads them), empty ones left out. */
export function pathFolders(env) {
  return (variable(env, "PATH") ?? "")
    .split(";")
    .map((dir) => dir.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
}

/** cmd's extensions in PATHEXT's order, with .ps1 added so a PowerShell script is named too. */
export function pathExtensions(env) {
  const listed = (variable(env, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD")
    .split(";")
    .map((e) => e.trim())
    .filter(Boolean);
  return [...listed, ".PS1"];
}

/** Whether a name ends in an extension (a dot that is not its first or last character), as libuv reads it. */
const hasExtension = (name) => /.\.[^.\\/]*[^.\\/]$/.test(name);

/** What the spawn finds for a bare name: the first file libuv's search reaches, or null. Pure apart from isFile. */
export function spawnFinds(name, env, isFile) {
  for (const dir of pathFolders(env)) {
    const candidates = [
      ...(hasExtension(name) ? [name] : []),
      `${name}.com`,
      `${name}.exe`,
    ];
    for (const file of candidates) {
      const path = join(dir, file);
      if (isFile(path)) return path;
    }
  }
  return null;
}

/** What cmd would find for a bare name: the first file PATH x PATHEXT reaches, or null. Pure apart from isFile. */
export function cmdFinds(name, env, isFile) {
  const exts = pathExtensions(env);
  for (const dir of pathFolders(env)) {
    for (const file of [...(hasExtension(name) ? [name] : []), ...exts.map((e) => name + e)]) {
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
  // A program given by its path that is no file is refused up front, on every platform. On Windows the
  // spawn also appends .com and .exe to a path that has none, so those are looked for too.
  if (HAS_SEPARATOR.test(program)) {
    const forms = platform === "win32" && !hasExtension(program) ? [program, `${program}.com`, `${program}.exe`] : [program];
    if (!forms.some((path) => isFile(path)))
      throw new ProgramRefusal(`not found: ${program}; nothing was run, and no form was opened.`, EXIT_NOT_FOUND);
  }
  if (platform !== "win32") return;
  // A program given by its path: its shim's extension is refused; any other path is the spawn's to try.
  if (HAS_SEPARATOR.test(program)) {
    if (SHIM.test(program)) throw shimRefusal(program, isFile);
    return;
  }
  // The spawn's own search comes first: a program it finds is started, whatever cmd would find.
  const found = spawnFinds(program, env, isFile);
  if (found !== null) {
    if (SHIM.test(found)) throw shimRefusal(found, isFile);
    return;
  }
  const shim = cmdFinds(program, env, isFile);
  if (shim === null)
    throw new ProgramRefusal(
      `${program} not found on PATH; nothing was run, and no form was opened.`,
      EXIT_NOT_FOUND,
    );
  if (SHIM.test(shim)) throw shimRefusal(shim, isFile);
  // Found only as a program with an extension the spawn doesn't start (not .com or .exe): say so, as not found.
  throw new ProgramRefusal(
    `${program} not found on PATH as a program the spawn starts (.com or .exe); nothing was run, and no form was opened.`,
    EXIT_NOT_FOUND,
  );
}
