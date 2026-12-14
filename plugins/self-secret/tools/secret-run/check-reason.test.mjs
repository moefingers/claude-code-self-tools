// What a URL check says when it fails. A request that can't be built has words of its own, and a held
// check adds nothing to them. Any other failure but a timeout names the error's code, its own or else
// its cause's, when that is capitals, digits and underscores, and else "fetch failed". No answer in
// time names the host and the time waited. An answer, and what the key reached, give the service's
// status and message, and the template. A check whose method, headers or timeout no request can take
// is refused as its profile loads.
//
// The values are made up at run time, and each test compares them here and reports true or false.
// Every request goes to a stand-in at 127.0.0.1.
//
//   node --test plugins/self-secret/tools/secret-run/check-reason.test.mjs

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { HELD_DIRECT } from "./broker.mjs";
import { assertCheckable, runCheck } from "./check.mjs";
import { htmlEscape } from "./form.mjs";
import { redactor } from "./redact.mjs";
import {
  SECRET_RUN,
  WRONG,
  cancelUrl,
  defaultRoot,
  launch,
  page,
  post,
  profilesFile,
  rootedCli,
  scratch,
  watch,
  withOpener,
} from "./testkit.mjs";

/** What a request that can't be built says, for a check's address. */
const unmade = (url) =>
  `this key couldn't be checked with ${new URL(url).host}; check that it was copied whole, then paste it again`;
/** What a failure after it is built says, for a check's address and what stands for its error. */
const unreached = (url, said) =>
  `couldn't reach ${new URL(url).host} (${said})`;
/** What no answer in time says, for a check's address and the seconds waited. */
const unanswered = (url, seconds) =>
  `no answer from ${new URL(url).host} within ${seconds} s; check the connection and the key, then paste it again`;

const part = () => `madeup${randomBytes(6).toString("hex")}`;

/** Whether the text shows any of the parts. */
const shows = (text, parts) =>
  parts.some((one) => String(text).includes(one));

/** A stand-in for a check's endpoint, which counts what it is asked: answer(res) answers each request, or doesn't. */
async function endpoint(answer) {
  const seen = { asked: 0 };
  const server = createServer((req, res) => {
    seen.asked++;
    answer(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}/key`,
    seen,
    close: () =>
      new Promise((r) => {
        server.close(r);
        server.closeAllConnections();
      }),
  };
}

/** A check of this address, its header with the value in it. */
const checkOf = (url, more = {}) => ({
  type: "http",
  url,
  headers: { Authorization: "Bearer {value}" },
  ...more,
});

let tmp;
let state;
before(() => {
  tmp = scratch();
  state = join(tmp.dir, "state");
});
after(() => tmp.cleanup());

/** Codes of characters a header value can't hold. */
const UNSENDABLE = [0, 10, 13, 256, 8364];

test("a value a header can't hold gets the words of a request that can't be built, and the endpoint is asked nothing", async () => {
  const there = await endpoint((res) => res.writeHead(200).end("{}"));
  try {
    for (const code of UNSENDABLE) {
      const parts = [part(), part()];
      const value = parts.join(String.fromCharCode(code));
      const { ok, reason } = await runCheck(
        checkOf(there.url),
        value,
        redactor(value).scrub,
      );
      assert.deepEqual(
        {
          code,
          ok,
          fixed: reason === unmade(there.url),
          shown: shows(reason, parts),
          asked: there.seen.asked,
        },
        { code, ok: false, fixed: true, shown: false, asked: 0 },
      );
    }
  } finally {
    await there.close();
  }
});

test("a failure after the request is built names a code of capitals, digits and underscores, its own or its cause's, and else fetch failed", async () => {
  const value = part();
  const planted = part();
  const real = globalThis.fetch;
  const url = "http://127.0.0.1:9/key";
  /** What fetch fails with, and what the words should then name. */
  const cases = [
    [{ cause: { code: "ECONNREFUSED" } }, "ECONNREFUSED"],
    [{ code: "UND_ERR_SOCKET" }, "UND_ERR_SOCKET"],
    [{ code: "not plain", cause: { code: "E2BIG" } }, "E2BIG"],
    [{ code: "X".repeat(40) }, "X".repeat(40)],
    [{ code: "X".repeat(41) }, "fetch failed"],
    [{ code: "ECONN REFUSED" }, "fetch failed"],
    [{ code: "ECONN-REFUSED" }, "fetch failed"],
    [{ code: "econnrefused" }, "fetch failed"],
    [{ code: `${"ECONNREFUSED"}\n` }, "fetch failed"],
    [{ code: 20 }, "fetch failed"],
    [{ code: planted, cause: { code: planted } }, "fetch failed"],
    // Text shaped like a code in its message, or its cause's, alone.
    [{ message: "ECONNREFUSED" }, "fetch failed"],
    [{ cause: { message: "ECONNREFUSED" } }, "fetch failed"],
    [{}, "fetch failed"],
  ];
  const errorOf = ({ cause, ...own }) =>
    Object.assign(new TypeError(planted), { name: planted }, own, {
      ...(cause
        ? { cause: Object.assign(new Error(planted), { name: planted }, cause) }
        : {}),
    });
  try {
    for (const [n, [what, said]] of cases.entries())
      for (const fails of [
        () => Promise.reject(errorOf(what)),
        () => {
          throw errorOf(what);
        },
      ]) {
        globalThis.fetch = fails;
        const { ok, reason } = await runCheck(
          checkOf(url),
          value,
          redactor(value).scrub,
        );
        assert.deepEqual(
          {
            n,
            ok,
            words: reason === unreached(url, said),
            shown: shows(reason, [planted, value]),
          },
          { n, ok: false, words: true, shown: false },
        );
      }
  } finally {
    globalThis.fetch = real;
  }
});

test("a host that can't be reached is named, with a plain code or fetch failed", async () => {
  const there = await endpoint(() => {});
  await there.close();
  const value = part();
  const { ok, reason } = await runCheck(
    checkOf(there.url),
    value,
    redactor(value).scrub,
  );
  const { host } = new URL(there.url);
  assert.deepEqual(
    {
      ok,
      words:
        String(reason).startsWith(`couldn't reach ${host} (`) &&
        /\(([A-Z0-9_]{1,40}|fetch failed)\)$/.test(String(reason)),
    },
    { ok: false, words: true },
  );
});

test("no answer in time names the host and the seconds waited", async () => {
  const value = part();
  const planted = part();
  const real = globalThis.fetch;
  const url = "http://127.0.0.1:9/key";
  const timedOut = () =>
    Object.assign(new Error(planted), {
      name: "TimeoutError",
      code: "ETIMEDOUT",
      cause: Object.assign(new Error(planted), { code: planted }),
    });
  try {
    const said = [];
    for (const [seconds, fails] of [
      [undefined, () => Promise.reject(timedOut())],
      [2, () => Promise.reject(timedOut())],
      [3, () => {
        throw timedOut();
      }],
    ]) {
      globalThis.fetch = fails;
      const { ok, reason } = await runCheck(
        checkOf(url, seconds === undefined ? {} : { timeoutSeconds: seconds }),
        value,
        redactor(value).scrub,
      );
      said.push({
        ok,
        words: reason === unanswered(url, seconds ?? 15),
        shown: shows(reason, [planted, value]),
      });
    }
    assert.deepEqual(
      said,
      Array(3).fill({ ok: false, words: true, shown: false }),
    );
  } finally {
    globalThis.fetch = real;
  }
});

test("an answer, what the key reached, and no answer in time are said with the status and message, the template, and the time waited", async () => {
  const value = part();
  const { scrub } = redactor(value);
  let answer = () => {};
  const there = await endpoint((res) => answer(res));
  try {
    answer = (res) => res.writeHead(401).end('{"message":"not this one"}');
    const refused = await runCheck(checkOf(there.url), value, scrub);
    answer = (res) => res.writeHead(200).end('{"name":"stand-in"}');
    const passed = await runCheck(
      checkOf(there.url, { reached: "the {name}" }),
      value,
      scrub,
    );
    answer = () => {};
    const late = await runCheck(
      checkOf(there.url, { timeoutSeconds: 0.5 }),
      value,
      scrub,
    );
    assert.deepEqual(
      [refused, passed, late].map(({ ok, reason, reached }) => ({
        ok,
        said: reason ?? reached,
      })),
      [
        {
          ok: false,
          said: `${new URL(there.url).host} answered 401 Unauthorized: not this one`,
        },
        { ok: true, said: "the stand-in" },
        { ok: false, said: unanswered(there.url, 0.5) },
      ],
    );
  } finally {
    await there.close();
  }
});

/** The ways a URL check is run: each one's arguments before the command. */
const WAYS = {
  "a generic run": (url) => [
    "generic",
    "--prompt",
    "Paste the stand-in key",
    "--check-url",
    url,
    "--check-header",
    "Authorization: Bearer {value}",
  ],
  "a profile's run": (url) => [
    "stand-in",
    "--profiles",
    profilesFile(tmp.dir, url),
  ],
  "a hold": (url) => [
    "stand-in",
    "--profiles",
    profilesFile(tmp.dir, url),
    "--hold",
    "1",
  ],
};

for (const [way, args] of Object.entries(WAYS))
  test(`${way}: a value a header can't hold gets the words of a request that can't be built, in the form and from secret-run, and nothing runs`, { timeout: 90_000 }, async () => {
    const there = await endpoint((res) => res.writeHead(200).end("{}"));
    const cli = launch(
      SECRET_RUN,
      [...args(there.url), "--", process.execPath, "-e", "console.log('ran')"],
      { home: state },
    );
    try {
      const url = await cli.formUrl();
      let shown = "";
      const parts = [];
      let inForm = 0;
      // Not a line break: the form itself refuses one inside a key.
      const codes = UNSENDABLE.filter((code) => code !== 10 && code !== 13);
      for (const code of codes) {
        const two = [part(), part()];
        parts.push(...two);
        await post(url, { v: two.join(String.fromCharCode(code)) });
        const { body } = await page(url);
        shown += body;
        if (body.includes(htmlEscape(unmade(there.url)))) inForm++;
      }
      await post(cancelUrl(url), {});
      const { code, stdout, stderr } = await cli.done;
      assert.deepEqual(
        {
          inForm,
          said: stderr.split(
            `secret-run: that key didn't work (${unmade(there.url)}); the form asks again.`,
          ).length - 1,
          asked: there.seen.asked,
          shown: shows(shown + stdout + stderr, parts),
          ran: stdout.includes("ran"),
          code,
        },
        {
          inForm: codes.length,
          said: codes.length,
          asked: 0,
          shown: false,
          ran: false,
          code: 1,
        },
      );
    } finally {
      if (cli.child.exitCode === null) cli.child.kill();
      await cli.done;
      await there.close();
    }
  });

/** What a check whose request no value could build is refused with, as its profile loads. */
const UNBUILDABLE =
  "a check's method, header names and values, and timeoutSeconds must be ones a request can take";

test("a check whose method, headers or timeout no request can take is refused as it is checked", () => {
  const url = "http://127.0.0.1:9/key";
  const said = (check) => {
    try {
      assertCheckable(check);
      return "taken";
    } catch (err) {
      return err.message === UNBUILDABLE ? "refused" : "refused otherwise";
    }
  };
  const cases = [
    [checkOf(url), "taken"],
    [checkOf(url, { method: "POST" }), "taken"],
    [checkOf(url, { timeoutSeconds: 0.5 }), "taken"],
    [checkOf(url, { method: "NOT A METHOD" }), "refused"],
    [checkOf(url, { headers: { "Not A Name": "{value}" } }), "refused"],
    [
      checkOf(url, {
        headers: { Authorization: `Bearer {value}${String.fromCharCode(10)}x` },
      }),
      "refused",
    ],
    [checkOf(url, { timeoutSeconds: -1 }), "refused"],
    [checkOf(url, { timeoutSeconds: "soon" }), "refused"],
    [checkOf(url, { timeoutSeconds: 1e10 }), "refused"],
  ];
  assert.deepEqual(
    cases.map(([check]) => said(check)),
    cases.map(([, want]) => want),
  );
});

test("secret-run refuses such a check as its profile loads, in the profile's own words, before any form", { timeout: 60_000 }, async () => {
  const there = await endpoint((res) => res.writeHead(200).end("{}"));
  try {
    const byFlags = await launch(
      SECRET_RUN,
      [
        "generic",
        "--prompt",
        "Paste the stand-in key",
        "--check-url",
        there.url,
        "--check-header",
        "Not A Name: {value}",
        "--timeout",
        "5",
        "--",
        process.execPath,
        "-e",
        "",
      ],
      { home: state },
    ).done;
    const file = profilesFile(
      tmp.dir,
      there.url,
      { check: { type: "http", url: there.url, method: "NOT A METHOD" } },
      "unbuildable.json",
    );
    const byProfile = await launch(
      SECRET_RUN,
      ["stand-in", "--profiles", file, "--timeout", "5", "--", process.execPath, "-e", ""],
      { home: state },
    ).done;
    assert.deepEqual(
      [
        ["generic", byFlags],
        ["stand-in", byProfile],
      ].map(([name, { code, stderr }]) => ({
        code,
        words: stderr.includes(`secret-run: the ${name} profile: ${UNBUILDABLE}`),
        form: stderr.includes("?n="),
      })),
      Array(2).fill({ code: 64, words: true, form: false }),
    );
    assert.equal(there.seen.asked, 0, "the endpoint was asked nothing");
  } finally {
    await there.close();
  }
});

/** The proxy variables, in both cases: a test sets them alone. */
const PROXY_NAMES = ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY"].flatMap(
  (name) => [name, name.toLowerCase()],
);

test("a held check that goes without its caller's proxy adds that to an answer's words, and nothing to a request that can't be built", { timeout: 90_000 }, async () => {
  let proxied = 0;
  const proxy = createServer((req, res) => {
    proxied++;
    res.writeHead(502).end();
  });
  proxy.on("connect", (req, socket) => {
    proxied++;
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  const there = await endpoint((res) => res.writeHead(401).end("{}"));
  const file = join(tmp.dir, "held-direct.json");
  writeFileSync(
    file,
    JSON.stringify({
      "takes-no-proxy": {
        envVar: "NO_PROXY",
        prompt: "Paste it.",
        check: { type: "command", argv: [process.execPath, "-e", ""] },
      },
      "held-direct": {
        envVar: "HELD_DIRECT_KEY",
        prompt: "Paste it.",
        check: { type: "http", url: there.url, headers: { Authorization: "Bearer {value}" } },
      },
    }),
    { mode: 0o600 },
  );
  // As a caller whose Node uses its proxy, with this machine left out of it by NO_PROXY.
  const env = withOpener({
    ...process.env,
    SELF_SECRET_HOME: state,
  });
  for (const name of PROXY_NAMES) delete env[name];
  Object.assign(env, {
    NODE_USE_ENV_PROXY: "1",
    HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}`,
    NO_PROXY: "127.0.0.1",
  });
  const cli = watch(
    spawn(
      process.execPath,
      [rootedCli(defaultRoot()), "held-direct", "--profiles", file, "--hold", "1", "--", process.execPath, "-e", ""],
      { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    ),
    env,
  );
  try {
    const url = await cli.formUrl();
    await post(url, { v: WRONG });
    const answered = (await page(url)).body;
    const parts = [part(), part()];
    await post(url, { v: parts.join(String.fromCharCode(0)) });
    const unbuilt = (await page(url)).body;
    await post(cancelUrl(url), {});
    const { code, stdout, stderr } = await cli.done;
    assert.deepEqual(
      {
        answeredDirect: answered.includes(htmlEscape(`; ${HELD_DIRECT}`)),
        unbuiltWords: unbuilt.includes(htmlEscape(unmade(there.url))),
        unbuiltDirect: unbuilt.includes(htmlEscape(HELD_DIRECT)),
        said: stderr.includes(
          `secret-run: that key didn't work (${unmade(there.url)}); the form asks again.`,
        ),
        shown: shows(answered + unbuilt + stdout + stderr, parts),
        proxied,
        code,
      },
      {
        answeredDirect: true,
        unbuiltWords: true,
        unbuiltDirect: false,
        said: true,
        shown: false,
        proxied: 0,
        code: 1,
      },
    );
  } finally {
    if (cli.child.exitCode === null) cli.child.kill();
    await cli.done;
    await there.close();
    proxy.closeAllConnections();
    await new Promise((r) => proxy.close(r));
  }
});
