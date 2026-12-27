// Use DSH's real directory and workspace pickers with a disposable repository.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const { checkButtonRow } = require('./helpers/layout.cjs')
const seen = {}
async function exercise(page, project) {
  const cx = page.locator('.dscx')
  const button = (name) => cx.getByRole('button', { name, exact: true })
  const input = cx.getByRole('textbox', { name: '任务', exact: true })
  const shot = async (name) => {
    if (process.env.TEST_SCREENSHOTS)
      await page.screenshot({
        path: path.join(process.env.TEST_SCREENSHOTS, name + '.png'),
        animations: 'disabled',
      })
  }
  const home = path.dirname(path.dirname(project))
  const other = path.join(home, 'other project')
  fs.mkdirSync(other)
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: project,
      encoding: 'utf8',
      env: { HOME: home, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' },
    }).trim()
  git('branch', 'feature/other')
  const branch = git('branch', '--show-current')
  const checkProject = async (p) =>
    page.waitForFunction(
      (path) => document.querySelector('.cx-project')?.title === path,
      p,
    )
  await checkProject(project)
  const dialog = page.getByRole('dialog', {
    name: /^选择(?:工作区目录|文件夹)$/,
  })
  if (process.env.TEST_SCREENSHOTS) {
    await cx
      .locator('.cx-model')
      .filter({ hasNotText: '默认模型' })
      .first()
      .waitFor()
    await page.mouse.move(0, 0)
    await shot('codex')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForFunction(() =>
      document.body.hasAttribute('data-ds-dark-theme'),
    )
    await shot('codex-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    await page.waitForFunction(
      () => !document.body.hasAttribute('data-ds-dark-theme'),
    )
  }
  seen.stage = 'a DSH-only workspace is not a recent Codex project'
  fs.mkdirSync(path.join(home, 'unused'))
  await page.getByRole('button', { name: '添加工作区', exact: true }).click()
  await dialog.getByText('unused', { exact: true }).click()
  await dialog.getByRole('button', { name: '打开', exact: true }).click()
  await page
    .getByRole('navigation')
    .or(page.getByRole('tree', { name: '会话' }))
    .getByText('unused', { exact: true })
    .first()
    .waitFor()
  await page.getByRole('button', { name: 'Codex', exact: true }).first().click()
  await checkProject(project)
  await button('切换项目').click()
  assert.equal(
    await cx
      .locator('.cx-overlay')
      .getByText('unused', { exact: true })
      .count(),
    0,
  )
  await page.keyboard.press('Escape')
  seen.stage = 'new conversation'
  await input.fill('保留原项目的草稿')
  await button('更多设置').click()
  await button('选择 Git 分支').waitFor()
  assert.ok((await button('选择 Git 分支').innerText()).includes(branch))
  await shot('options')
  await button('选择 Git 分支').click()
  await cx.getByRole('textbox', { name: '搜索分支' }).fill('other')
  await cx.locator('.cx-option').filter({ hasText: 'feature/other' }).click()
  const newTree = cx.getByRole('switch', { name: '新建工作树' })
  assert.equal(await newTree.getAttribute('aria-checked'), 'true')
  await newTree.click()
  assert.equal(await newTree.getAttribute('aria-checked'), 'false')
  await page.keyboard.press('Escape')
  seen.stage = 'DSH folder browser'
  await button('切换项目').click()
  await shot('recent')
  await button('打开文件夹').click()
  await dialog.getByText('other project', { exact: true }).click()
  await dialog.locator('button:enabled').filter({ hasText: '打开' }).waitFor()
  await shot('directory')
  await checkButtonRow(dialog, '新建文件夹', '显示隐藏文件', '取消', '打开')
  const desktop = page.viewportSize()
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  const hidden = dialog.getByRole('button', { name: '显示隐藏文件' })
  for (const width of [402, 390, 430, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await checkButtonRow(dialog, '取消', '打开')
    await hidden.click()
    await checkButtonRow(dialog, '新建文件夹', '显示隐藏文件')
    await checkButtonRow(dialog, '取消', '打开')
    await shot('directory-' + width)
  }
  await dialog.getByRole('button', { name: '新建文件夹' }).click()
  const create = page.getByRole('dialog', { name: '新建文件夹' })
  await create.waitFor()
  await checkButtonRow(create, '取消', '创建')
  await page.keyboard.press('Escape')
  await create.waitFor({ state: 'hidden' })
  await dialog.getByRole('button', { name: '取消', exact: true }).press('Enter')
  await dialog.waitFor({ state: 'hidden' })
  await checkProject(project)
  assert.equal(await input.inputValue(), '保留原项目的草稿')
  await page.setViewportSize(desktop)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
  await button('切换项目').click()
  await button('打开文件夹').click()
  await dialog.getByText('other project', { exact: true }).click()
  await dialog.getByRole('button', { name: '打开', exact: true }).click()
  await checkProject(other)
  assert.equal(await input.inputValue(), '')
  await input.fill('独立草稿')
  seen.stage = 'DSH workspace picker'
  await button('选择项目组').click()
  await page.getByRole('menuitem').filter({ hasText: '默认工作区' }).waitFor()
  await page.getByRole('menuitem').filter({ hasText: 'unused' }).waitFor()
  await shot('groups')
  await page.getByRole('menuitem', { name: /添加工作区/ }).click()
  await dialog.waitFor()
  await page.setViewportSize({ width: 402, height: 800 })
  await checkButtonRow(dialog, '取消', '打开')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await input.inputValue(), '独立草稿')
  await page.setViewportSize(desktop)
  await button('选择项目组').click()
  await page.getByRole('menuitem').filter({ hasText: '默认工作区' }).click()
  await checkProject(project)
  assert.equal(await input.inputValue(), '保留原项目的草稿')
  await button('切换项目').click()
  await cx
    .locator('.cx-overlay .cx-option')
    .filter({ hasText: 'other project' })
    .click()
  await checkProject(other)
  assert.equal(await input.inputValue(), '独立草稿')
  await button('更多设置').click()
  await button('选择仓库根目录').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(
    git('worktree', 'list', '--porcelain').match(/^worktree /gm).length,
    1,
  )
  assert.equal(git('branch', '--show-current'), branch)
  seen.stage = 'first send into a new detached checkout'
  await button('选择项目组').click()
  await page.getByRole('menuitem').filter({ hasText: '默认工作区' }).click()
  await checkProject(project)
  await button('更多设置').click()
  await button('选择 Git 分支').click()
  await cx.getByRole('textbox', { name: '搜索分支' }).fill('other')
  await page.keyboard.press('Enter')
  await newTree.waitFor()
  assert.equal(await newTree.getAttribute('aria-checked'), 'true')
  await page.keyboard.press('Escape')
  await input.press('Enter')
  await cx.getByText(/新建工作树需要写入权限/).waitFor()
  await button('权限').click()
  await cx.getByText('允许修改项目', { exact: true }).click()
  await page.setViewportSize({ width: 390, height: 750 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await button('更多设置').click()
  await button('选择 Git 分支').waitFor()
  await shot('mobile')
  assert.ok(
    await cx
      .locator('.cx-context')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await page.keyboard.press('Escape')
  await input.press('Enter')
  const modal = page.getByRole('dialog', { name: '确认操作' })
  await modal.waitFor()
  await checkButtonRow(modal, '取消', '确认')
  await modal.getByRole('button', { name: '取消' }).click()
  await page.setViewportSize(desktop)
  assert.equal(
    git('worktree', 'list', '--porcelain').match(/^worktree /gm).length,
    1,
  )
  await input.press('Enter')
  await modal.getByRole('button', { name: '确认' }).click()
  await cx.getByText('已在工作树执行。', { exact: true }).first().waitFor()
  const checkout = await button('切换项目').getAttribute('title')
  assert.ok(checkout.startsWith(home + '/.codex/worktrees/'))
  assert.equal(
    git('-C', checkout, 'rev-parse', 'HEAD'),
    git('rev-parse', 'feature/other'),
  )
  assert.equal(git('branch', '--show-current'), branch)
  assert.equal(await button('选择项目组').count(), 0)
  await button('新会话').click()
  await button('更多设置').click()
  await cx.locator('.cx-git .cx-option').filter({ hasText: project }).click()
  await checkProject(project)
  assert.equal(await cx.locator('.cx-next-tree').count(), 0)
  assert.ok(!seen.pageError)
}
withDsh({
  native: true,
  browse: true,
  seen,
  exercise,
  respond: async (req, res) => {
    if (req.url !== '/v1/responses') return res.writeHead(404).end()
    for await (const chunk of req) void chunk
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const message = {
      id: 'm',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'output_text', text: '已在工作树执行。' }],
    }
    for (const event of [
      { type: 'response.created', response: { id: 'r' } },
      { type: 'response.output_item.added', item: { ...message, content: [] } },
      { type: 'response.output_item.done', item: message },
      {
        type: 'response.completed',
        response: { id: 'r', status: 'completed', output: [] },
      },
    ])
      res.write(
        'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n',
      )
    res.end()
  },
}).then(
  () => console.log('PASS project picker'),
  (err) => {
    console.error(seen, err)
    process.exitCode = 1
  },
)
