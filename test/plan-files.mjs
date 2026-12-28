import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chmodSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { planFiles } from '../lib/plan-files.js'
import { briefPrompt, reusePlan } from '../lib/direct-plan.js'
import { turnRecorder } from '../lib/transcript.js'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'codex-plans-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return planFiles(root)
}

test('files have separate identities and fail closed on replacement or modification', (t) => {
  const files = fixture(t)
  const first = files.create('one'),
    second = files.create('two')
  const { path } = files.read(first)
  assert.notEqual(path, files.read(second).path)
  chmodSync(path, 0o600)
  writeFileSync(path, 'changed')
  assert.throws(() => files.read(first))
  rmSync(path)
  symlinkSync(files.read(second).path, path)
  assert.throws(() => files.read(first))
  assert.throws(() => files.read({ ...first, id: '../other' }))
  assert.equal(files.read(second).text, 'two')
})

test('reuse requires an unqualified task, no new attachments and no parallel scope', () => {
  for (const text of [
    '将任务委派给 DSH',
    '请把刚才的计划交给 DSH 执行',
    '交给dsh执行，你来验收',
    '按计划执行',
    '按照之前的计划执行。',
    'Implement the plan',
  ])
    assert.ok(reusePlan({}, text, []))
  for (const text of [
    '第一阶段交给 DSH',
    '将第二阶段交给 DSH 执行',
    '交给 DSH 执行，并补充测试',
    '按计划执行第二阶段',
    '按计划执行，先补测试',
    '先别执行计划',
    '按照建议执行一阶段',
  ])
    assert.ok(!reusePlan({}, text, []))
  assert.ok(!reusePlan({}, '按计划执行', ['image']))
  assert.ok(!reusePlan({ parallelScope: 'one' }, '按计划执行', []))
  assert.match(briefPrompt('仅第二阶段', true), /仅提取该阶段/)
})

test('direct plan deltas stay out of the stream and history restores only the user request', () => {
  for (const restored of [true, false]) {
    const s = { messages: [], commandCount: 0 }
    const record = turnRecorder(s, restored, !restored)
    const task = '只执行第二阶段'
    if (restored)
      record('item/completed', {
        turnId: 't',
        item: {
          id: 'u',
          type: 'userMessage',
          content: [{ type: 'text', text: briefPrompt(task, true) }],
        },
      })
    record('item/plan/delta', { turnId: 't', itemId: 'p', delta: 'partial' })
    assert.equal(s.messages.length, restored ? 1 : 0)
    if (restored) assert.equal(s.messages[0].text, task)
    record('item/completed', {
      turnId: 't',
      item: { id: 'p', type: 'plan', text: 'full' },
    })
    assert.ok(s.messages.at(-1).compactPlan)
    assert.equal(s.messages.at(-1).text, 'full')
  }
})

test('cleanup rejects unexpected or changed files and leaves other records alone', (t) => {
  const files = fixture(t)
  const first = files.create('plan'),
    other = files.create('other')
  const name = files.append(first, 'report', 'initial')
  const review = files.append(first, 'review', 'fix tests')
  assert.equal(files.append(first, 'report', 'final'), 'report-02.md')
  const extra = join(files.read(first).path, '..', 'user.md')
  writeFileSync(extra, 'user')
  assert.throws(() => files.remove(first))
  rmSync(extra)
  const path = files.read(first, review).path
  chmodSync(path, 0o600)
  writeFileSync(path, 'changed')
  assert.throws(() => files.remove(first))
  assert.equal(files.read(first, name).text, 'initial')
  writeFileSync(path, 'fix tests')
  files.remove(first)
  assert.throws(() => files.read(first))
  assert.equal(files.read(other).text, 'other')
})
