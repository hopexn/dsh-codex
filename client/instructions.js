// Browser settings are snapshotted when a plan is sent. They never grant write access.
const prefKey = 'dsh.codex.preferences.v1'
const languages = {
  zh: '中文',
  en: 'English',
  ja: '日本語',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  ru: 'Русский',
  pt: 'Português',
}

const defaults = {
  projects: {},
  language: 'auto',
  sendOnEnter: true,
  steer: false,
  detached: false,
  naturalDsh: 'smart',
  autoHandoff: false,
  reworkLimit: 2,
  spending: { budget: 0, inputRate: 0, outputRate: 0 },
  showRecent: true,
  showUsage: true,
  warnQuota: true,
  taskNotices: true,
  access: 'read',
  approvals: false,
  model: '',
  effort: '',
}
// Keep permissions, login, provider and automation opt-in global. A project
// may only override these explicitly selected task preferences.
function projectProfile(value) {
  const profile = {}
  for (const name of ['model', 'apiModel', 'effort']) {
    if (typeof value?.[name] === 'string')
      profile[name] = value[name].slice(0, 128)
  }
  if (
    Number.isInteger(value?.reworkLimit) &&
    value.reworkLimit >= 0 &&
    value.reworkLimit <= 10
  )
    profile.reworkLimit = value.reworkLimit
  if (value?.spending)
    profile.spending = Object.fromEntries(
      Object.keys(defaults.spending).map((key) => {
        const n = value.spending[key]
        return [key, Number.isFinite(n) && n >= 0 ? n : 0]
      }),
    )
  if (
    Array.isArray(value?.checks) &&
    value.checks.length <= 3 &&
    value.checks.every((c) => typeof c === 'string' && c.length <= 256)
  )
    profile.checks = value.checks
  return profile
}
function loadPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(prefKey))
    if (!saved) return defaults
    return {
      projects: Object.fromEntries(
        Object.entries(saved.projects || {})
          .filter(([path, value]) => path && value && typeof value === 'object')
          .map(([path, value]) => [path, projectProfile(value)]),
      ),
      language:
        typeof saved.language === 'string' &&
        Object.hasOwn(languages, saved.language)
          ? saved.language
          : defaults.language,
      sendOnEnter: saved.sendOnEnter !== false,
      steer: saved.steer === true,
      detached: saved.detached === true,
      naturalDsh: ['off', 'confirm'].includes(saved.naturalDsh)
        ? saved.naturalDsh
        : defaults.naturalDsh,
      autoHandoff: saved.autoHandoff === true,
      spending: Object.fromEntries(
        Object.keys(defaults.spending).map((key) => {
          const value = saved.spending?.[key]
          return [key, Number.isFinite(value) && value >= 0 ? value : 0]
        }),
      ),
      reworkLimit:
        Number.isInteger(saved.reworkLimit) &&
        saved.reworkLimit >= 0 &&
        saved.reworkLimit <= 10
          ? saved.reworkLimit
          : defaults.reworkLimit,
      showRecent: saved.showRecent !== false,
      showUsage: saved.showUsage !== false,
      taskNotices: saved.taskNotices !== false,
      warnQuota: saved.warnQuota !== false,
      access: ['write', 'full'].includes(saved.access)
        ? saved.access
        : 'read',
      approvals: saved.approvals === true,
      apiModel: typeof saved.apiModel === 'string' ? saved.apiModel : '',
      model: typeof saved.model === 'string' ? saved.model : '',
      effort: typeof saved.effort === 'string' ? saved.effort : '',
    }
  } catch {
    return defaults
  }
}
function PageShell({
  title,
  headingContent = title,
  back,
  close,
  children,
}) {
  const heading = useRef(null)
  useLayoutEffect(() => {
    heading.current.focus({ preventScroll: true })
  }, [title])
  return h(
    'div',
    {
      className: 'cx-page',
      onKeyDown: (e) => {
        if (
          e.key === 'Escape' &&
          !e.nativeEvent.isComposing &&
          e.keyCode !== 229
        ) {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
      },
    },
    h(
      'div',
      { className: 'cx-flex cx-bar', 'data-window-drag': '' },
      h(
        'button',
        {
          className: 'cx-return',
          onClick: back,
          'aria-label': tr('返回 Codex'),
        },
        icon('left', 15),
        'Codex',
      ),
      h('span', { className: 'cx-slash' }, '/'),
      h('strong', { className: 'cx-crop' }, title),
      h(
        'button',
        {
          type: 'button',
          className: 'cx-close',
          onClick: close,
          'aria-label': tr('关闭{title}', { title }),
          title: tr('返回上一页 (Esc)'),
        },
        icon('close', 18),
      ),
    ),
    h(
      'div',
      { className: 'cx-page-scroll' },
      h(
        'div',
        { className: 'cx-page-body' },
        h('h1', { tabIndex: -1, ref: heading }, headingContent),
        children,
      ),
    ),
  )
}
function InstructionsPage({ project, id, write, request, back }) {
  const [base, setBase] = useState(null)
  const [text, setText] = useState('')
  const [pending, setPending] = useState('instructions')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const tabs = useId()
  const [mode, setMode] = useState('source')
  const dirty = base && text !== base.text
  const saving = pending === 'saveInstructions'
  async function update(save, signal) {
    const action = save ? 'saveInstructions' : 'instructions'
    setPending(action)
    setError('')
    try {
      const result = await request(
        id,
        {
          action,
          project,
          ...(save && { write, text, version: base.version }),
        },
        signal,
      )
      if (signal?.aborted) return
      setBase(result)
      setText(result.text)
      setSaved(save)
    } catch (err) {
      if (!signal?.aborted) setError(err.message)
    } finally {
      if (!signal?.aborted) setPending('')
    }
  }
  useEffect(() => {
    const controller = new AbortController()
    update(false, controller.signal)
    return () => controller.abort()
  }, [project, id])
  useEffect(() => {
    if (!dirty) return
    const warn = (event) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  async function discard(next) {
    if (saving) return
    if (
      !dirty ||
      (await confirmAction(tr('放弃对 AGENTS.md 的未保存修改？')))
    )
      next()
  }
  const close = () => discard(back)
  const canSave = write && dirty && !pending
  const preview = mode === 'preview'
  const modes = [
    { value: 'source', label: write ? tr('编辑') : tr('原文') },
    { value: 'preview', label: tr('预览') },
  ]
  const state = pending ? 'pending' : dirty ? 'dirty' : saved ? 'saved' : ''
  const reload = base ? tr('重新加载') : tr('重试')
  function status() {
    if (saving) return tr('正在保存…')
    if (pending) return tr('正在读取…')
    if (!base) return ''
    if (!write) return tr('只读')
    if (dirty) return tr('未保存')
    return saved ? tr('已保存') : ''
  }
  function saveKey(e) {
    if (
      !(e.metaKey || e.ctrlKey) ||
      e.shiftKey ||
      e.altKey ||
      e.key.toLowerCase() !== 's'
    )
      return
    e.preventDefault()
    e.stopPropagation()
    if (!e.nativeEvent.isComposing && e.keyCode !== 229 && canSave)
      update(true)
  }
  const placeholder = write
    ? tr('在这里写下项目约定、构建命令和测试方法。')
    : base?.version === null
      ? tr('尚无 AGENTS.md')
      : tr('文件为空')
  // Keep the textarea mounted so switching views retains its undo history,
  // selection and scroll position. Only parse Markdown on demand.
  function pane(name) {
    return {
      className: 'cx-instruction-pane',
      hidden: mode !== name,
      ...(ui.SegmentedControl && {
        role: 'tabpanel',
        id: tabs + '-' + name + '-panel',
        'aria-labelledby': tabs + '-' + name,
      }),
    }
  }
  return h(
    PageShell,
    {
      title: tr('项目指令'),
      headingContent: h(
        'span',
        { className: 'cx-flex cx-instruction-title' },
        fileIcon('AGENTS.md', false, 26),
        'AGENTS.md',
        h(
          'span',
          { className: 'cx-flex', role: 'status', 'data-state': state },
          state === 'saved' && icon('check', 15),
          status(),
        ),
      ),
      back: close,
      close,
    },
    h(
      'div',
      { className: 'cx-instructions', onKeyDown: saveKey },
      h(
        'div',
        { className: 'cx-flex cx-instruction-path' },
        icon('folder', 15),
        ui.PathLabel
          ? atom(ui.PathLabel, { path: project })
          : h('span', { className: 'cx-crop', title: project }, project),
      ),
      error &&
        h(
          'div',
          { role: 'alert', className: 'cx-flex cx-error' },
          icon('alert', 16),
          tr(error),
        ),
      !base &&
        !pending &&
        h(
          'div',
          null,
          decisionButton({ onClick: () => update(false) }, reload),
        ),
      base &&
        h(
          'div',
          { className: 'cx-instruction-file' },
          h(
            'div',
            { className: 'cx-flex cx-instruction-tools' },
            ui.SegmentedControl
              ? atom(ui.SegmentedControl, {
                  id: tabs,
                  label: 'AGENTS.md',
                  value: mode,
                  options: modes,
                  onChange: setMode,
                })
              : compactButton(
                  {
                    onClick: () => setMode(preview ? 'source' : 'preview'),
                  },
                  modes[preview ? 0 : 1].label,
                ),
            h(
              'div',
              { className: 'cx-flex cx-instruction-actions' },
              text && h(Copy, { text }),
              compactButton(
                {
                  type: 'button',
                  disabled: !!pending,
                  'aria-label': reload,
                  title: reload,
                  onClick: () => discard(() => update(false)),
                },
                icon('refresh', 16),
              ),
              write &&
                compactButton(
                  {
                    type: 'button',
                    disabled: !canSave,
                    onClick: () => update(true),
                    'aria-label': tr('保存'),
                    'aria-keyshortcuts': macKeys ? 'Meta+S' : 'Control+S',
                    ...(ui.Button
                      ? { variant: 'primary', size: 'md' }
                      : { className: 'cx-primary' }),
                  },
                  h(
                    Fragment,
                    null,
                    tr('保存'),
                    h(
                      'span',
                      {
                        className: 'cx-instruction-keys',
                        'aria-hidden': true,
                      },
                      macKeys ? '⌘S' : 'Ctrl+S',
                    ),
                  ),
                ),
            ),
          ),
          h(
            'div',
            pane('source'),
            h('textarea', {
              'aria-label': 'AGENTS.md',
              autoFocus: true,
              spellCheck: false,
              autoCapitalize: 'off',
              placeholder,
              readOnly: !write || !!pending,
              value: text,
              onChange: (e) => {
                setText(e.target.value)
                setSaved(false)
              },
            }),
          ),
          h(
            'div',
            pane('preview'),
            preview &&
              h(
                'div',
                { className: 'cx-instruction-preview', tabIndex: 0 },
                text.trim()
                  ? h(
                      NativeBoundary,
                      { fallback: h('pre', null, text) },
                      h(Reply, { text, documentName: 'AGENTS.md' }),
                    )
                  : h('small', null, placeholder),
              ),
          ),
        ),
      base &&
        !write &&
        h(
          'span',
          { className: 'cx-instruction-path' },
          tr('请先在对话中允许修改项目。'),
        ),
      base?.version === null &&
        write &&
        h(
          'span',
          { className: 'cx-instruction-path' },
          tr('文件不存在，保存时创建。'),
        ),
    ),
  )
}
function line(label, control, hint) {
  return h(
    'div',
    { className: 'cx-pref-line' },
    h(
      'div',
      null,
      h('strong', null, label),
      hint && h('small', null, hint),
    ),
    control,
  )
}
function prefGroup(label, ...rows) {
  return h(
    'section',
    { className: 'cx-pref-group' },
    h('h2', null, label),
    h('div', { className: 'cx-sheet' }, ...rows),
  )
}
function pick(label, value, options, select) {
  return h(
    'select',
    { 'aria-label': label, value, onChange: (e) => select(e.target.value) },
    options.map(([id, name]) => h('option', { value: id, key: id }, name)),
  )
}
function toggle(label, checked, onChange, disabled = false) {
  if (ui.Switch) return atom(ui.Switch, { label, checked, onChange, disabled })
  return h(
    'button',
    {
      className: 'cx-switch',
      disabled,
      role: 'switch',
      'aria-label': label,
      'aria-checked': checked,
      onClick: () => onChange(!checked),
    },
    h('i'),
  )
}
