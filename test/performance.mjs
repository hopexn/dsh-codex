import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createService } from '../lib/index.js'
import { localProvider } from './helpers/app-server.mjs'
import { streamSession, put } from '../lib/transcript.js'

test('stream ignores other sessions, flushes changed command at shutdown', async () => {
  const listeners = new Set()
  const session = {
    revision: 1,
    messages: [{ kind: '执行中', text: 'output' }],
    status: 'running',
  }
  const reader = streamSession(
    session,
    new AbortController().signal,
    listeners,
  ).body.getReader()
  const read = async () =>
    JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6))
  assert.equal((await read()).messages.length, 1)
  const [notify] = listeners
  notify({ ...session })
  await delay(100)
  session.messages[0] = { ...session.messages[0], kind: '命令中断' }
  session.status = 'stopped'
  session.revision++
  notify(session)
  const last = await read()
  assert.equal(last.status, 'stopped')
  assert.equal(last.messages[0].kind, '命令中断')
  assert.equal(listeners.size, 0)
})
test('live trimming keeps a full turn and only evicts details of one oversized turn', () => {
  const s = { thread: 'test', messages: [] }
  for (let i = 0; i < 101; i++) {
    put(s, { turnId: String(i), kind: '你', text: 'prompt' })
    put(s, { turnId: String(i), kind: 'Codex', text: 'reply' })
  }
  assert.equal(s.messages.length, 200)
  assert.equal(s.messages[0].turnId, '1')
  assert.equal(s.evictedTurn, '0')
  for (let i = 0; i < 205; i++)
    put(s, { kind: '命令', text: 'some command', turnId: '100' })
  assert.equal(s.messages[0].kind, '你')
  assert.equal(s.evictedTurn, '99')
})

test(
  'real CLI pages from a live eviction and reuses snapshots only within the same service',
  { skip: !process.env.TEST_CODEX, timeout: 60000 },
  async (t) => {
    const { opts } = await localProvider(
      t,
      (n) => 'reply ' + n + '回'.repeat(28000),
    )
    const previous = process.env
    process.env = opts.env
    const service = createService({
      projects: [opts.cwd],
      executable: opts.executable,
    })
    t.after(() => {
      service.dispose()
      process.env = previous
    })
    let id = '',
      data
    const get = async (url, body) => {
      const r = await service.fetch(
        new Request(
          'http://localhost/api/codex' + url,
          body && {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          },
        ),
      )
      const json = await r.json()
      assert.equal(r.status, 200, json.error)
      return json
    }
    for (let i = 0; i < 11; i++) {
      data = await get('?id=' + id, {
        id,
        action: 'run',
        project: opts.cwd,
        prompt: 'turn ' + i + '问'.repeat(28000),
      })
      id = data.id
      while (data.busy) {
        await delay(50)
        data = await get('?id=' + id)
      }
      assert.equal(data.list[0].status, 'done')
    }
    const { nextCursor, revision } = data.list[0]
    assert.ok(nextCursor)
    assert.match(data.messages[0].text, /^turn 1问/)
    const page = await get(
      '/older?' + new URLSearchParams({ id, cursor: nextCursor }),
    )
    assert.equal(page.messages.length, 2)
    assert.match(page.messages[0].text, /^turn 0问/)
    const query = '?id=' + id + '&revision=' + revision + '&epoch='
    const unchanged = await get(query + data.epoch)
    assert.equal(unchanged.unchanged, true)
    assert.ok(!('messages' in unchanged))
    const bytes = (value) => Buffer.byteLength(JSON.stringify(value))
    assert.ok(bytes(unchanged) < bytes(data) / 100)
    t.diagnostic(
      `Full ${bytes(data)} bytes, unchanged ${bytes(unchanged)} bytes`,
    )
    const summary = await get('?summary=1')
    assert.deepEqual(Object.keys(summary), ['list'])
    assert.equal(summary.list[0].id, id)
    assert.ok(!('project' in summary.list[0]))
    assert.equal((await get(query + 'stale')).messages.length, 20)
  },
)
