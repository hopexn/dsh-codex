const sidebarCommands = {
  files: 'workspace.files',
  terminal: 'terminal.new',
  toggle: 'sidebar.right.toggle',
}
const emptyShortcuts = []
const noShortcuts = {
  getSnapshot: () => emptyShortcuts,
  subscribe: () => () => {},
}
function shortcutFor(catalog, kind) {
  const row = catalog.find((entry) => entry.id === sidebarCommands[kind])
  return row?.binding && !row.issue && !row.conflicts?.length ? row : null
}
function sidebarGesture(catalog, gesture) {
  if (gesture.composing || gesture.defaultPrevented || gesture.repeat) return
  return Object.keys(sidebarCommands).find((kind) => {
    const binding = shortcutFor(catalog, kind)?.binding
    return (
      binding &&
      ((binding.code === gesture.code &&
        binding.secondCode === gesture.secondCode) ||
        (binding.secondCode &&
          binding.secondCode === gesture.code &&
          binding.code === gesture.secondCode)) &&
      ['control', 'alt', 'shift', 'meta'].every(
        (name) => binding.modifiers.includes(name) === !!gesture[name],
      )
    )
  })
}

// The host has no command target on a global panel. Follow the configured
// gestures without registering a second set of shortcuts.
function listenSidebar(shortcuts, activate) {
  const desktop = shortcuts.runtime === 'desktop'
  const nativeKeys =
    desktop && ['macos', 'windows'].includes(shortcuts.platform)
  const match = (input) =>
    shortcuts.config.getSnapshot().status !== 'loading' &&
    sidebarGesture(shortcuts.catalog.getSnapshot(), input)
  const offWeb =
    !nativeKeys &&
    shortcuts.observeFixedInput?.((input) => {
      if (input.type !== 'keydown' || input.context.modal !== null) return
      const kind = match(input.gesture)
      if (kind && activate(kind)) input.consume()
    })
  // The Desktop preload handles configured keys before DOM keydown.
  const keyboard = desktop && window.dshDesktop?.keyboard
  const offNative =
    keyboard &&
    keyboard.subscribe((input) => {
      if (
        input.revision !== shortcuts.config.getSnapshot().revision ||
        ((input.kind === 'menu' || !nativeKeys) &&
          ui.modalSelector &&
          document.querySelector(ui.modalSelector))
      )
        return
      const kind =
        input.kind === 'menu'
          ? Object.keys(sidebarCommands).find(
              (k) => sidebarCommands[k] === input.commandId,
            )
          : input.kind === 'keyboard' && match(input)
      if (kind) activate(kind)
    })
  return () => {
    if (offWeb) offWeb()
    if (offNative) offNative()
  }
}

function nativeTools(ctx, createPortal) {
  const {
    layout,
    sidebarRight: bar,
    sidebarRightTabs: tabs,
    uiWorkspace,
    workspaces,
    sessions,
  } = ctx
  const container = document.createElement('div')
  container.style.cssText =
    'display:flex;position:relative;width:100%;height:100%;min-width:0;min-height:0;overflow:clip'
  let link = null
  const listeners = new Set()
  const workspace = (project) =>
    workspaces.list.getSnapshot().items.find((w) => w.path === project)
  function directory(id) {
    const state = sessions.list.getSnapshot()
    const row = state.byId[id]
    return (
      sessions
        .binding(id)
        ?.session.projections.faceOf('workingDirectory')
        .getSnapshot() ??
      state.projectionsBySession[id]?.values?.workingDirectory ??
      row?.projectionValues?.workingDirectory ??
      row?.cwd
    )
  }
  const active = () => layout.panelInfo.getSnapshot().activePanelId === panel
  const supported = () =>
    !!(
      layout.openRightbar &&
      layout.closeRightbar &&
      bar.openTabIn &&
      bar.tabsIn &&
      sessions.create &&
      sessions.retain &&
      ctx.slots.entriesOfSlot?.(sidebarSlot).length
    )
  function report(id, { shown, track, fullscreen }) {
    // DSH restores its own grid on navigation to a conversation.
    if (layout.panelInfo.getSnapshot().activePanelId === null) return
    if (shown && active() && link?.id === id)
      layout.openRightbar(track, fullscreen, true)
    else layout.closeRightbar(true)
  }
  const notify = () => listeners.forEach((update) => update())
  function exit() {
    if (!link) return
    const previous = link
    link = null
    previous.ready(false)
    notify()
    previous.reference.release()
  }
  // Never navigate the main view. Reuse only a blank belonging to this
  // workspace, so a chat subsequently used in DSH is left alone.
  const cached = new Map()
  async function attach(target, project, valid) {
    const workspaceId = target.workspaceId
    const key = 'codex.sidebar.' + workspaceId
    let id = cached.get(workspaceId)
    try {
      id ||= localStorage.getItem(key)
    } catch {}
    const row = sessions.list.getSnapshot().byId[id]
    if (
      !row?.blank ||
      target.sessionIds?.includes(id) ||
      workspaces.list.getSnapshot().archivedSessionIds?.includes(id) ||
      row.retainedBy?.mainView ||
      directory(id) !== project
    ) {
      // A workspace member blank is eligible for DSH's New Chat action.
      // A directory-scoped blank stays separate, just like Timeline storage.
      id = await sessions.create({ cwd: project })
      cached.set(workspaceId, id)
      try {
        localStorage.setItem(key, id)
      } catch {}
    }
    if (!valid()) return
    const reference = sessions.retain(id, { source: 'codexSidebar' })
    let mounted = false
    try {
      await reference.ready
      if (!valid()) return
      if (
        directory(id) !== project ||
        workspace(project)?.workspaceId !== workspaceId
      )
        throw Error()
      exit()
      const ready = new Promise((resolve) => {
        link = { id, project, reference, ready: resolve }
      })
      mounted = true
      notify()
      if (!(await ready) && valid()) throw Error()
    } finally {
      if (!mounted) reference.release()
    }
  }
  async function open(project, kind, current, source) {
    const target = workspace(project)
    const valid = () =>
      current() && active() && container.isConnected && !source?.signal?.aborted
    if (!supported() || !tabs.get(kind) || !target) throw Error()
    if (!link || link.project !== project) await attach(target, project, valid)
    if (!valid()) return
    if (
      !link?.focus ||
      link.project !== project ||
      directory(link.id) !== project
    )
      throw Error()
    if (kind === 'plan') {
      // DSH's temporary review resource keeps the document out of the
      // saved sidebar layout. Each immutable plan has its own tab identity.
      const address =
        'dsh-resource://plan-review/' +
        encodeURIComponent(link.id) +
        '/' +
        encodeURIComponent('codex-' + source.id)
      if (source.signal.aborted || !tabs.get(kind)?.canOpen?.(address))
        return false
      const title = ui.extractMarkdownPlainText?.(source.markdown, {
        mode: 'first-line',
      })
      bar.openResourceIn(link.id, address, {
        kind,
        params: {
          planReview: { markdown: source.markdown, title: title || 'plan.md' },
        },
      })
      return true
    }
    if (kind === 'subagentchat') {
      if (directory(source.sessionId) !== project) throw Error()
      bar.openResourceIn(
        link.id,
        'dsh-resource://subagentchat/session/' +
          encodeURIComponent(source.sessionId),
        { kind, destination: 'sidebar' },
      )
      return true
    }
    if (kind === 'text') {
      // The reply-file endpoint marks an exact, checked /mnt/data file.
      // Other links, including all source previews, stay project-relative.
      const root = source.server
        ? '/mnt/data'
        : project.replace(/\\/g, '/').replace(/\/+$/, '')
      if (source.server && !source.path.startsWith(root + '/')) throw Error()
      const relative = source.server ? source.path.slice(root.length + 1) : source.path
      if (
        relative
          .split('/')
          .some((part) => !part || part.startsWith('.') || part.includes('\\'))
      )
        throw Error()
      const path = (root + '/' + relative)
        .split('/')
        .map((part) => encodeURIComponent(part).replace(/%3A/gi, ':'))
        .join('/')
      bar.openResourceIn(
        link.id,
        'dsh-resource://file/session/' +
          encodeURIComponent(link.id) +
          '/' +
          path,
        source.line ? { params: { line: source.line } } : undefined,
      )
      return true
    }
    if (kind === 'browser' && source?.url) {
      bar.openTabIn(link.id, 'browser', { params: { url: source.url } })
      return true
    }
    const existing = bar.tabsIn(link.id).find((tab) => tab.kind === kind)
    if (existing && !(source?.shortcut && kind === 'terminal'))
      link.focus(existing.id)
    else bar.openTabIn(link.id, kind)
    return true
  }
  function Target() {
    const anchor = useRef(null)
    useLayoutEffect(() => {
      const node = anchor.current
      node.appendChild(container)
      return () => {
        if (container.parentNode === node) container.remove()
      }
    }, [])
    return h('div', {
      ref: anchor,
      style: {
        flex: 1,
        width: '100%',
        height: '100%',
        minWidth: 0,
        minHeight: 0,
      },
    })
  }
  // Read the same setting as DSH chat at click time.
  function preferSidebar() {
    return (
      ctx.get?.('configForms')?.get('ui-chat')?.getSnapshot().value
        ?.linkOpening !== 'new-tab'
    )
  }
  const tools = {
    workspace,
    tabs,
    schedules: () =>
      !!(
        layout.selectPanel &&
        ctx.slots
          .entries?.('main')
          .some((entry) => entry.options?.key === 'schedules')
      ),
    openSchedules: () => layout.selectPanel('schedules'),
    scheduleDraft:
      uiWorkspace.startSession &&
      ((project, prompt) => {
        const id = workspace(project)?.workspaceId
        if (!id || !tools.schedules()) throw Error()
        return uiWorkspace.startSession(id, {
          prompt,
          whenDraftExists: 'append',
        })
      }),
    shortcuts: ctx.get?.('shortcuts'),
    supported,
    standalone: () => active() && container.isConnected,
    open,
    exit,
    toggle() {
      if (!link?.toggle) return false
      link.toggle()
      return true
    },
    preferSidebar,
    canOpenResource: typeof bar.openResourceIn === 'function',
    retainTimeline:
      sessions.retain &&
      ((id) => sessions.retain(id, { source: 'codexTimeline' })),
  }
  function watchDirectory({ id, project }) {
    const check = () => {
      if (directory(id) !== project || !workspace(project)) exit()
    }
    const offSession = sessions.list.subscribe(check)
    const offProject = workspaces.list.subscribe(check)
    return () => {
      offSession()
      offProject()
    }
  }
  function subscribe(update) {
    listeners.add(update)
    return () => listeners.delete(update)
  }
  function Failed({ binding }) {
    useLayoutEffect(() => {
      if (binding === link) exit()
    }, [binding])
    return null
  }
  function Root({ renderFactorySlot, SessionProvider, renderSlot }) {
    const visible = useSyncExternalStore(layout.panelInfo.subscribe, active)
    const binding = useSyncExternalStore(subscribe, () => link)
    useBackgroundTasks(visible)
    useLayoutEffect(() => exit, [])
    useLayoutEffect(() => {
      if (!visible) exit()
      else if (binding) return watchDirectory(binding)
    }, [visible, binding])
    if (!visible) return null
    const fallback = binding && h(Failed, { binding })
    return h(
      Fragment,
      null,
      createPortal(
        h(Page, {
          tools,
          dock: { SessionProvider, renderSlot },
          linked: binding,
          renderFactorySlot,
          workspaces,
        }),
        container,
      ),
      binding &&
        h(
          NativeBoundary,
          { key: binding.id, fallback },
          h(
            SessionProvider,
            { session: binding.reference, empty: () => fallback },
            renderSlot(
              sidebarSlot,
              { link: binding, bar, report, container },
              { fallback },
            ),
          ),
        ),
    )
  }
  return { Target, Root }
}

function useProjectTools(
  tools,
  linked,
  project,
  key,
  session,
  prepare,
  onError,
) {
  const timelineTrigger = useRef(null)
  const [expanded, expand] = useState(null)
  const [opening, setOpening] = useState(false)
  const request = useRef(null)
  const bindings = tools?.shortcuts?.catalog || noShortcuts
  const catalog = useSyncExternalStore(bindings.subscribe, bindings.getSnapshot)
  useLayoutEffect(() => {
    expand(null)
    setOpening(false)
    return () => {
      request.current = null
    }
  }, [project, key])
  useLayoutEffect(() => {
    if (linked && linked.project !== project) tools.exit()
  }, [linked, project, tools])
  const firstTree = useRef(null)
  useLayoutEffect(() => {
    if (session && firstTree.current?.key !== key)
      firstTree.current = {
        key,
        watch: !session.timeline || activeStatus(session),
      }
  }, [key, session])
  useLayoutEffect(() => {
    if (
      !tools?.supported() ||
      !tools?.shortcuts?.catalog ||
      !tools.shortcuts.config ||
      !project
    )
      return
    return listenSidebar(tools.shortcuts, (kind) => {
      if (request.current || !tools.standalone() || !tools.workspace(project))
        return false
      if (kind === 'toggle') {
        if (!tools.toggle()) return false
        expand(null)
        return true
      }
      if (!tools.tabs.get(kind)) return false
      open(kind, { shortcut: true })
      return true
    })
  }, [tools, project, key])
  async function open(kind, source) {
    const ticket = {}
    request.current = ticket
    const valid = () => request.current === ticket
    setOpening(true)
    // Only one right column at a time, including shortcuts and previews.
    expand(null)
    prepare()
    try {
      return await tools.open(project, kind, valid, source)
    } catch {
      if (valid()) {
        tools.exit()
        onError(tr('无法打开 DSH 右栏，请检查当前项目的工作区和对应插件。'))
      }
    } finally {
      if (valid()) {
        request.current = null
        setOpening(false)
      }
    }
  }
  if (!tools || !project) return {}
  // A Codex worktree can have its own Timeline session without being
  // a separate workspace registered in the DSH project list.
  const hasWorkspace = tools.supported() && !!tools.workspace(project)
  const openPlan =
    hasWorkspace &&
    tools.canOpenResource &&
    tools.tabs.get('plan')?.canOpen &&
    ((id, markdown, signal) => open('plan', { id, markdown, signal }))
  const openSource =
    hasWorkspace &&
    tools.tabs.get('text') &&
    tools.canOpenResource &&
    ((source) => open('text', source))
  const toolButtons = h(
    'div',
    { className: 'cx-native' },
    [
      ['files', tr('DSH 文件管理'), 'folder'],
      ['terminal', tr('DSH 终端'), 'terminal'],
      ['browser', tr('DSH 浏览器'), 'browser'],
    ].map(([kind, title, glyph]) => {
      const shortcut = shortcutFor(catalog, kind)
      return (
        hasWorkspace &&
        tools.tabs.get(kind) &&
        tip(
          title,
          h(
            'button',
            {
              key: kind,
              type: 'button',
              title,
              'aria-label': title,
              'aria-keyshortcuts': shortcut?.aria,
              disabled: opening,
              onClick: () => open(kind),
            },
            icon(glyph, 18),
          ),
          shortcut?.keys,
        )
      )
    }),
  )
  function browser(url) {
    if (!hasWorkspace || !tools.tabs.get('browser') || !tools.preferSidebar())
      return false
    open('browser', { url })
    return true
  }
  const ref =
    (!handoffClosed(session?.handoff) && session?.handoff?.timeline) ||
    session?.timeline
  const sessionId = ref?.sessionId
  const timeline = sessionId &&
    tools.retainTimeline &&
    tools.tabs.get('timeline') && {
      ref,
      retain: tools.retainTimeline,
      expanded: expanded === sessionId,
      close() {
        expand(null)
        if (timelineTrigger.current?.isConnected)
          timelineTrigger.current.focus({ preventScroll: true })
      },
      open(showing) {
        // Keep retained tabs alive behind Timeline. A pending mount or
        // floating pane cannot collapse with the dock, so release its view.
        request.current = null
        setOpening(false)
        if (linked?.collapse) linked.collapse()
        else tools.exit()
        timelineTrigger.current = document.activeElement
        prepare()
        expand(showing && expanded === sessionId ? null : sessionId)
      },
      auto(enabled) {
        const first = firstTree.current
        if (!first?.watch || first.key !== key) return
        first.watch = false
        if (
          !enabled ||
          linked?.shown ||
          request.current ||
          !tools.standalone() ||
          !matchMedia('(width > 768px)').matches ||
          document.querySelector(ui.modalSelector)
        )
          return
        timelineTrigger.current = null
        expand(sessionId)
      },
    }
  const openHandoff =
    hasWorkspace &&
    tools.canOpenResource &&
    tools.tabs.get('subagentchat') &&
    ((id) => open('subagentchat', { sessionId: id }))
  return { openSource, toolButtons, browser, timeline, openHandoff, openPlan }
}
