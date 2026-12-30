const readKey = 'dsh.codex.read.v1'
const visitKey = 'dsh.codex.workspace.visits.v1'
const relationLabels = { side: '侧聊', fork: '分支', edit: '重发' }
const activeStatus = (s) => ['running', 'stopping'].includes(s.status)
function sessionTimes(key) {
  try {
    const stored = JSON.parse(localStorage.getItem(key))
    if (stored && typeof stored === 'object' && !Array.isArray(stored))
      return stored
  } catch {}
  return {}
}
function useReadState(list, openedId, atEnd) {
  const [seen, setSeen] = useState(() => sessionTimes(readKey))
  const [visits, setVisits] = useState(() => sessionTimes(visitKey))
  const [visible, setVisible] = useState(!document.hidden)
  const visibleId = atEnd && openedId
  const lastOpen = useRef('')
  const started = useRef(Date.now())
  useEffect(() => {
    const update = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  // A visit is a foreground navigation, independent of task updates, scroll
  // position and manual read marks. Keep just local IDs and timestamps.
  useEffect(() => {
    if (!visible || !openedId) return
    const stored = sessionTimes(visitKey)
    const next = {}
    for (const { id } of list) {
      const stamp = stored[id] ?? visits[id]
      if (Number.isFinite(stamp) && stamp > 0) next[id] = stamp
    }
    next[openedId] = Date.now()
    setVisits(next)
    try {
      localStorage.setItem(visitKey, JSON.stringify(next))
    } catch {}
  }, [visible, openedId])
  useEffect(() => {
    if (!list.length) return
    const opened = visible && list.find((s) => s.id === visibleId)
    const stamp =
      opened && !activeStatus(opened)
        ? opened.id + '/' + opened.updatedAt
        : ''
    const justOpened = stamp && stamp !== lastOpen.current
    lastOpen.current = stamp
    setSeen((old) => {
      const next = {}
      let changed = Object.keys(old).length !== list.length
      for (const s of list) {
        const baseline =
          activeStatus(s) || s.updatedAt >= started.current
            ? 0
            : s.updatedAt
        next[s.id] =
          justOpened && s.id === visibleId
            ? s.updatedAt
            : (old[s.id] ?? baseline)
        if (next[s.id] !== old[s.id]) changed = true
      }
      return changed ? next : old
    })
  }, [visible, visibleId, list])
  useEffect(() => {
    if (Object.keys(seen).length) {
      try {
        localStorage.setItem(readKey, JSON.stringify(seen))
      } catch {}
    }
  }, [seen])
  return {
    visits,
    unread: (s) =>
      !activeStatus(s) && seen[s.id] != null && seen[s.id] !== s.updatedAt,
    mark: (s, read) =>
      setSeen((old) => ({ ...old, [s.id]: read ? s.updatedAt : -1 })),
  }
}
let hostContext
let tracked = new Map()
function reportTasks(list, visibleId, fallback) {
  const next = new Map()
  const alerts = []
  for (const row of list) {
    const prior = tracked.get(row.id)
    const needs = row.approvalsWaiting
      ? 'approval'
      : row.needsInput
        ? 'question'
        : ''
    if (activeStatus(row)) next.set(row.id, needs)
    if (row.id === visibleId && !document.hidden) continue
    const finished =
      prior !== undefined && ['done', 'failed'].includes(row.status)
    if (finished || (needs && prior !== needs)) alerts.push(row)
  }
  tracked = next
  if (!alerts.length || !preferences.taskNotices) return
  const text = alerts
    .map(
      (row) => 'Codex · ' + taskLabel(row) + ' · ' + row.title.slice(0, 50),
    )
    .join(' / ')
  const menus = hostContext?.get?.('contextMenus')
  if (menus?.notify)
    menus.notify(
      text,
      alerts.every((row) => row.status === 'done'),
    )
  else fallback?.(text)
}
// The native shell overlay outlives Page. Stop checking once every
// known task has ended, and never retrieve conversation text here.
function useBackgroundTasks(active) {
  useEffect(() => {
    if (active || !tracked.size) return
    let timer
    const controller = new AbortController()
    async function tick() {
      try {
        const r = await fetch('api/codex?summary=1', {
          signal: controller.signal,
          cache: 'no-store',
        })
        if (r.ok) {
          const data = await r.json()
          if (!controller.signal.aborted) reportTasks(data.list, '')
        }
      } catch {}
      if (tracked.size && !controller.signal.aborted)
        timer = setTimeout(tick, document.hidden ? 10000 : 2500)
    }
    tick()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [active])
}
function taskLabel(s) {
  if (s.approvalsWaiting) return tr('待审批')
  if (s.questions || s.needsInput) return tr('待回答')
  if (s.handoffStatus === 'blocked') return tr('DSH 任务受阻')
  if (s.handoffStatus === 'waiting') return tr('DSH 等待处理')
  if (['running', 'starting', 'stopping'].includes(s.handoffStatus))
    return tr('DSH 执行中')
  if (!activeStatus(s) && s.handoffStatus === 'ready') return tr('待验收')
  if (!activeStatus(s) && s.handoffStatus === 'changes') return tr('待返工')
  if (s.queuePaused && !activeStatus(s)) return tr('队列已暂停')
  return tr(statuses[s.status]) || ''
}
const delegationName = (task) =>
  task.kind === 'review' ? tr('DSH 审查') : tr('DSH 委派')
const delegationHint = (task) =>
  task && delegationName(task) + ' ' + task.taskId.slice(0, 8)
function delegationSummary(s) {
  const task = s.delegation
  if (!task) return
  return task.status === s.status
    ? delegationHint(task)
    : delegationHint(task) + ' ' + tr(statuses[task.status])
}
const copyTaskLabel = '复制 DSH 任务 ID'

// A later turn started from this panel can have a different status.
// Keep the latest DSH task's receipt separate from the live turn.
function Delegation({ task, show }) {
  return h(
    'div',
    { className: 'cx-flex cx-delegation' },
    icon('chat', 15),
    h(
      'span',
      { className: 'cx-crop' },
      !activeStatus(task) && tr('最近的 '),
      delegationName(task),
    ),
    h(
      'span',
      { className: statusClass(task.status) },
      tr(statuses[task.status]),
    ),
    h(
      Copy,
      {
        text: task.taskId,
        label: tr(copyTaskLabel),
        key: task.taskId,
        onFailure: () => show('status'),
      },
      h('code', { title: task.taskId }, task.taskId.slice(0, 8)),
    ),
  )
}
function taskGroups(list, unread) {
  const groups = new Map(
    [
      tr('待审批'),
      tr('待回答'),
      tr('执行中'),
      tr('DSH 执行中'),
      tr('DSH 等待处理'),
      tr('DSH 任务受阻'),
      tr('待验收'),
      tr('待返工'),
      tr('队列已暂停'),
      tr('执行失败'),
      tr('已完成未读'),
      tr('已停止'),
    ].map((name) => [name, []]),
  )
  for (const s of list) {
    if (
      !s.needsInput &&
      !activeStatus(s) &&
      !s.queuePaused &&
      !unread(s) &&
      ![
        'blocked',
        'waiting',
        'starting',
        'running',
        'stopping',
        'ready',
        'changes',
      ].includes(s.handoffStatus)
    )
      continue
    const name = taskLabel(s)
    groups
      .get(
        name === tr('已完成')
          ? tr('已完成未读')
          : name === tr('正在停止')
            ? tr('执行中')
            : name,
      )
      ?.push(s)
  }
  return [...groups].filter(([, rows]) => rows.length)
}
function TaskList({ groups, data, select, session }) {
  return h(
    Fragment,
    null,
    !groups.length &&
      h('div', { className: 'cx-empty' }, tr('没有运行中的任务或未读结果')),
    groups.map(([name, rows]) =>
      h(
        ui.MenuGroup || 'section',
        ui.MenuGroup
          ? { key: name, label: name + ' ' + rows.length }
          : { key: name, className: 'cx-task-group' },
        !ui.MenuGroup &&
          h(
            'div',
            { className: 'cx-group-title' },
            name + ' ' + rows.length,
          ),
        rows.map((s) => {
          const hint = [
            s.project,
            s.title,
            delegationSummary(s),
            s.approvalsWaiting && tr('待审批 ') + s.approvalsWaiting,
            s.questions && tr('待回答 ') + s.questions,
            s.queueCount &&
              (s.queuePaused ? tr('已暂停 ') : tr('排队中 ')) +
                s.queueCount,
            s.status === 'stopping' && tr('正在停止'),
          ]
            .filter(Boolean)
            .join(' · ')
          return option(
            s.approvalsWaiting
              ? 'shield'
              : s.questions
                ? 'chat'
                : s.queuePaused
                  ? 'pause'
                  : s.status === 'failed'
                    ? 'alert'
                    : 'terminal',
            s.title,
            projectLabel(s.project, data.projects),
            session?.id === s.id,
            () => select(s.project, s.id),
            s.id,
            timeLabel(s.updatedAt),
            hint,
          )
        }),
      ),
    ),
  )
}

function SessionActions({ row, manage }) {
  const [open, setOpen] = useState(false)
  const disabled = activeStatus(row) || !!row.queueCount
  const label = disabled ? tr('请等待任务结束并清空队列') : tr('管理会话')
  return h(
    Fragment,
    null,
    open &&
      !disabled &&
      h(
        'div',
        { className: 'cx-session-actions cx-flex' },
        (row.resumable === false ? ['delete'] : ['archive', 'delete']).map(
          (action) =>
            h(
              'button',
              {
                type: 'button',
                key: action,
                className: action === 'delete' ? 'cx-danger' : '',
                onClick: () => {
                  setOpen(false)
                  manage(action, row)
                },
              },
              icon(action === 'delete' ? 'trash' : 'archive', 15),
              action === 'delete' ? tr('删除会话') : tr('归档'),
            ),
        ),
      ),
    h(
      'button',
      {
        type: 'button',
        className: 'cx-flag',
        disabled,
        title: label,
        'aria-label': label + ' · ' + row.title,
        'aria-expanded': open && !disabled,
        onClick: () => setOpen(!open),
      },
      icon(open && !disabled ? 'close' : 'more', 17),
    ),
  )
}

function SessionGroups({
  workspace,
  rows,
  data,
  select,
  session,
  readState,
  pin,
  manage,
}) {
  const [collapsed, setCollapsed] = useState([])
  const byId = new Map(data.list.map((s) => [s.id, s]))
  const groups = new Map()
  const sorted = [...rows].sort(
    (a, b) =>
      Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt,
  )
  for (const row of sorted) {
    if (!groups.has(row.project)) groups.set(row.project, [])
    groups.get(row.project).push(row)
  }
  for (const path of workspace.projects) {
    if (
      !groups.has(path) &&
      (!workspace.query ||
        path.toLowerCase().includes(workspace.query) ||
        workspace.filter !== 'default')
    )
      groups.set(path, [])
  }
  if (!groups.size)
    return h(
      'div',
      { className: 'cx-empty' },
      workspace.query ? tr('没有匹配的结果') : tr('还没有打开过的项目'),
    )
  return [...groups].map(([path, sessions]) => {
    const closed = collapsed.includes(path)
    return h(
      SessionProject,
      {
        key: path,
        path,
        name: projectLabel(path, data.projects),
        closed,
        toggle: () =>
          setCollapsed((old) =>
            closed ? old.filter((p) => p !== path) : [...old, path],
          ),
        count:
          workspace.filter === 'only'
            ? 0
            : sessions.filter(readState.unread).length,
        sessions,
        active: workspace.query
          ? data.list.filter((s) => s.project === path)
          : sessions,
        workspace,
      },
      !closed &&
        workspace.filter !== 'only' &&
        sessions.map((s) => {
          const unread = readState.unread(s)
          const parent = byId.get(s.parentId)
          const relation =
            s.relation &&
            tr(relationLabels[s.relation]) +
              (parent ? tr('自「{title}」', { title: parent.title }) : '')
          const hint = [
            delegationSummary(s),
            s.delegation && s.delegation.status !== s.status
              ? tr('会话') + taskLabel(s)
              : taskLabel(s),
            relation,
          ]
            .filter(Boolean)
            .join(' · ')
          const pinLabel = s.pinned ? tr('取消置顶') : tr('置顶')
          const readLabel = unread ? tr('标为已读') : tr('标为未读')
          const meta = [
            s.status !== 'done' || s.queuePaused ? taskLabel(s) : '',
            s.delegation && delegationName(s.delegation),
          ]
            .filter(Boolean)
            .join(' · ')
          return h(
            'div',
            { key: s.id, className: 'cx-session-row cx-flex' },
            option(
              s.relation && 'branch',
              s.title,
              meta,
              s.id === session?.id,
              () => select(s.project, s.id),
              s.id,
              h(
                Fragment,
                null,
                unread &&
                  h('i', {
                    className: 'cx-dot cx-unread',
                    title: tr('未读'),
                  }),
                s.pinned && icon('pin', 14),
                workspaceTime(s, readState.visits),
              ),
              path + ' · ' + s.title + ' · ' + hint,
            ),
            !activeStatus(s) &&
              h(
                'button',
                {
                  type: 'button',
                  className: 'cx-flag',
                  'aria-label': readLabel + ' · ' + s.title,
                  title: readLabel,
                  'aria-pressed': unread,
                  onClick: () => readState.mark(s, unread),
                },
                unread
                  ? h('i', { className: 'cx-dot' })
                  : icon('unread', 14),
              ),
            h(
              'button',
              {
                type: 'button',
                className: 'cx-flag',
                'aria-label': pinLabel + ' · ' + s.title,
                title: pinLabel,
                'aria-pressed': !!s.pinned,
                onClick: () => pin(s),
              },
              icon('pin', 15),
            ),
            workspace.quick &&
              s.resumable &&
              !workspaceRunning(s) &&
              !s.queueCount &&
              h(
                'span',
                { className: 'cx-flag' },
                workspaceAction(
                  tr('归档'),
                  s.title,
                  icon('archive', 15),
                  () => workspace.quick(s),
                  workspace.pending,
                ),
              ),
            !data.legacy && h(SessionActions, { row: s, manage }),
          )
        }),
    )
  })
}

function RecentSessions({ data, pending, select, all, readState }) {
  const recent = data.list
    .filter((s) => data.projects.includes(s.project))
    .sort(
      (a, b) =>
        Number(!!b.pinned) - Number(!!a.pinned) ||
        (b.updatedAt || 0) - (a.updatedAt || 0),
    )
    .slice(0, 4)
  if (!recent.length) return null
  return h(
    'section',
    { className: 'cx-recent', 'aria-label': tr('最近会话') },
    h(
      'div',
      { className: 'cx-flex cx-recent-head' },
      tr('最近会话'),
      h(
        'button',
        {
          type: 'button',
          disabled: pending,
          onClick: all,
          'aria-label': tr('查看全部历史会话'),
        },
        tr('全部'),
        icon('right', 13),
      ),
    ),
    recent.map((s) => {
      const active = ['running', 'stopping'].includes(s.status)
      const project = projectLabel(s.project, data.projects)
      const title = s.title || tr('未命名会话')
      const status = taskLabel(s)
      const tooltip = [
        title,
        delegationSummary(s),
        s.project,
        accessLabel(s.write),
        status,
      ]
        .filter(Boolean)
        .join(' · ')
      return h(
        'button',
        {
          key: s.id,
          className: 'cx-recent-row',
          type: 'button',
          title: tooltip,
          'aria-label': tooltip,
          disabled: pending,
          onClick: () => select(s.project, s.id),
        },
        s.write === 'full'
          ? h('span', { className: 'cx-full' }, icon('unlock', 16))
          : icon(s.pinned ? 'pin' : s.relation ? 'branch' : 'chat', 16),
        h(
          'span',
          { className: 'cx-crop cx-recent-title' },
          readState.unread(s) &&
            h('i', { className: 'cx-dot cx-unread', title: tr('未读') }),
          s.delegation &&
            h(
              'span',
              { className: 'cx-origin' },
              delegationName(s.delegation),
            ),
          rowTitle(title),
        ),
        h(
          'span',
          { className: 'cx-flex cx-recent-project' },
          icon('folder', 14),
          h('span', { className: 'cx-crop' }, project),
        ),
        h(
          'time',
          null,
          active
            ? h('span', { className: 'cx-running' }, status)
            : timeLabel(s.updatedAt),
        ),
      )
    }),
  )
}

function navigateRows(e, key) {
  if (
    e.nativeEvent.isComposing ||
    e.keyCode === 229 ||
    e.altKey ||
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey
  )
    return
  const selector = {
    add: 'button:enabled',
    model: '.cx-model-list button:enabled',
    group: '.cx-option:enabled',
    git: '.cx-option:enabled',
    history: '.cx-option:enabled',
    tasks: '.cx-option:enabled',
    access: '.cx-option:enabled',
  }[key]
  if (!selector || !['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) return
  const search = e.target.matches('.cx-search input')
  if (!search && !e.target.matches(selector)) return
  const rows = Array.from(e.currentTarget.querySelectorAll(selector))
  if (!rows.length) return
  if (e.key === 'Enter') {
    if (!search) return
    e.preventDefault()
    e.stopPropagation()
    rows[0].click()
    return
  }
  e.preventDefault()
  e.stopPropagation()
  const index = rows.indexOf(e.target)
  const next = index + (e.key === 'ArrowDown' ? 1 : -1)
  const field = e.currentTarget.querySelector('.cx-search input')
  const row =
    index === -1
      ? e.key === 'ArrowDown'
        ? rows[0]
        : rows.at(-1)
      : rows[next] || field || rows[(next + rows.length) % rows.length]
  row.focus({ preventScroll: true })
  row.scrollIntoView({ block: 'nearest' })
}

// The panel can be narrower than the browser when another DSH pane is open.
function Popup({ menu, close, children }) {
  const pop = useRef(null)
  // The compact workspace can open DSH menus, hover cards and confirmations
  // outside this DOM node. Give the host focus and Escape ownership there.
  const workspace = menu.key === 'history'
  const modal = workspace && !!ui.useModalLayer
  ui.useModalLayer?.(pop, modal, close)
  useLayoutEffect(() => {
    const el = pop.current,
      anchor = menu.target,
      root = el.parentElement
    function place() {
      const rect = root.getBoundingClientRect(),
        button = (
          ['commands', 'add', 'files'].includes(menu.key)
            ? anchor.form
            : anchor
        ).getBoundingClientRect()
      // The compact workspace takes the place of its floating opener.
      const inset = workspace ? 8 : 10
      const gap = menu.key === 'commands' ? 4 : 6
      const left = button.left - rect.left,
        below = (workspace ? button.top : button.bottom + gap) - rect.top,
        above = rect.bottom - button.top + gap
      // Keep the Git settings above the draft when the two rows fit.
      const up =
        above < below || (menu.key === 'git' && rect.height - above >= 195)
      const width = Math.min(
        rect.width - 2 * inset,
        {
          commands: button.width,
          files: Math.min(button.width, 500),
          group: 350,
          git: 288,
          history: 440,
          tasks: 368,
          model: 330,
          access: 300,
          settings: 320,
          usage: 314,
          add: anchor.form?.getBoundingClientRect().width || 420,
        }[menu.key],
      )
      el.style.width = width + 'px'
      el.style.left =
        Math.max(
          inset,
          Math.min(
            ['settings', 'model', 'tasks'].includes(menu.key)
              ? button.right - rect.left - width
              : menu.key === 'git'
                ? left + button.width - width + 24
                : menu.key === 'usage'
                  ? left + (button.width - width) / 2
                  : left,
            rect.width - width - inset,
          ),
        ) + 'px'
      el.style.maxHeight =
        Math.min(
          { commands: 400, files: 329, usage: 650 }[menu.key] || 430,
          Math.max(0, rect.height - (up ? above : below) - inset),
        ) + 'px'
      el.style.top = up ? 'auto' : below + 'px'
      el.style.bottom = up ? above + 'px' : 'auto'
    }
    function dismiss(e) {
      if (!el.contains(e.target) && !anchor.contains(e.target)) close()
    }
    function escape(e) {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault()
        e.stopPropagation()
        close()
        anchor.focus()
      }
    }
    const observer = new ResizeObserver(place)
    observer.observe(root)
    observer.observe(anchor)
    if (menu.key === 'commands') observer.observe(anchor.form)
    place()
    const selectedHit = el.querySelector(
      '.cx-search-hit[aria-current="true"]',
    )
    const initial =
      selectedHit ||
      el.querySelector('input[type=range]:enabled, .cx-search input') ||
      el.querySelector('.cx-choose') ||
      el.querySelector('button:enabled') ||
      el
    if (menu.key !== 'commands' && !menu.inline)
      initial.focus({ preventScroll: true })
    selectedHit?.scrollIntoView({ block: 'nearest' })
    if (!modal) {
      document.addEventListener('pointerdown', dismiss, true)
      document.addEventListener('focusin', dismiss, true)
      document.addEventListener('keydown', escape, true)
    }
    root.addEventListener('scroll', place, true)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss, true)
      document.removeEventListener('keydown', escape, true)
      root.removeEventListener('scroll', place, true)
    }
  }, [menu.key, menu.target, menu.inline, modal])
  return h(
    ui.MenuSurface || 'div',
    {
      ref: pop,
      onKeyDown: (event) => navigateRows(event, menu.key),
      tabIndex: -1,
      className:
        'cx-overlay ' +
        ({
          history: 'cx-history-popup',
          git: 'cx-git',
          commands: 'cx-commands',
          add: 'cx-add',
          files: 'cx-files',
          model: 'cx-models',
          settings: 'cx-settings',
          usage: 'cx-stats',
        }[menu.key] || ''),
      role: 'dialog',
      'aria-modal': modal || undefined,
      'aria-label': menu.label,
    },
    children,
  )
}

function ScrollingTitle({ title }) {
  const ref = useRef(null)
  const hover = ui.useHoverMarquee(ref)
  return h(ui.MarqueeText, { ref, ...hover }, title)
}
function rowTitle(title) {
  return ui.MarqueeText && ui.useHoverMarquee
    ? h(ScrollingTitle, { title })
    : title
}
function option(
  glyph,
  title,
  hint,
  checked,
  click,
  key = title,
  time = null,
  tooltip,
) {
  return h(
    'button',
    {
      key,
      className: 'cx-option',
      type: 'button',
      onClick: click,
      title: tooltip || hint || title,
      'aria-current': checked,
    },
    glyph && icon(glyph),
    h(
      'span',
      null,
      h(
        'span',
        { className: 'cx-crop', style: { display: 'block' } },
        time ? rowTitle(title) : title,
      ),
      hint && h('small', { className: 'cx-crop' }, hint),
    ),
    time ? h('time', null, time) : checked && icon('check', 16),
  )
}
