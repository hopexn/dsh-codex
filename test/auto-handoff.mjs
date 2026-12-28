import { test } from 'node:test'
import assert from 'node:assert/strict'
import { automate, autoOptions } from '../lib/auto-handoff.js'

const options = (limit) => autoOptions({ model: 'flash', limit }, 'flash')
const tick = () => new Promise((resolve) => setImmediate(resolve))
function fixture(limit = 2) {
  const s = { write: true, thread: 'thread', auto: options(limit) }
  const calls = []
  let free = true
  const flow = automate({
    valid: () => true,
    available: () => free,
    notify: () => {},
    async start(session, body, valid) {
      assert.ok(valid())
      calls.push(body.action)
      session.handoff = {
        status: 'running',
        turnId: body.turnId,
        id: String(calls.length),
      }
    },
    verify(session) {
      calls.push('verify')
      session.handoff.status = 'reviewing'
    },
  })
  return {
    s,
    calls,
    flow,
    setFree(value) {
      free = value
    },
    async plan() {
      flow.planned(s, { turnId: 'plan' }, 'plan')
      await tick()
    },
    async send(status) {
      s.handoff.status = status
      flow.advance(s)
      await tick()
    },
  }
}

test('automatic handoff must opt in with the selected DSH model and a bounded integer', () => {
  assert.equal(autoOptions(undefined, 'flash'), undefined)
  for (const bad of [-1, 11, 1.5, NaN, null, '1', false])
    assert.throws(() => options(bad))
  assert.throws(() => autoOptions({ model: 'other', limit: 1 }, 'flash'))
  assert.throws(() => autoOptions({ model: 'flash', limit: 1 }, undefined))
  const { s, flow, calls } = fixture()
  flow.planned(s, { turnId: 'previous' }, 'new')
  assert.equal(s.auto, undefined)
  assert.deepEqual(calls, [])
})
test('each fresh execution earns one verification; the initial run is not a retry', async () => {
  for (const limit of [0, 1, 2, 10]) {
    const { s, plan, send, calls } = fixture(limit)
    await plan()
    for (let i = 0; i <= limit; i++) {
      await send('ready')
      await send('changes')
    }
    assert.equal(s.auto.phase, 'limit')
    assert.equal(s.auto.retries, limit)
    assert.equal(calls.filter((c) => c === 'verify').length, limit + 1)
    assert.equal(calls.filter((c) => c === 'handoffRetry').length, limit)
    await send('ready')
    assert.equal(calls.length, 2 * (limit + 1))
  }
})
test('a stopped task, missing verdict, new message, or changed access cannot schedule another write', async () => {
  for (const status of [
    'stopped',
    'failed',
    'detached',
    'ready',
    'queued',
    'readonly',
    'passed',
    'manual',
  ]) {
    const { s, plan, send, calls, flow } = fixture()
    await plan()
    await send('ready')
    if (status === 'queued') s.queue = [{}]
    if (status === 'readonly') s.write = false
    if (status === 'manual') flow.pause(s, 'manual')
    await send(
      ['queued', 'readonly', 'manual'].includes(status) ? 'changes' : status,
    )
    assert.equal(s.auto.phase, status === 'passed' ? 'passed' : 'paused')
    await send('changes')
    assert.deepEqual(calls, ['handoffStart', 'verify'])
  }
})
test('capacity wait is single-shot, cancellable, and bound to the original receipt', async () => {
  for (const interruption of ['none', 'changed', 'pause']) {
    const { s, plan, send, calls, setFree, flow } = fixture()
    await plan()
    setFree(false)
    await send('ready')
    assert.equal(s.auto.phase, 'waiting')
    if (interruption === 'changed') s.handoff.id = 'later'
    if (interruption === 'pause') flow.pause(s, 'manual')
    setFree(true)
    flow.drain()
    flow.drain()
    assert.equal(calls.length, interruption === 'none' ? 2 : 1)
  }
})

test('budget cancellation allows one assessment and never launches another write', async () => {
  const { s, plan, send, calls } = fixture()
  await plan()
  s.handoff.exhausted = true
  await send('stopping')
  await send('ready')
  await send('blocked')
  assert.equal(s.auto.phase, 'paused')
  assert.equal(s.auto.reason, 'blocked')
  assert.deepEqual(calls, ['handoffStart', 'verify'])
})

test('one extra retry requires an exhausted matching receipt and cannot loop', async () => {
  const { s, flow, plan, send, calls } = fixture(0)
  await plan()
  await send('ready')
  await send('changes')
  Object.assign(s.handoff, { write: true, notes: 'fix' })
  assert.equal(s.auto.phase, 'limit')
  s.write = 'full'
  assert.throws(() => flow.retryOnce(s))
  s.write = true
  await flow.retryOnce(s)
  assert.throws(() => flow.retryOnce(s))
  await send('ready')
  await send('changes')
  assert.equal(s.auto.phase, 'limit')
  assert.deepEqual(calls, ['handoffStart', 'verify', 'handoffRetry', 'verify'])
})
