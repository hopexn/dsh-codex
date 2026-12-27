import { randomUUID } from 'node:crypto'
import { openServer } from './app-server.js'

// Project checks are explicit browser preferences, never extracted from agent
// messages. One argv vector per line, without shell parsing or interpolation.
export function checkCommands(value = []) {
  if (
    !Array.isArray(value) ||
    value.length > 3 ||
    value.some(
      (line) =>
        typeof line !== 'string' ||
        !line.trim() ||
        line.length > 256 ||
        /[\x00-\x1f\x7f|;&<>"'`$\\\p{Cf}]/u.test(line),
    )
  )
    throw Error('请填写最多 3 条验收命令，每行限 256 字，不支持 Shell 语法。')
  return value.map((line) => line.trim())
}

export function projectChecks(
  { executable, cwd, env },
  commands,
  valid,
  publish,
) {
  const server = openServer({ executable, cwd, env, experimentalApi: true })
  let stopped = false
  let processId
  async function execute() {
    const results = []
    try {
      for (const line of checkCommands(commands)) {
        if (stopped || !valid()) throw Error('验收已中断')
        processId = randomUUID()
        const start = Date.now()
        publish({ id: processId, line })
        let result
        try {
          const { stdout, stderr, exitCode } = await server.call(
            'command/exec',
            {
              processId,
              cwd,
              command: line.split(/\s+/u),
              timeoutMs: 120000,
              outputBytesCap: 12000,
              sandboxPolicy: { type: 'workspaceWrite', networkAccess: false },
            },
            130000,
          )
          if (
            !Number.isSafeInteger(exitCode) ||
            typeof stdout !== 'string' ||
            typeof stderr !== 'string'
          )
            throw Error()
          result = {
            exitCode,
            output: [stdout, stderr].filter(Boolean).join('\n').slice(-12000),
          }
        } catch {
          result = {
            exitCode: null,
            output: '命令未能完成，请检查 CLI、沙箱和超时设置。',
          }
        }
        const row = {
          id: processId,
          line,
          ...result,
          durationMs: Date.now() - start,
        }
        processId = undefined
        publish(row)
        if (stopped || !valid()) throw Error('验收已中断')
        results.push(row)
        if (row.exitCode === null) break
      }
      return results
    } finally {
      await server.close()
    }
  }
  return {
    done: execute(),
    stop() {
      stopped = true
      if (processId)
        server
          .call('command/exec/terminate', { processId }, 2000)
          .catch(() => {})
          .finally(() => server.close())
      else server.close()
    },
  }
}

export function checkEvidence(rows) {
  return rows
    .map(({ line, exitCode, output }) =>
      JSON.stringify({ command: line, exitCode, output: output.slice(-1000) }),
    )
    .join('\n')
}
