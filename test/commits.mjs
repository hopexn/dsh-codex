import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { validateInput } from '../lib/input.js'
import { resolveCommit } from '../lib/changes.js'
import { readCommand } from '../lib/commands.js'
import { runTurn } from '../lib/app-server.js'
import { fixture, localProvider } from './helpers/app-server.mjs'

function repository({ cwd, env }) {
  const git = (...args) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
  git('init', '-q')
  return {
    git,
    commit: (title) => {
      writeFileSync(cwd + '/file.txt', title + '\n')
      git('add', 'file.txt')
      git(
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        'commit',
        '-qm',
        title,
      )
      return git('rev-parse', 'HEAD')
    },
  }
}

test('list local commit subjects, resolve exact object ids, exclude rev syntax, branches and blobs', async (t) => {
  const options = fixture(t)
  const { git, commit } = repository(options)
  assert.deepEqual(await readCommand('commits', options), { commits: [] })
  const a = commit('first'),
    b = commit('修正标题 · --base main')
  const { commits } = await readCommand('commits', options)
  assert.deepEqual(
    commits.map((r) => [r.sha, r.subject]),
    [
      [b, '修正标题 · --base main'],
      [a, 'first'],
    ],
  )
  assert.match(commits[0].date, /^\d{4}-\d\d-\d\d$/)
  git('branch', a.slice(0, 10), b)
  assert.equal(await resolveCommit(options, a.slice(0, 10).toUpperCase()), a)
  const input = { command: 'review', prompt: '/review --commit', commit: b }
  assert.doesNotThrow(() => validateInput(input, false))
  for (const commit of [
    null,
    [],
    3456789,
    'abcdef',
    'a'.repeat(65),
    '--all',
    'HEAD',
    a + '^',
    'deadbee\n',
  ]) {
    await assert.rejects(resolveCommit(options, commit))
    assert.throws(() => validateInput({ ...input, commit }, false))
  }
  await assert.rejects(
    resolveCommit(options, git('rev-parse', 'HEAD:file.txt')),
  )
  assert.throws(() => validateInput({ ...input, baseBranch: 'main' }, false))
  assert.throws(() => validateInput({ ...input, command: undefined }, false))
})

test('stop during Git resolution does not start a CLI review', async (t) => {
  const opts = fixture(t)
  const sha = repository(opts).commit('please stop')
  const job = runTurn({
    ...opts,
    command: 'review',
    commit: sha,
    prompt: '/review --commit',
    write: false,
  })
  job.stop()
  assert.deepEqual(await job.done, { status: 'stopped' })
})

test(
  'CLI receives a full commit target for an abbreviated local hash',
  { skip: !process.env.TEST_CODEX, timeout: 30000 },
  async (t) => {
    const { opts, requests } = await localProvider(t, () =>
      JSON.stringify({
        findings: [],
        overall_correctness: 'patch is correct',
        overall_explanation: 'Fixture review passed',
        overall_confidence_score: 1,
      }),
    )
    const { commit } = repository(opts)
    commit('initial')
    const sha = commit('review me')
    const job = runTurn({
      ...opts,
      command: 'review',
      commit: sha.slice(0, 8),
      prompt: '/review --commit',
      write: false,
      onEvent() {},
    })
    t.after(() => job.stop())
    assert.deepEqual(await job.done, { status: 'done' })
    assert.ok(JSON.stringify(requests[0].input).includes(sha))
  },
)
