// What each side of a hold's socket does with what it can't read. A broker refuses it or hangs up, and serves
// its next caller. A caller ends plainly: what answers with it is no broker, and is sent nothing but a nonce;
// once a broker has proved itself, it ends that one exchange, and the record stays.
//
// Each frame of the protocol (frames.mjs) is sent wrong as a whole (not JSON, not an object, of another type,
// too long, cut off), and with each of its fields holding each value of one table (WRONG_VALUES), one field
// at a time, at each stage and on each side.
//
//   node --test plugins/self-secret/tools/secret-run/frames.test.mjs

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Socket, connect, createServer } from "node:net";
import { dirname, join, parse, sep as SEP } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FIRST_FRAME_MAX, MAX_FRAME, frame, frameReader, json, jsonObject } from "./frames.mjs";
import { exchange, holdFile, holdsDir, liveHold, pidAlive, proof, sameSecret, writeHold } from "./hold.mjs";
import { FAKE, SECRET_RUN, assertNoLeak, cancelUrl, fakeCheck, launch, post, profilesFile, scratch, watch } from "./testkit.mjs";

const node = process.execPath;
const ROOT = parse(node).root;
/** What a record no broker has holds, made up and built here. */
const NO_BROKERS = randomBytes(24).toString("hex");

let tmp;
let check;
let profiles;
let state;
let home;
let reader;
let harness;
let failing;
/** Set once this file's tests are over: no lane takes another case. */
let ended = false;
/** What is open here, and is closed with this file, however its tests ended: the peers, and the connections to a broker. */
const peers = new Set();
const connections = new Set();

before(async () => {
  tmp = scratch();
  check = await fakeCheck(FAKE);
  profiles = profilesFile(tmp.dir, check.url);
  state = join(tmp.dir, "state");
  home = join(state, "secret-run");
  // Exits 7 once it has read exactly "ok" and then the end of its input, and 8 for anything else.
  reader = tmp.file(
    "reader.mjs",
    `let got = "";
process.stdin.on("data", (d) => (got += d));
process.stdin.on("end", () => process.exit(got === "ok" ? 7 : 8));
`,
  );
  // A broker of its own, with no form and no paste: argv is its home. "plant" on its input makes its next
  // step fail, once; with "still" it never looks at its record by itself.
  harness = tmp.file(
    "harness.mjs",
    `const still = process.argv[3] === "still";
if (still) globalThis.setInterval = () => ({ unref() {} });
const { beginHold } = await import(${JSON.stringify(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "broker.mjs")).href)});
const began = await beginHold({
  profile: { name: "planted", envVar: "PLANTED", fingerprint: "f", redact: [] },
  minutes: 5,
  value: "made-up-for-the-harness",
  home: process.argv[2],
});
console.log("BEGAN " + began.status);
let planted = 0;
process.stdin.on("data", () => {
  const now = Date.now;
  Date.now = () => {
    Date.now = now;
    throw new Error("planted");
  };
  console.log("PLANTED " + ++planted + ".");
});
`,
  );
  // Loaded into secret-run before it starts: after the first FAIL_AFTER connections it makes, the next FAIL_COUNT
  // fail with FAIL_CODE.
  failing = tmp.file(
    "failing.cjs",
    `const net = require("node:net");
const real = net.connect;
let made = 0;
net.connect = (...args) => {
  const n = made++ - Number(process.env.FAIL_AFTER);
  if (n < 0 || n >= Number(process.env.FAIL_COUNT)) return real(...args);
  const sock = new net.Socket();
  const code = process.env.FAIL_CODE;
  setImmediate(() => sock.destroy(Object.assign(new Error(code), { code })));
  return sock;
};
require("node:module").syncBuiltinESMExports();
`,
  );
});

after(async () => {
  ended = true;
  for (const sock of connections) sock.destroy();
  for (const there of peers) await there.close();
  const path = holdFile(home, "stand-in");
  if (existsSync(path))
    try {
      const { pid } = JSON.parse(readFileSync(path, "utf8"));
      if (pid !== process.pid) process.kill(pid);
    } catch {
      // already gone
    }
  await check.close();
  tmp.cleanup();
});

const cli = (args, at = state, env = {}) => launch(SECRET_RUN, args, { home: at, env });

/** What a field may hold that it shouldn't. Absent (undefined) is one. */
const WRONG_VALUES = [
  undefined,
  null,
  true,
  0,
  -1,
  1.5,
  "",
  "x",
  "x".repeat(300),
  "\u0000",
  "\ud800",
  [],
  ["x"],
  [[["x"]]],
  {},
  { toString: 1 },
  { toString: null, valueOf: null },
  { toJSON: 1 },
  { length: 1 },
];
/** Those that aren't text. */
const NOT_TEXT = WRONG_VALUES.filter((v) => typeof v !== "string");
/** A whole payload that isn't a JSON object. */
const WRONG_PAYLOADS = [
  "",
  "{",
  "null",
  "5",
  '"x"',
  "[]",
  '[{"nonce":"x","proof":"x","op":"status"}]',
  "[".repeat(5000) + "]".repeat(5000),
  Buffer.from([0xff, 0xfe, 0x00, 0x80]),
];
/** Every type byte the protocol has, and some it hasn't. */
const TYPES = ["C", "P", "A", "H", "I", "E", "J", "U", "O", "R", "X", "M", "Z", "\u0000", "\u00ff"];

/** A frame's header alone, saying a payload of this many bytes follows. */
const header = (type, length) => {
  const head = frame(type, "");
  head.writeUInt32BE(length, 1);
  return head;
};
/** A frame that stops partway: in its header, and in its payload. */
const cutOff = (type, payload) => {
  const whole = frame(type, payload);
  return [
    [`${type} cut off in its header`, whole.subarray(0, 3)],
    [`${type} cut off in its payload`, whole.subarray(0, whole.length - 2)],
  ];
};
/** What a value or payload is, for a failure's message. */
const shown = (v) => (v === undefined ? "absent" : Buffer.isBuffer(v) ? `bytes ${v.toString("hex")}` : JSON.stringify(v).slice(0, 60));

/** The cases one type of frame has where it is expected: [what, bytes]. */
function wrongFrames(type, right, fields, max) {
  return [
    ...TYPES.filter((t) => t !== type).map((t) => [`${shown(t)} in place of ${type}`, frame(t, right)]),
    ...WRONG_PAYLOADS.map((p) => [`${type} holding ${shown(p)}`, frame(type, p)]),
    ...fields.flatMap(([field, values]) => values.map((v) => [`${type} with ${field} ${shown(v)}`, frame(type, { ...right, [field]: v })])),
    [`${type} a byte too long`, header(type, max + 1)],
    [`${type} as long as a length can say`, header(type, 0xffffffff)],
    ...cutOff(type, right),
  ];
}

/** Every nth case of a list, for what costs a process each: the list itself is run whole elsewhere here. */
const some = (n, cases) => cases.filter((_, i) => i % n === 0);

/** Runs each case, some at a time, each with the number of the one of them it is. One that fails ends it once the others have. */
async function each(cases, run, width = 6) {
  const queue = [...cases];
  const failed = [];
  await Promise.all(
    Array.from({ length: width }, async (_, lane) => {
      for (let c; !ended && (c = queue.shift()); )
        await run(c, lane).catch((err) => {
          failed.push(err);
          queue.length = 0;
        });
    }),
  );
  if (failed.length) throw failed[0];
}

/** A connection to a broker, frame by frame: next() is what came, or null once it is closed. */
function connection(port) {
  const sock = connect({ host: "127.0.0.1", port, noDelay: true });
  connections.add(sock);
  const queue = [];
  const waiters = [];
  let closed = false;
  const deliver = () => {
    while (waiters.length && (queue.length || closed)) waiters.shift()(queue.shift() ?? null);
  };
  sock.on(
    "data",
    frameReader(
      (type, body) => {
        queue.push({ type, body });
        deliver();
      },
      () => sock.destroy(),
    ),
  );
  sock.on("error", () => {
    // a broker that hangs up on us is what most of these expect
  });
  sock.on("close", () => {
    connections.delete(sock);
    closed = true;
    deliver();
  });
  const next = () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("nothing came, and the connection stayed open")), 15_000);
      waiters.push((f) => {
        clearTimeout(timer);
        resolve(f);
      });
      deliver();
    });
  return {
    send: (type, payload) => sock.write(frame(type, payload)),
    /** Sends these bytes one by one, each a write of its own. */
    async dribble(bytes) {
      for (const byte of bytes) {
        await new Promise((r) => sock.write(Buffer.of(byte), () => r()));
        await new Promise((r) => setImmediate(r));
      }
    },
    /** Sends these bytes and no more, and gives every frame that came until it closed. */
    async finish(bytes) {
      sock.end(bytes);
      const got = [];
      for (let f; (f = await next()); ) got.push(f);
      return got;
    },
    next,
    sock,
  };
}

/** A connection taken to where the broker waits for: C, A, H, or a running command's input ("I"). */
async function upTo(stage, record) {
  const c = connection(record.port);
  if (stage === "C") return c;
  c.send("C", { nonce: "n" });
  const p = await c.next();
  assert.equal(p?.type, "P");
  const { nonce } = json(p.body);
  c.right = frame("A", { proof: proof(record.token, "caller", nonce) });
  if (stage === "A") return c;
  c.sock.write(c.right);
  if (stage === "H") return c;
  c.send("H", { op: "run", argv: [node, reader], cwd: tmp.dir, env: process.env, redact: [] });
  assert.equal((await c.next())?.type, "U");
  return c;
}

/** The hold answers its own callers: its status, from the same broker. */
async function assertGoesOn(record, after) {
  assert.ok(pidAlive(record.pid), `the broker ended after ${after}`);
  const { reply } = await exchange(record, { op: "status" });
  assert.ok(reply, `the hold stopped answering after ${after}`);
  return reply;
}

/** How many cases of one part may fail before the part is over: a broker is begun again after each it ended. */
const ENOUGH = 40;

test("a broker, and frames it can't read", { timeout: 240_000 }, async (t) => {
  const begin = async () => {
    const hold = cli(["stand-in", "--profiles", profiles, "--hold", "10", "--", node, "-e", ""]);
    await post(await hold.formUrl(), { v: FAKE });
    assert.equal((await hold.done).code, 0, hold.stderr);
    return JSON.parse(readFileSync(holdFile(home, "stand-in"), "utf8"));
  };
  let record = await begin();
  const run = { op: "run", argv: [node, "-e", ""], cwd: tmp.dir, env: {}, redact: [] };
  /** What went wrong in the part that runs: each case is told at its end, and none keeps the next from being sent. */
  let wrong = [];
  const one = async (what, act) => {
    await act().catch((err) => wrong.push(`${what}: ${err.message}`));
    const went = await assertGoesOn(record, what).catch((err) => err);
    if (went instanceof Error) {
      wrong.push(went.message);
      // A broker on its way out, or gone: the next case has one of its own.
      for (let waited = 0; pidAlive(record.pid) && waited < 5_000; waited += 50) await new Promise((r) => setTimeout(r, 50));
      if (pidAlive(record.pid)) throw went;
      record = await begin();
    }
    if (wrong.length >= ENOUGH) throw new Error(`${wrong.join("\n")}\nand no more was sent`);
  };
  const part = (name, cases) =>
    t.test(name, async () => {
      wrong = [];
      await cases();
      assert.deepEqual(wrong, []);
    });
  try {
    await part("before the caller's nonce", async () => {
      for (const [what, bytes] of wrongFrames("C", { nonce: "n" }, [["nonce", WRONG_VALUES]], FIRST_FRAME_MAX))
        await one(what, async () => {
          // A right frame behind the wrong one, in the same bytes, is not read: what is hung up on stays so.
          const got = await (await upTo("C", record)).finish(Buffer.concat([bytes, frame("C", { nonce: "n" })]));
          // A nonce may be any short text; only such a one, or the frame itself cut in two, is answered.
          for (const f of got) assert.equal(f.type === "P" || f.type === "M", true, what);
        });
      for (const v of [...NOT_TEXT, "x".repeat(300)])
        await one(`nonce ${shown(v)}`, async () => {
          const got = await (await upTo("C", record)).finish(Buffer.concat([frame("C", { nonce: v }), frame("C", { nonce: "n" })]));
          assert.deepEqual(got, [], `nonce ${shown(v)}`);
        });
    });

    await part("at the caller's proof", async () => {
      for (const [what, bytes] of wrongFrames("A", { proof: "p" }, [["proof", WRONG_VALUES]], FIRST_FRAME_MAX))
        await one(what, async () => {
          const c = await upTo("A", record);
          // The right proof and a command behind the wrong one, in the same bytes: neither is read.
          const got = await c.finish(Buffer.concat([bytes, c.right, frame("H", run)]));
          assert.deepEqual(got.filter((f) => f.type !== "M"), [], what);
          for (const f of got) assert.equal(json(f.body).error, "refused", what);
        });
      for (const v of WRONG_VALUES)
        await one(`proof ${shown(v)}`, async () => {
          const got = await (await upTo("A", record)).finish(frame("A", { proof: v }));
          assert.deepEqual(
            got.map((f) => [f.type, json(f.body).message]),
            [["M", "not this hold's token"]],
            `proof ${shown(v)}`,
          );
        });
    });

    await part("at the request", async () => {
      const inside = (make) => NOT_TEXT.filter((v) => v !== undefined).map(make);
      const fields = [
        ["op", WRONG_VALUES],
        ["argv", [...WRONG_VALUES, ...inside((v) => [v]), ...inside((v) => [node, v]), ["\u0000"], [""]]],
        ["cwd", WRONG_VALUES],
        ["env", [...WRONG_VALUES, ...inside((v) => ({ A: v })), { "\u0000": "x" }, { "": "x" }, { A: "\u0000" }]],
        ["redact", [...WRONG_VALUES, ...inside((v) => [v]), ["("], ["x*"]]],
      ];
      for (const [what, bytes] of wrongFrames("H", run, fields, MAX_FRAME))
        await one(what, async () => {
          const got = await (await upTo("H", record)).finish(bytes);
          for (const f of got) assert.notEqual(f.type, "P", what);
        });
      for (const [field, values, message] of [
        ["argv", [...NOT_TEXT.filter((v) => !Array.isArray(v) || v[0] !== "x"), ...inside((v) => [v])], "no command"],
        ["cwd", NOT_TEXT, "no folder to run the command in"],
        ["redact", [...NOT_TEXT.filter((v) => v !== undefined && !Array.isArray(v)), ...inside((v) => [v])], "redaction patterns are strings"],
      ])
        for (const v of values)
          await one(`${field} ${shown(v)}`, async () => {
            const got = await (await upTo("H", record)).finish(frame("H", { ...run, [field]: v }));
            assert.deepEqual(
              got.map((f) => [f.type, json(f.body).message]),
              [["M", message]],
              `${field} ${shown(v)}`,
            );
          });
    });

    await part("in a folder no command starts in, or a long one", async () => {
      /** The answer to a run in this folder: how it ended, and what is said of it. */
      const runIn = async (cwd) => {
        const c = await upTo("H", record);
        c.send("H", { ...run, env: process.env, cwd });
        const got = [];
        for (let f; (f = await c.next()); ) got.push(f);
        assert.deepEqual([got[0]?.type, got.filter((f) => f.type === "X").length, got.at(-1)?.type], ["U", 1, "X"], shown(cwd));
        return json(got.at(-1).body);
      };
      // Folders that aren't there. Windows takes a name of 260 characters (MAX_PATH) and more by its short form, which
      // one that isn't there hasn't, so it is the lengths round that which tell there; elsewhere any would do.
      const parts = (lead, size) => (lead + `zzzzzzzzz${SEP}`.repeat(Math.ceil(size / 10))).slice(0, size - 1) + "z";
      const shapes = [["one name", (n) => "z".repeat(n)], ["from the root", (n) => parts(ROOT, n)], ["wide", (n) => "\u20ac".repeat(n)]];
      if (process.platform === "win32") shapes.push(["by its long name", (n) => parts(`\\\\?\\${ROOT}`, n)]);
      for (const [shape, make] of shapes)
        for (const n of [258, 259, 260, 261, 300, 4095, 4096, 32_766, 32_767, 32_768])
          await one(`a folder of ${n}, ${shape}`, async () => {
            const { code, error } = await runIn(make(n));
            assert.equal(code, 127, `${n}, ${shape}: ${error}`);
            // Why, by its code alone: the same words at every length, and none of the folder's.
            assert.match(error.replace(node, "NODE"), process.platform === "win32" ? /^couldn't start NODE \(ENOENT\)$/ : /^couldn't start NODE \((?:ENOENT|ENAMETOOLONG)\)$/, `${n}, ${shape}`);
          });
      // Folders that are there, as long as the platform lets one be: a held command runs where one runs without a hold.
      const windows = process.platform === "win32";
      const top = join(tmp.dir, "long");
      const named = (path) => (windows ? `\\\\?\\${path}` : path);
      try {
        for (const n of windows ? [258, 259, 260, 300, 1000] : [259, 260, 1000, ...(process.platform === "linux" ? [4000, 4095] : [])]) {
          let path = join(top, String(n));
          while (path.length + 1 < n) path = join(path, "y".repeat(Math.min(200, n - path.length - 1)));
          mkdirSync(named(path), { recursive: true });
          // On Windows by its long name too, by which a folder over 258 can be one a command runs in.
          for (const cwd of windows ? [path, named(path)] : [path])
            await one(`a folder that is there, of ${cwd.length}`, async () => {
              const own = spawnSync(node, ["-e", ""], { cwd, windowsHide: true });
              t.diagnostic(`a folder that is there, of ${cwd.length}: without a hold ${own.status ?? own.error?.code}`);
              if (windows ? cwd === path && n === 258 : n <= 1000) assert.equal(own.status, 0, `${n}: ${own.error}`);
              const { code, error } = await runIn(cwd);
              assert.equal(code, own.status ?? 127, `${cwd.length}: ${error}`);
            });
        }
      } finally {
        if (windows) rmSync(named(top), { recursive: true, force: true });
        else spawnSync("rm", ["-rf", top]);
      }
    });

    await part("beside a running command, whose input and end are its own", async () => {
      await one("every other frame, beside a running command", async () => {
        const c = await upTo("I", record);
        for (const type of TYPES.filter((t) => t !== "I" && t !== "E"))
          for (const p of WRONG_PAYLOADS) c.send(type, p);
        c.send("I", "ok");
        c.send("E", "");
        c.send("E", "{");
        const ends = [];
        for (let f; (f = await c.next()); ) if (f.type === "X") ends.push(json(f.body));
        assert.deepEqual(ends, [{ code: 7, signal: null }]);
      });
      const late = Buffer.concat([frame("E", ""), frame("I", "late"), frame("E", ""), frame("I", "later")]);
      for (const bytes of [late, header("I", MAX_FRAME + 1), header("Z", 0xffffffff), frame("I", "x").subarray(0, 3)])
        await one(`${bytes.toString("hex")} beside a running command`, async () => {
          const cut = await upTo("I", record);
          const got = await cut.finish(bytes);
          assert.deepEqual(got.filter((f) => f.type === "P" || f.type === "J"), []);
        });
    });

    await part("in pieces, and cut short by a reset", async () => {
      // Right frames a byte at a time are read as ever; a wrong one so is refused as ever.
      for (const [asked, answer] of [
        [{ op: "status" }, "J"],
        [{ op: "nothing" }, "M"],
      ])
        await one(`${asked.op}, a byte at a time`, async () => {
          const c = connection(record.port);
          await c.dribble(frame("C", { nonce: "n" }));
          const p = await c.next();
          assert.equal(p?.type, "P");
          await c.dribble(frame("A", { proof: proof(record.token, "caller", json(p.body).nonce) }));
          await c.dribble(frame("H", asked));
          assert.equal((await c.next())?.type, answer);
          c.sock.destroy();
        });
      for (const stage of ["C", "A", "H", "I"])
        await one(`a reset at ${stage}`, async () => {
          const c = await upTo(stage, record);
          c.sock.write(frame(stage, "x").subarray(0, 3));
          c.sock.resetAndDestroy();
          assert.equal(await c.next(), null);
        });
    });

    const status = await assertGoesOn(record, "all of it");
    assert.equal(status.profile, "stand-in");
    const later = await cli(["stand-in", "--profiles", profiles, "--use-hold", "--", node, "-e", "console.log('saw ' + process.env.STAND_IN_KEY)"]).done;
    assert.equal(later.code, 0, later.stderr);
    assert.match(later.stdout, /^saw \[redacted\]$/m, "a later command has the value");
    assertNoLeak(later.stdout + later.stderr, FAKE);
  } finally {
    // Closed first.
    for (const sock of connections) sock.destroy();
    await exchange(record, { op: "end" });
  }
});

/** A harness broker, begun: what it printed and how it ended, its record, and its home. */
async function planted(name, ...args) {
  const at = join(tmp.dir, "harness", name);
  mkdirSync(at, { recursive: true, mode: 0o700 });
  const broker = watch(spawn(node, [...args.filter((a) => a.startsWith("--require=")), harness, at, ...args.filter((a) => !a.startsWith("--require="))], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true }));
  await broker.waitFor(/^BEGAN ok\r?$/m, 30_000);
  return { broker, at, record: JSON.parse(readFileSync(holdFile(at, "planted"), "utf8")) };
}

/** How a harness broker ended, which it has to within the time. */
async function over(broker, what) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what}: the broker didn't end:\n${broker.stdout}${broker.stderr}`)), 30_000);
  });
  try {
    return await Promise.race([broker.done, late]);
  } finally {
    clearTimeout(timer);
    if (broker.child.exitCode === null) broker.child.kill();
  }
}

test("a broker's hold serves its next caller", { timeout: 120_000 }, async () => {
  const { broker, record } = await planted("throws", "still");
  try {
    for (const [i, op] of ["status", "run", "end", "nothing"].entries()) {
      broker.child.stdin.write("plant\n");
      await broker.waitFor(new RegExp(`PLANTED ${i + 1}\\.`), 15_000);
      const failed = await exchange(record, { op, argv: [node, "-e", ""], cwd: tmp.dir, env: {} });
      assert.deepEqual(
        [op, failed.proven, failed.reply, failed.error, failed.exit],
        [op, true, null, null, null],
        "its connection ended, and said nothing",
      );
      await assertGoesOn(record, `a failed ${op}`);
    }
    assert.equal((await exchange(record, { op: "end" })).reply?.ended, true);
    assert.deepEqual([(await over(broker, "ended")).code, broker.stderr], [0, ""]);
  } finally {
    if (broker.child.exitCode === null) broker.child.kill();
  }
});

test("a held command whose output can't be read: its caller is told so, once, and the hold goes on", { timeout: 120_000 }, async () => {
  // The harness's own process gives each child it starts an output that fails once it has printed.
  const breaking = tmp.file(
    "breaking.cjs",
    `const cp = require("node:child_process");
const real = cp.spawn;
cp.spawn = (...args) => {
  const child = real(...args);
  for (const name of (args[2]?.env?.BREAKS ?? "").split(" ").filter(Boolean))
    child.stdout.once("data", () => child[name].destroy(Object.assign(new Error("planted"), { code: "EPLANTED" })));
  return child;
};
require("node:module").syncBuiltinESMExports();
`,
  );
  const { broker, at, record } = await planted("breaks/secret-run", `--require=${breaking}`);
  try {
    const body = "process.stdout.write('begun ' + process.env.PLANTED + '\\n' + process.env.PLANTED.slice(0, 9));";
    const runsOn = `${body} setInterval(() => {}, 1e6)`;
    for (const [breaks, code] of [["stdout", runsOn], ["stderr", runsOn], ["stdout stderr", runsOn], ["stdout", body]]) {
      const what = `${breaks}: ${code}`;
      const c = await upTo("H", record);
      c.send("H", { op: "run", argv: [node, "-e", code], cwd: tmp.dir, env: { ...process.env, BREAKS: breaks }, redact: [] });
      const got = [];
      for (let f; (f = await c.next()); ) got.push(f);
      const ends = got.filter((f) => f.type === "X").map((f) => json(f.body));
      assert.deepEqual(ends, [{ code: 128, error: `the output of ${node} couldn't be read (EPLANTED), and it has ended` }], what);
      assert.equal(got.at(-1).type, "X", what);
      const passedOn = Buffer.concat(got.filter((f) => f.type === "O" || f.type === "R").map((f) => f.body)).toString();
      assert.equal(passedOn, "begun [redacted]\n", what);
      assert.equal((await assertGoesOn(record, what)).running, 0, what);
    }
    const used = await cli(["planted", "--profiles", profiles, "--use-hold", "--", node, "-e", runsOn], dirname(at), { BREAKS: "stdout" }).done;
    assert.equal(used.code, 128, used.stderr);
    assert.match(used.stderr, /^secret-run: the output of .* couldn't be read \(EPLANTED\), and it has ended\r?$/m);
    assert.equal(used.stdout, "begun [redacted]\n");
    assertNoLeak(used.stdout + used.stderr, "made-up-for-the-harness");
    assert.equal((await exchange(record, { op: "end" })).reply?.ended, true);
    assert.deepEqual([(await over(broker, "ended")).code, broker.stderr], [0, ""]);
  } finally {
    if (broker.child.exitCode === null) broker.child.kill();
  }
});

test("a record that isn't this hold's ends it", { timeout: 240_000 }, async () => {
  const records = [
    ["null", () => null],
    ["a number", () => 5],
    ["text", () => "x"],
    ["a list", () => []],
    ["no field at all", () => ({})],
    ["another pid", (record) => ({ ...record, pid: record.pid + 1 })],
    ...NOT_TEXT.map((v) => [`expiresAt ${shown(v)}`, (record) => ({ ...record, expiresAt: v })]),
  ];
  // Each asked of it once, and each left for the broker to find by itself, as it looks at its record.
  await each(
    records.flatMap(([what, make]) => [[what, make, true], [what, make, false]]),
    async ([what, make, asked], lane) => {
      const { broker, at, record } = await planted(`record-${lane}-${randomBytes(3).toString("hex")}`, asked ? "still" : "looks");
      try {
        writeFileSync(holdFile(at, "planted"), JSON.stringify(make(record)) ?? "null");
        if (asked) assert.equal((await exchange(record, { op: "status" })).error, "ended", what);
        assert.deepEqual([what, (await over(broker, what)).code, broker.stderr], [what, 0, ""]);
      } finally {
        if (broker.child.exitCode === null) broker.child.kill();
      }
    },
  );
});

/**
 * What listens at a record's port: answer(sock, nonce, right, n) is called with the caller's nonce, what would
 * prove the record's token (which it sends only where a test has it do so), and which connection this is, from
 * 0. types() is all it was sent.
 */
async function peer(answer) {
  const got = [];
  const socks = new Set();
  let accepted = 0;
  const server = createServer((sock) => {
    const n = accepted++;
    socks.add(sock);
    sock.on("close", () => socks.delete(sock));
    sock.on("error", () => {
      // the caller hung up
    });
    let first = true;
    const read = frameReader(
      (type, body) => {
        if (!first) return;
        first = false;
        const { nonce } = json(body);
        answer(sock, nonce, { proof: proof(NO_BROKERS, "broker", nonce), nonce: "theirs" }, n);
      },
      () => sock.destroy(),
    );
    sock.on("data", (d) => {
      got.push(d);
      read(d);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const there = {
    port: server.address().port,
    /** The type of every frame it was sent. */
    types() {
      const types = [];
      frameReader(
        (type) => types.push(type),
        () => types.push("too long"),
      )(Buffer.concat(got));
      return types.join("");
    },
    /** Listens no more; what is connected stays. */
    stop: () => server.close(),
    close: () =>
      new Promise((r) => {
        peers.delete(there);
        server.close(() => r());
        for (const sock of socks) sock.destroy();
      }),
  };
  peers.add(there);
  return there;
}

const recordAt = (port) => ({
  profile: "stand-in",
  envVar: "STAND_IN_KEY",
  pid: process.pid, // alive: only what answers tells
  port,
  token: NO_BROKERS,
  startedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
});

/** A record in its place in a state folder of the lane's own; gives where the record is, and the folder. */
function place(lane, record) {
  const at = join(tmp.dir, "lanes", String(lane));
  const in_ = join(at, "secret-run");
  if (!existsSync(holdsDir(in_))) {
    mkdirSync(at, { recursive: true, mode: 0o700 });
    writeHold(in_, record);
  } else writeFileSync(holdFile(in_, record.profile), JSON.stringify(record), { mode: 0o600 });
  return { at, home: in_, path: holdFile(in_, record.profile) };
}

/** What stands where a broker's proof should be: [what, bytes to answer with, given the right answer]. */
const WRONG_PROOFS = wrongFrames("P", { proof: "p", nonce: "theirs" }, [["proof", WRONG_VALUES]], FIRST_FRAME_MAX).map(([what, bytes]) => [what, () => bytes]);
/** The same with the proof right and its nonce wrong. */
const WRONG_NONCES = NOT_TEXT.map((v) => [`P with its nonce ${shown(v)}`, (right) => frame("P", { ...right, nonce: v })]);
/** What says nothing that could be read whole. */
const HANGS_UP = [
  ["hangs up", (sock) => sock.end()],
  ["resets", (sock) => sock.resetAndDestroy()],
  ...cutOff("P", { proof: "p", nonce: "theirs" }).map(([what, bytes]) => [what, (sock) => sock.end(bytes)]),
];

test("a caller sends nothing but its nonce to what answers something it can't read, and takes it for no broker", { timeout: 120_000 }, async () => {
  for (const [what, bytes] of [...WRONG_PROOFS, ...WRONG_NONCES]) {
    const cut = what.includes("cut off");
    // Then the right proof and an answer, in the same bytes: what has been hung up on proves and answers nothing after.
    const there = await peer((sock, nonce, right) =>
      sock.end(Buffer.concat([bytes(right), ...(cut ? [] : [frame("P", right), frame("J", { uses: 1 })])])),
    );
    const result = await exchange(recordAt(there.port), { op: "status" });
    await there.close();
    assert.deepEqual(
      [what, there.types(), result.notBroker, result.hungUp, result.proven, result.reply, result.error, result.timedOut],
      [what, "C", !cut, cut, false, null, null, false],
    );
  }
  for (const [what, act] of HANGS_UP) {
    const there = await peer((sock) => act(sock));
    const result = await exchange(recordAt(there.port), { op: "status" });
    await there.close();
    assert.deepEqual([what, result.notBroker, result.hungUp, result.reply], [what, false, true, null]);
  }
});

/** What a connection that never stands can fail with. */
const CODES = ["EACCES", "EADDRINUSE", "EADDRNOTAVAIL", "ECONNREFUSED", "ECONNRESET", "EMFILE", "ENFILE", "ENOBUFS", "ENOTCONN", "ETIMEDOUT"];
/** Stands in for net.connect: the connection fails with the code. */
const dialing = (code) => () => {
  const sock = new Socket();
  setImmediate(() => sock.destroy(Object.assign(new Error(code), { code })));
  return sock;
};

test("a connection that can't be made is a hang-up, while the record's pid lives", { timeout: 120_000 }, async () => {
  for (const code of CODES) {
    const { path, home: at } = place("codes", recordAt(1));
    const io = { dial: dialing(code) };
    const result = await exchange(recordAt(1), { op: "status" }, io);
    assert.deepEqual(
      [code, result.hungUp, result.notBroker, result.timedOut, result.proven, result.reply],
      [code, true, false, false, false, null],
    );
    const { record: _, ...live } = await liveHold(at, "stand-in", io);
    assert.deepEqual([code, live], [code, { status: null, hungUp: true }]);
    assert.equal(existsSync(path), true, `${code}: the record stays`);
  }
  // Nothing at the port at all, and no stand-in.
  const there = await peer(() => {});
  await there.close();
  const { path, home: at } = place("codes", recordAt(there.port));
  const { record: _, ...live } = await liveHold(at, "stand-in");
  assert.deepEqual([live, existsSync(path)], [{ status: null, hungUp: true }, true]);
});

test("a record whose port or token isn't one answers as no broker", async () => {
  for (const port of WRONG_VALUES.filter((v) => v !== undefined && v !== 0 && v !== "")) {
    const result = await exchange({ ...recordAt(1), port }, { op: "status" });
    assert.deepEqual([shown(port), result.reply, result.notBroker || result.hungUp], [shown(port), null, true]);
  }
  for (const token of NOT_TEXT) {
    const there = await peer((sock, nonce) => sock.end(frame("P", { proof: proof("another", "broker", nonce), nonce: "theirs" })));
    const result = await exchange({ ...recordAt(there.port), token }, { op: "status" });
    await there.close();
    assert.deepEqual([shown(token), there.types(), result.notBroker], [shown(token), "C", true]);
  }
});

const useHold = ["stand-in", "--use-hold", "--", node, "-e", ""];

/** Runs a command of secret-run on a record whose port a peer answers at, and gives what came of it. */
async function commandAt(lane, args, answer, env) {
  const there = await peer(answer);
  try {
    const { at, path } = place(lane, recordAt(there.port));
    const r = await cli(args, at, env).done;
    return { ...r, types: there.types(), kept: existsSync(path), said: `${args.join(" ")}: ${r.stdout}${r.stderr}` };
  } finally {
    await there.close();
  }
}

/** What each command says where there is no hold, and where there is one that doesn't answer. */
const NONE = [
  [useHold, 1, /no active hold for stand-in/],
  [["--hold-status"], 0, /^No active holds\.$/m],
  [["--end-hold", "stand-in"], 0, /^No active hold for stand-in\.$/m],
];
const SILENT = [
  [useHold, 1, /the hold for stand-in did not answer, and nothing was sent; its record names pid \d+\.$/m],
  [["--hold-status"], 0, /^stand-in {2}not answering \(its record names pid \d+\)\r?\nOne that isn't answering ends at its time, or when its record is removed, which --end-hold names\.$/m],
  [["--end-hold", "stand-in"], 1, /^The hold for stand-in did not answer; its record names pid \d+\. The hold ends at its time, or when its record is removed: .*stand-in\.json$/m],
];

function assertPlain(r, what, [args, code, says]) {
  const said = `${what}, ${r.said}`;
  assert.equal(r.code, code, said);
  assert.match(r.stdout + r.stderr, says, said);
  assert.doesNotMatch(r.stderr, /^\s+at /m, said);
  return said;
}

test("each command of secret-run ends plainly at such a peer, and the record goes as a dead hold's does", { timeout: 240_000 }, async () => {
  const cases = [...WRONG_PROOFS.filter(([what]) => !what.includes("cut off")), ...WRONG_NONCES].map(([what, bytes]) => [what, (sock, nonce, right) => sock.end(bytes(right))]);
  await each(
    [
      ...cases.map(([what, answer]) => [what, answer, NONE[0]]),
      ...NONE.slice(1).flatMap((command, i) => some(3, cases.slice(i)).map(([what, answer]) => [what, answer, command])),
    ],
    async ([what, answer, command], lane) => {
      const r = await commandAt(lane, command[0], answer);
      const said = assertPlain(r, what, command);
      assert.match(r.types, /^C*$/, said);
      assert.equal(r.kept, false, `${said}: the record is cleared`);
    },
  );
});

test("each command says that what only hangs up did not answer, and leaves the record", { timeout: 240_000 }, async () => {
  await each(
    HANGS_UP.flatMap(([what, answer]) => SILENT.map((command) => [what, answer, command])),
    async ([what, answer, command], lane) => {
      const r = await commandAt(lane, command[0], answer);
      const said = assertPlain(r, what, command);
      assert.match(r.types, /^C*$/, said);
      assert.equal(r.kept, true, `${said}: the record stays`);
    },
  );
});

/** An environment in which secret-run's own connections fail with the code: all after the first few, or only so many. */
const failsWith = (code, after = 0, count = 1_000) => ({
  NODE_OPTIONS: `--require "${failing.replaceAll("\\", "/")}"`,
  FAIL_CODE: code,
  FAIL_AFTER: String(after),
  FAIL_COUNT: String(count),
});
const TAKES_ITS_PLACE = /the hold already there for stand-in didn't answer; this one takes its place\./;

test("each command says that a hold it can't connect to did not answer, and leaves the record", { timeout: 240_000 }, async () => {
  const never = (sock) => sock.destroy();
  const status = (sock, nonce, right) => sock.end(Buffer.concat([frame("P", right), frame("J", STATUS)]));
  await each(
    CODES.flatMap((code) => [
      ...SILENT.map((command) => [code, 0, never, command]),
      // Its status came, and the connection for its end fails.
      [code, 1, status, SILENT[2]],
    ]),
    async ([code, after, answer, command], lane) => {
      const r = await commandAt(lane, command[0], answer, failsWith(code, after));
      const said = assertPlain(r, `${code} after ${after}`, command);
      assert.match(r.types, after ? /^C/ : /^$/, said);
      assert.equal(r.kept, true, `${said}: the record stays`);
    },
  );
});

test("--hold at such a peer asks for the value, as where there is no hold", { timeout: 120_000 }, async () => {
  const few = [
    ...some(7, WRONG_PROOFS.filter(([what]) => !what.includes("cut off"))).map(([what, bytes]) => [what, (sock, nonce, right) => sock.end(bytes(right)), {}, false]),
    ...HANGS_UP.map(([what, answer]) => [what, answer, {}, true]),
    ...some(3, CODES).map((code) => [code, (sock) => sock.destroy(), failsWith(code), true]),
  ];
  await each(few, async ([what, answer, env, hangsUp], lane) => {
    const there = await peer(answer);
    try {
      const { at } = place(lane, recordAt(there.port));
      const run = cli(["stand-in", "--profiles", profiles, "--hold", "1", "--", node, "-e", ""], at, env);
      await post(cancelUrl(await run.formUrl()), {});
      const r = await run.done;
      assert.equal(r.code, 1, `${what}: ${r.stderr}`);
      assert.match(r.stderr, /the form for stand-in is opening in your browser\./, what);
      assert.equal(TAKES_ITS_PLACE.test(r.stderr), hangsUp, `${what}: ${r.stderr}`);
      assert.match(there.types(), /^C*$/, what);
    } finally {
      await there.close();
    }
  });
});

test("--hold over a hold that hangs up takes its place, and that one ends once it looks", { timeout: 120_000 }, async () => {
  const at = join(tmp.dir, "over");
  const path = holdFile(join(at, "secret-run"), "stand-in");
  const hold = (env) => cli(["stand-in", "--profiles", profiles, "--hold", "5", "--", node, "-e", ""], at, env);
  mkdirSync(at, { mode: 0o700 });
  const pid = () => JSON.parse(readFileSync(path, "utf8")).pid;
  const started = [];
  try {
    const first = hold({});
    await post(await first.formUrl(), { v: FAKE });
    assert.equal((await first.done).code, 0, first.stderr);
    started.push(pid());
    // The look at the hold that is there fails, once; what follows is made as ever.
    const second = hold(failsWith("ECONNRESET", 0, 1));
    await post(await second.formUrl(), { v: FAKE });
    assert.equal((await second.done).code, 0, second.stderr);
    assert.match(second.stderr, TAKES_ITS_PLACE);
    started.push(pid());
    assert.notEqual(started[1], started[0], "the record names the second");
    for (let waited = 0; pidAlive(started[0]) && waited < 15_000; waited += 100) await new Promise((r) => setTimeout(r, 100));
    assert.equal(pidAlive(started[0]), false, "the first ended");
    assert.equal(pid(), started[1], "and left the second's record");
    const used = await cli(["stand-in", "--profiles", profiles, "--use-hold", "--", node, "-e", ""], at).done;
    assert.equal(used.code, 0, used.stderr);
    const last = await cli(["--end-hold", "stand-in"], at).done;
    assert.match(last.stdout, /^Ended the hold for stand-in\.$/m);
  } finally {
    if (existsSync(path)) started.push(pid());
    for (const broker of started)
      try {
        process.kill(broker);
      } catch {
        // already gone
      }
  }
});

test("--use-hold's words for a broker that stalls", { timeout: 60_000 }, async () => {
  const r = await commandAt("stalls", useHold, (sock, nonce, right) => sock.write(frame("P", right)));
  assertPlain(r, "stalls", [useHold, 1, /the hold for stand-in took the command and did not answer \(its record names pid \d+\): it may be running\.$/m]);
  assert.equal(r.types, "CAH");
  assert.equal(r.kept, true);
});

/** Each field of each answer but a status, with each value of the table it can't hold, and each as a whole. */
const WRONG_ANSWERS = [
  ...["J", "M", "X"].flatMap((type) => WRONG_PAYLOADS.map((p) => [`${type} holding ${shown(p)}`, frame(type, p)])),
  ...["J", "M", "X", "U", "O", "R"].flatMap((type) => [
    [`${type} a byte too long`, header(type, MAX_FRAME + 1)],
    [`${type} as long as a length can say`, header(type, 0xffffffff)],
    ...cutOff(type, { uses: 1 }),
  ]),
  ...NOT_TEXT.map((v) => [`M with error ${shown(v)}`, frame("M", { error: v, message: "m" })]),
  ...WRONG_VALUES.filter((v) => !Number.isInteger(v)).map((v) => [`X with code ${shown(v)}`, frame("X", { code: v })]),
  ...NOT_TEXT.filter((v) => v !== undefined).map((v) => [`X with error ${shown(v)}`, frame("X", { code: 127, error: v })]),
  ...[...NOT_TEXT, ""].map((v) => [`X with signal ${shown(v)}`, frame("X", { signal: v })]),
  ...TYPES.filter((t) => !"JMXUOR".includes(t)).map((t) => [`${shown(t)} out of place`, frame(t, { uses: 1, error: "refused", code: 0 })]),
];

test("once a broker has proved itself, an answer that can't be read ends that exchange and nothing else", { timeout: 120_000 }, async () => {
  for (const [what, bytes] of WRONG_ANSWERS) {
    const there = await peer((sock, nonce, right) => sock.end(Buffer.concat([frame("P", right), bytes])));
    try {
      const result = await exchange(recordAt(there.port), { op: "status" });
      assert.deepEqual(
        [what, result.reply, result.error, result.exit, result.notBroker, result.hungUp, result.proven, result.timedOut],
        [what, null, null, null, false, false, true, false],
      );
      const { home: at, path } = place("after", recordAt(there.port));
      const live = await liveHold(at, "stand-in");
      assert.deepEqual([what, live?.status, live?.hungUp], [what, null, undefined], "no status");
      assert.equal(existsSync(path), true, `${what}: the record stays`);
    } finally {
      await there.close();
    }
  }
  // Its own word that it is over is that there is none.
  const over = await peer((sock, nonce, right) => sock.end(Buffer.concat([frame("P", right), frame("M", { error: "ended", message: "m" })])));
  try {
    const { home: at, path } = place("after", recordAt(over.port));
    assert.equal(await liveHold(at, "stand-in"), null);
    assert.equal(existsSync(path), false, "cleared");
  } finally {
    await over.close();
  }
  // A message that isn't text is none; the refusal itself stands.
  for (const v of NOT_TEXT) {
    const there = await peer((sock, nonce, right) => sock.end(Buffer.concat([frame("P", right), frame("M", { error: "refused", message: v })])));
    const result = await exchange(recordAt(there.port), { op: "status" });
    await there.close();
    assert.deepEqual([shown(v), result.error, result.message], [shown(v), "refused", null]);
  }
});

const STATUS = {
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  uses: 1,
  running: 0,
  recent: [{ use: 1, at: new Date().toISOString(), command: "node" }],
};

test("only a whole status is one: with each field wrong in turn, the broker isn't answering, and its record stays", { timeout: 120_000 }, async () => {
  const integers = WRONG_VALUES.filter((v) => !Number.isInteger(v));
  const wrong = [
    ...WRONG_VALUES.map((v) => ["expiresAt", v]),
    ...integers.map((v) => ["uses", v]),
    ...integers.map((v) => ["running", v]),
    ...WRONG_VALUES.filter((v) => !Array.isArray(v) || v.length > 0).map((v) => ["recent", v]),
    ...integers.map((v) => ["recent", [{ ...STATUS.recent[0], use: v }]]),
    ...NOT_TEXT.map((v) => ["recent", [{ ...STATUS.recent[0], at: v }]]),
    ...NOT_TEXT.map((v) => ["recent", [STATUS.recent[0], { ...STATUS.recent[0], command: v }]]),
  ];
  const answering = async (status) => {
    const there = await peer((sock, nonce, right) => sock.end(Buffer.concat([frame("P", right), frame("J", status)])));
    const { home: at, path } = place("status", recordAt(there.port));
    try {
      const live = await liveHold(at, "stand-in");
      return [live?.status, existsSync(path)];
    } finally {
      await there.close();
    }
  };
  for (const [field, v] of wrong)
    assert.deepEqual([field, shown(v), ...(await answering({ ...STATUS, [field]: v }))], [field, shown(v), null, true]);
  assert.deepEqual(await answering(STATUS), [STATUS, true], "and a whole one is");
  assert.deepEqual(await answering({ ...STATUS, recent: [], more: 1 }), [{ ...STATUS, recent: [], more: 1 }, true]);
});

test("--use-hold ends plainly at a broker whose answer can't be read", { timeout: 240_000 }, async () => {
  const use = { profile: "stand-in", use: 1, at: new Date().toISOString(), command: "node" };
  const cutShort = /the hold for stand-in stopped answering before the command finished \(its record names pid \d+\): it may be running\.$/m;
  const cases = [
    ...some(4, WRONG_ANSWERS).map(([what, bytes]) => [what, Buffer.concat([frame("U", use), bytes]), 1, cutShort]),
    ...Object.keys(use).flatMap((field, i) =>
      [...WRONG_VALUES.filter((v) => typeof v === "object"), ...some(4, WRONG_VALUES.filter((v) => typeof v !== "object").slice(i))].map((v) => [
        `U with ${field} ${shown(v)}`,
        frame("U", { ...use, [field]: v }),
        1,
        cutShort,
      ]),
    ),
    ...WRONG_PAYLOADS.map((p) => [`U holding ${shown(p)}`, frame("U", p), 1, cutShort]),
    ...WRONG_VALUES.filter((v) => typeof v === "object").map((v) => [`M with message ${shown(v)}`, frame("M", { error: "refused", message: v }), 1, /the hold refused the command \(refused\)/]),
  ];
  await each(cases, async ([what, bytes, code, says], lane) => {
    const r = await commandAt(lane, useHold, (sock, nonce, right) => sock.end(Buffer.concat([frame("P", right), bytes])));
    const said = `${what}, ${r.said}`;
    assert.equal(r.code, code, said);
    assert.match(r.stdout + r.stderr, says, said);
    assert.doesNotMatch(r.stderr, /^\s+at /m, said);
    assert.equal(r.kept, true, `${said}: the record stays`);
  });
});

test("--hold-status, --end-hold and --hold say a broker whose status can't be read isn't answering", { timeout: 240_000 }, async () => {
  const commands = [
    ...SILENT.slice(1),
    [["stand-in", "--profiles", "PROFILES", "--hold", "5", "--", node, "-e", ""], 1, /the hold for stand-in did not answer, and nothing was run; its record names pid \d+\. The hold ends at its time, or when its record is removed: .*stand-in\.json$/m],
  ];
  const answers = [
    ...WRONG_PAYLOADS.map((p) => [`J holding ${shown(p)}`, frame("J", p)]),
    ...WRONG_VALUES.map((v) => [`J with expiresAt ${shown(v)}`, frame("J", { ...STATUS, expiresAt: v })]),
    ...WRONG_VALUES.filter((v) => !Array.isArray(v) || v.length > 0).map((v) => [`J with recent ${shown(v)}`, frame("J", { ...STATUS, recent: v })]),
    ["a refusal", frame("M", { error: "refused", message: "m" })],
    ["nothing", Buffer.alloc(0)],
  ];
  await each(
    // Each answer at one of the three commands, in turn; the last two, at all of them.
    answers.flatMap(([what, bytes], i) => (i < answers.length - 2 ? [commands[i % commands.length]] : commands).map((command) => [what, bytes, ...command])),
    async ([what, bytes, args, code, says], lane) => {
      const words = args.map((w) => (w === "PROFILES" ? profiles : w));
      const r = await commandAt(lane, words, (sock, nonce, right) => sock.end(Buffer.concat([frame("P", right), bytes])));
      const said = `${what}, ${r.said}`;
      assert.equal(r.code, code, said);
      assert.match(r.stdout + r.stderr, says, said);
      assert.doesNotMatch(r.stderr, /^\s+at /m, said);
      assert.equal(r.kept, true, `${said}: the record stays`);
    },
  );
});

test("--end-hold says a hold ended only on its broker's own word", { timeout: 240_000 }, async () => {
  const ended = [0, /^Ended the hold for stand-in\.$/m];
  const silent = SILENT[2].slice(1);
  const none = [0, /^No active hold for stand-in\.$/m];
  const answers = [
    ["its word", frame("J", { ended: true, running: 0 }), ended],
    ["its word, with commands running", frame("J", { ended: true, running: 2 }), [0, /^Ended the hold for stand-in\. 2 command still running/m]],
    ["its time was over", frame("M", { error: "ended", message: "the hold has ended" }), none],
    ...WRONG_VALUES.filter((v) => typeof v === "object").map((v) => [`its word, with running ${shown(v)}`, frame("J", { ended: true, running: v }), ended]),
    ...WRONG_VALUES.filter((v) => v !== true).map((v) => [`ended ${shown(v)}`, frame("J", { ended: v, running: 0 }), silent]),
    ...some(6, WRONG_ANSWERS).map(([what, bytes]) => [what, bytes, silent]),
    ["a refusal", frame("M", { error: "refused", message: "m" }), silent],
    ["nothing", Buffer.alloc(0), silent],
  ];
  const second = [
    ...answers.map(([what, bytes, want]) => [what, (sock, nonce, right) => sock.end(Buffer.concat([frame("P", right), bytes])), want]),
    ...HANGS_UP.map(([what, act]) => [what, (sock) => act(sock), silent]),
    ...some(6, WRONG_PROOFS).map(([what, bytes]) => [what, (sock, nonce, right) => sock.end(bytes(right)), silent]),
  ];
  await each(second, async ([what, act, [code, says]], lane) => {
    // The first connection asks for its status, which it has; the second, for its end.
    const r = await commandAt(lane, ["--end-hold", "stand-in"], (sock, nonce, right, n) =>
      n === 0 ? sock.end(Buffer.concat([frame("P", right), frame("J", STATUS)])) : act(sock, nonce, right),
    );
    const said = `${what}, ${r.said}`;
    assert.equal(r.code, code, said);
    assert.match(r.stdout + r.stderr, says, said);
    assert.doesNotMatch(r.stderr, /^\s+at /m, said);
  });
});

test("--end-hold says there is no hold when its broker went between its status and its end", async () => {
  // A process of the test's own stands for the broker's, and ends before its status is given.
  const broker = watch(spawn(node, ["-e", "setInterval(() => {}, 1e6)"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }));
  const there = await peer((sock, nonce, right) => {
    broker.child.kill("SIGKILL");
    broker.done.then(() => {
      there.stop();
      sock.end(Buffer.concat([frame("P", right), frame("J", STATUS)]));
    });
  });
  try {
    const { at } = place("gone", { ...recordAt(there.port), pid: broker.child.pid });
    const r = await cli(["--end-hold", "stand-in"], at).done;
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^No active hold for stand-in\.$/m);
    assert.match(there.types(), /^C/, "its status was asked");
  } finally {
    await there.close();
  }
});

test("what a frame's payload and a proof are read as", () => {
  assert.equal(sameSecret("a", "a"), true);
  assert.equal(sameSecret("", ""), true);
  assert.equal(sameSecret("a", "b"), false);
  assert.deepEqual(
    NOT_TEXT.map((v) => [shown(v), sameSecret(v, ""), sameSecret(v, "x")]),
    NOT_TEXT.map((v) => [shown(v), false, false]),
  );
  assert.deepEqual(
    WRONG_PAYLOADS.map((p) => jsonObject(Buffer.from(p))),
    WRONG_PAYLOADS.map(() => null),
  );
  assert.deepEqual(jsonObject(Buffer.from('{"a":1}')), { a: 1 });
});
