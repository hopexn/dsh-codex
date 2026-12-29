// Verify the live DSH locale store and both preference surfaces in an isolated profile.
const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')

const seen = {}
async function exercise(page) {
  const panel = page.locator('.dscx:not(.cx-host-settings)')
  const button = (name) =>
    panel.getByRole('button', { name, exact: true }).first()
  const capture = async (name) => {
    if (process.env.TEST_SCREENSHOTS)
      await panel.screenshot({
        path: process.env.TEST_SCREENSHOTS + '/' + name + '.png',
        animations: 'disabled',
      })
  }
  const draft = '设置 high 测试'
  const editor = panel.locator('textarea').first()
  const choose = panel.locator('.cx-preferences select').first()
  await editor.fill(draft)
  await button('模型和思考强度').click()
  const slider = panel.getByRole('slider')
  await slider.waitFor()
  await slider.press('Home')
  const level = await slider.getAttribute('aria-valuetext')
  assert.match(level, /^(关闭思考|最低|低|中|高|极高|Max|Ultra)$/)
  await page.keyboard.press('Escape')
  await button('Codex 设置').click()
  assert.equal(await choose.inputValue(), 'auto')
  const labels = {
    ja: '言語',
    es: 'Idioma',
    fr: 'Langue',
    de: 'Sprache',
    ru: 'Язык',
    pt: 'Idioma',
  }
  assert.deepEqual(
    await choose
      .locator('option')
      .evaluateAll((nodes) => nodes.map((n) => n.value)),
    ['auto', 'zh', 'en', ...Object.keys(labels)],
  )
  for (const [id, label] of Object.entries(labels)) {
    await choose.selectOption(id)
    await panel.getByRole('combobox', { name: label, exact: true }).waitFor()
    assert.equal(await panel.getAttribute('lang'), id)
    assert.ok(
      await panel
        .locator('.cx-page-scroll')
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    if (id === 'ru') await capture('settings-ru')
    assert.doesNotMatch(
      await panel.innerText(),
      /常规|设置|对话|模型与任务|界面/,
    )
  }
  await choose.selectOption('en')
  await capture('settings-en')
  await button('Back to Codex').click()
  await button('Collapse · Codex workspaces').press('Enter')
  await button('Expand · Codex workspaces').press('Space')
  await button('Add project').waitFor()
  assert.equal(await editor.inputValue(), draft)
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN')
  await editor.fill('/effort')
  await editor.press('Enter')
  await capture('effort-en')
  assert.match(
    await slider.getAttribute('aria-valuetext'),
    /^(Off|Minimal|Low|Medium|High|XHigh|Max|Ultra)$/,
  )
  await page.keyboard.press('Escape')
  await editor.fill(draft)
  await button('Codex settings').click()
  await choose.selectOption('zh')
  await button('返回 Codex').click()
  seen.stage = 'host language'
  await page.getByRole('button', { name: '账号菜单' }).click()
  await page.getByText('设置', { exact: true }).last().click()
  await page.getByRole('button', { name: '中文', exact: true }).click()
  await page.getByText('English', { exact: true }).last().click()
  await page.locator('html[lang^=en]').waitFor()
  await page.getByRole('button', { name: 'Codex', exact: true }).last().click()
  const host = page.locator('.cx-host-settings')
  const pref = host.locator('select').first()
  assert.equal(await pref.inputValue(), 'zh')
  await host.getByText('语言', { exact: true }).waitFor()
  await pref.selectOption('auto')
  await host.getByText('Language', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await button('Codex settings').click()
  assert.equal(await choose.inputValue(), 'auto')
  await choose.selectOption('zh')
  await button('返回 Codex').click()
  assert.equal(await editor.inputValue(), draft)
  await button('模型和思考强度').click()
  assert.equal(await slider.getAttribute('aria-valuetext'), level)
  await page.keyboard.press('Escape')
  seen.stage = 'live host switch'
  await button('Codex 设置').click()
  await choose.selectOption('auto')
  await button('Back to Codex').click()
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByText('Settings', { exact: true }).last().click()
  await page
    .getByRole('button', { name: 'General', exact: true })
    .first()
    .click()
  await page.getByRole('button', { name: 'English', exact: true }).click()
  await page.getByText('中文', { exact: true }).last().click()
  await page.locator('html[lang^=zh]').waitFor()
  await page.keyboard.press('Escape')
  await button('Codex 设置').click()
  assert.equal(await choose.inputValue(), 'auto')
  await button('模型与任务').click()
  const efforts = panel.getByRole('combobox', { name: '默认思考强度' })
  await efforts.locator('option[value="high"]').waitFor({ state: 'attached' })
  assert.equal(
    await efforts.locator('option[value="high"]').textContent(),
    '高',
  )
  for (const [id, label] of [
    ['max', 'Max'],
    ['ultra', 'Ultra'],
  ]) {
    const option = efforts.locator('option[value="' + id + '"]')
    if (await option.count()) assert.equal(await option.textContent(), label)
  }
  await efforts.selectOption('high')
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dsh.codex.preferences.v1')).effort,
    ),
    'high',
  )
  await button('常规').click()
  await choose.selectOption('en')
  seen.stage = 'reload'
  await page.reload()
  const signIn = page.getByRole('button', { name: '登录', exact: true }).first()
  if (
    await signIn.waitFor({ timeout: 3000 }).then(
      () => true,
      () => false,
    )
  )
    await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Codex', exact: true }).first().click()
  await button('Codex settings').click()
  assert.equal(await choose.inputValue(), 'en')
  seen.stage = 'narrow project commands'
  await page.setViewportSize({ width: 320, height: 760 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  const noOverflow = async () => {
    assert.ok(
      await panel
        .locator('.cx-page-scroll')
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
  }
  for (const [locale, heading] of [
    ['de', 'Geplante Aufgabe'],
    ['ru', 'Задача по расписанию'],
  ]) {
    await choose.selectOption(locale)
    await panel.locator('.cx-return').click()
    const task = '/schedule ' + draft
    await editor.fill(task)
    await editor.press('Enter')
    await panel.getByRole('heading', { name: heading, exact: true }).waitFor()
    const field = panel.locator('.cx-templates textarea')
    assert.equal(await field.inputValue(), draft)
    assert.match(
      await panel.locator('pre').innerText(),
      /codex_run.*codex_result/s,
    )
    await noOverflow()
    await capture('schedule-' + locale)
    await field.press('Escape')
    assert.equal(await editor.inputValue(), task)
    await editor.fill('/review --commit')
    await editor.press('Enter')
    await panel.locator('.cx-commits code').first().waitFor()
    await noOverflow()
    await capture('commits-' + locale)
    await panel.locator('.cx-commits input').press('Escape')
    await editor.fill('/config')
    await editor.press('Enter')
    await choose.waitFor()
  }
  assert.ok(!seen.pageError)
}
withDsh({
  native: true,
  seen,
  exercise,
  respond: async (_, res) => res.writeHead(404).end(),
}).then(
  () => console.log('PASS language override, host locale and reasoning labels'),
  (err) => {
    console.error(seen, err)
    process.exitCode = 1
  },
)
