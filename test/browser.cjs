// Opt-in: set TEST_DSH (bin.js), TEST_PLAYWRIGHT (package directory) and
// TEST_CODEX to absolute paths, then run "node test/browser.cjs" with Chrome.
// TEST_SCREENSHOTS optionally retains captures of the synthetic Codex panel.
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { withDsh, original } = require('./helpers/dsh-agent.cjs')
const { checkButtonRow } = require('./helpers/layout.cjs')
const { TEST_SCREENSHOTS } = process.env
const updated = 'export const sum = (a, b) => a + b'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
const gate = Promise.withResolvers()
const steerGate = Promise.withResolvers()
const backgroundGate = Promise.withResolvers()
const agentFirst = Promise.withResolvers(),
  agentParent = Promise.withResolvers(),
  agentChild = Promise.withResolvers()
let stage
function check(condition, label) {
  if (!condition) {
    stage = label
    throw Error()
  }
}

// Record only the facts needed for assertions, never prompts, tokenized
// URLs, shell output, CLI logs, or browser console messages.
const seen = { count: 0 }
async function respond(req, res) {
  if (req.method !== 'POST' || req.url !== '/v1/responses')
    return res.writeHead(404).end()
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) raw += chunk
  const { input } = JSON.parse(raw)
  const n = ++seen.count
  const id = 'resp_' + n
  const contains = (phrase) => JSON.stringify(input).includes(phrase)
  const resultFor = (call) =>
    JSON.stringify(
      input.find(
        (item) =>
          item.type === 'function_call_output' &&
          item.call_id === 'call_' + call,
      ) || {},
    )
  const event = (type, value) =>
    res.write(
      'event: ' +
        type +
        '\ndata: ' +
        JSON.stringify({ type, ...value }) +
        '\n\n',
    )
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  event('response.created', { response: { id } })
  if (n === 1) {
    seen.image = contains('input_image')
    event('response.output_item.done', {
      item: {
        type: 'custom_tool_call',
        id: 'ct1',
        call_id: 'patch',
        name: 'apply_patch',
        status: 'completed',
        input: [
          '*** Begin Patch',
          '*** Update File: sum.js',
          '@@',
          '-' + original,
          '+' + updated,
          '*** Update File: count.js',
          '@@',
          '-export const count = 1',
          '+export const count = 2',
          '*** End Patch',
        ].join('\n'),
      },
    })
  } else if (n === 16) {
    const item = {
      type: 'function_call',
      id: 'fc16',
      call_id: 'spawn',
      namespace: 'multi_agent_v1',
      name: 'spawn_agent',
      arguments: JSON.stringify({ message: '检查求和函数的边界情况' }),
    }
    event('response.output_item.added', { item: { ...item, arguments: '' } })
    event('response.output_item.done', { item })
  } else if (n === 5 || n === 7 || n === 11 || n === 12) {
    const question = n === 5 || n === 11
    event('response.output_item.done', {
      item: {
        type: 'function_call',
        id: 'fc_' + n,
        call_id: 'call_' + n,
        name: question ? 'request_user_input' : 'exec_command',
        arguments: JSON.stringify(
          question
            ? {
                questions: [
                  {
                    id: 'test',
                    header: '测试方式',
                    question: '选择一种验证方式',
                    options: [
                      { label: '单元测试', description: '仅验证函数行为' },
                      { label: '集成测试', description: '同时验证完整工作流' },
                    ],
                  },
                ],
              }
            : {
                cmd: 'echo fixture',
                sandbox_permissions: 'require_escalated',
                justification: '测试审批展示',
              },
        ),
      },
    })
  } else {
    if (n === 3) seen.queue = contains('第二轮消息')
    if (n === 4) seen.edit = contains('重新发送') && !contains('第二轮消息')
    if (n === 6) seen.answer = resultFor(5).includes('集成测试')
    if (n === 8) seen.decline = /rejected by user/i.test(resultFor(7))
    if (n === 10) seen.steer = contains('也检查截图') && contains('input_image')
    let agentReply
    if (n >= 17) {
      if (contains('委派独立检查')) {
        await agentParent.promise
        agentReply = '主任务完成。'
      } else if (contains('还要验证负数')) {
        seen.child = true
        await agentChild.promise
        agentReply = '子任务已停止。'
      } else {
        // Send a completed commentary item before steering. The CLI discards
        // an unfinished final answer when more input arrives.
        const partial = {
          id: 'msg_progress',
          type: 'message',
          role: 'assistant',
          phase: 'commentary',
          content: [],
        }
        event('response.output_item.added', { item: partial })
        event('response.output_text.delta', { delta: '已检查零值。' })
        event('response.output_item.done', {
          item: {
            ...partial,
            content: [{ type: 'output_text', text: '已检查零值。' }],
          },
        })
        await agentFirst.promise
        agentReply = '继续检查。'
      }
    }
    const text =
      agentReply ||
      {
        2: '已修改 sum.js。',
        3: '已继续会话。',
        4: '已重发。',
        6: '选择完成',
        8: '已收到审批答复',
        9: '开始检查项目。',
        10: '已收到追加的图片。',
        13: '并发回答完成。',
        14: '并发审批结束。',
        15: '完成预算测试。',
      }[n]
    if (!text) throw Error()
    const item = {
      id: 'msg_' + n,
      type: 'message',
      role: 'assistant',
      content: [],
    }
    event('response.output_item.added', { item })
    const paused = n === 2 || n === 9 || n === 13
    if (paused) {
      event('response.output_text.delta', { delta: text.slice(0, 5) })
      // Ensure both follow-up controls are used before the stream ends.
      await (n === 2 ? gate : n === 9 ? steerGate : backgroundGate).promise
    }
    event('response.output_text.delta', {
      delta: paused ? text.slice(5) : text,
    })
    event('response.output_item.done', {
      item: { ...item, content: [{ type: 'output_text', text }] },
    })
  }
  event('response.completed', {
    response: {
      id,
      status: 'completed',
      output: [],
      usage: {
        input_tokens: 9000,
        input_tokens_details: { cached_tokens: 4200 },
        output_tokens: 350,
        output_tokens_details: { reasoning_tokens: 180 },
        total_tokens: 9350,
      },
    },
  })
  res.end()
}

async function exercise(page, project) {
  const cx = page.locator('.dscx')
  const button = (name) => cx.getByRole('button', { name, exact: true }).first()
  const shown = (text) => cx.getByText(text, { exact: true }).first().waitFor()
  const editor = cx.getByRole('textbox', { name: '任务', exact: true })
  const send = async (prompt) => {
    await editor.fill(prompt)
    await editor.press('Enter')
  }
  const done = async (text) => {
    await shown(text)
    await cx
      .locator('.cx-result')
      .getByText('已完成', { exact: true })
      .waitFor()
  }
  const shot = async (name) => {
    if (TEST_SCREENSHOTS)
      await cx.screenshot({ path: path.join(TEST_SCREENSHOTS, name + '.png') })
  }
  const source = () => fs.readFileSync(project + '/sum.js', 'utf8').trim()
  const mobileRow = async (scope, ...labels) => {
    const desktop = page.viewportSize()
    await page.setViewportSize({ width: 320, height: 800 })
    // DSH 0.1 collapses its desktop sidebar to a 56px rail after resize.
    await page.waitForFunction(
      () => document.querySelector('.dscx')?.clientWidth >= innerWidth - 56,
    )
    await checkButtonRow(scope, ...labels)
    await page.setViewportSize(desktop)
  }
  stage = 'older DSH directory picker from the sidebar'
  await editor.waitFor()
  await page.getByRole('button', { name: '添加工作区', exact: true }).click()
  const picker = page.getByRole('dialog', {
    name: /^选择(?:工作区目录|文件夹)$/,
  })
  await picker.waitFor()
  await page.setViewportSize({ width: 402, height: 800 })
  await checkButtonRow(picker, '取消', '打开')
  await picker.getByRole('button', { name: '取消', exact: true }).click()
  await page.setViewportSize({ width: 1320, height: 860 })
  stage = 'attach image and submit a writable task'
  await button('权限').click()
  await cx.getByText('允许修改项目', { exact: true }).click()
  await button('权限').filter({ hasText: '项目可写' }).waitFor()
  await cx
    .locator('input[type=file]')
    .setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: png })
  await cx.locator('.cx-attachments img').waitFor()
  await shot('attachment')
  await send('修复 sum.js 里求和的错误')
  stage = 'wait for the incomplete response and queue a follow-up'
  await shown('已修改 s')
  check(
    seen.stream && seen.image,
    'missing stream or image in local provider request',
  )
  stage = 'edit, reorder, remove and pause pending messages'
  await send('稍后移除')
  await shown('排队中 · 1')
  await send('待编辑')
  await shown('排队中 · 2')
  await button('编辑第 2 条排队消息').click()
  await cx.getByRole('textbox', { name: '编辑排队消息' }).fill('第二轮消息')
  await mobileRow(cx.locator('.cx-queue-edit'), '取消编辑', '保存队列修改')
  await button('保存队列修改').click()
  await shown('第二轮消息')
  await button('上移第 2 条排队消息').click()
  await cx.locator('.cx-queue-row').first().getByText('第二轮消息').waitFor()
  await shot('queue-control')
  await button('移除第 2 条排队消息').click()
  await shown('排队中 · 1')
  await button('暂停队列').click()
  await shown('已暂停 · 1')
  await page.setViewportSize({ width: 400, height: 715 })
  await cx
    .locator('.cx-queue')
    .getByText('第二轮消息', { exact: true })
    .waitFor()
  await shot('mobile')
  await page.setViewportSize({ width: 1320, height: 860 })
  stage = 'resume paused queue after opening a background session'
  gate.resolve()
  await done('已修改 sum.js。')
  check(seen.count === 2, 'queue ran while paused')
  await button('新会话').click()
  await button('任务总览').click()
  await shown('队列已暂停 1')
  await cx
    .locator('.cx-overlay .cx-option')
    .filter({ hasText: '修复 sum.js' })
    .click()
  await button('继续队列').click()
  await done('已继续会话。')
  check(seen.queue, 'missing queued prompt')
  check(source() === updated, 'fixture patch not applied')
  stage = 'preview changed source line'
  await button('查看本轮差异').click()
  await button('预览 sum.js 第 1 行').click()
  await cx
    .locator('.cx-source-active')
    .filter({ hasText: /a \+ b/ })
    .waitFor()
  await shot('source')
  await button('引用此行').click()
  check((await editor.inputValue()) === '@sum.js:1', 'missing line reference')
  await editor.fill('')
  for (const [action, next, expected] of [
    ['撤销', '重新应用', original],
    ['重新应用', '撤销', updated],
  ]) {
    stage = 'confirm file change ' + action
    await button(action).click()
    await mobileRow(cx.locator('.cx-patch-confirm'), '取消', '确认' + action)
    await button('确认' + action).click()
    await button(next).waitFor()
    check(source() === expected, 'incorrect file after ' + action)
  }
  stage = 'filter and review, undo one file without touching its neighbor'
  const filterFiles = cx.getByLabel('筛选文件')
  await filterFiles.fill('sum')
  check((await cx.locator('.cx-patch').count()) === 1, 'filter files')
  await cx.getByLabel('已审查', { exact: true }).check()
  await filterFiles.fill('')
  await cx.getByLabel('仅未审查').check()
  check((await cx.locator('.cx-patch').count()) === 1, 'reviewed files')
  await cx.getByLabel('仅未审查').uncheck()
  for (const [action, expected] of [
    ['撤销', original],
    ['重新应用', updated],
  ]) {
    await button(action + ' · sum.js').click()
    await button('确认' + action).click()
    await button(
      (action === '撤销' ? '重新应用' : '撤销') + ' · sum.js',
    ).waitFor()
    check(source() === expected, 'one file ' + action)
    check(
      fs.readFileSync(project + '/count.js', 'utf8').includes('count = 2'),
      'sibling file preserved',
    )
  }
  stage = 'collect and edit cross-file review notes without overwriting a draft'
  await editor.fill('请检查下面两处')
  await button('添加批注 · sum.js 旧 1').click()
  await button('选至此行 · sum.js 新 1').click()
  const comment = cx.getByRole('textbox', { name: '批注内容' })
  await comment.fill('补一个测试')
  await button('保存批注').click()
  await button('添加批注 · count.js 新 1').click()
  await comment.fill('请解释计数')
  await button('保存批注').click()
  await button('2 条批注 · 2 个文件').click()
  await button('编辑批注').click()
  await comment.fill('补一个负数测试')
  await button('保存批注').click()
  await shown('补一个负数测试')
  await shot('comments')
  await button('新会话').click()
  await cx.locator('.cx-welcome').waitFor()
  check(
    (await editor.inputValue()) === '' &&
      !(await cx.locator('.cx-comments').count()),
    'draft leaked to a new session',
  )
  await button('展开 · Codex工作区').click()
  await cx
    .locator('.cx-session-row .cx-option')
    .filter({ hasText: '修复 sum.js' })
    .click()
  await button('2 条批注 · 2 个文件').waitFor()
  check(
    (await editor.inputValue()) === '请检查下面两处',
    'review draft lost after switching sessions',
  )
  page.once('dialog', (dialog) => dialog.accept())
  await cx.locator('.cx-ask').last().hover()
  await button('编辑重发').click()
  await button('加入草稿').click()
  await shown('请先完成或取消编辑重发，批注已保留。')
  await button('取消编辑').click()
  await button('加入草稿').click()
  await cx.locator('.cx-diff').waitFor({ state: 'hidden' })
  const combined = await editor.inputValue()
  check(
    combined.startsWith('请检查下面两处') &&
      combined.includes('补一个负数测试') &&
      combined.includes('count.js') &&
      combined.includes(original) &&
      combined.includes(updated) &&
      combined.includes('请解释计数') &&
      seen.count === 3,
    'incomplete review draft',
  )
  await editor.fill('')
  stage = 'search and locate an older answer'
  await button('展开 · Codex工作区').click()
  await button('正文搜索').click()
  const bodyQuery = cx.getByRole('textbox', { name: '搜索提问和回答' })
  await bodyQuery.fill('已修改 sum.js')
  await cx.locator('.cx-search-hit mark').first().waitFor()
  await shot('body-search')
  await cx.locator('.cx-search-hit').first().click()
  await button('返回搜索').waitFor()
  await cx
    .locator('.cx-thread')
    .getByText('已修改 sum.js。', { exact: true })
    .waitFor()
  check(
    !(await cx.locator('.cx-thread').innerText()).includes('第二轮消息'),
    'unexpected turn at search location',
  )
  await cx.locator('.cx-thread .cx-match').waitFor()
  await shot('located')
  const downloading = page.waitForEvent('download')
  await send('/export')
  const exported = fs.readFileSync(await (await downloading).path(), 'utf8')
  check(
    exported.includes('已修改 sum.js。') && exported.includes('已继续会话。'),
    'export was truncated to search preview',
  )
  await button('返回搜索').click()
  await cx.locator('.cx-search-hit[aria-current="true"]:focus').waitFor()
  await button('本项目').click()
  await cx.locator('.cx-search-hit mark').first().waitFor()
  await page.keyboard.press('Escape')
  await button('回到最新消息').click()
  await done('已继续会话。')
  console.log(
    'PASS editable paused queue, review annotations, message search and original turn',
  )
  stage = 'inspect per-turn diagnostics with two model calls and tool execution'
  await send('/diagnostics')
  await cx
    .locator('.cx-turn')
    .filter({ hasText: '2 次' })
    .getByText('46.7%')
    .first()
    .waitFor()
  await cx.locator('.cx-turn summary').first().click()
  await cx.locator('.cx-turn').last().scrollIntoViewIfNeeded()
  await shot('diagnostics')
  await button('返回 Codex').click()
  stage = 'count down quota windows and export the whole conversation'
  await page.route('**/api/codex/limits?*', (route) =>
    route.fulfill({
      json: {
        windows: [
          {
            minutes: 300,
            usedPercent: 94,
            resetsAt: Math.floor(Date.now() / 1000) + 3500,
          },
          {
            minutes: 10080,
            usedPercent: 23,
            resetsAt: Math.floor(Date.now() / 1000) + 4 * 86400 + 3300,
          },
        ],
      },
    }),
  )
  await send('/status')
  await button('刷新额度').click()
  await shown('剩余 6%')
  await shown('剩余 77%')
  const fullDownload = page.waitForEvent('download')
  await button('导出完整会话').click()
  const markdown = fs.readFileSync(await (await fullDownload).path(), 'utf8')
  check(
    markdown.includes('已修改 sum.js。') &&
      markdown.includes('已继续会话。') &&
      markdown.includes('已导出 2 轮本机历史。'),
    'full export incomplete',
  )
  await button('返回 Codex').click()
  await button('查看额度').waitFor()
  await button('上下文用量').click()
  await shown('剩余 6%')
  await shot('quota')
  await page.keyboard.press('Escape')
  await button('关闭额度提醒').click()
  await page.unroute('**/api/codex/limits?*')
  stage = 'create, enter, inspect and clean up a local Git worktree'
  await send('/worktree')
  await shown('当前')
  page.once('dialog', (d) => d.accept())
  await button('创建工作树').click()
  await cx.locator('.cx-welcome').waitFor()
  await cx
    .getByText(/已创建工作树/)
    .first()
    .waitFor()
  await send('/worktree')
  await button('进入').click()
  await cx.locator('.cx-welcome').waitFor()
  await button('展开 · Codex工作区').click()
  await cx
    .locator('.cx-session-row .cx-option')
    .filter({ hasText: '修复 sum.js' })
    .first()
    .click()
  await done('已继续会话。')
  await send('/worktree')
  await cx
    .locator('.cx-trees .cx-sheet')
    .filter({ hasText: '当前' })
    .getByRole('button', { name: '查看变更' })
    .click()
  await shown('未提交的变更')
  await shot('worktrees')
  page.once('dialog', (d) => d.accept())
  await button('清理').click()
  await shown('已清理工作树。')
  await button('返回 Codex').click()
  check(
    source() === updated && seen.count === 3,
    'worktree operation changed original workspace',
  )
  console.log(
    'PASS turn diagnostics, quota countdown, complete export and Git worktree lifecycle',
  )
  stage = 'edit last message into a new branch'
  await cx.locator('.cx-ask').last().hover()
  await button('编辑重发').click()
  await send('重新发送')
  await shown('已创建新分支，原会话保留。')
  await done('已重发。')
  check(seen.edit, 'edited prompt did not replace the last turn')
  await shot('edit')
  stage = 'quote part of an answer from another conversation without sending'
  await editor.fill('请参考 @')
  await button('引用历史会话').click()
  await cx
    .locator('.cx-ref-list .cx-option')
    .filter({ hasText: '修复 sum.js' })
    .first()
    .click()
  await cx
    .locator('.cx-ref-list .cx-option')
    .filter({ hasText: '已修改 sum.js。' })
    .click()
  const originalQuote = cx.getByRole('textbox', { name: '引用原文' })
  await originalQuote.focus()
  await originalQuote.press('Home')
  for (let i = 0; i < 3; i++) await originalQuote.press('Shift+ArrowRight')
  await button('引用选段').waitFor()
  await shot('reference')
  await button('引用选段').click()
  const quote = await editor.inputValue()
  check(
    quote.startsWith('请参考') &&
      quote.includes('会话引用') &&
      quote.includes('> 已修改') &&
      !quote.includes('> 已修改 sum') &&
      seen.count === 4,
    'unexpected quote or model request',
  )
  await editor.fill('')
  console.log('PASS @ reference and selected excerpt isolation')
  stage = 'group, pin, mark unread and jump from tasks back to a branch'
  await button('展开 · Codex工作区').click()
  const title = '修复 sum.js 里求和的错误'
  const sessionRow = cx
    .locator('.cx-session-row')
    .filter({ has: page.getByText(title, { exact: true }) })
  await sessionRow.hover()
  await button('置顶 · ' + title).click()
  await button('取消置顶 · ' + title).waitFor()
  await button('标为未读 · ' + title).click()
  await button('标为已读 · ' + title).waitFor()
  await shot('organized')
  const projectHeading = cx.locator('.cx-overlay .cx-project-head button[aria-expanded]')
  await projectHeading.click()
  await cx.locator('.cx-session-row').first().waitFor({ state: 'hidden' })
  await projectHeading.click()
  await sessionRow.locator('.cx-option').focus()
  await button('取消置顶 · ' + title).waitFor()
  await page.keyboard.press('Escape')
  await button('任务总览').click()
  await shown('已完成未读 1')
  await cx
    .locator('.cx-overlay .cx-option')
    .filter({ hasText: title })
    .first()
    .click()
  await done('已继续会话。')
  await button('展开 · Codex工作区').click()
  await sessionRow.hover()
  await button('标为未读 · ' + title).waitFor()
  await cx
    .locator('.cx-session-row .cx-option')
    .filter({ hasText: '重发 · ' })
    .first()
    .click()
  await button('查看来源轮次').click()
  await button('返回分支').waitFor()
  await shown('第二轮消息')
  await shown('已继续会话。')
  await button('返回分支').click()
  await done('已重发。')
  await button('返回主会话').click()
  await done('已继续会话。')
  console.log(
    'PASS project groups, pin, unread, parent link and task switching',
  )
  console.log('PASS upload, streamed queue, source, undo, reapply and edit')

  stage = 'submit plan answer within the current turn'
  await button('新会话').click()
  await cx.locator('.cx-welcome').waitFor()
  await button('权限').click()
  await cx.getByText('按需审批', { exact: true }).click()
  await send('/plan 帮我选择验证方式')
  await shown('选择一种验证方式')
  stage = 'open a waiting question via the task overview'
  await button('新会话').click()
  await button('任务总览').click()
  await shown('待回答 1')
  await shot('tasks')
  await cx
    .locator('.cx-overlay .cx-option')
    .filter({ hasText: '验证方式' })
    .first()
    .click()
  await shown('选择一种验证方式')
  const card = cx.locator('.cx-host-questions [data-question-key]')
  const custom = card.locator('textarea')
  await custom.fill('保留问题草稿')
  await card.getByRole('button', { name: '关闭', exact: true }).click()
  await cx.getByRole('button', { name: /回答问题/ }).click()
  check(
    (await custom.inputValue()) === '保留问题草稿' && seen.count === 5,
    'closing the native question submitted or lost its draft',
  )
  await cx
    .getByRole('radio', { name: /集成测试/ })
    .first()
    .click()
  await shot('plan')
  const submitAnswer = card.getByRole('button', { name: /^提交(回答)?$/ })
  await mobileRow(card, /^跳过(本题)?$/, /^提交(回答)?$/)
  await submitAnswer.click()
  await done('选择完成')
  check(seen.answer, 'missing answer for original tool request')
  await cx.getByRole('button', { name: /查看回答/ }).click()
  const recorded = cx.getByRole('radio', { name: /集成测试/ })
  check(await recorded.isDisabled(), 'a recorded answer should be read-only')
  await cx
    .locator('.cx-questions')
    .getByRole('button', { name: '关闭' })
    .click()
  await button('退出计划模式').click()
  stage = 'handle approval and verify rejection'
  await send('执行审批展示')
  await button('拒绝').waitFor()
  check(
    (await cx.locator('.cx-request pre').innerText()).includes('echo fixture'),
    'missing approval detail',
  )
  await shot('approval')
  await mobileRow(cx.locator('.cx-decisions'), '拒绝', '仅允许一次')
  await button('任务总览').click()
  await shown('待审批 1')
  await page.keyboard.press('Escape')
  await button('拒绝').click()
  await done('已收到审批答复')
  check(seen.decline, 'missing explicit decline result')
  stage = 'open MCP panel and side chat'
  await send('/mcp')
  await button('添加服务').click()
  await mobileRow(cx.locator('.cx-mcp'), '取消', '核对配置')
  await button('取消').click()
  await button('返回 Codex').click()
  await send('/side')
  await button('返回主会话').click()
  await done('已收到审批答复')
  stage = 'archive and restore the original chat'
  page.on('dialog', (dialog) =>
    dialog.type() === 'confirm' && /归档|仅中断/.test(dialog.message())
      ? dialog.accept()
      : dialog.dismiss(),
  )
  await send('/rename 验证方式与审批')
  await shown('已重命名为「验证方式与审批」。')
  await send('/archive')
  await shown('已归档，可在「设置 → 归档管理」中解归档。')
  await button('Codex 设置').click()
  await button('归档管理').click()
  await button('解归档').waitFor()
  check(
    !(await cx.locator('.cx-archived .cx-option').count()),
    'archived thread is clickable',
  )
  await button('解归档').click()
  await shown('已解归档，可在「插件会话」中打开。')
  await button('返回 Codex').click()
  await cx.locator('.cx-welcome').waitFor()
  await button('展开 · Codex工作区').click()
  await cx
    .locator('.cx-session-row .cx-option')
    .getByText('验证方式与审批', { exact: true })
    .click()
  await button('返回主会话').waitFor({ state: 'hidden' })
  await done('已收到审批答复')
  await shown('选择完成')
  await shot('restored')
  stage = 'send an image with the immediate follow-up control'
  await button('新会话').click()
  await cx.locator('.cx-welcome').waitFor()
  await send('检查项目')
  await shown('开始检查项')
  // Use synthetic file transfers without accessing the system clipboard.
  for (const type of ['drop', 'paste']) {
    await editor.evaluate(
      (target, { type, bytes }) => {
        const transfer = new DataTransfer()
        transfer.items.add(
          new File([new Uint8Array(bytes)], type + '.png', {
            type: 'image/png',
          }),
        )
        const options = { bubbles: true, cancelable: true }
        const event =
          type === 'paste'
            ? new ClipboardEvent(type, { ...options, clipboardData: transfer })
            : new DragEvent(type, { ...options, dataTransfer: transfer })
        target.dispatchEvent(event)
      },
      { type, bytes: [...png] },
    )
    await cx.locator('.cx-attachments img[alt="' + type + '.png"]').waitFor()
    if (type === 'drop') {
      await button('移除第 1 张图片').click()
      await cx.locator('.cx-attachments').waitFor({ state: 'hidden' })
    }
  }
  await editor.fill('也检查截图')
  await cx
    .locator('.cx-follow')
    .getByRole('button', { name: /^排队发送/ })
    .click()
  await shown('排队中 · 1')
  await button('立即追加第 1 条排队消息').click()
  await shown('已追加到当前任务。')
  steerGate.resolve()
  await done('已收到追加的图片。')
  check(seen.steer, 'missing immediate follow-up or pasted image')
  check(
    seen.count === 10 && !seen.failed && !seen.pageError,
    'unexpected model call or browser error',
  )
  console.log(
    'PASS plan answers, approval decline, MCP, side chat and archive restore',
  )
  console.log('PASS drop, remove, paste and immediate follow-up')

  stage = 'switch between two concurrent requests and check unread delivery'
  await button('新会话').click()
  await cx.locator('.cx-welcome').waitFor()
  await send('并发提问')
  await shown('选择一种验证方式')
  await button('新会话').click()
  await cx.locator('.cx-welcome').waitFor()
  await button('权限').click()
  const approval = cx.locator('.cx-option').filter({ hasText: '按需审批' })
  if ((await approval.getAttribute('aria-current')) === 'true')
    await page.keyboard.press('Escape')
  else await approval.click()
  await send('并发审批')
  await button('拒绝').waitFor()
  await button('任务总览').click()
  await shown('待审批 1')
  await shown('待回答 1')
  for (const name of ['展开 · Codex工作区', '任务总览']) {
    const trigger = button(name)
    check(
      (await trigger.innerText()) === '' &&
        (await trigger.locator('svg').count()) === 1,
      name + ' should show only an icon',
    )
  }
  check(
    (await button('任务总览').getAttribute('aria-description')) ===
      '待审批 1 · 待回答 1',
    'missing task summary',
  )
  await shot('tasks')
  await page.setViewportSize({ width: 400, height: 715 })
  await page.waitForFunction(
    () => document.querySelector('.dscx')?.clientWidth >= 320,
    null,
    { timeout: 3000 },
  )
  await shot('tasks-mobile')
  check(
    await cx
      .locator('.cx-overlay')
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    'overflowing task list',
  )
  await cx
    .locator('.cx-overlay .cx-option')
    .filter({ hasText: '并发提问' })
    .click()
  await page.setViewportSize({ width: 1320, height: 860 })
  await shown('选择一种验证方式')
  await cx
    .getByRole('radio', { name: /集成测试/ })
    .first()
    .click()
  await submitAnswer.click()
  await shown('并发回答完')
  await button('任务总览').click()
  await shown('执行中 1')
  await cx
    .locator('.cx-overlay .cx-option')
    .filter({ hasText: '并发审批' })
    .click()
  await button('拒绝').waitFor()
  backgroundGate.resolve()
  await button('任务总览').click()
  await shown('已完成未读 1')
  await page.keyboard.press('Escape')
  await button('拒绝').click()
  await done('并发审批结束。')
  await button('任务总览').click()
  await cx
    .locator('.cx-overlay .cx-option')
    .filter({ hasText: '并发提问' })
    .click()
  await done('并发回答完成。')
  await button('任务总览').click()
  await shown('没有运行中的任务或未读结果')
  check(
    seen.count === 14 && !seen.failed && !seen.pageError,
    'unexpected concurrent model call or browser error',
  )
  console.log(
    'PASS concurrent waiting, task jump, background unread and seen state',
  )
  await page.keyboard.press('Escape')
  stage = 'apply goal token budget via the real CLI'
  await button('新会话').click()
  await cx.locator('.cx-welcome').waitFor()
  await send('/goal --budget 5000 检查目标预算')
  await done('完成预算测试。')
  await shown('目标 · 已达预算')
  await button('调整预算').click()
  await cx.getByRole('textbox', { name: '目标 token 预算' }).fill('8000')
  await shot('goal')
  await editor.fill('保留这份未发送的草稿')
  await button('保存预算').click()
  await shown('目标 · 预算已调整，未继续')
  check(
    (await editor.inputValue()) === '保留这份未发送的草稿',
    'budget edit erased a draft',
  )
  check(seen.count === 15, 'over-budget goal continued')
  stage = 'send input to a running child and interrupt only the child'
  await button('新会话').click()
  await cx.locator('.cx-welcome').waitFor()
  check(
    (await cx.locator('.cx-goal').count()) === 0,
    'goal from previous conversation leaked to a new thread',
  )
  // This CLI exposes multi_agent_v1 for the GPT-5 fixture.
  await send('/model gpt-5')
  await send('委派独立检查')
  await button('查看子代理').click()
  await shown('检查求和函数的边界情况')
  await cx.locator('.cx-agent textarea').fill('还要验证负数')
  await shown('已检查零值。')
  await shot('subagents')
  await button('追加指令').click()
  await shown('已追加指令')
  agentFirst.resolve()
  for (let n = 0; n < 100 && !seen.child; n++) await wait(40)
  check(seen.child, 'child did not receive guidance')
  await button('中断子代理').click()
  await shown('已中断')
  agentChild.resolve()
  agentParent.resolve()
  await button('返回 Codex').click()
  await done('主任务完成。')
  check(
    seen.count === 19 && !seen.failed && !seen.pageError,
    'unexpected P1 request or browser error',
  )
  console.log(
    'PASS native goal budget limit and steering / interrupting a real child thread',
  )
}

withDsh({
  respond,
  seen,
  exercise,
  release() {
    gate.resolve()
    steerGate.resolve()
    backgroundGate.resolve()
    agentParent.resolve()
    agentFirst.resolve()
    agentChild.resolve()
  },
}).catch((error) => {
  const line = error?.stack?.match(/browser\.cjs:\d+/)?.[0] || ''
  const code = error?.message?.match(/net::ERR_[A-Z_]+/)?.[0] || ''
  console.error('Browser check failed at step', seen.stage || stage, line, code)
  process.exitCode = 1
})
