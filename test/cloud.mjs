import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { createService } from '../lib/index.js'
import { fixture } from './helpers/app-server.mjs'

// Never start a real cloud job. Record all invocations, including any accidental
// fallback to app-server or a local exec, before checking the received options.
const script = `#!/usr/bin/env node
const fs=require('node:fs')
const args=process.argv.slice(2)
fs.appendFileSync('calls',JSON.stringify(args)+'\\n')
const send=e=>console.log(JSON.stringify(e))
if(args[0]!=='exec'||args[1]!=='--cloud')process.exit(1)
const input=fs.readFileSync(0,'utf8')
fs.writeFileSync('input',input)
const start=thread_id=>send({type:'thread.started',thread_id})
const done=()=>send({type:'turn.completed',usage:{input_tokens:10,output_tokens:2}})
if(input==='missing') { done(); process.exit(0) }
start('cloud_job-123')
switch(input){
  case 'running': setTimeout(()=>process.exit(1),15000); break
  case 'incomplete': break
  case 'conflict': start('unrelated_job-876'); done(); break
  case 'failed':
    console.error('private diagnostics')
    send({type:'error',message:'private endpoint'})
    send({type:'turn.failed',error:{message:'private reason'}})
    done()
    break
  default:
    send({type:'item.completed',item:{type:'agent_message',text:'Cloud result'}})
    done()
}`

function cloudService(t, transport) {
  const { cwd: project, executable } = fixture(t)
  writeFileSync(executable, script, { mode: 0o700 })
  const historyFile = project + '/history.json'
  const service = createService({
    projects: [project],
    executable,
    historyFile,
    transport,
  })
  t.after(() => service.dispose())
  const run = {
    action: 'run',
    prompt: 'test',
    cloud: 'env_mock-1',
    confirmCloud: true,
  }
  async function call(body, id = '', status = 200) {
    const res = await service.fetch(
      new Request(
        'http://localhost/api/codex?id=' + id,
        body
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ id, project, ...body }),
            }
          : {},
      ),
    )
    const data = await res.json()
    assert.equal(res.status, status, data.error)
    return { ...data, row: data.list?.find((s) => s.id === data.id) }
  }
  async function wait(
    id,
    ready = ({ row }) => row.status !== 'running' && row.status !== 'stopping',
  ) {
    for (let i = 0; i < 200; i++) {
      const result = await call(null, id)
      if (ready(result)) return result
      await delay(15)
    }
    assert.fail('CLI fixture did not reach expected state')
  }
  const calls = () =>
    existsSync(project + '/calls')
      ? readFileSync(project + '/calls', 'utf8')
          .trim()
          .split('\n')
          .map((s) => JSON.parse(s))
      : []
  return { call, run, wait, calls, historyFile, project }
}

test('cloud execution requires explicit confirmation, a clean environment ID and a new text-only task', async (t) => {
  const { run, call, calls } = cloudService(t)
  for (const invalid of [
    { confirmCloud: false },
    { confirmCloud: 'true' },
    { cloud: '' },
    { cloud: '--flag' },
    { cloud: 'env; echo' },
    { cloud: 'env\nother' },
    { cloud: 'x'.repeat(129) },
    { id: 'existing' },
    { command: 'plan' },
    { images: ['file:///tmp/private'] },
    { approvals: true },
    { fast: true },
    { goal: 'target' },
    { pluginIds: ['test@market'] },
  ]) {
    await call({ ...run, ...invalid }, '', 400)
  }
  assert.deepEqual((await call()).list, [])
  assert.deepEqual(calls(), [])
  const legacy = cloudService(t, 'exec')
  await legacy.call(run, '', 400)
  assert.deepEqual(legacy.calls(), [])
})

test('cloud execution keeps the prompt on stdin, records an ephemeral remote ID and cannot resume as a local thread', async (t) => {
  const { run, call, wait, calls, historyFile, project } = cloudService(t)
  const prompt = '--flag $(echo example)\n下一行'
  const { id } = await call({
    ...run,
    prompt,
    model: 'test-model',
    effort: 'low',
  })
  const { row, messages } = await wait(id)
  assert.equal(row.status, 'done')
  assert.equal(row.cloud, run.cloud)
  assert.equal(row.cloudThread, 'cloud_job-123')
  assert.equal(row.resumable, false)
  assert.equal(row.threadId, undefined)
  assert.equal(row.usage.total.totalTokens, 12)
  assert.equal(messages.at(-1).text, 'Cloud result')
  assert.equal(readFileSync(project + '/input', 'utf8'), prompt)
  assert.deepEqual(JSON.parse(readFileSync(historyFile, 'utf8')), [])
  await call({ action: 'run', prompt: 'local retry' }, id, 400)
  await call({ action: 'delete', confirm: true }, id, 400)
  const deleted = await call(
    { action: 'delete', confirm: true, localOnly: true },
    id,
  )
  assert.deepEqual(deleted.list, [])
  assert.deepEqual(calls(), [
    [
      'exec',
      '--cloud',
      '--env',
      run.cloud,
      '--json',
      '-m',
      'test-model',
      '-c',
      'model_reasoning_effort="low"',
      '-',
    ],
  ])
})

test('cloud errors never expose private diagnostics, trigger local retries, or claim unconfirmed success', async (t) => {
  const { run, call, wait, calls } = cloudService(t)
  const prompts = ['missing', 'incomplete', 'conflict', 'failed']
  for (const prompt of prompts) {
    const { id } = await call({ ...run, prompt })
    const { row, messages } = await wait(id)
    assert.equal(row.status, 'failed')
    assert.doesNotMatch(JSON.stringify(messages), /private/)
    assert.match(messages.at(-1).text, /Codex Cloud/)
  }
  assert.equal(calls().length, prompts.length)
})

test('stopping cloud tracking warns that remote execution may continue', async (t) => {
  const { run, call, wait, calls } = cloudService(t)
  const { id } = await call({ ...run, prompt: 'running' })
  const { row } = await wait(id, (s) => s.row.cloudThread)
  for (const action of ['queue', 'steer', 'respond']) {
    await call(
      {
        action,
        runId: row.runId,
        prompt: 'local',
        write: false,
        expectedWrite: false,
      },
      id,
      400,
    )
  }
  await call({ action: 'stop', runId: 'stale' }, id, 400)
  await call({ action: 'stop', runId: row.runId }, id)
  const final = await wait(id)
  assert.equal(final.row.status, 'stopped')
  assert.match(final.messages.at(-1).text, /停止本地跟踪/)
  assert.equal(calls().length, 1)
})
