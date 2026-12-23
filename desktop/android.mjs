import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { setInterval as interval } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const exe = process.platform === 'win32' ? 'adb.exe' : 'adb'
const sdk = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
  fileURLToPath(new URL('../dist/', import.meta.url))]
const binary = sdk.filter(Boolean).map(dir => join(dir, 'platform-tools', exe)).find(existsSync) || exe
const defaultPort = Number(process.env.PORT || 47631)
const usb = (...args) => runAdb('-d', ...args)

async function runAdb(...args) {
  try {
    const { stdout } = await exec(binary, args, { windowsHide: true, timeout: 15000 })
    return stdout.trim()
  } catch (error) {
    if (error.code === 'ENOENT') throw Error('未找到 adb，请先准备 Android SDK Platform-Tools。')
    if (/unauthorized/i.test(error.stderr)) throw Error('请解锁手机，允许这台电脑进行 USB 调试后再试。')
    if (/more than one/i.test(error.stderr)) throw Error('请只连接一台用于陪读的安卓手机。')
    throw Error('USB 连接失败，请检查数据线、USB 调试授权和手机端口是否可用。')
  }
}

async function companionPort(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('电脑端口无效。')
  async function read(path) {
    try {
      const res = await fetch('http://127.0.0.1:' + port + path, { redirect: 'error', signal: AbortSignal.timeout(4000) })
      if (res.ok) return await res.json()
    } catch {}
    throw Error('请先在电脑上启动绘本搭子。')
  }
  const status = await read('/api/status')
  if (status.app !== 'storybook-studio' || status.isLocal !== true) throw Error('找不到本机绘本工作台。')
  const lan = await read('/api/lan')
  if (!lan.enabled) throw Error('请先在电脑端点击二维码，开启「手机 / Pad 局域网陪读」。')
  if (!Number.isInteger(lan.port) || lan.port < 1 || lan.port > 65535 || lan.port === port) {
    throw Error('陪读端口无效，请重新开启陪读。')
  }

  return lan.port
}

// 只转发需要配对的陪读端口。复用同一条映射，不覆盖手机上已有的其他调试服务。
function hasRoute(routes, socket) {
  const existing = routes.split(/\r?\n/).map(line => line.trim().split(/\s+/)).find(row => row.at(-2) === socket)
  if (existing && existing.at(-1) !== socket) throw Error('手机端口已被占用，未修改已有的 USB 转发。')
  return Boolean(existing)
}

export async function connectAndroid(port = defaultPort, adb = usb) {
  const target = await companionPort(port)
  const socket = 'tcp:' + target
  const existing = hasRoute(await adb('reverse', '--list'), socket)
  const url = 'http://127.0.0.1:' + target + '/'
  if (!existing) await adb('reverse', '--no-rebind', socket, socket)
  try {
    const chrome = await adb('shell', 'pm', 'list', 'packages', 'com.android.chrome')
    const result = await adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', url,
      ...(/^package:com\.android\.chrome$/m.test(chrome) ? ['com.android.chrome'] : []))
    if (!/^Status: ok\s*$/m.test(result)) throw Error('请解锁手机，并确认有可用的浏览器。')
  } catch (error) {
    if (!existing) await adb('reverse', '--remove', socket).catch(() => {})
    throw error
  }
  return url
}

const connected = url => '已连接安卓陪读 ' + url + '，如需配对，请在手机上输入电脑端显示的 6 位配对码。'

export async function watchAndroid(port = defaultPort, { adb = runAdb, checks = interval(3000), log = console.log } = {}) {
  const serial = await adb('-d', 'get-serialno')
  if (!serial || serial === 'unknown') throw Error('无法确认手机，请检查 USB 调试授权。')
  const phone = (...args) => adb('-s', serial, ...args)
  const url = await connectAndroid(port, phone)
  const target = Number(new URL(url).port || 80)
  const socket = 'tcp:' + target
  log(connected(url))
  log('请保留本窗口，USB 断开后可自动恢复。按 Ctrl+C 停止自动重连。')
  let waiting = false
  for await (const _ of checks) {
    const routes = await phone('reverse', '--list').catch(() => null)
    if (routes == null) {
      if (!waiting) log('USB 连接已断开，等待原手机重新接入…')
      waiting = true
      continue
    }
    if (!hasRoute(routes, socket)) {
      // 重连只恢复原端口，保留手机上未保存的笔记和阅读位置。
      if (await companionPort(port) !== target) throw Error('电脑陪读端口已变化，请重新运行连接工具。')
      await phone('reverse', '--no-rebind', socket, socket)
      waiting = true
    }
    if (waiting) log('USB 陪读已恢复。若有未保存的修改，请在原页面点「重试保存」。')
    waiting = false
  }
}

if (process.argv[1] && (await realpath(process.argv[1]).catch(() => null)) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.includes('--watch')) await watchAndroid()
    else console.log(connected(await connectAndroid()))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
