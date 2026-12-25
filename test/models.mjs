import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  realpathSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { createService } from '../lib/index.js'
import { createCatalog } from '../lib/models.js'

function fixture(t) {
  const project = realpathSync(mkdtempSync(tmpdir() + '/model test-'))
  const executable = project + '/codex'
  const service = createService({ executable, projects: [project] })
  t.after(() => {
    service.dispose()
    rmSync(project, { recursive: true, force: true })
  })
  const url =
    'http://localhost/api/codex/models?project=' + encodeURIComponent(project)
  const query = (suffix = '') => service.fetch(new Request(url + suffix))
  function install(script) {
    writeFileSync(executable, '#!/usr/bin/env node\n' + script, { mode: 0o700 })
  }
  return { project, service, query, install }
}

test('model discovery follows CLI pagination, filters hidden entries and caches per project', async (t) => {
  const { project, query, service, install } = fixture(t)
  install(`
    if (process.argv[2] !== 'app-server') process.exit(1)
    require('node:fs').appendFileSync('calls','x')
    const input = require('node:readline').createInterface({input:process.stdin})
    let ready=false
    input.on('line',line=>{
      const {method,id,params}=JSON.parse(line)
      const send=result=>console.log(JSON.stringify({id,result}))
      if(method==='initialize')return send({})
      if(method==='initialized'){ready=true;return}
      if(ready && method==='config/read' && params.cwd===process.cwd())return send({
        config:{model:'second',model_reasoning_effort:'medium',model_context_window:120000,other:'private'}
      })
      if(!ready || method!=='model/list'||params.includeHidden!==false)process.exit(2)
      console.log(JSON.stringify({method:'notification'}))
      if(!params.cursor)return send({
        data:[{id:'internal',model:'actual-name',displayName:'Friendly',description:'Example',isDefault:true,contextWindow:80000,extra:'private',
          defaultReasoningEffort:'low',supportedReasoningEfforts:[null,{reasoningEffort:'low',description:'Fast',extra:'private'},{reasoningEffort:'xhigh'},{}]}, {id:'hidden',hidden:true}],
        nextCursor:'more'
      })
      if(params.cursor!=='more')process.exit(3)
      send({data:[{id:'second'},{id:'second'}],nextCursor:null})
    })`)
  const outside = await service.fetch(
    new Request('http://localhost/api/codex/models?project=/'),
  )
  assert.equal(outside.status, 400)
  const [res1, res2] = await Promise.all([query(), query()])
  const payload = await res1.json()
  assert.deepEqual(payload, {
    configuredModel: 'second',
    configuredEffort: 'medium',
    configuredContextWindow: 120000,
    models: [
      {
        id: 'actual-name',
        displayName: 'Friendly',
        description: 'Example',
        isDefault: true,
        contextWindow: 80000,
        defaultReasoningEffort: 'low',
        supportedReasoningEfforts: [
          { reasoningEffort: 'low', description: 'Fast' },
          { reasoningEffort: 'xhigh', description: '' },
        ],
      },
      {
        id: 'second',
        displayName: 'second',
        description: '',
        isDefault: false,
        defaultReasoningEffort: '',
        supportedReasoningEfforts: [],
      },
    ],
  })
  assert.deepEqual(await res2.json(), payload)
  assert.deepEqual(await (await query()).json(), payload)
  assert.equal(readFileSync(project + '/calls', 'utf8'), 'x')
  assert.deepEqual(await (await query('&refresh=1')).json(), payload)
  assert.equal(readFileSync(project + '/calls', 'utf8'), 'xx')
  assert.deepEqual(
    (
      await (
        await service.fetch(new Request('http://localhost/api/codex'))
      ).json()
    ).list,
    [],
  )
})

test('context hints use only matching models from the CLI cache or offline bundled catalog', async (t) => {
  const { project, install } = fixture(t)
  const catalog = createCatalog()
  t.after(() => catalog.dispose())
  const env = { PATH: process.env.PATH, HOME: project, CODEX_HOME: project }
  const query = () => catalog.get(project + '/codex', project, env, true)
  assert.equal(catalog.peek(project + '/codex', project), undefined)
  install(`
    if (process.argv.slice(2).join(' ')==='debug models --bundled') {
      console.log(JSON.stringify({models:[
        {slug:'visible',context_window:8192,effective_context_window_percent:95},
        {slug:'bundled',context_window:32768,effective_context_window_percent:110},
        {slug:'unknown',context_window:-1},
        {slug:'hidden',context_window:1024}
      ]}))
      process.exit(0)
    }
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {method,id}=JSON.parse(line)
      if(!id) return
      const result = method==='config/read'
        ? {config:{model_provider:process.env.PROVIDER || null,model_context_window:'private'}}
        : method==='model/list' ? {data:[{id:'visible'},{id:'bundled'},{id:'unknown'}]} : {}
      console.log(JSON.stringify({id,result}))
    })`)
  const offline = await query()
  assert.equal(catalog.peek(project + '/codex', project), offline)
  assert.equal(catalog.peek(project + '/codex', '/other'), undefined)
  assert.equal(offline.configuredContextWindow, undefined)
  assert.deepEqual(
    offline.models.map((m) => [
      m.id,
      m.contextWindow,
      m.effectiveContextWindowPercent,
    ]),
    [
      ['visible', 8192, 95],
      ['bundled', 32768, undefined],
      ['unknown', undefined, undefined],
    ],
  )
  writeFileSync(
    project + '/models_cache.json',
    JSON.stringify({
      models: [
        {
          slug: 'visible',
          context_window: 16384,
          max_context_window: 65536,
          effective_context_window_percent: 90,
          instructions: 'private',
        },
      ],
    }),
  )
  const cached = await query()
  assert.equal(catalog.peek(project + '/codex', project), cached)
  assert.equal(cached.models[0].contextWindow, 16384)
  assert.equal(cached.models[0].maxContextWindow, 65536)
  assert.equal(cached.models[0].effectiveContextWindowPercent, 90)
  assert.equal(cached.models[1].contextWindow, 32768)
  assert.doesNotMatch(JSON.stringify(cached), /private/)
  env.PROVIDER = 'custom'
  const custom = await query()
  assert.ok(custom.models.every((m) => m.contextWindow === undefined))
})

test('model discovery does not pass through CLI error details or cache failures', async (t) => {
  const { install, query } = fixture(t)
  install(`console.error('sensitive stderr')
    console.log(JSON.stringify({id:1,error:{message:'sensitive error'}}))`)
  const error = await query()
  assert.equal(error.status, 400)
  assert.doesNotMatch(await error.text(), /sensitive/)
  install(`require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    const {id,method}=JSON.parse(line)
    if(!id)return
    const reply = method==='config/read' ? {id,error:{message:'sensitive details'}} :
      {id,result:method==='model/list'?{data:[{model:'basic'}]}:{}}
    console.log(JSON.stringify(reply))
  })`)
  const payload = await (await query()).json()
  assert.equal(payload.configuredModel, '')
  assert.equal(payload.configuredEffort, '')
  assert.equal(payload.models[0].id, 'basic')
  assert.doesNotMatch(JSON.stringify(payload), /sensitive/)
})
