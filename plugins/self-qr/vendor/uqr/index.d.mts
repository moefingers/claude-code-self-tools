// Types for the vendored uqr 0.1.3 (index.mjs beside this file), written for self-qr: only what the plugin calls.
// uqr's own declaration file is not vendored.

/** What `encode` answers: the version, the mask chosen, the side in modules (with the border asked for), and the modules, true for dark. */
export interface QrCodeGenerateData {
  version: number
  maskPattern: number
  size: number
  data: boolean[][]
  types: number[][]
}

/** What `encode` takes: the error correction level, whether it may raise it, the versions it may use, the mask, and the light border in modules. */
export interface QrCodeGenerateOptions {
  ecc?: 'L' | 'M' | 'Q' | 'H'
  boostEcc?: boolean
  minVersion?: number
  maxVersion?: number
  maskPattern?: number
  border?: number
  invert?: boolean
}

/** Encodes text (numeric, alphanumeric or UTF-8 bytes, whichever fits all of it) or bytes; throws a RangeError past version 40. */
export declare function encode(data: string | number[], options?: QrCodeGenerateOptions): QrCodeGenerateData
