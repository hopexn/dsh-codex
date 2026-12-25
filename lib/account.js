import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { openServer } from './app-server.js'

const devicePage = 'https://auth.openai.com/codex/device'
const unavailable = '无法读取 Codex 登录状态，请检查本机 CLI 的版本和配置。'
const expired = '本次登录已过期，请重试。'
const interrupted = '登录已中断，请重新获取。'
const loginFailed = '登录未完成，请检查凭据、网络和 CLI 版本。'

function reply(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

export function crossOrigin(request) {
  const site = request.headers.get('sec-fetch-site')
  if (site === 'cross-site' || site === 'same-site') return true
  const origin = request.headers.get('origin')
  // Desktop's trusted app origin can be forwarded to the HTTP host.
  if (!origin || origin === 'dsh-app://app') return false
  if (origin === 'null') return true
  // DSH rewrites the URL to http://dsh.internal and keeps the incoming Host.
  const url = new URL(request.url)
  if (url.hostname !== 'dsh.internal') return origin !== url.origin
  const host = request.headers.get('host')
  if (!host) return site !== 'same-origin'
  return origin !== 'http://' + host && origin !== 'https://' + host
}

// Account responses may include personal identifiers and workspace routing.
// The UI needs only the provider, plan and sign-in state.
async function readAccount(server) {
  const { account, requiresOpenaiAuth } = await server.call(
    'account/read',
    { refreshToken: false },
    8000,
  )
  const method = account?.type
  return {
    authenticated: !!account,
    requiresOpenaiAuth: requiresOpenaiAuth !== false,
    method: ['chatgpt', 'apiKey', 'amazonBedrock', 'gcp'].includes(method)
      ? method
      : '',
    plan:
      method === 'chatgpt' &&
      typeof account.planType === 'string' &&
      /^[a-z][a-z0-9_]{0,39}$/.test(account.planType)
        ? account.planType
        : '',
  }
}

// The same app-server owns the complete authorization exchange. Only the
// client holding the per-attempt nonce may see the code or cancel the flow.
export function createAccount({ timeoutMs = 15 * 60 * 1000 } = {}) {
  let login,
    reading,
    mutation,
    cancelling,
    disposed = false

  function read(options) {
    if (!reading) {
      const server = openServer(options)
      const promise = readAccount(server).finally(() => {
        reading = null
        return server.close()
      })
      reading = { server, promise }
    }
    return reading.promise
  }

  function finish(flow, status, error, cancel = false) {
    if (login !== flow || !flow.server) return
    clearTimeout(flow.timer)
    // Forget the device code and internal login ID even when the browser left.
    login = { token: flow.token, status, error }
    if (cancel && flow.id) {
      cancelling = flow.server
        .call('account/login/cancel', { loginId: flow.id }, 2000)
        .catch(() => {})
        .finally(flow.server.close)
        .finally(() => {
          cancelling = null
        })
      return cancelling
    }
    flow.server.close()
  }

  async function logout(options) {
    const server = openServer(options)
    mutation = server
    try {
      // Let the CLI update its own store. External credentials may remain active.
      await server.call('account/logout', null)
      login = null
      const account = await readAccount(server)
      return reply({ ...account, status: 'idle' })
    } catch {
      return reply({ error: '无法确认退出结果，请刷新 Codex 登录状态。' }, 502)
    } finally {
      mutation = null
      server.close()
    }
  }

  // Native CLI flags accept secrets on stdin. Never expose argv, output or
  // errors containing credential material to the browser or session log.
  async function credential(options, action, secret) {
    if (typeof secret !== 'string' || !/^[!-~]{1,16384}$/.test(secret))
      return reply({ error: loginFailed }, 400)
    const flag = action === 'apiKey' ? '--with-api-key' : '--with-access-token'
    const child = spawn(options.executable, ['login', flag], {
      cwd: options.cwd,
      env: options.env,
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: 30000,
      killSignal: 'SIGKILL',
    })
    mutation = { close: () => child.kill('SIGKILL') }
    child.stdin.on('error', () => {})
    try {
      child.stdin.end(secret + '\n')
      const [code] = await once(child, 'close')
      if (code !== 0 || disposed) throw Error()
      login = null
      if (reading) await reading.promise.catch(() => {})
      if (disposed) throw Error()
      const account = await read(options)
      return reply({ ...account, status: 'success' })
    } catch {
      return reply({ error: loginFailed }, 502)
    } finally {
      mutation = null
    }
  }

  async function start(request, options, browser) {
    const flow = { token: randomUUID() }
    // Notifications and the start response can arrive in the same stdio chunk.
    const early = new Map()
    function complete(success) {
      if (success) finish(flow, 'success')
      else finish(flow, 'failed', loginFailed)
    }
    flow.server = openServer({
      ...options,
      onEvent(method, params) {
        if (method !== 'account/login/completed' || !params.loginId) return
        if (!flow.id) early.set(params.loginId, params.success === true)
        else if (params.loginId === flow.id) complete(params.success === true)
      },
    })
    login = flow
    flow.server.closed.then(() => finish(flow, 'failed', interrupted))
    const abort = () => finish(flow, 'cancelled', undefined, true)
    request.signal.addEventListener('abort', abort, { once: true })
    try {
      flow.account = await readAccount(flow.server)
      const type = browser ? 'chatgpt' : 'chatgptDeviceCode'
      const data = await flow.server.call('account/login/start', { type })
      if (typeof data?.loginId === 'string') flow.id = data.loginId
      if (login !== flow || data?.type !== type || !flow.id) throw Error()
      if (browser) {
        const url = new URL(data.authUrl)
        if (
          url.origin !== 'https://auth.openai.com' ||
          url.username ||
          url.password ||
          url.pathname !== '/oauth/authorize'
        )
          throw Error()
      } else if (
        ![devicePage, devicePage + '/'].includes(data.verificationUrl) ||
        typeof data.userCode !== 'string' ||
        !/^[A-Za-z0-9-]{4,32}$/.test(data.userCode)
      )
        throw Error()
      flow.pending = {
        ...flow.account,
        status: 'pending',
        ...(browser
          ? { verificationUrl: data.authUrl }
          : { verificationUrl: devicePage, userCode: data.userCode }),
        loginToken: flow.token,
        expiresAt: Date.now() + timeoutMs,
      }
      flow.timer = setTimeout(
        () => finish(flow, 'expired', expired, true),
        timeoutMs,
      )
      flow.timer.unref()
      if (early.has(flow.id)) complete(early.get(flow.id))
      return status(flow.token, options)
    } catch {
      finish(flow, 'failed', loginFailed, true)
      return reply(
        {
          error: browser
            ? loginFailed
            : '获取设备码失败，请检查网络和 Codex CLI 版本。',
        },
        502,
      )
    } finally {
      request.signal.removeEventListener('abort', abort)
    }
  }

  async function status(token, options) {
    const own = token && login?.token === token
    if (own && login.pending) return reply(login.pending)
    const result = !token
      ? { status: 'idle' }
      : own
        ? { status: login.status, error: login.error }
        : { status: 'expired', error: expired }
    const account = login?.account || (await read(options))
    return reply({ ...account, ...result })
  }

  return {
    get changing() {
      return !!(login?.server || mutation || cancelling)
    },
    dispose() {
      disposed = true
      reading?.server.close()
      mutation?.close()
      if (login?.server) finish(login, 'cancelled', undefined, true)
    },
    async handle(request, options) {
      try {
        const token = request.headers.get('x-codex-login')
        if (disposed) return reply({ error: unavailable }, 503)
        if (crossOrigin(request))
          return reply({ error: '拒绝跨站账号请求。' }, 403)
        if (request.method === 'GET') return await status(token, options)
        if (request.method !== 'POST')
          return reply({ error: '仅支持 GET 和 POST。' }, 405)
        const type = request.headers
          .get('content-type')
          ?.split(';')[0]
          .trim()
          .toLowerCase()
        if (type !== 'application/json')
          return reply({ error: '需要 JSON。' }, 415)
        const body = await request.json().catch(() => null)
        if (disposed || request.signal.aborted)
          return reply({ error: interrupted }, 503)
        if (
          ['start', 'browser', 'apiKey', 'accessToken', 'logout'].includes(
            body?.action,
          )
        ) {
          if (options.hasActive?.())
            return reply({ error: '请等待任务结束后操作账号' }, 409)
          if (body.action === 'logout' && body.confirmed !== true)
            return reply({ error: '请先确认退出本机 Codex 账号。' }, 400)
          if (login?.server || mutation || cancelling)
            return reply(
              { error: '已有账号操作正在进行，请先完成或取消。' },
              409,
            )
          if (body.action === 'logout') return await logout(options)
          if (body.action === 'apiKey' || body.action === 'accessToken')
            return await credential(options, body.action, body.secret)
          return await start(request, options, body.action === 'browser')
        }
        if (body?.action !== 'cancel')
          return reply({ error: '无效的登录操作。' }, 400)
        if (!token || token !== login?.token)
          return reply({ error: '无法取消其他页面的登录。' }, 403)
        if (login.server) await finish(login, 'cancelled', undefined, true)
        return await status(token, options)
      } catch {
        return reply({ error: unavailable }, 502)
      }
    },
  }
}
