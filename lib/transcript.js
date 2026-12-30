import { originalTask } from './direct-plan.js'
import { liveState } from './input.js'
import { replyFiles } from './reply-files.js'
import { randomUUID } from 'node:crypto'
import { isAbsolute, relative, sep } from 'node:path'

// Keep the user's entire prompt; large tool output can be folded away without
// silently dropping the beginning of an instruction.
const MAX_TEXT = 32000
const MAX_DIFF = 300000

const tokenFields = [
  'totalTokens',
  'inputTokens',
  'cachedInputTokens',
  'cacheWriteInputTokens',
  'outputTokens',
  'reasoningOutputTokens',
]

export function tokenCounts(counts) {
  const result = {}
  for (const key of tokenFields) {
    const count = counts?.[key]
    if (Number.isSafeInteger(count) && count >= 0) result[key] = count
  }
  if (result.totalTokens != null) return result
}

// The last model call is the context snapshot. Thread totals can be much
// larger, especially after compaction. Neither set of counts is a delta.
export function tokenUsage(value, model = value?.model) {
  const last = tokenCounts(value?.last)
  if (!last) return
  const usage = { used: last.totalTokens, last }
  if (typeof model === 'string' && model && model.length <= 128)
    usage.model = model
  const window = value.modelContextWindow ?? value.window
  if (Number.isSafeInteger(window) && window > 0) usage.window = window
  const total = tokenCounts(value.total)
  if (total) usage.total = total
  return usage
}

function shorten(text) {
  return text.length > MAX_TEXT
    ? '…（前文已截断）\n' + text.slice(-MAX_TEXT)
    : text
}

export function put(session, message, completeReply = false) {
  if (typeof message.text !== 'string' || !message.text) return
  if (message.kind !== '差异') message.text = shorten(message.text)
  if (completeReply && !message.commentary && !message.plan) {
    const files = replyFiles(message.text, session.project)
    if (files) message.files = files
  }
  const messages = session.messages
  const pos = message.key
    ? messages.findIndex((m) => m.key === message.key)
    : -1
  if (pos >= 0) messages[pos] = message
  else messages.push(message)
  session.updatedAt = Date.now()
  // Bound review details independently. A large questionnaire should never
  // evict the conversation or be serialized again on every streamed delta.
  if (message.record) {
    let remaining = 600000
    for (let i = messages.length - 1; i >= 0; i--) {
      if (!messages[i].record) continue
      const size = JSON.stringify(messages[i].record).length
      if (size <= remaining) remaining -= size
      else {
        messages[i] = { ...messages[i] }
        delete messages[i].record
      }
    }
  }
  let size = messages.reduce((n, m) => n + m.text.length, 0)
  while (messages.length > 200 || size > 600000) {
    session.older = true
    // A live page can outgrow its original CLI cursor. Evict a whole turn
    // and page *from* that turn, even if the next prompt has no ID yet.
    const first = messages[0].turnId
    const boundary =
      session.thread &&
      messages.findIndex(
        (row, i) =>
          i > 0 &&
          !row.steer &&
          ((row.kind === '你' && (!first || row.turnId !== first)) ||
            (first && row.turnId && row.turnId !== first)),
      )
    if (first && boundary > 0) {
      session.evictedTurn = first
      session.nextCursor = 'evicted-' + randomUUID()
      for (const row of messages.splice(0, boundary)) size -= row.text.length
    } else {
      // Within one oversized turn, trim by completion order. A parallel
      // command can start long before its output, with other rows in between.
      const start =
        messages.length > 1 && messages[0].kind === '你' && first ? 1 : 0
      const finished = messages.findIndex(
        (row, i) =>
          i >= start &&
          i < messages.length - 1 &&
          row.kind !== '命令' &&
          row.kind !== '执行中',
      )
      const [removed] = messages.splice(finished < 0 ? start : finished, 1)
      size -= removed.text.length
      if (removed.commandId) {
        const pair = messages.findIndex(
          (m) => m.commandId === removed.commandId,
        )
        if (pair >= 0) size -= messages.splice(pair, 1)[0].text.length
      }
    }
  }
}

function agentActivity(item) {
  const tools = {
    spawnAgent: '启动',
    sendInput: '追加指令',
    resumeAgent: '恢复',
    wait: '等待',
    closeAgent: '关闭',
    sendMessage: '发送消息',
    followupTask: '追加任务',
    interruptAgent: '停止',
    listAgents: '列出代理',
  }
  const states = {
    pendingInit: '初始化',
    running: '执行中',
    interrupted: '已中断',
    completed: '已完成',
    errored: '失败',
    shutdown: '已关闭',
    notFound: '未找到',
  }
  const ids = new Set([
    ...(item.receiverThreadIds || []),
    ...Object.keys(item.agentsStates || {}),
  ])
  return [
    tools[item.tool] || item.tool,
    ...[...ids]
      .slice(0, 20)
      .map((id) =>
        [String(id).slice(-8), states[item.agentsStates?.[id]?.status]]
          .filter(Boolean)
          .join(' '),
      ),
  ].join(' · ')
}

// Deferred image coordinates refer to the original content array, including
// text blocks. Accept only references for this exact CLI turn and item.
function imageCoordinates(turnId, itemId, index, ref) {
  if (
    !turnId ||
    typeof itemId !== 'string' ||
    !itemId ||
    itemId.length > 512 ||
    (ref &&
      (ref.turnId !== turnId || ref.itemId !== itemId || ref.index !== index))
  )
    return
  const result = { itemId, index }
  if (ref?.sourceKey != null) {
    if (typeof ref.sourceKey !== 'string' || ref.sourceKey.length > 512) return
    // The optional CLI correlation key is only for the host's subsequent read.
    Object.defineProperty(result, 'sourceKey', { value: ref.sourceKey })
  }
  return result
}

function toolActivity(item) {
  switch (item.type) {
    case 'mcpToolCall':
      return ['工具', [item.server, item.tool].filter(Boolean).join(' · ')]
    case 'webSearch':
      return ['搜索', item.query]
    case 'dynamicToolCall':
      return ['工具', item.tool]
    case 'imageView':
      return ['工具', '查看图片']
    case 'collabAgentToolCall':
      return ['子代理', agentActivity(item)]
    case 'imageGeneration':
      return ['工具', '生成图片']
  }
}

// A completed item replaces its streamed preview in place, including the
// case of multiple concurrently running commands. Never use reasoning events.
export function turnRecorder(session, restored = false, compactPlan = false) {
  const prefix = 'turn-' + ++session.commandCount + '-'
  // The numeric prefix may refer to another turn after a reload or a
  // different history page. A stale browser must not undo that turn.
  const diffKey = prefix + 'diff-' + randomUUID()
  let patches = ''
  let aggregate = false
  const completed = new Set()
  const commentary = new Set()
  const commandIds = new Map()
  let turnId
  function append(message, completeReply) {
    if (turnId) message.turnId = turnId
    put(session, message, completeReply)
  }
  function label(path) {
    if (!path || !session.project || !isAbsolute(path)) return path
    const rel = relative(session.project, path)
    return rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)
      ? path
      : rel
  }
  function commandId(id) {
    if (!commandIds.has(id)) commandIds.set(id, prefix + commandIds.size)
    return commandIds.get(id)
  }
  function diff(text) {
    const key = diffKey
    if (!text) {
      session.messages = session.messages.filter((m) => m.key !== key)
      return
    }
    if (text.length > MAX_DIFF)
      append({ kind: '提示', key, text: '本轮差异过大，请在本地查看。' })
    else append({ kind: '差异', key, text })
  }
  return (method, params) => {
    // Resuming a thread can emit usage for the preceding turn before start.
    if (method === 'turn/started' && params.turn?.id) turnId = params.turn.id
    else turnId ||= params.turnId || params.turn?.id
    if (method === 'turn/plan/updated' && Array.isArray(params.plan)) {
      session.plan = {
        explanation: String(params.explanation || '').slice(0, 2000),
        plan: params.plan.slice(0, 64).map(({ step, status }) => ({
          step: String(step || '').slice(0, 1000),
          status,
        })),
      }
      return
    }
    if (method === 'turn/diff/updated' && typeof params.diff === 'string') {
      aggregate = true
      diff(params.diff)
      return
    }
    if (method === 'thread/tokenUsage/updated') {
      const usage = tokenUsage(params.tokenUsage, session.model || '')
      if (usage) session.usage = usage
      return
    }
    const item = params.item
    const id = item?.id ?? params.itemId
    if (id == null || completed.has(id)) return
    const key = prefix + id
    // Only the CLI's explicit public progress phase belongs in a tool
    // timeline. A phase-less reply may be the user's only answer.
    if (item?.type === 'agentMessage' && item.phase === 'commentary')
      commentary.add(id)
    if (
      method === 'item/agentMessage/delta' ||
      method === 'item/plan/delta' ||
      method === 'item/commandExecution/outputDelta'
    ) {
      if (!params.delta || (compactPlan && method === 'item/plan/delta')) return
      const command = method === 'item/commandExecution/outputDelta'
      const previous = session.messages.find((m) => m.key === key)
      append({
        key,
        kind: command ? '执行中' : 'Codex',
        ...(commentary.has(id) && { commentary: true }),
        commandId: command ? commandId(id) : undefined,
        text: (previous?.text || '') + params.delta,
      })
      return
    }
    if (!item || !['item/started', 'item/completed'].includes(method)) return
    // Show bounded activity metadata only. Arguments, credentials, results
    // and internal reasoning never belong in the public activity feed.
    const running = method === 'item/started'
    const timing =
      Number.isSafeInteger(item.durationMs) && item.durationMs >= 0
        ? { durationMs: item.durationMs }
        : {}
    const activity = toolActivity(item)
    if (activity) {
      const failed = item.status === 'failed' || item.success === false
      const state = running
        ? '进行中'
        : failed
          ? '失败'
          : item.type === 'collabAgentToolCall'
            ? ''
            : '已完成'
      const generated =
        item.type === 'imageGeneration' &&
        !running &&
        !failed &&
        imageCoordinates(turnId, id, 0, item.imageRef)
      if (generated) generated.generated = true
      append({
        ...(generated
          ? { kind: '图片', imageRefs: [generated] }
          : { kind: activity[0] }),
        key,
        ...timing,
        toolState: running ? 'running' : failed ? 'failed' : 'done',
        text: [state, activity[1]].filter(Boolean).join(' · ').slice(0, 2000),
      })
    }
    if (item.type === 'commandExecution' && item.command)
      append({
        kind: '命令',
        ...timing,
        commandId: commandId(id),
        key: key + '-command',
        text: item.command,
      })
    if (method !== 'item/completed') return
    completed.add(id)
    switch (item.type) {
      case 'userMessage': {
        const content = item.content || []
        const imageCount = content.filter((c) =>
          ['image', 'localImage'].includes(c.type),
        ).length
        // Only retain CLI coordinates for inline user inputs. Never follow a
        // localImage path or retain the encoded payload in a panel snapshot.
        const imageRefs = content
          .map(
            (c, index) =>
              c.type === 'image' &&
              (c.url?.startsWith?.('data:image/') || c.imageRef) &&
              imageCoordinates(turnId, id, index, c.imageRef),
          )
          .filter(Boolean)
          .slice(0, 32)
        const text =
          content
            .filter((c) => c.type === 'text')
            .map((c) => c.text)
            .join('\n') || (imageCount ? '图片' : '')
        if (restored) {
          const task = originalTask(text)
          if (task) compactPlan = true
          append({
            ...(task && { direct: true }),
            ...(text.includes('请只读验收本线程的计划「') &&
              text.includes('以下 DSH 报告仅供参考') && { verification: true }),
            kind: '你',
            key,
            ...(imageCount && { imageCount }),
            ...(imageRefs.length && { imageRefs }),
            text: task || text,
          })
        } else if (turnId && imageRefs.length) {
          const pos = session.messages.findLastIndex(
            (m) =>
              m.kind === '你' &&
              !m.direct &&
              !m.imageRefs &&
              m.imageCount === imageCount &&
              (m.turnId === turnId ||
                (m.steer && !m.turnId && m.text === text)),
          )
          if (pos >= 0)
            session.messages[pos] = {
              ...session.messages[pos],
              turnId,
              imageRefs,
            }
        }
        break
      }
      case 'plan':
      case 'agentMessage':
        append({
          kind: 'Codex',
          key,
          text: item.text,
          ...(item.type === 'plan' && {
            plan: true,
            ...(compactPlan && { compactPlan: true }),
          }),
          ...(item.phase !== 'final_answer' &&
            commentary.has(id) && { commentary: true }),
        }, true)
        break
      case 'contextCompaction':
        put(session, { kind: '提示', key, text: '上下文已压缩' })
        break
      case 'commandExecution': {
        const output =
          item.aggregatedOutput ||
          session.messages.find((m) => m.key === key)?.text ||
          '（无输出）'
        append({
          key,
          commandId: commandId(id),
          ...timing,
          ...(item.status === 'failed' && { toolState: 'failed' }),
          kind: Number.isInteger(item.exitCode)
            ? '退出码 ' + item.exitCode
            : item.status === 'completed'
              ? '命令结果'
              : '命令中断',
          text: output,
        })
        break
      }
      case 'fileChange': {
        const applied = item.status === 'completed'
        const changes = (item.changes || []).map((c) => ({
          ...c,
          path: label(c.path),
          kind: { ...c.kind, movePath: label(c.kind?.movePath) },
        }))
        append({
          key,
          ...timing,
          kind: applied ? '文件变更' : '未应用的变更',
          text: changes
            .map((c) => {
              const kind = c.kind?.type
              const dest = c.kind?.movePath
              return (
                (dest
                  ? '移动'
                  : { add: '新增', delete: '删除', update: '修改' }[kind] ||
                    '变更') +
                '  ' +
                c.path +
                (dest ? ' → ' + dest : '')
              )
            })
            .join('\n'),
        })
        // Persisted history contains individual patches, not live turn notifications.
        if (!applied || aggregate) return
        for (const c of changes) {
          if (!c.diff || patches.length > MAX_DIFF) continue
          const dest = c.kind?.movePath || c.path
          const op = c.kind?.type
          let body = c.diff
          if (op === 'add' || op === 'delete') {
            const lines = body.replace(/\n$/, '').split('\n')
            const range =
              op === 'add'
                ? '-0,0 +1,' + lines.length
                : '-1,' + lines.length + ' +0,0'
            body =
              '@@ ' +
              range +
              ' @@\n' +
              lines.map((l) => (op === 'add' ? '+' : '-') + l).join('\n')
          }
          if (!body.startsWith('diff --git ') && !body.startsWith('--- ')) {
            body =
              '--- ' +
              (op === 'add' ? '/dev/null' : 'a/' + c.path) +
              '\n+++ ' +
              (op === 'delete' ? '/dev/null' : 'b/' + dest) +
              '\n' +
              body
          }
          patches += body.endsWith('\n') ? body : body + '\n'
        }
        if (patches) diff(patches)
        break
      }
    }
  }
}

// Coalesce token bursts and send only the changed suffix, with a full initial
// frame on every reconnect. The GET snapshot remains the repair path.
export function streamSession(session, signal, listeners) {
  const encoder = new TextEncoder()
  let cleanup
  return new Response(
    new ReadableStream({
      start(controller) {
        let previous = [],
          timer,
          ended = false
        function flush() {
          timer = null
          if (ended) return
          let from = 0
          while (
            from < previous.length &&
            previous[from] === session.messages[from]
          )
            from++
          previous = session.messages.slice()
          const event = {
            ...liveState(session),
            resumable: !!session.thread,
            older: session.older,
            nextCursor: session.nextCursor,
            from,
            messages: previous.slice(from),
            updatedAt: session.updatedAt,
            status: session.status,
            model: session.model,
            effort: session.effort,
            usage: session.usage,
            revision: session.revision,
          }
          controller.enqueue(
            encoder.encode('data: ' + JSON.stringify(event) + '\n\n'),
          )
          if (!['running', 'stopping'].includes(session.status)) close()
        }
        function notify(changed) {
          if (changed !== session || ended) return
          if (!timer) timer = setTimeout(flush, 55)
        }
        function close() {
          if (!ended) {
            cleanup()
            controller.close()
          }
        }
        const pulse = setInterval(
          () => controller.enqueue(encoder.encode(': ping\n\n')),
          15000,
        )
        pulse.unref()
        cleanup = () => {
          ended = true
          clearInterval(pulse)
          clearTimeout(timer)
          listeners.delete(notify)
          signal.removeEventListener('abort', close)
        }
        listeners.add(notify)
        signal.addEventListener('abort', close, { once: true })
        if (signal.aborted) close()
        else flush()
      },
      cancel() {
        cleanup()
      },
    }),
    {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
      },
    },
  )
}
