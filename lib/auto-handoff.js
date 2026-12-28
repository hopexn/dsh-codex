import { spending } from './handoff-progress.js'
import { accessMode } from './access.js'
import { checkCommands } from './checks.js'

// Automation is a capability of one explicitly opted-in plan turn. It is
// deliberately absent from the on-disk index and from resumed CLI history.
export function autoOptions(value, model) {
  if (value === undefined) return
  if (
    !model ||
    value?.model !== model ||
    !Number.isInteger(value.limit) ||
    value.limit < 0 ||
    value.limit > 10
  )
    throw Error('自动接力设置或 DSH 模型已变化，请刷新后重试')
  return {
    model,
    limit: value.limit,
    retries: 0,
    phase: 'planning',
    spending: spending(value.spending),
    checks: checkCommands(value.checks),
  }
}

export const automatic = (s) =>
  ['planning', 'starting', 'executing', 'waiting', 'reviewing'].includes(
    s?.auto?.phase,
  )

export function automate({ valid, start, verify, available, notify }) {
  const waiting = new Map()
  function finish(s, phase, reason) {
    if (!automatic(s)) return
    waiting.delete(s)
    Object.assign(s.auto, { phase, reason })
    notify(s)
  }
  const pause = (s, reason = 'interrupted') => finish(s, 'paused', reason)
  function check(s, a) {
    return (
      a === s.auto &&
      automatic(s) &&
      s.thread === a.thread &&
      !!accessMode(s.write) &&
      !s.queue?.length &&
      valid(s)
    )
  }
  async function execute(s, retry, images) {
    const a = s.auto
    try {
      if (!check(s, a)) return pause(s)
      a.phase = 'starting'
      if (retry) a.retries++
      notify(s)
      await start(
        s,
        {
          action: retry ? 'handoffRetry' : 'handoffStart',
          model: a.model,
          spending: a.spending,
          checks: a.checks,
          turnId: a.turnId,
        },
        () => check(s, a),
        a.directReview,
        images,
      )
      if (s.auto !== a || a.phase !== 'starting') return
      if (a.directReview === false) {
        delete s.auto
        notify(s)
        return
      }
      a.phase = 'executing'
      notify(s)
      advance(s)
    } catch {
      if (s.auto === a) pause(s, 'failed')
    }
  }
  function retryOnce(s) {
    const row = s.handoff
    if (
      s.auto?.phase !== 'limit' ||
      row?.status !== 'changes' ||
      row.recovered ||
      row.write !== s.write ||
      !row.notes ||
      s.auto.turnId !== row.turnId ||
      s.auto.thread !== s.thread ||
      !accessMode(s.write) ||
      s.queue?.length ||
      !valid(s)
    ) {
      throw Error('DSH 任务已变化')
    }
    const next = s.auto.retries + 1
    s.auto = { ...s.auto, phase: 'starting', limit: next }
    return execute(s, true)
  }
  function planned(s, plan, turnId, images) {
    const a = s.auto
    if (a?.phase !== 'planning') return
    if (!plan || !turnId || plan.turnId !== turnId) {
      delete s.auto
      return
    }
    Object.assign(a, { thread: s.thread, turnId })
    void execute(s, false, images)
  }
  function advance(s) {
    const a = s.auto
    const row = s.handoff
    if (
      !automatic(s) ||
      !row ||
      a.turnId !== row.turnId ||
      a.phase === 'planning' ||
      a.phase === 'starting'
    )
      return
    try {
      if (row.exhausted && row.status === 'stopping') return
      if (['stopping', 'stopped', 'detached', 'failed'].includes(row.status))
        return pause(s)
      if (row.status === 'blocked') return pause(s, 'blocked')
      if (a.phase === 'reviewing') {
        if (row.status === 'reviewing') return
        if (row.status === 'passed') return finish(s, 'passed')
        if (row.status !== 'changes') return pause(s, 'inconclusive')
        if (a.retries >= a.limit) return finish(s, 'limit')
        void execute(s, true)
        return
      }
      // A user can continue a DSH chat while a slot is pending. Never
      // silently replace the report that was queued for verification.
      if (a.phase === 'waiting' && waiting.get(s) !== row.id) return pause(s)
      if (row.status !== 'ready') return
      if (!check(s, a)) return pause(s)
      if (!available()) {
        a.phase = 'waiting'
        waiting.set(s, row.id)
        return
      }
      waiting.delete(s)
      a.phase = 'reviewing'
      verify(s)
    } catch {
      pause(s, 'failed')
    }
  }
  function drain() {
    for (const [s, id] of waiting) {
      if (!available()) break
      if (s.handoff?.id !== id) pause(s)
      else advance(s)
    }
  }
  return { planned, advance, pause, drain, retryOnce }
}
