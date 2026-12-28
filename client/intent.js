// Only inspect the user's composer. The host still validates the destination,
// access level and whether another task is active when the request is sent.
function dshIntent(input) {
  const text = input.trim()
  if (!/dsh/i.test(text) || /^\//.test(text)) return
  const quoted = /[?`？“”‘’「」"'《》]|(?:^|\n)\s*>/u
  const discussion =
    /如果|假如|假设|若|是否|能否|可否|如何|怎么|为什么|为何|什么|哪些|吗|呢|讨论(?!过?的)|解释|示例|举例|提示词|引用|翻译|评估|合适|说说|意思|这句话|这个指令|这段话|委派流程|委派机制|(?:执行|处理|完成|修复|交给\s*dsh)\s*(?:失败|成功|完了|结束|之后|的时候|过了|的|时|后|了|有问题)|\b(?:if|how|why|can|could|would|should|example|explain|discuss|wait|confirm|after approval|not|never)\b/iu
  const deferred =
    /等我|待我|再决定|考虑一下|例如|比如|假定|假使|有必要|谈谈|研究一下|给个例子|说明一下|先评审|同意后|批准后|等.{0,40}(?:批准|同意|审核|确认)|待.{0,30}(?:批准|审核|确认)|确认之后|确认再|确认前|通过后|可行|先看看|能不能|要不要|确认后|先确认|先审阅|暂缓|仅做计划|只(?:制定|做|写|给出)(?:计划|方案)|先.{0,12}(?:给我看|让我看)|稍后|先别/u
  if (quoted.test(text) || discussion.test(text) || deferred.test(text)) return
  const task = text.replace(
    /(?:不需要|无需|不用|不要|跳过)\s*(?:codex\s*)?验收/gi,
    '',
  )
  if (
    /不要|不许|不得|不用|无需|不需要|不能|不再|不想|不交|不让|不委派|禁止|取消|别让|别交|别把|别将|先别|别由|请勿|勿将|未授权|暂不|先不|还不|没有|并非|并不|别委派|别派|只读讨论|\b(?:without|avoid|instead)\b/iu.test(
      task,
    )
  )
    return
  const clauses = task.split(/[，。；、,;!！\n]/u)
  for (const part of clauses) {
    const clause = part.trim().replace(/^(?:请帮我|请|麻烦|帮我)\s*/u, '')
    if (
      /^(?:(?:只)?(?:把|将).{1,90}|(?:第?[一二三四五六七八九十\d]+阶段|P\d+|这个任务|该任务))?(?:交给|委派给|委托给|分配给|交由|移交给)\s*dsh(?:$|\s*[：:]|\s*(?:来|负责)?(?:执行|实现|处理|完成|修改|修复|开发|做|落实))/iu.test(
        clause,
      ) ||
      /^(?:让|由|安排|叫)?\s*dsh\s*(?:来|负责)?(?:执行|实现|处理|完成|修改|修复|开发|做|落实)/iu.test(
        clause,
      ) ||
      /^(?:please )?(?:delegate|assign|hand off)\b.{0,100}\bto dsh\b/iu.test(
        clause,
      )
    )
      return { review: task === text, semantic: false }
  }
  if (
    /(?:交给|交由|委派|委托|分配|让|由|安排|负责|接手|交接|派给|delegate|assign|hand off).{0,80}dsh|dsh.{0,40}(?:接手|负责|来做|来改|处理|落实|搞定|take over)/iu.test(
      task,
    )
  )
    return { review: task === text, semantic: true }
}

function composerIntent(prompt, mode, session) {
  if (mode !== 'off') {
    const explicit = dshIntent(prompt)
    if (explicit) return explicit
  }
  // A follow-up is eligible only while the owning server still has its
  // short-lived clarification. A new command or discussion exits the flow.
  if (
    /^\s*\/|dsh|取消|先别|不要|不再|停止|暂不|换个话题|解释|讨论|等我|先不|如何|怎么|[?？]|\b(?:cancel|stop|never mind)\b/iu.test(
      prompt,
    )
  )
    return
  if (session?.awaitingDsh) return { ...session.awaitingDsh, continuing: true }
  const row = session?.handoff
  if (
    mode !== 'off' &&
    row?.direct &&
    ['passed', 'delivered'].includes(row.status) &&
    /^(?:请)?(?:按刚才的方式)?继续(?:执行|实现|做)?(?:第?[一二三四五六七八九十\d]+阶段|下一阶段|P\d+)[。！!]?$/iu.test(
      prompt.trim(),
    )
  )
    return { review: !!row.review, nextPhase: true }
}
