import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

// The real DSH registry admits a job before calling its synchronous starter.
// Each job belongs to one DSH session, independently of its Codex session.
export function registry(modern = false) {
  const records = new Map()
  function owned(id, agent) {
    const entry = records.get(id)
    if (
      !entry ||
      (modern
        ? entry.snapshot.owner !== agent
        : entry.snapshot.ownerSession !== agent?.id)
    )
      throw Error('unknown job')
    return entry
  }
  return {
    records,
    ...(modern && {
      readAt() {
        assert.fail('No raw output reads')
      },
    }),
    start({ kind, owner, label, run }) {
      assert.equal(kind, 'codex')
      assert.ok((modern ? typeof owner === 'string' : owner.id) && label)
      const id = kind + '-' + (records.size + 1)
      const snapshot = {
        id,
        kind,
        label,
        ...(modern ? { owner } : { ownerSession: owner.id }),
        status: 'running',
      }
      const hooks = run(
        modern
          ? {
              updateProgress(line) {
                snapshot.progress = line
              },
            }
          : undefined,
      )
      const entry = { snapshot, cancel: hooks.cancel }
      entry.done = hooks.done.then((outcome) => {
        snapshot.status = outcome.status
        entry.output = modern ? outcome.result : outcome.output
      })
      records.set(id, entry)
      return id
    },
    get(id, agent) {
      return { ...owned(id, agent).snapshot }
    },
    async wait(id, ms, agent, signal) {
      const entry = owned(id, agent)
      assert.ok(ms > 0 && ms <= 30000)
      await Promise.race([
        entry.done,
        delay(ms, undefined, { signal, ref: false }),
      ])
      return { ...entry.snapshot }
    },
    read(id, agent) {
      const entry = owned(id, agent)
      if (modern) {
        const result = entry.output
        delete entry.output
        return { job: { ...entry.snapshot }, chunks: [], result }
      }
      return { snapshot: { ...entry.snapshot }, text: entry.output || '' }
    },
    kill(id, agent) {
      const entry = owned(id, agent)
      if (!['running', 'stopping'].includes(entry.snapshot.status))
        return 'already-finished'
      entry.cancel()
      entry.snapshot.status = 'stopping'
      return 'requested'
    },
  }
}
