// The restarted session's first message: the confirmation word for word, and, when the restart named or kept a model,
// a `Model now:` line (the restarted session's own `$.session.model()`) between it and the resume text. Fakes only.
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const TOOL = 'mcp__self-restart__restart_after_turn'
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const WINDOWS = { OS: 'Windows_NT', SystemRoot: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', USERPROFILE: 'C:\\Users\\u' }
const NOW = 1_000_000
const SETTLE = 500
const CONFIRMED = 'self-restart: restarted. You may continue.'
const RESTART = { at: NOW - 30_000, reason: 'Switch the model.', resume: 'Go on with the review.', claim: 'launch:00000000-0000-4000-a000-000000000004' }

/** What `$.session.model()` does in the restarted session: names a model, or fails. */
type Model = string | 'fails'

function engine(on: On, restart: Record<string, unknown>, model: Model) {
  const store = new Map<string, unknown>([['restarts', { [ID]: restart }]])
  const prompts: string[] = []
  const clock = mock.clock(on, { now: NOW })
  mock.session(on)
  mock.env(on, WINDOWS)
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, JSON.parse(JSON.stringify(e.value)))
    return { value: undefined }
  })
  on('state.get', () => ({ value: { value: undefined, version: 1 } }))
  on('state.set', () => ({ value: { isSet: true, version: 2 } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('session.id', () => ({ value: ID }))
  on('session.info', () => ({ value: { transcriptPath: `C:\\Users\\u\\.claude\\projects\\C--work-repo\\${ID}.jsonl` } }))
  on('session.turns', () => ({ value: 3 }))
  on('session.cwd', () => ({ value: 'C:\\work\\repo' }))
  on('session.model', (): never => (model === 'fails' ? ({ deny: 'the model is refused' } as never) : ({ value: model } as never)))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('fs.exists', () => ({ value: true }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', () => ({ value: { tool: TOOL } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('classic.SessionStart', () => ({}))
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)
    return { text: e.text }
  })
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'released\r\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  return { prompts, clock }
}

const start = { cwd: 'C:\\work\\repo', surface: 'terminal', isInteractive: true } as const

/** The resumed process's first message for `restart`, as the classic SessionStart of the resume sends it. */
async function firstMessage($: Engine, on: On, restart: Record<string, unknown>, model: Model): Promise<readonly string[]> {
  const w = engine(on, restart, model)
  await $.session.start(start)
  await $.classic.SessionStart({ source: 'resume', session_id: ID })
  await w.clock.advance(SETTLE)
  return w.prompts
}

test('a restart that named or kept a model: the confirmation, then `Model now:` on its own line, then the resume', async ($, on) => {
  expect(await firstMessage($, on, { ...RESTART, model: 'opus' }, 'claude-opus-5-5')).toEqual([`${CONFIRMED}\nModel now: claude-opus-5-5\nResume: Go on with the review.`])
})

test('what a restart left paused is on its own line, after the model and before the resume', async ($, on) => {
  const paused = 'Left paused, in a worktree this session neither started in nor works in: a merge in C:/work/side. If this session paused it, finish it there.'
  expect(await firstMessage($, on, { ...RESTART, paused }, 'claude-opus-5-5')).toEqual([`${CONFIRMED}\n${paused}\nResume: Go on with the review.`])
})

test('with no resume text the model line follows the confirmation alone', async ($, on) => {
  const bare = { at: RESTART.at, reason: RESTART.reason, claim: RESTART.claim }
  expect(await firstMessage($, on, { ...bare, model: 'sonnet' }, 'claude-sonnet-5-5')).toEqual([`${CONFIRMED}\nModel now: claude-sonnet-5-5`])
})

test('a restart that named no model and kept none: the message is as it was, with no model line', async ($, on) => {
  expect(await firstMessage($, on, RESTART, 'claude-opus-5-5')).toEqual([`${CONFIRMED} Resume: Go on with the review.`])
})

test("a model the restarted session can't read leaves the line out, and the confirmation is unchanged", async ($, on) => {
  expect(await firstMessage($, on, { ...RESTART, model: 'opus' }, 'fails')).toEqual([`${CONFIRMED} Resume: Go on with the review.`])
})

test('every message that carries a model line begins with the confirmation, word for word', async ($, on) => {
  const [message] = await firstMessage($, on, { ...RESTART, model: 'haiku' }, 'claude-haiku-5-5')
  expect(message?.startsWith(`${CONFIRMED}\n`)).toBe(true)
})
