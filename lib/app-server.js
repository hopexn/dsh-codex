import { providerArgs } from './provider.js'
import { pluginMentions } from './plugins.js'
import { interactions } from './interaction.js'
import { agentMonitor } from './agents.js'
import { sandboxFor } from './access.js'
import { resolveCommit } from './changes.js'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const delegateTool = {
  type: 'function',
  name: 'delegate_to_dsh',
  description:
    'Only when the current turn explicitly enables DSH delegation, register the requested scope once, then finish with a complete proposed_plan. This does not start execution.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['task'],
    properties: { task: { type: 'string', minLength: 1, maxLength: 1000 } },
  },
}

// Some CLI builds omit update_plan. The host chooses the Timeline target,
// never the model. Delegated turns expose only counts to the parent.
const planTool = {
  type: 'function',
  name: 'dsh_update_plan',
  description:
    'For multi-step work, publish a plan for progress tracking. Update at milestones and on completion. Send the complete ordered list each time. Keep step titles stable, short and public, without secrets.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['plan'],
    properties: {
      plan: {
        type: 'array',
        minItems: 1,
        maxItems: 64,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['step', 'status'],
          properties: {
            step: { type: 'string', minLength: 1, maxLength: 1000 },
            status: {
              type: 'string',
              enum: ['pending', 'inProgress', 'completed'],
            },
          },
        },
      },
    },
  },
}

// One stdio transport per task. Authentication stays with the installed CLI.
// Never send CLI stderr or startup configuration to the client.
export function openServer({
  executable,
  cwd,
  env,
  provider,
  onEvent,
  onRequest,
  experimentalApi,
  humanApproval,
}) {
  const child = spawn(
    executable,
    ['app-server', ...providerArgs(provider, env)],
    {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'ignore'],
      detached: process.platform !== 'win32',
    },
  )
  const lines = createInterface({ input: child.stdout })
  const pending = new Map()
  let nextId = 0,
    failure,
    force
  const closed = new Promise((resolve) => {
    child.once('close', () => {
      shutdown()
      clearTimeout(force)
      resolve()
    })
  })

  function shutdown(error = new Error('Codex App Server 已断开连接')) {
    if (failure) return closed
    failure = error
    for (const waiter of pending.values()) waiter.reject(error)
    pending.clear()
    child.stdin.end()
    // Closing stdin lets Codex flush its session. A hung npm launcher may
    // leave the native CLI alive, so target the detached process group.
    force = setTimeout(() => {
      if (!child.pid) return
      try {
        if (process.platform === 'win32') child.kill('SIGKILL')
        else process.kill(-child.pid, 'SIGKILL')
      } catch {
        /* process already exited */
      }
    }, 1500)
    force.unref()
    return closed
  }
  child.on('error', () =>
    shutdown(new Error('无法启动 Codex App Server，请检查 CLI 路径和版本。')),
  )
  child.stdin.on('error', () => shutdown())
  lines.on('error', () => shutdown())
  lines.on('close', () => shutdown())
  function send(message) {
    child.stdin.write(JSON.stringify(message) + '\n')
  }
  function request(method, params, timeoutMs = 15000, isolated = false) {
    if (failure) return Promise.reject(failure)
    return new Promise((resolve, reject) => {
      const id = ++nextId
      const timer = setTimeout(() => {
        const error = new Error('Codex 请求超时 · ' + method)
        if (!isolated) return shutdown(error)
        // Inspecting an agent or adjusting a goal must not kill an active turn.
        pending.delete(id)
        reject(error)
      }, timeoutMs)
      pending.set(id, {
        resolve(value) {
          clearTimeout(timer)
          resolve(value)
        },
        reject(error) {
          clearTimeout(timer)
          reject(error)
        },
      })
      try {
        send({ method, id, params })
      } catch (error) {
        shutdown(error)
      }
    })
  }
  lines.on('line', (line) => {
    if (failure || !line.trim()) return
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      return shutdown(new Error('Codex 返回了无效的协议数据'))
    }
    try {
      if (msg?.method) {
        // Request IDs are independent in the two directions. Never mistake
        // an approval or tool request for a response to one of our own calls.
        if (msg.id != null) {
          if (
            onRequest?.(msg, (result) => {
              if (failure) throw failure
              send({ id: msg.id, result })
            })
          )
            return
          if (msg.method === 'item/tool/requestUserInput' && onEvent) {
            // The composer accepts text on the next turn. Decline the form
            // without selecting any option or inventing a user response.
            onEvent(msg.method, msg.params || {})
            send({ id: msg.id, result: { answers: {} } })
          } else
            send({
              id: msg.id,
              error: { code: -32601, message: 'Unsupported client request' },
            })
        } else onEvent?.(msg.method, msg.params || {})
        return
      }
      const waiter = pending.get(msg?.id)
      if (!waiter) return
      pending.delete(msg.id)
      if (msg.error || !Object.hasOwn(msg, 'result')) {
        const error = new Error(msg.error?.message || 'Codex 请求失败')
        if (Number.isInteger(msg.error?.code)) error.rpcCode = msg.error.code
        waiter.reject(error)
      } else waiter.resolve(msg.result)
    } catch (error) {
      shutdown(error)
    }
  })
  const ready = request('initialize', {
    clientInfo: { name: 'dsh_codex', title: 'DSH Codex', version: '0.2.0' },
    ...(experimentalApi && {
      capabilities: {
        experimentalApi: true,
        ...(humanApproval && { requiredHumanApproval: true }),
      },
    }),
  })
    .then(() => {
      if (!failure) send({ method: 'initialized', params: {} })
    })
    .catch((error) => {
      shutdown(error)
    })
  return {
    async call(method, params = {}, timeoutMs, isolated) {
      await ready
      return request(method, params, timeoutMs, isolated)
    },
    close: () => shutdown(),
    closed,
  }
}

// Run a single turn or follow the automatic turns of one native CLI goal.
// Stop is usable even while the CLI is initializing.
// Never retry on another transport after starting a turn: it may have written files.
export function runTurn({
  executable,
  cwd,
  env,
  provider,
  threadId,
  model,
  effort,
  write,
  pluginIds,
  prompt,
  command,
  images = [],
  interactive = false,
  verifying = false,
  timeline = false,
  registerDsh = false,
  onDelegate,
  approvals = false,
  baseBranch,
  commit,
  fast,
  goal,
  tokenBudget,
  ephemeral = false,
  outputSchema,
  usageObserver,
  onEvent,
}) {
  let server,
    turnId,
    stopping = false,
    interruptSent = false,
    stopTimer,
    compactTimer
  let startingTurn = false,
    finishTurn
  let agents
  let goalStatus, goalTimer, lastGoalTurn, pauseGoal
  let goalAcknowledged = false
  const nativeAction = command === 'review' || command === 'compact'
  const requests =
    interactive && onEvent ? interactions(onEvent, approvals) : null
  const earlyQuestions = new Map()
  const approvalPolicy = approvals ? 'on-request' : 'never'
  const approvalsReviewer = approvals ? 'user' : undefined
  const serviceTier = fast === undefined ? undefined : fast ? 'priority' : null
  const completed = new Promise((resolve) => {
    finishTurn = resolve
  })
  // thread/goal/set starts the first turn itself. Do not submit an extra
  // prompt or try to force a continuation if the CLI goes idle.
  function waitForGoalTurn() {
    if (turnId || !startingTurn || stopping) return
    clearTimeout(goalTimer)
    if (goalStatus && goalStatus !== 'active') {
      startingTurn = false
      turnId = lastGoalTurn?.id
      finishTurn(
        lastGoalTurn ||
          (goalStatus === 'budgetLimited'
            ? {
                status: 'failed',
                error: {
                  message:
                    '此目标累计用量已达到预算，本次没有执行。请调整预算，或用 /goal clear 清除原目标后重新设置。',
                },
              }
            : { status: 'completed' }),
      )
      return
    }
    goalTimer = setTimeout(
      () => {
        startingTurn = false
        finishTurn({
          status: 'failed',
          error: {
            message: '未收到 Codex 目标的后续任务。请检查目标状态后再继续。',
          },
        })
      },
      lastGoalTurn ? 5000 : 15000,
    )
    goalTimer.unref()
  }
  function updateGoal(value) {
    if (value && value.threadId !== threadId) return
    // A resumed thread replays its *previous* goal (or a cleared notification)
    // immediately after thread/resume returns, before the new goal is set.
    if (goal && !goalAcknowledged && !turnId && !lastGoalTurn && !stopping)
      return
    goalStatus = value?.status || 'cleared'
    if (value) onEvent?.('thread/goal/updated', { threadId, goal: value })
    else onEvent?.('thread/goal/cleared', { threadId })
    if (goal && goalStatus !== 'active') waitForGoalTurn()
  }
  function interrupt() {
    if (!turnId || interruptSent) return
    interruptSent = true
    server
      .call('turn/interrupt', { threadId, turnId }, 2000)
      .catch(() => server?.close())
  }
  function stop() {
    if (stopping) return
    stopping = true
    // Commit resolution may still be awaiting Git before a server exists.
    if (!server) return
    earlyQuestions.clear()
    requests?.clear()
    if (!startingTurn) {
      server.close()
      return
    }
    // Interrupting a turn alone can leave the goal marked active on disk.
    if (goal && (!goalStatus || goalStatus === 'active')) {
      pauseGoal = server
        .call(
          'thread/goal/set',
          {
            threadId,
            status: 'paused',
            origin: 'user',
          },
          2000,
        )
        .then(({ goal }) => {
          if (goal?.status === 'paused' && goalStatus !== 'paused')
            updateGoal(goal)
        })
        .catch(() => {})
    }
    interrupt()
    stopTimer = setTimeout(() => server.close(), 2500)
    stopTimer.unref()
  }
  let delegated = false
  function confirmTurn(id) {
    turnId = id
    for (const [key, { msg, reply }] of earlyQuestions) {
      earlyQuestions.delete(key)
      handleRequest(msg, reply)
    }
  }
  function handleRequest(msg, reply) {
    // A question can share the stdio batch with turn/start's reply, before
    // the awaiting code has run. Never infer the active turn from the ask.
    if (
      startingTurn &&
      !stopping &&
      !turnId &&
      msg.method === 'item/tool/requestUserInput' &&
      msg.params?.threadId === threadId &&
      msg.params.turnId &&
      earlyQuestions.size < 16
    ) {
      if (earlyQuestions.has(msg.id)) throw Error('Codex 请求编号重复')
      earlyQuestions.set(msg.id, { msg, reply })
      return true
    }
    const active = !!(
      startingTurn &&
      !stopping &&
      turnId &&
      msg.params?.threadId === threadId &&
      msg.params.turnId === turnId
    )
    if (
      msg.method === 'item/tool/call' &&
      msg.params?.tool === delegateTool.name
    ) {
      const args = msg.params.arguments
      const success = !!(
        active &&
        !msg.params.namespace &&
        !delegated &&
        onDelegate &&
        command === 'plan' &&
        write === false &&
        typeof args?.task === 'string' &&
        args.task.trim() &&
        args.task.length <= 1000 &&
        Object.keys(args).length === 1 &&
        onDelegate(turnId, args.task)
      )
      if (success) delegated = true
      reply({
        success,
        contentItems: [
          {
            type: 'inputText',
            text: success
              ? 'Request staged. Finish with one complete proposed_plan. The host will dispatch only after successful completion.'
              : 'Delegation unavailable or already staged. Do not retry or claim execution.',
          },
        ],
      })
      return true
    }
    if (
      timeline &&
      msg.method === 'item/tool/call' &&
      !msg.params?.namespace &&
      msg.params?.tool === planTool.name
    ) {
      const plan = msg.params.arguments?.plan
      const success =
        active &&
        Array.isArray(plan) &&
        plan.length > 0 &&
        plan.length <= 64 &&
        plan.every(
          (item) =>
            typeof item?.step === 'string' &&
            item.step.trim() &&
            item.step.length <= 1000 &&
            ['pending', 'inProgress', 'completed'].includes(item.status),
        )
      if (success) onEvent('turn/plan/updated', { threadId, turnId, plan })
      reply({
        success,
        contentItems: [
          {
            type: 'inputText',
            text: success ? 'Plan updated.' : 'Invalid plan or inactive turn.',
          },
        ],
      })
      return true
    }
    return requests.receive(msg, reply, active)
  }
  function event(method, params) {
    // Auxiliary threads can produce their own notifications on this connection.
    if (!startingTurn) return
    if (params.threadId !== threadId) return agents?.observe(method, params)
    if (method === 'serverRequest/resolved')
      earlyQuestions.delete(params.requestId)
    if (method === 'thread/goal/updated' && params.goal)
      return updateGoal(params.goal)
    if (method === 'thread/goal/cleared') return updateGoal(null)
    const eventTurn = params.turnId || params.turn?.id
    if (turnId && eventTurn && turnId !== eventTurn) return
    if (goal && !turnId && method !== 'turn/started') return
    if (method === 'turn/started' && params.turn?.id) {
      if (params.turn.id === lastGoalTurn?.id) return
      clearTimeout(goalTimer)
      clearTimeout(compactTimer)
      confirmTurn(params.turn.id)
      if (stopping) interrupt()
    }
    if (
      method === 'thread/tokenUsage/updated' &&
      turnId &&
      eventTurn === turnId
    )
      usageObserver?.codex(params)
    if (method === 'model/rerouted' && params.toModel)
      usageObserver?.model(params.toModel)
    requests?.observe(method, params)
    if (params.item?.type === 'collabAgentToolCall')
      agents?.observe(method, params)
    if (method === 'turn/completed' && params.turn?.id) {
      agents?.finish()
      earlyQuestions.clear()
      requests?.clear()
      if (
        goal &&
        !stopping &&
        params.turn.status === 'completed' &&
        !params.turn.error &&
        (!goalStatus || goalStatus === 'active')
      ) {
        lastGoalTurn = params.turn
        turnId = undefined
        waitForGoalTurn()
      } else {
        startingTurn = false
        finishTurn(params.turn)
      }
    }
    if (method === 'item/tool/requestUserInput') {
      // Async questions already arrive as agentMessage. Blocking questions
      // arrive only as RPC requests and would otherwise be invisible.
      const lines = []
      for (const q of params.questions || []) {
        if (q.isSecret || !q.question) continue
        lines.push(q.question)
        for (const option of q.options || []) lines.push('- ' + option.label)
      }
      if (lines.length) onEvent?.('dsh/question', { text: lines.join('\n') })
      return
    }
    onEvent?.(method, params)
  }

  async function input(text, urls, ids) {
    if (
      typeof text !== 'string' ||
      text.length > 32000 ||
      (!text.trim() && !urls.length)
    )
      throw Error('请输入消息或添加图片')
    const mentions = await pluginMentions(server, cwd, ids, text)
    return [
      ...(text.trim() ? [{ type: 'text', text }] : []),
      ...urls.map((url) => ({ type: 'image', url })),
      ...mentions,
    ]
  }

  async function steer({ prompt, images = [], pluginIds }) {
    const expectedTurnId = turnId
    if (nativeAction || !startingTurn || stopping || !expectedTurnId)
      throw Error('当前任务尚未就绪或不支持插话')
    const items = await input(prompt, images, pluginIds)
    if (!startingTurn || stopping || !server || turnId !== expectedTurnId)
      throw Error('当前任务已结束')
    const response = await server.call('turn/steer', {
      threadId,
      expectedTurnId,
      input: items,
    })
    if (response?.turnId !== expectedTurnId)
      throw Error('未能确认本轮已接收消息')
  }

  function startTurn(thread, policy, items) {
    if (command === 'review') {
      const instructions = prompt.trim().replace(/^\/review(?:\s+|$)/, '')
      const target = commit
        ? { type: 'commit', sha: commit }
        : baseBranch
          ? { type: 'baseBranch', branch: baseBranch }
          : instructions
            ? { type: 'custom', instructions }
            : { type: 'uncommittedChanges' }
      return server.call(
        'review/start',
        { threadId, target, delivery: 'inline' },
        30000,
      )
    }
    // A thread retains its last collaboration mode across CLI processes.
    // An ordinary turn after a plan must explicitly leave that mode.
    const planning = command === 'plan'
    const collaborationMode =
      planning || thread.collaborationMode?.mode === 'plan'
        ? {
            mode: planning ? 'plan' : 'default',
            settings: {
              model: model || thread.model,
              reasoning_effort: effort || thread.reasoningEffort || null,
              developer_instructions: onDelegate
                ? '仅此轮启用 DSH 委派判断。仅当用户明确授权立即交给 DSH 且范围清楚时，先调用 delegate_to_dsh 登记任务摘要，再输出完整 <proposed_plan>。不自行执行。工具不可用时只提供计划供手动确认。否定、示例、讨论、条件和等待确认均不调用，不输出执行计划。范围不清先询问。不得宣称已派发。'
                : null,
            },
          }
        : undefined
    return server.call(
      'turn/start',
      {
        threadId,
        cwd,
        input: items,
        // Interactive threads already opt into experimental app-server
        // fields. Keep file guidance out of user input and CLI configuration.
        ...(requests && !command && !verifying && {
          additionalContext: {
            dsh_files: {
              kind: 'application',
              value:
                'You are running on the DSH host. For file deliveries, respect permissions and the requested location. Default to outputs/ in this project. Verify the file on disk, then link the actual path in Markdown (project-relative inside the project, absolute outside it). Do not prefix links with sandbox: or assume /mnt/data is mounted. If the file is unavailable, say so.',
            },
          },
        }),
        model: model || undefined,
        effort: effort || undefined,
        collaborationMode,
        outputSchema,
        sandboxPolicy: { type: policy },
        approvalPolicy,
        approvalsReviewer,
        serviceTier,
      },
      30000,
    )
  }

  async function execute() {
    try {
      if (command === 'compact' && !threadId)
        throw Error('请先打开已有会话再压缩上下文')
      if (approvals && !requests) throw Error('未启用交互式审批')
      if (goal && (command || images.length || pluginIds?.length))
        throw Error('目标不能与其他指令、图片或插件引用同时提交')
      if (nativeAction && images.length) throw Error('审查和压缩不支持图片')
      if (commit !== undefined) {
        if (command !== 'review' || baseBranch !== undefined)
          throw Error('无效的审查目标')
        commit = await resolveCommit({ cwd, env }, commit)
        if (stopping) return { status: 'stopped' }
      }
      server = openServer({
        executable,
        cwd,
        env,
        provider,
        onEvent: event,
        onRequest: requests ? handleRequest : undefined,
        experimentalApi:
          !!goal ||
          !!requests ||
          command === 'plan' ||
          (!!threadId && !nativeAction),
        humanApproval: approvals,
      })
      const items =
        nativeAction || goal ? [] : await input(prompt, images, pluginIds)
      if (stopping) return { status: 'stopped' }
      // Scope overrides to this interactive CLI thread. In default mode
      // Codex otherwise rejects request_user_input before it reaches DSH.
      const config = {}
      if (requests && !command && !verifying)
        config['features.default_mode_request_user_input'] = true
      if ((nativeAction || goal) && effort)
        config.model_reasoning_effort = effort
      const settings = {
        cwd,
        model: model || undefined,
        config: Object.keys(config).length ? config : undefined,
        approvalPolicy,
        approvalsReviewer,
        serviceTier,
        sandbox: sandboxFor(write).mode,
      }
      const tools = []
      if (timeline) tools.push(planTool)
      if (registerDsh) tools.push(delegateTool)
      let thread,
        temporary = false
      try {
        thread = await server.call(
          threadId ? 'thread/resume' : 'thread/start',
          {
            ...settings,
            ...(ephemeral && { ephemeral: true }),
            ...(threadId ? { threadId, excludeTurns: true } : {}),
            ...(!threadId &&
              tools.length &&
              requests &&
              !nativeAction && { dynamicTools: tools }),
          },
          30000,
        )
      } catch (error) {
        // A desktop client may retain the writer even between turns. Only
        // branch before submission, never retry a possibly started turn.
        if (
          stopping ||
          !verifying ||
          !threadId ||
          write !== false ||
          approvals ||
          command ||
          goal ||
          error.message !== 'thread ' + threadId + ' already has an active writer'
        )
          throw error
        temporary = true
        thread = await server.call(
          'thread/fork',
          {
            ...settings,
            threadId,
            ephemeral: true,
            excludeTurns: true,
          },
          30000,
        )
      }
      if (stopping) return { status: 'stopped' }
      const id = thread?.thread?.id
      if (
        !id ||
        typeof id !== 'string' ||
        (ephemeral && thread.thread.ephemeral !== true) ||
        (temporary
          ? id === threadId ||
            thread.thread.ephemeral !== true ||
            thread.thread.forkedFromId !== threadId ||
            thread.thread.cwd !== cwd
          : threadId && id !== threadId)
      )
        throw Error('Codex 未返回正确的会话')
      if (thread.cwd !== cwd)
        throw Error('Codex 未使用指定的项目目录，任务未启动')
      threadId = id
      const policy = sandboxFor(write).type
      if (
        thread.sandbox?.type !== policy ||
        thread.approvalPolicy !== approvalPolicy ||
        (approvals &&
          thread.approvalsReviewer != null &&
          thread.approvalsReviewer !== 'user')
      )
        throw Error('Codex 未应用指定的访问权限，任务未启动')
      if (interactive && onEvent)
        agents = agentMonitor({
          usageObserver,
          parent: { id: threadId, sessionId: thread.thread.sessionId },
          cwd,
          call: (method, params) => server.call(method, params, 8000, true),
          currentTurn: () => (startingTurn && !stopping ? turnId : null),
          publish: (row) => onEvent('dsh/agent', row),
        })
      if (
        usageObserver &&
        !provider &&
        thread.thread.modelProvider === 'openai'
      )
        server
          .call('account/read', { refreshToken: false }, 3000, true)
          .then((r) => usageObserver.account(r?.account))
          .catch(() => {})
      if (!provider) usageObserver?.route(thread.thread.modelProvider)
      usageObserver?.model(model || thread.model || '')
      onEvent?.(temporary ? 'dsh/verificationFork' : 'dsh/thread', {
        threadId,
        // The CLI confirmed the policy above. Keep it separate from the
        // mutable permission selection that applies to the next turn.
        sandbox: settings.sandbox,
        // turn/start overrides the resumed thread settings below.
        model: model || thread.model || '',
        effort: effort || thread.reasoningEffort || '',
      })
      if (stopping) return { status: 'stopped' }
      startingTurn = true
      if (goal) {
        const result = await server.call(
          'thread/goal/set',
          {
            threadId,
            objective: goal,
            ...(tokenBudget !== undefined && { tokenBudget }),
            status: 'active',
            origin: 'user',
          },
          30000,
        )
        if (result?.goal?.threadId !== threadId || !result.goal.status)
          throw Error('Codex 未返回正确的会话目标')
        goalAcknowledged = true
        if (
          tokenBudget !== undefined &&
          result.goal.tokenBudget !== tokenBudget
        ) {
          await server
            .call(
              'thread/goal/set',
              { threadId, status: 'paused', origin: 'user' },
              3000,
            )
            .catch(() => {})
          interrupt()
          throw Error('CLI 未确认目标预算，已请求暂停。请用 /goal 核对。')
        }
        if (!goalStatus) updateGoal(result.goal)
        waitForGoalTurn()
      } else if (command === 'compact') {
        // The RPC returns {}. The subsequent turn/started carries the ID.
        await server.call('thread/compact/start', { threadId }, 30000)
        if (!turnId) {
          compactTimer = setTimeout(() => server?.close(), 30000)
          compactTimer.unref()
        }
      } else {
        const response = await startTurn(thread, policy, items)
        if (response?.reviewThreadId && response.reviewThreadId !== threadId)
          throw Error('Codex 未在当前会话中进行审查')
        const idFromResponse = response?.turn?.id
        if (!idFromResponse || (turnId && idFromResponse !== turnId))
          throw Error('Codex 未返回正确的任务编号')
        confirmTurn(idFromResponse)
      }
      if (stopping) interrupt()
      const final = await Promise.race([completed, server.closed])
      if (stopping) return { status: 'stopped' }
      if (!final || final.id !== turnId)
        throw Error('Codex 已断开，未收到本轮完成事件')
      if (final.status === 'interrupted') return { status: 'stopped' }
      if (final.status !== 'completed' || final.error)
        throw Error(final.error?.message || 'Codex 任务未完成')
      return { status: 'done' }
    } catch (error) {
      return stopping
        ? { status: 'stopped' }
        : { status: 'failed', error: error.message }
    } finally {
      startingTurn = false
      agents?.finish()
      earlyQuestions.clear()
      requests?.clear()
      clearTimeout(goalTimer)
      clearTimeout(stopTimer)
      clearTimeout(compactTimer)
      await pauseGoal
      const closing = server?.close()
      server = null
      await closing
    }
  }
  return {
    stop,
    done: execute(),
    steer,
    async controlAgent(body, guard) {
      if (!agents || !startingTurn || stopping) throw Error('主任务已结束')
      return agents.control(body, guard)
    },
    async respond(id, answer) {
      if (!requests || !startingTurn || stopping) throw Error('此请求已失效')
      return requests.respond(id, answer)
    },
    async call(method, params) {
      if (!server || stopping) throw Error('当前任务已结束')
      return server.call(method, params, 15000, true)
    },
  }
}
