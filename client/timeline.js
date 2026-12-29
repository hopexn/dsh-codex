// Use the Timeline plugin's session slots without selecting its blank
// storage session in the DSH workspace.
const dockSlot = 'codex.timeline.dock'
const timelineSlot = 'codex.timeline.panel'
function registerTimelineDock(slots) {
  const offDock = mirrorTimeline(slots, 'conversation.input.dock', dockSlot)
  const offPanel = mirrorTimeline(slots, 'sidebar.right.pane.tab', timelineSlot)
  return () => {
    offPanel()
    offDock()
  }
}

function mirrorTimeline(slots, source, name) {
  let current, release
  function connect() {
    const entry = slots
      .entriesOfSlot?.(source)
      .find(
        (item) =>
          (name === dockSlot
            ? item.options.id === 'timeline'
            : item.options.key === '@deepseek-ai/dsh-timeline') &&
          item.locale === 'timeline' &&
          item.store &&
          item.inject &&
          typeof item.component === 'function',
      )
    if (current === entry) return
    release?.()
    current = entry
    release =
      entry &&
      slots.register(
        {
          name,
          locale: entry.locale,
          store: entry.store,
          inject: entry.inject,
        },
        (props) =>
          h(
            NativeBoundary,
            { fallback: props.localPlan },
            name === dockSlot
              ? h(NativeTimeline, { ...props, Dock: entry.component })
              : h(entry.component, {
                  ...props,
                  useTabInfo: () => ({
                    sidebar: { expanded: true },
                    tab: { visible: true },
                  }),
                }),
          ),
      )
  }
  const stop = slots.subscribe?.(source, connect)
  connect()
  return () => {
    stop?.()
    release?.()
  }
}

function NativeTimeline({ Dock, activate, treeId, localPlan, ...props }) {
  const view = props.useProjection('timeline')
  const settings = props.useSettings((value) => value)
  const visible =
    view?.activeTreeId === treeId &&
    view.trees.some((tree) => tree.id === treeId)
  // The host observes first-tree creation only for the currently mounted
  // sidebar session. A standalone Codex panel also follows that preference.
  useEffect(() => {
    if (visible && settings.status !== 'loading' && view.trees.length === 1)
      activate.auto(settings.value?.autoOpenSidebar === true)
  }, [visible, view, settings, activate])
  if (!visible) return localPlan
  return h(
    'div',
    { 'data-cx-ui': '', style: { display: 'contents' } },
    h(Dock, {
      ...props,
      // There is already a Codex turn. Never offer the DSH blank draft's
      // destructive "remove imported tree" shortcut on a live plan.
      useSession: (select) =>
        props.useSession((state) => select({ ...state, blank: false })),
      toggleSidebar: activate.open,
    }),
  )
}

function TimelineDock({ session, timeline, dock, panel = false }) {
  const { sessionId, treeId } = timeline.ref
  const [reference, setReference] = useState(null)
  useEffect(() => {
    let active = true
    let ref
    try {
      ref = timeline.retain(sessionId)
    } catch {
      return
    }
    ref.ready.then(
      () => {
        if (active) setReference(ref)
      },
      () => {},
    )
    return () => {
      active = false
      ref.release()
    }
  }, [sessionId])
  const localPlan = session.plan?.plan?.length
    ? h(PlanSteps, { plan: session.plan })
    : null
  if (!reference || reference.sessionId !== sessionId)
    return panel ? null : localPlan
  if (panel)
    return h(
      'aside',
      {
        className: 'cx-timeline-panel',
        onKeyDown(event) {
          if (event.key !== 'Escape' || event.defaultPrevented ||
              event.nativeEvent.isComposing) return
          event.stopPropagation()
          timeline.close()
        },
      },
      h('header', null,
        compactButton(
          { 'aria-label': tr('关闭'), onClick: timeline.close },
          icon('close', 16),
        ),
      ),
      h('div', { 'data-cx-ui': '' },
        h(dock.SessionProvider, { session: reference, empty: () => localPlan },
          dock.renderSlot(timelineSlot, { localPlan }, { fallback: localPlan }),
        ),
      ),
    )
  return h(
    dock.SessionProvider,
    { session: reference, empty: () => localPlan },
    dock.renderSlot(
      dockSlot,
      { activate: timeline, treeId, localPlan },
      { fallback: localPlan },
    ),
  )
}

// Older hosts and profiles without Timeline still show the CLI steps.
function PlanSteps({ plan }) {
  const [open, setOpen] = useState(false)
  const steps = plan.plan
  const done = steps.filter(({ status }) => status === 'completed').length
  const active = steps.find(({ status }) => status === 'inProgress')
  const label = tr('计划') + ' ' + done + '/' + steps.length
  const summary = active?.step || plan.explanation
  const running = steps.filter(
    ({ status }) => status === 'inProgress',
  ).length
  const meter = h(
    'span',
    {
      className: 'cx-plan-meter',
      role: 'progressbar',
      'aria-label': tr('计划进度'),
      'aria-valuenow': done,
      'aria-valuemin': 0,
      'aria-valuemax': steps.length,
      'aria-valuetext': tr(
        '已完成 {done} 步，进行中 {running} 步，共 {total} 步',
        { done, running, total: steps.length },
      ),
    },
    h('i', { style: { width: (done / steps.length) * 100 + '%' } }),
    h('i', { style: { width: (running / steps.length) * 100 + '%' } }),
  )
  const body = h(
    Fragment,
    null,
    plan.explanation && h('p', null, plan.explanation),
    steps.map(({ step, status }, i) => {
      const running = status === 'inProgress'
      const complete = status === 'completed'
      return h(
        'div',
        { key: i, className: 'cx-flex', 'data-state': status },
        ui.StateDot
          ? h(ui.StateDot, {
              appearance: 'step',
              size: 15,
              state: complete ? 'done' : running ? 'ongoing' : 'idle',
            })
          : complete
            ? icon('check', 15)
            : h('i', { className: 'cx-dot' }),
        running && ui.TextShimmer
          ? h(ui.TextShimmer, { active: true }, step)
          : step,
      )
    }),
  )
  if (ui.DisclosureRow)
    return h(
      'div',
      { className: 'cx-steps cx-interactions' },
      atom(ui.DisclosureRow, {
        title: [label, summary].filter(Boolean).join(' · '),
        icon: icon('bulb', 15),
        open,
        expandable: true,
        expandOnRowClick: true,
        running: !!active,
        onToggle: () => setOpen(!open),
      }),
      meter,
      open && body,
    )
  return h(
    'details',
    { className: 'cx-steps cx-interactions' },
    h(
      'summary',
      { className: 'cx-flex' },
      icon('bulb', 15),
      label,
      h('span', { className: 'cx-crop' }, summary),
      icon('chevron', 14),
    ),
    meter,
    body,
  )
}

const agentLabels = {
  pendingInit: '初始化',
  running: '执行中',
  completed: '已完成',
  interrupted: '已中断',
  errored: '执行失败',
  shutdown: '已关闭',
  notFound: '未找到',
  inactive: '已结束跟踪',
}
function AgentCard({ agent, session, request }) {
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const name = agent.name || tr('子代理 ') + agent.id.slice(-8)
  const active =
    agent.status === 'running' &&
    !!agent.turnId &&
    session.status === 'running' &&
    !!session.runId
  const canSend = active && session.busyWrite === session.write
  async function control(interrupt) {
    if (pending || !active || (!interrupt && (!canSend || !text.trim())))
      return
    if (
      interrupt &&
      !(await confirmAction(
        tr('仅中断「') + name + tr('」的当前任务？主任务将继续执行。'),
      ))
    )
      return
    setPending(true)
    setFeedback(null)
    try {
      const result = await request(session.id, {
        action: interrupt ? 'agentInterrupt' : 'agentSteer',
        id: session.id,
        project: session.project,
        runId: session.runId,
        expectedWrite: session.write,
        agentId: agent.id,
        agentTurnId: agent.turnId,
        prompt: interrupt ? undefined : text,
      })
      if (!result.ok) throw Error(tr('未确认子代理操作结果，请核对状态。'))
      if (!interrupt) setText('')
      setFeedback({ text: interrupt ? tr('已请求中断') : tr('已追加指令') })
    } catch (err) {
      setFeedback({ text: err.message, error: true })
    } finally {
      setPending(false)
    }
  }
  return h(
    'section',
    { className: 'cx-sheet cx-agent', 'aria-label': name },
    h(
      'div',
      { className: 'cx-flex' },
      ui.StateDot
        ? h(ui.StateDot, {
            state:
              active || agent.status === 'pendingInit'
                ? 'ongoing'
                : agent.status === 'errored'
                  ? 'error'
                  : agent.status === 'completed'
                    ? 'done'
                    : 'idle',
          })
        : icon('branch', 16),
      h(
        'strong',
        null,
        active && ui.TextShimmer
          ? h(ui.TextShimmer, { active: true }, name)
          : name,
      ),
      h('span', { className: 'cx-crop' }, agent.model),
      h(
        'span',
        { className: statusClass(agent.status) },
        tr(agentLabels[agent.status]),
      ),
    ),
    h(
      'div',
      { className: 'cx-agent-text' },
      agent.task || tr('未提供任务描述'),
    ),
    agent.reply &&
      h(
        'div',
        { className: 'cx-agent-reply' },
        tr('最近回复'),
        canRenderMarkdown(agent.reply)
          ? h(NativeMarkdown, { text: agent.reply })
          : h('div', { className: 'cx-agent-text' }, agent.reply),
      ),
    active &&
      h(
        Fragment,
        null,
        canSend &&
          h('textarea', {
            rows: 2,
            'aria-label': tr('给{name}追加指令', { name }),
            placeholder: tr('仅发送给此子代理…'),
            disabled: pending,
            maxLength: promptLimit,
            value: text,
            onChange: (e) => setText(e.target.value),
          }),
        h(
          'div',
          { className: 'cx-flex cx-agent-controls' },
          !canSend && h('span', null, tr('会话权限已改变，无法追加指令')),
          h(
            'button',
            {
              type: 'button',
              disabled: pending,
              onClick: () => control(true),
            },
            tr('中断子代理'),
          ),
          canSend &&
            h(
              'button',
              {
                type: 'button',
                disabled: pending || !text.trim(),
                onClick: () => control(false),
              },
              tr('追加指令'),
            ),
        ),
      ),
    feedback &&
      h(
        'div',
        {
          role: feedback.error ? 'alert' : 'status',
        },
        feedback.text,
      ),
  )
}

function AgentPanel({ session, request }) {
  const agents = session?.agents || []
  if (!agents.length)
    return h('p', { className: 'cx-lead' }, tr('当前会话暂无子代理。'))
  return h(
    Fragment,
    null,
    h(
      'style',
      null,
      `
      .dscx .cx-agent { padding:14px 16px; margin:12px 0; color:var(--sub) }
      .dscx .cx-agent strong { color:var(--ink); font-weight:550; font-size:1.14em }
      .dscx .cx-agent .cx-flex span:last-child { margin-left:auto; flex:none }
      .dscx .cx-agent-text { margin-top:7px; max-height:24cqh; overflow:auto; white-space:pre-wrap; color:var(--ink); line-height:1.7 }
      .dscx .cx-agent-reply { margin-top:10px; padding:8px 10px; background:var(--soft); border-radius:10px }
      .dscx .cx-agent textarea { display:block; width:100%; margin-top:10px; border:1px solid var(--line); border-radius:10px; padding:8px; resize:vertical; font-size:max(13px,1em) }
      .dscx .cx-agent textarea:focus { border-color:var(--accent) }
      .dscx .cx-agent-controls { flex-wrap:wrap; justify-content:flex-end; margin-top:8px }
      .dscx .cx-agent-controls button { padding:5px 10px; color:var(--accent); background:var(--blue-bg) }
      .dscx .cx-agent-controls button:first-of-type,.dscx .cx-agent [role=alert] { color:var(--red); background:none }
      .dscx .cx-agent-controls button:disabled { opacity:.5 }
    `,
    ),
    h(
      'p',
      { className: 'cx-lead' },
      tr(
        '仅当前主任务下、经 CLI 确认可操作的子代理支持追加和中断。历史记录只供查看。',
      ),
    ),
    agents.map((agent) =>
      h(AgentCard, {
        key: agent.id + '/' + (agent.turnId || ''),
        agent,
        session,
        request,
      }),
    ),
  )
}

function InteractionPanel({ session, respond, submit, pending, insert }) {
  const [editing, edit] = useState(null)
  if (!session) return null
  const { queue = [], queuePaused } = session
  const requests = (session.requests || []).filter(
    (r) => r.kind !== 'question',
  )
  if (!requests.length && !queue.length && !editing) return null
  const blocked =
    pending ||
    queue.some((q) => q.steering) ||
    session.status === 'stopping'
  const selected = editing && queue.find((q) => q.id === editing.id)
  const canSteer =
    session.status === 'running' &&
    session.canSteer &&
    session.busyWrite === session.write
  function control(label, glyph, click, disabled = false) {
    return h(
      'button',
      {
        type: 'button',
        disabled: blocked || disabled,
        title: label,
        'aria-label': label,
        onClick: click,
      },
      icon(glyph, 15),
    )
  }
  async function save() {
    if (!selected) {
      if (insert(editing.text)) edit(null)
      return
    }
    if (
      await submit('queueEdit', {
        queueId: editing.id,
        prompt: editing.text,
      })
    )
      edit(null)
  }
  const toggle = queuePaused ? tr('继续队列') : tr('暂停队列')
  return h(
    'div',
    { className: 'cx-interactions' },
    requests.map((request) =>
      h(RequestCard, { key: request.id, request, respond, pending }),
    ),
    (!!queue.length || editing) &&
      h(
        'section',
        { className: 'cx-queue', 'aria-label': tr('待发送的消息') },
        !!queue.length &&
          h(
            'div',
            { className: 'cx-flex cx-queue-head' },
            h(
              'span',
              { role: 'status' },
              (queuePaused ? tr('已暂停') : tr('排队中')) +
                ' · ' +
                queue.length,
            ),
            h(
              'button',
              {
                type: 'button',
                disabled: blocked || !!editing,
                onClick: () =>
                  submit(queuePaused ? 'queueResume' : 'queuePause', {
                    queueId: queue[0].id,
                  }),
              },
              icon(queuePaused ? 'play' : 'pause', 14),
              toggle,
            ),
          ),
        queue.map(({ id, prompt, imageCount, command, steering }, i) => {
          const target = tr('第 {n} 条排队消息', { n: i + 1 })
          const change = (action, direction) =>
            submit(action, { queueId: id, direction })
          return h(
            'div',
            { key: id, className: 'cx-flex cx-queue-row' },
            h('span', null, i + 1),
            command === 'plan' &&
              h('span', { title: tr('计划模式') }, icon('bulb', 14)),
            h('span', { className: 'cx-crop', title: prompt }, prompt),
            !!imageCount && h('span', null, imageCount + tr(' 张图片')),
            steering
              ? tr('追加中…')
              : !editing &&
                  h(
                    Fragment,
                    null,
                    control(tr('编辑') + target, 'pencil', () =>
                      edit({ id, text: prompt }),
                    ),
                    queue.length > 1 &&
                      control(
                        tr('上移') + target,
                        'up',
                        () => change('queueMove', -1),
                        i === 0,
                      ),
                    queue.length > 1 &&
                      control(
                        tr('下移') + target,
                        'down',
                        () => change('queueMove', 1),
                        i === queue.length - 1,
                      ),
                    canSteer &&
                      !command &&
                      control(tr('立即追加') + target, 'insert', () =>
                        change('queueSteer'),
                      ),
                    control(tr('移除') + target, 'close', () =>
                      change('dequeue'),
                    ),
                  ),
          )
        }),
        editing &&
          h(
            'div',
            { className: 'cx-queue-edit' },
            !selected &&
              h(
                'div',
                { role: 'status' },
                tr('原消息已离开队列，可将编辑内容加入草稿。'),
              ),
            h('textarea', {
              autoFocus: true,
              'aria-label': tr('编辑排队消息'),
              maxLength: promptLimit,
              value: editing.text,
              rows: 3,
              disabled: pending,
              onChange: (e) => edit({ ...editing, text: e.target.value }),
              onKeyDown: (e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Escape') edit(null)
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  save()
                }
              },
            }),
            h(
              'div',
              { className: 'cx-flex cx-button-row' },
              h(
                'button',
                {
                  type: 'button',
                  disabled: pending,
                  onClick: () => edit(null),
                },
                tr('取消编辑'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  disabled:
                    blocked ||
                    (!editing.text.trim() && !selected?.imageCount),
                  onClick: save,
                },
                selected ? tr('保存队列修改') : tr('加入草稿'),
              ),
            ),
          ),
      ),
  )
}
