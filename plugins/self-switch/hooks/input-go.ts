// The person's go for launches the input check refused (launch_sessions).
//
// A launch of another process makes the input check first (machine.ts, inputVerdict), so its new window never opens
// under someone typing: the machine's input idle of 5 s goes ahead, and under it the launch listens to the keyboard for
// 3 s, and a key event refuses it. While the person types on and off, every launch can be refused, even one
// they asked for. The go is the way through, and only the person can give it:
//
//   1. A call whose launches the input check refused issues one code for all of those sessions, in this conversation
//      (issueGo), and its answer says how the person gives it (goRefusalLine). The plugin keeps it as `inputGo`
//      (types/index.d.ts, InputGo), in place of any go before it.
//   2. The person gives it with a prompt of their own whose whole text is `launch anyway <code>` (givenBy, isPhrase).
//      A prompt that only holds the phrase gives nothing, so pasting the refusal, or a message or log that quotes it,
//      gives no go. The prompt's origin is the one Claude Code stamps where the prompt is queued, and it must be one of
//      GO_ORIGINS: `composer`, which Claude Code's declaration (PromptOrigin) gives to "Enter at the prompt, typed or
//      queued, or a click on a transcript link". No tool call, argument or file gets that stamp: a plugin's prompt is
//      `plugin` even when it is sent as the person's words, another session's message is `peer` or
//      `peer-send-message`, and a prompt of no known provenance is `unclassified`.
//   3. A call that names the code (`go`) opens sessions of the go with the input check waived (machine.ts, InputWaiver)
//      and every other check made as ever (goVerdict): all of them, or some, and a later call the rest.
//
// Its lifetime: a go waits GO_GIVE_MS for the person; once given, any number of calls may start with it within GO_USE_MS
// (a call that starts in time runs to its end), in its own conversation alone. A clock that reads earlier than the go's refusal, or than its giving, counts as past its time:
// how long has passed can't be told. The plugin keeps it in its session state, which Claude Code holds in memory and
// empties at a /clear or a /resume.
//
// Once only, per session: each session of the go opens with it once. A call spends the sessions its plan launches
// (usedFor), before its first launch, whatever those launches answer; a session the plan doesn't launch (the grid had no
// place for it) stays the go's. A launch with the go that another check refused (open elsewhere, too little memory),
// or that the person's Stop (Esc) kept from running, spends its session all the same: if the input check refuses it
// on a later call, that call offers a new go. A go kept by 0.6.1 (spent whole, `spentAt`) reads as every session
// opened (usedOf).
//
// What it is for, and its limits:
// - It waives the input check alone, for the sessions its refusal named, each once. Which origins count (GO_ORIGINS) was
//   judged for that and nothing heavier: a later tool that reuses this go to permit something more needs a review of
//   its own of which origins count.
// - A prompt typed at the terminal is only as strong as the terminal: anything that can type into it as the person
//   gives a go, and no check inside a session can tell it from the person. It is a sign of the person's consent, not a
//   bound on what can reach their terminal.
// - `composer` is wider than typing. Besides Enter on a typed or queued prompt, the declaration counts a click on a
//   transcript link; it doesn't say which transcript links submit a prompt. The links an assistant reply's text can
//   hold are `https:`, `http:` and `file:` links, which the surface opens rather than submits (MarkdownProps.text, and
//   the Markdown element: "its links are the surface's own, opened as it opens links"), so the declaration gives text
//   Claude writes no way to become such a link, and doesn't rule out a link Claude Code draws itself. A click is the
//   person's own act.
// - A suggested prompt that is sent is stamped `composer`. Claude Code's own guess at the next prompt is a
//   `prompt.suggest` whose proposer is `suggestion` (PromptSuggestOrigin, who proposed it): it shows dim in the empty
//   box, and "taking it puts it in the box for editing" (PromptSuggestInput.text). Sending it is then Enter at the
//   prompt, and PromptOrigin has no `suggestion` kind, so the prompt is `composer` (read in Claude Code 2.1.314's
//   declaration). A suggestion whose text is exactly the phrase, taken with Tab and sent with Enter, gives the go: the
//   person's own keys, as with a link click above.
// - Installed plugins run inside the same engine, and a hook of theirs can change what this plugin reads: a
//   `prompt.submit` hook can rewrite a prompt's text, and a `state.set` or `state.get` hook can rewrite or forge the
//   go this plugin keeps. The go is only as strong as the plugins installed beside it.
//
// Pure: no `$` and no I/O.
import type { InputGo } from '../types'

export type { InputGo }

/**
 * The prompt origins whose prompt gives a go: `composer`, a prompt typed at this terminal. The one place they are named:
 * another origin is one entry here, its words in ORIGIN_WORDS, and its row in tests/input-go.test.ts.
 */
export const GO_ORIGINS: ReadonlySet<string> = new Set(['composer'])

/** How a prompt of each origin in GO_ORIGINS is said, in the refusal and the log. */
export const ORIGIN_WORDS: Readonly<Record<string, string>> = {
  composer: 'typed at this terminal',
}

/** How long a go waits for the person, from its refusal. */
export const GO_GIVE_MS = 30 * 60_000

/** How long a go lasts once the person has given it. */
export const GO_USE_MS = 10 * 60_000

/** A go's code: 6 of CODE_CHARS. */
export const GO_CODE = /^[a-hjkmnp-z2-9]{6}$/

/** A code's characters: lowercase letters and digits, less those read as another (i, l, o, 0, 1). */
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'

/** The bytes a code takes: below this, 8 x 31, so each of CODE_CHARS is as likely as the next. */
const CODE_BYTE_LIMIT = 8 * CODE_CHARS.length

/** A session a go names, as launch_sessions takes it, less its first prompt. */
export type GoSession = { readonly name: string; readonly id?: string; readonly folder: string }

/** What a prompt says of itself, as `prompt.submit` gives it: its origin's kind, whether the person doesn't see it as typed, its text. */
export type GoPrompt = { readonly origin: string; readonly isMeta: boolean; readonly text: string }

/** A call that names a go: its code, the conversation it runs in, its sessions and the time. */
export type GoCall = { readonly code: string; readonly conversation: string; readonly sessions: readonly GoSession[]; readonly now: number }

/** Whether a call may use the go it names (`ok`, the go it spends), or why not. */
export type GoVerdict = { readonly ok: InputGo } | { readonly why: string }

/** A session as a go names it: its name, its id (null for a new one) and its folder, exactly as the call gave them. */
export const goKey = (session: GoSession): string => JSON.stringify([session.name, session.id ?? null, session.folder])

/** What the person writes to give the go with this code. */
export const goPhrase = (code: string): string => `launch anyway ${code}`

const minutes = (ms: number): string => `${ms / 60_000} minutes`
const stamp = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`

/** How a prompt that gives a go is said: "typed at this terminal", each origin GO_ORIGINS names, in its order. */
const howGiven = (): string =>
  [...GO_ORIGINS]
    .map(origin => ORIGIN_WORDS[origin] ?? origin)
    .join(' or ')

/** How the person gives the go with this code: its phrase as a prompt of its own, and where from. */
const howToGive = (code: string): string => `the person sends \`${goPhrase(code)}\` as a prompt of its own, with nothing else in it, ${howGiven()}`

/**
 * A code from random bytes (crypto.getRandomValues): each byte under CODE_BYTE_LIMIT gives one character, the rest are
 * passed over, so every character is as likely as the next; undefined when fewer than 6 bytes were under it.
 */
export function goCode(bytes: Uint8Array): string | undefined {
  let code = ''
  for (const byte of bytes) {
    if (byte >= CODE_BYTE_LIMIT) continue
    code += CODE_CHARS.charAt(byte % CODE_CHARS.length)
    if (code.length === 6) return code
  }
  return undefined
}

/** The go a refusal issues: its code, for these sessions, in this conversation, now. */
export function issueGo(code: string, conversation: string, sessions: readonly GoSession[], now: number): InputGo {
  if (!GO_CODE.test(code)) throw new Error(`not a go's code: ${JSON.stringify(code)}`)
  return { code, conversation, sessions: sessions.map(goKey), names: sessions.map(s => s.name), issuedAt: now }
}

/**
 * Whether a prompt's text IS `launch anyway <code>`: the whole text, trimmed and in any case, and nothing else. A prompt
 * that only holds the phrase gives no go: the refusal's own line holds it, and so may a pasted message or log that
 * quotes it.
 */
export function isPhrase(text: string, code: string): boolean {
  return GO_CODE.test(code) && text.trim().toLowerCase() === goPhrase(code)
}

/**
 * The go as a prompt leaves it: given by that prompt, or undefined when the prompt gives none. Only a prompt the person
 * typed (its origin one of GO_ORIGINS, and not isMeta), in the go's own conversation, within GO_GIVE_MS of its refusal,
 * whose whole text is its phrase (isPhrase), gives it. A go given already is left as it is.
 */
export function givenBy(go: InputGo | null | undefined, prompt: GoPrompt, conversation: string, now: number): InputGo | undefined {
  if (go === null || go === undefined || go.given !== undefined) return undefined
  if (!GO_ORIGINS.has(prompt.origin) || prompt.isMeta) return undefined
  if (conversation !== go.conversation) return undefined
  if (now < go.issuedAt || now - go.issuedAt > GO_GIVE_MS) return undefined
  if (!isPhrase(prompt.text, go.code)) return undefined
  return { ...go, given: { origin: prompt.origin, at: now } }
}

/**
 * Whether a call may use the go it names: it is this conversation's go of that code, given by the person no more than
 * GO_USE_MS ago, issued for every session the call names (a part of them is enough), and none of those opened with it
 * already. Otherwise why not. While the clock reads earlier than its refusal, or than its giving, it counts as lapsed.
 */
export function goVerdict(go: InputGo | null | undefined, call: GoCall): GoVerdict {
  const { code, now } = call
  if (!GO_CODE.test(code)) return { why: "`go` is the code a refusal for input gave: 6 lowercase letters and digits" }
  if (go === null || go === undefined || go.code !== code || go.conversation !== call.conversation) return { why: `no go ${code} waits in this conversation; a call whose launches the input check refused gives one` }
  if (go.given === undefined) {
    if (now < go.issuedAt) return { why: `the go ${code} lapsed: the clock reads earlier than its refusal` }
    if (now - go.issuedAt > GO_GIVE_MS) return { why: `the go ${code} lapsed: the person didn't give it within ${minutes(GO_GIVE_MS)}` }
    return { why: `the go ${code} isn't given yet: ${howToGive(code)}` }
  }
  if (now < go.given.at) return { why: `the go ${code} lapsed: the clock reads earlier than when the person gave it` }
  if (now - go.given.at > GO_USE_MS) return { why: `the go ${code} lapsed: the person gave it more than ${minutes(GO_USE_MS)} ago` }
  const outside = call.sessions.filter(s => !go.sessions.includes(goKey(s)))
  if (outside.length > 0) return { why: `the go ${code} wasn't given for ${outside.map(s => s.name).join(', ')}: it opens ${go.names.join(', ')} alone, by name, id and folder` }
  const used = usedOf(go)
  const opened = call.sessions.filter(s => used.includes(goKey(s)))
  if (opened.length > 0) return { why: `the go ${code} opened ${opened.map(s => s.name).join(', ')} already: it opens each of its sessions once` }
  return { ok: go }
}

/**
 * The sessions a go has opened (each as goKey names it). A go kept by 0.6.1, under the same state key, has no `used`
 * and says it was spent whole (`spentAt`): every session of it reads as opened, so an upgrade never opens one again.
 */
export function usedOf(go: InputGo): readonly string[] {
  if (go.used !== undefined) return go.used
  return typeof (go as { readonly spentAt?: unknown }).spentAt === 'number' ? go.sessions : []
}

/** The go once a call has launched these of its sessions with it: each spent, so no call opens it with the go again. */
export const usedFor = (go: InputGo, sessions: readonly GoSession[]): InputGo => ({ ...go, used: [...new Set([...usedOf(go), ...sessions.map(goKey)])] })

/** The label a launch's waiver names it by (machine.ts, INPUT_WAIVER_LABEL): `prompt:<origin>:<code>`. */
export function waiverLabel(go: InputGo): string {
  if (go.given === undefined) throw new Error(`the go ${go.code} was not given`)
  return `prompt:${go.given.origin}:${go.code}`
}

/** The refusal's line: which sessions the input check refused, and how the person opens them anyway. */
export function goRefusalLine(go: InputGo): string {
  return (
    `Not opened while the person was typing on this machine (or while the keyboard couldn't be checked): ${go.names.join(', ')}. ` +
    `To open them anyway, ${howToGive(go.code)}, within ${minutes(GO_GIVE_MS)}; ` +
    `then call launch_sessions again with these sessions, or some of them, and go: "${go.code}", in one call or several within ${minutes(GO_USE_MS)} of the person's go. ` +
    'Every other check still holds, and the go opens each of them once.'
  )
}

/** The log's line when the person gives a go. */
export function goGivenLine(go: InputGo): string {
  const origin = go.given?.origin ?? ''
  return `self-switch: the person's go ${go.code} was given, in a prompt ${ORIGIN_WORDS[origin] ?? origin}, for ${go.names.join(', ')}; it opens each of them once, within ${minutes(GO_USE_MS)}.`
}

/** What a launch opened with the go says of it: the go, how and when the person gave it. */
export function goUsedWords(go: InputGo): string {
  const origin = go.given?.origin ?? ''
  return `the input check waived by the person's go ${go.code}, given in a prompt ${ORIGIN_WORDS[origin] ?? origin} at ${stamp(go.given?.at ?? 0)}`
}
