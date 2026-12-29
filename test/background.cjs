// Temporary DSH, real CLI, loopback-only model. No personal chats are opened.
const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const seen = { count: 0 }
const gate = Promise.withResolvers()
async function respond(req, res) {
  if (req.url !== '/v1/responses') return res.writeHead(404).end()
  for await (const chunk of req) void chunk
  const n = ++seen.count
  if (n === 1) await gate.promise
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
async function exercise(page) {
  const cx = page.locator('.dscx')
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })
  const button = (name) =>
    cx.getByRole('button', { name, exact: true }).first()
  const bytes = Buffer.alloc(5 * 1024 * 1024)
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK2cAAAAASUVORK5CYII=',
    'base64',
  ).copy(bytes)
  async function attach() {
    await cx
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: 'test.png',
        mimeType: 'image/png',
        buffer: bytes,
      })
    await button('预览第 1 张图片').waitFor()
  }
  for (let i = 0; i < 4; i++) {
    const title = 'Example ' + i
    seen.stage = 'turn ' + i
    await editor.fill(title)
    await editor.press('Enter')
    if (!i) {
      seen.stage = 'native background task notice'
      await button('停止').waitFor()
      await button('新会话').click()
      await cx.locator('.cx-welcome').waitFor()
      // Leave the Codex panel itself. The shell must avoid fetching messages.
      const summary = page.waitForResponse((r) =>
        r.url().endsWith('/api/codex?summary=1'),
      )
      await page
        .getByRole('button', { name: '新建会话', exact: true })
        .first()
        .click()
      await cx.waitFor({ state: 'detached' })
      assert.deepEqual(Object.keys(await (await summary).json()), ['list'])
      gate.resolve()
      await page
        .getByRole('alert')
        .filter({ hasText: 'Codex · 已完成 · ' + title })
        .first()
        .waitFor()
      await page
        .getByRole('button', { name: 'Codex', exact: true })
        .first()
        .click()
      await cx.locator('.cx-history-pane').waitFor()
      await cx
        .locator('.cx-session-row .cx-option')
        .filter({ hasText: title })
        .first()
        .click()
    }
    await cx.locator('.cx-result').getByText('已完成').waitFor()
    seen.stage = 'archive with unsent image ' + i
    await attach()
    await cx.locator('.cx-history-pane').waitFor()
    await cx
      .locator('.cx-session-row')
      .filter({ hasText: title })
      .first()
      .hover()
    await button('管理会话 · ' + title).click()
    await button('归档').click()
    await page
      .getByRole('button', { name: '确认', exact: true })
      .last()
      .click()
    await cx.locator('.cx-welcome').waitFor()
  }
  seen.stage = 'image budget reclaimed'
  assert.equal(await cx.locator('.cx-attachments img').count(), 0)
  await attach()
  assert.equal(await cx.getByText(/草稿图片合计不能超过/).count(), 0)
  assert.ok(!seen.pageError)
}
withDsh({
  native: true,
  respond,
  seen,
  exercise,
  release: () => gate.resolve(),
}).then(
  () =>
    console.log('PASS native task notice and image budget after archive'),
  (e) => {
    console.error(seen, e.message.slice(0, 550))
    process.exitCode = 1
  },
)
