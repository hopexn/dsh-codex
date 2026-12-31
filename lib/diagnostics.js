import { sandboxFor } from './access.js'

// The CLI does not include per-call usage in thread/turns/list. Keep compact
// summaries for completed turns, never prompts, environment or tool arguments.
const maxRows = 1000
const sandboxModes = new Set([false, true, 'full'].map((write) => sandboxFor(write).mode))
const kinds = new Set([
  'commandExecution',
  'fileChange',
  'mcpToolCall',
  'dynamicToolCall',
  'collabAgentToolCall',
  'webSearch',
  'imageGeneration',
  'imageView',
])
const valid = (n) => Number.isSafeInteger(n) && n >= 0
const validTurn = (id) => typeof id === 'string' && !!id && id.length <= 256

export function savedDiagnostics(rows) {
  if (!Array.isArray(rows)) return
  const clean = []
  for (const row of rows.slice(-maxRows)) {
    if (!validTurn(row?.turnId)) continue
    const out = { turnId: row.turnId, tools: [] }
    if (sandboxModes.has(row.sandbox)) out.sandbox = row.sandbox
    for (const key of [
      'durationMs',
      'streamMs',
      'streamTokens',
      'calls',
      'inputTokens',
      'cachedInputTokens',
    ])
      if (valid(row[key])) out[key] = row[key]
    if (Array.isArray(row.tools))
      for (const tool of row.tools.slice(0, kinds.size))
        if (
          kinds.has(tool?.type) &&
          valid(tool.count) &&
          valid(tool.timed) &&
          tool.timed <= tool.count &&
          valid(tool.durationMs)
        )
          out.tools.push({
            type: tool.type,
            count: tool.count,
            timed: tool.timed,
            durationMs: tool.durationMs,
          })
    clean.push(out)
  }
  if (clean.length) return clean
}

function recordTool(tools, type, ms) {
  if (!kinds.has(type)) return
  let item = tools.find((t) => t.type === type)
  if (!item) tools.push((item = { type, count: 0, timed: 0, durationMs: 0 }))
  item.count++
  if (valid(ms)) {
    item.timed++
    item.durationMs += ms
  }
}

// Time only consecutive public text deltas within the same item. Tool calls
// can overlap, so subtracting their summed durations from wall time is unsafe.
// Keep no text, and pair each sample with its own call's token report.
function outputStream(now) {
  const items = new Map()
  let previous, at
  return {
    observe(method, p) {
      if (method === 'item/agentMessage/delta' || method === 'item/plan/delta') {
        if (!p.itemId || !p.delta) return
        const time = now()
        let item = items.get(p.itemId)
        if (!item) items.set(p.itemId, (item = { ms: 0 }))
        if (item === previous && time > at) item.ms += time - at
        previous = item
        at = time
      } else if (
        method === 'item/started' || method === 'item/completed' ||
        method === 'dsh/request' || method === 'dsh/resolved' ||
        method === 'error'
      ) {
        previous = undefined
        const item = items.get(p.item?.id)
        if (item && method === 'item/completed' && valid(p.contentTokenCount))
          item.tokens = p.contentTokenCount
      }
    },
    record(turn, usage) {
      const samples = [...items.values()]
      items.clear()
      previous = undefined
      if (!samples.length) return
      // Prefer CLI message counts. Otherwise estimate from this call only,
      // excluding hidden reasoning. Never assign a tool-only call to a reply.
      let tokens = 0, ms = 0
      if (samples.every((s) => valid(s.tokens))) {
        for (const sample of samples) {
          if (!sample.ms || !sample.tokens) continue
          tokens += sample.tokens
          ms += sample.ms
        }
      } else {
        const reasoning = usage.reasoningOutputTokens ?? 0
        if (!valid(usage.outputTokens) || !valid(reasoning) ||
            samples.some((s) => !s.ms)) return
        tokens = usage.outputTokens - reasoning
        ms = samples.reduce((sum, s) => sum + s.ms, 0)
      }
      if (ms > 0 && tokens > 0) {
        turn.streamMs = (turn.streamMs || 0) + ms
        turn.streamTokens = (turn.streamTokens || 0) + tokens
      }
    },
  }
}

// Replace the message object so the SSE suffix includes a reply that was
// already streamed before the final usage and duration arrived.
export function attachTurnUsage(messages, turnId, timing, counts) {
  if (!counts) return
  const i = messages.findLastIndex(
    (m) => m.turnId === turnId && m.kind === 'Codex' && !m.commentary,
  )
  if (i < 0) return
  const { durationMs, streamMs, streamTokens } = timing
  messages[i] = {
    ...messages[i],
    turnUsage: {
      durationMs,
      ...(streamMs && streamTokens && { streamMs, streamTokens }),
      ...counts,
    },
  }
}

export function turnDiagnostics(session, now = Date.now, readUsage) {
  let current,
    stream,
    thread = session.thread,
    sandbox,
    start,
    lastTotal = session.usage?.total?.totalTokens,
    completeCounts
  const starts = new Map(),
    finished = new Set()
  function finish(turn) {
    if (!current) return
    current.durationMs = valid(turn?.durationMs)
      ? turn.durationMs
      : Math.max(0, now() - start)
    attachTurnUsage(
      session.messages,
      current.turnId,
      current,
      readUsage?.(session.project, thread, current.turnId),
    )
    const all = session.diagnostics || []
    session.diagnostics = [
      ...all.filter((item) => item.turnId !== current.turnId),
      current,
    ].slice(-maxRows)
    current = null
    delete session.liveDiagnostic
  }
  function observe(method, p) {
    if (method === 'dsh/thread' || method === 'dsh/verificationFork') {
      thread = p.threadId
      sandbox = sandboxModes.has(p.sandbox) ? p.sandbox : undefined
      return
    }
    if (method === 'turn/started' && validTurn(p.turn?.id)) {
      if (p.turn.id === current?.turnId) return
      finish()
      starts.clear()
      finished.clear()
      start = now()
      stream = outputStream(now)
      completeCounts = true
      current = { turnId: p.turn.id, tools: [] }
      if (sandbox) current.sandbox = sandbox
      session.liveDiagnostic = { ...current, startedAtMs: start }
      return
    }
    const id = p.turnId || p.turn?.id
    if (method === 'thread/tokenUsage/updated') {
      const { last, total } = p.tokenUsage || {}
      const count = total?.totalTokens
      if (!valid(count) || (current && id && id !== current.turnId)) return
      // Resuming a thread replays the previous total before turn/started.
      // Repeated usage snapshots must not count as additional requests.
      const previous = lastTotal
      lastTotal = count
      if (
        !current ||
        !valid(last?.totalTokens) ||
        !last.totalTokens ||
        (valid(previous) && count <= previous)
      )
        return
      current.calls = (current.calls || 0) + 1
      stream.record(current, last)
      if (
        valid(last.inputTokens) &&
        valid(last.cachedInputTokens) &&
        last.cachedInputTokens <= last.inputTokens &&
        completeCounts
      ) {
        current.inputTokens = (current.inputTokens || 0) + last.inputTokens
        current.cachedInputTokens =
          (current.cachedInputTokens || 0) + last.cachedInputTokens
      } else {
        completeCounts = false
        delete current.inputTokens
        delete current.cachedInputTokens
      }
      session.liveDiagnostic = { ...current, startedAtMs: start }
      return
    }
    if (!current || (id && id !== current.turnId)) return
    if (method === 'turn/completed') return finish(p.turn)
    stream.observe(method, p)
    const item = p.item
    if (!kinds.has(item?.type) || !item.id || finished.has(item.id)) return
    if (method === 'item/started' && !starts.has(item.id))
      starts.set(item.id, now())
    if (method === 'item/completed') {
      finished.add(item.id)
      recordTool(
        current.tools,
        item.type,
        valid(item.durationMs)
          ? item.durationMs
          : starts.has(item.id)
            ? Math.max(0, now() - starts.get(item.id))
            : null,
      )
    }
  }
  return { observe, finish }
}

export function diagnosticRows(turns, stored) {
  const byId = new Map(stored?.map((row) => [row.turnId, row]))
  return turns
    .filter((t) => validTurn(t?.id))
    .map((turn) => {
      const saved = byId.get(turn.id)
      const tools = []
      for (const item of turn.items || [])
        recordTool(tools, item.type, item.durationMs)
      const prompt = turn.items
        ?.find((i) => i.type === 'userMessage')
        ?.content?.find((c) => c.type === 'text')?.text
      return {
        turnId: turn.id,
        label:
          typeof prompt === 'string'
            ? prompt.trim().replace(/\s+/g, ' ').slice(0, 90)
            : '',
        status: turn.status,
        sandbox: saved?.sandbox,
        startedAt: valid(turn.startedAt) ? turn.startedAt : undefined,
        durationMs: valid(turn.durationMs)
          ? turn.durationMs
          : saved?.durationMs,
        streamMs: saved?.streamMs,
        streamTokens: saved?.streamTokens,
        calls: saved?.calls,
        inputTokens: saved?.inputTokens,
        cachedInputTokens: saved?.cachedInputTokens,
        tools: saved?.tools?.length ? saved.tools : tools,
      }
    })
}
