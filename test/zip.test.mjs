import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { encodeText } from '../src/core/encoding.js'
import {
  ZipSecurityError,
  crc32,
  extractZipBuffer,
  findLatestMatchingFile,
  validateZipEntryPath,
} from '../src/core/zip.js'

/**
 * Minimal ZIP builder for unit tests (supports STORE/DEFLATE, raw filename bytes, UTF-8 flag, externalAttr).
 */
function buildTestZip(entries) {
  const localParts = []
  const cdParts = []
  let offset = 0

  for (const entry of entries) {
    const rawName = entry.rawName ?? Buffer.from(entry.name, 'utf8')
    const content = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content ?? '', 'utf8')
    const method = entry.method ?? 0
    const compressed = method === 8 ? zlib.deflateRawSync(content) : content
    const flags = entry.flags ?? (entry.rawName ? 0 : 0x0800)
    const entryCrc = crc32(content)
    const externalAttr = entry.externalAttr ?? 0

    const lfh = Buffer.alloc(30)
    lfh.writeUInt32LE(0x04034b50, 0)
    lfh.writeUInt16LE(20, 4)
    lfh.writeUInt16LE(flags, 6)
    lfh.writeUInt16LE(method, 8)
    lfh.writeUInt16LE(0, 10)
    lfh.writeUInt16LE(0, 12)
    lfh.writeUInt32LE(entryCrc, 14)
    lfh.writeUInt32LE(compressed.length, 18)
    lfh.writeUInt32LE(content.length, 22)
    lfh.writeUInt16LE(rawName.length, 26)
    lfh.writeUInt16LE(0, 28)
    localParts.push(lfh, rawName, compressed)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(0x0314, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(flags, 8)
    cd.writeUInt16LE(method, 10)
    cd.writeUInt16LE(0, 12)
    cd.writeUInt16LE(0, 14)
    cd.writeUInt32LE(entryCrc, 16)
    cd.writeUInt32LE(compressed.length, 20)
    cd.writeUInt32LE(content.length, 24)
    cd.writeUInt16LE(rawName.length, 28)
    cd.writeUInt16LE(0, 30)
    cd.writeUInt16LE(0, 32)
    cd.writeUInt16LE(0, 34)
    cd.writeUInt16LE(0, 36)
    cd.writeUInt32LE(externalAttr >>> 0, 38)
    cd.writeUInt32LE(offset, 42)
    cdParts.push(cd, rawName)

    offset += lfh.length + rawName.length + compressed.length
  }

  const cdBuf = Buffer.concat(cdParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, cdBuf, eocd])
}

test('extractZipBuffer extracts STORE, DEFLATE, and GBK-encoded filenames', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-zip-ok-'))
  try {
    const gbkName = Buffer.from(encodeText('报表/明细.csv', 'gbk'))
    const zip = buildTestZip([
      { name: 'hello.txt', content: 'plain-store', method: 0 },
      { name: 'nested/data.csv', content: 'a,b,c\n1,2,3\n'.repeat(20), method: 8 },
      { rawName: gbkName, flags: 0, content: 'id,name\n1,ok\n', method: 8 },
    ])

    const dest = path.join(tmpDir, 'out')
    const res = await extractZipBuffer(zip, dest, { filenameEncoding: 'auto' })
    assert.equal(res.extractedFiles.length, 3)
    assert.equal(await fs.readFile(path.join(dest, 'hello.txt'), 'utf8'), 'plain-store')
    assert.ok((await fs.readFile(path.join(dest, 'nested', 'data.csv'), 'utf8')).startsWith('a,b,c\n'))
    assert.equal(await fs.readFile(path.join(dest, '报表', '明细.csv'), 'utf8'), 'id,name\n1,ok\n')
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})

test('validateZipEntryPath and extractZipBuffer block all Zip Slip and symlink attacks before writing any file', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-zip-sec-'))
  try {
    const dest = path.join(tmpDir, 'safe-dest')
    for (const evil of [
      '../evil.txt',
      'sub/../../evil.txt',
      '..\\evil.txt',
      '/etc/passwd',
      'C:\\Windows\\evil.txt',
      '\\\\server\\share\\evil.txt',
      'bad\0name.txt',
    ]) {
      assert.throws(
        () => validateZipEntryPath(evil, dest),
        (err) => err instanceof ZipSecurityError && err.code === 'ZIP_SLIP',
        `Should reject ${evil}`,
      )
    }

    // Mixed archive with one legitimate file + one traversal file: NOTHING may be written!
    const slipZip = buildTestZip([
      { name: 'legit.txt', content: 'should-not-exist', method: 0 },
      { name: '../escaped.txt', content: 'pwned', method: 0 },
    ])
    await assert.rejects(
      () => extractZipBuffer(slipZip, dest),
      (err) => err instanceof ZipSecurityError && err.code === 'ZIP_SLIP',
    )
    await assert.rejects(() => fs.access(path.join(dest, 'legit.txt')))
    await assert.rejects(() => fs.access(path.join(tmpDir, 'escaped.txt')))

    // Symlink entry rejected
    const symlinkZip = buildTestZip([
      { name: 'link', content: '/etc/passwd', method: 0, externalAttr: (0o120777 << 16) },
    ])
    await assert.rejects(
      () => extractZipBuffer(symlinkZip, dest),
      (err) => err instanceof ZipSecurityError && err.code === 'ZIP_SYMLINK_REJECTED',
    )
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})

test('findLatestMatchingFile selects the newest matching wildcard file', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-glob-'))
  try {
    const oldFile = path.join(tmpDir, 'export_202601.zip')
    const newFile = path.join(tmpDir, 'export_202602.zip')
    await fs.writeFile(oldFile, 'old')
    await fs.writeFile(newFile, 'new')
    const tOld = new Date('2026-01-01T00:00:00Z')
    const tNew = new Date('2026-02-01T00:00:00Z')
    await fs.utimes(oldFile, tOld, tOld)
    await fs.utimes(newFile, tNew, tNew)

    const found = await findLatestMatchingFile(path.join(tmpDir, 'export_*.zip'))
    assert.equal(found.matchedPath, path.resolve(newFile))
    assert.equal(found.matches.length, 2)
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})

test('extractZipBuffer refuses writing through pre-existing symlinks inside destDir', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-zip-sym-'))
  try {
    const outsideDir = path.join(tmpDir, 'outside')
    const outsideFile = path.join(outsideDir, 'target.txt')
    const dest = path.join(tmpDir, 'dest')
    await fs.mkdir(outsideDir, { recursive: true })
    await fs.mkdir(dest, { recursive: true })
    await fs.writeFile(outsideFile, 'original', 'utf8')

    // Junction works on Windows without admin privileges; dir symlink on POSIX
    const linkDir = path.join(dest, 'linked-dir')
    await fs.symlink(outsideDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir')

    const zipDirAttack = buildTestZip([
      { name: 'linked-dir/pwned.txt', content: 'escape', method: 0 },
    ])
    await assert.rejects(
      () => extractZipBuffer(zipDirAttack, dest),
      (err) => err instanceof ZipSecurityError && err.code === 'ZIP_SLIP',
    )
    await assert.rejects(() => fs.access(path.join(outsideDir, 'pwned.txt')))
    assert.equal(await fs.readFile(outsideFile, 'utf8'), 'original')
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})
