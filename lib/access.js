// Existing session indexes use booleans. Only the explicit third value
// selects unrestricted access, never a truthy string from the request.
export function accessMode(write) {
  return write === 'full' ? 'full' : write === true
}

export function sandboxFor(write) {
  switch (accessMode(write)) {
    case 'full':
      return { mode: 'danger-full-access', type: 'dangerFullAccess' }
    case true:
      return { mode: 'workspace-write', type: 'workspaceWrite' }
    default:
      return { mode: 'read-only', type: 'readOnly' }
  }
}
