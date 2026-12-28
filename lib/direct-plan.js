// Only an unqualified request immediately following an unused, completed plan
// may skip Codex. Scope changes (especially phases) need thread context.
export function reusePlan(s, prompt, images) {
  if (!s || images.length || s.parallelTurn || s.parallelScope) return false
  return /^(?:请)?(?:按(?:照)?(?:上面|上述|刚才|当前|已有|原|该|这个|之前的)?计划执行|执行(?:上述|当前|该|这个|已有|原)计划|(?:implement|execute|follow) (?:the |this )?plan)[。.!！]?$/iu.test(
    prompt.trim(),
  )
}
const intro =
  '请只读制定交给 DSH 执行的独立任务清单。DSH 看不到当前对话，插件将自动派发你的 <proposed_plan>，你不要执行或自行委派。'
const marker = '\n用户任务：\n'
export function briefPrompt(prompt, review) {
  return (
    [
      intro,
      '结合本线程已有建议、用户决定和项目现状，明确“按建议”“一阶段”等具体指代。若关键范围不明确，先询问用户，不要输出计划或猜测。',
      '若用户只要求某一阶段，从已有方案中仅提取该阶段的任务、依赖与验收要求，禁止执行其他阶段。不要重复讲解历史讨论。',
      '计划须包含：简短标题、本轮目标和边界、已有思路和相关文件、按顺序可执行的工作清单、预期交付成果、逐项验收标准和验证方法（含应回报的证据）。只提供必要上下文，不复制无关对话或密钥。',
      review
        ? 'DSH 汇报后由 Codex 独立验收。'
        : 'DSH 自测并汇报，本轮不自动验收。',
    ].join('\n') +
    marker +
    prompt
  )
}
export function originalTask(text) {
  const i = text.indexOf(marker)
  if (text.startsWith(intro) && i > 0) return text.slice(i + marker.length)
}
