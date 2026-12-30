import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const source = (name) =>
  readFileSync(new URL('../client/' + name + '.js', import.meta.url), 'utf8')

test('workspace uses DSH elapsed time, local visits and the chosen plugin language', () => {
  const now = Date.UTC(2026, 11, 29)
  const calls = []
  const ui = {
    relativeTime(at, current) {
      calls.push([at, current])
      return { unit: 'hours', n: 6 }
    },
  }
  let language = 'zh'
  const copy = runInNewContext(source('i18n') + '\ntranslations')
  const time = runInNewContext(source('workspace') + '\nworkspaceTime', {
    ui,
    language: () => language,
    localeService: {
      getSnapshot: () => ({ active: 'zh' }),
      bind:
        (ns) =>
        (key, { n }) =>
          [ns, key, n].join('/'),
    },
    tr: (label, { n }) => copy[label][1].replace('{n}', n),
  })
  const row = { id: 'chat', updatedAt: now - 60000 }
  const visits = { chat: now - 6 * 3600000 }
  assert.equal(time(row, visits, now), 'workspace/time.hours/6')
  language = 'ja'
  assert.equal(time(row, {}, now), '6時間')
  assert.deepEqual(calls, [
    [visits.chat, now],
    [row.updatedAt, now],
  ])
  assert.equal(time({}, undefined, now), '')
})

test('workspace buckets on older DSH, clock skew and invalid width preferences', () => {
  let stored
  const { time, width } = runInNewContext(
    source('workspace') +
      '\n;({ time: workspaceTime, width: savedWorkspaceWidth })',
    {
      ui: {},
      language: () => 'zh',
      localeService: { getSnapshot: () => ({ active: 'en' }) },
      tr: (label, { n }) => label.replace('{n}', n),
      localStorage: { getItem: () => stored },
    },
  )
  const now = Date.UTC(2026, 11, 29)
  for (const [minutes, text] of [
    [-1, '刚刚'],
    [0, '刚刚'],
    [1, '1分钟'],
    [59, '59分钟'],
    [60, '1小时'],
    [1440, '1天'],
    [30 * 1440, '1个月'],
    [365 * 1440, '1年'],
  ])
    assert.equal(time({ updatedAt: now - minutes * 60000 }, {}, now), text)
  for (stored of [null, 'NaN', '-20', '263', '360px', 'Infinity', '641'])
    assert.equal(width(), null)
  stored = '384'
  assert.equal(width(), 384)
})

test('tab drafts restore text and saved comments without restoring execution options', () => {
  const comment = {
    id: 'note',
    sourceKey: 'diff',
    turnId: 't',
    path: 'a.js',
    range: 'L1',
    start: 1,
    end: 1,
    fileIndex: 0,
    excerpt: 'code',
    text: 'fix',
    truncated: true,
  }
  const draft = {
    prompt: 'hello',
    previous: 'before edit',
    editTurn: 't',
    plan: true,
    write: 'full',
    approvals: true,
    images: ['data:'],
    plugins: [{}],
    model: 'test',
    comments: [null, {}, { ...comment, secret: 'remove' }],
  }
  const restore = (raw) =>
    JSON.parse(
      runInNewContext(source('drafts') + '\nJSON.stringify(savedDrafts)', {
        sessionStorage: { getItem: () => raw },
      }),
    )
  assert.deepEqual(restore('invalid'), {})
  assert.deepEqual(restore(JSON.stringify({ a: draft, b: { write: true } })), {
    a: {
      prompt: 'hello',
      previous: 'before edit',
      editTurn: 't',
      plan: true,
      comments: [comment],
      write: false,
    },
  })
  const many = Array.from({ length: 60 }, (_, i) => ({ prompt: String(i) }))
  assert.equal(Object.keys(restore(JSON.stringify(many))).length, 50)
})

test('task alerts are limited to background transitions and honor settings', () => {
  const notices = []
  const preferences = { taskNotices: true }
  const report = runInNewContext(
    [
      source('base').split('const shortcuts')[0],
      source('sessions').split('const delegationName')[0],
      'hostContext = {get: () => ({notify})}',
      'reportTasks',
    ].join('\n'),
    {
      preferences,
      document: { hidden: false },
      tr: (x) => x,
      notify: (text, ok) => notices.push([text, ok]),
    },
  )
  const task = { id: 'one', title: 'test', status: 'running' }
  const done = { ...task, status: 'done' }
  report([done])
  report([task])
  report([done], 'one')
  assert.equal(notices.length, 0)
  for (const state of [
    { approvalsWaiting: 1 },
    { needsInput: true },
    { status: 'failed' },
  ]) {
    report([{ ...task, ...state }])
    report([{ ...task, ...state }])
  }
  report([task])
  report([done])
  preferences.taskNotices = false
  report([task])
  report([done])
  assert.deepEqual(notices, [
    ['Codex · 待审批 · test', false],
    ['Codex · 待回答 · test', false],
    ['Codex · 执行失败 · test', false],
    ['Codex · 已完成 · test', true],
  ])
})

test('file references stay in the linked project and quote paths with spaces', () => {
  const { relativeEntry, fileReference } = runInNewContext(
    source('references').split('function useFileReferences')[0] +
      '\n;({relativeEntry,fileReference})',
  )
  for (const path of [
    '/repo/../a',
    '/repo2/a',
    '/repo',
    '/repo/a\nb',
    '/repo//a',
    '/repo/./a',
  ]) {
    assert.equal(relativeEntry('/repo', path), undefined)
  }
  assert.equal(
    fileReference(relativeEntry('/repo/', '/repo/a b.js')),
    '@"a b.js"',
  )
})

test('restoring a reading anchor survives both prepended and queued turns', () => {
  const { readingAnchor, alignReading } = runInNewContext(
    source('conversation').split('function WindowedReply')[0] +
      '\n;({readingAnchor,alignReading})',
  )
  const prompts = [{ turnId: 'a' }, { turnId: 'b' }, { turnId: 'c' }]
  const log = {
    scrollTop: 103,
    getBoundingClientRect: () => ({ top: 20 }),
    querySelectorAll: () =>
      prompts.map((_, i) => ({
        getBoundingClientRect: () => ({ top: 20 + i * 100 - log.scrollTop }),
      })),
  }
  const anchor = readingAnchor(log, prompts)
  prompts.unshift({ turnId: 'old' })
  prompts.push({ turnId: 'new' })
  log.scrollTop = 0
  alignReading(log, anchor, prompts)
  assert.equal(log.scrollTop, 203)
})
