const diffCss = `
.dscx .cx-reply button.cx-source-ref {
  display:inline; font:inherit; text-align:inherit; color:var(--accent); padding:0; border-radius:3px;
  text-decoration:underline; text-decoration-color:color-mix(in srgb,var(--accent) 50%,transparent);
  text-underline-offset:3px; overflow-wrap:anywhere; white-space:normal
}
.dscx .cx-reply-actions { margin:-3px 0 0 -5px; gap:3px }
.dscx .cx-reply-actions .cx-copy,.dscx .cx-fork-turn { margin:0; padding:6px; color:var(--muted) }
.dscx .cx-question-actions { font-size:.9em; margin:6px -5px -4px 0; justify-content:flex-end; gap:3px }
.dscx .cx-ask .cx-question-actions .cx-edit-last { margin:0 }
.dscx .cx-workspace > .cx-main { min-width:0 }
.dscx .cx-diff {
  display:flex; flex-direction:column; flex:0 0 min(46%,880px); min-width:0;
  background:var(--base); border-left:1px solid var(--line)
}
.dscx .cx-diff-top { padding:13px 16px; border-bottom:1px solid var(--line); max-height:75%; overflow:auto }
.dscx .cx-diff-top strong { font-size:1.1em; font-weight:550 }
.dscx .cx-diff-top button { padding:6px; color:var(--sub); flex:none }
.dscx .cx-diff-meta { color:var(--muted); gap:12px; margin-top:5px; flex-wrap:wrap }
.dscx .cx-diff-top button.cx-patch-action { margin-left:auto; color:var(--accent); padding:4px 7px; gap:4px }
.dscx .cx-patch-notice { margin-top:8px; color:var(--sub); overflow-wrap:anywhere; line-height:1.65 }
.dscx .cx-patch-notice[role=alert],.dscx .cx-diff-top button.cx-confirm-patch { color:var(--red) }
.dscx .cx-patch-confirm { padding:10px 12px; background:var(--soft); border-radius:12px }
.dscx .cx-patch-confirm ul { padding-left:1.5em; margin:5px 0; font:1em/1.65 var(--mono); overflow:auto; max-height:min(7em,15cqh) }
.dscx .cx-patch-confirm .cx-button-row { gap:6px; justify-content:flex-end }
.dscx .cx-patch-confirm button { padding:5px 9px; font-weight:500 }
.dscx .cx-diff-stats { display:inline-flex; flex:none; gap:7px; font:1em/1.45 var(--mono) }
.dscx .cx-diff-stats span:first-child { color:var(--green) }
.dscx .cx-diff-stats span:last-child { color:var(--red) }
.dscx .cx-review-filter,.dscx .cx-file-review { gap:10px; justify-content:space-between; flex-wrap:wrap; font-size:.92em; color:var(--sub); padding:6px 13px }
.dscx .cx-review-filter { padding:8px 0 0 }
.dscx .cx-review-filter :is(.cx-host-input,input:not([type=checkbox])) { flex:1; min-width:85px }
.dscx .cx-patches { flex:1; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin }
.dscx .cx-patch { border-bottom:1px solid var(--line) }
.dscx button.cx-patch-title {
  display:flex; position:sticky; top:0; z-index:1; width:100%; text-align:left;
  background:var(--card); justify-content:flex-start; border-radius:0; padding:12px 14px; gap:8px
}
.dscx button.cx-patch-title:enabled:hover, .dscx button.cx-patch-title[aria-expanded=true] { background:color-mix(in srgb,var(--ink) 4%,var(--base)) }
.dscx button.cx-patch-title:focus-visible, .dscx .cx-patch-lines:focus-visible { outline:2px solid var(--accent); outline-offset:-2px }
.dscx .cx-patch-path { flex:1; overflow-wrap:anywhere; white-space:pre-wrap; font:1em/1.55 var(--mono) }
.dscx .cx-patch-lines { overflow-x:auto; scrollbar-width:thin; user-select:text; font:var(--dsw-font-markdown-code-block,1em/1.8 var(--mono)); tab-size:4 }
.dscx .cx-patch-code { width:max-content; min-width:100%; white-space:pre; padding-bottom:6px }
.dscx .cx-patch-hunk { color:var(--muted); padding:4px 14px; background:var(--blue-bg); margin:4px 0 }
.dscx .cx-patch-hunk:first-child { margin-top:0 }
.dscx .cx-patch-code .add { background:color-mix(in srgb,var(--green) 11%,transparent); --mark:var(--green) }
.dscx .cx-patch-code .del { background:color-mix(in srgb,var(--red) 10%,transparent); --mark:var(--red) }
.dscx .cx-patch-num { display:inline-block; color:var(--muted); user-select:none; text-align:right; width:var(--digits); padding-right:1ch }
.dscx button.cx-patch-num { padding:0 1ch 0 0; border-radius:3px; font:inherit; color:var(--sub); vertical-align:baseline }
.dscx button.cx-patch-num:is(:hover,:focus-visible) { color:var(--accent); text-decoration:underline; background:var(--blue-bg) }
.dscx .cx-patch-sign { display:inline-block; color:var(--mark,var(--muted)); user-select:none; width:2.5ch; text-align:center; margin-right:.7ch }
.dscx button.cx-patch-more { width:100%; padding:10px; color:var(--accent) }
.dscx button.cx-comment-line { position:sticky; left:0; width:1.8em; height:1.65em; border-radius:5px; color:var(--muted); vertical-align:middle; user-select:none }
.dscx .cx-patch-code [data-comment=saved] { box-shadow:inset 2px 0 var(--accent) }
.dscx .cx-patch-code [data-comment=selected] { box-shadow:inset 3px 0 var(--accent); background:color-mix(in srgb,var(--accent) 16%,transparent) }
.dscx .cx-comment-line:disabled { opacity:.25 }
.dscx [data-comment] .cx-comment-line, .dscx .cx-comment-line:enabled:hover { color:var(--accent); background:var(--card) }
@media (hover:hover) {
  .dscx .cx-patch-code > div:not([data-comment],:hover) .cx-comment-line:not(:focus-visible) svg { opacity:.3 }
}
.dscx .cx-comments { margin-bottom:7px; border:1px solid var(--line); border-radius:14px; background:var(--card); overflow:hidden }
.dscx .cx-comments button,.dscx .cx-comment-editor button,.dscx .cx-diff-meta button.cx-comment-view { padding:4px 8px; color:var(--accent); flex:none }
.dscx .cx-comments button:disabled,.dscx .cx-comment-editor button:disabled { opacity:.5 }
.dscx .cx-comments-head { padding:3px 6px; justify-content:space-between }
.dscx .cx-comments-body { max-height:min(25cqh,260px); overflow:auto; overscroll-behavior:contain; scrollbar-width:thin }
.dscx .cx-comment-entry,.dscx .cx-comment-editor { border-top:1px solid var(--line); padding:8px 12px; overflow-wrap:anywhere }
.dscx .cx-comment-entry .cx-flex { gap:3px }
.dscx .cx-comment-location { color:var(--sub); font:1em/1.55 var(--mono); flex:1 }
.dscx .cx-comment-entry pre { margin:5px 0; padding:5px 8px; background:var(--soft); border-radius:7px; font:var(--dsw-font-markdown-code-block-small,1em/1.55 var(--mono)); white-space:pre-wrap }
.dscx .cx-comment-entry > div:last-child { white-space:pre-wrap }
.dscx .cx-comment-editor { max-height:45%; overflow:auto; background:var(--card) }
.dscx .cx-comment-editor textarea { display:block; width:100%; margin:6px 0; border:1px solid var(--line); border-radius:9px; padding:6px 9px; font-size:max(13px,1em); resize:vertical }
.dscx .cx-comment-editor textarea:focus { border-color:var(--accent) }
.dscx .cx-comment-editor .cx-flex { flex-wrap:wrap; justify-content:flex-end; gap:5px; color:var(--muted) }
.dscx .cx-comment-editor .cx-flex span { margin-right:auto }
.dscx .cx-comment-editor .cx-button-row { gap:5px }
.dscx .cx-comment-editor button:last-child { background:var(--blue-bg) }
@container cx (max-width:850px) {
  .dscx .cx-workspace:has(> .cx-diff) > .cx-main { visibility:hidden }
  .dscx .cx-diff { position:absolute; inset:0; z-index:2; border:none }
}
`
const { useMemo: useDiffMemo } = require('react')

// Git quotes paths containing special characters and may escape UTF-8 bytes.
function diffPath(text) {
  const raw = text.split('\t')[0]
  if (!raw.startsWith('"')) return raw.replace(/^[ab]\//, '')
  try {
    return JSON.parse(
      raw.replace(/(?:\\[0-7]{3})+/g, (octets) =>
        decodeURIComponent(
          octets.replace(
            /\\([0-7]{3})/g,
            (_, n) => '%' + parseInt(n, 8).toString(16).padStart(2, '0'),
          ),
        ),
      ),
    ).replace(/^[ab]\//, '')
  } catch {
    return raw
  }
}

function splitDiff(diff) {
  const files = []
  const lines = diff.replace(/\r\n/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  let file, oldNo, newNo, oldEnd, newEnd, hunk
  function begin(title) {
    file = { title, rows: [], added: 0, removed: 0, digits: 2 }
    files.push(file)
    oldNo = newNo = oldEnd = newEnd = 0
  }
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]
    if (text.startsWith('diff --git ')) {
      const dest = text.match(/ ("b\/.*"|b\/.*)$/)
      begin(dest ? diffPath(dest[1]) : text.slice(11))
      continue
    }
    // An actual removed/added code line may itself start with "-- "/"++ ".
    const inHunk = oldNo < oldEnd || newNo < newEnd
    if (
      !inHunk &&
      text.startsWith('--- ') &&
      lines[i + 1]?.startsWith('+++ ')
    ) {
      const from = diffPath(text.slice(4)),
        to = diffPath(lines[++i].slice(4))
      if (!file || file.header || file.hunks) begin('')
      file.title = to === '/dev/null' ? from : to
      file.header = true
      continue
    }
    if (!file) begin(tr('变更内容'))
    const range = text.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/)
    if (range) {
      hunk = i
      oldNo = Number(range[1])
      oldEnd = oldNo + Number(range[2] ?? 1)
      newNo = Number(range[3])
      newEnd = newNo + Number(range[4] ?? 1)
      file.digits = Math.max(
        file.digits,
        String(oldEnd).length,
        String(newEnd).length,
      )
      file.hunks = true
    }
    if (!range && inHunk && /^[ +-]/.test(text)) {
      const sign = text[0]
      if (sign === '+') file.added++
      if (sign === '-') file.removed++
      file.rows.push({
        hunk,
        sign,
        old: sign === '+' ? '' : oldNo++,
        next: sign === '-' ? '' : newNo++,
        text: text.slice(1),
      })
    } else if (/^index [0-9a-f]+\.\.[0-9a-f]+/.test(text)) file.indexLine = text
    else file.rows.push({ text })
  }
  return files
}
// DSH renders local before/after snippets. Keep the unified rows as
// the source of truth for line numbers, source links and comments.
function compactHunks(file) {
  if (!file.hunks || file.rows.length > 300) return null
  const diffs = []
  let hunk,
    oldLeft = 0,
    newLeft = 0,
    size = 0
  for (const row of file.rows) {
    size += row.text.length
    if (size > 24000) return null
    if (!row.sign) {
      const range = row.text.match(
        /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/,
      )
      if (!range || oldLeft || newLeft) return null
      oldLeft = Number(range[1] ?? 1)
      newLeft = Number(range[2] ?? 1)
      hunk = { path: file.title, oldText: '', newText: '' }
      diffs.push(hunk)
    } else {
      if (!hunk) return null
      if (row.sign !== '+') {
        hunk.oldText += row.text + '\n'
        oldLeft--
      }
      if (row.sign !== '-') {
        hunk.newText += row.text + '\n'
        newLeft--
      }
    }
  }
  return oldLeft || newLeft || !diffs.length ? null : diffs
}
// Keep a bounded snapshot. The working tree and the streamed turn can
// both change before the user finishes reviewing the remaining files.
function diffSelection(file, a, b) {
  const start = Math.min(a, b)
  const end = Math.max(a, b)
  const { rows } = file
  if (!rows[start]?.sign || rows[start].hunk !== rows[end]?.hunk) return
  const lines = rows.slice(start, end + 1).filter((row) => row.sign)
  const side = (key, name) => {
    const from = lines.find((row) => row[key])?.[key]
    const to = lines.findLast((row) => row[key])?.[key]
    return from ? name + from + (to === from ? '' : '–' + to) : ''
  }
  const range = [
    lines.some((row) => row.sign === '-') && side('old', tr('旧 ')),
    side('next', tr('新 ')),
  ]
    .filter(Boolean)
    .join(' → ')
  const code = lines.map((row) => row.sign + row.text).join('\n')
  const truncated = code.length > 1600
  const excerpt = truncated
    ? code.slice(0, 1000) + tr('\n…（中间已省略）…\n') + code.slice(-500)
    : code
  return { path: file.title, start, end, range, excerpt, truncated }
}
function sameSelection(file, comment) {
  if (!file || file.title !== comment.path) return false
  const current = diffSelection(file, comment.start, comment.end)
  return (
    !!current &&
    current.range === comment.range &&
    current.excerpt === comment.excerpt
  )
}
function commentLocation({ path, range, sourceKey, turnId }) {
  const source =
    sourceKey === 'workspace'
      ? tr('工作区')
      : tr('轮次 ') + (turnId || sourceKey).slice(-8)
  const label = /[\x00-\x1f]/.test(path) ? JSON.stringify(path) : path
  return label + ' · ' + range + ' · ' + source
}
function commentPrompt(comments) {
  return (
    tr('代码审查批注（行号和片段以批注时的差异为准）\n\n') +
    comments
      .map((comment, i) =>
        [
          i + 1 + '. ' + commentLocation(comment),
          ...comment.excerpt.split('\n').map((line) => '    ' + line),
          tr('批注：') + comment.text,
        ].join('\n'),
      )
      .join('\n\n')
  )
}
function CommentEditor({ comment, save, cancel, hint, disabled }) {
  const [text, setText] = useState(comment.text || '')
  const submit = () => {
    if (!disabled && text.trim()) save(text.trim())
  }
  return h(
    'div',
    {
      className: 'cx-comment-editor',
      onKeyDown: (e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          cancel()
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          e.stopPropagation()
          submit()
        }
      },
    },
    h(
      'div',
      { className: 'cx-comment-location' },
      commentLocation(comment),
    ),
    h('textarea', {
      'aria-label': tr('批注内容'),
      placeholder: tr('写下问题或修改建议…'),
      autoFocus: true,
      rows: 2,
      value: text,
      maxLength: promptLimit,
      onChange: (e) => setText(e.target.value),
    }),
    h(
      'div',
      { className: 'cx-flex' },
      h('span', null, hint, comment.truncated && tr(' 片段已截短')),
      h(
        'div',
        { className: 'cx-button-row' },
        h('button', { type: 'button', onClick: cancel }, tr('取消')),
        h(
          'button',
          {
            type: 'button',
            disabled: disabled || !text.trim(),
            onClick: submit,
            title: tr('保存批注 (⌘ / Ctrl + Enter)'),
          },
          tr('保存批注'),
        ),
      ),
    ),
  )
}
function DiffComments({ comments, onComments, onInsert, disabled }) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  if (!comments?.length) return null
  return h(
    'section',
    { className: 'cx-comments', 'aria-label': tr('待加入草稿的批注') },
    h(
      'div',
      { className: 'cx-flex cx-comments-head' },
      h(
        'button',
        {
          type: 'button',
          'aria-expanded': open,
          onClick: () => setOpen(!open),
        },
        icon(open ? 'chevron' : 'right', 14),
        comments.length +
          tr(' 条批注 · ') +
          new Set(comments.map((item) => item.path)).size +
          tr(' 个文件'),
      ),
      h(
        'button',
        {
          type: 'button',
          disabled: disabled || editing != null,
          onClick: () => onInsert(commentPrompt(comments)),
        },
        icon('insert', 14),
        tr('加入草稿'),
      ),
    ),
    h(
      'div',
      { className: 'cx-comments-body', hidden: !open },
      comments.map((item) =>
        editing === item.id
          ? h(CommentEditor, {
              key: item.id,
              comment: item,
              disabled,
              cancel: () => setEditing(null),
              save: (text) => {
                onComments(
                  comments.map((c) =>
                    c.id === item.id ? { ...c, text } : c,
                  ),
                )
                setEditing(null)
              },
            })
          : h(
              'div',
              { className: 'cx-comment-entry', key: item.id },
              h(
                'div',
                { className: 'cx-flex' },
                h(
                  'span',
                  { className: 'cx-comment-location' },
                  commentLocation(item),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    disabled: disabled || editing != null,
                    onClick: () => setEditing(item.id),
                    'aria-label': tr('编辑批注'),
                    title: tr('编辑批注'),
                  },
                  icon('pencil', 14),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    disabled,
                    onClick: () =>
                      onComments(comments.filter((c) => c.id !== item.id)),
                    'aria-label': tr('删除批注'),
                    title: tr('删除批注'),
                  },
                  icon('close', 14),
                ),
              ),
              ui.QuotePreview
                ? atom(ui.QuotePreview, { text: item.excerpt })
                : h('pre', null, item.excerpt),
              h('div', null, item.text),
            ),
      ),
    ),
  )
}
function diffStats(added, removed) {
  return h(
    'span',
    {
      className: 'cx-diff-stats',
      'aria-label':
        tr('新增 ') + added + tr(' 行，删除 ') + removed + tr(' 行'),
    },
    h('span', null, '+' + added),
    h('span', null, '−' + removed),
  )
}
function DiffFile({
  actions,
  choice,
  note,
  embedded,
  file,
  expanded,
  preview,
  undone,
  comments,
  selection,
  selectLine,
  blocked,
}) {
  const [open, setOpen] = useState(expanded)
  const [limit, setLimit] = useState(300)
  const [compact, setCompact] = useState(!preview && !selectLine)
  const hunks = useMemo(
    () =>
      open &&
      ui.DiffBlock &&
      !comments.length &&
      !selection &&
      !blocked &&
      compactHunks(file),
    [open, comments.length, selection, blocked, file],
  )
  const id = useId()
  function lineComment(row, i, active, saved) {
    const disabled = blocked || (selection && selection.hunk !== row.hunk)
    const label = disabled
      ? tr('请先保存或取消当前批注')
      : (selection ? tr('选至此行') : tr('添加批注')) +
        ' · ' +
        file.title +
        (row.next ? tr(' 新 ') + row.next : tr(' 旧 ') + row.old)
    return h(
      'button',
      {
        type: 'button',
        className: 'cx-comment-line',
        title: saved ? label + tr('\n已有批注：') + saved.text : label,
        'aria-label': label,
        'aria-pressed': !!active,
        disabled: !!disabled,
        onMouseDown: (e) => {
          if (e.shiftKey) e.preventDefault()
        },
        onClick: () => selectLine(i),
      },
      icon(active ? 'check' : saved ? 'chat' : 'plus', 13),
    )
  }
  function lineNumber(line, current) {
    if (!preview || !line || !current)
      return h('span', { className: 'cx-patch-num' }, line)
    const title = tr('预览 {file} 第 {line} 行', { file: file.title, line })
    return h(
      'button',
      {
        className: 'cx-patch-num',
        type: 'button',
        title,
        'aria-label': title,
        onClick: () => preview(file.title, line),
      },
      line,
    )
  }
  function patchRow(row, i) {
    if (!row.sign)
      return h('div', { key: i, className: 'cx-patch-hunk' }, row.text)
    const active = selection && i >= selection.start && i <= selection.end
    const saved = comments.find((c) => i >= c.start && i <= c.end)
    return h(
      'div',
      {
        key: i,
        'data-comment': active ? 'selected' : saved ? 'saved' : undefined,
        className: row.sign === '+' ? 'add' : row.sign === '-' ? 'del' : '',
      },
      selectLine && lineComment(row, i, active, saved),
      lineNumber(row.old, undone),
      lineNumber(row.next, !undone),
      h('span', { className: 'cx-patch-sign' }, row.sign),
      row.text,
    )
  }
  const toggle =
    !embedded &&
    h(
      'button',
      {
        className: 'cx-patch-title',
        type: 'button',
        onClick: () => setOpen(!open),
        'aria-expanded': open,
        'aria-controls': id,
        'aria-label': choice ? file.title + tr(' 的差异') : undefined,
      },
      icon(open ? 'chevron' : 'right', 15),
      !choice &&
        h('span', { className: 'cx-patch-path', translate: 'no' }, file.title),
      diffStats(file.added, file.removed),
    )
  return h(
    'section',
    { className: 'cx-patch' },
    choice ? h('div', { className: 'cx-choice-row' }, choice, toggle) : toggle,
    note && h('small', { className: 'cx-choice-note' }, note),
    h(
      'div',
      { id, hidden: !open },
      actions,
      hunks &&
        h(
          'button',
          {
            type: 'button',
            className: 'cx-output-mode',
            onClick: () => setCompact(!compact),
          },
          compact ? tr('逐行查看') : tr('紧凑预览'),
        ),
      compact && hunks
        ? atom(ui.DiffBlock, { diffs: hunks, labels: blockLabels() })
        : open &&
            h(
              'div',
              {
                tabIndex: 0,
                role: 'region',
                'aria-label': file.title + tr(' 的差异'),
                className: 'cx-patch-lines',
              },
              h(
                'div',
                {
                  className: 'cx-patch-code',
                  style: { '--digits': file.digits + 2 + 'ch' },
                },
                file.rows.slice(0, limit).map(patchRow),
                !file.rows.length &&
                  h(
                    'div',
                    { className: 'cx-empty' },
                    tr('没有可展示的文本差异'),
                  ),
              ),
            ),
      open &&
        file.rows.length > limit &&
        h(
          'button',
          {
            type: 'button',
            className: 'cx-patch-more',
            onClick: () => setLimit((n) => n + 300),
          },
          tr('继续展开 · 剩余 ') + (file.rows.length - limit) + tr(' 行'),
        ),
    ),
  )
}
const reviewStorage = 'dsh.codex.reviewed.v1'
const reviewedFiles = new Set()
function storedReviews() {
  try {
    const list = JSON.parse(localStorage.getItem(reviewStorage) || '[]')
    if (Array.isArray(list))
      return new Set(
        list
          .slice(-800)
          .filter(
            (key) => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key),
          ),
      )
  } catch {}
  return new Set()
}

// Do not persist paths, hunks or project identifiers. Ignore offsets into
// other files in the same patch, since those may change independently.
async function reviewIdentity(scope, file) {
  const text = JSON.stringify([
    scope,
    file.title,
    file.indexLine,
    file.rows.map(({ sign, text }) => [sign, text]),
  ])
  try {
    const bytes = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(text),
    )
    return Array.from(new Uint8Array(bytes), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
  } catch {
    // An insecure origin can lack WebCrypto. Keep this fallback in memory.
    return text
  }
}
function useReviewProgress(scope, files) {
  const [state, set] = useState(null)
  useEffect(() => {
    let closed = false
    Promise.all(files.map((file) => reviewIdentity(scope, file))).then(
      (keys) => {
        if (closed) return
        const stored = storedReviews()
        const checked = new Set(
          files
            .filter(
              (file, i) => stored.has(keys[i]) || reviewedFiles.has(keys[i]),
            )
            .map((file) => file.title),
        )
        set({ scope, files, keys, checked })
      },
    )
    return () => {
      closed = true
    }
  }, [scope, files])
  if (state?.scope !== scope || state.files !== files) return [new Set(), null]
  function mark(path, value) {
    const key = state.keys[files.findIndex((file) => file.title === path)]
    const checked = new Set(state.checked)
    if (value) checked.add(path)
    else checked.delete(path)
    set({ ...state, checked })
    reviewedFiles.delete(key)
    if (/^[a-f0-9]{64}$/.test(key)) {
      try {
        const stored = storedReviews()
        stored.delete(key)
        if (value) stored.add(key)
        localStorage.setItem(
          reviewStorage,
          JSON.stringify([...stored].slice(-800)),
        )
        return
      } catch {}
    }
    if (value) reviewedFiles.add(key)
    if (reviewedFiles.size > 30)
      reviewedFiles.delete(reviewedFiles.values().next().value)
  }
  return [state.checked, mark]
}
function DiffPanel({
  undoneFiles,
  diff,
  close,
  title = tr('本轮变更'),
  preview,
  undone,
  applyPatch,
  sourceKey,
  reviewScope,
  crossReview,
  turnId,
  comments = [],
  onComments,
}) {
  const files = useDiffMemo(() => splitDiff(diff || ''), [diff])
  const [selection, setSelection] = useState(null)
  const visible = useDiffMemo(
    () =>
      comments.filter(
        (c) =>
          (c.turnId && turnId
            ? c.turnId === turnId
            : c.sourceKey === sourceKey) &&
          sameSelection(files[c.fileIndex], c),
      ),
    [comments, files, sourceKey, turnId],
  )
  const stale =
    selection && !sameSelection(files[selection.fileIndex], selection)
  function selectLine(fileIndex, i) {
    const file = files[fileIndex]
    const anchor = selection?.anchor ?? i
    const location = diffSelection(file, anchor, i)
    if (location)
      setSelection({
        ...location,
        sourceKey,
        turnId,
        fileIndex,
        anchor,
        hunk: file.rows[i].hunk,
      })
  }
  const dismiss = useRef(null)
  const [operation, setOperation] = useState(null)
  const [filter, setFilter] = useState('')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [checked, mark] = useReviewProgress(
    JSON.stringify([reviewScope, turnId || sourceKey]),
    files,
  )
  const [reversed, setReversed] = useState(
    () => new Set(undoneFiles || (undone ? files.map((f) => f.title) : [])),
  )
  const reverted = !!files.length && files.every((f) => reversed.has(f.title))
  const partial = !reverted && !!reversed.size
  const matches = (f) =>
    (!unreadOnly || !checked.has(f.title)) &&
    f.title.toLowerCase().includes(filter.toLowerCase().trim())
  const shown = files.filter(matches)
  function check(label, value, onChange, disabled = false) {
    return ui.Checkbox
      ? atom(ui.Checkbox, { label, checked: value, onChange, disabled })
      : h(
          'label',
          null,
          h('input', {
            type: 'checkbox',
            checked: value,
            disabled,
            onChange: (e) => onChange(e.target.checked),
          }),
          label,
        )
  }
  const cancelPatch = useRef(null)
  const action = (operation?.files ? !operation.undo : reverted)
    ? tr('重新应用')
    : tr('撤销')
  const confirming =
    operation?.files && applyPatch && operation.diff === diff
  useLayoutEffect(() => {
    if (confirming) cancelPatch.current?.focus()
  }, [confirming])
  useEffect(() => {
    setReversed(
      new Set(undoneFiles || (undone ? files.map((f) => f.title) : [])),
    )
  }, [diff, undone, undoneFiles])
  useEffect(() => {
    setOperation(null)
  }, [diff, !!applyPatch])
  async function change(confirm, file) {
    if (!applyPatch || operation?.pending || (confirm && !confirming))
      return
    if (confirm) file = operation.file
    const undo = confirm
      ? operation.undo
      : file === undefined
        ? !reverted
        : !reversed.has(file)
    setOperation({
      pending: true,
      notice: confirm
        ? undo
          ? tr('正在撤销…')
          : tr('正在重新应用…')
        : tr('正在检查文件…'),
    })
    try {
      const result = await applyPatch(undo, confirm, file)
      if (result?.error) throw Error(result.error)
      if (
        !result?.files?.length ||
        result.check !== !confirm ||
        result.undo !== undo
      )
        throw Error(tr('无法确认操作结果，请重新打开会话。'))
      if (confirm) {
        const next = new Set(reversed)
        for (const name of result.files) {
          if (undo) next.add(name)
          else next.delete(name)
        }
        setReversed(next)
        setOperation({
          notice: file
            ? (undo ? tr('已撤销文件变更') : tr('已重新应用文件变更')) +
              ' · ' +
              file
            : undo
              ? tr('已撤销本轮变更。')
              : tr('已重新应用本轮变更。'),
        })
      } else setOperation({ files: result.files, diff, file, undo })
    } catch (error) {
      setOperation({ error: error.message || tr('文件操作失败。') })
    }
  }
  useLayoutEffect(() => {
    const origin = document.activeElement
    dismiss.current.focus({ preventScroll: true })
    return () => {
      if (origin?.isConnected) origin.focus({ preventScroll: true })
    }
  }, [])
  return h(
    'aside',
    {
      className: 'cx-diff',
      'aria-label': title,
      onKeyDown: (e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.stopPropagation()
          if (confirming) setOperation(null)
          else if (selection) setSelection(null)
          else close()
        }
      },
    },
    h(
      'div',
      { className: 'cx-diff-top' },
      h(
        'div',
        { className: 'cx-flex' },
        icon('files'),
        h('strong', null, title),
        h(Copy, { text: diff }),
        crossReview &&
          compactButton(
            { onClick: crossReview, disabled: !!selection },
            tr('双模型会审'),
          ),
        h(
          'button',
          {
            type: 'button',
            ref: dismiss,
            'aria-label': tr('关闭变更面板'),
            title: tr('关闭变更面板 (Esc)'),
            onClick: close,
          },
          icon('close', 17),
        ),
      ),
      h(
        'div',
        { className: 'cx-flex cx-diff-meta' },
        files.length + tr(' 个文件'),
        diffStats(
          files.reduce((n, f) => n + f.added, 0),
          files.reduce((n, f) => n + f.removed, 0),
        ),
        !!comments.length &&
          h(
            'button',
            {
              className: 'cx-comment-view',
              type: 'button',
              onClick: close,
              disabled: !!selection,
              title: tr('返回输入框查看全部批注'),
            },
            icon('chat', 14),
            tr('查看批注 · ') + comments.length,
          ),
        applyPatch && files.length
          ? !partial &&
              !filter &&
              !unreadOnly &&
              !confirming &&
              h(
                'button',
                {
                  className: 'cx-patch-action',
                  type: 'button',
                  disabled: !!operation?.pending,
                  onClick: () => change(false),
                },
                icon(reverted ? 'refresh' : 'reset', 14),
                action,
              )
          : h('span', { style: { marginLeft: 'auto' } }, tr('只读预览')),
      ),
      files.length > 1 &&
        h(
          'div',
          { className: 'cx-review-filter cx-flex' },
          h(SearchInput, {
            placeholder: tr('筛选文件'),
            'aria-label': tr('筛选文件'),
            value: filter,
            disabled: !!selection,
            onChange: (e) => setFilter(e.target.value),
          }),
          check(tr('仅未审查'), unreadOnly, setUnreadOnly, !!selection),
          h('small', null, checked.size + ' / ' + files.length),
        ),
      confirming
        ? h(
            'div',
            {
              className: 'cx-patch-notice cx-patch-confirm',
              role: 'group',
              'aria-label': tr('确认{action}', { action }),
            },
            h(
              'strong',
              null,
              tr('{action}以下 {count} 个文件的本轮变更？', {
                action,
                count: operation.files.length,
              }),
            ),
            h(
              'ul',
              null,
              operation.files.map((path) => h('li', { key: path }, path)),
            ),
            tr('此操作会修改工作区文件，保留对话和暂存区。'),
            h(
              'div',
              { className: 'cx-button-row' },
              h(
                'button',
                {
                  type: 'button',
                  ref: cancelPatch,
                  onClick: () => setOperation(null),
                },
                tr('取消'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'cx-action cx-confirm-patch',
                  onClick: () => change(true),
                },
                tr('确认{action}', { action }),
              ),
            ),
          )
        : (operation?.notice || operation?.error) &&
            h(
              'div',
              {
                className: 'cx-patch-notice',
                role: operation.error ? 'alert' : 'status',
              },
              operation.error || operation.notice,
            ),
    ),
    h(
      'div',
      { className: 'cx-patches' },
      shown.length
        ? files.map(
            (file, i) =>
              matches(file) &&
              h(DiffFile, {
                key: file.title + '-' + i,
                file,
                preview,
                undone: reversed.has(file.title),
                actions: h(
                  'div',
                  { className: 'cx-file-review cx-flex' },
                  check(
                    tr('已审查'),
                    checked.has(file.title),
                    (value) => mark?.(file.title, value),
                    !!selection || !mark,
                  ),
                  applyPatch &&
                    files.length > 1 &&
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'cx-action',
                        disabled: !!(
                          confirming ||
                          operation?.pending ||
                          selection
                        ),
                        'aria-label':
                          (reversed.has(file.title)
                            ? tr('重新应用')
                            : tr('撤销')) +
                          ' · ' +
                          file.title,
                        onClick: () => change(false, file.title),
                      },
                      reversed.has(file.title)
                        ? tr('重新应用此文件')
                        : tr('撤销此文件'),
                    ),
                ),
                comments: visible.filter((c) => c.fileIndex === i),
                selection:
                  !stale && selection?.fileIndex === i ? selection : null,
                blocked: stale || (selection && selection.fileIndex !== i),
                selectLine: onComments && ((line) => selectLine(i, line)),
                expanded: i === 0 || files.length <= 3 || !!filter,
              }),
          )
        : h(
            'div',
            { className: 'cx-empty' },
            files.length ? tr('没有匹配的结果') : tr('本轮暂无文件变更'),
          ),
    ),
    selection &&
      h(CommentEditor, {
        comment: selection,
        disabled: !onComments,
        hint: stale
          ? tr('差异已更新，将保留选中时的片段')
          : tr('点击同一段的另一个 ＋ 可选多行'),
        cancel: () => setSelection(null),
        save: (text) => {
          const id = (comments.at(-1)?.id || 0) + 1
          onComments([...comments, { ...selection, id, text }])
          setSelection(null)
        },
      }),
  )
}
