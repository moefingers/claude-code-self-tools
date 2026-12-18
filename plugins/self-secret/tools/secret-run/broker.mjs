// A hold's broker: serves the form, keeps the value that passes in memory
// for the hold's length, and runs the commands its token's holders send.
//
// Started by secret-run (hold.mjs → startHold), detached, with no console
// and an IPC channel it uses only until the hold begins. Nothing it holds
// is written down: the record in <home>/holds/ has its port, pid, the pid's
// start time (created) and token. Each connection begins with the handshake (frames.mjs): the
// broker proves it holds the token, then the caller must, before the
// broker reads a request. A frame it can't read ends that connection. It
// ends at expiry, on --end-hold, when its record
// is removed or names another broker, when masking fails for one of its
// commands, and with the session (Windows ends every process of a session
// when its user signs out). A command still running when it ends finishes;
// no new one starts.

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./check.mjs";
import { commandEnv } from "./env.mjs";
import { captureSecret } from "./form.mjs";
import {
  FIRST_FRAME_MAX,
  MAX_FRAME,
  frame,
  frameReader,
  jsonObject,
} from "./frames.mjs";
import {
  MAX_HOLD_MINUTES,
  clearHold,
  creationOf,
  holdFile,
  proof,
  sameSecret,
  writeHold,
} from "./hold.mjs";
import {
  MASKING_FAILED,
  MASKING_UNREADY,
  maskingFor,
  redactor,
} from "./redact.mjs";
import { exitCodeOf, maskedFailureOf, spawnScrubbed } from "./run.mjs";

const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);

let record = null;
let home = null;
let red = null;
let value = null;
let patterns = [];
let ended = false;
let uses = 0;
/** The latest uses, by number, time and command name: what --hold-status lists. */
const recent = [];
const RECENT = 20;
let running = 0;
let server = null;

const tell = (message) =>
  new Promise((resolve) => {
    if (!process.connected) return resolve();
    process.send(message, () => resolve());
  });

/** What a caller is told, after the words for the failure, when masking has ended its hold. */
export const UNSAFE_ENDED = "the hold has ended, so a new paste is needed";

/**
 * The hold ends: no new command starts, and the value and its masking are
 * let go. The broker exits once every connection has closed, so a running
 * command's last output and exit code still reach its caller.
 */
function end() {
  if (ended) return;
  ended = true;
  value = null;
  red = null;
  try {
    clearHold(home, record);
  } catch {
    // Its record can't be removed now: the hold is over all the same, and whatever looks for it next finds its pid gone.
  }
  server.close(() => process.exit(0));
}

/** Masking failed in the hold: it ends now (end). Before the hold begins there is none to end. */
function unsafe() {
  if (record !== null) end();
}

const strings = (a) => Array.isArray(a) && a.every((s) => typeof s === "string");

/** Whether it is an environment: an object of strings, by name. */
const isEnv = (env) =>
  env !== null &&
  typeof env === "object" &&
  !Array.isArray(env) &&
  Object.values(env).every((v) => typeof v === "string");

function serve(sock) {
  // challenge → caller's proof → request → running; closed once refused or dropped.
  let stage = "challenge";
  let child = null;
  const nonce = randomBytes(32).toString("base64url");
  const send = (type, body) => {
    if (!sock.destroyed) sock.write(frame(type, body));
  };
  const refuse = (error, message) => {
    stage = "closed";
    send("M", { error, message });
    sock.end();
  };
  /** Hangs up, and reads no more of what came: what is already here goes unread too. */
  const drop = () => {
    stage = "closed";
    sock.destroy();
  };
  /** Masking failed for this caller: the hold ends, and the caller is told in fixed words, as a command that failed (128). */
  const unsafeEnd = (words) => {
    unsafe();
    stage = "closed";
    send("X", { code: 128, error: `${words}; ${UNSAFE_ENDED}` });
    sock.end();
  };
  const idle = setTimeout(drop, 10_000);
  // A caller that goes away mid-run takes its command with it, as Ctrl-C would.
  sock.on("close", () => {
    clearTimeout(idle);
    if (child && child.exitCode === null && child.signalCode === null)
      child.kill();
  });
  sock.on("error", () => {
    // The caller went away; close says so.
  });
  const read = frameReader(
    (type, body) => {
      // What can't be handled ends its own connection; masking that failed ends the hold too.
      try {
        onFrame(type, body);
      } catch (err) {
        if (err?.message === MASKING_FAILED) unsafeEnd(MASKING_FAILED);
        else drop();
      }
    },
    drop,
    { max: FIRST_FRAME_MAX },
  );
  sock.on("data", read);

  function onFrame(type, body) {
    if (stage === "challenge") {
      const c = type === "C" ? jsonObject(body) : null;
      if (typeof c?.nonce !== "string" || c.nonce.length > 256) return drop();
      stage = "proof";
      return send("P", {
        proof: proof(record.token, "broker", c.nonce),
        nonce,
      });
    }
    if (stage === "proof") {
      const a = type === "A" ? jsonObject(body) : null;
      if (!sameSecret(a?.proof, proof(record.token, "caller", nonce)))
        return refuse("refused", "not this hold's token");
      stage = "request";
      read.limit(MAX_FRAME);
      return;
    }
    if (stage === "request") {
      clearTimeout(idle);
      const h = type === "H" ? jsonObject(body) : null;
      if (!h) return refuse("refused", "no request");
      stage = "running";
      return handle(h);
    }
    if (stage === "running") {
      if (type === "I") child?.stdin?.write(body);
      else if (type === "E") child?.stdin?.end();
    }
  }

  function handle(h) {
    if (over()) {
      end();
      return refuse("ended", "the hold has ended");
    }
    if (h.op === "status") {
      send("J", {
        profile: record.profile,
        expiresAt: record.expiresAt,
        uses,
        recent,
        running,
        // Where it listens, as the socket says: 127.0.0.1 (hold.test.mjs holds it there).
        address: server.address()?.address ?? null,
      });
      return sock.end();
    }
    if (h.op === "end") {
      send("J", { ended: true, running });
      sock.end();
      return end();
    }
    if (h.op !== "run")
      return refuse("refused", "not a request this broker knows");
    if (!strings(h.argv) || !h.argv.length)
      return refuse("refused", "no command");
    if (typeof h.cwd !== "string")
      return refuse("refused", "no folder to run the command in");
    if (h.redact !== undefined && !strings(h.redact))
      return refuse("refused", "redaction patterns are strings");
    // An object of strings, or it is no environment: a command runs with its caller's, or not at all.
    if (!isEnv(h.env))
      return refuse("refused", "the request's environment can't be read");
    // The caller's --redact, added to the profile's for this run.
    let scrubber = red;
    if (h.redact?.length) {
      try {
        scrubber = redactor(value, [...patterns, ...h.redact], {
          onFail: unsafe,
        });
      } catch (err) {
        // Masking that can't be set up for the held value ends the hold; a pattern that isn't valid is the caller's to fix.
        if (err.message === MASKING_UNREADY)
          return unsafeEnd(MASKING_UNREADY);
        return refuse("refused", err.message);
      }
    }
    // The caller's own environment, from its request, never the broker's (hold.mjs, BROKER_ENV),
    // with the value, and the marker naming the variables filled for it (env.mjs).
    const env = commandEnv(h.env, record.envVar, value);
    start(
      h.argv,
      scrubber.scrub(basename(h.argv[0])),
      {
        env,
        cwd: h.cwd,
        stdin: "pipe",
      },
      scrubber,
    );
  }

  /** A command begins: its use told, its output scrubbed, its end sent back. */
  function start(argv, command, options, scrubber) {
    uses++;
    running++;
    const use = { use: uses, at: new Date().toISOString(), command };
    recent.push(use);
    if (recent.length > RECENT) recent.shift();
    send("U", { profile: record.profile, ...use });
    const run = spawnScrubbed(argv, options, scrubber, {
      out: (b) => send("O", b),
      err: (b) => send("R", b),
    });
    child = run.child;
    child?.stdin?.on("error", () => {
      // A command that exits without reading its input closes the pipe.
    });
    run.done.then((result) => {
      running--;
      const failure = maskedFailureOf(argv[0], result, scrubber);
      if (failure === MASKING_FAILED) return unsafeEnd(failure);
      send(
        "X",
        failure
          ? { code: exitCodeOf(result), error: failure }
          : { code: result.code, signal: result.signal },
      );
      sock.end();
    });
  }
}

/**
 * Whether the hold is over, by the clock rather than a timer alone: a
 * machine that slept past its expiry wakes with the timer still pending.
 * Over too when its record is gone, names another broker or no expiry, or
 * names an earlier one (a record can shorten a hold, never lengthen it).
 */
function over() {
  if (ended) return true;
  const now = Date.now();
  if (now >= Date.parse(record.expiresAt)) return true;
  let onDisk;
  try {
    onDisk = JSON.parse(readFileSync(holdFile(home, record.profile), "utf8"));
  } catch (err) {
    // Gone is gone; a file another process has open for a moment, or one
    // being rewritten, is looked at again on the next round.
    return err.code === "ENOENT";
  }
  if (onDisk?.pid !== process.pid || typeof onDisk.expiresAt !== "string")
    return true;
  return now >= Date.parse(onDisk.expiresAt);
}

function watch() {
  if (over()) end();
}

/**
 * Holds a value that passed: listens on 127.0.0.1, writes the hold's
 * record and keeps the value for `minutes`, at most MAX_HOLD_MINUTES
 * whatever its caller asked (the caller checks it too). masking, when
 * given, is { value, red }: the redactor set up before the value was
 * checked, which is used only if it was set up for exactly this value
 * (maskingFor); without it, one is set up here. Masking that fails while
 * the hold is live ends it (unsafe). Resolves { status: "ok", expiresAt,
 * end, server } once the hold is live (end ends it), or { status:
 * "bind-error" | "broker-error", message } when it couldn't begin.
 */
export function beginHold({
  profile,
  minutes: asked,
  value: passed,
  home: at,
  masking = null,
}) {
  if (!(Number(asked) > 0))
    return Promise.resolve({
      status: "broker-error",
      message: `a hold lasts more than 0 minutes, not ${asked}`,
    });
  const minutes = Math.min(Number(asked), MAX_HOLD_MINUTES);
  home = at;
  value = passed;
  patterns = profile.redact;
  try {
    red =
      masking === null
        ? redactor(value, patterns, { onFail: unsafe })
        : maskingFor(masking, value);
  } catch {
    red = null;
  }
  if (red === null) {
    value = null;
    return Promise.resolve({
      status: "broker-error",
      message: MASKING_UNREADY,
    });
  }
  return new Promise((resolve) => {
    const fail = (status, message) => {
      value = null;
      record = null;
      resolve({ status, message });
    };
    let listening = false;
    server = createServer(serve);
    // Before it listens, an error is a hold that never began. After, it is the server failing under
    // a live hold: the session is told, and the broker exits (4), its record cleared on the way out;
    // never a value let go while the server still serves.
    server.on("error", async (err) => {
      if (!listening) return fail("bind-error", err.message);
      await tell({ type: "ended", status: "bind-error", message: err.message });
      process.exit(4);
    });
    server.listen(0, "127.0.0.1", () => {
      listening = true;
      const now = Date.now();
      record = {
        profile: profile.name,
        envVar: profile.envVar,
        fingerprint: profile.fingerprint,
        pid: process.pid,
        created: creationOf(process.pid),
        port: server.address().port,
        token: randomBytes(32).toString("base64url"),
        startedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + minutes * 60_000).toISOString(),
      };
      try {
        writeHold(home, record);
      } catch (err) {
        server.close();
        return fail("broker-error", err.message);
      }
      setTimeout(end, minutes * 60_000);
      setInterval(watch, 2_000).unref();
      resolve({ status: "ok", expiresAt: record.expiresAt, end, server });
    });
  });
}

/** What a held check of a command adds to its failure: why one that works without a hold may fail in it. */
export const HELD_CHECK = "a held check has only the broker's list of variables";

/** What a held URL check adds to its failure when its caller's proxy was left out with NO_PROXY (env.mjs, losesProxy). */
export const HELD_DIRECT = "it went without your proxy, since NO_PROXY is a variable a secret is put in";

/**
 * A held profile's check, run here, in the broker: with the broker's environment, its short list
 * (hold.mjs, BROKER_ENV). A command check that fails says so too, since one that needs another
 * variable passes without --hold and fails with it. So does a URL check that went without its
 * caller's proxy (direct). A request that couldn't be built (unmade) keeps its own words alone.
 */
async function heldCheck(check, value, scrub, direct) {
  const result = await runCheck(check, value, scrub);
  const why =
    check?.type === "command" ? HELD_CHECK : direct ? HELD_DIRECT : null;
  if (result.ok || why === null || result.unmade) return result;
  return { ...result, reason: `${result.reason}; ${why}` };
}

/** The broker's life: what its first IPC message asks, the form, then the hold. */
export function serveBroker() {
  // The caller gone before the hold began: there is nothing to hold for.
  process.on("disconnect", () => {
    if (!record) process.exit(1);
  });

  process.on("exit", () => {
    if (record) clearHold(home, record);
  });

  // The caller opens the form's address; when nothing could, no one can, and the form ends at once.
  const unopened = new AbortController();
  process.on("message", (m) => {
    if (m?.type === "unopened") unopened.abort(String(m.why ?? ""));
  });

  process.once("message", async (m) => {
    const { profile, minutes, timeoutSec, note, direct, routes = [] } = m;
    // Set up before each value is checked, for that value: the hold uses it only for the value that passed (beginHold).
    let masking = null;
    const result = await captureSecret({
      title: profile.title,
      prompt: profile.prompt,
      url: profile.url,
      routes,
      note,
      timeoutSec,
      check: (v) => {
        masking = null;
        masking = {
          value: v,
          red: redactor(v, profile.redact, { onFail: unsafe }),
        };
        return heldCheck(profile.check, v, masking.red.scrub, direct);
      },
      shape: profile.shape,
      spacesInside: profile.spacesInside,
      signal: unopened.signal,
      // The address goes to the caller over the IPC channel alone, which opens it.
      onListening: (url) => tell({ type: "url", url }),
      onRejected: (reason) => tell({ type: "rejected", reason }),
      successText: (reached) =>
        `Received.${reached ? ` The key reached ${reached}.` : ""} Held until ${clock(Date.now() + Math.min(minutes, MAX_HOLD_MINUTES) * 60_000)}. Running the command.`,
    });
    if (result.status !== "ok") {
      await tell({
        type: "ended",
        status: result.status,
        message: result.message,
        unopened: result.unopened === true,
      });
      process.exit(0);
    }
    const held = await beginHold({
      profile,
      minutes,
      value: result.value,
      home: m.home,
      masking,
    });
    masking = null;
    if (held.status !== "ok") {
      await tell({ type: "ended", status: held.status, message: held.message });
      process.exit(held.status === "bind-error" ? 4 : 1);
    }
    await tell({
      type: "ready",
      reached: result.reached,
      expiresAt: held.expiresAt,
    });
  });
}

// Run as the broker (hold.mjs spawns this file).
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  serveBroker();
}
