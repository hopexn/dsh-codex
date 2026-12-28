function HandoffFiles({
  session,
  row,
  action,
  send,
  canClean,
  openPlan,
  folded,
}) {
  const [view, setView] = useState(null)
  const query = useRef(null)
  useEffect(() => () => query.current?.abort(), [])
  async function open(file, name) {
    query.current?.abort()
    const ctrl = new AbortController()
    query.current = ctrl
    setView({ id: file.id, name })
    try {
      const result = await request(
        session.id,
        {
          action: 'handoffFile',
          id: session.id,
          project: session.project,
          expectedWrite: session.write,
          handoffId: session.handoff.id,
          fileId: file.id,
          name,
        },
        ctrl.signal,
      )
      if (ctrl.signal.aborted) return
      // Preserve the transcript's policy for Markdown image destinations.
      const native =
        name === 'plan.md' &&
        openPlan &&
        !result.text.includes('![') &&
        (await openPlan(file.id, result.text, ctrl.signal))
      if (!ctrl.signal.aborted)
        setView(
          native
            ? { id: file.id, name, native, path: result.path }
            : { id: file.id, name, ...result },
        )
    } catch (err) {
      if (!ctrl.signal.aborted)
        setView({ id: file.id, name, error: tr(err.message) })
    }
  }
  function preview(file) {
    if (view?.id !== file.id) return null
    if (view.error) return h('small', { role: 'alert' }, view.error)
    if (!view.native && view.text == null)
      return h('small', { role: 'status' }, tr('正在处理…'))
    return h(
      Fragment,
      null,
      h('small', null, view.path),
      !view.native &&
        h('pre', { tabIndex: 0, 'aria-label': view.name }, view.text),
    )
  }
  function entry(file, past) {
    return h(
      'section',
      { key: file.id, className: 'cx-file-record' },
      h('small', null, new Date(file.created).toLocaleString()),
      h(
        'span',
        { className: 'cx-flex' },
        file.names.map((name) =>
          h(
            Fragment,
            { key: name },
            action(
              name,
              () => open(file, name),
              view?.id === file.id && view.name === name,
            ),
          ),
        ),
        past &&
          canClean &&
          action('清理此记录', () =>
            send(
              'handoffClean',
              '删除这次委派的计划、报告和验收文件？对话和项目文件将保留。',
              { fileId: file.id, confirm: true },
            ),
          ),
      ),
      preview(file),
    )
  }
  if (folded)
    return h(
      Fragment,
      null,
      action('plan.md', () => open(row.file, 'plan.md')),
      !view?.native &&
        view &&
        h('div', { className: 'cx-file-record' }, preview(row.file)),
    )
  return h(
    'details',
    { className: 'cx-handoff-files' },
    h('summary', null, tr('计划与验收文件')),
    row.file && entry(row.file, false),
    row.history?.length > 0 &&
      h(
        'details',
        null,
        h('summary', null, tr('历史委派')),
        row.history
          .slice()
          .reverse()
          .map((file) => entry(file, true)),
      ),
  )
}

function Handoff({
  session,
  archived,
  revise,
  model,
  submit,
  busy,
  pending,
  open,
  openPlan,
  start,
  prefs,
  recoveryChecks,
  move,
  tasks,
  integrate,
  changes,
  workspaceDiff,
}) {
  const [expanded, expand] = useState(null)
  const [extra, setExtra] = useState('')
  const [split, setSplit] = useState(false)
  const [scopes, setScopes] = useState(['', ''])
  const [budget, setBudget] = useState('0')
  const [suggesting, suggest] = useState(false)
  const [proposal, setProposal] = useState(null)
  const [splitError, setSplitError] = useState('')
  const proposalRequest = useRef(null)
  useEffect(() => () => proposalRequest.current?.abort(), [])
  async function propose() {
    const ctrl = new AbortController()
    proposalRequest.current = ctrl
    suggest(true)
    setSplitError('')
    try {
      const result = await request(
        session.id,
        {
          id: session.id,
          project: session.project,
          action: 'parallelSuggest',
          turnId: session.handoffPlan,
        },
        ctrl.signal,
      )
      if (!ctrl.signal.aborted) setProposal(result)
    } catch (error) {
      if (!ctrl.signal.aborted) setSplitError(tr(error.message))
    } finally {
      if (proposalRequest.current === ctrl) suggest(false)
    }
  }
  const row = archived
    ? {
        ...archived,
        file: session.handoff?.history?.find(
          (file) => file.id === archived.fileId,
        ),
      }
    : session.handoff
  const status = row?.status
  const auto = !archived && session.auto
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
    closed: 'DSH 委派已结束',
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
      if (['handoffStart', 'handoffParallel', 'handoffRetry'].includes(name))
        message += checkDescription(
          name === 'handoffRetry' ? row?.checks : prefs?.checks,
        )
      if (name === 'handoffOnce') message += checkDescription(row.checks)
      if (name === 'handoffRecover' && fields?.verify)
        message += checkDescription(recoveryChecks)
      if (name === 'handoffVerify')
        message += checkDescription(row.recovered ? recoveryChecks : row.checks)
      if (
        session.write === 'full' &&
        ['handoffStart', 'handoffRetry', 'handoffOnce'].includes(name)
      )
        message +=
          '\n\n' + tr('DSH 执行会话将同步为完全访问，可修改项目外文件。')
      if (!(await confirmAction(message))) return
    }
    return submit(name, {
      ...fields,
      spending: prefs?.spending,
      checks:
        (name === 'handoffVerify' && row.recovered) ||
        (name === 'handoffRecover' && fields?.verify)
          ? recoveryChecks
          : prefs?.checks,
      expectedWrite: session.write,
      handoffId: row?.id,
      model,
      turnId: session.handoffPlan,
    })
  }
  function verify() {
    return send(
      'handoffVerify',
      row.needsChecks && !row.blocked && !row.exhausted
        ? '运行项目验收命令，并将结果发给 Codex 进行只读验收？'
        : null,
    )
  }
  function usage(item) {
    if (!item) return null
    return h(
      'small',
      { title: tr('输入 {input} · 输出 {output}', item) },
      'DSH · ' + item.total.toLocaleString(language()) + ' tokens',
      item.estimate != null &&
        ' · ' + tr('估算费用 {n}', { n: Number(item.estimate.toPrecision(5)) }),
    )
  }
  if (start) {
    const branches = tasks
      .filter(
        (t) =>
          t.parentId === session.id &&
          t.relation === 'parallel' &&
          t.parentTurnId === session.handoffPlan,
      )
      .sort((a, b) => (a.parallelOrder ?? 0) - (b.parallelOrder ?? 0))
    if (session.parallelTurn && session.parallelTurn === session.handoffPlan)
      return h(
        'span',
        { className: 'cx-handoff cx-parallel' },
        h('strong', null, tr('并行工作树')),
        session.group &&
          h(
            'small',
            { role: 'status' },
            tr('并行总预算 {used} / {max} tokens', {
              used: session.group.total.toLocaleString(language()),
              max: session.group.budget.toLocaleString(language()),
            }),
            session.group.exhausted && ' · ' + tr('已达预算，停止执行'),
          ),
        (!session.group ||
          branches.some((item) => item.handoffUsage?.estimate != null)) &&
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
            compactButton(
              { disabled: pending, onClick: () => move(item.project, item.id) },
              item.title,
            ),
            h('small', null, tr(labels[item.handoffStatus]) || taskLabel(item)),
            usage(item.handoffUsage),
          ),
        ),
        branches.length > 0 && action('汇总与合并', integrate, true, busy),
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
          h(
            'span',
            { className: 'cx-flex' },
            suggesting
              ? action('取消分析', () => proposalRequest.current?.abort())
              : action('让 Codex 建议分工', propose, false, busy),
            h(
              'small',
              null,
              tr('使用临时只读会话分析计划，会消耗 Codex 用量。'),
            ),
          ),
          suggesting && h('small', { role: 'status' }, tr('正在处理…')),
          splitError && h('small', { role: 'alert' }, splitError),
          proposal &&
            h(
              'span',
              { className: 'cx-split-proposal' },
              proposal.tasks.map((text, i) =>
                h('span', { key: i }, i + 1 + '. ' + text),
              ),
              proposal.deferred &&
                h(
                  'small',
                  null,
                  tr('依赖与后续工作') + ' · ' + proposal.deferred,
                ),
              proposal.tasks.length > 1 &&
                action('填入建议', async () => {
                  if (
                    scopes.some((text) => text.trim()) &&
                    !(await confirmAction(tr('用建议替换已填写的任务范围？')))
                  )
                    return
                  setScopes(proposal.tasks)
                }),
            ),
          scopes.map((value, i) =>
            h(SearchInput, {
              key: i,
              value,
              name: 'task-scope-' + i,
              autoComplete: 'off',
              maxLength: 500,
              placeholder: tr('任务 {n} 的范围', { n: i + 1 }),
              'aria-label': tr('任务 {n} 的范围', { n: i + 1 }),
              onChange: (e) =>
                setScopes(scopes.map((x, j) => (i === j ? e.target.value : x))),
            }),
          ),
          h(
            'label',
            { className: 'cx-flex' },
            tr('并行总预算'),
            h(SearchInput, {
              type: 'number',
              name: 'group-budget',
              autoComplete: 'off',
              inputMode: 'numeric',
              'aria-label': tr('并行总预算'),
              min: 0,
              max: 1e9,
              step: 1,
              value: budget,
              onChange: (e) => setBudget(e.target.value),
            }),
            h(
              'small',
              null,
              tr('所有 DSH 任务共享，0 不限。按请求结算，可能超出。'),
            ),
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
                  {
                    tasks: scopes,
                    confirm: true,
                    limit: prefs.reworkLimit,
                    groupBudget: Number(budget),
                  },
                ),
              true,
              busy ||
                suggesting ||
                !/^\d+$/.test(budget) ||
                Number(budget) > 1e9 ||
                scopes.some((x) => !x.trim()),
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
  const props = { className: 'cx-handoff', 'aria-label': tr('DSH 执行任务') }
  const details = open && action('查看执行详情', () => open(row.sessionId))
  const compact =
    !!archived || ['passed', 'delivered', 'closed'].includes(status)
  const folded = compact && expanded !== row.id
  const header = h(
    Fragment,
    null,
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
      row.elapsedMs != null &&
        compact &&
        h(
          'small',
          null,
          tr('委派耗时 {time}', { time: duration(row.elapsedMs) }),
        ),
      compact &&
        action(folded ? '展开委派记录' : '收起委派记录', () =>
          expand(folded ? row.id : null),
        ),
      row.children > 0 &&
        h('small', null, tr('子智能体 {n}', { n: row.children })),
    ),
    row.reused && h('small', null, tr('已复用上一份计划')),
    row.fileError &&
      h(
        'small',
        { role: 'alert' },
        tr('委派文件缺失、已变化或无法保存，已暂停执行。'),
      ),
    !folded &&
      (row.file || row.history?.length > 0) &&
      h(HandoffFiles, {
        session,
        row,
        openPlan,
        action,
        send,
        canClean:
          !archived &&
          canWrite &&
          !active &&
          !busy &&
          !['starting', 'running', 'stopping', 'reviewing'].includes(status),
      }),
    row.blocked &&
      status !== 'blocked' &&
      h('small', { role: 'alert' }, tr('DSH 任务受阻')),
    row.scope && h('small', null, row.scope),
    usage(row.usage),
  )
  if (folded)
    return h(
      'section',
      props,
      header,
      auto?.phase === 'passed' &&
        h(
          'small',
          null,
          tr('自动返工 {used}/{max}', { used: auto.retries, max: auto.limit }),
          ' · ',
          tr('自动接力完成'),
        ),
      h(
        'div',
        { className: 'cx-flex' },
        row.file && h(HandoffFiles, { session, row, action, openPlan, folded }),
        details,
        row.changeRefs?.length > 0 && action('逐轮差异', changes),
        row.recoverable &&
          action('恢复执行报告', () => send('handoffRecover'), false, busy),
      ),
    )
  if (archived)
    return h(
      'section',
      props,
      header,
      h('div', { className: 'cx-flex' }, details),
    )
  return h(
    'section',
    props,
    header,
    row.checkResults?.map((check) =>
      h(
        'small',
        { key: check.line, className: check.exitCode === 0 ? '' : 'cx-error' },
        check.line +
          ' · ' +
          (check.exitCode == null
            ? tr('命令中断')
            : tr('退出码 ') + check.exitCode),
      ),
    ),
    row.groupExhausted &&
      h(
        'small',
        { role: 'alert' },
        tr(row.meterLost ? '无法继续，DSH 用量统计中断' : '并行总预算已用完'),
      ),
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
    row.waiting && row.waitingSummary && h('div', null, row.waitingSummary),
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
          item.waitingSummary && h('small', null, item.waitingSummary),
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
          name: 'handoff-steer',
          autoComplete: 'off',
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
    row.recovered &&
      h('small', null, tr('已恢复原报告，自动执行和返工保持关闭。')),
    row.rounds?.map((round, i) =>
      h(
        'details',
        { key: i },
        h('summary', null, tr('第 {n} 轮报告与返工意见', { n: i + 1 })),
        h('p', null, round.report),
        h('p', null, round.feedback),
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
        action('让 Codex 验收', verify, true, busy || !model),
      !active &&
        session.parallelScope &&
        status === 'passed' &&
        row.canVerifyAgain &&
        action('重新验收', verify, false, busy || !model),
      row.recoverable &&
        status === 'detached' &&
        (!row.direct || row.review) &&
        action(
          '恢复并验收',
          () =>
            send(
              'handoffRecover',
              '恢复原报告并按当前项目验收配置执行只读验收？',
              { verify: true, confirm: true },
            ),
          true,
          busy || !model,
        ),
      row.recoverable &&
        action('恢复执行报告', () => send('handoffRecover'), false, busy),
      !active &&
        !row.recovered &&
        status === 'changes' &&
        action(
          '退回 DSH 修复',
          () =>
            send('handoffRetry', '将本轮验收意见发送到原 DSH 会话继续修改？'),
          true,
          busy || !model || !canWrite,
        ),
      status === 'changes' &&
        auto?.phase === 'limit' &&
        !row.recovered &&
        action(
          '再返工并验收一次',
          () =>
            send(
              'handoffOnce',
              '仅追加一次返工并自动验收？保持原预算和权限。',
              { confirm: true },
            ),
          true,
          busy || !model || !canWrite || row.write !== session.write,
        ),
      !active &&
        ['ready', 'changes', 'blocked'].includes(status) &&
        h(
          Fragment,
          null,
          revise &&
            action(
              '修改方案',
              async () => {
                if (
                  await send(
                    'handoffClose',
                    '结束本次委派并在输入框中修改方案？现有草稿会保留。',
                    { confirm: true },
                  )
                )
                  revise()
              },
              false,
              busy,
            ),
          action(
            '结束委派',
            () =>
              send('handoffClose', '结束本次委派并保留已有改动和报告？', {
                confirm: true,
              }),
            false,
            busy,
          ),
        ),
      details,
      row.changeRefs?.length > 0
        ? action('逐轮差异', changes)
        : workspaceDiff && action('整个工作区差异', workspaceDiff),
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
