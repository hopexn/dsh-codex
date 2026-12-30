// DSH 0.3 exposes the browser primitives through /client. Older bundles
// use a different component contract, so keep the original controls there.
const ui = (() => {
  try {
    return require('@deepseek-ai/dsh-client-ui-primitives/client') || {}
  } catch {
    return {}
  }
})()
function atom(component, props, ...children) {
  return h(
    'span',
    { 'data-cx-ui': '', style: { display: 'contents' } },
    h(component, props, ...children),
  )
}
function tip(label, child, shortcutKeys) {
  return ui.Tooltip
    ? h(
        ui.Tooltip,
        {
          key: child.key,
          label,
          shortcutKeys,
          side: 'bottom',
          portal: true,
          delayMs: 400,
        },
        cloneElement(child, { title: undefined }),
      )
    : child
}
const nativeIcons = {
  goal: 'Goal',
  plan: 'Plan',
  compact: 'Compact',
  database: 'Database',
  agents: 'Users',
  skill: 'Skill',
  gauge: 'Gauge',
  question: 'Question',
  key: 'Api',
  insert: 'ContextInjection',
  bulb: 'Think',
  book: 'Inspect',
  flask: 'Code',
  up: 'Send',
  chat: 'NewChat',
  archive: 'Archive',
  trash: 'Trash',
  more: 'Ellipsis',
  tasks: 'Checklist',
  pin: 'Pin',
  unread: 'MailUnread',
  pause: 'Pause',
  play: 'Play',
  close: 'Close',
  person: 'User',
  gear: 'Settings',
  external: 'RightUp',
  terminal: 'Terminal',
  folder: 'FolderOpen',
  panelLeft: 'PanelLeft',
  chevron: 'ChevronDown',
  right: 'ChevronRight',
  left: 'ChevronLeft',
  refresh: 'Refresh',
  history: 'Clock',
  compose: 'NewChat',
  model: 'Layers',
  plus: 'Plus',
  reset: 'Refresh',
  attach: 'Paperclip',
  plugin: 'CordisPlugin',
  pencil: 'Edit',
  branch: 'Branch',
  check: 'Check',
  copy: 'Copy',
  search: 'Search',
  files: 'FilesDiff',
  alert: 'Warning',
  shield: 'Shield',
  browser: 'Globe',
  download: 'Download',
}
const blockLabels = () => ({
  codeLabel: tr('代码'),
  wrapLabel: tr('自动换行'),
  unwrapLabel: tr('取消自动换行'),
  window: (n, total) => n + ' / ' + total + tr(' 行'),
  noResults: tr('无结果'),
  pathsSummary: (n, total) =>
    n === total ? total + tr(' 个文件') : n + ' / ' + total + tr(' 个文件'),
  matchesSummary: (n, total, files) =>
    files +
    tr(' 个文件 · ') +
    (n === total ? total : n + ' / ' + total) +
    tr(' 处匹配'),
  copy: tr('复制'),
  copied: tr('已复制'),
  collapse: tr('收起'),
  collapseAria: tr('收起内容'),
  expand: (n) => tr('展开 ') + n + tr(' 行'),
  expandAria: (n) => tr('展开隐藏的 ') + n + tr(' 行'),
  commandLine: (n) => tr('第 {line} 行命令', { line: n }),
  signal: (s) => tr('信号 ') + s,
  exitCode: (n) => tr('退出码 ') + n,
  noExitCode: tr('已中断'),
  running: tr('执行中'),
  failed: tr('失败'),
  done: tr('已完成'),
  noOutput: tr('暂无输出'),
})
const markdownLabels = () => ({
  code: { copyLabel: tr('复制代码'), copiedLabel: tr('已复制') },
  footnotes: tr('脚注'),
})
async function writeClipboard(text) {
  if (ui.writeClipboard) {
    if (!(await ui.writeClipboard(text))) throw Error(tr('无法访问剪贴板'))
  } else await navigator.clipboard.writeText(text)
}
// A portal must outlive the menu that requested confirmation. Never let a
// pending answer cross a project switch or survive unmounting the panel.
let askHost
function confirmAction(description, risk = false) {
  if (!ui.Modal || !ui.Button) return window.confirm(description)
  return askHost ? askHost(description, risk) : false
}
function Confirmations({ scope }) {
  const [question, setQuestion] = useState(null)
  const [checked, check] = useState(false)
  useLayoutEffect(() => {
    let current
    askHost = (description, risk) =>
      new Promise((resolve) => {
        if (current) return resolve(false)
        check(false)
        current = {
          description,
          risk,
          finish(value) {
            if (!current) return
            current = null
            setQuestion(null)
            resolve(value)
          },
        }
        setQuestion(current)
      })
    return () => {
      askHost = null
      current?.finish(false)
    }
  }, [scope])
  if (!question) return null
  const { description, risk, finish } = question
  const cancel = () => finish(false)
  if (risk && ui.RiskConfirmation) {
    const modal = h(ui.RiskConfirmation, {
      description,
      open: true,
      closeLabel: tr('关闭'),
      title: tr('启用完全访问'),
      confirmLabel: tr('启用完全访问'),
      cancelLabel: tr('取消'),
      onCancel: cancel,
      acknowledgeLabel: tr('我了解关闭沙箱的风险'),
      acknowledged: checked,
      onAcknowledgedChange: check,
      onConfirm: () => {
        if (checked) finish(true)
      },
    })
    // DSH portals this dialog and fixes its buttons' height. Allow the
    // translated confirmation to use two lines while this prompt is open.
    return h(Fragment, null, h('style', null, riskButtonCss), modal)
  }
  return h(ConfirmModal, { description, finish })
}
const riskButtonCss = `
@media (max-width:480px) {
  [role="dialog"][aria-modal="true"]:has(input[type=checkbox][data-modal-autofocus]) > div:last-child > button {
    align-self:stretch; height:auto; min-height:44px; min-width:min-content; padding:4px 8px
  }
}
`
function ConfirmModal({ description, finish }) {
  const cancel = () => finish(false)
  return h(ui.Modal, {
    description,
    open: true,
    closeLabel: tr('关闭'),
    title: tr('确认操作'),
    onClose: cancel,
    tone: 'warning',
    footer: h(
      Fragment,
      null,
      h(
        ui.Button,
        { onClick: cancel, 'data-modal-autofocus': '' },
        tr('取消'),
      ),
      h(
        ui.Button,
        { variant: 'primary', onClick: () => finish(true) },
        tr('确认'),
      ),
    ),
  })
}
function fileIcon(path, folder = false, size = 16) {
  return !folder && ui.FileTypeIcon
    ? h(ui.FileTypeIcon, { path, size })
    : icon(folder ? 'folder' : 'files', size)
}
function SearchInput(props) {
  return ui.Input
    ? h(
        'div',
        { className: 'cx-host-input', 'data-cx-ui': '' },
        h(ui.Input, props),
      )
    : h('input', props)
}
function HistoryTabs({ value, change, choices, label, children, compact }) {
  const id = useId()
  if (!ui.SegmentedTabs)
    return h(
      Fragment,
      null,
      h(
        'div',
        { className: 'cx-tabs', role: 'group', 'aria-label': label },
        choices.map(([key, text]) =>
          h(
            'button',
            {
              type: 'button',
              key,
              'aria-pressed': key === value,
              onClick: () => change(key),
            },
            text,
          ),
        ),
      ),
      children,
    )
  const items = choices.map(([key, text, short]) => ({
    label: short
      ? h(
          'span',
          { className: 'cx-crop cx-history-tab', title: text },
          h('span', null, text),
          h('span', { 'aria-hidden': true }, short),
        )
      : h('span', { className: 'cx-crop', title: text }, text),
    value: key,
    id: id + '-tab-' + key,
    panelId: id + '-body',
  }))
  return h(
    Fragment,
    null,
    atom(ui.SegmentedTabs, {
      items,
      label,
      value,
      onChange: change,
      size: compact ? 'sm' : 'md',
    }),
    h(
      'div',
      {
        id: id + '-body',
        role: 'tabpanel',
        'aria-labelledby': id + '-tab-' + value,
      },
      children,
    ),
  )
}
const glyphs = {
  computer: 'M5 17V6a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v11M2 19h20l-3-2H5z',
  worktree: 'M4 6h4l8 12h4m-4-4 4 4-4 4M4 18h4l2-3m4-6 2-3h4m-4 4 4-4-4-4',
  archive: 'M3 4h18v4H3zM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 14h12l1-14M10 10v6m4-6v6',
  more: 'M5 12h.6M12 12h.6M19 12h.6',
  tasks: 'M9 6h12M9 12h12M9 18h12M2 5l2 2 3-4M3 12h2M3 18h2',
  pin: 'M14 3l7 7-3 1-4 4v4l-9-9h4l4-4zM10 14l-7 7',
  unread: 'M12 4a8 8 0 1 1-8 8 8 8 0 0 1 8-8Z',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4l13 8L6 20z',
  close: 'M5 5l14 14M19 5 5 19',
  person:
    'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  key: 'M14 14a6 6 0 1 0-4-4l-8 8v4h4v-3h3v-3h3l2-2M16 8h.1',
  gear: 'M3 7h5m4 0h9M3 17h9m4 0h5M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM16 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  external:
    'M14 4h6v6m0-6L10 14m0-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
  terminal:
    'M5 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3 M7 9l3 3-3 3m6 0h4',
  folder:
    'M3 8V6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8h8',
  panelLeft: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM9 3v18',
  chevron: 'm6 9 6 6 6-6',
  insert: 'M18 6 6 18M6 7v11h11',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  refresh:
    'M20 4v5h-5m-11 11v-5h5M4 9a8.5 8.5 0 0 1 16 0M20 15a8.5 8.5 0 0 1-16 0',
  history: 'M3 5v5h5 M3.5 10A9 9 0 1 1 4 17M12 7v5l3 2',
  compose:
    'M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M10 14l1-4 8-8 3 3-8 8z',
  model: 'm12 2 9 5v10l-9 5-9-5V7l9-5zM3 7l9 5 9-5m-9 5v10',
  plus: 'M12 4v16M4 12h16',
  reset: 'M3 5v6h6 M3.5 10a9 9 0 1 1 2 8',
  infinity:
    'M12 12c-2-3-4-5-6-5a5 5 0 0 0 0 10c4 0 8-10 12-10a5 5 0 0 1 0 10c-2 0-4-2-6-5Z',
  bulb: 'M9 18h6m-5 3h4M9 15c0-2-3-2.7-3-6a6 6 0 1 1 12 0c0 3.3-3 4-3 6zM1 9h2m18 0h2M3 2l1.5 1.5M21 2l-1.5 1.5',
  attach:
    'M20 11 11 20a6 6 0 0 1-8-9L13 2a4 4 0 0 1 6 6L9 17a2 2 0 0 1-3-3l9-8',
  plugin:
    'M4 4h6a3 3 0 1 1 5 0h5v6a3 3 0 1 0 0 5v5h-6a3 3 0 1 0-5 0H4v-5a3 3 0 1 1 0-5Z',
  unlock: 'M6 10V7a6 6 0 0 1 11-3M4 10h16v11H4zM12 14v3',
  shield: 'm12 2 8 3v6q0 7-8 11-8-4-8-11V5l8-3zM9 11l2 2 4-4',
  pencil:
    'm4 16 13-13a1.5 1.5 0 0 1 2 0l2 2a1.5 1.5 0 0 1 0 2L8 20l-5 1 1-5zM14 6l4 4',
  book: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5Q16 3 12 6v14',
  branch:
    'M6 8a3 3 0 1 0 0-6 3 3 0 1 0 0 6v8M6 22a3 3 0 1 0 0-6 3 3 0 1 0 0 6M18 22a3 3 0 1 0 0-6 3 3 0 1 0 0 6M18 16v-6q0-5-5-5h-1m3-3-3 3 3 3',
  flask: 'M8 3h8m-6 0v7l-6 9q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8',
  up: 'M12 20V4m-7 7 7-7 7 7',
  down: 'M12 4v16m-7-7 7 7 7-7',
  stop: 'M6 6h12v12H6z',
  check: 'm5 12 4 4L19 6',
  copy: 'M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2M5 15H4a1 1 0 0 1-1-1V5a2 2 0 0 1 2-2h9a1 1 0 0 1 1 1v1',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
  files: 'M6 2h8l5 5v15H5V2h1M14 2v6h5M9 12h6m-6 4h4',
  chat: 'M6 4h12q3 0 3 3v9q0 3-3 3H9l-6 3V7q0-3 3-3z',
  alert: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 8v5m0 3v.1',
}
function icon(name, size = 17) {
  const native =
    {
      folderClosed: ui.IconFolderCloseRegular,
      readOnly: ui.PermissionIconReadOnlyRegular,
      workspaceWrite: ui.PermissionIconWorkspaceWriteRegular,
      autoReview: ui.PermissionIconAutoReviewRegular,
      unlock: ui.PermissionIconFullAccessRegular,
      stop: ui.IconStopFillRegular,
    }[name] || ui['Icon' + nativeIcons[name] + 'OutlineRegular']
  if (native) return h(native, { size, 'aria-hidden': true })
  name =
    {
      folderClosed: 'folder',
      readOnly: 'shield',
      workspaceWrite: 'pencil',
      autoReview: 'chat',
      goal: 'tasks',
      plan: 'tasks',
      compact: 'reset',
      database: 'model',
      agents: 'person',
      skill: 'plugin',
      gauge: 'history',
      question: 'book',
    }[name] || name
  return h(
    'svg',
    {
      'aria-hidden': true,
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: name === 'stop' ? 'currentColor' : 'none',
      stroke: 'currentColor',
      strokeWidth: 1.75,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
    },
    h('path', { d: glyphs[name] }),
  )
}

// OpenAI Codex extension, codex_new.svg. Inherit the host theme color.
function CodexIcon({ size = 18, className }) {
  return h(
    'svg',
    {
      className,
      'aria-hidden': true,
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'currentColor',
    },
    h('path', {
      d: 'M16.0005 13.5992C16.4972 13.5995 16.9007 14.0029 16.9009 14.4996C16.9009 14.9965 16.4974 15.3997 16.0005 15.4H13.0005C12.5035 15.4 12.1002 14.9967 12.1002 14.4996C12.1004 14.0027 12.5036 13.5992 13.0005 13.5992H16.0005Z',
    }),
    h('path', {
      d: 'M8.03765 8.72811C8.46377 8.47284 9.01638 8.61074 9.27203 9.03671L10.6177 11.2789C10.8836 11.7221 10.8834 12.277 10.6177 12.7203L9.27203 14.9625C9.01633 15.3887 8.46385 15.5267 8.03765 15.2711C7.61143 15.0153 7.47333 14.4629 7.72906 14.0367L8.95074 11.9996L7.72906 9.96249C7.47341 9.53628 7.61146 8.98382 8.03765 8.72811Z',
    }),
    h('path', {
      fillRule: 'evenodd',
      d: 'M9.3316 2.03768C11.1644 1.54688 13.0268 2.04668 14.356 3.20174C16.0859 2.86512 17.9511 3.36418 19.2935 4.70663C20.6356 6.04882 21.1326 7.91288 20.7964 9.64217C21.9527 10.9716 22.4534 12.8349 21.9625 14.6685C21.4711 16.5025 20.1051 17.8657 18.439 18.439C17.8658 20.1047 16.503 21.47 14.6695 21.9615C12.8356 22.4528 10.9727 21.9519 9.64312 20.7955C7.91371 21.1319 6.04993 20.635 4.70757 19.2926C3.36558 17.9505 2.86659 16.0866 3.20269 14.357C2.04693 13.0273 1.54757 11.1638 2.03863 9.33065C2.52997 7.49759 3.89436 6.13282 5.56011 5.55917C6.13382 3.8935 7.49837 2.52891 9.3316 2.03768ZM13.2623 4.63534C12.3606 3.80149 11.067 3.4361 9.79742 3.77596C8.52745 4.11626 7.58924 5.0796 7.22515 6.25253C7.08145 6.71575 6.71753 7.07928 6.25445 7.22323C5.08133 7.58702 4.11844 8.52622 3.77789 9.79647C3.43759 11.0667 3.80148 12.3606 4.63531 13.2623C4.96467 13.6184 5.09776 14.1154 4.99078 14.5885C4.71939 15.7864 5.05109 17.0891 5.98101 18.0191C6.91085 18.949 8.21345 19.2801 9.41168 19.0084L9.58941 18.9791C9.94695 18.9432 10.3065 19.0397 10.5982 19.2496L10.7378 19.3639L10.9117 19.5142C11.8015 20.2407 13.0127 20.5413 14.2037 20.2223C15.4733 19.8818 16.4111 18.9191 16.775 17.7457C16.9189 17.2824 17.2832 16.9186 17.7466 16.775L17.9634 16.6998C19.0376 16.2923 19.9051 15.3936 20.2242 14.2027C20.5641 12.9328 20.1989 11.6385 19.3648 10.7369C19.0353 10.3806 18.9021 9.88399 19.0093 9.41073L19.0533 9.18514C19.2372 8.0514 18.8917 6.85176 18.0201 5.98006C17.0901 5.05003 15.7865 4.71826 14.5884 4.98983C14.1153 5.09712 13.6186 4.96467 13.2623 4.63534Z',
    }),
  )
}
