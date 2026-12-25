import './isolated-shelf.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { studio } from '../server.mjs'
import { connectAndroid, openAndroidSession, watchAndroid } from '../desktop/android.mjs'

async function setup(t, android) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-android-'))
  const server = studio({ configDir: dir, shelfDir: join(dir, 'shelf'), lanPort: 0, android })
  t.after(async () => {
    server.shutdown()
    await rm(dir, { recursive: true, force: true })
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  return { server, port: server.address().port }
}

test('Mac 动态端口下从工作台连接安卓，只开放独立的本机陪读端口，断开不影响 Wi-Fi', async t => {
  const calls = []
  let route = '', link = ''
  async function adb(...args) {
    if (args[0] === '-d' && args[1] === 'get-serialno') return 'test-phone'
    assert.deepEqual(args.slice(0, 2), ['-s', 'test-phone'])
    calls.push(args.slice(2))
    if (args[3] === '--list') return route
    if (args[3] === '--no-rebind') route = 'UsbFfs ' + args.slice(4).join(' ')
    if (args[3] === '--remove') route = ''
    if (args[3] === 'pm') return 'package:com.android.chrome'
    if (args[3] === 'am') {
      link = args.at(-2)
      return 'Status: ok'
    }
    return ''
  }
  const { server, port } = await setup(t, target => openAndroidSession(target, { adb }))
  const base = 'http://127.0.0.1:' + port
  const toggle = (enabled, origin = base, cookie = '') => fetch(origin + '/api/android', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ enabled }),
  })
  const response = await toggle(true)
  assert.equal(response.status, 200)
  const { android, enabled } = await response.json()
  assert.equal(enabled, false)
  assert.ok(android.enabled && /^\d{6}$/.test(android.pin))
  assert.equal(android.paired, false)
  assert.match(link, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  const url = new URL(link)
  assert.notEqual(Number(url.port), port)
  assert.equal(route, 'UsbFfs tcp:' + url.port + ' tcp:' + url.port)
  assert.equal((await toggle(true)).status, 200)
  assert.equal(calls.filter(row => row[1] === 'am').length, 1)
  assert.equal((await fetch(link + 'api/shelf/snapshot')).status, 401)
  const pair = await fetch(link + 'api/lan/pair', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: android.pin }),
  })
  assert.equal(pair.status, 200)
  const cookie = pair.headers.get('set-cookie').split(';')[0]
  const phone = path => fetch(link + 'api/' + path, { headers: { Cookie: cookie } })
  assert.equal((await (await phone('status')).json()).isLocal, false)
  const afterPairing = await (await fetch(base + '/api/lan')).json()
  assert.ok(afterPairing.android.paired && !afterPairing.android.pin)
  assert.equal((await phone('lan')).status, 403)
  assert.equal((await phone('android')).status, 403)
  assert.equal((await toggle(false, url.origin, cookie)).status, 403)
  await fetch(link)
  const prompt = await (await fetch(base + '/api/android')).json()
  assert.ok(!prompt.paired && prompt.pin === android.pin)
  await phone('status')
  const lan = await server.startLan()
  assert.equal((await fetch('http://127.0.0.1:' + lan.port + '/api/status', { headers: { Cookie: cookie } })).status, 401)
  assert.equal((await phone('shelf/snapshot')).status, 200)
  const stopped = await (await toggle(false)).json()
  assert.ok(!stopped.android.enabled && !stopped.android.pin)
  assert.ok(stopped.enabled && stopped.port === lan.port && stopped.pin === lan.pin)
  assert.equal(route, '')
  assert.deepEqual(calls.at(-1), ['reverse', '--remove', 'tcp:' + url.port])
  await assert.rejects(fetch(link))
})

test('Mac 连接失败收回端口，可立即重试，退出应用不移除其他工具的转发', async t => {
  let target, route = '', removed = false, online = false
  async function adb(...args) {
    if (!online) throw Error('请解锁手机并允许 USB 调试。')
    if (args[0] === '-d') return 'test-phone'
    if (args[3] === '--list') return route
    if (args[3] === '--no-rebind') route = 'UsbFfs ' + args.slice(4).join(' ')
    if (args[3] === '--remove') removed = true
    if (args[3] === 'am') return 'Status: ok'
    return ''
  }
  let session
  const { server, port } = await setup(t, async p => {
    target = 'http://127.0.0.1:' + p
    session = await openAndroidSession(p, { adb })
    return session
  })
  const origin = 'http://127.0.0.1:' + port
  const connect = () => fetch(origin + '/api/android', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{"enabled":true}',
  })
  const failure = await connect()
  assert.equal(failure.status, 400)
  assert.match((await failure.json()).error, /USB 调试/)
  await assert.rejects(fetch(target))
  online = true
  assert.equal((await connect()).status, 200)
  assert.equal((await fetch(target)).status, 200)
  route = 'UsbFfs tcp:' + new URL(target).port + ' tcp:' + port
  server.shutdown()
  await session.done
  assert.equal(removed, false)
  await assert.rejects(fetch(target))
})

test('安卓 USB 仅转发已开启的陪读端口，打开地址不带配对码，不覆盖其他连接', async t => {
  const { server, port } = await setup(t)
  const calls = []
  let routes = '', browser = 'package:com.android.chrome', result = 'Status: ok'
  async function adb(...args) {
    calls.push(args)
    if (args[1] === '--list') return routes
    if (args[1] === 'pm') return browser
    if (args[1] === 'am') return result
    return ''
  }
  await assert.rejects(connectAndroid(port, adb), /开启/)
  assert.equal(calls.length, 0)
  const lan = await server.startLan()
  const socket = 'tcp:' + lan.port
  const url = 'http://127.0.0.1:' + lan.port + '/'
  assert.equal(await connectAndroid(port, adb), url)
  assert.deepEqual(calls[1], ['reverse', '--no-rebind', socket, socket])
  assert.deepEqual(calls.at(-1).slice(-3), ['-d', url, 'com.android.chrome'])
  assert.equal((await fetch(url + 'api/shelf/snapshot')).status, 401)

  routes = 'UsbFfs ' + socket + ' ' + socket
  browser = ''
  calls.length = 0
  await connectAndroid(port, adb)
  assert.equal(calls.at(-1).at(-1), url)
  assert.equal(calls.filter(args => args[0] === 'reverse').length, 1)

  routes = 'UsbFfs ' + socket + ' tcp:' + port
  calls.length = 0
  await assert.rejects(connectAndroid(port, adb), /占用/)
  assert.deepEqual(calls, [['reverse', '--list']])

  routes = ''
  result = 'Error: Activity not started'
  await assert.rejects(connectAndroid(port, adb), /浏览器/)
  assert.deepEqual(calls.at(-1), ['reverse', '--remove', socket])
})

test('安卓浏览器启动失败时识别锁屏，收回转发并保留其他连接错误', async () => {
  let locked = true, mapped = false
  async function adb(...args) {
    if (args[1] === 'get-serialno') return 'test-phone'
    if (args[3] === '--no-rebind') mapped = true
    if (args[3] === '--remove') mapped = false
    if (args[3] === 'am') throw Error('USB 连接失败')
    if (args[3]?.startsWith('dumpsys')) return '  showingAndNotOccluded=' + locked
    return ''
  }
  await assert.rejects(openAndroidSession(47000, { adb }), /解锁.*再试/)
  assert.equal(mapped, false)
  locked = false
  await assert.rejects(openAndroidSession(47000, { adb }), /USB 连接失败/)
  assert.equal(mapped, false)
})

test('USB 短暂断开只恢复原手机的陪读转发，不重复打开浏览器，关闭陪读后停止恢复', async t => {
  const { server, port } = await setup(t)
  const lan = await server.startLan()
  const socket = 'tcp:' + lan.port
  const calls = [], messages = []
  let online = true, mapped = false
  async function adb(...args) {
    if (args[0] === '-d' && args[1] === 'get-serialno') return 'test-phone'
    assert.deepEqual(args.slice(0, 2), ['-s', 'test-phone'])
    calls.push(args.slice(2))
    if (!online) throw Error('offline')
    if (args[3] === '--list') return mapped ? 'UsbFfs ' + socket + ' ' + socket : ''
    if (args[3] === '--no-rebind') mapped = true
    if (args[3] === 'am') return 'Status: ok'
    return ''
  }
  async function* checks() {
    yield
    mapped = online = false
    yield
    yield
    online = true
    yield
    assert.ok(mapped)
    yield
    await server.stopLan()
    mapped = false
    yield
  }
  await assert.rejects(watchAndroid(port, { adb, checks: checks(), log: x => messages.push(x) }), /开启/)
  assert.equal(mapped, false)
  assert.equal(calls.filter(row => row[1] === 'am').length, 1)
  assert.deepEqual(calls.filter(row => row[1] === '--no-rebind'), Array(2).fill(['reverse', '--no-rebind', socket, socket]))
  assert.equal(messages.filter(x => x.includes('等待')).length, 1)
  assert.ok(messages.some(x => x.includes('已恢复')))
  assert.ok(!messages.some(x => x.includes('test-phone') || x.includes(lan.pin)))
})
