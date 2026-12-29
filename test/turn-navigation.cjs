// Opt-in. Same isolated DSH, Chrome and CLI as native-ui.cjs.
const assert = require('node:assert/strict')
const path = require('node:path')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const seen = { count: 0 }
const turns = [
  [
    '检查 sum.js 的实现',
    '求和函数使用了减法。传入 2 和 3 时会得到 -1，预期是 5。',
  ],
  [
    '怎么复现这个问题？',
    '调用 sum(2, 3) 即可复现。建议先添加一条失败用例，再修改函数。',
  ],
  [
    '负数和零也需要覆盖吗？',
    '需要。负数可以暴露符号错误，零可以用来检查加法的单位元。',
  ],
  [
    '列一下需要测试的输入',
    '建议使用三组输入。\n\n|输入|预期|\n|---|---|\n|2, 3|5|\n|2, -3|-1|\n|0, 4|4|',
  ],
  [
    '最小改动是什么？',
    '将函数体中的减号改为加号。\n\n```js\nexport const sum = (a, b) => a + b\n```',
  ],
  [
    '还有哪些风险？',
    '如果调用方传入字符串，加号会拼接文本。可以先确认函数是否只接受数字。',
  ],
  ['保留现有的函数签名', '可以保留参数和导出方式，只修改运算符。'],
  [
    '总结验证步骤',
    '先复现原始问题，再验证正数、负数和零，最后运行项目的完整测试。',
  ],
]
async function respond(req, res) {
  if (req.url !== '/v1/responses') return res.writeHead(404).end()
  for await (const chunk of req) void chunk
  const n = seen.count++
  const text = turns[n][1]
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
async function exercise(page) {
  const cx = page.locator('.dscx')
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })
  const log = cx.locator('.cx-log')
  const nav = cx.getByRole('navigation', { name: '对话时间线' })
  const marks = nav.getByRole('button', { name: /跳转到第/ })
  const preview = cx.locator('.cx-turn-preview')
  const shot = async (name) => {
    if (process.env.TEST_SCREENSHOTS)
      await page.screenshot({
        path: path.join(process.env.TEST_SCREENSHOTS, name + '.png'),
        animations: 'disabled',
      })
  }
  for (const [index, [prompt, answer]] of turns.entries()) {
    seen.stage = 'send turn ' + index
    await editor.fill(prompt)
    await editor.press('Enter')
    await cx.getByText(answer.split('\n')[0], { exact: true }).first().waitFor()
    await cx
      .locator('.cx-result')
      .getByText('已完成', { exact: true })
      .waitFor()
    if (!index) assert.equal(await nav.count(), 0)
  }
  seen.stage = 'navigate'
  assert.equal(await marks.count(), turns.length)
  await marks.last().and(page.locator('[aria-current]')).waitFor()
  await editor.fill('保留草稿')
  await marks.nth(2).hover()
  await preview.getByText(turns[2][1], { exact: true }).waitFor()
  await marks.nth(2).click()
  await cx.locator('.cx-jump').waitFor()
  const relativeTop = async (index) =>
    (await cx.locator('.cx-ask').nth(index).boundingBox()).y -
    (await log.boundingBox()).y
  assert.ok(Math.abs((await relativeTop(2)) - 16) < 2)
  await marks.nth(3).hover()
  await preview.getByText(turns[3][0]).waitFor()
  assert.doesNotMatch(await preview.innerText(), /---|\|/)
  await marks.nth(1).hover()
  await shot('turn-navigation')
  seen.stage = 'keyboard'
  await marks.nth(2).focus()
  await page.keyboard.press('ArrowUp')
  await preview.getByText(turns[1][0]).waitFor()
  await page.keyboard.press('Enter')
  await marks.nth(1).and(page.locator('[aria-current]')).waitFor()
  assert.ok(Math.abs((await relativeTop(1)) - 16) < 2)
  await cx.locator('.cx-jump').click()
  await marks.last().and(page.locator('[aria-current]')).waitFor()
  assert.equal(await editor.inputValue(), '保留草稿')
  seen.stage = 'dark and narrow'
  await page.setViewportSize({ width: 390, height: 760 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await marks.first().click()
  await marks.nth(1).hover()
  await preview.waitFor()
  assert.ok(await log.evaluate((el) => el.scrollWidth <= el.clientWidth))
  const box = await preview.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 390)
  await shot('turn-navigation-mobile')
  await page.setViewportSize({ width: 1320, height: 860 })
  seen.stage = 'switch session'
  await cx.getByRole('button', { name: '新会话', exact: true }).first().click()
  await nav.waitFor({ state: 'detached' })
  await cx.locator('.cx-history-pane').waitFor()
  await cx
    .locator('.cx-session-row .cx-option')
    .filter({ hasText: turns[0][0] })
    .first()
    .click()
  await marks.nth(7).waitFor()
  await marks.nth(2).click()
  await cx.getByRole('button', { name: '新会话', exact: true }).first().click()
  await nav.waitFor({ state: 'detached' })
  await cx.locator('.cx-history-pane').waitFor()
  await cx
    .locator('.cx-session-row .cx-option')
    .filter({ hasText: turns[0][0] })
    .first()
    .click()
  await marks.nth(7).waitFor()
  assert.ok(
    Math.abs((await relativeTop(2)) - 16) < 2,
    'restore the session reading anchor',
  )
  await cx.getByRole('button', { name: '新会话', exact: true }).first().click()
  await nav.waitFor({ state: 'detached' })
  // Replay an older page without issuing dozens of additional CLI turns.
  seen.stage = 'paginated history'
  await page.route('**/api/codex?id=*', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    for (const row of json.list) row.nextCursor = 'fixture'
    await route.fulfill({ response, json })
  })
  const history = Array.from({ length: 40 }, (_, i) => [
    { kind: '你', turnId: 'old-' + i, text: '历史提问 ' + i },
    { kind: 'Codex', turnId: 'old-' + i, text: '历史回答 ' + i },
  ]).flat()
  await page.route('**/api/codex/older?*', (route) =>
    route.fulfill({ json: { messages: history, nextCursor: null } }),
  )
  await cx.locator('.cx-history-pane').waitFor()
  await cx
    .locator('.cx-session-row .cx-option')
    .filter({ hasText: turns[0][0] })
    .first()
    .click()
  await marks.nth(2).click()
  const before = await relativeTop(2)
  await nav.getByRole('button', { name: '加载更早轮次' }).click()
  await marks.nth(47).waitFor({ state: 'attached' })
  assert.ok(Math.abs((await relativeTop(42)) - before) < 2)
  await marks.first().click()
  assert.ok(Math.abs((await relativeTop(0)) - 16) < 2)
  await marks.first().press('End')
  await preview.getByText(turns.at(-1)[0]).waitFor()
  await page.keyboard.press('Enter')
  await marks.last().and(page.locator('[aria-current]')).waitFor()
  assert.equal(await editor.inputValue(), '保留草稿')
  seen.stage = 'windowed replies, in-page find, draft reload'
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.cx-window').length > 30 &&
      document.querySelectorAll('.cx-reply').length < 35,
  )
  const by = (name) => cx.getByRole('button', { name, exact: true }).first()
  await by('收起 · Codex工作区').click()
  const floating = by('展开 · Codex工作区')
  await floating.click({ trial: true })
  const opener = await floating.boundingBox()
  assert.ok(opener.y + opener.height <= (await nav.boundingBox()).y)
  await by('添加').click()
  await by('查找已加载消息').click()
  const find = cx.getByLabel('查找已加载消息', { exact: true })
  assert.ok(opener.x + opener.width <= (await find.boundingBox()).x)
  await find.fill('历史回答 ')
  await cx.getByText('1 / 40', { exact: true }).waitFor()
  await find.press('Shift+Enter')
  await cx.getByText('40 / 40', { exact: true }).waitFor()
  await find.press('Enter')
  await cx.getByText('1 / 40', { exact: true }).waitFor()
  assert.equal(
    await page.evaluate(() => CSS.highlights.get('cx-found').size),
    40,
  )
  await find.press('Escape')
  await page.unrouteAll({ behavior: 'wait' })
  await by('新会话').click()
  await editor.fill('刷新后保留的草稿')
  await page.reload()
  await page.getByRole('button', { name: 'Codex', exact: true }).first().click()
  await editor.waitFor()
  if (
    await page
      .getByRole('button', { name: '登录', exact: true })
      .first()
      .waitFor({ timeout: 2000 })
      .then(
        () => true,
        () => false,
      )
  )
    await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () =>
      document.querySelector('.cx-prompt textarea')?.value ===
      '刷新后保留的草稿',
  )
  assert.equal(await editor.inputValue(), '刷新后保留的草稿')
  await by('添加').click()
  await by('清空当前草稿').click()
  await page.getByRole('button', { name: '确认', exact: true }).last().click()
  await page.waitForFunction(
    () => document.querySelector('.cx-prompt textarea')?.value === '',
  )
  assert.ok(!seen.pageError && !seen.failed)
}
withDsh({ native: true, respond, seen, exercise }).then(
  () =>
    console.log(
      'PASS left turn navigation, keyboard, previews, jump, narrow mode and isolation',
    ),
  (err) => {
    console.error(
      seen,
      err.message.slice(0, 1400),
      err.stack?.split('\n').find((line) => line.includes('exercise')),
    )
    process.exitCode = 1
  },
)
