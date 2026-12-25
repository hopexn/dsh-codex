const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const seen = { count: 0 }
async function respond(req, res) {
  if (!['/custom/v1/models', '/custom/v1/responses'].includes(req.url))
    return res.writeHead(404).end()
  if (req.headers.authorization !== 'Bearer fixture-secret') {
    seen.wrongAuth = true
    return res.writeHead(401).end()
  }
  if (req.url === '/custom/v1/models') {
    seen.count++
    return res.end(
      JSON.stringify({ data: [{ id: 'sample-one' }, { id: 'sample-two' }] }),
    )
  }
  let body = ''
  for await (const chunk of req) body += chunk
  seen.model = JSON.parse(body).model
  const text = 'API 连接成功'
  const n = 1
  const id = 'r' + n
  const item = {
    id: 'm' + n,
    type: 'message',
    role: 'assistant',
    phase: 'final_answer',
    content: [],
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const event of [
    { type: 'response.created', response: { id } },
    { type: 'response.output_item.added', item },
    { type: 'response.output_text.delta', delta: text },
    {
      type: 'response.output_item.done',
      item: { ...item, content: [{ type: 'output_text', text }] },
    },
    {
      type: 'response.completed',
      response: { id, status: 'completed', output: [] },
    },
  ])
    res.write(
      'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n',
    )
  res.end()
}
async function exercise(page, project, url) {
  const cx = page.locator('.dscx:not(.cx-host-settings)')
  const button = (name) => cx.getByRole('button', { name, exact: true })
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })
  await editor.fill('保留草稿')
  await button('Codex 设置').click()
  await button('账号与 CLI').click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 390, height: 760 })
  await cx.getByLabel('API 地址').fill(url + '/custom')
  const key = cx.getByLabel('API 密钥')
  await key.fill('fixture-secret')
  await key.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(seen.count, 0)
  await button('获取模型并启用').press('Enter')
  await button('删除并恢复 CLI').waitFor()
  const mode = cx.getByRole('switch', { name: '使用独立 API' })
  assert.equal(await mode.getAttribute('aria-checked'), 'true')
  assert.equal(await key.inputValue(), '')
  assert.ok(
    await cx
      .locator('.cx-page-scroll')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await button('模型与任务').click()
  const models = cx.getByRole('combobox', { name: '默认模型' })
  await models.selectOption('sample-two')
  await button('刷新模型').click()
  await models
    .locator('option[value="sample-one"]')
    .waitFor({ state: 'attached' })
  assert.equal(seen.count, 2)
  await button('返回 Codex').click()
  assert.equal(await editor.inputValue(), '保留草稿')
  await button('模型和思考强度').click()
  await mode.press('Space')
  await cx.locator('.cx-api-switch').getByText('跟随 CLI').waitFor()
  assert.equal(await mode.getAttribute('aria-checked'), 'false')
  await page.keyboard.press('Escape')
  await button('Codex 设置').click()
  await button('账号与 CLI').click()
  await mode.waitFor()
  assert.equal(await cx.getByLabel('API 地址').inputValue(), url + '/custom/v1')
  assert.equal(await key.inputValue(), '')
  await mode.press('Enter')
  await cx
    .locator('.cx-api')
    .getByText(url + '/custom/v1')
    .waitFor()
  assert.equal(await mode.getAttribute('aria-checked'), 'true')
  await button('返回 Codex').click()
  assert.equal(await editor.inputValue(), '保留草稿')
  await editor.press('Enter')
  await cx.getByText('API 连接成功', { exact: true }).first().waitFor()
  assert.equal(seen.model, 'sample-two')
  await cx.locator('.cx-result').getByText('已完成', { exact: true }).waitFor()
  await button('Codex 设置').click()
  await button('账号与 CLI').click()
  await button('删除并恢复 CLI').click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '确认', exact: true })
    .click()
  await cx.locator('.cx-api').getByText('跟随 CLI').waitFor()
  await button('模型与任务').click()
  await models
    .locator('option[value="gpt-6.3-astra"]')
    .waitFor({ state: 'attached' })
  assert.equal(await models.locator('option[value="sample-two"]').count(), 0)
  assert.ok(!seen.wrongAuth && !seen.pageError)
}
withDsh({ native: true, seen, exercise, respond }).then(
  () =>
    console.log(
      'PASS API settings, models, refresh, authenticated turn and draft',
    ),
  (error) => {
    console.error(
      seen,
      error.message.slice(0, 500),
      error.stack?.match(/provider.cjs:\d+/)?.[0],
    )
    process.exitCode = 1
  },
)
