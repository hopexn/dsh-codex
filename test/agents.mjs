import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { createService } from '../lib/index.js'
import { runTurn } from '../lib/app-server.js'
import { agentMonitor, agentSummaries } from '../lib/agents.js'
import { fixture, localProvider } from './helpers/app-server.mjs'

const spawn = {
  type: 'collabAgentToolCall',
  id: 'spawn',
  tool: 'spawnAgent',
  senderThreadId: 'parent-1',
  status: 'completed',
  receiverThreadIds: ['agent-1'],
  prompt: 'check this file',
}
const start = {
  threadId: 'agent-1',
  turn: { id: 'child-1', rootTurnId: 'root-1', status: 'inProgress' },
}
const meta = {
  id: 'agent-1',
  parentThreadId: 'parent-1',
  sessionId: 'session-1',
  cwd: '/project',
  status: { type: 'active' },
  canAcceptDirectInput: true,
  source: { subAgent: { thread_spawn: { parent_thread_id: 'parent-1' } } },
}

test('collab history admits direct spawns and bounded final replies without a live handle', () => {
  const [row] = agentSummaries('parent-1', spawn, () => null)
  assert.equal(row.status, 'inactive')
  const wait = {
    ...spawn,
    tool: 'wait',
    receiverThreadIds: ['agent-1', 'other-1'],
    agentsStates: {
      'other-1': { status: 'completed', message: 'private' },
      'agent-1': { status: 'completed', message: 'Y'.repeat(9000) },
    },
  }
  assert.deepEqual(
    agentSummaries('other-parent', spawn, () => null),
    [],
  )
  assert.deepEqual(
    agentSummaries('parent-1', wait, () => null),
    [],
  )
  const updated = agentSummaries('parent-1', wait, (id) =>
    id === row.id ? row : null,
  )
  assert.equal(updated.length, 1)
  assert.equal(updated[0].task, spawn.prompt)
  assert.equal(updated[0].status, 'completed')
  assert.equal(updated[0].reply.length, 4001)
  assert.equal(updated[0].turnId, undefined)
})

test('subagent ownership, current root, child turn and permission must all hold at dispatch', async () => {
  for (const invalid of [
    { cwd: '/wrong' },
    { sessionId: 'other' },
    { parentThreadId: 'other' },
    { id: 'other' },
    { source: 'cli' },
    { canAcceptDirectInput: false },
    { status: { type: 'idle' } },
  ]) {
    let current = meta
    const rows = [],
      calls = []
    const monitor = agentMonitor({
      parent: { id: 'parent-1', sessionId: 'session-1' },
      cwd: '/project',
      currentTurn: () => 'root-1',
      publish: (row) => rows.push(row),
      call: async (method) => {
        calls.push(method)
        return { thread: current }
      },
    })
    monitor.observe('turn/started', start)
    monitor.observe('item/completed', {
      threadId: 'parent-1',
      turnId: 'other',
      item: spawn,
    })
    assert.equal(rows.length, 0)
    monitor.observe('item/completed', {
      threadId: 'parent-1',
      turnId: 'root-1',
      item: spawn,
    })
    await delay(0)
    assert.equal(rows.at(-1).turnId, 'child-1')
    const cmd = {
      action: 'agentInterrupt',
      agentId: 'agent-1',
      agentTurnId: 'child-1',
    }
    await assert.rejects(monitor.control(cmd, () => false))
    current = { ...meta, ...invalid }
    await assert.rejects(monitor.control(cmd, () => true))
    assert.deepEqual(calls, ['thread/read', 'thread/read'])
    monitor.finish()
    assert.equal(rows.at(-1).turnId, undefined)
    assert.equal(rows.at(-1).status, 'inactive')
  }
})

test('service isolates child text, guards stale actions, and never restarts a finished child', async (t) => {
  const { cwd, executable } = fixture(
    t,
    `
    const fs=require('node:fs')
    const emit=(method,params)=>send({method,params})
    const parent={threadId:'parent-1',turnId:'root-1'}
    const sub={threadId:'agent-1',turnId:'child-1'}
    if(method==='thread/start')return reply({
      thread:{id:parent.threadId,sessionId:'session-1'},cwd:process.cwd(),
      sandbox:{type:'readOnly'},approvalPolicy:'never'
    })
    if(method==='turn/start'){
      assert.equal(params.threadId,parent.threadId)
      const turn={id:'root-1',status:'inProgress'}
      reply({turn})
      emit('turn/started',{...parent,turn})
      emit('item/completed',{...parent,item:${JSON.stringify(spawn)}})
      emit('turn/started',${JSON.stringify(start)})
      return
    }
    if(method==='thread/read'){
      assert.equal(params.threadId,'agent-1')
      assert.equal(params.includeTurns,false)
      reply({thread:{...${JSON.stringify(meta)},cwd:process.cwd(),agentNickname:'Test'}})
      emit('item/completed',{...sub,item:{type:'agentMessage',text:'child answer'}})
      emit('item/completed',{...sub,item:{type:'commandExecution',command:'PRIVATE'}})
      emit('item/completed',{...sub,item:{type:'reasoning',text:'PRIVATE'}})
      emit('item/completed',{...sub,threadId:'unrelated',item:{type:'agentMessage',text:'PRIVATE'}})
      return
    }
    if(method==='turn/steer'||method==='turn/interrupt'){
      fs.appendFileSync('calls',JSON.stringify({method,params})+'\\n')
      if(method==='turn/steer')return reply({turnId:sub.turnId})
      reply({})
      emit('turn/completed',{...sub,turn:{id:'child-1',status:'interrupted'}})
      emit('item/completed',{...parent,item:{type:'agentMessage',id:'ok',text:'parent answer'}})
      emit('turn/completed',{...parent,turn:{id:'root-1',status:'completed'}})
      return
    }
    assert.fail(method)
  `,
  )
  const service = createService({ executable, projects: [cwd] })
  t.after(() => service.dispose())
  async function request(id, body, status = 200) {
    const res = await service.fetch(
      new Request(
        'http://localhost/api/codex?id=' + id,
        body
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ id, project: cwd, ...body }),
            }
          : {},
      ),
    )
    const data = await res.json()
    assert.equal(res.status, status, data.error)
    return data
  }
  const { id } = await request('', { action: 'run', prompt: 'parent task' })
  async function wait(check) {
    for (let i = 0; i < 200; i++) {
      const data = await request(id)
      const row = data.list.find((s) => s.id === id)
      if (check(row)) return { row, data }
      await delay(15)
    }
    assert.fail('missing agent state')
  }
  const { row, data } = await wait(
    (s) => s.agents?.[0]?.turnId && s.agents[0].reply,
  )
  assert.doesNotMatch(
    JSON.stringify(data.messages),
    /child answer|check this file/,
  )
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE/)
  assert.doesNotMatch(
    JSON.stringify(await request('')),
    /child answer|check this file/,
  )
  const cmd = {
    action: 'agentSteer',
    agentId: 'agent-1',
    agentTurnId: 'child-1',
    expectedWrite: false,
    prompt: 'more',
    runId: row.runId,
  }
  for (const bad of [
    { agentId: 'parent-1' },
    { agentId: 'unrelated' },
    { agentTurnId: 'old' },
    { runId: 'other' },
    { expectedWrite: true },
    { project: '/' },
    { prompt: ' ' },
  ])
    await request(id, { ...cmd, ...bad }, 400)
  assert.equal((await request(id, cmd)).ok, true)
  await request(id, { action: 'access', expectedWrite: false, write: true })
  await request(id, { ...cmd, expectedWrite: true }, 400)
  await request(id, { ...cmd, action: 'agentInterrupt' })
  const final = await wait((s) => s.status === 'done')
  assert.equal(final.row.agents[0].status, 'interrupted')
  assert.equal(final.row.agents[0].turnId, undefined)
  assert.equal(final.data.messages.at(-1).text, 'parent answer')
  await request(id, cmd, 400)
  assert.deepEqual(
    readFileSync(cwd + '/calls', 'utf8')
      .trim()
      .split('\n')
      .map(JSON.parse),
    [
      {
        method: 'turn/steer',
        params: {
          threadId: 'agent-1',
          expectedTurnId: 'child-1',
          input: [{ type: 'text', text: 'more' }],
        },
      },
      {
        method: 'turn/interrupt',
        params: { threadId: 'agent-1', turnId: 'child-1' },
      },
    ],
  )
})

test(
  'real CLI routes steering only to the running child, then interrupts it without ending the parent',
  { skip: !process.env.TEST_CODEX, timeout: 20000 },
  async (t) => {
    const parent = Promise.withResolvers(),
      first = Promise.withResolvers(),
      child = Promise.withResolvers()
    const { opts, requests } = await localProvider(t, async (n) => {
      const request = requests[n - 1]
      if (n === 1)
        return {
          type: 'function_call',
          id: 'fn1',
          call_id: 'spawn',
          namespace: 'multi_agent_v1',
          name: 'spawn_agent',
          arguments: JSON.stringify({ message: 'child fixture task' }),
        }
      const input = JSON.stringify(request.input)
      if (input.includes('parent fixture')) return parent.promise
      if (input.includes('additional guidance')) return child.promise
      return first.promise
    })
    appendFileSync(
      opts.cwd + '/config.toml',
      '\n[features]\nmulti_agent=true\n',
    )
    let agent
    const turn = runTurn({
      ...opts,
      interactive: true,
      write: false,
      prompt: 'parent fixture',
      onEvent(method, p) {
        if (method === 'dsh/agent') agent = p
      },
    })
    try {
      async function wait(check) {
        for (let i = 0; i < 250; i++) {
          if (check()) return
          await delay(15)
        }
        assert.fail('missing live subagent update')
      }
      await wait(() => agent?.turnId && requests.length >= 3)
      const cmd = {
        action: 'agentSteer',
        agentId: agent.id,
        agentTurnId: agent.turnId,
        prompt: 'additional guidance',
      }
      await turn.controlAgent(cmd, () => true)
      first.resolve('intermediate progress')
      await wait(() =>
        requests.some((r) =>
          JSON.stringify(r.input).includes('additional guidance'),
        ),
      )
      const delivered = requests.find((r) =>
        JSON.stringify(r.input).includes('additional guidance'),
      )
      assert.doesNotMatch(JSON.stringify(delivered.input), /parent fixture/)
      await turn.controlAgent({ ...cmd, action: 'agentInterrupt' }, () => true)
      await wait(() => agent.status === 'interrupted')
      assert.equal(agent.turnId, undefined)
      parent.resolve('parent done')
      assert.equal((await turn.done).status, 'done')
    } finally {
      turn.stop()
      first.resolve('progress')
      parent.resolve('done')
      child.resolve('done')
      await turn.done
    }
  },
)
