import { randomUUID } from 'node:crypto'

// Only persist the host's opaque references. Timeline owns the tasks, their
// history and any user edits. No conversation text belongs in a DSH prompt.
export function timelineRef(value) {
  if (
    typeof value?.sessionId === 'string' &&
    /^session-[a-zA-Z0-9_-]{8,100}$/.test(value.sessionId) &&
    typeof value.treeId === 'string' &&
    /^tree-[a-zA-Z0-9_-]{8,80}$/.test(value.treeId)
  )
    return { sessionId: value.sessionId, treeId: value.treeId }
}

const clip = (text, limit) =>
  text
    .slice(0, limit)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd()

// Match public step names, including repeated names, before retiring omitted
// steps. Timeline keeps priority, discussions and revision history by task ID.
function changes(tasks, steps, interrupted) {
  const remaining = new Set(tasks.filter((task) => task.status !== 'retired'))
  const patches = []
  let next = tasks.length
  for (const { step, status } of steps) {
    const text = step.trim()
    const before = tasks.find(
      (task) => remaining.has(task) && (task.details || task.title) === text,
    )
    const state =
      status === 'completed'
        ? 'done'
        : status === 'inProgress'
          ? interrupted
            ? 'paused'
            : 'active'
          : 'pending'
    if (before) {
      remaining.delete(before)
      if (before.status === state) continue
    }
    const title = clip(text, 120)
    patches.push({
      id: before?.id ?? 'step-' + ++next,
      ...(!before && { title, ...(title !== text && { details: text }) }),
      status: state,
      // An explicitly reopened task must also reset its completed units.
      ...(before?.status === 'done' && { done: [0, 1] }),
      ...((before || state === 'paused') && { note: 'Codex' }),
    })
  }
  for (const { id } of remaining)
    patches.push({ id, status: 'retired', note: 'Codex' })
  return patches
}

// A session created with just cwd is outside the workspace's pool of reusable
// blank chats. Use only the two Timeline tools, with an actual host agent and
// no prompt, tool output, model-supplied IDs or arbitrary tool dispatch.
export async function syncTimeline(
  host,
  { project, previous, current, steps, interrupted },
) {
  const controller = host.get('sessionController')
  const timeline = host.get('timeline')
  const tools = host.get('tools')
  const start = tools?.get('timeline_tree')
  const update = tools?.get('timeline_tasks')
  if (
    !controller?.create ||
    !controller.resolveAgent ||
    !timeline?.stateOf ||
    !timeline.available ||
    !start?.execute ||
    !update?.execute
  )
    throw Error('Timeline unavailable')
  if (
    !steps.length ||
    steps.some(
      ({ step, status }) =>
        !step.trim() ||
        !['completed', 'pending', 'inProgress'].includes(status),
    )
  )
    throw Error('Invalid Timeline steps')
  if (current && !previous) throw Error('Missing Timeline session')
  const sessionId =
    previous?.sessionId ?? (await controller.create({ cwd: project })).sessionId
  const { agent } = await controller.resolveAgent(sessionId)
  const session = agent?.session
  if (!session || session.id !== sessionId || session.header.cwd !== project)
    throw Error('Timeline session mismatch')
  const state = timeline.stateOf(session)
  if (!timeline.available(session)) throw Error('Timeline unavailable')
  const tree = state.view.trees.find((item) => item.id === previous?.treeId)
  if (state.hasTurn || (previous && !tree)) {
    // A deliberate deletion stays deleted. If a user took over the backing
    // session for DSH chat, the next Codex turn needs a fresh one.
    if (!current && previous)
      return syncTimeline(host, { project, steps, interrupted })
    throw Error('Timeline session changed')
  }
  let treeId = tree?.id
  if (!current) {
    const result = await start.execute(
      { action: 'start', title: 'Codex · ' + clip(steps[0].step.trim(), 110) },
      { agent, callId: randomUUID() },
    )
    treeId = JSON.parse(result.content).activeTree
  }
  const ref = timelineRef({ sessionId, treeId })
  if (!ref) throw Error('Invalid Timeline reference')
  const tasks = changes(current ? tree.tasks : [], steps, interrupted)
  if (tasks.length)
    await update.execute(
      { tree: treeId, tasks },
      { agent, callId: randomUUID() },
    )
  return ref
}
