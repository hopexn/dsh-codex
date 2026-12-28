import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'

// Workspace directories moved from the entity to its default environment.
// An offline entry must not hide other registered projects.
export function workspaceDirectory(registry, item) {
  try {
    return typeof item?.path === 'string'
      ? item.path
      : registry.environments?.mainDirectory?.(item?.defaultEnvironmentId)
  } catch {
    return undefined
  }
}

export async function sessionLocation(registry, project) {
  // Let DSH choose by canonical path and registry order when several
  // workspaces have the same main directory. cwd alone does not attach a chat.
  const workspace = registry?.resolveByPath
    ? await registry.resolveByPath(project)
    : registry?.list().find((item) => {
        const path = workspaceDirectory(registry, item)
        try {
          return (
            typeof path === 'string' &&
            isAbsolute(path) &&
            realpathSync(path) === project
          )
        } catch {
          return false
        }
      })
  // Explicit project paths and detached worktrees may have no DSH workspace.
  return workspace ? { workspaceId: workspace.id } : { cwd: project }
}
