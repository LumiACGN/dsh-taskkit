#!/usr/bin/env node
/**
 * Dependency-free integrity checks for the hand-authored plugin bundle.
 * These checks do not replace loading the package into a running DSH; they
 * catch manifest, syntax, packaging, registration and theme-policy mistakes
 * before a preview or release.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function readText(relativePath) {
  return readFileSync(path.join(ROOT, relativePath), 'utf8')
}

function readJson(relativePath) {
  return JSON.parse(readText(relativePath))
}

function assertFile(relativePath) {
  const absolutePath = path.join(ROOT, relativePath)
  assert.equal(existsSync(absolutePath), true, `Missing file: ${relativePath}`)
  assert.equal(statSync(absolutePath).isFile(), true, `Not a file: ${relativePath}`)
}

/**
 * Validate the package without modifying it.
 * @returns {Promise<{name: string, version: string, checks: number}>} Summary.
 */
export async function validate() {
  let checks = 0
  const manifest = readJson('package.json')

  // Package and DSH bundle manifest.
  assert.match(manifest.name, /^[a-z0-9][a-z0-9._-]*$/, 'Use an unscoped, publishable package name')
  assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'Version must be SemVer')
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.license, 'MIT')
  assert.equal(typeof manifest.engines?.dsh, 'string', 'Declare engines.dsh')
  assert.ok(manifest.engines.dsh.length > 0, 'engines.dsh must not be empty')
  for (const subpath of ['.', './client', './locale/*.json', './icon', './package.json']) {
    assert.ok(manifest.exports?.[subpath], `Missing export: ${subpath}`)
  }
  for (const entry of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'scripts']) {
    assert.ok(manifest.files?.includes(entry), `files must publish ${entry}`)
  }
  assert.equal(manifest.dsh?.client?.platform, 'web')
  assert.equal(manifest.dsh?.client?.immediately, true)
  assert.ok(Array.isArray(manifest.dsh?.client?.inject), 'Declare dsh.client.inject')
  assert.equal(
    manifest.dsh?.client?.external?.includes('@deepseek-ai/dsh-client-ui-primitives/client') ?? false,
    false,
    'Do not load Harness Client packages as runtime modules',
  )
  assert.equal(manifest.dependencies, undefined, 'The skeleton intentionally has no runtime dependencies')
  checks += 12

  // Every runtime asset named by the manifest exists.
  for (const relativePath of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json']) {
    assertFile(relativePath)
  }
  for (const relativePath of ['scripts/check.mjs', 'scripts/build.mjs']) assertFile(relativePath)
  checks += 8

  // Bundle patch activation row.
  const patch = readText('cordis.patch.yml')
  assert.match(patch, /^-\s+insert:\s*$/m, 'Patch needs an insert operation')
  assert.match(patch, new RegExp(`^\\s+- id: ${manifest.name.replaceAll('.', '\\.')}\\s*$`, 'm'), 'Patch row id')
  assert.match(patch, new RegExp(`^\\s+name: ${manifest.name.replaceAll('.', '\\.')}\\s*$`, 'm'), 'Patch row package name')
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
  checks += 4

  // Host half: importable ESM with the function-form apply export.
  const host = await import(pathToFileURL(path.join(ROOT, 'index.js')).href + `?check=${Date.now()}`)
  assert.equal(typeof host.apply, 'function', 'Host half must export apply')
  checks += 1

  // Plugin Manager display metadata in both shipped languages.
  for (const locale of ['en', 'zh']) {
    const file = readJson(`locale/${locale}.json`)
    assert.equal(typeof file.meta?.title, 'string')
    assert.equal(typeof file.meta?.description, 'string')
    assert.ok(file.meta.title.trim().length > 0)
    assert.ok(file.meta.description.trim().length > 0)
    assert.equal(file.meta.detail, undefined, 'This skeleton uses the README fallback, not a detail image document')
  }
  checks += 6

  // Client artifact: evaluate only the loader registration in a minimal VM.
  const clientSource = readText('client.js')
  let definition
  const context = vm.createContext({
    window: {
      __ModuleLoader__: {
        load(value) {
          assert.equal(definition, undefined, 'Client module registered twice')
          definition = value
        },
      },
    },
  })
  new vm.Script(clientSource, { filename: 'client.js' }).runInContext(context)
  assert.ok(definition, 'Client artifact did not call window.__ModuleLoader__.load')
  assert.equal(definition.id, manifest.name)
  assert.equal(typeof definition.factory, 'function')
  checks += 3

  // Factory/registration contract with a deliberately small host stand-in.
  const fakeReact = {
    Fragment: Symbol('Fragment'),
    createElement: () => null,
    useState: (initial) => [initial, () => {}],
    useEffect: () => {},
    useRef: (initial) => ({ current: initial }),
  }
  const requestedModules = []
  const plugin = definition.factory((specifier) => {
    requestedModules.push(specifier)
    if (specifier === 'react') return fakeReact
    throw new Error(`Unexpected runtime module request: ${specifier}`)
  })
  assert.deepEqual(requestedModules, ['react'])
  assert.ok(plugin.inject.includes('slots'))
  assert.ok(plugin.inject.includes('locale'))
  assert.equal(typeof plugin.apply, 'function')

  const dictionaries = new Map()
  const registrations = []
  let activeLocale = 'zh'
  const fakeCtx = {
    effect(callback) {
      const dispose = callback()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    locale: {
      register(namespace, locale, dictionary) {
        dictionaries.set(`${namespace}:${locale}`, dictionary)
        return () => {}
      },
      bind(namespace) {
        return (key) => dictionaries.get(`${namespace}:${activeLocale}`)?.[key] ?? key
      },
    },
    slots: {
      inject(_name, callback) {
        callback()
        return () => {}
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  plugin.apply(fakeCtx)
  checks += 5

  // Locale dictionaries are complete in both languages.
  assert.deepEqual([...dictionaries.keys()].sort(), ['dsh-taskkit:en', 'dsh-taskkit:zh'])
  const english = dictionaries.get('dsh-taskkit:en')
  const chinese = dictionaries.get('dsh-taskkit:zh')
  assert.deepEqual(Object.keys(chinese).sort(), Object.keys(english).sort())
  assert.ok(Object.keys(english).length >= 19)
  for (const dictionary of [english, chinese]) {
    for (const value of Object.values(dictionary)) {
      assert.equal(typeof value, 'string')
      assert.ok(value.trim().length > 0)
    }
  }
  checks += 3

  // The global page is one matching pair of keyed main + sidebar.panellist.
  assert.equal(registrations.length, 2)
  const main = registrations.find(({ options }) => options.name === 'main')
  const sidebar = registrations.find(({ options }) => options.name === 'sidebar.panellist')
  assert.ok(main, 'Missing main slot registration')
  assert.ok(sidebar, 'Missing sidebar.panellist registration')
  assert.equal(main.options.key, sidebar.options.id, 'Sidebar id and main key must match')
  assert.equal(main.options.key, 'taskkit')
  assert.equal(main.options.locale, 'dsh-taskkit')
  assert.equal(typeof sidebar.options.label, 'function')
  assert.equal(sidebar.options.label(), '本地工作流')
  activeLocale = 'en'
  assert.equal(sidebar.options.label(), 'Local workflows')
  assert.equal(main.component, registrations.find(({ options }) => options.name === 'main').component)
  checks += 7

  // Theme/icon policy: no literal colours in UI CSS and only native sprite ids.
  assert.equal(/#[0-9a-f]{3,8}\b/i.test(clientSource), false, 'Client UI must not hard-code hex colours')
  assert.equal(/\brgba?\s*\(/i.test(clientSource), false, 'Client UI must not hard-code rgb colours')
  const iconIds = [...clientSource.matchAll(/dsw-icon-[a-z0-9-]+/g)].map((match) => match[0])
  assert.ok(iconIds.length >= 4, 'Expected native DSH icon sprite references')
  for (const id of iconIds) assert.match(id, /^dsw-icon-[a-z0-9-]+-regular$/)
  for (const token of [
    '--dsw-alias-bg-base',
    '--dsw-alias-card-fill',
    '--dsw-alias-label-primary',
    '--dsw-alias-border-l1',
    '--dsw-radius-lg',
    '--dsw-focus-ring-color',
  ]) assert.ok(clientSource.includes(`var(${token}`), `Expected theme token ${token}`)
  for (const marker of [
    'data-drawer-open',
    'aria-modal',
    'inert',
    "event.key === 'Escape'",
    "event.key !== 'Tab'",
    'useDocumentPortal()',
    "className: 'dtk-overlay'",
    'page.inert = drawerOpen',
    'drawer.inert = !drawerOpen',
    "document.addEventListener('keydown', onKeyDown, true)",
    "document.addEventListener('focusin', onFocusIn, true)",
  ]) {
    assert.ok(clientSource.includes(marker), `Drawer behavior marker missing: ${marker}`)
  }
  checks += 18

  // Original, self-contained plugin icon constraints.
  const icon = readText('icon.svg')
  assert.ok(Buffer.byteLength(icon, 'utf8') <= 256 * 1024)
  assert.match(icon, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="36" height="36" viewBox="0 0 36 36"/)
  assert.equal(/<(?:script|style|image|foreignObject)\b/i.test(icon), false)
  assert.equal(/\son[a-z]+\s*=/i.test(icon), false)
  assert.equal(/(?:href|src)\s*=\s*["'](?:https?:|\/\/)/i.test(icon), false)
  checks += 4

  return { name: manifest.name, version: manifest.version, checks }
}

async function main() {
  const summary = await validate()
  console.log(`OK ${summary.name}@${summary.version} — ${summary.checks} bundle checks passed.`)
  console.log('Note: static checks do not prove browser rendering or live DSH activation.')
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ''
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    await main()
  } catch (error) {
    console.error(`FAIL ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
    process.exitCode = 1
  }
}
