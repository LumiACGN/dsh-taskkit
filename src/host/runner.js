/**
 * Pipeline execution & Dry Run engine for all 5 atomic step types:
 * - patch_file (raw byte backup, LIFO try/finally restore, cumulative Dry Run virtual files)
 * - exec       (ctx.subprocess streaming, GBK/UTF-8 decoding, 2000-line bounded logs, capture regexes, tree cleanup)
 * - unzip      (wildcard newest match, Zip Slip defense, verify_exists, step outputs)
 * - confirm    (pause for human check with optional confirm.inputs mid-run forms & validation)
 * - file_op    (copy, move, check_exists with explicit sandboxPolicy)
 *
 * Also supports staged execution (`onlyStageId`, `startFromStageId`, `onlyStepIds`, `startFromStepId`)
 * and inter-step variable passing (`{{steps.<id>.*}}`).
 */
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { decodeAutoStreamChunk } from '../core/encoding.js'
import {
  collectSecrets,
  expandTemplate,
  redactObject,
  redactText,
  resolveDefaultWithContext,
  resolveInputValues,
} from '../core/template.js'
import { extractZipBuffer, findLatestMatchingFile } from '../core/zip.js'
import { isDangerousEnvKey, makeWritePolicy } from '../core/safety.js'
import {
  applyPatchWithBackup,
  computePatchPreview,
  restoreBackupRecord,
} from './patcher.js'

export const MAX_STEP_LOG_LINES = 2000
const MAX_FILE_COPY_BYTES = 128 * 1024 * 1024
const SUBPROCESS_GRACE_MS = 3000

function nowIso() {
  return new Date().toISOString()
}

function makeAbortError(message = 'Workflow aborted by user') {
  const err = new Error(message)
  err.name = 'AbortError'
  err.code = 'RUN_ABORTED'
  return err
}

function isAbortError(error) {
  return Boolean(error && (error.name === 'AbortError' || error.code === 'RUN_ABORTED'))
}

function collectAllSecretKeys(recipe) {
  const keys = new Set()
  for (const input of recipe?.inputs ?? []) {
    if (input.secret) keys.add(input.key)
  }
  for (const step of recipe?.steps ?? []) {
    if (step.type === 'confirm' && Array.isArray(step.inputs)) {
      for (const input of step.inputs) {
        if (input.secret) keys.add(input.key)
      }
    }
  }
  return keys
}

function maskVarsForDisplay(recipe, values) {
  /** @type {Record<string, any>} */
  const out = {}
  const secretKeys = collectAllSecretKeys(recipe)
  for (const [k, v] of Object.entries(values ?? {})) {
    if (k === 'steps') continue
    if (secretKeys.has(k)) {
      out[k] = v ? '***' : ''
    } else {
      out[k] = v
    }
  }
  return out
}

/**
 * Compute default values for a confirm step's mid-run inputs.
 * Resolves `{{steps.<id>.*}}` and dynamic date defaults against `resolvedVars`,
 * falling back to saved non-secret state when an upstream step was skipped.
 * @param {Array<object>} confirmInputs
 * @param {Record<string, any>} resolvedVars
 * @param {Record<string, any>} [savedRecipeInputs={}]
 * @param {Date} [now=new Date()]
 * @returns {Record<string, any>}
 */
function computeConfirmDefaults(confirmInputs, resolvedVars, savedRecipeInputs = {}, now = new Date()) {
  /** @type {Record<string, any>} */
  const defaults = {}
  for (const inp of confirmInputs ?? []) {
    const canRestore = !inp.secret && inp.remember !== false && Object.hasOwn(savedRecipeInputs, inp.key)
    if (inp.default !== undefined) {
      try {
        defaults[inp.key] = resolveDefaultWithContext(inp.default, resolvedVars, now)
      } catch {
        if (canRestore) {
          defaults[inp.key] = savedRecipeInputs[inp.key]
        } else if (inp.type === 'boolean') {
          defaults[inp.key] = false
        } else if (!inp.required) {
          defaults[inp.key] = ''
        }
      }
    } else if (canRestore) {
      defaults[inp.key] = savedRecipeInputs[inp.key]
    } else if (inp.type === 'boolean') {
      defaults[inp.key] = false
    } else if (!inp.required) {
      defaults[inp.key] = ''
    }
  }
  return defaults
}

/**
 * Compute per-step skip state and the active Stage set for a run/dry-run.
 * @param {object} recipe
 * @param {{
 *   skippedStepIds?: string[],
 *   startFromStepId?: string,
 *   onlyStageId?: string,
 *   startFromStageId?: string,
 *   onlyStepIds?: string[],
 * }} scope
 */
function buildStepList(recipe, scope = {}) {
  const steps = recipe.steps ?? []
  const skippedSet = new Set(scope.skippedStepIds ?? [])
  const onlyStepSet = Array.isArray(scope.onlyStepIds) && scope.onlyStepIds.length > 0
    ? new Set(scope.onlyStepIds)
    : null

  let startIndex = 0
  if (scope.startFromStageId) {
    const idx = steps.findIndex((s) => s.stage === scope.startFromStageId)
    if (idx >= 0) startIndex = idx
  }
  if (scope.startFromStepId) {
    const idx = steps.findIndex((s) => s.id === scope.startFromStepId)
    if (idx >= 0) startIndex = idx
  }

  const plan = steps.map((step, index) => {
    let skipped = index < startIndex || skippedSet.has(step.id)
    if (scope.onlyStageId && step.stage !== scope.onlyStageId) skipped = true
    if (onlyStepSet && !onlyStepSet.has(step.id)) skipped = true
    return { step, index, skipped }
  })

  const activeStages = new Set()
  for (const item of plan) {
    if (!item.skipped && item.step.stage) {
      activeStages.add(item.step.stage)
    }
  }

  return { plan, activeStages }
}

/**
 * Quote one argument for Windows cmd.exe when shell: true is explicitly requested.
 * Rejects control characters and escapes quotes and percent expansion.
 * @param {string} arg
 * @returns {string}
 */
function quoteCmdArg(arg) {
  const s = String(arg)
  if (/[\r\n\0]/.test(s)) {
    throw Object.assign(new Error('Command argument contains forbidden control character'), { code: 'BAD_ARGUMENT' })
  }
  if (s.length > 0 && /^[A-Za-z0-9_./:=+-]+$/.test(s)) return s
  return `"${s.replace(/%/g, '%%').replace(/"/g, '""')}"`
}

/**
 * Quote one argument safely for POSIX sh when shell: true is explicitly requested.
 * @param {string} arg
 * @returns {string}
 */
function quotePosixArg(arg) {
  const s = String(arg)
  if (s.includes('\0')) {
    throw Object.assign(new Error('Command argument contains NUL byte'), { code: 'BAD_ARGUMENT' })
  }
  if (s.length > 0 && /^[A-Za-z0-9_./:=+-]+$/.test(s)) return s
  return `'${s.replace(/'/g, "'\\''")}'`
}

/**
 * Compute a full Dry Run preview without modifying any files or spawning commands.
 * Consecutive `patch_file` steps targeting the same file stack cumulatively in memory.
 */
export async function dryRunRecipe({
  ctxFs,
  recipe,
  inputs = {},
  skippedStepIds = [],
  startFromStepId,
  onlyStageId,
  startFromStageId,
  onlyStepIds,
  defaultEncoding = 'auto',
  now = new Date(),
}) {
  const { plan, activeStages } = buildStepList(recipe, {
    skippedStepIds,
    startFromStepId,
    onlyStageId,
    startFromStageId,
    onlyStepIds,
  })

  const resolved = resolveInputValues(recipe, inputs, now, true, activeStages)
  resolved.steps = {}
  const secrets = collectSecrets(recipe, resolved)
  const maskedVars = maskVarsForDisplay(recipe, resolved)
  /** @type {Map<string, Uint8Array>} */
  const virtualFiles = new Map()

  const blockingErrors = []
  const stepPreviews = []

  for (const { step, skipped } of plan) {
    if (skipped) {
      if (step.type === 'confirm' && Array.isArray(step.inputs) && step.inputs.length > 0) {
        const defaults = computeConfirmDefaults(step.inputs, resolved, {}, now)
        for (const inp of step.inputs) {
          if (!Object.hasOwn(resolved, inp.key) && Object.hasOwn(defaults, inp.key)) {
            resolved[inp.key] = inp.secret ? '' : defaults[inp.key]
          }
        }
      }
      stepPreviews.push({
        id: step.id,
        name: step.name,
        type: step.type,
        stage: step.stage || null,
        skipped: true,
        ok: true,
      })
      continue
    }

    try {
      if (step.type === 'patch_file') {
        const preview = await computePatchPreview(ctxFs, step, resolved, undefined, virtualFiles)
        virtualFiles.set(preview.targetKey, preview.patchedBytes)
        resolved.steps[step.id] = {
          file: preview.filePath,
          match_count: preview.matchCount,
        }
        const redactedHunks = preview.diff.hunks.map((hunk) => ({
          ...hunk,
          lines: hunk.lines.map((line) => ({
            ...line,
            text: redactText(line.text, secrets),
          })),
        }))
        stepPreviews.push({
          id: step.id,
          name: step.name,
          type: step.type,
          stage: step.stage || null,
          skipped: false,
          ok: true,
          filePath: redactText(preview.filePath, secrets),
          encoding: preview.encoding,
          lineEnding: preview.lineEnding,
          hasBom: preview.hasBom,
          matchCount: preview.matchCount,
          expectedMatches: preview.expectedMatches,
          restoreAfter: preview.restoreAfter,
          fromVirtual: preview.fromVirtual,
          diff: {
            changed: preview.diff.changed,
            added: preview.diff.added,
            removed: preview.diff.removed,
            hunks: redactedHunks,
          },
        })
      } else if (step.type === 'exec') {
        const command = redactText(expandTemplate(step.command, resolved), secrets)
        const args = (step.args ?? []).map((a) => redactText(expandTemplate(a, resolved), secrets))
        const cwdRaw = step.cwd ?? recipe.workdir ?? process.cwd()
        const cwd = redactText(expandTemplate(cwdRaw, resolved), secrets)
        const env = {}
        for (const [k, v] of Object.entries(step.env ?? {})) {
          env[k] = redactText(expandTemplate(v, resolved), secrets)
        }
        const captureKeys = Object.keys(step.capture ?? {})
        const stepOut = { exit_code: 0 }
        for (const ck of captureKeys) {
          stepOut[ck] = `<capture:${step.id}.${ck}>`
        }
        resolved.steps[step.id] = stepOut
        stepPreviews.push({
          id: step.id,
          name: step.name,
          type: step.type,
          stage: step.stage || null,
          skipped: false,
          ok: true,
          command,
          args,
          shell: step.shell,
          cwd,
          env,
          timeoutMs: step.timeout_ms,
          encoding: step.encoding ?? defaultEncoding,
          captureKeys,
        })
      } else if (step.type === 'unzip') {
        const src = expandTemplate(step.src, resolved)
        const dest = expandTemplate(step.dest, resolved)
        const verifyExists = (step.verify_exists ?? []).map((p) => redactText(expandTemplate(p, resolved), secrets))
        let matchedFile = null
        let matchWarning = null
    try {
          const found = await findLatestMatchingFile(src)
          matchedFile = redactText(found.matchedPath, secrets)
          resolved.steps[step.id] = {
            matched_file: found.matchedPath,
            matched_name: path.basename(found.matchedPath),
            dest,
            extracted_count: 0,
          }
        } catch (err) {
          matchWarning = redactText(err instanceof Error ? err.message : String(err), secrets)
          resolved.steps[step.id] = {
            matched_file: src,
            matched_name: path.basename(src),
            dest,
            extracted_count: 0,
          }
        }
        stepPreviews.push({
          id: step.id,
          name: step.name,
          type: step.type,
          stage: step.stage || null,
          skipped: false,
          ok: true,
          src: redactText(src, secrets),
          dest: redactText(dest, secrets),
          matchedFile,
          matchWarning,
          verifyExists,
          filenameEncoding: step.filename_encoding ?? 'auto',
          overwrite: step.overwrite !== false,
        })
      } else if (step.type === 'confirm') {
        const message = redactText(expandTemplate(step.message, resolved), secrets)
        const openPath = step.open_path ? redactText(expandTemplate(step.open_path, resolved), secrets) : null
        const confirmInputs = (step.inputs ?? []).map((inp) => {
          const defVal = inp.default !== undefined ? resolveDefaultWithContext(inp.default, resolved, now) : ''
          if (!Object.hasOwn(resolved, inp.key)) {
            resolved[inp.key] = inp.secret ? '' : (defVal || `<input:${inp.key}>`)
          }
          return {
            key: inp.key,
            label: inp.label,
            type: inp.type,
            secret: inp.secret,
            required: inp.required,
            defaultPreview: inp.secret ? (defVal ? '***' : '') : redactText(String(defVal ?? ''), secrets),
          }
        })
        stepPreviews.push({
          id: step.id,
          name: step.name,
          type: step.type,
          stage: step.stage || null,
          skipped: false,
          ok: true,
          message,
          openPath,
          confirmInputs,
        })
      } else if (step.type === 'file_op') {
        const src = redactText(expandTemplate(step.src, resolved), secrets)
        const dest = step.dest ? redactText(expandTemplate(step.dest, resolved), secrets) : null
        resolved.steps[step.id] = { src: expandTemplate(step.src, resolved), dest: step.dest ? expandTemplate(step.dest, resolved) : '' }
        stepPreviews.push({
          id: step.id,
          name: step.name,
          type: step.type,
          stage: step.stage || null,
          skipped: false,
          ok: true,
          op: step.op,
          src,
          dest,
          overwrite: step.overwrite !== false,
        })
      }
    } catch (error) {
      const message = redactText(error instanceof Error ? error.message : String(error), secrets)
      blockingErrors.push({ stepId: step.id, stepName: step.name, message })
      stepPreviews.push({
        id: step.id,
        name: step.name,
        type: step.type,
        stage: step.stage || null,
        skipped: false,
        ok: false,
        error: message,
      })
    }
  }

  return {
    ok: blockingErrors.length === 0,
    blockingErrors,
    resolvedVars: maskedVars,
    outputs: (recipe.outputs ?? []).map((entry) => {
      try {
        const expanded = expandTemplate(entry.path, resolved)
        return {
          label: entry.label,
          path: redactText(expanded, secrets),
          kind: entry.kind,
          stage: entry.stage || null,
        }
      } catch {
        return {
          label: entry.label,
          path: redactText(entry.path, secrets),
          kind: entry.kind,
          stage: entry.stage || null,
          unresolved: true,
        }
      }
    }),
    scope: {
      onlyStageId: onlyStageId || null,
      startFromStageId: startFromStageId || null,
      startFromStepId: startFromStepId || null,
      activeCount: plan.filter((p) => !p.skipped).length,
      skippedCount: plan.filter((p) => p.skipped).length,
    },
    steps: stepPreviews,
  }
}

/**
 * Create a line-buffered byte decoder for streaming subprocess stdout/stderr.
 * Never splits multi-byte UTF-8 or GBK characters across chunks.
 */
function createByteLineSplitter(encoding, onLine) {
  /** @type {Buffer[]} */
  let pending = []

  const flushLine = () => {
    const combined = pending.length === 0 ? Buffer.alloc(0) : Buffer.concat(pending)
    pending = []
    let end = combined.length
    if (end > 0 && combined[end - 1] === 0x0d) end -= 1
    if (end === 0) {
      onLine('')
      return
    }
    const text = decodeAutoStreamChunk(combined.subarray(0, end), encoding)
    onLine(text)
  }

  return {
    push(chunk) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      let start = 0
      while (start < buf.length) {
        const nl = buf.indexOf(0x0a, start)
        if (nl === -1) {
          pending.push(buf.subarray(start))
          break
        }
        if (nl > start) {
          pending.push(buf.subarray(start, nl))
        }
        flushLine()
        start = nl + 1
      }
    },
    end() {
      if (pending.length > 0) {
        flushLine()
      }
    },
  }
}

async function resolveRecipeOutputs(ctxFs, recipe, resolvedVars, secrets, activeStages, signal) {
  const defs = recipe?.outputs ?? []
  if (defs.length === 0) return []
  const results = []
  for (const entry of defs) {
    if (entry.stage && activeStages && activeStages.size > 0 && !activeStages.has(entry.stage)) {
      continue
    }
    let expanded
    try {
      expanded = expandTemplate(entry.path, resolvedVars)
    } catch {
      continue
    }
    let targetPath = expanded
    let exists = false
    let kind = entry.kind === 'dir' ? 'dir' : (entry.kind === 'file' ? 'file' : 'file')
    let size = null

    if (/[*?]/.test(path.basename(expanded))) {
      try {
        const found = await findLatestMatchingFile(expanded)
        targetPath = found.matchedPath
        exists = true
        kind = 'file'
        const stTarget = await ctxFs.resolve(targetPath, { signal })
        const st = await ctxFs.stat(stTarget, signal)
        if (st) size = st.size ?? null
      } catch {
        exists = false
        kind = 'file'
      }
    } else {
      try {
        const stTarget = await ctxFs.resolve(expanded, { signal })
        const st = await ctxFs.stat(stTarget, signal)
        if (st) {
          exists = true
          kind = st.type === 'directory' ? 'dir' : 'file'
          size = st.size ?? null
          if (typeof ctxFs.processPath === 'function') {
            targetPath = ctxFs.processPath(stTarget)
          }
        }
      } catch {
        exists = false
      }
    }

    results.push({
      label: entry.label,
      path: redactText(targetPath, secrets),
      kind,
      exists,
      size,
    })
  }
  return results
}

export class WorkflowRunner {
  /**
   * @param {{
   *   ctxFs: any,
   *   ctxSubprocess: any,
   *   storage: import('./storage.js').StorageManager,
   *   emit?: (event: object) => void,
   *   maxStepLogLines?: number,
   * }} options
   */
  constructor({ ctxFs, ctxSubprocess, storage, emit, maxStepLogLines = MAX_STEP_LOG_LINES }) {
    this.ctxFs = ctxFs
    this.ctxSubprocess = ctxSubprocess
    this.storage = storage
    this.emit = typeof emit === 'function' ? emit : () => {}
    this.maxStepLogLines = maxStepLogLines
    /** @type {Map<string, object>} */
    this.runs = new Map()
    /** @type {Map<string, { controller: AbortController, completion: Promise<void>, confirmResolver: ((decision: 'continue' | 'abort') => void) | null, live: object }>} */
    this.active = new Map()
    /** @type {Map<string, string>} recipeId -> runId */
    this.activeByRecipe = new Map()
  }

  _appendLog(run, stepState, stream, rawText, secrets) {
    const text = redactText(String(rawText ?? ''), secrets)
    const entry = { ts: nowIso(), stream, text }
    stepState.logs.push(entry)
    if (stepState.logs.length > this.maxStepLogLines) {
      const overflow = stepState.logs.length - this.maxStepLogLines
      stepState.logs.splice(0, overflow)
      stepState.truncatedLines += overflow
    }
    this.emit({
      type: 'step:log',
      runId: run.runId,
      recipeId: run.recipeId,
      stepId: stepState.id,
      entry,
      truncatedLines: stepState.truncatedLines,
    })
  }

  _snapshot(run) {
    return {
      runId: run.runId,
      recipeId: run.recipeId,
      recipeName: run.recipeName,
      status: run.status,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      durationMs: run.durationMs,
      inputs: run.maskedInputs,
      error: run.error,
      failedStepId: run.failedStepId,
      restoredFiles: [...run.restoredFiles],
      restoreErrors: [...run.restoreErrors],
      outputs: Array.isArray(run.outputs) ? run.outputs.map((o) => ({ ...o })) : [],
      activeConfirm: run.activeConfirm ? { ...run.activeConfirm } : null,
      steps: run.steps.map((s) => ({
        id: s.id,
        name: s.name,
        type: s.type,
        stage: s.stage || null,
        status: s.status,
        startedAt: s.startedAt,
        finishedAt: s.finishedAt,
        durationMs: s.durationMs,
        exitCode: s.exitCode,
        error: s.error,
        truncatedLines: s.truncatedLines,
        outputs: s.outputs ? { ...s.outputs } : null,
        logs: [...s.logs],
      })),
    }
  }

  _emitRunUpdate(run) {
    this.emit({ type: 'run:update', run: this._snapshot(run) })
  }

  _emitStepUpdate(run, stepState) {
    this.emit({
      type: 'step:update',
      runId: run.runId,
      recipeId: run.recipeId,
      step: {
        id: stepState.id,
        name: stepState.name,
        type: stepState.type,
        stage: stepState.stage || null,
        status: stepState.status,
        startedAt: stepState.startedAt,
        finishedAt: stepState.finishedAt,
        durationMs: stepState.durationMs,
        exitCode: stepState.exitCode,
        error: stepState.error,
        truncatedLines: stepState.truncatedLines,
        outputs: stepState.outputs ? { ...stepState.outputs } : null,
      },
    })
  }

  getRunSnapshot(runId) {
    const run = this.runs.get(runId)
    return run ? this._snapshot(run) : null
  }

  listActiveRuns() {
    const out = []
    for (const runId of this.active.keys()) {
      const snap = this.getRunSnapshot(runId)
      if (snap) out.push(snap)
    }
    return out
  }

  /**
   * Remove all completed (non-active) cached run snapshots for a recipe.
   * Never drops an actively running or waiting_confirm run.
   * @param {string} recipeId
   */
  clearRecipeRuns(recipeId) {
    for (const [runId, run] of this.runs.entries()) {
      if (run.recipeId === recipeId && !this.active.has(runId)) {
        this.runs.delete(runId)
      }
    }
  }

  /**
   * Start executing a recipe asynchronously. Returns initial run snapshot immediately.
   */
  async startRun({
    recipe,
    inputs = {},
    skippedStepIds = [],
    startFromStepId,
    onlyStageId,
    startFromStageId,
    onlyStepIds,
  }) {
    if (this.activeByRecipe.has(recipe.id)) {
      const err = new Error(`Recipe "${recipe.name}" is already running`)
      err.code = 'RUN_BUSY'
      throw err
    }

    const { plan, activeStages } = buildStepList(recipe, {
      skippedStepIds,
      startFromStepId,
      onlyStageId,
      startFromStageId,
      onlyStepIds,
    })

    const resolved = resolveInputValues(recipe, inputs, new Date(), true, activeStages)
    resolved.steps = {}
    const secrets = collectSecrets(recipe, resolved)
    const maskedInputs = maskVarsForDisplay(recipe, resolved)

    // Save non-secret inputs immediately to state.json
    await this.storage.rememberInputs(recipe, resolved)

    const runId = `run-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
    const run = {
      runId,
      recipeId: recipe.id,
      recipeName: recipe.name,
      status: 'running',
      startedAt: nowIso(),
      finishedAt: null,
      durationMs: null,
      maskedInputs,
      error: null,
      failedStepId: null,
      restoredFiles: [],
      restoreErrors: [],
      outputs: [],
      activeConfirm: null,
      steps: plan.map(({ step, skipped }) => ({
        id: step.id,
        name: step.name,
        type: step.type,
        stage: step.stage || null,
        status: skipped ? 'skipped' : 'pending',
        startedAt: null,
        finishedAt: null,
        durationMs: null,
        exitCode: null,
        error: null,
        truncatedLines: 0,
        outputs: null,
        logs: [],
      })),
    }

    const controller = new AbortController()
    const live = { recipe, resolved, secrets, confirmStep: null, confirmStepState: null }
    const ctx = { controller, completion: Promise.resolve(), confirmResolver: null, live }
    this.runs.set(runId, run)
    this.active.set(runId, ctx)
    this.activeByRecipe.set(recipe.id, runId)

    // Prune old completed run snapshots from memory (keep last 20)
    if (this.runs.size > 20) {
      for (const id of this.runs.keys()) {
        if (this.runs.size <= 20) break
        if (!this.active.has(id)) this.runs.delete(id)
      }
    }

    this._emitRunUpdate(run)

    ctx.completion = this._executeRun(run, ctx, recipe, plan)
    return this._snapshot(run)
  }

  /**
   * Resolve a pending confirm checkpoint, optionally validating & merging mid-run confirm.inputs.
   * Throws TemplateError without resuming the run if required confirm inputs are missing/invalid.
   * @param {string} runId
   * @param {'continue' | 'abort'} decision
   * @param {Record<string, any>} [stageInputs={}]
   */
  async confirmStep(runId, decision, stageInputs = {}) {
    const activeCtx = this.active.get(runId)
    if (!activeCtx || !activeCtx.confirmResolver) {
      throw new Error(`No pending confirmation for run "${runId}"`)
    }
    const run = this.runs.get(runId)
    const { live } = activeCtx

    if (decision === 'continue' && live.confirmStep && Array.isArray(live.confirmStep.inputs) && live.confirmStep.inputs.length > 0) {
      const validated = resolveInputValues(
        { inputs: live.confirmStep.inputs },
        stageInputs ?? {},
        new Date(),
        true,
        null,
        live.resolved,
      )
      for (const [k, v] of Object.entries(validated)) {
        live.resolved[k] = v
      }
      live.secrets = collectSecrets(live.recipe, live.resolved)
      if (run) {
        run.maskedInputs = maskVarsForDisplay(live.recipe, live.resolved)
      }
      // Remember non-secret mid-run values for future hint chips without saving secrets.
    try {
        await this.storage.rememberInputs({ id: live.recipe.id, inputs: [...(live.recipe.inputs ?? []), ...live.confirmStep.inputs] }, validated)
      } catch {
        // Non-fatal
      }
      if (run && live.confirmStepState) {
        const maskedList = Object.entries(validated).map(([k, v]) => {
          const def = live.confirmStep.inputs.find((inp) => inp.key === k)
          return `${k}=${def?.secret ? (v ? '***' : '') : v}`
        })
        this._appendLog(run, live.confirmStepState, 'system', `Stage inputs applied: ${maskedList.join(', ')}`, live.secrets)
      }
    }

    const resolve = activeCtx.confirmResolver
    activeCtx.confirmResolver = null
    resolve(decision === 'continue' ? 'continue' : 'abort')
    return { ok: true }
  }

  /**
   * Request cancellation of an active run and wait until subprocesses stop and backups restore.
   * @param {string} runId
   */
  async abortRun(runId) {
    const activeCtx = this.active.get(runId)
    if (!activeCtx) {
      return this.getRunSnapshot(runId)
    }
    activeCtx.controller.abort(makeAbortError('Workflow aborted by user'))
    if (activeCtx.confirmResolver) {
      const resolve = activeCtx.confirmResolver
      activeCtx.confirmResolver = null
      resolve('abort')
    }
    await activeCtx.completion
    return this.getRunSnapshot(runId)
  }

  /**
   * Wait for a run to finish (useful in tests and graceful shutdown).
   * @param {string} runId
   */
  async waitForRun(runId) {
    const activeCtx = this.active.get(runId)
    if (activeCtx) await activeCtx.completion
    return this.getRunSnapshot(runId)
  }

  /**
   * Abort and await all active runs during plugin unload.
   */
  async disposeAll() {
    const ids = [...this.active.keys()]
    await Promise.allSettled(ids.map((id) => this.abortRun(id)))
  }

  async _executeRun(run, activeCtx, recipe, plan) {
    const { controller, live } = activeCtx
    const signal = controller.signal
    const startMs = Date.now()
    const { backupsDir } = this.storage.getPaths()
    const settings = this.storage.getSettings()
    /** @type {Map<string, object>} */
    const backedUpByKey = new Map()
    /** @type {object[]} */
    const backupRecords = []

    const activeStages = new Set()
    for (const item of plan) {
      if (!item.skipped && item.step.stage) activeStages.add(item.step.stage)
    }

    try {
      for (let i = 0; i < plan.length; i++) {
        const { step, skipped } = plan[i]
        const stepState = run.steps[i]
        if (skipped) {
          if (step.type === 'confirm' && Array.isArray(step.inputs) && step.inputs.length > 0) {
            let savedRecipeInputs = {}
            try {
              const state = await this.storage.loadState()
              savedRecipeInputs = state.inputsByRecipe?.[recipe.id] ?? {}
            } catch {
              // Non-fatal
            }
            const defaults = computeConfirmDefaults(step.inputs, live.resolved, savedRecipeInputs, new Date())
            const appliedEntries = []
            for (const [k, v] of Object.entries(defaults)) {
              if (!Object.hasOwn(live.resolved, k)) {
                live.resolved[k] = v
                const def = step.inputs.find((inp) => inp.key === k)
                appliedEntries.push(`${k}=${def?.secret ? (v ? '***' : '') : v}`)
              }
            }
            if (appliedEntries.length > 0) {
              live.secrets = collectSecrets(live.recipe, live.resolved)
              run.maskedInputs = maskVarsForDisplay(live.recipe, live.resolved)
              this._appendLog(
                run,
                stepState,
                'system',
                `Skipped confirm — applied default inputs: ${appliedEntries.join(', ')}`,
                live.secrets,
              )
              this._emitStepUpdate(run, stepState)
            }
          }
          continue
        }

        if (signal.aborted) {
          throw makeAbortError('Workflow aborted by user')
        }

        const stepStartMs = Date.now()
        stepState.status = 'running'
        stepState.startedAt = nowIso()
        this._emitStepUpdate(run, stepState)

    try {
          if (step.type === 'patch_file') {
            const preview = await computePatchPreview(this.ctxFs, step, live.resolved, signal)
            const record = await applyPatchWithBackup(
              this.ctxFs,
              backupsDir,
              {
                runId: run.runId,
                recipeId: recipe.id,
                recipeName: recipe.name,
                stepId: step.id,
                stepName: step.name,
              },
              preview,
              backedUpByKey,
              signal,
            )
            live.resolved.steps[step.id] = {
              file: preview.filePath,
              match_count: preview.matchCount,
            }
            stepState.outputs = redactObject(live.resolved.steps[step.id], live.secrets)
            if (record) {
              backupRecords.push(record)
              this._appendLog(run, stepState, 'system', `Backed up raw bytes (${preview.originalBytes.byteLength} B, ${preview.encoding}, ${preview.lineEnding})`, live.secrets)
            }
            this._appendLog(
              run,
              stepState,
              'system',
              `Patched "${preview.filePath}" (${preview.matchCount}/${preview.expectedMatches} match(es)${preview.restoreAfter ? ', will restore after run' : ', persistent'})`,
              live.secrets,
            )
          } else if (step.type === 'exec') {
            await this._execStep(run, stepState, recipe, step, live, settings.defaultEncoding, signal)
          } else if (step.type === 'unzip') {
            await this._unzipStep(run, stepState, step, live, signal)
          } else if (step.type === 'confirm') {
            await this._confirmStep(run, activeCtx, stepState, step, live, signal)
          } else if (step.type === 'file_op') {
            await this._fileOpStep(run, stepState, step, live, signal)
          }

          stepState.status = 'succeeded'
          stepState.finishedAt = nowIso()
          stepState.durationMs = Date.now() - stepStartMs
          this._emitStepUpdate(run, stepState)
        } catch (error) {
          stepState.finishedAt = nowIso()
          stepState.durationMs = Date.now() - stepStartMs
          const msg = redactText(error instanceof Error ? error.message : String(error), live.secrets)
          if (isAbortError(error) || signal.aborted) {
            stepState.status = 'aborted'
            stepState.error = msg
            this._appendLog(run, stepState, 'system', `Aborted: ${msg}`, live.secrets)
          } else {
            stepState.status = 'failed'
            stepState.error = msg
            run.failedStepId = step.id
            this._appendLog(run, stepState, 'stderr', msg, live.secrets)
          }
          this._emitStepUpdate(run, stepState)
          throw error
        }
      }

      run.status = 'succeeded'
    } catch (error) {
      if (isAbortError(error) || signal.aborted) {
        run.status = 'aborted'
        run.error = redactText(error instanceof Error ? error.message : 'Workflow aborted by user', live.secrets)
      } else {
        run.status = 'failed'
        run.error = redactText(error instanceof Error ? error.message : String(error), live.secrets)
      }
    } finally {
      run.activeConfirm = null
      live.confirmStep = null
      live.confirmStepState = null

      // Resolve declared outputs BEFORE cleanup completes so newly generated artifacts are immediately surfaced.
      try {
        run.outputs = await resolveRecipeOutputs(this.ctxFs, recipe, live.resolved, live.secrets, activeStages)
      } catch {
        run.outputs = []
      }

      if (backupRecords.length > 0) {
        for (let i = backupRecords.length - 1; i >= 0; i--) {
          const rec = backupRecords[i]
    try {
            await restoreBackupRecord(this.ctxFs, rec)
            run.restoredFiles.push(redactText(rec.originalPath, live.secrets))
          } catch (restoreErr) {
            run.restoreErrors.push({
              path: redactText(rec.originalPath, live.secrets),
              error: redactText(restoreErr instanceof Error ? restoreErr.message : String(restoreErr), live.secrets),
            })
          }
        }
        this.emit({ type: 'backups:changed' })
      }

      run.finishedAt = nowIso()
      run.durationMs = Date.now() - startMs

      this.active.delete(run.runId)
      if (this.activeByRecipe.get(recipe.id) === run.runId) {
        this.activeByRecipe.delete(recipe.id)
      }

    try {
        const historyEntry = redactObject({
          runId: run.runId,
          recipeId: run.recipeId,
          recipeName: run.recipeName,
          status: run.status,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          durationMs: run.durationMs,
          inputs: run.maskedInputs,
          error: run.error,
          failedStepId: run.failedStepId,
          restoredFiles: run.restoredFiles,
          restoreErrors: run.restoreErrors,
          outputs: run.outputs,
          steps: run.steps.map((s) => ({
            id: s.id,
            name: s.name,
            type: s.type,
            stage: s.stage || null,
            status: s.status,
            durationMs: s.durationMs,
            exitCode: s.exitCode,
            error: s.error,
            truncatedLines: s.truncatedLines,
            outputs: s.outputs,
            tailLogs: s.logs.slice(-30),
          })),
        }, live.secrets)
        await this.storage.appendHistory(recipe, historyEntry)
      } catch {
        // History persistence failure must never crash cleanup
      }

      this._emitRunUpdate(run)
    }
  }

  async _execStep(run, stepState, recipe, step, live, defaultEncoding, parentSignal) {
    const command = expandTemplate(step.command, live.resolved)
    const args = (step.args ?? []).map((a) => expandTemplate(a, live.resolved))
    const cwdRaw = step.cwd ?? recipe.workdir ?? process.cwd()
    const cwdExpanded = expandTemplate(cwdRaw, live.resolved)
    if (command.includes('\0') || cwdExpanded.includes('\0') || args.some((a) => a.includes('\0'))) {
      throw Object.assign(new Error('Command, argument, or cwd contains forbidden NUL byte'), { code: 'BAD_ARGUMENT' })
    }
    const cwdTarget = await this.ctxFs.resolve(cwdExpanded, { signal: parentSignal })
    const cwd = typeof this.ctxFs.processPath === 'function' ? this.ctxFs.processPath(cwdTarget) : cwdExpanded

    const env = {}
    for (const [k, v] of Object.entries(step.env ?? {})) {
      if (isDangerousEnvKey(k)) {
        throw Object.assign(new Error(`Blocked dangerous environment variable "${k}"`), { code: 'ENV_VAR_BLOCKED' })
      }
      const ev = expandTemplate(v, live.resolved)
      if (k.includes('\0') || ev.includes('\0')) {
        throw Object.assign(new Error(`Environment variable "${k}" contains forbidden NUL byte`), { code: 'BAD_ARGUMENT' })
      }
      env[k] = ev
    }

    const encoding = step.encoding ?? defaultEncoding ?? 'auto'
    const captureEntries = Object.entries(step.capture ?? {}).map(([k, pat]) => [k, new RegExp(pat)])
    /** @type {Record<string, any>} */
    const captured = {}

    const resolveEnv = Object.keys(env).some((k) => k.toUpperCase() === 'PATH') ? env : undefined
    let argv
    if (step.shell === 'powershell') {
      const exe = await this.ctxSubprocess.resolveExecutable(
        process.platform === 'win32' ? 'powershell.exe' : 'pwsh',
        resolveEnv,
        parentSignal,
      )
      const fullCmd = args.length > 0 ? `${command} ${args.join(' ')}` : command
      argv = [exe, '-NoLogo', '-NoProfile', '-Command', fullCmd]
    } else if (step.shell === true) {
      if (process.platform === 'win32') {
        const exe = await this.ctxSubprocess.resolveExecutable(process.env.ComSpec ?? 'cmd.exe', undefined, parentSignal)
        const fullCmd = args.length > 0 ? `${command} ${args.map(quoteCmdArg).join(' ')}` : command
        argv = [exe, '/d', '/s', '/c', fullCmd]
      } else {
        const exe = await this.ctxSubprocess.resolveExecutable('/bin/sh', undefined, parentSignal)
        const fullCmd = args.length > 0 ? `${command} ${args.map(quotePosixArg).join(' ')}` : command
        argv = [exe, '-c', fullCmd]
      }
    } else {
      const exe = await this.ctxSubprocess.resolveExecutable(command, resolveEnv, parentSignal)
      argv = [exe, ...args]
    }

    const stepController = new AbortController()
    let timedOut = false
    const onParentAbort = () => {
      stepController.abort(parentSignal.reason ?? makeAbortError('Workflow aborted by user'))
    }
    if (parentSignal.aborted) {
      throw makeAbortError('Workflow aborted by user')
    }
    parentSignal.addEventListener('abort', onParentAbort, { once: true })

    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null
    if (step.timeout_ms && step.timeout_ms > 0) {
      timer = setTimeout(() => {
        timedOut = true
        stepController.abort(new Error(`Step timed out after ${Math.round(step.timeout_ms / 1000)}s`))
      }, step.timeout_ms)
      if (typeof timer.unref === 'function') timer.unref()
    }

    const handle = this.ctxSubprocess.spawn({
      argv,
      cwd,
      stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
      graceMs: SUBPROCESS_GRACE_MS,
      signal: stepController.signal,
      ...(Object.keys(env).length > 0 ? { env } : {}),
    })

    const pump = async (stream, channel) => {
      if (!stream) return
      const splitter = createByteLineSplitter(encoding, (line) => {
        if (channel === 'stdout' && captureEntries.length > 0) {
          for (const [key, re] of captureEntries) {
            const m = line.match(re)
            if (m) {
              captured[key] = m[1] !== undefined ? m[1] : m[0]
            }
          }
        }
        this._appendLog(run, stepState, channel, line, live.secrets)
      })
    try {
        for await (const chunk of stream) {
          splitter.push(chunk)
        }
        splitter.end()
      } catch (error) {
        if (!stepController.signal.aborted) throw error
      }
    }

    const reading = Promise.allSettled([
      pump(handle.stdout, 'stdout'),
      pump(handle.stderr, 'stderr'),
    ])

    try {
      const outcome = await handle.done
      await reading
      if (typeof handle.waitForExit === 'function') {
        await handle.waitForExit().catch(() => {})
      }

      stepState.exitCode = outcome?.exitCode ?? null
      const stepOut = { exit_code: stepState.exitCode, ...captured }
      live.resolved.steps[step.id] = stepOut
      stepState.outputs = redactObject(stepOut, live.secrets)

      if (parentSignal.aborted) {
        throw makeAbortError('Workflow aborted by user')
      }
      if (timedOut) {
        throw new Error(`Command timed out after ${Math.round(step.timeout_ms / 1000)}s`)
      }
      if (outcome?.exitCode !== 0) {
        const sigInfo = outcome?.signal ? `, signal ${outcome.signal}` : ''
        throw new Error(`Command exited with code ${String(outcome?.exitCode)}${sigInfo}`)
      }
    } catch (error) {
    try {
        stepController.abort(error)
        if (typeof handle.terminate === 'function') handle.terminate()
      } catch {
        // Ignore duplicate terminate errors
      }
      if (typeof handle.waitForExit === 'function') {
        await handle.waitForExit().catch(() => {})
      }
      await reading
      if (parentSignal.aborted) throw makeAbortError('Workflow aborted by user')
      if (timedOut) throw new Error(`Command timed out after ${Math.round(step.timeout_ms / 1000)}s`)
      throw error
    } finally {
      if (timer) clearTimeout(timer)
      parentSignal.removeEventListener('abort', onParentAbort)
    }
  }

  async _unzipStep(run, stepState, step, live, signal) {
    const srcPattern = expandTemplate(step.src, live.resolved)
    const destDir = expandTemplate(step.dest, live.resolved)
    const { matchedPath, matches } = await findLatestMatchingFile(srcPattern)
    this._appendLog(run, stepState, 'system', `Selected ZIP: "${matchedPath}" (${matches.length} match(es))`, live.secrets)

    const zipTarget = await this.ctxFs.resolve(matchedPath, { signal })
    const zipBytes = await this.ctxFs.readBytes(zipTarget, signal, 512 * 1024 * 1024)
    const result = await extractZipBuffer(zipBytes, destDir, {
      filenameEncoding: step.filename_encoding ?? 'auto',
      overwrite: step.overwrite !== false,
    })

    const stepOut = {
      matched_file: matchedPath,
      matched_name: path.basename(matchedPath),
      dest: destDir,
      extracted_count: result.extractedFiles.length,
    }
    live.resolved.steps[step.id] = stepOut
    stepState.outputs = redactObject(stepOut, live.secrets)

    this._appendLog(
      run,
      stepState,
      'system',
      `Extracted ${result.extractedFiles.length} file(s), skipped ${result.skippedFiles.length}, dirs ${result.createdDirs} -> "${destDir}"`,
      live.secrets,
    )

    for (const relOrAbs of step.verify_exists ?? []) {
      const expanded = expandTemplate(relOrAbs, live.resolved)
      const checkPath = path.isAbsolute(expanded) ? expanded : path.join(destDir, expanded)
      if (/[*?]/.test(path.basename(checkPath))) {
        const found = await findLatestMatchingFile(checkPath)
        this._appendLog(run, stepState, 'system', `Verified exists: "${found.matchedPath}"`, live.secrets)
      } else {
        const checkTarget = await this.ctxFs.resolve(checkPath, { signal })
        const stat = await this.ctxFs.stat(checkTarget, signal)
        if (!stat) {
          throw new Error(`Expected extracted file does not exist: "${checkPath}"`)
        }
        this._appendLog(run, stepState, 'system', `Verified exists: "${checkPath}"`, live.secrets)
      }
    }
  }

  async _confirmStep(run, activeCtx, stepState, step, live, signal) {
    const message = redactText(expandTemplate(step.message, live.resolved), live.secrets)
    const openPath = step.open_path ? expandTemplate(step.open_path, live.resolved) : null

    const confirmInputs = Array.isArray(step.inputs) ? step.inputs : []
    /** @type {Record<string, any>} */
    const defaultValues = {}
    if (confirmInputs.length > 0) {
      let savedRecipeInputs = {}
    try {
        const state = await this.storage.loadState()
        savedRecipeInputs = state.inputsByRecipe?.[live.recipe.id] ?? {}
      } catch {
        // Non-fatal
      }
      const computed = computeConfirmDefaults(confirmInputs, live.resolved, savedRecipeInputs, new Date())
      for (const inp of confirmInputs) {
        defaultValues[inp.key] = Object.hasOwn(computed, inp.key) ? computed[inp.key] : ''
      }
    }

    live.confirmStep = step
    live.confirmStepState = stepState
    stepState.status = 'waiting_confirm'
    run.status = 'waiting_confirm'
    run.activeConfirm = {
      stepId: step.id,
      stepName: step.name,
      message,
      openPath: openPath ? redactText(openPath, live.secrets) : null,
      rawOpenPath: openPath,
      inputs: confirmInputs,
      defaultValues: redactObject(defaultValues, live.secrets),
    }
    this._appendLog(run, stepState, 'system', `Waiting for confirmation: ${message}`, live.secrets)
    this._emitStepUpdate(run, stepState)
    this._emitRunUpdate(run)

    const decision = await new Promise((resolve) => {
      const onAbort = () => {
        activeCtx.confirmResolver = null
        resolve('abort')
      }
      if (signal.aborted) {
        resolve('abort')
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
      activeCtx.confirmResolver = (choice) => {
        signal.removeEventListener('abort', onAbort)
        resolve(choice)
      }
    })

    run.activeConfirm = null
    live.confirmStep = null
    live.confirmStepState = null
    if (decision !== 'continue' || signal.aborted) {
      run.status = 'aborted'
      throw makeAbortError('Confirmation declined — aborting and restoring modified files')
    }

    run.status = 'running'
    stepState.status = 'running'
    this._appendLog(run, stepState, 'system', 'Confirmed by user, continuing pipeline', live.secrets)
    this._emitStepUpdate(run, stepState)
    this._emitRunUpdate(run)
  }

  async _fileOpStep(run, stepState, step, live, signal) {
    const src = expandTemplate(step.src, live.resolved)
    const srcTarget = await this.ctxFs.resolve(src, { signal })
    const srcStat = await this.ctxFs.stat(srcTarget, signal)

    if (step.op === 'check_exists') {
      if (!srcStat) {
        throw new Error(`Required path does not exist: "${src}"`)
      }
      live.resolved.steps[step.id] = { src, dest: '' }
      stepState.outputs = redactObject(live.resolved.steps[step.id], live.secrets)
      this._appendLog(run, stepState, 'system', `Verified exists (${srcStat.type}): "${src}"`, live.secrets)
      return
    }

    if (!srcStat) {
      throw new Error(`Source path not found for file_op.${step.op}: "${src}"`)
    }
    if (srcStat.type !== 'file') {
      throw new Error(`file_op.${step.op} only supports regular files (got ${srcStat.type}): "${src}"`)
    }

    const dest = expandTemplate(step.dest, live.resolved)
    await fs.mkdir(path.dirname(dest), { recursive: true })
    const destTarget = await this.ctxFs.resolve(dest, { signal })
    const overwrite = step.overwrite !== false
    if (!overwrite) {
      const destStat = await this.ctxFs.stat(destTarget, signal)
      if (destStat) {
        live.resolved.steps[step.id] = { src, dest }
        stepState.outputs = redactObject(live.resolved.steps[step.id], live.secrets)
        this._appendLog(run, stepState, 'system', `Skipped (already exists): "${dest}"`, live.secrets)
        return
      }
    }

    if (step.op === 'copy') {
      const bytes = await this.ctxFs.readBytes(srcTarget, signal, MAX_FILE_COPY_BYTES)
      await this.ctxFs.writeBytes(destTarget, bytes, undefined, signal, makeWritePolicy(path.dirname(dest)))
      live.resolved.steps[step.id] = { src, dest }
      stepState.outputs = redactObject(live.resolved.steps[step.id], live.secrets)
      this._appendLog(run, stepState, 'system', `Copied "${src}" -> "${dest}" (${bytes.byteLength} B)`, live.secrets)
      return
    }

    if (step.op === 'move') {
      const outcome = await this.ctxFs.moveFile(
        srcTarget,
        destTarget,
        undefined,
        signal,
        makeWritePolicy(path.dirname(dest), [path.dirname(src)]),
      )
      live.resolved.steps[step.id] = { src, dest }
      stepState.outputs = redactObject(live.resolved.steps[step.id], live.secrets)
      const note = outcome && outcome.sourceDeleted === false ? ' (warning: source not deleted)' : ''
      this._appendLog(run, stepState, 'system', `Moved "${src}" -> "${dest}"${note}`, live.secrets)
    }
  }
}
