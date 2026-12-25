import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const client = readFileSync(
  new URL('../lib/client.js', import.meta.url),
  'utf8',
)
const picker = client.slice(
  client.indexOf('const recentKey ='),
  client.indexOf('function ProjectBar('),
)

test('project history intersects opened folders and sessions with currently allowed projects', () => {
  const data = {
    projects: ['/unused', '/old/project', '/new/project', '/selected'],
    list: [
      { project: '/new/project' },
      { project: '/removed' },
      { project: '/old/project' },
    ],
  }
  function displayed(value) {
    return Array.from(
      runInNewContext(picker + '\nopenedProjects(data,loadProjects())', {
        data,
        localStorage: { getItem: () => value },
      }),
    )
  }
  assert.deepEqual(
    displayed('["/selected","/removed","/old/project","/selected",5]'),
    ['/selected', '/old/project', '/new/project'],
  )
  assert.deepEqual(displayed('invalid'), ['/new/project', '/old/project'])
  data.list = []
  assert.deepEqual(displayed(null), [])
})
