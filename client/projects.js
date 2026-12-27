const recentKey = 'dsh.codex.projects.v1'
function loadProjects() {
  try {
    const saved = JSON.parse(localStorage.getItem(recentKey))
    if (Array.isArray(saved))
      return saved.filter((p) => typeof p === 'string')
  } catch {}
  return []
}
function openedProjects(data, recent) {
  const available = new Set(data.projects)
  return [
    ...new Set([...recent, ...data.list.map((s) => s.project)]),
  ].filter((path) => available.has(path))
}

// Both picker slots and the older sidebar flow portal to the body. DSH
// exposes no footer slot, so match the hidden-files toggle, spacer and
// final pair without relying on translations or generated class names.
const directoryFooter =
  '[role="dialog"][aria-modal="true"] div:last-child:has(> button[aria-pressed] + span:empty + button + button:last-child)'
const directoryPickerCss = `
@media (max-width:640px) {
  ${directoryFooter} {
    display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); align-items:stretch;
  }
  ${directoryFooter} > button[aria-pressed] + span:empty { display:none }
  ${directoryFooter} > button[aria-pressed]:first-child { grid-column:1 / -1 }
  ${directoryFooter} > button {
    min-width:0; min-height:44px; height:auto; padding:4px 6px; justify-content:center;
    white-space:normal; overflow-wrap:anywhere; text-align:center;
  }
}
`

// The DSH picker keeps its directory flow mounted after its menu closes.
function ProjectBar({
  project,
  title,
  host,
  renderFactorySlot,
  choose,
  pending,
  groupButton,
  more,
  tree,
}) {
  const anchor = useRef(null)
  const [open, setOpen] = useState(false)
  const items = () => host.list.getSnapshot().items
  return h(
    'div',
    { className: 'cx-context cx-flex' },
    h(
      'span',
      { className: 'cx-computer cx-flex' },
      icon('computer', 16),
      tr('此计算机'),
    ),
    host
      ? h(
          Fragment,
          null,
          h(
            'button',
            {
              ref: anchor,
              type: 'button',
              'aria-haspopup': 'menu',
              'aria-expanded': open,
              'aria-label': tr('选择项目组'),
              title: project || tr('选择项目组'),
              disabled: pending,
              onClick: () => setOpen(!open),
            },
            icon('folder', 16),
            h('span', { className: 'cx-crop' }, title),
            icon('chevron', 12),
          ),
          renderFactorySlot('workspace.picker', {
            open,
            anchorRef: anchor,
            selectedId: items().find((w) => w.path === project)
              ?.workspaceId,
            onPick: (id) => {
              setOpen(false)
              choose(items().find((w) => w.workspaceId === id)?.path)
            },
            onClose: () => setOpen(false),
          }),
        )
      : groupButton,
    more,
    tree &&
      h(
        'span',
        {
          className: 'cx-next-tree cx-flex',
          title: tr('发送时新建工作树'),
        },
        icon('branch', 14),
        h(
          'span',
          { className: 'cx-crop' },
          tr('新工作树 · ') + treeLabel(tree),
        ),
      ),
  )
}
function treeLabel(row) {
  return row.branch || row.head.slice(0, 8) || tr('尚无提交')
}
function GitOptions({
  project,
  request,
  tree,
  change,
  select,
  openFolder,
  show,
  write,
}) {
  const [state, update] = useState(null)
  const [list, browse] = useState(false)
  const [query, search] = useState('')
  const field = useRef(null)
  useEffect(() => {
    const controller = new AbortController()
    request(
      '',
      { action: 'worktrees', project, branches: true },
      controller.signal,
    )
      .then(update)
      .catch((error) => {
        if (!controller.signal.aborted) update({ error: error.message })
      })
    return () => controller.abort()
  }, [project])
  useLayoutEffect(() => {
    if (list) field.current?.querySelector('input')?.focus()
  }, [list])
  const current = state?.rows?.find((r) => r.path === project)
  if (!current)
    return h(
      'div',
      { className: 'cx-empty', role: 'status' },
      state?.error || tr('正在读取 Git 分支…'),
      state?.error &&
        openFolder &&
        h(
          'button',
          { className: 'cx-option', type: 'button', onClick: openFolder },
          icon('folder', 16),
          tr('选择仓库根目录'),
        ),
      state?.error &&
        tree &&
        h(
          'button',
          {
            className: 'cx-option',
            type: 'button',
            onClick: () => change(null),
          },
          tr('取消新建工作树'),
        ),
    )
  const target = tree || current
  const chooseTree = (row) =>
    change(row ? { branch: row.branch || null, head: row.head } : null)
  const others = state.rows.filter((r) => r.available && r.path !== project)
  if (list) {
    const matches = (name) =>
      name.toLowerCase().includes(query.trim().toLowerCase())
    const branches = (state.branches || []).filter((row) =>
      matches(row.name),
    )
    return h(
      Fragment,
      null,
      h(
        'div',
        { className: 'cx-search cx-flex', ref: field },
        h(
          'button',
          {
            onClick: () => browse(false),
            'aria-label': tr('返回更多设置'),
          },
          icon('left', 16),
        ),
        h(SearchInput, {
          value: query,
          'aria-label': tr('搜索分支'),
          placeholder: tr('搜索本地分支'),
          onChange: (e) => search(e.target.value),
        }),
      ),
      current.detached &&
        matches('HEAD') &&
        option(
          'branch',
          tr('当前 HEAD'),
          treeLabel(current),
          !target.branch,
          () => {
            chooseTree(current)
            browse(false)
          },
        ),
      branches.map(({ name, head }) =>
        option(
          'branch',
          name,
          name === current.branch
            ? tr('当前分支')
            : tr('新建工作树') + ' · ' + head.slice(0, 8),
          name === target.branch && target.head === head,
          () => {
            chooseTree(
              name === current.branch && !tree
                ? null
                : { branch: name, head },
            )
            browse(false)
          },
          name,
        ),
      ),
      !branches.length &&
        !(current.detached && matches('HEAD')) &&
        h('div', { className: 'cx-empty' }, tr('没有匹配的分支')),
    )
  }
  return h(
    Fragment,
    null,
    h('div', { className: 'cx-context-label' }, tr('更多设置')),
    !current.head &&
      h(
        'p',
        { className: 'cx-context-note' },
        tr('仓库暂无提交，首次提交后可创建工作树。'),
      ),
    current.head &&
      h(
        'div',
        { className: 'cx-tree-toggle cx-flex' },
        icon('worktree', 17),
        h('span', null, tr('新建工作树')),
        toggle(tr('新建工作树'), !!tree, (on) =>
          chooseTree(on ? current : null),
        ),
      ),
    h(
      'button',
      {
        className: 'cx-option cx-branch',
        type: 'button',
        'aria-label': tr('选择 Git 分支'),
        disabled: !current.head,
        onClick: () => {
          search('')
          browse(true)
        },
      },
      icon('branch'),
      h('span', null, tr('分支')),
      h(
        'span',
        { className: 'cx-crop', title: treeLabel(target) },
        treeLabel(target),
      ),
      icon('right', 14),
    ),
    tree &&
      h(
        'p',
        { className: 'cx-context-note' },
        write
          ? tr('首条消息发送时，从选定提交创建独立工作树。')
          : tr('创建工作树前，请在输入框左下角允许修改项目。'),
      ),
    state.warning &&
      h('p', { className: 'cx-context-note' }, state.warning),
    others.length > 0 &&
      h('div', { className: 'cx-context-label' }, tr('已有工作树')),
    others.map((row) =>
      option(
        'folder',
        treeLabel(row),
        row.path,
        false,
        () => select(row.path),
        row.path,
      ),
    ),
    state.rows.length > 1 &&
      h(
        'button',
        {
          type: 'button',
          className: 'cx-option cx-manage-tree',
          onClick: () => show('worktrees'),
        },
        icon('gear', 16),
        tr('管理工作树'),
      ),
  )
}

const worktreeCss = `
.dscx .cx-trees .cx-flex { flex-wrap:wrap; gap:7px }
.dscx .cx-trees .cx-sheet { padding:13px 15px; margin-top:12px }
.dscx .cx-tree-name { font-size:1.13em }
.dscx .cx-tree-name strong { min-width:0; flex:1 1 auto }
.dscx .cx-tree-name code { color:var(--sub); font: .9em var(--mono) }
.dscx .cx-tree-name span { color:var(--accent); background:var(--blue-bg); border-radius:5px; padding:2px 6px; font-size:.86em }
.dscx .cx-trees .cx-tree-path { margin:6px 0; color:var(--sub); font:1em/1.65 var(--mono); user-select:text }
.dscx .cx-tree-buttons { margin-top:10px }
.dscx .cx-tree-buttons .cx-danger { margin-left:auto; color:var(--red) }
.dscx .cx-tree-buttons .cx-action { padding:5px 9px }
.dscx .cx-tree-preview { margin:12px -8px 0; border-top:1px solid var(--line) }
.dscx .cx-tree-preview small { padding:6px 8px 0 }
`
function WorktreePanel({
  project,
  id,
  write,
  busy,
  request,
  enter,
  refresh,
}) {
  const [rows, setRows] = useState([])
  const [preview, setPreview] = useState(null)
  const [pending, setPending] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const active = useRef(null)
  async function run(action, row) {
    if (active.current) return
    if (action === 'worktreeDiff' && preview?.path === row.path)
      return setPreview(null)
    const create = action === 'worktree'
    const remove = action === 'worktreeRemove'
    if (
      create &&
      !(await confirmAction(
        tr(
          '从当前 HEAD 创建独立工作树并打开新会话？未提交的改动不会带入。',
        ),
      ))
    )
      return
    if (
      remove &&
      !(await confirmAction(
        tr(
          '确认清理以下工作树？目录将被删除，保留 Git 仓库及会话记录。\n\n',
        ) +
          row.path +
          tr('\n\n请先关闭使用此目录的终端和后台服务。'),
      ))
    )
      return
    const controller = new AbortController()
    active.current = controller
    setPending(action)
    setNotice('')
    setError('')
    setPreview(null)
    try {
      const result = await request(
        id,
        {
          action,
          project,
          id,
          target: row?.path,
          head: row?.head,
          ...(create || remove ? { write, confirm: true } : {}),
        },
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (create || action === 'worktreeOpen')
        return enter(result.path, create, result.warning)
      if (remove) {
        setRows((old) => old.filter((r) => r.path !== result.removed))
        setNotice(result.warning || tr('已清理工作树。'))
        refresh()
      } else if (action === 'worktreeDiff') {
        setPreview({
          path: row.path,
          files: splitDiff(result.diff || ''),
          truncated: result.truncated,
        })
      } else {
        setRows(result.rows)
        setNotice(result.warning)
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message)
    } finally {
      if (active.current === controller) {
        active.current = null
        setPending('')
      }
    }
  }
  useEffect(() => {
    run('worktrees')
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [project])
  function button(
    action,
    label,
    row,
    disabled = false,
    style = 'cx-action',
  ) {
    return h(
      'button',
      {
        type: 'button',
        className: style,
        onClick: () => run(action, row),
        disabled: !!pending || disabled,
        title: row ? label + ' · ' + row.path : label,
      },
      label,
    )
  }
  return h(
    'div',
    { className: 'cx-trees' },
    h('style', null, worktreeCss),
    h(
      'p',
      { className: 'cx-lead' },
      tr(
        '切换工作树会打开新会话，原会话保留在原目录。创建时只带入当前 HEAD 的已提交文件。',
      ),
    ),
    h(
      'div',
      { className: 'cx-flex' },
      button(
        'worktree',
        tr('创建工作树'),
        null,
        !write || busy || !rows.length,
        'cx-primary',
      ),
      button('worktrees', tr('刷新')),
    ),
    (!write || busy) &&
      h(
        'small',
        null,
        busy
          ? tr('当前任务完成后可以创建或清理工作树。')
          : tr('创建或清理前，请返回对话允许修改项目。'),
      ),
    pending &&
      h(
        'p',
        { role: 'status' },
        pending === 'worktreeRemove'
          ? tr('正在检查工作树和进程占用…')
          : tr('正在读取工作树…'),
      ),
    notice && h('p', { role: 'status' }, notice),
    error && h('p', { className: 'cx-error', role: 'alert' }, error),
    rows.map((row) => {
      const current = row.path === project
      const open = preview?.path === row.path
      const hint = row.missing
        ? tr('路径或 Git 登记已失效')
        : !row.available
          ? tr('需先在 DSH 登记此目录')
          : row.locked
            ? tr('Git 已锁定')
            : row.changedHead
              ? tr('分支或提交已变化，已禁用清理')
              : row.busy
                ? tr('有任务或排队消息，暂不可清理')
                : row.managed && row.origin !== project
                  ? tr('从原项目清理 · ') + row.origin
                  : ''
      return h(
        'section',
        { className: 'cx-sheet', key: row.path },
        h(
          'div',
          { className: 'cx-flex cx-tree-name' },
          icon('branch', 15),
          h(
            'strong',
            null,
            row.branch || (row.detached ? tr('分离 HEAD') : tr('工作树')),
          ),
          row.head && h('code', null, row.head.slice(0, 8)),
          row.managed && h('span', null, tr('插件创建')),
          current && h('span', null, tr('当前')),
        ),
        h('div', { className: 'cx-tree-path' }, row.path),
        hint && h('small', null, hint),
        row.available &&
          h(
            'div',
            { className: 'cx-flex cx-tree-buttons' },
            !current && button('worktreeOpen', tr('进入'), row),
            button(
              'worktreeDiff',
              open ? tr('收起变更') : tr('查看变更'),
              row,
            ),
            row.removable &&
              button(
                'worktreeRemove',
                tr('清理'),
                row,
                !write || busy,
                'cx-action cx-danger',
              ),
          ),
        open &&
          h(
            'div',
            { className: 'cx-tree-preview' },
            h(
              'small',
              null,
              preview.truncated
                ? tr('未提交的变更 · 仅显示部分内容')
                : preview.files.length
                  ? tr('未提交的变更')
                  : tr('没有可预览的未提交变更。'),
            ),
            preview.files.map((file, i) =>
              h(DiffFile, {
                key: i,
                file,
                comments: [],
                expanded: i === 0,
              }),
            ),
          ),
      )
    }),
  )
}
