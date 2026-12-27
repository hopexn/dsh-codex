import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(
  new URL('../lib/client.js', import.meta.url),
  'utf8',
)
function preferences(saved) {
  return runInNewContext(
    source.slice(
      source.indexOf('const prefKey ='),
      source.indexOf('function PageShell('),
    ) + '\nloadPreferences()',
    { localStorage: { getItem: () => JSON.stringify(saved) } },
  )
}
test('old font overrides are dropped without resetting unrelated preferences', () => {
  for (const old of [
    { size: 14 },
    { uiSize: 11, textSize: 22, textFont: 'kai', uiFont: 'sans' },
  ]) {
    const saved = {
      language: 'ja',
      sendOnEnter: false,
      model: 'demo',
      access: 'write',
    }
    const p = preferences({ ...old, ...saved })
    for (const key of Object.keys(old)) {
      assert.ok(!Object.hasOwn(preferences(null), key))
      assert.ok(!Object.hasOwn(p, key))
    }
    for (const [key, value] of Object.entries(saved))
      assert.equal(p[key], value)
  }
})
test('malformed local preferences cannot select privileges', () => {
  for (const access of [
    true,
    'true',
    'Full',
    'unrestricted',
    ['full'],
    {},
    null,
  ]) {
    const p = preferences({ access, approvals: 'true' })
    assert.equal(p.access, 'read')
    assert.equal(p.approvals, false)
  }
})

test('project profiles keep selected task preferences without inheriting untrusted grants or credentials', () => {
  const saved = preferences({
    language: 'ja',
    model: 'global',
    access: 'read',
    projects: {
      '/project': {
        model: 'local',
        apiModel: 'api',
        effort: 'high',
        spending: { budget: 1000 },
        checks: ['npm test'],
        reworkLimit: 3,
        access: 'full',
        approvals: true,
        autoHandoff: true,
        token: 'ignored',
        language: 'de',
        provider: 'not-a-provider',
      },
      '/other': {
        reworkLimit: 88,
        model: 42,
        checks: ['one', 'two', 'three', 'four'],
      },
    },
  })
  assert.equal(saved.model, 'global')
  assert.deepEqual(JSON.parse(JSON.stringify(saved.projects)), {
    '/project': {
      model: 'local',
      apiModel: 'api',
      effort: 'high',
      spending: { budget: 1000, inputRate: 0, outputRate: 0 },
      checks: ['npm test'],
      reworkLimit: 3,
    },
    '/other': {},
  })
})
