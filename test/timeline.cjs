// Actual DSH preferences, task history and native right column. The model
// publishes two plans on one CLI thread and a third on an independent thread.
const assert = require('node:assert/strict')
const path = require('node:path')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const seen = { calls: 0 }
const titles = ['读取原始数据', '核对指标', '运行独立检查']
async function respond(req, res) {
  if (req.url !== '/v1/responses') return res.writeHead(404).end()
  for await (const chunk of req) void chunk
  const n = seen.calls++
  const turn = Math.floor(n / 2)
  const id = 'test-' + n
  const event = (type, fields) =>
    res.write(
      'event: ' +
        type +
        '\ndata: ' +
        JSON.stringify({ type, ...fields }) +
        '\n\n',
    )
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  event('response.created', { response: { id } })
  if (n % 2 === 0) {
    const plan = [
      { step: titles[turn], status: 'completed' },
      { step: '检查数据质量', status: 'inProgress' },
      { step: '输出核对结果', status: 'pending' },
    ]
    event('response.output_item.done', {
      item: {
        type: 'function_call',
        name: 'dsh_update_plan',
        id: 'item-' + n,
        call_id: 'plan-' + n,
        arguments: JSON.stringify({ plan }),
      },
    })
  } else {
    event('response.output_item.done', {
      item: {
        type: 'message',
        id: 'item-' + n,
        role: 'assistant',
        phase: 'final_answer',
        content: [{ type: 'output_text', text: '步骤已记录 ' + turn }],
      },
    })
  }
  event('response.completed', {
    response: { id, status: 'completed', output: [] },
  })
  res.end()
}
async function exercise(page) {
  const cx = page.locator('.dscx')
  const button = (name) => cx.getByRole('button', { name, exact: true }).first()
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })
  const dock = cx.locator('.timeline-dock')
  const history = cx.locator('.cx-workspace > .cx-history-pane')
  const divider = history.getByRole('separator', { name: '调整工作区宽度' })
  const expand = button('展开 · Codex工作区')
  const tree = page.locator(
    '.cx-timeline-panel .dsh-timeline[data-timeline-dock-open=true]',
  )
  async function run(turn) {
    await editor.fill('测试第 ' + turn + ' 轮，不应写入任务树')
    await editor.press('Enter')
    await cx
      .getByText('步骤已记录 ' + turn, { exact: true })
      .first()
      .waitFor({ timeout: 20000 })
    await cx
      .locator('.cx-result')
      .getByText('已完成', { exact: true })
      .last()
      .waitFor()
    await dock.getByText('Codex · ' + titles[turn]).waitFor()
    await dock.getByText('33.3%').waitFor()
    assert.equal(
      await dock.getByRole('progressbar').getAttribute('data-segmented'),
      null,
    )
    assert.equal(await cx.locator('.cx-steps').count(), 0)
    assert.equal(await tree.count(), 0)
    assert.equal(await button('返回独立 Codex 面板').count(), 0)
  }
  const sessionRows = () =>
    page
      .locator('[data-row-key^="session:"]')
      .evaluateAll((rows) => rows.map((row) => row.dataset.rowKey))
  async function assertStandalone() {
    await page
      .getByRole('button', { name: 'Codex', exact: true })
      .and(page.locator('[aria-current="page"]'))
      .waitFor({ timeout: 3000 })
    assert.equal(
      await page.locator('[role="treeitem"][aria-selected="true"]').count(),
      0,
    )
    assert.equal(await button('返回独立 Codex 面板').count(), 0)
  }
  await assertStandalone()
  const beforeTimeline = await sessionRows()
  seen.stage = 'host preference blocks auto-open and controls precision'
  await run(0)
  seen.stage = 'Timeline keeps the workspace docked without resetting its search'
  await divider.press('End')
  const preferred = (await history.boundingBox()).width
  const search = history.getByRole('textbox', { name: '搜索会话或项目' })
  await search.fill('测试')
  await editor.fill('展开时间线时的草稿')
  await dock.locator('.timeline-dock-toggle').press('Enter')
  await tree.getByText(titles[0], { exact: true }).waitFor()
  assert.ok(await history.isVisible(), '打开时间线应保留固定的左栏')
  assert.equal(await search.inputValue(), '测试')
  const left = await history.boundingBox()
  const main = await cx.locator('.cx-main').boundingBox()
  const rightPanel = await cx.locator('.cx-timeline-panel').boundingBox()
  assert.ok(left.width >= 264 && left.width < preferred)
  assert.ok(main.width >= 400 && rightPanel.width >= 300)
  assert.equal(left.y, main.y)
  assert.equal(left.x + left.width, main.x)
  assert.equal(main.x + main.width, rightPanel.x)
  assert.ok(await dock.evaluate((el) => el.scrollWidth <= el.clientWidth))
  // A key press against the temporary limit must not replace the wider preference.
  await divider.press('ArrowRight')
  seen.stage = 'redock the workspace while Timeline remains open'
  await button('收起 · Codex工作区').click()
  await expand.waitFor()
  assert.ok(await tree.isVisible())
  await expand.press('Enter')
  await divider.waitFor()
  assert.equal(await cx.locator('.cx-history-popup').count(), 0)
  assert.ok(await tree.isVisible())
  assert.equal(await editor.inputValue(), '展开时间线时的草稿')
  await assertStandalone()
  assert.deepEqual(await sessionRows(), beforeTimeline)
  assert.doesNotMatch(await tree.innerText(), /不应写入/)
  const task = tree.locator('[data-task-id]').first()
  const first = await task.getAttribute('data-tree-id')
  assert.equal(await button('返回独立 Codex 面板').count(), 0)
  await dock.locator('.timeline-dock-toggle').press('Enter')
  await tree.waitFor({ state: 'hidden' })
  assert.equal((await history.boundingBox()).width, preferred)
  await divider.press('Enter')
  seen.stage = 'second turn on the same thread'
  await run(1)
  seen.stage = 'switch from a session-bound file tab to Timeline'
  await editor.fill('切换工具保留草稿')
  await button('DSH 文件管理').click()
  const right = page.locator('[data-cx-sidebar]')
  const file = right.getByText('sum.js', { exact: true }).first()
  await file.waitFor()
  await dock.click()
  await tree.getByText(titles[1], { exact: true }).waitFor()
  await divider.waitFor()
  await assertStandalone()
  assert.equal(await editor.inputValue(), '切换工具保留草稿')
  await file.waitFor({ state: 'hidden' })
  const second = await task.getAttribute('data-tree-id')
  assert.notEqual(first, second)
  assert.equal(await tree.locator('select option').count(), 2)
  seen.stage = 'switch from Timeline to terminal and back by keyboard'
  await editor.press('Control+Backquote')
  const terminal = right.locator('.xterm-helper-textarea')
  await terminal.waitFor({ state: 'attached' })
  assert.equal(await tree.count(), 0)
  await dock.locator('.timeline-dock-toggle').press('Enter')
  await tree.getByText(titles[1], { exact: true }).waitFor()
  await assertStandalone()
  assert.equal(await editor.inputValue(), '切换工具保留草稿')
  seen.stage = 'leave the right column on a new chat'
  await button('新会话').click()
  await dock.waitFor({ state: 'hidden' })
  await tree.waitFor({ state: 'hidden' })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.waitForFunction(() =>
    document.body.hasAttribute('data-ds-dark-theme'),
  )
  await page.setViewportSize({ width: 390, height: 780 })
  seen.stage = 'a separate tree on narrow dark screens'
  await run(2)
  await editor.fill('输入法草稿')
  await editor.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(await editor.inputValue(), '输入法草稿')
  assert.ok(
    await dock.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth &&
        el.closest('.cx-input').scrollWidth <=
          el.closest('.cx-input').clientWidth,
    ),
  )
  if (process.env.TEST_SCREENSHOTS)
    await page.screenshot({
      path: path.join(process.env.TEST_SCREENSHOTS, 'timeline-narrow.png'),
    })
  await dock.click()
  await tree.getByText(titles[2], { exact: true }).waitFor()
  await expand.click()
  const popup = cx.getByRole('dialog', { name: 'Codex工作区' })
  await popup.waitFor()
  assert.equal(await divider.count(), 0)
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
  assert.ok(await tree.isVisible())
  assert.notEqual(await task.getAttribute('data-tree-id'), second)
  assert.equal(await tree.locator('select option').count(), 1)
  assert.equal(await editor.inputValue(), '输入法草稿')
  await cx.locator('.cx-timeline-panel > header button').press('Escape')
  await tree.waitFor({ state: 'hidden' })
  assert.equal(await editor.inputValue(), '输入法草稿')
  assert.equal(seen.calls, 6)
  assert.ok(!seen.pageError)
}
withDsh({
  native: true,
  timeline: {
    autoOpenSidebar: false,
    progressDecimals: 1,
    segmentedProgress: false,
  },
  seen,
  respond,
  exercise,
}).then(
  () =>
    console.log(
      'PASS native timeline settings, workspace docking, widths, turns, independent chats, narrow dark mode and draft',
    ),
  (error) => {
    console.error(
      seen,
      error.message.slice(0, 460),
      error.stack?.split('\n').find((line) => line.includes('exercise')),
    )
    process.exitCode = 1
  },
)
