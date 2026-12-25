import { randomUUID } from 'node:crypto'
import { accessMode } from './access.js'
import { autoOptions } from './auto-handoff.js'
import { executing, planFor } from './handoff.js'
import { forkThread } from './commands.js'

// Scope comes from explicit user input. Never split a plan on numbered lists
// (a later step may depend on the edits made by an earlier one).
export async function parallelPlans(
  s,
  body,
  { model, valid, worktrees, roots, options, launch, fork = forkThread },
) {
  const plan = planFor(s)
  const tasks = Array.isArray(body.tasks)
    ? body.tasks.map((text) => (typeof text === 'string' ? text.trim() : ''))
    : []
  if (
    !plan ||
    plan.turnId !== body.turnId ||
    !accessMode(s.write) ||
    body.confirm !== true ||
    executing(s) ||
    s.parallelScope ||
    s.parallelTurn === plan.turnId ||
    s.handoff?.turnId === plan.turnId ||
    tasks.length < 2 ||
    tasks.length > 4 ||
    new Set(tasks).size !== tasks.length ||
    tasks.some((text) => !text || text.length > 500)
  )
    throw Error('请填写 2–4 个不同的独立任务，每项最多 500 字')
  const settings = autoOptions(body, model())
  const allowed = () =>
    valid() && model() === settings.model && planFor(s) === plan
  const handle = (input) =>
    worktrees.handle(options, input, roots, () => false, allowed)
  const { rows } = await handle({ action: 'worktrees' })
  const base = rows.find((row) => row.path === s.project)
  if (!base?.head || (!base.detached && !base.branch))
    throw Error('请在已登记的 Git 仓库根目录查看工作树。')
  const branches = []
  // Prepare every checkout before granting any DSH session permission to run.
  for (const scope of tasks) {
    if (!allowed()) throw Error('会话已变化，请刷新后重试')
    const { path } = await handle({
      action: 'worktree',
      confirm: true,
      baseBranch: base.detached ? null : base.branch,
      baseHead: base.head,
    })
    const thread = await fork({ ...options, cwd: path }, s.thread, true, {
      sourceCwd: s.project,
      afterTurnId: plan.turnId,
    })
    branches.push({
      id: randomUUID(),
      thread,
      project: path,
      write: true,
      title: scope.slice(0, 80),
      model: s.model,
      effort: s.effort,
      status: 'done',
      revision: 0,
      commandCount: 0,
      updatedAt: Date.now(),
      parentId: s.id,
      parentThread: s.thread,
      parentTurnId: plan.turnId,
      relation: 'parallel',
      parallelScope: scope,
      messages: s.messages.map((item) => ({ ...item })),
      auto: { ...settings },
    })
  }
  if (
    !allowed() ||
    branches.some((b) => !worktrees.extend(roots()).includes(b.project))
  )
    throw Error('会话已变化，请刷新后重试')
  s.parallelTurn = plan.turnId
  for (const branch of branches) launch(branch, plan.turnId)
}
