// Opt-in with the same isolated Chrome and CLI environment as browser.cjs.
const assert = require('node:assert/strict')
const path = require('node:path')
const { withDsh } = require('./helpers/dsh-agent.cjs')

const seen = { count: 0 }
const second = Promise.withResolvers()
const finish = Promise.withResolvers()
const progress = '我再用一组负数输入，核对实际结果。'
const reply =
  '问题出在 `sum.js` 的减号。传入 `2` 和 `-3` 时，实际结果是 **5**，正确结果是 **-1**。\n\n把 `a - b` 改成 `a + b`，再补一条包含负数的测试。'
const commands = [
  'git status --short',
  'cat sum.js',
  'git log -1 --oneline',
  'node --input-type=module -e "import { sum } from \'./sum.js\'; console.log(sum(2, -3))"',
]
async function respond(req, res) {
  if (req.method !== 'POST' || req.url !== '/v1/responses')
    return res.writeHead(404).end()
  for await (const chunk of req) void chunk
  const n = ++seen.count
  if (n === 3) await second.promise
  if (n === 5) await finish.promise
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const emit = (type, fields) =>
    res.write(
      'event: ' +
        type +
        '\ndata: ' +
        JSON.stringify({ type, ...fields }) +
        '\n\n',
    )
  const id = 'resp_' + n
  emit('response.created', { response: { id } })
  function say(text, phase) {
    const item = {
      type: 'message',
      id: 'm' + n,
      role: 'assistant',
      phase,
      content: [],
    }
    emit('response.output_item.added', { item })
    emit('response.output_text.delta', { delta: text })
    emit('response.output_item.done', {
      item: { ...item, content: [{ type: 'output_text', text }] },
    })
  }
  if (n === 3) say(progress, 'commentary')
  if (n <= 4 || n === 6) {
    const item = {
      type: 'function_call',
      id: 'fc' + n,
      call_id: 'c' + n,
      name: 'exec_command',
      arguments: JSON.stringify({ cmd: commands[n - 1] || 'exit 2' }),
    }
    emit('response.output_item.added', { item: { ...item, arguments: '' } })
    emit('response.output_item.done', { item })
  } else say(n === 5 ? reply : '命令返回了非零退出码。', 'final_answer')
  emit('response.completed', {
    response: { id, status: 'completed', output: [] },
  })
  res.end()
}

async function exercise(page) {
  const cx = page.locator('.dscx')
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })
  const ask = async (text) => {
    await editor.fill(text)
    await editor.press('Enter')
  }
  const shot = async (name) => {
    if (process.env.TEST_SCREENSHOTS)
      await cx.screenshot({
        path: path.join(process.env.TEST_SCREENSHOTS, name + '.png'),
        animations: 'disabled',
      })
  }
  const button = (name) => cx.getByRole('button', { name, exact: true })
  await button('了解项目').click()
  assert.match(await editor.inputValue(), /目录结构/)
  await editor.fill('')
  assert.equal(await button('项目工具').count(), 0)
  if (process.env.TEST_SCREENSHOTS) {
    const capture = (name) =>
      page.screenshot({
        path: path.join(process.env.TEST_SCREENSHOTS, name + '.png'),
        animations: 'disabled',
      })
    await capture('home')
    await page.emulateMedia({ colorScheme: 'dark' })
    await capture('home-dark')
    await page.emulateMedia({ colorScheme: 'light' })
  }
  await page.setViewportSize({ width: 390, height: 760 })
  await shot('home-mobile')
  await page.setViewportSize({ width: 1320, height: 860 })
  seen.stage = 'fold initial commands'
  await ask('检查一下 sum.js，为什么传入负数时结果不对？')
  const groups = cx.locator('.cx-tools-toggle')
  const toggle = groups.first()
  await toggle.filter({ hasText: '已运行 2 条命令' }).waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await cx.locator('.cx-command').count(), 0)
  await toggle.press('Enter')
  const command = cx.locator('.cx-command').nth(1)
  await command.locator('summary').click()
  await command.locator('pre').filter({ hasText: 'a - b' }).waitFor()
  seen.stage = 'keep open through new command activity and final answer'
  second.resolve()
  await toggle.filter({ hasText: '已运行 4 条命令' }).waitFor()
  await cx.getByText(progress, { exact: true }).waitFor()
  assert.ok(await command.locator('pre').isVisible())
  finish.resolve()
  await cx.locator('.cx-result').getByText('已完成').waitFor()
  assert.equal(await groups.count(), 1)
  assert.equal(await cx.locator('.cx-command').count(), 4)
  await command.locator('pre').filter({ hasText: 'a - b' }).waitFor()
  await shot('tools-open')
  await toggle.press('Space')
  await cx.locator('.cx-timeline').waitFor({ state: 'hidden' })
  assert.ok(await cx.getByText(/问题出在/).isVisible())
  await editor.focus()
  await shot('tools')
  await page.setViewportSize({ width: 390, height: 760 })
  await toggle.click()
  await cx.locator('.cx-command').last().locator('summary').click()
  await cx.locator('.cx-command').last().locator('pre').waitFor()
  assert.ok(
    await cx
      .locator('.cx-log')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await shot('tools-mobile')
  await page.setViewportSize({ width: 1320, height: 860 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await shot('tools-dark')
  seen.stage = 'new turn must get an independent disclosure and visible failure'
  await ask('再检查一下异常退出的情况。')
  await cx.getByText('命令返回了非零退出码。').waitFor()
  assert.equal(await groups.count(), 2)
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  assert.equal(await groups.last().getAttribute('aria-expanded'), 'false')
  assert.match(await groups.last().innerText(), /1 次失败/)
  await groups.last().click()
  await cx.getByText('退出码 2', { exact: true }).first().waitFor()
  assert.ok(seen.stream && !seen.failed && !seen.pageError && seen.count === 7)
  console.log(
    'PASS collapsed tool timeline, live expansion, terminal output, small viewport and failed commands',
  )
}

withDsh({
  respond,
  seen,
  exercise,
  release() {
    second.resolve()
    finish.resolve()
  },
}).catch((error) => {
  console.error(
    'Tool timeline check failed',
    seen.stage,
    error.stack?.match(/tool-timeline.cjs:\d+/)?.[0],
  )
  process.exitCode = 1
})
