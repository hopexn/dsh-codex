import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fixture, localProvider } from './helpers/app-server.mjs'
import { openServer, runTurn } from '../lib/app-server.js'

test('RPC matches concurrent calls, declines unsolicited requests and reaps timeouts', async (t) => {
  const rpc = openServer(
    fixture(
      t,
      `
    if(method==='first')send({id,method:'item/commandExecution/requestApproval',params:{}})
    if(error) {assert.equal(error.code,-32601);reply('ok')}
    if(method==='second')reply('second')
    if(method==='bad')send({id,error:{message:'denied'}})
  `,
    ),
  )
  t.after(() => rpc.close())
  assert.deepEqual(await Promise.all([rpc.call('first'), rpc.call('second')]), [
    'ok',
    'second',
  ])
  await assert.rejects(rpc.call('bad'), /denied/)
  await assert.rejects(rpc.call('wait', {}, 100), /请求超时/)
  await rpc.closed
  await assert.rejects(rpc.call('retry'))
})

function resumeScript({ model, effort = 'high' } = {}) {
  return `
  const threadId='thread',turnId='turn'
  const emit=(method,params)=>send({method,params:{threadId,turnId,...params}})
  if(method==='thread/resume'){
    assert.equal(params.threadId,threadId)
    assert.equal(params.model,${JSON.stringify(model)})
    assert.equal(params.cwd,process.cwd())
    assert.equal(params.sandbox,'read-only')
    assert.equal(params.approvalPolicy,'never')
    return reply({thread:{id:threadId},cwd:process.cwd(),approvalPolicy:'never',sandbox:{type:'readOnly'},model:'default-model'})
  }
  if(method==='turn/start'){
    assert.equal(params.sandboxPolicy.type,'readOnly')
    assert.equal(params.approvalPolicy,'never')
    assert.equal(params.effort,${JSON.stringify(effort)})
    assert.equal(params.model,${JSON.stringify(model)})
    emit('turn/started',{turn:{id:turnId}})
    reply({turn:{id:turnId,status:'inProgress'}})
    emit('turn/completed',{threadId:'subagent',turn:{id:'child',status:'completed'}})
  }
`
}
const threadFixture = resumeScript()
const resume = { threadId: 'thread', prompt: 'hello', effort: 'high' }
test('model and effort overrides reach the same resumed turn', async (t) => {
  const selection = { model: 'changed', effort: 'persistent' }
  const opts = fixture(
    t,
    resumeScript(selection) +
      "if(method==='turn/start')emit('turn/completed',{turn:{id:turnId,status:'completed'}})",
  )
  const events = []
  const outcome = await runTurn({
    ...opts,
    ...resume,
    ...selection,
    onEvent: (method, params) => events.push({ method, params }),
  }).done
  assert.deepEqual(outcome, { status: 'done' })
  assert.deepEqual(events[0], {
    method: 'dsh/thread',
    params: { threadId: 'thread', sandbox: 'read-only', ...selection },
  })
})

test('matching terminal notification is mandatory, even on zero process exit', async (t) => {
  const handle = runTurn({
    ...fixture(
      t,
      threadFixture +
        `if(method==='turn/start')process.exitCode=0,process.stdin.destroy()`,
    ),
    ...resume,
  })
  const result = await handle.done
  assert.equal(result.status, 'failed')
  assert.match(result.error, /未收到|断开/)
})

test('a full-access request cannot start a turn if the CLI reports a restricted policy', async (t) => {
  const opts = fixture(t, `
    assert.equal(method, 'thread/start')
    assert.equal(params.sandbox, 'danger-full-access')
    reply({ thread:{id:'thread'}, cwd:process.cwd(), sandbox:{type:'workspaceWrite'}, approvalPolicy:'never' })
  `)
  const events = []
  const result = await runTurn({
    ...opts, write: 'full', prompt: 'test', onEvent: (name) => events.push(name),
  }).done
  assert.equal(result.status, 'failed')
  assert.match(result.error, /未应用指定的访问权限/)
  assert.deepEqual(events, [])
})

test(
  'real CLI uses the confirmed sandbox on each turn even with IS_SANDBOX=1 and a read-only default',
  { skip: !process.env.TEST_CODEX || process.platform === 'win32', timeout: 20000 },
  async (t) => {
    const { opts } = await localProvider(t, (n) => n % 2 === 1
      ? {
          type: 'function_call', id: 'fc_' + n, call_id: 'call_' + n,
          name: 'exec_command',
          arguments: JSON.stringify({
            cmd: 'printf "%s" "$IS_SANDBOX" > ../outside/probe-' + n,
            login: false,
          }),
        }
      : '[Report](sandbox:/mnt/data/report.xlsx)')
    const cwd = opts.cwd + '/project'
    mkdirSync(cwd)
    mkdirSync(opts.cwd + '/outside')
    const config = opts.cwd + '/config.toml'
    writeFileSync(config, 'sandbox_mode = "read-only"\n' + readFileSync(config, 'utf8'))
    let threadId
    for (const [index, write] of [false, 'full', false].entries()) {
      let policy, command
      const task = runTurn({
        ...opts, cwd, write, threadId, interactive: true,
        env: { ...opts.env, IS_SANDBOX: '1' },
        prompt: 'Test the selected permission',
        onEvent(method, params) {
          if (method === 'dsh/thread') {
            threadId ||= params.threadId
            policy = params.sandbox
          }
          if (method === 'item/completed' && params.item.type === 'commandExecution')
            command = params.item
        },
      })
      t.after(() => task.stop())
      assert.deepEqual(await task.done, { status: 'done' })
      assert.ok(threadId && command)
      const path = opts.cwd + '/outside/probe-' + (2 * index + 1)
      assert.equal(policy, write === 'full' ? 'danger-full-access' : 'read-only')
      assert.equal(command.exitCode === 0, write === 'full')
      if (write === 'full') assert.equal(readFileSync(path, 'utf8'), '1')
      else assert.equal(existsSync(path), false)
    }
  },
)

test('cancellation interrupts the exact turn, ignores child threads and is idempotent', async (t) => {
  const opts = fixture(
    t,
    threadFixture +
      `
    if(method==='turn/interrupt'){
      assert.deepEqual(params,{threadId,turnId})
      reply({})
      emit('turn/completed',{turn:{id:turnId,status:'interrupted'}})
    }
  `,
  )
  const events = []
  const handle = runTurn({
    ...opts,
    ...resume,
    onEvent(method, params) {
      events.push(method)
      if (method === 'turn/started') {
        handle.stop()
        handle.stop()
      }
      if (method === 'turn/completed')
        assert.equal(params.turn.status, 'interrupted')
    },
  })
  assert.deepEqual(await handle.done, { status: 'stopped' })
  assert.deepEqual(events, ['dsh/thread', 'turn/started', 'turn/completed'])
  const early = runTurn({ ...opts, ...resume })
  early.stop()
  assert.deepEqual(await early.done, { status: 'stopped' })
})

test('unexpected permission escalation is rejected before starting a turn', async (t) => {
  const opts = fixture(
    t,
    threadFixture.replace("type:'readOnly'", "type:'workspaceWrite'"),
  )
  const outcome = await runTurn({ ...opts, ...resume }).done
  assert.equal(outcome.status, 'failed')
  assert.match(outcome.error, /访问权限/)
})

test('plan enters native collaboration mode and ordinary follow-ups leave it', async (t) => {
  for (const [command, mode] of [
    ['plan', 'plan'],
    [undefined, 'default'],
  ]) {
    const script =
      threadFixture.replace(
        "model:'default-model'",
        "model:'default-model', collaborationMode:{mode:'plan'}",
      ) +
      `
      if(method==='turn/start'){
        assert.deepEqual(params.collaborationMode,{
          mode:'${mode}',
          settings:{model:'default-model',reasoning_effort:'high',developer_instructions:null}
        })
        assert.deepEqual(params.input,[{type:'text',text:'hello'}])
        emit('turn/completed',{turn:{id:turnId,status:'completed'}})
      }
    `
    const handle = runTurn({ ...fixture(t, script), ...resume, command })
    assert.deepEqual(await handle.done, { status: 'done' })
  }
})

test('review uses inline native targets for default, branch and custom requests', async (t) => {
  for (const [prompt, target, baseBranch] of [
    ['/review', { type: 'uncommittedChanges' }],
    ['/review', { type: 'baseBranch', branch: 'origin/main' }, 'origin/main'],
    [
      '/review  检查测试覆盖 ',
      { type: 'custom', instructions: '检查测试覆盖' },
    ],
  ]) {
    const script =
      threadFixture +
      `
      assert.equal(method,'review/start')
      assert.deepEqual(params,{threadId,delivery:'inline',target:${JSON.stringify(target)}})
      emit('turn/started',{turn:{id:turnId}})
      reply({turn:{id:turnId},reviewThreadId:threadId})
      emit('turn/completed',{turn:{id:turnId,status:'completed'}})
    `
    const handle = runTurn({
      ...fixture(t, script),
      ...resume,
      command: 'review',
      prompt,
      baseBranch,
    })
    assert.deepEqual(await handle.done, { status: 'done' })
  }
})

test('blocking plan questions are shown as text without answering on behalf of the user', async (t) => {
  const script =
    threadFixture +
    `
    if(method==='turn/start'){
      send({id:42,method:'item/tool/requestUserInput',params:{threadId,turnId,questions:[
        {question:'Choose a color',options:[{label:'Blue'},{label:'Green'}]},
        {question:'Private prompt',isSecret:true},
      ]}})
    }
    if(id===42){
      assert.deepEqual(result,{answers:{}})
      emit('turn/completed',{turn:{id:turnId,status:'completed'}})
    }
  `
  const questions = []
  const handle = runTurn({
    ...fixture(t, script),
    ...resume,
    command: 'plan',
    onEvent(method, params) {
      if (method === 'dsh/question') questions.push(params)
    },
  })
  assert.deepEqual(await handle.done, { status: 'done' })
  assert.deepEqual(questions, [{ text: 'Choose a color\n- Blue\n- Green' }])
})

test('compact needs an existing thread and gets its interrupt ID from turn/started', async (t) => {
  const invalid = await runTurn({ command: 'compact' }).done
  assert.equal(invalid.status, 'failed')
  assert.match(invalid.error, /已有会话/)
  const script =
    threadFixture +
    `
    if(method==='thread/compact/start') {
      assert.deepEqual(params,{threadId})
      reply({})
      emit('turn/started',{turn:{id:turnId}})
    } else {
      assert.equal(method,'turn/interrupt')
      assert.deepEqual(params,{threadId,turnId})
      reply({})
      emit('turn/completed',{turn:{id:turnId,status:'interrupted'}})
    }
  `
  const events = []
  const handle = runTurn({
    ...fixture(t, script),
    ...resume,
    command: 'compact',
    prompt: '/compact',
    onEvent(method) {
      events.push(method)
      if (method === 'turn/started') handle.stop()
    },
  })
  assert.deepEqual(await handle.done, { status: 'stopped' })
  assert.deepEqual(events, ['dsh/thread', 'turn/started', 'turn/completed'])
})

test(
  'real CLI streams a first turn and resumes it with read-only permissions',
  { skip: !process.env.TEST_CODEX, timeout: 20000 },
  async (t) => {
    const { opts, requests } = await localProvider(
      t,
      (n) => 'fixture success ' + n,
    )
    let threadId
    for (const n of [1, 2]) {
      const events = []
      const handle = runTurn({
        ...opts,
        threadId,
        prompt: 'task ' + n,
        write: n === 1,
        effort: 'medium',
        onEvent: (method, params) => events.push({ method, params }),
      })
      t.after(() => handle.stop())
      assert.deepEqual(await handle.done, { status: 'done' })
      const init = events.find((e) => e.method === 'dsh/thread').params
      if (n === 1) threadId = init.threadId
      assert.ok(threadId)
      assert.deepEqual(init, {
        threadId,
        sandbox: n === 1 ? 'workspace-write' : 'read-only',
        model: 'gpt-5',
        effort: 'medium',
      })
      assert.equal(
        events.find((e) => e.method === 'item/agentMessage/delta').params.delta,
        'fixture success ' + n,
      )
      assert.equal(requests[n - 1].reasoning.effort, 'medium')
    }
    assert.match(JSON.stringify(requests[1].input), /fixture success 1/)
  },
)

test(
  'real CLI runs plan, leaves plan, reviews and compacts on the original thread',
  { skip: !process.env.TEST_CODEX, timeout: 25000 },
  async (t) => {
    const { opts, requests } = await localProvider(
      t,
      (n) =>
        [
          '<proposed_plan>\n# Fixture plan\n\n- Verify\n</proposed_plan>',
          'Implementation complete',
          JSON.stringify({
            findings: [],
            overall_correctness: 'patch is correct',
            overall_explanation: 'Fixture review passed',
            overall_confidence_score: 1,
          }),
          'Fixture summary',
        ][n - 1],
    )
    let threadId
    async function run(command, prompt) {
      const items = []
      const handle = runTurn({
        ...opts,
        threadId,
        command,
        prompt,
        effort: 'low',
        onEvent(method, p) {
          if (method === 'dsh/thread') threadId ||= p.threadId
          if (method === 'item/completed') items.push(p.item)
        },
      })
      t.after(() => handle.stop())
      assert.deepEqual(await handle.done, { status: 'done' })
      assert.equal(requests.at(-1).reasoning.effort, 'low')
      return items
    }
    const plan = await run('plan', 'Draft a plan')
    assert.ok(threadId)
    assert.match(plan.find((i) => i.type === 'plan').text, /Fixture plan/)
    await run(undefined, 'continue')
    assert.match(
      JSON.stringify(requests[1].input),
      /Fixture plan.*Default mode/is,
    )
    const review = await run('review', '/review')
    assert.match(
      review.find((i) => i.type === 'agentMessage').text,
      /Fixture review passed/,
    )
    const compact = await run('compact', '/compact')
    assert.ok(compact.some((i) => i.type === 'contextCompaction'))
    assert.match(
      JSON.stringify(requests[3].input),
      /Fixture review passed.*COMPACTION/is,
    )
    assert.equal(requests.length, 4)
  },
)

test('plugin mentions require a selected id, enabled installation and matching text', async (t) => {
  for (const [prompt, expected] of [
    ['use $docs', true],
    ['use $docs-more', false],
    ['removed', false],
  ]) {
    const opts = fixture(
      t,
      threadFixture +
        `
    if(method==='plugin/installed')return reply({marketplaces:[{plugins:[
      {id:'docs@local',name:'docs',installed:true,enabled:true},
      {id:'docs@other',name:'docs',installed:true,enabled:true},
      {id:'docs@disabled',name:'docs',installed:true,enabled:false}
    ]}]})
    if(method==='turn/start'){
      assert.deepEqual(params.input.slice(1),${expected}?[{type:'mention',name:'docs',path:'plugin://docs@local'}]:[])
      emit('turn/completed',{turn:{id:turnId,status:'completed'}})
    }
  `,
    )
    const result = await runTurn({
      ...opts,
      ...resume,
      prompt,
      pluginIds: ['docs@local', 'docs@disabled', 'file:///secret'],
    }).done
    assert.equal(result.status, 'done')
  }
})

const dot =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

test(
  'real CLI waits for the original answer in new and resumed default-mode chats without approvals',
  { skip: !process.env.TEST_CODEX, timeout: 20000 },
  async (t) => {
    const { opts, requests } = await localProvider(t, (n) =>
      n % 2
        ? {
            type: 'function_call',
            id: 'fc_' + n,
            call_id: 'ask_' + n,
            name: 'request_user_input',
            arguments: JSON.stringify({
              questions: [
                {
                  id: 'scope',
                  header: 'Scope',
                  question: 'Which files?',
                  options: [
                    { label: 'Docs (Recommended)', description: 'Only docs' },
                    { label: 'All', description: 'Include code' },
                  ],
                },
              ],
            }),
          }
        : 'Received',
    )
    let threadId
    for (const n of [1, 3]) {
      const ready = Promise.withResolvers()
      const job = runTurn({
        ...opts,
        threadId,
        prompt: 'Confirm the files',
        interactive: true,
        onEvent(method, params) {
          if (method === 'dsh/thread') threadId = params.threadId
          if (method === 'dsh/request') ready.resolve(params)
        },
      })
      t.after(job.stop)
      const request = await Promise.race([ready.promise, job.done])
      assert.equal(request.kind, 'question', 'CLI bypassed the question')
      assert.equal(request.questions[0].id, 'scope')
      assert.equal(requests.length, n)
      const choice = n === 1 ? 'All' : 'Docs (Recommended)'
      await job.respond(request.id, { answers: { scope: [choice] } })
      assert.deepEqual(await job.done, { status: 'done' })
      const result = requests[n].input.find(
        (i) => i.type === 'function_call_output' && i.call_id === 'ask_' + n,
      )
      assert.deepEqual(JSON.parse(result.output), {
        answers: { scope: { answers: [choice] } },
      })
    }
  },
)

test(
  'real CLI accepts images and interactive plan answers in the same turn',
  { skip: !process.env.TEST_CODEX, timeout: 15000 },
  async (t) => {
    const { opts, requests } = await localProvider(t, (n) =>
      n === 1
        ? {
            type: 'function_call',
            id: 'fc_1',
            call_id: 'call_1',
            name: 'request_user_input',
            arguments: JSON.stringify({
              questions: [
                {
                  id: 'color',
                  header: 'Color',
                  question: 'Pick one',
                  options: [
                    { label: 'Blue', description: 'First' },
                    { label: 'Red', description: 'Second' },
                  ],
                },
              ],
            }),
          }
        : 'Color chosen',
    )
    const events = []
    let answered
    const handle = runTurn({
      ...opts,
      command: 'plan',
      prompt: 'Choose a color',
      images: [dot],
      interactive: true,
      approvals: true,
      onEvent(method, p) {
        if (method.startsWith('dsh/')) events.push(method)
        if (method === 'dsh/request')
          answered = handle.respond(p.id, { answers: { color: 'Blue' } })
      },
    })
    t.after(() => handle.stop())
    assert.deepEqual(await handle.done, { status: 'done' })
    await answered
    assert.deepEqual(events, ['dsh/thread', 'dsh/request', 'dsh/resolved'])
    assert.match(JSON.stringify(requests[0].input), /input_image/)
    const result = requests[1].input.find(
      (item) => item.type === 'function_call_output',
    )
    assert.match(JSON.stringify(result), /Blue/)
  },
)

test(
  'real CLI accepts steering for the exact active turn',
  { skip: !process.env.TEST_CODEX, timeout: 15000 },
  async (t) => {
    const started = Promise.withResolvers()
    const ready = Promise.withResolvers()
    const { opts, requests } = await localProvider(t, async (n) => {
      if (n === 1) {
        started.resolve()
        await ready.promise
      }
      return 'ok'
    })
    const handle = runTurn({ ...opts, prompt: 'first' })
    t.after(() => handle.stop())
    await Promise.race([started.promise, handle.done])
    try {
      await handle.steer({ prompt: 'also check the image', images: [dot] })
    } finally {
      ready.resolve()
    }
    assert.deepEqual(await handle.done, { status: 'done' })
    assert.match(JSON.stringify(requests.at(-1).input), /also check the image/)
    assert.match(JSON.stringify(requests.at(-1).input), /input_image/)
    await assert.rejects(handle.steer({ prompt: 'late' }))
  },
)

test(
  'steer is scoped to the running turn and never retries or starts a second turn',
  { timeout: 5000 },
  async (t) => {
    const opts = fixture(
      t,
      threadFixture +
        `
    if(method==='thread/resume' || method==='turn/start')assert.equal(params.serviceTier, 'priority')
    if(method==='turn/start'){
      assert.ok(!global.started, 'steer started another turn')
      global.started=true
      assert.deepEqual(params.input, [{type:'text',text:'hello'},{type:'image',url:'${dot}'}])
    }
    if(method==='turn/steer'){
      assert.equal(params.threadId,threadId)
      assert.equal(params.expectedTurnId,turnId)
      if(params.input[0].text==='rejected')return send({id,error:{message:'late'}})
      if(params.input[0].text==='stale')return reply({turnId:'other'})
      assert.deepEqual(params.input, [{type:'image',url:'${dot}'}])
      reply({turnId})
      emit('turn/completed',{turn:{id:turnId,status:'completed'}})
    }
  `,
    )
    const ready = Promise.withResolvers()
    let resumedThread
    const handle = runTurn({
      ...opts,
      ...resume,
      images: [dot],
      fast: true,
      onEvent(method, params) {
        if (method === 'dsh/thread') resumedThread = params.threadId
        if (method === 'turn/started') ready.resolve(resumedThread)
      },
    })
    t.after(() => handle.stop())
    await assert.rejects(handle.steer({ prompt: 'too early' }))
    assert.equal(
      await Promise.race([handle.done, ready.promise]),
      resume.threadId,
    )
    await assert.rejects(handle.steer({ prompt: 'rejected' }), /late/)
    await assert.rejects(handle.steer({ prompt: 'stale' }), /未能确认/)
    await handle.steer({ prompt: '', images: [dot] })
    assert.deepEqual(await handle.done, { status: 'done' })
    await assert.rejects(handle.call('thread/read', {}))
  },
)

test(
  'pending approvals use one-time decisions and only the original grant, never client-supplied policy',
  { timeout: 5000 },
  async (t) => {
    const opts = fixture(
      t,
      threadFixture
        .replaceAll("'never'", "'on-request'")
        .replace(
          'assert.equal(params.threadId,threadId)',
          "assert.equal(params.approvalsReviewer,'user')",
        ) +
        `
    if(method==='turn/start'){
      assert.equal(params.approvalsReviewer,'user')
      assert.equal(params.serviceTier,null)
      const ask=(id,method,fields)=>send({id,method,params:{threadId,turnId,itemId:'item'+id,...fields}})
      ask(1,'item/commandExecution/requestApproval',{command:'pwd',cwd:process.cwd(),proposedExecpolicyAmendment:['sensitive']})
      emit('item/started',{item:{type:'fileChange',id:'item2',changes:[{path:'file.txt',diff:'change'}]}})
      ask(2,'item/fileChange/requestApproval',{})
      ask(3,'item/permissions/requestApproval',{permissions:{network:{enabled:true},fileSystem:null}})
      ask(4,'mcpServer/elicitation/request',{serverName:'test',mode:'form',message:'Confirm',requestedSchema:{type:'object',properties:{}},_meta:{secret:'sensitive'}})
      ask(5,'item/commandExecution/requestApproval',{command:'pwd',turnId:'other'})
      ask(6,'item/commandExecution/requestApproval',{command:'pwd',threadId:'child'})
      ask(7,'item/commandExecution/requestApproval',{command:'pwd',availableDecisions:['acceptForSession','decline']})
      ask(8,'mcpServer/elicitation/request',{mode:'url',url:'sensitive'})
      ask(9,'item/fileChange/requestApproval',{grantRoot:'/etc'})
      ask(10,'item/tool/requestUserInput',{questions:[{id:'private',isSecret:true,question:'sensitive'}]})
    }
    if (!method){
      const expected = {
        1:{decision:'accept'},2:{decision:'decline'},
        3:{permissions:{network:{enabled:true}},scope:'turn'},
        4:{action:'accept',content:{},_meta:null},
        8:{action:'decline',content:null,_meta:null},
        10:{answers:{}},
      }
      assert.deepEqual(result,expected[id]??{decision:'decline'})
      global.count=(global.count||0)+1
      if(global.count===10)emit('turn/completed',{turn:{id:turnId,status:'completed'}})
    }
  `,
    )
    const requests = [],
      resolved = []
    const ready = Promise.withResolvers()
    const handle = runTurn({
      ...opts,
      ...resume,
      interactive: true,
      approvals: true,
      fast: false,
      onEvent(method, params) {
        if (method === 'dsh/request') requests.push(params)
        if (method === 'dsh/resolved') resolved.push(params.id)
        if (requests.length === 4) ready.resolve()
      },
    })
    t.after(() => handle.stop())
    await Promise.race([ready.promise, handle.done])
    assert.deepEqual(
      requests.map((r) => r.kind),
      ['command', 'file', 'permissions', 'mcp'],
    )
    assert.doesNotMatch(JSON.stringify(requests), /sensitive/)
    assert.match(requests[1].detail, /file.txt/)
    await assert.rejects(handle.respond('1', { decision: 'accept' }))
    for (const { id, kind } of requests) {
      await assert.rejects(handle.respond(id, { decision: 'acceptForSession' }))
      await assert.rejects(
        handle.respond(id, {
          decision: 'accept',
          permissions: { fileSystem: { write: ['/'] } },
        }),
      )
      await handle.respond(id, {
        decision: kind === 'file' ? 'decline' : 'accept',
      })
      await assert.rejects(handle.respond(id, { decision: 'accept' }))
    }
    assert.deepEqual(await handle.done, { status: 'done' })
    assert.deepEqual(
      resolved,
      requests.map((r) => r.id),
    )
  },
)

test(
  'questions arriving before turn confirmation wait for an exact match and honor withdrawal',
  { timeout: 5000 },
  async (t) => {
    for (const notify of [true, false]) {
      const opts = fixture(
        t,
        threadFixture.replace(
          "emit('turn/started',{turn:{id:turnId}})",
          `
          const ask=(id,turnId)=>send({id,method:'item/tool/requestUserInput',params:{
            threadId,turnId,questions:[{id:'q',question:'question-'+id}]
          }})
          ask(41,'previous-turn')
          ask(42,turnId)
          emit('serverRequest/resolved',{requestId:42})
          ask(43,turnId)
          ${notify ? "emit('turn/started',{turn:{id:turnId}})" : ''}
          `,
        ) +
          `
          if(!method){
            if(id===41)return assert.deepEqual(result,{answers:{}})
            assert.equal(id,43)
            assert.deepEqual(result,{answers:{q:{answers:['ok']}}})
            emit('turn/completed',{turn:{id:turnId,status:'completed'}})
          }
        `,
      )
      const shown = []
      const job = runTurn({
        ...opts,
        ...resume,
        interactive: true,
        onEvent(method, p) {
          if (method !== 'dsh/request') return
          shown.push(p.questions[0].question)
          job.respond(p.id, { answers: { q: 'ok' } })
        },
      })
      t.after(job.stop)
      assert.deepEqual(await job.done, { status: 'done' })
      assert.deepEqual(shown, ['question-43'])
    }
  },
)

test(
  'async questions validate input, hide secrets and expire on CLI resolution and turn completion',
  { timeout: 5000 },
  async (t) => {
    const opts = fixture(
      t,
      threadFixture +
        `
    if(method==='turn/start'){
      const ask=(id)=>send({id,method:'item/tool/requestUserInput',params:{threadId,turnId,isBlocking:false,questions:[
        {id:'secret',isSecret:true,question:'sensitive'},
        {id:'choice',question:'Select',options:[{label:'blue'},{label:'green'}]},
        {id:'text',question:'Explain'}
      ]}})
      ask(1)
      emit('serverRequest/resolved',{requestId:1})
      ask(2)
      ask(3)
      send({id:4,method:'item/commandExecution/requestApproval',params:{threadId,turnId,command:'pwd'}})
    }
    if(!method && id===4) assert.deepEqual(result,{decision:'decline'})
    if(!method && id!==4){
      assert.equal(id,2)
      assert.deepEqual(result,{answers:{choice:{answers:['blue']},text:{answers:['ok']}}})
      emit('turn/completed',{turn:{id:turnId,status:'completed'}})
    }
  `,
    )
    const requests = [],
      resolved = []
    const ready = Promise.withResolvers()
    const handle = runTurn({
      ...opts,
      ...resume,
      interactive: true,
      onEvent(method, params) {
        if (method === 'dsh/request') requests.push(params)
        if (method === 'dsh/resolved') resolved.push(params.id)
        if (requests.length === 3) ready.resolve()
      },
    })
    t.after(() => handle.stop())
    await Promise.race([ready.promise, handle.done])
    assert.equal(requests.length, 3)
    assert.doesNotMatch(JSON.stringify(requests), /secret|sensitive/)
    assert.equal(requests[1].isBlocking, false)
    await assert.rejects(
      handle.respond(requests[0].id, { decision: 'decline' }),
    )
    const id = requests[1].id
    for (const answers of [
      { choice: 'blue' },
      { choice: 'red', text: 'ok' },
      { choice: 'blue', text: ' ', secret: 'leak' },
      { choice: 'blue', text: 'x'.repeat(4001) },
    ])
      await assert.rejects(handle.respond(id, { answers }))
    await handle.respond(id, { answers: { choice: 'blue', text: 'ok' } })
    assert.deepEqual(await handle.done, { status: 'done' })
    assert.deepEqual(
      resolved,
      requests.map((r) => r.id),
    )
    await assert.rejects(
      handle.respond(requests[2].id, { decision: 'decline' }),
    )
  },
)

test(
  'real CLI starts and continues a goal natively and drains the final response',
  { skip: !process.env.TEST_CODEX, timeout: 15000 },
  async (t) => {
    const { opts, requests } = await localProvider(t, (n) =>
      n === 2
        ? {
            type: 'function_call',
            id: 'fc_2',
            call_id: 'call_2',
            namespace: 'goals',
            name: 'update_goal',
            arguments: JSON.stringify({ status: 'complete' }),
          }
        : 'Goal response ' + n,
    )
    const turns = [],
      replies = [],
      states = []
    const handle = runTurn({
      ...opts,
      goal: 'Verify the test objective',
      prompt: '/goal must not be repeated',
      effort: 'low',
      interactive: true,
      onEvent(method, p) {
        if (method === 'thread/goal/updated') states.push(p.goal.status)
        if (method === 'turn/started') turns.push(p.turn.id)
        if (method === 'item/completed' && p.item.type === 'agentMessage')
          replies.push(p.item.text)
        if (turns.length > 2) handle.stop()
      },
    })
    t.after(() => handle.stop())
    assert.deepEqual(await handle.done, { status: 'done' })
    assert.equal(requests.length, 3)
    assert.equal(requests[0].reasoning.effort, 'low')
    assert.match(JSON.stringify(requests[0].input), /Verify the test objective/)
    assert.doesNotMatch(JSON.stringify(requests), /must not be repeated/)
    assert.equal(new Set(turns).size, 2)
    assert.equal(states[0], 'active')
    assert.equal(states.at(-1), 'complete')
    assert.deepEqual(replies, ['Goal response 1', 'Goal response 3'])
  },
)

test(
  'stopping a running goal requests a pause as well as an exact turn interruption',
  { timeout: 5000 },
  async (t) => {
    const opts = fixture(
      t,
      threadFixture +
        `
    if(method==='thread/goal/set'){
      assert.equal(params.origin,'user')
      if(params.objective) {
        assert.equal(params.status,'active')
        reply({goal:{threadId,status:'active'}})
        emit('turn/started',{turn:{id:turnId}})
      } else {
        assert.equal(params.status,'paused')
        global.paused=true
        reply({goal:{threadId,status:'paused'}})
      }
    } else {
      assert.equal(method,'turn/interrupt')
      assert.ok(global.paused)
      assert.deepEqual(params,{threadId,turnId})
      reply({})
      emit('turn/completed',{turn:{id:turnId,status:'interrupted'}})
    }
    `,
    )
    const states = []
    const handle = runTurn({
      ...opts,
      ...resume,
      goal: 'fixture',
      onEvent(method, p) {
        if (method === 'turn/started') handle.stop()
        if (method === 'thread/goal/updated') states.push(p.goal.status)
        if (method === 'turn/completed') states.push(p.turn.status)
      },
    })
    t.after(() => handle.stop())
    assert.deepEqual(await handle.done, { status: 'stopped' })
    assert.ok(states.includes('paused'))
    assert.ok(states.includes('interrupted'))
  },
)

test(
  'real CLI delivers an on-request command approval and honors an explicit decline',
  { skip: !process.env.TEST_CODEX, timeout: 15000 },
  async (t) => {
    const { opts, requests } = await localProvider(t, (n) =>
      n === 1
        ? {
            type: 'function_call',
            id: 'fc_1',
            call_id: 'call_1',
            name: 'exec_command',
            arguments: JSON.stringify({
              cmd: 'echo fixture',
              sandbox_permissions: 'require_escalated',
              justification: 'Approval test',
            }),
          }
        : 'Declined',
    )
    let question, answered
    const handle = runTurn({
      ...opts,
      prompt: 'Ask first',
      interactive: true,
      approvals: true,
      onEvent(method, p) {
        if (method === 'dsh/request') {
          question = p
          answered = handle.respond(p.id, { decision: 'decline' })
        }
      },
    })
    t.after(() => handle.stop())
    assert.deepEqual(await handle.done, { status: 'done' })
    await answered
    assert.equal(question.kind, 'command')
    assert.match(question.detail, /echo fixture/)
    const result = requests[1].input.find(
      (item) => item.type === 'function_call_output',
    )
    assert.match(JSON.stringify(result), /rejected by user/i)
  },
)

test('Timeline accepts only valid plan updates for the active Codex turn', async (t) => {
  const opts = fixture(
    t,
    `
    const threadId='thread', turnId='turn'
    if(method==='thread/start'){
      assert.equal(params.dynamicTools[0].name, 'dsh_update_plan')
      return reply({thread:{id:threadId},cwd:process.cwd(),sandbox:{type:'readOnly'},approvalPolicy:'never'})
    }
    if(method==='turn/start'){
      const turn={id:turnId,status:'inProgress'}
      reply({turn})
      send({method:'turn/started', params:{threadId,turn}})
      const call = (id, plan, extra={})=>send({id,method:'item/tool/call',
        params:{threadId,turnId,tool:'dsh_update_plan',arguments:{plan},...extra}})
      const plan=[{step:'test',status:'completed'}]
      call(101,plan,{turnId:'old'})
      call(102,plan,{threadId:'child'})
      call(103,[{step:'hidden',status:'bogus'}])
      call(104,Array(65).fill(plan[0]))
      call(105,plan)
    }
    if(id>=101 && id<=105) {
      assert.equal(result.success, id===105)
      if(id===105) send({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}})
    }
  `,
  )
  const plans = []
  const result = await runTurn({
    ...opts,
    prompt: 'test',
    timeline: true,
    interactive: true,
    onEvent(method, p) {
      if (method === 'turn/plan/updated') plans.push(p.plan)
    },
  }).done
  assert.equal(result.status, 'done')
  assert.deepEqual(plans, [[{ step: 'test', status: 'completed' }]])
})

test(
  'only read-only handoff verification can fork an occupied CLI thread',
  { skip: !process.env.TEST_CODEX, timeout: 25000 },
  async (t) => {
    const { opts, requests } = await localProvider(t, (n) =>
      n === 1 ? 'original plan' : 'verified\n[PASS]',
    )
    let threadId
    const plan = runTurn({
      ...opts,
      prompt: 'plan',
      write: true,
      onEvent(method, params) {
        if (method === 'dsh/thread') threadId = params.threadId
      },
    })
    assert.equal((await plan.done).status, 'done')
    const desktop = openServer({ ...opts, experimentalApi: true })
    t.after(() => desktop.close())
    await desktop.call('thread/resume', { threadId, cwd: opts.cwd })
    const events = []
    const review = {
      ...opts,
      threadId,
      write: false,
      prompt: 'review DSH report',
      interactive: true,
      onEvent: (method, params) => events.push({ method, params }),
    }
    for (const extra of [{}, { verifying: true, write: true }]) {
      const result = await runTurn({ ...review, ...extra }).done
      assert.match(result.error, /already has an active writer/)
    }
    const result = await runTurn({ ...review, verifying: true }).done
    assert.deepEqual(result, { status: 'done' })
    assert.equal(requests.length, 2)
    assert.match(JSON.stringify(requests[1].input), /original plan/)
    assert.match(JSON.stringify(requests[1].input), /review DSH report/)
    assert.ok(events.some((e) => e.method === 'dsh/verificationFork'))
    assert.ok(!events.some((e) => e.method === 'dsh/thread'))
    const original = await desktop.call('thread/read', {
      threadId,
      includeTurns: true,
    })
    assert.equal(original.thread.turns.length, 1)
    await desktop.close()
  },
)

test('DSH tool stages one read-only plan on its owning turn only', async (t) => {
  const opts = fixture(
    t,
    `
    const threadId='thread', turnId='turn'
    if(method==='thread/start'){
      assert.equal(params.dynamicTools[0].name,'delegate_to_dsh')
      return reply({thread:{id:threadId},cwd:process.cwd(),sandbox:{type:'readOnly'},approvalPolicy:'never'})
    }
    if(method==='turn/start'){
      assert.match(params.collaborationMode.settings.developer_instructions,/delegate_to_dsh/)
      const turn={id:turnId,status:'inProgress'}
      reply({turn})
      send({method:'turn/started', params:{threadId,turn}})
      const call=(id,extra={})=>send({id,method:'item/tool/call',
        params:{threadId,turnId,tool:'delegate_to_dsh',arguments:{task:'phase one'},...extra}})
      call(101,{turnId:'old'})
      call(102,{threadId:'child'})
      call(103,{arguments:{task:'phase one',write:true}})
      call(104)
      call(105)
    }
    if(id>=101 && id<=105) {
      assert.equal(result.success,id===104)
      if(id===105) send({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}})
    }
  `,
  )
  const calls = []
  const result = await runTurn({
    ...opts,
    write: false,
    prompt: 'test',
    command: 'plan',
    registerDsh: true,
    interactive: true,
    onEvent() {},
    onDelegate(id, task) {
      calls.push([id, task])
      return true
    },
  }).done
  assert.equal(result.status, 'done')
  assert.deepEqual(calls, [['turn', 'phase one']])
})
