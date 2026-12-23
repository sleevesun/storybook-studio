import './isolated-shelf.mjs'
import { family, coach } from './guide-fixtures.mjs'
// 工作台事件回归。替换浏览器输入与模型响应，书库、HTTP 和流式备课均走实际实现。
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile, writeFile, mkdtemp, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { studio } from '../server.mjs'
import { ServiceError } from '../catalog.mjs'

const jpeg = await readFile(new URL('../public/images/bear1.jpg', import.meta.url))
// 给同一张 JPEG 添加注释段，模拟浏览器重复导出时二进制不同，画面相同。
const reencoded = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([255, 254, 0, 3, 65]), jpeg.subarray(2)])

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-ui-'))
  const calls = []
  const faults = {}
  const server = studio({
    configDir: join(dir, 'settings'),
    lanPort: 0,
    initial: { provider: 'buddy', model: 'hy4std', verified: true },
    runtimeStamp: async () => 'workspace-test',
    verify: async () => {},
    invoke: async ({ prompt, schema }, model) => {
      const { 输入页码:numbers, 已有讲稿:scripts } = JSON.parse(prompt.split('\n').at(-1))
      const scan = Boolean(schema.properties.pages.items.properties.observation)
      calls.push([model.model, scan ? 'scan' : scripts ? 'assist' : 'write', ...numbers])
      if (faults.wait) { faults.started(); await faults.wait }
      if (scan) return { pages: numbers.map(number => ({ number, original: '', observation: '小熊' })) }
      if (faults.failLast && numbers[0] === 3) throw new ServiceError('模拟中断')
      return {
        ...(schema.properties.summary ? {
          family, summary: '找熊', goal: '指一指', beats: [{ number: 1, title: '找', tip: '找熊' }], words: ['Bear.'],
        } : {}),
        pages: scripts ? scripts.map(({number,script,details}) => {
          const c = coach('译文 '+number)
          c.lines = script.split('\n').filter(Boolean).map((t,i) => ({...c.lines[0],zh:'译文 '+number+'-'+i}))
          c.detailZh = details.map(()=> '一只熊。')
          return {number,coach:c,question:'A bear?',yes:'Yes!',no:'Here.',bridge:'Next?'}
        }) : numbers.map(number => ({
          number, coach:coach('新句子 '+number), original: '', title: '小熊', script: 'New line ' + number + '.',
          details: [{ label: '小熊', line: 'A bear.' }], question: 'A bear?', yes: 'Yes!', no: 'Here.',
          bridge: 'Next?', hint: '指一下。', vocab: [],
        })),
      }
    },
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  t.after(async () => { server.shutdown(); await rm(dir, { recursive: true, force: true }) })
  const base = 'http://127.0.0.1:' + server.address().port
  for (const id of ['local-101', 'local-202']) {
    const pages = []
    for (let i = 0; i < 4; i++) {
      pages.push({ stored: await server.shelf.savePageImage(id, 'image/jpeg', jpeg), title: '画面 ' + i,
        script: 'Old line ' + i + '.', generated: true, original: 'original ' + i, details: [], vocab: [] })
    }
    await server.shelf.saveBook({ id, custom: true, name: id, lang: '英文', pages, beats: [], words: [], cover: 2 })
  }
  await server.shelf.writeState({ name: '测试', age: 7, level: 2, layout: 'C', pos: {}, currentBook: 'local-101' })
  const fetchLocal = (path, opts = {}) => {
    if ((faults.reject === opts.method && opts.method) ||
        (faults.rejectFinal && opts.method === 'PUT' && JSON.parse(opts.body).generated)) {
      return Promise.resolve(Response.json({ error: '模拟磁盘写入失败' }, { status: 400 }))
    }
    return fetch(base + path, { ...opts, headers: { Origin: base, ...opts.headers } })
  }
  async function client(speechSynthesis, { phone = false, search = '' } = {}) {
    let request = fetchLocal, origin = base
    if (phone) {
      const lan = await server.startLan()
      origin = 'http://127.0.0.1:' + lan.port
      const pair = await fetch(origin + '/?pair=' + lan.pin, { redirect: 'manual' })
      assert.equal(pair.status, 302)
      let cookie = pair.headers.get('set-cookie').split(';')[0]
      request = async (path, opts = {}) => {
        if (faults.offline) throw new TypeError('offline')
        if (path === '/api/status' && faults.dropStatus) {
          faults.dropStatus = false
          throw new TypeError('offline')
        }
        const response = await fetch(origin + path, {
          ...opts, headers: { Origin: origin, Cookie: cookie, ...opts.headers },
        })
        if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
        return response
      }
    }
    const touches = {}
    const events = {}, popup = {}, elements = {
      '#app': { addEventListener: (k, fn) => touches[k] = fn }, '#files': {}, '#notestatus': {}, '#saveWarning': {},
      '#toast': { classList: { add() {}, remove() {} } },
      '#modal': { addEventListener: (k, fn) => popup[k] = fn, close() { this.open = false },
        showModal() { this.open = true }, contains: () => false, setAttribute() {}, appendChild() {} },
    }
    const document = {
      querySelector: (s) => elements[s] || null, getElementById: () => null, querySelectorAll: () => [],
      body: { appendChild() {} }, documentElement: { dataset: {} }, addEventListener: (k, fn) => events[k] = fn,
    }
    const ctx = vm.createContext({
      document, window: { scrollTo() {}, addEventListener() {}, speechSynthesis }, speechSynthesis,
      URLSearchParams, URL, Blob, AbortController, structuredClone,
      setTimeout: (...args) => setTimeout(...args).unref(), clearTimeout, setInterval() {}, location: { search, href: origin + '/' + search },
      console, fetch: request, TextDecoderStream, localStorage: { getItem: () => null, setItem() {} },
      FormData: class { constructor(entries) { return entries } },
      sample: 'data:image/jpeg;base64,' + jpeg.toString('base64'),
      reencoded: 'data:image/jpeg;base64,' + reencoded.toString('base64'),
    })
    const run = (script, filename) => vm.runInContext(script, ctx, { filename,
      importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER })
    const html = await (await request('/')).text()
    for (const [, script] of html.matchAll(/<script src="([^"]+)"/g)) {
      const src = await (await request('/' + script)).text()
      await run(src, fileURLToPath(new URL('../public/' + script, import.meta.url)))
    }
    assert.equal(run('saveStatus'), 'saved', run('saveError'))
    if (!phone) assert.equal(document.title, 'local-101 · 备课台 · 绘本搭子')
    run('imageForModel = async () => sample')
    const click = (action) => events.click({ target: { closest: (sel) => sel === 'button[data-do]' ? { dataset: { do: action } } : null } })
    const submit = (values = {}) => popup.submit({ preventDefault() {}, target: Object.entries(values) })
    return { elements, run, click, submit, touches }
  }
  return { client, calls, faults, dir, shelf: server.shelf, fetchLocal }
}

test('手机配对后直达绘本馆，滑动翻页同步到电脑，竖滚和取消手势不翻页', async t => {
  const { client } = await workspace(t)
  const desktop = await client()
  const { run, click, elements, touches } = await client(null, { phone: true })
  assert.equal(run('view'), 'library')
  assert.match(elements['#app'].innerHTML, /我的绘本馆/)
  assert.doesNotMatch(elements['#app'].innerHTML, /data-do="(?:upload|lan|delbook:\d+)"/)
  await click('readbook:2')
  const start = () => touches.touchstart({ touches: [{ clientX: 230, clientY: 120 }], target: { closest: () => true } })
  const end = y => touches.touchend({ changedTouches: [{ clientX: 45, clientY: y }], cancelable: false })
  start()
  end(370)
  start()
  touches.touchcancel()
  end(120)
  assert.equal(run('idx'), 0)
  start()
  end(124)
  assert.equal(run('idx'), 1)
  assert.ok(await run('flushState()'))
  await desktop.run('refreshCompanion()')
  assert.equal(desktop.run('idx'), 1)
  assert.equal(desktop.run('view'), 'work')
  await click('extra:ask')
  run('let scrolled = false; window.scrollTo = () => { scrolled = true }')
  await desktop.run('change({note:"电脑备注"}); flushState()')
  await run('refreshCompanion()')
  assert.equal(run('readMore'), 'ask')
  assert.equal(run('scrolled'), false)
  await desktop.click('next')
  await desktop.run('flushState()')
  await run('refreshCompanion()')
  assert.equal(run('idx'), 2)
  assert.equal(run('readMore'), '')
  assert.equal(run('scrolled'), true)
  const direct = await client(null, { phone:true, search:'?book=local-202' })
  assert.equal(direct.run('book.id'), 'local-202')
  assert.equal(direct.run('view'), 'work')
})

test('手机启动时状态请求中断不显示电脑工具，陪读中断网可见，恢复后能保存进度', async t => {
  const { client, faults, shelf } = await workspace(t)
  faults.dropStatus = true
  const { run, click, elements } = await client(null, { phone: true })
  assert.equal(run('provider.isLocal'), false)
  assert.equal(run('view'), 'library')
  assert.doesNotMatch(elements['#app'].innerHTML, /data-do="(?:upload|lan)"/)
  await click('readbook:1')
  const banner = elements['#saveWarning']
  faults.offline = true
  await run('refreshCompanion()')
  assert.equal(banner.hidden, false)
  assert.match(banner.textContent, /重连/)
  faults.offline = false
  await run('refreshCompanion()')
  assert.equal(banner.hidden, true)
  faults.offline = true
  await click('next')
  assert.equal(await run('flushState()'), false)
  assert.match(banner.innerHTML, /重试保存/)
  assert.match(run('serviceButton()'), /等待重新连接/)
  faults.offline = false
  await click('resave')
  assert.equal(banner.hidden, true)
  assert.match(run('serviceButton()'), /陪读同步中/)
  assert.equal((await shelf.readState()).pos.bear, 'page-1')
})

test('手机写笔记时首次断网，重试遇到电脑更新时恢复连接并保留两份内容', async t => {
  const { client, faults, shelf } = await workspace(t)
  const desktop = await client()
  const { run, click, elements } = await client(null, { phone:true })
  await click('book:2')
  await run('flushState()')
  faults.offline = true
  assert.equal(await run('change({note:"手机笔记"}); flushState()'), false)
  assert.match(run('serviceButton()'), /等待重新连接/)
  assert.match(elements['#saveWarning'].innerHTML, /连接已中断.*重试保存/)
  await desktop.run('change({note:"电脑笔记"}); flushState()')
  faults.offline = false
  await click('resave')
  assert.doesNotMatch(run('serviceButton()'), /等待重新连接/)
  assert.match(elements['#saveWarning'].innerHTML, /查看冲突/)
  await click('resolve')
  assert.match(elements['#modal'].innerHTML, /手机笔记.*电脑笔记/)
  await click('keeplocal')
  assert.equal(elements['#saveWarning'].hidden, true)
  assert.equal((await shelf.readState()).edits[run('pageKey()')].note, '手机笔记')
})

test('手机配对码刷新后可在当前页重新配对，输错码不丢草稿，成功后继续同步', async t => {
  const { client, fetchLocal, shelf } = await workspace(t)
  const desktop = await client()
  const { run, click, elements, submit } = await client(null, { phone:true })
  await click('readbook:1')
  const rotate = async () => (await (await fetchLocal('/api/lan', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action:'rotate' }),
  })).json()).pin
  const pin = await rotate()
  await run('refreshCompanion()')
  const banner = elements['#saveWarning']
  assert.equal(banner.hidden, false)
  assert.match(banner.innerHTML, /重新配对/)
  await click('next')
  assert.equal(await run('change({ note:"手机草稿" }); flushState()'), false)
  await click('reconnect')
  await submit({ pin:'000000' })
  assert.ok(elements['#modal'].open)
  assert.equal(run('page().note'), '手机草稿')
  await submit({ pin })
  assert.equal(banner.hidden, true)
  assert.equal(run('view'), 'read')
  assert.equal(run('idx'), 1)
  const state = await shelf.readState()
  assert.equal(state.pos.bear, 'page-1')
  assert.equal(state.edits['bear-page-1'].note, '手机草稿')
  const nextPin = await rotate()
  assert.equal(await run('change({ note:"另一个版本" }); flushState()'), false)
  assert.match(banner.innerHTML, /重新配对/)
  await desktop.run('refreshCompanion()')
  await desktop.click('book:1')
  await desktop.run('change({note:"电脑版本"});flushState()')
  await click('reconnect')
  await submit({ pin:nextPin })
  assert.match(banner.innerHTML, /查看冲突/)
  assert.equal(run('page().note'), '另一个版本')
  assert.equal((await shelf.readState()).edits['bear-page-1'].note, '电脑版本')
})

test('调页保持封面、笔记、讲稿和阅读位置，切换空书库不携带旧数据', async (t) => {
  const { client, dir, shelf } = await workspace(t)
  const { run, click, submit } = await client()
  assert.equal(run('state.age'), 7)
  assert.equal(run('variant'), 'C')
  run('change({note:"belongs to A",text:"A changed"})')
  await click('manage:2')
  await click('mdown:0')
  await submit()
  assert.equal(run('idx'), 1)
  assert.equal(run('page(1).note'), 'belongs to A')
  assert.equal(run('page(1).line'), 'A changed')
  assert.equal(run('page(0).note'), undefined)
  await click('manage:2')
  await click('mdel:0')
  await submit()
  assert.equal(run('book.cover'), 1)
  assert.equal(run('page(0).note'), 'belongs to A')
  const next = join(dir, 'empty')
  await mkdir(next)
  await run('switchShelfFolder(' + JSON.stringify(next) + ')')
  await click('book:0')
  await run('flushState()')
  assert.equal(run('state.age'), 3)
  assert.equal(run('books.length'), 2)
  assert.equal(Object.keys((await shelf.readState()).edits || {}).length, 0)
})

test('后台单页生成时切换绘本，预览与应用只命中原目标页', async (t) => {
  const { client, faults } = await workspace(t)
  const { run, click, submit, elements } = await client()
  const ready = Promise.withResolvers(), finish = Promise.withResolvers()
  faults.started = ready.resolve
  faults.wait = finish.promise
  const task = run('prepareBook(book,{level:"auto"},true)')
  await ready.promise
  await click('bgjob')
  await click('book:3')
  await click('next')
  finish.resolve()
  await task
  assert.equal(run('book.id'), 'local-202')
  assert.equal(run('panel'), '')
  assert.equal(run('page().line'), 'Old line 1.')
  await click('showpreview')
  assert.equal(run('book.id'), 'local-101')
  assert.match(elements['#modal'].innerHTML, /第 1 页 · 新讲稿预览/)
  elements['#keepOrigCheck'] = { checked: true }
  await submit()
  assert.equal(run('page().line'), 'New line 1.')
  assert.equal(run('page().original'), 'original 0')
  assert.equal(run('page(1,books[3]).line'), 'Old line 1.')
})

const whole = 'prepareBook(book,{level:"auto",style:"story"})'
const resume = 'prepareBook(book,book.prepResume.plan,false,true)'
test('中断后恢复两页进度，换模型不续跑，完成后工作台和磁盘同步清除断点', async (t) => {
  const { client, shelf, faults, calls, fetchLocal } = await workspace(t)
  const first = await client()
  faults.failLast = true
  await first.run(whole)
  const partial = await shelf.getBook('local-101')
  assert.equal(partial.prepResume.pages.length, 2)
  assert.equal(partial.pages[0].script, 'Old line 0.')
  assert.equal(partial.prepResume.facts.length, 4)
  const { run, click, elements } = await client()
  faults.failLast = false
  calls.length = 0
  const select = async (model) => {
    await fetchLocal('/api/provider', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'buddy', model, skipVerify: true }) })
    await run('refreshProvider()')
  }
  await select('hy4flash')
  await run(resume)
  assert.equal(calls.length, 0)
  await select('hy4std')
  await run(resume)
  assert.deepEqual(calls, [['hy4std', 'write', 3],['hy4std','write',4]])
  assert.equal((await shelf.getBook('local-101')).prepResume, undefined)
  assert.equal(run('book.prepResume'), undefined)
  await click('library')
  assert.doesNotMatch(elements['#app'].innerHTML, /备课待续/)
})

test('书库原图未变时允许 JPEG 编码差异，替换同名原图后禁止续跑', async (t) => {
  const { client, shelf, faults, calls } = await workspace(t)
  faults.failLast = true
  await (await client()).run(whole)
  const partial = await shelf.getBook('local-101')
  assert.equal(partial.prepResume.pages.length, 2)
  const file = join(await shelf.getShelfDir(), partial.id, partial.pages[0].stored.file)
  const original = await readFile(file)
  faults.failLast = false
  calls.length = 0
  const swapped = await readFile(new URL('../public/images/bear2.jpg', import.meta.url))
  await writeFile(file, swapped)
  await (await client()).run(resume)
  assert.equal(calls.length, 0)
  assert.equal((await shelf.getBook('local-101')).prepResume.pages.length, 2)

  await writeFile(file, original)
  const next = await client()
  next.run('sample = reencoded')
  await next.run(resume)
  assert.deepEqual(calls, [['hy4std', 'write', 3], ['hy4std', 'write', 4]])
  assert.equal((await shelf.getBook('local-101')).prepResume, undefined)
})

for (const id of ['sock', 'bear']) {
  test('示例书 ' + id + ' 在刷新后能跳过已备好的页，浏览器重新编码不影响续跑', async t => {
    const { client, shelf, faults, calls } = await workspace(t)
    const first = await client()
    const select = 'book = books.find(b => b.id === "' + id + '"); idx = 0'
    first.run(select)
    faults.failLast = true
    await first.run(whole)
    const partial = await shelf.getBook(id)
    assert.equal(partial.prepResume.pages.length, 2)
    assert.equal(partial.prepResume.facts.length, partial.pages.length)

    faults.failLast = false
    calls.length = 0
    const next = await client()
    next.run(select)
    next.run('imageForModel = async (b, i) => i === b.pages.length - 1 ? reencoded : sample')
    next.run('book.pages[0].turn = 90')
    await next.run(resume)
    assert.deepEqual(calls, [])
    next.run('book.pages[0].turn = 0')
    await next.run(resume)
    assert.deepEqual(calls, partial.pages.slice(2).map((_, i) => ['hy4std', 'write', i + 3]))
    assert.equal((await shelf.getBook(id)).prepResume, undefined)
  })
}

test('保存失败时不宣称已保存，书页和笔记均可重试', async (t) => {
  const { client, faults, shelf } = await workspace(t)
  const { run, elements, click } = await client()
  faults.reject = 'PATCH'
  elements['#app'].oninput({ target: { id: 'note', value: 'draft' } })
  assert.equal(elements['#notestatus'].textContent, '保存中…')
  assert.equal(await run('flushState()'), false)
  assert.match(elements['#notestatus'].textContent, /未保存/)
  faults.reject = 'PUT'
  await click('resave')
  await run(whole)
  assert.equal(run('panel'), 'failed')
  assert.doesNotMatch(elements['#modal'].innerHTML, /已安全落盘|已自动保存/)
  assert.match(run('library()'), /讲稿未保存/)
  assert.doesNotMatch(run('library()'), /备课待续/)
  assert.equal((await shelf.getBook('local-101')).prepResume, undefined)
  faults.reject = ''
  await click('resave')
  assert.equal((await shelf.getBook('local-101')).prepResume.facts.length, 3)
  assert.equal(run('unsaved.size'), 0)
  assert.equal(run('panel'), '')
  assert.equal(run('page().note'), 'draft')
})

test('退出前立即写入最新笔记，无法保存时明确提醒', async (t) => {
  const { client, shelf, faults } = await workspace(t)
  const { run } = await client()
  assert.equal(await run('change({note:"last"});prepareForClose()'), '')
  assert.equal((await shelf.readState()).edits[run('pageKey()')].note, 'last')
  faults.reject = 'PATCH'
  assert.match(await run('change({note:"new"});prepareForClose()'), /未能写入/)
  assert.equal((await shelf.readState()).edits[run('pageKey()')].note, 'last')
  faults.reject = ''
  assert.equal(await run('prepareForClose()'), '')
  assert.equal((await shelf.readState()).edits[run('pageKey()')].note, 'new')
})

test('最后一步保存失败，重试只写讲稿和讲法，不重复调用模型', async (t) => {
  const { client, shelf, calls, faults } = await workspace(t)
  const { run, click } = await client()
  faults.rejectFinal = true
  await run(whole)
  const count = calls.length
  const before = await shelf.getBook('local-101')
  assert.equal(before.pages[0].script, 'Old line 0.')
  assert.equal(before.prepResume.pages.length, 4)
  assert.equal(run('unsaved.size'), 1)
  faults.rejectFinal = false
  await click('resave')
  const after = await shelf.getBook('local-101')
  assert.equal(after.prepResume, undefined)
  assert.equal(after.pages[0].script, 'New line 1.')
  assert.equal(after.pages[0].original, 'original 0')
  assert.equal((await shelf.readState()).plans[after.id].style, 'story')
  assert.equal(calls.length, count)
})

test('导入中途保存失败可预览并复用原图，成功后只留一本书', async (t) => {
  const { client, shelf, faults } = await workspace(t)
  const { run, submit } = await client()
  const src = run(`panel = 'upload'
    const file = new Blob(['page'], { type: 'image/jpeg' })
    draft = { id: 'local-303', pages: [{ file, src: URL.createObjectURL(file) }] }
    draft.pages[0].src`)
  const values = { name: '新书', lang: '英文' }
  faults.reject = 'PUT'
  await submit(values)
  assert.equal(await (await fetch(src)).text(), 'page')
  assert.equal(await shelf.getBook('local-303'), null)
  faults.reject = 'POST'
  await submit(values)
  assert.equal((await shelf.getBook('local-303')).pages.length, 1)
  assert.equal((await shelf.listBooks()).length, 3)
  await assert.rejects(fetch(src))
})

test('本机工具按命令行和桌面端分组，桌面程序不会重复出现在缺失列表', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const entries = [
    { id: 'codex', name: 'Codex', availability: 'cli', desktopNames: [] },
    { id: 'buddy', name: 'CodeBuddy CLI', availability: 'cli', desktopNames: ['WorkBuddy', 'WorkBuddy AI'] },
    { id: 'workbuddy-desktop', transport: 'desktop-bridge', availability: 'desktop-only' },
    { id: 'qoder', name: 'Qoder CLI', availability: 'desktop-only', desktopNames: ['Qoder'], commands: ['qodercli', 'qoder'] },
    { id: 'qwen', name: 'Qwen Code', availability: 'missing' },
  ]
  run('const testTools = localToolGroups(' + JSON.stringify(entries) + ')')
  assert.equal(run('testTools.cli.map(t => t.id).join()'), 'codex,buddy')
  assert.equal(run('testTools.desktop.map(t => t.id).join()'), 'qoder')
  assert.equal(run('testTools.missing.map(t => t.id).join()'), 'qwen')
  const html = run('localToolDetails(testTools)')
  assert.match(html, /WorkBuddy、WorkBuddy AI，可选择 CodeBuddy CLI/)
  assert.match(html, /已安装桌面端，缺少 CLI（1）.*Qoder CLI.*qodercli/)
  assert.match(html, /未检测到的工具（1）<\/summary><p>Qwen Code<\/p>/)
  assert.equal(run('localToolDetails(localToolGroups([]))'), '')
})

test('Edge 异步返回英语音色时刷新已打开的选择框，保留用户选择', async t => {
  const { client } = await workspace(t)
  const voices = [{ name: '中文', lang: 'zh-CN' }]
  const speech = { getVoices: () => voices }
  const { run, elements } = await client(speech)
  const select = elements['#sysVoiceSelect'] = {}
  const hint = elements['#sysVoiceHint'] = {}
  run("state.ttsVoice = 'en-test'")
  speech.onvoiceschanged()
  assert.match(hint.textContent, /英语音色/)
  voices.push({ voiceURI: 'en-test', name: 'Test English', lang: 'en-US' })
  speech.onvoiceschanged()
  assert.match(select.innerHTML, /value="en-test" selected>Test English/)
  assert.doesNotMatch(select.innerHTML, /中文/)
  assert.equal(hint.hidden, true)
  delete elements['#sysVoiceSelect']
  assert.doesNotThrow(() => speech.onvoiceschanged())
})

test('无密钥时保留旧版整页录音，新版逐句连读预取可中止，单句和整本使用同一标识', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  await run(`
    const loads = []
    globalThis.Audio = class { pause() {} async play() {} }
    provider.isLocal = true
    ttsState = { provider: 'azure', requiresKey: true, ready: false }
    state.edits[pageKey()] = {text:'Hello.\\nGood morning!', bridge:'Ready?'}
    view = 'read'
    speechRequest = async () => ({json: async () => ({found:[true,false,false,false]})})
    requestServerTTS = async (text, lang, rate, id, signal, options) => {
      loads.push({text,unit:options.unit,signal,rate,id})
      return new Blob(['test'])
    }
    speak('all')
  `)
  assert.equal(run('loads.length'), 1)
  assert.equal(run('loads[0].text'), 'Hello.\nGood morning!\nReady?')
  await run("stopSound(); ttsState.ready = true; speak('all')")
  assert.equal(run('loads.length'), 3)
  assert.equal(run('loads[1].unit'), run("speechUnit('rline0')"))
  assert.equal(run('loads[2].unit'), run("speechUnit('wline1')"))
  assert.equal(run('loads[2].signal.aborted'), false)
  run('stopSound()')
  assert.equal(run('loads[2].signal.aborted'), true)
  assert.equal(run('audioUrl'), '')
  await run("openPractice('learn', 1); trainingAction('slow')")
  assert.equal(run('loads[3].unit'), run("speechUnit('rline1')"))
  assert.equal(run('loads[3].id'), 'local-101')
  assert.equal(run('loads[3].rate'), run('state.speed'))
  assert.equal(run('audioEl.playbackRate'), run('.65 / state.speed'))
  run('stopSound()')
})

test('中英混排的讲稿在预习与慢听时沿用整本生成的语言、书页和句子', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  await run(`
    state.edits[pageKey()] = {text:'Look! 快看红袜子！'}
    const row = narrationPage(idx, book)[0]
    const training = []
    speak = (id, text, lang, rate, source) => training.push({text, lang, ...source})
    openPractice('learn', 0)
    trainingAction('play')
    trainingAction('slow')
  `)
  assert.equal(run('row.lang'), 'zh-CN')
  assert.equal(run('training.length'), 2)
  assert.ok(run('training.every(v => v.lang === row.lang && v.unit === row.unit && v.text === row.text && v.bookId === book.id)'))
  run('closeModal(true)')
})

test('单句重做期间切页后只保存，留在原页才自动试听', async t => {
  const { client } = await workspace(t)
  const { run, elements } = await client()
  const make = { dataset: { audioMake: '0' } }
  for (const name of ['startAudio','voiceNotes','audioPage','voiceProgress','voiceCount','voiceTime',
    'audioPrev','audioNext','voiceCost','audioMessage','audioSentences']) {
    elements['#' + name] = { classList: { toggle() {} }, querySelectorAll: s => s === '[data-audio-make]' ? [make] : [] }
  }
  await run(`
    const replays = []
    let complete
    speak = async id => replays.push(id)
    speechRequest = (route, data) => route === '/check'
      ? Promise.resolve({ json: async () => ({ found: data.items.map(() => true) }) })
      : new Promise(resolve => { complete = resolve })
    ttsState = {provider:'qwen',name:'千问'}
    openBookAudio()
  `)
  for (const roundtrip of [false, true]) {
    const pending = make.onclick()
    elements['#audioNext'].onclick()
    if (roundtrip) elements['#audioPrev'].onclick()
    run('complete()')
    await pending
    assert.equal(run('replays.length'), 0)
    assert.match(elements['#audioMessage'].textContent, /已保存第 1 页/)
    if (!roundtrip) elements['#audioPrev'].onclick()
  }
  const retry = make.onclick()
  run('complete()')
  await retry
  assert.equal(run('replays.length'), 1)
  run('closeModal(true)')
})

test('音频损坏时只回退一次设备朗读，主动停止不会误播', async (t) => {
  const { client } = await workspace(t)
  const { run } = await client()
  await run(`
    const spoken = []
    window.speechSynthesis = globalThis.speechSynthesis = { speak: u => spoken.push(u.text), cancel() {} }
    globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
    globalThis.Audio = class {
      pause() {}
      async play() { this.onerror(); throw Error("decode failed") }
    }
    ttsState = { provider: "openai", ready: false }
    requestServerTTS = async () => new Blob(["not mp3"])
    speak('all', 'Read me.')
  `)
  assert.equal(run('spoken.join()'), 'Read me.')
  assert.equal(run('speakId'), 'all')
  await run('speak("all", "Read me.")')
  assert.equal(run('speakId'), '')
  assert.equal(run('spoken.length'), 1)
})

test('两端翻页同步，笔记冲突经明确选择处理，不覆盖另一设备的讲稿', async (t) => {
  const { client } = await workspace(t)
  const a = await client(), b = await client()
  await a.run('change({note:"first",text:"line"});flushState()')
  await b.click('next')
  await b.run('flushState()')
  await b.run('refreshCompanion()')
  assert.equal(b.run('page(0).note'), 'first')
  await a.run('refreshCompanion()')
  assert.equal(a.run('idx'), 1)
  await a.run('change({note:"new"},0);flushState()')
  assert.equal(await b.run('change({note:"different"},0);flushState()'), false)
  await b.click('resolve')
  assert.match(b.elements['#modal'].innerHTML, /different/)
  await b.click('keepremote')
  assert.equal(b.run('page(0).note'), 'new')
  assert.equal(b.run('page(0).line'), 'line')
})

test('书库被其他窗口切换，笔记可复制，取消或载入失败时保留草稿', async (t) => {
  const { client, shelf, dir } = await workspace(t)
  const { run, click, elements } = await client()
  const target = join(dir, 'new')
  await mkdir(target)
  await shelf.switchShelfDir(target)
  assert.equal(await run('change({ note: "copy me" });flushState()'), false)
  assert.match(elements['#saveWarning'].innerHTML, /查看更新/)
  await click('reviewreload')
  assert.match(elements['#modal'].innerHTML, /copy me/)
  await click('close')
  assert.equal(run('page().note'), 'copy me')
  await click('reviewreload')
  await run('const readOriginal = readShelf; readShelf = async () => { throw Error("offline") }')
  await click('confirmreload')
  assert.equal(run('page().note'), 'copy me')
  await run('readShelf = readOriginal')
  await click('confirmreload')
  assert.equal(run('view'), 'library')
  assert.equal(run('books.length'), 2)
  assert.equal(run('saveStatus'), 'saved')
  assert.deepEqual(await shelf.readState(), {})
})

test('有新版时不覆盖其他窗口的讲稿，恢复入口能保留生成文字供复制', async (t) => {
  const { client, shelf } = await workspace(t)
  const { run, click, elements } = await client()
  const newer = await shelf.getBook('local-101')
  await shelf.saveBook({ ...newer, name: '其他窗口的书名' })
  await run(whole)
  assert.equal(run('unsaved.size'), 1)
  await click('reviewreload')
  assert.match(elements['#modal'].innerHTML, /小熊/)
  await click('confirmreload')
  assert.equal(run('unsaved.size'), 0)
  assert.equal(run('book.name'), '其他窗口的书名')
  assert.equal((await shelf.getBook('local-101')).prepResume, undefined)
})


test('旧书补充中断后只重试缺页，保留手写原稿、书签、笔记、收藏与已有互动', async t=>{
  const {client,calls,faults,shelf}=await workspace(t)
  const {run,click,submit}=await client()
  await run('change({text:"Written by me.",note:"private note",question:"Who is here?",yes:"A bear!"});flushState()')
  await click('learn:0')
  await click('train:star')
  await click('close')
  await run('setPage(1);flushState()')
  faults.failLast=true
  await click('assist:2')
  assert.equal(run('panel'),'assist')
  await submit({book:'2'})
  assert.equal(run('panel'),'failed')
  assert.deepEqual(calls,[['hy4std','assist',1,2],['hy4std','assist',3,4]])
  assert.equal((await shelf.getBook('local-101')).pages[0].script,'Old line 0.')
  assert.equal(run('page(0).line'),'Written by me.')
  assert.equal(run('page(0).question'),'Who is here?')
  assert.equal(run('page(0).yes'),'A bear!')
  assert.equal(run('page(0).coach.lines[0].zh'),'译文 1-0')
  assert.equal(run('page(1).question'),'A bear?')
  const again=await client()
  calls.length=0
  faults.failLast=false
  assert.equal(again.run('idx'),1)
  await again.click('assist:2')
  await again.submit({book:'2'})
  assert.deepEqual(calls,[['hy4std','assist',3,4]])
  assert.equal(again.run('assistPages(book).length'),0)
  assert.equal(again.run('page(0).note'),'private note')
  assert.equal(again.run('state.favorites[0].text'),'Written by me.')
  assert.equal(again.run('book.family.opening'),family.opening)
  assert.ok(again.run('guideChecks(book).includes("上一页")'))
  assert.ok(again.run('buildPrintHtml(book).includes("译文 4-0")'))
})

test('补充后保留已有互动，主动删除的接话在刷新、改稿、再次补充后仍留空',async t=>{
  const {client,calls}=await workspace(t)
  const w=await client()
  const add=async()=>{
    await w.click('assist:2:0')
    await w.submit({book:'2',only:'0'})
    assert.equal(w.run('stateTools.needsSupport(page())'),false)
  }
  await w.run('change({text:"Hi!\\nLook at that.",question:"",yes:"",no:"",bridge:""});flushState()')
  await add()
  assert.equal(w.run('page().question'),'A bear?')
  await w.run('change({text:"Hi!\\nHello again."});flushState()')
  assert.equal(w.run('page().coach.lines[1]'),null)
  assert.equal(w.run('page().coach.lines[0].zh'),'译文 1-0')
  await add()
  assert.deepEqual(calls,[['hy4std','assist',1],['hy4std','assist',1]])
  const after=await client()
  for(const k of ['question','yes','no','bridge']) assert.ok(after.run('page().'+k),k)
  await after.click('edit')
  await after.submit({text:'Hi!\nHello again.',question:'A bear?',yes:'Yes!',no:'Here.',bridge:'Next?',
    original:'original 0',hint:'指一指。'})
  assert.equal(after.run('page().coach.questionZh'),'小熊在哪里？')
  assert.equal(after.run('assistPages(book,0).length'),0)
  await after.click('edit')
  await after.submit({text:'Hi!\nHello again.',question:'',yes:'',no:'',bridge:'',original:'original 0'})
  const cleared=await client()
  assert.equal(cleared.run('page().question'),'')
  assert.equal(cleared.run('page().bridge'),'')
  assert.equal(cleared.run('assistPages(book,0).length'),0)
  assert.doesNotMatch(cleared.run('JSON.stringify(stateTools.handout(book,state)[1])'),/邀请孩子|A bear\?/)
  await cleared.click('edit')
  await cleared.submit({text:'Hi!\nA new line.',question:'',yes:'',no:'',bridge:'',original:'original 0'})
  await cleared.click('assist:2:0')
  await cleared.submit({book:'2',only:'0'})
  const reopened=await client()
  assert.equal(reopened.run('page().coach.lines[1].zh'),'译文 1-1')
  for (const k of ['question','yes','no','bridge']) assert.equal(reopened.run('page().'+k),'',k)
  assert.equal(reopened.run('assistPages(book,0).length'),0)
  await reopened.click('edit')
  await reopened.submit({text:'Hi!\nA new line.',question:'What is this?',yes:'',no:'',bridge:'',original:'original 0'})
  await reopened.click('assist:2:0')
  await reopened.submit({book:'2',only:'0'})
  assert.equal(reopened.run('page().question'),'What is this?')
  assert.equal(reopened.run('page().yes'),'')
  assert.equal(reopened.run('page().bridge'),'')
})

test('同一句保留书页上的用法和生活中的用法，收藏后也能看到', async t=>{
  const {client,shelf}=await workspace(t)
  const w=await client()
  await w.click('book:0')
  w.run('state.plans.sock = { level:1 }')
  await w.click('life:0')
  assert.equal(w.run('practice.cards[practice.at].text'),'Time to get dressed!')
  assert.match(w.run('practice.cards[practice.at].use'),/早晨起床时/)
  assert.match(w.run('practice.cards[practice.at].use'),/换下睡衣/)
  assert.ok(w.run('practice.cards[practice.at].pageId'))
  await w.click('train:star')
  await w.run('flushState()')
  assert.match((await shelf.readState()).favorites[0].use,/早晨起床时/)
})

test('请求过程中有人编辑书页时，补充结果不覆盖新内容',async t=>{
  const {client,faults}=await workspace(t)
  const w=await client()
  const ready=Promise.withResolvers(), done=Promise.withResolvers()
  faults.wait=done.promise
  faults.started=ready.resolve
  await w.click('assist:2:0')
  const task=w.submit({book:'2',only:'0'})
  await ready.promise
  await w.click('bgjob')
  await w.run('change({text:"More recent."});flushState()')
  done.resolve()
  await task
  assert.equal(w.run('page().line'),'More recent.')
  assert.equal(w.run('page().coach'),null)
  assert.equal(w.run('panel'),'failed')
})

test('收藏可以按最近顺序练习、移除，重排后的原页仍能定位',async t=>{
  const {client}=await workspace(t)
  const w=await client()
  for (const i of [0,1]) {
    await w.click('page:'+i)
    await w.click('learn:0')
    await w.click('train:star')
    await w.click('close')
  }
  await w.run('flushState()')
  await w.click('manage:2')
  await w.click('mdown:0')
  await w.submit()
  const after=await client()
  await after.click('favorites')
  assert.equal(after.run('practice.cards[practice.at].text'),'Old line 1.')
  await after.click('train:source')
  assert.equal(after.run('idx'),0)
  assert.equal(after.run('page().line'),'Old line 1.')
  await after.click('favorites')
  await after.click('train:star')
  assert.equal(after.run('practice.cards.length'),1)
  await after.click('train:star')
  await after.run('flushState()')
  assert.equal((await client()).run('state.favorites.length'),0)
})

test('讲稿以外的细节、提问、接话、原文和翻页句也能预习，按所选句子收藏',async t=>{
  const {client,shelf}=await workspace(t)
  const w=await client()
  await w.click('book:0')
  await w.click('page:4')
  for (const key of ['question','yes','no','gesture','other','original','bridge','detail0']){
    const expected=w.run(key==='detail0' ? 'page().details[0][1]' : ['gesture','other'].includes(key) ? 'page().coach.'+key : 'page().'+key)
    await w.click('learn:'+key)
    assert.equal(w.run('practice.cards[practice.at].text'),expected)
    assert.ok(w.run('practice.cards[practice.at].zh'))
    if (key==='other') await w.click('train:star')
    await w.click('close')
  }
  await w.run('flushState()')
  assert.equal((await shelf.readState()).favorites[0].text,w.run('page().coach.other'))
})
