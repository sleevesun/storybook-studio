import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { studio } from '../server.mjs'
import { ServiceError } from '../catalog.mjs'
import { createServer } from 'node:http'
import { verifyVision } from '../vision.mjs'
import { modelRequest } from '../providers.mjs'
import { attachCoach } from '../public/guide.mjs'
import { jsonResult } from '../local-cli.mjs'
import { readDigits, sampleLesson as sample, stubRuntime } from './guide-fixtures.mjs'

const a = { provider: 'codex', model: 'demo-vl' }
const b = { provider: 'buddy', model: 'hy4std' }

async function start(t, options = {}) {
  const dir = options.configDir || await mkdtemp(join(tmpdir(), 'studio-check-'))
  if (!options.configDir) t.after(() => rm(dir, { recursive: true, force: true }))
  const server = studio({
    initial: a, configDir: dir, shelfDir: join(dir, 'books'), persistConfig: true,
    ...stubRuntime,
    verify: async () => {}, invoke: async () => sample(), ...options,
  })
  await server.hydrate()
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => server.shutdown())
  const origin = 'http://127.0.0.1:' + server.address().port
  const request = (path, data, signal) => fetch(origin + '/api/' + path, data ? {
    method: 'POST', signal, headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  } : {})
  const post = async data => (await request('provider', data)).json()
  const get = async (path = 'status') => (await request(path)).json()
  return { dir, server, post, get, request, origin }
}

test('WorkBuddy 在试讲、跳过检测、复用和正式备课前重新检查多模态能力', async t => {
  let models = [b.model], calls = 0
  const app = await start(t, {
    discoverModels: async id => {
      assert.equal(id, 'buddy')
      return { detected: true, models }
    },
    invoke: async () => { calls++; return sample() },
  })
  for (const action of [{ test: true }, { skipVerify: true }]) {
    const blocked = await app.post({ ...b, model: 'text-only', ...action })
    assert.match(blocked.error, /直接读图/)
    assert.equal((await app.get()).provider, a.provider)
  }
  assert.equal(calls, 0)
  assert.equal((await app.post({ ...b, test: true })).ready, true)
  assert.equal(calls, 1)
  models = ['another-vision']
  const blocked = await app.request('prepare', b)
  assert.equal(blocked.status, 400)
  assert.match((await blocked.json()).error, /直接读图/)
  await app.post({ ...a, skipVerify: true })
  assert.match((await app.post({ ...b, useChecked: true })).error, /直接读图/)
  assert.equal((await app.get()).provider, a.provider)
  assert.equal(calls, 1)
})

test('账号服务停用要优先于格式错误，正常故事里的相同文字不误报', () => {
  const text = 'This service has been disabled in this account for violation of Terms of Service. Please submit an appeal to continue using this product.'
  assert.throws(() => jsonResult(text, 'agy'), e => e.stage === 'account' && /停用/.test(e.message) && !/JSON/.test(e.message))
  assert.deepEqual(jsonResult(JSON.stringify({ script: text }), 'agy'), { script: text })
  assert.throws(() => jsonResult('invalid data', 'agy'), /结构化结果/)
})

test('旧 WorkBuddy 选择迁移到独立 CLI，保留型号但不转移桌面授权和试讲记录', async t => {
  let requests = 0
  const app = await start(t, { invoke: async () => { requests++; return sample() } })
  for (const legacy of ['workbuddy', 'workbuddy-desktop']) {
    const choice = legacy + '|keep-vl'
    await writeFile(join(app.dir, 'config.json'), JSON.stringify({
      choice, verificationVersion: 2, verification: 'verified', verifiedModels: [choice],
      lessonChecks: [{ provider: legacy, model: 'keep-vl', stamp: 'test1', checkedAt: Date.now() }],
    }))
    await app.server.hydrate()
    const status = await app.get()
    assert.equal(status.provider, 'buddy')
    assert.equal(status.model, 'keep-vl')
    assert.equal(status.verification, 'expired')
    assert.ok(!status.ready && !status.visionReady)
    assert.equal((await app.request('prepare', { provider: 'buddy', model: 'keep-vl' })).status, 409)
    assert.equal((await app.request('models/' + legacy)).status, 404)
    assert.equal((await app.request('provider', { provider: legacy, model: 'keep-vl' })).status, 400)
  }
  assert.equal(requests, 0)
})

test('四级检测跑正式的两页备课，同一模型，校验落盘，重启只恢复相同版本的记录', async t => {
  const seen = []
  const app = await start(t, {
    checkTool: async c => seen.push(c),
    checkAccount: async c => seen.push(c),
    verify: async call => { await call({ probe: true }) },
    invoke: async (req, c) => {
      seen.push(c)
      if (req.probe) return {}
      assert.equal(req.images.length, 2)
      assert.ok(req.images.every(b => b[0] === 255))
      assert.ok(req.schema.properties.pages.items.properties.coach)
      return sample()
    },
  })
  const response = await app.request('provider', { ...b, stream: true })
  const events = (await response.text()).trim().split('\n').map(v => JSON.parse(v))
  assert.deepEqual(events.filter(e => e.check?.status === 'passed').map(e => e.check.stage),
    ['tool', 'account', 'vision', 'lesson'])
  assert.equal(events.at(-1).result.ready, true)
  const example = events.find(e => e.check?.stage === 'lesson' && e.check.status === 'passed').check.sample
  assert.equal(example.length, 2)
  assert.deepEqual(example[0].lines, [{ en: 'Look at the bear.', zh: '看小熊。' }])
  assert.equal(example[1].how, sample().pages[1].coach.how)
  assert.equal((await app.get()).sample, undefined)
  assert.equal(seen.length, 4)
  assert.ok(seen.every(c => c === seen[0] && c.provider === b.provider && c.model === b.model))
  assert.equal((await app.get()).ready, true)
  assert.deepEqual(await app.server.shelf.listBooks(), [])
  assert.deepEqual((await readdir(join(app.dir, 'books'))).filter(x => x.includes('check')), [])
  const restarted = await start(t, { configDir: app.dir })
  assert.equal((await restarted.get()).ready, true)
  const updated = await start(t, { configDir: app.dir, runtimeStamp: async () => 'test2' })
  assert.equal((await updated.get()).ready, false)
  assert.ok(!(await readFile(join(app.dir, 'config.json'), 'utf8')).includes('小熊'))
})

test('使用已测助手时版本变化要求重新确认，不静默开始消耗额度的试讲', async t => {
  let count = 0, stamp = 'original'
  const app = await start(t, { runtimeStamp: async () => stamp, invoke: async () => { count++; return sample() } })
  await app.post(a)
  await app.post(b)
  assert.equal((await app.post({ ...a, useChecked: true })).ready, true)
  assert.equal(count, 2)
  stamp = 'updated'
  const stale = await app.post({ ...b, useChecked: true })
  assert.equal(stale.stage, 'tool')
  assert.match(stale.error, /试备课记录已失效/)
  assert.equal(count, 2)
  assert.equal((await app.get()).provider, a.provider)
})

test('已选助手发生更新时，旧窗口和重新启动的工作台都不能直接交出书页', async t => {
  let stamp = 'first', calls = 0
  const options = { runtimeStamp: async () => stamp, invoke: async () => { calls++; return sample() } }
  const app = await start(t, options)
  const verified = await app.post(b)
  assert.ok(verified.ready && verified.visionReady)
  const page = await readFile(new URL('../public/images/bear1.jpg', import.meta.url), 'base64')
  const data = { ...b, signature: verified.signature, mode: 'book', style: 'story', ageMonths: 42,
    level: 1, reply: 0, images: Array(2).fill('data:image/jpeg;base64,' + page) }
  stamp = 'updated'
  const restarted = await start(t, { ...options, configDir: app.dir })
  for (const session of [app, restarted]) {
    const stale = await session.get()
    assert.equal(stale.provider, b.provider)
    assert.equal(stale.verification, 'expired')
    assert.ok(!stale.visionReady && !stale.ready)
    const response = await session.request('prepare', data)
    assert.equal(response.status, 409)
    const problem = await response.json()
    assert.equal(problem.stage, 'tool')
    assert.match(problem.error, /重新.*试备课/)
    assert.equal(calls, 1)
  }
  assert.equal((await restarted.post({ ...b, test: true })).ready, true)
  assert.equal(calls, 2)
  const response = await restarted.request('prepare', data)
  assert.ok(JSON.parse((await response.text()).trim().split('\n').at(-1)).result)
  assert.equal(calls, 3)
})

test('助手安装和登录只接受确认后的固定操作，拒绝外部参数及跨站请求', async t => {
  const { request, origin } = await start(t)
  for (const data of [
    { provider: 'doubao', action: 'install' },
    { provider: 'doubao', action: 'login', confirm: false },
    { provider: 'doubao', action: 'install', confirm: true, url: 'https://example.org/' },
    { provider: 'buddy', action: 'login', confirm: true, args: ['unexpected'] },
    { provider: 'qoder', action: 'login', confirm: false },
    { provider: 'qoder', action: 'install', confirm: true, url: 'https://example.org/' },
    { provider: 'qoder', action: 'login', confirm: true, args: ['unexpected'] },
    { provider: 'workbuddy', action: 'install', confirm: true },
    { provider: 'opencode-free', action: 'login', confirm: true },
    { provider: 'opencode-free', action: 'install', confirm: true, url: 'https://example.org/' },
    { provider: 'codex', action: 'install', confirm: true, dir: '/tmp' },
    { provider: ['agy'], action: 'login', confirm: true },
    { provider: 'toString', action: 'install', confirm: true },
    { provider: 'workbuddy', action: 'login', confirm: true },
    { provider: 'doubao', action: 'other', confirm: true },
    { provider: 'doubao', action: 'update', confirm: true },
    { provider: 'buddy', action: 'check-update', confirm: true, version: '1.0.0' },
    { provider: 'qoder', action: 'update', confirm: true, version: '../../elsewhere' },
    { provider: 'buddy', action: 'update', confirm: true, version: '2.0.0', url: 'https://example.org/' },
    { provider: 'codex', action: 'update', confirm: true, version: '2.0.0' },
  ]) assert.equal((await request('assistant/setup', data)).status, 400)
  assert.equal((await fetch(origin + '/api/assistant/setup', {
    method: 'POST', headers: { Origin: 'https://example.org', 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'doubao', action: 'install', confirm: true }),
  })).status, 403)
})

test('重新登录只使对应组件的旧验证失效，安装、取消、切换和旧窗口都不能自动试讲', async t => {
  let calls = 0, cancelled = false
  const app = await start(t, {
    setup: async () => { if (cancelled) throw new ServiceError('已取消') },
    invoke: async () => { calls++; return sample() },
  })
  const q = { provider: 'qoder', model: 'demo-vl' }
  const setup = async (provider, action) => {
    const response = await app.request('assistant/setup', { provider, action, confirm: true })
    return JSON.parse((await response.text()).trim().split('\n').at(-1))
  }
  await app.post(b)
  await app.post({ ...q, model: 'other' })
  await app.post(q)
  assert.equal(calls, 3)
  assert.equal((await setup('qoder', 'install')).result.done, true)
  cancelled = true
  assert.match((await setup('qoder', 'login')).error, /已取消/)
  assert.equal((await app.get()).ready, true)
  cancelled = false
  assert.equal((await setup('qoder', 'login')).result.done, true)
  const status = await app.get()
  assert.equal(status.provider, 'qoder')
  assert.equal(status.ready, false)
  assert.equal(status.verification, 'expired')
  await app.server.hydrate()
  assert.equal((await app.get()).verification, 'expired')
  assert.equal((await app.request('prepare', q)).status, 409)
  assert.match((await app.post({ ...q, useChecked: true })).error, /已失效/)
  assert.match((await app.post({ ...q, model: 'other', useChecked: true })).error, /已失效/)
  assert.equal((await app.post({ ...b, useChecked: true })).ready, true)
  assert.equal((await setup('qoder', 'login')).result.done, true)
  assert.equal((await app.get()).provider, 'buddy')
  assert.equal((await app.get()).ready, true)
  assert.equal(calls, 3)
  assert.equal((await app.post({ ...q, test: true })).ready, true)
  assert.equal(calls, 4)
})

test('两个 Qoder 站点的同名模型不共用试讲记录，国内版登录不影响国际版', async t => {
  let calls = 0
  const app = await start(t, {
    setup: async id => { assert.equal(id, 'qoder-cn') },
    invoke: async () => { calls++; return sample() },
  })
  const cn = { provider:'qoder-cn', model:'efficient' }
  const international = { provider:'qoder', model:'efficient' }
  assert.equal((await app.post(international)).ready, true)
  assert.match((await app.post({ ...cn, useChecked:true })).error, /已失效/)
  assert.equal((await app.post(cn)).ready, true)
  assert.equal((await app.post({ ...international, useChecked:true })).ready, true)
  const login = await app.request('assistant/setup', { provider:cn.provider, action:'login', confirm:true })
  assert.equal(JSON.parse((await login.text()).trim().split('\n').at(-1)).result.done, true)
  await app.server.hydrate()
  assert.equal((await app.get()).provider, international.provider)
  assert.equal((await app.get()).ready, true)
  assert.match((await app.post({ ...cn, useChecked:true })).error, /已失效/)
  assert.equal(calls, 2)
})

test('免费模型未给出等待时间时保留已通过的试讲，模型失效仍需重新验证', async t => {
  const { serviceFailure } = await import('../model-errors.mjs')
  const free = { provider: 'opencode-free', model: 'opencode/demo-free', test: true }
  let cause = ''
  const app = await start(t, { invoke: async () => {
    if (cause) throw serviceFailure(free.provider, cause)
    return sample()
  } })
  const verified = await app.post(free)
  assert.equal(verified.ready, true)
  cause = 'Free usage limit reached'
  assert.match((await app.post(free)).error, /免费额度已用完/)
  await app.server.hydrate()
  const saved = await app.get()
  assert.equal(saved.checkedAt, verified.checkedAt)
  assert.equal(saved.freeLimit, undefined)
  cause = 'invalid model'
  assert.equal((await app.post(free)).stage, 'account')
  assert.equal((await app.get()).checkedAt, null)
})

test('免费试用不能绕过样书试讲，失败后不把仅识图记录作为可用助手', async t => {
  const free = { provider: 'opencode-free', model: 'opencode/demo-free' }
  let calls = 0, fail = false
  const app = await start(t, { invoke: async () => {
    calls++
    if (fail) throw new ServiceError('试讲稿缺少英文台词。', 'lesson')
    return sample()
  } })
  const skipped = await app.post({ ...free, skipVerify: true })
  assert.match(skipped.error, /试备课/)
  assert.equal((await app.get()).provider, a.provider)
  assert.equal(calls, 0)
  assert.equal((await app.post(free)).ready, true)
  fail = true
  assert.equal((await app.post({ ...free, test: true })).stage, 'lesson')
  const current = await app.get()
  assert.equal(current.ready, false)
  assert.equal(current.visionReady, false)
  const blocked = await app.request('prepare', { ...free, mode: 'book' })
  assert.equal(blocked.status, 409)
  assert.equal(calls, 2)
})

test('仅识图、跳过和缺译文都不能冒充备课通过，失败不切换选中的工具', async t => {
  let calls = 0
  const app = await start(t, { invoke: async req => {
    calls++
    if (calls === 2) assert.match(req.prompt, /coach\.lines/)
    const res = sample()
    res.pages[0].coach.lines = []
    return res
  } })
  await app.server.shelf.writeConfig({ choice: 'codex|demo-vl', verificationVersion: 2, verifiedModels: ['codex|demo-vl'] })
  await app.server.hydrate()
  assert.equal((await app.get()).visionReady, true)
  assert.equal((await app.get()).ready, false)
  assert.equal((await app.post({ ...a, skipVerify: true })).ready, false)
  assert.equal(calls, 0)
  const failed = await app.post({ ...b })
  assert.equal(failed.stage, 'lesson')
  assert.match(failed.error, /译文/)
  assert.equal(calls, 2)
  assert.equal((await app.get()).model, a.model)
})

test('工具、账号、识图失败在对应步骤停止，真实调用的权限错误能回到账号阶段', async t => {
  for (const [step, hook] of [['tool','checkTool'], ['account','checkAccount'], ['vision','verify'], ['account','invoke']]) {
    let called = 0
    const app = await start(t, { [hook]: async () => {
      called++
      throw new ServiceError('本次服务已停用。', step)
    } })
    const result = await app.post({ ...b })
    assert.equal(result.stage, step)
    assert.equal(called, 1)
    assert.equal((await app.get()).model, a.model)
  }
})

test('未能写入书库时保留原模型，不能把检测当作成功', async t => {
  const app = await start(t)
  await writeFile(join(app.dir, 'books'), '占用目录')
  const result = await app.post({ ...b })
  assert.equal(result.stage, 'lesson')
  assert.match(result.error, /保存|书库/)
  assert.equal((await app.get()).model, a.model)
})

test('重新检测不通过撤销实测记录，API 更换密钥、重启后均不沿用', async t => {
  let ok = true
  const app = await start(t, { verify: async () => { if (!ok) throw new ServiceError('识图失败') } })
  assert.equal((await app.post({ ...b })).ready, true)
  ok = false
  assert.equal((await app.post({ ...b, test: true })).stage, 'vision')
  assert.equal((await app.get()).ready, false)
  assert.equal((await (await start(t, { configDir: app.dir })).get()).ready, false)
  ok = true
  const api = { provider: 'openai', model: 'demo-vl' }
  const saved = await app.post({ ...api, key: 'fake-readiness-a' })
  assert.equal(saved.ready, true)
  assert.ok(!JSON.stringify(saved).includes('fake-readiness'))
  assert.equal((await (await start(t, { configDir: app.dir })).get()).ready, false)
  assert.equal((await app.post({ ...api, key: 'fake-readiness-b', skipVerify: true })).ready, false)
  assert.ok(!(await readFile(join(app.dir, 'config.json'), 'utf8')).includes('fake-readiness'))
})

test('HY4 识图的真实增量可延长等待，后台空白不会无限延期', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const signal = new AbortController().signal
  await assert.rejects(verifyVision(async req => {
    assert.equal(typeof req.onActivity, 'function')
    t.mock.timers.tick(75_000)
    req.onActivity('progress')
    t.mock.timers.tick(35_000)
    assert.equal(req.signal.aborted, false)
    t.mock.timers.tick(60_000)
    req.signal.throwIfAborted()
  }, signal, b), /超时|无新输出|没有新输出/)
  await assert.rejects(verifyVision(async req => {
    for (let i = 0; i < 6; i++) {
      t.mock.timers.tick(50_000)
      req.signal.throwIfAborted()
      req.onActivity('text')
    }
  }, signal, b), /超时|上限/)
})

test('Claude 已配置的本机接口拒绝连接，提示启动服务，不发送或回显凭据', async t => {
  const { createServer } = await import('node:net')
  const { checkClaudeEndpoint } = await import('../local-cli.mjs')
  const dir = await mkdtemp(join(tmpdir(), 'studio-claude-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const server = createServer(socket => socket.end())
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const file = join(dir, 'settings.json')
  const signal = new AbortController().signal
  const url = 'http://127.0.0.1:' + server.address().port
  await writeFile(file, JSON.stringify({ env: { ANTHROPIC_BASE_URL: url, OTHER: 'fake-value' } }))
  try { await checkClaudeEndpoint(signal, dir) }
  finally { await new Promise(r => server.close(r)) }
  await assert.rejects(checkClaudeEndpoint(signal, dir),
    e => e.stage === 'account' && /本机/.test(e.message) && !/fake|127\.|登录/.test(e.message))
  await writeFile(file, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://example.invalid/v1' } }))
  await checkClaudeEndpoint(signal, dir)
})

test('兼容接口全流程验证真实双图请求、讲稿、拒绝授权和不切换模型', async t => {
  const received = []
  let mode = 'ok'
  const api = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const { model, messages } = JSON.parse(Buffer.concat(chunks))
    const pictures = messages[0].content.filter(x => x.type === 'image_url').map(x => x.image_url.url)
    const vision = pictures[0]?.startsWith('data:image/png;')
    received.push([req.url, model, pictures.length, vision ? 'vision' : 'book'])
    res.setHeader('Content-Type', 'application/json')
    if (mode === 'denied') {
      res.statusCode = 403
      res.end(JSON.stringify({ error: { message: 'This service has been disabled in this account. private-test-only' } }))
      return
    }
    const [first, second] = vision ? pictures.map(p => readDigits(Buffer.from(p.split(',')[1], 'base64'))) : []
    const reply = vision ? { first, second } : sample()
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }))
  })
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve))
  t.after(() => api.close())
  const app = await start(t, { invoke: modelRequest, verify: verifyVision })
  const endpoint = 'http://127.0.0.1:' + api.address().port + '/v1'
  const model = { provider: 'custom', model: 'loopback-vl', endpoint }
  assert.equal((await app.post(model)).ready, true)
  assert.equal((await app.post(model)).ready, true)
  assert.deepEqual(received, ['vision','book'].map(stage => ['/v1/chat/completions',model.model,2,stage]))
  mode = 'denied'
  const failure = await app.post({ ...model, model: 'denied' })
  assert.equal(failure.stage, 'account')
  assert.match(failure.error, /停用/)
  assert.doesNotMatch(failure.error, /private-test-only/)
  assert.equal((await app.get()).model, model.model)
  assert.equal((await app.get()).ready, true)
  assert.equal(received.length, 3)
})

test('旧版验图记录只在正式备课已写入且读回匹配后升级，新服务失败后撤销', async t => {
  let blocked = false
  const app = await start(t, { invoke: async () => {
    if (blocked) throw new ServiceError('账号授权失效。', 'account')
    return sample()
  } })
  await app.server.shelf.writeConfig({ choice: 'codex|demo-vl', verificationVersion: 2, verifiedModels: ['codex|demo-vl'] })
  await app.server.hydrate()
  const image = await readFile(new URL('../public/images/bear1.jpg', import.meta.url), 'base64')
  const id = 'local-123'
  const data = { ...a, mode: 'book', bookId: id, style: 'story', level: 1, ageMonths: 42, reply: 0, teachLang:'en',
    images: Array(2).fill('data:image/jpeg;base64,' + image) }
  const answer = (await (await app.request('prepare', data)).text()).trim().split('\n').map(s => JSON.parse(s)).at(-1)
  assert.ok(answer.result)
  assert.equal((await app.get()).ready, false)
  const out = answer.result
  const save = async payload => {
    const r = await fetch(app.origin + '/api/shelf/books/' + id, {
      method:'PUT', headers: { Origin: app.origin, 'X-Shelf-Id': app.server.shelf.status().shelfId, 'Content-Type':'application/json' },
      body: JSON.stringify(payload),
    })
    assert.equal(r.status, 200)
    return (await r.json()).book
  }
  const book = { ...out, id, name:'本地测试', beats: out.beats.map(x => [x.number - 1,x.title,x.tip]),
    pages: out.pages.map(p => ({ ...p, pageId:'page-' + p.number, coach: attachCoach(p), details:p.details.map(x=>[x.label,x.line]) })) }
  const interim = await save({ ...book, family: null })
  assert.equal((await app.get()).ready, false)
  await save({ ...book, revision: interim.revision })
  assert.equal((await app.get()).ready, true)
  blocked = true
  assert.match(await (await app.request('prepare', data)).text(), /授权失效/)
  assert.equal((await app.get()).ready, false)
  assert.equal((await app.get()).visionReady, false)
  assert.deepEqual((await app.server.shelf.getBook(id)).family, book.family)
})

test('中途停止检测不记为失败，不覆盖原选择或留下样书', async t => {
  const began = Promise.withResolvers(), aborted = Promise.withResolvers()
  const app = await start(t, { invoke: async (req, c) => {
    if (c.model === a.model) return sample()
    began.resolve()
    await new Promise((_, reject) => req.signal.addEventListener('abort', () => {
      aborted.resolve()
      reject(req.signal.reason)
    }, { once: true }))
  } })
  const first = await app.post(a)
  const controller = new AbortController()
  const response = await app.request('provider', { ...b, stream: true }, controller.signal)
  await began.promise
  assert.equal((await app.request('provider', { ...a, test: true })).status, 409)
  controller.abort()
  await assert.rejects(response.text())
  await aborted.promise
  assert.deepEqual(await app.get(), first)
  assert.deepEqual(await app.server.shelf.listBooks(), [])
})

test('从早期版本升级时仅信任同一工具的完整实测记录，不能把旧名单当作已备课', async t => {
  const app = await start(t)
  await app.server.shelf.writeConfig({
    choice: 'codex|demo-vl', verifiedModels: ['buddy|hy4std'],
    lessonChecks: [{ ...a, stamp: 'test1', checkedAt: Date.now() }],
  })
  const restart = await start(t, { configDir: app.dir })
  assert.equal((await restart.get()).ready, true)
  await restart.server.shelf.writeConfig({ choice: 'buddy|hy4std' })
  const other = await start(t, { configDir: app.dir })
  assert.equal((await other.get()).visionReady, false)
  assert.equal((await other.get()).ready, false)
})

test('兼容 API 的鉴权、图片、纯文本停用通知和普通无效响应分别识别且不会显示原始服务回复', async t => {
  const config = { provider:'custom', endpoint:'http://127.0.0.1:8317/v1/chat/completions', model:'test-only' }
  let reply
  t.mock.method(globalThis, 'fetch', async () => reply)
  for (const [status, value, stage, match] of [
    [401, 'private-only', 'account', /API Key/],
    [429, 'private-only', 'account', /额度/],
    [400, 'This model does not support image inputs: private-only', 'vision', /图片/],
    [200, 'This service has been disabled in this account. private-only', 'account', /停用/],
    [200, 'private-only', 'tool', /JSON/],
    [200, '{"error":{"message":"Account suspended, private-only"}}', 'account', /停用/],
  ]) {
    reply = new Response(value, { status })
    await assert.rejects(modelRequest({ prompt:'test',images:[],schema:{},signal:new AbortController().signal },config),
      e => e.stage === stage && match.test(e.message) && !e.message.includes('private-only'))
  }
})

test('导读缺项时只补导读，已通过的逐页讲稿不重写，错误能指出具体项目', async t => {
  const { prepare } = await import('../lessons.mjs')
  const image = 'data:image/jpeg;base64,' + await readFile(new URL('../public/images/bear2.jpg', import.meta.url), 'base64')
  const data = { ...a, images:[image, image], level:1, reply:0, mode:'book', style:'story', ageMonths:48 }
  const calls = []
  const good = sample()
  const { pages, ...guide } = good
  const result = await prepare(data, async req => {
    calls.push(req)
    if (calls.length === 1) return { ...sample(), beats: [{ number: 5, title: '熊', tip: '一起说' }] }
    return structuredClone(guide)
  })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].schema.properties.pages, undefined)
  assert.match(calls[1].prompt, /页码/)
  assert.ok(calls[1].prompt.includes(pages[0].script))
  assert.deepEqual(result.pages, pages)
  for (const [part, label] of [[{ game:'' }, /亲子游戏/],[{ life:[] }, /生活用语/]]) {
    let count = 0
    await assert.rejects(prepare(data, async req => {
      count++
      const response = req.schema.properties.pages ? sample() : structuredClone(guide)
      return { ...response, family: { ...response.family, ...part } }
    }), label)
    assert.equal(count, 2)
  }
})

test('客户端本页讲读要求不含书库或家庭资料，回复只作预览，页码、译文及字段须完整', async t => {
  let calls = 0
  const { get, request } = await start(t, { invoke: async () => { calls++; return sample() } })
  const before = await get()
  const base = { number: 2, total: 4, teachLang: 'en' }
  const call = data => request('assistant/page', { ...base, ...data })
  const { prompt } = await (await call({ action: 'prompt', level: 1, preference: '注意动作',
    title: '私有书名', name: '家庭昵称', notes: '笔记内容', ageMonths: 20, secret: 'private value' })).json()
  assert.match(prompt, /第 2 页/)
  assert.match(prompt, /注意动作/)
  assert.doesNotMatch(prompt, /私有书名|家庭昵称|笔记内容|private value|年龄月数/)
  const page = sample().pages[1]
  const reply = '以下为讲稿\n```json\n' + JSON.stringify(page) + '\n```\n完毕'
  assert.deepEqual((await (await call({ action: 'preview', reply })).json()).page, page)
  const fault = async text => {
    const response = await call({ action: 'preview', reply: text })
    assert.equal(response.status, 400)
    return (await response.json()).repair
  }
  const correction = await fault(JSON.stringify({ ...page, title: 'untrusted', coach: { ...page.coach, lines: [] } }))
  assert.match(correction, /第 2 页.*coach.lines.*完整 JSON/)
  assert.doesNotMatch(correction, /untrusted/)
  assert.match(await fault('untrusted'), /JSON 可解析/)
  assert.equal(await fault(JSON.stringify({ ...page, number: 1 })), undefined)
  for (const data of [
    { action: 'wrong' }, { action: 'prompt', level: 4 }, { action: 'prompt', number: 0, level: 1 },
    { action: 'preview', reply: '无法处理' }, { action: 'preview', reply, number: 1 },
    { action: 'preview', reply: JSON.stringify({ ...page, coach: { ...page.coach, lines: [] } }) },
    { action: 'preview', reply: JSON.stringify({ ...page, script: '缺少英文' }) },
    { action: 'preview', reply: JSON.stringify({ ...page, extra: 'untrusted' }) },
    { action: 'preview', reply: JSON.stringify({ pages: sample().pages }) },
  ]) assert.equal((await call(data)).status, 400)
  assert.equal(calls, 0)
  assert.deepEqual(await get(), before)
})

test('组件预览和失败保留原试讲，成功切换只让该助手重新试讲，不改变默认助手和模型', async t => {
  let calls = 0, fail = false, changed = false
  const version = '12.3.4'
  const app = await start(t, {
    setup: async (id, action, signal, report, expected) => {
      if (action === 'check-update') return { version, size: 32999444, available: true }
      assert.equal(action, 'update')
      assert.equal(expected, version)
      if (fail) throw new ServiceError('更新未完成')
      report({ percent: 50 })
      return { changed, version }
    },
    invoke: async () => { calls++; return sample() },
  })
  await app.post(a)
  await app.post(b)
  const setup = async (provider, action) => {
    const response = await app.request('assistant/setup', { provider, action, confirm: true,
      ...(action === 'update' ? { version } : {}) })
    return JSON.parse((await response.text()).trim().split('\n').at(-1))
  }
  const preview = await setup('buddy', 'check-update')
  assert.deepEqual(preview.result, { done: true, version, size: 32999444, available: true })
  assert.equal((await app.get()).ready, true)
  assert.equal((await setup('buddy', 'update')).result.changed, false)
  fail = true
  assert.match((await setup('buddy', 'update')).error, /未完成/)
  assert.equal((await app.get()).ready, true)
  fail = false
  changed = true
  assert.equal((await setup('doubao', 'update')).result.changed, true)
  assert.equal((await app.get()).ready, true)
  assert.equal((await setup('buddy', 'update')).result.changed, true)
  await app.server.hydrate()
  const status = await app.get()
  assert.equal(status.provider, b.provider)
  assert.equal(status.model, b.model)
  assert.equal(status.verification, 'expired')
  assert.ok(!status.ready && !status.visionReady)
  assert.equal((await app.request('prepare', b)).status, 409)
  assert.equal((await app.post({ ...a, useChecked: true })).ready, true)
  assert.equal(calls, 2)
})
