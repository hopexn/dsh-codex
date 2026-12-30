function AddMenu({
  discardDraft,
  findHere,
  attach,
  localProject,
  project,
  direct,
  plan,
  settings,
  legacy,
  show,
  change,
  insert,
  canInsert,
}) {
  const [state, setState] = useState(null)
  useEffect(() => {
    if (!project || !canInsert) return
    const controller = new AbortController()
    const params = new URLSearchParams({ command: 'plugins', project })
    fetch('api/codex/commands?' + params, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((r) => r.json())
      .then((data) => {
        if (!controller.signal.aborted) setState(data)
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setState({ error: tr('无法读取本机插件。') })
      })
    return () => controller.abort()
  }, [project, canInsert])
  function row(glyph, title, hint, click, pressed, keys, key = title) {
    return h(
      'button',
      {
        type: 'button',
        key,
        title: hint ? title + ' · ' + hint : title,
        onClick: click,
        'aria-pressed': pressed,
      },
      icon(glyph, 17),
      h('span', { className: 'cx-crop' }, title),
      hint && h('small', { className: 'cx-crop' }, hint),
      keys && h('kbd', null, keys),
      pressed && icon('check', 15),
    )
  }
  const persistent = settings.active === 'persistent'
  return h(
    Fragment,
    null,
    h('h4', null, tr('添加')),
    canInsert && row('book', tr('任务模板'), '', () => show('templates')),
    findHere && row('search', tr('查找已加载消息'), '', findHere),
    discardDraft && row('trash', tr('清空当前草稿'), '', discardDraft),
    !legacy &&
      canInsert &&
      row('files', tr('添加图片'), tr('粘贴或拖入截图'), attach),
    canInsert &&
      row(
        'attach',
        tr('文件和文件夹'),
        '',
        () => show('mention'),
        undefined,
        macKeys ? '⌘U' : 'Ctrl+U',
      ),
    !legacy &&
      settings.choices.includes('persistent') &&
      row(
        'infinity',
        tr('持续思考'),
        persistent ? tr('恢复默认强度') : tr('使用持续思考'),
        () => change({ effort: persistent ? '' : 'persistent' }),
        persistent,
      ),
    !legacy &&
      canInsert &&
      direct !== undefined &&
      row(
        'agents',
        tr('交给 DSH'),
        '/dsh',
        () => change({ direct: !direct, directReview: !direct, plan: false }),
        direct,
      ),
    !legacy &&
      row(
        'bulb',
        tr('计划'),
        'Shift + Tab',
        () => change({ plan: !plan }),
        !!plan,
      ),
    canInsert &&
      row('book', tr('技能'), tr('选择本机技能'), () => show('skills')),
    localProject &&
      row('pencil', tr('编辑 AGENTS.md'), '', () => show('instructions')),
    row('terminal', tr('MCP 服务'), tr('查看启用状态'), () => show('mcp')),
    canInsert &&
      h(
        Fragment,
        null,
        h('h4', null, tr('插件')),
        !state
          ? h('p', null, tr('正在读取已启用插件…'))
          : state.plugins?.length
            ? state.plugins.map(({ id, name, title, description }) =>
                row(
                  'plugin',
                  title,
                  description,
                  () =>
                    insert(tr('使用 $') + name + tr(' 插件 '), {
                      id,
                      name,
                    }),
                  undefined,
                  null,
                  id,
                ),
              )
            : h('p', null, state.error || tr('当前项目没有启用的插件')),
        h('h4', null, tr('快捷任务')),
        localizedShortcuts().map(([glyph, title, text]) =>
          row(glyph, title, '', () => insert(text)),
        ),
      ),
  )
}
function ReferencePicker({
  menu,
  update,
  project,
  data,
  session,
  request,
  insert,
}) {
  const [source, setSource] = useState(project)
  const [thread, setThread] = useState(null)
  const [message, setMessage] = useState(null)
  const [selection, setSelection] = useState('')
  const [query, setQuery] = useState(menu.query)
  const [rows, setRows] = useState([])
  const [cursor, setCursor] = useState('')
  const [more, setMore] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const filter = useRef(null)
  const preview = useRef(null)
  const list = useRef(null)
  useLayoutEffect(() => {
    if (message) preview.current?.focus()
    else filter.current?.focus()
  }, [message, thread])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    request(
      '',
      {
        action: thread ? 'referenceMessages' : 'referenceHistory',
        project: source,
        excludeId: session?.id,
        id: thread?.id,
        cursor,
      },
      controller.signal,
    )
      .then((page) => {
        if (controller.signal.aborted) return
        const items = thread ? page.messages : page.threads
        setRows((old) => (cursor ? [...old, ...items] : items))
        setMore(page.nextCursor)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [source, thread, cursor, session?.id])
  function change(nextProject, nextThread) {
    setSource(nextProject)
    setThread(nextThread)
    setRows([])
    setQuery('')
    setCursor('')
    setMore(null)
    setLoading(true)
    setError('')
    if (list.current) list.current.scrollTop = 0
  }
  function back() {
    if (message) {
      setSelection('')
      setMessage(null)
    } else if (thread) change(source, null)
    else {
      update({ ...menu, reference: false, inline: menu.wasInline })
      if (menu.wasInline) menu.target.focus()
    }
  }
  const term = query.trim().toLowerCase()
  const visible = rows.filter((item) =>
    (thread ? item.text : item.title).toLowerCase().includes(term),
  )
  const label = projectLabel(source, data.projects)
  const selected = selection || message?.text
  const quote =
    message &&
    [
      tr('【会话引用 · ') +
        [
          label,
          thread.title,
          message.kind,
          tr('轮次 ') + message.turnId,
          ...(message.truncated ? [tr('原文已截断')] : []),
        ]
          .map((value) => value.replace(/[\r\n]/g, ' '))
          .join(' · ') +
        tr('】'),
      ...selected.split(/\r?\n/).map((text) => '> ' + text),
    ].join('\n')
  const prefix =
    menu.start && menu.original[menu.start - 1] !== '\n' ? '\n' : ''
  const insertion = quote && prefix + quote + '\n'
  const tooLong =
    insertion &&
    insertion.length + menu.original.length - (menu.end - menu.start) >
      promptLimit
  const allowed = data.projects.includes(source)
  return h(
    Fragment,
    null,
    h(
      'div',
      { className: 'cx-flex cx-ref-head' },
      h(
        'button',
        { type: 'button', onClick: back },
        icon('left', 14),
        message ? tr('消息列表') : thread ? tr('会话列表') : tr('文件'),
      ),
      thread && ui.ReferenceChip
        ? atom(ui.ReferenceChip, {
            appearance: 'session',
            label: thread.title,
            title: source + ' · ' + thread.title,
          })
        : thread
          ? h(
              'span',
              {
                className: 'cx-crop',
                title: source + ' · ' + thread.title,
              },
              label + ' · ' + thread.title,
            )
          : h(
              'select',
              {
                value: source,
                'aria-label': tr('引用来源项目'),
                onChange: (e) => change(e.target.value, null),
              },
              data.projects.map((path) =>
                h(
                  'option',
                  { key: path, value: path },
                  projectLabel(path, data.projects),
                ),
              ),
            ),
    ),
    message
      ? h(
          Fragment,
          null,
          selection &&
            ui.QuotePreview &&
            atom(ui.QuotePreview, {
              text: selection,
              summary: {
                label: tr('引用选段'),
                title: thread.title,
                body: selection,
              },
            }),
          h('textarea', {
            className: 'cx-ref-body',
            readOnly: true,
            ref: preview,
            'aria-label': tr('引用原文'),
            value: message.text,
            onSelect: (e) => {
              const el = e.currentTarget
              setSelection(
                el.value.slice(el.selectionStart, el.selectionEnd),
              )
            },
          }),
          h(
            'div',
            { className: 'cx-flex cx-ref-foot' },
            h(
              'span',
              { className: 'cx-crop' },
              !allowed
                ? tr('来源项目已不可用')
                : tooLong
                  ? tr('超过 32,000 字符，请缩短选段')
                  : selection
                    ? tr('已选 ') + selection.length + tr(' 字符')
                    : tr('可选中部分原文，只加入草稿'),
            ),
            h(
              'button',
              {
                type: 'button',
                disabled: !allowed || !!tooLong || !selected.trim(),
                onMouseDown: (e) => e.preventDefault(),
                onClick: () => insert(insertion),
              },
              icon('insert', 14),
              selection ? tr('引用选段') : tr('引用整条'),
            ),
          ),
        )
      : h(
          Fragment,
          null,
          h(
            'label',
            { className: 'cx-flex cx-search' },
            icon('search', 16),
            h(SearchInput, {
              ref: filter,
              'aria-label': thread
                ? tr('筛选历史消息')
                : tr('筛选历史会话'),
              placeholder: thread
                ? tr('筛选已加载的提问和回答')
                : tr('按会话标题筛选'),
              value: query,
              onChange: (e) => setQuery(e.target.value),
            }),
          ),
          h(
            'div',
            { className: 'cx-ref-list', ref: list },
            visible.map((row, i) =>
              h(
                'button',
                {
                  className: 'cx-option',
                  key: row.id || i,
                  type: 'button',
                  onClick: () =>
                    thread ? setMessage(row) : change(source, row),
                },
                icon(thread ? 'chat' : 'history', 15),
                h(
                  'span',
                  { className: 'cx-crop' },
                  thread ? row.text.slice(0, 180) : row.title,
                ),
                h(
                  'small',
                  null,
                  thread ? tr(row.kind) : timeLabel(row.updatedAt),
                ),
                icon('right', 14),
              ),
            ),
            !loading &&
              !visible.length &&
              !error &&
              h(
                'div',
                { className: 'cx-empty' },
                term ? tr('没有匹配的记录') : tr('暂无可引用的内容'),
              ),
            error &&
              h('div', { className: 'cx-empty', role: 'alert' }, error),
            loading &&
              h(
                'div',
                { className: 'cx-empty', role: 'status' },
                tr('正在读取历史…'),
              ),
            !loading &&
              !error &&
              more &&
              h(
                'button',
                {
                  type: 'button',
                  className: 'cx-patch-more',
                  onClick: () => setCursor(more),
                },
                thread ? tr('加载更早消息') : tr('加载更多会话'),
              ),
          ),
        ),
  )
}

function MatchText({ hit }) {
  return h(
    Fragment,
    null,
    hit.snippet.slice(0, hit.start),
    h('mark', null, hit.snippet.slice(hit.start, hit.end)),
    hit.snippet.slice(hit.end),
  )
}

function BodySearch({
  session,
  visits,
  project,
  projects,
  request,
  locate,
  initial,
}) {
  const available = session?.resumable && !session.cloud
  const [query, setQuery] = useState(initial?.query || '')
  const [within, setWithin] = useState(
    !!available && (initial?.within ?? true),
  )
  // Returning from a turn restores the loaded pages, including the
  // selected row. A null cursor skips the initial network request only.
  const resume = initial?.within === within ? initial.page : null
  const [page, setPage] = useState(resume)
  const [cursor, setCursor] = useState(resume ? null : '')
  const [loading, setLoading] = useState(false)
  const term = query.trim()
  const scope = within ? session?.id : undefined
  useEffect(() => {
    if (!term || cursor === null) return
    const controller = new AbortController()
    setLoading(true)
    const timer = setTimeout(
      async () => {
        try {
          const result = await request(
            '',
            { action: 'search', project, query: term, id: scope, cursor },
            controller.signal,
          )
          if (!controller.signal.aborted)
            setPage((old) => ({
              ...result,
              hits: [...(cursor ? old?.hits || [] : []), ...result.hits],
            }))
        } catch (err) {
          if (!controller.signal.aborted)
            setPage((old) => ({ ...old, error: err.message }))
        } finally {
          if (!controller.signal.aborted) setLoading(false)
        }
      },
      cursor ? 0 : 300,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [term, scope, project, cursor])

  function reset() {
    setCursor('')
    setPage(null)
    setLoading(false)
  }
  return h(
    'div',
    { className: 'cx-body-search' },
    h(
      'label',
      { className: 'cx-flex cx-search' },
      icon('search'),
      h(SearchInput, {
        autoFocus: true,
        maxLength: 256,
        value: query,
        placeholder: tr('搜索提问和回答'),
        'aria-label': tr('搜索提问和回答'),
        onChange: (e) => {
          if (e.target.value.trim() !== term) reset()
          setQuery(e.target.value)
        },
      }),
    ),
    h(
      'div',
      { className: 'cx-scope cx-flex' },
      available &&
        [true, false].map((one) =>
          h(
            'button',
            {
              type: 'button',
              key: String(one),
              'aria-pressed': one === within,
              onClick: () => {
                if (one !== within) {
                  reset()
                  setWithin(one)
                }
              },
            },
            one ? tr('本会话') : tr('本项目'),
          ),
        ),
      h(
        'span',
        { className: 'cx-crop', title: project },
        within ? session?.title : projectLabel(project, projects),
      ),
    ),
    !term &&
      h(
        'div',
        { className: 'cx-empty' },
        within
          ? tr('查找本会话中的提问和回答，包括未加载的历史消息')
          : tr('搜索本项目的插件和 CLI 会话，每个会话显示一处匹配'),
      ),
    page?.hits?.map((hit, i) =>
      h(
        'button',
        {
          className: 'cx-option cx-search-hit',
          type: 'button',
          key: i,
          'aria-current': hit === resume?.hits[initial?.index],
          onClick: () =>
            locate(hit, { query: term, within, page, index: i }),
        },
        h(
          'span',
          null,
          h(
            'span',
            { className: 'cx-flex' },
            h('strong', { className: 'cx-crop' }, hit.title),
            hit.importId && h('small', null, tr('本机 CLI')),
            h('time', null, workspaceTime(hit, visits)),
          ),
          h('span', { className: 'cx-snippet' }, h(MatchText, { hit })),
        ),
        icon('right', 14),
      ),
    ),
    page?.error &&
      h('div', { role: 'alert', className: 'cx-empty' }, page.error),
    term &&
      !page?.error &&
      !loading &&
      !page?.hits?.length &&
      !page?.nextCursor &&
      h('div', { className: 'cx-empty' }, tr('没有匹配的正文')),
    loading &&
      h('div', { role: 'status', className: 'cx-empty' }, tr('正在查找…')),
    !loading &&
      page?.nextCursor &&
      !page?.error &&
      h(
        'button',
        {
          className: 'cx-patch-more',
          type: 'button',
          onClick: () => setCursor(page.nextCursor),
        },
        tr('继续查找'),
      ),
  )
}

const historyChanges = new Set()
// The sidebar and Settings use the same opaque handles and cursor rules.
function useHistoryPage(project, archived) {
  const [reload, refresh] = useState(0)
  const [historyData, setHistoryData] = useState(null)
  const [pageCursor, setPageCursor] = useState('')
  const [paging, setPaging] = useState(false)
  function reset() {
    setPageCursor('')
    setHistoryData(null)
    refresh((n) => n + 1)
  }
  useEffect(() => {
    if (!project) {
      setPageCursor('')
      setHistoryData(null)
      setPaging(false)
      return
    }
    const changed = (path) => {
      if (path === project) reset()
    }
    historyChanges.add(changed)
    return () => historyChanges.delete(changed)
  }, [project])
  useEffect(() => {
    if (!project) return
    const controller = new AbortController()
    setPaging(true)
    fetch(
      'api/codex/history?' +
        new URLSearchParams({
          project,
          archived: archived ? '1' : '0',
          ...(archived && { autoTitles: '1' }),
          cursor: pageCursor,
        }),
      {
        signal: controller.signal,
      },
    )
      .then((res) => res.json())
      .then((data) => {
        if (!controller.signal.aborted)
          setHistoryData((old) =>
            !pageCursor
              ? data
              : {
                  ...data,
                  threads: [
                    ...(old?.threads || []),
                    ...(data.threads || []),
                  ],
                },
          )
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setHistoryData({
            error: tr('无法读取本机历史，请检查 CLI 版本。'),
          })
      })
      .finally(() => {
        if (!controller.signal.aborted) setPaging(false)
      })
    return () => controller.abort()
  }, [archived, project, pageCursor, reload])
  return { historyData, paging, setPageCursor, reset }
}

function HistoryList({ project, archived, importThread, manage }) {
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const [working, setWorking] = useState(false)
  const { historyData, paging, setPageCursor } = useHistoryPage(project, archived)
  const label = archived ? tr('搜索归档标题') : tr('搜索本机 CLI 会话')
  const rows = (historyData?.threads || []).filter((s) =>
    s.title.toLowerCase().includes(query.toLowerCase().trim()),
  )
  async function change(action, row) {
    if (working) return
    setWorking(true)
    setNotice('')
    try {
      if (await manage(action, { ...row, project })) {
        setNotice(
          {
            unarchive: tr('已解归档，可在「插件会话」中打开。'),
            archive: tr('会话已归档。'),
            delete: tr('会话已删除。'),
          }[action],
        )
      }
    } catch (e) {
      setNotice(e.message)
    } finally {
      setWorking(false)
    }
  }
  if (!project)
    return h('div', { className: 'cx-empty' }, tr('请先添加本机项目。'))
  return h(
    'div',
    { className: 'cx-history-list' },
    archived &&
      h(
        'p',
        { className: 'cx-archive-hint' },
        tr('归档后仅显示标题和时间。解归档后才能查看和操作会话。'),
      ),
    h(
      'div',
      { className: 'cx-flex cx-search' },
      icon('search', 16),
      h(SearchInput, {
        value: query,
        placeholder: label,
        'aria-label': label,
        onChange: (e) => setQuery(e.target.value),
      }),
    ),
    notice &&
      h('div', { className: 'cx-archive-hint', role: 'status' }, notice),
    rows.map((row) =>
      archived
        ? h(
            'div',
            { key: row.id, className: 'cx-archived cx-flex' },
            icon('archive', 17),
            h(
              'div',
              null,
              h(
                'div',
                { className: 'cx-crop', title: row.title },
                row.title,
              ),
              h(
                'small',
                null,
                new Date(row.updatedAt).toLocaleString(language()),
              ),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'cx-action',
                disabled: working || paging,
                onClick: () => change('unarchive', row),
              },
              icon('reset', 14),
              tr('解归档'),
            ),
          )
        : h(
            'div',
            { key: row.id, className: 'cx-session-row cx-flex' },
            option(
              'terminal',
              row.title,
              null,
              false,
              () => importThread(row),
              row.id,
              workspaceTime(row),
              project + ' · ' + row.title,
            ),
            h(SessionActions, { row, manage: change }),
          ),
    ),
    historyData?.error
      ? h('p', { role: 'alert' }, historyData.error)
      : !rows.length &&
          h(
            'div',
            { className: 'cx-empty' },
            !historyData
              ? tr('正在读取本机历史…')
              : query
                ? tr('没有匹配的结果')
                : archived
                  ? tr('这个项目还没有归档会话')
                  : tr('这个项目没有其他可打开的 CLI 会话'),
          ),
    historyData?.nextCursor &&
      h(
        'button',
        {
          type: 'button',
          className: 'cx-patch-more',
          disabled: paging || working,
          onClick: () => setPageCursor(historyData.nextCursor),
        },
        paging ? tr('正在加载…') : tr('加载更多会话'),
      ),
  )
}

function Options({
  workspace,
  discardDraft,
  findHere,
  recent,
  openFolder,
  tree,
  quota,
  attach,
  approvals,
  menu,
  show,
  plan,
  direct,
  canInsert,
  data,
  project,
  session,
  model,
  effort,
  catalog,
  changeProvider,
  refresh,
  write,
  select,
  importThread,
  manage,
  manageIndexed,
  readState,
  pin,
  groups,
  locate,
  request,
  settings,
  info,
  busy,
  adjust,
  navigate,
  insert,
  change,
}) {
  const [query, setQuery] = useState('')
  const [local, setLocal] = useState(menu.hit ? 'text' : false)
  const [delegatedOnly, setDelegatedOnly] = useState(false)
  const textSearch = local === 'text'
  if (menu.key === 'git')
    return h(GitOptions, {
      key: project,
      project,
      request,
      tree,
      write,
      show,
      select,
      openFolder,
      change: (value) => adjust({ tree: value }),
    })
  if (menu.key === 'tasks')
    return h(TaskList, { groups, data, session, select })
  if (menu.key === 'add')
    return h(AddMenu, {
      discardDraft,
      findHere,
      attach,
      localProject: !session?.cloud && data.projects.includes(project),
      project,
      plan,
      direct,
      settings,
      legacy: data.legacy,
      show,
      change,
      insert,
      canInsert,
    })
  if (menu.key === 'usage')
    return h(
      Fragment,
      null,
      h(ContextStats, {
        info,
        usage: session?.usage,
        nextModel:
          model || catalog?.configuredModel || settings.details?.id,
      }),
      !data.legacy && h(RateLimits, { quota, compact: true }),
      h(
        'div',
        { className: 'cx-flex cx-usage-links' },
        compactButton({ onClick: () => show('usage') }, tr('用量统计')),
        compactButton({ onClick: () => show('status') }, tr('会话状态')),
        session?.resumable &&
          !data.legacy &&
          !session.cloud &&
          compactButton(
            { onClick: () => show('diagnostics') },
            tr('效率诊断'),
          ),
      ),
    )
  if (menu.key === 'settings')
    return h(Settings, {
      changeProvider,
      settings,
      catalog,
      busy,
      adjust,
      choose: () => navigate('model', tr('选择模型')),
    })
  if (menu.key === 'access')
    return session && !data.supportsAccessChange
      ? h(
          'p',
          { className: 'cx-empty' },
          tr('请重启 DSH 以启用会话中切换权限。'),
        )
      : h(AccessMenu, {
          approvals,
          legacy: data.legacy,
          currentWrite: busy ? session.busyWrite : undefined,
          write,
          change,
          available: data.supportsFullAccess,
        })
  if (menu.key === 'model') {
    const back = () => navigate('settings', tr('模型和思考强度'))
    return h(ModelOptions, {
      back,
      project,
      model,
      sessions: data.list,
      catalog,
      refresh,
      change: ({ model: next }) => {
        const target = modelSettings(catalog, next, effort)
        const supported = target.choices.includes(effort)
        const invalidConfig =
          catalog?.configuredEffort &&
          !target.choices.includes(catalog.configuredEffort)
        adjust({
          model: next,
          effort: supported
            ? effort
            : invalidConfig
              ? target.details?.defaultReasoningEffort || ''
              : '',
        })
        back()
      },
    })
  }
  const history = menu.key === 'history'
  const canFilter =
    history &&
    !local &&
    (delegatedOnly || data.list.some((s) => s.delegation))
  const placeholder = canFilter
    ? tr('搜索会话、项目或任务 ID')
    : history
      ? tr('搜索会话或项目')
      : tr('搜索项目组')
  const matches = (text) =>
    text.toLowerCase().includes(query.toLowerCase().trim())
  const choices = history
    ? data.list.filter(
        (s) =>
          (!delegatedOnly || s.delegation) &&
          matches(
            [
              s.title,
              s.project,
              s.delegation?.taskId,
              delegationHint(s.delegation),
            ].join(' '),
          ),
      )
    : data.projects
        .filter(matches)
        .map((path) =>
          option(
            'folder',
            projectLabel(path, data.projects),
            path,
            project === path,
            () =>
              path === project
                ? select(project, session?.id)
                : select(path),
            path,
          ),
        )
  const tabs = history && project && !data.legacy && ui.SegmentedTabs
  return h(
    tabs ? HistoryTabs : 'div',
    tabs
      ? {
          value: local,
          change: (flag) => {
            setLocal(flag)
            setQuery('')
          },
        }
      : null,
    history &&
      project &&
      !data.legacy &&
      !ui.SegmentedTabs &&
      h(
        'div',
        { className: 'cx-tabs' },
        [false, 'text', true].map((flag) =>
          h(
            'button',
            {
              type: 'button',
              key: String(flag),
              'aria-pressed': flag === local,
              onClick: () => {
                setLocal(flag)
                setQuery('')
              },
            },
            flag === 'text'
              ? tr('正文搜索')
              : flag
                ? tr('本项目 CLI')
                : tr('插件会话'),
          ),
        ),
      ),
    local && !textSearch
      ? h(HistoryList, {
          key: project + String(local),
          project,
          archived: false,
          importThread,
          manage,
        })
      : textSearch
        ? h(BodySearch, {
            key: JSON.stringify([project, session?.id]),
            session,
            visits: readState.visits,
            project,
            projects: data.projects,
            request,
            locate,
            initial: menu.hit,
          })
        : h(
            'div',
            { className: 'cx-flex cx-search' },
            icon('search'),
            h(SearchInput, {
              placeholder,
              'aria-label': placeholder,
              value: query,
              onChange: (e) => setQuery(e.target.value),
            }),
            workspace?.quick &&
              !delegatedOnly &&
              atom(WorkspaceFilter, {
                value: workspace.filter,
                change: workspace.chooseFilter,
              }),
            canFilter &&
              h(
                'button',
                {
                  type: 'button',
                  className: 'cx-delegated-only',
                  'aria-pressed': delegatedOnly,
                  'aria-label': tr('仅看 DSH 委派'),
                  title: tr('仅看 DSH 委派'),
                  onClick: () => setDelegatedOnly((old) => !old),
                },
                delegatedOnly && icon('check', 13),
                tr('DSH 委派'),
              ),
          ),
    local
      ? null
      : choices.length || (history && !delegatedOnly)
        ? history
          ? h(SessionGroups, {
              rows: choices,
              workspace: {
                ...workspace,
                query: query.trim().toLowerCase(),
                projects: delegatedOnly ? [] : openedProjects(data, recent),
                filter: delegatedOnly ? 'default' : workspace.filter,
              },
              data,
              select,
              session,
              readState,
              pin,
              manage: manageIndexed,
            })
          : choices
        : h(
            'div',
            { className: 'cx-empty' },
            query || delegatedOnly
              ? tr('没有匹配的结果')
              : tr('请先在 DSH 中添加本机项目'),
          ),
    !history &&
      openFolder &&
      h(
        'button',
        {
          type: 'button',
          className: 'cx-option cx-open-folder',
          onClick: openFolder,
        },
        icon('plus', 16),
        tr('打开文件夹'),
      ),
  )
}
