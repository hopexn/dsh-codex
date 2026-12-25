import test from 'node:test'
import assert from 'node:assert/strict'
import {
  realpathSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { createMcp } from '../lib/mcp.js'

const cli = `#!/usr/bin/env node
const fs=require('node:fs')
const send = obj=>console.log(JSON.stringify(obj))
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params:p}=JSON.parse(line)
  const result = result=>send({id,result})
  if(method==='initialize')return result({})
  if(method==='initialized')return
  if(method==='config/read')return result({
    config:{mcp_servers:{
      docs:{url:'https://example.invalid/mcp'},
      disabled:{enabled:false,command:'private'},
      secret:{url:'https://example.invalid/mcp',http_headers:{'Authorization':'private'}},
    }},
    layers:[{name:{type:'user'},version:'private-version',config:{mcp_servers:{taken:{url:'private'}}}}],
  })
  if(method==='mcpServerStatus/list' && p.detail==='toolsAndAuthOnly'){
    fs.appendFileSync('inspected','1')
    if(p.cursor==='next')return result({data:[{name:'secret',authStatus:'private',runtimeStatus:'private',toolsError:'private'}]})
    return result({data:[{name:'docs',authStatus:'oAuth',runtimeStatus:'connected',tools:{read:{description:'private'},'private URL':{}},httpUrl:'private'}],nextCursor:'next'})
  }
  if(method==='config/value/write'){
    fs.writeFileSync('written',JSON.stringify(p))
    return result({status:'ok',version:'private'})
  }
  if(method==='mcpServer/oauth/login' && p.name==='docs'){
    const finish=(loginId,success)=>send({method:'mcpServer/oauthLogin/completed',params:{name:p.name,loginId,success,error:'private'}})
    if(process.env.MODE==='early')finish('private-id',true)
    result({loginId:'private-id',authorizationUrl:process.env.URL || 'https://example.invalid/login?state=nonce&code_challenge=challenge'})
    finish('unrelated',false)
    if(process.env.MODE==='async')setTimeout(()=>finish('private-id',true),35)
    return
  }
  send({id,error:{message:'private'}})
})
`

function fixture(t, mode, timeoutMs) {
  const cwd = realpathSync(mkdtempSync(tmpdir() + '/dsh-mcp-'))
  const executable = cwd + '/codex'
  writeFileSync(executable, cli, { mode: 0o700 })
  const env = {
    PATH: process.env.PATH,
    HOME: cwd,
    TMPDIR: cwd,
    CODEX_HOME: cwd,
    MODE: mode,
  }
  const service = createMcp({ timeoutMs })
  t.after(async () => {
    await service.dispose()
    rmSync(cwd, { recursive: true, force: true })
  })
  const options = {
    cwd,
    env,
    executable: mode === 'real' ? process.env.TEST_CODEX : executable,
  }
  async function send(body, status = 200, headers = {}, extra = {}) {
    const request = new Request('http://localhost/api/codex/mcp', {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    })
    const res = await service.handle(request, { ...options, ...extra })
    const data = await res.json()
    assert.equal(res.status, status, JSON.stringify(data))
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.doesNotMatch(JSON.stringify(data), /private/)
    return data
  }
  return { send, cwd, env }
}

const login = { action: 'login', name: 'docs' }
const add = {
  action: 'add',
  name: 'example',
  url: 'https://example.invalid/mcp',
  confirmed: true,
}

test('MCP inspection is explicit and filters private fields, including on subsequent pages', async (t) => {
  const { send, cwd } = fixture(t)
  const { servers } = await send()
  assert.deepEqual(
    servers.map((s) => [s.name, s.canLogin]),
    [
      ['docs', true],
      ['disabled', false],
      ['secret', false],
    ],
  )
  await send({ action: 'inspect' }, 400)
  await send({ ...login, name: 'secret' }, 400)
  await send(add, 403, { origin: 'https://external.invalid' })
  await send(add, 415, { 'Content-Type': 'text/plain' })
  const result = await send({ action: 'inspect', confirmed: true })
  assert.equal(readFileSync(cwd + '/inspected', 'utf8'), '11')
  assert.deepEqual(result.servers[0].tools, ['read'])
  assert.equal(result.servers[0].authStatus, 'oAuth')
  assert.equal(result.servers[0].runtimeStatus, 'connected')
  assert.equal(result.servers[2].authStatus, 'unknown')
  assert.equal(result.servers[2].runtimeStatus, null)
  assert.equal(result.servers[2].discoveryFailed, true)
})

test('MCP adds only a confirmed, new HTTPS registration with optimistic concurrency', async (t) => {
  const { send, cwd } = fixture(t)
  for (const bad of [
    { name: 'a.b' },
    { name: '__proto__' },
    { confirmed: false },
    { command: 'example' },
    { url: 'http://example.invalid' },
    { url: 'https://user:pass@example.invalid' },
    { url: 'https://example.invalid?token=private' },
  ]) {
    await send({ ...add, ...bad }, 400)
  }
  for (const name of ['taken', 'docs']) await send({ ...add, name }, 409)
  assert.equal((await send(add)).added, true)
  assert.deepEqual(JSON.parse(readFileSync(cwd + '/written', 'utf8')), {
    keyPath: 'mcp_servers.example',
    value: { url: add.url },
    mergeStrategy: 'upsert',
    expectedVersion: 'private-version',
  })
})

test('MCP OAuth confines the polling nonce to its project and resolves matching completions only', async (t) => {
  const { send, cwd } = fixture(t, 'async')
  const start = await send(login)
  assert.equal(start.status, 'pending')
  assert.ok(start.authorizationUrl.startsWith('https://'))
  const headers = { 'X-Codex-MCP': start.loginToken }
  await send(null, 403, headers, { cwd: cwd + '/other' })
  await send({ action: 'cancel' }, 403)
  await send(null, 403, { 'X-Codex-MCP': 'other' })
  for (let i = 0; i < 100; i++) {
    const result = await send(null, 200, headers)
    if (result.status !== 'pending')
      return assert.deepEqual(result, { status: 'success' })
    await delay(10)
  }
  assert.fail('OAuth timed out')
})

test('MCP OAuth handles early replies, expiry, untrusted destinations and cancellation', async (t) => {
  const { send, env } = fixture(t, 'early', 50)
  assert.deepEqual(await send(login), { status: 'success' })
  env.MODE = 'pending'
  for (const url of [
    'javascript:alert(1)',
    'http://example.invalid',
    'https://example.invalid?access_token=private',
  ]) {
    env.URL = url
    await send(login, 502)
  }
  delete env.URL
  const pending = await send(login)
  await send(login, 409)
  assert.deepEqual(
    await send({ action: 'cancel' }, 200, {
      'X-Codex-MCP': pending.loginToken,
    }),
    { status: 'cancelled' },
  )
  const retry = await send(login)
  await delay(90)
  assert.deepEqual(await send(null, 200, { 'X-Codex-MCP': retry.loginToken }), {
    status: 'expired',
  })
})

test(
  'real CLI adds MCP settings without overwriting other user configuration',
  { skip: !process.env.TEST_CODEX },
  async (t) => {
    const { send, cwd } = fixture(t, 'real')
    writeFileSync(cwd + '/config.toml', 'cli_auth_credentials_store = "file"\n')
    await send(add)
    assert.match(
      readFileSync(cwd + '/config.toml', 'utf8'),
      /cli_auth_credentials_store = "file"/,
    )
    assert.deepEqual((await send()).servers, [
      { name: 'example', enabled: true, canLogin: true },
    ])
    await send(add, 409)
  },
)
