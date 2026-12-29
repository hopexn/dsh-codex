import { validCommit } from './changes.js'
import { serverFilesAllowed } from './reply-files.js'

// Browser attachments never become host paths. Only inline image inputs go to
// the app-server. Limit the whole message, including image-only follow-ups.
const maxBytes = 5 * 1024 * 1024
function validImage(url, remaining) {
  if (typeof url !== 'string' || url.length > 64 + Math.ceil(remaining / 3) * 4)
    throw Error('图片合计不能超过 5 MiB')
  const match =
    /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url)
  if (!match) throw Error('仅支持 PNG、JPEG 和 WebP 图片')
  const [, mime, data] = match
  const bytes = Buffer.from(data, 'base64')
  if (bytes.length > remaining) throw Error('图片合计不能超过 5 MiB')
  const header = bytes.subarray(0, 12).toString('hex')
  const valid =
    mime === 'png'
      ? header.startsWith('89504e470d0a1a0a')
      : mime === 'jpeg'
        ? header.startsWith('ffd8ff')
        : header.startsWith('52494646') && header.endsWith('57454250')
  if (!valid || bytes.length < 12 || bytes.toString('base64') !== data)
    throw Error('无效图片，请重新添加')
  return remaining - bytes.length
}

export function validateInput(
  {
    prompt,
    images = [],
    pluginIds,
    command,
    baseBranch,
    commit,
    approvals,
    fast,
  },
  legacy,
) {
  if (!Array.isArray(images) || images.length > 4)
    throw Error('每条消息最多添加 4 张图片')
  if (legacy && (images.length || fast !== undefined || approvals))
    throw Error('兼容模式不支持图片、Fast 或交互审批')
  if (images.length && command && command !== 'plan')
    throw Error('仅普通消息和计划可带图片')
  images.reduce((remaining, url) => validImage(url, remaining), maxBytes)
  if (
    typeof prompt !== 'string' ||
    (!prompt.trim() && !images.length) ||
    prompt.length > 32000
  )
    throw Error('请输入 1–32000 字符或添加图片')
  if (
    pluginIds !== undefined &&
    (!Array.isArray(pluginIds) ||
      pluginIds.length > 128 ||
      pluginIds.some((id) => typeof id !== 'string' || id.length > 256))
  )
    throw Error('无效插件引用')
  if (
    (approvals !== undefined && typeof approvals !== 'boolean') ||
    (fast !== undefined && typeof fast !== 'boolean')
  )
    throw Error('无效的运行选项')
  if (
    commit !== undefined &&
    (legacy ||
      command !== 'review' ||
      baseBranch !== undefined ||
      !validCommit(commit))
  )
    throw Error('请指定一个 7–64 位的提交哈希，不能同时指定分支。')
  if (
    baseBranch !== undefined &&
    (command !== 'review' ||
      typeof baseBranch !== 'string' ||
      !/^[\p{L}\p{N}_][\p{L}\p{N}_./-]{0,200}$/u.test(baseBranch) ||
      baseBranch.includes('..'))
  )
    throw Error('无效的审查基准分支')
}

export function visibleInput({ prompt, images }) {
  return {
    kind: '你',
    text: prompt.trim() ? prompt : '图片',
    ...(images?.length && { imageCount: images.length }),
  }
}

// Do not send the DSH owner, job registry handle or internal turn binding to
// panel clients. The latest delegated turn can differ from the current turn.
export function publicDelegation(s) {
  const row = s.delegations?.at(-1)
  if (row) return { taskId: row.taskId, kind: row.kind, status: row.status }
}

// Expose only the selected session's volatile state, never its queued images.
export function liveState(s) {
  return {
    delegation: publicDelegation(s),
    serverFiles: serverFilesAllowed(s),
    runId: s.runId,
    ...(s.planning && { planning: true }),
    awaitingDsh: s.awaitingDsh && {
      turnId: s.awaitingDsh.turnId,
      review: s.awaitingDsh.review,
      semantic: s.awaitingDsh.semantic,
    },
    canSteer: s.canSteer,
    busyWrite: s.busyWrite,
    approvals: s.approvals,
    plan: s.plan,
    timeline: s.timelineUnavailable ? null : s.timeline,
    requests: s.requests || [],
    agents: s.agents || [],
    goal: s.goal,
    diagnostic: s.liveDiagnostic,
    fast: s.fast,
    queuePaused: !!s.queuePaused,
    queue: (s.queue || []).map(({ id, input, steering }) => ({
      id,
      prompt: input.prompt,
      imageCount: input.images?.length || 0,
      command: input.command,
      steering: !!steering,
    })),
  }
}
