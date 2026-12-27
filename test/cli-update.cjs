// Only local detection reaches the real CLI. Intercept every update request.
const assert = require('node:assert/strict')
const path = require('node:path')
const { withDsh } = require('./helpers/dsh-agent.cjs')

const seen = {}
async function exercise(page) {
  const cx = page.locator('.dscx:not(.cx-host-settings)')
  const button = (name, root = cx) =>
    root.getByRole('button', { name, exact: true })
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })
  const draft = '检查更新时保留中文草稿'
  await editor.fill(draft)
  await editor.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  let approvals = 0
  const info = {
    executable: process.env.TEST_CODEX,
    version: '0.9.0',
    latest: '0.10.0',
  }
  await page.route('**/api/codex/cli*', async (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      if (!request.url().includes('progress')) return route.continue()
      return route.fulfill({
        json: { ...info, version: info.latest, status: 'updated' },
      })
    }
    const body = request.postDataJSON()
    if (body.action === 'features')
      return route.fulfill({
        json: {
          ...info,
          status: 'ready',
          features: { commit: true, accountScope: false, historyImages: false },
        },
      })
    if (body.action === 'check')
      return route.fulfill({ json: { ...info, status: 'available' } })
    seen.body = body
    approvals++
    return route.fulfill({ json: { status: 'updating' } })
  })
  seen.stage = 'host'
  await button('账号菜单', page).first().click()
  await page.getByText('设置', { exact: true }).last().click()
  await button('Codex', page).last().click()
  const global = page.locator('.cx-host-settings')
  await global.getByText(/Codex CLI · \d+\./).waitFor()
  assert.equal(
    await global.locator('.cx-cli-path').textContent(),
    info.executable,
  )
  await button('检查更新', global).click()
  await button('升级', global).click()
  const dialog = page.getByRole('dialog', { name: '确认操作' })
  await dialog.getByText(/0\.9\.0.*0\.10\.0/).waitFor()
  await button('取消', dialog).click()
  assert.equal(approvals, 0)
  await page.keyboard.press('Escape')
  seen.stage = 'panel'
  await button('Codex 设置').click()
  await button('账号与 CLI').click()
  await cx.getByText(/Codex CLI · \d+\./).waitFor()
  if (process.env.TEST_SCREENSHOTS)
    await cx.screenshot({
      path: path.join(process.env.TEST_SCREENSHOTS, 'cli-desktop.png'),
    })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 760 })
  await button('返回 Codex').click({ trial: true })
  await button('检测能力').press('Enter')
  await cx.getByText(/部分历史记录和委派结果可能无法恢复/).waitFor()
  assert.equal(approvals, 0)
  assert.ok(
    await cx
      .locator('.cx-page-scroll')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await button('检查更新').press('Enter')
  await cx.getByText('可升级至 0.10.0').waitFor()
  assert.equal(
    await cx.getByText(/部分历史记录和委派结果可能无法恢复/).count(),
    0,
  )
  assert.ok(
    await cx
      .locator('.cx-page-scroll')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  if (process.env.TEST_SCREENSHOTS)
    await cx.screenshot({
      path: path.join(process.env.TEST_SCREENSHOTS, 'cli-mobile.png'),
    })
  await button('升级').press('Enter')
  await button('确认', dialog).click()
  await cx.getByText('正在升级…').waitFor()
  assert.ok(await button('检查更新').isDisabled())
  await cx.getByText('升级成功').waitFor()
  await cx.getByText('Codex CLI · 0.10.0').waitFor()
  assert.equal(approvals, 1)
  assert.deepEqual(seen.body, { action: 'upgrade', confirmed: true, ...info })
  await button('返回 Codex').click()
  assert.equal(await editor.inputValue(), draft)
  assert.ok(!seen.pageError)
}
withDsh({
  native: true,
  seen,
  exercise,
  respond: async (_, res) => res.writeHead(404).end(),
}).then(
  () =>
    console.log(
      'PASS CLI settings, native dialog, keyboard, IME, mobile, dark mode and draft',
    ),
  (error) => {
    console.error(
      seen,
      error.message.slice(0, 600),
      error.stack?.match(/cli-update.cjs:\d+/)?.[0],
    )
    process.exitCode = 1
  },
)
