import { createHash, randomUUID } from 'node:crypto'
import {
  readdirSync,
  unlinkSync,
  rmdirSync,
  constants,
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'

const digest = (text) => createHash('sha256').update(text).digest('hex')
const signature = (hash) =>
  typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)
export function planRef(row) {
  if (
    typeof row?.id !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(row.id) ||
    !signature(row.hash)
  )
    return
  const documents = Array.isArray(row.documents)
    ? row.documents
        .filter(
          (doc) =>
            typeof doc?.name === 'string' &&
            /^(report|review)-[0-9]{2,6}\.md$/.test(doc.name) &&
            signature(doc.hash),
        )
        .map(({ name, hash }) => ({ name, hash }))
    : []
  return {
    id: row.id,
    hash: row.hash,
    created: Number.isSafeInteger(row.created) ? row.created : 0,
    documents,
  }
}
export function planHistory(rows) {
  if (Array.isArray(rows)) return rows.slice(-30).map(planRef).filter(Boolean)
}
export function publicPlan(ref) {
  if (ref)
    return {
      id: ref.id,
      created: ref.created,
      names: ['plan.md', ...ref.documents.map((doc) => doc.name)],
    }
}

// The path comes exclusively from the host and a server-generated UUID.
// No workspace files, .gitignore changes or additional writable roots.
export function planFiles(
  base = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'codex'),
) {
  function root() {
    mkdirSync(resolve(base), { recursive: true, mode: 0o700 })
    const path = join(realpathSync(base), 'handoffs')
    mkdirSync(path, { recursive: true, mode: 0o700 })
    if (realpathSync(path) !== path) throw Error('计划目录不可用')
    return path
  }
  function directory(ref) {
    if (!planRef(ref)) throw Error('计划文件不可用')
    const dir = join(root(), ref.id)
    if (realpathSync(dir) !== dir) throw Error('计划目录不可用')
    return dir
  }
  function read(ref, name = 'plan.md') {
    const dir = directory(ref)
    const hash =
      name === 'plan.md'
        ? ref.hash
        : planRef(ref).documents.find((doc) => doc.name === name)?.hash
    if (!hash) throw Error('计划文件不可用')
    const path = join(dir, name)
    const fd = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    )
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 256 * 1024)
        throw Error('计划文件不可用')
      const text = readFileSync(fd, 'utf8')
      if (digest(text) !== hash) throw Error('计划文件已变化，请重新规划')
      return { path, text }
    } finally {
      closeSync(fd)
    }
  }
  function create(text) {
    const ref = {
      id: randomUUID(),
      hash: digest(text),
      created: Date.now(),
      documents: [],
    }
    const dir = join(root(), ref.id)
    mkdirSync(dir, { mode: 0o700 })
    writeFileSync(join(dir, 'plan.md'), text, { flag: 'wx', mode: 0o400 })
    return ref
  }
  // Write each public report and verdict once. Never overwrite an earlier round.
  function append(ref, kind, text) {
    if (!['report', 'review'].includes(kind) || !text)
      throw Error('计划文件不可用')
    read(ref)
    const round =
      ref.documents.filter((doc) => doc.name.startsWith(kind + '-')).length + 1
    const name = kind + '-' + String(round).padStart(2, '0') + '.md'
    const path = join(directory(ref), name)
    writeFileSync(path, text, { flag: 'wx', mode: 0o400 })
    ref.documents.push({ name, hash: digest(text) })
    return name
  }
  function remove(ref) {
    const dir = directory(ref)
    const names = publicPlan(ref).names
    // Refuse the entire cleanup before deleting anything if a file changed
    // or the user added content. Never recurse into an unknown directory.
    if (readdirSync(dir).length !== names.length)
      throw Error('计划目录已变化，未清理')
    const paths = names.map((name) => read(ref, name).path)
    for (const path of paths) unlinkSync(path)
    rmdirSync(dir)
  }
  return { create, read, append, remove }
}
