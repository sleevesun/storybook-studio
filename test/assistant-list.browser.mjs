// 单独运行 node --test test/assistant-list.browser.mjs。需要 Playwright，可用 STUDIO_BROWSER_PATH 指定本机 Chromium。
// 真实加载工作台脚本。接口用本地应答或独立的临时书库，不调用本机组件和账号。
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { normalizeState } from '../public/state.mjs'
import { studio } from '../server.mjs'
import { readDigits, sampleLesson, stubRuntime } from './guide-fixtures.mjs'

const stamp = Date.now()
const models = ['vision-one', 'vision-two']
const names = { 'vision-one': '模型 A', 'vision-two': '模型 B' }
let browser
before(async () => {
  const { chromium } = createRequire(import.meta.url)('playwright')
  browser = await chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH, headless: true })
})
after(() => browser?.close())

async function openList(t, configure = () => {}, service) {
  const origin = service || 'http://studio.test'
  const page = await browser.newPage({ viewport: { width: 1280, height: 880 }, locale: 'zh-CN', serviceWorkers: 'block' })
  const errors = [], writes = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(7000)
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  const local = ['agy', 'buddy', 'doubao', 'qoder', 'codex', 'opencode-free'].map(id => ({
    id, name: id, models, desktopNames: id === 'qoder' ? ['Qoder'] : [], commands: [id], loginSupported: true, loginQrFolders: true,
    availability: id === 'qoder' ? 'desktop-only' : id === 'opencode-free' ? 'missing' : 'cli',
    checked: id === 'agy' ? [{ model: models[0], checkedAt: stamp }] : [],
    downloadSize: 116000000, component: 'managed', packageVersion: '1.2.0',
    updateSupported: ['buddy', 'doubao'].includes(id),
  }))
  const updates = { current: '1.6.0', phase: 'current', channel: 'desktop', notes: [], automatic: false }
  const ready = { detected: true, loggedIn: true, models, modelLabels: names, status: 'ready' }
  const api = {
    '/api/status': { app: 'storybook-studio', isLocal: true, platform: 'win32', provider: 'agy',
      model: models[0], ready: true, visionReady: true, verification: 'verified', checkedAt: stamp, updates },
    '/api/tts/status': { providers: [], name: '系统', provider: 'system', ready: true },
    '/api/shelf/snapshot': { state: normalizeState(), books: [], shelfId: 'mock', version: 1 },
    '/api/shelf/changes': { shelfId: 'mock', version: 1 },
    '/api/catalog': { local, api: [{ id: 'custom', name: '本机代理', models: [] }] },
    '/api/updates': updates, '/api/lan': { enabled: false },
    '/api/models/buddy': { detected: true, models, status: 'suggested' },
    '/api/models/agy': ready, '/api/models/doubao': ready, '/api/models/codex': ready,
  }
  configure(api, local)
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) return route.abort()
    const path = url.pathname
    if (!path.startsWith('/api/')) {
      if (service) return route.continue()
      const file = path === '/' ? '/index.html' : path
      if (!/^\/[\w./-]+$/.test(file) || file.includes('..')) return route.abort()
      return route.fulfill({ path: fileURLToPath(new URL('../public' + file, import.meta.url)) })
    }
    const data = request.postDataJSON()
    if (['/api/provider', '/api/assistant/setup'].includes(path)) writes.push(data)
    if (service && ['/api/status','/api/provider','/api/shelf/snapshot','/api/shelf/changes'].includes(path))
      return route.continue()
    const response = typeof api[path] === 'function' ? await api[path](data) : api[path]
    if (response === undefined) return route.fulfill({ status: 404, json: {} })
    if (Array.isArray(response)) return route.fulfill({ contentType: 'application/x-ndjson',
      body: response.map(event => JSON.stringify(event) + '\n').join('') })
    return route.fulfill({ json: response })
  })
  await page.goto(origin + '/?prototype=assistant&variant=A')
  await page.locator('#app .serviceBadge').first().click()
  const row = id => page.locator('[data-assistant="' + id + '"]')
  const current = page.locator('#assistantCurrent')
  await current.waitFor()
  return { page, api, row, current, writes, local }
}

test('换选模型、取消和试讲失败都不改变生效模型，只有通过才切换', async t => {
  const { page, api, row, current, writes } = await openList(t)
  const agy = row('agy')
  await agy.locator('select').waitFor()
  assert.match(await current.innerText(), /Antigravity.*模型 A/)
  await agy.locator('select').selectOption('vision-two')
  assert.equal(await agy.locator('[data-action=active]').count(), 0)
  assert.match(await agy.locator('.assistantNotice').innerText(), /仍在使用.*模型 A/)
  await agy.locator('[data-action=trial]').click()
  assert.match(await agy.locator('#testStatus').innerText(), /两页样书.*额度/)
  assert.match(await agy.locator('#assistantInline').innerText(), /Antigravity.*模型 B/)
  await agy.locator('#closeAssistant').click()
  assert.equal(writes.length, 0)
  api['/api/provider'] = [{ error: '无法使用所选模型，请核对模型名称和账号权限。', stage: 'account' }]
  await agy.locator('[data-action=trial]').click()
  await agy.locator('#saveModelBtn').click()
  await agy.locator('#testStatus.bad').waitFor()
  assert.match(await current.innerText(), /模型 A/)
  assert.match(await agy.locator('.assistantState').innerText(), /试讲未通过/)
  assert.equal(await agy.locator('.isCurrent').count(), 0)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].test, true)
  assert.equal(writes[0].model, 'vision-two')
  await agy.locator('[data-action=restore]').click()
  await agy.locator('[data-action=active]').waitFor()
  api['/api/provider'] = [{ result: { ...api['/api/status'], provider: 'doubao', checkedAt: stamp + 1 } }]
  await row('doubao').locator('[data-action=trial]').click()
  await row('doubao').locator('#saveModelBtn').click()
  await row('doubao').locator('[data-action=active]').waitFor()
  assert.match(await current.innerText(), /豆包工作.*模型 A/)
  assert.equal(await page.locator('.isCurrent').count(), 1)
  api['/api/provider'] = [{ result: api['/api/status'] }]
  await agy.locator('[data-action=use]').click()
  await agy.locator('[data-action=active]').waitFor()
  assert.equal(writes.length, 3)
  assert.equal(writes[2].test, false)
  assert.equal(writes[2].useChecked, true)
})

test('检查和更新都可用鼠标取消，先逐个检查再确认更新，失败保留原版本', async t => {
  const { page, api, row, current, writes } = await openList(t)
  const toolbar = page.locator('#checkAssistantUpdates')
  const message = page.locator('#assistantMessage')
  const buddy = row('buddy')
  const probe = Promise.withResolvers()
  const install = Promise.withResolvers()
  const offer = { currentVersion: '1.2.0', version: '1.3.0', size: 42000000, available: true }
  try {
    api['/api/assistant/setup'] = () => probe.promise
    await toolbar.click()
    await page.getByRole('button', { name: '取消检查' }).click()
    await message.getByText(/已取消/).waitFor()
    assert.equal(writes.length, 1)
    probe.resolve([{ result: offer }])
    api['/api/assistant/setup'] = data => data.action === 'update' ? install.promise :
      [{ result: data.provider === 'buddy' ? offer : { currentVersion: '1.2.0', version: '1.2.0', available: false } }]
    await toolbar.click()
    const update = buddy.locator('[data-action=update]')
    await update.click()
    assert.deepEqual(writes.slice(1).map(r => [r.provider, r.action]), [['buddy', 'check-update'], ['doubao', 'check-update']])
    assert.match(await buddy.locator('#componentStatus').innerText(), /42 MB.*重新试备课/)
    await buddy.locator('#componentAction').click()
    await buddy.getByRole('button', { name: '取消更新' }).click()
    await buddy.locator('#componentStatus').getByText(/已取消/).waitFor()
    assert.deepEqual(writes.at(-1), { provider: 'buddy', action: 'update', confirm: true, version: '1.3.0' })
    install.resolve([{ result: { changed: true } }])
    assert.match(await buddy.locator('.assistantName').innerText(), /1\.2\.0/)
    assert.match(await current.innerText(), /Antigravity/)
    api['/api/assistant/setup'] = [{ error: '下载中断，请重试。' }]
    await update.click()
    await buddy.locator('#componentAction').click()
    await buddy.locator('#componentStatus').getByText(/下载中断/).waitFor()
    assert.match(await buddy.locator('.assistantName').innerText(), /1\.2\.0/)
    assert.equal(await page.locator('.isCurrent').count(), 1)
  } finally {
    probe.resolve([])
    install.resolve([])
  }
})

test('单列表在桌面上对齐，在窄屏和深色模式保留版本、模型与操作', async t => {
  const { page, row } = await openList(t, api => {
    api['/api/models/doubao'] = { ...api['/api/models/doubao'], modelLabels: { 'vision-one': '加长的模型名称'.repeat(12) } }
  })
  const doubao = row('doubao')
  await doubao.locator('select').waitFor()
  const cells = await doubao.locator('.assistantRow > *').evaluateAll(items => items.map(el => {
    const r = el.getBoundingClientRect()
    return Math.round(r.top + r.height / 2)
  }))
  assert.ok(Math.max(...cells) - Math.min(...cells) < 3, '桌面端四列垂直居中')
  for (const width of [1024, 768, 670, 560, 390, 375, 320]) {
    await page.setViewportSize({ width, height: width > 600 ? 690 : 720 })
    if (width < 400) await page.emulateMedia({ colorScheme: 'dark' })
    for (const item of [row('agy').locator('select'), row('buddy').locator('[data-action=login]'),
      row('qoder').locator('[data-action=install]'), doubao.locator('select'), doubao.locator('[data-action=trial]')])
      assert.ok(await item.isVisible(), width + 'px 隐藏了操作')
    const overflow = await page.locator('#modal, #modal .body, .assistantRow, .assistantActions, .assistantName, .assistantState')
      .evaluateAll(items => items.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className))
    assert.deepEqual(overflow, [], width + 'px 不应有横向溢出')
  }
  await row('qoder').locator('[data-action=install]').click()
  assert.match(await row('qoder').innerText(), /已找到桌面客户端.*116 MB/)
  assert.ok(await page.locator('#assistantCurrent').evaluate(el =>
    el.getBoundingClientRect().top >= el.closest('.body').getBoundingClientRect().top - 1), '滚动后仍能看见当前助手')
  await row('qoder').locator('#closeAssistant').click()
  await doubao.locator('select').selectOption('vision-two')
  await doubao.locator('[data-action=trial]').click()
  assert.ok(await doubao.locator('#saveModelBtn').isVisible())
})

test('助手清单读取慢也能保留生效状态，重新查找后丢弃过时返回，明确失效时再提示登录', async t => {
  const slow = Promise.withResolvers()
  const { row, page, api, current } = await openList(t, api => {
    api['/api/models/agy'] = () => slow.promise
  })
  try {
    api['/api/models/agy'] = { status: 'error', loggedIn: true, models: [] }
    await page.locator('#rescan').click()
    await row('agy').getByText('需要检查').waitFor()
    assert.match(await current.innerText(), /当前使用/)
    assert.match(await current.innerText(), /Antigravity/)
    assert.ok(await row('agy').locator('.isCurrent').isVisible())
    slow.resolve({ status: 'ready', models, detected: true })
    api['/api/models/agy'] = { status: 'login_required', loggedIn: false, models: [] }
    await page.locator('#rescan').click()
    await row('agy').locator('[data-action=login]').waitFor()
    assert.match(await current.innerText(), /当前选择/)
    assert.equal(await row('agy').locator('.isCurrent').count(), 0)
  } finally {
    slow.resolve({})
  }
})

test('WorkBuddy 只给出支持直传图片的型号，切换高级设置和重新查找不会补回文本型号', async t => {
  const { api, row, page, writes } = await openList(t, (api, local) => {
    local.find(i => i.id === 'buddy').checked = [{ model: 'old-text', checkedAt: stamp }]
    api['/api/models/buddy'] = { detected: true, loggedIn: true, status: 'suggested', models: ['qwen4-max'],
      modelLabels: { 'qwen4-max': 'Qwen4-Max' } }
  })
  const buddy = row('buddy')
  await buddy.locator('select').waitFor()
  assert.equal(await buddy.locator('option').count(), 1)
  assert.equal(await buddy.locator('select').inputValue(), 'qwen4-max')
  assert.equal(await buddy.locator('option').innerText(), 'Qwen4-Max')
  await buddy.locator('.assistantName').click()
  assert.match(await buddy.locator('#testStatus').innerText(), /直接读图的多模态模型/)
  await page.locator('#advancedToggle').click()
  assert.equal(await page.locator('#source').inputValue(), 'buddy')
  await page.locator('#modelChoice:enabled').waitFor()
  assert.deepEqual(await page.locator('#modelChoice option').evaluateAll(opts => opts.map(o => o.value)), ['qwen4-max'])
  assert.equal(await page.locator('#modelChoice option').innerText(), 'Qwen4-Max')
  api['/api/models/buddy'] = { detected: true, status: 'no_vision_models', models: [], message: '暂无可直接读图的模型。' }
  await page.locator('#advancedToggle').click()
  await page.locator('#rescan').click()
  await buddy.getByText('暂无读图模型').waitFor()
  assert.equal(await buddy.locator('select,[data-action=trial],[data-action=use]').count(), 0)
  await buddy.locator('.assistantActions [data-action=details]').click()
  assert.match(await buddy.locator('#testStatus').innerText(), /直接读图/)
  await page.locator('#advancedToggle').click()
  await page.locator('#modelChoice:disabled option', { hasText: '暂无读图模型' }).waitFor({ state: 'attached' })
  assert.ok(await page.locator('#saveModelBtn').isHidden())
  assert.deepEqual(writes, [])
})

test('微信登录后从原生多模态候选中推荐，手选的 GLM 不支持推理配置时换模型须再次确认', async t => {
  const { api, row, writes, current } = await openList(t, api => {
    api['/api/models/buddy'] = { detected: true, status: 'suggested', models: ['glm-5v-turbo', 'qwen4-max'] }
  })
  const buddy = row('buddy')
  await buddy.locator('[data-action=login]').click()
  assert.equal(writes.length, 0)
  api['/api/assistant/setup'] = [{ result: { done: true } }]
  await buddy.locator('#assistantExtras .primary').click()
  await buddy.locator('select').waitFor()
  assert.equal(await buddy.locator('select').inputValue(), 'qwen4-max')
  assert.deepEqual(writes, [{ provider: 'buddy', action: 'login', confirm: true }])
  await buddy.locator('select').selectOption('glm-5v-turbo')
  api['/api/provider'] = [{ error: 'WorkBuddy 所选模型不支持当前的推理设置，请改用其他模型。', stage: 'vision' }]
  await buddy.locator('[data-action=trial]').click()
  await buddy.locator('#saveModelBtn').click()
  await buddy.locator('#testStatus.bad').waitFor()
  assert.match(await buddy.locator('#testStatus').innerText(), /不支持.*未切换/)
  await buddy.getByRole('button', { name: '换个推荐模型' }).click()
  assert.equal(await buddy.locator('select').inputValue(), 'qwen4-max')
  assert.match(await current.innerText(), /Antigravity/)
  assert.equal(writes.length, 2)
  assert.equal(writes[1].model, 'glm-5v-turbo')
})

test('豆包首次推荐在普通和高级设置一致，试讲拦截保留识图通过和具体原因', async t => {
  const { page, api, row, writes, current } = await openList(t, api => {
    api['/api/models/doubao'] = { loggedIn: true, status: 'ready', detected: true,
      models: ['seed-2-2-preview', '555', '777'],
      modelLabels: { 'seed-2-2-preview': '豆包 2.2 Turbo', '555': 'Kimi K3.2 Flash', '777': 'DeepSeek V4.1 Flash' } }
  })
  const item = row('doubao')
  await item.locator('select').waitFor()
  assert.equal(await item.locator('select').inputValue(), '777')
  await page.locator('#advancedToggle').click()
  await page.locator('#source').selectOption('doubao')
  await page.locator('#modelChoice:enabled option[value="777"]').waitFor({ state: 'attached' })
  assert.equal(await page.locator('#modelChoice').inputValue(), '777')
  await page.locator('#advancedToggle').click()
  await item.locator('select').selectOption('555')
  await page.locator('#rescan').click()
  await item.locator('select').waitFor()
  assert.equal(await item.locator('select').inputValue(), '555')
  assert.equal(writes.length, 0)
  const error = '豆包工作已停止本次请求。组件尝试写入计划文件。已核对 2/2 张图片，未授予额外权限。'
  api['/api/provider'] = [
    ...['tool','account','vision'].map(stage => ({ check: { stage, status: 'passed' } })),
    { check: { stage: 'lesson', status: 'running' } }, { error, stage: 'lesson' },
  ]
  await item.locator('[data-action=trial]').click()
  await item.locator('#saveModelBtn').click()
  await item.locator('#testStatus.bad').waitFor()
  assert.match(await item.locator('#testStatus').innerText(), /计划文件.*2\/2.*未切换/)
  assert.equal(await item.locator('[data-check=vision]').getAttribute('data-status'), 'passed')
  assert.equal(await item.locator('[data-check=lesson]').getAttribute('data-status'), 'failed')
  assert.match(await current.innerText(), /Antigravity/)
  assert.deepEqual(writes.map(w => [w.provider, w.model]), [['doubao', '555']])
})

test('豆包额度已用完、Qoder 已登录但没有型号时不会再次授权或误用过期记录', async t => {
  const { page, api, row, writes, current } = await openList(t, (api, local) => {
    const qoder = local.find(i => i.id === 'qoder')
    qoder.availability = 'cli'
    qoder.checked = [{ model: 'old', checkedAt: stamp }]
    api['/api/models/qoder'] = { loggedIn: true, status: 'no_models', models: [], message: '当前账号没有可用模型。' }
  })
  const qoder = row('qoder'), doubao = row('doubao')
  await qoder.locator('.assistantActions [data-action=details]').click()
  assert.match(await qoder.locator('#testStatus').innerText(), /已登录.*固定型号/)
  assert.equal(await qoder.locator('.assistantState').innerText(), '已登录')
  assert.equal(await qoder.locator('.assistantPlaceholder').innerText(), '未列出固定型号')
  assert.equal(await qoder.locator('select,[data-action=use],[data-action=login]').count(), 0)
  await page.locator('#advancedToggle').click()
  assert.equal(await page.locator('#source').inputValue(), 'qoder')
  await page.locator('#modelChoice:enabled').waitFor()
  assert.doesNotMatch(await page.locator('#modelChoice').innerText(), /实测可备课|old/)
  await page.locator('#manual input').fill('efficient')
  api['/api/provider'] = [{ stage: 'account', error: 'Qoder 无法使用所选模型，请核对模型名称和账号权限。' }]
  await page.locator('#saveModelBtn').click()
  await page.locator('#testStatus.bad').waitFor()
  await page.locator('#advancedToggle').click()
  api['/api/provider'] = [{ stage: 'account', error: '豆包工作近 7 天免费额度已用完。请等额度恢复后再试，或选择其他助手。' }]
  await doubao.locator('[data-action=trial]').click()
  await doubao.locator('#saveModelBtn').click()
  await doubao.getByText('额度已用完', { exact:true }).waitFor()
  assert.ok(await doubao.locator('#saveModelBtn').isHidden())
  assert.equal(await doubao.locator('[data-action=login]').count(), 0)
  assert.match(await current.innerText(), /Antigravity/)
  assert.deepEqual(writes.map(w => [w.provider,w.model,w.test]), [['qoder','efficient',true],['doubao','vision-one',true]])
})

test('首次接入从安装、登录到两页试讲，更新后同一助手必须重新验证', async t => {
  const { page, row, current, api, writes, local } = await openList(t, (api, local) => {
    Object.assign(api['/api/status'], { provider: '', model: '', ready: false, checkedAt: null, visionReady: false })
    local.forEach(entry => { entry.checked = [] })
  })
  const qoder = local.find(i => i.id === 'qoder')
  const item = row('qoder')
  api['/api/assistant/setup'] = data => {
    if (data.action === 'install') {
      Object.assign(qoder, { availability: 'cli', updateSupported: true, downloadSize: undefined })
      api['/api/models/qoder'] = { status: 'login_required', loggedIn: false, models: [] }
      return [{ percent: 95 }, { result: { done: true, changed: true } }]
    }
    if (data.action === 'login') {
      api['/api/models/qoder'] = api['/api/models/agy']
      return [{ result: { done: true } }]
    }
    if (data.action === 'check-update') return [{ result: data.provider === 'qoder' ?
      { version:'1.3.0', currentVersion:'1.2.0', available:true, size:100000000 } : { available:false } }]
    if (data.action === 'update') {
      qoder.packageVersion = '1.3.0'
      qoder.checked = []
      Object.assign(api['/api/status'], { ready:false, visionReady:false, checkedAt:null, verification:'expired' })
      return [{ result: { done:true, changed:true } }]
    }
  }
  const sample = ['小熊走过来。','小兔挥挥手。'].map(zh =>
    ({ lines: [{ en: 'Hello!', zh }], how:'指一指', question:'Who?', questionZh:'是谁？' }))
  api['/api/provider'] = data => {
    Object.assign(api['/api/status'], { provider:'qoder', model:data.model, ready:true, visionReady:true,
      checkedAt:stamp + 1, verification:'verified' })
    qoder.checked = [{ model:data.model, checkedAt:stamp + 1 }]
    return [{ check:{ stage:'lesson', status:'passed', sample } }, { result:api['/api/status'] }]
  }
  assert.match(await current.innerText(), /试备课通过后启用/)
  await item.locator('[data-action=install]').click()
  assert.equal(await item.locator('select').count(), 0)
  assert.equal(writes.length, 0)
  await item.locator('#assistantExtras .primary').click()
  await item.locator('[data-action=login]').waitFor()
  assert.equal(writes.length, 1)
  await item.locator('#assistantExtras .primary').click()
  await item.locator('select').waitFor()
  assert.equal(writes.length, 2)
  await item.locator('#saveModelBtn').click()
  await item.locator('[data-action=active]').waitFor()
  await item.locator('#trialResult summary').click()
  assert.equal(await item.locator('#trialResult article').count(), 2)
  assert.match(await current.innerText(), /Qoder.*模型 A/)
  await page.locator('#checkAssistantUpdates').click()
  await item.locator('[data-action=update]').click()
  await item.locator('#componentAction').click()
  await item.getByText('需重新试讲', {exact:true}).waitFor()
  assert.match(await item.locator('.assistantName').innerText(), /1\.3\.0/)
  assert.match(await current.innerText(), /当前选择/)
  assert.equal(await page.locator('.isCurrent').count(), 0)
  assert.equal(writes.filter(w => w.test).length, 1)
})

test('Qoder 两个站点分开显示，国内版登录后保留国际版的候选和当前助手', async t => {
  const { page, api, row, current, writes } = await openList(t, (api, local) => {
    const global = local.find(i => i.id === 'qoder')
    global.availability = 'cli'
    global.checked = [{ model:'global-vl', checkedAt:stamp }]
    local.push({ ...global, id:'qoder-cn', checked:[], commands:['qoderclicn', 'qodercn'] })
    api['/api/models/qoder'] = { status:'ready', loggedIn:true, detected:true, models:['global-vl'] }
    api['/api/models/qoder-cn'] = { status:'login_required', loggedIn:false, models:[] }
  })
  const cn = row('qoder-cn'), global = row('qoder')
  await cn.locator('[data-action=login]').waitFor()
  assert.match(await cn.locator('.assistantName').innerText(), /Qoder 国内版/)
  assert.match(await global.locator('.assistantName').innerText(), /Qoder 国际版/)
  assert.equal(await global.locator('select').inputValue(), 'global-vl')
  assert.equal(await cn.locator('select').count(), 0)
  await cn.locator('[data-action=login]').click()
  assert.match(await cn.locator('#testStatus').innerText(), /国内版/)
  api['/api/assistant/setup'] = data => {
    assert.equal(data.provider, 'qoder-cn')
    api['/api/models/qoder-cn'] = { status:'ready', loggedIn:true, detected:true, models:['cn-vl'] }
    return [{result:{done:true}}]
  }
  await cn.locator('#assistantExtras .primary').click()
  await cn.locator('select').waitFor()
  assert.equal(await cn.locator('select').inputValue(), 'cn-vl')
  assert.equal(await global.locator('select').inputValue(), 'global-vl')
  assert.deepEqual(writes, [{ provider:'qoder-cn', action:'login', confirm:true }])
  assert.match(await current.innerText(), /Antigravity/)
  await page.locator('#advancedToggle').click()
  assert.equal(await page.locator('#source').inputValue(), 'qoder-cn')
  await page.locator('#modelChoice option[value="cn-vl"]').waitFor({state:'attached'})
  assert.equal(await page.locator('#modelChoice option[value="global-vl"]').count(), 0)
  assert.ok(await page.locator('a[href="https://docs.qoder.cn/cli/authentication"]').count())
  assert.match(await page.locator('#stab-model').textContent(), /qoderclicn login/)
  await page.locator('#advancedToggle').click()
  api['/api/models/qoder-cn'] = { status:'no_models', loggedIn:true, models:[] }
  await page.locator('#rescan').click()
  await cn.getByText('未列出固定型号', {exact:true}).waitFor()
  await cn.locator('.assistantActions [data-action=details]').click()
  assert.match(await cn.locator('#testStatus').innerText(), /已登录.*固定型号.*Auto/)
  assert.equal(await cn.locator('select,[data-action=login],[data-action=trial]').count(), 0)
  assert.equal(await global.locator('select').inputValue(), 'global-vl')
  assert.equal(writes.length, 1)
})

test('中止试讲和断流保留原助手，不会自动切换或重复请求', async t => {
  const { row, current, api, writes, page } = await openList(t)
  const slow = Promise.withResolvers()
  const item = row('doubao')
  try {
    api['/api/provider'] = () => slow.promise
    await item.locator('[data-action=trial]').click()
    await item.locator('#saveModelBtn').click()
    await item.locator('#stopProbe').click()
    await item.getByText(/已停止检测/).waitFor()
    slow.resolve([{ result:{ ...api['/api/status'], provider:'doubao' } }])
    assert.equal(writes.length, 1)
    assert.match(await current.innerText(), /Antigravity/)
    assert.equal(await page.locator('.isCurrent').count(), 1)
    api['/api/provider'] = [{ check:{ stage:'vision', status:'running', detail:'测试图' } }]
    await item.locator('#saveModelBtn').click()
    await item.locator('#testStatus.bad').waitFor()
    assert.match(await item.locator('#testStatus').innerText(), /连接中断.*未切换/)
    assert.equal(await item.locator('#modelChecks [data-status=running]').count(), 0)
    assert.match(await current.innerText(), /Antigravity/)
    assert.equal(writes.length, 2)
  } finally { slow.resolve([]) }
})

test('安装取消后可再次安装，登录取消后仍显示原来的有效助手', async t => {
  const { row, current, writes, api } = await openList(t, api => {
    api['/api/models/doubao'] = { loggedIn:false, status:'login_required', models:[] }
  })
  for (const [id, action, label] of [['qoder','install','取消安装'], ['doubao','login','取消登录']]) {
    const task = Promise.withResolvers()
    const item = row(id)
    try {
      api['/api/assistant/setup'] = () => task.promise
      await item.locator('[data-action=' + action + ']').click()
      await item.locator('#assistantExtras .primary').click()
      await item.getByRole('button', { name:label }).click()
      await item.getByText('已' + label + '。').waitFor()
      assert.ok(await item.locator('#assistantExtras .primary').isEnabled())
      assert.match(await current.innerText(), /Antigravity/)
    } finally { task.resolve([]) }
  }
  assert.deepEqual(writes.map(x => x.action), ['install','login'])
})

test('四款模拟助手分别通过真实本机服务生成、保存并读回同一份两页试讲稿', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-assistant-list-'))
  const calls = []
  const server = studio({
    ...stubRuntime, initial: { provider:'', model:'' }, persistConfig:true,
    configDir: dir, shelfDir: join(dir,'books'),
    invoke: async (req, candidate) => {
      const vision = !!req.schema.properties.first
      calls.push([candidate.provider, candidate.model, vision ? 'vision' : 'lesson'])
      assert.equal(req.images.length, 2)
      if (vision) {
        const [first, second] = req.images.map(readDigits)
        return { first, second }
      }
      assert.ok(req.images.every(img => img[0] === 255))
      return sampleLesson()
    },
  })
  t.after(async () => {
    server.shutdown()
    await rm(dir, { recursive:true, force:true, maxRetries:3 })
  })
  await server.hydrate()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const service = 'http://127.0.0.1:' + server.address().port
  const { row, page, writes } = await openList(t, (api, local) => {
    const global = local.find(item => item.id === 'qoder')
    global.availability = 'cli'
    local.push({ ...global, id: 'qoder-cn', checked: [] })
    api['/api/models/buddy'] = api['/api/models/qoder'] = api['/api/models/qoder-cn'] = api['/api/models/doubao']
  }, service)
  for (const id of ['buddy','doubao','qoder-cn','qoder']) {
    const item = row(id)
    await item.locator('[data-action=trial]').click()
    await item.locator('#saveModelBtn').click()
    await item.locator('[data-action=active]').waitFor()
    await item.locator('#trialResult summary').click()
    assert.equal(await item.locator('#trialResult article').count(), 2)
    assert.match(await item.locator('#trialResult').innerText(), /Look at the bear.*看小熊。.*小熊在哪里？/s)
    assert.deepEqual(await server.shelf.listBooks(), [])
    assert.equal((await readdir(join(dir,'books'))).some(name => name.startsWith('.lesson-check-')), false)
    assert.equal(await page.locator('.isCurrent').count(), 1)
  }
  await row('buddy').locator('[data-action=use]').click()
  await row('buddy').locator('[data-action=active]').waitFor()
  assert.deepEqual(calls, ['buddy','doubao','qoder-cn','qoder'].flatMap(id =>
    [[id,'vision-one','vision'],[id,'vision-one','lesson']]))
  assert.equal(writes.at(-1).useChecked, true)
  assert.equal((await server.shelf.readConfig()).lessonChecks.length, 4)
})
