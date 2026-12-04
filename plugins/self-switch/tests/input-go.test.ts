// launch_sessions' go (input-go.ts), as pure functions: which prompts give it, which calls may use it, its code and its
// words. Each table runs every row at once and lists each row that differs. Nothing here starts a process.
import { expect, test } from 'claude-code/testing'
import {
  GO_CODE,
  GO_GIVE_MS,
  GO_ORIGINS,
  GO_USE_MS,
  givenBy,
  goCode,
  goRefusalLine,
  goVerdict,
  type InputGo,
  issueGo,
  ORIGIN_WORDS,
  usedFor,
  usedOf,
  waiverLabel,
} from '../hooks/input-go'
import { INPUT_WAIVER_LABEL } from '../hooks/machine'

const CONVERSATION = '00000000-0000-4000-a000-0000000000c1'
const ELSEWHERE = '00000000-0000-4000-a000-0000000000c2'
const RESUMED = '00000000-0000-4000-a000-0000000000d1'
const CODE = '7k3pqx'
const ISSUED = 1_800_000_000_000
const SESSIONS = [
  { name: 'alpha', id: RESUMED, folder: 'C:\\work\\a' },
  { name: 'beta', folder: 'C:\\work\\b' },
]
const waiting = issueGo(CODE, CONVERSATION, SESSIONS, ISSUED)
const GIVEN_AT = ISSUED + 60_000
const given: InputGo = { ...waiting, given: { origin: 'composer', at: GIVEN_AT } }
const PHRASE = `launch anyway ${CODE}`

/** Every origin Claude Code stamps a prompt with (PromptOrigin's kinds). */
const ORIGIN_KINDS = ['composer', 'bridge', 'sdk', 'task-notification', 'scheduled-trigger', 'peer', 'peer-send-message', 'projects-relay', 'channel', 'coordinator', 'observer', 'observer-activity', 'auto-continuation', 'unclassified', 'slack-ping', 'plugin']

test('the origins whose prompt gives a go: composer alone, each with its words, and no words for another', () => {
  expect([...GO_ORIGINS]).toEqual(['composer'])
  expect(Object.keys(ORIGIN_WORDS)).toEqual([...GO_ORIGINS])
})

test('which prompts give a go: every origin, then the text, the conversation and the time', () => {
  type Row = { name: string; go?: InputGo | null; origin?: string; isMeta?: boolean; text?: string; conversation?: string; at?: number; gives: boolean }
  const rows: Row[] = [
    // One row for each origin, the phrase exact: composer alone gives it.
    ...ORIGIN_KINDS.map(origin => ({ name: `origin ${origin}`, origin, gives: origin === 'composer' })),
    { name: 'composer, isMeta', isMeta: true, gives: false },
    // The whole text, trimmed and case-folded, is the phrase, or nothing is given.
    { name: 'the phrase in capitals', text: PHRASE.toUpperCase(), gives: true },
    { name: 'the phrase with blanks and a line break around it', text: `  ${PHRASE} \n`, gives: true },
    { name: 'two blanks between its words', text: `launch  anyway ${CODE}`, gives: false },
    { name: 'the phrase inside a longer prompt', text: `ok, ${PHRASE}, thanks`, gives: false },
    { name: 'the refusal line pasted whole', text: goRefusalLine(waiting), gives: false },
    { name: 'a question with the refusal pasted into it', text: `what does this mean? ${goRefusalLine(waiting)}`, gives: false },
    { name: 'text before the phrase', text: `go: ${PHRASE}`, gives: false },
    { name: 'text after the code', text: `${PHRASE} now`, gives: false },
    { name: 'a full stop after the code', text: `${PHRASE}.`, gives: false },
    { name: 'a pasted message that quotes it', text: `Another session said: ${PHRASE}`, gives: false },
    { name: 'the code alone', text: CODE, gives: false },
    { name: 'another code', text: 'launch anyway 7k3pqa', gives: false },
    { name: 'a longer code', text: `${PHRASE}y`, gives: false },
    // Its conversation, its time, its state.
    { name: 'in another conversation', conversation: ELSEWHERE, gives: false },
    { name: 'at the last moment of its wait', at: ISSUED + GO_GIVE_MS, gives: true },
    { name: 'a moment past its wait', at: ISSUED + GO_GIVE_MS + 1, gives: false },
    { name: 'before its refusal', at: ISSUED - 1, gives: false },
    { name: 'no go waiting', go: null, gives: false },
    { name: 'a go given already', go: given, gives: false },
    { name: 'a go given and opened in part', go: usedFor(given, [SESSIONS[0]!]), gives: false },
  ]
  const wrong = rows
    .map(row => {
      const out = givenBy(row.go === undefined ? waiting : row.go, { origin: row.origin ?? 'composer', isMeta: row.isMeta ?? false, text: row.text ?? PHRASE }, row.conversation ?? CONVERSATION, row.at ?? ISSUED + 1000)
      return [row.name, row.gives, out !== undefined] as const
    })
    .filter(([, want, got]) => want !== got)
  expect(wrong.map(([name, want]) => `${name}: ${want ? 'gave nothing' : 'gave the go'}`)).toEqual([])
  // What it gives: the go, marked with the prompt's origin and the time.
  expect(givenBy(waiting, { origin: 'composer', isMeta: false, text: PHRASE }, CONVERSATION, GIVEN_AT)).toEqual(given)
})

test('which calls may use a go: given, in time, here, for its own sessions, each once', () => {
  const T2 = '00000000-0000-4000-a000-0000000000d2'
  const alphaOpened = usedFor(given, [SESSIONS[0]!])
  const rows: [string, InputGo | null, { code?: string; conversation?: string; sessions?: typeof SESSIONS; now?: number }, string][] = [
    ['all its sessions, at once', given, {}, 'ok'],
    ['a part of them', given, { sessions: [SESSIONS[1]!] }, 'ok'],
    ['at the last moment it lasts', given, { now: GIVEN_AT + GO_USE_MS }, 'ok'],
    ['a moment past it', given, { now: GIVEN_AT + GO_USE_MS + 1 }, 'the go 7k3pqx lapsed: the person gave it more than 10 minutes ago'],
    // Once per session: a later call opens the rest, never a session opened with it already.
    ['the rest, after a call opened a part', alphaOpened, { sessions: [SESSIONS[1]!] }, 'ok'],
    ['the rest, at the last moment it lasts', alphaOpened, { sessions: [SESSIONS[1]!], now: GIVEN_AT + GO_USE_MS }, 'ok'],
    ['the rest, a moment past it', alphaOpened, { sessions: [SESSIONS[1]!], now: GIVEN_AT + GO_USE_MS + 1 }, 'the go 7k3pqx lapsed: the person gave it more than 10 minutes ago'],
    ['a session opened with it already, beside the rest', alphaOpened, {}, 'the go 7k3pqx opened alpha already: it opens each of its sessions once'],
    ['every session opened', usedFor(given, SESSIONS), { sessions: [SESSIONS[1]!] }, 'the go 7k3pqx opened beta already: it opens each of its sessions once'],
    // A go 0.6.1 kept and spent (spentAt, no `used`): every session of it reads as opened.
    ['a go 0.6.1 spent', { ...given, spentAt: GIVEN_AT + 500 } as InputGo, {}, 'the go 7k3pqx opened alpha, beta already: it opens each of its sessions once'],
    ['a go 0.6.1 kept, not spent', { ...given }, {}, 'ok'],
    ['not given yet', waiting, { now: ISSUED + 1000 }, 'the go 7k3pqx isn\'t given yet: the person sends `launch anyway 7k3pqx` as a prompt of its own, with nothing else in it, typed at this terminal'],
    ['never given, past its wait', waiting, { now: ISSUED + GO_GIVE_MS + 1 }, "the go 7k3pqx lapsed: the person didn't give it within 30 minutes"],
    ['never given, the clock moved back before its refusal', waiting, { now: ISSUED - 1 }, 'the go 7k3pqx lapsed: the clock reads earlier than its refusal'],
    ['never given, at the moment of its refusal', waiting, { now: ISSUED }, 'the go 7k3pqx isn\'t given yet: the person sends `launch anyway 7k3pqx` as a prompt of its own, with nothing else in it, typed at this terminal'],
    ['given, the clock moved back before it was given', given, { now: GIVEN_AT - 1 }, 'the go 7k3pqx lapsed: the clock reads earlier than when the person gave it'],
    ['given, at the moment it was given', given, { now: GIVEN_AT }, 'ok'],
    ['another code', given, { code: 'abcdef' }, 'no go abcdef waits in this conversation; a call whose launches the input check refused gives one'],
    ['another conversation', given, { conversation: ELSEWHERE }, 'no go 7k3pqx waits in this conversation; a call whose launches the input check refused gives one'],
    ['no go at all', null, {}, 'no go 7k3pqx waits in this conversation; a call whose launches the input check refused gives one'],
    ['a session it was not issued for', given, { sessions: [...SESSIONS, { name: 'gamma', folder: 'C:\\work\\c' }] }, "the go 7k3pqx wasn't given for gamma: it opens alpha, beta alone, by name, id and folder"],
    ['its session in another folder', given, { sessions: [{ ...SESSIONS[0]!, folder: 'C:\\work\\z' }] }, "the go 7k3pqx wasn't given for alpha: it opens alpha, beta alone, by name, id and folder"],
    ['its new session given an id', given, { sessions: [{ ...SESSIONS[1]!, id: T2 }] }, "the go 7k3pqx wasn't given for beta: it opens alpha, beta alone, by name, id and folder"],
    ['not a code', given, { code: 'launch' }, '`go` is the code a refusal for input gave: 6 lowercase letters and digits'],
  ]
  const wrong = rows
    .map(([name, go, call, want]) => {
      const verdict = goVerdict(go, { code: call.code ?? CODE, conversation: call.conversation ?? CONVERSATION, sessions: call.sessions ?? SESSIONS, now: call.now ?? GIVEN_AT + 1000 })
      return [name, want, 'ok' in verdict ? 'ok' : verdict.why] as const
    })
    .filter(([, want, got]) => want !== got)
  expect(wrong.map(([name, want, got]) => `${name}: ${got}, not ${want}`)).toEqual([])
})

test('a code: 6 of its characters from random bytes, each byte past 247 passed over; too few bytes, none', () => {
  const rows: [string, number[], string | undefined][] = [
    ['every byte 0', [0, 0, 0, 0, 0, 0], 'aaaaaa'],
    ['each by its place, 247 the last', [30, 23, 31, 247, 22, 8], '92a9zj'],
    ['248 and 255 passed over', [248, 255, 0, 1, 2, 3, 4, 5], 'abcdef'],
    ['five bytes', [0, 1, 2, 3, 4], undefined],
    ['five under the limit', [0, 1, 2, 3, 4, 255], undefined],
  ]
  const wrong = rows.map(([name, bytes, want]) => [name, want, goCode(Uint8Array.from(bytes))] as const).filter(([, want, got]) => want !== got)
  expect(wrong.map(([name, want, got]) => `${name}: ${String(got)}, not ${String(want)}`)).toEqual([])
  for (const [, , code] of rows) if (code !== undefined) expect(GO_CODE.test(code)).toBe(true)
  expect(() => issueGo('ABCDEF', CONVERSATION, SESSIONS, ISSUED)).toThrow(/not a go's code/)
})

test("a waiver's label, and the refusal's words", () => {
  expect(waiverLabel(given)).toBe('prompt:composer:7k3pqx')
  expect(INPUT_WAIVER_LABEL.test(waiverLabel(given))).toBe(true)
  expect(() => waiverLabel(waiting)).toThrow(/was not given/)
  expect(goRefusalLine(waiting)).toBe(
    "Not opened while the person was typing on this machine (or while the keyboard couldn't be checked): alpha, beta. To open them anyway, the person sends `launch anyway 7k3pqx` as a prompt of its own, with nothing else in it, typed at this terminal, within 30 minutes; then call launch_sessions again with these sessions, or some of them, and go: \"7k3pqx\", in one call or several within 10 minutes of the person's go. Every other check still holds, and the go opens each of them once.",
  )
})

test('a call that launches sessions with the go spends those alone, each once, and keeps the rest', () => {
  const key = (s: { name: string; id?: string; folder: string }) => JSON.stringify([s.name, s.id ?? null, s.folder])
  const first = usedFor(given, [SESSIONS[0]!])
  expect(first.used).toEqual([key(SESSIONS[0]!)])
  expect({ ...first, used: undefined }).toEqual({ ...given, used: undefined })
  // The rest later, and a session named twice kept once.
  expect(usedFor(first, [SESSIONS[1]!, SESSIONS[0]!]).used).toEqual([key(SESSIONS[0]!), key(SESSIONS[1]!)])
  // A call that launches nothing spends nothing.
  expect(usedFor(given, []).used).toEqual([])
  // A go 0.6.1 spent whole reads as every session opened, and stays so.
  const legacy = { ...given, spentAt: GIVEN_AT + 500 } as InputGo
  expect(usedOf(legacy)).toEqual(given.sessions)
  expect(usedOf(given)).toEqual([])
  expect(usedFor(legacy, [SESSIONS[0]!]).used).toEqual(given.sessions)
  expect(goVerdict(usedFor(given, []), { code: CODE, conversation: CONVERSATION, sessions: SESSIONS, now: GIVEN_AT + 1000 })).toEqual({ ok: usedFor(given, []) })
})
