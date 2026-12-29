// DSH's deliverable cards belong to its own turn events. Codex supplies
// message-scoped handles instead. Use the same native buttons, file icons,
// document sidebar and save service for these rows.
function replyFilePath(file) {
  return file.sandbox ? '/mnt/data/' + file.path : file.path
}

function findFileLabel(session) {
  return session.serverFiles ? tr('查找文件') : tr('查找项目副本')
}

function FileReply({ text, files, session, openFile, insertExport, preview, ...props }) {
  const buttons = useRef(new Map())
  const targets = new Map()
  const edits = []
  for (const file of files) {
    const path = replyFilePath(file)
    targets.set(path, file)
    if (file.sandbox) targets.set('sandbox:' + path, file)
    else {
      targets.set('./' + path, file)
      targets.set(session.project + '/' + path, file)
    }
    // Preserve the label and route only recognized links through openFile.
    const destination = (file.sandbox ? '' : './') +
      path.split('/').map(encodeURIComponent).join('/').replaceAll('(', '%28').replaceAll(')', '%29')
    for (const [at, length] of file.links || []) edits.push({ at, length, destination })
  }
  let rendered = text
  for (const { at, length, destination } of edits.sort((a,b) => b.at - a.at))
    rendered = rendered.slice(0, at) + destination + rendered.slice(at + length)
  function mention(value) {
    const file = targets.get(value)
    if (file && !session.cloud)
      return {
        title: value,
        label: (file.sandbox ? findFileLabel(session) : tr('预览')) + ' · ' + value,
        open: () => buttons.current.get(file.id)?.click(),
      }
  }
  return h(Reply, {
    ...props,
    text: rendered,
    original: text,
    fileMention: mention,
    preview: (path, line) => {
      const file = mention(path)
      if (file) file.open()
      else if (!session.cloud) preview(path, line)
    },
    fileRows: files.map((file) =>
      h(ReplyFile, {
        // Drop pending requests and host matches when access changes.
        key: session.id + file.id + !!(file.sandbox && session.serverFiles),
        session,
        file,
        openFile,
        insertExport,
        trigger: (node) => {
          if (node) buttons.current.set(file.id, node)
          else buttons.current.delete(file.id)
        },
      }),
    ),
  })
}

async function saveReplyFile(blob, name, mode) {
  const actions = hostContext?.get?.('fileActions')
  if (!actions?.save) {
    if (mode !== 'download') throw Error()
    downloadBlob(blob, name)
    return 'requested'
  }
  // Only supply the verified original bytes. Never forward a model URL to
  // the browser or the desktop download manager.
  const url = URL.createObjectURL(blob)
  try {
    return (await actions.save({ url, name }, mode)).status
  } finally {
    URL.revokeObjectURL(url)
  }
}

function ReplyFile({ session, file, openFile, insertExport, trigger }) {
  const [found, setFound] = useState(null)
  const [status, setStatus] = useState(null)
  const pending = useRef(null)
  useLayoutEffect(() => () => pending.current?.abort(), [])
  const name = basename(file.path)
  const remote = !!session.cloud
  const path = replyFilePath(file)
  const saveAs = hostContext?.get?.('fileActions')?.canSaveAs
  async function run(operation, target) {
    if (pending.current || remote) return
    const ctrl = new AbortController()
    pending.current = ctrl
    setStatus({ busy: true })
    if (operation === 'find') setFound(null)
    let next
    try {
      const saving = operation === 'download' || operation === 'saveAs'
      const result = await request(session.id, {
        action: 'replyFile',
        project: session.project,
        fileId: file.id,
        operation: saving ? 'download' : operation,
        ...(operation === 'find' && session.serverFiles && { includeServer: true }),
        path: target,
      }, ctrl.signal)
      if (ctrl.signal.aborted) return
      if (operation === 'find') {
        setFound(result)
        if (!result.server && !result.files.length) next = { missing: true }
      } else if (saving) {
        const saved = await saveReplyFile(result, name, operation)
        if (saved !== 'cancelled') next = { saved }
      } else if (!openFile || !(await openFile({
        path: result.path,
        server: result.server === true && session.serverFiles && result.path === path,
        signal: ctrl.signal,
      }))) {
        next = { unavailable: true }
      }
    } catch (error) {
      next = { error: error.message || '下载失败，请重试。' }
    } finally {
      if (!ctrl.signal.aborted) {
        pending.current = null
        setStatus(next)
      }
    }
  }
  function button(label, onClick, ref, glyph) {
    const props = {
      ref,
      type: 'button',
      disabled: !!status?.busy,
      onClick,
    }
    return ui.Button
      ? atom(ui.Button, { ...props, variant: 'outline', size: 'sm', icon: glyph && icon(glyph, 15) }, label)
      : h('button', props, glyph && icon(glyph, 15), label)
  }
  function controls(path) {
    return h('div', { className: 'cx-flex cx-file-controls' },
      button(tr('预览'), () => run('preview', path), file.sandbox ? undefined : trigger),
      button(tr('下载'), () => run('download', path), undefined, 'download'),
      saveAs && button(tr('另存为'), () => run('saveAs', path)),
    )
  }
  function match({ path, size }) {
    return h('div', { key: path, className: 'cx-flex cx-file-row' },
      h('span', { className: 'cx-file-path' }, path, ' ·\u00a0', size.toLocaleString(language()), '\u00a0B'),
      controls(path),
    )
  }
  const feedback =
    remote ? tr('云端回复未附带可读取的文件，请在原任务中导出。')
      : status?.busy ? tr('正在处理…')
      : status?.missing ? (session.serverFiles
        ? tr('未找到可读取的服务器文件或项目副本。请检查路径、权限和文件大小。')
        : tr('项目中没有可用副本。当前权限仅查找项目内的文件。'))
      : status?.unavailable ? tr('当前工作区没有可用的 DSH 预览器，请下载后打开。')
      : status?.error ? tr(status.error)
      : status?.saved === 'saved' ? tr('已保存')
      : status?.saved === 'requested' ? tr('已请求下载')
      : ''
  return h('section', { className: 'cx-reply-file', 'aria-label': path },
    h('div', { className: 'cx-flex cx-file-row' },
      h('div', { className: 'cx-flex cx-file-name' },
        fileIcon(file.path, false, 28),
        h('div', { className: 'cx-crop', title: path },
          h('div', { className: 'cx-crop' }, name),
          path !== name && !found?.server && h('small', { className: 'cx-crop' }, path),
        ),
      ),
      !remote && (file.sandbox
        ? button(findFileLabel(session), () => run('find'), trigger, 'search')
        : controls(file.path)),
    ),
    found?.server && h(Fragment, null,
      h('small', { role: 'status' }, tr('DSH 服务器')),
      match(found.server),
    ),
    !!found?.files.length && h(Fragment, null,
      h('small', { role: 'status' }, tr('以下为当前项目中的同名文件，请核对路径。')),
      found.files.map(match),
    ),
    feedback && h('small', { role: status?.error ? 'alert' : 'status' }, feedback),
    insertExport && (status?.missing || status?.error) &&
      button(tr('起草重新导出请求'), () =>
        insertExport(tr('请根据原任务重新导出文件 {name}，保存到当前项目的 outputs/ 目录。核实文件存在后，给出项目相对路径的 Markdown 链接。无法生成时请说明原因。', { name: JSON.stringify(name) }))),
  )
}
