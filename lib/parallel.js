import { randomUUID } from 'node:crypto'
import { accessMode } from './access.js'
import { autoOptions } from './auto-handoff.js'
import { overlaps, pathKey } from './changes.js'
import { executing, planFor } from './handoff.js'
import { forkThread } from './commands.js'
import { runTurn } from './app-server.js'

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
  const budget = body.groupBudget ?? 0
  if (!Number.isSafeInteger(budget) || budget < 0 || budget > 1e9)
    throw Error('请检查并行总预算。')
  const group = budget
    ? {
        turnId: plan.turnId,
        budget,
        usage: new Map(),
        total: 0,
      }
    : undefined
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
      parallelOrder: branches.length,
      parallelScope: scope,
      group,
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
  s.parallelBase = { head: base.head, branch: base.branch || null }
  s.group = group
  delete s.integrated
  for (const branch of branches) launch(branch, plan.turnId)
}

// A separate read-only, ephemeral turn produces proposals only. Never treat
// numbered prose or an unchecked model response as permission to dispatch.
const splitSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['tasks', 'deferred'],
  properties: {
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['scope', 'files'],
        properties: {
          scope: { type: 'string' },
          files: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    deferred: { type: 'string' },
  },
}
export function splitProposal(text) {
  const invalid = () => Error('无法解析独立任务，请手动分配。')
  let result
  try {
    if (typeof text !== 'string' || text.length > 8000) throw invalid()
    result = JSON.parse(text)
  } catch {
    throw invalid()
  }
  if (
    !Array.isArray(result?.tasks) ||
    result.tasks.length > 4 ||
    typeof result.deferred !== 'string' ||
    result.deferred.length > 1500
  )
    throw invalid()
  const seen = []
  const tasks = result.tasks.map((item) => {
    if (
      typeof item?.scope !== 'string' ||
      !item.scope.trim() ||
      !Array.isArray(item.files) ||
      item.files.length > 20
    )
      throw invalid()
    const files = item.files.map((file) => {
      if (typeof file !== 'string' || /[:\x00-\x1f\x7f\p{Cf}]/u.test(file))
        throw invalid()
      const name = file
        .trim()
        .replaceAll('\\', '/')
        .replace(/^(\.\/)+|\/$/g, '')
      if (name.split('/').some((part) => !part || /[. ]$|^\.git$/i.test(part)))
        throw invalid()
      const key = pathKey(name)
      if (seen.some((other) => overlaps(other, key))) throw invalid()
      seen.push(key)
      return name
    })
    const scope =
      item.scope.trim() + (files.length ? ' · ' + files.join(', ') : '')
    if (
      scope.length > 500 ||
      /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(scope)
    )
      throw invalid()
    return scope
  })
  if (
    new Set(tasks).size !== tasks.length ||
    tasks.length === 1 ||
    (!tasks.length && !result.deferred.trim())
  )
    throw invalid()
  return { tasks, deferred: result.deferred.trim() }
}

export function suggestTasks(s, plan, options) {
  if (!plan || plan.text.length > 30000) throw Error('请手动分配此计划。')
  let text
  const job = runTurn({
    ...options,
    model: s.model || undefined,
    effort: s.effort || undefined,
    write: false,
    ephemeral: true,
    outputSchema: splitSchema,
    prompt:
      '分析以下计划能否从同一 Git HEAD 并行执行。只读分析，不执行计划，不委派任务。' +
      '按计划语言给出 2–4 个互相独立、可单独测试的任务，每项 scope 为一行简短目标与验收条件，files 为各自独占的项目相对路径，总计不超过 500 字。' +
      '有先后依赖、共享写入或需要汇总验证的内容单列在 deferred，解释依赖。无法并行则 tasks 为空。仅返回 JSON。\n\n' +
      plan.text,
    onEvent(method, { item }) {
      if (
        method === 'item/completed' &&
        item?.type === 'agentMessage' &&
        item.phase !== 'commentary'
      )
        text = item.text
    },
  })
  const timer = setTimeout(job.stop, 120000)
  timer.unref()
  return {
    stop: job.stop,
    done: job.done
      .finally(() => clearTimeout(timer))
      .then((result) => {
        if (result.status !== 'done')
          throw Error('无法获取拆分建议，请手动分配。')
        return splitProposal(text)
      }),
  }
}
