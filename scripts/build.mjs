#!/usr/bin/env node
/**
 * Produce a reviewable npm tarball. The plugin itself has no compile step:
 * client.js and index.js are shipped sources. "Build" means validate first,
 * then pack those exact files into dist/.
 */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { validate } from './check.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

try {
  const summary = await validate()
  mkdirSync(path.join(ROOT, 'dist'), { recursive: true })
  console.log(`Validated ${summary.name}@${summary.version}; packing the hand-authored source.`)

  const packArgs = ['pack', '--ignore-scripts', '--pack-destination', 'dist']
  // npm is a .cmd shim on Windows. Invoke the command processor explicitly
  // with a fixed command line instead of combining args with shell: true.
  const result = process.platform === 'win32'
    ? spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'npm pack --ignore-scripts --pack-destination dist'], {
        cwd: ROOT,
        stdio: 'inherit',
      })
    : spawnSync('npm', packArgs, {
        cwd: ROOT,
        stdio: 'inherit',
      })

  if (result.error) throw result.error
  if (result.status !== 0) {
    console.error(`npm pack exited with status ${String(result.status)}`)
    process.exitCode = result.status ?? 1
  }
} catch (error) {
  console.error(`FAIL ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  process.exitCode = 1
}
