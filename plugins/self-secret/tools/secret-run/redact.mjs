// What a command prints is scrubbed of the value it was given before
// anyone sees it.
//
// Every form of the value an ordinary tool prints is a needle: the value,
// each of its lines, its URL and form encodings (either case of hex), its
// JSON escapes (\uXXXX past ASCII or for < > &, and \/, as encoders print
// them), its string-literal and HTML escapes, base64 (padded and not),
// base64url and hex, and its stretch of any longer base64 blob it sits in,
// at each of the three alignments (an HTTP Basic header, a JSON body); its
// upper and lower case, its UTF-16LE, and a long value's lines as base64
// wraps them at 64 and 76 columns and hex at 60. The profile adds patterns
// of its own, read over characters (the u flag). Each match becomes MASK.
//
// Output is held until its line is complete, the stream ends, or the line
// outgrows maxLine, and then scrubbed as UTF-8 text; a line that is not
// UTF-8 is scrubbed byte for byte and passes through otherwise unchanged.
// Nothing is let out that could be the start of a needle still arriving,
// and a cut falls between characters, never through a match. Past four
// times maxLine a line is cut even through a pattern's match, never
// through a needle.
//
// The needles are found a byte at a time (search, below), and the profile's
// and the run's patterns are read over what that leaves. A redactor tries
// itself as it is set up. When it can't be set up, or fails, it throws
// fixed words, and a stream that has failed lets nothing more out.
//
// Redaction guards against a value printed by accident. A command written
// to leak the value (in pieces, reversed, sent over the network) is not
// stopped by it: the self-secret README, Threat model. Nor are these,
// printed by accident or not: hex with spaces between its bytes, a value
// with a colour code inside it or wrapped at some other width, the first
// part of a value alone, rot13, and its letters in a case of their own
// mixing (all upper and all lower are caught; matching every case would
// need a held-back start that ignores case too).

import { isUtf8 } from "node:buffer";

export const MASK = "[redacted]";
const MASKED = Buffer.from(MASK, "utf8");
const NOTHING = Buffer.alloc(0);

/** What is said when masking can't be set up. Fixed words. */
export const MASKING_UNREADY = "masking couldn't be set up";
/** What is said when output can't be shown safely: its masking failed, or it couldn't be passed on. Fixed words. */
export const MASKING_FAILED =
  "output can't be shown safely, so nothing more is shown and this run has failed; if its command was still running, it was told to stop, so check that it has";

/** What make gives. If it throws, an error of these words alone is thrown. */
function orSay(words, make) {
  try {
    return make();
  } catch {
    throw new Error(words);
  }
}

/**
 * The shortest derived form worth a needle: shorter would mask ordinary text.
 * A caller may lower it (redactor's minDerived), so that a short value's
 * encoded forms are masked too.
 */
const MIN_DERIVED = 8;

const lowerHex = (s) => s.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
/** The shortest wrapped line worth a needle, however short a caller lets derived forms be: a wrap's last line can be a few characters. */
const MIN_WRAPPED = 8;
/** A form's lines, as a tool that wraps it at that width prints them. */
const wrapped = (s, width) =>
  s.length <= width
    ? []
    : (s.match(new RegExp(`.{1,${width}}`, "g")) ?? []).filter(
        (line) => line.length >= MIN_WRAPPED,
      );

/**
 * The value's JSON string escapes as encoders print them, between the
 * quotes: JSON.stringify's own; with every character past ASCII as \uXXXX
 * (Python's json.dumps, PHP's json_encode); with < > & escaped the same
 * way (Go's encoding/json); with / as \/ (PHP); and each mix of those, the
 * escapes' hex in either case.
 */
function jsonForms(value) {
  const base = JSON.stringify(value).slice(1, -1);
  const u = (c, upper) => {
    const hex = c.charCodeAt(0).toString(16).padStart(4, "0");
    return `\\u${upper ? hex.toUpperCase() : hex}`;
  };
  const out = new Set();
  for (const ascii of [false, true])
    for (const html of [false, true])
      for (const slash of [false, true])
        for (const upper of [false, true]) {
          let s = base;
          // Each UTF-16 unit past ASCII (a surrogate pair is two escapes).
          if (ascii) s = s.replace(/[^\x00-\x7f]/g, (c) => u(c, upper));
          if (html) s = s.replace(/[<>&\u2028\u2029]/g, (c) => u(c, upper));
          if (slash) s = s.replace(/\//g, "\\/");
          out.add(s);
        }
  return [...out];
}

/** The value's stretch of a longer base64 blob, at each alignment. */
function base64Stretches(bytes) {
  const out = [];
  for (let shift = 0; shift < 3; shift++) {
    const enc = Buffer.concat([Buffer.alloc(shift), bytes]).toString("base64");
    const last = shift + bytes.length - 1; // the value's last byte
    // A character covers bits [6i, 6i + 6); it is the value's alone when
    // its first byte is the value's first or later and its last byte is
    // the value's last or earlier.
    const start = Math.ceil((8 * shift) / 6);
    const end = Math.floor((8 * (last + 1) - 6) / 6);
    if (end >= start) out.push(enc.slice(start, end + 1));
  }
  return out;
}

/** Every form of the value redaction looks for, longest first. */
export function needlesOf(value, minDerived = MIN_DERIVED) {
  const set = new Set([value]);
  const derived = (s) => {
    if (s.length >= minDerived) set.add(s);
  };
  for (const line of value.split(/\r?\n/)) derived(line.trim());
  const bytes = Buffer.from(value, "utf8");
  const b64 = bytes.toString("base64");
  const url = encodeURIComponent(value);
  const form = new URLSearchParams({ v: value }).toString().slice(2);
  for (const f of [
    url,
    lowerHex(url),
    form,
    lowerHex(form),
    ...jsonForms(value),
    value.replace(/\\/g, "\\\\"),
    value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;"),
    b64,
    b64.replace(/=+$/, ""),
    bytes.toString("base64url"),
    bytes.toString("hex"),
    bytes.toString("hex").toUpperCase(),
    value.toUpperCase(),
    value.toLowerCase(),
    // UTF-16LE: for an ASCII value, its bytes are valid UTF-8 (a NUL after each character).
    Buffer.from(value, "utf16le").toString("latin1"),
    ...wrapped(b64, 64),
    ...wrapped(b64, 76),
    ...wrapped(bytes.toString("hex"), 60),
  ])
    derived(f);
  if (bytes.length >= 6)
    for (const s of base64Stretches(bytes)) {
      derived(s);
      derived(s.replace(/\+/g, "-").replace(/\//g, "_"));
    }
  set.delete("");
  return [...set].sort((a, b) => b.length - a.length);
}

/** A profile's pattern as a global regex over characters, refused if it could mask nothing. */
function compile(pattern) {
  let re;
  try {
    re = new RegExp(pattern, "gu");
  } catch (err) {
    throw new Error(
      `redaction pattern ${pattern} is not a valid pattern: ${err.message}`,
    );
  }
  if (orSay(MASKING_UNREADY, () => new RegExp(pattern, "u").test("")))
    throw new Error(`redaction pattern ${pattern} matches an empty string`);
  return re;
}

/** The length of the bytes without an unfinished UTF-8 character at their end. */
function completeLength(buf) {
  let i = buf.length - 1;
  while (i >= 0 && buf.length - i < 4 && (buf[i] & 0xc0) === 0x80) i--;
  if (i < 0) return buf.length;
  const lead = buf[i];
  const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  return buf.length - i < need ? i : buf.length;
}

/**
 * A plain search for words (byte strings) in bytes, a byte at a time: Aho
 * and Corasick's. The words make a tree. Each node is the start of a word,
 * its child by a byte is the start one byte longer, and node 0, the root, is
 * the empty start. A node's `back` is the node of the longest start that it
 * ends with, other than itself. So step(node, byte) gives the node of the
 * longest start that the bytes read so far end with. It looks for a child
 * at most twice a byte over all the bytes, whatever they and the words are:
 * a child is one deeper, and going back is at least one less deep. Children
 * are kept in one table, at most half full, by their parent and byte.
 */
function search(list) {
  // Longest first, so the words longer than any length are the first ones.
  const words = [...list].sort((a, b) => b.length - a.length);
  const size = words.reduce((sum, word) => sum + word.length, 1);
  const parent = new Int32Array(size);
  const byte = new Uint8Array(size);
  const depth = new Int32Array(size);
  const back = new Int32Array(size);
  /** The length of the longest word each node ends with, or 0. */
  const ending = new Int32Array(size);
  /** 1 for each node that has a child: the start of a word longer than it. */
  const inside = new Uint8Array(size);
  let bits = 1;
  while (2 ** bits < 2 * size) bits++;
  const table = new Int32Array(2 ** bits);

  /** Where node's child by b is in the table, or the empty place (0: the root is no child) for it. */
  const place = (node, b) => {
    let at = Math.imul(node * 256 + b, 0x9e3779b1) >>> (32 - bits);
    while (
      table[at] !== 0 &&
      (parent[table[at]] !== node || byte[table[at]] !== b)
    )
      at = (at + 1) % table.length;
    return at;
  };
  const step = (from, b) => {
    for (let node = from; ; node = back[node]) {
      const child = table[place(node, b)];
      if (child !== 0 || node === 0) return child;
    }
  };

  // Every word a byte longer at a time, so each node's back, and all it
  // ends with, is there before the node is made.
  let nodes = 1;
  const reached = new Int32Array(words.length);
  for (let read = 0; words.length > 0 && read < words[0].length; read++)
    for (let i = 0; i < words.length && words[i].length > read; i++) {
      const up = reached[i];
      const b = words[i][read];
      const at = place(up, b);
      if (table[at] === 0) {
        parent[nodes] = up;
        byte[nodes] = b;
        depth[nodes] = read + 1;
        back[nodes] = up === 0 ? 0 : step(back[up], b);
        ending[nodes] = ending[back[nodes]];
        inside[up] = 1;
        table[at] = nodes++;
      }
      reached[i] = table[at];
      if (words[i].length === read + 1) ending[reached[i]] = read + 1;
    }

  return {
    step,
    /** The length of the longest word that the bytes read to a node end with, or 0. */
    word: (node) => ending[node],
    /** The length of the longest start of a longer word that the bytes read to a node end with, or 0. */
    begun: (from) => {
      let node = from;
      while (node !== 0 && inside[node] === 0) node = back[node];
      return depth[node];
    },
  };
}

/**
 * A redactor for one value and a profile's patterns: scrub() for a
 * string, lines() for a byte stream. `minDerived`: how short a derived form
 * may be and still be masked (MIN_DERIVED unless given). It throws
 * MASKING_UNREADY when it can't be set up, and what it gives throws
 * MASKING_FAILED when it fails, after calling onFail. A pattern that isn't
 * valid, or matches an empty string, is named.
 */
export function redactor(
  value,
  patterns = [],
  { minDerived, onFail = () => {} } = {},
) {
  const res = patterns.map(compile);
  return orSay(MASKING_UNREADY, () =>
    masking(value, res, minDerived, onFail),
  );
}

/**
 * The redactor set up for a value, given as { value, red }: red when that
 * value is exactly this one; else null, and nothing of either value is said.
 */
export const maskingFor = (setUp, value) =>
  setUp !== null &&
  typeof setUp === "object" &&
  typeof value === "string" &&
  setUp.value === value
    ? setUp.red
    : null;

/** redactor's, its patterns compiled, once it has been tried. */
function masking(value, res, minDerived, onFail) {
  /** Told when masking fails; what it does itself can't stop the failure being said. */
  const failing = () => {
    try {
      onFail();
    } catch {
      // Masking has failed either way.
    }
  };
  // The needles as their UTF-8 bytes, which is how they are looked for, in
  // text and in output that is not text.
  const needles = (value ? needlesOf(value, minDerived) : []).map((n) =>
    Buffer.from(n, "utf8"),
  );
  const longest = needles.reduce((most, n) => Math.max(most, n.length), 1);
  // Read from the last byte to the first, it says which needle begins at
  // each byte. Read from the first to the last, how much of the end could be
  // the start of a needle still arriving.
  const backward = search(needles.map((n) => Buffer.from(n).reverse()));
  const forward = search(needles);

  /**
   * At each byte, the length of the longest needle that begins there, or 0.
   * Those masked are the first, then the first after its end, and so on:
   * i += found[i] || 1 goes from each to the next.
   */
  const beginning = (bytes) => {
    const found = new Int32Array(bytes.length);
    let node = 0;
    for (let i = bytes.length - 1; i >= 0; i--) {
      node = backward.step(node, bytes[i]);
      found[i] = backward.word(node);
    }
    return found;
  };

  /** The bytes, each needle in them now MASK. */
  const mask = (bytes) => {
    const found = beginning(bytes);
    let size = 0;
    for (let i = 0; i < bytes.length; i += found[i] || 1)
      size += found[i] ? MASKED.length : 1;
    const out = Buffer.alloc(size);
    let at = 0;
    for (let i = 0; i < bytes.length; i += found[i] || 1) {
      if (found[i]) at += MASKED.copy(out, at);
      else out[at++] = bytes[i];
    }
    return out;
  };

  /** The text, each pattern's matches now MASK. */
  const applyPatterns = (text) => {
    let out = text;
    for (const re of res) out = out.replace(re, MASK);
    return out;
  };

  /**
   * The string, scrubbed. Half of a surrogate pair has no UTF-8 and is in no
   * needle, so each is left where it is, and what is between them is masked.
   */
  const scrub = (text) => {
    try {
      return applyPatterns(
        String(text)
          .split(/([\ud800-\udfff])/u)
          .map((part, i) =>
            i % 2 ? part : mask(Buffer.from(part, "utf8")).toString("utf8"),
          )
          .join(""),
      );
    } catch {
      failing();
      throw new Error(MASKING_FAILED);
    }
  };

  /** Bytes, scrubbed, their patterns read over them as `as`. */
  const scrubAs = (bytes, as) =>
    Buffer.from(applyPatterns(mask(bytes).toString(as)), as);

  /** Bytes, scrubbed: as UTF-8 text, or byte for byte a line that is not. */
  const scrubBytes = (buf) => {
    if (isUtf8(buf)) return scrubAs(buf, "utf8");
    const parts = [];
    for (let start = 0; start < buf.length;) {
      const nl = buf.indexOf(0x0a, start);
      const end = nl < 0 ? buf.length : nl + 1;
      const line = buf.subarray(start, end);
      parts.push(scrubAs(line, isUtf8(line) ? "utf8" : "latin1"));
      start = end;
    }
    return Buffer.concat(parts);
  };

  /** Where each match of a pattern starts and ends, in bytes. */
  const spans = (buf, re, overText) => {
    const out = [];
    re.lastIndex = 0;
    if (overText) {
      const text = buf.subarray(0, completeLength(buf)).toString("utf8");
      for (const m of text.matchAll(re)) {
        const s = Buffer.byteLength(text.slice(0, m.index), "utf8");
        out.push([s, s + Buffer.byteLength(m[0], "utf8")]);
      }
    } else
      for (const m of buf.toString("latin1").matchAll(re))
        out.push([m.index, m.index + m[0].length]);
    return out;
  };

  /**
   * How much of buf, up to end, may go out: not the start of a needle
   * still arriving, not through a needle, nor through a pattern's match
   * while guarding patterns, and only between characters.
   */
  const cutPoint = (buf, end, guardPatterns) => {
    let node = 0;
    for (let p = Math.max(0, end - (longest - 1)); p < end; p++)
      node = forward.step(node, buf[p]);
    let cut = end - forward.begun(node);
    // What follows can only move it back.
    if (cut === 0) return 0;
    const text = guardPatterns && isUtf8(buf.subarray(0, completeLength(buf)));
    const matches = guardPatterns
      ? res.flatMap((re) => spans(buf, re, text))
      : [];
    const found = beginning(buf);
    for (let i = 0; i < buf.length; i += found[i] || 1)
      if (found[i]) matches.push([i, i + found[i]]);
    for (let moved = true; moved && cut > 0;) {
      moved = false;
      for (const [s, e] of matches)
        if (s < cut && e > cut) {
          cut = s;
          moved = true;
        }
      while (cut > 0 && cut < buf.length && (buf[cut] & 0xc0) === 0x80) {
        cut--;
        moved = true;
      }
    }
    return Math.max(cut, 0);
  };

  /**
   * A line-buffered scrubber: push() each chunk as it comes, end() when
   * the stream ends. write receives Buffers. Once push() or end() fails,
   * in masking or in write, what is held is dropped, and either throws
   * MASKING_FAILED from then on.
   */
  const lines = (write, { maxLine = 1 << 20 } = {}) => {
    let pending = NOTHING;
    let failed = false;
    const unlessFailed = (work) => {
      if (!failed)
        try {
          return work();
        } catch {
          failed = true;
          pending = NOTHING;
          failing();
        }
      throw new Error(MASKING_FAILED);
    };
    const flushTo = (end, guardPatterns) => {
      const cut = cutPoint(pending, end, guardPatterns);
      if (cut > 0) write(scrubBytes(pending.subarray(0, cut)));
      pending = pending.subarray(cut);
    };
    return {
      push(chunk) {
        unlessFailed(() => {
          const c = Buffer.from(chunk);
          pending = pending.length ? Buffer.concat([pending, c]) : c;
          const nl = pending.lastIndexOf(0x0a);
          if (nl >= 0) flushTo(nl + 1, true);
          // A line this long that a pattern still holds whole is cut anyway
          // past four times the limit, rather than kept forever.
          if (pending.length > maxLine)
            flushTo(pending.length, pending.length <= 4 * maxLine);
        });
      },
      end() {
        unlessFailed(() => {
          if (pending.length) write(scrubBytes(pending));
          pending = NOTHING;
        });
      },
    };
  };

  // Tried before it is used: each needle alone is masked whole, and each
  // pattern is read over text whose characters are one byte, and two.
  if (!needles.every((n) => mask(n).equals(MASKED)))
    throw new Error(MASKING_UNREADY);
  for (const re of res)
    for (const text of ["a", String.fromCharCode(0x100)])
      text.replace(re, MASK);

  return { scrub, lines };
}
