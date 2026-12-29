function compactButton(props, label, pill = false) {
  if (pill && ui.Pill) return atom(ui.Pill, props, label)
  if (ui.Button)
    return atom(
      ui.Button,
      { size: 'sm', variant: 'ghost', ...props },
      label,
    )
  return h('button', { type: 'button', ...props }, label)
}
function decisionButton(props, label, primary = false) {
  return ui.Button
    ? atom(
        ui.Button,
        { ...props, variant: primary ? 'primary' : 'outline', size: 'sm' },
        label,
      )
    : h('button', props, label)
}
// The public composer registry supplies the actual DSH question flow.
// Its normal selector accepts only DSH-owned calls. Provide the same
// QuestionComposerProps here, without publishing a fake DSH session.
let questionSlots
const subscribeQuestions = (notify) =>
  questionSlots?.subscribe?.('conversation.composer', notify) || (() => {})
function questionComposer() {
  return questionSlots
    ?.entries?.('conversation.composer')
    ?.find(
      (e) =>
        e.locale === 'question' &&
        typeof e.component === 'function' &&
        e.store &&
        e.select,
    )
}
class NativeBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

const questionCopy = {
  copy: '复制',
  copied: '已复制',
  'codeBlock.title': '代码',
  'codeBlock.wrap': '自动换行',
  'codeBlock.unwrap': '取消自动换行',
  'markdown.footnotes': '脚注',
  'nav.prev': '上一题',
  'nav.next': '下一题',
  'nav.minimize': '收起问题',
  'nav.maximize': '展开问题',
  'nav.close': '关闭',
  'action.next': '下一题',
  'action.skip': '跳过',
  'option.recommended': '推荐',
  'review.status': '已回答',
  'review.skipped': '已跳过',
  'reply.skipped': '已跳过',
  'custom.placeholder': '输入回答…',
  'text.expand': '展开',
  'text.collapse': '收起',
  'wait.continued': '任务仍在进行',
  'error.incomplete': '请先完成这道问题。',
  'error.unanswered': '请先完成这道问题。',
  'error.unavailable': '当前无法提交，请稍候再试。',
  'error.resubmit': '当前无法提交，请稍候再试。',
  submit: '提交回答',
  submitting: '正在提交…',
}
function questionLabel(key, params) {
  // Earlier composers call closing the card "cancel". A Codex request
  // stays open and can be reached again from the transcript.
  if (key === 'nav.cancel') return tr('关闭')
  if (language() === localeService.getSnapshot().active) {
    const text = localeService.bind('question')(key, params)
    if (text !== key) return text
  }
  if (key === 'reply.answerLabel') return tr('答复') + ' · '
  return tr(questionCopy[key] || key, params)
}

// A request id is a fresh server UUID. Never use a reusable CLI tool id
// or save the question text, secret prompts, or delivered answers here.
const unsavedAnswers = new Map()
function questionDrafts(sessionId) {
  const key = 'dsh.codex.question.v1.' + sessionId
  const read = () => {
    if (unsavedAnswers.has(key)) return unsavedAnswers.get(key)
    try {
      const stored = JSON.parse(localStorage.getItem(key))
      if (stored && typeof stored === 'object' && !Array.isArray(stored))
        return stored
    } catch {}
    return {}
  }
  function write(values) {
    try {
      if (Object.keys(values).length)
        localStorage.setItem(key, JSON.stringify(values))
      else localStorage.removeItem(key)
      unsavedAnswers.delete(key)
    } catch {
      // Retain in-memory drafts when browser storage is disabled.
      if (Object.keys(values).length) unsavedAnswers.set(key, values)
      else unsavedAnswers.delete(key)
    }
  }
  return {
    get: (id) => read()[id],
    save: (id, value) => write({ ...read(), [id]: value }),
    prune(ids) {
      const values = read()
      const stale = Object.keys(values).filter((id) => !ids.includes(id))
      if (!stale.length) return
      for (const id of stale) delete values[id]
      write(values)
    },
  }
}
function readAnswer({ id, questions }, store) {
  const value = store.get(id)
  if (
    !Number.isInteger(value?.index) ||
    !questions[value.index] ||
    !Array.isArray(value.drafts) ||
    value.drafts.length !== questions.length
  )
    return
  if (
    value.drafts.every((draft, i) => {
      const q = questions[i]
      return (
        typeof draft?.custom === 'string' &&
        draft.custom.length <= 4000 &&
        (!draft.custom || q.isOther || !q.options.length) &&
        typeof draft.skipped === 'boolean' &&
        Array.isArray(draft.selected) &&
        draft.selected.length <= (q.multiSelect ? q.options.length : 1) &&
        draft.selected.every((label) =>
          q.options.some((o) => o.label === label),
        )
      )
    })
  )
    return value
}

// DSH removes the recommendation suffix when sending. Codex validates
// the exact offered labels, even when the badge is localized.
function optionTitle(label) {
  const title = label.replace(
    /\s*(?:\((?:recommended|推荐)\)|（(?:recommended|推荐)）)\s*$/i,
    '',
  )
  return title.trim() ? title : label
}
function codexAnswers(questions, answers) {
  return Object.fromEntries(
    questions.map(({ id, options }) => {
      const item = answers.find((a) => a.id === id)
      const values = item.selected.map(
        (label) =>
          options.find((o) => o.label === label)?.label ??
          options.find((o) => optionTitle(o.label) === label)?.label ??
          label,
      )
      if (item.custom) values.push(item.custom)
      return [id, values]
    }),
  )
}

function QuestionCard({
  store,
  request,
  respond,
  pending,
  dismiss,
  withdrawn,
  appendToDraft,
}) {
  const entry = useSyncExternalStore(subscribeQuestions, questionComposer)
  const { id, questions, review } = request
  // The early composer can answer live questions but lacks read-only
  // review. Don't let it present an editable copy of a settled request.
  const supportsReview = entry?.children?.['conversation.plan-review.actions']
  const [progress, setProgress] = useState(() =>
    !review ? readAnswer(request, store) : undefined,
  )
  // DSH 0.1 has no appendToDraft hook. Rescue only typed text on
  // withdrawal, never a preselected recommendation or a closed panel.
  useEffect(() => {
    if (supportsReview || review) return
    return () => {
      if (!withdrawn.delete(id)) return
      const text = progress?.drafts
        .map((draft) => draft.custom.trim())
        .filter(Boolean)
        .join('\n\n')
      if (text) appendToDraft(text)
    }
  }, [id, progress, supportsReview, review, withdrawn, appendToDraft])
  const actions = useMemo(
    () => ({
      replace(key, next) {
        if (key !== id) return
        const value = {
          index: next.index,
          drafts: next.drafts.map((d) => ({
            ...d,
            custom: d.custom.replace(/\0/g, '').slice(0, 4000),
          })),
        }
        if (!review) store.save(id, value)
        setProgress(value)
      },
      // Page owns cleanup for the complete set of Codex requests, even
      // when the card is hidden or the host reports a different session.
      clear() {},
      prune() {},
    }),
    [id, !!review, store],
  )
  // isBlocking describes CLI scheduling. Even a nonblocking request has
  // its original answer channel until the CLI resolves it. DSH 'continued'
  // is for a late reply in a new turn and discards edits on withdrawal.
  const state = {
    state: 'open',
    waitState: 'waiting',
    channel: pending || review ? 'none' : 'waterfall',
    closed: false,
  }
  const hide = async () => dismiss()
  const matched = {
    kind: 'question',
    key: id,
    questions,
    review,
    dismissal: 'hide',
    dismiss: hide,
    cancel: hide,
    async answer({ answers }) {
      if (
        review ||
        pending ||
        !(await respond(id, { answers: codexAnswers(questions, answers) }))
      )
        throw Error(tr('当前无法提交，请稍候再试。'))
    },
    snapshot: () =>
      withdrawn.has(id) ? { ...state, closed: true } : state,
    liveKeys: () => [id],
    withdrawn: () => !review && withdrawn.has(id),
    markAnswersMoved: () => withdrawn.delete(id),
    // Codex owns request lifetime and has no browser-controlled timer.
    holdFocus() {},
    releaseFocus() {},
    engage() {},
    takeTime() {},
  }
  const index = progress?.index || 0
  const question = questions[index]
  const fallback = h(QuestionFallback, {
    matched,
    progress,
    actions,
    pending,
  })
  if (!entry || (review && !supportsReview)) return fallback
  return h(
    NativeBoundary,
    { fallback },
    h(
      'div',
      {
        className: 'cx-host-questions',
        'data-cx-ui': '',
        'data-choices-only':
          question.options.length && !question.isOther ? '' : undefined,
      },
      h(entry.component, {
        matched,
        actions,
        appendToDraft,
        t: questionLabel,
        useQuestionCard: (_, select) => select(state),
        useStore: (select) =>
          select({
            progressByRequest: { [id]: progress },
            // DSH 0.1 keeps one request per composer.
            ...(!supportsReview && {
              requestKey: id,
              progress: progress ?? {
                index: 0,
                drafts: initialAnswers(questions),
              },
            }),
          }),
      }),
    ),
  )
}

function initialAnswers(questions, review) {
  return questions.map((q) => {
    const answer = review?.find((a) => a.id === q.id)
    const choices = q.multiSelect ? q.options : q.options.slice(0, 1)
    return {
      selected:
        answer?.selected ??
        choices
          .filter((o) => optionTitle(o.label) !== o.label)
          .map((o) => o.label),
      custom: answer?.custom || '',
      skipped: !!answer && !answer.selected.length && !answer.custom,
    }
  })
}

// Hosts without a compatible composer use the same draft and answer shape.
function QuestionFallback({ matched, progress, actions, pending }) {
  const { key, questions, review } = matched
  const [collapsed, collapse] = useState(false)
  const index = progress?.index || 0
  const question = questions[index]
  const { options, multiSelect } = question
  const drafts = progress?.drafts ?? initialAnswers(questions, review)
  const draft = drafts[index]
  const last = index + 1 === questions.length
  const locked = pending || !!review
  const ready = (d) => d.selected.length || d.custom.trim()
  const page = (i, values = drafts) =>
    actions.replace(key, { index: i, drafts: values })
  const change = (patch) =>
    drafts.map((d, i) =>
      i === index ? { ...d, skipped: false, ...patch } : d,
    )
  function submit(values) {
    const missing = values.findIndex((d) => !d.skipped && !ready(d))
    if (missing >= 0) return page(missing, values)
    if (!locked)
      matched
        .answer({
          answers: values.map((d, i) => ({
            id: questions[i].id,
            selected: d.selected,
            custom: d.custom.trim(),
          })),
        })
        .catch(() => {}) // Page already displays the server error.
  }
  function next(values) {
    if (last) submit(values)
    else page(index + 1, values)
  }
  function choose(label) {
    if (multiSelect) {
      const selected = draft.selected.includes(label)
        ? draft.selected.filter((v) => v !== label)
        : [...draft.selected, label]
      page(index, change({ selected }))
    } else
      page(
        last ? index : index + 1,
        change({ selected: [label], custom: '' }),
      )
  }
  function edit(custom) {
    page(
      index,
      change({ custom, selected: multiSelect ? draft.selected : [] }),
    )
  }
  const advance = () => {
    if (ready(draft)) next(drafts)
  }
  const title = question.header || tr('请回答 Codex 的问题')
  return h(
    'section',
    { className: 'cx-request cx-questions', 'aria-label': title },
    h(
      'div',
      { className: 'cx-flex cx-questions-head' },
      h(CodexIcon, { size: 18 }),
      h(
        'span',
        { className: 'cx-crop' },
        collapsed ? question.question : title,
      ),
      review && h('small', null, tr('已回答')),
      h(
        'span',
        { className: 'cx-question-count' },
        index + 1 + ' / ' + questions.length,
      ),
      compactButton(
        {
          'aria-expanded': !collapsed,
          'aria-label': collapsed ? tr('展开问题') : tr('收起问题'),
          className: 'cx-collapse',
          onClick: () => collapse(!collapsed),
        },
        icon('chevron', 16),
      ),
      compactButton(
        { 'aria-label': tr('关闭'), onClick: matched.dismiss },
        icon('close', 15),
      ),
    ),
    !collapsed &&
      h(
        Fragment,
        null,
        h(
          'div',
          { className: 'cx-question', key: index },
          h('div', { className: 'cx-question-title' }, question.question),
          h(
            'div',
            {
              role: multiSelect ? 'group' : 'radiogroup',
              'aria-label': question.question,
            },
            options.map(({ label, description }, i) => {
              const chosen = draft.selected.includes(label)
              const name = optionTitle(label)
              return h(
                Fragment,
                { key: i },
                compactButton(
                  {
                    className: 'cx-answer',
                    role: multiSelect ? 'checkbox' : 'radio',
                    'aria-checked': chosen,
                    disabled: locked,
                    onClick: () => choose(label),
                    onKeyDown: (e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        submit(drafts)
                      }
                    },
                  },
                  h(
                    Fragment,
                    null,
                    h(
                      'span',
                      { className: 'cx-answer-index', 'aria-hidden': true },
                      chosen ? icon('check', 13) : i + 1,
                    ),
                    h(
                      'span',
                      { className: 'cx-answer-text' },
                      h(
                        'span',
                        { className: 'cx-answer-line' },
                        h('span', null, name),
                        name !== label &&
                          h(
                            'span',
                            { className: 'cx-recommended' },
                            tr('推荐'),
                          ),
                      ),
                      description && h('small', null, description),
                    ),
                  ),
                ),
              )
            }),
          ),
          review && draft.skipped && h('small', null, tr('已跳过')),
          (review ? !!draft.custom : question.isOther || !options.length) &&
            h(
              'fieldset',
              { className: 'cx-answer-field', disabled: locked },
              h('textarea', {
                'aria-label': question.question,
                maxLength: 4000,
                rows: 2,
                placeholder: tr('输入回答…'),
                value: draft.custom,
                onChange: (e) => edit(e.target.value),
                onKeyDown: (e) => {
                  if (
                    e.key === 'Enter' &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    e.keyCode !== 229
                  ) {
                    e.preventDefault()
                    advance()
                  }
                },
              }),
            ),
        ),
        h(
          'div',
          { className: 'cx-flex cx-question-footer' },
          compactButton(
            {
              'aria-label': tr('上一题'),
              disabled: pending || !index,
              onClick: () => page(index - 1),
            },
            icon('left', 14),
          ),
          compactButton(
            {
              'aria-label': tr('下一题'),
              disabled: pending || last,
              onClick: () => page(index + 1),
            },
            icon('right', 14),
          ),
          !review &&
            h(
              'div',
              { className: 'cx-button-row cx-decisions' },
              decisionButton(
                {
                  type: 'button',
                  disabled: locked,
                  onClick: () =>
                    next(
                      change({ skipped: true, custom: '', selected: [] }),
                    ),
                },
                tr('跳过'),
              ),
              decisionButton(
                {
                  type: 'button',
                  disabled: locked || !ready(draft),
                  onClick: advance,
                },
                last ? tr('提交回答') : tr('下一题'),
                true,
              ),
            ),
        ),
      ),
  )
}

function RequestCard({ request, respond, pending }) {
  const title = tr(request.title)
  return h(
    'section',
    { className: 'cx-request', 'aria-label': title },
    h(
      'div',
      { className: 'cx-flex cx-request-title', role: 'status' },
      icon('autoReview', 16),
      title,
    ),
    request.detail &&
      (ui.CodeBlock && request.kind === 'command'
        ? atom(ui.CodeBlock, {
            code: request.detail,
            ...markdownLabels().code,
          })
        : h('pre', null, request.detail)),
    h(
      'div',
      { className: 'cx-button-row cx-decisions' },
      decisionButton(
        {
          type: 'button',
          disabled: pending,
          onClick: () => respond(request.id, { decision: 'decline' }),
        },
        tr('拒绝'),
      ),
      decisionButton(
        {
          type: 'button',
          disabled: pending,
          onClick: () => respond(request.id, { decision: 'accept' }),
        },
        request.kind === 'permissions'
          ? tr('仅本轮允许')
          : tr('仅允许一次'),
        true,
      ),
    ),
  )
}
