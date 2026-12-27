const mcpStates = {
  notStarted: '尚未启动',
  starting: '启动中',
  connected: '已连接',
  authenticationRequired: '需要登录',
  failed: '连接失败',
  cancelled: '已取消',
  disabled: '已停用',
}
const mcpAuth = {
  unknown: '认证状态未知',
  unsupported: '不支持登录',
  notLoggedIn: '未登录',
  bearerToken: '令牌认证',
  oAuth: 'OAuth 已登录',
}

async function mcpRequest(project, body, token, signal) {
  const headers = {}
  if (token) headers['X-Codex-MCP'] = token
  if (body) headers['Content-Type'] = 'application/json'
  try {
    const response = await fetch(
      'api/codex/mcp?' + new URLSearchParams({ project }),
      {
        method: body ? 'POST' : 'GET',
        headers,
        signal,
        cache: 'no-store',
        body: body && JSON.stringify(body),
        keepalive: body?.action === 'cancel',
      },
    )
    const result = await response.json()
    if (response.ok) return result
    return {
      error: result.error || tr('MCP 操作失败。'),
      expired: response.status === 403,
    }
  } catch {
    return { error: tr('无法连接到 MCP 管理服务，请稍后重试。') }
  }
}

function McpPanel({ project }) {
  const [inventory, setInventory] = useState(null)
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [login, setLogin] = useState(null)
  const [form, setForm] = useState(null)
  const [search, setSearch] = useState('')
  const active = useRef(null)
  const nonce = useRef('')
  const locked = !!working || !!login

  function finishLogin(status) {
    nonce.current = ''
    setLogin(null)
    if (status === 'success') {
      setError('')
      setFeedback(tr('已登录。点击检测连接以更新工具列表。'))
    } else if (status !== 'cancelled') {
      setError(
        status === 'expired'
          ? tr('授权已过期，请重新登录。')
          : tr('登录未完成，请重新登录。'),
      )
    }
  }
  async function run(body) {
    const controller = active.current
    if (!controller || controller.signal.aborted) return
    setWorking(body?.action || 'read')
    setError('')
    setFeedback('')
    const result = await mcpRequest(
      project,
      body,
      nonce.current,
      controller.signal,
    )
    if (controller.signal.aborted) return
    setWorking('')
    if (result.error) {
      if (result.expired) finishLogin('cancelled')
      return setError(result.error)
    }
    if (result.status === 'pending') {
      nonce.current = result.loginToken
      return setLogin({ ...result, name: body.name })
    }
    if (result.status) return finishLogin(result.status)
    if (result.added) {
      setForm(null)
      await run()
      setFeedback(
        result.overridden
          ? tr('已保存，但当前配置被更高优先级的设置覆盖。')
          : tr('已添加服务，下一轮任务将读取新配置。'),
      )
      return
    }
    setInventory(result)
  }
  useEffect(() => {
    const controller = new AbortController()
    active.current = controller
    run()
    return () => {
      controller.abort()
      if (nonce.current)
        mcpRequest(project, { action: 'cancel' }, nonce.current)
    }
  }, [project])
  useEffect(() => {
    if (!login) return
    const controller = new AbortController()
    let timer
    async function poll() {
      const result = await mcpRequest(
        project,
        null,
        login.loginToken,
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (result.expired) return finishLogin('expired')
      if (result.error) setError(result.error)
      else if (result.status !== 'pending')
        return finishLogin(result.status)
      else setError('')
      timer = setTimeout(poll, 2000)
    }
    timer = setTimeout(poll, 1500)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [login])

  function action(label, onClick, disabled = locked, glyph) {
    return h(
      'button',
      { type: 'button', className: 'cx-action', disabled, onClick },
      glyph && icon(glyph, 15),
      label,
    )
  }
  const field = (key, label, placeholder) =>
    h(
      'label',
      null,
      label,
      h('input', {
        value: form[key],
        placeholder,
        autoComplete: 'off',
        spellCheck: false,
        disabled: locked || form.confirm,
        maxLength: key === 'name' ? 64 : 2048,
        onChange: (e) => setForm({ ...form, [key]: e.target.value }),
      }),
    )
  const match = search.trim().toLowerCase()
  const rows = inventory?.servers.filter((s) =>
    [s.name, ...(s.tools || [])].some((name) =>
      name.toLowerCase().includes(match),
    ),
  )
  return h(
    'section',
    { className: 'cx-mcp' },
    h(
      'style',
      null,
      `
      .dscx .cx-mcp > * { margin-bottom:12px }
      .dscx .cx-mcp .cx-flex { flex-wrap:wrap }
      .dscx .cx-mcp label { display:block; margin-bottom:10px; color:var(--sub) }
      .dscx .cx-mcp input { display:block; margin-top:4px; padding:8px 10px; width:100%; font-size:max(1em,13px); border:1px solid var(--line); border-radius:8px; color:var(--ink) }
      .dscx .cx-mcp input:focus { border-color:var(--accent) }
      .dscx .cx-mcp input:disabled { background:var(--soft) }
      .dscx .cx-mcp .cx-sheet { padding:12px 14px }
      .dscx .cx-mcp .cx-sheet :is(.cx-flex,.cx-button-row) { justify-content:space-between }
      .dscx .cx-mcp details { margin-top:8px }
      .dscx .cx-mcp summary { cursor:pointer; color:var(--accent) }
      .dscx .cx-mcp code { display:inline-block; margin:5px 6px 1px 0; border-radius:6px; padding:2px 6px; font-family:var(--mono); background:var(--soft); max-width:100% }
      .dscx .cx-mcp small { color:var(--sub) }
    `,
    ),
    h(
      'div',
      { className: 'cx-flex' },
      action(tr('刷新配置'), () => run(), locked, 'refresh'),
      action(
        working === 'inspect' ? tr('检测中…') : tr('检测连接'),
        () => run({ action: 'inspect', confirmed: true }),
        locked,
        'plugin',
      ),
      !form &&
        action(
          tr('添加服务'),
          () => setForm({ name: '', url: '' }),
          locked,
          'plus',
        ),
    ),
    h(
      'p',
      { className: 'cx-lead' },
      tr(
        '默认仅读取配置。检测连接会启动已启用的 MCP 服务，包括本机命令，请只在可信项目中使用。',
      ),
    ),
    login &&
      h(
        'section',
        { className: 'cx-sheet' },
        h('strong', null, login.name + tr(' · 等待 OAuth 授权')),
        h(
          'p',
          null,
          tr(
            '请核对授权网站和账号。若回调地址为 localhost，请在运行 DSH 的机器上完成登录。',
          ),
        ),
        h(
          'div',
          { className: 'cx-flex' },
          h(
            'a',
            {
              className: 'cx-primary',
              target: '_blank',
              rel: 'noreferrer noopener',
              href: login.authorizationUrl,
            },
            tr('前往 ') + new URL(login.authorizationUrl).host,
            icon('external', 14),
          ),
          action(
            tr('取消授权'),
            () => run({ action: 'cancel' }),
            !!working,
          ),
        ),
      ),
    form &&
      h(
        'section',
        { className: 'cx-sheet' },
        h('strong', null, tr('添加 Streamable HTTP 服务')),
        h(
          'p',
          null,
          tr(
            '仅填写可信的 HTTPS 地址，勿包含密钥或查询参数。地址会保存到本机 CLI 的用户配置，对共享该配置的项目生效。',
          ),
        ),
        field('name', tr('服务名'), tr('例如 docs')),
        field('url', tr('服务地址'), 'https://example.com/mcp'),
        form.confirm &&
          h(
            'p',
            null,
            tr(
              '请核对服务名和完整地址。确认后将启用此服务，后续任务可访问其工具。',
            ),
          ),
        h(
          'div',
          { className: 'cx-button-row' },
          action(form.confirm ? tr('返回修改') : tr('取消'), () =>
            setForm(form.confirm ? { ...form, confirm: false } : null),
          ),
          action(
            form.confirm ? tr('确认添加并启用') : tr('核对配置'),
            () => {
              if (!form.confirm) return setForm({ ...form, confirm: true })
              run({
                action: 'add',
                confirmed: true,
                name: form.name.trim(),
                url: form.url.trim(),
              })
            },
            locked || !form.name.trim() || !form.url.trim(),
          ),
        ),
      ),
    error &&
      h('div', { className: 'cx-notice cx-error', role: 'alert' }, error),
    feedback &&
      h('div', { className: 'cx-notice', role: 'status' }, feedback),
    !!inventory?.servers.length &&
      h('input', {
        type: 'search',
        value: search,
        placeholder: tr('搜索服务或工具'),
        'aria-label': tr('搜索服务或工具'),
        onChange: (e) => setSearch(e.target.value),
      }),
    inventory?.truncated &&
      h('small', null, tr('服务数量过多，仅展示部分检测结果。')),
    rows &&
      !rows.length &&
      h(
        'div',
        { className: 'cx-empty' },
        match ? tr('没有匹配的结果') : tr('未找到 MCP 服务。'),
      ),
    rows?.map((s) =>
      h(
        'section',
        { key: s.name, className: 'cx-sheet' },
        h(
          'div',
          { className: 'cx-flex' },
          h(
            'div',
            null,
            h('strong', null, s.name),
            h(
              'small',
              null,
              !s.enabled
                ? tr('已停用')
                : !s.authStatus
                  ? tr('已启用 · 尚未检测')
                  : [
                      tr(mcpStates[s.runtimeStatus]) ||
                        tr('未报告运行状态'),
                      tr(mcpAuth[s.authStatus]),
                    ].join(' · '),
            ),
          ),
          s.enabled &&
            s.canLogin &&
            !['unsupported', 'bearerToken'].includes(s.authStatus) &&
            action(
              s.authStatus === 'oAuth' ? tr('重新登录') : tr('OAuth 登录'),
              () => run({ action: 'login', name: s.name }),
            ),
        ),
        s.discoveryFailed && h('small', null, tr('无法获取工具列表。')),
        s.enabled &&
          s.tools &&
          !s.discoveryFailed &&
          (s.tools.length
            ? h(
                'details',
                null,
                h('summary', null, s.toolCount + tr(' 个工具')),
                s.tools.map((name) => h('code', { key: name }, name)),
                s.tools.length < s.toolCount &&
                  h('small', null, tr('仅显示前 200 个工具。')),
              )
            : h('small', null, tr('未发现工具。'))),
      ),
    ),
  )
}
