// On Windows secret-run needs Node.js 22 or later: on an earlier one, whose libuv doesn't heed
// NoDefaultCurrentDirectoryInExePath, every run is refused before a form opens, and what runs nothing
// still answers. value-vars.test.mjs shows that on a stand-in for such a Node, on any machine. Here
// nothing stands in: it is shown on the Node this file is run on, and only Windows with Node 20 or
// earlier shows the refusal. Anywhere else the same runs must not be refused, and the form they open must
// be seen, which is what gives "no form opened" its weight. Which of the two it is, is asked of the
// platform and Node's own version alone, never of secret-run's rule.
//
//   node --test plugins/self-secret/tools/secret-run/earlier-node.test.mjs

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { cancelUrl, laidOver, ownRoot, ownState, post, rootedCli, scratch, watch, withOpener } from "./testkit.mjs";

const WINDOWS = process.platform === "win32";
const MAJOR = Number(process.versions.node.split(".")[0]);
/** Windows with Node 20 or earlier, none of which has a libuv that heeds the variable. */
const REFUSED = WINDOWS && MAJOR <= 20;
/** Node 21 took that libuv up on the way, so it is neither. */
const SKIP = WINDOWS && MAJOR === 21 ? "Node 21 changed libuv between its releases" : false;
const RULE = "NoDefaultCurrentDirectoryInExePath";
const node = process.execPath;

let tmp;
/** The run's state folder, and the environment that puts it there: its profiles are its own (ownState). */
let own;
/** The trust root, whose own profiles file holds the named profile: a command check runs only from there. */
let root;
/** What a command that ran would leave. */
let ran;
before(() => {
  tmp = scratch();
  own = ownState(join(tmp.dir, "local"));
  ran = join(tmp.dir, "ran");
  root = ownRoot(join(tmp.dir, "root"), {
    named: { envVar: "EARLIER_NODE_KEY", prompt: "Paste it.", check: { type: "command", argv: [node, "-e", ""] } },
  });
});
after(() => tmp.cleanup());

/** secret-run as it is, with the variable set in its environment or not there in any spelling; watched. */
function start(args, rule) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== RULE.toUpperCase()));
  const all = withOpener(laidOver(env, { ...(rule ? { [RULE]: "1" } : {}), ...own.env }));
  return watch(
    spawn(node, [rootedCli(root), ...args], {
      env: all,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    }),
    all,
  );
}

/**
 * Runs it to its end. A form it opens is cancelled once the stand-in opener has its address, however long that takes: the
 * time allowed is this file's patience, never the form's, so a slow machine shows what a fast one does.
 */
async function ended(args, rule) {
  const cli = start(args, rule);
  const url = await Promise.race([
    cli.formUrl(120_000).then(
      (address) => address,
      () => null,
    ),
    cli.done.then(() => null),
  ]);
  // Ended before it was cancelled: how it ended says what there is to say.
  if (url !== null) await post(cancelUrl(url), {}).catch(() => null);
  return cli.done;
}

for (const rule of [false, true])
  test(`${REFUSED ? "refused: " : "not refused: "}every kind of run on this platform and Node, the variable ${rule ? "set" : "not set"}`, { skip: SKIP }, async () => {
    const command = ["--", node, "-e", `require("node:fs").writeFileSync(${JSON.stringify(ran)}, "")`];
    for (const [args, form] of [
      [["generic", "--prompt", "x", "--no-check", ...command], "generic"],
      [["named", ...command], "named"],
      [["named", "--hold", "1", ...command], "named"],
      [["named", "--use-hold", ...command], null],
    ]) {
      const says = args.slice(0, args.indexOf("--")).join(" ");
      const r = await ended(args, rule);
      const refusal = `secret-run: on Windows secret-run needs Node.js 22 or later, and this is ${process.version}: `;
      assert.equal(r.stderr.includes(refusal), REFUSED, `${says}: ${r.stderr}`);
      assert.equal(r.stderr.includes(`the form for ${form} is opening in your browser.`), form !== null && !REFUSED, `${says}: ${r.stderr}`);
      assert.deepEqual([r.code, r.stdout], [REFUSED ? 64 : 1, ""], `${says}: ${r.stderr}`);
      assert.equal(existsSync(ran), false, `${says}: the command ran`);
    }
  });

test("what runs nothing answers on any platform and Node", { skip: SKIP }, async () => {
  for (const [args, says] of [
    [["--list"], /^named  EARLIER_NODE_KEY/m],
    [["--hold-status"], /^No active holds\.$/m],
    [["--end-hold", "named"], /^No active hold for named\.$/m],
    [["--help"], /^secret-run <profile>/],
  ]) {
    const r = await start(args, false).done;
    assert.equal(r.code, 0, `${args.join(" ")}: ${r.stderr}`);
    assert.match(r.stdout, says);
  }
});
