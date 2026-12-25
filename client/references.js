const empty = { projects: [], list: [], messages: [] }
function fileReference(path) {
  return '@' + (/[\s"]/.test(path) ? JSON.stringify(path) : path)
}
// DSH's public fileDrag.read yields a File without its workspace path.
// The sidebar exposes exact entry paths but no drag source in rc.5.
// Bind only during the linked session and leave existing drags alone.
const referenceType = 'application/x-dsh-codex-reference'
function relativeEntry(root, path) {
  if (!root || typeof path !== 'string') return
  const prefix = root.replace(/[/\\]+$/, '') + '/'
  if (!path.startsWith(prefix)) return
  const relative = path.slice(prefix.length)
  if (
    relative
      .split('/')
      .some(
        (part) =>
          !part ||
          part === '..' ||
          part === '.' ||
          /[\x00-\x1f\\]/.test(part),
      )
  )
    return
  return relative
}
function useFileReferences(link, project, key, enabled, insert) {
  const active = useRef(null),
    latest = useRef(insert)
  useLayoutEffect(() => {
    latest.current = insert
  })
  useEffect(() => {
    if (!enabled || !link || link.project !== project) return
    const actions = hostContext?.get?.('contextMenus')
    let closed = false,
      prepared
    const dispose = actions?.register?.({
      id: 'codex.file-reference',
      target: 'file',
      order: 185,
      resolve({ sessionId, path }) {
        const relative = relativeEntry(project, path)
        if (!relative || sessionId !== link.id) return []
        return [
          {
            id: 'reference',
            label: tr('引用到 Codex'),
            run: () => {
              if (!closed) latest.current(relative)
            },
          },
        ]
      },
    })
    const selector =
      '[data-rightbar-col] [data-files-entry="file"][data-files-path]'
    function restore() {
      if (prepared?.getAttribute('draggable') === 'true')
        prepared.removeAttribute('draggable')
      prepared = null
    }
    function prepare(e) {
      const row = e.target.closest?.(selector)
      if (prepared === row) return
      restore()
      if (
        !row ||
        row.hasAttribute('draggable') ||
        !relativeEntry(project, row.dataset.filesPath)
      )
        return
      prepared = row
      row.draggable = true
    }
    function start(e) {
      if (
        !prepared ||
        e.target !== prepared ||
        !e.dataTransfer ||
        e.defaultPrevented
      )
        return
      const path = relativeEntry(project, prepared.dataset.filesPath)
      if (!path) return
      active.current = { path, key, token: localId() }
      e.dataTransfer.setData(referenceType, active.current.token)
      e.dataTransfer.effectAllowed = 'copy'
    }
    function end() {
      active.current = null
      restore()
    }
    document.addEventListener('pointerdown', prepare, true)
    document.addEventListener('dragstart', start)
    document.addEventListener('dragend', end)
    return () => {
      closed = true
      dispose?.()
      end()
      document.removeEventListener('pointerdown', prepare, true)
      document.removeEventListener('dragstart', start)
      document.removeEventListener('dragend', end)
    }
  }, [link, project, key, enabled])
  function drag(e) {
    if (
      !active.current ||
      active.current.key !== key ||
      !e.dataTransfer.types.includes(referenceType)
    )
      return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    if (
      e.type === 'drop' &&
      e.dataTransfer.getData(referenceType) === active.current.token
    ) {
      const path = active.current.path
      active.current = null
      latest.current(path)
    }
  }
  return { onDragOverCapture: drag, onDropCapture: drag }
}

function SourceView({ source, preview, insert }) {
  const [selected, selectLine] = useState(null)
  const currentLine = selected ?? source?.line
  if (!source || source.error)
    return h(
      'p',
      { className: 'cx-lead' },
      source?.error || tr('正在读取…'),
    )
  return h(
    Fragment,
    null,
    h(
      'div',
      { className: 'cx-flex cx-source-actions' },
      ui.ReferenceChip &&
        atom(ui.ReferenceChip, {
          appearance: 'file',
          label: basename(source.path),
          title: source.path,
        }),
      source.total + tr(' 行'),
      h(
        'button',
        {
          className: 'cx-action',
          onClick: () => {
            insert(fileReference(source.path) + ':' + currentLine)
          },
        },
        tr('引用此行'),
      ),
      source.start > 1 &&
        h(
          'button',
          {
            onClick: () =>
              preview(source.path, Math.max(1, source.start - 1)),
          },
          tr('上一段'),
        ),
      source.start + source.lines.length <= source.total &&
        h(
          'button',
          {
            onClick: () =>
              preview(source.path, source.start + source.lines.length),
          },
          tr('下一段'),
        ),
    ),
    h(
      'pre',
      { className: 'cx-source' },
      source.lines.map((line, i) =>
        h(
          'div',
          {
            key: i,
            className:
              source.start + i === currentLine ? 'cx-source-active' : '',
          },
          h(
            'button',
            {
              type: 'button',
              title: tr('选择第 {line} 行', { line: source.start + i }),
              'aria-pressed': source.start + i === currentLine,
              onClick: () => selectLine(source.start + i),
            },
            source.start + i,
          ),
          line,
        ),
      ),
    ),
  )
}
