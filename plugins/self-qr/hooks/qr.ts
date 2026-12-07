// self-qr's pure parts, as plain functions of plain values: what a call asks for and why one is refused, each kind's
// text and its escaping, the code itself (uqr, vendored), the terminal's half blocks and their colours, an app's SVG,
// the PNG's bytes, where the PNG goes and the script that writes it, whether a PNG is written, and every word the tool
// answers with. Nothing here calls the engine: register.ts does, and hands these functions what it read.
//
// It imports nothing but the vendored encoder, so scripts/self-qr.test.mjs loads it under Node too, where the PNG's
// stream is inflated by Node's zlib.
import { encode } from '../vendor/uqr/index.mjs'

// ---------------------------------------------------------------------------------------------
// What a call asks for.

export const KINDS = ['url', 'text', 'wifi', 'contact', 'email', 'sms', 'tel', 'geo', 'raw'] as const
export type Kind = (typeof KINDS)[number]

export const ECCS = ['L', 'M', 'Q', 'H'] as const
export type Ecc = (typeof ECCS)[number]

export const PNG_MODES = ['auto', 'always', 'never'] as const
export type PngMode = (typeof PNG_MODES)[number]

export const SECURITIES = ['WPA', 'WEP', 'nopass'] as const
export type Security = (typeof SECURITIES)[number]

/** Medium error correction (15%), which a phone reads off a screen at a glance. */
export const DEFAULT_ECC: Ecc = 'M'
/** The light margin round the code, in modules, as the standard asks. */
export const QUIET = 4
/** The PNG's pixels per module, by default and at most. */
export const DEFAULT_SCALE = 8
export const MAX_SCALE = 16
/** The most characters a caption keeps. */
export const LABEL_MAX = 80

/** The keys the engine puts on a call beside its arguments. */
export const RESERVED = ['tool', 'tool_use_id', 'consent', 'agentId', 'requestMeta'] as const

/** The options every kind takes. */
export const OPTION_KEYS = ['ecc', 'label', 'png', 'scale'] as const

/** Each kind's fields: those it needs, and those it may take. */
export const FIELDS: { readonly [K in Kind]: { readonly required: readonly string[]; readonly optional: readonly string[] } } = {
  url: { required: ['url'], optional: [] },
  text: { required: ['text'], optional: [] },
  wifi: { required: ['ssid'], optional: ['security', 'hidden', 'password'] },
  contact: { required: ['name'], optional: ['phone', 'email', 'org', 'title', 'url', 'address', 'note'] },
  email: { required: ['to'], optional: ['subject', 'body'] },
  sms: { required: ['number'], optional: ['body'] },
  tel: { required: ['number'], optional: [] },
  geo: { required: ['lat', 'lon'], optional: [] },
  raw: { required: ['data'], optional: [] },
}

/** The fields that are no text: `hidden` a yes or no, `lat` and `lon` numbers. */
const BOOLEAN_FIELDS = new Set(['hidden'])
const NUMBER_FIELDS = new Set(['lat', 'lon'])

/** What a call asks for, checked: the text to encode, what it is, and how to show it. */
export type Request = {
  readonly kind: Kind
  /** The text the code holds. */
  readonly payload: string
  /** What was encoded, in a few words, the password masked. */
  readonly summary: string
  /** A Wi-Fi password, masked in every text the tool returns or logs; absent for every other kind. */
  readonly secret?: string
  readonly ecc: Ecc
  /** The caption, one line, the password masked; never encoded. */
  readonly label?: string
  readonly png: PngMode
  readonly scale: number
}

/** A list as a sentence lists it: `a, b or c`. */
export function listed(items: readonly string[], last = 'or'): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} ${last} ${items[items.length - 1] ?? ''}`
}

/** Text on one line, at most `max` characters: line breaks and runs of spaces as one space, a longer one cut with an ellipsis. */
export function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= max ? line : `${line.slice(0, Math.max(0, max - 1))}\u2026`
}

/** `text` with every occurrence of `secret` replaced, so a Wi-Fi password never shows; `text` as it is with no secret. */
export function masked(text: string, secret: string | undefined): string {
  return secret === undefined || secret === '' ? text : text.split(secret).join('[password]')
}

/**
 * `text` on one line of at most `max` characters (clip), with `secret` masked: masked before it is shortened, so a cut
 * or squeezed spaces never show a part of it, and again after, so squeezed spaces never put it together.
 */
export function shown(text: string, max: number, secret: string | undefined): string {
  return masked(clip(masked(text, secret), max), secret)
}

/** A lone half of a surrogate pair: text that has no UTF-8 form, which no QR code can hold. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

/** A scheme, then something: `https://example.com`, `mailto:...`, `otpauth://...`. */
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:\S+$/

/** A phone number with its spaces taken out: an optional leading +, then digits and - ( ) . with a digit among them. */
const PHONE = /^\+?[0-9().-]+$/

/** Whether `text` holds whitespace or a control character anywhere. */
const hasSpaceOrControl = (text: string): boolean => /[\s\u0000-\u001f\u007f-\u009f]/.test(text)

/** A number as a geo URI writes it: up to seven decimals, no exponent, no trailing zeros, never -0. */
export function coordinate(value: number): string {
  const fixed = value.toFixed(7).replace(/\.?0+$/, '')
  return fixed === '-0' ? '0' : fixed
}

/** A phone number as a URI writes it: its spaces taken out. */
export const compactNumber = (number: string): string => number.replace(/\s+/g, '')

/** The Wi-Fi format's escape: a backslash before each of \ ; , : and ". */
export const wifiEscape = (text: string): string => text.replace(/[\\;,:"]/g, c => `\\${c}`)

/** A network's join code: `WIFI:T:<security>;S:<ssid>;P:<password>;H:true;;`, no P for an open network and no H unless hidden. */
export function wifiText(ssid: string, security: Security, password: string | undefined, hidden: boolean): string {
  const parts = [`T:${security}`, `S:${wifiEscape(ssid)}`]
  if (security !== 'nopass') parts.push(`P:${wifiEscape(password ?? '')}`)
  if (hidden) parts.push('H:true')
  return `WIFI:${parts.join(';')};;`
}

/** vCard 3.0's escape for a text value: a backslash before \ ; and ,, and each line break as \n. */
export const vcardEscape = (text: string): string =>
  text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n')

/** A contact's fields beside its name, in the order the card writes them. */
export const CONTACT_FIELDS = ['phone', 'email', 'org', 'title', 'url', 'address', 'note'] as const
export type ContactField = (typeof CONTACT_FIELDS)[number]

/** A contact's fields, all text; `name` alone is needed. */
export type Contact = {
  readonly name: string
  readonly phone?: string
  readonly email?: string
  readonly org?: string
  readonly title?: string
  readonly url?: string
  readonly address?: string
  readonly note?: string
}

/**
 * A contact card as vCard 3.0, its lines ended by CRLF: N (the name whole, as its given name, since a name isn't split
 * into parts here) and FN, then each field given. A text value is escaped; a phone number has its spaces taken out, and
 * a link goes as it is (it holds no space, checked before).
 */
export function vcardText(contact: Contact): string {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:;${vcardEscape(contact.name)};;;`, `FN:${vcardEscape(contact.name)}`]
  if (contact.org !== undefined) lines.push(`ORG:${vcardEscape(contact.org)}`)
  if (contact.title !== undefined) lines.push(`TITLE:${vcardEscape(contact.title)}`)
  if (contact.phone !== undefined) lines.push(`TEL:${compactNumber(contact.phone)}`)
  if (contact.email !== undefined) lines.push(`EMAIL:${vcardEscape(contact.email)}`)
  if (contact.url !== undefined) lines.push(`URL:${contact.url}`)
  if (contact.address !== undefined) lines.push(`ADR:;;${vcardEscape(contact.address)};;;;`)
  if (contact.note !== undefined) lines.push(`NOTE:${vcardEscape(contact.note)}`)
  lines.push('END:VCARD')
  return lines.join('\r\n')
}

/** Percent-encoding for a mailto header's value (RFC 6068): line breaks as CRLF first, a space as %20. */
const mailtoValue = (text: string): string => encodeURIComponent(text.replace(/\r\n|\r|\n/g, '\r\n'))

/** A message to write: `mailto:<to>?subject=...&body=...`, each address percent-encoded but its @, and the values percent-encoded. */
export function mailtoText(to: readonly string[], subject: string | undefined, body: string | undefined): string {
  const addresses = to.map(address => encodeURIComponent(address).replace(/%40/g, '@')).join(',')
  const query: string[] = []
  if (subject !== undefined) query.push(`subject=${mailtoValue(subject)}`)
  if (body !== undefined) query.push(`body=${mailtoValue(body)}`)
  return `mailto:${addresses}${query.length > 0 ? `?${query.join('&')}` : ''}`
}

/** A text message to send: `SMSTO:<number>:<body>`, or `SMSTO:<number>` with no body. */
export const smsText = (number: string, body: string | undefined): string =>
  body === undefined ? `SMSTO:${compactNumber(number)}` : `SMSTO:${compactNumber(number)}:${body}`

/** A number to call: `tel:<number>`. */
export const telText = (number: string): string => `tel:${compactNumber(number)}`

/** A place: `geo:<lat>,<lon>`. */
export const geoText = (lat: number, lon: number): string => `geo:${coordinate(lat)},${coordinate(lon)}`

/** One field's value from a call: text, a yes or no, or a number by the field; or why it is refused. */
type Read = { readonly value: string | boolean | number | undefined } | { readonly refusal: string }

function fieldOf(input: Readonly<Record<string, unknown>>, key: string): Read {
  const value = input[key]
  if (value === undefined || value === null) return { value: undefined }
  if (BOOLEAN_FIELDS.has(key)) return typeof value === 'boolean' ? { value } : { refusal: `\`${key}\` must be true or false.` }
  if (NUMBER_FIELDS.has(key)) return typeof value === 'number' && Number.isFinite(value) ? { value } : { refusal: `\`${key}\` must be a number.` }
  return typeof value === 'string' ? { value } : { refusal: `\`${key}\` must be text.` }
}

/** What a required text field may not be: empty, or only spaces. */
const isBlank = (text: string): boolean => text.trim() === ''

/** The words for what each required field holds, in the refusal of an empty one. */
const WHAT: Readonly<Record<string, string>> = {
  url: 'the link',
  text: 'the text',
  ssid: "the network's name",
  name: "the contact's name",
  to: 'the address to write to',
  number: 'the phone number',
  data: 'the data',
}

function emptySaid(key: string): string {
  return `\`${key}\` is empty: there is nothing to encode. Give ${WHAT[key] ?? 'it'}.`
}

/** A phone number's refusal, or undefined when it is one. */
function phoneRefusal(key: string, number: string): string | undefined {
  const compact = compactNumber(number)
  return PHONE.test(compact) && /[0-9]/.test(compact) ? undefined : `\`${key}\` must be a phone number: digits, an optional leading +, and - ( ) . or spaces.`
}

/** The options every kind takes, checked; or why one is refused. */
function optionsOf(input: Readonly<Record<string, unknown>>): { ecc: Ecc; label?: string; png: PngMode; scale: number } | { refusal: string } {
  const ecc = input.ecc ?? DEFAULT_ECC
  if (typeof ecc !== 'string' || !(ECCS as readonly string[]).includes(ecc)) return { refusal: '`ecc` must be L, M, Q or H (M, the default, suits a screen).' }
  const png = input.png ?? 'auto'
  if (typeof png !== 'string' || !(PNG_MODES as readonly string[]).includes(png)) return { refusal: '`png` must be auto (the default), always or never.' }
  const scale = input.scale ?? DEFAULT_SCALE
  if (typeof scale !== 'number' || !Number.isInteger(scale) || scale < 1 || scale > MAX_SCALE) {
    return { refusal: `\`scale\` must be a whole number of pixels per module, from 1 to ${MAX_SCALE} (${DEFAULT_SCALE} by default).` }
  }
  const label = input.label
  if (label !== undefined && label !== null && typeof label !== 'string') return { refusal: '`label` must be text.' }
  // Kept as given: it is shortened once the secret to mask is known (requestOf).
  return { ecc: ecc as Ecc, png: png as PngMode, scale, ...(typeof label === 'string' && !isBlank(label) ? { label } : {}) }
}

/** The text a kind's fields make, what it is in a few words, and the secret to mask; or why it is refused. */
type Made = { readonly payload: string; readonly summary: string; readonly secret?: string } | { readonly refusal: string }

function made(kind: Kind, f: Readonly<Record<string, string | boolean | number | undefined>>): Made {
  const s = (key: string): string | undefined => (typeof f[key] === 'string' ? (f[key] as string) : undefined)
  switch (kind) {
    case 'url': {
      const url = (s('url') ?? '').trim()
      if (!SCHEME.test(url) || hasSpaceOrControl(url)) {
        return { refusal: '`url` must be a whole link with its scheme and no spaces, such as https://example.com/page (a bare example.com scans as text: use kind text for that).' }
      }
      return { payload: url, summary: `the link ${clip(url, 120)} (${url.length} characters)` }
    }
    case 'text': {
      const text = s('text') ?? ''
      return { payload: text, summary: `text, ${text.length} characters: "${clip(text, 60)}"` }
    }
    case 'raw': {
      const data = s('data') ?? ''
      return { payload: data, summary: `raw data, ${data.length} characters, encoded as given` }
    }
    case 'wifi': {
      const ssid = s('ssid') ?? ''
      const password = s('password')
      const hasPassword = password !== undefined && password !== ''
      const given = s('security')
      if (given !== undefined && !(SECURITIES as readonly string[]).includes(given)) return { refusal: '`security` must be WPA, WEP or nopass.' }
      const security: Security = given === undefined ? (hasPassword ? 'WPA' : 'nopass') : (given as Security)
      if (security !== 'nopass' && !hasPassword) return { refusal: `security ${security} needs \`password\`; an open network is security nopass.` }
      if (security === 'nopass' && hasPassword) return { refusal: 'security nopass takes no `password`: leave it out, or say WPA or WEP.' }
      const hidden = f.hidden === true
      const said = `the Wi-Fi network "${shown(ssid, 60, password)}" (${security}${hidden ? ', hidden' : ''}${hasPassword ? ', its password given and not shown' : ', no password'})`
      return { payload: wifiText(ssid, security, password, hidden), summary: masked(said, password), ...(hasPassword ? { secret: password } : {}) }
    }
    case 'contact': {
      // A field given empty is left out, as one not given.
      const extra: Partial<Record<ContactField, string>> = {}
      for (const key of CONTACT_FIELDS) {
        const value = s(key)
        if (value !== undefined && !isBlank(value)) extra[key] = value.trim()
      }
      const contact: Contact = { name: (s('name') ?? '').trim(), ...extra }
      if (contact.phone !== undefined) {
        const refused = phoneRefusal('phone', contact.phone)
        if (refused !== undefined) return { refusal: refused }
      }
      if (contact.url !== undefined && (!SCHEME.test(contact.url) || hasSpaceOrControl(contact.url))) {
        return { refusal: '`url` must be a whole link with its scheme and no spaces, such as https://example.com.' }
      }
      const fields = CONTACT_FIELDS.filter(key => extra[key] !== undefined)
      return { payload: vcardText(contact), summary: `a contact card (vCard 3.0) for ${clip(contact.name, 60)}${fields.length > 0 ? `, with ${listed(fields, 'and')}` : ''}` }
    }
    case 'email': {
      const to = (s('to') ?? '').split(',').map(address => address.trim()).filter(address => address !== '')
      if (to.length === 0 || to.some(address => hasSpaceOrControl(address) || !/^[^@]+@[^@]+$/.test(address))) {
        return { refusal: '`to` must be one or more email addresses, separated by commas.' }
      }
      const subject = s('subject')
      const body = s('body')
      const parts = [subject !== undefined && subject !== '' ? `subject "${clip(subject, 60)}"` : '', body !== undefined && body !== '' ? `a ${body.length}-character body` : ''].filter(p => p !== '')
      return {
        payload: mailtoText(to, subject === '' ? undefined : subject, body === '' ? undefined : body),
        summary: `an email to ${clip(to.join(', '), 80)}${parts.length > 0 ? `, with ${listed(parts, 'and')}` : ''}`,
      }
    }
    case 'sms': {
      const number = (s('number') ?? '').trim()
      const refused = phoneRefusal('number', number)
      if (refused !== undefined) return { refusal: refused }
      const body = s('body')
      const hasBody = body !== undefined && body !== ''
      return { payload: smsText(number, hasBody ? body : undefined), summary: `a text message to ${compactNumber(number)}${hasBody ? `, with a ${body.length}-character body` : ''}` }
    }
    case 'tel': {
      const number = (s('number') ?? '').trim()
      const refused = phoneRefusal('number', number)
      if (refused !== undefined) return { refusal: refused }
      return { payload: telText(number), summary: `the phone number ${compactNumber(number)}` }
    }
    case 'geo': {
      const lat = f.lat as number
      const lon = f.lon as number
      if (lat < -90 || lat > 90) return { refusal: '`lat` must be a latitude, from -90 to 90.' }
      if (lon < -180 || lon > 180) return { refusal: '`lon` must be a longitude, from -180 to 180.' }
      return { payload: geoText(lat, lon), summary: `the place at ${coordinate(lat)}, ${coordinate(lon)}` }
    }
  }
}

/**
 * What a call asks for, checked, in this order: the kind; no argument another kind or nothing takes; each field's type;
 * each field the kind needs, there and not empty; the kind's own rules; the options. One plain line for each refusal.
 * Capacity is the code's own to refuse (codeOf).
 */
export function requestOf(input: Readonly<Record<string, unknown>>): Request | { refusal: string } {
  const kind = input.kind
  if (typeof kind !== 'string' || !(KINDS as readonly string[]).includes(kind)) return { refusal: `\`kind\` must be one of: ${listed([...KINDS])}.` }
  const k = kind as Kind
  const own = [...FIELDS[k].required, ...FIELDS[k].optional]
  const stray = Object.keys(input).filter(key => key !== 'kind' && !(RESERVED as readonly string[]).includes(key) && !(OPTION_KEYS as readonly string[]).includes(key) && !own.includes(key))
  if (stray.length > 0) {
    const takes = `takes ${listed(own.map(key => `\`${key}\``), 'and')}`
    return { refusal: `kind ${k} ${takes}; ${listed(stray.map(key => `\`${key}\``), 'and')} ${stray.length === 1 ? "isn't one of its fields" : "aren't among its fields"}.` }
  }
  const values: Record<string, string | boolean | number | undefined> = {}
  for (const key of own) {
    const read = fieldOf(input, key)
    if ('refusal' in read) return { refusal: read.refusal }
    values[key] = read.value
  }
  for (const key of FIELDS[k].required) {
    const value = values[key]
    if (value === undefined) return { refusal: `kind ${k} needs \`${key}\`.` }
    if (typeof value === 'string' && (k === 'raw' ? value === '' : isBlank(value))) return { refusal: emptySaid(key) }
  }
  const options = optionsOf(input)
  if ('refusal' in options) return options
  const out = made(k, values)
  if ('refusal' in out) return out
  const secret = out.secret
  return {
    kind: k,
    payload: out.payload,
    summary: masked(out.summary, secret),
    ...(secret === undefined ? {} : { secret }),
    ecc: options.ecc,
    ...(options.label === undefined ? {} : { label: shown(options.label, LABEL_MAX, secret) }),
    png: options.png,
    scale: options.scale,
  }
}

// ---------------------------------------------------------------------------------------------
// The code.

/** The modes the encoder uses, by the text: digits alone, the alphanumeric set alone, or UTF-8 bytes. uqr's own tests. */
export type Mode = 'numeric' | 'alphanumeric' | 'byte'
export const modeOf = (text: string): Mode => (/^\d*$/.test(text) ? 'numeric' : /^[A-Z0-9 $%*+./:-]*$/.test(text) ? 'alphanumeric' : 'byte')

/** The most a QR code holds, at version 40, by mode and error correction (ISO/IEC 18004): digits, characters or bytes. */
export const CAPACITY: { readonly [M in Mode]: { readonly [E in Ecc]: number } } = {
  numeric: { L: 7089, M: 5596, Q: 3993, H: 3057 },
  alphanumeric: { L: 4296, M: 3391, Q: 2420, H: 1852 },
  byte: { L: 2953, M: 2331, Q: 1663, H: 1273 },
}

/** The length of `text` in UTF-8, in bytes; text with a lone surrogate has none, and is checked before. */
export function utf8Length(text: string): number {
  let bytes = 0
  for (const char of text) {
    const point = char.codePointAt(0) ?? 0
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4
  }
  return bytes
}

/** How much `text` is in its mode: digits, characters or bytes. */
export const countOf = (text: string, mode: Mode): number => (mode === 'byte' ? utf8Length(text) : text.length)

const UNITS: { readonly [M in Mode]: string } = { numeric: 'digits', alphanumeric: 'characters', byte: 'bytes' }

/** The refusal of text past what a QR code holds at `ecc`: one line, naming the limit, a lower ecc and a short link. */
export function capacitySaid(text: string, ecc: Ecc): string {
  const mode = modeOf(text)
  const unit = UNITS[mode]
  const lower = ecc === 'L' ? '' : ` A lower ecc holds more (L holds ${CAPACITY[mode].L} ${unit}).`
  return `Too much for one QR code: ${countOf(text, mode)} ${unit} (${mode} mode), and a QR code holds at most ${CAPACITY[mode][ecc]} ${unit} at ecc ${ecc}.${lower} Or encode a short link to it instead.`
}

/** A code: its version, error correction and mask, its side in modules, and its modules with the quiet zone round them (true: dark). */
export type Code = {
  readonly version: number
  readonly ecc: Ecc
  readonly mask: number
  /** The side in modules, without the quiet zone: 4 × version + 17. */
  readonly modules: number
  /** The modules with QUIET light ones on every side, row by row. */
  readonly grid: readonly (readonly boolean[])[]
}

/** The code for `text` at `ecc`, with its quiet zone; or why there is none: no UTF-8 form, or too much for one code. */
export function codeOf(text: string, ecc: Ecc): Code | { refusal: string } {
  if (LONE_SURROGATE.test(text)) return { refusal: 'The text holds half of a character pair (a lone surrogate), which has no UTF-8 form: nothing to encode it as.' }
  const mode = modeOf(text)
  if (countOf(text, mode) > CAPACITY[mode][ecc]) return { refusal: capacitySaid(text, ecc) }
  try {
    const encoded = encode(text, { ecc, border: QUIET })
    return { version: encoded.version, ecc, mask: encoded.maskPattern, modules: encoded.size - 2 * QUIET, grid: encoded.data.map(row => [...row]) }
  } catch (err) {
    if (err instanceof RangeError) return { refusal: capacitySaid(text, ecc) }
    throw err
  }
}

/** A grid as text, one string per row, `1` dark and `0` light. */
export const rowsOf = (grid: readonly (readonly boolean[])[]): string[] => grid.map(row => row.map(dark => (dark ? '1' : '0')).join(''))

// ---------------------------------------------------------------------------------------------
// The terminal's half blocks, and an app's SVG.

/** The colours the terminal row is drawn in, set on it so neither theme of the terminal can invert the code. */
export const DARK = '#000000'
export const LIGHT = '#ffffff'

/** The half blocks, foreground dark on a light background: both halves dark, the top, the bottom, neither. */
export const BLOCKS = { both: '\u2588', top: '\u2580', bottom: '\u2584', none: ' ' } as const

/**
 * The grid as half blocks, two rows of modules to a line, to be drawn in DARK on LIGHT: as many columns as the grid is
 * wide, and half as many lines, rounded up (an odd last row's lower half is light, more quiet zone).
 */
export function halfBlocks(grid: readonly (readonly boolean[])[]): string[] {
  const lines: string[] = []
  for (let y = 0; y < grid.length; y += 2) {
    const top = grid[y] ?? []
    const bottom = grid[y + 1] ?? []
    let line = ''
    for (let x = 0; x < top.length; x += 1) {
      const t = top[x] === true
      const b = bottom[x] === true
      line += t && b ? BLOCKS.both : t ? BLOCKS.top : b ? BLOCKS.bottom : BLOCKS.none
    }
    lines.push(line)
  }
  return lines
}

/** How many shown codes the plugin keeps for their rows to draw. */
export const ROWS_KEPT = 16

/** The line a row draws when its code is no longer held. */
export const GONE = `This QR code is no longer held: self-qr was reloaded, or has shown ${ROWS_KEPT} newer ones since. Ask for it again.`

/**
 * The columns the terminal row keeps spare beside the code: a line that wraps breaks the code beyond reading, and the
 * row may sit a column or two in from the window's edge.
 */
export const SPARE_COLUMNS = 2

/** The columns a code's row needs: the code with its quiet zone, and SPARE_COLUMNS. */
export const columnsNeeded = (grid: readonly (readonly boolean[])[]): number => grid.length + SPARE_COLUMNS

/** The line a terminal too narrow for the code draws instead of it. */
export function tooNarrow(width: number, columns: number, png: string | undefined): string {
  return `QR code: it needs ${width} columns and the terminal has ${columns}. Widen the window to see it${png === undefined ? '' : `, or open the PNG at ${png}`}.`
}

/** The most characters an app's Svg element takes. */
export const SVG_MAX = 131072

/**
 * The grid as an SVG for an app: one unit per module, a white square under a black path of each row's dark runs.
 * Pure vector: no picture, font, link or style.
 */
export function svgOf(grid: readonly (readonly boolean[])[]): string {
  const side = grid.length
  let d = ''
  grid.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      if (row[x] !== true) {
        x += 1
        continue
      }
      let run = 0
      while (row[x + run] === true) run += 1
      d += `M${x},${y}h${run}v1h-${run}z`
      x += run
    }
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><rect width="${side}" height="${side}" fill="${LIGHT}"/><path fill="${DARK}" d="${d}"/></svg>`
}

// ---------------------------------------------------------------------------------------------
// The PNG.

let crcTable: Uint32Array | undefined

/** CRC-32 (the polynomial PNG and zlib name, reflected 0xEDB88320) of `bytes`. */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  if (crcTable === undefined) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let i = start; i < end; i += 1) crc = (crcTable[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** Adler-32, zlib's checksum of the bytes before compression. */
export function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + (bytes[i] ?? 0)) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

/** The most bytes one stored deflate block holds. */
const STORED_MAX = 65535

/**
 * `bytes` as a zlib stream of stored deflate blocks, which need no compressor: the header 78 01, each block's final bit
 * and type 00, its length and that length's complement (little-endian), its bytes; then the Adler-32, big-endian.
 */
export function zlibStored(bytes: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(bytes.length / STORED_MAX))
  const out = new Uint8Array(2 + blocks * 5 + bytes.length + 4)
  out[0] = 0x78
  out[1] = 0x01
  let at = 2
  for (let i = 0; i < blocks; i += 1) {
    const start = i * STORED_MAX
    const length = Math.min(STORED_MAX, bytes.length - start)
    out[at] = i === blocks - 1 ? 1 : 0
    out[at + 1] = length & 0xff
    out[at + 2] = length >>> 8
    out[at + 3] = ~length & 0xff
    out[at + 4] = (~length >>> 8) & 0xff
    out.set(bytes.subarray(start, start + length), at + 5)
    at += 5 + length
  }
  const sum = adler32(bytes)
  out[at] = sum >>> 24
  out[at + 1] = (sum >>> 16) & 0xff
  out[at + 2] = (sum >>> 8) & 0xff
  out[at + 3] = sum & 0xff
  return out
}

/** A PNG chunk: its length, its type, its data and the CRC-32 of type and data. */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length))
  return out
}

/** PNG's signature, its first eight bytes. */
export const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)

/** The scanlines of the grid at `scale` pixels per module, 1-bit grayscale: each row's filter byte 0, then its pixels, 1 white and 0 black, eight to a byte. */
export function scanlines(grid: readonly (readonly boolean[])[], scale: number): Uint8Array {
  const side = grid.length * scale
  const stride = Math.ceil(side / 8)
  const out = new Uint8Array((stride + 1) * side)
  for (let y = 0; y < side; y += 1) {
    const row = grid[Math.floor(y / scale)] ?? []
    const at = y * (stride + 1)
    // Filter type 0, then every bit white, the dark modules' bits cleared.
    out.fill(0xff, at + 1, at + 1 + stride)
    for (let x = 0; x < side; x += 1) {
      if (row[Math.floor(x / scale)] === true) {
        const i = at + 1 + (x >>> 3)
        out[i] = (out[i] ?? 0) & ~(0x80 >>> (x & 7))
      }
    }
  }
  return out
}

/**
 * The grid as a PNG: black on white, 1-bit grayscale, `scale` pixels per module, the quiet zone the grid already has;
 * the signature, IHDR, one IDAT of stored deflate blocks, and IEND, each chunk with its CRC-32.
 */
export function pngOf(grid: readonly (readonly boolean[])[], scale: number): Uint8Array {
  const side = grid.length * scale
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, side)
  view.setUint32(4, side)
  // Bit depth 1, colour type 0 (grayscale), deflate, filter method 0, no interlace.
  header.set([1, 0, 0, 0, 0], 8)
  const parts = [PNG_SIGNATURE, chunk('IHDR', header), chunk('IDAT', zlibStored(scanlines(grid, scale))), chunk('IEND', new Uint8Array(0))]
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Bytes as standard padded base64. */
export function base64Of(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += BASE64.charAt((n >> 18) & 63) + BASE64.charAt((n >> 12) & 63)
    out += b === undefined ? '=' : BASE64.charAt((n >> 6) & 63)
    out += c === undefined ? '=' : BASE64.charAt(n & 63)
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Where the PNG goes, and the script that writes it.

/** The plugin's own folder under the OS temp folder. */
export const FOLDER_NAME = 'self-qr'

/** The PNG's file name, from the SHA-256 of its bytes (lowercase hex): the same code, the same name. */
export const pngName = (sha256: string): string => `qr-${sha256.slice(0, 16)}.png`

/** A drive-absolute Windows folder with nothing in it a path may not hold. */
const WINDOWS_FOLDER = /^[A-Za-z]:\\[^\u0000-\u001f"<>|?*]*$/

/**
 * The plugin's folder under the OS temp folder: on Windows TEMP, else TMP (a drive-absolute path); elsewhere TMPDIR,
 * else /tmp. Or why there is none.
 */
export function pngFolder(isWindows: boolean, env: { readonly TEMP?: string; readonly TMP?: string; readonly TMPDIR?: string }): string | { refusal: string } {
  if (isWindows) {
    const temp = [env.TEMP, env.TMP].find(value => value !== undefined && value !== '')
    if (temp === undefined) return { refusal: 'neither TEMP nor TMP is set, so there is no temp folder to write it in' }
    const folder = temp.replace(/[\\/]+$/, '')
    if (!WINDOWS_FOLDER.test(folder) || folder.length > 200) return { refusal: "the temp folder (TEMP) isn't a plain drive-absolute folder" }
    return `${folder}\\${FOLDER_NAME}`
  }
  const temp = env.TMPDIR !== undefined && env.TMPDIR !== '' ? env.TMPDIR : '/tmp'
  const folder = temp.length > 1 ? temp.replace(/\/+$/, '') : temp
  if (!folder.startsWith('/') || /[\u0000-\u001f]/.test(folder) || folder.length > 200) return { refusal: "the temp folder (TMPDIR) isn't a plain absolute folder" }
  return `${folder === '/' ? '' : folder}/${FOLDER_NAME}`
}

/** The PNG's path in its folder. */
export const pngPath = (folder: string, name: string, isWindows: boolean): string => `${folder}${isWindows ? '\\' : '/'}${name}`

/** The Windows folder as SystemRoot names it: a drive and one plain folder, such as C:\Windows. */
export const SYSTEM_ROOT = /^[A-Za-z]:\\[A-Za-z0-9_ -]{1,64}$/

/** Windows PowerShell by its known path under the Windows folder. */
export const powershellPath = (systemRoot: string): string => `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`

/** The one command the script runs under: it reads standard input to its end, as UTF-8, and runs it as one block. */
export const STDIN_BOOTSTRAP =
  '& ([scriptblock]::Create([IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false)).ReadToEnd()))'

/** `script` as PowerShell's -EncodedCommand takes it: UTF-16LE, then base64. */
export function encodeCommand(script: string): string {
  const bytes = new Uint8Array(script.length * 2)
  for (let i = 0; i < script.length; i += 1) {
    const unit = script.charCodeAt(i)
    bytes[2 * i] = unit & 0xff
    bytes[2 * i + 1] = unit >> 8
  }
  return base64Of(bytes)
}

/** Every quote PowerShell reads as a single quote: the straight one and the four curly ones. */
const SINGLE_QUOTES = /['\u2018\u2019\u201a\u201b]/g

/** `text` as a single-quoted PowerShell literal: every quote PowerShell reads as one, doubled. */
export const literal = (text: string): string => `'${text.replace(SINGLE_QUOTES, quote => quote + quote)}'`

/** What a write prints when the file is there. */
export const WRITTEN = 'written'

/** A process to run: its argument vector, and its standard input. */
export type Call = { readonly argv: readonly string[]; readonly stdin: string }

/**
 * The PNG written on Windows: Windows PowerShell by its known path, no profile, no prompts, the script on standard
 * input; the script makes the folder and writes the bytes from base64, then prints WRITTEN.
 */
export function windowsWrite(powershell: string, folder: string, path: string, base64: string): Call {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$folder = ${literal(folder)}`,
    `$path = ${literal(path)}`,
    '[void][IO.Directory]::CreateDirectory($folder)',
    `[IO.File]::WriteAllBytes($path, [Convert]::FromBase64String('${base64}'))`,
    `'${WRITTEN}'`,
  ].join('\n')
  return { argv: [powershell, '-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand(STDIN_BOOTSTRAP)], stdin: script }
}

/**
 * The PNG written on macOS and Linux: /bin/sh makes the folder (only its owner may enter it), and writes only into a
 * folder that is the user's own and no link, since /tmp is shared; then base64 decodes standard input into the file.
 * Its folder and path are the script's arguments, never spliced into it. GNU and macOS base64 both take --decode; a
 * base64 that doesn't (BusyBox) takes -d.
 */
export const POSIX_SCRIPT = `umask 077 && mkdir -p -- "$1" && [ -d "$1" ] && [ ! -L "$1" ] && [ -O "$1" ] && { if base64 --decode </dev/null >/dev/null 2>&1; then base64 --decode; else base64 -d; fi; } > "$2" && echo ${WRITTEN}`

export function posixWrite(folder: string, path: string, base64: string): Call {
  return { argv: ['/bin/sh', '-c', POSIX_SCRIPT, FOLDER_NAME, folder, path], stdin: `${base64}\n` }
}

// ---------------------------------------------------------------------------------------------
// Whether a PNG is written, and what the tool answers.

/** The terminal's surface: every other one (the desktop app, the mobile app through Remote Control, VS Code) is a chat. */
const TERMINAL = 'terminal'

/**
 * Whether to write the PNG, and why. `never` and `always` say. `auto` asks where the session draws, as the engine says
 * (`$.session.surfaces()`): any surface but the terminal (the desktop app, the mobile app, VS Code, or one the engine
 * doesn't name) is a chat, so a PNG; the terminal alone, none; and when the engine names none or can't be read, it
 * can't tell, so it writes one, as `always` does.
 */
export function pngDecision(png: PngMode, surfaces: readonly string[] | undefined): { readonly write: boolean; readonly why: string; readonly chats: readonly string[] } {
  if (png === 'never') return { write: false, why: 'png: never', chats: [] }
  if (png === 'always') return { write: true, why: 'png: always', chats: (surfaces ?? []).filter(s => s !== TERMINAL) }
  if (surfaces === undefined || surfaces.length === 0) {
    return { write: true, why: "png: auto, and the engine names no surface this session draws on, so it can't tell where the person reads: written as for always", chats: [] }
  }
  const chats = surfaces.filter(s => s !== TERMINAL)
  if (chats.length > 0) return { write: true, why: `png: auto, and the session draws on ${listed(chats, 'and')}, where the person reads a chat`, chats }
  return { write: false, why: 'png: auto, and the session draws on the terminal alone', chats: [] }
}

/** Where the code was shown: placed as a row the person sees, or not, and why. */
export type Shown = { readonly placed: true } | { readonly placed: false; readonly why: string }

/** What happened to the PNG: written at a path, not asked for, or not written and why. */
export type PngOutcome =
  | { readonly kind: 'written'; readonly path: string; readonly side: number; readonly scale: number; readonly chats: readonly string[] }
  | { readonly kind: 'skipped'; readonly why: string }
  | { readonly kind: 'failed'; readonly why: string }

/**
 * The tool's answer: what was encoded, the code's version and size, where it was shown, and the PNG. When no surface
 * drew it, the half blocks follow as a fenced block, said so. The Wi-Fi password is masked in all of it.
 */
export function answerOf(request: Request, code: Code, shown: Shown, png: PngOutcome): string {
  const side = code.grid.length
  const lines = [
    `Encoded: ${request.summary}.`,
    `QR code: version ${code.version}, ${code.modules} by ${code.modules} modules, error correction ${code.ecc}, mask ${code.mask}; ${side} by ${side} with its ${QUIET}-module quiet zone.`,
  ]
  if (request.label !== undefined) lines.push(`Caption: ${request.label} (shown with the code, never encoded).`)
  lines.push(
    shown.placed
      ? `Shown: to the person, as a row at the end of this session's transcript: in the terminal as half blocks, black on white whatever the theme, ${side} columns by ${Math.ceil(side / 2)} lines; in an app as a picture. It is on screen: don't repeat it.`
      : `Shown: nowhere: ${shown.why}. Here it is as text instead, to show the person as it is, in a monospaced font; it reads dark on light, so a dark theme shows it inverted, which some scanners refuse. The PNG is the sure form.`,
  )
  if (png.kind === 'written') {
    const send =
      png.chats.length > 0
        ? `The person follows this session in ${listed([...png.chats], 'and')}: send it to them with your file-sending tool (SendUserFile).`
        : 'When the person reads this session in a chat (the desktop app, the web or the phone through Remote Control), send it to them with your file-sending tool (SendUserFile).'
    lines.push(`PNG: ${png.path}, ${png.side} by ${png.side} pixels (${png.scale} per module), black on white with the quiet zone. ${send}`)
  } else if (png.kind === 'skipped') {
    lines.push(`PNG: none (${png.why}). Call again with png: always for one.`)
  } else {
    // One full stop: a writer's own error line may end with one.
    lines.push(`PNG: not written: ${png.why.replace(/[.\s]+$/, '')}.`)
  }
  if (!shown.placed) lines.push('', '```', ...halfBlocks(code.grid), '```')
  return masked(lines.join('\n'), request.secret)
}
