// launch_sessions' go (plugins/self-switch/hooks/input-go.ts), its wiring read as text where an engine test can't
// reach it: every write of the go is session state alone (no `lasts`, so it never outlives the conversation's
// memory), the spend and the take write only while the go stands as read (`ifVersion`), the spend comes before the
// first launch and only when the plan has one (the test kit can't abort a tool call it raises, so a call stopped
// before its first step is shown here), the one waiver names the go, and the prompt hook gives it only from a prompt
// that entered, its isMeta passed on. Each planted fault below must be found. Run with `node --test "scripts/*.test.mjs"`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ROOT } from './sync-shared.mjs'

const HOOKS = join(ROOT, 'plugins', 'self-switch', 'hooks')
const register = readFileSync(join(HOOKS, 'register.ts'), 'utf8')
const inputGo = readFileSync(join(HOOKS, 'input-go.ts'), 'utf8')

const SPEND = 'await $.state.set(inputGoKey, spentGo(held.go, await $.clock.now()), { ifVersion: held.version })'
const TAKE = 'await $.state.set(inputGoKey, given, { ifVersion: kept.version })'
const WAIVER = 'input: go === undefined ? true : { waivedBy: waiverLabel(go) }'
const HOOK = 'if (done.drop === undefined && GO_ORIGINS.has(e.origin.kind)) await takeGo($, { origin: e.origin.kind, isMeta: e.isMeta === true, text: e.text })'
const SPEND_CALL = 'const go = held === undefined || plan.steps.length === 0 ? undefined : await spendGo($, held, asked.sessions.map(s => s.name))'

/** The text of a function declaration, from its `async function <name>(` to the next top-level declaration. */
function body(source, name) {
  const at = source.indexOf(`async function ${name}(`)
  if (at < 0) return ''
  const next = source.slice(at + 1).search(/\n(?:async function|function|export const|const) /)
  return next < 0 ? source.slice(at) : source.slice(at, at + 1 + next)
}

/** Every place the wiring would break, each found. */
function wiringProblems(hooks, logic) {
  const problems = []
  const need = (ok, what) => {
    if (!ok) problems.push(what)
  }
  const writes = hooks.split('\n').filter(line => line.includes('$.state.set(inputGoKey'))
  need(writes.length === 3, `three writes of the go (offer, spend, take), not ${writes.length}`)
  need(!writes.some(line => /\blasts\b/.test(line)), 'no write of the go names `lasts`: it is session state alone')
  need(body(hooks, 'spendGo').includes(SPEND), 'the spend writes only while the go stands as read (ifVersion)')
  need(body(hooks, 'takeGo').includes(TAKE), 'the take writes only while the go stands as read (ifVersion)')
  const waivers = (hooks.match(/waivedBy:/g) ?? []).length + (logic.match(/waivedBy:/g) ?? []).length
  need(waivers === 1 && hooks.includes(WAIVER), 'one waiver in the hooks, naming the go, and only with it')
  const launch = body(hooks, 'launchSessions')
  const plan = launch.indexOf('if (input.plan === true)')
  const spend = launch.indexOf(SPEND_CALL)
  const run = launch.indexOf('await runGridSteps(')
  need(spend >= 0, 'the go is spent only when the plan has a launch in it')
  need(plan >= 0 && spend > plan && run > spend, 'the go is spent after the plan, before the first launch, whatever the launches answer')
  need(hooks.includes(HOOK), 'the prompt hook gives the go only from a prompt that entered, isMeta passed on')
  return problems
}

test('launch_sessions’ go: its writes, its spend, its waiver and its prompt hook, as wired', () => {
  assert.deepEqual(wiringProblems(register, inputGo), [])
})

for (const [name, from, to, expect] of [
  ['a write that outlives the conversation', SPEND, SPEND.replace('{ ifVersion: held.version }', "{ ifVersion: held.version, lasts: 'transcript' }"), /no write of the go names `lasts`/],
  ['a spend that writes whatever stands', SPEND, 'await $.state.set(inputGoKey, spentGo(held.go, await $.clock.now()))', /the spend writes only while/],
  ['a take that writes whatever stands', TAKE, 'await $.state.set(inputGoKey, given)', /the take writes only while/],
  ['a second waiver', WAIVER, `${WAIVER}, also: { waivedBy: 'x' }`, /one waiver in the hooks/],
  ['a waiver with no go', WAIVER, "input: { waivedBy: 'prompt:composer:aaaaaa' }", /one waiver in the hooks/],
  ['the go spent with no launch in the plan', SPEND_CALL, 'const go = held === undefined ? undefined : await spendGo($, held, asked.sessions.map(s => s.name))', /spent only when the plan has a launch/],
  ['a prompt that was dropped giving the go', HOOK, 'if (GO_ORIGINS.has(e.origin.kind)) await takeGo($, { origin: e.origin.kind, isMeta: e.isMeta === true, text: e.text })', /the prompt hook gives the go only/],
  ['isMeta dropped at the hook', HOOK, HOOK.replace('isMeta: e.isMeta === true', 'isMeta: false'), /the prompt hook gives the go only/],
]) {
  test(`planted: ${name}`, () => {
    assert.ok(register.includes(from), `the fault's text is in register.ts: ${from.slice(0, 80)}`)
    const problems = wiringProblems(register.split(from).join(to), inputGo)
    assert.ok(problems.some(p => expect.test(p)), `${name}: found ${JSON.stringify(problems)}`)
  })
}

test('planted: the spend moved after the launches', () => {
  const launch = body(register, 'launchSessions')
  const moved = launch.replace(`  ${SPEND_CALL}\n`, '').replace('  const goLines = ', `  ${SPEND_CALL}\n  const goLines = `)
  assert.notEqual(moved, launch, 'the spend was moved')
  const problems = wiringProblems(register.replace(launch, moved), inputGo)
  assert.ok(problems.some(p => /before the first launch/.test(p)), JSON.stringify(problems))
})
