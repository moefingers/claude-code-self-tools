// What the secret-run tests share: made-up values, a stand-in for a check
// endpoint, and the CLI run as a child with a stand-in browser, its state
// folder a temporary one and its trust root one of the test's own.
//
// Every value here is made up, and the ones shaped like a secret are built
// when the tests run, so none sits in the repository. The tests never see a
// real key, never read the person's own profiles, check hosts or holds, and
// drive the form over HTTP, the way a browser would post it. A run's state
// folder is a folder of the test's own (SELF_SECRET_HOME, or for a run whose
// profiles are its own, LOCALAPPDATA and XDG_STATE_HOME: ownState). Its
// trust root, where its own profiles file is, is a folder of the test's own
// too, given the one way there is: secret-run is started through a script
// that hands where.mjs that folder (useTrustRoot) and then imports
// secret-run.mjs, as the stable command does (rootedCli). No variable or
// option moves the trust root. secret-run hands a form's address to the
// program that opens it and to nothing else; here that program is the
// stand-in opener (SECRET_PASTE_OPENER), which writes each address it is
// given to a file of the test's own, where formUrl() reads it.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lookup as systemLookup } from "node:dns";
import { request } from "node:http";
import { createServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { routingSetting } from "./check.mjs";

const here = dirname(fileURLToPath(import.meta.url));
/** secret-run's own file: what a test reads as text. A test runs it through rootedCli (launch does). */
export const SECRET_RUN = join(here, "..", "secret-run.mjs");

/** A made-up value whose URL and base64 forms differ from it, new each run. */
export const FAKE = `fake+Secret/value=with&chars_${randomBytes(8).toString("hex")}`;
/** A made-up value the stand-in check refuses. */
export const WRONG = `not-the-right-value-${randomBytes(2).toString("hex")}`;

/** A key of the napi_ shape a redaction pattern masks, made up and built here. */
export const NAPI = ["napi", "_FAKE", "notreal0123"].join("");
/** A database address with a user and password in it, made up and built here. */
export const dbUrl = (user = "u", pass = "p", host = "db.example/x") =>
  `${"postgres"}ql://${user}:${pass}${"@"}${host}`;

/**
 * A folder of its own for one test file, removed when it is done. Its files
 * are this user's alone to change (mode 600, whatever the umask), as
 * secret-run asks of a profiles file (where.mjs).
 */
export function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "self-secret-test-"));
  return {
    dir,
    file(name, text) {
      const path = join(dir, name);
      writeFileSync(path, text, { mode: 0o600 });
      return path;
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Every form of a value that redaction promises to catch, by name. */
export function formsOf(value) {
  const bytes = Buffer.from(value, "utf8");
  return {
    exact: value,
    "URL-encoded": encodeURIComponent(value),
    "form-encoded": new URLSearchParams({ v: value }).toString().slice(2),
    base64: bytes.toString("base64"),
    "base64 unpadded": bytes.toString("base64").replace(/=+$/, ""),
    base64url: bytes.toString("base64url"),
    hex: bytes.toString("hex"),
  };
}

/** Fails, naming the form, if any form of the value appears in the text. */
export function assertNoLeak(text, value, where = "output") {
  for (const [name, form] of Object.entries(formsOf(value)))
    assert.ok(!text.includes(form), `the ${name} form leaked into ${where}`);
  const inner = Buffer.from(`user:${value}`).toString("base64");
  assert.ok(
    !text.includes(inner.slice(8, -4)),
    `the value inside a longer base64 blob leaked into ${where}`,
  );
}

/**
 * A stand-in for a check endpoint: 200 with a project for the good value,
 * 401 with a message otherwise.
 */
export function fakeCheck(good) {
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(req.headers.authorization ?? "");
    const ok = req.headers.authorization === `Bearer ${good}`;
    res.writeHead(ok ? 200 : 401, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify(
        ok
          ? { project: { id: "fake-project-123", name: "stand-in" } }
          : { code: "", message: "authorization failed" },
      ),
    );
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}/projects/fake-project-123`,
        hits,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

/**
 * A child script that prints the value it was given in every form
 * redaction catches, some of it split across writes, on both streams,
 * and ends without a newline. argv: <env var> <exit code>.
 */
export const LEAKER = `
const name = process.argv[2] ?? "SECRET";
const v = process.env[name] ?? "";
const out = (s) => new Promise((r) => process.stdout.write(s, r));
const pause = () => new Promise((r) => setTimeout(r, 40));
const b = Buffer.from(v, "utf8");
await out("length " + v.length + "\\n");
await out("exact " + v + "\\n");
await out("url " + encodeURIComponent(v) + "\\n");
await out("form " + new URLSearchParams({ v }).toString().slice(2) + "\\n");
await out("b64 " + b.toString("base64") + "\\n");
await out("b64bare " + b.toString("base64").replace(/=+$/, "") + "\\n");
await out("b64url " + b.toString("base64url") + "\\n");
await out("hex " + b.toString("hex") + "\\n");
await out("basic " + Buffer.from("user:" + v).toString("base64") + "\\n");
await out("split " + v.slice(0, 7));
await pause();
await out(v.slice(7, 20));
await pause();
await out(v.slice(20) + " end\\n");
await out("pattern " + ${JSON.stringify(NAPI)} + " and " + ${JSON.stringify(dbUrl())} + "\\n");
await new Promise((r) => process.stderr.write("stderr " + v + "\\n", r));
await out("tail " + v);
process.exitCode = Number(process.argv[3] ?? 0);
`;

/**
 * A child script that says where the value it was given sits: how many of
 * its environment's variables hold it, which, and whether any of its words
 * do. argv: <env var>.
 */
export const WHERE = `
const name = process.argv[2] ?? "SECRET";
const v = process.env[name] ?? "";
const holding = Object.entries(process.env).filter(([, x]) => v && x.includes(v)).map(([k]) => k);
console.log("variables " + JSON.stringify(holding));
console.log("argv " + process.argv.some((a) => v && a.includes(v)));
`;

/** A child script that writes a marker file, to prove a command ran. */
export const MARKER = `
import { writeFileSync } from "node:fs";
writeFileSync(process.argv[2], "ran");
`;

/** A child script that prints its words as JSON, to show each reached it as written. */
export const ARGV = `console.log("words " + JSON.stringify(process.argv.slice(2)));`;

/**
 * The stand-in opener: what secret-run runs, by its own Node, in place of a
 * browser (SECRET_PASTE_OPENER). It writes the address it is given, a line
 * of its own, to the file SECRET_PASTE_TEST_OPENED names.
 */
const OPENER = `
import { appendFileSync } from "node:fs";
const to = process.env.SECRET_PASTE_TEST_OPENED;
if (to) appendFileSync(to, process.argv[2] + "\\n");
`;

/** A folder of the test process's own, made when first asked for and removed as it exits. */
function ownFolder(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** The state folder a run gets when its test names none: one per test process. */
let fallbackHome = null;
function ownHome() {
  fallbackHome ??= ownFolder("self-secret-home-");
  return fallbackHome;
}

/** Where the stand-in opener and the addresses it is given are kept: one folder per test process. */
let openerHome = null;
let openedFiles = 0;

/**
 * The environment, with the stand-in opener as its browser: SECRET_PASTE_OPENER
 * names it, SECRET_PASTE_TEST_OPENED a new file of its own for the addresses
 * it is given, and SECRET_PASTE_NO_BROWSER empty, which counts as not set.
 * Hand the same object to watch, whose formUrl() reads that file.
 */
export function withOpener(env = {}) {
  if (openerHome === null) {
    openerHome = ownFolder("self-secret-opener-");
    writeFileSync(join(openerHome, "opener.mjs"), OPENER, { mode: 0o600 });
  }
  openedFiles += 1;
  return {
    ...env,
    SECRET_PASTE_NO_BROWSER: "",
    SECRET_PASTE_OPENER: join(openerHome, "opener.mjs"),
    SECRET_PASTE_TEST_OPENED: join(openerHome, `opened-${openedFiles}.txt`),
  };
}

/** Where the scripts that give a run its trust root are kept: one folder per test process. */
let rootedHome = null;
/** Each root's script, by root. */
const rootedScripts = new Map();

/**
 * The script that runs secret-run with this trust root: it hands where.mjs the root (useTrustRoot), in
 * its own process, then imports secret-run.mjs, as the stable command does, so secret-run reads its
 * words as its own. Start it in secret-run's place: node <script> <secret-run's words>. One per root.
 */
export function rootedCli(root) {
  const kept = rootedScripts.get(root);
  if (kept) return kept;
  rootedHome ??= ownFolder("self-secret-rooted-");
  const script = join(rootedHome, `rooted-${rootedScripts.size + 1}.mjs`);
  writeFileSync(
    script,
    [
      `import { useTrustRoot } from ${JSON.stringify(pathToFileURL(join(here, "where.mjs")).href)};`,
      `useTrustRoot(${JSON.stringify(root)});`,
      `await import(${JSON.stringify(pathToFileURL(SECRET_RUN).href)});`,
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  rootedScripts.set(root, script);
  return script;
}

/** The trust root a run gets when its test names none: an empty folder of the test process's own. */
let emptyRoot = null;
export function defaultRoot() {
  emptyRoot ??= ownFolder("self-secret-root-");
  return emptyRoot;
}

/**
 * A trust root of the test's own at root (made, this user's alone), its own profiles file holding
 * these profiles and, when hosts is given, those check hosts. Returns root.
 */
export function ownRoot(root, profiles = {}, hosts) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(root, "secret-profiles.json"),
    JSON.stringify({ ...profiles, ...(hosts === undefined ? {} : { $checkHosts: hosts }) }),
    { mode: 0o600 },
  );
  return root;
}

/**
 * For a run whose profiles are its own (no --profiles, and no SELF_SECRET_HOME, which would make them
 * another folder's): a state folder of the test's own all the same, home, <dir>/claude-self-tools,
 * where LOCALAPPDATA (Windows) and XDG_STATE_HOME (elsewhere) put it. env is what launch lays over the
 * run's environment (SELF_SECRET_HOME undefined: left out).
 */
export function ownState(dir) {
  return {
    home: join(dir, "claude-self-tools"),
    env: { SELF_SECRET_HOME: undefined, LOCALAPPDATA: dir, XDG_STATE_HOME: dir },
  };
}

/**
 * base with over laid on it. On Windows a name matches in any case, so a name of base that over
 * spells another way is dropped first, and the child never gets two of one variable.
 */
export function laidOver(base, over) {
  const names = new Set(Object.keys(over).map((k) => (process.platform === "win32" ? k.toUpperCase() : k)));
  const kept = Object.entries(base).filter(
    ([k]) => !names.has(process.platform === "win32" ? k.toUpperCase() : k),
  );
  return { ...Object.fromEntries(kept), ...over };
}

/** The addresses the stand-in opener was given under that environment (withOpener), in order. */
export function openedUnder(env) {
  const file = env?.SECRET_PASTE_TEST_OPENED;
  if (!file || !existsSync(file)) return [];
  // Whole lines alone: a line still being written is read the next time.
  return readFileSync(file, "utf8").split("\n").slice(0, -1).filter(Boolean);
}

/**
 * This process's environment less what would route a check's request elsewhere (check.mjs,
 * routingSetting): a proxy or trust setting of the machine the tests run on, which secret-run would
 * refuse a check for. A test that means one sets it itself.
 */
export const inherited = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(([k, v]) => routingSetting({ [k]: v }) === null),
  );

/**
 * Run a script as a child with the stand-in opener as its browser
 * (withOpener) and the state folder the given home (or the test process's
 * own), collecting what it prints. secret-run (SECRET_RUN) runs with root
 * as its trust root, or an empty one of the test process's own (rootedCli).
 * formUrl() resolves with the form's address once the opener has been given
 * it.
 */
export function launch(script, args, { env = {}, home, root } = {}) {
  const own = home ?? ownHome();
  const all = withOpener(laidOver({ ...inherited(), SELF_SECRET_HOME: own }, env));
  // A test that names these itself keeps its own.
  for (const name of ["SECRET_PASTE_NO_BROWSER", "SECRET_PASTE_OPENER"])
    if (Object.hasOwn(env, name)) all[name] = env[name];
  const started = script === SECRET_RUN ? rootedCli(root ?? defaultRoot()) : script;
  return watch(
    spawn(process.execPath, [started, ...args], {
      env: all,
      stdio: ["ignore", "pipe", "pipe"],
    }),
    all,
  );
}

/** The children a test file started and that haven't ended: one a failed test leaves (its form open, say) ends with the file. */
const running = new Set();
after(() => {
  for (const child of running) child.kill();
});

/**
 * Collects what a child prints; waitFor reads it as it comes. env, the
 * environment it was started with (withOpener), is where formUrl() and
 * formUrls() find the addresses the stand-in opener was given.
 */
export function watch(child, env = null) {
  running.add(child);
  child.once("close", () => running.delete(child));
  let stdout = "";
  let stderr = "";
  const watchers = new Set();
  const notify = () => {
    for (const w of watchers) w();
  };
  child.stdout.on("data", (c) => {
    stdout += c.toString("utf8");
    notify();
  });
  child.stderr.on("data", (c) => {
    stderr += c.toString("utf8");
    notify();
  });
  const done = new Promise((resolve) => {
    child.on("close", (code) => {
      notify();
      resolve({ code, stdout, stderr });
    });
  });
  return {
    child,
    done,
    get stdout() {
      return stdout;
    },
    get stderr() {
      return stderr;
    },
    /** Resolves when the output matches, rejects when the child ends first. */
    waitFor(re, ms = 15000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          watchers.delete(look);
          reject(
            new Error(`timed out waiting for ${re}:\n${stdout}\n${stderr}`),
          );
        }, ms);
        const look = () => {
          const m = re.exec(stdout + stderr);
          if (m) {
            clearTimeout(timer);
            watchers.delete(look);
            resolve(m);
          } else if (child.exitCode !== null) {
            clearTimeout(timer);
            watchers.delete(look);
            reject(new Error(`ended before ${re}:\n${stdout}\n${stderr}`));
          }
        };
        watchers.add(look);
        look();
      });
    },
    /** Every address the stand-in opener was given for this child (and any run inside its command), in order. */
    formUrls() {
      return openedUnder(env);
    },
    /**
     * Resolves with the first address the stand-in opener was given, once it
     * has been; rejects when the child ends first, or none comes within ms.
     */
    formUrl(ms = 15000) {
      if (!env?.SECRET_PASTE_TEST_OPENED)
        return Promise.reject(new Error("started without the stand-in opener (withOpener)"));
      const deadline = Date.now() + ms;
      let endedAt = null;
      return new Promise((resolve, reject) => {
        const look = () => {
          const [first] = openedUnder(env);
          if (first) return resolve(first);
          // The opener runs detached, so a child may end before it has written: it is given 2 s.
          if (child.exitCode !== null || child.signalCode !== null) endedAt ??= Date.now();
          if (endedAt !== null && Date.now() - endedAt > 2000)
            return reject(new Error(`ended before a form opened:\n${stdout}\n${stderr}`));
          if (Date.now() > deadline)
            return reject(new Error(`no form opened:\n${stdout}\n${stderr}`));
          setTimeout(look, 25);
        };
        look();
      });
    },
  };
}

/**
 * What the tests' browser keeps for each address it opened, by its nonce:
 * the form's origin, the cookie the nonce was traded for, the page its
 * window shows now (shown: { status, body }), and the tokens of the form it
 * shows ({ t, c }; t is the next submit's once the page's script has been
 * handed one).
 */
const jar = new Map();

/** The tokens a drawn form carries, { t, c }, or null for a page that holds none. */
export function tokensIn(html) {
  const t = /<input type=hidden name=t value="([^"]*)">/.exec(html)?.[1];
  const c = /<input type=hidden name=c value="([^"]*)">/.exec(html)?.[1];
  return t && c ? { t, c } : null;
}

/** What the browser keeps for that address: by its nonce, or for an address with none, the last form opened at its origin. */
function keptFor(url) {
  const u = new URL(url);
  const n = u.searchParams.get("n");
  return n !== null
    ? jar.get(n)
    : [...jar.values()].reverse().find((k) => k.origin === u.origin);
}

/** The window now shows this page, and the form's tokens when it is the form. */
function shows(kept, status, body) {
  kept.shown = { status, body };
  kept.tokens = tokensIn(body);
}

/**
 * Resolves a name as a browser does for the form: one under .localhost to
 * this machine (127.0.0.1), any other as the system resolves it. node:http's
 * lookup, so a test reaches the form by its own name and sends that Host.
 */
export function loopback(hostname, options, callback) {
  if (!hostname.endsWith(".localhost")) return systemLookup(hostname, options, callback);
  if (options?.all) return callback(null, [{ address: "127.0.0.1", family: 4 }]);
  return callback(null, "127.0.0.1", 4);
}

/**
 * One request by node:http, reaching a .localhost name as a browser does
 * (loopback), answered as fetch answers: a Response, its redirects never
 * followed. init takes method, headers and a URLSearchParams body. Rejects
 * when nothing answers at the address.
 */
function fetchHere(url, { method = "GET", headers = {}, body } = {}) {
  const u = new URL(url);
  const data = body === undefined ? null : String(body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: u.hostname,
        port: u.port,
        path: `${u.pathname}${u.search}`,
        method,
        lookup: loopback,
        headers: {
          ...(data === null
            ? {}
            : {
                "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                "Content-Length": Buffer.byteLength(data),
              }),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("error", reject);
        res.on("end", () => {
          const all = new Headers();
          for (let i = 0; i < res.rawHeaders.length; i += 2) all.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
          const noBody = [204, 205, 304].includes(res.statusCode);
          resolve(new Response(noBody ? null : Buffer.concat(chunks), { status: res.statusCode, headers: all }));
        });
      },
    );
    req.on("error", reject);
    req.end(data ?? undefined);
  });
}

/**
 * A request as the person's browser makes it. The first request for an
 * address the form handed out (`/?n=<nonce>`) opens it, trading the nonce
 * for the form's cookie and following the redirect to the form, as a
 * browser's first visit does; when that is refused, a GET answers the
 * refusal. After that the address stands for the form the browser was sent
 * to: the same path with no nonce, carrying the cookie. An address with no
 * nonce carries the cookie of the last form opened at its origin, if any.
 * Its own answer's redirects are not followed. A GET that draws the form
 * leaves the window showing it, tokens and all. raw() is the client with no
 * cookies at all.
 */
export async function browse(url, init = {}) {
  const u = new URL(url);
  const n = u.searchParams.get("n");
  if (n !== null && !jar.has(n)) {
    const opened = await fetchHere(`${u.origin}/?n=${encodeURIComponent(n)}`);
    const set = opened.headers.getSetCookie()[0];
    if (opened.status !== 303 || !set) {
      if ((init.method ?? "GET") === "GET") return opened;
      await opened.arrayBuffer();
      return fetchHere(u, init);
    }
    await opened.arrayBuffer();
    jar.set(n, { origin: u.origin, cookie: set.split(";")[0], shown: null, tokens: null });
  }
  const kept = keptFor(url);
  u.searchParams.delete("n");
  const res = await fetchHere(u, {
    ...init,
    headers: { ...(kept ? { cookie: kept.cookie } : {}), ...(init.headers ?? {}) },
  });
  if (kept && (init.method ?? "GET") === "GET" && u.pathname === "/" && res.status === 200)
    shows(kept, res.status, await res.clone().text());
  return res;
}

/**
 * What the browser keeps for that address (or its Cancel's), once its window
 * has drawn the form at "/" (browse), as opening the address does.
 */
async function opened(url) {
  if (!keptFor(url)?.shown) {
    const form = new URL(url);
    form.pathname = "/";
    await (await browse(form.href)).arrayBuffer();
  }
  return keptFor(url);
}

/**
 * Posts form fields the way the browser does, without following a redirect:
 * the form its window shows, both its tokens in it (fields can name their
 * own). An answer with a page leaves the window showing it.
 */
export async function post(url, fields) {
  const kept = await opened(url);
  const res = await browse(url, {
    method: "POST",
    body: new URLSearchParams({ ...(kept?.tokens ?? {}), ...fields }),
  });
  const body = await res.text();
  if (kept && body) shows(kept, res.status, body);
  return {
    status: res.status,
    location: res.headers.get("location"),
    body,
  };
}

/**
 * Posts form fields the way the page's script does: by fetch, as the
 * browser that opened the form, asking for the JSON answer, with the token
 * for its path (t for "/", the next one a refusal handed out; c for
 * "/cancel"; fields can name their own). Resolves { status, headers, text,
 * answer, token }: answer the parsed JSON without its token, or null; token
 * the next submit's, when the answer gave one. Rejects when nothing answers
 * at the address.
 */
export async function scriptPost(url, fields) {
  const kept = await opened(url);
  const cancel = new URL(url).pathname === "/cancel";
  const tokens = kept?.tokens;
  const own = tokens ? (cancel ? { c: tokens.c } : { t: tokens.t }) : {};
  const res = await browse(url, {
    method: "POST",
    body: new URLSearchParams({ ...own, ...fields }),
    headers: { accept: "application/json" },
  });
  const text = await res.text();
  let answer = null;
  let token = null;
  try {
    ({ token = null, ...answer } = JSON.parse(text));
  } catch {
    // Not JSON: a bare refusal, as any request gets.
    answer = null;
  }
  if (tokens && typeof token === "string") tokens.t = token;
  return { status: res.status, headers: res.headers, text, answer, token };
}

/**
 * One request with exactly the headers given (Host, Origin and
 * Sec-Fetch-Site included), as a browser or another page would send it. A
 * name under .localhost reaches this machine (loopback).
 */
export function raw(url, { method = "GET", headers = {}, fields } = {}) {
  const u = new URL(url);
  const body = fields ? new URLSearchParams(fields).toString() : "";
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: u.hostname,
        port: u.port,
        path: `${u.pathname}${u.search}`,
        method,
        lookup: loopback,
        headers: {
          ...(fields
            ? {
                "Content-Type": "application/x-www-form-urlencoded",
                "Content-Length": Buffer.byteLength(body),
              }
            : {}),
          ...headers,
        },
      },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, body: text }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/**
 * The page the person's browser shows for that address: once its window
 * shows one (the form drawn, or what a POST of it answered), that; else
 * what a GET of it answers (browse), as text.
 */
export async function page(url) {
  const kept = keptFor(url);
  if (kept?.shown) return { ...kept.shown };
  const res = await browse(url);
  return { status: res.status, body: await res.text() };
}

/** The cancel button's address for a form URL. */
export function cancelUrl(formUrl) {
  const u = new URL(formUrl);
  return `${u.origin}/cancel${u.search}`;
}

/** The stand-in profile: checked by the stand-in at checkUrl, with extra laid over it. */
export const standInProfile = (checkUrl, extra = {}) => ({
  title: "Stand-in key",
  envVar: "STAND_IN_KEY",
  prompt: "Paste the stand-in key.",
  check: {
    type: "http",
    url: checkUrl,
    headers: { Authorization: "Bearer {value}" },
    expectStatus: [200],
    reached: "project {project.name} ({project.id})",
  },
  redact: ["napi_[A-Za-z0-9]+", "postgres(ql)?://\\S+"],
  ...extra,
});

/** A profiles file with one profile checked by the stand-in. */
export function profilesFile(
  dir,
  checkUrl,
  extra = {},
  name = "profiles.json",
) {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify({ "stand-in": standInProfile(checkUrl, extra) }), {
    mode: 0o600,
  });
  return path;
}
