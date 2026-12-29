import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { linkSync, mkdirSync, symlinkSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { fixture } from './helpers/app-server.mjs'
import mountData from './helpers/data-volume.cjs'
import { accessReplyFile, replyFiles } from '../lib/reply-files.js'
import { turnRecorder } from '../lib/transcript.js'
import { olderTurns, restore } from '../lib/history.js'
import { createService } from '../lib/index.js'

const link = 'sandbox:/mnt/data/realtime_gt_v19.xlsx'
test('only settled assistant messages expose handles, preserving all original text and locations', () => {
  const session = { project: '/project', messages: [], commandCount: 0 }
  const record = turnRecorder(session, true)
  const complete = (item) => record('item/completed', { turnId: 'turn', item })
  complete({ id: 'u', type: 'userMessage', content: [{type:'text',text:link}] })
  complete({ id: 'ac', type: 'agentMessage', phase: 'commentary', text: link })
  complete({ id: 'p', type: 'plan', text: link })
  complete({ id: 'cmd', type: 'commandExecution', command: 'echo', aggregatedOutput:link })
  record('item/agentMessage/delta',{itemId:'a', delta:link})
  assert.ok(session.messages.every(m => !m.files))
  const text = [
    '📈 [表格](' + link + ') [另一处](' + link + ')',
    '原路径：' + link + '。',
    '`sandbox:/mnt/data/归档/表%20格.xlsx`',
    '[实际路径](/project/outputs/最终版(新).xlsx)',
    '[简报](<outputs/工作 简报.pdf>)',
    '![图片](sandbox:/mnt/data/image.png)',
    'outputs/analysis.csv',
    '[位置](sum.js#L6) [简介](README.md) [远端](https://host.invalid/other.xlsx)',
    '```text', link, 'sandbox:/mnt/data/example.pdf', '```',
    '~~~', 'outputs/example.tsv', '~~~',
  ].join('\n')
  complete({ id:'a',type:'agentMessage',phase:'final_answer',text })
  const answer = session.messages.at(-1)
  assert.equal(answer.text, text)
  assert.deepEqual(answer.files.map(f=>[f.path,!!f.sandbox]), [
    ['realtime_gt_v19.xlsx',true],['归档/表 格.xlsx',true],
    ['outputs/最终版(新).xlsx',false],['outputs/工作 简报.pdf',false],
    ['image.png',true],['outputs/analysis.csv',false],
  ])
  assert.equal(new Set(answer.files.map(f=>f.id)).size, answer.files.length)
  assert.deepEqual(answer.files[0].links.map(([start,n])=>text.slice(start,start+n)),[link,link])
  assert.equal(replyFiles('[x](sandbox:/mnt/data/x.xlsx)', '/mnt/data')[0].sandbox, undefined)
  assert.equal(replyFiles(Array.from({length:200},(_,i)=>'[x](outputs/'+i+'.xlsx)').join(' '),'/project').length, 16)
})

test('malformed, foreign, hidden and credential-like targets never become download handles', () => {
  for (const target of [
    '/project2/file.xlsx','/project/../file.xlsx','/project//file.xlsx',
    'sandbox://mnt/data/file.xlsx','sandbox:/etc/file.xlsx','sandbox:/mnt/data/.hidden.xlsx',
    'sandbox:/mnt/data/../a.xlsx','sandbox:/mnt/data/..%2Fa.xlsx',
    'sandbox:/mnt/data/%252e%252e/file.xlsx','sandbox:/mnt/data/%2Fetc/file.xlsx',
    'sandbox:/mnt/data/file.xlsx?new=true','sandbox:/mnt/data/evil%00.xlsx',
    'sandbox:/mnt/data/a%5Cb.xlsx','sandbox:/mnt/data/a%ZZ.xlsx','sandbox:/mnt/data/.git/config.xlsx',
    'sandbox:/mnt/data/credentials.xlsx','sandbox:/mnt/data/foo%0D%0A.xlsx',
    'sandbox:/mnt/data/bad\u202exlsx.exe','outputs/active.html','outputs/malware.command',
    'javascript:foo.xlsx','https://host.invalid/x.xlsx','file:///outside/a.xlsx',
    'file:///mnt/data/a.xlsx','FILE:///mnt/data/a.xlsx','data:text/plain,outputs/a.csv','//other/a.xlsx',
  ]) assert.equal(replyFiles('[x]('+target+')','/project'),undefined,target)
})

test('only a full-access local chat can check and open the exact server file from a reply',
  { skip: process.platform === 'win32' }, async (t) => {
    const opts = fixture(t)
    const { cwd: root } = opts
    const cwd = root + '/project'
    t.after(mountData(root))
    const relative = '共享/数据 表.xlsx'
    const path = '/mnt/data/' + relative
    const copy = 'outputs/' + relative
    const files = replyFiles('[原件](sandbox:/mnt/data/共享/数据%20表.xlsx) `' + path + '`', cwd)
    assert.equal(files.length, 1)
    const session = { project: cwd, messages: [{ files }], write: 'full' }
    const read = (operation, extra = {}) => accessReplyFile({ ...opts, cwd }, session, {
      fileId: files[0].id, operation, ...extra,
    })
    for (const dir of [root + '/mnt/data/共享', cwd + '/outputs/共享'])
      mkdirSync(dir, { recursive: true })
    writeFileSync(root + path, 'server')
    writeFileSync(cwd + '/' + copy, 'copy')
    const projectOnly = { files: [{ path: copy, size: 4 }] }
    const server = { path, size: 6, server: true }
    assert.deepEqual(await read('find'), projectOnly)
    assert.deepEqual(await read('find', { includeServer: true }), { ...projectOnly, server })
    assert.deepEqual(await read('preview', { path }), server)
    assert.equal((await read('download', { path })).bytes.toString(), 'server')
    assert.equal((await read('download', { path: copy })).bytes.toString(), 'copy')
    for (const other of ['/etc/example.xlsx', '/mnt/data/数据 表.xlsx', path + '/..', 'sandbox:' + path])
      await assert.rejects(read('download', { path: other }))
    for (const write of [false, true, 'true', 'danger-full-access', undefined]) {
      session.write = write
      assert.deepEqual(await read('find', { includeServer: true }), projectOnly)
      await assert.rejects(read('preview', { path }))
      await assert.rejects(read('download', { path, write: 'full', includeServer: true }))
    }
    session.write = 'full'
    session.delegations = [{ taskId: 'delegated' }]
    await assert.rejects(read('download', { path }))
    delete session.delegations
    session.cloud = 'cloud'
    await assert.rejects(read('download', { path }))
    delete session.cloud
    const pending = read('download', { path })
    session.write = false
    await assert.rejects(pending)
    session.write = 'full'
    unlinkSync(root + path)
    symlinkSync(cwd + '/' + copy, root + path)
    assert.deepEqual(await read('find', { includeServer: true }), projectOnly)
    await assert.rejects(read('download', { path }))
    unlinkSync(root + path)
    linkSync(cwd + '/' + copy, root + path)
    await assert.rejects(read('preview', { path }))
    unlinkSync(root + path)
    await assert.rejects(read('download', { path }))
  },
)

test('project copies are explicit bounded choices, including plain folders, and revalidated on every use', async (t) => {
  const opts = fixture(t)
  const cwd = opts.cwd + '/workspace'
  const files = replyFiles('sandbox:/mnt/data/dir/report.xlsx',cwd)
  const session = { project:cwd, messages:[{ files }] }
  const read = (operation, path, overrides) => accessReplyFile({...opts,cwd},session,{fileId:files[0].id,operation,path,...overrides})
  for(const prefix of ['outputs/','mnt/data/','']){
    mkdirSync(cwd+'/'+prefix+'dir',{recursive:true})
    writeFileSync(cwd+'/'+prefix+'dir/report.xlsx',Buffer.from([0,1,2,3]))
  }
  writeFileSync(cwd+'/report.xlsx','unrelated basename')
  const results = await read('find')
  assert.deepEqual(results.files.map(f=>f.path),['outputs/dir/report.xlsx','mnt/data/dir/report.xlsx','dir/report.xlsx'])
  assert.deepEqual(await read('preview','dir/report.xlsx'),{path:'dir/report.xlsx',size:4})
  assert.deepEqual((await read('download','dir/report.xlsx')).bytes,Buffer.from([0,1,2,3]))
  for (const path of ['report.xlsx','dir/../report.xlsx','/mnt/data/dir/report.xlsx','dir/new.xlsx',null,[]])
    await assert.rejects(read('download',path))
  await assert.rejects(read('download','dir/report.xlsx',{fileId:'forged'}))
  await assert.rejects(read('other','dir/report.xlsx'))
  session.cloud='remote'
  await assert.rejects(read('find'))
  delete session.cloud
  unlinkSync(cwd+'/dir/report.xlsx')
  symlinkSync(cwd+'/report.xlsx',cwd+'/dir/report.xlsx')
  await assert.rejects(read('download','dir/report.xlsx'))
  assert.equal((await read('find')).files.length,2)
})

test('links, ignored files, oversize files and sensitive text are blocked for preview and original downloads', async (t)=>{
  const opts=fixture(t)
  const {cwd,env}=opts
  const git=(...args)=>execFileSync('git',args,{cwd,env})
  git('init','-q')
  mkdirSync(cwd+'/outputs')
  const write=(path,value='example')=>writeFileSync(cwd+'/'+path,value)
  write('outputs/ignored.xlsx')
  git('add','outputs/ignored.xlsx')
  write('.gitignore','ignored.xlsx\n*.zip\n')
  write('outputs/ignored.zip')
  write('outputs/large.xlsx')
  truncateSync(cwd+'/outputs/large.xlsx',64*1024*1024+1)
  write('outputs/notes.txt','api_key="sensitive-example"')
  write('outputs/records.csv','Bearer abcdefghijklmnopqrstuvwxyz')
  write('outputs/invalid.tsv',Buffer.from([255,0,1]))
  write('outputs/target.xlsx')
  symlinkSync(cwd+'/outputs',cwd+'/alias')
  symlinkSync(cwd+'/outputs/target.xlsx',cwd+'/outputs/link.xlsx')
  linkSync(cwd+'/outputs/target.xlsx',cwd+'/outputs/hard.xlsx')
  mkdirSync(cwd+'/outputs/folder.xlsx')
  for (const path of ['outputs/ignored.xlsx','outputs/ignored.zip','outputs/large.xlsx','outputs/notes.txt','outputs/records.csv','outputs/invalid.tsv','outputs/link.xlsx','outputs/hard.xlsx','alias/target.xlsx','outputs/folder.xlsx']) {
    const files=replyFiles('[x]('+path+')',cwd)
    const session={project:cwd,messages:[{files}]}
    for(const operation of ['preview','download'])
      await assert.rejects(accessReplyFile(opts,session,{fileId:files[0].id,operation,path}),path)
  }
})

test('history and older pages obtain file handles without persisting bytes or enabling cloud reads', async (t) => {
  const opts = fixture(t,`
    const thread={cwd:process.cwd(),id:'thread-test'}
    if(method==='thread/list') return reply({data:[thread]})
    if(method==='thread/turns/list') return reply({data:[{
      id:'turn-test',status:'completed',items:[{type:'agentMessage',id:'answer',text:'[File](result.csv)'}]
    }]})
  `)
  writeFileSync(opts.cwd+'/result.csv','id,count\n1,77')
  const session={thread:'thread-test',project:opts.cwd}
  await restore(opts,session)
  const {messages}=await olderTurns(opts,session,'before')
  assert.notEqual(messages[0].files[0].id,session.messages[0].files[0].id)
  assert.doesNotMatch(JSON.stringify(session),/1,77/)
  for (const item of [...messages,...session.messages]){
    const result=await accessReplyFile(opts,session,{fileId:item.files[0].id,operation:'download',path:'result.csv'})
    assert.equal(result.bytes.toString(),'id,count\n1,77')
  }
})

test('the DSH API binds downloads to the selected session and registered project and preserves byte content', async (t) => {
  const { executable, cwd: project } = fixture(t)
  writeFileSync(executable, `#!/bin/sh
cat > /dev/null
echo '{"type":"thread.started","thread_id":"01987654-1234-1234-1234-123456789abc"}'
echo '{"type":"item.completed","item":{"type":"agent_message","text":"[File](outputs/中文%20表.xlsx)"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'
`, { mode:0o700 })
  let registered=true
  const service=createService({executable,transport:'exec'}, {list:()=>registered?[{path:project}]:[]})
  t.after(()=>service.dispose())
  const name='outputs/中文 表.xlsx'
  const bytes=Buffer.from([80,75,3,4,0,255,80,75])
  mkdirSync(project+'/outputs')
  writeFileSync(project+'/'+name,bytes)
  const call=(id,body,headers={})=>service.fetch(new Request('http://localhost/api/codex?id='+id,body?{
    method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body),
  }:{}))
  const run=async()=>{
    const {id}=await (await call('',{action:'run',project,prompt:'Export'})).json()
    assert.ok(id)
    for(let i=0;i<120;i++){
      const state=await (await call(id)).json()
      if (!state.busy) return {id,fileId:state.messages.at(-1).files[0].id}
      await wait(20)
    }
    assert.fail('turn did not finish')
  }
  const a=await run(), b=await run()
  const action = { action:'replyFile', project, fileId:a.fileId, operation:'download', path:name }
  const response=await call(a.id,action)
  assert.equal(response.status,200)
  assert.equal(response.headers.get('content-type'),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  assert.equal(response.headers.get('content-disposition'),"attachment; filename*=UTF-8''"+encodeURIComponent('中文 表.xlsx'))
  assert.equal(response.headers.get('cache-control'),'no-store')
  assert.equal(response.headers.get('x-content-type-options'),'nosniff')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes)
  assert.equal((await call(a.id,action,{origin:'https://another.invalid'})).status,403)
  for(const [id,body] of [[a.id,{...action,project:'/'}],[b.id,action],[a.id,{...action,fileId:b.fileId}],[a.id,{...action,path:'other.xlsx'}],['',action]]){
    const rejected=await call(id,body)
    assert.equal(rejected.status,404)
    assert.ok(!(await rejected.text()).includes(project))
  }
  registered=false
  assert.equal((await call(a.id,action)).status,404)
})
