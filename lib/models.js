import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { modelName } from './provider.js'
import { openServer } from './app-server.js'

const unavailable = '无法读取模型列表，请检查 Codex CLI 版本和登录状态。'
const exec = promisify(execFile)
const maxCatalogBytes = 4 * 1024 * 1024

function positive(value) {
  return Number.isSafeInteger(value) && value > 0
}

function contextInfo(
  contextWindow,
  maxContextWindow,
  effectiveContextWindowPercent,
) {
  if (!positive(contextWindow)) return {}
  const info = { contextWindow }
  if (positive(maxContextWindow) && maxContextWindow >= contextWindow)
    info.maxContextWindow = maxContextWindow
  if (
    positive(effectiveContextWindowPercent) &&
    effectiveContextWindowPercent <= 100
  )
    info.effectiveContextWindowPercent = effectiveContextWindowPercent
  return info
}

// model/list in CLI 0.179 omits context limits. For the default provider,
// match only the visible IDs against the CLI's own cached or bundled catalog.
// These are pre-turn estimates. A live tokenUsage event has the actual limit.
async function addContextWindows(
  models,
  config,
  { executable, cwd, env, signal },
) {
  if (
    ![null, 'openai'].includes(config?.model_provider) ||
    config.model_catalog_json
  )
    return
  function fill(text) {
    for (const entry of JSON.parse(text).models) {
      const model = models.get(entry?.slug)
      if (!model || model.contextWindow) continue
      Object.assign(
        model,
        contextInfo(
          entry.context_window,
          entry.max_context_window,
          entry.effective_context_window_percent,
        ),
      )
    }
  }
  const missing = () => [...models.values()].some((m) => !m.contextWindow)
  if (!missing()) return
  const home = env.CODEX_HOME || join(env.HOME || homedir(), '.codex')
  const cache = join(home, 'models_cache.json')
  try {
    if (isAbsolute(cache)) {
      const info = await stat(cache)
      if (info.isFile() && info.size <= maxCatalogBytes)
        fill(await readFile(cache, { encoding: 'utf8', signal }))
    }
  } catch {
    // First launch, older CLI, or a stale cache.
  }
  if (!missing() || signal.aborted) return
  try {
    const { stdout } = await exec(
      executable,
      ['debug', 'models', '--bundled'],
      {
        cwd,
        env,
        signal,
        timeout: 2000,
        maxBuffer: maxCatalogBytes,
      },
    )
    fill(stdout)
  } catch {
    // Model discovery must still work without the optional debug command.
  }
}

function value(text) {
  return typeof text === 'string' ? text : ''
}

// Keep the effort identifiers and descriptions advertised by the selected
// provider. A model with no advertised choices only supports the CLI default.
function modelInfo(item, id) {
  const efforts = new Map()
  if (Array.isArray(item.supportedReasoningEfforts)) {
    for (const choice of item.supportedReasoningEfforts) {
      const key = value(choice?.reasoningEffort)
      if (key)
        efforts.set(key, {
          reasoningEffort: key,
          description: value(choice.description),
        })
    }
  }
  return {
    id,
    displayName: value(item.displayName) || id,
    description: value(item.description),
    isDefault: item.isDefault === true,
    ...((item.additionalSpeedTiers?.includes?.('fast') ||
      item.serviceTiers?.some?.((t) => t?.id === 'priority')) && {
      supportsFast: true,
    }),
    ...contextInfo(
      item.contextWindow,
      item.maxContextWindow,
      item.effectiveContextWindowPercent,
    ),
    defaultReasoningEffort: value(item.defaultReasoningEffort),
    supportedReasoningEfforts: [...efforts.values()],
  }
}

// Ask the same CLI in the same workspace as the next task. Never return the
// whole config, arbitrary model metadata or raw process errors to the client.
async function listModels(executable, cwd, env, signal) {
  const server = openServer({ executable, cwd, env })
  signal.addEventListener('abort', server.close, { once: true })
  try {
    const models = new Map()
    let cursor
    for (let page = 0; page < 20; page++) {
      const result = await server.call('model/list', {
        limit: 100,
        includeHidden: false,
        cursor,
      })
      if (!Array.isArray(result?.data)) throw Error(unavailable)
      for (const item of result.data) {
        const id = value(item?.model) || value(item?.id)
        if (id && !item.hidden) models.set(id, modelInfo(item, id))
      }
      cursor = result.nextCursor
      if (!cursor) break
      if (typeof cursor !== 'string' || page === 19) throw Error(unavailable)
    }
    // Read after pagination so older providers without config/read cannot
    // abort model discovery, even if they time out or close the transport.
    const config = (
      await server.call('config/read', { cwd }, 2000).catch(() => null)
    )?.config
    await addContextWindows(models, config, { executable, cwd, env, signal })
    return {
      models: [...models.values()],
      configuredModel: value(config?.model),
      configuredEffort: value(config?.model_reasoning_effort),
      ...(positive(config?.model_context_window) && {
        configuredContextWindow: config.model_context_window,
      }),
    }
  } catch {
    throw Error(unavailable)
  } finally {
    signal.removeEventListener('abort', server.close)
    server.close()
  }
}

async function apiModels(provider, signal) {
  let data, status
  try {
    const response = await fetch(provider.baseUrl + '/models', {
      headers: { Authorization: 'Bearer ' + provider.apiKey },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    })
    status = response.status
    if (!response.ok) {
      await response.body?.cancel()
      throw Error()
    }
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > maxCatalogBytes) throw Error()
      chunks.push(chunk)
    }
    data = JSON.parse(Buffer.concat(chunks).toString()).data
  } catch {
    throw Error(
      '无法获取 /v1/models' + (status >= 300 ? ' (HTTP ' + status + ')' : ''),
    )
  }
  const models = new Map()
  if (Array.isArray(data)) {
    for (const item of data) {
      if (!item?.id || item.hidden) continue
      let id
      try {
        id = modelName(item.id)
      } catch {
        continue
      }
      if (!id || models.has(id)) continue
      models.set(
        id,
        modelInfo(
          {
            displayName: item.displayName,
            description: item.description,
            supportedReasoningEfforts: item.supportedReasoningEfforts,
            defaultReasoningEffort: item.defaultReasoningEffort,
            contextWindow: item.contextWindow,
            isDefault: !models.size,
          },
          id,
        ),
      )
    }
  }
  if (!models.size) throw Error('/v1/models 未返回可用模型')
  return {
    models: [...models.values()],
    configuredModel: models.keys().next().value,
    configuredEffort: '',
    api: true,
  }
}

export function createCatalog(provider) {
  const controller = new AbortController()
  const cache = new Map()
  const keyFor = (executable, project) =>
    provider ? 'api' : JSON.stringify([executable, project])
  return {
    dispose() {
      controller.abort()
      cache.clear()
    },
    peek(executable, project) {
      const entry = cache.get(keyFor(executable, project))
      if (entry?.expires > Date.now()) return entry.catalog
    },
    async get(executable, project, env, refresh) {
      if (controller.signal.aborted) throw Error(unavailable)
      const key = keyFor(executable, project)
      const entry = cache.get(key)
      if (entry?.pending) return entry.pending
      if (!refresh && entry?.expires > Date.now()) return entry.catalog
      const pending = provider
        ? apiModels(provider, controller.signal)
        : listModels(executable, project, env, controller.signal)
      cache.set(key, { pending })
      try {
        const catalog = await pending
        if (!controller.signal.aborted)
          cache.set(key, { catalog, expires: Date.now() + 60000 })
        return catalog
      } catch (error) {
        cache.delete(key)
        throw error
      }
    },
  }
}
