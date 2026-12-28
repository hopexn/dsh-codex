import { createHash } from 'node:crypto'
import { rememberChange } from './execution-diff.js'

const signature = (list) =>
  createHash('sha256').update(JSON.stringify(list)).digest('hex')
export const directPrefix = '请直接执行以下用户任务：\n'
export const checkSignature = (commands) =>
  commands?.length ? signature(commands) : undefined

export function reportText(blocks) {
  if (!Array.isArray(blocks) || blocks.some((b) => b.type === 'tool-call'))
    return ''
  return blocks
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim()
    .slice(-12000)
}

// A cold DSH observation may include synthetic turn closers. Read only the
// stored prefix. A recovery can never enqueue a new DSH prompt.
export async function readReceipt(host, s, signal) {
  const row = s.handoff
  let cut
  try {
    const agent = host.get('agents')?.get(row.sessionId)
    const query = host.get('sessionQuery')
    if (query?.observeSession) {
      cut = await query.observeSession(row.sessionId, {
        projectionMode: 'none',
        signal,
      })
    }
    const source = cut?.data || agent?.session
    const header = cut?.header || source?.header
    if (
      !row.requestId ||
      header?.id !== row.sessionId ||
      header.cwd !== s.project ||
      !source?.readEvents ||
      signal?.aborted
    )
      throw Error()
    const end = cut ? (cut.persistedEventCount ?? cut.cursor + 1) : source.seq
    // One delegated session is local to one task. Bound work on large logs.
    const from = Math.max(
      cut?.inheritedEventCount ?? source.inheritedEventCount ?? 0,
      end - 12000,
    )
    const result = { recovered: true }
    let turn, matchedTurn, finished, report
    for (let start = from; start < end; start += 256) {
      if (signal?.aborted) throw Error()
      const events = await source.readEvents(start, Math.min(end, start + 256))
      for (const event of events) {
        const { type, data } = event
        if (type === 'turn/start') {
          if (matchedTurn !== undefined) throw Error()
          turn = data.turn
        } else if (
          type === 'user/message' &&
          ['user', 'retry'].includes(data.source?.kind)
        ) {
          if (matchedTurn !== undefined) throw Error()
          if (
            row.direct &&
            !row.file &&
            data.source.rpcId === row.initialRequestId
          ) {
            const text = data.content?.find((b) => b.type === 'text')?.text
            if (!text?.startsWith(directPrefix) || !row.taskLength)
              throw Error()
            result.task = text.slice(
              directPrefix.length,
              directPrefix.length + row.taskLength,
            )
            if (result.task.length !== row.taskLength) throw Error()
            result.imageCount = data.content.filter(
              (b) => b.type === 'image',
            ).length
          }
          if (data.source.rpcId === row.requestId && Number.isSafeInteger(turn))
            matchedTurn = turn
        } else if (
          type === 'workspace/changes' &&
          matchedTurn !== undefined &&
          data.turn === matchedTurn &&
          agent &&
          host.get('workspaceChanges')?.diff
        ) {
          rememberChange(result, event)
        } else if (
          matchedTurn !== undefined &&
          type === 'assistant/message' &&
          !finished
        ) {
          report = reportText(data.message.content)
        } else if (type === 'turn/end') {
          if (matchedTurn !== undefined) {
            if (data.turn !== turn || data.reason?.kind !== 'completed')
              throw Error()
            finished = true
          }
          turn = undefined
        }
      }
    }
    if (
      matchedTurn === undefined ||
      !finished ||
      !report ||
      (row.direct && !row.file && !result.task) ||
      signal?.aborted ||
      agent !== host.get('agents')?.get(row.sessionId) ||
      (agent &&
        (agent.id !== row.sessionId ||
          agent.session.header.cwd !== s.project ||
          agent.status !== 'idle' ||
          agent.session.seq !== end ||
          agent.inbox?.nextTurn?.length ||
          agent.inbox?.nextStep?.length ||
          host.get('subagents')?.capacityOf(agent)?.running !== 0))
    )
      throw Error()
    return {
      ...result,
      report,
      blocked: report.split('\n').at(-1)?.trim() === '[BLOCKED]',
    }
  } catch {
    throw Error('无法确认同一 DSH 任务已完整结束，请打开执行详情核对。')
  } finally {
    cut?.[Symbol.dispose]?.()
  }
}
