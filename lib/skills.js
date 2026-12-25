import { execFile } from 'node:child_process'
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { openServer } from './app-server.js'

const exec = promisify(execFile)
const maxBytes = 8 * 1024 * 1024
const maxFiles = 256
const safeName = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/

function validPath(path) {
  return (
    typeof path === 'string' &&
    path.length <= 512 &&
    !/[\\:\x00-\x1f]/.test(path) &&
    path
      .split('/')
      .every((part) => part && !part.startsWith('.') && !/[. ]$/.test(part))
  )
}

function decode(data) {
  if (
    typeof data !== 'string' ||
    data.length > maxBytes * 1.4 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(data)
  )
    throw Error()
  const buffer = Buffer.from(data, 'base64')
  if (buffer.length > maxBytes) throw Error()
  return buffer
}

function github(input) {
  if (typeof input !== 'string' || input.length > 512) throw Error()
  if (safeName.test(input))
    return ['openai', 'skills', 'main', 'skills/.curated/' + input]
  const match =
    /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)(?:\/tree\/([\w.-]+)(?:\/([\w.\/-]+))?)?$/.exec(
      input.replace(/\/+$/, ''),
    )
  if (!match) throw Error()
  const [, owner, repo, ref = 'main', path = ''] = match
  if (
    ![owner, repo, ref].every((x) => safeName.test(x)) ||
    (path && path.split('/').some((p) => !p || p === '.' || p === '..'))
  )
    throw Error()
  return [owner, repo, ref, path]
}

function skillHome(env) {
  const home = env.CODEX_HOME || join(env.HOME || homedir(), '.codex')
  if (!isAbsolute(home)) throw Error()
  return home
}
function installer(home, script) {
  return join(home, 'skills/.system/skill-installer/scripts', script)
}
async function exists(file) {
  try {
    await lstat(file)
    return true
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    return false
  }
}

export async function curatedSkills(env) {
  const home = skillHome(env)
  const helper = installer(home, 'list-skills.py')
  let names
  if (await exists(helper)) {
    const { stdout } = await exec('python3', [helper, '--format', 'json'], {
      cwd: home,
      env: { ...env, PYTHONDONTWRITEBYTECODE: '1' },
      timeout: 15000,
      maxBuffer: 262144,
    })
    names = JSON.parse(stdout)
      .filter((item) => !item.installed)
      .map((item) => item.name)
  } else {
    const r = await fetch(
      'https://api.github.com/repos/openai/skills/contents/skills/.curated?ref=main',
      { redirect: 'error', signal: AbortSignal.timeout(15000) },
    )
    if (!r.ok) throw Error()
    const installed = new Set(
      await readdir(join(home, 'skills')).catch(() => []),
    )
    names = (await r.json())
      .filter((item) => item.type === 'dir' && !installed.has(item.name))
      .map((item) => item.name)
  }
  return names
    .filter((name) => typeof name === 'string' && safeName.test(name))
    .sort()
}

async function extract(body, home, temp, target, env) {
  const python = (args) =>
    exec('python3', args, {
      cwd: temp,
      env: { ...env, PYTHONDONTWRITEBYTECODE: '1' },
      timeout: 45000,
      maxBuffer: 65536,
    })
  const unpack = async (bytes, path) => {
    const archive = join(temp, 'input.zip')
    await writeFile(archive, bytes, { flag: 'wx' })
    await python([
      '-I',
      fileURLToPath(new URL('./skill-zip.py', import.meta.url)),
      archive,
      target,
      String(maxBytes),
      String(maxFiles),
      ...(path === undefined ? [] : [path]),
    ])
  }
  if (body.source === 'github') {
    const [owner, repo, ref, path] = github(body.url)
    const helper = installer(home, 'install-skill-from-github.py')
    if (await exists(helper)) {
      await python([
        helper,
        '--method',
        'download',
        '--repo',
        owner + '/' + repo,
        '--ref',
        ref,
        '--path',
        path || '.',
        '--dest',
        dirname(target),
        '--name',
        'candidate',
      ])
      return
    }
    // Fresh CLI profiles may not yet have the bundled skill installer.
    const response = await fetch(
      'https://codeload.github.com/' + owner + '/' + repo + '/zip/' + ref,
      { redirect: 'error', signal: AbortSignal.timeout(30000) },
    )
    if (!response.ok) throw Error()
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      if ((size += chunk.length) > 32 * 1024 * 1024) throw Error()
      chunks.push(chunk)
    }
    return unpack(Buffer.concat(chunks), path)
  }
  if (body.source === 'zip') return unpack(decode(body.data))
  if (
    body.source !== 'files' ||
    !Array.isArray(body.files) ||
    !body.files.length ||
    body.files.length > maxFiles
  )
    throw Error()
  let size = 0
  for (const { path, data } of body.files) {
    if (!validPath(path)) throw Error()
    const bytes = decode(data)
    if ((size += bytes.length) > maxBytes) throw Error()
    const file = join(target, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, bytes, { flag: 'wx' })
  }
}

async function verifyTree(root) {
  let size = 0,
    count = 0
  async function visit(dir, prefix) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = prefix + entry.name
      if (!validPath(path)) throw Error()
      const file = join(dir, entry.name)
      if (entry.isDirectory()) await visit(file, path + '/')
      else if (
        !entry.isFile() ||
        ++count > maxFiles ||
        (size += (await lstat(file)).size) > maxBytes
      )
        throw Error()
    }
  }
  await visit(root, '')
  if (!(await lstat(join(root, 'SKILL.md'))).isFile()) throw Error()
}

// Validate the staged skill with the installed CLI before publishing it.
// Uploaded files never supply a host path or execute an installation hook.
export async function installSkill(body, executable, env) {
  const home = skillHome(env)
  if (body?.confirmed !== true) throw Error()
  await mkdir(home, { recursive: true, mode: 0o700 })
  const temp = await realpath(await mkdtemp(join(home, '.dsh-install-')))
  const target = join(temp, 'skills', 'candidate')
  try {
    await extract(body, home, temp, target, env)
    await verifyTree(target)
    const server = openServer({
      executable,
      cwd: temp,
      env: { ...env, CODEX_HOME: temp, HOME: temp },
    })
    let name
    try {
      const { data } = await server.call('skills/list', {
        cwds: [temp],
        forceReload: true,
      })
      name = data[0]?.skills?.find(
        (s) => s.path === join(target, 'SKILL.md'),
      )?.name
      if (!name || !safeName.test(name)) throw Error()
    } finally {
      await server.close()
    }
    const root = join(home, 'skills')
    await mkdir(root, { recursive: true, mode: 0o700 })
    if (!(await lstat(root)).isDirectory()) throw Error()
    const dest = join(root, name)
    if (await exists(dest)) return { exists: true }
    await rename(target, dest)
    return { name }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
