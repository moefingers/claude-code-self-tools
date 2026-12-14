// Writes the comment guard's code into the workflow: everything in tools/comment-guard/comment-guard.mjs from its
// `// comment-guard: inline begin` line to its `// comment-guard: inline end` line, byte for byte, replaces each
// such span in .github/workflows/comment-guard.yml's scripts, indented as that span's begin line is. Run after any
// edit to comment-guard.mjs; comment-guard.test.mjs holds every copy equal to the file.
//
//   node tools/comment-guard/embed.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = dirname(fileURLToPath(import.meta.url))
export const DETECTOR = join(HERE, 'comment-guard.mjs')
export const WORKFLOW = join(HERE, '..', '..', '.github', 'workflows', 'comment-guard.yml')
export const BEGIN = '// comment-guard: inline begin'
export const END = '// comment-guard: inline end'

/** The text, refused unless it is printable ASCII with LF line ends: no hidden character rides into the workflow. */
export function plain(name, text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code > 0x7e || (code < 0x20 && code !== 0x0a)) throw new Error(`${name} must be printable ASCII with LF line ends (character ${i})`)
  }
  return text
}

/** The detector's inline span, as lines, from its begin line to its end line. */
export function detectorSpan(text) {
  const lines = text.split('\n')
  const from = lines.indexOf(BEGIN)
  const to = lines.indexOf(END)
  if (from === -1 || to <= from || lines.lastIndexOf(BEGIN) !== from || lines.lastIndexOf(END) !== to) throw new Error('comment-guard.mjs: one begin line, then one end line')
  return lines.slice(from, to + 1)
}

/** Each copy in the workflow: its first and last line, and its begin line's indentation. Begin and end alternate. */
export function workflowSpans(text) {
  const lines = text.split('\n')
  const spans = []
  let open = null
  lines.forEach((line, at) => {
    const mark = line.trim()
    if (mark === BEGIN) {
      if (open !== null) throw new Error(`comment-guard.yml: line ${at + 1} begins a copy inside another`)
      open = { from: at, indent: /^ */.exec(line)[0] }
    } else if (mark === END) {
      if (open === null) throw new Error(`comment-guard.yml: line ${at + 1} ends a copy that never began`)
      spans.push({ ...open, to: at })
      open = null
    }
  })
  if (open !== null) throw new Error('comment-guard.yml: a copy that never ends')
  if (spans.length === 0) throw new Error('comment-guard.yml: no copy of the detector')
  return { lines, spans }
}

/** The workflow's copies, each as lines with its indentation taken off: each must equal detectorSpan. */
export function workflowCopies(text) {
  const { lines, spans } = workflowSpans(text)
  return spans.map(({ from, to, indent }) => lines.slice(from, to + 1).map(line => (line.startsWith(indent) ? line.slice(indent.length) : line)))
}

/** The workflow with each copy replaced by the detector's span. */
export function embedded(workflow, detector) {
  const { lines, spans } = workflowSpans(workflow)
  const span = detectorSpan(detector)
  let out = lines
  for (const { from, to, indent } of [...spans].reverse()) out = [...out.slice(0, from), ...span.map(line => (line === '' ? '' : indent + line)), ...out.slice(to + 1)]
  return out.join('\n')
}

// Run as a command only: never when a test imports this file.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1] && !process.env.NODE_TEST_CONTEXT) {
  const detector = plain('comment-guard.mjs', readFileSync(DETECTOR, 'utf8'))
  const workflow = plain('comment-guard.yml', readFileSync(WORKFLOW, 'utf8'))
  const next = embedded(workflow, detector)
  if (next === workflow) console.log('comment-guard.yml: its copies are current')
  else {
    writeFileSync(WORKFLOW, next)
    console.log('comment-guard.yml: its copies written')
  }
}
