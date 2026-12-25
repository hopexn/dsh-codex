// Opt-in. Requires DSH's session-scoped sidebar, files and terminal plugins.
const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')

const seen = {}

async function exercise(page) {
  const cx = page.locator('.dscx')
  const button = (name) => cx.getByRole('button', { name, exact: true })
  const input = cx.locator('.cx-input textarea').first()
  const drawer = page.locator('[data-rightbar-col]')
  const file = drawer.getByText('sum.js', { exact: true }).first()
  const terminal = drawer.locator('.xterm-helper-textarea')
  await button('DSH 文件管理').waitFor()
  assert.equal(await button('项目工具').count(), 0)
  await input.fill('保留这条草稿')
  const original = await input.elementHandle()
  const toolbarTop = () =>
    cx.locator('.cx-bar').evaluate((bar) => bar.getBoundingClientRect().top)
  const top = await toolbarTop()
  seen.stage = 'standalone file shortcut'
  const filesKey =
    await button('DSH 文件管理').getAttribute('aria-keyshortcuts')
  assert.match(filesKey, /^(Alt\+Meta|Control\+Alt)\+P$/)
  assert.equal(
    await button('DSH 终端').getAttribute('aria-keyshortcuts'),
    'Control+`',
  )
  await input.press(filesKey.replace('+P', '+KeyP'))
  await file.waitFor()
  assert.equal(await toolbarTop(), top, '文件管理不应下移 Codex 顶栏')
  assert.equal(await terminal.count(), 0)
  assert.equal(await cx.locator('[aria-label="项目工具"]').count(), 0)
  assert.equal(await original.evaluate((el) => el.isConnected), true)
  assert.equal(await input.inputValue(), '保留这条草稿')
  assert.ok(
    await cx
      .locator('.cx-bar')
      .evaluate((bar) => bar.scrollWidth <= bar.clientWidth),
  )

  seen.stage = 'drag and native file context menu'
  await file.dragTo(input)
  await page.waitForFunction(() =>
    document.querySelector('.cx-prompt textarea')?.value.endsWith('@sum.js'),
  )
  assert.equal(await input.inputValue(), '保留这条草稿\n@sum.js')
  await input.fill('保留这条草稿')
  await file.click({ button: 'right' })
  await page.getByText('引用到 Codex', { exact: true }).click()
  assert.equal(await input.inputValue(), '保留这条草稿\n@sum.js')
  await input.fill('保留这条草稿')
  seen.stage = 'standalone terminal shortcut'
  await button('返回独立 Codex 面板').click()
  await file.waitFor({ state: 'hidden' })
  await input.press('Control+Backquote')
  await terminal.waitFor({ state: 'attached' })
  assert.equal(await toolbarTop(), top, '终端不应下移 Codex 顶栏')
  // DSH mounts xterm with stdin disabled. It focuses the textarea once
  // the PTY is writable, so forcing focus earlier can drop input.
  await drawer.locator('.xterm-helper-textarea:focus').waitFor({
    state: 'attached',
  })
  await drawer
    .locator('.xterm-rows')
    .filter({ hasText: /\S/ })
    .first()
    .waitFor()
  // Only after the fixture has verified the disposable workspace. Require
  // the real PTY to read a file and render a result absent from the command.
  await page.keyboard.type('test -f sum.js && printf "DSH_%s\\n" READY')
  await page.keyboard.press('Enter')
  const ready = drawer.getByText('DSH_READY', { exact: true }).first()
  await ready.waitFor()
  seen.stage = 'linked file shortcut'
  await input.press(filesKey.replace('+P', '+KeyP'))
  await file.waitFor()
  await button('DSH 终端').click()
  await ready.waitFor()
  assert.equal(await terminal.count(), 1)
  await button('返回独立 Codex 面板').click()
  await button('返回独立 Codex 面板').waitFor({ state: 'detached' })
  await button('DSH 终端').waitFor()
  assert.equal(await button('项目工具').count(), 0)
  await ready.waitFor({ state: 'hidden' })
  assert.equal(await toolbarTop(), top)
  assert.equal(await original.evaluate((el) => el.isConnected), true)
  assert.equal(await input.inputValue(), '保留这条草稿')
  await button('DSH 终端').click()
  await ready.waitFor()
  assert.equal(await terminal.count(), 1)
  // DSH can reuse the same blank session when the user leaves Codex.
  await page
    .getByRole('button', { name: '新建会话', exact: true })
    .first()
    .click()
  await page
    .locator('[data-conversation-variant="main"] [data-composer-seat]')
    .waitFor()
  assert.equal(await cx.count(), 0)
  await page.locator('[data-slot="conversation.header"] > header').waitFor()
  assert.ok(!seen.pageError)
}
withDsh({
  native: true,
  seen,
  exercise,
  respond: (_, response) => response.writeHead(404).end(),
}).then(
  () =>
    console.log(
      'PASS DSH native shortcuts, files, interactive terminal, tab reuse, draft and navigation',
    ),
  (error) => {
    console.error(seen.stage || 'native sidebar', error)
    process.exitCode = 1
  },
)
