import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { fixture } from './helpers/app-server.mjs'
import { installSkill, curatedSkills } from '../lib/skills.js'
import { createService } from '../lib/index.js'

const manifest = '---\nname: demo-test\ndescription: local test\n---\nhello'
const file = (path, text) => ({
  path,
  data: Buffer.from(text).toString('base64'),
})
const input = {
  confirmed: true,
  source: 'files',
  files: [file('SKILL.md', manifest), file('scripts/demo.py', 'pass')],
}
function setup(t) {
  const { env, cwd, executable } = fixture(
    t,
    `
    if(method==='skills/list') reply({data:[{skills:[{name:'demo-test',path:process.cwd()+'/skills/candidate/SKILL.md'}]}]})
  `,
  )
  return {
    cwd,
    install: (body) =>
      installSkill(body, process.env.TEST_CODEX || executable, env),
  }
}
test('local skill import preserves resources, refuses duplicates and removes staging', async (t) => {
  const { cwd, install } = setup(t)
  assert.deepEqual(await install(input), { name: 'demo-test' })
  assert.deepEqual(await install(input), { exists: true })
  assert.equal(
    readFileSync(cwd + '/skills/demo-test/scripts/demo.py', 'utf8'),
    'pass',
  )
  assert.ok(!readdirSync(cwd).some((f) => f.startsWith('.dsh-install-')))
})
test('reject unsafe sources, invalid manifests and unconfirmed or cross-site changes', async (t) => {
  const { install } = setup(t)
  for (const path of [
    '../other',
    '/tmp/name',
    '.git/config',
    'dir/../../other',
    'dir\\bad',
    'SKILL.md',
  ])
    await assert.rejects(
      install({ ...input, files: [...input.files, file(path, 'x')] }),
    )
  await assert.rejects(install({ ...input, confirmed: false }))
  await assert.rejects(install({ ...input, files: [] }))
  if (process.env.TEST_CODEX)
    await assert.rejects(
      install({ ...input, files: [file('SKILL.md', 'not a skill')] }),
    )
  for (const url of [
    'https://github.com.invalid/x/y',
    'https://github.com/org/repo/tree/main/../bad',
    'https://example.org/',
  ])
    await assert.rejects(install({ source: 'github', url, confirmed: true }))
  const service = createService()
  t.after(() => service.dispose())
  const result = await service.fetch(
    new Request('http://localhost/api/codex/skills', {
      method: 'POST',
      headers: {
        origin: 'https://example.org',
        'content-type': 'application/json',
      },
      body: '{}',
    }),
  )
  assert.equal(result.status, 403)
})
function zip(extra = '') {
  return execFileSync('python3', [
    '-I',
    '-c',
    `
from io import BytesIO
import sys, zipfile
out=BytesIO()
with zipfile.ZipFile(out,'w') as z:
    z.writestr('root/demo/SKILL.md',sys.argv[1])
    z.writestr('root/demo/'+sys.argv[2],'ok')
sys.stdout.buffer.write(out.getvalue())
`,
    manifest,
    extra || 'docs/reference.txt',
  ])
}
test('zip and GitHub subdirectory installs share CLI validation', async (t) => {
  const { cwd, install } = setup(t)
  await assert.rejects(
    install({
      source: 'zip',
      confirmed: true,
      data: zip('../outside').toString('base64'),
    }),
  )
  assert.equal(
    (
      await install({
        source: 'zip',
        confirmed: true,
        data: zip().toString('base64'),
      })
    ).name,
    'demo-test',
  )
  assert.equal(
    readFileSync(cwd + '/skills/demo-test/docs/reference.txt', 'utf8'),
    'ok',
  )
  let requested
  t.mock.method(globalThis, 'fetch', async (url) => {
    requested = url
    return new Response(zip())
  })
  const second = setup(t)
  assert.equal(
    (
      await second.install({
        source: 'github',
        url: 'https://github.com/org/project/tree/main/demo',
        confirmed: true,
      })
    ).name,
    'demo-test',
  )
  assert.equal(requested, 'https://codeload.github.com/org/project/zip/main')
})

test('curated catalog excludes installed skills and invalid names', async (t) => {
  const { env } = fixture(t)
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json([
      { name: 'first', type: 'dir' },
      { name: '../bad', type: 'dir' },
      { name: 'README.md', type: 'file' },
      { name: 'demo-test', type: 'dir' },
    ]),
  )
  const { mkdirSync } = await import('node:fs')
  mkdirSync(env.CODEX_HOME + '/skills/demo-test', { recursive: true })
  assert.deepEqual(await curatedSkills(env), ['first'])
})
