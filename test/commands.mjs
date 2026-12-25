import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { forkThread, readCommand, renameThread } from '../lib/commands.js'

function fixture(t) {
  const root = realpathSync(mkdtempSync(tmpdir() + '/codex commands-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cwd = root + '/project'
  mkdirSync(cwd)
  const env = { HOME: root, CODEX_HOME: root, PATH: process.env.PATH }
  const executable = root + '/codex'
  const options = { executable, env, cwd }
  const git = (...args) => execFileSync('git', args, { cwd: root, env })
  return { root, cwd, env, options, git }
}

test('workspace diff combines staged, unstaged and non-ignored new files only inside the selected project', async (t) => {
  const { root, cwd, options, git } = fixture(t)
  git('init', '-q')
  writeFileSync(root + '/outside.txt', 'outside\n')
  writeFileSync(cwd + '/a.txt', 'before\n')
  writeFileSync(cwd + '/b.txt', 'before\n')
  writeFileSync(cwd + '/.gitignore', 'hidden.*\n')
  git('add', '.')
  git(
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-qm',
    'initial',
  )
  assert.deepEqual(await readCommand('diff', options), {
    diff: '',
    truncated: false,
  })
  writeFileSync(root + '/outside.txt', 'outside-private')
  writeFileSync(root + '/new.txt', 'outside-private')
  writeFileSync(cwd + '/a.txt', 'staged\n')
  git('add', '.')
  writeFileSync(cwd + '/b.txt', 'unstaged\n')
  writeFileSync(cwd + '/hidden.env', 'private-key')
  writeFileSync(cwd + '/--new file.txt', 'untracked\n')
  const index = readFileSync(root + '/.git/index')
  const { diff, truncated } = await readCommand('diff', options)
  assert.equal(truncated, false)
  assert.match(diff, /\+staged\n/)
  assert.match(diff, /\+unstaged\n/)
  assert.match(diff, /\+untracked\n/)
  assert.match(diff, /diff --git a\/a\.txt b\/a\.txt/)
  assert.doesNotMatch(diff, /private|outside|project\/|hidden\.env/)
  assert.deepEqual(readFileSync(root + '/.git/index'), index)
})

test('diff supports unborn branches and avoids filters, symlinks and oversized outputs', async (t) => {
  const { root, cwd, options, git } = fixture(t)
  await assert.rejects(readCommand('diff', options), /无法读取工作区差异/)
  git('init', '-q')
  writeFileSync(cwd + '/a.txt', 'staged before first commit\n')
  git('add', '.')
  writeFileSync(cwd + '/a.txt', 'edited after staging\n')
  writeFileSync(cwd + '/.gitattributes', '*.txt filter=fixture diff=fixture\n')
  git('config', 'filter.fixture.clean', 'tee invoked')
  git('config', 'diff.fixture.command', 'touch invoked')
  git('config', 'diff.fixture.textconv', 'touch invoked')
  writeFileSync(root + '/private', 'private contents')
  symlinkSync(root + '/private', cwd + '/linked')
  writeFileSync(cwd + '/too-big.txt', 'private'.repeat(60000))
  const result = await readCommand('diff', options)
  assert.match(result.diff, /\+edited after staging/)
  assert.doesNotMatch(result.diff, /private|linked|too-big/)
  assert.equal(result.truncated, true)
  assert.equal(existsSync(root + '/invoked'), false)
  assert.equal(existsSync(cwd + '/invoked'), false)
  writeFileSync(cwd + '/a.txt', 'a\n'.repeat(250000))
  const large = await readCommand('diff', options)
  assert.equal(large.truncated, true)
  assert.ok(large.diff.startsWith('diff --git '))
  assert.ok(large.diff.length <= 300000)
})

function mockCli(t) {
  const { options } = fixture(t)
  writeFileSync(
    options.executable,
    `#!/usr/bin/env node
    if(process.argv[2]!=='app-server') process.exit(1)
    const cwd=process.cwd(), fail=process.env.FAIL
    const stream=require('node:readline').createInterface({input:process.stdin})
    let verified=false
    stream.on('line',line=>{
      const {method,id,params}=JSON.parse(line)
      const send=result=>console.log(JSON.stringify({id,result}))
      if(method==='initialize')return send({})
      if(method==='initialized')return
      if(fail==='raw')return console.log(JSON.stringify({id,error:{message:'private CLI error'}}))
      if(method==='plugin/installed' && params.cwds.join('')===cwd)return send({marketplaces:[{plugins:[
        {installed:true,enabled:true,id:'docs@local',name:'docs',interface:{displayName:'Docs',shortDescription:'Read docs'},source:'private'},
        {installed:true,enabled:false,name:'off'}, {installed:false,enabled:true,name:'missing'}
      ]}]})
      if(method==='skills/list' && params.cwds.join('')===cwd)return send({data:[
        {cwd:'/other',skills:[{name:'private'}]},
        {cwd,skills:[{name:'example',description:'Use example',path:'private',enabled:true},
          {name:'disabled',enabled:false},null,{}],errors:[{message:'private'}]}
      ]})
      if(method==='config/read' && params.cwd===cwd)return send({config:{
        mcp_servers:{docs:{url:'private URL',http_headers:{token:'private'}},
          local:{command:'private path',env:{token:'private'},enabled:false}},
        other:'private'
      }})
      if(method==='fuzzyFileSearch' && params.query==='file' && params.roots.join('')===cwd){
        const file={root:cwd,match_type:'file',path:'src/file.js'}
        return send({files:[file,file,
          {...file,path:cwd+'/src/file.js'},
          {...file,root:'/other',path:'hidden.txt'},
          {...file,path:'src',match_type:'directory'},
          {...file,path:'missing.txt'},
          {...file,path:'.git/file'},
          {...file,path:'../codex'},
          {...file,path:'linked-file'},
          {...file,path:'linked-dir/file.js'}
        ]})
      }
      if(method==='thread/read' && params.threadId==='original' && !params.includeTurns){
        verified=true
        return send({thread:{id:'original',cwd:fail==='source'?'/other':cwd}})
      }
      if(!verified || params.threadId!=='original')process.exit(2)
      if(method==='thread/name/set' && params.name==='新标题')return send({})
      if(method==='thread/fork' && params.cwd===cwd && params.approvalPolicy==='never' && params.excludeTurns){
        const type={'danger-full-access':'dangerFullAccess','workspace-write':'workspaceWrite','read-only':'readOnly'}[params.sandbox]
        return send({thread:{id:fail==='same'?'original':'new-fork',cwd,forkedFromId:'original'},
          cwd:fail==='target'?'/other':cwd,approvalPolicy:'never',sandbox:{type:fail==='sandbox'?'dangerFullAccess':type}})
      }
      process.exit(3)
    })
  `,
    { mode: 0o700 },
  )
  return options
}

test('skills are scoped to cwd and MCP displays only server names and enabled flags', async (t) => {
  const options = mockCli(t)
  assert.deepEqual(await readCommand('skills', options), {
    skills: [
      { name: 'example', description: 'Use example', enabled: true },
      { name: 'disabled', description: '', enabled: false },
    ],
  })
  assert.deepEqual(await readCommand('mcp', options), {
    servers: [
      { name: 'docs', enabled: true },
      { name: 'local', enabled: false },
    ],
  })
  assert.deepEqual(await readCommand('plugins', options), {
    plugins: [
      {
        id: 'docs@local',
        name: 'docs',
        title: 'Docs',
        description: 'Read docs',
      },
    ],
  })
  await assert.rejects(readCommand('unknown', options), /无效指令/)
  options.env.FAIL = 'raw'
  await assert.rejects(readCommand('mcp', options), /无法读取 MCP 服务配置/)
})

test('mention returns existing project files and skips symlinks, foreign roots and Git metadata', async (t) => {
  const options = mockCli(t)
  const { cwd } = options
  mkdirSync(cwd + '/src')
  mkdirSync(cwd + '/.git')
  writeFileSync(cwd + '/src/file.js', '')
  writeFileSync(cwd + '/hidden.txt', '')
  writeFileSync(cwd + '/.git/file', '')
  symlinkSync(options.executable, cwd + '/linked-file')
  symlinkSync(cwd + '/src', cwd + '/linked-dir')
  const search = (query) => readCommand('mention', { ...options, query })
  assert.deepEqual(await search(''), { files: [] })
  assert.deepEqual(await search(' file '), { files: ['src/file.js', 'src/'] })
  await assert.rejects(search('a'.repeat(257)), /256/)
})

test('native rename and fork validate the original thread, project and sandbox', async (t) => {
  const options = mockCli(t)
  await renameThread(options, 'original', '新标题')
  for (const write of [false, true, 'full']) {
    assert.equal(await forkThread(options, 'original', write), 'new-fork')
  }
  for (const fail of ['target', 'same', 'sandbox', 'source']) {
    options.env.FAIL = fail
    await assert.rejects(
      forkThread(options, 'original', false),
      /无法在当前项目和权限下创建会话分支/,
    )
  }
  await assert.rejects(
    renameThread(options, 'original', '新标题'),
    /无法重命名当前会话/,
  )
})
