/**
 * Variable expansion, dynamic date defaults, date formatting, and secret masking.
 *
 * Supports:
 * - Dynamic default keywords (today, yesterday, current_month, last_month, last_month_start, last_month_end)
 * - Dot-path lookups for step outputs (e.g. {{steps.extract.matched_file}})
 * - Date formatting on any variable or captured output (e.g. {{target_date:YYYYMMDD}})
 * - Tokenized expansion (expandTemplateTokens) so patch_file can safely evaluate regex
 *   capture groups ONLY in literal replacement segments without interpreting $ inside vars.
 */

export const DYNAMIC_DEFAULT_KEYS = new Set([
  'today',
  'yesterday',
  'current_month',
  'last_month',
  'last_month_start',
  'last_month_end',
])

const BLOCKED_PROPS = new Set(['__proto__', 'constructor', 'prototype'])

export class TemplateError extends Error {
  /**
   * @param {'TEMPLATE_UNKNOWN_VAR' | 'TEMPLATE_INVALID_DATE' | 'TEMPLATE_MISSING_REQUIRED'} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message)
    this.name = 'TemplateError'
    this.code = code
  }
}

/**
 * Return true when defaultValue is a dynamic date/month keyword.
 * @param {any} defaultValue
 * @returns {boolean}
 */
export function isDynamicDefault(defaultValue) {
  return typeof defaultValue === 'string' && DYNAMIC_DEFAULT_KEYS.has(defaultValue.trim())
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function formatYmd(year, month1, day) {
  return `${String(year).padStart(4, '0')}-${pad2(month1)}-${pad2(day)}`
}

/**
 * Resolve dynamic default keywords against a reference local Date.
 * @param {any} defaultValue
 * @param {Date} [now=new Date()]
 * @returns {any}
 */
export function resolveDynamicDefault(defaultValue, now = new Date()) {
  if (typeof defaultValue !== 'string') return defaultValue
  const key = defaultValue.trim()
  const year = now.getFullYear()
  const month0 = now.getMonth()
  const day = now.getDate()

  switch (key) {
    case 'today':
      return formatYmd(year, month0 + 1, day)
    case 'yesterday': {
      const d = new Date(year, month0, day - 1)
      return formatYmd(d.getFullYear(), d.getMonth() + 1, d.getDate())
    }
    case 'current_month':
      return `${String(year).padStart(4, '0')}-${pad2(month0 + 1)}`
    case 'last_month': {
      const d = new Date(year, month0 - 1, 1)
      return `${String(d.getFullYear()).padStart(4, '0')}-${pad2(d.getMonth() + 1)}`
    }
    case 'last_month_start': {
      const d = new Date(year, month0 - 1, 1)
      return formatYmd(d.getFullYear(), d.getMonth() + 1, 1)
    }
    case 'last_month_end': {
      // Day 0 of current month is the exact last day of the previous month (handles leap years & Jan->Dec).
      const d = new Date(year, month0, 0)
      return formatYmd(d.getFullYear(), d.getMonth() + 1, d.getDate())
    }
    default:
      return defaultValue
  }
}

/**
 * Parse YYYY-MM-DD, YYYY/MM/DD, YYYYMMDD, or YYYY-MM into calendar parts.
 * Validates real calendar date (rejects e.g. 2026-02-30).
 * @param {string} raw
 * @returns {{ year: number, month: number, day: number }}
 */
function parseDateParts(raw) {
  const s = String(raw ?? '').trim()
  let year
  let month
  let day

  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) {
    year = Number(m[1]); month = Number(m[2]); day = Number(m[3])
  } else if ((m = s.match(/^(\d{4})\/(\d{2})\/(\d{2})$/))) {
    year = Number(m[1]); month = Number(m[2]); day = Number(m[3])
  } else if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) {
    year = Number(m[1]); month = Number(m[2]); day = Number(m[3])
  } else if ((m = s.match(/^(\d{4})-(\d{2})$/))) {
    year = Number(m[1]); month = Number(m[2]); day = 1
  } else if ((m = s.match(/^(\d{4})\/(\d{2})$/))) {
    year = Number(m[1]); month = Number(m[2]); day = 1
  } else if ((m = s.match(/^(\d{4})(\d{2})$/))) {
    year = Number(m[1]); month = Number(m[2]); day = 1
  } else {
    throw new TemplateError('TEMPLATE_INVALID_DATE', `Invalid date value: "${s}"`)
  }

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new TemplateError('TEMPLATE_INVALID_DATE', `Out-of-range date value: "${s}"`)
  }
  const check = new Date(year, month - 1, day)
  if (check.getFullYear() !== year || check.getMonth() !== month - 1 || check.getDate() !== day) {
    throw new TemplateError('TEMPLATE_INVALID_DATE', `Non-existent calendar date: "${s}"`)
  }
  return { year, month, day }
}

/**
 * Format a date string using tokens YYYY, YY, MM, M, DD, D (longest token first).
 * @param {string} raw
 * @param {string} format
 * @returns {string}
 */
export function formatDateValue(raw, format) {
  const { year, month, day } = parseDateParts(raw)
  const replacements = {
    YYYY: String(year).padStart(4, '0'),
    YY: String(year).slice(-2).padStart(2, '0'),
    MM: pad2(month),
    M: String(month),
    DD: pad2(day),
    D: String(day),
  }
  return String(format).replace(/YYYY|YY|MM|DD|M|D/g, (tok) => replacements[tok])
}

/**
 * Resolve a variable key supporting direct own properties and safe dot-path traversal
 * (e.g. `steps.extract.matched_file`).
 * @param {Record<string, any>} vars
 * @param {string} key
 * @returns {{ found: boolean, value: any }}
 */
export function lookupVar(vars, key) {
  if (!vars || typeof vars !== 'object') return { found: false, value: undefined }
  if (Object.hasOwn(vars, key)) {
    return { found: true, value: vars[key] }
  }
  if (!key.includes('.')) {
    return { found: false, value: undefined }
  }
  const parts = key.split('.')
  let cur = vars
  for (const part of parts) {
    if (BLOCKED_PROPS.has(part)) return { found: false, value: undefined }
    if (cur === null || cur === undefined || typeof cur !== 'object') {
      return { found: false, value: undefined }
    }
    if (!Object.hasOwn(cur, part)) {
      return { found: false, value: undefined }
    }
    cur = cur[part]
  }
  return { found: true, value: cur }
}

/**
 * Expand `{{key}}` and `{{key:FORMAT}}` placeholders into structured literal/var tokens.
 * @param {string} str
 * @param {Record<string, any>} vars
 * @returns {Array<{ kind: 'literal' | 'var', text: string }>}
 */
export function expandTemplateTokens(str, vars) {
  if (typeof str !== 'string' || str.length === 0) return []
  /** @type {Array<{ kind: 'literal' | 'var', text: string }>} */
  const tokens = []
  const re = /\{\{\s*([A-Za-z0-9_.-]+)(?:\s*:\s*([^}]+?))?\s*\}\}/g
  let lastIndex = 0
  let match

  while ((match = re.exec(str)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'literal', text: str.slice(lastIndex, match.index) })
    }
    const key = match[1]
    const fmt = match[2]
    const hit = lookupVar(vars, key)
    if (!hit.found) {
      throw new TemplateError('TEMPLATE_UNKNOWN_VAR', `Unknown template variable: "{{${key}}}"`)
    }
    const rawStr = hit.value === undefined || hit.value === null ? '' : String(hit.value)
    const text = fmt ? formatDateValue(rawStr, fmt.trim()) : rawStr
    tokens.push({ kind: 'var', text })
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < str.length) {
    tokens.push({ kind: 'literal', text: str.slice(lastIndex) })
  }
  return tokens
}

/**
 * Expand `{{key}}` and `{{key:FORMAT}}` placeholders in a string.
 * @param {string} str
 * @param {Record<string, any>} vars
 * @returns {string}
 */
export function expandTemplate(str, vars) {
  if (typeof str !== 'string') return ''
  return expandTemplateTokens(str, vars).map((t) => t.text).join('')
}

/**
 * Safely expand a default template against baseVars; missing variables resolve to ''
 * so optional step captures never prevent a confirm checkpoint from displaying.
 * @param {any} defaultValue
 * @param {Record<string, any>} baseVars
 * @param {Date} now
 * @returns {any}
 */
export function resolveDefaultWithContext(defaultValue, baseVars, now = new Date()) {
  if (typeof defaultValue !== 'string') return defaultValue
  if (baseVars && defaultValue.includes('{{')) {
    return defaultValue.replace(/\{\{\s*([A-Za-z0-9_.-]+)(?:\s*:\s*([^}]+?))?\s*\}\}/g, (_m, key, fmt) => {
      const hit = lookupVar(baseVars, key)
      if (!hit.found || hit.value === undefined || hit.value === null) return ''
      const rawStr = String(hit.value)
      if (fmt) {
        try {
          return formatDateValue(rawStr, fmt.trim())
        } catch {
          return ''
        }
      }
      return rawStr
    })
  }
  return resolveDynamicDefault(defaultValue, now)
}

/**
 * Merge provided inputs with recipe dynamic defaults and validate required inputs.
 * When `activeStages` is provided as a Set, required checks apply only to global
 * inputs (no stage) or inputs belonging to an active stage.
 * @param {{ inputs?: Array<any> }} recipe
 * @param {Record<string, any>} rawInputs
 * @param {Date} [now=new Date()]
 * @param {boolean} [enforceRequired=true]
 * @param {Set<string> | null} [activeStages=null]
 * @param {Record<string, any> | null} [baseVars=null]
 * @returns {Record<string, any>}
 */
export function resolveInputValues(
  recipe,
  rawInputs = {},
  now = new Date(),
  enforceRequired = true,
  activeStages = null,
  baseVars = null,
) {
  /** @type {Record<string, any>} */
  const resolved = {}
  const provided = rawInputs && typeof rawInputs === 'object' ? rawInputs : {}

  for (const input of recipe.inputs ?? []) {
    const hasProvided = Object.hasOwn(provided, input.key) && provided[input.key] !== undefined && provided[input.key] !== null
    let value
    if (hasProvided) {
      value = provided[input.key]
    } else if (input.default !== undefined) {
      value = resolveDefaultWithContext(input.default, baseVars, now)
    } else if (input.type === 'boolean') {
      value = false
    } else {
      value = ''
    }

    if (input.type === 'boolean') {
      value = Boolean(value)
    } else {
      value = String(value)
    }

    const inScope = !activeStages || !input.stage || activeStages.has(input.stage)
    if (enforceRequired && inScope && input.required) {
      const empty = input.type === 'boolean' ? false : value.trim() === ''
      if (empty) {
        throw new TemplateError('TEMPLATE_MISSING_REQUIRED', `Required input "${input.label || input.key}" (${input.key}) is empty`)
      }
    }

    resolved[input.key] = value
  }
  return resolved
}

/**
 * Collect all non-empty secret string values from a recipe's resolved inputs
 * (including any confirm.inputs secrets merged into values).
 * Sorted longest-first to avoid leaking substrings during redaction.
 * @param {{ inputs?: Array<any>, steps?: Array<any> }} recipe
 * @param {Record<string, any>} values
 * @returns {string[]}
 */
export function collectSecrets(recipe, values) {
  const seen = new Set()
  const addFromList = (list) => {
    for (const input of list ?? []) {
      if (!input.secret) continue
      const val = values?.[input.key]
      if (typeof val === 'string' && val.length > 0) {
        seen.add(val)
      }
    }
  }
  addFromList(recipe?.inputs)
  for (const step of recipe?.steps ?? []) {
    if (step.type === 'confirm' && Array.isArray(step.inputs)) {
      addFromList(step.inputs)
    }
  }
  return [...seen].sort((a, b) => b.length - a.length)
}

/**
 * Replace all occurrences of secret values in a string with `***`.
 * @param {string} text
 * @param {readonly string[]} secretValues
 * @returns {string}
 */
export function redactText(text, secretValues) {
  if (typeof text !== 'string' || !secretValues || secretValues.length === 0) return text
  let out = text
  for (const secret of secretValues) {
    if (secret && secret.length > 0 && out.includes(secret)) {
      out = out.split(secret).join('***')
    }
  }
  return out
}

/**
 * Deeply redact secret values inside plain JSON-compatible structures.
 * @param {any} value
 * @param {readonly string[]} secretValues
 * @returns {any}
 */
export function redactObject(value, secretValues) {
  if (!secretValues || secretValues.length === 0) return value
  if (typeof value === 'string') return redactText(value, secretValues)
  if (Array.isArray(value)) return value.map((item) => redactObject(item, secretValues))
  if (value && typeof value === 'object') {
    /** @type {Record<string, any>} */
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactObject(v, secretValues)
    }
    return out
  }
  return value
}
