import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { delimiter, dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture } from './helpers/app-server.mjs'
import { createService } from '../lib/index.js'

const rpc = `
  const threadId = 'thread-tree', turnId = 'turn-tree'
  if (method === 'thread/start')
    return reply({thread:{id:threadId},cwd:params.cwd,sandbox:{type:'readOnly'},approvalPolicy:'never'})
  if (method === 'turn/start') {
    const turn = {id:turnId,status:'inProgress'}
    reply({turn})
    send({method:'turn/started',params:{threadId,turn}})
    return send({id:700,method:'item/tool/requestUserInput',
      params:{threadId,turnId,questions:[{id:'q',question:'test'}]}})
  }
  if (id === 700 && result)
    return send({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}})
  send({id,error:{message:'unexpected method'}})
`

function setup(t) {
  const { cwd: home, executable } = fixture(t, rpc)
  const previous = process.env.HOME
  process.env.HOME = home
  t.after(() => {
    if (previous === undefined) delete process.env.HOME
    else process.env.HOME = previous
  })
  const project = home + '/project with spaces'
  const projects = [project]
  mkdirSync(project)
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: project,
      env: { HOME: home, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' },
      encoding: 'utf8',
    }).trim()
  git('init', '-q')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  writeFileSync(project + '/file.txt', 'before\n')
  writeFileSync(project + '/.gitignore', '*.ignored\n')
  git('add', '.')
  git('commit', '-qm', 'initial')
  const head = git('rev-parse', 'HEAD')
  const config = { historyFile: home + '/sessions.json', projects, executable }
  let service = createService(config)
  t.after(() => service.dispose())
  function restart() {
    service.dispose()
    service = createService(config)
  }
  async function call(action, extra = {}, status = 200) {
    const response = await service.fetch(
      new Request(
        'http://localhost/api/codex?id=' + (extra.id || ''),
        action && {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project, action, ...extra }),
        },
      ),
    )
    const data = await response.json()
    assert.equal(response.status, status, data.error)
    return data
  }
  const create = async () =>
    (await call('worktree', { confirm: true, write: true })).path
  const remove = (target, extra = {}, code = 400) =>
    call(
      'worktreeRemove',
      { target, write: true, head, confirm: true, ...extra },
      code,
    )
  return { home, project, projects, git, head, restart, call, create, remove }
}

test('Git registration alone never grants access or ownership of existing worktrees', async (t) => {
  const { home, project, projects, git, call, remove } = setup(t)
  const target = home + '/manual'
  git('worktree', 'add', '-q', '--detach', target, 'HEAD')
  writeFileSync(target + '/file.txt', 'private diff\n')
  const row = (await call('worktrees')).rows.find((r) => r.path === target)
  assert.equal(row.managed, false)
  assert.equal(row.available, false)
  for (const action of ['worktreeOpen', 'worktreeDiff']) {
    const result = await call(action, { target }, 400)
    assert.doesNotMatch(JSON.stringify(result), /private diff/)
    await call(action, { target: target + '/..' }, 400)
  }
  projects.push(target)
  assert.equal((await call('worktreeOpen', { target })).path, target)
  assert.match((await call('worktreeDiff', { target })).diff, /private diff/)
  await remove(target)
  await remove(project)
  const nested = project + '/sub'
  mkdirSync(nested)
  projects.push(nested)
  await call('worktrees', { project: nested }, 400)
  await call('worktree', { project: nested, confirm: true, write: true }, 400)
  assert.ok(existsSync(target))
})

test('managed registrations survive restart only while origin, checkout and Git back-links match', async (t) => {
  const { home, project, projects, restart, call, create, remove } = setup(t)
  await call('worktree', { write: true }, 400)
  await call('worktree', { confirm: true, write: false }, 400)
  await call('worktree', { confirm: true, write: true, id: 'missing' }, 400)
  const target = await create()
  restart()
  assert.deepEqual((await call()).projects, [project, target])
  const list = await call('worktrees', { project: target })
  const row = list.rows.find((r) => r.path === target)
  assert.equal(row.origin, project)
  assert.equal(row.managed, true)
  assert.equal(row.removable, false)
  assert.equal(
    (await call('worktreeOpen', { project: target, target: project })).path,
    project,
  )
  projects.length = 0
  assert.deepEqual((await call()).projects, [])
  projects.push(project)
  const marker = readFileSync(target + '/.git', 'utf8')
  const backlink = marker.slice('gitdir: '.length).trim() + '/gitdir'
  const old = readFileSync(backlink)
  writeFileSync(backlink, project + '/.git\n')
  assert.deepEqual((await call()).projects, [project])
  await remove(target)
  writeFileSync(backlink, old)
  assert.deepEqual((await call()).projects, [project, target])
  const headFile = dirname(backlink) + '/HEAD'
  const saved = home + '/original-head'
  renameSync(headFile, saved)
  restart()
  assert.deepEqual((await call()).projects, [project])
  symlinkSync(saved, headFile)
  assert.deepEqual((await call()).projects, [project])
  unlinkSync(headFile)
  writeFileSync(headFile, 'invalid head\n')
  assert.deepEqual((await call()).projects, [project])
  renameSync(saved, headFile)
  assert.deepEqual((await call()).projects, [project, target])
  renameSync(target, home + '/original')
  symlinkSync(home + '/original', target)
  assert.deepEqual((await call()).projects, [project])
  await remove(target)
  unlinkSync(target)
  mkdirSync(target)
  writeFileSync(target + '/.git', marker)
  restart()
  assert.deepEqual((await call()).projects, [project])
  await remove(target)
  unlinkSync(target + '/.git')
  rmdirSync(target)
  renameSync(home + '/original', target)
})

test('cleanup refuses stale confirmations, Git locks, changed commits and newly attached branches', async (t) => {
  const { project, git, create, remove, call } = setup(t)
  const target = await create()
  await remove(target, { confirm: false })
  await remove(target, { head: '0'.repeat(40) })
  await remove(target, { write: false })
  await remove(target, { project: target })
  git('worktree', 'lock', target)
  await remove(target)
  git('worktree', 'unlock', target)
  git('-C', target, 'checkout', '-qb', 'manual')
  await remove(target)
  git('-C', target, 'checkout', '-q', '--detach')
  git('-C', target, 'commit', '--allow-empty', '-qm', 'preserve me')
  const head = git('-C', target, 'rev-parse', 'HEAD')
  await remove(target, { head })
  const row = (await call('worktrees')).rows.find((r) => r.path === target)
  assert.equal(row.changedHead, true)
  assert.equal(row.removable, false)
  assert.equal(git('-C', project, 'rev-list', '--count', 'HEAD'), '1')
})

test('cleanup protects active tasks, paused follow-ups and session access', async (t) => {
  const { call, create, remove } = setup(t)
  const target = await create()
  const { id } = await call('run', { project: target, prompt: 'wait' })
  async function wait(check) {
    for (let i = 0; i < 400; i++) {
      const session = (await call(undefined, { id })).list.find(
        (r) => r.id === id,
      )
      if (check(session)) return session
      await delay(10)
    }
    assert.fail('Task did not reach expected state')
  }
  const active = await wait((s) => s.requests.length)
  const params = {
    id,
    project: target,
    runId: active.runId,
    write: false,
    expectedWrite: false,
  }
  await remove(target)
  await call('queue', { ...params, prompt: 'later' })
  const queueId = (await wait((s) => s.queue.length)).queue[0].id
  await call('queuePause', { ...params, queueId })
  await call('respond', {
    ...params,
    requestId: active.requests[0].id,
    answer: { decision: 'decline' },
  })
  const idle = await wait((s) => s.status === 'done')
  assert.equal(idle.queuePaused, true)
  await remove(target)
  await call(
    'worktree',
    { id, project: target, write: true, confirm: true },
    400,
  )
  assert.equal((await wait((s) => s.id === id)).write, false)
  assert.ok(existsSync(target))
})

test('cleanup protects dirty, ignored, hidden-index and busy files, then removes only the clean checkout', async (t) => {
  const { git, call, create, remove, restart } = setup(t)
  const target = await create()
  const file = target + '/file.txt'
  writeFileSync(file, 'edited\n')
  assert.match((await call('worktreeDiff', { target })).diff, /\+edited/)
  await remove(target)
  git('-C', target, 'update-index', '--assume-unchanged', 'file.txt')
  await remove(target)
  git('-C', target, 'update-index', '--no-assume-unchanged', 'file.txt')
  writeFileSync(file, 'before\n')
  for (const name of ['untracked', 'secret.ignored']) {
    writeFileSync(target + '/' + name, 'important')
    await remove(target)
    assert.equal(readFileSync(target + '/' + name, 'utf8'), 'important')
    unlinkSync(target + '/' + name)
  }
  if (!['/usr/sbin/lsof', '/usr/bin/lsof'].some(existsSync)) {
    assert.match((await remove(target)).error, /lsof/)
    return
  }
  const child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], {
    cwd: target,
  })
  try {
    await once(child, 'spawn')
    assert.match((await remove(target)).error, /进程/)
  } finally {
    const ended = once(child, 'close')
    child.stdin.end()
    await ended
  }
  const sibling = dirname(target) + '/unrelated'
  writeFileSync(sibling, 'keep')
  assert.equal((await remove(target, {}, 200)).removed, target)
  assert.equal(readFileSync(sibling, 'utf8'), 'keep')
  assert.ok(!existsSync(target))
  restart()
  assert.equal((await call('worktrees')).rows.length, 1)
})

test('cleanup streams large indexes and checks flags even after the patch byte limit', async (t) => {
  const { project, git, create, remove } = setup(t)
  const longName = 'x'.repeat(220)
  for (let i = 0; i < 1400; i++)
    writeFileSync(project + '/' + longName + i, 'test')
  const last = 'zz-last'
  writeFileSync(project + '/' + last, 'tracked')
  git('add', '.')
  git('commit', '-qm', 'many paths')
  const head = git('rev-parse', 'HEAD')
  const target = await create()
  assert.ok(git('-C', target, 'ls-files', '-v', '-z').length > 300000)
  git('-C', target, 'update-index', '--assume-unchanged', last)
  assert.match((await remove(target, { head })).error, /干净/)
  git('-C', target, 'update-index', '--no-assume-unchanged', last)
  if (['/usr/sbin/lsof', '/usr/bin/lsof'].some(existsSync)) {
    assert.equal((await remove(target, { head }, 200)).removed, target)
  } else {
    assert.match((await remove(target, { head })).error, /lsof/)
  }
})

test('a late ignored file appearing after process inspection prevents removal', async (t) => {
  if (!['/usr/sbin/lsof', '/usr/bin/lsof'].some(existsSync))
    return t.skip('no lsof')
  const { home, create, remove, restart } = setup(t)
  const target = await create()
  const path = process.env.PATH
  // A test-only Git shim injects a write at the final untracked-file check.
  writeFileSync(
    home + '/git',
    `#!${process.execPath}
    const args = process.argv.slice(2)
    if (process.cwd() === ${JSON.stringify(target)} && args.includes('--others'))
      require('node:fs').writeFileSync('later.ignored', 'keep')
    const { status } = require('node:child_process').spawnSync('git', args, {
      stdio: 'inherit', env: { ...process.env, PATH: ${JSON.stringify(path)} },
    })
    process.exit(status ?? 1)
  `,
    { mode: 0o700 },
  )
  try {
    process.env.PATH = home + delimiter + path
    restart()
  } finally {
    process.env.PATH = path
  }
  assert.match((await remove(target)).error, /取消清理/)
  assert.equal(readFileSync(target + '/later.ignored', 'utf8'), 'keep')
})

test('new sessions pin the selected local branch and keep the original checkout untouched', async (t) => {
  const { project, git, head, call, remove } = setup(t)
  git('branch', 'feature/topic')
  writeFileSync(project + '/file.txt', 'after\n')
  git('commit', '-qam', 'next')
  const latest = git('rev-parse', 'HEAD')
  writeFileSync(project + '/file.txt', 'uncommitted\n')
  const { branches } = await call('worktrees', { branches: true })
  assert.deepEqual(
    branches.find((b) => b.name === 'feature/topic'),
    { name: 'feature/topic', head },
  )
  const create = {
    write: true,
    confirm: true,
    baseBranch: 'feature/topic',
    baseHead: head,
  }
  for (const override of [
    { baseHead: latest },
    { baseBranch: 'HEAD~1' },
    { baseBranch: '--help' },
    { baseBranch: null },
    { write: false },
    { confirm: false },
    { baseHead: undefined },
  ])
    await call('worktree', { ...create, ...override }, 400)
  assert.deepEqual((await call()).projects, [project])
  const { path } = await call('worktree', create)
  assert.equal(readFileSync(path + '/file.txt', 'utf8'), 'before\n')
  const row = (await call('worktrees')).rows.find((r) => r.path === path)
  assert.ok(row.detached && row.managed && row.removable)
  assert.equal(row.head, head)
  assert.equal(git('rev-parse', 'HEAD'), latest)
  assert.equal(readFileSync(project + '/file.txt', 'utf8'), 'uncommitted\n')
  await remove(path, {}, 200)
  git('branch', '-f', 'feature/topic', 'HEAD')
  await call('worktree', create, 400)
  assert.deepEqual((await call()).projects, [project])
})
