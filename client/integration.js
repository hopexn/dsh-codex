function FileChoice({ label, checked, onChange, disabled }) {
  const className = 'cx-file-choice'
  if (ui.Checkbox)
    return atom(ui.Checkbox, { className, label, checked, onChange, disabled })
  return h(
    'label',
    { className },
    h('input', {
      type: 'checkbox',
      disabled,
      checked,
      onChange: (e) => onChange(e.target.checked),
    }),
    label,
  )
}

function IntegrationStatus({ session, open, busy }) {
  const label = {
    passed: tr('上次整体验收通过'),
    changes: tr('上次整体验收需要修改'),
    inconclusive: tr('上次整体验收未给出结论'),
    blocked: tr('上次整体验收受阻'),
  }[session.integrated?.verdict]
  return h(
    'div',
    { className: 'cx-flex cx-integrated' },
    open && decisionButton({ onClick: open, disabled: busy }, tr('汇总与合并')),
    label && h('span', { role: 'status' }, label),
    open &&
      session.group &&
      h(
        'span',
        null,
        tr('并行总预算 {used} / {max} tokens', {
          used: session.group.total.toLocaleString(language()),
          max: session.group.budget.toLocaleString(language()),
        }),
      ),
  )
}

function ParallelReview({ session, request, verify, refresh, needsChecks }) {
  const [data, setData] = useState(null)
  const [pending, setPending] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState([])
  const [query, setQuery] = useState('')
  const { id, project, parallelTurn: turnId, write } = session
  const inputs = { id, project, turnId }
  const rows = useMemo(
    () =>
      (data?.lanes || []).map((lane) => ({
        ...lane,
        files: lane.files.map((row) => ({
          ...row,
          file: splitDiff(row.patch)[0],
          bytes: new TextEncoder().encode(row.patch).length,
          task: lane.title,
          name: row.path?.normalize('NFC').toLowerCase(),
        })),
      })),
    [data],
  )
  const files = rows.flatMap((r) => r.files)
  const chosen = files.filter((row) => selected.includes(row.key))
  const overLimit =
    chosen.length > 100 ||
    chosen.reduce((sum, f) => sum + f.bytes, 0) > 300000
  const overlaps = new Set(
    files.filter((row) => row.overlap).map((row) => row.name),
  )
  const reasons = {
    dirty: tr('主工作区已有改动'),
    unavailable: tr('工作树不可用或提交已变化'),
    truncated: tr('差异不完整，请在工作树中核对'),
    busy: tr('任务进行中，结束后请刷新'),
    unverified: tr('尚未通过验收，仅可预览'),
    changed: tr('差异已变化或缺少验收记录，请在子任务中重新验收。'),
  }
  async function load(signal) {
    setPending(true)
    setError('')
    setSelected([])
    try {
      const result = await request(
        id,
        { ...inputs, action: 'parallelPreview' },
        signal,
      )
      if (!signal?.aborted) setData(result)
    } catch (e) {
      if (!signal?.aborted) {
        setData(null)
        setError(tr(e.message))
      }
    } finally {
      if (!signal?.aborted) setPending(false)
    }
  }
  useEffect(() => {
    const ctrl = new AbortController()
    load(ctrl.signal)
    return () => ctrl.abort()
  }, [id, turnId, write])
  async function merge() {
    if (pending || !write || !chosen.length || overLimit) return
    const names = chosen.map((row) => row.task + ' · ' + row.path).join('\n')
    if (
      !(await confirmAction(
        tr('将所选文件合并到主工作区？保留暂存区和所有工作树，不提交。') +
          '\n\n' +
          project +
          '\n' +
          (data.branch || data.head) +
          '\n\n' +
          names,
      ))
    )
      return
    setPending(true)
    setError('')
    try {
      await request(id, {
        ...inputs,
        action: 'parallelMerge',
        expectedWrite: write,
        confirm: true,
        selection: selected,
      })
      refresh()
      await load()
    } catch (e) {
      setError(tr(e.message))
      setPending(false)
    }
  }
  function include(row, value) {
    setSelected((current) => {
      const next = current.filter(
        (key) =>
          !files.some(
            (f) =>
              f.key === key &&
              (f.name === row.name ||
                f.name.startsWith(row.name + '/') ||
                row.name.startsWith(f.name + '/')),
          ),
      )
      return value ? [...next, row.key] : next
    })
  }
  const matches = (row) =>
    row.file?.title.toLowerCase().includes(query.trim().toLowerCase())
  return h(
    'div',
    { className: 'cx-integration' },
    h(
      'div',
      { className: 'cx-lead' },
      h('div', { translate: 'no' }, project),
      data &&
        h(
          'code',
          { translate: 'no' },
          (data.branch || '') + ' ' + data.head.slice(0, 10),
        ),
    ),
    h(
      'div',
      { className: 'cx-integration-controls' },
      h(
        'div',
        { className: 'cx-flex' },
        h(SearchInput, {
          value: query,
          name: 'parallel-filter',
          autoComplete: 'off',
          spellCheck: false,
          placeholder: tr('筛选文件'),
          'aria-label': tr('筛选文件'),
          onChange: (e) => setQuery(e.target.value),
        }),
        compactButton({ disabled: pending, onClick: () => load() }, tr('刷新')),
        decisionButton(
          {
            disabled: pending || !write || !chosen.length || overLimit,
            onClick: merge,
          },
          tr('合并所选文件 ({n})', { n: chosen.length }),
          true,
        ),
      ),
      data &&
        h(
          'small',
          { role: 'status' },
          tr('{tasks} 个任务 · {files} 项变更 · {overlaps} 个重叠文件', {
            tasks: rows.length,
            files: files.length,
            overlaps: overlaps.size,
          }),
        ),
      pending && h('div', { role: 'status' }, tr('正在处理…')),
      overLimit &&
        h(
          'div',
          { className: 'cx-error', role: 'alert' },
          tr('所选差异过大，请分批合并。'),
        ),
      !write && h('div', null, tr('请先选择「允许修改项目」或「完全访问」')),
      error && h('div', { className: 'cx-error', role: 'alert' }, error),
      data?.integrated != null &&
        h(
          'div',
          { className: 'cx-flex', role: 'status' },
          data.token
            ? tr('本次已合并 {n} 个文件', { n: data.integrated })
            : tr('已合并的文件有变化或差异不完整，请核对主工作区。'),
          decisionButton(
            {
              disabled: pending || !data.token || (needsChecks && !write),
              onClick: () => verify(data.token),
            },
            tr('整体只读验收'),
          ),
          data.token &&
            session.integrated?.verdict &&
            h(IntegrationStatus, { session }),
        ),
    ),
    data &&
      !pending &&
      query &&
      !files.some(matches) &&
      h('p', { role: 'status' }, tr('没有匹配的文件。')),
    rows.map((lane) => {
      const visible = lane.files.filter(matches)
      if (query && !visible.length) return null
      return h(
        'section',
        { key: lane.id, className: 'cx-pref-group', 'aria-label': lane.title },
        h(
          'h2',
          { className: 'cx-flex' },
          lane.title,
          visible.length > 0 &&
            diffStats(
              visible.reduce((n, row) => n + row.file.added, 0),
              visible.reduce((n, row) => n + row.file.removed, 0),
            ),
        ),
        lane.reason && h('p', { className: 'cx-lead' }, reasons[lane.reason]),
        lane.hidden && h('small', null, tr('部分文件已隐藏或超出预览上限。')),
        !lane.reason &&
          !lane.hidden &&
          !visible.length &&
          h('small', null, tr('工作区没有变更。')),
        visible.map((row) =>
          h(
            'div',
            { className: 'cx-merge-file', key: row.key },
            h(DiffFile, {
              file: row.file,
              expanded: false,
              comments: [],
              choice:
                !row.reason &&
                !lane.reason &&
                h(FileChoice, {
                  label: tr('选择 {path}', { path: row.path }),
                  checked: selected.includes(row.key),
                  disabled: pending || !write,
                  onChange: (value) => include(row, value),
                }),
              note: row.reason
                ? row.applied
                  ? tr('已合并到主工作区')
                  : reasons[row.reason]
                : row.overlap &&
                  !lane.reason &&
                  tr('多个任务修改，选择一个版本'),
            }),
          ),
        ),
      )
    }),
  )
}

function ExecutionDiff({ session, request }) {
  const row = session.handoff
  const refs = row.changeRefs || []
  const [selected, select] = useState(null)
  const seq = refs.find((ref) => ref.seq === selected)?.seq ?? refs.at(-1)?.seq
  const [result, setResult] = useState(null)
  const [index, choose] = useState(null)
  const [detail, setDetail] = useState(null)
  const { id, project } = session
  const handoffId = row.id
  const payload = { action: 'handoffChanges', id, project, handoffId, seq }
  useEffect(() => {
    const ctrl = new AbortController()
    choose(null)
    setResult(null)
    request(id, payload, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setResult(data)
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setResult({ error: tr(e.message) })
      })
    return () => ctrl.abort()
  }, [id, handoffId, seq])
  useEffect(() => {
    setDetail(null)
    if (index == null || !result) return
    const ctrl = new AbortController()
    request(id, { ...payload, index }, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted)
          setDetail({ file: splitDiff(data.patch)[0], coarse: data.coarse })
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setDetail({ error: tr(e.message) })
      })
    return () => ctrl.abort()
  }, [result, index])
  return h(
    'div',
    { className: 'cx-integration' },
    h(
      'p',
      { className: 'cx-lead' },
      tr('显示每轮 DSH 执行期间的工作区变化，可能包含同期手动修改。'),
    ),
    h(
      'div',
      { className: 'cx-flex' },
      refs.map((ref) =>
        decisionButton(
          {
            key: ref.seq,
            'aria-pressed': ref.seq === seq,
            onClick: () => select(ref.seq),
          },
          tr('第 {n} 轮', { n: ref.turn }),
          ref.seq === seq,
        ),
      ),
    ),
    !result && h('p', { role: 'status' }, tr('正在加载…')),
    result?.error && h('p', { role: 'alert' }, result.error),
    result?.hidden && h('small', null, tr('部分文件已隐藏或超出预览上限。')),
    result?.files?.length === 0 &&
      !result.hidden &&
      h('p', { role: 'status' }, tr('工作区没有变更。')),
    result?.files?.map((file) =>
      h(
        'div',
        {
          key: seq + ':' + file.index,
          className: 'cx-merge-file cx-execution-file',
        },
        h(
          'div',
          { className: 'cx-flex' },
          compactButton(
            {
              disabled: file.binary || file.oversized,
              'aria-expanded': index === file.index,
              onClick: () => choose(index === file.index ? null : file.index),
            },
            file.path,
          ),
          file.binary || file.oversized
            ? h('small', null, tr('文件不可预览'))
            : diffStats(file.added, file.deleted),
        ),
        index === file.index &&
          (!detail
            ? h('small', { role: 'status' }, tr('正在加载…'))
            : detail.error
              ? h('small', { role: 'alert' }, detail.error)
              : h(
                  Fragment,
                  null,
                  detail.coarse &&
                    h('small', null, tr('差异计算超时，按整文件显示。')),
                  h(DiffFile, {
                    file: detail.file,
                    expanded: true,
                    embedded: true,
                    comments: [],
                  }),
                )),
      ),
    ),
  )
}
