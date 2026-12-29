// Opt-in. Requires DSH's session-scoped sidebar, files and terminal plugins.
const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')

const seen = {}

async function exercise(page) {
  const cx = page.locator('.dscx')
  const button = (name) => cx.getByRole('button', { name, exact: true })
  const input = cx.locator('.cx-input textarea').first()
  const drawer = page.locator('[data-cx-sidebar]')
  const file = drawer.getByText('sum.js', { exact: true }).first()
  const terminal = drawer.locator('.xterm-helper-textarea')
  await button('DSH 文件管理').waitFor()
  assert.equal(await button('项目工具').count(), 0)
  const codex = page.getByRole('button', { name: 'Codex', exact: true })
  const selected = page.locator('[role="treeitem"][aria-selected="true"]')
  assert.equal(await codex.getAttribute('aria-current'), 'page')
  assert.equal(await selected.count(), 0)
  // Also catch an intermediate navigation, even if another render undoes it.
  const monitor = await codex.evaluateHandle((button) => {
    const failures = []
    const monitor = new MutationObserver((records) => {
      for (const { target, attributeName, oldValue } of records) {
        if (
          target === button &&
          attributeName === 'aria-current' &&
          (oldValue !== 'page' || target.getAttribute(attributeName) !== 'page')
        )
          failures.push('Codex lost selection')
        if (
          attributeName === 'aria-selected' &&
          target.matches('[data-row-key^="session:"]') &&
          (oldValue === 'true' || target.getAttribute(attributeName) === 'true')
        )
          failures.push('Workspace conversation selected')
      }
    })
    monitor.observe(document.body, {
      subtree: true,
      attributeOldValue: true,
      attributeFilter: ['aria-current', 'aria-selected'],
    })
    return () => {
      monitor.disconnect()
      return failures
    }
  })
  const panel = drawer.locator('[data-sidebar-right-panel]')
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

  seen.stage = 'native resize and fullscreen'
  const handle = page.locator('[data-side="rightbar"]')
  await handle.waitFor()
  const before = await panel.boundingBox()
  const grip = await handle.boundingBox()
  await page.mouse.move(grip.x + 1, grip.y + 100)
  await page.mouse.down()
  await page.mouse.move(grip.x + 75, grip.y + 100, { steps: 8 })
  await page.mouse.up()
  await page.waitForFunction(
    (width) =>
      document
        .querySelector('[data-cx-sidebar] [data-sidebar-right-panel]')
        .getBoundingClientRect().width <
      width - 35,
    before.width,
  )
  await drawer.locator('[data-sidebar-right-mode="fullscreen"]').click()
  await drawer.locator('[data-sidebar-right-panel="fullscreen"]').waitFor()
  await drawer.locator('[data-sidebar-right-mode="push"]').click()
  await drawer.locator('[data-sidebar-right-panel="push"]').waitFor()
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
  await drawer.locator('[data-sidebar-right-toggle]').click()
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
  await drawer.locator('[data-sidebar-right-toggle]').click()
  assert.equal(await button('返回独立 Codex 面板').count(), 0)
  await button('DSH 终端').waitFor()
  assert.equal(await button('项目工具').count(), 0)
  await ready.waitFor({ state: 'hidden' })
  assert.equal(await toolbarTop(), top)
  assert.equal(await original.evaluate((el) => el.isConnected), true)
  assert.equal(await input.inputValue(), '保留这条草稿')
  await button('DSH 终端').click()
  await ready.waitFor()
  assert.equal(await terminal.count(), 1)
  seen.stage = 'native new tab and guide'
  await drawer.locator('[data-dockkit-add-tab]').click()
  await drawer.locator('[data-sidebar-right-guide]').waitFor()
  await drawer.locator('[data-sidebar-right-guide-entry="files"]').click()
  await file.waitFor()
  seen.stage = 'browser, narrow dark layout and IME'
  await button('DSH 浏览器').click()
  await drawer.getByRole('button', { name: '后退' }).waitFor()
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 780 })
  await drawer.locator('[data-sidebar-right-panel="fullscreen"]').waitFor()
  await drawer.locator('[data-sidebar-right-toggle]').click()
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(await input.inputValue(), '保留这条草稿')
  await page.setViewportSize({ width: 1320, height: 860 })
  await button('DSH 终端').click()
  await ready.waitFor()
  assert.equal(await codex.getAttribute('aria-current'), 'page')
  assert.equal(await selected.count(), 0)
  assert.deepEqual(await monitor.evaluate((finish) => finish()), [])
  const backing = await panel.getAttribute('data-sidebar-right-session')
  seen.stage = 'explicitly leave Codex'
  await page
    .getByRole('button', { name: '新建会话', exact: true })
    .first()
    .click()
  await page
    .locator('[data-conversation-variant="main"] [data-composer-seat]')
    .waitFor()
  assert.equal(await cx.count(), 0)
  await page.locator('[data-slot="conversation.header"] > header').waitFor()
  seen.stage = 'activate Codex from a selected workspace conversation'
  await selected.first().waitFor()
  assert.notEqual(
    await selected.first().getAttribute('data-row-key'),
    'session:' + backing,
  )
  await codex.click()
  await input.waitFor()
  assert.equal(await codex.getAttribute('aria-current'), 'page')
  assert.equal(await selected.count(), 0)
  seen.stage = 'return to tools without selecting the underlying conversation'
  await button('DSH 终端').click()
  await ready.waitFor()
  assert.equal(await codex.getAttribute('aria-current'), 'page')
  assert.equal(await selected.count(), 0)
  assert.equal(await panel.getAttribute('data-sidebar-right-session'), backing)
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
