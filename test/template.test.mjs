import test from 'node:test'
import assert from 'node:assert/strict'
import {
  TemplateError,
  collectSecrets,
  expandTemplate,
  expandTemplateTokens,
  formatDateValue,
  isDynamicDefault,
  redactObject,
  redactText,
  resolveDynamicDefault,
  resolveInputValues,
} from '../src/core/template.js'

test('isDynamicDefault and dot-path expandTemplate / activeStages filtering', () => {
  assert.equal(isDynamicDefault('last_month_end'), true)
  assert.equal(isDynamicDefault('today'), true)
  assert.equal(isDynamicDefault('2026-12-31'), false)

  const vars = {
    env: 'prod',
    steps: {
      extract: { matched_file: 'D:\\exports\\r.zip', report_date: '2026-12-31' },
    },
  }
  assert.equal(
    expandTemplate('{{env}} {{steps.extract.matched_file}} {{steps.extract.report_date:YYYYMMDD}}', vars),
    'prod D:\\exports\\r.zip 20261231',
  )
  assert.throws(
    () => expandTemplate('{{steps.extract.missing}}', vars),
    (err) => err instanceof TemplateError && err.code === 'TEMPLATE_UNKNOWN_VAR',
  )

  const tokens = expandTemplateTokens('$1{{env}}$2', vars)
  assert.deepEqual(tokens, [
    { kind: 'literal', text: '$1' },
    { kind: 'var', text: 'prod' },
    { kind: 'literal', text: '$2' },
  ])

  const stagedRecipe = {
    inputs: [
      { key: 'g', label: 'Global', type: 'text', required: true },
      { key: 's1', label: 'S1', type: 'text', stage: 'one', required: true },
      { key: 's2', label: 'S2', type: 'text', stage: 'two', required: true },
    ],
  }
  // Only stage "one" active: missing s2 must NOT throw
  const vals = resolveInputValues(stagedRecipe, { g: 'ok', s1: 'v1' }, new Date(), true, new Set(['one']))
  assert.equal(vals.g, 'ok')
  assert.equal(vals.s1, 'v1')
  assert.equal(vals.s2, '')
  assert.throws(
    () => resolveInputValues(stagedRecipe, { g: 'ok', s1: 'v1' }, new Date(), true, new Set(['two'])),
    (err) => err instanceof TemplateError && err.code === 'TEMPLATE_MISSING_REQUIRED',
  )
})

test('resolveDynamicDefault handles standard dates, year boundary, and leap years', () => {
  // Normal mid-month date
  const mid = new Date(2026, 4, 15) // 2026-05-15
  assert.equal(resolveDynamicDefault('today', mid), '2026-05-15')
  assert.equal(resolveDynamicDefault('yesterday', mid), '2026-05-14')
  assert.equal(resolveDynamicDefault('current_month', mid), '2026-05')
  assert.equal(resolveDynamicDefault('last_month', mid), '2026-04')
  assert.equal(resolveDynamicDefault('last_month_start', mid), '2026-04-01')
  assert.equal(resolveDynamicDefault('last_month_end', mid), '2026-04-30')

  // January -> previous December
  const jan1 = new Date(2027, 0, 1) // 2027-01-01
  assert.equal(resolveDynamicDefault('yesterday', jan1), '2026-12-31')
  assert.equal(resolveDynamicDefault('last_month', jan1), '2026-12')
  assert.equal(resolveDynamicDefault('last_month_start', jan1), '2026-12-01')
  assert.equal(resolveDynamicDefault('last_month_end', jan1), '2026-12-31')

  // Leap year March -> Feb 29
  const leapMar = new Date(2024, 2, 10)
  assert.equal(resolveDynamicDefault('last_month_end', leapMar), '2024-02-29')

  // Non-leap year March -> Feb 28
  const nonLeapMar = new Date(2026, 2, 10)
  assert.equal(resolveDynamicDefault('last_month_end', nonLeapMar), '2026-02-28')

  // Static default returned verbatim
  assert.equal(resolveDynamicDefault('custom-value', mid), 'custom-value')
})

test('formatDateValue supports YYYYMMDD, YYYY-MM-DD, YYYY/MM/DD, YYYYMM and rejects invalid dates', () => {
  assert.equal(formatDateValue('2026-12-31', 'YYYYMMDD'), '20261231')
  assert.equal(formatDateValue('2026-12-31', 'YYYY-MM-DD'), '2026-12-31')
  assert.equal(formatDateValue('2026-12-31', 'YYYY/MM/DD'), '2026/12/31')
  assert.equal(formatDateValue('2026-12-31', 'YYYYMM'), '202612')
  assert.equal(formatDateValue('20261205', 'YYYY/M/D'), '2026/12/5')
  assert.equal(formatDateValue('2026-02', 'YYYY-MM-DD'), '2026-02-01')

  assert.throws(() => formatDateValue('2026-02-30', 'YYYYMMDD'), TemplateError)
  assert.throws(() => formatDateValue('not-a-date', 'YYYYMMDD'), TemplateError)
})

test('expandTemplate expands multiple formats and throws on unknown variables', () => {
  const vars = { target_date: '2026-12-31', env: 'prod' }
  const out = expandTemplate(
    'run --date {{target_date:YYYYMMDD}} --iso {{target_date:YYYY-MM-DD}} --slash {{target_date:YYYY/MM/DD}} --ym {{target_date:YYYYMM}} --env {{env}}',
    vars,
  )
  assert.equal(out, 'run --date 20261231 --iso 2026-12-31 --slash 2026/12/31 --ym 202612 --env prod')

  assert.throws(
    () => expandTemplate('hello {{missing}}', vars),
    (err) => err instanceof TemplateError && err.code === 'TEMPLATE_UNKNOWN_VAR',
  )
})

test('resolveInputValues and secret masking protect secrets longest-first', () => {
  const recipe = {
    inputs: [
      { key: 'target_date', label: 'Date', type: 'date', default: 'last_month_end', required: true },
      { key: 'tok_short', label: 'Short', type: 'secret', secret: true },
      { key: 'tok_long', label: 'Long', type: 'text', secret: true },
    ],
  }
  const values = resolveInputValues(recipe, { tok_short: 'sec', tok_long: 'secret-token-99' }, new Date(2027, 0, 1))
  assert.equal(values.target_date, '2026-12-31')
  const secrets = collectSecrets(recipe, values)
  assert.deepEqual(secrets, ['secret-token-99', 'sec'])

  const masked = redactText('token=secret-token-99 short=sec', secrets)
  assert.equal(masked, 'token=*** short=***')
  assert.equal(masked.includes('secret-token-99'), false)
  assert.equal(masked.includes('sec'), false)

  const obj = redactObject({ msg: 'auth secret-token-99', nested: ['sec'] }, secrets)
  assert.deepEqual(obj, { msg: 'auth ***', nested: ['***'] })
})
