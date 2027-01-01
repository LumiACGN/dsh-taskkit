/**
 * Zero-dependency ZIP archive reader/extractor with strict security checks:
 * - Zip Slip path traversal defense (rejects ../, absolute paths, drive letters, UNC, NUL bytes)
 * - Symlink entry rejection
 * - Zip bomb limits (entry count, single entry bytes, total extracted bytes)
 * - Supports STORE (0) and DEFLATE (8) with CRC32 verification
 * - Supports UTF-8 (flag bit 11) and auto/GBK legacy Windows filenames
 * - Wildcard file matching returning the newest file by mtimeMs
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { decodeBytes, normalizeEncoding } from './encoding.js'

const EOCD_SIG = 0x06054b50
const CD_SIG = 0x02014b50
const LFH_SIG = 0x04034b50

const DEFAULT_MAX_ENTRIES = 50_000
const DEFAULT_MAX_ENTRY_BYTES = 512 * 1024 * 1024
const DEFAULT_MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024

export class ZipSecurityError extends Error {
  /**
   * @param {'ZIP_SLIP' | 'ZIP_SYMLINK_REJECTED' | 'ZIP_LIMIT_EXCEEDED' | 'ZIP_CORRUPT' | 'ZIP_UNSUPPORTED'} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message)
    this.name = 'ZipSecurityError'
    this.code = code
  }
}

// Precomputed IEEE 802.3 CRC32 table
const CRC32_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  }
  CRC32_TABLE[i] = c >>> 0
}

/**
 * Compute unsigned 32-bit CRC32.
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function crc32(bytes) {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Validate that a ZIP entry name resolves strictly inside destDirAbs.
 * Throws ZipSecurityError('ZIP_SLIP', ...) on any traversal or absolute path.
 * @param {string} entryName
 * @param {string} destDirAbs
 * @returns {{ normalizedRelative: string, targetPath: string, isDirectory: boolean }}
 */
export function validateZipEntryPath(entryName, destDirAbs) {
  if (typeof entryName !== 'string' || entryName.length === 0) {
    throw new ZipSecurityError('ZIP_SLIP', 'ZIP entry has empty filename')
  }
  if (entryName.includes('\0')) {
    throw new ZipSecurityError('ZIP_SLIP', 'ZIP entry filename contains NUL byte')
  }

  const slashNormalized = entryName.replace(/\\/g, '/')
  if (slashNormalized.startsWith('/') || slashNormalized.startsWith('//')) {
    throw new ZipSecurityError('ZIP_SLIP', `Rejected absolute or UNC ZIP entry path: "${entryName}"`)
  }
  if (/^[A-Za-z]:/.test(slashNormalized)) {
    throw new ZipSecurityError('ZIP_SLIP', `Rejected drive-qualified ZIP entry path: "${entryName}"`)
  }

  const isDirectory = slashNormalized.endsWith('/')
  const rawSegments = slashNormalized.split('/')
  const cleanSegments = []
  for (const seg of rawSegments) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      throw new ZipSecurityError('ZIP_SLIP', `Rejected path-traversal ZIP entry: "${entryName}"`)
    }
    cleanSegments.push(seg)
  }

  if (cleanSegments.length === 0) {
    if (isDirectory) {
      return { normalizedRelative: '', targetPath: path.resolve(destDirAbs), isDirectory: true }
    }
    throw new ZipSecurityError('ZIP_SLIP', `Rejected degenerate ZIP entry path: "${entryName}"`)
  }

  const destRoot = path.resolve(destDirAbs)
  const targetPath = path.resolve(destRoot, ...cleanSegments)

  const cmpRoot = process.platform === 'win32' ? destRoot.toLowerCase() : destRoot
  const cmpTarget = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath
  const sep = path.sep
  const rootWithSep = cmpRoot.endsWith(sep) ? cmpRoot : cmpRoot + sep
  if (cmpTarget !== cmpRoot && !cmpTarget.startsWith(rootWithSep)) {
    throw new ZipSecurityError('ZIP_SLIP', `ZIP entry escapes destination directory: "${entryName}"`)
  }
  if (!isDirectory && cmpTarget === cmpRoot) {
    throw new ZipSecurityError('ZIP_SLIP', `ZIP file entry resolves to destination root: "${entryName}"`)
  }

  return {
    normalizedRelative: cleanSegments.join('/'),
    targetPath,
    isDirectory,
  }
}

function decodeEntryName(rawBytes, flags, filenameEncoding) {
  const isUtf8Flag = (flags & 0x0800) !== 0
  if (isUtf8Flag) {
    return decodeBytes(rawBytes, 'utf-8').text
  }
  const enc = normalizeEncoding(filenameEncoding ?? 'auto')
  return decodeBytes(rawBytes, enc).text
}

function findEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - 65557)
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      const commentLen = buf.readUInt16LE(i + 20)
      if (i + 22 + commentLen <= buf.length) {
        return i
      }
    }
  }
  throw new ZipSecurityError('ZIP_CORRUPT', 'Could not locate ZIP End of Central Directory record')
}

/**
 * Parse Central Directory entries from a ZIP Buffer without extracting to disk.
 * @param {Buffer | Uint8Array} zipInput
 * @param {string} [filenameEncoding='auto']
 * @returns {Array<{
 *   name: string,
 *   flags: number,
 *   method: number,
 *   crc32: number,
 *   compressedSize: number,
 *   uncompressedSize: number,
 *   localHeaderOffset: number,
 *   externalAttr: number,
 *   isSymlink: boolean,
 *   isDirectory: boolean,
 * }>}
 */
export function listZipEntries(zipInput, filenameEncoding = 'auto') {
  const buf = Buffer.isBuffer(zipInput)
    ? zipInput
    : Buffer.from(zipInput.buffer, zipInput.byteOffset, zipInput.byteLength)

  if (buf.length < 22) {
    throw new ZipSecurityError('ZIP_CORRUPT', 'Buffer is too small to be a valid ZIP archive')
  }

  const eocdOffset = findEocdOffset(buf)
  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const cdSize = buf.readUInt32LE(eocdOffset + 12)
  const cdOffset = buf.readUInt32LE(eocdOffset + 16)

  if (totalEntries === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new ZipSecurityError('ZIP_UNSUPPORTED', 'ZIP64 archives are not currently supported')
  }
  if (totalEntries > DEFAULT_MAX_ENTRIES) {
    throw new ZipSecurityError('ZIP_LIMIT_EXCEEDED', `ZIP exceeds maximum entry count (${DEFAULT_MAX_ENTRIES})`)
  }
  if (cdOffset + cdSize > buf.length) {
    throw new ZipSecurityError('ZIP_CORRUPT', 'ZIP Central Directory extends past end of file')
  }

  const entries = []
  let pos = cdOffset
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length) {
      throw new ZipSecurityError('ZIP_CORRUPT', 'Truncated ZIP Central Directory entry')
    }
    if (buf.readUInt32LE(pos) !== CD_SIG) {
      throw new ZipSecurityError('ZIP_CORRUPT', `Invalid Central Directory signature at offset ${pos}`)
    }
    const flags = buf.readUInt16LE(pos + 8)
    const method = buf.readUInt16LE(pos + 10)
    const entryCrc = buf.readUInt32LE(pos + 16)
    const compressedSize = buf.readUInt32LE(pos + 20)
    const uncompressedSize = buf.readUInt32LE(pos + 24)
    const nameLen = buf.readUInt16LE(pos + 28)
    const extraLen = buf.readUInt16LE(pos + 30)
    const commentLen = buf.readUInt16LE(pos + 32)
    const externalAttr = buf.readUInt32LE(pos + 38)
    const localHeaderOffset = buf.readUInt32LE(pos + 42)

    const nameEnd = pos + 46 + nameLen
    if (nameEnd + extraLen + commentLen > buf.length) {
      throw new ZipSecurityError('ZIP_CORRUPT', 'Truncated ZIP Central Directory variable fields')
    }

    const rawName = buf.subarray(pos + 46, nameEnd)
    const name = decodeEntryName(rawName, flags, filenameEncoding)
    const unixMode = (externalAttr >>> 16) & 0o170000
    const isSymlink = unixMode === 0o120000
    const isDirectory = name.endsWith('/') || name.endsWith('\\') || ((externalAttr & 0x10) !== 0 && uncompressedSize === 0 && name.endsWith('/'))

    entries.push({
      name,
      flags,
      method,
      crc32: entryCrc,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      externalAttr,
      isSymlink,
      isDirectory,
    })
    pos = nameEnd + extraLen + commentLen
  }

  return entries
}

/**
 * Extract all entries from a ZIP buffer into destDir with full pre-flight security validation.
 * No files are created on disk if ANY entry fails Zip Slip, symlink, or size checks.
 * @param {Buffer | Uint8Array} zipInput
 * @param {string} destDir
 * @param {{
 *   filenameEncoding?: string,
 *   overwrite?: boolean,
 *   maxEntries?: number,
 *   maxEntryBytes?: number,
 *   maxTotalBytes?: number,
 * }} [options]
 * @returns {Promise<{ extractedFiles: string[], skippedFiles: string[], createdDirs: number }>}
 */
export async function extractZipBuffer(zipInput, destDir, options = {}) {
  const buf = Buffer.isBuffer(zipInput)
    ? zipInput
    : Buffer.from(zipInput.buffer, zipInput.byteOffset, zipInput.byteLength)

  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
  const maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES
  const overwrite = options.overwrite !== false
  const destAbs = path.resolve(destDir)

  const entries = listZipEntries(buf, options.filenameEncoding ?? 'auto')
  if (entries.length > maxEntries) {
    throw new ZipSecurityError('ZIP_LIMIT_EXCEEDED', `ZIP entry count (${entries.length}) exceeds limit (${maxEntries})`)
  }

  // Pre-flight validation pass over every entry BEFORE touching disk
  let declaredTotal = 0
  const plan = []
  for (const entry of entries) {
    if (entry.isSymlink) {
      throw new ZipSecurityError('ZIP_SYMLINK_REJECTED', `Rejected symbolic link ZIP entry: "${entry.name}"`)
    }
    if ((entry.flags & 0x0001) !== 0) {
      throw new ZipSecurityError('ZIP_UNSUPPORTED', `Encrypted ZIP entry is not supported: "${entry.name}"`)
    }
    const validated = validateZipEntryPath(entry.name, destAbs)
    if (!validated.isDirectory) {
      if (entry.method !== 0 && entry.method !== 8) {
        throw new ZipSecurityError('ZIP_UNSUPPORTED', `Unsupported compression method (${entry.method}) for "${entry.name}"`)
      }
      if (entry.uncompressedSize > maxEntryBytes) {
        throw new ZipSecurityError('ZIP_LIMIT_EXCEEDED', `ZIP entry "${entry.name}" exceeds max file size (${maxEntryBytes} bytes)`)
      }
      declaredTotal += entry.uncompressedSize
      if (declaredTotal > maxTotalBytes) {
        throw new ZipSecurityError('ZIP_LIMIT_EXCEEDED', `ZIP archive total size exceeds limit (${maxTotalBytes} bytes)`)
      }
    }
    plan.push({ entry, validated })
  }

  await fs.mkdir(destAbs, { recursive: true })
  const realDestAbs = await fs.realpath(destAbs)

  const assertRealPathInside = (realCandidate, entryLabel) => {
    const cmpRoot = process.platform === 'win32' ? realDestAbs.toLowerCase() : realDestAbs
    const cmpCand = process.platform === 'win32' ? realCandidate.toLowerCase() : realCandidate
    const rel = path.relative(cmpRoot, cmpCand)
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      throw new ZipSecurityError('ZIP_SLIP', `ZIP entry resolves outside destination via symlink: "${entryLabel}"`)
    }
  }

  const extractedFiles = []
  const skippedFiles = []
  let createdDirs = 0
  let actualTotal = 0

  for (const { entry, validated } of plan) {
    if (validated.isDirectory) {
      await fs.mkdir(validated.targetPath, { recursive: true })
      assertRealPathInside(await fs.realpath(validated.targetPath), entry.name)
      createdDirs++
      continue
    }

    const lfh = entry.localHeaderOffset
    if (lfh + 30 > buf.length || buf.readUInt32LE(lfh) !== LFH_SIG) {
      throw new ZipSecurityError('ZIP_CORRUPT', `Invalid Local File Header for "${entry.name}"`)
    }
    const lfhNameLen = buf.readUInt16LE(lfh + 26)
    const lfhExtraLen = buf.readUInt16LE(lfh + 28)
    const dataStart = lfh + 30 + lfhNameLen + lfhExtraLen
    const dataEnd = dataStart + entry.compressedSize
    if (dataEnd > buf.length) {
      throw new ZipSecurityError('ZIP_CORRUPT', `Compressed data truncated for "${entry.name}"`)
    }

    const compressed = buf.subarray(dataStart, dataEnd)
    /** @type {Buffer} */
    let data
    if (entry.method === 0) {
      data = compressed
    } else {
      try {
        data = zlib.inflateRawSync(compressed, { maxOutputLength: maxEntryBytes })
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        if (msg.includes('Cannot create a Buffer') || msg.includes('exceeds')) {
          throw new ZipSecurityError('ZIP_LIMIT_EXCEEDED', `Decompressed entry "${entry.name}" exceeded ${maxEntryBytes} bytes`)
        }
        throw new ZipSecurityError('ZIP_CORRUPT', `Failed to inflate "${entry.name}": ${msg}`)
      }
    }

    actualTotal += data.length
    if (actualTotal > maxTotalBytes) {
      throw new ZipSecurityError('ZIP_LIMIT_EXCEEDED', `Total decompressed size exceeded limit (${maxTotalBytes} bytes)`)
    }

    const actualCrc = crc32(data)
    if (actualCrc !== entry.crc32) {
      throw new ZipSecurityError('ZIP_CORRUPT', `CRC32 mismatch for "${entry.name}"`)
    }

    const parentDir = path.dirname(validated.targetPath)
    await fs.mkdir(parentDir, { recursive: true })
    assertRealPathInside(await fs.realpath(parentDir), entry.name)

    try {
      const existing = await fs.lstat(validated.targetPath)
      if (existing.isSymbolicLink()) {
        throw new ZipSecurityError('ZIP_SYMLINK_REJECTED', `Refusing to overwrite existing symlink: "${entry.name}"`)
      }
      if (!overwrite) {
        skippedFiles.push(validated.normalizedRelative)
        continue
      }
    } catch (error) {
      if (error instanceof ZipSecurityError) throw error
      // Does not exist, proceed to write
    }

    await fs.writeFile(validated.targetPath, data)
    extractedFiles.push(validated.normalizedRelative)
  }

  return { extractedFiles, skippedFiles, createdDirs }
}

/**
 * Convert a basename glob pattern (`*` and `?`) into a RegExp.
 * Case-insensitive on Windows to match filesystem semantics.
 * @param {string} globPattern
 * @returns {RegExp}
 */
export function globToRegExp(globPattern) {
  let re = '^'
  for (let i = 0; i < globPattern.length; i++) {
    const ch = globPattern[i]
    if (ch === '*') re += '.*'
    else if (ch === '?') re += '.'
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  re += '$'
  return new RegExp(re, process.platform === 'win32' ? 'i' : '')
}

/**
 * Resolve a file path that may contain `*` or `?` wildcards in its basename.
 * If multiple files match, returns the most recently modified file (tie-broken by name desc).
 * @param {string} patternPath
 * @returns {Promise<{ matchedPath: string, matches: string[] }>}
 */
export async function findLatestMatchingFile(patternPath) {
  const hasWildcard = /[*?]/.test(path.basename(patternPath))
  if (!hasWildcard) {
    const stat = await fs.stat(patternPath)
    if (!stat.isFile()) {
      throw new Error(`Expected a regular file at "${patternPath}"`)
    }
    return { matchedPath: path.resolve(patternPath), matches: [path.resolve(patternPath)] }
  }

  const dir = path.dirname(patternPath)
  const pattern = path.basename(patternPath)
  if (/[*?]/.test(dir)) {
    throw new Error(`Wildcards are only supported in the filename segment, not directory "${dir}"`)
  }

  const re = globToRegExp(pattern)
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const candidates = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (!re.test(entry.name)) continue
    const full = path.join(dir, entry.name)
    const st = await fs.stat(full)
    candidates.push({ full: path.resolve(full), name: entry.name, mtimeMs: st.mtimeMs })
  }

  if (candidates.length === 0) {
    throw new Error(`No files matched pattern "${patternPath}"`)
  }

  candidates.sort((a, b) => {
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs
    return b.name.localeCompare(a.name)
  })

  return {
    matchedPath: candidates[0].full,
    matches: candidates.map((c) => c.full),
  }
}
