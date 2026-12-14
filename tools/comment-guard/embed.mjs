// Writes the comment guard's code into its workflows. Each piece below is a file of this folder and the span in it
// from its begin line to its end line: that span, byte for byte, replaces each copy in its workflow's scripts,
// indented as that copy's begin line is. comment-guard.mjs goes into .github/workflows/comment-guard.yml, and
// permission-test.mjs into .github/workflows/comment-guard-permission-test.yml. Run after any edit to either
// file; comment-guard.test.mjs holds every copy equal to its file.
//
//   node tools/comment-guard/embed.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = dirname(fileURLToPath(import.meta.url))
const WORKFLOWS = join(HERE, '..', '..', '.github', 'workflows')

/** The pieces: a file, its span's begin and end lines, and the workflow that carries copies of the span. */
export const PIECES = [
  { name: 'comment-guard.mjs', source: join(HERE, 'comment-guard.mjs'), begin: '// comment-guard: inline begin', end: '// comment-guard: inline end', workflow: join(WORKFLOWS, 'comment-guard.yml') },
  { name: 'permission-test.mjs', source: join(HERE, 'permission-test.mjs'), begin: '// permission-test: inline begin', end: '// permission-test: inline end', workflow: join(WORKFLOWS, 'comment-guard-permission-test.yml') },
]
export const [GUARD_PIECE, TEST_PIECE] = PIECES
export const DETECTOR = GUARD_PIECE.source
export const WORKFLOW = GUARD_PIECE.workflow
export const TEST_WORKFLOW = TEST_PIECE.workflow

/** The text, refused unless it is printable ASCII with LF line ends: no hidden character rides into a workflow. */
export function plain(name, text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code > 0x7e || (code < 0x20 && code !== 0x0a)) throw new Error(`${name} must be printable ASCII with LF line ends (character ${i})`)
  }
  return text
}

/** A piece's span in its file, as lines, from its begin line to its end line. */
export function sourceSpan(text, piece = GUARD_PIECE) {
  const lines = text.split('\n')
  const from = lines.indexOf(piece.begin)
  const to = lines.indexOf(piece.end)
  if (from === -1 || to <= from || lines.lastIndexOf(piece.begin) !== from || lines.lastIndexOf(piece.end) !== to) throw new Error(`${piece.name}: one begin line, then one end line`)
  return lines.slice(from, to + 1)
}

/** Each copy of a piece in a workflow: its first and last line, and its begin line's indentation. */
export function workflowSpans(text, piece = GUARD_PIECE) {
  const lines = text.split('\n')
  const spans = []
  let open = null
  lines.forEach((line, at) => {
    const mark = line.trim()
    if (mark === piece.begin) {
      if (open !== null) throw new Error(`line ${at + 1} begins a copy of ${piece.name} inside another`)
      open = { from: at, indent: /^ */.exec(line)[0] }
    } else if (mark === piece.end) {
      if (open === null) throw new Error(`line ${at + 1} ends a copy of ${piece.name} that never began`)
      spans.push({ ...open, to: at })
      open = null
    }
  })
  if (open !== null) throw new Error(`a copy of ${piece.name} that never ends`)
  return { lines, spans }
}

/** A workflow's copies of a piece, each as lines with its indentation taken off: each must equal sourceSpan. */
export function workflowCopies(text, piece = GUARD_PIECE) {
  const { lines, spans } = workflowSpans(text, piece)
  return spans.map(({ from, to, indent }) => lines.slice(from, to + 1).map(line => (line.startsWith(indent) ? line.slice(indent.length) : line)))
}

/** The workflow with each copy of the piece replaced by the piece's span. */
export function embedded(workflow, source, piece = GUARD_PIECE) {
  const { lines, spans } = workflowSpans(workflow, piece)
  if (spans.length === 0) throw new Error(`no copy of ${piece.name} in its workflow`)
  const span = sourceSpan(source, piece)
  let out = lines
  for (const { from, to, indent } of [...spans].reverse()) out = [...out.slice(0, from), ...span.map(line => (line === '' ? '' : indent + line)), ...out.slice(to + 1)]
  return out.join('\n')
}

// Run as a command only: never when a test imports this file.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1] && !process.env.NODE_TEST_CONTEXT) {
  for (const piece of PIECES) {
    const source = plain(piece.name, readFileSync(piece.source, 'utf8'))
    const workflow = plain(piece.workflow, readFileSync(piece.workflow, 'utf8'))
    const next = embedded(workflow, source, piece)
    if (next === workflow) console.log(`${piece.name}: its copies are current`)
    else {
      writeFileSync(piece.workflow, next)
      console.log(`${piece.name}: its copies written`)
    }
  }
}
