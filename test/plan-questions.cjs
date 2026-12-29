// Real DSH and Codex CLI with a loopback model for default and plan questions.
const assert = require('node:assert/strict')
const path = require('node:path')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const seen = { calls: 0 }
const finish = Promise.withResolvers()
const label = '先做离线评测 (Recommended)'
const questions = [
  {
    id: 'evaluation',
    header: '首轮验收',
    question: '第一轮评测用什么结果来判断模型路由是否值得继续投入？',
    options: [
      {
        label,
        description:
          '比较任务成功率、耗时和成本，先验证路由策略是否优于单一模型。',
      },
      {
        label: '保持质量，降低成本',
        description: '以生产模型为基准，明确可接受的质量差距和成本降幅。',
      },
      {
        label: '优先提高成功率',
        description: '优先覆盖复杂任务，记录成本变化，暂时不设硬性预算。',
      },
    ],
  },
  {
    id: 'tasks',
    header: '样本范围',
    question: '首批样本需要覆盖哪些场景？',
    options: [
      { label: '多步分析', description: '验证跨表查询、计算和结果解释。' },
      { label: '简单查询', description: '评估高频查询的响应速度和成本。' },
    ],
  },
]
const answer = '两类场景都需要。\n按线上流量比例抽样。'
async function respond(req, res) {
  if (req.method !== 'POST' || req.url !== '/v1/responses')
    return res.writeHead(404).end()
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) raw += chunk
  const { input } = JSON.parse(raw)
  const n = ++seen.calls
  const id = 'response_' + n
  const event = (type, data) =>
    res.write(
      'event: ' +
        type +
        '\ndata: ' +
        JSON.stringify({ type, ...data }) +
        '\n\n',
    )
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  event('response.created', { response: { id } })
  if ([1, 4, 6, 7, 9].includes(n)) {
    event('response.output_item.done', {
      item: {
        id: 'fc_' + n,
        type: 'function_call',
        name: 'request_user_input',
        call_id: 'test_answers_' + n,
        arguments: JSON.stringify({
          questions:
            n >= 7 ? [{ ...questions[0], id: 'constructor' }] : questions,
        }),
      },
    })
  } else {
    if (n === 2) {
      const output = input.find(
        (item) =>
          item.type === 'function_call_output' &&
          item.call_id === 'test_answers_1',
      )?.output
      seen.answers =
        typeof output === 'string' &&
        output.includes(label) &&
        output.includes('两类场景都需要。') &&
        output.includes('按线上流量比例抽样。')
    }
    if (n === 5) {
      const output = input.find(
        (item) =>
          item.type === 'function_call_output' &&
          item.call_id === 'test_answers_4',
      )?.output
      seen.skipped =
        typeof output === 'string' &&
        !output.includes(label) &&
        output.includes('多步分析')
    }
    if (n === 8) {
      const output = input.find(
        (item) =>
          item.type === 'function_call_output' &&
          item.call_id === 'test_answers_7',
      )?.output
      seen.defaultReply = output
    }
    const item = {
      id: 'msg_' + n,
      type: 'message',
      role: 'assistant',
      content: [],
    }
    const text =
      n === 2
        ? '<proposed_plan>\n# 离线评测方案\n\n1. 按线上流量比例抽样。\n2. 比较成功率、耗时和成本。\n</proposed_plan>'
        : n === 5
          ? '需要继续补充吗？'
          : '已收到后续消息。'
    event('response.output_item.added', { item })
    event('response.output_text.delta', { delta: text })
    if (n === 2) await finish.promise
    event('response.output_item.done', {
      item: { ...item, content: [{ type: 'output_text', text }] },
    })
  }
  event('response.completed', {
    response: { id, status: 'completed', output: [] },
  })
  res.end()
}

async function exercise(page) {
  const cx = page.locator('.dscx')
  const button = (name) => cx.getByRole('button', { name, exact: true }).first()
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })
  const mode = button('退出计划模式')
  const other = cx.locator('[data-question-key] textarea')
  const radios = cx.getByRole('radio')
  const shot = async (name) => {
    if (process.env.TEST_SCREENSHOTS)
      await cx.screenshot({
        path: path.join(process.env.TEST_SCREENSHOTS, name + '.png'),
        animations: 'disabled',
      })
  }
  seen.stage = 'plan mode and a full-width draft'
  await editor.fill(
    '帮我制定一份模型路由的评测计划。先确认首轮验收标准和样本范围，再列出每一步需要准备的数据、比较方法和验收指标。',
  )
  await editor.press('Shift+Tab')
  await mode.waitFor()
  assert.ok(
    await editor.evaluate((el) => {
      const box = el.closest('.cx-box')
      return (
        el.getBoundingClientRect().top >=
          box.querySelector('.cx-mode').getBoundingClientRect().bottom &&
        el.clientWidth >= box.clientWidth - 40
      )
    }),
  )
  await shot('composer')
  await editor.press('Enter')
  seen.stage = 'first question and recommended option'
  await cx.getByText(questions[0].question).waitFor()
  await cx.locator('.cx-result').getByText('待回答').waitFor()
  await mode.waitFor()
  await cx.getByText('推荐', { exact: true }).waitFor()
  assert.equal(await radios.count(), 3)
  assert.equal(await radios.first().getAttribute('aria-checked'), 'true')
  await shot('plan')
  const card = cx.locator('[data-question-key]')
  const close = card.locator('header button').last()
  const forward = card.locator('footer button').last()
  const back = card.getByRole('button', { name: '上一题' })
  const open = cx.getByRole('button', { name: /回答问题/ })
  const review = cx.getByRole('button', { name: /查看回答/ }).first()
  await card.waitFor()
  assert.equal(await editor.isVisible(), false)
  await radios.nth(1).click()
  await cx.getByText(questions[1].question).first().waitFor()
  await back.click()
  assert.equal(await radios.nth(1).getAttribute('aria-checked'), 'true')
  await radios.first().click()
  seen.stage = 'custom answer and IME'
  await other.waitFor()
  assert.ok(await forward.isDisabled())
  await other.fill('两类场景都需要。')
  await other.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await other.press('Shift+Enter')
  await other.pressSequentially('按线上流量比例抽样。')
  assert.equal(await other.inputValue(), answer)
  await button('收起问题卡片').click()
  await other.waitFor({ state: 'hidden' })
  await button('展开问题卡片').click()
  assert.equal(await other.inputValue(), answer)
  assert.equal(seen.calls, 1)
  seen.stage = 'restore draft after hiding card and switching sessions'
  await close.click()
  await editor.waitFor()
  const mainDraft = '保留这条追问。'
  await editor.fill(mainDraft)
  await open.click()
  assert.equal(await other.inputValue(), answer)
  await button('新会话').click()
  await cx.locator('.cx-welcome').waitFor()
  assert.equal(await editor.inputValue(), '')
  await button('任务总览').click()
  await cx
    .locator('.cx-overlay .cx-option')
    .filter({ hasText: '模型路由' })
    .first()
    .click()
  await other.waitFor()
  assert.equal(await other.inputValue(), answer)
  assert.equal(await cx.locator('.cx-prompt textarea').inputValue(), mainDraft)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.waitForFunction(() =>
    document.body.hasAttribute('data-ds-dark-theme'),
  )
  await shot('questions-dark')
  seen.stage = 'narrow window'
  await page.setViewportSize({ width: 420, height: 720 })
  await back.click()
  await shot('narrow')
  assert.ok(
    await card.evaluate((el) => {
      const body = el.querySelector('[data-question-scroll]')
      const footer = el.querySelector('footer')
      return (
        body.scrollWidth <= body.clientWidth &&
        footer.getBoundingClientRect().bottom <=
          el.getBoundingClientRect().bottom + 1 &&
        el.scrollWidth <= el.clientWidth &&
        el.closest('.cx-input').scrollWidth <=
          el.closest('.cx-input').clientWidth
      )
    }),
  )
  await forward.click()
  assert.equal(await other.inputValue(), answer)
  await page.setViewportSize({ width: 1320, height: 860 })
  await page.emulateMedia({ colorScheme: 'light' })
  seen.stage = 'retain plan mode until completion'
  await forward.click()
  await card.waitFor({ state: 'hidden' })
  await cx
    .getByText(/离线评测方案/)
    .first()
    .waitFor()
  assert.ok(seen.answers)
  await mode.waitFor()
  assert.equal(await editor.inputValue(), mainDraft)
  const draft = '请再列出每种场景的样本量。'
  await editor.fill(draft)
  finish.resolve()
  seen.stage = 'only a final plan exits automatically'
  await button('按计划执行').waitFor()
  await mode.waitFor({ state: 'detached' })
  assert.equal(await editor.inputValue(), draft)
  assert.equal(seen.calls, 2)
  await shot('plan-complete')
  seen.stage = 'read-only review over the native card'
  await review.click()
  await card.getByText('已回答', { exact: true }).waitFor()
  assert.equal(await radios.first().getAttribute('aria-checked'), 'true')
  assert.ok(await radios.first().isDisabled())
  await card.getByRole('button', { name: '下一题' }).click()
  assert.ok(await other.isDisabled())
  assert.equal(await other.inputValue(), answer)
  await close.click()
  assert.equal(await editor.inputValue(), draft)
  await editor.press('Shift+Tab')
  await mode.click()
  await mode.waitFor({ state: 'detached' })
  assert.equal(await editor.inputValue(), draft)
  await editor.press('Enter')
  await cx.getByText('已收到后续消息。', { exact: true }).waitFor()
  await button('发送').waitFor()
  seen.stage = 'skip one question, reload the page and submit the others'
  await editor.fill('/plan 再确认一次')
  await editor.press('Enter')
  await card.getByRole('button', { name: '跳过' }).click()
  await radios.first().click()
  const requestId = await card.getAttribute('data-question-key')
  await page.reload()
  await page.getByRole('button', { name: 'Codex', exact: true }).first().click()
  // A freshly loaded, unsigned disposable DSH profile shows onboarding.
  const login = page.getByRole('button', { name: '登录', exact: true }).first()
  await cx.locator('.cx-recent-row').first().waitFor()
  if (
    await login.waitFor({ timeout: 2000 }).then(
      () => true,
      () => false,
    )
  )
    await page.keyboard.press('Escape')
  await cx
    .locator('.cx-recent-row')
    .filter({ hasText: '模型路由' })
    .first()
    .click()
  await card.waitFor()
  await mode.waitFor()
  assert.equal(await card.getAttribute('data-question-key'), requestId)
  assert.equal(await radios.first().getAttribute('aria-checked'), 'true')
  await forward.click()
  await cx.getByText('需要继续补充吗？', { exact: true }).waitFor()
  await button('发送').waitFor()
  assert.ok(seen.skipped)
  await mode.waitFor()
  assert.ok(
    await page.evaluate(
      () =>
        !Object.keys(localStorage).some((k) =>
          k.startsWith('dsh.codex.question.v1.'),
        ),
    ),
  )
  await cx
    .getByRole('button', { name: /查看回答/ })
    .last()
    .click()
  await card.getByText('这道问题当时被跳过。', { exact: true }).waitFor()
  await close.click()
  seen.stage = 'stopping a question restores the unfinished answer'
  await editor.fill('最后确认样本')
  await editor.press('Enter')
  await other.fill('这部分输入在停止后需要保留')
  await button('停止').click()
  await card.waitFor({ state: 'detached' })
  await page.waitForFunction(() =>
    document
      .querySelector('.cx-prompt textarea')
      ?.value.includes('这部分输入在停止后需要保留'),
  )
  await mode.waitFor()
  seen.stage =
    'default mode waits for the native card, without plan or approval'
  await button('新会话').click()
  await cx.locator('.cx-welcome').waitFor()
  await editor.fill('开始前先确认验收标准')
  await editor.press('Enter')
  await card.getByText(questions[0].question).waitFor()
  await cx.locator('.cx-result').getByText('待回答').waitFor()
  assert.equal(await mode.count(), 0)
  assert.equal(await cx.locator('.cx-questions').count(), 0)
  assert.equal(await card.getByText(/已继续工作/).count(), 0)
  assert.equal(await radios.first().getAttribute('aria-checked'), 'true')
  await other.fill('按成功率和耗时验收')
  await other.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await close.click()
  await editor.fill(mainDraft)
  await open.click()
  assert.equal(await other.inputValue(), '按成功率和耗时验收')
  assert.equal(seen.calls, 7)
  await shot('default-question')
  await other.press('Enter')
  await button('发送').waitFor()
  assert.equal(seen.calls, 8)
  assert.deepEqual(JSON.parse(seen.defaultReply), {
    answers: { constructor: { answers: ['按成功率和耗时验收'] } },
  })
  assert.equal(await editor.inputValue(), mainDraft)
  await review.click()
  assert.ok(await other.isDisabled())
  await close.click()
  seen.stage = 'stop a resumed default-mode question and preserve the answer'
  await editor.press('Enter')
  await other.fill('普通模式未提交的回答')
  await button('Codex 设置').click()
  await cx.locator('.cx-preferences select').first().selectOption('en')
  await button('Back to Codex').click()
  await card.getByRole('button', { name: 'Submit answer' }).waitFor()
  assert.equal(await other.inputValue(), '普通模式未提交的回答')
  await page.setViewportSize({ width: 320, height: 740 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await other.scrollIntoViewIfNeeded()
  await shot('default-narrow')
  assert.ok(
    await card.evaluate((el) => {
      const footer = el.querySelector('footer')
      return footer.scrollWidth <= footer.clientWidth
    }),
  )
  await button('Stop').click()
  await card.waitFor({ state: 'detached' })
  await page.waitForFunction(() =>
    document
      .querySelector('.cx-prompt textarea')
      ?.value.includes('普通模式未提交的回答'),
  )
  const recovered = await cx.getByRole('textbox', { name: 'Task' }).inputValue()
  assert.match(recovered, /Answer · 普通模式未提交的回答/)
  assert.equal(seen.calls, 9)
  assert.ok(!seen.pageError && !seen.failed)
}
withDsh({
  native: true,
  seen,
  exercise,
  respond,
  release: () => finish.resolve(),
}).then(
  () =>
    console.log(
      'PASS native DSH questions, default and plan answer round trips, draft recovery and plan exit',
    ),
  (error) => {
    console.error(seen.stage, error)
    process.exitCode = 1
  },
)
