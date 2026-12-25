import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { historyIndex, metadata } from '../lib/history.js'
import { syncTimeline, timelineRef } from '../lib/timeline.js'

const project = '/project'
const previous = { sessionId: 'session-12345678', treeId: 'tree-12345678' }
const initial = [
  { step: 'Check', status: 'inProgress' },
  { step: 'Check', status: 'pending' },
  { step: 'Review', status: 'completed' },
]
function fixture() {
  const agent = {
    session: { id: previous.sessionId, header: { cwd: project } },
  }
  const view = { trees: [] }
  const state = { view, hasTurn: false }
  const calls = []
  const host = {
    sessionController: {
      create: async (options) => {
        assert.deepEqual(options, { cwd: project })
        calls.push('create')
        return { sessionId: previous.sessionId }
      },
      resolveAgent: async (id) => {
        assert.equal(id, agent.session.id)
        return { agent }
      },
    },
    timeline: {
      available: () => true,
      stateOf: () => state,
    },
    tools: {
      get(name) {
        return {
          execute: async (args, ctx) => {
            assert.equal(ctx.agent, agent)
            assert.ok(ctx.callId)
            calls.push({ name, args })
            if (name === 'timeline_tree') {
              view.trees.push({ id: previous.treeId, tasks: [] })
              return {
                content: JSON.stringify({ activeTree: previous.treeId }),
              }
            }
            assert.equal(name, 'timeline_tasks')
            assert.equal(args.tree, previous.treeId)
            const tasks = view.trees[0].tasks
            for (const patch of args.tasks) {
              const current = tasks.find((t) => t.id === patch.id)
              if (current) Object.assign(current, patch)
              else tasks.push({ ...patch })
            }
          },
        }
      },
    },
    get(key) {
      return this[key]
    },
  }
  const write = (steps, link, opts = {}) =>
    syncTimeline(host, {
      project,
      previous: link,
      current: !!link,
      steps,
      ...opts,
    })
  return { host, agent, state, view, calls, write }
}

test('updates only changed leaves and preserves host priority and IDs across duplicate titles', async () => {
  const { write, view, calls } = fixture()
  const ref = await write(initial)
  assert.deepEqual(ref, previous)
  assert.equal(calls.length, 3)
  const tasks = view.trees[0].tasks
  tasks[0].priority = 'P1'
  await write(initial, ref)
  assert.equal(calls.length, 3)
  await write(
    [
      { step: 'Check', status: 'completed' },
      { step: 'Review', status: 'pending' },
      { step: 'Release', status: 'inProgress' },
    ],
    ref,
  )
  assert.deepEqual(
    tasks.map((t) => [t.id, t.status]),
    [
      ['step-1', 'done'],
      ['step-2', 'retired'],
      ['step-3', 'pending'],
      ['step-4', 'active'],
    ],
  )
  assert.deepEqual(tasks[2].done, [0, 1])
  assert.equal(tasks[0].priority, 'P1')
  assert.equal(calls.length, 4)
  await write([{ step: 'Release', status: 'inProgress' }], ref, {
    interrupted: true,
  })
  assert.equal(tasks[3].status, 'paused')
  assert.equal(calls.length, 5)
})

test('only public steps cross the boundary, with full long titles retained in details', async () => {
  const { write, calls, view } = fixture()
  const step = 'A'.repeat(119) + '🧩 details'
  const ref = await write([
    {
      step,
      status: 'completed',
      raw: 'private',
      treeId: 'foreign',
      note: 'private',
    },
  ])
  const task = view.trees[0].tasks[0]
  assert.equal(task.title, 'A'.repeat(119))
  assert.equal(task.details, step)
  assert.doesNotMatch(JSON.stringify(calls), /private|foreign/)
  await write([{ step, status: 'completed' }], ref)
  assert.equal(calls.length, 3)
})

test('refuses malformed plans, missing tools, cross-project sessions and deleted or adopted trees', async () => {
  const { host, write, agent, state, view, calls } = fixture()
  await assert.rejects(write([]))
  await assert.rejects(write([{ step: ' ', status: 'completed' }]))
  await assert.rejects(write([{ step: 'step', status: 'unknown' }]))
  assert.deepEqual(calls, [])
  const ref = await write(initial)
  agent.session.header.cwd = '/elsewhere'
  await assert.rejects(write(initial, ref))
  agent.session.header.cwd = project
  state.hasTurn = true
  await assert.rejects(write(initial, ref))
  state.hasTurn = false
  view.trees = []
  await assert.rejects(write(initial, ref))
  host.tools = null
  await assert.rejects(write(initial))
  assert.equal(calls.length, 3)
})

test('the local index restores only host references, never tasks or unselected timeline metadata', (t) => {
  const dir = mkdtempSync(tmpdir() + '/timeline-index-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = dir + '/sessions.json'
  const session = {
    id: '12345678',
    thread: '87654321',
    project,
    title: 'fixture',
    status: 'done',
    write: false,
    timeline: { ...previous, secret: 'private' },
    plan: initial,
  }
  historyIndex(path, new Map([[session.id, session]])).save()
  assert.doesNotMatch(readFileSync(path, 'utf8'), /private|Check/)
  const restored = new Map()
  historyIndex(path, restored)
  assert.deepEqual(restored.get(session.id).timeline, previous)
  assert.equal(metadata(session).timeline, undefined)
  assert.equal(
    timelineRef({ ...previous, sessionId: '../../other' }),
    undefined,
  )
})
