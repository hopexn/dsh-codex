export async function installedPlugins(server, cwd) {
  const result = await server.call('plugin/installed', { cwds: [cwd] })
  const plugins = result.marketplaces
    .flatMap((m) => m.plugins)
    .filter(
      (p) =>
        p.installed &&
        p.availability !== 'DISABLED_BY_ADMIN' &&
        typeof p.id === 'string' &&
        /^[\w.-]+@[\w.-]+$/.test(p.id) &&
        p.enabled &&
        !p.disabledReason &&
        typeof p.name === 'string' &&
        /^[\w.-]+$/.test(p.name),
    )
    .map((p) => ({
      id: p.id,
      name: p.name,
      title: p.interface?.displayName || p.name,
      description: p.interface?.shortDescription || '',
    }))
  return plugins
}

// Never forward a path supplied by the browser. Resolve the selected ids
// against the plugins still enabled for this project, just before the turn.
export async function pluginMentions(server, cwd, ids, prompt) {
  if (!ids?.length) return []
  const enabled = await installedPlugins(server, cwd)
  const names = new Set(
    Array.from(prompt.matchAll(/\$([\w.-]+)/g), (match) => match[1]),
  )
  return enabled
    .filter((p) => ids.includes(p.id) && names.has(p.name))
    .map((p) => ({ type: 'mention', name: p.name, path: 'plugin://' + p.id }))
}
