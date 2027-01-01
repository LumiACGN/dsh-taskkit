/**
 * Security & repository-isolation guards for dsh-taskkit.
 *
 * Ensures user recipes, state, history, and file backups are NEVER stored inside
 * the plugin source directory or any Git repository.
 */
import { existsSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DEFAULT_DATA_DIR = path.join(os.homedir(), '.dsh-taskkit')

export const DANGEROUS_ENV_KEYS = new Set([
  'NODE_OPTIONS',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'BASH_ENV',
  'ENV',
  'PROMPT_COMMAND',
  'IFS',
  'COMSPEC',
])

const MAX_REGEX_LENGTH = 2000

export class SafetyError extends Error {
  /**
   * @param {'DATA_DIR_NOT_ABSOLUTE' | 'DATA_DIR_INSIDE_PLUGIN' | 'DATA_DIR_INSIDE_GIT_REPO' | 'UNSAFE_REGEX' | 'ENV_VAR_BLOCKED'} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message)
    this.name = 'SafetyError'
    this.code = code
  }
}

/**
 * Return true when an environment variable name can hijack runtime/loader execution.
 * @param {string} key
 * @returns {boolean}
 */
export function isDangerousEnvKey(key) {
  return DANGEROUS_ENV_KEYS.has(String(key ?? '').trim().toUpperCase())
}

/**
 * Reject obviously unsafe/ReDoS-prone regex patterns (nested quantifiers or extreme length).
 * @param {string} pattern
 * @param {string} [label='regex']
 */
export function assertSafeRegexPattern(pattern, label = 'regex') {
  if (typeof pattern !== 'string') {
    throw new SafetyError('UNSAFE_REGEX', `${label} must be a string.`)
  }
  if (pattern.length > MAX_REGEX_LENGTH) {
    throw new SafetyError('UNSAFE_REGEX', `${label} exceeds maximum length (${MAX_REGEX_LENGTH} characters).`)
  }
  // Reject groups containing an unbounded quantifier that are themselves quantified: e.g. (a+)+, (a*)*, (\w+)+, (a|aa)+
  const nestedQuantifier = /\([^()\\]*(?:\\.[^()\\]*)*[+*][^()\\]*(?:\\.[^()\\]*)*\)[+*{]/
  if (nestedQuantifier.test(pattern)) {
    throw new SafetyError(
      'UNSAFE_REGEX',
      `${label} contains nested quantifiers which may cause catastrophic backtracking (ReDoS): "${pattern}"`,
    )
  }
  const doubleQuantifiedAlt = /\([^()]*\|[^()]*\)[+*{]\s*[+*{]/
  if (doubleQuantifiedAlt.test(pattern)) {
    throw new SafetyError(
      'UNSAFE_REGEX',
      `${label} contains nested alternation quantifiers which may cause catastrophic backtracking (ReDoS): "${pattern}"`,
    )
  }
}

/**
 * Expand a leading `~`, `~/`, or `~\` to the current user's home directory.
 * @param {string} inputPath
 * @returns {string}
 */
export function expandHomePath(inputPath) {
  const s = String(inputPath ?? '').trim()
  if (s === '~') return os.homedir()
  if (s.startsWith('~/') || s.startsWith('~\\')) {
    return path.join(os.homedir(), s.slice(2))
  }
  return s
}

/**
 * Resolve real path using the deepest existing ancestor + remaining path segments.
 * @param {string} targetPath
 * @returns {string}
 */
export function resolveCanonicalPath(targetPath) {
  const abs = path.resolve(targetPath)
  const remainder = []
  let cur = abs
  while (true) {
    if (existsSync(cur)) {
      try {
        const real = realpathSync(cur)
        return remainder.length === 0 ? real : path.join(real, ...remainder.reverse())
      } catch {
        // Fall back to resolved path if realpath fails
      }
      break
    }
    const parent = path.dirname(cur)
    if (parent === cur) break
    remainder.push(path.basename(cur))
    cur = parent
  }
  return abs
}

/**
 * Check if candidate equals parent or is strictly inside parent.
 * Case-insensitive on Windows.
 * @param {string} candidate
 * @param {string} parent
 * @returns {boolean}
 */
export function isSameOrInside(candidate, parent) {
  const normCandidate = path.resolve(candidate)
  const normParent = path.resolve(parent)
  const a = process.platform === 'win32' ? normCandidate.toLowerCase() : normCandidate
  const b = process.platform === 'win32' ? normParent.toLowerCase() : normParent
  if (a === b) return true
  const prefix = b.endsWith(path.sep) ? b : b + path.sep
  return a.startsWith(prefix)
}

/**
 * Validate that a candidate data directory is strictly external to both
 * the plugin source tree and any Git repository.
 * @param {string} candidatePath
 * @param {string} pluginRootDir
 * @returns {string} Normalized absolute path
 */
export function validateExternalDataDir(candidatePath, pluginRootDir) {
  const expanded = expandHomePath(candidatePath)
  if (!expanded || !path.isAbsolute(expanded)) {
    throw new SafetyError(
      'DATA_DIR_NOT_ABSOLUTE',
      `Data directory must be an absolute path (got "${String(candidatePath)}").`,
    )
  }

  const canonical = resolveCanonicalPath(expanded)
  const pluginCanonical = resolveCanonicalPath(pluginRootDir)

  if (isSameOrInside(canonical, pluginCanonical) || isSameOrInside(pluginCanonical, canonical)) {
    throw new SafetyError(
      'DATA_DIR_INSIDE_PLUGIN',
      `Data directory "${canonical}" cannot be inside or contain the plugin source directory "${pluginCanonical}".`,
    )
  }

  // Walk candidate and every ancestor checking for a `.git` file or directory.
  let cur = canonical
  while (true) {
    const gitMarker = path.join(cur, '.git')
    if (existsSync(gitMarker)) {
      throw new SafetyError(
        'DATA_DIR_INSIDE_GIT_REPO',
        `Data directory "${canonical}" cannot be inside a Git repository (found "${gitMarker}").`,
      )
    }
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }

  return path.resolve(expanded)
}

/**
 * Return a shallow copy of inputValues with every secret input key removed
 * (covering both top-level `inputs` and mid-run `confirm.inputs`).
 * Used before writing state.json and history/ files.
 * @param {{ inputs?: Array<{ key: string, secret?: boolean }>, steps?: Array<any> }} recipe
 * @param {Record<string, any>} inputValues
 * @returns {Record<string, any>}
 */
export function stripSecretInputs(recipe, inputValues) {
  /** @type {Record<string, any>} */
  const out = {}
  const secretKeys = new Set()
  const addSecrets = (list) => {
    for (const input of list ?? []) {
      if (input?.secret === true && input.key) secretKeys.add(input.key)
    }
  }
  addSecrets(recipe?.inputs)
  for (const step of recipe?.steps ?? []) {
    if (step?.type === 'confirm' && Array.isArray(step.inputs)) {
      addSecrets(step.inputs)
    }
  }
  for (const [k, v] of Object.entries(inputValues ?? {})) {
    if (secretKeys.has(k)) continue
    out[k] = v
  }
  return out
}

function resolvePhysicalRoot(dirPath) {
  const abs = path.resolve(dirPath)
  try {
    return realpathSync.native(abs)
  } catch {
    return abs
  }
}

/**
 * Build an explicit DSH `SandboxExecutionPolicy` scoped to the exact target
 * directory (and optional extra source directories, e.g. for `moveFile`).
 * Required when running under `@deepseek-ai/dsh-fs-sandbox`, whose default
 * fallback policy confines writes to the LLM session workspace.
 * @param {string} rootDir
 * @param {readonly string[]} [extraDirs=[]]
 * @returns {{ mode: 'workspace-write', workspaceRoot: string, additionalWritableRoots?: string[] }}
 */
export function makeWritePolicy(rootDir, extraDirs = []) {
  const workspaceRoot = resolvePhysicalRoot(rootDir)
  const normKey = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
  const seen = new Set([normKey(workspaceRoot)])
  const additionalWritableRoots = []

  for (const dir of extraDirs) {
    if (!dir) continue
    const physical = resolvePhysicalRoot(dir)
    const key = normKey(physical)
    if (seen.has(key)) continue
    seen.add(key)
    additionalWritableRoots.push(physical)
  }

  return additionalWritableRoots.length > 0
    ? { mode: 'workspace-write', workspaceRoot, additionalWritableRoots }
    : { mode: 'workspace-write', workspaceRoot }
}
