import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, localProvider } from './helpers/app-server.mjs'
import { restore, historyImage, olderTurns } from '../lib/history.js'
import { turnRecorder } from '../lib/transcript.js'
import { runTurn } from '../lib/app-server.js'
import { cliFeatures } from '../lib/cli-update.js'

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
const url = 'data:image/png;base64,' + png
const turnId = 'turn-example'
const itemId = 'input-test'

test('only current inline and generated images leave coordinates, never bytes or paths', () => {
  const s = { messages: [], commandCount: 0 }
  const record = turnRecorder(s, true)
  const complete = (item) => record('item/completed', { turnId, item })
  complete({
    type: 'userMessage',
    id: itemId,
    content: [
      { type: 'text', text: 'description' },
      { type: 'localImage', path: '/tmp/private.png' },
      { type: 'image', url: 'https://example.invalid/private.png' },
      { type: 'image', url },
      {
        type: 'image',
        imageRef: { turnId, itemId, index: 4, sourceKey: 'protected' },
      },
      { type: 'image', imageRef: { turnId: 'other', itemId, index: 5 } },
      { type: 'image', imageRef: { turnId, itemId: 'other', index: 6 } },
    ],
  })
  complete({
    type: 'imageGeneration',
    id: 'generated',
    result: png,
    status: 'completed',
  })
  complete({
    type: 'imageGeneration',
    id: 'failed',
    result: png,
    status: 'failed',
  })
  const [question, generated, failed] = s.messages
  assert.equal(question.imageCount, 6)
  assert.equal(question.text, 'description')
  assert.deepEqual(question.imageRefs, [
    { itemId, index: 3 },
    { itemId, index: 4 },
  ])
  assert.deepEqual(generated.imageRefs, [
    { itemId: 'generated', index: 0, generated: true },
  ])
  assert.equal(failed.imageRefs, undefined)
  assert.doesNotMatch(
    JSON.stringify(s),
    /private|protected|example.invalid|iVBOR/,
  )
})

test('image reads recheck project, archive, item coordinates, source binding and image payload', async (t) => {
  const options = fixture(
    t,
    `
    const thread={cwd:process.cwd(),id:'thread-test'}
    const itemId='input-test',turnId='turn-example'
    if(method==='thread/list') {
      assert.equal(params.currentAccountOnly,true)
      assert.equal(params.archived,false)
      assert.deepEqual(params.includedThreadIds,[thread.id])
      assert.equal(params.cwd,thread.cwd)
      return reply({data:process.env.ARCHIVED?[]:[thread]})
    }
    if(method==='thread/turns/list') {
      assert.equal(params.deferImages,true)
      return reply({data:[{id:turnId,status:'completed',items:[
        {type:'userMessage',id:itemId,content:[{type:'text',text:'ask'},
          {type:'image',imageRef:{itemId,index:1,turnId,sourceKey:'from-cli'}}]},
        {type:'imageGeneration',id:'generation',status:'completed'},
      ]}]})
    }
    assert.equal(method,'thread/images/read')
    assert.equal(params.threadId,thread.id)
    assert.equal(params.turnId,turnId)
    if(params.itemId==='generation') {
      assert.equal(params.index,0)
      return reply({result:'${png}'})
    }
    assert.equal(params.itemId,itemId)
    assert.equal(params.index,1)
    assert.equal(params.sourceKey,'from-cli')
    reply({url:process.env.UNSAFE || '${url}'})
  `,
  )
  const session = { thread: 'thread-test', project: options.cwd, messages: [] }
  const { messages } = await olderTurns(options, session, 'before')
  assert.doesNotMatch(JSON.stringify(messages), /from-cli|iVBOR/)
  const read = (extra = {}, signal) =>
    historyImage(
      options,
      session,
      { turnId, itemId, index: 1, ...extra },
      signal,
    )
  for (const input of [
    { turnId: 'other' },
    { index: 0 },
    { index: '1' },
    { itemId: 'unknown' },
  ])
    await assert.rejects(read(input), /未找到/)
  await assert.rejects(read({}, AbortSignal.abort()), /未找到/)
  assert.deepEqual(await read({ sourceKey: 'untrusted' }), { url })
  assert.deepEqual(await read({ itemId: 'generation', index: 0 }), { url })
  options.env.ARCHIVED = '1'
  await assert.rejects(read(), /无法读取/)
  delete options.env.ARCHIVED
  for (const payload of [
    'file:///tmp/private',
    'https://example.invalid/image',
    'data:image/png;base64,AAAA',
  ]) {
    options.env.UNSAFE = payload
    await assert.rejects(read(), /无法读取/)
  }
  session.project = '/elsewhere'
  await assert.rejects(read(), /未找到/)
})

test(
  'real CLI history restores mixed text and image coordinates without another model call',
  {
    skip: !process.env.TEST_CODEX,
    timeout: 30000,
  },
  async (t) => {
    const { opts, requests } = await localProvider(t, () => 'received')
    const { historyImages } = await cliFeatures(opts.executable, opts.env)
    const session = { project: opts.cwd }
    const job = runTurn({
      ...opts,
      prompt: 'test',
      images: [url, url],
      onEvent(method, params) {
        if (method === 'dsh/thread') session.thread = params.threadId
      },
    })
    t.after(() => job.stop())
    assert.equal((await job.done).status, 'done')
    await restore(opts, session)
    const message = session.messages.find((m) => m.kind === '你')
    assert.equal(message.imageCount, 2)
    assert.equal(message.imageRefs.length, 2)
    assert.doesNotMatch(JSON.stringify(session.messages), /iVBOR|data:image/)
    for (const ref of message.imageRefs) {
      const read = historyImage(opts, session, {
        turnId: message.turnId,
        ...ref,
      })
      if (historyImages) assert.deepEqual(await read, { url })
      else await assert.rejects(read, /不支持按需读取历史图片/)
    }
    assert.equal(requests.length, 1)
  },
)
