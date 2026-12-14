// Where a pasted value may go. The trust root (where.mjs) is the account's own, and no variable moves
// it; the person's own profiles file is in it, and so are the check hosts (CHECK_HOSTS). A check from
// any other place (generic's --check-url, a --profiles file, a folder SELF_SECRET_HOME names) goes only
// to this machine, a built-in vendor host (VENDOR_HOSTS) or a host on that list, matched exactly as the
// URL parser reads it, and a command check runs only from the person's own file. A check never follows a redirect. The form says, before
// the paste, every place the value goes, as text that can't pass for the form's own words.
//
// The trust root of each run here is a folder of the test's own, given through where.mjs's
// useTrustRoot alone: in this process, and in a child through the testkit's rootedCli. Every host is
// made up, under example.invalid, but the vendors' own names the built-in list is held to; none is
// ever asked.
//
//   node --test plugins/self-secret/tools/secret-run/check-hosts.test.mjs

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { userInfo } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { CHECK_HOSTS, VENDOR_HOSTS, checkHost, hostEntryProblem, runCheck, unlistedHost } from "./check.mjs";
import {
  FORM_POLICY,
  SHOWN_LENGTH,
  captureSecret,
  htmlEscape,
  routesOf,
  shownText,
  wordsShown,
} from "./form.mjs";
import { UsageError, profilesSource, resolveProfile } from "./profiles.mjs";
import {
  SECRET_RUN,
  browse,
  cancelUrl,
  launch,
  ownRoot,
  ownState,
  post,
  scratch,
} from "./testkit.mjs";
import { ownProfilesPath, trustRoot, trustRootOf, useTrustRoot } from "./where.mjs";

const ch = String.fromCharCode;
/** A made-up value, built here, at run time. */
const VALUE = `made-up-hosts-${randomBytes(6).toString("hex")}+/=x`;
/** A name that looks like apple.example.invalid, its first letter Cyrillic, built by number. */
const LOOKALIKE = `${ch(0x430)}pple.example.invalid`;
/** An IDN under example.invalid, built by number, and how the URL parser writes it. */
const IDN = `b${ch(0xfc)}cher.example.invalid`;
const IDN_ASCII = "xn--bcher-kva.example.invalid";

let tmp;
/** The trust root with a list. */
let listed;
/** The trust root whose own file has no list. */
let unlisted;
/** A --profiles file, and one with a list of its own. */
let fromFile;
let listing;
/** A folder SELF_SECRET_HOME names, with a profiles file and a list of its own. */
let moved;
/** An empty --profiles file. */
let empty;
/** A --profiles file whose check goes to a built-in vendor host. */
let vendorFile;

before(() => {
  tmp = scratch();
  listed = ownRoot(
    join(tmp.dir, "listed"),
    {
      "own-unlisted": {
        envVar: "OWN_UNLISTED_KEY",
        prompt: "Paste it.",
        check: { type: "http", url: "https://unlisted.example.invalid/me" },
      },
      "own-command": {
        envVar: "OWN_COMMAND_KEY",
        prompt: "Paste it.",
        check: { type: "command", argv: [process.execPath, "-e", ""] },
      },
    },
    ["listed.example.invalid", "ported.example.invalid:8443", "apple.example.invalid"],
  );
  unlisted = ownRoot(join(tmp.dir, "unlisted"), {});
  fromFile = tmp.file(
    "from-file.json",
    JSON.stringify({
      "from-file": { envVar: "FROM_FILE_KEY", prompt: "Paste it.", check: { type: "http", url: "https://unlisted.example.invalid/me" } },
      "file-command": { envVar: "FILE_COMMAND_KEY", prompt: "Paste it.", check: { type: "command", argv: [process.execPath, "-e", ""] } },
      "file-local": { envVar: "FILE_LOCAL_KEY", prompt: "Paste it.", check: { type: "http", url: "http://127.0.0.1:9/me" } },
    }),
  );
  listing = tmp.file(
    "listing.json",
    JSON.stringify({
      [CHECK_HOSTS]: ["inside.example.invalid"],
      inside: { envVar: "INSIDE_KEY", prompt: "Paste it.", check: { type: "http", url: "https://inside.example.invalid/me" } },
    }),
  );
  moved = join(tmp.dir, "moved");
  mkdirSync(moved, { mode: 0o700 });
  writeFileSync(
    join(moved, "secret-profiles.json"),
    JSON.stringify({
      [CHECK_HOSTS]: ["moved.example.invalid"],
      moved: { envVar: "MOVED_KEY", prompt: "Paste it.", check: { type: "http", url: "https://moved.example.invalid/me" } },
      "moved-command": { envVar: "MOVED_COMMAND_KEY", prompt: "Paste it.", check: { type: "command", argv: [process.execPath, "-e", ""] } },
    }),
    { mode: 0o600 },
  );
  empty = tmp.file("empty.json", "{}");
  vendorFile = tmp.file(
    "to-vendor.json",
    JSON.stringify({
      "to-vendor": { envVar: "TO_VENDOR_KEY", prompt: "Paste it.", check: { type: "http", url: "https://api.vercel.com/v2/user" } },
    }),
  );
});

after(() => {
  useTrustRoot(undefined);
  tmp.cleanup();
});

/** Runs fn with these variables set (undefined: not there), then puts them back as they were. */
function withEnv(set, fn) {
  const saved = Object.fromEntries(Object.keys(set).map((k) => [k, process.env[k]]));
  const put = (values) => {
    for (const [k, v] of Object.entries(values))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  };
  put(set);
  try {
    return fn();
  } finally {
    put(saved);
  }
}

/** Runs fn with this trust root, and no SELF_SECRET_HOME, unless the row gives its own. */
const rooted = (root, fn, env = {}) => () => {
  useTrustRoot(root);
  return withEnv({ SELF_SECRET_HOME: undefined, ...env }, fn);
};

/** What a profile's resolving comes to: allowed, or the refusal in short. */
function outcome(run) {
  try {
    run();
    return "allowed";
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    const host = /check goes to (\S+), which isn't this machine, a built-in vendor host or a host on your list/.exec(err.message)?.[1];
    if (host) return `refused: ${host}`;
    if (/must be https unless it is this machine/.test(err.message)) return "refused: not https";
    if (/its check is a command, which runs only from your own/.test(err.message)) return "refused: a command";
    return `refused: ${err.message}`;
  }
}

/** generic with this --check-url. */
const generic = (url, file) => () => resolveProfile("generic", { prompt: "Paste it.", "check-url": url }, file);

test("the trust root under an account's home folder, on each platform; none for a home folder that isn't absolute", () => {
  const rows = [
    ["Windows", "win32", "C:\\Users\\u", "C:\\Users\\u\\AppData\\Local\\claude-self-tools"],
    ["Windows, a home folder on a share", "win32", "\\\\server\\homes\\u", "\\\\server\\homes\\u\\AppData\\Local\\claude-self-tools"],
    ["Windows, a path with no drive", "win32", "\\Users\\u", null],
    ["Windows, a relative path", "win32", "Users\\u", null],
    ["Linux", "linux", "/home/u", "/home/u/.local/state/claude-self-tools"],
    ["macOS", "darwin", "/Users/u", "/Users/u/.local/state/claude-self-tools"],
    ["elsewhere, a Windows path, which is relative there", "linux", "C:\\Users\\u", null],
    ["elsewhere, the root alone", "linux", "/", null],
    ["elsewhere, empty", "linux", "", null],
    ["none", "linux", undefined, null],
  ];
  assert.deepEqual(
    rows.map(([what, platform, home]) => [what, trustRootOf(platform, home)]),
    rows.map(([what, , , want]) => [what, want]),
  );
});

test("with the real trust root, no variable moves it: SELF_SECRET_HOME, LOCALAPPDATA, APPDATA, USERPROFILE, XDG_STATE_HOME, HOME and kin are ignored", () => {
  useTrustRoot(undefined);
  let account = null;
  try {
    account = trustRootOf(process.platform, userInfo().homedir);
  } catch {
    // An account with no home folder the system will say: no root at all.
  }
  const names = ["SELF_SECRET_HOME", "LOCALAPPDATA", "APPDATA", "USERPROFILE", "XDG_STATE_HOME", "HOME", "HOMEDRIVE", "HOMEPATH"];
  const elsewhere = join(tmp.dir, "elsewhere");
  const seen = withEnv(
    Object.fromEntries(names.map((n) => [n, join(elsewhere, n.toLowerCase())])),
    () => ({
      root: trustRoot(),
      own: ownProfilesPath(),
      underElsewhere: String(trustRoot()).startsWith(elsewhere),
    }),
  );
  assert.deepEqual(seen, {
    root: account,
    own: account === null ? null : join(account, "secret-profiles.json"),
    underElsewhere: false,
  });
  // And with none of them set at all, the same.
  assert.equal(withEnv(Object.fromEntries(names.map((n) => [n, undefined])), () => trustRoot()), account);
});

test("the profiles file a run reads: --profiles, else a folder SELF_SECRET_HOME names, else the person's own; only the last is theirs", () => {
  const root = join(tmp.dir, "a-root");
  useTrustRoot(root);
  const state = join(tmp.dir, "a-state");
  const rows = [
    ["--profiles", () => profilesSource("named.json", {}), { path: "named.json", folder: null, own: false }],
    ["--profiles, SELF_SECRET_HOME set", () => profilesSource("named.json", { SELF_SECRET_HOME: state }), { path: "named.json", folder: null, own: false }],
    ["SELF_SECRET_HOME", () => profilesSource(undefined, { SELF_SECRET_HOME: state }), { path: join(state, "secret-profiles.json"), folder: state, own: false }],
    ["neither: the trust root's", () => profilesSource(undefined, {}), { path: join(root, "secret-profiles.json"), folder: root, own: true }],
    ["neither, LOCALAPPDATA and XDG_STATE_HOME set: still the trust root's", () => profilesSource(undefined, { LOCALAPPDATA: state, XDG_STATE_HOME: state }), { path: join(root, "secret-profiles.json"), folder: root, own: true }],
  ];
  assert.deepEqual(
    rows.map(([what, run]) => [what, run()]),
    rows.map(([what, , want]) => [what, want]),
  );
  useTrustRoot(null);
  assert.throws(() => profilesSource(undefined, {}), /your account's home folder couldn't be read, so there is no profiles file of your own; name one with --profiles <file>/);
  useTrustRoot(undefined);
});

test("a check host is a host name, or one with its port, as the URL parser writes it, and nothing else", () => {
  const rows = [
    ["listed.example.invalid", null],
    ["ported.example.invalid:8443", null],
    [IDN_ASCII, null],
    ["192.0.2.1", null],
    ["[::1]", null],
    ["Listed.Example.Invalid", "write it as listed.example.invalid"],
    ["listed.example.invalid.", "write it as listed.example.invalid"],
    ["listed.example.invalid:443", "write it as listed.example.invalid"],
    [IDN, `write it as ${IDN_ASCII}`],
    ["*.example.invalid", "a wildcard lets any name under it take the key; list each host"],
    ["listed*.example.invalid", "a wildcard lets any name under it take the key; list each host"],
    ["listed.example.invalid/path", "it isn't a host name alone"],
    [`user${"@"}listed.example.invalid`, "it isn't a host name alone"],
    ["listed.example.invalid?x", "it isn't a host name alone"],
    ["https://listed.example.invalid", "it isn't a host name alone"],
    ["two words", "it isn't a host name"],
    ["", "it isn't a host name"],
    [5, "it isn't a host name"],
    [null, "it isn't a host name"],
  ];
  assert.deepEqual(
    rows.map(([entry]) => [entry, hostEntryProblem(entry)]),
    rows.map(([entry, want]) => [entry, want]),
  );
  // The host a check URL is matched on: lower case, punycode, one trailing dot dropped, the default port dropped.
  const hosts = [
    ["https://LISTED.example.invalid./x?y", "listed.example.invalid"],
    ["https://listed.example.invalid:443/", "listed.example.invalid"],
    ["https://listed.example.invalid:8443/", "listed.example.invalid:8443"],
    [`https://${IDN}/`, IDN_ASCII],
    [`https://user${"@"}evil.example.invalid/`, "evil.example.invalid"],
  ];
  assert.deepEqual(
    hosts.map(([url]) => [url, checkHost(url)]),
    hosts.map(([url, want]) => [url, want]),
  );
  assert.deepEqual(
    [unlistedHost("http://localhost:1/", []), unlistedHost("https://listed.example.invalid/", ["listed.example.invalid"]), unlistedHost("https://other.example.invalid/", ["listed.example.invalid"])],
    [null, null, "other.example.invalid"],
  );
});

test("a check that isn't from the person's own file goes only to this machine or a host on their list", () => {
  const rows = [
    // Allowed.
    ["a listed host, exactly", rooted(listed, generic("https://listed.example.invalid/check")), "allowed"],
    ["a listed host in capitals", rooted(listed, generic("https://LISTED.Example.Invalid/check")), "allowed"],
    ["a listed host with a trailing dot", rooted(listed, generic("https://listed.example.invalid./check")), "allowed"],
    ["a listed host at the default port, named", rooted(listed, generic("https://listed.example.invalid:443/check")), "allowed"],
    ["a host listed with its port, at that port", rooted(listed, generic("https://ported.example.invalid:8443/check")), "allowed"],
    ["127.0.0.1 over http, at a port", rooted(listed, generic("http://127.0.0.1:9/check")), "allowed"],
    ["localhost", rooted(listed, generic("https://localhost/check")), "allowed"],
    ["localhost over http, at a port", rooted(listed, generic("http://localhost:9/check")), "allowed"],
    ["[::1]", rooted(listed, generic("http://[::1]:9/check")), "allowed"],
    ["this machine from a --profiles file", rooted(listed, () => resolveProfile("file-local", {}, fromFile)), "allowed"],
    ["a profile of the person's own file, its host unlisted", rooted(listed, () => resolveProfile("own-unlisted")), "allowed"],
    // Refused.
    ["an unlisted host", rooted(listed, generic("https://unlisted.example.invalid/check")), "refused: unlisted.example.invalid"],
    ["a listed name as the user name", rooted(listed, generic(`https://listed.example.invalid${"@"}evil.example.invalid/`)), "refused: evil.example.invalid"],
    ["a listed name in the query", rooted(listed, generic("https://evil.example.invalid/?listed.example.invalid")), "refused: evil.example.invalid"],
    ["a listed name under another", rooted(listed, generic("https://listed.example.invalid.evil.example.invalid/")), "refused: listed.example.invalid.evil.example.invalid"],
    ["a listed name inside another", rooted(listed, generic("https://evillisted.example.invalid/")), "refused: evillisted.example.invalid"],
    ["a listed host at another port", rooted(listed, generic("https://listed.example.invalid:8443/")), "refused: listed.example.invalid:8443"],
    ["a host listed with its port, at the default one", rooted(listed, generic("https://ported.example.invalid/")), "refused: ported.example.invalid"],
    ["localhost under another name", rooted(listed, generic("https://localhost.evil.example.invalid/")), "refused: localhost.evil.example.invalid"],
    ["127.0.0.1 inside a name", rooted(listed, generic("https://127.0.0.1.nip.io/")), "refused: 127.0.0.1.nip.io"],
    ["a name that looks like a listed one", rooted(listed, generic(`https://${LOOKALIKE}/`)), "refused: xn--pple-43d.example.invalid"],
    ["http to another machine", rooted(listed, generic("http://listed.example.invalid/")), "refused: not https"],
    ["a --profiles file's check, its host unlisted", rooted(listed, () => resolveProfile("from-file", {}, fromFile)), "refused: unlisted.example.invalid"],
    ["a list in a --profiles file, which is never read", rooted(listed, () => resolveProfile("inside", {}, listing)), "refused: inside.example.invalid"],
    ["a moved state folder's profile, and its list, never read", rooted(listed, () => resolveProfile("moved"), { SELF_SECRET_HOME: moved }), "refused: moved.example.invalid"],
    ["the person's own file with no list", rooted(unlisted, generic("https://listed.example.invalid/")), "refused: listed.example.invalid"],
    ["no trust root at all", rooted(null, generic("https://listed.example.invalid/", empty)), "refused: listed.example.invalid"],
  ];
  // Every row in one compare, so that a run shows each that differs.
  assert.deepEqual(
    rows.map(([what, run]) => [what, outcome(run)]),
    rows.map(([what, , want]) => [what, want]),
  );
  useTrustRoot(undefined);
});

test("the built-in vendor hosts: exactly these, frozen; each passes as it is, beside the person's list or with none; nothing that only looks like one", () => {
  // Every host by name, so that a change to the list shows in review.
  assert.deepEqual(
    { hosts: [...VENDOR_HOSTS], frozen: Object.isFrozen(VENDOR_HOSTS) },
    {
      hosts: ["api.github.com", "console.neon.tech", "ai-gateway.vercel.sh", "api.vercel.com", "api.linear.app", "api.cloudflare.com"],
      frozen: true,
    },
  );
  /** api.github.com with a Ukrainian i in its second label, built by number. */
  const idn = `https://api.g${ch(0x456)}thub.com/user`;
  const rows = [
    ...VENDOR_HOSTS.map((host) => [`${host}, and no list`, rooted(unlisted, generic(`https://${host}/x`)), "allowed"]),
    ...VENDOR_HOSTS.map((host) => [`${host}, and no trust root at all`, rooted(null, generic(`https://${host}/x`, empty)), "allowed"]),
    ["a built-in host beside the person's list", rooted(listed, generic("https://api.github.com/user")), "allowed"],
    ["a listed host beside the built-in ones", rooted(listed, generic("https://listed.example.invalid/")), "allowed"],
    ["a built-in host in capitals, with a trailing dot", rooted(unlisted, generic("https://API.GitHub.com./user")), "allowed"],
    ["a built-in host at the default port, named", rooted(unlisted, generic("https://api.github.com:443/user")), "allowed"],
    ["a --profiles file's check to a built-in host", rooted(unlisted, () => resolveProfile("to-vendor", {}, vendorFile)), "allowed"],
    ["a built-in name under another", rooted(unlisted, generic("https://api.github.com.example.invalid/user")), "refused: api.github.com.example.invalid"],
    ["a hyphen for its dot", rooted(unlisted, generic("https://api-github.com/user")), "refused: api-github.com"],
    ["without its dot", rooted(unlisted, generic("https://apigithub.com/user")), "refused: apigithub.com"],
    ["a look-alike IDN", rooted(unlisted, generic(idn)), `refused: ${new URL(idn).hostname}`],
    ["another host of the vendor's", rooted(unlisted, generic("https://uploads.github.com/x")), "refused: uploads.github.com"],
    ["a host under the vendor's domain", rooted(unlisted, generic("https://ep-x.us-east-2.aws.neon.tech/x")), "refused: ep-x.us-east-2.aws.neon.tech"],
    ["a name under a built-in host", rooted(unlisted, generic("https://x.ai-gateway.vercel.sh/x")), "refused: x.ai-gateway.vercel.sh"],
    ["a built-in host at another port", rooted(unlisted, generic("https://api.github.com:8443/user")), "refused: api.github.com:8443"],
    ["a built-in host over http", rooted(unlisted, generic("http://api.github.com/user")), "refused: not https"],
  ];
  assert.deepEqual(
    rows.map(([what, run]) => [what, outcome(run)]),
    rows.map(([what, , want]) => [what, want]),
  );
  assert.match(new URL(idn).hostname, /^api\.xn--/, "the look-alike is read as punycode");
  useTrustRoot(undefined);
});

test("a command check runs only from the person's own file; generic's own --check-cmd stands", () => {
  const rows = [
    ["a command check of the person's own file", rooted(listed, () => resolveProfile("own-command")), "allowed"],
    ["generic's --check-cmd", rooted(listed, () => resolveProfile("generic", { prompt: "x", "check-cmd": "exit 0" })), "allowed"],
    ["a --profiles file's command check", rooted(listed, () => resolveProfile("file-command", {}, fromFile)), "refused: a command"],
    ["a moved state folder's command check", rooted(listed, () => resolveProfile("moved-command"), { SELF_SECRET_HOME: moved }), "refused: a command"],
    ["the person's own file, named with --profiles", rooted(listed, () => resolveProfile("own-command", {}, join(listed, "secret-profiles.json"))), "refused: a command"],
    ["the person's own file, with SELF_SECRET_HOME naming its folder", rooted(listed, () => resolveProfile("own-command"), { SELF_SECRET_HOME: listed }), "refused: a command"],
  ];
  assert.deepEqual(
    rows.map(([what, run]) => [what, outcome(run)]),
    rows.map(([what, , want]) => [what, want]),
  );
  useTrustRoot(undefined);
});

test("the refusals say the routes, name the host alone, and the person's own file", () => {
  const own = join(listed, "secret-profiles.json");
  const said = (run) => {
    try {
      run();
      return "allowed";
    } catch (err) {
      return err.message;
    }
  };
  assert.deepEqual(
    [
      said(rooted(listed, generic(`https://evil.example.invalid:8443/a/path?token=${VALUE}`))),
      said(rooted(listed, () => resolveProfile("file-command", {}, fromFile))),
      said(rooted(null, generic("https://evil.example.invalid/", empty))),
    ],
    [
      `the generic profile's check goes to evil.example.invalid:8443, which isn't this machine, a built-in vendor host or a host on your list: add evil.example.invalid:8443 to the check hosts in your profiles file (${own}), use one of your own profiles, or run with --no-check`,
      `the file-command profile comes from ${fromFile}, not from your own profiles file, and its check is a command, which runs only from your own: put the profile in your own profiles file (${own}), or ask the person to`,
      "the generic profile's check goes to evil.example.invalid, which isn't this machine, a built-in vendor host or a host on your list: add evil.example.invalid to the check hosts in your profiles file (none: your account's home folder couldn't be read, so there is no profiles file of your own), use one of your own profiles, or run with --no-check",
    ],
  );
  useTrustRoot(undefined);
});

test("a list that isn't one of host names is refused whole, naming each entry that isn't and why", () => {
  const bad = ownRoot(join(tmp.dir, "bad-list"), {}, ["Listed.Example.Invalid", "*.example.invalid", "ok.example.invalid", 5]);
  const notList = ownRoot(join(tmp.dir, "not-a-list"), {}, "ok.example.invalid");
  const said = (root) => {
    try {
      rooted(root, generic("https://ok.example.invalid/"))();
      return "allowed";
    } catch (err) {
      return err.message;
    }
  };
  assert.deepEqual(
    [said(bad), said(notList)],
    [
      `the check hosts in ${join(bad, "secret-profiles.json")} ($checkHosts) hold what isn't a host name: "Listed.Example.Invalid" (write it as listed.example.invalid), "*.example.invalid" (a wildcard lets any name under it take the key; list each host), entry 4 (it isn't a host name)`,
      `the check hosts in ${join(notList, "secret-profiles.json")} ($checkHosts) are not a list of host names`,
    ],
  );
  useTrustRoot(undefined);
});

/** A stand-in at 127.0.0.1 that writes down the Authorization of each request it is asked. */
async function standIn(answer) {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.headers.authorization ?? "");
    answer(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    host: `127.0.0.1:${server.address().port}`,
    seen,
    close: () =>
      new Promise((r) => {
        server.close(r);
        server.closeAllConnections();
      }),
  };
}

test("a check never follows a redirect: a 3xx fails it, naming where it pointed by its host alone, and the value reaches only the first host", async () => {
  const now = { code: 302, location: null };
  const first = await standIn((res) => res.writeHead(now.code, now.location === null ? {} : { Location: now.location }).end());
  const other = await standIn((res) => res.writeHead(200, { "Content-Type": "application/json" }).end("{}"));
  try {
    const rows = [];
    for (const code of [301, 302, 303, 307, 308])
      for (const [what, location, to] of [
        ["to another host", `http://${other.host}/landed?next=1`, other.host],
        ["to the same host", `http://${first.host}/again?next=2`, first.host],
        ["to a relative address", "/relative/path?next=3", first.host],
        ["with no Location", null, null],
      ])
        rows.push({ what: `${code} ${what}`, code, location, to });
    const got = [];
    for (const row of rows) {
      now.code = row.code;
      now.location = row.location;
      const r = await runCheck(
        {
          type: "http",
          url: `http://${first.host}/check`,
          headers: { Authorization: "Bearer {value}" },
          // A redirect fails even where the profile lists its status.
          expectStatus: [200, 301, 302, 303, 307, 308],
        },
        VALUE,
        (s) => s,
      );
      got.push([row.what, r.ok, r.reason]);
    }
    const tail = "a check never follows a redirect, so the key was sent nowhere else";
    assert.deepEqual(
      got,
      rows.map(({ what, code, to }) => [
        what,
        false,
        to === null
          ? `${first.host} answered ${code}, a redirect with no address it names; ${tail}`
          : `${first.host} answered ${code}, sending the check on to ${to}; ${tail}`,
      ]),
    );
    assert.deepEqual(
      {
        firstAsked: first.seen.length,
        firstGotTheValue: first.seen.every((h) => h === `Bearer ${VALUE}`),
        otherAsked: other.seen.length,
        pathsSaid: got.filter(([, , reason]) => /landed|again|relative|next=/.test(reason)).map(([what]) => what),
      },
      { firstAsked: rows.length, firstGotTheValue: true, otherAsked: 0, pathsSaid: [] },
    );
  } finally {
    await first.close();
    await other.close();
  }
});

test("the form's words for where the value goes, for every route", () => {
  const rows = [
    [
      "an HTTP check, and the command",
      routesOf({ check: { type: "http", url: "https://api.example.invalid/user?k={value}" }, command: ["gh", "secret", "set", "NAME"] }),
      [
        { words: "It is checked at ", quoted: "api.example.invalid", after: "." },
        { words: "Then it goes to: ", quoted: "gh secret set NAME" },
      ],
    ],
    [
      "an IDN host, as punycode, with its port",
      routesOf({ check: { type: "http", url: `https://${IDN}:8443/` }, command: ["x"] }),
      [
        { words: "It is checked at ", quoted: `${IDN_ASCII}:8443`, after: "." },
        { words: "Then it goes to: ", quoted: "x" },
      ],
    ],
    [
      "a command check, by its words",
      routesOf({ check: { type: "command", argv: ["node", "check.mjs", "a b"] }, command: ["deploy"] }),
      [
        { words: "It is checked by a command on this machine: ", quoted: 'node check.mjs "a b"' },
        { words: "Then it goes to: ", quoted: "deploy" },
      ],
    ],
    [
      "a shell check, as given",
      routesOf({ check: { type: "command", shell: 'gpg --verify "$X"' }, command: ["deploy"] }),
      [
        { words: "It is checked by a command on this machine: ", quoted: 'gpg --verify "$X"' },
        { words: "Then it goes to: ", quoted: "deploy" },
      ],
    ],
    [
      "no check, a hold, and a profile from another file",
      routesOf({ check: null, command: ["deploy", "--now"], heldFor: "60 minutes", from: "/x/p.json" }),
      [
        { words: "It is not checked first." },
        { words: "Then it goes to: ", quoted: "deploy --now" },
        { words: "and to later commands for 60 minutes." },
        { words: "This profile comes from ", quoted: "/x/p.json", after: ", not from your own profiles file." },
      ],
    ],
  ];
  assert.deepEqual(
    rows.map(([what, got]) => [what, got]),
    rows.map(([what, , want]) => [what, want]),
  );
  const words = [
    [["gh", "secret", "set", "NAME"], "gh secret set NAME"],
    [["node", "-e", "console.log(1)"], 'node -e "console.log(1)"'],
    [["a b"], '"a b"'],
    [[""], '""'],
    [['say "hi"'], '"say \\"hi\\""'],
    [["C:\\Program Files\\x.exe"], '"C:\\Program Files\\x.exe"'],
    [["C:\\x\\y.exe", "--flag=1"], "C:\\x\\y.exe --flag=1"],
  ];
  assert.deepEqual(
    words.map(([argv]) => [argv, wordsShown(argv)]),
    words.map(([argv, want]) => [argv, want]),
  );
});

test("text from the command line or a file is shown as text: each character that can't be seen by its number, cut at a fixed length", () => {
  const smile = String.fromCodePoint(0x1f600);
  const rows = [
    ["markup stays text here, and is escaped as it is drawn", "<b>x</b>&", "<b>x</b>&"],
    ["a bidi override", `a${ch(0x202e)}b`, "a<U+202E>b"],
    ["an isolate and a mark", `${ch(0x2066)}x${ch(0x200f)}`, "<U+2066>x<U+200F>"],
    ["zero-width characters and the byte order mark", `a${ch(0x200b)}b${ch(0x200d)}c${ch(0x2060)}d${ch(0xfeff)}`, "a<U+200B>b<U+200D>c<U+2060>d<U+FEFF>"],
    ["line breaks, tabs and separators", `a${ch(10)}b${ch(9)}c${ch(0x2028)}d${ch(0x2029)}e${ch(0x85)}`, "a<U+000A>b<U+0009>c<U+2028>d<U+2029>e<U+0085>"],
    ["spaces other than the plain one", `a b${ch(0xa0)}c${ch(0x3000)}`, "a b<U+00A0>c<U+3000>"],
    ["what Unicode draws as nothing", `a${ch(0xad)}b${ch(0x3164)}c${ch(0xfe0f)}${String.fromCodePoint(0xe0041)}`, "a<U+00AD>b<U+3164>c<U+FE0F><U+E0041>"],
    ["a lone surrogate", `a${ch(0xd800)}`, "a<U+D800>"],
    ["10 KB, cut at SHOWN_LENGTH with an ellipsis", "x".repeat(10240), `${"x".repeat(SHOWN_LENGTH - 1)}${ch(0x2026)}`],
    ["cut by characters, never inside one", smile.repeat(SHOWN_LENGTH + 5), `${smile.repeat(SHOWN_LENGTH - 1)}${ch(0x2026)}`],
    ["exactly SHOWN_LENGTH, whole", "y".repeat(SHOWN_LENGTH), "y".repeat(SHOWN_LENGTH)],
  ];
  assert.deepEqual(
    rows.map(([what, text]) => [what, shownText(text)]),
    rows.map(([what, , want]) => [what, want]),
  );
});

test("the page draws each route as escaped text on one line of its own, under the page's own policy", async () => {
  const command = ["deploy", "<script>alert(1)</script>", `x${ch(0x202e)}y${ch(0x200b)}`, "z".repeat(10240)];
  const routes = routesOf({ check: { type: "http", url: `https://${IDN}/` }, command, from: "/p/<i>.json" });
  let opened;
  const address = new Promise((r) => (opened = r));
  const done = captureSecret({ title: "T", prompt: "P", routes, timeoutSec: 30, onListening: (u) => opened(u) });
  const url = await address;
  const res = await browse(url);
  const html = await res.text();
  const shown = htmlEscape(shownText(wordsShown(command)));
  assert.deepEqual(
    {
      checked: html.includes(`<div class=routes><p>It is checked at <code>${IDN_ASCII}</code>.</p>`),
      then: html.includes(`<p>Then it goes to: <code>${shown}</code></p>`),
      from: html.includes("<p>This profile comes from <code>/p/&lt;i&gt;.json</code>, not from your own profiles file.</p></div>"),
      underThePrompt: html.indexOf("<p>P</p>") < html.indexOf("<div class=routes>") && html.indexOf("<div class=routes>") < html.indexOf("<form "),
      markup: html.includes("<script>alert") || html.includes("<i>"),
      hidden: [0x202e, 0x200b].filter((c) => html.includes(ch(c))),
      marked: html.includes("&lt;U+202E&gt;") && html.includes("&lt;U+200B&gt;"),
      cut: shown.endsWith(ch(0x2026)) && !html.includes("z".repeat(SHOWN_LENGTH)),
      scripts: html.split("<script>").length - 1,
      policy: res.headers.get("content-security-policy") === FORM_POLICY,
      oneLine: /\.routes code\{[^}]*white-space:pre[^}]*unicode-bidi:isolate;direction:ltr/.test(html),
    },
    {
      checked: true,
      then: true,
      from: true,
      underThePrompt: true,
      markup: false,
      hidden: [],
      marked: true,
      cut: true,
      scripts: 1,
      policy: true,
      oneLine: true,
    },
  );
  await post(cancelUrl(url), {});
  assert.deepEqual(await done, { status: "cancelled" });
});

/** A run's whole account once it ends, and the forms it opened. */
async function ended(cli) {
  const { code, stdout, stderr } = await cli.done;
  return { code, stdout, stderr, forms: cli.formUrls().length };
}

test("secret-run refuses before any form opens: an unlisted host, named alone, and a command check from another file", async () => {
  const root = ownRoot(join(tmp.dir, "cli-unlisted"), {});
  const own = join(root, "secret-profiles.json");
  const host = await ended(
    launch(SECRET_RUN, ["generic", "--prompt", "Paste it.", "--check-url", `https://evil.example.invalid/a/path?token=${VALUE}`, "--", process.execPath, "-e", ""], { root }),
  );
  const command = await ended(launch(SECRET_RUN, ["file-command", "--profiles", fromFile, "--", process.execPath, "-e", ""], { root }));
  assert.deepEqual(
    [
      [host.code, host.forms, host.stderr.includes(`secret-run: the generic profile's check goes to evil.example.invalid, which isn't this machine, a built-in vendor host or a host on your list: add evil.example.invalid to the check hosts in your profiles file (${own}), use one of your own profiles, or run with --no-check\n`), /a\/path|token=/.test(host.stderr), host.stderr.includes(VALUE)],
      [command.code, command.forms, command.stderr.includes(`secret-run: the file-command profile comes from ${fromFile}, not from your own profiles file, and its check is a command, which runs only from your own: put the profile in your own profiles file (${own}), or ask the person to\n`)],
    ],
    [
      [64, 0, true, false, false],
      [64, 0, true],
    ],
  );
});

/** Opens a run's form, reads the page, then cancels it; resolves the page and how the run ended. */
async function pageOf(cli) {
  const url = await cli.formUrl();
  const html = await (await browse(url)).text();
  await post(cancelUrl(url), {});
  return { html, ...(await ended(cli)) };
}

test("secret-run's form says where the value goes: a listed host, a command check, a hold, and another file", async () => {
  const root = ownRoot(
    join(tmp.dir, "cli-listed"),
    {
      "own-command": { envVar: "CLI_COMMAND_KEY", prompt: "Paste it.", check: { type: "command", argv: [process.execPath, "-e", ""] } },
      "own-local": { envVar: "CLI_LOCAL_KEY", prompt: "Paste it.", check: { type: "http", url: "http://127.0.0.1:9/me" } },
    },
    ["checks.example.invalid"],
  );
  const own = ownState(join(tmp.dir, "cli-local"));
  const at = { root, env: own.env };
  const listedHost = await pageOf(
    launch(SECRET_RUN, ["generic", "--prompt", "Paste it.", "--check-url", "https://checks.example.invalid/me", "--", "gh", "auth", "status"], at),
  );
  const commandCheck = await pageOf(launch(SECRET_RUN, ["own-command", "--", "deploy", "--now"], at));
  const held = await pageOf(launch(SECRET_RUN, ["own-local", "--hold", "1", "--", "deploy"], at));
  const another = await pageOf(launch(SECRET_RUN, ["file-local", "--profiles", fromFile, "--", "deploy"], at));
  assert.deepEqual(
    [
      ["a listed host", listedHost.code, listedHost.html.includes("<p>It is checked at <code>checks.example.invalid</code>.</p>\n<p>Then it goes to: <code>gh auth status</code></p></div>")],
      ["a command check", commandCheck.code, commandCheck.html.includes(`<p>It is checked by a command on this machine: <code>${htmlEscape(shownText(wordsShown([process.execPath, "-e", ""])))}</code></p>\n<p>Then it goes to: <code>deploy --now</code></p></div>`)],
      ["a hold", held.code, held.html.includes("<p>It is checked at <code>127.0.0.1:9</code>.</p>\n<p>Then it goes to: <code>deploy</code></p>\n<p>and to later commands for 1 minute.</p></div>")],
      ["another file", another.code, another.html.includes(`<p>This profile comes from <code>${htmlEscape(shownText(fromFile))}</code>, not from your own profiles file.</p></div>`)],
    ],
    [
      ["a listed host", 1, true],
      ["a command check", 1, true],
      ["a hold", 1, true],
      ["another file", 1, true],
    ],
  );
});
