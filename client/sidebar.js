// The shell's rightbar hides all views while a global panel is active.
// Mount its session seat instead. DSH authorizes child dispatch per declaring
// entry, so give the seat and its tab/guide slots a separate namespace.
const sidebarSlot = 'codex.rightbar.session'
function registerSidebar(slots) {
  if (!slots.entriesOfSlot || !slots.subscribe) return () => {}
  const alias = (key) => 'codex.' + key
  function mirror(name) {
    const live = new Map()
    function sync() {
      const entries = slots.entriesOfSlot(name)
      for (const [entry, dispose] of live) {
        if (!entries.includes(entry)) {
          dispose()
          live.delete(entry)
        }
      }
      for (const entry of entries) {
        if (live.has(entry)) continue
        const { children, component, inject, store, locale, select } = entry
        const root = alias(name) === sidebarSlot
        if (
          root &&
          (!store || !inject || !children?.['sidebar.right.pane.tab'])
        )
          continue
        const keys = Object.keys(children || {})
        const release = slots.register(
          {
            ...entry.options,
            name: alias(name),
            inject,
            store,
            locale,
            select,
            children:
              children &&
              Object.fromEntries(
                keys.map((key) => [alias(key), children[key]]),
              ),
          },
          !children
            ? component
            : (props) => {
                const forward = (render) =>
                  render && ((key, ...args) => render(alias(key), ...args))
                return h(root ? EmbeddedSidebar : component, {
                  ...props,
                  ...(root && { Seat: component }),
                  renderSlot: forward(props.renderSlot),
                  renderSlotChain: forward(props.renderSlotChain),
                })
              },
        )
        const nested = keys.map(mirror)
        live.set(entry, () => {
          nested.forEach((dispose) => dispose())
          release()
        })
      }
    }
    const stop = slots.subscribe(name, sync)
    sync()
    return () => {
      stop()
      live.forEach((dispose) => dispose())
    }
  }
  return mirror('rightbar.session')
}

// The SessionProvider already holds this entire seat, including hidden tabs.
const retainSidebarTab = () => () => {}
function EmbeddedSidebar({ Seat, link, bar, container, report, ...props }) {
  const { sessionId, actions, useStore } = props
  const layout = useStore((state) => state.bySession[sessionId]?.layout)
  // DSH owns the grid, resize handle and user's preferred width. Measure
  // the space it leaves beside our own main panel, including on Desktop.
  const [size, resize] = useState({ viewport: window.innerWidth, width: 0 })
  useLayoutEffect(() => {
    const update = () => {
      const viewport = window.innerWidth
      const width = Math.round(
        viewport - container.getBoundingClientRect().right,
      )
      resize((last) => {
        const next = width > 1 ? width : last.width
        return last.width === next && last.viewport === viewport
          ? last
          : { viewport, width: next }
      })
    }
    const observer = new ResizeObserver(update)
    observer.observe(container)
    window.addEventListener('resize', update)
    update()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [container])
  useLayoutEffect(() => {
    if (!layout) return
    link.shown = layout.expanded || layout.floats.length > 0
    link.toggle = () => actions.toggleExpanded(sessionId)
    link.collapse = layout.floats.length
      ? null
      : () => actions.setExpanded(sessionId, false)
    link.focus = (id) => {
      actions.focusTab(sessionId, id)
      if (!layout.expanded) actions.setExpanded(sessionId, true)
    }
    link.ready(true)
  }, [link, layout, actions, sessionId])
  const narrow = size.viewport < 768
  const fullscreen = narrow || layout?.mode === 'fullscreen'
  return h(
    'div',
    { 'data-cx-sidebar': '' },
    h(Seat, {
      ...props,
      width: size.width || 360,
      viewportWidth: size.viewport,
      canShow: true,
      active: true,
      syncPresentation: report,
      retainTab: retainSidebarTab,
      openTab: (kind, options) => bar.openTabIn(sessionId, kind, options),
      splitPane: (pane) => actions.splitPane(sessionId, pane),
      toggleFullscreen: () =>
        actions.setFullscreen(sessionId, !fullscreen, narrow),
    }),
  )
}
