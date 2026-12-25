import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { createService } from '../lib/index.js'
import { setTimeout as delay } from 'node:timers/promises'

test(
  'real CLI streams, persists, restores and imports a local conversation',
  { skip: !process.env.TEST_CODEX, timeout: 30000 },
  async (t) => {
    const root = realpathSync(mkdtempSync(tmpdir() + '/dsh-test-'))
    const requests = []
    // Hold the first reply open until DSH delivers the partial text event.
    let release
    const ack = new Promise((resolve) => {
      release = resolve
    })
    const server = createServer(async (req, res) => {
      if (req.method !== 'POST' || req.url !== '/v1/responses') {
        res.writeHead(404).end()
        return
      }
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) body += chunk
      const turn = requests.push(JSON.parse(body))
      const id = 'resp_' + turn
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const message = {
        id: 'msg_' + turn,
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'fixture success ' + turn }],
      }
      for (const event of [
        { type: 'response.created', response: { id } },
        {
          type: 'response.output_item.added',
          item: { ...message, content: [] },
        },
        { type: 'response.output_text.delta', delta: 'fixture ' },
        { type: 'response.output_text.delta', delta: 'success ' + turn },
        { type: 'response.output_item.done', item: message },
        {
          type: 'response.completed',
          response: {
            id,
            status: 'completed',
            output: [],
            usage: {
              input_tokens: 2083,
              input_tokens_details: { cached_tokens: 903 },
              output_tokens: 108,
              output_tokens_details: { reasoning_tokens: 30 },
              total_tokens: 2191,
            },
          },
        },
      ]) {
        res.write(
          'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n',
        )
        if (turn === 1 && event.delta === 'fixture ')
          await Promise.race([ack, delay(5000, null, { ref: false })])
      }
      res.end()
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    writeFileSync(
      root + '/config.toml',
      `model_provider = "fixture"
model = "gpt-5.4"
model_reasoning_effort = "low"
cli_auth_credentials_store = "file"
[model_providers.fixture]
name = "fixture"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
`,
    )
    // Do not forward credentials or a developer's login environment to the CLI.
    const previousEnv = process.env
    process.env = {
      PATH: previousEnv.PATH,
      HOME: root,
      CODEX_HOME: root,
      TMPDIR: root,
    }
    let service
    t.after(() => {
      process.env = previousEnv
      service?.dispose()
      release()
      server.close()
      server.closeAllConnections()
      rmSync(root, { recursive: true, force: true })
    })
    function restart(historyFile, transport) {
      service?.dispose()
      service = createService({
        projects: [root],
        historyFile,
        transport,
        executable: previousEnv.TEST_CODEX,
      })
    }
    const historyFile = root + '/index/history.json'
    restart(historyFile)
    const call = async (body, id = '') =>
      (
        await service.fetch(
          new Request(
            'http://localhost/api/codex?id=' + id,
            body
              ? {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify(body),
                }
              : {},
          ),
        )
      ).json()
    const available = async () =>
      (
        await service.fetch(
          new Request(
            'http://localhost/api/codex/history?project=' +
              encodeURIComponent(root),
          ),
        )
      ).json()
    async function run(body) {
      let state = await call({ action: 'run', project: root, ...body })
      assert.ok(state.id, JSON.stringify(state))
      if (!body.id && !state.legacy && body.write !== 'full') {
        const stream = await service.fetch(
          new Request('http://localhost/api/codex/stream?id=' + state.id, {
            signal: AbortSignal.timeout(10000),
          }),
        )
        assert.match(stream.headers.get('content-type'), /text\/event-stream/)
        const messages = []
        let streamed = false,
          status
        for await (const frame of stream.body) {
          const line = new TextDecoder().decode(frame)
          if (!line.startsWith('data: ')) continue
          const event = JSON.parse(line.slice(6))
          messages.splice(
            event.from,
            messages.length - event.from,
            ...event.messages,
          )
          status = event.status
          if (status === 'running' && messages.at(-1)?.text === 'fixture ') {
            streamed = true
            release()
          }
        }
        assert.ok(
          streamed,
          'expected a delta while the first response was still in progress',
        )
        assert.equal(status, 'done')
        state = await call(null, state.id)
        assert.deepEqual(messages, state.messages)
      }
      for (let i = 0; i < 100 && state.busy; i++) {
        await delay(100)
        state = await call(null, state.id)
      }
      assert.equal(state.list[0].status, 'done', JSON.stringify(state))
      assert.equal(
        state.messages.at(-1).text,
        'fixture success ' + requests.length,
      )
      return state.id
    }

    const id = await run({
      prompt: 'hello',
      model: 'gpt-5',
      write: true,
      effort: 'medium',
    })
    const saved = JSON.parse(readFileSync(historyFile, 'utf8'))
    assert.equal(statSync(historyFile).mode & 0o777, 0o600)
    assert.equal(saved[0].id, id)
    assert.ok(saved[0].thread)
    assert.equal(saved[0].messages, undefined)
    assert.equal(saved[0].usage.used, 2191)
    assert.equal(saved[0].usage.last.cachedInputTokens, 903)
    assert.doesNotMatch(JSON.stringify(saved), /fixture success/)

    // Restart with only the private index, then fetch the actual turns from the CLI.
    restart(historyFile)
    assert.deepEqual((await available()).threads, [])
    const restored = await call(null, id)
    assert.equal(restored.list[0].resumable, true)
    assert.equal(restored.list[0].write, true)
    assert.equal(restored.list[0].effort, 'medium')
    assert.deepEqual(restored.list[0].usage, saved[0].usage)
    assert.deepEqual(
      restored.messages.map((m) => m.text),
      ['hello', 'fixture success 1'],
    )
    assert.equal(await run({ id, prompt: 'again' }), id)
    assert.match(JSON.stringify(requests[1].input), /fixture success 1/)

    // Simulate opening the same CLI history from a different, empty DSH index.
    restart(root + '/new-index.json')
    const { threads } = await available()
    assert.equal(threads.length, 1)
    assert.notEqual(threads[0].id, saved[0].thread)
    assert.equal(threads[0].title, 'hello')
    const action = {
      action: 'import',
      id: threads[0].id,
      project: root,
      write: true,
    }
    assert.ok((await call({ ...action, project: '/' })).error)
    const imported = await call(action)
    assert.notEqual(imported.id, id)
    assert.equal(imported.list[0].write, false)
    assert.equal(imported.list[0].model, 'gpt-5')
    assert.deepEqual(
      imported.messages.map((m) => m.text),
      ['hello', 'fixture success 1', 'again', 'fixture success 2'],
    )
    assert.ok((await call(action)).error)
    assert.deepEqual((await available()).threads, [])
    assert.equal(
      await run({ id: imported.id, prompt: 'continue' }),
      imported.id,
    )
    assert.match(JSON.stringify(requests[2].input), /fixture success 2/)
    assert.deepEqual(
      requests.map((r) => r.model),
      ['gpt-5', 'gpt-5', 'gpt-5'],
    )
    const source = { id: imported.id, project: root }
    assert.ok((await call({ ...source, action: 'rename', name: '   ' })).error)
    assert.ok((await call({ ...source, action: 'fork', project: '/' })).error)
    const renamed = await call({
      ...source,
      action: 'rename',
      name: '分享只读结果',
    })
    assert.equal(renamed.list[0].title, '分享只读结果')
    const branch = await call({ ...source, action: 'fork', write: true })
    assert.notEqual(branch.id, imported.id)
    assert.equal(branch.list[0].write, false)
    assert.equal(branch.list[1].title, '分享只读结果')
    assert.deepEqual(branch.messages, renamed.messages)
    assert.equal(requests.length, 3)
    // Exercise actual wire settings in both transports. Omitting options
    // inherits the last turn, while blank strings opt back into config.toml.
    for (const transport of ['app-server', 'exec']) {
      let session = imported.id
      const beforeSession = transport === 'exec' ? requests.length : 0
      if (transport === 'exec') {
        restart(null, transport)
        const catalog = await service.fetch(
          new Request(
            'http://localhost/api/codex/models?project=' +
              encodeURIComponent(root),
          ),
        )
        assert.equal((await catalog.json()).configuredEffort, 'low')
        session = await run({
          prompt: 'first',
          model: 'gpt-5',
          effort: 'medium',
        })
      }
      for (const [selection, expectedModel, expectedEffort] of [
        [{ model: 'gpt-5.3-codex', effort: 'high' }, 'gpt-5.3-codex', 'high'],
        [{}, 'gpt-5.3-codex', 'high'],
        [{ effort: '' }, 'gpt-5.3-codex', 'low'],
        [{ model: '', effort: 'medium' }, 'gpt-5.4', 'medium'],
        [{ model: '', effort: '' }, 'gpt-5.4', 'low'],
      ]) {
        const previous = requests.length
        assert.equal(
          await run({ id: session, prompt: 'next', write: true, ...selection }),
          session,
        )
        assert.equal(requests.length, previous + 1)
        const current = requests.at(-1)
        assert.ok(
          JSON.stringify(current.input).includes('fixture success ' + previous),
        )
        assert.equal(current.model, expectedModel)
        assert.equal(current.reasoning.effort, expectedEffort)
        const {
          list: [row],
        } = await call(null, session)
        assert.equal(row.model, expectedModel)
        assert.equal(row.effort, expectedEffort)
        assert.equal(row.write, false)
        assert.equal(
          row.usage.total.totalTokens,
          2191 * (requests.length - beforeSession),
        )
        if (transport === 'exec') {
          assert.equal(row.usage.used, undefined)
          assert.equal(row.usage.last, undefined)
        } else {
          assert.equal(row.usage.used, 2191)
          assert.equal(row.usage.last.reasoningOutputTokens, 30)
        }
      }
      // Only canned text is returned by the local fixture. No tools run.
      const unrestricted = await run({
        prompt: 'hello',
        write: 'full',
        model: 'gpt-5',
      })
      if (transport === 'app-server')
        restart(root + '/new-index.json', transport)
      assert.equal((await call(null, unrestricted)).list[0].write, 'full')
      assert.match(
        (
          await call({
            action: 'run',
            project: root,
            id: unrestricted,
            prompt: 'again',
            write: true,
          })
        ).error,
        /完全访问/,
      )
      assert.equal(
        await run({ id: unrestricted, prompt: 'again', write: 'full' }),
        unrestricted,
      )
      const access = { action: 'access', project: root, id: unrestricted }
      for (const [expectedWrite, write] of [
        ['full', false],
        [false, true],
        [true, 'full'],
      ]) {
        if (write === 'full')
          assert.match(
            (await call({ ...access, expectedWrite, write })).error,
            /确认/,
          )
        const changed = await call({
          ...access,
          expectedWrite,
          write,
          confirmFull: write === 'full',
        })
        assert.equal(changed.list[0].write, write)
        assert.match(
          (await call({ ...access, expectedWrite, write })).error,
          /权限已变更/,
        )
        assert.match(
          (
            await call({
              ...access,
              action: 'run',
              prompt: 'stale',
              expectedWrite,
              write,
            })
          ).error,
          /权限已变更/,
        )
        if (transport === 'app-server')
          restart(root + '/new-index.json', transport)
        assert.equal((await call(null, unrestricted)).list[0].write, write)
        assert.equal(
          await run({
            id: unrestricted,
            prompt: 'switch permissions',
            write,
            expectedWrite: write,
          }),
          unrestricted,
        )
      }
    }
  },
)
