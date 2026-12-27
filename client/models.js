function useModelCatalog(project, api) {
  const [state, setState] = useState(null)
  const pending = useRef(null)
  async function load(refresh) {
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    setState(null)
    try {
      const params = new URLSearchParams({ project })
      if (refresh) params.set('refresh', '1')
      const response = await fetch('api/codex/models?' + params, {
        signal: request.signal,
        cache: 'no-store',
      })
      const catalog = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(catalog?.models))
        throw Error(
          catalog?.error ||
            tr('无法获取模型列表，请刷新重试或手动输入模型 ID。'),
        )
      if (!request.signal.aborted) setState({ project, api, catalog })
    } catch (error) {
      if (!request.signal.aborted)
        setState({
          project,
          api,
          catalog: {
            models: [],
            error: api ? tr('请检查 API 地址、密钥和 /v1/models') : error.message,
          },
        })
    }
  }
  useEffect(() => {
    if (project) load(false)
    return () => pending.current?.abort()
  }, [project, api])
  const catalog = !project
    ? { models: [], error: tr('请先选择项目。') }
    : state?.project === project && state.api === api
      ? state.catalog
      : null
  return [catalog, () => load(true)]
}
function modelDetails(catalog, model) {
  const id = model || catalog?.configuredModel
  return catalog?.models.find((m) => (id ? m.id === id : m.isDefault))
}
function effortLabel(value) {
  if (!value) return tr('默认')
  if (/^max$/i.test(value)) return 'Max'
  if (/^ultra$/i.test(value)) return 'Ultra'
  const levels = {
    none: '关闭思考',
    minimal: '最低',
    low: '低',
    medium: '中',
    high: '高',
    xhigh: '极高',
    persistent: '持续思考',
    default: '默认',
  }
  return Object.hasOwn(levels, value) ? tr(levels[value]) : value
}
function displayModel(name) {
  return name.replace(/^(GPT-[\d.]+)-/, '$1 ')
}
function modelSettings(catalog, model, effort) {
  const details = modelDetails(catalog, model)
  const name = displayModel(
    details?.displayName ||
      model ||
      catalog?.configuredModel ||
      tr('默认模型'),
  )
  const choices =
    details?.supportedReasoningEfforts?.map((o) => o.reasoningEffort) || []
  const configured = catalog?.configuredEffort
  const fallback =
    (!choices.length || choices.includes(configured) ? configured : '') ||
    details?.defaultReasoningEffort
  const active = effort || fallback
  return { name, choices, active, strength: effortLabel(active), details }
}

function Settings({ settings, catalog, busy, adjust, choose, changeProvider }) {
  const { name, choices, active, strength } = settings
  const steps = choices.filter((value) => value !== 'persistent')
  const persistent = active === 'persistent'
  const index = persistent
    ? steps.length - 1
    : Math.max(0, steps.indexOf(active))
  const previous = useRef()
  const setLevel = (effort) => {
    if (effort === 'persistent') previous.current = active
    adjust({ effort })
  }
  return h(
    Fragment,
    null,
    h(
      'div',
      { className: 'cx-settings-head' },
      h(
        'div',
        null,
        h(
          'span',
          { className: 'cx-strength cx-crop', 'aria-live': 'polite' },
          strength,
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'cx-choose',
            'aria-label': tr('选择模型'),
            title: name + ' · ' + tr('选择模型'),
            onClick: choose,
          },
          h('span', { className: 'cx-crop' }, name),
          icon('right', 14),
        ),
      ),
      h(
        'button',
        {
          type: 'button',
          title: catalog?.api ? tr('恢复默认设置') : tr('恢复 CLI 默认模型和强度'),
          'aria-label': tr('恢复默认设置'),
          onClick: () => adjust({ model: '', effort: '' }),
        },
        icon('reset', 19),
      ),
    ),
    choices.length
      ? h(
          'div',
          { className: 'cx-flex cx-scale' },
          steps.length > 0 &&
            h(
              'div',
              {
                className: 'cx-track',
                style: { '--value': index / Math.max(1, steps.length - 1) },
              },
              h(
                'div',
                { className: 'cx-flex cx-ticks', 'aria-hidden': true },
                steps.map((value, i) =>
                  h('i', { key: value, 'data-filled': i <= index }),
                ),
              ),
              h('input', {
                type: 'range',
                min: 0,
                max: steps.length - 1,
                step: 1,
                value: index,
                disabled: steps.length === 1,
                'aria-label': tr('思考强度'),
                'aria-valuetext': strength,
                title: tr('思考强度') + ' · ' + strength,
                onChange: (e) => setLevel(steps[e.target.value]),
              }),
            ),
          choices.includes('persistent') &&
            h(
              'button',
              {
                type: 'button',
                'aria-pressed': persistent,
                'aria-label': tr('持续思考'),
                title: tr('持续思考模式'),
                onClick: () =>
                  setLevel(
                    persistent
                      ? previous.current || steps.at(-1) || ''
                      : 'persistent',
                  ),
              },
              icon('infinity', 21),
            ),
        )
      : h(
          'small',
          { role: 'status' },
          !catalog
            ? tr('正在读取模型能力…')
            : tr('CLI 未提供可选强度。点击模型名称可更换模型。'),
        ),
    h(ApiSettings, { compact: true, changed: changeProvider }),
    busy && h('small', null, tr('本轮正在执行，调整将从下一条消息生效。')),
  )
}

function tokens(value) {
  if (!Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  return value < 1000 ? '<1K' : Math.round(value / 1000) + 'K'
}
function estimateWindow(catalog, details) {
  const requested =
    catalog?.configuredContextWindow || details?.contextWindow
  if (!requested) return
  const raw = Math.min(requested, details?.maxContextWindow || Infinity)
  return Math.floor(
    (raw * (details?.effectiveContextWindowPercent || 100)) / 100,
  )
}
function contextInfo(usage, catalog, settings) {
  const estimate = estimateWindow(catalog, settings.details)
  const used = usage?.used
  // Never combine a previous turn's measurement with a newly selected window.
  const limit = usage?.window || (!Number.isFinite(used) && estimate)
  const measured = Number.isFinite(used) && !!limit
  const percent = measured
    ? Math.min(100, Math.round((used / limit) * 100))
    : null
  const count = tokens(used) + (limit ? ' / ' + tokens(limit) : '')
  const title = measured
    ? tr('上下文已用 ') + percent + '% · ' + count
    : limit
      ? tr('预计上下文窗口 · ') + tokens(limit)
      : tr('上下文用量')
  return { limit, used, percent, count, title, estimate }
}
function ContextRing({ percent }) {
  return h(
    'svg',
    {
      width: 19,
      height: 19,
      viewBox: '0 0 20 20',
      fill: 'none',
      strokeWidth: 3,
      'aria-hidden': true,
    },
    h('circle', {
      cx: 10,
      cy: 10,
      r: 7.5,
      stroke: 'currentColor',
      opacity: percent == null ? 0.35 : 0.18,
    }),
    percent == null
      ? h('path', {
          d: 'M10 2.5a7.5 7.5 0 0 1 7.5 7.5',
          stroke: 'currentColor',
          strokeLinecap: 'round',
        })
      : h('circle', {
          cx: 10,
          cy: 10,
          r: 7.5,
          pathLength: 100,
          stroke: percent >= 90 ? 'var(--amber)' : 'currentColor',
          strokeDasharray: percent + ' 100',
          transform: 'rotate(-90 10 10)',
        }),
  )
}
function ContextStats({ info, usage, nextModel }) {
  const { limit, percent, used, count, estimate } = info
  const recent = usage?.last
  const rows = [
    [tr('输入'), 'inputTokens'],
    [tr('其中缓存命中'), 'cachedInputTokens'],
    [tr('其中缓存写入'), 'cacheWriteInputTokens'],
    [tr('输出'), 'outputTokens'],
    [tr('其中推理'), 'reasoningOutputTokens'],
    [tr('合计'), 'totalTokens'],
  ].filter(
    ([, field]) => recent?.[field] != null || usage?.total?.[field] != null,
  )
  return h(
    Fragment,
    null,
    h(
      'div',
      { className: 'cx-flex cx-stats-head' },
      h('strong', null, tr('上下文窗口')),
      percent != null && h('span', null, tr('已用 ') + percent + '%'),
    ),
    percent != null &&
      h(
        'div',
        { className: 'cx-progress' },
        h('div', {
          style: {
            width: percent + '%',
            background: percent >= 90 ? 'var(--amber)' : undefined,
          },
        }),
      ),
    h(
      'div',
      { className: 'cx-capacity' },
      Number.isFinite(used)
        ? count
        : limit
          ? (usage?.window ? tr('上限 ') : tr('预计上限 ')) + tokens(limit)
          : tr('CLI 暂未提供窗口长度'),
    ),
    usage?.total && !recent
      ? h('small', null, tr('兼容模式仅提供会话累计用量。'))
      : !Number.isFinite(used) &&
          h('small', null, tr('收到 Codex CLI 的用量数据后显示实际占用。')),
    usage?.model &&
      h(
        'small',
        null,
        usage.model +
          (percent != null
            ? tr(' · 剩余 ') + tokens(Math.max(0, limit - used))
            : ''),
      ),
    rows.length > 0 &&
      h(
        'table',
        { className: 'cx-counts' },
        h(
          'thead',
          null,
          h(
            'tr',
            null,
            h('th', null, tr('令牌数')),
            recent && h('th', null, tr('最近请求')),
            usage.total && h('th', null, tr('会话累计')),
          ),
        ),
        h(
          'tbody',
          null,
          recent?.inputTokens || usage.total?.inputTokens
            ? h(
                'tr',
                null,
                h('td', null, tr('缓存命中率')),
                recent && h('td', null, cacheRatio(recent)),
                usage.total && h('td', null, cacheRatio(usage.total)),
              )
            : null,
          rows.map(([label, key]) =>
            h(
              'tr',
              { key },
              h('td', null, label),
              recent && h('td', null, tokens(recent[key])),
              usage.total && h('td', null, tokens(usage.total[key])),
            ),
          ),
        ),
      ),
    usage &&
      nextModel &&
      nextModel !== usage.model &&
      usage.model &&
      h(
        'small',
        null,
        tr('下一条使用 ') +
          nextModel +
          (estimate
            ? tr('，预计窗口 ') + tokens(estimate) + tr('。')
            : tr('。')),
      ),
  )
}

function modelOption(title, hint, checked, click, key, tooltip) {
  if (!ui.MenuItemButton)
    return option(null, title, hint, checked, click, key, null, tooltip)
  return h(
    'div',
    { key, 'data-cx-ui': '', title: tooltip },
    h(
      ui.MenuItemButton,
      { onSelect: click, current: checked },
      h(
        'span',
        { className: 'cx-flex' },
        title,
        hint && h('small', null, hint),
        checked && icon('check', 15),
      ),
    ),
  )
}
function ModelOptions({
  project,
  model,
  sessions,
  back,
  change,
  catalog,
  refresh,
}) {
  const [custom, setCustom] = useState(model)
  const [manual, setManual] = useState(false)
  const [query, setQuery] = useState('')
  const models = catalog?.models || []
  const recent = [...new Set([model, ...sessions.map((s) => s.model)])]
    .filter((id) => id && !models.some((m) => m.id === id))
    .slice(0, 3)
  const term = query.trim().toLowerCase()
  const matches = (id, name = '') =>
    (id + ' ' + name).toLowerCase().includes(term)
  const choices = models.filter((m) =>
    matches(m.id, displayModel(m.displayName || m.id)),
  )
  const others = recent.filter((id) => matches(id))
  let status
  if (!catalog) status = tr('正在获取模型列表…')
  else if (catalog.error) status = catalog.error
  else if (!models.length)
    status = tr('CLI 未返回可用模型，可手动输入模型 ID。')
  else if (!choices.length && !others.length) status = tr('没有匹配的模型')
  return h(
    Fragment,
    null,
    h(
      'div',
      { className: 'cx-flex cx-search' },
      h(
        'button',
        {
          type: 'button',
          'aria-label': tr('返回思考强度'),
          title: tr('返回思考强度'),
          onClick: back,
        },
        icon('left'),
      ),
      h(SearchInput, {
        'aria-label': tr('搜索模型'),
        placeholder: tr('选择模型'),
        title: tr('搜索模型名称或 ID'),
        value: query,
        onChange: (e) => setQuery(e.target.value),
      }),
      h(
        'button',
        {
          type: 'button',
          disabled: !catalog || !project,
          title: tr('刷新模型列表'),
          'aria-label': tr('刷新模型列表'),
          onClick: refresh,
        },
        icon('refresh', 15),
      ),
      h(
        'button',
        {
          type: 'button',
          title: tr('手动输入模型 ID'),
          'aria-label': tr('手动输入模型 ID'),
          'aria-expanded': manual,
          onClick: () => setManual(!manual),
        },
        icon('plus', 16),
      ),
    ),
    h(
      'div',
      {
        className: 'cx-model-list',
        role: ui.MenuItemButton ? 'menu' : undefined,
      },
      !term &&
        modelOption(
          tr('默认'),
          catalog?.api ? catalog.configuredModel : tr('推荐模型集'),
          !model,
          () => change({ model: '' }),
          '',
          catalog?.configuredModel
            ? (catalog.api ? 'API · ' : tr('CLI 配置 · ')) + catalog.configuredModel
            : tr('沿用 Codex CLI 配置'),
        ),
      status &&
        h(
          'div',
          {
            role: 'status',
            className: 'cx-empty' + (catalog?.error ? ' cx-error' : ''),
          },
          status,
        ),
      choices.map((entry) => {
        const { id, displayName, description } = entry
        const limit = estimateWindow(catalog, entry)
        return modelOption(
          displayModel(displayName || id),
          '',
          model === id,
          () => change({ model: id }),
          id,
          [id, limit && tr('预计 ') + tokens(limit), description]
            .filter(Boolean)
            .join('\n'),
        )
      }),
      others.map((id) =>
        modelOption(
          id,
          '',
          model === id,
          () => change({ model: id }),
          id,
          tr('最近使用 · ') + id,
        ),
      ),
    ),
    (manual || (catalog && !models.length)) &&
      h(
        'form',
        {
          className: 'cx-flex cx-custom',
          onSubmit: (e) => {
            e.preventDefault()
            change({ model: custom.trim() })
          },
        },
        h('input', {
          autoFocus: manual,
          'aria-label': tr('模型 ID'),
          placeholder: tr('输入模型 ID'),
          value: custom,
          onChange: (e) => setCustom(e.target.value),
          maxLength: 128,
          required: true,
          pattern: modelPattern,
          title: tr('请填写 CLI 支持的模型 ID'),
        }),
        h('button', { type: 'submit' }, tr('使用')),
      ),
  )
}
function projectLabel(path, projects) {
  if (!path) return ''
  const parts = path.split(/[\\/]/)
  for (let n = 1; n < parts.length; n++) {
    const suffix = parts.slice(-n).join('/')
    if (
      !projects.some(
        (p) =>
          p !== path && p.split(/[\\/]/).slice(-n).join('/') === suffix,
      )
    )
      return suffix
  }
  return path
}

function accessLabel(write) {
  return write === 'full'
    ? tr('完全访问')
    : write
      ? tr('项目可写')
      : tr('只读')
}
function AccessMenu({
  write,
  change,
  available,
  currentWrite,
  approvals,
  legacy,
}) {
  const [confirming, confirm] = useState(false)
  return h(
    'div',
    { className: 'cx-access-menu' },
    currentWrite !== undefined &&
      h(
        'p',
        null,
        tr('本轮仍为「') +
          accessLabel(currentWrite) +
          tr('」，更改从下一轮生效。'),
      ),
    confirming
      ? h(
          Fragment,
          null,
          h(
            'p',
            { className: 'cx-risk' },
            tr('允许 Codex 完全访问这台机器？'),
          ),
          h(
            'p',
            null,
            available
              ? tr(
                  '下一轮起将关闭 CLI 沙箱，可修改项目外文件、访问网络并执行命令，无需逐次确认。仅在可信环境中启用。',
                )
              : tr('请重启 DSH 以加载支持完全访问的插件后端。'),
          ),
          h(
            'div',
            { className: 'cx-flex cx-button-row' },
            h('button', { onClick: () => confirm(false) }, tr('取消')),
            available &&
              h(
                'button',
                {
                  className: 'cx-risk',
                  onClick: () => change({ write: 'full' }),
                },
                tr('启用完全访问'),
              ),
          ),
        )
      : h(
          Fragment,
          null,
          !legacy &&
            write !== 'full' &&
            option(
              'autoReview',
              tr('按需审批'),
              tr('越界操作先询问 · 下一轮生效'),
              !!approvals,
              () => change({ approvals: !approvals }),
            ),
          option(
            'readOnly',
            tr('只读'),
            tr('查看文件和运行只读命令'),
            !write,
            () => change({ write: false }),
          ),
          option(
            'workspaceWrite',
            tr('允许修改项目'),
            tr('可编辑项目文件并运行命令'),
            write === true,
            () => change({ write: true }),
          ),
          option(
            'unlock',
            tr('完全访问'),
            tr('关闭沙箱，允许访问项目外文件和网络'),
            write === 'full',
            async () => {
              if (!available || !ui.RiskConfirmation) return confirm(true)
              if (
                await confirmAction(
                  tr(
                    '下一轮起将关闭 CLI 沙箱，可修改项目外文件、访问网络并执行命令，无需逐次确认。仅在可信环境中启用。',
                  ),
                  true,
                )
              )
                change({ write: 'full' })
            },
          ),
        ),
  )
}
const macKeys = /Mac|iPhone|iPad/.test(navigator.platform)
