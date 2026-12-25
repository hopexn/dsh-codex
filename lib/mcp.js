import { randomUUID } from 'node:crypto'
import { crossOrigin } from './account.js'
import { openServer } from './app-server.js'

const runtime = [
  'notStarted',
  'starting',
  'connected',
  'authenticationRequired',
  'failed',
  'cancelled',
  'disabled',
]
const auth = ['unknown', 'unsupported', 'notLoggedIn', 'bearerToken', 'oAuth']
const identifier = (value) =>
  typeof value === 'string' && /^[\w.:-]{1,200}$/.test(value)

function reply(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

function cleanUrl(value, login = false) {
  if (
    typeof value !== 'string' ||
    value.length > (login ? 16384 : 2048) ||
    !/^https:\/\//i.test(value) ||
    /[\s\\#]/.test(value)
  )
    return
  try {
    const parsed = new URL(value)
    if (parsed.username || parsed.password || !parsed.hostname) return
    // OAuth requires state and challenge parameters. User-entered endpoints
    // must not contain query credentials, fragments, or URL userinfo.
    if (!login && value.includes('?')) return
    for (const key of parsed.searchParams.keys())
      if (/^(?:.*_)?(?:token|secret|password|api_key|code)$/i.test(key)) return
    return parsed.href
  } catch {
    return
  }
}

function registrations(config) {
  return Object.entries(config?.mcp_servers || {})
    .filter(
      ([name, entry]) => identifier(name) && entry && typeof entry === 'object',
    )
    .map(([name, entry]) => ({
      name,
      enabled: entry.enabled !== false,
      canLogin:
        entry.enabled !== false &&
        !entry.command &&
        !!cleanUrl(entry.url) &&
        !entry.bearer_token_env_var &&
        !entry.bearer_token &&
        !entry.http_headers &&
        !entry.env_http_headers,
    }))
}

// Discovery may start local MCP processes. Only an explicit inspection POST
// should attempt it. Never forward tool schemas, server URLs or raw errors.
async function inspect(server, configured) {
  const servers = new Map(configured.map((row) => [row.name, row]))
  let cursor
  for (let page = 0; page < 8; page++) {
    const { data, nextCursor } = await server.call(
      'mcpServerStatus/list',
      {
        detail: 'toolsAndAuthOnly',
        limit: 50,
        cursor,
      },
      30000,
    )
    for (const item of data) {
      if (!identifier(item?.name)) continue
      const settings = servers.get(item.name)
      const tools = Object.keys(item.tools || {})
        .filter(identifier)
        .sort()
      servers.set(item.name, {
        name: item.name,
        enabled:
          settings?.enabled !== false && item.runtimeStatus !== 'disabled',
        canLogin: !!settings?.canLogin,
        tools: tools.slice(0, 200),
        toolCount: tools.length,
        discoveryFailed: !!item.toolsError,
        runtimeStatus: runtime.includes(item.runtimeStatus)
          ? item.runtimeStatus
          : null,
        authStatus: auth.includes(item.authStatus)
          ? item.authStatus
          : 'unknown',
      })
    }
    cursor = nextCursor
    if (!cursor) break
  }
  return reply({
    servers: [...servers.values()],
    inspected: true,
    truncated: !!cursor,
  })
}

async function addServer(server, { config, layers }, name, url) {
  if (
    Object.hasOwn(config.mcp_servers || {}, name) ||
    layers?.some((layer) =>
      Object.hasOwn(layer.config?.mcp_servers || {}, name),
    )
  )
    return reply({ error: '已有同名 MCP 服务，请选择其他名称。' }, 409)
  const user = layers?.find(
    (layer) => layer.name?.type === 'user' && !layer.name.profile,
  )
  if (!user?.version || user.disabledReason)
    return reply({ error: '无法确认用户配置版本，请使用 CLI 添加服务。' }, 409)
  const result = await server.call('config/value/write', {
    keyPath: 'mcp_servers.' + name,
    value: { url },
    mergeStrategy: 'upsert',
    expectedVersion: user.version,
  })
  return reply({ added: true, overridden: result.status === 'okOverridden' })
}

export function createMcp({ timeoutMs = 300000 } = {}) {
  const servers = new Set()
  let flow,
    disposed = false,
    writing = false

  function finish(attempt, status) {
    if (!attempt || attempt !== flow || !attempt.server) return
    clearTimeout(attempt.timer)
    flow = { token: attempt.token, cwd: attempt.cwd, status }
    attempt.server.close()
  }

  async function handle(request, options) {
    if (crossOrigin(request)) return reply({ error: '拒绝跨站请求。' }, 403)
    const token = request.headers.get('x-codex-mcp')
    let body
    if (request.method === 'POST') {
      if (
        request.headers
          .get('content-type')
          ?.split(';')[0]
          .trim()
          .toLowerCase() !== 'application/json'
      )
        return reply({ error: '需要 JSON。' }, 415)
      body = await request.json().catch(() => null)
      if (!['inspect', 'login', 'cancel', 'add'].includes(body?.action))
        return reply({ error: '无效的 MCP 操作。' }, 400)
    } else if (request.method !== 'GET')
      return reply({ error: '仅支持 GET 和 POST。' }, 405)
    if (disposed || request.signal.aborted)
      return reply({ error: 'MCP 请求已中断。' }, 503)
    const { action, name } = body || {}
    if (options.updating?.())
      return reply({ error: '请等待 Codex CLI 升级完成' }, 409)
    if ((!action && token) || action === 'cancel') {
      if (!token || token !== flow?.token || options.cwd !== flow.cwd)
        return reply({ error: '本次授权已失效，请重新发起。' }, 403)
      if (action === 'cancel') finish(flow, 'cancelled')
      return reply({ status: flow.status })
    }
    if (action === 'login' && (flow?.server || !identifier(name)))
      return reply({ error: '请核对服务名称或先完成已有授权。' }, 409)
    if ((action === 'inspect' || action === 'add') && body.confirmed !== true)
      return reply({ error: '请先确认操作。' }, 400)
    const url = action === 'add' && cleanUrl(body.url)
    if (action === 'add') {
      if (
        !url ||
        typeof name !== 'string' ||
        !/^[\w-]{1,64}$/.test(name) ||
        Object.hasOwn(Object.prototype, name) ||
        Object.keys(body).some(
          (key) => !['action', 'name', 'url', 'confirmed'].includes(key),
        )
      )
        return reply(
          {
            error:
              '仅支持字母、数字、下划线和短横线组成的名称，以及不含凭据、查询或片段的 HTTPS 地址。',
          },
          400,
        )
      if (writing)
        return reply({ error: '正在保存 MCP 配置，请稍后重试。' }, 409)
      writing = true
    }

    // Each explicit login owns a dedicated process and opaque polling token.
    // The browser sees the authorization URL only in its original response.
    const attempt =
      action === 'login'
        ? { cwd: options.cwd, token: randomUUID(), status: 'pending' }
        : null
    const early = new Map()
    function onEvent(method, params) {
      if (
        !attempt ||
        method !== 'mcpServer/oauthLogin/completed' ||
        params.name !== name
      )
        return
      // A completion can arrive in the same stdio batch as the response.
      // Older servers omit the login ID from both messages.
      const id = params.loginId ?? null
      const status = params.success === true ? 'success' : 'failed'
      if (!attempt.started) early.set(id, status)
      else if (attempt.loginId === id) finish(attempt, status)
    }
    let server
    const abort = () => server.close()
    try {
      server = openServer({ ...options, onEvent })
      servers.add(server)
      request.signal.addEventListener('abort', abort, { once: true })
      if (attempt) flow = Object.assign(attempt, { server })
      server.closed.then(() => {
        servers.delete(server)
        finish(attempt, 'failed')
      })
      const snapshot = await server.call('config/read', {
        cwd: options.cwd,
        includeLayers: action === 'add',
      })
      if (action === 'add') return await addServer(server, snapshot, name, url)
      const configured = registrations(snapshot.config)
      if (action === 'inspect') return await inspect(server, configured)
      if (!attempt) return reply({ servers: configured })
      if (!configured.some((row) => row.name === name && row.canLogin))
        return reply({ error: '此服务不支持在这里发起 OAuth 登录。' }, 400)
      const result = await server.call('mcpServer/oauth/login', {
        name,
        timeoutSecs: Math.ceil(timeoutMs / 1000),
      })
      const authorizationUrl = cleanUrl(result.authorizationUrl, true)
      if (
        !authorizationUrl ||
        attempt !== flow ||
        disposed ||
        request.signal.aborted
      )
        throw Error()
      attempt.loginId = result.loginId ?? null
      attempt.started = true
      attempt.timer = setTimeout(() => finish(attempt, 'expired'), timeoutMs)
      attempt.timer.unref()
      if (early.has(attempt.loginId))
        finish(attempt, early.get(attempt.loginId))
      return reply(
        attempt === flow
          ? { status: 'pending', authorizationUrl, loginToken: attempt.token }
          : { status: flow.status },
      )
    } catch {
      return reply(
        {
          error:
            action === 'add'
              ? '无法确认保存结果，请刷新配置后重试。'
              : 'MCP 请求失败，请检查 CLI 版本和服务配置。',
        },
        502,
      )
    } finally {
      if (action === 'add') writing = false
      request.signal.removeEventListener('abort', abort)
      if (!attempt?.started) {
        finish(attempt, 'failed')
        server?.close()
      }
    }
  }
  return {
    handle,
    get changing() {
      return !!(flow?.server || writing)
    },
    dispose() {
      disposed = true
      finish(flow, 'cancelled')
      return Promise.all([...servers].map((server) => server.close()))
    },
  }
}
