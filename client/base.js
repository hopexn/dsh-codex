const panel = 'codex-projects'
const statuses = {
  running: '执行中',
  stopping: '正在停止',
  done: '已完成',
  failed: '执行失败',
  stopped: '已停止',
}
const promptLimit = 32000
const shortcuts = [
  ['book', '了解项目', '梳理这个项目的目录结构、关键入口和本地启动方式。'],
  [
    'branch',
    '审查改动',
    '审查当前工作区中尚未提交的改动，按严重程度列出潜在问题，并标明文件和行号。',
  ],
  [
    'flask',
    '分析测试',
    '分析现有测试，找出缺少覆盖的关键逻辑，并给出优先补充的测试用例。',
  ],
]
const localizedShortcuts = () =>
  shortcuts.map(([glyph, title, text]) => [glyph, tr(title), tr(text)])
const basename = (path) =>
  path?.split(/[\\/]/).filter(Boolean).pop() || path
const modelPattern = '[A-Za-z0-9][A-Za-z0-9._:\\/+\\-]{0,127}'
