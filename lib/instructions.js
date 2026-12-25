import { createHash, randomUUID } from 'node:crypto'
import {
  accessSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  linkSync,
  lstatSync,
  openSync,
  readSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

const limit = 256 * 1024
const invalid = '仅支持不超过 256 KiB 的普通 UTF-8 文本文件。'
const conflict = 'AGENTS.md 已在外部更改。请先复制你的修改，再重新加载。'
const version = (bytes) => createHash('sha256').update(bytes).digest('hex')

function check(file) {
  if (!file.isFile() || file.nlink !== 1 || file.size > limit)
    throw Error(invalid)
}

function read(path) {
  const file = lstatSync(path, { throwIfNoEntry: false })
  if (!file) return { version: null, text: '' }
  check(file)
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const stat = fstatSync(fd)
    check(stat)
    if (stat.dev !== file.dev || stat.ino !== file.ino) throw Error(conflict)
    const buffer = Buffer.alloc(stat.size + 1)
    if (readSync(fd, buffer) !== stat.size) throw Error(conflict)
    const bytes = buffer.subarray(0, stat.size)
    const text = bytes.toString('utf8')
    if (text.includes('\0') || !Buffer.from(text).equals(bytes))
      throw Error(invalid)
    return { text, version: version(bytes), mode: stat.mode & 0o777 }
  } finally {
    closeSync(fd)
  }
}

function snapshot({ text, version }) {
  return { text: text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), version }
}

// Keep the bounded version check and replacement together so two saves in
// this host cannot both succeed against the same base. Never truncate in place.
export function projectInstructions(project, changes) {
  const path = join(project, 'AGENTS.md')
  try {
    const original = read(path)
    if (!changes) return snapshot(original)
    if (changes.version !== original.version) throw Error(conflict)
    const { text } = changes
    if (typeof text !== 'string' || text.length > limit || text.includes('\0'))
      throw Error(invalid)
    const bom = original.text.startsWith('\uFEFF') ? '\uFEFF' : ''
    const eol = original.text.match(/\r\n?|\n/)?.[0] || '\n'
    const content = bom + text.replace(/\r\n?|\n/g, eol)
    const bytes = Buffer.from(content)
    if (bytes.length > limit || bytes.toString() !== content)
      throw Error(invalid)
    if (original.version !== null) accessSync(path, constants.W_OK)
    const temp = join(project, '.AGENTS.md.' + randomUUID() + '.tmp')
    const fd = openSync(temp, 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, bytes)
        if (original.mode != null) fchmodSync(fd, original.mode)
      } finally {
        closeSync(fd)
      }
      if (original.version === null) linkSync(temp, path)
      else {
        if (read(path).version !== original.version) throw Error(conflict)
        renameSync(temp, path)
      }
    } finally {
      try {
        unlinkSync(temp)
      } catch {
        // A successful rename already removed the temporary name.
      }
    }
    return snapshot({ text: content, version: version(bytes) })
  } catch (error) {
    if (error.code === 'EEXIST') throw Error(conflict)
    if (error.message === conflict || error.message === invalid) throw error
    throw Error('无法读写 AGENTS.md，请检查文件和目录权限。')
  }
}
