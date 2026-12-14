// A hold's broker starts with only what it needs (hold.mjs, BROKER_ENV): never a value another run
// put in its caller's environment, never a variable a profile puts its value in, and never SECRET.
// So a hold started inside another secret's run keeps no copy of that secret for its whole hold.
// Its checks still run there, and the commands run through a hold still take their own caller's
// environment.
//
//   node --test plugins/self-secret/tools/secret-run/broker-env.test.mjs

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { FILLED, NO_CURRENT_FOLDER } from "./env.mjs";
import { BROKER_ENV, brokerEnv, holdFile, holdsDir } from "./hold.mjs";
import {
  FAKE,
  SECRET_RUN,
  assertNoLeak,
  fakeCheck,
  launch,
  ownRoot,
  ownState,
  post,
  rootedCli,
  scratch,
} from "./testkit.mjs";

/** A made-up value, built here, at run time. */
const madeUp = (what) => `made-up-${what}-${randomBytes(6).toString("hex")}+/=x`;
/** The probe profile's value: what its check passes, and what its hold keeps. */
const PROBE_VALUE = madeUp("probe");
/** In SECRET, where a generic run puts its value. */
const IN_SECRET = madeUp("generic");
/** In a variable that no list and no profile names. */
const IN_STRAY = madeUp("stray");
/**
 * In TZ, a name the list has that the zone profile takes for its value. It stands for any such name
 * (HTTPS_PROXY holding a proxy's address with its password, say), and changes nothing here but how
 * secret-run's own clock reads.
 */
const IN_TZ = madeUp("zone");
/** Every made-up value, one a line, in this order: a script reads them from a file by their place. */
const VALUES = [PROBE_VALUE, FAKE, IN_SECRET, IN_STRAY, IN_TZ];
/** The caller's environment, holding the made-up values the broker must not take. */
const DUMMIES = { SECRET: IN_SECRET, STRAY_DUMMY: IN_STRAY, TZ: IN_TZ };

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
 * 0, or -1 for another, or unset), then prints each one that is set as it is, in base64 and in hex,
 * for the brokers to mask. argv: <values file> <name>...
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

/** What the probe profile's check reports from a broker that took none of the made-up values. */
const CLEAN =
  "OUTER_KEY unset, SECRET unset, STRAY_DUMMY unset, TZ unset, SELF_SECRET_HOME unset, SECRET_PASTE_NO_BROWSER unset, PATH set; made-up values held: 0";

let tmp;
let check;
let values;
let sweep;
/** The trust root, whose own profiles file holds the nested profiles: their command checks run only from there. */
let root;
/** The runs' state folder, and the environment that puts it there (ownState). */
let own;
let home;

before(async () => {
  tmp = scratch();
  check = await fakeCheck(FAKE);
  values = tmp.file("values.txt", VALUES.join("\n"));
  const probe = tmp.file("probe.mjs", PROBE);
  sweep = tmp.file("sweep.mjs", SWEEP);
  const standIn = {
    type: "http",
    url: check.url,
    headers: { Authorization: "Bearer {value}" },
    expectStatus: [200],
    reached: "project {project.name} ({project.id})",
  };
  root = ownRoot(
    join(tmp.dir, "root"),
    {
      // The outer secret, checked by the stand-in (a URL check).
      outer: { envVar: "OUTER_KEY", prompt: "Paste the outer key.", check: standIn },
      // The hold started inside the outer one's run: its check is the probe, run in its broker.
      probe: {
        envVar: "PROBE_KEY",
        prompt: "Paste the probe key.",
        check: {
          type: "command",
          argv: [
            process.execPath,
            probe,
            values,
            "OUTER_KEY",
            "SECRET",
            "STRAY_DUMMY",
            "TZ",
            "SELF_SECRET_HOME",
            "SECRET_PASTE_NO_BROWSER",
            "PATH",
          ],
        },
      },
      // Never held: it names TZ for its value, so no broker takes TZ.
      zone: { envVar: "TZ", prompt: "Paste the zone key.", check: standIn },
      // The probe again, as a shell command that finds node by PATH.
      shelled: {
        envVar: "SHELLED_KEY",
        prompt: "Paste the shelled key.",
        check: { type: "command", shell: `node "${probe}" "${values}" PATH STRAY_DUMMY SECRET TZ` },
      },
    },
  );
  own = ownState(join(tmp.dir, "local"));
  home = join(own.home, "secret-run");
});

after(async () => {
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
  await check.close();
  tmp.cleanup();
});

const run = (args, env = {}) => launch(SECRET_RUN, args, { root, env: { ...own.env, ...env } });
const node = process.execPath;
/** secret-run as a command inside a hold's starts it: with the same trust root, or it would be the account's. */
const inner = () => rootedCli(root);

/**
 * The form a run opened, answered with the value, which it takes. A form opened by a run inside a
 * hold's command comes through that hold, so it may take longer than the testkit's 15 s to show.
 */
async function answer(cli, value) {
  const url = await cli.formUrl(30_000);
  const accepted = await post(url, { v: value });
  assert.match(accepted.body, /Held until/, "the form took the value");
}

/** Holds the outer secret, its first command an empty one; resolves what that run printed. */
async function holdOuter() {
  const cli = run(["outer", "--hold", "1", "--", node, "-e", ""]);
  await answer(cli, FAKE);
  const result = await cli.done;
  assert.equal(result.code, 0, result.stderr);
  return result;
}

async function endHolds(...names) {
  for (const name of names) {
    const ended = await run(["--end-hold", name]).done;
    assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  }
}

test("the broker's environment is the list's variables alone, never one a profile puts its value in, nor SECRET", () => {
  // Made-up, built here: what the table's secret-like names hold, and a folder for the state one.
  const IN_TABLE = madeUp("table");
  const FOLDER = madeUp("folder");
  // A list of the test's own, with SECRET and a profile's variable on it, holds those two rules
  // apart from what BROKER_ENV happens to name.
  const listedHere = ["SECRET", "PATH", "GH_TOKEN"];
  const rows = [
    {
      what: "elsewhere: names match as written",
      platform: "linux",
      valueVars: ["OUTER_KEY", "HTTPS_PROXY"],
      env: {
        PATH: "/usr/bin",
        HOME: "/home/u",
        TZ: "UTC",
        LANG: "C.UTF-8",
        https_proxy: "http://proxy.example:3128",
        HTTPS_PROXY: "http://other.example:3128",
        NO_PROXY: "localhost",
        NODE_EXTRA_CA_CERTS: "/etc/ca.pem",
        Path: "/not/listed/in/this/case",
        NODE_OPTIONS: "--inspect",
        NODE_TLS_REJECT_UNAUTHORIZED: "0",
        SECRET: IN_TABLE,
        OUTER_KEY: IN_TABLE,
        SELF_SECRET_HOME: FOLDER,
        SECRET_PASTE_NO_BROWSER: "1",
        XDG_STATE_HOME: "/x",
      },
      want: {
        PATH: "/usr/bin",
        HOME: "/home/u",
        TZ: "UTC",
        LANG: "C.UTF-8",
        https_proxy: "http://proxy.example:3128",
        NO_PROXY: "localhost",
        NODE_EXTRA_CA_CERTS: "/etc/ca.pem",
      },
    },
    {
      what: "Windows: names match without case, and keep their own spelling",
      platform: "win32",
      valueVars: ["OUTER_KEY", "https_Proxy"],
      env: {
        Path: "C:\\Windows\\system32",
        SystemRoot: "C:\\Windows",
        ComSpec: "C:\\Windows\\system32\\cmd.exe",
        PATHEXT: ".COM;.EXE;.BAT;.CMD",
        windir: "C:\\Windows",
        TEMP: "C:\\Temp",
        tmp: "C:\\Temp",
        USERPROFILE: "C:\\Users\\u",
        APPDATA: "C:\\Users\\u\\AppData\\Roaming",
        LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local",
        Http_Proxy: "http://proxy.example:3128",
        https_proxy: "http://other.example:3128",
        NODE_OPTIONS: "--inspect",
        secret: IN_TABLE,
        Outer_Key: IN_TABLE,
        PSModulePath: "C:\\x",
        SELF_SECRET_HOME: FOLDER,
      },
      want: {
        Path: "C:\\Windows\\system32",
        SystemRoot: "C:\\Windows",
        ComSpec: "C:\\Windows\\system32\\cmd.exe",
        PATHEXT: ".COM;.EXE;.BAT;.CMD",
        windir: "C:\\Windows",
        TEMP: "C:\\Temp",
        tmp: "C:\\Temp",
        USERPROFILE: "C:\\Users\\u",
        APPDATA: "C:\\Users\\u\\AppData\\Roaming",
        LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local",
        Http_Proxy: "http://proxy.example:3128",
        [NO_CURRENT_FOLDER]: "1",
      },
    },
    {
      what: "Windows: the current folder is kept out whatever the caller has, and whatever a profile or a marker names",
      platform: "win32",
      valueVars: [NO_CURRENT_FOLDER.toLowerCase()],
      env: { [NO_CURRENT_FOLDER.toUpperCase()]: "0", [FILLED]: NO_CURRENT_FOLDER },
      want: { [NO_CURRENT_FOLDER]: "1" },
    },
    {
      what: "Windows: a stale profile or marker naming what finds the program leaves it",
      platform: "win32",
      valueVars: ["comspec"],
      env: { ComSpec: "C:\\Windows\\system32\\cmd.exe", PATHEXT: ".EXE", [FILLED]: "PathExt" },
      want: {
        ComSpec: "C:\\Windows\\system32\\cmd.exe",
        PATHEXT: ".EXE",
        [NO_CURRENT_FOLDER]: "1",
      },
    },
    {
      what: "elsewhere: with a NO_PROXY left out, no proxy's address passes",
      platform: "linux",
      valueVars: ["NO_PROXY"],
      env: {
        PATH: "/usr/bin",
        NO_PROXY: IN_TABLE,
        no_proxy: "localhost",
        HTTP_PROXY: "http://proxy.example:3128",
        http_proxy: "http://proxy.example:3128",
        HTTPS_PROXY: "http://proxy.example:3128",
        https_proxy: "http://proxy.example:3128",
      },
      want: { PATH: "/usr/bin", no_proxy: "localhost" },
    },
    {
      what: "a NO_PROXY named but not set takes no proxy's address with it",
      platform: "linux",
      valueVars: ["NO_PROXY"],
      env: { PATH: "/usr/bin", HTTP_PROXY: "http://proxy.example:3128" },
      want: { PATH: "/usr/bin", HTTP_PROXY: "http://proxy.example:3128" },
    },
    {
      what: "Windows: only ASCII letters fold, so a name Unicode's rules alone make a listed one is not one",
      platform: "win32",
      valueVars: [],
      env: { "\u017fYSTEMROOT": "C:\\elsewhere", SYSTEMROOT: "C:\\Windows" },
      want: { SYSTEMROOT: "C:\\Windows", [NO_CURRENT_FOLDER]: "1" },
    },
    {
      what: "an envVar that isn't text (a malformed profile's) leaves nothing out",
      platform: "linux",
      valueVars: [null, 5, undefined, { envVar: "PATH" }, "TZ"],
      env: { PATH: "/usr/bin", TZ: "UTC" },
      want: { PATH: "/usr/bin" },
    },
    {
      what: "elsewhere: a name the caller's marker records is left out though listed, and the marker isn't listed",
      platform: "linux",
      valueVars: [],
      env: { PATH: "/usr/bin", NO_PROXY: IN_TABLE, no_proxy: "localhost", [FILLED]: "NO_PROXY" },
      want: { PATH: "/usr/bin", no_proxy: "localhost" },
    },
    {
      what: "Windows: the marker, in another spelling, names a listed variable in another: left out",
      platform: "win32",
      valueVars: [],
      env: { Path: "C:\\Windows", No_Proxy: IN_TABLE, [FILLED.toLowerCase()]: "no_proxy" },
      want: { Path: "C:\\Windows", [NO_CURRENT_FOLDER]: "1" },
    },
    {
      what: "a stale profile or marker naming PATH or HOME, in any case, leaves it: no run puts a value there",
      platform: "linux",
      valueVars: ["PATH", "path", "HOME", "LANG"],
      env: { PATH: "/usr/bin", HOME: "/home/u", LANG: "C", TZ: "UTC", [FILLED]: "Path,Home,TZ" },
      want: { PATH: "/usr/bin", HOME: "/home/u" },
    },
    {
      what: "elsewhere, with SECRET and a profile's variable listed: neither passes",
      platform: "linux",
      list: listedHere,
      valueVars: ["GH_TOKEN"],
      env: { SECRET: IN_TABLE, PATH: "/usr/bin", GH_TOKEN: IN_TABLE, gh_token: IN_TABLE },
      want: { PATH: "/usr/bin" },
    },
    {
      what: "Windows, with SECRET and a profile's variable listed: neither passes, in any case",
      platform: "win32",
      list: listedHere,
      valueVars: ["GH_TOKEN"],
      env: { secret: IN_TABLE, Path: "C:\\Windows", gh_token: IN_TABLE },
      want: { Path: "C:\\Windows", [NO_CURRENT_FOLDER]: "1" },
    },
  ];
  // Every row in one compare, so that a run shows each that differs.
  assert.deepEqual(
    rows.map(({ what, env, platform, valueVars, list }) => [
      what,
      brokerEnv(env, { platform, valueVars, list }),
    ]),
    rows.map(({ what, want }) => [what, want]),
  );
});

test("the list names nothing a run puts a value in, nor what would weaken the broker", () => {
  const never = [
    "NODE_OPTIONS",
    "NODE_TLS_REJECT_UNAUTHORIZED",
    "NODE_PATH",
    "SECRET",
    "SELF_SECRET_HOME",
    "SECRET_PASTE_NO_BROWSER",
    "SECRET_PASTE_OPENER",
    "SECRET_RUN_TRUST_PATHS",
  ];
  assert.deepEqual(BROKER_ENV.filter((name) => never.includes(name.toUpperCase())), []);
  assert.deepEqual(
    BROKER_ENV.filter((name) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)),
    [],
    "each a plain name",
  );
  assert.equal(new Set(BROKER_ENV).size, BROKER_ENV.length, "each once");
});

test("a hold started inside another secret's run: its broker takes none of the caller's values, as its command check says", async () => {
  const outer = await holdOuter();
  assert.match(
    outer.stderr,
    /the key works; it reached project stand-in \(fake-project-123\)\./,
    "the outer hold's URL check ran in its broker",
  );
  // secret-run outer --use-hold -- secret-run probe --hold 1 -- sweep: the probe's hold starts in a
  // process that the outer hold's broker runs, with OUTER_KEY in its environment, and the made-up
  // values of this caller's.
  const nested = run(
    [
      "outer",
      "--use-hold",
      "--",
      node,
      inner(),
      "probe",
      "--hold",
      "1",
      "--",
      node,
      sweep,
      values,
      "OUTER_KEY",
      "PROBE_KEY",
      "STRAY_DUMMY",
    ],
    DUMMIES,
  );
  await answer(nested, PROBE_VALUE);
  const { code, stdout, stderr } = await nested.done;
  assert.equal(code, 0, stderr);
  assert.ok(
    stderr.includes(`the key works; it reached ${CLEAN}.`),
    `the probe's check, in its broker, reports a clean environment:\n${stderr}`,
  );
  assert.match(
    stdout,
    /^SEEN OUTER_KEY=1 PROBE_KEY=0 STRAY_DUMMY=3$/m,
    "the command through the hold had both values, and its caller's own variable",
  );
  assertNoLeak(stdout + stderr, FAKE);
  assertNoLeak(stdout + stderr, PROBE_VALUE);
});

test(
  "that broker's environment, as the system holds it, has the list's names alone and none of the values",
  {
    skip: existsSync("/proc/self/environ")
      ? false
      : "no /proc here (Windows, macOS): the probe's line above stands for it",
  },
  () => {
    const { pid } = JSON.parse(readFileSync(holdFile(home, "probe"), "utf8"));
    const text = readFileSync(`/proc/${pid}/environ`, "utf8");
    const names = text
      .split("\0")
      .filter(Boolean)
      .map((entry) => entry.slice(0, entry.indexOf("=")));
    // Node adds these two to the environment of a child it talks to over IPC.
    const allowed = new Set([...BROKER_ENV, "NODE_CHANNEL_FD", "NODE_CHANNEL_SERIALIZATION_MODE"]);
    assert.deepEqual(names.filter((name) => !allowed.has(name)), [], "names off the list");
    assert.ok(names.includes("PATH"), "PATH came through");
    assert.deepEqual(
      VALUES.map((v, place) => [place, text.includes(v)]).filter(([, held]) => held),
      [],
      "made-up values the broker's environment holds, by their place in VALUES",
    );
  },
);

test("a command through that hold has its own caller's environment, and a marker that names this run's variable alone", async () => {
  try {
    const { code, stdout, stderr } = await run(
      ["probe", "--use-hold", "--", node, sweep, values, "OUTER_KEY", "PROBE_KEY", "STRAY_DUMMY"],
      { STRAY_DUMMY: IN_STRAY },
    ).done;
    assert.equal(code, 0, stderr);
    assert.match(
      stdout,
      /^SEEN OUTER_KEY=unset PROBE_KEY=0 STRAY_DUMMY=3$/m,
      "this caller's variable, which the broker never had, and not the outer value",
    );
    assert.match(stdout, /^FILLED=PROBE_KEY$/m, "nothing the hold's first caller was given");
    assertNoLeak(stdout + stderr, PROBE_VALUE);
  } finally {
    await endHolds("probe", "outer");
  }
});

test("the reversed nesting: both values seen, neither leaked, and each command's marker names what was filled for it", async () => {
  try {
    await holdOuter();
    // secret-run probe --hold 1 -- secret-run outer --use-hold -- sweep
    const reversed = run(
      [
        "probe",
        "--hold",
        "1",
        "--",
        node,
        inner(),
        "outer",
        "--use-hold",
        "--",
        node,
        sweep,
        values,
        "OUTER_KEY",
        "PROBE_KEY",
      ],
      DUMMIES,
    );
    await answer(reversed, PROBE_VALUE);
    const { code, stdout, stderr } = await reversed.done;
    assert.equal(code, 0, stderr);
    assert.ok(stderr.includes(`the key works; it reached ${CLEAN}.`), stderr);
    assert.match(stdout, /^SEEN OUTER_KEY=1 PROBE_KEY=0$/m, "both values");
    assert.match(stdout, /^FILLED=PROBE_KEY,OUTER_KEY$/m, "both names, the outer run's first");
    assertNoLeak(stdout + stderr, FAKE);
    assertNoLeak(stdout + stderr, PROBE_VALUE);
    const later = await run([
      "probe",
      "--use-hold",
      "--",
      node,
      sweep,
      values,
      "OUTER_KEY",
      "PROBE_KEY",
    ]).done;
    assert.equal(later.code, 0, later.stderr);
    assert.match(later.stdout, /^SEEN OUTER_KEY=unset PROBE_KEY=0$/m, "the probe's value alone");
    assert.match(later.stdout, /^FILLED=PROBE_KEY$/m, "and its name alone");
  } finally {
    await endHolds("probe", "outer");
  }
});

test("a shell command check in the broker has none of its caller's values, and finds its program by PATH", async () => {
  try {
    const cli = run(["shelled", "--hold", "1", "--", node, "-e", ""], DUMMIES);
    await answer(cli, PROBE_VALUE);
    const { code, stderr } = await cli.done;
    assert.equal(code, 0, stderr);
    assert.ok(
      stderr.includes("the key works; it reached PATH set, STRAY_DUMMY unset, SECRET unset, TZ unset; made-up values held: 0."),
      stderr,
    );
  } finally {
    await endHolds("shelled");
  }
});
