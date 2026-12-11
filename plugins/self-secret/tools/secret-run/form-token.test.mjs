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
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { holdsDir } from "./hold.mjs";
import {
  FORM_POLICY,
  SANDBOX_POLICY,
  captureSecret,
  sameToken,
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
 * form's end is a request after the end, on a connection that outlived it.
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
  const closed = once(sock, "close");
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
      sock.write(`${Object.entries(all).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n${body}`);
      await closed;
      const [head, ...rest] = text.split("\r\n\r\n");
      const [line, ...fieldLines] = head.split("\r\n");
      return {
        status: Number(/^HTTP\/1\.1 (\d{3}) /.exec(line)?.[1]),
        headers: Object.fromEntries(
          fieldLines.map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]),
        ),
        body: rest.join("\r\n\r\n"),
      };
    },
  };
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
    assert.equal(again.status, 410, "the token that passed, again");
    assert.ok(again.body.includes('"state":"closed"'), again.body);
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

test("the drawn form alone has the form's policy; every other answer is sandboxed, and those with no page have no body", async () => {
  const look = (what, r, { form = false } = {}) => {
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
  const json = await late[0].send({ Cookie: cookie, Accept: "application/json" }, { v: FAKE });
  assert.equal(json.status, 410);
  assert.equal(json.headers["content-security-policy"], SANDBOX_POLICY, "after the end, as JSON");
  for (const [what, r] of [
    ["a POST after the end", await late[1].send({ Cookie: cookie }, { v: FAKE })],
    ["a GET after the end", await late[2].send({ Cookie: cookie })],
  ]) {
    assert.equal(r.status, 404, what);
    assert.equal(r.headers["content-security-policy"], SANDBOX_POLICY, what);
    assert.doesNotMatch(r.body, /<|\{/, `${what}: no page`);
  }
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

test("secret-run's stdout and stderr never carry the form's address or its nonce, with a hold or without", async () => {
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
    for (const text of [stdout, stderr]) {
      assert.ok(!text.includes(nonceOf(address)), "no nonce");
      assert.ok(!text.includes(address), "no address");
      assert.doesNotMatch(text, /\?n=/);
    }
  }
  // With a hold: the broker hands the address to secret-run, which opens it and says nothing of it.
  {
    const cli = launch(SECRET_RUN, ["stand-in", "--profiles", profiles, "--hold", "1", "--", process.execPath, "-e", ""], { home: state });
    const address = await cli.formUrl();
    const form = await personOpens(address);
    assert.equal((await postTo(form.origin, "/", sameOrigin(form.origin, form.cookie), { v: FAKE, ...form.tokens })).status, 200);
    const { code, stdout, stderr } = await cli.done;
    assert.equal(code, 0, stderr);
    assert.match(stderr, /the form for stand-in is opening in your browser\./);
    for (const text of [stdout, stderr]) {
      assert.ok(!text.includes(nonceOf(address)), "no nonce, with a hold");
      assert.doesNotMatch(text, /\?n=/);
    }
    const ended = await launch(SECRET_RUN, ["--end-hold", "stand-in"], { home: state }).done;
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
  }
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
