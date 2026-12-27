import { visiblePath, visibleText } from './source.js'

// The caller can select only a recorded host event and its file index. Paths
// and comparison contents always come from the same live host snapshot.
export function rememberChange(row, event) {
  const {
    seq,
    data: { turn },
  } = event
  if (!Number.isSafeInteger(seq) || !Number.isSafeInteger(turn)) return
  row.changeRefs = [
    ...(row.changeRefs || []).filter((ref) => ref.turn !== turn),
    { seq, turn },
  ]
    .sort((a, b) => a.turn - b.turn)
    .slice(-12)
}

export async function executionDiff(service, s, { seq, index }, signal) {
  const row = s.handoff
  const ref = row?.changeRefs?.find((r) => r.seq === seq)
  const summary = ref && service?.summary?.(row.sessionId, seq)
  if (
    !summary ||
    summary.turn !== ref.turn ||
    summary.cwd !== s.project ||
    !Array.isArray(summary.files)
  )
    throw Error('本轮差异不可用，请在 DSH 中查看执行详情。')
  if (index === undefined) {
    const files = []
    for (const [i, file] of summary.files.slice(0, 150).entries()) {
      if (!visiblePath(file.path)) continue
      const { path, added, deleted, binary, oversized } = file
      files.push({ index: i, path, added, deleted, binary, oversized })
    }
    return { files, hidden: summary.total > files.length }
  }
  const path =
    Number.isSafeInteger(index) &&
    index >= 0 &&
    index < 150 &&
    summary.files[index]?.path
  if (!visiblePath(path)) throw Error('文件不可预览')
  const diff = await service.diff(row.sessionId, seq, index, signal)
  if (!diff || diff.path !== path || diff.kind !== 'text')
    throw Error('文件不可预览')
  let patch = '--- a/' + path + '\n+++ b/' + path + '\n'
  for (const h of diff.hunks) {
    patch +=
      '@@ -' +
      h.oldStart +
      ',' +
      h.oldLines +
      ' +' +
      h.newStart +
      ',' +
      h.newLines +
      ' @@\n'
    patch += h.lines.join('\n') + '\n'
    if (patch.length > 300000) throw Error('文件不可预览')
  }
  if (!visibleText(patch) || Buffer.byteLength(patch) > 300000)
    throw Error('文件不可预览')
  return { patch, coarse: diff.coarse }
}
