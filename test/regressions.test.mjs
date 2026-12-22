import './isolated-shelf.mjs'
import { sampleLesson, stubRuntime } from './guide-fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdtemp, readFile, writeFile, mkdir, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import os from 'node:os'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { studio } from '../server.mjs'
import { createShelf, atomicWrite, formatBookMarkdown } from '../shelf.mjs'
import { changesBetween, editKey, position } from '../public/state.mjs'
import { validateTTSConfig } from '../tts.mjs'
import { configuration } from '../providers.mjs'
import { prepare, lessonFingerprint } from '../lessons.mjs'

const img = await readFile(new URL('../public/images/bear1.jpg', import.meta.url))
const jpeg = 'data:image/jpeg;base64,' + img.toString('base64')

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-check-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { dir, configDir: join(dir, 'config'), shelfDir: join(dir, 'books') }
}
async function start(t, options) {
  const s = studio({ ...stubRuntime, invoke: async () => sampleLesson(), persistConfig: true, initial: { provider: 'buddy', model: 'hy4std' }, ...options })
  await s.hydrate()
  await new Promise((done) => s.listen(0, '127.0.0.1', done))
  t.after(() => s.shutdown())
  const url = 'http://127.0.0.1:' + s.address().port
  async function send(path, data, method = data ? 'POST' : 'GET', scope = s.shelf.status().shelfId) {
    const r = await fetch(url + '/api/' + path, {
      method, headers: { Origin: url, 'Content-Type': 'application/json', 'X-Shelf-Id': scope },
      body: data ? JSON.stringify(data) : undefined,
    })
    const json = r.headers.get('content-type')?.includes('application/json')
    return { status: r.status, value: json ? await r.json() : await r.text(), cache: r.headers.get('x-audio-cache') }
  }
  return { s, send }
}
async function add(shelf, count = 2) {
  const pages = []
  for (let i = 0; i < count; i++) {
    pages.push({ number: i + 1, title: '画面' + i, stored: await shelf.savePageImage('local-1', 'image/jpeg', img) })
  }
  return shelf.saveBook({ id: 'local-1', name: '样本', custom: true, pages, beats: [[0, '开始', '提示']] })
}

test('旧窗口不能覆盖新书页、误删另一窗口的待保存图片或撤销已删除的书', async (t) => {
  const opts = await setup(t)
  const shelf = createShelf(opts)
  const other = createShelf(opts)
  const initial = await add(shelf, 1)
  const prev = await other.getBook(initial.id)
  const added = await shelf.savePageImage(initial.id, 'image/jpeg', img)
  const pending = await other.savePageImage(initial.id, 'image/jpeg', img)
  const updated = await shelf.saveBook({ ...initial, pages: [...initial.pages, { stored: added }] })
  const repeated = await shelf.saveBook({ ...initial, pages: [...initial.pages, { stored: added }] })
  assert.equal(repeated.revision, updated.revision)
  await assert.rejects(other.saveBook({ ...prev, name: '旧窗口改名' }), /其他窗口/)
  assert.equal((await shelf.getBook(initial.id)).pages.length, 2)
  assert.ok(await other.readPageImage(initial.id, added.file))
  assert.ok(await shelf.readPageImage(initial.id, pending.file))
  await assert.rejects(shelf.saveBook({ ...updated, pages: [updated.pages[0]] }), /移除/)
  const trimmed = await shelf.saveBook({ ...updated, pages: [updated.pages[0]] }, [updated.pages[1].pageId])
  assert.equal(await shelf.readPageImage(initial.id, added.file), null)
  assert.ok(await shelf.readPageImage(initial.id, pending.file))
  await assert.rejects(other.deleteBook(initial.id, updated.revision), /发生变化/)
  await shelf.deleteBook(initial.id, trimmed.revision)
  await assert.rejects(other.saveBook(prev), /其他窗口/)
  assert.equal(await shelf.getBook(initial.id), null)
  assert.deepEqual(await readdir(opts.shelfDir), [])
})

test('旧版笔记、手改讲稿、档案、进度和导出跟随原图，调序清除旧断点', async (t) => {
  const shelf = createShelf(await setup(t))
  const b = await add(shelf)
  await shelf.writeState({ name: '测试', age: 7, level: 2, pos: { 'local-1': 0 },
    edits: { 'local-1-0': { note: '图零的笔记', text: 'Picture zero.' } } })
  const book = await shelf.saveBook({ ...b, pages: b.pages.toReversed(), prepResume: { pages: [{}] } })
  const { state } = await shelf.snapshot()
  assert.equal(state.profiles[0].age, 7)
  assert.equal(state.level, 2)
  assert.equal(position(book, state.pos[book.id]), 1)
  assert.equal(state.edits[editKey(book, 0)], undefined)
  assert.equal(state.edits[editKey(book, 1)].note, '图零的笔记')
  assert.equal(book.beats[0][0], 1)
  assert.equal(book.prepResume, undefined)
  assert.match(formatBookMarkdown(book, state), /第 2 页 · 画面0[\s\S]*Picture zero\.[\s\S]*图零的笔记/)
})

test('不同设备并发改进度、笔记和记录可合并，同字段冲突保留书库版本', async (t) => {
  const opts = await setup(t)
  const a = createShelf(opts), b = createShelf(opts)
  const book = await add(a)
  const key = editKey(book, 0)
  const { state } = await a.snapshot()
  const left = structuredClone(state), right = structuredClone(state)
  left.edits[key] = { note: '手机笔记' }
  right.edits[key] = { text: '手改讲稿' }
  left.history.push({ id: 'a', note: '记录一' })
  right.history.push({ id: 'b', note: '记录二' })
  right.pos[book.id] = book.pages[1].pageId
  await Promise.all([a.patchState(changesBetween(state, left)), b.patchState(changesBetween(state, right))])
  const merged = (await b.snapshot()).state
  assert.deepEqual(merged.edits[key], { note: '手机笔记', text: '手改讲稿' })
  assert.equal(merged.history.length, 2)
  assert.equal(merged.pos[book.id], book.pages[1].pageId)
  right.edits[key].note = '不同的笔记'
  assert.equal((await b.patchState(changesBetween(state, right))).conflict, true)
  assert.equal((await a.readState()).edits[key].note, '手机笔记')
})

test('Windows 文件替换连续失败也不会删除旧文件', async (t) => {
  const opts = await setup(t)
  const file = join(opts.dir, 'test.json')
  await writeFile(file, 'intact')
  let attempts = 0
  const { rename } = fs, { platform } = os
  try {
    os.platform = () => 'win32'
    fs.rename = async () => { attempts++; throw Object.assign(new Error('busy'), { code: 'EPERM' }) }
    syncBuiltinESMExports()
    await assert.rejects(atomicWrite(file, 'new'), /busy/)
  } finally {
    fs.rename = rename
    os.platform = platform
    syncBuiltinESMExports()
  }
  assert.ok(attempts > 1)
  assert.equal(await readFile(file, 'utf8'), 'intact')
  assert.deepEqual(await readdir(opts.dir), ['test.json'])
})

test('复制书库不能通过目录别名或盘符大小写把目标放进原书库', async t => {
  const { dir, configDir } = await setup(t)
  const shelf = createShelf({ configDir })
  const source = await shelf.ensureShelf()
  const alias = join(dir, '书库别名')
  await fs.symlink(source, alias, process.platform === 'win32' ? 'junction' : 'dir')
  const targets = [source, alias]
  if (process.platform === 'win32') targets.push(source.toUpperCase())
  // 即使边界检查回归，测试也不能真的执行递归复制。
  const original = fs.cp
  try {
    fs.cp = async () => assert.fail('不应执行复制')
    syncBuiltinESMExports()
    for (const target of targets) {
      await assert.rejects(shelf.switchShelfDir(join(target, '新建', '副本'), 'copy'), /原书库内部/)
    }
  } finally {
    fs.cp = original
    syncBuiltinESMExports()
  }
  assert.deepEqual(await readdir(source), [])
  assert.equal(await shelf.getShelfDir(), source)
})

test('Windows 资源管理器复制的带引号路径可以切换和复制书库', { skip: process.platform !== 'win32' }, async t => {
  const { dir, configDir } = await setup(t)
  const shelf = createShelf({ configDir })
  const source = join(dir, '书库 [A] & B')
  await mkdir(source)
  assert.equal(await shelf.switchShelfDir('  "' + source + '"  '), source)
  await shelf.writeState({ name: '已保存' })
  const target = join(dir, '书库 [A] & B 备份')
  const copy = await shelf.switchShelfDir('"' + target + '"', 'copy')
  assert.equal(copy, join(target, '绘本搭子书库'))
  assert.equal((await shelf.readState()).name, '已保存')
  await assert.rejects(shelf.switchShelfDir('""'), /有效/)
  await assert.rejects(shelf.switchShelfDir('C:相对路径'), /完整路径/)
  assert.equal(await shelf.getShelfDir(), copy)
})

test('切换目录优先于旧 Mac 设置，旧窗口写入被拒绝，错误提示指向文件夹', async (t) => {
  const { dir, configDir } = await setup(t)
  const old = process.env.STUDIO_LEGACY_SHELF
  process.env.STUDIO_LEGACY_SHELF = join(dir, 'old')
  t.after(() => { if (old == null) delete process.env.STUDIO_LEGACY_SHELF
    else process.env.STUDIO_LEGACY_SHELF = old })
  const { send, s } = await start(t, { configDir })
  const a = (await send('shelf/snapshot')).value
  assert.equal(a.folder, process.env.STUDIO_LEGACY_SHELF)
  const missing = await send('shelf/folder', { path: join(dir, 'missing') })
  assert.match(missing.value.error, /找不到该文件夹/)
  const target = join(dir, 'new')
  await mkdir(target)
  assert.equal((await send('shelf/folder', { path: target })).status, 200)
  assert.equal(await s.shelf.getShelfDir(), target)
  const patch = { changes: [{ path: ['edits', 'sock-page-0', 'note'], value: '新笔记' }] }
  assert.equal((await send('shelf/state', patch, 'PATCH', a.shelfId)).status, 409)
  assert.equal((await send('shelf/state', {}, 'PUT')).status, 409)
  assert.equal((await send('shelf/state', patch, 'PATCH')).status, 200)
  const after = createShelf({ configDir })
  assert.equal(await after.getShelfDir(), target)
  assert.equal((await after.readState()).edits['sock-page-0'].note, '新笔记')
  assert.deepEqual(await readdir(a.folder), [])
})

test('旧目录不可用时能切到可读书库，损坏的书库不能接管设置', async (t) => {
  const { dir, configDir } = await setup(t)
  const source = join(dir, 'unavailable'), target = join(dir, 'ok'), broken = join(dir, 'broken')
  await writeFile(source, 'not a directory')
  await mkdir(target)
  await mkdir(broken)
  await writeFile(join(broken, '偏好与笔记.json'), '{')
  const shelf = createShelf({ configDir })
  await shelf.writeConfig({ shelfDir: source })
  await assert.rejects(shelf.snapshot())
  assert.equal(await shelf.switchShelfDir(target), target)
  await assert.rejects(shelf.switchShelfDir(broken), /已保留原文件/)
  assert.equal((await shelf.readConfig()).shelfDir, target)
  assert.equal((await shelf.snapshot()).folder, target)
  assert.equal(await readFile(join(broken, '偏好与笔记.json'), 'utf8'), '{')
  const invalid = JSON.stringify({ edits: null, history: 'unexpected' })
  await writeFile(join(broken, '偏好与笔记.json'), invalid)
  await assert.rejects(shelf.switchShelfDir(broken), /偏好与笔记/)
  assert.equal((await shelf.readConfig()).shelfDir, target)
  assert.equal((await shelf.snapshot()).folder, target)
  assert.equal(await readFile(join(broken, '偏好与笔记.json'), 'utf8'), invalid)
})

test('升级保留用户选中的模型，不延用旧版无法区分跳过的通过名单', async (t) => {
  const opts = await setup(t)
  await mkdir(opts.configDir)
  const choice = 'buddy|hy4flash'
  await writeFile(join(opts.configDir, 'config.json'), JSON.stringify({ choice, verifiedModels: [choice] }))
  let checks = 0
  const { send } = await start(t, { ...opts, verify: async () => { checks++ } })
  const status = (await send('status')).value
  assert.equal(status.model, 'hy4flash')
  assert.equal(status.verification, 'untested')
  assert.equal(status.ready, false)
  await send('provider', { provider: 'buddy', model: 'hy4flash' })
  assert.equal(checks, 1)
  assert.equal((await (await start(t, opts)).send('status')).value.ready, true)
})

test('跳过、复测失败、通过及重启状态独立，切回已验证模型仍记住选择', async (t) => {
  const opts = await setup(t)
  let passes = false, checks = 0
  const verify = async () => { checks++; if (!passes) throw Error('probe failed') }
  const first = await start(t, { ...opts, verify })
  const a = { provider: 'buddy', model: 'hy4std' }, b = { ...a, model: 'hy4flash' }
  const skipped = (await first.send('provider', { ...a, skipVerify: true })).value
  assert.equal(skipped.ready, false)
  assert.equal(skipped.verification, 'skipped')
  assert.equal(checks, 0)
  assert.equal((await first.send('provider', { ...a, test: true })).status, 400)
  assert.equal((await first.send('status')).value.verification, 'failed')
  const second = await start(t, { ...opts, verify })
  assert.equal((await second.send('status')).value.ready, false)
  passes = true
  for (const info of [a, b, a]) assert.equal((await second.send('provider', info)).value.ready, true)
  assert.equal(checks, 3)
  const third = await start(t, { ...opts, verify })
  assert.equal((await third.send('status')).value.model, a.model)
  passes = false
  assert.equal((await third.send('provider', { ...a, test: true })).status, 400)
  assert.equal((await third.send('status')).value.ready, false)
  assert.equal((await (await start(t, opts)).send('status')).value.verification, 'failed')
})

test('自定义代理重启能恢复地址，接口拒绝未经许可的查询参数且不记录密钥', async (t) => {
  const opts = await setup(t)
  const endpoint = 'http://127.0.0.1:8880/v1'
  const model = { provider: 'custom', endpoint, model: 'demo-vl' }
  const proxy = await start(t, { ...opts, verify: async () => {} })
  await proxy.send('provider', model)
  const { value } = await (await start(t, opts)).send('status')
  assert.equal(value.endpoint, endpoint + '/chat/completions')
  assert.equal(value.requiresKey, false)
  assert.equal(value.visionReady, true)
  assert.equal(value.ready, false, 'API 实测记录仅限本次进程')
  assert.throws(() => configuration({ ...model, endpoint: endpoint + '?extra=example' }), /参数/)
  assert.throws(() => validateTTSConfig({ ...model, endpoint: endpoint + '?extra=example' }), /参数/)
  const fake = 'ephemeral-input'
  await proxy.send('tts/config', { provider: 'custom', endpoint, key: fake })
  assert.ok(!(await readFile(join(opts.configDir, 'config.json'), 'utf8')).includes(fake))
})

test('更换语音模型或语言重新合成，重启后无密钥可复播缓存，不可生成新音频', async (t) => {
  const opts = await setup(t)
  let calls = 0
  const synthesize = async () => Buffer.from('audio-' + (++calls))
  const { send } = await start(t, { ...opts, synthesize })
  const tts = { provider: 'openai', model: 'tts-1', voice: 'alloy', key: 'simulated-input' }
  const item = { text: 'Read', speed: 1, lang: 'en-US', bookId: 'sock' }
  await send('tts/config', tts)
  assert.equal((await send('tts', item)).cache, 'miss')
  assert.equal((await send('tts', item)).cache, 'hit')
  await send('tts/config', { ...tts, model: 'gpt-4o-mini-tts' })
  assert.equal((await send('tts', item)).cache, 'miss')
  assert.equal((await send('tts', { ...item, lang: 'zh-CN' })).cache, 'miss')
  const restart = await start(t, { ...opts, synthesize })
  const cached = await restart.send('tts', item)
  assert.equal(cached.cache, 'hit')
  assert.equal(cached.value, 'audio-2')
  assert.equal((await restart.send('tts', { ...item, text: 'Other' })).status, 400)
  assert.equal(calls, 3)
})

test('不同模型、档案、顺序、旋转、原文与新图片不能复用旧断点', async () => {
  const base = { provider: 'buddy', model: 'hy4std', mode: 'book', level: 1, reply: 0,
    ageMonths: 42, profileId: 'child-1', style: 'story', images: [jpeg, jpeg],
    pageIds: [['a', 0], ['b', 0]], originals: ['', ''] }
  const resume = { fingerprint: lessonFingerprint(base) }
  let calls = 0
  for (const change of [{ model: 'hy4flash' }, { profileId: 'child-2' }, { ageMonths: 43 },
    { pageIds: base.pageIds.toReversed() }, { pageIds: [['a', 90], ['b', 0]] },
    { images: [jpeg] }, { originals: ['Changed', ''] }, { style: 'detail' }, { teachLang: 'zh' }]) {
    await assert.rejects(prepare({ ...base, ...change, resume }, async () => { calls++ }), /无法沿用/)
  }
  assert.equal(calls, 0)
})
