// Keep the per-attempt key in this module only. It is never a CLI credential.
let loginToken = ''
async function accountRequest(action, token, opts = {}, secret) {
  const response = await fetch('api/codex/account', {
    ...opts,
    cache: 'no-store',
    method: action ? 'POST' : 'GET',
    headers: {
      ...(action ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { 'X-Codex-Login': token } : {}),
    },
    body: action
      ? JSON.stringify(
          action === 'logout'
            ? { action, confirmed: true }
            : { action, secret },
        )
      : undefined,
  })
  const info = await response.json().catch(() => null)
  if (!response.ok || !info?.status)
    throw Error(
      info?.error || tr('无法连接账号服务。请检查 DSH 插件是否已更新。'),
    )
  return info
}
function useAccount(visible, refresh) {
  const [state, set] = useState({})
  const [working, setWorking] = useState('')
  const [failure, fail] = useState('')
  const loading = useRef(false)
  const latestRefresh = useRef(refresh)
  latestRefresh.current = refresh
  async function check(action = '', quiet = false, secret) {
    if (loading.current) return
    loading.current = true
    if (!quiet) setWorking(action || 'read')
    try {
      const result = await accountRequest(action, loginToken, {}, secret)
      loginToken = result.status === 'pending' ? result.loginToken : ''
      set(result)
      fail('')
      if (result.status === 'success' || action === 'logout')
        latestRefresh.current()
    } catch (e) {
      fail(e.message)
    } finally {
      loading.current = false
      setWorking('')
    }
  }
  useEffect(() => {
    if (visible || loginToken) check()
  }, [visible])
  useEffect(() => {
    if (state.status !== 'pending' && !loginToken) return
    const tick = setInterval(() => check('', true), 2000)
    function cancel() {
      if (loginToken)
        accountRequest('cancel', loginToken, { keepalive: true }).catch(
          () => {},
        )
    }
    window.addEventListener('pagehide', cancel)
    return () => {
      clearInterval(tick)
      window.removeEventListener('pagehide', cancel)
    }
  }, [state.status, !!loginToken])
  return { state, working, check, failure }
}
function accountLabel(account) {
  if (!account.status) return tr('尚未读取登录状态')
  if (!account.authenticated)
    return account.requiresOpenaiAuth ? tr('未登录') : tr('当前提供方无需登录')
  const method =
    {
      chatgpt: 'ChatGPT',
      apiKey: tr('API 密钥'),
      amazonBedrock: 'Amazon Bedrock',
      gcp: 'Google Cloud',
    }[account.method] || 'Codex'
  return (
    method +
    (account.plan
      ? ' · ' + account.plan[0].toUpperCase() + account.plan.slice(1)
      : '')
  )
}
function LoginPage({ account, back, logout, busy }) {
  const { state, working, check, failure } = account
  const [confirm, ask] = useState(logout)
  const [method, choose] = useState('start')
  const [secret, setSecret] = useState('')
  const methods = [
    ['start', tr('设备码登录')],
    ['browser', tr('浏览器登录')],
    ['apiKey', 'OpenAI API Key'],
    ['accessToken', 'Codex Access Token'],
  ]
  const label = methods.find(([id]) => id === method)[1]
  const waiting = state.status === 'pending'
  const [now, clock] = useState(Date.now)
  useEffect(() => {
    if (!waiting) return
    clock(Date.now())
    const timer = setInterval(() => clock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [waiting, state.expiresAt])
  const left = Math.max(0, Math.ceil((state.expiresAt - now) / 1000))
  const valid = waiting && left > 0
  const verified = state.status === 'success' && state.authenticated
  const browser = waiting ? !state.userCode : method === 'browser'
  return h(
    Fragment,
    null,
    h(
      'p',
      { className: 'cx-lead' },
      tr(
        '登录本机 Codex CLI。此操作会影响同一系统账号下使用该 CLI 的其他项目。',
      ),
    ),
    h(
      'section',
      { className: 'cx-sheet cx-account' },
      h(
        'div',
        { className: 'cx-flex cx-id' },
        h('div', { className: 'cx-avatar' }, icon('person', 21)),
        h(
          'div',
          null,
          h(
            'strong',
            null,
            working === 'read' ? tr('正在检查登录状态…') : accountLabel(state),
          ),
          h(
            'small',
            null,
            verified
              ? tr('已登录，模型列表已刷新')
              : state.authenticated
                ? tr('本机已登录')
                : tr('本机 Codex CLI'),
          ),
        ),
        h(
          'button',
          {
            'aria-label': tr('刷新登录状态'),
            title: tr('刷新登录状态'),
            disabled: !!working,
            onClick: () => check(),
          },
          icon('refresh', 16),
        ),
      ),
      h(
        'div',
        { className: 'cx-device' },
        h(
          'h2',
          null,
          verified
            ? tr('登录成功')
            : waiting
              ? browser
                ? tr('浏览器登录')
                : tr('设备码登录')
              : tr('登录方式'),
        ),
        !waiting &&
          !verified &&
          h(
            'div',
            { className: 'cx-pref-line cx-login-picker' },
            pick(tr('登录方式'), method, methods, (value) => {
              setSecret('')
              choose(value)
            }),
          ),

        verified
          ? h(
              'button',
              { className: 'cx-primary', onClick: back },
              tr('返回 Codex'),
              icon('right', 14),
            )
          : valid
            ? h(
                Fragment,
                null,
                h(
                  'p',
                  null,
                  browser
                    ? tr(
                        '请核对授权网站和账号。若回调地址为 localhost，请在运行 DSH 的机器上完成登录。',
                      )
                    : tr(
                        '在浏览器中打开验证页，登录 ChatGPT 并输入下方设备码。',
                      ),
                ),
                !browser &&
                  h(
                    'div',
                    { className: 'cx-code-ticket' },
                    h('code', null, state.userCode),
                    h(Copy, { text: state.userCode }),
                  ),
                h(
                  'div',
                  { className: 'cx-auth-progress', role: 'status' },
                  tr('等待授权 · 剩余 ') +
                    Math.floor(left / 60) +
                    ':' +
                    String(left % 60).padStart(2, '0'),
                ),
                h(
                  'a',
                  {
                    className: 'cx-primary',
                    href: state.verificationUrl,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                    referrerPolicy: 'no-referrer',
                  },
                  tr('打开 OpenAI 验证页'),
                  icon('external', 15),
                ),
                h(
                  'button',
                  {
                    className: 'cx-action',
                    disabled: !!working,
                    onClick: () => check('cancel'),
                  },
                  working === 'cancel' ? tr('正在取消…') : tr('取消登录'),
                ),
                !browser &&
                  h(
                    'small',
                    null,
                    tr(
                      '设备码仅供本人使用，请勿转发。此页面会自动更新登录状态。',
                    ),
                  ),
              )
            : method !== 'start'
              ? h(
                  'div',
                  { className: 'cx-api' },
                  browser
                    ? h(
                        'small',
                        null,
                        tr(
                          '请核对授权网站和账号。若回调地址为 localhost，请在运行 DSH 的机器上完成登录。',
                        ),
                      )
                    : h(SearchInput, {
                        'aria-label': label,
                        type: 'password',
                        value: secret,
                        autoComplete: 'new-password',
                        placeholder: label,
                        disabled: !!working,
                        onChange: (e) => setSecret(e.target.value),
                      }),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'cx-primary',
                      disabled:
                        !!working || waiting || (!browser && !secret.trim()),
                      onClick: () => {
                        check(
                          method,
                          false,
                          browser ? undefined : secret.trim(),
                        )
                        setSecret('')
                      },
                    },
                    working
                      ? tr('正在读取…')
                      : browser
                        ? tr('获取登录链接')
                        : tr('登录'),
                  ),
                )
              : h(
                  Fragment,
                  null,
                  h(
                    'p',
                    null,
                    state.authenticated
                      ? tr('需要切换账号时，可重新获取设备码并在浏览器中授权。')
                      : tr('获取一次性设备码，在浏览器中完成 ChatGPT 授权。'),
                  ),
                  h(
                    'button',
                    {
                      className: 'cx-primary',
                      disabled: !!working || waiting,
                      onClick: () => check('start'),
                    },
                    icon('key', 16),
                    working === 'start'
                      ? tr('正在获取设备码…')
                      : waiting
                        ? tr('设备码已过期')
                        : state.authenticated
                          ? tr('使用设备码重新登录')
                          : tr('获取设备码'),
                  ),
                  h(
                    'small',
                    null,
                    tr(
                      '如无法授权，请检查 ChatGPT 安全设置或工作区是否允许设备码登录。',
                    ),
                  ),
                ),
        (failure || state.error) &&
          h(
            'p',
            { className: 'cx-error', role: 'alert' },
            failure || state.error,
          ),
        state.status === 'cancelled' &&
          h('small', { role: 'status' }, tr('已取消本次登录。')),
      ),
    ),
    state.authenticated &&
      !waiting &&
      h(
        'div',
        { className: 'cx-logout' },
        confirm
          ? h(
              Fragment,
              null,
              h(
                'p',
                null,
                tr(
                  '退出后，本机使用此账号的 Codex 会话可能需要重新登录。确认退出本机 CLI 吗？',
                ),
              ),
              h(
                'button',
                { className: 'cx-action', onClick: () => ask(false) },
                tr('取消'),
              ),
              h(
                'button',
                {
                  className: 'cx-action cx-danger',
                  disabled: !!working || busy,
                  onClick: () => {
                    ask(false)
                    check('logout')
                  },
                },
                busy ? tr('请等待当前任务结束') : tr('确认退出登录'),
              ),
            )
          : h(
              'button',
              {
                className: 'cx-action',
                disabled: !!working,
                onClick: () => ask(true),
              },
              tr('退出登录'),
            ),
      ),
  )
}

function ApiSettings({ changed, compact = false }) {
  const [enabled, setEnabled] = useState(false)
  const [saved, setSaved] = useState('')
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [pending, setPending] = useState(true)
  const [failure, fail] = useState('')
  async function update(action) {
    if (
      action === 'clear' &&
      !(await confirmAction(tr('删除独立 API 密钥并恢复 CLI 配置？')))
    )
      return
    setPending(true)
    fail('')
    try {
      const response = await fetch('api/codex/provider', {
        cache: 'no-store',
        ...(action && {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            action === 'switch'
              ? { action, enabled: !enabled }
              : action === 'clear'
                ? { action }
                : {
                    action,
                    baseUrl: url.trim(),
                    apiKey: key.trim(),
                  },
          ),
        }),
      })
      const data = await response.json()
      if (!response.ok || typeof data.baseUrl !== 'string') {
        fail(
          response.status === 409
            ? tr('请等待任务结束后再切换 API')
            : tr('请检查 API 地址、密钥和 /v1/models') +
                (data.error?.match(/ \(HTTP \d+\)$/)?.[0] || ''),
        )
        return
      }
      setSaved(data.baseUrl)
      setEnabled(data.enabled)
      if (action !== 'switch') {
        setUrl(data.baseUrl)
        setKey('')
      }
      if (action) changed(data.enabled ? data.baseUrl : '')
    } catch {
      fail(tr('请检查 API 地址、密钥和 /v1/models'))
    } finally {
      setPending(false)
    }
  }
  useEffect(() => {
    update()
  }, [])
  const button = (label, action, disabled) => {
    const props = {
      type: 'button',
      disabled: pending || disabled,
      onClick: () => update(action),
    }
    return ui.Button
      ? atom(
          ui.Button,
          { ...props, variant: action === 'save' ? 'primary' : undefined },
          label,
        )
      : h(
          'button',
          {
            ...props,
            className: action === 'save' ? 'cx-primary' : 'cx-action',
          },
          label,
        )
  }
  const error =
    failure && h('small', { role: 'alert', className: 'cx-error' }, failure)
  const control =
    saved &&
    line(
      tr('使用独立 API'),
      toggle(tr('使用独立 API'), enabled, () => update('switch'), pending),
      pending ? tr('正在读取…') : enabled ? saved : tr('跟随 CLI'),
    )
  if (compact)
    return saved
      ? h('div', { className: 'cx-api-switch' }, control, error)
      : null
  return prefGroup(
    tr('独立 API'),
    h(
      'div',
      { className: 'cx-api' },
      control ||
        h(
          'strong',
          { role: 'status' },
          pending ? tr('正在读取…') : tr('跟随 CLI'),
        ),
      h(
        'small',
        null,
        tr(
          '适用于所有项目。继续会话会将历史发送至此 API。需支持 /v1/responses。',
        ),
      ),
      h(
        'label',
        null,
        tr('API 地址'),
        h(SearchInput, {
          'aria-label': tr('API 地址'),
          value: url,
          disabled: pending,
          placeholder: 'https://api.example.com/v1',
          autoComplete: 'off',
          onChange: (e) => setUrl(e.target.value),
        }),
      ),
      h(
        'label',
        null,
        tr('API 密钥'),
        h(SearchInput, {
          'aria-label': tr('API 密钥'),
          type: 'password',
          value: key,
          disabled: pending,
          placeholder: saved ? tr('密钥已保存，仅更换时填写') : undefined,
          autoComplete: 'new-password',
          onChange: (e) => setKey(e.target.value),
        }),
      ),
      error,
      h(
        'div',
        { className: 'cx-flex', style: { flexWrap: 'wrap' } },
        button(tr('获取模型并启用'), 'save', !url.trim() || !key.trim()),
        saved && button(tr('删除并恢复 CLI'), 'clear'),
      ),
    ),
  )
}
