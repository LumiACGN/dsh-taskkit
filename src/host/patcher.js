/**
 * Safe patch_file engine using ctx.fs binary read/write APIs.
 *
 * Guarantees:
 * - Exact raw-byte backups before mutation (preserving encoding, BOM, CRLF/LF)
 * - Strict expected_matches verification (aborts without mutating if mismatch)
 * - Supports both regex replacement (with safe $1..$9 / $<name> / $& / $$ capture groups
 *   ONLY in literal template segments — PHP $vars stay intact and $ inside {{var}} is untouched)
 *   and start/end marker-block replacement
 * - Supports virtualFiles map for cumulative multi-step Dry Run previews without touching disk
 * - Residual backup scanning and one-click recovery after unexpected crashes
 */
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { applyLineEnding, decodeBytes, encodeText } from '../core/encoding.js'
import { expandTemplate, expandTemplateTokens } from '../core/template.js'
import { buildInlineDiff } from '../core/diff.js'
import { isSameOrInside, makeWritePolicy } from '../core/safety.js'

export const MAX_PATCH_FILE_BYTES = 16 * 1024 * 1024

export class PatchMatchError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {{ expected?: number, actual?: number, filePath?: string }} [details]
   */
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'PatchMatchError'
    this.code = code
    this.details = details
  }
}

function normalizeRegexFlags(rawFlags) {
  const allowed = new Set(['i', 'm', 's', 'u'])
  const out = new Set(['g'])
  for (const ch of String(rawFlags ?? '')) {
    if (allowed.has(ch)) out.add(ch)
  }
  return [...out].join('')
}

/**
 * Expand regex replacement references ($1..$99, $<name>, $&, $$) inside a literal
 * replacement segment. Out-of-range numeric refs and non-matching PHP variable names
 * (like `$dt`) are preserved verbatim.
 * @param {string} literal
 * @param {string} fullMatch
 * @param {readonly (string | undefined)[]} captures
 * @param {Record<string, string | undefined> | undefined} groups
 * @returns {string}
 */
function expandCaptureGroups(literal, fullMatch, captures, groups) {
  if (!literal.includes('$')) return literal
  return literal.replace(/\$\$|\$&|\$<([^>]+)>|\$(\d{1,2})/g, (tok, groupName, digits) => {
    if (tok === '$$') return '$'
    if (tok === '$&') return fullMatch
    if (groupName !== undefined) {
      if (groups && Object.hasOwn(groups, groupName)) {
        return groups[groupName] ?? ''
      }
      return tok
    }
    if (digits !== undefined) {
      const idx = Number(digits)
      if (idx >= 1 && idx <= captures.length) {
        return captures[idx - 1] ?? ''
      }
      // Handle e.g. "$10" when regex has 1 capture group: treat "$1" as group 1 + literal "0"
      if (digits.length === 2) {
        const first = Number(digits[0])
        if (first >= 1 && first <= captures.length) {
          return (captures[first - 1] ?? '') + digits[1]
        }
      }
      return tok
    }
    return tok
  })
}

/**
 * Compute patch result in memory WITHOUT modifying disk.
 * When `virtualFiles` is passed (Dry Run), consecutive patches to the same file
 * read from the previous virtual bytes so diffs stack cumulatively.
 * @param {any} ctxFs
 * @param {object} step
 * @param {Record<string, any>} vars
 * @param {AbortSignal} [signal]
 * @param {Map<string, Uint8Array> | null} [virtualFiles=null]
 */
export async function computePatchPreview(ctxFs, step, vars, signal, virtualFiles = null) {
  const filePath = expandTemplate(step.file, vars)
  const target = await ctxFs.resolve(filePath, { signal })
  const resolvedPath = typeof ctxFs.processPath === 'function' ? ctxFs.processPath(target) : filePath
  const targetKey = target?.targetKey ?? (process.platform === 'win32' ? resolvedPath.toLowerCase() : resolvedPath)

  const fromVirtual = Boolean(virtualFiles && virtualFiles.has(targetKey))
  let originalBytes
  if (fromVirtual) {
    originalBytes = virtualFiles.get(targetKey)
  } else {
    const stat = await ctxFs.stat(target, signal)
    if (!stat) {
      throw new PatchMatchError('PATCH_FILE_NOT_FOUND', `Target file not found: "${filePath}"`, { filePath })
    }
    if (stat.type !== 'file') {
      throw new PatchMatchError('PATCH_NOT_A_FILE', `Target path is not a regular file: "${filePath}"`, { filePath })
    }
    originalBytes = await ctxFs.readBytes(target, signal, MAX_PATCH_FILE_BYTES)
  }

  const decoded = decodeBytes(originalBytes, step.encoding ?? 'utf-8')
  const expectedMatches = Number.isInteger(step.expected_matches) ? step.expected_matches : 1

  let afterText = decoded.text
  let matchCount = 0

  if (step.pattern !== undefined) {
    const patternStr = expandTemplate(step.pattern, vars)
    const flags = normalizeRegexFlags(step.flags)
    let regex
    try {
      regex = new RegExp(patternStr, flags)
    } catch (error) {
      throw new PatchMatchError(
        'PATCH_INVALID_REGEX',
        `Invalid regex pattern "${patternStr}": ${error instanceof Error ? error.message : String(error)}`,
        { filePath },
      )
    }

    const matches = decoded.text.match(regex)
    matchCount = matches ? matches.length : 0
    if (matchCount !== expectedMatches) {
      throw new PatchMatchError(
        'PATCH_MATCH_COUNT_MISMATCH',
        `Expected ${expectedMatches} match(es) in "${filePath}", but found ${matchCount}. File was NOT modified.`,
        { expected: expectedMatches, actual: matchCount, filePath },
      )
    }

    const tokens = expandTemplateTokens(step.replace, vars).map((t) => ({
      kind: t.kind,
      text: applyLineEnding(t.text, decoded.lineEnding),
    }))
    const literalOnly = step.literal_replace === true

    afterText = decoded.text.replace(regex, (fullMatch, ...rest) => {
      if (literalOnly) {
        return tokens.map((t) => t.text).join('')
      }
      const lastArg = rest[rest.length - 1]
      const hasNamedGroups = typeof lastArg === 'object' && lastArg !== null
      const groups = hasNamedGroups ? lastArg : undefined
      const captures = hasNamedGroups ? rest.slice(0, rest.length - 3) : rest.slice(0, rest.length - 2)
      let out = ''
      for (const tok of tokens) {
        out += tok.kind === 'literal'
          ? expandCaptureGroups(tok.text, fullMatch, captures, groups)
          : tok.text
      }
      return out
    })
  } else {
    const replacementRaw = expandTemplate(step.replace, vars)
    const replacement = applyLineEnding(replacementRaw, decoded.lineEnding)
    const startMarker = expandTemplate(step.start_marker, vars)
    const endMarker = expandTemplate(step.end_marker, vars)
    const keepMarkers = step.keep_markers !== false
    let searchFrom = 0
    let result = ''

    while (searchFrom <= decoded.text.length) {
      const startIdx = decoded.text.indexOf(startMarker, searchFrom)
      if (startIdx === -1) {
        result += decoded.text.slice(searchFrom)
        break
      }
      const afterStart = startIdx + startMarker.length
      const endIdx = decoded.text.indexOf(endMarker, afterStart)
      if (endIdx === -1) {
        throw new PatchMatchError(
          'PATCH_UNCLOSED_MARKER',
          `Found start_marker "${startMarker}" without matching end_marker "${endMarker}" in "${filePath}".`,
          { filePath },
        )
      }
      result += decoded.text.slice(searchFrom, startIdx)
      if (keepMarkers) {
        result += startMarker + replacement + endMarker
      } else {
        result += replacement
      }
      matchCount++
      searchFrom = endIdx + endMarker.length
    }

    if (matchCount !== expectedMatches) {
      throw new PatchMatchError(
        'PATCH_MATCH_COUNT_MISMATCH',
        `Expected ${expectedMatches} marker block(s) in "${filePath}", but found ${matchCount}. File was NOT modified.`,
        { expected: expectedMatches, actual: matchCount, filePath },
      )
    }
    afterText = result
  }

  const patchedBytes = encodeText(afterText, decoded.encoding, decoded.bom)
  const diff = buildInlineDiff(decoded.text, afterText)

  return {
    filePath: resolvedPath,
    target,
    targetKey,
    originalBytes,
    patchedBytes,
    beforeText: decoded.text,
    afterText,
    matchCount,
    expectedMatches,
    encoding: decoded.encoding,
    lineEnding: decoded.lineEnding === '\r\n' ? 'CRLF' : 'LF',
    hasBom: decoded.bom !== null && decoded.bom.length > 0,
    restoreAfter: step.restore_after !== false,
    fromVirtual,
    diff,
  }
}

/**
 * Compute SHA-256 hex digest of bytes for verification and diagnostics.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function sha256Hex(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

/**
 * Write raw backup (if not already backed up in this run and restore_after is true),
 * then write patchedBytes atomically via ctx.fs.writeBytes.
 * @param {any} ctxFs
 * @param {string} backupDir
 * @param {{ runId: string, recipeId: string, recipeName: string, stepId: string, stepName: string }} meta
 * @param {Awaited<ReturnType<typeof computePatchPreview>>} preview
 * @param {Map<string, object>} backedUpByKey
 * @param {AbortSignal} [signal]
 * @returns {Promise<object | null>} Newly created backup record, or null if skipped/already backed up
 */
export async function applyPatchWithBackup(ctxFs, backupDir, meta, preview, backedUpByKey, signal) {
  let createdRecord = null

  if (preview.restoreAfter && !backedUpByKey.has(preview.targetKey)) {
    await fs.mkdir(backupDir, { recursive: true })
    const backupId = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
    const binPath = path.join(backupDir, `${backupId}.bin`)
    const metaPath = path.join(backupDir, `${backupId}.meta.json`)

    const backupPolicy = makeWritePolicy(backupDir)
    const binTarget = await ctxFs.resolve(binPath, { signal })
    await ctxFs.writeBytes(binTarget, preview.originalBytes, undefined, signal, backupPolicy)

    const record = {
      id: backupId,
      runId: meta.runId,
      recipeId: meta.recipeId,
      recipeName: meta.recipeName,
      stepId: meta.stepId,
      stepName: meta.stepName,
      originalPath: preview.filePath,
      backupBinPath: binPath,
      backupMetaPath: metaPath,
      size: preview.originalBytes.byteLength,
      sha256: sha256Hex(preview.originalBytes),
      encoding: preview.encoding,
      lineEnding: preview.lineEnding,
      createdAt: new Date().toISOString(),
    }

    const metaTarget = await ctxFs.resolve(metaPath, { signal })
    await ctxFs.writeText(metaTarget, JSON.stringify(record, null, 2) + '\n', undefined, signal, backupPolicy)

    backedUpByKey.set(preview.targetKey, record)
    createdRecord = record
  }

  await ctxFs.writeBytes(preview.target, preview.patchedBytes, undefined, signal, makeWritePolicy(path.dirname(preview.filePath)))
  return createdRecord
}

/**
 * Restore one backed-up file from exact raw bytes and remove its backup files.
 * @param {any} ctxFs
 * @param {object} record
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ id: string, originalPath: string, restored: true, sha256: string }>}
 */
export async function restoreBackupRecord(ctxFs, record, signal) {
  if (!String(record.backupBinPath ?? '').endsWith('.bin') || !String(record.backupMetaPath ?? '').endsWith('.meta.json')) {
    throw new Error(`Invalid backup metadata paths for backup "${String(record.id)}"`)
  }
  const binTarget = await ctxFs.resolve(record.backupBinPath, { signal })
  const originalBytes = await ctxFs.readBytes(binTarget, signal, MAX_PATCH_FILE_BYTES)

  const originalTarget = await ctxFs.resolve(record.originalPath, { signal })
  await ctxFs.writeBytes(originalTarget, originalBytes, undefined, signal, makeWritePolicy(path.dirname(record.originalPath)))

  try {
    await ctxFs.deleteFile(binTarget, undefined, signal, makeWritePolicy(path.dirname(record.backupBinPath)))
  } catch {
    // Best-effort cleanup if already deleted
  }
  try {
    const metaTarget = await ctxFs.resolve(record.backupMetaPath, { signal })
    await ctxFs.deleteFile(metaTarget, undefined, signal, makeWritePolicy(path.dirname(record.backupMetaPath)))
  } catch {
    // Best-effort cleanup if already deleted
  }

  return {
    id: record.id,
    originalPath: record.originalPath,
    restored: true,
    sha256: sha256Hex(originalBytes),
  }
}

/**
 * Scan backups/ directory for any residual *.meta.json records left by an unexpected crash.
 * @param {any} ctxFs
 * @param {string} backupDir
 * @returns {Promise<object[]>}
 */
export async function listResidualBackups(ctxFs, backupDir) {
  try {
    const dirTarget = await ctxFs.resolve(backupDir)
    const stat = await ctxFs.stat(dirTarget)
    if (!stat || stat.type !== 'directory') return []
    const entries = await ctxFs.listDir(dirTarget)
    const records = []
    for (const entry of entries) {
      if (entry.type !== 'file' || !entry.name.endsWith('.meta.json')) continue
      try {
        const text = await ctxFs.readText(entry.target)
        const parsed = JSON.parse(text)
        if (parsed && typeof parsed === 'object' && parsed.id && parsed.originalPath && parsed.backupBinPath) {
          if (
            typeof parsed.backupBinPath === 'string'
            && parsed.backupBinPath.endsWith('.bin')
            && isSameOrInside(parsed.backupBinPath, backupDir)
          ) {
            records.push({
              ...parsed,
              backupMetaPath: path.join(backupDir, entry.name),
            })
          }
        }
      } catch {
        // Ignore unreadable/corrupt meta file
      }
    }
    records.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
    return records
  } catch {
    return []
  }
}

/**
 * Restore all residual backups in reverse creation order (LIFO).
 * @param {any} ctxFs
 * @param {string} backupDir
 * @returns {Promise<{ restored: object[], failed: Array<{ id: string, originalPath: string, error: string }> }>}
 */
export async function restoreAllResidualBackups(ctxFs, backupDir) {
  const records = await listResidualBackups(ctxFs, backupDir)
  const restored = []
  const failed = []
  for (let i = records.length - 1; i >= 0; i--) {
    const rec = records[i]
    try {
      restored.push(await restoreBackupRecord(ctxFs, rec))
    } catch (error) {
      failed.push({
        id: rec.id,
        originalPath: rec.originalPath,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return { restored, failed }
}
