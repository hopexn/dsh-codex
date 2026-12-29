function Page({ tools, linked, renderFactorySlot, workspaces, dock }) {
  const [recent, setRecent] = useState(loadProjects)
  const [picking, setPicking] = useState(false)
  const [data, setData] = useState(empty)
  const [environments, setEnvironments] = useState({})
  const [view, setView] = useState(lastView)
  const globalPrefs = usePreferences()
  const [stored, setStored] = useState(true)
  const [screen, setScreen] = useState('')
  const previousScreen = useRef('')
  const [search, setSearch] = useState('')
  const [workingDiff, setWorkingDiff] = useState('')
  const [feedback, setFeedback] = useState('')
  const anchors = useRef({})
  const commandRequest = useRef(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [menu, setMenu] = useState(null)
  const [drafts, setDrafts] = useState(() => savedDrafts)
  const [reviewKey, review] = useState('')
  const [questionView, setQuestionView] = useState(null)
  const [located, setLocated] = useState(null)
  const [finding, setFinding] = useState(false)
  const restoringScroll = useRef(readingPositions.get(view.id))
  const [atEnd, setAtEnd] = useState(!restoringScroll.current)
  const [repair, refreshSnapshot] = useState(0)
  const [live, setLive] = useState(null)
  const draftFailure = useDraftPersistence(drafts)
  const ticket = useRef(0),
    editor = useRef(null),
    log = useRef(null),
    readingPosition = useRef(0),
    focusEditor = useRef(false),
    locked = useRef(false)
  const snapshot = data.list.find((s) => s.id === view.id)
  const newer =
    live &&
    live.id === view.id &&
    live.revision >= (snapshot?.revision ?? 0) &&
    data.busy === view.id
  const session = snapshot && newer ? { ...snapshot, ...live } : snapshot
  // Use the same completion stamp for display and read tracking. A user
  // can switch tasks after the last SSE frame but before the list refresh.
  const taskList = useMemo(() => {
    if (!newer) return data.list
    return data.list.map((s) => {
      if (s.id !== live.id) return s
      const requests = live.requests || []
      const questions = requests.filter((r) => r.kind === 'question').length
      return {
        ...s,
        status: live.status,
        updatedAt: live.updatedAt,
        delegation: live.delegation,
        needsInput: !!requests.length,
        questions,
        approvalsWaiting: requests.length - questions,
        queuePaused: live.queuePaused,
        queueCount: live.queue?.length || 0,
      }
    })
  }, [data.list, live, newer])
  const readState = useReadState(
    taskList,
    !screen && !located && !reviewKey && atEnd && data.id === view.id
      ? view.id
      : '',
  )
  const groups = taskGroups(taskList, readState.unread)
  const [fallbackNotice, setFallbackNotice] = useState('')
  useEffect(() => {
    if (data !== empty)
      reportTasks(taskList, screen ? '' : view.id, setFallbackNotice)
  }, [taskList, screen, view.id])
  useEffect(() => {
    if (!fallbackNotice) return
    const timer = setTimeout(() => setFallbackNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [fallbackNotice])
  const taskSummary = groups
    .map(([name, rows]) => name + ' ' + rows.length)
    .join(' · ')
  const waiting = taskList.some((s) => s.needsInput)
  // A terminal SSE frame can arrive before the next list snapshot.
  const busy =
    !!session && (newer ? activeStatus(session) : session.id === data.busy)
  const current = session?.project || view.project || ''
  const localProfile = globalPrefs.projects[current]
  const prefs = localProfile ? { ...globalPrefs, ...localProfile } : globalPrefs
  const canBrowse = !!(renderFactorySlot && workspaces?.create)
  const hostPicker = canBrowse && !data.fixedProjects ? workspaces : null
  const key = view.id || current
  const draft = drafts[key] || {}
  const prompt = draft.prompt || ''
  const questions =
    session?.requests?.filter((r) => r.kind === 'question') || []
  const seat = questionView?.sessionId === key ? questionView : null
  const question =
    seat?.record ??
    questions.find((r) => r.id === seat?.active) ??
    questions.findLast((r) => !seat?.hidden?.includes(r.id))
  function showQuestion(request) {
    setMenu(null)
    setQuestionView({
      sessionId: key,
      active: request.id,
      record: request.review ? request : null,
      hidden: seat?.hidden?.filter((id) => id !== request.id),
    })
  }
  function dismissQuestion() {
    setQuestionView({
      sessionId: key,
      hidden: [...(seat?.hidden || []), question.id],
    })
    focusEditor.current = true
  }
  const answerStore = useMemo(() => questionDrafts(key), [key])
  const previousRequests = useRef()
  const withdrawn = useMemo(() => new Set(), [key])
  const defaultWrite =
    prefs.access === 'full' && data.supportsFullAccess
      ? 'full'
      : prefs.access === 'write'
  const write = view.id
    ? (session?.write ?? false)
    : (draft.write ?? defaultWrite)
  const autoPlan =
    prefs.autoHandoff &&
    data.handoffModel &&
    (write === true || write === 'full') &&
    !session?.cloud &&
    !session?.delegation &&
    !draft.editTurn &&
    !['starting', 'running', 'stopping'].includes(session?.handoff?.status)
  const loading = data === empty && !error
  const unavailable = !data.projects.includes(current)
  const { toolButtons, openSource, browser, timeline, openHandoff, openPlan } =
    useProjectTools(
      tools,
      linked,
      unavailable ? '' : current,
      key,
      data.id === view.id ? session : null,
      () => {
        setMenu(null)
        setActionError('')
        review('')
      },
      setActionError,
    )
  const cannotResume =
    session && !busy && !session.resumable && !session.directOnly
  const attachments = useAttachments(
    key,
    pending || !!data.legacy || unavailable || !!cannotResume,
    setActionError,
  )
  const previousSessions = useRef([])
  useEffect(() => {
    if (!data.epoch) return
    const ids = new Set(data.list.map((row) => row.id))
    for (const sessionId of previousSessions.current)
      if (!ids.has(sessionId)) {
        attachments.discard(sessionId)
        rememberPosition(sessionId)
      }
    previousSessions.current = ids
  }, [data.list, data.epoch])
  const approvals =
    write !== 'full' &&
    !data.legacy &&
    (draft.approvals ??
      (view.id ? session?.approvals : prefs.approvals) ??
      false)
  const fast = draft.fast ?? session?.fast
  const followUp =
    busy &&
    !session.cloud &&
    !data.legacy &&
    session.status === 'running' &&
    !!session.runId
  const canSteer =
    followUp &&
    session.canSteer &&
    session.busyWrite === write &&
    !draft.plan
  const sendMode = prefs.steer && canSteer ? 'steer' : 'queue'
  const disabled =
    pending ||
    attachments.loading ||
    (busy && !followUp) ||
    (data.legacy && !!data.busy) ||
    unavailable ||
    (!!view.id && data.id !== view.id) ||
    (!prompt.trim() && !attachments.images.length) ||
    cannotResume ||
    !data.cli?.available
  const newPage = !view.id
  const [catalog, refresh] = useModelCatalog(
    !unavailable ? current : '',
    data.api,
  )
  const api = !!data.api
  const defaultModel = api
    ? catalog && !catalog.models.some((entry) => entry.id === prefs.apiModel)
      ? ''
      : prefs.apiModel || ''
    : prefs.model
  const model = draft.model ?? (session ? session.model || '' : defaultModel)
  const preferred = modelSettings(catalog, model, '').choices.includes(
    prefs.effort,
  )
    ? prefs.effort
    : ''
  const effort =
    draft.effort ?? (session ? session.effort || '' : preferred)
  const account = useAccount(
    screen === 'login' || screen === 'status',
    () => {
      if (!unavailable) refresh()
    },
  )
  const settings = modelSettings(catalog, model, effort)
  const info = contextInfo(session?.usage, catalog, settings)
  const quota = useQuota(
    api || unavailable || data.legacy || !data.cli?.available ? '' : current,
    account.state,
    prefs.warnQuota ||
      ['status', 'login'].includes(screen) ||
      menu?.key === 'usage',
  )

  const parsed = draft.editTurn ? null : prompt.match(slashPattern)
  const intent =
    !parsed &&
    !draft.plan &&
    !draft.direct &&
    !draft.editTurn &&
    !draft.skipDsh &&
    !session?.cloud &&
    !data.legacy &&
    composerIntent(prompt, prefs.naturalDsh, session)
  const directReview = intent
    ? (draft.intentReview ?? intent.review)
    : draft.directReview
  const listId = useId()
  const choices = menu?.key === 'commands' ? matchesFor(prompt) : []
  const activeIndex = Math.min(menu?.index || 0, choices.length - 1)
  function changeProvider(baseUrl) {
    setData((old) => ({ ...old, api: baseUrl }))
    patch({
      model: view.id ? '' : undefined,
      effort: view.id ? '' : undefined,
      fast: false,
    })
    refreshSnapshot((n) => n + 1)
    if (data.api === baseUrl && !unavailable) refresh()
  }
  function savePreferences(next) {
    const update = { ...next }
    if (api && next.model !== undefined) {
      update.apiModel = next.model
      delete update.model
    }
    const value = { ...globalPrefs, projects: { ...globalPrefs.projects } }
    if (next.projectOnly !== undefined) {
      if (next.projectOnly) value.projects[current] = projectProfile(prefs)
      else delete value.projects[current]
      delete update.projectOnly
    }
    if (localProfile && next.projectOnly === undefined) {
      const local = projectProfile(update)
      for (const name of Object.keys(local)) delete update[name]
      value.projects[current] = { ...localProfile, ...local }
    }
    Object.assign(value, update)
    setStored(storePreferences(value))
    const modelChanged =
      next.model !== undefined ||
      next.effort !== undefined ||
      next.projectOnly !== undefined
    if (
      modelChanged ||
      next.access !== undefined ||
      next.approvals !== undefined
    ) {
      // Session ids never receive the defaults of a new project draft.
      setDrafts((old) =>
        Object.fromEntries(
          Object.entries(old).map(([id, d]) => [
            id,
            data.projects.includes(id)
              ? {
                  ...d,
                  ...(modelChanged &&
                    ((!localProfile && next.projectOnly === undefined) ||
                      current === id) &&
                    !d.prompt && { model: undefined, effort: undefined }),
                  ...(next.access !== undefined && {
                    write:
                      d.prompt && d.write === false ? false : undefined,
                  }),
                  ...(next.approvals !== undefined && {
                    approvals: undefined,
                  }),
                }
              : d,
          ]),
        ),
      )
    }
  }
  const searching = menu?.key === 'files'
  const [fileState] = useResources(
    searching && !menu.reference ? 'mention' : null,
    current,
    menu?.query || '',
  )
  const files = fileState?.files || []
  const fileIndex = Math.min(menu?.index || 0, files.length - 1)
  const caret = useRef(null)
  useLayoutEffect(() => {
    if (caret.current === null || !editor.current) return
    editor.current.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [prompt, menu])
  function openFiles(query = '', inline = false) {
    const target = editor.current
    if (!target || target.disabled) return
    const end = target.selectionEnd
    setMenu({
      key: 'files',
      owner: key,
      label: tr('文件和文件夹'),
      target,
      query,
      index: 0,
      inline,
      start: inline ? end - query.length - 1 : target.selectionStart,
      end,
    })
  }
  function openReferences() {
    if (menu?.owner !== key || pending || data.legacy) return
    setMenu({
      ...menu,
      reference: true,
      original: prompt,
      wasInline: menu.inline,
      inline: false,
      start: Math.min(prompt.length, menu.start),
      end: Math.min(prompt.length, menu.end),
    })
  }
  function insertReference(quote) {
    if (
      menu.owner !== key ||
      menu.original !== prompt ||
      pending ||
      editor.current?.disabled
    ) {
      setMenu(null)
      setActionError(tr('当前草稿已变化，请重新选择要引用的消息。'))
      return
    }
    const before = prompt.slice(0, menu.start)
    const after = prompt.slice(menu.end)
    const text = before + quote
    if (text.length + after.length > promptLimit) {
      setActionError(tr('引用后会超过 32,000 字符，已保留原草稿。'))
      return
    }
    caret.current = text.length
    patch({ prompt: text + after })
    setMenu(null)
    setActionError('')
    editor.current?.focus()
  }
  const referenceEvents = useFileReferences(
    linked,
    current,
    key,
    !pending &&
      !question &&
      !screen &&
      !unavailable &&
      !cannotResume &&
      !session?.cloud,
    (path) => {
      if (!editor.current?.disabled) insert(fileReference(path))
    },
  )
  function chooseFile(path) {
    const before = prompt.slice(0, menu.start),
      after = prompt.slice(menu.end)
    const reference =
      (before && !/\s$/.test(before) ? ' ' : '') +
      fileReference(path) +
      (/^\s/.test(after) ? '' : ' ')
    const next = before + reference + after
    setMenu(null)
    editor.current.focus()
    if (next.length > promptLimit) {
      setActionError(tr('引用后会超过 32,000 字符，已保留原草稿。'))
      return
    }
    caret.current = before.length + reference.length
    patch({ prompt: next })
    setActionError('')
  }
  function fileKeys(e) {
    if (
      e.nativeEvent.isComposing ||
      e.keyCode === 229 ||
      e.shiftKey ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey
    )
      return
    if (!['ArrowUp', 'ArrowDown', 'Enter', 'Tab'].includes(e.key)) return
    if (!files.length && e.key !== 'Enter') return
    e.preventDefault()
    e.stopPropagation()
    if (!files.length) {
      if (!menu.query && e.key === 'Enter') openReferences()
      return
    }
    if (e.key === 'Enter' || e.key === 'Tab') chooseFile(files[fileIndex])
    else
      setMenu({
        ...menu,
        index:
          (fileIndex + (e.key === 'ArrowUp' ? -1 : 1) + files.length) %
          files.length,
      })
  }
  function show(page = '', query = '') {
    if (page === 'mention') return openFiles(query)

    if (page && log.current) readingPosition.current = log.current.scrollTop
    setMenu(null)
    previousScreen.current =
      page === 'login' && screen === 'config' ? 'config' : ''
    setScreen(page)
    setSearch(query)
  }
  function editPrompt(e) {
    const text = e.target.value
    commandRequest.current++
    const names = new Set(
      Array.from(text.matchAll(/\$([\w.-]+)/g), (m) => m[1]),
    )
    patch({
      prompt: text,
      plugins: draft.plugins?.filter((p) => names.has(p.name)),
    })
    setFeedback('')
    setActionError('')
    if (!e.nativeEvent.isComposing) suggest(e.currentTarget)
    else if (menu?.inline || menu?.key === 'commands') setMenu(null)
  }
  function suggest(field) {
    const text = field.value
    if (!draft.editTurn && /^\/[\p{L}\p{M}-]*$/u.test(text)) {
      setMenu({
        key: 'commands',
        label: tr('斜杠指令'),
        target: field,
        index: 0,
      })
    } else {
      const match = text
        .slice(0, field.selectionStart)
        .match(/(?:^|[\s\u3400-\u9fff，。；：（])@([^\s@"]{0,256})$/)
      if (match && field.selectionStart === field.selectionEnd)
        openFiles(match[1], true)
      else if (menu?.key === 'commands' || searching) setMenu(null)
    }
  }
  function keyPress(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (
      (e.metaKey || e.ctrlKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === 'u'
    ) {
      e.preventDefault()
      e.stopPropagation()
      show('mention')
      return
    }
    if (
      !data.legacy &&
      ((e.key === 'Tab' &&
        e.shiftKey &&
        !e.altKey &&
        !e.metaKey &&
        !e.ctrlKey) ||
        (draft.plan &&
          e.key === 'Backspace' &&
          !e.currentTarget.selectionStart &&
          !e.currentTarget.selectionEnd))
    ) {
      e.preventDefault()
      e.stopPropagation()
      setMenu(null)
      patch({ plan: !draft.plan })
      return
    }
    if (searching && menu.inline) {
      fileKeys(e)
      if (e.defaultPrevented) return
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key))
        setMenu(null)
    }
    const opened = menu?.key === 'commands'
    const currentChoice = choices[activeIndex]?.name
    if (
      opened &&
      !e.shiftKey &&
      ['ArrowUp', 'ArrowDown', 'Tab'].includes(e.key) &&
      choices.length
    ) {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Tab') {
        patch({ prompt: '/' + currentChoice + ' ' })
        setMenu(null)
      } else {
        const step = e.key === 'ArrowDown' ? 1 : -1
        setMenu({
          ...menu,
          index: (activeIndex + step + choices.length) % choices.length,
        })
      }
      return
    }
    if (
      followUp &&
      e.key === 'Enter' &&
      e.shiftKey &&
      !e.altKey &&
      (e.ctrlKey || e.metaKey)
    ) {
      e.preventDefault()
      e.stopPropagation()
      if (!canSteer) return setActionError(tr('当前任务仅支持排队发送。'))
      return send(sendMode === 'queue' ? 'steer' : 'queue')
    }
    if (e.key !== 'Enter' || e.shiftKey || e.altKey) return
    if (
      !opened &&
      !parsed &&
      !prefs.sendOnEnter &&
      !e.metaKey &&
      !e.ctrlKey
    )
      return
    e.preventDefault()
    e.stopPropagation()
    if (opened && currentChoice) chooseCommand(currentChoice)
    else send()
  }
  function sendDirect(text, review, natural) {
    if (!data.handoffModel || data.legacy || session?.cloud)
      return setActionError(tr('DSH 模型不可用，请刷新后重试'))
    if (!write)
      return setActionError(tr('请先选择「允许修改项目」或「完全访问」'))
    if (attachments.images.length && !data.handoffImages)
      return setActionError(tr('此 DSH 版本不支持图片委派。'))
    if (['running', 'starting', 'stopping'].includes(session?.handoff?.status))
      return setActionError(tr('请等待 DSH 任务结束'))
    if (busy || draft.editTurn || draft.tree || draft.plugins?.length)
      return setActionError(
        tr('请在空闲的本地会话中发送，移除插件和新建工作树选项。'),
      )
    if (['ready', 'changes', 'reviewing'].includes(session?.handoff?.status))
      return setActionError(tr('请先处理上一项委派的验收或返工。'))
    return submit('direct', { review: !!review, natural }, undefined, text)
  }
  async function appendDsh() {
    if (
      !prompt.trim() ||
      prompt.length > 4000 ||
      attachments.images.length ||
      draft.plugins?.length ||
      draft.tree ||
      draft.comments?.length
    )
      return setActionError(tr('追加指令仅支持 1–4000 字符的纯文本。'))
    if (
      await submit('handoffSteer', {
        handoffId: session.handoff.id,
        expectedWrite: write,
        text: prompt,
      })
    )
      patch({ prompt: '' })
  }
  function send(mode = sendMode) {
    if (draft.editTurn) return submit('edit')
    if (parsed) execute(parsed[1].toLowerCase(), parsed[2]?.trim() || '')
    else if (draft.direct || intent)
      return sendDirect(prompt, directReview, intent)
    else if (menu?.key === 'commands')
      setActionError(tr('未找到指令，输入 /help 查看可用指令。'))
    else
      submit(
        followUp ? mode : 'run',
        null,
        draft.plan && mode !== 'steer' ? 'plan' : undefined,
      )
  }
  function chooseCommand(name) {
    if (screen) show()
    if (
      ['schedule', 'cross-review'].includes(name) &&
      menu?.key === 'commands' &&
      /^\/[\p{L}\p{M}-]*$/u.test(prompt)
    )
      patch({ prompt: '/' + name })
    if (
      [
        'review',
        'review-new',
        'cloud',
        'cloud-environment',
        'goal',
        'memories',
        'compact',
        'init',
        'fork',
        'archive',
        'delete',
      ].includes(name) &&
      prompt.trim() !== '/' + name
    ) {
      setMenu(null)
      patch({ prompt: '/' + name + ' ' })
      editor.current?.focus()
      return
    }
    execute(name)
  }
  function popup(type, label, anchor) {
    const target =
      anchor || anchors.current[type] || (type === 'group' && editor.current)
    if (target) setMenu({ key: type, label, target })
  }
  function reviewTask(arg, detached) {
    if (arg === '--commit') return show('commits', detached ? 'detached' : '')
    const commit = arg.match(/^--commit\s+([a-f0-9]{7,64})$/i)
    if (/^--commit/i.test(arg) && !commit)
      throw Error(tr('用法：/review --commit [7–64 位哈希]'))
    const match = arg.match(/^--base\s+(\S+)$/)
    if (arg.startsWith('--base') && !match)
      throw Error(tr('用法：/review --base main'))
    return submit(
      'run',
      { baseBranch: match?.[1], commit: commit?.[1], detached },
      'review',
      '/review' + (arg ? ' ' + arg : ''),
    )
  }
  const exportJob = useRef(null)
  const [exportNotice, setExportNotice] = useState('')
  useEffect(() => {
    setExportNotice('')
    return () => {
      exportJob.current?.abort()
      exportJob.current = null
    }
  }, [key])
  async function fullExport() {
    if (exportJob.current) return
    const job = new AbortController()
    exportJob.current = job
    const notice = (text, failed = false) => {
      if (job.signal.aborted) return
      setExportNotice(text)
      if (failed) setActionError(text)
      else setFeedback(text)
    }
    notice(tr('正在读取完整会话…'))
    try {
      const response = await fetch('api/codex', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'exportFull',
          project: current,
          id: view.id,
        }),
        signal: job.signal,
      })
      if (
        !response.ok ||
        !response.headers.get('content-type')?.startsWith('text/markdown')
      )
        return notice(
          tr('无法导出完整会话，请检查当前账号、项目和 CLI 版本。'),
          true,
        )
      const blob = await response.blob()
      const footer = await blob.slice(-300).text()
      if (job.signal.aborted) return
      const complete = /已导出 \d+ 轮本机历史。\s*$/.test(footer)
      downloadMarkdown(blob, complete ? 'codex-full-' : 'codex-partial-')
      notice(
        complete
          ? tr('已生成完整会话 Markdown，分享前请检查敏感内容。')
          : tr('导出不完整，已在文件末尾标明，请核对后重试。'),
        !complete,
      )
    } catch {
      notice(tr('导出中断，请稍后重试。'), true)
    } finally {
      if (exportJob.current === job) exportJob.current = null
    }
  }
  async function execute(input, arg = '', preserveDraft = false) {
    if (locked.current) return
    const name = aliases.get(input) || input
    setMenu(null)
    setActionError('')
    setFeedback('')
    try {
      const entry = localizedCommands().find((c) => c.name === name)
      if (!entry)
        throw Error(
          tr(
            '未知指令。输入 /help 查看可用指令，输入 // 可发送以斜杠开头的文字。',
          ),
        )
      if (arg && !entry.param) throw Error('/' + name + tr(' 不接受参数。'))
      if (
        data.legacy &&
        [
          'dsh',
          'plan',
          'compact',
          'review',
          'review-new',
          'cloud',
          'cloud-environment',
          'fork',
          'rename',
          'goal',
          'side',
          'archive',
          'delete',
          'worktree',
          'fast',
          'memories',
        ].includes(name)
      )
        throw Error(tr('此指令需要 app-server 模式。'))
      if (
        [
          'fork',
          'compact',
          'rename',
          'archive',
          'side',
          'memories',
        ].includes(name) &&
        !session?.resumable
      )
        throw Error(tr('请先打开可继续的会话。'))
      if (
        session?.cloud &&
        [
          'permissions',
          'goal',
          'memories',
          'worktree',
          'dsh',
          'plan',
          'init',
          'instructions',
          'review',
        ].includes(name)
      )
        throw Error(tr('请在本机会话中使用此指令。'))
      if (name === 'local' || name === 'cloud-environment') {
        if (
          name === 'cloud-environment' &&
          !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(arg)
        )
          throw Error(tr('请输入已保存的 Codex Cloud 环境 ID。'))
        setEnvironments((old) => ({ ...old, [current]: arg }))
        patch({ prompt: '' })
        setFeedback(
          arg
            ? tr('已选择 ') + arg + tr('。仅 /cloud 任务会发送到云端。')
            : tr('已清除云端环境选择。'),
        )
        return
      }
      if (name === 'cloud') {
        const cloud = environments[current]
        if (!cloud)
          throw Error(
            tr(
              '请先输入 /cloud-environment 环境ID。普通消息始终在本机执行。',
            ),
          )
        if (!arg || attachments.images.length || draft.plugins?.length)
          throw Error(
            tr('请在 /cloud 后输入独立的文字任务，移除图片和插件引用。'),
          )
        if (
          await confirmAction(
            tr('将本条任务交给 Codex Cloud 环境「') +
              cloud +
              tr(
                '」执行？使用该环境的授权和仓库，不继承本地沙箱与聊天记录。可能产生用量。',
              ),
          )
        )
          return submit('run', { cloud, detached: true }, undefined, arg)
        return
      }
      if (name === 'fast') {
        if (arg && !['on', 'off'].includes(arg))
          throw Error(tr('请使用 /fast on 或 /fast off'))
        const enabled = arg ? arg === 'on' : !fast
        if (enabled && !settings.details?.supportsFast)
          throw Error(tr('当前模型未提供快速模式。'))
        if (
          enabled &&
          !(await confirmAction(tr('下一轮起启用快速模式？可能增加用量。')))
        )
          return
        patch({ prompt: '', fast: enabled })
        setFeedback(
          enabled
            ? tr('已启用快速模式，下一轮生效。')
            : tr('已关闭快速模式，下一轮生效。'),
        )
        return
      }
      const objective = name === 'goal' ? parseGoal(arg) : null
      if (
        name === 'diagnostics' &&
        (!session?.resumable || session.cloud || data.legacy)
      )
        throw Error(tr('请先打开本机 Codex 会话。'))
      if (objective?.value) {
        if (!session?.resumable)
          throw Error(tr('输入 /goal 目标内容 开始任务。'))
        if (
          arg === 'clear' &&
          !(await confirmAction(tr('确认清除本会话目标？')))
        )
          return
        if (
          objective.value.tokenBudget === null &&
          !(await confirmAction(tr('取消此目标的 token 预算上限？')))
        )
          return
        return submit('goal', objective.value)
      }
      if (name === 'agents') {
        if (data.legacy) throw Error(tr('子代理面板需要 app-server 模式。'))
        if (prompt.startsWith('/')) patch({ prompt: '' })
        return show('agents')
      }
      if (name === 'side') return submit('side')
      if (name === 'schedule') return show('schedule', arg)
      if (name === 'cross-review') {
        if (!data.reviewer || session?.cloud)
          throw Error(tr('双模型会审不可用，请检查工作区和 DSH 模型。'))
        if (arg.length > 1500) throw Error(tr('审查重点最多 1,500 字。'))
        return show('crossReview', arg)
      }
      if (name === 'review-new' || (name === 'review' && prefs.detached))
        return reviewTask(arg, true)
      if (
        busy &&
        [
          'review',
          'compact',
          'fork',
          'rename',
          'init',
          'archive',
          'delete',
          'memories',
          'goal',
        ].includes(name)
      )
        throw Error(tr('请等待当前任务结束。'))
      if (name === 'review') return reviewTask(arg, false)
      if (name === 'parallel') {
        if (!session?.parallelTurn)
          throw Error(tr('请从发起并行任务的会话打开。'))
        if (prompt.trim().startsWith('/')) patch({ prompt: '' })
        return show('parallel')
      }
      if (name === 'worktree') {
        if (!current || unavailable) throw Error(tr('请先选择可用的项目。'))
        if (prompt.trim().startsWith('/')) patch({ prompt: '' })
        return show('worktrees')
      }
      if (name === 'delete' && !session) throw Error(tr('请先打开会话。'))
      if (name === 'archive' || name === 'delete')
        return manageIndexed(name, session)
      if (name === 'memories') {
        if (!['on', 'off'].includes(arg))
          throw Error(tr('请输入 /memories on 或 /memories off'))
        if (
          arg === 'on' &&
          !(await confirmAction(tr('允许 Codex 在此会话使用和生成记忆？')))
        )
          return
        return submit(name, arg === 'on' ? 'enabled' : 'disabled')
      }
      if (name === 'goal')
        return submit('run', objective, undefined, objective.goal)
      if (name === 'compact') return submit('run', null, 'compact', '/compact')
      if (name === 'dsh') {
        if (!data.handoffModel) throw Error(tr('DSH 模型不可用，请刷新后重试'))
        const flag = /^--review(?:\s|$)/
        if (arg.startsWith('--') && !flag.test(arg))
          throw Error(tr('用法：/dsh [--review] 任务'))
        const text = arg.replace(flag, '').trim()
        if (text) return sendDirect(text, true)
        patch({ prompt: '', direct: true, directReview: true, plan: false })
        editor.current?.focus()
        return
      }
      if (name === 'plan' && arg)
        return submit(followUp ? 'queue' : 'run', null, 'plan', arg)
      if (name === 'fork' || (name === 'rename' && arg))
        return submit(name, arg)
      if (name === 'rename') {
        patch({ prompt: '/rename ' })
        setFeedback(tr('在 /rename 后输入新名称，再按 Enter。'))
        return
      }
      if (name === 'init') {
        if (draft.plan) throw Error(tr('请先退出计划模式。'))
        if (!write)
          throw Error(tr('生成 AGENTS.md 需要在新会话中允许修改项目。'))
        return submit(
          'run',
          null,
          undefined,
          tr(
            '检查当前项目并为协作者编写 AGENTS.md，涵盖目录结构、构建与测试命令、代码风格和注意事项。若文件已存在，保留原有指导并只补充缺失信息。',
          ),
        )
      }
      if (name === 'model' && arg) {
        if (!new RegExp('^' + modelPattern + '$').test(arg))
          throw Error(tr('模型 ID 格式不正确。'))
        const target = modelSettings(catalog, arg, effort)
        patch({
          model: arg,
          effort: target.choices.includes(effort) ? effort : '',
        })
      }
      if (name === 'effort' && arg) {
        const level = arg.toLowerCase()
        if (level !== 'default' && !settings.choices.includes(level))
          throw Error(
            tr('可用强度为 ') +
              [...settings.choices, 'default']
                .map((id) => {
                  const label = effortLabel(id)
                  return label.toLowerCase() === id.toLowerCase()
                    ? label
                    : label + ' (' + id + ')'
                })
                .join(tr('、')),
          )
        patch({ effort: level === 'default' ? '' : level })
      }
      if (name === 'copy') {
        const reply = loadedMessages.findLast((m) => m.kind === 'Codex')
        if (!reply) throw Error(tr('还没有可复制的回复。'))
        await writeClipboard(reply.text)
        setFeedback(tr('已复制最近一次回复。'))
      }
      if (name === 'export') exportChat(loadedMessages)
      if (name === 'export-full') {
        if (data.legacy || !session?.resumable || session.cloud)
          throw Error(tr('请先打开可继续的本机会话。'))
        patch({ prompt: '' })
        return fullExport()
      }
      if (name === 'diff') {
        const origin = ++commandRequest.current
        setFeedback(tr('正在读取工作区差异…'))
        const params = new URLSearchParams({
          project: current,
          command: 'diff',
        })
        const result = await fetch('api/codex/commands?' + params, {
          cache: 'no-store',
        }).then((r) => r.json())
        if (origin !== commandRequest.current) return
        if (result.error) throw Error(result.error)
        setFeedback(
          result.truncated
            ? tr('差异较大，部分内容未显示。')
            : result.diff
              ? ''
              : tr('工作区没有变更。'),
        )
        setWorkingDiff(result.diff)
        review(result.diff ? 'workspace' : '')
      }
      if (name === 'cd' && arg) {
        const paths = data.projects.filter(
          (p) => p === arg || projectLabel(p, data.projects) === arg,
        )
        if (paths.length !== 1)
          throw Error(
            tr('未找到匹配的 DSH 工作区，请输入 /cd 从列表选择。'),
          )
        patch({ prompt: '' })
        select(paths[0])
        return
      }
      if (!preserveDraft && prompt.startsWith('/')) patch({ prompt: '' })
      switch (name) {
        case 'new':
        case 'clear':
          patch({ prompt: '', plan: false, tree: null })
          select(current)
          break
        case 'plan':
          patch({ plan: !draft.plan })
          break
        case 'model':
        case 'effort':
          if (!arg) popup('settings', tr('模型和思考强度'))
          break
        case 'permissions':
          popup('access', tr('权限'))
          break
        case 'cd':
          popup('group', tr('选择项目组'))
          break
        case 'resume':
          openHistory()
          break
        case 'logout':
          show('login', 'logout')
          break
        case 'config':
        case 'login':
        case 'usage':
        case 'diagnostics':
        case 'status':
        case 'pwd':
        case 'instructions':
        case 'help':
        case 'skills':
        case 'mcp':
        case 'mention':
          show(name, arg)
          break
      }
    } catch (e) {
      setFeedback('')
      setActionError(e.message)
    }
  }
  const [source, setSource] = useState(null)
  async function preview(file, line, native = false) {
    const token = ++commandRequest.current
    setSource(null)
    if (!native || !openSource) show('source')
    try {
      const r = await fetch(
        'api/codex/source?' +
          new URLSearchParams({ project: current, file, line }),
        { cache: 'no-store' },
      ).then((r) => r.json())
      if (token !== commandRequest.current) return
      if (native && openSource && r.lines && (await openSource(r))) return
      if (token !== commandRequest.current) return
      show('source')
      setSource(r)
    } catch {
      if (token !== commandRequest.current) return
      show('source')
      setSource({ error: tr('无法读取源码。') })
    }
  }
  useLayoutEffect(() => {
    if (screen === 'source' && source?.lines)
      document
        .querySelector('.dscx .cx-source-active')
        ?.scrollIntoView({ block: 'center' })
  }, [screen, source])
  const titles = {
    templates: tr('任务模板'),
    source: source?.path || tr('源码预览'),
    agents: tr('子代理'),
    config: tr('Codex 设置'),
    login: tr('登录与账号'),
    status: tr('会话状态'),
    usage: tr('用量统计'),
    diagnostics: tr('效率诊断'),
    pwd: tr('当前目录'),
    worktrees: tr('Git 工作树'),
    parallel: tr('汇总与合并'),
    executionDiff: tr('逐轮差异'),
    commits: tr('选择提交'),
    schedule: tr('定时任务'),
    crossReview: tr('双模型会审'),
    skills: tr('可用技能'),
    mcp: tr('MCP 服务'),
    help: tr('斜杠指令'),
  }
  function renderScreen() {
    const back = () => show()
    switch (screen) {
      case 'schedule': {
        const typed = /^\/schedule(?:\s|$)/.test(prompt.trimStart())
        return h(ScheduleDraft, {
          key,
          project: current,
          tools,
          initial:
            !typed && draft.schedule?.source === search
              ? draft.schedule.text
              : search,
          edit: (text) =>
            patch(
              typed
                ? { prompt: '/schedule ' + text }
                : { schedule: { source: search, text } },
            ),
        })
      }
      case 'crossReview': {
        const typed = /^\/cross-review(?:\s|$)/.test(prompt.trimStart())
        return (
          data.reviewer &&
          h(CrossReview, {
            key,
            project: current,
            id: view.id,
            model,
            effort,
            dsh: data.reviewer,
            initial: typed ? search : (draft.crossFocus ?? search),
            edit: (text) =>
              patch(
                typed
                  ? { prompt: '/cross-review ' + text }
                  : { crossFocus: text },
              ),
            insert: (text) => {
              if (!insert(text, undefined, typed ? '' : prompt)) return false
              back()
              return true
            },
          })
        )
      }
      case 'templates':
        return h(TaskTemplates, {
          key,
          project: current,
          prompt,
          schedule: (text) => show('schedule', text),
          insert: (text) => {
            if (!insert(text)) return false
            back()
            return true
          },
        })
      case 'agents':
        return h(AgentPanel, { session, request })
      case 'source':
        return h(SourceView, {
          key: source?.line,
          source,
          preview,
          insert: (text) => {
            if (insert(text)) back()
          },
        })
      case 'config':
        return h(Preferences, {
          prefs: { ...prefs, model: defaultModel },
          projectOnly: !!localProfile,
          changeProvider,
          save: savePreferences,
          supportsFullAccess: data.supportsFullAccess,
          catalog,
          refresh,
          cli: data.cli,
          legacy: data.legacy,
          handoffModel: data.handoffModel,
          login: () => show('login'),
          stored,
          project: current,
          projects: data.projects,
          manage,
        })
      case 'usage':
        return h(UsagePanel, { project: current, request, list: data.list })
      case 'diagnostics':
        return h(Diagnostics, { request, session, info, key: view.id })
      case 'login':
        return h(
          Fragment,
          null,
          api && h('p', {className:'cx-lead'}, tr('独立 API 已启用。关闭「使用独立 API」后，任务才会使用 CLI 账号。')),
          h(LoginPage, {
            account,
            back,
            logout: search === 'logout',
            busy: !!data.busy,
          }),
          h(ApiSettings, { changed: changeProvider }),
          !api && !data.legacy && h(RateLimits, { quota }),
        )
      case 'mcp':
        return h(McpPanel, { key: current, project: current })
      case 'executionDiff':
        return session?.handoff && h(ExecutionDiff, { key, session, request })
      case 'commits':
        return h(CommitPicker, {
          key,
          project: current,
          detached: search === 'detached',
          choose: (sha) => {
            back()
            return reviewTask('--commit ' + sha, search === 'detached')
          },
        })
      case 'parallel':
        return (
          session?.parallelTurn &&
          h(ParallelReview, {
            key: key + session.parallelTurn,
            session,
            needsChecks: !!prefs.checks?.length,
            request,
            refresh: () => refreshSnapshot((n) => n + 1),
            verify: async (token) => {
              if (
                !(await confirmAction(
                  tr('让 Codex 只读验收主工作区合并后的整体改动？') +
                    checkDescription(prefs.checks),
                ))
              )
                return
              back()
              await submit('parallelVerify', {
                turnId: session.parallelTurn,
                expectedWrite: write,
                confirm: true,
                token,
                checks: prefs.checks,
              })
            },
          })
        )
      case 'worktrees':
        return h(WorktreePanel, {
          key: current,
          project: current,
          id: view.id,
          write,
          busy,
          request,
          refresh: () => refreshSnapshot((n) => n + 1),
          enter: (path, created, warning) => {
            setData((old) => ({
              ...old,
              projects: [...new Set([...old.projects, path])],
            }))
            setDrafts((old) => ({
              ...old,
              [path]: {
                ...old[path],
                write: undefined,
                approvals: undefined,
              },
            }))
            select(path)
            if (created) setFeedback(tr('已创建工作树 · ') + path)
            if (warning) setActionError(warning)
          },
        })
      case 'status':
      case 'pwd':
        return h(
          Fragment,
          null,
          prefGroup(
            tr('当前项目'),
            line(current, h(Copy, { text: current })),
          ),
          screen === 'status' &&
            h(
              Fragment,
              null,
              prefGroup(
                tr('本机 CLI'),
                line(
                  tr('登录状态'),
                  api
                    ? tr('独立 API')
                    : account.failure || accountLabel(account.state),
                ),
                line(tr('模型'), settings.name + ' · ' + settings.strength),
                line(tr('权限'), accessLabel(write)),
                line(
                  tr('状态'),
                  session ? tr(statuses[session.status]) : tr('新会话'),
                ),
                session?.delegation &&
                  line(
                    delegationName(session.delegation) +
                      ' · ' +
                      tr(statuses[session.delegation.status]),
                    h(Copy, {
                      text: session.delegation.taskId,
                      label: tr(copyTaskLabel),
                    }),
                    h(
                      'span',
                      { style: { userSelect: 'text' } },
                      tr('任务 ID ') + session.delegation.taskId,
                    ),
                  ),
                (session?.threadId || session?.cloudThread) &&
                  line(
                    tr('线程 ID'),
                    h(Copy, {
                      text: session.threadId || session.cloudThread,
                    }),
                    session.threadId || session.cloudThread,
                  ),
                session?.memoryMode &&
                  line(
                    tr('会话记忆'),
                    session.memoryMode === 'enabled'
                      ? tr('已启用')
                      : tr('已关闭'),
                  ),
                line(
                  tr('按需审批'),
                  approvals ? tr('已开启') : tr('已关闭'),
                ),
                session?.resumable &&
                  !data.legacy &&
                  !session.cloud &&
                  line(
                    tr('完整会话'),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'cx-action',
                        onClick: fullExport,
                        disabled: !!exportJob.current,
                      },
                      tr('导出完整会话'),
                    ),
                    exportNotice ||
                      tr(
                        'Markdown 包含命令输出和补丁，分享前请检查敏感内容。',
                      ),
                  ),
                environments[current] &&
                  line(tr('云端环境'), environments[current]),
              ),
              !api && !data.legacy && h(RateLimits, { quota }),
              session?.resumable &&
                !data.legacy &&
                !session.cloud &&
                prefGroup(
                  tr('轮次统计'),
                  line(
                    tr('模型调用、缓存命中率和工具耗时'),
                    h(
                      'button',
                      {
                        className: 'cx-action',
                        onClick: () => show('diagnostics'),
                      },
                      tr('效率诊断'),
                      icon('right', 13),
                    ),
                  ),
                ),
              h(
                'div',
                { className: 'cx-sheet cx-stats' },
                h(ContextStats, {
                  info,
                  usage: session?.usage,
                  nextModel:
                    model ||
                    catalog?.configuredModel ||
                    settings.details?.id,
                }),
              ),
            ),
        )
      case 'help':
        return h(
          Fragment,
          null,
          h(
            'p',
            { className: 'cx-lead' },
            tr(
              '输入 / 查找指令。用 ↑ ↓ 选择，Tab 补全，Enter 执行，Esc 收起。',
            ),
          ),
          h(
            'div',
            { className: 'cx-sheet cx-resources' },
            h(CommandList, {
              id: listId,
              items: localizedCommands(),
              index: -1,
              choose: (name) => {
                patch({ prompt: '/' + name + ' ' })
                back()
              },
            }),
          ),
        )
      default:
        return h(CommandResults, {
          project: current,
          kind: screen,
          initial: search,
          insert: (text) => {
            insert(text)
            back()
          },
        })
    }
  }

  function insert(text, plugin, base = prompt) {
    const next = base.trim() ? base + '\n' + text : text
    setMenu(null)
    editor.current?.focus()
    if (next.length > promptLimit) {
      setActionError(
        tr('添加后会超过 32,000 字符，已保留原草稿。请缩短内容后重试。'),
      )
      return false
    }
    setActionError('')
    patch({
      prompt: next,
      ...(plugin && {
        plugins: [
          ...(draft.plugins || []).filter((p) => p.id !== plugin.id),
          plugin,
        ],
      }),
    })
    return true
  }
  function patch(values) {
    setDrafts(({ [key]: currentDraft, ...rest }) => ({
      ...rest,
      [key]: {
        ...currentDraft,
        ...((values.plan || values.editTurn) && {
          direct: false,
          directReview: false,
        }),
        ...(values.prompt === '' && {
          skipDsh: false,
          intentReview: undefined,
        }),
        ...('plan' in values && { awaitingPlan: false }),
        ...values,
      },
    }))
  }
  function move(project, id = '', { initialize = false } = {}) {
    commandRequest.current++
    if (id !== view.id) {
      setFinding(false)
      restoringScroll.current = readingPositions.get(id)
      setEarlier(restoringScroll.current?.earlier || null)
      setQuestionView(null)
    }
    setLocated(null)
    setWorkingDiff('')
    setFeedback('')
    if (!initialize) show()
    setAtEnd(!restoringScroll.current)
    review('')
    setLive(null)
    setActionError('')
    setError('')
    setMenu(null)
    if (project && project !== recent[0]) {
      const next = [project, ...recent.filter((p) => p !== project)].slice(
        0,
        50,
      )
      setRecent(next)
      try {
        localStorage.setItem(recentKey, JSON.stringify(next))
      } catch {}
    }
    lastView = { project, id }
    setView(lastView)
  }
  async function chooseWorkspace(path, register = false) {
    if (locked.current) return
    locked.current = true
    const token = ++ticket.current
    setPending(true)
    setMenu(null)
    try {
      if (!path) throw Error(tr('工作区已不可用，请重新选择。'))
      const project =
        register && !data.fixedProjects
          ? (await workspaces.create({ path })).path
          : path
      const result = await request('')
      if (token !== ticket.current) return
      if (!result.projects.includes(project))
        throw Error(
          result.fixedProjects
            ? tr('所选文件夹不在插件配置的项目列表中。')
            : tr('项目不可用，请检查 DSH 工作区和插件项目配置。'),
        )
      setData((old) => ({ ...old, projects: result.projects }))
      move(project, current === project ? view.id : '')
      focusEditor.current = true
    } catch (error) {
      if (token === ticket.current) setActionError(error.message)
    } finally {
      locked.current = false
      setPending(false)
      setPicking(false)
    }
  }
  function openFolder() {
    setMenu(null)
    setActionError('')
    setPicking(true)
  }
  function select(project, id = '') {
    if (locked.current) return
    ++ticket.current
    focusEditor.current = !id
    const row = data.list.find((s) => s.id === id)
    if (row && data.id === id && !activeStatus(row))
      readState.mark(row, true)
    move(project, id)
  }
  async function manage(action, row, quickArchive = false) {
    if (locked.current) return false
    const localOnly = action === 'delete' && row.resumable === false
    const undo = action === 'archive' && quickArchive === true
    const question = localOnly
      ? tr('删除面板中的「') +
        row.title +
        tr('」记录？无法撤销，项目文件和云端任务会保留。')
      : action === 'delete'
        ? tr('永久删除「') +
          row.title +
          tr(
            '」？这会删除本机 Codex 中的会话记录，无法撤销。项目文件会保留。',
          )
        : tr('归档「') + row.title + tr('」？解归档后才能查看和操作。')
    if (action !== 'unarchive' && !undo && !(await confirmAction(question)))
      return false
    locked.current = true
    const token = ++ticket.current
    setPending(true)
    try {
      const result = await request(view.id, {
        action,
        project: row.project,
        id: row.id,
        localOnly,
        confirm: true,
        ...(undo && { undo }),
      })
      if (token !== ticket.current) return false
      setData(result)
      if (action === 'unarchive') {
        const restored = result.list.find((s) => s.id === result.restoredId)
        if (restored) readState.mark(restored, true)
      } else {
        attachments.discard(row.id)
        rememberPosition(row.id)
        setDrafts((old) => {
          const next = { ...old }
          delete next[row.id]
          return next
        })
        if (row.id === view.id) move(current)
      }
      return result
    } finally {
      locked.current = false
      setPending(false)
    }
  }
  async function manageIndexed(action, row) {
    try {
      const result = await manage(action, row)
      if (result) {
        setMenu(null)
        setActionError('')
        setFeedback(
          action === 'archive'
            ? tr('已归档，可在「设置 → 归档管理」中解归档。')
            : result.panelOnly
              ? row.resumable
                ? tr('CLI 中未找到会话，已移除面板记录。')
                : tr('已删除面板记录。')
              : tr('会话已删除。'),
        )
      }
    } catch (e) {
      setMenu(null)
      setActionError(e.message)
    }
  }
  async function pin(row) {
    try {
      const result = await request('', {
        action: 'pin',
        id: row.id,
        project: row.project,
        pinned: !row.pinned,
      })
      setData((old) => ({
        ...old,
        warning: result.warning,
        list: old.list.map((s) =>
          s.id === row.id ? { ...s, pinned: result.pinned } : s,
        ),
      }))
      refreshSnapshot((n) => n + 1)
    } catch (err) {
      setActionError(err.message)
    }
  }

  async function locate(hit, searchState) {
    if (locked.current) return
    locked.current = true
    const token = ++ticket.current
    setPending(true)
    setActionError('')
    try {
      const result = hit.importId
        ? await request('', {
            action: 'import',
            id: hit.importId,
            project: current,
          })
        : null
      const id = result?.id || hit.id
      const target = await request(id, {
        action: 'locate',
        id,
        project: current,
        cursor: hit.turnCursor,
        turnId: hit.turnId,
      })
      if (token !== ticket.current) return
      if (result) setData(result)
      move(current, id)
      setAtEnd(false)
      if (!searchState) {
        setLocated({ hit, originId: view.id, messages: target.messages })
        return
      }
      // Import tokens are single use. A second visit to this match must
      // use the session we just imported, even when returning to page two.
      const { index, page, query, within } = searchState
      const hits = result
        ? page.hits.map((item, i) =>
            i === index ? { ...item, id, importId: undefined } : item,
          )
        : page.hits
      setLocated({
        hit,
        search: {
          index,
          query,
          within,
          page: { hits, nextCursor: page.nextCursor },
        },
        messages: target.messages,
      })
    } catch (err) {
      setMenu(null)
      setActionError(err.message)
    } finally {
      locked.current = false
      setPending(false)
    }
  }
  useSessionTransport({
    view,
    pending,
    repair,
    menu,
    busy,
    locked,
    ticket,
    recent,
    move,
    setData,
    setError,
    setFeedback,
    setLive,
    refreshSnapshot,
    epoch: data.epoch,
  })
  async function submit(action, value, command, content = prompt) {
    const sending = ['direct', 'run', 'edit', 'queue', 'steer'].includes(action)
    const managingQueue =
      action === 'dequeue' ||
      (action.startsWith('queue') && action !== 'queue')
    if (
      locked.current ||
      (sending && disabled && !(value?.detached && !pending))
    )
      return
    if (sending && attachments.loading)
      return setActionError(tr('正在读取图片，请稍后再发送。'))
    if (
      sending &&
      attachments.images.length &&
      ((command && command !== 'plan') || value?.goal)
    )
      return setActionError(
        tr('请先移除图片，或将图片随普通消息、计划一起发送。'),
      )
    if (action === 'steer' && session.busyWrite !== write)
      return setActionError(
        tr('当前任务权限与输入框权限不一致，请排队发送。'),
      )
    locked.current = true
    const token = ++ticket.current
    setPending(true)
    setMenu(null)
    setActionError('')
    try {
      const payload = {
        action,
        id: view.id,
        project: current,
        runId: session?.runId,
      }
      if (action === 'direct') {
        if (
          value.natural &&
          (prefs.naturalDsh === 'confirm' ||
            value.natural.semantic ||
            value.natural.nextPhase) &&
          !(await confirmAction(
            tr('按当前权限交给 DSH（{model}）执行？', {
              model: data.handoffModel,
            }) +
              '\n\n' +
              content +
              (value.review ? checkDescription(prefs.checks) : '') +
              (write === 'full'
                ? '\n\n' +
                  tr('DSH 执行会话将同步为完全访问，可修改项目外文件。')
                : ''),
          ))
        )
          return
        if (token !== ticket.current) return
        payload.semantic = !!value.natural?.semantic
        if (value.natural?.continuing)
          payload.continueDsh = value.natural.turnId
        Object.assign(payload, {
          prompt: content,
          images: attachments.images,
          model: data.handoffModel,
          reviewModel: model,
          effort,
          write,
          expectedWrite: session?.write,
          handoffId: session?.handoff?.id,
          review: value.review,
          checks: value.review ? prefs.checks : [],
          limit: prefs.reworkLimit,
          spending: prefs.spending,
        })
      } else if (sending) {
        Object.assign(payload, {
          prompt:
            content.startsWith('//') && !command && action !== 'edit'
              ? content.slice(1)
              : content,
          command,
          pluginIds: data.legacy
            ? undefined
            : draft.plugins?.map((p) => p.id),
          write,
          expectedWrite: session?.write,
          approvals,
          fast,
          images: attachments.images,
          ...(!view.id || draft.model != null || draft.effort != null
            ? { model, effort }
            : {}),
        })
        if (
          autoPlan &&
          !draft.assignFirst &&
          command === 'plan' &&
          ['run', 'queue'].includes(action)
        )
          payload.autoHandoff = {
            model: data.handoffModel,
            checks: prefs.checks,
            limit: prefs.reworkLimit,
            spending: prefs.spending,
          }
        if (action === 'edit') payload.turnId = draft.editTurn
        if (value?.goal)
          Object.assign(payload, {
            goal: value.goal,
            tokenBudget: value.tokenBudget,
          })
        if (value?.cloud)
          Object.assign(payload, {
            id: '',
            cloud: value.cloud,
            confirmCloud: true,
            write: false,
            expectedWrite: undefined,
            approvals: false,
            fast: undefined,
            model,
            effort,
          })
        if (command === 'review') {
          payload.baseBranch = value?.baseBranch
          payload.commit = value?.commit
          if (value?.detached)
            Object.assign(payload, {
              id: '',
              write: false,
              expectedWrite: undefined,
              approvals: false,
              model,
              effort,
            })
        }
      } else if (action === 'access')
        Object.assign(payload, {
          write: value,
          expectedWrite: write,
          confirmFull: value === 'full',
        })
      else if (action === 'fork') payload.turnId = value?.turnId
      else if (action === 'rename') payload.name = value
      else if (
        action === 'respond' ||
        action.startsWith('handoff') ||
        action === 'parallelVerify'
      )
        Object.assign(payload, value)
      else if (managingQueue)
        Object.assign(payload, { ...value, write, expectedWrite: write })
      else if (action === 'goal' || action === 'memories')
        payload.value = value?.fromCard
          ? { tokenBudget: value.tokenBudget }
          : value
      else if (action === 'import') payload.id = value.id
      let checkout
      if (newPage && action === 'run' && draft.tree && !value?.cloud) {
        if (!write)
          throw Error(
            tr(
              '新建工作树需要写入权限，请在输入框左下角允许修改项目，或关闭「新建工作树」。',
            ),
          )
        if (
          !(await confirmAction(
            tr('从「') +
              treeLabel(draft.tree) +
              tr(
                '」的已提交内容新建独立工作树并发送？当前目录和分支保持不变，未提交的改动不会带入。',
              ),
          ))
        )
          return
        checkout = await request('', {
          action: 'worktree',
          project: current,
          write,
          confirm: true,
          baseBranch: draft.tree.branch,
          baseHead: draft.tree.head,
        })
        payload.project = checkout.path
      }
      let result
      try {
        result = await request(view.id, payload)
      } catch (error) {
        if (checkout && token === ticket.current) {
          // Retry in the checkout we already created, including its attachments.
          setDrafts((old) => ({
            ...old,
            [key]: {},
            [checkout.path]: { ...draft, tree: null },
          }))
          attachments.transfer(checkout.path)
          move(checkout.path)
          throw Error(
            tr('工作树已创建，草稿已保留在新目录。') + error.message,
          )
        }
        throw error
      }
      if (token !== ticket.current) return
      setLive(null)
      setData(result)
      if (action.startsWith('handoff')) {
        setFeedback(action === 'handoffSteer' ? tr('已追加到当前任务。') : '')
        setAtEnd(true)
        return true
      }
      if (managingQueue) {
        setFeedback(action === 'queueSteer' ? tr('已追加到当前任务。') : '')
        return true
      }
      if (['access', 'respond'].includes(action)) {
        setFeedback('')
        focusEditor.current = action !== 'respond'
        return true
      }
      if (['goal', 'memories'].includes(action)) {
        if (!value?.fromCard) patch({ prompt: '' })
        setFeedback(
          action === 'memories'
            ? value === 'enabled'
              ? tr('本会话已启用记忆。')
              : tr('本会话已停用记忆。')
            : result.list.find((s) => s.id === view.id)?.goal
              ? tr('目标状态已更新。')
              : tr('本会话暂无持续目标。'),
        )
        return true
      }
      if (
        ['fork', 'rename', 'side'].includes(action) &&
        !value?.turnId &&
        prompt.startsWith('/')
      )
        patch({ prompt: '' })
      if (sending) {
        attachments.clear()
        if (
          action === 'run' &&
          !view.id &&
          !value?.detached &&
          (draft.plan || command === 'plan')
        )
          setDrafts((old) => ({
            ...old,
            [result.id]: {
              ...old[result.id],
              plan: true,
              awaitingPlan: command === 'plan',
            },
          }))
        patch({
          direct: false,
          directReview: false,
          plan:
            action !== 'direct' &&
            !!view.id &&
            (draft.plan || command === 'plan'),
          assignFirst: false,
          awaitingPlan: !!view.id && command === 'plan',
          prompt: '',
          write: undefined,
          ...(!view.id && { approvals: undefined, tree: null }),
          editTurn: undefined,
          previous: '',
          plugins: [],
          previousPlugins: [],
          ...(view.id && action !== 'steer'
            ? { model: undefined, effort: undefined }
            : {}),
        })
      }
      if (['queue', 'steer'].includes(action)) {
        setLocated(null)
        setAtEnd(true)
        setFeedback(action === 'steer' ? tr('已追加到当前任务。') : '')
        focusEditor.current = true
        return
      }
      focusEditor.current = sending
      move(payload.project, result.id)
      if (checkout?.warning) setActionError(checkout.warning)
      if (action === 'rename')
        setFeedback(tr('已重命名为「{name}」。', { name: value }))
      if (action === 'fork' || action === 'edit')
        setFeedback(tr('已创建新分支，原会话保留。'))
      if (action === 'side' && value?.copyDraft)
        setDrafts((old) => ({
          ...old,
          [result.id]: { prompt, skipDsh: true },
        }))
      if (action === 'side')
        setFeedback(tr('已开启独立只读侧聊，不影响主会话。'))
    } catch (e) {
      setActionError(tr(e.message))
    } finally {
      locked.current = false
      setPending(false)
    }
  }

  const [earlier, setEarlier] = useState(
    () => restoringScroll.current?.earlier || null,
  )
  const [olderBusy, setOlderBusy] = useState(false)
  // Never join two history pages across a live eviction or a host restart.
  const continuous =
    earlier &&
    earlier.boundary === session?.nextCursor &&
    earlier.epoch === data.epoch
  const cursor = continuous ? earlier.nextCursor : session?.nextCursor
  const baseMessages = newer
    ? live.messages
    : view.id === data.id
      ? data.messages
      : empty.messages
  const loadedMessages = useMemo(
    () =>
      continuous ? [...earlier.messages, ...baseMessages] : baseMessages,
    [continuous, earlier, baseMessages],
  )
  const messages = located?.messages ?? loadedMessages
  const prompts = useMemo(
    () => messages.filter((row) => row.kind === '你'),
    [messages],
  )
  // Let DSH's unmount handler recover edited answers into this draft
  // when the CLI withdraws the question. Navigation is not withdrawal.
  useLayoutEffect(() => {
    if (!session || view.id !== data.id) return
    if (session.planning && draft.plan == null)
      patch({ plan: true, awaitingPlan: true })
    const ids = questions.map((q) => q.id)
    const previous = previousRequests.current
    if (
      previous?.sessionId === key &&
      previous.visible &&
      !ids.includes(previous.visible) &&
      !baseMessages.some((m) => m.record?.id === previous.visible)
    )
      withdrawn.add(previous.visible)
    if (previous?.sessionId !== key || previous.ids.join() !== ids.join())
      answerStore.prune(ids)
    previousRequests.current = {
      sessionId: key,
      ids,
      visible: question?.review ? null : question?.id,
    }
  }, [key, session?.requests, session?.planning, question?.id, data.id])
  // Only settle the draft that sent a plan turn. Re-entering plan mode
  // above an old proposal or reading a past turn must never dismiss it.
  useLayoutEffect(() => {
    if (draft.awaitingPlan && !busy && finalPlan(session, baseMessages))
      patch({ plan: false })
  }, [key, draft.awaitingPlan, busy, session, baseMessages])
  function trackEnd() {
    const el = log.current
    if (!located && el && view.id === data.id && !restoringScroll.current) {
      const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48
      setAtEnd(bottom)
      rememberPosition(
        view.id,
        bottom
          ? null
          : {
              ...readingAnchor(el, prompts),
              earlier:
                continuous && earlier.messages.length <= 600
                  ? earlier
                  : null,
              boundary: session?.nextCursor,
              epoch: data.epoch,
            },
      )
    }
  }
  useLayoutEffect(() => {
    const position = restoringScroll.current
    if (
      !position ||
      !log.current ||
      view.id !== data.id ||
      located ||
      !session
    )
      return
    restoringScroll.current = null
    if (
      position.boundary !== session.nextCursor ||
      position.epoch !== data.epoch
    ) {
      setEarlier(null)
      setAtEnd(true)
      return
    }
    alignReading(log.current, position, prompts)
  }, [view.id, data.id, screen, session?.nextCursor, located])
  useLayoutEffect(() => {
    if (!located || !log.current || view.id !== data.id) return
    log.current.scrollTop = 0
    log.current
      .querySelector('.cx-match')
      ?.scrollIntoView({ block: 'center' })
  }, [located, view.id, data.id])
  useLayoutEffect(() => {
    if (
      continuous &&
      log.current &&
      !restoringScroll.current &&
      earlier !== readingPositions.get(view.id)?.earlier
    )
      alignReading(log.current, earlier.anchor, prompts)
  }, [earlier])
  async function loadOlder() {
    const origin = commandRequest.current
    setOlderBusy(true)
    try {
      const r = await fetch(
        'api/codex/older?' + new URLSearchParams({ id: view.id, cursor }),
        { cache: 'no-store' },
      ).then((r) => r.json())
      if (origin !== commandRequest.current || !log.current) return
      if (r.error) throw Error(r.error)
      const anchor = readingAnchor(log.current, prompts)
      setAtEnd(false)
      setEarlier({
        boundary: session?.nextCursor,
        epoch: data.epoch,
        anchor,
        nextCursor: r.nextCursor,
        messages: [...r.messages, ...(continuous ? earlier.messages : [])],
      })
    } catch (e) {
      if (origin === commandRequest.current) setActionError(e.message)
    } finally {
      setOlderBusy(false)
    }
  }
  const diff =
    reviewKey === 'workspace' && workingDiff
      ? { text: workingDiff, key: 'workspace' }
      : messages.find((m) => m.kind === '差异' && m.key === reviewKey)
  const latest = messages.findLast((m) => m.kind === '差异')
  function fitEditor() {
    const field = editor.current
    if (!field) return
    field.style.height = 'auto'
    field.style.height = field.scrollHeight + 'px'
  }
  useLayoutEffect(fitEditor, [prompt, newPage, screen, draft.plan])
  useLayoutEffect(() => {
    const field = editor.current
    if (!field) return
    // Resizing the diff pane changes wrapping even when the draft is unchanged.
    let width = field.clientWidth
    const observer = new ResizeObserver(() => {
      if (width === field.clientWidth) return
      width = field.clientWidth
      fitEditor()
    })
    observer.observe(field)
    // A DSH font change can reflow the draft without changing its width.
    const unsubscribe = subscribeTheme(fitEditor)
    return () => {
      unsubscribe()
      observer.disconnect()
    }
  }, [newPage, screen])
  const lastPage = useRef('')
  useLayoutEffect(() => {
    if (lastPage.current && !screen) {
      if (log.current && !atEnd)
        log.current.scrollTop = readingPosition.current
      focusEditor.current = true
    }
    lastPage.current = screen
    if (!pending && focusEditor.current && editor.current) {
      focusEditor.current = false
      editor.current.focus({ preventScroll: true })
    }
  }, [screen, view, pending, atEnd, question?.id])
  useLayoutEffect(() => {
    const el = log.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      if (atEnd) el.scrollTop = el.scrollHeight
      else if (
        !restoringScroll.current &&
        el.scrollHeight <= el.clientHeight &&
        !located
      )
        setAtEnd(true)
    })
    observer.observe(el)
    const thread = el.querySelector('.cx-thread')
    if (thread) observer.observe(thread)
    return () => observer.disconnect()
  }, [screen, newPage, atEnd, located, data.id])
  useLayoutEffect(() => {
    if (atEnd && log.current)
      log.current.scrollTop = log.current.scrollHeight
  }, [
    screen,
    atEnd,
    messages.length,
    view,
    session?.status,
    session?.updatedAt,
  ])

  const workspace = useWorkspaceLayout(
    !screen && !diff && !(timeline?.expanded && dock?.SessionProvider),
  )
  function trigger(type, label, style, ...children) {
    const opened =
      menu?.key === type || (type === 'settings' && menu?.key === 'model')
    const child = h(
      'button',
      {
        type: 'button',
        className: style,
        ref: (el) => {
          anchors.current[type] = el
        },
        disabled:
          pending ||
          (type === 'access' && (!!cannotResume || !!session?.cloud)),
        'aria-label': label,
        'aria-expanded': opened,
        'aria-haspopup': 'dialog',
        'aria-description':
          type === 'tasks'
            ? taskSummary
            : type === 'usage'
              ? info.title
              : type === 'settings'
                ? settings.name + ' · ' + settings.strength
                : undefined,
        title:
          type === 'tasks'
            ? [label, taskSummary].filter(Boolean).join(' · ')
            : type === 'access'
              ? accessLabel(write) + (busy ? tr(' · 下一轮生效') : '')
              : type === 'usage'
                ? info.title
                : type === 'settings'
                  ? settings.name +
                    ' · ' +
                    settings.strength +
                    (busy ? tr(' · 下一条生效') : '')
                  : label,
        onClick: (e) =>
          setMenu(
            opened ? null : { key: type, label, target: e.currentTarget },
          ),
      },
      ...children,
    )
    return type === 'tasks' ? tip(child.props.title, child) : child
  }
  function openHistory(hit) {
    if (!workspace.wide) {
      setMenu({
        key: 'history',
        label: tr('Codex工作区'),
        target: workspace.opener.current,
        hit,
      })
      return
    }
    setMenu(null)
    workspace.open(hit)
  }
  const header = h(
    'div',
    { className: 'cx-flex cx-bar', 'data-window-drag': '' },
    h(
      'div',
      { className: 'cx-flex cx-brand', title: data.cli?.executable },
      h(CodexIcon, { size: 21 }),
      'Codex',
    ),
    current && h('span', { className: 'cx-slash' }, '/'),
    current &&
      h(
        'span',
        { className: 'cx-project cx-flex', title: current },
        icon('folder'),
        h(
          'span',
          { className: 'cx-crop' },
          projectLabel(current, data.projects),
        ),
      ),
    h(
      'div',
      { className: 'cx-flex cx-actions' },
      trigger(
        'tasks',
        tr('任务总览'),
        'cx-tasks' + (waiting ? ' cx-waiting' : ''),
        icon('tasks', 18),
        !!taskSummary && h('i', { className: 'cx-dot' }),
      ),
      h(
        'button',
        {
          className: 'cx-top',
          disabled: pending,
          'aria-label': tr('登录与账号'),
          title: tr('登录与账号'),
          onClick: () => show('login'),
        },
        icon('person', 17),
        h('span', null, tr('账号')),
        account.state.status === 'pending' &&
          h('i', { className: 'cx-dot' }),
      ),
      h(
        'button',
        {
          className: 'cx-top',
          disabled: pending,
          'aria-label': tr('Codex 设置'),
          title: tr('Codex 设置'),
          onClick: () => show('config'),
        },
        icon('gear', 18),
        h('span', null, tr('设置')),
      ),
      latest &&
        h(
          'button',
          {
            'aria-label': tr('最近差异'),
            title: tr('最近差异'),
            'aria-pressed': !!diff,
            onClick: () => review(diff ? '' : latest.key),
          },
          icon('files'),
          h('span', null, tr('差异')),
        ),
      h(
        'button',
        {
          className: 'cx-new',
          disabled: pending,
          'aria-label': tr('新会话'),
          title: tr('新会话'),
          onClick: () => {
            if (newPage)
              patch({
                prompt: '',
                write: undefined,
                approvals: undefined,
                plan: false,
                tree: null,
                previous: prompt || draft.previous,
                previousPlugins: prompt
                  ? draft.plugins
                  : draft.previousPlugins,
                plugins: [],
              })
            select(current)
            editor.current?.focus()
          },
        },
        icon('compose'),
        h('span', null, tr('新会话')),
      ),
      toolButtons,
    ),
  )

  let notice = null
  function note(text, button, action, isError = false) {
    return h(
      'div',
      {
        role: isError ? 'alert' : 'status',
        className: 'cx-flex cx-notice' + (isError ? ' cx-error' : ''),
      },
      icon(isError ? 'alert' : 'terminal'),
      h('span', { className: isError ? '' : 'cx-crop', title: text }, text),
      button &&
        h(
          'button',
          { type: 'button', disabled: pending, onClick: action },
          button,
        ),
    )
  }
  if (actionError)
    notice = note(actionError, tr('关闭'), () => setActionError(''), true)
  else if (error)
    notice = note(error, tr('刷新'), () => select(current, view.id), true)
  else if (
    busy &&
    session.busyWrite !== undefined &&
    session.busyWrite !== write
  )
    notice = note(
      tr('本轮仍为「') +
        accessLabel(session.busyWrite) +
        tr('」，下一轮使用「') +
        accessLabel(write) +
        tr('」。'),
    )
  else if (!loading && data.cli && !data.cli.available)
    notice = note(
      tr('未找到 Codex CLI，请检查安装路径或配置 DSH_CODEX_BIN。'),
      null,
      null,
      true,
    )
  else if (!loading && unavailable)
    notice = note(
      current
        ? tr('当前项目不可用，请切换项目。')
        : data.projects.length
          ? tr('选择项目组后开始新会话。')
          : tr('请先选择项目文件夹。'),
      canBrowse ? tr('选择文件夹') : tr('选择项目'),
      canBrowse ? openFolder : () => popup('group', tr('选择项目组')),
    )
  else if (draftFailure)
    notice = note(tr('草稿只保留在内存中，刷新前请复制。'))
  else if (data.warning) notice = note(data.warning)
  else if (cannotResume)
    notice = note(
      session.cloud
        ? tr('独立云端任务，请在云端核对结果。')
        : tr('本次会话无法继续。'),
      tr('新会话'),
      () => select(current),
    )
  else if (feedback)
    notice = note(feedback, tr('关闭'), () => setFeedback(''))
  else if (!prompt && draft.previous)
    notice = note(tr('已保留上一份草稿'), tr('恢复'), () => {
      patch({
        prompt: draft.previous,
        previous: '',
        plugins: draft.previousPlugins,
        previousPlugins: [],
      })
      editor.current?.focus()
    })
  const parent =
    session?.parentId && data.list.find((s) => s.id === session.parentId)
  const shortcut = prefs.sendOnEnter ? 'Enter' : macKeys ? '⌘↵' : 'Ctrl ↵'
  const input = h(
    'div',
    { className: 'cx-input' },
    notice,
    fallbackNotice &&
      note(fallbackNotice, tr('关闭'), () => setFallbackNotice('')),
    located &&
      !draft.editTurn &&
      note(tr('正在查看历史轮次。发送消息将继续最新对话。')),
    session?.cloud &&
      note(
        tr('云端环境 · ') +
          session.cloud +
          (session.cloudThread ? ' · ' + session.cloudThread : ''),
      ),
    parent &&
      h(
        'div',
        { className: 'cx-flex cx-notice' },
        icon('branch', 14),
        h(
          'span',
          { className: 'cx-crop', title: parent.title },
          (tr(relationLabels[session.relation]) || tr('侧聊')) +
            ' · ' +
            parent.title,
        ),
        session.parentTurnId &&
          h(
            'button',
            {
              type: 'button',
              disabled: pending,
              onClick: () =>
                locate({
                  id: parent.id,
                  turnId: session.parentTurnId,
                  title: parent.title,
                }),
            },
            tr('查看来源轮次'),
          ),
        h(
          'button',
          {
            type: 'button',
            disabled: pending,
            onClick: () => select(current, parent.id),
          },
          tr('返回主会话'),
        ),
      ),
    draft.editTurn &&
      note(tr('修改后在新分支重发，保留原会话。'), tr('取消编辑'), () =>
        patch({
          editTurn: undefined,
          prompt: draft.previous || '',
          previous: '',
        }),
      ),
    h(UsageWarning, {
      stamp: [
        session?.usage?.total?.totalTokens,
        session?.handoff?.usage?.total,
        session?.id,
        screen,
      ].join('/'),
      show,
    }),
    prefs.warnQuota &&
      quota.windows?.some((w) => w.usedPercent >= 90) &&
      h(LowQuota, { quota, show }),
    session?.goal &&
      h(GoalProgress, {
        key: 'goal-' + session.id,
        goal: session.goal,
        busy,
        pending,
        change: (value) => submit('goal', { ...value, fromCard: true }),
      }),
    !!session?.agents?.length &&
      note(
        tr('子代理 · ') +
          session.agents.length +
          tr(' 个任务 · ') +
          session.agents.filter((a) => a.status === 'running').length +
          tr(' 个执行中'),
        tr('查看子代理'),
        () => show('agents'),
      ),
    h(InteractionPanel, {
      key: 'interactions-' + key,
      submit,
      insert,
      session,
      pending,
      respond: (requestId, answer) =>
        submit('respond', { requestId, answer }),
    }),
    h(DiffComments, {
      key,
      comments: draft.comments || [],
      onComments: (comments) => patch({ comments }),
      disabled: pending || unavailable || !!cannotResume,
      onInsert: (text) => {
        if (draft.editTurn) {
          setActionError(tr('请先完成或取消编辑重发，批注已保留。'))
          return
        }
        const next = prompt ? prompt + '\n\n' + text : text
        if (next.length > promptLimit) {
          setActionError(
            tr(
              '加入批注后将超过 32,000 字符，请精简内容。原草稿和批注均已保留。',
            ),
          )
          return
        }
        patch({ prompt: next, comments: [] })
        setActionError('')
        review('')
        editor.current?.focus()
      },
    }),
    newPage &&
      h(ProjectBar, {
        project: current,
        title:
          hostPicker?.list
            .getSnapshot()
            .items.find((w) => w.path === current)?.title ||
          projectLabel(current, data.projects) ||
          tr('选择项目组'),
        host: hostPicker,
        renderFactorySlot,
        choose: chooseWorkspace,
        pending,
        tree: draft.tree,
        groupButton:
          !hostPicker &&
          trigger(
            'group',
            tr('选择项目组'),
            '',
            icon('folder', 16),
            h(
              'span',
              { className: 'cx-crop' },
              projectLabel(current, data.projects) || tr('选择项目组'),
            ),
            icon('chevron', 12),
          ),
        more:
          !unavailable &&
          !data.legacy &&
          trigger('git', tr('更多设置'), 'cx-more', icon('more', 17)),
      }),
    !question &&
      (timeline && dock?.SessionProvider
        ? h(TimelineDock, {
            key: timeline.ref.sessionId,
            session,
            timeline,
            dock,
          })
        : !!session?.plan?.plan?.length &&
          h(PlanSteps, { plan: session.plan })),
    question &&
      h(QuestionCard, {
        key: (question.review ? 'review-' : 'ask-') + question.id,
        request: question,
        store: answerStore,
        withdrawn,
        appendToDraft: (text) => {
          const next = [prompt, text].filter(Boolean).join('\n\n')
          if (next.length <= promptLimit) patch({ prompt: next })
        },
        pending,
        dismiss: dismissQuestion,
        respond: (requestId, answer) =>
          submit('respond', { requestId, answer }),
      }),
    h(
      'form',
      {
        className: 'cx-box' + (question ? ' cx-occupied' : ''),
        ...attachments.dropProps,
        ...referenceEvents,
        onSubmit: (e) => {
          e.preventDefault()
          if (!question) send()
        },
      },
      !question && !data.legacy && attachments.element,
      (draft.direct || intent) &&
        h(
          'div',
          { className: 'cx-flex cx-composer-top' },
          h(
            'div',
            { className: 'cx-flex cx-mode' },
            compactButton(
              {
                className: 'cx-plan',
                'aria-label': tr('退出 DSH 执行'),
                onClick: () => {
                  patch({
                    direct: false,
                    directReview: false,
                    skipDsh: !!intent || !!dshIntent(prompt),
                    intentReview: undefined,
                  })
                  editor.current?.focus()
                },
              },
              h(
                Fragment,
                null,
                tr(
                  intent?.continuing
                    ? '继续 DSH 委派'
                    : intent?.semantic
                      ? '识别委派意图'
                      : 'DSH 执行',
                ),
                icon('close', 14),
              ),
            ),
            h('span', { className: 'cx-mode-hint cx-crop' }, data.handoffModel),
            h(
              'span',
              { className: 'cx-flex' },
              tr('Codex 验收'),
              toggle(tr('Codex 验收'), !!directReview, (directReview) =>
                patch(
                  intent ? { intentReview: directReview } : { directReview },
                ),
              ),
            ),
          ),
        ),
      !question &&
        !draft.editTurn &&
        session?.handoff?.status === 'running' &&
        h(
          'div',
          { className: 'cx-flex cx-composer-top' },
          h('small', null, tr('DSH 执行中')),
          !session.handoff.waiting &&
            write &&
            session.handoff.write === write &&
            compactButton(
              { onClick: appendDsh, disabled: pending || !prompt.trim() },
              tr('追加给 DSH'),
            ),
          compactButton(
            {
              onClick: () => submit('side', { copyDraft: true }),
              disabled: pending || !!attachments.images.length,
            },
            tr('打开 Codex 只读侧聊'),
          ),
        ),
      (draft.plan || (!question && followUp)) &&
        h(
          'div',
          { className: 'cx-flex cx-composer-top' },
          draft.plan &&
            h(
              'div',
              { className: 'cx-flex cx-mode' },
              compactButton(
                {
                  className: 'cx-plan',
                  title: tr('退出计划模式 · Shift + Tab'),
                  'aria-label': tr('退出计划模式'),
                  'aria-keyshortcuts': 'Shift+Tab',
                  onClick: () => {
                    patch({ plan: false })
                    editor.current?.focus()
                  },
                },
                h(
                  Fragment,
                  null,
                  icon('plan', 16),
                  tr('计划模式'),
                  icon('close', 13),
                ),
                true,
              ),
              h(
                'span',
                { className: 'cx-mode-hint' },
                autoPlan && draft.assignFirst
                  ? tr('计划完成后等待分配')
                  : autoPlan
                    ? tr(
                        write === 'full'
                          ? '自动接力 · {model} 完全访问 · 最多返工 {n} 次'
                          : '自动接力 · {model} · 最多返工 {n} 次',
                        { model: data.handoffModel, n: prefs.reworkLimit },
                      )
                    : prefs.autoHandoff && data.handoffModel && !write
                      ? tr('自动接力需选择「允许修改项目」或「完全访问」')
                      : tr('生成最终计划后自动退出'),
              ),
              autoPlan &&
                compactButton(
                  {
                    'aria-pressed': !!draft.assignFirst,
                    onClick: () => patch({ assignFirst: !draft.assignFirst }),
                  },
                  tr(draft.assignFirst ? '恢复自动接力' : '先分配任务'),
                ),
            ),
          !question &&
            followUp &&
            h(
              'div',
              { className: 'cx-flex cx-follow' },
              !draft.plan && h('span', null, tr('追问')),
              compactButton(
                {
                  disabled: !!disabled,
                  onClick: () => send('queue'),
                  title: tr('完成本轮后按顺序发送'),
                },
                tr('排队发送') + (sendMode === 'queue' ? ' ↵' : ''),
              ),
              !draft.plan &&
                compactButton(
                  {
                    disabled: !!disabled || !canSteer,
                    onClick: () => send('steer'),
                    title: tr('按本轮权限和模型发送'),
                  },
                  tr('立即追加') + (sendMode === 'steer' ? ' ↵' : ''),
                ),
            ),
        ),
      h(
        'div',
        { className: 'cx-prompt' },
        h('textarea', {
          ref: editor,
          'aria-autocomplete': 'list',
          'aria-controls':
            menu?.key === 'commands' || menu?.inline ? listId : undefined,
          'aria-activedescendant':
            menu?.inline && fileIndex >= 0
              ? listId + '-' + fileIndex
              : activeIndex >= 0
                ? listId + '-' + activeIndex
                : undefined,
          'aria-label': tr('任务'),
          'aria-description': draft.plan
            ? tr('计划模式，Shift + Tab 退出')
            : undefined,
          onClick: () => {
            if (searching) setMenu(null)
          },
          rows: 2,
          maxLength: promptLimit,
          value: prompt,
          disabled:
            pending ||
            unavailable ||
            !!cannotResume ||
            (!!view.id && data.id !== view.id),
          placeholder: draft.plan
            ? followUp
              ? tr('写下追问，完成本轮后自动发送')
              : tr('描述目标或补充计划细节…')
            : loading
              ? tr('正在读取项目…')
              : busy
                ? followUp
                  ? sendMode === 'queue'
                    ? tr('写下追问，完成本轮后自动发送')
                    : tr('补充说明，立即发送给当前任务')
                  : tr('等待当前任务结束…')
                : (session ? tr('继续提问') : tr('描述任务')) +
                  tr('，输入 / 查看指令，') +
                  shortcut +
                  tr(' 发送'),
          onChange: editPrompt,
          onCompositionEnd: (e) => suggest(e.currentTarget),
          onKeyDown: keyPress,
        }),
      ),
      h(
        'div',
        { className: 'cx-flex cx-controls' },
        trigger('add', tr('添加'), 'cx-round', icon('plus', 21)),
        trigger(
          'access',
          tr('权限'),
          write === 'full'
            ? 'cx-access cx-full'
            : write
              ? 'cx-access cx-write'
              : 'cx-access',
          icon(
            write === 'full'
              ? 'unlock'
              : write
                ? 'workspaceWrite'
                : 'readOnly',
            16,
          ),
          h(
            'span',
            null,
            write === 'full'
              ? tr('完全访问')
              : approvals
                ? write
                  ? tr('可写 · 审批')
                  : tr('只读 · 审批')
                : write
                  ? h(
                      Fragment,
                      null,
                      h('span', { className: 'cx-wide' }, tr('项目可写')),
                      h('span', { className: 'cx-narrow' }, tr('可写')),
                    )
                  : tr('只读'),
          ),
        ),
        trigger(
          'usage',
          tr('上下文用量'),
          'cx-round cx-meter',
          h(ContextRing, { percent: info.percent }),
        ),
        trigger(
          'settings',
          tr('模型和思考强度'),
          'cx-model',
          h(
            'span',
            { className: 'cx-crop' },
            (fast ? tr('快速') + ' · ' : '') + settings.name,
          ),
          h('span', { className: 'cx-strength' }, settings.strength),
        ),
        busy
          ? h(
              'button',
              {
                type: 'button',
                key: 'stop',
                className: 'cx-submit cx-stop',
                'aria-label': tr('停止'),
                title: tr('停止'),
                disabled: pending || session.status === 'stopping',
                onClick: async () => {
                  if (
                    session.cloud &&
                    !(await confirmAction(
                      tr(
                        '停止本地跟踪？云端可能继续执行，请在 Codex Cloud 中核对。',
                      ),
                    ))
                  )
                    return
                  if (
                    !session.queue?.length ||
                    (await confirmAction(
                      tr('停止任务并取消剩余排队消息？'),
                    ))
                  )
                    submit('stop')
                },
              },
              icon('stop', 18),
            )
          : h(
              'button',
              {
                type: 'submit',
                key: 'send',
                className: 'cx-submit',
                'aria-label': tr('发送'),
                title: tr('发送 ') + shortcut,
                disabled: !!disabled,
              },
              icon('up', 18),
            ),
      ),
    ),
  )
  const historyPopup = menu?.key === 'history'
  const closeMenu = () => setMenu(null)
  const historyPane = h(WorkspaceHistory, {
    layout: workspace,
    popup: historyPopup ? menu : null,
    close: historyPopup ? closeMenu : workspace.close,
    located: located?.search,
    data: { ...data, list: taskList },
    project: current,
    recent,
    session,
    readState,
    select,
    pin,
    manage,
    manageIndexed,
    request,
    locate,
    importThread: (row) => submit('import', row),
    pending,
    drafts,
    hasImages: attachments.has,
    pick: canBrowse
      ? openFolder
      : (event) =>
          popup(
            'group',
            tr('选择项目组'),
            workspace.opener.current || event.currentTarget,
          ),
  })
  const content = h(
    'div',
    {
      lang: language(),
      ref: workspace.root,
      className: 'dscx' + (prefs.showUsage ? '' : ' cx-hide-usage'),
    },
    h(
      'style',
      null,
      css + diffCss + interactionCss + directoryPickerCss + workspaceCss,
    ),
    ui.Modal && h(Confirmations, { scope: key }),
    picking &&
      canBrowse &&
      renderFactorySlot(
        'directory.browser',
        {
          open: true,
          busy: pending,
          onPicked: (path) => chooseWorkspace(path, true),
          onCancel: () => setPicking(false),
          onError: (message) => {
            setPicking(false)
            setActionError(message || tr('无法打开文件夹。'))
          },
        },
        {
          fallback: h(
            'button',
            { type: 'button', onClick: () => setPicking(false) },
            tr('DSH 目录选择器不可用，点击关闭'),
          ),
        },
      ),
    screen === 'instructions' &&
      h(InstructionsPage, {
        key,
        project: current,
        id: view.id || '',
        write,
        request,
        back: () => show(),
      }),
    screen &&
      screen !== 'instructions' &&
      h(
        PageShell,
        {
          title: titles[screen],
          back: () => show(),
          close: () => show(previousScreen.current),
        },
        renderScreen(),
      ),
    !screen && header,
    !screen &&
      h(
        'div',
        { className: 'cx-workspace' },
        historyPopup || !workspace.docked
          ? h(WorkspaceOpener, {
              layout: workspace,
              expanded: historyPopup,
              open: () => openHistory(),
            })
          : historyPane,
        h(
          'div',
          { className: 'cx-main' + (newPage ? ' cx-start' : '') },
          finding &&
            session &&
            h(FindMessages, {
              log,
              messages,
              close: () => {
                setFinding(false)
                editor.current?.focus({ preventScroll: true })
              },
            }),
          !located &&
            session?.delegation &&
            h(Delegation, { task: session.delegation, show }),
          located &&
            h(
              'div',
              { className: 'cx-located' },
              h(
                'div',
                { className: 'cx-flex' },
                h(
                  'button',
                  {
                    type: 'button',
                    disabled: pending,
                    onClick: () =>
                      located.originId
                        ? select(current, located.originId)
                        : openHistory(located.search),
                  },
                  icon('left', 14),
                  located.originId ? tr('返回分支') : tr('返回搜索'),
                ),
                h(
                  'span',
                  { className: 'cx-crop' },
                  tr('历史轮次 · ') + located.hit.title,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    disabled: pending,
                    onClick: () => {
                      setLocated(null)
                      review('')
                      setAtEnd(true)
                    },
                  },
                  tr('回到最新消息'),
                  icon('down', 14),
                ),
              ),
              located.search &&
                h(
                  'div',
                  { className: 'cx-snippet' },
                  h(MatchText, { hit: located.hit }),
                ),
            ),
          newPage
            ? h(
                'div',
                { className: 'cx-welcome' },
                h(CodexIcon, { className: 'cx-mark' }),
                h('h1', null, tr(draft.direct ? '想让 DSH 做什么？' : '想让 Codex 做什么？')),
              )
            : h(
                ConversationLog,
                {
                  log,
                  sessionId: view.id,
                  messages:
                    !located && session && (view.id === data.id || newer)
                      ? messages
                      : empty.messages,
                  older: cursor && loadOlder,
                  olderBusy,
                  onScroll: trackEnd,
                },
                view.id !== data.id && !newer
                  ? h(
                      'div',
                      { className: 'cx-empty' },
                      error ? tr('未能加载会话') : tr('正在加载会话…'),
                    )
                  : session &&
                      h(
                        Fragment,
                        null,
                        !located &&
                          cursor &&
                          h(
                            'button',
                            {
                              className: 'cx-patch-more',
                              type: 'button',
                              disabled: olderBusy,
                              onClick: loadOlder,
                            },
                            olderBusy
                              ? tr('正在加载…')
                              : tr('加载更早消息'),
                          ),
                        h(Transcript, {
                          attachImage:
                            !pending &&
                            !cannotResume &&
                            !data.legacy &&
                            !unavailable
                              ? (files) => {
                                  if (!attachments.add(files)) return false
                                  setActionError('')
                                  setFeedback(tr('图片已添加到当前草稿。'))
                                  editor.current?.focus()
                                  return true
                                }
                              : undefined,
                          archivedExecution:
                            !located &&
                            !finding &&
                            ((card) =>
                              h(Handoff, {
                                key: card.id,
                                archived: card,
                                session,
                                pending,
                                openPlan,
                                open: openHandoff,
                              })),
                          execution:
                            !located &&
                            !finding &&
                            (session.handoff || session.auto?.phase === 'paused') &&
                            h(Handoff, {
                              session,
                              prefs,
                              model: data.handoffModel,
                              submit,
                              busy,
                              pending,
                              key: session.id + session.handoff?.sessionId,
                              openPlan,
                              open: openHandoff,
                              revise: () => {
                                patch({
                                  plan: true,
                                  assignFirst: true,
                                  prompt:
                                    prompt ||
                                    tr(
                                      '请根据上次委派的计划、执行报告和验收意见调整方案。',
                                    ),
                                })
                                editor.current?.focus()
                              },
                              recoveryChecks:
                                session.relation === 'parallel' &&
                                session.handoff?.turnId === session.parentTurnId
                                  ? (globalPrefs.projects[
                                      data.list.find(
                                        (s) => s.id === session.parentId,
                                      )?.project
                                    ]?.checks ?? prefs.checks)
                                  : prefs.checks,
                              changes: () => show('executionDiff'),
                              workspaceDiff: () => execute('diff', '', true),
                            }),
                          integration:
                            !located &&
                            !finding &&
                            !data.legacy &&
                            session.parallelTurn &&
                            h(IntegrationStatus, {
                              session,
                              busy: busy || pending,
                              open: () => show('parallel'),
                            }),
                          handoff:
                            !located &&
                            !finding &&
                            (data.handoffModel || session.parallelTurn) &&
                            h(Handoff, {
                              key: session.id + session.handoffPlan,
                              start: true,
                              prefs,
                              move,
                              tasks: data.list,
                              integrate: () => show('parallel'),
                              session,
                              model: data.handoffModel,
                              submit,
                              busy,
                              pending,
                            }),
                          finding,
                          questions: questions.filter(
                            (q) => q.id !== question?.id,
                          ),
                          showQuestion,
                          onResize: trackEnd,
                          preview: (path, line) =>
                            preview(path, line, true),
                          openFile: openSource,
                          insertExport:
                            !located && !pending && !question && !cannotResume &&
                            !session.cloud && !draft.editTurn && !unavailable
                              ? insert
                              : undefined,
                          hit: located?.hit,
                          implement:
                            !located &&
                            !busy &&
                            !pending &&
                            !draft.editTurn &&
                            !session.cloud
                              ? () => {
                                  if (
                                    prompt.trim() ||
                                    attachments.images.length
                                  )
                                    return setActionError(
                                      tr('请先处理当前草稿。'),
                                    )
                                  patch({
                                    plan: false,
                                    prompt: tr(
                                      '请按照以上计划执行，并验证修改结果。',
                                    ),
                                  })
                                  setFeedback(
                                    write
                                      ? tr('已加入草稿，确认后发送。')
                                      : tr(
                                          '已加入草稿。如需修改项目，请在发送前调整权限。',
                                        ),
                                  )
                                  editor.current?.focus()
                                }
                              : undefined,
                          onFork:
                            !data.legacy &&
                            !busy &&
                            !pending &&
                            !session.cloud
                              ? (turnId) => submit('fork', { turnId })
                              : undefined,
                          onEdit:
                            !located &&
                            !data.legacy &&
                            !busy &&
                            !pending &&
                            !draft.editTurn
                              ? async (m) => {
                                  if (
                                    (prompt || attachments.images.length) &&
                                    !(await confirmAction(
                                      tr('用这条消息替换当前草稿？'),
                                    ))
                                  )
                                    return
                                  attachments.clear()
                                  patch({
                                    prompt: m.text,
                                    editTurn: m.turnId,
                                    plugins: [],
                                    plan: false,
                                    previous: prompt,
                                  })
                                  editor.current?.focus()
                                }
                              : undefined,
                          info,
                          messages,
                          session,
                          review,
                          key:
                            session.id +
                            (located ? '-' + located.hit.itemId : ''),
                        }),
                      ),
              ),
          !newPage &&
            !located &&
            !atEnd &&
            h(
              'button',
              {
                className: 'cx-jump',
                'aria-label': tr('回到最新消息'),
                onClick: () => setAtEnd(true),
              },
              icon('down'),
            ),
          input,
          newPage &&
            h(
              'div',
              { className: 'cx-quick cx-flex' },
              h(
                'button',
                {
                  type: 'button',
                  onClick: () => show('templates'),
                  disabled: unavailable || pending,
                },
                icon('book', 15),
                tr('任务模板'),
              ),
              localizedShortcuts().map(([glyph, title, text]) =>
                h(
                  'button',
                  {
                    key: glyph,
                    type: 'button',
                    disabled: unavailable || pending,
                    title: text,
                    onClick: () => insert(text),
                  },
                  icon(glyph, 15),
                  title,
                ),
              ),
            ),
          newPage &&
            prefs.showRecent &&
            h(RecentSessions, {
              data,
              pending,
              select,
              readState,
              all: () => openHistory(),
            }),
        ),
        !diff && timeline?.expanded && dock?.SessionProvider &&
          h(TimelineDock, { session, timeline, dock, panel: true }),
        diff &&
          h(DiffPanel, {
            preview,
            undone: diff.undone,
            undoneFiles: diff.undoneFiles,
            applyPatch:
              write &&
              !busy &&
              !pending &&
              diff.key !== 'workspace' &&
              !diff.key.startsWith('history-')
                ? async (undo, confirm, file) => {
                    const result = await request(view.id, {
                      action: 'patch',
                      project: current,
                      id: view.id,
                      key: diff.key,
                      file,
                      undo,
                      confirm,
                    })
                    if (confirm) refreshSnapshot((n) => n + 1)
                    return result
                  }
                : undefined,
            sourceKey: diff.key,
            crossReview:
              diff.key === 'workspace' && data.reviewer && !session?.cloud
                ? () => {
                    review('')
                    show('crossReview')
                  }
                : undefined,
            reviewScope:
              diff.key === 'workspace'
                ? current
                : [current, session?.threadId || view.id],
            turnId:
              diff.turnId ||
              messages
                .slice(0, messages.indexOf(diff) + 1)
                .findLast((m) => m.turnId)?.turnId,
            comments: draft.comments || [],
            onComments: (comments) => patch({ comments }),
            diff: diff.text,
            title:
              diff.key === 'workspace' ? tr('工作区差异') : tr('本轮变更'),
            key: diff.key,
            close: () => review(''),
          }),
      ),
    historyPopup &&
      ui.useModalLayer &&
      h('div', {
        className: 'cx-ws-backdrop',
        'aria-hidden': true,
        onClick: closeMenu,
      }),
    historyPopup && h(Popup, { menu, close: closeMenu }, historyPane),
    menu &&
      !historyPopup &&
      h(
        Popup,
        { key: menu.key, menu, close: closeMenu },
        searching
          ? menu.reference
            ? h(ReferencePicker, {
                menu,
                update: setMenu,
                project: current,
                data,
                session,
                request,
                insert: insertReference,
              })
            : h(FileList, {
                menu,
                update: setMenu,
                state: fileState,
                index: fileIndex,
                choose: chooseFile,
                id: listId,
                keys: fileKeys,
                references: !data.legacy && openReferences,
              })
          : menu.key === 'commands'
            ? h(CommandList, {
                items: choices,
                index: activeIndex,
                id: listId,
                choose: chooseCommand,
                hover: (index) => setMenu({ ...menu, index }),
              })
            : h(Options, {
                findHere:
                  view.id &&
                  (() => {
                    setMenu(null)
                    setFinding(true)
                  }),
                discardDraft:
                  (prompt ||
                    draft.previous ||
                    draft.editTurn ||
                    draft.comments?.length ||
                    attachments.images.length ||
                    attachments.loading) &&
                  (async () => {
                    setMenu(null)
                    if (
                      !(await confirmAction(
                        tr('清空文字、图片和未发送的批注？'),
                      ))
                    )
                      return
                    attachments.discard(key)
                    patch({
                      prompt: '',
                      previous: '',
                      editTurn: undefined,
                      comments: [],
                      plugins: [],
                      previousPlugins: [],
                    })
                    editor.current?.focus()
                  }),
                tree: draft.tree,
                openFolder: canBrowse && openFolder,
                quota,
                menu,
                attach: () => {
                  setMenu(null)
                  attachments.open()
                },
                approvals,
                show,
                direct:
                  data.handoffModel &&
                  !session?.cloud &&
                  !draft.editTurn &&
                  !busy
                    ? !!draft.direct
                    : undefined,
                plan: draft.plan,
                canInsert: !cannotResume && !unavailable,
                data,
                project: current,
                session,
                model,
                effort,
                catalog,
                changeProvider,
                refresh,
                write,
                select,
                settings,
                info,
                busy,
                adjust: (values) => {
                  if ('tree' in values) setActionError('')
                  patch(values)
                },
                navigate: (key, label) => setMenu({ ...menu, key, label }),
                insert,
                groups,
                request,
                change: (values) => {
                  if (
                    session &&
                    values.write !== undefined &&
                    values.write !== write
                  )
                    return submit('access', values.write)
                  if (draft.tree && values.write) setActionError('')
                  patch(values)
                  setMenu(null)
                  editor.current.focus()
                },
              }),
      ),
  )
  return h(BrowserContext.Provider, { value: browser }, content)
}
