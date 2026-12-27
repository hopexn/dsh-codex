import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createService } from '../lib/index.js'
import { cliFeatures } from '../lib/cli-update.js'

const url = 'http://localhost/api/codex/cli'
const check = { action: 'check' }

function fixture(t, manual = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'codex update ')))
  const bin = join(root, 'bin')
  const executable = join(bin, 'codex')
  const lib = join(root, 'lib/node_modules/@openai/codex/bin')
  const target = manual ? executable : join(lib, 'codex.js')
  mkdirSync(bin)
  mkdirSync(lib, { recursive: true })
  if (!manual) symlinkSync(target, executable)
  const version = (v) =>
    writeFileSync(
      target,
      `#!/bin/sh
if [ "$1" = --version ]; then echo "codex-cli ${v}"; else sleep 10; fi
`,
      { mode: 0o700 },
    )
  const log = join(root, 'args')
  // This private npm only writes a version stub and logs its argument array.
  writeFileSync(
    join(bin, 'npm'),
    `#!${process.execPath}
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n')
const dir = args[args.indexOf('--prefix') + 1]
if (process.env.STUB_FAIL === 'stage') { console.error('private'); process.exit(1) }
if (process.env.STUB_FAIL === 'verify' && args.includes('--offline')) process.exit(0)
fs.mkdirSync(dir + '/bin', {recursive: true})
fs.writeFileSync(dir + '/bin/codex', '#!/bin/sh\\necho codex-cli 0.10.0\\n', { mode: 0o700 })
`,
    { mode: 0o700 },
  )
  const old = process.env.PATH
  process.env.PATH = bin + ':' + old
  const service = createService({
    executable,
    projects: [root],
    transport: 'exec',
  })
  process.env.PATH = old
  t.after(() => {
    service.dispose()
    rmSync(root, { recursive: true, force: true })
    delete process.env.STUB_FAIL
  })
  const latest = { name: '@openai/codex', version: '0.10.0' }
  const network = t.mock.method(globalThis, 'fetch', async (path) => {
    assert.equal(path, 'https://registry.npmjs.org/@openai%2fcodex/latest')
    return Response.json(latest)
  })
  const call = async (body, path = url) =>
    (
      await service.fetch(
        new Request(
          path,
          body
            ? {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
              }
            : {},
        ),
      )
    ).json()
  async function finish() {
    for (let i = 0; i < 300; i++) {
      const result = await call(null, url + '?progress=1')
      if (result.status !== 'updating') return result
      await delay(20)
    }
    assert.fail('Update did not finish')
  }
  return {
    root,
    executable,
    log,
    version,
    service,
    call,
    latest,
    network,
    finish,
  }
}

test('feature detection inspects only the selected local binary and cleans up its schema', async (t) => {
  const f = fixture(t, true)
  const marker = join(f.root, 'schema-path')
  writeFileSync(
    f.executable,
    `#!${process.execPath}
    const fs=require('node:fs')
    const args=process.argv.slice(2)
    if (args[0]==='--version') {console.log('codex-cli 0.1.2'); process.exit()}
    const out=process.env.CODEX_HOME
    require('node:assert/strict').deepEqual(args,['app-server','generate-json-schema','--out',out,'--experimental'])
    require('node:assert/strict').equal(fs.realpathSync(out),process.cwd())
    fs.writeFileSync(${JSON.stringify(marker)},out)
    fs.writeFileSync('ClientRequest.json',JSON.stringify({oneOf:['thread/start','review/start','command/exec'].map(name=>({
      properties:{method:{enum:[name]}}
    }))}))
    fs.mkdirSync('v2')
    fs.writeFileSync('v2/ReviewStartParams.json',JSON.stringify({definitions:{ReviewTarget:{oneOf:[
      {properties:{type:{enum:['commit']}}}
    ]}}}))
  `,
    { mode: 0o700 },
  )
  const info = await f.call({ action: 'features' })
  assert.equal(info.features.commit, true)
  assert.equal(info.features.checks, false)
  assert.equal(info.features.historyImages, false)
  assert.equal(info.features.accountScope, false)
  assert.equal(existsSync(readFileSync(marker, 'utf8')), false)
  writeFileSync(f.executable, '#!/bin/sh\necho "codex-cli 0.1.2"\n', {
    mode: 0o700,
  })
  assert.equal((await f.call({ action: 'features' })).features, null)
  assert.equal(f.network.mock.callCount(), 0)
})

test(
  'real CLI protocol probe reports a feature matrix independent of package source',
  {
    skip: !process.env.TEST_CODEX,
    timeout: 20000,
  },
  async () => {
    const features = await cliFeatures(process.env.TEST_CODEX, {
      PATH: process.env.PATH,
    })
    assert.equal(typeof features.search, 'boolean')
    assert.equal(typeof features.accountScope, 'boolean')
    assert.equal(typeof features.historyImages, 'boolean')
    assert.equal(features.commit, true)
    assert.equal(features.checks, true)
  },
)

test('local probe never goes online, handles missing/invalid executables and filters output', async (t) => {
  const f = fixture(t)
  assert.equal((await f.call()).status, 'missing')
  f.version('private')
  assert.deepEqual(await f.call(check), {
    executable: f.executable,
    status: 'invalid',
  })
  f.version('0.9.0')
  assert.equal((await f.call()).version, '0.9.0')
  assert.equal(f.network.mock.callCount(), 0)
  f.latest.version = '1.0.0;echo'
  assert.equal((await f.call(check)).status, 'offline')
  f.network.mock.mockImplementation(() => {
    throw Error('private')
  })
  assert.deepEqual(await f.call(check), {
    executable: f.executable,
    version: '0.9.0',
    status: 'offline',
  })
})

test('compare numeric versions, handle prereleases and leave standalone installations alone', async (t) => {
  const f = fixture(t, true)
  for (const [v, expected] of [
    ['0.10.0', 'current'],
    ['0.11.0', 'current'],
    ['0.10.0+build', 'current'],
    ['0.10.0-alpha.1', 'manual'],
    ['0.9.0', 'manual'],
  ]) {
    f.version(v)
    assert.equal((await f.call(check)).status, expected)
  }
  await f.call({ ...(await f.call(check)), action: 'upgrade', confirmed: true })
  assert.equal((await f.finish()).status, 'manual')
  assert.ok(!existsSync(f.log))
})

test('upgrade needs same-origin JSON, explicit confirmation and unchanged versions and path', async (t) => {
  const f = fixture(t)
  f.version('0.9.0')
  const info = await f.call(check)
  assert.equal(info.status, 'available')
  const body = { ...info, action: 'upgrade', confirmed: true }
  for (const headers of [
    { origin: 'https://other.example', 'Content-Type': 'application/json' },
    { 'Content-Type': 'text/plain' },
  ]) {
    const response = await f.service.fetch(
      new Request(url, { method: 'POST', headers, body: JSON.stringify(body) }),
    )
    assert.ok(!response.ok)
  }
  assert.ok((await f.call({ ...body, confirmed: false })).error)
  for (const stale of [
    { latest: '1.0.0' },
    { version: '0.8.0' },
    { executable: '/other' },
  ]) {
    await f.call({ ...body, ...stale })
    assert.equal((await f.finish()).status, 'changed')
  }
  assert.ok(!existsSync(f.log))
})

test('upgrade locks out other upgrades and tasks, stages first and verifies the original global launcher', async (t) => {
  const f = fixture(t)
  f.version('0.9.0')
  const body = { ...(await f.call(check)), action: 'upgrade', confirmed: true }
  assert.equal((await f.call(body)).status, 'updating')
  assert.equal((await f.call(body)).status, 'busy')
  const run = () =>
    f.call(
      { action: 'run', project: f.root, prompt: 'test' },
      'http://localhost/api/codex',
    )
  assert.match((await run()).error, /升级/)
  const result = await f.finish()
  assert.equal(result.status, 'updated')
  assert.equal(result.version, '0.10.0')
  const args = readFileSync(f.log, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(args.length, 2)
  assert.ok(!existsSync(args[0][3]))
  assert.equal(args[1][3], f.root)
  assert.ok(args[1].includes('--offline'))
  assert.ok(args[1].includes('--ignore-scripts'))
  assert.equal(args[1].at(-1), '@openai/codex@0.10.0')
  f.version('0.9.0')
  assert.ok((await run()).id)
  assert.equal((await f.call(body)).status, 'busy')
})

test('staging failure and unchanged version after npm exits zero never report success', async (t) => {
  const f = fixture(t)
  f.version('0.9.0')
  for (const error of ['stage', 'verify']) {
    process.env.STUB_FAIL = error
    await f.call({
      ...(await f.call(check)),
      action: 'upgrade',
      confirmed: true,
    })
    const result = await f.finish()
    assert.equal(result.status, 'failed')
    assert.equal(result.version, '0.9.0')
    assert.doesNotMatch(JSON.stringify(result), /private"/)
  }
})
