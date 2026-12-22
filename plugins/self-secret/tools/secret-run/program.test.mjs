// What the command's program must be for the spawn to start it, checked before any form opens. The rows
// on real files run on Windows alone (the search is Windows'); their PATH and PATHEXT are a folder of
// the test's own and a fixed pair, never the machine's. The last row is the whole CLI, run with a shim.
//
//   node --test plugins/self-secret/tools/secret-run/program.test.mjs

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { EXIT_NOT_FOUND, EXIT_SHIM, ProgramRefusal, assertStartable } from "./program.mjs";
import { SECRET_RUN, launch, scratch } from "./testkit.mjs";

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

test("off Windows nothing is refused", () => {
  assert.equal(assertStartable("nothing-here", { env: {}, platform: "linux" }), undefined);
  assert.equal(assertStartable("pnpm.cmd", { env: {}, platform: "darwin" }), undefined);
});

test("a shim named on the command line is refused before the form opens, and nothing runs", { skip: SKIP, timeout: 60_000 }, async () => {
  const shim = tmp.file("pnpm.cmd", "@echo off\r\n");
  const run = launch(SECRET_RUN, ["generic", "--prompt", "x", "--no-check", "--", "pnpm"], { env: env(tmp.dir) });
  const r = await run.done;
  assert.equal(r.code, EXIT_SHIM, r.stderr);
  assert.ok(r.stderr.includes(shim), r.stderr);
  assert.deepEqual(run.formUrls(), []);
});
