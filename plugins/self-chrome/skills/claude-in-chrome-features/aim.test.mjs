// aim.py's arithmetic on captures made here, and its clear failure without its modules. No browser: each
// capture is a PNG this file writes with node:zlib, laid out by the rules in aim.py's header (its manual),
// and each check is what those rules give: the coordinates to SEND, and the GUARD's view string.
//
//   node --test plugins/self-chrome/skills/claude-in-chrome-features/aim.test.mjs
//
// aim.py runs under `python3`, else `python`, always with -I. Without Python 3 every test here skips; without
// numpy or Pillow the arithmetic skips and the clear failure still runs. Each skip says in one line what is
// missing. Nothing is installed or uninstalled: the clear failure hides the modules with -S and a folder of
// stand-ins on sys.path.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const AIM = join(dirname(fileURLToPath(import.meta.url)), 'aim.py')
const INSTALL = 'python -m pip install numpy pillow'

/** Runs a program with arguments, no shell, and gives its exit code and output. */
const run = (command, args) => spawnSync(command, args, { encoding: 'utf8', windowsHide: true, timeout: 120_000 })

/** The first of python3 and python that runs as Python 3, or null. */
function findPython() {
  for (const name of ['python3', 'python']) {
    const said = run(name, ['-I', '-c', 'import sys; print(sys.version_info[0])'])
    if (said.status === 0 && said.stdout.trim() === '3') return name
  }
  return null
}

const PYTHON = findPython()
/** Whether this Python, with -I, runs one import statement as aim.py makes it. */
const imports = statement => PYTHON !== null && run(PYTHON, ['-I', '-c', statement]).status === 0
const MISSING = [
  ...(imports('import numpy') ? [] : ['numpy']),
  ...(imports('from PIL import Image, ImageDraw, ImageFont') ? [] : ['Pillow']),
]
const NO_PYTHON = 'no Python 3 here: neither python3 nor python runs as Python 3'
const NO_MODULES = `${PYTHON} has no ${MISSING.join(' and ')} (${INSTALL})`
const SKIP_ARITHMETIC = PYTHON === null ? NO_PYTHON : MISSING.length > 0 ? NO_MODULES : false

// ---------------------------------------------------------------- a PNG, with no npm dependency

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

/** The CRC-32 of a PNG chunk's type and data. */
function crc32(bytes) {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** One PNG chunk: its length, type, data and CRC. */
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** An 8-bit RGB PNG, width by height, each pixel's [r, g, b] from colorAt(column, row). */
function png(width, height, colorAt) {
  const stride = 1 + width * 3
  const raw = Buffer.alloc(stride * height)
  for (let row = 0; row < height; row++) {
    // Each row starts with its filter byte, 0: none.
    for (let col = 0; col < width; col++) raw.set(colorAt(col, row), row * stride + 1 + col * 3)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bits per channel
  header[9] = 2 // RGB; compression, filter and interlace stay 0
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

// ---------------------------------------------------------------- the header's rules

/** Math.round: halves go up (aim.py's js_round). */
const jsRound = value => Math.floor(value + 0.5)

/**
 * One axis of a capture, by the rules in aim.py's header: css_per_unit is the page's CSS size over the frame's;
 * the region low..high, in frame units, is cut on whole CSS pixels round(low * css_per_unit) to
 * round(high * css_per_unit), and drawn in device pixels from round(left * devicePixelRatio); a click sent to
 * x lands on the whole CSS coordinate round(x * css_per_unit).
 */
function axis(low, high, css, frame, dpr) {
  const cssPerUnit = css / frame
  const left = jsRound(low * cssPerUnit)
  const origin = jsRound(left * dpr)
  return {
    cssPerUnit,
    /** The capture's size along this axis, in device pixels. */
    size: jsRound((jsRound(high * cssPerUnit) - left) * dpr),
    /** The CSS pixel an image pixel shows: the one that holds the device pixel's centre. */
    cssOf: i => Math.floor((origin + i + 0.5) / dpr + 1e-9),
    /** The frame coordinate to send for a click on CSS pixel c: the middle of the range that rounds to c. */
    send: c => c / cssPerUnit,
    /** The CSS pixel a click sent to frame coordinate x lands on. */
    lands: x => jsRound(x * cssPerUnit),
  }
}

/** x with two decimals, as Python's f'{x:.2f}' prints it. A tie between two hundredths, where Python rounds to even and JavaScript up, is refused: choose another case. */
function fixed2(x) {
  const scaled = Math.abs(x) * 100
  assert.ok(Math.abs(scaled - Math.floor(scaled) - 0.5) > 1e-6, `${x} lies on a tie between two hundredths: choose another case`)
  return x.toFixed(2)
}

const WHITE = [255, 255, 255]
const SPECK = [214, 219, 226]
const MAGENTA = [255, 0, 255]

/**
 * A case: the page's view as [innerWidth, innerHeight, devicePixelRatio, visualViewport.scale], the coordinate
 * frame the capture result names, and the region captured, in frame units. The target is the CSS pixel at
 * about 55% across and 45% down the capture.
 */
const CASES = [
  { name: '100%, the frame the CSS size', view: [1200, 700, 1, 1], frame: [1200, 700], region: [300, 200, 380, 260] },
  { name: '100%, the frame shrunk from the CSS size (1482x812 for a 1794x983 page)', view: [1794, 983, 1, 1], frame: [1482, 812], region: [600, 300, 680, 360] },
  { name: '150%, devicePixelRatio 1.5, the frame the CSS size', view: [1196, 655, 1.5, 1], frame: [1196, 655], region: [500, 250, 560, 300] },
  { name: '110%, devicePixelRatio 1.1, the frame shrunk from the CSS size', view: [1631, 894, 1.1, 1], frame: [1482, 812], region: [700, 400, 760, 450] },
]

/** A case laid out: its two axes, the target CSS pixel, the image pixels that show it, and the arguments aim.py takes. */
function layout(c) {
  const [width, height, dpr] = c.view
  const xs = axis(c.region[0], c.region[2], width, c.frame[0], dpr)
  const ys = axis(c.region[1], c.region[3], height, c.frame[1], dpr)
  const target = { x: xs.cssOf(Math.floor(xs.size * 0.55)), y: ys.cssOf(Math.floor(ys.size * 0.45)) }
  const columns = Array.from({ length: xs.size }, (_, i) => i).filter(i => xs.cssOf(i) === target.x)
  const rows = Array.from({ length: ys.size }, (_, i) => i).filter(i => ys.cssOf(i) === target.y)
  const view = c.view.join()
  return {
    xs, ys, target, columns, rows, view, dpr,
    args: ['--region', c.region.join(), '--frame', `${c.frame[0]}x${c.frame[1]}`, '--view', view],
    send: `SEND: ${fixed2(xs.send(target.x))}, ${fixed2(ys.send(target.y))}`,
    guard: `GUARD: if ([innerWidth, innerHeight, devicePixelRatio, visualViewport.scale].join() !== '${view}') throw new Error('aim: the view changed; take a new screenshot and aim again')`,
  }
}

/** Writes a case's capture: white, faint specks, and the target CSS pixel in magenta, in each device pixel whose centre it holds. */
function capture(dir, name, l) {
  const path = join(dir, `${name}.png`)
  const onTarget = (col, row) => l.columns.includes(col) && l.rows.includes(row)
  writeFileSync(path, png(l.xs.size, l.ys.size, (col, row) => (onTarget(col, row) ? MAGENTA : (col * 7 + row * 13) % 29 === 0 ? SPECK : WHITE)))
  return path
}

/** Runs aim.py with -I; its lines, the view it wrote, and how it ended. */
function aim(dir, image, args) {
  const out = join(dir, `view-${Math.random().toString(36).slice(2)}.png`)
  const said = run(PYTHON, ['-I', AIM, image, ...args, '--out', out])
  return { ...said, lines: said.stdout.split(/\r?\n/), wrote: existsSync(out) }
}

/** Checks a run ended 0, took the view as given, and printed the SEND and GUARD the case's rules give. */
function holds(said, l) {
  assert.equal(said.status, 0, `aim.py ended ${said.status}: ${said.stderr}`)
  assert.ok(said.lines.some(line => line.startsWith('capture:') && line.includes(`scale from the view you gave, confirmed by the capture size; devicePixelRatio ${l.dpr}`)),
    `the capture's size is the one the view and frame predict:\n${said.stdout}`)
  assert.ok(said.lines.includes(l.send), `${l.send}\n${said.stdout}`)
  assert.ok(said.lines.includes(l.guard), `${l.guard}\n${said.stdout}`)
  assert.ok(said.wrote, 'it wrote the view')
  // A click sent to the printed coordinates lands on the target.
  const [x, y] = l.send.slice('SEND: '.length).split(', ').map(Number)
  assert.deepEqual([l.xs.lands(x), l.ys.lands(y)], [l.target.x, l.target.y])
}

test('aim.py: SEND and the GUARD are what the header\'s rules give, at 100%, 110% and 150%', { skip: SKIP_ARITHMETIC }, async t => {
  const versions = run(PYTHON, ['-I', '-c', 'import sys, numpy, PIL; print(sys.version.split()[0], numpy.__version__, PIL.__version__)'])
  t.diagnostic(`aim.py ran under ${PYTHON} -I: Python, numpy and Pillow ${versions.stdout.trim()}`)
  const dir = mkdtempSync(join(tmpdir(), 'aim-test-'))
  try {
    for (const [index, c] of CASES.entries()) {
      const l = layout(c)
      const image = capture(dir, `case-${index}`, l)

      await t.test(`${c.name}: --pick finds the target, and SEND lands on it`, () => {
        holds(aim(dir, image, [...l.args, '--pick', '#ff00ff']), l)
      })

      // Read the mark's cell, then rerun with --shift by the target's column and row, as the header's step 3
      // says. The mark sits 3 CSS pixels right of the target and 2 above it, so the column's shift is
      // negative, written with `=`: after a space, argparse reads "-4,3" as an option, not a value.
      await t.test(`${c.name}: --mark, then --shift by the target's column and row, lands on it`, () => {
        const mark = ['--mark', `${l.xs.send(l.target.x + 3)},${l.ys.send(l.target.y - 2)}`]
        const first = aim(dir, image, [...l.args, ...mark])
        assert.equal(first.status, 0, first.stderr)
        const cell = /image pixel column (\d+), row (\d+)/.exec(first.lines.find(line => line.startsWith('mark:')) ?? '')
        assert.ok(cell, first.stdout)
        const dx = l.columns[0] - Number(cell[1])
        const dy = l.rows[0] - Number(cell[2])
        assert.ok(dx < 0 && dy > 0, `the shift is (${dx}, ${dy})`)
        const shifted = aim(dir, image, [...l.args, ...mark, `--shift=${dx},${dy}`])
        holds(shifted, l)
        assert.ok(shifted.lines.some(line => line.startsWith('mark:') && line.includes(`shifted by (${dx}, ${dy})`)), shifted.stdout)
      })

      if (l.dpr === 1 || l.dpr === 1.5) {
        await t.test(`${c.name}: --mark on the target alone lands on it`, () => {
          holds(aim(dir, image, [...l.args, '--mark', `${l.xs.send(l.target.x)},${l.ys.send(l.target.y)}`]), l)
        })
      }
    }

    // At a devicePixelRatio such as 1.1, --mark takes the device pixel where its CSS pixel starts (aim.py: "the device
    // pixel at the start of the CSS pixel that click would land on"), and when that CSS pixel starts past the device
    // pixel's middle, the device pixel shows the CSS pixel before it. So the box and SEND are that one, and agree; the
    // view shows it, and --shift by one column and one row lands on the pixel marked, as aim.py's step 3 says.
    await t.test("110%: --mark alone on a CSS pixel that starts past a device pixel's middle boxes the one before it, the box and SEND agree, and --shift=1,1 lands on it", () => {
      const c = CASES[3]
      const l = layout(c)
      // A CSS pixel that starts past the middle of a device pixel, on both axes.
      const late = (a, size) => Array.from({ length: size }, (_, i) => a.cssOf(i)).find(k => k * l.dpr - Math.floor(k * l.dpr) > 0.5 + 1e-9 && k > a.cssOf(2) && k < a.cssOf(size - 3))
      const k = { x: late(l.xs, l.xs.size), y: late(l.ys, l.ys.size) }
      assert.ok(k.x !== undefined && k.y !== undefined)
      const image = capture(dir, 'late', l)
      const mark = ['--mark', `${l.xs.send(k.x)},${l.ys.send(k.y)}`]
      const said = aim(dir, image, [...l.args, ...mark])
      assert.equal(said.status, 0, said.stderr)
      assert.ok(said.lines.some(line => line.startsWith('mark:') && line.includes(`CSS pixel (${k.x - 1}, ${k.y - 1})`)), `the box is the CSS pixel before the one marked:\n${said.stdout}`)
      assert.ok(said.lines.includes(`SEND: ${fixed2(l.xs.send(k.x - 1))}, ${fixed2(l.ys.send(k.y - 1))}`), `SEND agrees with the box:\n${said.stdout}`)
      const shifted = aim(dir, image, [...l.args, ...mark, '--shift=1,1'])
      assert.equal(shifted.status, 0, shifted.stderr)
      assert.ok(shifted.lines.includes(`SEND: ${fixed2(l.xs.send(k.x))}, ${fixed2(l.ys.send(k.y))}`), `--shift=1,1 lands on the pixel marked:\n${shifted.stdout}`)
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------- the clear failure

/** Runs aim.py with -I -S (no site-packages) and only `stubs` added to sys.path, so the modules there are all it finds. */
const hidden = (stubs, args) =>
  run(PYTHON, ['-I', '-S', '-c', 'import runpy, sys; stubs, script = sys.argv[1], sys.argv[2]; sys.path.insert(0, stubs); sys.argv = [script] + sys.argv[3:]; runpy.run_path(script, run_name="__main__")', stubs, AIM, ...args])

test('aim.py without numpy or Pillow says which is missing and how to install them, and stops before any other work', { skip: PYTHON === null ? NO_PYTHON : false }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'aim-missing-'))
  try {
    const put = (path, text = '') => {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
    put('none/.keep')
    put('numpy-only/numpy/__init__.py')
    for (const module of ['__init__', 'Image', 'ImageDraw', 'ImageFont']) put(`pillow-only/PIL/${module}.py`)
    // With -S and an empty folder, this Python must find neither module, or nothing here can be hidden.
    const found = run(PYTHON, ['-I', '-S', '-c', `import sys; sys.path.insert(0, sys.argv[1]); import importlib.util as u; print(u.find_spec('numpy') is not None or u.find_spec('PIL') is not None)`, join(dir, 'none')])
    if (found.stdout.trim() !== 'False') {
      t.skip(`${PYTHON} -I -S still finds numpy or Pillow, so they can't be hidden without uninstalling them`)
      return
    }
    const out = join(dir, 'view.png')
    const args = [join(dir, 'no-such-capture.png'), '--region', '0,0,10,10', '--out', out]
    for (const [stubs, missing] of [['none', 'numpy and Pillow'], ['numpy-only', 'Pillow'], ['pillow-only', 'numpy']]) {
      await t.test(`${stubs}: missing ${missing}`, () => {
        const said = hidden(join(dir, stubs), args)
        assert.notEqual(said.status, 0)
        // The capture named isn't there and argparse never ran: the message is the only thing it did.
        assert.equal(said.stderr.trim(), `aim: missing ${missing}. aim.py needs Python 3 with numpy and Pillow; install them into this Python's own environment, not with --user (-I skips the user site): ${INSTALL}`)
        assert.equal(said.stdout, '')
        assert.ok(!existsSync(out), 'it wrote no view')
      })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
