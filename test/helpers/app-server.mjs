import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'

export function fixture(t, script = '') {
  const cwd = realpathSync(mkdtempSync(tmpdir() + '/dsh-rpc-'))
  const env = {
    HOME: cwd,
    CODEX_HOME: cwd,
    TMPDIR: cwd,
    PATH: process.env.PATH,
  }
  const executable = cwd + '/fixture.cjs'
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  if (script)
    writeFileSync(
      executable,
      `#!/usr/bin/env node
    const assert=require('node:assert/strict')
    assert.equal(process.argv[2],'app-server')
    const send=message=>console.log(JSON.stringify(message))
    let ready=false
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {id,method,params,error,result}=JSON.parse(line)
      const reply=result=>send({id,result})
      if(method==='initialize')return reply({})
      if(method==='initialized'){ready=true;return}
      assert.ok(ready)
      ${script}
    })`,
      { mode: 0o700 },
    )
  return { executable, cwd, env }
}

export async function localProvider(t, response, usage) {
  const opts = fixture(t)
  opts.executable = process.env.TEST_CODEX
  const requests = []
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/responses')
      return res.writeHead(404).end()
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    const n = requests.push(JSON.parse(body))
    const id = 'resp_' + n,
      text = await response(n)
    const fn = typeof text === 'object'
    const message = fn
      ? text
      : {
          type: 'message',
          id: 'msg_' + n,
          role: 'assistant',
          content: [{ type: 'output_text', text }],
        }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const event of [
      { type: 'response.created', response: { id } },
      {
        type: 'response.output_item.added',
        item: fn ? { ...message, arguments: '' } : { ...message, content: [] },
      },
      ...(fn ? [] : [{ type: 'response.output_text.delta', delta: text }]),
      { type: 'response.output_item.done', item: message },
      {
        type: 'response.completed',
        response: {
          id,
          status: 'completed',
          output: [message],
          ...(usage && { usage: usage(n) }),
        },
      },
    ])
      res.write(
        'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n',
      )
    res.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  writeFileSync(
    opts.cwd + '/config.toml',
    `model_provider = "fixture"
model = "gpt-5"
cli_auth_credentials_store = "file"
[model_providers.fixture]
name = "fixture"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
`,
  )
  return { opts, requests }
}
