import { createHmac, randomUUID } from 'node:crypto'
import { mkdirSync, closeSync, openSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tokenCounts } from './transcript.js'
import { openServer } from './app-server.js'

const valid = (n) => Number.isSafeInteger(n) && n >= 0
const fields = ['total', 'input', 'output', 'cached', 'write', 'reasoning']
function counts(raw) {
  const c = tokenCounts(raw)
  if (!c) return
  return {
    total: c.totalTokens,
    input: c.inputTokens,
    output: c.outputTokens,
    cached: c.cachedInputTokens,
    write: c.cacheWriteInputTokens,
    reasoning: c.reasoningOutputTokens,
  }
}

export async function accountUsage(options) {
  const server = openServer({ ...options, experimentalApi: true })
  try {
    const { dailyUsageBuckets, summary } = await server.call(
      'account/usage/read',
      {},
      10000,
    )
    const daily = (dailyUsageBuckets || [])
      .filter((b) => /^\d{4}-\d\d-\d\d$/.test(b?.startDate) && valid(b.tokens))
      .map((b) => ({ date: b.startDate, total: b.tokens }))
    return {
      daily,
      lifetime: valid(summary?.lifetimeTokens) ? summary.lifetimeTokens : null,
    }
  } catch {
    return { unavailable: true }
  } finally {
    await server.close()
  }
}

// One private ledger per DSH profile, independent of transcript retention.
// Never let a broken meter interrupt generation, review or budget enforcement.
export function usageStore(file, sessions, now = Date.now) {
  let db,
    failed = false,
    insert,
    previous,
    turnSamples,
    salt
  function safe(fn) {
    if (failed) return
    try {
      return fn()
    } catch {
      failed = true
      try {
        db?.close()
      } catch {}
      db = undefined
    }
  }
  function add(s, source, stream, turn, checkpoint, c, meta = {}, at = now()) {
    if (!valid(c?.total) || !c.total) return
    const label = (v) => (typeof v === 'string' ? v.slice(0, 256) : '')
    insert.run(
      stream,
      turn,
      checkpoint,
      at,
      s.project,
      s.id,
      source,
      label(meta.model),
      label(meta.account) || source,
      meta.task || '',
      meta.stage || '',
      ...fields.map((k) => (valid(c[k]) ? c[k] : null)),
    )
  }
  safe(() => {
    let path = ':memory:'
    if (file) {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      path = join(dirname(file), 'usage.sqlite')
      closeSync(openSync(path, 'a', 0o600))
    }
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    db = new DatabaseSync(path)
    db.exec(`PRAGMA busy_timeout=500;
      CREATE TABLE IF NOT EXISTS samples (
        stream TEXT, turn TEXT, checkpoint INTEGER, at INTEGER, project TEXT, chat TEXT,
        source TEXT, model TEXT, account TEXT, task TEXT, stage TEXT,
        total INTEGER,input INTEGER,output INTEGER,cached INTEGER,"write" INTEGER,reasoning INTEGER,
        PRIMARY KEY(stream,turn,checkpoint));
      CREATE INDEX IF NOT EXISTS samples_time ON samples(at);
      CREATE TABLE IF NOT EXISTS attempts (
        attempt TEXT PRIMARY KEY, task TEXT, plan TEXT, chat TEXT, project TEXT,
        at INTEGER, retry INTEGER, status TEXT, verdict TEXT);
      CREATE TABLE IF NOT EXISTS profile (id INTEGER PRIMARY KEY, salt TEXT);`)
    db.prepare('INSERT OR IGNORE INTO profile VALUES (1,?)').run(randomUUID())
    salt = db.prepare('SELECT salt FROM profile WHERE id=1').get().salt
    insert = db.prepare(
      'INSERT OR IGNORE INTO samples VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    )
    previous = db.prepare(
      'SELECT checkpoint FROM samples WHERE stream=? ORDER BY rowid DESC LIMIT 1',
    )
    // Each field must cover every call. A missing cache count is not a zero.
    turnSamples = db.prepare(`
      SELECT
        CASE WHEN count(input)=count(*) THEN sum(input) END AS inputTokens,
        CASE WHEN count(cached)=count(*) THEN sum(cached) END AS cachedInputTokens,
        CASE WHEN count(output)=count(*) THEN sum(output) END AS outputTokens
      FROM samples WHERE stream=? AND turn=? AND project=? AND source='Codex'
      HAVING count(*) > 0`)
    // Only seed once. Old totals may contain inherited or imported context,
    // and have no reliable day, so keep them outside dated statistics.
    if (!db.prepare('PRAGMA user_version').get().user_version) {
      db.exec('BEGIN IMMEDIATE')
      for (const s of sessions.values()) {
        if (s.thread && !s.parentThread && s.usage?.total)
          add(
            s,
            'Codex',
            'cx:' + s.thread,
            '',
            s.usage.total.totalTokens,
            counts(s.usage.total),
            { account: '—' },
            0,
          )
        for (const r of [...(s.handoffCards || []), s.handoff]) {
          if (r?.usage)
            add(
              s,
              'DSH',
              'old:' + r.sessionId,
              '',
              r.usage.total,
              r.usage,
              { model: r.model, task: r.sessionId },
              0,
            )
        }
      }
      db.exec('PRAGMA user_version=1; COMMIT')
    }
  })
  // Only a profile-local pseudonym leaves the server. Never persist email,
  // API credentials or the provider URL path.
  const alias = (value) =>
    salt && typeof value === 'string' && value
      ? ' · ' +
        createHmac('sha256', salt).update(value).digest('hex').slice(0, 8)
      : ''
  return {
    observer(s, provider, stage, task) {
      let account = provider
        ? 'API · ' + new URL(provider.baseUrl).host + alias(provider.apiKey)
        : 'CLI'
      let model = s.model
      const turn = randomUUID()
      return {
        route(value) {
          if (typeof value === 'string' && value)
            account = 'CLI · ' + value.slice(0, 100)
        },
        account(info) {
          if (info?.type === 'chatgpt') account = 'ChatGPT' + alias(info.email)
          if (info?.type === 'apiKey') account = 'CLI API'
        },
        codex: (p, child) =>
          this.codex(s, p, {
            account,
            model: child ? child.model : model,
            stage,
            task,
          }),
        model(value) {
          model = value
        },
        dsh: (u, route) =>
          safe(() => {
            if (!valid(u?.inputTokens) || !valid(u.outputTokens)) return
            const cached = u.cacheReadTokens ?? 0,
              write = u.cacheWriteTokens ?? 0
            const input = u.inputTokens + cached + write
            add(
              s,
              'DSH',
              'review:' + turn,
              turn,
              0,
              {
                total: input + u.outputTokens,
                input,
                output: u.outputTokens,
                cached,
                write,
                reasoning: u.reasoningTokens,
              },
              { stage, model: route.model, account: 'DSH · ' + route.provider },
            )
          }),
      }
    },
    attempt(s, r) {
      if (!r.requestId || !r.sessionId) return
      safe(() => {
        const verdict =
          ['passed', 'changes', 'blocked'].includes(r.status) && r.reviewTurnId
            ? r.status
            : null
        db.prepare(
          `INSERT INTO attempts VALUES(?,?,?,?,?,?,?,?,?)
          ON CONFLICT(attempt) DO UPDATE SET status=excluded.status,verdict=coalesce(attempts.verdict,excluded.verdict)`,
        ).run(
          r.requestId,
          r.sessionId,
          r.turnId,
          s.id,
          s.project,
          now(),
          r.rounds?.length ? 1 : 0,
          r.status,
          verdict,
        )
      })
    },
    month(projects, start, end) {
      if (!valid(start) || !valid(end) || !start || end <= start) return null
      return safe(() =>
        db
          .prepare(
            'SELECT project,sum(total) total FROM samples WHERE at>=? AND at<? GROUP BY project',
          )
          .all(start, end)
          .reduce(
            (v, r) => (projects.includes(r.project) ? v + r.total : v),
            0,
          ),
      )
    },
    codex(s, p, meta) {
      safe(() => {
        const { last, total } = p.tokenUsage || {}
        if (!p.turnId || !valid(total?.totalTokens)) return
        // A fork can start with an arbitrarily large inherited total.
        // Only the last call belongs to the observed active turn.
        add(
          s,
          'Codex',
          'cx:' + (p.threadId || s.thread || s.id),
          p.turnId,
          total.totalTokens,
          counts(last),
          meta,
        )
      })
    },
    cumulative(s, source, id, turn, c, meta) {
      safe(() => {
        const stream = (source === 'DSH' ? 'ds:' : 'exec:') + id
        const baseline = previous.get(stream)?.checkpoint || 0
        if (c.total <= baseline) return
        const delta = {}
        const sums = db
          .prepare(
            'SELECT sum(input) input,sum(output) output,sum(cached) cached,sum("write") "write",sum(reasoning) reasoning FROM samples WHERE stream=?',
          )
          .get(stream)
        for (const k of fields)
          if (k !== 'total' && valid(c[k]) && (!baseline || valid(sums[k])))
            delta[k] = c[k] - (sums[k] || 0)
        delta.total = c.total - baseline
        add(s, source, stream, turn, c.total, delta, meta)
      })
    },
    exec(s, meta) {
      const c = counts(s.usage?.total)
      if (c)
        this.cumulative(
          s,
          'Codex',
          s.thread || s.cloudThread || s.id,
          s.runId,
          c,
          meta,
        )
    },
    turnUsage(project, thread, turnId) {
      if (!thread || !turnId) return
      return safe(() => turnSamples.get('cx:' + thread, turnId, project))
    },
    read(projects, start = 1, end = Number.MAX_SAFE_INTEGER) {
      if (!valid(start) || !valid(end) || !start || end <= start)
        throw Error('请检查起止日期')
      const rows = safe(() =>
        db
          .prepare(
            'SELECT at,project,chat,turn,source,model,account,task,stage,total,input,output,cached,"write",reasoning FROM samples WHERE at=0 OR (at>=? AND at<?) ORDER BY at,rowid',
          )
          .all(start, end)
          .filter((r) => projects.includes(r.project)),
      )
      const attempts = safe(() =>
        db
          .prepare(
            `SELECT * FROM attempts WHERE (at>=? AND at<?)
        OR task IN (SELECT task FROM samples WHERE at>=? AND at<? AND task!='')
        ORDER BY at,rowid`,
          )
          .all(start, end, start, end)
          .filter((r) => projects.includes(r.project)),
      )
      return { rows: rows || [], attempts: attempts || [], failed }
    },
    close() {
      failed = true
      db?.close()
    },
  }
}
