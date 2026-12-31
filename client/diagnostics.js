function useClock(active) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    tick(Date.now())
    const clock = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(clock)
  }, [active])
  return active ? now : Date.now()
}
function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return Math.floor(ms) + ' ms'
  if (ms < 60000) return +(ms / 1000).toFixed(1) + tr(' 秒')
  const s = Math.floor(ms / 1000)
  return [
    s >= 86400 && Math.floor(s / 86400) + tr(' 天'),
    s >= 3600 && (Math.floor(s / 3600) % 24) + tr(' 小时'),
    (Math.floor(s / 60) % 60) + tr(' 分'),
    s < 3600 && (s % 60) + tr(' 秒'),
  ]
    .filter(Boolean)
    .join(' ')
}
function cacheRatio(usage) {
  if (
    !usage?.inputTokens ||
    !Number.isFinite(usage.cachedInputTokens) ||
    usage.cachedInputTokens > usage.inputTokens
  )
    return '—'
  return (
    +((100 * usage.cachedInputTokens) / usage.inputTokens).toFixed(1) + '%'
  )
}
function quotaRows(windows, now) {
  return (windows || []).map(
    ({ usedPercent, minutes, resetsAt }, index) => {
      const name =
        minutes === 10080
          ? tr('每周')
          : minutes === 300
            ? tr('5 小时')
            : !minutes
              ? tr('窗口 ') + (index + 1)
              : minutes % 1440 === 0
                ? minutes / 1440 + tr(' 天')
                : minutes % 60 === 0
                  ? minutes / 60 + tr(' 小时')
                  : minutes + tr(' 分钟')
      const remaining = +(100 - usedPercent).toFixed(1)
      const reset = resetsAt ? resetsAt * 1000 : null
      const expired = reset != null && reset <= now
      return {
        name,
        remaining,
        low: !expired && remaining <= 10,
        reset,
        expired,
        when: expired
          ? tr('等待刷新')
          : reset
            ? duration(Math.ceil((reset - now) / 1000) * 1000) +
              tr('后重置')
            : tr('未提供重置时间'),
      }
    },
  )
}
function useQuota(project, accountKey, enabled) {
  const [state, setState] = useState(null)
  const [counter, refresh] = useState(0)
  const key = JSON.stringify([
    project,
    accountKey.status,
    accountKey.authenticated,
    accountKey.method,
    accountKey.plan,
  ])
  useEffect(() => {
    if (!project || !enabled) return
    let timer,
      busy = false,
      checked = 0
    const controller = new AbortController()
    const check = async () => {
      if (document.hidden || busy || controller.signal.aborted) return
      clearTimeout(timer)
      busy = true
      let windows = []
      try {
        const data = await fetch(
          'api/codex/limits?' + new URLSearchParams({ project }),
          { signal: controller.signal, cache: 'no-store' },
        ).then((r) => r.json())
        windows = data.windows || []
      } catch {}
      if (controller.signal.aborted) return
      busy = false
      checked = Date.now()
      setState({ key, windows })
      const next = windows
        .map((w) => w.resetsAt * 1000 - checked + 1100)
        .filter((delay) => delay > 0)
      timer = setTimeout(
        () => {
          timer = null
          check()
        },
        Math.min(300000, ...next),
      )
    }
    const visible = () => {
      if (!timer || Date.now() - checked > 30000) check()
    }
    check()
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearTimeout(timer)
      controller.abort()
      document.removeEventListener('visibilitychange', visible)
    }
  }, [key, enabled, counter])
  return {
    windows: state?.key === key ? state.windows : null,
    refresh: () => refresh((n) => n + 1),
  }
}
function RateLimits({ quota, compact }) {
  const { windows, refresh } = quota
  const now = useClock(!!windows?.length)
  if (compact && !windows?.length) return null
  return h(
    'section',
    { className: 'cx-quota' + (compact ? ' cx-quota-mini' : '') },
    h(
      'div',
      { className: 'cx-flex' },
      h('strong', null, tr('账号额度')),
      h(
        'button',
        {
          type: 'button',
          title: tr('刷新额度'),
          'aria-label': tr('刷新额度'),
          onClick: refresh,
        },
        icon('refresh', 14),
      ),
    ),
    windows?.length
      ? quotaRows(windows, now).map(
          ({ name, remaining, low, reset, when, expired }, i) =>
            h(
              'div',
              { key: i, className: low ? 'cx-low' : '' },
              h(
                'div',
                { className: 'cx-flex' },
                name,
                h(
                  'strong',
                  null,
                  expired
                    ? tr('已到重置时间')
                    : tr('剩余 ') + remaining + '%',
                ),
              ),
              !expired &&
                h(
                  'div',
                  { className: 'cx-progress' },
                  h('div', { style: { width: remaining + '%' } }),
                ),
              h(
                'div',
                {
                  className: 'cx-reset',
                  title: reset
                    ? new Date(reset).toLocaleString(language())
                    : '',
                },
                when,
                !compact && reset && !expired
                  ? ' · ' + new Date(reset).toLocaleString(language())
                  : '',
              ),
            ),
        )
      : h(
          'div',
          { className: 'cx-reset' },
          windows ? tr('当前账号或服务未提供额度') : tr('正在查询…'),
        ),
  )
}
function LowQuota({ quota, show }) {
  const [dismissed, dismiss] = useState('')
  const now = useClock(!dismissed)
  const low = quotaRows(quota.windows, now).filter((w) => w.low)
  const key = low
    .map((w) => [w.name, w.reset, w.remaining === 0].join('/'))
    .join('|')
  useEffect(() => {
    if (dismissed && dismissed !== key) dismiss('')
  }, [key, dismissed])
  if (!low.length || dismissed === key) return null
  return h(
    'div',
    { className: 'cx-flex cx-notice cx-low', role: 'status' },
    icon('alert', 14),
    h(
      'span',
      null,
      low
        .map(
          (w) => w.name + tr('额度剩余 ') + w.remaining + '% · ' + w.when,
        )
        .join(tr('，')),
    ),
    h(
      'button',
      { type: 'button', onClick: () => show('status') },
      tr('查看额度'),
    ),
    h(
      'button',
      {
        type: 'button',
        'aria-label': tr('关闭额度提醒'),
        onClick: () => dismiss(key),
      },
      icon('close', 14),
    ),
  )
}
function parseGoal(arg) {
  if (!arg || ['pause', 'clear'].includes(arg))
    return { value: arg || 'get' }
  const budget = arg.match(/^budget(?:\s+(.+))?$/)
  if (budget) {
    if (budget[1] === 'off') return { value: { tokenBudget: null } }
    if (
      !/^[1-9]\d*$/.test(budget[1]) ||
      !Number.isSafeInteger(Number(budget[1]))
    )
      throw Error(
        tr(
          '用 /goal budget 8000 调整预算，或用 /goal budget off 取消上限。',
        ),
      )
    return { value: { tokenBudget: Number(budget[1]) } }
  }
  if (!arg.startsWith('--budget')) return { goal: arg }
  const match = arg.match(/^--budget(?:=|\s+)([1-9]\d*)\s+([\s\S]+)$/)
  if (!match || !Number.isSafeInteger(Number(match[1])) || !match[2].trim())
    throw Error(tr('请使用 /goal --budget 8000 目标内容，预算为正整数。'))
  return { goal: match[2].trim(), tokenBudget: Number(match[1]) }
}
function GoalProgress({ goal, busy, pending, change }) {
  const [edit, setEdit] = useState(null)
  const active = busy && goal.status === 'active'
  const now = useClock(active)
  const used = goal.tokensUsed
  const budget = goal.tokenBudget
  const adjusted =
    goal.status === 'budgetLimited' && (budget === null || used < budget)
  const label =
    {
      active: tr('执行中'),
      blocked: tr('受阻'),
      budgetLimited: adjusted ? tr('预算已调整，未继续') : tr('已达预算'),
      usageLimited: tr('用量受限'),
      paused: tr('已暂停'),
      complete: tr('已完成'),
    }[goal.status] || goal.status
  const elapsed = Number.isFinite(goal.timeUsedSeconds)
    ? goal.timeUsedSeconds * 1000 +
      (active && goal.updatedAt
        ? Math.max(0, now - goal.updatedAt * 1000)
        : 0)
    : null
  const valid =
    edit === '' ||
    (/^[1-9]\d*$/.test(edit) && Number.isSafeInteger(Number(edit)))
  async function save() {
    if (!valid || pending) return
    if (
      edit === '' &&
      budget &&
      !(await confirmAction(tr('取消此目标的 token 预算上限？')))
    )
      return
    if (await change({ tokenBudget: edit === '' ? null : Number(edit) }))
      setEdit(null)
  }
  return h(
    'section',
    { className: 'cx-goal', 'aria-label': tr('目标进度') },
    h(
      'div',
      { className: 'cx-flex' },
      h('strong', null, tr('目标 · ') + label),
      h(
        'span',
        { className: 'cx-crop', title: goal.objective },
        goal.objective,
      ),
      goal.status !== 'complete' &&
        edit === null &&
        h(
          'button',
          {
            type: 'button',
            disabled: pending,
            onClick: () => setEdit(String(budget ?? '')),
          },
          budget ? tr('调整预算') : tr('设置预算'),
        ),
    ),
    h(
      'div',
      { className: 'cx-flex cx-goal-numbers' },
      h(
        'span',
        null,
        tr('累计 '),
        Number.isFinite(used) ? used.toLocaleString(language()) : '—',
        budget ? ' / ' + budget.toLocaleString(language()) : '',
        ' tokens',
      ),
      h(
        'span',
        null,
        tr('运行 ') + (elapsed === 0 ? tr('0 秒') : duration(elapsed)),
      ),
    ),
    adjusted &&
      h(
        'small',
        null,
        tr(
          '请用 /goal 目标内容 继续。修改目标沿用累计用量，/goal clear 可清除原目标。',
        ),
      ),
    !!budget &&
      Number.isFinite(used) &&
      h(
        'div',
        { className: 'cx-progress' },
        h('div', {
          style: {
            width: Math.min(100, (100 * used) / budget) + '%',
            background: used >= budget ? 'var(--amber)' : undefined,
          },
        }),
      ),
    edit !== null &&
      h(
        Fragment,
        null,
        h(
          'div',
          { className: 'cx-flex' },
          h('input', {
            autoFocus: true,
            inputMode: 'numeric',
            'aria-label': tr('目标 token 预算'),
            value: edit,
            placeholder: tr('留空取消上限'),
            onChange: (e) => setEdit(e.target.value.trim()),
            onKeyDown: (e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') {
                e.preventDefault()
                save()
              }
              if (e.key === 'Escape') setEdit(null)
            },
          }),
          h(
            'button',
            { type: 'button', onClick: () => setEdit(null) },
            tr('取消'),
          ),
          h(
            'button',
            { type: 'button', disabled: !valid || pending, onClick: save },
            tr('保存预算'),
          ),
        ),
        h(
          'small',
          null,
          valid
            ? tr('CLI 按请求结算，最后一次请求可能超过预算。')
            : tr('请填写正整数。'),
        ),
      ),
  )
}
const toolLabels = {
  commandExecution: '命令',
  fileChange: '文件变更',
  mcpToolCall: 'MCP',
  dynamicToolCall: '工具',
  collabAgentToolCall: '子代理',
  webSearch: '搜索',
  imageGeneration: '生成图片',
  imageView: '查看图片',
}
function turnRate({ streamTokens, streamMs }) {
  if (!Number.isFinite(streamTokens) || streamTokens <= 0 ||
      !Number.isFinite(streamMs) || streamMs <= 0)
    return '—'
  const rate = (streamTokens * 1000) / streamMs
  const value = rate > 0 && rate < 0.01
    ? '<0.01'
    : rate.toLocaleString(language(), { maximumFractionDigits: 2 })
  return value + ' tok/s'
}

function TurnUsage({ turn }) {
  const { inputTokens, cachedInputTokens, outputTokens, durationMs } = turn
  if (![inputTokens, cachedInputTokens, outputTokens].some(Number.isFinite))
    return null
  const ratio = cacheRatio(turn)
  const hint = [
    tr('本轮耗时') + ' ' + duration(durationMs),
    tr('缓存命中率') + ' ' + ratio,
    tr('流式输出耗时') + ' ' + duration(turn.streamMs),
    tr('均速按流式输出片段估算，排除工具执行和等待时间。'),
  ].join(' · ')
  return tip(
    hint,
    h(
      'span',
      {
        className: 'cx-usage cx-turn-usage',
        role: 'group',
        'aria-label': tr('本轮 Token 用量'),
        tabIndex: 0,
        title: hint,
      },
      h('span', null, tr('总输入') + ' ' + usageNumber(inputTokens)),
      h(
        'span',
        null,
        tr('其中缓存命中') + ' ' + usageNumber(cachedInputTokens),
        ratio !== '—' && ' (' + ratio + ')',
      ),
      h('span', null, tr('输出') + ' ' + usageNumber(outputTokens)),
      h('span', null, tr('均速') + ' ' + turnRate(turn)),
    ),
  )
}

function DiagnosticRow({ turn, live }) {
  const now = useClock(!!live)
  const access = {
    'read-only': false,
    'workspace-write': true,
    'danger-full-access': 'full',
  }[turn.sandbox]
  const tools = turn.tools || []
  const timed = tools.reduce((n, t) => n + t.timed, 0)
  const total = tools.reduce((n, t) => n + t.count, 0)
  const time = tools.reduce((n, t) => n + t.durationMs, 0)
  const stamp = turn.startedAt
    ? new Date(turn.startedAt * 1000).toLocaleString(language())
    : ''
  const state = live
    ? tr('执行中')
    : {
        completed: tr('已完成'),
        interrupted: tr('已中断'),
        failed: tr('失败'),
        inProgress: tr('执行中'),
      }[turn.status] || ''
  const cell = (label, value) =>
    h('div', null, h('small', null, label), h('strong', null, value))
  return h(
    'article',
    { className: 'cx-turn' },
    h(
      'div',
      { className: 'cx-flex' },
      h(
        'strong',
        { className: 'cx-crop', title: turn.label || turn.turnId },
        turn.label || tr('轮次 ') + turn.turnId.slice(-8),
      ),
      h('span', { className: live ? 'cx-running' : '' }, state),
    ),
    !live &&
      h(
        'small',
        null,
        [stamp, turn.turnId.slice(-8)].filter(Boolean).join(' · '),
      ),
    access !== undefined &&
      h('small', null, tr('本轮 CLI 权限') + ' · ' + accessLabel(access) + ' (' + turn.sandbox + ')'),
    h(
      'div',
      { className: 'cx-turn-stats' },
      cell(
        tr('本轮耗时'),
        duration(
          live ? Math.max(0, now - turn.startedAtMs) : turn.durationMs,
        ),
      ),
      cell(tr('模型调用'), turn.calls ? turn.calls + tr(' 次') : '—'),
      cell(tr('缓存命中率'), cacheRatio(turn)),
      cell(
        tr('工具耗时'),
        timed ? duration(time) + (timed < total ? ' *' : '') : '—',
      ),
      !live && cell(tr('总输入 Token'), usageNumber(turn.inputTokens)),
      !live && cell(tr('其中缓存命中'), usageNumber(turn.cachedInputTokens)),
      !live && cell(tr('输出 Token'), usageNumber(turn.outputTokens)),
      !live && cell(tr('平均输出速率'), turnRate(turn)),
    ),
    total > 0 &&
      h(
        'details',
        null,
        h('summary', null, tr('工具明细 · ') + total + tr(' 次')),
        tools.map((t) =>
          h(
            'div',
            { key: t.type, className: 'cx-flex' },
            (tr(toolLabels[t.type]) || tr('其他工具')) + ' × ' + t.count,
            h(
              'span',
              null,
              t.timed ? duration(t.durationMs) : '—',
              t.timed < t.count
                ? ' · ' + (t.count - t.timed) + tr(' 次未计时')
                : '',
            ),
          ),
        ),
      ),
  )
}
function Diagnostics({ request, session, info }) {
  const [rows, setRows] = useState([])
  const [next, setNext] = useState('')
  const [cursor, select] = useState('')
  const [reload, retry] = useState(0)
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(true)
  const live = session?.diagnostic
  const id = session?.id,
    project = session?.project
  useEffect(() => {
    select('')
  }, [live?.turnId, session?.status])
  useEffect(() => {
    if (!session?.resumable) return
    const control = new AbortController()
    setBusy(true)
    fail('')
    request(
      id,
      { action: 'diagnostics', project, id, cursor },
      control.signal,
    )
      .then((data) => {
        if (control.signal.aborted) return
        setRows((old) => {
          const unique = new Map(
            (cursor ? old : []).map((t) => [t.turnId, t]),
          )
          for (const turn of data.turns) unique.set(turn.turnId, turn)
          return [...unique.values()]
        })
        setNext(data.nextCursor)
      })
      .catch((err) => {
        if (!control.signal.aborted) fail(err.message)
      })
      .finally(() => {
        if (!control.signal.aborted) setBusy(false)
      })
    return () => control.abort()
  }, [
    id,
    project,
    session?.resumable,
    cursor,
    reload,
    !cursor && live?.turnId,
    !cursor && session?.status,
  ])
  if (!session?.resumable)
    return h('p', { className: 'cx-lead' }, tr('请先打开本机 Codex 会话。'))
  return h(
    Fragment,
    null,
    h(
      'p',
      { className: 'cx-lead' },
      tr(
        '按时间倒序。模型调用按 CLI 返回的用量更新计数，缓存命中率按缓存输入占总输入的比例计算。工具耗时为各次执行之和，并行时可能超过本轮耗时。',
      ),
      ' ',
      tr('均速按流式输出片段估算，排除工具执行和等待时间。'),
    ),
    h(
      'div',
      { className: 'cx-sheet cx-stats' },
      h(ContextStats, { info, usage: session.usage }),
    ),
    h(
      'div',
      { className: 'cx-flex cx-diagnostic-head' },
      h('h2', null, tr('每轮表现')),
      h(
        'button',
        {
          type: 'button',
          className: 'cx-action',
          disabled: busy,
          onClick: () => {
            select('')
            retry((n) => n + 1)
          },
        },
        icon('refresh', 14),
        tr('刷新'),
      ),
    ),
    h(
      'div',
      { className: 'cx-sheet' },
      live && h(DiagnosticRow, { turn: live, live: true, key: 'live' }),
      rows
        .filter((t) => t.turnId !== live?.turnId)
        .map((turn) => h(DiagnosticRow, { turn, key: turn.turnId })),
      !busy &&
        !rows.length &&
        !live &&
        !error &&
        h('p', null, tr('尚无可用的轮次记录。')),
      error && h('p', { role: 'alert', className: 'cx-error' }, error),
      (busy || next || error) &&
        h(
          'button',
          {
            type: 'button',
            className: 'cx-patch-more',
            disabled: busy,
            onClick: () => (error ? retry((n) => n + 1) : select(next)),
          },
          busy
            ? tr('正在读取…')
            : error
              ? tr('重试')
              : tr('加载更早的轮次'),
        ),
    ),
    h(
      'p',
      { className: 'cx-lead' },
      tr('横线表示 CLI 未提供对应数据。星号表示仅部分工具有计时。'),
    ),
  )
}
