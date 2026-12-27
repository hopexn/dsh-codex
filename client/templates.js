function localId() {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : crypto.getRandomValues(new Uint32Array(4)).join('-')
}
const templatesKey = 'dsh.codex.templates.v1'
function readTemplates() {
  try {
    const value = JSON.parse(localStorage.getItem(templatesKey))
    if (Array.isArray(value))
      return value.filter(
        (item) =>
          item &&
          typeof item.name === 'string' &&
          typeof item.body === 'string' &&
          typeof item.project === 'string' &&
          typeof item.id === 'string',
      )
  } catch {}
  return []
}
const paramPattern = /\{\{([^{}\r\n]{1,60})\}\}/gu
function ScheduleDraft({ project, tools, initial, edit }) {
  const [body, change] = useState(initial)
  const [error, fail] = useState('')
  const available = tools?.schedules?.()
  const draft =
    available && tools.scheduleDraft && tools.workspace(project)?.workspaceId
  const text =
    tr(
      '请在当前项目中规划一项 DSH 定时任务。先与我确认执行时间、时区、工作范围和权限，再创建。每次执行时使用 codex_run 进行只读分析，并用 codex_result 获取结果。',
    ) +
    '\n\n' +
    body.trim()
  async function open(create) {
    try {
      if (create) await tools.scheduleDraft(project, text)
      else await tools.openSchedules()
    } catch {
      fail(tr('无法打开 DSH 自动化任务，请检查工作区和宿主版本。'))
    }
  }
  return h(
    'div',
    { className: 'cx-templates' },
    h('small', null, project),
    available &&
      decisionButton({ onClick: () => open(false) }, tr('打开 DSH 自动化任务')),
    h(
      'label',
      null,
      tr('时间和任务要求'),
      h('textarea', {
        rows: 5,
        value: body,
        maxLength: promptLimit - '/schedule '.length,
        name: 'schedule-draft',
        autoComplete: 'off',
        placeholder: tr(
          '例如，每个工作日早上 9 点汇总昨日提交并检查回归风险。',
        ),
        onChange: (e) => {
          change(e.target.value)
          edit(e.target.value)
        },
      }),
    ),
    h(
      'small',
      null,
      tr('仅准备文字草稿，不发送消息。请在 DSH 中核对任务、时间和权限。'),
    ),
    !draft &&
      h(
        'small',
        null,
        tr('当前宿主或项目不支持填写 DSH 草稿，可复制下面的要求。'),
      ),
    draft &&
      text.length > promptLimit &&
      h(
        'small',
        { role: 'alert' },
        tr('添加后会超过 32,000 字符，已保留原草稿。请缩短内容后重试。'),
      ),
    !!body.trim() &&
      h(
        'section',
        null,
        h('pre', null, text),
        h(
          'div',
          { className: 'cx-flex' },
          h(Copy, { text }),
          draft &&
            decisionButton(
              {
                disabled: text.length > promptLimit,
                onClick: () => open(true),
              },
              tr('追加到 DSH 草稿'),
              true,
            ),
        ),
      ),
    error && h('small', { role: 'alert', className: 'cx-error' }, error),
  )
}
function TaskTemplates({ project, insert, prompt, schedule }) {
  const [items, update] = useState(readTemplates)
  const [form, edit] = useState(null)
  const [selected, choose] = useState(null)
  const [values, set] = useState({})
  const [error, fail] = useState('')
  const rows = items.filter(
    (row) => !row.project || row.project === project,
  )
  function save(item, remove = false) {
    const current = readTemplates().filter((row) => row.id !== item.id)
    if (!remove) current.unshift({ ...item, name: item.name.trim() })
    try {
      localStorage.setItem(templatesKey, JSON.stringify(current))
    } catch {
      return fail(tr('模板保存失败，请检查浏览器存储。'))
    }
    update(current)
    edit(null)
    choose(null)
    fail('')
  }
  function action(label, onClick, primary = false, disabled = false) {
    return decisionButton(
      { type: 'button', onClick, disabled },
      label,
      primary,
    )
  }
  function field(label, value, change, maxLength) {
    return h(
      'label',
      null,
      label,
      h(SearchInput, {
        'aria-label': label,
        value,
        onChange: (e) => change(e.target.value),
        maxLength,
      }),
    )
  }
  const params = selected
    ? [
        ...new Set(
          Array.from(selected.body.matchAll(paramPattern), (m) => m[1]),
        ),
      ]
    : []
  const filled = selected?.body.replace(paramPattern, (match, name) =>
    Object.hasOwn(values, name) ? values[name] : match,
  )
  return h(
    'div',
    { className: 'cx-templates' },
    error && h('div', { role: 'alert', className: 'cx-error' }, error),
    form
      ? h(
          Fragment,
          null,
          field(
            tr('模板名称'),
            form.name,
            (name) => edit({ ...form, name }),
            60,
          ),
          h(
            'label',
            null,
            tr('提示词模板'),
            h('textarea', {
              value: form.body,
              'aria-label': tr('提示词模板'),
              rows: 7,
              maxLength: promptLimit,
              onChange: (e) => edit({ ...form, body: e.target.value }),
            }),
          ),
          h(
            'small',
            null,
            tr('用双花括号标出参数，例如 {{file}}。模板保存在当前浏览器。'),
          ),
          line(
            tr('仅当前项目'),
            toggle(tr('仅当前项目'), !!form.project, (v) =>
              edit({ ...form, project: v ? project : '' }),
            ),
          ),
          h(
            'div',
            { className: 'cx-button-row' },
            action(tr('取消'), () => edit(null)),
            action(
              tr('保存'),
              () => save(form),
              true,
              !form.body.trim() || !form.name.trim(),
            ),
          ),
        )
      : selected
        ? h(
            Fragment,
            null,
            h('strong', null, selected.name),
            ...params.map((name) =>
              h(
                'div',
                { key: name },
                field(
                  name,
                  Object.hasOwn(values, name) ? values[name] : '',
                  (v) => set({ ...values, [name]: v }),
                  2000,
                ),
              ),
            ),
            h('pre', null, filled),
            h(
              'div',
              { className: 'cx-button-row' },
              action(tr('取消'), () => choose(null)),
              schedule &&
                action(
                  tr('定时任务'),
                  () => schedule(filled),
                  false,
                  params.some((name) => !values[name]?.trim()) ||
                    filled.length > promptLimit,
                ),
              action(
                tr('加入草稿'),
                () => {
                  if (!insert(filled))
                    fail(
                      tr(
                        '添加后会超过 32,000 字符，已保留原草稿。请缩短内容后重试。',
                      ),
                    )
                },
                true,
                params.some(
                  (name) =>
                    !Object.hasOwn(values, name) || !values[name].trim(),
                ),
              ),
            ),
          )
        : h(
            Fragment,
            null,
            h(
              'div',
              { className: 'cx-flex' },
              action(
                tr('新建模板'),
                () => edit({ id: localId(), name: '', body: '', project }),
                true,
              ),
              !!prompt.trim() &&
                action(tr('从草稿创建'), () =>
                  edit({ id: localId(), name: '', body: prompt, project }),
                ),
            ),
            ...rows.map((item) =>
              h(
                'section',
                { key: item.id },
                h('strong', null, item.name),
                h(
                  'small',
                  null,
                  item.project ? tr('仅当前项目') : tr('所有项目'),
                ),
                h('pre', null, item.body),
                h(
                  'div',
                  { className: 'cx-flex' },
                  action(
                    tr('使用模板'),
                    () => {
                      set({})
                      choose(item)
                      fail('')
                    },
                    true,
                  ),
                  action(tr('编辑'), () => edit(item)),
                  action(tr('删除模板'), async () => {
                    if (
                      await confirmAction(
                        tr('删除模板「{name}」？', { name: item.name }),
                      )
                    )
                      save(item, true)
                  }),
                ),
              ),
            ),
          ),
  )
}
