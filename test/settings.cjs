// Opt-in browser check. withDsh supplies a disposable CLI home and workspace.
const assert = require('node:assert/strict')
const path = require('node:path')
const { withDsh } = require('./helpers/dsh-agent.cjs')

const seen = {}
async function respond(req, res) {
  if (req.method !== 'POST' || req.url !== '/v1/responses')
    return res.writeHead(404).end()
  for await (const chunk of req) void chunk
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const message = {
    id: 'm',
    type: 'message',
    role: 'assistant',
    content: [{ type: 'output_text', text: '这是测试会话的正文。' }],
  }
  for (const e of [
    { type: 'response.created', response: { id: 'resp_1' } },
    { type: 'response.output_item.added', item: { ...message, content: [] } },
    { type: 'response.output_text.delta', delta: message.content[0].text },
    { type: 'response.output_item.done', item: message },
    {
      type: 'response.completed',
      response: { id: 'resp_1', status: 'completed', output: [message] },
    },
  ])
    res.write('event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n')
  res.end()
}
async function exercise(page) {
  const cx = page.locator('.dscx')
  const button = (name) => cx.getByRole('button', { name, exact: true })
  const shot = async (name) => {
    if (process.env.TEST_SCREENSHOTS)
      await cx.screenshot({
        path: path.join(process.env.TEST_SCREENSHOTS, name + '.png'),
        animations: 'disabled',
      })
  }
  const ask = async (text) => {
    const editor = cx.getByRole('textbox', { name: '任务', exact: true })
    await editor.fill(text)
    await editor.press('Enter')
  }
  const noOverflow = async () =>
    assert.ok(
      await cx
        .locator('.cx-page-scroll')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    )
  seen.stage = 'appearance'
  await button('Codex 设置').click()
  await button('常规').waitFor()
  await shot('settings')
  assert.doesNotMatch(
    await cx.locator('.cx-preferences').innerText(),
    /字体|字号/,
  )
  assert.equal(await cx.getByRole('combobox').count(), 2)
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot('settings-dark')
  await button('模型与任务').click()
  await cx.getByLabel('默认模型', { exact: true }).waitFor()
  await shot('settings-model')
  await button('账号与 CLI').click()
  await button('管理登录').waitFor()
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 760 })
  await button('常规').click()
  await noOverflow()
  await shot('settings-mobile')
  await button('返回 Codex').click()
  await page.setViewportSize({ width: 1320, height: 860 })
  console.log('PASS settings navigation, dark theme and narrow viewport')
  seen.stage = 'archive a selected chat from history'
  let allow = true
  const dialogs = []
  page.on('dialog', (d) => {
    dialogs.push(d.message())
    return allow && d.type() === 'confirm' ? d.accept() : d.dismiss()
  })
  seen.stage = 'permission defaults'
  const permissions = cx.getByLabel('默认权限', { exact: true })
  const approvals = cx.getByRole('switch', { name: '默认按需审批' })
  const config = async () => {
    await button('Codex 设置').click()
    await button('模型与任务').click()
  }
  await config()
  assert.equal(await permissions.inputValue(), 'read')
  allow = false
  await permissions.selectOption('full')
  assert.match(dialogs.at(-1), /关闭 CLI 沙箱/)
  assert.equal(await permissions.inputValue(), 'read')
  allow = true
  await permissions.selectOption('full')
  assert.equal(await approvals.count(), 0)
  await button('返回 Codex').click()
  assert.equal(await button('权限').innerText(), '完全访问')
  await config()
  await permissions.selectOption('write')
  await approvals.click()
  await shot('settings-access')
  await button('返回 Codex').click()
  assert.match(await button('权限').innerText(), /可写.*审批/)
  await button('权限').click()
  await cx
    .locator('.cx-option')
    .filter({ hasText: '查看文件和运行只读命令' })
    .click()
  assert.match(await button('权限').innerText(), /只读/)
  await button('新会话').click()
  assert.match(await button('权限').innerText(), /可写.*审批/)
  await page.reload()
  await page.getByRole('button', { name: '稍后配置', exact: true }).click()
  await page.getByRole('button', { name: 'Codex', exact: true }).first().click()
  await cx.locator('.cx-welcome').waitFor()
  assert.match(await button('权限').innerText(), /可写.*审批/)
  const title = '项目启动流程'
  await ask('如何在本地启动这个项目？')
  await cx.locator('.cx-result').getByText('已完成').waitFor()
  const sizes = await cx.evaluate((panel) => {
    const size = (selector) =>
      getComputedStyle(panel.querySelector(selector)).fontSize
    return {
      host: getComputedStyle(document.body)
        .getPropertyValue('--dsh-content-font-size')
        .trim(),
      editor: size('.cx-prompt textarea'),
      message: size('.cx-ask'),
      reply: size('.cx-reply'),
    }
  })
  assert.equal(sizes.editor, sizes.host)
  assert.equal(sizes.message, sizes.host)
  assert.equal(sizes.reply, sizes.host)
  assert.match(await button('权限').innerText(), /可写.*审批/)
  await config()
  await permissions.selectOption('read')
  await approvals.click()
  await button('返回 Codex').click()
  assert.match(await button('权限').innerText(), /可写.*审批/)
  console.log(
    'PASS permission default persistence, explicit full access confirmation, temporary override and session isolation',
  )
  seen.stage = 'archive selected chat from history'
  await ask('/rename ' + title)
  await cx.getByText('已重命名为「' + title + '」。').waitFor()
  await button('展开 · Codex工作区').click()
  await button('添加项目').click()
  const projects = cx.getByRole('dialog', { name: '选择项目组' })
  await projects.locator('.cx-option[aria-current=true]').waitFor()
  await page.keyboard.press('Escape')
  await projects.waitFor({ state: 'hidden' })
  await cx.getByText('这是测试会话的正文。').waitFor()
  await button('展开 · Codex工作区').click()
  await cx.locator('.cx-session-row').filter({ hasText: title }).hover()
  await button('管理会话 · ' + title).click()
  await shot('session-actions')
  await button('归档').click()
  await cx.locator('.cx-welcome').waitFor()
  assert.equal(await cx.locator('.cx-recent-row').count(), 0)
  assert.equal(await button('权限').innerText(), '只读')
  await button('展开 · Codex工作区').click()
  const emptyProject = cx
    .locator('.cx-project-head time')
    .filter({ hasText: /^0$/ })
  await emptyProject.waitFor()
  assert.equal(await cx.locator('.cx-session-row').count(), 0)
  assert.equal(await button('已归档').count(), 0)
  await button('本项目 CLI').click()
  await cx.getByText('这个项目没有其他可打开的 CLI 会话').waitFor()
  await page.keyboard.press('Escape')
  await button('Codex 设置').click()
  await button('归档管理').click()
  await button('解归档').waitFor()
  await shot('settings-archive')
  const archived = cx.locator('.cx-archived')
  assert.equal(await archived.locator('button').count(), 1)
  assert.match(await archived.innerText(), /项目启动流程/)
  assert.doesNotMatch(await cx.innerText(), /测试会话的正文/)
  const filter = cx.getByLabel('搜索归档标题')
  await filter.fill('missing')
  await cx.getByText('没有匹配的结果').waitFor()
  await filter.fill('')
  seen.stage = 'restore without opening'
  await button('解归档').click()
  await cx.getByText('这个项目还没有归档会话').waitFor()
  await button('返回 Codex').click()
  await cx.locator('.cx-welcome').waitFor()
  await button('展开 · Codex工作区').click()
  await cx
    .locator('.cx-session-row .cx-option')
    .filter({ hasText: title })
    .click()
  await cx.getByText('这是测试会话的正文。').waitFor()
  seen.stage = 'cancel deletion then delete'
  allow = false
  await ask('/delete')
  await cx.getByText('这是测试会话的正文。').waitFor()
  assert.match(dialogs.at(-1), /无法撤销/)
  allow = true
  await button('展开 · Codex工作区').click()
  await cx.locator('.cx-session-row').filter({ hasText: title }).hover()
  await button('管理会话 · ' + title).click()
  await button('删除会话').click()
  await cx.locator('.cx-welcome').waitFor()
  assert.doesNotMatch(await cx.innerText(), /项目启动流程|测试会话的正文/)
  await button('展开 · Codex工作区').click()
  await emptyProject.waitFor()
  assert.equal(await cx.locator('.cx-session-row').count(), 0)
  await button('本项目 CLI').click()
  await cx.getByText('这个项目没有其他可打开的 CLI 会话').waitFor()
  assert.ok(!seen.pageError)
  console.log(
    'PASS history actions, archive management, explicit open after restore, cancel and confirm deletion',
  )
}
withDsh({ respond, seen, exercise }).catch((error) => {
  console.error(
    'Settings check failed',
    seen.stage,
    error.message?.slice(0, 400),
    error.stack?.match(/settings.cjs:\d+/)?.[0],
  )
  process.exitCode = 1
})
