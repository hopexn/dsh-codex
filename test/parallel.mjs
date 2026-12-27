import test from 'node:test'
import assert from 'node:assert/strict'
import { parallelPlans } from '../lib/parallel.js'
import { measure, spending } from '../lib/handoff-progress.js'

test('rates and budgets are finite, priced per million and cumulative across rework', () => {
  for (const value of [
    { budget: -1 },
    { budget: 1.1 },
    { inputRate: Infinity },
    { outputRate: '0' },
  ])
    assert.throws(() => spending(value))
  const r = { spending: spending({ budget: 20, inputRate: 2, outputRate: 4 }) }
  let outputTokens = 3
  const host = {
    get: () => ({
      getProjections: () => ({
        values: { tokenUsage: { uncachedInputTokens: 10, outputTokens } },
      }),
    }),
  }
  measure(host, r, {}, r)
  assert.equal(r.usage.estimate, 32 / 1e6)
  assert.ok(!r.exhausted)
  outputTokens = 10
  measure(host, r, {}, r)
  assert.equal(r.usage.total, 20)
  assert.ok(r.exhausted)
})

test('parallel plans prepare all pinned worktrees before starting independent agents', async () => {
  const s = {
    id: 'parent',
    thread: 'parent-thread',
    project: '/project',
    status: 'done',
    write: 'full',
    messages: [
      { kind: 'Codex', plan: true, text: 'Plan', turnId: 'parent-turn' },
    ],
  }
  const body = {
    model: 'flash',
    limit: 2,
    turnId: 'parent-turn',
    confirm: true,
    tasks: ['a', 'b'],
  }
  const launched = [],
    paths = []
  const runtime = {
    model: () => 'flash',
    valid: () => true,
    options: { cwd: s.project },
    roots: () => new Set([s.project]),
    worktrees: {
      extend: () => paths,
      async handle(opts, input) {
        if (input.action === 'worktrees')
          return { rows: [{ path: s.project, head: 'commit', branch: 'main' }] }
        assert.equal(input.baseHead, 'commit')
        const path = '/worker' + paths.length
        paths.push(path)
        return { path }
      },
    },
    fork: async (opts, id, write, args) => {
      assert.equal(write, true)
      assert.equal(args.sourceCwd, s.project)
      assert.equal(args.afterTurnId, body.turnId)
      return 'fork-' + opts.cwd
    },
    launch(branch) {
      assert.equal(paths.length, 2)
      launched.push(branch)
    },
  }
  for (const tasks of [
    ['a'],
    ['a', 'a '],
    ['a', ''],
    ['a', 'b', 'c', 'd', 'e'],
  ])
    await assert.rejects(parallelPlans(s, { ...body, tasks }, runtime))
  await assert.rejects(parallelPlans(s, { ...body, confirm: false }, runtime))
  assert.equal(paths.length, 0)
  await parallelPlans(s, body, runtime)
  assert.deepEqual(
    launched.map((b) => b.parallelScope),
    body.tasks,
  )
  assert.notEqual(launched[0].thread, launched[1].thread)
  assert.notEqual(launched[0].auto, launched[1].auto)
  await assert.rejects(parallelPlans(s, body, runtime))
  assert.equal(launched.length, 2)
})

test('suggestions require structured independent scopes and keep dependencies separate', async () => {
  const { splitProposal } = await import('../lib/parallel.js')
  const sample = {
    tasks: [
      { scope: 'Edit UI', files: ['ui.js'] },
      { scope: 'Edit service', files: ['api.js'] },
    ],
    deferred: 'integration',
  }
  assert.deepEqual(splitProposal(JSON.stringify(sample)), {
    tasks: ['Edit UI · ui.js', 'Edit service · api.js'],
    deferred: 'integration',
  })
  assert.equal(
    splitProposal('{"tasks":[],"deferred":"sequential"}').tasks.length,
    0,
  )
  for (const value of [
    'no',
    '{}',
    '{"tasks":[],"deferred":""}',
    JSON.stringify({ ...sample, tasks: [sample.tasks[0]] }),
    JSON.stringify({ ...sample, tasks: Array(5).fill(sample.tasks[0]) }),
    ...[
      'UI.js',
      './ui.js',
      'UI.js/src',
      '/tmp/api.js',
      'a/../b',
      '.git/index',
    ].map((path) => JSON.stringify(sample).replace('api.js', path)),
  ])
    assert.throws(() => splitProposal(value))
})

test(
  'real Codex suggestions leave no thread in local history',
  {
    skip: !process.env.TEST_CODEX,
    timeout: 20000,
  },
  async (t) => {
    const { localProvider } = await import('./helpers/app-server.mjs')
    const { suggestTasks } = await import('../lib/parallel.js')
    const { cliHistory } = await import('../lib/history.js')
    const { opts, requests } = await localProvider(
      t,
      () =>
        '{"tasks":[{"scope":"A","files":["foo"]},{"scope":"B","files":[]}],"deferred":"later"}',
    )
    const result = await suggestTasks({}, { text: 'sample plan' }, opts).done
    assert.deepEqual(result.tasks, ['A · foo', 'B'])
    assert.equal(requests.length, 1)
    assert.equal((await cliHistory(opts, new Map())).threads.length, 0)
  },
)
