/**
 * Line-level inline diff generator for Dry Run previews.
 * Uses prefix/suffix trimming + bounded LCS DP so typical config files diff instantaneously
 * and giant files gracefully fall back to a concise summary hunk.
 */

const MAX_LCS_CELLS = 250_000

/**
 * Split text into normalized LF lines while preserving empty trailing line accurately.
 * @param {string} text
 * @returns {string[]}
 */
function splitLines(text) {
  if (text === '') return []
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
}

/**
 * Compute raw edit ops between two line slices using LCS DP.
 * @param {string[]} a
 * @param {string[]} b
 * @returns {Array<{ type: 'equal' | 'remove' | 'add', text: string }>}
 */
function diffSlice(a, b) {
  const n = a.length
  const m = b.length
  if (n === 0) return b.map((text) => ({ type: 'add', text }))
  if (m === 0) return a.map((text) => ({ type: 'remove', text }))

  if (n * m > MAX_LCS_CELLS) {
    // Bounded fallback for very large changed regions
    const ops = []
    const cap = 200
    for (let i = 0; i < Math.min(n, cap); i++) ops.push({ type: 'remove', text: a[i] })
    if (n > cap) ops.push({ type: 'remove', text: `... (${n - cap} more removed lines)` })
    for (let j = 0; j < Math.min(m, cap); j++) ops.push({ type: 'add', text: b[j] })
    if (m > cap) ops.push({ type: 'add', text: `... (${m - cap} more added lines)` })
    return ops
  }

  const stride = m + 1
  const dp = new Uint32Array((n + 1) * stride)
  for (let i = n - 1; i >= 0; i--) {
    const row = i * stride
    const nextRow = (i + 1) * stride
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[row + j] = dp[nextRow + j + 1] + 1
      } else {
        const down = dp[nextRow + j]
        const right = dp[row + j + 1]
        dp[row + j] = down >= right ? down : right
      }
    }
  }

  /** @type {Array<{ type: 'equal' | 'remove' | 'add', text: string }>} */
  const ops = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'equal', text: a[i] })
      i++
      j++
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
      ops.push({ type: 'remove', text: a[i] })
      i++
    } else {
      ops.push({ type: 'add', text: b[j] })
      j++
    }
  }
  while (i < n) ops.push({ type: 'remove', text: a[i++] })
  while (j < m) ops.push({ type: 'add', text: b[j++] })
  return ops
}

/**
 * Build unified/inline diff hunks between beforeText and afterText.
 * @param {string} beforeText
 * @param {string} afterText
 * @param {number} [contextLines=3]
 * @returns {{
 *   changed: boolean,
 *   added: number,
 *   removed: number,
 *   hunks: Array<{
 *     oldStart: number,
 *     oldCount: number,
 *     newStart: number,
 *     newCount: number,
 *     lines: Array<{ type: 'context' | 'remove' | 'add', oldLine: number | null, newLine: number | null, text: string }>
 *   }>
 * }}
 */
export function buildInlineDiff(beforeText, afterText, contextLines = 3) {
  const a = splitLines(beforeText)
  const b = splitLines(afterText)

  if (beforeText === afterText) {
    return { changed: false, added: 0, removed: 0, hunks: [] }
  }

  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++
  }

  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++
  }

  const midA = a.slice(prefix, a.length - suffix)
  const midB = b.slice(prefix, b.length - suffix)
  const midOps = diffSlice(midA, midB)

  /** @type {Array<{ type: 'context' | 'remove' | 'add', oldLine: number | null, newLine: number | null, text: string }>} */
  const all = []
  let oldLine = 1
  let newLine = 1
  let added = 0
  let removed = 0

  for (let i = 0; i < prefix; i++) {
    all.push({ type: 'context', oldLine: oldLine++, newLine: newLine++, text: a[i] })
  }
  for (const op of midOps) {
    if (op.type === 'equal') {
      all.push({ type: 'context', oldLine: oldLine++, newLine: newLine++, text: op.text })
    } else if (op.type === 'remove') {
      removed++
      all.push({ type: 'remove', oldLine: oldLine++, newLine: null, text: op.text })
    } else {
      added++
      all.push({ type: 'add', oldLine: null, newLine: newLine++, text: op.text })
    }
  }
  for (let i = a.length - suffix; i < a.length; i++) {
    all.push({ type: 'context', oldLine: oldLine++, newLine: newLine++, text: a[i] })
  }

  // Group changed lines with surrounding context into hunks.
  const hunks = []
  const changeIndexes = []
  for (let i = 0; i < all.length; i++) {
    if (all[i].type !== 'context') changeIndexes.push(i)
  }

  if (changeIndexes.length === 0) {
    return { changed: beforeText !== afterText, added: 0, removed: 0, hunks: [] }
  }

  let groupStart = Math.max(0, changeIndexes[0] - contextLines)
  let groupEnd = Math.min(all.length - 1, changeIndexes[0] + contextLines)

  const flush = () => {
    const lines = all.slice(groupStart, groupEnd + 1)
    let oldStart = 0
    let newStart = 0
    let oldCount = 0
    let newCount = 0
    for (const line of lines) {
      if (line.oldLine !== null) {
        if (oldStart === 0) oldStart = line.oldLine
        oldCount++
      }
      if (line.newLine !== null) {
        if (newStart === 0) newStart = line.newLine
        newCount++
      }
    }
    hunks.push({ oldStart, oldCount, newStart, newCount, lines })
  }

  for (let k = 1; k < changeIndexes.length; k++) {
    const idx = changeIndexes[k]
    const winStart = Math.max(0, idx - contextLines)
    const winEnd = Math.min(all.length - 1, idx + contextLines)
    if (winStart <= groupEnd + 1) {
      groupEnd = Math.max(groupEnd, winEnd)
    } else {
      flush()
      groupStart = winStart
      groupEnd = winEnd
    }
  }
  flush()

  return { changed: true, added, removed, hunks }
}
