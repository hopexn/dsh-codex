const assert = require('node:assert/strict')

async function checkButtonRow(scope, ...labels) {
  const buttons = labels.map((name) =>
    scope.getByRole('button', { name, exact: true }),
  )
  await buttons[0].click({ trial: true })
  // Measure in one frame, even while DSH is resizing its sidebar.
  const row = buttons.reduce((a, b) => a.or(b))
  const aligned = await row.evaluateAll((nodes, count) => {
    if (nodes.length !== count) return false
    let end = 0
    let center
    return nodes.every((button) => {
      const box = button.getBoundingClientRect()
      center ??= box.y + box.height / 2
      const fits = box.left >= end && box.right <= innerWidth
      end = box.right
      return (
        fits &&
        box.width > 0 &&
        box.height > 0 &&
        Math.abs(box.y + box.height / 2 - center) < 2 &&
        button.scrollWidth <= button.clientWidth + 1 &&
        button.scrollHeight <= button.clientHeight + 1
      )
    })
  }, labels.length)
  assert.ok(
    aligned,
    scope.page().viewportSize().width + 'px ' + labels.join(' / '),
  )
}

module.exports = { checkButtonRow }
