import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createService } from '../lib/index.js'
import { fixture, localProvider } from './helpers/app-server.mjs'
import { readLimits } from '../lib/thread-settings.js'

test('quota reads expose only valid window fields and tolerate unsupported providers', async (t) => {
  const opts = fixture(
    t,
    `
    assert.equal(method, 'account/rateLimits/read')
    if (process.env.UNSUPPORTED) return send({id,error:{message:'provider secret'}})
    reply({rateLimits:{
      accountId: 'private',
      primary: {usedPercent: 27.5, resetsAt: 500, windowDurationMins: 300, token:'private'},
      secondary: {usedPercent: 0, resetsAt: 'private', windowDurationMins: null},
    }})
  `,
  )
  assert.deepEqual(await readLimits(opts), [
    { usedPercent: 27.5, resetsAt: 500, minutes: 300 },
    { usedPercent: 0, resetsAt: null, minutes: null },
  ])
  opts.env.UNSUPPORTED = '1'
  assert.deepEqual(await readLimits(opts), [])
})

test(
  'real CLI updates memory mode and reads an idle goal without running another task',
  { skip: !process.env.TEST_CODEX, timeout: 15000 },
  async (t) => {
    const { opts, requests } = await localProvider(t, (n) =>
      n === 2
        ? {
            type: 'function_call',
            id: 'fc_2',
            call_id: 'call_2',
            namespace: 'goals',
            name: 'update_goal',
            arguments: JSON.stringify({ status: 'complete' }),
          }
        : 'Idle',
    )
    const previous = process.env
    process.env = opts.env
    const project = opts.cwd
    const service = createService({
      projects: [project],
      executable: opts.executable,
    })
    t.after(() => {
      service.dispose()
      process.env = previous
    })
    let id = ''
    async function call(action, params = {}) {
      const result = await service.fetch(
        new Request(
          'http://localhost/api/codex?id=' + id,
          action
            ? {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ project, id, action, ...params }),
              }
            : {},
        ),
      )
      const data = await result.json()
      assert.equal(result.status, 200, data.error)
      id = data.id
      return data.list.find((row) => row.id === id)
    }
    async function run(params) {
      let row = await call('run', params)
      for (let i = 0; i < 100 && row.status === 'running'; i++) {
        await delay(40)
        row = await call()
      }
      assert.equal(row.status, 'done')
    }
    await run({ prompt: 'Initialize a thread' })
    assert.equal((await call('goal', { value: 'get' })).goal, null)
    for (const value of ['disabled', 'enabled']) {
      const changed = await call('memories', { value })
      assert.equal(changed.memoryMode, value)
    }
    assert.equal(requests.length, 1)
    const goal = 'Check an existing idle thread'
    await run({ prompt: goal, goal })
    const result = await call('goal', { value: 'get' })
    assert.equal(result.goal.objective, goal)
    assert.equal(result.goal.status, 'complete')
    assert.equal((await call('goal', { value: 'clear' })).goal, null)
    assert.equal((await call('goal', { value: 'get' })).goal, null)
    assert.equal(requests.length, 3)
  },
)
