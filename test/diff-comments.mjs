import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

// DSH loads a single browser module with a private factory. Exercise its pure
// diff helpers without shipping a second copy or depending on a React build.
const source = readFileSync(
  new URL('../lib/client.js', import.meta.url),
  'utf8',
)
const helpers = source.slice(
  source.indexOf('function diffPath('),
  source.indexOf('function CommentEditor('),
)
const { splitDiff, compactHunks, diffSelection, sameSelection, commentPrompt } =
  runInNewContext(
    helpers +
      '\n({ splitDiff, compactHunks, diffSelection, sameSelection, commentPrompt })',
    { tr: (source) => source },
  )

const patch = [
  '--- a/lib/a.ts',
  '+++ b/lib/a.ts',
  '@@ -5,2 +5,3 @@',
  ' const keep = 1',
  '-old',
  '+first',
  '+second',
  '@@ -70 +71 @@',
  '-other',
  '+fixed',
  '--- a/lib/b.ts',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-gone',
].join('\n')
const [a, b] = splitDiff(patch)

test('diff comments distinguish old and new lines and normalize reversed ranges', () => {
  const selection = diffSelection(a, 4, 2)
  assert.equal(selection.range, '旧 6 → 新 6–7')
  assert.equal(selection.excerpt, '-old\n+first\n+second')
  assert.equal(diffSelection(a, 1, 1).range, '新 5')
  assert.equal(diffSelection(a, 3, 4).range, '新 6–7')
  assert.equal(diffSelection(b, 1, 1).range, '旧 1')
  assert.equal(
    diffSelection(a, 2, 6),
    undefined,
    'skip hidden lines between hunks',
  )
  assert.equal(diffSelection(a, 0, 1), undefined, 'no comments on headers')
  assert.equal(diffSelection(a, 2, 99), undefined)
})

test('a refreshed diff only highlights unchanged comment locations', () => {
  const comment = diffSelection(a, 2, 4)
  assert.ok(sameSelection(a, comment))
  assert.ok(!sameSelection(b, comment))
  assert.ok(
    !sameSelection(splitDiff(patch.replace('first', 'newer'))[0], comment),
  )
  assert.ok(
    !sameSelection(splitDiff(patch.replace('+5,3', '+6,3'))[0], comment),
  )
  assert.ok(!sameSelection(splitDiff(patch.split('+first')[0])[0], comment))
})

test('one draft includes multiple files and turns in the original review order', () => {
  const result = commentPrompt([
    {
      ...diffSelection(a, 2, 4),
      sourceKey: 'key1',
      turnId: 'turn1',
      text: 'Check A',
    },
    {
      ...diffSelection(b, 1, 1),
      sourceKey: 'key2',
      turnId: 'turn2',
      text: 'Check B',
    },
    { ...diffSelection(a, 6, 7), sourceKey: 'workspace', text: 'Check C' },
  ])
  assert.match(result, /1\. lib\/a\.ts · 旧 6 → 新 6–7 · 轮次 turn1/)
  assert.match(result, /2\. lib\/b\.ts · 旧 1 · 轮次 turn2/)
  assert.match(result, /3\. lib\/a\.ts · 旧 70 → 新 71 · 工作区/)
  assert.match(result, /-old\n    \+first\n    \+second\n批注：Check A/)
  assert.match(result, /Check A[\s\S]+Check B[\s\S]+Check C/)
  assert.doesNotMatch(result, /const keep|key1|key2/)
})

test('oversized excerpts show both ends and indicate omitted code', () => {
  const file = splitDiff(patch.replace('first', 'start' + 'X'.repeat(5000)))[0]
  const selection = diffSelection(file, 3, 4)
  assert.ok(selection.truncated)
  assert.ok(selection.excerpt.length <= 1600)
  assert.match(selection.excerpt, /^\+start[\s\S]+已省略[\s\S]+\+second$/)
})

test('compact preview keeps hunk boundaries and skips incomplete or metadata-only patches', () => {
  const chunks = compactHunks(a)
  assert.equal(chunks.length, 2)
  assert.equal(chunks[0].oldText, 'const keep = 1\nold\n')
  assert.equal(chunks[0].newText, 'const keep = 1\nfirst\nsecond\n')
  assert.equal(chunks[1].oldText, 'other\n')
  assert.equal(chunks[1].newText, 'fixed\n')
  assert.equal(compactHunks(b)[0].newText, '')
  assert.equal(compactHunks(splitDiff(patch.split('+second')[0])[0]), null)
  assert.equal(compactHunks(splitDiff('Binary files a and b differ')[0]), null)
  assert.equal(
    compactHunks(splitDiff(patch.replace('first', 'a'.repeat(25000)))[0]),
    null,
  )
})
