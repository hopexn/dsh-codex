import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { rmdir } from 'node:fs/promises'
import { devNull, homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { gitClient } from './changes.js'
import { createWorktree, readCommand } from './commands.js'

const exec = promisify(execFile)
const hash = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const safePath = (path) =>
  typeof path === 'string' &&
  isAbsolute(path) &&
  !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path)

function directory(path) {
  const stat = lstatSync(path, { bigint: true })
  if (!stat.isDirectory() || realpathSync(path) !== path) throw Error()
  return [stat.dev, stat.ino, stat.birthtimeNs].join('-')
}

function metadataLine(file) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 8192) throw Error()
  const line = readFileSync(file, 'utf8').replace(/\r?\n$/, '')
  if (!line || /[\r\n\0]/.test(line)) throw Error()
  return line
}

function pointer(file, prefix = '') {
  const line = metadataLine(file)
  if (!line.startsWith(prefix) || line.length === prefix.length) throw Error()
  return resolve(dirname(file), line.slice(prefix.length))
}

function readHead(dir) {
  const head = metadataLine(join(dir, 'HEAD'))
  if (!hash.test(head) && !/^ref: refs\/heads\/\S+$/.test(head)) throw Error()
  return head
}

// Validate both directions of Git's registration, including relative links.
// A folder name or a stale entry in the plugin index is never authorization.
function registration(path) {
  const identity = directory(path)
  const marker = join(path, '.git')
  if (lstatSync(marker).isDirectory()) {
    directory(marker)
    readHead(marker)
    return { common: marker, identity }
  }
  const admin = pointer(marker, 'gitdir: ')
  directory(admin)
  readHead(admin)
  const common = pointer(join(admin, 'commondir'))
  directory(common)
  if (
    dirname(admin) !== join(common, 'worktrees') ||
    pointer(join(admin, 'gitdir')) !== marker
  )
    throw Error()
  return { common, admin, identity }
}

async function repository(options) {
  try {
    const { cwd } = options
    if (!safePath(cwd)) throw Error()
    const { common } = registration(cwd)
    const { git } = await gitClient(options)
    const root = await git(['rev-parse', '--show-toplevel'])
    if (root.toString().replace(/\r?\n$/, '') !== cwd) throw Error()
    const output = await git(['worktree', 'list', '--porcelain', '-z'])
    const rows = []
    for (const record of output.toString().split('\0\0')) {
      const [first, ...fields] = record.split('\0')
      if (!first.startsWith('worktree ')) continue
      const path = first.slice(9)
      if (!safePath(path)) continue
      const head = fields.find((f) => f.startsWith('HEAD '))?.slice(5)
      const branch = fields.find((f) => f.startsWith('branch refs/heads/'))
      rows.push({
        path,
        head: hash.test(head) && !/^0+$/.test(head) ? head : '',
        branch: branch?.slice('branch refs/heads/'.length),
        detached: fields.includes('detached'),
        locked: fields.some((f) => /^locked(?: |$)/.test(f)),
        missing: fields.some((f) => /^prunable(?: |$)/.test(f)),
      })
    }
    if (!rows.some((row) => row.path === cwd)) throw Error()
    return { common, rows, git }
  } catch {
    throw Error('请在已登记的 Git 仓库根目录查看工作树。')
  }
}

// Only offer local heads. Resolve names against this list again on creation,
// never interpret a client-supplied string as a Git revision or checkout path.
async function localBranches(git) {
  const output = await git([
    'for-each-ref',
    '--sort=refname',
    '--format=%(objectname) %(refname:strip=2)',
    'refs/heads/',
  ])
  return output
    .toString()
    .split('\n')
    .flatMap((line) => {
      const [head, name] = line.split(' ')
      return hash.test(head) && name ? [{ name, head }] : []
    })
}

// Git alone does not protect ignored files or shells still using the checkout.
// Only lsof's unambiguous "no matches" is accepted, including on timeout.
async function ensureIdle(path) {
  const lsof = ['/usr/sbin/lsof', '/usr/bin/lsof'].find(existsSync)
  if (lsof) {
    try {
      await exec(lsof, ['-nP', '-Fp', '+D', path], { timeout: 8000 })
      throw Error('busy')
    } catch (err) {
      if (err.code === 1 && !err.stdout && !err.stderr) return
      if (err.message === 'busy' || err.stdout)
        throw Error('有进程正在使用工作树，请先关闭终端或后台服务。')
    }
  }
  throw Error('无法通过 lsof 核实工作树是否空闲，已取消清理。')
}

// The patch preview limit does not apply to the size of a repository. Stream
// index tags without buffering names. Only an ordinary tracked entry starts
// with uppercase H; lowercase tags and S can hide local changes from status.
function checkIndex({ cwd, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'git',
      [
        '--no-pager',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.hooksPath=' + devNull,
        'ls-files',
        '-v',
        '-z',
      ],
      {
        cwd,
        timeout: 30000,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          PATH: env.PATH,
          HOME: env.HOME,
          SystemRoot: env.SystemRoot,
          XDG_CONFIG_HOME: env.XDG_CONFIG_HOME,
          GIT_OPTIONAL_LOCKS: '0',
          GIT_NO_LAZY_FETCH: '1',
          GIT_ALLOW_PROTOCOL: '',
          GIT_TERMINAL_PROMPT: '0',
        },
      },
    )
    let start = true
    let clean = true
    const fail = () => {
      clean = false
    }
    child.on('error', reject)
    child.stderr.on('data', fail).on('error', fail)
    child.stdout.on('error', fail).on('data', (chunk) => {
      for (let pos = 0; pos < chunk.length && clean;) {
        if (start && chunk[pos] !== 0x48) return fail()
        const end = chunk.indexOf(0, pos)
        start = end !== -1
        if (!start) break
        pos = end + 1
      }
    })
    child.on('close', (code) => {
      if (code === 0 && start && clean) resolve()
      else reject(Error())
    })
  })
}

async function checkClean(git, entry) {
  const status = await git([
    'status',
    '--porcelain=v1',
    '-z',
    '--ignored=matching',
    '--untracked-files=all',
    '--ignore-submodules=none',
  ])
  if (
    status.length ||
    readHead(entry.admin) !== entry.base ||
    [
      'index.lock',
      'HEAD.lock',
      'MERGE_HEAD',
      'CHERRY_PICK_HEAD',
      'REVERT_HEAD',
      'rebase-apply',
      'rebase-merge',
      'sequencer',
      'BISECT_START',
    ].some((name) => existsSync(join(entry.admin, name)))
  )
    throw Error()
}

async function ensureClean(options, entry) {
  try {
    const { git } = await gitClient(options, undefined, 60000)
    await checkClean(git, entry)
    await checkIndex(options)
    const refs = await git([
      'for-each-ref',
      '--count=1',
      '--contains=' + entry.base,
      '--format=%(refname)',
      'refs/heads',
      'refs/remotes',
    ])
    if (!refs.length) throw Error()
    return git
  } catch {
    throw Error(
      '无法确认工作树干净且提交已保留。请检查改动、未跟踪及忽略文件和 Git 状态。',
    )
  }
}

export function createWorktrees(historyFile, env) {
  const file =
    historyFile &&
    (basename(historyFile) === 'sessions.json'
      ? join(dirname(historyFile), 'worktrees.json')
      : historyFile + '.worktrees.json')
  const entries = new Map()
  const removing = new Set()
  let warning = ''
  if (file) {
    try {
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.size > 1024 * 1024) throw Error()
      const rows = JSON.parse(readFileSync(file, 'utf8'))
      if (!Array.isArray(rows)) throw Error()
      for (const row of rows) {
        if (safePath(row?.path) && safePath(row.origin) && hash.test(row.base))
          entries.set(row.path, row)
      }
    } catch (err) {
      if (err.code !== 'ENOENT')
        warning = '无法读取工作树索引，已暂停创建和清理。'
    }
  }
  function save() {
    if (!file) return
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      const tmp = file + '.' + randomUUID()
      writeFileSync(tmp, JSON.stringify([...entries.values()]), {
        flag: 'wx',
        mode: 0o600,
      })
      renameSync(tmp, file)
    } catch {
      warning = '无法保存工作树索引，请在 DSH 中手动登记需要保留的目录。'
    }
  }
  function valid(entry, roots) {
    try {
      const { path, origin } = entry
      if (!roots.has(origin)) return false
      const base = join(
        realpathSync(env.HOME || homedir()),
        '.codex',
        'worktrees',
      )
      if (
        dirname(dirname(path)) !== base ||
        !/^dsh-[a-zA-Z0-9]{6}$/.test(basename(dirname(path))) ||
        basename(path) !== basename(origin)
      )
        return false
      const { identity, common, admin } = registration(path)
      return (
        !!admin &&
        admin === entry.admin &&
        identity === entry.identity &&
        common === registration(origin).common
      )
    } catch {
      return false
    }
  }
  function extend(roots) {
    const projects = new Set(roots)
    for (const entry of entries.values())
      if (!removing.has(entry.path) && valid(entry, roots))
        projects.add(entry.path)
    return [...projects].filter((path) => !removing.has(path))
  }
  async function handle(options, body, roots, busy, authorized) {
    const { cwd } = options
    const { action, target } = body
    const writing = action === 'worktree' || action === 'worktreeRemove'
    if (writing && warning) throw Error(warning)
    const { common, rows, git } = await repository(options)
    const allowed = new Set(extend(roots()))
    if (!allowed.has(cwd)) throw Error('项目已不可用')
    if (writing && (!authorized() || body.confirm !== true))
      throw Error('请先确认操作并启用项目写入权限。')
    if (action === 'worktree') {
      const origin = roots().has(cwd) ? cwd : entries.get(cwd)?.origin
      let base
      if (body.baseBranch !== undefined || body.baseHead !== undefined) {
        const source =
          body.baseBranch === null
            ? rows.find((row) => row.path === cwd && row.detached)
            : (await localBranches(git)).find(
                (row) => row.name === body.baseBranch,
              )
        if (!source?.head || source.head !== body.baseHead)
          throw Error('分支或提交已变化，请重新选择工作树的起点。')
        base = source.head
      }
      if (!authorized() || !extend(roots()).includes(cwd))
        throw Error('项目或任务状态已变化，请重新选择。')
      const path = await createWorktree(options, base)
      try {
        const { identity, admin } = registration(path)
        const row = (await repository(options)).rows.find(
          (r) => r.path === path,
        )
        const entry = { path, origin, identity, admin, base: row.head }
        if (!row.detached || !row.head || !valid(entry, roots())) throw Error()
        entries.set(path, entry)
        save()
        return { path, warning }
      } catch {
        throw Error('工作树已创建但无法核实登记，请在 Git 中检查。')
      }
    }
    for (const row of rows) {
      const entry = entries.get(row.path)
      row.managed = !!entry && valid(entry, roots())
      row.available = false
      if (!row.missing && allowed.has(row.path)) {
        try {
          row.available = registration(row.path).common === common
        } catch {
          row.missing = true
        }
      }
      if (row.managed && row.available) {
        row.origin = entry.origin
        row.base = entry.base
        row.changedHead = row.head !== entry.base || !row.detached
        row.busy = busy(row.path)
        row.removable =
          !warning &&
          !row.busy &&
          !row.locked &&
          !row.changedHead &&
          cwd === entry.origin &&
          !roots().has(row.path)
      }
    }
    if (action === 'worktrees')
      return {
        rows,
        warning,
        ...(body.branches === true && { branches: await localBranches(git) }),
      }
    const row = rows.find((r) => r.path === target)
    if (!row?.available)
      throw Error('请先在 DSH 登记此工作树，再从当前仓库打开。')
    if (action === 'worktreeOpen') return { path: row.path }
    const local = { ...options, cwd: row.path }
    if (action === 'worktreeDiff') return readCommand('diff', local)
    if (action !== 'worktreeRemove' || !row.removable || body.head !== row.head)
      throw Error('仅可从原项目清理本插件创建、未切换提交且空闲的工作树。')
    const entry = entries.get(target)
    removing.add(target)
    try {
      const git = await ensureClean(local, entry)
      await ensureIdle(target)
      const latest = await repository(options)
      const current = latest.rows.find((r) => r.path === target)
      try {
        // The process scan can take seconds. Recheck files immediately before
        // removal. Do not use --exclude-standard: ignored files matter here.
        await checkClean(git, entry)
        const extra = await git(['ls-files', '--others', '--directory', '-z'])
        if (extra.length || readHead(entry.admin) !== entry.base) throw Error()
      } catch {
        throw Error('工作树中存在额外文件或状态已改变，已取消清理。')
      }
      if (
        !authorized() ||
        !valid(entry, roots()) ||
        roots().has(target) ||
        busy(target) ||
        !current?.detached ||
        current.head !== entry.base ||
        current.locked ||
        current.missing
      )
        throw Error('工作树状态已改变，请刷新后重试。')
      try {
        await latest.git(['worktree', 'remove', '--', target])
      } catch {
        throw Error('Git 未能安全移除工作树，请检查锁定状态及未保存的文件。')
      }
      entries.delete(target)
      save()
      // Never recursively delete anything outside Git's own removal operation.
      await rmdir(dirname(target)).catch(() => {})
      return { removed: target, warning }
    } finally {
      removing.delete(target)
    }
  }
  function gitRoot(path, root, roots) {
    const entry = entries.get(path)
    return !!entry && valid(entry, roots) && registration(path).common === root
  }
  return { extend, handle, gitRoot }
}
