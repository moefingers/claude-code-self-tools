// A command run with the secret in its environment, its output scrubbed.
//
// Its stdout and stderr are pipes, never the caller's own, and every byte
// goes through the redactor's line buffer before it is written on. Its
// exit code is the caller's; a command killed by a signal is 128. A
// command that could not start at all is reported, not crashed on. One
// whose output can't be read is ended, reported, and 128.

import { spawn } from "node:child_process";

/**
 * Starts argv with env (and cwd), stdin as given. out and err receive the
 * scrubbed bytes. done resolves once: { error } for a command that never
 * started; { lost } once one has ended whose output couldn't be read,
 * whatever it ended with; else { code, signal } once both streams are
 * flushed.
 */
export function spawnScrubbed(
  argv,
  { env, cwd, stdin = "inherit" },
  red,
  { out, err },
) {
  const outLines = red.lines(out);
  const errLines = red.lines(err);
  let child = null;
  const done = new Promise((resolve) => {
    let settled = false;
    let lost = null;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      // What is held back of output that was lost is dropped: it may be part of a value.
      if (lost === null) {
        outLines.end();
        errLines.end();
      }
      resolve(result);
    };
    try {
      child = spawn(argv[0], argv.slice(1), {
        env,
        cwd,
        stdio: [stdin, "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (e) {
      settle({ error: red.scrub(e.code ?? e.message) });
      return;
    }
    // A process that never started has no pid; one that did reports its end on close.
    child.on("error", (e) => {
      if (child.pid === undefined)
        settle({ error: red.scrub(e.code ?? e.message) });
    });
    // Of a command that never started, a stream's error adds nothing: the command's own, above, is
    // its answer. One that did start has lost its output. Nothing more of either stream is passed
    // on, and it is ended as one whose caller has gone is (broker.mjs); its close is its answer.
    const lose = (e) => {
      if (child.pid === undefined) return;
      lost ??= red.scrub(e.code ?? e.message);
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
        if (lost === null) lines.push(c);
      });
    }
    child.on("close", (code, signal) => {
      if (child.pid !== undefined) settle(lost === null ? { code, signal } : { lost });
    });
  });
  return { child, done };
}

/** What is said of a run that isn't told by its exit code alone: one that never started, or whose output was lost. Else null. */
export const failureOf = (name, { error, lost }) =>
  lost !== undefined
    ? `the output of ${name} couldn't be read (${lost}), and it has ended`
    : error !== undefined
      ? `couldn't start ${name} (${error})`
      : null;

/** The exit code a run ends with: the command's own, 128 for one a signal ended or whose output was lost, 127 for one that never started. */
export const exitCodeOf = ({ code, signal, error, lost }) => {
  if (lost !== undefined) return 128;
  if (error !== undefined) return 127;
  return code !== null && code !== undefined ? code : signal ? 128 : 0;
};
