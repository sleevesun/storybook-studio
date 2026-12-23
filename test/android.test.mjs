import './isolated-shelf.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { studio } from '../server.mjs'
import { connectAndroid, watchAndroid } from '../desktop/android.mjs'

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-android-'))
  const server = studio({ configDir: dir, shelfDir: join(dir, 'shelf'), lanPort: 0 })
  t.after(async () => {
    server.shutdown()
    await rm(dir, { recursive: true, force: true })
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  return { server, port: server.address().port }
}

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
