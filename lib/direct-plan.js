// Only an unqualified request immediately following an unused, completed plan
// may skip Codex. Scope changes (especially phases) need thread context.
export function reusePlan(s, prompt, images) {
  if (!s || images.length || s.parallelTurn || s.parallelScope) return false
  const request = prompt
    .trim()
    .replace(/[。.!！]$/u, '')
    .trim()
  if (
    /^(?:请)?(?:(?:把|将)?(?:(?:上面|刚才|上述|这份|这个|当前|该|之前)(?:的)?)?(?:计划|方案|任务)?(?:交给|委派给|交由|委托给)|让|由)\s*dsh\s*(?:来)?(?:按(?:照)?(?:上述|当前|原)?计划)?(?:执行|实施|实现|完成|处理)?(?:[，,]\s*(?:你|codex)(?:负责|来)?验收)?$/iu.test(
      request,
    )
  )
    return true
  return /^(?:请)?(?:按(?:照)?(?:上面|上述|刚才|当前|已有|原|该|这个|之前的)?计划执行|执行(?:上述|当前|该|这个|已有|原)计划|(?:implement|execute|follow) (?:the |this )?plan)[。.!！]?$/iu.test(
    prompt.trim(),
  )
}
const intro =
  '请只读制定交给 DSH 执行的独立任务清单。DSH 看不到当前对话，插件将自动派发你的 <proposed_plan>，你不要执行或自行委派。'
const semanticIntro =
  '请只读判断用户是否明确要求现在委派给 DSH。DSH 看不到当前对话，确认委派时请整理独立任务清单，不要自行执行。'
const marker = '\n用户任务：\n'
export function briefPrompt(
  prompt,
  review,
  semantic = false,
  continuing = false,
) {
  return (
    [
      semantic ? semanticIntro : intro,
      ...(continuing
        ? [
            '这是上一轮委派澄清的答复。保留原任务和范围，结合刚才的追问补全计划。如果用户取消、改为讨论或另起话题，停止委派，不输出计划。',
          ]
        : []),
      ...(semantic
        ? [
            '先核对用户是否确实要求现在委派。仅在本轮成功调用 delegate_to_dsh 后才会自动派发，否则只供手动确认。',
          ]
        : []),
      '结合本线程已有建议、用户决定和项目现状，明确“按建议”“一阶段”等具体指代。若关键范围不明确，先询问用户，以问号结束，不要输出计划或猜测。',
      '若用户只要求某一阶段，从已有方案中仅提取该阶段的任务、依赖与验收要求，禁止执行其他阶段。不要重复讲解历史讨论。',
      '在 <proposed_plan> 内第一行用一句简短的话概括本轮要做的事，作为 DSH 会话标题。直接写动作和对象，不加标题前缀、Markdown 标记或敏感信息。',
      '计划正文须包含：本轮目标和边界、已有思路和相关文件、按顺序可执行的工作清单、预期交付成果、逐项验收标准和验证方法（含应回报的证据）。只提供必要上下文，不复制无关对话或密钥。',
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
  if ((text.startsWith(intro) || text.startsWith(semanticIntro)) && i > 0)
    return text.slice(i + marker.length)
}
