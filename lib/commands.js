import { visibleThread } from './history.js'
import { installedPlugins } from './plugins.js'
import { sandboxFor } from './access.js'
import { gitClient, maxPatch, recentCommits } from './changes.js'
import { lstat, mkdir, mkdtemp, realpath, rmdir } from 'node:fs/promises'
import { devNull, homedir } from 'node:os'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import { openServer } from './app-server.js'

const maxNewFiles = 40

async function projectFile(cwd, name, directory = false) {
  if (
    typeof name !== 'string' ||
    !name ||
    isAbsolute(name) ||
    /(^|[\\/])(?:\.\.?|\.git)(?:[\\/]|$)/i.test(name)
  )
    return
  const path = resolve(cwd, name)
  if (!path.startsWith(cwd.endsWith(sep) ? cwd : cwd + sep)) return
  try {
    if ((await realpath(path)) !== path) return
    const stat = await lstat(path)
    if (directory ? stat.isDirectory() : stat.isFile()) return stat
  } catch {
    // Files can disappear after Git or Codex enumerates them.
  }
}

// Restrict both the tracked diff and the untracked file list to the DSH project,
// even if it is only one subdirectory of a larger checkout.
async function workspaceDiff({ cwd, env = process.env }) {
  let truncated = false
  const { git, deadline } = await gitClient({ cwd, env }, () => {
    truncated = true
  })
  const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD'], {
    allowOne: true,
  })
  // An unborn branch has no HEAD. Ask Git for its empty tree in the repo's
  // object format, without writing an object or touching the real index.
  const base = head.length
    ? head
    : await git(['hash-object', '-t', 'tree', devNull])
  const diffArgs = [
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    '--relative',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    '--submodule=short',
    '--ignore-submodules=dirty',
  ]
  const tracked = await git([...diffArgs, base.toString().trim(), '--', '.'], {
    partial: true,
  })
  const chunks = [tracked]
  let remaining = maxPatch - tracked.length
  if (!truncated) {
    const files = await git(
      ['ls-files', '-z', '--others', '--exclude-standard', '--', '.'],
      { partial: true },
    )
    // Drop any incomplete path at the output limit. Never follow links,
    // recurse into nested repositories, or open pipes and devices.
    const names = files.toString().split('\0').slice(0, -1)
    if (names.length > maxNewFiles) truncated = true
    for (const name of names.slice(0, maxNewFiles)) {
      if (remaining <= 0 || Date.now() >= deadline) {
        truncated = true
        break
      }
      const stat = await projectFile(cwd, name)
      if (!stat || stat.size > maxPatch) {
        truncated = true
        continue
      }
      // --no-index uses status 1 to report that the two sides differ.
      const patch = await git(
        [...diffArgs, '--no-index', '--', devNull, name === '-' ? './-' : name],
        {
          allowOne: true,
          partial: true,
        },
      )
      if (patch.length > remaining) truncated = true
      chunks.push(patch.subarray(0, remaining))
      remaining -= patch.length
    }
  }
  return { diff: Buffer.concat(chunks).toString('utf8'), truncated }
}

async function withServer(options, failure, action) {
  const server = openServer(options)
  try {
    return await action(server)
  } catch {
    // Errors may contain CLI configuration or private paths.
    throw Error(failure)
  } finally {
    await server.close()
  }
}

export async function readCommand(command, options) {
  const { cwd } = options
  if (command === 'commits') return recentCommits(options)
  if (command === 'diff') {
    try {
      return await workspaceDiff(options)
    } catch {
      throw Error('无法读取工作区差异，请检查 Git 和当前项目的仓库状态。')
    }
  }
  if (command === 'mention') {
    const query = typeof options.query === 'string' ? options.query.trim() : ''
    if (!query) return { files: [] }
    if (query.length > 256) throw Error('请输入 256 个字符以内的文件名。')
    return withServer(options, '无法搜索当前项目的文件。', async (server) => {
      const result = await server.call('fuzzyFileSearch', {
        roots: [cwd],
        query,
      })
      const files = new Set()
      for (const item of result.files.slice(0, 150)) {
        if (
          item?.root !== cwd ||
          !['file', 'directory'].includes(item.match_type)
        )
          continue
        const directory = item.match_type === 'directory'
        if (
          !/[\r\n]/.test(item.path) &&
          (await projectFile(cwd, item.path, directory))
        )
          files.add(item.path + (directory ? '/' : ''))
        if (files.size === 30) break
      }
      return { files: [...files] }
    })
  }
  if (command === 'plugins') {
    return withServer(
      options,
      '无法读取已安装插件，请检查 Codex CLI 版本。',
      async (server) => {
        const plugins = await installedPlugins(server, cwd)
        return { plugins }
      },
    )
  }
  if (command === 'skills') {
    return withServer(
      options,
      '无法读取当前项目的技能列表。',
      async (server) => {
        const result = await server.call('skills/list', {
          cwds: [cwd],
          forceReload: true,
        })
        const entry = result.data.find((item) => item.cwd === cwd)
        const skills = entry.skills
          .filter((s) => typeof s?.name === 'string' && s.name.trim())
          .map((s) => ({
            name: s.name,
            description: typeof s.description === 'string' ? s.description : '',
            enabled: s.enabled !== false,
          }))
        return { skills }
      },
    )
  }
  if (command === 'mcp') {
    return withServer(options, '无法读取 MCP 服务配置。', async (server) => {
      // Reading the merged config does not require starting MCP servers.
      const { config } = await server.call('config/read', {
        cwd,
        includeLayers: false,
      })
      const servers = Object.entries(config.mcp_servers || {})
        .filter(([, value]) => value && typeof value === 'object')
        .map(([name, value]) => ({ name, enabled: value.enabled !== false }))
      return { servers }
    })
  }
  throw Error('无效指令')
}

async function checkSource(server, threadId, cwd) {
  const { thread } = await server.call('thread/read', {
    threadId,
    includeTurns: false,
  })
  if (thread?.id !== threadId || thread.cwd !== cwd)
    throw Error('会话与当前项目不匹配')
}

// Find the requested history boundary without loading tool output. Forking at
// an inclusive lastTurnId avoids rolling back the original conversation.
async function forkBoundary(server, threadId, beforeTurnId, afterTurnId) {
  const target = beforeTurnId ?? afterTurnId
  if (target == null) return undefined
  if (
    typeof target !== 'string' ||
    !target ||
    target.length > 256 ||
    (beforeTurnId != null && afterTurnId != null)
  )
    throw Error('无效的会话轮次')
  let cursor,
    found = false
  for (let page = 0; page < 100; page++) {
    const result = await server.call('thread/turns/list', {
      threadId,
      cursor,
      limit: 100,
      sortDirection: 'desc',
      itemsView: 'notLoaded',
    })
    for (const turn of result.data) {
      if (found || turn.id === target) {
        if (!turn.id || turn.status === 'inProgress')
          throw Error('无法从进行中的轮次创建分支')
        if (found || afterTurnId != null) return turn.id
        found = true
      }
    }
    if (!result.nextCursor) {
      if (found) return null // Editing the first turn starts a fresh chat.
      break
    }
    cursor = result.nextCursor
  }
  throw Error('未找到指定的会话轮次')
}

export function forkThread(
  options,
  threadId,
  write,
  { beforeTurnId, afterTurnId, sourceCwd = options.cwd } = {},
) {
  return withServer(
    { ...options, experimentalApi: true },
    '无法在当前项目和权限下创建会话分支。',
    async (server) => {
      await checkSource(server, threadId, sourceCwd)
      const lastTurnId = await forkBoundary(
        server,
        threadId,
        beforeTurnId,
        afterTurnId,
      )
      if (lastTurnId === null) return null
      const fork = await server.call(
        'thread/fork',
        {
          threadId,
          lastTurnId,
          deferGoalContinuation: true,
          cwd: options.cwd,
          excludeTurns: true,
          sandbox: sandboxFor(write).mode,
          approvalPolicy: 'never',
        },
        30000,
      )
      const { thread } = fork
      if (
        typeof thread?.id !== 'string' ||
        !/^[a-zA-Z0-9_-]{8,100}$/.test(thread.id) ||
        thread.id === threadId ||
        (thread.forkedFromId && thread.forkedFromId !== threadId) ||
        fork.cwd !== options.cwd ||
        thread.cwd !== options.cwd ||
        fork.approvalPolicy !== 'never' ||
        fork.sandbox?.type !== sandboxFor(write).type
      )
        throw Error('分支校验失败')
      if (lastTurnId) {
        // Older servers may ignore unknown parameters. Never resend a prompt
        // with the wrong context even if the fork request itself succeeded.
        const { data } = await server.call('thread/turns/list', {
          threadId: thread.id,
          limit: 1,
          sortDirection: 'desc',
          itemsView: 'notLoaded',
        })
        if (data[0]?.id !== lastTurnId) throw Error('分支轮次不匹配')
      }
      // Deferral alone lasts only until the first explicit turn. Keep the
      // source thread's goal untouched and pause a running copy in the fork.
      if (thread.cliVersion) {
        const { goal } = await server
          .call('thread/goal/get', {
            threadId: thread.id,
          })
          .catch((error) => {
            if (
              /method not found|unknown method|unsupported method/i.test(
                error.message,
              )
            )
              return {}
            throw error
          })
        if (goal?.status === 'active') {
          const paused = await server.call('thread/goal/set', {
            threadId: thread.id,
            status: 'paused',
            origin: 'automatic',
          })
          if (paused.goal?.status !== 'paused') throw Error('无法暂停分支目标')
        }
      }
      return thread.id
    },
  )
}

export async function changeHistory(
  options,
  threadId,
  action,
  { failedStart = false } = {},
) {
  const failures = {
    archive: '无法归档当前会话。',
    unarchive: '无法解归档，请刷新归档列表后重试。',
    delete: '无法删除会话。CLI 未确认删除，已保留面板记录。',
  }
  if (!Object.hasOwn(failures, action)) throw Error('无效的会话操作')
  const server = openServer({ ...options, experimentalApi: true })
  const source = { thread: threadId, project: options.cwd }
  try {
    const row = await visibleThread(server, source, action === 'unarchive')
    if (!row) {
      if (action !== 'unarchive' && (await visibleThread(server, source, true)))
        return { alreadyArchived: true }
      // A failed launch can allocate a thread ID without ever persisting
      // a rollout. Only discard that stale panel record on a specific reply
      // from a metadata-only read. Never delete an unverified CLI thread.
      if (action === 'delete' && failedStart) {
        try {
          await server.call('thread/read', { threadId, includeTurns: false })
        } catch (error) {
          if (
            error.message === 'thread not loaded: ' + threadId ||
            error.message === 'no rollout found for thread id ' + threadId
          )
            return { missing: true }
          throw error
        }
      }
      return { error: '无法在当前账号和项目中找到该会话，请刷新列表。' }
    }
    if (row.status?.type === 'active')
      return { error: '此会话仍在运行，请等待任务结束。' }
    await server.call('thread/' + action, { threadId })
    return action === 'unarchive'
      ? { title: (row.name || row.preview || 'Codex 会话').slice(0, 80) }
      : {}
  } catch (error) {
    if (
      action === 'delete' &&
      /method not found|unknown method|unsupported method/i.test(error.message)
    )
      throw Error('无法删除会话。当前 CLI 不支持删除，请更新 Codex CLI。')
    throw Error(failures[action])
  } finally {
    await server.close()
  }
}

export function renameThread(options, threadId, name) {
  return withServer(options, '无法重命名当前会话。', async (server) => {
    await checkSource(server, threadId, options.cwd)
    await server.call('thread/name/set', { threadId, name })
  })
}

// Each task starts in a new detached checkout. No existing paths, branches or
// uncommitted edits are moved. A subdirectory project cannot expand its scope
// to the rest of a checkout through this command.
export async function createWorktree(options, base) {
  let container
  try {
    const { cwd, env = process.env } = options
    const { git } = await gitClient(options, undefined, 60000)
    const root = await git(['rev-parse', '--show-toplevel'])
    if (root.toString().trimEnd() !== cwd || (await realpath(cwd)) !== cwd)
      throw Error('not a repository root')
    const commit = await git([
      'rev-parse',
      '--verify',
      (base ?? 'HEAD') + '^{commit}',
    ])
    let dir = await realpath(env.HOME || homedir())
    for (const name of ['.codex', 'worktrees']) {
      dir = join(dir, name)
      await mkdir(dir, { mode: 0o700 }).catch((error) => {
        if (error.code !== 'EEXIST') throw error
      })
      if ((await realpath(dir)) !== dir || !(await lstat(dir)).isDirectory())
        throw Error('unsafe worktree directory')
    }
    container = await mkdtemp(join(dir, 'dsh-'))
    const path = join(container, basename(cwd))
    await git([
      'worktree',
      'add',
      '--detach',
      '--',
      path,
      commit.toString().trim(),
    ])
    if ((await realpath(path)) !== path) throw Error('invalid checkout')
    return path
  } catch {
    // Only remove the empty container we allocated. A non-empty checkout or
    // Git-owned metadata must be left intact if the command was interrupted.
    if (container) await rmdir(container).catch(() => {})
    throw Error(
      '无法创建工作树，请选择已提交过的 Git 仓库根目录，并检查写入权限。',
    )
  }
}
