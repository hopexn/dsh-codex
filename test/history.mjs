import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { changeHistory, forkThread } from '../lib/commands.js'
import { briefPrompt } from '../lib/direct-plan.js'
import { cliHistory, olderTurns, restore } from '../lib/history.js'

function fixture(t) {
  const cwd = realpathSync(mkdtempSync(tmpdir() + '/dsh history-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = { HOME: cwd, CODEX_HOME: cwd, PATH: process.env.PATH }
  const executable = cwd + '/codex'
  writeFileSync(
    executable,
    `#!/usr/bin/env node
    const cwd = process.cwd()
    const source = {id:'original',cwd:process.env.OTHER?'/elsewhere':cwd}
    let boundary
    const stream=require('node:readline').createInterface({input:process.stdin})
    stream.on('line',line=>{
      const {id,method,params:p}=JSON.parse(line)
      const send=result=>console.log(JSON.stringify({id,result}))
      if(method==='initialize')return send({})
      if(method==='initialized')return
      if(method==='thread/list' && p.currentAccountOnly && p.cwd===cwd && p.includedThreadIds?.[0]==='original')
        return send({data:p.archived===(process.env.ARCHIVE_METHOD==='unarchive')?[source]:[]})
      if(method==='thread/list'&&p.currentAccountOnly&&p.cwd===cwd&&p.limit===50) {
        if(p.archived && process.env.ARCHIVES)
          return send({data:JSON.parse(process.env.ARCHIVES).map(row=>({...source,updatedAt:1,...row}))})
        if(p.archived) return send({data:[{...source,id:'archived',name:'archived title',updatedAt:1}]})
        if(p.cursor==='history2') return send({data:[{...source,id:'next-page',updatedAt:2}]})
        if(!p.cursor)return send({data:[source,
          {...source,id:'off-project',cwd:'/elsewhere'},
          {...source,id:'ephemeral',ephemeral:true},
          {...source,id:'another-one',updatedAt:1,preview:'summary'}
        ],nextCursor:'history2'})
      }
      if(method==='thread/read'&&p.threadId==='original'&&!p.includeTurns)return send({thread:source})
      if(method==='thread/turns/list'&&p.sortDirection==='desc'){
        const row=id=>({id,status:'completed',items:[
          {id:'prompt',type:'userMessage',content:[{type:'text',text:id}]},
          {id:'cmd',type:'commandExecution',command:'true',aggregatedOutput:id,status:'completed'},
          {id:'reply',type:'agentMessage',text:'reply '+id},
        ]})
        if(p.threadId==='new-fork')return send({data:[row(process.env.IGNORE_BOUNDARY?'latest':boundary)]})
        if(process.env.VERBOSE){
          const data=['latest','earlier'].slice(Number(p.cursor||0),Number(p.cursor||0)+p.limit)
            .map(id=>({id,status:'completed',items:Array.from({length:110},(_,i)=>({id:String(i),type:'agentMessage',text:id}))}))
          return send({data,nextCursor:!p.cursor&&p.limit===1?'1':null})
        }
        if(p.cursor==='older')return send({data:[row('first')]})
        if(!p.cursor)return send({data:[row('latest'),row('second')],nextCursor:'older'})
      }
      if(method==='thread/fork'&&p.threadId==='original'&&p.lastTurnId&&p.deferGoalContinuation){
        boundary=p.lastTurnId
        return send({thread:{id:'new-fork',forkedFromId:'original',cwd,cliVersion:'0.179.0'},cwd,sandbox:{type:'readOnly'},approvalPolicy:'never'})
      }
      if(method==='thread/goal/get'&&p.threadId==='new-fork')return send({goal:{status:'active'}})
      if(method==='thread/goal/set'&&p.threadId==='new-fork'&&p.origin==='automatic'&&p.status==='paused')
        return send({goal:{status:process.env.FAIL_PAUSE?'active':'paused'}})
      if(method==='thread/'+process.env.ARCHIVE_METHOD&&p.threadId==='original')return send({})
      console.log(JSON.stringify({id,error:{message:'raw fixture error'}}))
    })
  `,
    { mode: 0o700 },
  )
  const options = { executable, cwd, env }
  const session = { project: cwd, thread: 'original' }
  return { options, session, env }
}

test('CLI history stays scoped to the project and account across pages and archived results', async (t) => {
  const { options, session } = fixture(t)
  const sessions = new Map([['local', session]])
  const page = await cliHistory(options, sessions)
  assert.deepEqual(page, {
    threads: [
      { id: 'another-one', archived: false, title: 'summary', updatedAt: 1000 },
    ],
    nextCursor: 'history2',
  })
  const more = await cliHistory(options, sessions, { cursor: page.nextCursor })
  assert.equal(more.threads[0].id, 'next-page')
  assert.equal(more.nextCursor, null)
  const archive = await cliHistory(options, sessions, { archived: true })
  assert.equal(archive.threads[0].archived, true)
  assert.equal(archive.threads[0].id, 'archived')
  await assert.rejects(
    cliHistory(options, sessions, { cursor: ['wrong'] }),
    /分页参数/,
  )
})

test('archive views recover short titles from list metadata without opening threads', async (t) => {
  const { options, env } = fixture(t)
  const title = '测'.repeat(36)
  env.ARCHIVES = JSON.stringify([
    { id: 'archived-1', name: '手动命名', preview: 'private prompt' },
    { id: 'archived-2', name: null, preview: '  ' + title + 'private suffix' },
    { id: 'archived-3', name: '  ', preview: '  项目计划\nprivate notes' },
    { id: 'archived-4', preview: '  ' },
    { id: 'archived-5', cwd: '/elsewhere', preview: 'private' },
    { id: 'archived-6', preview: 'a'.repeat(35) + '🚀' },
    { id: 'archived-7', preview: briefPrompt('委派检查', true) },
  ])
  const { threads } = await cliHistory(options, new Map(), {
    archived: true,
    autoTitles: true,
  })
  assert.deepEqual(
    threads.map((t) => t.title),
    [
      '手动命名',
      title,
      '项目计划',
      '未命名会话 · ived-4',
      'a'.repeat(35),
      '委派检查',
    ],
  )
  assert.doesNotMatch(JSON.stringify(threads), /private|preview/)
})

test('restoring and prepending turns keeps IDs, keys and live command counters separate', async (t) => {
  const { options, session, env } = fixture(t)
  await restore(options, session)
  assert.equal(session.nextCursor, 'older')
  assert.equal(session.older, true)
  assert.deepEqual(
    session.messages.filter((m) => m.kind === '你').map((m) => m.turnId),
    ['second', 'latest'],
  )
  const previous = structuredClone(session)
  const page = await olderTurns(options, session, session.nextCursor)
  assert.deepEqual(session, previous)
  assert.equal(page.nextCursor, null)
  assert.equal(page.messages[0].turnId, 'first')
  const all = [...page.messages, ...session.messages]
  assert.equal(new Set(all.map((m) => m.key)).size, all.length)
  assert.equal(
    new Set(all.filter((m) => m.kind === '命令').map((m) => m.commandId)).size,
    3,
  )
  env.OTHER = '1'
  await assert.rejects(olderTurns(options, session, 'older'), /不匹配/)
})

test('archive and unarchive validate the source project before modifying the CLI thread', async (t) => {
  const { options, session, env } = fixture(t)
  for (const archived of [false, true]) {
    env.ARCHIVE_METHOD = archived ? 'archive' : 'unarchive'
    await changeHistory(options, session.thread, env.ARCHIVE_METHOD)
    env.OTHER = '1'
    const failure = await changeHistory(
      options,
      session.thread,
      env.ARCHIVE_METHOD,
    )
    assert.match(failure.error, /无法/)
    delete env.OTHER
  }
})

test('large history pages retain a cursor for turns evicted by transcript limits', async (t) => {
  const { options, session, env } = fixture(t)
  env.VERBOSE = '1'
  await restore(options, session)
  assert.equal(session.messages.length, 110)
  assert.equal(session.nextCursor, '1')
  const page = await olderTurns(options, session, session.nextCursor)
  assert.equal(page.messages.length, 110)
  assert.equal(page.messages[0].turnId, 'earlier')
  assert.equal(page.nextCursor, null)
})

test('branch through a chosen turn or before an edited prompt, including page boundaries', async (t) => {
  const { options, session, env } = fixture(t)
  const fork = (range) => forkThread(options, session.thread, false, range)
  assert.equal(await fork({ afterTurnId: 'second' }), 'new-fork')
  assert.equal(await fork({ beforeTurnId: 'second' }), 'new-fork')
  assert.equal(await fork({ beforeTurnId: 'first' }), null)
  await assert.rejects(fork({ beforeTurnId: 'unknown' }), /分支/)
  env.FAIL_PAUSE = '1'
  await assert.rejects(fork({ afterTurnId: 'second' }), /分支/)
  delete env.FAIL_PAUSE
  env.IGNORE_BOUNDARY = '1'
  await assert.rejects(fork({ beforeTurnId: 'latest' }), /分支/)
})

test('queued index writes coalesce, flush on demand, and keep completed diagnostics current', async (t) => {
  const { historyIndex } = await import('../lib/history.js')
  const { readFileSync, existsSync } = await import('node:fs')
  const { options } = fixture(t)
  const file = options.cwd + '/index.json'
  const session = {
    id: 'session-test',
    project: options.cwd,
    thread: 'thread-test',
    title: 'old',
    status: 'running',
    diagnostics: [{ turnId: 'first', tools: [] }],
  }
  const index = historyIndex(file, new Map([[session.id, session]]))
  index.schedule()
  session.title = 'latest'
  index.schedule()
  assert.equal(existsSync(file), false)
  index.flush()
  const read = () => JSON.parse(readFileSync(file, 'utf8'))[0]
  assert.equal(read().title, 'latest')
  session.write = true
  index.save()
  assert.equal(read().write, true)
  session.diagnostics = [
    ...session.diagnostics,
    { turnId: 'second', tools: [] },
  ]
  index.schedule()
  await new Promise((resolve) => setTimeout(resolve, 150))
  assert.equal(read().diagnostics.length, 2)
})
