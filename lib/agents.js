// Only a completed spawn recorded on the parent can introduce a child. A wait
// target, a quoted thread ID, or an unsolicited event never grants access.
const validId = (id) => typeof id === 'string' && /^[\w-]{1,128}$/.test(id)
const clip = (text, n) =>
  typeof text !== 'string'
    ? ''
    : text.length > n
      ? text.slice(0, n) + '…'
      : text
const pending = (status) => status === 'pendingInit' || status === 'running'
const terminal = new Set([
  'completed',
  'interrupted',
  'errored',
  'shutdown',
  'notFound',
])
const limit = 24

export function rememberAgent(session, row) {
  const rows = (session.agents ||= [])
  const pos = rows.findIndex((a) => a.id === row.id)
  if (pos !== -1) {
    rows[pos] = row
    return
  }
  rows.unshift(row)
  if (rows.length > limit) {
    const old = rows.findLastIndex((a) => !pending(a.status))
    rows.splice(old < 0 ? limit : old, 1)
  }
}

// Also used when hydrating history. Only public task and completion text is
// retained. Raw child RPCs, tool output and reasoning never enter the transcript.
export function agentSummaries(parentId, item, find) {
  if (
    item?.type !== 'collabAgentToolCall' ||
    item.senderThreadId !== parentId ||
    item.status !== 'completed' ||
    !Array.isArray(item.receiverThreadIds)
  )
    return []
  const spawn = item.tool === 'spawnAgent'
  const ids = new Set([
    ...item.receiverThreadIds,
    ...Object.keys(item.agentsStates || {}),
  ])
  const result = []
  for (const id of ids) {
    if (!validId(id) || id === parentId) continue
    const previous = find(id)
    if (!previous && !(spawn && item.receiverThreadIds.includes(id))) continue
    const state = item.agentsStates?.[id]
    const row = previous
      ? { ...previous }
      : {
          id,
          task: clip(item.prompt, 2000),
          model: clip(item.model, 80),
          status: 'inactive',
        }
    if (terminal.has(state?.status)) {
      row.status = state.status
      delete row.turnId
      if (
        state.status === 'completed' &&
        typeof state.message === 'string' &&
        state.message
      )
        row.reply = clip(state.message, 4000)
    }
    result.push(row)
    if (result.length === limit) break
  }
  return result
}

export function agentMonitor({
  parent,
  cwd,
  call,
  publish,
  currentTurn,
  usageObserver,
}) {
  const children = new Map()
  // The child's turn/started can race the parent's spawn completion.
  const starts = new Map()

  function report(row) {
    const { id, task, status, model, name, reply, turnId } = row
    publish({ id, task, status, model, name, reply, turnId })
  }

  async function inspect(id) {
    const { thread } = await call('thread/read', {
      threadId: id,
      includeTurns: false,
    })
    if (
      !parent.sessionId ||
      thread?.id !== id ||
      thread.cwd !== cwd ||
      thread.sessionId !== parent.sessionId ||
      thread.parentThreadId !== parent.id ||
      thread.source?.subAgent?.thread_spawn?.parent_thread_id !== parent.id
    )
      throw Error('无法核对子代理归属')
    return thread
  }
  const controllable = (thread) =>
    thread.canAcceptDirectInput === true && thread.status?.type === 'active'

  function activate(row, start) {
    starts.delete(row.id)
    row.status = 'running'
    row.active = start
    row.latest = start
    delete row.turnId
    report(row)
    inspect(row.id)
      .then((thread) => {
        if (row.latest !== start || start.root !== currentTurn()) return
        start.verified = true
        if (row.active === start && controllable(thread))
          row.turnId = start.turnId
        if (start.reply && !row.reply) row.reply = start.reply
        row.name = clip(thread.agentNickname || thread.agentRole, 80)
        report(row)
      })
      .catch(() => {
        // Older CLIs may not expose ownership or direct input capability.
        // The public collab activity remains visible without control buttons.
      })
  }

  function observe(method, params) {
    const root = currentTurn()
    if (!root) return
    const { threadId, item, turn } = params
    if (threadId === parent.id) {
      if (method !== 'item/completed' || params.turnId !== root) return
      for (const summary of agentSummaries(parent.id, item, (id) =>
        children.get(id),
      )) {
        const row = children.get(summary.id) || {}
        if (!row.id) {
          if (children.size >= limit) {
            const old = [...children.values()].find((r) => !r.active)
            if (!old) continue
            children.delete(old.id)
          }
          children.set(summary.id, row)
          summary.status = terminal.has(summary.status)
            ? summary.status
            : 'pendingInit'
        }
        Object.assign(row, summary)
        if (terminal.has(row.status)) {
          delete row.active
          delete row.turnId
        }
        const start = starts.get(row.id)
        if (start && start.root === root && !terminal.has(row.status))
          activate(row, start)
        else report(row)
      }
      return
    }
    const row = children.get(threadId)
    if (
      method === 'turn/started' &&
      turn?.rootTurnId === root &&
      turn.status === 'inProgress' &&
      validId(turn.id) &&
      validId(threadId)
    ) {
      const start = { turnId: turn.id, root }
      if (row) activate(row, start)
      else {
        starts.set(threadId, start)
        if (starts.size > limit) starts.delete(starts.keys().next().value)
      }
      return
    }
    if (!row?.active || row.active.root !== root) return
    if (
      method === 'thread/tokenUsage/updated' &&
      params.turnId === row.active.turnId
    )
      usageObserver?.codex(params, row)
    if (
      method === 'item/completed' &&
      params.turnId === row.active.turnId &&
      item?.type === 'agentMessage' &&
      !item.questions?.length &&
      item.text
    ) {
      const reply = clip(item.text, 4000)
      if (!row.active.verified) {
        row.active.reply = reply
        return
      }
      row.reply = reply
      report(row)
    } else if (method === 'turn/completed' && turn?.id === row.active.turnId) {
      row.status =
        turn.status === 'failed'
          ? 'errored'
          : terminal.has(turn.status)
            ? turn.status
            : 'inactive'
      delete row.active
      delete row.turnId
      report(row)
    }
  }

  async function control({ action, agentId, agentTurnId, prompt }, guard) {
    const row = children.get(agentId)
    const active = row?.active
    const valid = () =>
      active &&
      row.active === active &&
      active.root === currentTurn() &&
      row.turnId &&
      row.turnId === agentTurnId &&
      guard()
    if (
      !valid() ||
      row.busy ||
      !['agentSteer', 'agentInterrupt'].includes(action)
    )
      throw Error('子代理任务已变化，请刷新后重试')
    const steer = action === 'agentSteer'
    if (
      steer &&
      (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 32000)
    )
      throw Error('请填写 1 至 32,000 个字符的追加指令')
    row.busy = true
    try {
      const thread = await inspect(row.id)
      if (!controllable(thread) || !valid()) throw Error('子代理已结束')
      if (steer) {
        const result = await call('turn/steer', {
          threadId: row.id,
          expectedTurnId: agentTurnId,
          input: [{ type: 'text', text: prompt }],
        })
        if (result?.turnId !== agentTurnId) throw Error('无法确认追加结果')
      } else {
        await call('turn/interrupt', { threadId: row.id, turnId: agentTurnId })
      }
    } catch {
      throw Error('未确认子代理操作成功，请核对状态。不会自动重试。')
    } finally {
      row.busy = false
    }
  }

  function finish() {
    starts.clear()
    for (const row of children.values()) {
      if (!pending(row.status)) continue
      row.status = 'inactive'
      delete row.active
      delete row.turnId
      report(row)
    }
  }
  return { observe, control, finish }
}
