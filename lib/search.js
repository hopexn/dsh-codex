import { randomUUID } from 'node:crypto'
import { openServer } from './app-server.js'
import {
  historyScope,
  inProject,
  pageCursor,
  visibleThread,
} from './history.js'

// Project cursors can contain the ID of an off-project thread at a page
// boundary. Keep raw cursors on this host, bounded per service instance.
const pagination = new WeakMap()
function searchPage(sessions, scope, token) {
  let pages = pagination.get(sessions)
  if (!pages) {
    pages = new Map()
    pagination.set(sessions, pages)
  }
  const page = pages.get(token)
  if (token && (page?.scope !== scope || page.expires < Date.now()))
    throw Error('搜索结果已过期，请重新搜索。')
  return {
    cursor: page?.cursor,
    result({ hits, nextCursor }) {
      if (!nextCursor) return { hits, nextCursor: null }
      const next = randomUUID()
      pages.set(next, {
        scope,
        cursor: nextCursor,
        expires: Date.now() + 600000,
      })
      while (pages.size > 200) pages.delete(pages.keys().next().value)
      return { hits, nextCursor: next }
    },
  }
}

// Codex returns offsets in UTF-16 units, the same units used by String.slice.
// Never spread an RPC object into a search result: threads include local paths.
function hitFor(thread, session, occurrence) {
  const { turnId, itemId, turnCursor, snippet, snippetMatchRange } = occurrence
  const { start, end } = snippetMatchRange || {}
  if (
    typeof turnId !== 'string' ||
    !turnId ||
    turnId.length > 256 ||
    typeof itemId !== 'string' ||
    !itemId ||
    itemId.length > 256 ||
    !pageCursor(turnCursor) ||
    typeof snippet !== 'string' ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= end ||
    end > snippet.length ||
    end - start > 512
  )
    throw Error('无效的搜索结果')
  let from = Math.max(0, start - 120)
  let to = Math.min(snippet.length, end + 120)
  if (from && /[\uDC00-\uDFFF]/.test(snippet[from])) from--
  if (to < snippet.length && /[\uDC00-\uDFFF]/.test(snippet[to])) to++
  return {
    id: session?.id || null,
    project: thread.cwd,
    threadId: thread.id,
    title: (
      session?.title ||
      thread.name ||
      thread.preview ||
      'Codex 会话'
    ).slice(0, 80),
    updatedAt: Number.isFinite(thread.updatedAt) ? thread.updatedAt * 1000 : 0,
    turnId,
    itemId,
    turnCursor,
    snippet: snippet.slice(from, to),
    start: start - from,
    end: end - from,
  }
}

async function searchProjects(server, projects, sessions, searchTerm, cursor) {
  const known = new Map(
    [...sessions.values()]
      .filter((s) => projects.has(s.project) && s.thread)
      .map((s) => [s.thread, s]),
  )
  const seen = new Set()
  // thread/search has no cwd filter. Skip off-project and title-only pages
  // without opening those threads in DSH. Bound work for very large histories.
  for (let page = 1; ; page++) {
    const result = await server.call('thread/search', {
      ...historyScope,
      searchTerm,
      archived: false,
      sortKey: 'updated_at',
      sortDirection: 'desc',
      limit: 20,
      cursor,
    })
    const threads = []
    for (const { thread } of result.data) {
      if (
        !projects.has(thread?.cwd) ||
        !inProject(thread, thread.cwd) ||
        seen.has(thread.id)
      )
        continue
      seen.add(thread.id)
      threads.push(thread)
    }
    // Only occurrences have an inclusive turn cursor and a verified message
    // match. Project results show one such match per conversation.
    const rows = await Promise.all(
      threads.map(async (thread) => {
        const { data } = await server.call('thread/searchOccurrences', {
          threadId: thread.id,
          searchTerm,
          limit: 1,
        })
        const session = known.get(thread.id)
        if (data.length)
          return hitFor(
            thread,
            session?.project === thread.cwd ? session : null,
            data[0],
          )
      }),
    )
    const hits = rows.filter(Boolean)
    cursor = pageCursor(result.nextCursor)
    if (hits.length || !cursor || page === 5)
      return { hits, nextCursor: cursor || null }
  }
}

export async function searchHistory(
  options,
  sessions,
  { query, id, cursor, signal, allProjects } = {},
) {
  if (signal?.aborted) throw Error('已取消搜索。')
  const searchTerm = typeof query === 'string' ? query.trim() : ''
  if (!searchTerm || searchTerm.length > 256 || searchTerm.includes('\0'))
    throw Error('请输入 1 至 256 个字符的搜索内容。')
  const s = sessions.get(id)
  if (id != null && (allProjects || !s?.thread || s.project !== options.cwd))
    throw Error('当前项目中找不到该会话。')
  const page = searchPage(
    sessions,
    JSON.stringify([
      allProjects ? [...allProjects].sort() : options.cwd,
      s?.thread,
      searchTerm,
    ]),
    pageCursor(cursor),
  )
  const server = openServer({ ...options, experimentalApi: true })
  signal?.addEventListener('abort', server.close, { once: true })
  try {
    if (!s)
      return page.result(
        await searchProjects(
          server,
          new Set(allProjects || [options.cwd]),
          sessions,
          searchTerm,
          page.cursor,
        ),
      )
    const thread = await visibleThread(server, s)
    if (!thread) return { hits: [], nextCursor: null }
    const result = await server.call('thread/searchOccurrences', {
      threadId: thread.id,
      searchTerm,
      cursor: page.cursor,
      limit: 30,
    })
    return page.result({
      hits: result.data.map((item) => hitFor(thread, s, item)),
      nextCursor: pageCursor(result.nextCursor) || null,
    })
  } catch {
    if (signal?.aborted) throw Error('已取消搜索。')
    throw Error('无法搜索正文，请确认 Codex CLI 支持会话搜索，或升级后重试。')
  } finally {
    signal?.removeEventListener('abort', server.close)
    await server.close()
  }
}
