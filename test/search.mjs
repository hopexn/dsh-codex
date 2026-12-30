import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { fixture, localProvider } from './helpers/app-server.mjs'
import { openServer } from '../lib/app-server.js'
import { olderTurns } from '../lib/history.js'
import { createService } from '../lib/index.js'
import { searchHistory } from '../lib/search.js'

function searchFixture(t) {
  const opts = fixture(
    t,
    `
    const cwd = process.cwd()
    const thread = { id: 'thread-one', cwd, name: 'CLI 标题', updatedAt: 12, path: 'PRIVATE' }
    const other = { ...thread, id: 'thread-private', cwd: '/other', name: 'PRIVATE' }
    const cli = { ...thread, id: 'thread-cli' }
    const unsupported = () => send({id,error:{message:'unsupported PRIVATE'}})
    if (process.env.UNSUPPORTED) return unsupported()
    if (method === 'thread/list' || method === 'thread/search') {
      assert.equal(params.currentAccountOnly, true)
      assert.equal(params.archived, false)
      assert.deepEqual(params.sourceKinds,['cli','exec','appServer','vscode'])
    }
    if (method === 'thread/list') {
      assert.deepEqual(params.includedThreadIds, [thread.id])
      assert.equal(params.cwd, cwd)
      return reply({data: process.env.HIDDEN ? [other] : [thread]})
    }
    if (method === 'thread/search') {
      assert.equal(params.searchTerm, '青松')
      if (!params.cursor) return reply({
        data: [other, {...thread,id:'ephemeral',ephemeral:true},
          {...thread,id:'thread-sub',parentThreadId:'parent'},
          {...thread,id:'attached',attachedToThreadId: 'parent'}]
          .map(thread=>({thread,snippet:'PRIVATE'})),
        nextCursor: 'only-title',
      })
      if (params.cursor === 'only-title') return reply({
        data: [{thread:{...thread,id:'title-only'},snippet:'PRIVATE'}],
        nextCursor: 'mixed',
      })
      if (params.cursor === 'mixed') return reply({
        data: [thread,cli,cli,other].map(thread=>({thread,snippet:'PRIVATE'})),
        nextCursor: 'PRIVATE|thread-private',
      })
      assert.equal(params.cursor, 'PRIVATE|thread-private')
      return reply({data:[]})
    }
    if (method === 'thread/searchOccurrences') {
      assert.equal(params.searchTerm, '青松')
      if(params.threadId==='title-only')return reply({data:[]})
      assert.ok([thread.id, cli.id].includes(params.threadId))
      const hit = { turnId:'turn1', itemId:'prompt', turnCursor:'turn-one',
        snippet:'🍃 青松',snippetMatchRange:{start:3,end:5},private:'PRIVATE' }
      if (params.limit===1) return reply({data:[hit]})
      assert.equal(params.limit,30)
      if(params.cursor) {
        assert.equal(params.cursor,'PRIVATE|more')
        return reply({data:[{...hit,turnId:'turn2',turnCursor:'turn-two'}]})
      }
      const snippet='xx💎'+'x'.repeat(119)+'青松'+'y'.repeat(119)+'💎xx'
      return reply({data:[hit,{...hit,itemId:'answer',snippet,
        snippetMatchRange:{start:123,end:125}}],nextCursor:'PRIVATE|more'})
    }
    if (method === 'thread/turns/list') {
      assert.equal(params.limit,1)
      assert.equal(params.sortDirection,'desc')
      assert.equal(params.itemsView,'full')
      assert.equal(params.cursor,'turn-one')
      assert.equal(params.threadId,thread.id)
      return reply({data:[{id:'turn1',status:'completed',items:[
        {type:'userMessage',id:'prompt',content:[{type:'text',text:'🍃 青松'}]},
        {type:'agentMessage',id:'answer',text:'已检查青松'},
      ]}]})
    }
    unsupported()
  `,
  )
  const s = {
    id: 'session1',
    project: opts.cwd,
    thread: 'thread-one',
    title: '自定义标题',
    messages: [{ text: '实时内容' }],
    revision: 42,
  }
  const sessions = new Map([[s.id, s]])
  return {
    opts,
    s,
    sessions,
    search: (params) =>
      searchHistory(opts, sessions, { query: ' 青松 ', ...params }),
  }
}

test('project search only returns visible message hits in this workspace and masks cross-project cursors', async (t) => {
  const { search, s, sessions } = searchFixture(t)
  const allProjects = [s.project, '/another-allowed']
  const across = await search({ allProjects })
  assert.deepEqual(
    across.hits.map((hit) => hit.project),
    [s.project, s.project],
  )
  await assert.rejects(search({ cursor: across.nextCursor }), /重新搜索/)
  await assert.rejects(
    search({ allProjects: [s.project], cursor: across.nextCursor }),
    /重新搜索/,
  )
  await assert.rejects(search({ allProjects, id: s.id }), /项目/)
  const original = structuredClone(sessions)
  const page = await search()
  assert.ok(page.nextCursor)
  assert.doesNotMatch(JSON.stringify(page), /PRIVATE|thread-private/)
  assert.deepEqual(
    page.hits.map((hit) => [hit.id, hit.threadId, hit.title, hit.updatedAt]),
    [
      [s.id, s.thread, s.title, 12000],
      [null, 'thread-cli', 'CLI 标题', 12000],
    ],
  )
  assert.deepEqual(await search({ cursor: page.nextCursor }), {
    hits: [],
    nextCursor: null,
  })
  await assert.rejects(
    search({ id: s.id, cursor: page.nextCursor }),
    /重新搜索/,
  )
  await assert.rejects(
    search({ query: '另一个查询', cursor: page.nextCursor }),
    /重新搜索/,
  )
  assert.deepEqual(sessions, original)
})

test('single-thread searches preserve Unicode highlights and jump to just the matching turn', async (t) => {
  const { opts, s, search } = searchFixture(t)
  const original = structuredClone(s)
  const page = await search({ id: s.id })
  assert.deepEqual(
    page.hits.map((item) => item.itemId),
    ['prompt', 'answer'],
  )
  for (const hit of page.hits) {
    assert.equal(hit.snippet.slice(hit.start, hit.end), '青松')
    assert.equal(hit.snippet.isWellFormed(), true)
  }
  assert.equal(
    page.hits[1].snippet,
    '💎' + 'x'.repeat(119) + '青松' + 'y'.repeat(119) + '💎',
  )
  assert.doesNotMatch(JSON.stringify(page), /PRIVATE/)
  const more = await search({ id: s.id, cursor: page.nextCursor })
  assert.equal(more.hits[0].turnId, 'turn2')
  assert.equal(more.nextCursor, null)
  const { turnCursor, turnId } = page.hits[0]
  const exact = await olderTurns(opts, s, turnCursor, { turnId })
  assert.deepEqual(
    exact.messages.map((m) => [m.turnId, m.text]),
    [
      ['turn1', '🍃 青松'],
      ['turn1', '已检查青松'],
    ],
  )
  await assert.rejects(
    olderTurns(opts, s, turnCursor, { turnId: 'different' }),
    /重新搜索/,
  )
  assert.deepEqual(s, original)
})

test('search rejects invalid scope, cursor and input and rechecks account visibility on jumps', async (t) => {
  const { opts, s, search } = searchFixture(t)
  await assert.rejects(search({ id: 'unknown' }), /项目/)
  for (const query of ['', '  ', '\0', 'a'.repeat(257), ['invalid']])
    await assert.rejects(search({ query }), /256/)
  await assert.rejects(search({ cursor: {} }), /分页/)
  await assert.rejects(search({ cursor: 'forged' }), /重新搜索/)
  opts.env.HIDDEN = '1'
  assert.deepEqual(await search({ id: s.id }), { hits: [], nextCursor: null })
  await assert.rejects(
    olderTurns(opts, s, 'turn-one', { turnId: 'turn1' }),
    /重新搜索/,
  )
  opts.env.UNSUPPORTED = '1'
  await assert.rejects(search(), (error) => {
    assert.match(error.message, /升级/)
    assert.doesNotMatch(error.message, /PRIVATE/)
    return true
  })
  s.project = '/elsewhere'
  await assert.rejects(search({ id: s.id }), /项目/)
})

test(
  'cancelling search terminates a pending CLI read',
  { timeout: 4000 },
  async (t) => {
    const opts = fixture(t, "assert.equal(method, 'thread/search')")
    const control = new AbortController()
    const search = () =>
      searchHistory(opts, new Map(), {
        query: '青松',
        signal: control.signal,
      })
    const pending = search()
    control.abort()
    await assert.rejects(pending, /取消搜索/)
    await assert.rejects(search(), /取消搜索/)
  },
)

test(
  'real CLI searches local user and assistant messages in separate workspaces without running more turns',
  { skip: !process.env.TEST_CODEX, timeout: 20000 },
  async (t) => {
    const { opts, requests } = await localProvider(t, (n) => {
      if (n === 1) return '🍃 发现紫藤样本'
      if (n === 33) return '其他项目的紫藤样本'
      return '继续回复 ' + n
    })
    let completed
    const server = openServer({
      ...opts,
      onEvent(method, params) {
        if (method === 'turn/completed') completed.resolve(params.turn)
      },
    })
    t.after(() => server.close())
    async function run(cwd, text, threadId) {
      if (!threadId)
        threadId = (
          await server.call('thread/start', {
            cwd,
            sandbox: 'read-only',
            approvalPolicy: 'never',
          })
        ).thread.id
      completed = Promise.withResolvers()
      await server.call('turn/start', {
        threadId,
        input: [{ type: 'text', text }],
      })
      const turn = await completed.promise
      assert.equal(turn.status, 'completed')
      return { threadId, turnId: turn.id }
    }
    const first = await run(opts.cwd, '🌿 检查青松样本')
    // The original turn must fall outside the initial 30-turn import window.
    for (let n = 2; n <= 32; n++)
      await run(opts.cwd, '第 ' + n + ' 轮', first.threadId)
    const other = opts.cwd + '/other'
    mkdirSync(other)
    const foreign = await run(other, '另一项目的青松样本')
    await server.close()
    const previous = process.env
    process.env = opts.env
    t.after(() => {
      process.env = previous
    })
    const service = createService({
      executable: opts.executable,
      projects: [opts.cwd, other],
    })
    t.after(() => service.dispose())
    async function request(body, status = 200) {
      const response = await service.fetch(
        new Request('http://localhost/api/codex', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ project: opts.cwd, ...body }),
        }),
      )
      const data = await response.json()
      assert.equal(response.status, status, data.error)
      return data
    }
    const { hits } = await request({ action: 'search', query: '紫藤样本' })
    assert.equal(hits.length, 1)
    assert.equal(hits[0].id, null)
    assert.ok(hits[0].importId)
    assert.equal(hits[0].threadId, undefined)
    assert.equal(hits[0].turnId, first.turnId)
    assert.ok(!JSON.stringify(hits).includes(foreign.threadId))
    await request(
      { action: 'import', id: hits[0].importId, project: other },
      400,
    )
    const imported = await request({ action: 'import', id: hits[0].importId })
    assert.ok(imported.id)
    assert.equal(imported.list[0].write, false)
    assert.equal(imported.list[0].threadId, first.threadId)
    assert.equal(imported.messages.at(-1).text, '继续回复 32')
    assert.ok(!imported.messages.some((m) => m.turnId === first.turnId))
    await request(
      { action: 'search', id: imported.id, project: other, query: '青松' },
      400,
    )
    for (const query of ['青松样本', '紫藤样本']) {
      for (const id of [imported.id, undefined]) {
        const { hits } = await request({ action: 'search', query, id })
        assert.equal(hits.length, 1)
        const hit = hits[0]
        assert.equal(hit.id, imported.id)
        assert.equal(hit.importId, undefined)
        assert.equal(hit.snippet.slice(hit.start, hit.end), query)
        assert.equal(hit.turnId, first.turnId)
        const { messages } = await request({
          action: 'locate',
          id: imported.id,
          cursor: hit.turnCursor,
          turnId: hit.turnId,
        })
        assert.deepEqual(
          messages.map((m) => m.text),
          ['🌿 检查青松样本', '🍃 发现紫藤样本'],
        )
      }
    }
    const across = await request({
      action: 'search',
      query: '紫藤样本',
      allProjects: true,
    })
    assert.equal(across.hits.length, 2)
    assert.equal(
      across.hits.find((hit) => hit.project === opts.cwd).id,
      imported.id,
    )
    const match = across.hits.find((hit) => hit.project === other)
    assert.equal(match.turnId, foreign.turnId)
    const remote = await request({
      action: 'import',
      id: match.importId,
      project: other,
    })
    const located = await request({
      action: 'locate',
      project: other,
      id: remote.id,
      cursor: match.turnCursor,
      turnId: match.turnId,
    })
    assert.equal(located.messages.at(-1).text, '其他项目的紫藤样本')
    // Returning to a branch source after restarting has no search cursor.
    const origin = await request({
      action: 'locate',
      id: imported.id,
      turnId: first.turnId,
    })
    assert.deepEqual(
      origin.messages.map((m) => m.text),
      ['🌿 检查青松样本', '🍃 发现紫藤样本'],
    )
    const search = { action: 'search', query: '继续回复', id: imported.id }
    const page = await request(search)
    assert.equal(page.hits.length, 30)
    assert.ok(page.nextCursor)
    const rest = await request({ ...search, cursor: page.nextCursor })
    assert.equal(rest.hits.length, 1)
    assert.equal(rest.hits[0].snippet, '继续回复 32')
    assert.equal(rest.nextCursor, null)
    assert.equal(requests.length, 33)
  },
)
