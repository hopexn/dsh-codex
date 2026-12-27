const assert = require('node:assert/strict')
const { withDsh } = require('./helpers/dsh-agent.cjs')
const { checkButtonRow } = require('./helpers/layout.cjs')
const seen = {}
async function exercise(page) {
  const cx = page.locator('.dscx')
  const by = (name) => cx.getByRole('button', { name, exact: true }).first()
  const input = cx.getByRole('textbox', { name: '任务', exact: true })
  await input.fill('原草稿')
  await by('任务模板').click()
  await by('新建模板').click()
  await cx.getByLabel('模板名称').fill('测试文件')
  await cx.getByLabel('提示词模板').fill('检查 {{file}} 和 {{file}}')
  await by('保存').click()
  await by('使用模板').click()
  const param = cx.getByLabel('file', { exact: true })
  await param.fill('a $&.js')
  await param.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await page.setViewportSize({ width: 390, height: 760 })
  await page.emulateMedia({ colorScheme: 'dark' })
  assert.ok(
    await cx
      .locator('.cx-page-scroll')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await by('加入草稿').click()
  assert.equal(await input.inputValue(), '原草稿\n检查 a $&.js 和 a $&.js')
  await page.setViewportSize({ width: 320, height: 760 })
  await by('Codex 设置').click()
  await cx.locator('.cx-preferences select').first().selectOption('de')
  await by('Zurück zu Codex').click()
  await by('Aufgabenvorlagen').click()
  await by('Vorlage verwenden').click()
  await checkButtonRow(
    cx.locator('.cx-templates'),
    'Abbrechen',
    'Geplante Aufgabe',
    'Zum Entwurf hinzufügen',
  )
  await by('Abbrechen').click()
  assert.ok(!seen.pageError)
}
withDsh({
  native: true,
  respond: async (_, res) => res.writeHead(404).end(),
  exercise,
  seen,
}).then(
  () => console.log('PASS templates'),
  (err) => {
    console.error(err.message.slice(0, 400))
    process.exitCode = 1
  },
)
