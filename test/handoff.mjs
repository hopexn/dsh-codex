import { planFiles } from '../lib/plan-files.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { historyIndex } from '../lib/history.js'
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
  const sessions = new Map([['test', s]])
  const base = mkdtempSync(join(tmpdir(), 'plan-test-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const files = planFiles(base)
  const relay = handoffService(
    {
      get: (name) => services[name],
      on(name, fn) {
        assert.equal(name, 'session/event')
        event = fn
      },
    },
    sessions,
    () => {},
    undefined,
    files,
  )
  t.after(() => relay.dispose())
  const start = () =>
    relay.start(s, { model: 'flash', turnId: plan.turnId }, () => true)
  return {
    s,
    files,
    policy,
    calls,
    relay,
    start,
    agent,
    event,
    services,
    sessions,
  }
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
  assert.match(calls[0].content[0].text, /plan\.md/)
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

test('DSH starts with the plan title or the assigned parallel scope', async (t) => {
  for (const scope of [undefined, '补充登录测试']) {
    const { s, calls, start } = fixture(t)
    s.messages[0].text = '\n# **修复登录超时**\n\n检查令牌刷新。'
    Object.assign(s, { parentTurnId: s.messages[0].turnId, parallelScope: scope })
    await start()
    const text = calls[0].content[0].text
    assert.equal(text.split('\n')[0], scope || '修复登录超时')
    assert.ok(!text.includes('检查令牌刷新'))
  }
})

test('DSH receives separate execution and rework instructions in the same session', async (t) => {
  const { s, calls, start, relay } = fixture(t)
  s.messages[0].text = '首次只修复加法，禁止委派。验收后再补类型检查。'
  await start()
  const initial = calls[0].content[0].text
  assert.equal(initial.split('\n')[0], '首次只修复加法，禁止委派。')
  assert.ok(!initial.includes(s.messages[0].text))
  assert.match(initial, /等待新的返工请求/)
  assert.match(initial, /不得代替或委派验收/)
  assert.doesNotMatch(initial, /可按需委派/)
  const notes = '补充非数字参数检查\n[CHANGES]'
  Object.assign(s.handoff, { status: 'changes', notes })
  await relay.start(s, { action: 'handoffRetry' }, () => true)
  assert.equal(calls[1].sessionId, calls[0].sessionId)
  assert.equal(s.handoffCards, undefined)
  const retry = calls[1].content[0].text
  assert.ok(!retry.includes(notes))
  const path = JSON.parse(retry.match(/返工文件：(.+)/)[1])
  assert.equal(readFileSync(path, 'utf8'), notes)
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
      assert.ok(prompt.includes('<plan>\nPlan\n</plan>'))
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

test('steering targets the live DSH session and cannot answer an approval', async (t) => {
  const { s, relay, start, agent, event, calls } = fixture(t)
  await start()
  agent.status = 'running'
  await relay.steer(s, '  补充测试  ')
  assert.equal(calls[1].sessionId, agent.id)
  assert.equal(calls[1].mode, 'steer')
  assert.equal(calls[1].content[0].text, '补充测试')
  event(agent.session, { type: 'approval/asked', data: { id: 'approval' } })
  await assert.rejects(relay.steer(s, 'continue'))
  assert.equal(s.handoff.blockedBy, 'approval')
  event(agent.session, { type: 'approval/decided', data: { id: 'approval' } })
  assert.equal(s.handoff.waiting, undefined)
  s.write = false
  await assert.rejects(relay.steer(s, 'continue'))
  assert.equal(calls.length, 2)
})

test('native catalog links descendants, isolates their reports and totals their usage once', async (t) => {
  const { s, relay, start, agent, event, services } = fixture(t)
  await start()
  const child = {
    id: 'child',
    session: { header: { id: 'child' } },
    status: 'running',
  }
  services.agents.get = (id) => (id === child.id ? child : agent)
  services.sessionProjections = {
    getProjections(session) {
      return {
        values: {
          tokenUsage: {
            uncachedInputTokens: session === child.session ? 2 : 10,
            cacheReadTokens: 3,
            cacheWriteTokens: 1,
            outputTokens: 4,
          },
        },
      }
    },
  }
  event(agent.session, {
    type: 'subagent/catalog',
    data: { childId: 'child', name: 'worker' },
  })
  assert.equal(relay.owner('child'), s)
  event(child.session, {
    type: 'tool/call',
    data: {
      name: 'ask_user_question',
      callId: 'q',
      arguments: JSON.stringify({
        questions: [
          { question: '选择范围' },
          { question: 'private', isSecret: true },
        ],
      }),
    },
  })
  assert.equal(s.handoff.catalog[0].waiting, 'q')
  assert.equal(s.handoff.catalog[0].waitingSummary, '选择范围')
  event(child.session, {
    type: 'tool/result',
    data: { message: { toolCallId: 'q' } },
  })
  assert.equal(s.handoff.catalog[0].waiting, undefined)
  function answer(session, text) {
    event(session, {
      type: 'assistant/message',
      data: { message: { content: [{ type: 'text', text }] } },
    })
  }
  answer(agent.session, 'root')
  answer(child.session, 'child')
  answer(child.session, 'child')
  assert.equal(s.handoff.report, 'root')
  assert.deepEqual(s.handoff.usage, { input: 20, output: 8, total: 28 })
  assert.deepEqual(savedHandoff(s.handoff).usage, s.handoff.usage)
  assert.equal(savedHandoff(s.handoff).catalog, undefined)
})

test('a blocked DSH report requires a user decision even with a change verdict', async (t) => {
  const { s, relay, start, event, agent } = fixture(t)
  await start()
  event(agent.session, {
    type: 'assistant/message',
    data: {
      message: {
        content: [{ type: 'text', text: 'scope conflict\n[BLOCKED]' }],
      },
    },
  })
  event(agent.session, {
    type: 'turn/end',
    data: { reason: { kind: 'completed' } },
  })
  await new Promise((resolve) => setTimeout(resolve, 350))
  relay.verify(s, (prompt) => {
    assert.match(prompt, /scope conflict/)
    s.messages.push({
      kind: 'Codex',
      text: 'needs user input\n[CHANGES]',
      turnId: 'review',
    })
    return { reviewTurnId: 'review', done: Promise.resolve() }
  })
  await Promise.resolve()
  assert.equal(s.handoff.status, 'blocked')
  await assert.rejects(relay.start(s, { action: 'handoffRetry' }, () => true))
})

test('delegation without review still requires a current Codex plan', async (t) => {
  const { s, relay, calls, event, agent } = fixture(t)
  s.id = 'direct-session'
  s.title = 'DSH · sample'
  const plan = s.messages.pop()
  const body = { model: 'flash', turnId: plan.turnId, text: 'raw-request' }
  await assert.rejects(relay.start(s, body, () => true, false))
  plan.text = '# 执行计划\n目标：修复登录超时\nprivate-task'
  s.messages.push(plan)
  s.write = false
  await assert.rejects(relay.start(s, body, () => true, false))
  s.write = true
  await relay.start(s, body, () => true, false)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].content[0].text.split('\n')[0], '修复登录超时')
  assert.doesNotMatch(calls[0].content[0].text, /private-task|raw-request/)
  assert.doesNotMatch(calls[0].content[0].text, /验收由外部/)
  event(agent.session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'private-result' }] } },
  })
  event(agent.session, {
    type: 'turn/end',
    data: { reason: { kind: 'completed' } },
  })
  await new Promise((resolve) => setTimeout(resolve, 350))
  assert.equal(s.handoff.status, 'delivered')
  assert.equal(s.messages.at(-1).text, 'private-result')
  assert.throws(() => relay.verify(s, () => assert.fail()))
  const dir = mkdtempSync(join(tmpdir(), 'dsh-direct-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'index.json')
  historyIndex(path, new Map([[s.id, s]])).save()
  assert.doesNotMatch(readFileSync(path, 'utf8'), /private-/)
  const restored = new Map()
  historyIndex(path, restored)
  const row = restored.get(s.id)
  assert.equal(row.thread, s.thread)
  assert.equal(row.handoff.sessionId, agent.id)
  assert.equal(row.handoff.status, 'delivered')
  assert.equal(row.auto, undefined)
})

test('one group counts snapshots only once and cancels other active worktrees on exhaustion', async (t) => {
  const { s, start, relay, event, agent, sessions, services } = fixture(t)
  const group = { turnId: 'turn-first', budget: 20, total: 0, usage: new Map() }
  Object.assign(s, { id: 'first', parallelScope: 'One', group })
  await assert.rejects(start, /用量统计/)
  services.sessionProjections = {
    getProjections: () => ({
      values: {
        tokenUsage: {
          uncachedInputTokens: 8,
          outputTokens: 2,
        },
      },
    }),
  }
  const cancelled = []
  agent.cancel = () => cancelled.push('first')
  await start()
  const other = {
    ...s,
    id: 'second',
    parallelScope: 'Two',
    handoff: { ...s.handoff, sessionId: 'second' },
  }
  const second = {
    id: 'second',
    session: { header: { id: 'second', cwd: s.project } },
    status: 'idle',
    cancel: () => cancelled.push('second'),
  }
  sessions.set('second', other)
  services.agents.get = (id) => (id === agent.id ? agent : second)
  const attempt = { type: 'assistant/attempt', data: {} }
  event(agent.session, attempt)
  event(agent.session, attempt)
  assert.equal(group.total, 10)
  assert.equal(cancelled.length, 0)
  event(second.session, attempt)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(group.total, 20)
  assert.deepEqual(cancelled.sort(), ['first', 'second'])
  for (const task of [s, other]) {
    assert.equal(task.handoff.exhausted, true)
    assert.equal(task.handoff.status, 'ready')
    Object.assign(task.handoff, { status: 'changes', notes: 'try again' })
    await assert.rejects(
      relay.start(task, { action: 'handoffRetry' }, () => true),
    )
  }
})

test('restore a completed receipt from the exact stored request without reviving automation or replaying work', async (t) => {
  const { s, agent, services, calls, relay, start } = fixture(t)
  await start()
  const { requestId } = calls[0]
  s.handoff = savedHandoff(s.handoff)
  const end = {
    type: 'turn/end',
    data: { turn: 3, reason: { kind: 'completed' } },
  }
  const events = [
    { type: 'turn/start', data: { turn: 3 } },
    {
      type: 'user/message',
      data: { source: { kind: 'user', rpcId: requestId } },
    },
    {
      type: 'assistant/message',
      data: {
        message: {
          content: [
            { type: 'reasoning', text: 'PRIVATE' },
            { type: 'text', text: 'report' },
          ],
        },
      },
    },
    end,
  ]
  let disposed = 0
  const cut = {
    header: agent.session.header,
    cursor: 3,
    persistedEventCount: 3,
    data: { readEvents: async (from, to) => events.slice(from, to) },
    [Symbol.dispose]() {
      disposed++
    },
  }
  services.sessionQuery = { observeSession: async () => cut }
  services.agents.get = () => undefined
  const restore = () => relay.recover(s, () => true)
  await assert.rejects(restore) // Synthetic closers in cold logs do not count.
  cut.persistedEventCount = 4
  events[1].data.source.rpcId = 'another'
  await assert.rejects(restore)
  events[1].data.source.rpcId = requestId
  cut.header.cwd = '/other'
  await assert.rejects(restore)
  cut.header.cwd = s.project
  events.push({ type: 'turn/start', data: { turn: 4 } })
  cut.persistedEventCount++
  await assert.rejects(restore)
  events.pop()
  cut.persistedEventCount--
  await restore()
  assert.equal(disposed, 5)
  assert.equal(s.handoff.report, 'report')
  assert.equal(s.handoff.status, 'ready')
  assert.equal(s.auto, undefined)
  assert.equal(relay.recoverable(s), false)
  s.messages.push({ kind: 'Codex', turnId: 'review', text: 'retry\n[CHANGES]' })
  relay.verify(s, () => ({ done: Promise.resolve(), reviewTurnId: 'review' }))
  await Promise.resolve()
  assert.equal(s.handoff.status, 'changes')
  await assert.rejects(relay.start(s, { action: 'handoffRetry' }, () => true))
  assert.equal(calls.length, 1)
})

test('recovery associates delayed file changes only with the requested turn', async (t) => {
  const { s, agent, services, calls, relay, start } = fixture(t)
  await start()
  s.handoff = savedHandoff(s.handoff)
  const change = (turn) => ({ type: 'workspace/changes', data: { turn } })
  const events = [
    change(1),
    { type: 'turn/start', data: { turn: 2 } },
    {
      type: 'user/message',
      data: { source: { kind: 'user', rpcId: calls[0].requestId } },
    },
    change(1),
    {
      type: 'assistant/message',
      data: { message: { content: [{ type: 'text', text: 'ok' }] } },
    },
    { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } },
    change(2),
    change(1),
  ].map((event, seq) => ({ ...event, seq }))
  services.workspaceChanges = { diff() {} }
  agent.session.seq = events.length
  agent.session.readEvents = async (start, end) => events.slice(start, end)
  await relay.recover(s, () => true)
  assert.deepEqual(s.handoff.changeRefs, [{ seq: 6, turn: 2 }])
  assert.equal(calls.length, 1)
})

test('DSH file previews are restricted to known turns, scoped visible files and non-sensitive text', async (t) => {
  const { s, agent, services, relay, start, event } = fixture(t)
  const summary = {
    cwd: s.project,
    turn: 1,
    total: 4,
    files: [
      { path: 'src/example.js', added: 1, deleted: 0 },
      { path: '../outside' },
      { path: '/absolute' },
      { path: '.env' },
    ],
  }
  let line = '+valid'
  services.workspaceChanges = {
    summary(id, seq) {
      assert.equal(id, agent.id)
      assert.equal(seq, 15)
      return summary
    },
    async diff() {
      return {
        kind: 'text',
        path: summary.files[0].path,
        hunks: [
          { oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, lines: [line] },
        ],
      }
    },
  }
  await start()
  const file = (index, seq = 15) => relay.changes(s, { seq, index })
  await assert.rejects(file(0))
  event(agent.session, { type: 'turn/start', data: { turn: 1 } })
  for (const seq of [10, 15])
    event(agent.session, { type: 'workspace/changes', seq, data: { turn: 1 } })
  event(agent.session, {
    type: 'workspace/changes',
    seq: 18,
    data: { turn: 2 },
  })
  assert.deepEqual(s.handoff.changeRefs, [{ seq: 15, turn: 1 }])
  await assert.rejects(file(0, 10))
  const list = await file()
  assert.equal(list.files.length, 1)
  assert.ok(list.hidden)
  assert.match((await file(0)).patch, /\+valid/)
  for (const i of [1, 2, 3, 4, -1, '0']) await assert.rejects(file(i))
  line = '+password = "example-key"'
  await assert.rejects(file(0))
  summary.cwd = '/other'
  await assert.rejects(file())
})

test('missing plan prevents verification and never dispatches a retry', async (t) => {
  const { s, files, relay, start, calls } = fixture(t)
  await start()
  rmSync(files.read(s.handoff.file).path)
  Object.assign(s.handoff, { status: 'ready', report: 'report' })
  assert.throws(() => relay.verify(s, () => assert.fail()))
  Object.assign(s.handoff, { status: 'changes', notes: 'fix' })
  await assert.rejects(relay.start(s, { action: 'handoffRetry' }, () => true))
  assert.equal(calls.length, 1)
})

test('replacing a task keeps its plan and reports in the session history without saving text', async (t) => {
  const { s, files, relay, start } = fixture(t)
  s.id = 'history-session'
  s.title = 'archive'
  await start()
  const prior = s.handoff.file
  const originalId = s.handoff.id
  s.handoff.report = 'private report'
  s.handoff.reviewTurnId = 'original-review'
  files.append(prior, 'report', 'private report')
  s.handoff.status = 'passed'
  s.messages.push({
    kind: 'Codex',
    turnId: 'second',
    plan: true,
    text: 'second plan',
  })
  await relay.start(s, { model: 'flash', turnId: 'second' }, () => true)
  const dir = mkdtempSync(join(tmpdir(), 'history-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'index.json')
  historyIndex(path, new Map([[s.id, s]])).save()
  assert.doesNotMatch(readFileSync(path, 'utf8'), /private report|second plan/)
  const sessions = new Map()
  historyIndex(path, sessions)
  const restored = sessions.get(s.id)
  assert.equal(
    files.read(restored.planHistory[0], 'report-01.md').text,
    'private report',
  )
  assert.equal(files.read(restored.handoff.file).text, 'second plan')
  assert.equal(restored.handoffCards.length, 1)
  const [card] = restored.handoffCards
  assert.equal(card.id, originalId)
  assert.equal(card.fileId, prior.id)
  assert.equal(card.turnId, 'turn-first')
  assert.equal(card.reviewTurnId, 'original-review')
  assert.equal(card.status, 'passed')
  assert.equal(card.sessionId, 'session-test')
  assert.equal(card.requestId, undefined)
  assert.equal(card.report, undefined)
})

test('handoff uses the DSH directory owner and rework keeps its session', async (t) => {
  const { s, services, start, relay, agent } = fixture(t)
  const created = []
  services.workspaceRegistry = {
    async resolveByPath(path) {
      assert.equal(path, s.project)
      return { id: 'same-folder', defaultEnvironmentId: 'env' }
    },
    list: () => assert.fail('the host decides between matching groups'),
  }
  services.sessionController.create = async (options) => {
    created.push(options)
    return { sessionId: agent.id }
  }
  await start()
  Object.assign(s.handoff, { status: 'changes', notes: 'fix' })
  await relay.start(s, { action: 'handoffRetry' }, () => true)
  assert.deepEqual(created, [{ workspaceId: 'same-folder' }])
})

test('list-only registries match the exact physical directory across DSH versions', async (t) => {
  for (const source of ['environment', 'path', 'unregistered']) {
    const { s, services, start, agent } = fixture(t)
    services.workspaceRegistry = {
      list: () => [
        { id: 'broken', defaultEnvironmentId: 'missing' },
        { id: 'parent', path: join(s.project, '..') },
        ...(source === 'unregistered'
          ? []
          : [
              source === 'path'
                ? { id: 'match', path: s.project + '/.' }
                : { id: 'match', defaultEnvironmentId: 'here' },
            ]),
      ],
      environments: {
        mainDirectory(id) {
          if (id !== 'here') throw Error('offline')
          return s.project
        },
      },
    }
    services.sessionController.create = async (options) => {
      assert.deepEqual(
        options,
        source === 'unregistered'
          ? { cwd: s.project }
          : { workspaceId: 'match' },
      )
      return { sessionId: agent.id }
    }
    await start()
  }
})

test('a stale or failed workspace lookup must not create an ungrouped session', async (t) => {
  const { s, services, relay } = fixture(t)
  const body = { model: 'flash', turnId: s.messages[0].turnId }
  let valid = true
  let created = 0
  services.sessionController.create = async () => {
    created++
  }
  services.workspaceRegistry = {
    async resolveByPath() {
      throw Error('offline')
    },
  }
  await assert.rejects(
    relay.start(s, body, () => valid),
    /offline/,
  )
  services.workspaceRegistry.resolveByPath = async () => {
    valid = false
    return { id: 'group' }
  }
  await assert.rejects(
    relay.start(s, body, () => valid),
    /会话已变化/,
  )
  assert.equal(created, 0)
})

test('independent runs of the same plan keep cards beyond the file index limit', async (t) => {
  const { s, start, services, relay } = fixture(t)
  const ids = []
  for (let i = 0; i < 32; i++) {
    await start()
    ids.push(s.handoff.id)
    s.handoff.status = 'stopped'
  }
  assert.equal(s.planHistory.length, 30)
  assert.deepEqual(
    s.handoffCards.map((card) => card.id),
    ids.slice(0, -1),
  )
  assert.ok(s.handoffCards.every((card) => card.turnId === 'turn-first'))
  const last = s.handoff
  const cards = s.handoffCards
  services.sessionController.prompt = async () => {
    throw Object.assign(Error('bad image'), {
      code: 'session/attachment-invalid',
    })
  }
  await assert.rejects(
    relay.start(s, { model: 'flash', turnId: last.turnId }, () => true, false, [
      'data:image/png;base64,AA==',
    ]),
    /DSH 未接收图片/,
  )
  assert.equal(s.handoff, last)
  assert.equal(s.handoffCards, cards)
})

test('closing a pending review cannot cancel a running task or relaunch it from host events', async (t) => {
  const { s, start, relay, agent, event } = fixture(t)
  await start()
  assert.throws(() => relay.close(s))
  s.handoff.status = 'changes'
  relay.close(s)
  event(agent.session, { type: 'turn/start', data: { turn: 2 } })
  assert.equal(savedHandoff(s.handoff).status, 'closed')
  assert.throws(() => relay.close(s))
})
