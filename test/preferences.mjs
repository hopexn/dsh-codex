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
