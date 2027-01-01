/**
 * Zero-dependency YAML subset parser tailored for dsh-taskkit recipe files.
 *
 * Supports:
 * - Comments (# ...) outside quotes, blank lines, optional --- / ... markers
 * - Indentation-based block mappings and sequences (including nested maps/lists)
 * - Flow mappings ({ a: 1 }) and flow sequences ([a, b, "c"])
 * - Single-quoted strings ('...' with '' escape) and double-quoted strings ("...")
 * - Multiline block scalars (|, |-, |+, >, >-, >+) with optional indent indicator
 * - Plain scalars: booleans, null/~, decimal/hex numbers (preserving leading zeros and dates as strings)
 */

const BLOCKED_YAML_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function assertSafeYamlKey(key, lineNo) {
  if (BLOCKED_YAML_KEYS.has(key)) {
    throw new YamlSyntaxError(`Forbidden mapping key "${key}"`, lineNo)
  }
}

export class YamlSyntaxError extends SyntaxError {
  /**
   * @param {string} message
   * @param {number} line 1-based line number
   */
  constructor(message, line) {
    super(`YAML syntax error at line ${line}: ${message}`)
    this.name = 'YamlSyntaxError'
    this.line = line
  }
}

/**
 * Count leading space characters. Tabs used for indentation are rejected.
 * @param {string} raw
 * @param {number} lineNo
 * @returns {number}
 */
function countIndent(raw, lineNo) {
  let i = 0
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === ' ') i++
    else if (ch === '\t') {
      throw new YamlSyntaxError('Tab characters are not allowed for YAML indentation', lineNo)
    } else break
  }
  return i
}

/**
 * Strip trailing unquoted comment starting with `#`.
 * In YAML, a comment `#` at column 0 or preceded by whitespace starts a comment.
 * @param {string} text
 * @returns {string}
 */
function stripComment(text) {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inSingle) {
      if (ch === "'") {
        if (text[i + 1] === "'") i++
        else inSingle = false
      }
      continue
    }
    if (inDouble) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === '"') inDouble = false
      continue
    }
    if (ch === "'") {
      inSingle = true
    } else if (ch === '"') {
      inDouble = true
    } else if (ch === '#') {
      if (i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t') {
        return text.slice(0, i).trimEnd()
      }
    }
  }
  return text.trimEnd()
}

/**
 * Parse a double-quoted YAML string starting at index 0.
 * @param {string} src
 * @param {number} lineNo
 * @returns {{ value: string, end: number }}
 */
function parseDoubleQuoted(src, lineNo) {
  let out = ''
  let i = 1
  while (i < src.length) {
    const ch = src[i]
    if (ch === '"') {
      return { value: out, end: i + 1 }
    }
    if (ch === '\\') {
      i++
      if (i >= src.length) {
        throw new YamlSyntaxError('Unterminated escape sequence in double-quoted string', lineNo)
      }
      const esc = src[i]
      switch (esc) {
        case 'n': out += '\n'; break
        case 'r': out += '\r'; break
        case 't': out += '\t'; break
        case '\\': out += '\\'; break
        case '"': out += '"'; break
        case '/': out += '/'; break
        case '0': out += '\0'; break
        case 'b': out += '\b'; break
        case 'f': out += '\f'; break
        case ' ': out += ' '; break
        case 'x': {
          const hex = src.slice(i + 1, i + 3)
          if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
            throw new YamlSyntaxError(`Invalid \\x escape sequence: \\x${hex}`, lineNo)
          }
          out += String.fromCharCode(parseInt(hex, 16))
          i += 2
          break
        }
        case 'u': {
          const hex = src.slice(i + 1, i + 5)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            throw new YamlSyntaxError(`Invalid \\u escape sequence: \\u${hex}`, lineNo)
          }
          out += String.fromCharCode(parseInt(hex, 16))
          i += 4
          break
        }
        case 'U': {
          const hex = src.slice(i + 1, i + 9)
          if (!/^[0-9a-fA-F]{8}$/.test(hex)) {
            throw new YamlSyntaxError(`Invalid \\U escape sequence: \\U${hex}`, lineNo)
          }
          out += String.fromCodePoint(parseInt(hex, 16))
          i += 8
          break
        }
        default:
          throw new YamlSyntaxError(`Unknown escape sequence \\${esc}`, lineNo)
      }
      i++
      continue
    }
    out += ch
    i++
  }
  throw new YamlSyntaxError('Unterminated double-quoted string', lineNo)
}

/**
 * Parse a single-quoted YAML string starting at index 0.
 * @param {string} src
 * @param {number} lineNo
 * @returns {{ value: string, end: number }}
 */
function parseSingleQuoted(src, lineNo) {
  let out = ''
  let i = 1
  while (i < src.length) {
    const ch = src[i]
    if (ch === "'") {
      if (src[i + 1] === "'") {
        out += "'"
        i += 2
        continue
      }
      return { value: out, end: i + 1 }
    }
    out += ch
    i++
  }
  throw new YamlSyntaxError('Unterminated single-quoted string', lineNo)
}

/**
 * Convert an unquoted plain YAML scalar to JS primitive or string.
 * Dates (e.g. 2026-01-01) and leading-zero codes (e.g. 0123) remain strings.
 * @param {string} raw
 * @returns {any}
 */
function parsePlainScalar(raw) {
  const s = raw.trim()
  if (s === '' || s === 'null' || s === 'Null' || s === 'NULL' || s === '~') return null
  if (s === 'true' || s === 'True' || s === 'TRUE') return true
  if (s === 'false' || s === 'False' || s === 'FALSE') return false
  if (/^-?(?:0|[1-9][0-9]*)$/.test(s)) {
    const n = Number(s)
    if (Number.isSafeInteger(n)) return n
    return s
  }
  if (/^-?(?:0|[1-9][0-9]*)\.[0-9]+(?:[eE][+-]?[0-9]+)?$/.test(s)) {
    const n = Number(s)
    if (Number.isFinite(n)) return n
  }
  if (/^-?(?:0|[1-9][0-9]*)[eE][+-]?[0-9]+$/.test(s)) {
    const n = Number(s)
    if (Number.isFinite(n)) return n
  }
  return s
}

/**
 * Find index of mapping separator `:` outside quotes/brackets.
 * Returns -1 if not a mapping entry.
 * @param {string} text
 * @returns {number}
 */
function findMappingColon(text) {
  if (text.length === 0) return -1
  let i = 0
  if (text[0] === '"') {
    let closed = false
    i = 1
    while (i < text.length) {
      if (text[i] === '\\') { i += 2; continue }
      if (text[i] === '"') { i++; closed = true; break }
      i++
    }
    if (!closed) return -1
    while (i < text.length && text[i] === ' ') i++
    if (text[i] === ':' && (i + 1 === text.length || text[i + 1] === ' ')) return i
    return -1
  }
  if (text[0] === "'") {
    let closed = false
    i = 1
    while (i < text.length) {
      if (text[i] === "'") {
        if (text[i + 1] === "'") { i += 2; continue }
        i++
        closed = true
        break
      }
      i++
    }
    if (!closed) return -1
    while (i < text.length && text[i] === ' ') i++
    if (text[i] === ':' && (i + 1 === text.length || text[i + 1] === ' ')) return i
    return -1
  }
  if (text[0] === '[' || text[0] === '{' || text[0] === '|' || text[0] === '>') {
    return -1
  }
  let bracketDepth = 0
  let braceDepth = 0
  let inSingle = false
  let inDouble = false
  for (i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inSingle) {
      if (ch === "'") {
        if (text[i + 1] === "'") i++
        else inSingle = false
      }
      continue
    }
    if (inDouble) {
      if (ch === '\\') { i++; continue }
      if (ch === '"') inDouble = false
      continue
    }
    if (ch === "'") inSingle = true
    else if (ch === '"') inDouble = true
    else if (ch === '[') bracketDepth++
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1)
    else if (ch === '{') braceDepth++
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1)
    else if (ch === ':' && bracketDepth === 0 && braceDepth === 0) {
      if (i + 1 === text.length || text[i + 1] === ' ') return i
    }
  }
  return -1
}

/**
 * Parse a mapping key (plain, single-quoted, or double-quoted).
 * @param {string} rawKey
 * @param {number} lineNo
 * @returns {string}
 */
function parseKey(rawKey, lineNo) {
  const k = rawKey.trim()
  if (k.length === 0) throw new YamlSyntaxError('Empty mapping key', lineNo)
  if (k[0] === '"') {
    const res = parseDoubleQuoted(k, lineNo)
    if (res.end !== k.length) throw new YamlSyntaxError(`Unexpected trailing characters in key: ${k}`, lineNo)
    return res.value
  }
  if (k[0] === "'") {
    const res = parseSingleQuoted(k, lineNo)
    if (res.end !== k.length) throw new YamlSyntaxError(`Unexpected trailing characters in key: ${k}`, lineNo)
    return res.value
  }
  return k
}

/**
 * Parse a flow YAML value (`[...]`, `{...}`, quoted, or plain).
 * @param {string} src
 * @param {number} startPos
 * @param {number} lineNo
 * @param {string} stopChars
 * @returns {{ value: any, end: number }}
 */
function parseFlowValue(src, startPos, lineNo, stopChars) {
  let i = startPos
  while (i < src.length && /\s/.test(src[i])) i++
  if (i >= src.length) return { value: null, end: i }

  const ch = src[i]
  if (ch === '[') return parseFlowSequence(src, i, lineNo)
  if (ch === '{') return parseFlowMapping(src, i, lineNo)
  if (ch === '"') {
    const res = parseDoubleQuoted(src.slice(i), lineNo)
    return { value: res.value, end: i + res.end }
  }
  if (ch === "'") {
    const res = parseSingleQuoted(src.slice(i), lineNo)
    return { value: res.value, end: i + res.end }
  }

  let end = i
  while (end < src.length && !stopChars.includes(src[end])) end++
  return { value: parsePlainScalar(src.slice(i, end)), end }
}

/**
 * @param {string} src
 * @param {number} startPos
 * @param {number} lineNo
 * @returns {{ value: any[], end: number }}
 */
function parseFlowSequence(src, startPos, lineNo) {
  const arr = []
  let i = startPos + 1
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i++
    if (i >= src.length) throw new YamlSyntaxError('Unterminated flow sequence "["', lineNo)
    if (src[i] === ']') return { value: arr, end: i + 1 }
    const item = parseFlowValue(src, i, lineNo, ',]')
    arr.push(item.value)
    i = item.end
    while (i < src.length && /\s/.test(src[i])) i++
    if (i >= src.length) throw new YamlSyntaxError('Unterminated flow sequence "["', lineNo)
    if (src[i] === ',') {
      i++
      continue
    }
    if (src[i] === ']') return { value: arr, end: i + 1 }
    throw new YamlSyntaxError(`Expected "," or "]" in flow sequence, got "${src[i]}"`, lineNo)
  }
  throw new YamlSyntaxError('Unterminated flow sequence "["', lineNo)
}

/**
 * @param {string} src
 * @param {number} startPos
 * @param {number} lineNo
 * @returns {{ value: Record<string, any>, end: number }}
 */
function parseFlowMapping(src, startPos, lineNo) {
  const obj = {}
  let i = startPos + 1
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i++
    if (i >= src.length) throw new YamlSyntaxError('Unterminated flow mapping "{"', lineNo)
    if (src[i] === '}') return { value: obj, end: i + 1 }
    let key
    if (src[i] === '"') {
      const k = parseDoubleQuoted(src.slice(i), lineNo)
      key = k.value
      i += k.end
    } else if (src[i] === "'") {
      const k = parseSingleQuoted(src.slice(i), lineNo)
      key = k.value
      i += k.end
    } else {
      const start = i
      while (i < src.length && src[i] !== ':' && src[i] !== '}' && src[i] !== ',') i++
      key = src.slice(start, i).trim()
      if (!key) throw new YamlSyntaxError('Empty key in flow mapping', lineNo)
    }
    while (i < src.length && /\s/.test(src[i])) i++
    if (src[i] !== ':') {
      throw new YamlSyntaxError(`Expected ":" after key "${key}" in flow mapping`, lineNo)
    }
    i++
    const val = parseFlowValue(src, i, lineNo, ',}')
    assertSafeYamlKey(key, lineNo)
    Object.defineProperty(obj, key, { value: val.value, enumerable: true, writable: true, configurable: true })
    i = val.end
    while (i < src.length && /\s/.test(src[i])) i++
    if (i >= src.length) throw new YamlSyntaxError('Unterminated flow mapping "{"', lineNo)
    if (src[i] === ',') {
      i++
      continue
    }
    if (src[i] === '}') return { value: obj, end: i + 1 }
    throw new YamlSyntaxError(`Expected "," or "}" in flow mapping, got "${src[i]}"`, lineNo)
  }
  throw new YamlSyntaxError('Unterminated flow mapping "{"', lineNo)
}

/**
 * Check if a string starts a YAML block scalar header (`|`, `|-`, `|+`, `>`, `>-`, `>+`).
 * @param {string} text
 * @returns {{ style: '|' | '>', chomp: 'clip' | 'strip' | 'keep', explicitIndent: number | null } | null}
 */
function parseBlockScalarHeader(text) {
  const m = text.match(/^([|>])([+-]?)([1-9]?)$/)
  if (!m) {
    const m2 = text.match(/^([|>])([1-9])([+-]?)$/)
    if (!m2) return null
    return {
      style: /** @type {'|' | '>'} */ (m2[1]),
      chomp: m2[3] === '-' ? 'strip' : m2[3] === '+' ? 'keep' : 'clip',
      explicitIndent: Number(m2[2]),
    }
  }
  return {
    style: /** @type {'|' | '>'} */ (m[1]),
    chomp: m[2] === '-' ? 'strip' : m[2] === '+' ? 'keep' : 'clip',
    explicitIndent: m[3] ? Number(m[3]) : null,
  }
}

/**
 * Collect and fold/keep a multiline block scalar following a header line.
 * @param {Array<{ lineNo: number, raw: string }>} allLines
 * @param {{ index: number }} state
 * @param {number} parentIndent
 * @param {{ style: '|' | '>', chomp: 'clip' | 'strip' | 'keep', explicitIndent: number | null }} header
 * @returns {string}
 */
function readBlockScalar(allLines, state, parentIndent, header) {
  let contentIndent = header.explicitIndent !== null ? parentIndent + header.explicitIndent : null
  const collected = []

  while (state.index < allLines.length) {
    const { raw, lineNo } = allLines[state.index]
    const stripped = raw.trimEnd()
    if (stripped.trim() === '') {
      collected.push({ blank: true, text: '' })
      state.index++
      continue
    }
    const indent = countIndent(raw, lineNo)
    if (contentIndent === null) {
      if (indent <= parentIndent) break
      contentIndent = indent
    }
    if (indent < contentIndent) break
    collected.push({ blank: false, text: raw.slice(contentIndent) })
    state.index++
  }

  let trailingBlanks = 0
  while (collected.length > 0 && collected[collected.length - 1].blank) {
    collected.pop()
    trailingBlanks++
  }

  if (collected.length === 0) {
    if (header.chomp === 'keep') return '\n'.repeat(trailingBlanks)
    return ''
  }

  let result = ''
  if (header.style === '|') {
    result = collected.map((l) => (l.blank ? '' : l.text)).join('\n')
  } else {
    // Folded scalar (`>`): single newlines between non-indented lines fold into space.
    let buf = ''
    for (let i = 0; i < collected.length; i++) {
      const cur = collected[i]
      if (i === 0) {
        buf += cur.blank ? '' : cur.text
        continue
      }
      const prev = collected[i - 1]
      if (cur.blank) {
        buf += '\n'
      } else if (prev.blank) {
        buf += cur.text
      } else if (/^\s/.test(cur.text) || /^\s/.test(prev.text)) {
        buf += '\n' + cur.text
      } else {
        buf += ' ' + cur.text
      }
    }
    result = buf
  }

  if (header.chomp === 'strip') return result
  if (header.chomp === 'keep') return result + '\n' + '\n'.repeat(trailingBlanks)
  return result + '\n'
}

/**
 * Parse an inline scalar or flow collection on a single line.
 * @param {string} raw
 * @param {number} lineNo
 * @returns {any}
 */
function parseInlineValue(raw, lineNo) {
  const s = raw.trim()
  if (s === '') return null
  if (s[0] === '"') {
    const res = parseDoubleQuoted(s, lineNo)
    if (s.slice(res.end).trim() !== '') {
      throw new YamlSyntaxError(`Unexpected trailing content after double-quoted string: ${s.slice(res.end)}`, lineNo)
    }
    return res.value
  }
  if (s[0] === "'") {
    const res = parseSingleQuoted(s, lineNo)
    if (s.slice(res.end).trim() !== '') {
      throw new YamlSyntaxError(`Unexpected trailing content after single-quoted string: ${s.slice(res.end)}`, lineNo)
    }
    return res.value
  }
  if (s[0] === '[' || s[0] === '{') {
    const res = parseFlowValue(s, 0, lineNo, '')
    if (s.slice(res.end).trim() !== '') {
      throw new YamlSyntaxError(`Unexpected trailing content after flow collection: ${s.slice(res.end)}`, lineNo)
    }
    return res.value
  }
  return parsePlainScalar(s)
}

/**
 * @param {string} text
 * @returns {any}
 */
export function parseYaml(text) {
  if (typeof text !== 'string') throw new TypeError('parseYaml expects a string')
  const normalized = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rawLines = normalized.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')

  /** @type {Array<{ lineNo: number, raw: string }>} */
  const allLines = rawLines.map((raw, idx) => ({ lineNo: idx + 1, raw }))
  const state = { index: 0 }

  /** Skip blank lines, comment-only lines, and optional `---` / `...` document markers. */
  function skipIgnorable() {
    while (state.index < allLines.length) {
      const { raw } = allLines[state.index]
      const cleaned = stripComment(raw).trim()
      if (cleaned === '') {
        state.index++
        continue
      }
      if (cleaned === '---' && state.index === firstContentIndex) {
        state.index++
        continue
      }
      if (cleaned === '...') {
        state.index = allLines.length
        return
      }
      break
    }
  }

  let firstContentIndex = 0
  while (firstContentIndex < allLines.length) {
    const cleaned = stripComment(allLines[firstContentIndex].raw).trim()
    if (cleaned === '') {
      firstContentIndex++
      continue
    }
    break
  }

  function peekContent() {
    skipIgnorable()
    if (state.index >= allLines.length) return null
    const { lineNo, raw } = allLines[state.index]
    const stripped = stripComment(raw)
    const indent = countIndent(raw, lineNo)
    const text = stripped.slice(indent)
    return { lineNo, raw, indent, text }
  }

  function parseNode(minIndent) {
    const cur = peekContent()
    if (!cur || cur.indent < minIndent) return null
    if (cur.text === '-' || cur.text.startsWith('- ')) {
      return parseSequence(cur.indent)
    }
    const colonIdx = findMappingColon(cur.text)
    if (colonIdx !== -1) {
      return parseMapping(cur.indent)
    }
    const blockHeader = parseBlockScalarHeader(cur.text)
    if (blockHeader) {
      state.index++
      return readBlockScalar(allLines, state, cur.indent, blockHeader)
    }
    // Single inline scalar or flow collection
    state.index++
    return parseInlineValue(cur.text, cur.lineNo)
  }

  function parseSequence(seqIndent) {
    const arr = []
    while (true) {
      const cur = peekContent()
      if (!cur || cur.indent < seqIndent) break
      if (cur.indent > seqIndent) {
        throw new YamlSyntaxError(`Unexpected indentation ${cur.indent} in sequence (expected ${seqIndent})`, cur.lineNo)
      }
      if (!(cur.text === '-' || cur.text.startsWith('- '))) break

      const afterDash = cur.text.slice(1)
      const leadingSpaces = afterDash.length - afterDash.trimStart().length
      const itemText = afterDash.trimStart()
      const itemIndent = cur.indent + 1 + leadingSpaces
      state.index++

      if (itemText === '') {
        const next = peekContent()
        if (!next || next.indent <= seqIndent) {
          arr.push(null)
        } else {
          arr.push(parseNode(next.indent))
        }
        continue
      }

      const blockHeader = parseBlockScalarHeader(itemText)
      if (blockHeader) {
        arr.push(readBlockScalar(allLines, state, seqIndent, blockHeader))
        continue
      }

      if (itemText === '-' || itemText.startsWith('- ')) {
        // Inline nested sequence: "- - foo"
        const fakeRaw = ' '.repeat(itemIndent) + itemText
        allLines.splice(state.index, 0, { lineNo: cur.lineNo, raw: fakeRaw })
        arr.push(parseSequence(itemIndent))
        continue
      }

      const colonIdx = findMappingColon(itemText)
      if (colonIdx !== -1) {
        // Inline mapping entry inside sequence item: "- key: value"
        const obj = {}
        const key = parseKey(itemText.slice(0, colonIdx), cur.lineNo)
        assertSafeYamlKey(key, cur.lineNo)
        const valText = itemText.slice(colonIdx + 1).trim()
        const entryBlock = parseBlockScalarHeader(valText)
        let entryVal
        if (entryBlock) {
          entryVal = readBlockScalar(allLines, state, itemIndent, entryBlock)
        } else if (valText === '') {
          const next = peekContent()
          if (!next || next.indent <= itemIndent) {
            entryVal = null
          } else {
            entryVal = parseNode(next.indent)
          }
        } else {
          entryVal = parseInlineValue(valText, cur.lineNo)
        }
        Object.defineProperty(obj, key, { value: entryVal, enumerable: true, writable: true, configurable: true })
        parseMappingEntries(obj, itemIndent)
        arr.push(obj)
        continue
      }

      // Check for multi-line flow collection continuing on next line
      arr.push(parseFlowOrInline(itemText, cur.lineNo))
    }
    return arr
  }

  function parseFlowOrInline(itemText, lineNo) {
    if ((itemText.startsWith('[') && !itemText.endsWith(']')) || (itemText.startsWith('{') && !itemText.endsWith('}'))) {
      let combined = itemText
      while (state.index < allLines.length) {
        const nextRaw = stripComment(allLines[state.index].raw).trim()
        combined += ' ' + nextRaw
        state.index++
        try {
          return parseInlineValue(combined, lineNo)
        } catch {
          // Keep accumulating lines until balanced or EOF
        }
      }
      return parseInlineValue(combined, lineNo)
    }
    return parseInlineValue(itemText, lineNo)
  }

  function parseMappingEntries(obj, mapIndent) {
    while (true) {
      const cur = peekContent()
      if (!cur || cur.indent < mapIndent) break
      if (cur.indent > mapIndent) {
        throw new YamlSyntaxError(`Unexpected indentation ${cur.indent} in mapping (expected ${mapIndent})`, cur.lineNo)
      }
      if (cur.text === '-' || cur.text.startsWith('- ')) {
        throw new YamlSyntaxError('Unexpected sequence item in mapping', cur.lineNo)
      }
      const colonIdx = findMappingColon(cur.text)
      if (colonIdx === -1) {
        throw new YamlSyntaxError(`Expected "key: value" mapping entry, got "${cur.text}"`, cur.lineNo)
      }
      const key = parseKey(cur.text.slice(0, colonIdx), cur.lineNo)
      assertSafeYamlKey(key, cur.lineNo)
      const valText = cur.text.slice(colonIdx + 1).trim()
      state.index++

      const blockHeader = parseBlockScalarHeader(valText)
      if (blockHeader) {
        Object.defineProperty(obj, key, {
          value: readBlockScalar(allLines, state, mapIndent, blockHeader),
          enumerable: true,
          writable: true,
          configurable: true,
        })
        continue
      }

      if (valText === '') {
        const next = peekContent()
        let entryVal
        if (!next || next.indent < mapIndent) {
          entryVal = null
        } else if (next.indent === mapIndent) {
          if (next.text === '-' || next.text.startsWith('- ')) {
            // YAML allows sequence aligned with its mapping key
            entryVal = parseSequence(next.indent)
          } else {
            entryVal = null
          }
        } else {
          entryVal = parseNode(next.indent)
        }
        Object.defineProperty(obj, key, { value: entryVal, enumerable: true, writable: true, configurable: true })
        continue
      }

      Object.defineProperty(obj, key, {
        value: parseFlowOrInline(valText, cur.lineNo),
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }

  function parseMapping(mapIndent) {
    const obj = {}
    parseMappingEntries(obj, mapIndent)
    return obj
  }

  const root = peekContent()
  if (!root) return null
  const result = parseNode(root.indent)
  const trailing = peekContent()
  if (trailing) {
    throw new YamlSyntaxError(`Unexpected trailing content: "${trailing.text}"`, trailing.lineNo)
  }
  return result
}
