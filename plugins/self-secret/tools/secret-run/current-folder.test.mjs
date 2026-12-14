// On Windows a program started by its name alone is looked for in the current folder before PATH,
// unless the process that starts it has NoDefaultCurrentDirectoryInExePath and its libuv heeds it: 1.48.0
// or later, which Node 22 has and Node 20 hasn't. Claude Code sets the variable for what it runs; a plain
// terminal doesn't. secret-run keeps the current folder out either way: a program planted there never
// gets the pasted value, as the command or as a check, held or not (env.mjs, closeCurrentFolder; hold.mjs,
// brokerEnv). On an earlier libuv it refuses every run, so this file is for Node 22 or later;
// earlier-node.test.mjs shows the refusal.
//
// Windows alone: elsewhere a name is looked for on PATH, and these are skipped. Each stand-in program is
// a copy of node.exe named zz-tool.exe, one in a folder on PATH ("bin") and one planted in the current
// folder ("plant"); the script they run says which of the two ran it, and whether the pasted value was in
// its environment. Every run starts without the variable, as a plain terminal does. The file uses nothing
// of secret-run but its command line, so it runs as it is against an earlier version, to show what that
// one does.
//
//   node --test plugins/self-secret/tools/secret-run/current-folder.test.mjs

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { assertNoLeak, ownRoot, ownState, post, rootedCli, watch, withOpener } from "./testkit.mjs";

const SKIP =
  process.platform === "win32"
    ? false
    : "Windows alone looks in the current folder for a program named without one";
const RULE = "NoDefaultCurrentDirectoryInExePath";
const node = process.execPath;
/** A made-up value, built here, at run time. */
const VALUE = `made-up-folder-${randomBytes(6).toString("hex")}+/=x`;

/**
 * Says which folder's zz-tool ran it, whether the variable is in its environment, and whether the pasted
 * value is: never the value. Windows gives a program its whole path, with any "." of the name it was
 * started by left in (<plant>\.\zz-tool.exe for .\zz-tool.exe), so the dots are resolved. That never asks
 * the current folder: a path that isn't whole is said as it is, and so matches neither folder's name.
 */
const SAY = `
import { basename, dirname, isAbsolute, resolve } from "node:path";
const ran = process.execPath;
console.log("RAN " + (isAbsolute(ran) ? basename(dirname(resolve(ran))) : ran) + " RULE " + (process.env.${RULE} === undefined ? "unset" : "set")
  + " VALUE " + (Object.values(process.env).some((v) => v.startsWith("made-up-folder-")) ? "here" : "no"));
`;
/** Starts zz-tool by name from its own current folder, with nothing in the way: what Windows does by itself. */
const BARE = `
import { spawnSync } from "node:child_process";
const r = spawnSync("zz-tool", process.argv.slice(2), { encoding: "utf8" });
console.log(r.stdout + (r.error?.code ?? ""));
`;

let dir;
let plant;
let shellPlant;
/** The runs' state folder, and the environment that puts it there: their profiles are their own (ownState). */
let own;
/** The trust roots: the profiles a command check runs from are the person's own (rootedCli). */
let root;
let staleRoot;
let say;
let bare;
/** Why the runs can't show anything here, once looked at; null when they can. */
let cannotShow = null;

/** A run's environment: this process's without the variable in any spelling, then what the run sets. */
function plain(set = {}) {
  const over = {
    PATH: `${join(dir, "bin")};${join(process.env.SystemRoot ?? "C:\\Windows", "System32")}`,
    // The stand-in opener as its browser (a Node script run by Node's own path), its own file of addresses.
    ...withOpener(),
    ...own.env,
    // The home folder, where a hold's broker runs: the planted program is in its current folder too.
    USERPROFILE: plant,
    ...set,
  };
  const gone = new Set([RULE, ...Object.keys(over)].map((name) => name.toUpperCase()));
  return {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !gone.has(name.toUpperCase())),
    ),
    ...over,
  };
}

before(() => {
  if (SKIP) return;
  dir = mkdtempSync(join(tmpdir(), "self-secret-folder-"));
  [plant, shellPlant] = ["plant", "shell-plant"].map((name) => join(dir, name));
  own = ownState(join(dir, "local"));
  for (const d of [plant, shellPlant, join(dir, "bin")]) mkdirSync(d);
  copyFileSync(node, join(plant, "zz-tool.exe"));
  copyFileSync(node, join(dir, "bin", "zz-tool.exe"));
  // Stands in for a planted cmd.exe: whatever it is asked, it isn't a shell.
  copyFileSync(node, join(shellPlant, "cmd.exe"));
  [say, bare] = [
    ["say.mjs", SAY],
    ["bare.mjs", BARE],
  ].map(([name, text]) => {
    writeFileSync(join(dir, name), text);
    return join(dir, name);
  });
  const argv = { type: "command", argv: ["zz-tool", say] };
  const shell = { type: "command", shell: `zz-tool "${say}"` };
  root = ownRoot(join(dir, "root"), {
    "by-argv": { envVar: "FOLDER_A_KEY", prompt: "Paste it.", check: argv },
    "by-shell": { envVar: "FOLDER_B_KEY", prompt: "Paste it.", check: shell },
    // Its check is named by its whole path, so whatever it shows is the command's.
    "by-path": { envVar: "FOLDER_D_KEY", prompt: "Paste it.", check: { type: "command", argv: [node, "-e", ""] } },
  });
  // The same shell check beside a stale profile whose variable is the one that names the shell.
  staleRoot = ownRoot(join(dir, "stale-root"), {
    "stale-shell": { envVar: "ComSpec", prompt: "Paste it.", check: argv },
    "by-stale": { envVar: "FOLDER_C_KEY", prompt: "Paste it.", check: shell },
  });
  const seen = spawnSync(node, [bare, say], { cwd: plant, env: plain(), encoding: "utf8" });
  if (!seen.stdout.includes("RAN plant RULE unset VALUE no"))
    cannotShow = `a program started by name here, without ${RULE}, isn't the current folder's (${seen.stdout.trim()}${seen.stderr.trim()}), so nothing here could show secret-run's part`;
});

after(() => {
  if (SKIP || dir === undefined) return;
  const holds = join(own.home, "secret-run", "holds");
  for (const name of existsSync(holds) ? readdirSync(holds) : [])
    try {
      process.kill(JSON.parse(readFileSync(join(holds, name), "utf8")).pid);
    } catch {
      // already gone
    }
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
});

const start = (args, { cwd = plant, set, from = root } = {}) => {
  const env = plain(set);
  return watch(
    spawn(node, [rootedCli(from), ...args], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    }),
    env,
  );
};

/** Runs secret-run, pastes the value, and resolves what it printed, its form's answer with it. */
async function pasted(args, how) {
  const cli = start(args, how);
  const accepted = await post(await cli.formUrl(), { v: VALUE });
  if (!accepted.body.includes("Received.")) {
    // Refused: why is said on its own line, which a failure here should show.
    await cli.waitFor(/that key didn't work/, 5_000).catch(() => {});
    cli.child.kill();
  }
  return { ...(await cli.done), body: accepted.body };
}

/**
 * Skips, saying why, where the machine itself can't show the difference. Where CI is set no one reads a
 * skip, and a run that showed nothing would look like one that passed: there it fails.
 */
function able(t) {
  if (cannotShow !== null && process.env.CI) assert.fail(cannotShow);
  if (cannotShow !== null) t.skip(cannotShow);
  return cannotShow === null;
}

for (const profile of ["by-argv", "by-shell"]) {
  test(`a held run named without a folder is PATH's, never the current folder's: the check (${profile}) and the command, with or without another paste`, { skip: SKIP }, async (t) => {
    if (!able(t)) return;
    try {
      const first = await pasted([profile, "--hold", "1", "--", "zz-tool", say]);
      assert.match(first.stderr, /the key works; it reached RAN bin RULE set VALUE no\./, "the check, in the broker, in the home folder");
      assert.equal(first.code, 0, first.stderr);
      assert.match(first.stdout, /^RAN bin RULE unset VALUE here\r?$/m, "the command, with its caller's own environment");
      const later = await start([profile, "--use-hold", "--", "zz-tool", say]).done;
      assert.equal(later.code, 0, later.stderr);
      assert.match(later.stdout, /^RAN bin RULE unset VALUE here\r?$/m, "a later command");
      assertNoLeak(first.stdout + first.stderr + later.stdout + later.stderr, VALUE);
    } finally {
      await start(["--end-hold", profile]).done;
    }
  });

  test(`a run without a hold named without a folder is PATH's, never the current folder's: the check (${profile}) and the command`, { skip: SKIP }, async (t) => {
    if (!able(t)) return;
    const r = await pasted([profile, "--", "zz-tool", say]);
    assert.match(r.stderr, /the key works; it reached RAN bin RULE set VALUE no\./, "the check, in secret-run's own folder");
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^RAN bin RULE unset VALUE here\r?$/m, "the command, with its caller's own environment");
    assertNoLeak(r.stdout + r.stderr, VALUE);
  });
}

test("a held command named without a folder is PATH's though its check is named by its path: the program that gets the value", { skip: SKIP }, async (t) => {
  if (!able(t)) return;
  try {
    const r = await pasted(["by-path", "--hold", "1", "--", "zz-tool", say]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^RAN bin RULE unset VALUE here\r?$/m);
    assertNoLeak(r.stdout + r.stderr, VALUE);
  } finally {
    await start(["--end-hold", "by-path"]).done;
  }
});

test("a generic run's command named without a folder is PATH's, never the current folder's", { skip: SKIP }, async (t) => {
  if (!able(t)) return;
  const r = await pasted(["generic", "--prompt", "Paste it.", "--no-check", "--", "zz-tool", say]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^RAN bin RULE unset VALUE here\r?$/m);
});

test("a command named by its path in the current folder still runs", { skip: SKIP }, async (t) => {
  if (!able(t)) return;
  const r = await pasted(["generic", "--prompt", "Paste it.", "--no-check", "--", ".\\zz-tool.exe", say]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^RAN plant RULE unset VALUE here\r?$/m);
});

test("a stale profile naming ComSpec leaves a held shell check the machine's own shell, never a cmd.exe planted in its folder", { skip: SKIP }, async (t) => {
  if (!able(t)) return;
  try {
    const r = await pasted(["by-stale", "--hold", "1", "--", node, "-e", ""], {
      set: { USERPROFILE: shellPlant },
      from: staleRoot,
    });
    assert.match(r.stderr, /the key works; it reached RAN bin RULE set VALUE no\./);
    assert.equal(r.code, 0, r.stderr);
  } finally {
    await start(["--end-hold", "by-stale"]).done;
  }
});
