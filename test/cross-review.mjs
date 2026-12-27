import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fixture, localProvider } from './helpers/app-server.mjs'
import { cliHistory } from '../lib/history.js'
import {
  crossReview,
  parseReport,
  reviewCandidates,
  reviewer,
} from '../lib/cross-review.js'

const route = { provider: 'fixture', model: 'reviewer' }
const answer = JSON.stringify({
  summary: 'done',
  findings: [{ file: 'approved.js', line: 1, issue: 'check this' }],
})
function host(prepareCall) {
  const services = {
    agentDefaultModel: { currentSelection: () => route },
    llm: { prepareCall },
  }
  return { get: (name) => services[name] }
}
async function inputs(env) {
  const cwd = env.cwd + '/project'
  mkdirSync(cwd)
  const opts = { ...env, cwd }
  execFileSync('git', ['init', '-q'], { cwd, env: env.env })
  const write = (name, contents) => writeFileSync(cwd + '/' + name, contents)
  write('approved.js', 'approved-content\n')
  write('skip.js', 'skipped-content\n')
  write('binary', Buffer.from([0, 1, 2]))
  write('too-large.txt', 'a'.repeat(26000))
  write('.env', 'hidden-content')
  write('auth.json', 'hidden-content')
  write('config.js', 'const token = "sensitive-value"')
  const preview = await reviewCandidates(opts)
  assert.equal(preview.hidden, true)
  assert.deepEqual(
    preview.files.map((f) => f.path),
    ['approved.js', 'skip.js'],
  )
  assert.doesNotMatch(JSON.stringify(preview), /hidden-content|sensitive-value/)
  const body = {
    selection: [preview.files[0].key],
    focus: 'focus',
    confirm: true,
    dsh: route,
  }
  return { opts, body, write }
}

test('cross-review checks an explicit confirmation and re-reads the selected patch and route', async (t) => {
  const { opts, body, write } = await inputs(fixture(t))
  let calls = 0
  const ctx = host(() => {
    calls++
  })
  assert.deepEqual(reviewer(ctx), route)
  assert.equal(reviewer({}), undefined)
  const review = (extra = {}, valid = () => true) =>
    crossReview(ctx, opts, { ...body, ...extra }, valid)
  for (const extra of [
    { confirm: false },
    { selection: [] },
    { selection: [...body.selection, ...body.selection] },
    { focus: 'a'.repeat(1501) },
  ])
    assert.throws(() => review(extra), /预览/)
  await assert.rejects(
    review({ dsh: { ...route, provider: 'other' } }).done,
    /已变化/,
  )
  await assert.rejects(review({}, () => false).done, /已变化/)
  write('approved.js', 'changed')
  await assert.rejects(review().done, /已变化/)
  assert.equal(calls, 0)
})

test('untrusted model text stays plain and structured findings are restricted to the verified files', () => {
  const paths = ['approved.js']
  assert.equal(parseReport('plain report', paths).plain, true)
  assert.equal(parseReport(answer, paths).findings[0].line, 1)
  for (const text of [
    '',
    answer.replace('approved.js', 'unapproved.js'),
    answer.replace(':1', ':-1'),
    '{}',
    'a'.repeat(20001),
  ])
    assert.throws(() => parseReport(text, paths))
})

test(
  'cross-review cancellation releases the job even when the provider ignores abort while preparing',
  { timeout: 6000 },
  async (t) => {
    const { opts, body } = await inputs(fixture(t))
    const started = Promise.withResolvers()
    const late = Promise.withResolvers()
    let dispatched = false
    const ctx = host((_, signal) => {
      started.resolve(signal)
      return late.promise
    })
    const job = crossReview(ctx, opts, body, () => true)
    const signal = await started.promise
    job.stop()
    await assert.rejects(job.done, /中断/)
    assert.equal(signal.aborted, true)
    late.resolve({
      stream() {
        dispatched = true
      },
    })
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(dispatched, false)
  },
)

test(
  'an unavailable DSH report preserves the Codex review, with no tool calls or persistent thread',
  {
    skip: !process.env.TEST_CODEX,
    timeout: 30000,
  },
  async (t) => {
    const { opts: env, requests } = await localProvider(t, () => answer)
    const { opts, body } = await inputs(env)
    let input
    const ctx = host(async (config) => ({
      config,
      async *stream(payload) {
        input = payload
        yield { type: 'tool-call-delta' }
      },
    }))
    const { reports } = await crossReview(ctx, opts, body, () => true).done
    assert.equal(reports[0].summary, 'done')
    assert.equal(reports[1], null)
    assert.equal(input.tools, undefined)
    assert.equal(requests.length, 1)
    for (const raw of [
      JSON.stringify(input.messages),
      JSON.stringify(requests[0].input),
    ]) {
      assert.match(raw, /approved-content/)
      assert.doesNotMatch(raw, /skipped-content|sensitive-value|hidden-content/)
    }
    assert.equal((await cliHistory(opts, new Map())).threads.length, 0)
  },
)
