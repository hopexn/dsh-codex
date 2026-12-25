import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, statSync } from 'node:fs'
import { createService } from '../lib/index.js'
import { fixture } from './helpers/app-server.mjs'

test('independent API validates before switching, persists privately and clears', async (t) => {
  const { cwd, executable } = fixture(
    t,
    `
    if(method==='model/list') reply({data:[{id:'cli'}]})
    if(method==='config/read') reply({config:{model_provider:'fixture'}})
  `,
  )
  const historyFile = cwd + '/state/sessions.json'
  const file = cwd + '/state/provider.json'
  let service
  const start = () => {
    service?.dispose()
    service = createService({ historyFile, projects: [cwd], executable })
  }
  let hits = 0
  const server = createServer((req, res) => {
    hits++
    if (req.url !== '/prefix/v1/models') return res.writeHead(404).end()
    if (req.headers.authorization !== 'Bearer fixture-secret')
      return res.writeHead(401).end('fixture-secret')
    res.end(
      JSON.stringify({
        data: [
          { id: 'bad id' },
          { id: 'foo/bar' },
          { id: 'foo/bar' },
          { id: 'b', hidden: true },
          { id: 'c' },
        ],
      }),
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    service?.dispose()
    server.close()
    server.closeAllConnections()
  })
  start()
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/prefix'
  const save = { action: 'save', baseUrl, apiKey: 'fixture-secret' }
  async function request(body, path = 'provider', origin = 'http://localhost') {
    const result = await service.fetch(
      new Request('http://localhost/api/codex/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { origin, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      }),
    )
    const data = await result.json()
    assert.doesNotMatch(JSON.stringify(data), /fixture-secret/)
    return { status: result.status, ...data }
  }
  const list = () => request(null, 'models?project=' + encodeURIComponent(cwd))
  assert.equal(
    (await request(save, 'provider', 'https://example.org')).status,
    403,
  )
  for (const url of [
    'http://example.org',
    'https://u:p@example.org',
    'https://example.org/?token=1',
  ])
    assert.equal((await request({ ...save, baseUrl: url })).status, 400)
  assert.equal(hits, 0)
  assert.equal((await request(save)).baseUrl, baseUrl + '/v1')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(
    (await list()).models.map((m) => m.id),
    ['foo/bar', 'c'],
  )
  assert.equal(hits, 1)
  assert.match((await request({ ...save, apiKey: 'wrong' })).error, /401/)
  assert.equal((await list()).configuredModel, 'foo/bar')
  start()
  assert.equal((await request()).baseUrl, baseUrl + '/v1')
  assert.equal((await list()).configuredModel, 'foo/bar')
  const switchTo = (enabled) => request({ action: 'switch', enabled })
  assert.equal((await switchTo(false)).enabled, false)
  const previousHits = hits
  start()
  assert.equal((await request()).enabled, false)
  assert.equal((await request()).baseUrl, baseUrl + '/v1')
  assert.equal((await list()).models[0].id, 'cli')
  assert.equal(hits, previousHits)
  assert.equal((await switchTo(true)).enabled, true)
  assert.equal((await list()).configuredModel, 'foo/bar')
  assert.equal(hits, previousHits + 1)
  assert.equal((await request({ action: 'clear' })).baseUrl, '')
  assert.equal((await switchTo(true)).status, 400)
  assert.ok(!existsSync(file))
  assert.equal((await list()).models[0].id, 'cli')
})
