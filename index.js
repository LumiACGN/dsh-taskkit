/**
 * Host half of dsh-taskkit (本地工作流).
 *
 * Declares required DSH 0.4.0-rc.2 Host services (`connection`, `fs`, `subprocess`),
 * and optionally uses `desktopFiles` for opening directories and revealing files.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installTaskkitHost } from './src/host/service.js'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)))

export const inject = ['connection', 'fs', 'subprocess']

/**
 * Activate the Host engine and register owner-authenticated RPC/event routes.
 * @param {any} ctx
 */
export function apply(ctx) {
  installTaskkitHost(ctx, { pluginRootDir: PLUGIN_ROOT })
}
