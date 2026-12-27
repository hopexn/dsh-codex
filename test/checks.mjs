import assert from 'node:assert/strict'
import test from 'node:test'
import { checkCommands, projectChecks } from '../lib/checks.js'
import { fixture, localProvider } from './helpers/app-server.mjs'

test('checks use concrete arguments and bounded workspace-only commands', async (t) => {
  const opts = fixture(
    t,
    `
    assert.equal(method, 'command/exec')
    assert.deepEqual(params.command, ['npm','run','lint'])
    assert.deepEqual(params.sandboxPolicy, {type:'workspaceWrite', networkAccess:false})
    assert.equal(params.cwd, process.cwd())
    assert.equal(params.timeoutMs, 120000)
    assert.ok(params.outputBytesCap <= 12000)
    reply({exitCode: 1, stdout:'fixture', stderr: 'error'})
  `,
  )
  for (const value of [
    '',
    null,
    [' '],
    ['a', 'b', 'c', 'd'],
    ['echo foo; echo bar'],
    ['a | b'],
    ['\n'],
    ['a'.repeat(257)],
  ])
    assert.throws(() => checkCommands(value))
  const log = []
  const checks = projectChecks(
    opts,
    ['npm run lint'],
    () => true,
    (row) => log.push(row),
  )
  const rows = await checks.done
  assert.equal(rows[0].exitCode, 1)
  assert.equal(rows[0].output, 'fixture\nerror')
  assert.equal(log.length, 2)
  assert.equal(log[0].id, log[1].id)
})

test(
  'real CLI checks collect actual exit codes and output without a model call',
  {
    skip: !process.env.TEST_CODEX,
    timeout: 20000,
  },
  async (t) => {
    const { opts, requests } = await localProvider(t, () => 'unused')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(opts.cwd + '/check.js', 'console.log("fixture ok")')
    writeFileSync(opts.cwd + '/fail.js', 'process.exit(42)')
    const checks = projectChecks(
      opts,
      ['node check.js', 'node fail.js'],
      () => true,
      () => {},
    )
    const rows = await checks.done
    assert.equal(rows[0]?.exitCode, 0, JSON.stringify(rows))
    assert.equal(rows[1]?.exitCode, 42)
    assert.match(rows[0].output, /fixture ok/)
    assert.equal(requests.length, 0)
  },
)
