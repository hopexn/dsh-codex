import { test } from 'node:test'
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { handoffService, planFor, savedHandoff } from '../lib/handoff.js'

function fixture(t) {
  const project = realpathSync('.')
  const plan = { kind: 'Codex', turnId: 'turn-first', text: 'Plan', plan: true }
  const s = {
    project,
    status: 'done',
    thread: 'codex-thread',
    write: true,
    messages: [plan],
  }
  const policy = { mode: 'workspace-write', workspaceRoot: project }
  let event
  const agent = {
    id: 'session-test',
    session: { header: { id: 'session-test', cwd: project } },
    status: 'idle',
    ctx: { get: () => ({ resolve: () => policy }) },
  }
  const calls = []
  const services = {
    agents: { get: () => agent },
    sessionController: {
      create: async () => ({ sessionId: agent.id }),
      prompt: async (request) => calls.push(request),
    },
    sandboxPolicy: { resolve: () => policy },
    subagents: {
      capacityOf: () => ({ running: 0 }),
      drainDescendants: async () => {},
    },
    agentDefaultModel: {
      currentSelection: () => ({ provider: 'fixture', model: 'flash' }),
    },
  }
  const relay = handoffService(
    {
      get: (name) => services[name],
      on(name, fn) {
        assert.equal(name, 'session/event')
        event = fn
      },
    },
    new Map([['test', s]]),
    () => {},
  )
  t.after(() => relay.dispose())
  const start = () =>
    relay.start(s, { model: 'flash', turnId: plan.turnId }, () => true)
  return { s, policy, calls, relay, start, agent, event, services }
}

test('handoff only admits complete, current, workspace-scoped panel plans', async (t) => {
  const { s, policy, calls, start } = fixture(t)
  for (const attrs of [
    { status: 'running' },
    { cloud: 'remote' },
    { delegations: [{}] },
    { queue: [{}] },
    { requests: [{}] },
    { messages: [...s.messages, { kind: '你' }] },
  ])
    assert.equal(planFor({ ...s, ...attrs }), undefined)
  for (const write of [false, 'invalid']) {
    s.write = write
    await assert.rejects(start)
  }
  s.write = true
  policy.mode = 'danger-full-access'
  await assert.rejects(start)
  policy.mode = 'workspace-write'
  policy.additionalWritableRoots = ['/']
  await assert.rejects(start)
  policy.additionalWritableRoots = []
  await start()
  await assert.rejects(start)
  assert.equal(calls.length, 1)
  assert.match(calls[0].content[0].text, /Plan/)
})

test('sync the native preset only for the idle execution session, including rework', async (t) => {
  const { s, agent, services, policy, calls, start, relay } = fixture(t)
  const applied = []
  services.permissionPresets = {
    current: () => policy.mode,
    setPreset({ sessionId, preset }) {
      assert.equal(sessionId, agent.id)
      applied.push(preset)
      policy.mode = preset
    },
  }
  s.write = 'full'
  agent.status = 'running'
  await assert.rejects(start)
  assert.deepEqual(applied, [])
  agent.status = 'idle'
  await start()
  assert.deepEqual(applied, ['danger-full-access'])
  s.write = true
  Object.assign(s.handoff, { status: 'changes', notes: 'fix' })
  await relay.start(s, { action: 'handoffRetry' }, () => true)
  assert.deepEqual(applied, ['danger-full-access', 'workspace-write'])
  assert.equal(calls[0].sessionId, calls[1].sessionId)
})

test('never submit a prompt if DSH cannot apply the selected preset', async (t) => {
  const { s, services, calls, start, policy } = fixture(t)
  s.write = 'full'
  await assert.rejects(start)
  services.permissionPresets = { setPreset() {} }
  await assert.rejects(start)
  services.permissionPresets.setPreset = () => {
    throw Error('unsupported')
  }
  await assert.rejects(start)
  assert.equal(calls.length, 0)
  policy.mode = 'danger-full-access'
  delete services.permissionPresets
  await start()
  assert.equal(calls.length, 1)
})

test('DSH receives separate execution and rework instructions in the same session', async (t) => {
  const { s, calls, start, relay } = fixture(t)
  s.messages[0].text = '首次只修复加法，禁止委派。验收后再补类型检查。'
  await start()
  const initial = calls[0].content[0].text
  assert.ok(initial.includes(s.messages[0].text))
  assert.match(initial, /等待新的返工请求/)
  assert.match(initial, /不得代替或委派验收/)
  assert.doesNotMatch(initial, /可按需委派/)
  const notes = '补充非数字参数检查\n[CHANGES]'
  Object.assign(s.handoff, { status: 'changes', notes })
  await relay.start(s, { action: 'handoffRetry' }, () => true)
  assert.equal(calls[1].sessionId, calls[0].sessionId)
  const retry = calls[1].content[0].text
  assert.ok(retry.includes(notes))
  assert.doesNotMatch(retry, /这是首次执行/)
})

test('only final text from the correct host session and review turn can pass', async (t) => {
  const { s, relay, start, event, agent } = fixture(t)
  await start()
  const message = {
    type: 'assistant/message',
    data: {
      message: {
        content: [
          { type: 'reasoning', text: 'private' },
          { type: 'text', text: 'report' },
        ],
      },
    },
  }
  event({ ...agent.session }, message)
  assert.equal(s.handoff.report, undefined)
  event(agent.session, message)
  event(agent.session, {
    type: 'turn/end',
    data: { reason: { kind: 'completed' } },
  })
  await new Promise((resolve) => setTimeout(resolve, 350))
  assert.equal(s.handoff.status, 'ready')
  assert.equal(s.handoff.report, 'report')
  const saved = savedHandoff(s.handoff)
  assert.equal(saved.status, 'detached')
  assert.ok(!('report' in saved))
  for (const [turnId, text, status] of [
    ['old', '[PASS]', 'ready'],
    ['review', 'unconfirmed', 'ready'],
    ['review', 'OK\n[PASS]', 'passed'],
  ]) {
    s.messages.push({ kind: 'Codex', text, turnId })
    relay.verify(s, (prompt) => {
      assert.ok(prompt.includes('report') && !prompt.includes('private'))
      return { reviewTurnId: 'review', done: Promise.resolve() }
    })
    await Promise.resolve()
    assert.equal(s.handoff.status, status)
  }
})

test('a change of workspace or an uncertain admission cannot replay a DSH write', async (t) => {
  const { s, services, start, agent, calls } = fixture(t)
  agent.session.header.cwd = '/other'
  await assert.rejects(start)
  assert.equal(calls.length, 0)
  agent.session.header.cwd = s.project
  services.sessionController.prompt = async () => {
    calls.push(1)
    throw Error('transport')
  }
  await assert.rejects(start, /transport/)
  assert.equal(s.handoff.status, 'detached')
  await assert.rejects(start)
  assert.equal(calls.length, 1)
})
