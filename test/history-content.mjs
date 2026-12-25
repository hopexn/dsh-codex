import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createService } from '../lib/index.js'
import { openServer } from '../lib/app-server.js'
import { exportFull, referenceMessages } from '../lib/history-content.js'
import { fixture, localProvider } from './helpers/app-server.mjs'

const rpc = `
  const {existsSync} = require('node:fs')
  const cwd=process.cwd()
  if (method === 'thread/list') {
    assert.equal(params.currentAccountOnly,true)
    assert.equal(params.archived,false)
    assert.equal(params.cwd,cwd)
    const records = [
      {id:'thread-0',cwd,name:'在写草稿'},
      {id:'thread-1',cwd,name:'来自 CLI'},
      {id:'thread-2',cwd:'/unrelated',name:'PRIVATE-A'},
      {id:'thread-3',cwd,attachedToThreadId:'thread-1',name:'PRIVATE-B'},
      {id:'thread-4',cwd,ephemeral:true,name:'PRIVATE-C'},
    ]
    if (params.includedThreadIds) {
      assert.deepEqual(params.includedThreadIds,['thread-1'])
      return reply({data:existsSync('hidden')?[]:[records[1]]})
    }
    return reply({data:records})
  }
  assert.equal(method,'thread/turns/list')
  assert.equal(params.threadId,'thread-1')
  assert.equal(params.itemsView,'full')
  assert.equal(params.deferImages,true)
  const earlier={id:'turn-one',status:'completed',items:[
    {type:'userMessage',content:[{type:'text',text:'提问一'+'松'.repeat(40000)},{type:'localImage',path:'/PRIVATE-image'}]},
    {type:'reasoning',content:'PRIVATE-reasoning'},
    {type:'commandExecution',command:'cat a.js',aggregatedOutput:'a'.repeat(40000)+'\\n'+String.fromCharCode(96).repeat(4)+'\\nend',exitCode:0},
    {type:'fileChange',status:'completed',changes:[{path:'a.js',diff:'@@ -1 +1 @@\\n-1\\n+2'}]},
    {type:'mcpToolCall',tool:'list',arguments:'PRIVATE-params',result:'PRIVATE-mcp'},
    {type:'agentMessage',text:'回复一'},
  ]}
  const later={id:'turn-two',status:'interrupted',truncated:true,items:[
    {type:'userMessage',content:[{type:'text',text:'提问二'}]},
    {type:'plan',text:'计划内容'},
    {type:'commandExecution',command:'ls',status:'failed',aggregatedOutput:null},
    {type:'agentMessage',text:'回复二',truncated:true},
    {type:'futureEvent',text:'PRIVATE-unsupported'},
  ]}
  const desc=params.sortDirection==='desc'
  if(params.cursor)assert.equal(params.cursor,'page2')
  if(params.cursor&&existsSync('error'))return send({id,error:{message:'PRIVATE-error'}})
  const first=desc?later:earlier
  const second=desc?earlier:later
  reply({
    data:[!params.cursor||existsSync('repeat')?first:second],
    itemsRevision:params.cursor&&existsSync('changed')?'2':'1',
    nextCursor:params.cursor?null:'page2'
  })
`

function setup(t, config = {}) {
  const { executable, cwd: project } = fixture(t, rpc)
  const other = project + '/other'
  mkdirSync(other)
  const historyFile = project + '/sessions.json'
  const stored = JSON.stringify(
    [0, 1].map((n) => ({
      id: 'session-' + n,
      thread: 'thread-' + n,
      project,
      title: '会话 ' + n,
      status: 'done',
      updatedAt: n,
    })),
  )
  writeFileSync(historyFile, stored)
  const service = createService({
    executable,
    projects: [project, other],
    historyFile,
    ...config,
  })
  t.after(() => service.dispose())
  async function call(body, status = 200) {
    const response = await service.fetch(
      new Request('http://localhost/api/codex', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project, ...body }),
      }),
    )
    assert.equal(response.status, status)
    if (response.headers.get('content-type').startsWith('text/markdown')) {
      assert.equal(response.headers.get('cache-control'), 'no-store')
      return response.text()
    }
    return response.json()
  }
  return {
    project,
    other,
    call,
    unchanged: () => assert.equal(readFileSync(historyFile, 'utf8'), stored),
  }
}

test('quote sources are scoped to visible projects, omit the active session and never import or execute history', async (t) => {
  const { project, other, call, unchanged } = setup(t)
  const { threads } = await call({
    action: 'referenceHistory',
    excludeId: 'session-0',
  })
  assert.deepEqual(
    threads.map((row) => row.title),
    ['会话 1'],
  )
  const { id } = threads[0]
  assert.ok(id && id !== 'thread-1')
  const action = 'referenceMessages'
  await call({ action, id: 'thread-1' }, 400)
  await call({ action, id, project: other }, 400)
  await call({ action: 'referenceHistory', project: '/unrelated' }, 400)
  const recent = await call({ action, id })
  assert.equal(recent.messages[0].truncated, true)
  assert.deepEqual(
    recent.messages.map((m) => [m.kind, m.text, m.turnId]),
    [
      ['Codex', '回复二', 'turn-two'],
      ['计划', '计划内容', 'turn-two'],
      ['你', '提问二', 'turn-two'],
    ],
  )
  const early = await call({ action, id, cursor: recent.nextCursor })
  assert.equal(early.nextCursor, null)
  assert.deepEqual(
    early.messages.map((m) => m.text),
    ['回复一', '提问一' + '松'.repeat(40000)],
  )
  assert.doesNotMatch(JSON.stringify(early), /PRIVATE|cat a.js/)
  const foreign = await call({ action: 'referenceHistory', project: other })
  assert.equal(foreign.threads[1].title, '来自 CLI')
  assert.equal(
    (await call({ action, id: foreign.threads[1].id, project: other }))
      .messages[0].text,
    '回复二',
  )
  writeFileSync(project + '/hidden', '')
  await call({ action, id }, 400)
  await call({ action: 'exportFull', id: 'session-1' }, 400)
  unchanged()
})

test('complete export uses stable chronological pages and includes long messages, tool output, patches and explicit omissions', async (t) => {
  const { other, call, unchanged } = setup(t)
  const body = { action: 'exportFull', id: 'session-1' }
  await call({ ...body, project: other }, 400)
  await call({ ...body, id: 'thread-1' }, 400)
  const md = await call(body)
  assert.match(md, /^# 会话 1/)
  assert.ok(md.includes('提问一' + '松'.repeat(40000)))
  assert.ok(md.includes('a'.repeat(40000) + '\n````\nend\n`````'))
  assert.ok(md.includes('```diff\n@@ -1 +1 @@\n-1\n+2'))
  assert.match(
    md,
    /图片未嵌入[\s\S]+cat a.js[\s\S]+工具 · list[\s\S]+回复一[\s\S]+第 2 轮 · 已中断[\s\S]+计划内容[\s\S]+CLI 未记录命令输出[\s\S]+回复二/,
  )
  assert.match(md, /仅有部分记录/)
  assert.match(md, /已截断/)
  assert.match(md, /已导出 2 轮本机历史。\s*$/)
  assert.doesNotMatch(md, /PRIVATE/)
  unchanged()
})

for (const marker of ['changed', 'repeat', 'error']) {
  test(
    'incomplete exports label interruptions and never expose RPC errors: ' +
      marker,
    async (t) => {
      const { project, call } = setup(t)
      writeFileSync(project + '/' + marker, '')
      const md = await call({ action: 'exportFull', id: 'session-1' })
      assert.match(md, /回复一/)
      assert.match(md, /导出不完整/)
      assert.doesNotMatch(md, /PRIVATE|回复二|已导出/)
    },
  )
}

test('export checks continuing project access before releasing each page', async (t) => {
  const opts = fixture(t, rpc)
  let page = 0
  const response = await exportFull(
    opts,
    { project: opts.cwd, thread: 'thread-1' },
    { allowed: () => ++page === 1 },
  )
  const md = await response.text()
  assert.match(md, /回复一/)
  assert.match(md, /导出不完整/)
  assert.doesNotMatch(md, /回复二|已导出/)
})

test('legacy mode rejects history quote and export requests', async (t) => {
  const { call } = setup(t, { transport: 'exec' })
  for (const action of ['referenceHistory', 'referenceMessages', 'exportFull'])
    await call({ action, id: 'session-1' }, 400)
})

test(
  'real CLI reads multiple pages for quoting and complete export without invoking a model',
  {
    skip: !process.env.TEST_CODEX,
    timeout: 20000,
  },
  async (t) => {
    const { opts, requests } = await localProvider(
      t,
      (n) => '回复第' + n + '次',
    )
    let completed
    const server = openServer({
      ...opts,
      onEvent(method, params) {
        if (method === 'turn/completed') completed.resolve(params.turn)
      },
    })
    t.after(() => server.close())
    const { thread } = await server.call('thread/start', {
      cwd: opts.cwd,
      sandbox: 'read-only',
      approvalPolicy: 'never',
    })
    for (let i = 1; i <= 12; i++) {
      completed = Promise.withResolvers()
      await server.call('turn/start', {
        threadId: thread.id,
        input: [{ type: 'text', text: '提问第' + i + '次' }],
      })
      assert.equal((await completed.promise).status, 'completed')
    }
    await server.close()
    const s = { project: opts.cwd, thread: thread.id }
    const signal = new AbortController().signal
    const page = await referenceMessages(opts, s, { signal })
    assert.equal(page.messages[0].text, '回复第12次')
    assert.ok(page.nextCursor)
    const older = await referenceMessages(opts, s, {
      cursor: page.nextCursor,
      signal,
    })
    assert.equal(older.messages.at(-1).text, '提问第1次')
    const response = await exportFull(opts, s, { signal, allowed: () => true })
    const md = await response.text()
    assert.match(
      md,
      /提问第1次[\s\S]+回复第11次[\s\S]+回复第12次[\s\S]+已导出 12 轮本机历史。/,
    )
    assert.equal(requests.length, 12)
  },
)
