import './isolated-shelf.mjs'
import { family, coach, stubRuntime, sampleLesson } from './guide-fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepare, lessonFingerprint } from '../lessons.mjs'
import { studio } from '../server.mjs'
import { apiModel, configuration, openAIModel } from '../providers.mjs'
import { candidates, tools } from '../catalog.mjs'
import { createShelf, formatBookMarkdown } from '../shelf.mjs'
import { validateTTSConfig } from '../tts.mjs'
import { qrMatrix, qrSvg } from '../qr.mjs'
const img =
  'data:image/jpeg;base64,' +
  (await readFile(new URL('../public/images/sock2.jpg', import.meta.url), 'base64'))
const base = {
  provider: 'codex',
  model:'codex-test',
  mode: 'book',
  level: 1,
  reply: 1,
  style: 'detail',
  ageMonths: 44,
  images: [img],
}
const modelPage = (number) => ({
  number,
  original: '',
  coach: coach(),
  script: 'Look at the bear.',
  title: '玩具熊',
  details: [{ label: '玩具熊', line: 'A soft bear.' }],
  question: 'Can you find the bear?',
  yes: 'There it is!',
  no: 'Right here.',
  bridge: 'What else?',
  hint: '指一下。',
})
const outline = {
  family,
  summary: '找一找。',
  goal: '指一指。',
  beats: [{ number: 1, title: '找', tip: '先找熊。' }],
  words: ['A toy.'],
}
test('本机 Agent 适配器注册表区分 CodeBuddy CLI 和 WorkBuddy 桌面端', async () => {
  assert.equal(tools.buddy.name, 'CodeBuddy CLI')
  assert.equal(tools.buddy.transport, 'claude-stream-json')
  assert.equal(tools['workbuddy-desktop'].transport, 'desktop-bridge')
  const desktop = await candidates('workbuddy-desktop')
  assert.equal(desktop.status, 'bridge_unavailable')
  assert.match(desktop.message, /无法直接使用 WorkBuddy 桌面端登录/)
})
test('上传入口同时接受图片和 PDF，并提供 PDF.js 资源', async (t) => {
  const server = studio({ initial: { provider: 'codex', model: 'codex-test' }, verify: async () => {} })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const page = await fetch(url + '/')
  const html = await page.text()
  assert.match(html, /accept="image\/\*,application\/pdf,\.pdf"/)
  assert.doesNotMatch(html, /id="camera"/)
  assert.match(page.headers.get('content-security-policy'), /worker-src 'self'/)
  assert.equal((await fetch(url + '/vendor/pdf.mjs')).status, 200)
  assert.equal((await fetch(url + '/vendor/pdf.worker.mjs')).status, 200)
})
test('长书先看完所有页，跨批保留页序、故事线索及前一页', async () => {
  const seen = []
  const result = await prepare(
    { ...base, images: Array(9).fill(img) },
    async ({ prompt, schema, images }) => {
      const ctx = JSON.parse(prompt.split('\n').at(-1))
      seen.push(ctx.输入页码)
      assert.equal(images.length, ctx.输入页码.length)
      if (schema.properties.pages.items.properties.observation)
        return {
          pages: ctx.输入页码.map((number) => ({ number, original: '', observation: '画面' + number })),
        }
      assert.equal(ctx.全书线索.at(-1)[2], '画面9')
      if (ctx.输入页码[0] > 1) assert.equal(ctx.前页讲稿, 'Look at the bear.')
      return { ...(schema.properties.summary ? outline : {}), pages: ctx.输入页码.map(modelPage) }
    },
  )
  assert.deepEqual(
    seen.map((a) => a.length),
    [7, 2, 4, 4, 1],
  )
  assert.deepEqual(
    result.pages.map((p) => p.number),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  )
})
const hy4 = { ...base, provider: 'buddy', model: 'hy4std', images: [img, img] }
test('HY4 持续输出时，超过原来的四分钟仍能收到两页讲稿', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const messages = []
  const result = await prepare(hy4, async ({ signal, onActivity }) => {
    t.mock.timers.tick(180_000)
    onActivity()
    t.mock.timers.tick(90_000)
    signal.throwIfAborted()
    return { ...outline, pages: [modelPage(1), modelPage(2)] }
  }, msg => messages.push(msg))
  assert.equal(result.pages.length, 2)
  assert.match(messages.at(-1), /第 1–2 页.*180 秒/)
})
test('HY4 长时间没有输出或超过总时限会停止，取消时不重试', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  for (const active of [false, true]) {
    let calls = 0
    await assert.rejects(prepare(hy4, async ({ signal, onActivity }) => {
      calls++
      for (let i = 0; i < (active ? 10 : 4); i++) {
        t.mock.timers.tick(60_000)
        if (active && !signal.aborted) onActivity()
      }
      signal.throwIfAborted()
    }), active ? /hy4std.*第 1–2 页.*10 分钟/ : /hy4std.*第 1–2 页.*4 分钟/)
    assert.equal(calls, 1)
  }
  const controller = new AbortController()
  await assert.rejects(prepare(hy4, async ({ signal }) => {
    controller.abort()
    signal.throwIfAborted()
  }, undefined, controller.signal), { name: 'AbortError' })
})
test('HY4 处理 14 页时分小批，完整导读与页序跨批保留', async () => {
  const saved = []
  const result = await prepare({ ...hy4, images: Array(14).fill(img) }, async ({ prompt, schema, images }) => {
    const ctx = JSON.parse(prompt.split('\n').at(-1))
    const numbers = ctx.输入页码
    assert.ok(images.length <= 3)
    if (schema.properties.pages.items.properties.observation)
      return { pages: numbers.map(number => ({ number, original: '', observation: '画面' + number })) }
    assert.equal(images.length,1)
    assert.equal(ctx.全书线索.length, 14)
    if (numbers[0] !== 1) {
      assert.equal(ctx.前页讲稿, 'Look at the bear.')
      assert.doesNotMatch(prompt, /整本 summary/)
    }
    return { ...(schema.properties.summary ? outline : {}), pages: numbers.map(modelPage) }
  },undefined,undefined,{onBatch: b=>{if(b.kind==='pages') saved.push(b.donePages)}})
  assert.deepEqual(result.pages.map(p => p.number), Array.from({ length: 14 }, (_, i) => i + 1))
  assert.deepEqual(saved, result.pages.map(p=>p.number))
})
test('HY4 梳理书页时漏页，只重试当前批次，保留已完成的内容', async () => {
  const batches = []
  const out = await prepare({ ...hy4, images: Array(4).fill(img) }, async ({ prompt, schema }) => {
    const { 输入页码: numbers } = JSON.parse(prompt.split('\n').at(-1))
    batches.push(numbers)
    if (batches.length === 2) return { pages: [] }
    if (schema.properties.pages.items.properties.observation)
      return { pages: numbers.map(number => ({ number, original: '', observation: '小熊' })) }
    return { ...(schema.properties.summary ? outline : {}), pages: numbers.map(modelPage) }
  })
  assert.deepEqual(batches, [[1, 2, 3], [4], [4], [1], [2], [3], [4]])
  assert.equal(out.pages.length, 4)
})
test('拒绝漏页、错序、无效页号和非书页内容', async () => {
  await assert.rejects(
    prepare(base, async () => ({ ...outline, pages: [] })),
    /不完整/,
  )
  await assert.rejects(
    prepare({ ...base, images: [img, img] }, async () => ({
      ...outline,
      pages: [modelPage(2), modelPage(1)],
    })),
    /顺序/,
  )
  await assert.rejects(prepare({ ...base, mode: 'page', number: 0, total: 1 }), /检查/)
  await assert.rejects(prepare({ ...base, images: ['file:///picture.jpg'] }), /格式/)
})
test('单页请求只发指定页、上下文和教学参数', async () => {
  await prepare(
    {
      ...base,
      mode: 'page',
      number: 2,
      total: 4,
      previous: 'One.',
      next: 'Three.',
      name: '不应发送昵称',
      note: '不应发送笔记',
    },
    async ({ prompt, images }) => {
      assert.match(prompt, /One\./)
      assert.match(prompt, /Three\./)
      assert.doesNotMatch(prompt, /不应发送/)
      assert.equal(images.length, 1)
      return { pages: [modelPage(2)] }
    },
  )
})
test('本机服务限制来源，只传递已选择的服务，不向网页返回密钥', async (t) => {
  let hits = 0
  const configDir = await mkdtemp(join(tmpdir(), 'studio-api-'))
  t.after(() => rm(configDir, { recursive: true, force: true }))
  const server = studio({
    configDir,
    initial:{provider:'codex',model:'codex-test'},
    verify:async()=>{},
    invoke:async (req,cfg)=>{
       if(cfg.provider==='openai' && req.images.length===2)return sampleLesson()
       if(cfg.provider!=='codex')throw Error('unexpected')
       hits++;return {...outline,pages:[modelPage(1)]}
    }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const send = (path, body, origin = url) =>
    fetch(url + '/api/' + path, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  assert.equal((await send('prepare', {}, 'https://example.invalid')).status, 403)
  assert.equal((await fetch(url + '/server.mjs')).status, 404)
  assert.match(await (await send('prepare', base)).text(), /Look at the bear/)
  assert.equal(hits, 1)
  const transient = 'test-only'.repeat(3)
  const changed = await send('provider', { provider: 'openai', model: 'model-test', key: transient })
  const state=await changed.json();assert.equal(state.provider,'openai');assert.equal(state.model,'model-test');assert.equal(state.ready,true);assert(!('key' in state))
  assert.equal((await send('prepare', base)).status, 409)
  assert.equal((await (await fetch(url + '/api/status')).text()).includes(transient), false)
  const fail = await send('prepare', { ...base, provider: 'openai',model:'model-test' })
  assert.doesNotMatch(await fail.text(), /unexpected/)
})
test('自备 API 的图文格式和结构化结果解析，仅使用模拟响应', async (t) => {
  const output = { pages: [modelPage(1)] }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses')
    const body = JSON.parse(options.body)
    assert.equal(body.input[0].content[1].image_url, img)
    assert.equal(body.store, false)
    assert.equal(body.text.format.strict, true)
    return Response.json({
      status: 'completed',
      output: [{ content: [{ type: 'output_text', text: JSON.stringify(output) }] }],
    })
  })
  const got = await prepare({ ...base, mode: 'page', number: 1, total: 1 }, (data) =>
    openAIModel(data, { model: 'model-test' }),
  )
  assert.deepEqual(got, output)
})

test('服务切换先验图，选定的模型贯穿所有批次，失败保留原服务', async t=>{
 const configs=[]
 let tests=0
 const configDir=await mkdtemp(join(tmpdir(), 'studio-switch-'))
 t.after(()=>rm(configDir,{recursive:true,force:true}))
 const server=studio({
   ...stubRuntime, configDir,
   initial:{provider:'codex',model:'first'},
   verify:async (call,signal)=>{
     tests++
     const out=await call({isProbe:true,signal})
     if(!out.success)throw Error('failed')
   },
   invoke:async (req,cfg)=>{
     if(req.isProbe)return {success:cfg.model==='picked'}
     configs.push(cfg)
     const ids=JSON.parse(req.prompt.split('\n').at(-1)).输入页码
     if(req.schema.properties.pages.items.properties.observation)return {pages:ids.map(number=>({number,original:'',observation:'小熊'}))}
     return {...(req.schema.properties.summary?outline:{}),pages:ids.map(modelPage)}
   }
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close())
 const url='http://127.0.0.1:'+server.address().port
 const post=(path,body)=>fetch(url+'/api/'+path,{method:'POST',headers:{Origin:url,'Content-Type':'application/json'},body:JSON.stringify(body)})
 const selected={provider:'qoder',model:'picked'}
 const active=await post('provider',selected)
 assert.equal((await active.json()).ready,true)
 assert.equal(configs.length,1)
 assert.equal(configs.shift().model, selected.model)
 assert.equal((await post('provider',{provider:'buddy',model:'cannot-read'})).status,400)
 const res=await post('prepare',{...base,...selected,images:Array(8).fill(img)})
 assert.match(await res.text(),/Look at the bear/)
 assert.equal(tests,2);assert.equal(configs.length,4)
 assert.ok(configs.every(c=>c===configs[0]&&c.provider==='qoder'&&c.model==='picked'))
 assert.equal((await post('prepare',{...base,...selected,model:'changed'})).status,409)
})
test('仅允许固定的有效模型，服务之间不沿用密钥',()=>{
 const key='dummy-in-test'
 const c=configuration({provider:'openai',model:'gpt-4.1',key})
 assert.throws(()=>configuration({provider:'zhipu',model:'glm-4.6v'},c))
 assert.throws(()=>configuration({provider:'openai',model:'auto',key}))
 assert.throws(()=>configuration({provider:'custom',endpoint:'http://example.invalid/chat/completions',model:'test',key}))
 const d=configuration({provider:'custom',endpoint:'https://example.invalid/v1/chat/completions',model:'test',key})
 assert.throws(()=>configuration({provider:'custom',endpoint:'https://other.invalid/v1/chat/completions',model:'test'},d))
 assert.throws(()=>configuration({provider:'__proto__',model:'test'}))
})
test('模拟其他服务的图片格式、目标模型、结果解包和密钥边界',async t=>{
 const expected={pages:[modelPage(1)]},result=JSON.stringify(expected)
 let active
 t.mock.method(globalThis,'fetch',async (url,options)=>{
    const body=JSON.parse(options.body)
    assert.equal(body.model,active.model)
    assert.equal(options.redirect,'error');assert.equal(url,active.endpoint)
    assert.equal(options.body.includes(active.key),false)
    if(active.provider==='anthropic'){
     assert.equal(body.messages[0].content[0].source.media_type,'image/jpeg')
     assert.equal(options.headers['x-api-key'],active.key)
     return Response.json({content:[{type:'text',text:result}]})
    }
    if(active.provider==='ark'){
      assert.equal(body.input[0].content[1].image_url,img)
      return Response.json({output:[{content:[{type:'output_text',text:result}]}]})
    }
    assert.equal(body.messages[0].content[0].image_url.url,img)
    return Response.json({choices:[{message:{content:result}}]})
 })
 for(const provider of ['anthropic','google','ark','aliyun','zhipu','moonshot','minimax','deepseek','custom']){
   active=configuration({provider,model:'my-vision',key:'dummy-in-test',endpoint:'https://example.invalid/v1/chat/completions'})
   assert.deepEqual(await prepare({...base,mode:'page',number:1,total:1},req=>apiModel(req,active)),expected)
 }
})
test('图像校验失败时禁止将用户的书页交给模型',async t=>{
 let calls=0
 const server=studio({initial:{provider:'codex',model:base.model},invoke:async req=>{
   calls++
   assert.equal(req.images.length,2)
   assert.equal(req.images[0].readUInt32BE(0),0x89504e47)
   return {first:'0',second:'0'}
 }})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close())
 const url='http://127.0.0.1:'+server.address().port
 const response=await fetch(url+'/api/prepare',{method:'POST',headers:{Origin:url,'Content-Type':'application/json'},body:JSON.stringify(base)})
 assert.match(await response.text(),/没有正确读出/);assert.equal(calls,1)
})

test('统一本地书库支持增改删、按需图片流、孤儿清理、打开已有书库与 Markdown 导出', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'studio-shelf-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const shelfA = join(root, 'shelf-a')
  const configDir = join(root, 'cfg')
  const server = studio({
    initial: { provider: 'codex', model: 'codex-test' },
    verify: async () => {},
    shelfDir: shelfA,
    configDir,
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => server.shutdown())
  const url = 'http://127.0.0.1:' + server.address().port
  const jpeg = await readFile(new URL('../public/images/sock2.jpg', import.meta.url))
  const { shelfId } = await (await fetch(url + '/api/shelf/snapshot')).json()
  const headers = { Origin: url, 'X-Shelf-Id': shelfId, 'Content-Type': 'application/json' }

  const up = await fetch(url + '/api/shelf/books/local-1001/images', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'image/jpeg', 'X-File-Name': 'page1.jpg' },
    body: jpeg,
  })
  assert.equal(up.status, 200)
  const uploaded = await up.json()
  assert.match(uploaded.url, /^\/api\/shelf\/books\/local-1001\/images\/p-/)

  const put = await fetch(url + '/api/shelf/books/local-1001', {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      id: 'local-1001',
      name: '测试绘本',
      lang: '英文',
      custom: true,
      cover: 0,
      summary: '一段简短故事。',
      words: ['Look at the bear.'],
      pages: [{ number: 1, title: '第一页', script: 'Look at the bear.', generated: true, stored: uploaded }],
    }),
  })
  assert.equal(put.status, 200)

  const imgRes = await fetch(url + uploaded.url)
  assert.equal(imgRes.status, 200)
  assert.equal(imgRes.headers.get('content-type'), 'image/jpeg')

  const mdRes = await fetch(url + '/api/shelf/books/local-1001/export')
  assert.equal(mdRes.status, 200)
  const mdText = await mdRes.text()
  assert.match(mdText, /# 测试绘本/)
  assert.match(mdText, /Look at the bear\./)

  const { book } = await put.json()
  const pageId = book.pages[0].pageId
  const edited = await fetch(url + '/api/shelf/state', {
    method: 'PATCH', headers,
    body: JSON.stringify({ changes: [
      {path: ['pos', book.id], value: pageId},
      {path: ['edits', book.id + '-' + pageId, 'note'], value: 'hello'},
      {path: ['currentBook'], value: book.id},
    ] }),
  })
  assert.equal(edited.status, 200)
  assert.match(await (await fetch(url + '/api/shelf/books/local-1001/export')).text(), /hello/)

  const del = await fetch(url + '/api/shelf/books/local-1001', { method: 'DELETE', headers: { ...headers, 'If-Match': book.revision } })
  assert.equal(del.status, 200)
  const stAfter = await (await fetch(url + '/api/shelf/state')).json()
  assert.equal(stAfter.pos['local-1001'], undefined)
  assert.equal(stAfter.edits[book.id + '-' + pageId], undefined)
  assert.equal((await fetch(url + uploaded.url)).status, 404)

  const dynamicShelf = createShelf({ configDir: join(root, 'cfg2') })
  await dynamicShelf.ensureShelf()
  const targetParent = join(root, 'backup')
  const copied = await dynamicShelf.switchShelfDir(targetParent, 'copy')
  assert.match(copied, /绘本搭子书库$/)
  const opened = await dynamicShelf.switchShelfDir(copied, 'open')
  assert.equal(opened, copied)
  assert.match(formatBookMarkdown({ id: 'local-1', name: 'A', lang: '英文', pages: [{ title: 'P1', script: 'Hi', generated: true }] }), /# A/)
})

test('长书支持断点续传、按批回传、生词字段与单页自动重试', async () => {
  const batches = []
  let singleAttempts = 0
  const singleOut = await prepare(
    { ...base, mode: 'page', number: 1, total: 2, teachLang: 'bilingual' },
    async () => {
      singleAttempts++
      if (singleAttempts === 1) return { pages: [] }
      return { pages: [{ ...modelPage(1), vocab: [{ word: 'puddle', phonetic: '/ˈpʌdl/', meaning: '小水坑' }] }] }
    },
  )
  assert.equal(singleAttempts, 2)
  assert.equal(singleOut.pages[0].vocab[0].word, 'puddle')

  const seen = []
  const resumed = await prepare(
    {
      ...base,
      images: Array(9).fill(img),
      resume: {
        fingerprint: lessonFingerprint({ ...base, images: Array(9).fill(img) }),
        facts: Array.from({ length: 9 }, (_, i) => [i + 1, '', '线索' + (i + 1)]),
        outline,
        pages: Array.from({ length: 8 }, (_, i) => modelPage(i + 1)),
      },
    },
    async ({ prompt }) => {
      const ctx = JSON.parse(prompt.split('\n').at(-1))
      seen.push(ctx.输入页码)
      return { pages: ctx.输入页码.map(modelPage) }
    },
    () => {},
    new AbortController().signal,
    { onBatch: (b) => batches.push(b) },
  )
  assert.deepEqual(seen, [[9]])
  assert.equal(resumed.pages.length, 9)
  assert.equal(batches.length, 1)
  assert.equal(batches[0].kind, 'pages')
})

test('自定义模型支持本机代理、/v1 自动补全与重启后记住已验图模型', async (t) => {
  const localCfg = configuration({ provider: 'custom', endpoint: 'http://127.0.0.1:8317/v1', model: 'gpt-5.4' })
  assert.equal(localCfg.endpoint, 'http://127.0.0.1:8317/v1/chat/completions')
  assert.equal(localCfg.key, '')

  const azureCfg = configuration({
    provider: 'custom',
    endpoint: 'https://my.openai.azure.com/openai/deployments/d1/chat/completions?api-version=2025-01-01',
    model: 'gpt-4.1',
    key: 'dummy-azure-key',
  })
  assert.match(azureCfg.endpoint, /\?api-version=2025-01-01/)

  const dir = await mkdtemp(join(tmpdir(), 'studio-verify-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let verifyCount = 0
  const s1 = studio({
    ...stubRuntime, invoke: async () => sampleLesson(),
    initial: { provider: 'codex', model: 'gpt-test' },
    verify: async () => { verifyCount++ },
    configDir: dir,
    shelfDir: join(dir, 'books'),
    persistConfig: true,
  })
  await s1.hydrate()
  await new Promise((r) => s1.listen(0, '127.0.0.1', r))
  const u1 = 'http://127.0.0.1:' + s1.address().port
  const r1 = await fetch(u1 + '/api/provider', {
    method: 'POST',
    headers: { Origin: u1, 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'codex', model: 'gpt-test' }),
  })
  assert.equal((await r1.json()).ready, true)
  assert.equal(verifyCount, 1)
  s1.shutdown()

  const s2 = studio({
    ...stubRuntime,
    initial: { provider: 'codex', model: 'gpt-test' },
    verify: async () => { verifyCount++ },
    configDir: dir,
    shelfDir: join(dir, 'books'),
    persistConfig: true,
  })
  await s2.hydrate()
  await new Promise((r) => s2.listen(0, '127.0.0.1', r))
  t.after(() => s2.shutdown())
  const u2 = 'http://127.0.0.1:' + s2.address().port
  const status2 = await (await fetch(u2 + '/api/status')).json()
  assert.equal(status2.ready, true)
  assert.equal(verifyCount, 1)
})

test('扫码优先使用家庭网络，可切换地址且不打断陪读，刷新配对码才使旧连接失效', async t => {
  const ip = address => ({ address, family: 'IPv4', internal: false })
  const nets = {
    'vEthernet (WSL)': [ip('192.168.1.4')],
    '以太网': [ip('172.16.1.20')],
    'Wi-Fi': [ip('10.0.1.7'), { ...ip('::1'), family: 'IPv6' }],
    lo: [{ ...ip('127.0.0.1'), internal: true }],
    utun1: [ip('10.0.1.7')],
  }
  let current = nets
  const server = studio({ lanPort: 0, networks: () => current })
  t.after(() => server.shutdown())
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const root = 'http://127.0.0.1:' + server.address().port
  const info = index => fetch(root + '/api/lan?index=' + index).then(r => r.json())
  const first = await server.startLan()
  assert.deepEqual(first.urls.map(url => new URL(url).hostname), ['10.0.1.7', '172.16.1.20', '192.168.1.4'])
  const host = 'http://127.0.0.1:' + first.port
  const pair = await fetch(host + '/?pair=' + first.pin, { redirect: 'manual' })
  const headers = { Cookie: pair.headers.get('set-cookie').split(';')[0] }
  const check = () => fetch(host + '/api/status', { headers }).then(r => r.status)
  assert.equal(await check(), 200)
  for (const index of [1, 2, 0, -1, 4, 'other']) {
    const next = await info(index)
    const selected = index === 1 || index === 2 ? index : 0
    assert.equal(next.addressIndex, selected)
    assert.ok(next.pairUrl === first.urls[selected] + '/?pair=' + first.pin)
    assert.ok(next.qrSvg === qrSvg(next.pairUrl))
    assert.equal(await check(), 200)
  }
  current = {}
  const offline = await info(1)
  assert.ok(!offline.qrSvg && !offline.pairUrl && offline.pin === first.pin)
  current = { utun8: [ip('192.168.1.4')], en0: [ip('10.0.1.7')] }
  assert.deepEqual((await info(0)).urls, [first.urls[0], first.urls[2]])
  const rotate = await fetch(root + '/api/lan', {
    method: 'POST', headers: { Origin: root, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'rotate', index: 1 }),
  })
  assert.equal((await rotate.json()).addressIndex, 1)
  assert.equal(await check(), 401)
})

test('TTS 配置校验、MP3 本地缓存命中与局域网陪读配对鉴权边界', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-lan-tts-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  assert.equal(validateTTSConfig({ provider: 'azure', region: 'eastasia', voice: 'en-GB-SoniaNeural', key: 'azure-secret-key' }).region, 'eastasia')
  assert.equal(validateTTSConfig({ provider: 'custom', endpoint: 'http://127.0.0.1:8880/v1', voice: 'af_heart' }).endpoint, 'http://127.0.0.1:8880/v1/audio/speech')

  let synthCalls = 0
  const server = studio({
    initial: { provider: 'codex', model: 'codex-test' },
    verify: async () => {},
    synthesize: async () => {
      synthCalls++
      return Buffer.from('ID3-fake-mp3-bytes')
    },
    shelfDir: join(dir, 'books'),
    configDir: join(dir, 'cfg'),
    lanPort: 0,
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => server.shutdown())
  const localUrl = 'http://127.0.0.1:' + server.address().port

  const cfgRes = await fetch(localUrl + '/api/tts/config', {
    method: 'POST',
    headers: { Origin: localUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'custom', endpoint: 'http://127.0.0.1:8880/v1/audio/speech', voice: 'af_heart', model: 'kokoro' }),
  })
  assert.equal(cfgRes.status, 200)
  const t1 = await fetch(localUrl + '/api/tts', {
    method: 'POST',
    headers: { Origin: localUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Hello Pip!', lang: 'en-US', speed: 0.87, bookId: 'sock' }),
  })
  assert.equal(t1.status, 200)
  assert.equal(t1.headers.get('x-audio-cache'), 'miss')
  const t2 = await fetch(localUrl + '/api/tts', {
    method: 'POST',
    headers: { Origin: localUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Hello Pip!', lang: 'en-US', speed: 0.87, bookId: 'sock' }),
  })
  assert.equal(t2.status, 200)
  assert.equal(t2.headers.get('x-audio-cache'), 'hit')
  assert.equal(synthCalls, 1)

  const lanOn = await (await fetch(localUrl + '/api/lan', {
    method: 'POST',
    headers: { Origin: localUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true }),
  })).json()
  assert.equal(lanOn.enabled, true)
  assert.match(lanOn.pin, /^\d{6}$/)
  assert.match(lanOn.qrSvg, /<svg/)

  const lanBase = `http://127.0.0.1:${lanOn.port}`
  assert.equal((await fetch(lanBase + '/api/shelf/books')).status, 401)
  assert.equal((await fetch(lanBase + '/api/shelf/snapshot')).status, 401)
  const pairRes = await fetch(lanBase + '/api/lan/pair', {
    method: 'POST',
    headers: { Origin: lanBase, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: lanOn.pin }),
  })
  assert.equal(pairRes.status, 200)
  const cookie = pairRes.headers.get('set-cookie').split(';')[0]

  assert.equal((await fetch(lanBase + '/api/shelf/books', { headers: { Cookie: cookie } })).status, 200)
  const phone = await (await fetch(lanBase + '/api/shelf/snapshot', { headers: { Cookie: cookie } })).json()
  assert.equal(phone.folder, '')
  const headers = { 'X-Shelf-Id': phone.shelfId, 'Content-Type': 'application/json' }
  const fromHost = await fetch(localUrl + '/api/shelf/state', {
    method: 'PATCH', headers: { ...headers, Origin: localUrl },
    body: JSON.stringify({ changes: [{ path: ['edits', 'sock-page-1', 'note'], value: '电脑笔记' }] }),
  })
  assert.equal(fromHost.status, 200)
  const fromPhone = await fetch(lanBase + '/api/shelf/state', {
    method: 'PATCH', headers: { ...headers, Origin: lanBase, Cookie: cookie },
    body: JSON.stringify({ changes: [{ path: ['pos', 'sock'], value: 'page-1' }] }),
  })
  assert.equal(fromPhone.status, 200)
  const synced = await (await fetch(localUrl + '/api/shelf/snapshot')).json()
  assert.equal(synced.state.edits['sock-page-1'].note, '电脑笔记')
  assert.equal(synced.state.pos.sock, 'page-1')
  assert.ok(synced.version > phone.version)
  assert.equal((await fetch(lanBase + '/api/shelf/books/local-1', {
    method: 'DELETE', headers: { ...headers, Origin: lanBase, Cookie: cookie },
  })).status, 403)
  const lanAudio = await fetch(lanBase + '/api/tts', {
    method: 'POST',
    headers: { Origin: lanBase, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Hello Pip!', lang: 'en-US', speed: 0.87, bookId: 'sock' }),
  })
  assert.equal(lanAudio.status, 200)
  assert.equal(lanAudio.headers.get('x-audio-cache'), 'hit')
  const remoteAudio = await (await fetch(lanBase + '/api/tts/status', { headers: { Cookie: cookie } })).json()
  for (const name of ['packs', 'providers', 'endpoint', 'key', 'hasKey']) assert.equal(name in remoteAudio, false)
  for (const [route, data] of [
    ['/preview', {}], ['/check', {}], ['/setup', { provider: 'edge' }], ['/config', { provider: 'system' }],
    ['', { force: true }], ['', { prepare: true }],
  ]) {
    const denied = await fetch(lanBase + '/api/tts' + route, {
      method: 'POST',
      headers: { Origin: lanBase, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookId: 'sock', text: 'Hi', ...data }),
    })
    assert.equal(denied.status, 403, route || JSON.stringify(data))
  }

  assert.equal((await fetch(lanBase + '/api/catalog', { headers: { Cookie: cookie } })).status, 403)
  assert.deepEqual(await (await fetch(lanBase + '/api/status', { headers: { Cookie: cookie } })).json(),
    { app: 'storybook-studio', isLocal: false })
  assert.equal((await fetch(lanBase + '/api/models/workbuddy', { headers: { Cookie: cookie } })).status, 403)
  assert.equal((await fetch(lanBase + '/api/assistant/page', {
    method: 'POST', headers: { Origin: lanBase, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'prompt', number: 1, total: 2, teachLang: 'en', level: 1 }),
  })).status, 403)
  for (const [provider, action] of ['codex', 'agy', 'doubao', 'buddy'].flatMap(id => [[id, 'install'], [id, 'login']])) {
    assert.equal((await fetch(lanBase + '/api/assistant/setup', {
      method: 'POST', headers: { Origin: lanBase, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, action, confirm: true }),
    })).status, 403)
  }
  assert.equal(
    (await fetch(lanBase + '/api/provider', {
      method: 'POST',
      headers: { Origin: lanBase, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'codex', model: 'x' }),
    })).status,
    403,
  )

  const m = qrMatrix('http://192.168.1.10:47632/?pair=123456')
  assert.ok(m.length >= 25 && m.length === m[0].length)
  assert.match(qrSvg('http://192.168.1.10:47632/?pair=123456'), /^<svg[^>]+><rect[^>]+><path /)
})

test('HY4 第十分钟仍在写正文可收尾，十五分钟停止，后台日志不会延长时限',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']})
  for(const minutes of [11,15]) {
    const run=prepare(hy4,async ({signal,onActivity})=>{
      for(let i=0;i<minutes;i++){
        t.mock.timers.tick(60_000)
        signal.throwIfAborted()
        onActivity('text')
      }
      return {...outline,pages:[modelPage(1),modelPage(2)]}
    })
    if (minutes===11) assert.equal((await run).pages.length,2)
    else await assert.rejects(run,/15 分钟/)
  }
})
