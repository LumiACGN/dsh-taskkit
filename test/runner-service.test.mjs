import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, realpathSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn as nodeSpawn } from 'node:child_process'
import { Readable } from 'node:stream'
import { encodeText } from '../src/core/encoding.js'
import { sha256Hex } from '../src/host/patcher.js'
import { MAX_STEP_LOG_LINES, WorkflowRunner, dryRunRecipe } from '../src/host/runner.js'
import { StorageManager } from '../src/host/storage.js'
import { EVENTS_PATH, RPC_PATH, installTaskkitHost } from '../src/host/service.js'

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
  const watchers = []
  return {
    watchers,
    async resolve(p) {
      const abs = path.resolve(p)
      return { raw: abs, targetKey: process.platform === 'win32' ? abs.toLowerCase() : abs }
    },
    processPath(target) {
      return target.raw
    },
    processPathFromHostPath(hostPath) {
      return hostPath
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
      return entries.map((e) => {
        const full = path.join(target.raw, e.name)
        return {
          name: e.name,
          type: e.isDirectory() ? 'directory' : 'file',
          target: { raw: full, targetKey: process.platform === 'win32' ? full.toLowerCase() : full },
        }
      })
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
      return { version: '1' }
    },
    async writeBytes(target, bytes, _expected, _signal, sandboxPolicy) {
      assertSandboxAllowed(target.raw, sandboxPolicy)
      await fs.mkdir(path.dirname(target.raw), { recursive: true })
      await fs.writeFile(target.raw, bytes)
      return { version: '1' }
    },
    async deleteFile(target, _expected, _signal, sandboxPolicy) {
      assertSandboxAllowed(target.raw, sandboxPolicy)
      await fs.unlink(target.raw)
    },
    async moveFile(src, dest, _options, _signal, sandboxPolicy) {
      assertSandboxAllowed(src.raw, sandboxPolicy)
      assertSandboxAllowed(dest.raw, sandboxPolicy)
      await fs.mkdir(path.dirname(dest.raw), { recursive: true })
      await fs.rename(src.raw, dest.raw)
      return { sourceDeleted: true }
    },
    async watch(_target, _cb, _signal) {
      let closed = false
      const w = {
        get closed() { return closed },
        async close() { closed = true },
      }
      watchers.push(w)
      return () => w.close()
    },
  }
}

function createMockSubprocess(behavior) {
  return {
    terminatedCount: 0,
    async resolveExecutable(cmd) {
      return cmd
    },
    spawn(spec) {
      const res = behavior(spec)
      return {
        stdin: undefined,
        stdout: Readable.from(res.stdoutChunks ?? []),
        stderr: Readable.from(res.stderrChunks ?? []),
        done: res.done ?? Promise.resolve({ exitCode: 0, signal: null }),
        terminate: () => { this.terminatedCount++ },
        waitForExit: async () => true,
      }
    },
  }
}

test('dryRunRecipe produces inline diff and never writes to disk', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-dry-'))
  try {
    const targetFile = path.join(root, 'cfg.xml')
    const original = '<cfg>\r\n  <dt>2026-01-01</dt>\r\n  <key>old</key>\r\n</cfg>\r\n'
    const originalHash = sha256Hex(Buffer.from(original, 'utf8'))
    await fs.writeFile(targetFile, original, 'utf8')

    const ctxFs = createRealCtxFs()
    const recipe = {
      id: 'dry-demo',
      name: 'Dry Demo',
      inputs: [
        { key: 'target_date', type: 'date', default: '2026-12-31' },
        { key: 'api_key', type: 'secret', secret: true },
      ],
      steps: [
        {
          id: 'p1',
          name: 'Patch',
          type: 'patch_file',
          file: targetFile,
          pattern: '<dt>[^<]+</dt>',
          replace: '<dt>{{target_date:YYYY-MM-DD}}</dt>',
          encoding: 'utf-8',
          expected_matches: 1,
          restore_after: true,
        },
        {
          id: 'e1',
          name: 'Echo secret',
          type: 'exec',
          command: 'demo.exe',
          args: ['--token={{api_key}}'],
        },
      ],
    }

    const dry = await dryRunRecipe({
      ctxFs,
      recipe,
      inputs: { target_date: '2026-12-31', api_key: 'TOP-SECRET-VALUE' },
    })

    assert.equal(dry.ok, true)
    assert.equal(dry.resolvedVars.api_key, '***')
    assert.equal(dry.steps[0].diff.changed, true)
    assert.equal(dry.steps[0].diff.added, 1)
    assert.equal(dry.steps[0].diff.removed, 1)
    assert.equal(dry.steps[1].args[0], '--token=***')
    assert.equal(sha256Hex(await fs.readFile(targetFile)), originalHash)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('WorkflowRunner enforces try/finally restore on failure and confirm-abort, caps logs at 2000 lines, and decodes GBK', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-run-'))
  try {
    const pluginDir = path.join(root, 'plugin')
    const dataDir = path.join(root, 'data')
    const targetFile = path.join(root, 'target.xml')
    await fs.mkdir(pluginDir, { recursive: true })
    const originalBytes = Buffer.from('<date>2026-01-01</date>\r\n', 'utf8')
    const originalHash = sha256Hex(originalBytes)
    await fs.writeFile(targetFile, originalBytes)

    const ctxFs = createRealCtxFs()
    const gbkLine = Buffer.from(encodeText('中文输出 OK\n', 'gbk'))
    const manyLines = Buffer.from(Array.from({ length: MAX_STEP_LOG_LINES + 50 }, (_, i) => `line-${i}`).join('\n') + '\n', 'utf8')

    let mode = 'fail'
    const ctxSubprocess = createMockSubprocess(() => {
      if (mode === 'fail') {
        return {
          stdoutChunks: [manyLines],
          stderrChunks: [Buffer.from('secret=MY-TOK-123 boom\n', 'utf8')],
          done: Promise.resolve({ exitCode: 2, signal: null }),
        }
      }
      if (mode === 'gbk-secret') {
        return {
          stdoutChunks: [gbkLine],
          stderrChunks: [Buffer.from('secret=MY-TOK-123 err\n', 'utf8')],
          done: Promise.resolve({ exitCode: 1, signal: null }),
        }
      }
      return {
        stdoutChunks: [gbkLine],
        stderrChunks: [],
        done: Promise.resolve({ exitCode: 0, signal: null }),
      }
    })

    const storage = new StorageManager({
      ctxFs,
      pluginRootDir: pluginDir,
      settingsFilePath: path.join(root, 'settings.json'),
      defaultDataDir: dataDir,
    })
    await storage.load()

    const runner = new WorkflowRunner({ ctxFs, ctxSubprocess, storage })
    const recipe = {
      id: 'pipe',
      name: 'Pipeline',
      inputs: [
        { key: 'd', type: 'date', default: '2026-12-31' },
        { key: 'tok', type: 'secret', secret: true },
      ],
      steps: [
        { id: 's1', name: 'Patch', type: 'patch_file', file: targetFile, pattern: '<date>[^<]+</date>', replace: '<date>{{d}}</date>', encoding: 'utf-8', expected_matches: 1, restore_after: true },
        { id: 's2', name: 'Exec', type: 'exec', command: 'tool.exe', cwd: root, encoding: 'auto' },
        { id: 's3', name: 'Confirm', type: 'confirm', message: 'Check output' },
      ],
    }

    // 1. Downstream exec failure MUST still restore targetFile to exact SHA-256 and cap logs at 2000 lines
    const started1 = await runner.startRun({ recipe, inputs: { d: '2026-12-31', tok: 'MY-TOK-123' } })
    const finished1 = await runner.waitForRun(started1.runId)
    assert.equal(finished1.status, 'failed')
    assert.equal(finished1.failedStepId, 's2')
    assert.deepEqual(finished1.restoredFiles, [path.resolve(targetFile)])
    assert.equal(sha256Hex(await fs.readFile(targetFile)), originalHash)
    assert.equal(finished1.steps[1].logs.length, MAX_STEP_LOG_LINES)
    assert.ok(finished1.steps[1].truncatedLines >= 50)
    assert.equal(finished1.steps[1].logs.map((l) => l.text).join('\n').includes('MY-TOK-123'), false)

    // 1b. GBK output decoded accurately and secret redacted to ***
    mode = 'gbk-secret'
    const started1b = await runner.startRun({ recipe, inputs: { d: '2026-12-31', tok: 'MY-TOK-123' } })
    const finished1b = await runner.waitForRun(started1b.runId)
    assert.equal(finished1b.status, 'failed')
    const log1b = finished1b.steps[1].logs.map((l) => l.text).join('\n')
    assert.ok(log1b.includes('中文输出 OK'))
    assert.ok(log1b.includes('secret=*** err'))
    assert.equal(log1b.includes('MY-TOK-123'), false)
    assert.equal(sha256Hex(await fs.readFile(targetFile)), originalHash)

    // 2. Confirm pause -> abort MUST restore targetFile
    mode = 'ok'
    const started2 = await runner.startRun({ recipe, inputs: { d: '2026-12-31', tok: 'MY-TOK-123' } })
    // Wait briefly until run reaches waiting_confirm
    let snap = started2
    for (let i = 0; i < 40; i++) {
      snap = runner.getRunSnapshot(started2.runId)
      if (snap.status === 'waiting_confirm') break
      await new Promise((r) => setTimeout(r, 15))
    }
    assert.equal(snap.status, 'waiting_confirm')
    // While paused at confirm, targetFile MUST still have the patched content
    assert.ok((await fs.readFile(targetFile, 'utf8')).includes('<date>2026-12-31</date>'))

    runner.confirmStep(started2.runId, 'abort')
    const finished2 = await runner.waitForRun(started2.runId)
    assert.equal(finished2.status, 'aborted')
    assert.equal(sha256Hex(await fs.readFile(targetFile)), originalHash)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('installTaskkitHost wires RPC/NDJSON routes, sample creation, settings guard, desktopFiles, and clean disposal', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-svc-'))
  try {
    const pluginDir = path.join(root, 'plugin')
    const dataDir = path.join(root, 'external')
    await fs.mkdir(pluginDir, { recursive: true })

    const routes = new Map()
    const effects = []
    const opened = []
    let pickerAvailable = true
    const ctxFs = createRealCtxFs()
    const ctxSubprocess = createMockSubprocess(() => ({}))
    const mockCtx = {
      fs: ctxFs,
      subprocess: ctxSubprocess,
      connection: {
        fetch: {
          register(route) {
            routes.set(route.path, route)
            return () => { routes.delete(route.path) }
          },
        },
      },
      get(name) {
        if (name === 'desktopFiles') {
          return {
            canOpen: () => true,
            hostDesktop: () => ({ name: 'win', available: true, fileManager: 'explorer' }),
            async open(req) {
              opened.push(req)
              return { opened: true }
            },
          }
        }
        if (name === 'directoryPicker' && pickerAvailable) {
          return {
            capability: () => ({
              kind: 'native',
              async pick() {
                return dataDir
              },
            }),
          }
        }
        return undefined
      },
      effect(fn) {
        const dispose = fn()
        effects.push(dispose)
        return dispose
      },
    }

    const svc = installTaskkitHost(ctxOr(mockCtx), {
      pluginRootDir: pluginDir,
      settingsFilePath: path.join(root, 'settings.json'),
      defaultDataDir: dataDir,
    })

    assert.ok(routes.has(RPC_PATH))
    assert.ok(routes.has(EVENTS_PATH))

    const rpc = async (method, params = {}) => {
      const req = new Request(`http://localhost${RPC_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, params }),
      })
      const res = await routes.get(RPC_PATH).fetch(req)
      return res.json()
    }

    // Bootstrap empty
    const boot = await rpc('bootstrap')
    assert.equal(boot.ok, true)
    assert.equal(boot.value.recipes.length, 0)
    assert.equal(boot.value.desktopAvailable, true)

    // Save settings rejecting plugin directory
    const badSet = await rpc('saveSettings', { dataDir: pluginDir })
    assert.equal(badSet.ok, false)
    assert.equal(badSet.error.code, 'DATA_DIR_INSIDE_PLUGIN')

    // Create sample recipe in external dataDir
    const created = await rpc('createSampleRecipe')
    assert.equal(created.ok, true)
    assert.equal(created.value.recipes.length, 1)
    assert.ok(created.value.recipes[0].filePath.startsWith(dataDir))

    // Open config dir calls desktopFiles.open
    const openRes = await rpc('openConfigDir')
    assert.equal(openRes.ok, true)
    assert.equal(opened.length, 1)

    // pickDirectory delegates to native directoryPicker capability
    const pickRes = await rpc('pickDirectory')
    assert.equal(pickRes.ok, true)
    assert.equal(pickRes.value.path, dataDir)

    pickerAvailable = false
    const pickUnavailable = await rpc('pickDirectory')
    assert.equal(pickUnavailable.ok, false)
    assert.equal(pickUnavailable.error.code, 'PICKER_UNAVAILABLE')

    // updateRecipeGroup updates YAML group in place while preserving comments
    const grpRes = await rpc('updateRecipeGroup', {
      recipeId: 'sample-monthly-report',
      group: '月度报表',
    })
    assert.equal(grpRes.ok, true)
    assert.equal(grpRes.value.recipes[0].group, '月度报表')
    const rawYaml = await fs.readFile(created.value.created.recipePath, 'utf8')
    assert.ok(rawYaml.includes('# 100% 脱敏'))
    assert.ok(rawYaml.includes("group: '月度报表'"))

    // Cumulative Dry Run on the upgraded 2-stage sample recipe must succeed with fromVirtual: true on step 2
    const sampleDry = await rpc('dryRun', {
      recipeId: 'sample-monthly-report',
      inputs: { target_date: '2026-12-31', env: 'staging' },
    })
    assert.equal(sampleDry.ok, true)
    assert.equal(sampleDry.value.ok, true)
    assert.equal(sampleDry.value.steps[1].fromVirtual, true)

    // deleteRecipe deletes the recipe file under strict sandboxPolicy
    const delRes = await rpc('deleteRecipe', { recipeId: 'sample-monthly-report' })
    assert.equal(delRes.ok, true)
    assert.equal(delRes.value.recipes.length, 0)
    await assert.rejects(() => fs.access(created.value.created.recipePath))

    const delMissing = await rpc('deleteRecipe', { recipeId: 'sample-monthly-report' })
    assert.equal(delMissing.ok, false)
    assert.equal(delMissing.error.code, 'RECIPE_NOT_FOUND')

    // Connect NDJSON event stream, verify ready frame, then dispose cleanly
    const evCtrl = new AbortController()
    const evRes = await routes.get(EVENTS_PATH).fetch(
      new Request(`http://localhost${EVENTS_PATH}`, { method: 'GET', signal: evCtrl.signal }),
    )
    const reader = evRes.body.pipeThrough(new TextDecoderStream()).getReader()
    const first = await reader.read()
    assert.ok(first.value.includes('"type":"ready"'))

    // Clean disposal closes routes, watchers, and streams
    evCtrl.abort()
    await svc.dispose()
    for (const w of ctxFs.watchers) assert.equal(w.closed, true)
    assert.equal(routes.size, 0)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('WorkflowRunner supports staged execution, exec.capture -> confirm.inputs prefill, pause validation, and mid-run secret masking', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-stage-'))
  try {
    const pluginDir = path.join(root, 'plugin')
    const dataDir = path.join(root, 'data')
    await fs.mkdir(pluginDir, { recursive: true })

    const ctxFs = createRealCtxFs()
    const observedArgs = []
    const ctxSubprocess = createMockSubprocess((spec) => {
      observedArgs.push(spec.argv)
      if (spec.argv[0] === 'stage1.exe') {
        return {
          stdoutChunks: [Buffer.from('BATCH=B-20261231\n', 'utf8')],
          done: Promise.resolve({ exitCode: 0, signal: null }),
        }
      }
      return {
        stdoutChunks: [Buffer.from(`using ${spec.argv.join(' ')}\n`, 'utf8')],
        done: Promise.resolve({ exitCode: 0, signal: null }),
      }
    })

    const storage = new StorageManager({
      ctxFs,
      pluginRootDir: pluginDir,
      settingsFilePath: path.join(root, 'settings.json'),
      defaultDataDir: dataDir,
    })
    await storage.load()

    const runner = new WorkflowRunner({ ctxFs, ctxSubprocess, storage })
    const recipe = {
      id: 'two-stage',
      name: 'Two Stage',
      stages: [
        { id: 'prep', name: 'Prepare', description: '' },
        { id: 'import', name: 'Import', description: '' },
      ],
      inputs: [
        { key: 'target_date', label: 'Date', type: 'date', stage: 'prep', default: '2026-12-31', required: true },
        { key: 'db_env', label: 'DB Env', type: 'text', stage: 'import', required: true },
      ],
      steps: [
        {
          id: 's1',
          name: 'Export',
          type: 'exec',
          stage: 'prep',
          command: 'stage1.exe',
          cwd: root,
          capture: { batch_id: 'BATCH=([A-Za-z0-9-]+)' },
        },
        {
          id: 'ask',
          name: 'Confirm Stage 2',
          type: 'confirm',
          stage: 'import',
          message: 'Review batch {{steps.s1.batch_id}}',
          inputs: [
            { key: 'batch_id', label: 'Batch ID', type: 'text', default: '{{steps.s1.batch_id}}', required: true },
            { key: 'mid_secret', label: 'Token', type: 'secret', secret: true, required: true },
          ],
        },
        {
          id: 's2',
          name: 'Import',
          type: 'exec',
          stage: 'import',
          command: 'stage2.exe',
          args: ['--batch={{batch_id}}', '--db={{db_env}}', '--tok={{mid_secret}}'],
          cwd: root,
        },
      ],
    }

    // 1. Running ONLY stage "prep" succeeds even though stage "import"'s required input "db_env" is empty!
    const rOnly = await runner.startRun({ recipe, inputs: { target_date: '2026-12-31' }, onlyStageId: 'prep' })
    const doneOnly = await runner.waitForRun(rOnly.runId)
    assert.equal(doneOnly.status, 'succeeded')
    assert.equal(doneOnly.steps[0].outputs.batch_id, 'B-20261231')
    assert.equal(doneOnly.steps[1].status, 'skipped')
    assert.equal(doneOnly.steps[2].status, 'skipped')

    // 2. Full run captures batch_id, pre-fills confirm.inputs, rejects missing confirm input while staying paused,
    //    then merges valid confirm inputs (including mid_secret) and masks it in logs/state/history.
    const rFull = await runner.startRun({ recipe, inputs: { target_date: '2026-12-31', db_env: 'prod' } })
    let snap = rFull
    for (let i = 0; i < 40; i++) {
      snap = runner.getRunSnapshot(rFull.runId)
      if (snap.status === 'waiting_confirm') break
      await new Promise((r) => setTimeout(r, 15))
    }
    assert.equal(snap.status, 'waiting_confirm')
    assert.equal(snap.activeConfirm.defaultValues.batch_id, 'B-20261231')
    assert.equal(snap.activeConfirm.message, 'Review batch B-20261231')

    // Missing required mid_secret MUST reject and keep run paused
    await assert.rejects(() => runner.confirmStep(rFull.runId, 'continue', { batch_id: 'B-OVERRIDE', mid_secret: '' }))
    assert.equal(runner.getRunSnapshot(rFull.runId).status, 'waiting_confirm')

    // Valid mid-run inputs resume and pass into stage 2
    await runner.confirmStep(rFull.runId, 'continue', { batch_id: 'B-OVERRIDE', mid_secret: 'MID-STAGE-SECRET-77' })
    const doneFull = await runner.waitForRun(rFull.runId)
    assert.equal(doneFull.status, 'succeeded')
    const s2Argv = observedArgs[observedArgs.length - 1]
    assert.ok(s2Argv.includes('--batch=B-OVERRIDE'))
    assert.ok(s2Argv.includes('--tok=MID-STAGE-SECRET-77'))

    const s2Logs = doneFull.steps[2].logs.map((l) => l.text).join('\n')
    assert.equal(s2Logs.includes('MID-STAGE-SECRET-77'), false)
    assert.ok(s2Logs.includes('--tok=***'))

    const stateRaw = await fs.readFile(storage.getPaths().stateFile, 'utf8')
    assert.equal(stateRaw.includes('MID-STAGE-SECRET-77'), false)
    const histRaw = await fs.readFile(storage.historyFilePath('two-stage'), 'utf8')
    assert.equal(histRaw.includes('MID-STAGE-SECRET-77'), false)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('WorkflowRunner resolves optional outputs (dir + wildcard newest file + step vars) and exposes lastOutputsByRecipe', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-out-'))
  try {
    const pluginDir = path.join(root, 'plugin')
    const dataDir = path.join(root, 'data')
    const outDir = path.join(root, 'artifacts')
    await fs.mkdir(pluginDir, { recursive: true })
    await fs.mkdir(outDir, { recursive: true })
    const oldCsv = path.join(outDir, 'report_old.csv')
    const newCsv = path.join(outDir, 'report_202612.csv')
    await fs.writeFile(oldCsv, 'old', 'utf8')
    await fs.writeFile(newCsv, 'new', 'utf8')
    await fs.utimes(oldCsv, new Date('2026-01-01'), new Date('2026-01-01'))
    await fs.utimes(newCsv, new Date('2026-12-31'), new Date('2026-12-31'))

    const ctxFs = createRealCtxFs()
    const ctxSubprocess = createMockSubprocess(() => ({ done: Promise.resolve({ exitCode: 0, signal: null }) }))
    const storage = new StorageManager({
      ctxFs,
      pluginRootDir: pluginDir,
      settingsFilePath: path.join(root, 'settings.json'),
      defaultDataDir: dataDir,
    })
    await storage.load()

    const runner = new WorkflowRunner({ ctxFs, ctxSubprocess, storage })
    const recipe = {
      id: 'export-job',
      name: 'Export Job',
      inputs: [{ key: 'ym', type: 'month', default: '2026-12' }],
      outputs: [
        { label: '产出物目录', path: outDir, kind: 'dir' },
        { label: '最新 CSV', path: path.join(outDir, 'report_*.csv'), kind: 'file' },
        { label: '不存在的文件', path: path.join(outDir, 'missing-{{ym:YYYYMM}}.csv'), kind: 'file' },
      ],
      steps: [{ id: 'ok', name: 'Noop', type: 'exec', command: 'echo.exe', cwd: root }],
    }

    const dry = await dryRunRecipe({ ctxFs, recipe, inputs: { ym: '2026-12' } })
    assert.equal(dry.outputs.length, 3)
    assert.equal(dry.outputs[2].path, path.join(outDir, 'missing-202612.csv'))

    const started = await runner.startRun({ recipe, inputs: { ym: '2026-12' } })
    const done = await runner.waitForRun(started.runId)
    assert.equal(done.status, 'succeeded')
    assert.equal(done.outputs.length, 3)
    assert.equal(done.outputs[0].exists, true)
    assert.equal(done.outputs[0].kind, 'dir')
    assert.equal(done.outputs[1].exists, true)
    assert.equal(done.outputs[1].path, path.resolve(newCsv))
    assert.equal(done.outputs[2].exists, false)

    const lastMap = await storage.loadLastOutputsByRecipe([recipe])
    assert.equal(lastMap['export-job'].length, 3)
    assert.equal(lastMap['export-job'][1].path, path.resolve(newCsv))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('skipping a confirm step with inputs auto-applies defaults in both dryRunRecipe and WorkflowRunner', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-skip-confirm-'))
  try {
    const pluginDir = path.join(root, 'plugin')
    const dataDir = path.join(root, 'data')
    await fs.mkdir(pluginDir, { recursive: true })

    const ctxFs = createRealCtxFs()
    const observedArgs = []
    const ctxSubprocess = createMockSubprocess((spec) => {
      observedArgs.push(spec.argv)
      if (spec.argv[0] === 'stage1.exe') {
        return {
          stdoutChunks: [Buffer.from('BATCH=B-SKIP-99\n', 'utf8')],
          done: Promise.resolve({ exitCode: 0, signal: null }),
        }
      }
      return {
        stdoutChunks: [Buffer.from(`stage2 ok ${spec.argv.join(' ')}\n`, 'utf8')],
        done: Promise.resolve({ exitCode: 0, signal: null }),
      }
    })

    const storage = new StorageManager({
      ctxFs,
      pluginRootDir: pluginDir,
      settingsFilePath: path.join(root, 'settings.json'),
      defaultDataDir: dataDir,
    })
    await storage.load()

    const runner = new WorkflowRunner({ ctxFs, ctxSubprocess, storage })
    const recipe = {
      id: 'skip-confirm-recipe',
      name: 'Skip Confirm Recipe',
      inputs: [{ key: 'target_date', label: 'Date', type: 'date', default: '2026-12-31', required: true }],
      steps: [
        {
          id: 's1',
          name: 'Export',
          type: 'exec',
          command: 'stage1.exe',
          cwd: root,
          capture: { batch_id: 'BATCH=([A-Za-z0-9-]+)' },
        },
        {
          id: 'manual-check',
          name: 'Manual Check',
          type: 'confirm',
          message: 'Review {{steps.s1.batch_id}}',
          inputs: [
            { key: 'batch_id', label: 'Batch ID', type: 'text', default: '{{steps.s1.batch_id}}', required: true },
            { key: 'operator_note', label: 'Note', type: 'text', default: 'ok' },
          ],
        },
        {
          id: 's2',
          name: 'Import',
          type: 'exec',
          command: 'stage2.exe',
          args: ['--batch={{batch_id}}', '--note={{operator_note}}'],
          cwd: root,
        },
      ],
    }

    // 1. Dry Run with confirm step skipped must succeed and expand downstream references
    const dry = await dryRunRecipe({
      ctxFs,
      recipe,
      inputs: { target_date: '2026-12-31' },
      skippedStepIds: ['manual-check'],
    })
    assert.equal(dry.ok, true)
    assert.equal(dry.steps[1].skipped, true)
    assert.deepEqual(dry.steps[2].args, ['--batch=<capture:s1.batch_id>', '--note=ok'])

    // 2. Real run with confirm step skipped must NOT pause, must apply defaults, and must succeed
    const started = await runner.startRun({
      recipe,
      inputs: { target_date: '2026-12-31' },
      skippedStepIds: ['manual-check'],
    })
    const finished = await runner.waitForRun(started.runId)
    assert.equal(finished.status, 'succeeded')
    assert.equal(finished.steps[1].status, 'skipped')
    assert.equal(finished.steps[2].status, 'succeeded')

    const s2Argv = observedArgs[observedArgs.length - 1]
    assert.ok(s2Argv.includes('--batch=B-SKIP-99'))
    assert.ok(s2Argv.includes('--note=ok'))

    const confirmLogs = finished.steps[1].logs.map((l) => l.text).join('\n')
    assert.ok(confirmLogs.includes('batch_id=B-SKIP-99'))
    assert.ok(confirmLogs.includes('operator_note=ok'))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('sample workflow reads temporarily patched XML, exports real CSV and receipt artifacts, and restores XML bytes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-sample-e2e-'))
  try {
    const pluginDir = path.join(root, 'plugin')
    const dataDir = path.join(root, 'data')
    await fs.mkdir(pluginDir, { recursive: true })

    const ctxFs = createRealCtxFs()
    const storage = new StorageManager({
      ctxFs,
      pluginRootDir: pluginDir,
      settingsFilePath: path.join(root, 'settings.json'),
      defaultDataDir: dataDir,
    })
    await storage.load()

    const { sampleTargetPath } = await storage.writeSampleRecipe()
    const { recipes, parseErrors } = await storage.loadRecipes()
    assert.deepEqual(parseErrors, [])
    assert.equal(recipes.length, 1)
    const sampleRecipe = recipes[0]
    const originalXmlHash = sha256Hex(await fs.readFile(sampleTargetPath))

    const resolveEnvArgs = []
    const ctxSubprocess = {
      async resolveExecutable(cmd, env) {
        resolveEnvArgs.push({ cmd, env })
        return cmd
      },
      spawn(spec) {
        const child = nodeSpawn(spec.argv[0], spec.argv.slice(1), {
          cwd: spec.cwd,
          env: spec.env ? { ...process.env, ...spec.env } : process.env,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        })
        const done = new Promise((resolve) => {
          child.once('error', () => resolve({ exitCode: 1, signal: null }))
          child.once('close', (code, signal) => resolve({ exitCode: code ?? 0, signal }))
        })
        return {
          stdin: undefined,
          stdout: child.stdout,
          stderr: child.stderr,
          done,
          terminate: () => { child.kill() },
          waitForExit: async () => {
            await done
            return true
          },
        }
      },
    }

    const runner = new WorkflowRunner({ ctxFs, ctxSubprocess, storage })
    const started = await runner.startRun({
      recipe: sampleRecipe,
      inputs: { target_date: '2026-12-23', env: 'staging' },
      skippedStepIds: ['manual-check'],
    })
    const done = await runner.waitForRun(started.runId)
    assert.equal(done.status, 'succeeded', JSON.stringify(done.error ?? done.steps.map((s) => ({ id: s.id, status: s.status, error: s.error }))))

    // Partial env without PATH must NOT shadow host PATH during resolveExecutable
    assert.ok(resolveEnvArgs.length >= 2)
    for (const call of resolveEnvArgs) {
      assert.equal(call.env, undefined)
    }

    // Original sample-config.xml must be restored byte-for-byte
    assert.equal(sha256Hex(await fs.readFile(sampleTargetPath)), originalXmlHash)
    const restoredXml = await fs.readFile(sampleTargetPath, 'utf8')
    assert.ok(restoredXml.includes('<reportDate>2026-01-01</reportDate>'))
    assert.ok(restoredXml.includes('<compactTag>20260101</compactTag>'))

    // Outputs must contain exports dir, CSV, and stage-2 receipt — all existing on disk
    const exportsDir = path.join(path.dirname(sampleTargetPath), 'exports')
    const csvPath = path.join(exportsDir, 'report-20261223.csv')
    const receiptPath = path.join(exportsDir, 'import-20261223.txt')
    assert.equal(done.outputs.length, 3)
    assert.equal(done.outputs.every((o) => o.exists === true), true)
    assert.deepEqual(done.outputs.map((o) => path.resolve(o.path)), [
      path.resolve(exportsDir),
      path.resolve(csvPath),
      path.resolve(receiptPath),
    ])

    // CSV must prove it read the temporarily PATCHED XML values
    const csvContent = await fs.readFile(csvPath, 'utf8')
    assert.ok(csvContent.includes('2026-12-23,20261223,staging,B-20261223'), `Unexpected CSV content: ${csvContent}`)

    // Receipt must prove stage 2 used the captured batch_id and confirm default operator_note
    const receiptContent = await fs.readFile(receiptPath, 'utf8')
    assert.ok(receiptContent.includes('report_date=2026-12-23'))
    assert.ok(receiptContent.includes('batch_id=B-20261223'))
    assert.ok(receiptContent.includes('operator_note=ok'))
    assert.ok(receiptContent.includes('status=IMPORTED'))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('delete/recreate same id and reset sample completely purge history, state, cached runs, and enforce RUN_BUSY guards', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dtk-lifecycle-'))
  try {
    const pluginDir = path.join(root, 'plugin')
    const dataDir = path.join(root, 'external')
    await fs.mkdir(pluginDir, { recursive: true })

    const routes = new Map()
    const ctxFs = createRealCtxFs()
    const ctxSubprocess = createMockSubprocess(() => ({
      stdoutChunks: [Buffer.from('BATCH=B-LIFE-1\n', 'utf8')],
      done: Promise.resolve({ exitCode: 0, signal: null }),
    }))
    const mockCtx = {
      fs: ctxFs,
      subprocess: ctxSubprocess,
      connection: {
        fetch: {
          register(route) {
            routes.set(route.path, route)
            return () => { routes.delete(route.path) }
          },
        },
      },
      get() { return undefined },
      effect(fn) { return fn() },
    }

    const svc = installTaskkitHost(ctxOr(mockCtx), {
      pluginRootDir: pluginDir,
      settingsFilePath: path.join(root, 'settings.json'),
      defaultDataDir: dataDir,
    })

    const rpc = async (method, params = {}) => {
      const req = new Request(`http://localhost${RPC_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, params }),
      })
      const res = await routes.get(RPC_PATH).fetch(req)
      return res.json()
    }

    // Subscribe to events to verify recipe:purged frames
    const evCtrl = new AbortController()
    const evRes = await routes.get(EVENTS_PATH).fetch(
      new Request(`http://localhost${EVENTS_PATH}`, { method: 'GET', signal: evCtrl.signal }),
    )
    const reader = evRes.body.pipeThrough(new TextDecoderStream()).getReader()
    const events = []
    let evBuf = ''
    const pumpEvents = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          evBuf += value
          let idx = evBuf.indexOf('\n')
          while (idx >= 0) {
            const line = evBuf.slice(0, idx).trim()
            evBuf = evBuf.slice(idx + 1)
            if (line) events.push(JSON.parse(line))
            idx = evBuf.indexOf('\n')
          }
        }
      } catch {
        // aborted on cleanup
      }
    })()

    // 1. Create sample, run to completion (skip confirm), verify history/state/outputs exist
    const c1 = await rpc('createSampleRecipe')
    assert.equal(c1.ok, true)
    const sampleXmlPath = c1.value.created.sampleTargetPath
    const run1 = await rpc('startRun', {
      recipeId: 'sample-monthly-report',
      inputs: { target_date: '2026-12-23', env: 'staging' },
      skippedStepIds: ['manual-check'],
    })
    assert.equal(run1.ok, true)
    // Wait until finished (verify-output may fail because mock subprocess didn't create receipt, which still writes history + state)
    let snap1 = null
    for (let i = 0; i < 40; i++) {
      const s = await rpc('getRunSnapshot', { runId: run1.value.runId })
      snap1 = s.value
      if (snap1 && snap1.status !== 'running' && snap1.status !== 'waiting_confirm') break
      await new Promise((r) => setTimeout(r, 15))
    }
    assert.ok(snap1 && snap1.finishedAt)
    const histBefore = await rpc('listHistory', { recipeId: 'sample-monthly-report' })
    assert.equal(histBefore.ok, true)
    assert.equal(histBefore.value.length, 1)

    // 2. Delete sample -> history file, saved state, and cached run snapshot must ALL be purged
    const delRes = await rpc('deleteRecipe', { recipeId: 'sample-monthly-report' })
    assert.equal(delRes.ok, true)
    const snapAfterDel = await rpc('getRunSnapshot', { runId: run1.value.runId })
    assert.equal(snapAfterDel.value, null)
    const bootAfterDel = await rpc('bootstrap')
    assert.equal(bootAfterDel.value.state.inputsByRecipe['sample-monthly-report'], undefined)
    assert.equal(events.some((e) => e.type === 'recipe:purged' && e.recipeId === 'sample-monthly-report' && e.reason === 'deleted'), true)

    // 3. Recreate same recipe id -> must start completely clean (no stale history/success/outputs)
    const c2 = await rpc('createSampleRecipe')
    assert.equal(c2.ok, true)
    assert.equal(c2.value.lastSuccessByRecipe['sample-monthly-report'], null)
    assert.deepEqual(c2.value.lastOutputsByRecipe['sample-monthly-report'], [])
    const histAfterRecreate = await rpc('listHistory', { recipeId: 'sample-monthly-report' })
    assert.deepEqual(histAfterRecreate.value, [])

    // 4. Modify sample-config.xml, run into waiting_confirm -> deleteRecipe & createSampleRecipe MUST return RUN_BUSY
    await fs.writeFile(sampleXmlPath, '<broken/>', 'utf8')
    const runWait = await rpc('startRun', {
      recipeId: 'sample-monthly-report',
      inputs: { target_date: '2026-12-23', env: 'staging' },
      skippedStepIds: ['patch-date', 'patch-compact'],
    })
    assert.equal(runWait.ok, true)
    let waitingSnap = null
    for (let i = 0; i < 40; i++) {
      const s = await rpc('getRunSnapshot', { runId: runWait.value.runId })
      waitingSnap = s.value
      if (waitingSnap && waitingSnap.status === 'waiting_confirm') break
      await new Promise((r) => setTimeout(r, 15))
    }
    assert.equal(waitingSnap.status, 'waiting_confirm')

    const busyDel = await rpc('deleteRecipe', { recipeId: 'sample-monthly-report' })
    assert.equal(busyDel.ok, false)
    assert.equal(busyDel.error.code, 'RUN_BUSY')

    const busyReset = await rpc('createSampleRecipe')
    assert.equal(busyReset.ok, false)
    assert.equal(busyReset.error.code, 'RUN_BUSY')

    // Abort, then reset sample -> sample-config.xml restored cleanly & history/state/run purged
    await rpc('abortRun', { runId: runWait.value.runId })
    const resetRes = await rpc('createSampleRecipe')
    assert.equal(resetRes.ok, true)
    const repairedXml = await fs.readFile(sampleXmlPath, 'utf8')
    assert.ok(repairedXml.includes('<reportDate>2026-01-01</reportDate>'))
    const histAfterReset = await rpc('listHistory', { recipeId: 'sample-monthly-report' })
    assert.deepEqual(histAfterReset.value, [])
    const snapAfterReset = await rpc('getRunSnapshot', { runId: runWait.value.runId })
    assert.equal(snapAfterReset.value, null)
    assert.equal(events.some((e) => e.type === 'recipe:purged' && e.recipeId === 'sample-monthly-report' && e.reason === 'reset'), true)

    evCtrl.abort()
    await pumpEvents
    await svc.dispose()
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

function ctxOr(c) {
  return c
}
