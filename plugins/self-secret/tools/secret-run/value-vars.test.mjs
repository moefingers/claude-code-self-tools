// No process secret-run starts, other than the command it was asked to run, gets a value variable
// (env.mjs): SECRET, a name the marker (SECRET_RUN_FILLED) records, or where a profile of the profiles
// file the run reads puts its value. One exception: Windows PowerShell's first run comes before that
// file is read, so it does get a profile's variable that is in the caller's environment. The broker
// takes its short list less them (hold.mjs); a browser, a check's command and Windows PowerShell take
// the caller's environment less them. Each command secret-run runs gets the marker, so a run nested
// inside it knows what an outer run filled, whatever profiles file the outer run read. A profile may
// not put its value in a variable a program is given back, nor in one by which Windows finds it, nor in
// one the state folder is found by.
//
//   node --test plugins/self-secret/tools/secret-run/value-vars.test.mjs

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { delimiter, dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { HELD_CHECK, HELD_DIRECT } from "./broker.mjs";
import {
  FILLED,
  LOOKUP,
  NO_CURRENT_FOLDER,
  PLACES,
  RESTORED,
  closeCurrentFolder,
  commandEnv,
  filledNames,
  heedsNoCurrentFolder,
  losesProxy,
  valueVarsOf,
  withoutValues,
} from "./env.mjs";
import { htmlEscape } from "./form.mjs";
import { BROKER_ENV, exchange, holdsDir, liveHold, readHold } from "./hold.mjs";
import { UsageError, resolveProfile } from "./profiles.mjs";
import {
  FAKE,
  SECRET_RUN,
  WRONG,
  assertNoLeak,
  cancelUrl,
  defaultRoot,
  fakeCheck,
  launch,
  ownRoot,
  ownState,
  page,
  post,
  rootedCli,
  scratch,
  watch,
  withOpener,
} from "./testkit.mjs";
import { aclEnv, stateFolder, windowsAcl } from "./where.mjs";

/** A made-up value, built here, at run time. */
const madeUp = (what) => `made-up-${what}-${randomBytes(6).toString("hex")}+/=x`;
/** What the probe profiles' checks pass, and their holds keep. */
const PROBE_VALUE = madeUp("probe");
/** A proxy's address with its password, made up and built here: what an outer run puts in HTTPS_PROXY. */
const OUTER_PROXY = ["http", "://u:", randomBytes(8).toString("hex"), "@proxy.invalid:3128"].join("");
/** What an outer profile of another profiles file puts in NO_PROXY. */
const OUTER_NO_PROXY = madeUp("no-proxy");
/** What a hold whose profile is in no file the inner run reads puts in TZ. */
const OUTER_TZ = madeUp("zone");
/** In SECRET, where a generic run puts its value. */
const IN_SECRET = madeUp("generic");
/** What an outer run filled, for a run without a hold, in a name its marker records. */
const OUTER_PLAIN = madeUp("plain");
/** In a variable a profile of the inner run's file puts its value in. */
const IN_PROFILE_VAR = madeUp("profile-var");
/** What an outer run filled, for the browser's run. */
const OUTER_BROWSER = madeUp("browser");
/** Every made-up value, one a line, in this order: the scripts read them from a file by their place. */
const VALUES = [
  PROBE_VALUE,
  OUTER_PROXY,
  OUTER_NO_PROXY,
  OUTER_TZ,
  IN_SECRET,
  OUTER_PLAIN,
  IN_PROFILE_VAR,
  OUTER_BROWSER,
];

/**
 * A command check that says, as its first line (what the key reached), what the environment it runs
 * in holds: each name it is given set or unset, and how many variables hold any of the made-up
 * values. It passes the value on the file's first line, and no other.
 * argv: <values file> <name>...
 */
const PROBE = `
import { readFileSync } from "node:fs";
const [file, ...names] = process.argv.slice(2);
const values = readFileSync(file, "utf8").split("\\n");
process.stdin.setEncoding("utf8");
let given = "";
for await (const chunk of process.stdin) given += chunk;
if (given !== values[0]) {
  console.error("not the value");
  process.exit(1);
}
const held = Object.values(process.env).filter((v) => values.some((x) => v.includes(x))).length;
console.log(names.map((n) => n + (process.env[n] === undefined ? " unset" : " set")).join(", ") + "; made-up values held: " + held);
`;

/**
 * A command that says which made-up value each variable it names holds (its line in the file, from
 * 0, or -1 for another, or unset), and what its marker says, then prints each value that is set as
 * it is, in base64 and in hex, for the runs around it to mask. argv: <values file> <name>...
 */
const SWEEP = `
import { readFileSync } from "node:fs";
const [file, ...names] = process.argv.slice(2);
const values = readFileSync(file, "utf8").split("\\n");
const which = (n) => (process.env[n] === undefined ? "unset" : String(values.indexOf(process.env[n])));
console.log("SEEN " + names.map((n) => n + "=" + which(n)).join(" "));
console.log("FILLED=" + (process.env.SECRET_RUN_FILLED ?? "unset"));
for (const n of names) {
  const v = process.env[n];
  if (v === undefined) continue;
  console.log(n + " as it is " + v);
  console.log(n + " base64 " + Buffer.from(v).toString("base64") + " hex " + Buffer.from(v).toString("hex"));
}
`;

/** A name in the spelling Windows would also take: each word's first letter in upper case, the rest in lower. */
const titled = (name) =>
  name.toLowerCase().replace(/(^|_)[a-z]/g, (s) => s.toUpperCase());
/** The marker's name in two other spellings, and the variable the paths reach PowerShell in: built here. */
const FILLED_LOWER = FILLED.toLowerCase();
const FILLED_TITLED = titled(FILLED);
const TRUST = ["SECRET", "RUN", "TRUST", "PATHS"].join("_");

let tmp;
let values;
let sweep;
let inner;
let other;
let foreign;
/** The runs' state folder, and the environment that puts it there: their profiles are their roots' own (ownState). */
let own;
let state;
let home;
let bin;
let stale;
let refused;
let seenBy;

before(() => {
  tmp = scratch();
  values = tmp.file("values.txt", VALUES.join("\n"));
  const probe = tmp.file("probe.mjs", PROBE);
  sweep = tmp.file("sweep.mjs", SWEEP);
  const node = process.execPath;
  /** The probe as a profile's check, saying of these names whether each is set. */
  const probing = (...names) => ({
    type: "command",
    argv: [node, probe, values, ...names],
  });
  /** A check that passes any value. */
  const any = { type: "command", argv: [node, "-e", ""] };
  // Each profiles file below is the person's own profiles file of a trust root of its own (rootedCli):
  // a command check runs only from there.
  // The inner run's profiles file: it names none of HTTPS_PROXY, NO_PROXY and TZ.
  inner = ownRoot(join(tmp.dir, "inner"), {
    "probe-a": {
      envVar: "PROBE_A_KEY",
      prompt: "Paste the probe key.",
      check: probing("HTTPS_PROXY", "SECRET", FILLED, "PATH"),
    },
    "probe-b": {
      envVar: "PROBE_B_KEY",
      prompt: "Paste the probe key.",
      check: probing("NO_PROXY", "SECRET", FILLED, "PATH"),
    },
    "probe-c": {
      envVar: "PROBE_C_KEY",
      prompt: "Paste the probe key.",
      check: probing("TZ", "SECRET", FILLED, "PATH"),
    },
    // A run without a hold: its check runs in secret-run's own process.
    "plain-probe": {
      envVar: "PLAIN_KEY",
      prompt: "Paste the probe key.",
      check: probing("OUTER_PLAIN_KEY", "SECRET", "PROBE_A_KEY", "ORDINARY_DUMMY", "PATH"),
    },
    // For the held check that fails: a profile of its own, so no other test's hold stands in.
    "held-probe": {
      envVar: "HELD_PROBE_KEY",
      prompt: "Paste the probe key.",
      check: probing("PATH"),
    },
    // For the browser's runs: it passes any value, and none is pasted.
    "browser-probe": { envVar: "BROWSER_KEY", prompt: "Paste nothing.", check: any },
  });
  // Another profiles file than the inner run's.
  other = ownRoot(join(tmp.dir, "other"), {
    "other-outer": { envVar: "NO_PROXY", prompt: "Paste the outer value.", check: any },
  });
  // The profile of a hold whose profile is in no file the inner run reads.
  foreign = ownRoot(join(tmp.dir, "foreign"), {
    foreign: { envVar: "TZ", prompt: "Paste the outer value.", check: any },
  });
  // A profiles file with a stale entry naming PATH, which no run of this version takes (profiles.mjs),
  // beside probes of its own.
  stale = ownRoot(join(tmp.dir, "stale"), {
    "stale-path": { envVar: "PATH", prompt: "Paste nothing.", check: any },
    "stale-held": { envVar: "STALE_HELD_KEY", prompt: "Paste the probe key.", check: probing("PATH") },
    "stale-plain": { envVar: "STALE_PLAIN_KEY", prompt: "Paste the probe key.", check: probing("PATH") },
    "stale-browser": { envVar: "STALE_BROWSER_KEY", prompt: "Paste nothing.", check: any },
  });
  // A profile --use-hold must refuse, not pass over: its variable is one Windows puts back.
  refused = tmp.file(
    "refused.json",
    JSON.stringify({
      "temp-key": { envVar: "TEMP", prompt: "Paste the key.", check: any },
    }),
  );
  own = ownState(join(tmp.dir, "local"));
  state = own.home;
  home = join(state, "secret-run");
  bin = join(tmp.dir, "bin");
  mkdirSync(bin, { mode: 0o700 });
  // The stand-in browser: on Linux secret-run starts xdg-open, found by PATH (form.mjs, openCommand).
  // It writes the address it is given where the testkit's opener does (nextForm reads it there), and
  // the environment it was given, whole, once.
  seenBy = join(tmp.dir, "browser-env.txt");
  const xdgOpen = join(bin, "xdg-open");
  writeFileSync(
    xdgOpen,
    `#!/bin/sh\nprintf '%s\\n' "$1" >> "$SECRET_PASTE_TEST_OPENED"\nenv > '${seenBy}.part' && mv '${seenBy}.part' '${seenBy}'\n`,
  );
  chmodSync(xdgOpen, 0o755);
});

after(() => {
  // Whatever a failed test left running ends here: the brokers this file started, by their own records.
  const dir = holdsDir(home);
  if (existsSync(dir))
    for (const name of readdirSync(dir)) {
      try {
        const { pid } = JSON.parse(readFileSync(join(dir, name), "utf8"));
        process.kill(pid);
      } catch {
        // already gone
      }
    }
  tmp.cleanup();
});

/** secret-run with this trust root (an empty one when none is named), its profiles its own, its state folder state. */
const run = (args, env = {}, root = defaultRoot()) =>
  launch(SECRET_RUN, args, { root, env: { ...own.env, ...env } });
const node = process.execPath;

/** The next form a run opened (its address given to the stand-in opener or browser), of those not yet seen; seen takes it. */
async function nextForm(cli, seen, ms = 30_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const fresh = cli.formUrls().find((url) => !seen.has(url));
    if (fresh) {
      seen.add(fresh);
      return fresh;
    }
    if (cli.child.exitCode !== null || Date.now() > deadline)
      throw new Error(`no form came:\n${cli.stdout}\n${cli.stderr}`);
    await sleep(50);
  }
}

/** Answers the run's next form with the value, which it takes. */
async function answer(cli, seen, value) {
  const url = await nextForm(cli, seen);
  const accepted = await post(url, { v: value });
  assert.match(accepted.body, /Received\./, "the form took the value");
}

/**
 * The environment the stand-in browser was given by the run, as { got, text }: got by name, text as
 * env printed it. The run's form is cancelled once the browser has started; it exits 1.
 */
async function browserSaw(cli, what) {
  const url = await nextForm(cli, new Set());
  const deadline = Date.now() + 15_000;
  while (!existsSync(seenBy) && Date.now() < deadline) await sleep(50);
  await post(cancelUrl(url), {});
  assert.equal((await cli.done).code, 1, what);
  assert.ok(existsSync(seenBy), `the stand-in browser was started (${what})`);
  const text = readFileSync(seenBy, "utf8");
  rmSync(seenBy);
  const got = Object.fromEntries(
    text
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
  return { got, text };
}

/** Whether a test may start the stand-in browser: secret-run starts xdg-open on Linux alone. */
const noStandIn =
  process.platform === "linux"
    ? false
    : "a stand-in xdg-open on PATH is how the browser is seen, and secret-run starts xdg-open on Linux alone";

async function endHolds(...names) {
  for (const name of names) {
    const ended = await run(["--end-hold", name]).done;
    assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  }
}

test("the value variables: SECRET, the names the marker records, and the profiles' variables, each once, as the platform compares names", () => {
  const rows = [
    {
      what: "elsewhere: the marker's entries that are names, each once, as written",
      platform: "linux",
      env: { [FILLED]: "HTTPS_PROXY, TZ ,HTTPS_PROXY,,9bad,two words", [FILLED_LOWER]: "NOT_READ" },
      profileVars: ["GH_TOKEN", null, 5, "TZ", "gh_token"],
      want: ["SECRET", "HTTPS_PROXY", "TZ", "GH_TOKEN", "gh_token"],
    },
    {
      what: "Windows: the marker in any spelling, and names once without case",
      platform: "win32",
      env: { [FILLED_TITLED]: "Https_Proxy,TZ", [FILLED]: "https_proxy,No_Proxy" },
      profileVars: ["secret", "GH_TOKEN", "gh_token"],
      want: ["SECRET", "Https_Proxy", "TZ", "No_Proxy", "GH_TOKEN"],
    },
    {
      what: "no marker, no profiles: SECRET alone",
      platform: "linux",
      env: { PATH: "/usr/bin" },
      profileVars: [],
      want: ["SECRET"],
    },
    {
      what: "elsewhere: a stale marker or profile naming one of the eleven, in any case, names none of them",
      platform: "linux",
      env: { [FILLED]: "PATH,Path,TEMP,OUTER_KEY,windir" },
      profileVars: ["PATH", "path", "SystemRoot", "USERPROFILE", "GH_TOKEN"],
      want: ["SECRET", "OUTER_KEY", "GH_TOKEN"],
    },
    {
      what: "Windows: the same",
      platform: "win32",
      env: { [FILLED_TITLED]: "Path,Outer_Key,HomeDrive" },
      profileVars: ["PATH", "Temp", "GH_TOKEN"],
      want: ["SECRET", "Outer_Key", "GH_TOKEN"],
    },
    {
      what: "a stale marker or profile naming what Node gives back, or what finds the program, names none of them",
      platform: "linux",
      env: { [FILLED]: "NODE_V8_COVERAGE,ComSpec,OUTER_KEY,pathext" },
      profileVars: [...LOOKUP, "Node_V8_Coverage", NO_CURRENT_FOLDER, "GH_TOKEN"],
      want: ["SECRET", "OUTER_KEY", "GH_TOKEN"],
    },
    {
      what: "a stale marker or profile naming what the state folder is found by, or the marker, names none of them",
      platform: "linux",
      env: { [FILLED]: `HOME,Self_Secret_Home,OUTER_KEY,${FILLED},${FILLED_LOWER}` },
      profileVars: [...PLACES, "home", "LocalAppData", FILLED, "GH_TOKEN"],
      want: ["SECRET", "OUTER_KEY", "GH_TOKEN"],
    },
    {
      what: "Windows: the same",
      platform: "win32",
      env: { [FILLED_TITLED]: `LocalAppData,Outer_Key,${FILLED_TITLED}` },
      profileVars: [...PLACES, FILLED_LOWER, "GH_TOKEN"],
      want: ["SECRET", "Outer_Key", "GH_TOKEN"],
    },
  ];
  assert.deepEqual(
    rows.map(({ what, env, profileVars, platform }) => [what, valueVarsOf(env, profileVars, platform)]),
    rows.map(({ what, want }) => [what, want]),
  );
  assert.deepEqual(filledNames({ [FILLED]: "A,B" }, "linux"), ["A", "B"]);
});

test("a process's environment less the value variables keeps everything else, each in its own spelling", () => {
  const V = madeUp("table");
  const OTHER = madeUp("other-case");
  const rows = [
    {
      what: "elsewhere: names as written",
      platform: "linux",
      env: { https_proxy: "http://p.example:3128", HTTPS_PROXY: V, SECRET: V, secret: OTHER, DISPLAY: ":99" },
      leaveOut: ["SECRET", "HTTPS_PROXY"],
      want: { https_proxy: "http://p.example:3128", secret: OTHER, DISPLAY: ":99" },
    },
    {
      what: "Windows: names without case",
      platform: "win32",
      env: { Path: "C:\\Windows", Https_Proxy: V, Secret: V, LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" },
      leaveOut: ["SECRET", "HTTPS_PROXY", null],
      want: { Path: "C:\\Windows", LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" },
    },
    {
      what: "with a NO_PROXY left out, the proxies' addresses go too, in either case, and nothing else does",
      platform: "linux",
      env: { no_proxy: V, NO_PROXY: V, HTTP_PROXY: V, http_proxy: V, HTTPS_PROXY: V, https_proxy: V, ALL_PROXY: V, all_proxy: V, FTP_PROXY: V, DISPLAY: ":99" },
      leaveOut: ["no_proxy"],
      want: { NO_PROXY: V, FTP_PROXY: V, DISPLAY: ":99" },
    },
    {
      what: "Windows: the same, without case",
      platform: "win32",
      env: { No_Proxy: V, Http_Proxy: V, https_proxy: V, All_Proxy: V, Path: "C:\\Windows" },
      leaveOut: ["NO_PROXY"],
      want: { Path: "C:\\Windows" },
    },
    {
      what: "a proxy's address left out alone takes nothing with it, nor does a NO_PROXY that isn't set",
      platform: "linux",
      env: { HTTP_PROXY: V, HTTPS_PROXY: V, NO_PROXY: V },
      leaveOut: ["HTTPS_PROXY", "no_proxy"],
      want: { HTTP_PROXY: V, NO_PROXY: V },
    },
  ];
  assert.deepEqual(
    rows.map(({ what, env, leaveOut, platform }) => [what, withoutValues(env, leaveOut, platform)]),
    rows.map(({ what, want }) => [what, want]),
  );
});

test("the command's environment has the value, and the marker naming what was filled: its caller's, then its own, each once", () => {
  const V = madeUp("command");
  const OLD = madeUp("old");
  const rows = [
    {
      what: "elsewhere: the variable set as written; another case is another variable",
      platform: "linux",
      env: { PATH: "/usr/bin", GH_TOKEN: OLD, gh_token: OLD, [FILLED]: "A_KEY,,bad name,A_KEY" },
      name: "GH_TOKEN",
      want: { PATH: "/usr/bin", gh_token: OLD, GH_TOKEN: V, [FILLED]: "A_KEY,GH_TOKEN" },
    },
    {
      what: "Windows: every other spelling of the variable and of the marker gone, so the ones set are read",
      platform: "win32",
      env: { Path: "C:\\Windows", gh_token: OLD, [FILLED_TITLED]: "Outer_Key,Gh_Token" },
      name: "GH_TOKEN",
      want: { Path: "C:\\Windows", GH_TOKEN: V, [FILLED]: "Outer_Key,Gh_Token" },
    },
    {
      what: "no marker yet: the variable alone",
      platform: "linux",
      env: {},
      name: "PROBE_KEY",
      want: { PROBE_KEY: V, [FILLED]: "PROBE_KEY" },
    },
    {
      what: "a stale marker naming one of the eleven passes on without it",
      platform: "linux",
      env: { PATH: "/usr/bin", [FILLED]: "PATH,A_KEY,Temp" },
      name: "PROBE_KEY",
      want: { PATH: "/usr/bin", PROBE_KEY: V, [FILLED]: "A_KEY,PROBE_KEY" },
    },
    {
      what: "a marker naming itself passes on without it",
      platform: "linux",
      env: { [FILLED]: `${FILLED},A_KEY` },
      name: "PROBE_KEY",
      want: { PROBE_KEY: V, [FILLED]: "A_KEY,PROBE_KEY" },
    },
    {
      what: "Windows: a spelling only Unicode's rules make the same goes too, as Node would pass one of the two",
      platform: "win32",
      env: { "PROBE_\u017fTRAY": OLD, [FILLED.replace("S", "\u017f")]: "B_KEY", [FILLED]: "A_KEY" },
      name: "probe_stray",
      want: { probe_stray: V, [FILLED]: "A_KEY,probe_stray" },
    },
    {
      what: "elsewhere: such a spelling is another variable, and stays",
      platform: "linux",
      env: { "PROBE_\u017fTRAY": OLD },
      name: "PROBE_STRAY",
      want: { "PROBE_\u017fTRAY": OLD, PROBE_STRAY: V, [FILLED]: "PROBE_STRAY" },
    },
  ];
  assert.deepEqual(
    rows.map(({ what, env, name, platform }) => [what, commandEnv(env, name, V, platform)]),
    rows.map(({ what, want }) => [what, want]),
  );
});

test("Windows PowerShell gets the caller's environment less SECRET and the marker's names, less PSModulePath, with its paths", () => {
  const V = madeUp("acl");
  const rows = [
    {
      what: "Windows",
      platform: "win32",
      env: {
        Path: "C:\\Windows\\system32",
        SystemRoot: "C:\\Windows",
        PSModulePath: "C:\\x",
        Secret: V,
        [FILLED_TITLED]: "Outer_Key,HTTPS_PROXY",
        OUTER_KEY: V,
        https_proxy: V,
        [titled(TRUST)]: "C:\\planted",
        APPDATA: "C:\\Users\\u\\AppData\\Roaming",
      },
      want: {
        Path: "C:\\Windows\\system32",
        SystemRoot: "C:\\Windows",
        [FILLED_TITLED]: "Outer_Key,HTTPS_PROXY",
        APPDATA: "C:\\Users\\u\\AppData\\Roaming",
        [TRUST]: "C:\\a\nC:\\b",
      },
    },
  ];
  assert.deepEqual(
    rows.map(({ what, env, platform }) => [what, aclEnv(env, ["C:\\a", "C:\\b"], platform)]),
    rows.map(({ what, want }) => [what, want]),
  );
  // A later run, once the profiles file has been read, leaves out the run's own value variables.
  assert.deepEqual(
    aclEnv(
      { Path: "C:\\Windows", GH_TOKEN: V, Secret: V, APPDATA: "C:\\Users\\u" },
      ["C:\\a"],
      "win32",
      ["SECRET", "GH_TOKEN"],
    ),
    { Path: "C:\\Windows", APPDATA: "C:\\Users\\u", [TRUST]: "C:\\a" },
  );
});

test("a profile may not put its value in a variable Windows puts back, one a program or the state folder is found by, nor in the marker, in any case, on every platform", () => {
  const file = tmp.file(
    "restored.json",
    JSON.stringify(
      Object.fromEntries(
        [...RESTORED, ...LOOKUP, ...PLACES, "SystemRoot", "Path", FILLED, "secret_run_filled", "HTTPS_PROXY", "https_proxy", "NO_PROXY", "TZ", "Self_Secret_Home", "localappdata", "xdg_state_home", "Home"].map(
          // A check of this machine, which a profile of any file may have: the variable is what is asked here.
          (envVar, i) => [
            `p${i}`,
            { envVar, prompt: "Paste it.", check: { type: "http", url: "http://127.0.0.1:9/" } },
          ],
        ),
      ),
    ),
  );
  const outcome = (name, flags = {}, from = file) => {
    try {
      return `ok ${resolveProfile(name, flags, from).envVar}`;
    } catch (err) {
      assert.ok(err instanceof UsageError, err.message);
      return /every program secret-run starts is given that variable back/.test(err.message)
        ? "refused: Windows puts it back"
        : /Windows finds the program to run by that variable/.test(err.message)
          ? "refused: it finds the program"
          : /the folder secret-run keeps its files in is found by that variable/.test(err.message)
            ? "refused: it finds the state folder"
            : /secret-run's own, naming the variables it filled/.test(err.message)
              ? "refused: the marker"
              : `refused: ${err.message}`;
    }
  };
  const back = "refused: Windows puts it back";
  const finds = "refused: it finds the program";
  const place = "refused: it finds the state folder";
  /** Where the names that follow the three lists begin, in the file above. */
  const then = RESTORED.length + LOOKUP.length + PLACES.length;
  assert.deepEqual(
    [
      ...RESTORED.map((_, i) => [RESTORED[i], outcome(`p${i}`)]),
      ...LOOKUP.map((name, i) => [name, outcome(`p${RESTORED.length + i}`)]),
      ...PLACES.map((name, i) => [name, outcome(`p${RESTORED.length + LOOKUP.length + i}`)]),
      ["SystemRoot", outcome(`p${then}`)],
      ["Path", outcome(`p${then + 1}`)],
      [FILLED, outcome(`p${then + 2}`)],
      ["secret_run_filled", outcome(`p${then + 3}`)],
      ["HTTPS_PROXY", outcome(`p${then + 4}`)],
      ["https_proxy", outcome(`p${then + 5}`)],
      ["NO_PROXY", outcome(`p${then + 6}`)],
      ["TZ", outcome(`p${then + 7}`)],
      ["Self_Secret_Home", outcome(`p${then + 8}`)],
      ["localappdata", outcome(`p${then + 9}`)],
      ["xdg_state_home", outcome(`p${then + 10}`)],
      ["Home", outcome(`p${then + 11}`)],
      ...PLACES.map((name) => [
        `generic --env-var ${name}`,
        outcome("generic", { prompt: "x", "no-check": true, "env-var": name }),
      ]),
      ["generic --env-var ComSpec", outcome("generic", { prompt: "x", "no-check": true, "env-var": "ComSpec" })],
      ["generic --env-var node_v8_coverage", outcome("generic", { prompt: "x", "no-check": true, "env-var": "node_v8_coverage" })],
      ["generic --env-var Temp", outcome("generic", { prompt: "x", "no-check": true, "env-var": "Temp" })],
      ["generic --env-var HTTPS_PROXY", outcome("generic", { prompt: "x", "no-check": true, "env-var": "HTTPS_PROXY" })],
    ],
    [
      ...RESTORED.map((name) => [name, back]),
      ...LOOKUP.map((name) => [name, finds]),
      ...PLACES.map((name) => [name, place]),
      ["SystemRoot", back],
      ["Path", back],
      [FILLED, "refused: the marker"],
      ["secret_run_filled", "refused: the marker"],
      ["HTTPS_PROXY", "ok HTTPS_PROXY"],
      ["https_proxy", "ok https_proxy"],
      ["NO_PROXY", "ok NO_PROXY"],
      ["TZ", "ok TZ"],
      ["Self_Secret_Home", place],
      ["localappdata", place],
      ["xdg_state_home", place],
      ["Home", place],
      ...PLACES.map((name) => [`generic --env-var ${name}`, place]),
      ["generic --env-var ComSpec", finds],
      ["generic --env-var node_v8_coverage", back],
      ["generic --env-var Temp", back],
      ["generic --env-var HTTPS_PROXY", "ok HTTPS_PROXY"],
    ],
  );
  assert.deepEqual(
    [...RESTORED],
    ["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "PATH", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERDOMAIN", "USERNAME", "USERPROFILE", "WINDIR", "NODE_V8_COVERAGE"],
    "libuv's eleven, and Node's own",
  );
  assert.deepEqual([...LOOKUP], ["COMSPEC", "PATHEXT", "NODEFAULTCURRENTDIRECTORYINEXEPATH"]);
  assert.deepEqual([...PLACES], ["SELF_SECRET_HOME", "LOCALAPPDATA", "XDG_STATE_HOME", "HOME"]);
});

test("every variable the state folder is found by is one no profile may put its value in", () => {
  // Asked of the rule itself: the variables it reads are noted as it reads them.
  const read = new Set();
  const noting = (env) => new Proxy(env, { get: (from, name) => (read.add(name), from[name]) });
  for (const platform of ["win32", "linux", "darwin"])
    for (const env of [{}, { SELF_SECRET_HOME: "/x" }, { LOCALAPPDATA: "C:\\x" }, { XDG_STATE_HOME: "/x" }, { XDG_STATE_HOME: "x" }])
      stateFolder(noting(env), platform, "/home/u");
  // Where there is no XDG_STATE_HOME the folder is under the home folder, which os.homedir finds by HOME, and on Windows by USERPROFILE.
  assert.deepEqual([...read].sort(), ["LOCALAPPDATA", "SELF_SECRET_HOME", "XDG_STATE_HOME"]);
  for (const name of [...read, "HOME", "USERPROFILE"])
    assert.throws(
      () => resolveProfile("generic", { prompt: "x", "no-check": true, "env-var": name }, tmp.file("none.json", "{}")),
      UsageError,
      name,
    );
});

/**
 * What a probe profile's check, in the inner broker, reports when the broker took none of the
 * values: the name the outer run filled, SECRET and the marker unset, PATH set.
 */
const clean = (name) =>
  `${name} unset, SECRET unset, ${FILLED} unset, PATH set; made-up values held: 0`;

describe("a nested run strips a name an outer run filled, even when that name isn't in the inner run's profiles file", () => {
  /**
   * Runs `<outer...> -- secret-run <probe> --hold 1 -- sweep <name> <probe's variable>`, the outer run
   * with outerRoot's profiles and the inner with inner's, answering the outer form (when there is one)
   * and then the inner. Checks the inner broker's own check (its probe) and what the command through
   * the inner hold had.
   */
  async function nested({ outer, outerRoot, outerValue, name, probe, probeVar, outerForm = true }) {
    // The name is on the broker's list: the list alone would have let it through.
    assert.ok(BROKER_ENV.includes(name), `${name} is on BROKER_ENV`);
    const cli = run(
      [
        ...outer,
        "--",
        node,
        rootedCli(inner),
        probe,
        "--hold",
        "1",
        "--",
        node,
        sweep,
        values,
        name,
        probeVar,
      ],
      { SECRET: IN_SECRET },
      outerRoot,
    );
    try {
      const seen = new Set();
      if (outerForm) await answer(cli, seen, outerValue);
      await answer(cli, seen, PROBE_VALUE);
      const { code, stdout, stderr } = await cli.done;
      assert.equal(code, 0, stderr);
      assert.ok(
        stderr.includes(`the key works; it reached ${clean(name)}.`),
        `the inner broker's check reports the outer value left out:\n${stderr}`,
      );
      assert.match(
        stdout,
        new RegExp(`^SEEN ${name}=${VALUES.indexOf(outerValue)} ${probeVar}=0$`, "m"),
        "the command through the inner hold had both values, from its caller",
      );
      assert.match(
        stdout,
        new RegExp(`^FILLED=${name},${probeVar}$`, "m"),
        "the command's marker names what each run filled",
      );
      assertNoLeak(stdout + stderr, outerValue);
      assertNoLeak(stdout + stderr, PROBE_VALUE);
    } finally {
      // A route that fails leaves no run, and no hold of its own, for a later test to find.
      if (cli.child.exitCode === null) cli.child.kill();
      await cli.done;
      await endHolds(probe);
    }
  }

  test("a generic outer run with --env-var HTTPS_PROXY", async () => {
    await nested({
      outer: ["generic", "--prompt", "Paste the outer proxy address.", "--no-check", "--env-var", "HTTPS_PROXY"],
      outerValue: OUTER_PROXY,
      name: "HTTPS_PROXY",
      probe: "probe-a",
      probeVar: "PROBE_A_KEY",
    });
  });

  test("an outer profile from another profiles file than the inner run's", async () => {
    await nested({
      outer: ["other-outer"],
      outerRoot: other,
      outerValue: OUTER_NO_PROXY,
      name: "NO_PROXY",
      probe: "probe-b",
      probeVar: "PROBE_B_KEY",
    });
  });

  test("an outer --use-hold of a hold whose profile isn't in the inner run's file", async () => {
    try {
      const held = run(["foreign", "--hold", "1", "--", node, "-e", ""], {}, foreign);
      await answer(held, new Set(), OUTER_TZ);
      const started = await held.done;
      assert.equal(started.code, 0, started.stderr);
      await nested({
        outer: ["foreign", "--use-hold"],
        outerValue: OUTER_TZ,
        name: "TZ",
        probe: "probe-c",
        probeVar: "PROBE_C_KEY",
        outerForm: false,
      });
    } finally {
      await endHolds("foreign");
    }
  });
});

test("a run without a hold: its check's command has none of the value variables and every other variable, and its command has the marker", async () => {
  const ordinary = `ordinary-${randomBytes(4).toString("hex")}`;
  const cli = run(
    ["plain-probe", "--", node, sweep, values, "OUTER_PLAIN_KEY", "PLAIN_KEY", "ORDINARY_DUMMY"],
    {
      [FILLED]: "OUTER_PLAIN_KEY,,not a name,PLAIN_KEY",
      OUTER_PLAIN_KEY: OUTER_PLAIN,
      SECRET: IN_SECRET,
      PROBE_A_KEY: IN_PROFILE_VAR,
      ORDINARY_DUMMY: ordinary,
    },
    inner,
  );
  await answer(cli, new Set(), PROBE_VALUE);
  const { code, stdout, stderr } = await cli.done;
  assert.equal(code, 0, stderr);
  assert.ok(
    stderr.includes(
      "the key works; it reached OUTER_PLAIN_KEY unset, SECRET unset, PROBE_A_KEY unset, ORDINARY_DUMMY set, PATH set; made-up values held: 0.",
    ),
    `the check's command, in secret-run's own process, reports what it had:\n${stderr}`,
  );
  assert.match(
    stdout,
    new RegExp(`^SEEN OUTER_PLAIN_KEY=${VALUES.indexOf(OUTER_PLAIN)} PLAIN_KEY=0 ORDINARY_DUMMY=-1$`, "m"),
    "the command has its caller's environment and the value",
  );
  assert.match(stdout, /^FILLED=OUTER_PLAIN_KEY,PLAIN_KEY$/m, "the caller's names, then its own, each once");
  assertNoLeak(stdout + stderr, PROBE_VALUE);
});

test("a held command check that fails says that a held check has only the broker's list", async () => {
  const cli = run(["held-probe", "--hold", "1", "--", node, "-e", ""], {}, inner);
  const url = await nextForm(cli, new Set());
  await post(url, { v: WRONG });
  const refused = (await page(url)).body;
  assert.ok(refused.includes(htmlEscape(HELD_CHECK)), refused);
  await cli.waitFor(/that key didn't work \(the check command exited 1: not the value; a held check has only the broker's list of variables\); the form asks again\./);
  await post(cancelUrl(url), {});
  assert.equal((await cli.done).code, 1);
});

test(
  "the browser gets the caller's environment less the value variables, with and without a hold",
  { skip: noStandIn },
  async () => {
    for (const how of [[], ["--hold", "1"]]) {
      const cli = run(
        ["browser-probe", ...how, "--", node, "-e", ""],
        {
          // The testkit's stand-in opener stands aside: this test opens the platform's own.
          SECRET_PASTE_OPENER: "",
          PATH: `${bin}${delimiter}${process.env.PATH}`,
          DISPLAY: ":99",
          [FILLED]: "OUTER_BROWSER_KEY",
          OUTER_BROWSER_KEY: OUTER_BROWSER,
          SECRET: IN_SECRET,
          PROBE_A_KEY: IN_PROFILE_VAR,
        },
        inner,
      );
      const { got, text } = await browserSaw(cli, how.join(" ") || "no hold");
      const names = ["OUTER_BROWSER_KEY", "SECRET", "PROBE_A_KEY", "DISPLAY", FILLED];
      assert.deepEqual(
        [how.join(" "), names.map((n) => [n, got[n] ?? "unset"]), "PATH" in got],
        [
          how.join(" "),
          [
            ["OUTER_BROWSER_KEY", "unset"],
            ["SECRET", "unset"],
            ["PROBE_A_KEY", "unset"],
            ["DISPLAY", ":99"],
            [FILLED, "OUTER_BROWSER_KEY"],
          ],
          true,
        ],
      );
      assert.deepEqual(
        VALUES.map((v, place) => [place, text.includes(v)]).filter(([, held]) => held),
        [],
        "made-up values the browser's environment held, by their place in VALUES",
      );
    }
  },
);

test("a stale profile or marker naming PATH leaves PATH in the broker's, a plain check's and the browser's environment", async (t) => {
  // PATH, in the caller's environment, starts with the stand-in's folder: the browser's run finds
  // xdg-open there only if PATH reaches it.
  const env = { [FILLED]: "PATH,Temp", PATH: `${bin}${delimiter}${process.env.PATH}` };
  const held = run(["stale-held", "--hold", "1", "--", node, "-e", ""], env, stale);
  try {
    await answer(held, new Set(), PROBE_VALUE);
    const { code, stderr } = await held.done;
    assert.equal(code, 0, stderr);
    assert.ok(
      stderr.includes("the key works; it reached PATH set; made-up values held: 0."),
      `the broker's check has PATH:\n${stderr}`,
    );
  } finally {
    if (held.child.exitCode === null) held.child.kill();
    await held.done;
    await endHolds("stale-held");
  }
  const plain = run(["stale-plain", "--", node, "-e", ""], env, stale);
  await answer(plain, new Set(), PROBE_VALUE);
  const ran = await plain.done;
  assert.equal(ran.code, 0, ran.stderr);
  assert.ok(
    ran.stderr.includes("the key works; it reached PATH set; made-up values held: 0."),
    `a plain check's command has PATH:\n${ran.stderr}`,
  );
  await t.test("the browser", { skip: noStandIn }, async () => {
    const cli = run(["stale-browser", "--", node, "-e", ""], { ...env, SECRET_PASTE_OPENER: "" }, stale);
    const { got } = await browserSaw(cli, "a stale PATH");
    assert.equal(got.PATH, env.PATH, "the browser has the caller's PATH");
  });
});

test("--use-hold passes over a name that is no profile here, and no other refusal", async () => {
  const refusal = await run(["temp-key", "--profiles", refused, "--use-hold", "--", node, "-e", ""]).done;
  assert.equal(refusal.code, 64, refusal.stderr);
  assert.match(refusal.stderr, /the temp-key profile's variable TEMP can't hold a secret/);
  assert.doesNotMatch(refusal.stderr, /no active hold/);
  const elsewhere = await run(["nowhere", "--profiles", refused, "--use-hold", "--", node, "-e", ""]).done;
  assert.equal(elsewhere.code, 1, elsewhere.stderr);
  assert.match(elsewhere.stderr, /no active hold for nowhere/, "a name that is no profile here: the hold's own is used");
});

test("--use-hold refuses generic first and plainly, with or without generic's own flags", async () => {
  for (const extra of [[], ["--prompt", "x"]]) {
    const r = await run(["generic", "--use-hold", ...extra, "--", node, "-e", ""]).done;
    assert.equal(r.code, 64, r.stderr);
    assert.match(r.stderr, /a hold is for a named profile, never generic: generic runs once/, extra.join(" "));
    assert.doesNotMatch(r.stderr, /needs --prompt|means nothing with --use-hold/, extra.join(" "));
  }
});

test("Windows PowerShell and taskkill.exe get the environment less the value variables, and the run hands its own on", () => {
  // LOAD-BEARING: held as text, since no test here may start PowerShell or taskkill.
  const here = dirname(fileURLToPath(import.meta.url));
  const source = (file) => readFileSync(join(here, file), "utf8");
  assert.match(
    windowsAcl.toString(),
    /env: aclEnv\(process\.env, paths, process\.platform, valueVars\),/,
    "PowerShell's environment is aclEnv's",
  );
  assert.match(
    source("where.mjs"),
    /acl: \(paths\) => windowsAcl\(paths, valueVars\),/,
    "assertOwn hands the run's value variables to PowerShell",
  );
  assert.match(
    source("check.mjs"),
    /function killTree\(child, env\) \{[\s\S]*?spawnSync\(taskkill, \[[^\]]*\], \{[^}]*\benv,[^}]*\}\);/,
    "taskkill gets the check's environment",
  );
  assert.match(source("check.mjs"), /if \(child\.pid\) killTree\(child, env\);/, "a check out of time hands it on");
  assert.match(
    source("check.mjs"),
    /const options = \{\r?\n\s+env,\r?\n/,
    "the check's command gets it",
  );
  assert.match(source("hold.mjs"), /assertOwn\(\[\{ path: state, what: "the state folder" \}\], \{ valueVars \}\);/);
  const cli = source("../secret-run.mjs");
  assert.match(cli, /holdHome\(\{ valueVars: runValueVars\(profilesFile\) \}\)/, "--use-hold's state folder");
  assert.match(cli, /holdHome\(\{ valueVars \}\)/, "--hold's state folder");
  assert.match(
    cli,
    /const CALLER_ENV = \{ \.\.\.process\.env \};\r?\ncloseCurrentFolder\(\);/,
    "secret-run keeps its caller's environment, then the current folder out (current-folder.test.mjs sees it on Windows)",
  );
  assert.match(
    cli,
    /openBrowser\(url, \{ valueVars, callerEnv: CALLER_ENV \}\);/,
    "the browser's environment is the caller's, as it was before the current folder was kept out",
  );
});

test("on Windows a program named without a folder is kept out of the current folder by the variable Windows reads for it; elsewhere nothing is set", () => {
  assert.deepEqual(
    ["win32", "linux", "darwin"].map((platform) => closeCurrentFolder({ PATH: "x" }, platform)),
    [{ PATH: "x", [NO_CURRENT_FOLDER]: "1" }, { PATH: "x" }, { PATH: "x" }],
  );
  assert.equal(NO_CURRENT_FOLDER, "NoDefaultCurrentDirectoryInExePath", "Windows' own name for it");
});

/** A profiles file of its own for one test: these profiles, each with a command check or the one it gives. */
const profilesOf = (name, profiles) => tmp.file(name, JSON.stringify(profiles));

/** secret-run started with exactly this environment laid over this process's, less the names in drop. */
function runWith(args, set, drop) {
  const env = withOpener({ ...process.env, SELF_SECRET_HOME: state, ...set });
  for (const name of drop) if (!Object.hasOwn(set, name)) delete env[name];
  return watch(spawn(node, [rootedCli(defaultRoot()), ...args], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true }), env);
}

test("the broker isn't given NODE_V8_COVERAGE, which Node would otherwise hand on to it", async () => {
  const probe = join(tmp.dir, "probe.mjs");
  // The person's own profiles file of a root of its own: a command check runs only from there.
  const root = ownRoot(join(tmp.dir, "coverage"), {
    "coverage-held": {
      envVar: "COVERAGE_KEY",
      prompt: "Paste the probe key.",
      check: { type: "command", argv: [node, probe, values, "NODE_V8_COVERAGE", "PATH"] },
    },
  });
  const cli = run(
    ["coverage-held", "--hold", "1", "--", node, "-e", ""],
    { NODE_V8_COVERAGE: join(tmp.dir, "coverage-out") },
    root,
  );
  try {
    await answer(cli, new Set(), PROBE_VALUE);
    const { code, stderr } = await cli.done;
    assert.equal(code, 0, stderr);
    assert.ok(
      stderr.includes("the key works; it reached NODE_V8_COVERAGE unset, PATH set; made-up values held: 0."),
      stderr,
    );
  } finally {
    if (cli.child.exitCode === null) cli.child.kill();
    await cli.done;
    await endHolds("coverage-held");
  }
});

/** The proxy variables, in both cases: what a test sets, it sets alone. */
const PROXY_NAMES = ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY"].flatMap((n) => [n, n.toLowerCase()]);

test("a profile in NO_PROXY never sends a held check of this machine to the caller's proxy: no check is made while it is set", async () => {
  const seen = [];
  const proxy = createServer((req, res) => {
    seen.push(`${req.method} ${req.url} ${req.headers.authorization ?? ""}`);
    res.writeHead(502).end();
  });
  proxy.on("connect", (req, socket) => {
    seen.push(`CONNECT ${req.url}`);
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  const check = await fakeCheck(FAKE);
  const file = profilesOf("no-proxy.json", {
    "takes-no-proxy": { envVar: "NO_PROXY", prompt: "Paste it.", check: { type: "command", argv: [node, "-e", ""] } },
    "beside-no-proxy": {
      envVar: "BESIDE_KEY",
      prompt: "Paste it.",
      check: { type: "http", url: check.url, headers: { Authorization: "Bearer {value}" }, reached: "project {project.name}" },
    },
  });
  const cli = runWith(
    ["beside-no-proxy", "--profiles", file, "--hold", "1", "--", node, "-e", ""],
    {
      NODE_USE_ENV_PROXY: "1",
      HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}`,
      NO_PROXY: "127.0.0.1",
    },
    PROXY_NAMES,
  );
  try {
    // While the caller's Node uses a proxy, no check is made at all (check.mjs, routingSetting): refused
    // before any form, so nothing of it reaches the proxy, or this machine's endpoint.
    const { code, stderr } = await cli.done;
    assert.deepEqual(
      {
        code,
        refused: /the beside-no-proxy profile's check isn't made while (NODE_USE_ENV_PROXY|HTTP_PROXY) is set/.test(stderr),
        forms: cli.formUrls().length,
        proxied: seen,
        asked: check.hits.length,
      },
      { code: 64, refused: true, forms: 0, proxied: [], asked: 0 },
    );
  } finally {
    if (cli.child.exitCode === null) cli.child.kill();
    await cli.done;
    await endHolds("beside-no-proxy");
    await check.close();
    proxy.closeAllConnections();
    await new Promise((r) => proxy.close(r));
  }
});

test("a request whose environment isn't an object of strings is refused, nothing runs, and the hold goes on", async () => {
  const ran = join(tmp.dir, "ran-with-a-bad-environment");
  const cli = run(["held-probe", "--hold", "1", "--", node, "-e", ""], {}, inner);
  try {
    await answer(cli, new Set(), PROBE_VALUE);
    assert.equal((await cli.done).code, 0, cli.stderr);
    const record = readHold(home, "held-probe");
    const request = { op: "run", argv: [node, "-e", `require("node:fs").writeFileSync(${JSON.stringify(ran)}, "")`], cwd: tmp.dir, redact: [] };
    const bad = [
      undefined,
      null,
      true,
      5,
      "abc",
      "",
      [],
      ["x"],
      [["PATH", "x"]],
      { A: 5 },
      { A: null },
      { A: true },
      { A: ["x"] },
      { A: {} },
      { A: { toString: 1 } },
      { PATH: "/usr/bin", A: "x", B: 0 },
      { [FILLED]: { toString: 1 } },
      { [FILLED]: 5 },
      { [FILLED]: ["A"] },
    ];
    const seen = [];
    for (const env of bad) {
      const r = await exchange(record, { ...request, env });
      seen.push([JSON.stringify(env), r.error, r.message, r.exit]);
    }
    assert.deepEqual(
      seen,
      bad.map((env) => [JSON.stringify(env), "refused", "the request's environment can't be read", null]),
    );
    assert.equal(existsSync(ran), false, "no command ran");
    const live = await liveHold(home, "held-probe");
    assert.equal(live?.status?.uses, 1, "the broker still answers, and none of them was a use");
    // One that is an environment, odd names and all, is the command's.
    const good = await exchange(record, { ...request, env: { ...process.env, "AN ODD NAME": "x", AN_EMPTY_ONE: "" } });
    assert.deepEqual([good.error, good.exit], [null, { code: 0, signal: null }]);
    assert.equal(existsSync(ran), true);
  } finally {
    if (cli.child.exitCode === null) cli.child.kill();
    await cli.done;
    await endHolds("held-probe");
  }
});

test("a held URL check says it went without its caller's proxy only when leaving out NO_PROXY took the proxy", () => {
  const env = { NODE_USE_ENV_PROXY: "1", HTTP_PROXY: "http://proxy.example:3128", NO_PROXY: "localhost" };
  const { NODE_USE_ENV_PROXY: _, ...unused } = env;
  const { NO_PROXY: __, ...unexempted } = env;
  const rows = [
    ["NO_PROXY is a value variable, and fetch uses the proxy", env, ["NO_PROXY"], "linux", true],
    ["Windows: the same, without case", { Node_Use_Env_Proxy: "1", https_proxy: "x", No_Proxy: "y" }, ["no_proxy"], "win32", true],
    ["elsewhere, the other case is another variable", env, ["no_proxy"], "linux", false],
    ["NO_PROXY is a value variable and isn't set", unexempted, ["NO_PROXY"], "linux", false],
    ["another variable is left out", { ...env, OTHER: "x" }, ["OTHER"], "linux", false],
    ["no proxy is named", { NODE_USE_ENV_PROXY: "1", NO_PROXY: "localhost", ALL_PROXY: "x" }, ["NO_PROXY"], "linux", false],
    ["fetch uses none", unused, ["NO_PROXY"], "linux", false],
    ["the proxy's own address is the value variable", env, ["HTTP_PROXY"], "linux", false],
  ];
  assert.deepEqual(
    rows.map(([what, from, vars, platform]) => [what, losesProxy(from, vars, platform)]),
    rows.map(([what, , , , want]) => [what, want]),
  );
});

/** libuv's versions, and whether a Node on each heeds NO_CURRENT_FOLDER on Windows: from 1.48.0 on. */
const UV = [
  ["1.44.2", false],
  ["1.46.0", false],
  ["1.47.0", false],
  ["1.48.0", true],
  ["1.51.0", true],
  ["1.51.9", true],
  ["1.100.0", true],
  ["2.0.0", true],
  ["0.48.0", false],
  // What isn't a version is taken for an earlier one.
  [undefined, false],
  [null, false],
  ["", false],
  ["1.51.x", false],
  ["1.48", false],
  ["1.48.0-dev", false],
  ["v1.48.0", false],
  [" 1.48.0", false],
  ["1.48.0\n2.0.0", false],
  ["latest", false],
  [1.51, false],
];

test("on Windows a libuv before 1.48.0, or one that can't be read, doesn't keep the current folder out; elsewhere nothing needs to", () => {
  assert.deepEqual(
    UV.map(([uv]) => [uv, ...["win32", "linux", "darwin"].map((platform) => heedsNoCurrentFolder(uv, platform))]),
    UV.map(([uv, want]) => [uv, want, true, true]),
  );
});

test("on Windows with an earlier libuv every run is refused before any form opens, and what runs nothing still answers", async () => {
  // Stands in for that Node: the two things secret-run asks of it, set before it starts.
  const as = (uv) =>
    tmp.file(
      `as-${uv}.cjs`,
      `Object.defineProperty(process, "platform", { value: "win32" });
Object.defineProperty(process, "versions", { value: { ...process.versions, uv: ${JSON.stringify(uv)} } });`,
    );
  // A state folder that isn't there: nothing in it to look at, on this stand-in for Windows.
  const env = { ...process.env, SECRET_PASTE_NO_BROWSER: "1", SELF_SECRET_HOME: join(tmp.dir, "no-state") };
  const started = (uv, args) =>
    watch(spawn(node, ["--require", as(uv), rootedCli(defaultRoot()), ...args], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true })).done;
  const command = ["--", node, "-e", ""];
  const runs = [
    // A second at most for a form, so that one that opened would fail this and not hold it up.
    ["generic", "--prompt", "x", "--no-check", "--timeout", "1", ...command],
    ["nowhere", ...command],
    ["nowhere", "--hold", "1", ...command],
    ["nowhere", "--use-hold", ...command],
  ];
  for (const args of runs) {
    const r = await started("1.46.0", args);
    assert.deepEqual([args.join(" "), r.code, r.stdout], [args.join(" "), 64, ""]);
    assert.match(r.stderr, /on Windows secret-run needs Node\.js 22 or later, and this is v\d+\./, args.join(" "));
    assert.doesNotMatch(r.stderr, /the form for|\?n=/, args.join(" "));
  }
  for (const [args, says] of [
    [["--list"], /^generic  SECRET/],
    [["--hold-status"], /^No active holds\.$/m],
    [["--end-hold", "nowhere"], /^No active hold for nowhere\.$/m],
    [["--help"], /^secret-run <profile>/],
  ]) {
    const r = await started("1.46.0", args);
    assert.equal(r.code, 0, `${args.join(" ")}: ${r.stderr}`);
    assert.match(r.stdout, says);
  }
  // The stand-in with a libuv that heeds it gets past the refusal, so it is the version that was refused.
  // Its program is a .exe, which the stand-in's Windows search finds on any host; no hold, so it never runs.
  const later = await started("1.48.0", ["nowhere", "--use-hold", "--", tmp.file("stand-in.exe", "")]);
  assert.equal(later.code, 1, later.stderr);
  assert.match(later.stderr, /no active hold for nowhere/);
});
