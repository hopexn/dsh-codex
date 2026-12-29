function usageDay(time, offset = 0) {
  const d = new Date(time)
  d.setDate(d.getDate() + offset)
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
function usageSum(rows, key = 'total') {
  return rows.length && rows.every((r) => Number.isFinite(r[key]))
    ? rows.reduce((n, r) => n + r[key], 0)
    : null
}
function usageGroups(rows, key) {
  const map = new Map()
  for (const row of rows) {
    const id = key(row) || '—'
    if (!map.has(id)) map.set(id, [])
    map.get(id).push(row)
  }
  return [...map]
}
function usageNumber(n) {
  return Number.isFinite(n) ? n.toLocaleString() : '—'
}
function UsageDisclosure({ title, className, children }) {
  const [open, setOpen] = useState(false)
  if (!ui.DisclosureRow)
    return h('details', { className }, h('summary', null, title), children)
  return h(
    'div',
    { className },
    atom(ui.DisclosureRow, {
      title,
      icon: icon('chevron', 16),
      open,
      expandable: true,
      expandOnRowClick: true,
      onToggle: () => setOpen((v) => !v),
    }),
    open && children,
  )
}

function UsageMenu({ label, value, change, pairs }) {
  const [open, setOpen] = useState(false)
  const text = pairs.find(([key]) => key === value)?.[1] || '—'
  return h(
    'div',
    { className: 'cx-usage-field' },
    h('small', null, label),
    atom(ui.Menu, {
      open,
      portal: true,
      autoFocus: true,
      className: 'cx-usage-menu',
      minWidthFromAnchor: true,
      maxVisibleRows: 9,
      anchor: h(
        ui.Button,
        {
          type: 'button',
          variant: 'outline',
          size: 'sm',
          className: 'cx-usage-trigger',
          'aria-label': label + ' · ' + text,
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          onClick: () => setOpen((v) => !v),
        },
        h('span', { className: 'cx-crop', title: text }, text),
        icon('chevron', 14),
      ),
      items: pairs.map(([id, label]) => ({ id, label })),
      selectedId: value,
      onSelect: (id) => {
        setOpen(false)
        change(id)
      },
      onClose: () => setOpen(false),
    }),
  )
}

function usageSelect(label, value, change, pairs) {
  if (ui.Menu && ui.Button)
    return h(UsageMenu, { key: label, label: tr(label), value, change, pairs })
  return h(
    'label',
    { key: label },
    tr(label),
    h(
      'select',
      {
        value,
        'aria-label': tr(label),
        onChange: (e) => change(e.target.value),
      },
      pairs.map(([key, text]) => h('option', { key, value: key }, text)),
    ),
  )
}
function usageTiles(pairs) {
  return h(
    'div',
    { className: 'cx-usage-panel-tiles' },
    pairs.map(([label, value]) =>
      h('div', { key: label }, tr(label), h('strong', null, value)),
    ),
  )
}
// Use the same horizontal slots for SVG marks and keyboard/pointer targets.
function usagePlot(bars, hidden, id, reported) {
  const points = bars.map(([, values]) =>
    values.map((n, i) => (i === hidden ? 0 : n)),
  )
  const target = Math.max(1, ...points.map(([a, b]) => (a + b) / 4))
  const base = 10 ** Math.floor(Math.log10(target))
  const step =
    base *
    [1, 2, 2.5, 5, 10].find(
      (n) => n * base >= target && Number.isInteger(n * base),
    )
  const slot = 720 / Math.max(1, points.length)
  const colors = ['var(--usage-codex)', 'var(--usage-dsh)']
  const marks = points.map(([a, b], i) => {
    const scale = 180 / (step * 4)
    return {
      x: (i + 0.5) * slot,
      y: [180, 180 - a * scale, 180 - (a + b) * scale],
    }
  })
  function curve(list, level) {
    return list
      .map(({ x, y }, i) => {
        if (!i) return x + ' ' + y[level]
        const prev = list[i - 1]
        const mid = (x + prev.x) / 2
        return `C${mid} ${prev.y[level]} ${mid} ${y[level]} ${x} ${y[level]}`
      })
      .join(' ')
  }
  const shapes = []
  // Break the curve at missing samples. A single reading gets a marker.
  for (const level of [0, 1]) {
    if (!points.some((v) => v[level])) continue
    const fill = id + '-fill-' + level
    shapes.push(
      h(
        'linearGradient',
        { key: fill, id: fill, x1: '0%', x2: '0%', y1: '0%', y2: '100%' },
        h('stop', { offset: 0, stopColor: colors[level], stopOpacity: 0.32 }),
        h('stop', { offset: 1, stopColor: colors[level], stopOpacity: 0.02 }),
      ),
    )
    let run = []
    marks.forEach((mark, i) => {
      if (reported.has(bars[i][0])) run.push(mark)
      if (!run.length || reported.has(bars[i + 1]?.[0])) return
      const line = 'M' + curve(run, level + 1)
      shapes.push(
        h(
          'g',
          { key: fill + i },
          run.length === 1
            ? h('circle', {
                cx: mark.x,
                cy: mark.y[level + 1],
                r: 4,
                fill: colors[level],
              })
            : h('path', {
                d: line + ' L' + curve(run.reverse(), level) + ' Z',
                fill: 'url(#' + fill + ')',
              }),
          h('path', {
            d: line,
            stroke: colors[level],
            strokeWidth: 2,
            fill: 'none',
            vectorEffect: 'non-scaling-stroke',
          }),
        ),
      )
      run = []
    })
  }
  const tick = (n) =>
    n >= 1e6 ? n / 1e6 + 'M' : n >= 1000 ? n / 1000 + 'K' : String(n)
  return [
    ...[0, 1, 2, 3, 4].map((i) =>
      h(
        'span',
        { key: i, className: 'cx-usage-grid', style: { bottom: 25 * i + '%' } },
        h('small', null, tick(step * i)),
      ),
    ),
    h(
      'svg',
      {
        key: 'area',
        viewBox: '0 0 720 180',
        preserveAspectRatio: 'none',
        'aria-hidden': true,
      },
      shapes,
    ),
  ]
}

function UsageTrend({ rows, from, to, chart }) {
  const {
    interval: [unit, set],
    mutedSource: [muted, setMuted],
  } = chart
  const id = useId()
  const units = [
    ['day', tr('日')],
    ['week', tr('周')],
    ['month', tr('月')],
  ]
  const bucket = (date) =>
    unit === 'month'
      ? date.slice(0, 7)
      : unit === 'week'
        ? usageDay(
            date + 'T12:00:00',
            -((new Date(date + 'T12:00:00').getDay() + 6) % 7),
          )
        : date
  const data = new Map()
  const reported = new Set()
  for (
    let date = from;
    date && date <= to && data.size < 370;
    date = usageDay(date + 'T12:00:00', 1)
  )
    data.set(bucket(date), [0, 0])
  for (const row of rows) {
    const date = bucket(row.date)
    reported.add(date)
    if (!data.has(date)) data.set(date, [0, 0])
    data.get(date)[row.source === 'DSH' ? 1 : 0] += row.total
  }
  const bars = [...data].sort(([a], [b]) => a.localeCompare(b))
  const totals = [0, 0]
  for (const [, v] of bars) {
    totals[0] += v[0]
    totals[1] += v[1]
  }
  const total = totals[0] + totals[1]
  const [focus, select] = useState('')
  const [day, v] = bars.find(([k]) => k === focus) ||
    bars.filter(([, v]) => v[0] + v[1]).at(-1) ||
    bars.at(-1) || ['', [0, 0]]
  const hidden = totals.every((n) => n > 0) ? muted : -1
  const names = ['Codex', 'DSH']
  function detail(date, values) {
    if (!reported.has(date)) return date + ' · ' + usageNumber(null)
    const sum = values[0] + values[1]
    return [
      date,
      usageNumber(sum) + ' Token',
      ...names.map((name, i) =>
        totals[i]
          ? name +
            ' ' +
            usageNumber(values[i]) +
            (sum ? ' (' + ((100 * values[i]) / sum).toFixed(1) + '%)' : '')
          : null,
      ),
    ]
      .filter(Boolean)
      .join(' · ')
  }
  return h(
    'section',
    { className: 'cx-usage-trend' },
    h(
      'div',
      { className: 'cx-flex' },
      h('b', null, tr('Token 消耗趋势')),
      ui.SegmentedControl
        ? atom(ui.SegmentedControl, {
            id,
            label: tr('粒度'),
            value: unit,
            onChange: set,
            options: units.map(([value, label]) => ({ value, label })),
          })
        : usageSelect('粒度', unit, set, units),
    ),
    h(
      'div',
      ui.SegmentedControl
        ? {
            id: id + '-' + unit + '-panel',
            role: 'tabpanel',
            'aria-labelledby': id + '-' + unit,
          }
        : {},
      h(
        'div',
        { className: 'cx-usage-plot' },
        usagePlot(
          bars,
          hidden,
          'cx' + id.replace(/[^a-zA-Z0-9_-]/g, ''),
          reported,
        ),
        h(
          'div',
          { className: 'cx-usage-hit' },
          bars.map(([date, values]) => {
            const label = detail(date, values)
            return tip(
              label,
              h('button', {
                type: 'button',
                key: date,
                title: label,
                'aria-label': label,
                tabIndex: day === date ? 0 : -1,
                onKeyDown: (e) => {
                  const el = e.currentTarget
                  const next = {
                    ArrowRight: el.nextElementSibling,
                    ArrowLeft: el.previousElementSibling,
                    Home: el.parentElement.firstElementChild,
                    End: el.parentElement.lastElementChild,
                  }[e.key]
                  if (next?.focus) {
                    e.preventDefault()
                    next.focus()
                  }
                },
                'aria-pressed': day === date,
                onFocus: () => select(date),
                onMouseEnter: () => select(date),
                onClick: () => select(date),
              }),
            )
          }),
        ),
      ),
      h(
        'div',
        { className: 'cx-usage-dates' },
        h('small', null, bars[0]?.[0]),
        bars.length >= 5 &&
          h('small', null, bars[Math.floor(bars.length / 2)][0]),
        bars.length > 1 && h('small', null, bars.at(-1)[0]),
      ),
      h('div', { className: 'cx-usage-panel-legend' }, detail(day, v)),
      totals.every((n) => n > 0) &&
        h(
          'div',
          { className: 'cx-usage-shares' },
          names.map((name, i) =>
            h(
              'div',
              { key: name, 'data-muted': hidden === i },
              compactButton(
                {
                  'aria-pressed': hidden !== i,
                  onClick: () => setMuted(hidden === -1 ? i : -1),
                  disabled: hidden === 1 - i,
                },
                h(
                  'span',
                  null,
                  h('i', null),
                  name + ' · ' + usageNumber(totals[i]),
                  h(
                    'strong',
                    null,
                    ((100 * totals[i]) / total).toFixed(1) + '%',
                  ),
                ),
              ),
            ),
          ),
        ),
    ),
  )
}

// Shift calendar dates at local noon. An elapsed day can be 23 or 25 hours.
function usageRange(today, period, page, custom) {
  const shift = (day, n) => usageDay(day + 'T12:00:00', n)
  const [from, to] =
    period === 'custom'
      ? custom
      : [
          shift(today, 1 - (page + 1) * Number(period)),
          shift(today, -page * Number(period)),
        ]
  const begin = +new Date(from + 'T00:00:00')
  const until = +new Date(shift(to, 1) + 'T00:00:00')
  const valid = begin > 0 && until > begin && to <= today
  const days = 1 + (Date.parse(to) - Date.parse(from)) / 86400000
  function move(direction) {
    if (!valid) return null
    const delta = direction * days
    const next = [shift(from, delta), shift(to, delta)]
    return next[1] > today || next[0] < '1970-01-02' ? null : next
  }
  return { from, to, begin, until, valid, previous: move(-1), next: move(1) }
}

// The schedule picker only stages one date. Keep the first click local until
// both endpoints are known so the chart and export always use the same range.
function UsageCalendar({ today, from, to, finish }) {
  const [cursor, setCursor] = useState(to)
  const [start, stage] = useState('')
  const [hover, preview] = useState('')
  const grid = useRef(null),
    focus = useRef(false)
  const month = cursor.slice(0, 7)
  const first = new Date(month + '-01T12:00:00')
  const year = first.getFullYear(),
    index = first.getMonth()
  const offset = (first.getDay() + 6) % 7
  const days = new Date(year, index + 1, 0).getDate()
  const [low, high] = start ? [start, hover || start].sort() : [from, to]
  const locale = language()
  const weekdays = new Intl.DateTimeFormat(locale, { weekday: 'narrow' })
  const monthName = first.toLocaleDateString(locale, {
    month: 'long',
    year: 'numeric',
  })
  useLayoutEffect(() => {
    if (focus.current) grid.current?.querySelector('[tabindex="0"]')?.focus()
    focus.current = false
  }, [cursor])
  function navigate(date, keyboard = false) {
    if (date < '1970-01-02' || date > today) return
    focus.current = keyboard
    setCursor(date)
    preview(keyboard ? date : '')
  }
  function pick(day) {
    if (start) return finish([start, day].sort())
    stage(day)
    navigate(day)
  }
  function keyDown(e) {
    if (e.nativeEvent.isComposing) return
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[
      e.key
    ]
    if (!step) return
    e.preventDefault()
    navigate(usageDay(cursor + 'T12:00:00', step), true)
  }
  function monthButton(delta, label, name) {
    const next = usageDay(new Date(year, index + delta, 1, 12))
    return compactButton(
      {
        'aria-label': label,
        disabled: next > today || next < '1970-01-01',
        onClick: () => navigate(next === '1970-01-01' ? '1970-01-02' : next),
      },
      icon(name, 16),
    )
  }
  return h(
    'div',
    {
      className: 'cx-usage-calendar',
      onKeyDown: (e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.stopPropagation()
          finish()
        }
      },
    },
    h(
      'div',
      { className: 'cx-flex' },
      monthButton(-1, tr('上个月'), 'left'),
      h('b', { 'aria-live': 'polite' }, monthName),
      monthButton(1, tr('下个月'), 'right'),
    ),
    h(
      'div',
      {
        className: 'cx-calendar-grid',
        ref: grid,
        onKeyDown: keyDown,
        onMouseLeave: () => preview(''),
      },
      Array.from({ length: 7 }, (_, i) =>
        h('small', { key: i }, weekdays.format(new Date(2024, 0, 1 + i))),
      ),
      Array.from({ length: days }, (_, i) => {
        const day = usageDay(first, i)
        const endpoint = day === low || day === high
        return h(
          'div',
          {
            key: day,
            style: i === 0 ? { gridColumnStart: offset + 1 } : undefined,
            className: day > low && day < high ? 'cx-between' : '',
          },
          compactButton(
            {
              'aria-label': day,
              'aria-current': day === today ? 'date' : undefined,
              'aria-pressed': start ? day === start : day >= from && day <= to,
              tabIndex: day === cursor ? 0 : -1,
              disabled: day > today || day < '1970-01-02',
              ...(endpoint && ui.Button ? { variant: 'primary' } : {}),
              onMouseEnter: () => {
                if (start && day <= today) preview(day)
              },
              onClick: () => pick(day),
            },
            String(i + 1),
          ),
        )
      }),
    ),
    h(
      'div',
      { className: 'cx-flex' },
      h(
        'small',
        { role: 'status' },
        start ? start + ' · ' + tr('选择结束日期') : tr('选择开始日期'),
      ),
      compactButton({ onClick: () => finish() }, tr('取消')),
    ),
  )
}

function UsageDates({ range, period, change, move, edit, today, children }) {
  const id = useId()
  const { from, to, previous, next, valid } = range
  const [open, toggle] = useState(true)
  const trigger = useRef(null)
  const dateText = valid
    ? [from, to].map((day) => day.replaceAll('-', '/')).join(' – ')
    : '—'
  function finish(dates) {
    if (dates) edit(dates)
    toggle(false)
    trigger.current?.focus({ preventScroll: true })
  }
  function switchPeriod(value) {
    toggle(true)
    change(value)
  }
  const options = [
    ['7', tr('7 天')],
    ['30', tr('30 天')],
    ['custom', tr('自定义')],
  ]
  const arrow = (delta, title, name, enabled) =>
    compactButton(
      {
        'aria-label': title,
        title,
        disabled: !enabled,
        onClick: () => move(delta),
      },
      icon(name, 16),
    )
  return h(
    'section',
    { className: 'cx-usage-dates' },
    h(
      'div',
      { className: 'cx-flex' },
      ui.SegmentedControl
        ? atom(ui.SegmentedControl, {
            id,
            label: tr('时间范围'),
            value: period,
            onChange: switchPeriod,
            options: options.map(([value, label]) => ({ value, label })),
          })
        : h(
            'div',
            { className: 'cx-usage-panel-tabs' },
            options.map(([key, label]) =>
              h(
                'button',
                {
                  type: 'button',
                  key,
                  'aria-pressed': period === key,
                  onClick: () => switchPeriod(key),
                },
                label,
              ),
            ),
          ),
      children,
    ),
    h(
      'div',
      {
        ...(ui.SegmentedControl && {
          id: id + '-' + period + '-panel',
          role: 'tabpanel',
          'aria-labelledby': id + '-' + period,
        }),
      },
      period === 'custom' &&
        h(
          'div',
          { className: 'cx-usage-custom' },
          h(
            'div',
            { className: 'cx-flex' },
            compactButton(
              { onClick: () => finish([today, today]) },
              tr('今日'),
            ),
            compactButton(
              {
                onClick: () => {
                  const day = usageDay(today + 'T12:00:00', -1)
                  finish([day, day])
                },
              },
              tr('昨日'),
            ),
            compactButton(
              { onClick: () => finish([today.slice(0, 8) + '01', today]) },
              tr('本月'),
            ),
          ),
        ),
      h(
        'div',
        { className: 'cx-flex cx-usage-daterow' },
        period === 'custom'
          ? decisionButton(
              {
                ref: trigger,
                type: 'button',
                'aria-expanded': open,
                onClick: () => toggle(!open),
              },
              h(Fragment, null, dateText, icon('chevron', 14)),
            )
          : h('span', { 'aria-live': 'polite' }, dateText),
        h(
          'div',
          { className: 'cx-flex' },
          period !== 'custom' &&
            to !== today &&
            compactButton({ onClick: () => change(period) }, tr('回到最近')),
          arrow(-1, tr('上一周期'), 'left', previous),
          arrow(1, tr('下一周期'), 'right', next),
        ),
      ),
      period === 'custom' &&
        open &&
        h(UsageCalendar, { key: from + to, today, from, to, finish }),
    ),
  )
}

function UsagePanel({ project, request, list }) {
  const chart = {
    interval: useState('day'),
    mutedSource: useState(-1),
  }
  const [config, update] = useState(readUsagePreferences)
  const [scope, setScope] = useState('local'),
    [period, setPeriod] = useState('7'),
    [page, setPage] = useState(0),
    [expanded, expand] = useState(false),
    [filters, setFilters] = useState({}),
    [rank, setRank] = useState('model')
  const [response, setResponse] = useState(),
    [revision, reload] = useState(0)
  const now = Date.now(),
    today = usageDay(now)
  const [custom, edit] = useState([usageDay(now, -6), today])
  const range = usageRange(today, period, page, custom)
  const { from, to, begin, until, valid: validRange } = range
  const activeFilters = Object.values(filters).filter(Boolean).length
  function change(value) {
    if (value === 'custom' && period !== 'custom') edit([from, to])
    setPeriod(value)
    setPage(0)
  }
  function move(direction) {
    if (period === 'custom') edit(direction < 0 ? range.previous : range.next)
    else setPage(page - direction)
  }
  const official = scope === 'account'
  const panelId = useId()
  const tabs = [
    ['local', '本地用量'],
    ['account', '账号用量'],
  ].map(([value, text]) => ({
    value,
    label: tr(text),
    id: panelId + value,
    panelId,
  }))
  const windowStart = official ? 0 : begin,
    windowEnd = official ? 0 : until
  // Never render or export the preceding range while a new request is pending.
  const query = useMemo(
    () => ({ scope, revision, project, windowStart, windowEnd }),
    [scope, revision, project, windowStart, windowEnd],
  )
  const result = response?.query === query ? response.data : null
  useEffect(() => {
    const ac = new AbortController()
    const setResult = (data) => {
      if (!ac.signal.aborted) setResponse({ query, data })
    }
    if (!official && !validRange) return
    request(
      '',
      {
        action: official ? 'accountUsage' : 'usage',
        project,
        start: windowStart,
        end: windowEnd,
      },
      ac.signal,
    ).then(setResult, () => setResult({ unavailable: true }))
    return () => ac.abort()
  }, [query])
  const all = useMemo(
    () =>
      official
        ? result?.daily || []
        : (result?.rows || []).map((r) => ({
            ...r,
            date: r.at ? usageDay(r.at) : '',
          })),
    [result, official],
  )
  const selected = official
    ? all
    : all.filter((row) =>
        Object.entries(filters).every(([k, v]) => !v || (row[k] || '—') === v),
      )
  const rows = selected
    .filter((r) => r.date && from && r.date >= from && r.date <= to)
    .map((r) =>
      official ? r : { ...r, estimatedUSD: usageCost(r, config.prices) },
    )
  const routes = new Map(
    all
      .filter((r) => r.at)
      .map((r) => [usageRoute(r), r.account + ' · ' + (r.model || '—')]),
  )
  const taskIds = new Set(rows.map((r) => r.task).filter(Boolean))
  const attempts = (result?.attempts || []).filter(
    (a) =>
      taskIds.has(a.task) ||
      (!filters.source &&
        !filters.account &&
        !filters.model &&
        (!filters.project || a.project === filters.project) &&
        usageDay(a.at) >= from &&
        usageDay(a.at) <= to),
  )
  const priced = rows.filter((r) => r.estimatedUSD != null)
  const old = selected.filter((r) => !r.date)
  const groups = usageGroups(rows, (r) => r[rank])
    .map(([name, items]) => [name, usageSum(items)])
    .sort((a, b) => b[1] - a[1])
  const total = usageSum(rows)
  const label = (id) => list?.find((s) => s.id === id)?.title || id
  const input = usageSum(rows, 'input'),
    cached = usageSum(rows, 'cached')
  return h(
    'div',
    { className: 'cx-usage-panel' },
    h(
      'div',
      { className: 'cx-flex' },
      ui.SegmentedTabs
        ? h(
            'div',
            { className: 'cx-usage-switch' },
            atom(ui.SegmentedTabs, {
              items: tabs,
              value: scope,
              onChange: setScope,
              label: tr('用量统计'),
              size: 'sm',
            }),
          )
        : h(
            'div',
            { className: 'cx-usage-panel-tabs' },
            [
              ['local', '本地用量'],
              ['account', '账号用量'],
            ].map(([key, text]) =>
              h(
                'button',
                {
                  key,
                  type: 'button',
                  'aria-pressed': scope === key,
                  onClick: () => setScope(key),
                },
                tr(text),
              ),
            ),
          ),
      !!rows.length &&
        decisionButton(
          {
            type: 'button',
            onClick: () =>
              downloadMarkdown(
                new Blob([usageCsv(rows)], { type: 'text/csv;charset=utf-8' }),
                'codex-usage-',
                '.csv',
              ),
          },
          tr('导出 CSV'),
        ),
      compactButton(
        { type: 'button', onClick: () => reload(revision + 1) },
        tr('刷新'),
      ),
    ),
    h(
      'div',
      {
        id: panelId,
        role: ui.SegmentedTabs ? 'tabpanel' : undefined,
        'aria-labelledby': ui.SegmentedTabs ? panelId + scope : undefined,
        className: 'cx-usage-body',
      },
      h(
        UsageDates,
        { range, period, change, move, edit, today },
        !official &&
          h(
            'div',
            { className: 'cx-flex' },
            activeFilters > 0 &&
              compactButton({ onClick: () => setFilters({}) }, tr('清除筛选')),
            decisionButton(
              { 'aria-expanded': expanded, onClick: () => expand((v) => !v) },
              tr('筛选') + (activeFilters ? ' · ' + activeFilters : ''),
            ),
          ),
      ),
      !official &&
        expanded &&
        h(
          'div',
          { className: 'cx-usage-panel-filters' },
          [
            ['source', '来源'],
            ['project', '项目'],
            ['model', '模型'],
            ['account', '账号 / 渠道'],
          ].map(([k, name]) =>
            usageSelect(
              name,
              filters[k] || '',
              (v) => setFilters({ ...filters, [k]: v }),
              [
                ['', tr('全部')],
                ...[
                  ...new Set(
                    [filters[k], ...all.map((r) => r[k] || '—')].filter(
                      Boolean,
                    ),
                  ),
                ]
                  .sort()
                  .map((v) => [v, v]),
              ],
            ),
          ),
        ),
      !validRange
        ? h('p', { role: 'alert' }, tr('请检查起止日期'))
        : !result
          ? h('p', null, tr('加载中…'))
          : result.failed || result.unavailable
            ? h(
                'p',
                { role: 'alert' },
                tr(
                  official
                    ? '当前账号或 CLI 不提供用量统计'
                    : '无法读取本地用量记录',
                ),
              )
            : h(
                Fragment,
                null,
                h(
                  'small',
                  null,
                  tr(
                    official
                      ? '账号数据可能包含其他客户端，仅显示官方返回的日期。'
                      : '仅统计本插件观测到的用量，按本地日期归集。',
                  ),
                ),
                !rows.length
                  ? h(
                      Fragment,
                      null,
                      h('p', null, tr('所选范围内暂无用量记录')),
                      !!attempts.length &&
                        !official &&
                        h(UsageBreakdown, {
                          rows,
                          attempts,
                          label,
                          routes,
                          prices: config.prices,
                        }),
                    )
                  : h(
                      Fragment,
                      null,
                      usageTiles([
                        ['总 Token', usageNumber(total)],
                        ...(official
                          ? []
                          : [
                              ['输入 Token', usageNumber(input)],
                              [
                                '输出 Token',
                                usageNumber(usageSum(rows, 'output')),
                              ],
                              [
                                '缓存命中率',
                                cacheRatio({
                                  inputTokens: input,
                                  cachedInputTokens: cached,
                                }),
                              ],
                            ]),
                      ]),
                      !official &&
                        h(
                          'small',
                          null,
                          tr('缓存读取') +
                            ' · ' +
                            usageNumber(cached) +
                            '　' +
                            tr('缓存写入') +
                            ' · ' +
                            usageNumber(usageSum(rows, 'write')) +
                            '　' +
                            tr('推理 Token') +
                            ' · ' +
                            usageNumber(usageSum(rows, 'reasoning')),
                        ),
                      h(UsageTrend, { rows, from, to, chart }),
                      !official &&
                        priced.length > 0 &&
                        h(
                          'div',
                          { className: 'cx-flex' },
                          h(
                            'b',
                            null,
                            tr('预估费用') +
                              ' · ' +
                              usageMoney(usageSum(priced, 'estimatedUSD')),
                          ),
                          h(
                            'small',
                            null,
                            tr('已计价记录') +
                              ' ' +
                              priced.length +
                              ' / ' +
                              rows.length,
                          ),
                        ),
                      !official &&
                        h(
                          'section',
                          { className: 'cx-usage-panel-card' },
                          h(
                            'div',
                            { className: 'cx-flex' },
                            h('b', null, tr('用量排行')),
                            usageSelect('分组', rank, setRank, [
                              ['model', tr('模型')],
                              ['project', tr('项目')],
                              ['source', tr('来源')],
                              ['chat', tr('对话')],
                              ['account', tr('账号 / 渠道')],
                            ]),
                          ),
                          groups.map(([id, n]) =>
                            h(
                              'div',
                              { key: id, className: 'cx-usage-panel-rank' },
                              h('span', null, rank === 'chat' ? label(id) : id),
                              h(
                                'b',
                                null,
                                usageNumber(n) +
                                  ' · ' +
                                  ((n / total) * 100).toFixed(1) +
                                  '%',
                              ),
                              h('i', {
                                style: { width: (n / total) * 100 + '%' },
                              }),
                            ),
                          ),
                        ),
                      !official &&
                        h(UsageBreakdown, {
                          rows,
                          attempts,
                          label,
                          routes,
                          prices: config.prices,
                        }),
                    ),
                !official && h(UsagePrices, { config, update, routes }),
                old.length > 0 &&
                  h(
                    UsageDisclosure,
                    {
                      className: 'cx-usage-panel-card cx-snapshots',
                      title: tr('历史快照（无日期，不计入趋势）'),
                    },
                    h(
                      'ul',
                      null,
                      old.map((r, i) =>
                        h(
                          'li',
                          { key: i },
                          h('span', null, label(r.chat)),
                          h('small', null, r.source),
                          h('b', null, usageNumber(r.total) + ' Token'),
                        ),
                      ),
                    ),
                  ),
                official &&
                  h(
                    'p',
                    null,
                    tr('账号累计') + ' · ' + usageNumber(result.lifetime),
                  ),
              ),
    ),
  )
}
