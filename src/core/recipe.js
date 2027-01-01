/**
 * Declarative recipe parser and strict schema validator (YAML / JSON).
 *
 * Supports optional staged workflows (`stages` + `stage` on inputs/steps),
 * `remember` control for dynamic defaults, `patch_file` `literal_replace`,
 * `exec.capture` stdout extraction regexes, and `confirm.inputs` mid-run prompts.
 */
import path from 'node:path'
import { parseYaml } from './yaml.js'
import { normalizeEncoding } from './encoding.js'
import { isDynamicDefault } from './template.js'
import { assertSafeRegexPattern, isDangerousEnvKey } from './safety.js'

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function assertNoDangerousKeys(value, filePath) {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) assertNoDangerousKeys(item, filePath)
    return
  }
  for (const key of Object.keys(value)) {
    if (BLOCKED_KEYS.has(key)) {
      throw new RecipeValidationError(`Forbidden key "${key}" detected in recipe`, filePath)
    }
    assertNoDangerousKeys(value[key], filePath)
  }
}

export class RecipeValidationError extends Error {
  /**
   * @param {string} message
   * @param {string} [filePath]
   */
  constructor(message, filePath) {
    super(filePath ? `${path.basename(filePath)}: ${message}` : message)
    this.name = 'RecipeValidationError'
    this.filePath = filePath ?? ''
  }
}

const VALID_INPUT_TYPES = new Set(['date', 'month', 'text', 'select', 'boolean', 'path', 'secret'])
const VALID_STEP_TYPES = new Set(['patch_file', 'exec', 'unzip', 'confirm', 'file_op'])
const VALID_FILE_OPS = new Set(['copy', 'move', 'check_exists'])

function sanitizeId(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'recipe'
}

function asNonEmptyString(value, field, filePath) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new RecipeValidationError(`Field "${field}" must be a non-empty string`, filePath)
  }
  return value
}

function normalizeSelectOptions(rawOptions, key, filePath) {
  if (!Array.isArray(rawOptions) || rawOptions.length === 0) {
    throw new RecipeValidationError(`Select input "${key}" requires a non-empty "options" array`, filePath)
  }
  return rawOptions.map((opt, idx) => {
    if (typeof opt === 'string' || typeof opt === 'number') {
      const s = String(opt)
      return { label: s, value: s }
    }
    if (opt && typeof opt === 'object' && !Array.isArray(opt)) {
      const value = opt.value !== undefined ? String(opt.value) : ''
      const label = opt.label !== undefined ? String(opt.label) : value
      if (value === '') {
        throw new RecipeValidationError(`Select input "${key}" option #${idx + 1} missing "value"`, filePath)
      }
      return { label, value }
    }
    throw new RecipeValidationError(`Select input "${key}" option #${idx + 1} must be a string or { label, value }`, filePath)
  })
}

function validateInput(raw, index, seenKeys, filePath, scopeLabel = 'inputs') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RecipeValidationError(`${scopeLabel}[${index}] must be an object`, filePath)
  }
  const key = asNonEmptyString(raw.key, `${scopeLabel}[${index}].key`, filePath).trim()
  if (BLOCKED_KEYS.has(key)) {
    throw new RecipeValidationError(`Forbidden input key "${key}" in ${scopeLabel}`, filePath)
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(key)) {
    throw new RecipeValidationError(`${scopeLabel}[${index}].key "${key}" contains invalid characters`, filePath)
  }
  if (seenKeys.has(key)) {
    throw new RecipeValidationError(`Duplicate input key "${key}" in ${scopeLabel}`, filePath)
  }
  seenKeys.add(key)

  const type = raw.type !== undefined ? String(raw.type).trim() : 'text'
  if (!VALID_INPUT_TYPES.has(type)) {
    throw new RecipeValidationError(`${scopeLabel}[${index}].type "${type}" is invalid (expected one of: ${[...VALID_INPUT_TYPES].join(', ')})`, filePath)
  }

  const secret = type === 'secret' || raw.secret === true
  const label = raw.label !== undefined && String(raw.label).trim() !== '' ? String(raw.label) : key
  const stage = typeof raw.stage === 'string' && raw.stage.trim() !== '' ? raw.stage.trim() : undefined

  // Dynamic date/month defaults default to remember: false so stale dates from last month
  // never silently override fresh calculated dates.
  let remember
  if (typeof raw.remember === 'boolean') {
    remember = secret ? false : raw.remember
  } else {
    remember = !secret && !isDynamicDefault(raw.default)
  }

  const input = {
    key,
    label,
    type,
    secret,
    remember,
    stage,
    required: raw.required === true,
    default: raw.default !== undefined ? raw.default : undefined,
    placeholder: typeof raw.placeholder === 'string' ? raw.placeholder : '',
    description: typeof raw.description === 'string' ? raw.description : '',
  }
  if (type === 'select') {
    input.options = normalizeSelectOptions(raw.options, key, filePath)
  }
  return input
}

function validateStages(rawStages, filePath) {
  if (rawStages === undefined || rawStages === null) return []
  if (!Array.isArray(rawStages)) {
    throw new RecipeValidationError('"stages" must be an array', filePath)
  }
  const seen = new Set()
  return rawStages.map((raw, idx) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new RecipeValidationError(`stages[${idx}] must be an object`, filePath)
    }
    const id = asNonEmptyString(raw.id, `stages[${idx}].id`, filePath).trim()
    if (seen.has(id)) {
      throw new RecipeValidationError(`Duplicate stage id "${id}"`, filePath)
    }
    seen.add(id)
    const name = typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name.trim() : id
    const description = typeof raw.description === 'string' ? raw.description : ''
    return { id, name, description }
  })
}

function validateCaptureMap(rawCapture, stepName, filePath) {
  if (rawCapture === undefined || rawCapture === null) return {}
  if (typeof rawCapture !== 'object' || Array.isArray(rawCapture)) {
    throw new RecipeValidationError(`exec step "${stepName}" "capture" must be a key -> regex mapping`, filePath)
  }
  /** @type {Record<string, string>} */
  const out = {}
  for (const [key, pattern] of Object.entries(rawCapture)) {
    if (BLOCKED_KEYS.has(key)) {
      throw new RecipeValidationError(`Forbidden capture key "${key}" in exec step "${stepName}"`, filePath)
    }
    if (!/^[A-Za-z0-9_]+$/.test(key)) {
      throw new RecipeValidationError(`exec step "${stepName}" capture key "${key}" contains invalid characters`, filePath)
    }
    if (typeof pattern !== 'string' || pattern.length === 0) {
      throw new RecipeValidationError(`exec step "${stepName}" capture "${key}" must be a non-empty regex string`, filePath)
    }
    try {
      assertSafeRegexPattern(pattern, `exec step "${stepName}" capture "${key}"`)
      // Validate regex compiles at recipe load time
      new RegExp(pattern)
    } catch (error) {
      throw new RecipeValidationError(
        `exec step "${stepName}" capture "${key}" has invalid regex "${pattern}": ${error instanceof Error ? error.message : String(error)}`,
        filePath,
      )
    }
    out[key] = pattern
  }
  return out
}

function validateStep(raw, index, seenIds, filePath) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RecipeValidationError(`steps[${index}] must be an object`, filePath)
  }
  const type = asNonEmptyString(raw.type, `steps[${index}].type`, filePath).trim()
  if (!VALID_STEP_TYPES.has(type)) {
    throw new RecipeValidationError(`steps[${index}].type "${type}" is invalid (expected one of: ${[...VALID_STEP_TYPES].join(', ')})`, filePath)
  }
  const rawId = typeof raw.id === 'string' && raw.id.trim() !== '' ? raw.id.trim() : `step-${index + 1}`
  if (seenIds.has(rawId)) {
    throw new RecipeValidationError(`Duplicate step id "${rawId}"`, filePath)
  }
  seenIds.add(rawId)
  const name = typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name : rawId
  const stage = typeof raw.stage === 'string' && raw.stage.trim() !== '' ? raw.stage.trim() : undefined

  const base = { id: rawId, name, type, stage }

  if (type === 'patch_file') {
    const file = asNonEmptyString(raw.file, `steps[${index}].file`, filePath)
    const hasRegex = raw.pattern !== undefined && raw.pattern !== null && raw.pattern !== ''
    const hasMarkers = (raw.start_marker !== undefined && raw.start_marker !== null && raw.start_marker !== '') ||
      (raw.end_marker !== undefined && raw.end_marker !== null && raw.end_marker !== '')
    if (!hasRegex && !hasMarkers) {
      throw new RecipeValidationError(`patch_file step "${name}" must specify either "pattern" or "start_marker"+"end_marker"`, filePath)
    }
    if (hasRegex && hasMarkers) {
      throw new RecipeValidationError(`patch_file step "${name}" cannot mix "pattern" and "start_marker"/"end_marker"`, filePath)
    }
    if (hasMarkers && (!raw.start_marker || !raw.end_marker)) {
      throw new RecipeValidationError(`patch_file step "${name}" must provide both "start_marker" and "end_marker"`, filePath)
    }
    if (typeof raw.replace !== 'string') {
      throw new RecipeValidationError(`patch_file step "${name}" must provide string "replace"`, filePath)
    }
    const encoding = raw.encoding !== undefined ? normalizeEncoding(String(raw.encoding)) : 'utf-8'
    const expectedMatches = raw.expected_matches !== undefined ? Number(raw.expected_matches) : 1
    if (!Number.isInteger(expectedMatches) || expectedMatches < 1) {
      throw new RecipeValidationError(`patch_file step "${name}" expected_matches must be an integer >= 1`, filePath)
    }
    const step = {
      ...base,
      file,
      replace: raw.replace,
      encoding,
      expected_matches: expectedMatches,
      restore_after: raw.restore_after !== false,
      literal_replace: raw.literal_replace === true,
    }
    if (hasRegex) {
      step.pattern = String(raw.pattern)
      try {
        assertSafeRegexPattern(step.pattern, `patch_file step "${name}" pattern`)
      } catch (error) {
        throw new RecipeValidationError(error instanceof Error ? error.message : String(error), filePath)
      }
      step.flags = typeof raw.flags === 'string' ? raw.flags : ''
    } else {
      step.start_marker = String(raw.start_marker)
      step.end_marker = String(raw.end_marker)
      step.keep_markers = raw.keep_markers !== false
    }
    return step
  }

  if (type === 'exec') {
    const command = asNonEmptyString(raw.command, `steps[${index}].command`, filePath)
    const args = raw.args === undefined ? [] : (Array.isArray(raw.args) ? raw.args.map(String) : null)
    if (args === null) {
      throw new RecipeValidationError(`exec step "${name}" "args" must be an array`, filePath)
    }
    let env = {}
    if (raw.env !== undefined && raw.env !== null) {
      if (typeof raw.env !== 'object' || Array.isArray(raw.env)) {
        throw new RecipeValidationError(`exec step "${name}" "env" must be an object`, filePath)
      }
      for (const k of Object.keys(raw.env)) {
        if (isDangerousEnvKey(k)) {
          throw new RecipeValidationError(`exec step "${name}" blocks dangerous environment variable "${k}"`, filePath)
        }
      }
      env = Object.fromEntries(Object.entries(raw.env).map(([k, v]) => [k, v === undefined || v === null ? '' : String(v)]))
    }
    let timeoutMs = null
    if (raw.timeout_ms !== undefined && raw.timeout_ms !== null) {
      const ms = Number(raw.timeout_ms)
      if (!Number.isFinite(ms) || ms <= 0) {
        throw new RecipeValidationError(`exec step "${name}" "timeout_ms" must be a positive number`, filePath)
      }
      timeoutMs = Math.round(ms)
    } else if (raw.timeout !== undefined && raw.timeout !== null) {
      const sec = Number(raw.timeout)
      if (!Number.isFinite(sec) || sec <= 0) {
        throw new RecipeValidationError(`exec step "${name}" "timeout" must be a positive number (seconds)`, filePath)
      }
      timeoutMs = Math.round(sec * 1000)
    }
    const encoding = raw.encoding !== undefined ? normalizeEncoding(String(raw.encoding)) : undefined
    const capture = validateCaptureMap(raw.capture, name, filePath)
    return {
      ...base,
      command,
      args,
      shell: raw.shell === 'powershell' ? 'powershell' : raw.shell === true,
      cwd: typeof raw.cwd === 'string' && raw.cwd.trim() !== '' ? raw.cwd : undefined,
      env,
      timeout_ms: timeoutMs,
      encoding,
      capture,
    }
  }

  if (type === 'unzip') {
    const src = asNonEmptyString(raw.src, `steps[${index}].src`, filePath)
    const dest = asNonEmptyString(raw.dest, `steps[${index}].dest`, filePath)
    let verifyExists = []
    if (raw.verify_exists !== undefined && raw.verify_exists !== null) {
      if (typeof raw.verify_exists === 'string') verifyExists = [raw.verify_exists]
      else if (Array.isArray(raw.verify_exists)) verifyExists = raw.verify_exists.map(String)
      else throw new RecipeValidationError(`unzip step "${name}" "verify_exists" must be a string or string array`, filePath)
    }
    const filenameEncoding = raw.filename_encoding !== undefined ? normalizeEncoding(String(raw.filename_encoding)) : 'auto'
    return {
      ...base,
      src,
      dest,
      verify_exists: verifyExists,
      filename_encoding: filenameEncoding,
      overwrite: raw.overwrite !== false,
    }
  }

  if (type === 'confirm') {
    const message = asNonEmptyString(raw.message, `steps[${index}].message`, filePath)
    const openPath = typeof raw.open_path === 'string' && raw.open_path.trim() !== ''
      ? raw.open_path
      : (typeof raw.openPath === 'string' && raw.openPath.trim() !== '' ? raw.openPath : undefined)
    let confirmInputs = []
    if (raw.inputs !== undefined && raw.inputs !== null) {
      if (!Array.isArray(raw.inputs)) {
        throw new RecipeValidationError(`confirm step "${name}" "inputs" must be an array`, filePath)
      }
      const seenConfirmKeys = new Set()
      confirmInputs = raw.inputs.map((item, idx) =>
        validateInput(item, idx, seenConfirmKeys, filePath, `steps[${index}].inputs`),
      )
    }
    return {
      ...base,
      message,
      open_path: openPath,
      inputs: confirmInputs,
    }
  }

  // file_op
  const op = asNonEmptyString(raw.op, `steps[${index}].op`, filePath).trim()
  if (!VALID_FILE_OPS.has(op)) {
    throw new RecipeValidationError(`file_op step "${name}" op "${op}" is invalid (expected copy, move, or check_exists)`, filePath)
  }
  const srcRaw = raw.src ?? raw.path
  const src = asNonEmptyString(srcRaw, `steps[${index}].src`, filePath)
  let dest
  if (op === 'copy' || op === 'move') {
    dest = asNonEmptyString(raw.dest, `steps[${index}].dest`, filePath)
  }
  return {
    ...base,
    op,
    src,
    dest,
    overwrite: raw.overwrite !== false,
  }
}

/**
 * Parse and validate a recipe file (.yaml / .yml / .json).
 * @param {string} rawText
 * @param {string} filePath
 * @returns {object}
 */
export function parseRecipeSource(rawText, filePath) {
  const ext = path.extname(filePath).toLowerCase()
  let parsed
  if (ext === '.json') {
    try {
      parsed = JSON.parse(rawText)
    } catch (error) {
      throw new RecipeValidationError(`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`, filePath)
    }
  } else if (ext === '.yaml' || ext === '.yml') {
    try {
      parsed = parseYaml(rawText)
    } catch (error) {
      throw new RecipeValidationError(error instanceof Error ? error.message : String(error), filePath)
    }
  } else {
    throw new RecipeValidationError(`Unsupported recipe extension "${ext}" (expected .yaml, .yml, or .json)`, filePath)
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RecipeValidationError('Recipe root must be a mapping/object', filePath)
  }
  assertNoDangerousKeys(parsed, filePath)

  const stem = path.basename(filePath, ext)
  const id = sanitizeId(parsed.id ?? stem)
  const name = asNonEmptyString(parsed.name, 'name', filePath)
  const description = typeof parsed.description === 'string' ? parsed.description : ''
  const group = typeof parsed.group === 'string' ? parsed.group.trim() : ''
  const tags = Array.isArray(parsed.tags)
    ? parsed.tags.map((t) => String(t).trim()).filter(Boolean)
    : []
  const workdir = typeof parsed.workdir === 'string' && parsed.workdir.trim() !== ''
    ? parsed.workdir.trim()
    : undefined

  const stages = validateStages(parsed.stages, filePath)

  const rawInputs = parsed.inputs === undefined ? [] : parsed.inputs
  if (!Array.isArray(rawInputs)) {
    throw new RecipeValidationError('"inputs" must be an array', filePath)
  }
  const seenInputKeys = new Set()
  const inputs = rawInputs.map((item, idx) => validateInput(item, idx, seenInputKeys, filePath))

  if (!Array.isArray(parsed.steps) || parsed.steps.length === 0) {
    throw new RecipeValidationError('"steps" must be a non-empty array', filePath)
  }
  const seenStepIds = new Set()
  const steps = parsed.steps.map((item, idx) => validateStep(item, idx, seenStepIds, filePath))

  // Auto-derive any stages referenced by steps/inputs that were not explicitly declared top-level.
  const knownStageIds = new Set(stages.map((s) => s.id))
  for (const step of steps) {
    if (step.stage && !knownStageIds.has(step.stage)) {
      knownStageIds.add(step.stage)
      stages.push({ id: step.stage, name: step.stage, description: '' })
    }
  }
  for (const input of inputs) {
    if (input.stage && !knownStageIds.has(input.stage)) {
      knownStageIds.add(input.stage)
      stages.push({ id: input.stage, name: input.stage, description: '' })
    }
  }

  // Optional output_dir / outputs declarations (may be empty for DB-only workflows).
  /** @type {Array<{ label: string, path: string, kind: 'auto' | 'file' | 'dir', stage?: string }>} */
  const outputs = []
  const seenOutputPaths = new Set()
  const addOutput = (entry, idx, sourceLabel) => {
    if (typeof entry === 'string') {
      const p = entry.trim()
      if (!p) throw new RecipeValidationError(`${sourceLabel}[${idx}] must be a non-empty path string`, filePath)
      if (!seenOutputPaths.has(p)) {
        seenOutputPaths.add(p)
        outputs.push({ label: path.basename(p) || p, path: p, kind: 'auto' })
      }
      return
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new RecipeValidationError(`${sourceLabel}[${idx}] must be a path string or { label?, path, kind?, stage? }`, filePath)
    }
    const p = asNonEmptyString(entry.path, `${sourceLabel}[${idx}].path`, filePath).trim()
    const kind = entry.kind === 'file' || entry.kind === 'dir' ? entry.kind : 'auto'
    const label = typeof entry.label === 'string' && entry.label.trim() !== ''
      ? entry.label.trim()
      : (kind === 'dir' ? '产出物目录' : (path.basename(p) || p))
    const stage = typeof entry.stage === 'string' && entry.stage.trim() !== '' ? entry.stage.trim() : undefined
    if (!seenOutputPaths.has(p)) {
      seenOutputPaths.add(p)
      outputs.push({ label, path: p, kind, ...(stage ? { stage } : {}) })
    }
  }

  if (parsed.output_dir !== undefined && parsed.output_dir !== null && String(parsed.output_dir).trim() !== '') {
    const outDir = asNonEmptyString(parsed.output_dir, 'output_dir', filePath).trim()
    seenOutputPaths.add(outDir)
    outputs.push({ label: '产出物目录', path: outDir, kind: 'dir' })
  }
  if (parsed.outputs !== undefined && parsed.outputs !== null) {
    if (!Array.isArray(parsed.outputs)) {
      throw new RecipeValidationError('"outputs" must be an array', filePath)
    }
    parsed.outputs.forEach((entry, idx) => addOutput(entry, idx, 'outputs'))
  }

  return {
    id,
    name,
    description,
    group,
    tags,
    workdir,
    output_dir: typeof parsed.output_dir === 'string' && parsed.output_dir.trim() !== '' ? parsed.output_dir.trim() : undefined,
    outputs,
    stages,
    inputs,
    steps,
    filePath,
  }
}
