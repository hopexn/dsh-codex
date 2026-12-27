import { execFile } from 'node:child_process'
import { lstat, realpath } from 'node:fs/promises'
import { devNull } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { accessMode } from './access.js'

const exec = promisify(execFile)
export const maxPatch = 300000

export async function gitClient(
  { cwd, env = process.env },
  onTruncate,
  timeoutMs = 10000,
) {
  const gitEnv = {
    PATH: env.PATH,
    LC_ALL: 'C',
    HOME: env.HOME,
    SystemRoot: env.SystemRoot,
    XDG_CONFIG_HOME: env.XDG_CONFIG_HOME,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0',
  }
  const flags = [
    '--no-pager',
    '-c',
    'core.fsmonitor=false',
    '-c',
    'core.quotePath=false',
    '-c',
    'core.hooksPath=' + devNull,
    '-c',
    'submodule.recurse=false',
    '-c',
    'apply.ignoreWhitespace=false',
  ]
  const deadline = Date.now() + timeoutMs
  async function git(
    args,
    { allowOne = false, partial = false, input, exact } = {},
  ) {
    const timeout = deadline - Date.now()
    if (timeout <= 0) throw Error('timeout')
    try {
      const pending = exec('git', [...flags, ...args], {
        cwd,
        env: gitEnv,
        timeout,
        maxBuffer: maxPatch,
        encoding: null,
      })
      if (input != null) {
        // A rejected patch can close the pipe before all input is written.
        pending.child.stdin.on('error', () => {})
        pending.child.stdin.end(input)
      }
      const { stdout, stderr } = await pending
      if (
        exact &&
        /^(?:Hunk .* \(offset |Skipped patch|warning:)/m.test(stderr.toString())
      )
        throw Error('patch did not match exactly')
      return stdout
    } catch (error) {
      if (allowOne && error.code === 1) return error.stdout
      if (
        partial &&
        error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' &&
        error.stdout.length === maxPatch
      ) {
        onTruncate()
        return error.stdout
      }
      throw error
    }
  }

  // Git can run clean filters from .gitattributes even with --no-ext-diff.
  // Request names only, and disable them for diff, apply and worktree checkout.
  const filters = await git(
    [
      'config',
      '--null',
      '--name-only',
      '--get-regexp',
      '^filter\\..*\\.(clean|smudge|process|required)$',
    ],
    { allowOne: true },
  )
  for (const key of filters.toString().split('\0')) {
    if (key)
      flags.push('-c', key + (key.endsWith('.required') ? '=false' : '='))
  }
  return { git, deadline }
}

export const validCommit = (value) =>
  typeof value === 'string' && /^[a-f0-9]{7,64}$/i.test(value)

// Resolve an object id, never a user-supplied rev expression or a branch
// whose name merely looks like a short hexadecimal prefix.
export async function resolveCommit(options, value) {
  try {
    if (!validCommit(value)) throw Error()
    const { git } = await gitClient(options)
    const prefix = value.toLowerCase()
    const sha = (await git(['rev-parse', '--disambiguate=' + prefix]))
      .toString()
      .trim()
    if (
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) ||
      !sha.startsWith(prefix) ||
      (await git(['cat-file', '-t', sha])).toString().trim() !== 'commit'
    )
      throw Error()
    return sha
  } catch {
    throw Error('未找到唯一的本地提交，请检查提交哈希。')
  }
}

export async function recentCommits(options) {
  try {
    const { git } = await gitClient(options)
    const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD'], {
      allowOne: true,
    })
    if (!head.length) return { commits: [] }
    const data = await git([
      'log',
      '-30',
      '--no-show-signature',
      '-z',
      '--format=%H%x00%cs%x00%<(240,trunc)%s',
      'HEAD',
      '--',
      '.',
    ])
    const parts = data.toString().split('\0')
    const commits = []
    for (let i = 0; i + 2 < parts.length; i += 3) {
      if (!validCommit(parts[i])) throw Error()
      commits.push({
        sha: parts[i],
        date: parts[i + 1],
        subject: parts[i + 2].trimEnd(),
      })
    }
    return { commits }
  } catch {
    throw Error('无法读取当前项目的提交记录。')
  }
}

function requirePatch(valid) {
  if (!valid) throw Error('unsupported patch')
}

// Compare the same way when checking a split proposal and its actual diff.
// A file and a directory with that name cannot be checked out together.
export const pathKey = (path) => path.normalize('NFC').toLowerCase()
export const overlaps = (left, right) =>
  left === right || left.startsWith(right + '/') || right.startsWith(left + '/')

// Accept a deliberately small subset of unified text patches. Rebuild the
// headers from the two validated paths. Never forward arbitrary Git metadata
// (moves, mode changes, gitlinks, symlinks or binary patches) to a write.
export function textPatch(text, selected) {
  requirePatch(
    text && Buffer.byteLength(text) <= maxPatch && !text.includes('\0'),
  )
  const lines = text.replace(/\n$/, '').split('\n')
  const files = []
  const output = []
  let selection
  const seen = new Set()
  let index = 0
  while (index < lines.length) {
    const header = lines[index].startsWith('diff --git ')
      ? lines[index++]
      : null
    const mode = /^(?:new file|deleted file) mode 100644$/.test(lines[index])
      ? lines[index++]
      : null
    if (/^index [a-f0-9]+\.\.[a-f0-9]+(?: 100(?:644|755))?$/.test(lines[index]))
      index++
    const old = /^--- (.+?)\t?$/.exec(lines[index++])?.[1]
    const next = /^\+\+\+ (.+?)\t?$/.exec(lines[index++])?.[1]
    const add = old === '/dev/null'
    const remove = next === '/dev/null'
    const name = (add ? next : old)?.slice(2)
    requirePatch(
      name &&
        (add || old === 'a/' + name) &&
        (remove || next === 'b/' + name) &&
        !(add && remove) &&
        !/[\x00-\x1f\x7f\\:"\p{Cf}]/u.test(name) &&
        !name
          .split('/')
          .some(
            (part) =>
              !part || /[. ]$/.test(part) || /^(?:\.git|git~\d+)$/i.test(part),
          ),
    )
    const normalized = pathKey(name)
    requirePatch(!seen.has(normalized) && files.length < 100)
    seen.add(normalized)
    files.push(name)
    const canonical = 'diff --git a/' + name + ' b/' + name
    requirePatch(!header || header === canonical)
    const start = output.length
    output.push(canonical)
    const fileMode = add
      ? 'new file mode 100644'
      : remove
        ? 'deleted file mode 100644'
        : null
    requirePatch(!mode || mode === fileMode)
    if (fileMode) output.push(fileMode)
    output.push('--- ' + old, '+++ ' + next)

    // Respect hunk lengths. A source line starting with "--" or "++" can
    // otherwise be misread as a file header.
    let hunks = 0
    while (lines[index]?.startsWith('@@ ')) {
      const match = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(lines[index])
      requirePatch(match)
      output.push(lines[index++])
      let before = Number(match[1] ?? 1)
      let after = Number(match[2] ?? 1)
      requirePatch(before + after > 0)
      while (before || after) {
        const line = lines[index++]
        requirePatch(line && ' +-'.includes(line[0]))
        if (line[0] !== '+') before--
        if (line[0] !== '-') after--
        requirePatch(before >= 0 && after >= 0)
        output.push(line)
        if (lines[index] === '\\ No newline at end of file')
          output.push(lines[index++])
      }
      hunks++
    }
    requirePatch(hunks)
    if (name === selected) selection = output.slice(start)
  }
  // Parse and validate the complete original before picking a single block.
  // Never interpret a client string as a patch, Git option or pathspec.
  if (selected !== undefined) {
    requirePatch(selection)
    return { files: [selected], input: selection.join('\n') + '\n' }
  }
  return { files, input: output.join('\n') + '\n' }
}

async function checkFile(cwd, file, newFolders) {
  const target = join(cwd, file)
  // Require existing, canonical directories, even for a newly-created file.
  // Reject nested checkouts rather than editing another project's worktree.
  let parent = dirname(target)
  if (newFolders) {
    while (parent !== cwd) {
      const node = await lstat(parent).catch((err) => {
        if (err.code !== 'ENOENT') throw err
      })
      if (node) break
      parent = dirname(parent)
    }
  }
  requirePatch((await realpath(parent)) === parent)
  while (parent !== cwd) {
    const marker = await lstat(join(parent, '.git')).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    requirePatch(!marker)
    parent = dirname(parent)
  }
  const stat = await lstat(target).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (stat)
    requirePatch(
      stat.isFile() && stat.nlink === 1 && (await realpath(target)) === target,
    )
}

export async function changePatch(
  options,
  session,
  key,
  { undo = true, check = true, file } = {},
) {
  if (!accessMode(session.write)) throw Error('请先允许修改项目。')
  if (
    options.cwd !== session.project ||
    typeof undo !== 'boolean' ||
    typeof check !== 'boolean' ||
    typeof key !== 'string' ||
    !key ||
    ['running', 'stopping'].includes(session.status)
  )
    throw Error('当前会话无法修改文件。')
  const message = session.messages?.find(
    (m) => m.kind === '差异' && m.key === key,
  )
  if (!message) throw Error('未找到本轮差异，请重新打开会话。')
  return applyTextPatch(options, message.text, { file, undo, check })
}

// Only accept a host-owned turn or a fresh diff from a registered worktree.
export async function applyTextPatch(
  options,
  text,
  {
    file,
    undo = false,
    check = true,
    merging = false,
    valid = () => true,
  } = {},
) {
  try {
    const { files, input } = textPatch(text, file)
    const { cwd } = options
    requirePatch((await realpath(cwd)) === cwd)
    const { git } = await gitClient(options)
    const [root, prefix, end] = (
      await git(['rev-parse', '--show-toplevel', '--show-prefix'])
    )
      .toString()
      .split('\n')
    requirePatch(
      root && end === '' && join(root, prefix).replace(/\/$/, '') === cwd,
    )
    const args = ['apply', '-p1', '--whitespace=nowarn']
    if (prefix) args.push('--directory=' + prefix)
    if (undo) args.push('--reverse')
    const numstat = await git([...args, '--numstat', '-z', '-'], { input })
    const paths = new Set(
      numstat
        .toString()
        .split('\0')
        .slice(0, -1)
        .map((row) => row.replace(/^\d+\t\d+\t/, '')),
    )
    requirePatch(
      paths.size === files.length &&
        files.every((file) => paths.has(prefix + file)),
    )
    for (const file of files) await checkFile(cwd, file, merging)
    if (merging) {
      requirePatch(!prefix && valid())
      const dirty = await dirtyPaths(git, files)
      requirePatch(dirty.size === 0)
    }
    // Repeat the complete preflight on confirmation. Never pass --reject,
    // --3way, or --index. A conflict must not update the other files.
    await git([...args, '--check', '--verbose', '-'], { input, exact: true })
    if (!check) {
      if (merging) await requireBase(git, merging)
      requirePatch(valid())
      await git([...args, '-'], { input })
    }
    return { files, undo, check }
  } catch {
    throw Error('无法安全应用差异，请检查 Git、文件冲突、路径和补丁格式。')
  }
}

export async function requireBase(git, base) {
  const head = (await git(['rev-parse', '--verify', 'HEAD'])).toString().trim()
  const ref = (
    await git(['symbolic-ref', '--quiet', 'HEAD'], { allowOne: true })
  )
    .toString()
    .trim()
  if (
    !base ||
    head !== base.head ||
    ref !== (base.branch ? 'refs/heads/' + base.branch : '')
  )
    throw Error('主工作区的分支或提交已变化，请在 Git 中核对。')
}

// Limit this query to the selected paths. Other uncommitted changes and
// staged files should be left alone. Include ignored and hidden index entries.
export async function dirtyPaths(git, files) {
  const dirty = new Set()
  if (!files.length) return dirty
  const status = await git([
    '--literal-pathspecs',
    'status',
    '--porcelain=v1',
    '-z',
    '--no-renames',
    '--ignored=matching',
    '--untracked-files=all',
    '--ignore-submodules=none',
    '--',
    ...files,
  ])
  for (const row of status.toString().split('\0'))
    if (row) dirty.add(row.slice(3))
  const tracked = await git([
    '--literal-pathspecs',
    'ls-files',
    '-v',
    '-z',
    '--',
    ...files,
  ])
  for (const row of tracked.toString().split('\0'))
    if (row && !row.startsWith('H ')) dirty.add(row.slice(2))
  return dirty
}
