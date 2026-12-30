// DSH desktop component integration, in the disposable workspace only.
const assert = require('node:assert/strict')
const path = require('node:path')
const { withDsh, original } = require('./helpers/dsh-agent.cjs')
const { checkButtonRow } = require('./helpers/layout.cjs')
const seen = { calls: 0 }
const finishPlan = Promise.withResolvers()
const commands = ['cat sum.js', 'grep -n export sum.js count.js']
async function respond(req, res) {
  if (req.url !== '/v1/responses') return res.writeHead(404).end()
  for await (const chunk of req) void chunk
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const emit = (type, fields) =>
    res.write(
      'event: ' +
        type +
        '\ndata: ' +
        JSON.stringify({ type, ...fields }) +
        '\n\n',
    )
  const n = seen.calls++
  const id = 'resp_' + n
  emit('response.created', { response: { id } })
  if (n <= 1) {
    if (n === 1) await finishPlan.promise
    const item = {
      type: 'function_call',
      id: 'plan' + n,
      call_id: 'plan-update-' + n,
      name: 'dsh_update_plan',
      arguments: JSON.stringify({
        plan: [
          { step: '检查求和逻辑', status: 'completed' },
          { step: '验证输出', status: n === 0 ? 'inProgress' : 'completed' },
        ],
      }),
    }
    emit('response.output_item.added', { item: { ...item, arguments: '' } })
    emit('response.output_item.done', { item })
  } else if (commands.length) {
    const item = {
      type: 'function_call',
      id: 'fc' + n,
      call_id: 'c' + n,
      name: 'exec_command',
      arguments: JSON.stringify({ cmd: commands.shift() }),
    }
    emit('response.output_item.added', { item: { ...item, arguments: '' } })
    emit('response.output_item.done', { item })
  } else if (n === 5) {
    emit('response.output_item.done', {
      item: {
        type: 'custom_tool_call',
        id: 'ct',
        call_id: 'patch',
        name: 'apply_patch',
        status: 'completed',
        input: [
          '*** Begin Patch',
          '*** Update File: sum.js',
          '@@',
          '-' + original,
          '+' + original.replace('a - b', 'a + b'),
          '*** End Patch',
        ].join('\n'),
      },
    })
  } else if (n === 6) {
    const args = {
      cmd: 'echo fixture',
      sandbox_permissions: 'require_escalated',
      justification: '验证审批展示',
    }
    emit('response.output_item.done', {
      item: {
        type: 'function_call',
        id: 'fn' + n,
        call_id: 'c' + n,
        name: 'exec_command',
        arguments: JSON.stringify(args),
      },
    })
  } else {
    const item = {
      type: 'message',
      id: 'done',
      role: 'assistant',
      phase: 'final_answer',
      content: [],
    }
    const text =
      n > 4
        ? '补丁已完成。'
        : '**结果**\n\n|文件|状态|\n|---|---|\n|测试|完成|\n\n[查看源码](sum.js#L1) [实验代码](storage_experiment.py#L826) [查看页面](http://127.0.0.1:1/fixture)\n\n```js\nconst n = 1\n```'
    emit('response.output_item.added', { item })
    emit('response.output_text.delta', { delta: text })
    emit('response.output_item.done', {
      item: { ...item, content: [{ type: 'output_text', text }] },
    })
  }
  emit('response.completed', {
    response: { id, status: 'completed', output: [] },
  })
  res.end()
}
async function checkHostFonts(page, cx, input) {
  const button = (name) =>
    page.getByRole('button', { name, exact: true }).first()
  const draft = '调整字体时保留草稿\n'.repeat(4)
  await input.fill(draft)
  const previousHeight = await input.evaluate((el) => el.clientHeight)
  await button('账号菜单').click()
  await page.getByText('设置', { exact: true }).last().click()
  await button('通用设置').click()
  await button('增大字号').click()
  await button('更多字体设置').click()
  await button('增大代码字号').click()
  for (const [name, family] of [
    ['正文字体', 'Georgia'],
    ['代码字体', 'Menlo'],
  ]) {
    const field = page.getByRole('textbox', { name, exact: true })
    await field.fill(family)
    await field.press('Enter')
  }
  await page.keyboard.press('Escape')
  assert.equal(await input.inputValue(), draft)
  assert.ok(
    await input.evaluate(
      (el, height) =>
        el.clientHeight === el.scrollHeight && el.clientHeight > height,
      previousHeight,
    ),
  )
  const check = async (selector, variable, family) => {
    const { actual, expected, font } = await cx
      .locator(selector)
      .first()
      .evaluate(
        (el, name) => ({
          expected: getComputedStyle(document.body)
            .getPropertyValue(name)
            .trim(),
          actual: getComputedStyle(el).fontSize,
          font: getComputedStyle(el).fontFamily,
        }),
        variable,
      )
    assert.equal(actual, expected, selector)
    assert.match(font, family, selector)
  }
  await check('.cx-project', '--dsw-font-xs-13-font-size', /^Georgia,/)
  for (const selector of ['.cx-ask', '.cx-markdown p', '.cx-prompt textarea'])
    await check(selector, '--dsh-content-font-size', /^Georgia,/)
  for (const selector of ['.cx-markdown pre code', '[data-terminal-output]'])
    await check(selector, '--dsh-code-font-size', /^Menlo,/)
  await input.fill('')
}

async function checkMobileHeader(page, cx, input, shot) {
  const desktop = page.viewportSize()
  const opener = page.locator('[data-sidebar-opener]')
  const picker = cx.getByRole('button', { name: '展开 · Codex工作区' })
  const name = cx.locator('.cx-bar .cx-project .cx-crop')
  const draft = '展开工作区时保留中文草稿'
  await input.fill(draft)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  for (const width of [392, 320, 480, 740]) {
    await page.setViewportSize({ width, height: 850 })
    await opener.click({ trial: true })
    await cx.getByRole('button', { name: '最近差异' }).click({ trial: true })
    const sidebar = await opener.boundingBox()
    const aligned = await cx.locator('.cx-bar button').evaluateAll(
      (buttons, box) => {
        let end = box.x + box.width
        const center = box.y + box.height / 2
        return buttons.every((button) => {
          const r = button.getBoundingClientRect()
          const fits = r.left >= end && r.width >= 24 && r.right <= innerWidth
          end = r.right
          return fits && Math.abs(r.y + r.height / 2 - center) < 2
        })
      },
      sidebar,
    )
    assert.ok(aligned, width + 'px 顶栏应与侧栏开关同行且互不重叠')
    const project = await name.boundingBox()
    const actions = await cx.locator('.cx-bar .cx-actions').boundingBox()
    assert.ok(project && project.x >= sidebar.x + sidebar.width)
    assert.ok(project.x + project.width <= actions.x)
    if (process.env.TEST_SCREENSHOTS) {
      await page.mouse.move(width / 2, 100)
      await shot('header-' + width, { x: 0, y: 0, width, height: 54 })
    }
    if (width === 320) {
      await opener.click()
      await page
        .locator('[data-sidebar-drawer]:not([data-sidebar-collapsed])')
        .waitFor()
      await page.keyboard.press('Escape')
      await picker.click({ trial: true })
      await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
      await picker.press('Enter')
      const menu = cx.getByRole('dialog', { name: 'Codex工作区' })
      await menu.waitFor()
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      assert.ok(await picker.evaluate((el) => el === document.activeElement))
    }
  }
  await page.setViewportSize(desktop)
  await page.emulateMedia({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  assert.equal(await input.inputValue(), draft)
  await input.fill('')
}

async function exercise(page, project) {
  require('node:fs').writeFileSync(
    path.join(project, 'intro.md'),
    '# Native document preview\n',
  )
  const cx = page.locator('.dscx:not(.cx-host-settings)')
  const by = (name, role = 'button') =>
    cx.getByRole(role, { name, exact: true }).first()
  const shot = async (name, clip) => {
    if (process.env.TEST_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        clip,
        path: path.join(process.env.TEST_SCREENSHOTS, name + '.png'),
      })
  }
  seen.stage = 'global preferences'
  await page.getByRole('button', { name: '账号菜单' }).click()
  await page.getByText('设置', { exact: true }).last().click()
  await page.getByRole('button', { name: 'Codex', exact: true }).last().click()
  const global = page.locator('.cx-host-settings')
  await global.getByRole('switch', { name: '首页显示最近会话' }).click()
  assert.doesNotMatch(await global.innerText(), /字体|字号/)
  await page.keyboard.press('Escape')
  seen.stage = 'preferences'
  await by('Codex 设置').click()
  const sw = by('首页显示最近会话', 'switch')
  assert.equal(await sw.getAttribute('aria-checked'), 'false')
  await sw.click()
  await shot('host-prefs')
  await by('恢复默认设置').click()
  await page
    .getByRole('dialog', { name: '确认操作' })
    .getByText('取消', { exact: true })
    .click()
  await by('返回 Codex').click()
  seen.stage = 'risk'
  const full = async () => {
    await by('权限').click()
    await cx.getByText('完全访问', { exact: true }).first().click()
  }
  await full()
  const risk = page.getByRole('dialog', { name: '启用完全访问' })
  const confirm = risk.getByRole('button', { name: '启用完全访问' })
  assert.ok(await confirm.isDisabled())
  const desktop = page.viewportSize()
  await page.setViewportSize({ width: 320, height: 800 })
  await checkButtonRow(risk, '取消', '启用完全访问')
  await risk.getByText('取消', { exact: true }).click()
  await page.setViewportSize(desktop)
  assert.equal(await by('权限').innerText(), '只读')
  await full()
  await risk.getByText('我了解关闭沙箱的风险').click()
  await confirm.click()
  assert.equal(await by('权限').innerText(), '完全访问')
  await by('权限').click()
  await cx.locator('.cx-access-menu').getByText('只读', { exact: true }).click()
  assert.equal(await by('权限').innerText(), '只读')
  seen.stage = 'photo'
  await cx
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'test.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK2cAAAAASUVORK5CYII=',
        'base64',
      ),
    })
  await by('预览第 1 张图片').click()
  await page.getByRole('button', { name: '关闭图片预览' }).first().click()
  await by('移除第 1 张图片').click()
  const drag = await page.evaluateHandle(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['not an image'], 'bad.txt', { type: 'text/plain' }))
    return dt
  })
  const field = by('任务', 'textbox')
  await field.dispatchEvent('dragenter', { dataTransfer: drag })
  await page.locator('.cx-host-drop [data-drop-zone]').waitFor()
  await field.dispatchEvent('drop', { dataTransfer: drag })
  await cx
    .getByText('请选择 PNG、JPEG 或 WebP 图片。', { exact: true })
    .waitFor()
  assert.equal(await cx.locator('.cx-attachments img').count(), 0)
  await drag.dispose()
  seen.stage = 'history'
  await cx.locator('.cx-history-pane').waitFor()
  await by('正文搜索', 'tab').click()
  await cx.getByRole('tabpanel', { name: '正文搜索' }).waitFor()
  await by('插件会话', 'tab').click()
  await page.keyboard.press('Escape')
  seen.stage = 'model'
  await by('模型和思考强度').click()
  await by('选择模型').click()
  const search = by('搜索模型', 'textbox')
  await search.fill('no-such-model')
  await search.fill('')
  await cx.locator('.cx-model-list [role=menuitem]').first().click()
  await page.keyboard.press('Escape')
  seen.stage = 'document'
  const right = page.locator('[data-cx-sidebar]')
  await by('DSH 文件管理').click()
  await right.getByText('intro.md', { exact: true }).first().click()
  await right
    .getByText(/Native document preview/)
    .first()
    .waitFor()
  await by('DSH 浏览器').click()
  await right.getByRole('button', { name: '后退' }).waitFor()
  await page.locator('[data-cx-sidebar] [data-sidebar-right-toggle]').click()
  seen.stage = 'messages'
  const input = by('任务', 'textbox')
  const sessionRows = () => page.locator('[data-row-key^="session:"]').evaluateAll(
    rows => rows.map(row => row.dataset.rowKey),
  )
  const beforeTimeline = await sessionRows()
  await input.fill('检查 sum.js')
  await input.press('Enter')
  seen.stage = 'native timeline live progress'
  const dock = cx.locator('.timeline-dock')
  const meter = dock.getByRole('progressbar')
  const tree = cx.locator('.cx-timeline-panel .dsh-timeline[data-timeline-dock-open=true]')
  await dock.getByText('50.00%').waitFor({ timeout: 20000 })
  await tree.getByText('验证输出', { exact: true }).waitFor()
  assert.ok(
    await cx.locator('.cx-workspace > .cx-history-pane').isVisible(),
    '时间线自动展开时应保留固定的工作区',
  )
  assert.deepEqual(await sessionRows(), beforeTimeline)
  const task = tree.locator('.timeline-task').filter({ hasText: '验证输出' })
  await task.locator('[data-task-id]').getByText('进行中').waitFor()
  const treeId = await task
    .locator('[data-tree-id]')
    .getAttribute('data-tree-id')
  assert.ok(treeId)
  assert.equal(await meter.getAttribute('aria-valuenow'), '50')
  assert.equal(await meter.getAttribute('aria-valuemax'), '100')
  assert.equal(await meter.getAttribute('data-segmented'), 'true')
  assert.equal(await cx.locator('.cx-steps,.cx-plan-import').count(), 0)
  await meter.focus()
  await meter.press('ArrowRight')
  await meter.press('Escape')
  await task.locator('[data-tree-id]').click({ trial: true })
  await input.focus()
  await shot('codex-timeline-live')
  await input.fill('进度更新期间的草稿')
  finishPlan.resolve()
  await dock.getByText('100.00%').waitFor()
  await task.locator('[data-task-id]').getByText('已完成').waitFor()
  assert.equal(
    await task.locator('[data-tree-id]').getAttribute('data-tree-id'),
    treeId,
  )
  assert.equal(await tree.locator('.timeline-task').count(), 2)
  assert.equal(await input.inputValue(), '进度更新期间的草稿')
  await input.fill('')
  await dock.click()
  seen.stage = 'messages'
  const markdown = cx.locator('.cx-markdown')
  await markdown.locator('table').waitFor({ timeout: 20000 })
  await markdown.locator('pre').first().waitFor()
  await cx.locator('[data-disclosure-row]').first().click()
  await cx.locator('details.cx-command summary').first().click()
  await by('原始输出').click()
  seen.stage = 'live DSH text and code fonts'
  await checkHostFonts(page, cx, input)
  seen.stage = 'structured output'
  await by('结构化预览').click()
  await cx.locator('details.cx-command summary').nth(1).click()
  await cx.locator('details.cx-command').nth(1).getByText('原始输出').waitFor()
  await shot('host-chat')
  seen.stage = 'slash menu'
  const menu = cx.getByRole('dialog', { name: '斜杠指令' })
  const list = menu.getByRole('listbox')
  const active = list.getByRole('option', { selected: true })
  const originalSize = page.viewportSize()
  for (const [width, colorScheme] of [
    [1320, 'dark'],
    [390, 'light'],
  ]) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.setViewportSize({ width, height: 850 })
    await input.fill('/')
    await list.getByText('添加', { exact: true }).waitFor()
    const box = await cx.locator('.cx-box').boundingBox()
    const bounds = await menu.boundingBox()
    assert.ok(
      Math.abs(bounds.x - box.x) <= 1 &&
        Math.abs(bounds.width - box.width) <= 1,
    )
    // Wait until DSH's collapsing sidebar no longer covers the first icon.
    await list.getByText('引用文件', { exact: true }).click({ trial: true })
    await list.getByText('权限', { exact: true }).hover()
    await active.getByText('permissions', { exact: true }).waitFor()
    await input.press('ArrowDown')
    await active.getByText('model', { exact: true }).waitFor()
    await shot('slash-' + colorScheme)
    const selectedIndex = await list
      .getByRole('option')
      .evaluateAll((rows) =>
        rows.findIndex((row) => row.getAttribute('aria-selected') === 'true'),
      )
    for (let i = 0; i <= selectedIndex; i++) await input.press('ArrowUp')
    await active.getByText('help', { exact: true }).waitFor()
    assert.ok(
      await menu.evaluate((shell) => {
        const viewport = shell.querySelector('[role=listbox]')
        return (
          viewport.scrollTop > 0 &&
          shell.scrollTop === 0 &&
          shell.scrollWidth === shell.clientWidth &&
          viewport.scrollWidth === viewport.clientWidth &&
          getComputedStyle(shell).backgroundColor !== 'rgba(0, 0, 0, 0)'
        )
      }),
    )
    await input.press('ArrowDown')
    await active.getByText('mention', { exact: true }).waitFor()
    assert.equal(await list.evaluate((el) => el.scrollTop), 0)
    await input.fill('/目标')
    await input.press('Tab')
    assert.equal(await input.inputValue(), '/goal ')
    await menu.waitFor({ state: 'hidden' })
    await input.fill('')
  }
  await page.setViewportSize(originalSize)
  await page.emulateMedia({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  require('node:fs').writeFileSync(
    path.join(project, 'storage_experiment.py'),
    '# line\n'.repeat(825) + 'print("preview_826")\n',
  )
  seen.stage = 'preview'
  await markdown.getByText('查看页面').click()
  await right.getByRole('button', { name: '后退' }).waitFor()
  await markdown.getByText('查看源码').click()
  await page.locator('[data-cx-sidebar]').getByText(/a - b/).first().waitFor()
  assert.ok(await cx.isVisible())
  await markdown.getByText('实验代码').click()
  await right.getByText(/preview_826/).first().waitFor()
  await shot('host-preview')
  await page.locator('[data-cx-sidebar] [data-sidebar-right-toggle]').click()
  await by('新会话').click()
  await by('权限').click()
  const approval = cx.locator('.cx-option').filter({ hasText: '按需审批' })
  if ((await approval.getAttribute('aria-current')) !== 'true') {
    await approval.click()
    await by('权限').click()
  }
  await cx.getByText('允许修改项目', { exact: true }).click()
  seen.stage = 'approval'
  await input.fill('修复 sum.js')
  await input.press('Enter')
  await by('拒绝').waitFor({ timeout: 20000 })
  await cx.locator('.cx-request pre').first().waitFor()
  await shot('host-approval')
  await by('拒绝').click()
  await cx.getByText('补丁已完成。', { exact: true }).first().waitFor()
  seen.stage = 'mobile header with diff and native tools'
  await cx.locator('.cx-result').getByText('已完成', { exact: true }).waitFor()
  await checkMobileHeader(page, cx, input, shot)
  seen.stage = 'diff'
  await by('查看本轮差异').click()
  await by('紧凑预览').click()
  await cx.locator('.cx-patch [data-cx-ui]').first().waitFor()
  await shot('host-diff')
  await by('逐行查看').click()
  await by('添加批注 · sum.js 旧 1').click()
  await by('批注内容', 'textbox').fill('测试')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 })
    const toggle = by('展开 · Codex工作区')
    await toggle.click({ trial: true })
    const opener = await toggle.boundingBox()
    const diff = await cx.locator('.cx-diff').boundingBox()
    assert.ok(opener.y + opener.height <= diff.y)
    await checkButtonRow(cx.locator('.cx-comment-editor'), '取消', '保存批注')
    await shot('comment-' + width)
  }
  await page.setViewportSize(desktop)
  await by('保存批注').click()
  await by('1 条批注 · 1 个文件').click()
  await by('编辑批注').waitFor()
  seen.stage = 'plan and child status'
  // Simulate context usage and the child. The plan came through the CLI.
  await page.route('**/api/codex?id=*', async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    const json = await response.json()
    for (const row of json.list) {
      row.usage = { used: 25000, window: 100000 }
      row.agents = [
        {
          id: 'fixture',
          name: '检查员',
          status: 'completed',
          task: '核对计算',
          reply: '**复核完成**',
        },
      ]
    }
    await route.fulfill({ response, json })
  })
  await by('新会话').click()
  await cx.locator('.cx-history-pane').waitFor()
  await cx
    .locator('.cx-session-row .cx-option')
    .filter({ hasText: '检查 sum.js' })
    .first()
    .click()
  seen.stage = '25% used runs clockwise from noon to three'
  const arc = cx.locator('.cx-meter circle[stroke-dasharray]')
  await arc.waitFor()
  assert.equal(await arc.getAttribute('pathLength'), '100')
  assert.equal(await arc.getAttribute('stroke-dasharray'), '25 100')
  assert.equal(await arc.getAttribute('transform'), 'rotate(-90 10 10)')
  seen.stage = 'reopen native timeline'
  await dock.getByText('100.00%').waitFor()
  await tree.waitFor({ state: 'hidden' })
  await input.fill('待发送的草稿')
  const toggle = dock.locator('.timeline-dock-toggle')
  await toggle.press('Enter')
  await tree.getByText('验证输出', { exact: true }).waitFor()
  assert.equal(
    await task.locator('[data-tree-id]').getAttribute('data-tree-id'),
    treeId,
  )
  await shot('codex-timeline')
  await task.locator('[data-task-id]').click()
  await cx.locator('.cx-timeline-panel [data-detail=task]').waitFor()
  await toggle.click()
  await task.waitFor()
  await toggle.click()
  await tree.waitFor({ state: 'hidden' })
  assert.equal(await input.inputValue(), '待发送的草稿')
  seen.stage = 'child status'
  await by('查看子代理').click()
  await cx
    .locator('.cx-agent .cx-markdown strong')
    .getByText('复核完成')
    .waitFor()
  assert.ok(!seen.pageError)
}
withDsh({
  native: true,
  timeline: true,
  seen,
  respond,
  exercise,
  release: finishPlan.resolve,
}).then(
  () =>
    console.log(
      'PASS native settings, menus, risk, attachments, tools, links, approval, diff, plan and agent cards',
    ),
  (err) => {
    console.error(
      seen,
      err.message.slice(0, 350),
      err.stack?.split('\n').find((l) => l.includes('exercise')),
    )
    process.exitCode = 1
  },
)
