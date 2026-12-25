const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const seen = {}
async function exercise(page) {
  const cx = page.locator('.dscx:not(.cx-host-settings)')
  const button = (name) => cx.getByRole('button', { name, exact: true })
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })
  const confirm = () =>
    page
      .getByRole('dialog', { name: '确认操作' })
      .getByRole('button', { name: '确认', exact: true })
      .click()
  seen.stage = 'skills'
  await editor.fill('/skills')
  await editor.press('Enter')
  await cx.locator('.cx-skill-install summary').press('Enter')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 390, height: 760 })
  const source = cx.getByLabel('技能来源')
  await page.route('**/api/codex/skills', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { names: ['example'] } })
      : route.continue(),
  )
  await button('精选技能').click()
  await cx.getByRole('combobox', { name: '精选技能' }).selectOption('example')
  assert.equal(await source.inputValue(), 'example')
  await button('安装技能').click()
  await page
    .getByRole('dialog', { name: '确认操作' })
    .getByRole('button', { name: '取消', exact: true })
    .click()
  await source.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(await page.getByRole('dialog', { name: '确认操作' }).count(), 0)
  const upload = cx.locator('.cx-skill-install input[type=file]')
  assert.ok(await upload.last().evaluate((e) => e.webkitdirectory))
  const md = {
    name: 'SKILL.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(
      '---\nname: fixture-demo\ndescription: test import\n---\nUse this for a test.',
    ),
  }
  await upload.first().setInputFiles(md)
  await confirm()
  await cx.getByText('已安装 fixture-demo，下一轮即可使用。').waitFor()
  assert.ok(
    await cx
      .locator('.cx-page-scroll')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await cx.getByText('fixture-demo', { exact: true }).click()
  assert.match(await editor.inputValue(), /\$fixture-demo/)
  seen.stage = 'browser login'
  await button('登录与账号').click()
  const method = cx.getByRole('combobox', { name: '登录方式' })
  await method.selectOption('browser')
  await button('获取登录链接').press('Enter')
  const link = cx.getByRole('link', { name: '打开 OpenAI 验证页' })
  await link.waitFor()
  assert.equal(
    new URL(await link.getAttribute('href')).origin,
    'https://auth.openai.com',
  )
  assert.equal(await cx.locator('.cx-code-ticket').count(), 0)
  await button('取消登录').click()
  await cx.getByText('已取消本次登录。').waitFor()
  seen.stage = 'credentials'
  await page.route('**/api/codex/account', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const { action, secret } = route.request().postDataJSON()
    seen[action] = secret === 'fixture'
    return route.fulfill({ json: { status: 'idle', authenticated: false } })
  })
  for (const [id, label] of [
    ['apiKey', 'OpenAI API Key'],
    ['accessToken', 'Codex Access Token'],
  ]) {
    await method.selectOption(id)
    const input = cx.getByLabel(label, { exact: true })
    await input.fill('fixture')
    assert.equal(await input.getAttribute('type'), 'password')
    await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    assert.ok(!seen[id])
    await button('登录').press('Enter')
    await page.waitForFunction(
      () => !document.querySelector('.cx-device input')?.disabled,
    )
    assert.equal(await input.inputValue(), '')
    assert.ok(seen[id])
  }
  assert.ok(
    await cx
      .locator('.cx-page-scroll')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await button('返回 Codex').click()
  assert.match(await editor.inputValue(), /\$fixture-demo/)
  assert.ok(!seen.pageError)
}
withDsh({
  native: true,
  seen,
  exercise,
  respond: async (_, res) => res.writeHead(404).end(),
}).then(
  () => console.log('PASS skills and login'),
  (e) => {
    console.error(
      seen,
      e.message.slice(0, 460),
      e.stack?.match(/skills-login.cjs:\d+/)?.[0],
    )
    process.exitCode = 1
  },
)
