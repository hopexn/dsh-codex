import { execFile } from 'node:child_process'
import { accessSync, constants, readdirSync, realpathSync } from 'node:fs'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const registry = 'https://registry.npmjs.org/'
const stable = /^\d{1,8}\.\d{1,8}\.\d{1,8}$/

function newer(latest, current) {
  const parts = current.split(/[+-]/, 1)[0].split('.')
  for (const [i, n] of latest.split('.').entries()) {
    const delta = Number(n) - Number(parts[i])
    if (delta) return delta > 0
  }
  return current.split('+', 1)[0].includes('-')
}

async function latestVersion() {
  const res = await fetch(registry + '@openai%2fcodex/latest', {
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  })
  if (!res.ok) throw Error()
  const { name, version } = await res.json()
  if (
    name !== '@openai/codex' ||
    typeof version !== 'string' ||
    !stable.test(version)
  )
    throw Error()
  return version
}

// Finder-launched DSH can have Node but no npm on PATH. Look for npm in
// installed nvm runtimes without loading shell profiles or project scripts.
function findNpm(env) {
  const dirs = env.PATH.split(delimiter).filter(isAbsolute)
  const root = join(
    isAbsolute(env.NVM_DIR || '') ? env.NVM_DIR : join(homedir(), '.nvm'),
    'versions/node',
  )
  try {
    const versions = readdirSync(root)
      .filter((v) => /^v\d+\.\d+\.\d+$/.test(v))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    dirs.push(...versions.map((v) => join(root, v, 'bin')))
  } catch {
    /* nvm is optional */
  }
  for (const dir of dirs) {
    try {
      const npm = join(dir, 'npm')
      accessSync(npm, constants.X_OK)
      return npm
    } catch {
      /* try the next absolute PATH entry */
    }
  }
}

// npm may default to a different Node installation. Only manage a global
// launcher whose real target belongs to that exact prefix.
function npmPrefix(executable) {
  try {
    const bin = realpathSync(dirname(executable))
    const prefix = dirname(bin)
    if (
      basename(executable) === 'codex' &&
      basename(bin) === 'bin' &&
      realpathSync(executable) ===
        join(prefix, 'lib/node_modules/@openai/codex/bin/codex.js')
    )
      return prefix
  } catch {
    /* removed between lookup and inspection */
  }
}

// Probe the selected binary locally, including non-npm desktop builds. No
// project, account or application session is needed to inspect its protocol.
export async function cliFeatures(executable, env) {
  const folder = await mkdtemp(join(tmpdir(), 'dsh-codex-schema-'))
  try {
    await exec(
      executable,
      ['app-server', 'generate-json-schema', '--out', folder, '--experimental'],
      {
        cwd: folder,
        env: { ...env, CODEX_HOME: folder },
        windowsHide: true,
        timeout: 10000,
        maxBuffer: 65536,
      },
    )
    const schema = async (file) =>
      JSON.parse(await readFile(join(folder, file + '.json'), 'utf8'))
    const requests = await schema('ClientRequest')
    const methods = new Set(
      requests.oneOf.flatMap((entry) => entry.properties?.method?.enum || []),
    )
    if (!methods.has('thread/start')) throw Error()
    const targets =
      (await schema('v2/ReviewStartParams').catch(() => null))?.definitions
        ?.ReviewTarget?.oneOf || []
    const filters = (await schema('v2/ThreadListParams').catch(() => null))
      ?.properties
    return {
      commit:
        methods.has('review/start') &&
        targets.some((t) => t.properties?.type?.enum?.includes('commit')),
      checks:
        methods.has('command/exec') && methods.has('command/exec/terminate'),
      search: methods.has('thread/searchOccurrences'),
      historyImages: methods.has('thread/images/read'),
      accountScope: !!(
        filters?.currentAccountOnly && filters?.includedThreadIds
      ),
      queue: methods.has('thread/queue/add'),
      sections: methods.has('threadSection/list'),
      deleteThread: methods.has('thread/delete'),
    }
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {})
  }
}

export function createCliUpdates({ locate, env, busy, invalidate }) {
  let updating, result
  let probing
  const options = () => ({ cwd: homedir(), env: env(), windowsHide: true })

  async function inspect({ executable, available } = locate()) {
    if (!available) return { executable, status: 'missing' }
    try {
      const { stdout } = await exec(executable, ['--version'], {
        ...options(),
        timeout: 5000,
        maxBuffer: 16384,
      })
      const version =
        /^codex(?:-cli)?\s+(\d{1,8}\.\d{1,8}\.\d{1,8}(?:-[\w.-]+)?(?:\+[\w.-]+)?)$/.exec(
          stdout.trim(),
        )?.[1]
      if (version) return { executable, version, status: 'ready' }
    } catch {
      /* never expose command output or process environment */
    }
    return { executable, status: 'invalid' }
  }

  async function check() {
    const info = await inspect()
    if (!info.version) return info
    try {
      info.latest = await latestVersion()
    } catch {
      return { ...info, status: 'offline' }
    }
    if (!newer(info.latest, info.version)) return { ...info, status: 'current' }
    const supported = npmPrefix(info.executable) && findNpm(env())
    return { ...info, status: supported ? 'available' : 'manual' }
  }

  async function upgrade(body) {
    // Recheck the reviewed path and both versions. No browser-supplied
    // package, version, path or command is passed to the package manager.
    const info = await check()
    if (info.status !== 'available') return info
    const { version, latest, executable } = info
    const prefix = npmPrefix(executable)
    const npm = findNpm(env())
    if (
      !prefix ||
      !npm ||
      body.executable !== executable ||
      body.version !== version ||
      body.latest !== latest ||
      locate().executable !== executable
    )
      return { ...info, status: 'changed' }
    if (busy()) return { ...info, status: 'busy' }
    const install = (dir, offline) =>
      exec(
        npm,
        [
          'install',
          '--global',
          '--prefix',
          dir,
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          '--include=optional',
          '--registry=' + registry,
          '--@openai:registry=' + registry,
          ...(offline ? ['--offline'] : []),
          '@openai/codex@' + latest,
        ],
        { ...options(), timeout: 300000, killSignal: 'SIGKILL' },
      )

    // npm retires the old executable before downloading optional binaries.
    // Stage and run the new version first, then reuse npm's cache offline.
    let temp,
      failed = false
    try {
      temp = await mkdtemp(join(tmpdir(), 'dsh-codex-'))
      await install(temp, false)
      const staged = await inspect({
        executable: join(temp, 'bin/codex'),
        available: true,
      })
      if (staged.version !== latest) throw Error()
      const current = await inspect()
      if (
        current.version !== version ||
        current.executable !== executable ||
        npmPrefix(executable) !== prefix ||
        busy()
      )
        return { ...current, status: 'changed' }
      await install(prefix, true)
    } catch {
      failed = true
    } finally {
      if (temp) await rm(temp, { recursive: true, force: true }).catch(() => {})
      invalidate()
    }
    const after = await inspect()
    const verified = after.executable === executable && after.version === latest
    return {
      ...after,
      latest,
      status: !failed && verified ? 'updated' : 'failed',
    }
  }

  return {
    get updating() {
      return !!updating
    },
    async handle(request) {
      if (request.method === 'GET') {
        if (updating) return { status: 'updating' }
        if (result && new URL(request.url).searchParams.has('progress'))
          return result
        return inspect()
      }
      if (
        request.method !== 'POST' ||
        request.headers
          .get('content-type')
          ?.split(';')[0]
          .trim()
          .toLowerCase() !== 'application/json'
      )
        throw Error('需要 JSON')
      const body = await request.json()
      if (body?.action === 'features') {
        if (updating) return { status: 'busy' }
        const info = await inspect()
        if (!info.version) return info
        probing ??= cliFeatures(info.executable, env())
          .then((features) => ({ ...info, features }))
          .catch(() => ({ ...info, features: null }))
          .finally(() => {
            probing = null
          })
        return probing
      }
      if (body?.action === 'check')
        return updating ? { status: 'updating' } : check()
      if (body?.action !== 'upgrade' || body.confirmed !== true)
        throw Error('请先确认升级 Codex CLI')
      if (updating || probing || busy() || request.signal.aborted)
        return { status: 'busy' }
      updating = upgrade(body)
        .catch(() => ({ status: 'failed' }))
        .then((info) => {
          result = info
          updating = null
        })
      return { status: 'updating' }
    },
  }
}
