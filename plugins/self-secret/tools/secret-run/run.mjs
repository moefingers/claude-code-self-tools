// A command run with the secret in its environment, its output scrubbed.
//
// Its stdout and stderr are pipes, never the caller's own, and every byte
// goes through the redactor's line buffer before it is written on. Its
// exit code is the caller's; a command killed by a signal is 128. A
// command that could not start at all is reported, not crashed on. One
// whose output can't be read is ended, reported, and 128. So is one whose
// output can't be shown safely (its masking fails, or it can't be passed
// on), with every process it started that can be found: nothing more of
// either stream is passed on, and what is said of it is fixed words.

import { spawn, spawnSync } from "node:child_process";
import { valueVarsOf, withoutValues } from "./env.mjs";
import { MASKING_FAILED } from "./redact.mjs";
import { system32 } from "./where.mjs";

/** How long a command whose masking failed is waited for, once it has been ended. */
const END_WAIT_MS = 5_000;

/** Sends a process a signal, if it is still there and this user's. */
function signalTo(pid, signal) {
  try {
    process.kill(pid, signal);
  } catch {
    // Gone already, or not this user's to end.
  }
}

/** The processes that pid started and that are running, as ps says; none when it says nothing. Not for Windows. */
function startedBy(pid, env) {
  const { stdout } = spawnSync("ps", ["-A", "-o", "pid=", "-o", "ppid="], {
    encoding: "utf8",
    timeout: END_WAIT_MS,
    env,
  });
  return (stdout ?? "")
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number))
    // A whole number above 1 is one process; to kill, 0 and below are groups of them.
    .filter(
      ([started, parent]) =>
        Number.isInteger(started) && started > 1 && parent === pid,
    )
    .map(([started]) => started);
}

/** Ends a running process and every process it started that can be found; env is what taskkill or ps gets. */
function endTree(pid, env) {
  if (process.platform === "win32") {
    spawnSync(system32("taskkill.exe"), ["/pid", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
      timeout: END_WAIT_MS,
      env,
    });
    return;
  }
  // Each is paused before what it started is looked for, so that it starts nothing more meanwhile.
  const tree = new Set([pid]);
  for (const one of tree) {
    signalTo(one, "SIGSTOP");
    for (const started of startedBy(one, env)) tree.add(started);
  }
  for (const one of tree) signalTo(one, "SIGKILL");
}

/**
 * Starts argv with env (and cwd), stdin as given. out and err receive the
 * scrubbed bytes. done resolves once: { unmasked: true } for one whose
 * output couldn't be shown safely (its masking failed, or out or err threw),
 * whatever else happened to it; { error } for a command that never started;
 * { lost } once one has ended whose output couldn't be read, whatever it
 * ended with; else { code, signal } once both streams are flushed. unsafe()
 * ends a started command the same way, for output its caller can't pass on
 * (done then resolves { unmasked: true }). What ends a command whose output
 * couldn't be shown safely gets this process's environment less valueVars,
 * the run's value variables (env.mjs, valueVarsOf; without it, those this
 * environment alone names).
 */
export function spawnScrubbed(
  argv,
  { env, cwd, stdin = "inherit", valueVars = valueVarsOf(process.env) },
  red,
  { out, err },
) {
  const outLines = red.lines(out);
  const errLines = red.lines(err);
  let child = null;
  let unsafe = () => {};
  const done = new Promise((resolve) => {
    let settled = false;
    let lost = null;
    let unmasked = false;
    let waiting = null;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(waiting);
      // What is held back of output that was lost, or whose masking failed, is dropped: it may be part of a value.
      if (lost === null && !unmasked)
        try {
          outLines.end();
          errLines.end();
        } catch {
          unmasked = true;
        }
      resolve(unmasked ? { unmasked } : result);
    };
    /** Settles for a command that never started, by its error's code, else its message. */
    const neverStarted = (e) => {
      let error;
      try {
        error = red.scrub(e.code ?? e.message);
      } catch {
        unmasked = true;
      }
      settle({ error });
    };
    try {
      child = spawn(argv[0], argv.slice(1), {
        env,
        cwd,
        stdio: [stdin, "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (e) {
      neverStarted(e);
      return;
    }
    // A process that never started has no pid; one that did reports its end on close.
    child.on("error", (e) => {
      if (child.pid === undefined) neverStarted(e);
    });
    // Output that can't be shown safely ends the run. Nothing more of either stream is passed on, and the command is
    // ended with what it started, then by itself, should that have failed. Its close is its answer,
    // or, when it doesn't close in time, the wait's end is.
    const unmask = () => {
      if (unmasked) return;
      unmasked = true;
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (
        child.pid !== undefined &&
        child.exitCode === null &&
        child.signalCode === null
      ) {
        try {
          endTree(child.pid, withoutValues(process.env, valueVars));
        } catch {
          // Then the command alone is ended.
        }
        child.kill("SIGKILL");
      }
      waiting = setTimeout(() => settle({ unmasked }), END_WAIT_MS);
    };
    unsafe = () => {
      if (!settled) unmask();
    };
    // Of a command that never started, a stream's error adds nothing: the command's own, above, is
    // its answer. One that did start has lost its output. Nothing more of either stream is passed
    // on, and it is ended as one whose caller has gone is (broker.mjs); its close is its answer.
    const lose = (e) => {
      if (child.pid === undefined || unmasked) return;
      try {
        lost ??= red.scrub(e.code ?? e.message);
      } catch {
        return unmask();
      }
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (child.exitCode === null && child.signalCode === null) child.kill();
    };
    for (const [stream, lines] of [
      [child.stdout, outLines],
      [child.stderr, errLines],
    ]) {
      stream?.on("error", lose);
      stream?.on("data", (c) => {
        if (lost !== null || unmasked) return;
        try {
          lines.push(c);
        } catch {
          unmask();
        }
      });
    }
    child.on("close", (code, signal) => {
      if (child.pid !== undefined) settle(lost === null ? { code, signal } : { lost });
    });
  });
  return { child, done, unsafe: () => unsafe() };
}

/** What is said of a run that isn't told by its exit code alone: one whose output couldn't be shown safely, that never started, or whose output was lost. Else null. */
export const failureOf = (name, { error, lost, unmasked }) =>
  unmasked
    ? MASKING_FAILED
    : lost !== undefined
      ? `the output of ${name} couldn't be read (${lost}), and it has ended`
      : error !== undefined
        ? `couldn't start ${name} (${error})`
        : null;

/** What failureOf says, masked by red; when that fails, MASKING_FAILED. */
export function maskedFailureOf(name, result, red) {
  const failure = failureOf(name, result);
  if (failure === null || result.unmasked) return failure;
  try {
    return red.scrub(failure);
  } catch {
    return MASKING_FAILED;
  }
}

/** The exit code a run ends with: the command's own, 128 for one a signal ended, whose output was lost or couldn't be shown safely, 127 for one that never started. */
export const exitCodeOf = ({ code, signal, error, lost, unmasked }) => {
  if (unmasked || lost !== undefined) return 128;
  if (error !== undefined) return 127;
  return code !== null && code !== undefined ? code : signal ? 128 : 0;
};
