// Preloaded only in the disposable DSH process by test/browser.cjs. Cover
// Node clients which ignore the fixture's HTTP(S)_PROXY settings.
const { Socket } = require('node:net')
if (process.env.DSH_TEST_DATA_VOLUME === '1')
  require('./data-volume.cjs')(process.env.HOME)
const connect = Socket.prototype.connect
Socket.prototype.connect = function (...args) {
  const [address, host] = Array.isArray(args[0]) ? args[0] : args
  const target = typeof address === 'object' ? address.host : host
  if (
    typeof target === 'string' &&
    !['localhost', '127.0.0.1', '::1'].includes(target)
  ) {
    process.nextTick(() =>
      this.destroy(new Error('Browser tests are local only')),
    )
    return this
  }
  return connect.apply(this, args)
}
