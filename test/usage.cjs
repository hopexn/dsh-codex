const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const seen = {}
async function respond(req, res) {
  if (req.url != '/v1/responses') return res.writeHead(404).end()
  for await (const chunk of req) void chunk
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const id = 'resp_test',
    item = {
      type: 'message',
      id: 'msg_1',
      role: 'assistant',
      content: [{ type: 'output_text', text: 'meter ok' }],
    }
  for (const event of [
    { type: 'response.created', response: { id } },
    { type: 'response.output_item.added', item: { ...item, content: [] } },
    { type: 'response.output_text.delta', delta: 'meter' },
    { type: 'response.output_text.delta', delta: ' ok' },
    { type: 'response.output_item.done', item },
    {
      type: 'response.completed',
      response: {
        id,
        status: 'completed',
        output: [],
        usage: {
          input_tokens: 2000,
          input_tokens_details: { cached_tokens: 500 },
          output_tokens: 101,
          total_tokens: 2101,
        },
      },
    },
  ]) {
    if (event.type === 'response.output_text.delta')
      await new Promise((resolve) => setTimeout(resolve, event.delta === 'meter' ? 350 : 120))
    res.write(
      'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n',
    )
  }
  res.end()
}
async function exercise(page, project, url, { restart }) {
  const cx = () => page.locator('.dscx:not(.cx-host-settings)')
  const button = (name) =>
    cx().getByRole('button', { name, exact: true }).first()
  const input = () => cx().getByRole('textbox', { name: '任务', exact: true })
  const send = async (s) => {
    await input().fill(s)
    await input().press('Enter')
  }
  await send('usage test')
  await cx()
    .locator('.cx-result')
    .getByText('已完成', { exact: true })
    .waitFor()
  const footer = () => cx().locator('.cx-turn-usage')
  const shot = async (name) => {
    if (process.env.TEST_SCREENSHOTS)
      await cx().locator('.cx-reply').last().screenshot({
        animations: 'disabled',
        path: process.env.TEST_SCREENSHOTS + '/' + name + '.png',
      })
  }
  const checkTokens = async () => {
    await footer().getByText('总输入 2,000', { exact: true }).waitFor()
    await footer().getByText('其中缓存命中 500 (25%)', { exact: true }).waitFor()
    await footer().getByText('输出 101', { exact: true }).waitFor()
    assert.doesNotMatch(await footer().innerText(), /[$]|单价|费用/)
  }
  await checkTokens()
  const rate = (await footer().innerText()).match(/[\d,.]+ tok\/s/)?.[0]
  assert.ok(rate)
  await footer().focus()
  await page.getByText(/均速按流式输出片段估算/).first().waitFor()
  await page.keyboard.press('Tab')
  await send('/usage')
  const panel = () => cx().locator('.cx-usage-panel')
  const verify = async () => {
    await panel().locator('.cx-usage-panel-tiles').waitFor()
    assert.match(await panel().innerText(), /2,101/)
    assert.match(await panel().innerText(), /25%/)
  }
  const choose = async (label, value) => {
    const trigger = panel().getByRole('button', {
      name: new RegExp('^' + label + ' · '),
    })
    await trigger.press('Enter')
    await page.getByRole('menuitem', { name: value, exact: true }).click()
    await page.getByRole('menu').waitFor({ state: 'hidden' })
  }
  await verify()
  const day = panel().getByRole('tab', { name: '日', exact: true })
  await day.press('ArrowRight')
  assert.equal(
    await panel()
      .getByRole('tab', { name: '周', exact: true })
      .getAttribute('aria-selected'),
    'true',
  )
  await panel().getByRole('tab', { name: '周', exact: true }).press('ArrowLeft')
  const bars = panel().locator('.cx-usage-plot button')
  await bars.last().press('Home')
  assert.equal(await bars.first().getAttribute('aria-pressed'), 'true')
  await bars.first().press('End')
  assert.equal(await bars.last().getAttribute('aria-pressed'), 'true')
  if (process.env.TEST_SCREENSHOTS)
    await page.screenshot({
      path: process.env.TEST_SCREENSHOTS + '/usage-desktop.png',
    })
  const tab = panel().getByRole('tab', { name: '本地用量' })
  await tab.press('ArrowRight')
  await panel().getByText('当前账号或 CLI 不提供用量统计').waitFor()
  await panel().getByRole('tab', { name: '账号用量' }).press('ArrowLeft')
  await verify()
  const period = (name) => panel().getByRole('tab', { name, exact: true })
  assert.equal(await bars.count(), 7)
  assert.ok(await button('下一周期').isDisabled())
  await period('30 天').click()
  await verify()
  assert.equal(await bars.count(), 30)
  await button('上一周期').click()
  await panel().getByText('所选范围内暂无用量记录').waitFor()
  await button('下一周期').click()
  await verify()
  assert.equal(await bars.count(), 30)
  await period('7 天').click()
  await verify()
  await button('上一周期').press('Enter')
  await button('回到最近').click()
  await verify()
  await button('筛选').click()
  await choose('来源', 'Codex')
  await button('清除筛选').click()
  await button('筛选').click()
  await period('自定义').click()
  const grid = () => panel().locator('.cx-calendar-grid')
  const today = grid().locator('[aria-current=date]')
  await today.click()
  await panel()
    .getByText(/选择结束日期/)
    .waitFor()
  assert.equal(await bars.count(), 7)
  await button('上个月').click()
  await grid().getByRole('button').last().click()
  await verify()
  assert.ok((await grid().count()) === 0)
  await button('昨日').click()
  await panel().getByText('所选范围内暂无用量记录').waitFor()
  await button('今日').click()
  await verify()
  await panel().getByRole('button', { name: '模型单价与预算' }).press('Enter')
  assert.equal(
    await panel().locator('[data-cx-ui] input[type=number]').count(),
    5,
  )
  await panel().getByLabel('普通输入').fill('2')
  await panel().getByLabel('缓存读取').fill('1')
  await panel().getByLabel('输出', { exact: true }).fill('10')
  await panel().getByLabel('月度 Token 提醒阈值').fill('1000')
  assert.match(await panel().innerText(), /0[.]00451/)
  const csv = page.waitForEvent('download')
  await button('导出 CSV').click()
  const file = await csv
  assert.match(file.suggestedFilename(), /[.]csv$/)
  assert.match(
    require('node:fs').readFileSync(await file.path(), 'utf8'),
    /"2101","0[.]00451"/,
  )
  await choose('分组', '项目')
  assert.ok((await panel().innerText()).includes(project))
  await button('返回 Codex').click()
  await checkTokens()
  await shot('turn-tokens')
  await send('/diagnostics')
  const turn = cx().locator('.cx-turn-stats')
  await turn.getByText(rate, { exact: true }).waitFor()
  assert.doesNotMatch(await turn.innerText(), /[$]|单价|费用/)
  for (const count of ['2,000', '500', '101'])
    await turn.getByText(count, { exact: true }).waitFor()
  await button('返回 Codex').click()
  await cx()
    .getByText(/本月本地用量已达提醒阈值/)
    .waitFor()
  await input().fill('保留草稿')
  await input().dispatchEvent('compositionstart')
  await input().dispatchEvent('compositionend')
  await button('上下文用量').click()
  await cx().locator('.cx-usage-links').getByText('用量统计').click()
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 360, height: 780 })
  await verify()
  assert.equal(await panel().locator('.cx-usage-plot svg circle').count(), 1)
  assert.ok(
    await panel()
      .locator('.cx-usage-trend')
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  )
  await period('自定义').click()
  await verify()
  const current = grid().locator('[aria-current=date]')
  await current.press('Enter')
  await current.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await verify()
  assert.equal(await bars.count(), 2)
  const dateButton = panel().locator('.cx-usage-daterow button[aria-expanded]')
  await dateButton.click()
  await current.click()
  if (process.env.TEST_SCREENSHOTS)
    await page.screenshot({
      animations: 'disabled',
      path: process.env.TEST_SCREENSHOTS + '/range.png',
    })
  await page.keyboard.press('Escape')
  await grid().waitFor({ state: 'hidden' })
  assert.equal(await bars.count(), 2)
  await panel().getByRole('button', { name: '模型单价与预算' }).press('Space')
  assert.equal(await panel().getByLabel('普通输入').inputValue(), '2')
  const route = panel().getByRole('button', { name: /^计费模型 · / })
  await route.press('Enter')
  await page.getByRole('menu').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'hidden' })
  assert.equal(await route.getAttribute('aria-expanded'), 'false')
  await panel()
    .getByRole('button', { name: /对话明细/ })
    .press('Enter')
  await panel()
    .locator('.cx-usage-detail')
    .getByRole('button')
    .first()
    .press('Space')
  await panel().locator('.cx-usage-line').first().waitFor()
  if (process.env.TEST_SCREENSHOTS)
    await page.screenshot({
      animations: 'disabled',
      path: process.env.TEST_SCREENSHOTS + '/usage-narrow.png',
    })
  assert.ok(
    await panel().evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  )
  await panel()
    .getByRole('button', { name: '模型单价与预算' })
    .scrollIntoViewIfNeeded()
  if (process.env.TEST_SCREENSHOTS)
    await page.screenshot({
      animations: 'disabled',
      path: process.env.TEST_SCREENSHOTS + '/usage-fields.png',
    })
  await button('返回 Codex').click()
  assert.equal(await input().inputValue(), '保留草稿')
  await shot('turn-tokens-dark')
  assert.ok(await footer().evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  page = await restart()
  const restored = await page.evaluate(async () => {
    const { list: [session] } = await (await fetch('api/codex')).json()
    const chat = await (await fetch('api/codex?id=' + session.id)).json()
    return chat.messages.filter((m) => m.turnUsage).map((m) => m.turnUsage)
  })
  assert.equal(restored.length, 1)
  assert.equal(restored[0].inputTokens, 2000)
  assert.equal(restored[0].cachedInputTokens, 500)
  assert.equal(restored[0].outputTokens, 101)
  assert.equal(restored[0].streamTokens, 101)
  assert.ok(restored[0].streamMs > 0)
  assert.ok(restored[0].durationMs - restored[0].streamMs >= 300)
  await send('/usage')
  await verify()
  // Exercise both stack colors and the share calculation without real usage.
  await page.route('**/api/codex?*', async (route) => {
    const req = route.request()
    if (req.method() !== 'POST' || req.postDataJSON().action !== 'usage')
      return route.continue()
    const { start } = req.postDataJSON()
    const rows = []
    for (const [index, n] of [19, 12, 7, 22, 13, 14, 9].entries()) {
      const d = new Date(start)
      d.setDate(d.getDate() + index)
      d.setHours(12)
      for (const [source, input] of [
        ['Codex', n * 3000],
        ['DSH', n * 1000],
      ]) {
        rows.push({
          at: +d,
          project,
          source,
          account: source,
          model: source,
          stage: source === 'DSH' ? 'execute' : 'chat',
          chat: 'sample',
          turn: String(index),
          input,
          output: input / 10,
          cached: input / 4,
          write: 0,
          reasoning: 0,
          total: input * 1.1,
        })
      }
    }
    rows.push(
      {
        at: 0,
        chat: '获取昨天 huggingface 动态',
        source: 'Codex',
        total: 977461,
      },
      { at: 0, chat: '验证历史记录', source: 'DSH', total: 31500 },
    )
    await route.fulfill({ json: { rows } })
  })
  await button('刷新').click()
  await panel().getByText('75.0%', { exact: true }).waitFor()
  await panel()
    .locator('.cx-usage-shares')
    .getByText('25.0%', { exact: true })
    .waitFor()
  const chart = panel().locator('.cx-usage-plot svg')
  const trend = panel().locator('.cx-usage-trend')
  assert.equal(await trend.getByRole('tab').count(), 3)
  assert.equal(await chart.locator('path[stroke]').count(), 2)
  const readColors = () =>
    chart
      .locator('path[stroke]')
      .evaluateAll((paths) => paths.map((p) => getComputedStyle(p).stroke))
  const colors = await readColors()
  assert.notEqual(colors[0], colors[1])
  assert.deepEqual(
    await trend
      .locator('.cx-usage-shares i')
      .evaluateAll((items) =>
        items.map((el) => getComputedStyle(el).backgroundColor),
      ),
    colors,
  )
  if (process.env.TEST_SCREENSHOTS)
    await trend.screenshot({
      animations: 'disabled',
      path: process.env.TEST_SCREENSHOTS + '/usage-area.png',
    })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.waitForFunction(
    () => document.body.hasAttribute('data-ds-dark-theme'),
    null,
    { timeout: 3000 },
  )
  assert.notDeepEqual(await readColors(), colors)
  if (process.env.TEST_SCREENSHOTS)
    await trend.screenshot({
      animations: 'disabled',
      path: process.env.TEST_SCREENSHOTS + '/usage-dark.png',
    })
  await page.emulateMedia({ colorScheme: 'light' })
  assert.ok(
    await panel()
      .locator('.cx-usage-grid small')
      .evaluateAll(
        (labels) =>
          labels.length === 5 &&
          labels.every((el) => el.getBoundingClientRect().height < 25),
      ),
  )
  const codexLegend = panel().locator('.cx-usage-shares button').first()
  await codexLegend.click()
  assert.equal(await chart.locator('linearGradient').count(), 1)
  await codexLegend.click()
  assert.equal(await chart.locator('linearGradient').count(), 2)
  await panel()
    .getByRole('button', { name: /历史快照/ })
    .click()
  const snapshots = panel().locator('.cx-snapshots')
  assert.equal(await snapshots.locator('li').count(), 2)
  assert.ok(
    await snapshots.evaluate(
      (el) =>
        el.querySelector('li').getBoundingClientRect().top -
          el.querySelector('[role=button]').getBoundingClientRect().bottom >=
        12,
    ),
  )
  if (process.env.TEST_SCREENSHOTS)
    await snapshots.screenshot({
      animations: 'disabled',
      path: process.env.TEST_SCREENSHOTS + '/snapshots.png',
    })
  assert.ok(!seen.pageError)
}
withDsh({ native: true, respond, exercise, seen }).then(
  () => console.log('PASS usage'),
  (e) => {
    console.error(seen, e.message)
    process.exitCode = 1
  },
)
