import { openServer } from './app-server.js'

// Limit the account data returned to the browser to quota windows. Providers
// without ChatGPT rate limits simply return no windows.
export async function readLimits(options) {
  const server = openServer(options)
  try {
    const { rateLimits, rateLimitsByLimitId } = await server.call(
      'account/rateLimits/read',
      {},
      8000,
    )
    const snapshot = rateLimitsByLimitId?.codex ?? rateLimits
    return [snapshot?.primary, snapshot?.secondary]
      .filter(
        (w) =>
          Number.isFinite(w?.usedPercent) &&
          w.usedPercent >= 0 &&
          w.usedPercent <= 100,
      )
      .map(({ usedPercent, resetsAt, windowDurationMins }) => ({
        usedPercent,
        resetsAt: Number.isSafeInteger(resetsAt) ? resetsAt : null,
        minutes: Number.isSafeInteger(windowDurationMins)
          ? windowDurationMins
          : null,
      }))
  } catch {
    return []
  } finally {
    await server.close()
  }
}

export function validateGoalBudget(value) {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw Error('目标预算须为正整数，请按 token 数量填写。')
}

export async function changeThreadSetting(options, s, action, value, job) {
  const threadId = s.thread
  const server = job || openServer({ ...options, experimentalApi: true })
  try {
    const memory = action === 'memories'
    if (memory && !['enabled', 'disabled'].includes(value))
      throw Error('请使用 /memories on 或 /memories off')
    const changingBudget =
      !memory &&
      value &&
      typeof value === 'object' &&
      Object.hasOwn(value, 'tokenBudget')
    if (changingBudget && value.tokenBudget !== null)
      validateGoalBudget(value.tokenBudget)
    if (
      !memory &&
      !changingBudget &&
      !['get', 'pause', 'clear'].includes(value)
    )
      throw Error('无效的目标操作')
    if (!job) {
      const { thread } = await server.call('thread/read', {
        threadId,
        includeTurns: false,
      })
      if (thread?.id !== threadId || thread.cwd !== s.project)
        throw Error('会话与项目不匹配')
    }
    if (memory) {
      await server.call('thread/memoryMode/set', { threadId, mode: value })
      s.memoryMode = value
    } else if (changingBudget) {
      const { goal } = await server.call('thread/goal/get', { threadId })
      if (!goal || goal.threadId !== threadId) throw Error('本会话暂无目标。')
      if (goal.status === 'active' && !job)
        throw Error('请先暂停未由当前面板运行的目标。')
      if (goal.status === 'complete') throw Error('此目标已完成。')
      // Omitting status and objective keeps a paused goal paused and preserves usage.
      const result = await server.call('thread/goal/set', {
        threadId,
        tokenBudget: value.tokenBudget,
        origin: 'user',
      })
      if (
        result.goal?.threadId !== threadId ||
        result.goal.tokenBudget !== value.tokenBudget
      )
        throw Error('CLI 未确认预算，请用 /goal 核对。')
      s.goal = result.goal
    } else if (value === 'clear') {
      await server.call('thread/goal/clear', { threadId, origin: 'user' })
      s.goal = null
    } else {
      const result =
        value === 'pause'
          ? await server.call('thread/goal/set', {
              threadId,
              status: 'paused',
              origin: 'user',
            })
          : await server.call('thread/goal/get', { threadId })
      s.goal = result.goal ?? null
    }
  } finally {
    if (!job) await server.close()
  }
}
