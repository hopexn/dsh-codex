import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { writeFileSync, readFileSync } from 'node:fs'
import { openServer } from '../lib/app-server.js'
import { createService } from '../lib/index.js'
import { localProvider } from './helpers/app-server.mjs'

test(
  'real CLI archive blocks stale handles, explicit restore is separate from opening, and deletion survives restart',
  { skip: !process.env.TEST_CODEX, timeout: 25000 },
  async (t) => {
    const { opts } = await localProvider(t, () => 'private answer')
    const previous = process.env
    process.env = opts.env
    const project = opts.cwd
    const index = project + '/index.json'
    let service
    function restart(historyFile = index) {
      service?.dispose()
      service = createService({
        executable: opts.executable,
        projects: [project],
        historyFile,
      })
    }
    t.after(() => {
      service.dispose()
      process.env = previous
    })
    restart()
    async function call(body, status = 200, suffix = '') {
      const response = await service.fetch(
        new Request(
          'http://localhost/api/codex' + suffix,
          body && {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ project, ...body }),
          },
        ),
      )
      const result = await response.json()
      assert.equal(response.status, status, result.error)
      return result
    }
    const history = async (archived = false, autoTitles = false) =>
      (
        await call(
          null,
          200,
          '/history?project=' +
            encodeURIComponent(project) +
            '&archived=' +
            Number(archived) +
            (autoTitles ? '&autoTitles=1' : ''),
        )
      ).threads
    // A first turn may fail before a rollout is persisted.
    const server = openServer(opts)
    let orphan
    try {
      orphan = (
        await server.call('thread/start', {
          cwd: project,
          sandbox: 'read-only',
          approvalPolicy: 'never',
        })
      ).thread.id
    } finally {
      await server.close()
    }
    writeFileSync(
      index,
      JSON.stringify([
        {
          id: 'failed-start',
          thread: orphan,
          project,
          status: 'failed',
          title: 'no first turn',
        },
      ]),
    )
    restart()
    const cleared = await call({
      action: 'delete',
      id: 'failed-start',
      confirm: true,
    })
    assert.equal(cleared.panelOnly, true)
    assert.deepEqual(JSON.parse(readFileSync(index, 'utf8')), [])
    const { id } = await call({ action: 'run', prompt: 'private prompt' })
    await call({ action: 'delete', id, confirm: true }, 400)
    let snapshot
    for (let i = 0; i < 100; i++) {
      snapshot = await call(null, 200, '?id=' + id)
      if (!snapshot.busy) break
      await delay(70)
    }
    assert.equal(snapshot.list[0].status, 'done')
    await call({ action: 'delete', id }, 400)
    await call({ action: 'archive', id }, 400)
    restart(project + '/second.json')
    const [a] = await history()
    const [b] = await history()
    const [ref] = (await call({ action: 'referenceHistory' })).threads
    const archived = await call({ action: 'archive', id: a.id, confirm: true })
    assert.deepEqual(archived.list, [])
    assert.equal(archived.undoArchive, undefined)
    await call({ action: 'import', id: b.id }, 400)
    await call({ action: 'referenceMessages', id: ref.id }, 400)
    assert.deepEqual(await history(), [])
    // Simulate an old panel index whose session was archived elsewhere.
    restart()
    const oldPanel = await call(null, 200, '?id=' + id)
    assert.deepEqual(oldPanel.list, [])
    assert.deepEqual(oldPanel.messages, [])
    const [entry] = await history(true)
    assert.deepEqual((await call()).list, [])
    assert.ok(entry)
    assert.doesNotMatch(JSON.stringify(entry), /private/)
    const [automatic] = await history(true, true)
    assert.equal(automatic.title, 'private prompt')
    assert.doesNotMatch(JSON.stringify(automatic), /private answer|preview/)
    for (const action of [
      'import',
      'delete',
      'archive',
      'access',
      'pin',
      'fork',
      'run',
    ])
      await call(
        { action, id: entry.id, restore: true, confirm: true, prompt: 'test' },
        400,
      )
    await call({ action: 'unarchive', id: entry.id }, 400)
    const restored = await call({
      action: 'unarchive',
      id: entry.id,
      confirm: true,
    })
    assert.deepEqual(restored.messages, [])
    assert.equal(restored.list[0].write, false)
    assert.equal(restored.list[0].title, automatic.title)
    const quick = await call({
      action: 'archive',
      id: restored.list[0].id,
      confirm: true,
      undo: true,
    })
    assert.equal(quick.list.length, 0)
    assert.ok(quick.undoArchive)
    assert.notEqual(quick.undoArchive, restored.list[0].id)
    const undo = { action: 'unarchive', id: quick.undoArchive, confirm: true }
    await call({ ...undo, project: '/' }, 400)
    await call({ ...undo, action: 'import' }, 400)
    const undone = await call(undo)
    assert.deepEqual(undone.messages, [])
    assert.equal(undone.list[0].write, false)
    await call(undo, 400)
    const key = undone.list[0].id
    assert.equal(
      (await call(null, 200, '?id=' + key)).messages.at(-1).text,
      'private answer',
    )
    await call({ action: 'delete', id: key, confirm: true, project: '/' }, 400)
    await call(
      { action: 'delete', id: key, confirm: true, localOnly: true },
      400,
    )
    const removed = await call({ action: 'delete', id: key, confirm: true })
    assert.deepEqual(removed.list, [])
    assert.deepEqual((await call(null, 200, '?id=' + key)).messages, [])
    restart()
    assert.deepEqual((await call()).list, [])
    assert.deepEqual(await history(), [])
    assert.deepEqual(await history(true), [])
  },
)
