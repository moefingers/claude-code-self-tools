// A hold: the value kept in a broker's memory for a set time after its
// first paste, so later commands run without another. The caller never
// receives the value: it asks the broker to run a command, and the broker
// runs it, with the value set and the output scrubbed, and streams back
// what it printed.
//
// The broker listens on 127.0.0.1. Its token is written, with its port and
// pid and nothing secret, to <home>/holds/<profile>.json: home is
// secret-run in the state folder (where.mjs). The holds folder is this
// user's alone (icacls on Windows, mode 700 elsewhere). Each side proves it
// holds the token before the other acts (frames.mjs): the caller sends
// nothing but a nonce until the broker has proved itself, so a record whose
// port another process now holds gets nothing else. A record whose broker is
// gone (its pid ended, or the pid now belongs to a process that started
// later, or what answers cannot prove the token) is cleared the next time
// anything looks for it, as is a record past its expiry. A broker that does
// not answer within the time, or not in words that can be read, is reported,
// and its record kept. So is one that hangs up, while its pid lives.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  closeCurrentFolder,
  comparedAs,
  losesProxy,
  valueVarsOf,
  withoutValues,
} from "./env.mjs";
import {
  FIRST_FRAME_MAX,
  MAX_FRAME,
  frame,
  frameReader,
  jsonObject,
} from "./frames.mjs";
import { PROFILE_NAME, UsageError } from "./profiles.mjs";
import { assertOwn, stateFolder, system32 } from "./where.mjs";

export { system32 };

export const MAX_HOLD_MINUTES = 120;

const BROKER = join(dirname(fileURLToPath(import.meta.url)), "broker.mjs");

/**
 * The broker's environment: these of its caller's variables, no other of them, and on Windows
 * NoDefaultCurrentDirectoryInExePath, set whatever the caller has (env.mjs, NO_CURRENT_FOLDER), so that
 * a held command, or a check, named without a folder is never the current folder's. A hold started inside
 * another secret's run (`secret-run a --use-hold -- secret-run b --hold 60 -- ...`) has a's value
 * in its caller's environment. A broker that took all of it would keep a's value for the whole of
 * b's hold, after a's own hold had ended. Each name is here because the broker, the Node it runs
 * on, or a profile's check reads it. A run may still put a value in one of them (a proxy's address
 * with its password, in HTTPS_PROXY), so brokerEnv leaves out every value variable (env.mjs): SECRET,
 * every name the caller's marker (SECRET_RUN_FILLED) records, and every name a profile of the
 * profiles file takes, listed or not. A listed variable keeps whatever its caller put in it: a list
 * of names can't see values. The commands run through a hold take none of this: each runs with its
 * own caller's environment, which its request carries (broker.mjs).
 *
 * Windows reads a variable's name without case. There a name matches in any case of its ASCII
 * letters ("Path" is PATH), and the variable keeps its own spelling. Elsewhere a name matches as
 * written, so the proxy names, read there in both cases, are listed in both. On Windows, libuv puts
 * HOMEDRIVE, HOMEPATH, LOGONSERVER, PATH, SYSTEMDRIVE, SYSTEMROOT, TEMP, USERDOMAIN, USERNAME,
 * USERPROFILE and WINDIR into a child's environment from its parent's when the one it is given lacks
 * them (env.mjs, RESTORED). So they reach the broker whatever this list says; they are listed so
 * that it says what the broker has, and no profile may put its value in one (profiles.mjs). Node would
 * put NODE_V8_COVERAGE back too; startHold names it as undefined, which keeps it out.
 *
 * Never NODE_OPTIONS: options its caller's Node was given (an --inspect, a --require) don't reach
 * it. Never NODE_TLS_REJECT_UNAUTHORIZED: a hold's URL check always checks the certificate.
 */
export const BROKER_ENV = Object.freeze([
  // To find and start a program: a command check's (check.mjs), and Windows' own tools by their
  // folder (where.mjs, system32: whoami.exe and icacls.exe as the hold's record is written,
  // taskkill.exe for a check that runs out of time, or a command whose masking fails). Elsewhere,
  // ps for such a command (run.mjs).
  "PATH", // where a program named without a folder is found
  "PATHEXT", // Windows: the endings cmd.exe tries on such a name
  "COMSPEC", // Windows: the shell a check's `shell` runs in (Node's choice; cmd.exe without it)
  "SYSTEMROOT", // Windows: the folder System32 is in (system32); Winsock won't start without it (libuv's note)
  "WINDIR", // Windows: the same folder, by its older name (libuv's)
  "SYSTEMDRIVE", // Windows: the drive Windows is on (libuv's)
  // The folders a check's program keeps its files in.
  "TEMP", // Windows: the temporary folder (os.tmpdir)
  "TMP", // Windows: the same, by its other name
  "TMPDIR", // elsewhere: the temporary folder (os.tmpdir)
  "HOME", // elsewhere: the home folder (os.homedir), where gpg keeps its keys, say
  "USERPROFILE", // Windows: the home folder (os.homedir)
  "HOMEDRIVE", // Windows: the home folder's drive (libuv's)
  "HOMEPATH", // Windows: the home folder on that drive (libuv's)
  "APPDATA", // Windows: a program's settings, gpg's keys among them (%APPDATA%\gnupg)
  "LOCALAPPDATA", // Windows: a program's settings for this machine alone
  // Who is signed in, as Windows sets it for every process: nothing here reads them (libuv's).
  "USERNAME",
  "USERDOMAIN",
  "LOGONSERVER",
  // How time and text read.
  "TZ", // the time zone: the form's "Held until" is on the caller's clock
  "LANG", // elsewhere: the language, and how a check's program reads the value's characters
  "LC_ALL", // elsewhere: the same, over LANG
  "LC_CTYPE", // elsewhere: how characters are read, over LANG
  // The URL check's request (check.mjs, fetch), through the caller's proxy, trusting the
  // certificates the caller trusts. A command check's program (curl, say) reads the same names.
  "NODE_USE_ENV_PROXY", // Node: fetch through the proxy the next six name
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "NO_PROXY",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS", // Node: more certificates to trust, read as it starts
  "NODE_USE_SYSTEM_CA", // Node: the system's certificates, trusted as well
  "SSL_CERT_FILE", // OpenSSL: the certificates a check's program trusts
  "SSL_CERT_DIR", // OpenSSL: the folder of them
]);

/**
 * The broker's environment, from its caller's (env): the variables the list names (BROKER_ENV;
 * a test gives its own), less the value variables (env.mjs, valueVarsOf): those valueVars names
 * (the run's), and SECRET and the names env's marker records in any case, never a reserved one. Names
 * compare as the platform compares them: without case on Windows, where a variable keeps its own
 * spelling; as written elsewhere. The marker isn't on the list, so it never reaches a broker. On Windows, NO_CURRENT_FOLDER is set. Pure.
 */
export function brokerEnv(
  env,
  { valueVars = [], platform = process.platform, list = BROKER_ENV } = {},
) {
  const same = comparedAs(platform);
  const listed = new Set(list.map(same));
  return closeCurrentFolder(
    withoutValues(
      Object.fromEntries(
        Object.entries(env).filter(([name]) => listed.has(same(name))),
      ),
      valueVarsOf(env, valueVars, platform),
      platform,
    ),
    platform,
  );
}

/**
 * Where holds are kept: secret-run in the state folder, which must be the person's own to change
 * (where.mjs). valueVars, the run's once its profiles file has been read, are what Windows
 * PowerShell's environment leaves out if it looks at the folder now (assertOwn).
 */
export function holdHome({ valueVars } = {}) {
  const state = stateFolder();
  if (state === null)
    throw new UsageError(
      "%LOCALAPPDATA% is not set, so there is no state folder to keep holds in",
    );
  try {
    assertOwn([{ path: state, what: "the state folder" }], { valueVars });
  } catch (err) {
    throw new UsageError(err.message);
  }
  return join(state, "secret-run");
}
export const holdsDir = (home) => join(home, "holds");
export function holdFile(home, profile) {
  if (!PROFILE_NAME.test(profile))
    throw new Error(`${profile} is not a profile's name`);
  return join(holdsDir(home), `${profile}.json`);
}

/** This user's security identifier, as Windows names it (whoami /user). */
function userSid() {
  const r = spawnSync(system32("whoami.exe"), ["/user", "/fo", "csv", "/nh"], {
    encoding: "utf8",
    windowsHide: true,
  });
  const sid = /"(S-1-[\d-]+)"/.exec(r.stdout ?? "")?.[1];
  if (!sid) throw new Error("couldn't read this user's SID from whoami /user");
  return sid;
}

/** Makes the folder, and leaves it readable and writable by this user alone. */
export function secureDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") return chmodSync(dir, 0o700);
  // Inheritance off, every inherited grant gone, and one grant, to this
  // user by SID (a name can be ambiguous), that the files made inside
  // inherit.
  const sid = userSid();
  const r = spawnSync(
    system32("icacls.exe"),
    [dir, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`],
    { encoding: "utf8", windowsHide: true },
  );
  if (r.status !== 0)
    throw new Error(
      `couldn't limit ${dir} to ${userInfo().username}: ${`${r.stdout}${r.stderr}`.trim()}`,
    );
}

/** Writes a hold's record, whole or not at all. */
export function writeHold(home, record) {
  secureDir(holdsDir(home));
  const path = holdFile(home, record.profile);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
  renameSync(tmp, path);
}

/** A hold's record, or null. */
export function readHold(home, profile) {
  try {
    return JSON.parse(readFileSync(holdFile(home, profile), "utf8"));
  } catch {
    // No file, or one half-written: no hold either way.
    return null;
  }
}

/** Removes a hold's record, if it is still the one given. */
export function clearHold(home, record) {
  const now = readHold(home, record.profile);
  if (now && now.pid === record.pid && now.port === record.port)
    rmSync(holdFile(home, record.profile), { force: true });
}

/** One side's proof that it holds the token: an HMAC of the other's nonce. */
export const proof = (token, role, nonce) =>
  createHmac("sha256", String(token))
    .update(`secret-run ${role}\0${nonce}`)
    .digest("base64url");

/** Whether given is the string wanted, compared in constant time. */
export function sameSecret(given, want) {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(String(want));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Whether a process of this user with that pid is running. */
export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    // ESRCH: no such process. EPERM: another user's, so not this user's broker.
    return false;
  }
}

/** Windows' FILETIME ticks (100 ns each) within which two creation times are one process's: 1 ms. The machine code's PROC_START_TOLERANCE (shared/hooks/machine.ts). */
const PROC_START_TOLERANCE = 10_000n;

/**
 * When the process with this pid started, as a string that compares with another such string: Windows'
 * creation time in FILETIME ticks (UTC, by .NET alone, no module); Linux's start time in clock ticks
 * since boot (field 22 of /proc/<pid>/stat); macOS's start as ps prints it in C locale and UTC. Null
 * when it can't be read. Windows PowerShell gets the caller's environment less the run's value
 * variables (valueVars, the run's valueVarsOf; else those of the environment alone), as the ACL check
 * does (where.mjs, windowsAcl).
 */
export function creationOf(pid, { platform = process.platform, valueVars } = {}) {
  // null: the run's variables are not known here, so no program is started to read the time (pid alone).
  if (valueVars === null || !Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (platform === "win32") {
      const r = spawnSync(
        system32(join("WindowsPowerShell", "v1.0", "powershell.exe")),
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `[Diagnostics.Process]::GetProcessById(${pid}).StartTime.ToFileTimeUtc()`,
        ],
        {
          encoding: "utf8",
          windowsHide: true,
          timeout: 10_000,
          env: withoutValues(
            process.env,
            valueVars ?? valueVarsOf(process.env, [], platform),
            platform,
          ),
        },
      );
      const ticks = (r.stdout ?? "").trim();
      return /^\d+$/.test(ticks) ? ticks : null;
    }
    if (platform === "linux") {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      // The name in parentheses may hold spaces: the fields after its last ")" begin with state, field 3.
      const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? "";
      return /^\d+$/.test(start) ? start : null;
    }
    if (platform === "darwin") {
      // lstart is printed by the C library's %c: its words and zone follow the locale and TZ, so both are fixed.
      const r = spawnSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 10_000,
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C", TZ: "UTC0" },
      });
      const start = (r.stdout ?? "").trim();
      return r.status === 0 && start !== "" ? start : null;
    }
    return null;
  } catch {
    return null;
  }
}

/** Whether two creation times (creationOf) are the same process's: within the tolerance on Windows, equal elsewhere. */
export function sameCreation(created, now, platform = process.platform) {
  if (platform === "win32") {
    if (!/^\d+$/.test(created) || !/^\d+$/.test(now)) return false;
    const d = BigInt(created) - BigInt(now);
    return (d < 0n ? -d : d) <= PROC_START_TOLERANCE;
  }
  return created === now;
}

/**
 * Whether a hold's broker is still the process its record names: its pid is running, and that process
 * started when the record says it did (created, written when the hold began). A record with no creation
 * time, or a platform that can't read one, is judged by its pid alone.
 */
export function brokerAlive(record, valueVars) {
  if (!pidAlive(record.pid)) return false;
  if (typeof record.created !== "string") return true;
  // valueVars may be a function giving them: it is called only here, when a start time is needed.
  const now = creationOf(record.pid, {
    valueVars: typeof valueVars === "function" ? valueVars() : valueVars,
  });
  // A failed read is judged by the pid again: a pid that has died since the first check is gone.
  if (now === null) return pidAlive(record.pid);
  return sameCreation(record.created, now);
}

/**
 * Sends one request to a hold's broker and collects its answer, once the
 * broker has proved it holds the record's token: until then the caller
 * sends a nonce and nothing else. onFrame sees the frames a run streams
 * (U, O, R); stdin, if given, is forwarded once the broker has begun the
 * command. Gives up when no answer (J, M, or a run's U) comes within
 * timeoutMs. Resolves { reply, error, message, exit, notBroker, hungUp,
 * proven, timedOut }, whatever answers: what answers before the proof can't
 * be read or can't prove it (notBroker), or neither (hungUp); after the proof
 * (proven), what can't be read ends the exchange where it stands. A test
 * gives its own dial (as net.connect).
 */
export function exchange(
  record,
  request,
  { onFrame = () => {}, stdin = null, timeoutMs = 5_000, dial = connect } = {},
) {
  return new Promise((resolve) => {
    const result = {
      reply: null,
      error: null,
      message: null,
      exit: null,
      notBroker: false,
      hungUp: false,
      proven: false,
      timedOut: false,
    };
    const nonce = randomBytes(32).toString("base64url");
    let forwarding = false;
    let sock;
    try {
      sock = dial({ host: "127.0.0.1", port: record.port });
    } catch {
      // A record whose port isn't one: nothing answers there.
      resolve({ ...result, notBroker: true });
      return;
    }
    const timer = setTimeout(() => {
      result.timedOut = true;
      sock.destroy();
    }, timeoutMs);
    const notBroker = () => {
      result.notBroker = true;
      sock.destroy();
    };
    const forward = () => {
      if (!stdin || forwarding) return;
      forwarding = true;
      stdin.on("data", (d) => sock.write(frame("I", d)));
      stdin.on("end", () => sock.write(frame("E", "")));
    };
    const unreadable = () => (result.proven ? sock.destroy() : notBroker());
    /** Whether it is how a command ended: why it never started, its code, or the signal that ended it. */
    const isEnd = ({ error, code = null, signal }) =>
      error === undefined
        ? Number.isInteger(code) ||
          (code === null && typeof signal === "string" && signal !== "")
        : typeof error === "string" && error !== "";
    const onAnswer = (type, body) => {
      if (!result.proven) {
        const p = type === "P" ? jsonObject(body) : null;
        if (
          typeof p?.nonce !== "string" ||
          !sameSecret(p.proof, proof(record.token, "broker", nonce))
        )
          return notBroker();
        result.proven = true;
        read.limit(MAX_FRAME);
        sock.write(
          frame("A", { proof: proof(record.token, "caller", p.nonce) }),
        );
        sock.write(frame("H", request));
        return;
      }
      if (type === "J") {
        clearTimeout(timer);
        result.reply = jsonObject(body);
        if (!result.reply) unreadable();
      } else if (type === "M") {
        clearTimeout(timer);
        const { error, message } = jsonObject(body) ?? {};
        if (typeof error !== "string") return unreadable();
        result.error = error;
        result.message = typeof message === "string" ? message : null;
      } else if (type === "X") {
        const exit = jsonObject(body);
        if (!exit || !isEnd(exit)) return unreadable();
        result.exit = exit;
      } else {
        if (type === "U") {
          clearTimeout(timer);
          forward();
        }
        onFrame(type, body);
      }
    };
    const read = frameReader(
      (type, body) => {
        // Hung up: what came with the frame it was hung up for is not read.
        if (sock.destroyed) return;
        try {
          onAnswer(type, body);
        } catch {
          unreadable();
        }
      },
      unreadable,
      { max: FIRST_FRAME_MAX },
    );
    sock.on("connect", () => sock.write(frame("C", { nonce })));
    sock.on("data", read);
    // Failing is a hang-up, or a run cut short, which the missing X says.
    sock.on("error", () => {});
    sock.on("close", () => {
      clearTimeout(timer);
      if (!result.proven && !result.notBroker && !result.timedOut)
        result.hungUp = true;
      if (forwarding) stdin.pause();
      resolve(result);
    });
  });
}

/** Whether a broker's answer is its hold's status: when it ends, its uses, those running, and the latest of them. */
const isStatus = ({ expiresAt, uses, running, recent }) =>
  typeof expiresAt === "string" &&
  !Number.isNaN(Date.parse(expiresAt)) &&
  Number.isInteger(uses) &&
  Number.isInteger(running) &&
  Array.isArray(recent) &&
  recent.every(
    (u) =>
      Number.isInteger(u?.use) &&
      typeof u.at === "string" &&
      typeof u.command === "string",
  );

/**
 * The hold for a profile: { record, status } when its broker answers,
 * { record, status: null } when it does not answer in time, or with what is
 * no status, or hangs up (hungUp then), or null when there is none. A record
 * whose broker is gone is cleared: its pid ended or is another process's
 * (brokerAlive), or what answers on its port cannot prove its token. A record
 * past its expiry is cleared, and answers null. What only hangs up leaves the
 * record while its pid lives. io is exchange's, for a test.
 */
export async function liveHold(home, profile, io = {}, valueVars) {
  const record = readHold(home, profile);
  if (!record) return null;
  if (Date.now() >= Date.parse(record.expiresAt)) {
    clearHold(home, record);
    return null;
  }
  if (!pidAlive(record.pid)) {
    clearHold(home, record);
    return null;
  }
  const said = await exchange(record, { op: "status" }, io);
  if (said.reply && isStatus(said.reply)) return { record, status: said.reply };
  // Only a failure to prove reads the pid's start time: a broker that proved its token is the record's.
  if (!said.proven && !brokerAlive(record, valueVars)) {
    clearHold(home, record);
    return null;
  }
  if (said.hungUp) return { record, status: null, hungUp: true };
  if (said.timedOut || (said.proven && said.error !== "ended"))
    return { record, status: null };
  clearHold(home, record);
  return null;
}

/** Every live hold, by profile. */
export async function liveHolds(home, valueVars) {
  const dir = holdsDir(home);
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -5))
    .filter((n) => PROFILE_NAME.test(n));
  const found = await Promise.all(names.map((n) => liveHold(home, n, {}, valueVars)));
  return found.filter(Boolean);
}

/**
 * Starts a broker that serves the form for this profile and, once a value
 * passes, holds it; its form says where the value goes (routes, form.mjs
 * routesOf). valueVars is the run's value variables (env.mjs,
 * valueVarsOf): the broker takes none of them from this process's
 * environment (brokerEnv). onUrl(address) opens the form's address, which
 * comes over the IPC channel alone; when it resolves { opened: false, why },
 * the broker is told, and ends the form (no-browser). Resolves { status:
 * "ok", reached, expiresAt } once the hold is live, or the form's own ending
 * (cancelled, timeout, bind-error, no-browser), or broker-error.
 */
export function startHold({
  profile,
  minutes,
  timeoutSec,
  home,
  note,
  routes = [],
  valueVars = valueVarsOf(process.env),
  onUrl,
  onRejected,
}) {
  return new Promise((resolve) => {
    // The broker holds the value for its whole life: no inspector may be
    // switched on in it from outside.
    const flags = process.allowedNodeEnvironmentFlags.has("--disable-sigusr1")
      ? ["--disable-sigusr1"]
      : [];
    // Nor may options the caller's Node was given reach it (NODE_OPTIONS),
    // nor a value another run put in this environment: only what the broker
    // needs (BROKER_ENV). Node would put NODE_V8_COVERAGE back unless it is named here.
    const env = {
      ...brokerEnv(process.env, { valueVars }),
      NODE_V8_COVERAGE: undefined,
    };
    const broker = spawn(process.execPath, [...flags, BROKER], {
      detached: true,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      windowsHide: true,
      env,
      // Its own folder, so it never keeps the caller's folder from being removed.
      cwd: homedir(),
    });
    let settled = false;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    broker.on("message", (m) => {
      if (m.type === "url")
        Promise.resolve(onUrl(m.url)).then((opened) => {
          // Nothing opened it: no one can, so the broker ends the form. A broker gone by then has nothing to end.
          if (opened && !opened.opened && broker.connected)
            broker.send({ type: "unopened", why: opened.why }, () => {});
        });
      else if (m.type === "rejected") onRejected(m.reason);
      else if (m.type === "ready") {
        broker.disconnect();
        broker.unref();
        settle({ status: "ok", reached: m.reached, expiresAt: m.expiresAt });
      } else if (m.type === "ended")
        settle({ status: m.status, message: m.message, unopened: m.unopened === true });
    });
    broker.on("error", (err) =>
      settle({ status: "broker-error", message: err.message }),
    );
    broker.on("exit", (code) =>
      settle({
        status: "broker-error",
        message: `the broker exited (${code}) before the hold began`,
      }),
    );
    broker.send?.({
      type: "start",
      profile,
      minutes,
      timeoutSec,
      home,
      note,
      routes,
      // The broker can't tell: the names it goes by aren't in its environment.
      direct: losesProxy(process.env, valueVars),
    });
  });
}
