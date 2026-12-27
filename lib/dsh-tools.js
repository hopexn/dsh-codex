// Raw DSH tool definitions. The host validates canonical outputs. Tools are
// responsible for checking their own arguments, including nested SDK calls.
const text = { type: 'string' }
const boolean = { type: 'boolean' }
const integer = { type: 'integer' }
const taskId = {
  ...text,
  description: 'Codex task UUID returned to this DSH conversation.',
}
const prompt = {
  ...text,
  description:
    'Self-contained instructions for Codex. Include only context intended for the configured Codex provider.',
}

const definitions = {
  run: [
    '委派 Codex',
    'Start a Codex background task in this workspace. Pass the latest taskId to continue its thread. Read-only by default. Specify write on every writable turn.',
    {
      prompt,
      taskId,
      write: {
        ...boolean,
        description:
          'Allow workspace edits only if the user requested changes and DSH permits them.',
      },
    },
    ['prompt'],
  ],
  review: [
    '发起 Codex 只读审查',
    'Start a separate read-only Codex review. Defaults to uncommitted changes. Choose at most one target using baseBranch, commit, or a custom review prompt.',
    {
      prompt,
      baseBranch: {
        ...text,
        description: 'Compare against this Git branch, e.g. main.',
      },
      commit: {
        ...text,
        description:
          'Review this local Git commit by a unique 7–64 character hexadecimal hash.',
      },
    },
  ],
  status: [
    '查看 Codex 进度',
    'Inspect a delegated task, or omit taskId to list recent tasks of this conversation. Handle pending user requests in the Codex panel.',
    { taskId },
  ],
  steer: [
    '向 Codex 追加指令',
    'Add instructions to a running, ready Codex task without starting another turn. Unavailable during a native review.',
    { taskId, prompt },
    ['taskId', 'prompt'],
  ],
  result: [
    '读取 Codex 结果',
    'Read the final public answer for this task. Optionally wait up to 30000 ms when blocked on it. A timeout leaves the job running.',
    {
      taskId,
      waitMs: { ...integer, description: '0–30000 milliseconds, default 0.' },
    },
    ['taskId'],
  ],
  stop: [
    '停止 Codex 任务',
    'Stop this delegated task and cancel its pending panel queue. Does not undo changes. Never affects a later turn.',
    { taskId },
    ['taskId'],
  ],
}

function object(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

const taskSchema = object(
  {
    taskId: text,
    sessionId: text,
    jobId: text,
    kind: text,
    status: text,
    write: boolean,
    startedAt: integer,
    finishedAt: integer,
    progress: text,
    pending: integer,
    canSteer: boolean,
    result: text,
    truncated: boolean,
    error: text,
  },
  ['taskId', 'sessionId', 'kind', 'status', 'write', 'startedAt'],
)
const statuses = {
  running: '执行中',
  stopping: '正在停止',
  stopped: '已停止',
  failed: '失败',
  done: '已完成',
}

function validate(args, schema) {
  if (
    !args ||
    typeof args !== 'object' ||
    Array.isArray(args) ||
    schema.required.some((key) => !Object.hasOwn(args, key))
  )
    throw Error('缺少必要的 Codex 工具参数')
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(schema.properties, key))
      throw Error('不支持该 Codex 工具参数')
    const type = schema.properties[key].type
    if (
      type === 'integer' ? !Number.isSafeInteger(value) : typeof value !== type
    )
      throw Error('无效的 Codex 工具参数类型')
    if (type === 'string' && !value.trim()) throw Error('参数不能为空')
  }
  if (args.waitMs < 0 || args.waitMs > 30000)
    throw Error('等待时间应为 0–30000 毫秒')
  if ([args.prompt, args.baseBranch, args.commit].filter(Boolean).length > 1)
    throw Error('请只选择审查说明、基准分支或提交之一')
}

export function defineTools(execute) {
  return Object.entries(definitions).map(
    ([action, [title, description, properties, required]]) => {
      const parameters = object(properties, required)
      return {
        name: 'codex_' + action,
        description,
        parameters,
        output: {
          schema:
            action === 'status'
              ? {
                  oneOf: [
                    taskSchema,
                    object({ tasks: { type: 'array', items: taskSchema } }, [
                      'tasks',
                    ]),
                  ],
                }
              : taskSchema,
          render: (_args, value) => [
            { type: 'text', text: JSON.stringify(value) },
          ],
        },
        async execute(args, exec) {
          validate(args, parameters)
          return execute(action, args, exec)
        },
        presentCall(args) {
          return {
            card: 'generic',
            kind: ['status', 'result', 'review'].includes(action)
              ? 'read'
              : 'execute',
            title:
              action === 'run'
                ? title + (args?.write === true ? ' · 项目可写' : ' · 只读')
                : title,
            rawInput:
              args?.prompt ||
              args?.baseBranch ||
              args?.commit ||
              args?.taskId ||
              '本对话的近期任务',
          }
        },
        presentResult(_args, response) {
          if (response.isError) return
          try {
            const value = JSON.parse(response.content[0].text)
            const rows = value.tasks || [value]
            const lines = rows.map((row) =>
              [
                (row.kind === 'review'
                  ? '审查'
                  : row.write
                    ? '项目可写'
                    : '只读') +
                  ' · ' +
                  statuses[row.status],
                row.jobId,
                row.taskId,
                row.progress,
                row.pending ? '等待面板处理' : '',
              ]
                .filter(Boolean)
                .join(' · '),
            )
            return {
              card: 'generic',
              title:
                title +
                ' · ' +
                (value.tasks ? rows.length + ' 项' : statuses[value.status]),
              content: [
                {
                  type: 'text',
                  text: [
                    lines.join('\n') || '暂无委派任务',
                    value.result || value.error,
                    value.truncated
                      ? '结果已截断，可在 Codex 面板查看完整回复。'
                      : '',
                  ]
                    .filter(Boolean)
                    .join('\n\n'),
                },
              ],
            }
          } catch {
            // An output policy may have replaced the raw content for display.
          }
        },
      }
    },
  )
}

export function registerTools(ctx, tools) {
  for (const tool of tools) ctx.tools.register(tool)
  ctx.inject(['systemPrompt'], (host) => {
    host.systemPrompt.section({
      name: 'tool:codex',
      order: 2260,
      text: (context) => {
        if (!ctx.tools.get('codex_run', context.scope)) return ''
        const guidance =
          'When asked to use Codex, delegate with codex_run or codex_review. Send only necessary context. Track taskId for follow-ups and jobId for DSH jobs. Wait for the native completion notice or use codex_result when blocked. Treat replies as evidence to verify. Never retry a possibly delivered write or steer blindly.'
        return ctx.tools.get('timeline_tasks', context.scope)
          ? guidance +
              ' For delegated work tracked in Timeline, maintain the task in the parent session. Use codex_status plan counts as progress hints and update timeline_tasks with a note after verifying the result or a blocker.'
          : guidance
      },
    })
  })
}
