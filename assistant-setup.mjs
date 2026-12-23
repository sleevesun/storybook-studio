import { lstat, mkdtemp, open, readdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createInterface } from 'node:readline'
import { executable, removeToolTemp, safeEnv, ServiceError } from './catalog.mjs'
import { launch } from './local-cli.mjs'
import { doubao, installDoubao } from './doubao.mjs'
import { workBuddyBundleFor } from './runtimes.mjs'

// Windows 版豆包会在 TEMP 下另建一层目录。只检查本次登录目录及其直接子目录，
// 不跟随链接、目录联接或工具打印的路径。PNG 可能尚在写入，等下一轮再读取。
export async function loginImage(dir) {
  const root = await realpath(dir)
  const folders = [root]
  for (const folder of folders) {
    const files = await readdir(folder, { withFileTypes: true }).catch(() => [])
    for (const file of files) {
      const path = join(folder, file.name)
      if (folder === root && file.isDirectory() && folders.length < 33) {
        const actual = await realpath(path).catch(() => null)
        if (actual && dirname(actual) === root) folders.push(actual)
        continue
      }
      if (!file.isFile() || !/\.png$/i.test(file.name)) continue
      const info = await lstat(path).catch(() => null)
      if (!info?.isFile() || info.nlink !== 1 || info.size > 256 * 1024 || info.size < 45) continue
      if (await realpath(path).catch(() => null) !== path) continue
      const handle = await open(path, 'r').catch(() => null)
      if (!handle) continue
      try {
        const actual = await handle.stat()
        if (info.dev !== actual.dev || info.ino !== actual.ino || info.size !== actual.size || actual.nlink !== 1) continue
        const png = Buffer.alloc(info.size)
        if ((await handle.read(png)).bytesRead !== info.size) continue
        const side = png.readUInt32BE(16)
        if (png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
            png.toString('ascii', 12, 16) === 'IHDR' && side > 0 && side <= 2048 && side === png.readUInt32BE(20) &&
            png.subarray(-12).toString('hex') === '0000000049454e44ae426082')
          return 'data:image/png;base64,' + png.toString('base64')
      } finally { await handle.close() }
    }
  }
}

export async function loginDoubao(exe, signal, report) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-login-'))
  let proc
  try {
    const env = { ...safeEnv, TMPDIR: dir, TEMP: dir, TMP: dir }
    proc = launch(exe, ['login', '--qr=png'], dir, env, signal, 'doubao')
    proc.child.stdin.end()
    proc.child.stdout.resume()
    let code, previous
    proc.end.then(value => { code = value })
    while (code === undefined) {
      await wait(350, null, { signal })
      const qr = await loginImage(dir).catch(() => null)
      if (qr && qr !== previous) {
        previous = qr
        report({ qr })
      }
    }
    if (code !== 0) throw Error('login')
  } finally {
    if (proc) {
      proc.stop()
      await proc.end
    }
    await removeToolTemp(dir)
  }
}

// 仅使用独立 CodeBuddy 自己声明的微信授权。由工具打开授权页，服务不解析登录链接或账号凭据。
export async function loginBuddy(exe, signal) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-authorize-'))
  let proc
  try {
    proc = launch(exe, ['--acp', '--tools', '', '--setting-sources', 'project', '--strict-mcp-config'],
      dir, safeEnv, signal, 'buddy')
    const lines = createInterface({ input: proc.child.stdout })
    const send = (id, method, params) => proc.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    send(1, 'initialize', {
      protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'storybook-studio', version: '1.3.0' },
    })
    let requested = false
    for await (const line of lines) {
      signal.throwIfAborted()
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      if (msg?.jsonrpc !== '2.0' || msg.method || !msg.id) continue
      if (msg.error) break
      if (!requested && msg.id === 1) {
        const methods = msg.result?.authMethods
        if (!Array.isArray(methods) || !methods.some(m => m.id === 'internal' && /WeChat|微信/i.test(m.name))) break
        requested = true
        send(2, 'authenticate', { methodId: 'internal' })
      } else if (requested && msg.id === 2 && Object.hasOwn(msg, 'result')) return
    }
    throw Error('authorize')
  } finally {
    if (proc) {
      proc.child.stdin.end()
      proc.stop()
      await proc.end
    }
    await removeToolTemp(dir)
  }
}

export async function setupAssistant(provider, action, cancel, report) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(action === 'login' ? 120000 : 600000)])
  if (provider === 'buddy' && action === 'login') {
    const exe = await executable('buddy')
    if (!exe || workBuddyBundleFor(exe)) throw new ServiceError('没有找到独立的 CodeBuddy，请重新查找助手。')
    try {
      return await loginBuddy(exe, signal)
    } catch {
      throw new ServiceError('CodeBuddy 未完成微信授权。请检查网络、更新 CodeBuddy，或在高级设置中查看登录方法。')
    }
  }
  if (provider !== 'doubao') throw new ServiceError('不支持此操作。')
  const exe = await executable(provider)
  if (action === 'install') {
    if (exe) return
    if (!doubao.release) throw new ServiceError('这台电脑暂不支持安装豆包工作组件，请选择其他助手。')
    try {
      await installDoubao(signal, report)
    } catch {
      throw new ServiceError('没有装好豆包工作组件。请检查网络和磁盘空间，稍后重新安装。')
    }
  } else if (action === 'login') {
    if (!exe) throw new ServiceError('没有找到豆包工作组件，请重新查找。')
    try {
      await loginDoubao(exe, signal, report)
    } catch {
      throw new ServiceError('没有完成登录。请重新获取二维码，或更新豆包工作组件后再试。')
    }
  } else throw new ServiceError('不支持此操作。')
}
