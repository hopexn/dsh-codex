// Temporary DSH, real CLI, loopback-only model. No personal chats are opened.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const seen = { count: 0 }
const gate = Promise.withResolvers()
async function respond(req, res) {
  if (req.url !== '/v1/responses') return res.writeHead(404).end()
  for await (const chunk of req) void chunk
  const n = ++seen.count
  if (n === 2) await gate.promise
  const id = 'r' + n
  const item = {
    type: 'message',
    id: 'm' + n,
    role: 'assistant',
    content: [{ type: 'output_text', text: 'OK ' + n }],
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const event of [
    { type: 'response.created', response: { id } },
    { type: 'response.output_item.added', item: { ...item, content: [] } },
    { type: 'response.output_text.delta', delta: 'OK ' + n },
    { type: 'response.output_item.done', item },
    {
      type: 'response.completed',
      response: { id, status: 'completed', output: [item] },
    },
  ])
    res.write(
      'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n',
    )
  res.end()
}
async function exercise(page, project) {
  const cx = page.locator('.dscx')
  const tree = page.getByRole('complementary', {
    name: 'Codex工作区',
    exact: true,
  })
  const button = (name, root = tree) =>
    [first, second].includes(name) && root !== card
      ? root.locator('.cx-session-row .cx-option').filter({ hasText: name })
      : root.getByRole('button', { name, exact: true })
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })
  const first = '项目启动流程'
  const second = '检查单元测试'
  const folder = path.basename(project)
  const other = path.join(path.dirname(path.dirname(project)), 'web-client')
  const group = tree.getByRole('group', { name: folder, exact: true })
  const card = page.locator('.cx-ws-preview')
  const float = button('展开 · Codex工作区', cx)
  const handle = tree.getByRole('separator', { name: '调整工作区宽度' })
  const width = async () => Math.round((await tree.boundingBox()).width)
  const dragBy = async (dx) => {
    const rect = await handle.boundingBox()
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y, { steps: 8 })
    await page.mouse.up()
  }
  const age = (name) => button(name).locator('time').textContent()
  const send = async (text) => {
    await editor.fill(text)
    await editor.press('Enter')
  }
  const checkProject = (p) =>
    page.waitForFunction(
      (path) => document.querySelector('.cx-project')?.title === path,
      p,
    )
  const shot = async (name) => {
    if (process.env.TEST_SCREENSHOTS)
      await page.screenshot({
        path: path.join(process.env.TEST_SCREENSHOTS, name + '.png'),
      })
  }
  const action = async (name, title) => {
    const target = button(name + ' · ' + title)
    await tree
      .locator('.cx-project-head,.cx-session-row,.cx-ws-archive')
      .filter({
        has: page.getByRole('button', {
          name: name + ' · ' + title,
          includeHidden: true,
          exact: true,
        }),
      })
      .hover()
    await target.click()
  }
  const filter = async (label) => {
    await button('筛选会话').click()
    await page.getByRole('menuitem', { name: label, exact: true }).click()
  }
  const draft = '保留当前项目的中文草稿'
  page.on('pageerror', (e) => console.error(e.message.slice(0, 350)))
  try {
    seen.stage = 'project lists'
    await button(folder).waitFor()
    assert.equal(
      await cx.getByRole('complementary', { name: 'Codex工作区' }).count(),
      1,
    )
    assert.equal(
      await page.getByText('Codex工作区', { exact: true }).count(),
      1,
    )
    const bar = cx.locator('.cx-bar')
    assert.equal(
      await bar
        .locator(
          'button.cx-project, .cx-project button, .cx-project[aria-haspopup]',
        )
        .count(),
      0,
    )
    assert.equal(await button('历史会话', cx).count(), 0)
    assert.equal(await button('切换项目', cx).count(), 0)
    assert.equal(await float.count(), 0)
    assert.equal(await bar.locator('.cx-project').innerText(), folder)
    await bar.locator('.cx-project').click()
    assert.equal(await cx.locator('.cx-overlay').count(), 0)
    await shot('initial')
    await button('收起 · Codex工作区').press('Enter')
    await group.waitFor({ state: 'hidden' })
    await float.waitFor()
    assert.ok(await float.evaluate((el) => el === document.activeElement))
    assert.ok(
      await float.evaluate((el) => {
        const root = el.closest('.cx-workspace').getBoundingClientRect()
        const box = el.getBoundingClientRect()
        return (
          box.top >= root.top &&
          box.top < root.top + 16 &&
          box.left >= root.left &&
          box.left < root.left + 16
        )
      }),
    )
    assert.equal(await float.locator('svg').count(), 1)
    await shot('closed')
    await float.press('Space')
    await group.waitFor()
    fs.mkdirSync(other)
    await button('添加项目').click()
    const dialog = page.getByRole('dialog', {
      name: /^选择(?:工作区目录|文件夹)$/,
    })
    await dialog.getByText('web-client', { exact: true }).click()
    await dialog.getByRole('button', { name: '打开', exact: true }).click()
    await checkProject(other)
    await editor.fill('另一个项目的草稿')
    await action('新会话', folder)
    await checkProject(project)
    assert.equal(await editor.inputValue(), '')
    seen.stage = 'send and archive'
    await send(first)
    await cx.locator('.cx-result').getByText('已完成').waitFor()
    // Leave the CLI name unset. Archive views must recover the panel title.
    await button(first, group).waitFor()
    assert.equal(await age(first), '刚刚')
    assert.doesNotMatch(
      await button(first).getAttribute('title'),
      /只读|可写|完全访问/,
    )
    assert.equal(await button('权限', cx).innerText(), '只读')
    const tab = (name) => tree.getByRole('tab', { name, exact: true })
    const field = tree.getByRole('textbox', { name: '搜索会话或项目' })
    await field.fill('没有此项目')
    await tree.getByText('没有匹配的结果').waitFor()
    await field.fill('启动')
    await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    assert.equal(await field.inputValue(), '启动')
    seen.stage = 'resize without remounting search or the conversation'
    const originalWidth = await width()
    await editor.fill(draft)
    await dragBy(70)
    assert.equal(await width(), originalWidth + 70)
    assert.equal(await field.inputValue(), '启动')
    assert.equal(await editor.inputValue(), draft)
    await handle.press('ArrowLeft')
    assert.equal(await width(), originalWidth + 62)
    await handle.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    assert.equal(await width(), originalWidth + 62)
    await handle.press('Home')
    assert.equal(
      await width(),
      Number(await handle.getAttribute('aria-valuemin')),
    )
    assert.ok(
      await tree
        .locator('.cx-history-scroll')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    )
    assert.ok(await tab('会话').isVisible())
    assert.ok(await tab('正文搜索').isVisible())
    assert.equal(await tab('本项目 CLI').count(), 0)
    await shot('minimum')
    await handle.press('End')
    assert.equal(
      await width(),
      Number(await handle.getAttribute('aria-valuemax')),
    )
    await handle.dblclick()
    assert.equal(await width(), originalWidth)
    assert.equal(await editor.inputValue(), draft)
    await editor.fill('')
    await field.press('ArrowDown')
    assert.equal(
      await button(first).evaluate((el) => el === document.activeElement),
      true,
    )
    await field.fill('')
    await tab('正文搜索').click()
    const bodySearch = tree.getByRole('textbox', { name: '搜索提问和回答' })
    await tab('本会话').press('End')
    assert.equal(await tab('所有项目').getAttribute('aria-selected'), 'true')
    await bodySearch.fill('启动')
    await tree.locator('.cx-search-hit').first().click()
    await button('返回搜索', cx).click()
    await tree.locator('.cx-search-hit[aria-current=true]:focus').waitFor()
    await button('回到最新消息', cx).click()
    await tab('会话').click()
    await editor.fill('保留会话草稿')
    await action('归档', first)
    await page.getByText('请先处理此会话的草稿再归档。').waitFor()
    assert.equal(await editor.inputValue(), '保留会话草稿')
    await editor.fill('')
    await action('归档', first)
    await button(first).waitFor({ state: 'detached' })
    await cx.locator('.cx-welcome').waitFor()
    seen.stage = 'undo'
    await button('撤销', page.getByRole('alert')).click()
    await button(first).waitFor()
    await action('归档', first)
    await button(first).waitFor({ state: 'detached' })
    await send(second)
    await button('停止', cx).waitFor()
    await group.getByRole('img', { name: '执行中' }).first().waitFor()
    assert.equal(
      await tree
        .getByRole('group', { name: 'web-client' })
        .getByRole('img', { name: '执行中' })
        .count(),
      0,
    )
    await button('新会话', cx).click()
    await cx.locator('.cx-welcome').waitFor()
    await editor.fill(draft)
    await editor.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    assert.equal(await editor.inputValue(), draft)
    seen.stage = 'archive filters'
    await filter('全部对话（显示已归档）')
    await button('解归档 · ' + first).waitFor()
    await button(second).waitFor()
    await page.mouse.move(1110, 232)
    if (process.env.TEST_SCREENSHOTS)
      await page.getByRole('alert').first().waitFor({ state: 'hidden' })
    await shot('all')
    await filter('仅显示已归档')
    await button(second).waitFor({ state: 'detached' })
    await button('解归档 · ' + first).waitFor()
    await field.fill('启动')
    await group
      .locator('.cx-ws-archive')
      .getByText(first, { exact: true })
      .waitFor()
    await field.fill('')
    await action('解归档', first)
    await button('解归档 · ' + first).waitFor({ state: 'detached' })
    await filter('隐藏已归档')
    await button(first).waitFor()
    await button(second).waitFor()
    assert.equal(await editor.inputValue(), draft)
    seen.stage = 'hover'
    await action('归档', first)
    await button(first).waitFor({ state: 'detached' })
    await button(folder).hover()
    await button(second, card).waitFor()
    await button('解归档 · ' + first, card).waitFor()
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForFunction(() =>
      document.body.hasAttribute('data-ds-dark-theme'),
    )
    if (process.env.TEST_SCREENSHOTS)
      await page.getByRole('alert').first().waitFor({ state: 'hidden' })
    await shot('hover')
    await button('解归档 · ' + first, card).click()
    await button(first).waitFor()
    assert.equal(await editor.inputValue(), draft)
    await page.mouse.move(1110, 232)
    await card.waitFor({ state: 'detached' })
    await button('收起 · ' + folder).press('Enter')
    await button(second).waitFor({ state: 'hidden' })
    await group.getByRole('img', { name: '执行中' }).waitFor()
    gate.resolve()
    await group
      .getByRole('img', { name: '执行中' })
      .waitFor({ state: 'detached' })
    seen.stage = 'elapsed time follows visits independently of read marks'
    await page.clock.setFixedTime(new Date(Date.now() + 6 * 3600000))
    await button('展开 · ' + folder).click()
    assert.equal(await age(second), '6小时')
    await action('标为已读', second)
    assert.equal(await age(second), '6小时')
    await action('标为未读', second)
    seen.stage = 'history on Codex page only'
    await button('新建会话', page).first().click()
    await cx.waitFor({ state: 'detached' })
    await tree.waitFor({ state: 'detached' })
    assert.equal(
      await page.getByText('Codex工作区', { exact: true }).count(),
      0,
    )
    await button('Codex', page).first().click()
    await button(first).waitFor()
    assert.equal(await age(second), '6小时')
    await button(first).click()
    await cx.getByText('OK 1', { exact: true }).first().waitFor()
    assert.equal(await age(first), '刚刚')
    await page.emulateMedia({ colorScheme: 'light' })
    await page.waitForFunction(
      () => !document.body.hasAttribute('data-ds-dark-theme'),
    )
    await page.mouse.move(1090, 200)
    await page.getByRole('alert').first().waitFor({ state: 'hidden' })
    await editor.focus()
    await shot('active')
    await button('收起 · Codex工作区').click()
    await float.waitFor()
    seen.stage = 'slash commands in a chat with the workspace closed'
    await send('/cd')
    const projects = cx.getByRole('dialog', { name: '选择项目组' })
    await projects.getByText('web-client', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await projects.waitFor({ state: 'hidden' })
    assert.ok(await editor.evaluate((el) => el === document.activeElement))
    await send('/resume')
    await field.waitFor()
    assert.ok(await field.evaluate((el) => el === document.activeElement))
    await button('收起 · Codex工作区').click()
    await editor.fill('折叠工作区后的会话草稿')
    await shot('active-closed')
    await float.click()
    await button(first).waitFor()
    assert.equal(await editor.inputValue(), '折叠工作区后的会话草稿')
    await editor.fill('')
    await button('web-client').click()
    await checkProject(other)
    assert.equal(await editor.inputValue(), '另一个项目的草稿')
    seen.stage = 'cross-project search with draft'
    await tab('正文搜索').click()
    await bodySearch.fill('启动')
    await tree.getByText('没有匹配的正文').waitFor()
    await tab('所有项目').click()
    await tree
      .locator('.cx-search-hit')
      .getByText(folder, { exact: true })
      .click()
    await checkProject(project)
    await button('返回搜索', cx).click()
    await tree.locator('.cx-search-hit[aria-current=true]:focus').waitFor()
    assert.equal(await tab('所有项目').getAttribute('aria-selected'), 'true')
    await button('回到最新消息', cx).click()
    await tab('会话').click()
    await button('web-client').click()
    await checkProject(other)
    assert.equal(await editor.inputValue(), '另一个项目的草稿')
    await button(first).click()
    await checkProject(project)
    await page.setViewportSize({ width: 1820, height: 946 })
    await page.waitForFunction(
      () => document.querySelector('.cx-history-pane')?.clientWidth >= 400,
    )
    await shot('wide')
    seen.stage = 'remember width while making room for the conversation'
    await dragBy(160)
    const preferred = await width()
    assert.ok(preferred > 550)
    await page.setViewportSize({ width: 1320, height: 860 })
    await page.waitForFunction(
      (px) =>
        document.querySelector('.cx-ws-resize')?.getAttribute('aria-valuenow') <
        px,
      preferred,
    )
    assert.ok(
      (await width()) <= (await cx.locator('.cx-main').boundingBox()).width,
    )
    await page.setViewportSize({ width: 1820, height: 946 })
    await page.waitForFunction(
      (px) => document.querySelector('.cx-history-pane')?.offsetWidth === px,
      preferred,
    )
    await handle.press('Enter')
    await page.setViewportSize({ width: 1320, height: 860 })
    await page.waitForFunction(
      (px) => document.querySelector('.cx-history-pane')?.offsetWidth === px,
      originalWidth,
    )
    await dragBy(48)
    await action('新会话', folder)
    assert.equal(await editor.inputValue(), draft)
    await page.emulateMedia({ colorScheme: 'dark' })
    seen.stage = 'narrow dark history'
    await page.setViewportSize({ width: 390, height: 760 })
    await tree.waitFor({ state: 'detached' })
    // The workspace can undock one frame before the outer DSH sidebar
    // changes to a drawer. Compare both positions in the settled frame.
    await page.waitForFunction(
      () => document.querySelector('.dscx')?.clientWidth === innerWidth,
    )
    const floating = await float.boundingBox()
    await float.click()
    const popup = cx.getByRole('dialog', { name: 'Codex工作区' })
    await popup.waitFor()
    assert.equal(await handle.count(), 0)
    assert.equal(await age(second), '6小时')
    assert.ok(await popup.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await page.waitForFunction(
      () =>
        !document
          .getAnimations()
          .some(
            (animation) =>
              animation.playState === 'running' &&
              animation.effect.getTiming().iterations !== Infinity,
          ),
    )
    const compact = await popup.boundingBox()
    assert.ok(Math.abs(compact.x - floating.x) < 1)
    assert.ok(Math.abs(compact.y - floating.y) < 1)
    await shot('narrow')
    await popup.getByRole('tab', { name: '正文搜索' }).click()
    await popup.getByRole('tab', { name: '所有项目' }).click()
    const narrowSearch = popup.getByRole('textbox', { name: '搜索提问和回答' })
    await narrowSearch.fill('启动')
    await narrowSearch.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await popup.locator('.cx-search-hit').first().waitFor()
    assert.equal(await narrowSearch.inputValue(), '启动')
    assert.ok(await popup.evaluate((el) => el.scrollWidth <= el.clientWidth))
    assert.equal(await editor.inputValue(), draft)
    await shot('narrow-search')
    await popup.getByRole('tab', { name: '会话', exact: true }).click()
    await button('筛选会话').click()
    await page.getByRole('menuitem', { name: '仅显示已归档' }).waitFor()
    await page.keyboard.press('Escape')
    await page
      .getByRole('menuitem', { name: '仅显示已归档' })
      .waitFor({ state: 'hidden' })
    assert.ok(await popup.isVisible())
    await page.keyboard.press('Escape')
    await popup.waitFor({ state: 'hidden' })
    assert.ok(await float.evaluate((el) => el === document.activeElement))
    await shot('narrow-closed')
    await float.click()
    await popup.waitFor()
    await page.mouse.click(20, 700)
    await popup.waitFor({ state: 'hidden' })
    assert.equal(await editor.inputValue(), draft)
    await float.press('Enter')
    await button('添加项目').click()
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await editor.inputValue(), draft)
    await float.click()
    await button('web-client').press('Enter')
    await popup.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 1320, height: 860 })
    await checkProject(other)
    assert.equal(await editor.inputValue(), '另一个项目的草稿')
    assert.equal(await width(), originalWidth + 48)
    seen.stage = 'persisted history layout'
    await filter('仅显示已归档')
    await button('收起 · Codex工作区').click()
    await tree.waitFor({ state: 'detached' })
    await page.reload()
    // A blank DSH profile can show the optional setup dialog after page load.
    const setup = button('登录', page).first()
    if (
      await setup.waitFor({ timeout: 3000 }).then(
        () => true,
        () => false,
      )
    )
      await page.keyboard.press('Escape')
    await button('Codex', page).first().click()
    await checkProject(other)
    await cx.locator('.cx-welcome').waitFor()
    assert.equal(await tree.count(), 0)
    await float.click()
    await tree.getByText('这个项目还没有归档会话').first().waitFor()
    assert.equal(await button(first).count(), 0)
    await filter('隐藏已归档')
    await button(first).waitFor()
    assert.equal(await width(), originalWidth + 48)
    assert.equal(await age(second), '6小时')
    await handle.press('Enter')
    assert.equal(await width(), originalWidth)
    assert.equal(await editor.inputValue(), '另一个项目的草稿')
    assert.equal(seen.count, 2)
    assert.ok(!seen.pageError)
  } catch (e) {
    await shot('failed-workspace')
    throw e
  }
}
withDsh({
  native: true,
  browse: true,
  respond,
  seen,
  exercise,
  release: () => gate.resolve(),
}).then(
  () =>
    console.log(
      'PASS Codex workspace projects, navigation, live status, archives, undo, IME, keyboard, drafts and compact history',
    ),
  (e) => {
    console.error(seen, e.stack?.slice(0, 1300))
    process.exitCode = 1
  },
)
