// What is said of a command, or a check's, that can't start, or whose output can't be read. The first three
// tests are elsewhere than Windows; in the others a stand-in for spawn does what is asked of it, on any platform.
//
//   node --test plugins/self-secret/tools/secret-run/spawn.test.mjs

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { after, before, test } from "node:test";
import { SECRET_RUN, assertNoLeak, launch, post, scratch } from "./testkit.mjs";

const SKIP = process.platform === "win32" ? "Windows has no such limit to set" : false;

let tmp;
before(() => {
  tmp = scratch();
});
after(() => tmp.cleanup());

/** What a script that can start nothing prints, as JSON: the last line of it, with how it ended. */
function starved(body) {
  const script = tmp.file(
    "starved.mjs",
    `import { openSync } from "node:fs";
import { runCheck } from ${JSON.stringify(new URL("check.mjs", import.meta.url).href)};
import { startHold } from ${JSON.stringify(new URL("hold.mjs", import.meta.url).href)};
import { redactor } from ${JSON.stringify(new URL("redact.mjs", import.meta.url).href)};
import { spawnScrubbed } from ${JSON.stringify(new URL("run.mjs", import.meta.url).href)};
const VALUE = "made-up-" + process.pid;
const out = [];
const held = [];
try {
  for (;;) held.push(openSync("/dev/null", "r"));
} catch (err) {
  if (err.code !== "EMFILE") throw err;
}
${body}
await new Promise((r) => setTimeout(r, 200));
console.log(JSON.stringify(out));
`,
  );
  const r = spawnSync("sh", ["-c", 'ulimit -n 64 && exec "$0" "$@"', process.execPath, script], { encoding: "utf8", timeout: 30_000 });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout.trim().split("\n").at(-1));
}

test("a command that can't start is said not to have started", { skip: SKIP }, () => {
  const out = starved(`
for (const stdin of ["pipe", "ignore"]) {
  const { done } = spawnScrubbed([process.execPath, "-e", ""], { env: process.env, cwd: process.cwd(), stdin }, redactor(VALUE, []), { out() {}, err() {} });
  out.push(await done);
}`);
  assert.deepEqual(out, [{ error: "EMFILE" }, { error: "EMFILE" }]);
});

test("a check's command that can't start is said not to have started", { skip: SKIP }, () => {
  const out = starved(`
for (const check of [{ argv: [process.execPath, "-e", ""] }, { shell: "true" }])
  out.push(await runCheck({ type: "command", ...check }, VALUE, (s) => s));`);
  assert.deepEqual(
    out,
    Array(2).fill({ ok: false, reason: "the check command couldn't start (EMFILE)", reached: null }),
  );
});

test("a hold whose broker can't start says so", { skip: SKIP }, () => {
  const out = starved(`
const { status, message } = await startHold({
  profile: { name: "stand-in", envVar: "STAND_IN_KEY", title: "t", prompt: "p", redact: [] },
  minutes: 1,
  timeoutSec: 5,
  home: "/nowhere",
  note: "",
  onUrl() {},
  onRejected() {},
});
out.push([status, message.endsWith("EMFILE")]);`);
  assert.deepEqual(out, [["broker-error", true]]);
});

/**
 * Loaded before a script: the next spawn gives what NEXT makes of it, and is the real one when that is null. none is
 * a child that never started, whose two streams error as spawn gives them. lost is the real child, its streams of
 * these names erroring once it has printed. Fake is a child that is no process: what it does is told to it.
 */
const STAND_IN = `
import cp from "node:child_process";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough } from "node:stream";
const real = cp.spawn;
let NEXT = null;
cp.spawn = (...args) => {
  const make = NEXT;
  NEXT = null;
  return make ? make(...args) : real(...args);
};
syncBuiltinESMExports();
const planted = () => Object.assign(new Error("planted"), { code: "EPLANTED" });
const none = (file, args, options) => {
  const child = real("zz-no-such-program", [], options);
  child.stdout.destroy(planted());
  child.stderr.destroy(planted());
  return child;
};
const lost = (names) => (file, args, options) => {
  const child = real(file, args, options);
  child.stdout.once("data", () => {
    for (const name of names) child[name].destroy(planted());
  });
  return child;
};
class Fake extends EventEmitter {
  // No process has it.
  pid = 2 ** 30 - 1;
  exitCode = null;
  signalCode = null;
  kills = 0;
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill() {
    this.kills++;
    return true;
  }
  exit(code) {
    this.exitCode = code;
    this.emit("exit", code, null);
  }
  close() {
    this.emit("close", this.exitCode, this.signalCode);
  }
}
const soon = () => new Promise((r) => setImmediate(() => setImmediate(r)));
`;

/** What a script with the stand-in prints, as JSON: the last line of it. It has to end by itself, with 0. */
function stoodIn(body) {
  const script = tmp.file(
    "stood-in.mjs",
    `${STAND_IN}
const { runCheck } = await import(${JSON.stringify(new URL("check.mjs", import.meta.url).href)});
const { redactor } = await import(${JSON.stringify(new URL("redact.mjs", import.meta.url).href)});
const { exitCodeOf, failureOf, spawnScrubbed } = await import(${JSON.stringify(new URL("run.mjs", import.meta.url).href)});
const VALUE = "made-up-value-" + process.pid;
const out = [];
const node = process.execPath;
/** A run by what NEXT is: what it passed on, whole, and its answers. */
const begin = (next, argv = [node, "-e", ""]) => {
  const said = { out: "", err: "", answers: [] };
  NEXT = next;
  const run = spawnScrubbed(argv, { env: process.env, cwd: process.cwd(), stdin: "ignore" }, redactor(VALUE, []), {
    out: (b) => (said.out += b),
    err: (b) => (said.err += b),
  });
  run.done.then((r) => said.answers.push(r));
  return { ...run, said };
};
${body}
console.log("\\n" + JSON.stringify(out));
process.exit(0);
`,
  );
  const r = spawnSync(process.execPath, [script], { encoding: "utf8", timeout: 30_000, windowsHide: true });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout.trim().split("\n").at(-1));
}

const UNREAD = "the output of NAME couldn't be read (EPLANTED), and it has ended";

test("a command that never started is said not to have, whatever its streams do", () => {
  const out = stoodIn(`
const { done } = begin(none);
const r = await done;
out.push(r, failureOf("NAME", r), exitCodeOf(r));
// Its streams' errors first: there is nothing to end, and its own error is still its answer.
const child = new Fake();
child.pid = undefined;
const { said } = begin(() => child);
child.stdout.destroy(planted());
child.stderr.destroy(planted());
await soon();
out.push([child.kills, [...said.answers]]);
child.emit("error", Object.assign(new Error("none"), { code: "ENOENT" }));
child.exitCode = -2;
child.close();
await soon();
out.push([child.kills, [...said.answers]]);`);
  assert.deepEqual(out, [{ error: "ENOENT" }, "couldn't start NAME (ENOENT)", 127, [0, []], [0, [{ error: "ENOENT" }]]]);
});

test("a command whose output can't be read has no clean end: it is said, and is 128", () => {
  const out = stoodIn(`
for (const [names, body] of [
  [["stdout"], "console.log('begun'); setInterval(() => {}, 1e6)"],
  [["stderr"], "console.log('begun'); setInterval(() => {}, 1e6)"],
  [["stdout", "stderr"], "console.log('begun'); setInterval(() => {}, 1e6)"],
  [["stdout"], "console.log('begun')"],
]) {
  const r = await begin(lost(names), [node, "-e", body]).done;
  out.push([r, failureOf("NAME", r), exitCodeOf(r)]);
}
// A code of 0, and text of no length, are no clean end either.
const child = new Fake();
const { done } = begin(() => child);
child.stdout.destroy(Object.assign(new Error(""), { code: "" }));
await soon();
child.exit(0);
child.close();
out.push(exitCodeOf(await done));`);
  assert.deepEqual(out, [...Array(4).fill([{ lost: "EPLANTED" }, UNREAD, 128]), 128]);
});

test("a command whose output can't be read is ended as one whose caller has gone is, and its end is its answer", () => {
  const out = stoodIn(`
const run = begin(lost(["stdout"]), [node, "-e", "console.log('begun'); setInterval(() => {}, 1e6)"]);
await run.done;
out.push(run.child.exitCode !== null || run.child.signalCode !== null);
// Asked to end once for each error, answered for at its close, and not before.
for (const names of [["stdout"], ["stderr"]]) {
  const child = new Fake();
  const { said } = begin(() => child);
  for (const name of names) child[name].destroy(planted());
  await soon();
  out.push([child.kills, [...said.answers]]);
  child.signalCode = "SIGTERM";
  child.close();
  await soon();
  out.push([child.kills, [...said.answers]]);
}`);
  assert.deepEqual(out, [true, ...Array(2).fill([[1, []], [1, [{ lost: "EPLANTED" }]]]).flat()]);
});

test("a command whose output can't be read once it has exited, or on both streams, has one answer", () => {
  const out = stoodIn(`
for (const names of [["stdout"], ["stderr"], ["stdout", "stderr"]]) {
  const child = new Fake();
  const { said } = begin(() => child);
  child.exit(0);
  for (const name of names) child[name].destroy(planted());
  await soon();
  // Over already: there is nothing to end, and its close is still to come.
  out.push([child.kills, [...said.answers]]);
  child.close();
  child.close();
  await soon();
  out.push([child.kills, [...said.answers]]);
}`);
  assert.deepEqual(out, Array(3).fill([[0, []], [0, [{ lost: "EPLANTED" }]]]).flat());
});

test("what is held back of output that can't be read is dropped, on both streams", () => {
  const out = stoodIn(`
for (const failing of ["stdout", "stderr"])
  for (const held of [VALUE.slice(0, 9), VALUE, "x " + VALUE.slice(0, -1), "a line not ended"]) {
    const child = new Fake();
    const { said } = begin(() => child);
    child.stdout.write("one " + VALUE + "\\n" + held);
    child.stderr.write("two " + VALUE + "\\n" + held);
    await soon();
    out.push([said.out, said.err]);
    child[failing].destroy(planted());
    await soon();
    child[failing === "stdout" ? "stderr" : "stdout"].emit("data", Buffer.from("more\\n"));
    child.exit(0);
    child.close();
    await soon();
    out.push([said.out, said.err]);
  }
// Read to its end, what is held back is passed on: all of it, masked, once.
const child = new Fake();
const { said } = begin(() => child);
child.stdout.write("one " + VALUE + "\\n" + VALUE);
await soon();
child.exit(3);
child.close();
await soon();
out.push([said.out, said.answers]);`);
  assert.deepEqual(out, [...Array(16).fill(["one [redacted]\n", "two [redacted]\n"]), ["one [redacted]\n[redacted]", [{ code: 3, signal: null }]]]);
});

test("a check whose command's output can't be read has failed, and says so", () => {
  const out = stoodIn(`
const check = (next, ...argv) => {
  NEXT = next;
  return runCheck({ type: "command", argv: [node, ...argv] }, VALUE, (s) => s);
};
let child;
const kept = (make) => (...args) => (child = make(...args));
for (const names of [["stdout"], ["stderr"], ["stdout", "stderr"]]) {
  out.push(await check(kept(lost(names)), "-e", "console.log('begun'); setInterval(() => {}, 1e6)"));
  out.push(child.exitCode !== null || child.signalCode !== null);
}
// Once it has exited, with the code of a check that passes: there is nothing to end.
for (const names of [["stdout"], ["stderr"], ["stdout", "stderr"]]) {
  const fake = new Fake();
  const done = check(() => fake);
  fake.stdout.write("reached\\n");
  await soon();
  fake.exit(0);
  for (const name of names) fake[name].destroy(planted());
  await soon();
  fake.close();
  out.push(await done);
}
out.push(await check(none));`);
  const failed = { ok: false, reason: "the check command's output couldn't be read (EPLANTED)", reached: null };
  assert.deepEqual(out, [...Array(3).fill([failed, true]).flat(), failed, failed, failed, { ok: false, reason: "the check command couldn't start (ENOENT)", reached: null }]);
});

test("secret-run says of a command whose output can't be read that it was lost, and ends with 128", { timeout: 60_000 }, async () => {
  // The same stand-in, in secret-run's own process: the command it runs is the only one it starts with pipes.
  const standIn = tmp.file(
    "lost.mjs",
    `${STAND_IN}
const make = lost(["stdout"]);
const inner = cp.spawn;
cp.spawn = (file, args, options) => (args?.[1]?.startsWith?.("/* the command */") ? make(file, args, options) : inner(file, args, options));
syncBuiltinESMExports();
`,
  );
  const value = `made-up-value-${process.pid}`;
  const run = launch(
    SECRET_RUN,
    ["generic", "--prompt", "x", "--no-check", "--", process.execPath, "-e", "/* the command */ process.stdout.write('begun ' + process.env.SECRET + '\\n' + process.env.SECRET.slice(0, 9)); setInterval(() => {}, 1e6)"],
    { env: { NODE_OPTIONS: `--import ${new URL(`file://${standIn.startsWith("/") ? "" : "/"}${standIn.replaceAll("\\", "/")}`).href}` } },
  );
  await post(await run.formUrl(), { v: value });
  const r = await run.done;
  assert.equal(r.code, 128, r.stderr);
  assert.match(r.stderr, /^secret-run: the output of .* couldn't be read \(EPLANTED\), and it has ended\r?$/m);
  assert.equal(r.stdout, "begun [redacted]\n");
  assertNoLeak(r.stdout + r.stderr, value);
});
