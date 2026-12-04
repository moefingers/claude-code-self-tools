// launch_sessions' go (input-go.ts, in the plugin whose hooks declare the go's state key, found from the code), its
// wiring read as text where an engine test can't reach it:
// - every write of the go, each call read whole across its lines, is session state alone (no `lasts`, and no options but
//   `ifVersion` written in the call, so it never outlives the conversation's memory);
// - the go's state key is named only where it is declared (once), read (twice) or written (three times), and in no other
//   hooks module;
// - the spend and the take write only while the go stands as read (`ifVersion`), and each is declared once and called once;
// - the spend takes the sessions the plan launches, comes before the first launch and only when the plan has one (the
//   test kit can't abort a tool call it raises, so a call stopped before its first step is shown here), and launchStep,
//   where the waiver is built, is called once, by launch_sessions, with the go it spent;
// - the one waiver across every plugin's hooks names the go, and the machine.ts copies name the waiver's key only in its
//   type and its check;
// - the prompt hook gives the go only from a prompt that entered, its isMeta passed on.
// Each planted fault below must be found. Run with `node --test "scripts/*.test.mjs"`.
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

/** shared/hooks/machine.ts, the text every machine.ts copy holds (scripts/shared-copies.test.mjs). */
const MACHINE = readFileSync(join(ROOT, 'shared', 'hooks', 'machine.ts'), 'utf8')

/** The plugins that carry a copy of shared/hooks/machine.ts: those its `Copies:` line names, else every mod. */
const MACHINE_COPIES = new Set(copiesOf(MACHINE) ?? mods())

/** The hooks modules the wiring is read over: every one but the machine.ts copies, which MACHINE stands for. */
const MODULES = hooksModules().filter(m => !(m.file === 'machine.ts' && MACHINE_COPIES.has(m.plugin)))

/** The go's state key as it is declared, naming the plugin that holds the go. */
const GO_KEY = /\bconst inputGoKey = \{ plugin: '([a-z0-9-]+)', key: 'inputGo' \}/

/** The go's holder among hooks modules ({ plugin, file, text }): the one module that declares GO_KEY, its plugin's register.ts under its own name; else why not. */
function holderOf(modules) {
  const holders = modules.filter(m => GO_KEY.test(m.text))
  if (holders.length !== 1) return { why: `one hooks module declares inputGoKey, not: ${holders.map(m => `${m.plugin}/hooks/${m.file}`).join(', ') || 'none'}` }
  const [one] = holders
  if (one.file !== 'register.ts' || GO_KEY.exec(one.text)?.[1] !== one.plugin) return { why: `${one.plugin}/hooks/${one.file} declares inputGoKey, but isn't its plugin's register.ts naming its own plugin` }
  return { holder: one }
}

const found = holderOf(MODULES)
const holder = found.holder
/** The holding plugin's register.ts, where the go is wired; empty when no one module holds it, which the first test says. */
const register = holder?.text ?? ''
/** Every other hooks module, where neither the go's key nor a waiver is named. */
const others = MODULES.filter(m => m !== holder).map(m => m.text)

const SPEND = 'await $.state.set(inputGoKey, usedFor(held.go, opening), { ifVersion: held.version })'
const TAKE = 'await $.state.set(inputGoKey, given, { ifVersion: kept.version })'
const OFFER = 'await $.state.set(inputGoKey, go)'
const WAIVER = 'input: go === undefined ? true : { waivedBy: waiverLabel(go) }'
const HOOK = 'if (done.drop === undefined && GO_ORIGINS.has(e.origin.kind)) await takeGo($, { origin: e.origin.kind, isMeta: e.isMeta === true, text: e.text })'
const SPEND_CALL = 'const go = held === undefined || plan.steps.length === 0 ? undefined : await spendGo($, held, plan.steps.map(s => s.session))'
const LAUNCH_CALL = 'await launchStep($, at, dirs.configDirs, heavySlotRoot, maxSessions, run, go, rcForAll)'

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

/** The options a write of the go may take, written in the call: `ifVersion` alone, as `{ ifVersion }` or `{ ifVersion: <a read such as kept.version or kept?.version> }`. */
const OPTIONS = /^\{\s*ifVersion(?:\s*:\s*[\w.?]+)?\s*,?\s*\}$/

/** A write of the go as session state alone: the key, the go, and at most OPTIONS; no spread and no `lasts` anywhere in it. */
const isSessionWrite = args =>
  args !== undefined &&
  (args.length === 2 || (args.length === 3 && OPTIONS.test(args[2]))) &&
  !args.some(arg => arg.startsWith('...') || /\blasts\b/.test(arg))

/**
 * Every place the wiring would break, each found: `hooks` is the holding plugin's register.ts, `modules` every other
 * hooks module, `machine` the text of the machine.ts copies.
 */
function wiringProblems(hooks, modules, machine = MACHINE) {
  const problems = []
  const need = (ok, what) => {
    if (!ok) problems.push(what)
  }
  const writes = goWrites(hooks)
  need(writes.length === 3, `three writes of the go (offer, spend, take), not ${writes.length}`)
  need(writes.every(isSessionWrite), 'no write of the go names `lasts`, or options but `ifVersion` written in the call: it is session state alone')
  // Every mention of the key is one of these, so an alias, a helper handed the key, a type argument or another state
  // method is a mention none of them accounts for.
  const declared = count(hooks, /\bconst inputGoKey = /g)
  const reads = count(hooks, /\$\.state\.get\(inputGoKey\)/g)
  need(declared === 1 && reads === 2 && count(hooks, /\binputGoKey\b/g) === declared + reads + writes.length, "the go's key is named only where it is declared (once), read (twice) or written")
  const quoted = [hooks, ...modules].reduce((sum, text) => sum + count(text, /['"]inputGo['"]/g), 0)
  need(quoted === 1 && modules.every(text => !/\binputGoKey\b/.test(text)), "the go's key is declared once, and named in no other hooks module")
  need(body(hooks, 'spendGo').includes(SPEND), 'the spend writes only while the go stands as read (ifVersion)')
  need(body(hooks, 'takeGo').includes(TAKE), 'the take writes only while the go stands as read (ifVersion)')
  need(count(hooks, /\bspendGo\(/g) === 2, 'spendGo is declared once and called once, by launch_sessions')
  need(count(hooks, /\btakeGo\(/g) === 2, 'takeGo is declared once and called once, by the prompt hook')
  // Any mention of the key counts, so a waiver in shorthand (`{ waivedBy }`) or with a quoted key is counted too.
  const waivers = [hooks, ...modules].reduce((sum, text) => sum + count(text, /\bwaivedBy\b/g), 0)
  need(waivers === 1 && hooks.includes(WAIVER), 'one waiver across every plugin’s hooks (the machine.ts copies aside), naming the go, and only with it')
  // InputWaiver's type, its check's doc, the three reads in its check, and its refusal's words: no waiver built there.
  need(count(machine, /\bwaivedBy\b/g) === 6, 'the machine.ts copies name the waiver’s key only in its type and its check (6 times), building none')
  const launch = body(hooks, 'launchSessions')
  const plan = launch.indexOf('if (input.plan === true)')
  const spend = launch.indexOf(SPEND_CALL)
  const run = launch.indexOf('await runGridSteps(')
  need(spend >= 0, 'the go spends the sessions the plan launches, spent only when the plan has a launch in it')
  need(plan >= 0 && spend > plan && run > spend, 'the go is spent after the plan, before the first launch, whatever the launches answer')
  need(count(hooks, /\blaunchStep\(/g) === 2 && launch.includes(LAUNCH_CALL), 'launchStep, where the waiver is built, is declared once and called once, by launch_sessions with the go it spent')
  need(hooks.includes(HOOK), 'the prompt hook gives the go only from a prompt that entered, isMeta passed on')
  return problems
}

test('the go is held by one plugin, found from the code: its register.ts declares the go’s state key under its own name', () => {
  assert.equal(found.why, undefined)
  assert.ok(others.length > 10, `the other hooks modules were read (${others.length})`)
})

test('launch_sessions’ go: its writes, its key, its spend and its take, its one waiver, its launch and its prompt hook, as wired', () => {
  assert.deepEqual(wiringProblems(register, others), [])
})

test('a write’s options: `ifVersion` alone, written in the call, its value a plain or optional read', () => {
  const rows = [
    ['{ ifVersion: kept.version }', true],
    ['{ ifVersion }', true],
    ['{ ifVersion: kept?.version }', true],
    ['{\n    ifVersion: held.version,\n  }', true],
    ["{ ifVersion: kept.version, lasts: 'transcript' }", false],
    ['{ ...options, ifVersion: kept.version }', false],
    ['{ ifVersion, lasts }', false],
    ['options', false],
  ]
  const wrong = rows.filter(([options, ok]) => isSessionWrite(['inputGoKey', 'given', options]) !== ok).map(([options, ok]) => `${JSON.stringify(options)}: ${ok ? 'refused' : 'taken'}`)
  assert.deepEqual(wrong, [])
})

test('control: the offer written across lines, with a trailing comma and a comment, is read as the same sound write', () => {
  assert.ok(register.includes(OFFER), `the offer's text is in register.ts: ${OFFER}`)
  const reformatted = "await $.state.set(\n    inputGoKey, // this conversation's waiting go\n    go,\n  )"
  assert.deepEqual(wiringProblems(register.split(OFFER).join(reformatted), others), [])
})

for (const [name, from, to, expect] of [
  ['a write that outlives the conversation', SPEND, SPEND.replace('{ ifVersion: held.version }', "{ ifVersion: held.version, lasts: 'transcript' }"), /no write of the go names `lasts`/],
  ['a write over several lines that names `lasts`', TAKE, "await $.state.set(inputGoKey, given, {\n    ifVersion: kept.version,\n    lasts: 'transcript',\n  })", /no write of the go names `lasts`/],
  ['a write whose call opens on a line of its own', OFFER, "await $.state.set(\n    inputGoKey,\n    go,\n    { lasts: 'transcript' },\n  )", /no write of the go names `lasts`/],
  ['a write whose options are held in a variable', OFFER, 'await $.state.set(inputGoKey, go, options)', /no write of the go names `lasts`/],
  ['a write whose options are spread into it', TAKE, 'await $.state.set(inputGoKey, given, { ...options, ifVersion: kept.version })', /no write of the go names `lasts`/],
  ['a fourth write of the go', OFFER, `${OFFER}\n  await $.state.set(inputGoKey, null)`, /three writes of the go/],
  ['a write through an alias of the key', OFFER, "const key = inputGoKey\n  await $.state.set(key, go, { lasts: 'transcript' })", /the go's key is named only where/],
  ['a spend that writes whatever stands', SPEND, 'await $.state.set(inputGoKey, usedFor(held.go, opening))', /the spend writes only while/],
  ['a spend of every session asked for, not the ones the plan launches', SPEND_CALL, SPEND_CALL.replace('plan.steps.map(s => s.session)', 'asked.sessions'), /spends the sessions the plan launches/],
  ['a take that writes whatever stands', TAKE, 'await $.state.set(inputGoKey, given)', /the take writes only while/],
  ['a second call that spends the go', SPEND_CALL, `${SPEND_CALL}\n  await spendGo($, held, [])`, /spendGo is declared once and called once/],
  ['a second call that takes the go', HOOK, `${HOOK}\n    await takeGo($, { origin: 'composer', isMeta: false, text: '' })`, /takeGo is declared once and called once/],
  ['a second launch with the go unspent', LAUNCH_CALL, `${LAUNCH_CALL}\n      if (outcome.refused === 'input' && held !== undefined) await launchStep($, at, dirs.configDirs, heavySlotRoot, maxSessions, run, held.go)`, /launchStep, where the waiver is built, is declared once and called once/],
  ['a second waiver', WAIVER, `${WAIVER}, also: { waivedBy: 'x' }`, /one waiver across every plugin/],
  ['a waiver with no go', WAIVER, "input: { waivedBy: 'prompt:composer:aaaaaa' }", /one waiver across every plugin/],
  ['the go spent with no launch in the plan', SPEND_CALL, 'const go = held === undefined ? undefined : await spendGo($, held, plan.steps.map(s => s.session))', /spent only when the plan has a launch/],
  ['a prompt that was dropped giving the go', HOOK, 'if (GO_ORIGINS.has(e.origin.kind)) await takeGo($, { origin: e.origin.kind, isMeta: e.isMeta === true, text: e.text })', /the prompt hook gives the go only/],
  ['isMeta dropped at the hook', HOOK, HOOK.replace('isMeta: e.isMeta === true', 'isMeta: false'), /the prompt hook gives the go only/],
]) {
  test(`planted: ${name}`, () => {
    assert.ok(register.includes(from), `the fault's text is in register.ts: ${from.slice(0, 80)}`)
    const problems = wiringProblems(register.split(from).join(to), others)
    assert.ok(problems.some(p => expect.test(p)), `${name}: found ${JSON.stringify(problems)}`)
  })
}

for (const [name, planted, expect] of [
  ['a waiver in another hooks module', "checks: { input: { waivedBy: 'prompt:composer:aaaaaa' } }", /one waiver across every plugin/],
  ['a waiver in shorthand in another hooks module', 'checks: { input: { waivedBy } }', /one waiver across every plugin/],
  ['a write of the go with its key written out, in another hooks module', `await $.state.set({ plugin: '${holder?.plugin}', key: 'inputGo' }, null, { lasts: 'transcript' })`, /the go's key is declared once, and named in no other hooks module/],
]) {
  test(`planted: ${name}`, () => {
    const problems = wiringProblems(register, [...others, planted])
    assert.ok(problems.some(p => expect.test(p)), `${name}: found ${JSON.stringify(problems)}`)
  })
}

test('planted: a waiver built in machine.ts', () => {
  const problems = wiringProblems(register, others, `${MACHINE}\nexport const waived: InputWaiver = { waivedBy: 'prompt:composer:aaaaaa' }\n`)
  assert.ok(problems.some(p => /the machine\.ts copies name the waiver/.test(p)), JSON.stringify(problems))
})

test('planted: the go’s holder, each case found', () => {
  const another = "const inputGoKey = { plugin: 'another-plugin', key: 'inputGo' } as const"
  const rows = [
    ['a second module that declares the key', [...MODULES, { plugin: 'another-plugin', file: 'register.ts', text: another }]],
    ['the key declared under another plugin’s name', MODULES.map(m => (m === holder ? { ...m, text: m.text.replace(GO_KEY, "const inputGoKey = { plugin: 'another-plugin', key: 'inputGo' }") } : m))],
  ]
  const missed = rows.filter(([, modules]) => holderOf(modules).why === undefined).map(([name]) => name)
  assert.deepEqual(missed, [])
})

test('planted: the spend moved after the launches', () => {
  const launch = body(register, 'launchSessions')
  const moved = launch.replace(`  ${SPEND_CALL}\n`, '').replace('  const goLines = ', `  ${SPEND_CALL}\n  const goLines = `)
  assert.notEqual(moved, launch, 'the spend was moved')
  const problems = wiringProblems(register.replace(launch, moved), others)
  assert.ok(problems.some(p => /before the first launch/.test(p)), JSON.stringify(problems))
})
