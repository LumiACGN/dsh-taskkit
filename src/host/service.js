/**
 * Host service wiring for dsh-taskkit.
 *
 * Bridges Host capabilities (ctx.fs, ctx.subprocess, ctx.desktopFiles) to the
 * static Client UI exclusively through DSH 0.4.0-rc.2's owner-authenticated
 * exact Fetch routes on ctx.connection:
 *   - POST /api/dsh-taskkit/rpc    (unary JSON RPC)
 *   - GET  /api/dsh-taskkit/events (streaming NDJSON push events)
 */
import path from 'node:path'
import { listResidualBackups, restoreAllResidualBackups, restoreBackupRecord } from './patcher.js'
import { WorkflowRunner, dryRunRecipe } from './runner.js'
import { StorageManager } from './storage.js'

export const RPC_PATH = '/api/dsh-taskkit/rpc'
export const EVENTS_PATH = '/api/dsh-taskkit/events'

const WATCH_DEBOUNCE_MS = 250

const NDJSON_HEADERS = {
  'content-type': 'application/x-ndjson; charset=utf-8',
  'cache-control': 'no-store, no-transform',
  'x-content-type-options': 'nosniff',
}

function jsonOk(value) {
  return Response.json({ ok: true, value })
}

function jsonError(code, message, status = 200) {
  return Response.json({ ok: false, error: { code, message } }, { status })
}

/**
 * Resolve and validate a Host-visible path via ctx.fs, then open or reveal it
 * via ctx.desktopFiles per DSH_HOST_NOTES.md §2.3.
 */
async function openWithDesktopFiles(ctx, targetPath, action) {
  const files = ctx.fs
  const desktop = ctx.get?.('desktopFiles')
  if (!desktop) {
    throw Object.assign(new Error('desktopFiles service is not available in this DSH deployment'), { code: 'DESKTOP_UNAVAILABLE' })
  }
  const host = desktop.hostDesktop()
  if (!desktop.canOpen() || !host?.available) {
    throw Object.assign(new Error('Native desktop file manager is unavailable in this deployment'), { code: 'DESKTOP_UNAVAILABLE' })
  }
  const resolvedTarget = await files.resolve(targetPath)
  const stat = await files.stat(resolvedTarget)
  if (!stat) {
    throw Object.assign(new Error(`Path does not exist: "${targetPath}"`), { code: 'PATH_NOT_FOUND' })
  }
  const processPath = files.processPath(resolvedTarget)
  const hostPath = files.processPathFromHostPath(processPath)
  if (hostPath === undefined) {
    throw Object.assign(new Error('Path is not mapped on the Host local filesystem'), { code: 'PATH_NOT_LOCAL' })
  }
  const req = action === 'reveal' ? { path: hostPath, action: 'reveal' } : { path: hostPath }
  return desktop.open(req, AbortSignal.timeout(10_000))
}

function isDesktopAvailable(ctx) {
  try {
    const desktop = ctx.get?.('desktopFiles')
    if (!desktop) return false
    const host = desktop.hostDesktop()
    return Boolean(desktop.canOpen() && host?.available)
  } catch {
    return false
  }
}

/**
 * Install the complete dsh-taskkit Host service on a Cordis context.
 * @param {any} ctx
 * @param {{
 *   pluginRootDir: string,
 *   settingsFilePath?: string,
 *   defaultDataDir?: string,
 * }} options
 */
export function installTaskkitHost(ctx, options) {
  const pluginRootDir = path.resolve(options.pluginRootDir)
  const storage = new StorageManager({
    ctxFs: ctx.fs,
    pluginRootDir,
    settingsFilePath: options.settingsFilePath,
    defaultDataDir: options.defaultDataDir,
  })

  /** @type {Set<{ send: (evt: object) => void, close: () => void }>} */
  const subscribers = new Set()
  /** @type {object[]} */
  let cachedRecipes = []
  /** @type {object[]} */
  let cachedParseErrors = []
  let initialized = false
  let disposed = false

  /** @type {AbortController | null} */
  let watchController = null
  /** @type {(() => Promise<void>) | null} */
  let watchClose = null
  /** @type {ReturnType<typeof setTimeout> | null} */
  let watchDebounce = null

  const emit = (event) => {
    for (const sub of subscribers) {
      sub.send(event)
    }
  }

  const runner = new WorkflowRunner({
    ctxFs: ctx.fs,
    ctxSubprocess: ctx.subprocess,
    storage,
    emit,
  })

  async function ensureLoaded() {
    if (!initialized) {
      await storage.load()
      const loaded = await storage.loadRecipes()
      cachedRecipes = loaded.recipes
      cachedParseErrors = loaded.parseErrors
      initialized = true
      void startRecipeWatcher()
    }
  }

  async function reloadRecipesAndEmit(notify = true) {
    const prevIds = new Set(cachedRecipes.map((r) => r.id))
    const loaded = await storage.loadRecipes()
    cachedRecipes = loaded.recipes
    cachedParseErrors = loaded.parseErrors
    const nextIds = new Set(cachedRecipes.map((r) => r.id))
    const removedRecipeIds = [...prevIds].filter((id) => !nextIds.has(id))
    for (const rid of removedRecipeIds) {
      if (!runner.activeByRecipe.has(rid)) {
        runner.clearRecipeRuns(rid)
      }
    }
    if (notify) {
      const lastSuccessByRecipe = await storage.loadLastSuccessByRecipe(cachedRecipes)
      const lastOutputsByRecipe = await storage.loadLastOutputsByRecipe(cachedRecipes)
      emit({
        type: 'recipes:changed',
        recipes: cachedRecipes,
        parseErrors: cachedParseErrors,
        removedRecipeIds,
        lastSuccessByRecipe,
        lastOutputsByRecipe,
      })
    }
    return loaded
  }

  async function stopRecipeWatcher() {
    if (watchDebounce) {
      clearTimeout(watchDebounce)
      watchDebounce = null
    }
    const ctrl = watchController
    const close = watchClose
    watchController = null
    watchClose = null
    if (ctrl) ctrl.abort()
    if (close) {
      await Promise.resolve(close()).catch(() => {})
    }
  }

  async function startRecipeWatcher() {
    await stopRecipeWatcher()
    if (disposed || typeof ctx.fs?.watch !== 'function') return
    const { recipesDir } = storage.getPaths()
    const ctrl = new AbortController()
    watchController = ctrl
    try {
      const dirTarget = await ctx.fs.resolve(recipesDir)
      const close = await ctx.fs.watch(
        dirTarget,
        (err) => {
          if (err || disposed) return
          if (watchDebounce) clearTimeout(watchDebounce)
          watchDebounce = setTimeout(() => {
            watchDebounce = null
            if (!disposed) {
              void reloadRecipesAndEmit(true).catch(() => {})
            }
          }, WATCH_DEBOUNCE_MS)
          if (typeof watchDebounce.unref === 'function') watchDebounce.unref()
        },
        ctrl.signal,
      )
      if (ctrl.signal.aborted || disposed) {
        await Promise.resolve(close()).catch(() => {})
        return
      }
      watchClose = close
    } catch {
      // Watcher is best-effort; manual refresh always remains available.
    }
  }

  function findRecipe(recipeId) {
    const recipe = cachedRecipes.find((r) => r.id === recipeId)
    if (!recipe) {
      throw Object.assign(new Error(`Recipe not found: "${String(recipeId)}"`), { code: 'RECIPE_NOT_FOUND' })
    }
    return recipe
  }

  async function handleRpc(method, params = {}) {
    await ensureLoaded()

    switch (method) {
      case 'bootstrap': {
        const loaded = await reloadRecipesAndEmit(false)
        const state = await storage.loadState()
        const lastSuccessByRecipe = await storage.loadLastSuccessByRecipe(loaded.recipes)
        const lastOutputsByRecipe = await storage.loadLastOutputsByRecipe(loaded.recipes)
        const residualBackups = await listResidualBackups(ctx.fs, storage.getPaths().backupsDir)
        return {
          settings: storage.getSettings(),
          paths: storage.getPaths(),
          recipes: loaded.recipes,
          parseErrors: loaded.parseErrors,
          state,
          lastSuccessByRecipe,
          lastOutputsByRecipe,
          residualBackups,
          activeRuns: runner.listActiveRuns(),
          desktopAvailable: isDesktopAvailable(ctx),
          canPickDirectory: Boolean(ctx.get?.('directoryPicker')?.capability?.()?.kind === 'native'),
        }
      }

      case 'refreshRecipes': {
        const loaded = await reloadRecipesAndEmit(false)
        const lastSuccessByRecipe = await storage.loadLastSuccessByRecipe(loaded.recipes)
        const lastOutputsByRecipe = await storage.loadLastOutputsByRecipe(loaded.recipes)
        const residualBackups = await listResidualBackups(ctx.fs, storage.getPaths().backupsDir)
        return {
          recipes: loaded.recipes,
          parseErrors: loaded.parseErrors,
          lastSuccessByRecipe,
          lastOutputsByRecipe,
          residualBackups,
        }
      }

      case 'saveSettings': {
        const res = await storage.saveSettings(params)
        if (res.dataDirChanged) {
          await startRecipeWatcher()
        }
        const loaded = await reloadRecipesAndEmit(true)
        const state = await storage.loadState()
        const lastSuccessByRecipe = await storage.loadLastSuccessByRecipe(loaded.recipes)
        const lastOutputsByRecipe = await storage.loadLastOutputsByRecipe(loaded.recipes)
        const residualBackups = await listResidualBackups(ctx.fs, storage.getPaths().backupsDir)
        return {
          ...res,
          state,
          activeRuns: runner.listActiveRuns(),
          recipes: loaded.recipes,
          parseErrors: loaded.parseErrors,
          lastSuccessByRecipe,
          lastOutputsByRecipe,
          residualBackups,
        }
      }

      case 'createSampleRecipe': {
        if (runner.activeByRecipe.has('sample-monthly-report')) {
          throw Object.assign(
            new Error('Cannot reset sample workflow while it is running'),
            { code: 'RUN_BUSY' },
          )
        }
        const created = await storage.writeSampleRecipe()
        runner.clearRecipeRuns('sample-monthly-report')
        emit({ type: 'recipe:purged', recipeId: 'sample-monthly-report', reason: 'reset' })
        const loaded = await reloadRecipesAndEmit(true)
        const lastSuccessByRecipe = await storage.loadLastSuccessByRecipe(loaded.recipes)
        const lastOutputsByRecipe = await storage.loadLastOutputsByRecipe(loaded.recipes)
        return {
          created,
          recipes: loaded.recipes,
          parseErrors: loaded.parseErrors,
          lastSuccessByRecipe,
          lastOutputsByRecipe,
        }
      }

      case 'dryRun': {
        const recipe = findRecipe(params.recipeId)
        return dryRunRecipe({
          ctxFs: ctx.fs,
          recipe,
          inputs: params.inputs ?? {},
          skippedStepIds: params.skippedStepIds ?? [],
          startFromStepId: params.startFromStepId,
          onlyStageId: params.onlyStageId,
          startFromStageId: params.startFromStageId,
          onlyStepIds: params.onlyStepIds,
          defaultEncoding: storage.getSettings().defaultEncoding,
        })
      }

      case 'startRun': {
        const recipe = findRecipe(params.recipeId)
        return runner.startRun({
          recipe,
          inputs: params.inputs ?? {},
          skippedStepIds: params.skippedStepIds ?? [],
          startFromStepId: params.startFromStepId,
          onlyStageId: params.onlyStageId,
          startFromStageId: params.startFromStageId,
          onlyStepIds: params.onlyStepIds,
        })
      }

      case 'confirmStep': {
        return runner.confirmStep(params.runId, params.decision, params.inputs ?? {})
      }

      case 'updateRecipeGroup': {
        const recipe = findRecipe(params.recipeId)
        const updated = await storage.updateRecipeGroup(recipe, params.group ?? '')
        const loaded = await reloadRecipesAndEmit(true)
        const lastSuccessByRecipe = await storage.loadLastSuccessByRecipe(loaded.recipes)
        const lastOutputsByRecipe = await storage.loadLastOutputsByRecipe(loaded.recipes)
        return {
          updated,
          recipes: loaded.recipes,
          parseErrors: loaded.parseErrors,
          lastSuccessByRecipe,
          lastOutputsByRecipe,
        }
      }

      case 'deleteRecipe': {
        const recipe = findRecipe(params.recipeId)
        if (runner.activeByRecipe.has(recipe.id)) {
          throw Object.assign(
            new Error(`Cannot delete "${recipe.name}" while it is running`),
            { code: 'RUN_BUSY' },
          )
        }
        const removed = await storage.deleteRecipeFile(recipe)
        runner.clearRecipeRuns(recipe.id)
        emit({ type: 'recipe:purged', recipeId: recipe.id, reason: 'deleted' })
        const loaded = await reloadRecipesAndEmit(true)
        const lastSuccessByRecipe = await storage.loadLastSuccessByRecipe(loaded.recipes)
        const lastOutputsByRecipe = await storage.loadLastOutputsByRecipe(loaded.recipes)
        return {
          deleted: recipe.id,
          deletedPath: removed.deletedPath,
          recipes: loaded.recipes,
          parseErrors: loaded.parseErrors,
          lastSuccessByRecipe,
          lastOutputsByRecipe,
        }
      }

      case 'abortRun': {
        return runner.abortRun(params.runId)
      }

      case 'getRunSnapshot': {
        return runner.getRunSnapshot(params.runId)
      }

      case 'listHistory': {
        const recipe = findRecipe(params.recipeId)
        return storage.loadHistory(recipe.id)
      }

      case 'saveUiState': {
        if (Array.isArray(params.collapsedGroups)) {
          return storage.saveCollapsedGroups(params.collapsedGroups)
        }
        return storage.loadState()
      }

      case 'restoreBackup': {
        const backups = await listResidualBackups(ctx.fs, storage.getPaths().backupsDir)
        const record = backups.find((b) => b.id === params.backupId)
        if (!record) {
          throw Object.assign(new Error(`Backup not found: "${String(params.backupId)}"`), { code: 'BACKUP_NOT_FOUND' })
        }
        const restored = await restoreBackupRecord(ctx.fs, record)
        const remaining = await listResidualBackups(ctx.fs, storage.getPaths().backupsDir)
        emit({ type: 'backups:changed', residualBackups: remaining })
        return { restored, residualBackups: remaining }
      }

      case 'restoreAllBackups': {
        const result = await restoreAllResidualBackups(ctx.fs, storage.getPaths().backupsDir)
        const remaining = await listResidualBackups(ctx.fs, storage.getPaths().backupsDir)
        emit({ type: 'backups:changed', residualBackups: remaining })
        return { ...result, residualBackups: remaining }
      }

      case 'openPath': {
        if (typeof params.path !== 'string' || params.path.trim() === '') {
          throw Object.assign(new Error('Path is required'), { code: 'BAD_REQUEST' })
        }
        return openWithDesktopFiles(ctx, params.path, undefined)
      }

      case 'revealPath': {
        if (typeof params.path !== 'string' || params.path.trim() === '') {
          throw Object.assign(new Error('Path is required'), { code: 'BAD_REQUEST' })
        }
        return openWithDesktopFiles(ctx, params.path, 'reveal')
      }

      case 'openConfigDir': {
        const { dataDir } = storage.getPaths()
        await storage.ensureDirectories()
        return openWithDesktopFiles(ctx, dataDir, undefined)
      }

      case 'pickDirectory': {
        const picker = ctx.get?.('directoryPicker')
        const cap = picker && typeof picker.capability === 'function' ? picker.capability() : null
        if (!cap || cap.kind !== 'native' || typeof cap.pick !== 'function') {
          throw Object.assign(
            new Error('Native directory picker is not available in this deployment'),
            { code: 'PICKER_UNAVAILABLE' },
          )
        }
        const picked = await cap.pick(AbortSignal.timeout(300_000))
        return { path: typeof picked === 'string' ? picked : null }
      }

      default:
        throw Object.assign(new Error(`Unknown RPC method: "${String(method)}"`), { code: 'METHOD_NOT_FOUND' })
    }
  }

  // Register owner-only exact Fetch route for unary RPC.
  const disposeRpc = ctx.connection.fetch.register({
    path: RPC_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      let body
      try {
        body = await request.json()
      } catch {
        return jsonError('BAD_REQUEST', 'Request body must be valid JSON', 400)
      }
      if (!body || typeof body !== 'object' || typeof body.method !== 'string') {
        return jsonError('BAD_REQUEST', 'Request must include string "method"', 400)
      }
      try {
        const value = await handleRpc(body.method, body.params ?? {})
        return jsonOk(value)
      } catch (error) {
        const code = error && typeof error.code === 'string' ? error.code : 'INTERNAL_ERROR'
        const message = error instanceof Error ? error.message : String(error)
        return jsonError(code, message)
      }
    },
  })

  // Register owner-only exact Fetch route for NDJSON event stream.
  const disposeEvents = ctx.connection.fetch.register({
    path: EVENTS_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const encoder = new TextEncoder()
      let open = true
      /** @type {{ send: (evt: object) => void, close: () => void } | null} */
      let sub = null
      /** @type {ReturnType<typeof setInterval> | null} */
      let pingTimer = null

      const cleanup = () => {
        if (!open) return
        open = false
        if (pingTimer) {
          clearInterval(pingTimer)
          pingTimer = null
        }
        if (sub) {
          subscribers.delete(sub)
          sub = null
        }
      }

      const stream = new ReadableStream({
        start(controller) {
          const writeLine = (obj) => {
            if (!open) return
            try {
              controller.enqueue(encoder.encode(`${JSON.stringify(obj)}\n`))
            } catch {
              cleanup()
            }
          }

          sub = {
            send: writeLine,
            close: () => {
              if (!open) return
              cleanup()
              try {
                controller.close()
              } catch {
                // Already closed
              }
            },
          }
          subscribers.add(sub)
          writeLine({ type: 'ready', ts: new Date().toISOString() })

          pingTimer = setInterval(() => {
            writeLine({ type: 'ping', ts: new Date().toISOString() })
          }, 25_000)
          if (typeof pingTimer.unref === 'function') pingTimer.unref()

          if (request.signal) {
            request.signal.addEventListener('abort', () => {
              sub?.close()
            }, { once: true })
          }
        },
        cancel() {
          cleanup()
        },
      })

      return new Response(stream, { status: 200, headers: NDJSON_HEADERS })
    },
  })

  // Cleanup everything cleanly on plugin unload.
  ctx.effect(() => () => {
    disposed = true
    for (const sub of [...subscribers]) {
      sub.close()
    }
    subscribers.clear()
    void stopRecipeWatcher()
    void runner.disposeAll()
    if (typeof disposeRpc === 'function') void Promise.resolve(disposeRpc()).catch(() => {})
    if (typeof disposeEvents === 'function') void Promise.resolve(disposeEvents()).catch(() => {})
  }, 'dsh-taskkit: host service cleanup')

  return { storage, runner, handleRpc, stopRecipeWatcher, dispose: async () => {
    disposed = true
    for (const sub of [...subscribers]) {
      sub.close()
    }
    subscribers.clear()
    await stopRecipeWatcher()
    await runner.disposeAll()
    if (typeof disposeRpc === 'function') await Promise.resolve(disposeRpc()).catch(() => {})
    if (typeof disposeEvents === 'function') await Promise.resolve(disposeEvents()).catch(() => {})
  } }
}
