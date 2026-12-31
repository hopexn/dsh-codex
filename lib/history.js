import { planHistory } from './plan-files.js'
import { originalTask } from './direct-plan.js'
import { handoffCards, savedHandoff } from './handoff.js'
import { validateInput } from './input.js'
import { savedDiagnostics, diagnosticRows, attachTurnUsage } from './diagnostics.js'
import { timelineRef } from './timeline.js'
import { accessMode } from './access.js'
import { agentSummaries, rememberAgent } from './agents.js'
import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { openServer } from './app-server.js'
import { put, tokenUsage, turnRecorder } from './transcript.js'

const validId = (id) =>
  typeof id === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(id)

// A restored parent can display its last usage and compare merge digests.
// Do not recreate active budgets, rework queues or write jobs on startup.
function savedParallel(s) {
  const turnId = s.parallelTurn
  if (!validId(turnId)) return {}
  const { integrated, group } = s
  const result = {}
  if (
    group?.turnId === turnId &&
    Number.isSafeInteger(group.budget) &&
    group.budget > 0 &&
    group.budget <= 1e9 &&
    Number.isSafeInteger(group.total) &&
    group.total >= 0
  ) {
    result.group = {
      turnId,
      budget: group.budget,
      total: group.total,
      exhausted: group.exhausted === true,
    }
  }
  const entries = integrated?.entries
  if (
    integrated?.turnId === turnId &&
    Array.isArray(entries) &&
    entries.length > 0 &&
    entries.length <= 400 &&
    entries.every((row) =>
      [row?.key, row?.path, row?.patch].every(
        (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value),
      ),
    ) &&
    new Set(entries.map((row) => row.path)).size === entries.length
  ) {
    const { verdict } = integrated
    result.integrated = {
      turnId,
      entries: entries.map(({ key, path, patch }) => ({ key, path, patch })),
      ...(['passed', 'changes', 'blocked', 'inconclusive'].includes(
        verdict,
      ) && { verdict }),
    }
  }
  return result
}

// The native job registry is process-local. Persist only the binding needed
// to find a specific public reply, never a reusable job number or job output.
function savedDelegations(rows, loading = false) {
  if (!Array.isArray(rows)) return
  const result = []
  for (const row of rows.slice(-30)) {
    if (
      typeof row?.taskId !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(row.taskId) ||
      typeof row.owner !== 'string' ||
      !/^[a-f0-9]{64}$/.test(row.owner) ||
      !['run', 'review'].includes(row.kind) ||
      !['running', 'stopping', 'stopped', 'done', 'failed'].includes(
        row.status,
      ) ||
      typeof row.write !== 'boolean' ||
      (row.kind === 'review' && row.write) ||
      !Number.isSafeInteger(row.startedAt)
    )
      continue
    const { taskId, owner, kind, write, startedAt, turnId, finishedAt } = row
    result.push({
      taskId,
      owner,
      kind,
      write,
      startedAt,
      status:
        loading && ['running', 'stopping'].includes(row.status)
          ? 'stopped'
          : row.status,
      ...(Number.isSafeInteger(finishedAt) && { finishedAt }),
      ...(typeof turnId === 'string' &&
        turnId.length <= 256 &&
        turnId && { turnId }),
    })
  }
  return result.length ? result : undefined
}

export function metadata(s) {
  return {
    id: s.id,
    project: s.project,
    title: s.title,
    ...(!s.thread && s.directOnly === true && { directOnly: true }),
    write: s.write,
    model: s.model,
    effort: s.effort,
    status: s.status,
    updatedAt: s.updatedAt,
    ...(validId(s.parallelTurn) && { parallelTurn: s.parallelTurn }),
    ...(validId(s.parallelTurn) &&
      /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s.parallelBase?.head) &&
      (s.parallelBase.branch === null ||
        typeof s.parallelBase.branch === 'string') && {
        parallelBase: {
          head: s.parallelBase.head,
          branch: s.parallelBase.branch,
        },
      }),
    ...(s.relation === 'parallel' &&
      typeof s.parallelScope === 'string' && {
        parallelScope: s.parallelScope.slice(0, 500),
        ...(Number.isInteger(s.parallelOrder) && {
          parallelOrder: s.parallelOrder,
        }),
      }),
    ...(s.pinned === true && { pinned: true }),
    ...(validId(s.parentId) &&
      ['side', 'fork', 'edit', 'parallel'].includes(s.relation) && {
        parentId: s.parentId,
        relation: s.relation,
        ...(typeof s.parentTurnId === 'string' &&
          s.parentTurnId.length <= 256 &&
          s.parentTurnId && { parentTurnId: s.parentTurnId }),
      }),
  }
}

// Only the local index is persisted. The CLI owns the actual conversation.
export function historyIndex(path, sessions) {
  let warning = '',
    unreadable = false
  if (path)
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8'))
      if (!Array.isArray(saved)) throw Error('invalid index')
      // Pinned rows do not displace the regular recent history.
      const recent = new Set(saved.filter((s) => s?.pinned !== true).slice(-30))
      for (const row of saved) {
        if (row?.pinned !== true && !recent.has(row)) continue
        if (
          !validId(row?.id) ||
          (!validId(row?.thread) &&
            !(
              row.thread === undefined &&
              row.directOnly === true &&
              savedHandoff(row.handoff)?.direct
            )) ||
          typeof row.project !== 'string' ||
          typeof row.title !== 'string'
        )
          continue
        const s = {
          ...metadata(row),
          ...savedParallel(row),
          thread: row.thread,
          parentThread: validId(row.parentThread)
            ? row.parentThread
            : undefined,
          usage: tokenUsage(row.usage),
          diagnostics: savedDiagnostics(row.diagnostics),
          delegations: savedDelegations(row.delegations, true),
          timeline: timelineRef(row.timeline),
          handoff: savedHandoff(row.handoff),
          planHistory: planHistory(row.planHistory),
          handoffCards: handoffCards(row.handoffCards),
          commandCount: 0,
          revision: 0,
          write: accessMode(row.write),
        }
        if (s.directOnly) s.messages = []
        if (['running', 'stopping'].includes(s.status)) s.status = 'stopped'
        sessions.set(s.id, s)
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        unreadable = true
        warning = '无法读取本机会话索引，已暂停保存以保护原文件。'
      }
    }
  // Diagnostics are the largest part of the index. turnDiagnostics
  // replaces the array on every completed turn. Reuse the validated JSON
  // for unchanged arrays but always refresh mutable grants and task state.
  const cache = new WeakMap()
  let timer
  function serialize(s) {
    const metadataJson = JSON.stringify({
      ...metadata(s),
      ...savedParallel(s),
      thread: s.thread,
      parentThread: s.parentThread,
      usage: tokenUsage(s.usage),
      delegations: savedDelegations(s.delegations),
      timeline: timelineRef(s.timeline),
      handoff: savedHandoff(s.handoff),
      planHistory: planHistory(s.planHistory),
      handoffCards: handoffCards(s.handoffCards),
    })
    if (!Array.isArray(s.diagnostics)) return metadataJson
    if (!cache.has(s.diagnostics))
      cache.set(s.diagnostics, JSON.stringify(savedDiagnostics(s.diagnostics)))
    const stats = cache.get(s.diagnostics)
    return stats
      ? metadataJson.slice(0, -1) + ',"diagnostics":' + stats + '}'
      : metadataJson
  }
  function save() {
    clearTimeout(timer)
    timer = undefined
    if (!path || unreadable) return
    const tmp = path + '.' + randomUUID()
    let created = false
    try {
      const rows = [...sessions.values()]
        .filter((s) => s.thread || (s.directOnly && s.handoff))
        .map(serialize)
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      writeFileSync(tmp, '[' + rows.join(',') + ']', {
        flag: 'wx',
        mode: 0o600,
      })
      created = true
      renameSync(tmp, path)
      warning = ''
    } catch {
      if (created)
        try {
          unlinkSync(tmp)
        } catch {}
      warning = '无法保存会话索引，重启后请从本机 CLI 历史打开。'
    }
  }
  return {
    get warning() {
      return warning
    },
    save,
    // Thread and Timeline announcements often arrive together. Bound the
    // delay from the first event and commit terminal/user actions immediately.
    schedule() {
      if (!path || unreadable || timer) return
      timer = setTimeout(save, 80)
      timer.unref()
    },
    flush() {
      if (timer) save()
    },
  }
}

export function pageCursor(cursor) {
  if (cursor == null || cursor === '') return undefined
  if (typeof cursor !== 'string' || cursor.length > 8192)
    throw Error('无效的历史分页参数')
  return cursor
}

export const historyScope = {
  currentAccountOnly: true,
  sourceKinds: ['cli', 'exec', 'appServer', 'vscode'],
}

export function inProject(thread, cwd) {
  return (
    validId(thread?.id) &&
    thread.cwd === cwd &&
    !thread.ephemeral &&
    !thread.attachedToThreadId &&
    !thread.parentThreadId
  )
}

// Neither searchOccurrences nor turns/list accepts currentAccountOnly.
// Recheck the indexed thread on each search and jump, including after login changes.
export async function visibleThread(server, s, archived = false) {
  const { data } = await server.call('thread/list', {
    ...historyScope,
    cwd: s.project,
    includedThreadIds: [s.thread],
    limit: 1,
    archived,
  })
  return data.find((t) => inProject(t, s.project) && t.id === s.thread)
}

// The panel index can outlive another client's archive operation. Ask
// only about indexed IDs and never infer archival from a missing thread.
export async function archivedThreads(options, rows) {
  const projects = new Map(rows.map((s) => [s.thread, s.project]))
  const ids = [...projects.keys()]
  const archived = new Set()
  const server = openServer(options)
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const includedThreadIds = ids.slice(i, i + 100)
      const { data } = await server.call(
        'thread/list',
        {
          ...historyScope,
          archived: true,
          modelProviders: [],
          includedThreadIds,
          limit: includedThreadIds.length,
        },
        3000,
      )
      for (const row of data)
        if (projects.has(row.id) && inProject(row, projects.get(row.id)))
          archived.add(row.id)
    }
    return archived
  } finally {
    await server.close()
  }
}

export async function readDiagnostics(options, session, cursor, readUsage) {
  cursor = pageCursor(cursor)
  const server = openServer({ ...options, experimentalApi: true })
  try {
    if (
      session.project !== options.cwd ||
      !(await visibleThread(server, session))
    )
      throw Error('无法读取当前账号的会话')
    const result = await server.call('thread/turns/list', {
      threadId: session.thread,
      cursor,
      limit: 20,
      itemsView: 'full',
      deferImages: true,
      sortDirection: 'desc',
    })
    const turns = diagnosticRows(result.data, session.diagnostics)
    for (const turn of turns) {
      const counts = readUsage?.(session.project, session.thread, turn.turnId)
      if (counts) Object.assign(turn, counts)
    }
    return {
      turns,
      nextCursor: pageCursor(result.nextCursor) || null,
    }
  } catch {
    throw Error('无法加载效率诊断，请确认当前项目和登录账号。')
  } finally {
    await server.close()
  }
}

// CLI names survive archiving. Only archive views requesting automatic
// titles need the first line of preview metadata. Never open a saved turn.
export function archiveTitle(thread, autoTitles) {
  const name = typeof thread.name === 'string' && thread.name.trim()
  if (name) return name.slice(0, 80).replace(/[\uD800-\uDBFF]$/, '')
  if (autoTitles && typeof thread.preview === 'string') {
    const prompt = originalTask(thread.preview) || thread.preview
    const title = prompt
      .trimStart()
      .slice(0, 36)
      .split(/[\r\n\u2028\u2029]/, 1)[0]
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd()
    if (title) return title
  }
  return '未命名会话 · ' + thread.id.slice(-6)
}

export async function cliHistory(
  options,
  sessions,
  { cursor, archived = false, autoTitles = false } = {},
) {
  cursor = pageCursor(cursor)
  const server = openServer(options)
  try {
    const result = await server.call('thread/list', {
      ...historyScope,
      cwd: options.cwd,
      limit: 50,
      cursor,
      archived,
    })
    const seen = new Set([...sessions.values()].map((s) => s.thread))
    const threads = result.data
      .filter((t) => inProject(t, options.cwd) && (archived || !seen.has(t.id)))
      .map((t) => ({
        id: t.id,
        archived,
        title: archived
          ? archiveTitle(t, autoTitles)
          : (t.name || t.preview || 'Codex 会话').slice(0, 80),
        updatedAt: t.updatedAt * 1000,
      }))
    return { threads, nextCursor: result.nextCursor || null }
  } catch {
    throw Error('无法读取本机历史，请刷新后重试。')
  } finally {
    await server.close()
  }
}

// A branch keeps its original turn ID, not a transient page cursor. Find
// the boundary from metadata so a long thread need not load old tool output.
export async function cursorForTurn(server, threadId, turnId) {
  const list = (cursor, limit) =>
    server.call('thread/turns/list', {
      threadId,
      cursor,
      limit,
      itemsView: 'notLoaded',
      sortDirection: 'desc',
    })
  let cursor
  for (let page = 0; page < 100; page++) {
    const result = await list(cursor, 100)
    const index = result.data.findIndex((turn) => turn.id === turnId)
    if (index === 0) return cursor
    if (index > 0) {
      const before = await list(cursor, index)
      if (before.nextCursor) return before.nextCursor
      break
    }
    if (!result.nextCursor || result.nextCursor === cursor) break
    cursor = result.nextCursor
  }
  throw Error('未找到对应轮次')
}

async function readPage(options, s, { cursor, turnId, readUsage }) {
  if (!turnId && cursor?.startsWith('evicted-') && cursor !== s.nextCursor)
    throw Error('历史分页已变化，请重新加载会话。')
  const boundary = !turnId && cursor && cursor === s.nextCursor && s.evictedTurn
  if (s.project !== options.cwd) throw Error('会话与当前项目不匹配')
  const server = openServer({ ...options, experimentalApi: true })
  try {
    // thread/read also accepts archived IDs. Only page through a currently
    // visible thread, even when the local index predates an external archive.
    const thread = await visibleThread(server, s)
    if (thread?.id !== s.thread || thread.cwd !== s.project)
      throw Error('会话与当前项目不匹配')
    if (turnId && !cursor)
      cursor = await cursorForTurn(server, s.thread, turnId)
    if (boundary) cursor = await cursorForTurn(server, s.thread, boundary)
    let limit = turnId ? 1 : 30
    for (;;) {
      const result = await server.call('thread/turns/list', {
        threadId: s.thread,
        cursor,
        limit,
        itemsView: 'full',
        deferImages: true,
        sortDirection: 'desc',
      })
      if (turnId && (result.data.length !== 1 || result.data[0].id !== turnId))
        throw Error('目标轮次已变化，请重新搜索。')
      if (boundary && result.data[0]?.id !== boundary)
        throw Error('历史分页已变化，请重新加载会话。')
      const snapshot = { project: s.project, messages: [], commandCount: 0 }
      for (const turn of result.data.slice().reverse()) {
        const record = turnRecorder(snapshot, true)
        for (const item of turn.items || []) {
          if (item.type === 'collabAgentToolCall') {
            const find = (id) => snapshot.agents?.find((a) => a.id === id)
            for (const row of agentSummaries(s.thread, item, find))
              rememberAgent(snapshot, row)
          }
          record('item/completed', { item, turnId: turn.id })
        }
        if (turn.error?.message)
          put(snapshot, { kind: '错误', text: turn.error.message })
        // A single turn may have evicted the beginning of this bounded page.
        // Tag the remaining items rather than relying on the old array length.
        const prefix = 'turn-' + snapshot.commandCount + '-'
        for (const message of snapshot.messages)
          if (message.key?.startsWith(prefix)) message.turnId = turn.id
      }
      // If the message cap discarded entire turns, obtain a real cursor at
      // a shorter boundary so those turns remain reachable on the next page.
      if (snapshot.older && limit > 1 && result.data.length > 1) {
        limit = Math.max(1, Math.floor(Math.min(limit, result.data.length) / 2))
        continue
      }
      if (readUsage) {
        const saved = new Map(s.diagnostics?.map((d) => [d.turnId, d]))
        for (const turn of result.data) {
          const timing = saved.get(turn.id)
          attachTurnUsage(
            snapshot.messages,
            turn.id,
            { ...timing, durationMs: turn.durationMs ?? timing?.durationMs },
            readUsage(s.project, s.thread, turn.id),
          )
        }
      }
      return {
        thread,
        last: result.data[0],
        messages: snapshot.messages,
        agents: snapshot.agents || [],
        commandCount: snapshot.commandCount,
        older: !!result.nextCursor || !!snapshot.older,
        nextCursor: result.nextCursor || null,
      }
    }
  } catch (error) {
    if (turnId) throw Error('无法定位原轮次，请确认当前项目和账号后重新搜索。')
    throw error
  } finally {
    await server.close()
  }
}

export async function restore(options, s, readUsage) {
  const { thread, last, ...page } = await readPage(options, s, { readUsage })
  Object.assign(s, page)
  s.model ||= thread.model || ''
  s.effort ||= thread.reasoningEffort || ''
  if (last)
    s.status = { completed: 'done', failed: 'failed' }[last.status] || 'stopped'
}

// Older pages must not change the live transcript, command counter or SSE offsets.
export async function olderTurns(options, s, cursor, { turnId, readUsage } = {}) {
  if (!pageCursor(cursor) && !turnId) throw Error('没有更早的分页记录')
  if (
    turnId != null &&
    (typeof turnId !== 'string' || !turnId || turnId.length > 256)
  )
    throw Error('无效的目标轮次')
  const { messages, nextCursor, older } = await readPage(options, s, {
    cursor, turnId, readUsage,
  })
  const prefix = 'history-' + randomUUID() + '-'
  for (const message of messages) {
    if (message.key) message.key = prefix + message.key
    if (message.commandId) message.commandId = prefix + message.commandId
    if (message.files) {
      s.olderFiles ||= []
      for (const { id, path, sandbox } of message.files)
        s.olderFiles.push({ id, path, sandbox })
      if (s.olderFiles.length > 256) s.olderFiles.splice(0, s.olderFiles.length - 256)
    }
    if (message.imageRefs) {
      s.olderImages ||= []
      s.olderImages.push({
        turnId: message.turnId,
        imageRefs: message.imageRefs,
      })
      if (s.olderImages.length > 200) s.olderImages.shift()
    }
  }
  return { messages, nextCursor, older }
}

export async function historyImage(
  options,
  s,
  { turnId, itemId, index },
  signal,
) {
  const ref = [...(s.messages || []), ...(s.olderImages || [])]
    .find(
      (m) =>
        m.turnId === turnId && m.imageRefs?.some((r) => r.itemId === itemId),
    )
    ?.imageRefs.find((r) => r.itemId === itemId && r.index === index)
  if (
    !ref ||
    !s.thread ||
    !turnId ||
    s.project !== options.cwd ||
    signal?.aborted
  )
    throw Error('未找到这张历史图片。')
  const server = openServer({ ...options, experimentalApi: true })
  const stop = () => server.close()
  signal?.addEventListener('abort', stop, { once: true })
  try {
    if (!(await visibleThread(server, s)) || signal?.aborted) throw Error()
    const data = await server.call('thread/images/read', {
      threadId: s.thread,
      turnId,
      itemId,
      index,
      ...(ref.sourceKey != null && { sourceKey: ref.sourceKey }),
    })
    if (signal?.aborted) throw Error()
    let url = ref.generated ? undefined : data.url
    if (ref.generated && typeof data.result === 'string') {
      const bytes = Buffer.from(data.result.slice(0, 16), 'base64')
      const mime =
        bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpeg' : 'webp'
      url = 'data:image/' + mime + ';base64,' + data.result
    }
    validateInput({ prompt: '', images: [url] }, false)
    return { url }
  } catch (error) {
    if (
      error.rpcCode === -32601 ||
      /unknown variant .thread\/images\/read|method not found/i.test(
        error.message,
      )
    )
      throw Error('当前 CLI 不支持按需读取历史图片，可在设置中检测能力。')
    throw Error('无法读取这张图片，请检查 CLI 版本、登录账号或图片大小。')
  } finally {
    signal?.removeEventListener('abort', stop)
    await server.close()
  }
}
