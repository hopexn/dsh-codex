import { openServer } from './app-server.js'
import { pageCursor, visibleThread } from './history.js'

// Read saved turns directly. The interactive transcript intentionally trims
// long messages and may discard the beginning of a particularly large turn.
async function reader(options, session, signal) {
  if (session.project !== options.cwd || !session.thread || signal?.aborted)
    throw Error('会话不可用。')
  // deferImages prevents loading embedded pictures into text-only views.
  const server = openServer({ ...options, experimentalApi: true })
  const close = () => {
    signal?.removeEventListener('abort', close)
    return server.close()
  }
  signal?.addEventListener('abort', close, { once: true })
  try {
    const thread = await visibleThread(server, session)
    if (!thread) throw Error()
    return {
      close,
      async page(cursor, sortDirection) {
        const result = await server.call('thread/turns/list', {
          threadId: thread.id,
          itemsView: 'full',
          deferImages: true,
          cursor: pageCursor(cursor),
          sortDirection,
          limit: 10,
        })
        if (!Array.isArray(result.data)) throw Error()
        return result
      },
    }
  } catch {
    await close()
    throw Error('无法读取会话，请确认当前账号、项目和 CLI 版本。')
  }
}

function body(item) {
  if (item.type === 'userMessage')
    return (item.content || [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text)
      .join('\n')
  if (
    ['agentMessage', 'plan'].includes(item.type) &&
    typeof item.text === 'string'
  )
    return item.text
  return ''
}

export async function referenceMessages(options, session, { cursor, signal }) {
  const source = await reader(options, session, signal)
  try {
    const { data, nextCursor } = await source.page(cursor, 'desc')
    const messages = []
    for (const turn of data) {
      if (typeof turn.id !== 'string' || !turn.id || !Array.isArray(turn.items))
        continue
      for (const item of turn.items.slice().reverse()) {
        const text = body(item)
        if (text.trim())
          messages.push({
            turnId: turn.id,
            kind:
              item.type === 'userMessage'
                ? '你'
                : item.type === 'plan'
                  ? '计划'
                  : 'Codex',
            text,
            ...(item.truncated && { truncated: true }),
          })
      }
    }
    return { messages, nextCursor: pageCursor(nextCursor) || null }
  } catch {
    throw Error('未能读取历史消息，请重新选择会话。')
  } finally {
    await source.close()
  }
}

// Markdown fences grow past any fence already present in the command or patch.
function block(text, language = '') {
  let n = 3
  for (const match of text.matchAll(/`+/g)) n = Math.max(n, match[0].length + 1)
  const fence = '`'.repeat(n)
  return fence + language + '\n' + text + '\n' + fence
}

const line = (value) => String(value ?? '').replace(/[\r\n]/g, ' ')

// Use only the fields exposed by the conversation UI. In particular, raw tool
// payloads, reasoning, embedded images and internal prompts are not transcripts.
function formatItem(item) {
  const status = line(item.status || '未知')
  switch (item.type) {
    case 'userMessage': {
      const parts = (item.content || []).map((part) => {
        if (part.type === 'text') return part.text || ''
        if (part.type === 'image' || part.type === 'localImage')
          return '【图片未嵌入】'
        if (part.type === 'audio' || part.type === 'localAudio')
          return '【音频未嵌入】'
        if (part.type === 'mention' || part.type === 'skill')
          return '【引用 · ' + line(part.name) + '】'
        return '【未导出的附件】'
      })
      return '### 你\n\n' + (parts.join('\n') || '【消息正文缺失】')
    }
    case 'plan':
    case 'agentMessage':
      return (
        (item.type === 'plan' ? '### 计划' : '### Codex') +
        '\n\n' +
        (body(item) || '【消息正文缺失】')
      )
    case 'commandExecution': {
      const code = Number.isInteger(item.exitCode)
        ? '退出码 ' + item.exitCode
        : status
      const output = item.aggregatedOutput
      return [
        '### 命令 · ' + code,
        item.command ? block(item.command, 'sh') : '【命令缺失】',
        output == null
          ? '【CLI 未记录命令输出】'
          : output
            ? block(output)
            : '（无输出）',
      ].join('\n\n')
    }
    case 'fileChange':
      return (
        '### 文件变更 · ' +
        status +
        '\n\n' +
        ((item.changes || [])
          .map((change) => {
            const dest = change.kind?.movePath
            return (
              line(change.path) +
              (dest ? ' → ' + line(dest) : '') +
              '\n\n' +
              (change.diff ? block(change.diff, 'diff') : '【补丁缺失】')
            )
          })
          .join('\n\n') || '【变更详情缺失】')
      )
    case 'mcpToolCall':
    case 'dynamicToolCall':
    case 'collabAgentToolCall':
    case 'functionCallOutput':
      return (
        '### 工具 · ' +
        [item.server, item.tool || item.name, status]
          .filter(Boolean)
          .map(line)
          .join(' · ') +
        '\n\n（已省略参数和原始返回值）'
      )
    case 'webSearch':
      return '### 搜索\n\n' + (line(item.query) || '【关键词未记录】')
    case 'contextCompaction':
      return '> 上下文已压缩。导出仅包含 CLI 保留的历史。'
    case 'imageGeneration':
    case 'imageView':
      return '> 图片操作 · 未嵌入图片。'
    case 'reasoning':
    case 'hookPrompt':
      return ''
    default:
      return '> 有一条不支持的活动记录，已省略。'
  }
}

function turnText(turn, number) {
  const state = {
    completed: '已完成',
    failed: '失败',
    interrupted: '已中断',
    inProgress: '运行中，内容可能不完整',
  }
  const parts = [
    '## 第 ' +
      number +
      ' 轮 · ' +
      (state[turn.status] || '状态未知') +
      '\n\n轮次 ID · ' +
      (line(turn.id) || '未记录'),
  ]
  if (turn.truncated || (turn.itemsView && turn.itemsView !== 'full'))
    parts.push('> 此轮仅有部分记录。')
  if (!turn.items?.length) parts.push('> 此轮未返回消息。')
  for (const item of turn.items || []) {
    const text = formatItem(item)
    if (text) parts.push(text)
    if (item.truncated || item.outputTruncated || item.outputDeferred)
      parts.push('> CLI 已截断或省略上述部分内容。')
  }
  if (turn.error?.message)
    parts.push('### 错误\n\n' + block(turn.error.message))
  return parts.join('\n\n') + '\n\n'
}

// One page per pull bounds host memory independently of total history size.
// The footer lets a browser distinguish a partial read from a complete export.
export async function exportFull(options, session, { signal, allowed }) {
  const source = await reader(options, session, signal)
  const encoder = new TextEncoder()
  const seen = new Set()
  const cursors = new Set()
  let cursor,
    revision,
    ended = false
  function close() {
    ended = true
    return source.close()
  }
  const stream = new ReadableStream({
    async pull(controller) {
      const write = (text) => controller.enqueue(encoder.encode(text))
      try {
        const page = await source.page(cursor, 'asc')
        if (ended) return
        if (signal?.aborted || !allowed()) throw Error()
        if (!cursor) {
          write(
            '# ' +
              line(session.title || 'Codex 会话') +
              '\n\n> 包含 CLI 已保存的对话、计划、命令输出和补丁。' +
              'CLI 可能已截断部分输出。未包含内部推理、工具原始参数、MCP 返回值或附件本体。分享前请检查敏感信息。\n\n',
          )
          revision = page.itemsRevision
        } else if (revision && revision !== page.itemsRevision) throw Error()
        for (const turn of page.data) {
          if (!turn.id || seen.has(turn.id)) throw Error()
          seen.add(turn.id)
          write(turnText(turn, seen.size))
        }
        cursor = pageCursor(page.nextCursor)
        if (cursor) {
          if (cursors.has(cursor) || !page.data.length) throw Error()
          cursors.add(cursor)
          return
        }
        if (!seen.size) throw Error()
        write('---\n\n已导出 ' + seen.size + ' 轮本机历史。\n')
      } catch {
        if (ended) return
        write(
          '\n\n> **导出不完整** · 历史缺失、已变化或读取中断。请核对账号和项目后重试。\n',
        )
      }
      controller.close()
      await close()
    },
    cancel: close,
  })
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': 'attachment; filename="codex-full.md"',
      'Cache-Control': 'no-store',
    },
  })
}
