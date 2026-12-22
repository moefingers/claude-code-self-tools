// What the command's program must be for the spawn to start it, checked before any form opens. Every row
// that uses real files has a folder of its own under the test's scratch folder, with its PATH and PATHEXT
// fixed (never the machine's), and runs on Windows alone where the search is Windows' (SKIP). Paths are
// compared without case: NTFS ignores it. The CLI rows run the whole of secret-run, once each.
//
//   node --test plugins/self-secret/tools/secret-run/program.test.mjs

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { join } from "node:path";
import { EXIT_NOT_FOUND, EXIT_SHIM, ProgramRefusal, assertStartable, pathFolders } from "./program.mjs";
import { SECRET_RUN, launch, ownRoot, ownState, scratch } from "./testkit.mjs";

const SKIP = process.platform === "win32" ? false : "Windows has the search and the shims these rows are about";
const PATHEXT = ".COM;.EXE;.BAT;.CMD";

let tmp;
let rows = 0;
before(() => {
  tmp = scratch();
});
after(() => tmp.cleanup());

/** A folder of its own for one row, under the scratch folder, empty. */
function rowDir() {
  const dir = join(tmp.dir, `row-${++rows}`);
  mkdirSync(dir);
  return dir;
}

/** A file of the row's, written in dir; returns its path. */
function put(dir, name, text = "") {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

/** The environment a row's command gets: its PATH and PATHEXT alone. */
const env = (PATH) => ({ PATH, PATHEXT });

/** Whether text holds part, without case. */
const has = (text, part) => text.toLowerCase().includes(part.toLowerCase());

/** What assertStartable throws for the program on Windows, with the given PATH; null when it passes. */
function refused(program, PATH) {
  try {
    assertStartable(program, { env: env(PATH), platform: "win32" });
    return null;
  } catch (err) {
    assert.ok(err instanceof ProgramRefusal, String(err));
    return err;
  }
}

test("PATH is read as libuv reads it: quotes end an entry's ;, each end drops on its own, nothing is trimmed", () => {
  assert.deepEqual(pathFolders({ PATH: `  x;'y';"z;w";"open` }), ["  x", "y", "z;w", "open"]);
  assert.deepEqual(pathFolders({ path: "a;;b;" }), ["a", "b"]);
});

test("a bare name found as .exe is started, with no refusal", { skip: SKIP }, () => {
  const dir = rowDir();
  put(dir, "tool.exe");
  assert.equal(refused("tool", dir), null);
});

test("a bare name found only as .cmd is refused before the form, naming the shim's path in lower case", { skip: SKIP }, () => {
  const dir = rowDir();
  const shim = put(dir, "pnpm.cmd");
  const err = refused("pnpm", dir);
  assert.equal(err?.exitCode, EXIT_SHIM);
  assert.ok(has(err.message, shim), err.message);
  assert.ok(err.message.includes(shim), err.message);
  assert.match(err.message, /without a shell/);
});

test("a .cmd with an .exe of the same name beside it is started, the .exe being found first", { skip: SKIP }, () => {
  const dir = rowDir();
  put(dir, "pnpm.cmd");
  put(dir, "pnpm.exe");
  assert.equal(refused("pnpm", dir), null);
});

test("a bare name found only as .bat is refused", { skip: SKIP }, () => {
  const dir = rowDir();
  put(dir, "batty.bat");
  assert.equal(refused("batty", dir)?.exitCode, EXIT_SHIM);
});

test("a bare name found only as .ps1 is refused", { skip: SKIP }, () => {
  const dir = rowDir();
  put(dir, "scripty.ps1");
  assert.equal(refused("scripty", dir)?.exitCode, EXIT_SHIM);
});

test("a program given by a path ending .cmd that exists is refused, naming it", { skip: SKIP }, () => {
  const dir = rowDir();
  const shim = put(dir, "given.cmd");
  const err = refused(shim, "");
  assert.equal(err?.exitCode, EXIT_SHIM);
  assert.ok(has(err.message, shim), err.message);
});

test("a bare name nothing is found for is refused as not found on PATH", { skip: SKIP }, () => {
  const dir = rowDir();
  const err = refused("nothing-here", dir);
  assert.equal(err?.exitCode, EXIT_NOT_FOUND);
  assert.match(err.message, /nothing-here not found on PATH/);
});

test("an extensionless path with a .cmd shim beside it is refused as that shim, exit 65", { skip: SKIP }, () => {
  const dir = rowDir();
  put(dir, "pnpm");
  const shim = put(dir, "pnpm.cmd");
  const err = refused(join(dir, "pnpm"), "");
  assert.equal(err?.exitCode, EXIT_SHIM);
  assert.ok(has(err.message, shim), err.message);
});

test("an extensionless path with an .exe beside it is started, with no refusal", { skip: SKIP }, () => {
  const dir = rowDir();
  put(dir, "tool");
  put(dir, "tool.exe");
  assert.equal(refused(join(dir, "tool"), ""), null);
});

test("an extensionless path with nothing beside it is refused as not found, exit 127", { skip: SKIP }, () => {
  const dir = rowDir();
  const missing = join(dir, "pnpm");
  const err = refused(missing, "");
  assert.equal(err?.exitCode, EXIT_NOT_FOUND);
  assert.ok(err.message.startsWith(`not found: ${missing}`), err.message);
});

test("a PATH entry with a leading space is not trimmed, so the folder is not found", { skip: SKIP }, () => {
  const dir = rowDir();
  put(dir, "tool.exe");
  assert.equal(refused("tool", ` ${dir}`)?.exitCode, EXIT_NOT_FOUND);
});

test("a PATH entry in single quotes, or with an unclosed double quote, is read as libuv reads it", { skip: SKIP }, () => {
  const dir = rowDir();
  put(dir, "tool.exe");
  assert.equal(refused("tool", `'${dir}'`), null);
  assert.equal(refused("tool", `"${dir}`), null);
});

test("a drive-relative path is looked for where the spawn looks, and refused as not found when missing", { skip: SKIP }, () => {
  const dir = rowDir();
  put(dir, "tool.exe");
  const was = process.cwd();
  process.chdir(dir);
  try {
    const drive = dir.slice(0, 2);
    assert.equal(refused(`${drive}tool.exe`, ""), null);
    const err = refused(`${drive}missing.exe`, "");
    assert.equal(err?.exitCode, EXIT_NOT_FOUND);
    assert.ok(err.message.startsWith(`not found: ${drive}missing.exe`), err.message);
  } finally {
    process.chdir(was);
  }
});

test("off Windows a path that is no file is refused, and nothing else is", () => {
  assert.throws(
    () => assertStartable("/nonexistent-folder/missing-tool", { env: {}, platform: "linux" }),
    (err) => err instanceof ProgramRefusal && err.exitCode === EXIT_NOT_FOUND,
  );
  assert.equal(assertStartable("pnpm.cmd", { env: {}, platform: "darwin" }), undefined);
  assert.equal(assertStartable("nothing-here", { env: {}, platform: "linux" }), undefined);
});

test("a command whose program is a path that is no file is refused before the form, and nothing runs", { timeout: 60_000 }, async () => {
  const dir = rowDir();
  const missing = join(dir, "missing-tool.exe");
  const run = launch(SECRET_RUN, ["generic", "--prompt", "x", "--no-check", "--", missing], {
    env: { ...ownState(join(dir, "state")).env, ...env(dir) },
  });
  const r = await run.done;
  assert.equal(r.code, EXIT_NOT_FOUND, r.stderr);
  assert.ok(r.stderr.includes(`not found: ${missing}`), r.stderr);
  assert.deepEqual(run.formUrls(), []);
});

test("a shim named on the command line is refused before the form opens, and nothing runs", { skip: SKIP, timeout: 60_000 }, async () => {
  const dir = rowDir();
  const shim = put(dir, "pnpm.cmd");
  const run = launch(SECRET_RUN, ["generic", "--prompt", "x", "--no-check", "--", "pnpm"], {
    env: { ...ownState(join(dir, "state")).env, ...env(dir) },
  });
  const r = await run.done;
  assert.equal(r.code, EXIT_SHIM, r.stderr);
  assert.ok(has(r.stderr, shim), r.stderr);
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
  const dir = rowDir();
  const shim = put(dir, "checker.cmd");
  const root = ownRoot(join(dir, "root"), { "stand-in": checkProfile(shim) });
  const run = launch(SECRET_RUN, ["stand-in", "--", process.execPath, "-e", ""], {
    root,
    env: { ...ownState(join(dir, "state")).env, ...env(dir) },
  });
  const r = await run.done;
  assert.equal(r.code, EXIT_SHIM, r.stderr);
  assert.ok(r.stderr.includes("the stand-in profile's check"), r.stderr);
  assert.ok(has(r.stderr, shim), r.stderr);
  assert.deepEqual(run.formUrls(), []);
});

test("a profile's check command that is an .exe is started, and the form opens", { skip: SKIP, timeout: 60_000 }, async () => {
  const dir = rowDir();
  const exe = put(dir, "checker.exe");
  const root = ownRoot(join(dir, "root"), { "stand-in": checkProfile(exe) });
  const run = launch(SECRET_RUN, ["stand-in", "--", process.execPath, "-e", ""], {
    root,
    env: { ...ownState(join(dir, "state")).env, ...env(dir) },
  });
  await run.formUrl();
  assert.ok(!run.stderr.includes("profile's check"), run.stderr);
  run.child.kill();
  await run.done;
});
