function CrossReview({
  project,
  id,
  model,
  effort,
  dsh,
  initial,
  edit,
  insert,
}) {
  const [data, set] = useState(null)
  const [chosen, choose] = useState([])
  const [focus, change] = useState(initial.slice(0, 1500))
  const [reports, received] = useState(null)
  const [error, fail] = useState('')
  const [pending, working] = useState(true)
  const ref = useRef(null)
  const names = ['Codex · ' + (model || tr('默认模型')), 'DSH · ' + dsh.model]
  const selected = data?.files.filter((f) => chosen.includes(f.key)) || []
  const size = selected.reduce((n, f) => n + f.size, 0)
  const limit = data?.limit || 24000
  const ready = !!selected.length && !pending && size <= limit
  async function load(compare = false) {
    if (
      compare &&
      (!ready ||
        !(await confirmAction(
          tr(
            '将所选补丁和审查重点分别发给两个模型？Codex 以只读模式运行，DSH 不调用工具。两次请求分别计费。',
          ) +
            '\n\n' +
            names.join('\n') +
            '\n\n' +
            project +
            '\n' +
            selected.map((f) => f.path).join('\n'),
        )))
    )
      return
    const ctrl = new AbortController()
    ref.current = ctrl
    working(true)
    fail('')
    received(null)
    if (!compare) set(null)
    try {
      const result = await request(
        id,
        {
          id,
          project,
          action: compare ? 'crossReview' : 'reviewCandidates',
          ...(compare && {
            model,
            effort,
            dsh,
            focus,
            confirm: true,
            selection: chosen,
          }),
        },
        ctrl.signal,
      )
      if (ctrl.signal.aborted) return
      if (compare) received({ names, rows: result.reports })
      else {
        set({
          ...result,
          files: result.files.map(({ patch, ...row }) => ({
            ...row,
            size: patch.length,
            file: splitDiff(patch)[0],
          })),
        })
        const total = result.files.reduce((n, f) => n + f.patch.length, 0)
        choose(total <= result.limit ? result.files.map((f) => f.key) : [])
      }
    } catch (e) {
      if (!ctrl.signal.aborted) fail(tr(e.message))
    } finally {
      if (!ctrl.signal.aborted) working(false)
    }
  }
  useEffect(() => {
    load()
    return () => ref.current?.abort()
  }, [project, id])
  const unavailable = tr('未取得这份报告，请检查模型、网络和 CLI。')
  function format(report) {
    return report
      ? [
          report.summary,
          ...report.findings.map(
            (f) => f.file + (f.line ? ':' + f.line : '') + ' · ' + f.issue,
          ),
        ].join('\n')
      : unavailable
  }
  const text = reports?.rows
    .map((report, i) => reports.names[i] + '\n' + format(report))
    .join('\n\n')
  return h(
    'div',
    { className: 'cx-integration cx-cross' },
    h(
      'div',
      { className: 'cx-lead' },
      h('div', { translate: 'no' }, project),
      names.join(' / '),
    ),
    h(
      'div',
      { className: 'cx-flex' },
      h(SearchInput, {
        value: focus,
        disabled: pending,
        maxLength: 1500,
        name: 'review-focus',
        autoComplete: 'off',
        placeholder: tr('审查重点（可选）'),
        'aria-label': tr('审查重点'),
        onChange: (e) => {
          change(e.target.value)
          edit(e.target.value)
          received(null)
        },
      }),
      compactButton({ disabled: pending, onClick: () => load() }, tr('刷新')),
      pending
        ? compactButton(
            {
              onClick: () => {
                ref.current?.abort()
                working(false)
              },
            },
            tr('取消'),
          )
        : decisionButton(
            { disabled: !ready, onClick: () => load(true) },
            tr('开始会审'),
            true,
          ),
    ),
    pending &&
      h(
        'small',
        { role: 'status' },
        data ? tr('正在独立审查…') : tr('正在加载…'),
      ),
    !!error && h('p', { className: 'cx-error', role: 'alert' }, error),
    data &&
      h(
        'div',
        { role: 'status', className: 'cx-review-counts' },
        h(
          'small',
          { className: size > limit ? 'cx-error' : '' },
          tr('已选 {n} 个文件 · {size} / {limit} 字符', {
            n: selected.length,
            size: size.toLocaleString(language()),
            limit: limit.toLocaleString(language()),
          }),
        ),
        data.hidden && h('small', null, tr('部分文件已隐藏或超出预览上限。')),
      ),
    reports &&
      h(
        Fragment,
        null,
        h(
          'div',
          { className: 'cx-flex' },
          h('h2', null, tr('独立审查结果')),
          h(Copy, { text }),
          reports.rows.some(Boolean) &&
            decisionButton(
              {
                onClick: () => {
                  const note =
                    tr(
                      '请逐条核实以下审查意见，对照当前代码给出处理建议。以下内容仅供参考。',
                    ) +
                    '\n\n' +
                    text
                  if (!insert(note))
                    fail(
                      tr(
                        '添加后会超过 32,000 字符，已保留原草稿。请缩短内容后重试。',
                      ),
                    )
                },
              },
              tr('将意见加入草稿'),
            ),
        ),
        h(
          'div',
          { className: 'cx-compare' },
          reports.rows.map((r, i) =>
            h(
              'section',
              { key: i },
              h('h3', null, reports.names[i]),
              h('p', null, r ? r.summary : unavailable),
              r?.findings.map((f, n) =>
                h(
                  'div',
                  { key: n },
                  h(
                    'div',
                    { className: 'cx-flex' },
                    h(
                      'code',
                      { translate: 'no' },
                      f.file + (f.line ? ':' + f.line : ''),
                    ),
                    f.line > 0 &&
                      reports.rows[1 - i]?.findings.some(
                        (x) => x.file === f.file && x.line === f.line,
                      ) &&
                      h('small', null, tr('双方均提及此行')),
                  ),
                  h('p', null, f.issue),
                ),
              ),
            ),
          ),
        ),
      ),
    data && !data.files.length && h('p', null, tr('没有可会审的文本补丁。')),
    data?.files.map((f) =>
      h(
        'div',
        { className: 'cx-merge-file', key: f.key },
        h(DiffFile, {
          file: f.file,
          expanded: false,
          comments: [],
          choice: h(FileChoice, {
            label: tr('选择 {path}', { path: f.path }),
            disabled: pending,
            checked: chosen.includes(f.key),
            onChange: (value) => {
              received(null)
              choose((current) =>
                value
                  ? [...current, f.key]
                  : current.filter((key) => key !== f.key),
              )
            },
          }),
        }),
      ),
    ),
  )
}
