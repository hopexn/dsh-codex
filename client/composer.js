const interactionCss = `
.dscx .cx-reply a:not(:where([data-cx-ui] *)) { color:var(--accent); text-decoration:underline; text-underline-offset:3px }
.dscx .cx-reply a svg:not(:where([data-cx-ui] *)) { display:inline-block; vertical-align:-1px; margin-left:2px }
.dscx .cx-reply-table { max-width:100%; overflow:auto; margin:12px 0; border:1px solid var(--line); border-radius:10px }
.dscx .cx-reply-table table { width:100%; border-spacing:0; color:inherit; font:inherit }
.dscx .cx-reply-table :is(th,td) { padding:7px 10px; min-width:6em; vertical-align:top }
.dscx .cx-reply-table th { font-weight:550; background:var(--soft) }
.dscx .cx-reply-table td { border-top:1px solid var(--line) }
.dscx .cx-image-count { color:var(--sub); margin-bottom:4px; gap:5px }
.dscx .cx-ask .cx-edit-last { display:flex; margin:6px -5px -4px auto; padding:4px 6px; color:var(--sub); gap:4px; font-size:.95em }
.dscx .cx-activity { display:grid; grid-template-columns:auto auto minmax(0,1fr); gap:7px; align-items:start; margin:8px 1px; color:var(--sub) }
.dscx .cx-activity svg { color:var(--muted); align-self:start; margin-top:max(0px,calc(.8em - 7.5px)) }
.dscx .cx-activity span:last-child { white-space:pre-wrap }
.dscx .cx-box { position:relative }
.dscx .cx-drop-target { display:flex; gap:7px; justify-content:center; align-items:center; position:absolute; inset:4px; z-index:1; pointer-events:none; color:var(--accent); background:color-mix(in srgb,var(--card) 95%,var(--accent)); border:1px dashed var(--accent); border-radius:19px; font-size:1.1em }
.dscx .cx-attachments { padding:5px 5px 10px; gap:10px; overflow-x:auto }
.dscx .cx-attachments > div { flex:none; width:clamp(48px,18cqi,68px); aspect-ratio:1; display:grid; place-items:center; position:relative; border-radius:11px; background:var(--soft); font-size:min(1em,11px) }
.dscx .cx-attachments img { display:block; width:100%; height:100%; position:absolute; inset:0; object-fit:contain; border-radius:inherit; border:1px solid var(--line) }
.dscx .cx-attachments button { padding:3px; position:absolute; right:-4px; top:-4px; border-radius:50%; background:var(--card); border:1px solid var(--line); box-shadow:0 1px 3px #0002 }
.dscx .cx-attachments button:enabled:hover { color:var(--red); background:var(--card) }
.dscx .cx-interactions { max-height:min(40cqh,420px); overflow:auto; overscroll-behavior:contain; margin:0 0 8px; border:1px solid var(--line); border-radius:16px; background:var(--card); overflow-wrap:anywhere; scrollbar-width:thin }
.dscx .cx-interactions:not(.cx-steps) > * + * { border-top:1px solid var(--line) }
.dscx .cx-interactions button:disabled { opacity:.55 }
.dscx .cx-request { padding:12px 14px }
.dscx .cx-request-title { color:var(--accent); font-weight:550; font-size:1.08em }
.dscx .cx-request pre:not(:where([data-cx-ui] *)) { margin:9px 0; padding:9px 11px; white-space:pre-wrap; border-radius:8px; background:var(--soft); max-height:18cqh; direction:ltr; unicode-bidi:plaintext }
.dscx .cx-host-questions { --dsh-composer-side-clearance:0px; --dsh-chat-content-width:100% }
.dscx .cx-host-questions [data-question-key] > section { max-height:min(60cqh,520px) }
.dscx .cx-host-questions[data-choices-only] :is([role=radiogroup],[role=group]) > :has(textarea) { display:none }
.dscx button.cx-question-link { display:flex; width:100%; margin:10px 0; padding:8px 10px; color:var(--accent); font-size:var(--dsh-content-font-size-secondary,13px); background:var(--soft); gap:8px }
.dscx .cx-question-link span { flex:1; color:var(--sub) }
.dscx .cx-box.cx-occupied { display:flex; align-items:center; justify-content:space-between; border:0; padding:0; box-shadow:none; background:none; margin:3px 2px 0 }
.dscx .cx-occupied .cx-prompt,.dscx .cx-occupied .cx-controls > :not(.cx-stop),.dscx .cx-occupied .cx-controls:not(:has(.cx-stop)) { display:none }
.dscx .cx-occupied .cx-controls { margin:0 0 0 auto }
.dscx .cx-occupied .cx-composer-top { flex:1; margin:0 }
.dscx .cx-questions { --qa-height:min(60cqh,520px); margin-bottom:8px }
.dscx .cx-request.cx-questions { display:flex; flex-direction:column; padding:0; max-height:calc(var(--qa-height) - 2px); container:cxquestion / inline-size }
.dscx .cx-questions-head { padding:8px 13px 4px 18px; color:var(--accent); font-weight:550; flex:none }
.dscx .cx-questions-head .cx-crop { flex:1 }
.dscx .cx-question-count { font-weight:500; font-variant-numeric:tabular-nums; color:var(--sub) }
.dscx .cx-questions button.cx-collapse { width:26px; height:26px; padding:0; color:var(--sub); border-radius:50% }
.dscx .cx-questions .cx-collapse[aria-expanded=false] svg { transform:rotate(180deg) }
.dscx .cx-question { font-size:var(--dsh-content-font-size,14px); padding:0 10px 8px; overflow:auto; scrollbar-width:thin; overscroll-behavior:contain; min-height:0 }
.dscx .cx-question-title { font-weight:550; line-height:1.55; white-space:pre-wrap; margin:2px 8px 9px }
.dscx .cx-question :is([role=radiogroup],[role=group]) { display:grid; gap:3px }
.dscx .cx-question button.cx-answer { display:flex; align-items:flex-start; justify-content:flex-start; width:100%; height:auto; padding:8px 9px; gap:10px; text-align:left; border-radius:var(--dsw-radius-lg,11px); color:var(--ink); font:inherit; line-height:1.5; white-space:pre-wrap }
.dscx .cx-question button.cx-answer[aria-checked=true] { background:var(--blue-bg); color:var(--accent); box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 26%,transparent) }
.dscx .cx-question button.cx-answer:focus-visible { outline:2px solid var(--accent); outline-offset:-2px }
.dscx .cx-answer-index { flex:none; display:grid; place-items:center; width:1.55em; height:1.55em; margin-top:2px; border-radius:6px; box-shadow:inset 0 0 0 1px var(--line); color:var(--sub); font-size:.92em; font-variant-numeric:tabular-nums }
.dscx [aria-checked=true] .cx-answer-index { background:var(--dsw-alias-state-business-primary,#3569dc); color:white; box-shadow:none }
.dscx .cx-answer-text { min-width:0; overflow-wrap:anywhere }
.dscx .cx-answer-line { display:flex; align-items:center; flex-wrap:wrap; gap:3px 8px; font-weight:520 }
.dscx .cx-answer-text small { display:block; color:var(--sub); line-height:1.5; font-size:1em; margin-top:2px }
.dscx .cx-recommended { padding:1px 7px; font-size:11px; border-radius:9px; background:var(--blue-bg); color:var(--accent) }
.dscx .cx-answer-field { padding:0; min-width:0; border:none; margin:6px 0 0; display:flex; gap:4px; align-items:center }
.dscx .cx-answer-field > textarea { width:100%; flex:1; min-width:0; border:1px solid var(--line); background:var(--soft); resize:none }
.dscx .cx-answer-field textarea { padding:7px 10px; border-radius:var(--row-radius); font-size:var(--dsh-content-font-size,14px); line-height:1.55 }
.dscx .cx-answer-field textarea:focus { border-color:var(--accent) }
.dscx .cx-question-footer { flex:none; padding:9px 14px; border-top:1px solid var(--line); flex-wrap:wrap }
.dscx .cx-question-footer .cx-decisions { margin:0 0 0 auto }
.dscx .cx-question-footer > button { padding:5px 7px; color:var(--sub) }
@container cxquestion (max-width:440px) {
  .dscx .cx-question-footer { padding:8px; gap:4px }
  .dscx .cx-question-footer button { padding-inline:7px }
  .dscx .cx-question { padding-inline:6px }
  .dscx .cx-questions-head { padding-inline:14px 8px }
  .dscx .cx-question button.cx-answer { gap:7px; padding:7px }
}
.dscx .cx-decisions { justify-content:flex-end; margin-top:10px; flex-wrap:wrap }
.dscx .cx-decisions > button { padding:6px 12px; border:1px solid var(--line) }
.dscx .cx-decisions > button:last-child { color:white; background:#3166c6; border-color:transparent }
.dscx .cx-decisions > button:last-child:enabled:hover { background:#2355b3 }
.dscx .cx-steps { color:var(--sub); padding:3px }
.dscx .cx-steps summary { list-style:none; cursor:pointer; padding:7px 10px; border-radius:11px; white-space:nowrap; font-variant-numeric:tabular-nums }
.dscx .cx-steps summary span { color:var(--ink); flex:1 }
.dscx .cx-steps[open] summary svg:last-child { transform:rotate(180deg) }
.dscx .cx-steps > :is(div,p) { padding:3px 10px; margin:0; white-space:pre-wrap }
.dscx .cx-steps > :last-child:not(.cx-plan-meter) { padding-bottom:8px }
.dscx .cx-steps i.cx-dot { margin:0 4px; border:1px solid var(--muted); background:none }
.dscx .cx-steps [data-state=completed] svg { color:var(--green) }
.dscx .cx-steps [data-state=inProgress] { color:var(--accent) }
.dscx .cx-steps [data-state=inProgress] i { background:currentColor; border-color:currentColor }
.dscx .cx-plan-meter { display:flex; height:4px; margin:0 10px 6px; overflow:hidden; border-radius:4px; background:var(--line) }
.dscx .cx-plan-meter i { background:var(--green) }
.dscx .cx-plan-meter i+i { background:var(--accent) }
.dscx .timeline-dock { --dsh-composer-side-clearance:0px; --dsh-composer-dock-inset:3px; --dsh-composer-card-max-width:100%; margin-bottom:8px }
.dscx .cx-queue { padding:8px 12px; color:var(--sub); font-variant-numeric:tabular-nums }
.dscx .cx-queue .cx-crop { flex:1; color:var(--ink) }
.dscx .cx-queue button { padding:5px; flex:none }
.dscx .cx-queue button:enabled:hover { color:var(--accent) }
.dscx .cx-queue-row { gap:4px; min-height:28px }
.dscx .cx-queue-row > span:first-child { width:2ch; color:var(--muted) }
.dscx .cx-queue-row button:last-child:hover:enabled { color:var(--red) }
.dscx .cx-queue-head { justify-content:space-between; font-weight:520; margin-bottom:3px }
.dscx .cx-queue-head button,.dscx .cx-queue-edit button:last-child { color:var(--accent) }
.dscx .cx-queue-edit { margin-top:6px }
.dscx .cx-queue-edit textarea { resize:vertical; width:100%; color:var(--ink); padding:7px 10px; background:var(--soft); border-radius:9px; font-size:max(1em,13px); border:1px solid var(--line) }
.dscx .cx-queue-edit textarea:focus { border-color:var(--accent) }
.dscx .cx-queue-edit .cx-flex { justify-content:flex-end }
.dscx .cx-origin { font-size:.9em; color:var(--accent); margin-right:8px }
.dscx .cx-delegated-only { flex:none; padding:4px 8px; gap:4px; color:var(--sub); background:var(--soft) }
.dscx .cx-delegated-only[aria-pressed=true] { color:var(--accent); background:var(--blue-bg) }
.dscx .cx-delegation { width:var(--content); margin:0 auto; padding:0 0 5px; border-bottom:1px solid var(--line); color:var(--sub); gap:6px; white-space:nowrap }
.dscx .cx-delegation > svg { color:var(--accent) }
.dscx .cx-delegation .cx-copy { flex:none; color:var(--sub) }
.dscx .cx-delegation code { font:1em var(--mono) }
.dscx .cx-group-title { display:flex; align-items:center; gap:8px; color:var(--ink); padding:4px 9px; min-height:32px; width:100%; justify-content:flex-start; border-radius:var(--row-radius) }
.dscx .cx-group-title time,.dscx .cx-search-hit time { margin-left:auto; font-weight:400; color:var(--muted) }
.dscx .cx-task-group + .cx-task-group,.dscx .cx-project-group + .cx-project-group { margin-top:6px }
.dscx .cx-task-group .cx-group-title { color:var(--muted); font-size:.93em; font-weight:500; min-height:26px }
.dscx button.cx-group-title[aria-expanded] { background:none }
.dscx .cx-group-title > svg { color:var(--muted) }
.dscx .cx-project-group:has([aria-current=true]) .cx-group-title > svg:first-child { color:var(--dsw-alias-state-business-primary,var(--accent)) }
.dscx .cx-group-title[aria-expanded=true] > svg:nth-child(2),
.dscx .cx-group-title[aria-expanded=false] > svg:first-child { display:none }
.dscx .cx-session-row { gap:1px; padding-right:4px; border-radius:var(--row-radius) }
.dscx :is(.cx-session-row,.cx-task-group) .cx-option {
  flex:1; gap:8px; padding:5px 9px; min-height:32px; border-radius:var(--row-radius); color:var(--ink); outline-offset:-2px
}
.dscx .cx-project-group .cx-option { padding-left:24px }
.dscx :is(.cx-session-row,.cx-task-group) .cx-option>svg { width:16px; height:16px; color:var(--muted) }
.dscx :is(.cx-session-row,.cx-task-group) .cx-option>span:first-of-type { display:flex; align-items:center; gap:8px }
.dscx :is(.cx-session-row,.cx-task-group) .cx-option small { flex:none; margin:0 0 0 auto; font-size:.92em; max-width:40% }
.dscx :is(.cx-session-row,.cx-task-group) time,.dscx .cx-group-title time { display:flex; align-items:center; gap:6px; font-size:.92em; font-variant-numeric:tabular-nums }
.dscx .cx-session-row time .cx-dot { margin:0 }
.dscx button.cx-group-title:enabled:hover,.dscx .cx-session-row:is(:hover,:focus-within,:has([aria-current=true],.cx-session-actions)),
.dscx .cx-task-group button.cx-option:is(:hover,[aria-current=true]) { background:var(--row-hover) }
.dscx .cx-session-row button.cx-option:is(:hover,[aria-current=true]) { background:none }
.dscx .cx-session-row:has(.cx-session-actions) :is(.cx-flag[aria-pressed],.cx-option small,.cx-option time,.cx-option>svg) { display:none }
@media (hover:hover) {
  .dscx .cx-group-title[aria-expanded=true]:is(:hover,:focus-visible)>svg:first-child,
  .dscx .cx-session-row:not(:hover,:focus-within,:has(.cx-session-actions)) .cx-flag,
  .dscx .cx-session-row:is(:hover,:focus-within) time { display:none }
  .dscx .cx-group-title[aria-expanded=true]:is(:hover,:focus-visible)>svg:nth-child(2) { display:block }
}
@media (hover:none) {
  .dscx .cx-session-row time { display:none }
  .dscx .cx-session-row .cx-flag { min-width:32px; min-height:36px }
}
.dscx .cx-session-actions { flex:none; gap:2px }
.dscx .cx-session-actions button { padding:7px 10px; font-size:max(12px,1em) }
.dscx .cx-session-actions .cx-danger { color:var(--red) }
.dscx .cx-session-actions .cx-danger:hover { color:var(--red); background:color-mix(in srgb,var(--red) 9%,transparent) }
.dscx .cx-flag:disabled { opacity:.4 }
.dscx .cx-archive-hint { color:var(--sub); margin:12px 6px; white-space:normal }
.dscx .cx-archived { gap:12px; padding:12px 6px }
.dscx .cx-archived + .cx-archived { border-top:1px solid var(--line) }
.dscx .cx-archived>svg { color:var(--muted) }
.dscx .cx-archived>div { min-width:0; flex:1 }
.dscx .cx-archived button { flex:none }
.dscx .cx-session-row .cx-flag { width:26px; height:28px; flex:none; color:var(--muted) }
.dscx .cx-session-row .cx-flag[aria-pressed=true],.dscx .cx-unread { color:var(--accent) }
.dscx .cx-unread { margin-right:7px; vertical-align:middle }
.dscx .cx-tasks { position:relative }
.dscx .cx-tasks .cx-dot { position:absolute; top:3px; right:3px; color:var(--accent); box-shadow:0 0 0 2px var(--base) }
.dscx .cx-tasks.cx-waiting .cx-dot { color:var(--amber) }
.dscx .cx-scope { color:var(--sub); padding:2px 7px 6px; gap:4px }
.dscx .cx-scope button,.dscx .cx-located button { padding:5px 9px; flex:none }
.dscx .cx-scope button[aria-pressed=true] { background:var(--blue-bg); color:var(--accent) }
.dscx .cx-scope span { margin-left:6px; color:var(--muted) }
.dscx .cx-snippet { display:block; color:var(--sub); margin-top:4px; white-space:pre-wrap; overflow-wrap:anywhere; line-height:1.6 }
.dscx mark { color:var(--ink); background:color-mix(in srgb,var(--amber) 25%,transparent); border-radius:3px }
.dscx .cx-located { width:var(--content); margin:0 auto 6px; padding:5px 6px 9px; border-bottom:1px solid var(--line); color:var(--accent) }
.dscx .cx-located .cx-flex { justify-content:space-between }
.dscx .cx-located .cx-crop { color:var(--muted) }
.dscx .cx-located .cx-snippet { padding-inline:9px; max-height:10cqh; overflow:auto }
.dscx .cx-match { outline:2px solid color-mix(in srgb,var(--amber) 45%,transparent); outline-offset:4px; scroll-margin-block:12px }
.dscx .cx-main:not(.cx-start) .cx-input:has(.cx-comments,.cx-interactions,.cx-questions,.cx-host-questions) { max-height:70cqh; overflow:auto; scrollbar-width:thin }

@container cx (max-width:460px) {
  .dscx .cx-tabs button { padding-inline:2px; font-size:min(1em,3.25cqw) }
  .dscx .cx-queue-row { gap:1px }
  .dscx .cx-queue-row button { padding:6px 5px }
}
@container cx (max-height:550px) {
  .dscx .cx-interactions { max-height:28cqh }
  .dscx .cx-main:not(.cx-start) .cx-input:has(.cx-interactions,.cx-attachments) { max-height:calc(100cqh - 70px); overflow:auto }
}
`
const imageTypes = ['image/png', 'image/jpeg', 'image/webp']
const imageBudget = 5 * 1024 * 1024

// Images stay in memory for this Page only. Include pending reads in the
// per-draft and aggregate budgets, even when the user changes projects.
function useAttachments(viewKey, disabled, setError) {
  const picker = useRef(null)
  const nextId = useRef(0)
  const [entries, setEntries] = useState([])
  const [dragging, setDragging] = useState(false)
  const [lightbox, setLightbox] = useState(null)
  useEffect(() => {
    setDragging(false)
    setLightbox(null)
  }, [viewKey])
  const image = entries.find(
    (item) => item.key === viewKey && item.id === lightbox,
  )
  const selected = entries.filter((item) => item.key === viewKey)
  const loading = selected.some((item) => !item.src)
  const bytes = (items) => items.reduce((sum, item) => sum + item.size, 0)
  const remove = (item) =>
    setEntries((old) => old.filter((entry) => entry !== item))

  function add(files) {
    if (disabled || !files.length) return
    if (files.some((file) => !file.size || !imageTypes.includes(file.type)))
      return setError(tr('请选择 PNG、JPEG 或 WebP 图片。'))
    if (
      files.length + selected.length > 4 ||
      bytes(files) + bytes(selected) > imageBudget
    )
      return setError(tr('每条消息最多添加 4 张图片，合计不超过 5 MiB。'))
    if (bytes(files) + bytes(entries) > 4 * imageBudget)
      return setError(
        tr('草稿图片合计不能超过 20 MiB，请先发送或移除其他会话中的图片。'),
      )
    const items = files.map(({ size, name }) => ({
      id: ++nextId.current,
      key: viewKey,
      size,
      name,
    }))
    setEntries((old) => [...old, ...items])
    files.forEach((file, i) => {
      const reader = new FileReader()
      // Identity, not the current view, determines where each result goes.
      // A removed item can never be reinserted when a read finishes late.
      reader.onloadend = () => {
        setEntries((old) =>
          old.map((item) =>
            item === items[i]
              ? { ...item, src: reader.result, failed: !!reader.error }
              : item,
          ),
        )
      }
      reader.readAsDataURL(file)
    })
    return true
  }

  function fileDrag(event) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
    if (!disabled && !dragging)
      setDragging(event.currentTarget.getBoundingClientRect())
  }
  const dropProps = {
    onDragEnter: fileDrag,
    onDragOver: fileDrag,
    onDragLeave(event) {
      if (!event.currentTarget.contains(event.relatedTarget))
        setDragging(false)
    },
    onDrop(event) {
      setDragging(false)
      if (!event.dataTransfer.files.length) return
      event.preventDefault()
      add(Array.from(event.dataTransfer.files))
    },
    onPaste(event) {
      if (!event.clipboardData.files.length) return
      event.preventDefault()
      add(Array.from(event.clipboardData.files))
    },
  }
  // DSH's DropZone normally consumes the drop without passing on
  // files. Leave the event with this form so the same validation and
  // limits apply to picker, drop and paste.
  const element = h(
    Fragment,
    null,
    h('input', {
      type: 'file',
      hidden: true,
      ref: picker,
      disabled,
      accept: imageTypes.join(','),
      multiple: true,
      onChange(event) {
        add(Array.from(event.target.files))
        event.target.value = ''
      },
    }),
    image &&
      ui.ImageLightbox &&
      h(ui.ImageLightbox, {
        src: image.src,
        alt: image.name || tr('附件图片'),
        labels: { dialog: tr('图片预览'), close: tr('关闭图片预览') },
        onClose: () => setLightbox(null),
      }),
    dragging &&
      !disabled &&
      ui.DropZone &&
      require('react-dom').createPortal(
        h(
          'div',
          { className: 'cx-host-drop' },
          h(
            'style',
            null,
            '.cx-host-drop [data-drop-zone],.cx-host-drop [data-drop-zone] * { pointer-events:none }',
          ),
          h(ui.DropZone, {
            rect: dragging,
            icon: icon('attach'),
            label: tr('松开以添加图片'),
            raised: true,
            onDrop: () => setDragging(false),
          }),
        ),
        document.body,
      ),
    dragging &&
      !disabled &&
      !ui.DropZone &&
      h(
        'div',
        { className: 'cx-drop-target' },
        icon('attach'),
        tr('松开以添加图片'),
      ),
    !!selected.length &&
      h(
        'div',
        {
          className: 'cx-flex cx-attachments',
          'aria-label': tr('待发送的图片'),
        },
        selected.map((item, i) =>
          h(
            'div',
            { key: item.id, title: item.name },
            item.src
              ? h('img', {
                  src: item.src,
                  ...(ui.ImageLightbox && {
                    role: 'button',
                    tabIndex: 0,
                    style: { cursor: 'zoom-in' },
                    'aria-label': tr('预览第 {n} 张图片', { n: i + 1 }),
                    onClick: () => setLightbox(item.id),
                    onKeyDown: (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setLightbox(item.id)
                      }
                    },
                  }),
                  alt: item.name || tr('图片 ') + (i + 1),
                  draggable: false,
                  onError: () => {
                    remove(item)
                    setError(tr('图片预览失败，请确认文件格式。'))
                  },
                })
              : item.failed
                ? h(
                    'span',
                    { className: 'cx-error', role: 'alert' },
                    tr('读取失败'),
                  )
                : h('span', { role: 'status' }, tr('读取中')),
            h(
              'button',
              {
                type: 'button',
                disabled,
                title: tr('移除图片'),
                'aria-label': tr('移除第 {n} 张图片', { n: i + 1 }),
                onClick: () => remove(item),
              },
              icon('close', 14),
            ),
          ),
        ),
      ),
  )
  return {
    add,
    images: selected.map((item) => item.src).filter(Boolean),
    loading,
    discard: (id) =>
      setEntries((old) => old.filter((item) => item.key !== id)),
    clear: () =>
      setEntries((old) => old.filter((item) => !selected.includes(item))),
    transfer: (key) =>
      setEntries((old) =>
        old.map((item) =>
          selected.includes(item) ? { ...item, key } : item,
        ),
      ),
    open: () => picker.current?.click(),
    dropProps,
    element,
  }
}
