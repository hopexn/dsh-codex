import { runInNewContext } from 'node:vm'
import test from 'node:test'
import assert from 'node:assert/strict'
import { statSync, readFileSync } from 'node:fs'
import { fixture } from './helpers/app-server.mjs'
import { accountUsage, usageStore } from '../lib/usage.js'
import { turnDiagnostics } from '../lib/diagnostics.js'

test('one footer per turn, summing tokens across models without replay or child usage', (t) => {
  const meter = usageStore(null, new Map())
  t.after(() => meter.close())
  const reply = { kind: 'Codex', turnId: 't', text: 'done' }
  const s = {
    id: 'chat', project: 'project', thread: 'main',
    messages: [
      { ...reply, text: 'first' },
      reply,
      { ...reply, commentary: true },
      { ...reply, turnId: 'other' },
    ],
  }
  const sample = (model, count, threadId = 'main', outputTokens = 20) =>
    meter.codex(s, {
      threadId, turnId: 't',
      tokenUsage: {
        total: { totalTokens: count },
        last: {
          totalTokens: 120, inputTokens: 100, cachedInputTokens: 10,
          cacheWriteInputTokens: 5, outputTokens, reasoningOutputTokens: 3,
        },
      },
    }, { model, account: 'CLI' })
  const metrics = turnDiagnostics(s, Date.now, meter.turnUsage)
  metrics.observe('turn/started', { turn: { id: 't' } })
  sample('a', 1120)
  sample('a', 1120)
  sample('a', 1240)
  sample('b', 1360)
  sample('a', 1480, 'child')
  metrics.observe('turn/completed', { turn: { id: 't', durationMs: 2400 } })
  assert.notEqual(s.messages[1], reply)
  assert.equal(s.messages.filter((m) => m.turnUsage).length, 1)
  const usage = s.messages[1].turnUsage
  assert.equal(meter.turnUsage('other', 'main', 't'), undefined)
  assert.equal(meter.turnUsage('project', 'main', 'other'), undefined)
  assert.deepEqual(usage, {
    inputTokens: 300, cachedInputTokens: 30, outputTokens: 60, durationMs: 2400,
  })
  const source = readFileSync(new URL('../client/diagnostics.js', import.meta.url), 'utf8')
  const turnRate = runInNewContext(source + ';turnRate', { language: () => 'en' })
  assert.equal(turnRate(usage), '—')
  assert.equal(turnRate({ ...usage, streamTokens: 30, streamMs: 500 }), '60 tok/s')
  assert.equal(turnRate({ ...usage, streamTokens: 30, streamMs: 0 }), '—')
  assert.equal(turnRate({ ...usage, durationMs: 0 }), '—')
  assert.equal(turnRate({ outputTokens: 60 }), '—')
  sample('a', 1480, 'main', null)
  const partial = meter.turnUsage('project', 'main', 't')
  assert.equal(partial.inputTokens, 400)
  assert.equal(partial.cachedInputTokens, 40)
  assert.equal(partial.outputTokens, null)
  assert.equal(turnRate({ ...partial, durationMs: 3000 }), '—')
  meter.codex(s, {
    threadId: 'main', turnId: 't',
    tokenUsage: {
      total: { totalTokens: 1500 },
      last: { totalTokens: 20, inputTokens: 19, outputTokens: 1 },
    },
  })
  assert.equal(meter.turnUsage('project', 'main', 't').cachedInputTokens, null)
})

test('usage survives restarts, isolates projects, excludes inherited context and replays', (t) => {
  const { cwd } = fixture(t)
  const file = cwd + '/sessions.json'
  const s = {
    id: 'chat',
    thread: 'old',
    project: cwd,
    title: 'private title',
    usage: { total: { totalTokens: 10000 } },
  }
  const sessions = new Map([[s.id, s]])
  let db = usageStore(file, sessions, () => 123)
  const p = {
    threadId: 'fork',
    turnId: 'new',
    tokenUsage: {
      last: {
        totalTokens: 105,
        inputTokens: 100,
        cachedInputTokens: 90,
        outputTokens: 5,
        reasoningOutputTokens: 2,
      },
      total: { totalTokens: 10105 },
    },
  }
  db.codex(s, p, { model: 'a' })
  db.codex(s, p, { model: 'a' })
  db.close()
  db = usageStore(file, sessions)
  db.codex(s, p, { model: 'a' })
  assert.deepEqual(db.read([]).rows, [])
  const { rows } = db.read([cwd])
  assert.deepEqual(
    rows.map((r) => [r.at, r.total]),
    [
      [0, 10000],
      [123, 105],
    ],
  )
  assert.equal(rows[1].cached, 90)
  assert.equal(rows[1].reasoning, 2)
  db.close()
  assert.equal(statSync(cwd + '/usage.sqlite').mode & 0o777, 0o600)
  assert.equal(
    readFileSync(cwd + '/usage.sqlite').includes('private title'),
    false,
  )
})
test('DSH measures independent child and retry deltas only', () => {
  const meter = usageStore(null, new Map())
  const sample = (id, turn, input) =>
    meter.cumulative(
      { id: 'c', project: 'p' },
      'DSH',
      id,
      turn,
      { input, output: 5, cached: 2, total: input + 5 },
      { task: 'parent' },
    )
  sample('parent', 'a', 50)
  sample('child', 'a', 10)
  sample('child', 'a', 10)
  sample('parent', 'b', 60)
  assert.deepEqual(
    meter.read(['p']).rows.map((r) => [r.total, r.input, r.cached]),
    [
      [55, 50, 2],
      [15, 10, 2],
      [10, 10, 0],
    ],
  )
  meter.close()
})
test('account usage discloses only valid daily buckets and lifetime', async (t) => {
  const options = fixture(
    t,
    `assert.equal(method,'account/usage/read')
 reply({summary:{lifetimeTokens:145,email:'private'},dailyUsageBuckets:[{startDate:'2026-12-20',tokens:10,extra:'private'},{tokens:-1}]})`,
  )
  assert.deepEqual(await accountUsage(options), {
    daily: [{ date: '2026-12-20', total: 10 }],
    lifetime: 145,
  })
})

test('meter separates identities, scoped dates and first verdicts without plaintext secrets', (t) => {
  const { cwd } = fixture(t)
  let time = 100
  const meter = usageStore(cwd + '/sessions.json', new Map(), () => time)
  const s = { project: cwd, id: 'chat', model: 'example', thread: 'thread' }
  const sample = (observer, n) =>
    observer.codex({
      turnId: 'p',
      tokenUsage: { total: { totalTokens: n }, last: { totalTokens: 25 } },
    })
  const a = meter.observer(s, null, 'plan')
  a.account({ type: 'chatgpt', email: 'personal@example.com' })
  sample(a, 25)
  const r = {
    turnId: 'p',
    requestId: 'one',
    sessionId: 'task',
    status: 'running',
  }
  meter.attempt(s, r)
  time = 200
  const api = meter.observer(
    s,
    { baseUrl: 'https://example.com/private-path', apiKey: 'secret-key' },
    'review',
    'task',
  )
  sample(api, 50)
  meter.attempt(s, { ...r, status: 'changes', reviewTurnId: 'v1' })
  meter.attempt(s, {
    ...r,
    requestId: 'two',
    rounds: [{}],
    status: 'passed',
    reviewTurnId: 'v2',
  })
  const { rows, attempts } = meter.read([cwd], 200, 201)
  assert.equal(rows.length, 1)
  assert.match(rows[0].account, /API · example.com/)
  assert.deepEqual(
    attempts.map((a) => [a.verdict, a.retry]),
    [
      ['changes', 0],
      ['passed', 1],
    ],
  )
  assert.equal(meter.month([cwd], 100, 201), 50)
  assert.equal(meter.month([], 100, 201), 0)
  assert.equal(meter.month([cwd], 100, 200), 25)
  assert.match(meter.read([cwd]).rows[0].account, /ChatGPT/)
  meter.close()
  assert.doesNotMatch(
    readFileSync(cwd + '/usage.sqlite', 'utf8'),
    /secret-key|personal@example|private-path/,
  )
})

test('costing separates cache reads and writes, protects CSV and counts handoffs by task', () => {
  const script = ['usage', 'usage-cost']
    .map((name) =>
      readFileSync(
        new URL('../client/' + name + '.js', import.meta.url),
        'utf8',
      ),
    )
    .join('\n')
  const { usageCost, usageCsv, usageTaskSummary } = runInNewContext(
    script + ';({usageCost,usageCsv,usageTaskSummary})',
  )
  const r = { input: 100, output: 5, cached: 20, write: 30, reasoning: 2 }
  assert.equal(usageCost(r, {}, 'key'), null)
  assert.equal(
    usageCost(
      r,
      { key: { input: '1', cached: 0, write: 2, output: 4 } },
      'key',
    ),
    130 / 1e6,
  )
  assert.equal(usageCost(r, { key: { input: 1, output: 4 } }, 'key'), 120 / 1e6)
  assert.match(usageCsv([{ model: '=1,"x"' }]), /"'=1,""x"""/)
  const stats = usageTaskSummary([
    { task: 'a', verdict: 'changes' },
    { task: 'a', retry: 1, verdict: 'passed' },
    { task: 'b', verdict: 'passed' },
    { task: 'c' },
  ])
  assert.equal(stats.tasks.length, 3)
  assert.equal(stats.reviewed, 2)
  assert.equal(stats.passed, 1)
  assert.equal(stats.retries, 1)
})

test('usage controls work when a host lacks menu and disclosure primitives', () => {
  const script = readFileSync(
    new URL('../client/usage.js', import.meta.url),
    'utf8',
  )
  const { usageSelect, UsageDisclosure } = runInNewContext(
    script + ';({usageSelect,UsageDisclosure})',
    {
      ui: {},
      useState: () => [false, () => {}],
      tr: (text) => text,
      h: (type, props, ...children) => ({ type, props, children }),
    },
  )
  let value
  const field = usageSelect('来源', '', (v) => (value = v), [
    ['', '全部'],
    ['DSH', 'DSH'],
  ])
  const select = field.children[1]
  assert.equal(select.type, 'select')
  select.props.onChange({ target: { value: 'DSH' } })
  assert.equal(value, 'DSH')
  const row = UsageDisclosure({ title: '明细', children: 'body' })
  assert.equal(row.type, 'details')
  assert.equal(row.children[0].type, 'summary')
  assert.equal(row.children[1], 'body')
})

test('usage date navigation follows inclusive calendar days, including DST and leap years', () => {
  const source = readFileSync(
    new URL('../client/usage.js', import.meta.url),
    'utf8',
  )
  const { usageRange } = runInNewContext(source + ';({usageRange})')
  const current = usageRange('2024-03-03', '7', 0)
  assert.equal(current.from, '2024-02-26')
  assert.equal(current.to, '2024-03-03')
  assert.equal(current.next, null)
  const previous = usageRange('2024-03-03', '7', 1)
  assert.equal(previous.until, current.begin)
  assert.deepEqual([...previous.next], [current.from, current.to])
  assert.equal(usageRange('2025-01-01', '30', 0).from, '2024-12-03')
  const custom = usageRange('2024-03-31', 'custom', 0, [
    '2024-03-09',
    '2024-03-11',
  ])
  assert.deepEqual([...custom.previous], ['2024-03-06', '2024-03-08'])
  assert.deepEqual([...custom.next], ['2024-03-12', '2024-03-14'])
  assert.equal(custom.until, +new Date('2024-03-12T00:00:00'))
  for (const dates of [
    ['', ''],
    ['2024-03-11', '2024-03-09'],
    ['2024-03-01', '2024-04-01'],
  ]) {
    const invalid = usageRange('2024-03-31', 'custom', 0, dates)
    assert.equal(invalid.valid, false)
    assert.equal(invalid.next, null)
  }
})
