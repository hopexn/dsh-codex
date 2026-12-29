// Native navigation and draft handoff only. Never create or submit a schedule.
const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const seen = { requests: 0 }
async function exercise(page) {
  const panel = page.locator('.dscx')
  const open = () =>
    page.getByRole('button', { name: 'Codex', exact: true }).first().click()
  const task = panel.getByRole('textbox', { name: '任务', exact: true })
  const button = (name) =>
    panel.getByRole('button', { name, exact: true }).first()
  await open()
  await task.fill('/sche')
  await task.press('Enter')
  const field = panel.getByLabel('时间和任务要求')
  await field.fill('保留内容')
  await field.press('Escape')
  assert.equal(await task.inputValue(), '/schedule 保留内容')
  const original = '每周一检查项目进展'
  const text = '每周一上午 9 点检查项目进展'
  await task.fill('/schedule ' + original)
  await task.press('Enter')
  assert.equal(await field.inputValue(), original)
  await field.fill(text)
  await field.dispatchEvent('keydown', {
    key: 'Escape',
    isComposing: true,
    bubbles: true,
  })
  assert.equal(await field.inputValue(), text)
  await field.press('Escape')
  assert.equal(await task.inputValue(), '/schedule ' + text)
  await task.press('Enter')
  assert.equal(await panel.getByLabel('时间和任务要求').inputValue(), text)
  await button('打开 DSH 自动化任务').press('Enter')
  await panel.waitFor({ state: 'hidden' })
  await page.getByText('自动化任务', { exact: true }).first().waitFor()
  await open()
  await task.or(button('追加到 DSH 草稿')).first().waitFor()
  if (await task.isVisible()) {
    // A restored draft can be visible while the project is still loading.
    // Wait for the editor to accept focus before sending the keyboard event.
    await task.click()
    assert.equal(await task.inputValue(), '/schedule ' + text)
    await task.press('Enter')
  }
  await button('追加到 DSH 草稿').press('Enter')
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(
    (text) =>
      [...document.querySelectorAll('textarea,[contenteditable=true]')].some(
        (el) =>
          (el.value || el.innerText || '').includes('codex_run') &&
          (el.value || el.innerText || '').includes(text),
      ),
    text,
    { timeout: 10000 },
  )
  assert.equal(seen.requests, 0)
  assert.equal(seen.pageError, undefined)
}
withDsh({
  seen,
  native: true,
  chat: true,
  exercise,
  respond: async (req, res) => {
    seen.requests++
    res.writeHead(404).end()
  },
}).then(
  () => console.log('PASS unsent native schedule draft'),
  (e) => {
    console.error(seen, e)
    process.exitCode = 1
  },
)
