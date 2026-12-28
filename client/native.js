const sidebarCommands = {
  files: 'workspace.files',
  terminal: 'terminal.new',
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
  if (gesture.composing || gesture.defaultPrevented || gesture.repeat)
    return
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

// A standalone panel has no Session for the host's commandTarget yet.
// Bootstrap it only for these two commands. Once attached, DSH handles
// all keyboard input itself, including the focused terminal and file tree.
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

// DSH owns the right column and only mounts it for a selected DSH session.
// Move one portal between the Codex panel and that session's main frame so
// drafts, attachments, streams and review state survive the navigation.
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
    'width:100%;height:100%;min-width:0;min-height:0'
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
  function surface() {
    const active = layout.panelInfo.getSnapshot().activePanelId
    if (active === panel) return panel
    return active === null &&
      link &&
      !link.navigation?.aborted &&
      bar.mounted.getSnapshot() === link.id
      ? link
      : null
  }
  function subscribe(update) {
    const offPanel = layout.panelInfo.subscribe(update)
    const offSession = bar.mounted.subscribe(update)
    listeners.add(update)
    return () => {
      listeners.delete(update)
      offPanel()
      offSession()
    }
  }
  function exit() {
    if (link && surface() === link) layout.selectPanel(panel)
  }
  async function open(project, kind, valid, source) {
    const target = workspace(project)
    const timelineId = kind === 'timeline' && source.sessionId
    if (!tabs.get(kind) || (!target && !timelineId && !link?.owner))
      throw Error()
    if (surface() === panel || (timelineId && link?.id !== timelineId)) {
      if (timelineId) {
        const state = sessions.binding(timelineId)?.session.getSnapshot()
        if (!state || state.removed || directory(timelineId) !== project)
          throw Error()
        link = { id: timelineId, project, owner: source.owner }
        uiWorkspace.openSession(timelineId)
      } else {
        // DSH selects or creates a blank session. Never reuse an arbitrary
        // recent chat or start a shell on a different working directory.
        await uiWorkspace.openWorkspace(target.workspaceId, (id) => {
          if (!valid() || directory(id) !== project) throw Error()
          link = { id, project }
        })
      }
      if (!valid() || !link || surface() !== link) return
      // "New chat" can select the same blank session again. Its navigation
      // ends our frame even when neither the panel nor session ID changes.
      link.navigation = layout.beginNavigation()
      link.navigation.addEventListener(
        'abort',
        () => {
          queueMicrotask(() => listeners.forEach((update) => update()))
        },
        { once: true },
      )
      // The session surface adopts its tab store on the React commit.
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    if (!valid()) return
    if (
      !link ||
      surface() !== link ||
      link.project !== project ||
      directory(link.id) !== project ||
      !container.isConnected
    )
      throw Error()
    if (source?.shortcut && bar.openTabFromTarget) {
      const target = bar.commandTarget(null)
      if (target?.sessionId !== link.id) throw Error()
      bar.openTabFromTarget(kind, target)
      return true
    }
    if (kind === 'plan') {
      // DSH's temporary review resource keeps the document out of the
      // saved sidebar layout. Each immutable plan has its own tab identity.
      const address =
        'dsh-resource://plan-review/' +
        encodeURIComponent(link.id) + '/' +
        encodeURIComponent('codex-' + source.id)
      if (source.signal.aborted || !tabs.get(kind)?.canOpen?.(address))
        return false
      const title = ui.extractMarkdownPlainText?.(source.markdown, {
        mode: 'first-line',
      })
      bar.openResource(address, {
        kind,
        params: {
          planReview: { markdown: source.markdown, title: title || 'plan.md' },
        },
      })
      return true
    }
    if (kind === 'subagentchat') {
      if (directory(source.sessionId) !== project) throw Error()
      bar.openResource(
        'dsh-resource://subagentchat/session/' +
          encodeURIComponent(source.sessionId),
        { kind, destination: 'sidebar' },
      )
      return true
    }
    if (kind === 'text') {
      if (
        source.path
          .split('/')
          .some(
            (part) => !part || part.startsWith('.') || part.includes('\\'),
          )
      )
        throw Error()
      const path = source.path.split('/').map(encodeURIComponent).join('/')
      bar.openResource(
        'dsh-resource://file/session/' +
          encodeURIComponent(link.id) +
          '/' +
          path,
        source.line ? { params: { line: source.line } } : undefined,
      )
      return true
    }
    if (kind === 'browser' && source?.url) {
      bar.openTab('browser', { params: { url: source.url } })
      return true
    }
    if (kind === 'timeline') {
      if (link.id !== source.sessionId) throw Error()
      source.toggle()
      return true
    }
    const existing = bar.tabsIn(link.id).find((tab) => tab.kind === kind)
    if (existing) {
      bar.focus(existing.id)
      if (!bar.isExpanded()) bar.toggleExpanded()
    } else bar.openTab(kind)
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
  function Frame({ children }) {
    const active = useSyncExternalStore(subscribe, surface)
    const marker = useRef(null)
    const [main, setMain] = useState(null)
    useLayoutEffect(() => {
      if (!active || active === panel) return
      // The same slot is used for embedded chats, which stay untouched.
      const body = marker.current?.closest('[data-conversation-variant]')
      setMain(
        body?.dataset.conversationVariant === 'main' &&
          body.dataset.conversationSession === active.id
          ? active
          : null,
      )
    }, [active])
    if (!active || active === panel) return children
    return h(
      Fragment,
      null,
      h('span', { hidden: true, ref: marker }),
      main === active ? h(Target) : children,
    )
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
    openSession: (id, project) => {
      if (directory(id) === project) uiWorkspace.openSession(id)
    },
    standalone: () => surface() === panel && container.isConnected,
    open,
    exit,
    preferSidebar,
    canOpenResource: typeof bar.openResource === 'function',
    showTimeline: (id) => bar.openTabIn(id, 'timeline'),
    retainTimeline:
      sessions.retain &&
      uiWorkspace.openSession &&
      ((id) => sessions.retain(id, { source: 'codexTimeline' })),
  }
  function watchDirectory({ id, project, owner }) {
    const check = () => {
      if (directory(id) !== project || (!owner && !workspace(project)))
        exit()
    }
    const offSession = sessions.list.subscribe(check)
    const offProject = workspaces.list.subscribe(check)
    return () => {
      offSession()
      offProject()
    }
  }
  function Root({ renderFactorySlot, SessionProvider, renderSlot }) {
    const active = useSyncExternalStore(subscribe, surface)
    useBackgroundTasks(!!active)
    useLayoutEffect(() => {
      if (!active || active === panel) link = null
      else return watchDirectory(active)
    }, [active])
    return active
      ? createPortal(
          h(Page, {
            tools,
            dock: { SessionProvider, renderSlot },
            linked: active !== panel ? active : null,
            renderFactorySlot,
            workspaces,
          }),
          container,
        )
      : null
  }
  return { Target, Frame, Root }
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
  const [opening, setOpening] = useState(false)
  const request = useRef(null)
  const bindings = tools?.shortcuts?.catalog || noShortcuts
  const catalog = useSyncExternalStore(
    bindings.subscribe,
    bindings.getSnapshot,
  )
  useLayoutEffect(() => {
    setOpening(false)
    return () => {
      request.current = null
    }
  }, [project, key])
  useLayoutEffect(() => {
    if (
      linked &&
      (linked.project !== project || (linked.owner && linked.owner !== key))
    )
      tools.exit()
  }, [linked, project, key, tools])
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
      linked ||
      !tools?.shortcuts?.catalog ||
      !tools.shortcuts.config ||
      !project
    )
      return
    return listenSidebar(tools.shortcuts, (kind) => {
      if (
        request.current ||
        !tools.standalone() ||
        !tools.workspace(project) ||
        !tools.tabs.get(kind)
      )
        return false
      open(kind, { shortcut: true })
      return true
    })
  }, [linked, tools, project, key])
  async function open(kind, source) {
    const ticket = {}
    request.current = ticket
    const valid = () => request.current === ticket
    setOpening(true)
    const focus = source?.auto && document.activeElement
    if (!source?.auto) prepare()
    try {
      return await tools.open(project, kind, valid, source)
    } catch {
      if (valid()) {
        tools.exit()
        onError(tr('无法打开 DSH 右栏，请检查当前项目的工作区和对应插件。'))
      }
    } finally {
      if (valid()) {
        if (focus?.isConnected && document.activeElement === document.body)
          focus.focus({ preventScroll: true })
        request.current = null
        setOpening(false)
      }
    }
  }
  if (!tools || !project) return {}
  // A Codex worktree can have its own Timeline session without being
  // a separate workspace registered in the DSH project list.
  const hasWorkspace = !!tools.workspace(project) || !!linked?.owner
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
      ...(linked ? [['exit', tr('返回独立 Codex 面板'), 'close']] : []),
    ].map(([kind, title, glyph]) => {
      const shortcut = shortcutFor(catalog, kind)
      return (
        (kind === 'exit' || (hasWorkspace && tools.tabs.get(kind))) &&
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
              onClick: kind === 'exit' ? tools.exit : () => open(kind),
            },
            icon(glyph, 18),
          ),
          shortcut?.keys,
        )
      )
    }),
  )
  function browser(url) {
    if (
      !hasWorkspace ||
      !tools.tabs.get('browser') ||
      !tools.preferSidebar()
    )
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
      open: (showing, toggle) =>
        open('timeline', {
          sessionId,
          owner: key,
          toggle: () => toggle(!!showing && linked?.id === sessionId),
        }),
      auto(enabled) {
        const first = firstTree.current
        if (!first?.watch || first.key !== key) return
        first.watch = false
        if (
          !enabled ||
          linked ||
          request.current ||
          !tools.standalone() ||
          !matchMedia('(width > 768px)').matches ||
          document.querySelector(ui.modalSelector)
        )
          return
        open('timeline', {
          sessionId,
          owner: key,
          auto: true,
          toggle: () => tools.showTimeline(sessionId),
        })
      },
    }
  function openHandoff(id) {
    if (
      hasWorkspace &&
      tools.canOpenResource &&
      tools.tabs.get('subagentchat') &&
      tools.preferSidebar() &&
      matchMedia('(width > 768px)').matches
    )
      return open('subagentchat', { sessionId: id })
    tools.openSession(id, project)
  }
  return { openSource, toolButtons, browser, timeline, openHandoff, openPlan }
}
