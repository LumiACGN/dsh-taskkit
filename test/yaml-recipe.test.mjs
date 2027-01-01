import test from 'node:test'
import assert from 'node:assert/strict'
import { YamlSyntaxError, parseYaml } from '../src/core/yaml.js'
import { RecipeValidationError, parseRecipeSource } from '../src/core/recipe.js'

test('parseYaml handles Windows paths, regexes, block scalars, flow syntax, and comments', () => {
  const src = `
# Sample recipe comment
id: monthly-close
name: '月度关账: 汇总'
active: true
retries: 3
ratio: 0.5
code: 0123
date_str: 2026-12-31
tags: [monthly, "finance", 'v2']
meta: { owner: ops, count: 2 }
empty_val: null
notes: |-
  line one
  line two
steps:
  - id: patch
    name: Patch XML
    type: patch_file
    file: 'C:\\data\\config.xml'
    pattern: '<date>\\d{4}-\\d{2}-\\d{2}</date>'
    replace: '<date>{{target_date:YYYY-MM-DD}}</date>'
    single_escaped: 'it''s fine'
    double_escaped: "a\\nb"
`
  const doc = parseYaml(src)
  assert.equal(doc.id, 'monthly-close')
  assert.equal(doc.name, '月度关账: 汇总')
  assert.equal(doc.active, true)
  assert.equal(doc.retries, 3)
  assert.equal(doc.ratio, 0.5)
  assert.equal(doc.code, '0123')
  assert.equal(doc.date_str, '2026-12-31')
  assert.deepEqual(doc.tags, ['monthly', 'finance', 'v2'])
  assert.deepEqual(doc.meta, { owner: 'ops', count: 2 })
  assert.equal(doc.empty_val, null)
  assert.equal(doc.notes, 'line one\nline two')
  assert.equal(doc.steps.length, 1)
  assert.equal(doc.steps[0].file, 'C:\\data\\config.xml')
  assert.equal(doc.steps[0].pattern, '<date>\\d{4}-\\d{2}-\\d{2}</date>')
  assert.equal(doc.steps[0].single_escaped, "it's fine")
  assert.equal(doc.steps[0].double_escaped, 'a\nb')
})

test('parseYaml reports line numbers on syntax errors', () => {
  assert.throws(
    () => parseYaml('name: ok\n\tbad: indent\n'),
    (err) => err instanceof YamlSyntaxError && err.line === 2,
  )
  assert.throws(
    () => parseYaml('a: "unterminated\n'),
    (err) => err instanceof YamlSyntaxError && err.line === 1,
  )
})

test('parseRecipeSource validates all 5 step types and rejects invalid recipes', () => {
  const recipe = parseRecipeSource(
    JSON.stringify({
      id: 'all-steps',
      name: 'All Steps Demo',
      inputs: [
        { key: 'd', label: 'Date', type: 'date', default: 'today' },
        { key: 'env', label: 'Env', type: 'select', options: ['dev', { label: 'Prod', value: 'prod' }] },
        { key: 'pwd', label: 'Password', type: 'secret' },
      ],
      steps: [
        { id: 's1', name: 'Patch', type: 'patch_file', file: '/tmp/a.xml', pattern: 'x', replace: 'y' },
        { id: 's2', name: 'Run', type: 'exec', command: 'node', args: ['-v'], timeout: 10 },
        { id: 's3', name: 'Unzip', type: 'unzip', src: '/tmp/*.zip', dest: '/tmp/out', verify_exists: ['a.csv'] },
        { id: 's4', name: 'Check', type: 'confirm', message: 'Check CSV', open_path: '/tmp/out' },
        { id: 's5', name: 'Verify', type: 'file_op', op: 'check_exists', src: '/tmp/out/a.csv' },
      ],
    }),
    'D:\\fake\\all-steps.json',
  )
  assert.equal(recipe.inputs[2].secret, true)
  assert.equal(recipe.steps[0].restore_after, true)
  assert.equal(recipe.steps[0].expected_matches, 1)
  assert.equal(recipe.steps[1].timeout_ms, 10000)

  // Missing steps rejected
  assert.throws(
    () => parseRecipeSource('name: broken\nsteps: []\n', 'broken.yaml'),
    RecipeValidationError,
  )
  // Invalid patch_file missing pattern/markers rejected
  assert.throws(
    () => parseRecipeSource('name: bad\nsteps:\n  - type: patch_file\n    file: a.txt\n    replace: b\n', 'bad.yaml'),
    RecipeValidationError,
  )
  // Duplicate input keys rejected
  assert.throws(
    () => parseRecipeSource('name: dup\ninputs:\n  - key: x\n  - key: x\nsteps:\n  - type: confirm\n    message: hi\n', 'dup.yaml'),
    RecipeValidationError,
  )
})

test('parseRecipeSource parses stages, remember defaults, confirm.inputs, and validates exec.capture', () => {
  const staged = parseRecipeSource(`
id: staged-demo
name: Staged Demo
stages:
  - id: prep
    name: Stage 1
inputs:
  - key: target_date
    type: date
    default: last_month_end
    stage: prep
  - key: note
    type: text
    default: fixed
    stage: verify
steps:
  - id: run1
    type: exec
    stage: prep
    command: node
    capture:
      batch_id: 'BATCH=([A-Z0-9-]+)'
  - id: ask
    type: confirm
    stage: verify
    message: 'Check {{steps.run1.batch_id}}'
    inputs:
      - key: batch_id
        type: text
        default: '{{steps.run1.batch_id}}'
        required: true
`, 'staged.yaml')

  assert.equal(staged.stages.length, 2) // prep declared + verify auto-derived
  assert.equal(staged.inputs[0].remember, false)
  assert.equal(staged.inputs[1].remember, true)
  assert.equal(staged.steps[0].capture.batch_id, 'BATCH=([A-Z0-9-]+)')
  assert.equal(staged.steps[1].inputs.length, 1)

  // Invalid capture regex rejected
  assert.throws(
    () => parseRecipeSource(`
name: bad-cap
steps:
  - type: exec
    command: node
    capture:
      bad: '[unclosed'
`, 'bad-cap.yaml'),
    RecipeValidationError,
  )
})

test('parseRecipeSource handles optional output_dir and outputs declarations', () => {
  const noOut = parseRecipeSource('name: DB Only\nsteps:\n  - type: confirm\n    message: ok\n', 'db.yaml')
  assert.deepEqual(noOut.outputs, [])

  const withOut = parseRecipeSource(`
name: Report
output_dir: 'D:\\out\\{{target_date:YYYYMM}}'
outputs:
  - 'D:\\out\\{{target_date:YYYYMM}}\\summary.csv'
  - label: 最新日志
    path: 'D:\\out\\*.log'
    kind: file
    stage: prep
steps:
  - type: confirm
    message: ok
`, 'report.yaml')
  assert.equal(withOut.outputs.length, 3)
  assert.equal(withOut.outputs[0].kind, 'dir')
  assert.equal(withOut.outputs[1].kind, 'auto')
  assert.equal(withOut.outputs[2].label, '最新日志')
  assert.equal(withOut.outputs[2].stage, 'prep')
})

test('parseYaml and parseRecipeSource block prototype pollution, ReDoS regexes, and dangerous env vars', () => {
  assert.throws(() => parseYaml('__proto__: { polluted: true }\n'), YamlSyntaxError)
  assert.throws(() => parseYaml('a: { constructor: 1 }\n'), YamlSyntaxError)
  assert.throws(() => parseYaml('steps:\n  - prototype: bad\n'), YamlSyntaxError)

  assert.throws(
    () => parseRecipeSource(JSON.stringify({
      name: 'Proto JSON',
      steps: [{ type: 'confirm', message: 'hi' }],
      extra: JSON.parse('{"__proto__":{"polluted":true}}'),
    }), 'proto.json'),
    RecipeValidationError,
  )

  assert.throws(
    () => parseRecipeSource(`
name: ReDoS Patch
steps:
  - type: patch_file
    file: a.txt
    pattern: '(a+)+$'
    replace: 'x'
`, 'redos.yaml'),
    RecipeValidationError,
  )

  assert.throws(
    () => parseRecipeSource(`
name: Dangerous Env
steps:
  - type: exec
    command: node
    env:
      NODE_OPTIONS: '--require evil.js'
`, 'env.yaml'),
    RecipeValidationError,
  )
  assert.throws(
    () => parseRecipeSource(`
name: Dangerous LD
steps:
  - type: exec
    command: sh
    env:
      ld_preload: '/tmp/evil.so'
`, 'ld.yaml'),
    RecipeValidationError,
  )

  // Common legitimate regexes must still pass
  const ok = parseRecipeSource(`
name: Valid Regex
steps:
  - type: patch_file
    file: a.xml
    pattern: '(<reportDate>)[^<]+(</reportDate>)'
    replace: '$12026-12-31$2'
  - type: exec
    command: node
    capture:
      batch_id: 'BATCH=([A-Za-z0-9_-]+)'
`, 'ok.yaml')
  assert.equal(ok.steps.length, 2)
})
