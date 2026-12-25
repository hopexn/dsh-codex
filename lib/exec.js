import { providerArgs } from './provider.js'
import { sandboxFor } from './access.js'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { tokenCounts } from './transcript.js'

// exec --json reports the whole thread's cumulative usage at completion,
// including prior turns on resume. It does not expose a context snapshot.
function execTotals(usage) {
  if (!usage) return
  const { input_tokens: inputTokens, output_tokens: outputTokens } = usage
  if (
    !Number.isSafeInteger(inputTokens) ||
    inputTokens < 0 ||
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 0
  )
    return
  return tokenCounts({
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    cachedInputTokens: usage.cached_input_tokens,
    cacheWriteInputTokens: usage.cache_write_input_tokens,
    reasoningOutputTokens: usage.reasoning_output_tokens,
  })
}

// Explicit compatibility mode. Never retry a mutating turn after a transport error.
export function execTurn(
  {
    executable,
    cwd,
    env,
    provider,
    prompt,
    threadId,
    model,
    effort,
    write,
    cloud,
  },
  s,
  add,
) {
  // An explicitly confirmed Cloud request is always a separate session. Do
  // not supply the local sandbox, local thread id, or implicitly retry locally.
  const args = cloud
    ? ['exec', '--cloud', '--env', cloud, '--json']
    : [
        'exec',
        '--json',
        '--skip-git-repo-check',
        '--sandbox',
        sandboxFor(write).mode,
      ]
  args.push(...providerArgs(provider, env))
  if (model) args.push('-m', model)
  if (effort)
    args.push('-c', 'model_reasoning_effort=' + JSON.stringify(effort))
  if (!cloud && threadId) args.push('resume', threadId)
  args.push('-')
  const child = spawn(executable, args, {
    cwd,
    env,
    detached: process.platform !== 'win32',
  })
  // item IDs can repeat on resume. Assign local IDs for the full session.
  const commands = new Map()
  function startCommand(item) {
    const commandId = 'cmd-' + ++s.commandCount
    commands.set(item.id, commandId)
    add('命令', item.command, commandId)
    return commandId
  }
  let completed = false,
    failure = '',
    stderr = ''
  child.on('error', (err) => {
    failure =
      err.code === 'ENOENT'
        ? '未找到 Codex，请检查 DSH_CODEX_BIN 和项目目录'
        : err.message
  })
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    if (!cloud) stderr = (stderr + chunk).slice(-2000)
  })
  createInterface({ input: child.stdout }).on('line', (line) => {
    let e
    try {
      e = JSON.parse(line)
    } catch {
      return
    }
    if (!e) return
    if (
      e.type === 'thread.started' &&
      typeof e.thread_id === 'string' &&
      (cloud ? /^[a-zA-Z0-9_-]{8,128}$/ : /^[a-f0-9][a-f0-9-]{31,39}$/i).test(
        e.thread_id,
      )
    ) {
      if (cloud) {
        if (s.cloudThread && s.cloudThread !== e.thread_id)
          failure = '云端任务编号不一致'
        else s.cloudThread = e.thread_id
      } else s.thread = e.thread_id
    }
    if (e.type === 'turn.completed') {
      if (cloud && !s.cloudThread) failure = '缺失云端任务编号'
      completed = true
      const total = execTotals(e.usage)
      if (total) s.usage = { total }
    }
    if (e.type === 'turn.failed')
      failure =
        !cloud && typeof e.error?.message === 'string' && e.error.message
          ? e.error.message
          : '执行失败'
    // Remote errors can contain endpoint URLs or account details. A retryable
    // error may still be followed by a valid completion event.
    if (e.type === 'error' && !cloud) add('提示', e.message)
    const item = e.item
    if (!item) return
    if (e.type === 'item.started' && item.type === 'command_execution')
      startCommand(item)
    if (e.type !== 'item.completed') return
    if (item.type === 'agent_message') add('Codex', item.text)
    if (item.type === 'command_execution') {
      const commandId = commands.get(item.id) ?? startCommand(item)
      commands.delete(item.id)
      add(
        Number.isInteger(item.exit_code)
          ? '退出码 ' + item.exit_code
          : '命令结果',
        item.aggregated_output || '（无输出）',
        commandId,
      )
    }
    if (item.type === 'file_change' && Array.isArray(item.changes))
      add(
        '文件变更',
        item.changes
          .filter(
            (c) => typeof c?.kind === 'string' && typeof c.path === 'string',
          )
          .map((c) => c.kind + '  ' + c.path)
          .join('\n'),
      )
  })

  const done = new Promise((resolve) =>
    child.once('close', (code) => {
      clearTimeout(timer)
      if (s.status === 'stopping') resolve({ status: 'stopped' })
      else if (
        code !== 0 ||
        failure ||
        !(cloud ? s.cloudThread : s.thread) ||
        !completed
      )
        resolve({
          status: 'failed',
          error: cloud
            ? '未能确认云端任务已完成，请在 Codex Cloud 核对任务和环境，避免重复提交。'
            : failure || stderr || '未收到本轮完成事件，退出码 ' + code,
        })
      else resolve({ status: 'done' })
    }),
  )
  child.stdin.on('error', () => {})
  child.stdin.end(prompt)
  let timer
  function stop() {
    function signal(sig) {
      if (!child.pid) return
      try {
        if (process.platform === 'win32') child.kill(sig)
        else process.kill(-child.pid, sig)
      } catch (err) {
        if (err.code !== 'ESRCH') throw err
      }
    }
    if (cloud)
      add('提示', '已停止本地跟踪，请在 Codex Cloud 核对远端任务状态。')
    signal('SIGTERM')
    timer = setTimeout(() => signal('SIGKILL'), 2500)
    timer.unref()
  }
  return { stop, done }
}
