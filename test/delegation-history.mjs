import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { createService } from '../lib/index.js'
import { localProvider } from './helpers/app-server.mjs'
import { registry } from './helpers/delegation.mjs'

const real = { skip: !process.env.TEST_CODEX, timeout: 35000 }

async function setup(t, reply = (n) => 'public answer ' + n) {
  const env = process.env
  let service, jobs
  t.after(async () => {
    process.env = env
    service?.dispose()
    if (jobs) await Promise.all([...jobs.records.values()].map((j) => j.done))
  })
  const { opts, requests } = await localProvider(t, reply)
  process.env = opts.env
  const historyFile = opts.cwd + '/history.json'
  const config = {
    executable: opts.executable,
    projects: [opts.cwd],
    historyFile,
  }
  const restart = () => {
    service?.dispose()
    jobs = registry()
    service = createService(config)
  }
  restart()
  const owner = randomUUID()
  const call = async (name, args = {}, id = owner) => {
    const agent = {
      id,
      session: { header: { id, cwd: opts.cwd } },
      ctx: { get: (key) => (key === 'jobs' ? jobs : undefined) },
    }
    const tool = service.tools.find((t) => t.name === 'codex_' + name)
    return tool.execute(args, { agent, signal: new AbortController().signal })
  }
  const result = (taskId) => call('result', { taskId, waitMs: 15000 })
  const panel = async (body, id = '') => {
    const response = await service.fetch(
      new Request(
        'http://localhost/api/codex?id=' + id,
        body
          ? {
              method: 'POST',
              body: JSON.stringify(body),
              headers: { 'content-type': 'application/json' },
            }
          : undefined,
      ),
    )
    const data = await response.json()
    assert.equal(response.status, 200, data.error)
    return data
  }
  return {
    call,
    result,
    restart,
    unloadOwner: () => jobs.records.clear(),
    requests,
    owner,
    historyFile,
    panel,
    project: opts.cwd,
  }
}

test(
  'real CLI still serves the right result when DSH reloads the owner and recycles a job number',
  real,
  async (t) => {
    const { call, result, unloadOwner } = await setup(t)
    const first = await call('run', { prompt: 'first' })
    assert.equal((await result(first.taskId)).result, 'public answer 1')
    unloadOwner()
    const later = await call('run', { prompt: 'later' })
    assert.equal(later.jobId, first.jobId)
    const previous = await result(first.taskId)
    assert.equal(previous.result, 'public answer 1')
    assert.equal(previous.jobId, undefined)
    assert.equal((await result(later.taskId)).result, 'public answer 2')
    // Once the newer thread is persisted, the old result must still be
    // accessible by its exact owner and task, independent of list order.
    assert.equal((await result(first.taskId)).result, 'public answer 1')
  },
)

test(
  'real CLI native review is readable and continuable from the original DSH chat after restart',
  real,
  async (t) => {
    const report = 'Native review found one issue'
    const { call, result, restart, requests } = await setup(t, (n) =>
      n === 1
        ? JSON.stringify({
            findings: [],
            overall_correctness: 'patch is incorrect',
            overall_explanation: report,
            overall_confidence_score: 1,
          })
        : 'follow-up complete',
    )
    const { taskId, sessionId } = await call('review', {
      prompt: 'Review the project.',
    })
    const done = await result(taskId)
    assert.ok(done.result.includes(report), done.result)
    restart()
    const previous = await result(taskId)
    assert.ok(previous.result.includes(report), previous.result)
    const next = await call('run', { taskId, prompt: 'Explain the finding.' })
    assert.equal(next.sessionId, sessionId)
    assert.equal((await result(next.taskId)).result, 'follow-up complete')
    assert.ok(JSON.stringify(requests[1].input).includes(report))
  },
)

test(
  'real CLI resumes delegated threads after restart, retaining exact results and ownership but no native job ids',
  real,
  async (t) => {
    const { call, result, restart, requests, owner, historyFile, panel } =
      await setup(t)
    const first = await call('run', { prompt: 'first delegated request' })
    assert.equal((await result(first.taskId)).result, 'public answer 1')
    const persisted = readFileSync(historyFile, 'utf8')
    assert.doesNotMatch(persisted, /public answer|codex-1|jobId/)
    assert.ok(!persisted.includes(owner))
    restart()
    assert.deepEqual((await call('status', {}, randomUUID())).tasks, [])
    await assert.rejects(call('result', { taskId: first.taskId }, randomUUID()))
    assert.equal((await result(first.taskId)).result, 'public answer 1')
    const second = await call('run', {
      taskId: first.taskId,
      prompt: 'follow up',
    })
    assert.equal(second.sessionId, first.sessionId)
    assert.notEqual(first.taskId, second.taskId)
    assert.equal(first.jobId, second.jobId)
    assert.equal((await result(second.taskId)).result, 'public answer 2')
    assert.match(JSON.stringify(requests[1].input), /public answer 1/)
    await assert.rejects(call('run', { taskId: first.taskId, prompt: 'stale' }))
    restart()
    const details = await panel(null, second.sessionId)
    assert.equal(details.list[0].delegation.taskId, second.taskId)
    assert.ok(!JSON.stringify(details).includes('owner'))
    assert.equal((await result(first.taskId)).result, 'public answer 1')
    assert.equal((await result(second.taskId)).result, 'public answer 2')
    assert.equal(requests.length, 2)
  },
)

test(
  'real CLI never resumes through a later private panel turn and never serves it as the delegated result',
  real,
  async (t) => {
    const { call, result, restart, requests, panel, project } = await setup(t)
    const { taskId, sessionId } = await call('run', { prompt: 'public' })
    assert.equal((await result(taskId)).result, 'public answer 1')
    await panel({
      action: 'run',
      id: sessionId,
      project,
      prompt: 'private panel turn',
    })
    for (let i = 0; i < 200 && (await panel()).busy; i++) await delay(40)
    assert.equal((await panel()).list[0].status, 'done')
    restart()
    await assert.rejects(
      call('run', { taskId, prompt: 'must not resume' }),
      /其他轮次/,
    )
    assert.equal((await result(taskId)).result, 'public answer 1')
    assert.equal(requests.length, 2)
  },
)

test(
  'real CLI flags interrupted delegated work after a host restart without reissuing it',
  real,
  async (t) => {
    const { call, result, restart, requests, historyFile } = await setup(t)
    const { taskId } = await call('run', { prompt: 'once' })
    await result(taskId)
    const saved = JSON.parse(readFileSync(historyFile, 'utf8'))
    const entry = saved[0].delegations[0]
    entry.status = 'running'
    delete entry.finishedAt
    entry.jobId = 'codex-77'
    entry.reply = { result: 'should not be used' }
    writeFileSync(historyFile, JSON.stringify(saved))
    restart()
    const status = await result(taskId)
    assert.equal(status.status, 'stopped')
    assert.equal(status.result, undefined)
    assert.equal(status.jobId, undefined)
    assert.equal(requests.length, 1)
  },
)
