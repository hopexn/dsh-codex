import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { historyIndex } from '../lib/history.js'
import { turnRecorder, put } from '../lib/transcript.js'

const fresh = () => ({ messages: [], commandCount: 0, project: '/work' })
test('resumed usage from a previous turn cannot claim the review answer', () => {
  const s = fresh()
  const record = turnRecorder(s)
  record('thread/tokenUsage/updated', { turnId: 'plan' })
  record('turn/started', { turn: { id: 'review' } })
  record('item/completed', {
    turnId: 'review',
    item: { id: 'answer', type: 'agentMessage', text: '[CHANGES]' },
  })
  assert.equal(s.messages.at(-1).turnId, 'review')
})

test('reloading a session invalidates stale diff actions while live updates reuse the key', () => {
  const s = fresh()
  const record = turnRecorder(s)
  record('turn/diff/updated', { diff: 'initial' })
  const key = s.messages[0].key
  record('turn/diff/updated', { diff: 'final' })
  assert.equal(s.messages[0].key, key)
  const reload = fresh()
  turnRecorder(reload, true)('turn/diff/updated', { diff: 'different' })
  assert.notEqual(reload.messages[0].key, key)
})

test('plan and agent events update in place, omitting private tool results and prompts', () => {
  const s = fresh()
  const record = turnRecorder(s)
  for (const status of ['inProgress', 'completed'])
    record('turn/plan/updated', {
      plan: [{ step: 'Test', status, raw: 'private' }],
    })
  assert.deepEqual(s.plan.plan, [{ step: 'Test', status: 'completed' }])
  const child = 'private-12345678'
  const agent = {
    id: 'a',
    type: 'collabAgentToolCall',
    tool: 'spawnAgent',
    receiverThreadIds: [child],
    prompt: 'private',
  }
  record('item/started', { item: agent })
  record('item/completed', {
    item: {
      ...agent,
      agentsStates: { [child]: { status: 'completed', message: 'private' } },
    },
  })
  record('item/completed', {
    item: {
      id: 'm',
      type: 'mcpToolCall',
      server: 'docs',
      tool: 'read',
      arguments: 'private',
      result: 'private',
    },
  })
  record('item/completed', {
    item: { id: 'w', type: 'webSearch', query: 'topic' },
  })
  record('item/plan/delta', { itemId: 'p', delta: 'draft' })
  record('item/completed', {
    turnId: 't',
    item: { id: 'p', type: 'plan', text: 'Final plan' },
  })
  assert.deepEqual(
    s.messages.map((m) => m.kind),
    ['子代理', '工具', '搜索', 'Codex'],
  )
  assert.match(s.messages[0].text, /12345678 已完成/)
  assert.match(s.messages[1].text, /docs · read/)
  assert.equal(s.messages[3].plan, true)
  assert.equal(s.messages[3].turnId, 't')
  assert.doesNotMatch(JSON.stringify(s), /private|draft/)
})

test('streamed text and parallel commands are finalized once without losing long instructions', () => {
  const s = fresh()
  const text = 'first' + 'a'.repeat(31995)
  put(s, { kind: '你', text })
  const record = turnRecorder(s)
  for (const id of ['one', 'two'])
    record('item/started', {
      item: { type: 'commandExecution', id, command: id },
    })
  record('item/commandExecution/outputDelta', { itemId: 'two', delta: 'B' })
  record('item/commandExecution/outputDelta', { itemId: 'one', delta: 'A' })
  record('item/agentMessage/delta', { itemId: 'reply', delta: 'part' })
  record('item/completed', {
    item: {
      type: 'commandExecution',
      id: 'two',
      exitCode: 0,
      aggregatedOutput: 'B!',
    },
  })
  record('item/completed', {
    item: { type: 'commandExecution', id: 'one', exitCode: 1 },
  })
  record('item/completed', {
    item: { type: 'agentMessage', id: 'reply', text: 'full' },
  })
  record('item/agentMessage/delta', { itemId: 'reply', delta: 'duplicate' })
  assert.deepEqual(
    s.messages.map((m) => m.text),
    [text, 'one', 'two', 'B!', 'A', 'full'],
  )
  assert.equal(s.messages[2].commandId, s.messages[3].commandId)
  assert.equal(s.messages[1].commandId, s.messages[4].commandId)
})

test('text budget evicts a complete command pair without losing a parallel stream', () => {
  const s = fresh()
  const add = (kind, text, commandId) =>
    put(s, { turnId: 't', kind, text, commandId })
  add('你', 'prompt')
  add('命令', 'slow', 'a')
  add('命令', 'quick', 'b')
  add('执行中', 'partial', 'a')
  add('退出码 0', 'x'.repeat(30000), 'b')
  for (let i = 0; i < 19; i++) add('Codex', 'y'.repeat(30000))
  assert.equal(s.older, true)
  assert.deepEqual(
    s.messages.slice(0, 3).map((m) => m.text),
    ['prompt', 'slow', 'partial'],
  )
  assert.ok(!s.messages.some((m) => m.commandId === 'b'))
  assert.ok(s.messages.reduce((sum, m) => sum + m.text.length, 0) <= 600000)
})

test('context follows the last call, independently from cumulative thread usage', () => {
  const s = fresh()
  const record = turnRecorder(s)
  record('thread/tokenUsage/updated', {
    tokenUsage: { last: { totalTokens: 42 }, modelContextWindow: 1024 },
  })
  assert.deepEqual(s.usage, {
    used: 42,
    window: 1024,
    last: { totalTokens: 42 },
  })
  const last = {
    totalTokens: 32,
    inputTokens: 24,
    cachedInputTokens: 10,
    cacheWriteInputTokens: 0,
    outputTokens: 8,
    reasoningOutputTokens: 5,
  }
  const total = { ...last, totalTokens: 3500, inputTokens: 3492 }
  s.model = 'model-A'
  const event = {
    tokenUsage: {
      last: { ...last, unrelated: 'private' },
      total,
      modelContextWindow: 2048,
    },
  }
  record('thread/tokenUsage/updated', event)
  record('thread/tokenUsage/updated', event)
  s.model = 'model-B'
  record('thread/tokenUsage/updated', {
    tokenUsage: { last: { totalTokens: -1 } },
  })
  assert.deepEqual(s.usage, {
    used: 32,
    window: 2048,
    model: 'model-A',
    last,
    total,
  })
  record('thread/tokenUsage/updated', {
    tokenUsage: {
      last: { totalTokens: 0, inputTokens: 'private' },
      modelContextWindow: null,
    },
  })
  assert.deepEqual(s.usage, {
    used: 0,
    model: 'model-B',
    last: { totalTokens: 0 },
  })
})

test('the private history index restores the source model and validated token counts', (t) => {
  const dir = mkdtempSync(tmpdir() + '/dsh-usage-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = dir + '/sessions.json'
  const session = {
    ...fresh(),
    id: 'session-1',
    thread: 'thread-1',
    title: 'Test',
    usage: {
      used: 80,
      model: 'model-A',
      window: 1024,
      last: { totalTokens: 80 },
      total: { totalTokens: 700 },
    },
  }
  const sessions = new Map()
  const history = historyIndex(file, sessions)
  sessions.set(session.id, session)
  history.save()
  const [row] = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(row.usage, session.usage)
  row.usage.last.unrelated = 'private'
  row.usage.total.inputTokens = -9
  row.usage.window = 'private'
  row.usage.used = 1234
  writeFileSync(
    file,
    JSON.stringify([row, { ...row, id: 'session-2', usage: undefined }]),
  )
  const restored = new Map()
  historyIndex(file, restored)
  assert.deepEqual(restored.get(session.id).usage, {
    used: 80,
    model: 'model-A',
    last: { totalTokens: 80 },
    total: { totalTokens: 700 },
  })
  assert.equal(restored.get('session-2').usage, undefined)
})

test('only successful patches produce a diff, aggregated per turn and refreshed in place', () => {
  const s = fresh()
  const record = turnRecorder(s)
  const change = {
    path: '/work/src/sum.js',
    kind: { type: 'add' },
    diff: 'const x = 1;\n',
  }
  record('item/completed', {
    item: {
      type: 'fileChange',
      id: '1',
      changes: [change],
      status: 'declined',
    },
  })
  assert.equal(s.messages[0].kind, '未应用的变更')
  assert.equal(s.messages.length, 1)
  record('item/completed', {
    item: {
      type: 'fileChange',
      id: '2',
      changes: [change],
      status: 'completed',
    },
  })
  assert.equal(s.messages[1].text, '新增  src/sum.js')
  assert.match(
    s.messages[2].text,
    /\+\+\+ b\/src\/sum\.js\n@@ -0,0 \+1,1 @@\n\+const x/,
  )
  record('turn/diff/updated', { diff: 'one' })
  record('turn/diff/updated', { diff: 'two' })
  const next = turnRecorder(s)
  next('turn/diff/updated', { diff: 'three' })
  const all = () =>
    s.messages.filter((m) => m.kind === '差异').map((m) => m.text)
  assert.deepEqual(all(), ['two', 'three'])
  next('turn/diff/updated', { diff: '' })
  assert.deepEqual(all(), ['two'])
})
