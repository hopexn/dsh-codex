import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const { dshIntent: intent, composerIntent } = runInNewContext(
  readFileSync(new URL('../client/intent.js', import.meta.url), 'utf8') +
    '\n;({dshIntent, composerIntent})',
)
test('natural handoffs distinguish commands, explicit review opt-outs and ambiguous scope', () => {
  for (const text of [
    '将任务委派给dsh',
    '交给 DSH 执行',
    '让dsh实现，你来验收',
    '按照我们刚才讨论的方案，第一阶段交给 DSH 执行，你负责验收。',
    '你制定方案，让 DSH 执行',
    '只把 P0 交给 DSH',
    'Delegate this task to DSH',
  ])
    assert.equal(intent(text)?.review, true, text)
  assert.equal(intent('将任务委派给dsh').semantic, false)
  assert.equal(intent('DSH 执行，不需要验收').review, false)
  assert.equal(intent('这个任务请 DSH 接手').semantic, true)
})
test('no delegation from examples, negation, discussion, slash commands or conditions', () => {
  for (const text of [
    '不要交给 DSH，你自己做',
    '如何将任务委派给 DSH？',
    '看看交给 DSH 是否合适',
    '如果交给 DSH，需要注意什么？',
    '先制定计划，等我确认后交给 DSH',
    '帮我优化「交给 DSH 执行」这个提示词',
    'DSH 上次执行为什么失败？',
    'Do not delegate this to DSH',
    '讨论一下，将任务委派给 dsh 的流程',
    '不要先执行，交给dsh',
    '/plan 让 DSH 实现',
    '请检查 DSH 的代码',
    'DSH 执行失败了',
    'DSH 执行的任务没了',
  ])
    assert.equal(intent(text), undefined, text)
})
test('disabled recognition, clarifications and phase continuations are scoped', () => {
  const s = { awaitingDsh: { turnId: 'a', review: false } }
  assert.equal(composerIntent('将任务委派给 DSH', 'off', {}), undefined)
  assert.equal(composerIntent('只做加法', 'smart', s).turnId, 'a')
  assert.equal(composerIntent('只做加法', 'smart', s).review, false)
  for (const text of [
    '先不做',
    '如何处理？',
    '不要交给DSH',
    '取消委派',
    '/plan test',
  ])
    assert.equal(composerIntent(text, 'smart', s), undefined)
  assert.equal(composerIntent('继续下一阶段', 'smart', {}), undefined)
  const done = { handoff: { status: 'passed', review: true, direct: true } }
  assert.ok(composerIntent('继续第二阶段', 'smart', done).nextPhase)
  assert.equal(composerIntent('继续第二阶段', 'off', done), undefined)
})
