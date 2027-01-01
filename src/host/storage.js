/**
 * External user-data storage manager for dsh-taskkit.
 *
 * All user data lives strictly outside the plugin source directory and any Git repo:
 *   <dataDir>/recipes/   — declarative .yaml / .yml / .json workflow recipes
 *   <dataDir>/state.json — last non-secret inputs & UI collapse preferences
 *   <dataDir>/history/   — per-recipe run history (auto-pruned, default 30)
 *   <dataDir>/backups/   — raw original-byte backups for patch_file & crash recovery
 *
 * The settings pointer itself lives at ~/.dsh-taskkit/settings.json (overridable in tests).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { parseRecipeSource } from '../core/recipe.js'
import { DEFAULT_DATA_DIR, isSameOrInside, makeWritePolicy, resolveCanonicalPath, stripSecretInputs, validateExternalDataDir } from '../core/safety.js'
import {
  SAMPLE_RECIPE_FILENAME,
  SAMPLE_TARGET_FILENAME,
  createSampleConfigXml,
  createSampleRecipeYaml,
} from '../core/sample.js'
import { normalizeEncoding } from '../core/encoding.js'

const RECIPE_EXTS = new Set(['.yaml', '.yml', '.json'])
const DEFAULT_HISTORY_LIMIT = 30
const MAX_HISTORY_LIMIT = 100

function sanitizeFilename(raw) {
  return String(raw ?? 'item')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item'
}

function defaultSettings() {
  return {
    dataDir: DEFAULT_DATA_DIR,
    defaultEncoding: process.platform === 'win32' ? 'auto' : 'utf-8',
    historyLimit: DEFAULT_HISTORY_LIMIT,
  }
}

export class StorageManager {
  /**
   * @param {{
   *   ctxFs: any,
   *   pluginRootDir: string,
   *   settingsFilePath?: string,
   *   defaultDataDir?: string,
   * }} options
   */
  constructor({ ctxFs, pluginRootDir, settingsFilePath, defaultDataDir }) {
    this.ctxFs = ctxFs
    this.pluginRootDir = path.resolve(pluginRootDir)
    this.defaultDataDir = defaultDataDir ? path.resolve(defaultDataDir) : DEFAULT_DATA_DIR
    this.settingsFilePath = settingsFilePath
      ? path.resolve(settingsFilePath)
      : path.join(DEFAULT_DATA_DIR, 'settings.json')
    this.settings = {
      ...defaultSettings(),
      dataDir: this.defaultDataDir,
    }
  }

  /** @returns {{ dataDir: string, recipesDir: string, backupsDir: string, historyDir: string, stateFile: string, sampleDir: string }} */
  getPaths() {
    const dataDir = this.settings.dataDir
    return {
      dataDir,
      recipesDir: path.join(dataDir, 'recipes'),
      backupsDir: path.join(dataDir, 'backups'),
      historyDir: path.join(dataDir, 'history'),
      stateFile: path.join(dataDir, 'state.json'),
      sampleDir: path.join(dataDir, 'sample-workspace'),
    }
  }

  /** @returns {{ dataDir: string, defaultEncoding: string, historyLimit: number }} */
  getSettings() {
    return { ...this.settings }
  }

  async ensureDirectories() {
    const paths = this.getPaths()
    await fs.mkdir(paths.dataDir, { recursive: true })
    await fs.mkdir(paths.recipesDir, { recursive: true })
    await fs.mkdir(paths.backupsDir, { recursive: true })
    await fs.mkdir(paths.historyDir, { recursive: true })
  }

  /**
   * Load settings.json (if present), validate dataDir safety, and ensure subdirectories exist.
   * @returns {Promise<{ dataDir: string, defaultEncoding: string, historyLimit: number }>}
   */
  async load() {
    const base = {
      ...defaultSettings(),
      dataDir: this.defaultDataDir,
    }
    try {
      const target = await this.ctxFs.resolve(this.settingsFilePath)
      const stat = await this.ctxFs.stat(target)
      if (stat && stat.type === 'file') {
        const raw = await this.ctxFs.readText(target)
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') {
          if (typeof parsed.dataDir === 'string' && parsed.dataDir.trim() !== '') {
            base.dataDir = validateExternalDataDir(parsed.dataDir, this.pluginRootDir)
          }
          if (typeof parsed.defaultEncoding === 'string' && parsed.defaultEncoding.trim() !== '') {
            const enc = normalizeEncoding(parsed.defaultEncoding)
            if (enc === 'auto' || enc === 'utf-8' || enc === 'gbk' || enc === 'gb18030') {
              base.defaultEncoding = enc
            }
          }
          if (parsed.historyLimit !== undefined) {
            const lim = Math.round(Number(parsed.historyLimit))
            if (Number.isInteger(lim) && lim >= 1 && lim <= MAX_HISTORY_LIMIT) {
              base.historyLimit = lim
            }
          }
        }
      }
    } catch (error) {
      // If a stored custom dataDir violates safety, rethrow only when it's a SafetyError.
      if (error && error.name === 'SafetyError') {
        base.dataDir = validateExternalDataDir(this.defaultDataDir, this.pluginRootDir)
      }
    }

    // Validate final dataDir strictly.
    base.dataDir = validateExternalDataDir(base.dataDir, this.pluginRootDir)
    this.settings = base
    await this.ensureDirectories()
    return this.getSettings()
  }

  /**
   * Validate and persist updated settings.
   * @param {{ dataDir?: string, defaultEncoding?: string, historyLimit?: number }} patch
   * @returns {Promise<{ settings: object, paths: object, dataDirChanged: boolean }>}
   */
  async saveSettings(patch = {}) {
    const prevDataDir = this.settings.dataDir
    const next = { ...this.settings }

    if (patch.dataDir !== undefined) {
      next.dataDir = validateExternalDataDir(patch.dataDir, this.pluginRootDir)
    }
    if (patch.defaultEncoding !== undefined) {
      const enc = normalizeEncoding(patch.defaultEncoding)
      if (!['auto', 'utf-8', 'gbk', 'gb18030'].includes(enc)) {
        throw new Error(`Unsupported default terminal encoding: ${patch.defaultEncoding}`)
      }
      next.defaultEncoding = enc
    }
    if (patch.historyLimit !== undefined) {
      const lim = Math.round(Number(patch.historyLimit))
      if (!Number.isInteger(lim) || lim < 1 || lim > MAX_HISTORY_LIMIT) {
        throw new Error(`History limit must be an integer between 1 and ${MAX_HISTORY_LIMIT}`)
      }
      next.historyLimit = lim
    }

    this.settings = next
    await this.ensureDirectories()
    const settingsDir = path.dirname(this.settingsFilePath)
    await fs.mkdir(settingsDir, { recursive: true })
    const target = await this.ctxFs.resolve(this.settingsFilePath)
    await this.ctxFs.writeText(target, JSON.stringify(next, null, 2) + '\n', undefined, undefined, makeWritePolicy(settingsDir))

    return {
      settings: this.getSettings(),
      paths: this.getPaths(),
      dataDirChanged: prevDataDir !== next.dataDir,
    }
  }

  /**
   * Scan recipes/ directory and parse all .yaml / .yml / .json recipe files.
   * @returns {Promise<{ recipes: object[], parseErrors: Array<{ fileName: string, filePath: string, message: string }> }>}
   */
  async loadRecipes() {
    await this.ensureDirectories()
    const { recipesDir } = this.getPaths()
    const dirTarget = await this.ctxFs.resolve(recipesDir)
    const entries = await this.ctxFs.listDir(dirTarget)

    const recipes = []
    const parseErrors = []
    const seenIds = new Set()

    for (const entry of entries) {
      if (entry.type !== 'file') continue
      const ext = path.extname(entry.name).toLowerCase()
      if (!RECIPE_EXTS.has(ext)) continue
      const filePath = path.join(recipesDir, entry.name)
      try {
        const text = await this.ctxFs.readText(entry.target)
        const recipe = parseRecipeSource(text, filePath)
        if (seenIds.has(recipe.id)) {
          parseErrors.push({
            fileName: entry.name,
            filePath,
            message: `Duplicate recipe id "${recipe.id}"`,
          })
          continue
        }
        seenIds.add(recipe.id)
        recipes.push(recipe)
      } catch (error) {
        parseErrors.push({
          fileName: entry.name,
          filePath,
          message: error instanceof Error ? error.message : String(error),
        })
      }
    }

    recipes.sort((a, b) => {
      const g = (a.group || '').localeCompare(b.group || '')
      if (g !== 0) return g
      return a.name.localeCompare(b.name)
    })

    return { recipes, parseErrors }
  }

  /**
   * Read state.json (last non-secret inputs and collapsed groups).
   * @returns {Promise<{ inputsByRecipe: Record<string, Record<string, any>>, collapsedGroups: string[] }>}
   */
  async loadState() {
    const { stateFile } = this.getPaths()
    try {
      const target = await this.ctxFs.resolve(stateFile)
      const stat = await this.ctxFs.stat(target)
      if (!stat || stat.type !== 'file') {
        return { inputsByRecipe: {}, collapsedGroups: [] }
      }
      const parsed = JSON.parse(await this.ctxFs.readText(target))
      return {
        inputsByRecipe: parsed && typeof parsed.inputsByRecipe === 'object' && parsed.inputsByRecipe ? parsed.inputsByRecipe : {},
        collapsedGroups: Array.isArray(parsed?.collapsedGroups) ? parsed.collapsedGroups.map(String) : [],
      }
    } catch {
      return { inputsByRecipe: {}, collapsedGroups: [] }
    }
  }

  /**
   * Save full state.json.
   * @param {{ inputsByRecipe: Record<string, Record<string, any>>, collapsedGroups: string[] }} state
   */
  async saveState(state) {
    await this.ensureDirectories()
    const { stateFile } = this.getPaths()
    const target = await this.ctxFs.resolve(stateFile)
    const payload = {
      inputsByRecipe: state?.inputsByRecipe && typeof state.inputsByRecipe === 'object' ? state.inputsByRecipe : {},
      collapsedGroups: Array.isArray(state?.collapsedGroups) ? [...new Set(state.collapsedGroups.map(String))] : [],
    }
    await this.ctxFs.writeText(target, JSON.stringify(payload, null, 2) + '\n', undefined, undefined, makeWritePolicy(this.settings.dataDir))
  }

  /**
   * Persist a recipe's last non-secret input values into state.json.
   * Secret inputs are ALWAYS stripped before writing.
   * @param {object} recipe
   * @param {Record<string, any>} inputValues
   */
  async rememberInputs(recipe, inputValues) {
    const state = await this.loadState()
    const safeInputs = stripSecretInputs(recipe, inputValues)
    state.inputsByRecipe[recipe.id] = safeInputs
    await this.saveState(state)
    return state
  }

  /**
   * Persist collapsed group preferences.
   * @param {string[]} collapsedGroups
   */
  async saveCollapsedGroups(collapsedGroups) {
    const state = await this.loadState()
    state.collapsedGroups = Array.isArray(collapsedGroups) ? [...new Set(collapsedGroups.map(String))] : []
    await this.saveState(state)
    return state
  }

  /**
   * @param {string} recipeId
   * @returns {string}
   */
  historyFilePath(recipeId) {
    return path.join(this.getPaths().historyDir, `${sanitizeFilename(recipeId)}.json`)
  }

  /**
   * Read saved run history for a recipe (newest first).
   * @param {string} recipeId
   * @returns {Promise<object[]>}
   */
  async loadHistory(recipeId) {
    const filePath = this.historyFilePath(recipeId)
    try {
      const target = await this.ctxFs.resolve(filePath)
      const stat = await this.ctxFs.stat(target)
      if (!stat || stat.type !== 'file') return []
      const parsed = JSON.parse(await this.ctxFs.readText(target))
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }

  /**
   * Append a redacted run record to history/<recipeId>.json and prune to historyLimit.
   * Secret inputs are ALWAYS stripped before writing.
   * @param {object} recipe
   * @param {object} entry
   * @returns {Promise<object[]>}
   */
  async appendHistory(recipe, entry) {
    await this.ensureDirectories()
    const existing = await this.loadHistory(recipe.id)
    const sanitizedEntry = {
      ...entry,
      inputs: stripSecretInputs(recipe, entry.inputs ?? {}),
    }
    const next = [sanitizedEntry, ...existing].slice(0, this.settings.historyLimit)
    const filePath = this.historyFilePath(recipe.id)
    const target = await this.ctxFs.resolve(filePath)
    await this.ctxFs.writeText(target, JSON.stringify(next, null, 2) + '\n', undefined, undefined, makeWritePolicy(this.settings.dataDir))
    return next
  }

  /**
   * Compute last successful run timestamp per recipeId from history/.
   * @param {object[]} recipes
   * @returns {Promise<Record<string, string | null>>}
   */
  async loadLastSuccessByRecipe(recipes) {
    /** @type {Record<string, string | null>} */
    const map = {}
    for (const recipe of recipes) {
      const list = await this.loadHistory(recipe.id)
      const hit = list.find((item) => item && item.status === 'succeeded' && item.finishedAt)
      map[recipe.id] = hit ? hit.finishedAt : null
    }
    return map
  }

  /**
   * Compute last resolved outputs array per recipeId from the most recent
   * succeeded history entry that recorded outputs.
   * @param {object[]} recipes
   * @returns {Promise<Record<string, object[]>>}
   */
  async loadLastOutputsByRecipe(recipes) {
    /** @type {Record<string, object[]>} */
    const map = {}
    for (const recipe of recipes) {
      const list = await this.loadHistory(recipe.id)
      const hit = list.find((item) => item && item.status === 'succeeded' && Array.isArray(item.outputs) && item.outputs.length > 0)
      map[recipe.id] = hit ? hit.outputs : []
    }
    return map
  }

  /**
   * Remove saved non-secret inputs (state.json) and history file (history/<recipeId>.json)
   * for a recipe. Used when deleting or resetting a workflow so recreating the same id starts clean.
   * @param {string} recipeId
   */
  async clearRecipeData(recipeId) {
    try {
      const state = await this.loadState()
      if (state.inputsByRecipe && Object.hasOwn(state.inputsByRecipe, recipeId)) {
        delete state.inputsByRecipe[recipeId]
        await this.saveState(state)
      }
    } catch {
      // Non-fatal state cleanup
    }

    try {
      const histPath = this.historyFilePath(recipeId)
      const histTarget = await this.ctxFs.resolve(histPath)
      const stat = await this.ctxFs.stat(histTarget)
      if (stat && stat.type === 'file') {
        await this.ctxFs.deleteFile(histTarget, undefined, undefined, makeWritePolicy(this.settings.dataDir))
      }
    } catch {
      // Non-fatal history cleanup
    }
  }

  /**
   * Write the 100% sanitized sample recipe and fresh sample XML target file into external dataDir.
   * Also clears stale sample state/history so reset always starts from a clean slate.
   * @returns {Promise<{ recipePath: string, sampleTargetPath: string }>}
   */
  async writeSampleRecipe() {
    await this.ensureDirectories()
    const { recipesDir, sampleDir } = this.getPaths()
    await fs.mkdir(sampleDir, { recursive: true })
    await fs.mkdir(path.join(sampleDir, 'exports'), { recursive: true })

    const policy = makeWritePolicy(this.settings.dataDir)
    const sampleTargetPath = path.join(sampleDir, SAMPLE_TARGET_FILENAME)
    const targetRef = await this.ctxFs.resolve(sampleTargetPath)
    await this.ctxFs.writeText(targetRef, createSampleConfigXml(), undefined, undefined, policy)

    const recipePath = path.join(recipesDir, SAMPLE_RECIPE_FILENAME)
    const recipeRef = await this.ctxFs.resolve(recipePath)
    await this.ctxFs.writeText(recipeRef, createSampleRecipeYaml(sampleDir), undefined, undefined, policy)

    await this.clearRecipeData('sample-monthly-report')

    return { recipePath, sampleTargetPath }
  }

  /**
   * Update a recipe file's top-level `group` field in place while preserving
   * comments, encoding, and CRLF/LF line endings.
   * @param {object} recipe
   * @param {string} nextGroup
   * @returns {Promise<{ filePath: string, group: string }>}
   */
  async updateRecipeGroup(recipe, nextGroup) {
    const trimmed = String(nextGroup ?? '').trim()
    const filePath = recipe.filePath
    const ext = path.extname(filePath).toLowerCase()
    const { recipesDir } = this.getPaths()
    const target = await this.ctxFs.resolve(filePath)
    const raw = await this.ctxFs.readText(target)
    const policy = makeWritePolicy(recipesDir)

    let updated
    if (ext === '.json') {
      const obj = JSON.parse(raw)
      if (trimmed) obj.group = trimmed
      else delete obj.group
      const eol = raw.includes('\r\n') ? '\r\n' : '\n'
      updated = JSON.stringify(obj, null, 2).replace(/\n/g, eol) + eol
    } else if (ext === '.yaml' || ext === '.yml') {
      const hasBom = raw.charCodeAt(0) === 0xfeff
      const body = hasBom ? raw.slice(1) : raw
      const eol = body.includes('\r\n') ? '\r\n' : '\n'
      const lines = body.replace(/\r\n/g, '\n').split('\n')
      const yamlVal = `'${trimmed.replace(/'/g, "''")}'`
      const groupIdx = lines.findIndex((l) => /^group\s*:/.test(l))

      if (groupIdx !== -1) {
        if (trimmed) {
          lines[groupIdx] = `group: ${yamlVal}`
        } else {
          lines.splice(groupIdx, 1)
        }
      } else if (trimmed) {
        const nameIdx = lines.findIndex((l) => /^name\s*:/.test(l))
        if (nameIdx !== -1) {
          lines.splice(nameIdx + 1, 0, `group: ${yamlVal}`)
        } else {
          let insertAt = 0
          while (insertAt < lines.length && (lines[insertAt].trim() === '' || lines[insertAt].trim().startsWith('#') || lines[insertAt].trim() === '---')) {
            insertAt++
          }
          lines.splice(insertAt, 0, `group: ${yamlVal}`)
        }
      }
      updated = (hasBom ? '\ufeff' : '') + lines.join(eol)
    } else {
      throw new Error(`Unsupported recipe extension "${ext}"`)
    }

    await this.ctxFs.writeText(target, updated, undefined, undefined, policy)
    return { filePath, group: trimmed }
  }

  /**
   * Safely delete a recipe file strictly confined inside external recipes/.
   * Never touches user scripts, workdirs, or outputs.
   * @param {object} recipe
   * @returns {Promise<{ deletedPath: string }>}
   */
  async deleteRecipeFile(recipe) {
    const { recipesDir } = this.getPaths()
    const filePath = path.resolve(recipe.filePath)
    if (!isSameOrInside(filePath, recipesDir) || !isSameOrInside(resolveCanonicalPath(filePath), resolveCanonicalPath(recipesDir))) {
      throw new Error(`Refusing to delete recipe file outside recipes directory: "${filePath}"`)
    }
    const target = await this.ctxFs.resolve(filePath)
    await this.ctxFs.deleteFile(target, undefined, undefined, makeWritePolicy(recipesDir))

    await this.clearRecipeData(recipe.id)

    return { deletedPath: filePath }
  }
}
