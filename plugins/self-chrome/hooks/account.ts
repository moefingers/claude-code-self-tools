// Claude Code's account, as the plugins read it: the email of the Claude account its .claude.json records (the login a
// new claude process starts on), held against this session's own sign-in ($.session.identity()). self-chrome's account
// match reads it to pick a Chrome profile; self-restart reads it to say when the session it restarts would meet Claude
// Code's account prompt, which the launch then skips.
//
// Canonical copy: shared/hooks/account.ts. It is copied, identical, to the plugins named on the next line, at
// plugins/<name>/hooks/account.ts; `node scripts/sync-shared.mjs` writes those copies. Edit the canonical copy only.
// Copies: self-chrome, self-restart
//
// What it reads, and only that: of this session's own sign-in, its `kind` and its `accountId`; of .claude.json,
// `oauthAccount`'s `emailAddress` and `accountUuid` (the id compared with that `accountId`, and nothing else done with
// either id). The file only once its stat shows a plain file, no link, of at most 4 MiB, and nothing else of it leaves
// claudeAccountOf. No error's own text is kept: it may hold the path, and the path the person's name.
import type { EngineInterface } from 'claude-code'

/** The operating systems the plugins place .claude.json on. */
export type Platform = 'windows' | 'macos'

const BOM = String.fromCharCode(0xfeff)

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A mebibyte, in bytes. */
const MIB = 1024 * 1024

/**
 * Claude Code's config file, which "Holds account details" (Claude Code's own layout,
 * code.claude.com/docs/en/claude-directory.md). Its place, from the same page: "If you set CLAUDE_CONFIG_DIR, every
 * ~/.claude path on this page lives under that directory instead. The same applies to .claude.json, which otherwise sits
 * at ~/.claude.json": beside the .claude folder, not in it. The page names no field of it: `oauthAccount`, its
 * `accountUuid` and its `emailAddress` are from memory, and from another reader of the same file.
 */
export const CLAIM_NAME = '.claude.json'

/**
 * The most of .claude.json read: 4 MiB, $.fs.read's own limit (its answer is refused past it). The file holds Claude
 * Code's whole state, and grows; one past this is not read at all.
 */
export const CLAIM_MAX_BYTES = 4 * MIB

/** The variables .claude.json's place is taken from, as the environment holds them (unset: undefined). */
export type ClaimEnv = { readonly configDir?: string | undefined; readonly userProfile?: string | undefined; readonly home?: string | undefined }

/** A variable's value when it is set and not blank; undefined otherwise. */
const setValue = (value: string | undefined): string | undefined => (value === undefined || value.trim() === '' ? undefined : value)

/**
 * Where Claude Code's .claude.json is: in CLAUDE_CONFIG_DIR when it is set and not blank, else in the home folder
 * (USERPROFILE on Windows, else HOME; HOME on macOS). Undefined when that folder can't be placed for sure: not an
 * absolute local path (on Windows one with a drive, C:\), spaces around it, a network or device path (\\host, //host,
 * \\?\, \\.\, \??\), or a control character. A relative one is Claude Code's to resolve, against a folder this process
 * can't know. The folder's trailing separators are dropped.
 */
export function claimPathOf(platform: Platform, env: ClaimEnv): string | undefined {
  const home = platform === 'windows' ? (setValue(env.userProfile) ?? setValue(env.home)) : setValue(env.home)
  const folder = setValue(env.configDir) ?? home
  if (folder === undefined || folder !== folder.trim() || /[\x00-\x1f\x7f]/.test(folder)) return undefined
  if (/^[\\/]{2}/.test(folder) || /^[\\/]\?\?[\\/]/.test(folder)) return undefined
  if (platform === 'windows') return /^[A-Za-z]:[\\/]/.test(folder) ? `${folder.replace(/[\\/]+$/, '')}\\${CLAIM_NAME}` : undefined
  return folder.startsWith('/') ? `${folder.replace(/\/+$/, '')}/${CLAIM_NAME}` : undefined
}

/** An account id as Claude Code writes one: letters, digits and -, 8 to 64 (from memory, and another reader of the file). */
const ACCOUNT_ID = /^[A-Za-z0-9-]{8,64}$/

/**
 * This session's own sign-in, as $.session.identity() answered it: its kind, and its account's id when it has one; or
 * not asked, when the call was refused (privacy and sec-default refuse a plugin in the `user` tier) or failed.
 */
export type SessionSignIn = { readonly asked: true; readonly kind: string; readonly accountId: string | undefined } | { readonly asked: false }

/**
 * The sign-in kinds that run on a Claude account: a login stored on this machine (`claude.ai`), or a token the host
 * handed over (`oauth-token`), as the engine's types name them. Every other kind runs on none: `console` (a Console
 * login, which from memory runs on an API key it made), `api-key`, `none`, a cloud provider's name (`bedrock`,
 * `vertex`), and any kind a later build adds, which the types say to read as a session with no identity.
 */
const CLAUDE_KINDS: ReadonlySet<string> = new Set(['claude.ai', 'oauth-token'])

/** Whether the session's sign-in may run on a Claude account: a kind of CLAUDE_KINDS, or not asked. */
export const mayHoldClaudeAccount = (session: SessionSignIn): boolean => !session.asked || CLAUDE_KINDS.has(session.kind)

/**
 * What a .claude.json says of Claude Code's account, held against the session's own sign-in: the email of its Claude
 * account (`sessionAsked`: whether the session's account was asked and is the file's); none in the file (no login
 * with an email recorded there); unknown, when the text isn't a JSON object (caught mid-write, say); or, from the
 * session: a sign-in on no Claude account (`session-none`), on another account than the file's (`session-other`), or
 * one that names no account id (`session-unconfirmed`: a host's token before the server answered, say).
 */
export type ClaudeAccount =
  | { readonly kind: 'email'; readonly email: string; readonly sessionAsked: boolean }
  | { readonly kind: 'none' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'session-none' }
  | { readonly kind: 'session-other' }
  | { readonly kind: 'session-unconfirmed' }

/**
 * Claude Code's account in a .claude.json's text, held against `session`: `oauthAccount`'s `emailAddress`, when
 * `oauthAccount` is an object whose `accountUuid` is a plain id (ACCOUNT_ID) and the email is a string holding @; and,
 * when the session was asked, only when its kind runs on a Claude account and its account id is that `accountUuid`,
 * compared whole. The two ids are compared, and nothing else is done with them. The text may start with a BOM. Nothing
 * else of the file leaves this function: the parsed object goes when it returns.
 */
export function claudeAccountOf(text: string, session: SessionSignIn): ClaudeAccount {
  if (!mayHoldClaudeAccount(session)) return { kind: 'session-none' }
  let parsed: unknown
  try {
    parsed = JSON.parse(text.startsWith(BOM) ? text.slice(1) : text)
  } catch {
    return { kind: 'unknown' }
  }
  if (!isRecord(parsed)) return { kind: 'unknown' }
  const account = parsed.oauthAccount
  if (!isRecord(account) || typeof account.accountUuid !== 'string' || !ACCOUNT_ID.test(account.accountUuid)) return { kind: 'none' }
  const email = account.emailAddress
  if (typeof email !== 'string' || !email.includes('@')) return { kind: 'none' }
  if (!session.asked) return { kind: 'email', email, sessionAsked: false }
  if (session.accountId === undefined) return { kind: 'session-unconfirmed' }
  return session.accountId === account.accountUuid ? { kind: 'email', email, sessionAsked: true } : { kind: 'session-other' }
}

/** Why a file wasn't read: not there (or not to be looked at), a link, not a plain file, over its cap, or its read failed. */
export type FileFault = 'missing' | 'link' | 'not-file' | 'too-big' | 'unreadable'

/** Why a file of this stat isn't read: a link, not a plain file, or over `max` bytes; undefined when it is read. */
export function fileFault(stat: { readonly kind: string; readonly isLink: boolean; readonly size: number }, max: number): FileFault | undefined {
  if (stat.isLink) return 'link'
  if (stat.kind !== 'file') return 'not-file'
  return stat.size >= 0 && stat.size <= max ? undefined : 'too-big'
}

// ---------------------------------------------------------------------------------------------
// The reads, each caught, so none throws.

/** A file's text, read only once its stat shows a plain file, no link, of at most `max` bytes; else why not (fileFault). */
export async function readSmall($: EngineInterface, path: string, max: number): Promise<{ readonly text: string } | { readonly fault: FileFault }> {
  let fault: FileFault | undefined
  try {
    fault = fileFault(await $.fs.stat(path), max)
  } catch {
    return { fault: 'missing' }
  }
  if (fault !== undefined) return { fault }
  try {
    return { text: await $.fs.read(path) }
  } catch {
    return { fault: 'unreadable' }
  }
}

/**
 * This session's own sign-in (SessionSignIn): $.session.identity()'s `kind` and `accountId`, and no other field; not
 * asked when the call is refused (privacy and sec-default answer a plugin in the `user` tier with a deny) or fails. The
 * id is only compared with .claude.json's (claudeAccountOf), never kept, returned past it, logged or shown.
 *
 * Its `email` isn't used: it is there only where a managed `forceLoginOrgUUID` lists the account's organization
 * (SessionIdentity, in the engine's types), so on most machines it has none.
 */
export async function sessionSignIn($: EngineInterface): Promise<SessionSignIn> {
  try {
    const identity = await $.session.identity()
    if (identity.deny !== undefined) return { asked: false }
    return { asked: true, kind: typeof identity.kind === 'string' ? identity.kind : '', accountId: typeof identity.accountId === 'string' ? identity.accountId : undefined }
  } catch {
    return { asked: false }
  }
}

/** A variable's value, or undefined when it can't be read. */
async function envValue(read: () => Promise<string | undefined>): Promise<string | undefined> {
  try {
    return await read()
  } catch {
    return undefined
  }
}

/**
 * Claude Code's account, from its .claude.json (claimPathOf, claudeAccountOf): `oauthAccount`'s email, and nothing else
 * of the file, held against the session's own sign-in; or why it can't be read. A session that runs on no Claude account
 * reads no file.
 */
export async function readClaudeAccount($: EngineInterface, platform: Platform, session: SessionSignIn): Promise<ClaudeAccount | { readonly kind: 'unread'; readonly fault: FileFault | 'unplaced' }> {
  if (!mayHoldClaudeAccount(session)) return { kind: 'session-none' }
  const path = claimPathOf(platform, {
    configDir: await envValue(() => $.env.get('CLAUDE_CONFIG_DIR')),
    userProfile: platform === 'windows' ? await envValue(() => $.env.get('USERPROFILE')) : undefined,
    home: await envValue(() => $.env.get('HOME')),
  })
  if (path === undefined) return { kind: 'unread', fault: 'unplaced' }
  const read = await readSmall($, path, CLAIM_MAX_BYTES)
  return 'fault' in read ? { kind: 'unread', fault: read.fault } : claudeAccountOf(read.text, session)
}

// ---------------------------------------------------------------------------------------------
// A resume after a login change.

/**
 * What a resume of this session's own conversation meets, by its account: Claude Code asks at its account prompt ("This
 * session belongs to another account") when the conversation's account is not the one Claude Code is logged in as and
 * that pair isn't one it was told not to ask about again. `prompt`: this session runs on another account than the one
 * .claude.json records, the login the resumed process starts on (claudeAccountOf's `session-other`). `unknown`: anything
 * else, the same account, or no way to tell (the session not asked, no account id, the file unread): nothing is said,
 * since nothing is known.
 */
export const resumeMeets = (account: ClaudeAccount | { readonly kind: 'unread' }): 'prompt' | 'unknown' => (account.kind === 'session-other' ? 'prompt' : 'unknown')

/**
 * The plain words for a resume of a conversation another account started: the launch skips Claude Code's account prompt
 * for that resumed claude and what it starts, only when both accounts are in the person's own list (the self-switch
 * setting `skipAccountPromptOwners`); otherwise the prompt shows. claude-launch.ps1 and the claude wrapper read the
 * conversation's owner against the login, the pairs Claude Code remembers and that list (ACCOUNT_CHECK in the machine code),
 * right before claude, and set CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 when the prompt would show and both are listed
 * (measured on 2.1.352; `--allow-account-switch` answers it for `claude -p` alone). No account, email or id is named.
 */
export const ACCOUNT_PROMPT_SAID =
  "this conversation belongs to another account than the one Claude Code is logged in as now. Its launch skips Claude Code's account prompt (\"This session belongs to another account\") for the resumed claude and what it starts (CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1) only when both accounts are in your skipAccountPromptOwners setting, so it then resumes unattended; otherwise the prompt shows and the resume waits at it. Its next turn goes to the account logged in now"
