import { createHash, randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { openServer } from './app-server.js'
import { cursorForTurn, visibleThread } from './history.js'
import { validateInput } from './input.js'
import { defineTools } from './dsh-tools.js'

const unavailable = '该任务不属于当前 DSH 对话和工作区，或已不在索引中。'
const changed =
  '此会话已有其他轮次或待发送消息。请先核对 Codex 面板，或新建任务。'
const activity = {
  commandExecution: '执行命令',
  fileChange: '处理文件变更',
  webSearch: '搜索',
  mcpToolCall: '调用工具',
  collabAgentToolCall: '协调子代理',
  agentMessage: '生成回复',
}
function live(row) {
  return row.status === 'running' || row.status === 'stopping'
}

function label(row) {
  const mode =
    row.kind === 'review' ? '只读审查' : row.write ? '项目可写' : '只读任务'
  return mode + ' · ' + row.taskId
}

// DSH may unload and resume a conversation without restarting this plugin.
// An old numeric job id alone must never identify another registry entry.
function checkJob(jobs, principal, row) {
  if (!row.jobId) return
  let job
  try {
    job = jobs?.get(row.jobId, principal)
  } catch {
    // The owner was disposed and its native records were discarded.
  }
  if (
    job?.kind === 'codex' &&
    job.label === label(row) &&
    (typeof principal === 'string'
      ? job.owner === principal
      : job.ownerSession === principal.id)
  )
    return
  if (live(row)) throw Error('原后台任务已不可用，请在 Codex 面板核对。')
  delete row.jobId
}

// Capture only a completed public answer of this turn. Never copy deltas,
// questions, commentary, tool results or an earlier turn's answer to DSH.
function answer(item) {
  if (
    item?.type !== 'agentMessage' ||
    (item.phase != null && item.phase !== 'final_answer') ||
    typeof item.text !== 'string' ||
    !item.text.trim()
  )
    return
  const limit = 16000
  return {
    result: item.text.slice(0, limit),
    ...(item.truncated || item.text.length > limit ? { truncated: true } : {}),
  }
}

export function observeDelegation(row, method, p) {
  if (method === 'turn/started') row.turnId ||= p.turn?.id
  // Native review/start may emit enteredReviewMode and its answer without
  // turn/started. runTurn has already filtered events by thread and turn.
  if (row.kind === 'review' && method === 'item/completed')
    row.turnId ||= p.turnId
  if (!row.turnId || (p.turnId && row.turnId !== p.turnId)) return
  // The owner can mirror counts into Timeline without receiving step text,
  // tool arguments or other content from the Codex thread.
  if (method === 'turn/plan/updated' && Array.isArray(p.plan)) {
    const done = p.plan.filter((step) => step?.status === 'completed').length
    row.planProgress = p.plan.length ? `计划 ${done}/${p.plan.length}` : ''
    row.updateProgress?.(row.planProgress)
  }
  if (method === 'item/started')
    row.progress = activity[p.item?.type] || '执行中'
  if (method === 'item/completed') {
    const reply = answer(p.item)
    if (reply) row.reply = reply
    row.progress = '执行中'
  }
}

// Re-read an exact CLI turn after a host restart. Continuation is stricter:
// newer panel turns must not silently become context for the main chat.
async function historyTurn(options, session, row, resume, signal) {
  if (!session.thread || !row.turnId) throw Error('缺少可恢复的 Codex 轮次。')
  signal.throwIfAborted()
  const server = openServer({ ...options, experimentalApi: true })
  const close = () => server.close()
  signal.addEventListener('abort', close, { once: true })
  try {
    if (!(await visibleThread(server, session)))
      throw Error('当前账号无法读取该委派会话。')
    const { data } = await server.call('thread/turns/list', {
      threadId: session.thread,
      sortDirection: 'desc',
      limit: 1,
      itemsView: resume ? 'notLoaded' : 'full',
      deferImages: true,
      cursor: resume
        ? undefined
        : await cursorForTurn(server, session.thread, row.turnId),
    })
    const turn = data[0]
    if (turn?.id !== row.turnId || turn.status === 'inProgress')
      throw Error(changed)
    if (resume) return
    if (turn.status !== 'completed') throw Error('该轮未正常完成。')
    for (const item of (turn.items || []).slice().reverse()) {
      const value = answer(item)
      if (value) return value
    }
    return { result: '此轮没有可返回的最终文本，请在 Codex 面板核对。' }
  } finally {
    signal.removeEventListener('abort', close)
    await server.close()
  }
}

function caller({ agent, signal }, write) {
  signal.throwIfAborted()
  const header = agent?.session?.header
  if (
    !header ||
    typeof agent.id !== 'string' ||
    !agent.id ||
    agent.id !== header.id ||
    header.origin === 'subagent' ||
    header.delegationDepth > 0 ||
    typeof header.cwd !== 'string' ||
    !isAbsolute(header.cwd)
  )
    throw Error('请从已选择本机工作区的 DSH 主对话发起委派。')
  const project = realpathSync(header.cwd)
  const policy = agent.ctx
    .get('sandboxPolicy')
    ?.resolve({ session: agent.session })
  if (
    policy &&
    (!policy.workspaceRoot || realpathSync(policy.workspaceRoot) !== project)
  )
    throw Error('DSH 工作区权限与会话目录不一致。')
  if (write) {
    const plan = agent.ctx.get('planMode')?.get(agent)
    if (
      plan?.active ||
      plan?.pending ||
      !['workspace-write', 'danger-full-access'].includes(policy?.mode)
    )
      throw Error('当前 DSH 权限或计划模式不允许修改项目。')
  }
  return { project, owner: createHash('sha256').update(agent.id).digest('hex') }
}

function snapshot(s, row) {
  const { taskId, kind, status, startedAt, finishedAt, write, jobId } = row
  return {
    taskId,
    sessionId: s.id,
    kind,
    status,
    write,
    startedAt,
    ...(jobId && { jobId }),
    ...(finishedAt && { finishedAt }),
    ...(live(row) && {
      pending: s.requests?.length || 0,
      progress: s.requests?.length
        ? '等待用户在 Codex 面板处理'
        : [row.planProgress, row.progress].filter(Boolean).join(' · ') ||
          '启动中',
      canSteer: !!(
        row.turnId &&
        status === 'running' &&
        kind === 'run' &&
        s.canSteer &&
        s.write === write
      ),
    }),
  }
}

function terminalValue(s, row) {
  const value = snapshot(s, row)
  if (row.status === 'done') {
    Object.assign(
      value,
      row.reply || {
        result: '此轮没有可返回的最终文本，请在 Codex 面板核对。',
      },
    )
  } else if (row.status === 'failed')
    value.error = '执行失败，请在 Codex 面板查看错误。'
  return value
}

// The native registry retains the cancellation callback even after it has
// received the final output. Release the task and its CLI handles promptly.
function hooks(task, row, cancel, modern) {
  return {
    cancel: () => cancel?.(task),
    done: task.done.then(() => {
      const value = terminalValue(task.session, row)
      // DSH 0.3 delivers the result only once (including via job_output).
      // Keep the bounded public answer for repeat reads by the same owner.
      if (!modern) delete row.reply
      delete row.updateProgress
      task = null
      cancel = null
      return {
        status: { done: 'completed', stopped: 'killed', failed: 'failed' }[
          value.status
        ],
        [modern ? 'result' : 'output']: JSON.stringify(value),
      }
    }),
  }
}

// All six tools share the panel service's actual scheduler and task identity.
// Only the native DSH job controller delivers notices or wakes an idle owner.
export function delegationTools(runtime) {
  return defineTools(async (action, args, exec) => {
    const { agent, signal } = exec
    if (runtime.relayOwner?.(agent?.id))
      throw Error('DSH 执行会话不能反向委派 Codex')
    const { project, owner } = caller(exec, args.write)
    const jobs = agent.ctx.get('jobs')
    // The ring-buffer registry uses session IDs for every ownership check.
    const modern = typeof jobs?.readAt === 'function'
    const principal = modern ? agent.id : agent
    const verify = (write = false) => {
      const current = caller(exec, write)
      if (
        current.project !== project ||
        current.owner !== owner ||
        !runtime.allowed(project)
      )
        throw Error('请检查当前 DSH 对话和已登记的工作区。')
    }
    if (!runtime.allowed(project))
      throw Error('请先将当前工作区登记到 Codex 项目列表。')
    const matches = []
    for (const s of runtime.sessions.values()) {
      if (s.project !== project) continue
      for (const row of s.delegations || []) {
        if (row.owner === owner && (!args.taskId || row.taskId === args.taskId))
          matches.push({ s, row })
      }
    }
    if (action === 'status' && !args.taskId)
      return {
        tasks: matches
          .sort((a, b) => b.row.startedAt - a.row.startedAt)
          .slice(0, 20)
          .map(({ s, row }) => {
            checkJob(jobs, principal, row)
            return snapshot(s, row)
          }),
      }
    if (args.taskId && matches.length !== 1) throw Error(unavailable)
    const { s, row } = matches[0] || {}
    if (args.taskId) checkJob(jobs, principal, row)
    if (action === 'status') return snapshot(s, row)
    if (action === 'result') {
      if (live(row) && args.waitMs) {
        await jobs.wait(row.jobId, args.waitMs, principal, signal)
        verify()
      }
      if (live(row)) return snapshot(s, row)
      if (row.jobId) {
        // A terminal read lets DSH suppress redundant background notices.
        const read = jobs.read(row.jobId, principal)
        if (modern && read.result === undefined) return terminalValue(s, row)
        const value = JSON.parse(modern ? read.result : read.text)
        if (value.taskId !== row.taskId || value.sessionId !== s.id)
          throw Error(unavailable)
        return value
      }
      const value = snapshot(s, row)
      if (row.status === 'done') {
        const result = await historyTurn(
          runtime.options(project),
          s,
          row,
          false,
          signal,
        )
        verify()
        if (runtime.sessions.get(s.id) !== s) throw Error(unavailable)
        Object.assign(value, result)
      }
      return value
    }
    if (action === 'stop') {
      if (row.status === 'running')
        jobs.kill(row.jobId, principal, 'Codex stop requested by owner')
      return snapshot(s, row)
    }
    if (action === 'steer') {
      verify(row.write)
      validateInput({ prompt: args.prompt }, false)
      if (!snapshot(s, row).canSteer)
        throw Error('当前委派任务未就绪、已结束或不支持追加指令。')
      await runtime.steer(s, row, args.prompt)
      verify()
      return snapshot(s, row)
    }

    const review = action === 'review'
    const write = args.write === true
    const input = {
      project,
      write,
      expectedWrite: write,
      prompt: review
        ? '/review' +
          (args.commit
            ? ' --commit ' + args.commit
            : args.prompt
              ? ' ' + args.prompt
              : '')
        : args.prompt,
      ...(review && {
        command: 'review',
        baseBranch: args.baseBranch,
        commit: args.commit,
      }),
    }
    validateInput(input, false)
    if (!jobs) throw Error('DSH 后台任务服务不可用。')
    if (args.taskId) {
      const revision = s.revision
      const check = () => {
        if (
          runtime.sessions.get(s.id) !== s ||
          s.delegations.at(-1) !== row ||
          live(row) ||
          s.revision !== revision ||
          runtime.busy(s) ||
          s.queue?.length
        )
          throw Error(changed)
        if (s.write !== write)
          throw Error(
            '请核对面板权限。续聊时须明确指定与会话相同的项目写入权限，无法使用完全访问。',
          )
      }
      check()
      const options = runtime.options(project)
      await historyTurn(options, s, row, true, signal)
      await runtime.hydrate(s, options)
      verify(write)
      check()
      input.id = s.id
    }
    const next = {
      owner,
      taskId: randomUUID(),
      kind: review ? 'review' : 'run',
      write,
      startedAt: Date.now(),
      status: 'running',
    }
    let session
    next.jobId = jobs.start({
      owner: principal,
      kind: 'codex',
      outputLimitBytes: 100000,
      label: label(next),
      run(handle) {
        if (modern && handle?.updateProgress)
          next.updateProgress = (line) => handle.updateProgress(line)
        const task = runtime.start(input, next)
        session = task.session
        return hooks(task, next, runtime.cancel, modern)
      },
    })
    return snapshot(session, next)
  })
}
