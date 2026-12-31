import './isolated-shelf.mjs'
import { family, coach, stubRuntime } from './guide-fixtures.mjs'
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
import { sampleImages } from '../public/state.mjs'

const sampleIds = Object.keys(sampleImages)
const firstLocal = sampleIds.length
const secondLocal = firstLocal + 1

const jpeg = await readFile(new URL('../public/images/bear1.jpg', import.meta.url))
// 给同一张 JPEG 添加注释段，模拟浏览器重复导出时二进制不同，画面相同。
const reencoded = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([255, 254, 0, 3, 65]), jpeg.subarray(2)])

async function workspace(t, { android, pageCount = 4 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-ui-'))
  const calls = []
  const faults = {}
  const server = studio({
    configDir: join(dir, 'settings'),
    lanPort: 0,
    android,
    initial: { provider: 'buddy', model: 'hy4std', verified: true },
    discoverModels: stubRuntime.discoverModels,
    runtimeStamp: async () => 'workspace-test',
    checkTool: async () => {},
    checkAccount: async () => {},
    findExecutable: async () => null,
    verify: async () => {},
    invoke: async ({ prompt, schema }, model) => {
      const { 输入页码:numbers, 已有讲稿:scripts } = JSON.parse(prompt.split('\n').at(-1))
      const scan = Boolean(schema.properties.pages.items.properties.observation)
      calls.push([model.model, scan ? 'scan' : scripts ? 'assist' : 'write', ...numbers])
      if (faults.wait) { faults.started(); await faults.wait }
      if (faults.serviceError) throw faults.serviceError
      if (faults.limitAt === numbers[0] && !scan) throw faults.limit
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
    for (let i = 0; i < pageCount; i++) {
      pages.push({ stored: await server.shelf.savePageImage(id, 'image/jpeg', jpeg), title: '画面 ' + i,
        script: 'Old line ' + i + '.', generated: true, original: 'original ' + i, details: [], vocab: [] })
    }
    await server.shelf.saveBook({ id, custom: true, name: id, lang: '英文', pages, beats: [], words: [], cover: 2 })
  }
  await server.shelf.writeState({ name: '测试', age: 7, level: 2, layout: 'C', pos: {}, currentBook: 'local-101' })
  const fetchLocal = (path, opts = {}) => {
    if (path === '/api/lan' && faults.dropLinks) return Promise.reject(new TypeError('offline'))
    if ((faults.reject === opts.method && opts.method) ||
        (faults.rejectFinal && opts.method === 'PUT' && JSON.parse(opts.body).generated)) {
      return Promise.resolve(Response.json({ error: '模拟磁盘写入失败' }, { status: 400 }))
    }
    return fetch(base + path, { ...opts, headers: { Origin: base, ...opts.headers } })
  }
  async function client(speechSynthesis, { phone = false, search = '', title = 'local-101' } = {}) {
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
      URLSearchParams, URL, Blob, AbortController, AbortSignal, structuredClone,
      setTimeout: (...args) => setTimeout(...args).unref(), clearTimeout, setInterval() {}, location: { search, href: origin + '/' + search },
      console, fetch: request, TextDecoder, localStorage: { getItem: () => null, setItem() {} },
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
    if (!phone) assert.equal(document.title, title + ' · 备课台 · 绘本搭子')
    run('imageForModel = async () => sample')
    const click = (action, data = {}) => events.click({
      target: { closest: (sel) => sel === 'button[data-do]' ? { dataset: { do: action, ...data } } : null },
    })
    const submit = (values = {}) => popup.submit({ preventDefault() {}, target: Object.entries(values) })
    return { elements, run, click, submit, touches }
  }
  return { client, calls, faults, dir, shelf: server.shelf, fetchLocal }
}

test('档案只在保存时切换，取消新增、切换和移除不改变整本备课对象', async t => {
  const { client, shelf } = await workspace(t)
  const w = await client()
  await w.click('profile')
  await w.click('addprofile')
  await w.run('flushState()')
  assert.equal(w.run('state.profiles.length'), 1)
  await w.click('forceclose')
  const fresh = await client()
  await fresh.click(`plan:${firstLocal}`)
  assert.match(fresh.elements['#modal'].innerHTML, /给 测试 · 7 岁/)
  await fresh.click('close')
  await fresh.click('profile')
  await fresh.click('addprofile')
  await fresh.submit({name:'小果', age:'4', months:'2', level:'0', reply:'1', parentLevel:'2'})
  const saved = await shelf.readState()
  assert.equal(saved.profiles.length, 2)
  assert.equal(saved.name, '小果')
  assert.equal(saved.parentLevel, 2)
  await fresh.click('profile')
  await fresh.click('pickprofile:p-default')
  await fresh.click('removechild')
  await fresh.click('forceclose')
  await fresh.run('flushState()')
  assert.deepEqual(await shelf.readState(), saved)
  assert.equal(fresh.run('state.name'), '小果')
})

test('陪读退出回到实际来源，临时查看常用表达后仍停在原练习句', async t => {
  const { client } = await workspace(t)
  const w = await client()
  await w.click('library')
  await w.click('readbook:0')
  await w.click('next')
  await w.click('exit')
  assert.equal(w.run('view'), 'library')
  await w.click('book:0')
  assert.equal(w.run('idx'), 1)
  await w.click('tab:2')
  await w.click('read')
  await w.click('next')
  await w.click('exit')
  assert.equal(w.run('view'), 'work')
  assert.equal(w.run('idx'), 1)
  assert.equal(w.run('positionOf(book)'), 2)
  assert.equal(w.run('tab'), 2)
  await w.click('read')
  assert.equal(w.run('idx'), 1)
  await w.click('exit')
  await w.click('practice')
  await w.click('train:next')
  await w.click('train:recall')
  const before = w.run('JSON.stringify(practice)')
  await w.click('train:favorites')
  await w.click('close')
  assert.equal(w.run('JSON.stringify(practice)'), before)
  await w.click('close')
  assert.equal(w.run('panel'), '')
  await w.run('flushState()')
})

test('讲稿和练习中的扬声器都只读本句，再点停止。练习入口仅打开选中句', async t => {
  const { client } = await workspace(t)
  const played = []
  const { click, run, elements } = await client({ speak(u) { played.push(u) }, cancel() {}, getVoices: () => [] })
  run('globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text=text } }')
  await click('book:0')
  await click('layout:A')
  const line = run('stateTools.scriptLines(page().line)[0]')
  const zh = run('page().coach.lines[0].zh')
  const sheet = elements['#app'].innerHTML
  assert.ok(sheet.includes('aria-label="朗读英文，' + line + '"'))
  assert.ok(sheet.includes('aria-label="朗读中文，' + zh + '"'))
  assert.ok(sheet.includes('aria-label="练习，' + line + '"'))
  await click('speakline:wline0', { text:line, lang:'en-US' })
  assert.equal(played[0].text, line)
  assert.equal(run('panel'), '')
  await click('speakline:wline0', { text:line, lang:'en-US' })
  assert.equal(run('speakId'), '')
  await click('learn:0')
  assert.equal(run('practice.cards.length'), 1)
  assert.equal(run('practice.cards[0].text'), line)
  await click('speakline:practiceplayZh')
  assert.equal(played[1].text, zh)
  assert.equal(played[1].lang, 'zh-CN')
  await click('speakline:practiceplayZh')
  assert.equal(played.length, 2)
  assert.equal(run('speakId'), '')
  await run('flushState()')
})

test('点击连读立即开始，再点停止，翻页间隙停下不会跳页，点单句也停止连读', async t => {
  const { client } = await workspace(t)
  const played = []
  const { run, click } = await client({ speak(u) { played.push(u) }, cancel() {}, getVoices: () => [] })
  run('globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text=text } }')
  await click('read')
  await click('autoread')
  assert.equal(played[0]?.text, 'Old line 0.')
  await click('autoread')
  assert.equal(run('speakId'), '')
  assert.equal(played[0].onend, null)
  await click('autoread')
  played.at(-1).onend()
  assert.ok(run('autoReadTimer'))
  await click('autoread')
  assert.equal(run('autoReadTimer'), null)
  assert.equal(run('idx'), 0)
  await click('autoread')
  await run("speak('rline0','Old line 0.')")
  played.at(-1).onend()
  assert.equal(run('autoReadTimer'), null)
  await click('speak:all')
  played.at(-1).onend()
  assert.equal(run('autoReadTimer'), null)
  await run('flushState()')
})

test('连读停在空白页，可以从下一段讲稿继续，手机不提供电脑专属的补稿动作', async t => {
  const { client } = await workspace(t)
  const played = []
  const { run, click, elements } = await client({ speak(u) { played.push(u) }, cancel() {}, getVoices: () => [] })
  run(`globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text=text } }
    state.edits[pageKey(1)] = {text:'', original:'', bridge:''}
    const schedule = setTimeout
    let advance
    setTimeout = (fn, delay) => delay === 1050 ? (advance = fn) : schedule(fn, delay)`)
  await click('read')
  await click('autoread')
  played.at(-1).onend()
  run('advance()')
  assert.equal(run('idx'), 1)
  assert.equal(run('continuous'), false)
  assert.equal(played.length, 1)
  assert.match(elements['#app'].innerHTML, /第 2 页还没有讲稿/)
  assert.doesNotMatch(elements['#app'].innerHTML, /data-do="(speak:all|autoread)"/)
  assert.match(elements['#app'].innerHTML, /手写本页/)
  assert.match(elements['#app'].innerHTML, /从第 3 页继续朗读/)
  await run('flushState()')
  const phone = await client(null, { phone:true })
  await phone.click(`readbook:${firstLocal}`)
  assert.match(phone.elements['#app'].innerHTML, /在电脑上补充讲稿/)
  assert.doesNotMatch(phone.elements['#app'].innerHTML, /手写本页|生成整本讲稿/)
  await click('continueat:2')
  assert.equal(played.at(-1).text, 'Old line 2.')
  assert.equal(run('continuous'), true)
  await click('exit')
  await run('flushState()')
})

test('按系列找书时保留书本标识和进度，导入的书单独列出', async t => {
  const { client } = await workspace(t)
  const { click, run, elements } = await client()
  const listing = () => [...elements['#app'].innerHTML.matchAll(/data-do="readbook:(\d+)"/g)].map(m => +m[1])
  await click('library')
  assert.deepEqual(listing().slice(0,2), [firstLocal,secondLocal])
  await click('series:mine')
  assert.deepEqual(listing(), [firstLocal,secondLocal])
  for (const [series,last] of [['mia','shadow'],['forest','echo']]) {
    await click('series:' + series)
    const indexes = listing()
    assert.equal(indexes.length,8)
    for (const i of indexes) assert.equal(run('books[' + i + '].series'),series)
    await click('readbook:' + indexes.at(-1))
    assert.equal(run('book.id'),last)
    await click('next')
    await click('exit')
    assert.deepEqual(listing(),indexes)
    await click('book:' + indexes.at(-1))
    assert.equal(run('book.id'),last)
    assert.equal(run('idx'),1)
    await click('library')
  }
  await run('flushState()')
})

test('样书初始没有虚构进度，打开已有样书不重复添加或触发备课，保留真实进度', async t => {
  const { client, calls } = await workspace(t)
  const { click, run, elements } = await client()
  assert.equal(run('stateTools.normalizeState({},books).pos.sock'), undefined)
  const count = run('books.length')
  await click('library')
  await click('upload')
  await click('sample:0')
  assert.equal(run('panel'), '')
  assert.equal(run('idx'), 0)
  assert.equal(run('books.length'), count)
  assert.match(elements['#app'].innerHTML, /示例绘本/)
  await click('page:4')
  await run('flushState()')
  const next = await client(null, { title:run('book.name') })
  await next.click('library')
  assert.match(next.elements['#app'].innerHTML, /上次读到第 5 页/)
  await next.click('readbook:0')
  assert.equal(next.run('idx'), 4)
  await next.click('exit')
  await next.click('restart:0')
  assert.equal(next.run('idx'), 0)
  assert.equal(calls.length, 0)
  await next.run('flushState()')
})

test('内置书只改提醒仍可换难度，改写正文后恢复原稿保留本页笔记，也可以撤销', async t => {
  const { client } = await workspace(t)
  const w = await client()
  await w.click('sample:0')
  w.run("change({ note:'睡前再讲一次', level:1 })")
  const original = w.run('page().line')
  await w.click('edit')
  await w.submit({ text:original, original:w.run('page().original'), hint:'先找小狗' })
  await w.run('flushState()')
  const next = await client(null, { title:w.run('book.name') })
  assert.equal(next.run('page().hint'), '先找小狗')
  assert.equal(next.run('canUseSampleLevels(page())'), true)
  assert.equal(next.run('edit().text'), undefined)
  await next.click('edit')
  await next.submit({ text:'A new line.', hint:'先找小狗' })
  assert.equal(next.run('canUseSampleLevels(page())'), false)
  assert.match(next.run('toolbox()'), /恢复原稿/)
  await next.click('resetpage')
  assert.equal(next.run('page().line'), original)
  assert.equal(next.run('edit().note'), '睡前再讲一次')
  assert.equal(next.run('canUseSampleLevels(page())'), true)
  await next.click('undo')
  assert.equal(next.run('page().line'), 'A new line.')
  await next.run('flushState()')
})

test('内置书各档译文独立保存，换难度编辑提醒或译文不会覆盖别档，恢复原稿清除手改译文', async t => {
  const { client } = await workspace(t)
  const w = await client()
  await w.click('sample:0')
  const editTranslation = async (level, zh) => {
    await w.click('level:' + level)
    await w.click('edit')
    const text = w.run('page().line')
    const line = w.run('stateTools.scriptLines(page().line)[0]')
    await w.submit({ text, translations:[{ text:line, zh }], hint:'记得提问' })
  }
  await editTranslation(1, '基础译文')
  await w.click('level:2')
  assert.notEqual(w.run('page().coach.lines[0].zh'), '基础译文')
  await w.click('edit')
  await w.submit({ text:w.run('page().line'), hint:'换个提醒' })
  await editTranslation(2, '进阶译文')
  await w.run('flushState()')
  const next = await client(null, { title:w.run('book.name') })
  for (const [level, expected] of [[1,'基础译文'], [2,'进阶译文']]) {
    await next.click('level:' + level)
    assert.equal(next.run('page().coach.lines[0].zh'), expected)
    assert.equal(next.run('canUseSampleLevels(page())'), true)
  }
  await next.click('resetpage')
  assert.notEqual(next.run('page().coach.lines[0].zh'), '进阶译文')
  await next.click('level:1')
  assert.notEqual(next.run('page().coach.lines[0].zh'), '基础译文')
  await next.run('flushState()')
})

test('从导读练习单句，退出回到导读。跨书听收藏的中文时选用原书本句音频', async t => {
  const { client } = await workspace(t)
  const { run, click, elements } = await client()
  await click('book:0')
  await click('outline')
  await click('life:0')
  assert.equal(run('practice.cards.length'), 1)
  await click('close')
  assert.equal(run('panel'), 'outline')
  await click('close')
  await click('page:4')
  const expected = run("pageKey() + ':zh0'")
  const id = run('book.id')
  await click('learn:0')
  assert.equal(run('practice.cards.length'), 1)
  assert.doesNotMatch(elements['#modal'].innerHTML, /id="cardPick"/)
  await click('train:star')
  await click('close')
  await run('flushState()')
  await click('book:1')
  await click('favorites')
  run('let heard; speak = (key,text,lang,rate,source) => {heard={key,text,lang,...source}}')
  await click('speakline:practiceplayZh')
  assert.equal(run('heard.lang'), 'zh-CN')
  assert.equal(run('heard.bookId'), id)
  assert.equal(run('heard.unit'), expected)
  await run('flushState()')
})

test('手机配对后直达绘本馆，滑动翻页同步到电脑，竖滚和取消手势不翻页', async t => {
  const { client } = await workspace(t)
  const desktop = await client()
  const { run, click, elements, touches } = await client(null, { phone: true })
  assert.equal(run('view'), 'library')
  assert.match(elements['#app'].innerHTML, /我的绘本馆/)
  assert.match(elements['#app'].innerHTML, /查看讲稿/)
  assert.doesNotMatch(elements['#app'].innerHTML, /打开备课|选择备课助手|备课台/)
  assert.doesNotMatch(elements['#app'].innerHTML, /data-do="(?:upload|lan|delbook:\d+)"/)
  await click(`readbook:${firstLocal}`)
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
  await click(`book:${firstLocal}`)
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
  await click(`manage:${firstLocal}`)
  await click('mdown:0')
  await submit()
  assert.equal(run('idx'), 1)
  assert.equal(run('page(1).note'), 'belongs to A')
  assert.equal(run('page(1).line'), 'A changed')
  assert.equal(run('page(0).note'), undefined)
  await click(`manage:${firstLocal}`)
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
  assert.equal(run('books.length'), sampleIds.length)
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
  await click(`book:${secondLocal}`)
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
  assert.equal(run(`page(1,books[${secondLocal}]).line`), 'Old line 1.')
})

const whole = 'prepareBook(book,{level:"auto",style:"story"})'
const resume = 'prepareBook(book,book.prepResume.plan,false,true)'
test('免费试用中途限流时保留试讲和已存批次，等待结束后只生成剩余书页', async t => {
  const { freeRateLimit } = await import('../model-errors.mjs')
  const { client, calls, faults, shelf, fetchLocal } = await workspace(t, { pageCount: 6 })
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const model = 'opencode/demo-free'
  const response = await fetchLocal('/api/provider', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'opencode-free', model, test: true }) })
  const trial = await response.json()
  assert.equal(trial.ready, true, trial.error)
  faults.limitAt = 5
  faults.limit = freeRateLimit({ status: 429, type: 'provider.free-limit', retryAfterMs: 60000 }, now)
  const first = await client()
  await first.click(`plan:${firstLocal}`)
  assert.match(first.elements['#modal'].innerHTML, /全书分 3 批.*免费额度/)
  await first.run(whole)
  const partial = await shelf.getBook('local-101')
  assert.equal(partial.prepResume.pages.length, 4)
  assert.equal(partial.prepResume.facts.length, 6)
  assert.match(first.elements['#modal'].innerHTML, /免费额度已用完.*已保存 4 页讲稿.*按上次讲法继续/s)
  assert.doesNotMatch(first.elements['#modal'].innerHTML, /重新从头生成|再试一次|从断点继续/)
  const status = await (await fetchLocal('/api/status')).json()
  assert.equal(status.ready, false)
  assert.equal(status.checkedAt, trial.checkedAt)
  assert.equal(status.freeLimit.retryAt, now + 60000)
  calls.length = 0
  const next = await client()
  await next.click(`plan:${firstLocal}`)
  assert.match(next.elements['#modal'].innerHTML, /免费额度已用完/)
  await next.run(resume)
  assert.deepEqual(calls, [])
  faults.limitAt = null
  now += 60001
  const restored = await (await fetchLocal('/api/status')).json()
  assert.equal(restored.ready, true)
  assert.equal(restored.checkedAt, trial.checkedAt)
  assert.equal(restored.freeLimit, undefined)
  assert.deepEqual(calls, [])
  await next.run(resume)
  assert.deepEqual(calls, [[model, 'write', 5, 6]])
  assert.equal((await shelf.getBook('local-101')).prepResume, undefined)
})

test('正式备课遇到豆包额度用完时保留讲稿，展示恢复时间和切换助手入口', async t => {
  const { client, faults, calls, shelf, fetchLocal } = await workspace(t)
  const response = await fetchLocal('/api/provider', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'doubao', model: 'seed-2-2-preview', skipVerify: true }) })
  assert.equal(response.status, 200)
  faults.serviceError = new ServiceError('豆包工作近 7 天免费额度已用完，预计 12 月 31 日 07:23 恢复。', 'account')
  const { run, elements } = await client()
  await run(whole)
  assert.equal(calls.length, 1)
  assert.equal((await shelf.getBook('local-101')).pages[0].script, 'Old line 0.')
  assert.match(elements['#modal'].innerHTML, /12 月 31 日 07:23 恢复.*选择其他助手/s)
  assert.doesNotMatch(elements['#modal'].innerHTML, /扫码|重新登录|再试一次|重新从头生成/)
})

test('提交之前另一扇工作台更换了助手时，先返回助手设置，不读书页也不发起生成', async t => {
  const { client, fetchLocal, calls } = await workspace(t)
  const { run, click, submit } = await client()
  await click(`plan:${firstLocal}`)
  run(`var checkedBeforeSending = []
    imageForModel = async () => { checkedBeforeSending.push('read'); return sample }
    settings = tab => checkedBeforeSending.push(tab + ':' + panel)`)
  const switched = await fetchLocal('/api/provider', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'buddy', model: 'other', skipVerify: true }) })
  assert.equal(switched.status, 200)
  await submit({ book: String(firstLocal), level: 'auto', style: 'story', preference: '保留讲法' })
  assert.equal(run('checkedBeforeSending.join()'), 'model:plan')
  assert.deepEqual(calls, [])
})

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

for (const id of sampleIds) {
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

test('Mac 退出应用会提醒陪读中断，普通浏览器关闭页面不提示断开服务', async t => {
  const { client, fetchLocal } = await workspace(t)
  const toggle = enabled => fetchLocal('/api/lan', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }) })
  await toggle(true)
  const { run } = await client()
  assert.equal(run('closeWarning()'), '')
  assert.match(await run('prepareForClose()'), /手机陪读.*最小化/)
  assert.match(await run('testController = new AbortController(); prepareForClose()'), /设置备课助手.*\n手机陪读/)
  await toggle(false)
  await run('testController = null; refreshProvider()')
  assert.equal(await run('prepareForClose()'), '')
})

test('Mac 退出前按最新的 USB 和局域网状态判断，断开最后一条连接才取消提醒', async t => {
  const { client, fetchLocal, faults } = await workspace(t, {
    android: async () => {
      const { promise: done, resolve } = Promise.withResolvers()
      return { done, close: async () => resolve() }
    },
  })
  const { run } = await client()
  async function toggle(channel, enabled) {
    const response = await fetchLocal('/api/' + channel, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) })
    assert.equal(response.status, 200)
  }
  await toggle('android', true)
  assert.equal(run('closeWarning()'), '')
  assert.match(await run('prepareForClose()'), /手机陪读.*最小化/)
  faults.dropLinks = true
  assert.match(await run('prepareForClose()'), /无法确认手机陪读状态/)
  faults.dropLinks = false
  await toggle('lan', true)
  await run('refreshProvider()')
  await toggle('android', false)
  assert.match(await run('prepareForClose()'), /手机陪读.*最小化/)
  await toggle('lan', false)
  assert.equal(await run('prepareForClose()'), '')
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

test('流式试备课可逐字节解析中文、无换行结尾和失败消息，断流不会当作成功', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const read = run('readModelStream')
  const response = text => new Response(new ReadableStream({
    start(controller) {
      for (const byte of Buffer.from(text)) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  }))
  const seen = []
  const output = await read(response('{"progress":"正在试讲"}\r\n\n{"batch":"第 1 页"}\n{"result":{"text":"小熊🐻"}}'), async event => {
    await Promise.resolve()
    seen.push(event.progress || event.batch || event.result.text)
  })
  assert.equal(output.text, '小熊🐻')
  assert.deepEqual(seen, ['正在试讲', '第 1 页', '小熊🐻'])
  await assert.rejects(read(response('{"error":"没有登录","stage":"account"}'), () => {}),
    { message: '没有登录', stage: 'account' })
  await assert.rejects(read(response('{"progress":"开始"}\n'), () => {}), /连接中断/)
  await assert.rejects(read(Response.json({ error: '操作未确认' }, { status: 400 }), () => {}), /操作未确认/)
  const paused = { error: '免费试用已暂停。', stage: 'account', retryAt: Date.now() + 60000 }
  for (const res of [response(JSON.stringify(paused)), Response.json(paused, { status: 400 })])
    await assert.rejects(read(res, () => {}), { message: paused.error, stage: paused.stage, retryAt: paused.retryAt })
})

test('桌面清单包含工作台引用的每个本地脚本和样式，旧原型链接也进入真实工作台', async t => {
  const { client, fetchLocal } = await workspace(t)
  const manifest = new Set((await readFile(new URL('../desktop/resources.txt', import.meta.url), 'utf8')).trim().split(/\r?\n/))
  const html = await (await fetchLocal('/')).text()
  const paths = [...html.matchAll(/<(?:link|script)\b[^>]*?\b(?:href|src)="\/?([^"]+\.(?:css|js))"/g)].map(m => m[1])
  assert.ok(paths.includes('ai.js') && paths.includes('style.css'))
  assert.deepEqual(paths.filter(file => !manifest.has('public/' + file)), [])
  for (const file of paths) assert.equal((await fetchLocal('/' + file)).status, 200, file)
  await client(undefined, { search: '?prototype=assistant&variant=A' })
})

test('家长选择助手时保留已选服务，忽略旧版工作台入口，登录、看图和试备课状态分开', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  run("provider = { provider:'buddy', model:'saved-id', visionReady:true, isLocal:true, ready:false }")
  run("var catalogUI = {local:[{id:'workbuddy-desktop', transport:'desktop-bridge'}, {id:'workbuddy', bundledIn:'WorkBuddy',availability:'cli'}, {id:'buddy', name:'CodeBuddy CLI', availability:'cli'}, {id:'doubao',availability:'desktop-only', downloadSize:1234}, {id:'codex',availability:'cli'}], api:[]}")
  run('var choicesUI=assistantChoices(catalogUI,provider)')
  assert.equal(run("choicesUI.map(x=>x.id).join()"),'buddy,codex,doubao')
  assert.equal(run("assistantModel(choicesUI[0],['other-vision'],provider)"),'saved-id')
  assert.equal(run("assistantModel(choicesUI[0],['other-vision'],{...provider, verification:'expired'})"),'other-vision')
  assert.equal(run("assistantModel({},['auto','fake-tts','default','plain','other-vl-1'],provider)"),'other-vl-1')
  assert.equal(run("assistantModel({checked:[{model:'older',checkedAt:1},{model:'newer',checkedAt:5}]},['plain'],provider)"),'newer')
  assert.equal(run("assistantState(choicesUI[0],provider,{status:'ready'})"),'待试备课')
  assert.equal(run("assistantState(choicesUI[0],provider,{loggedIn:false})"),'需要登录')
  assert.equal(run("assistantState(choicesUI[0],{...provider,ready:true})"),'正在使用')
  const html = run('assistantList(choicesUI, choicesUI[0], provider, new Map(), false) + serviceButton() + scopeHint()')
  assert.match(html,/WorkBuddy/)
  assert.match(html,/豆包工作/)
  assert.match(html,/需安装组件/)
  assert.doesNotMatch(html,/CLI|API Key|代理|命令行|saved-id|模型 ID|实测可备课/)
  assert.equal(run('assistantGuide(choicesUI[2],{},provider,"").action'),'install')
  assert.equal(run("assistantGuide({id:'doubao',availability:'cli'},{loggedIn:false},provider,'demo').action"),'login')
  assert.equal(run("assistantGuide({id:'buddy',availability:'cli'},{status:'login_required'},provider,'').action"),'login')
  assert.equal(run("assistantGuide({id:'custom',availability:'saved'},{},{requiresKey:true,hasKey:false},'demo').action"),'advanced')
  assert.doesNotMatch(run("assistantProblem('account','CodeBuddy CLI 未通过授权。请在终端运行 codebuddy /login。')"),/CLI|终端|login/)
  assert.match(run("assistantProblem('account','额度不足')"),/额度/)
  assert.match(run("assistantProblem('lesson','无法保存或读回')"),/书库/)
})

test('优先展示已有助手，免费试用可在下载前选模型，失效型号不从记录补回', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const free = { id: 'opencode-free', availability: 'missing', downloadSize: 131326699 }
  const registry = { local: [{ id: 'codex', availability: 'cli' }, free, { id: 'doubao', availability: 'cli' }], api: [] }
  const choices = run('assistantChoices'), picker = run('assistantModelChoices'), guide = run('assistantGuide')
  const current = { provider: 'doubao', model: 'old', ready: true }
  assert.equal(choices(registry, {})[0].id, 'codex')
  const agy = { id: 'agy', availability: 'cli' }
  registry.local.push(agy)
  assert.equal(choices(registry, {})[0].id, 'agy')
  const fresh = { local: [free, { id: 'agy', availability: 'missing', downloadSize: 66000000 }], api: [] }
  assert.equal(choices(fresh, {})[0].id, 'agy')
  fresh.local.push({ id: 'codex', availability: 'cli' })
  assert.equal(choices(fresh, {})[0].id, 'codex')
  assert.equal(choices(registry, { provider: free.id, model: 'opencode/demo-free' })[0].id, free.id)
  assert.equal(choices({ local: [free], api: [] }, {})[0].id, free.id)
  assert.equal(choices({ local: [free, agy, { id: 'buddy', availability: 'cli', checked: [{ model: 'hy4std' }] }], api: [] }, {})[0].id, 'buddy')
  assert.equal(choices(registry, current)[0].id, 'doubao')
  assert.equal(choices({ local: [{ ...free, downloadSize: undefined }], api: [] }, {}).length, 0)
  const html = run('assistantList')(choices(registry, {}), free, {}, new Map(), false)
  assert.match(html, /免费试用/)
  assert.ok(html.indexOf('Antigravity') < html.indexOf('免费试用'))
  assert.match(html, /免登录/)
  assert.match(html, /额度有限/)
  assert.doesNotMatch(html, /CLI|终端|充值|密钥/)
  assert.match(run('assistantList')(choices(registry, current), free, current, new Map(), false), /data-assistant="doubao".*免费试用/)
  const list = { detected: true, status: 'ready', models: ['opencode/first-free', 'opencode/other-vl-free'] }
  assert.equal(picker(free, list, current).value, list.models[0])
  assert.equal(picker(free, list, current, list.models[1]).value, list.models[1])
  assert.equal(guide(free, list, current, list.models[0]), null)
  const stale = { ...free, availability: 'cli', checked: [{ model: 'opencode/removed-free', checkedAt: 8 }] }
  const unavailable = { status: 'no_free_models', models: [] }
  assert.equal(picker(stale, unavailable, { provider: free.id, model: 'opencode/paid' }).value, '')
  assert.match(guide(stale, unavailable, current, '').text, /免费模型/)
  assert.doesNotMatch(guide(free, { status: 'network_error' }, current, '').text, /安装|登录|高级设置/)
  const text = 'OpenCode 免费额度暂时受限，请稍后再试或换个免费模型。不会自动改用付费模型。'
  assert.equal(run('assistantProblem')('account', text), text)
  assert.equal(run('freeQuota')(text), true)
  const limit = { message: 'OpenCode 免费额度暂时受限，建议 12 月 24 日 12:13 后再试。', retryAt: Date.now() + 60000 }
  const waiting = { ...list, limits: { [list.models[0]]: limit } }
  const installed = { ...free, availability: 'cli', downloadSize: undefined }
  assert.equal(guide(installed, waiting, current, list.models[0]).text, limit.message)
  assert.equal(guide(installed, waiting, current, list.models[0]).action, 'chooseModel')
  const message = 'OpenCode 免费额度已用完，建议 12 月 24 日 13:24 后再试。不会自动改用付费模型。'
  const exhausted = { ...waiting, limits: { [list.models[0]]: { ...limit, message } } }
  assert.equal(run('assistantProblem')('account', message), message)
  assert.equal(run('freeQuota')(message), true)
  assert.equal(guide(installed, exhausted, current, list.models[0]).action, 'alternative')
  assert.equal(guide(installed, exhausted, current, list.models[1]), null)
  assert.equal(guide(installed, waiting, current, list.models[1]), null)
  assert.equal(picker(installed, waiting, current, list.models[0]).value, list.models[0])
  const limited = run('assistantList')([installed], installed, current, new Map([[free.id, waiting]]), false)
  assert.match(limited, /部分模型受限/)
  assert.doesNotMatch(limited, /推荐|登录|授权/)
  waiting.limits[list.models[1]] = limit
  assert.equal(run('assistantState')(installed, current, waiting), '免费额度受限')
  assert.equal(guide(installed, waiting, current, list.models[0]).action, 'alternative')
  limit.retryAt = Date.now() - 1
  assert.equal(guide(installed, waiting, current, list.models[0]), null)
  assert.equal(run('assistantState')(installed, current, waiting), '免登录 · 待试备课')
  assert.match(run("provider = {isLocal:true,provider:'opencode-free',model:'opencode/demo-free',ready:true,visionReady:true};scopeHint()"),
    /OpenCode 免费模型在线.*可能保留输入/)
  assert.match(run("provider.dataNotice='该模型会保留数据 30 天。';scopeHint()"), /在线.*保留数据 30 天.*私人信息/)
  assert.match(run('bookPrepHint(Array(24))'), /全书分 10 批.*免费额度/)
  assert.doesNotMatch(run('bookPrepHint(Array(4))'), /分 1 批|中途/)
  assert.doesNotMatch(run("provider.provider='agy';bookPrepHint(Array(24))"), /免费额度|分 10 批/)
})

test('豆包工作本地检查失败时保留手动扫码入口，不能误报断网、已登录或替家长发起授权', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const entry = { id: 'doubao', availability: 'cli' }
  const current = { provider: 'buddy', model: 'selected', ready: true }
  const discover = run('discoverAssistant')
  const state = run('assistantState')
  const guide = run('assistantGuide')
  const calls = []
  const local = await discover(entry.id, async (url, options) => {
    calls.push([url, options?.method || 'GET'])
    return Response.json({ error: '无法读写本地文件，请检查书库位置和磁盘空间。' }, { status: 400 })
  })
  assert.deepEqual(calls, [['/api/models/doubao', 'GET']])
  assert.equal(state(entry, current, local), '登录待确认')
  const windows = { ...current, isLocal: true, platform: 'win32' }
  assert.equal(state(entry, windows, local), '需要重启')
  assert.equal(guide(entry, local, windows, '').action, 'alternative')
  assert.equal(guide({ ...entry, loginQrFolders: true }, local, windows, '').action, 'login')
  const prompt = guide(entry, local, current, '')
  assert.equal(prompt.action, 'login')
  assert.match(prompt.text, /扫码登录/)
  assert.match(prompt.text, /已扫码/)
  assert.doesNotMatch(prompt.text, /网络|CLI|命令行|磁盘|模型/)
  assert.equal(guide({ id: 'workbuddy', availability: 'cli' }, local, current, '').action, undefined)
  assert.equal(guide({ ...entry, availability: 'desktop-only', downloadSize: 123 }, local, current, '').action, 'install')
  assert.equal(guide({ ...entry, availability: 'desktop-only' }, local, current, '').action, undefined)
  const offline = await discover(entry.id, async () => { throw new TypeError('offline') })
  assert.equal(guide(entry, offline, current, '').action, undefined)
  const network = await discover(entry.id, async () => Response.json({ status: 'network_error', models: [] }))
  assert.match(guide(entry, network, current, '').text, /网络/)
  assert.equal(guide(entry, network, current, '').action, undefined)
  const login = await discover(entry.id, async () => Response.json({ status: 'login_required', models: [] }))
  assert.equal(state(entry, current, login), '需要登录')
  assert.equal(guide(entry, login, current, '').action, 'login')
  assert.equal(state(entry, windows, login), '需要重启')
  assert.equal(state({ ...entry, loginQrFolders: true }, windows, login), '需要登录')
  assert.match(guide(entry, login, current, '').text, /客户端和备课组件分别登录/)
  assert.match(run("assistantProblem('vision','豆包工作未提供直接图片输入，请更新工具。')"), /不能接收图片/)
  const message = '豆包工作近 7 天免费额度已用完，预计 12 月 31 日 07:23 恢复。'
  assert.equal(run('assistantProblem')('account', message), message)
  const exhausted = { status: 'quota_exhausted', loggedIn: true, message }
  assert.equal(state(entry, current, exhausted), '额度已用完')
  assert.equal(guide(entry, exhausted, current, '').action, 'alternative')
  const ready = await discover(entry.id, async () => Response.json({ status: 'ready', models: ['test-vision'] }))
  assert.equal(guide(entry, ready, current, ready.models[0]), null)
})

test('普通模式可明确选备课模型，切换与重新查找保留有效选择，旧账号和占位选项不可误选', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const picker = run('assistantModelChoices')
  const entry = { id: 'buddy', availability: 'cli', checked: [{ model: 'first', checkedAt: 7 }] }
  const info = { status: 'ready', detected: true, models: ['first', 'second-vl', 'third', 'auto', 'demo-tts', 'third'] }
  const current = { provider: entry.id, model: 'first', ready: true }
  const selected = picker(entry, info, current, 'third')
  assert.equal(selected.value, 'third')
  assert.deepEqual(Array.from(selected.names), ['first', 'second-vl', 'third'])
  assert.equal(picker(entry, info, current).value, 'first')
  assert.equal(picker(entry, { ...info, models: ['second-vl'] }, current, 'third').value, 'second-vl')
  assert.equal(run('assistantState')(entry, current, { ...info, models: ['second-vl'] }), '需换模型')
  // 老版本的帮助文本没有图片能力，不能选用，也不能恢复之前的选中项。
  const old = { models: ['text-only'], status: 'suggested', detected: false }
  assert.equal(picker(entry, old, current, 'first').value, '')
  assert.equal(picker(entry, { status: 'no_vision_models', models: [], detected: true }, current).value, '')
  assert.equal(picker({ ...entry, id: 'claude', checked: [] }, { models: ['new-model'], detected: false },
    { ...current, provider: 'claude', verification: 'expired' }).value, 'new-model')
  assert.match(run('assistantProblem')('account', '无法使用所选模型，请核对模型名称和账号权限。'), /换个模型/)
  assert.equal(picker({ ...entry, checked: [] }, info, {}).value, 'second-vl')
  assert.equal(picker({ id: 'custom', availability: 'saved', models: [] }, {}, { provider: 'custom', model: 'manual-vision' }).value, 'manual-vision')
  const doubao = { ...entry, id: 'doubao' }
  const accountModels = { models: ['other', 'seed-2-2-preview'], detected: true }
  assert.equal(picker(doubao, accountModels, {}).value, 'seed-2-2-preview')
  assert.equal(picker(doubao, accountModels, {}, 'other').value, 'other')
  assert.equal(picker(doubao, accountModels, { provider: 'doubao', model: 'other' }).value, 'other')
  for (const status of ['login_required', 'network_error', 'timeout', 'unavailable', 'local_error', 'error']) {
    const blocked = picker(doubao, { ...info, status }, { ...current, provider: 'doubao' }, 'third')
    assert.equal(blocked.value, '')
    assert.equal(blocked.names.length, 0)
    assert.ok(blocked.placeholder)
  }
  assert.match(picker(doubao, { status: 'login_required' }, {}).placeholder, /登录/)
  assert.equal(picker(doubao, { ...info, status: 'no_image' }, { provider: 'doubao', model: 'stale' }), null)
  assert.equal(picker(doubao, { status: 'ready', models: [] }, { provider: 'doubao', model: 'stale' }).value, '')
  assert.equal(picker({ ...doubao, availability: 'desktop-only' }, {}, {}), null)
})

test('豆包首次优先选 DS 4.1 Flash，其次 Kimi K3.2 Flash，按账号名称识别且尊重选择和试讲记录', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const choose = run('assistantModelChoices')
  const next = run('nextAssistantModel')
  const entry = { id: 'doubao', availability: 'cli' }
  const seed = 'seed-2-2-preview'
  const models = [seed, '5101', '444', '888', '999']
  const modelLabels = { '5101': 'DeepSeek V4 Pro', '444': 'GLM 5.3 Flash', '888': 'Kimi K3.2 Flash', '999': 'DeepSeek V4.1 Flash' }
  const info = { status: 'ready', models, modelLabels }
  assert.equal(choose(entry, info, {}).value, '999')
  assert.equal(choose(entry, { ...info, models: models.slice(0, -1) }, {}).value, '888')
  assert.equal(next(entry, info, new Set(['999'])), '888')
  assert.equal(choose(entry, { ...info, models: models.slice(0, -2) }, {}).value, '444')
  assert.equal(choose(entry, { ...info, models: [seed, '5101', 'test-flash'] }, {}).value, seed)
  assert.equal(choose(entry, { models: [seed, 'kimi-k3.2-flash', 'deepseek-v4.1-flash'] }, {}).value, 'deepseek-v4.1-flash')
  assert.equal(choose(entry, info, {}, seed).value, seed)
  assert.equal(choose(entry, info, { provider: 'doubao', model: '888' }).value, '888')
  assert.equal(choose({ ...entry, checked: [{ model: seed, checkedAt: 3 }] }, info, {}).value, seed)
  assert.equal(choose(entry, { ...info, models: [seed, '888'] }, {}, '999').value, '888')
  const format = '豆包工作返回的内容格式不完整。请重试或换一个模型。'
  assert.equal(run('assistantProblem')('lesson', format), format)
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
  assert.match(html, /WorkBuddy、WorkBuddy AI。独立的 CodeBuddy CLI 需单独授权/)
  assert.match(html, /已安装桌面端，缺少 CLI（1）.*Qoder CLI.*qodercli/)
  assert.match(html, /未检测到的工具（1）<\/summary><p>Qwen Code<\/p>/)
  assert.equal(run('localToolDetails(localToolGroups([]))'), '')
})

test('陪读设备各自选择音色，语言不同的同名音色不混用，禁用存储时仍可在本页选择', async t => {
  const { client, shelf } = await workspace(t)
  const voices = [
    { name: 'Default', voiceURI: 'same', lang: 'en-US' },
    { name: 'Default', voiceURI: 'same', lang: 'zh-CN' },
    { name: 'Phone', voiceURI: 'other', lang: 'en-GB' },
  ]
  const speech = { getVoices: () => voices }
  const before = await shelf.readState()
  const phone = await client(speech, { phone: true })
  phone.run(`
    localStorage.getItem = () => { throw Error('blocked') }
    localStorage.setItem = () => { throw Error('blocked') }
    rememberCompanionVoice('ttsVoice', 'other')
    rememberCompanionVoice('ttsVoiceZh', 'same')
  `)
  assert.equal(phone.run("pickBestSystemVoice('en-US').lang"), 'en-GB')
  assert.equal(phone.run("pickBestSystemVoice('zh-CN').lang"), 'zh-CN')
  const tablet = await client(speech, { phone: true })
  assert.equal(tablet.run("pickBestSystemVoice('en-US').lang"), 'en-US')
  tablet.run("localStorage.getItem = key => key === 'studio.device.ttsVoice' ? 'other' : null")
  assert.equal(tablet.run("pickBestSystemVoice('en-US').lang"), 'en-GB')
  assert.deepEqual(await shelf.readState(), before)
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
  assert.equal(run('books.length'), sampleIds.length)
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
  await click(`assist:${firstLocal}`)
  assert.equal(run('panel'),'assist')
  await submit({book:String(firstLocal)})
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
  await again.click(`assist:${firstLocal}`)
  await again.submit({book:String(firstLocal)})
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
    await w.click(`assist:${firstLocal}:0`)
    await w.submit({book:String(firstLocal),only:'0'})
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
  await cleared.click(`assist:${firstLocal}:0`)
  await cleared.submit({book:String(firstLocal),only:'0'})
  const reopened=await client()
  assert.equal(reopened.run('page().coach.lines[1].zh'),'译文 1-1')
  for (const k of ['question','yes','no','bridge']) assert.equal(reopened.run('page().'+k),'',k)
  assert.equal(reopened.run('assistPages(book,0).length'),0)
  await reopened.click('edit')
  await reopened.submit({text:'Hi!\nA new line.',question:'What is this?',yes:'',no:'',bridge:'',original:'original 0'})
  await reopened.click(`assist:${firstLocal}:0`)
  await reopened.submit({book:String(firstLocal),only:'0'})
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
  await w.click(`assist:${firstLocal}:0`)
  const task=w.submit({book:String(firstLocal),only:'0'})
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
  await w.click(`manage:${firstLocal}`)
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

test('CodeBuddy 微信确认后保留登录结果，试讲失败或重新查找时以新证据为准', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const merge = run('discoveryWithLogin'), state = run('assistantState')
  const entry = { id: 'buddy', availability: 'cli' }
  const info = { status: 'suggested', detected: true, loggedIn: null, models: ['qwen4-max', 'glm-5.4'] }
  const failed = { status: 'login_required', loggedIn: false }
  assert.equal(state(entry, {}, merge(entry, info, undefined, 'install')), '授权待确认')
  const confirmed = merge(entry, info, failed, 'login')
  assert.equal(state(entry, {}, confirmed), '已登录 · 待试讲')
  assert.equal(merge(entry, info, confirmed).loggedIn, true)
  assert.equal(merge(entry, failed, confirmed).loggedIn, false)
  assert.equal(merge(entry, info, failed).loggedIn, false)
  assert.equal(merge(entry, info, undefined).loggedIn, null)
  assert.equal(merge({ ...entry, bundledIn: 'WorkBuddy' }, info, undefined, 'login').loggedIn, null)
  assert.equal(merge({ ...entry, id: 'workbuddy' }, info, undefined, 'login').loggedIn, null)
  assert.equal(run('assistantModelChoices')(entry, confirmed, {}, 'glm-5v-turbo').value, 'qwen4-max')
  assert.match(run('assistantProblem')('vision', '模型不支持当前的推理设置'), /换个模型/)
})

test('常用助手缺失时提供应用内安装，区分独立授权、模型候选和真实试讲', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const choices = run('assistantChoices'), guide = run('assistantGuide'), details = run('assistantDetails')
  const state = run('assistantState')
  const local = ['claude', 'workbuddy', 'agy', 'codex', 'doubao', 'buddy'].map(id => ({
    id, availability: 'missing', downloadSize: id === 'workbuddy' ? undefined : 66000000,
  }))
  const ids = current => Array.from(choices({ local, api: [] }, current), x => x.id)
  assert.deepEqual(ids({}).slice(0, 4), ['agy', 'codex', 'buddy', 'doubao'])
  const installable = choices({ local, api: [] }, {}).find(x => x.id === 'buddy')
  assert.equal(run('assistantName')(installable.id), 'WorkBuddy')
  assert.equal(state(installable, {}), '可安装')
  assert.equal(guide(installable, {}, {}, '').action, 'install')
  local[0].availability = 'cli'
  assert.equal(ids({})[0], 'claude')
  assert.equal(ids({ provider: 'claude', model: 'existing' })[0], 'claude')
  for (const id of ['codex', 'agy', 'doubao']) {
    const entry = local.find(x => x.id === id)
    assert.equal(guide(entry, {}, {}, '').action, 'install')
    assert.match(guide(entry, {}, {}, '').text, /66 MB/)
    if (id === 'doubao') {
      assert.match(guide({ ...entry, downloadSize: undefined }, {}, {}, '').text, /暂不支持直接安装/)
      assert.match(details(entry, 'darwin'), /临时图片/)
      const cli = { ...entry, availability: 'cli' }
      const blocked = { status: 'no_image', loggedIn: false }
      assert.equal(state(cli, {}, blocked), '无法直接传图')
      assert.match(guide(cli, blocked, {}, '').text, /更新/)
      for (const status of ['image_check_failed', 'component_conflict']) {
        assert.equal(state(cli, {}, { status }), '传图待检查')
        assert.doesNotMatch(guide(cli, { status }, {}, '').text, /客户端|工作台/)
      }
    }
    const installed = { ...entry, availability: 'cli', loginSupported: true }
    assert.equal(guide(installed, { loggedIn: false }, {}, '').action, 'login')
    assert.match(state(installed, {}, { loggedIn: true }), /待试讲/)
    assert.doesNotMatch(state(installed, {}, { loggedIn: true }), /通过/)
    assert.match(details(entry, 'darwin'), /官方指南/)
  }
  const buddy = { id: 'buddy', availability: 'cli', loginSupported: true }
  const login = guide(buddy, { status: 'login_required' }, {}, '')
  assert.equal(login.action, 'login')
  assert.match(login.text, /微信登录/)
  assert.doesNotMatch(login.text, /CodeBuddy|CLI|终端/)
  assert.equal(state(buddy, {}, { status: 'suggested' }), '授权待确认')
  assert.equal(guide({ id: 'doubao', availability: 'cli' }, { status: 'storage_error' }, {}, '').action, undefined)
  assert.match(details(buddy, 'darwin'), /CodeBuddy CLI/)
  assert.doesNotMatch(details(buddy, 'darwin') + details({ id: 'doubao' }, 'darwin'), /客户端下载|内置组件授权/)
  assert.match(guide({ id: 'agy', availability: 'cli' }, { status: 'timeout' }, {}, '').text, /响应超时/)
  assert.match(details({ id: 'agy' }, 'win32'), /install.ps1/)
  assert.match(details({ id: 'agy' }, 'darwin'), /install.sh/)
})

test('Qoder 没列出固定型号时显示已登录，不让家长反复登录或启用旧型号', async t => {
  const { run } = await (await workspace(t)).client()
  const state = run('assistantRowState')
  const guide = run('assistantGuide')
  const entry = { id:'qoder', availability:'cli', checked:[{ model:'stale', checkedAt:3 }] }
  const current = { provider:'qoder', model:'stale', ready:true }
  const info = { status:'no_models', loggedIn:true, models:[] }
  const blocked = state(entry, current, info)
  assert.equal(blocked.status,'已登录')
  assert.equal(blocked.placeholder, '未列出固定型号')
  assert.equal(blocked.active,false)
  assert.equal(blocked.action,'details')
  assert.equal(blocked.choice?.value,'')
  assert.match(guide(entry, info, current, '').text, /已登录.*固定型号/)
  const cn = { ...entry, id:'qoder-cn' }
  const reply = guide(cn, info, current, '').text
  assert.match(reply, /Qoder 国内版.*已登录.*固定型号.*Auto/)
  assert.doesNotMatch(reply, /没有可用模型|账号无可用模型/)
  assert.match(run('assistantProblem')('account', 'Qoder 国内版 当前未列出固定型号。'), /固定型号/)
  assert.doesNotMatch(guide(cn, { ...info, loggedIn:null }, current, '').text, /已登录/)
  assert.equal(state({ ...entry, id:'agy' }, {}, { ...info, status:'account_restricted' }).status, '账号暂不可用')
})

test('列表按组件安装状态分组，查看或收起其他助手不改变当前助手和生效模型', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const list = run('assistantList')
  const active = { id: 'agy', availability: 'cli', checked: [{ model: 'old', checkedAt: 42 }] }
  const other = { id: 'codex', availability: 'cli' }
  const entries = [active, other, { id: 'buddy', availability: 'cli' },
    { id: 'doubao', availability: 'cli' }, { id: 'qoder', availability: 'desktop-only', downloadSize: 115232728 }]
  const current = { provider: 'agy', model: 'old', ready: true }
  const results = new Map([['agy', { detected: true, models: ['old', 'candidate'], modelLabels: { old: '原模型', candidate: '候选模型' } }]])
  const html = list(entries, other, current, results, false)
  assert.match(html, /已安装.*Antigravity.*正在使用.*未安装.*Qoder.*安装/s)
  assert.equal(html.match(/正在使用/g).length, 1)
  assert.match(html, /<select[^>]*>.*原模型.*候选模型.*<\/select>/s)
  const changed = list(entries, active, current, results, true, { drafts: new Map([['agy', 'candidate']]) })
  assert.match(changed, /value="candidate" selected>候选模型/)
  assert.match(changed, /待试备课.*试备课并使用/s)
  assert.doesNotMatch(changed, /正在使用|已启用/)
  assert.match(changed, /恢复原模型/)
})

test('首屏直接展示三种品牌，已验证的桌面连接也不会取代独立 CLI', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const choices = run('assistantChoices'), list = run('assistantList'), guide = run('assistantGuide')
  const work = { id: 'workbuddy', availability: 'cli', bundledIn: 'WorkBuddy AI' }
  const buddy = { id: 'buddy', availability: 'cli', loginSupported: true }
  const doubao = { id: 'doubao', availability: 'desktop-only', downloadSize: 200000000 }
  const qoder = { id: 'qoder', availability: 'missing', downloadSize: 115214149 }
  const registry = { local: [work, buddy, doubao, qoder, { id: 'opencode-free', downloadSize: 1 },
    ...['codex', 'agy', 'claude'].map(id => ({ id, availability: 'cli' }))], api: [] }
  const current = { provider: 'codex', ready: true, model: 'keep' }
  const html = list(choices(registry, {}), null, {}, new Map(), false)
  for (const label of ['豆包工作', 'WorkBuddy', 'Qoder', '免费试用', '查看其他助手']) assert.ok(html.includes(label))
  // 已安装和待安装分组，三个品牌均无需展开，桌面端不算已装组件。
  assert.deepEqual([...html.matchAll(/data-assistant="([^"]+)"/g)].map(match => match[1]),
    ['buddy', 'agy', 'doubao', 'qoder', 'opencode-free'])
  assert.match(html, /已安装 · 2.*WorkBuddy.*未安装 · 3.*豆包工作.*Qoder/)
  assert.doesNotMatch(html, /CodeBuddy|CLI|命令行|终端|模型 ID|aria-pressed="true"/)
  assert.equal(html.match(/WorkBuddy/g).length, 1)
  work.checked = [{ model: 'old', checkedAt: 88 }]
  for (const account of [{}, current, { provider: 'workbuddy', model: 'keep' }]) {
    const tencent = choices(registry, account).filter(x => x === work || x === buddy)
    assert.equal(tencent.length, 1)
    assert.equal(tencent[0], buddy)
  }
  const more = list(choices(registry, current), buddy, current, new Map(), true)
  assert.equal(more.match(/data-assistant="([^"]+)"/)[1], 'codex')
  assert.match(more, /Codex.*正在使用/)
  assert.equal(more.match(/WorkBuddy/g).length, 1)
  assert.equal(guide(qoder, {}, {}, '').action, 'install')
  assert.match(guide(qoder, {}, {}, '').text, /116 MB.*浏览器登录/)
  const installed = { ...qoder, availability: 'cli', loginSupported: true }
  const login = guide(installed, { loggedIn: false }, current, '')
  assert.equal(login.action, 'login')
  assert.match(login.text, /浏览器/)
  assert.doesNotMatch(login.text, /CLI|命令行|终端|模型 ID/)
  assert.doesNotMatch(run('assistantDetails')(installed, 'win32'), /antigravity/)
  const suggested = { status: 'suggested', detected: true, loggedIn: null, models: ['demo-vl'] }
  const first = guide(buddy, suggested, current, 'demo-vl')
  assert.equal(first.action, 'login')
  assert.equal(first.existing, true)
  assert.equal(guide(buddy, suggested, current, 'demo-vl', true), null)
  assert.equal(guide(buddy, { ...suggested, loggedIn: true }, current, 'demo-vl'), null)
  assert.equal(guide(buddy, { status: 'plan_restricted', message: '套餐不支持' }, current, '').action, 'alternative')
  const bundleOnly = { ...buddy, loginSupported: false, bundledIn: 'WorkBuddy' }
  assert.equal(choices({ local: [work, bundleOnly], api: [] }, current).length, 0)
})

test('优先选择可识图候选，保留用户选择，Qoder 未核实登录和模型列表时不复用旧记录', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const pick = run('assistantModelChoices')
  const choice = (id, models, modelLabels) => pick({ id, availability: 'cli' }, { models, detected: true, modelLabels }, {}).value
  assert.equal(choice('buddy', ['default-model', 'glm-5v-turbo', 'kimi-k2.5']), 'glm-5v-turbo')
  assert.equal(choice('buddy', ['default-model', 'fast-model', 'gpt-5.4', 'gemini-3.5-flash']), 'gemini-3.5-flash')
  assert.equal(choice('doubao', ['99', '77'], { 99: '豆包 2.0', 77: '豆包 2.2 Turbo' }), '77')
  assert.equal(choice('qoder', ['auto', 'basic', 'qwen-vl']), 'qwen-vl')
  const current = { provider: 'qoder', model: 'old', ready: true }
  const entry = { id: 'qoder', availability: 'cli', checked: [{ model: 'old', checkedAt: 12 }] }
  for (const status of ['login_required', 'unknown', 'error', 'unsupported', 'network_error', 'plan_restricted', 'quota_exhausted']) {
    assert.equal(pick(entry, { status, models: [] }, current, 'old').value, '')
  }
  assert.equal(pick(entry, { models: ['new-vl'] }, current, 'old').value, 'new-vl')
  assert.equal(pick(entry, { models: ['old', 'new-vl'] }, current).value, 'old')
  assert.equal(pick(entry, { models: ['old', 'new-vl'] }, current, 'new-vl').value, 'new-vl')
  const next = run('nextAssistantModel')
  const choices = { models: ['old', 'new-vl', 'auto', 'demo-tts', 'third-vision'] }
  assert.equal(next(entry, choices, new Set(['new-vl'])), 'old')
  assert.equal(next(entry, choices, new Set(['old', 'new-vl'])), 'third-vision')
  assert.equal(next(entry, choices, new Set(['old', 'new-vl', 'third-vision'])), '')
})

test('模型权限不足时只建议更换，识图可重试，网络和书库故障不消耗下一个候选', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const recovery = run('trialRecovery')
  assert.equal(recovery('account', 'Qoder 无法使用所选模型，请核对模型名称和账号权限。'), 'change')
  assert.equal(recovery('vision', '模型不支持当前的推理设置'), 'change')
  assert.equal(recovery('vision', '没有正确读出两张测试图。'), 'retry')
  assert.equal(recovery('lesson', '试讲稿缺少英文台词，请重试或换一个模型。'), 'retry')
  for (const reason of ['连接中断', '检查网络后重试', '写入失败', '无法保存或读回', '登录已过期', '额度已用完'])
    for (const stage of ['lesson', 'vision', 'account']) assert.equal(recovery(stage, reason), '')
})

test('跨页备课的逐句译文跟随原句，常用表达与预习共用同一份收藏', async t => {
  const { client } = await workspace(t)
  const w = await client()
  await w.click('layout:A')
  await w.click('edit')
  await w.submit({
    text:'Come closer.\nLook at the rain.',
    translations:[null, { text:'Look at the rain.', zh:'看看外面的雨。' }],
  })
  assert.match(w.elements['#app'].innerHTML, /看看外面的雨。/)
  await w.click('collect:1')
  await w.run('flushState()')

  const next = await client()
  assert.equal(next.run('page().coach.lines[0]'), null)
  assert.equal(next.run('page().coach.lines[1].zh'), '看看外面的雨。')
  assert.equal(next.run('state.favorites[0].zh'), '看看外面的雨。')
  assert.match(next.run('stateTools.formatBookMarkdown(book,state)'), /看看外面的雨。/)
  await next.click('learn:1')
  assert.equal(next.run('practice.cards[0].text'), 'Look at the rain.')
  await next.click('train:star')
  await next.click('close')
  assert.equal(next.run('state.favorites.length'), 0)
  await next.click('edit')
  await next.submit({ text:'Come closer.\nListen to the rain.' })
  assert.doesNotMatch(next.elements['#app'].innerHTML, /看看外面的雨。/)
  assert.doesNotMatch(next.run('stateTools.formatBookMarkdown(book,state)'), /看看外面的雨。/)
  await next.run('flushState()')
})

test('分镜选页和陪读进度分开保存，选中字幕后可以重听或从这句接着读', async t => {
  const { client } = await workspace(t)
  const played = []
  const { click, run, submit } = await client({ speak(u) { played.push(u) }, cancel() {}, getVoices: () => [] })
  run('globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text=text } }')
  await click('book:1')
  await click('locate:1')
  await click('edit:0')
  await submit({ text: 'Bear steps outside.' })
  assert.equal(run('page(0).line'), 'Bear steps outside.')
  assert.equal(run('idx'), 1)
  assert.equal(run('positionOf(book)'), 1)
  await click('readAt:2')
  assert.equal(run('idx'), 2)
  assert.equal(run('lyric'), 0)
  await click('chooseLine:1')
  const line = run('captionRows()[1].text')
  await click('replay')
  assert.equal(played.at(-1).text, line)
  await click('speak:all')
  assert.equal(played.length, 2)
  assert.equal(played.at(-1).text, line)
  await click('next')
  assert.equal(run('lyric'), 0)
  assert.equal(run('speakId'), '')
  await click('exit')
  assert.equal(run('idx'), 1)
  assert.equal(run('positionOf(book)'), 3)
  await run('flushState()')
  const next = await client(null, { title:run('book.name') })
  assert.equal(next.run('idx'), 3)
  assert.equal(next.run('variant'), 'C')
})

test('陪读中切换画面并调整声音不打断当前句，电脑和手机各自记住布局', async t => {
  const { client, shelf } = await workspace(t)
  const played = []
  const { click, run } = await client({ speak(u) { played.push(u) }, cancel() {}, getVoices: () => [] })
  run('globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text=text } }')
  await click('book:1')
  await click('readAt:2')
  await click('chooseLine:1')
  await click('speak:all')
  await click('readerLayout')
  assert.equal(run('document.documentElement.dataset.reading'),'picture')
  await click('toggleChrome')
  assert.equal(run('document.documentElement.dataset.controls'),'hidden')
  await click('tempo')
  run("setTuning('speed',1.03); setTuning('intensity',25)")
  await click('close')
  assert.equal(run('speakId'),'all')
  assert.equal(run('lyric'),1)
  assert.equal(played.length,1)
  await click('speak:all')
  await click('replay')
  assert.equal(played.at(-1).text,played[0].text)
  assert.equal(played.at(-1).rate,1.03)
  assert.ok(played.at(-1).pitch < played[0].pitch)
  await click('exit')
  assert.equal(run('document.documentElement.dataset.reading'),undefined)
  await run('flushState()')
  const fresh = await client(null,{title:run('book.name')})
  await fresh.click('read')
  assert.equal(fresh.run('pictureView()'),true)
  await fresh.click('exit')
  await fresh.run('flushState()')
  const phone = await client(null,{phone:true})
  await phone.click('readbook:1')
  assert.equal(phone.run('pictureView()'),false)
  await phone.click('readerLayout')
  await phone.click('exit')
  await phone.click('readbook:1')
  assert.equal(phone.run('pictureView()'),true)
  await phone.click('readerLayout:side')
  await phone.run('flushState()')
  const saved = await shelf.readState()
  assert.deepEqual([saved.readerLayout,saved.speed,saved.intensity],['picture',1.03,25])
})

test('授权失败、额度用尽或没有模型时均可单独更新组件，应用内安装明确告知版本、大小和范围', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const component = run('componentInfo')
  for (const id of ['buddy', 'doubao', 'qoder']) {
    const installed = { id, availability: 'cli', updateSupported: true, component: 'managed', packageVersion: '2.0.0' }
    const guide = run('assistantGuide')({ ...installed, availability: 'missing', downloadSize: 22132122 }, {}, {}, '')
    assert.equal(guide.action, 'install')
    assert.match(guide.text, /2\.0\.0.*23 MB/)
    assert.doesNotMatch(guide.text, /CLI|终端|命令行|Node\.js|客户端/)
    for (const status of ['login_required', 'quota_exhausted', 'unsupported']) {
      const check = component({ ...installed, status })
      assert.equal(check.action, 'check-update')
      assert.equal(check.label, '检查更新')
      assert.match(check.text, /2\.0\.0/)
    }
    const preview = { available: true, version: '2.4.0', currentVersion: '2.0.0', size: 91001000 }
    const update = component(installed, preview)
    assert.equal(update.action, 'update')
    assert.match(update.label, /更新至 2\.4\.0/)
    assert.match(update.text, /92 MB/)
    assert.doesNotMatch(update.text, /CLI|命令行|试讲已通过/)
    const outside = { ...installed, component: 'system', packageVersion: undefined }
    assert.match(component(outside, preview).text, /不改动.*原/)
    const same = component(installed, { available: false, version: '2.0.0', currentVersion: '2.0.0' })
    assert.equal(same.action, 'check-update')
    assert.match(same.text, /最新/)
    assert.match(component(installed, { available: false, version: '1.9.8', currentVersion: '2.0.0' }).text, /无需更新/)
    assert.equal(component({ ...installed, updateSupported: false }), null)
    assert.equal(component({ ...installed, availability: 'missing' }), null)
    assert.match(component(outside, { ...preview, currentVersion: null, repair: true }).label, /安装/)
  }
})

test('组件更新先检查再确认，按流展示进度，页面只提交助手和选中的版本', async t => {
  const { client } = await workspace(t)
  const { run } = await client()
  const request = run('requestAssistantSetup'), progress = run('componentProgress')
  const version = '2.2.3', controller = new AbortController()
  const sent = [], labels = []
  const send = async (url, options) => {
    assert.equal(url, '/api/assistant/setup')
    assert.equal(options.signal, controller.signal)
    const body = JSON.parse(options.body)
    sent.push(body)
    const events = body.action === 'check-update' ? [{ result: { done: true, version, available: true } }] :
      [{ percent: 34 }, { unpacking: true }, { verifying: true }, { result: { done: true, changed: true, version } }]
    return new Response(events.map(e => JSON.stringify(e)).join('\n'))
  }
  const onEvent = e => { const text = progress(e, 'doubao'); if (text) labels.push(text) }
  const preview = await request('doubao', 'check-update', controller.signal, onEvent, undefined, send)
  assert.equal(preview.available, true)
  assert.equal(labels.length, 0)
  const updated = await request('doubao', 'update', controller.signal, onEvent, preview.version, send)
  assert.equal(updated.changed, true)
  assert.deepEqual(sent, [
    { provider: 'doubao', action: 'check-update', confirm: true },
    { provider: 'doubao', action: 'update', confirm: true, version },
  ])
  assert.match(labels.join(' '), /豆包工作.*34%.*安装.*启动/)
})
