/**
 * Zero-dependency text encoding/decoding helpers with BOM, CRLF/LF, and GBK support.
 *
 * Uses Node's built-in ICU TextDecoder for decoding and lazily builds a reverse
 * Unicode -> GBK double-byte map from TextDecoder('gbk') for lossless GBK writing.
 */

const UTF8_BOM = new Uint8Array([0xef, 0xbb, 0xbf])
const UTF16LE_BOM = new Uint8Array([0xff, 0xfe])

const utf8Decoder = new TextDecoder('utf-8')
const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true })
const utf8Encoder = new TextEncoder()

/** @type {TextDecoder | null} */
let cachedGbkDecoder = null
/** @type {Map<number, [number, number]> | null} */
let cachedGbkEncodeMap = null

function getGbkDecoder() {
  if (!cachedGbkDecoder) {
    cachedGbkDecoder = new TextDecoder('gbk')
  }
  return cachedGbkDecoder
}

/**
 * Lazily construct a reverse map from Unicode code point -> [b1, b2] GBK bytes.
 * Appends 0x0a after every 2-byte candidate so an invalid lead byte cannot consume
 * the following entry's lead byte during ICU decoding.
 * @returns {Map<number, [number, number]>}
 */
function getGbkEncodeMap() {
  if (cachedGbkEncodeMap) return cachedGbkEncodeMap
  const map = new Map()
  const pairs = []
  const buf = new Uint8Array(126 * 190 * 3)
  let off = 0
  for (let b1 = 0x81; b1 <= 0xfe; b1++) {
    for (let b2 = 0x40; b2 <= 0xfe; b2++) {
      if (b2 === 0x7f) continue
      pairs.push([b1, b2])
      buf[off++] = b1
      buf[off++] = b2
      buf[off++] = 0x0a
    }
  }
  const decoded = getGbkDecoder().decode(buf.subarray(0, off))
  const parts = decoded.split('\n')
  const count = Math.min(pairs.length, parts.length)
  for (let i = 0; i < count; i++) {
    const ch = parts[i]
    if (ch.length === 1 && ch !== '\ufffd') {
      const cp = ch.codePointAt(0)
      if (cp !== undefined && cp >= 0x80 && !map.has(cp)) {
        map.set(cp, pairs[i])
      }
    }
  }
  cachedGbkEncodeMap = map
  return map
}

/**
 * Normalize user-facing encoding aliases.
 * @param {string | undefined | null} name
 * @returns {'utf-8' | 'utf-8-bom' | 'gbk' | 'gb18030' | 'utf-16le' | 'latin1' | 'auto'}
 */
export function normalizeEncoding(name) {
  const lower = String(name ?? 'utf-8').trim().toLowerCase()
  if (lower === '' || lower === 'utf8' || lower === 'utf-8') return 'utf-8'
  if (lower === 'utf8-bom' || lower === 'utf-8-bom' || lower === 'utf8bom') return 'utf-8-bom'
  if (lower === 'gbk' || lower === 'cp936' || lower === 'ms936') return 'gbk'
  if (lower === 'gb2312') return 'gbk'
  if (lower === 'gb18030') return 'gb18030'
  if (lower === 'utf16le' || lower === 'utf-16le' || lower === 'ucs2' || lower === 'ucs-2') return 'utf-16le'
  if (lower === 'latin1' || lower === 'iso-8859-1' || lower === 'ascii') return 'latin1'
  if (lower === 'auto') return 'auto'
  throw new Error(`Unsupported text encoding: ${String(name)}`)
}

/**
 * Detect BOM header from raw bytes.
 * @param {Uint8Array} bytes
 * @returns {'utf-8-bom' | 'utf-16le' | null}
 */
export function detectBom(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return 'utf-8-bom'
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return 'utf-16le'
  }
  return null
}

/**
 * Detect dominant line ending in a decoded string.
 * @param {string} text
 * @returns {'\r\n' | '\n'}
 */
export function detectLineEnding(text) {
  const crlf = (text.match(/\r\n/g) ?? []).length
  const lf = (text.match(/(?<!\r)\n/g) ?? []).length
  if (crlf === 0 && lf === 0) return '\n'
  return crlf >= lf ? '\r\n' : '\n'
}

/**
 * Apply target line ending to replacement text when original uses CRLF.
 * @param {string} text
 * @param {'\r\n' | '\n'} lineEnding
 * @returns {string}
 */
export function applyLineEnding(text, lineEnding) {
  const lf = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  return lineEnding === '\r\n' ? lf.replace(/\n/g, '\r\n') : lf
}

/**
 * Decode raw file bytes with BOM and encoding metadata.
 * @param {Uint8Array} rawBytes
 * @param {string} [encodingName='utf-8']
 * @returns {{ text: string, encoding: 'utf-8' | 'utf-8-bom' | 'gbk' | 'gb18030' | 'utf-16le' | 'latin1', bom: Uint8Array | null, lineEnding: '\r\n' | '\n' }}
 */
export function decodeBytes(rawBytes, encodingName = 'utf-8') {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes)
  const requested = normalizeEncoding(encodingName)
  const detectedBom = detectBom(bytes)

  let effective = requested
  let body = bytes
  /** @type {Uint8Array | null} */
  let bom = null

  if (requested === 'auto') {
    if (detectedBom === 'utf-8-bom') {
      effective = 'utf-8-bom'
      bom = UTF8_BOM
      body = bytes.subarray(3)
    } else if (detectedBom === 'utf-16le') {
      effective = 'utf-16le'
      bom = UTF16LE_BOM
      body = bytes.subarray(2)
    } else {
      try {
        const text = utf8FatalDecoder.decode(bytes)
        return { text, encoding: 'utf-8', bom: null, lineEnding: detectLineEnding(text) }
      } catch {
        const text = getGbkDecoder().decode(bytes)
        return { text, encoding: 'gbk', bom: null, lineEnding: detectLineEnding(text) }
      }
    }
  } else if (requested === 'utf-8' || requested === 'utf-8-bom') {
    if (detectedBom === 'utf-8-bom') {
      bom = UTF8_BOM
      body = bytes.subarray(3)
      effective = 'utf-8-bom'
    } else if (requested === 'utf-8-bom') {
      bom = UTF8_BOM
    }
  } else if (requested === 'utf-16le') {
    if (detectedBom === 'utf-16le') {
      bom = UTF16LE_BOM
      body = bytes.subarray(2)
    }
  }

  let text
  if (effective === 'utf-8' || effective === 'utf-8-bom') {
    text = utf8Decoder.decode(body)
  } else if (effective === 'gbk') {
    text = getGbkDecoder().decode(body)
  } else if (effective === 'gb18030') {
    text = new TextDecoder('gb18030').decode(body)
  } else if (effective === 'utf-16le') {
    text = new TextDecoder('utf-16le').decode(body)
  } else if (effective === 'latin1') {
    text = Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString('latin1')
  } else {
    text = utf8Decoder.decode(body)
  }

  return {
    text,
    encoding: effective,
    bom,
    lineEnding: detectLineEnding(text),
  }
}

/**
 * Encode text back into exact raw bytes using the specified encoding and optional BOM.
 * @param {string} text
 * @param {string} [encodingName='utf-8']
 * @param {Uint8Array | null} [bomPrefix=null]
 * @returns {Uint8Array}
 */
export function encodeText(text, encodingName = 'utf-8', bomPrefix = null) {
  const enc = normalizeEncoding(encodingName)
  /** @type {Uint8Array} */
  let payload

  if (enc === 'utf-8' || enc === 'utf-8-bom' || enc === 'auto') {
    payload = utf8Encoder.encode(text)
  } else if (enc === 'gbk' || enc === 'gb18030') {
    const map = getGbkEncodeMap()
    const out = []
    for (const ch of text) {
      const cp = ch.codePointAt(0)
      if (cp === undefined) continue
      if (cp < 0x80) {
        out.push(cp)
      } else {
        const pair = map.get(cp)
        if (!pair) {
          throw new Error(`Character "${ch}" (U+${cp.toString(16).toUpperCase().padStart(4, '0')}) cannot be encoded in ${enc.toUpperCase()}`)
        }
        out.push(pair[0], pair[1])
      }
    }
    payload = Uint8Array.from(out)
  } else if (enc === 'utf-16le') {
    const buf = Buffer.from(text, 'utf16le')
    payload = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  } else if (enc === 'latin1') {
    const buf = Buffer.from(text, 'latin1')
    payload = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  } else {
    payload = utf8Encoder.encode(text)
  }

  let effectiveBom = bomPrefix
  if (!effectiveBom && enc === 'utf-8-bom') {
    effectiveBom = UTF8_BOM
  }
  if (!effectiveBom || effectiveBom.length === 0) {
    return payload
  }
  const merged = new Uint8Array(effectiveBom.length + payload.length)
  merged.set(effectiveBom, 0)
  merged.set(payload, effectiveBom.length)
  return merged
}

/**
 * Decode a single subprocess output chunk (bytes) in auto/utf-8/gbk/gb18030 mode.
 * @param {Uint8Array} bytes
 * @param {string} [encodingName='auto']
 * @returns {string}
 */
export function decodeAutoStreamChunk(bytes, encodingName = 'auto') {
  if (bytes.length === 0) return ''
  const enc = normalizeEncoding(encodingName)
  if (enc === 'auto') {
    try {
      return utf8FatalDecoder.decode(bytes)
    } catch {
      return getGbkDecoder().decode(bytes)
    }
  }
  if (enc === 'gbk') return getGbkDecoder().decode(bytes)
  if (enc === 'gb18030') return new TextDecoder('gb18030').decode(bytes)
  if (enc === 'utf-16le') return new TextDecoder('utf-16le').decode(bytes)
  if (enc === 'latin1') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1')
  return utf8Decoder.decode(bytes)
}
