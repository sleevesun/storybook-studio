import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setInterval as interval } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const exe = process.platform === 'win32' ? 'adb.exe' : 'adb'
const sdk = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
  process.platform === 'darwin' && join(homedir(), 'Library', 'Android', 'sdk'),
  fileURLToPath(new URL('../dist/', import.meta.url))]
// 访达启动的应用通常没有 Homebrew 的 PATH。
const binaries = sdk.filter(Boolean).map(dir => join(dir, 'platform-tools', exe))
if (process.platform === 'darwin') binaries.push('/opt/homebrew/bin/adb', '/usr/local/bin/adb')
const binary = binaries.find(existsSync) || exe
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
    if (/no (?:devices|emulators)|device not found/i.test(error.stderr)) throw Error('未找到安卓手机，请连接数据线并开启 USB 调试。')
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
    if (process.platform === 'darwin' && !process.env.PORT) {
      throw Error('使用 Mac 应用时，请在「书库与陪读」里点击「连接安卓手机」。命令行模式请先启动绘本搭子。')
    }
    throw Error('请先在电脑上启动绘本搭子。')
  }
  const status = await read('/api/status')
  if (status.app !== 'storybook-studio' || status.isLocal !== true) throw Error('找不到本机绘本工作台。')
  const lan = await read('/api/lan')
  if (!lan.enabled) throw Error('请先在电脑端点击二维码图标，选择「开启手机陪读」。')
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
  return (await openPage(await companionPort(port), adb)).url
}

async function openPage(target, adb) {
  const socket = 'tcp:' + target
  const existing = hasRoute(await adb('reverse', '--list'), socket)
  const url = 'http://127.0.0.1:' + target + '/'
  if (!existing) await adb('reverse', '--no-rebind', socket, socket)
  try {
    const chrome = await adb('shell', 'pm', 'list', 'packages', '-e', 'com.android.chrome')
    const result = await adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', url,
      ...(/^package:com\.android\.chrome$/m.test(chrome) ? ['com.android.chrome'] : [])).catch(async error => {
      // 锁屏时浏览器可能启动超时。只在启动失败后核实，不影响正常连接和断线恢复。
      const lock = await adb('shell', 'dumpsys window policy | grep -F showingAndNotOccluded=').catch(() => '')
      if (lock.trim() === 'showingAndNotOccluded=true') throw Error('手机已锁屏，请解锁后再试。')
      throw error
    })
    if (!/^Status: ok\s*$/m.test(result)) throw Error('请解锁手机，并确认有可用的浏览器。')
  } catch (error) {
    if (!existing) await adb('reverse', '--remove', socket).catch(() => {})
    throw error
  }
  return { url, socket, owned: !existing }
}

const connected = url => '已连接安卓陪读 ' + url + '，如需配对，请在手机上输入电脑端显示的 6 位配对码。'

// 桌面端直接传入新建的陪读端口，命令行仍从工作台查找已开启的局域网端口。
export async function openAndroidSession(target, { adb = runAdb, checks, log = () => {}, verify } = {}) {
  const serial = await adb('-d', 'get-serialno')
  if (!serial || serial === 'unknown') throw Error('无法确认手机，请检查 USB 调试授权。')
  const phone = (...args) => adb('-s', serial, ...args)
  const route = await openPage(target, phone)
  const { socket } = route
  const controller = new AbortController()
  const { signal } = controller
  let waiting = false
  async function monitor() {
    for await (const _ of checks || interval(3000, null, { signal })) {
      const routes = await phone('reverse', '--list').catch(() => null)
      if (signal.aborted) break
      if (routes == null) {
        if (!waiting) log('USB 连接已断开，等待原手机重新接入…')
        waiting = true
        continue
      }
      if (!hasRoute(routes, socket)) {
        // 重连只恢复原端口，保留手机上未保存的笔记和阅读位置。
        await verify?.()
        if (signal.aborted) break
        await phone('reverse', '--no-rebind', socket, socket)
        route.owned = true
        waiting = true
      }
      if (waiting) log('USB 陪读已恢复。若有未保存的修改，请在原页面点「重试保存」。')
      waiting = false
    }
  }
  const done = monitor().catch(error => {
    if (!signal.aborted) throw error
  }).finally(async () => {
    if (!route.owned) return
    try {
      if (hasRoute(await phone('reverse', '--list'), socket)) await phone('reverse', '--remove', socket)
    } catch {
      // 拔线时转发已消失，端口若已被其他工具接管也不应移除。
    }
  })
  return {
    url: route.url, done,
    get waiting() { return waiting },
    close() { controller.abort(); return done },
  }
}

export async function watchAndroid(port = defaultPort, { adb, checks, log = console.log } = {}) {
  const target = await companionPort(port)
  const session = await openAndroidSession(target, { adb, checks, log, verify: async () => {
    if (await companionPort(port) !== target) throw Error('电脑陪读端口已变化，请重新运行连接工具。')
  } })
  log(connected(session.url))
  log('请保留本窗口，USB 断开后可自动恢复。按 Ctrl+C 停止自动重连。')
  return session.done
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
