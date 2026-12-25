import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { readSource } from '../lib/source.js'

function fixture(t) {
  const root = realpathSync(mkdtempSync(tmpdir() + '/dsh-source-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const cwd = root + '/project'
  mkdirSync(cwd)
  mkdirSync(cwd + '/src')
  const env = { HOME: root, PATH: process.env.PATH }
  const git = (...args) => execFileSync('git', args, { cwd, env })
  const read = (name, line) => readSource({ cwd, env }, name, line)
  const file = (name, content = 'sample\n') =>
    writeFileSync(cwd + '/' + name, content)
  git('init', '-q', root)
  return { cwd, root, git, read, file }
}

test('source preview follows literal project paths and returns a bounded line window', async (t) => {
  const { cwd, git, read, file } = fixture(t)
  const rows = Array.from({ length: 60 }, (_, i) => 'line ' + (i + 1))
  file('src/[id].ts', rows.join('\r\n') + '\r\n')
  git('add', '--', 'src')
  assert.deepEqual(await read(cwd + '/src/[id].ts', '30'), {
    path: 'src/[id].ts',
    line: 30,
    start: 15,
    lines: rows.slice(14, 45),
    total: 60,
  })
  file('src/测试 root.py', 'print("hello")\n')
  assert.deepEqual(await read('./src/测试 root.py', 3), {
    path: 'src/测试 root.py',
    line: 1,
    start: 1,
    lines: ['print("hello")'],
    total: 1,
  })
  for (const line of [0, -1, '1.0', '2e3', true, Infinity])
    await assert.rejects(read('src/[id].ts', line), /无法预览/)
})

test('source preview refuses hidden, ignored, linked, foreign or sensitive content without leaking paths', async (t) => {
  const { cwd, root, git, read, file } = fixture(t)
  file('tracked.txt')
  git('add', 'tracked.txt')
  file('.gitignore', 'tracked.txt\nignored.txt\n')
  file('ignored.txt')
  file('credentials.json')
  file('settings.toml', 'token = "dummy private value"')
  file('manifest.json', '{"apiKey":"test-value"}')
  file('binary.txt', Buffer.from([1, 0, 2]))
  file('bad-utf8.txt', Buffer.from([255]))
  file('large.ts', 'a'.repeat(1024 * 1024 + 1))
  file('long.ts', 'a'.repeat(10000))
  file('archive.zip')
  file('.hidden.js')
  file('../outside.js')
  file('src/main.js')
  symlinkSync(root + '/outside.js', cwd + '/link.js')
  symlinkSync(cwd + '/src', cwd + '/src-link')
  linkSync(root + '/outside.js', cwd + '/hard.js')
  for (const name of [
    '.git/config',
    'tracked.txt',
    'ignored.txt',
    'credentials.json',
    'settings.toml',
    'manifest.json',
    'binary.txt',
    'bad-utf8.txt',
    'large.ts',
    'long.ts',
    'archive.zip',
    '.hidden.js',
    '../outside.js',
    root + '/outside.js',
    'src/../src/main.js',
    'link.js',
    'src-link/main.js',
    'hard.js',
  ]) {
    await assert.rejects(
      read(name),
      (error) =>
        error.message.startsWith('无法预览') && !error.message.includes(root),
      name,
    )
  }
})
