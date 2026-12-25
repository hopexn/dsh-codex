const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const mode = process.env.TEST_HANDOFF || 'manual'
const direct = mode.startsWith('direct')
const taskText = '将 sum.js 中的减法改为加法，验证 1 + 2 = 3。'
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
    if (mode === 'parallel' && step === 1) await hold.promise
    if (mode === 'parallel' && step === 2) hold.resolve()
    if (mode === 'catalog' && step > 2 && raw.includes('child-probe'))
      await hold.promise
    const tool =
      mode === 'catalog'
        ? {
            1: ['timeline_tree', { action: 'start', title: '检查子任务' }],
            2: [
              'timeline_tasks',
              {
                tasks: [
                  { id: 'check', title: '检查求和函数', status: 'active' },
                ],
              },
            ],
            3: [
              'subagent',
              {
                name: 'checker',
                description: '检查求和函数',
                prompt: 'child-probe',
              },
            ],
          }[step]
        : mode === 'parallel'
          ? step && !raw.includes('tool_result')
            ? [
                'write',
                {
                  file_path: 'lane.txt',
                  content: raw.includes('任务甲') ? 'A' : 'B',
                },
              ]
            : null
          : {
              6: [
                'todo_write',
                { todos: [{ content: '检查边界条件', status: 'in_progress' }] },
              ],
              1: ['read', { file_path: 'sum.js' }],
              2: [
                'edit',
                {
                  file_path: 'sum.js',
                  old_string: 'a - b',
                  new_string: 'a + b',
                },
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
  const n = ++seen.cx + (mode === 'direct' ? 5 : direct ? 1 : 0),
    id = 'resp_' + n
  const text =
    n === 1 || n === 5
      ? '<proposed_plan>\n# 修复求和\n\n将 sum.js 中的减法改为加法，验证 1 + 2 = 3。\n</proposed_plan>'
      : mode === 'parallel'
        ? 'verified\n[PASS]'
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
    seen.review =
      (!direct || raw.includes(taskText)) &&
      raw.includes('DSH_REPORT_3') &&
      raw.includes('只读验收')
  if (n === 3 && mode !== 'parallel') {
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
      if (mode === 'budget') await cx.getByLabel('DSH Token 预算').fill('1')
      if (mode === 'auto')
        await cx.getByLabel('每百万输入 Token 单价').fill('2.5')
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
    if (mode === 'direct') {
      await editor.fill('/dsh ' + taskText)
      await editor.press('Enter')
      await cx
        .getByText(/请先选择「允许修改项目」/)
        .first()
        .waitFor()
      assert.equal(await editor.inputValue(), '/dsh ' + taskText)
      assert.equal(seen.dsh + seen.cx, 0)
    }
    await btn('权限').click()
    if (full) {
      await cx.getByText('完全访问', { exact: true }).first().click()
      const risk = page.getByRole('dialog', { name: '启用完全访问' })
      await risk.getByText('我了解关闭沙箱的风险').click()
      await risk.getByRole('button', { name: '启用完全访问' }).click()
    } else await cx.getByText('允许修改项目', { exact: true }).click()
    if (direct) {
      const review = mode !== 'direct'
      await editor.fill(taskText)
      await btn('添加').click()
      await cx
        .getByRole('button', { name: /交给 DSH/ })
        .first()
        .click()
      const check = cx.getByRole('switch', { name: 'Codex 验收' })
      assert.equal(await check.getAttribute('aria-checked'), 'false')
      await check.press('Space')
      assert.equal(await check.getAttribute('aria-checked'), 'true')
      if (mode === 'direct-menu') {
        await page.emulateMedia({
          colorScheme: 'dark',
          reducedMotion: 'reduce',
        })
        await page.setViewportSize({ width: 390, height: 800 })
        await check.scrollIntoViewIfNeeded()
        assert.ok(
          await cx
            .locator('.cx-composer-top')
            .first()
            .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        )
        if (process.env.TEST_SCREENSHOTS)
          await page.screenshot({
            path: process.env.TEST_SCREENSHOTS + '/direct-menu.png',
          })
      } else {
        await btn('退出 DSH 执行').click()
        assert.equal(await editor.inputValue(), taskText)
        await editor.fill('/dsh ' + (review ? '--review ' : '') + taskText)
      }
      const draftText = await editor.inputValue()
      await editor.dispatchEvent('keydown', {
        key: 'Enter',
        isComposing: true,
        bubbles: true,
      })
      assert.equal(await editor.inputValue(), draftText)
      assert.equal(seen.dsh, 0)
      await editor.press('Enter')
      await cx
        .getByText(review ? /自动接力完成/ : /DSH 执行完成/)
        .first()
        .waitFor({ timeout: 25000 })
      assert.equal(seen.cx, review ? 3 : 0)
      assert.equal(seen.dsh, review ? 5 : 3)
      assert.ok(seen.plan)
      assert.match(
        require('node:fs').readFileSync(project + '/sum.js', 'utf8'),
        /a \+ b/,
      )
      assert.equal(await check.count(), 0)
      if (review)
        assert.ok(seen.review && seen.retry && seen.second && seen.checked)
      else {
        assert.equal(await currentThread(), undefined)
        await cx
          .getByText(/DSH_REPORT_3/)
          .first()
          .waitFor()
        await editor.fill('/dsh --review')
        await editor.press('Enter')
        assert.equal(await check.getAttribute('aria-checked'), 'true')
        await btn('退出 DSH 执行').click()
        await editor.fill('请概括当前改动')
        await editor.press('Enter')
        await cx.getByText('已验证。', { exact: false }).first().waitFor()
        assert.ok(await currentThread())
        assert.equal(seen.dsh, 3)
      }
      assert.equal(seen.pageError, undefined)
      return
    }
    await editor.fill('请制定修复计划')
    await editor.press('Shift+Tab')
    if (mode === 'parallel') await btn('先分配任务').click()
    else if (mode !== 'manual') await cx.getByText(/自动接力 · /).waitFor()
    await editor.press('Enter')
    if (!['manual', 'parallel'].includes(mode)) {
      await editor.fill('保留草稿')
      if (mode === 'catalog') {
        await cx.locator('.timeline-dock').waitFor()
        await cx.locator('summary').filter({ hasText: '子智能体 1' }).click()
        await btn('checker').waitFor()
        if (process.env.TEST_SCREENSHOTS)
          await page.screenshot({
            path: process.env.TEST_SCREENSHOTS + '/catalog.png',
          })
        await btn('checker').click()
        await page
          .locator('[data-rightbar-col]')
          .getByText('检查求和函数', { exact: true })
          .first()
          .waitFor()
        await btn('停止任务').last().click()
        await page
          .getByRole('button', { name: '确认', exact: true })
          .last()
          .click()
        await cx.getByText('DSH 已停止', { exact: true }).waitFor()
        return
      }
      if (mode === 'budget') {
        await cx.getByText(/已达预算，停止执行/).waitFor()
        await cx.getByText('DSH 任务受阻', { exact: true }).first().waitFor()
        assert.equal(seen.cx, 2)
        assert.equal(seen.dsh, 1)
        return
      }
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
      if (mode === 'auto') await cx.getByText(/估算费用/).waitFor()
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
    if (mode === 'parallel') {
      await btn('并行工作树').press('Enter')
      await cx.getByLabel('任务 1 的范围').fill('任务甲')
      await cx.getByLabel('任务 2 的范围').fill('任务乙')
      await btn('并行执行并自动验收').click()
      await confirm()
      await cx
        .getByText('Codex 验收通过', { exact: true })
        .nth(1)
        .waitFor({ timeout: 25000 })
      const branches = await page.evaluate(async () =>
        (await (await fetch('api/codex')).json()).list.filter(
          (s) => s.relation === 'parallel',
        ),
      )
      assert.equal(branches.length, 2)
      const fs = require('node:fs')
      assert.equal(fs.existsSync(project + '/lane.txt'), false)
      assert.deepEqual(
        branches
          .map((b) => fs.readFileSync(b.project + '/lane.txt', 'utf8').trim())
          .sort(),
        ['A', 'B'],
      )
      assert.equal(await editor.inputValue(), '保留草稿')
      if (process.env.TEST_SCREENSHOTS)
        await page.screenshot({
          path: process.env.TEST_SCREENSHOTS + '/parallel.png',
        })
      await btn('任务甲').click()
      await cx.getByText('自动返工 0/1', { exact: false }).first().waitFor()
      return
    }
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
    const extra = cx.getByLabel('给 DSH 追加指令')
    await extra.fill('补充边界测试')
    await btn('追加指令').press('Enter')
    await page.waitForFunction(
      () =>
        document.querySelector('[aria-label="给 DSH 追加指令"]')?.value === '',
    )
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
  timeline: mode === 'catalog' && { autoOpenSidebar: false },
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
