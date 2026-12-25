function Handoff({ session, model, submit, busy, pending, open, start }) {
  const row = session.handoff
  const status = row?.status
  const auto = session.auto
  const active = ['starting', 'executing', 'reviewing', 'waiting'].includes(
    auto?.phase,
  )
  const reason = {
    manual: '已转为手动接力，当前轮次继续运行',
    inconclusive: '验收未给出明确结论，自动接力已暂停',
    failed: '自动接力未能继续，请检查会话、模型和工作区权限',
    interrupted: '自动接力已暂停',
  }
  const labels = {
    starting: '正在创建 DSH 会话',
    running: 'DSH 执行中',
    stopping: '正在停止 DSH',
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
  async function send(name, question) {
    if (question) {
      let message = tr(question, { model })
      if (session.write === 'full' && name !== 'handoffStop')
        message += '\n\n' + tr('DSH 执行会话将同步为完全访问，可修改项目外文件。')
      if (!(await confirmAction(message))) return
    }
    await submit(name, {
      expectedWrite: session.write,
      handoffId: row?.id,
      model,
      turnId: session.handoffPlan,
    })
  }
  if (start) {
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
      !canWrite && h('small', null, tr('请先选择「允许修改项目」或「完全访问」')),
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
