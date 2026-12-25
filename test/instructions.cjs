// Opt-in. All writes stay inside the temporary DSH workspace.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const seen = { calls: 0 }

async function exercise(page, project) {
  const file = project + '/AGENTS.md'
  const cx = page.locator('.dscx')
  const button = (name) => cx.getByRole('button', { name, exact: true })
  const prompt = cx.locator('.cx-box textarea')
  const field = cx.getByRole('textbox', { name: 'AGENTS.md', exact: true })
  const dialog = page.getByRole('dialog', { name: '确认操作' })
  const open = async () => {
    await button('添加').click()
    await button('编辑 AGENTS.md').click()
    await field.waitFor()
  }
  seen.stage = 'read only and slash command'
  await prompt.fill('/instructions')
  await prompt.press('Enter')
  await field.waitFor()
  assert.ok(await field.evaluate((el) => el.readOnly))
  await cx.getByRole('tab', { name: '原文', selected: true }).waitFor()
  assert.equal(await button('保存').count(), 0)
  await field.press('Escape')
  assert.equal(await prompt.inputValue(), '')
  assert.ok(!fs.existsSync(file))
  seen.stage = 'menu and IME'
  await button('权限').click()
  await cx.getByText('允许修改项目', { exact: true }).click()
  await prompt.fill('保留对话草稿')
  await open()
  await cx.getByText('文件不存在，保存时创建。').waitFor()
  await field.fill('# 项目约定')
  for (const key of ['Escape', 's'])
    await field.dispatchEvent('keydown', {
      key,
      ctrlKey: key === 's',
      isComposing: true,
      bubbles: true,
    })
  await field.press('End')
  await field.press('Enter')
  await field.pressSequentially('npm test')
  const text = '# 项目约定\nnpm test'
  assert.equal(await field.inputValue(), text)
  assert.ok(!fs.existsSync(file))
  seen.stage = 'preview the draft without changing the source or selection'
  const edit = cx.getByRole('tab', { name: '编辑', exact: true })
  const preview = cx.getByRole('tab', { name: '预览', exact: true })
  await field.evaluate((el) => el.setSelectionRange(2, 6))
  await edit.press('ArrowRight')
  await cx.getByRole('heading', { name: '项目约定', exact: true }).waitFor()
  assert.ok(!fs.existsSync(file))
  assert.ok(await field.isHidden())
  await preview.press('ArrowLeft')
  await field.waitFor()
  assert.equal(await field.inputValue(), text)
  assert.deepEqual(
    await field.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [2, 6],
  )
  await preview.click()
  await preview.press('Control+s')
  await cx.getByText('已保存', { exact: true }).waitFor()
  assert.equal(fs.readFileSync(file, 'utf8'), text)
  seen.stage = 'reopen, narrow dark mode, conflict and discard'
  await button('返回 Codex').click()
  assert.equal(await prompt.inputValue(), '保留对话草稿')
  await open()
  assert.equal(await field.inputValue(), text)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 766 })
  await button('返回 Codex').click({ trial: true })
  await preview.click()
  await cx.getByRole('heading', { name: '项目约定', exact: true }).waitFor()
  await edit.click()
  assert.ok(
    await cx
      .locator('.cx-instruction-path')
      .first()
      .evaluate(
        (el) => el.clientHeight < 32 && el.scrollWidth <= el.clientWidth,
      ),
  )
  await field.fill('我的修改')
  fs.writeFileSync(file, '其他修改\n')
  await button('保存').click()
  await cx.getByRole('alert').filter({ hasText: '已在外部更改' }).waitFor()
  assert.equal(fs.readFileSync(file, 'utf8'), '其他修改\n')
  assert.equal(await field.inputValue(), '我的修改')
  assert.ok(
    await cx
      .locator('.cx-page-scroll')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  if (process.env.TEST_SCREENSHOTS)
    await cx.screenshot({
      path: process.env.TEST_SCREENSHOTS + '/instructions.png',
    })
  await field.press('Escape')
  await dialog.getByText('取消', { exact: true }).click()
  assert.equal(await field.inputValue(), '我的修改')
  await button('重新加载').click()
  await dialog.getByText('确认', { exact: true }).click()
  await page.waitForFunction(
    () =>
      document.querySelector('.cx-instructions textarea')?.value ===
      '其他修改\n',
  )
  await field.fill('键盘保存')
  await field.press('Meta+s')
  await cx.getByText('已保存', { exact: true }).waitFor()
  assert.equal(fs.readFileSync(file, 'utf8'), '键盘保存')
  await field.fill('更新内容\n')
  await button('保存').click()
  await cx.getByText('已保存', { exact: true }).waitFor()
  assert.equal(fs.readFileSync(file, 'utf8'), '更新内容\n')
  await field.press('Escape')
  assert.equal(await prompt.inputValue(), '保留对话草稿')
  assert.equal(seen.calls, 0)
  assert.ok(!seen.pageError)
}

withDsh({
  native: true,
  seen,
  respond(req, res) {
    if (req.url === '/v1/responses') seen.calls++
    res.writeHead(404).end()
  },
  exercise,
}).then(
  () => console.log('PASS manual AGENTS.md editing in DSH'),
  (error) => {
    console.error(seen, error)
    process.exitCode = 1
  },
)
