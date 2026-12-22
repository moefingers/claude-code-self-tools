#!/usr/bin/env node
/**
 * Runs a command with a secret its caller never sees: pasted into a form in
 * the person's browser on this machine, checked before anything runs, handed
 * to the command in an environment variable, and scrubbed from everything the
 * command prints. The self-secret README is the whole account.
 *
 *   secret-run <profile> [--hold <minutes>] [--timeout <s>] [--redact <regex>]... -- <command...>
 *   secret-run <profile> --use-hold [--redact <regex>]... -- <command...>
 *   secret-run --end-hold <profile>
 *   secret-run --hold-status
 *   secret-run --list
 *   secret-run generic --prompt <text> (--check-url <url> [--check-header "Name: {value}"]...
 *       [--check-status <code>]... | --check-cmd <shell command> | --no-check)
 *       [--shape <regex> --shape-says <words>] [--spaces-inside] [--url <https url>]
 *       [--env-var <NAME>] -- <command...>
 *
 * A profile (the person's own secret-profiles.json in the trust root,
 * secret-run/where.mjs, or --profiles <file>) names the variable, the form's
 * words, the page where the key is made (--url), the check and the redaction
 * patterns; --redact <regex> adds one for a run. generic is built in: its
 * prompt and check are the command line's, and it runs once. A check that
 * isn't in the person's own file goes only to this machine, a built-in
 * vendor host or a host its check hosts list, and is never a command
 * (secret-run/profiles.mjs). The
 * form says where the value goes before it is pasted. --hold keeps the
 * value in a broker's memory for that many minutes (120 at most) after it
 * passes, and later commands run through it with --use-hold.
 *
 * Exit codes: the command's own; 1 nothing was run (cancelled, timed out, no
 * browser opened the form, no hold), or, as its words then say, a hold took
 * the command or stopped answering and it may be running; 4 the form could
 * not listen; 64 a usage mistake; 127 the command could not start; 128 a
 * signal ended it, its
 * output could not be read, or its output could not be shown safely (a hold
 * where that happens, or where masking can't be set up for a command, ends).
 * Refused before any form, with nothing run: 65 the command's program, or a
 * profile's check command (argv), is a batch shim or script (on Windows, which
 * spawn without a shell can't start); 127 the program is not found on PATH, or
 * a path names no file (on every platform). A shell check is not checked.
 */

import { existsSync } from "node:fs";
import { connect } from "node:net";
import { parseArgs } from "node:util";
import { routingSetting, runCheck } from "./secret-run/check.mjs";
import {
  closeCurrentFolder,
  commandEnv,
  heedsNoCurrentFolder,
  valueVarsOf,
} from "./secret-run/env.mjs";
import {
  captureSecret,
  openBrowser,
  routesOf,
  unopenedWords,
} from "./secret-run/form.mjs";
import { json } from "./secret-run/frames.mjs";
import {
  MAX_HOLD_MINUTES,
  brokerAlive,
  clearHold,
  exchange,
  holdFile,
  holdHome,
  liveHold,
  liveHolds,
  pidAlive,
  readHold,
  startHold,
} from "./secret-run/hold.mjs";
import {
  GENERIC,
  GENERIC_ONLY,
  NoSuchProfile,
  PROFILE_NAME,
  UsageError,
  loadProfiles,
  nativePath,
  profilesPath,
  resolveProfile,
} from "./secret-run/profiles.mjs";
import { ProgramRefusal, assertStartable } from "./secret-run/program.mjs";
import {
  MASKING_FAILED,
  MASKING_UNREADY,
  maskingFor,
  redactor,
} from "./secret-run/redact.mjs";
import {
  exitCodeOf,
  maskedFailureOf,
  spawnScrubbed,
} from "./secret-run/run.mjs";

const OPTIONS = {
  hold: { type: "string" },
  "use-hold": { type: "boolean" },
  "end-hold": { type: "string" },
  "hold-status": { type: "boolean" },
  list: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  timeout: { type: "string" },
  profiles: { type: "string" },
  redact: { type: "string", multiple: true },
  prompt: { type: "string" },
  "env-var": { type: "string" },
  "check-url": { type: "string" },
  "check-header": { type: "string", multiple: true },
  "check-status": { type: "string", multiple: true },
  "check-cmd": { type: "string" },
  "no-check": { type: "boolean" },
  shape: { type: "string" },
  "shape-says": { type: "string" },
  "spaces-inside": { type: "boolean" },
  url: { type: "string" },
};

const USAGE = `secret-run <profile> [--hold <minutes>] [--timeout <s>] [--redact <regex>]... -- <command...>
secret-run <profile> --use-hold [--redact <regex>]... -- <command...>
secret-run --end-hold <profile>
secret-run --hold-status
secret-run --list
secret-run generic --prompt <text> (--check-url <url> [--check-header "Name: {value}"]... [--check-status <code>]... | --check-cmd <cmd> | --no-check) [--shape <regex> --shape-says <words>] [--spaces-inside] [--url <https url>] [--env-var NAME] -- <command...>
--check-url goes only to this machine, a built-in vendor API host (the self-secret README lists them) or a host on the check hosts in your own profiles file.
--profiles <file> reads another profiles file than your own: its profiles run no command check, and their HTTP checks go only where --check-url may.
The whole account: the self-secret README`;

/**
 * The environment secret-run was started with: what the command and the browser get. secret-run's own
 * then keeps a program named without a folder (the command, a check's, cmd) out of the current folder,
 * whatever it was started with; a check's command gets that too, so its shell does the same.
 */
const CALLER_ENV = { ...process.env };
closeCurrentFolder();

/**
 * secret-run's own stdout and stderr. A write to one whose reader has gone fails with an error event;
 * that stream is then broken and written to no more, and onBroken ends what it was passing output on
 * for, as output that can't be shown safely is ended. The error itself is never said.
 */
const broken = { stdout: false, stderr: false };
let onBroken = () => {};
for (const name of ["stdout", "stderr"])
  process[name].on("error", () => {
    broken[name] = true;
    onBroken();
  });
const isBroken = () => broken.stdout || broken.stderr;
/** Writes to secret-run's own stdout or stderr, unless it is broken. */
const write = (name, text) => {
  if (!broken[name]) process[name].write(text);
};

const say = (line) => write("stderr", `secret-run: ${line}\n`);
const clock = (at, seconds = false) =>
  new Date(at).toTimeString().slice(0, seconds ? 8 : 5);
const duration = (minutes) => {
  if (minutes < 1) return `${Math.round(minutes * 60)} seconds`;
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
};
const left = (until) => {
  const ms = Math.max(0, Date.parse(until) - Date.now());
  return ms < 120_000
    ? `${Math.ceil(ms / 1000)} s`
    : `${Math.ceil(ms / 60_000)} min`;
};

/** Exits once everything written has reached the caller; a broken stream has nothing more to reach it. */
async function exit(code) {
  for (const name of ["stdout", "stderr"])
    if (!broken[name]) await new Promise((r) => process[name].write("", r));
  process.exit(code);
}

/**
 * Opens the form in the browser, which gets none of the run's value variables (valueVars, env.mjs), and
 * says it is opening; resolves openBrowser's answer. Its address, nonce and all, goes to the browser
 * alone: it is never said here.
 */
function formOpened(name, valueVars) {
  return async (url) => {
    const opened = await openBrowser(url, { valueVars, callerEnv: CALLER_ENV });
    if (opened.opened) say(`the form for ${name} is opening in your browser.`);
    return opened;
  };
}

/** What is said of a form whose address no browser opened before its time: why that may be, never the address or its name. */
const NEVER_OPENED =
  "The form's address was never opened. It names this machine by a new name under .localhost each run, and the form is never served at 127.0.0.1 or localhost: a browser that doesn't resolve .localhost names to this machine can't open it.";

const rejected = (reason) =>
  say(`that key didn't work (${reason}); the form asks again.`);

/** What the form says when the paste does not end the asking. */
function endedWithout(result, timeoutSec) {
  if (result.status === "cancelled") say("cancelled; nothing was run.");
  else if (result.status === "timeout")
    say(
      `no key within ${timeoutSec} s; nothing was run.${result.unopened ? ` ${NEVER_OPENED}` : ""}`,
    );
  else if (result.status === "bind-error") {
    say(`couldn't open the form: ${result.message}`);
    return 4;
  } else if (result.status === "no-browser") say(unopenedWords(result.message));
  else say(`${result.message ?? result.status}; nothing was run.`);
  return 1;
}

/** A hold of this name held for another profile (another variable, check or patterns). */
function heldForAnother(name, record, fingerprint) {
  if (!fingerprint || record.fingerprint === fingerprint) return false;
  say(
    `${name} is held for a different profile (its variable is ${record.envVar}); nothing was run. End it first: secret-run --end-hold ${name}`,
  );
  return true;
}

/** Said of a hold that doesn't answer: the pid its record names, and what ends it. */
const unanswered = (home, name, record) =>
  `its record names pid ${record.pid}. The hold ends at its time, or when its record is removed: ${holdFile(home, name)}`;

/**
 * Runs the command through the profile's live hold. The request carries the
 * caller's environment, as a command run here would have it, and the
 * caller's --redact patterns; it is sent only once the broker has proved it
 * holds the hold's token (hold.mjs). fingerprint, when the caller's profile
 * is known, must be the hold's.
 */
async function runThroughHold(
  home,
  name,
  command,
  { redact = [], fingerprint, valueVars } = {},
) {
  const record = readHold(home, name);
  const none = () => {
    say(
      `no active hold for ${name}; start one with: secret-run ${name} --hold <minutes> -- <command>`,
    );
    return 1;
  };
  if (!record) return none();
  // Past its time, a hold is over: its record goes, as liveHold does.
  if (Date.now() >= Date.parse(record.expiresAt)) {
    clearHold(home, record);
    return none();
  }
  if (!pidAlive(record.pid)) {
    clearHold(home, record);
    return none();
  }
  if (heldForAnother(name, record, fingerprint)) return 1;
  if (isBroken()) {
    say(MASKING_FAILED);
    return 128;
  }
  // Output that can't be passed on hangs up on the hold, which ends the command (broker.mjs).
  let sock = null;
  onBroken = () => sock?.destroy();
  const result = await exchange(
    record,
    {
      op: "run",
      argv: command,
      cwd: process.cwd(),
      env: CALLER_ENV,
      redact,
    },
    {
      stdin: process.stdin,
      dial: (options) => (sock = connect(options)),
      onFrame(type, body) {
        if (type === "U") {
          const use = json(body);
          say(
            `hold ${use.profile}, use ${use.use}, ${clock(use.at, true)}, ${use.command}`,
          );
        } else if (type === "O") write("stdout", body);
        else if (type === "R") write("stderr", body);
      },
    },
  );
  onBroken = () => {};
  if (isBroken()) {
    say(MASKING_FAILED);
    return 128;
  }
  if (result.hungUp || (result.timedOut && !result.proven)) {
    // Not proven, so the pid may be another process's now: its start time decides whether the record goes.
    if (!brokerAlive(record, valueVars)) {
      clearHold(home, record);
      return none();
    }
    say(
      `the hold for ${name} did not answer, and nothing was sent; its record names pid ${record.pid}.`,
    );
    return 1;
  }
  if (result.timedOut) {
    say(
      `the hold for ${name} took the command and did not answer (its record names pid ${record.pid}): it may be running.`,
    );
    return 1;
  }
  if (result.notBroker) {
    clearHold(home, record);
    return none();
  }
  if (result.error === "ended") return none();
  if (result.error) {
    say(
      `the hold refused the command (${result.message ?? result.error}); nothing was run.`,
    );
    return 1;
  }
  if (!result.exit) {
    say(
      `the hold for ${name} stopped answering before the command finished (its record names pid ${record.pid}): it may be running.`,
    );
    return 1;
  }
  if (result.exit.error) {
    say(result.exit.error);
    // It never started, unless the code is that of one that did.
    return result.exit.code === 128 ? 128 : 127;
  }
  return exitCodeOf(result.exit);
}

/**
 * The run's value variables (env.mjs), once its profiles file has been read: SECRET, the names this
 * environment's marker records, and where each profile of the file puts its value, never a reserved
 * name (env.mjs, isReserved). No process the run starts but the command gets one: not the broker, a
 * check's command, the browser, nor a later Windows PowerShell.
 */
const runValueVars = (profilesFile) =>
  valueVarsOf(
    process.env,
    Object.values(loadProfiles(profilesFile)).map((p) => p?.envVar),
  );

/** runValueVars, or null when the profiles file can't be read here: then no program is started to read a hold's start time (hold.mjs, creationOf). */
const knownValueVars = (profilesFile) => {
  try {
    return runValueVars(profilesFile);
  } catch {
    return null;
  }
};

/** knownValueVars as a function, read at most once and only when first called: a hold's start-time check asks, and only then (hold.mjs, brokerAlive). */
const lazyValueVars = (profilesFile) => {
  let asked = false;
  let known = null;
  return () => {
    if (!asked) {
      asked = true;
      known = knownValueVars(profilesFile);
    }
    return known;
  };
};

/** --hold-status: a live hold's line, then one for each of its latest uses. */
function statusLines(record, { expiresAt, uses, running, recent }) {
  const lines = [
    `${record.profile}  ${left(expiresAt)} left  ${uses} ${uses === 1 ? "use" : "uses"}${running ? `  ${running} running` : ""}\n`,
  ];
  for (const u of recent)
    lines.push(`    use ${u.use}  ${clock(u.at, true)}  ${u.command}\n`);
  return lines.join("");
}

/** --list: each profile's name, variable and title, then the file they came from. */
function list(file) {
  const all = loadProfiles(file);
  for (const [name, p] of Object.entries(all))
    process.stdout.write(`${name}  ${p.envVar}  ${p.title ?? ""}\n`);
  const path = profilesPath(file);
  process.stdout.write(
    existsSync(path)
      ? `(from ${path}; generic is built in)\n`
      : `(no profiles file at ${path} yet: generic alone. The self-secret README, Profiles, says how to add yours.)\n`,
  );
  return 0;
}

async function main(argv) {
  const sep = argv.indexOf("--");
  const before = sep >= 0 ? argv.slice(0, sep) : argv;
  const command = sep >= 0 ? argv.slice(sep + 1) : [];
  let parsed;
  try {
    parsed = parseArgs({
      args: before,
      options: OPTIONS,
      allowPositionals: true,
      strict: true,
    });
  } catch (err) {
    throw new UsageError(err.message);
  }
  const { values: flags, positionals } = parsed;

  if (flags.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (flags["hold-status"]) {
    const holds = await liveHolds(holdHome(), lazyValueVars(undefined));
    if (!holds.length) process.stdout.write("No active holds.\n");
    for (const { record, status } of holds)
      process.stdout.write(
        status
          ? statusLines(record, status)
          : `${record.profile}  not answering (its record names pid ${record.pid})\n`,
      );
    if (holds.some(({ status }) => !status))
      process.stdout.write(
        "One that isn't answering ends at its time, or when its record is removed, which --end-hold names.\n",
      );
    return 0;
  }
  if (flags["end-hold"] !== undefined) {
    const name = flags["end-hold"];
    if (!PROFILE_NAME.test(name))
      throw new UsageError(`${name} is not a profile's name`);
    const home = holdHome();
    const live = await liveHold(
      home,
      name,
      {},
      lazyValueVars(flags.profiles ? nativePath(flags.profiles) : undefined),
    );
    if (!live) {
      process.stdout.write(`No active hold for ${name}.\n`);
      return 0;
    }
    const silent = () => {
      process.stdout.write(
        `The hold for ${name} did not answer; ${unanswered(home, name, live.record)}\n`,
      );
      return 1;
    };
    if (!live.status) return silent();
    const { reply, error } = await exchange(live.record, { op: "end" });
    // Over between the two: by its time, or with its broker.
    if (error === "ended" || (!reply && !pidAlive(live.record.pid))) {
      process.stdout.write(`No active hold for ${name}.\n`);
      return 0;
    }
    // Only its broker's own word ends it.
    if (reply?.ended !== true) return silent();
    const still =
      Number.isInteger(reply.running) && reply.running > 0
        ? ` ${reply.running} command still running keeps its copy until it exits.`
        : "";
    process.stdout.write(`Ended the hold for ${name}.${still}\n`);
    return 0;
  }
  const profilesFile = flags.profiles ? nativePath(flags.profiles) : undefined;
  if (flags.list) return list(profilesFile);

  // Every run from here on starts a program with the value, or a form that will. An earlier libuv looks
  // for one named without a folder in the current folder first, whatever this process has set.
  if (!heedsNoCurrentFolder(process.versions.uv, process.platform))
    throw new UsageError(
      `on Windows secret-run needs Node.js 22 or later, and this is ${process.version}: an earlier one could run a program planted in the current folder in place of the one you name. Nothing was run.`,
    );

  if (positionals.length !== 1)
    throw new UsageError("name one profile (secret-run --list shows them)");
  const name = positionals[0];
  if (!command.length) throw new UsageError("give the command after --");
  command[0] = nativePath(command[0]);
  // Before any form, hold or secret: a program the spawn below can't start is refused here (secret-run/program.mjs).
  assertStartable(command[0]);

  if (flags["use-hold"]) {
    if (flags.hold !== undefined)
      throw new UsageError("--hold or --use-hold, not both");
    // Before anything that asks for generic's own flags, which --use-hold refuses.
    if (name === GENERIC)
      throw new UsageError(
        `a hold is for a named profile, never ${GENERIC}: ${GENERIC} runs once, so there is no hold of it to use`,
      );
    if (!PROFILE_NAME.test(name))
      throw new UsageError(`${name} is not a profile's name`);
    // A flag the hold would ignore is refused rather than ignored.
    const ignored = [...GENERIC_ONLY, "timeout"].find(
      (f) => flags[f] !== undefined,
    );
    if (ignored)
      throw new UsageError(`--${ignored} means nothing with --use-hold`);
    try {
      redactor("", flags.redact ?? []);
    } catch (err) {
      throw new UsageError(err.message);
    }
    // When the name is a profile here, the hold must be held for it.
    let fingerprint;
    try {
      fingerprint = resolveProfile(name, {}, profilesFile).fingerprint;
    } catch (err) {
      // Not a profile in this file: the hold's own profile is the one used. Any other refusal (a
      // file that isn't the person's own, a profile whose variable can't hold a secret) stands.
      if (!(err instanceof NoSuchProfile)) throw err;
    }
    const home = holdHome({ valueVars: runValueVars(profilesFile) });
    return runThroughHold(home, name, command, {
      redact: flags.redact,
      fingerprint,
      valueVars: lazyValueVars(profilesFile),
    });
  }

  const profile = resolveProfile(name, flags, profilesFile);
  // An HTTP check's request goes where its URL says, trusting what Node trusts by itself: no proxy or
  // trust setting of this environment's may route it, the key in it, through another machine
  // (secret-run/check.mjs, routingSetting). Only the check is held to it; the command gets its
  // caller's environment as ever.
  const routed =
    profile.check?.type === "http"
      ? routingSetting(process.env, process.execArgv)
      : null;
  if (routed !== null)
    throw new UsageError(
      `the ${name} profile's check isn't made while ${routed} is set: it can send the check's request, the key in it, through another machine, or have it trust another's certificate. Run secret-run without it, or use --no-check.`,
    );
  // A check's command is started by its own spawn after the paste: its program is checked here, before the form.
  if (profile.check?.type === "command" && Array.isArray(profile.check.argv)) {
    try {
      assertStartable(profile.check.argv[0]);
    } catch (err) {
      if (!(err instanceof ProgramRefusal)) throw err;
      throw new ProgramRefusal(`the ${name} profile's check: ${err.message}`, err.exitCode);
    }
  }
  const valueVars = runValueVars(profilesFile);
  const timeoutSec = flags.timeout === undefined ? 300 : Number(flags.timeout);
  if (!(timeoutSec > 0))
    throw new UsageError(`--timeout takes seconds, not ${flags.timeout}`);

  if (flags.hold !== undefined) {
    const minutes = Number(flags.hold);
    if (!(minutes > 0 && minutes <= MAX_HOLD_MINUTES))
      throw new UsageError(
        `--hold takes minutes, more than 0 and at most ${MAX_HOLD_MINUTES}, not ${flags.hold}`,
      );
    // Its prompt and check are the command line's, so one name would hold
    // every generic secret: a generic secret runs once.
    if (profile.fromCommandLine)
      throw new UsageError(
        `a hold is for a named profile; ${name} runs once. Add a profile to ${profilesPath(profilesFile)} (the self-secret README, Profiles) to hold it.`,
      );
    const home = holdHome({ valueVars });
    const live = await liveHold(home, name, {}, valueVars);
    // What only hangs up doesn't stop a new hold: its record takes the other's place, and that one ends once it looks.
    if (live && !live.status && !live.hungUp) {
      say(
        `the hold for ${name} did not answer, and nothing was run; ${unanswered(home, name, live.record)}`,
      );
      return 1;
    }
    if (live?.status) {
      if (heldForAnother(name, live.record, profile.fingerprint)) return 1;
      say(
        `${name} is already held (${left(live.status.expiresAt)} left); using that hold.`,
      );
      return runThroughHold(home, name, command, {
        redact: flags.redact,
        fingerprint: profile.fingerprint,
        valueVars,
      });
    }
    if (live?.hungUp)
      say(
        `the hold already there for ${name} didn't answer; this one takes its place.`,
      );
    const started = await startHold({
      profile,
      minutes,
      timeoutSec,
      home,
      note: `Once it passes, it is held in memory for ${duration(minutes)}, so later commands can use it without asking again. It is never written down. End it sooner with secret-run --end-hold ${name}.`,
      routes: routesOf({
        check: profile.check,
        command,
        heldFor: duration(minutes),
        from: profile.from,
      }),
      valueVars,
      onUrl: formOpened(name, valueVars),
      onRejected: rejected,
    });
    if (started.status !== "ok") return endedWithout(started, timeoutSec);
    say(
      `the key works${started.reached ? `; it reached ${started.reached}` : ""}.`,
    );
    say(
      `holding ${name} for ${duration(minutes)}, until ${clock(started.expiresAt)}; end it sooner with secret-run --end-hold ${name}.`,
    );
    return runThroughHold(home, name, command, {
      fingerprint: profile.fingerprint,
      valueVars,
    });
  }

  // Set up before each value is checked, for that value: the run uses it only for the value that passed.
  let masking = null;
  // Nothing opened the form: no one can, so it ends at once.
  const unopenedForm = new AbortController();
  const open = formOpened(name, valueVars);
  const result = await captureSecret({
    title: profile.title,
    prompt: profile.prompt,
    url: profile.url,
    routes: routesOf({ check: profile.check, command, from: profile.from }),
    note: "Used once, in memory, by the command that asked for it, and never written down. This page stops answering once a key passes.",
    timeoutSec,
    check: (v) => {
      masking = null;
      masking = { value: v, red: redactor(v, profile.redact) };
      return runCheck(profile.check, v, masking.red.scrub, { valueVars });
    },
    shape: profile.shape,
    spacesInside: profile.spacesInside,
    signal: unopenedForm.signal,
    onListening: async (url) => {
      const { opened, why } = await open(url);
      if (!opened) unopenedForm.abort(why);
    },
    onRejected: rejected,
  });
  if (result.status !== "ok") return endedWithout(result, timeoutSec);
  const red = maskingFor(masking, result.value);
  masking = null;
  if (red === null) {
    say(`${MASKING_UNREADY}; nothing was run.`);
    return 1;
  }
  say(
    `the key works${result.reached ? `; it reached ${result.reached}` : ""}.`,
  );
  const run = spawnScrubbed(
    command,
    // The caller's environment, with the value, and the marker naming the variables filled for it (env.mjs).
    { env: commandEnv(CALLER_ENV, profile.envVar, result.value), valueVars },
    red,
    {
      out: (b) => write("stdout", b),
      err: (b) => write("stderr", b),
    },
  );
  // Output that can't be passed on ends the command, as output that can't be shown safely does.
  onBroken = run.unsafe;
  if (isBroken()) run.unsafe();
  const ended = await run.done;
  onBroken = () => {};
  const failure = maskedFailureOf(command[0], ended, red);
  if (failure) say(failure);
  return failure === MASKING_FAILED ? 128 : exitCodeOf(ended);
}

try {
  await exit(await main(process.argv.slice(2)));
} catch (err) {
  if (err instanceof ProgramRefusal) {
    say(err.message);
    await exit(err.exitCode);
  }
  if (!(err instanceof UsageError)) throw err;
  say(err.message);
  say("secret-run --help shows how to call it.");
  await exit(64);
}
