function Copy({ text, label = tr('复制'), children, onFailure }) {
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (status) {
      const timer = setTimeout(() => setStatus(''), 1800)
      return () => clearTimeout(timer)
    }
  }, [status])
  async function copy() {
    try {
      await writeClipboard(text)
      setStatus(tr('已复制'))
    } catch {
      if (onFailure) return onFailure()
      setStatus(tr('请手动复制'))
    }
  }
  return h(
    'button',
    {
      className: 'cx-copy',
      type: 'button',
      'aria-label': label,
      title: label,
      onClick: copy,
    },
    children,
    status &&
      ui.Toast &&
      h(ui.Toast, {
        text: status,
        tone: status === tr('已复制') ? 'success' : undefined,
        onDone: () => setStatus(''),
      }),
    (!ui.Toast && status) ||
      icon(status === tr('已复制') ? 'check' : 'copy', 15),
  )
}

// Reply links are untrusted. Local code is fetched only after a click
// and only through the host's project-scoped, read-only preview.
function sourceTarget(raw) {
  try {
    if (/^file:\/\/\//i.test(raw)) raw = raw.slice(7)
    const value = decodeURIComponent(raw)
    const suffix = value.match(/(?:#L|:)(\d+)(?::\d+|[-–]L?\d+)?$/i)
    const file = suffix ? value.slice(0, suffix.index) : value
    if (
      !file ||
      file.startsWith('//') ||
      /[?:#\\\x00-\x1f]/.test(file) ||
      file.split('/').some((part) => part === '..' || /^\.[^.]/.test(part))
    )
      return
    return { file, line: Number(suffix?.[1]) || 1 }
  } catch {
    // Keep malformed links as literal text.
  }
}
function inline(text, preview) {
  return text
    .split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^[\]\n]+\]\([^\n()]+\))/gi)
    .map((s, i) => {
      if (i % 2 === 0) return s
      const split = s.indexOf('](')
      const target = s.startsWith('[')
        ? s.slice(split + 2, -1).trim()
        : s.slice(1, -1)
      const external = /^https?:\/\//i.test(target)
      if (
        preview &&
        !external &&
        (s.startsWith('[') ||
          (s.startsWith('`') &&
            /^[^\s]+\.\w{1,10}(?:#L|:)\d+(?::\d+|[-–]L?\d+)?$/i.test(
              target,
            )))
      ) {
        const source = sourceTarget(target)
        if (source) {
          const title =
            source.file + tr(' · 第 {line} 行', { line: source.line })
          return h(
            'button',
            {
              key: i,
              type: 'button',
              className: 'cx-source-ref',
              title,
              onClick: () => preview(source.file, source.line),
            },
            s.startsWith('[') ? s.slice(1, split) : h('code', null, target),
          )
        }
      }
      if (s.startsWith('[')) {
        if (!external) return s
        try {
          const url = new URL(target)
          if (url.username || url.password) return s
          return h(
            'a',
            {
              key: i,
              href: url.href,
              title: url.href,
              target: '_blank',
              rel: 'noopener noreferrer',
            },
            s.slice(1, split),
            icon('external', 12),
          )
        } catch {
          return s
        }
      }
      return s.startsWith('`')
        ? h('code', { key: i }, s.slice(1, -1))
        : h('strong', { key: i }, s.slice(2, -2))
    })
}

function replyTable(block, key, preview) {
  const lines = block.trim().split('\n')
  if (!lines[1]?.includes('|') || !lines[0].includes('|')) return
  const rows = lines.map((line) =>
    line
      .trim()
      .replace(/^\||\|$/g, '')
      .split(/(?<!\\)\|/)
      .map((cell) => cell.trim().replace(/\\\|/g, '|')),
  )
  const [header, divider, ...body] = rows
  if (
    !divider.every((cell) => /^:?-+:?$/.test(cell)) ||
    rows.some((row) => row.length !== header.length)
  )
    return
  const align = divider.map((cell) =>
    !cell.endsWith(':')
      ? 'left'
      : cell.startsWith(':')
        ? 'center'
        : 'right',
  )
  const row = (values, tag, index) =>
    h(
      'tr',
      { key: index },
      values.map((value, i) =>
        h(
          tag,
          { key: i, style: { textAlign: align[i] } },
          inline(value, preview),
        ),
      ),
    )
  return h(
    'div',
    { key, className: 'cx-reply-table', tabIndex: 0 },
    h(
      'table',
      null,
      h('thead', null, row(header, 'th', 0)),
      h(
        'tbody',
        null,
        body.map((values, i) => row(values, 'td', i)),
      ),
    ),
  )
}
const BrowserContext = createContext(null)
function openExternal(href, browser) {
  let url
  try {
    url = new URL(href)
  } catch {
    return
  }
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    return
  if (!browser?.(url.href))
    window.open(url.href, '_blank', 'noopener,noreferrer')
}
function NativeMarkdown({ text, preview, streaming, fileMention }) {
  const browser = useContext(BrowserContext)
  const mentions = useMemo(
    () => ({
      resolve(value) {
        const file = fileMention?.(value)
        if (file) return file
        if (
          !preview ||
          !/^[^\s]+\.\w{1,10}(?:#L|:)\d+(?::\d+|[-–]L?\d+)?$/i.test(value)
        )
          return
        const target = sourceTarget(value)
        if (!target) return
        const label =
          target.file + tr(' · 第 {line} 行', { line: target.line })
        return {
          label,
          title: label,
          open: () => preview(target.file, target.line),
        }
      },
    }),
    [preview, fileMention],
  )
  return h(
    'div',
    { 'data-cx-ui': '', className: 'cx-markdown' },
    h(
      ui.MarkdownDelegateProvider,
      {
        openExternalLink: (href) => openExternal(href, browser),
        openFile:
          preview && ((path, options) => preview(path, options?.line || 1)),
      },
      h(ui.MarkdownText, {
        text,
        labels: markdownLabels(),
        streaming,
        fileMentions: mentions,
      }),
    ),
  )
}

function canRenderMarkdown(text) {
  return (
    ui.MarkdownText && ui.MarkdownDelegateProvider && !text.includes('![')
  )
}
function Reply({ text, preview, fork, metrics, matched, streaming, documentName, original, fileRows, fileMention }) {
  // Keep image destinations inert. DSH's general-purpose renderer would
  // otherwise fetch remote images embedded in untrusted model output.
  const native = canRenderMarkdown(text)
  return h(
    'div',
    {
      className: 'cx-reply' + (matched ? ' cx-match' : ''),
      role: 'article',
      'aria-label': documentName || 'Codex',
    },
    native
      ? h(NativeMarkdown, { text, preview, streaming, fileMention })
      : text
          .split(/^[ \t]*```([^\n`]*)\n([\s\S]*?)^```[ \t]*$/gm)
          .map((part, i, parts) => {
            if (i % 3 === 1) return null
            if (i % 3 === 2 && ui.CodeBlock)
              return h(
                'div',
                { key: i, 'data-cx-ui': '' },
                h(ui.CodeBlock, {
                  code: part,
                  lang: parts[i - 1].trim(),
                  ...markdownLabels().code,
                }),
              )
            if (i % 3 === 2)
              return h(
                'div',
                { key: i, className: 'cx-code' },
                h(
                  'div',
                  { className: 'cx-flex' },
                  parts[i - 1].trim() || tr('代码'),
                  h(Copy, { text: part }),
                ),
                h('pre', null, part.trimEnd()),
              )
            return part
              .trim()
              .split(/(\n{2,}|^#{1,6} .+$)/m)
              .map((block, j) => {
                if (!block.trim()) return null
                if (/^#{1,6} /.test(block))
                  return h(
                    'h3',
                    { key: j },
                    inline(block.replace(/^#+ /, ''), preview),
                  )
                const table = replyTable(block, j, preview)
                if (table) return table
                return h(
                  'p',
                  { key: j },
                  inline(block.trim().replace(/^[-*] /gm, '•  '), preview),
                )
              })
          }),
    fileRows,
    !documentName &&
      h(
        'div',
        { className: 'cx-flex cx-reply-actions' },
        h(Copy, { text: original ?? text }),
        fork,
        metrics,
      ),
  )
}
