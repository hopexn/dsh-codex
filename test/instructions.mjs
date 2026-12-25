import assert from 'node:assert/strict'
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { createService } from '../lib/index.js'

function fixture(t) {
  const root = realpathSync(mkdtempSync(tmpdir() + '/instructions-'))
  const project = root + '/project'
  mkdirSync(project)
  const file = project + '/AGENTS.md'
  const historyFile = root + '/sessions.json'
  const session = { project, thread: 'a-thread', title: 'Test' }
  writeFileSync(
    historyFile,
    JSON.stringify([
      { ...session, id: 'readonly', write: false },
      { ...session, id: 'writable', write: true },
    ]),
  )
  const service = createService({ projects: [project], historyFile })
  t.after(() => {
    service.dispose()
    rmSync(root, { recursive: true, force: true })
  })
  async function call(
    body = {},
    status = 200,
    id = '',
    origin = 'http://localhost',
  ) {
    const response = await service.fetch(
      new Request('http://localhost/api/codex?id=' + id, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', origin },
        body: JSON.stringify({ project, action: 'instructions', ...body }),
      }),
    )
    const result = await response.json()
    assert.equal(response.status, status, result.error)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return result
  }
  return { root, project, file, call }
}
const save = {
  action: 'saveInstructions',
  write: true,
  version: null,
  text: '# 约定\n',
}

test('opening is side effect free and saving checks the project, session, origin and write permission', async (t) => {
  const { root, file, call } = fixture(t)
  assert.deepEqual(await call({}, 200, 'readonly'), { text: '', version: null })
  await call({ project: root }, 400)
  await call({ ...save, project: root }, 400)
  await call(save, 403, '', 'https://other.example')
  await call(save, 400, 'readonly')
  await call(save, 400, 'unknown-id')
  for (const write of [false, 'true', 1, undefined])
    await call({ ...save, write }, 400)
  assert.ok(!existsSync(file))
  const saved = await call(save, 200, 'writable')
  assert.equal(readFileSync(file, 'utf8'), save.text)
  assert.deepEqual(saved, await call())
})

test('retains BOM, CRLF, final whitespace and mode, and rejects stale edits, creation and deletion', async (t) => {
  const { project, file, call } = fixture(t)
  writeFileSync(file, '\uFEFF标题\r\n')
  chmodSync(file, 0o640)
  const { text, version } = await call()
  assert.equal(text, '标题\n')
  assert.match((await call(save, 400)).error, /外部更改/)
  const next = await call({ ...save, text: '标题  \n内容 ', version })
  assert.equal(readFileSync(file, 'utf8'), '\uFEFF标题  \r\n内容 ')
  assert.equal(statSync(file).mode & 0o777, 0o640)
  await call({ ...save, version }, 400)
  assert.deepEqual(await call(), next)
  assert.deepEqual(readdirSync(project), ['AGENTS.md'])
  rmSync(file)
  await call({ ...save, version: next.version }, 400)
  assert.ok(!existsSync(file))
})

test('rejects links, non-text, oversized edits, and unsupported filesystem entries', async (t) => {
  const { root, file, call } = fixture(t)
  const outside = root + '/other.md'
  writeFileSync(outside, 'external')
  for (const create of [
    () => symlinkSync(outside, file),
    () => linkSync(outside, file),
    () => mkdirSync(file),
    () => writeFileSync(file, Buffer.from([255])),
    () => writeFileSync(file, 'a\0b'),
    () => writeFileSync(file, 'a'.repeat(256 * 1024 + 1)),
  ]) {
    create()
    assert.match((await call({}, 400)).error, /UTF-8/)
    await call(save, 400)
    rmSync(file, { recursive: true })
  }
  for (const text of ['界'.repeat(90000), '\0', null])
    await call({ ...save, text }, 400)
  assert.equal(readFileSync(outside, 'utf8'), 'external')
  assert.ok(!existsSync(file))
})
