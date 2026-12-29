const usagePreferenceKey = 'dsh.codex.usage.v1'
function readUsagePreferences() {
  try {
    const value = JSON.parse(localStorage.getItem(usagePreferenceKey))
    if (value?.prices && typeof value.prices === 'object') return value
  } catch {}
  return { prices: {}, budget: '' }
}
function usageRoute(row) {
  return JSON.stringify([row.account, row.model])
}
function usageCost(row, prices, route = usageRoute(row)) {
  const rate = prices[route]
  if (!rate || !Number.isFinite(row.input) || !Number.isFinite(row.output))
    return null
  const cached = row.cached ?? 0,
    write = row.write ?? 0
  const regular = row.input - cached - write
  if (regular < 0) return null
  const price = (k, fallback) =>
    rate[k] === '' || rate[k] == null ? fallback : Number(rate[k])
  const input = price('input', NaN),
    output = price('output', NaN)
  const cost =
    (regular * input +
      cached * price('cached', input) +
      write * price('write', input) +
      row.output * output) /
    1e6
  return Number.isFinite(cost) && cost >= 0 ? cost : null
}
function usageMoney(value) {
  return Number.isFinite(value)
    ? '$' +
        value.toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 6,
        })
    : '—'
}
function usageCsv(rows) {
  const keys = [
    'date',
    'at',
    'source',
    'account',
    'model',
    'project',
    'chat',
    'task',
    'turn',
    'stage',
    'input',
    'cached',
    'write',
    'output',
    'reasoning',
    'total',
    'estimatedUSD',
  ].filter((k) => rows.some((r) => Object.hasOwn(r, k)))
  function quote(value) {
    const text = String(value ?? '')
    return (
      '"' +
      (/^\s*[=+@-]/.test(text) ? "'" : '') +
      text.replaceAll('"', '""') +
      '"'
    )
  }
  return (
    '\ufeff' +
    [
      keys.join(','),
      ...rows.map((r) =>
        keys
          .map((k) => quote(k === 'at' ? new Date(r.at).toISOString() : r[k]))
          .join(','),
      ),
    ].join('\r\n')
  )
}
function UsagePrices({ config, update, routes }) {
  const [selected, select] = useState(''),
    [failed, fail] = useState(false)
  const route = routes.has(selected) ? selected : routes.keys().next().value
  const rate = config.prices[route] || {}
  const change = (key, v) => {
    const next =
      key === 'budget'
        ? { ...config, budget: v }
        : {
            ...config,
            prices: { ...config.prices, [route]: { ...rate, [key]: v } },
          }
    update(next)
    try {
      localStorage.setItem(usagePreferenceKey, JSON.stringify(next))
      fail(false)
    } catch {
      fail(true)
    }
  }
  function field(key, label) {
    return h(
      'label',
      { key },
      tr(label),
      h(SearchInput, {
        type: 'number',
        min: 0,
        step: key === 'budget' ? 1 : 'any',
        value: (key === 'budget' ? config.budget : rate[key]) ?? '',
        onChange: (e) => {
          const value = e.target.value
          if (
            value === '' ||
            (Number(value) >= 0 &&
              Number.isFinite(Number(value)) &&
              (key !== 'budget' || Number.isSafeInteger(Number(value))))
          )
            change(key, value)
        },
      }),
    )
  }
  return h(
    UsageDisclosure,
    { className: 'cx-usage-panel-card', title: tr('模型单价与预算') },
    h(
      'small',
      null,
      tr(
        '每百万 Token 美元单价，按当前配置重算。缓存留空按输入价，缺失单价不计费。',
      ),
    ),
    route && usageSelect('计费模型', route, select, [...routes]),
    h(
      'div',
      { className: 'cx-usage-panel-filters' },
      route && [
        field('input', '普通输入'),
        field('cached', '缓存读取'),
        field('write', '缓存写入'),
        field('output', '输出'),
      ],
      field('budget', '月度 Token 提醒阈值'),
    ),
    h(
      'small',
      null,
      tr('仅在当前浏览器保存。月度提醒覆盖所有本地项目，留空关闭。'),
    ),
    failed && h('p', { role: 'alert' }, tr('无法保存偏好设置')),
  )
}
function UsageWarning({ stamp, show }) {
  const [total, set] = useState(0),
    [dismissed, dismiss] = useState('')
  const budget = Number(readUsagePreferences().budget)
  const day = new Date(),
    month = day.getMonth(),
    year = day.getFullYear()
  const start = +new Date(year, month, 1),
    end = +new Date(year, month + 1, 1)
  const id = start + '-' + budget
  useEffect(() => {
    if (!(budget > 0)) return
    const ac = new AbortController()
    const timer = setTimeout(
      () =>
        request('', { action: 'usageMonth', start, end }, ac.signal)
          .then((r) => {
            if (!ac.signal.aborted) set(r.total)
          })
          .catch(() => {}),
      400,
    )
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [stamp, budget, start, end])
  if (!(budget > 0 && total >= budget) || dismissed === id) return null
  return h(
    'div',
    { className: 'cx-flex cx-notice cx-low', role: 'status' },
    icon('alert', 14),
    h(
      'span',
      null,
      tr('本月本地用量已达提醒阈值') +
        ' · ' +
        usageNumber(total) +
        ' / ' +
        usageNumber(budget),
    ),
    compactButton(
      { type: 'button', onClick: () => show('usage') },
      tr('用量统计'),
    ),
    compactButton(
      { type: 'button', onClick: () => dismiss(id), 'aria-label': tr('关闭') },
      icon('close', 14),
    ),
  )
}
function usageTaskSummary(attempts) {
  const tasks = usageGroups(attempts, (a) => a.task)
  const reviewed = tasks.filter(([, items]) => items.some((a) => a.verdict))
  const passed = reviewed.filter(
    ([, items]) => items[0].verdict === 'passed' && !items[0].retry,
  )
  const retries = attempts.filter((a) => a.retry).length
  return { tasks, reviewed: reviewed.length, passed: passed.length, retries }
}
function UsageBreakdown({ rows, attempts, label, routes, prices }) {
  const [target, setTarget] = useState('')
  const { tasks, reviewed, passed, retries } = usageTaskSummary(attempts)
  const comparison = [...routes].filter(
    ([id]) =>
      prices[id] &&
      rows.some((r) => r.source === 'Codex' && usageRoute(r) === id),
  )
  const dsh = rows.filter((r) => r.source === 'DSH' && r.task)
  const simulated = dsh.map((r) => ({
    ...r,
    estimate: usageCost(r, prices, target),
  }))
  function detail(key, items, title, info) {
    return h(
      UsageDisclosure,
      {
        key,
        className: 'cx-usage-detail',
        title:
          title +
          ' · ' +
          usageNumber(usageSum(items)) +
          ' Token · ' +
          usageMoney(usageSum(items, 'estimatedUSD')),
      },
      info && h('small', null, info),
      usageGroups(items, (r) => r.turn).map(([turn, part]) =>
        h(
          'div',
          { key: turn, className: 'cx-usage-line' },
          part[0].date +
            ' · ' +
            tr(
              {
                execute: '执行',
                rework: '返工',
                review: '验收',
                plan: '制定计划',
                chat: '对话',
                split: '拆分计划',
                crossReview: '双模型会审',
              }[part[0].stage] || '对话',
            ) +
            ' · ' +
            [...new Set(part.map((r) => r.model || r.source))].join(', '),
          h(
            'b',
            null,
            usageNumber(usageSum(part)) +
              ' · ' +
              usageMoney(usageSum(part, 'estimatedUSD')),
          ),
        ),
      ),
    )
  }
  const chats = usageGroups(rows, (r) => r.chat)
  const taskRows = new Map(
    usageGroups(
      rows.filter((r) => r.task),
      (r) => r.task,
    ),
  )
  const plans = new Map(
    usageGroups(
      rows.filter((r) => r.stage === 'plan'),
      (r) => r.chat + '/' + r.turn,
    ),
  )
  return h(
    Fragment,
    null,
    h(
      UsageDisclosure,
      {
        className: 'cx-usage-panel-card',
        title: tr('对话明细') + ' · ' + chats.length,
      },
      chats.map(([id, items]) => detail(id, items, label(id))),
    ),
    !!tasks.length &&
      h(
        'section',
        { className: 'cx-usage-panel-card' },
        h('h3', null, tr('委派分析')),
        usageTiles([
          ['委派任务', tasks.length],
          [
            '首次验收通过率',
            reviewed ? ((100 * passed) / reviewed).toFixed(1) + '%' : '—',
          ],
          ['平均返工次数', (retries / tasks.length).toFixed(2)],
          [
            '返工 Token',
            usageNumber(
              usageSum(dsh.filter((r) => r.stage === 'rework')) ??
                (retries ? null : 0),
            ),
          ],
        ]),
        h(
          'small',
          null,
          tr('通过率只统计已有验收结论的任务。筛选后仅显示范围内的用量。'),
        ),
        tasks.map(([task, items]) => {
          const a = items[0]
          const samples = [
            ...(plans.get(a.chat + '/' + a.plan) || []),
            ...(taskRows.get(task) || []),
          ]
          const outcome = items.at(-1).verdict
          return detail(
            task,
            samples,
            label(a.chat) + ' · ' + task.slice(0, 8),
            [
              tr('返工') + ' × ' + items.filter((r) => r.retry).length,
              tr(
                { passed: '验收通过', changes: '需要修改', blocked: '已阻塞' }[
                  outcome
                ],
              ),
            ]
              .filter(Boolean)
              .join(' · '),
          )
        }),
        !!dsh.length &&
          !!comparison.length &&
          h(
            Fragment,
            null,
            usageSelect('模拟改用 Codex', target, setTarget, [
              ['', tr('选择模型')],
              ...comparison,
            ]),
            target &&
              h(
                'p',
                null,
                tr('同等 Token 假设下的费用，非实际节省') +
                  ' · DSH ' +
                  usageMoney(usageSum(dsh, 'estimatedUSD')) +
                  ' → Codex ' +
                  usageMoney(usageSum(simulated, 'estimate')),
              ),
          ),
      ),
  )
}
