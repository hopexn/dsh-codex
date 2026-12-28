function GeneralPreferences({ prefs, save }) {
  return h(
    Fragment,
    null,
    prefGroup(
      tr('常规'),
      line(
        tr('语言'),
        pick(
          tr('语言'),
          prefs.language,
          [['auto', tr('跟随 DSH')], ...Object.entries(languages)],
          (language) => save({ language }),
        ),
      ),
      line(
        tr('后台任务通知'),
        toggle(tr('后台任务通知'), prefs.taskNotices, (taskNotices) =>
          save({ taskNotices }),
        ),
      ),
      line(
        tr('首页显示最近会话'),
        toggle(tr('首页显示最近会话'), prefs.showRecent, (showRecent) =>
          save({ showRecent }),
        ),
      ),
      line(
        tr('显示回复下方的上下文用量'),
        toggle(
          tr('显示回复下方的上下文用量'),
          prefs.showUsage,
          (showUsage) => save({ showUsage }),
        ),
      ),
    ),
    prefGroup(
      tr('消息输入'),
      line(
        tr('发送快捷键'),
        pick(
          tr('发送快捷键'),
          prefs.sendOnEnter ? 'enter' : 'mod',
          [
            ['enter', 'Enter'],
            ['mod', '⌘ / Ctrl + Enter'],
          ],
          (value) => save({ sendOnEnter: value === 'enter' }),
        ),
        prefs.sendOnEnter ? tr('Shift + Enter 换行') : tr('Enter 换行'),
      ),
    ),
  )
}

// Both the DSH settings section and the panel share a browser preference.
// Read the active host locale without changing DSH or remounting the chat.
let localeService
let subscribeTheme
let preferences = loadPreferences()
const preferenceChanges = new Set()
const subscribePreferences = (notify) => {
  preferenceChanges.add(notify)
  return () => preferenceChanges.delete(notify)
}
const readPreferences = () => preferences
const subscribeLocale = (notify) => localeService.subscribe(notify)
function language() {
  if (preferences.language !== 'auto') return preferences.language
  const active = localeService.getSnapshot().active
  return Object.hasOwn(languages, active) ? active : 'en'
}
const localeColumns = Object.keys(languages).slice(1)
function tr(source, params) {
  if (!source || !Object.hasOwn(translations, source)) return source
  const id = language()
  const row = translations[source]
  const text =
    id === 'zh' ? source : (row[localeColumns.indexOf(id)] ?? row[0])
  return params ? text.replace(/\{(\w+)\}/g, (_, key) => params[key]) : text
}
function storePreferences(value) {
  preferences = value
  for (const notify of preferenceChanges) notify()
  try {
    localStorage.setItem(prefKey, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
function usePreferences() {
  useSyncExternalStore(subscribeLocale, language)
  return useSyncExternalStore(subscribePreferences, readPreferences)
}

function HostSettings() {
  const prefs = usePreferences()
  const [stored, setStored] = useState(true)
  function save(patch) {
    const value = { ...prefs, ...patch }
    setStored(storePreferences(value))
  }
  return h(
    'div',
    {
      className: 'dscx cx-host-settings',
      lang: language(),
    },
    h('style', null, css),
    h(
      'div',
      { className: 'cx-host-settings-body' },
      h('h2', null, 'Codex'),
      h(GeneralPreferences, { prefs, save }),
      prefGroup(tr('命令行工具'), h(CliSettings)),
      !stored && h('p', { role: 'alert' }, tr('当前浏览器无法保存设置。')),
      h('p', null, tr('模型、权限和归档可在 Codex 面板的设置中管理。')),
    ),
  )
}

function CliSettings({ cli }) {
  const [info, setInfo] = useState(cli || {})
  const [pending, setPending] = useState('local')
  const [confirming, confirm] = useState(false)
  const request = useRef(null)
  async function load(action) {
    const { signal } = request.current
    setPending(action)
    try {
      let response = await fetch('api/codex/cli', {
        cache: 'no-store',
        signal,
        ...(action !== 'local' && {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            action === 'upgrade'
              ? {
                  action,
                  confirmed: true,
                  executable: info.executable,
                  version: info.version,
                  latest: info.latest,
                }
              : { action },
          ),
        }),
      })
      let result = await response.json()
      while (response.ok && result?.status === 'updating') {
        setPending('upgrade')
        await new Promise((resolve) => setTimeout(resolve, 1200))
        if (signal.aborted) return
        response = await fetch('api/codex/cli?progress=1', {
          signal,
          cache: 'no-store',
        })
        result = await response.json()
      }
      if (!response.ok || !result?.status) throw Error()
      if (!signal.aborted)
        setInfo(
          result.status === 'busy' ? { ...info, status: 'busy' } : result,
        )
    } catch {
      if (!signal?.aborted) setInfo({ ...info, status: 'error' })
    } finally {
      if (!signal?.aborted) setPending('')
    }
  }
  useEffect(() => {
    request.current = new AbortController()
    load('local')
    return () => request.current.abort()
  }, [])
  const { status, version, latest, executable } = info
  const available = status === 'available'
  const question =
    tr(
      '通过 npm 将这台机器上的 Codex CLI 从 {version} 升级到 {latest}？这会影响所有使用该路径的项目。',
      { version, latest },
    ) +
    '\n\n' +
    executable
  function upgrade() {
    if (ui.Modal && ui.Button) confirm(true)
    else if (window.confirm(question)) load('upgrade')
  }
  const message = {
    local: tr('正在读取…'),
    features: tr('正在读取本机 CLI 协议…'),
    check: tr('正在检查更新…'),
    upgrade: tr('正在升级…'),
    missing: tr('未找到 Codex CLI，请检查安装路径。'),
    invalid: tr('无法读取版本，请检查 CLI 和运行环境。'),
    offline: tr('无法连接 npm，请检查网络后重试。'),
    current: tr('没有可用更新'),
    available: tr('可升级至 {latest}', { latest }),
    manual: tr('最新版本为 {latest}，请通过原安装方式升级。', { latest }),
    changed: tr('路径或版本已变更，请重新检查。'),
    busy: tr('请等待任务或其他操作结束后再升级。'),
    updated: tr('升级成功'),
    failed: tr('未能确认升级成功，请检查网络和安装目录权限后重新检测。'),
    error: tr('未连接到 Codex 插件，请检查 DSH 服务'),
  }[pending || status]
  const success = ['current', 'updated'].includes(status)
  const error = [
    'missing',
    'invalid',
    'offline',
    'failed',
    'changed',
    'busy',
    'error',
  ].includes(status)
  return h(
    Fragment,
    null,
    line(
      'Codex CLI' + (version ? ' · ' + version : ''),
      h(
        'div',
        { className: 'cx-flex cx-cli-actions' },
        version &&
          decisionButton(
            {
              type: 'button',
              disabled: !!pending,
              onClick: () => load('features'),
            },
            tr('检测能力'),
          ),
        decisionButton(
          {
            type: 'button',
            disabled: !!pending,
            onClick: () => load('check'),
            ...(!ui.Button && { className: 'cx-action' }),
          },
          !version && !pending ? tr('重新检测') : tr('检查更新'),
        ),
        available &&
          decisionButton(
            {
              type: 'button',
              disabled: !!pending,
              onClick: upgrade,
              ...(!ui.Button && { className: 'cx-action' }),
            },
            tr('升级'),
            true,
          ),
      ),
      h(
        Fragment,
        null,
        executable && h('span', { className: 'cx-cli-path' }, executable),
        h(
          'span',
          {
            role: 'status',
            className:
              !pending && error
                ? 'cx-error'
                : !pending && success
                  ? 'cx-success'
                  : '',
          },
          message,
        ),
      ),
    ),
    info.features === null &&
      h('small', { role: 'status' }, tr('此 CLI 未提供可解析的协议清单。')),
    info.features &&
      prefGroup(
        tr('当前 CLI 声明的能力'),
        !info.features.accountScope &&
          h(
            'small',
            { role: 'status' },
            tr(
              '此 CLI 未声明按账号和会话筛选的能力，部分历史记录和委派结果可能无法恢复。可在 DSH 插件配置中用 executable 指定兼容的 CLI 路径。',
            ),
          ),
        ...[
          ['commit', tr('指定提交审查')],
          ['checks', tr('沙箱验收命令')],
          ['search', tr('历史正文搜索')],
          ['historyImages', tr('历史图片')],
          ['accountScope', tr('按账号筛选会话')],
          ['queue', tr('原生消息队列')],
          ['sections', tr('原生会话分组')],
          ['deleteThread', tr('删除本地会话')],
        ].map(([name, label]) =>
          line(
            label,
            h('small', null, info.features[name] ? tr('支持') : tr('未声明')),
          ),
        ),
      ),
    confirming &&
      h(ConfirmModal, {
        description: question,
        finish(ok) {
          confirm(false)
          if (ok) load('upgrade')
        },
      }),
  )
}

function checkDescription(checks) {
  return checks?.length
    ? '\n\n' +
        tr('验收前将以项目写入权限运行以下命令') +
        '\n' +
        checks.join('\n')
    : ''
}

function CheckSettings({ checks = [], save, project }) {
  const fieldId = useId()
  const [fields, change] = useState(() => [0, 1, 2].map((i) => checks[i] || ''))
  const [warning, setWarning] = useState('')
  const invalid = fields.findIndex((v) =>
    /[\x00-\x1f\x7f|;&<>"'`$\\\p{Cf}]/u.test(v),
  )
  const values = fields.map((v) => v.trim()).filter(Boolean)
  async function commit() {
    if (invalid !== -1) {
      document.getElementById(fieldId + '-' + invalid)?.focus()
      return setWarning(
        tr('请填写最多 3 条验收命令，每行限 256 字，不支持 Shell 语法。'),
      )
    }
    if (
      values.length &&
      !(await confirmAction(
        tr(
          '允许在此项目及其并行工作树中自动运行验收命令？命令可修改项目文件，部分输出会发送给 Codex。请仅使用可信命令，勿填写凭据。',
        ) +
          '\n\n' +
          project +
          checkDescription(values),
      ))
    )
      return
    setWarning('')
    save({ checks: values })
  }
  return prefGroup(
    tr('验收命令'),
    h(
      'small',
      { className: 'cx-lead' },
      tr(
        'DSH 执行和返工后，在 Codex 验收前按顺序运行。参数以空格分隔，单条限 120 秒。清空并保存可关闭。',
      ),
    ),
    ...['npm test', 'npm run build', 'npm run lint'].map((placeholder, i) =>
      line(
        tr('命令 {n}', { n: i + 1 }),
        h(SearchInput, {
          id: fieldId + '-' + i,
          value: fields[i],
          maxLength: 256,
          name: 'check-' + i,
          autoComplete: 'off',
          spellCheck: false,
          'aria-invalid': !!warning && invalid === i,
          'aria-describedby': warning && invalid === i ? fieldId : undefined,
          placeholder,
          'aria-label': tr('验收命令 {n}', { n: i + 1 }),
          onChange: (e) => {
            setWarning('')
            change(fields.map((v, j) => (j === i ? e.target.value : v)))
          },
        }),
      ),
    ),
    warning &&
      h('div', { id: fieldId, className: 'cx-error', role: 'alert' }, warning),
    decisionButton(
      {
        disabled: JSON.stringify(values) === JSON.stringify(checks),
        onClick: commit,
      },
      tr('保存验收命令'),
    ),
  )
}

function Preferences({
  prefs,
  projectOnly,
  save,
  catalog,
  refresh,
  cli,
  legacy,
  supportsFullAccess,
  handoffModel,
  login,
  changeProvider,
  stored,
  project,
  projects,
  manage,
}) {
  const { choices } = modelSettings(catalog, prefs.model, '')
  const models = (catalog?.models || []).map((m) => [
    m.id,
    displayModel(m.displayName || m.id),
  ])
  if (prefs.model && !models.some(([id]) => id === prefs.model))
    models.unshift([prefs.model, prefs.model])
  const [section, setSection] = useState('general')
  const [selection, setSelection] = useState(project)
  const path = projects.includes(selection) ? selection : projects[0]
  const sections = [
    ['general', 'gear', tr('常规')],
    ['model', 'model', tr('模型与任务')],
    ...(!legacy ? [['archive', 'archive', tr('归档管理')]] : []),
    ['account', 'person', tr('账号与 CLI')],
  ]
  return h(
    'div',
    { className: 'cx-preferences' },
    h(
      'nav',
      { 'aria-label': tr('设置分类') },
      sections.map(([id, glyph, label]) =>
        h(
          'button',
          {
            key: id,
            type: 'button',
            'aria-pressed': id === section,
            onClick: () => setSection(id),
          },
          icon(glyph, 17),
          label,
        ),
      ),
    ),
    h(
      'div',
      { className: 'cx-prefs-content' },
      section === 'general' && h(GeneralPreferences, { prefs, save }),
      section === 'model' &&
        h(
          Fragment,
          null,
          project &&
            !legacy &&
            prefGroup(
              tr('项目偏好'),
              line(
                tr('自定义当前项目'),
                toggle(tr('自定义当前项目'), projectOnly, async (value) => {
                  if (
                    !value &&
                    !(await confirmAction(
                      tr('移除此项目的独立设置和验收命令，恢复全局默认值？'),
                    ))
                  )
                    return
                  save({ projectOnly: value })
                }),
                project,
              ),
              h(
                'small',
                null,
                tr(
                  '单独保存模型、思考强度、预算、单价、返工上限与验收命令。权限和自动接力开关仍全局生效。',
                ),
              ),
            ),
          projectOnly &&
            !legacy &&
            h(CheckSettings, {
              checks: prefs.checks,
              project,
              save,
              key: project,
            }),
          prefGroup(
            tr('新会话默认值'),
            line(
              tr('默认权限'),
              pick(
                tr('默认权限'),
                prefs.access,
                [
                  ['read', tr('只读')],
                  ['write', tr('项目可写')],
                  ...(supportsFullAccess ? [['full', tr('完全访问')]] : []),
                ],
                async (access) => {
                  if (
                    access === 'full' &&
                    !(await confirmAction(
                      tr(
                        '将完全访问设为所有项目的新会话默认权限？\n\nCodex 将关闭 CLI 沙箱，可以执行命令、访问网络和修改项目外的文件，无需逐次确认。只在可信环境中启用。',
                      ),
                      true,
                    ))
                  )
                    return
                  save({ access })
                },
              ),
              prefs.access === 'full'
                ? h(
                    'span',
                    { className: 'cx-error' },
                    tr('新会话将关闭沙箱，可修改项目外的文件。'),
                  )
                : tr('适用于所有项目的新会话。已有会话保留原权限。'),
            ),
            !legacy &&
              prefs.access !== 'full' &&
              line(
                tr('默认按需审批'),
                toggle(tr('默认按需审批'), prefs.approvals, (approvals) =>
                  save({ approvals }),
                ),
                tr('允许 Codex 在需要额外权限时请求确认。'),
              ),
            line(
              tr('默认模型'),
              pick(
                tr('默认模型'),
                prefs.model,
                [['', catalog?.api ? tr('默认') : tr('跟随 CLI')], ...models],
                (model) => save({ model, effort: '' }),
              ),
              catalog?.error ||
                (!catalog ? tr('正在读取…') : tr('只对新建的会话生效。')),
            ),
            line(
              tr('默认思考强度'),
              pick(
                tr('默认思考强度'),
                prefs.effort,
                [
                  ['', tr('跟随 CLI')],
                  ...choices.map((c) => [c, effortLabel(c)]),
                ],
                (effort) => save({ effort }),
              ),
            ),
            line(
              tr('模型目录'),
              h(
                'button',
                {
                  className: 'cx-action',
                  onClick: refresh,
                  disabled: !catalog,
                },
                icon('refresh', 14),
                tr('刷新模型'),
              ),
              tr('使用当前项目的可用模型。'),
            ),
          ),
          !legacy &&
            handoffModel &&
            prefGroup(
              tr('计划接力'),
              line(
                tr('自然语言委派'),
                pick(
                  tr('自然语言委派'),
                  prefs.naturalDsh,
                  [
                    ['smart', tr('智能识别')],
                    ['confirm', tr('委派前始终确认')],
                    ['off', tr('仅使用指令和菜单')],
                  ],
                  (naturalDsh) => save({ naturalDsh }),
                ),
                tr(
                  '明确要求交给 DSH 时按当前权限执行。发送前可关闭 DSH 标签。',
                ),
              ),
              line(
                tr('自动接力'),
                toggle(tr('自动接力'), prefs.autoHandoff, (autoHandoff) =>
                  save({ autoHandoff }),
                ),
                tr(
                  'DSH（{model}）将按 Codex 当前权限执行新计划和返工，包括完全访问。Codex 只读验收。关闭面板后仍会运行，可能产生多轮模型费用。',
                  { model: handoffModel },
                ),
              ),
              ...[
                [
                  'budget',
                  'DSH Token 预算',
                  '每个任务含子智能体和返工。按回报用量停止，可能超出，0 不限。',
                ],
                [
                  'inputRate',
                  '每百万输入 Token 单价',
                  '含缓存，按统一单价估算。0 不计费。',
                ],
                [
                  'outputRate',
                  '每百万输出 Token 单价',
                  '使用与输入相同的货币单位。0 不计费。',
                ],
              ].map(([key, title, hint]) =>
                line(
                  tr(title),
                  h(SearchInput, {
                    key: project + ':' + projectOnly + ':' + key,
                    type: 'number',
                    min: 0,
                    max: key === 'budget' ? 1e9 : 1e6,
                    step: key === 'budget' ? 1 : 'any',
                    'aria-label': tr(title),
                    defaultValue: prefs.spending[key],
                    onChange: (e) => {
                      if (e.target.validity.valid)
                        save({
                          spending: {
                            ...prefs.spending,
                            [key]: Number(e.target.value),
                          },
                        })
                    },
                  }),
                  tr(hint),
                ),
              ),
              line(
                tr('最大返工次数'),
                pick(
                  tr('最大返工次数'),
                  String(prefs.reworkLimit),
                  Array.from({ length: 11 }, (_, i) => [String(i), String(i)]),
                  (v) => save({ reworkLimit: Number(v) }),
                ),
                tr(
                  '不含首次执行。设为 0 时只验收，不自动返工。设置从下次发送计划起生效。',
                ),
              ),
            ),
          !legacy &&
            prefGroup(
              tr('任务行为'),
              !legacy &&
                line(
                  tr('运行时追问'),
                  pick(
                    tr('运行时追问'),
                    prefs.steer ? 'steer' : 'queue',
                    [
                      ['queue', tr('排队发送')],
                      ['steer', tr('立即追加')],
                    ],
                    (v) => save({ steer: v === 'steer' }),
                  ),
                  tr('⌘ / Ctrl + Shift + Enter 可临时切换。'),
                ),
              !legacy &&
                line(
                  tr('独立审查会话'),
                  toggle(tr('独立审查会话'), prefs.detached, (detached) =>
                    save({ detached }),
                  ),
                  tr('使用单独的只读会话执行 /review。'),
                ),
              !legacy &&
                line(
                  tr('低额度提醒'),
                  toggle(tr('低额度提醒'), prefs.warnQuota, (warnQuota) =>
                    save({ warnQuota }),
                  ),
                  tr('任一窗口剩余不超过 10% 时提示，不影响运行中的任务。'),
                ),
            ),
        ),
      section === 'account' &&
        prefGroup(
          tr('账号与 CLI'),
          line(
            tr('登录与账号'),
            h(
              'button',
              { className: 'cx-action', onClick: login },
              icon('person', 15),
              tr('管理登录'),
              icon('right', 13),
            ),
            tr('使用运行 DSH 的机器上的 Codex 账号'),
          ),
          h(CliSettings, { cli }),
          line(
            tr('通信方式'),
            h('code', null, legacy ? 'exec --json' : 'app-server'),
          ),
        ),
      section === 'account' && h(ApiSettings, { changed: changeProvider }),
      section === 'archive' &&
        prefGroup(
          tr('归档管理'),
          path &&
            line(
              tr('项目'),
              pick(
                tr('归档项目'),
                path,
                projects.map((p) => [p, projectLabel(p, projects)]),
                setSelection,
              ),
            ),
          h(HistoryList, {
            key: path,
            project: path,
            archived: true,
            manage,
          }),
        ),
      !['archive', 'account'].includes(section) &&
        h(
          'div',
          { className: 'cx-prefs-footer cx-flex' },
          h(
            'span',
            { className: 'cx-flex', role: 'status' },
            icon(stored ? 'check' : 'alert', 14),
            stored
              ? tr('自动保存到当前浏览器')
              : tr('无法保存，设置仅本次有效'),
          ),
          h(
            'button',
            {
              type: 'button',
              onClick: async () => {
                if (
                  await confirmAction(
                    tr('恢复全部插件默认设置？会话和登录状态会保留。'),
                  )
                )
                  save(defaults)
              },
            },
            icon('reset', 14),
            tr('恢复默认设置'),
          ),
        ),
    ),
  )
}
