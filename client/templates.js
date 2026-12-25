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
function TaskTemplates({ project, insert, prompt }) {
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
            { className: 'cx-flex' },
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
              { className: 'cx-flex' },
              action(tr('取消'), () => choose(null)),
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
