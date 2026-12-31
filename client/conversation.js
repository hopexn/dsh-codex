function readingAnchor(log, prompts) {
  const top = log.getBoundingClientRect().top
  const bubbles = log.querySelectorAll('.cx-ask')
  let lo = 0,
    hi = bubbles.length - 1
  if (hi < 0) return { top: log.scrollTop }
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (bubbles[mid].getBoundingClientRect().top <= top + 24) lo = mid
    else hi = mid - 1
  }
  return {
    top: log.scrollTop,
    turnId: prompts[lo]?.turnId,
    fromEnd: bubbles.length - lo,
    offset: bubbles[lo].getBoundingClientRect().top - top,
  }
}
function alignReading(log, position, prompts) {
  const bubbles = log.querySelectorAll('.cx-ask')
  // A queued turn can finish while another conversation is visible.
  const index = position.turnId
    ? prompts.findIndex((row) => row.turnId === position.turnId)
    : -1
  const bubble =
    bubbles[index >= 0 ? index : bubbles.length - position.fromEnd]
  if (bubble)
    log.scrollTop +=
      bubble.getBoundingClientRect().top -
      log.getBoundingClientRect().top -
      position.offset
  else log.scrollTop = position.top
}
// DSH's virtual rail is private to ChatView. Keep stable user anchors
// for keyboard jumps while mounting heavyweight Markdown near the viewport.
function WindowedReply({ text, children }) {
  const box = useRef(null)
  const [mounted, show] = useState(false)
  const height = useRef(
    Math.max(72, Math.min(1600, Math.ceil(text.length / 52) * 24 + 40)),
  )
  useLayoutEffect(() => {
    const node = box.current
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting && node.matches(':focus-within')) return
        if (node.firstChild) height.current = node.offsetHeight
        show(entry.isIntersecting)
      },
      { root: node.closest('.cx-log'), rootMargin: '800px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!mounted) return
    const node = box.current,
      log = node.closest('.cx-log')
    const delta = node.offsetHeight - height.current
    if (
      log &&
      node.getBoundingClientRect().top < log.getBoundingClientRect().top
    )
      log.scrollTop += delta
    height.current = node.offsetHeight
  }, [mounted])
  return h(
    'div',
    {
      ref: box,
      className: 'cx-window',
      style: {
        display: 'flow-root',
        height: mounted ? 'auto' : height.current,
      },
    },
    mounted && children,
  )
}

// Match rendered text across inline Markdown nodes without changing any
// markup owned by the host (links, syntax highlighting, copy buttons).
function findRanges(root, query) {
  if (!query || !root) return []
  const ranges = []
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    'giu',
  )
  for (const block of root.querySelectorAll(
    '.cx-ask,.cx-reply,.cx-command[open] pre',
  )) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    let text = '',
      node
    const parts = []
    while ((node = walker.nextNode())) {
      if (
        node.parentElement.closest(
          'button,style,svg,[hidden],.cx-reply-actions,.cx-question-actions',
        )
      )
        continue
      if (!node.length) continue
      parts.push({ node, start: text.length })
      text += node.data
    }
    let i = 0
    for (const match of text.matchAll(pattern)) {
      const range = new Range()
      while (parts[i + 1]?.start <= match.index) i++
      range.setStart(parts[i].node, match.index - parts[i].start)
      const end = match.index + match[0].length
      while (parts[i + 1]?.start < end) i++
      range.setEnd(parts[i].node, end - parts[i].start)
      ranges.push(range)
      if (ranges.length >= 5000) return ranges
    }
  }
  return ranges
}
function FindMessages({ log, messages, close }) {
  const [query, setQuery] = useState('')
  const [index, select] = useState(0)
  const [matches, setMatches] = useState([])
  const current = matches.length ? index % matches.length : 0
  const step = (by) =>
    matches.length &&
    select((current + by + matches.length) % matches.length)
  const field = useRef(null)
  useLayoutEffect(() => {
    field.current.querySelector('input')?.focus()
  }, [])
  useLayoutEffect(() => {
    const ranges = findRanges(log.current, query)
    setMatches(ranges)
    if (!CSS.highlights || !window.Highlight) return
    CSS.highlights.set('cx-found', new Highlight(...ranges))
    return () => CSS.highlights.delete('cx-found')
  }, [query, messages])
  useLayoutEffect(() => {
    const match = matches[current],
      el = log.current
    if (!match || !el || !el.contains(match.startContainer)) return
    const rect = match.getBoundingClientRect()
    const top = el.getBoundingClientRect().top
    if (rect.top < top + 12 || rect.bottom > top + el.clientHeight - 12)
      el.scrollTop += rect.top - top - el.clientHeight / 2
    if (CSS.highlights && window.Highlight) {
      CSS.highlights.set('cx-current', new Highlight(match))
      return () => CSS.highlights.delete('cx-current')
    }
    const parent = match.startContainer.parentElement
    parent.classList.add('cx-match')
    return () => parent.classList.remove('cx-match')
  }, [matches, current])
  function button(name, glyph, onClick, disabled = false) {
    return h(
      'button',
      {
        type: 'button',
        title: name,
        'aria-label': name,
        disabled,
        onClick,
      },
      icon(glyph, 16),
    )
  }
  return h(
    'div',
    {
      ref: field,
      className: 'cx-find cx-flex',
      role: 'search',
      onKeyDown: (e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Escape') {
          e.stopPropagation()
          close()
        }
        if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
          e.preventDefault()
          step(e.shiftKey ? -1 : 1)
        }
      },
    },
    h(SearchInput, {
      placeholder: tr('查找已加载消息'),
      'aria-label': tr('查找已加载消息'),
      value: query,
      onChange: (e) => {
        setQuery(e.target.value)
        select(0)
      },
    }),
    h(
      'span',
      { 'aria-live': 'polite' },
      matches.length
        ? current +
            1 +
            ' / ' +
            matches.length +
            (matches.length === 5000 ? '+' : '')
        : '0',
    ),
    button(tr('上一处'), 'up', () => step(-1), !matches.length),
    button(tr('下一处'), 'down', () => step(1), !matches.length),
    button(tr('关闭'), 'close', close),
  )
}

function TurnRail({ turns, log, onScroll, older, olderBusy }) {
  const rail = useRef(null)
  const anchors = useRef([])
  const pinned = useRef(null)
  const [active, setActive] = useState(turns.at(-1).key)
  const [preview, setPreview] = useState(null)
  const previewId = useId()
  const selected = turns.find((turn) => turn.key === preview?.key)
  useLayoutEffect(() => {
    const el = log.current
    const bubbles = el.querySelectorAll('.cx-ask')
    const nodes = turns.map((turn) => bubbles[turn.bubble])
    anchors.current = nodes
    let frame
    function follow() {
      frame = 0
      if (
        pinned.current?.top === el.scrollTop &&
        pinned.current.height === el.scrollHeight &&
        pinned.current.count === turns.length
      )
        return
      pinned.current = null
      let low = 0,
        high = nodes.length - 1
      const line =
        el.getBoundingClientRect().top + Math.min(80, el.clientHeight / 4)
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= 2) low = high
      while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        if (nodes[mid]?.getBoundingClientRect().top <= line) low = mid
        else high = mid - 1
      }
      setActive(turns[low].key)
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(follow)
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(el)
    observer.observe(el.querySelector('.cx-thread'))
    el.addEventListener('scroll', schedule)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('scroll', schedule)
      observer.disconnect()
    }
  }, [turns, log])
  useLayoutEffect(() => {
    const nav = rail.current
    const mark = nav.querySelector('[aria-current]')
    if (!mark || nav.matches(':hover,:focus-within')) return
    const y = mark.offsetTop - nav.scrollTop
    if (y < 0 || y + mark.offsetHeight > nav.clientHeight)
      nav.scrollTop = mark.offsetTop - nav.clientHeight / 2
  }, [active, turns.length])
  function peek(mark, key) {
    const rect = mark.getBoundingClientRect()
    const top =
      rect.top + rect.height / 2 - log.current.getBoundingClientRect().top
    setPreview({ key, top })
  }
  function jump(index) {
    const el = log.current
    const node = anchors.current[index]
    if (!node) return
    el.scrollTop +=
      node.getBoundingClientRect().top - el.getBoundingClientRect().top - 16
    // Several short turns may fit at the end. Keep the chosen mark until
    // the reader scrolls or the transcript changes height.
    pinned.current = {
      top: el.scrollTop,
      height: el.scrollHeight,
      count: turns.length,
    }
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      node.animate?.(
        [
          { boxShadow: '0 0 0 3px var(--accent)' },
          { boxShadow: '0 0 0 3px transparent' },
        ],
        750,
      )
    setActive(turns[index].key)
    setPreview(null)
    onScroll()
  }
  function keys(e) {
    if (e.key === 'Escape') return setPreview(null)
    const button = e.target
    const target = {
      ArrowUp: button.previousElementSibling,
      ArrowDown: button.nextElementSibling,
      Home: rail.current.firstElementChild,
      End: rail.current.lastElementChild,
    }[e.key]
    if (!target) return
    e.preventDefault()
    target.scrollIntoView({ block: 'nearest', container: 'nearest' })
    target.focus({ preventScroll: true })
  }
  return h(
    Fragment,
    null,
    h(
      'nav',
      {
        ref: rail,
        className: 'cx-turn-nav',
        'aria-label': tr('对话时间线'),
        onPointerLeave: () => setPreview(null),
        onBlur: () => setPreview(null),
        onScroll: (e) => {
          const button = e.currentTarget.querySelector(
            'button:focus-visible',
          )
          if (!preview || !button || !button.matches('[aria-describedby]'))
            setPreview(null)
          else peek(button, preview.key)
        },
        onKeyDown: keys,
      },
      older &&
        h(
          'button',
          {
            className: 'cx-previous',
            type: 'button',
            disabled: olderBusy,
            'aria-label': tr('加载更早轮次'),
            title: tr('加载更早轮次'),
            onClick: older,
          },
          icon('history', 15),
        ),
      turns.map((turn, index) =>
        h('button', {
          type: 'button',
          key: turn.key,
          tabIndex: active === turn.key ? 0 : -1,
          'aria-label':
            tr('跳转到第 ') +
            (index + 1) +
            tr(' 轮 · ') +
            turnPreview(turn.prompt, 50),
          'aria-current': active === turn.key ? 'true' : undefined,
          'aria-describedby': selected === turn ? previewId : undefined,
          onPointerEnter: (e) => peek(e.currentTarget, turn.key),
          onFocus: (e) => peek(e.currentTarget, turn.key),
          onClick: () => jump(index),
        }),
      ),
    ),
    selected &&
      h(
        'div',
        {
          className: 'cx-turn-preview',
          role: 'tooltip',
          id: previewId,
          style: {
            top:
              'clamp(min(70px,50%), ' +
              preview.top +
              'px, max(50%,100% - 70px))',
          },
        },
        h(
          'strong',
          { className: 'cx-crop' },
          turnPreview(selected.prompt, 50),
        ),
        selected.answer &&
          h('span', null, turnPreview(selected.answer, 120, true)),
      ),
  )
}

function ConversationLog({
  log,
  onScroll,
  messages,
  sessionId,
  older,
  olderBusy,
  children,
}) {
  const turns = useMemo(() => conversationTurns(messages), [messages])
  return h(
    'div',
    { className: 'cx-reading' },
    h('div', { className: 'cx-log', ref: log, onScroll }, children),
    turns.length >= 2 &&
      h(TurnRail, {
        key: sessionId,
        turns,
        log,
        onScroll,
        older,
        olderBusy,
      }),
  )
}

// A completed CLI plan item is distinct from a progress checklist,
// a streamed delta, or a clarification in an ordinary Codex reply.
function finalPlan(session, messages) {
  if (session?.status !== 'done' || session.requests?.length) return
  const last = messages.findLast(
    (m) => m.kind === '你' || m.kind === 'Codex',
  )
  if (last?.kind === 'Codex' && last.plan && last.text?.trim()) return last
}

function handoffClosed(row) {
  return [
    'delivered',
    'passed',
    'stopped',
    'failed',
    'blocked',
    'closed',
  ].includes(row?.status)
}

// Reviews can run on a temporary fork. Anchor to the delegated plan first,
// and never append an off-page receipt to an unrelated turn.
function handoffAnchors(messages) {
  const plans = new Map()
  const reports = new Map()
  const reviews = new Map()
  for (const m of messages) {
    if (m.kind === 'Codex' && m.plan) plans.set(m.turnId, m)
    if (m.kind === 'DSH') reports.set(m.handoffId, m)
    if (m.kind === 'Codex' && !m.commentary) reviews.set(m.turnId, m)
  }
  return ({ turnId, reviewTurnId }) =>
    turnId &&
    (plans.get(turnId) ||
      reports.get(turnId) ||
      (reviewTurnId && reviews.get(reviewTurnId)))
}

function HistoryPictures({ session, message, active, select, attach }) {
  const refs = message.imageRefs
  const [state, set] = useState(null)
  const [zoom, lightbox] = useState(false)
  const { id, project } = session
  const turnId = message.turnId
  const itemId = refs[0].itemId
  const open = !!active && active.itemId === itemId && active.turnId === turnId
  const index = open ? refs[active.position]?.index : undefined
  useEffect(() => {
    set(null)
    lightbox(false)
    if (index == null) return
    const ctrl = new AbortController()
    request(
      id,
      { action: 'historyImage', id, project, turnId, itemId, index },
      ctrl.signal,
    )
      .then(({ url }) => {
        if (!ctrl.signal.aborted) set({ index, url })
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) set({ index, error: tr(e.message) })
      })
    return () => ctrl.abort()
  }, [id, project, turnId, itemId, index])
  const url = open && state?.index === index && state?.url
  function reuse() {
    const mime = url.slice(5, url.indexOf(';'))
    const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) =>
      c.charCodeAt(0),
    )
    if (
      attach([new File([bytes], 'image.' + mime.split('/')[1], { type: mime })])
    )
      select(null)
  }
  return h(
    'div',
    { className: 'cx-history-images' },
    h(
      'div',
      { className: 'cx-flex' },
      icon('attach', 14),
      compactButton(
        {
          'aria-expanded': open,
          onClick: () => select(open ? null : { turnId, itemId, position: 0 }),
        },
        open
          ? tr('收起图片')
          : message.kind === '图片'
            ? tr('查看生成的图片')
            : tr('查看 {n} 张历史图片', { n: refs.length }),
      ),
      open &&
        refs.length > 1 &&
        h(
          Fragment,
          null,
          compactButton(
            {
              disabled: !active.position,
              onClick: () =>
                select({ ...active, position: active.position - 1 }),
            },
            tr('上一张'),
          ),
          h(
            'span',
            { role: 'status' },
            active.position + 1 + ' / ' + refs.length,
          ),
          compactButton(
            {
              disabled: active.position + 1 === refs.length,
              onClick: () =>
                select({ ...active, position: active.position + 1 }),
            },
            tr('下一张'),
          ),
        ),
    ),
    open &&
      (!state || state.index !== index
        ? h('small', { role: 'status' }, tr('正在加载…'))
        : state.error
          ? h('small', { role: 'alert' }, state.error)
          : url &&
            h(
              Fragment,
              null,
              h(
                'button',
                {
                  type: 'button',
                  disabled: !ui.ImageLightbox,
                  onClick: () => lightbox(true),
                  'aria-label': tr('放大历史图片'),
                },
                h('img', {
                  src: url,
                  alt: tr('历史图片'),
                  width: 320,
                  height: 200,
                }),
              ),
              attach && compactButton({ onClick: reuse }, tr('添加到当前草稿')),
              zoom &&
                ui.ImageLightbox &&
                h(ui.ImageLightbox, {
                  src: url,
                  alt: tr('历史图片'),
                  labels: { dialog: tr('图片预览'), close: tr('关闭图片预览') },
                  onClose: () => lightbox(false),
                }),
            )),
  )
}

function Transcript({
  finding,
  questions,
  showQuestion,
  hit,
  onResize,
  implement,
  handoff,
  integration,
  archivedExecution,
  execution,
  messages,
  session,
  review,
  info,
  onEdit,
  onFork,
  preview,
  openFile,
  insertExport,
  attachImage,
}) {
  const [picture, selectPicture] = useState(null)
  const rows = useMemo(() => transcriptRows(messages), [messages])
  // Before turn/started arrives, the newest prompt already separates the
  // live turn from earlier tool groups. A steer stays in its original turn.
  const promptIndex = rows.findLastIndex(
    (row) => row.kind === '你' && !row.steer,
  )
  const liveTurn = session.diagnostic?.turnId || rows[promptIndex]?.turnId
  const lastUser = messages.findLast((msg) => msg.kind === '你')
  const lastReply = messages.findLast((msg) => msg.kind === 'Codex')
  const proposal = implement && finalPlan(session, messages)
  const closed = handoffClosed(session.handoff)
  const hasHandoff = !!session.handoff
  const anchorFor = useMemo(
    () => hasHandoff && handoffAnchors(messages),
    [messages, hasHandoff],
  )
  const receipt = execution && closed && anchorFor(session.handoff)
  const archived = new Map()
  if (archivedExecution && anchorFor && session.handoffCards?.length) {
    // More than one independent run can belong to the same plan.
    for (const card of session.handoffCards) {
      const anchor = anchorFor(card)
      if (!anchor) continue
      if (!archived.has(anchor)) archived.set(anchor, [])
      archived.get(anchor).push(archivedExecution(card))
    }
  }
  const turns = new Map()
  let currentTurn
  for (const msg of messages) {
    // While streaming, the user message owns the turn id. Restored
    // replies have their own id. Offer one branch action per turn.
    if (msg.kind === '你') currentTurn = msg.turnId
    const turnId = msg.turnId || currentTurn
    if (
      onFork &&
      turnId &&
      (msg.kind === '你' || (msg.kind === 'Codex' && !msg.commentary))
    )
      turns.set(turnId, msg)
  }
  const forks = new Map([...turns].map(([id, msg]) => [msg, id]))
  function render(message, i) {
    const { kind, text, key } = message
    const images =
      !!message.imageRefs?.length &&
      !!session.threadId &&
      !!message.turnId &&
      h(HistoryPictures, {
        key: key || i,
        session,
        message,
        active: picture,
        select: selectPicture,
        attach: attachImage,
      })
    if (kind === '图片' && images) return images
    if (kind === '差异' && ui.Button)
      return h(
        'span',
        { key, 'data-cx-ui': '' },
        h(
          ui.Button,
          {
            variant: 'ghost',
            size: 'sm',
            icon: icon('files', 15),
            onClick: () => review(key),
          },
          tr('查看本轮差异'),
        ),
      )
    if (kind === '差异')
      return h(
        'button',
        {
          className: 'cx-review',
          key,
          type: 'button',
          onClick: () => review(key),
        },
        icon('files', 16),
        tr('查看本轮差异'),
        icon('right', 14),
      )

    const matched = hit?.itemId && key?.endsWith('-' + hit.itemId)
    const forkId = forks.get(message)
    const fork =
      forkId &&
      h(
        'button',
        {
          type: 'button',
          className: 'cx-fork-turn',
          'aria-label': tr('从此轮创建会话分支'),
          title: tr('从此轮创建会话分支'),
          onClick: () => onFork(forkId),
        },
        icon('branch', 15),
      )
    if (kind === 'DSH')
      return h(
        'div',
        { key: key || i },
        h('strong', null, 'DSH'),
        h(Reply, { text, preview, matched }),
        archived.get(message),
        message === receipt && execution,
      )
    if (kind === '你') {
      if (message.verification && !matched)
        return h(
          'details',
          { key: key || i, className: 'cx-verification' },
          h(
            'summary',
            null,
            tr(
              message.temporaryReview
                ? '原会话被占用，使用临时分支只读验收 · 查看指令和 DSH 报告'
                : 'Codex 只读验收 · 查看指令和 DSH 报告',
            ),
          ),
          h('div', null, text),
        )
      const editable =
        onEdit &&
        message === lastUser &&
        message.turnId &&
        !message.imageCount &&
        text &&
        !text.startsWith('…（前文已截断）')
      return h(
        ui.UserMessageBubble || 'div',
        {
          className:
            'cx-ask' +
            (ui.UserMessageBubble ? ' cx-host-bubble' : '') +
            (matched ? ' cx-match' : ''),
          key: i,
        },
        images ||
          (!!message.imageCount &&
            h(
              'div',
              { className: 'cx-flex cx-image-count' },
              icon('attach', 14),
              message.imageCount + tr(' 张图片'),
            )),
        message.imageCount && text === '图片' ? null : text,
        (editable || fork) &&
          h(
            'div',
            { className: 'cx-flex cx-question-actions' },
            fork,
            editable &&
              h(
                'button',
                {
                  type: 'button',
                  className: 'cx-edit-last',
                  onClick: () => onEdit(message),
                },
                icon('pencil', 13),
                tr('编辑重发'),
              ),
          ),
      )
    }
    if (kind === 'Codex') {
      const content = h(message.files?.length ? FileReply : Reply, {
        text,
        preview,
        ...(message.files?.length && {
          files: message.files,
          session,
          openFile,
          insertExport,
        }),
        fork,
        metrics: message.turnUsage && h(TurnUsage, { turn: message.turnUsage }),
        matched,
        streaming: activeStatus(session) && message === lastReply,
      })
      const reply = h(
        Fragment,
        { key: key || i },
        message.compactPlan && !matched
          ? h(
              'details',
              { className: 'cx-brief' },
              h(
                'summary',
                null,
                tr('查看执行计划'),
                ' · ',
                text
                  .trim()
                  .split('\n')[0]
                  .replace(/^#+\s*/, '')
                  .slice(0, 64),
              ),
              content,
            )
          : content,
        implement &&
          message === proposal &&
          (!execution ||
            session.handoff?.turnId !== message.turnId ||
            ['stopped', 'failed'].includes(session.handoff?.status)) &&
          h(
            'button',
            {
              className: 'cx-review',
              type: 'button',
              onClick: implement,
            },
            icon('check', 15),
            tr('按计划执行'),
          ),
        message === proposal && handoff,
        archived.get(message),
        message === receipt && execution,
      )
      return messages.length > 60 &&
        !finding &&
        message !== lastReply &&
        !message.commentary &&
        !hit &&
        window.IntersectionObserver
        ? h(WindowedReply, { key: key || i, text }, reply)
        : reply
    }
    if (kind === '答复' && message.record)
      return h(
        'button',
        {
          type: 'button',
          key: message.record.id,
          className: 'cx-question-link',
          onClick: () => showQuestion(message.record),
        },
        icon('chat', 15),
        tr('查看回答'),
        h(
          'span',
          { className: 'cx-crop' },
          message.record.review
            .map((row, i) => {
              const q = message.record.questions[i]
              const values = row.selected.map(optionTitle)
              if (row.custom) values.push(row.custom)
              return (
                (q.header || q.question) +
                ' · ' +
                (values.join('、') || tr('已跳过'))
              )
            })
            .join('　'),
        ),
        icon('right', 14),
      )
    if (['答复', '审批', '计划'].includes(kind))
      return h(
        'div',
        { key: key || i, className: 'cx-activity' },
        icon(
          {
            答复: 'chat',
            审批: 'shield',
            计划: 'bulb',
          }[kind],
          15,
        ),
        h('span', null, tr(kind)),
        h('span', null, text),
      )
    return h(
      'div',
      {
        key: i,
        className: kind === '提示' ? 'cx-notice' : 'cx-notice cx-error',
      },
      tr(kind) + ' · ' + (kind === '提示' ? tr(text) : text),
    )
  }
  return h(
    'div',
    { className: 'cx-thread' },
    !hit &&
      session.older &&
      !session.nextCursor &&
      h('div', { className: 'cx-empty' }, tr('仅显示最近的会话内容')),
    rows.map((row, i) => {
      if (!row.calls) return render(row, i)
      const first = row.calls[0].message
      return h(ToolGroup, {
        key: 'tools-' + (first.key || first.commandId || i),
        group: row,
        active:
          !hit &&
          session.status === 'running' &&
          (row.turnId && liveTurn ? row.turnId === liveTurn : i > promptIndex),
        hit,
        render,
        onResize,
      })
    }),
    !hit &&
      questions.map((request) =>
        h(
          'button',
          {
            type: 'button',
            key: request.id,
            className: 'cx-question-link',
            onClick: () => showQuestion(request),
          },
          icon('chat', 15),
          tr('回答问题'),
          h(
            'span',
            { className: 'cx-crop' },
            request.questions[0].question,
          ),
          icon('right', 14),
        ),
      ),
    !closed && execution,
    (!proposal || proposal.turnId !== session.parallelTurn) && integration,
    !hit &&
      !(
        execution &&
        (!closed || receipt === lastReply) &&
        session.status === 'done'
      ) &&
      h(
        'div',
        {
          className: 'cx-flex cx-result ' + statusClass(session.status),
          role: 'status',
        },
        session.status === 'done'
          ? icon('check', 15)
          : h('i', { className: 'cx-dot' }),
        h(
          'span',
          null,
          session.requests?.some((r) => r.kind === 'question')
            ? tr('待回答')
            : session.status === 'running' && lastUser?.direct
              ? tr('正在准备 DSH 执行计划…')
              : tr(statuses[session.status]),
        ),
        Number.isFinite(info.used) &&
          h(
            'span',
            { className: 'cx-usage cx-crop', title: info.title },
            tr('上下文 ') + info.count,
          ),
      ),
  )
}
function statusClass(status) {
  if (status === 'running' || status === 'stopping') return 'cx-running'
  if (status === 'failed') return 'cx-error'
  return ''
}
function timeLabel(timestamp) {
  if (!timestamp) return ''
  const when = new Date(timestamp)
  return when.toDateString() === new Date().toDateString()
    ? when.toTimeString().slice(0, 5)
    : when.toLocaleDateString(language(), {
        month: 'short',
        day: 'numeric',
      })
}
