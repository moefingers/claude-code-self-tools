// The form a person pastes a secret into: one page on this machine's loopback
// addresses, at an address with a one-time nonce in it, in their own browser.
//
// A value that fails its check is refused on the same page, which says
// why and asks again; nothing is handed back until one passes, the person
// cancels, or the time runs out. The page never shows a value, and every
// answer tells the browser not to keep it.
//
// The field is a text field masked by CSS (`-webkit-text-security`), never
// type=password: a browser treats a submitted password field as a sign-in and
// offers to save it, and browsers ignore autocomplete=off for that
// (MDN, Turning off form autocompletion). The CSS is non-standard; MDN allows
// such a feature where no standard option exists (MDN, -webkit-text-security).
//
// Only this machine reaches it, and only through the address it hands to the
// browser, once. It listens on 127.0.0.1, and on ::1 at the same port where
// the machine has one, so no other program answers its name at either
// loopback address a browser may try (listenOnLoopback).
//
// Its origin is new each run, so nothing a page left in the browser before
// can reach it. The address names this machine by a new name, 32 random hex
// digits (128 bits) under .localhost (formName), which a browser resolves to
// the loopback addresses by itself. A service worker, cache or storage that a
// page left at 127.0.0.1, at localhost or at another such name, on any port,
// belongs to another origin: none of it applies to the form, which is never
// served at any of them. The only Host it answers is its own name and port,
// exactly. Its cookie is kept for that name alone (no Domain), and the
// answers that open the form also send Clear-Site-Data: "storage". A browser
// that doesn't resolve .localhost names to this machine can't open the form:
// it isn't served at 127.0.0.1 instead; it ends at its time, saying it was
// never opened.
//
// That address goes to the program that opens the browser (openBrowser), and
// nowhere else: secret-run never prints it, nor the name. The nonce in it
// opens the form once: the first GET trades it for the form's cookie
// (HttpOnly, SameSite=Strict, named for the form's port) and sends the
// browser to the form's own address, "/", with no nonce in it. Every later
// request needs that cookie or is not found, so a copy of the address (the
// browser's command line or history) is dead once the person's browser has
// opened it. Both the nonce and the cookie are compared in constant time.
//
// At its time the form ends: it stops listening, which lets its port go, and
// secret-run exits.
//
// Only the rendered form's tokens can submit or cancel. The form is drawn
// once: the first GET of "/" with the cookie draws it, and a later one gets a
// page that says it can't be shown again, never the form, a reload and a tab
// the browser discarded and restored included. Drawing it again would hand a
// new page, tokens and all, to whatever loads "/" in the person's browser:
// the address, its name included, is in the command line of the program that
// opened it, where a process of the same user can read it. The page it draws carries
// two random tokens (256 bits each) that exist in that one page: one a submit
// must carry, one a cancel must carry. Each is compared in constant time and
// used once. A submit's token is replaced as the submit is taken, and the
// next one goes out only in the answer that leaves the form open (the
// refusal's JSON, or, without script, the form drawn again in the POST's own
// answer); a cancel ends the form. A POST without the right token is refused
// (403, no body), nothing else in it is looked at, and the form stays as it
// was. One case is answered otherwise: without script, a second press of
// Submit while the first is being checked sends the page again with the token
// that check spent; it waits for that check, and is answered with its outcome
// (the form drawn again, or the end), so the form isn't lost to it.
//
// Nothing else on the form's origin can run. Every answer but the drawn form
// has no body, or is served with a policy of `sandbox` (no scripts, no forms,
// no origin of its own) and `default-src 'none'`: the trade's redirect, the
// page that says the address was opened already, the one that says the form
// was drawn already, the end pages, the errors and the JSON answers. Their
// words stay readable. Every answer, the drawn form's included, says
// Cache-Control: no-store, so none is kept for a later visit to serve, and
// the origin is new each run, so no earlier server's answer is kept for it.
//
// A request whose Host is not the form's address is refused (another name
// that resolves here, as a DNS rebinding page's would). A POST a browser
// marks as sent from another page is refused before anything else is looked
// at: an Origin other than the form's own, "null" included (a sandboxed
// frame, a data: or file: page, or a page that sends no referrer; the form's
// own same-origin referrer policy has the browser send its real origin), or a
// Sec-Fetch-Site other than same-origin, or none, the person's own
// navigation. A client that sends neither header, a script on this machine,
// is judged by the Host and the cookie.
//
// What the person pastes is trimmed at both ends, and a key with a space or
// line break inside it is refused. A profile can also give the key's shape:
// a pattern and the words that say it ("start with napi_ and have no
// spaces"). A value without that shape is refused before its check is asked.
// The same words are said in the page as the person pastes, by the page's one
// script, built from the two functions below and allowed by its hash alone. It
// takes the paste itself, because a text field drops a line break silently,
// joining two lines into one; it never shows a character of the value.
//
// The same script sends the form. It posts the value by fetch to the form's own
// address, with the form's cookie and the submit's token, through every check
// the form's own POST goes through, asking for the answer as JSON (wantsJson):
// the end state reached, and the words to show, never the value; a refusal
// carries the next token, which the script keeps for the next submit. A cancel
// carries the cancel's token. It draws the answer in place, so the page never
// navigates and its window keeps its one history entry. The policy's
// connect-src is the form's own origin ('self'), so the script can reach
// nothing else. Without script, the form posts as a plain form, both tokens in
// it, and a refusal's answer is the form drawn again, with the reason and new
// tokens.
//
// So the window can close itself (MDN, Window.close(): a window the browser's
// own UI opened "may only be closed if they have not been navigated (history
// length remains 1)"; an app window is opened by the browser's command line,
// not by a script). The first GET's trade of the nonce for the cookie is a 303
// to "/", which the browser follows inside that one navigation, adding no entry
// (from memory of the Fetch standard; not seen). The page closes at an end:
//   accepted: it says what was received, and what the key reached, for 1.5 s;
//   cancelled, closed (the form ended, or nothing answers at its address any
//     more), or expired (its deadline, which the page is given, as the time
//     left, in the field's data-left): at once.
// The first end wins, and empties the field, so the value stays in the page
// no longer. A deadline that comes while a value is out waits for its answer,
// which ends the page itself, or, if it is a refusal, ends it as expired. A
// refused value leaves it open, the reason shown and the field empty, to paste
// again; its deadline closes it if no one does. While a value is being
// checked, Submit waits and Cancel still works. Where the browser keeps the
// window open all the same (it may, for a tab), the page says DONE a moment
// later.
//
// A profile can name the page where the key is made. The form links to it
// under the prompt, in a new tab, with rel="noopener noreferrer": the page it
// opens learns neither the form's address, nonce and all, nor a way back to
// its window. A link is no script, so the policy stays as it is.
//
// Under the prompt the page says where the value goes (routesOf): the host
// its check is made at, or the command that checks it, or that it isn't
// checked; the command that then gets it, and for a hold the later
// commands; and the file the profile comes from when that isn't the
// person's own. What of that comes from the command line or a file is
// text, never markup: HTML-escaped, each run of whitespace shown by its
// length and each other character that can't be seen (controls, bidi and
// zero-width marks, separators) as <U+XXXX>, past SHOWN_LENGTH its start
// and its end with its length (shownText), and set on one line that
// scrolls and never wraps, in an element whose direction is its own, so it
// can't pass for the form's own words. The title and the prompt are shown
// by the same rule.

import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { statSync } from "node:fs";
import { createServer } from "node:http";
import { platform, release } from "node:os";
import { urlHost } from "./check.mjs";
import { valueVarsOf, withoutValues } from "./env.mjs";
import { system32 } from "./where.mjs";

const MAX_BODY = 64 * 1024;

/**
 * A paste split into the key and what came around it: the key without the
 * whitespace at either end, the words for what was there ("a line break at
 * the end"), empty when nothing was, and whether whitespace is inside the key.
 * Pure: it runs in the page as well.
 */
export function trimNotes(raw) {
  const lead = /^\s*/.exec(raw)[0];
  const rest = raw.slice(lead.length);
  const trail = rest.length - rest.trimEnd().length;
  const value = rest.slice(0, rest.length - trail);
  const words = (ws) => {
    const breaks = (ws.match(/\r\n|\n|\r/g) || []).length;
    const spaces = ws.replace(/\r\n|\n|\r/g, "").length;
    const parts = [];
    if (breaks)
      parts.push(breaks === 1 ? "a line break" : `${breaks} line breaks`);
    if (spaces) parts.push(spaces === 1 ? "a space" : `${spaces} spaces`);
    return parts.join(" and ");
  };
  const at = [];
  if (lead) at.push(`${words(lead)} at the start`);
  if (trail) at.push(`${words(rest.slice(rest.length - trail))} at the end`);
  return { value, found: at.join(", and "), inside: /\s/.test(value) };
}

/**
 * Whether a trimmed key has its shape: { ok } and, when not, the words that
 * say why, which never quote it. shape is { pattern, says } or null;
 * spacesInside lets whitespace through for a secret that has it.
 */
export function shapeVerdict(value, shape, spacesInside) {
  if (!spacesInside && /\s/.test(value))
    return {
      ok: false,
      words: "It has a space or line break inside it; a key has none.",
    };
  if (shape && !new RegExp(shape.pattern, "u").test(value))
    return {
      ok: false,
      words: `It doesn't look right: it should ${shape.says}.`,
    };
  return { ok: true, words: "" };
}

/** What the page says once the form has ended, by an answer or by nothing answering at its address. */
const CLOSED = "This form has closed.";
/** What the page says at the form's deadline, and what a request after it is told. */
const EXPIRED = "This form ran out of time. Nothing was run.";
/** What the page says when the browser keeps the window open after the script asked it to close. */
const DONE = "Done. You can close this window.";
/** What the page says once the person cancels. */
const CANCELLED = "Cancelled. Nothing was run.";

/**
 * The page's one script: what the person hears as they paste or type, and
 * the form sent by fetch, its answer drawn in place, and the window closed at
 * an end. Its line breaks are made \n: a function's source keeps a checkout's
 * \r\n, which a browser's parser drops, and the hash it then takes would not
 * be the policy's.
 */
const SCRIPT = `(() => {
${trimNotes}
${shapeVerdict}
const WORDS = ${JSON.stringify({ closed: CLOSED, expired: EXPIRED, done: DONE })};
const ENDS = ["cancelled", "closed", "expired"];
const form = document.querySelector("form");
const field = form.querySelector("input[name=v]");
const submitToken = form.querySelector("input[name=t]");
const cancelToken = form.querySelector("input[name=c]");
const status = document.getElementById("status");
const error = document.getElementById("error");
const heading = document.querySelector("h1");
const submitButton = form.querySelector("button:not([formaction])");
const shape = field.dataset.pattern ? { pattern: field.dataset.pattern, says: field.dataset.says } : null;
const spacesInside = field.dataset.spaces === "1";
const say = (state, text) => { status.dataset.state = state; status.textContent = text; };
const tell = (raw, pasted) => {
  const t = trimNotes(raw);
  if (!t.value) return say("", t.found ? "Only spaces or line breaks; nothing to send." : "");
  const v = shapeVerdict(t.value, shape, spacesInside);
  const around = t.found ? (pasted ? "Trimmed " + t.found + "." : "The " + t.found + " will be trimmed.") : "";
  const verdict = v.ok ? (around ? "Otherwise it looks right." : "It looks right.") : v.words;
  say(v.ok ? "fits" : "wrong", [around, verdict].filter(Boolean).join(" "));
};
if (field.dataset.trim === "1") {
  field.addEventListener("paste", (e) => {
    const raw = e.clipboardData ? e.clipboardData.getData("text") : null;
    if (raw === null) return;
    e.preventDefault();
    const t = trimNotes(raw);
    if (t.inside && !spacesInside) {
      field.value = "";
      return say("wrong", "That paste has a space or line break inside the key, so it wasn't put in. Copy the key alone and paste it again.");
    }
    field.value = t.value;
    tell(raw, true);
  });
  field.addEventListener("input", () => tell(field.value, false));
}
const shut = () => {
  window.close();
  setTimeout(() => {
    if (window.closed) return;
    const p = document.createElement("p");
    p.textContent = WORDS.done;
    document.body.append(p);
  }, 500);
};
let deadline = null;
let ended = false;
const end = (words, after) => {
  if (ended) return;
  ended = true;
  field.value = "";
  clearTimeout(deadline);
  const p = document.createElement("p");
  p.textContent = words;
  document.body.replaceChildren(heading, p);
  setTimeout(shut, after);
};
let busy = false;
let due = false;
const expire = () => { if (busy) due = true; else end(WORDS.expired, 0); };
const left = Number(field.dataset.left);
if (left >= 0 && left <= 2147483647) deadline = setTimeout(expire, left);
form.addEventListener("submit", async (e) => {
  if (!("submitter" in e)) return;
  e.preventDefault();
  const cancel = e.submitter !== null && e.submitter.getAttribute("formaction") === "/cancel";
  if (busy && !cancel) return;
  if (!cancel) {
    busy = true;
    submitButton.disabled = true;
    say("", "Checking the key.");
  }
  let res;
  try {
    res = await fetch(cancel ? "/cancel" : "/", {
      method: "POST",
      body: new URLSearchParams(cancel ? { c: cancelToken.value } : { v: field.value, t: submitToken.value }),
      headers: { Accept: "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      redirect: "manual",
    });
  } catch {
    return end(WORDS.closed, 0);
  }
  const answer = await res.json().catch(() => null);
  const state = answer ? answer.state : null;
  if (state === "accepted") return end(answer.words, 1500);
  if (ENDS.includes(state)) return end(answer.words, 0);
  if (state === "refused" && typeof answer.token === "string") submitToken.value = answer.token;
  error.textContent = state === "refused" ? answer.words : "The form's answer couldn't be read (HTTP " + res.status + "). Try again.";
  error.hidden = false;
  if (cancel) return;
  busy = false;
  if (due) return end(WORDS.expired, 0);
  submitButton.disabled = false;
  field.value = "";
  say("", "");
  field.focus();
});
})();`.replace(/\r\n?/g, "\n");

/** The drawn form's policy: its one script by its hash, its fetch to its own origin alone (connect-src 'self'), its POST to itself. */
export const FORM_POLICY = `default-src 'none'; script-src 'sha256-${createHash("sha256").update(SCRIPT).digest("base64")}'; connect-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;

/**
 * Every other answer's policy: a sandbox with no allow- token, so no script
 * runs, no form posts, and the page has no origin of its own; nothing loads
 * but its own inline style, which keeps its words readable.
 */
export const SANDBOX_POLICY =
  "sandbox; default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

const COMMON = {
  "Cache-Control": "no-store",
  // The form's own POST then carries its real Origin, so "null" can be refused; its address holds no
  // nonce by then, and its one link (rel=noreferrer) sends none anyway.
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

/** The headers of every answer but the drawn form. */
const HEADERS = { ...COMMON, "Content-Security-Policy": SANDBOX_POLICY };

/** The headers of the drawn form, and of it alone. */
const FORM_HEADERS = { ...COMMON, "Content-Security-Policy": FORM_POLICY };

/** Headers as lines of an answer written to a socket by hand. */
const headerLines = (headers) =>
  Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}\r\n`)
    .join("");

/** An answer with no body says so (Content-Length: 0), rather than in an empty chunked body. */
const NO_BODY = { "Content-Length": 0 };

/**
 * Sets the answers Node would give on its own, to a request it can't read
 * and to an Expect it doesn't know, to the same headers as every other
 * answer (HEADERS), with no body.
 */
export function ownAnswers(server) {
  server.on("clientError", (err, socket) => {
    if (err?.code !== "ECONNRESET" && socket.writable && !socket.destroyed)
      socket.end(
        `HTTP/1.1 400 Bad Request\r\n${headerLines(HEADERS)}Content-Length: 0\r\nConnection: close\r\n\r\n`,
      );
    else socket.destroy();
  });
  server.on("checkExpectation", (req, res) => {
    res.writeHead(417, { ...HEADERS, ...NO_BODY, Connection: "close" }).end();
  });
}

/** The bytes of each of a drawn form's tokens: 256 bits. */
const TOKEN_BYTES = 32;

/** A new token, from the system's random source. */
const newToken = () => randomBytes(TOKEN_BYTES).toString("base64url");

/**
 * Whether a request asks for the form's answer as JSON, as the page's
 * script does: an Accept of application/json alone. A browser's own form
 * POST never sends that.
 */
export const wantsJson = (headers) => headers.accept === "application/json";

const STYLE = `:root{color-scheme:light dark}
body{font-family:system-ui,-apple-system,sans-serif;max-width:500px;margin:50px auto;padding:20px;background:Canvas;color:CanvasText}
h1{font-size:18px;margin:0 0 8px}
p{font-size:14px;margin:0 0 16px;line-height:1.5}
.error{color:light-dark(#a1001b,#ff8d94);font-weight:600}
input{display:block;width:100%;padding:12px;font-size:14px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;border:1px solid GrayText;border-radius:6px;box-sizing:border-box;background:Field;color:FieldText}
input[name=v]{-webkit-text-security:disc}
.row{display:flex;gap:8px;margin-top:12px}
button{padding:10px 20px;font-size:14px;background:CanvasText;color:Canvas;border:1px solid CanvasText;border-radius:6px;cursor:pointer}
button.secondary{background:transparent;color:CanvasText}
.note{margin-top:24px;opacity:.7;font-size:12px}
.status{font-size:13px;min-height:1.4em;margin:8px 0 0}
.status[data-state=wrong]{color:light-dark(#a1001b,#ff8d94)}
.status[data-state=fits]{color:light-dark(#0a6b2d,#7ee2a1)}
.routes{border-left:3px solid GrayText;padding:2px 0 2px 12px;margin:0 0 16px}
.routes p{font-size:13px;margin:0 0 4px}
.routes code{display:inline-block;max-width:100%;box-sizing:border-box;overflow-x:auto;white-space:pre;vertical-align:bottom;unicode-bidi:isolate;direction:ltr;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;padding:0 4px;border:1px solid GrayText;border-radius:4px}`;

/** The text, safe inside HTML. */
export function htmlEscape(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}

/** How many characters of a text from the command line or a file a line shows whole: past it, its start and its end. */
export const SHOWN_LENGTH = 200;

/** Of a text past SHOWN_LENGTH, how many characters of its start, and of its end, are shown. */
export const SHOWN_END = 100;

/** A run of two or more whitespace characters: shown by its length, so padding can't push a command's tail out of view. */
const WHITE_RUN = /\s{2,}/gu;

/** The words for a run of whitespace: how many, and of what. */
function runWords(run) {
  const n = Array.from(run).length;
  const kind = /^ +$/.test(run)
    ? "spaces"
    : /^\t+$/.test(run)
      ? "tabs"
      : "whitespace characters";
  return `⟨${n} ${kind}⟩`;
}

/**
 * The characters a route shows by number: controls, format characters (the bidi marks, the zero-width
 * ones, the byte order mark), private-use, unassigned and lone surrogate code points, the line and
 * paragraph separators, every space but the plain one, and whatever else Unicode says to draw as
 * nothing (Default_Ignorable_Code_Point: soft hyphens, fillers, variation selectors, tags). All by
 * property, so no such character is in this file.
 */
const UNSEEN =
  /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|(?! )\p{Zs}/gu;

/**
 * Text as the form shows it, before it is escaped: each run of two or more whitespace characters as
 * its length (WHITE_RUN), each other character that can't be seen as <U+XXXX>; and, past SHOWN_LENGTH
 * characters, its first SHOWN_END and its last SHOWN_END with an ellipsis between and its whole
 * length after, so the end of a command always shows. Pure.
 */
export function shownText(text, max = SHOWN_LENGTH) {
  const original = String(text);
  const marked = original
    .replace(WHITE_RUN, runWords)
    .replace(
      UNSEEN,
      (c) =>
        `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}>`,
    );
  const points = Array.from(marked);
  if (points.length <= max) return marked;
  return `${points.slice(0, SHOWN_END).join("")} … ${points.slice(-SHOWN_END).join("")} (${Array.from(original).length} characters)`;
}

/** A command's words as a route shows them: each as given, in double quotes when it isn't plain. Pure. */
export const wordsShown = (argv) =>
  argv
    .map((w) =>
      /^[\w@%+=:,./\\-]+$/.test(w) ? w : `"${String(w).replaceAll('"', '\\"')}"`,
    )
    .join(" ");

/**
 * Where a pasted value goes, in the form's words, each route { words, quoted, after }: quoted (from
 * the command line or a file) is shown as text alone (shownText). check is the profile's; command, the
 * argv that gets the value; heldFor, for a hold, how long later commands get it ("60 minutes"); from,
 * the profiles file the profile comes from when that isn't the person's own. Pure.
 */
export function routesOf({ check, command, heldFor = null, from = null }) {
  const routes = [];
  if (check?.type === "http")
    routes.push({ words: "It is checked at ", quoted: urlHost(check.url), after: "." });
  else if (check?.type === "command")
    routes.push({
      words: "It is checked by a command on this machine: ",
      quoted: Array.isArray(check.argv) ? wordsShown(check.argv) : check.shell,
    });
  else routes.push({ words: "It is not checked first." });
  routes.push({ words: "Then it goes to: ", quoted: wordsShown(command) });
  if (heldFor !== null)
    routes.push({ words: `and to later commands for ${heldFor}.` });
  if (from !== null)
    routes.push({
      words: "This profile comes from ",
      quoted: from,
      after: ", not from your own profiles file.",
    });
  return routes;
}

/** The routes as the page draws them: the form's own words, and each quoted text escaped, on one line of its own. */
const routesHtml = (routes) =>
  routes.length
    ? `<div class=routes>${routes
        .map(
          ({ words, quoted, after }) =>
            `<p>${htmlEscape(words)}${quoted === undefined ? "" : `<code>${htmlEscape(shownText(quoted))}</code>`}${after ? htmlEscape(after) : ""}</p>`,
        )
        .join("\n")}</div>\n`
    : "";

const page = (title, inner) =>
  `<!doctype html><html lang=en><head><meta charset=utf-8><title>${htmlEscape(shownText(title))}</title>
<meta name=viewport content="width=device-width,initial-scale=1"><style>${STYLE}</style></head>
<body>${inner}</body></html>`;

// How the form opens. On Windows, when the person's default browser for http is Chrome or Edge, it
// opens as that browser's app window, small and with no tabs or address bar; anything else (another
// default, none found, a read that fails) opens it with cmd's start, a tab in the default browser. On
// macOS 26 or later, open, the default browser; before 26, Chrome, Edge or Firefox (below); on Linux,
// xdg-open.
//
// The form's address names this machine by a .localhost name (formName), and the browser must resolve
// that name to this machine without asking the network's DNS: a DNS server that answers any name (a
// hostile network, or a router or ISP that does) would send the window, at the form's exact address, to
// another host, where a look-alike page could take the paste. Chromium (Chrome, Edge) and Firefox 84 or
// later resolve a .localhost name to the loopback addresses themselves. So:
//   Windows: the app window is Chrome's or Edge's. cmd's start opens the default browser, which can't
//     be known here: Chrome, Edge and Firefox resolve the name themselves; another browser that asks the
//     system resolver is a limit stated in the README.
//   macOS: Safari before macOS 26 (Darwin 25) asks the system resolver, which asks the network's DNS
//     (WebKit bug 160504, reported through macOS 15; macOS 26's resolves it). So before 26 the form never
//     goes to the default browser: it opens, by open -a, in the first of MAC_BROWSERS installed in
//     /Applications or ~/Applications, and with none of them it isn't opened at all, and ends at once,
//     saying why (as with SECRET_PASTE_NO_BROWSER). A release that can't be read counts as before 26.
//   Linux: xdg-open's browser can't be known here. Chrome and Firefox resolve the name themselves; for a
//     browser that asks the system resolver, systemd-resolved and nss-myhostname answer a .localhost name
//     with the loopback addresses without asking the network. A browser that asks the network's DNS on a
//     system with neither is a limit stated in the README.
//
// The default is read from HTTP_DEFAULT_KEY by one reg.exe query with fixed words, which changes nothing
// (Microsoft's reg query reference: /s queries "all subkeys and value names recursively", /v names the
// value). The value read is the UserChoice subkey's ProgId. No Microsoft page read names that key:
// Microsoft's "Windows app defaults platform" page says the defaults are "obfuscated in registry data
// stores" and points apps to IApplicationAssociationRegistration::QueryCurrentDefault, a COM call Node
// can't make without starting PowerShell. So the query takes every ProgId value under the http key, and
// names a browser only when they all agree: a newer Windows that keeps the choice in another subkey as
// well (UserChoiceLatest, reported in Microsoft's community answers and not confirmed here) and holds
// another browser there gets the old open, never a browser that may not be the default.
//
// The app window takes Chromium's own switches (chrome/common/chrome_switches.h): --app "Specifies that
// the associated value should be launched in "application" mode", and --window-size "Specify the initial
// window size: --window-size=w,h". Nothing else is passed: no profile, no --user-data-dir. Chromium reads
// --window-size from the browser process's own command line (browser_window_state.cc, from
// base::CommandLine::ForCurrentProcess()), so a browser that is already running is likely to keep its own
// size for the window: the size is asked for, not promised (the read is in the source; what a running
// browser then does is not seen). Edge takes Chromium's switches (from memory). No --window-position: the
// primary work area's centre would need a Windows PowerShell start to read, and how Chromium takes a
// position on a scaled display isn't sure from here, so the browser places the window.
//
// The browser is started without windowsHide. Node's windowsHide puts SW_HIDE in the child's STARTUPINFO
// (libuv, src/win/process.c; that windowsHide sets that flag is from memory of Node's own source), and
// Windows shows a program's first window by it (Microsoft's ShowWindow page: nCmdShow "is ignored the
// first time an application calls ShowWindow, if the program that launched the application provides a
// STARTUPINFO structure"), so a browser that wasn't running could start hidden. A browser has no console
// to hide; cmd, open and xdg-open keep windowsHide, as before.
//
// The address, nonce and all, is an argument of the program that opens it, and is handed to nothing
// else: secret-run prints only that the form is opening. A process of the same user can read it in that
// command line, and on Linux another user's can too, through /proc. Its nonce is spent once the window
// has opened it.
//
// SECRET_PASTE_OPENER names a Node.js script that opens the address in place of the platform's own open:
// it is run by this Node, with the address as its one argument, and the same environment a browser gets.
// It is for a person whose browser the platform's open can't reach, and for the tests. SECRET_PASTE_NO_BROWSER
// opens nothing. When nothing opens the form (that variable, a program that couldn't start, or, on macOS
// before 26, none of MAC_BROWSERS), no one can
// open it, so the form ends at once and says so: the address goes to no output a session reads, and a
// terminal, a file or the clipboard would be readable by any process of the same user, so none of them is
// a way to hand it to the person alone.
//
// The browser, and the reg.exe that reads the default, get the caller's environment less the value
// variables (env.mjs): a browser that wasn't running keeps the environment it started with for as
// long as it runs, often days, so it must not start with a secret another run put there. The rest of
// the environment stays: a browser needs DISPLAY, WAYLAND_DISPLAY, DBUS_SESSION_BUS_ADDRESS and kin.

/** The key whose ProgId values name the person's default browser for http, on Windows. */
export const HTTP_DEFAULT_KEY =
  "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http";

/** reg.exe's words for the one read of it: every ProgId value under that key and its subkeys. */
export const REG_QUERY = ["query", HTTP_DEFAULT_KEY, "/s", "/v", "ProgId"];

/**
 * The ProgId every ProgId value in reg query's output gives, or null when
 * there is none, one is empty or of another type than REG_SZ, or they differ.
 * Pure.
 */
export function agreedProgId(output) {
  const found = [];
  for (const line of String(output ?? "").split(/\r?\n/)) {
    const m = /^\s+ProgId\s+(REG_\w+)\s*(.*?)\s*$/i.exec(line);
    if (!m) continue;
    if (m[1].toUpperCase() !== "REG_SZ" || !m[2]) return null;
    found.push(m[2]);
  }
  return found.length && found.every((p) => p === found[0]) ? found[0] : null;
}

/**
 * The browsers whose app window the form opens in, by their http ProgId:
 * each one's program, and where it is looked for, in order: an environment
 * variable that names a folder as Windows does, and the folder under it.
 */
export const APP_BROWSERS = {
  ChromeHTML: {
    exe: "chrome.exe",
    under: [
      ["ProgramFiles", "Google\\Chrome\\Application"],
      ["ProgramFiles(x86)", "Google\\Chrome\\Application"],
      ["LOCALAPPDATA", "Google\\Chrome\\Application"],
    ],
  },
  MSEdgeHTM: {
    exe: "msedge.exe",
    under: [
      ["ProgramFiles(x86)", "Microsoft\\Edge\\Application"],
      ["ProgramFiles", "Microsoft\\Edge\\Application"],
    ],
  },
};

/**
 * The program of the default browser, when its ProgId is one of
 * APP_BROWSERS and it is found at one of its places, else null. env names
 * the folders; exists(path) says whether a file is there. A Windows path is
 * built as text, never by Node's path, so it reads the same anywhere. Pure.
 */
export function appBrowserPath(progId, env, exists) {
  const browser = Object.hasOwn(APP_BROWSERS, progId ?? "")
    ? APP_BROWSERS[progId]
    : null;
  if (!browser) return null;
  for (const [variable, folder] of browser.under) {
    const base = env[variable];
    // A folder on a drive (X:\...), as Windows sets these; anything else is passed over.
    if (typeof base !== "string" || !/^[A-Za-z]:\\/.test(base)) continue;
    const path = `${base.replace(/\\+$/, "")}\\${folder}\\${browser.exe}`;
    // So by construction; checked, so that no later way of finding it hands over another program.
    if (!path.toLowerCase().endsWith(`\\${browser.exe}`)) continue;
    if (exists(path)) return path;
  }
  return null;
}

/** The Darwin release of macOS 26, the first whose Safari resolves a .localhost name itself. */
export const DARWIN_RESOLVES_LOCALHOST = 25;

/**
 * Whether a Darwin release (os.release(): "24.6.0") is one whose Safari asks
 * the system resolver, and so the network's DNS, for a .localhost name:
 * before 25 (macOS 26), or one that can't be read. Pure.
 */
export function darwinAsksDns(release) {
  const major = Number(/^(\d+)\./.exec(String(release ?? ""))?.[1]);
  return !(major >= DARWIN_RESOLVES_LOCALHOST);
}

/** The macOS browsers that resolve a .localhost name themselves, in the order they are looked for: each one's app bundle. */
export const MAC_BROWSERS = [
  "Google Chrome.app",
  "Microsoft Edge.app",
  "Firefox.app",
];

/**
 * The first of MAC_BROWSERS installed, as its bundle's folder: looked for in
 * /Applications, then in the Applications folder of home (HOME, an absolute
 * path), by the bundle's Contents/Info.plist; null when none is. exists(path)
 * says whether a file is there. Paths are built as text. Pure.
 */
export function macBrowserPath(home, exists) {
  const folders = [
    "/Applications",
    ...(typeof home === "string" && home.startsWith("/")
      ? [`${home.replace(/\/+$/, "")}/Applications`]
      : []),
  ];
  for (const app of MAC_BROWSERS)
    for (const folder of folders) {
      const bundle = `${folder}/${app}`;
      if (exists(`${bundle}/Contents/Info.plist`)) return bundle;
    }
  return null;
}

/** Why the form isn't opened on macOS before 26 with none of MAC_BROWSERS installed. */
export const NO_MAC_BROWSER =
  "on macOS before 26 it opens only in Chrome, Edge or Firefox, which resolve its .localhost name themselves, while Safari there asks the network's DNS; none of them is in /Applications or ~/Applications";

/**
 * The command that opens the form's address: { program, args, hide }, or
 * null when SECRET_PASTE_NO_BROWSER is set (a session with no desktop), or
 * { refused } (why) when no browser that resolves its name is there to open
 * it. With SECRET_PASTE_OPENER, that script, run by node (this Node's own
 * path). On Windows, the app window of the default browser when that is one
 * of APP_BROWSERS and installed; else cmd's start. On macOS 26 or later
 * (release, os.release()), open; before it, open -a with the first of
 * MAC_BROWSERS installed (macBrowserPath), never the default browser. On
 * Linux, xdg-open. hide is the spawn's windowsHide: true for a console
 * program only. progId() gives the default browser's ProgId, or null when it
 * can't be read; it is asked on Windows only. Pure: it reads only what it is
 * given.
 */
export function openCommand({ platform, release, env, url, node, progId, exists }) {
  if (env.SECRET_PASTE_NO_BROWSER) return null;
  if (env.SECRET_PASTE_OPENER)
    return { program: node, args: [env.SECRET_PASTE_OPENER, url], hide: true };
  if (platform === "darwin") {
    if (!darwinAsksDns(release))
      return { program: "open", args: [url], hide: true };
    const app = macBrowserPath(env.HOME, exists);
    return app
      ? { program: "open", args: ["-a", app, url], hide: true }
      : { refused: NO_MAC_BROWSER };
  }
  if (platform !== "win32")
    return { program: "xdg-open", args: [url], hide: true };
  const browser = appBrowserPath(progId(), env, exists);
  return browser
    ? {
        program: browser,
        args: [`--app=${url}`, "--window-size=520,560"],
        hide: false,
      }
    : { program: "cmd", args: ["/c", "start", "", url], hide: true };
}

/** The default browser's ProgId for http, by REG_QUERY with env, or null when it can't be read or its values disagree. */
function readProgId(env) {
  const r = spawnSync(system32("reg.exe"), REG_QUERY, {
    encoding: "utf8",
    windowsHide: true,
    timeout: 5_000,
    env,
  });
  return r.status === 0 ? agreedProgId(r.stdout) : null;
}

/** Whether a file is at the path. */
function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    // Not there, or not to be looked at: no program to start either way.
    return false;
  }
}

/**
 * What secret-run says when nothing opened the form: why, and how the person
 * can open it, never its address or its name.
 */
export const unopenedWords = (why) =>
  `no browser opened the form (${why}), so it wasn't shown, and nothing was run. Its address goes to the browser alone, never to this output. To open it another way, set SECRET_PASTE_OPENER to a Node.js script of yours that opens the address it is given (the self-secret README, Opening the form).`;

/** Why a program that was to open the form couldn't start: its error's code alone, never its words, which may name its arguments. */
const couldNotStart = (err) =>
  `the program that opens it couldn't start: ${err?.code ?? "no code given"}`;

/**
 * Opens the URL as openCommand says, detached and its end unwaited for, with
 * the caller's environment (callerEnv: this process's as it started) less
 * valueVars, the run's value variables (env.mjs, valueVarsOf; without it,
 * those this environment alone names). Resolves { opened: true } once the
 * program has started, or { opened: false, why } when nothing opens it: why
 * says which, and never holds the URL. Nothing is printed. ownEnv (this
 * process's environment), host (its platform and release) and exists (a
 * file's there) are what openCommand reads; a test gives its own.
 */
export function openBrowser(
  url,
  {
    valueVars = valueVarsOf(process.env),
    callerEnv = process.env,
    ownEnv = process.env,
    host = { platform: platform(), release: release() },
    exists = isFile,
  } = {},
) {
  const env = withoutValues(callerEnv, valueVars);
  const command = openCommand({
    platform: host.platform,
    release: host.release,
    env: ownEnv,
    url,
    node: process.execPath,
    progId: () => readProgId(env),
    exists,
  });
  if (!command)
    return Promise.resolve({
      opened: false,
      why: "SECRET_PASTE_NO_BROWSER is set",
    });
  // No browser that resolves the form's name is there: nothing is started.
  if (command.refused)
    return Promise.resolve({ opened: false, why: command.refused });
  return new Promise((resolve) => {
    try {
      const child = spawn(command.program, command.args, {
        env,
        stdio: "ignore",
        detached: true,
        windowsHide: command.hide,
      });
      child.once("spawn", () => resolve({ opened: true }));
      // An error after it started (it has none to give, detached and ignored) changes nothing.
      child.on("error", (err) =>
        resolve({ opened: false, why: couldNotStart(err) }),
      );
      child.unref();
    } catch (err) {
      resolve({ opened: false, why: couldNotStart(err) });
    }
  });
}

const sameNonce = (given, nonce) => {
  const a = Buffer.from(String(given ?? ""));
  const b = Buffer.from(nonce);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Whether given is the token wanted, compared in constant time. A token
 * spent, or not yet drawn (want null), matches nothing.
 */
export const sameToken = (given, want) =>
  typeof want === "string" && typeof given === "string" && sameNonce(given, want);

/** The random bytes of a form's name: 128 bits, as 32 hex digits. */
const NAME_BYTES = 16;

/**
 * A new name for a form, under .localhost, which a browser resolves to this
 * machine: 32 hex digits from the system's random source, new each run, so
 * that no page can have been at its origin before.
 */
export const formName = () =>
  `${randomBytes(NAME_BYTES).toString("hex")}.localhost`;

/** The errors that say this machine has no ::1 to listen on. */
const NO_IPV6 = new Set(["EADDRNOTAVAIL", "EAFNOSUPPORT"]);

/** How many ports are tried for one whose ::1 is free as well. */
const PORT_TRIES = 20;

/** Listens on host at port (0: one the system picks); resolves the port, or rejects with the error. */
function listenOn(server, port, host) {
  return new Promise((resolve, reject) => {
    const failed = (err) => {
      server.off("listening", listening);
      reject(err);
    };
    const listening = () => {
      server.off("error", failed);
      resolve(server.address().port);
    };
    server.once("error", failed);
    server.once("listening", listening);
    server.listen(port, host);
  });
}

/**
 * Servers that answer onRequest on this machine's loopback addresses alone:
 * 127.0.0.1 at a port the system picks, and ::1 at the same port, so that no
 * other program answers the form's name at either address a browser may try
 * for it. A machine with no ::1 has 127.0.0.1 alone; a port whose ::1 is
 * taken is let go, and another tried, up to tries in all; port, when given,
 * is the first one tried (a test's). setup(server) is called on each before
 * it listens. Resolves { servers, port }; rejects with the error that left no
 * port.
 */
export async function listenOnLoopback(
  onRequest,
  { tries = PORT_TRIES, port: first = 0, setup = () => {} } = {},
) {
  const made = () => {
    const server = createServer(onRequest);
    setup(server);
    return server;
  };
  let last = null;
  for (let i = 0; i < tries; i += 1) {
    const v4 = made();
    const port = await listenOn(v4, i === 0 ? first : 0, "127.0.0.1");
    const v6 = made();
    try {
      await listenOn(v6, port, "::1");
      return { servers: [v4, v6], port };
    } catch (err) {
      if (NO_IPV6.has(err.code)) return { servers: [v4], port };
      v4.close();
      last = err;
      if (err.code !== "EADDRINUSE") break;
    }
  }
  throw last;
}

/**
 * Whether a browser marks the request as sent from another page than the
 * form at `here` (its host and port): an Origin other than the form's own,
 * "null" included, or a Sec-Fetch-Site other than same-origin or none.
 */
export function fromAnotherPage(headers, here) {
  const origin = headers.origin;
  if (origin !== undefined && origin !== `http://${here}`) return true;
  const site = headers["sec-fetch-site"];
  return site !== undefined && site !== "same-origin" && site !== "none";
}

/** The values a Cookie header gives the cookie `name`, each as sent. */
export function cookiesNamed(header, name) {
  if (typeof header !== "string") return [];
  return header
    .split(";")
    .map((pair) => pair.trim())
    .filter((pair) => pair.startsWith(`${name}=`))
    .map((pair) => pair.slice(name.length + 1));
}

/** What a later visit to "/" is told once the form has been drawn: that it can't be shown again, never the form. */
const DRAWN =
  "This form is shown once, and it has been shown: it can't be shown again, here or after a reload. If the page that showed it is gone, nothing can be pasted now: the form ends at its time, and nothing runs. Run the command again for a new form.";

/** What a visit to the address after its first is told. */
const OPENED =
  "This address opens the form once, and it has been opened: the form is in the window that opened it first.";

/** Clear-Site-Data's word for everything an origin keeps but its cookies: its service workers, caches and storage. */
const CLEAR_STORAGE = '"storage"';

/**
 * Serves the form until a value passes its check. Resolves with
 *   { status: "ok", value, reached }
 *   { status: "cancelled" } | { status: "empty" }
 *   { status: "timeout" }, with unopened: true when its address was never opened
 *   { status: "bind-error", message }
 *   { status: "no-browser", message }: signal was aborted, its reason the message
 *
 * It listens on this machine's loopback addresses alone (listenOnLoopback),
 * and is reached by a new name (formName) at that port: its address, the
 * only Host it answers, and the host its cookie is kept for. At its time it
 * ends, and its port is let go.
 *
 * check(value) resolves { ok, reason, reached } and never shows the value;
 * without one, any value passes. emptyEnds makes an empty submission end
 * it ("empty") rather than ask again. successText(reached) is what the end
 * says once a value passes. With trim (the default), the value is trimmed,
 * and one without its shape ({ pattern, says }, or none) or with whitespace
 * inside (unless spacesInside) is refused before check is asked. url, an
 * https address its caller has checked (profiles.mjs), is the page where
 * the key is made, linked under the prompt. routes (routesOf) say under the
 * prompt where the value goes. onListening(address) is handed
 * the address, nonce and all, to open; signal, when its caller aborts it
 * (nothing could open that address), ends the form. onHeld() is called when
 * a second press of Submit is held to wait for the check its first began (a
 * test's way to see it).
 *
 * A POST must carry the drawn form's token for its path (t for "/", c for
 * "/cancel"), or it is refused, 403 with no body, and nothing else in it is
 * looked at. A request that asks for JSON (wantsJson: the page's script) is
 * answered { state, words }, never the value: state is "accepted" (200),
 * "refused" (422, words the reason, token the next submit's, the form still
 * open), "cancelled" (200), "closed" (200 for the empty value that ends it
 * with emptyEnds, else 410: the form ended before or while the request was
 * served) or "expired" (410: it ended at its timeout). The refusals before it
 * is served (403, 404, 405, 413) are the same for it as for any request.
 */
export function captureSecret({
  title,
  prompt,
  url = null,
  routes = [],
  note,
  timeoutSec = 300,
  check = null,
  shape = null,
  spacesInside = false,
  trim = true,
  emptyEnds = false,
  signal = null,
  onListening = () => {},
  onRejected = () => {},
  onHeld = () => {},
  successText = (reached) =>
    `Received.${reached ? ` The key reached ${reached}.` : ""} Running the command.`,
}) {
  return new Promise((resolve) => {
    const nonce = randomBytes(24).toString("base64url");
    /** The form's cookie's value, what the nonce is traded for: never in an address. */
    const pass = randomBytes(24).toString("base64url");
    /** The form's own name, new each run: no page can have been at its origin before. */
    const name = formName();
    /** The servers it answers on, once it listens: 127.0.0.1, and ::1 where there is one. */
    let servers = [];
    /** Its name and port, set once it listens: its origin's host, and the only Host it answers. */
    let here = null;
    /** The form's cookie's name, set once it listens: one per port, as a browser keeps cookies by host alone. */
    let cookie = null;
    /** Whether the address has been opened: its nonce is then spent. */
    let traded = false;
    /** Whether the form has been drawn: a GET draws it once. */
    let drawn = false;
    /** The token a submit must carry: the drawn page's, or the one its last refusal handed out; null before the form is drawn. */
    let submitToken = null;
    /** The token a cancel must carry: the drawn page's; null before the form is drawn. */
    let cancelToken = null;
    let finished = false;
    /** The status the form resolved with, once it has. */
    let endedAs = null;
    let lastError = null;
    /** The submit being checked: the token it spent, and its outcome, settled once it is answered; null when none is. */
    let inFlight = null;
    /** What the end says once a value passed: a second press of Submit is answered with it too. */
    let acceptedWords = null;

    const finish = (result) => {
      if (finished) return;
      finished = true;
      endedAs = result.status;
      submitToken = null;
      cancelToken = null;
      clearTimeout(timer);
      closeAll();
      resolve(result);
    };
    /** Stops listening, which lets the port go, and closes what is idle. */
    const closeAll = () => {
      for (const server of servers) {
        server.close();
        server.closeIdleConnections();
      }
    };
    /** When the form's time runs out, by this process's clock: the page is told the time left. */
    const deadline = Date.now() + timeoutSec * 1000;
    const timer = setTimeout(
      () =>
        finish(traded ? { status: "timeout" } : { status: "timeout", unopened: true }),
      timeoutSec * 1000,
    );
    signal?.addEventListener(
      "abort",
      () => finish({ status: "no-browser", message: String(signal.reason) }),
      { once: true },
    );

    /** A page that isn't the form: sandboxed (HEADERS), its words readable, nothing on it able to run or post. */
    const send = (res, status, html, last = false) => {
      res.writeHead(status, {
        ...HEADERS,
        "Content-Type": "text/html; charset=utf-8",
        ...(last ? { Connection: "close" } : {}),
      });
      res.end(html);
    };
    /** A refusal with no body. */
    const bare = (res, status) => {
      res.writeHead(status, { ...HEADERS, ...NO_BODY }).end();
    };
    const backToForm = (res, set = {}) => {
      res.writeHead(303, { ...HEADERS, ...NO_BODY, ...set, Location: "/" });
      res.end();
    };
    /** The answer the page's script reads: the state reached and the words to show, never the value; more, the next token. */
    const sendState = (res, status, state, words, last = false, more = {}) => {
      res.writeHead(status, {
        ...HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        ...(last ? { Connection: "close" } : {}),
      });
      res.end(JSON.stringify({ state, words, ...more }));
    };
    /**
     * Draws the form, with new tokens, which no earlier page holds: the one
     * answer served with FORM_HEADERS. The first draw, as the trade before
     * it, asks the browser to clear whatever its origin keeps.
     */
    const draw = (res, status) => {
      const first = !drawn;
      drawn = true;
      submitToken = newToken();
      cancelToken = newToken();
      res.writeHead(status, {
        ...FORM_HEADERS,
        ...(first ? { "Clear-Site-Data": CLEAR_STORAGE } : {}),
        "Content-Type": "text/html; charset=utf-8",
      });
      res.end(formPage());
    };
    /**
     * The answer to a request the form ended before serving, 410: expired
     * when it ended at its timeout, else closed, saying nothing was run
     * unless a value passed. As JSON for the page's script, else as a page.
     */
    const sendEnded = (res, json) => {
      const state = endedAs === "timeout" ? "expired" : "closed";
      const words =
        state === "expired"
          ? EXPIRED
          : endedAs === "ok"
            ? CLOSED
            : `${CLOSED} Nothing was run.`;
      if (json) sendState(res, 410, state, words, true);
      else send(res, 410, endPage(words), true);
    };
    /**
     * Asks again, lastError saying why: as JSON for the page's script, with
     * the next submit's token, else by drawing the form again in this answer.
     */
    const askAgain = (res, json) =>
      json
        ? sendState(res, 422, "refused", lastError, false, {
            token: submitToken,
          })
        : draw(res, 422);
    const withPass = (req) =>
      cookiesNamed(req.headers.cookie, cookie).some((v) => sameNonce(v, pass));
    const formPage = () =>
      page(
        title,
        `<h1>${htmlEscape(shownText(title))}</h1>
<p>${htmlEscape(shownText(prompt))}</p>
${url ? `<p><a href="${htmlEscape(url)}" target=_blank rel="noopener noreferrer">Make one at ${htmlEscape(new URL(url).host)}</a> (opens in a new tab)</p>\n` : ""}${routesHtml(routes)}<p id=error class=error role=alert${lastError ? `>${htmlEscape(lastError)}` : " hidden>"}</p>
<form method=post action="/">
<input name=v type=text aria-label="${htmlEscape(shownText(title))}" autocomplete=off autocapitalize=off autocorrect=off spellcheck=false autofocus required aria-describedby=status data-left=${Math.max(0, deadline - Date.now())}${trim ? ` data-trim=1${shape ? ` data-pattern="${htmlEscape(shape.pattern)}" data-says="${htmlEscape(shape.says)}"` : ""}${spacesInside ? " data-spaces=1" : ""}` : ""}>
<input type=hidden name=t value="${submitToken}">
<input type=hidden name=c value="${cancelToken}">
<p id=status class=status role=status aria-live=polite></p>
<div class=row><button type=submit>Submit</button><button type=submit class=secondary formaction="/cancel" formnovalidate>Cancel</button></div>
</form>
${note ? `<p class=note>${htmlEscape(note)}</p>` : ""}
<script>${SCRIPT}</script>`,
      );
    const endPage = (text) =>
      page(title, `<h1>${htmlEscape(shownText(title))}</h1><p>${htmlEscape(text)}</p>`);

    const onRequest = (req, res) => {
      // Its own name and port, exactly: never 127.0.0.1, localhost, ::1 or another name.
      if (here === null || req.headers.host !== here) return bare(res, 403);
      if (req.method === "POST" && fromAnotherPage(req.headers, here))
        return bare(res, 403);
      // A target that is no address is nothing the form has.
      if (!URL.canParse(req.url, `http://${here}`)) return bare(res, 404);
      const url = new URL(req.url, `http://${here}`);
      const json = wantsJson(req.headers);
      if (finished) {
        // The page's script, its window still open, is told the form has ended; anything else
        // finds nothing, as before.
        if (json && withPass(req)) return sendEnded(res, true);
        return bare(res, 404);
      }
      // The address handed to the browser. Its first GET trades the nonce for the cookie; after
      // that, the browser holding the cookie is sent on to "/", and anything else is told it was
      // opened, on a sandboxed page.
      if (url.searchParams.has("n")) {
        if (req.method !== "GET" || url.pathname !== "/") return bare(res, 404);
        if (traded) {
          if (withPass(req)) return backToForm(res);
          return send(res, 404, endPage(OPENED));
        }
        if (!sameNonce(url.searchParams.get("n"), nonce)) return bare(res, 404);
        traded = true;
        // The cookie is kept for the form's own name alone (no Domain); whatever the origin keeps besides is cleared.
        return backToForm(res, {
          "Set-Cookie": `${cookie}=${pass}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.ceil(timeoutSec)}`,
          "Clear-Site-Data": CLEAR_STORAGE,
        });
      }
      if (!withPass(req)) return bare(res, 404);
      // The form is drawn once; a later visit is told it can't be shown again, and gets no form and no token.
      if (url.pathname === "/" && req.method === "GET")
        return drawn ? send(res, 409, endPage(DRAWN)) : draw(res, 200);
      if (req.method !== "POST" || (url.pathname !== "/" && url.pathname !== "/cancel"))
        return bare(res, 405);
      const cancel = url.pathname === "/cancel";

      const chunks = [];
      let size = 0;
      req.on("data", (c) => {
        // Answered already: what was still on its way is let go.
        if (size > MAX_BODY) return;
        size += c.length;
        if (size > MAX_BODY) {
          bare(res, 413);
          req.destroy();
        } else chunks.push(c);
      });
      req.on("end", async () => {
        if (size > MAX_BODY) return;
        // Ended while the body came in (a second POST after a first passed, say): answered, not left waiting.
        if (finished) return sendEnded(res, json);
        const fields = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
        // Only the drawn form's token for this path is taken; without it, nothing in the request is
        // looked at, and the form stays as it was.
        if (cancel) {
          if (!sameToken(fields.get("c"), cancelToken)) return bare(res, 403);
          if (json) sendState(res, 200, "cancelled", CANCELLED, true);
          else send(res, 200, endPage(CANCELLED), true);
          return finish({ status: "cancelled" });
        }
        // Without script, a second press of Submit while the first is being checked sends the same page
        // again, its token the one that check spent: it is answered once that check is, with its outcome
        // (the form drawn again, or the end), so the form isn't lost. Nothing in it is taken.
        const spent = fields.get("t");
        if (!json && inFlight !== null && sameToken(spent, inFlight.token)) {
          const outcome = inFlight.outcome;
          onHeld();
          await outcome;
          if (!finished) return draw(res, 422);
          if (endedAs === "ok")
            return send(res, 200, endPage(`${acceptedWords} You can close this window.`), true);
          return sendEnded(res, false);
        }
        if (!sameToken(spent, submitToken)) return bare(res, 403);
        // Spent as it is taken: the next one goes out only in the answer that leaves the form open.
        submitToken = newToken();
        const raw = fields.get("v") ?? "";
        const pasted = trim
          ? trimNotes(raw)
          : { value: raw, found: "", inside: false };
        const value = pasted.value;
        if (!value) {
          if (emptyEnds) {
            const words = "Empty value. Nothing was run.";
            if (json) sendState(res, 200, "closed", words, true);
            else send(res, 200, endPage(words), true);
            return finish({ status: "empty" });
          }
          lastError = "Nothing was pasted.";
          return askAgain(res, json);
        }
        if (trim) {
          const shaped = shapeVerdict(value, shape, spacesInside);
          if (!shaped.ok) {
            lastError = `${shaped.words} Nothing was checked.`;
            onRejected(shaped.words);
            return askAgain(res, json);
          }
        }
        let settle = () => {};
        inFlight = {
          token: spent,
          outcome: new Promise((r) => {
            settle = r;
          }),
        };
        let result;
        try {
          result = check ? await check(value) : { ok: true, reached: null };
        } catch {
          // What a failed check threw may quote the value; say only that it failed.
          result = { ok: false, reason: "the check itself failed" };
        }
        try {
          if (finished) return sendEnded(res, json);
          if (!result.ok) {
            lastError = `That key didn't work: ${result.reason}`;
            onRejected(result.reason);
            return askAgain(res, json);
          }
          const words = `${pasted.found ? `Trimmed ${pasted.found}. ` : ""}${successText(result.reached)}`;
          acceptedWords = words;
          if (json) sendState(res, 200, "accepted", words, true);
          else send(res, 200, endPage(`${words} You can close this window.`), true);
          finish({ status: "ok", value, reached: result.reached ?? null });
        } finally {
          // Answered: a second press waiting on it is answered next.
          inFlight = null;
          settle();
        }
      });
    };

    listenOnLoopback(onRequest, { setup: ownAnswers }).then(
      ({ servers: listening, port }) => {
        servers = listening;
        for (const server of servers)
          server.on("error", (err) =>
            finish({ status: "bind-error", message: err.message }),
          );
        // Ended while it was finding a port (its time, or nothing to open it): it listens no longer.
        if (finished) return closeAll();
        here = `${name}:${port}`;
        cookie = `secret-run-${port}`;
        onListening(`http://${here}/?n=${nonce}`);
      },
      (err) => finish({ status: "bind-error", message: err.message }),
    );
  });
}
