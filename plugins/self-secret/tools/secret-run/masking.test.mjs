// What the masking masks, and where it cuts output, one rule to a test. Masking that can't be set up,
// or fails, says fixed words and lets nothing more out. A masking is used only for the value it was
// set up for.
//
// The values are made up at run time, and each test compares them here and reports true or false.
//
//   node --test plugins/self-secret/tools/secret-run/masking.test.mjs

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { inspect } from "node:util";
import * as redact from "./redact.mjs";

const { MASK, needlesOf, redactor } = redact;

/** What make gives, or null if it throws. */
function quietly(make) {
  try {
    return make();
  } catch {
    return null;
  }
}

const PATTERNS = ["zz[0-9]+", "q.q"];

/** A stream's every write, and how many there had been after each chunk; null when it throws. */
const streamed = (red, chunks, opts) =>
  quietly(() => {
    const out = [];
    const counts = [];
    const stream = red.lines((b) => out.push(Buffer.from(b)), opts);
    for (const chunk of chunks) {
      stream.push(Buffer.from(chunk));
      counts.push(out.length);
    }
    stream.end();
    return { out, counts };
  });

/** Whether a stream wrote these, text or bytes, one for one. */
const wrote = (got, want) =>
  got !== null &&
  got.out.length === want.length &&
  got.out.every((one, i) => one.equals(Buffer.from(want[i])));

/** The bytes in pieces of at most `most` each. */
function inPieces(pick, bytes, most) {
  const pieces = [];
  for (let at = 0; at < bytes.length;) {
    const n = 1 + pick(most);
    pieces.push(bytes.subarray(at, at + n));
    at += n;
  }
  return pieces;
}

const hex = (n) => randomBytes(n).toString("hex");
/**
 * A made-up key of 16 characters: "madeup" and ten hex digits. Its forms that are needles begin with
 * m, M, b, 1, t or 6, whatever the digits, so x, y, k, w, z, spaces and line ends are never the start
 * of one.
 */
const key = () => `madeup${hex(5)}`;
/** Two different letters of w, x, y and z. */
function twoLetters() {
  const letters = ["w", "x", "y", "z"];
  const first = letters.splice(randomBytes(1)[0] % 4, 1)[0];
  return [first, letters[randomBytes(1)[0] % 3]];
}

test("a form between other text is masked as one, and the text around it is kept", () => {
  const value = key();
  const red = redactor(value);
  const bytes = Buffer.from(value, "utf8");
  const forms = [
    value,
    value.toUpperCase(),
    bytes.toString("base64"),
    bytes.toString("base64").replace(/=+$/, ""),
    bytes.toString("hex"),
    bytes.toString("hex").toUpperCase(),
    Buffer.from(value, "utf16le").toString("latin1"),
  ];
  assert.deepEqual(
    forms.map((form) => quietly(() => red.scrub(`x ${form} y`) === `x ${MASK} y`)),
    forms.map(() => true),
  );
});

test("where two matches overlap, the first is masked, and the search goes on after its end", () => {
  const [p, q] = twoLetters();
  const red = redactor(`${p}${q}${p}`);
  assert.deepEqual(
    [
      red.scrub(`${p}${q}${p}${q}${p}`) === `${MASK}${q}${p}`,
      red.scrub(`${p}${q}${p}${q}${p}${q}${p}`) === `${MASK}${q}${MASK}`,
    ],
    [true, true],
  );
});

test("of the forms that begin at one place, the longest is masked whole", () => {
  const [first, second] = [`madeup${hex(3)}`, `wadeup${hex(3)}`];
  const red = redactor(`${first}\n${second}`);
  assert.deepEqual(
    [
      red.scrub(`x ${first}\n${second} y`) === `x ${MASK} y`,
      red.scrub(`x ${second}\n${first} y`) === `x ${MASK}\n${MASK} y`,
    ],
    [true, true],
  );
});

test("a form that arrives a byte at a time goes out masked when its line ends, and nothing goes out before", () => {
  const value = key();
  const bytes = Buffer.from(`x ${value} y\n`);
  const got = streamed(
    redactor(value),
    [...bytes].map((b) => [b]),
  );
  assert.deepEqual(
    {
      wrote: wrote(got, [`x ${MASK} y\n`]),
      counts: got?.counts,
    },
    {
      wrote: true,
      counts: [...bytes].map((b, i) => (i === bytes.length - 1 ? 1 : 0)),
    },
  );
});

test("the start of a value that spans lines is held until the rest of it arrives", () => {
  const [first, second] = [`madeup${hex(3)}`, `wadeup${hex(3)}`];
  const got = streamed(redactor(`${first}\n${second}`), [
    `k: ${first}\n`,
    `${second}\n`,
  ]);
  assert.deepEqual(
    { wrote: wrote(got, ["k: ", `${MASK}\n`]), counts: got?.counts },
    { wrote: true, counts: [1, 2] },
  );
});

test("a line longer than maxLine goes out up to the start of a form still arriving", () => {
  const value = key();
  const got = streamed(
    redactor(value),
    [`${"x".repeat(12)}${value.slice(0, 5)}`, `${value.slice(5)}yy`],
    { maxLine: 16 },
  );
  assert.deepEqual(
    { wrote: wrote(got, ["x".repeat(12), `${MASK}yy`]), counts: got?.counts },
    { wrote: true, counts: [1, 2] },
  );
});

test("a line that isn't UTF-8 is masked byte for byte, and a line of text in the same output as text", () => {
  const value = key();
  const got = streamed(redactor(value), [
    Buffer.concat([
      Buffer.from([0xff, 0x20]),
      Buffer.from(`${value}\n${value}\n`),
    ]),
  ]);
  assert.deepEqual(
    {
      wrote: wrote(got, [
        Buffer.concat([Buffer.from([0xff, 0x20]), Buffer.from(`${MASK}\n${MASK}\n`)]),
      ]),
      counts: got?.counts,
    },
    { wrote: true, counts: [1] },
  );
});

test("a profile's pattern is read after the forms, over what they leave", () => {
  const value = key();
  const red = redactor(value, [PATTERNS[0]]);
  assert.deepEqual(
    [
      red.scrub(`${value} zz12 ${MASK}`) === `${MASK} ${MASK} ${MASK}`,
      wrote(streamed(red, [`${value} zz12\n`]), [`${MASK} ${MASK}\n`]),
    ],
    [true, true],
  );
});

test("half of a surrogate pair stays where it is, and what is around it is masked", () => {
  const value = key();
  const red = redactor(value, [PATTERNS[0]]);
  const [high, low] = [0xd83d, 0xde00].map((code) => String.fromCharCode(code));
  const rows = [
    [`${high}${value}${low}`, `${high}${MASK}${low}`],
    [`${low}${high}${value}${high}${high}${low}`, `${low}${high}${MASK}${high}${high}${low}`],
    [`a${low}zz12${high}${value}`, `a${low}${MASK}${high}${MASK}`],
    [`${value}${high}`, `${MASK}${high}`],
  ];
  assert.deepEqual(
    rows.map(([text, want]) => quietly(() => red.scrub(text) === want)),
    rows.map(() => true),
  );
});

test("a short value's encoded forms are masked when minDerived lets them be, and kept when it doesn't", () => {
  const value = twoLetters().join("");
  const bytes = Buffer.from(value, "utf8");
  const forms = [
    bytes.toString("base64"),
    bytes.toString("hex"),
    Buffer.from(value, "utf16le").toString("latin1"),
  ];
  const short = redactor(value, [], { minDerived: 1 });
  const plain = redactor(value);
  assert.deepEqual(
    forms.map((form) => [
      short.scrub(`a ${form} b`) === `a ${MASK} b`,
      plain.scrub(`a ${form} b`) === `a ${form} b`,
    ]),
    forms.map(() => [true, true]),
  );
});

test("each line of a value with Windows line ends is masked on its own, and the whole value as one", () => {
  const lines = ["madeup", "wadeup", "zadeup"].map((start) => `${start}${hex(3)}`);
  const red = redactor(lines.join("\r\n"));
  assert.deepEqual(
    [
      red.scrub(`printed: ${lines[1]} only`) === `printed: ${MASK} only`,
      red.scrub(`x ${lines.join("\r\n")} y`) === `x ${MASK} y`,
    ],
    [true, true],
  );
});

test("what is held when a stream ends goes out then, masked where a form is whole", () => {
  const value = key();
  const red = redactor(value);
  const part = streamed(red, [`x ${value.slice(0, 5)}`]);
  const whole = streamed(red, [`x ${value}`]);
  assert.deepEqual(
    {
      part: wrote(part, [`x ${value.slice(0, 5)}`]),
      partCounts: part?.counts,
      whole: wrote(whole, [`x ${MASK}`]),
      wholeCounts: whole?.counts,
    },
    { part: true, partCounts: [0], whole: true, wholeCounts: [0] },
  );
});

test("a value that fills the form's body is masked, in text and in a stream", { timeout: 300_000 }, () => {
  // With "v=", 64 KiB: the most the form's body holds.
  const value = randomBytes((64 * 1024 - 2) / 2).toString("hex");
  const bytes = Buffer.from(value, "utf8");
  const red = quietly(() => redactor(value, PATTERNS));
  const forms = [
    value,
    value.toUpperCase(),
    bytes.toString("base64"),
    bytes.toString("hex"),
    Buffer.from(value, "utf16le").toString("latin1"),
  ];
  const results = forms.map((form) => {
    const { out } = streamed(
      red,
      inPieces(() => 64 * 1024 - 1, Buffer.from(`a ${form} zz1 b\n`.repeat(3)), 64 * 1024),
    ) ?? { out: [] };
    return [
      quietly(() => red.scrub(`a ${form} zz1 b`) === `a ${MASK} ${MASK} b`),
      Buffer.concat(out).toString() === `a ${MASK} ${MASK} b\n`.repeat(3),
    ];
  });
  assert.deepEqual(
    results,
    forms.map(() => [true, true]),
  );
});

/** Runs this while each new RegExp is made by make(target, args), from its class and what it was given. */
function withRegExp(make, run) {
  const real = globalThis.RegExp;
  globalThis.RegExp = new Proxy(real, {
    construct: (target, args) => make(target, args),
    apply: (target, self, args) => make(target, args),
  });
  try {
    return run();
  } finally {
    globalThis.RegExp = real;
  }
}

test("the patterns made are the profile's, the run's, and the widths forms are wrapped at", () => {
  // Letters and digits alone.
  const value = `madeup${randomBytes(60).toString("hex")}`;
  const given = [];
  const masked = withRegExp(
    (target, args) => {
      given.push(String(args[0]));
      return Reflect.construct(target, args);
    },
    () =>
      quietly(() => {
        const red = redactor(value, PATTERNS);
        const { out } = streamed(red, [Buffer.from(`a ${value} zz12\n`)]);
        return (
          red.scrub(`a ${value} zz12`) === `a ${MASK} ${MASK}` &&
          Buffer.concat(out).toString() === `a ${MASK} ${MASK}\n`
        );
      }),
  );
  assert.deepEqual(
    {
      masked,
      patterns: PATTERNS.every((pattern) => given.includes(pattern)),
      fromValue: needlesOf(value).filter((form) =>
        given.some((pattern) => pattern.includes(form)),
      ).length,
    },
    { masked: true, patterns: true, fromValue: 0 },
  );
});

/** A redactor with a pattern that throws an error saying `says` on any text with `on` in it, wherever `how` uses it; onFail as redactor's. */
const failing = (value, { on, says, how, onFail }) =>
  withRegExp(
    (target, args) => {
      const re = Reflect.construct(target, args);
      if (args[0] !== PATTERNS[0]) return re;
      const own = re[how];
      re[how] = function (text, ...rest) {
        if (text.includes(on)) throw new Error(says);
        return own.call(this, text, ...rest);
      };
      return re;
    },
    () => redactor(value, [PATTERNS[0]], onFail ? { onFail } : {}),
  );

/** What running this throws, or null. */
function thrown(run) {
  try {
    run();
    return null;
  } catch (err) {
    return err;
  }
}

/** Whether it is an error that says these words, and holds nothing with any of these in it. */
const saysOnly = (err, words, ...hidden) =>
  err instanceof Error &&
  err.message === words &&
  !hidden.some((one) =>
    inspect(err, { showHidden: true, depth: 5 }).includes(one),
  );

const secret = () => `madeup${randomBytes(12).toString("hex")}`;

for (const how of [Symbol.replace, Symbol.matchAll])
  test(`masking that fails as output arrives says fixed words, and lets nothing more out (${how.description})`, () => {
    const [value, says] = [secret(), secret()];
    const red = failing(value, { on: "TRIP", says, how });
    const out = [];
    const stream = red.lines((b) => out.push(b.toString()));
    stream.push(Buffer.from(`one ${value}\n`));
    const errors = [
      () => stream.push(Buffer.from(`two TRIP ${value}\nthree`)),
      () => stream.push(Buffer.from("four\n")),
      () => stream.end(),
    ].map(thrown);
    assert.deepEqual(
      [
        out.join("") === `one ${MASK}\n`,
        ...errors.map((err) =>
          saysOnly(err, redact.MASKING_FAILED, value, says),
        ),
      ],
      [true, true, true, true],
    );
  });

test("masking that fails at the end of a stream, in text, or as its output is passed on, says fixed words", () => {
  const [value, says] = [secret(), secret()];
  const red = failing(value, { on: "TRIP", says, how: Symbol.replace });
  const out = [];
  const held = red.lines((b) => out.push(b));
  held.push(Buffer.from(`TRIP ${value}`));
  const unwritten = red.lines(() => {
    throw new Error(says);
  });
  const errors = [
    () => held.end(),
    () => held.push(Buffer.from("more\n")),
    () => red.scrub(`TRIP ${value}`),
    () => unwritten.push(Buffer.from(`${value}\n`)),
    () => unwritten.end(),
  ].map(thrown);
  assert.deepEqual(
    [
      out.length,
      ...errors.map((err) => saysOnly(err, redact.MASKING_FAILED, value, says)),
    ],
    [0, true, true, true, true, true],
  );
});

test("masking that can't be set up says fixed words", () => {
  const [value, says] = [secret(), secret()];
  // A pattern that fails on any text, one that fails as it is tried on none, and a value with half a
  // surrogate pair, which the form never gives.
  const errors = [
    () => failing(value, { on: "", says, how: Symbol.replace }),
    () =>
      withRegExp(
        (target, args) => {
          const re = Reflect.construct(target, args);
          if (args[0] === PATTERNS[0])
            re.test = () => {
              throw new Error(says);
            };
          return re;
        },
        () => redactor(value, [PATTERNS[0]]),
      ),
    () => redactor(`${value}${String.fromCharCode(0xd83d)}`),
  ].map(thrown);
  assert.deepEqual(
    errors.map((err) => saysOnly(err, redact.MASKING_UNREADY, value, says)),
    [true, true, true],
  );
});

test("onFail is told each time masking fails, and never when it can't be set up; what it throws changes nothing", () => {
  const [value, says] = [secret(), secret()];
  let told = 0;
  const onFail = () => {
    told++;
    throw new Error(says);
  };
  const red = failing(value, { on: "TRIP", says, how: Symbol.replace, onFail });
  const afterSetUp = told;
  const stream = red.lines(() => {});
  const unwritten = red.lines(() => {
    throw new Error(says);
  });
  const errors = [
    () => red.scrub(`TRIP ${value}`),
    () => stream.push(Buffer.from(`TRIP ${value}\n`)),
    // Failed already: said again, and not told again.
    () => stream.end(),
    () => unwritten.push(Buffer.from(`${value}\n`)),
  ].map(thrown);
  let unready = 0;
  thrown(() =>
    failing(value, {
      on: "",
      says,
      how: Symbol.replace,
      onFail: () => unready++,
    }),
  );
  assert.deepEqual(
    {
      afterSetUp,
      told,
      unready,
      fixed: errors.map((err) =>
        saysOnly(err, redact.MASKING_FAILED, value, says),
      ),
    },
    { afterSetUp: 0, told: 3, unready: 0, fixed: [true, true, true, true] },
  );
});

test("a masking is used only for exactly the value it was set up for", () => {
  const value = secret();
  const red = redactor(value);
  const setUp = { value, red };
  const others = [
    value.slice(0, -1),
    `${value}x`,
    value.toUpperCase(),
    ` ${value}`,
    "",
    undefined,
    null,
  ];
  assert.deepEqual(
    {
      same: redact.maskingFor?.(setUp, value) === red,
      equal: redact.maskingFor?.(setUp, [...value].join("")) === red,
      others: others.map((other) => redact.maskingFor?.(setUp, other) === null),
      none: [null, undefined, {}, "x", { value: secret(), red }].map(
        (one) => redact.maskingFor?.(one, value) === null,
      ),
    },
    {
      same: true,
      equal: true,
      others: others.map(() => true),
      none: [true, true, true, true, true],
    },
  );
});
