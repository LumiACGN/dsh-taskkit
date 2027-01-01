import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, realpathSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SafetyError, assertSafeRegexPattern, isDangerousEnvKey, stripSecretInputs, validateExternalDataDir } from '../src/core/safety.js'
import { StorageManager } from '../src/host/storage.js'

function assertSandboxAllowed(targetPath, sandboxPolicy) {
  assert.ok(sandboxPolicy, `Missing sandboxPolicy for mutation on "${targetPath}"`)
  assert.equal(sandboxPolicy.mode, 'workspace-write')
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
  assert.equal(ok, true, `Sandbox policy rejected mutation on "${targetPath}"`)
}

function createRealCtxFs() {
  return {
    async resolve(p) {
      const abs = path.resolve(p)
      return { raw: abs, targetKey: process.platform === 'win32' ? abs.toLowerCase() : abs }
    },
    async stat(target) {
      try {
        const st = await fs.stat(target.raw)
        return { type: st.isDirectory() ? 'directory' : 'file', size: st.size }
      } catch {
        return undefined
      }
    },
    async listDir(target) {
      const entries = await fs.readdir(target.raw, { withFileTypes: true })
      return entries.map((e) => ({
        name: e.name,
        type: e.isDirectory() ? 'directory' : 'file',
        target: { raw: path.join(target.raw, e.name) },
      }))
    },
    async readText(target) {
      return fs.readFile(target.raw, 'utf8')
    },
    async writeText(target, content, _expected, _signal, sandboxPolicy) {
      assertSandboxAllowed(target.raw, sandboxPolicy)
      await fs.mkdir(path.dirname(target.raw), { recursive: true })
      await fs.writeFile(target.raw, content, 'utf8')
      return { version: '1' }
    },
  }
}

test('validateExternalDataDir blocks plugin source tree, Git repos, and relative paths', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-safety-'))
  try {
    const pluginDir = path.join(root, 'plugin-src')
    const gitRepo = path.join(root, 'my-git-repo')
    const gitNested = path.join(gitRepo, 'nested', 'data')
    const cleanDir = path.join(root, 'external-data')
    await fs.mkdir(pluginDir, { recursive: true })
    await fs.mkdir(path.join(gitRepo, '.git'), { recursive: true })
    await fs.mkdir(gitNested, { recursive: true })
    await fs.mkdir(cleanDir, { recursive: true })

    assert.throws(
      () => validateExternalDataDir('relative/path', pluginDir),
      (err) => err instanceof SafetyError && err.code === 'DATA_DIR_NOT_ABSOLUTE',
    )
    assert.throws(
      () => validateExternalDataDir(pluginDir, pluginDir),
      (err) => err instanceof SafetyError && err.code === 'DATA_DIR_INSIDE_PLUGIN',
    )
    assert.throws(
      () => validateExternalDataDir(path.join(pluginDir, 'recipes'), pluginDir),
      (err) => err instanceof SafetyError && err.code === 'DATA_DIR_INSIDE_PLUGIN',
    )
    assert.throws(
      () => validateExternalDataDir(root, pluginDir),
      (err) => err instanceof SafetyError && err.code === 'DATA_DIR_INSIDE_PLUGIN',
    )
    assert.throws(
      () => validateExternalDataDir(gitRepo, pluginDir),
      (err) => err instanceof SafetyError && err.code === 'DATA_DIR_INSIDE_GIT_REPO',
    )
    assert.throws(
      () => validateExternalDataDir(gitNested, pluginDir),
      (err) => err instanceof SafetyError && err.code === 'DATA_DIR_INSIDE_GIT_REPO',
    )

    assert.equal(validateExternalDataDir(cleanDir, pluginDir), path.resolve(cleanDir))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('StorageManager strips secret inputs from state.json & history/ and auto-prunes history to limit', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-store-'))
  try {
    const pluginDir = path.join(root, 'fake-plugin')
    const dataDir = path.join(root, 'external-data')
    const settingsFile = path.join(root, 'settings.json')
    await fs.mkdir(pluginDir, { recursive: true })

    const ctxFs = createRealCtxFs()
    const storage = new StorageManager({
      ctxFs,
      pluginRootDir: pluginDir,
      settingsFilePath: settingsFile,
      defaultDataDir: dataDir,
    })
    await storage.load()

    const recipe = {
      id: 'sec-test',
      name: 'Secret Test',
      inputs: [
        { key: 'target_date', type: 'date', secret: false },
        { key: 'api_key', type: 'secret', secret: true },
        { key: 'db_pass', type: 'text', secret: true },
      ],
    }

    await storage.rememberInputs(recipe, {
      target_date: '2026-12-31',
      api_key: 'SUPER-SECRET-KEY',
      db_pass: 'MY-PASSWORD',
    })
    const stateRaw = await fs.readFile(storage.getPaths().stateFile, 'utf8')
    assert.ok(stateRaw.includes('2026-12-31'))
    assert.equal(stateRaw.includes('SUPER-SECRET-KEY'), false)
    assert.equal(stateRaw.includes('MY-PASSWORD'), false)

    // Append 35 entries; default historyLimit (30) must prune oldest 5
    for (let i = 1; i <= 35; i++) {
      await storage.appendHistory(recipe, {
        runId: `run-${i}`,
        status: 'succeeded',
        finishedAt: `2026-12-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z`,
        inputs: {
          target_date: '2026-12-31',
          api_key: 'SUPER-SECRET-KEY',
          db_pass: 'MY-PASSWORD',
        },
      })
    }

    const hist = await storage.loadHistory('sec-test')
    assert.equal(hist.length, 30)
    assert.equal(hist[0].runId, 'run-35')
    assert.equal(hist[29].runId, 'run-6')

    const histRaw = await fs.readFile(storage.historyFilePath('sec-test'), 'utf8')
    assert.equal(histRaw.includes('SUPER-SECRET-KEY'), false)
    assert.equal(histRaw.includes('MY-PASSWORD'), false)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('stripSecretInputs removes confirm.inputs secrets and safety helpers flag dangerous env/regex', () => {
  const recipe = {
    inputs: [{ key: 'top_secret', secret: true }, { key: 'date', secret: false }],
    steps: [
      {
        type: 'confirm',
        message: 'check',
        inputs: [{ key: 'mid_secret', secret: true }, { key: 'note', secret: false }],
      },
    ],
  }
  const stripped = stripSecretInputs(recipe, {
    top_secret: 'A',
    mid_secret: 'B',
    date: '2026-12-31',
    note: 'ok',
  })
  assert.deepEqual(stripped, { date: '2026-12-31', note: 'ok' })

  assert.equal(isDangerousEnvKey('NODE_OPTIONS'), true)
  assert.equal(isDangerousEnvKey('ld_preload'), true)
  assert.equal(isDangerousEnvKey('SAMPLE_ENV'), false)

  assert.throws(() => assertSafeRegexPattern('(a+)+$'), (err) => err instanceof SafetyError && err.code === 'UNSAFE_REGEX')
  assert.throws(() => assertSafeRegexPattern('a'.repeat(2001)), (err) => err instanceof SafetyError && err.code === 'UNSAFE_REGEX')
  assert.doesNotThrow(() => assertSafeRegexPattern('(<reportDate>)[^<]+(</reportDate>)'))
  assert.doesNotThrow(() => assertSafeRegexPattern('\\$date\\s*=\\s*\'[^\']+\';'))
})
