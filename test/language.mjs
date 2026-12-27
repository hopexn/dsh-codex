import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(
  new URL('../lib/client.js', import.meta.url),
  'utf8',
)
const section = (start, end) =>
  source.slice(
    source.indexOf(start),
    source.indexOf(end, source.indexOf(start)),
  )

function client(saved, active = 'zh') {
  const host = { active }
  return runInNewContext(
    [
      section('const prefKey =', 'function PageShell('),
      section('let localeService', 'function HostSettings('),
      section('const translations =', 'return {\n      inject:'),
      section('function modelDetails(', 'function Settings('),
      section('const commandSections =', 'function CommandList('),
      'localeService = { getSnapshot: () => host }',
      ';({ host, languages, language, preferences, storePreferences, tr, translations, modelSettings, effortLabel, matchesFor })',
    ].join('\n'),
    { host, localStorage: { getItem: () => JSON.stringify(saved) } },
  )
}

test('missing and invalid language choices follow DSH, overrides stay local even without storage', () => {
  for (const language of [
    undefined,
    'auto',
    null,
    'constructor',
    ['zh'],
    'invalid',
  ]) {
    const c = client({ language }, 'en')
    assert.equal(c.language(), 'en')
    c.host.active = 'ja'
    assert.equal(c.tr('语言'), '言語')
    assert.equal(
      c.storePreferences({ ...c.preferences, language: 'zh' }),
      false,
    )
    c.host.active = 'fr'
    assert.equal(c.tr('语言'), '语言')
    c.storePreferences({ ...c.preferences, language: 'auto' })
    assert.equal(c.tr('语言'), 'Langue')
    c.host.active = 'unsupported'
    assert.equal(c.tr('语言'), 'Language')
  }
})

test('effort labels change without translating model, command or effort identifiers', () => {
  const c = client({ language: 'zh' }, 'en')
  const ids = [
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
    'ultra',
    'persistent',
  ]
  const catalog = {
    models: [
      {
        id: 'high',
        displayName: 'high',
        isDefault: true,
        defaultReasoningEffort: 'xhigh',
        supportedReasoningEfforts: ids.map((reasoningEffort) => ({
          reasoningEffort,
        })),
      },
    ],
  }
  assert.deepEqual(ids.map(c.effortLabel), [
    '关闭思考',
    '最低',
    '低',
    '中',
    '高',
    '极高',
    'Max',
    'Ultra',
    '持续思考',
  ])
  assert.equal(c.effortLabel('unknown-id'), 'unknown-id')
  assert.equal(c.effortLabel(''), '默认')
  for (const [language, label] of Object.entries({
    zh: '极高',
    en: 'XHigh',
    ja: '非常に高い',
    es: 'Muy alto',
    fr: 'Très élevé',
    de: 'Sehr hoch',
    ru: 'Очень высокий',
    pt: 'Muito alto',
  })) {
    c.storePreferences({ ...c.preferences, language })
    const { choices, name, active, strength } = c.modelSettings(catalog, '', '')
    assert.deepEqual(Array.from(choices), ids)
    assert.equal(name, 'high')
    assert.equal(active, 'xhigh')
    assert.equal(strength, label)
    for (const [id, expected] of [
      ['max', 'Max'],
      ['ultra', 'Ultra'],
    ]) {
      const selected = c.modelSettings(catalog, '', id)
      assert.equal(selected.active, id)
      assert.equal(selected.strength, expected)
      assert.equal(c.effortLabel(id.toUpperCase()), expected)
    }
    assert.equal(c.matchesFor('/effort')[0].label, c.tr('思考强度'))
    assert.ok(
      c
        .matchesFor('/' + c.tr('思考强度'))
        .some((item) => item.name === 'effort'),
    )
  }
})

test('task commands keep their identifiers, options and localized search labels', () => {
  const c = client({ language: 'zh' })
  const commands = [
    'parallel',
    'schedule',
    'cross-review',
    'review',
    'review-new',
  ]
  const original = commands.map((name) => c.matchesFor('/' + name)[0])
  for (const language of Object.keys(c.languages)) {
    c.storePreferences({ ...c.preferences, language })
    for (const cmd of original) {
      const item = c.matchesFor('/' + cmd.name)[0]
      assert.equal(item.name, cmd.name)
      assert.equal(item.label, c.tr(cmd.label))
      assert.equal(item.hint, c.tr(cmd.hint))
      assert.ok(c.matchesFor('/' + item.label).some((x) => x.name === cmd.name))
      if (cmd.name.startsWith('review')) {
        const usage = item.hint + ' ' + item.param
        assert.ok(usage.includes('--commit') && usage.includes('--base'), usage)
      }
    }
  }
})

test('client UI keys have translations and preserve placeholders and literal input', () => {
  const { tr, translations, languages } = client({ language: 'en' })
  for (const [, key] of source.matchAll(/\btr\(\s*'([^'\n]+)'/g)) {
    assert.ok(Object.hasOwn(translations, key.replaceAll('\\n', '\n')), key)
  }
  const fields = (text) => text.match(/\{\w+\}/g)?.sort() || []
  for (const [key, row] of Object.entries(translations)) {
    assert.ok(
      row.length === 1 || row.length === Object.keys(languages).length - 1,
      key,
    )
    for (const value of row) {
      assert.ok(value.trim(), key)
      assert.deepEqual(fields(value), fields(key), key)
    }
  }
  assert.equal(
    tr('预览 {file} 第 {line} 行', { file: '$& {line} 设置', line: 32 }),
    'Preview $& {line} 设置 at line 32',
  )
})
