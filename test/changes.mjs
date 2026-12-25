import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { changePatch } from '../lib/changes.js'
import { createWorktree } from '../lib/commands.js'

function fixture(t) {
  const home = realpathSync(mkdtempSync(tmpdir() + '/dsh git-'))
  t.after(() => rmSync(home, { force: true, recursive: true }))
  const cwd = home + '/project'
  const env = { HOME: home, PATH: process.env.PATH }
  mkdirSync(cwd)
  const git = (...args) => execFileSync('git', args, { cwd, env }).toString()
  git('init', '-q')
  writeFileSync(cwd + '/a.txt', 'before\n')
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
  const options = { cwd, env }
  const session = { project: cwd, write: true }
  function patch(text) {
    session.messages = [{ key: 'turn-1-diff', kind: '差异', text }]
  }
  const change = (undo = true, check = false) =>
    changePatch(options, session, 'turn-1-diff', { undo, check })
  return { home, cwd, env, git, options, session, patch, change }
}

function edit(name) {
  return (
    '--- a/' + name + '\n+++ b/' + name + '\n@@ -1 +1 @@\n-before\n+after\n'
  )
}

test('preview, undo and reapply a turn without disturbing staged or unrelated edits', async (t) => {
  const { git, cwd, patch, change } = fixture(t)
  writeFileSync(cwd + '/a.txt', 'after\n')
  writeFileSync(cwd + '/b file.txt', 'new file\n')
  git('add', '.')
  const index = readFileSync(cwd + '/.git/index')
  patch(git('diff', 'HEAD'))
  writeFileSync(cwd + '/other', 'unrelated\n')
  const result = await change(true, true)
  assert.deepEqual(result, {
    files: ['a.txt', 'b file.txt'],
    undo: true,
    check: true,
  })
  assert.equal(readFileSync(cwd + '/a.txt', 'utf8'), 'after\n')
  await change()
  assert.equal(readFileSync(cwd + '/a.txt', 'utf8'), 'before\n')
  assert.equal(existsSync(cwd + '/b file.txt'), false)
  await assert.rejects(change())
  await change(false)
  assert.equal(readFileSync(cwd + '/a.txt', 'utf8'), 'after\n')
  assert.equal(readFileSync(cwd + '/b file.txt', 'utf8'), 'new file\n')
  assert.equal(readFileSync(cwd + '/other', 'utf8'), 'unrelated\n')
  assert.deepEqual(readFileSync(cwd + '/.git/index'), index)
})

test('reconstructed history patches apply inside a nested project only', async (t) => {
  const { cwd, session, options, patch, change } = fixture(t)
  session.project = options.cwd = cwd + '/sub'
  mkdirSync(options.cwd)
  writeFileSync(options.cwd + '/a.txt', 'before\n')
  patch(edit('a.txt') + '--- /dev/null\n+++ b/b.txt\n@@ -0,0 +1,1 @@\n+new\n')
  await change(false)
  assert.equal(readFileSync(cwd + '/a.txt', 'utf8'), 'before\n')
  assert.equal(readFileSync(options.cwd + '/a.txt', 'utf8'), 'after\n')
  assert.equal(readFileSync(options.cwd + '/b.txt', 'utf8'), 'new\n')
  await change()
  assert.equal(readFileSync(options.cwd + '/a.txt', 'utf8'), 'before\n')
  assert.equal(existsSync(options.cwd + '/b.txt'), false)
})

test('recheck a confirmed operation and reject the whole turn on conflict', async (t) => {
  const { cwd, session, patch, change, options } = fixture(t)
  writeFileSync(cwd + '/b.txt', 'before\n')
  patch(edit('a.txt') + edit('b.txt'))
  await change(false, true)
  writeFileSync(cwd + '/b.txt', 'another editor\n')
  await assert.rejects(change(false), /安全应用/)
  assert.equal(readFileSync(cwd + '/a.txt', 'utf8'), 'before\n')
  assert.equal(readFileSync(cwd + '/b.txt', 'utf8'), 'another editor\n')
  await assert.rejects(
    changePatch(options, session, 'workspace', { check: false }),
    /未找到/,
  )
  session.write = 'truthy'
  await assert.rejects(change(false), /允许修改/)
})

test('reject symlinks, hardlinks, traversal, Git metadata, renames and nonstandard modes', async (t) => {
  const { home, cwd, change, patch } = fixture(t)
  writeFileSync(home + '/secret', 'before\n')
  symlinkSync(home, cwd + '/linked-dir')
  symlinkSync(home + '/secret', cwd + '/link')
  linkSync(home + '/secret', cwd + '/hardlink')
  for (const text of [
    ...[
      '../secret',
      '/etc/hosts',
      '.git/config',
      'sub/.GIT/config',
      'link',
      'linked-dir/secret',
      'hardlink',
      'a/../a.txt',
    ].map(edit),
    edit('a.txt').replace('b/a.txt', 'b/move'),
    edit('a.txt') + edit('a.txt'),
    'old mode 100644\nnew mode 120000\n' + edit('a.txt'),
    'new file mode 120000\n--- /dev/null\n+++ b/new\n@@ -0,0 +1 @@\n+../secret\n',
    'diff --git a/a.txt b/a.txt\n' + edit('other'),
  ]) {
    patch(text)
    await assert.rejects(change(false), /安全应用/)
  }
  assert.equal(readFileSync(home + '/secret', 'utf8'), 'before\n')
  assert.equal(readFileSync(cwd + '/a.txt', 'utf8'), 'before\n')
})

test('worktree uses a fresh detached HEAD without moving edits or running checkout hooks', async (t) => {
  const { home, cwd, options, git } = fixture(t)
  mkdirSync(cwd + '/sub')
  await assert.rejects(
    createWorktree({ ...options, cwd: cwd + '/sub' }),
    /根目录/,
  )
  writeFileSync(
    cwd + '/.git/hooks/post-checkout',
    '#!/bin/sh\ntouch "$HOME/ran-hook"\n',
    { mode: 0o755 },
  )
  const branch = git('symbolic-ref', 'HEAD')
  writeFileSync(cwd + '/a.txt', 'unsaved\n')
  const tree = await createWorktree(options)
  assert.ok(tree.startsWith(home + '/.codex/worktrees/dsh-'))
  assert.ok(tree.endsWith('/project'))
  assert.equal(readFileSync(tree + '/a.txt', 'utf8'), 'before\n')
  assert.equal(readFileSync(cwd + '/a.txt', 'utf8'), 'unsaved\n')
  assert.equal(git('symbolic-ref', 'HEAD'), branch)
  assert.equal(git('-C', tree, 'branch', '--show-current'), '')
  assert.equal(existsSync(home + '/ran-hook'), false)
})

test('per-file undo validates the entire patch, rechecks conflicts and preserves the index', async (t) => {
  const { cwd, session, patch, options, git } = fixture(t)
  for (const f of ['a.txt', 'b file.txt'])
    writeFileSync(cwd + '/' + f, 'after\n')
  git('add', '.')
  const index = readFileSync(cwd + '/.git/index')
  patch(edit('a.txt') + edit('b file.txt'))
  const file = 'b file.txt'
  const change = (opts) =>
    changePatch(options, session, 'turn-1-diff', { file, ...opts })
  assert.deepEqual((await change()).files, [file])
  assert.equal(readFileSync(cwd + '/' + file, 'utf8'), 'after\n')
  for (const name of [null, 'unknown', '*', '../b file.txt', ''])
    await assert.rejects(change({ file: name, check: false }))
  writeFileSync(cwd + '/' + file, 'concurrent edit\n')
  await assert.rejects(change({ check: false }))
  assert.equal(readFileSync(cwd + '/' + file, 'utf8'), 'concurrent edit\n')
  writeFileSync(cwd + '/' + file, 'after\n')
  await change({ check: false })
  assert.equal(readFileSync(cwd + '/a.txt', 'utf8'), 'after\n')
  assert.equal(readFileSync(cwd + '/' + file, 'utf8'), 'before\n')
  await change({ undo: false, check: false })
  assert.equal(readFileSync(cwd + '/' + file, 'utf8'), 'after\n')
  assert.deepEqual(index, readFileSync(cwd + '/.git/index'))
  patch(edit(file) + edit('../other'))
  await assert.rejects(change({ check: false }))
})
