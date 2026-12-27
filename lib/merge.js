import { createHash } from 'node:crypto'
import { accessMode } from './access.js'
import {
  applyTextPatch,
  dirtyPaths,
  gitClient,
  maxPatch,
  overlaps,
  pathKey,
  requireBase,
  textPatch,
} from './changes.js'
import { visiblePath, visibleText } from './source.js'
import { readCommand } from './commands.js'

const stale = () => Error('并行任务或差异已变化，请刷新后重新选择。')
const digest = (value) => createHash('sha256').update(value).digest('hex')

export async function workspaceFingerprint(options) {
  const { diff, truncated } = await readCommand('diff', options)
  if (!truncated) return digest(diff)
}

export function parallelChildren(parent, sessions) {
  return [...sessions.values()]
    .filter(
      (s) =>
        s.relation === 'parallel' &&
        s.parentId === parent.id &&
        s.parentThread === parent.thread &&
        s.parentTurnId === parent.parallelTurn &&
        s.project !== parent.project,
    )
    .sort((a, b) => (a.parallelOrder ?? 0) - (b.parallelOrder ?? 0))
}

// Never accept a path, rev, patch or destination from a selection. The digest
// binds each checkbox to one observed patch and one specific task receipt.
function parts(diff, task, turn, head, lane) {
  if (!diff) return []
  const chunks = diff.split(/(?=^diff --git )/m)
  if (chunks.length > 100) throw Error()
  return chunks.flatMap((patch, index) => {
    const key = digest(
      JSON.stringify([turn, head, task.id, task.handoff?.id, index, patch]),
    )
    try {
      // The preview is UTF-8. Never apply lossy replacements of other bytes.
      if (patch.includes('\uFFFD')) throw Error()
      const { files, input } = textPatch(patch)
      if (files.length !== 1) throw Error()
      if (visiblePath(files[0]) && visibleText(input))
        return [{ key, path: files[0], patch: input }]
    } catch {
      // Unsupported headers (e.g. renames or binary patches) have no
      // validated paths. Do not return their contents to the client.
    }
    lane.hidden = true
    return []
  })
}

// Keep only digests in the history index. A prior receipt alone cannot say
// that a file is still present or let a stale tab verify a different batch.
function record(entry) {
  return {
    key: entry.key,
    path: digest(pathKey(entry.path)),
    patch: digest(entry.patch),
  }
}

export function integrationReceipt(parent, turnId, entries) {
  const previous =
    parent.integrated?.turnId === turnId ? parent.integrated.entries : []
  const byFile = new Map([...previous, ...entries].map((r) => [r.path, r]))
  return { turnId, entries: [...byFile.values()] }
}

export async function currentIntegration(parent, options) {
  const receipt = parent.integrated
  if (
    !receipt ||
    receipt.turnId !== parent.parallelTurn ||
    !receipt.entries.length
  )
    throw stale()
  const expected = new Map(receipt.entries.map((r) => [r.patch, r]))
  const files = []
  const keys = []
  const { diff, truncated } = await readCommand('diff', options)
  for (const patch of diff.split(/(?=^diff --git )/m)) {
    try {
      const { files: names, input } = textPatch(patch)
      const entry = expected.get(digest(input))
      if (
        entry &&
        names.length === 1 &&
        entry.path === digest(pathKey(names[0])) &&
        visiblePath(names[0])
      ) {
        files.push(names[0])
        keys.push(entry.key)
        expected.delete(entry.patch)
      }
    } catch {
      // Unrelated changes in the main checkout may not be text patches.
    }
  }
  const { git } = await gitClient(options)
  await requireBase(git, parent.parallelBase)
  if (parent.integrated !== receipt) throw stale()
  const token =
    !truncated && keys.length === receipt.entries.length
      ? digest(JSON.stringify(receipt.entries))
      : undefined
  return { keys, files, token }
}

function usable(row, root, base) {
  return (
    row?.managed &&
    row.available &&
    !row.missing &&
    !row.locked &&
    row.detached &&
    !row.changedHead &&
    row.origin === root &&
    row.head === base &&
    row.base === base
  )
}

export async function mergeParallel(
  parent,
  body,
  { options, tasks, list, busy, valid },
) {
  const { parallelTurn: turn, parallelBase: base, project } = parent
  const applying = body.action === 'parallelMerge'
  if (
    !turn ||
    body.turnId !== turn ||
    !tasks.length ||
    tasks.length > 4 ||
    !valid() ||
    new Set(tasks.map((t) => t.project)).size !== tasks.length
  )
    throw stale()
  if (
    applying &&
    (!accessMode(parent.write) ||
      body.expectedWrite !== parent.write ||
      body.confirm !== true ||
      !Array.isArray(body.selection) ||
      !body.selection.length ||
      body.selection.length > 100 ||
      new Set(body.selection).size !== body.selection.length)
  )
    throw Error('请确认要合并的文件并启用项目写入权限。')
  const rows = await list()
  const target = rows.find((row) => row.path === project)
  const head = target?.head
  if (
    !head ||
    target.locked ||
    target.missing ||
    (base && (base.head !== head || base.branch !== (target.branch || null)))
  )
    throw Error('主工作区的分支或提交已变化，请在 Git 中核对。')
  const root = target.origin || project
  const lanes = []
  for (const task of tasks) {
    const row = rows.find((r) => r.path === task.project)
    const lane = { id: task.id, title: task.title, files: [] }
    lanes.push(lane)
    if (!usable(row, root, head)) {
      lane.reason = 'unavailable'
      continue
    }
    if (busy(task.project)) {
      lane.reason = 'busy'
      continue
    }
    const receipt = task.handoff
    try {
      const { diff, truncated } = await readCommand('diff', {
        ...options,
        cwd: task.project,
      })
      if (truncated) lane.reason = 'truncated'
      else {
        lane.files = parts(diff, task, turn, head, lane)
        if (
          receipt !== task.handoff ||
          receipt?.turnId !== turn ||
          receipt?.status !== 'passed'
        )
          lane.reason = 'unverified'
        else if (!base || receipt.verifiedDiff !== digest(diff))
          lane.reason = 'changed'
      }
    } catch {
      lane.reason = 'unavailable'
    }
  }
  const files = lanes.flatMap((lane) => lane.files)
  const counts = new Map()
  for (const file of files) {
    if (!file.path) continue
    const key = pathKey(file.path)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  let dirty
  try {
    const { git } = await gitClient(options)
    const paths = [...new Set(files.map((f) => f.path).filter(Boolean))]
    dirty = [...(await dirtyPaths(git, paths))].map(pathKey)
  } catch {
    throw Error('无法核对主工作区的文件状态。')
  }
  for (const file of files) {
    if (!file.path) continue
    const key = pathKey(file.path)
    if (
      counts.get(key) > 1 ||
      [...counts.keys()].some((name) => name !== key && overlaps(name, key))
    )
      file.overlap = true
    if (dirty.some((name) => overlaps(name, key))) file.reason = 'dirty'
  }
  if (!valid()) throw stale()
  if (!applying) {
    const previous =
      parent.integrated && (await currentIntegration(parent, options))
    if (!valid()) throw stale()
    if (previous)
      for (const row of files)
        if (previous.keys.includes(row.key)) row.applied = true
    return {
      lanes,
      head,
      branch: target.branch,
      ...(previous && {
        integrated: previous.keys.length,
        token: previous.token,
      }),
    }
  }
  const chosen = lanes
    .filter((lane) => !lane.reason)
    .flatMap((lane) =>
      lane.files.filter((f) => !f.reason && body.selection.includes(f.key)),
    )
  if (chosen.length !== body.selection.length) throw stale()
  const names = chosen.map((f) => pathKey(f.path))
  if (
    names.some((name, i) =>
      names.some((other, j) => i !== j && overlaps(name, other)),
    )
  )
    throw Error('同一文件只能选择一个版本。')
  const patch = chosen.map((file) => file.patch).join('')
  if (Buffer.byteLength(patch) > maxPatch)
    throw Error('所选差异过大，请分批合并。')
  // Revalidate registration after reading every source. Apply as a single
  // batch so conflicts fail preflight before any selected file is written.
  const current = await list()
  const destination = current.find((r) => r.path === project)
  if (
    !valid() ||
    destination?.head !== head ||
    destination.locked ||
    destination.branch !== target.branch ||
    tasks.some(
      (task, i) =>
        lanes[i].files.some((f) => body.selection.includes(f.key)) &&
        (!usable(
          current.find((r) => r.path === task.project),
          root,
          head,
        ) ||
          busy(task.project)),
    )
  )
    throw stale()
  const result = await applyTextPatch(options, patch, {
    check: false,
    merging: base,
    valid,
  })
  return { files: result.files, head, entries: chosen.map(record) }
}
