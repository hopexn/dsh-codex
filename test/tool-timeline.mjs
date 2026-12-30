import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { put, turnRecorder } from '../lib/transcript.js'

// Exercise the same helpers shipped in DSH's self-contained browser module.
const source = readFileSync(
  new URL('../lib/client.js', import.meta.url),
  'utf8',
)
const { transcriptRows, visibleToolSteps, toolSummary, commandPreview } =
  runInNewContext(
    source.slice(
      source.indexOf('const toolIcons ='),
      source.indexOf('function ToolStep('),
    ) + '\n({transcriptRows,visibleToolSteps,toolSummary,commandPreview})',
    { tr: (source) => source },
  )
const message = (kind, text) => ({ kind, text })
const call = (id, turnId = 'one') => ({
  kind: '命令',
  text: 'command ' + id,
  commandId: id,
  turnId,
})
const result = (id, kind = '退出码 0') => ({
  kind,
  text: 'output ' + id,
  commandId: id,
})

test('a stream groups concurrent commands once while preserving their own outputs and failure status', () => {
  const commands = [call('a'), call('b')]
  const answer = message('Codex', 'answer')
  const stream = [
    ...commands,
    result('b', '执行中'),
    answer,
    result('a', '退出码 2'),
  ]
  const [running, visible] = transcriptRows(stream)
  assert.equal(visible, answer)
  assert.equal(running.calls.length, 2)
  assert.equal(running.calls[0].result, stream[4])
  assert.equal(running.calls[1].result, stream[2])
  assert.equal(toolSummary(running.calls, true).pending, running.calls[1])
  assert.equal(toolSummary(running.calls, true).errors, 1)
  assert.equal(toolSummary(running.calls, false).stopped, 1)
  stream[2] = result('b')
  const [done] = transcriptRows(stream)
  assert.equal(done.calls[0].message, commands[0])
  assert.equal(toolSummary(done.calls, true).label, '已运行 2 条命令')
  assert.equal(toolSummary(done.calls, false).stopped, 0)
})

test('a large live or restored turn keeps commands paired at the 200-message boundary', () => {
  for (const restored of [false, true]) {
    const s = {
      messages: [],
      commandCount: 0,
      thread: restored ? undefined : 'thread',
    }
    const record = turnRecorder(s, restored)
    const emit = (item) => record('item/completed', { turnId: 'one', item })
    if (restored)
      emit({
        type: 'userMessage',
        id: 'prompt',
        content: [{ type: 'text', text: 'task' }],
      })
    else put(s, { turnId: 'one', kind: '你', text: 'task' })
    for (let i = 0; i < 92; i++)
      emit({
        type: 'commandExecution',
        id: String(i),
        command: 'cmd ' + i,
        aggregatedOutput: 'output ' + i,
        exitCode: i === 25 || i === 41 ? 2 : 0,
      })
    for (let i = 0; i < 13; i++)
      emit({
        type: 'agentMessage',
        id: 'p' + i,
        phase: 'commentary',
        text: 'checking',
      })
    emit({
      id: 'edit',
      type: 'fileChange',
      status: 'completed',
      changes: [{ path: 'a', kind: { type: 'add' }, diff: 'ok' }],
    })
    emit({ type: 'agentMessage', id: 'reply', text: 'done' })
    assert.equal(s.older, true)
    assert.ok(s.messages.length <= 200)
    assert.equal(s.messages[1].kind, '命令')
    const rows = transcriptRows(s.messages)
    assert.equal(rows.length, 3)
    const [prompt, group, reply] = rows
    assert.equal(prompt.text, 'task')
    assert.equal(group.diff.kind, '差异')
    assert.equal(group.calls.length, 92)
    assert.equal(group.calls[0].message.text, 'cmd 1')
    assert.equal(group.calls[0].result.text, 'output 1')
    assert.equal(toolSummary(group.calls, false).errors, 2)
    assert.equal(reply.text, 'done')
  }
})

test('a result without a command stays expandable and uses normal exit, failure and interruption states', () => {
  const success = result('lost')
  const failure = result('failed', '退出码 2')
  const interrupted = result('stopped', '命令中断')
  const live = result('running', '执行中')
  const rows = transcriptRows([
    success,
    failure,
    interrupted,
    live,
    call('a'),
    result('a'),
  ])
  assert.equal(rows.length, 1)
  const [group] = rows
  assert.equal(visibleToolSteps(group, false, false).length, 0)
  assert.equal(group.calls.length, 5)
  assert.equal(group.calls[0].result, success)
  assert.equal(group.calls[1].result, failure)
  assert.equal(group.calls[2].result, interrupted)
  assert.equal(group.calls[3].result, live)
  assert.equal(group.calls[4].message.text, 'command a')
  const summary = toolSummary(group.calls, true)
  assert.equal(summary.errors, 1)
  assert.equal(summary.stopped, 1)
  assert.equal(summary.pending, group.calls[3])
})

test('an ID-less result stays separate from real errors and does not steal another command', () => {
  const output = message('退出码 0', 'standalone')
  const error = message('错误', 'real failure')
  const [group, notice] = transcriptRows([
    output,
    call('a'),
    result('a'),
    error,
  ])
  assert.equal(group.calls.length, 2)
  assert.equal(group.calls[0].result, output)
  assert.equal(group.calls[1].result.text, 'output a')
  assert.equal(toolSummary(group.calls, false).errors, 0)
  assert.equal(notice, error)
})

test('groups never cross user, interactive, answer or turn boundaries', () => {
  for (const boundary of [
    '你',
    '答复',
    '审批',
    '错误',
    '提示',
    'Codex',
    '计划',
  ]) {
    const mid = message(boundary, 'important')
    const rows = transcriptRows([call('a'), mid, call('b'), call('c', 'two')])
    assert.equal(rows.length, 4)
    assert.equal(rows[1], mid)
    for (const i of [0, 2, 3]) assert.equal(rows[i].calls.length, 1)
  }
  const note = { ...message('Codex', 'progress'), commentary: true }
  const diff = message('差异', 'patch')
  const rows = transcriptRows([note, diff])
  assert.equal(rows[0], note)
  assert.equal(rows[1], diff)
})

test('live and restored CLI tools fold with progress, preserve public answers and diff actions, and exclude private payloads', () => {
  for (const restored of [true, false]) {
    const s = { messages: [], commandCount: 0 }
    const record = turnRecorder(s, restored)
    function item(id, type, props = {}) {
      const base = { id, type, ...props }
      if (!restored) record('item/started', { turnId: 'one', item: base })
      record('item/completed', { turnId: 'one', item: base })
    }
    item('1', 'agentMessage', { phase: 'commentary', text: 'starting' })
    item('2', 'webSearch', { query: 'query' })
    item('3', 'fileChange', {
      status: 'completed',
      changes: [{ path: 'a', kind: { type: 'add' }, diff: 'x' }],
    })
    item('4', 'agentMessage', { phase: 'commentary', text: 'checking' })
    item('5', 'mcpToolCall', {
      server: 'mcp',
      tool: 'lookup',
      status: 'failed',
      durationMs: 201,
      result: 'private',
    })
    item('6', 'collabAgentToolCall', { tool: 'spawnAgent', prompt: 'private' })
    item('7', 'dynamicToolCall', {
      tool: 'extra',
      arguments: 'private',
      success: false,
    })
    item('8', 'imageView', { path: 'private' })
    item('9', 'reasoning', { text: 'private' })
    item('10', 'agentMessage', { phase: 'final_answer', text: 'answer' })
    item('11', 'agentMessage', { text: 'unmarked' })
    const rows = transcriptRows(s.messages)
    assert.equal(rows.length, 3)
    const [group, answer, unmarked] = rows
    assert.equal(group.steps.length, 8)
    assert.equal(group.diff.kind, '差异')
    assert.equal(group.calls[2].message.durationMs, 201)
    assert.equal(toolSummary(group.calls, false).label, '已调用 6 次工具')
    assert.equal(toolSummary(group.calls, false).errors, 2)
    assert.equal(answer.text, 'answer')
    assert.equal(unmarked.text, 'unmarked')
    assert.doesNotMatch(JSON.stringify(s.messages), /private/)
  }
})

test('a folded live group shows only public progress in sequence, without duplicating it on expansion', () => {
  const start = { ...message('Codex', 'starting'), commentary: true }
  const next = { ...message('Codex', 'checking'), commentary: true }
  const diff = message('差异', 'patch')
  const [group] = transcriptRows([
    start,
    call('a'),
    next,
    result('a', '执行中'),
    call('b'),
    diff,
  ])
  assert.deepEqual([...visibleToolSteps(group, false, true)], [start, next])
  assert.equal(visibleToolSteps(group, false, false).length, 0)
  for (const active of [true, false]) {
    assert.deepEqual(
      [...visibleToolSteps(group, true, active)],
      [start, group.calls[0], next, group.calls[1]],
    )
  }
  assert.equal(group.diff, diff)
  assert.equal(group.calls.length, 2)
})

test('progress is marked during streaming and phase-less final messages remain visible', () => {
  const s = { messages: [], commandCount: 0 }
  const record = turnRecorder(s)
  const emit = (method, params) => record(method, { ...params, turnId: 't' })
  emit('item/started', {
    item: { type: 'agentMessage', id: 'a', phase: 'commentary' },
  })
  emit('item/agentMessage/delta', { itemId: 'a', delta: 'checking' })
  assert.equal(s.messages[0].commentary, true)
  emit('item/completed', {
    item: { type: 'agentMessage', id: 'a', text: 'checking' },
  })
  emit('item/completed', {
    item: { type: 'webSearch', id: 'b', query: 'docs' },
  })
  emit('item/agentMessage/delta', { itemId: 'c', delta: 'result' })
  const [group, answer] = transcriptRows(s.messages)
  assert.equal(group.steps.length, 2)
  assert.deepEqual([...visibleToolSteps(group, false, true)], [s.messages[0]])
  assert.equal(answer.text, 'result')
  assert.equal(answer.turnId, 't')
  assert.equal(toolSummary(group.calls, false).label, '已搜索 1 次')
})

test('only known shell wrappers are shortened in previews', () => {
  assert.equal(commandPreview("/bin/zsh -lc 'cat sum.js'"), 'cat sum.js')
  assert.equal(commandPreview('bash -c "git status"'), 'git status')
  assert.equal(commandPreview('git status'), 'git status')
  assert.equal(
    commandPreview("custom -lc 'cat sum.js'"),
    "custom -lc 'cat sum.js'",
  )
})

test('DSH read and search previews require simple commands and clean output', () => {
  const preview = runInNewContext(
    source.slice(
      source.indexOf('function structuredOutput('),
      source.indexOf('function CommandOutput('),
    ) + '\nstructuredOutput',
    {
      ui: { ReadBlock: 'read', SearchBlock: 'search' },
      blockLabels: () => ({}),
      atom: (type, props) => ({ type, ...props }),
    },
  )
  const read = preview('cat sum.js', 'a\r\n\r\nb\n')
  assert.equal(read.type, 'read')
  assert.equal(read.lines[2].number, 3)
  assert.equal(read.lines[2].text, 'b')
  assert.equal(preview('rg --files', 'a.js\nb.js\n').total, 2)
  const hits = preview(
    'rg -n sum src',
    'a.js:1:sum: 1\na.js:4:sum: 2\nb.js:5:sum\n',
  )
  assert.equal(hits.files.length, 2)
  assert.equal(hits.files[0].matches[0].line, 'sum: 1')
  assert.equal(hits.files[1].matches[0].lineNumber, 5)
  for (const [cmd, result] of [
    ['cat sum.js | head', 'a'],
    ['cat a b', 'a'],
    ['cat a', '…（前文已截断）\na'],
    ['git ls-files', 'git: warning: failed\nsum.js\n'],
    ['rg --files', '\x1b[31ma'],
    ['grep -n name src', 'src/a:1:name\nnot a match'],
    ['rg -n abc', '1:abc'],
  ])
    assert.equal(preview(cmd, result), undefined)
})

const { conversationTurns, turnPreview } = runInNewContext(
  source.slice(
    source.indexOf('function conversationTurns('),
    source.indexOf('function TurnRail('),
  ) + '\n({conversationTurns,turnPreview})',
)

test('turn marks group steers and restored prompts and exclude commentary, tools and orphan replies', () => {
  const turns = conversationTurns([
    message('Codex', 'earlier'),
    { ...message('你', 'first'), turnId: 'a' },
    { ...message('你', 'correction'), turnId: 'a' },
    { ...message('你', 'follow up'), steer: true },
    message('命令', 'private output'),
    { ...message('Codex', 'public'), turnId: 'a' },
    { ...message('Codex', 'note'), commentary: true },
    { ...message('Codex', 'other'), turnId: 'b' },
    { ...message('你', 'second'), turnId: 'b' },
    { ...message('Codex', 'progress'), commentary: true },
    message('你', 'legacy'),
    message('Codex', 'third answer'),
  ])
  assert.deepEqual(
    Array.from(turns, (turn) => [turn.bubble, turn.prompt, turn.answer]),
    [
      [0, 'first', 'public'],
      [3, 'second', undefined],
      [4, 'legacy', 'third answer'],
    ],
  )
  assert.equal(turnPreview('word\n   word', 50), 'word word')
  assert.equal(turnPreview('**结果** [源码](file.js)', 120, true), '结果 源码')
  assert.equal(turnPreview('很长'.repeat(300), 50).length, 50)
})
