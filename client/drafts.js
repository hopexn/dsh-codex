// Never retain a temporary grant or upgrade a read-only draft on remount.
const draftKey = 'dsh.codex.drafts.v1'
// Store only portable text, never attachments, credentials, grants or
// execution options. A new project draft reopens read-only.
function portableDrafts(value) {
  const entries = []
  for (const [id, d] of Object.entries(value || {})) {
    if (!id || !d || typeof d !== 'object') continue
    const text = (x) => (typeof x === 'string' && x.length <= 32000 ? x : '')
    const comments = Array.isArray(d.comments)
      ? d.comments
          .filter(
            (c) =>
              c &&
              ['sourceKey', 'range', 'excerpt', 'path', 'text'].every(
                (k) => typeof c[k] === 'string',
              ) &&
              (!c.turnId || typeof c.turnId === 'string') &&
              [c.start, c.end, c.fileIndex].every(Number.isSafeInteger),
          )
          .map(
            ({
              sourceKey,
              range,
              excerpt,
              truncated,
              path,
              text,
              turnId,
              start,
              end,
              fileIndex,
              id,
            }) => ({
              sourceKey,
              range,
              excerpt,
              truncated: truncated === true,
              path,
              text,
              turnId,
              start,
              end,
              fileIndex,
              id,
            }),
          )
      : []
    const draft = {
      prompt: text(d.prompt),
      previous: text(d.previous),
      editTurn: text(d.editTurn) || undefined,
      plan: d.plan === true,
      ...(d.skipDsh === true && { skipDsh: true }),
      ...(typeof d.intentReview === 'boolean' && { intentReview: d.intentReview }),
      ...(d.direct &&
        !d.plan &&
        !d.editTurn && { direct: true, directReview: d.directReview === true }),
      comments,
      write: false,
    }
    if (draft.prompt || draft.previous || draft.editTurn || comments.length)
      entries.push([id, draft])
  }
  return Object.fromEntries(entries.slice(-50))
}
function restoreDrafts() {
  try {
    return portableDrafts(JSON.parse(sessionStorage.getItem(draftKey)))
  } catch {
    return {}
  }
}
let savedDrafts = restoreDrafts()
const readingPositions = new Map()
function rememberPosition(id, position) {
  if (!id) return
  readingPositions.delete(id)
  if (position) readingPositions.set(id, position)
  if (readingPositions.size > 30)
    readingPositions.delete(readingPositions.keys().next().value)
}
let lastView = { project: '', id: '' }
function useDraftPersistence(drafts) {
  const [draftFailure, setDraftFailure] = useState(false)
  useLayoutEffect(() => {
    savedDrafts = Object.fromEntries(
      Object.entries(drafts)
        .filter(
          ([, v]) =>
            v.prompt ||
            v.previous ||
            v.editTurn ||
            v.comments?.length ||
            v.tree ||
            v.direct ||
            v.plan ||
            v.model != null ||
            v.effort != null,
        )
        .slice(-50)
        .map(([k, v]) => [
          k,
          {
            ...v,
            write: v.write === undefined ? undefined : false,
            approvals: undefined,
          },
        ]),
    )
    function persist() {
      try {
        const portable = portableDrafts(savedDrafts)
        if (Object.keys(portable).length)
          sessionStorage.setItem(draftKey, JSON.stringify(portable))
        else sessionStorage.removeItem(draftKey)
        setDraftFailure(false)
      } catch {
        setDraftFailure(true)
      }
    }
    const timer = setTimeout(persist, 180)
    window.addEventListener('pagehide', persist)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', persist)
    }
  }, [drafts])
  useLayoutEffect(
    () => () => {
      try {
        sessionStorage.setItem(
          draftKey,
          JSON.stringify(portableDrafts(savedDrafts)),
        )
      } catch {}
    },
    [],
  )
  return draftFailure
}
