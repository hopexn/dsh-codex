import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { createService } from '../lib/index.js'
import { fixture } from './helpers/app-server.mjs'
import { registry } from './helpers/delegation.mjs'

// "hold" waits for a steer or interrupt so the tests never race a fixed delay.
const script = `
  const fs=require('node:fs')
  const threadId=params.threadId || 'fixture-'+process.pid, turnId='turn-'+process.pid
  const emit=(method,p)=>send({method,params:{threadId,turnId,...p}})
  const item=(item)=>emit('item/completed',{item})
  const finish=(status='completed',error)=>emit('turn/completed',{turn:{id:turnId,status,error}})
  const answer=(text)=>{
    item({type:'agentMessage',id:'final',phase:'final_answer',text})
    finish()
  }
  fs.appendFileSync('calls',JSON.stringify({method,params})+'\\n')
  if(method==='thread/start'||method==='thread/resume'){
    assert.equal(params.cwd,process.cwd())
    assert.equal(params.approvalPolicy,'never')
    assert.ok(['workspace-write','read-only'].includes(params.sandbox))
    return reply({thread:{id:threadId},cwd:process.cwd(),
      sandbox:{type:params.sandbox==='workspace-write'?'workspaceWrite':'readOnly'},approvalPolicy:'never'})
  }
  assert.equal(params.threadId,threadId)
  if(method==='turn/start'||method==='review/start'){
    const turn={id:turnId,status:'inProgress'}
    reply({turn})
    emit('turn/started',{turn})
    if (params.input?.[0]?.text === 'hold') emit('turn/plan/updated', {
      plan: [{step:'private-step', status:'completed'}, {step:'private-next',status:'inProgress'}],
    })
    item({type:'agentMessage',id:'progress',phase:'commentary',text:'private-progress'})
    item({type:'commandExecution',id:'cmd',command:'private-command',aggregatedOutput:'private-output',exitCode:0})
    item({type:'mcpToolCall',id:'mcp',server:'test',tool:'test',result:{text:'private-mcp'}})
    item({type:'reasoning',id:'reason',text:'private-reasoning'})
    if(method==='review/start') return answer('review result')
    assert.equal(params.approvalPolicy,'never')
    const prompt=params.input[0].text
    if(prompt==='hold') return
    if(prompt==='fail') return finish('failed',{message:'fixture error'})
    if(prompt==='no answer') return finish()
    if(prompt==='long answer') return answer('答'.repeat(20000))
    return answer('public result')
  }
  if(method==='turn/steer'){
    assert.equal(params.expectedTurnId,turnId)
    reply({turnId})
    return answer('received '+params.input[0].text)
  }
  if(method==='turn/interrupt'){
    assert.equal(params.turnId,turnId)
    reply({})
    return finish('interrupted')
  }
  assert.fail(method)
`

function setup(t, modern = false) {
  const jobs = registry(modern)
  let service
  // Node runs after hooks in registration order. Close the child before
  // fixture's directory removal, including when an assertion fails.
  t.after(async () => {
    service?.dispose()
    await Promise.all([...jobs.records.values()].map((j) => j.done))
    // A queued panel turn can outlive the DSH task that preceded it.
    if (service) {
      for (let i = 0; i < 200; i++) {
        if (!(await panel()).busy) return
        await delay(20)
      }
      assert.fail('Codex did not stop before fixture cleanup')
    }
  })
  const { cwd, executable } = fixture(t, script)
  service = createService({ projects: [cwd], executable })
  const plan = { active: false }
  const policy = { mode: 'workspace-write', workspaceRoot: cwd }
  const services = {
    jobs,
    planMode: { get: () => plan },
    sandboxPolicy: { resolve: () => policy },
  }
  const id = randomUUID()
  const agent = {
    id,
    session: { header: { id, cwd } },
    ctx: { get: (name) => services[name] },
  }
  const tools = new Map(service.tools.map((tool) => [tool.name, tool]))
  async function call(name, args = {}, options = {}) {
    const tool = tools.get('codex_' + name)
    const value = await tool.execute(args, {
      agent,
      signal: new AbortController().signal,
      name: tool.name,
      callId: randomUUID(),
      ...options,
    })
    assert.deepEqual(JSON.parse(JSON.stringify(value)), value)
    const content = tool.output.render(args, value)
    assert.equal(content[0].type, 'text')
    assert.equal(tool.presentCall(args).card, 'generic')
    const card = tool.presentResult(args, { content, isError: false })
    assert.equal(card.card, 'generic')
    if (value.result) assert.ok(card.content[0].text.includes(value.result))
    return value
  }
  async function panel(sessionId = '', body) {
    const res = await service.fetch(
      new Request(
        'http://localhost/api/codex?id=' + sessionId,
        body
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: sessionId,
                project: cwd,
                write: false,
                expectedWrite: false,
                ...body,
              }),
            }
          : {},
      ),
    )
    assert.equal(res.status, 200)
    return res.json()
  }
  async function ready(sessionId, count = 1) {
    for (let n = 0; n < 200; n++) {
      const data = await panel(sessionId)
      if (
        data.messages.filter((m) => m.text === 'private-output').length >= count
      )
        return data
      await delay(15)
    }
    assert.fail('missing live Codex turn')
  }
  const calls = () =>
    readFileSync(cwd + '/calls', 'utf8')
      .trim()
      .split('\n')
      .map(JSON.parse)
  return {
    service,
    jobs,
    plan,
    policy,
    services,
    agent,
    call,
    panel,
    ready,
    calls,
  }
}

test('DSH delegation tools are optional and unavailable on the legacy transport', (t) => {
  for (const config of [{ agentTools: false }, { transport: 'exec' }]) {
    const service = createService(config)
    t.after(() => service.dispose())
    assert.deepEqual(service.tools, [])
  }
  const { service } = setup(t)
  assert.deepEqual(service.tools.map((tool) => tool.name).sort(), [
    'codex_result',
    'codex_review',
    'codex_run',
    'codex_status',
    'codex_steer',
    'codex_stop',
  ])
})

test('delegation refuses invalid inputs, unregistered callers and unauthorized writes before starting', async (t) => {
  const { agent, plan, policy, services, call, jobs, panel } = setup(t)
  const run = { prompt: 'task' }
  const write = { ...run, write: true }
  for (const [name, args] of [
    ['run', {}],
    ['run', { prompt: ' ' }],
    ['run', { prompt: 'a'.repeat(32001) }],
    ['run', { ...run, write: 'full' }],
    ['run', { ...run, project: '/' }],
    ['run', { ...run, approvals: true }],
    ['run', { ...run, taskId: randomUUID() }],
    ['review', { write: true }],
    ['review', { ...run, baseBranch: 'main' }],
    ['review', { baseBranch: '../main' }],
    ['review', { baseBranch: '--all' }],
    ['review', { commit: '--all' }],
    ['review', { commit: 'abc1234', baseBranch: 'main' }],
    ['review', { commit: 'abc1234', prompt: 'other' }],
    ['steer', { prompt: 'missing id' }],
    ['stop', {}],
    ['result', {}],
  ])
    await assert.rejects(call(name, args))
  await assert.rejects(call('run', run, { agent: undefined }))
  await assert.rejects(call('run', run, { signal: AbortSignal.abort() }))
  const header = agent.session.header
  for (const extra of [
    { cwd: '/' },
    { cwd: undefined },
    { id: randomUUID() },
    { origin: 'subagent', delegationDepth: 1 },
  ])
    await assert.rejects(
      call('run', run, {
        agent: { ...agent, session: { header: { ...header, ...extra } } },
      }),
    )
  plan.active = true
  await assert.rejects(call('run', write))
  plan.active = false
  plan.pending = true
  await assert.rejects(call('run', write))
  delete plan.pending
  policy.mode = 'read-only'
  await assert.rejects(call('run', write))
  policy.mode = 'workspace-write'
  policy.workspaceRoot = '/'
  await assert.rejects(call('run', write))
  delete services.sandboxPolicy
  await assert.rejects(call('run', write))
  assert.equal(jobs.records.size, 0)
  assert.deepEqual((await panel()).list, [])
})

test('DSH job admission failure leaves no running or orphaned panel session', async (t) => {
  const { jobs, call, panel } = setup(t)
  let attempts = 0
  jobs.start = () => {
    attempts++
    throw Error('no job controller')
  }
  await assert.rejects(call('run', { prompt: 'hold' }))
  assert.equal(attempts, 1)
  assert.deepEqual((await panel()).list, [])
  assert.deepEqual((await call('status')).tasks, [])
})

test('DSH gets the completed public answer only, even when a turn fails or returns no final message', async (t) => {
  const { call, agent, jobs, panel, calls } = setup(t)
  for (const [prompt, status] of [
    ['answer', 'done'],
    ['long answer', 'done'],
    ['fail', 'failed'],
    ['no answer', 'done'],
  ]) {
    const { taskId, sessionId, jobId, kind, write } = await call('run', {
      prompt,
    })
    assert.match(taskId, /^[0-9a-f-]{36}$/)
    assert.notEqual(taskId, sessionId)
    assert.equal(kind, 'run')
    assert.equal(write, false)
    const end = await call('result', { taskId, waitMs: 5000 })
    assert.equal(end.status, status)
    if (prompt === 'answer') assert.equal(end.result, 'public result')
    if (prompt === 'long answer') {
      assert.equal(end.truncated, true)
      assert.equal(end.result, '答'.repeat(16000))
    }
    const entry = jobs.records.get(jobId)
    await entry.done
    const native = jobs.read(jobId, agent)
    assert.equal(
      native.snapshot.status,
      status === 'done' ? 'completed' : 'failed',
    )
    if (prompt === 'answer') assert.match(native.text, /public result/)
    assert.doesNotMatch(JSON.stringify([end, native]), /private-/)
    const row = (await panel(sessionId)).list.find((s) => s.id === sessionId)
    assert.deepEqual(row.delegation, { taskId, kind, status })
    assert.doesNotMatch(JSON.stringify(row), new RegExp(agent.id))
  }
  for (const { method, params } of calls()) {
    if (method === 'thread/start') assert.equal(params.sandbox, 'read-only')
    if (method === 'turn/start')
      assert.equal(params.sandboxPolicy.type, 'readOnly')
  }
})

test('each native review has its own read-only session and an unambiguous target', async (t) => {
  const { call, calls, plan, agent } = setup(t)
  const cwd = agent.session.header.cwd
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: {
        HOME: cwd,
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: '1',
      },
    }).trim()
  git('init', '-q')
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '--allow-empty',
    '-qm',
    'fixture',
  )
  const sha = git('rev-parse', 'HEAD')
  plan.active = true
  const sessions = new Set()
  const targets = [
    [{ commit: sha.slice(0, 9) }, { type: 'commit', sha }],
    [{}, { type: 'uncommittedChanges' }],
    [{ prompt: 'check diff' }, { type: 'custom', instructions: 'check diff' }],
    [
      { baseBranch: 'origin/main' },
      { type: 'baseBranch', branch: 'origin/main' },
    ],
  ]
  for (const [args] of targets) {
    const row = await call('review', args)
    assert.equal(row.kind, 'review')
    assert.equal(row.write, false)
    sessions.add(row.sessionId)
    const end = await call('result', { taskId: row.taskId, waitMs: 5000 })
    assert.equal(end.result, 'review result')
  }
  assert.equal(sessions.size, targets.length)
  assert.deepEqual(
    calls()
      .filter((c) => c.method === 'review/start')
      .map((c) => c.params.target),
    targets.map(([, target]) => target),
  )
  for (const { method, params } of calls())
    if (method === 'thread/start') assert.equal(params.sandbox, 'read-only')
})

test('DSH 0.3 shares only plan counts and preserves the public result after a consuming read', async (t) => {
  const { call, jobs, agent, ready } = setup(t, true)
  const { taskId, sessionId, jobId } = await call('run', { prompt: 'hold' })
  await ready(sessionId)
  assert.equal(jobs.get(jobId, agent.id).progress, '计划 1/2')
  const status = await call('status', { taskId })
  assert.match(status.progress, /计划 1\/2/)
  assert.doesNotMatch(JSON.stringify(status), /private-/)
  await call('steer', { taskId, prompt: 'more' })
  await jobs.records.get(jobId).done
  const consumed = JSON.parse(jobs.read(jobId, agent.id).result)
  assert.equal(consumed.result, 'received more')
  assert.deepEqual(await call('result', { taskId }), consumed)
  const second = await call('run', { prompt: 'hold' })
  await ready(second.sessionId)
  await call('stop', { taskId: second.taskId })
  assert.equal(
    (await call('result', { taskId: second.taskId, waitMs: 5000 })).status,
    'stopped',
  )
})

test('delegation is fenced by DSH session, project and task UUID, including live steering', async (t) => {
  const { call, agent, ready, calls, panel } = setup(t)
  const row = await call('run', { prompt: 'hold' })
  const { taskId, sessionId, jobId } = row
  assert.equal(row.status, 'running')
  const data = await ready(sessionId)
  assert.deepEqual(data.list[0].delegation, {
    taskId,
    kind: 'run',
    status: 'running',
  })
  assert.equal((await call('status')).tasks[0].taskId, taskId)
  assert.equal((await call('status', { taskId })).status, 'running')
  const foreign = randomUUID()
  const header = agent.session.header
  const other = {
    agent: {
      ...agent,
      id: foreign,
      session: { header: { ...header, id: foreign } },
    },
  }
  assert.deepEqual((await call('status', {}, other)).tasks, [])
  for (const name of ['status', 'result', 'steer', 'stop']) {
    const args = name === 'steer' ? { taskId, prompt: 'wrong' } : { taskId }
    await assert.rejects(call(name, args, other))
    await assert.rejects(
      call(name, args, {
        agent: { ...agent, session: { header: { ...header, cwd: '/' } } },
      }),
    )
    for (const bad of [sessionId, jobId, randomUUID()])
      await assert.rejects(call(name, { ...args, taskId: bad }))
  }
  for (const waitMs of [-1, 30001, 1.5, '1'])
    await assert.rejects(call('result', { taskId, waitMs }))
  const current = await call('result', { taskId, waitMs: 5 })
  assert.equal(current.status, 'running')
  assert.equal(current.result, undefined)
  await assert.rejects(call('steer', { taskId, prompt: ' ' }))
  await call('steer', { taskId, prompt: 'follow up' })
  const end = await call('result', { taskId, waitMs: 5000 })
  assert.equal(end.result, 'received follow up')
  await assert.rejects(call('steer', { taskId, prompt: 'stale' }))
  assert.equal((await call('result', { taskId })).result, end.result)
  assert.equal(calls().filter((c) => c.method === 'turn/steer').length, 1)
  assert.ok(
    (await panel(sessionId)).messages.some(
      (m) => m.kind === '你' && m.text === 'follow up',
    ),
  )
})

test('an authorized write stays workspace-only and can be stopped after permissions tighten', async (t) => {
  const { call, agent, policy, plan, jobs, ready, calls, panel } = setup(t)
  const { taskId, jobId, sessionId, write } = await call('run', {
    prompt: 'hold',
    write: true,
  })
  assert.equal(write, true)
  await ready(sessionId)
  assert.equal(calls()[0].params.sandbox, 'workspace-write')
  assert.equal(calls()[1].params.sandboxPolicy.type, 'workspaceWrite')
  plan.active = true
  await assert.rejects(call('steer', { taskId, prompt: 'bad' }))
  plan.active = false
  policy.mode = 'read-only'
  await assert.rejects(call('steer', { taskId, prompt: 'bad' }))
  const stopped = await call('stop', { taskId })
  assert.ok(['stopping', 'stopped'].includes(stopped.status))
  await jobs.records.get(jobId).done
  assert.equal(jobs.get(jobId, agent).status, 'killed')
  assert.equal((await call('status', { taskId })).status, 'stopped')
  assert.equal((await panel(sessionId)).list[0].delegation.status, 'stopped')
  assert.deepEqual(
    calls()
      .slice(2)
      .map((c) => c.method),
    ['turn/interrupt'],
  )
})

test('a finished task cannot control or consume the next queued panel turn', async (t) => {
  const { call, ready, panel, jobs } = setup(t)
  const { taskId, sessionId } = await call('run', { prompt: 'hold' })
  const [first] = (await ready(sessionId)).list
  await panel(sessionId, {
    action: 'queue',
    runId: first.runId,
    prompt: 'hold',
  })
  await call('steer', { taskId, prompt: 'first' })
  const [second] = (await ready(sessionId, 2)).list
  assert.notEqual(first.runId, second.runId)
  assert.equal(second.delegation.status, 'done')
  assert.equal(jobs.records.size, 1)
  assert.equal((await call('stop', { taskId })).status, 'done')
  await assert.rejects(call('steer', { taskId, prompt: 'old task' }))
  assert.equal((await panel(sessionId)).list[0].status, 'running')
  await panel(sessionId, {
    action: 'steer',
    runId: second.runId,
    prompt: 'panel only',
  })
  const result = await call('result', { taskId })
  assert.equal(result.result, 'received first')
})

test('aborting a wait leaves both jobs alive and DSH cancellation only kills the selected one', async (t) => {
  const { agent, call, jobs, ready } = setup(t)
  const first = await call('run', { prompt: 'hold' })
  const second = await call('run', { prompt: 'hold' })
  await Promise.all([ready(first.sessionId), ready(second.sessionId)])
  const controller = new AbortController()
  const waiting = call(
    'result',
    { taskId: first.taskId, waitMs: 5000 },
    { signal: controller.signal },
  )
  await delay(5)
  controller.abort()
  await assert.rejects(waiting)
  for (const job of [first, second]) {
    assert.equal(jobs.get(job.jobId, agent).status, 'running')
    assert.equal(jobs.kill(job.jobId, agent), 'requested')
    await jobs.records.get(job.jobId).done
    const state = await call('status', { taskId: job.taskId })
    assert.equal(state.status, 'stopped')
  }
})
