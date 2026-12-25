import './isolated-shelf.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { once } from 'node:events'

const root = await mkdtemp(join(tmpdir(), 'studio-免费 试讲-'))
process.env.STUDIO_CONFIG_DIR = root
after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
const { installPackage, packagePaths, packages } = await import('../assistant-packages.mjs')
const { canSetup } = await import('../assistant-setup.mjs')
const { candidates, catalog } = await import('../catalog.mjs')
const { configuration } = await import('../providers.mjs')

const free = 'opencode-free'
const model = 'opencode/deepseek-v4.1-flash-free'
const offer = {
  id: model.slice('opencode/'.length), name: 'DeepSeek V4.1 Flash Free', owned_by: 'opencode', type: 'chat',
  modalities: { input: ['text', 'image/jpeg', 'image/png'], output: ['text'] },
  cost: { text: { input: { price: 0, cache: { read: 0 } }, output: { price: 0 } } },
}

test('免费试用在四种桌面平台提供可校验的独立组件，没有登录入口', async () => {
  assert.equal(canSetup(free, 'install'), true)
  assert.equal(canSetup(free, 'login'), false)
  assert.equal(canSetup('opencode', 'install'), false)
  for (const os of ['win32', 'darwin']) for (const arch of ['x64', 'arm64']) {
    const win = os === 'win32'
    const { release, managed, entry } = packagePaths(free, os, arch, '/home', null, win ? 'C:\\试 讲' : '/试 讲')
    const platform = (win ? 'windows' : 'darwin') + '-' + arch
    assert.equal(release.url, 'https://registry.npmjs.org/@opencode/cli-' + platform +
      '/-/cli-' + platform + '-' + release.version + '.tgz')
    assert.match(release.sha512, /^[0-9a-f]{128}$/)
    assert.ok(release.size > 0)
    assert.equal(entry, win ? 'package\\bin\\opencode.exe' : 'package/bin/opencode')
    assert.ok(managed.endsWith(entry))
  }
  assert.equal(packagePaths(free, 'linux', 'x64', '/home').managed, undefined)
  const entry = (await catalog()).local.find(x => x.id === free)
  assert.equal(entry.name, '免费试用')
  assert.equal(entry.loginSupported, false)
})

test('只列出免费聊天模型，排除纯文本、单一图片格式、收费及不明价格，换行格式不影响本机交集', async () => {
  const { freeVisionModels } = await import('../opencode-free.mjs')
  const other = 'opencode/hy4-flash-free'
  const data = [
    { ...offer, id: 'hy4-flash-free', name: 'HY4 Flash Free' }, offer, offer,
    { ...offer, id: 'hidden-free', type: 'moderation' },
    { ...offer, id: 'undetermined-free', cost: {} },
    { ...offer, id: 'missing-price-free', cost: { text: { input: { price: 0 } } } },
    { ...offer, id: 'image-cost-free', cost: { ...offer.cost, image: { price: 1 } } },
    { ...offer, id: 'output-cost-free', cost: { text: { input: { price: 0 }, output: { price: 1 } } } },
    { ...offer, id: 'unknown-cost-free', cost: { ...offer.cost, image: {} } },
    { ...offer, id: 'auto-free' },
    { ...offer, id: 'images-only-free', modalities: { ...offer.modalities, input: ['image/jpeg', 'image/png'] } },
    { ...offer, id: 'plain-free', modalities: { input: ['text'], output: ['text'] } },
    { ...offer, id: 'jpeg-free', modalities: { input: ['image/jpeg'], output: ['text'] } },
    { ...offer, id: 'judge-free', modalities: { ...offer.modalities, output: ['decision'] } },
    { ...offer, id: 'paid' }, { ...offer, id: 'other/x-free' }, { ...offer, id: 'new-free', owned_by: 'other' }, null,
  ]
  const listed = freeVisionModels(data)
  assert.deepEqual(listed.models, [model, other])
  assert.equal(listed.modelLabels[model], 'DeepSeek V4.1 Flash')
  assert.deepEqual(freeVisionModels(data, other + '\r\nopencode/paid\r\n').models, [other])
  assert.deepEqual(freeVisionModels(data, model + '\n').models, [model])
  assert.deepEqual(freeVisionModels(data, '').models, [])
  const conflict = { ...offer, cost: { ...offer.cost, image: { price: 1 } } }
  assert.deepEqual(freeVisionModels([conflict, offer]).models, [])
  assert.deepEqual(freeVisionModels([offer, conflict]).models, [])
})

test('下载前可以先选免费模型，临时断网、无候选和重新上架时不复用过期目录', async t => {
  let response = { data: [offer] }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://opencode.ai/inference/v1/models')
    assert.equal(options.redirect, 'error')
    assert.equal(options.body, undefined)
    assert.equal(options.headers, undefined)
    return Response.json(response)
  })
  assert.deepEqual((await candidates(free)).models, [model])
  response = { data: [] }
  assert.equal((await candidates(free)).status, 'no_free_models')
  response = { error: 'private-only' }
  const down = await candidates(free)
  assert.equal(down.status, 'network_error')
  assert.deepEqual(down.models, [])
  assert.doesNotMatch(down.message, /private-only|登录/)
  response = { data: [offer] }
  assert.equal((await candidates(free)).detected, true)
})

test('仅供试用的端点不用于家庭备课，明确保留输入的型号在选择前说明期限', async () => {
  const { freeVisionModels } = await import('../opencode-free.mjs')
  const trials = ['nemotron-3.5-lightning-free', 'nemotron-3.5-super-vl-free']
  const retained = { ...offer, id: 'muse-ember-1.1-free', name: 'Muse Ember 1.1 Free' }
  const list = freeVisionModels([retained, ...trials.map(id => ({ ...offer, id }))])
  assert.deepEqual(list.models, ['opencode/' + retained.id])
  assert.match(list.modelLabels[list.models[0]], /Muse Ember.*保留.*30 天/)
  assert.deepEqual(list.modelNotices, { 'opencode/muse-ember-1.1-free': '该模型会保留数据 30 天。' })
  for (const id of trials) assert.throws(() => configuration({ provider: free, model: 'opencode/' + id }), /免费/)
})

test('免费入口拒绝跳过试讲、手填付费型号、其他供应商和自动路由，保留独立 OpenCode 的选择', () => {
  const choice = { provider: free, model }
  for (const id of ['opencode/paid', 'else/x-free', 'opencode/auto', 'opencode/auto-free', 'opencode/router-free',
    'opencode/free/other-free', 'opencode/test-free:fast'])
    assert.throws(() => configuration({ ...choice, model: id }), /免费/)
  assert.throws(() => configuration({ ...choice, skipVerify: true }), /试备课/)
  assert.deepEqual(configuration(choice), choice)
  const separate = { provider: 'opencode', model: 'provider/paid' }
  assert.deepEqual(configuration(separate), separate)
})

test('匿名服务报错不要求家长登录、填密钥或充值，也不展示原始回复', async () => {
  const { failure } = await import('../model-errors.mjs')
  for (const reason of ['Authentication required', 'invalid_api_key', 'token expired', 'invalid credentials', '余额不足', '401']) {
    const error = failure(free, reason + ' private-only')
    assert.equal(error.stage, 'account')
    assert.match(error.message, /免费模型/)
    assert.doesNotMatch(error.message, /登录|密钥|充值|private-only/)
  }
})

test('免费服务只采用明确的 429 等待时长，跨日重试时间用本机时间，不回显服务原文', async () => {
  const { freeRateLimit } = await import('../model-errors.mjs')
  const now = new Date(2026, 11, 31, 23, 45, 10).getTime()
  const error = { status: 429, retryAfterMs: 4065000, message: 'Free usage limit reached private-only' }
  for (const response of [error, { code: -32603, message: 'Internal error', data: error },
    { code: -32603, message: 'Internal error', data: { ...error, message: 'private-only', type: 'provider.free-limit' } }]) {
    const issue = freeRateLimit(response, now)
    assert.equal(issue.stage, 'account')
    assert.equal(issue.retryAt, now + 4065000)
    assert.match(issue.message, /^OpenCode 免费额度已用完.*1 月 1 日 00:53.*再试/)
    assert.doesNotMatch(issue.message, /private-only|429|登录|密钥|充值/)
  }
  assert.match(freeRateLimit({ ...error, message: 'Too many requests' }, now).message, /免费额度暂时受限/)
  for (const retryAfterMs of [0, -1, 4.5, '123', Infinity, Number.MAX_SAFE_INTEGER, null, undefined])
    assert.equal(freeRateLimit({ ...error, retryAfterMs }, now), null)
  assert.equal(freeRateLimit({ ...error, status: 503 }, now), null)
})

test('下载中断只重连一次，校验失败、用户取消不重连，不留下未验证的组件', async t => {
  const original = packages[free]
  packages[free] = packagePaths(free, 'win32', 'x64', root, null, root)
  packages[free].destination = join(root, 'managed', 'current')
  t.after(() => { packages[free] = original })
  const events = []
  let calls = 0, mode = 'network'
  const ctrl = new AbortController()
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    calls++
    assert.equal(url, packages[free].release.url)
    if (mode === 'network') throw new TypeError('fetch failed')
    if (mode === 'cancel') { ctrl.abort(); signal.throwIfAborted() }
    return new Response('not a component')
  })
  const install = () => installPackage(free, ctrl.signal, event => events.push(event))
  await assert.rejects(install())
  assert.equal(calls, 2)
  assert.equal(events.filter(e => e.retrying).length, 1)
  mode = 'wrong'
  await assert.rejects(install(), /checksum/)
  assert.equal(calls, 3)
  mode = 'cancel'
  await assert.rejects(install(), { name: 'AbortError' })
  assert.equal(calls, 4)
  assert.deepEqual(await readdir(join(root, 'managed')), [])
})

async function mockComponent(t) {
  const dir = await mkdtemp(join(root, '模拟组件-'))
  const win = process.platform === 'win32'
  const exe = join(dir, win ? 'mock.cmd' : 'mock')
  const log = join(dir, 'prompts')
  const code = 'process.argv.splice(2,0,' + JSON.stringify(log) + ')\n' +
    'import(' + JSON.stringify(new URL('./opencode-fixture.mjs', import.meta.url).href) + ')\n'
  // 免费组件不继承用户的 PATH，macOS 的 Node 也可能装在 Homebrew 或版本管理器下。
  await writeFile(join(dir, 'mock.cjs'), code)
  await writeFile(exe, win ? '@echo off\r\n"' + process.execPath + '" "%~dp0mock.cjs" %*\r\n' :
    "#!/bin/sh\nexec '" + process.execPath.replaceAll("'", "'\\''") + "' \"$0.cjs\" \"$@\"\n", { mode: 0o700 })
  const original = packages[free].managed
  packages[free].managed = exe
  t.after(() => { packages[free].managed = original })
  return { log, calls: async () => (await readFile(log, 'utf8')).trim().split('\n').map(s => JSON.parse(s)) }
}

test('每次传图都核对免费资格和实际选中型号，遇到变价、换模型或额度限制即停止', async t => {
  const { localModel } = await import('../local-cli.mjs')
  const { card } = await import('../vision.mjs')
  const { log, calls } = await mockComponent(t)
  const failures = ['quota', 'changed', 'tool', 'unknown', 'retry', 'interrupted', 'cost', 'limited', 'delayed']
  const offers = [offer, ...['wrong', 'missing', 'unlisted', ...failures].map(key =>
    ({ ...offer, id: key + '-free' }))]
  let data = offers
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data }))
  const request = (id = model) => localModel({ images: [card('2014'), card('9142')], schema: {}, prompt: '检查',
    signal: AbortSignal.timeout(12000) }, { provider: free, model: id })
  assert.deepEqual((await candidates(free)).models, [model])
  await assert.rejects(access(log), { code: 'ENOENT' })
  assert.deepEqual(await request(), { first: '2014', second: '9142' })
  const first = await calls()
  assert.equal(first.length, 1)
  const workspaceRoot = process.platform === 'win32' ? join(process.env.SystemRoot, 'Temp') : await realpath('/tmp')
  assert.equal(relative(dirname(first[0].dir), workspaceRoot), '')
  await assert.rejects(access(first[0].home), { code: 'ENOENT' })
  await assert.rejects(access(first[0].dir), { code: 'ENOENT' })
  data = [{ ...offer, cost: { ...offer.cost, image: { price: 1 } } }]
  await assert.rejects(request(), { stage: 'account', message: /免费/ })
  data = []
  await assert.rejects(request(), { stage: 'account', message: /免费/ })
  data = null
  await assert.rejects(request(), { stage: 'tool', message: /无法核实模型价格/ })
  data = offers
  for (const id of ['wrong', 'missing', 'unlisted'])
    await assert.rejects(request('opencode/' + id + '-free'), { stage: 'account', message: /免费/ })
  assert.equal((await calls()).length, 1)
  for (const id of failures) {
    await assert.rejects(request('opencode/' + id + '-free'), e => {
      assert.doesNotMatch(e.message, /private-only|登录|充值/)
      if (['limited', 'delayed'].includes(id)) {
        assert.equal(e.stage, 'account')
        assert.ok(e.retryAt > Date.now())
        assert.match(e.message, /免费额度.*再试/)
      }
      assert.match(e.message, ['quota', 'retry', 'interrupted'].includes(id) ? /免费额度/ : id === 'cost' ? /异常费用/ : /免费/)
      if (['quota', 'retry', 'interrupted', 'cost'].includes(id)) assert.equal(e.stage, 'account')
      return true
    })
  }
  assert.deepEqual((await calls()).map(c => c.model), [model, ...failures.map(key => 'opencode/' + key + '-free')])
})

test('免费试讲通过本机接口核对两张测试图、样书和保存，变价时不传后续书页、不静默换助手', async t => {
  const { studio } = await import('../server.mjs')
  const { calls } = await mockComponent(t)
  const configDir = await mkdtemp(join(root, '试讲-'))
  const server = studio({ initial: { provider: 'doubao', model: 'previous' }, configDir,
    shelfDir: join(configDir, 'books'), persistConfig: true })
  await server.hydrate()
  await once(server.listen(0, '127.0.0.1'), 'listening')
  t.after(() => server.shutdown())
  const base = 'http://127.0.0.1:' + server.address().port
  const localFetch = globalThis.fetch
  const post = async (path, data) => {
    const response = await localFetch(base + '/api/' + path, { method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    return (await response.text()).trim().split('\n').map(line => JSON.parse(line))
  }
  const status = async () => (await localFetch(base + '/api/status')).json()
  let remaining = 1
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, 'https://opencode.ai/inference/v1/models')
    return Response.json({ data: [remaining-- > 0 ? offer : { ...offer, cost: { ...offer.cost, image: { price: 1 } } }] })
  })
  const choice = { provider: free, model }
  const trial = () => post('provider', { ...choice, stream: true, test: true })
  assert.equal((await trial()).at(-1).stage, 'account')
  assert.equal((await status()).provider, 'doubao')
  assert.equal((await calls()).length, 1)
  remaining = 3
  const passed = await trial()
  assert.equal(passed.at(-1).result?.ready, true, passed.at(-1).error)
  const sample = passed.find(e => e.check?.sample).check.sample
  assert.equal(sample.length, 2)
  assert.deepEqual(sample[1].lines, [{ en: 'Look at the bear.', zh: '看小熊。' }])
  assert.deepEqual(await server.shelf.listBooks(), [])
  await server.hydrate()
  assert.equal((await status()).ready, true)
  const images = await Promise.all([1, 2].map(async i => 'data:image/jpeg;base64,' +
    await readFile(new URL('../public/images/bear' + i + '.jpg', import.meta.url), 'base64')))
  const book = { ...choice, mode: 'book', title: '样书', images, ageMonths: 42, level: 1,
    parentLevel: 0, reply: 0, style: 'story', teachLang: 'en' }
  const lesson = (await post('prepare', book)).at(-1)
  assert.equal(lesson.result?.pages.length, 2, lesson.error)
  assert.equal((await post('provider', { ...choice, useChecked: true })).at(-1).stage, 'account')
  assert.equal((await post('prepare', book)).at(-1).stage, 'account')
  assert.equal((await status()).ready, false)
  const sent = await calls()
  assert.deepEqual(sent.map(c => c.model), Array(4).fill(model))
  for (const call of sent) {
    await assert.rejects(access(call.dir), { code: 'ENOENT' })
    await assert.rejects(access(call.home), { code: 'ENOENT' })
  }
})

test('免费模型等待期间跨窗口拦住重试，保留原助手和其他型号，到期不自动发图', async t => {
  const { studio } = await import('../server.mjs')
  const { freeRateLimit } = await import('../model-errors.mjs')
  const { stubRuntime, sampleLesson } = await import('./guide-fixtures.mjs')
  const configDir = await mkdtemp(join(root, '限流-'))
  const original = { provider: 'doubao', model: 'previous' }
  const other = 'opencode/hy4-flash-free'
  let now = Date.now(), blocked = true
  t.mock.method(Date, 'now', () => now)
  const calls = []
  const server = studio({ initial: original, ...stubRuntime, configDir, shelfDir: join(configDir, 'books'),
    verify: async () => {}, invoke: async (req, c) => {
      calls.push(c.model)
      if (blocked && c.model === model) throw freeRateLimit({ status: 429, retryAfterMs: 60000, message: 'private-only' })
      return sampleLesson()
    } })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  t.after(() => server.shutdown())
  const base = 'http://127.0.0.1:' + server.address().port
  const localFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, 'https://opencode.ai/inference/v1/models')
    return Response.json({ data: [offer, { ...offer, id: 'hy4-flash-free' }] })
  })
  const get = async path => (await localFetch(base + '/api/' + path)).json()
  const post = async (path, data) => {
    const res = await localFetch(base + '/api/' + path, { method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: free, ...data }) })
    return JSON.parse((await res.text()).trim().split('\n').at(-1))
  }
  const trial = id => post('provider', { model: id, test: true, stream: true })
  const first = await trial(model)
  assert.equal(first.retryAt, now + 60000)
  assert.equal(first.stage, 'account')
  const listing = await get('models/' + free)
  assert.deepEqual(listing.limits, { [model]: { retryAt: first.retryAt, message: first.error } })
  assert.doesNotMatch(JSON.stringify(listing), /private-only/)
  assert.deepEqual(await trial(model), first)
  assert.equal((await get('status')).provider, original.provider)
  assert.deepEqual(calls, [model])
  assert.equal((await trial(other)).result?.ready, true)
  assert.equal((await get('status')).model, other)
  now += 60001
  blocked = false
  assert.equal((await get('models/' + free)).limits?.[model], undefined)
  assert.deepEqual(calls, [model, other])
  assert.equal((await trial(model)).result?.ready, true)
  assert.deepEqual(calls, [model, other, model])
  blocked = true
  const images = await Promise.all([1, 2].map(async i => 'data:image/jpeg;base64,' +
    await readFile(new URL('../public/images/bear' + i + '.jpg', import.meta.url), 'base64')))
  const book = { model, mode: 'book', title: '样书', images, ageMonths: 42, level: 1,
    parentLevel: 0, reply: 0, style: 'story', teachLang: 'en' }
  const limited = await post('prepare', book)
  assert.equal(limited.retryAt, now + 60000)
  assert.equal((await get('status')).ready, false)
  assert.deepEqual(await post('prepare', book), limited)
  assert.deepEqual(await trial(model), limited)
  assert.deepEqual(calls, [model, other, model, model])
  now += 60001
  blocked = false
  assert.equal((await get('status')).ready, true)
  assert.equal((await post('prepare', book)).result?.pages.length, 2)
  assert.deepEqual(calls, [model, other, model, model, model])
})
