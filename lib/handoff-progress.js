// Snapshot per-task DSH rates (per million tokens) with the budget. Never
// assume that a model name implies a particular provider or price.
export function spending(value = {}) {
  const { budget = 0, inputRate = 0, outputRate = 0 } = value ?? {}
  if (
    !Number.isSafeInteger(budget) ||
    budget < 0 ||
    budget > 1e9 ||
    [inputRate, outputRate].some((n) => !Number.isFinite(n) || n < 0 || n > 1e6)
  )
    throw Error('请检查 DSH 预算和单价')
  return { budget, inputRate, outputRate }
}

// Native projections already replace duplicate samples and account for cache
// and retries. Keep the last snapshot of each child after DSH unloads it.
export function measure(host, row, session, member) {
  const usage = host
    ?.get?.('sessionProjections')
    ?.getProjections?.(session, ['tokenUsage'])?.values?.tokenUsage
  if (!usage) return
  const {
    uncachedInputTokens,
    cacheReadTokens = 0,
    cacheWriteTokens = 0,
    outputTokens,
  } = usage
  const buckets = [
    uncachedInputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
  ]
  if (!buckets.every((n) => Number.isSafeInteger(n) && n >= 0)) return
  member.tokens = {
    input: uncachedInputTokens + cacheReadTokens + cacheWriteTokens,
    output: outputTokens,
  }
  member.meterCounts = {
    ...member.tokens,
    total: member.tokens.input + outputTokens,
    cached: cacheReadTokens,
    write: cacheWriteTokens,
  }
  let input = 0,
    output = 0
  for (const item of [row, ...(row.catalog || [])]) {
    input += item.tokens?.input || 0
    output += item.tokens?.output || 0
  }
  const { budget, inputRate, outputRate } = row.spending
  row.usage = {
    input,
    output,
    total: input + output,
    ...(inputRate || outputRate
      ? { estimate: (input * inputRate + output * outputRate) / 1e6 }
      : {}),
  }
  if (budget && input + output >= budget) row.exhausted = true
  return true
}
