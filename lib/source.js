import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'
import { gitClient } from './changes.js'

const maxBytes = 1024 * 1024
const radius = 15
const sourceFile =
  /^(?:README|Makefile|Dockerfile|.+\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?|css|s[ac]ss|less|pyi?|rs|go|java|kt|kts|swift|scala|[ch](?:pp|xx)?|cc|hh|cs|rb|php|lua|sql|sh|bash|zsh|r|pl|dart|exs?|erl|hs|jl|m|mm|proto|graphql|mdx?|txt|rst|jsonc?|ya?ml|toml|xml))$/i
const sensitivePath =
  /(?:^|[\/._ -])(?:env|credentials?|creds|secrets?|passwords?|passwd|private|private[_-]?key|access[_-]?key|api[_-]?key|tokens?|auth\.json|id_[a-z0-9]+|kubeconfig|keychain|keyring|certificates?)(?:[\/._ -]|$)/i
const sensitiveContent =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[a-z\d_-]{16,}|\bAKIA[A-Z0-9]{16}\b|\bBearer\s+[a-z\d._~-]{12,}|:\/\/[^\s/:]+:[^\s/]+@/i
const credentialAssignment =
  /(?:password|passwd|api[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|secret|token)["']?\s*[:=]\s*(?:["'][^\s"']{4,}|[a-z\d_+/~-]{12,})/i

function allow(condition) {
  if (!condition) throw Error('source unavailable')
}

function visibleName(name) {
  return (
    !!name &&
    !name.startsWith('.') &&
    !/[\/\\:\x00-\x1f\x7f\p{Cf}]|[. ]$/u.test(name) &&
    !sensitivePath.test(name)
  )
}

export function visiblePath(file) {
  return (
    typeof file === 'string' &&
    file.length <= 4096 &&
    !file.includes('"') &&
    file.split('/').every(visibleName) &&
    !sensitivePath.test(file)
  )
}

export function visibleText(content) {
  return (
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(content) &&
    !sensitiveContent.test(content) &&
    !credentialAssignment.test(content)
  )
}

// DSH also supports plain folders. In a checkout (including a nested
// working directory), keep the same Git visibility rules as source links.
async function inCheckout(directory) {
  for (;;) {
    try {
      await lstat(join(directory, '.git'))
      return true
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    const parent = dirname(directory)
    if (parent === directory) return false
    directory = parent
  }
}

export async function projectFile(
  options,
  file,
  { limit = maxBytes, requireGit = true, metadataOnly = false } = {},
) {
  const { cwd } = options
  allow(cwd && isAbsolute(cwd) && (await realpath(cwd)) === cwd)
  allow(visiblePath(file))
  const path = join(cwd, file)
  allow((await realpath(path)) === path)
  const before = await lstat(path)
  allow(before.isFile() && before.nlink === 1 && before.size <= limit)
  if (requireGit || (await inCheckout(cwd))) {
    const { git } = await gitClient(options)
    const listed = await git([
      '--literal-pathspecs',
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      file,
    ])
    allow(listed.toString() === file + '\0')
    // Also reject tracked files covered by a newer ignore rule.
    const ignored = await git(['check-ignore', '--no-index', '--stdin', '-z'], {
      input: file + '\0',
      allowOne: true,
    })
    allow(ignored.length === 0)
  }
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const after = await handle.stat()
    allow(
      after.isFile() &&
        after.nlink === 1 &&
        after.size === before.size &&
        after.ino === before.ino &&
        after.dev === before.dev &&
        (await realpath(path)) === path,
    )
    if (metadataOnly) return { size: after.size }
    // A single read can return a short count. Bound the entire read even
    // if another process grows or replaces the file after stat.
    const bytes = Buffer.alloc(after.size)
    for (let offset = 0; offset < after.size; ) {
      const { bytesRead } = await handle.read(bytes, offset, after.size - offset, offset)
      allow(bytesRead > 0)
      offset += bytesRead
    }
    const final = await handle.stat()
    allow(final.size === after.size && final.ctimeMs === after.ctimeMs && final.nlink === 1)
    return { size: after.size, bytes }
  } finally {
    await handle.close()
  }
}

// Only show a small text window from a regular, visible Git project source.
// A path in a model reply is untrusted even if the link looks like local code.
export async function readSource(options, file, line = 1) {
  try {
    const { cwd } = options
    allow(typeof file === 'string' && file.length <= 4096)
    const prefix = cwd.endsWith(sep) ? cwd : cwd + sep
    if (isAbsolute(file)) {
      allow(file.startsWith(prefix))
      file = file.slice(prefix.length)
    } else if (file.startsWith('./')) file = file.slice(2)
    allow(sourceFile.test(basename(file)))
    if (line == null || line === '') line = 1
    if (typeof line === 'string' && /^[1-9]\d{0,9}$/.test(line))
      line = Number(line)
    allow(Number.isSafeInteger(line) && line > 0)

    const { bytes } = await projectFile(options, file)
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    allow(visibleText(content))
    const rows = content.replace(/\r?\n$/, '').split(/\r?\n/)
    const total = rows.length
    line = Math.min(line, total)
    const start = Math.max(line - radius, 1)
    const lines = rows.slice(start - 1, line + radius)
    allow(
      lines.every((row) => row.length <= 8192) &&
        lines.join('\n').length <= 65536,
    )
    return { path: file, line, start, lines, total }
  } catch {
    // Never return native errors containing absolute paths or file content.
    throw Error(
      '无法预览该文件。仅支持项目中未被 Git 忽略的普通源码和文本文件。',
    )
  }
}
