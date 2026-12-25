function SkillInstall({ refresh }) {
  const [source, setSource] = useState('')
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState(null)
  const [names, setNames] = useState(null)
  async function browse() {
    setPending(true)
    setResult(null)
    try {
      const r = await fetch('api/codex/skills', { cache: 'no-store' })
      const data = await r.json()
      if (!r.ok || !Array.isArray(data.names)) throw Error()
      setNames(data.names)
    } catch {
      setResult({ error: tr('无法读取精选技能，请检查 GitHub 连接。') })
    } finally {
      setPending(false)
    }
  }
  const file = useRef(null)
  const folder = useRef(null)
  async function install(files) {
    const url = source.trim()
    const label = files
      ? files[0].webkitRelativePath?.split('/')[0] || files[0].name
      : url
    if (
      !(await confirmAction(
        tr('将技能「{name}」安装到所有项目？请仅安装可信来源的技能。', {
          name: label,
        }),
      ))
    )
      return
    setPending(true)
    setResult(null)
    try {
      let payload = { source: 'github', url }
      if (files) {
        if (
          files.length > 256 ||
          files.reduce((n, f) => n + f.size, 0) > 8388608
        ) {
          setResult({ error: tr('最多 256 个文件，共 8 MiB。') })
          return
        }
        const entries = await Promise.all(
          files.map(async (f) => {
            const path = f.webkitRelativePath
              ? f.webkitRelativePath.split('/').slice(1).join('/')
              : f.name
            const bytes = new Uint8Array(await f.arrayBuffer())
            let text = ''
            for (let i = 0; i < bytes.length; i += 16384)
              text += String.fromCharCode(...bytes.subarray(i, i + 16384))
            return { path, data: btoa(text) }
          }),
        )
        payload =
          entries.length === 1 &&
          !files[0].webkitRelativePath &&
          /\.(zip|skill)$/i.test(files[0].name)
            ? { source: 'zip', data: entries[0].data }
            : { source: 'files', files: entries }
      }
      const response = await fetch('api/codex/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, confirmed: true }),
      })
      if (response.status === 409)
        return setResult({ error: tr('同名技能已存在，未覆盖。') })
      const { name } = await response.json()
      if (!response.ok || !name) throw Error()
      setResult({ name })
      setNames((old) => old?.filter((id) => id !== name) ?? null)
      setSource('')
      refresh()
    } catch {
      setResult({
        error: tr(
          '安装失败，请检查来源、SKILL.md 和 CLI。GitHub 和 ZIP 需要 Python 3。',
        ),
      })
    } finally {
      setPending(false)
    }
  }
  function select(e) {
    const files = Array.from(e.target.files).filter(
      (f) => !f.webkitRelativePath.split('/').some((p) => p.startsWith('.')),
    )
    e.target.value = ''
    if (files.length) install(files)
  }
  function button(label, onClick, primary = false) {
    const props = {
      type: 'button',
      disabled: pending || (primary && !source.trim()),
      onClick,
    }
    return ui.Button
      ? atom(
          ui.Button,
          { ...props, variant: primary ? 'primary' : undefined },
          label,
        )
      : h('button', { ...props, className: 'cx-action' }, label)
  }
  return h(
    'details',
    { className: 'cx-sheet cx-skill-install' },
    h('summary', null, tr('安装或导入技能')),
    h(
      'div',
      { className: 'cx-api' },
      h(
        'small',
        null,
        tr('输入官方精选技能名或 GitHub 技能目录链接，也可导入本地文件。'),
      ),
      names
        ? h(
            'div',
            { className: 'cx-pref-line' },
            pick(
              tr('精选技能'),
              names.includes(source) ? source : '',
              [
                ['', names.length ? tr('精选技能') : tr('没有匹配的结果')],
                ...names.map((n) => [n, n]),
              ],
              setSource,
            ),
          )
        : h('div', null, button(tr('精选技能'), browse)),
      h(SearchInput, {
        'aria-label': tr('技能来源'),
        value: source,
        disabled: pending,
        placeholder: 'https://github.com/owner/repo/tree/main/skills/example',
        onChange: (e) => setSource(e.target.value),
      }),
      h(
        'div',
        { className: 'cx-flex', style: { flexWrap: 'wrap' } },
        button(tr('安装技能'), () => install(), true),
        button(tr('导入文件'), () => file.current.click()),
        button(tr('导入文件夹'), () => folder.current.click()),
        h('input', {
          type: 'file',
          hidden: true,
          ref: file,
          accept: '.md,.zip,.skill',
          onChange: select,
        }),
        h('input', {
          type: 'file',
          hidden: true,
          ref: folder,
          webkitdirectory: '',
          multiple: true,
          onChange: select,
        }),
      ),
      h(
        'small',
        null,
        'SKILL.md · ZIP · .skill · ' + tr('最多 256 个文件，共 8 MiB。'),
      ),
      pending && h('small', { role: 'status' }, tr('正在处理…')),
      result &&
        (result.error
          ? h('small', { role: 'alert', className: 'cx-error' }, result.error)
          : h(
              'strong',
              { role: 'status' },
              tr('已安装 {name}，下一轮即可使用。', { name: result.name }),
            )),
    ),
  )
}
