import { randomUUID } from 'node:crypto'

const kinds = new Map([
  ['item/tool/requestUserInput', 'question'],
  ['item/commandExecution/requestApproval', 'command'],
  ['item/fileChange/requestApproval', 'file'],
  ['item/permissions/requestApproval', 'permissions'],
  ['mcpServer/elicitation/request', 'mcp'],
])

function string(value, limit = 4000) {
  return (
    typeof value === 'string' && value.length <= limit && !value.includes('\0')
  )
}

function questions(params) {
  const list = params.questions
  if (!Array.isArray(list) || list.length > 16) return
  const ids = new Set()
  const result = []
  for (const q of list) {
    // Do not send secret prompts, option labels, or their IDs to the browser.
    if (q?.isSecret) continue
    const options = q?.options ?? []
    if (
      !string(q?.id, 128) ||
      ids.has(q.id) ||
      !string(q.question) ||
      !q.question.trim() ||
      !string(q.header ?? '', 256) ||
      !Array.isArray(options) ||
      options.length > 32 ||
      options.some(
        (o) =>
          !string(o?.label, 512) ||
          !o.label.trim() ||
          !string(o.description ?? '', 1000),
      )
    )
      return
    ids.add(q.id)
    result.push({
      id: q.id,
      header: q.header ?? '',
      question: q.question,
      isOther: q.isOther === true,
      ...(q.multiSelect === true && { multiSelect: true }),
      options: options.map(({ label, description }) => ({
        label,
        description: description ?? '',
      })),
    })
  }
  if (result.length)
    return {
      title: '请回答 Codex 的问题',
      detail: '',
      questions: result,
      isBlocking: params.isBlocking !== false,
    }
}

function approval(kind, p, changes) {
  const lines = []
  let title
  if (!string(p.reason ?? '')) return
  if (p.reason) lines.push(p.reason)
  if (kind === 'command') {
    if (
      p.availableDecisions != null &&
      (!Array.isArray(p.availableDecisions) ||
        !p.availableDecisions.includes('accept'))
    )
      return
    title =
      p.kind === 'writeStdin' ? '允许向终端输入内容？' : '允许执行此命令？'
    if (p.networkApprovalContext) {
      title = '允许此次网络访问？'
      const { host, protocol } = p.networkApprovalContext
      if (!string(host) || !host || !string(protocol, 50)) return
      lines.push(protocol + '://' + host)
    } else if (!p.command) return
    if (p.command) {
      if (!string(p.command, 16000)) return
      lines.push(p.command)
    }
    if (p.additionalPermissions)
      lines.push('附加权限 ' + JSON.stringify(p.additionalPermissions))
  } else if (kind === 'file') {
    // A requested session-wide root cannot be represented as a one-time grant.
    if (p.grantRoot || !changes?.length) return
    title = '允许应用此次文件变更？'
    for (const c of changes) {
      if (!string(c?.path) || !c.path || !string(c.diff, 32000)) return
      lines.push(
        JSON.stringify(c.path) +
          (c.kind?.movePath ? ' → ' + JSON.stringify(c.kind.movePath) : '') +
          '\n' +
          c.diff,
      )
    }
  } else if (kind === 'permissions') {
    if (!p.permissions?.network && !p.permissions?.fileSystem) return
    title = '仅本轮授予以下权限？'
    lines.push(JSON.stringify(grants(p), null, 2))
  } else {
    // A confirmation-only MCP form. URL flows, authentication, opaque
    // extensions and forms requiring input must not be accepted blindly.
    const schema = p.requestedSchema
    if (
      p.mode !== 'form' ||
      schema?.type !== 'object' ||
      !schema.properties ||
      Object.keys(schema.properties).length ||
      schema.required?.length ||
      !string(p.serverName, 256) ||
      !p.serverName ||
      !string(p.message) ||
      !p.message.trim()
    )
      return
    title = '确认 MCP 请求？'
    lines.push(p.serverName, p.message)
  }
  if (p.cwd) lines.push('工作目录 ' + JSON.stringify(p.cwd))
  if (p.environmentId) lines.push('环境 ' + JSON.stringify(p.environmentId))
  const detail = lines.join('\n')
  // Never let the user approve an action from a truncated or spoofed preview.
  if (string(detail, 32000) && !/[\u202A-\u202E\u2066-\u2069]/.test(detail))
    return { title, detail }
}

// Grants must come from the original CLI request, never from a client payload.
function grants(p) {
  const { network, fileSystem } = p.permissions
  return { ...(network && { network }), ...(fileSystem && { fileSystem }) }
}

function decision(kind, accept, params) {
  if (kind === 'question') return { answers: Object.create(null) }
  if (kind === 'mcp')
    return {
      action: accept ? 'accept' : 'decline',
      content: accept ? {} : null,
      _meta: null,
    }
  if (kind === 'permissions')
    return { permissions: accept ? grants(params) : {}, scope: 'turn' }
  return { decision: accept ? 'accept' : 'decline' }
}

function response({ request, params }, answer) {
  const { kind, questions } = request
  if (!answer || typeof answer !== 'object' || Object.keys(answer).length !== 1)
    throw Error('无效的请求答复')
  if (answer.decision === 'decline') return decision(kind, false)
  if (kind !== 'question') {
    if (answer.decision !== 'accept') throw Error('无效的审批决定')
    return decision(kind, true, params)
  }
  const submitted = answer.answers
  if (
    !submitted ||
    typeof submitted !== 'object' ||
    Array.isArray(submitted) ||
    Object.keys(submitted).length !== questions.length
  )
    throw Error('请回答所有问题')
  // Question IDs are opaque CLI strings, including the empty string and
  // names like "constructor". Never read or write inherited properties.
  const answers = Object.create(null)
  for (const { id, options, isOther, multiSelect } of questions) {
    if (!Object.hasOwn(submitted, id)) throw Error('请回答所有问题')
    // Existing clients send a string. A present but empty list is an
    // explicit skip, distinct from silently dropping an unanswered question.
    const values = Array.isArray(submitted[id])
      ? submitted[id]
      : [submitted[id]]
    if (
      values.length > (multiSelect ? options.length + 1 : 1) ||
      values.some((text) => !string(text) || !text.trim()) ||
      new Set(values).size !== values.length
    )
      throw Error('请检查回答内容和所选选项')
    const custom = values.filter(
      (text) => !options.some((o) => o.label === text),
    )
    if (custom.length > (isOther || !options.length ? 1 : 0))
      throw Error('请检查回答内容和所选选项')
    if (values.length) answers[id] = { answers: values }
  }
  return { answers }
}

// One instance per turn. RPC ids can be reused by the next CLI process, so
// expose a fresh opaque handle to the browser for each outstanding request.
export function interactions(onEvent, approvals) {
  const pending = new Map()
  const patches = new Map()
  function resolve(id) {
    if (pending.delete(id)) onEvent('dsh/resolved', { id })
  }
  return {
    receive({ id: rpcId, method, params }, reply, active) {
      const kind = kinds.get(method)
      if (!kind) return false
      if ([...pending.values()].some((p) => p.rpcId === rpcId))
        throw Error('Codex 请求编号重复')
      const details =
        active &&
        pending.size < 16 &&
        (kind === 'question'
          ? questions(params)
          : approvals && approval(kind, params, patches.get(params.itemId)))
      if (!details) {
        // Never leak malformed or secret fields into a transcript. A visible
        // request that could not be represented should not vanish silently.
        if (
          active &&
          kind === 'question' &&
          (!Array.isArray(params.questions) ||
            !params.questions.length ||
            params.questions.some((q) => !q?.isSecret))
        )
          onEvent('dsh/questionUnavailable', {})
        reply(decision(kind, false))
        return true
      }
      const id = randomUUID()
      const request = { id, kind, ...details }
      pending.set(id, { rpcId, reply, request, params })
      onEvent('dsh/request', request)
      return true
    },
    observe(method, params) {
      if (method === 'serverRequest/resolved') {
        for (const [id, entry] of pending)
          if (entry.rpcId === params.requestId) resolve(id)
      } else if (
        method === 'item/started' &&
        params.item?.type === 'fileChange'
      ) {
        patches.set(params.item.id, params.item.changes)
      } else if (method === 'item/fileChange/patchUpdated') {
        patches.set(params.itemId, params.changes)
      } else if (method === 'item/completed') patches.delete(params.item?.id)
    },
    async respond(id, answer) {
      const entry = pending.get(id)
      if (!entry) throw Error('此请求已失效或已回答')
      const result = response(entry, answer)
      entry.reply(result)
      resolve(id)
      return result
    },
    clear() {
      for (const id of pending.keys()) resolve(id)
      patches.clear()
    },
  }
}
