// What the command's program must be for the spawn to start it, checked before any form opens. The rows
// on real files run on Windows alone (the search is Windows'); their PATH and PATHEXT are a folder of
// the test's own and a fixed pair, never the machine's. The last row is the whole CLI, run with a shim.
//
//   node --test plugins/self-secret/tools/secret-run/program.test.mjs

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { EXIT_NOT_FOUND, EXIT_SHIM, ProgramRefusal, assertStartable } from "./program.mjs";
import { join } from "node:path";
import { SECRET_RUN, launch, ownRoot, scratch } from "./testkit.mjs";

const SKIP = process.platform === "win32" ? false : "Windows has the search and the shims these rows are about";

let tmp;
before(() => {
  tmp = scratch();
});
after(() => tmp.cleanup());

const env = (dir) => ({ PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" });

/** What assertStartable throws for the program, or null when it passes. */
function refused(program, folder = tmp.dir) {
  try {
    assertStartable(program, { env: env(folder), platform: "win32" });
    return null;
  } catch (err) {
    assert.ok(err instanceof ProgramRefusal, String(err));
    return err;
  }
}

test("a bare name found as .exe is started, with no refusal", { skip: SKIP }, () => {
  tmp.file("tool.exe", "");
  assert.equal(refused("tool"), null);
});

test("a bare name found only as .cmd is refused before the form, naming the shim's path", { skip: SKIP }, () => {
  const shim = tmp.file("pnpm.cmd", "@echo off\r\n");
  const err = refused("pnpm");
  assert.equal(err?.exitCode, EXIT_SHIM);
  assert.ok(err.message.includes(shim), err.message);
  assert.match(err.message, /without a shell/);
});

test("a .cmd with an .exe of the same name beside it is started, the .exe being found first", { skip: SKIP }, () => {
  tmp.file("pnpm.cmd", "@echo off\r\n");
  tmp.file("pnpm.exe", "");
  assert.equal(refused("pnpm"), null);
});

test("a bare name found only as .bat is refused", { skip: SKIP }, () => {
  tmp.file("batty.bat", "@echo off\r\n");
  assert.equal(refused("batty")?.exitCode, EXIT_SHIM);
});

test("a bare name found only as .ps1 is refused", { skip: SKIP }, () => {
  tmp.file("scripty.ps1", "exit 0\r\n");
  assert.equal(refused("scripty")?.exitCode, EXIT_SHIM);
});

test("a program given by a path ending .cmd is refused", { skip: SKIP }, () => {
  const shim = tmp.file("given.cmd", "@echo off\r\n");
  const err = refused(shim, "");
  assert.equal(err?.exitCode, EXIT_SHIM);
  assert.ok(err.message.includes(shim), err.message);
});

test("a name nothing is found for is refused as not found on PATH", { skip: SKIP }, () => {
  const err = refused("nothing-here");
  assert.equal(err?.exitCode, EXIT_NOT_FOUND);
  assert.match(err.message, /nothing-here not found on PATH/);
});

test("a program given by a path that is no file is refused as not found, on any platform", () => {
  const missing = join(tmp.dir, "missing-tool.exe");
  assert.throws(
    () => assertStartable(missing, { env: env(tmp.dir) }),
    (err) => err instanceof ProgramRefusal && err.exitCode === EXIT_NOT_FOUND && err.message.startsWith(`not found: ${missing}`),
  );
});

test("off Windows nothing is refused", () => {
  assert.equal(assertStartable("nothing-here", { env: {}, platform: "linux" }), undefined);
  assert.equal(assertStartable("pnpm.cmd", { env: {}, platform: "darwin" }), undefined);
});

test("a command whose program is a path that is no file is refused before the form, and nothing runs", { timeout: 60_000 }, async () => {
  const missing = join(tmp.dir, "missing-tool.exe");
  const run = launch(SECRET_RUN, ["generic", "--prompt", "x", "--no-check", "--", missing], { env: env(tmp.dir) });
  const r = await run.done;
  assert.equal(r.code, EXIT_NOT_FOUND, r.stderr);
  assert.ok(r.stderr.includes(`not found: ${missing}`), r.stderr);
  assert.deepEqual(run.formUrls(), []);
});

/** A profile of the person's own whose check is the command argv, checked by it and nothing else. */
const checkProfile = (program) => ({
  title: "Stand-in key",
  envVar: "STAND_IN_KEY",
  prompt: "Paste the stand-in key.",
  check: { type: "command", argv: [program] },
  redact: [],
});

test("a profile's check command that is a .cmd shim is refused before the form opens", { skip: SKIP, timeout: 60_000 }, async () => {
  const shim = tmp.file("checker.cmd", "@echo off\r\n");
  const root = ownRoot(join(tmp.dir, "root-cmd"), { "stand-in": checkProfile(shim) });
  const run = launch(SECRET_RUN, ["stand-in", "--", process.execPath, "-e", ""], { root, env: env(tmp.dir) });
  const r = await run.done;
  assert.equal(r.code, EXIT_SHIM, r.stderr);
  assert.ok(r.stderr.includes("the stand-in profile's check"), r.stderr);
  assert.ok(r.stderr.includes(shim), r.stderr);
  assert.deepEqual(run.formUrls(), []);
});

test("a profile's check command that is an .exe is started, and the form opens", { skip: SKIP, timeout: 60_000 }, async () => {
  const exe = tmp.file("checker.exe", "");
  const root = ownRoot(join(tmp.dir, "root-exe"), { "stand-in": checkProfile(exe) });
  const run = launch(SECRET_RUN, ["stand-in", "--", process.execPath, "-e", ""], { root, env: env(tmp.dir) });
  await run.formUrl();
  assert.ok(!run.stderr.includes("profile's check"), run.stderr);
  run.child.kill();
  await run.done;
});

test("a shim named on the command line is refused before the form opens, and nothing runs", { skip: SKIP, timeout: 60_000 }, async () => {
  const shim = tmp.file("pnpm.cmd", "@echo off\r\n");
  const run = launch(SECRET_RUN, ["generic", "--prompt", "x", "--no-check", "--", "pnpm"], { env: env(tmp.dir) });
  const r = await run.done;
  assert.equal(r.code, EXIT_SHIM, r.stderr);
  assert.ok(r.stderr.includes(shim), r.stderr);
  assert.deepEqual(run.formUrls(), []);
});
