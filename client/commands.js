const commandSections = {
  添加: [
    ['mention', '引用文件', 'attach', '引用项目文件或历史会话', '文件名'],
    [
      'goal',
      '目标',
      'goal',
      '持续目标与 token 预算',
      '[--budget 8000] 目标 / budget / pause / clear',
    ],
    ['dsh', '交给 DSH', 'agents', 'Codex 整理任务后交给 DSH 执行', '[--review] 任务'],
    ['plan', '计划', 'plan', '开启或退出计划模式', '任务'],
  ],
  指令: [
    ['compact', '压缩', 'compact', '压缩当前会话的上下文'],
    ['permissions', '权限', 'shield', '查看或调整项目权限'],
    ['model', '模型', 'database', '切换模型和思考强度', '模型 ID'],
    ['export', '导出对话', 'download', '导出已加载的对话正文为 Markdown'],
    [
      'export-full',
      '完整导出',
      'download',
      '导出完整会话，包含命令输出和补丁',
    ],
  ],
  技能: [
    ['skills', '技能库', 'skill', '浏览并插入技能'],
    ['mcp', 'MCP 服务', 'plugin', '管理 MCP 服务、连接与授权'],
  ],
  任务: [
    [
      'schedule',
      '定时任务',
      'history',
      '在 DSH 中管理自动化任务或准备任务草稿',
      '时间和任务要求',
    ],
    [
      'cross-review',
      '双模型会审',
      'book',
      '用 Codex 和 DSH 独立审查所选文件',
      '审查重点',
    ],
    [
      'review',
      '审查改动',
      'book',
      '审查改动，支持 --base 分支名、--commit [哈希]',
      '审查要求',
    ],
    [
      'review-new',
      '独立审查',
      'book',
      '在独立只读会话中审查',
      '--base 分支名、--commit [哈希] 或审查要求',
    ],
    ['agents', '子代理', 'agents', '查看本会话的子代理任务、回复和操作'],
    ['usage', '用量统计', 'gauge', '查看用量趋势、项目和模型排行'],
    ['diagnostics', '诊断', 'gauge', '查看每轮耗时、模型调用和缓存命中率'],
    ['fast', '快速模式', 'play', '切换快速模式', 'on / off'],
    ['effort', '思考强度', 'bulb', '调整思考强度', '档位'],
    ['memories', '记忆', 'database', '控制本会话的记忆使用', 'on / off'],
  ],
  会话: [
    ['new', '新会话', 'compose', '新建会话'],
    ['resume', '历史会话', 'history', '恢复历史会话'],
    ['side', '侧聊', 'chat', '从本会话开启只读侧聊'],
    ['fork', '创建分支', 'branch', '从当前会话创建分支'],
    ['rename', '重命名', 'pencil', '重命名当前会话', '新名称'],
    ['copy', '复制回复', 'copy', '复制最近一次回复'],
    ['clear', '清空视图', 'reset', '清空视图并新建会话'],
    ['archive', '归档', 'archive', '归档当前会话'],
    ['delete', '删除', 'trash', '永久删除当前会话'],
  ],
  项目: [
    ['cd', '切换项目', 'folder', '切换项目目录', '工作区路径'],
    ['pwd', '当前目录', 'folder', '查看当前目录'],
    ['worktree', '工作树', 'branch', '查看、切换、创建与清理 Git 工作树'],
    ['parallel', '汇总与合并', 'branch', '查看并合并本会话最近的并行任务'],
    ['diff', '工作区差异', 'files', '查看工作区差异'],
    ['init', '初始化项目', 'plus', '为项目生成 AGENTS.md'],
    [
      'instructions',
      '编辑 AGENTS.md',
      'pencil',
      '手动编辑当前项目的 AGENTS.md',
    ],
    [
      'cloud',
      '云端任务',
      'browser',
      '委派独立文本任务到已选云端环境',
      '任务',
    ],
    [
      'cloud-environment',
      '云端环境',
      'browser',
      '设置本项目的云端环境 ID',
      '环境 ID',
    ],
    ['local', '本地环境', 'terminal', '清除当前项目的云端环境选择'],
  ],
  设置与帮助: [
    ['status', '状态', 'alert', '查看项目、模型、权限和用量'],
    ['config', '设置', 'gear', '打开 Codex 设置'],
    ['login', '登录', 'person', '登录与账号'],
    ['logout', '退出登录', 'person', '确认退出本机 CLI 账号'],
    ['help', '帮助', 'question', '查看可用的斜杠指令'],
  ],
}
function localizedCommands() {
  return Object.entries(commandSections).flatMap(([section, rows]) =>
    rows.map(([name, label, glyph, hint, param]) => ({
      section: tr(section),
      name,
      label: tr(label),
      glyph,
      hint: tr(hint),
      param: tr(param),
    })),
  )
}
const aliases = new Map([
  ['settings', 'config'],
  ['project', 'cd'],
  ['reasoning', 'effort'],
  ['approvals', 'permissions'],
])
const slashPattern = /^\/([a-zA-Z-]*)(?:\s+([\s\S]*))?$/
function matchesFor(text) {
  const term = text.slice(1).toLowerCase()
  const query = aliases.get(term) || term
  // A translated description can mention another command. Enter and Tab
  // must still select the typed command before any descriptive match.
  const entries = localizedCommands()
  const names = entries.filter(({ name }) => name.startsWith(query))
  if (names.length) return names
  const labels = entries.filter(({ label }) =>
    label.toLowerCase().includes(query),
  )
  return labels.length
    ? labels
    : entries.filter(({ hint }) => hint.toLowerCase().includes(query))
}
function CommandList({ items, index, choose, id, hover }) {
  const selected = useRef(null)
  useLayoutEffect(() => {
    if (!selected.current) return
    if (index === 0) selected.current.parentElement.scrollTop = 0
    else selected.current.scrollIntoView({ block: 'nearest' })
  }, [items.length, index])
  return h(
    'div',
    {
      className: 'cx-command-list',
      id,
      role: 'listbox',
      'aria-label': tr('可用指令'),
    },
    items.map(({ section, name, label, glyph, hint, param }, i) =>
      h(
        Fragment,
        { key: name },
        items[i - 1]?.section !== section &&
          h(
            'div',
            { className: 'cx-command-section', role: 'presentation' },
            section,
          ),
        h(
          'button',
          {
            type: 'button',
            role: 'option',
            id: id + '-' + i,
            ref: i === index ? selected : null,
            'aria-selected': i === index,
            title: '/' + name + (param ? ' ' + param : '') + '\n' + hint,
            onMouseDown: (e) => e.preventDefault(),
            onMouseMove: hover && i !== index ? () => hover(i) : undefined,
            onClick: () => choose(name),
          },
          icon(glyph, 14),
          h('span', { className: 'cx-command-label cx-crop' }, label),
          h('span', { className: 'cx-command-alias cx-crop' }, name),
          h('span', { className: 'cx-command-desc cx-crop' }, hint),
        ),
      ),
    ),
    !items.length &&
      h(
        'div',
        { className: 'cx-empty' },
        tr('没有匹配的指令。输入 /help 查看可用指令。'),
      ),
  )
}
function useResources(kind, project, query) {
  const [state, set] = useState(null)
  const [retry, again] = useState(0)
  const search = kind === 'mention' ? query.trim() : ''
  useEffect(() => {
    const controller = new AbortController()
    set(null)
    if (!kind || (kind === 'mention' && !search)) return
    const timer = setTimeout(
      async () => {
        try {
          const params = new URLSearchParams({
            command: kind,
            project,
            query: search,
          })
          const response = await fetch('api/codex/commands?' + params, {
            cache: 'no-store',
            signal: controller.signal,
          })
          const result = await response.json()
          if (!controller.signal.aborted) set({ result, search, project })
        } catch {
          if (!controller.signal.aborted)
            set({
              result: { error: tr('无法读取项目数据。') },
              search,
              project,
            })
        }
      },
      kind === 'mention' ? 180 : 0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [project, kind, search, retry])
  return [
    state?.project === project && state.search === search
      ? state.result
      : null,
    again,
  ]
}
function CommitPicker({ project, choose, detached }) {
  const [data, refresh] = useResources('commits', project)
  const [filter, setFilter] = useState('')
  const calendar = new Intl.DateTimeFormat(language(), {
    dateStyle: 'medium',
    timeZone: 'UTC',
  })
  const list = data?.commits?.filter(({ sha, subject }) =>
    (sha + ' ' + subject).toLowerCase().includes(filter.trim().toLowerCase()),
  )
  return h(
    'div',
    { className: 'cx-templates cx-commits' },
    h(
      'small',
      null,
      detached
        ? tr('在独立只读会话中审查所选提交。')
        : tr('在当前会话中只读审查所选提交。'),
      ' ',
      tr('按哈希或标题筛选最近 30 条提交'),
    ),
    h(
      'div',
      { className: 'cx-flex' },
      h(SearchInput, {
        name: 'commit-filter',
        autoComplete: 'off',
        spellCheck: false,
        value: filter,
        onChange: (e) => setFilter(e.target.value),
        placeholder: tr('筛选提交') + '…',
        'aria-label': tr('筛选提交'),
        onKeyDown: (e) => {
          if (
            e.key !== 'Enter' ||
            e.nativeEvent?.isComposing ||
            e.keyCode === 229 ||
            list?.length !== 1
          )
            return
          e.preventDefault()
          choose(list[0].sha)
        },
      }),
      compactButton({ onClick: () => refresh((n) => n + 1) }, tr('刷新')),
    ),
    !data && h('small', { role: 'status' }, tr('正在加载…')),
    data?.error && h('small', { role: 'alert' }, tr(data.error)),
    list?.length === 0 &&
      h('small', { role: 'status' }, tr('没有匹配的提交。')),
    list?.map(({ sha, subject, date }) =>
      h(
        'section',
        { key: sha },
        h('strong', { translate: 'no' }, subject || sha.slice(0, 10)),
        h(
          'div',
          { className: 'cx-flex' },
          h('code', { title: sha, translate: 'no' }, sha.slice(0, 10)),
          h(Copy, { text: sha }),
          h(
            'time',
            { dateTime: date },
            Number.isFinite(Date.parse(date))
              ? calendar.format(new Date(date))
              : date,
          ),
          decisionButton(
            {
              onClick: () => choose(sha),
              'aria-label': tr('审查提交 {sha}', { sha: sha.slice(0, 10) }),
            },
            tr('审查提交'),
          ),
        ),
      ),
    ),
  )
}

function FileList({
  menu,
  update,
  state,
  index,
  choose,
  id,
  keys,
  references,
}) {
  const selected = useRef(null)
  useLayoutEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' })
  }, [state, index])
  return h(
    Fragment,
    null,
    references &&
      h(
        'div',
        { className: 'cx-flex cx-ref-head' },
        h(
          'button',
          { type: 'button', onClick: references },
          icon('history', 15),
          tr('引用历史会话'),
          icon('right', 14),
        ),
      ),
    !menu.inline &&
      h(
        'div',
        { className: 'cx-flex cx-search' },
        icon('search', 16),
        h(SearchInput, {
          'aria-label': tr('搜索'),
          placeholder: tr('搜索项目文件和文件夹'),
          value: menu.query,
          onChange: (e) =>
            update({ ...menu, index: 0, query: e.target.value }),
          onKeyDown: keys,
          'aria-controls': id,
          'aria-activedescendant':
            index >= 0 ? id + '-' + index : undefined,
        }),
      ),
    h(
      'div',
      { role: 'listbox', id, 'aria-label': tr('项目文件和文件夹') },
      state?.files?.length
        ? state.files.map((path, i) => {
            const folder = path.endsWith('/')
            const name = basename(path) + (folder ? '/' : '')
            return h(
              'button',
              {
                type: 'button',
                key: path,
                title: path,
                className: 'cx-option',
                role: 'option',
                id: id + '-' + i,
                'aria-selected': i === index,
                ref: i === index ? selected : null,
                onMouseDown: (e) => e.preventDefault(),
                onClick: () => choose(path),
              },
              fileIcon(path, folder),
              h('span', { className: 'cx-crop' }, name),
              path !== name &&
                h(
                  'small',
                  { className: 'cx-crop' },
                  path.slice(0, -name.length),
                ),
              i === index && icon('insert', 14),
            )
          })
        : h(
            'div',
            { className: 'cx-empty', role: 'status' },
            state?.error ||
              (!menu.query.trim()
                ? tr('输入文件或文件夹名称')
                : state
                  ? tr('没有匹配的结果')
                  : tr('正在搜索…')),
          ),
    ),
  )
}
function CommandResults({ kind, project, initial, insert }) {
  const [query, setQuery] = useState(initial)
  const [state, again] = useResources(kind, project, query)
  const lines = kind === 'skills' ? state?.skills : state?.servers
  const filtered = (lines || []).filter(({ name, description }) =>
    (name + ' ' + (description || ''))
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  return h(
    Fragment,
    null,
    h(
      'p',
      { className: 'cx-lead' },
      kind === 'mcp'
        ? tr('仅显示本机 CLI 配置的服务及启用状态。')
        : tr('选择技能，将 $技能名 插入输入框。'),
    ),
    kind === 'skills' &&
      h(SkillInstall, {
        refresh: () => {
          setQuery('')
          again((n) => n + 1)
        },
      }),
    h(
      'div',
      { className: 'cx-flex cx-filter' },
      icon('search', 16),
      h('input', {
        autoFocus: true,
        'aria-label': tr('搜索'),
        placeholder: tr('搜索'),
        value: query,
        onChange: (e) => setQuery(e.target.value),
      }),
      h(
        'button',
        {
          title: tr('刷新'),
          'aria-label': tr('刷新'),
          onClick: () => again((n) => n + 1),
        },
        icon('refresh', 15),
      ),
    ),
    h(
      'div',
      { className: 'cx-sheet cx-resources' },
      state?.error
        ? h(
            'div',
            { className: 'cx-empty cx-error', role: 'alert' },
            state.error,
          )
        : !filtered.length
          ? h(
              'div',
              { className: 'cx-empty', role: 'status' },
              !state ? tr('正在读取…') : tr('没有匹配的结果'),
            )
          : filtered.map(({ name, enabled, description }, i) =>
              kind === 'mcp'
                ? h(
                    'div',
                    { key: name, className: 'cx-flex cx-server' },
                    icon('terminal'),
                    h('span', { className: 'cx-crop' }, name),
                    h(
                      'small',
                      { className: enabled ? 'cx-success' : '' },
                      enabled ? tr('已启用') : tr('已停用'),
                    ),
                  )
                : h(
                    'button',
                    {
                      key: name + i,
                      type: 'button',
                      className: 'cx-option',
                      disabled: enabled === false,
                      onClick: () => insert('$' + name + ' '),
                    },
                    icon('book'),
                    h(
                      'span',
                      null,
                      h('strong', null, name),
                      description && h('small', null, description),
                    ),
                    enabled === false ? tr('已停用') : icon('right', 14),
                  ),
            ),
    ),
  )
}

function exportChat(messages) {
  const text = messages
    .filter((m) => ['你', 'Codex'].includes(m.kind))
    .map((m) => '## ' + m.kind + '\n\n' + m.text)
    .join('\n\n')
  if (!text) throw Error(tr('当前会话还没有可以导出的消息。'))
  downloadMarkdown(
    new Blob([text], { type: 'text/markdown;charset=utf-8' }),
  )
}
function downloadMarkdown(blob, prefix = 'codex-', extension = '.md') {
  downloadBlob(blob, prefix + new Date().toISOString().slice(0, 10) + extension)
}
function downloadBlob(blob, name) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
