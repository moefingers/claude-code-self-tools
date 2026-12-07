// self-qr under Node, for what the plugin's own tests can't reach (they run with no Node): the PNG's stream inflated by
// Node's zlib and its chunks' CRCs by Node's crc32, pixel for pixel against the code; and the vendored encoder held to
// the upstream file its header names, by SHA-256. Run with `node --test "scripts/*.test.mjs"`.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { crc32 as nodeCrc32, inflateSync } from 'node:zlib'
import { ROOT } from './sync-shared.mjs'

const PLUGIN = join(ROOT, 'plugins', 'self-qr')
const qr = await import(pathToFileURL(join(PLUGIN, 'hooks', 'qr.ts')).href)

/** Each PNG chunk: type, data, stored CRC, and the CRC Node's zlib computes over type and data. */
function chunks(png) {
  const out = []
  let at = 8
  while (at < png.length) {
    const length = png.readUInt32BE(at)
    out.push({ type: png.subarray(at + 4, at + 8).toString('latin1'), data: png.subarray(at + 8, at + 8 + length), stored: png.readUInt32BE(at + 8 + length), computed: nodeCrc32(png.subarray(at + 4, at + 8 + length)) })
    at += 12 + length
  }
  return out
}

test("the PNG, read by Node: signature, IHDR, every CRC by Node's crc32, and IDAT inflated by Node's zlib, pixel for pixel", () => {
  for (const [text, ecc, scale] of [['https://example.com/qr', 'M', 8], ['WIFI:T:WPA;S:Example;P:example-pass;;', 'H', 3], ['9'.repeat(5596), 'M', 2]]) {
    const code = qr.codeOf(text, ecc)
    assert.ok(!('refusal' in code), code.refusal)
    const png = Buffer.from(qr.pngOf(code.grid, scale))
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const all = chunks(png)
    assert.deepEqual(all.map(c => c.type), ['IHDR', 'IDAT', 'IEND'])
    assert.deepEqual(all.map(c => c.stored === c.computed), [true, true, true])
    const side = code.grid.length * scale
    const ihdr = all[0].data
    assert.deepEqual([ihdr.readUInt32BE(0), ihdr.readUInt32BE(4), ihdr[8], ihdr[9], ihdr[10], ihdr[11], ihdr[12]], [side, side, 1, 0, 0, 0, 0])
    // zlib checks the Adler-32 as it inflates.
    const lines = inflateSync(all[1].data)
    const stride = Math.ceil(side / 8)
    assert.equal(lines.length, (stride + 1) * side)
    const wrong = []
    for (let y = 0; y < side && wrong.length < 10; y += 1) {
      if (lines[y * (stride + 1)] !== 0) wrong.push(`row ${y}: filter ${lines[y * (stride + 1)]}`)
      for (let x = 0; x < side; x += 1) {
        const isBlack = ((lines[y * (stride + 1) + 1 + (x >> 3)] >> (7 - (x & 7))) & 1) === 0
        if (isBlack !== code.grid[Math.floor(y / scale)][Math.floor(x / scale)]) wrong.push(`pixel ${x},${y}`)
      }
    }
    assert.deepEqual(wrong, [], `${text.slice(0, 20)} at ${ecc}, scale ${scale}`)
  }
})

test('the vendored encoder is the upstream file its header names, unchanged, with its MIT licence beside it', () => {
  const file = readFileSync(join(PLUGIN, 'vendor', 'uqr', 'index.mjs'))
  const newline = file.indexOf(0x0a)
  const header = file.subarray(0, newline).toString('utf8')
  assert.match(header, /^\/\/ uqr 0\.1\.3 \(github\.com\/unjs\/uqr, MIT: see LICENSE beside this file\), its dist\/index\.mjs as npm published it on 2026-04-03, unchanged below this line; that file's SHA-256: [0-9a-f]{64}$/)
  const recorded = header.slice(-64)
  assert.equal(recorded, '7f0e61c2f13bb3724edee7bfb876e13c54ac9ee4fcfa283c9fa93cfb1241c325')
  assert.equal(createHash('sha256').update(file.subarray(newline + 1)).digest('hex'), recorded)
  const licence = readFileSync(join(PLUGIN, 'vendor', 'uqr', 'LICENSE'), 'utf8')
  assert.match(licence, /^MIT License\n/)
  assert.match(licence, /Copyright \(c\) Project Nayuki/)
  assert.match(licence, /Permission is hereby granted, free of charge/)
})
