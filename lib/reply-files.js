import { randomUUID } from 'node:crypto'
import { basename, extname } from 'node:path'
import { projectFile, visiblePath, visibleText } from './source.js'

// This is a path convention in replies, independent of the CLI sandbox.
// A URI is not proof that the file exists or permission to open it.
const dataRoot = '/mnt/data/'
// fileActions uses the original MIME to correct file extensions.
const types = {
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  zip: 'application/zip',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  wav: 'audio/wav',
  webm: 'video/webm',
  md: 'text/markdown',
  txt: 'text/plain',
  json: 'application/json',
}
const extension = (path) => extname(path).slice(1).toLowerCase()
const plain = /\.(?:md|txt|json|csv|tsv)$/i
const maxBytes = 64 * 1024 * 1024

function destination(raw, project) {
  if (!raw || raw.length > 4096 || /[?#\\\x00-\x1f]/.test(raw)) return
  const scheme = raw.match(/^(sandbox:|file:\/\/)(?=\/)/i)?.[0] || ''
  let target
  try {
    target = decodeURIComponent(raw.slice(scheme.length))
  } catch {
    return
  }
  if (/[?#%<>|*]/.test(target) || target.startsWith('//')) return
  const root = project.replace(/\\/g, '/').replace(/\/+$/, '') + '/'
  const local = target.startsWith(root)
  const sandbox = !local && target.startsWith(dataRoot)
  if (scheme && !local && (!sandbox || scheme.toLowerCase() !== 'sandbox:')) return
  const path = local
    ? target.slice(root.length)
    : sandbox
      ? target.slice(dataRoot.length)
      : target.replace(/^\.\//, '')
  if (!visiblePath(path)) return
  // Ordinary code links keep their line navigation and text-only checks.
  if (!Object.hasOwn(types, extension(path))) return
  if (/\.(?:md|txt|json)$/i.test(path) && !sandbox && !path.startsWith('outputs/')) return
  return { path, ...(sandbox && { sandbox: true }) }
}

// Only completed replies get handles. This parser has no I/O. Keep the
// original Markdown intact for copying, exports, history and resumed turns.
export function replyFiles(text, project) {
  if (!project || typeof text !== 'string' || !text.includes('.')) return
  const files = new Map()
  let fence, offset = 0
  for (const line of text.split('\n')) {
    const start = offset
    offset += line.length + 1
    const delimiter = line.match(/^\s*(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (delimiter?.startsWith(fence) && line.trim() === delimiter) fence = null
      continue
    }
    if (delimiter) {
      fence = delimiter
      continue
    }
    const tokens = /!?\[[^\[\]\n]*\]\((<[^<>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)|`([^`\n]+)`|(?:^|[\s（(【<"'，。；：、])((?:sandbox:)?\/mnt\/data\/[^\s`"'<>\[\]()（）【】，。；：、！？]+|(?:\.\/)?outputs\/[^\s`"'<>\[\]()（）【】，。；：、！？]+)/gi
    for (const match of line.matchAll(tokens)) {
      const raw = match[1]?.replace(/^<(.+)>$/, '$1') ?? match[2] ?? match[3].replace(/[.,;!]+$/, '')
      const ref = destination(raw, project)
      if (!ref) continue
      const key = (ref.sandbox ? 'sandbox:' : '') + ref.path
      if (!files.has(key)) {
        if (files.size >= 16) continue
        files.set(key, { id: randomUUID(), ...ref })
      }
      // The DSH Markdown delegate handles local destinations only. Replace
      // just these exact links for display, never examples in code blocks.
      if (match[1] && !match[0].startsWith('!')) {
        const file = files.get(key)
        const at = start + match.index + match[0].indexOf('](') + 2
        ;(file.links ||= []).push([at, match[1].length])
      }
    }
  }
  if (files.size) return [...files.values()]
}

export function serverFilesAllowed(session) {
  return (
    process.platform !== 'win32' &&
    session?.write === 'full' &&
    !session.cloud &&
    !session.delegations?.length
  )
}

function projectPaths(file) {
  if (!file.sandbox) return [file.path]
  // Show every eligible match as a *project copy*. Never auto-select a
  // matching basename, including when only one of the paths exists.
  return ['outputs/', 'mnt/data/', ''].map((prefix) => prefix + file.path)
}

async function inspect(options, path, download) {
  const text = plain.test(path)
  const { bytes, size } = await projectFile(options, path, {
    limit: maxBytes,
    requireGit: false,
    metadataOnly: !text && !download,
  })
  if (text && !visibleText(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
    throw Error()
  return { path, size, ...(download && { bytes }) }
}

export async function accessReplyFile(options, session, body) {
  if (session?.cloud || !session?.messages || session.project !== options.cwd)
    throw Error()
  const file = session.messages.flatMap((m) => m.files || [])
    .concat(session.olderFiles || []).find((f) => f.id === body.fileId)
  if (!file) throw Error()
  const choices = projectPaths(file)
  // Only a handle from the completed reply can name the server file. Never
  // accept a root, a relative suffix or an alternate path from the client.
  const serverPath = file.sandbox && dataRoot + file.path
  async function inspectServer(download) {
    if (!serverPath || !serverFilesAllowed(session)) throw Error()
    const result = await inspect(
      { ...options, cwd: dataRoot.slice(0, -1) },
      file.path,
      download,
    )
    if (!serverFilesAllowed(session)) throw Error()
    return { ...result, path: serverPath, server: true }
  }
  if (body.operation === 'find' && file.sandbox) {
    // A project-only click must stay project-only even if another client
    // changes the access setting while this request is in flight.
    const server = body.includeServer === true
      ? await inspectServer(false).catch(() => undefined)
      : undefined
    const files = []
    for (const path of choices) {
      try {
        files.push(await inspect(options, path, false))
      } catch {
        // A missing, unreadable or excluded copy does not hide another.
      }
    }
    return { files, ...(server && serverFilesAllowed(session) && { server }) }
  }
  if (!['preview', 'download'].includes(body.operation)) throw Error()
  if (serverPath && body.path === serverPath)
    return inspectServer(body.operation === 'download')
  if (!choices.includes(body.path)) throw Error()
  return inspect(options, body.path, body.operation === 'download')
}

export function originalDownload({ path, bytes }) {
  const name = encodeURIComponent(basename(path)).replace(/['()*]/g, (ch) =>
    '%' + ch.charCodeAt(0).toString(16).toUpperCase())
  return new Response(bytes, {
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': types[extension(path)],
      'Content-Length': String(bytes.length),
      'Content-Disposition': "attachment; filename*=UTF-8''" + name,
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
