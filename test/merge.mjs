import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs'
import { fixture } from './helpers/app-server.mjs'
import { createService } from '../lib/index.js'

import { workspaceFingerprint } from '../lib/merge.js'

async function setup(t) {
  const { cwd: home } = fixture(t)
  const project = home + '/repo'
  const prev = process.env.HOME
  process.env.HOME = home
  t.after(() => {
    process.env.HOME = prev
  })
  mkdirSync(project)
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: project,
      encoding: 'utf8',
      env: {
        HOME: home,
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: '1',
      },
    }).trim()
  git('init', '-q', '-b', 'main')
  const write = (base, file, text) => writeFileSync(base + '/' + file, text)
  for (const file of ['foo.txt', 'bar.txt', 'old.txt', 'unchanged.txt'])
    write(project, file, file + '\n')
  git('add', '.')
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-qm',
    'initial',
  )
  const base = git('rev-parse', 'HEAD')
  const config = {
    historyFile: home + '/sessions.json',
    projects: [project],
    executable: process.execPath,
  }
  let service = createService(config)
  t.after(() => service.dispose())
  const turnId = 'plan-12345'
  const id = 'test-parent'
  async function call(action, extra = {}, code = 200) {
    const response = await service.fetch(
      new Request('http://localhost/api/codex?id=' + id, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project, turnId, id, action, ...extra }),
      }),
    )
    const data = await response.json()
    assert.equal(
      response.status,
      code,
      data.error || JSON.stringify(data).slice(0, 512),
    )
    return data
  }
  const create = async () =>
    (await call('worktree', { id: '', write: true, confirm: true })).path
  const a = await create(),
    b = await create()
  const parent = {
    id,
    project,
    thread: 'test-thread',
    title: 'Parent',
    write: true,
    status: 'done',
    parallelTurn: turnId,
    parallelBase: { head: base, branch: 'main' },
  }
  const children = [a, b].map((project, i) => ({
    id: 'child-task' + i,
    thread: 'child-thread' + i,
    title: 'Child ' + i,
    write: true,
    status: 'done',
    project,
    parentId: id,
    parentThread: parent.thread,
    relation: 'parallel',
    parentTurnId: turnId,
    parallelScope: 'area ' + i,
    handoff: {
      id: 'handoff-' + i,
      status: 'passed',
      turnId,
      sessionId: 'dsh-' + i,
    },
  }))
  function restart() {
    service.dispose()
    writeFileSync(config.historyFile, JSON.stringify([parent, ...children]))
    service = createService(config)
  }
  restart()
  async function accept() {
    for (const child of children)
      child.handoff.verifiedDiff = await workspaceFingerprint({
        cwd: child.project,
      })
    restart()
  }
  const preview = async () => (await call('parallelPreview')).lanes
  const merge = (selection, code = 200, extra = {}) =>
    call(
      'parallelMerge',
      {
        confirm: true,
        expectedWrite: true,
        selection,
        ...extra,
      },
      code,
    )
  function reopen() {
    service.dispose()
    const stored = readFileSync(config.historyFile, 'utf8')
    service = createService(config)
    return stored
  }
  return {
    a,
    b,
    project,
    git,
    call,
    write,
    parent,
    children,
    preview,
    merge,
    restart,
    accept,
    reopen,
  }
}

test('restart recovers only merge digests, masks hidden files and rejects changed receipts', async (t) => {
  const { a, b, project, write, call, accept, preview, merge, reopen, parent } =
    await setup(t)
  write(a, 'foo.txt', 'first-version\n')
  write(a, '.env', 'SHOULD_NOT_SHOW=1\n')
  write(b, 'bar.txt', 'password = "not-shown"\n')
  write(b, 'other.txt', 'another\n')
  parent.group = {
    turnId: parent.parallelTurn,
    budget: 5000,
    total: 300,
    usage: 'do-not-save',
  }
  await accept()
  const lanes = await preview()
  assert.deepEqual(
    lanes.map((l) => [l.hidden, l.files.length]),
    [
      [true, 1],
      [true, 1],
    ],
  )
  assert.doesNotMatch(JSON.stringify(lanes), /SHOULD_NOT_SHOW|not-shown/)
  const key = lanes[0].files[0].key
  await merge([key])
  const stored = reopen()
  assert.doesNotMatch(stored, /foo\.txt|first-version|do-not-save/)
  assert.equal(
    JSON.parse(stored).find((s) => s.id === parent.id).group.total,
    300,
  )
  const first = await call('parallelPreview')
  assert.equal(first.integrated, 1)
  assert.equal(first.lanes[0].files[0].applied, true)
  assert.match(first.token, /^[a-f0-9]{64}$/)
  await merge([lanes[1].files[0].key])
  const second = await call('parallelPreview')
  assert.equal(second.integrated, 2)
  assert.notEqual(first.token, second.token)
  const verify = (token) =>
    call('parallelVerify', { token, confirm: true, expectedWrite: true }, 400)
  assert.match((await verify(first.token)).error, /请刷新/)
  write(project, 'oversize.txt', 'x'.repeat(300001))
  assert.equal((await call('parallelPreview')).token, undefined)
  assert.match((await verify(second.token)).error, /请刷新/)
  write(project, 'oversize.txt', 'unrelated edit\n')
  assert.equal((await call('parallelPreview')).token, second.token)
  write(project, 'foo.txt', 'modified manually\n')
  const modified = await call('parallelPreview')
  assert.equal(modified.token, undefined)
  assert.equal(modified.lanes[0].files[0].applied, undefined)
  assert.match((await verify(second.token)).error, /请刷新/)
  assert.equal(
    readFileSync(project + '/foo.txt', 'utf8'),
    'modified manually\n',
  )
})

test('a file and a directory occupying the same path must be treated as competing versions', async (t) => {
  const { a, b, project, write, accept, preview, merge } = await setup(t)
  write(a, 'module', 'file\n')
  mkdirSync(b + '/module')
  write(b, 'module/index.js', 'source\n')
  await accept()
  const files = (await preview()).flatMap((l) => l.files)
  assert.equal(files.length, 2)
  assert.ok(files.every((file) => file.overlap))
  await merge(
    files.map((file) => file.key),
    400,
  )
  assert.equal(existsSync(project + '/module'), false)
  await merge([files[1].key])
  assert.equal(readFileSync(project + '/module/index.js', 'utf8'), 'source\n')
})

test('choose versions across worktrees without touching unrelated edits, index or sources', async (t) => {
  const { a, b, project, git, write, preview, merge, accept } = await setup(t)
  write(a, 'foo.txt', 'A\n')
  write(b, 'foo.txt', 'B\n')
  write(a, 'bar.txt', 'later\n')
  write(b, '测试 源.txt', '中文\n')
  mkdirSync(a + '/nested')
  write(a, 'nested/file.txt', 'new')
  write(project, 'unchanged.txt', 'staged\n')
  git('add', 'unchanged.txt')
  const index = git('write-tree')
  await accept()
  const [first, second] = await preview()
  assert.deepEqual([first.reason, second.reason], [undefined, undefined])
  assert.equal(first.files.length, 3)
  assert.equal(second.files.length, 2)
  const pick = (lane, name) => lane.files.find((f) => f.path === name)
  assert.ok(pick(first, 'foo.txt').overlap && pick(second, 'foo.txt').overlap)
  assert.ok(!pick(first, 'bar.txt').overlap)
  await merge([pick(first, 'foo.txt').key, pick(second, 'foo.txt').key], 400)
  assert.equal(readFileSync(project + '/foo.txt', 'utf8'), 'foo.txt\n')
  const selection = [
    pick(first, 'foo.txt').key,
    pick(first, 'nested/file.txt').key,
    pick(second, '测试 源.txt').key,
  ]
  const result = await merge(selection)
  assert.deepEqual(result.files.sort(), [
    'foo.txt',
    'nested/file.txt',
    '测试 源.txt',
  ])
  assert.equal(readFileSync(project + '/foo.txt', 'utf8'), 'A\n')
  assert.equal(readFileSync(project + '/bar.txt', 'utf8'), 'bar.txt\n')
  assert.equal(readFileSync(project + '/测试 源.txt', 'utf8'), '中文\n')
  assert.equal(readFileSync(project + '/nested/file.txt', 'utf8'), 'new')
  assert.equal(readFileSync(b + '/foo.txt', 'utf8'), 'B\n')
  assert.equal(git('write-tree'), index)
  await merge(selection, 400)
})

test('recompute selected diffs and refuse stale, dirty or unconfirmed batches without partial writes', async (t) => {
  const { a, b, project, git, write, preview, merge, parent, restart, accept } =
    await setup(t)
  write(a, 'foo.txt', 'A\n')
  write(b, 'bar.txt', 'B\n')
  await accept()
  const keys = (await preview()).flatMap((l) => l.files.map((f) => f.key))
  assert.equal(keys.length, 2)
  await merge(keys, 400, { confirm: false })
  await merge(keys, 400, { expectedWrite: 'full' })
  await merge(keys, 400, { turnId: 'fake-turn' })
  await merge([keys[0], keys[0]], 400)
  await merge(['fake'], 400, { patch: 'anything', target: '../outside' })
  write(a, 'foo.txt', 'changed')
  const altered = (await preview())[0]
  assert.equal(altered.reason, 'changed')
  await merge([altered.files[0].key], 400)
  await merge(keys, 400)
  write(a, 'foo.txt', 'A\n')
  write(project, 'bar.txt', 'staged\n')
  git('add', 'bar.txt')
  write(project, 'bar.txt', 'bar.txt\n')
  assert.equal((await preview())[1].files[0].reason, 'dirty')
  await merge(keys, 400)
  git('restore', '--staged', 'bar.txt')
  git('update-index', '--assume-unchanged', 'bar.txt')
  await merge(keys, 400)
  git('update-index', '--no-assume-unchanged', 'bar.txt')
  parent.write = false
  restart()
  await merge(keys, 400, { expectedWrite: false })
  assert.equal(readFileSync(project + '/foo.txt', 'utf8'), 'foo.txt\n')
  assert.equal(readFileSync(project + '/bar.txt', 'utf8'), 'bar.txt\n')
})

test('refuse unverified, binary, symlink and switched worktrees, and changed parent branches', async (t) => {
  const {
    a,
    b,
    project,
    git,
    call,
    write,
    preview,
    merge,
    children,
    restart,
    accept,
  } = await setup(t)
  write(a, 'ready.txt', 'ready\n')
  write(b, 'bin.dat', Buffer.from([0, 1, 2, 3]))
  symlinkSync('foo.txt', b + '/link')
  write(b, 'text.txt', 'ok\n')
  await accept()
  const [first, second] = await preview()
  const key = first.files[0].key
  assert.equal(second.reason, 'truncated')
  await merge([key], 400, { project: a })
  children[0].handoff.status = 'blocked'
  restart()
  assert.equal((await preview())[0].reason, 'unverified')
  await merge([key], 400)
  git('-C', a, 'switch', '-qc', 'different')
  assert.equal((await preview())[0].reason, 'unavailable')
  git('switch', '-qc', 'also-different')
  await call('parallelPreview', {}, 400)
  assert.ok(!existsSync(project + '/ready.txt'))
})
