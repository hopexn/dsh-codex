// The DSH workspace browser only accepts host session ids. Dock the Codex
// history view in Page, retaining the same tabs and commands as its popup.
const workspaceUnits = {
  now: '刚刚',
  minutes: '{n}分钟',
  hours: '{n}小时',
  days: '{n}天',
  months: '{n}个月',
  years: '{n}年',
}
// Older DSH clients have no relativeTime export. Match the workspace's
// compact buckets, including the 30-day month and 365-day year.
function fallbackAge(at, now) {
  const minutes = (now - at) / 60000
  for (const [size, unit] of [
    [365 * 1440, 'years'],
    [30 * 1440, 'months'],
    [1440, 'days'],
    [60, 'hours'],
    [1, 'minutes'],
  ])
    if (minutes >= size) return { unit, n: Math.floor(minutes / size) }
  return { unit: 'now', n: 0 }
}
function workspaceTime(row, visits, now = Date.now()) {
  const visit = visits?.[row.id]
  const at = Number.isFinite(visit) && visit > 0 ? visit : row.updatedAt
  if (!Number.isFinite(at) || at <= 0) return ''
  const { unit, n } =
    typeof ui.relativeTime === 'function'
      ? ui.relativeTime(at, now)
      : fallbackAge(at, now)
  if (language() === localeService.getSnapshot().active) {
    const key = 'time.' + unit
    const label = localeService.bind('workspace')(key, { n })
    if (label !== key) return label
  }
  return tr(workspaceUnits[unit], { n })
}

const timelineMinWidth = 300
const workspaceCss = `
.dscx .cx-ws-float {
  position:absolute; top:8px; inset-inline-start:8px; z-index:3;
  display:flex; border-radius:var(--row-radius); color:var(--ink);
  background:var(--dsw-specific-sidebar-fill,var(--card));
  box-shadow:0 0 0 1px var(--line),0 2px 8px var(--soft)
}
.dscx .cx-ws-float:has([aria-expanded=true]) { opacity:0; pointer-events:none }
.dscx .cx-ws-float ~ .cx-main .cx-find { padding-inline-start:max(var(--gutter),52px) }
.dscx .cx-ws-float ~ .cx-main .cx-turn-nav { max-height:min(420px,calc(100% - 92px)) }
.dscx .cx-ws-float ~ .cx-main:has(+ .cx-diff, + .cx-timeline-panel) { margin-top:46px }
@container cx (max-width:850px) {
  .dscx .cx-ws-float ~ .cx-main { margin-top:46px }
  .dscx .cx-ws-float ~ .cx-main .cx-turn-nav { max-height:min(420px,calc(100% - 24px)) }
  .dscx .cx-ws-float ~ .cx-main .cx-find { padding-inline-start:var(--gutter) }
  .dscx .cx-ws-float ~ .cx-diff { top:46px }
}
@container cx (max-width:768px) {
  .dscx .cx-ws-float ~ .cx-timeline-panel { top:46px }
}
.dscx .cx-ws-backdrop { position:absolute; inset:0; z-index:12 }
.dscx .cx-overlay.cx-history-popup { z-index:13; display:flex; flex-direction:column }
.dscx .cx-history-popup .cx-history-pane { padding:0; flex:1 1 auto; min-height:0; border:none; background:transparent }
.dscx .cx-history-pane {
  flex:0 0 auto; min-width:0; padding:8px 10px 12px;
  display:flex; flex-direction:column; border-inline-end:1px solid var(--line);
  background:var(--dsw-specific-sidebar-fill,var(--card));
}
.dscx .cx-workspace > .cx-history-pane { position:relative; max-width:50% }
.dscx .cx-ws-resize {
  position:absolute; inset-block:0; inset-inline-end:-5px; width:9px; z-index:3;
  cursor:col-resize; touch-action:none; user-select:none; outline:none
}
.dscx .cx-ws-resize::before, .dscx .cx-ws-resize::after {
  content:''; position:absolute; left:50%; transform:translateX(-50%); border-radius:4px
}
.dscx .cx-ws-resize::after { width:3px; height:36px; top:calc(50% - 18px); background:var(--line) }
.dscx .cx-ws-resize:is(:hover,:focus-visible,:active)::before {
  inset-block:0; width:2px; background:var(--dsw-alias-state-business-primary,var(--accent))
}
.dscx .cx-ws-resize:is(:hover,:focus-visible,:active)::after { width:5px; background:var(--dsw-alias-state-business-primary,var(--accent)) }
.dscx .cx-history-head { padding:0 3px 8px 8px; gap:2px }
.dscx .cx-history-head strong { font-size:1.07em; font-weight:560; margin-inline-end:auto }
.dscx .cx-history-head > button { width:32px; height:32px }
.dscx .cx-project-head > button, .dscx .cx-ws-action > button { min-height:28px }
.dscx .cx-ws-action > button { min-width:28px }
.dscx .cx-history-pane .cx-history-scroll { container:cxhistory / inline-size; min-height:0; overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin }
.dscx .cx-history-scroll:has(> [role=tabpanel]) { display:flex; flex-direction:column; overflow:hidden }
.dscx .cx-history-scroll > [role=tabpanel] { overflow:auto; overscroll-behavior:contain; scrollbar-width:thin }
/* Retain the full tab name for assistive technology at compact widths. */
.dscx .cx-history-tab [aria-hidden] { display:none }
.dscx .cx-history-tab > :first-child { overflow:hidden }
@container cxhistory (max-width:440px) {
  .dscx .cx-history-tab:not(:lang(zh)) > :first-child { position:absolute; width:1px; height:1px; clip-path:inset(50%) }
  .dscx .cx-history-tab:not(:lang(zh)) [aria-hidden] { display:inline }
}
@container cxhistory (max-width:280px) {
  .dscx .cx-history-tab > :first-child { position:absolute; width:1px; height:1px; clip-path:inset(50%) }
  .dscx .cx-history-tab [aria-hidden] { display:inline }
}
.dscx .cx-history-pane .cx-search { position:sticky; top:0; z-index:1; background:var(--dsw-specific-sidebar-fill,var(--card)); gap:4px }
.dscx .cx-history-popup .cx-search { background:var(--card) }
.dscx .cx-history-pane .cx-session-row:is(:hover,:focus-within) .cx-option small { display:none }
.dscx .cx-history-pane .cx-option time { flex:none; font-size:10px; white-space:nowrap }
.dscx .cx-history-pane .cx-project-group .cx-option { padding-inline-start:30px }
@media(hover:none) {
  .dscx .cx-history-pane .cx-session-row .cx-option { flex-wrap:wrap; row-gap:0; padding-inline:8px }
  .dscx .cx-history-pane .cx-session-row:not(:has(.cx-session-actions)) time { display:flex; width:100% }
}
.dscx .cx-history-pane .cx-session-row span.cx-flag { width:35px }
.dscx .cx-history-pane .cx-session-row:has(.cx-session-actions) .cx-flag:not([aria-expanded]) { display:none }
.dscx .cx-history-pane .cx-scope { flex-wrap:wrap }
/* Split the space left after history between the chat and Timeline. */
.dscx .cx-history-pane + .cx-main { min-width:0; container:cx / size; flex-grow:3 }
.dscx .cx-history-pane ~ .cx-timeline-panel { flex:2; min-width:${timelineMinWidth}px }
.dscx .cx-project-head.cx-group-title { gap:4px; padding:2px 6px 2px 3px }
.dscx .cx-project-head .cx-folder-icon { color:var(--muted); display:flex }
.dscx .cx-project-head:has([aria-current=true]) .cx-folder-icon { color:var(--dsw-alias-state-business-primary,var(--accent)) }
.dscx .cx-project-head .cx-folder-icon > svg + svg { display:none }
.dscx .cx-project-head:is(:hover,:focus-within) .cx-folder-icon > svg:first-child { display:none }
.dscx .cx-project-head:is(:hover,:focus-within) .cx-folder-icon > svg + svg { display:block }
.dscx .cx-project-head .cx-running { flex:none }
.dscx .cx-project-head:is(:hover,:focus-within) { background:var(--row-hover); border-radius:var(--row-radius) }
@media(hover:hover) {
  .dscx .cx-project-head:not(:hover,:focus-within) .cx-ws-action { position:absolute; opacity:0; pointer-events:none }
}
.cx-ws-action { display:inline-flex; flex:none }
.cx-ws-preview { max-height:min(54vh,440px); overflow:auto; overscroll-behavior:contain; color:var(--dsw-alias-label-primary) }
.cx-ws-path, .cx-ws-note { padding:4px 8px; font-size:12px; color:var(--dsw-alias-label-tertiary); overflow-wrap:anywhere }
.cx-ws-path { white-space:nowrap; text-overflow:ellipsis; overflow:hidden; direction:rtl; text-align:left }
.cx-ws-archive { display:flex; align-items:center; gap:6px; min-height:32px; padding-inline-start:24px; color:var(--dsw-alias-label-secondary) }
.cx-ws-preview .cx-ws-archive { padding-inline-start:6px }
.cx-ws-label { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:left }
`
const workspaceWidthKey = 'dsh.codex.workspace.width'
const workspaceMin = 264
const workspaceMax = 640
function savedWorkspaceWidth() {
  try {
    const value = Number(localStorage.getItem(workspaceWidthKey))
    if (
      Number.isInteger(value) &&
      value >= workspaceMin &&
      value <= workspaceMax
    )
      return value
  } catch {}
  return null
}
function useWorkspaceLayout(available, showTimeline) {
  const root = useRef(null)
  const opener = useRef(null)
  const restoreFocus = useRef(false)
  const [space, setSpace] = useState(0)
  const [preferred, setPreferred] = useState(savedWorkspaceWidth)
  const wide = space > 0
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('dsh.codex.workspace.collapsed') === '1'
    } catch {
      return false
    }
  })
  const [focus, setFocus] = useState(null)
  useLayoutEffect(() => {
    if (
      !ui.Button ||
      !ui.SegmentedTabs ||
      !ui.Menu ||
      !ui.Toast ||
      !ui.StateDot
    )
      return
    // The DSH right pane can change the available width without a window resize.
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width)
      setSpace(width >= 960 ? width : 0)
    })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (restoreFocus.current) {
      opener.current?.focus({ preventScroll: true })
      restoreFocus.current = false
    }
    if (!wide || !available || collapsed) setFocus(null)
  }, [wide, available, collapsed])
  function collapse(value) {
    setCollapsed(value)
    try {
      localStorage.setItem('dsh.codex.workspace.collapsed', value ? '1' : '0')
    } catch {}
  }
  // Match DSH's 400px conversation and 300px right panel where possible.
  // Constrain only the rendered width, never the saved divider position.
  const limit = showTimeline
    ? Math.max(workspaceMin, space - 400 - timelineMinWidth)
    : space
  const maxWidth = Math.min(workspaceMax, Math.floor(space / 2), limit)
  const width = Math.min(
    maxWidth,
    preferred ?? Math.max(320, Math.min(424, Math.round(space * 0.3))),
  )
  return {
    root,
    opener,
    focus,
    wide: wide && available,
    docked: wide && available && !collapsed,
    width,
    maxWidth,
    resize(value) {
      if (value === width) return
      setPreferred(value)
      try {
        if (value == null) localStorage.removeItem(workspaceWidthKey)
        else localStorage.setItem(workspaceWidthKey, String(value))
      } catch {}
    },
    open(hit) {
      collapse(false)
      setFocus((old) => ({ id: (old?.id || 0) + 1, hit }))
    },
    close() {
      restoreFocus.current = true
      collapse(true)
    },
  }
}

// DSH's frame owns the outer columns. Its drag handle is not exported,
// and DockSurface requires movable tabs. Resize only this inner split.
// Keep previews here so pointer moves don't rerender the list or chat.
function WorkspacePane({ pane, layout, popup, title, children }) {
  const id = useId()
  const drag = useRef(null)
  const [preview, setPreview] = useState(null)
  const clamp = (n) =>
    Math.max(workspaceMin, Math.min(layout.maxWidth, Math.round(n)))
  const width = clamp(preview ?? layout.width)
  const help = tr('拖动或按左右方向键调整宽度，双击或按 Enter 恢复默认宽度')
  function end(event) {
    if (drag.current?.id !== event.pointerId) return
    const start = drag.current
    drag.current = null
    setPreview(null)
    if (event.type === 'pointerup' && event.clientX !== start.x)
      layout.resize(clamp(start.width + event.clientX - start.x))
  }
  function resizeKey(event) {
    if (
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      drag.current
    )
      return
    const step = event.shiftKey ? 32 : 8
    const keys = {
      ArrowLeft: width - step,
      ArrowRight: width + step,
      Home: workspaceMin,
      End: layout.maxWidth,
      Enter: null,
    }
    if (!Object.hasOwn(keys, event.key)) return
    event.preventDefault()
    event.stopPropagation()
    const value = keys[event.key]
    layout.resize(value == null ? null : clamp(value))
  }
  return h(
    'aside',
    {
      id,
      ref: pane,
      className: 'cx-history-pane',
      style: popup ? undefined : { flexBasis: width },
      'aria-label': title,
      onKeyDown: popup ? undefined : (event) => navigateRows(event, 'history'),
    },
    children,
    !popup &&
      tip(
        help,
        h('div', {
          className: 'cx-ws-resize',
          role: 'separator',
          tabIndex: 0,
          title: help,
          'aria-label': tr('调整工作区宽度'),
          'aria-orientation': 'vertical',
          'aria-controls': id,
          'aria-valuemin': workspaceMin,
          'aria-valuemax': layout.maxWidth,
          'aria-valuenow': width,
          'aria-valuetext': width + ' px',
          onKeyDown: resizeKey,
          onDoubleClick: () => layout.resize(null),
          onPointerDown(event) {
            if (event.button !== 0 || !event.isPrimary || drag.current) return
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { id: event.pointerId, x: event.clientX, width }
          },
          onPointerMove(event) {
            const start = drag.current
            if (start?.id === event.pointerId)
              setPreview(clamp(start.width + event.clientX - start.x))
          },
          onPointerUp: end,
          onPointerCancel: end,
          onLostPointerCapture: end,
        }),
      ),
  )
}

function WorkspaceOpener({ layout, expanded, open }) {
  const label = tr('展开') + ' · ' + tr('Codex工作区')
  return tip(
    label,
    h(
      'span',
      { className: 'cx-ws-float', title: label },
      compactButton(
        {
          ref: layout.opener,
          'aria-label': label,
          'aria-expanded': expanded,
          'aria-haspopup': layout.wide ? undefined : 'dialog',
          style: { width: 34, height: 34, padding: 0 },
          onClick: open,
        },
        icon('panelLeft', 18),
      ),
    ),
  )
}

const workspaceRunning = (row) =>
  activeStatus(row) ||
  ['starting', 'running', 'stopping'].includes(row.handoffStatus)

const workspaceFilterKey = 'dsh.codex.workspace.filter'
function savedWorkspaceFilter() {
  try {
    const filter = localStorage.getItem(workspaceFilterKey)
    if (filter === 'show' || filter === 'only') return filter
  } catch {}
  return 'default'
}
function WorkspaceFilter({ value, change }) {
  const [open, setOpen] = useState(false)
  const label = tr('筛选会话')
  const item = (id, label, glyph) => ({
    id,
    label,
    icon: glyph && h(glyph, { size: 16 }),
  })
  return h(ui.Menu, {
    portal: true,
    dense: true,
    open,
    selectedId: value,
    align: 'end',
    items: [
      item('default', tr('隐藏已归档'), ui.IconArchiveOffOutlineRegular),
      item('show', tr('全部对话（显示已归档）'), ui.IconQueueOutlineRegular),
      item('only', tr('仅显示已归档'), ui.IconArchiveCheckOutlineRegular),
    ],
    onSelect(id) {
      setOpen(false)
      change(id)
    },
    onClose: () => setOpen(false),
    anchor: tip(
      label,
      h(
        ui.Button,
        {
          size: 'sm',
          'aria-label': label,
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          'aria-pressed': value !== 'default',
          onClick: () => setOpen(!open),
        },
        value !== 'default'
          ? icon('archive', 16)
          : ui.IconSlidersTwoOutlineRegular
            ? h(ui.IconSlidersTwoOutlineRegular, { size: 16 })
            : icon('more', 16),
      ),
    ),
  })
}
function workspaceDot(running) {
  return (
    running &&
    h(
      'span',
      {
        role: 'img',
        'aria-label': tr('执行中'),
        style: { display: 'inline-flex' },
      },
      h(ui.StateDot, { state: 'ongoing' }),
    )
  )
}
function workspaceAction(label, name, glyph, onClick, disabled, text) {
  return tip(
    label,
    h(
      'span',
      { className: 'cx-ws-action', title: label },
      compactButton(
        { disabled, 'aria-label': label + ' · ' + name, onClick },
        text ? h(Fragment, null, glyph, label) : glyph,
      ),
    ),
  )
}
function WorkspaceHistory({
  layout,
  popup,
  close,
  located,
  drafts,
  hasImages,
  pick,
  pending,
  ...history
}) {
  const root = useRef(null)
  const [filter, setFilter] = useState(savedWorkspaceFilter)
  const [notice, showNotice] = useState(null)
  const sequence = useRef(0)
  const focus = popup ? null : layout.focus
  useLayoutEffect(() => {
    if (!focus) return
    const selected = root.current.querySelector(
      '.cx-search-hit[aria-current=true]',
    )
    const target = selected || root.current.querySelector('.cx-search input')
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
  }, [focus])
  function chooseFilter(value) {
    setFilter(value)
    try {
      localStorage.setItem(workspaceFilterKey, value)
    } catch {}
  }
  function notify(text, undo, error = false) {
    showNotice({ key: ++sequence.current, text, undo, error })
  }
  async function quick(row) {
    if (pending) return
    const { project, id, archived } = row
    const draft = drafts[id]
    if (
      !archived &&
      (draft?.prompt ||
        draft?.previous ||
        draft?.comments?.length ||
        draft?.editTurn ||
        hasImages(id))
    )
      return notify(tr('请先处理此会话的草稿再归档。'), null, true)
    try {
      const result = await history.manage(
        archived ? 'unarchive' : 'archive',
        row,
        true,
      )
      if (!result) return
      notify(
        archived ? tr('已解归档。') : tr('会话已归档。'),
        result.undoArchive && {
          project,
          id: result.undoArchive,
          archived: true,
        },
      )
    } catch (e) {
      notify(e.message, null, true)
      for (const changed of historyChanges) changed(project)
    }
  }
  const title = tr('Codex工作区')
  const closeLabel = tr('收起') + ' · ' + title
  const canArchive =
    !history.data.legacy &&
    ui.Button &&
    ui.Menu &&
    ui.Toast &&
    (!popup || ui.useModalLayer)
  return h(
    WorkspacePane,
    { pane: root, layout, popup, title },
    h(
      'div',
      { className: 'cx-history-head cx-flex' },
      h('strong', null, title),
      compactButton(
        {
          disabled: pending,
          onClick: pick,
          title: tr('添加项目'),
          'aria-label': tr('添加项目'),
        },
        icon('plus', 16),
      ),
      compactButton(
        {
          onClick: close,
          title: closeLabel,
          'aria-label': closeLabel,
        },
        icon('panelLeft', 16),
      ),
    ),
    h(
      ui.HoverCardGroup || 'div',
      { className: 'cx-history-scroll' },
      h(Options, {
        ...history,
        key: focus?.id,
        menu: popup || {
          key: 'history',
          hit: focus?.hit === located ? located : undefined,
        },
        workspace: {
          filter: canArchive ? filter : 'default',
          current: history.project,
          selected: history.session?.id,
          chooseFilter,
          pending,
          quick: canArchive && quick,
          select: history.select,
        },
      }),
    ),
    notice &&
      h(ui.Toast, {
        key: notice.key,
        text: notice.text,
        tone: notice.error ? undefined : 'success',
        actions: notice.undo
          ? [{ label: tr('撤销'), onClick: () => quick(notice.undo) }]
          : undefined,
        onDone: () => showNotice(null),
      }),
  )
}
function WorkspaceArchives({ state, project, preview, page, showEmpty }) {
  const { historyData, paging, setPageCursor, reset } = page
  const rows = preview ? historyData?.threads || [] : page.matches
  return h(
    Fragment,
    null,
    rows.map((row) =>
      h(
        'div',
        { key: row.id, className: 'cx-ws-archive' },
        icon('archive', 14),
        h(
          'span',
          {
            className: 'cx-ws-label',
            title: row.title + ' · ' + workspaceTime(row),
          },
          row.title,
        ),
        workspaceAction(
          tr('解归档'),
          row.title,
          ui.IconUnarchiveOutlineRegular
            ? h(ui.IconUnarchiveOutlineRegular, { size: 14 })
            : icon('reset', 14),
          () => state.quick({ ...row, project, archived: true }),
          state.pending || paging,
          true,
        ),
      ),
    ),
    !rows.length &&
      (showEmpty || !historyData || historyData.error) &&
      h(
        'div',
        { className: 'cx-ws-note' },
        !historyData
          ? tr('正在读取本机历史…')
          : historyData.error ||
              (state.query && !preview && tr('没有匹配的结果')) ||
              (state.filter === 'show' && !preview
                ? tr('还没有会话')
                : tr('这个项目还没有归档会话')),
      ),
    (historyData?.error || historyData?.nextCursor) &&
      atom(
        ui.Button,
        {
          size: 'sm',
          disabled: paging || state.pending,
          onClick: historyData.error
            ? reset
            : () => setPageCursor(historyData.nextCursor),
        },
        historyData.error ? tr('重试') : tr('加载更多会话'),
      ),
  )
}

// HoverCard mounts its portal content only after the dwell delay. Share a
// single archive page with the expanded tree instead of opening two CLIs.
function WorkspacePreview({ visible, children }) {
  useEffect(() => {
    visible(true)
    return () => visible(false)
  }, [visible])
  return h('div', { className: 'cx-ws-preview', lang: language() }, children)
}

function SessionProject({
  path,
  name,
  closed,
  toggle,
  count,
  sessions,
  active,
  workspace,
  children,
}) {
  const [preview, setPreview] = useState(false)
  const [visible, setVisible] = useState(false)
  const ref = useRef(null)
  const archives =
    !!workspace.quick && !closed && workspace.filter !== 'default'
  // Only visible projects need a CLI history request, even when the saved
  // filter shows archived conversations for a long list of projects.
  useEffect(() => {
    if (!archives) {
      setVisible(false)
      return
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      // Keep loaded rows at their original height while scrolling past them.
      setVisible(true)
      observer.disconnect()
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [archives])
  const page = useHistoryPage(
    workspace.quick && (preview || (archives && visible)) ? path : null,
    true,
  )
  const matches = (page.historyData?.threads || []).filter(
    (row) =>
      path.toLowerCase().includes(workspace.query) ||
      row.title.toLowerCase().includes(workspace.query),
  )
  const countLabel =
    workspace.filter === 'default'
      ? sessions.length
      : archives && page.historyData?.threads
        ? (workspace.filter === 'only' ? 0 : sessions.length) +
          matches.length +
          (page.historyData.nextCursor ? '+' : '')
        : null
  const current = workspace.current === path
  const foldLabel = (closed ? tr('展开') : tr('收起')) + ' · ' + name
  const anchor = h(
    'div',
    { className: 'cx-project-head cx-group-title cx-flex' },
    compactButton(
      {
        'aria-label': foldLabel,
        'aria-expanded': !closed,
        title: foldLabel,
        onClick: toggle,
        style: { width: 26, padding: 0 },
      },
      h(
        'span',
        { className: 'cx-folder-icon' },
        icon(closed ? 'folderClosed' : 'folder', 16),
        icon(closed ? 'right' : 'chevron', 16),
      ),
    ),
    compactButton(
      {
        title: path,
        'aria-label': name,
        'aria-current': current || undefined,
        disabled: workspace.pending,
        style: {
          flex: 1,
          minWidth: 0,
          paddingInline: 0,
          justifyContent: 'flex-start',
          fontSize: 'inherit',
        },
        onClick: () => {
          if (closed) toggle()
          workspace.select(path, current ? workspace.selected : '')
        },
      },
      h('span', { className: 'cx-crop' }, rowTitle(name)),
    ),
    count > 0 && h('span', { className: 'cx-running' }, count + tr(' 未读')),
    countLabel != null && h('time', null, countLabel),
    ui.StateDot && workspaceDot(active.some(workspaceRunning)),
    workspaceAction(
      tr('新会话'),
      name,
      icon('compose', 16),
      () => {
        if (closed) toggle()
        workspace.select(path)
      },
      workspace.pending,
    ),
  )
  const archived = (hover) =>
    h(WorkspaceArchives, {
      state: workspace,
      project: path,
      preview: hover,
      page: { ...page, matches },
      showEmpty: hover || workspace.filter === 'only' || !sessions.length,
    })
  return h(
    'section',
    { ref, className: 'cx-project-group', role: 'group', 'aria-label': name },
    ui.Button && ui.StateDot && ui.HoverCard && ui.MenuGroup
      ? h(ui.HoverCard, {
          anchor,
          grouped: true,
          surface: 'theme',
          openDelayMs: 800,
          content: h(
            WorkspacePreview,
            { visible: setPreview },
            h(
              'div',
              { className: 'cx-ws-path', title: path },
              h('bdi', null, path),
            ),
            h(
              ui.MenuGroup,
              { label: tr('活跃对话') },
              active.length
                ? active.map((row) =>
                    h(
                      ui.Button,
                      {
                        key: row.id,
                        size: 'sm',
                        style: { width: '100%' },
                        disabled: workspace.pending,
                        'aria-label': row.title,
                        onClick: () => workspace.select(path, row.id),
                      },
                      h('span', { className: 'cx-ws-label' }, row.title),
                      workspaceDot(workspaceRunning(row)),
                    ),
                  )
                : h('div', { className: 'cx-ws-note' }, tr('还没有会话')),
            ),
            workspace.quick &&
              h(ui.MenuGroup, { label: tr('已归档') }, archived(true)),
          ),
        })
      : anchor,
    children,
    archives && archived(false),
  )
}
