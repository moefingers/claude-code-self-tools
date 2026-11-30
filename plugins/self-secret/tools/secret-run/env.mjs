// What a process secret-run starts gets of its environment.
//
// The rule: no process secret-run starts, other than the command it was asked to run, gets a value
// variable, with one exception. Windows PowerShell's first run decides whether the profiles file may
// be read, so it comes before the file's names are known: it gets neither SECRET nor the marker's
// names, but does get any profile's variable that is in the caller's environment (where.mjs, aclEnv).
// The value variables are the names a secret may sit in, in this process's environment:
//
//   SECRET, where a generic run puts its value;
//   every name the marker, SECRET_RUN_FILLED, records: each command secret-run runs gets the marker,
//     naming the variables secret-run filled for it, its caller's included, and never a value, so a
//     secret-run started inside that command knows which of its variables an outer run filled,
//     whatever profiles file the outer run read;
//   every variable a profile of the profiles file the run reads puts its value in.
//
// Some names are never one (isReserved), and a profile may put its value in none of them (profiles.mjs):
// a name a program is given back whatever it is started with (RESTORED), where leaving it out keeps
// nothing out; a name by which Windows finds the program to run (LOOKUP), where leaving it out could run
// another program; a name by which secret-run finds its state folder (PLACES), where a value would become
// a folder's name; and the marker's own. So a stale profile or marker naming PATH, ComSpec or HOME strips
// it from nothing. A hold an older secret-run started may still put a value in one, until it ends.
//
// The broker takes a short list of names, less these (hold.mjs, brokerEnv). A browser, a check's
// command, Windows' own tools and Windows PowerShell take the caller's whole environment, less these:
// a browser needs DISPLAY, WAYLAND_DISPLAY and DBUS_SESSION_BUS_ADDRESS, and a check of a run without
// a hold keeps the rest of what it had.
//
// Windows compares a variable's name without case. There a name matches in any case of its ASCII
// letters ("Path" is PATH), and a variable keeps its own spelling; elsewhere a name matches as
// written. Node passes a Windows program, of two keys that differ only in case, the first in sort
// order (its child_process documentation, options.env), so a variable this module sets drops every
// other spelling of its name first.

/** The marker every command secret-run runs gets: the names of the variables secret-run filled. secret-run writes no value in it. */
export const FILLED = "SECRET_RUN_FILLED";

/**
 * The variables a program is given back when the environment it is started with lacks them. Eleven
 * come from libuv, on Windows (deps/uv/src/win/process.c, required_vars). Node itself gives the last,
 * on every platform, unless that environment names it, even as undefined (lib/child_process.js,
 * copyProcessEnvToEnv). Both read at v22.23.5 and v26.13.0.
 */
export const RESTORED = Object.freeze([
  "HOMEDRIVE",
  "HOMEPATH",
  "LOGONSERVER",
  "PATH",
  "SYSTEMDRIVE",
  "SYSTEMROOT",
  "TEMP",
  "USERDOMAIN",
  "USERNAME",
  "USERPROFILE",
  "WINDIR",
  "NODE_V8_COVERAGE",
]);

/**
 * The Windows variable that, set in a process to anything, keeps a program that process starts by name
 * alone from being looked for in the current folder before PATH (NeedCurrentDirectoryForExePathW, which
 * libuv's search_path asks from 1.48.0 on; cmd.exe heeds the one in its own environment). Claude Code
 * sets it for what it runs; a plain terminal doesn't.
 */
export const NO_CURRENT_FOLDER = "NoDefaultCurrentDirectoryInExePath";

/**
 * The variables by which Windows finds the program to run. Without ComSpec, Node looks for cmd.exe by
 * name; without PATHEXT, cmd.exe tries its own list of endings, a .cmd or .bat among them, whatever the
 * caller allows (a program started without a shell never reads it).
 */
export const LOOKUP = Object.freeze([
  "COMSPEC",
  "PATHEXT",
  NO_CURRENT_FOLDER.toUpperCase(),
]);

/**
 * The variables by which the state folder is found (where.mjs, stateFolder; hooks/shim.ts): a secret-run
 * started inside a command whose value sat in one would take the value for a folder, and make it. Windows'
 * home folder, USERPROFILE, is one of RESTORED.
 */
export const PLACES = Object.freeze([
  "SELF_SECRET_HOME",
  "LOCALAPPDATA",
  "XDG_STATE_HOME",
  "HOME",
]);

/** Where a proxy's address sits, and the addresses that go without it: what fetch, curl and kin read. */
const PROXIES = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"].flatMap((name) => [name, name.toLowerCase()]);
const NO_PROXY = ["NO_PROXY", "no_proxy"];

/** A variable's name: what a marker's entry must be to count. */
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A variable's name as Windows compares it: its ASCII letters in upper case, and no other letter changed. */
export const windowsName = (name) =>
  name.replace(/[a-z]+/g, (s) => s.toUpperCase());

/** Whether a name is one of RESTORED, in any case, on any platform. */
export const isRestored = (name) => RESTORED.includes(windowsName(name));

/** Whether a name is one of LOOKUP, in any case, on any platform. */
export const isLookup = (name) => LOOKUP.includes(windowsName(name));

/** Whether a name is one of PLACES, in any case, on any platform. */
export const isPlace = (name) => PLACES.includes(windowsName(name));

/** Whether a name is never a value variable: one of RESTORED, LOOKUP or PLACES, or the marker's own. */
export const isReserved = (name) =>
  isRestored(name) ||
  isLookup(name) ||
  isPlace(name) ||
  windowsName(name) === FILLED;

/**
 * Keeps a program started by name alone out of the current folder, on Windows: sets NO_CURRENT_FOLDER
 * in env. Set in process.env, it holds for what this process starts from then on; a child's own
 * lookups are by the one in the child's environment.
 */
export function closeCurrentFolder(env = process.env, platform = process.platform) {
  if (platform === "win32") env[NO_CURRENT_FOLDER] = "1";
  return env;
}

/** A variable's name as the platform compares it: without case on Windows, as written elsewhere. */
export const comparedAs = (platform = process.platform) =>
  platform === "win32" ? windowsName : (name) => name;

/**
 * Whether a Node on this libuv heeds NO_CURRENT_FOLDER as it looks for a program: 1.48.0 or later (its
 * ChangeLog: "win: honor NoDefaultCurrentDirectoryInExePath env var"). Node 22 has that; Node 20 has an
 * earlier one, where setting it does nothing. Elsewhere than Windows no program is looked for in the
 * current folder, so any will do. What isn't a version is taken for an earlier one. Pure.
 */
export function heedsNoCurrentFolder(uv, platform) {
  if (platform !== "win32") return true;
  const [, major, minor] = /^(\d+)\.(\d+)\.\d+$/.exec(String(uv)) ?? [];
  return Number(major) > 1 || (Number(major) === 1 && Number(minor) >= 48);
}

/** Each text name of names once, as the platform compares them, in its first spelling. */
function once(names, platform) {
  const same = comparedAs(platform);
  const seen = new Set();
  return names.filter((name) => {
    if (typeof name !== "string") return false;
    const key = same(name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The names the marker in env records, each once: its entries that are a variable's name and not a
 * reserved one, split at commas, in every spelling of the marker's own name the platform takes for it.
 * Pure.
 */
export function filledNames(env, platform = process.platform) {
  const same = comparedAs(platform);
  return once(
    Object.entries(env)
      .filter(([name]) => same(name) === FILLED)
      .flatMap(([, list]) => String(list).split(","))
      .map((entry) => entry.trim())
      .filter((entry) => NAME.test(entry) && !isReserved(entry)),
    platform,
  );
}

/**
 * The value variables of a run whose environment is env: SECRET, the names its marker records, and
 * profileVars (where each profile of the profiles file it reads puts its value; one that isn't text,
 * or is reserved, is passed over), each once. Pure.
 */
export function valueVarsOf(env, profileVars = [], platform = process.platform) {
  return once(
    [
      "SECRET",
      ...filledNames(env, platform),
      ...profileVars.filter((name) => typeof name === "string" && !isReserved(name)),
    ],
    platform,
  );
}

/**
 * env less every variable valueVars names, compared as the platform compares names; the rest keep their
 * spelling. When a NO_PROXY goes, the proxies' addresses go with it: left alone, they would take in what
 * its caller keeps from them, a request to this machine among it, in the clear. Pure.
 */
export function withoutValues(env, valueVars, platform = process.platform) {
  const same = comparedAs(platform);
  const out = new Set(
    valueVars.filter((name) => typeof name === "string").map(same),
  );
  const exempting = new Set(NO_PROXY.map(same));
  if (Object.keys(env).some((name) => exempting.has(same(name)) && out.has(same(name))))
    for (const name of PROXIES) out.add(same(name));
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !out.has(same(name))),
  );
}

/**
 * Whether a held URL check goes without its caller's proxy because a NO_PROXY is a value variable: the
 * caller (env) has Node's fetch use a proxy it names, and leaving valueVars out takes a NO_PROXY, the
 * proxy's address with it (withoutValues). Pure.
 */
export function losesProxy(env, valueVars, platform = process.platform) {
  const same = comparedAs(platform);
  const left = withoutValues(env, valueVars, platform);
  const named = (names, from) => Object.keys(from).filter((name) => names.map(same).includes(same(name)));
  return (
    Object.entries(env).some(([name, value]) => same(name) === "NODE_USE_ENV_PROXY" && value === "1") &&
    named(PROXIES.filter((name) => !/^ALL_/i.test(name)), env).length > 0 &&
    named(NO_PROXY, env).length > named(NO_PROXY, left).length
  );
}

/**
 * The command's environment: env, with the value in name and the marker naming what was filled for
 * it, env's own marker's names first, then name, each once. Every other spelling of either name is
 * dropped first, so the one set here is the one the command reads: on Windows every one Node would take
 * for it, which folds the case of all letters and not ASCII's alone; elsewhere there is none. Pure.
 */
export function commandEnv(env, name, value, platform = process.platform) {
  const folded = (key) => (platform === "win32" ? key.toUpperCase() : key);
  const filled = once([...filledNames(env, platform), name], platform);
  const kept = Object.entries(env).filter(
    ([key]) => folded(key) !== folded(name) && folded(key) !== FILLED,
  );
  return {
    ...Object.fromEntries(kept),
    [name]: value,
    [FILLED]: filled.join(","),
  };
}
