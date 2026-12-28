import './isolated-shelf.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, writeFile, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createUpdater, isUpgrade, readRelease } from '../updates.mjs'
import { desktopInstaller, replaceProgram, unpack } from '../desktop/install-update.mjs'
import { studio } from '../server.mjs'
import { createShelf } from '../shelf.mjs'

const version = '1.10.0'
const fixture = Buffer.from('测试安装包')
const sha256 = createHash('sha256').update(fixture).digest('hex')
const platform = 'macOS-arm64'
const name = 'Storybook-Studio-v' + version + '-' + platform + '.zip'
const index = {
  name: 'huibendazi', 'dist-tags': { latest: version }, versions: { [version]: { version } },
  studio: { version, notes: ['新故事'], assets: { [platform]: { bytes: fixture.length, sha256, url: 'https://example.invalid' } } },
}
const published = {
  tag_name: 'v' + version, draft: false, prerelease: false,
  assets: [{ name, state: 'uploaded', size: fixture.length, digest: 'sha256:' + sha256 }],
}
async function temporary(t) {
  const base = await mkdtemp(join(tmpdir(), '绘本搭子 升级-'))
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 3 }))
  return base
}
async function settled(u) {
  for (let i = 0; i < 100; i++) {
    if (!['checking', 'downloading'].includes(u.describe().phase)) return u.describe()
    await wait(15)
  }
  assert.fail('更新任务未完成')
}
function example(t) {
  const calls = [], installed = []
  const fault = {}
  const u = createUpdater({
    current: '1.9.9',
    desktop: { platform, install: async (path, release) => {
      assert.deepEqual(await readFile(path), fixture)
      installed.push(release.name)
    } },
    request: async (url, { redirect, signal }) => {
      calls.push(url)
      assert.equal(redirect, 'error')
      if (fault.offline) throw Error('network')
      if (url === 'https://huiben.chordsun.com/huibendazi') return Response.json(index)
      if (url === 'https://api.github.com/repos/sleevesun/storybook-studio/releases/tags/v' + version)
        return Response.json(fault.changed ? { ...published, prerelease: true } : published)
      if (url === 'https://huiben.chordsun.com/releases/v' + version + '/' + name) {
        if (fault.wait) await wait(1000, null, { signal })
        return new Response(fault.body || fixture)
      }
      throw Error('意外的下载来源')
    },
  })
  t.after(() => u.close())
  return { u, fault, calls, installed }
}

test('只比较正式版，不降级，不接收任意平台、预览版或跳转网址', () => {
  assert.equal(isUpgrade('1.10.0', '1.9.9'), true)
  assert.equal(isUpgrade('1.6.0','1.6.0'), false)
  assert.equal(isUpgrade('1.5.99','1.6.0'), false)
  for (const bad of ['1.7.0-beta', '1.6', 'v1.7.0', '02.0.0', '../../', null]) assert.throws(() => isUpgrade(bad,'1.6.0'))
  assert.throws(() => readRelease(index, '1.5.0', 'Windows-arm64'))
  assert.equal(readRelease(index, '2.0.0', platform), null)
  for (const p of ['Windows-arm64','Windows-x64','macOS-arm64','macOS-x64']) {
    const data = structuredClone(index)
    data.studio.assets[p] = data.studio.assets[platform]
    assert.equal(readRelease(data,'1.6.0',p).name,'Storybook-Studio-v1.10.0-' + p + '.zip')
  }
  assert.equal(desktopInstaller(), undefined)
})

test('取消、发布未完成、断网、大小和摘要错误均不安装；恢复后可以重试', async t => {
  const { u, calls, fault, installed } = example(t)
  fault.offline = true
  await u.act({ action: 'auto' })
  assert.match((await settled(u)).error, /网络/)
  fault.offline = false
  await u.act({ action: 'check' })
  assert.equal((await settled(u)).latest, version)
  await u.act({ action: 'auto' })
  assert.equal(calls.length, 2)
  await u.act({ action: 'later', version })
  assert.equal(u.describe().remind, false)
  await assert.rejects(u.act({ action: 'download', version: '0.1.0' }))
  fault.wait = true
  await u.act({ action: 'download', version })
  await wait(30)
  await u.act({ action: 'cancel' })
  assert.equal((await settled(u)).phase, 'available')
  fault.wait = false
  for (const body of [null, Buffer.alloc(1), Buffer.alloc(fixture.length), Buffer.alloc(fixture.length + 5)]) {
    fault.body = body
    fault.changed = !body
    await u.act({ action: 'download', version })
    const info = await settled(u)
    assert.equal(info.phase, 'available')
    assert.ok(info.error)
    await assert.rejects(u.act({ action: 'install', version }))
  }
  assert.deepEqual(installed, [])
  fault.body = null
  await u.act({ action: 'download', version })
  const ready = await settled(u)
  assert.equal(ready.phase, 'ready')
  assert.equal(ready.received, fixture.length)
  assert.equal(ready.remind, true)
  assert.deepEqual(installed, [])
  await u.act({ action: 'install', version })
  assert.deepEqual(installed, [name])
})

test('GitHub 接口限流时独立核对最新正式版清单，拒绝版本、来源或摘要不符的下载', async t => {
  const base = 'https://github.com/sleevesun/storybook-studio/releases/'
  const path = base + 'download/v' + version + '/SHA256SUMS.txt'
  const asset = 'https://release-assets.githubusercontent.com/github-production-release-asset/fixture'
  const line = sha256 + '  ' + name
  for (const scenario of ['limit', 'unreachable', 'old', 'other', 'digest', 'duplicate', 'oversize', 'draft']) {
    const requests = []
    const u = createUpdater({ current: '1.9.9', desktop: { platform }, request: async (url, options) => {
      requests.push([url, options.redirect])
      if (url.endsWith('/huibendazi')) return Response.json(index)
      if (url.startsWith('https://api.github.com/')) {
        if (scenario === 'draft') return Response.json({ ...published, draft:true })
        if (scenario === 'unreachable') throw new TypeError('offline')
        return new Response(null, { status:403, headers:{ 'x-ratelimit-remaining':'0' } })
      }
      if (url === base + 'latest/download/SHA256SUMS.txt')
        return Response.redirect(scenario === 'old' ? path.replace(version, '1.9.0') : path)
      if (url === path) return Response.redirect(scenario === 'other' ? 'https://example.invalid/file' : asset)
      if (url === asset) return new Response(scenario === 'digest' ? '0'.repeat(64) + '  ' + name
        : scenario === 'duplicate' ? line + '\n' + line : scenario === 'oversize' ? ' '.repeat(16384) + '\n' + line : line + '\r\n')
      if (url.endsWith('/' + name)) return new Response(fixture)
      throw new Error('未知来源')
    } })
    t.after(() => u.close())
    await u.act({ action:'check' })
    await settled(u)
    await u.act({ action:'download', version })
    const success = ['limit','unreachable'].includes(scenario)
    assert.equal((await settled(u)).phase, success ? 'ready' : 'available', scenario)
    assert.equal(requests.some(([url]) => url.endsWith('.zip')), success)
    assert.equal(requests.some(([url]) => url.includes('example.invalid')), false)
    if (scenario === 'draft') assert.equal(requests.length, 2)
    if (success) assert.deepEqual(requests.map(([,mode]) => mode), ['error','error','manual','manual','error','error'])
  }
})

test('连点下载只取一次安装包，取消返回时清理完毕，可立即重试', async t => {
  const { u, calls, fault } = example(t)
  await u.act({ action: 'check' })
  await settled(u)
  const twice = action => Promise.all([u.act({ action, version }), u.act({ action, version })])
  fault.wait = true
  for (const info of await twice('download')) assert.equal(info.phase, 'downloading')
  for (let i = 0; i < 100 && calls.length < 3; i++) await wait(5)
  assert.equal(calls.filter(url => url.endsWith('.zip')).length, 1)
  for (const info of await twice('cancel')) {
    assert.equal(info.phase, 'available')
    assert.equal(info.received, 0)
    assert.equal(info.error, '')
  }
  assert.equal((await u.act({ action: 'cancel', version })).phase, 'available')
  fault.wait = false
  await twice('download')
  assert.equal((await settled(u)).phase, 'ready')
  assert.equal((await u.act({ action: 'download', version })).phase, 'ready')
  assert.equal(calls.filter(url => url.endsWith('.zip')).length, 2)
})

test('稍后提醒按版本保存，重开应用不打扰，超时、新版本和主动检查可再提示', async t => {
  const shelf = createShelf({ configDir: await temporary(t) })
  const { u } = example(t)
  await u.act({ action: 'auto' }, shelf)
  await settled(u)
  const now = Date.now()
  await u.act({ action: 'later', version }, shelf)
  const cfg = await shelf.readConfig()
  const until = cfg.updateReminder.until
  assert.ok(until >= now + 12 * 3600000 && until <= Date.now() + 12 * 3600000)
  assert.equal(cfg.updateReminder.version, version)
  for (const saved of [cfg.updateReminder, { version: '1.9.8', until }, { version, until: now }]) {
    await shelf.writeConfig({ updateReminder: saved })
    const next = example(t).u
    next.configure(await shelf.readConfig())
    await next.act({ action: 'auto' }, shelf)
    assert.equal((await settled(next)).remind, saved !== cfg.updateReminder)
    await next.act({ action: 'check' }, shelf)
    assert.equal((await settled(next)).remind, true)
  }
})

test('启动结果只由一个工作台窗口领取，托盘的状态查询不消耗提示', async t => {
  const { u } = example(t)
  for (const result of ['updated', 'restored']) {
    u.started(result)
    assert.equal(u.describe().result, result)
    const views = await Promise.all([u.act({ action: 'receipt' }), u.act({ action: 'receipt' })])
    assert.deepEqual(views.map(r => r.result), [result, ''])
    assert.equal(u.describe().result, '')
  }
})

test('仅本机工作台能更新，自动检查偏好不影响手动更新，重启前须确认陪读连接', async t => {
  const configDir = await temporary(t)
  const { u, calls, installed } = example(t)
  let restarted = 0
  const server = studio({ configDir, lanPort: 0, updater: u, restart() { restarted++ } })
  t.after(() => server.shutdown())
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const local = 'http://127.0.0.1:' + server.address().port
  const lan = await server.startLan()
  const remote = 'http://127.0.0.1:' + lan.port
  const pair = await fetch(remote + '/?pair=' + lan.pin, { redirect: 'manual' })
  const cookie = pair.headers.get('set-cookie').split(';')[0]
  const api = (body, host = local, origin = host) => fetch(host + '/api/updates', {
    headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie },
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
  })
  assert.equal((await api(undefined, remote)).status, 403)
  assert.equal((await api({ action: 'check' }, remote)).status, 403)
  assert.equal((await api({ action: 'download', version }, local, remote)).status, 403)
  u.started('updated')
  assert.equal((await api({ action: 'receipt' }, remote)).status, 403)
  assert.equal(server.hasUpdateResult(), true)
  assert.equal((await (await api({ action: 'receipt' })).json()).result, 'updated')
  assert.equal(server.hasUpdateResult(), false)
  assert.equal((await api({ action: 'automatic', enabled: false })).status, 200)
  assert.equal((await server.shelf.readConfig()).autoCheckUpdates, false)
  await api({ action: 'auto' })
  assert.equal(calls.length, 0)
  await api({ action: 'check' })
  await settled(u)
  await api({ action: 'download', version })
  await settled(u)
  assert.equal((await (await api()).json()).phase, 'ready')
  const action = { action: 'install', version }
  assert.equal((await api(action)).status, 403)
  assert.equal((await api({ ...action, confirm: true })).status, 409)
  assert.equal(installed.length, 0)
  assert.equal((await api({ ...action, confirm: true, disconnect: true })).status, 200)
  await wait(300)
  assert.equal(restarted, 1)
  assert.deepEqual(installed, [name])
})

test('源码与命令行入口只提供版本提醒，不替换本机程序', async () => {
  for (const cli of [false, true]) {
    const u = createUpdater({ current: '1.0.0', cli, request: async () => Response.json(index) })
    await u.act({ action: 'auto' })
    assert.equal((await settled(u)).phase, cli ? 'available' : 'idle')
    await u.act({ action: 'check' })
    const info = await settled(u)
    assert.equal(info.latest, version)
    assert.equal(info.total, 0)
    assert.deepEqual(info.notes, ['新故事'])
    await assert.rejects(u.act({ action: 'download', version }))
    await assert.rejects(u.act({ action: 'install', version }))
  }
})

test('更新设置写入期间不能重启，关闭自动检查在下次启动时仍有效', async t => {
  const configDir = await temporary(t)
  const { u } = example(t)
  const server = studio({ configDir, persistConfig: true, updater: u, restart() { assert.fail() } })
  t.after(() => server.shutdown())
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const local = 'http://127.0.0.1:' + server.address().port
  const post = body => fetch(local + '/api/updates', {
    headers: { Origin: local, 'Content-Type': 'application/json' }, method: 'POST', body: JSON.stringify(body),
  })
  await u.act({ action: 'check' })
  await settled(u)
  await u.act({ action: 'download', version })
  await settled(u)
  const saved = server.shelf.writeConfig
  const start = Promise.withResolvers(), finish = Promise.withResolvers()
  server.shelf.writeConfig = async patch => {
    start.resolve()
    await finish.promise
    return saved(patch)
  }
  const save = post({ action: 'automatic', enabled: false })
  await start.promise
  try {
    assert.equal((await post({ action: 'install', version, confirm: true })).status, 409)
    assert.equal(u.describe().phase, 'ready')
  } finally {
    finish.resolve()
  }
  assert.equal((await save).status, 200)
  const next = example(t)
  const reopened = studio({ configDir, persistConfig: true, updater: next.u })
  t.after(() => reopened.shutdown())
  await reopened.hydrate()
  await next.u.act({ action: 'auto' })
  assert.equal(next.u.describe().automatic, false)
  assert.equal(next.calls.length, 0)
})

test('Windows 第二项替换失败时恢复已切换的资源目录和启动器', async t => {
  const base = await temporary(t)
  const stage = join(base, '.studio-update-partial')
  const current = join(base, 'resources')
  const incoming = join(stage, 'next', '绘本搭子', 'resources')
  await mkdir(current)
  await mkdir(incoming, { recursive: true })
  await writeFile(join(current, 'version'), 'old')
  await writeFile(join(incoming, 'version'), 'new')
  const exe = join(base, '绘本搭子.exe')
  await writeFile(exe, 'launcher')
  await assert.rejects(replaceProgram({ base, stage, mac: false }, () => assert.fail()), { code: 'ENOENT' })
  assert.equal(await readFile(join(current, 'version'), 'utf8'), 'old')
  assert.equal(await readFile(exe, 'utf8'), 'launcher')
})

test('下载到安装之间的文件变动会拦截解压', async t => {
  const stage = await temporary(t)
  const file = join(stage, 'changed.zip')
  await writeFile(file, Buffer.alloc(fixture.length))
  await assert.rejects(unpack(file, { size: fixture.length, sha256 }, { stage, mac: true }), /文件已变更/)
})

for (const mac of [false, true]) test((mac ? 'Mac' : 'Windows') + ' 启动失败回退，成功后只替换程序文件', async t => {
  for (const fail of [true, false]) {
    const base = await temporary(t)
    const stage = join(base, '.studio-update-local')
    const folder = mac ? '自定名.app' : 'resources'
    const next = join(stage, 'next', mac ? '绘本搭子.app' : '绘本搭子')
    const incoming = mac ? next : join(next, 'resources')
    const original = join(base, folder)
    const exe = '绘本搭子.exe'
    const book = join(base, '我的书本')
    for (const [dir, version] of [[original,'old'], [incoming,'new']]) {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'data'), version)
      if (!mac) await writeFile(join(dir, '..', exe), version)
    }
    await writeFile(book, 'note')
    const swap = replaceProgram({ base, stage, mac, name: folder }, async () => {
      assert.equal(await readFile(join(original, 'data'), 'utf8'), 'new')
      if (fail) throw Error('启动失败')
    })
    if (fail) await assert.rejects(swap, /启动失败/)
    else await swap
    assert.equal(await readFile(join(original, 'data'), 'utf8'), fail ? 'old' : 'new')
    if (!mac) assert.equal(await readFile(join(base, exe), 'utf8'), fail ? 'old' : 'new')
    assert.equal(await readFile(book, 'utf8'), 'note')
  }
})
