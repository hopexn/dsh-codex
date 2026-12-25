function Handoff({
  session,
  model,
  submit,
  busy,
  pending,
  open,
  start,
  prefs,
  move,
  tasks,
}) {
  const [extra, setExtra] = useState('')
  const [split, setSplit] = useState(false)
  const [scopes, setScopes] = useState(['', ''])
  const row = session.handoff
  const status = row?.status
  const auto = session.auto
  const active = ['starting', 'executing', 'reviewing', 'waiting'].includes(
    auto?.phase,
  )
  const reason = {
    blocked: '请核对 Codex 建议后决定下一步',
    manual: '已转为手动接力，当前轮次继续运行',
    inconclusive: '验收未给出明确结论，自动接力已暂停',
    failed: '自动接力未能继续，请检查会话、模型和工作区权限',
    interrupted: '自动接力已暂停',
  }
  const labels = {
    starting: '正在创建 DSH 会话',
    running: 'DSH 执行中',
    stopping: '正在停止 DSH',
    blocked: 'DSH 任务受阻',
    waiting: 'DSH 等待处理',
    delivered: 'DSH 执行完成',
    ready: 'DSH 已完成 · 待验收',
    reviewing: 'Codex 只读验收中',
    changes: 'Codex 要求修改',
    passed: 'Codex 验收通过',
    failed: 'DSH 未完成，请查看执行详情',
    stopped: 'DSH 已停止',
    detached: '请在 DSH 核对执行状态',
  }
  const canWrite = session.write === true || session.write === 'full'
  function action(label, onClick, primary = false, disabled = false) {
    const props = {
      type: 'button',
      ...(primary &&
        (ui.Button ? { variant: 'primary' } : { className: 'cx-review' })),
      disabled: pending || disabled,
      onClick,
    }
    return ui.Button
      ? atom(ui.Button, props, tr(label))
      : h('button', props, tr(label))
  }
  async function send(name, question, fields) {
    if (question) {
      let message = tr(question, { model })
      if (
        session.write === 'full' &&
        ['handoffStart', 'handoffRetry'].includes(name)
      )
        message +=
          '\n\n' + tr('DSH 执行会话将同步为完全访问，可修改项目外文件。')
      if (!(await confirmAction(message))) return
    }
    return submit(name, {
      ...fields,
      spending: prefs?.spending,
      expectedWrite: session.write,
      handoffId: row?.id,
      model,
      turnId: session.handoffPlan,
    })
  }
  function usage(item) {
    if (!item) return null
    return h(
      'small',
      { title: tr('输入 {input} · 输出 {output}', item) },
      'DSH · ' + item.total.toLocaleString() + ' tokens',
      item.estimate != null &&
        ' · ' + tr('估算费用 {n}', { n: Number(item.estimate.toPrecision(5)) }),
    )
  }
  if (start) {
    const branches = tasks.filter(
      (t) =>
        t.parentId === session.id &&
        t.relation === 'parallel' &&
        t.parentTurnId === session.handoffPlan,
    )
    if (session.parallelTurn && session.parallelTurn === session.handoffPlan)
      return h(
        'span',
        { className: 'cx-handoff cx-parallel' },
        h('strong', null, tr('并行工作树')),
        branches.some((item) => item.handoffUsage) &&
          usage(
            branches.reduce(
              (sum, item) => {
                const u = item.handoffUsage
                if (u) {
                  for (const key of ['input', 'output', 'total'])
                    sum[key] += u[key]
                  if (u.estimate != null)
                    sum.estimate = (sum.estimate || 0) + u.estimate
                }
                return sum
              },
              { input: 0, output: 0, total: 0 },
            ),
          ),
        branches.map((item) =>
          h(
            'span',
            { key: item.id, className: 'cx-flex', title: item.project },
            action(item.title, () => move(item.project, item.id)),
            h('small', null, tr(labels[item.handoffStatus]) || taskLabel(item)),
            usage(item.handoffUsage),
          ),
        ),
        !branches.length && tr('请从历史会话查看并行任务'),
      )

    if (
      active ||
      !session.handoffPlan ||
      !model ||
      ['running', 'starting', 'stopping', 'reviewing'].includes(status) ||
      (row?.turnId === session.handoffPlan &&
        !['failed', 'stopped'].includes(status))
    )
      return null
    return h(
      'span',
      { className: 'cx-handoff-start' },
      action(
        '交给 DSH…',
        () =>
          send(
            'handoffStart',
            '将本版计划发送给 DSH（{model}）？允许它在当前工作区修改文件、调用宿主工具及子智能体。完成后由你发起 Codex 只读验收。',
          ),
        true,
        !canWrite || busy,
      ),
      !canWrite &&
        h('small', null, tr('请先选择「允许修改项目」或「完全访问」')),
      canWrite &&
        !session.parallelScope &&
        row?.turnId !== session.handoffPlan &&
        action('并行工作树', () => setSplit(!split), false, busy),
      split &&
        canWrite &&
        h(
          'span',
          { className: 'cx-handoff cx-parallel' },
          h(
            'small',
            null,
            tr(
              '每项从 HEAD 创建独立工作树，仅允许项目写入。不会复制未提交改动或自动合并。',
            ),
          ),
          scopes.map((value, i) =>
            h(SearchInput, {
              key: i,
              value,
              maxLength: 500,
              placeholder: tr('任务 {n} 的范围', { n: i + 1 }),
              'aria-label': tr('任务 {n} 的范围', { n: i + 1 }),
              onChange: (e) =>
                setScopes(scopes.map((x, j) => (i === j ? e.target.value : x))),
            }),
          ),
          h(
            'span',
            { className: 'cx-flex' },
            scopes.length < 4 &&
              action('添加任务', () => setScopes([...scopes, ''])),
            scopes.length > 2 &&
              action('移除末项', () => setScopes(scopes.slice(0, -1))),
            action(
              '并行执行并自动验收',
              () =>
                send(
                  'handoffParallel',
                  '为每项任务创建工作树，交给 DSH（{model}）并行执行并按当前返工上限自动验收？每项单独计费。',
                  { tasks: scopes, confirm: true, limit: prefs.reworkLimit },
                ),
              true,
              busy || scopes.some((x) => !x.trim()),
            ),
          ),
        ),
    )
  }
  const notice = auto?.phase === 'paused' ? tr(reason[auto.reason]) : null
  if (!row)
    return (
      notice && h('div', { className: 'cx-notice', role: 'status' }, notice)
    )
  return h(
    'section',
    { className: 'cx-handoff', 'aria-label': tr('DSH 执行任务') },
    h(
      'div',
      { className: 'cx-flex', role: 'status' },
      ui.StateDot &&
        h(ui.StateDot, {
          state: ['running', 'reviewing', 'starting', 'stopping'].includes(
            status,
          )
            ? 'ongoing'
            : status === 'passed'
              ? 'done'
              : ['failed', 'changes'].includes(status)
                ? 'error'
                : 'idle',
        }),
      h('strong', null, tr(row.waiting ? 'DSH 等待处理' : labels[status])),
      h('span', { className: 'cx-crop' }, row.model),
      row.children > 0 &&
        h('small', null, tr('子智能体 {n}', { n: row.children })),
    ),
    row.blocked &&
      status !== 'blocked' &&
      h('small', { role: 'alert' }, tr('DSH 任务受阻')),
    row.scope && h('small', null, row.scope),
    usage(row.usage),
    row.spending?.budget > 0 &&
      h(
        'small',
        { role: 'status' },
        tr('预算 {used} / {max} tokens', {
          used: row.usage?.total || 0,
          max: row.spending.budget,
        }),
        row.exhausted &&
          ' · ' +
            tr(
              row.meterLost
                ? '无法继续，DSH 用量统计中断'
                : '已达预算，停止执行',
            ),
      ),
    row.waiting &&
      h(
        'small',
        { role: 'alert' },
        tr(
          row.blockedBy === 'approval'
            ? '请打开执行详情处理审批'
            : '请打开执行详情回答问题',
        ),
      ),
    row.catalog?.length > 0 &&
      h(
        'details',
        null,
        h('summary', null, tr('子智能体 {n}', { n: row.catalog.length })),
        row.catalog.map((item) =>
          h(
            'div',
            {
              key: item.id,
              className: 'cx-flex',
              style: { paddingInlineStart: Math.min(item.depth - 1, 5) * 12 },
            },
            open ? action(item.name, () => open(item.id)) : item.name,
            item.tokens &&
              h(
                'small',
                null,
                (item.tokens.input + item.tokens.output).toLocaleString() +
                  ' tokens',
              ),
            h(
              'small',
              null,
              tr(
                item.waiting
                  ? 'DSH 等待处理'
                  : item.running
                    ? '执行中'
                    : '空闲',
              ),
            ),
          ),
        ),
      ),
    row.catalog
      ?.filter((item) => item.waiting)
      .map((item) =>
        h(
          'span',
          { key: item.id, role: 'alert' },
          item.name + ' · ',
          open && action('DSH 等待处理', () => open(item.id), true),
        ),
      ),
    auto &&
      auto.phase !== 'planning' &&
      h(
        'small',
        { role: 'status' },
        tr('自动返工 {used}/{max}', { used: auto.retries, max: auto.limit }),
        ' · ',
        notice ||
          tr(
            auto.phase === 'limit'
              ? '已达返工上限，请手动处理'
              : auto.phase === 'waiting'
                ? '等待 Codex 空闲'
                : auto.phase === 'passed'
                  ? '自动接力完成'
                  : '自动接力中',
          ),
      ),
    status === 'running' &&
      row.steps?.length > 0 &&
      h(PlanSteps, { plan: { plan: row.steps } }),
    status === 'running' &&
      !row.waiting &&
      canWrite &&
      row.write === session.write &&
      h(
        'div',
        { className: 'cx-flex' },
        h(SearchInput, {
          value: extra,
          maxLength: 4000,
          placeholder: tr('给 DSH 追加指令'),
          'aria-label': tr('给 DSH 追加指令'),
          onChange: (e) => setExtra(e.target.value),
          onKeyDown: (e) => {
            if (e.key === 'Enter') e.stopPropagation()
          },
        }),
        action(
          '追加指令',
          async () => {
            if (await send('handoffSteer', null, { text: extra }))
              setExtra((current) => (current === extra ? '' : current))
          },
          false,
          !extra.trim(),
        ),
      ),
    row.report &&
      h(
        'details',
        null,
        h('summary', null, tr('执行报告')),
        h('div', null, row.report),
      ),
    h(
      'div',
      { className: 'cx-flex' },
      active &&
        action(
          '转为手动',
          () => send('handoffPause'),
          false,
          auto.phase === 'starting',
        ),
      !active &&
        status === 'ready' &&
        action(
          '让 Codex 验收',
          () => send('handoffVerify'),
          true,
          busy || !model,
        ),
      !active &&
        status === 'changes' &&
        action(
          '退回 DSH 修复',
          () =>
            send('handoffRetry', '将本轮验收意见发送到原 DSH 会话继续修改？'),
          true,
          busy || !model || !canWrite,
        ),
      open && action('查看执行详情', () => open(row.sessionId)),
      status === 'running' &&
        action('停止任务', () =>
          send(
            'handoffStop',
            '停止此 DSH 会话和它的子智能体？已写入的改动会保留。',
          ),
        ),
      status === 'changes' &&
        !canWrite &&
        h('small', null, tr('请先选择「允许修改项目」或「完全访问」')),
    ),
  )
}
