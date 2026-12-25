import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { createService } from '../lib/index.js'
import { fixture } from './helpers/app-server.mjs'

// Small, local app-server fixture. Only the "pending" task waits for input.
const rpc = `
  const cwd = process.cwd()
  const { randomUUID } = require('node:crypto')
  if (!method) return
  const { threadId, sandbox, approvalPolicy } = params
  const type = sandbox === 'workspace-write' ? 'workspaceWrite' : 'readOnly'
  if (method === 'thread/read') return reply({thread:{id:threadId,cwd}})
  if (method === 'thread/turns/list') {
    const turn = id => ({id,status:'completed',items:[
      {id:'user-'+id,type:'userMessage',content:[{type:'text',text:id}]},
    ]})
    const data = threadId === 'thread-0' ? [turn('latest'),turn('earlier')] : [turn('earlier')]
    return reply({data:data.slice(0,params.limit)})
  }
  if (method === 'thread/fork' || method === 'thread/start' || method === 'thread/resume') {
    const id = method === 'thread/resume' ? threadId : randomUUID()
    return reply({thread:{id,cwd},cwd,sandbox:{type},approvalPolicy,model:'fixture'})
  }
  const fs=require('node:fs')
  if (method === 'thread/list'){
    const ids=params.includedThreadIds||['thread-0']
    return reply({data:ids.filter(id=>fs.existsSync('archived-'+id)===params.archived).map(id=>({id,cwd,name:'parent',updatedAt:1}))})
  }
  if (method === 'thread/archive' || method === 'thread/unarchive') {
    if(method==='thread/archive')fs.writeFileSync('archived-'+threadId,'')
    else fs.unlinkSync('archived-'+threadId)
    return reply({})
  }
  const turnId = 'live-turn'
  const notify = (method,status) => send({method,params:{threadId,turn:{id:turnId,status}}})
  if (method === 'turn/start') {
    reply({turn:{id:turnId}})
    notify('turn/started','inProgress')
    if (params.input[0].text !== 'pending') return notify('turn/completed','completed')
    const ask = (id,method,data) => send({id,method,params:{threadId,turnId,...data}})
    ask(701,'item/tool/requestUserInput',{questions:[{id:'q',question:'private-question'}]})
    ask(702,'item/commandExecution/requestApproval',{command:'private-command'})
    ask(703,'item/permissions/requestApproval',{reason:'private-reason',permissions:{network:{enabled:true}}})
    return
  }
  if (method === 'turn/interrupt') {
    reply({})
    return notify('turn/completed','interrupted')
  }
  send({id,error:{message:'unexpected call: '+method}})
`

function setup(t, count) {
  const { executable, cwd: project } = fixture(t, rpc)
  const historyFile = project + '/sessions.json'
  const seed = Array.from({ length: count }, (_, i) => ({
    id: 'session-' + i,
    thread: 'thread-' + i,
    title: 'thread ' + i,
    project,
    write: true,
    model: 'fixture',
    status: 'done',
    updatedAt: i,
  }))
  writeFileSync(historyFile, JSON.stringify(seed))
  let service
  function restart() {
    service?.dispose()
    service = createService({ executable, projects: [project], historyFile })
  }
  restart()
  t.after(() => service.dispose())
  async function call(body, status = 200, suffix = '') {
    const res = await service.fetch(
      new Request(
        'http://localhost/api/codex' + suffix,
        body && {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project, ...body }),
        },
      ),
    )
    const result = await res.json()
    assert.equal(res.status, status, result.error)
    return result
  }
  async function wait(id, ready) {
    for (let n = 0; n < 400; n++) {
      const data = await call(undefined, 200, '?id=' + id)
      const row = data.list.find((s) => s.id === id)
      if (ready(row)) return row
      assert.notEqual(row.status, 'failed', JSON.stringify(data.messages))
      await delay(10)
    }
    assert.fail('Timed out waiting for session ' + id)
  }
  return { call, wait, project, historyFile, restart }
}

test('pins are project-scoped and survive a restart alongside 30 ordinary sessions', async (t) => {
  const { call, restart, wait } = setup(t, 30)
  const pin = { action: 'pin', id: 'session-0', pinned: true }
  await call({ ...pin, project: '/another-project' }, 400)
  await call({ ...pin, pinned: 'true' }, 400)
  await call({ ...pin, id: 'unknown-session' }, 400)
  assert.equal(
    (await call()).list.some((s) => s.pinned),
    false,
  )
  assert.equal((await call(pin)).pinned, true)
  const { id } = await call({ action: 'run', prompt: 'new ordinary thread' })
  await wait(id, (s) => s.status === 'done')
  const before = (await call()).list
  assert.equal(before.length, 31)
  assert.equal(before.filter((s) => s.pinned).length, 1)
  restart()
  const after = (await call()).list
  assert.deepEqual(
    after.map((s) => s.id),
    before.map((s) => s.id),
  )
  assert.equal(after.find((s) => s.pinned).id, pin.id)
  assert.equal((await call({ ...pin, pinned: false })).pinned, false)
  restart()
  const recent = (await call()).list
  assert.equal(recent.length, 30)
  assert.equal(
    recent.some((s) => s.pinned),
    false,
  )
  assert.ok(recent.some((s) => s.id === pin.id))
  assert.ok(!recent.some((s) => s.id === 'session-1'))
})

test('fork, side and edited replies keep parent links across restart and parent reimport', async (t) => {
  const { call, project, restart, wait } = setup(t, 1)
  const id = 'session-0'
  await call({ action: 'pin', id, pinned: true })
  const fork = await call({ id, action: 'fork' })
  const side = await call({ id, action: 'side' })
  const edit = await call({
    id,
    action: 'edit',
    prompt: 'revised',
    turnId: 'latest',
    expectedWrite: true,
  })
  await wait(edit.id, (s) => s.status === 'done')
  const children = { fork: fork.id, side: side.id, edit: edit.id }
  async function check(parentId) {
    const { list } = await call()
    for (const [relation, childId] of Object.entries(children)) {
      const row = list.find((s) => s.id === childId)
      assert.equal(row.parentId, parentId)
      assert.equal(row.relation, relation)
      assert.equal(row.parentTurnId, 'latest')
      assert.equal(row.write, relation !== 'side')
      assert.ok(!row.pinned)
      assert.equal(row.parentThread, undefined)
    }
  }
  await check(id)
  restart()
  await check(id)
  await call({ action: 'archive', id, confirm: true })
  await check(undefined)
  const suffix = '/history?archived=1&project=' + encodeURIComponent(project)
  const { threads } = await call(undefined, 200, suffix)
  const imported = await call({
    action: 'unarchive',
    id: threads[0].id,
    confirm: true,
  })
  assert.deepEqual(imported.messages, [])
  const parent = imported.list.find((s) => s.title === 'parent')
  assert.notEqual(parent.id, id)
  assert.equal(parent.write, false)
  restart()
  await check(parent.id)
})

test('background summaries count questions, approvals and queues without exposing request details', async (t) => {
  const { call, wait, historyFile } = setup(t, 1)
  const { id } = await call({
    action: 'run',
    prompt: 'pending',
    approvals: true,
  })
  const active = await wait(id, (s) => s.requests.length === 3)
  const target = { id, runId: active.runId, write: false, expectedWrite: false }
  const queued = await call({
    ...target,
    action: 'queue',
    prompt: 'private-queued',
  })
  const queueId = queued.list.find((s) => s.id === id).queue[0].id
  await call({ ...target, action: 'queuePause', queueId })
  await call({ action: 'pin', id, pinned: true })
  const background = await call(undefined, 200, '?id=session-0')
  const row = background.list.find((s) => s.id === id)
  assert.equal(row.needsInput, true)
  assert.equal(row.questions, 1)
  assert.equal(row.approvalsWaiting, 2)
  assert.equal(row.queueCount, 1)
  assert.equal(row.queuePaused, true)
  for (const field of ['requests', 'queue', 'runId', 'threadId', 'plan'])
    assert.equal(row[field], undefined)
  const summary = JSON.stringify(background)
  const index = readFileSync(historyFile, 'utf8')
  assert.doesNotMatch(summary, /private-/)
  assert.doesNotMatch(index, /private-|requests|queuePaused|queueCount/)
  for (const request of active.requests) {
    assert.ok(!summary.includes(request.id))
    assert.ok(!index.includes(request.id))
    await call({
      ...target,
      action: 'respond',
      requestId: request.id,
      answer: { decision: 'decline' },
    })
  }
  const cleared = (await call()).list.find((s) => s.id === id)
  assert.equal(cleared.needsInput, false)
  assert.equal(cleared.questions, 0)
  assert.equal(cleared.approvalsWaiting, 0)
  await call({ ...target, action: 'stop' })
  const stopped = await wait(id, (s) => s.status === 'stopped')
  assert.equal(stopped.queueCount, 0)
  assert.equal(stopped.queuePaused, false)
})

test('failed native deletion preserves the indexed conversation and releases the lock', async (t) => {
  const { call, restart } = setup(t, 1)
  const id = 'session-0'
  await call({ action: 'delete', id, confirm: 'true' }, 400)
  const result = await call({ action: 'delete', id, confirm: true }, 400)
  assert.match(result.error, /无法删除会话/)
  await call({ action: 'pin', id, pinned: true })
  restart()
  const snapshot = await call(undefined, 200, '?id=' + id)
  assert.equal(snapshot.list[0].pinned, true)
  assert.equal(snapshot.messages.at(-1).text, 'latest')
})

test('refresh drops external archives from recent and pinned sessions without loading archived bodies', async (t) => {
  const { call, project, restart, historyFile } = setup(t, 3)
  await call({ action: 'pin', id: 'session-0', pinned: true })
  const before = await call(undefined, 200, '?id=session-0')
  assert.ok(before.messages.length)
  writeFileSync(project + '/archived-thread-0', '')
  writeFileSync(project + '/archived-thread-1', '')
  const refreshed = await call(undefined, 200, '?id=session-0&archives=sync')
  assert.deepEqual(refreshed.messages, [])
  assert.deepEqual(
    refreshed.list.map((s) => s.id),
    ['session-2'],
  )
  assert.deepEqual(
    JSON.parse(readFileSync(historyFile, 'utf8')).map((s) => s.id),
    ['session-2'],
  )
  restart()
  assert.deepEqual(
    (await call()).list.map((s) => s.id),
    ['session-2'],
  )
  await call({ action: 'pin', id: 'session-0', pinned: true }, 400)
})
test('delete from a stale list identifies an already archived conversation without deleting it', async (t) => {
  const { call, project } = setup(t, 1)
  writeFileSync(project + '/archived-thread-0', '')
  const result = await call(
    { action: 'delete', id: 'session-0', confirm: true },
    400,
  )
  assert.match(result.error, /解归档/)
  assert.deepEqual((await call()).list, [])
  const page = await call(
    undefined,
    200,
    '/history?archived=1&project=' + encodeURIComponent(project),
  )
  assert.equal(page.threads.length, 1)
})
