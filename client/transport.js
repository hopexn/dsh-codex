async function request(id, body, signal, poll = false, previous) {
  const known =
    previous &&
    previous.id === id &&
    previous.epoch &&
    (previous.frame || previous.list.find((row) => row.id === id))
  const version = known
    ? '&' +
      new URLSearchParams({
        epoch: previous.epoch,
        revision: known.revision,
      })
    : ''
  const response = await fetch(
    'api/codex?id=' +
      encodeURIComponent(id) +
      (body ? '' : poll ? '&archives=poll' + version : '&archives=sync'),
    body
      ? {
          signal,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { signal },
  )
  if (!response.ok)
    throw Error(
      (await response.json().catch(() => null))?.error ||
        tr('未连接到 Codex 插件，请检查 DSH 服务'),
    )
  if (body?.action === 'replyFile' && body.operation === 'download') {
    if (!response.headers.get('content-disposition')?.startsWith('attachment;'))
      throw Error(tr('下载失败，请重试。'))
    return response.blob()
  }
  const result = await response.json()
  if (['import', 'archive', 'unarchive', 'delete'].includes(body?.action))
    for (const changed of historyChanges) changed(body.project)
  if (result.unchanged && known) result.messages = previous.messages
  return result
}
function useSessionTransport({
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
  epoch,
}) {
  const streaming = useRef(null)
  // The DSH conversation can start a task while this panel is idle.
  // Refresh the list as it opens, without waiting for the idle poll.
  useEffect(() => {
    if (['tasks', 'history', 'group'].includes(menu?.key))
      refreshSnapshot((n) => n + 1)
  }, [menu?.key])
  useEffect(() => {
    if (pending) return
    const control = new AbortController()
    let timer,
      previous,
      closed = false
    function wake() {
      if (!document.hidden && timer) {
        clearTimeout(timer)
        poll()
      }
    }
    async function poll() {
      timer = null
      if (locked.current) return
      const token = ++ticket.current
      let delay = 6000
      try {
        const cache = streaming.current
        const result = await request(
          view.id,
          undefined,
          control.signal,
          !!previous,
          previous &&
            cache?.id === view.id &&
            previous.epoch === cache.epoch &&
            cache.frame.revision >=
              (previous.list.find((s) => s.id === view.id)?.revision || 0)
            ? cache
            : previous,
        )
        if (token !== ticket.current || closed) return
        if (previous && result.epoch !== previous.epoch) setLive(null)
        previous = result
        setData(result)
        setError('')
        if (view.id && !result.list.some((s) => s.id === view.id)) {
          move(view.project)
          setFeedback(tr('会话已不在当前列表中。已归档的会话可在设置中管理。'))
          return
        }
        if (!view.project) {
          const latest =
            openedProjects(result, recent)[0] ||
            (result.projects.length === 1 && result.projects[0])
          // The user may have opened settings while the first snapshot was
          // still in flight. Selecting a default project is not navigation.
          if (latest) move(latest, '', { initialize: true })
        }
        if (result.busy) delay = streaming.current ? 5000 : 900
        if (
          result.list.some(
            (row) =>
              row.parentId === view.id &&
              row.relation === 'parallel' &&
              [
                'starting',
                'running',
                'stopping',
                'reviewing',
                'waiting',
              ].includes(row.handoffStatus),
          ) ||
          ['starting', 'running', 'stopping', 'reviewing'].includes(
            result.list.find((s) => s.id === view.id)?.handoff?.status,
          )
        )
          delay = 900
      } catch (e) {
        if (!closed && token === ticket.current) setError(e.message)
      }
      if (!closed && token === ticket.current)
        timer = setTimeout(
          poll,
          document.hidden ? Math.max(delay, 15000) : delay,
        )
    }
    document.addEventListener('visibilitychange', wake)
    poll()
    return () => {
      document.removeEventListener('visibilitychange', wake)
      control.abort()
      closed = true
      clearTimeout(timer)
    }
  }, [view, pending, repair])

  // One SSE subscription for the visible task. Each subscription starts
  // with the complete transcript; reconnects never assume a prior frame.
  useEffect(() => {
    if (!busy || pending || typeof EventSource === 'undefined') return
    const source = new EventSource(
      'api/codex/stream?id=' + encodeURIComponent(view.id),
    )
    let rows = []
    const disconnect = () => {
      source.close()
      streaming.current = null
    }
    source.onmessage = (e) => {
      try {
        const frame = JSON.parse(e.data)
        if (frame.from > rows.length) throw Error('lost frame')
        rows = rows.slice(0, frame.from).concat(frame.messages)
        streaming.current = { id: view.id, epoch, frame, messages: rows }
        setLive({ ...frame, id: view.id, messages: rows })
        if (!['running', 'stopping'].includes(frame.status)) {
          disconnect()
          refreshSnapshot((n) => n + 1)
        }
      } catch {
        disconnect()
        refreshSnapshot((n) => n + 1)
      }
    }
    source.onerror = () => {
      disconnect()
      refreshSnapshot((n) => n + 1)
    }
    return disconnect
  }, [view, busy, pending, epoch])
}
