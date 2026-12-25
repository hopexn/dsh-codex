import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

export function modelName(value = '') {
  if (typeof value !== 'string') throw Error('模型名称无效')
  const model = value.trim()
  if (model && !/^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,127}$/.test(model))
    throw Error('模型名称无效')
  return model
}

function normalize({ baseUrl, apiKey }) {
  let url
  try {
    url = new URL(baseUrl)
  } catch {
    throw Error('API 地址无效')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    /[?#]/.test(url.href)
  )
    throw Error('API 地址无效')
  if (typeof apiKey !== 'string' || !/^[!-~]{1,4096}$/.test(apiKey))
    throw Error('API 密钥无效')
  const root = url.href
    .replace(/\/+$/, '')
    .replace(/\/v1\/(models|responses)$/, '/v1')
  return { baseUrl: root.endsWith('/v1') ? root : root + '/v1', apiKey }
}

export function providerStore(historyFile) {
  const file = historyFile && join(dirname(historyFile), 'provider.json')
  let saved
  if (file) {
    try {
      const config = JSON.parse(readFileSync(file, 'utf8'))
      // Profiles created before the switch was added were always active.
      saved = { ...normalize(config), enabled: config.enabled !== false }
    } catch (error) {
      if (error.code !== 'ENOENT') throw Error('无法读取 Codex API 配置')
    }
  }
  return {
    get current() {
      return saved?.enabled ? saved : undefined
    },
    status() {
      return { baseUrl: saved?.baseUrl || '', enabled: !!saved?.enabled }
    },
    prepare(input) {
      if (input.action === 'clear') return undefined
      if (input.action === 'save') return { ...normalize(input), enabled: true }
      if (
        !saved ||
        input.action !== 'switch' ||
        typeof input.enabled !== 'boolean'
      )
        throw Error('无效操作')
      return { ...saved, enabled: input.enabled }
    },
    save(next) {
      if (file && next) {
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
        const temp = file + '.' + randomUUID()
        try {
          writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
          renameSync(temp, file)
        } finally {
          rmSync(temp, { force: true })
        }
      } else if (file) rmSync(file, { force: true })
      saved = next
    },
  }
}

// Only model turns receive the key. Never put it in argv or the CLI login store.
export function providerArgs(provider, env) {
  if (!provider) return []
  env.DSH_CODEX_API_KEY = provider.apiKey
  return [
    '-c',
    'model_provider="dsh_api"',
    '-c',
    'model_providers.dsh_api={name="DSH API",wire_api="responses",env_key="DSH_CODEX_API_KEY",base_url=' +
      JSON.stringify(provider.baseUrl) +
      '}',
  ]
}
