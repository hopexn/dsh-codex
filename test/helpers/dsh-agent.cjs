// Local-only fixture shared by the Codex panel and DSH delegation tests.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createServer } = require('node:http')
const { createServer: socket } = require('node:net')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: wait } = require('node:timers/promises')

const { TEST_DSH, TEST_PLAYWRIGHT, TEST_CODEX, TEST_SCREENSHOTS } = process.env
const loopback = '127.0.0.1'
const original = 'export const sum = (a, b) => a - b'

module.exports = { withDsh, original }

async function withDsh({
  respond,
  seen,
  chat = false,
  native = false,
  dataVolume = false,
  permissionMode,
  browse = false,
  timeline = false,
  release,
  exercise,
}) {
  let stage = 'check TEST_DSH, TEST_PLAYWRIGHT and TEST_CODEX paths',
    tmp,
    browser,
    host,
    provider,
    page
  function check(condition, label) {
    if (!condition) {
      stage = label
      throw Error()
    }
  }
  async function prepare() {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-web-')))
    const profile = tmp + '/dsh/profiles/smoke',
      project =
        tmp + (native ? '/deepseek-harness/default-workspace' : '/dsh_codex')
    // A fresh profile and an allowlisted environment keep personal DSH state,
    // Git settings, real provider keys, and Codex sessions out of the test.
    const env = {
      HOME: tmp,
      TMPDIR: tmp,
      LANG: 'en_US.UTF-8',
      PATH: [
        path.dirname(process.execPath),
        '/usr/bin',
        '/bin',
        '/usr/sbin',
        '/sbin',
      ].join(path.delimiter),
      // Select DSH’s Web directory browser, never a system picker in tests.
      ...(browse && { SSH_CONNECTION: '127.0.0.1 1 127.0.0.1 22' }),
      ...(permissionMode && { DSH_PERMISSION_MODE: permissionMode }),
      ...(dataVolume && { DSH_TEST_DATA_VOLUME: '1' }),
      DSH_HOME: tmp + '/dsh',
      DSH_TELEMETRY_DISABLED: '1',
      DSH_CODEX_BIN: TEST_CODEX,
      CODEX_HOME: tmp + '/codex-home',
      GIT_CONFIG_NOSYSTEM: '1',
      NO_PROXY: 'localhost,127.0.0.1',
      HTTP_PROXY: 'http://127.0.0.1:1',
      HTTPS_PROXY: 'http://127.0.0.1:1',
      ALL_PROXY: 'http://127.0.0.1:1',
      NODE_USE_ENV_PROXY: '1',
    }
    fs.mkdirSync(profile + '/node_modules/@local', { recursive: true })
    fs.mkdirSync(project, { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: project, env, stdio: 'ignore' })
    fs.writeFileSync(project + '/sum.js', original + '\n')
    fs.writeFileSync(project + '/count.js', 'export const count = 1\n')
    const git = (args) =>
      execFileSync('git', args, { cwd: project, env, stdio: 'ignore' })
    git(['add', 'sum.js', 'count.js'])
    git([
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '-qm',
      'Fixture',
    ])
    // Test a stable snapshot. File watchers must not reload the temporary
    // host if development continues in the source tree during a long run.
    const bundle = profile + '/node_modules/@local/dsh-codex'
    fs.mkdirSync(bundle)
    for (const entry of ['lib', 'package.json', 'cordis.patch.yml'])
      fs.cpSync(
        path.resolve(__dirname, '../..', entry),
        path.join(bundle, entry),
        {
          recursive: true,
        },
      )
    fs.writeFileSync(
      profile + '/package.json',
      JSON.stringify({
        name: 'dsh-profile-smoke',
        private: true,
        dependencies: {},
        dsh: {
          profile: {
            bundles: [
              '@deepseek-ai/dsh-base',
              '@deepseek-ai/dsh-web-app',
              ...(timeline ? ['@deepseek-ai/dsh-timeline'] : []),
              '@local/dsh-codex',
            ],
            patchReload: 'startup',
          },
        },
      }),
    )
    fs.writeFileSync(
      profile + '/cordis.patch.yml',
      native
        ? `- id: ui-sidebar-browser
  disabled: false
- id: workspace-controller
  config:
    documentsDirectory: ${JSON.stringify(tmp)}
`
        : `- id: directory-picker
  disabled: true
- insert:
    - id: browse-backend
      name: '@deepseek-ai/dsh-host-directory-picker-browse'
    - id: browse-client
      name: '@deepseek-ai/dsh-client-ui-directory-picker-browse'
`,
    )
    if (timeline && typeof timeline === 'object')
      fs.appendFileSync(
        profile + '/cordis.patch.yml',
        '- id: timeline-experimental\n  config: ' +
          JSON.stringify(timeline) +
          '\n',
      )
    provider = createServer((req, res) =>
      respond(req, res).catch(() => {
        seen.failed = true
        res.destroy()
      }),
    )
    provider.listen(0, loopback)
    await once(provider, 'listening')
    fs.mkdirSync(env.CODEX_HOME)
    fs.writeFileSync(
      env.CODEX_HOME + '/config.toml',
      `model = "gpt-6.3-astra"
model_context_window = 272000
model_reasoning_effort = "high"
cli_auth_credentials_store = "file"
check_for_update_on_startup = false
model_provider = "fixture"
[features]
multi_agent = true
[analytics]
enabled = false
[model_providers.fixture]
name = "fixture"
base_url = "http://127.0.0.1:${provider.address().port}/v1"
wire_api = "responses"
`,
    )
    if (chat) {
      // The same loopback provider implements DeepSeek chat completions for
      // the parent agent and Codex Responses for the delegated tasks.
      env.DEEPSEEK_API_KEY = 'fixture'
      fs.appendFileSync(
        profile + '/cordis.patch.yml',
        `- id: llm-deepseek
  config:
    thinking: disabled
    baseURL: http://127.0.0.1:${provider.address().port}/v1
`,
      )
    }
    return { project, env }
  }

  async function launch(project, env, resumed = false) {
    const server = socket()
    server.listen(0, loopback)
    await once(server, 'listening')
    const port = String(server.address().port)
    server.close()
    await once(server, 'close')
    const args = [
      process.execPath,
      '--require',
      path.join(__dirname, 'loopback.cjs'),
      TEST_DSH,
      '--profile',
      'smoke',
      '--host',
      loopback,
      '--port',
      port,
      '--no-open',
    ]
    host = spawn(args[0], args.slice(1), { cwd: project, env, detached: true })
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(reject, 25000)
      timer.unref()
      let buffer = ''
      for (const stream of [host.stdout, host.stderr])
        stream.on('data', (chunk) => {
          if (buffer === null) return
          buffer = (buffer + chunk.toString()).slice(-4096)
          const ready = buffer.match(/dsh web: (http:\/\/127\.0\.0\.1:\d+\S+)/)
          if (ready) {
            clearTimeout(timer)
            buffer = null
            resolve(new URL(ready[1]))
          }
        })
      host.once('error', reject)
      host.once('exit', reject)
    })
    check(url.port === port, 'unexpected DSH origin')
    stage = 'launch headless Chrome'
    const { chromium } = require(TEST_PLAYWRIGHT)
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      env,
      args: [
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-sync',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
        '--proxy-server=http://127.0.0.1:1',
      ],
    })
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1320, height: 860 },
      serviceWorkers: 'block',
    })
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === url.origin
        ? route.continue()
        : route.abort(),
    )
    await context.routeWebSocket(/.*/, (ws) => {
      if (new URL(ws.url()).origin === 'ws://' + url.host) ws.connectToServer()
      else ws.close()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('response', (r) => {
      if (new URL(r.url()).pathname.endsWith('/api/codex/stream') && r.ok())
        seen.stream = true
    })
    page.on('pageerror', () => {
      seen.pageError = true
    })
    stage = 'load temporary DSH workspace'
    await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    stage = 'load Codex in temporary DSH profile'
    const button = (name) =>
      page.getByRole('button', { name, exact: true }).first()
    await button('Codex').waitFor()
    stage = 'dismiss onboarding'
    if (
      await button('继续')
        .waitFor({ timeout: 3000 })
        .then(
          () => true,
          () => false,
        )
    ) {
      await button('继续').click()
      if (native) {
        if (!chat) await button('登录').waitFor()
        await page.keyboard.press('Escape')
      } else if (!chat) await button('稍后配置').click()
    }
    if (!native) {
      stage = 'register workspace'
      await button('添加工作区').click()
      await button('编辑路径').click()
      const field = page.getByRole('textbox', { name: '编辑路径' })
      await field.fill(project)
      await field.press('Enter')
      await page
        .getByRole('navigation')
        .getByText('dsh_codex', { exact: true })
        .first()
        .waitFor()
      await button('打开').click()
      await page.getByText('选择工作区目录').waitFor({ state: 'hidden' })
    }
    const isolated = await page.evaluate(
      async ({ path, resumed }) => {
        // Workspace registration may finish just after onboarding closes.
        for (let i = 0; i < 40; i++) {
          const response = await fetch('api/codex')
          if (!response.ok) return false
          const { projects, list } = await response.json()
          if (list.length || projects.length)
            return (
              projects.length === 1 &&
              projects[0] === path &&
              (resumed
                ? list.length === 1 && list[0].project === path
                : !list.length)
            )
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
        return false
      },
      { path: project, resumed },
    )
    check(isolated, 'isolation check failed')
    // A fresh browser on restart can open the login dialog directly.
    if (resumed && native && !chat && (await button('登录').isVisible()))
      await page.keyboard.press('Escape')
    if (!chat) await button('Codex').click()
    return page
  }

  async function stopHost() {
    await browser?.close().catch(() => {})
    if (host?.pid && host.exitCode === null && !host.signalCode) {
      try {
        process.kill(-host.pid, 'SIGTERM')
      } catch {}
      await Promise.race([once(host, 'exit'), wait(1500, null, { ref: false })])
      if (host.exitCode === null && !host.signalCode) {
        try {
          process.kill(-host.pid, 'SIGKILL')
        } catch {}
      }
    }
  }

  try {
    if (
      ![TEST_DSH, TEST_PLAYWRIGHT, TEST_CODEX].every(
        (p) => p && path.isAbsolute(p) && fs.existsSync(p),
      )
    )
      throw Error()
    stage = 'initialize temporary fixture'
    const { project, env } = await prepare()
    stage = 'start DSH on loopback'

    page = await launch(project, env)
    stage = null
    await exercise(
      page,
      project,
      'http://127.0.0.1:' + provider.address().port,
      {
        executable: TEST_CODEX,
        cwd: project,
        env,
        async restart() {
          check(native, 'restart requires the native fixture')
          await stopHost()
          page = await launch(project, env, true)
          stage = null
          return page
        },
      },
    )
  } catch (error) {
    if (stage) seen.stage = stage
    if (TEST_SCREENSHOTS && page)
      await page
        .locator('.dscx')
        .screenshot({
          path: path.join(TEST_SCREENSHOTS, 'failure.png'),
          timeout: 2000,
        })
        .catch(() => {})
    throw error
  } finally {
    await release?.()
    await stopHost()
    provider?.close()
    provider?.closeAllConnections()
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true })
  }
}
