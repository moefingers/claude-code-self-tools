// An HTTP check sends the pasted value in its headers and, encoded, in its address, and the command
// gets the value that passed its check.
//
// The values are made up at run time, and each test compares them here and reports true or false.
// Every request goes to a stand-in at 127.0.0.1.
//
//   node --test plugins/self-secret/tools/secret-run/check-header.test.mjs

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { runCheck } from "./check.mjs";
import { MASK, redactor } from "./redact.mjs";
import {
  SECRET_RUN,
  launch,
  page,
  post,
  profilesFile,
  scratch,
} from "./testkit.mjs";

/** Character codes that go inside the made-up values. */
const INSIDE = [
  [36, 36],
  [36, 38],
  [36, 96],
  [36, 39],
  [36, 49],
  [36, 48, 49],
  [36, 49, 48],
  [36, 60, 97, 62],
];

/** A made-up value with these inside it, and its other parts. */
function madeUp(...inside) {
  const parts = [...inside, []].map(
    () => `madeup${randomBytes(6).toString("hex")}`,
  );
  const value = parts
    .map((part, i) => part + String.fromCharCode(...(inside[i] ?? [])))
    .join("");
  return { value, parts };
}

/** Each alone, then several together. A failed test names its case by its place here. */
const CASES = [
  ...INSIDE.map((codes) => madeUp(codes)),
  madeUp(...INSIDE),
  madeUp(...[...INSIDE].reverse()),
  madeUp(INSIDE.flat()),
  madeUp([36, ...INSIDE[0], ...INSIDE[1]], [36, ...INSIDE[2], ...INSIDE[3]]),
];

/** Whether the text shows any of the parts. */
const shows = (text, parts) =>
  parts.some((part) => String(text).includes(part));

/** A stand-in for a check's endpoint: answer(req) gives each request's { status, body }. */
async function endpoint(answer) {
  const server = createServer((req, res) => {
    const { status, body = {} } = answer(req);
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}/key`,
    close: () =>
      new Promise((r) => {
        server.close(r);
        server.closeAllConnections();
      }),
  };
}

/** Says whether the variable its first word names holds what its second word is the hash of. */
const SAME = `
import { createHash } from "node:crypto";
const got = process.env[process.argv[2]] ?? "";
console.log("same " + (createHash("sha256").update(got).digest("hex") === process.argv[3]));
`;

let tmp;
let same;
let state;
before(() => {
  tmp = scratch();
  same = tmp.file("same.mjs", SAME);
  state = join(tmp.dir, "state");
});
after(() => tmp.cleanup());

test("a header holds the value at each {value}, and the address reads back as the value", async () => {
  let got = null;
  const there = await endpoint((req) => {
    got = {
      once: req.headers.authorization,
      twice: req.headers["x-twice"],
      address: new URL(req.url, "http://127.0.0.1").searchParams.get("k"),
    };
    return { status: 200 };
  });
  try {
    for (const [n, { value }] of CASES.entries()) {
      got = null;
      const { ok } = await runCheck(
        {
          type: "http",
          url: `${there.url}?k={value}`,
          headers: {
            Authorization: "Bearer {value}",
            "X-Twice": "{value}.{value}",
          },
        },
        value,
        redactor(value).scrub,
      );
      assert.deepEqual(
        {
          n,
          ok,
          once: got?.once === `Bearer ${value}`,
          twice: got?.twice === `${value}.${value}`,
          address: got?.address === value,
        },
        { n, ok: true, once: true, twice: true, address: true },
      );
    }
  } finally {
    await there.close();
  }
});

test("a header an answer says back is masked, in the reason and in what the key reached", async () => {
  const there = await endpoint((req) =>
    req.url.endsWith("/refused")
      ? { status: 401, body: { message: req.headers.authorization } }
      : { status: 200, body: { name: req.headers.authorization } },
  );
  try {
    for (const [n, { value, parts }] of CASES.entries()) {
      const at = (path) =>
        runCheck(
          {
            type: "http",
            url: `${there.url}${path}`,
            headers: { Authorization: "Bearer {value}" },
            reached: "{name}",
          },
          value,
          redactor(value).scrub,
        );
      const refused = await at("/refused");
      const passed = await at("/passed");
      assert.deepEqual(
        {
          n,
          refused: refused.ok,
          reason: String(refused.reason).endsWith(`: Bearer ${MASK}`),
          inReason: shows(refused.reason, parts),
          passed: passed.ok,
          reached: passed.reached === `Bearer ${MASK}`,
          inReached: shows(passed.reached, parts),
        },
        {
          n,
          refused: false,
          reason: true,
          inReason: false,
          passed: true,
          reached: true,
          inReached: false,
        },
      );
    }
  } finally {
    await there.close();
  }
});

/** The ways a check's header is sent: each one's arguments before the command, and the variable its value is in. */
const WAYS = {
  "a generic run": (url) => [
    [
      "generic",
      "--prompt",
      "Paste the stand-in key",
      "--check-url",
      url,
      "--check-header",
      "Authorization: Bearer {value}",
    ],
    "SECRET",
  ],
  "a profile's run": (url) => [
    ["stand-in", "--profiles", profilesFile(tmp.dir, url)],
    "STAND_IN_KEY",
  ],
  "a hold": (url) => [
    ["stand-in", "--profiles", profilesFile(tmp.dir, url), "--hold", "1"],
    "STAND_IN_KEY",
  ],
};

for (const [way, made] of Object.entries(WAYS))
  test(`${way}: the command gets the value that passed its check, and the output shows none of it`, { timeout: 90_000 }, async () => {
    const { value, parts } = madeUp(...INSIDE);
    // It refuses the first request whatever it has, and says back what each one had.
    let asked = 0;
    const there = await endpoint((req) => {
      const said = req.headers.authorization;
      return ++asked > 1 && said === `Bearer ${value}`
        ? { status: 200, body: { project: { id: "made-up", name: said } } }
        : { status: 401, body: { message: said } };
    });
    const [args, name] = made(there.url);
    const hash = createHash("sha256").update(value).digest("hex");
    const cli = launch(
      SECRET_RUN,
      [...args, "--", process.execPath, same, name, hash],
      { home: state },
    );
    try {
      const url = await cli.formUrl();
      await post(url, { v: value });
      const refused = (await page(url)).body;
      const accepted = await post(url, { v: value });
      if (accepted.status !== 200) cli.child.kill();
      const { code, stdout, stderr } = await cli.done;
      assert.deepEqual(
        {
          refused: refused.includes("answered 401 Unauthorized"),
          accepted: accepted.status,
          code,
          same: /^same true\r?$/m.test(stdout),
          shown: shows(refused + accepted.body + stdout + stderr, parts),
        },
        { refused: true, accepted: 200, code: 0, same: true, shown: false },
      );
    } finally {
      if (cli.child.exitCode === null) cli.child.kill();
      await cli.done;
      if (way === "a hold")
        await launch(SECRET_RUN, ["--end-hold", "stand-in"], { home: state })
          .done;
      await there.close();
    }
  });
