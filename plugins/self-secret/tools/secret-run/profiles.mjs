// A profile names what a secret is for: the variable a command reads it
// from, the form's words, the page where the key is made, the check it must
// pass, and what else to redact.
//
// A run reads one profiles file: the one it names with --profiles; else,
// when SELF_SECRET_HOME is set, secret-profiles.json in that folder; else
// the person's own, secret-profiles.json in the trust root (where.mjs).
// Nothing of anyone's ships with the plugin but `generic` and an example
// (profiles.example.json, beside this file). `generic` is built in: it takes
// its prompt and check from the command line, and a file can't redefine it.
// A profile may take its shape, spacesInside and redaction patterns from a
// pattern (patterns.mjs) by naming it.
//
// Only the person's own file says where a value may go without asking.
// A profile from any other file (--profiles, or a folder SELF_SECRET_HOME
// names) may have no command check, and its HTTP check, like generic's
// --check-url, goes only to this machine, a built-in vendor host
// (VENDOR_HOSTS, check.mjs) or a host on the check hosts of the person's
// own file (CHECK_HOSTS), and sets no header that names a site
// (ADDRESSING_HEADERS). The list is read from that file alone, never from
// the file the run reads. Only the built-in generic takes its prompt and
// check from the command line: a file's profile that says fromCommandLine
// is refused.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CHECK_HOSTS,
  addressingHeader,
  assertCheckable,
  hostEntryProblem,
  unlistedHost,
} from "./check.mjs";
import {
  FILLED,
  isLookup,
  isPlace,
  isRestored,
  valueVarsOf,
  windowsName,
} from "./env.mjs";
import { assertShape, resolvePattern } from "./patterns.mjs";
import { redactor } from "./redact.mjs";
import {
  PROFILES_NAME,
  assertOwn,
  nativePath,
  ownProfilesPath,
  stateFolder,
  trustRoot,
} from "./where.mjs";

export { nativePath };

/** A mistake in how the tool was called: said, and exit 64. */
export class UsageError extends Error {}

/** No profile of that name in the profiles file: the one refusal --use-hold passes over (secret-run.mjs). */
export class NoSuchProfile extends UsageError {}

/** The built-in profile whose prompt and check are the command line's. */
export const GENERIC = "generic";

const BUILT_IN = {
  [GENERIC]: {
    title: "A secret for one command",
    envVar: "SECRET",
    fromCommandLine: true,
  },
};

/** A profile's name: also the name of its hold's file, so nothing but these. */
export const PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Why the trust root can't be found: said where the person's own file would be named. */
const NO_ROOT =
  "your account's home folder couldn't be read, so there is no profiles file of your own";

/** The person's own profiles file, as a refusal names it. */
const ownFileWords = () => ownProfilesPath() ?? `none: ${NO_ROOT}`;

/**
 * The profiles file a run reads: { path, folder, own }. The one --profiles
 * names (file); else, when SELF_SECRET_HOME is set (env), secret-profiles.json
 * in that folder; else the person's own, in the trust root. own is true for
 * the last alone; folder is the one checked with the file (none for
 * --profiles).
 */
export function profilesSource(file, env = process.env) {
  if (file !== undefined)
    return { path: nativePath(file), folder: null, own: false };
  if (env.SELF_SECRET_HOME) {
    const folder = stateFolder(env);
    return { path: join(folder, PROFILES_NAME), folder, own: false };
  }
  const root = trustRoot();
  if (root === null)
    throw new UsageError(`${NO_ROOT}; name one with --profiles <file>`);
  return { path: join(root, PROFILES_NAME), folder: root, own: true };
}

/** The profiles file a run reads (profilesSource). */
export function profilesPath(file) {
  return profilesSource(file).path;
}

/**
 * The file's JSON object, after its folder and it are found the person's
 * own to change (where.mjs, trustRefusal). A file that isn't there is {}
 * when missing is true, else a refusal. valueVars are what Windows
 * PowerShell's environment leaves out (assertOwn).
 */
function readOwned({ path, folder }, { missing, valueVars, what = "the profiles" } = {}) {
  try {
    assertOwn(
      [
        ...(folder ? [{ path: folder, what: "the state folder" }] : []),
        { path, what: "the profiles file" },
      ],
      { valueVars },
    );
  } catch (err) {
    throw new UsageError(err.message);
  }
  let raw = {};
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    if (!(err.code === "ENOENT" && missing))
      throw new UsageError(`couldn't read ${what} in ${path}: ${err.message}`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    throw new UsageError(
      `the profiles in ${path} are not an object of profiles by name`,
    );
  return raw;
}

/**
 * Every profile, by name: the built-in generic, then the file's. The
 * person's own file, or one in a folder SELF_SECRET_HOME names, before they
 * make it, holds none; a file named with --profiles must be there. A profile
 * says where a paste goes and what runs, so the file, and the folder it is
 * in, must be the person's own to change (where.mjs, trustRefusal), or none
 * is read.
 */
export function loadProfiles(file) {
  const source = profilesSource(file);
  const { path } = source;
  const raw = readOwned(source, { missing: file === undefined });
  // Keys that start with $ are notes, and the check hosts (CHECK_HOSTS): never a profile.
  const named = Object.entries(raw).filter(([name]) => !name.startsWith("$"));
  if (named.some(([name]) => name === GENERIC))
    throw new UsageError(
      `${path} has a profile named ${GENERIC}, which is built in; give yours another name`,
    );
  return { ...BUILT_IN, ...Object.fromEntries(named) };
}

/**
 * The check hosts: the list under CHECK_HOSTS in the person's own profiles
 * file (the trust root's), never in any other. None when there is no root,
 * no file or no list. A list that isn't one of host names (hostEntryProblem)
 * is refused, naming each entry that isn't and why. valueVars are what
 * Windows PowerShell's environment leaves out (assertOwn).
 */
export function checkHosts({ valueVars } = {}) {
  const root = trustRoot();
  if (root === null) return [];
  const path = join(root, PROFILES_NAME);
  const raw = readOwned(
    { path, folder: root },
    { missing: true, valueVars, what: "the check hosts" },
  );
  const list = raw[CHECK_HOSTS];
  if (list === undefined) return [];
  if (!Array.isArray(list))
    throw new UsageError(
      `the check hosts in ${path} (${CHECK_HOSTS}) are not a list of host names`,
    );
  const wrong = list
    .map((entry, i) => [entry, hostEntryProblem(entry), i])
    .filter(([, problem]) => problem !== null)
    .map(
      ([entry, problem, i]) =>
        `${typeof entry === "string" ? JSON.stringify(entry.slice(0, 80)) : `entry ${i + 1}`} (${problem})`,
    );
  if (wrong.length)
    throw new UsageError(
      `the check hosts in ${path} (${CHECK_HOSTS}) hold what isn't a host name: ${wrong.join(", ")}`,
    );
  return list;
}

/** "Name: value" pairs from --check-header, as headers. */
function headersFrom(lines = []) {
  const headers = {};
  for (const line of lines) {
    const at = line.indexOf(":");
    const name = at < 0 ? "" : line.slice(0, at).trim();
    if (!name)
      throw new UsageError(`--check-header takes "Name: value", not ${line}`);
    headers[name] = line.slice(at + 1).trim();
  }
  return headers;
}

/** The flags only the generic profile takes. */
export const GENERIC_ONLY = [
  "prompt",
  "env-var",
  "check-url",
  "check-header",
  "check-status",
  "check-cmd",
  "no-check",
  "shape",
  "shape-says",
  "spaces-inside",
  "url",
];

/**
 * The page where the person makes the key, which the form links to: an
 * address new URL reads, https, with no user name or password in it. A
 * refusal never says the address back, which may carry one.
 */
function assertUrl(url) {
  if (url === null) return;
  if (typeof url !== "string" || !URL.canParse(url))
    throw new Error("its url isn't an address");
  const parsed = new URL(url);
  if (parsed.protocol !== "https:")
    throw new Error(
      `its url is ${parsed.protocol.slice(0, -1)}; it must be https`,
    );
  if (parsed.username || parsed.password)
    throw new Error(
      "its url has a user name or password in it; give the page's address alone",
    );
}

/**
 * The profile a run uses, checked whole before any form opens. flags are
 * the parsed command-line options; file, the --profiles file if one was
 * named.
 */
export function resolveProfile(name, flags = {}, file) {
  const all = loadProfiles(file);
  if (!PROFILE_NAME.test(name) || !Object.hasOwn(all, name))
    throw new NoSuchProfile(
      `there is no profile named ${name}; there are: ${Object.keys(all).join(", ")}. Add yours to ${profilesPath(file)} (the self-secret README, Profiles).`,
    );
  const p = all[name];
  if (p === null || typeof p !== "object" || Array.isArray(p))
    throw new UsageError(`the ${name} profile is not an object`);
  // Only the built-in generic takes its prompt and check from the command line: never a file's profile.
  const fromCommandLine = p === BUILT_IN[GENERIC];
  if (!fromCommandLine && p.fromCommandLine)
    throw new UsageError(
      `the ${name} profile says fromCommandLine, which only the built-in ${GENERIC} is: give the profile its own prompt and check, or use ${GENERIC}`,
    );
  // A pattern named: its shape, spacesInside and redaction patterns are the
  // profile's, which then gives no shape or spacesInside of its own.
  let pattern = null;
  if (p.pattern !== undefined) {
    const own = ["shape", "spacesInside"].find((k) => p[k] !== undefined);
    if (own)
      throw new UsageError(
        `the ${name} profile names the pattern ${p.pattern} and its own ${own}; the pattern gives it`,
      );
    try {
      pattern = resolvePattern(p.pattern);
    } catch (err) {
      throw new UsageError(`the ${name} profile: ${err.message}`);
    }
  }
  // The profile's own redaction patterns: its pattern's first, then any it adds.
  const ownRedact = [...(pattern?.redact ?? []), ...(p.redact ?? [])];
  const profile = {
    name,
    title: p.title ?? name,
    envVar: p.envVar,
    prompt: p.prompt,
    url: p.url ?? null,
    check: p.check ?? null,
    shape: pattern ? pattern.shape : (p.shape ?? null),
    spacesInside: pattern ? pattern.spacesInside : p.spacesInside === true,
    redact: [...ownRedact, ...(flags.redact ?? [])],
  };

  if (fromCommandLine) {
    if (!flags.prompt)
      throw new UsageError(`the ${name} profile needs --prompt <text>`);
    profile.prompt = flags.prompt;
    if (flags["env-var"]) profile.envVar = flags["env-var"];
    const given = ["check-url", "check-cmd", "no-check"].filter(
      (f) => flags[f],
    );
    if (given.length !== 1)
      throw new UsageError(
        `the ${name} profile needs one of --check-url, --check-cmd or --no-check`,
      );
    if (flags["check-url"])
      profile.check = {
        type: "http",
        method: "GET",
        url: flags["check-url"],
        headers: headersFrom(flags["check-header"]),
        expectStatus: (flags["check-status"] ?? ["200"]).map(Number),
      };
    else if (flags["check-cmd"])
      profile.check = { type: "command", shell: flags["check-cmd"] };
    else profile.check = null;
    if (Boolean(flags.shape) !== Boolean(flags["shape-says"]))
      throw new UsageError(
        `--shape and --shape-says go together: the pattern, and the words that say it ("start with ghp_ and have no spaces")`,
      );
    if (flags.shape)
      profile.shape = { pattern: flags.shape, says: flags["shape-says"] };
    if (flags["spaces-inside"]) profile.spacesInside = true;
    if (flags.url !== undefined) profile.url = flags.url;
  } else {
    const misplaced = GENERIC_ONLY.find((f) => flags[f] !== undefined);
    if (misplaced)
      throw new UsageError(
        `--${misplaced} is for the generic profile; ${name} carries its own`,
      );
    if (!p.check)
      throw new UsageError(
        `the ${name} profile has no check; give it one in ${profilesPath(file)}`,
      );
  }

  if (
    typeof profile.envVar !== "string" ||
    !/^[A-Za-z_][A-Za-z0-9_]*$/.test(profile.envVar)
  )
    throw new UsageError(
      `the ${name} profile's variable name ${profile.envVar} is not one`,
    );
  // On every platform, so that a profile works the same everywhere; names compared as Windows does.
  if (isRestored(profile.envVar))
    throw new UsageError(
      `the ${name} profile's variable ${profile.envVar} can't hold a secret: ${/^NODE_/i.test(profile.envVar) ? "" : "on Windows, "}every program secret-run starts is given that variable back, so its value couldn't be kept out of them. Name another variable.`,
    );
  if (isLookup(profile.envVar))
    throw new UsageError(
      `the ${name} profile's variable ${profile.envVar} can't hold a secret: Windows finds the program to run by that variable, so it has to stay as it is. Name another variable.`,
    );
  if (isPlace(profile.envVar))
    throw new UsageError(
      `the ${name} profile's variable ${profile.envVar} can't hold a secret: the folder secret-run keeps its files in is found by that variable, so a secret-run inside the command would take the value for a folder's name. Name another variable.`,
    );
  if (windowsName(profile.envVar) === FILLED)
    throw new UsageError(
      `the ${name} profile's variable ${profile.envVar} can't hold a secret: it is secret-run's own, naming the variables it filled for a command. Name another variable.`,
    );
  if (typeof profile.prompt !== "string" || !profile.prompt)
    throw new UsageError(`the ${name} profile has no prompt`);
  const source = profilesSource(file);
  // Where the value may go is the person's own file's to say: a profile from any other file may run no
  // command with it, and only generic, from the command line, has a command check of no file's. Said
  // before the check is held to its form, so the words are these.
  const own = source.own && !fromCommandLine;
  if (!own && !fromCommandLine && profile.check?.type === "command")
    throw new UsageError(
      `the ${name} profile comes from ${source.path}, not from your own profiles file, and its check is a command, which runs only from your own: put the profile in your own profiles file (${ownFileWords()}), or ask the person to`,
    );
  // Nor may its HTTP check name the site it goes to in a header, which an edge serving many sites
  // could route by in place of the URL's host (check.mjs, ADDRESSING_HEADERS).
  const addressing = !own && profile.check?.type === "http" ? addressingHeader(profile.check) : null;
  if (addressing !== null)
    throw new UsageError(
      `the ${name} profile's check sets a ${JSON.stringify(addressing.slice(0, 40))} header, which only a check from your own profiles file may: it can send the request to another site than the one its URL names. Leave it out, or put the profile in your own profiles file (${ownFileWords()})`,
    );
  try {
    assertCheckable(profile.check);
    assertShape(profile.shape);
    assertUrl(profile.url);
    redactor("", profile.redact);
  } catch (err) {
    throw new UsageError(`the ${name} profile: ${err.message}`);
  }
  // Its HTTP check, and generic's --check-url, go only to this machine, a built-in vendor host (check.mjs,
  // VENDOR_HOSTS) or a host the person listed; the list is read only when it is the last of those left.
  if (!own && profile.check?.type === "http" && unlistedHost(profile.check.url, []) !== null) {
    const hosts = checkHosts({
      valueVars: valueVarsOf(
        process.env,
        Object.values(all).map((q) => q?.envVar),
      ),
    });
    const host = unlistedHost(profile.check.url, hosts);
    if (host !== null)
      throw new UsageError(
        `the ${name} profile's check goes to ${host}, which isn't this machine, a built-in vendor host or a host on your list: add ${host} to the check hosts in your profiles file (${ownFileWords()}), use one of your own profiles, or run with --no-check`,
      );
  }
  // The file it comes from, when that isn't the person's own: the form says so. generic is built in.
  profile.from = own || fromCommandLine ? null : source.path;
  profile.fromCommandLine = fromCommandLine;
  // What a hold of this profile is held for: its variable, its check, the
  // shape a value must have and its own patterns. A hold serves only callers
  // whose profile matches. The title, prompt and url are only what the form
  // shows, and change nothing about the value held, so they are not in it.
  // A pattern's parts count as the profile's own, so naming a pattern that
  // says what a profile spelled out leaves its fingerprint as it was.
  profile.fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        envVar: profile.envVar,
        check: profile.check,
        shape: profile.shape,
        spacesInside: profile.spacesInside,
        redact: ownRedact,
      }),
    )
    .digest("base64url");
  return profile;
}
