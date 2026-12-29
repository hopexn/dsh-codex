// Map the DSH process's /mnt/data reads into the disposable fixture. The
// physical root is never obtained from a browser request or a plugin option.
const fs = require('node:fs/promises')
const { syncBuiltinESMExports } = require('node:module')

module.exports = function mountData(home) {
  const actual = {}
  const volume = (path) => typeof path === 'string' && /^\/mnt(?:\/|$)/.test(path)
  for (const key of ['realpath', 'lstat', 'stat', 'open', 'readFile', 'access']) {
    actual[key] = fs[key]
    fs[key] = async (path, ...args) => {
      if (!volume(path)) return actual[key](path, ...args)
      const result = await actual[key](home + path, ...args)
      if (key === 'realpath' && result.startsWith(home + '/mnt/'))
        return result.slice(home.length)
      return result
    }
  }
  syncBuiltinESMExports()
  return () => {
    Object.assign(fs, actual)
    syncBuiltinESMExports()
  }
}
