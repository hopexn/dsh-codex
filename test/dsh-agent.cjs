// Opt-in: same TEST_DSH, TEST_PLAYWRIGHT and TEST_CODEX as test/browser.cjs.
// Exercise the real DSH agent loop, six registered tools and Codex CLI. Both
// model endpoints are synthetic and only reachable inside this fixture.
const assert = require('node:assert/strict')
const { EventEmitter, on } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { withDsh, original } = require('./helpers/dsh-agent.cjs')

const updatePrompt = '将 sum.js 的减法改为加法。'
const fixed = original.replace('a - b', 'a + b')
const seen = { count: 0 }
const requests = new EventEmitter()
const agent = on(requests, 'chat')
const cli = on(requests, 'responses')
async function next(queue) {
  const request = await Promise.race([
    queue.next(),
    wait(15000, null, { ref: false }),
  ])
  assert.ok(request, 'Fixture model request timed out')
  return request.value[0]
}

// Drive both network protocols in lockstep with the browser. No tool bodies,
// identity, task handles or DSH services are replaced or called directly.
async function respond(req, res) {
  if (
    req.method !== 'POST' ||
    !['/v1/chat/completions', '/v1/responses'].includes(req.url)
  )
    return res.writeHead(404).end()
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) raw += chunk
  const data = JSON.parse(raw)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  if (req.url === '/v1/chat/completions') {
    function reply(delta) {
      const chunk = (delta, finish_reason) =>
        res.write(
          'data: ' +
            JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) +
            '\n\n',
        )
      chunk({ role: 'assistant', ...delta }, null)
      chunk({}, delta.tool_calls ? 'tool_calls' : 'stop')
      res.end('data: [DONE]\n\n')
    }
    // Independent session-title requests do not participate in the loop.
    if (!data.tools) return reply({ content: '检查求和函数' })
    requests.emit('chat', { ...data, reply })
    return
  }
  const n = ++seen.count
  const id = 'response_' + n
  const item = {
    id: 'msg_' + n,
    type: 'message',
    role: 'assistant',
    content: [],
  }
  const event = (type, fields) =>
    res.write(
      'event: ' +
        type +
        '\ndata: ' +
        JSON.stringify({ type, ...fields }) +
        '\n\n',
    )
  event('response.created', { response: { id } })
  const input = JSON.stringify(data.input)
  if (input.includes(updatePrompt) && !input.includes('patch_sum')) {
    event('response.output_item.done', {
      item: {
        type: 'custom_tool_call',
        id: 'fixture_patch',
        call_id: 'patch_sum',
        name: 'apply_patch',
        status: 'completed',
        input: [
          '*** Begin Patch',
          '*** Update File: sum.js',
          '@@',
          '-' + original,
          '+' + fixed,
          '*** End Patch',
        ].join('\n'),
      },
    })
    event('response.completed', {
      response: { id, status: 'completed', output: [] },
    })
    return res.end()
  }
  event('response.output_item.added', { item })
  let text = ''
  function stream(delta) {
    text += delta
    event('response.output_text.delta', { delta })
  }
  function finish(delta) {
    stream(delta)
    event('response.output_item.done', {
      item: { ...item, content: [{ type: 'output_text', text }] },
    })
    event('response.completed', {
      response: { id, status: 'completed', output: [] },
    })
    res.end()
  }
  requests.emit('responses', {
    input,
    stream,
    finish,
  })
}

async function exercise(page, project) {
  seen.stage = 'send a DSH user message'
  await page
    .getByRole('textbox', { name: /描述你想要构建/ })
    .fill('交给 Codex 检查 sum.js，跟进测试建议，再做一次独立审查。')
  await page.getByRole('button', { name: '发送消息' }).click()
  let chat = await next(agent),
    calls = 0
  const names = chat.tools.map((t) => t.function.name)
  for (const suffix of ['run', 'status', 'steer', 'result', 'stop', 'review']) {
    seen.stage = 'check DSH tool visibility for codex_' + suffix
    assert.ok(names.includes('codex_' + suffix))
  }
  async function call(name, args, raw = false) {
    seen.stage = 'dispatch ' + name
    const id = 'call_' + ++calls
    chat.reply({
      tool_calls: [
        {
          index: 0,
          id,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    })
    chat = await next(agent)
    const message = chat.messages.find((m) => m.tool_call_id === id)
    assert.ok(message)
    return raw ? message.content : JSON.parse(message.content)
  }
  const ask = '检查 sum.js 的求和逻辑'
  const steer = '也验证负数输入。'
  const conclusion =
    'sum.js 使用了减法。建议将 a - b 改为 a + b，并补充负数测试。'
  const first = await call('codex_run', { prompt: ask })
  const { taskId, sessionId } = first
  assert.ok(taskId && sessionId && first.jobId)
  assert.equal(first.write, false)
  assert.equal(first.status, 'running')
  const run = await next(cli)
  assert.ok(run.input.includes(ask))
  run.stream('正在检查 sum.js。')
  const running = await call('codex_status', { taskId })
  assert.equal(running.status, 'running')
  assert.equal(running.taskId, taskId)
  seen.stage = 'match delegated task with live Codex panel'
  const list = () =>
    page.evaluate(async () => (await (await fetch('api/codex')).json()).list)
  const [row] = await list()
  assert.equal(row.id, sessionId)
  assert.equal(row.project, project)
  assert.equal(row.delegation.taskId, taskId)
  await page.getByRole('button', { name: 'Codex', exact: true }).click()
  const cx = page.locator('.dscx')
  const button = (name) => cx.getByRole('button', { name, exact: true }).first()
  await button('展开 · Codex工作区').click()
  await button('仅看 DSH 委派').click()
  await cx.getByRole('textbox', { name: /搜索会话.*任务 ID/ }).fill(taskId)
  await cx
    .locator('.cx-session-row .cx-option')
    .filter({ hasText: ask })
    .click()
  const strip = cx.locator('.cx-delegation')
  await strip.getByText('DSH 委派', { exact: true }).waitFor()
  await strip.getByText(taskId.slice(0, 8)).waitFor()
  await button('复制 DSH 任务 ID').waitFor()
  await cx.getByText('正在检查 sum.js。', { exact: true }).waitFor()
  const steered = await call('codex_steer', { taskId, prompt: steer })
  assert.equal(steered.taskId, taskId)
  await cx.getByText(steer, { exact: true }).waitFor()
  run.finish('继续检查负数。')
  const steeredTurn = await next(cli)
  assert.ok(steeredTurn.input.includes(steer))
  const result = call('codex_result', { taskId, waitMs: 12000 })
  steeredTurn.finish(conclusion)
  const done = await result
  assert.equal(done.status, 'done')
  assert.ok(done.result.includes(conclusion))
  await strip.getByText('已完成').waitFor()
  await cx.getByText(conclusion, { exact: true }).waitFor()
  if (process.env.TEST_SCREENSHOTS)
    await cx.screenshot({
      path: path.join(process.env.TEST_SCREENSHOTS, 'delegation.png'),
    })
  console.log(
    'PASS DSH chat delegates to Codex, filters history by task, steers a live turn and receives the result',
  )
  const followUp = '给出一条负数用例。'
  const continued = await call('codex_run', { taskId, prompt: followUp })
  assert.equal(continued.sessionId, sessionId)
  assert.notEqual(continued.taskId, taskId)
  const follow = await next(cli)
  assert.ok(
    follow.input.includes(followUp) && follow.input.includes(conclusion),
  )
  const stopped = await call('codex_stop', { taskId: continued.taskId })
  assert.ok(['stopping', 'stopped'].includes(stopped.status))
  const final = await call('codex_result', {
    taskId: continued.taskId,
    waitMs: 12000,
  })
  assert.equal(final.status, 'stopped')
  const old = await call('codex_result', { taskId })
  assert.ok(old.result.includes(conclusion))
  console.log(
    'PASS continuing a delegated thread and stopping only the new task',
  )
  const review = await call('codex_review', { prompt: '独立审查 sum.js' })
  assert.equal(review.kind, 'review')
  assert.equal(review.write, false)
  assert.notEqual(review.sessionId, sessionId)
  const reviewing = await next(cli)
  assert.ok(!reviewing.input.includes(conclusion))
  // End the parent turn before the independent review finishes. The native
  // DSH job notice should wake this exact conversation once, with no polling.
  seen.stage = 'wake DSH after the parent turn has finished'
  const started =
    '求和函数使用了减法。我已委派 Codex 独立审查，确认负数输入的影响。'
  chat.reply({ content: started })
  await page.getByRole('treeitem').filter({ hasText: '检查求和函数' }).click()
  await page.getByText(started, { exact: true }).waitFor()
  await page.getByRole('button', { name: '发送消息' }).waitFor()
  const explanation = 'sum(2, -3) 返回 5，预期为 -1。'
  reviewing.finish(
    JSON.stringify({
      findings: [],
      overall_correctness: 'patch is incorrect',
      overall_explanation: explanation,
      overall_confidence_score: 1,
    }),
  )
  chat = await next(agent)
  const notice = chat.messages.at(-1)
  assert.equal(notice.role, 'user')
  assert.ok(
    notice.content.includes(review.jobId) &&
      notice.content.includes(review.taskId),
  )
  const reviewed = await call('codex_result', { taskId: review.taskId })
  assert.equal(reviewed.status, 'done')
  assert.ok(reviewed.result.includes(explanation))

  const summary =
    '审查确认 sum.js 的求和逻辑有误。sum(2, -3) 得到 5，正确结果是 -1。建议将减法改为加法，并补充这个测试用例。'
  chat.reply({ content: summary })
  await page.getByText(summary, { exact: true }).waitFor()
  await page.getByRole('button', { name: '1 次工具调用', exact: true }).click()
  await page.getByRole('button', { name: /tool-jobs.*只读审查/ }).waitFor()
  if (process.env.TEST_SCREENSHOTS)
    await page.screenshot({
      path: path.join(process.env.TEST_SCREENSHOTS, 'dsh-chat.png'),
      animations: 'disabled',
    })
  assert.equal((await list()).length, 2)
  console.log(
    'PASS independent read-only review wakes the DSH conversation with a native job notice',
  )

  seen.stage = 'request a workspace edit in DSH'
  await page
    .getByRole('textbox', { name: /发消息或创建任务/ })
    .fill('请委派 Codex 修复 sum.js 求和错误。')
  await page.getByRole('button', { name: '发送消息' }).click()
  chat = await next(agent)
  assert.equal(
    chat.messages.filter(
      (m) =>
        m.role === 'user' &&
        m.content.includes('background job ' + review.jobId),
    ).length,
    1,
  )
  const writable = await call('codex_run', {
    prompt: updatePrompt,
    write: true,
  })
  assert.equal(writable.write, true)
  const editing = await next(cli)
  assert.ok(editing.input.includes('patch_sum'))
  assert.equal(fs.readFileSync(project + '/sum.js', 'utf8').trim(), fixed)
  const answer = call('codex_result', {
    taskId: writable.taskId,
    waitMs: 12000,
  })
  editing.finish('已修复。')
  assert.equal((await answer).status, 'done')
  const tasks = await call('codex_status', {})
  assert.equal(tasks.tasks.length, 4)
  chat.reply({ content: '已将 sum.js 的减法改成加法。' })
  await page
    .getByText('已将 sum.js 的减法改成加法。', { exact: true })
    .waitFor()
  seen.stage = 'enforce DSH read-only policy after a permission change'
  await page.getByRole('button', { name: /访问模式，当前/ }).click()
  await page.getByRole('menuitem', { name: '仅可查看' }).click()
  await page.getByRole('button', { name: /访问模式，当前：仅可查看/ }).waitFor()
  await page
    .getByRole('textbox', { name: /发消息或创建任务/ })
    .fill('检查只读限制。')
  await page.getByRole('button', { name: '发送消息' }).click()
  chat = await next(agent)
  const blocked = await call(
    'codex_run',
    { prompt: '执行需要写权限的任务。', write: true },
    true,
  )
  assert.match(blocked, /不允许修改项目/)
  assert.equal((await list()).length, 3)
  chat.reply({ content: '已拒绝写入。' })
  await page.getByText('已拒绝写入。', { exact: true }).waitFor()
  assert.ok(!seen.failed && !seen.pageError && seen.stream && seen.count === 6)
  console.log(
    'PASS workspace-write applies a real patch and DSH read-only blocks the next edit',
  )
}

withDsh({ chat: true, respond, seen, exercise }).catch((error) => {
  const line = error?.stack?.match(/dsh-agent\.cjs:\d+/)?.[0] || ''
  console.error('DSH chat check failed at step', seen.stage, line)
  process.exitCode = 1
})
