import app from './package.json' with { type: 'json' }
import { lstat, mkdtemp, open, readdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createInterface } from 'node:readline'
import { executable, removeToolTemp, safeEnv, ServiceError } from './catalog.mjs'
import { launch } from './local-cli.mjs'
import { packages, installPackage } from './assistant-packages.mjs'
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
      clientInfo: { name: 'storybook-studio', version: app.version },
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

// 登录链接交给各自的 CLI 打开，页面和日志均不接收链接、账号或授权码。
export async function loginInBrowser(id, exe, signal) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-sign-in-'))
  try {
    for (const args of [['login'], ['login', id === 'agy' ? '--status' : 'status']]) {
      const proc = launch(exe, args, dir, safeEnv, signal, id)
      proc.child.stdin.end()
      proc.child.stdout.resume()
      if (await proc.end !== 0) throw Error('login')
    }
  } finally {
    await removeToolTemp(dir)
  }
}

const names = { codex: 'Codex', agy: 'Antigravity', buddy: 'CodeBuddy', doubao: '豆包工作', 'opencode-free': '免费试用组件' }
export const canSetup = (provider, action) => typeof provider === 'string' && Object.hasOwn(names, provider) &&
  (action === 'install' || (action === 'login' && provider !== 'opencode-free'))

export async function setupAssistant(provider, action, cancel, report) {
  if (!canSetup(provider, action)) throw new ServiceError('不支持此操作。')
  // CodeBuddy 自己等待微信确认约五分钟，留出启动和接收回执的时间。
  const loginTimeout = provider === 'buddy' ? 330_000 : 180_000
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(action === 'login' ? loginTimeout : 900_000)])
  const name = names[provider]
  const exe = await executable(provider)
  const standalone = exe && !workBuddyBundleFor(exe)
  if (action === 'install') {
    if (standalone) return
    if (!packages[provider].release) throw new ServiceError('这台电脑暂不支持直接安装 ' + name + '，请查看手动安装方法。')
    try {
      await installPackage(provider, signal, report)
    } catch (e) {
      if (provider === 'opencode-free') {
        if (['checksum', 'size', 'archive', 'entry'].includes(e.message))
          throw new ServiceError('免费试用组件校验未通过，已停止安装。请重新下载。')
        if (e.code === 'ENOSPC') throw new ServiceError('磁盘空间不足，请腾出空间后再下载免费试用组件。')
        if (['EBUSY', 'EPERM', 'EACCES'].includes(e.code))
          throw new ServiceError('暂时无法写入免费试用组件，请稍后重试或检查文件夹权限。')
        throw new ServiceError('免费试用组件下载或安装未完成。请检查网络和剩余空间，再点下载。')
      }
      if (['checksum', 'size', 'archive', 'entry', 'manifest'].includes(e.message))
        throw new ServiceError(name + ' 安装包校验未通过，已停止安装。请重试或查看官方安装指南。')
      if (e.code === 'ENOSPC') throw new ServiceError('磁盘空间不足，未能安装 ' + name + '。')
      throw new ServiceError('未能安装 ' + name + '。请检查网络和磁盘空间，或查看手动安装方法。')
    }
    if (!await executable(provider)) throw new ServiceError('未能启动 ' + name + '，请重新查找或查看安装指南。')
    return
  }
  if (!standalone) throw new ServiceError('没有找到独立的 ' + name + ' 备课组件，请重新查找助手。')
  try {
    if (provider === 'buddy') await loginBuddy(exe, signal)
    else if (provider === 'doubao') await loginDoubao(exe, signal, report)
    else await loginInBrowser(provider, exe, signal)
  } catch {
    if (provider === 'buddy') throw new ServiceError('没有收到微信确认。请再点「微信登录」，在新打开的腾讯页面完成授权。')
    if (provider === 'doubao') throw new ServiceError('没有完成登录。请重新获取二维码，或更新豆包工作组件后再试。')
    throw new ServiceError(name + ' 未完成授权。请检查浏览器和网络，或查看手动登录方法。')
  }
}
