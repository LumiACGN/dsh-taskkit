import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, realpathSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { encodeText, decodeBytes } from '../src/core/encoding.js'
import {
  PatchMatchError,
  applyPatchWithBackup,
  computePatchPreview,
  listResidualBackups,
  restoreAllResidualBackups,
  restoreBackupRecord,
  sha256Hex,
} from '../src/host/patcher.js'

function assertSandboxAllowed(targetPath, sandboxPolicy) {
  assert.ok(sandboxPolicy, `Missing sandboxPolicy for mutation on "${targetPath}"`)
  assert.equal(sandboxPolicy.mode, 'workspace-write')
  assert.equal(typeof sandboxPolicy.workspaceRoot, 'string')
  const roots = [sandboxPolicy.workspaceRoot, ...(sandboxPolicy.additionalWritableRoots ?? [])]
  const norm = (p) => {
    const abs = path.resolve(p)
    const parts = []
    let cur = abs
    while (cur !== path.dirname(cur) && !existsSync(cur)) {
      parts.push(path.basename(cur))
      cur = path.dirname(cur)
    }
    try {
      const real = realpathSync.native(cur)
      const full = parts.length > 0 ? path.join(real, ...parts.reverse()) : real
      return process.platform === 'win32' ? full.toLowerCase() : full
    } catch {
      return process.platform === 'win32' ? abs.toLowerCase() : abs
    }
  }
  const tgt = norm(targetPath)
  const ok = roots.some((r) => {
    const nr = norm(r)
    const pref = nr.endsWith(path.sep) ? nr : nr + path.sep
    return tgt === nr || tgt.startsWith(pref)
  })
  assert.equal(ok, true, `Sandbox policy rejected mutation on "${targetPath}" with roots ${JSON.stringify(roots)}`)
}

function createRealCtxFs() {
  return {
    async resolve(p) {
      const abs = path.resolve(p)
      return { raw: abs, targetKey: process.platform === 'win32' ? abs.toLowerCase() : abs }
    },
    processPath(target) {
      return target.raw
    },
    async stat(target) {
      try {
        const st = await fs.stat(target.raw)
        return { type: st.isDirectory() ? 'directory' : 'file', size: st.size, version: `${st.mtimeMs}-${st.size}` }
      } catch {
        return undefined
      }
    },
    async listDir(target) {
      const entries = await fs.readdir(target.raw, { withFileTypes: true })
      const out = []
      for (const e of entries) {
        const full = path.join(target.raw, e.name)
        out.push({
          name: e.name,
          type: e.isDirectory() ? 'directory' : 'file',
          target: { raw: full, targetKey: process.platform === 'win32' ? full.toLowerCase() : full },
        })
      }
      return out
    },
    async readText(target) {
      return fs.readFile(target.raw, 'utf8')
    },
    async readBytes(target, _signal, maxBytes) {
      const buf = await fs.readFile(target.raw)
      if (maxBytes && buf.length > maxBytes) throw new Error('FS_TOO_LARGE')
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    },
    async writeText(target, content, _expected, _signal, sandboxPolicy) {
      assertSandboxAllowed(target.raw, sandboxPolicy)
      await fs.mkdir(path.dirname(target.raw), { recursive: true })
      await fs.writeFile(target.raw, content, 'utf8')
      return { version: String(Date.now()) }
    },
    async writeBytes(target, bytes, _expected, _signal, sandboxPolicy) {
      assertSandboxAllowed(target.raw, sandboxPolicy)
      await fs.mkdir(path.dirname(target.raw), { recursive: true })
      await fs.writeFile(target.raw, bytes)
      return { version: String(Date.now()) }
    },
    async deleteFile(target, _expected, _signal, sandboxPolicy) {
      assertSandboxAllowed(target.raw, sandboxPolicy)
      await fs.unlink(target.raw)
    },
  }
}

test('patch_file preserves UTF-8 BOM and CRLF, verifies expected_matches, and restores exact SHA-256 bytes', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-patch-'))
  try {
    const ctxFs = createRealCtxFs()
    const targetFile = path.join(tmpDir, 'config.xml')
    const backupDir = path.join(tmpDir, 'backups')
    const originalText = '<?xml version="1.0"?>\r\n<cfg>\r\n  <date>2026-01-01</date>\r\n  <tag>20260101</tag>\r\n</cfg>\r\n'
    const originalBytes = encodeText(originalText, 'utf-8-bom')
    const originalHash = sha256Hex(originalBytes)
    await fs.writeFile(targetFile, originalBytes)

    // Mismatch check must throw WITHOUT modifying disk
    await assert.rejects(
      () => computePatchPreview(
        ctxFs,
        {
          type: 'patch_file',
          file: targetFile,
          pattern: '<missing>.*?</missing>',
          replace: '<missing>1</missing>',
          encoding: 'utf-8',
          expected_matches: 1,
          restore_after: true,
        },
        {},
      ),
      (err) => err instanceof PatchMatchError && err.code === 'PATCH_MATCH_COUNT_MISMATCH',
    )
    assert.equal(sha256Hex(await fs.readFile(targetFile)), originalHash)

    // Patch twice in one run — backup MUST capture original pre-run bytes only once
    const backedUp = new Map()
    const p1 = await computePatchPreview(
      ctxFs,
      {
        type: 'patch_file',
        file: targetFile,
        pattern: '<date>[^<]+</date>',
        replace: '<date>{{d:YYYY-MM-DD}}</date>',
        encoding: 'utf-8',
        expected_matches: 1,
        restore_after: true,
      },
      { d: '2026-12-31' },
    )
    assert.equal(p1.lineEnding, 'CRLF')
    assert.equal(p1.hasBom, true)
    const rec1 = await applyPatchWithBackup(ctxFs, backupDir, {
      runId: 'r1', recipeId: 't', recipeName: 'T', stepId: 's1', stepName: 'S1',
    }, p1, backedUp)
    assert.ok(rec1)

    const p2 = await computePatchPreview(
      ctxFs,
      {
        type: 'patch_file',
        file: targetFile,
        pattern: '<tag>[^<]+</tag>',
        replace: '<tag>{{d:YYYYMMDD}}</tag>',
        encoding: 'utf-8',
        expected_matches: 1,
        restore_after: true,
      },
      { d: '2026-12-31' },
    )
    const rec2 = await applyPatchWithBackup(ctxFs, backupDir, {
      runId: 'r1', recipeId: 't', recipeName: 'T', stepId: 's2', stepName: 'S2',
    }, p2, backedUp)
    assert.equal(rec2, null) // Already backed up before first patch

    const midBytes = await fs.readFile(targetFile)
    assert.equal(midBytes[0], 0xef)
    assert.equal(midBytes[1], 0xbb)
    assert.equal(midBytes[2], 0xbf)
    const midDecoded = decodeBytes(midBytes, 'utf-8-bom').text
    assert.ok(midDecoded.includes('<date>2026-12-31</date>\r\n'))
    assert.ok(midDecoded.includes('<tag>20261231</tag>\r\n'))

    // Restore must match exact original bytes
    await restoreBackupRecord(ctxFs, rec1)
    assert.equal(sha256Hex(await fs.readFile(targetFile)), originalHash)
    assert.deepEqual(await listResidualBackups(ctxFs, backupDir), [])
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})

test('patch_file supports $1/$2/$<name>/$$ capture groups while protecting PHP $vars and $ inside {{var}}', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-cap-'))
  try {
    const ctxFs = createRealCtxFs()
    const targetFile = path.join(tmpDir, 'sample.php')
    const original = '<?php\n$dt = "2026-01-01";\n<tag>old</tag>\n'
    await fs.writeFile(targetFile, original, 'utf8')

    // $1 and $2 expand, PHP $dt untouched, and "$1" inside injected secret stays literal "$1"!
    const p1 = await computePatchPreview(
      ctxFs,
      {
        type: 'patch_file',
        file: targetFile,
        pattern: '(<tag>)[^<]+(</tag>)',
        replace: '$1$dt={{val}}$2',
        encoding: 'utf-8',
        expected_matches: 1,
        restore_after: true,
      },
      { val: '$1-LITERAL' },
    )
    assert.ok(p1.afterText.includes('<tag>$dt=$1-LITERAL</tag>'))

    // Named capture group + literal_replace: true
    const virtual = new Map([[p1.targetKey, p1.patchedBytes]])
    const p2 = await computePatchPreview(
      ctxFs,
      {
        type: 'patch_file',
        file: targetFile,
        pattern: '\\$dt = "(?<old>[^"]+)"',
        replace: '$dt = "{{d}}" /* was $<old> */',
        encoding: 'utf-8',
        expected_matches: 1,
        restore_after: true,
      },
      { d: '2026-12-31' },
      undefined,
      virtual,
    )
    assert.equal(p2.fromVirtual, true)
    assert.ok(p2.afterText.includes('$dt = "2026-12-31" /* was 2026-01-01 */'))
    assert.ok(p2.afterText.includes('<tag>$dt=$1-LITERAL</tag>'))

    // literal_replace disables capture expansion completely
    const pLit = await computePatchPreview(
      ctxFs,
      {
        type: 'patch_file',
        file: targetFile,
        pattern: '(<tag>)[^<]+(</tag>)',
        replace: '$1RAW$2',
        encoding: 'utf-8',
        expected_matches: 1,
        literal_replace: true,
        restore_after: true,
      },
      {},
    )
    assert.ok(pLit.afterText.includes('$1RAW$2'))
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})

test('patch_file preserves GBK encoding with Chinese text and supports marker-block + residual recovery', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-gbk-'))
  try {
    const ctxFs = createRealCtxFs()
    const targetFile = path.join(tmpDir, 'legacy.php')
    const backupDir = path.join(tmpDir, 'backups')
    const originalText = '<?php\r\n// 月度报表参数\r\n/* BEGIN_DATE */\r\n$dt = "20260101";\r\n/* END_DATE */\r\necho "完成";\r\n'
    const originalBytes = encodeText(originalText, 'gbk')
    const originalHash = sha256Hex(originalBytes)
    await fs.writeFile(targetFile, originalBytes)

    // Verify it really is GBK bytes (not UTF-8)
    assert.equal(decodeBytes(originalBytes, 'gbk').text, originalText)
    assert.notEqual(Buffer.from(originalBytes).toString('utf8'), originalText)

    const preview = await computePatchPreview(
      ctxFs,
      {
        type: 'patch_file',
        file: targetFile,
        start_marker: '/* BEGIN_DATE */',
        end_marker: '/* END_DATE */',
        replace: '\n$dt = "{{d:YYYYMMDD}}";\n',
        keep_markers: true,
        encoding: 'gbk',
        expected_matches: 1,
        restore_after: true,
      },
      { d: '2026-12-31' },
    )

    const backedUp = new Map()
    await applyPatchWithBackup(ctxFs, backupDir, {
      runId: 'crash-run', recipeId: 'legacy', recipeName: 'Legacy', stepId: 's1', stepName: 'Patch',
    }, preview, backedUp)

    const patchedBytes = await fs.readFile(targetFile)
    const patchedText = decodeBytes(patchedBytes, 'gbk').text
    assert.ok(patchedText.includes('// 月度报表参数\r\n'))
    assert.ok(patchedText.includes('$dt = "20261231";'))
    assert.ok(patchedText.includes('echo "完成";'))

    // Simulate crash recovery: scan backups/ and restore all
    const residuals = await listResidualBackups(ctxFs, backupDir)
    assert.equal(residuals.length, 1)
    const recoverRes = await restoreAllResidualBackups(ctxFs, backupDir)
    assert.equal(recoverRes.restored.length, 1)
    assert.equal(recoverRes.failed.length, 0)
    assert.equal(sha256Hex(await fs.readFile(targetFile)), originalHash)
    assert.deepEqual(await listResidualBackups(ctxFs, backupDir), [])
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})
