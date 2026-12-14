// Only the form the person opened can submit or cancel: the drawn page's
// tokens, each used once, and only that page holds them. Nothing else on the
// form's origin can run. And the form's address goes to the program that
// opens it, never to what secret-run prints.
//
// Forms served in this process (captureSecret), driven over HTTP with the
// headers a browser sends; and secret-run as a child, with the stand-in
// opener as its browser, for what it prints.
//
//   node --test plugins/self-secret/tools/secret-run/form-token.test.mjs

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { holdFile, holdsDir } from "./hold.mjs";
import {
  FORM_POLICY,
  SANDBOX_POLICY,
  captureSecret,
  NO_MAC_BROWSER,
  formName,
  listenOnLoopback,
  openBrowser,
  sameToken,
  unopenedWords,
} from "./form.mjs";
import {
  FAKE,
  MARKER,
  SECRET_RUN,
  WRONG,
  fakeCheck,
  launch,
  profilesFile,
  raw,
  scratch,
  tokensIn,
} from "./testkit.mjs";

let tmp;
let check;
let marker;
let profiles;
let state;

before(async () => {
  tmp = scratch();
  check = await fakeCheck(FAKE);
  marker = tmp.file("marker.mjs", MARKER);
  profiles = profilesFile(tmp.dir, check.url);
  state = join(tmp.dir, "state");
});

after(async () => {
  // A hold a failed test left running ends here, by its own record.
  const dir = holdsDir(join(state, "secret-run"));
  if (existsSync(dir))
    for (const name of readdirSync(dir)) {
      try {
        process.kill(JSON.parse(readFileSync(join(dir, name), "utf8")).pid);
      } catch {
        // already gone
      }
    }
  await check.close();
  tmp.cleanup();
});

/**
 * A form served in this process: its address (the nonce in it), the values
 * its check was asked about, the reasons it refused, and its end. FAKE
 * passes the check; anything else is refused.
 */
function served(options = {}) {
  const asked = [];
  const rejected = [];
  let listening;
  const address = new Promise((r) => {
    listening = r;
  });
  const done = captureSecret({
    title: "Made-up form",
    prompt: "Paste a made-up key",
    timeoutSec: 30,
    check: async (v) => {
      asked.push(v);
      return v === FAKE ? { ok: true, reached: null } : { ok: false, reason: "a made-up reason" };
    },
    onListening: listening,
    onRejected: (reason) => rejected.push(reason),
    ...options,
  });
  return { address, asked, rejected, done };
}

/** The person's browser opening the address: the cookie it trades the nonce for, and the page it draws. */
async function personOpens(address) {
  const traded = await raw(address);
  assert.equal(traded.status, 303, "the address opens the form");
  const cookie = traded.headers["set-cookie"][0].split(";")[0];
  const origin = new URL(address).origin;
  const drawn = await raw(`${origin}/`, { headers: { Cookie: cookie, "Sec-Fetch-Site": "none" } });
  assert.equal(drawn.status, 200, "the form is drawn");
  const tokens = tokensIn(drawn.body);
  assert.ok(tokens, "the drawn page holds its two tokens");
  return { origin, cookie, drawn, tokens };
}

/** The headers of a request a page at the form's own origin sends, with the form's cookie; json asks as the page's script does. */
const sameOrigin = (origin, cookie, json = false) => ({
  Origin: origin,
  "Sec-Fetch-Site": "same-origin",
  Cookie: cookie,
  ...(json ? { Accept: "application/json" } : {}),
});

/** A POST to the form's path with these fields and headers. */
const postTo = (origin, path, headers, fields) =>
  raw(`${origin}${path}`, { method: "POST", headers, fields });

/**
 * A request begun now on a connection of its own, its request line and Host
 * sent, which send(headers, fields) completes later: its status, headers (by
 * lower-case name) and raw body, once the connection closes. The form reads
 * a request only once its headers are all there, so one completed after the
 * form's end is a request after the end, on a connection that outlived it;
 * or, where the system lets the form's end close it first (Linux does), on
 * one it hung up: hungUp, with nothing come.
 *
 * A hang-up is an answer: what came before it is the answer. A write or read
 * that fails because of it (ECONNRESET, EPIPE) only ends the connection, as
 * the hang-up does, and is never thrown: the close is waited for, never an
 * error (events.once would reject on one).
 */
async function begun(origin, method, path) {
  const { host, port } = new URL(origin);
  const sock = connect({ host: "127.0.0.1", port: Number(port) });
  await once(sock, "connect");
  let text = "";
  sock.on("data", (c) => {
    text += c;
  });
  sock.on("error", () => {
    // hung up on: what came is the answer
  });
  const closed = new Promise((resolve) => sock.once("close", resolve));
  sock.write(`${method} ${path} HTTP/1.1\r\nHost: ${host}\r\n`);
  return {
    async send(headers, fields = null) {
      const body = fields ? new URLSearchParams(fields).toString() : "";
      const all = {
        ...headers,
        ...(fields ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        "Content-Length": Buffer.byteLength(body),
        Connection: "close",
      };
      // A connection already hung up on takes nothing more.
      if (sock.writable)
        sock.write(`${Object.entries(all).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n${body}`);
      await closed;
      const [head, ...rest] = text.split("\r\n\r\n");
      const [line, ...fieldLines] = head.split("\r\n");
      return {
        hungUp: text === "",
        status: Number(/^HTTP\/1\.1 (\d{3}) /.exec(line)?.[1]),
        headers: Object.fromEntries(
          fieldLines.map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]),
        ),
        body: rest.join("\r\n\r\n"),
      };
    },
  };
}

/**
 * Whether an answer came on a begun connection (begun). A hang-up with nothing come is an answer
 * everywhere but Windows: elsewhere (Linux) the form's end can close a connection under the request
 * it waits to finish, and a reset can take what was on its way. On Windows, where every such request
 * is answered, each one still must be.
 */
function came(r, what) {
  if (!r.hungUp) return true;
  assert.notEqual(process.platform, "win32", `${what}: hung up with no answer, on Windows`);
  return false;
}

/** Whether a page's policy is a sandbox with no allow- token at all, and loads nothing (default-src 'none'). */
function sandboxed(csp) {
  const directives = String(csp ?? "")
    .split(";")
    .map((d) => d.trim().split(/\s+/));
  const sandbox = directives.find(([name]) => name === "sandbox");
  const defaults = directives.find(([name]) => name === "default-src");
  return (
    sandbox !== undefined &&
    sandbox.length === 1 &&
    defaults?.length === 2 &&
    defaults[1] === "'none'"
  );
}

/** Whether nothing on a page can post or run: no form, no input, no script, no token. */
const inert = (html) =>
  !/<form|<input|<script|<button|formaction/i.test(html) && tokensIn(html) === null;

/** Each refusal of a POST without the right token: 403, no body, the sandbox policy. */
function refused(r, what) {
  assert.equal(r.status, 403, what);
  assert.equal(r.body, "", `${what}: no body`);
  assert.equal(r.headers["content-security-policy"], SANDBOX_POLICY, `${what}: sandboxed`);
}

test("after a cross-site visit with a wrong nonce, a same-origin submit or cancel without the form's token is refused, and the form stays open", async () => {
  const form = served();
  const { origin, cookie, tokens } = await personOpens(await form.address);
  // The visit another site sends: no cookie (SameSite=Strict), a nonce that isn't the form's.
  const visit = await raw(`${origin}/?n=not-the-nonce`, { headers: { "Sec-Fetch-Site": "cross-site" } });
  assert.equal(visit.status, 404);
  assert.ok(sandboxed(visit.headers["content-security-policy"]), "the page it gets is sandboxed");
  // What a page at the form's origin then sends, with the form's cookie and no token.
  for (const json of [false, true]) {
    const headers = sameOrigin(origin, cookie, json);
    refused(await postTo(origin, "/", headers, { v: WRONG }), `a submit (json ${json})`);
    refused(await postTo(origin, "/", headers, { v: FAKE }), `a submit of the right value (json ${json})`);
    refused(await postTo(origin, "/", headers, { v: "" }), `an empty submit (json ${json})`);
    refused(await postTo(origin, "/cancel", headers, {}), `a cancel (json ${json})`);
  }
  assert.deepEqual(form.asked, [], "the check was never asked");
  assert.deepEqual(form.rejected, [], "nothing was refused as a value");
  // Still open, and still the person's: their own page's token takes the value.
  const accepted = await postTo(origin, "/", sameOrigin(origin, cookie), { v: FAKE, t: tokens.t });
  assert.equal(accepted.status, 200);
  assert.deepEqual(await form.done, { status: "ok", value: FAKE, reached: null });
});

test("a submit or cancel sent with the form's cookie right after the opened-already page loads is refused, and the form stays open", async () => {
  const form = served();
  const { origin, cookie, tokens } = await personOpens(await form.address);
  // The page a cross-site visit with a wrong nonce loads: no cookie goes with it.
  const once = await raw(`${origin}/?n=not-the-nonce`, { headers: { "Sec-Fetch-Site": "cross-site" } });
  assert.equal(once.status, 404);
  // Sent at once, together, as the next step after that page loads, with the form's cookie; nothing on the page is a token.
  const headers = sameOrigin(origin, cookie, true);
  const fromPage = tokensIn(once.body) ?? {};
  const [submit, cancel, both] = await Promise.all([
    postTo(origin, "/", headers, { v: FAKE, ...fromPage }),
    postTo(origin, "/cancel", headers, { ...fromPage }),
    postTo(origin, "/cancel", sameOrigin(origin, cookie), { v: FAKE, t: "", c: "" }),
  ]);
  refused(submit, "the submit");
  refused(cancel, "the cancel");
  refused(both, "a plain cancel with empty tokens");
  assert.deepEqual(form.asked, []);
  // The person's own Cancel still ends it.
  const cancelled = await postTo(origin, "/cancel", sameOrigin(origin, cookie, true), { c: tokens.c });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(JSON.parse(cancelled.body), { state: "cancelled", words: "Cancelled. Nothing was run." });
  assert.deepEqual(await form.done, { status: "cancelled" });
});

test("a wrong nonce gets a page that is sandboxed or has no body, and nothing on it can post", async () => {
  const form = served();
  const address = await form.address;
  const { origin } = new URL(address);
  // Before the form is opened: no body.
  const before = await raw(`${origin}/?n=not-the-nonce`);
  assert.equal(before.status, 404);
  assert.equal(before.body, "");
  assert.ok(sandboxed(before.headers["content-security-policy"]));
  const { cookie, tokens } = await personOpens(address);
  // After: a page that says the address was opened, sandboxed, with nothing on it that can post or run.
  for (const headers of [{}, { Cookie: cookie }, { "Sec-Fetch-Site": "cross-site" }]) {
    const after = await raw(`${origin}/?n=not-the-nonce`, { headers });
    const policy = after.headers["content-security-policy"];
    if (after.body === "") assert.ok(sandboxed(policy), JSON.stringify(headers));
    else {
      assert.equal(policy, SANDBOX_POLICY, JSON.stringify(headers));
      assert.ok(sandboxed(policy));
      assert.match(policy, /form-action 'none'/);
      assert.ok(inert(after.body), `nothing on it can post (${JSON.stringify(headers)})`);
      assert.match(after.body, /This address opens the form once/, "its words stay readable");
      assert.ok(!after.body.includes(tokens.t) && !after.body.includes(tokens.c));
    }
  }
  await postTo(origin, "/cancel", sameOrigin(origin, cookie), { c: tokens.c });
  assert.deepEqual(await form.done, { status: "cancelled" });
});

test("the form's token, used again after a submit and after a cancel, is refused", async () => {
  // After a submit the form refused: that page's token is spent; the next one the refusal handed out works once.
  {
    const form = served();
    const { origin, cookie, tokens } = await personOpens(await form.address);
    const headers = sameOrigin(origin, cookie, true);
    const first = await postTo(origin, "/", headers, { v: WRONG, t: tokens.t });
    assert.equal(first.status, 422);
    const { token: next } = JSON.parse(first.body);
    assert.match(next, /^[\w-]{43}$/);
    assert.notEqual(next, tokens.t);
    refused(await postTo(origin, "/", headers, { v: WRONG, t: tokens.t }), "the spent token again, the same value");
    refused(await postTo(origin, "/", headers, { v: FAKE, t: tokens.t }), "the spent token again, the right value");
    assert.deepEqual(form.asked, [WRONG], "asked once");
    // Begun now, sent once the token has passed: the same token again.
    const replay = await begun(origin, "POST", "/");
    const accepted = await postTo(origin, "/", headers, { v: FAKE, t: next });
    assert.equal(accepted.status, 200);
    assert.deepEqual(await form.done, { status: "ok", value: FAKE, reached: null });
    const again = await replay.send(headers, { v: FAKE, t: next });
    // Answered, the form says it closed; or its end hung up the waiting connection. Either way the
    // token that passed is taken no more: nothing more was checked.
    if (came(again, "the token that passed, again")) {
      assert.equal(again.status, 410, "the token that passed, again");
      assert.ok(again.body.includes('"state":"closed"'), again.body);
    }
    assert.deepEqual(form.asked, [WRONG, FAKE], "nothing more was checked");
  }
  // Without script: the refusal draws the form again, with new tokens; the first page's are spent.
  {
    const form = served();
    const { origin, cookie, tokens } = await personOpens(await form.address);
    const headers = sameOrigin(origin, cookie);
    const first = await postTo(origin, "/", headers, { v: WRONG, ...tokens });
    assert.equal(first.status, 422);
    const redrawn = tokensIn(first.body);
    assert.ok(redrawn && redrawn.t !== tokens.t && redrawn.c !== tokens.c, "new tokens in the page drawn again");
    refused(await postTo(origin, "/", headers, { v: FAKE, ...tokens }), "the first page's submit");
    refused(await postTo(origin, "/cancel", headers, { ...tokens }), "the first page's cancel");
    const cancelled = await postTo(origin, "/cancel", headers, { ...redrawn });
    assert.equal(cancelled.status, 200);
    assert.deepEqual(await form.done, { status: "cancelled" });
  }
  // After a cancel: the form has ended, and its tokens open nothing.
  {
    const form = served();
    const { origin, cookie, tokens } = await personOpens(await form.address);
    const headers = sameOrigin(origin, cookie, true);
    // Begun now, sent once the cancel has ended the form: its tokens again.
    const replays = [
      ["/cancel", await begun(origin, "POST", "/cancel"), { c: tokens.c }],
      ["/", await begun(origin, "POST", "/"), { v: FAKE, t: tokens.t }],
    ];
    assert.equal((await postTo(origin, "/cancel", headers, { c: tokens.c })).status, 200);
    assert.deepEqual(await form.done, { status: "cancelled" });
    for (const [path, replay, fields] of replays) {
      const again = await replay.send(headers, fields);
      // Answered, the form says it closed; or its end hung up the waiting connection.
      if (!came(again, `${path} again`)) continue;
      assert.equal(again.status, 410, `${path} again`);
      assert.ok(again.body.includes('"state":"closed"'), again.body);
    }
    assert.deepEqual(form.asked, [], "no value was ever checked");
  }
});

test("the form is drawn once: a later visit with its cookie gets a sandboxed page with no form and no token, and the drawn page's tokens still work", async () => {
  const form = served();
  const { origin, cookie, tokens } = await personOpens(await form.address);
  for (const site of ["none", "same-origin"]) {
    const later = await raw(`${origin}/`, { headers: { Cookie: cookie, "Sec-Fetch-Site": site } });
    assert.equal(later.status, 409, site);
    assert.equal(later.headers["content-security-policy"], SANDBOX_POLICY, site);
    assert.ok(inert(later.body), `no form and no token (${site})`);
    assert.match(later.body, /This form is shown once/);
  }
  // The address again, from the browser that holds the cookie: sent to "/", which draws nothing more.
  const back = await raw(await form.address, { headers: { Cookie: cookie } });
  assert.equal(back.status, 303);
  assert.equal((await raw(`${origin}/`, { headers: { Cookie: cookie } })).status, 409);
  const cancelled = await postTo(origin, "/cancel", sameOrigin(origin, cookie), { c: tokens.c });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(await form.done, { status: "cancelled" });
});

test("another form's token, a wrong one, or none is refused, and the form stays as it was", async () => {
  // emptyEnds: an empty submit the form took would end it; refused, it doesn't.
  const form = served({ emptyEnds: true });
  const other = served();
  const mine = await personOpens(await form.address);
  const theirs = await personOpens(await other.address);
  const { origin, cookie, tokens } = mine;
  const changed = (s) => `${s.slice(0, -1)}${s.endsWith("A") ? "B" : "A"}`;
  for (const [what, t, c] of [
    ["another form's tokens", theirs.tokens.t, theirs.tokens.c],
    ["the tokens swapped", tokens.c, tokens.t],
    ["one character changed", changed(tokens.t), changed(tokens.c)],
    ["one character short", tokens.t.slice(1), tokens.c.slice(1)],
    ["empty", "", ""],
    ["none", undefined, undefined],
  ]) {
    for (const json of [false, true]) {
      const headers = sameOrigin(origin, cookie, json);
      const with_ = (fields, name, value) => (value === undefined ? fields : { ...fields, [name]: value });
      refused(await postTo(origin, "/", headers, with_({ v: "" }, "t", t)), `${what}: an empty submit (json ${json})`);
      refused(await postTo(origin, "/", headers, with_({ v: WRONG }, "t", t)), `${what}: a wrong value (json ${json})`);
      refused(await postTo(origin, "/cancel", headers, with_({}, "c", c)), `${what}: a cancel (json ${json})`);
    }
  }
  assert.deepEqual(form.asked, [], "the check was never asked");
  assert.deepEqual(form.rejected, [], "nothing was refused as a value");
  // Unchanged: no error drawn into it, and its own tokens still do what they did.
  const right = await postTo(origin, "/", sameOrigin(origin, cookie, true), { v: FAKE, t: tokens.t });
  assert.equal(right.status, 200);
  assert.deepEqual(await form.done, { status: "ok", value: FAKE, reached: null });
  // The other form, untouched by any of it, still takes its own.
  const cancelled = await postTo(theirs.origin, "/cancel", sameOrigin(theirs.origin, theirs.cookie), { c: theirs.tokens.c });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(await other.done, { status: "cancelled" });
});

test("the form's own submit and cancel work, by the page's script and without it", async () => {
  for (const [what, path, json, fields, want] of [
    ["a submit by the script", "/", true, (k) => ({ v: FAKE, t: k.t }), { status: "ok", value: FAKE, reached: null }],
    ["a plain submit", "/", false, (k) => ({ v: FAKE, ...k }), { status: "ok", value: FAKE, reached: null }],
    ["a cancel by the script", "/cancel", true, (k) => ({ c: k.c }), { status: "cancelled" }],
    ["a plain cancel", "/cancel", false, (k) => ({ v: "", ...k }), { status: "cancelled" }],
  ]) {
    const form = served();
    const { origin, cookie, tokens } = await personOpens(await form.address);
    const r = await postTo(origin, path, sameOrigin(origin, cookie, json), fields(tokens));
    assert.equal(r.status, 200, what);
    assert.deepEqual(await form.done, want, what);
  }
});

test("every answer says no-store; the drawn form alone has the form's policy; every other answer is sandboxed, and those with no page have no body", async () => {
  const look = (what, r, { form = false } = {}) => {
    assert.equal(r.headers["cache-control"], "no-store", `${what}: no-store`);
    const policy = r.headers["content-security-policy"];
    if (form) {
      assert.equal(policy, FORM_POLICY, what);
      assert.match(r.body, /<script>/, `${what}: the form`);
      return;
    }
    assert.equal(policy, SANDBOX_POLICY, what);
    if (/^text\/html/.test(r.headers["content-type"] ?? ""))
      assert.ok(inert(r.body), `${what}: nothing on it can post or run`);
    else if (!/^application\/json/.test(r.headers["content-type"] ?? ""))
      assert.equal(r.body, "", `${what}: no body`);
  };
  const form = served();
  const address = await form.address;
  const { origin, port } = new URL(address);
  look("another Host", await raw(address, { headers: { Host: `localhost:${port}` } }));
  look("another page's POST", await raw(`${origin}/`, { method: "POST", headers: { Origin: "https://other.example" }, fields: {} }));
  look("no cookie", await raw(`${origin}/`));
  look("a wrong nonce, before the form is opened", await raw(`${origin}/?n=not-the-nonce`));
  const traded = await raw(address);
  look("the trade", traded);
  const cookie = traded.headers["set-cookie"][0].split(";")[0];
  look("a wrong nonce, after", await raw(`${origin}/?n=not-the-nonce`));
  const drawn = await raw(`${origin}/`, { headers: { Cookie: cookie } });
  look("the form", drawn, { form: true });
  const tokens = tokensIn(drawn.body);
  look("drawn already", await raw(`${origin}/`, { headers: { Cookie: cookie } }));
  look("another method", await raw(`${origin}/`, { method: "PUT", headers: { Cookie: cookie, "Content-Length": "0" } }));
  look("another path", await raw(`${origin}/other`, { method: "POST", headers: { Cookie: cookie }, fields: {} }));
  look("no token", await postTo(origin, "/", { Cookie: cookie }, { v: WRONG }));
  // What Node would answer on its own: a request it can't read, and an Expect it doesn't know.
  const unreadable = await begun(origin, "GET", "/");
  const unread = await unreadable.send({ "Bad header line": "x" });
  if (came(unread, "a request that can't be read")) look("a request that can't be read", unread);
  const expecting = await begun(origin, "POST", "/");
  const expected = await expecting.send({ Cookie: cookie, Expect: "something" }, { v: WRONG });
  if (came(expected, "an Expect it doesn't know")) look("an Expect it doesn't know", expected);
  const refusedJson = await postTo(origin, "/", { Cookie: cookie, Accept: "application/json" }, { v: WRONG, t: tokens.t });
  assert.equal(refusedJson.status, 422);
  look("a refusal as JSON", refusedJson);
  const next = JSON.parse(refusedJson.body).token;
  const redrawn = await postTo(origin, "/", { Cookie: cookie }, { v: WRONG, t: next });
  assert.equal(redrawn.status, 422);
  look("the form drawn again, without script", redrawn, { form: true });
  // Begun now, sent once the form has ended.
  const late = [await begun(origin, "POST", "/"), await begun(origin, "POST", "/"), await begun(origin, "GET", "/")];
  const ended = await postTo(origin, "/", { Cookie: cookie }, { v: FAKE, ...tokensIn(redrawn.body) });
  assert.equal(ended.status, 200);
  look("the end, without script", ended);
  await form.done;
  // A connection the form's end hung up (Linux does) got no answer: every answer that comes is held
  // to the rules.
  const json = await late[0].send({ Cookie: cookie, Accept: "application/json" }, { v: FAKE });
  if (came(json, "after the end, as JSON")) {
    assert.equal(json.status, 410);
    assert.equal(json.headers["content-security-policy"], SANDBOX_POLICY, "after the end, as JSON");
    assert.equal(json.headers["cache-control"], "no-store", "after the end, as JSON");
  }
  for (const [what, r] of [
    ["a POST after the end", await late[1].send({ Cookie: cookie }, { v: FAKE })],
    ["a GET after the end", await late[2].send({ Cookie: cookie })],
  ]) {
    if (!came(r, what)) continue;
    assert.equal(r.status, 404, what);
    assert.equal(r.headers["content-security-policy"], SANDBOX_POLICY, what);
    assert.equal(r.headers["cache-control"], "no-store", what);
    assert.doesNotMatch(r.body, /<|\{/, `${what}: no page`);
  }
});

test("without script, a second press of Submit while the first is checked is answered with that check's outcome, and the form isn't lost", async () => {
  for (const [what, first, then] of [
    ["refused", WRONG, "the form drawn again"],
    ["accepted", FAKE, "the end"],
  ]) {
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    let begin;
    const checking = new Promise((r) => {
      begin = r;
    });
    // The form says when it holds the second press; the first check is let go only then, so the order
    // is the same on every machine. Bounded, so a form that doesn't hold it fails here rather than hangs.
    let held;
    const holding = new Promise((r) => {
      held = r;
    });
    const asked = [];
    const form = served({
      check: async (v) => {
        asked.push(v);
        begin();
        await gate;
        return v === FAKE ? { ok: true, reached: null } : { ok: false, reason: "a made-up reason" };
      },
      onHeld: () => held(true),
    });
    const { origin, cookie, tokens } = await personOpens(await form.address);
    const headers = sameOrigin(origin, cookie);
    const firstPress = postTo(origin, "/", headers, { v: first, ...tokens });
    await checking;
    // The same page sent again, as a browser does at a second press: its token is the one the check spent.
    const secondPress = postTo(origin, "/", headers, { v: first, ...tokens });
    let bound;
    const wasHeld = await Promise.race([
      holding,
      new Promise((r) => {
        bound = setTimeout(() => r(false), 10_000);
      }),
    ]);
    clearTimeout(bound);
    release();
    const [one, two] = [await firstPress, await secondPress];
    assert.equal(wasHeld, true, `${what}: the second press was held for the check`);
    assert.deepEqual(asked, [first], `${what}: checked once`);
    if (first === WRONG) {
      for (const r of [one, two]) assert.equal(r.status, 422, `${what}: ${then}`);
      const again = tokensIn(two.body);
      assert.ok(again, `${what}: the second press's answer is the form, with its tokens`);
      assert.match(two.body, /That key didn&#39;t work: a made-up reason/);
      // Its tokens are the live ones: the value goes in.
      assert.equal((await postTo(origin, "/", headers, { v: FAKE, ...again })).status, 200);
      assert.deepEqual(await form.done, { status: "ok", value: FAKE, reached: null });
    } else {
      for (const r of [one, two]) {
        assert.equal(r.status, 200, `${what}: ${then}`);
        assert.match(r.body, /Received\./);
      }
      assert.deepEqual(await form.done, { status: "ok", value: FAKE, reached: null });
    }
  }
  // A press with that token once the check is answered is refused, as any spent token is.
  const form = served();
  const { origin, cookie, tokens } = await personOpens(await form.address);
  const headers = sameOrigin(origin, cookie);
  const answered = await postTo(origin, "/", headers, { v: WRONG, ...tokens });
  assert.equal(answered.status, 422);
  refused(await postTo(origin, "/", headers, { v: WRONG, ...tokens }), "the spent token, its check answered");
  assert.equal((await postTo(origin, "/cancel", headers, { ...tokensIn(answered.body) })).status, 200);
  assert.deepEqual(await form.done, { status: "cancelled" });
});

test("a token is 256 bits, new for each drawn page, and compared whole", () => {
  const rows = [
    ["the same", "a".repeat(43), "a".repeat(43), true],
    ["the last character differs", `${"a".repeat(42)}b`, "a".repeat(43), false],
    ["shorter", "a".repeat(42), "a".repeat(43), false],
    ["longer", "a".repeat(44), "a".repeat(43), false],
    ["empty", "", "a".repeat(43), false],
    ["none given", undefined, "a".repeat(43), false],
    ["not text", 42, "42", false],
    ["spent (null)", "a".repeat(43), null, false],
    ["both empty, spent", "", null, false],
  ];
  assert.deepEqual(
    rows.map(([what, given, want]) => [what, sameToken(given, want)]),
    rows.map(([what, , , is]) => [what, is]),
  );
  // LOAD-BEARING: held as text, since time can't be measured here. The token is compared by the
  // nonce's own comparison, which takes the same time whatever the bytes.
  const source = readFileSync(fileURLToPath(new URL("./form.mjs", import.meta.url)), "utf8");
  assert.match(sameToken.toString(), /sameNonce\(given, want\)/);
  assert.match(source, /const sameNonce = \(given, nonce\) => \{[^}]*timingSafeEqual\(a, b\);/);
  assert.match(source, /const TOKEN_BYTES = 32;/);
  assert.match(source, /randomBytes\(TOKEN_BYTES\)\.toString\("base64url"\)/);
});

test("each drawn page's tokens are its own: 43 base64url characters, never another page's", async () => {
  const pages = [];
  for (let i = 0; i < 3; i += 1) {
    const form = served();
    const { origin, cookie, tokens } = await personOpens(await form.address);
    pages.push(tokens.t, tokens.c);
    await postTo(origin, "/cancel", sameOrigin(origin, cookie), { c: tokens.c });
    await form.done;
  }
  for (const token of pages) assert.match(token, /^[\w-]{43}$/);
  assert.equal(new Set(pages).size, pages.length, "no two alike");
});

/** The nonce in an address the stand-in opener was given. */
const nonceOf = (address) => new URL(address).searchParams.get("n");

/** The random label of the name in an address: its hex digits, before .localhost. */
const labelOf = (address) => new URL(address).hostname.split(".")[0];

test("secret-run's stdout and stderr never carry the form's address, its name or its nonce, with a hold or without, and each run's name is new", async () => {
  const names = [];
  // Without a hold.
  {
    const ran = join(tmp.dir, "ran-once");
    const cli = launch(SECRET_RUN, ["stand-in", "--profiles", profiles, "--", process.execPath, marker, ran], { home: state });
    const address = await cli.formUrl();
    const form = await personOpens(address);
    assert.equal((await postTo(form.origin, "/", sameOrigin(form.origin, form.cookie), { v: FAKE, ...form.tokens })).status, 200);
    const { code, stdout, stderr } = await cli.done;
    assert.equal(code, 0, stderr);
    assert.ok(existsSync(ran));
    assert.match(stderr, /the form for stand-in is opening in your browser\./);
    names.push(labelOf(address));
    for (const text of [stdout, stderr]) {
      assert.ok(!text.includes(nonceOf(address)), "no nonce");
      assert.ok(!text.includes(address), "no address");
      assert.ok(!text.includes(labelOf(address)), "no name");
      assert.doesNotMatch(text, /\?n=|\.localhost/);
    }
  }
  // With a hold: the broker hands the address to secret-run, which opens it and says nothing of it.
  {
    const cli = launch(SECRET_RUN, ["stand-in", "--profiles", profiles, "--hold", "1", "--", process.execPath, "-e", ""], { home: state });
    let ended = null;
    try {
      const address = await cli.formUrl();
      const form = await personOpens(address);
      assert.equal((await postTo(form.origin, "/", sameOrigin(form.origin, form.cookie), { v: FAKE, ...form.tokens })).status, 200);
      const { code, stdout, stderr } = await cli.done;
      assert.equal(code, 0, stderr);
      assert.match(stderr, /the form for stand-in is opening in your browser\./);
      names.push(labelOf(address));
      // Nor does the hold's record, the one file the run writes.
      const record = readFileSync(holdFile(join(state, "secret-run"), "stand-in"), "utf8");
      for (const text of [stdout, stderr, record]) {
        assert.ok(!text.includes(nonceOf(address)), "no nonce, with a hold");
        assert.ok(!text.includes(labelOf(address)), "no name, with a hold");
        assert.doesNotMatch(text, /\?n=|\.localhost/);
      }
    } finally {
      // Ended pass or fail, so no later run finds this hold.
      ended = await launch(SECRET_RUN, ["--end-hold", "stand-in"], { home: state }).done;
    }
    assert.equal(ended.code, 0, ended.stderr);
  }
  // Cancelled: nothing of it said either.
  {
    const cli = launch(SECRET_RUN, ["stand-in", "--profiles", profiles, "--", process.execPath, "-e", ""], { home: state });
    const address = await cli.formUrl();
    const form = await personOpens(address);
    await postTo(form.origin, "/cancel", sameOrigin(form.origin, form.cookie), { c: form.tokens.c });
    const { code, stdout, stderr } = await cli.done;
    assert.equal(code, 1);
    assert.ok(!`${stdout}${stderr}`.includes(nonceOf(address)), "no nonce, cancelled");
    assert.ok(!`${stdout}${stderr}`.includes(labelOf(address)), "no name, cancelled");
    names.push(labelOf(address));
  }
  assert.equal(new Set(names).size, 3, "a new name each run");
});

test("with nothing to open the form, it ends at once, says how the person can open it, and nothing runs", async () => {
  const ran = join(tmp.dir, "ran-unopened");
  for (const hold of [[], ["--hold", "1"]]) {
    const started = Date.now();
    const cli = launch(
      SECRET_RUN,
      ["stand-in", "--profiles", profiles, ...hold, "--timeout", "60", "--", process.execPath, marker, ran],
      { home: state, env: { SECRET_PASTE_NO_BROWSER: "1" } },
    );
    const { code, stdout, stderr } = await cli.done;
    const what = hold.length ? "with a hold" : "without";
    assert.equal(code, 1, `${what}: ${stderr}`);
    assert.ok(Date.now() - started < 20_000, `${what}: it ended at once, not at its timeout`);
    assert.match(
      stderr,
      /no browser opened the form \(SECRET_PASTE_NO_BROWSER is set\), so it wasn't shown, and nothing was run\. Its address goes to the browser alone, never to this output\. To open it another way, set SECRET_PASTE_OPENER to a Node\.js script of yours that opens the address it is given/,
      what,
    );
    assert.doesNotMatch(`${stdout}${stderr}`, /\?n=|127\.0\.0\.1/, `${what}: no address`);
    assert.deepEqual(cli.formUrls(), [], `${what}: the address went nowhere`);
    assert.equal(existsSync(ran), false, `${what}: nothing ran`);
  }
  const holds = holdsDir(join(state, "secret-run"));
  assert.ok(!existsSync(join(holds, "stand-in.json")), "no hold began");
});

test(
  "a program that can't start to open the form ends it at once, saying why, and nothing runs",
  { skip: process.platform === "win32" ? "on Windows the open asks the registry, and may start a real browser" : false },
  async () => {
    // No program on PATH: the platform's open (xdg-open, open) can't start.
    const empty = join(tmp.dir, "no-programs");
    mkdirSync(empty, { recursive: true });
    const ran = join(tmp.dir, "ran-no-open");
    const cli = launch(
      SECRET_RUN,
      ["stand-in", "--profiles", profiles, "--timeout", "60", "--", process.execPath, marker, ran],
      { home: state, env: { PATH: empty, SECRET_PASTE_OPENER: "" } },
    );
    const { code, stdout, stderr } = await cli.done;
    assert.equal(code, 1, stderr);
    assert.match(stderr, /no browser opened the form \(the program that opens it couldn't start: ENOENT\)/);
    assert.match(stderr, /SECRET_PASTE_OPENER/);
    assert.doesNotMatch(`${stdout}${stderr}`, /\?n=/);
    assert.equal(existsSync(ran), false);
  },
);

// The form's origin: a new name under .localhost each run, the only Host it answers, so nothing a page
// left at another origin (a service worker, a cache, storage) ever applies to it.

/** A label of 32 hex digits, built here at random: another name's. */
const otherLabel = () => randomBytes(16).toString("hex");

/** Whether something answers a TCP connection at that address and port. */
const answers = (host, port) =>
  new Promise((resolve) => {
    const sock = connect({ host, port, timeout: 2000 });
    sock.on("connect", () => {
      sock.destroy();
      resolve(true);
    });
    sock.on("error", () => resolve(false));
    sock.on("timeout", () => {
      sock.destroy();
      resolve(false);
    });
  });

/** Whether this machine has ::1 to listen on: where it hasn't, a browser can't try it either. */
async function hasIpv6Loopback() {
  const probe = createServer();
  const ok = await new Promise((resolve) => {
    probe.once("error", () => resolve(false));
    probe.listen(0, "::1", () => resolve(true));
  });
  if (ok) await new Promise((r) => probe.close(r));
  return ok;
}

/**
 * Every way to ask the form at port, as Host: what a request for an origin a
 * page could have been at before sends. Each with the form's own nonce,
 * cookie and tokens, which still open nothing there.
 */
async function askedAs(host, port, { nonce, cookie, tokens }) {
  const at = (path) => `http://127.0.0.1:${port}${path}`;
  const headers = { Host: host, ...(cookie ? { Cookie: cookie } : {}) };
  return [
    await raw(at("/"), { headers }),
    await raw(at(`/?n=${nonce}`), { headers }),
    await raw(at("/"), { method: "POST", headers, fields: { v: FAKE, ...(tokens ?? {}) } }),
    await raw(at("/cancel"), { method: "POST", headers, fields: { ...(tokens ?? {}) } }),
  ];
}

test("a service worker or storage left first at 127.0.0.1, at localhost or at another .localhost name on the form's port never reaches the form: its origin differs, and nothing is served at those", async () => {
  const form = served();
  const address = await form.address;
  const { origin, port, hostname } = new URL(address);
  const nonce = nonceOf(address);
  // The origins a page could have been at before the form took the port: never the form's.
  const before = [`127.0.0.1:${port}`, `localhost:${port}`, `${otherLabel()}.localhost:${port}`];
  for (const host of before) assert.notEqual(`http://${host}`, origin, host);
  assert.match(hostname, /^[0-9a-f]{32}\.localhost$/);
  // Asked at those origins, with the form's own nonce: refused with no body, and the nonce not spent.
  for (const host of before)
    for (const r of await askedAs(host, port, { nonce })) {
      assert.equal(r.status, 403, host);
      assert.equal(r.body, "", `${host}: nothing served`);
    }
  // The person's browser at the form's own origin: the cookie kept for its name alone, and what the
  // origin keeps besides cleared, on the answers that open the form.
  const traded = await raw(address);
  assert.equal(traded.status, 303, "the nonce was not spent by the requests at other origins");
  assert.doesNotMatch(traded.headers["set-cookie"][0], /domain=/i, "a cookie for the form's own name alone");
  assert.equal(traded.headers["clear-site-data"], '"storage"');
  const cookie = traded.headers["set-cookie"][0].split(";")[0];
  const drawn = await raw(`${origin}/`, { headers: { Cookie: cookie } });
  assert.equal(drawn.status, 200);
  assert.equal(drawn.headers["clear-site-data"], '"storage"');
  const tokens = tokensIn(drawn.body);
  // Even with the cookie and the tokens, the other origins get nothing, and change nothing.
  for (const host of before)
    for (const r of await askedAs(host, port, { nonce, cookie, tokens })) {
      assert.equal(r.status, 403, `${host}, with the cookie`);
      assert.equal(r.body, "", `${host}, with the cookie: nothing served`);
    }
  assert.deepEqual(form.asked, [], "no value reached the check from them");
  // The form takes the person's value at its own origin; none of it went anywhere else.
  assert.equal((await postTo(origin, "/", sameOrigin(origin, cookie), { v: FAKE, ...tokens })).status, 200);
  assert.deepEqual(await form.done, { status: "ok", value: FAKE, reached: null });
});

test(
  "the form holds its port on ::1 too, so no other program answers its name there",
  { skip: (await hasIpv6Loopback()) ? false : "this machine has no ::1 to listen on, so a browser can't try it either" },
  async () => {
    const form = served();
    const address = await form.address;
    const { port, host, origin } = new URL(address);
    assert.equal(await answers("::1", port), true, "the form listens on ::1 at its port");
    // What answers there is the form: another Host is refused, its own name is opened.
    const there = (headers) =>
      new Promise((resolve, reject) => {
        const req = httpRequest({ host: "::1", port, path: `/?n=${nonceOf(address)}`, headers }, (res) => {
          res.resume();
          res.on("end", () => resolve(res));
        });
        req.on("error", reject);
        req.end();
      });
    assert.equal((await there({ Host: `[::1]:${port}` })).statusCode, 403);
    const traded = await there({ Host: host });
    assert.equal(traded.statusCode, 303, "the form's own name, by ::1");
    const cookie = traded.headers["set-cookie"][0].split(";")[0];
    const tokens = tokensIn((await raw(`${origin}/`, { headers: { Cookie: cookie } })).body);
    assert.equal((await postTo(origin, "/cancel", sameOrigin(origin, cookie), { c: tokens.c })).status, 200);
    assert.deepEqual(await form.done, { status: "cancelled" });
    // A port whose ::1 another program holds is never used: another is found, or, with no other try, none.
    const blocker = createServer();
    await new Promise((r) => blocker.listen(0, "::1", r));
    const taken = blocker.address().port;
    try {
      const found = await listenOnLoopback(() => {}, { port: taken });
      for (const server of found.servers) server.close();
      assert.notEqual(found.port, taken, "another port");
      assert.equal(found.servers.length, 2, "held at both addresses");
      await assert.rejects(listenOnLoopback(() => {}, { port: taken, tries: 1 }), { code: "EADDRINUSE" });
    } finally {
      blocker.close();
    }
  },
);

test("the Host check: 127.0.0.1, localhost, ::1, another .localhost name, or the form's name at another port or none gets 403 and no body", async () => {
  const form = served();
  const address = await form.address;
  const { port, hostname } = new URL(address);
  const nonce = nonceOf(address);
  const hosts = [
    `127.0.0.1:${port}`,
    "127.0.0.1",
    `localhost:${port}`,
    "localhost",
    `[::1]:${port}`,
    `${otherLabel()}.localhost:${port}`,
    `${hostname}:${Number(port) + 1}`,
    hostname,
    `${hostname.toUpperCase()}:${port}`,
    `sub.${hostname}:${port}`,
  ];
  const check = async (when, extra) => {
    for (const host of hosts)
      for (const r of await askedAs(host, port, { nonce, ...extra })) {
        assert.equal(r.status, 403, `${host} ${when}`);
        assert.equal(r.body, "", `${host} ${when}: no body`);
      }
  };
  await check("before the form is opened", {});
  const { cookie, tokens, origin } = await personOpens(address);
  await check("with the form's cookie and tokens", { cookie, tokens });
  // Its own name and port: answered.
  const cancelled = await postTo(origin, "/cancel", sameOrigin(origin, cookie), { c: tokens.c });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(await form.done, { status: "cancelled" });
});

test("the form's name: 128 random bits as 32 hex digits under .localhost, new each run", async () => {
  const many = Array.from({ length: 64 }, () => formName());
  for (const name of many) assert.match(name, /^[0-9a-f]{32}\.localhost$/);
  assert.equal(new Set(many).size, many.length, "no two alike");
  // LOAD-BEARING: held as text, since randomness can't be seen in a sample: 16 bytes, from the system's source.
  const source = readFileSync(fileURLToPath(new URL("./form.mjs", import.meta.url)), "utf8");
  assert.match(source, /const NAME_BYTES = 16;/);
  assert.match(source, /randomBytes\(NAME_BYTES\)\.toString\("hex"\)/);
  assert.match(source, /const name = formName\(\);/, "one per form");
  // Two forms in one process: two names.
  const [a, b] = [served(), served()];
  const [one, two] = [new URL(await a.address).hostname, new URL(await b.address).hostname];
  assert.notEqual(one, two);
  for (const form of [a, b]) {
    const { origin, cookie, tokens } = await personOpens(await form.address);
    await postTo(origin, "/cancel", sameOrigin(origin, cookie), { c: tokens.c });
    await form.done;
  }
});

test("a form no one opens ends at its time, and its port is let go", async () => {
  const form = served({ timeoutSec: 1 });
  const { port } = new URL(await form.address);
  assert.equal(await answers("127.0.0.1", port), true, "listening while it waits");
  assert.deepEqual(await form.done, { status: "timeout", unopened: true });
  assert.equal(await answers("127.0.0.1", port), false, "127.0.0.1 let go");
  assert.equal(await answers("::1", port), false, "::1 let go");
  // Opened, then left: the same end, without the words for a form never opened.
  const left = served({ timeoutSec: 2 });
  const leftAddress = await left.address;
  await personOpens(leftAddress);
  assert.deepEqual(await left.done, { status: "timeout" });
  assert.equal(await answers("127.0.0.1", new URL(leftAddress).port), false);
});

test("a form whose address no browser opened says so at its time, and is never served at 127.0.0.1 instead", async () => {
  for (const hold of [[], ["--hold", "1"]]) {
    const ran = join(tmp.dir, "ran-never-opened");
    const what = hold.length ? "with a hold" : "without";
    const cli = launch(
      SECRET_RUN,
      ["stand-in", "--profiles", profiles, ...hold, "--timeout", "5", "--", process.execPath, marker, ran],
      { home: state },
    );
    const address = await cli.formUrl();
    const { port } = new URL(address);
    // What a browser that can't resolve the name might try instead: nothing is served there.
    for (const r of await askedAs(`127.0.0.1:${port}`, port, { nonce: nonceOf(address) }))
      assert.equal(r.status, 403, `${what}: never served at 127.0.0.1`);
    const { code, stdout, stderr } = await cli.done;
    assert.equal(code, 1, `${what}: ${stderr}`);
    assert.ok(
      stderr.includes(
        "no key within 5 s; nothing was run. The form's address was never opened. It names this machine by a new name under .localhost each run, and the form is never served at 127.0.0.1 or localhost: a browser that doesn't resolve .localhost names to this machine can't open it.",
      ),
      `${what}: ${stderr}`,
    );
    assert.ok(!`${stdout}${stderr}`.includes(labelOf(address)), `${what}: no name`);
    assert.equal(existsSync(ran), false, `${what}: nothing ran`);
  }
});

test("on macOS before 26 with none of Chrome, Edge or Firefox, the form ends at once with the opener's hint, and nothing listens after", async () => {
  // secret-run's own steps (formOpened, then the abort), with the platform, the release and the lookup
  // stood in for: nothing is started.
  const unopened = new AbortController();
  const looked = [];
  let address = null;
  const started = Date.now();
  const result = await captureSecret({
    title: "Made-up form",
    prompt: "Paste a made-up key",
    timeoutSec: 30,
    signal: unopened.signal,
    onListening: async (url) => {
      address = url;
      const { opened, why } = await openBrowser(url, {
        valueVars: [],
        callerEnv: {},
        ownEnv: { HOME: "/Users/u" },
        host: { platform: "darwin", release: "24.6.0" },
        exists: (path) => {
          looked.push(path);
          return false;
        },
      });
      if (!opened) unopened.abort(why);
    },
  });
  assert.deepEqual(result, { status: "no-browser", message: NO_MAC_BROWSER });
  assert.ok(Date.now() - started < 10_000, "it ended at once, not at its time");
  assert.equal(looked.length, 6, "Chrome, Edge and Firefox, each in both folders");
  const words = unopenedWords(result.message);
  assert.match(words, /macOS before 26/);
  assert.match(words, /set SECRET_PASTE_OPENER to a Node\.js script of yours/);
  assert.ok(!words.includes(new URL(address).hostname.split(".")[0]), "never the name");
  const { port } = new URL(address);
  assert.equal(await answers("127.0.0.1", port), false, "nothing listens on 127.0.0.1 after");
  assert.equal(await answers("::1", port), false, "nor on ::1");
});
