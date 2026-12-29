// Real App Server and DSH, loopback model, disposable project and profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { withDsh } = require('./helpers/dsh-agent.cjs')

const seen = { calls: 0, reads: 0 }
const name = 'realtime_gt_v19.xlsx'
const absolute = '/mnt/data/' + name
const uri = 'sandbox:' + absolute
const csv = 'outputs/数据 样例.csv'
const reply = [
  '请核对[实时数据表](' + uri + ')和[指标样例](outputs/数据%20样例.csv)。',
  '旧版结果保存在 `/mnt/data/archive/旧版.xlsx`。',
].join('\n\n')

// Minimal OOXML, independent of any spreadsheet library installed on the host.
function workbook(project, server = false) {
  const dir = path.join(project, 'source')
  const sheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  function part(file, xml) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), xml)
  }
  function relationship(file, type, target) {
    part(file, '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + rel + '/' + type + '" Target="' + target + '"/></Relationships>')
  }
  part('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
  relationship('_rels/.rels', 'officeDocument', 'xl/workbook.xml')
  relationship('xl/_rels/workbook.xml.rels', 'worksheet', 'worksheets/sheet1.xml')
  const title = server ? '服务器数据' : '指标核对'
  part('xl/workbook.xml', '<workbook xmlns="' + sheet + '" xmlns:r="' + rel + '"><sheets><sheet name="' + title + '" sheetId="1" r:id="rId1"/></sheets></workbook>')
  part('xl/worksheets/sheet1.xml', '<worksheet xmlns="' + sheet + '"><dimension ref="A1:B2"/><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>版本</t></is></c><c r="B1" t="inlineStr"><is><t>样本量</t></is></c></row><row r="2"><c r="A2"><v>19</v></c><c r="B2"><v>120</v></c></row></sheetData></worksheet>')
  const file = path.join(project, server ? 'mnt/data' : 'outputs', name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  execFileSync('zip', ['-q', '-r', file, '.'], { cwd: dir })
  return fs.readFileSync(file)
}
async function respond(req, res) {
  if (req.url !== '/v1/responses') return res.writeHead(404).end()
  let raw = ''
  for await (const chunk of req) raw += chunk
  const instructions = JSON.parse(raw).input.filter(row => row.role === 'developer').map(row => JSON.stringify(row)).join('\n')
  seen.hint = instructions.includes('<dsh_files>') && instructions.includes('Do not prefix links with sandbox:')
  seen.full = instructions.includes('danger-full-access')
  const id = 'reply_' + ++seen.calls
  const item = { id: 'm1', type: 'message', role: 'assistant', phase: 'final_answer', content: [] }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const event of [
    { type: 'response.created', response: { id } },
    { type: 'response.output_item.added', item },
    { type: 'response.output_text.delta', delta: reply },
    { type: 'response.output_item.done', item: { ...item, content: [{ type: 'output_text', text: reply }] } },
    { type: 'response.completed', response: { id, status: 'completed', output: [] } },
  ]) res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
  res.end()
}

async function exercise(page, project, _url, { env, restart }) {
  const bytes = workbook(project)
  const serverBytes = workbook(env.HOME, true)
  assert.notDeepEqual(bytes, serverBytes)
  const sample = Buffer.from('版本,样本量\r\n19,120\r\n')
  fs.writeFileSync(path.join(project, csv), sample)
  const cx = page.locator('.dscx')
  const input = cx.getByRole('textbox', { name: '任务', exact: true })
  const file = (name) => cx.getByRole('region', { name, exact: true })
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const book = file(absolute)
  const absent = file('/mnt/data/archive/旧版.xlsx')
  const preview = page.locator('[data-cx-sidebar] [data-excel-preview]')
  const shot = async (name) => {
    if (process.env.TEST_SCREENSHOTS)
      await page.screenshot({path: path.join(process.env.TEST_SCREENSHOTS, name + '.png'), animations: 'disabled'})
  }
  let oldRequest
  page.on('request', req => {
    if (req.method() === 'POST' && req.postData()?.includes('"action":"replyFile"')) {
      seen.reads++
      const body = req.postDataJSON()
      if (body.operation === 'download' && body.path === absolute)
        oldRequest = { url: req.url(), body: req.postData() }
    }
    if (req.url().startsWith('sandbox:')) seen.external = true
  })
  page.on('pageerror', err => { seen.pageError = err.message })
  seen.stage = 'confirm full access in DSH'
  await button(cx, '权限').click()
  await cx.locator('.cx-access-menu').getByText('完全访问', {exact:true}).click()
  const risk = page.getByRole('dialog', { name: '启用完全访问' })
  await risk.getByText('我了解关闭沙箱的风险').click()
  await button(risk, '启用完全访问').press('Enter')
  assert.equal(await button(cx, '权限').innerText(), '完全访问')
  seen.stage = 'render without reading files'
  await input.fill('整理数据并给我一份表格。')
  await input.press('Enter')
  await book.waitFor()
  await cx.locator('.cx-result').getByText('已完成', { exact: true }).waitFor()
  assert.ok(seen.hint)
  assert.ok(seen.full)
  assert.equal(seen.reads, 0)
  assert.equal(await cx.locator('a[href^="sandbox:"]').count(), 0)
  assert.equal(await cx.locator('.cx-reply-file').count(), 3)
  assert.doesNotMatch(await absent.innerText(), /sandbox:/)
  await input.fill('保留草稿')
  seen.stage = 'exact server file, distinct from the project copy'
  await button(book, '查找文件').press('Enter')
  await book.getByText('DSH 服务器', {exact:true}).waitFor()
  const serverRow = book.locator('.cx-file-row').filter({ hasText: absolute })
  await book.getByText(/outputs\/realtime_gt_v19.xlsx/).waitFor()
  assert.equal(await button(book, '预览').count(), 2)
  assert.equal(await preview.count(), 0)
  await button(serverRow, '预览').press('Space')
  await preview.getByText('服务器数据', { exact: true }).first().waitFor()
  const [serverDownload] = await Promise.all([
    page.waitForEvent('download'), button(serverRow, '下载').press('Enter'),
  ])
  assert.equal(serverDownload.suggestedFilename(), name)
  assert.deepEqual(fs.readFileSync(await serverDownload.path()), serverBytes)
  await shot('reply-files-server')
  await page.locator('[data-cx-sidebar] [data-sidebar-right-toggle]').click()
  await preview.first().waitFor({ state: 'hidden' })
  await button(absent, '查找文件').click()
  await absent.getByText(/未找到可读取的服务器文件/).waitFor()
  seen.stage = 'revoking full access clears server actions'
  await button(cx, '权限').click()
  await cx.locator('.cx-access-menu').getByText('只读', {exact:true}).click()
  await button(book, '查找项目副本').waitFor()
  assert.equal(await button(book, '下载').count(), 0)
  assert.equal(await input.inputValue(), '保留草稿')
  assert.ok(oldRequest)
  const denied = await page.evaluate(async ({ url, body }) =>
    (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).status,
    oldRequest)
  assert.equal(denied, 404)
  seen.stage = 'diagnostics retain the confirmed permission after the setting changes'
  await input.fill('/diagnostics')
  await input.press('Enter')
  await cx.locator('.cx-turn').getByText('本轮 CLI 权限 · 完全访问 (danger-full-access)', { exact: true }).waitFor()
  await shot('reply-files-permissions')
  await button(cx, '返回 Codex').click()
  assert.equal(await button(cx, '权限').innerText(), '只读')
  await input.fill('保留草稿')
  seen.stage = 'project copies and native Excel'
  await button(cx, '实时数据表').press('Enter')
  await book.getByText(/outputs\/realtime_gt_v19.xlsx/).waitFor()
  assert.equal(await book.getByText('DSH 服务器', {exact:true}).count(), 0)
  assert.equal(await button(book, '预览').count(), 1)
  await button(book, '预览').press('Space')
  await preview.getByText('指标核对', { exact: true }).first().waitFor()
  await preview.getByText('版本', { exact: true }).first().waitFor()
  await preview.evaluate(el => Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))))
  await shot('reply-files')
  assert.equal(await input.inputValue(), '保留草稿')
  seen.stage = 'download original workbook and CSV'
  for (const [row, filename, original] of [[book, name, bytes], [file(csv), '数据 样例.csv', sample]]) {
    const [download] = await Promise.all([page.waitForEvent('download'), button(row, '下载').press('Enter')])
    assert.equal(download.suggestedFilename(), filename)
    assert.deepEqual(fs.readFileSync(await download.path()), original)
  }
  seen.stage = 'inline CSV preview'
  await button(cx, '指标样例').click()
  await page.locator('[data-cx-sidebar]').getByText('数据 样例.csv', { exact: true }).first().waitFor()
  await preview.getByText('CSV', { exact: true }).first().waitFor()
  await page.locator('[data-cx-sidebar] [data-sidebar-right-toggle]').click()
  await preview.first().waitFor({ state: 'hidden' })
  seen.stage = 'missing file and draft'
  await button(absent, '查找项目副本').click()
  await absent.getByText(/没有可用副本/).waitFor()
  const draft = button(absent, '起草重新导出请求')
  await draft.press('Enter')
  assert.match(await input.inputValue(), /^保留草稿\n.*旧版.xlsx.*outputs\//)
  await input.dispatchEvent('compositionstart')
  await input.dispatchEvent('keydown', {key:'Enter',code:'Enter',isComposing:true})
  await input.dispatchEvent('compositionend')
  assert.equal(seen.calls, 1)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion:'reduce' })
  await page.setViewportSize({ width: 390, height: 790 })
  await draft.scrollIntoViewIfNeeded()
  await draft.click({ trial: true })
  await shot('reply-files-mobile')
  assert.ok(await cx.locator('.cx-reply-file').evaluateAll(rows=>rows.every(row=>row.scrollWidth<=row.clientWidth+1)))
  assert.ok(!seen.pageError && !seen.external)
  assert.equal(seen.calls,1)
  seen.stage = 'restored chat keeps the historical policy and creates fresh file handles'
  const reopened = await restart()
  const history = await reopened.evaluate(async () => {
    const { list: [session] } = await (await fetch('api/codex')).json()
    const { id, project, write } = session
    const url = 'api/codex?id=' + id
    const chat = await (await fetch(url)).json()
    const diagnostics = await (await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, project, action: 'diagnostics' }),
    })).json()
    const answer = chat.messages.find(m => m.files?.length)
    return {
      write, sandbox: diagnostics.turns[0].sandbox, text: answer.text,
      serverFiles: chat.list[0].serverFiles, fileId: answer.files[0].id,
    }
  })
  assert.equal(history.write, false)
  assert.equal(history.sandbox, 'danger-full-access')
  assert.equal(history.serverFiles, false)
  assert.equal(history.text, reply)
  assert.notEqual(history.fileId, JSON.parse(oldRequest.body).fileId)
  assert.equal(seen.calls, 1)
}
withDsh({ seen, native: true, dataVolume: true, exercise, respond }).then(
  () => console.log('PASS reply files', seen),
  (error) => { console.error(seen, error); process.exitCode=1 },
)
