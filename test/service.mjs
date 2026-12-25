import test from 'node:test'
import assert from 'node:assert/strict'
import { createService, apply } from '../lib/index.js'
import { setTimeout as delay } from 'node:timers/promises'
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'

function requestFor(service) {
  return async (body, id = '') => {
    const init = body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
    }
    return (
      await service.fetch(
        new Request('http://localhost/api/codex?id=' + id, init || {}),
      )
    ).json()
  }
}

async function settled(call, id) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const state = await call(null, id)
    if (!state.busy) return state
    await delay(25)
  }
  assert.fail('Timed out waiting for CLI to settle')
}

test('DSH registration and workspace scope', () => {
  const routes = new Map()
  let dispose
  apply({
    inject(deps, cb) {
      assert.deepEqual(deps, ['connection', 'workspaceRegistry'])
      cb({
        effect: (fn) => {
          dispose = fn()
        },
        connection: {
          fetch: {
            register: (def) => {
              routes.set(def.path, def)
              return () => routes.delete(def.path)
            },
          },
        },
        workspaceRegistry: { list: () => [] },
      })
    },
  })
  assert.equal(routes.get('/api/codex').requestBody, 'buffered')
  assert.deepEqual(routes.get('/api/codex/models').methods, ['GET'])
  assert.deepEqual(routes.get('/api/codex/commands').methods, ['GET'])
  assert.deepEqual(routes.get('/api/codex/source').methods, ['GET'])
  assert.equal(routes.has('/api/codex/files'), false)
  assert.deepEqual(routes.get('/api/codex/account').methods, ['GET', 'POST'])
  assert.equal(routes.get('/api/codex/models').requestBody, 'buffered')
  dispose()
  assert.equal(routes.size, 0)
})

test('workspace registry environments supply project paths', async (t) => {
  const project = realpathSync(mkdtempSync(tmpdir() + '/codex-plugin-'))
  const service = createService(
    { transport: 'exec', executable: process.execPath },
    {
      list: () => [
        { id: 'legacy', path: project },
        { id: 'modern', defaultEnvironmentId: 'env-1' },
        { id: 'broken', defaultEnvironmentId: 'missing' },
      ],
      environments: {
        mainDirectory: (id) => {
          if (id !== 'env-1') throw Error('环境不可用')
          return project
        },
      },
    },
  )
  t.after(() => {
    service.dispose()
    rmSync(project, { recursive: true, force: true })
  })
  const state = await requestFor(service)()
  assert.deepEqual(state.projects, [project])
})

test('slash command routes only serve registered workspaces and known operations', async (t) => {
  const service = createService({
    projects: [process.cwd()],
    executable: process.execPath,
  })
  t.after(() => service.dispose())
  const url = new URL(
    'http://localhost/api/codex/commands?command=diff&project=/',
  )
  const get = async (method = 'GET') =>
    service.fetch(new Request(url, { method }))
  assert.match((await (await get()).json()).error, /项目不可用/)
  url.searchParams.set('project', realpathSync(process.cwd()))
  url.searchParams.set('command', 'account/logout')
  assert.equal((await get()).status, 400)
  assert.equal((await get('POST')).status, 405)
  const call = requestFor(service)
  const run = {
    action: 'run',
    project: realpathSync(process.cwd()),
    prompt: 'test',
  }
  assert.match((await call({ ...run, command: 'exec' })).error, /无效指令/)
  assert.match((await call({ ...run, command: 'compact' })).error, /已有会话/)
  assert.match(
    (await call({ ...run, action: 'fork', id: 'missing' })).error,
    /会话不可用/,
  )
  assert.deepEqual((await call()).list, [])
})

test('run, isolation, cancellation and dynamic workspace removal', async (t) => {
  const project = realpathSync(mkdtempSync(tmpdir() + '/codex-plugin-'))
  const executable = project + '/stub'
  writeFileSync(
    executable,
    `#!/bin/sh
echo '{"type":"item.completed","item":{"type":"file_change","changes":[{"kind":"update","path":"test.js"}]}}'
sleep 30
`,
    { mode: 0o700 },
  )
  let paths = [{ path: project }, { path: project + '/missing' }]
  const service = createService(
    { transport: 'exec', executable },
    { list: () => paths },
  )
  t.after(() => {
    service.dispose()
    rmSync(project, { recursive: true, force: true })
  })
  const call = requestFor(service)
  assert.deepEqual((await call()).projects, [project])
  const run = { action: 'run', project, prompt: 'test' }
  assert.ok((await call({ ...run, project: '/' })).error)
  const { id } = await call(run)
  assert.ok(id)
  assert.ok((await call(run)).error)
  assert.ok((await call({ action: 'stop', id: 'wrong' })).error)
  for (let i = 0; i < 50 && (await call(null, id)).messages.length < 2; i++)
    await delay(20)
  assert.match((await call(null, id)).messages.at(-1).text, /update  test.js/)
  await call({ action: 'stop', id })
  assert.equal((await settled(call, id)).list[0].status, 'stopped')
  paths = []
  assert.ok((await call(run)).error)
})

test('direct CLI switches model and effort on resume but keeps access fixed', async (t) => {
  const project = realpathSync(mkdtempSync(tmpdir() + '/codex project-'))
  const executable = project + '/codex test'
  const service = createService({
    transport: 'exec',
    executable,
    projects: [project],
  })
  t.after(() => {
    service.dispose()
    rmSync(project, { recursive: true, force: true })
  })
  const call = requestFor(service)
  const model = 'test-provider/model-3.5'
  const input = {
    action: 'run',
    project,
    model,
    prompt: '--flag $(echo test)\nsecond line',
  }
  assert.deepEqual((await call()).cli, { executable, available: false })
  assert.match((await call(input)).error, /未找到/)
  const thread = '01987654-1234-1234-1234-123456789abc'
  writeFileSync(
    executable,
    `#!/bin/sh
if [ "$1" = "app-server" ]; then exit 1; fi
printf '%s\\n' "$@" > args
cat > prompt
echo not-json
echo '{"type":"thread.started","thread_id":"${thread}"}'
echo '{"type":"item.started","item":{"id":"x","type":"command_execution","command":"ls"}}'
echo '{"type":"item.started","item":{"id":"y","type":"command_execution","command":"pwd"}}'
echo '{"type":"item.completed","item":{"id":"y","type":"command_execution","command":"pwd","exit_code":1,"aggregated_output":"example"}}'
echo '{"type":"item.completed","item":{"id":"x","type":"command_execution","command":"ls","exit_code":0,"aggregated_output":""}}'
echo '{"type":"item.completed","item":{"type":"agent_message","text":"完成"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":73,"cached_input_tokens":20,"output_tokens":17,"reasoning_output_tokens":4,"cache_write_input_tokens":-1,"other":"private"}}'
`,
    { mode: 0o700 },
  )
  assert.deepEqual((await call()).cli, { executable, available: true })
  for (const invalid of ['--model', 'one -c malicious', 'a'.repeat(129), {}]) {
    assert.match((await call({ ...input, model: invalid })).error, /模型/)
  }
  const { id } = await call(input)
  const first = await settled(call, id)
  assert.equal(first.list[0].model, model)
  assert.equal(first.list[0].status, 'done')
  assert.deepEqual(first.list[0].usage, {
    total: {
      totalTokens: 90,
      inputTokens: 73,
      cachedInputTokens: 20,
      outputTokens: 17,
      reasoningOutputTokens: 4,
    },
  })
  assert.equal(typeof first.list[0].updatedAt, 'number')
  assert.deepEqual(
    first.messages.map((m) => m.kind),
    ['你', '命令', '命令', '退出码 1', '退出码 0', 'Codex'],
  )
  assert.deepEqual(
    first.messages.map((m) => m.commandId),
    [undefined, 'cmd-1', 'cmd-2', 'cmd-2', 'cmd-1', undefined],
  )
  const readArgs = () =>
    readFileSync(project + '/args', 'utf8')
      .trim()
      .split('\n')
  const prefix = [
    'exec',
    '--json',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
  ]
  assert.deepEqual(readArgs(), [...prefix, '-m', model, '-'])
  assert.equal(readFileSync(project + '/prompt', 'utf8'), input.prompt)
  const next = { action: 'run', id, project, prompt: 'continue' }
  assert.match((await call({ ...next, model: '-c' })).error, /模型/)
  assert.match(
    (await call({ ...next, model: 'other', effort: 'bad effort' })).error,
    /强度/,
  )
  assert.equal((await call(null, id)).list[0].model, model)
  const changed = await call({
    ...next,
    model: 'different',
    effort: 'persistent',
    write: true,
  })
  assert.equal(changed.list[0].model, 'different')
  assert.equal(changed.list[0].effort, 'persistent')
  const second = await settled(call, id)
  assert.equal(second.list[0].model, 'different')
  assert.equal(second.list[0].effort, 'persistent')
  assert.deepEqual(second.list[0].usage, first.list[0].usage)
  assert.equal(second.list[0].write, false)
  assert.deepEqual(
    second.messages.slice(first.messages.length).map((m) => m.commandId),
    [undefined, 'cmd-3', 'cmd-4', 'cmd-4', 'cmd-3', undefined],
  )
  const args = (model, effort) => [
    ...prefix,
    '-m',
    model,
    '-c',
    'model_reasoning_effort=' + JSON.stringify(effort),
    'resume',
    thread,
    '-',
  ]
  assert.deepEqual(readArgs(), args('different', 'persistent'))
  await call({ ...next, effort: 'low' })
  await settled(call, id)
  assert.deepEqual(readArgs(), args('different', 'low'))
  await call({ ...next, model })
  await settled(call, id)
  assert.deepEqual(readArgs(), args(model, 'low'))
  await call(next)
  await settled(call, id)
  assert.deepEqual(readArgs(), args(model, 'low'))
  // This compatibility CLI has no app-server or model/list support.
  await call({ ...next, model: '', effort: '' })
  assert.equal((await settled(call, id)).list[0].status, 'done')
  assert.deepEqual(readArgs(), [...prefix, 'resume', thread, '-'])
  const update = {
    action: 'access',
    id,
    project,
    expectedWrite: false,
    write: true,
  }
  assert.match((await call({ ...update, write: 'true' })).error, /无效/)
  assert.match((await call({ ...update, project: '/' })).error, /会话不可用/)
  await call(update)
  await call({ ...next, write: true, expectedWrite: true })
  await settled(call, id)
  assert.deepEqual(readArgs(), [
    ...prefix.slice(0, -1),
    'workspace-write',
    'resume',
    thread,
    '-',
  ])
})

test('a reset uses the active project configuration and a supported default effort', async (t) => {
  const project = realpathSync(mkdtempSync(tmpdir() + '/codex-reset-'))
  const executable = project + '/stub.cjs'
  writeFileSync(
    executable,
    `#!/usr/bin/env node
    const send = e => console.log(JSON.stringify(e))
    const threadId='01987654-1234-1234-1234-123456789abc'
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {method,id,params}=JSON.parse(line)
      const reply=result=>send({id,result})
      if(method==='initialize')return reply({})
      if(method==='model/list')return reply({data:[{
        model:'small',contextWindow:1024,defaultReasoningEffort:'medium',
        supportedReasoningEfforts:[{reasoningEffort:'medium'}],
      }]})
      if(method==='config/read')
        return reply({config:{model:'large',model_reasoning_effort:'ultra'}})
      if(method==='thread/start'||method==='thread/resume')
        return reply({
          thread:{id:threadId},cwd:process.cwd(),approvalPolicy:'never',
          sandbox:{type:'readOnly'},model:params.model,reasoningEffort:'ultra',
        })
      if(method==='turn/start'){
        const turn={id:'turn',status:'completed'}
        require('node:fs').writeFileSync('turn',JSON.stringify(params))
        reply({turn})
        send({method:'turn/completed',params:{threadId,turn}})
      }
    })`,
    { mode: 0o700 },
  )
  const service = createService({ projects: [project], executable })
  t.after(() => {
    service.dispose()
    rmSync(project, { recursive: true, force: true })
  })
  const call = requestFor(service)
  const base = { action: 'run', project, prompt: 'test' }
  const { id } = await call({ ...base, model: 'custom', effort: 'low' })
  await settled(call, id)
  for (const [model, expectedModel, expectedEffort] of [
    ['', 'large', 'ultra'],
    ['small', 'small', 'medium'],
  ]) {
    await call({ ...base, id, model, effort: '', write: true })
    const {
      list: [row],
    } = await settled(call, id)
    assert.equal(row.status, 'done')
    assert.equal(row.write, false)
    const turn = JSON.parse(readFileSync(project + '/turn', 'utf8'))
    for (const source of [row, turn]) {
      assert.equal(source.model, expectedModel)
      assert.equal(source.effort, expectedEffort)
    }
  }
})

test('turn failure overrides exit code and default model omits -m', async (t) => {
  const project = realpathSync(mkdtempSync(tmpdir() + '/codex-test-'))
  const executable = project + '/stub'
  writeFileSync(
    executable,
    `#!/bin/sh
printf '%s\\n' "$@" > args
echo '{"type":"thread.started","thread_id":"01987654-1234-1234-1234-123456789abc"}'
echo '{"type":"turn.failed","error":{"message":"fixture failure"}}'
`,
    { mode: 0o700 },
  )
  const service = createService({
    transport: 'exec',
    executable,
    projects: [project],
  })
  t.after(() => {
    service.dispose()
    rmSync(project, { recursive: true, force: true })
  })
  const call = requestFor(service)
  const { id } = await call({
    action: 'run',
    project,
    prompt: 'test',
    write: true,
  })
  const result = await settled(call, id)
  assert.equal(result.list[0].status, 'failed')
  assert.equal(result.list[0].model, '')
  assert.equal(result.messages.at(-1).text, 'fixture failure')
  assert.deepEqual(
    readFileSync(project + '/args', 'utf8')
      .trim()
      .split('\n'),
    [
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--sandbox',
      'workspace-write',
      '-',
    ],
  )
})

test('single project string is a directory, never a sequence of characters', async (t) => {
  const dir = realpathSync(mkdtempSync(tmpdir() + '/project-only-'))
  const service = createService({ projects: dir })
  t.after(() => {
    service.dispose()
    rmSync(dir, { recursive: true, force: true })
  })
  const state = await requestFor(service)()
  assert.deepEqual(state.projects, [dir])
})

test('exec compatibility mode requires proof of completion even for a zero exit', async (t) => {
  const project = realpathSync(mkdtempSync(tmpdir() + '/incomplete-'))
  const executable = project + '/stub'
  writeFileSync(
    executable,
    `#!/bin/sh
cat >/dev/null
echo '{"type":"thread.started","thread_id":"01987654-1234-1234-1234-123456789abc"}'
echo '{"type":"error","message":"incomplete"}'
`,
    { mode: 0o700 },
  )
  const service = createService({
    projects: [project],
    executable,
    transport: 'exec',
  })
  t.after(() => {
    service.dispose()
    rmSync(project, { recursive: true, force: true })
  })
  const call = requestFor(service)
  const { id } = await call({ action: 'run', project, prompt: 'test' })
  assert.equal((await settled(call, id)).list[0].status, 'failed')
})
