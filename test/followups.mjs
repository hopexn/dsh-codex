import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { createService } from '../lib/index.js'

// Each child owns a single turn. Only the corresponding marker or an
// interrupt can finish it, so a slow test runner cannot reorder turns.
const executableSource = `#!/usr/bin/env node
const fs=require('node:fs')
const {randomUUID}=require('node:crypto')
const send=data=>console.log(JSON.stringify(data))
let threadId, turnId=randomUUID(), timer
function notify(method,params){
  send({method,params:{threadId,turnId,...params}})
}
function finish(status){
  clearInterval(timer)
  const turn={id:turnId,status}
  if(status==='failed')turn.error={message:'test failure'}
  notify('turn/completed',{turn})
}
const stdin=require('node:readline').createInterface({input:process.stdin})
stdin.on('close',()=>clearInterval(timer))
stdin.on('line',line=>{
  const {id,method,params:p,result}=JSON.parse(line)
  const reply=result=>send({id,result})
  if (method==='initialize')return reply({})
  if (method==='initialized')return
  if (method==='thread/start'||method==='thread/resume') {
    threadId=p.threadId||randomUUID()
    const type={'read-only':'readOnly','workspace-write':'workspaceWrite'}[p.sandbox]
    return reply({thread:{id:threadId},cwd:p.cwd,model:'fixture',sandbox:{type},approvalPolicy:p.approvalPolicy})
  }
  if (method==='turn/start' && p.threadId===threadId) {
    fs.writeFileSync('start-'+turnId,JSON.stringify(p))
    const turn={id:turnId,status:'inProgress'}
    reply({turn})
    notify('turn/started',{turn})
    notify('turn/plan/updated',{plan:[{step:'active '+turnId,status:'inProgress'}]})
    if(p.input[0].text==='ask')send({
      id:700,method:'item/tool/requestUserInput',
      params:{threadId,turnId,questions:[{id:'q',question:'Ready?'}]},
    })
    timer=setInterval(()=>{
      if(fs.existsSync('complete-'+turnId))finish('completed')
      else if(fs.existsSync('fail-'+turnId))finish('failed')
    },10)
    return
  }
  if (method==='turn/steer' && p.threadId===threadId && p.expectedTurnId===turnId) {
    fs.writeFileSync('steer-'+turnId,JSON.stringify(p))
    fs.appendFileSync('steer-count-'+turnId,'1')
    if (fs.existsSync('hold-'+turnId)) {
      const ack=setInterval(()=>{
        if(!fs.existsSync('ack-'+turnId))return
        clearInterval(ack)
        reply({turnId})
      },10)
      stdin.once('close',()=>clearInterval(ack))
      return
    }
    return reply({turnId})
  }
  if (method==='turn/interrupt' && p.threadId===threadId && p.turnId===turnId) {
    reply({})
    return finish('interrupted')
  }
  if (!method && id===700) {
    fs.writeFileSync('answer-'+turnId,JSON.stringify(result))
    return
  }
  send({id,error:{message:'unexpected call'}})
})
`

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function fixture(t, workspace) {
  const project = realpathSync(mkdtempSync(tmpdir() + '/dsh-followups-'))
  const executable = project + '/codex'
  const historyFile = project + '/sessions.json'
  writeFileSync(executable, executableSource, { mode: 0o700 })
  const service = createService(
    {
      executable,
      projects: [project],
      historyFile,
    },
    undefined,
    workspace,
  )
  t.after(() => {
    service.dispose()
    rmSync(project, { recursive: true, force: true })
  })
  async function call(id, body, status = 200) {
    const res = await service.fetch(
      new Request(
        'http://localhost/api/codex?id=' + id,
        body
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ project, id, ...body }),
            }
          : {},
      ),
    )
    const data = await res.json()
    assert.equal(res.status, status, data.error)
    assert.ok(!JSON.stringify(data).includes('data:image/'))
    const selected = data.list?.find((row) => row.id === data.id)
    return {
      ...data,
      selected,
      turn: data.messages?.findLast((row) => row.turnId)?.turnId,
    }
  }
  async function wait(id, check) {
    let state
    for (let i = 0; i < 400; i++) {
      state = await call(id)
      if (check(state)) return state
      if (state.selected?.status === 'failed') break
      await delay(10)
    }
    assert.fail('Unexpected session state: ' + JSON.stringify(state))
  }
  async function run(prompt, options = {}) {
    const { id } = await call('', { action: 'run', prompt, ...options })
    return wait(id, (s) => s.turn && s.selected.plan)
  }
  function follow(s, action, extra = {}, status) {
    return call(
      s.id,
      {
        action,
        runId: s.selected.runId,
        write: s.selected.write,
        expectedWrite: s.selected.write,
        ...extra,
      },
      status,
    )
  }
  function complete(s, status = 'done') {
    writeFileSync(
      project +
        '/' +
        (status === 'failed' ? 'fail' : 'complete') +
        '-' +
        s.turn,
      '',
    )
    return wait(s.id, (next) =>
      status === 'next'
        ? next.turn !== s.turn &&
          next.selected.plan?.plan[0].step === 'active ' + next.turn
        : next.selected.status === status,
    )
  }
  const recorded = (s, kind = 'start') =>
    JSON.parse(readFileSync(project + '/' + kind + '-' + s.turn, 'utf8'))
  return { project, historyFile, call, run, wait, follow, complete, recorded }
}

test('queue preserves order, per-turn settings and private images while rejecting stale actions', async (t) => {
  const { run, follow, complete, recorded, historyFile } = fixture(t)
  const first = await run('first')
  await follow(first, 'queue', {
    prompt: 'second',
    command: 'plan',
    fast: true,
    approvals: true,
    model: 'chosen',
    effort: 'medium',
    images: [png],
  })
  const drop = await follow(first, 'queue', { prompt: 'remove' })
  const queueId = drop.selected.queue[1].id
  await follow(first, 'queue', { prompt: 'last' })
  const trimmed = await follow(first, 'dequeue', { queueId })
  assert.deepEqual(
    trimmed.selected.queue.map((q) => [q.prompt, q.imageCount]),
    [
      ['second', 1],
      ['last', 0],
    ],
  )
  await follow(first, 'dequeue', { queueId }, 400)
  const second = await complete(first, 'next')
  assert.equal(second.selected.threadId, first.selected.threadId)
  assert.notEqual(second.selected.runId, first.selected.runId)
  assert.equal(second.messages.at(-1).imageCount, 1)
  const request = recorded(second)
  assert.equal(request.model, 'chosen')
  assert.equal(request.effort, 'medium')
  assert.equal(request.collaborationMode.mode, 'plan')
  assert.equal(request.serviceTier, 'priority')
  assert.equal(request.approvalPolicy, 'on-request')
  assert.deepEqual(request.input, [
    { type: 'text', text: 'second' },
    { type: 'image', url: png },
  ])
  for (const action of ['queue', 'steer', 'dequeue', 'stop'])
    await follow(
      first,
      action,
      { prompt: 'stale', queueId: second.selected.queue[0].id },
      400,
    )
  const last = await complete(second, 'next')
  assert.equal(last.selected.queue.length, 0)
  assert.deepEqual(
    last.messages.map((m) => m.text),
    ['first', 'second', 'last'],
  )
  assert.equal(recorded(last).approvalPolicy, 'never')
  const final = await complete(last)
  assert.equal(final.busy, undefined)
  assert.doesNotMatch(
    readFileSync(historyFile, 'utf8'),
    /data:image|second|last/,
  )
})

test('stop and failure discard queued work; an access change cancels only the old queue', async (t) => {
  const { run, wait, follow, complete, recorded } = fixture(t)
  for (const reason of ['stopped', 'failed']) {
    const current = await run('first')
    await follow(current, 'queue', { prompt: 'must not run' })
    if (reason === 'stopped') await follow(current, 'stop')
    else await complete(current, 'failed')
    const end = await wait(current.id, (s) => s.selected.status === reason)
    assert.deepEqual(end.selected.queue, [])
    assert.ok(
      end.messages.some(
        (m) => m.kind === '提示' && m.text.includes('取消 1 条'),
      ),
    )
    assert.ok(!end.messages.some((m) => m.text === 'must not run'))
  }
  const start = await run('fixed')
  await follow(start, 'queue', { prompt: 'old' })
  assert.equal((await follow(start, 'access')).selected.queue.length, 1)
  const updated = await follow(start, 'access', { write: true })
  assert.equal(updated.selected.queue.length, 0)
  assert.equal(updated.selected.busyWrite, false)
  await follow(start, 'queue', { prompt: 'stale' }, 400)
  await follow(updated, 'steer', { prompt: 'no access upgrade' }, 400)
  await follow(updated, 'queue', { prompt: 'allowed' })
  const next = await complete(start, 'next')
  assert.equal(recorded(start).sandboxPolicy.type, 'readOnly')
  assert.equal(recorded(next).sandboxPolicy.type, 'workspaceWrite')
  assert.equal(recorded(next).input[0].text, 'allowed')
  await complete(next)
})

test('parallel sessions isolate prompts, steer calls, queues, requests, and interruptions', async (t) => {
  const { call, run, wait, follow, complete, recorded } = fixture(t)
  const [a, b, c, d] = await Promise.all(
    ['ask', 'second', 'third', 'fourth'].map((prompt) => run(prompt)),
  )
  await call('', { action: 'run', prompt: 'fifth' }, 400)
  await follow(a, 'run', { prompt: 'duplicate' }, 400)
  const asked = await wait(a.id, (s) => s.selected.requests.length === 1)
  const requestId = asked.selected.requests[0].id
  const other = (await call(b.id)).list.find((row) => row.id === a.id)
  assert.equal(other.needsInput, true)
  for (const field of ['requests', 'queue', 'plan', 'runId'])
    assert.equal(other[field], undefined)
  const answer = { answers: { q: 'ready' } }
  await follow(b, 'respond', { requestId, answer }, 400)
  await follow(a, 'respond', { requestId, answer })
  await follow(a, 'respond', { requestId, answer }, 400)
  const job = await follow(b, 'queue', { prompt: 'only B' })
  await follow(a, 'dequeue', { queueId: job.selected.queue[0].id }, 400)
  await follow(a, 'steer', { prompt: 'hint', images: [png] })
  assert.deepEqual(recorded(a, 'steer').input, [
    { type: 'text', text: 'hint' },
    { type: 'image', url: png },
  ])
  assert.equal((await call(a.id)).messages.at(-1).text, 'hint')
  assert.equal((await call(b.id)).messages.length, 1)
  await follow(c, 'stop')
  await wait(c.id, (s) => s.selected.status === 'stopped')
  assert.equal((await call(b.id)).selected.queue.length, 1)
  const b2 = await complete(b, 'next')
  assert.equal(recorded(b2).input[0].text, 'only B')
  await Promise.all([complete(a), complete(b2), complete(d)])
  assert.deepEqual(recorded(a, 'answer'), {
    answers: { q: { answers: ['ready'] } },
  })
})

test('run, queue, and steer validate image contents; image-only prompts retain counts', async (t) => {
  const { call, run, follow, complete, recorded } = fixture(t)
  for (const images of [
    null,
    Array(5).fill(png),
    ['/tmp/image.png'],
    ['https://example.invalid/img.png'],
    ['data:image/svg+xml;base64,AAAA'],
    ['data:image/png;base64,YWJj'],
    [png.replace('image/png', 'image/jpeg')],
    [png + '='],
  ])
    await call('', { action: 'run', prompt: 'test', images }, 400)
  const bytes = Buffer.alloc(3 * 1024 * 1024)
  Buffer.from('89504e470d0a1a0a', 'hex').copy(bytes)
  const big = 'data:image/png;base64,' + bytes.toString('base64')
  await call('', { action: 'run', prompt: 'test', images: [big, big] }, 400)
  assert.deepEqual((await call('')).list, [])
  const s = await run('', { images: [png] })
  assert.equal(s.messages[0].imageCount, 1)
  assert.deepEqual(recorded(s).input, [{ type: 'image', url: png }])
  for (const action of ['queue', 'steer'])
    await follow(
      s,
      action,
      { prompt: 'test', images: ['file:///tmp/test'] },
      400,
    )
  await follow(s, 'queue', { prompt: '', images: [png] })
  const next = await complete(s, 'next')
  assert.deepEqual(recorded(next).input, [{ type: 'image', url: png }])
  await complete(next)
})

test('a paused queue stays editable across turn completion and resumes in the adjusted order', async (t) => {
  const { run, follow, complete, wait, recorded, historyFile } = fixture(t)
  const first = await run('first')
  await follow(first, 'queue', { prompt: 'last' })
  const queued = await follow(first, 'queue', {
    prompt: 'draft',
    command: 'plan',
    images: [png],
    model: 'queued-model',
    approvals: true,
  })
  const [last, draft] = queued.selected.queue
  assert.equal(draft.command, 'plan')
  const move = (s, direction, status) =>
    follow(s, 'queueMove', { queueId: draft.id, direction }, status)
  await move(first, 1, 400)
  await move(first, '1', 400)
  await move(first, -1)
  await move(first, 1)
  const moved = await move(first, -1)
  assert.deepEqual(moved.selected.queue, [draft, last])
  await follow(first, 'queuePause', { queueId: last.id }, 400)
  const paused = await follow(first, 'queuePause', { queueId: draft.id })
  assert.equal(paused.selected.queuePaused, true)
  const done = await complete(first)
  assert.equal(done.busy, undefined)
  assert.equal(done.selected.runId, null)
  assert.equal(done.selected.queuePaused, true)
  assert.deepEqual(done.selected.queue, [draft, last])
  assert.doesNotMatch(
    readFileSync(historyFile, 'utf8'),
    /data:image|last|draft/,
  )
  await follow(first, 'queueResume', { queueId: draft.id }, 400)
  for (const prompt of [null, 'x'.repeat(32001)])
    await follow(done, 'queueEdit', { queueId: draft.id, prompt }, 400)
  await follow(done, 'queueEdit', { queueId: last.id, prompt: ' ' }, 400)
  const edited = await follow(done, 'queueEdit', {
    queueId: draft.id,
    prompt: 'revised',
    images: [],
    model: 'ignored',
    approvals: false,
  })
  const head = edited.selected.queue[0]
  assert.notEqual(head.id, draft.id)
  assert.equal(head.prompt, 'revised')
  assert.equal(head.imageCount, 1)
  await follow(done, 'queueResume', { queueId: draft.id }, 400)
  await follow(done, 'queueResume', { queueId: head.id, write: true }, 400)
  await follow(done, 'queueResume', { queueId: head.id })
  await follow(done, 'queueResume', { queueId: head.id }, 400)
  const second = await wait(
    first.id,
    (s) => s.turn !== first.turn && s.selected.plan,
  )
  assert.equal(second.selected.queuePaused, false)
  assert.deepEqual(second.selected.queue, [last])
  const request = recorded(second)
  assert.deepEqual(request.input, [
    { type: 'text', text: 'revised' },
    { type: 'image', url: png },
  ])
  assert.equal(request.model, 'queued-model')
  assert.equal(request.approvalPolicy, 'on-request')
  assert.equal(request.collaborationMode.mode, 'plan')
  const end = await complete(second, 'next')
  assert.equal(recorded(end).input[0].text, 'last')
  await complete(end)
})

test('resume during a turn, remove while idle, and refuse a full-capacity resume without losing the queue', async (t) => {
  const { run, follow, call, complete } = fixture(t)
  const first = await run('first')
  const queued = await follow(first, 'queue', { prompt: 'second' })
  const head = { queueId: queued.selected.queue[0].id }
  await follow(first, 'queuePause', head)
  const resumed = await follow(first, 'queueResume', head)
  assert.equal(resumed.selected.runId, first.selected.runId)
  assert.equal(resumed.selected.queuePaused, false)
  const second = await complete(first, 'next')
  const result = await follow(second, 'queue', { prompt: 'remove me' })
  const item = { queueId: result.selected.queue[0].id }
  await follow(second, 'queuePause', item)
  const idle = await complete(second)
  const jobs = await Promise.all(['a', 'b', 'c', 'd'].map((name) => run(name)))
  await follow(idle, 'queueResume', item, 400)
  const still = await call(idle.id)
  assert.equal(still.selected.queuePaused, true)
  assert.deepEqual(still.selected.queue, result.selected.queue)
  const empty = await follow(still, 'dequeue', item)
  assert.equal(empty.selected.queuePaused, false)
  assert.deepEqual(empty.selected.queue, [])
  await Promise.all(jobs.map((job) => complete(job)))
})

test('steer claims a queued item once, keeps its images and refuses plans or a mismatched sandbox', async (t) => {
  const { project, run, follow, recorded, wait, complete } = fixture(t)
  const first = await run('first')
  await follow(first, 'queue', { prompt: 'plan', command: 'plan' })
  const queued = await follow(first, 'queue', { prompt: 'hint', images: [png] })
  const [plan, hint] = queued.selected.queue
  const item = { queueId: hint.id }
  await follow(first, 'queueSteer', { queueId: plan.id }, 400)
  await follow(first, 'queueSteer', { ...item, expectedWrite: true }, 400)
  writeFileSync(project + '/hold-' + first.turn, '')
  const pending = follow(first, 'queueSteer', { ...item, prompt: 'ignored' })
  await wait(first.id, (s) => s.selected.queue[1].steering)
  for (const action of ['queueSteer', 'queueEdit', 'dequeue'])
    await follow(first, action, { ...item, prompt: 'race' }, 400)
  writeFileSync(project + '/ack-' + first.turn, '')
  const accepted = await pending
  assert.deepEqual(accepted.selected.queue, [plan])
  assert.equal(accepted.messages.at(-1).text, 'hint')
  assert.equal(accepted.messages.at(-1).imageCount, 1)
  assert.deepEqual(recorded(first, 'steer').input, [
    { type: 'text', text: 'hint' },
    { type: 'image', url: png },
  ])
  await follow(first, 'queueSteer', item, 400)
  assert.equal(recorded(first, 'steer-count'), 1)
  const changed = await follow(first, 'access', { write: true })
  const extra = await follow(changed, 'queue', { prompt: 'requires write' })
  const next = { queueId: extra.selected.queue[0].id }
  await follow(extra, 'queueSteer', next, 400)
  await follow(extra, 'queuePause', next)
  const cancelled = await follow(extra, 'access', { write: false })
  assert.deepEqual(cancelled.selected.queue, [])
  assert.equal(cancelled.selected.queuePaused, false)
  await complete(first)
})

test('turn completion before a steer acknowledgement pauses instead of resending the same work', async (t) => {
  const { run, follow, wait, complete, project } = fixture(t)
  const first = await run('first')
  const queued = await follow(first, 'queue', { prompt: 'uncertain' })
  const item = { queueId: queued.selected.queue[0].id }
  writeFileSync(project + '/hold-' + first.turn, '')
  const pending = follow(first, 'queueSteer', item, 400)
  await wait(first.id, () => existsSync(project + '/steer-count-' + first.turn))
  const done = await complete(first)
  assert.match((await pending).error, /队列已暂停/)
  assert.equal(done.selected.queuePaused, true)
  assert.deepEqual(done.selected.queue, queued.selected.queue)
  assert.equal(done.messages.length, 1)
  await follow(done, 'dequeue', item)
})

test('manual turns preserve a paused queue on success and discard it on stop or failure', async (t) => {
  const { run, follow, wait, complete } = fixture(t)
  for (const status of ['stopped', 'failed']) {
    const first = await run('first')
    const queued = await follow(first, 'queue', { prompt: 'deferred' })
    const queueId = queued.selected.queue[0].id
    await follow(first, 'queuePause', { queueId })
    const paused = await complete(first)
    await follow(paused, 'queueSteer', { queueId }, 400)
    const manual = await run('manual', { id: first.id })
    assert.equal(manual.selected.queuePaused, true)
    const idle = await complete(manual)
    assert.deepEqual(idle.selected.queue, queued.selected.queue)
    assert.equal(idle.selected.queuePaused, true)
    const next = await run('another', { id: first.id })
    if (status === 'stopped') await follow(next, 'stop')
    else await complete(next, 'failed')
    const end = await wait(first.id, (s) => s.selected.status === status)
    assert.deepEqual(end.selected.queue, [])
    assert.equal(end.selected.queuePaused, false)
  }
})

test('Timeline failure keeps local progress and does not fail Codex or pollute the next run', async (t) => {
  const updates = []
  const ref = { sessionId: 'session-12345678', treeId: 'tree-12345678' }
  const { run, follow, complete, wait } = fixture(t, {
    hasTimeline: () => true,
    async syncTimeline(update) {
      updates.push(update)
      if (updates.length === 1) throw Error('disabled')
      return ref
    },
  })
  const first = await run('first')
  const done = await complete(first)
  assert.equal(done.selected.status, 'done')
  assert.equal(done.selected.timeline, null)
  assert.equal(done.selected.plan.plan[0].status, 'inProgress')
  const next = await follow(done, 'run', { prompt: 'second' })
  const linked = await wait(next.id, (s) => !!s.selected.timeline)
  assert.deepEqual(linked.selected.timeline, ref)
  await follow(linked, 'stop')
  const stopped = await wait(next.id, (s) => s.selected.status === 'stopped')
  assert.deepEqual(stopped.selected.timeline, ref)
  assert.deepEqual(
    updates.map(({ current, interrupted }) => [current, interrupted]),
    [
      [false, false],
      [false, false],
      [true, true],
    ],
  )
  assert.deepEqual(updates[2].previous, ref)
})
