import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { localProvider } from './helpers/app-server.mjs'
import { runTurn, openServer } from '../lib/app-server.js'
import {
  changeThreadSetting,
  validateGoalBudget,
} from '../lib/thread-settings.js'
import { createService } from '../lib/index.js'

const src = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const parse = runInNewContext(
  src.slice(
    src.indexOf('function parseGoal('),
    src.indexOf('function GoalProgress('),
  ) + ';parseGoal',
  { tr: (source) => source },
)
test('goal command accepts an explicit initial budget and an update without a new objective', () => {
  const request = (arg) => JSON.parse(JSON.stringify(parse(arg)))
  assert.deepEqual(request(''), { value: 'get' })
  assert.deepEqual(request('pause'), { value: 'pause' })
  assert.deepEqual(request('clear'), { value: 'clear' })
  assert.deepEqual(request('编写测试'), { goal: '编写测试' })
  assert.deepEqual(request('--budget 1000 验证\n测试'), {
    goal: '验证\n测试',
    tokenBudget: 1000,
  })
  assert.deepEqual(request('--budget=1 测试'), { goal: '测试', tokenBudget: 1 })
  assert.deepEqual(request('budget off'), { value: { tokenBudget: null } })
  assert.deepEqual(request('budget 5000'), { value: { tokenBudget: 5000 } })
  for (const arg of [
    '--budget 0 hello',
    '--budget -2 task',
    '--budget 123',
    'budget -1',
    'budget',
    'budget 2.7',
    '--budget 9876543210123456789 test',
  ])
    assert.throws(() => parse(arg), /预算/)
})

test('invalid or unrelated budgets are rejected before a task starts', async (t) => {
  const project = process.cwd()
  const service = createService({
    projects: [project],
    executable: '/usr/bin/false',
  })
  t.after(() => service.dispose())
  for (const tokenBudget of [
    0,
    '4',
    null,
    Infinity,
    -1,
    Number.MAX_SAFE_INTEGER + 1,
    1.1,
  ]) {
    assert.throws(() => validateGoalBudget(tokenBudget), /正整数/)
    const res = await service.fetch(
      new Request('http://localhost/api/codex', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          project,
          action: 'run',
          prompt: 'test',
          goal: 'test',
          tokenBudget,
        }),
      }),
    )
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /正整数/)
  }
  const res = await service.fetch(
    new Request('http://localhost/api/codex', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        project,
        action: 'run',
        prompt: 'test',
        tokenBudget: 1,
      }),
    }),
  )
  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /仅持续目标/)
})

test(
  'real CLI updates and removes a paused budget without running, and stops after the first over-budget response',
  { skip: !process.env.TEST_CODEX, timeout: 20000 },
  async (t) => {
    const { opts, requests } = await localProvider(
      t,
      (n) =>
        n > 1
          ? {
              type: 'function_call',
              id: 'stop',
              call_id: 'stop',
              namespace: 'goals',
              name: 'update_goal',
              arguments: JSON.stringify({ status: 'complete' }),
            }
          : 'one response',
      () => ({
        input_tokens: 1000,
        input_tokens_details: { cached_tokens: 400 },
        output_tokens: 30,
        output_tokens_details: { reasoning_tokens: 3 },
        total_tokens: 1030,
      }),
    )
    const server = openServer(opts)
    const { thread } = await server.call('thread/start', {
      cwd: opts.cwd,
      sandbox: 'read-only',
      approvalPolicy: 'never',
    })
    const threadId = thread.id
    await server.call('thread/goal/set', {
      threadId,
      origin: 'user',
      objective: 'first',
      tokenBudget: 50,
      status: 'paused',
    })
    await server.close()
    const session = { project: opts.cwd, thread: threadId }
    for (const tokenBudget of [5000, null, 200]) {
      await changeThreadSetting(opts, session, 'goal', { tokenBudget })
      assert.equal(session.goal.status, 'paused')
      assert.equal(session.goal.tokenBudget, tokenBudget)
      assert.equal(session.goal.objective, 'first')
    }
    assert.equal(requests.length, 0)
    let goal,
      turns = 0
    const start = (budget) =>
      runTurn({
        ...opts,
        threadId,
        goal: 'Budget test ' + budget,
        tokenBudget: budget,
        write: false,
        interactive: true,
        onEvent(method, p) {
          if (method === 'thread/goal/updated') goal = p.goal
          if (method === 'turn/started') turns++
        },
      }).done
    const first = await start(100)
    assert.equal(first.status, 'done')
    assert.equal(goal.tokenBudget, 100)
    assert.equal(goal.status, 'budgetLimited')
    assert.ok(goal.tokensUsed >= 100)
    assert.equal(requests.length, 1)
    const next = await start(10)
    assert.equal(next.status, 'failed')
    assert.match(next.error, /累计用量/)
    assert.equal(turns, 1)
    assert.equal(requests.length, 1)
  },
)
