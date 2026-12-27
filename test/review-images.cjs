const assert = require('node:assert/strict')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const seen = { requests: 0 }
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
async function respond(req, res) {
  if (req.url !== '/v1/responses') return res.writeHead(404).end()
  let body = ''
  for await (const chunk of req) body += chunk
  const data = JSON.parse(body)
  const n = ++seen.requests
  const id = 'r' + n
  if (n === 1) seen.commit = JSON.stringify(data.input).includes(seen.sha)
  const text =
    n === 1
      ? JSON.stringify({
          findings: [],
          overall_correctness: 'patch is correct',
          overall_explanation: 'COMMIT_REVIEW',
          overall_confidence_score: 1,
        })
      : 'IMAGES_RECEIVED'
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const event = (type, value) =>
    res.write(
      'event: ' +
        type +
        '\ndata: ' +
        JSON.stringify({ type, ...value }) +
        '\n\n',
    )
  const item = {
    id: 'msg' + n,
    role: 'assistant',
    type: 'message',
    content: [],
  }
  event('response.created', { response: { id } })
  event('response.output_item.added', { item })
  event('response.output_text.delta', { delta: text })
  event('response.output_item.done', {
    item: { ...item, content: [{ type: 'output_text', text }] },
  })
  event('response.completed', {
    response: { id, status: 'completed', output: [] },
  })
  res.end()
}
async function exercise(page, project, _url, { env }) {
  const cx = page.locator('.dscx')
  const button = (name) => cx.getByRole('button', { name, exact: true }).first()
  const task = cx.getByRole('textbox', { name: '任务', exact: true })
  const send = async (text) => {
    await task.fill(text)
    await task.press('Enter')
  }
  const shot = async (name) => {
    if (process.env.TEST_SCREENSHOTS)
      await page.screenshot({
        path: process.env.TEST_SCREENSHOTS + '/' + name + '.png',
      })
  }
  await task.waitFor()
  seen.stage = 'schema'
  await button('Codex 设置').click()
  await button('账号与 CLI').click()
  await button('检测能力').click()
  await cx.getByText('指定提交审查', { exact: true }).first().waitFor()
  await button('返回 Codex').click()
  seen.stage = 'review progress'
  for (const name of ['count', 'sum'])
    fs.appendFileSync(project + '/' + name + '.js', '// change\n')
  const checked = cx.getByRole('checkbox', { name: '已审查', exact: true })
  await send('/diff')
  await checked.first().press('Space')
  await checked.last().press('Space')
  const keys = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('dsh.codex.reviewed.v1')),
  )
  assert.equal(keys.length, 2)
  assert.ok(keys.every((key) => /^[a-f0-9]{64}$/.test(key)))
  await button('关闭变更面板').click()
  fs.appendFileSync(project + '/count.js', '// changed\n')
  await page.reload({ waitUntil: 'domcontentloaded' })
  const welcome = page
    .getByRole('button', { name: '继续', exact: true })
    .first()
  if (
    await welcome.waitFor({ timeout: 3000 }).then(
      () => true,
      () => false,
    )
  )
    await welcome.click()
  if (
    await page
      .getByRole('button', { name: '登录', exact: true })
      .first()
      .waitFor({ timeout: 1500 })
      .then(
        () => true,
        () => false,
      )
  )
    await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Codex', exact: true }).first().click()
  await task.waitFor()
  await send('/diff')
  await checked.nth(1).waitFor()
  await cx.getByText('1 / 2', { exact: true }).first().waitFor()
  assert.equal(await checked.first().isChecked(), false)
  assert.equal(await checked.last().isChecked(), true)
  await button('关闭变更面板').click()
  seen.stage = 'picker'
  seen.sha = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: project,
    env,
    encoding: 'utf8',
  }).trim()
  await send('/review --commit HEAD')
  await cx
    .getByText(/用法：\/review --commit/)
    .first()
    .waitFor()
  assert.equal(seen.requests, 0)
  await send('/review-new --commit')
  const search = cx.getByLabel('筛选提交')
  await search.fill('Fixture')
  await search.dispatchEvent('keydown', {
    key: 'Enter',
    isComposing: true,
    bubbles: true,
  })
  assert.equal(seen.requests, 0)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 800 })
  const pick = button('审查提交 ' + seen.sha.slice(0, 10))
  await pick.waitFor()
  await shot('commits')
  await pick.press('Enter')
  await cx
    .getByText(/COMMIT_REVIEW/)
    .first()
    .waitFor({ timeout: 20000 })
  assert.ok(seen.commit)
  seen.stage = 'images'
  await cx
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      [1, 2].map((n) => ({
        name: n + '.png',
        mimeType: 'image/png',
        buffer: Buffer.from(png, 'base64'),
      })),
    )
  await button('预览第 2 张图片').waitFor()
  await send('查看两张图片')
  await cx
    .getByText(/IMAGES_RECEIVED/)
    .first()
    .waitFor({ timeout: 20000 })
  await task.fill('保留草稿')
  await button('查看 2 张历史图片').press('Enter')
  await button('放大历史图片').waitFor()
  await button('下一张').click()
  await button('放大历史图片').click()
  await page.getByRole('button', { name: '关闭图片预览' }).first().click()
  await shot('history-image')
  await button('添加到当前草稿').press('Enter')
  await button('预览第 1 张图片').waitFor()
  assert.equal(await task.inputValue(), '保留草稿')
  assert.equal(seen.requests, 2)
  assert.ok(!seen.pageError && !seen.failed)
}
withDsh({ seen, native: true, respond, exercise }).then(
  () => console.log('PASS', seen),
  (e) => {
    console.error(seen, e)
    process.exitCode = 1
  },
)
