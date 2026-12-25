const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const mode = process.env.TEST_HANDOFF || 'manual'
const full = process.env.TEST_HANDOFF_ACCESS === 'full'
let writer
const hold = Promise.withResolvers()
const verified = Promise.withResolvers()
const seen = { cx: 0, dsh: 0 }
async function respond(req, res) {
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) raw += chunk
  const data = JSON.parse(raw)
  const event = (type, body) =>
    res.write(
      'event: ' +
        type +
        '\ndata: ' +
        JSON.stringify({ type, ...body }) +
        '\n\n',
    )
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  if (req.url === '/v1/messages') {
    // Host title generation has no tools. Keep it outside the task counter.
    const step = data.tools ? ++seen.dsh : 0
    if (step === 1 || step === 4)
      assert.ok(
        raw.includes(
          'Current DSH file policy: ' +
            (full ? 'danger-full-access' : 'workspace-write'),
        ),
        'DSH must run with the selected Codex access',
      )
    if (
      step === 7 ||
      (step === 3 && ['pause', 'background', 'occupied'].includes(mode))
    )
      await hold.promise
    const tool = {
      6: [
        'todo_write',
        { todos: [{ content: '检查边界条件', status: 'in_progress' }] },
      ],
      1: ['read', { file_path: 'sum.js' }],
      2: [
        'edit',
        { file_path: 'sum.js', old_string: 'a - b', new_string: 'a + b' },
      ],
      4: [
        'write',
        {
          file_path: 'check.mjs',
          content:
            "import {sum} from './sum.js'; if(sum(1,2)!==3)throw Error();console.log('SUM_OK')",
        },
      ],
    }[step]
    if (step === 1)
      seen.plan = raw.includes('将 sum.js') && !raw.includes('请制定修复计划')
    if (step === 4)
      seen.retry = raw.includes('需要补充测试') && raw.includes('DSH_REPORT_3')
    event('message_start', {
      message: { role: 'assistant', usage: { input_tokens: 12 } },
    })
    if (tool) {
      event('content_block_start', {
        index: 0,
        content_block: {
          type: 'tool_use',
          id: 'tool_' + step,
          name: tool[0],
          input: {},
        },
      })
      event('content_block_delta', {
        index: 0,
        delta: {
          type: 'input_json_delta',
          partial_json: JSON.stringify(tool[1]),
        },
      })
    } else {
      event('content_block_start', {
        index: 0,
        content_block: { type: 'text', text: '' },
      })
      event('content_block_delta', {
        index: 0,
        delta: {
          type: 'text_delta',
          text: step ? 'DSH_REPORT_' + step : '求和测试',
        },
      })
    }
    event('content_block_stop', { index: 0 })
    event('message_delta', {
      delta: { stop_reason: tool ? 'tool_use' : 'end_turn' },
      usage: { output_tokens: 5 },
    })
    event('message_stop', {})
    res.end()
    return
  }
  const n = ++seen.cx,
    id = 'resp_' + n
  const text =
    n === 1 || n === 5
      ? '<proposed_plan>\n# 修复求和\n\n将 sum.js 中的减法改为加法，验证 1 + 2 = 3。\n</proposed_plan>'
      : n === 2 || mode === 'limit'
        ? '需要补充测试。\n[CHANGES]'
        : '已验证。\n[PASS]'
  const item = {
    id: 'msg_' + n,
    type: 'message',
    role: 'assistant',
    content: [],
  }
  event('response.created', { response: { id } })
  if (n === 2)
    seen.review = raw.includes('DSH_REPORT_3') && raw.includes('只读验收')
  if (n === 3) {
    seen.second = raw.includes('DSH_REPORT_5')
    const call = {
      type: 'function_call',
      name: 'exec_command',
      id: 'fc3',
      call_id: 'check3',
      arguments: JSON.stringify({ cmd: 'node check.mjs' }),
    }
    event('response.output_item.added', { item: { ...call, arguments: '' } })
    event('response.output_item.done', { item: call })
  } else {
    if (n === 4)
      seen.checked = data.input.some(
        (i) => i.type === 'function_call_output' && i.output.includes('SUM_OK'),
      )
    event('response.output_item.added', { item })
    event('response.output_text.delta', { delta: text })
    event('response.output_item.done', {
      item: { ...item, content: [{ type: 'output_text', text }] },
    })
  }
  if (n === 4) verified.resolve()
  event('response.completed', {
    response: { id, status: 'completed', output: [] },
  })
  res.end()
}
async function exercise(page, project, _url, cli) {
  const currentThread = () =>
    page.evaluate(async () => {
      const { list } = await (await fetch('api/codex')).json()
      const state = await (await fetch('api/codex?id=' + list[0].id)).json()
      return state.list[0].threadId
    })
  let original
  const cx = page.locator('.dscx')
  const btn = (name) => cx.getByRole('button', { name, exact: true }).first()
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })

  page.setDefaultTimeout(12000)
  try {
    await page
      .getByRole('button', { name: 'Codex', exact: true })
      .first()
      .click()
    if (mode !== 'manual') {
      await btn('Codex 设置').click()
      await btn('模型与任务').click()
      const toggle = cx.getByRole('switch', { name: '自动接力', exact: true })
      const limit = cx.getByLabel('最大返工次数', { exact: true })
      assert.equal(await limit.inputValue(), '2')
      await toggle.press('Space')
      await limit.selectOption(mode === 'zero' ? '0' : '1')
      if (mode === 'auto' && process.env.TEST_SCREENSHOTS) {
        await toggle.scrollIntoViewIfNeeded()
        await page.screenshot({
          path: process.env.TEST_SCREENSHOTS + '/auto-settings.png',
        })
      }
      await btn('返回 Codex').click()
    }
    await btn('权限').click()
    if (full) {
      await cx.getByText('完全访问', { exact: true }).first().click()
      const risk = page.getByRole('dialog', { name: '启用完全访问' })
      await risk.getByText('我了解关闭沙箱的风险').click()
      await risk.getByRole('button', { name: '启用完全访问' }).click()
    } else await cx.getByText('允许修改项目', { exact: true }).click()
    await editor.fill('请制定修复计划')
    await editor.press('Shift+Tab')
    if (mode !== 'manual') await cx.getByText(/自动接力 · /).waitFor()
    await editor.press('Enter')
    if (mode !== 'manual') {
      await editor.fill('保留草稿')
      if (mode === 'occupied') {
        await btn('转为手动').waitFor()
        await cx.getByText('DSH 执行中', { exact: true }).waitFor()
        original = await currentThread()
        assert.ok(original)
        const { openServer } = await import('../lib/app-server.js')
        writer = openServer({ ...cli, experimentalApi: true })
        await writer.call('thread/resume', { threadId: original, cwd: project })
        hold.resolve()
      }
      if (mode === 'pause') {
        await btn('转为手动').click()
        await cx.getByText(/已转为手动接力/).waitFor()
        hold.resolve()
        await btn('让 Codex 验收').waitFor()
        assert.equal(seen.cx, 1)
        return
      }
      if (mode === 'background') {
        await btn('转为手动').waitFor()
        await page
          .getByRole('button', { name: '新建会话', exact: true })
          .first()
          .click()
        await cx.waitFor({ state: 'detached' })
        hold.resolve()
        await Promise.race([
          verified.promise,
          require('node:timers/promises').setTimeout(15000, null, {
            ref: false,
          }),
        ])
        assert.equal(seen.cx, 4)
        await page
          .getByRole('button', { name: 'Codex', exact: true })
          .first()
          .click()
      }
      const passed = ['auto', 'background', 'occupied'].includes(mode)
      const label = passed ? '自动接力完成' : '已达返工上限'
      await cx.getByText(new RegExp(label)).waitFor({ timeout: 25000 })
      assert.equal(await editor.inputValue(), '保留草稿')
      assert.equal(seen.cx, mode === 'zero' ? 2 : 4)
      assert.equal(seen.dsh, mode === 'zero' ? 3 : 5)
      if (mode === 'occupied') {
        assert.equal(await currentThread(), original)
        assert.equal(await cx.getByText(/使用临时分支只读验收/).count(), 2)
      }
      assert.ok(seen.plan && seen.review)
      if (mode !== 'zero') assert.ok(seen.retry && seen.second && seen.checked)
      if (!passed) await btn('退回 DSH 修复').waitFor()
      if (process.env.TEST_SCREENSHOTS)
        await page.screenshot({
          path: process.env.TEST_SCREENSHOTS + '/' + mode + '.png',
        })
      assert.equal(seen.pageError, undefined)
      return
    }
    await btn('交给 DSH…').waitFor({ timeout: 15000 })
    await editor.fill('保留草稿')
    const confirm = () =>
      page.getByRole('button', { name: '确认', exact: true }).last().click()
    await btn('交给 DSH…').press('Enter')
    await page.getByRole('button', { name: '取消', exact: true }).last().click()
    assert.equal(seen.dsh, 0)
    await btn('交给 DSH…').click()
    await confirm()
    await btn('让 Codex 验收').waitFor()
    assert.match(
      require('node:fs').readFileSync(project + '/sum.js', 'utf8'),
      /a \+ b/,
    )
    await btn('查看执行详情').click()
    await page
      .locator('[data-rightbar-col]')
      .getByText('DSH_REPORT_3', { exact: true })
      .last()
      .waitFor()
    if (process.env.TEST_SCREENSHOTS)
      await page.screenshot({
        path: process.env.TEST_SCREENSHOTS + '/ready.png',
      })
    await btn('让 Codex 验收').click()
    await btn('退回 DSH 修复').click()
    await confirm()
    await btn('让 Codex 验收').click()
    await cx.getByText('Codex 验收通过', { exact: true }).waitFor()
    for (const k of ['plan', 'retry', 'review', 'second', 'checked'])
      assert.equal(seen[k], true, k)
    assert.equal(await editor.inputValue(), '保留草稿')
    await btn('返回独立 Codex 面板').click()
    await editor.fill('再制定一份计划')
    await editor.press('Shift+Tab')
    await editor.press('Enter')
    await btn('交给 DSH…').click()
    await confirm()
    await cx
      .getByText(/检查边界条件/)
      .first()
      .waitFor()
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 390, height: 800 })
    await editor.fill('保留中文草稿')
    await editor.dispatchEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      isComposing: true,
      bubbles: true,
    })
    assert.equal(await editor.inputValue(), '保留中文草稿')
    if (process.env.TEST_SCREENSHOTS)
      await page.screenshot({
        path: process.env.TEST_SCREENSHOTS + '/narrow.png',
      })
    await btn('停止任务').last().click()
    await confirm()
    await cx.getByText('DSH 已停止', { exact: true }).waitFor()
    assert.equal(seen.cx, 5)
    assert.equal(seen.pageError, undefined)
  } catch (e) {
    console.log((await page.locator('body').innerText()).slice(-550))
    throw e
  }
}
withDsh({
  seen,
  native: true,
  permissionMode: full ? 'read-only' : 'danger-full-access',
  chat: true,
  respond,
  exercise,
  async release() {
    hold.resolve()
    await writer?.close()
  },
})
  .then(() => console.log('PASS', seen))
  .catch((e) => {
    console.log(seen, e)
    process.exitCode = 1
  })
