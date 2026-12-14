// A pasted value is tried before any command sees it.
//
// A check is an HTTP request made here, in this process, with fetch, or a
// command that reads the value on its standard input. It passes or it says,
// in a few words and without the value, why not. An HTTP check that passes
// can say what the key reached, read from the answer ("reached" in the
// profile: a template of dotted paths into its JSON), of which at most
// MAX_BODY is read. A command check that runs out of time is ended with
// every process it started. A check never follows a redirect: a 3xx
// answer fails it, naming the host it pointed to, and the value goes
// nowhere else.
//
// Where an HTTP check may send the value: this machine (LOOPBACK), a
// vendor's API host built in here (VENDOR_HOSTS), or a host the person
// listed (CHECK_HOSTS, in their own profiles file), unless the check is in
// that file itself (profiles.mjs decides which). A host is matched exactly,
// as the URL parser reads the check's address.
//
// A command check's process, and the taskkill that ends one, get the
// caller's environment less the value variables (env.mjs): in a run without
// a hold, secret-run's own environment less them; in a hold, the broker's
// short list (hold.mjs, BROKER_ENV), which holds none of them.

import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { valueVarsOf, withoutValues } from "./env.mjs";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const MAX_BODY = 1024 * 1024;
const MARK = "secret-run-value-placeholder";

/** A line of at most 160 characters, whitespace collapsed. */
const short = (text) => {
  const one = String(text).replace(/\s+/g, " ").trim();
  return one.length > 160 ? `${one.slice(0, 157)}...` : one;
};

/** An error's code, its own or else its cause's, when it is capitals, digits and underscores alone; else "fetch failed". */
const codeOf = (err) =>
  [err?.code, err?.cause?.code].find(
    (code) => typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code),
  ) ?? "fetch failed";

/** The key of the person's own profiles file that lists the check hosts; it fails PROFILE_NAME, so it is never a profile. */
export const CHECK_HOSTS = "$checkHosts";

/**
 * The headers that address a request to another site than its URL's host, or say it came by way of
 * one: a check that isn't from the person's own file may set none of them (an edge that serves many
 * sites could hand the request, the key in it, to the one a Host header names). Compared trimmed and
 * in lower case.
 */
export const ADDRESSING_HEADERS = Object.freeze([
  "host",
  ":authority",
  "forwarded",
  "x-forwarded-host",
  "x-original-host",
  "x-host",
]);

/**
 * The first of the check's headers that is an addressing one (ADDRESSING_HEADERS) or has an empty
 * name, as it is written, or null. Pure.
 */
export function addressingHeader(check) {
  for (const name of Object.keys(check?.headers ?? {})) {
    const key = name.trim().toLowerCase();
    if (!key || ADDRESSING_HEADERS.includes(key)) return name;
  }
  return null;
}

/**
 * The variables that can send a check's request through another machine, or have it trust another's
 * certificate: Node's own proxy (NODE_USE_ENV_PROXY, with HTTP_PROXY, HTTPS_PROXY and ALL_PROXY), what
 * it trusts (NODE_TLS_REJECT_UNAUTHORIZED, NODE_EXTRA_CA_CERTS, SSL_CERT_FILE, SSL_CERT_DIR), and
 * OpenSSL's own configuration (OPENSSL_CONF, OPENSSL_MODULES), which Node reads as it starts and which
 * can load a provider of its own. Names compared without case. NO_PROXY alone sends nothing anywhere.
 */
export const ROUTING_VARIABLES = Object.freeze([
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NODE_USE_ENV_PROXY",
  "NODE_TLS_REJECT_UNAUTHORIZED",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "OPENSSL_CONF",
  "OPENSSL_MODULES",
]);

/** Node's options that do the same from NODE_OPTIONS or the command line: its proxy, and its TLS and OpenSSL settings. */
const ROUTING_OPTION = /(^|\s)--(use-env-proxy|use-openssl-ca|tls-[^\s=]*|openssl-[^\s=]*)(=|\s|$)/;

/**
 * Options as Node reads them: the double quotes NODE_OPTIONS takes a value in, and the backslashes it
 * escapes with there, dropped; and `_` read as `-` in each option's name, as Node reads every option
 * name. Only for matching. Pure.
 */
export const asNodeReadsIt = (text) =>
  String(text)
    .replace(/["\\]/g, "")
    .replace(/--[^\s=]+/g, (name) => name.replaceAll("_", "-"));

/**
 * The first thing in this process's environment (env) or Node's own options (execArgv) that can route
 * a check's request elsewhere (ROUTING_VARIABLES, ROUTING_OPTION, as Node reads an option: asNodeReadsIt),
 * by its name alone, never its value; or null. A variable set to nothing is not set. Pure.
 */
export function routingSetting(env, execArgv = []) {
  for (const [name, value] of Object.entries(env)) {
    if (!value) continue;
    const upper = name.toUpperCase();
    if (ROUTING_VARIABLES.includes(upper)) return name;
    if (upper === "NODE_OPTIONS" && ROUTING_OPTION.test(asNodeReadsIt(value))) return name;
  }
  const option = execArgv.find((a) => ROUTING_OPTION.test(asNodeReadsIt(a)));
  return option === undefined ? null : `Node's option ${asNodeReadsIt(option).split("=")[0]}`;
}

/** A check's URL as the parser reads it, {value} stood in for. Throws when it is no URL. */
const parsedCheckUrl = (url) =>
  new URL(String(url).replaceAll("{value}", MARK));

/**
 * The host of a parsed URL as a check host is written: its name as the
 * parser reads it (lower case, punycode), one trailing dot dropped, and
 * its port when it is not the scheme's default. Pure.
 */
const hostKey = (url) =>
  `${url.hostname.replace(/\.$/, "")}${url.port ? `:${url.port}` : ""}`;

/** The host a check URL sends to, as a check host is written: what the list is matched on and a refusal says. */
export const checkHost = (url) => hostKey(parsedCheckUrl(url));

/** A check URL's host as the parser reads it (punycode as punycode, its port when not the default): what the form names. */
export const urlHost = (url) => parsedCheckUrl(url).host;

/** Whether a check URL addresses this machine: 127.0.0.1, localhost or [::1], at any port. */
export const toThisMachine = (url) =>
  LOOPBACK.has(parsedCheckUrl(url).hostname);

/**
 * Why an entry of the check hosts isn't one, or null when it is: a host
 * name, or one with :port, written as hostKey writes it (lower case,
 * punycode, no trailing dot, no default port), and nothing else. No
 * wildcard: one would let any name under a domain take the key. Pure.
 */
export function hostEntryProblem(entry) {
  if (typeof entry !== "string" || !entry) return "it isn't a host name";
  if (entry.includes("*"))
    return "a wildcard lets any name under it take the key; list each host";
  let url;
  try {
    url = new URL(`https://${entry}/`);
  } catch {
    return "it isn't a host name";
  }
  const bare =
    !url.username &&
    !url.password &&
    url.pathname === "/" &&
    !url.search &&
    !url.hash &&
    /^(?:[a-z0-9-]+\.)*[a-z0-9-]+$|^\[[0-9a-f:.]+\]$/.test(
      url.hostname.replace(/\.$/, ""),
    );
  if (!bare) return "it isn't a host name alone";
  const key = hostKey(url);
  return key === entry ? null : `write it as ${key}`;
}

/**
 * The vendors' API hosts any check may send a value to, built in: each
 * matched exactly, as a check host is (hostKey), at https's default port
 * alone, and never a name under it that isn't listed itself. Frozen: no
 * variable, option or file changes it. The person's own check hosts
 * (CHECK_HOSTS) add to it.
 */
export const VENDOR_HOSTS = Object.freeze([
  "api.github.com", // GitHub's REST API: a token's own account at /user
  "console.neon.tech", // Neon's console, whose /api/v2 is Neon's API
  "ai-gateway.vercel.sh", // Vercel's AI Gateway
  "api.vercel.com", // Vercel's REST API
  "api.linear.app", // Linear's GraphQL API
  "api.cloudflare.com", // Cloudflare's API, under /client/v4
]);

/**
 * The host the check would send the value to when it may not, or null when
 * it may: this machine and a built-in vendor host always may; any other
 * host only when it is one of hosts, exactly. hosts are well-formed
 * (hostEntryProblem). Pure.
 */
export function unlistedHost(url, hosts) {
  if (toThisMachine(url)) return null;
  const host = checkHost(url);
  return VENDOR_HOSTS.includes(host) || hosts.includes(host) ? null : host;
}

/**
 * Throws when a check is malformed, or would send the value in the clear
 * to another machine: an HTTP check is https, or addresses this one, and
 * has {value} only in its path or query, never where a name lookup would
 * carry it to a DNS server.
 */
export function assertCheckable(check) {
  if (check === null) return;
  if (check?.type === "http") {
    let url;
    try {
      url = new URL(String(check.url).replaceAll("{value}", MARK));
    } catch {
      throw new Error(`the check URL ${check.url} is not a URL`);
    }
    if (
      `${url.username}${url.password}${url.host}`.toLowerCase().includes(MARK)
    )
      throw new Error(
        "a check URL takes {value} only in its path or query, never in its host",
      );
    // Before the request is built, which can't take one: said in its own words, the URL never said back.
    if (url.username || url.password)
      throw new Error(
        "its check URL has a user name or password in it; give the address alone",
      );
    if (!(
      url.protocol === "https:" ||
      (url.protocol === "http:" && LOOPBACK.has(url.hostname))
    ))
      throw new Error(
        `a check URL must be https unless it is this machine (${url.origin})`,
      );
    if (check.expectStatus && !check.expectStatus.every(Number.isInteger))
      throw new Error("a check's expectStatus is a list of status codes");
    // Its request is built once with a stand-in for the value, so a method, header or timeout a
    // request can't take is the profile's to fix.
    try {
      new Request(String(check.url).replaceAll("{value}", MARK), {
        method: check.method ?? "GET",
        headers: Object.fromEntries(
          Object.entries(check.headers ?? {}).map(([k, v]) => [
            k,
            String(v).replaceAll("{value}", MARK),
          ]),
        ),
        redirect: "manual",
      });
      AbortSignal.timeout((check.timeoutSeconds ?? 15) * 1000);
    } catch {
      throw new Error(
        "a check's method, header names and values, and timeoutSeconds must be ones a request can take",
      );
    }
    return;
  }
  if (check?.type === "command") {
    const argvOk =
      Array.isArray(check.argv) &&
      check.argv.length > 0 &&
      check.argv.every((a) => typeof a === "string");
    if (!argvOk && typeof check.shell !== "string")
      throw new Error(
        "a command check names its command: argv (a list) or shell (a string)",
      );
    return;
  }
  throw new Error(`a check's type is http or command, not ${check?.type}`);
}

/** The template with each {dotted.path} read from the JSON answer, or null if one is missing. */
function reachedFrom(template, body) {
  let missing = false;
  const text = template.replace(/\{([\w.]+)\}/g, (_, path) => {
    const v = path
      .split(".")
      .reduce((o, k) => (o == null ? undefined : o[k]), body);
    if (v == null || typeof v === "object") missing = true;
    return String(v);
  });
  return missing ? null : text;
}

/** The answer's body as text, or throws once it passes MAX_BODY (and stops reading). */
async function readCapped(res) {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY) {
      await reader.cancel();
      throw new Error(`an answer longer than ${MAX_BODY} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Ends a process and every process it started; env is what a Windows taskkill gets. */
function killTree(child, env) {
  if (process.platform === "win32") {
    const taskkill = join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "taskkill.exe",
    );
    spawnSync(taskkill, ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
      env,
    });
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL"); // its process group (detached below)
  } catch {
    // The group is already gone; so is the check.
  }
}

/**
 * What a check says of a redirect: the host that answered, the status, and the host its Location
 * points to (a relative one is at the same host), never its path or query; or that it gave none.
 */
export function redirectReason(host, res, url) {
  const location = res.headers.get("location");
  let to = null;
  if (location !== null && URL.canParse(location, url))
    to = new URL(location, url).host || null;
  const where = to ? `sending the check on to ${to}` : "a redirect with no address it names";
  return `${host} answered ${res.status}, ${where}; a check never follows a redirect, so the key was sent nowhere else`;
}

async function httpCheck(check, value) {
  const host = new URL(check.url).host;
  const url = check.url.replaceAll("{value}", encodeURIComponent(value));
  const headers = Object.fromEntries(
    Object.entries(check.headers ?? {}).map(([k, v]) => [
      k,
      String(v).replaceAll("{value}", () => value),
    ]),
  );
  const seconds = check.timeoutSeconds ?? 15;
  let res;
  try {
    // The request is built, then sent. One that can't be built has words of its own (unmade).
    let request;
    let signal;
    try {
      request = new Request(url, {
        method: check.method ?? "GET",
        headers,
        redirect: "manual",
      });
      signal = AbortSignal.timeout(seconds * 1000);
    } catch {
      return {
        ok: false,
        unmade: true,
        reason: `this key couldn't be checked with ${host}; check that it was copied whole, then paste it again`,
      };
    }
    res = await fetch(request, { signal });
  } catch (err) {
    if (err.name === "TimeoutError")
      return {
        ok: false,
        reason: `no answer from ${host} within ${seconds} s; check the connection and the key, then paste it again`,
      };
    return {
      ok: false,
      reason: `couldn't reach ${host} (${codeOf(err)})`,
    };
  }
  // A redirect is never followed (redirect: "manual"), whatever expectStatus says: the check fails,
  // naming where it pointed by its host alone, never its path or query.
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel().catch(() => {});
    return { ok: false, reason: redirectReason(host, res, url) };
  }
  let body = null;
  try {
    body = JSON.parse(await readCapped(res));
  } catch {
    // An answer that is not JSON, or longer than MAX_BODY, names nothing;
    // the status still decides.
  }
  if (!(check.expectStatus ?? [200]).includes(res.status)) {
    const said =
      typeof body?.message === "string" && body.message
        ? `: ${body.message}`
        : "";
    return {
      ok: false,
      reason: `${host} answered ${res.status} ${res.statusText}${said}`,
    };
  }
  return {
    ok: true,
    reached: check.reached ? reachedFrom(check.reached, body) : null,
  };
}

function commandCheck(check, value, env) {
  return new Promise((resolve) => {
    const seconds = check.timeoutSeconds ?? 30;
    const options = {
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      // Elsewhere a group of its own, so that the group can be ended whole.
      detached: process.platform !== "win32",
    };
    const child = check.argv
      ? spawn(check.argv[0], check.argv.slice(1), options)
      : spawn(check.shell, { ...options, shell: true });
    let out = "";
    let err = "";
    let late = false;
    let lost = null;
    const timer = setTimeout(() => {
      late = true;
      if (child.pid) killTree(child, env);
    }, seconds * 1000);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        reason: `the check command couldn't start (${e.code ?? e.message})`,
      });
    });
    // Of a check that never started, a stream's error adds nothing: its own, above, is its answer.
    // One that did start has lost its output: it is ended as one out of time is, and has failed.
    const lose = (e) => {
      if (child.pid === undefined) return;
      lost ??= e.code ?? e.message;
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (child.exitCode === null && child.signalCode === null)
        killTree(child, env);
    };
    child.stdout?.on("error", lose);
    child.stderr?.on("error", lose);
    child.stdout?.on("data", (c) => (out += c));
    child.stderr?.on("data", (c) => (err += c));
    child.on("close", (code) => {
      clearTimeout(timer);
      const said = (s) =>
        s
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
      if (code === 0 && !late && lost === null)
        return resolve({ ok: true, reached: said(out)[0] ?? null });
      const last = said(err).at(-1);
      resolve({
        ok: false,
        reason: late
          ? `the check command did not finish within ${seconds} s`
          : lost !== null
            ? `the check command's output couldn't be read (${lost})`
            : `the check command exited ${code}${last ? `: ${last}` : ""}`,
      });
    });
    // A check that exits without reading its input closes the pipe early;
    // its exit code is the answer.
    child.stdin?.on("error", () => {});
    child.stdin?.end(value);
  });
}

/**
 * Tries the value. Resolves { ok: true, reached } or { ok: false, reason },
 * with unmade: true too when its request couldn't be built, and never
 * rejects; what it says is scrubbed. valueVars is the run's value
 * variables (env.mjs, valueVarsOf), which a command check's process doesn't
 * get; without it, those this process's environment alone names.
 */
export async function runCheck(
  check,
  value,
  scrub,
  { valueVars = valueVarsOf(process.env) } = {},
) {
  if (!check) return { ok: true, reached: null };
  const result =
    check.type === "http"
      ? await httpCheck(check, value)
      : await commandCheck(
          check,
          value,
          withoutValues(process.env, valueVars),
        );
  return {
    ok: result.ok,
    reason: result.reason ? short(scrub(result.reason)) : undefined,
    reached: result.reached ? short(scrub(result.reached)) : null,
    ...(result.unmade ? { unmade: true } : {}),
  };
}
