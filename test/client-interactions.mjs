import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { interactions } from '../lib/interaction.js'

const source = readFileSync(
  new URL('../lib/client.js', import.meta.url),
  'utf8',
)
function section(start, end) {
  const from = source.indexOf(start)
  return source.slice(from, source.indexOf(end, from))
}

const { finalPlan, handoffClosed, handoffAnchors, optionTitle, codexAnswers } =
  runInNewContext(
    [
      section('function finalPlan(', 'function Transcript('),
      section('function optionTitle(', 'function QuestionCard('),
      ';({finalPlan, handoffClosed, handoffAnchors, optionTitle, codexAnswers})',
    ].join('\n'),
  )

test('question drafts stay scoped to their session, survive storage failure and reject stale choices', () => {
  const { questionDrafts, readAnswer } = runInNewContext(
    section('const unsavedAnswers =', 'function optionTitle(') +
      '\n;({questionDrafts, readAnswer})',
    {
      localStorage: {
        getItem() {
          throw Error('disabled')
        },
      },
    },
  )
  const request = {
    id: 'pending',
    questions: [{ options: [{ label: 'one' }] }],
  }
  const draft = {
    index: 0,
    drafts: [{ selected: ['one'], custom: '', skipped: false }],
  }
  questionDrafts('first').save(request.id, draft)
  const restored = questionDrafts('first')
  assert.equal(readAnswer(request, restored), draft)
  assert.equal(readAnswer(request, questionDrafts('second')), undefined)
  assert.equal(
    readAnswer({ ...request, questions: [{ options: [] }] }, restored),
    undefined,
  )
  restored.prune(['another'])
  assert.equal(readAnswer(request, restored), undefined)
})

test('native answers keep exact Codex labels, explicit skips and allowed multiple selections', async () => {
  const questions = [
    { id: 'hidden', question: 'private', isSecret: true },
    {
      id: 'single',
      question: 'Pick one',
      options: [{ label: 'A' }, { label: 'B' }],
    },
    {
      id: 'several',
      question: 'Choose',
      multiSelect: true,
      isOther: true,
      options: [{ label: 'C (Recommended)' }, { label: 'D' }],
    },
    { id: 'skip', question: 'Optional' },
  ]
  let request, sent
  const bridge = interactions((method, value) => {
    if (method === 'dsh/request') request = value
  })
  bridge.receive(
    { id: 1, method: 'item/tool/requestUserInput', params: { questions } },
    (reply) => {
      sent = reply
    },
    true,
  )
  assert.equal(request.questions.length, 3)
  const answers = codexAnswers(request.questions, [
    { id: 'single', selected: ['A'] },
    { id: 'several', selected: ['C', 'D'], custom: 'E' },
    { id: 'skip', selected: [] },
  ])
  for (const invalid of [
    { single: ['A', 'B'] },
    { single: ['other'] },
    { several: ['E', 'F'] },
    { several: ['D', 'D'] },
    { skip: null },
    { hidden: ['x'] },
  ])
    await assert.rejects(
      bridge.respond(request.id, { answers: { ...answers, ...invalid } }),
    )
  assert.equal(sent, undefined)
  await bridge.respond(request.id, { answers })
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), {
    answers: {
      single: { answers: ['A'] },
      several: { answers: ['C (Recommended)', 'D', 'E'] },
    },
  })
})

test('opaque CLI question IDs survive a browser round trip without touching inherited properties', async () => {
  const events = []
  const bridge = interactions((method, data) => events.push([method, data]))
  const ids = ['', 'constructor', '__proto__', 'toString']
  let result
  const questions = ids.map((id, index) => ({ id, question: 'Q' + index }))
  bridge.receive(
    { id: 0, method: 'item/tool/requestUserInput', params: { questions } },
    (value) => {
      result = value
    },
    true,
  )
  assert.equal(result, undefined)
  const request = events[0][1]
  const answers = codexAnswers(
    request.questions,
    ids.map((id, i) => ({ id, selected: [], custom: 'Answer ' + i })),
  )
  await bridge.respond(request.id, JSON.parse(JSON.stringify({ answers })))
  const sent = JSON.parse(JSON.stringify(result.answers))
  assert.deepEqual(Object.keys(sent), ids)
  ids.forEach((id, i) => assert.deepEqual(sent[id].answers, ['Answer ' + i]))
})

test('an invalid question group raises one notice without exposing question data', () => {
  const events = []
  const bridge = interactions((method, data) => events.push([method, data]))
  const secret = { id: 'secret', question: 'private', isSecret: true }
  const repeated = { id: 'same', question: 'untrusted' }
  const ask = (questions, active = true) =>
    bridge.receive(
      { id: 0, method: 'item/tool/requestUserInput', params: { questions } },
      (result) => assert.deepEqual(Object.keys(result.answers), []),
      active,
    )
  ask([secret])
  ask([repeated], false)
  assert.deepEqual(events, [])
  ask([secret, repeated, repeated])
  assert.deepEqual(events, [['dsh/questionUnavailable', {}]])
})

test('only a completed plan in the most recent reply can exit plan mode', () => {
  const done = { status: 'done' }
  const plan = { kind: 'Codex', plan: true, text: 'Final proposal' }
  const question = { kind: 'Codex', text: 'How many samples?' }
  const user = { kind: '你', text: '100' }
  assert.equal(finalPlan(done, [user, plan, { kind: '提示' }]), plan)
  for (const status of ['running', 'stopping', 'stopped', 'failed'])
    assert.equal(finalPlan({ status }, [plan]), undefined)
  assert.equal(finalPlan({ ...done, requests: [{}] }, [plan]), undefined)
  for (const messages of [
    [],
    [plan, user],
    [plan, question],
    [{ ...plan, text: ' ' }],
    [question],
    [{ kind: '计划', text: 'Steps' }],
  ])
    assert.equal(finalPlan(done, messages), undefined)
})

test('recommendation badges only replace an explicit option suffix', () => {
  assert.equal(optionTitle('First (Recommended)'), 'First')
  assert.equal(optionTitle('第一项（推荐）'), '第一项')
  for (const text of [
    '(Recommended)',
    'Recommended title',
    'A (推荐) B',
    'More (optional)',
  ])
    assert.equal(optionTitle(text), text)
})

function shortcuts(runtime) {
  const state = {
    revision: 'v1',
    status: 'ready',
    entries: [
      {
        id: 'workspace.files',
        binding: { code: 'KeyP', modifiers: ['meta'] },
        conflicts: [],
      },
      {
        id: 'terminal.new',
        binding: { code: 'Backquote', modifiers: ['control'] },
        conflicts: [],
      },
    ],
    activations: [],
    consumed: 0,
  }
  const subscribe = (name) => (handler) => {
    state[name] = handler
    return () => {
      delete state[name]
    }
  }
  const listen = runInNewContext(
    section('const sidebarCommands =', 'function nativeTools(') +
      '\nlistenSidebar',
    {
      ui: { modalSelector: '[role=dialog]' },
      document: { querySelector: () => state.modal },
      window: { dshDesktop: { keyboard: { subscribe: subscribe('native') } } },
    },
  )
  state.close = listen(
    {
      runtime,
      platform: 'macos',
      observeFixedInput: subscribe('dom'),
      config: { getSnapshot: () => state },
      catalog: { getSnapshot: () => state.entries },
    },
    (kind) => !state.unavailable && state.activations.push(kind),
  )
  return state
}

test('web shortcuts follow live binding and availability changes and respect local editing', () => {
  const state = shortcuts('web')
  const press = (props = {}) =>
    state.dom({
      type: 'keydown',
      context: { modal: state.modal ?? null },
      gesture: { code: 'KeyP', meta: true, ...props },
      consume() {
        state.consumed++
      },
    })
  state.dom({ type: 'reset' })
  for (const key of [
    'composing',
    'defaultPrevented',
    'repeat',
    'alt',
    'control',
    'shift',
  ])
    press({ [key]: true })
  state.modal = 'other'
  press()
  state.modal = null
  state.unavailable = true
  press()
  state.unavailable = false
  state.status = 'loading'
  press()
  state.status = 'ready'
  assert.equal(state.consumed, 0)
  press()
  const files = state.entries[0]
  files.conflicts = ['another.command']
  press()
  files.conflicts = []
  files.issue = 'reserved'
  press()
  files.issue = null
  files.binding = null
  press()
  files.binding = { code: 'KeyF', modifiers: ['meta', 'alt'] }
  press()
  press({ code: 'KeyF', alt: true })
  press({ code: 'Backquote', meta: false, control: true })
  assert.deepEqual(state.activations, ['files', 'files', 'terminal'])
  assert.equal(state.consumed, 3)
  state.close()
  assert.equal(state.dom, undefined)
})

test('desktop consumes a current top-frame shortcut once, including remapped key pairs', () => {
  const state = shortcuts('desktop')
  assert.equal(state.dom, undefined)
  const press = (props = {}) =>
    state.native({
      kind: 'keyboard',
      revision: 'v1',
      code: 'KeyP',
      meta: true,
      ...props,
    })
  press({ revision: 'older' })
  press({ kind: 'iframe' })
  press({ kind: 'webview' })
  press({ repeat: true })
  press()
  state.entries[0].binding = {
    code: 'KeyK',
    secondCode: 'KeyP',
    modifiers: ['meta'],
  }
  press()
  press({ secondCode: 'KeyK' })
  state.modal = true
  press({ kind: 'menu', commandId: 'terminal.new' })
  state.modal = false
  press({ kind: 'menu', commandId: 'terminal.new' })
  assert.deepEqual(state.activations, ['files', 'files', 'terminal'])
  state.close()
  assert.equal(state.native, undefined)
})

test('closed DSH cards stay with the delegated plan across reviews and history pages', () => {
  const row = { turnId: 'plan', reviewTurnId: 'fork', status: 'passed' }
  const plan = { kind: 'Codex', plan: true, turnId: 'plan' }
  const review = { kind: 'Codex', turnId: 'fork' }
  const next = { kind: 'Codex', plan: true, turnId: 'next' }
  const report = { kind: 'DSH', handoffId: 'plan' }
  assert.ok(handoffClosed(row))
  assert.equal(handoffClosed({ status: 'reviewing' }), false)
  assert.equal(handoffAnchors([plan, review, next])(row), plan)
  assert.equal(handoffAnchors([plan, next])(row), plan)
  assert.equal(handoffAnchors([review, next])(row), review)
  assert.equal(handoffAnchors([report, next])(row), report)
  assert.equal(handoffAnchors([next])(row), undefined)
})
