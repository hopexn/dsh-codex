const toolIcons = {
  命令: 'terminal',
  工具: 'plugin',
  MCP: 'plugin',
  搜索: 'search',
  子代理: 'person',
  文件变更: 'files',
  未应用的变更: 'files',
}

function isCommandResult(kind) {
  return (
    kind === '执行中' ||
    kind === '命令结果' ||
    kind === '命令中断' ||
    /^退出码 -?\d+$/.test(kind)
  )
}

// Group the presentation only. Pair parallel commands by id before
// grouping, even when output arrives after another command or a reply.
function transcriptRows(messages) {
  const commands = new Set()
  const results = new Map()
  for (const m of messages) {
    if (!m.commandId) continue
    if (m.kind === '命令') commands.add(m.commandId)
    else if (isCommandResult(m.kind)) results.set(m.commandId, m)
  }
  const rows = []
  let group
  function flush() {
    if (!group) return
    if (group.calls.length) rows.push(group)
    else rows.push(...group.steps, ...(group.diff ? [group.diff] : []))
    group = null
  }
  for (const row of messages) {
    const { commandId, turnId } = row
    const output = isCommandResult(row.kind)
    if (
      output &&
      commandId &&
      (commands.has(commandId) || results.get(commandId) !== row)
    )
      continue
    // Older snapshots and late results can lack the original command.
    // Keep the output in the tool group, never in the error notice.
    const message = output
      ? { kind: '命令', text: '', key: row.key, commandId, turnId }
      : row
    const { kind } = message
    const call = Object.hasOwn(toolIcons, kind)
    const note = kind === 'Codex' && message.commentary && !message.plan
    if (!call && !note && kind !== '差异') {
      flush()
      rows.push(message)
      continue
    }
    if (
      (turnId && group?.turnId && group.turnId !== turnId) ||
      (kind === '差异' && group?.diff)
    )
      flush()
    group ||= { steps: [], calls: [], turnId }
    group.turnId ||= turnId
    if (kind === '差异') {
      group.diff = message
      continue
    }
    if (note) {
      group.steps.push(message)
      continue
    }
    const result = output ? row : results.get(commandId)
    const exit = result?.kind
    const failed =
      kind === '未应用的变更' ||
      message.toolState === 'failed' ||
      result?.toolState === 'failed' ||
      (exit?.startsWith('退出码 ') && exit !== '退出码 0')
    const interrupted = exit === '命令中断' && !failed
    const running =
      kind === '命令'
        ? !result || exit === '执行中'
        : message.toolState === 'running'
    const step = { message, result, failed, interrupted, running }
    group.steps.push(step)
    group.calls.push(step)
  }
  flush()
  return rows
}

// Keep the CLI's public progress messages visible while the tool details
// are folded. Expanding uses the same rows in their original order.
function visibleToolSteps(group, open, active) {
  if (open) return group.steps
  return active ? group.steps.filter((step) => step.commentary) : []
}

function toolSummary(calls, active) {
  const count = calls.length
  const has = (kind) => calls.every((step) => step.message.kind === kind)
  const pending = active && calls.findLast((step) => step.running)
  let label = has('命令')
    ? tr('已运行 ') + count + tr(' 条命令')
    : has('搜索')
      ? tr('已搜索 ') + count + tr(' 次')
      : has('文件变更') && count === 1
        ? tr('已修改 ') +
          calls[0].message.text.split('\n').length +
          tr(' 个文件')
        : tr('已调用 ') + count + tr(' 次工具')
  if (pending) {
    const name = {
      命令: tr('正在运行命令'),
      搜索: tr('正在搜索'),
      子代理: tr('正在协调子代理'),
    }[pending.message.kind]
    label =
      (name || tr('正在调用工具')) +
      (count > 1 ? ' · ' + count + tr(' 次调用') : '')
  }
  const errors = calls.filter((step) => step.failed).length
  const stopped = calls.filter(
    (step) => step.interrupted || (step.running && !active),
  ).length
  return { label, pending, errors, stopped }
}

// Trim only a recognized outer shell launcher in the one-line preview.
// The open disclosure always shows the unmodified command.
function commandPreview(text) {
  const parts = text.match(
    /^(?:\/(?:usr\/)?bin\/)?(?:ba|z|da)?sh -l?c (['"])([\s\S]+)\1$/,
  )
  if (!parts) return text
  return parts[1] === '"' ? parts[2].replace(/\\"/g, '"') : parts[2]
}

// Only interpret simple, complete results. Shell pipelines, partial
// streams and ambiguous output stay in the verbatim terminal view.
function structuredOutput(command, output) {
  if (
    !output ||
    output === '（无输出）' ||
    output.length > 64000 ||
    /[;&|$<>\x60\\\r\n]/.test(command) ||
    /[\x00\x1b]|…（前文已截断）|tokens truncated/.test(output)
  )
    return
  const lines = output.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
  if (lines.length > 1000) return
  const path = command.match(/^cat (?:-- )?([\w./][\w./-]*)$/)?.[1]
  if (path && ui.ReadBlock)
    return atom(ui.ReadBlock, {
      label: path,
      lang: ui.languageForPath?.(path),
      labels: blockLabels(),
      totalLines: lines.length,
      lines: lines.map((text, i) => ({ number: i + 1, text })),
    })
  if (!ui.SearchBlock) return
  const common = {
    labels: blockLabels(),
    truncated: false,
    total: lines.length,
  }
  if (
    /^(?:git ls-files|rg --files)$/.test(command) &&
    lines.every((line) => line && !/[:\x00-\x1f]/.test(line))
  )
    return atom(ui.SearchBlock, { ...common, kind: 'paths', paths: lines })
  if (!/^(?:rg|grep) -[riRF]*n[riRF]* \S/.test(command)) return
  const files = []
  for (const text of lines) {
    const hit = text.match(/^([^:]+):([1-9]\d*):(.*)$/)
    if (!hit) return
    const [, path, number, line] = hit
    if (files.at(-1)?.path !== path) files.push({ path, matches: [] })
    files.at(-1).matches.push({ lineNumber: Number(number), line })
  }
  return atom(ui.SearchBlock, { ...common, kind: 'matches', files })
}
function CommandOutput({ step, active }) {
  const [raw, setRaw] = useState(false)
  const { message, result, failed, interrupted, running } = step
  const exit = result?.kind?.match(/^退出码 (-?\d+)$/)
  const view = useMemo(
    () =>
      !failed && !running && !interrupted && result?.kind === '退出码 0'
        ? structuredOutput(commandPreview(message.text), result.text)
        : null,
    [
      failed,
      running,
      interrupted,
      message.text,
      result?.kind,
      result?.text,
      language(),
    ],
  )
  return h(
    Fragment,
    null,
    view &&
      h(
        'button',
        {
          type: 'button',
          className: 'cx-output-mode',
          onClick: () => setRaw(!raw),
        },
        raw ? tr('结构化预览') : tr('原始输出'),
      ),
    (!raw && view) ||
      atom(ui.TerminalBlock, {
        command: message.text || '…',
        output: result?.text,
        copyText: result?.text,
        labels: {
          ...blockLabels(),
          copy: tr('复制命令输出'),
          noExitCode: failed ? tr('失败') : tr('已中断'),
        },
        running: running && active && !interrupted,
        exitCode:
          interrupted || (running && !active)
            ? null
            : exit
              ? Number(exit[1])
              : failed
                ? null
                : undefined,
      }),
  )
}
function ToolStep({ step, active, onResize }) {
  const [expanded, setExpanded] = useState(false)
  const { message, result, failed, interrupted, running } = step
  const { kind } = message
  const ms = result?.durationMs ?? message.durationMs
  const status = failed
    ? result?.kind.startsWith('退出码 ')
      ? tr('退出码 ') + result.kind.slice('退出码 '.length)
      : tr('失败')
    : interrupted || (running && !active)
      ? tr('已中断')
      : running
        ? tr('执行中')
        : ''
  const meta = h(
    'span',
    { className: 'cx-step-meta' },
    status && h('span', { className: failed ? 'cx-error' : '' }, status),
    ms > 0 && duration(ms),
  )
  if (kind === '命令') {
    const text = message.text || tr('命令输出（原命令不可用）')
    const brief = commandPreview(text)
    return h(
      'details',
      {
        className: 'cx-command',
        onToggle: (e) => {
          setExpanded(e.currentTarget.open)
          onResize?.()
        },
      },
      h(
        'summary',
        null,
        icon('terminal', 16),
        h(
          'span',
          { className: 'cx-crop', title: text },
          brief !== text &&
            h('span', { className: 'cx-brief-command' }, brief),
          h(
            'span',
            { className: brief !== text ? 'cx-raw-command' : undefined },
            text,
          ),
        ),
        meta,
        icon('right', 14),
      ),
      ui.TerminalBlock
        ? expanded && h(CommandOutput, { step, active })
        : h(
            'div',
            { className: 'cx-shell' },
            h(
              'div',
              { className: 'cx-flex' },
              h('span', null, result?.kind || status),
              result?.text &&
                h(Copy, { text: result.text, label: tr('复制命令输出') }),
            ),
            h('pre', null, result?.text || tr('暂无输出')),
          ),
    )
  }
  const { text } = message
  const description = message.toolState
    ? text.replace(/^(已完成|进行中|失败)( · |$)/, '')
    : text
  return h(
    'div',
    { className: 'cx-step-line' },
    icon(toolIcons[kind], 16),
    h(
      'div',
      null,
      h('span', { className: 'cx-step-label' }, tr(kind)),
      description && h('span', { className: 'cx-step-text' }, description),
    ),
    meta,
  )
}

function ToolGroup({ group, active, render, hit, onResize }) {
  const id = useId()
  const [open, setOpen] = useState(
    () =>
      !!hit?.itemId &&
      group.steps.some((step) =>
        (step.message || step).key?.endsWith('-' + hit.itemId),
      ),
  )
  const previous = useRef(open)
  useLayoutEffect(() => {
    if (open !== previous.current) onResize()
    previous.current = open
  }, [open, onResize])
  const { label, pending, errors, stopped } = toolSummary(
    group.calls,
    active,
  )
  const visible = visibleToolSteps(group, open, active)
  const steps = h(
    'ol',
    { id, hidden: !visible.length, className: 'cx-timeline' },
    visible.map((step, i) => {
      const m = step.message || step
      return h(
        'li',
        { key: m.key || m.commandId || i },
        step.message
          ? h(ToolStep, { step, active, onResize })
          : h(
              'div',
              { className: 'cx-step-line cx-progress-note' },
              icon('chat', 16),
              render(m),
            ),
      )
    }),
  )
  if (ui.DisclosureRow)
    return h(
      'div',
      { className: 'cx-tools' },
      h(
        'div',
        { 'data-cx-ui': '' },
        h(ui.DisclosureRow, {
          title: [
            label,
            errors && errors + tr(' 次失败'),
            stopped && stopped + tr(' 次中断'),
          ]
            .filter(Boolean)
            .join(' · '),
          running: !!pending,
          open,
          expandable: true,
          expandOnRowClick: true,
          previewChevron: true,
          icon: ui.StateDot
            ? h(ui.StateDot, {
                state: pending
                  ? 'ongoing'
                  : errors
                    ? 'error'
                    : stopped
                      ? 'warning'
                      : 'done',
              })
            : icon('terminal', 16),
          onToggle: () => setOpen(!open),
          headerAccessory: group.diff && render(group.diff),
        }),
      ),
      steps,
    )
  return h(
    'div',
    { className: 'cx-tools' },
    h(
      'div',
      { className: 'cx-tools-bar' },
      h(
        'button',
        {
          type: 'button',
          className: 'cx-tools-toggle',
          'aria-expanded': open,
          'aria-controls': id,
          onClick: () => setOpen(!open),
        },
        h('span', { className: pending ? 'cx-step-live' : '' }, label),
        errors > 0 &&
          h('span', { className: 'cx-error' }, errors + tr(' 次失败')),
        stopped > 0 && h('span', null, stopped + tr(' 次中断')),
        icon('right', 15),
      ),
      group.diff && render(group.diff),
    ),
    steps,
  )
}

// Index the visible user bubbles, not tool rows. A restored turn can have
// several user messages; a live steer has no CLI item ID yet.
function conversationTurns(messages) {
  const turns = []
  let current,
    bubble = -1
  for (const message of messages) {
    if (message.kind === '你') {
      bubble++
      if (
        current &&
        (message.steer || (message.turnId && current.id === message.turnId))
      )
        continue
      current = {
        id: message.turnId,
        key: message.turnId || message.key || 'input-' + bubble,
        bubble,
        prompt: message.text,
      }
      turns.push(current)
    } else if (
      current &&
      message.kind === 'Codex' &&
      !message.commentary &&
      (!message.turnId || !current.id || current.id === message.turnId)
    ) {
      current.answer = message.text
    }
  }
  return turns
}

function turnPreview(text, limit, markdown = false) {
  let snippet = text.slice(0, limit * 2)
  if (markdown)
    snippet = snippet
      .replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*\|[ \t:|-]*$/gm, '')
      .replace(
        /^\|(.+)\|\s*$/gm,
        (_, row) => row.replace(/\|/g, ' · ') + '  ',
      )
      .replace(/^#{1,6}\s+|^```\w*|\*\*|`/gm, '')
      .replace(/\[([^\]\n]+)\]\([^\n)]+\)/g, '$1')
  const value = snippet.replace(/\s+/g, ' ').trim()
  return value.length > limit || text.length > limit * 2
    ? value.slice(0, limit - 1).trimEnd() + '…'
    : value
}
