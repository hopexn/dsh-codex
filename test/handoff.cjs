const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const mode = process.env.TEST_HANDOFF || 'manual'
const direct = mode.startsWith('direct')
const priorTurn = mode === 'direct' || mode === 'direct-phase'
const screenshot =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
const taskText = '按照建议执行一阶段'
const prior = '一阶段建议：修复 sum.js，二阶段再优化。'
const full = process.env.TEST_HANDOFF_ACCESS === 'full'
let writer
let beforeReviewReply
const hold = Promise.withResolvers()
const verified = Promise.withResolvers()
const seen = { cx: 0, dsh: 0 }
const report = (name) =>
  JSON.stringify({
    summary: name + '_REVIEW',
    findings: [{ file: 'sum.js', line: 1, issue: name + '_FINDING' }],
  })
async function respond(req, res) {
  if (req.url === '/v1/files') {
    req.resume()
    res.writeHead(404, { 'Content-Type': 'application/json' })
    return res.end('{}')
  }
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) raw += chunk
  const data = JSON.parse(raw)
  if (mode === 'cross') {
    seen.scope ??= []
    seen.scope.push(
      raw.includes('独立只读审查') &&
        raw.includes('只看变更') &&
        raw.includes('APPROVED_PATCH') &&
        !raw.includes('PRIVATE_PATCH') &&
        !raw.includes('SKIPPED_PATCH') &&
        !raw.includes('_FINDING'),
    )
  }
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
    const readPlan =
      data.tools &&
      !seen.planFile &&
      (direct || ['auto', 'reuse'].includes(mode))
    const readReview =
      data.tools &&
      seen.dsh === 3 &&
      !seen.reviewPath &&
      raw.includes('返工文件：')
    const step = readPlan ? -1 : readReview ? -2 : data.tools ? ++seen.dsh : 0
    const content = (data.messages || [])
      .flatMap((m) =>
        Array.isArray(m.content) ? m.content.map((b) => b.text) : [m.content],
      )
      .join('\n')
    if (readReview) {
      seen.reviewPath = JSON.parse(
        content.match(/返工文件：(".+?review-01\.md")/)[1],
      )
      assert.ok(
        !content.includes('需要补充测试') &&
          !content.includes('以下验收命令未通过'),
      )
    }
    if (mode === 'parallel' && data.tools && !raw.includes('tool_result')) {
      const file = JSON.parse(content.match(/计划文件：(".+?plan\.md")/)[1])
      const task = require('node:fs').readFileSync(file, 'utf8')
      assert.ok(task.includes(raw.includes('任务甲') ? '任务甲' : '任务乙'))
      assert.ok(!task.includes(raw.includes('任务甲') ? '任务乙' : '任务甲'))
      ;(seen.branches ||= []).push(file)
    }
    if (readPlan) {
      const file = JSON.parse(content.match(/计划文件：(".+?plan\.md")/)[1])
      assert.ok(
        !raw.includes('将 sum.js') &&
          !raw.includes(taskText) &&
          !raw.includes('PRIVATE_CONTEXT'),
      )
      assert.ok(content.includes('工作目录：'))
      seen.planFile = file
    }
    if (mode === 'cross') {
      assert.equal(data.tools, undefined)
      seen.dsh++
    }
    if (step === 1)
      seen.image = data.messages.some(
        (m) =>
          m.role === 'user' &&
          Array.isArray(m.content) &&
          m.content.some(
            (part) =>
              part.type === 'image' &&
              part.source?.type === 'base64' &&
              part.source.media_type.startsWith('image/') &&
              part.source.data.length > 50,
          ),
      )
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
    const tool = readReview
      ? ['read', { file_path: seen.reviewPath }]
      : readPlan
        ? ['read', { file_path: seen.planFile }]
        : mode === 'catalog'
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
                  {
                    todos: [{ content: '检查边界条件', status: 'in_progress' }],
                  },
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
      seen.plan =
        (seen.planFile ? raw.includes('将 sum.js') : raw.includes('plan.md')) &&
        !raw.includes('二阶段再优化') &&
        !raw.includes('请制定修复计划') &&
        !raw.includes(taskText) &&
        !raw.includes('PRIVATE_CONTEXT')
    if (step === 4)
      seen.retry =
        (mode === 'checks'
          ? raw.includes('以下验收命令未通过') && raw.includes('node check.mjs')
          : raw.includes('需要补充测试')) && raw.includes('DSH_REPORT_3')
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
          text:
            mode === 'cross'
              ? report('DSH')
              : step
                ? 'DSH_REPORT_' + step
                : '求和测试',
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
  if (mode === 'direct-semantic' && !seen.tool) {
    seen.tool = true
    const call = {
      type: 'function_call',
      name: 'delegate_to_dsh',
      id: 'fc_dsh',
      call_id: 'stage',
      arguments: JSON.stringify({ task: taskText }),
    }
    event('response.created', { response: { id: 'intent' } })
    event('response.output_item.added', { item: { ...call, arguments: '' } })
    event('response.output_item.done', { item: call })
    event('response.completed', {
      response: { id: 'intent', status: 'completed', output: [] },
    })
    return res.end()
  }
  if (mode === 'direct-clarify' && !seen.asked) {
    seen.asked = true
    event('response.created', { response: { id: 'clarify' } })
    event('response.output_item.done', {
      item: {
        type: 'message',
        id: 'msg_q',
        role: 'assistant',
        phase: 'final_answer',
        content: [{ type: 'output_text', text: '只修改加法吗？' }],
      },
    })
    event('response.completed', {
      response: { id: 'clarify', status: 'completed', output: [] },
    })
    return res.end()
  }
  const n = ++seen.cx - (priorTurn ? 1 : 0),
    id = 'resp_' + n
  if (mode === 'direct-semantic' && n === 1)
    seen.staged = raw.includes('Request staged')
  if (direct && n === 1)
    seen.brief =
      raw.includes(taskText) &&
      raw.includes('已有思路') &&
      raw.includes('验收标准') &&
      (!priorTurn || raw.includes(prior)) &&
      raw.includes('仅提取该阶段')
  beforeReviewReply?.()
  const text =
    n === 0
      ? mode === 'direct-phase'
        ? '<proposed_plan>\n# 分期方案\n' + prior + '\n</proposed_plan>'
        : prior
      : mode === 'direct-menu' && n === 2
        ? '已验证。'
        : mode === 'cross'
          ? report('CODEX')
          : mode === 'parallel' && raw.includes('互相独立、可单独测试')
            ? '{"tasks":[{"scope":"任务甲","files":[]},{"scope":"任务乙","files":[]}],"deferred":"汇总后检查接口"}'
            : n === 1 || (n === 5 && mode !== 'parallel')
              ? '<proposed_plan>\n# 修复求和\n\n将 sum.js 中的减法改为加法，验证 1 + 2 = 3。\n' +
                (mode === 'direct-image-plan'
                  ? '![example](https://example.invalid/plan.png)\n'
                  : '') +
                '</proposed_plan>'
              : mode === 'parallel' || (mode === 'checks' && n === 2)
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
      (mode !== 'checks' ||
        (raw.includes('node check.mjs') && raw.includes('MODULE_NOT_FOUND'))) &&
      (!direct || raw.includes(taskText)) &&
      raw.includes('DSH_REPORT_3') &&
      raw.includes('只读验收') &&
      raw.includes('<plan>') &&
      raw.includes('将 sum.js')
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
    response: {
      id,
      status: 'completed',
      output: [],
      usage: {
        input_tokens: 100,
        output_tokens: 10,
        total_tokens: 110,
      },
    },
  })
  res.end()
}
async function exercise(page, project, _url, cli) {
  const readUsage = () =>
    page.evaluate(async () =>
      (
        await fetch('api/codex', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'usage' }),
        })
      ).json(),
    )
  const currentThread = () =>
    page.evaluate(async () => {
      const { list } = await (await fetch('api/codex')).json()
      const state = await (await fetch('api/codex?id=' + list[0].id)).json()
      return state.list[0].threadId
    })
  async function checkWorkspace() {
    const sessionId = await page.evaluate(async () => {
      const { list } = await (await fetch('api/codex')).json()
      const state = await (await fetch('api/codex?id=' + list[0].id)).json()
      return state.list[0].handoff.sessionId
    })
    const { tables } = JSON.parse(
      require('node:fs').readFileSync(
        cli.env.DSH_HOME + '/storages/workspace.json',
        'utf8',
      ),
    )
    const owners = Object.values(tables.workspaces).filter((w) =>
      w.sessionIds.includes(sessionId),
    )
    assert.equal(
      owners.length,
      1,
      'the execution session must belong to a DSH workspace',
    )
    const [owner] = owners
    assert.equal(
      owner.path ??
        tables.environments[owner.defaultEnvironmentId].resources[0].path,
      project,
    )
  }
  let original
  const cx = page.locator('.dscx')
  const btn = (name) => cx.getByRole('button', { name, exact: true }).first()
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })
  async function previewPlan(container) {
    const draft = await editor.inputValue()
    await container
      .getByRole('button', { name: 'plan.md', exact: true })
      .press('Enter')
    if (mode === 'direct-image-plan') {
      await cx
        .locator('pre[aria-label="plan.md"]')
        .filter({ hasText: '![example]' })
        .waitFor()
      assert.equal(await page.locator('[data-plan-preview]').count(), 0)
      return
    }
    const preview = page.locator(
      '[data-plan-preview^="dsh-resource://plan-review/"]',
    )
    await preview.getByText('修复求和', { exact: true }).first().waitFor()
    await preview
      .getByText(/将 sum.js/)
      .first()
      .waitFor()
    assert.equal(await cx.locator('pre[aria-label="plan.md"]').count(), 0)
    assert.equal(await editor.inputValue(), draft)
    if (page.viewportSize().width < 768)
      await page
        .locator('[data-rightbar-col] [data-sidebar-right-toggle]')
        .click()
    await btn('返回独立 Codex 面板').click()
    assert.equal(await editor.inputValue(), draft)
  }

  page.setDefaultTimeout(12000)
  try {
    await page
      .getByRole('button', { name: 'Codex', exact: true })
      .first()
      .click()
    if (mode === 'cross') {
      const fs = require('node:fs')
      fs.appendFileSync(project + '/sum.js', '// APPROVED_PATCH\n')
      fs.appendFileSync(project + '/count.js', '// SKIPPED_PATCH\n')
      fs.writeFileSync(project + '/.env', 'X=PRIVATE_PATCH\n')
      await editor.fill('/cross-review 旧提示')
      await editor.press('Enter')
      const focus = cx.getByLabel('审查重点', { exact: true })
      await focus.fill('只看变更')
      await focus.dispatchEvent('keydown', {
        key: 'Escape',
        isComposing: true,
        bubbles: true,
      })
      assert.equal(await focus.inputValue(), '只看变更')
      await focus.press('Escape')
      assert.equal(await editor.inputValue(), '/cross-review 只看变更')
      await editor.press('Enter')
      await cx.getByRole('checkbox', { name: '选择 count.js' }).press('Space')
      const toggle = cx.getByRole('button', { name: 'sum.js 的差异' })
      await toggle.press('Enter')
      await cx
        .locator('.cx-merge-file')
        .getByText(/APPROVED_PATCH/)
        .first()
        .waitFor()
      await toggle.press('Enter')
      assert.equal(await cx.getByText(/PRIVATE_PATCH/).count(), 0)
      await btn('开始会审').click()
      await page
        .getByRole('button', { name: '取消', exact: true })
        .last()
        .click()
      assert.equal(seen.cx + seen.dsh, 0)
      await btn('开始会审').press('Enter')
      await page
        .getByRole('button', { name: '确认', exact: true })
        .last()
        .click()
      await cx.getByText('独立审查结果').waitFor({ timeout: 25000 })
      await cx.getByText('双方均提及此行').nth(1).waitFor()
      if (process.env.TEST_SCREENSHOTS)
        await page.screenshot({
          path: process.env.TEST_SCREENSHOTS + '/cross.png',
        })
      await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
      await page.setViewportSize({ width: 360, height: 740 })
      assert.ok(
        await cx
          .locator('.cx-page-scroll')
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      )
      if (process.env.TEST_SCREENSHOTS)
        await page.screenshot({
          path: process.env.TEST_SCREENSHOTS + '/cross-dark.png',
        })
      await btn('将意见加入草稿').click()
      assert.match(await editor.inputValue(), /CODEX_FINDING[\s\S]*DSH_FINDING/)
      assert.doesNotMatch(await editor.inputValue(), /^\/cross-review/)
      assert.deepEqual(seen.scope, [true, true])
      assert.equal(seen.cx, 1)
      assert.equal(seen.dsh, 1)
      assert.equal(seen.pageError, undefined)
      return
    }
    if (mode !== 'manual') {
      await editor.waitFor()
      await btn('Codex 设置').click()
      await btn('模型与任务').click()
      const toggle = cx.getByRole('switch', { name: '自动接力', exact: true })
      const limit = cx.getByLabel('最大返工次数', { exact: true })
      assert.equal(await limit.inputValue(), '2')
      if (mode === 'direct-confirm') {
        const recognition = cx.getByLabel('自然语言委派', { exact: true })
        assert.equal(await recognition.inputValue(), 'smart')
        await recognition.selectOption('confirm')
      }
      if (mode === 'checks') {
        await cx.getByRole('switch', { name: '自定义当前项目' }).press('Space')
        const invalid = cx.getByLabel('验收命令 2')
        await invalid.fill('node check.mjs | cat')
        await btn('保存验收命令').press('Enter')
        await cx.getByText(/不支持 Shell 语法/).waitFor()
        assert.ok(await invalid.evaluate((el) => el.matches(':focus')))
        assert.equal(await invalid.getAttribute('aria-invalid'), 'true')
        await invalid.fill('')
        await cx.getByLabel('验收命令 1').fill('node check.mjs')
        await btn('保存验收命令').click()
        await page
          .getByRole('button', { name: '确认', exact: true })
          .last()
          .click()
        await btn('返回 Codex').click()
        await btn('Codex 设置').click()
        await btn('模型与任务').click()
        assert.equal(
          await cx.getByLabel('验收命令 1').inputValue(),
          'node check.mjs',
        )
      }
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
      const review = mode !== 'direct-menu'
      if (priorTurn) {
        await editor.fill('PRIVATE_CONTEXT 请给出建议')
        if (mode === 'direct-phase') {
          await editor.press('Shift+Tab')
          await btn('先分配任务').click()
        }
        await editor.press('Enter')
        if (mode === 'direct-phase') await btn('按计划执行').waitFor()
        else await cx.getByText(prior).first().waitFor()
        original = await currentThread()
        assert.ok(original)
      }
      await editor.fill(taskText)
      if (!review) {
        await cx
          .locator('input[type=file]')
          .first()
          .setInputFiles({
            name: 'example.png',
            mimeType: 'image/png',
            buffer: Buffer.from(screenshot, 'base64'),
          })
        await btn('预览第 1 张图片').waitFor()
      }
      await btn('添加').click()
      await cx
        .getByRole('button', { name: /交给 DSH(?!…)/ })
        .first()
        .click()
      const check = cx.getByRole('switch', { name: 'Codex 验收' })
      assert.equal(await check.getAttribute('aria-checked'), 'true')
      await check.press('Space')
      assert.equal(await check.getAttribute('aria-checked'), 'false')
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
        await editor.fill(
          '/dsh ' + (mode === 'direct-review' ? '--review ' : '') + taskText,
        )
      }
      if (
        [
          'direct-natural',
          'direct-semantic',
          'direct-fallback',
          'direct-confirm',
        ].includes(mode)
      ) {
        await editor.fill('不要交给 DSH，你自己做')
        assert.equal(await check.count(), 0)
        const text = ['direct-natural', 'direct-confirm'].includes(mode)
          ? '将任务委派给dsh，' + taskText
          : '这个任务请 DSH 接手，' + taskText
        await editor.fill(text)
        await check.waitFor()
        await btn('退出 DSH 执行').click()
        assert.equal(await check.count(), 0)
        assert.equal(await editor.inputValue(), text)
        await editor.fill('')
        await editor.fill(text)
        await check.waitFor()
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
      if (mode === 'direct-confirm') {
        await page
          .getByRole('button', { name: '取消', exact: true })
          .last()
          .click()
        assert.equal(await editor.inputValue(), draftText)
        assert.equal(seen.dsh + seen.cx, 0)
        await editor.press('Enter')
      }
      if (
        ['direct-semantic', 'direct-fallback', 'direct-confirm'].includes(mode)
      )
        await page
          .getByRole('button', { name: '确认', exact: true })
          .last()
          .click()
      if (mode === 'direct-fallback') {
        await cx
          .getByText(/未自动派发/)
          .first()
          .waitFor()
        await btn('交给 DSH…').waitFor()
        assert.equal(seen.dsh, 0)
        return
      }
      if (mode === 'direct-clarify') {
        await cx.getByText('只修改加法吗？').first().waitFor()
        assert.equal(seen.dsh, 0)
        await cx.getByText('继续 DSH 委派').first().waitFor()
        await editor.fill('只修改加法')
        await editor.press('Enter')
      }
      await cx
        .getByText(review ? /自动接力完成/ : /DSH 执行完成/)
        .first()
        .waitFor({ timeout: 25000 })
      assert.equal(seen.cx, review ? (original ? 5 : 4) : 1)
      assert.ok(seen.brief)
      if (mode === 'direct-semantic') assert.ok(seen.staged)
      await checkWorkspace()
      const summary = cx.locator('details.cx-brief summary')
      await summary.waitFor()
      assert.equal(await summary.evaluate((e) => e.parentElement.open), false)
      await summary.press('Enter')
      assert.equal(await summary.evaluate((e) => e.parentElement.open), true)
      await summary.press('Space')
      assert.equal(await cx.locator('.cx-handoff-files').count(), 0)
      await btn('展开委派记录').press('Enter')
      await cx.getByText('计划与验收文件', { exact: true }).press('Enter')
      await previewPlan(cx)
      await btn('report-01.md').click()
      await cx
        .locator('pre[aria-label="report-01.md"]')
        .filter({ hasText: 'DSH_REPORT_3' })
        .waitFor()
      if (review) {
        await btn('review-02.md').click()
        await cx
          .locator('pre[aria-label="review-02.md"]')
          .filter({ hasText: '[PASS]' })
          .waitFor()
      }
      assert.ok(
        await cx
          .locator('.cx-handoff-files')
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      )
      await cx.getByText('计划与验收文件', { exact: true }).press('Space')
      if (original) assert.equal(await currentThread(), original)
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
        assert.ok(seen.image)
        assert.equal(await btn('预览第 1 张图片').count(), 0)
        assert.ok(await currentThread())
        await cx
          .locator('.cx-reply')
          .filter({ hasText: 'DSH_REPORT_3' })
          .waitFor()
        if (process.env.TEST_RESTART) {
          const reopened = await cli.restart()
          const result = await reopened.evaluate(async () => {
            const { list } = await (await fetch('api/codex')).json()
            const { id, project, write } = list[0]
            const url = 'api/codex?id=' + id
            const before = await (await fetch(url)).json()
            const { handoff } = before.list[0]
            const read = async (name, fileId = handoff.file.id) =>
              fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  id,
                  project,
                  expectedWrite: write,
                  handoffId: handoff.id,
                  action: 'handoffFile',
                  fileId,
                  name,
                }),
              })
            const archived = await (await read('report-01.md')).json()
            const plan = await (await read('plan.md')).json()
            const invalid = await read('../sessions.json')
            const foreign = await read('plan.md', 'other')
            const r = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id,
                project,
                handoffId: handoff.id,
                expectedWrite: write,
                action: 'handoffRecover',
              }),
            })
            const after = await r.json()
            return {
              archived: archived.text,
              plan: plan.text,
              invalid: invalid.ok,
              foreign: foreign.ok,
              folded: before.messages.some((m) => m.compactPlan),
              recoverable: handoff.recoverable,
              ok: r.ok,
              error: after.error,
              content: JSON.stringify(after.messages),
              raw: JSON.stringify(before),
            }
          })
          assert.equal(result.archived, 'DSH_REPORT_3')
          assert.match(result.plan, /修复求和/)
          assert.ok(!result.invalid && !result.foreign && result.folded)
          assert.ok(result.recoverable)
          assert.ok(
            !result.raw.includes('DSH_REPORT_3') &&
              !result.raw.includes(screenshot),
          )
          assert.ok(result.ok, result.error)
          assert.match(result.content, /DSH_REPORT_3/)
          assert.ok(
            result.content.includes(taskText) &&
              !result.content.includes(screenshot),
          )
          assert.equal(seen.cx, 1)
          assert.equal(seen.dsh, 3)
          return
        }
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
    if (['parallel', 'reuse'].includes(mode)) await btn('先分配任务').click()
    else if (mode !== 'manual') await cx.getByText(/自动接力 · /).waitFor()
    await editor.press('Enter')
    if (mode === 'reuse') {
      await btn('按计划执行').waitFor()
      await editor.fill('将任务委派给 DSH')
      await editor.press('Enter')
      await cx
        .getByText(/自动接力完成/)
        .first()
        .waitFor({ timeout: 25000 })
      assert.equal(seen.cx, 4)
      assert.ok(seen.plan && seen.review && seen.retry)
      await cx.getByText('已复用上一份计划').waitFor()
      return
    }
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
        await cx.locator('.timeline-dock').waitFor({ state: 'detached' })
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
      const passed = ['auto', 'background', 'occupied', 'checks'].includes(mode)
      const label = passed ? '自动接力完成' : '已达返工上限'
      await cx.getByText(new RegExp(label)).waitFor({ timeout: 25000 })
      assert.equal(await editor.inputValue(), '保留草稿')
      if (mode === 'checks') {
        await btn('展开委派记录').press('Enter')
        await cx
          .getByText('node check.mjs · 退出码 0', { exact: true })
          .waitFor()
        await btn('逐轮差异').press('Enter')
        const rounds = cx.getByRole('button', { name: /^第 \d+ 轮$/ })
        await rounds.nth(1).waitFor()
        await btn('check.mjs').click()
        await cx
          .locator('.cx-merge-file')
          .getByText(/SUM_OK/)
          .first()
          .waitFor()
        await rounds.first().press('Enter')
        await btn('sum.js').press('Enter')
        await cx
          .locator('.cx-merge-file')
          .getByText(/a \+ b/)
          .first()
          .waitFor()
        assert.equal(await btn('check.mjs').count(), 0)
        await btn('返回 Codex').click()
        assert.equal(await editor.inputValue(), '保留草稿')
      }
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
      if (mode === 'zero') {
        await btn('再返工并验收一次').click()
        await page
          .getByRole('button', { name: '确认', exact: true })
          .last()
          .click()
        await cx
          .getByText(/自动接力完成/)
          .first()
          .waitFor({ timeout: 20000 })
        assert.equal(seen.cx, 4)
        assert.equal(seen.dsh, 5)
      }
      if (mode === 'limit') {
        await btn('修改方案').click()
        await page
          .getByRole('button', { name: '确认', exact: true })
          .last()
          .click()
        await cx.getByText('DSH 委派已结束', { exact: true }).waitFor()
        assert.equal(await editor.inputValue(), '保留草稿')
        await cx.getByText('计划模式', { exact: true }).first().waitFor()
      }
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
      await btn('让 Codex 建议分工').press('Enter')
      await cx.getByText(/汇总后检查接口/).waitFor()
      assert.equal(seen.dsh, 0)
      await btn('填入建议').click()
      assert.equal(await cx.getByLabel('任务 1 的范围').inputValue(), '任务甲')
      await cx.getByLabel('并行总预算', { exact: true }).fill('50000')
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
      const stats = await readUsage()
      assert.equal(stats.attempts.length, 2)
      const tasks = stats.rows.filter((r) => r.source === 'DSH').map((r) => r.task)
      assert.equal(new Set(tasks).size, 2)
      assert.equal(stats.rows.filter((r) => r.stage === 'split').length, 1)
      assert.equal(new Set(seen.branches).size, 2)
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
      await btn('汇总与合并').press('Enter')
      await cx.getByText('2 个任务 · 2 项变更 · 1 个重叠文件').waitFor()
      const versions = cx.getByRole('checkbox', { name: '选择 lane.txt' })
      const first = versions.first()
      const second = versions.last()
      await first.press('Space')
      await second.press('Space')
      assert.ok(!(await first.isChecked()) && (await second.isChecked()))
      const filter = cx.getByLabel('筛选文件', { exact: true })
      await filter.fill('lane')
      await filter.dispatchEvent('keydown', {
        key: 'Escape',
        isComposing: true,
      })
      assert.equal(await versions.count(), 2)
      await btn('合并所选文件 (1)').click()
      await page
        .getByRole('button', { name: '取消', exact: true })
        .last()
        .click()
      assert.ok(!fs.existsSync(project + '/lane.txt'))
      await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
      await page.setViewportSize({ width: 390, height: 800 })
      await btn('合并所选文件 (1)').press('Enter')
      await confirm()
      await cx.getByText('本次已合并 1 个文件').waitFor()
      await cx.getByText('主工作区已有改动', { exact: true }).waitFor()
      assert.equal(
        await cx.getByText('已合并到主工作区', { exact: true }).count(),
        1,
      )
      assert.equal(fs.readFileSync(project + '/lane.txt', 'utf8').trim(), 'B')
      assert.ok(await cx.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      if (process.env.TEST_SCREENSHOTS)
        await page.screenshot({
          path: process.env.TEST_SCREENSHOTS + '/merged.png',
        })
      await btn('整体只读验收').press('Enter')
      await confirm()
      await cx.getByText('verified', { exact: false }).first().waitFor()
      await cx.getByText('上次整体验收通过').waitFor()
      assert.equal(seen.cx, 5)
      assert.equal(await editor.inputValue(), '保留草稿')
      await btn('汇总与合并').press('Enter')
      await cx.getByText('本次已合并 1 个文件').waitFor()
      await btn('返回 Codex').click()
      assert.equal(await editor.inputValue(), '保留草稿')
      await editor.fill('/parallel')
      await editor.press('Enter')
      await cx.getByText(/2 个任务 · 2 项变更/).waitFor()
      beforeReviewReply = () =>
        fs.writeFileSync(project + '/lane.txt', 'manual\n')
      await btn('整体只读验收').press('Enter')
      await confirm()
      await cx.getByText('上次整体验收未给出结论').waitFor()
      beforeReviewReply = undefined
      assert.equal(await cx.getByText('上次整体验收通过').count(), 0)
      assert.equal(fs.readFileSync(project + '/lane.txt', 'utf8'), 'manual\n')
      assert.equal(seen.cx, 6)
      await btn('汇总与合并').press('Enter')
      await cx
        .getByText(/已合并的文件有变化或差异不完整/)
        .first()
        .waitFor()
      assert.ok(await btn('整体只读验收').isDisabled())
      await btn('返回 Codex').click()
      await page.setViewportSize({ width: 1320, height: 860 })
      await btn('历史会话').click()
      await cx.getByText('任务甲', { exact: true }).first().click()
      await cx.getByText('自动返工 0/1', { exact: false }).first().waitFor()
      return
    }
    await btn('交给 DSH…').press('Enter')
    await page.getByRole('button', { name: '取消', exact: true }).last().click()
    assert.equal(seen.dsh, 0)
    await btn('交给 DSH…').click()
    await confirm()
    await btn('让 Codex 验收').waitFor()
    if (process.env.TEST_RECOVER) {
      page = await cli.restart()
      await page
        .getByRole('button', { name: 'Codex', exact: true })
        .first()
        .click()
      const pane = page.locator('.dscx')
      await pane.getByText('请制定修复计划', { exact: true }).first().click()
      await pane.getByRole('button', { name: '恢复并验收' }).click()
      await page
        .getByRole('button', { name: '确认', exact: true })
        .last()
        .click()
      await pane.getByText('Codex 要求修改', { exact: true }).waitFor()
      assert.equal(seen.cx, 2)
      assert.equal(seen.dsh, 3)
      assert.ok(seen.review)
      return
    }
    await checkWorkspace()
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
    const report = await readUsage()
    assert.deepEqual(
      report.attempts.map((a) => a.verdict),
      ['changes', 'passed'],
    )
    assert.deepEqual(
      report.rows.filter((r) => r.source === 'Codex').map((r) => r.stage),
      ['plan', 'review', 'review', 'review'],
    )
    assert.ok(report.rows.some((r) => r.stage === 'execute'))
    assert.ok(report.rows.some((r) => r.stage === 'rework'))
    await btn('返回独立 Codex 面板').click()
    await editor.fill('再制定一份计划')
    await editor.press('Shift+Tab')
    await editor.press('Enter')
    await btn('交给 DSH…').waitFor()
    const card = cx.locator('section[aria-label="DSH 执行任务"]')
    assert.equal(await card.count(), 1)
    assert.ok(
      await card.evaluate((el) => {
        const chat = el.closest('.dscx')
        const review = chat.querySelector('.cx-verification')
        const next = [...chat.querySelectorAll('.cx-ask')].at(-1)
        return [review, next].every(
          (node) =>
            node &&
            el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING,
        )
      }),
    )
    await btn('交给 DSH…').click()
    await confirm()
    await cx
      .getByText(/检查边界条件/)
      .first()
      .waitFor()
    assert.equal(await card.count(), 2)
    const old = card.first()
    await old.getByText('Codex 验收通过', { exact: true }).waitFor()
    assert.equal(await old.getByRole('button', { name: '停止任务' }).count(), 0)
    await editor.fill('预览时保留草稿')
    await previewPlan(old)
    await old.getByRole('button', { name: '展开委派记录' }).press('Enter')
    await old.getByText('计划与验收文件', { exact: true }).press('Enter')
    await old.getByRole('button', { name: 'review-02.md' }).press('Enter')
    await old.locator('pre').filter({ hasText: '[PASS]' }).waitFor()
    await old.getByText('计划与验收文件', { exact: true }).press('Space')
    if (process.env.TEST_SIDE_DSH) {
      await editor.fill('只读讨论测试范围')
      await btn('打开 Codex 只读侧聊').click()
      await cx
        .getByText(/已开启独立只读侧聊/)
        .first()
        .waitFor()
      assert.equal(await editor.inputValue(), '只读讨论测试范围')
      assert.equal(seen.cx, 5)
      return
    }
    await editor.fill('保留追加内容')
    await btn('追加给 DSH').press('Enter')
    await page.waitForFunction(
      () =>
        document.querySelector('.dscx textarea[aria-label="任务"]')?.value ===
        '',
    )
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
    await card.last().getByText('DSH 已停止', { exact: true }).waitFor()
    assert.ok(
      await card.evaluateAll(([first, second]) => {
        const next = [...document.querySelectorAll('.dscx .cx-ask')].at(-1)
        return (
          first.compareDocumentPosition(next) &
            Node.DOCUMENT_POSITION_FOLLOWING &&
          next.compareDocumentPosition(second) &
            Node.DOCUMENT_POSITION_FOLLOWING
        )
      }),
    )
    await card
      .last()
      .getByText('计划与验收文件', { exact: true })
      .press('Enter')
    await cx.getByText('历史委派', { exact: true }).press('Enter')
    await btn('清理此记录').press('Enter')
    await confirm()
    await btn('清理此记录').waitFor({ state: 'detached' })
    assert.equal(require('node:fs').existsSync(seen.reviewPath), false)
    assert.equal(await editor.inputValue(), '保留中文草稿')
    assert.equal(seen.cx, 5)
    assert.equal(await card.count(), 2)
    assert.equal(await old.locator('.cx-handoff-files').count(), 0)
    assert.equal(seen.pageError, undefined)
    if (process.env.TEST_RESTART) {
      page = await cli.restart()
      await page
        .getByRole('button', { name: 'Codex', exact: true })
        .first()
        .click()
      await page
        .locator('.dscx')
        .getByText('请制定修复计划', { exact: true })
        .first()
        .click()
      const restored = page.locator('.dscx section[aria-label="DSH 执行任务"]')
      await restored.last().getByText('DSH 已停止', { exact: true }).waitFor()
      assert.equal(await restored.count(), 2)
      await restored
        .first()
        .getByText('Codex 验收通过', { exact: true })
        .waitFor()
    }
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
