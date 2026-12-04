// launch_sessions' go (input-go.ts, in the plugin whose hooks declare the go's state key, found from the code), its
// wiring read as text where an engine test can't reach it: every write of the go, each call read whole across its lines,
// is session state alone (no `lasts`, and no options but `{ ifVersion }` written in the call, so it never outlives the
// conversation's memory), the spend and the take write only while the go stands as read (`ifVersion`), each is declared
// once and called once, the spend comes before the first launch and only when the plan has one (the test kit can't abort
// a tool call it raises, so a call stopped before its first step is shown here), the one waiver across every plugin's
// hooks names the go, and the prompt hook gives it only from a prompt that entered, its isMeta passed on. Each planted fault
// below must be found. Run with `node --test "scripts/*.test.mjs"`.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { copiesOf, mods, ROOT } from './sync-shared.mjs'

const PLUGINS = join(ROOT, 'plugins')

/** Every plugins/<plugin>/hooks/<file>.ts: its plugin, its file and its text. */
function hooksModules() {
  return readdirSync(PLUGINS, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(PLUGINS, entry.name, 'hooks')))
    .flatMap(entry => {
      const dir = join(PLUGINS, entry.name, 'hooks')
      return readdirSync(dir)
        .filter(file => file.endsWith('.ts'))
        .map(file => ({ plugin: entry.name, file, text: readFileSync(join(dir, file), 'utf8') }))
    })
}

/** The plugins that carry a copy of shared/hooks/machine.ts: those its `Copies:` line names, else every mod. */
const MACHINE_COPIES = new Set(copiesOf(readFileSync(join(ROOT, 'shared', 'hooks', 'machine.ts'), 'utf8')) ?? mods())

/** The hooks modules the wiring is read over: every one but the machine.ts copies, where the waiver's type (InputWaiver) is declared. */
const MODULES = hooksModules().filter(m => !(m.file === 'machine.ts' && MACHINE_COPIES.has(m.plugin)))

/** The go's state key as it is declared, naming the plugin that holds the go. */
const GO_KEY = /\bconst inputGoKey = \{ plugin: '([a-z0-9-]+)', key: 'inputGo' \}/

/** The modules that declare the go's state key: one, the register.ts of the plugin it names. */
const HOLDERS = MODULES.filter(m => GO_KEY.test(m.text))
const holder = HOLDERS.length === 1 ? HOLDERS[0] : undefined
/** The holding plugin's register.ts, where the go is wired; empty when no one module holds it, which the first test says. */
const register = holder?.text ?? ''
/** Every other hooks module, where no waiver is. */
const others = MODULES.filter(m => m !== holder).map(m => m.text)

const SPEND = 'await $.state.set(inputGoKey, spentGo(held.go, await $.clock.now()), { ifVersion: held.version })'
const TAKE = 'await $.state.set(inputGoKey, given, { ifVersion: kept.version })'
const OFFER = 'await $.state.set(inputGoKey, go)'
const WAIVER = 'input: go === undefined ? true : { waivedBy: waiverLabel(go) }'
const HOOK = 'if (done.drop === undefined && GO_ORIGINS.has(e.origin.kind)) await takeGo($, { origin: e.origin.kind, isMeta: e.isMeta === true, text: e.text })'
const SPEND_CALL = 'const go = held === undefined || plan.steps.length === 0 ? undefined : await spendGo($, held, asked.sessions.map(s => s.name))'

/** How many times `pattern` (global) matches `text`. */
const count = (text, pattern) => (text.match(pattern) ?? []).length

/** The text of a function declaration, from its `async function <name>(` to the next top-level declaration. */
function body(source, name) {
  const at = source.indexOf(`async function ${name}(`)
  if (at < 0) return ''
  const next = source.slice(at + 1).search(/\n(?:async function|function|export const|const) /)
  return next < 0 ? source.slice(at) : source.slice(at, at + 1 + next)
}

/**
 * The arguments of the call whose `(` is at `open`, each trimmed, split at the call's own depth: a comma in a nested
 * bracket, a string or a template splits nothing, and a comment is left out. A trailing comma adds no argument.
 * Undefined when the call doesn't close.
 */
function argumentsAt(source, open) {
  const args = []
  let current = ''
  let depth = 0
  for (let i = open + 1; i < source.length; i++) {
    const c = source[i]
    if (c === "'" || c === '"' || c === '`') {
      let end = i + 1
      while (end < source.length && source[end] !== c) end += source[end] === '\\' ? 2 : 1
      current += source.slice(i, end + 1)
      i = end
    } else if (c === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i)
      i = end < 0 ? source.length : end - 1
    } else if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2)
      current += ' '
      i = end < 0 ? source.length : end + 1
    } else if (c === '(' || c === '[' || c === '{') {
      depth += 1
      current += c
    } else if (c === ')' && depth === 0) {
      args.push(current.trim())
      if (args.at(-1) === '') args.pop()
      return args
    } else if (c === ')' || c === ']' || c === '}') {
      depth -= 1
      current += c
    } else if (c === ',' && depth === 0) {
      args.push(current.trim())
      current = ''
    } else {
      current += c
    }
  }
  return undefined
}

/** Each `$.state.set(inputGoKey, …)` call in `source`, however its lines run: its arguments (argumentsAt). */
function goWrites(source) {
  return [...source.matchAll(/\$\.state\.set\(\s*inputGoKey\b/g)].map(m => argumentsAt(source, m.index + m[0].indexOf('(')))
}

/** The options a write of the go may take, written in the call: `{ ifVersion }` alone. */
const OPTIONS = /^\{\s*ifVersion:\s*[\w.]+\s*,?\s*\}$/

/** A write of the go as session state alone: the key, the go, and at most OPTIONS; no spread and no `lasts` anywhere in it. */
const isSessionWrite = args =>
  args !== undefined &&
  (args.length === 2 || (args.length === 3 && OPTIONS.test(args[2]))) &&
  !args.some(arg => arg.startsWith('...') || /\blasts\b/.test(arg))

/** Every place the wiring would break, each found: `hooks` is the holding plugin's register.ts, `modules` every other hooks module. */
function wiringProblems(hooks, modules) {
  const problems = []
  const need = (ok, what) => {
    if (!ok) problems.push(what)
  }
  const writes = goWrites(hooks)
  need(writes.length === 3, `three writes of the go (offer, spend, take), not ${writes.length}`)
  need(writes.every(isSessionWrite), 'no write of the go names `lasts`, or options but `{ ifVersion }` written in the call: it is session state alone')
  need(body(hooks, 'spendGo').includes(SPEND), 'the spend writes only while the go stands as read (ifVersion)')
  need(body(hooks, 'takeGo').includes(TAKE), 'the take writes only while the go stands as read (ifVersion)')
  need(count(hooks, /\bspendGo\(/g) === 2, 'spendGo is declared once and called once, by launch_sessions')
  need(count(hooks, /\btakeGo\(/g) === 2, 'takeGo is declared once and called once, by the prompt hook')
  // Any mention of the key counts, so a waiver in shorthand (`{ waivedBy }`) or with a quoted key is counted too.
  const waivers = [hooks, ...modules].reduce((sum, text) => sum + count(text, /\bwaivedBy\b/g), 0)
  need(waivers === 1 && hooks.includes(WAIVER), 'one waiver across every plugin’s hooks (the machine.ts copies aside), naming the go, and only with it')
  const launch = body(hooks, 'launchSessions')
  const plan = launch.indexOf('if (input.plan === true)')
  const spend = launch.indexOf(SPEND_CALL)
  const run = launch.indexOf('await runGridSteps(')
  need(spend >= 0, 'the go is spent only when the plan has a launch in it')
  need(plan >= 0 && spend > plan && run > spend, 'the go is spent after the plan, before the first launch, whatever the launches answer')
  need(hooks.includes(HOOK), 'the prompt hook gives the go only from a prompt that entered, isMeta passed on')
  return problems
}

test('the go is held by one plugin, found from the code: its register.ts declares the go’s state key under its own name', () => {
  assert.equal(HOLDERS.length, 1, `one hooks module declares inputGoKey, not: ${HOLDERS.map(m => `${m.plugin}/hooks/${m.file}`).join(', ') || 'none'}`)
  assert.equal(holder.file, 'register.ts')
  assert.equal(GO_KEY.exec(holder.text)?.[1], holder.plugin)
  assert.ok(others.length > 10, `the other hooks modules were read (${others.length})`)
})

test('launch_sessions’ go: its writes, its spend and its take, its one waiver and its prompt hook, as wired', () => {
  assert.deepEqual(wiringProblems(register, others), [])
})

for (const [name, from, to, expect] of [
  ['a write that outlives the conversation', SPEND, SPEND.replace('{ ifVersion: held.version }', "{ ifVersion: held.version, lasts: 'transcript' }"), /no write of the go names `lasts`/],
  ['a write over several lines that names `lasts`', TAKE, "await $.state.set(inputGoKey, given, {\n    ifVersion: kept.version,\n    lasts: 'transcript',\n  })", /no write of the go names `lasts`/],
  ['a write whose call opens on a line of its own', OFFER, "await $.state.set(\n    inputGoKey,\n    go,\n    { lasts: 'transcript' },\n  )", /no write of the go names `lasts`/],
  ['a write whose options are held in a variable', OFFER, 'await $.state.set(inputGoKey, go, options)', /no write of the go names `lasts`/],
  ['a write whose options are spread into it', TAKE, 'await $.state.set(inputGoKey, given, { ...options, ifVersion: kept.version })', /no write of the go names `lasts`/],
  ['a spend that writes whatever stands', SPEND, 'await $.state.set(inputGoKey, spentGo(held.go, await $.clock.now()))', /the spend writes only while/],
  ['a take that writes whatever stands', TAKE, 'await $.state.set(inputGoKey, given)', /the take writes only while/],
  ['a second call that spends the go', SPEND_CALL, `${SPEND_CALL}\n  await spendGo($, held, [])`, /spendGo is declared once and called once/],
  ['a second call that takes the go', HOOK, `${HOOK}\n    await takeGo($, { origin: 'composer', isMeta: false, text: '' })`, /takeGo is declared once and called once/],
  ['a second waiver', WAIVER, `${WAIVER}, also: { waivedBy: 'x' }`, /one waiver across every plugin/],
  ['a waiver with no go', WAIVER, "input: { waivedBy: 'prompt:composer:aaaaaa' }", /one waiver across every plugin/],
  ['the go spent with no launch in the plan', SPEND_CALL, 'const go = held === undefined ? undefined : await spendGo($, held, asked.sessions.map(s => s.name))', /spent only when the plan has a launch/],
  ['a prompt that was dropped giving the go', HOOK, 'if (GO_ORIGINS.has(e.origin.kind)) await takeGo($, { origin: e.origin.kind, isMeta: e.isMeta === true, text: e.text })', /the prompt hook gives the go only/],
  ['isMeta dropped at the hook', HOOK, HOOK.replace('isMeta: e.isMeta === true', 'isMeta: false'), /the prompt hook gives the go only/],
]) {
  test(`planted: ${name}`, () => {
    assert.ok(register.includes(from), `the fault's text is in register.ts: ${from.slice(0, 80)}`)
    const problems = wiringProblems(register.split(from).join(to), others)
    assert.ok(problems.some(p => expect.test(p)), `${name}: found ${JSON.stringify(problems)}`)
  })
}

for (const [name, planted] of [
  ['a waiver in another hooks module', "checks: { input: { waivedBy: 'prompt:composer:aaaaaa' } }"],
  ['a waiver in shorthand in another hooks module', 'checks: { input: { waivedBy } }'],
]) {
  test(`planted: ${name}`, () => {
    const problems = wiringProblems(register, [...others, planted])
    assert.ok(problems.some(p => /one waiver across every plugin/.test(p)), `${name}: found ${JSON.stringify(problems)}`)
  })
}

test('planted: the spend moved after the launches', () => {
  const launch = body(register, 'launchSessions')
  const moved = launch.replace(`  ${SPEND_CALL}\n`, '').replace('  const goLines = ', `  ${SPEND_CALL}\n  const goLines = `)
  assert.notEqual(moved, launch, 'the spend was moved')
  const problems = wiringProblems(register.replace(launch, moved), others)
  assert.ok(problems.some(p => /before the first launch/.test(p)), JSON.stringify(problems))
})
