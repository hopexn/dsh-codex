import assert from 'node:assert/strict'
import {
  mkdtempSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { createAccount } from '../lib/account.js'

const url = 'http://localhost/api/codex/account'
const fixtureScript = `#!/usr/bin/env node
const assert = require('node:assert/strict')
const fs = require('node:fs')
if (process.argv[2] === 'login') {
  assert.deepEqual(process.argv.slice(2), ['login', process.env.MODE === 'accessToken' ? '--with-access-token' : '--with-api-key'])
  assert.equal(fs.readFileSync(0, 'utf8'), 'private-secret\\n')
  console.error('private-secret')
  if(process.env.MODE==='reject')process.exit(1)
  fs.writeFileSync('done','1')
  process.exit(0)
}
assert.equal(process.argv[2], 'app-server')
const mode = process.env.MODE
const send = data => console.log(JSON.stringify(data))
const loginId = 'private-login'
const signal = (id,success) => send({ method: 'account/login/completed',params:{loginId:id,success,error:success?null:'private-token'}})
const finish = () => {
  if (mode !== 'failure') fs.writeFileSync('done','1')
  signal(loginId,mode !== 'failure')
}
let ready = false
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {method,id,params} = JSON.parse(line)
  const reply = result => send({id,result})
  if (method === 'initialize') return reply({})
  if (method === 'initialized'){ready=true;return}
  assert.ok(ready)
  if (method === 'account/read') {
    assert.deepEqual(params,{refreshToken:false})
    if (mode==='error')return send({id,error:{message:'private-content'}})
    const account = fs.existsSync('done')
      ? { type:'chatgpt', planType:'plus', email:'private@example.org',workspaceName:'private' }
      : null
    return reply({account,requiresOpenaiAuth:true,userId:'private'})
  }
  if (method === 'account/logout') {
    assert.equal(params,null)
    fs.appendFileSync('signed-out','1')
    if(mode==='logout-error')return send({id,error:{message:'private-error'}})
    if(mode!=='external')fs.rmSync('done',{force:true})
    return setTimeout(()=>reply({}),mode==='slow-logout'?150:0)
  }
  if (method === 'account/login/start') {
    if(params.type==='chatgpt') {
      return reply({type:'chatgpt',loginId,authUrl:mode==='invalid'?
        'https://auth.openai.com.example.org/oauth/authorize':'https://auth.openai.com/oauth/authorize?state=abc'})
    }
    assert.deepEqual(params,{type:'chatgptDeviceCode'})
    if(mode==='early')finish()
    reply({type:'chatgptDeviceCode',verificationUrl:mode==='invalid'
      ? 'https://auth.openai.com.example.org/codex/device'
      : 'https://auth.openai.com/codex/device', userCode:'TEST-1234', loginId,extra:'private'})
    signal('unrelated',false)
    if(['success','failure'].includes(mode))setTimeout(finish,75)
    if(mode==='exit')setTimeout(()=>process.exit(0),80)
    return
  }
  assert.equal(method,'account/login/cancel')
  assert.deepEqual(params,{loginId})
  fs.appendFileSync('cancelled','1')
  signal(loginId,false)
  reply({status:'canceled'})
})
`

function fixture(t, mode = 'pending', config) {
  const cwd = realpathSync(mkdtempSync(tmpdir() + '/dsh-account-'))
  const executable = cwd + '/codex'
  writeFileSync(executable, fixtureScript, { mode: 0o700 })
  writeFileSync(cwd + '/config.toml', 'cli_auth_credentials_store = "file"\n')
  const options = {
    cwd,
    executable: mode === 'real' ? process.env.TEST_CODEX : executable,
    env: {
      HOME: cwd,
      CODEX_HOME: cwd,
      TMPDIR: cwd,
      PATH: process.env.PATH,
      MODE: mode,
    },
  }
  const service = createAccount(config)
  t.after(async () => {
    await service.dispose()
    rmSync(cwd, { recursive: true, force: true })
  })
  async function request(
    action,
    token,
    expectedStatus = 200,
    extraHeaders = {},
  ) {
    if (mode === 'real')
      assert.ok(
        !action ||
          (action.action === 'apiKey' && action.secret === 'sk-test-fixture'),
      )
    const headers = { 'Content-Type': 'application/json', ...extraHeaders }
    if (token) headers['X-Codex-Login'] = token
    const init = action
      ? {
          method: 'POST',
          body: JSON.stringify(
            typeof action === 'string' ? { action } : action,
          ),
        }
      : {}
    const res = await service.handle(
      new Request(url, { ...init, headers }),
      options,
    )
    assert.equal(res.status, expectedStatus)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    const body = await res.json()
    assert.doesNotMatch(JSON.stringify(body), /private/)
    if (body.status !== 'pending') {
      assert.equal(body.userCode, undefined)
      assert.equal(body.verificationUrl, undefined)
      assert.equal(body.loginToken, undefined)
    }
    return body
  }
  async function terminal(token) {
    for (let i = 0; i < 100; i++) {
      const data = await request(null, token)
      if (data.status !== 'pending') return data
      await delay(20)
    }
    assert.fail('Login did not terminate')
  }
  return { request, terminal, cwd, service, options }
}

test('only the initiating client may read or cancel a device code', async (t) => {
  const { request, cwd, service, options } = fixture(t)
  assert.equal((await request()).status, 'idle')
  const first = await request('start')
  assert.equal(first.status, 'pending')
  assert.equal(first.userCode, 'TEST-1234')
  assert.equal(first.verificationUrl, 'https://auth.openai.com/codex/device')
  assert.ok(first.expiresAt > Date.now() && first.loginToken)
  assert.deepEqual(await request(null, first.loginToken), first)
  assert.equal((await request()).status, 'idle')
  assert.equal((await request(null, 'wrong')).status, 'expired')
  await request('start', null, 409)
  await request('cancel', null, 403)
  await request('cancel', 'wrong', 403)
  assert.equal((await request('cancel', first.loginToken)).status, 'cancelled')
  assert.equal((await request(null, first.loginToken)).status, 'cancelled')
  const next = await request('start')
  assert.notEqual(first.loginToken, next.loginToken)
  await request('cancel', first.loginToken, 403)
  await request('cancel', next.loginToken)
  assert.equal(readFileSync(cwd + '/cancelled', 'utf8'), '11')
  await request('logout', null, 400)
  assert.equal(
    (
      await service.handle(
        new Request(url, { method: 'POST', body: '{}' }),
        options,
      )
    ).status,
    415,
  )
})

test('device login observes only its own result, including early completion', async (t) => {
  for (const mode of ['success', 'early']) {
    const { request, terminal } = fixture(t, mode)
    const start = await request('start')
    const result =
      start.status === 'pending' ? await terminal(start.loginToken) : start
    assert.deepEqual(result, {
      authenticated: true,
      requiresOpenaiAuth: true,
      method: 'chatgpt',
      plan: 'plus',
      status: 'success',
    })
  }
})

test('logout requires explicit confirmation, same-origin requests and no pending login', async (t) => {
  const { request, cwd, service, options } = fixture(t)
  const logout = { action: 'logout', confirmed: true }
  const forwarded = (origin) =>
    service.handle(
      new Request('http://dsh.internal/api/codex/account', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Host: '127.0.0.1:9218',
          Origin: origin,
        },
        body: JSON.stringify(logout),
      }),
      options,
    )
  assert.equal((await forwarded('http://127.0.0.1:9000')).status, 403)
  writeFileSync(cwd + '/done', '1')
  assert.equal((await request()).authenticated, true)
  for (const confirmed of [undefined, false, 'true', 1])
    await request({ action: 'logout', confirmed }, null, 400)
  for (const headers of [
    { Origin: 'https://other.example' },
    { Origin: 'null' },
    { 'Sec-Fetch-Site': 'cross-site' },
  ])
    await request(logout, null, 403, headers)
  const pending = await request('start')
  await request(logout, pending.loginToken, 409)
  await request('cancel', pending.loginToken)
  assert.equal(existsSync(cwd + '/signed-out'), false)
  const result = await request(logout, null, 200, {
    Origin: 'http://localhost',
  })
  assert.deepEqual(result, {
    authenticated: false,
    requiresOpenaiAuth: true,
    method: '',
    plan: '',
    status: 'idle',
  })
  assert.equal(readFileSync(cwd + '/signed-out', 'utf8'), '1')
  assert.equal((await request(null, pending.loginToken)).status, 'expired')
  assert.equal((await forwarded('http://127.0.0.1:9218')).status, 200)
})

test('logout rechecks credentials, conceals CLI errors and excludes concurrent changes', async (t) => {
  const logout = { action: 'logout', confirmed: true }
  const external = fixture(t, 'external')
  writeFileSync(external.cwd + '/done', '1')
  assert.equal(
    (await external.request(logout, null, 200, { Origin: 'dsh-app://app' }))
      .authenticated,
    true,
  )
  await fixture(t, 'logout-error').request(logout, null, 502)
  const { request, cwd } = fixture(t, 'slow-logout')
  const pending = request(logout)
  for (let i = 0; i < 100 && !existsSync(cwd + '/signed-out'); i++)
    await delay(10)
  await request('start', null, 409)
  await request(logout, null, 409)
  await pending
  assert.equal(readFileSync(cwd + '/signed-out', 'utf8'), '1')
})

test('failures, invalid verification URLs and disconnects never expose private data', async (t) => {
  for (const mode of ['failure', 'exit']) {
    const { request, terminal } = fixture(t, mode)
    const start = await request('start')
    const result = await terminal(start.loginToken)
    assert.equal(result.status, 'failed')
    assert.ok(result.error)
  }
  const invalid = fixture(t, 'invalid')
  await invalid.request('start', null, 502)
  const bad = fixture(t, 'error')
  await bad.request(null, null, 502)
})

test('timeout and disposal cancel the CLI flow without a polling client', async (t) => {
  for (const dispose of [false, true]) {
    const { request, cwd, service } = fixture(t, 'pending', {
      timeoutMs: dispose ? 60_000 : 75,
    })
    const start = await request('start')
    if (dispose) service.dispose()
    for (let i = 0; i < 100 && !existsSync(cwd + '/cancelled'); i++)
      await delay(20)
    assert.equal(readFileSync(cwd + '/cancelled', 'utf8'), '1')
    if (dispose) await request(null, start.loginToken, 503)
    else assert.equal((await request(null, start.loginToken)).status, 'expired')
  }
})

test(
  'isolated Codex CLI reports account state without initiating login',
  { skip: !process.env.TEST_CODEX },
  async (t) => {
    const { request } = fixture(t, 'real')
    assert.deepEqual(await request(), {
      authenticated: false,
      requiresOpenaiAuth: true,
      method: '',
      plan: '',
      status: 'idle',
    })
  },
)

test('browser authorization exposes only a validated link to the initiating client', async (t) => {
  const { request } = fixture(t)
  const flow = await request('browser')
  assert.equal(
    flow.verificationUrl,
    'https://auth.openai.com/oauth/authorize?state=abc',
  )
  assert.equal(flow.userCode, undefined)
  assert.equal((await request()).verificationUrl, undefined)
  await request({ action: 'apiKey', secret: 'private-secret' }, null, 409)
  await request('cancel', flow.loginToken)
  await fixture(t, 'invalid').request('browser', null, 502)
})

test('credential login passes only stdin to the CLI and redacts errors', async (t) => {
  for (const action of ['apiKey', 'accessToken']) {
    const { request } = fixture(t, action)
    await request({ action, secret: 'bad\nvalue' }, null, 400)
    await request({ action, secret: 'private-secret' }, null, 403, {
      Origin: 'https://example.org',
    })
    assert.equal(
      (await request({ action, secret: 'private-secret' })).status,
      'success',
    )
  }
  await fixture(t, 'reject').request(
    { action: 'apiKey', secret: 'private-secret' },
    null,
    502,
  )
})

test(
  'real CLI stores a synthetic key in an isolated file store',
  { skip: !process.env.TEST_CODEX },
  async (t) => {
    const { request } = fixture(t, 'real')
    const state = await request({ action: 'apiKey', secret: 'sk-test-fixture' })
    assert.equal(state.method, 'apiKey')
    assert.equal((await request()).authenticated, true)
  },
)
