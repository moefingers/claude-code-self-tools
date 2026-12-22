// When output can't be shown safely, a run lets nothing more out, its command and what it started are
// ended, and secret-run says fixed words and exits 128. Output secret-run can't pass on, its own
// stdout or stderr having lost its reader, ends the run the same way. A hold where masking fails, or
// can't be set up for a command, ends: its value is let go, its record removed, and its caller told
// so. When masking can't be set up before a run, nothing is run. A run, or a hold, uses the masking set
// up as its value was checked, and only if it was set up for exactly the value that passed.
//
// The values and the planted errors' words are made up at run time, and each test compares them here
// or in its script and reports true or false. On Windows a stand-in takes taskkill's place, since no
// test here may start it.
//
//   node --test plugins/self-secret/tools/secret-run/masking-failure.test.mjs

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as brokerModule from "./broker.mjs";
import { exchange, holdFile } from "./hold.mjs";
import * as redact from "./redact.mjs";
import { spawnScrubbed } from "./run.mjs";
import {
  MARKER,
  SECRET_RUN,
  cancelUrl,
  defaultRoot,
  launch,
  page,
  post,
  rootedCli,
  scratch,
  watch,
  withOpener,
} from "./testkit.mjs";

const node = process.execPath;
const here = dirname(fileURLToPath(import.meta.url));
const BROKER = join(here, "broker.mjs");
const moduleUrl = (file) => pathToFileURL(join(here, file)).href;
const madeUp = () => `madeup${randomBytes(12).toString("hex")}`;

/** What the planted errors say. */
const PLANTED = madeUp();
/** A pattern the stand-in has fail on any text with TRIP in it, and one it has fail on any text. */
const TRIPS = "zz[0-9]+";
const NEVER = "zy[0-9]+";

let tmp;
let state;
let standIn;
let marker;
let holder;
/** Processes these tests started, by their pids, ended with this file should one of them still run. */
const started = new Set();

before(() => {
  tmp = scratch();
  state = join(tmp.dir, "state");
  marker = tmp.file("marker.mjs", MARKER);
  // A hold of its own, begun by beginHold with no form, its value given on its input. argv: its home,
  // its name, and how it is given masking: "another" (set up for another value), "its own", or none.
  holder = tmp.file(
    "holder.mjs",
    `import { once } from "node:events";
const { beginHold } = await import(${JSON.stringify(moduleUrl("broker.mjs"))});
const { MASKING_UNREADY, redactor } = await import(${JSON.stringify(moduleUrl("redact.mjs"))});
const [given] = await once(process.stdin, "data");
const value = given.toString().trim();
const [home, name, how] = process.argv.slice(2);
const patterns = [${JSON.stringify(TRIPS)}];
const masking =
  how === "another"
    ? { value: value + "x", red: redactor(value + "x", patterns) }
    : how === "its own"
      ? { value, red: redactor(value, patterns) }
      : null;
const began = await beginHold({
  profile: { name, envVar: "HELD_KEY", fingerprint: "f", redact: patterns },
  minutes: 5,
  value,
  home,
  ...(masking === null ? {} : { masking }),
});
console.log("BEGAN " + (began.status === "ok" ? "ok" : began.message === MASKING_UNREADY ? "unready" : "other"));
if (began.status !== "ok") process.exit(0);
`,
  );
  // Loaded into a process before its script. Both patterns fail as above. With FORMS_FAIL_AFTER, so does
  // what the value's forms are made with, once it has been given that many made-up values.
  standIn = pathToFileURL(
    tmp.file(
      "stand-in.mjs",
      `import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const spawnSync = cp.spawnSync;
cp.spawnSync = (file, ...rest) => (/taskkill\\.exe$/i.test(file) ? { status: 0 } : spawnSync(file, ...rest));
syncBuiltinESMExports();
const planted = () => Object.assign(new Error(${JSON.stringify(PLANTED)}), { code: ${JSON.stringify(PLANTED)} });
globalThis.RegExp = new Proxy(globalThis.RegExp, {
  construct(target, args) {
    const re = Reflect.construct(target, args);
    const on = { ${JSON.stringify(TRIPS)}: "TRIP", ${JSON.stringify(NEVER)}: "" }[args[0]];
    if (on === undefined) return re;
    const own = re[Symbol.replace];
    re[Symbol.replace] = function (text, by) {
      if (text.includes(on)) throw planted();
      return own.call(this, text, by);
    };
    return re;
  },
});
if (process.env.FORMS_FAIL_AFTER !== undefined) {
  const encode = globalThis.encodeURIComponent;
  let given = 0;
  globalThis.encodeURIComponent = (text) => {
    if (String(text).startsWith("madeup") && ++given > Number(process.env.FORMS_FAIL_AFTER)) throw planted();
    return encode(text);
  };
}
`,
    ),
  ).href;
});

after(() => {
  for (const pid of started)
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Gone already.
    }
  tmp.cleanup();
});

/** Whether a process is running. One that has ended and waits to be told of isn't. */
function running(pid) {
  if (process.platform !== "win32") {
    const { stdout } = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], {
      encoding: "utf8",
    });
    return /^[^Z\s]/.test((stdout ?? "").trim());
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Whether each process has ended, or does within the time. Its pid may then be another's, so it is kept no more. */
async function allEnd(pids, ms = 10_000) {
  for (let waited = 0; ; waited += 100) {
    for (const pid of pids) if (!running(pid)) started.delete(pid);
    if (!pids.some((pid) => started.has(pid))) return true;
    if (waited >= ms) return false;
    await sleep(100);
  }
}

/** Whether the text shows any of these. */
const shows = (text, ...hidden) => hidden.some((one) => text.includes(one));

/**
 * Says its pid and the value; then, once a line comes on its input, the value after `next` (TRIP,
 * where the stand-in's pattern fails). It never ends by itself.
 */
const runsOn = (name, next = "TRIP") =>
  `process.stdout.write("pid " + process.pid + "\\nbefore " + process.env.${name} + "\\n");
process.stdin.once("data", () => process.stdout.write(${JSON.stringify(next)} + " " + process.env.${name} + "\\nafter\\n"));
setInterval(() => {}, 1e6);`;

/** Whether runsOn's first output came; once it has, the line that lets it go on is written to the run's input. */
async function goOn(run) {
  const seen = await run.waitFor(/^before /m, 30_000).then(
    () => true,
    () => false,
  );
  if (seen) run.child.stdin.write("go\n");
  return seen;
}

/** What runsOn's output should be, once its masking has failed. */
const CUT_SHORT = /^pid (\d+)\r?\nbefore \[redacted\]\r?\n$/;

/** The pid runsOn said, kept to be ended with this file, or null. */
function saidPid(stdout) {
  const pid = Number(/^pid (\d+)\r?$/m.exec(stdout)?.[1] ?? 0);
  if (pid <= 1) return null;
  started.add(pid);
  return pid;
}

/** A script that starts no process: what it would start, and what would end it, are stand-ins. It prints its results, as JSON, on its last line. */
function stoodIn(body) {
  const script = tmp.file(
    "stood-in.mjs",
    `import cp from "node:child_process";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough } from "node:stream";
let next = null;
const enders = [];
cp.spawn = () => next();
cp.spawnSync = (file, args, options) => {
  enders.push({ file, args, env: options.env });
  return { status: 0, stdout: "" };
};
syncBuiltinESMExports();
const { valueVarsOf } = await import(${JSON.stringify(moduleUrl("env.mjs"))});
const { MASKING_FAILED } = await import(${JSON.stringify(moduleUrl("redact.mjs"))});
const run = await import(${JSON.stringify(moduleUrl("run.mjs"))});
const PLANTED = ${JSON.stringify(PLANTED)};
const planted = () => Object.assign(new Error(PLANTED), { code: PLANTED });
class Fake extends EventEmitter {
  // No process has it.
  pid = 2 ** 30 - 1;
  exitCode = null;
  signalCode = null;
  kills = [];
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill(signal) {
    this.kills.push(signal);
    return true;
  }
  close(code) {
    this.exitCode = code;
    this.emit("close", code, null);
  }
}
/** A redactor that passes everything on, and fails where it is told: "scrub", or a stream's "push" or "end" (0 is stdout, 1 stderr). */
const failingAt = (...where) => {
  let made = 0;
  const maybe = (at) => {
    if (where.includes(at)) throw planted();
  };
  return {
    scrub(text) {
      maybe("scrub");
      return String(text);
    },
    lines(write) {
      const n = made++;
      return {
        push(c) {
          maybe("push " + n);
          write(c);
        },
        end() {
          maybe("end " + n);
        },
      };
    },
  };
};
const begin = (make, red, more = {}) => {
  next = make;
  const said = { text: "" };
  const add = (b) => (said.text += b);
  const { done } = run.spawnScrubbed(["stand-in"], { env: { COMMAND_ONLY: "made-up" }, stdin: "ignore", ...more }, red, { out: add, err: add });
  return { done, said };
};
const soon = () => new Promise((r) => setImmediate(() => setImmediate(r)));
const out = [];
${body}
console.log("\\n" + JSON.stringify(out));
process.exit(0);
`,
  );
  const r = spawnSync(node, [script], {
    encoding: "utf8",
    timeout: 60_000,
    windowsHide: true,
  });
  assert.equal(r.status, 0, "the script ended by itself");
  return JSON.parse(r.stdout.trim().split("\n").at(-1));
}

const UNMASKED = { unmasked: true };

test("masking that fails as output arrives, on either stream, ends the run: nothing more is passed on, and its clean exit is no pass", () => {
  const out = stoodIn(`
for (const bad of [0, 1]) {
  const child = new Fake();
  const { done, said } = begin(() => child, failingAt("push " + bad));
  const streams = [child.stdout, child.stderr];
  streams[1 - bad].write("kept ");
  await soon();
  streams[bad].write("dropped ");
  await soon();
  for (const stream of streams) stream.emit("data", Buffer.from("late "));
  child.close(0);
  const r = await done;
  out.push([said.text, child.kills, streams.map((s) => s.destroyed), r]);
  out.push([run.exitCodeOf(r), run.failureOf("NAME", r) === MASKING_FAILED, run.maskedFailureOf("NAME", r, failingAt("scrub")) === MASKING_FAILED]);
}
out.push(enders.length);`);
  assert.deepEqual(out, [
    ...Array(2)
      .fill([
        ["kept ", ["SIGKILL"], [true, true], UNMASKED],
        [128, true, true],
      ])
      .flat(),
    2,
  ]);
});

test("masking that fails as a stream ends, or as a stream itself fails, is no pass", () => {
  const out = stoodIn(`
for (const bad of [0, 1]) {
  const child = new Fake();
  const { done, said } = begin(() => child, failingAt("end " + bad));
  child.stdout.write("kept ");
  await soon();
  child.close(0);
  const r = await done;
  out.push([said.text, child.kills, r, run.exitCodeOf(r)]);
}
for (const name of ["stdout", "stderr"]) {
  const child = new Fake();
  const { done, said } = begin(() => child, failingAt("scrub"));
  child[name].destroy(planted());
  await soon();
  for (const stream of [child.stdout, child.stderr]) stream.emit("data", Buffer.from("late "));
  child.close(0);
  const r = await done;
  out.push([said.text, child.kills, r, run.exitCodeOf(r)]);
}`);
  assert.deepEqual(out, [
    ...Array(2).fill(["kept ", [], UNMASKED, 128]),
    ...Array(2).fill(["", ["SIGKILL"], UNMASKED, 128]),
  ]);
});

test("masking that fails over why a command never started, or over what is said of a run, says fixed words", () => {
  const out = stoodIn(`
const thrown = begin(() => { throw planted(); }, failingAt("scrub"));
const never = new Fake();
never.pid = undefined;
const told = begin(() => never, failingAt("scrub"));
never.emit("error", planted());
for (const { done } of [thrown, told]) {
  const r = await done;
  out.push([r, run.exitCodeOf(r)]);
}
for (const r of [{ error: PLANTED }, { lost: PLANTED }])
  out.push(run.maskedFailureOf(PLANTED, r, failingAt("scrub")) === MASKING_FAILED);
out.push(run.maskedFailureOf("NAME", { error: "ENOENT" }, failingAt()));
out.push(run.maskedFailureOf("NAME", { code: 0, signal: null }, failingAt("scrub")));`);
  // secret-run's own exit for these is 128: the CLI test below.
  assert.deepEqual(out, [
    [UNMASKED, 128],
    [UNMASKED, 128],
    true,
    true,
    "couldn't start NAME (ENOENT)",
    null,
  ]);
});

test("a command that can't be ended is still answered for", () => {
  const out = stoodIn(`
const child = new Fake();
const { done } = begin(() => child, failingAt("push 0"));
child.stdout.write("dropped");
out.push(await done, child.kills);`);
  assert.deepEqual(out, [UNMASKED, ["SIGKILL"]]);
});

test("what ends a command gets no value variable, and nothing of the command's own environment", () => {
  const out = stoodIn(`
Object.assign(process.env, {
  SECRET: "made-up",
  SECRET_RUN_FILLED: "FILLED_KEY",
  FILLED_KEY: "made-up",
  PROFILE_KEY: "made-up",
  ORDINARY: "made-up",
});
for (const more of [{ valueVars: valueVarsOf(process.env, ["PROFILE_KEY"]) }, {}]) {
  const child = new Fake();
  const { done } = begin(() => child, failingAt("push 0"), more);
  child.stdout.write("dropped");
  await soon();
  child.close(0);
  await done;
}
for (const { file, args, env } of enders)
  out.push([
    process.platform === "win32"
      ? /taskkill\\.exe$/i.test(file) && args.join(" ") === "/pid " + (2 ** 30 - 1) + " /T /F"
      : file === "ps",
    ["SECRET", "FILLED_KEY", "PROFILE_KEY", "COMMAND_ONLY", "ORDINARY"].filter((name) => name in env),
  ]);`);
  assert.deepEqual(out, [
    [true, ["ORDINARY"]],
    // Without the run's own, only the names this environment gives are known, as in a check.
    [true, ["PROFILE_KEY", "ORDINARY"]],
  ]);
});

test(
  "a command whose masking fails is ended with every process it started, whatever each does with a signal to end",
  {
    skip:
      process.platform === "win32" &&
      "taskkill finds them on Windows, and no test here may start it",
    timeout: 60_000,
  },
  async () => {
    // Each says its pid, then starts the next, down to the last.
    const family = tmp.file(
      "family.mjs",
      `import { spawn } from "node:child_process";
process.on("SIGTERM", () => {});
process.on("SIGHUP", () => {});
console.log("pid " + process.pid + ".");
const left = Number(process.argv[2]);
if (left > 0) spawn(process.execPath, [process.argv[1], String(left - 1)], { stdio: ["ignore", "inherit", "inherit"] });
setInterval(() => {}, 1e6);
`,
    );
    const pids = [];
    let text = "";
    const red = {
      scrub: String,
      lines: () => ({
        push(c) {
          text += c;
          for (const [, pid] of text.matchAll(/pid (\d+)\./g))
            if (!pids.includes(Number(pid))) {
              pids.push(Number(pid));
              started.add(Number(pid));
            }
          if (pids.length === 3) throw new Error("planted");
        },
        end() {},
      }),
    };
    const { done } = spawnScrubbed(
      [node, family, "2"],
      { env: { ...process.env }, cwd: tmp.dir, stdin: "ignore" },
      red,
      { out() {}, err() {} },
    );
    assert.deepEqual(await done, UNMASKED);
    assert.deepEqual([pids.length, await allEnd(pids)], [3, true]);
  },
);

/** secret-run, the stand-in loaded into it first. */
const cli = (args, env = {}) =>
  launch(SECRET_RUN, args, {
    home: state,
    env: { NODE_OPTIONS: `--import ${standIn}`, ...env },
  });

/** secret-run with its input a pipe this test writes to: the stand-in loaded into it first, unless plain. */
const piped = (args, { home = state, plain = false } = {}) => {
  const env = withOpener({
    ...process.env,
    SELF_SECRET_HOME: home,
    ...(plain ? {} : { NODE_OPTIONS: `--import ${standIn}` }),
  });
  return watch(
    spawn(node, [rootedCli(defaultRoot()), ...args], {
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    }),
    env,
  );
};

/** Whether a stack trace is in the text: a line that starts with "at ", after spaces. */
const hasStack = (text) => /^\s+at /m.test(text);

const GENERIC = ["generic", "--prompt", "Paste the stand-in key", "--no-check"];

test("a run whose masking fails: nothing more is shown, its command is ended, and secret-run says so and exits 128", { timeout: 90_000 }, async () => {
  const value = madeUp();
  const run = piped([...GENERIC, "--redact", TRIPS, "--", node, "-e", runsOn("SECRET")]);
  await post(await run.formUrl(), { v: value });
  const first = await goOn(run);
  const { code, stdout, stderr } = await run.done;
  const pid = saidPid(stdout);
  assert.deepEqual(
    {
      first,
      code,
      cutShort: CUT_SHORT.test(stdout),
      said: stderr.split(/\r?\n/).includes(`secret-run: ${redact.MASKING_FAILED}`),
      shown: shows(stdout + stderr, value, PLANTED),
      ended: pid !== null && (await allEnd([pid])),
    },
    { first: true, code: 128, cutShort: true, said: true, shown: false, ended: true },
  );
});

test("a run whose words of its end can't be masked exits 128, whatever its command did", { timeout: 60_000 }, async () => {
  const value = madeUp();
  // A program that is there but won't start (not a program): the spawn fails after the paste, and what is said of
  // it has TRIP in it, where the stand-in's pattern fails. A path that names no file is refused before the paste.
  const broken = join(tmp.dir, "TRIP-broken.exe");
  writeFileSync(broken, "not a program\n", { mode: 0o600 });
  const run = piped([...GENERIC, "--redact", TRIPS, "--", broken]);
  await post(await run.formUrl(), { v: value });
  const { code, stdout, stderr } = await run.done;
  assert.deepEqual(
    {
      code,
      said: stderr.split(/\r?\n/).includes(`secret-run: ${redact.MASKING_FAILED}`),
      shown: shows(stdout + stderr, value, PLANTED, "TRIP-broken"),
    },
    { code: 128, said: true, shown: false },
  );
});

test("secret-run's own stdout losing its reader ends the run: its command is ended, and secret-run says so and exits 128", { timeout: 90_000 }, async () => {
  const value = madeUp();
  const run = piped([...GENERIC, "--", node, "-e", runsOn("SECRET", "more")]);
  await post(await run.formUrl(), { v: value });
  const first = await run.waitFor(/^before /m, 30_000).then(
    () => true,
    () => false,
  );
  const pid = saidPid(run.stdout);
  // The reader goes, and the command, let go on, writes again.
  run.child.stdout.destroy();
  run.child.stdin.write("go\n");
  const { code, stderr } = await run.done;
  assert.deepEqual(
    {
      first,
      code,
      said: stderr.split(/\r?\n/).includes(`secret-run: ${redact.MASKING_FAILED}`),
      stack: hasStack(stderr),
      shown: shows(stderr, value, PLANTED),
      ended: pid !== null && (await allEnd([pid])),
    },
    { first: true, code: 128, said: true, stack: false, shown: false, ended: true },
  );
});

test("a pattern that fails when it is tried: nothing is asked for or run", { timeout: 60_000 }, async () => {
  const ran = join(tmp.dir, "ran-never");
  const { code, stdout, stderr } = await cli([
    ...GENERIC,
    "--redact",
    NEVER,
    "--timeout",
    "5",
    "--",
    node,
    marker,
    ran,
  ]).done;
  assert.deepEqual(
    {
      code,
      said: stderr.includes(
        `secret-run: the generic profile: ${redact.MASKING_UNREADY}`,
      ),
      form: stderr.includes("?n="),
      shown: shows(stdout + stderr, PLANTED),
      ran: existsSync(ran),
    },
    { code: 64, said: true, form: false, shown: false, ran: false },
  );
});

test("a value whose masking can't be set up is refused, and nothing is run", { timeout: 60_000 }, async () => {
  const value = madeUp();
  const ran = join(tmp.dir, "ran-unready");
  const run = cli([...GENERIC, "--", node, marker, ran], {
    FORMS_FAIL_AFTER: "0",
  });
  const url = await run.formUrl();
  const { status } = await post(url, { v: value });
  const refused = (await page(url)).body;
  await post(cancelUrl(url), {});
  const { code, stdout, stderr } = await run.done;
  assert.deepEqual(
    {
      status,
      refused: refused.includes("the check itself failed"),
      code,
      shown: shows(refused + stdout + stderr, value, PLANTED),
      ran: existsSync(ran),
    },
    { status: 422, refused: true, code: 1, shown: false, ran: false },
  );
});

test("a run is masked by what was set up before its value was checked", { timeout: 60_000 }, async () => {
  const value = madeUp();
  // Set up a second time, it would fail.
  const run = cli(
    [...GENERIC, "--", node, "-e", "console.log('saw ' + process.env.SECRET)"],
    { FORMS_FAIL_AFTER: "1" },
  );
  const accepted = await post(await run.formUrl(), { v: value });
  const { code, stdout, stderr } = await run.done;
  assert.deepEqual(
    {
      accepted: accepted.status,
      code,
      masked: /^saw \[redacted\]\r?$/m.test(stdout),
      shown: shows(accepted.body + stdout + stderr, value, PLANTED),
    },
    { accepted: 200, code: 0, masked: true, shown: false },
  );
});

/**
 * A command through a hold, by what its broker sent back: what it printed, how it ended, or why it was
 * refused. With go, the line that lets runsOn go on is sent to its input once its first output came.
 */
async function throughHold(record, argv, redactToo = [], { go = false } = {}) {
  let printed = "";
  const input = go ? new PassThrough() : null;
  let sent = false;
  const { exit, error, message } = await exchange(
    record,
    { op: "run", argv, cwd: tmp.dir, env: { ...process.env }, redact: redactToo },
    {
      stdin: input,
      onFrame(type, body) {
        if (type === "O" || type === "R") printed += body.toString();
        if (input && !sent && /^before /m.test(printed)) {
          sent = true;
          input.write("go\n");
        }
      },
    },
  );
  return { printed, exit, error, message };
}

test("a hold is masked by what was set up before its value was checked", { timeout: 90_000 }, async () => {
  const value = madeUp();
  const home = join(tmp.dir, "held-once", "secret-run");
  // Started as secret-run starts it (hold.mjs, startHold), the stand-in loaded into it first. Set up a
  // second time, its masking would fail.
  const broker = spawn(node, ["--import", standIn, BROKER], {
    env: { ...process.env, FORMS_FAIL_AFTER: "1" },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    windowsHide: true,
  });
  const heard = [];
  const waiting = [];
  const hear = (message) => {
    if (waiting.length) waiting.shift()(message);
    else heard.push(message);
  };
  const nextHeard = () =>
    heard.length
      ? Promise.resolve(heard.shift())
      : new Promise((resolve) => waiting.push(resolve));
  broker.on("message", hear);
  const exited = new Promise((resolve) =>
    broker.on("exit", (code) => {
      hear({ type: "exited" });
      resolve(code);
    }),
  );
  try {
    broker.send({
      type: "start",
      profile: {
        name: "held-once",
        title: "Stand-in key",
        prompt: "Paste the stand-in key.",
        url: null,
        envVar: "HELD_KEY",
        fingerprint: "f",
        check: null,
        shape: null,
        spacesInside: false,
        redact: [],
      },
      minutes: 1,
      timeoutSec: 30,
      home,
      note: "",
      direct: false,
    });
    const { type: first, url } = await nextHeard();
    assert.equal(first, "url");
    const accepted = await post(url, { v: value });
    const { type: second } = await nextHeard();
    assert.deepEqual([accepted.status, second], [200, "ready"]);
    const record = JSON.parse(readFileSync(holdFile(home, "held-once"), "utf8"));
    const { printed, exit } = await throughHold(record, [
      node,
      "-e",
      "console.log('saw ' + process.env.HELD_KEY)",
    ]);
    assert.deepEqual(
      {
        exit,
        masked: /^saw \[redacted\]\r?\n$/.test(printed),
        shown: shows(accepted.body + printed, value, PLANTED),
      },
      { exit: { code: 0, signal: null }, masked: true, shown: false },
    );
    await exchange(record, { op: "end" });
    assert.equal(await exited, 0);
  } finally {
    if (broker.exitCode === null && broker.signalCode === null) broker.kill();
  }
});

/** A hold of its own (holder.mjs), begun with this value: its process, its folders, how it began, and its record when it did. */
async function heldBy(name, value, how = "") {
  const at = join(tmp.dir, name);
  const home = join(at, "secret-run");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const broker = watch(
    spawn(node, ["--import", standIn, holder, home, name, how], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    }),
  );
  broker.child.stdin.write(`${value}\n`);
  const began = await broker.waitFor(/^BEGAN (\w+)\r?$/m, 30_000).then(
    (m) => m[1],
    () => null,
  );
  const path = holdFile(home, name);
  return {
    broker,
    at,
    path,
    began,
    record: began === "ok" ? JSON.parse(readFileSync(path, "utf8")) : null,
  };
}

/** The code a hold's process ended with, or "still running" if it doesn't end within the time. */
const endOf = (broker) =>
  Promise.race([
    broker.done.then(({ code }) => code),
    sleep(15_000).then(() => "still running"),
  ]);

/** What a caller is told when masking has ended its hold. */
const unsafeEnded = (words) => `${words}; ${brokerModule.UNSAFE_ENDED}`;

test("a held command whose output can't be shown safely: it is ended, the hold ends, and its caller is told so, with 128", { timeout: 120_000 }, async () => {
  const value = madeUp();
  const held = await heldBy("held-output", value);
  try {
    assert.equal(held.began, "ok", "the hold began");
    const tripped = await throughHold(
      held.record,
      [node, "-e", runsOn("HELD_KEY")],
      [],
      { go: true },
    );
    const pid = saidPid(tripped.printed);
    const ended = await endOf(held.broker);
    assert.deepEqual(
      {
        exit:
          tripped.exit?.code === 128 &&
          tripped.exit.error === unsafeEnded(redact.MASKING_FAILED),
        cutShort: CUT_SHORT.test(tripped.printed),
        shown: shows(
          JSON.stringify(tripped) + held.broker.stdout + held.broker.stderr,
          value,
          PLANTED,
        ),
        commandEnded: pid !== null && (await allEnd([pid])),
        holdEnded: ended,
        record: existsSync(held.path),
      },
      {
        exit: true,
        cutShort: true,
        shown: false,
        commandEnded: true,
        holdEnded: 0,
        record: false,
      },
    );
  } finally {
    if (held.broker.child.exitCode === null) held.broker.child.kill();
  }
});

test("masking that can't be set up for a held command ends the hold, and nothing is run", { timeout: 120_000 }, async () => {
  const value = madeUp();
  const held = await heldBy("held-unready-run", value);
  const ran = join(tmp.dir, "ran-held-unready");
  try {
    assert.equal(held.began, "ok", "the hold began");
    const refused = await throughHold(held.record, [node, marker, ran], [NEVER]);
    const ended = await endOf(held.broker);
    assert.deepEqual(
      {
        exit:
          refused.exit?.code === 128 &&
          refused.exit.error === unsafeEnded(redact.MASKING_UNREADY),
        printed: refused.printed,
        shown: shows(JSON.stringify(refused), value, PLANTED),
        ran: existsSync(ran),
        holdEnded: ended,
        record: existsSync(held.path),
      },
      {
        exit: true,
        printed: "",
        shown: false,
        ran: false,
        holdEnded: 0,
        record: false,
      },
    );
  } finally {
    if (held.broker.child.exitCode === null) held.broker.child.kill();
  }
});

test("masking that fails before a held command starts ends the hold, and nothing is run", { timeout: 120_000 }, async () => {
  const value = madeUp();
  const held = await heldBy("held-before", value);
  try {
    assert.equal(held.began, "ok", "the hold began");
    // Its name is masked before it starts, and the pattern fails on it.
    const refused = await throughHold(held.record, [
      join(tmp.dir, "TRIP-command"),
      "x",
    ]);
    const ended = await endOf(held.broker);
    assert.deepEqual(
      {
        exit:
          refused.exit?.code === 128 &&
          refused.exit.error === unsafeEnded(redact.MASKING_FAILED),
        printed: refused.printed,
        shown: shows(JSON.stringify(refused), value, PLANTED),
        holdEnded: ended,
        record: existsSync(held.path),
      },
      { exit: true, printed: "", shown: false, holdEnded: 0, record: false },
    );
  } finally {
    if (held.broker.child.exitCode === null) held.broker.child.kill();
  }
});

test("through --use-hold: secret-run says the fixed words and exits 128, and a later command finds no hold", { timeout: 120_000 }, async () => {
  const value = madeUp();
  const held = await heldBy("held-cli", value);
  try {
    assert.equal(held.began, "ok", "the hold began");
    const using = piped(
      ["held-cli", "--use-hold", "--", node, "-e", runsOn("HELD_KEY")],
      { home: held.at, plain: true },
    );
    const first = await goOn(using);
    const used = await using.done;
    const pid = saidPid(used.stdout);
    const ended = await endOf(held.broker);
    const later = await launch(
      SECRET_RUN,
      ["held-cli", "--use-hold", "--", node, "-e", ""],
      { home: held.at },
    ).done;
    assert.deepEqual(
      {
        first,
        code: used.code,
        cutShort: CUT_SHORT.test(used.stdout),
        said: used.stderr
          .split(/\r?\n/)
          .includes(`secret-run: ${unsafeEnded(redact.MASKING_FAILED)}`),
        shown: shows(used.stdout + used.stderr + later.stdout + later.stderr, value, PLANTED),
        commandEnded: pid !== null && (await allEnd([pid])),
        holdEnded: ended,
        later: later.code,
        noHold: /no active hold for held-cli/.test(later.stderr),
      },
      {
        first: true,
        code: 128,
        cutShort: true,
        said: true,
        shown: false,
        commandEnded: true,
        holdEnded: 0,
        later: 1,
        noHold: true,
      },
    );
  } finally {
    if (held.broker.child.exitCode === null) held.broker.child.kill();
  }
});

test("through --use-hold, secret-run's own stdout losing its reader hangs up on the hold, which ends the command; secret-run exits 128, and the hold goes on", { timeout: 120_000 }, async () => {
  const value = madeUp();
  const held = await heldBy("held-broken", value);
  try {
    assert.equal(held.began, "ok", "the hold began");
    const using = piped(
      ["held-broken", "--use-hold", "--", node, "-e", runsOn("HELD_KEY", "more")],
      { home: held.at, plain: true },
    );
    const first = await using.waitFor(/^before /m, 30_000).then(
      () => true,
      () => false,
    );
    const pid = saidPid(using.stdout);
    // The reader goes, and the command, let go on, writes again.
    using.child.stdout.destroy();
    using.child.stdin.write("go\n");
    const { code, stderr } = await using.done;
    const commandEnded = pid !== null && (await allEnd([pid]));
    const { reply } = await exchange(held.record, { op: "status" });
    assert.deepEqual(
      {
        first,
        code,
        said: stderr.split(/\r?\n/).includes(`secret-run: ${redact.MASKING_FAILED}`),
        stack: hasStack(stderr),
        shown: shows(stderr, value, PLANTED),
        commandEnded,
        holdUses: reply?.uses,
      },
      {
        first: true,
        code: 128,
        said: true,
        stack: false,
        shown: false,
        commandEnded: true,
        holdUses: 1,
      },
    );
    await exchange(held.record, { op: "end" });
    assert.equal(await endOf(held.broker), 0, "the hold ended when asked");
  } finally {
    if (held.broker.child.exitCode === null) held.broker.child.kill();
  }
});

test("a hold uses a masking only if it was set up for exactly the value that passed", { timeout: 120_000 }, async () => {
  const value = madeUp();
  const another = await heldBy("held-another", value, "another");
  const own = await heldBy("held-its-own", value, "its own");
  try {
    const anotherEnded = await endOf(another.broker);
    const { reply } = own.record
      ? await exchange(own.record, { op: "end" })
      : { reply: null };
    assert.deepEqual(
      {
        another: another.began,
        anotherEnded,
        anotherRecord: existsSync(another.path),
        own: own.began,
        ownEnded: reply?.ended === true && (await endOf(own.broker)) === 0,
        shown: shows(
          another.broker.stdout + another.broker.stderr + own.broker.stdout + own.broker.stderr,
          value,
          PLANTED,
        ),
      },
      {
        another: "unready",
        anotherEnded: 0,
        anotherRecord: false,
        own: "ok",
        ownEnded: true,
        shown: false,
      },
    );
  } finally {
    for (const { broker } of [another, own])
      if (broker.child.exitCode === null) broker.child.kill();
  }
});

test("a run without a hold uses its masking only if it was set up for exactly the value that passed", () => {
  // LOAD-BEARING: held as text, since the form gives no way to pass another value than the one it
  // checked; maskingFor itself is in masking.test.mjs.
  const cli = readFileSync(SECRET_RUN, "utf8");
  const order = [
    /masking = \{ value: v, red: redactor\(v, profile\.redact\) \};/,
    /const red = maskingFor\(masking, result\.value\);/,
    /if \(red === null\) \{\r?\n\s+say\(.\$\{MASKING_UNREADY\}; nothing was run\..\);\r?\n\s+return 1;/,
    /const run = spawnScrubbed\(/,
  ].map((re) => cli.search(re));
  assert.ok(
    order.every((at, n) => at >= 0 && (n === 0 || at > order[n - 1])),
    "set up for the value checked, matched to the value that passed, before anything runs",
  );
});

test("a hold whose masking can't be set up never begins, and says so in fixed words", () => {
  const home = join(tmp.dir, "held-unready");
  // Half a surrogate pair, which the form never gives.
  const script = tmp.file(
    "unready.mjs",
    `const { beginHold } = await import(${JSON.stringify(moduleUrl("broker.mjs"))});
const r = await beginHold({
  profile: { name: "unready", envVar: "HELD_KEY", fingerprint: "f", redact: [] },
  minutes: 1,
  value: "madeup" + String.fromCharCode(0xd83d),
  home: process.argv[2],
});
console.log(JSON.stringify(r));
process.exit(0);
`,
  );
  const r = spawnSync(node, [script, home], {
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
  });
  assert.equal(r.status, 0, "the script ended by itself");
  assert.deepEqual(JSON.parse(r.stdout.trim().split("\n").at(-1)), {
    status: "broker-error",
    message: redact.MASKING_UNREADY,
  });
  assert.equal(existsSync(holdFile(home, "unready")), false, "no record of it");
});
