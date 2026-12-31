import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { fixture } from './helpers/app-server.mjs'
import {
  turnDiagnostics,
  diagnosticRows,
  savedDiagnostics,
} from '../lib/diagnostics.js'
import { historyIndex, readDiagnostics } from '../lib/history.js'
import { readLimits } from '../lib/thread-settings.js'

const source = readFileSync(
  new URL('../lib/client.js', import.meta.url),
  'utf8',
)
const helpers = source.slice(
  source.indexOf('function duration(ms)'),
  source.indexOf('function useQuota('),
)
const { cacheRatio, quotaRows } = runInNewContext(
  helpers + ';({cacheRatio,quotaRows})',
  { tr: (source) => source },
)

test('stream timing excludes first-token waits, parallel tools and approvals across calls', () => {
  const s = { messages: [{ kind: 'Codex', turnId: 't' }] }
  let time = 0
  const { observe } = turnDiagnostics(s, () => time, () => ({ outputTokens: 300 }))
  const delta = (itemId, at, turnId = 't') => {
    time = at
    observe('item/agentMessage/delta', { turnId, itemId, delta: 'private' })
  }
  const usage = (count) => observe('thread/tokenUsage/updated', {
    turnId: 't',
    tokenUsage: {
      total: { totalTokens: count },
      last: { totalTokens: 200, outputTokens: 100, reasoningOutputTokens: 40 },
    },
  })
  observe('turn/started', { turn: { id: 't' } })
  delta('a', 2000)
  delta('a', 2100)
  observe('dsh/request', { id: 'approval' })
  time = 9000
  observe('dsh/resolved', { id: 'approval' })
  delta('a', 9200)
  delta('a', 9600)
  observe('item/completed', {
    turnId: 't', item: { id: 'a', type: 'agentMessage' }, contentTokenCount: 15,
  })
  usage(200)
  usage(200)
  for (const id of ['cmd1', 'cmd2'])
    observe('item/started', { item: { id, type: 'commandExecution' } })
  time = 30000
  for (const id of ['cmd1', 'cmd2'])
    observe('item/completed', { item: { id, type: 'commandExecution' } })
  usage(400) // Tool-only call, no timed text.
  delta('child', 31000, 'other')
  delta('child', 35000, 'other')
  delta('b', 40000)
  delta('b', 41500)
  time = 43000
  usage(600)
  observe('turn/completed', { turn: { id: 't' } })
  const timing = s.messages[0].turnUsage
  assert.equal(timing.durationMs, 43000)
  assert.equal(timing.streamMs, 2000)
  assert.equal(timing.streamTokens, 75)
  const saved = savedDiagnostics(s.diagnostics)
  assert.doesNotMatch(JSON.stringify(saved), /private/)
  const [row] = diagnosticRows([{ id: 't' }], saved)
  assert.equal(row.streamMs, 2000)
  assert.equal(row.streamTokens, 75)

  observe('turn/started', { turn: { id: 'single' } })
  delta('c', 50000, 'single')
  time = 54000
  observe('thread/tokenUsage/updated', {
    turnId: 'single',
    tokenUsage: { total: { totalTokens: 800 }, last: { totalTokens: 200, outputTokens: 100 } },
  })
  observe('turn/completed', { turn: { id: 'single' } })
  assert.equal(s.diagnostics[1].streamMs, undefined)
})

test('per-turn counts exclude resume replay, duplicate and child events and weight input tokens', () => {
  const s = {}
  let time = 100
  const { observe, finish } = turnDiagnostics(s, () => time)
  const usage = (turnId, count, inputTokens, cachedInputTokens) =>
    observe('thread/tokenUsage/updated', {
      turnId,
      tokenUsage: {
        total: { totalTokens: count },
        last: { totalTokens: inputTokens + 1, inputTokens, cachedInputTokens },
      },
    })
  usage('old', 101, 100, 50)
  observe('turn/started', { turn: { id: 'turn1' } })
  usage('old', 101, 100, 50)
  usage('turn1', 202, 100, 100)
  usage('turn1', 202, 100, 100)
  usage('foreign', 5000, 500, 4)
  usage('turn1', 503, 300, 0)
  const tool = (id, durationMs) => ({
    turnId: 'turn1',
    item: {
      type: 'commandExecution',
      id,
      durationMs,
      command: 'private command',
    },
  })
  observe('item/started', tool('1'))
  observe('item/started', tool('2'))
  time += 60
  observe('item/completed', tool('1'))
  observe('item/completed', tool('2', 50))
  observe('item/completed', tool('2', 50))
  assert.equal(s.liveDiagnostic.calls, 2)
  assert.equal(cacheRatio(s.liveDiagnostic), '25%')
  observe('turn/completed', { turn: { id: 'turn1', durationMs: 80 } })
  assert.equal(s.liveDiagnostic, undefined)
  assert.deepEqual(s.diagnostics, [
    {
      turnId: 'turn1',
      durationMs: 80,
      calls: 2,
      inputTokens: 400,
      cachedInputTokens: 100,
      tools: [
        { type: 'commandExecution', count: 2, timed: 2, durationMs: 110 },
      ],
    },
  ])
  observe('turn/started', { turn: { id: 'turn2' } })
  time += 150
  finish()
  assert.equal(s.diagnostics[1].durationMs, 150)
  assert.equal(s.diagnostics[1].calls, undefined)
  assert.equal(cacheRatio(s.diagnostics[1]), '—')
})

test('history without usage does not inherit other turn metrics, preserves unknown times and zero-duration tools', () => {
  const [r] = diagnosticRows(
    [
      {
        id: 'x',
        startedAt: 1,
        items: [
          { type: 'commandExecution', durationMs: 0 },
          { type: 'commandExecution' },
          { type: 'reasoning', text: 'secret' },
        ],
      },
    ],
    [{ turnId: 'y', calls: 5 }],
  )
  assert.deepEqual(r.tools, [
    { type: 'commandExecution', count: 2, timed: 1, durationMs: 0 },
  ])
  assert.equal(r.calls, undefined)
  assert.equal(r.durationMs, undefined)
  assert.ok(!JSON.stringify(r).includes('secret'))
  assert.equal(cacheRatio({ cachedInputTokens: 0, inputTokens: 0 }), '—')
  assert.equal(cacheRatio({ cachedInputTokens: 0, inputTokens: 80 }), '0%')
})

test('diagnostics use the confirmed turn policy, independent of subsequent permission changes', () => {
  const session = { write: 'full' }
  const metrics = turnDiagnostics(session)
  metrics.observe('dsh/thread', { sandbox: 'danger-full-access' })
  metrics.observe('turn/started', { turn: { id: 'original' } })
  session.write = false
  assert.equal(session.liveDiagnostic.sandbox, 'danger-full-access')
  metrics.finish()
  const next = turnDiagnostics(session)
  next.observe('dsh/thread', { sandbox: 'read-only' })
  next.observe('turn/started', { turn: { id: 'next' } })
  next.finish()
  const rows = diagnosticRows(
    [{ id: 'original' }, { id: 'next' }, { id: 'imported' }],
    session.diagnostics,
  )
  assert.deepEqual(rows.map(row => row.sandbox), ['danger-full-access', 'read-only', undefined])
  assert.equal(savedDiagnostics([{ turnId: 'x', sandbox: 'unknown' }])[0].sandbox, undefined)
})

test('diagnostics persist only known permissions and numeric summaries, paginate and recheck project and account', async (t) => {
  const opts = fixture(
    t,
    `
 if(method==='thread/list'){
   assert.equal(params.currentAccountOnly,true)
   assert.equal(params.cwd,process.cwd())
   return reply({data: process.env.HIDDEN?[]:[{id:'thread-001',cwd:process.cwd()}]})
 }
 assert.equal(method,'thread/turns/list')
 assert.equal(params.threadId,'thread-001')
 assert.equal(params.sortDirection,'desc')
 assert.equal(params.cursor,'older')
 reply({data:[{id:'turn-1',durationMs:200,status:'completed',items:[]}],nextCursor:'next'})
 `,
  )
  const row = {
    turnId: 'turn-1',
    sandbox: 'workspace-write',
    label: 'private title',
    durationMs: -5,
    calls: 2,
    inputTokens: 9,
    cachedInputTokens: 5,
    tools: [
      {
        type: 'webSearch',
        count: 1,
        timed: 1,
        durationMs: 2,
        argument: 'private request',
      },
    ],
  }
  const s = {
    id: 'session-001',
    project: opts.cwd,
    thread: 'thread-001',
    title: 'title',
    diagnostics: [row],
  }
  const file = opts.cwd + '/sessions.json'
  historyIndex(file, new Map([[s.id, s]])).save()
  assert.doesNotMatch(readFileSync(file, 'utf8'), /private (?:title|request)/)
  const restored = new Map()
  historyIndex(file, restored)
  const indexed = restored.get(s.id)
  assert.deepEqual(indexed.diagnostics, savedDiagnostics([row]))
  assert.equal(indexed.diagnostics[0].durationMs, undefined)
  const page = await readDiagnostics(opts, indexed, 'older')
  assert.equal(page.nextCursor, 'next')
  assert.equal(page.turns[0].calls, 2)
  assert.equal(page.turns[0].sandbox, 'workspace-write')
  assert.equal(page.turns[0].durationMs, 200)
  await assert.rejects(
    readDiagnostics(opts, { ...indexed, project: '/foreign' }),
    /诊断/,
  )
  opts.env.HIDDEN = '1'
  await assert.rejects(readDiagnostics(opts, indexed), /诊断/)
})

test('quota alerts apply at ten percent or below and expire at reset without claiming fresh quota', async (t) => {
  const opts = fixture(
    t,
    `
   reply({rateLimits:{primary:{usedPercent:5}},rateLimitsByLimitId:{codex:{
    primary:{windowDurationMins:300,usedPercent:90,resetsAt:120,private:'private'},
    secondary:{windowDurationMins:10080,usedPercent:89.9,resetsAt:300},
   }}})
 `,
  )
  const result = await readLimits(opts)
  assert.ok(!JSON.stringify(result).includes('private'))
  const rows = quotaRows(result, 1000)
  assert.equal(rows[0].name, '5 小时')
  assert.equal(rows[1].name, '每周')
  assert.equal(rows[0].remaining, 10)
  assert.equal(rows[0].low, true)
  assert.equal(rows[1].low, false)
  assert.notEqual(rows[0].when, quotaRows(result, 11000)[0].when)
  const expired = quotaRows(result, 120000)[0]
  assert.equal(expired.expired, true)
  assert.equal(expired.low, false)
})
