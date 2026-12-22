// Every self tool that queues work for the session's idle moment says so in the same words (#67): the description of
// every tool any mod registers ends with the one instruction of shared/hooks/at-idle.ts, to go idle and end every turn
// until its confirmation comes (idleWords, given the tool's confirmation), but for the tools that queue nothing (each
// named here, with why), the one nothing waits on, which ends with shared words of its own, and the wake-up, whose
// timer later turns don't hold back, which ends with its own (wakeWords) and never says to end every turn. The shapes of the
// instruction, the confirmation, the not-done line and the queued answer are pinned here word for word. The rule is
// written once more where every session reads it: the repository's README and the self-hierarchy skill. Run with
// `node --test "scripts/*.test.mjs"`.
//
// What it reads, and what it demands. It reads every file of each mod's folder but its tests, its types and its dot
// folders, and skips a file that is a shared copy (it names its canonical path). In each, every `tool.register(` is a
// registration, comment or not, and each must be in the house form, or the test fails, naming the file:
//   $.tool.register({ name: '<the tool>', description: <NAME>, ...
// with `const <NAME> = [ ... ].join(' ')` in the same file. Of that declaration, with its comment lines left out, the
// last part must be idleWords(<one name, no call inside>) (a tool that queues), WHY_IDLE then NO_WAIT (one nothing
// waits on), or wakeWords(<one name>) with no idleWords, GO_IDLE or "end every turn" anywhere (one on a timer). So a
// tool written any other way, or in any other file of the plugin, fails here rather than slip past.
//
// What it can't see, so a registration written so goes uncounted: one not spelled `tool.register(` (as
// `$.tool['register'](`, a destructured `register(`, `tool.register?.(` or `tool.register.call(`); one in a file that
// carries the text "Canonical copy: shared/" (a shared copy, skipped whole); and one under shared/, which it doesn't
// read. None is in the repository today; write a registration as the house form above.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { copiesOf, mods, ROOT } from './sync-shared.mjs'

const words = await import(pathToFileURL(join(ROOT, 'shared', 'hooks', 'at-idle.ts')).href)

/** The tools that queue nothing for the turn's end, with why: each answers at once, so there is nothing to go idle for. */
const QUEUES_NOTHING = new Map([
  ['tools_check', 'answers at once with what it found'],
  ['session_check', "answers in the call itself, and only reads: it queues nothing for the turn's end"],
  ['context_usage', 'answers at once, and only reads'],
  ['secret_run_command', 'answers at once with a command line, which the session then runs itself'],
  ['cancel_wake', 'takes the wake-up back at once'],
  ['compact_reminder', "sets or reads this conversation's reminder levels at once"],
  ['update_status', 'answers at once, and only reads'],
  ['desktop_windows', 'answers at once, and only reads'],
  ['desktop_read', 'answers at once, and only reads'],
  ['desktop_capture', 'answers at once with a file it wrote, and acts on no window'],
  ['settings_read', 'answers at once, and only reads'],
  ['settings_set', "answers at once with the option changed, or why not: it queues nothing for the turn's end"],
  ['launch_sessions', 'answers in the call itself, once every launch has run (or, with plan, at once): it queues nothing for the turn\'s end'],
  ['launch_shell', 'answers at once with the launch shell order in force, or the one it wrote: it queues nothing for the turn\'s end'],
  ['qr_show', 'answers at once with the code shown and its PNG written: it queues nothing for the turn\'s end'],
  ['flush_file_cache', "answers in the call itself, once the task's log line is read (a minute at most): it queues nothing for the turn's end"],
])

/**
 * The tools nothing waits on, which bring no resume of their own: going idle after one would halt the session with
 * nothing to bring it back. Each ends with WHY_IDLE, then NO_WAIT, and never says GO_IDLE.
 */
const NOTHING_WAITS = new Map([['color_after_turn', 'a prompt bar color, which nothing waits on, and which has no resume']])

/**
 * The tools whose action arms at the turn's end and then runs on a timer that later turns don't hold back, for up to a
 * day (self-wake): a session told to end every turn until it comes could sit through a day, and a wake-up dropped with
 * no message (a closed terminal, a /resume elsewhere) would leave it waiting forever. Each ends with wakeWords(...),
 * and never tells the session to end every turn (no idleWords, no GO_IDLE, no "end every turn").
 */
const ON_A_TIMER = new Map([['wake_after', 'a wake-up, sent by a timer that later turns do not delay']])

/** Every tool the mods register today. A new one changes this list, and is then held to the words below. */
const TOOLS = [
  'cancel_wake',
  'chrome_ensure',
  'clear_after_turn',
  'color_after_turn',
  'compact_after_turn',
  'compact_reminder',
  'context_usage',
  'desktop_capture',
  'desktop_read',
  'desktop_windows',
  'exit_after_turn',
  'flush_file_cache',
  'launch_sessions',
  'launch_shell',
  'qr_show',
  'reconnect_mcp_after_turn',
  'reload_plugins_after_turn',
  'remote_control',
  'restart_after_turn',
  'secret_run_command',
  'session_check',
  'settings_read',
  'settings_set',
  'switch_after_turn',
  'tools_check',
  'update_status',
  'wake_after',
]

/** A registration of any form: what the test counts. */
const ANY_REGISTRATION = /\btool\.register\s*\(/g
/** A registration in the house form: what the test reads. */
const HOUSE_FORM = /\$\.tool\.register\(\{\s*name:\s*'([^']+)',\s*description:\s*([A-Za-z_][A-Za-z0-9_]*)\s*,/g

/** Every file under `dir` but tests, types, node_modules and dot folders, as absolute paths. */
function filesOf(dir) {
  return readdirSync(dir).flatMap(name => {
    if (name.startsWith('.') || name === 'tests' || name === 'types' || name === 'node_modules') return []
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesOf(path) : [path]
  })
}

/** A declaration's text with its comment lines left out, so a comment can't stand in for the words. */
const withoutComments = text =>
  text
    .split('\n')
    .filter(line => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join('\n')

/**
 * What the mods register: each tool read in the house form, with its declaration (comments left out), and one finding
 * for each file whose registrations are not all in that form.
 */
function registrations(root) {
  const tools = []
  const unread = []
  for (const plugin of mods(root)) {
    for (const path of filesOf(join(root, 'plugins', plugin))) {
      const source = readFileSync(path, 'utf8')
      if (/Canonical copy: shared\//.test(source)) continue
      const counted = [...source.matchAll(ANY_REGISTRATION)].length
      if (counted === 0) continue
      const read = [...source.matchAll(HOUSE_FORM)].map(([, name, given]) => {
        const at = source.search(new RegExp(`^(?:export )?const ${given} = \\[`, 'm'))
        const end = at === -1 ? -1 : source.indexOf("].join(' ')", at)
        return { plugin, name, declared: at === -1 || end === -1 ? undefined : withoutComments(source.slice(at, end + "].join(' ')".length)) }
      })
      const file = relative(root, path).split('\\').join('/')
      if (read.length !== counted) unread.push(`${file}: ${counted} tool.register( and ${read.length} in the house form`)
      for (const tool of read) {
        if (tool.declared === undefined) unread.push(`${file}: ${tool.name}'s description is no const [ ... ].join(' ') of this file`)
        else tools.push(tool)
      }
    }
  }
  return { tools, unread }
}

/** What a tool's description leaves out of the shared words, one line per tool; none when every tool says them. */
function unsaid(root) {
  const { tools, unread } = registrations(root)
  return [
    ...unread.map(line => `not in the house form, so not read: ${line}`),
    ...tools.flatMap(({ plugin, name, declared }) => {
      if (QUEUES_NOTHING.has(name)) return name.endsWith('_after_turn') ? [`${plugin} ${name}: a tool named _after_turn queues for the turn's end, so it can't be one that queues nothing`] : []
      if (NOTHING_WAITS.has(name)) {
        const isSaid = /\bWHY_IDLE,\s*NO_WAIT,?\s*\]\.join\(' '\)$/.test(declared) && !/\bidleWords\(|\bGO_IDLE\b/.test(declared)
        return isSaid ? [] : [`${plugin} ${name}: nothing waits on it, so its description ends with WHY_IDLE, then NO_WAIT, from hooks/at-idle.ts, and never says GO_IDLE`]
      }
      if (ON_A_TIMER.has(name)) {
        const isSaid = /\bwakeWords\([^()]*\),?\s*\]\.join\(' '\)$/.test(declared) && !/\bidleWords\(|\bGO_IDLE\b|end every turn/i.test(declared)
        return isSaid ? [] : [`${plugin} ${name}: it runs on a timer later turns don't hold back, so its description ends with wakeWords(...) from hooks/at-idle.ts, and never tells the session to end every turn`]
      }
      return /\bidleWords\([^()]*\),?\s*\]\.join\(' '\)$/.test(declared) ? [] : [`${plugin} ${name}: it queues for the session's idle moment, so its description ends with idleWords(...) from hooks/at-idle.ts`]
    }),
  ]
}

test('the shared words, word for word', () => {
  assert.equal(words.MAY_CONTINUE, 'You may continue.')
  assert.equal(words.GO_IDLE, 'Go idle and end every turn until you see')
  const compacted = words.confirmation('self-compact', 'compacted')
  assert.equal(compacted, 'self-compact: compacted. You may continue.')
  assert.equal(words.idleWords(compacted), 'Go idle and end every turn until you see «self-compact: compacted. You may continue.» confirming it.')
  assert.equal(words.queuedLine('compaction as this turn ends', compacted), 'Queued: compaction as this turn ends. Go idle until «self-compact: compacted. You may continue.».')
  assert.equal(words.followedBy(compacted, 'Resume', 'the next piece.'), 'self-compact: compacted. You may continue. Resume: the next piece.')
  assert.equal(words.followedBy(compacted, 'Resume', undefined), compacted)
  // The not-done line: the reason in parentheses, trimmed, with no closing period; a blank one says so.
  assert.equal(words.notDoneLine('self-compact', 'not compacted', "the turn didn't finish"), "self-compact: not compacted (the turn didn't finish). You may continue.")
  assert.equal(words.notDoneLine('self-mcp', '/mcp reconnect x not run', ' refused. '), 'self-mcp: /mcp reconnect x not run (refused). You may continue.')
  assert.equal(words.notDoneLine('self-clear', 'not cleared', '  '), 'self-clear: not cleared (no reason given). You may continue.')
  assert.equal(words.WHY_IDLE, 'What it queues runs only once your turn has ended and the session is idle, so anything done meanwhile pushes it back.')
  assert.equal(words.NO_WAIT, 'Nothing waits on it, though, and nothing resumes the session after it: you need not end your turn for it; it runs at the next idle moment.')
  assert.equal(words.RELOADED_FIRST, 'the plugins reloaded before it ran')
  // A wake-up's own words: this turn only, never every turn.
  assert.equal(
    words.wakeWords('Wake-up: <note>'),
    'End this turn now: the wait starts when it ends. The wake-up arrives as «Wake-up: <note>»; handle anything that arrives meanwhile, and call cancel_wake if the answer comes first.',
  )
  assert.equal(words.wakeQueuedLine('a wake-up 5 minutes after this turn ends', 'Wake-up: x'), 'Queued: a wake-up 5 minutes after this turn ends. End this turn now; it arrives as «Wake-up: x».')
  assert.ok(!/end every turn|go idle/i.test(words.wakeWords('x') + words.wakeQueuedLine('y', 'x')), 'a wake-up never tells the session to idle every turn')
})

test('every registration in the mods is read, and every tool found is one this test knows', () => {
  const { tools, unread } = registrations(ROOT)
  assert.deepEqual(unread, [], 'write each registration in the house form this test reads (its header says which)')
  assert.deepEqual(
    tools.map(t => t.name).sort(),
    TOOLS,
    'a tool was added or removed: name it in TOOLS, and in QUEUES_NOTHING (with why) only if it answers at once',
  )
  for (const name of [...QUEUES_NOTHING.keys(), ...NOTHING_WAITS.keys(), ...ON_A_TIMER.keys()]) assert.ok(TOOLS.includes(name), `${name} is no tool any more`)
})

test('every tool that queues for the idle moment ends its description with the shared words', () => {
  assert.deepEqual(unsaid(ROOT), [])
})

test('the shared words go to exactly the plugins whose tools say them', () => {
  const saying = [...new Set(registrations(ROOT).tools.filter(t => !QUEUES_NOTHING.has(t.name)).map(t => t.plugin))].sort()
  assert.deepEqual(copiesOf(readFileSync(join(ROOT, 'shared', 'hooks', 'at-idle.ts'), 'utf8'))?.sort(), saying)
  assert.deepEqual(saying, ['self-chrome', 'self-clear', 'self-color', 'self-compact', 'self-exit', 'self-mcp', 'self-reload', 'self-remote-control', 'self-restart', 'self-switch', 'self-wake'])
})

test("a new tool fails unless its description ends with the words, and a registration the test can't read fails too", () => {
  const root = mkdtempSync(join(tmpdir(), 'at-idle-'))
  try {
    const put = (path, text) => {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    put('plugins/self-new/.claude-plugin/plugin.json', '{}')
    put('plugins/self-new/hooks/hooks.json', '{ "modules": ["./register.ts"] }')
    const plugin = (parts, name = 'snooze_after_turn') =>
      `const DESCRIPTION = [\n  'Snoozes once the current turn ends.',\n${parts.map(part => `  ${part},\n`).join('')}].join(' ')\n\nexport const register = on => {\n  on('session.start', async $ => {\n    await $.tool.register({\n      name: '${name}',\n      description: DESCRIPTION,\n    })\n  })\n}\n`
    const left = "self-new snooze_after_turn: it queues for the session's idle moment, so its description ends with idleWords(...) from hooks/at-idle.ts"
    put('plugins/self-new/hooks/register.ts', plugin(["'After calling it, end your turn.'"]))
    assert.deepEqual(unsaid(root), [left])
    put('plugins/self-new/hooks/register.ts', plugin(['idleWords(CONFIRMED)']))
    assert.deepEqual(unsaid(root), [])
    // The words somewhere else than last, or only in a comment, are not the words a description ends with.
    put('plugins/self-new/hooks/register.ts', plugin(['idleWords(CONFIRMED)', "'And one more thing.'"]))
    assert.deepEqual(unsaid(root), [left])
    put('plugins/self-new/hooks/register.ts', plugin(['// idleWords(CONFIRMED),', "'After calling it, end your turn.'"]))
    assert.deepEqual(unsaid(root), [left])
    // A call inside is not read as the words: the confirmation goes in a const of its own.
    put('plugins/self-new/hooks/register.ts', plugin(["idleWords(confirmation('self-new', 'snoozed'))"]))
    assert.deepEqual(unsaid(root), [left])
    // Named as queuing nothing, a tool needs no words; but no _after_turn tool can be named so.
    put('plugins/self-new/hooks/register.ts', plugin(["'Answers at once.'"], 'tools_check'))
    assert.deepEqual(unsaid(root), [])
    // H1: a wake-up ends with wakeWords; told to end every turn, by idleWords or in its own words, it fails.
    const timer = "self-new wake_after: it runs on a timer later turns don't hold back, so its description ends with wakeWords(...) from hooks/at-idle.ts, and never tells the session to end every turn"
    put('plugins/self-new/hooks/register.ts', plugin(['wakeWords(ARRIVES)'], 'wake_after'))
    assert.deepEqual(unsaid(root), [])
    put('plugins/self-new/hooks/register.ts', plugin(['idleWords(ARRIVES)'], 'wake_after'))
    assert.deepEqual(unsaid(root), [timer])
    put('plugins/self-new/hooks/register.ts', plugin(["'Then end every turn until it comes.'", 'wakeWords(ARRIVES)'], 'wake_after'))
    assert.deepEqual(unsaid(root), [timer])
    put('plugins/self-new/hooks/register.ts', plugin(['GO_IDLE', 'wakeWords(ARRIVES)'], 'wake_after'))
    assert.deepEqual(unsaid(root), [timer])
    // A registration in any other form is not read, so it fails: a literal description, the name after the
    // description, a spec held in a name, and one in a file of its own under the plugin.
    const form = "not in the house form, so not read: plugins/self-new/hooks/register.ts: 1 tool.register( and 0 in the house form"
    put('plugins/self-new/hooks/register.ts', "await $.tool.register({ name: 'nap_after', description: 'Naps once the turn ends.', inputSchema: {} })\n")
    assert.deepEqual(unsaid(root), [form])
    put('plugins/self-new/hooks/register.ts', "await $.tool.register({ description: DESCRIPTION, name: 'nap_after' })\n")
    assert.deepEqual(unsaid(root), [form])
    put('plugins/self-new/hooks/register.ts', 'await $.tool.register(spec)\n')
    assert.deepEqual(unsaid(root), [form])
    put('plugins/self-new/hooks/register.ts', plugin(['idleWords(CONFIRMED)']))
    put('plugins/self-new/hooks/tools/nap.js', 'await engine.tool.register({ name: "nap" })\n')
    assert.deepEqual(unsaid(root), ['not in the house form, so not read: plugins/self-new/hooks/tools/nap.js: 1 tool.register( and 0 in the house form'])
    // A name with no declaration of its own in the file is not read either.
    put('plugins/self-new/hooks/tools/nap.js', "await $.tool.register({ name: 'nap', description: ELSEWHERE, inputSchema: {} })\n")
    assert.deepEqual(unsaid(root), ["not in the house form, so not read: plugins/self-new/hooks/tools/nap.js: nap's description is no const [ ... ].join(' ') of this file"])
    // A shared copy is never read for tools.
    put('plugins/self-new/hooks/tools/nap.js', `// Canonical copy: shared/hooks/tools/nap.js.\nawait $.tool.register(spec)\n`)
    assert.deepEqual(unsaid(root), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the rule is written where every session reads it: the README and the self-hierarchy skill', () => {
  // The instruction and the not-done line in their general shapes, with placeholders, as each tool fills them in.
  const rule = words.idleWords(words.confirmation('<plugin>', '<what happened>'))
  const notDone = words.notDoneLine('<plugin>', 'not <done>', '<why>')
  assert.equal(rule, 'Go idle and end every turn until you see «<plugin>: <what happened>. You may continue.» confirming it.')
  assert.equal(notDone, '<plugin>: not <done> (<why>). You may continue.')
  for (const path of ['README.md', 'plugins/self-hierarchy/skills/session-hierarchy/SKILL.md', 'plugins/self-hierarchy/skills/session-hierarchy/reference.md']) {
    const text = readFileSync(join(ROOT, path), 'utf8')
    assert.ok(text.includes(rule), `${path} says the rule in the shared words`)
    assert.ok(text.includes(notDone), `${path} says the not-done line in the shared words`)
    assert.ok(!text.includes('go idle at once'), `${path} no longer says the old words`)
    assert.ok(text.includes(words.NO_WAIT), `${path} says why color_after_turn is the exception, in its shared words`)
    // H1: the wake-up's own rule, in its shared words, and never the idle instruction for it.
    assert.ok(text.includes(words.wakeWords('Wake-up: <note>')), `${path} says the wake-up's own rule in its shared words`)
    assert.ok(!text.includes(words.idleWords('Wake-up: <note>')), `${path} never tells a session to end every turn while a wake-up waits`)
    assert.ok(!/until (you see |its )?`?«?Wake-up/.test(text), `${path} never says to idle until a wake-up`)
  }
})
