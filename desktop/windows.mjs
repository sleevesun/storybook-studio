import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

async function openWindow(url) {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
  const browsers = roots.filter(Boolean).map(dir => join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  for (const exe of [...browsers, 'msedge.exe', 'explorer.exe']) {
    try {
      const args = exe === 'explorer.exe' ? [url] : ['--app=' + url]
      const child = spawn(exe, args, { detached: true, stdio: 'ignore' })
      await once(child, 'spawn')
      child.unref()
      return
    } catch {}
  }
  console.warn('未能自动打开浏览器，请在浏览器中访问上方地址。')
}

async function alreadyRunning(url) {
  try {
    const res = await fetch(url + 'api/status', { redirect: 'error', signal: AbortSignal.timeout(2000) })
    const status = res.ok && await res.json()
    return status.app === 'storybook-studio' && status.isLocal === true
  } catch {
    return false
  }
}

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 22) {
    throw Error('请安装 Node.js 22 或更新版本：https://nodejs.org/')
  }
  const { parseArgs } = await import('node:util')
  const { values } = parseArgs({ options: {
    port: { type: 'string' }, lan: { type: 'boolean' }, 'no-browser': { type: 'boolean' }, tray: { type: 'boolean' },
  } })
  const port = Number(values.port ?? process.env.PORT ?? 47631)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('端口必须是 1 到 65535 之间的整数。')
  const url = 'http://127.0.0.1:' + port + '/'
  const { startStudio } = await import('../server.mjs')
  let server
  try {
    server = await startStudio({ port, lan: values.lan })
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e
    if (!(await alreadyRunning(url))) throw Error('端口 ' + port + ' 已被占用，请换一个端口启动。')
  }
  const show = !values['no-browser'] && process.env.STUDIO_NO_BROWSER !== '1'
  if (values.tray) {
    // 托盘只控制自己启动的服务。再次双击应用仅打开窗口，不接管已运行的实例。
    if (server) {
      const control = createInterface({ input: process.stdin })
      control.on('line', line => { if (show && line === 'open') openWindow(url) })
      control.once('close', () => server.shutdown())
    }
    console.log(server ? 'ready' : 'reused')
  } else if (server) {
    console.log('绘本搭子已启动：' + url)
    console.log('请保留此窗口，按 Ctrl+C 停止服务。')
  } else console.log('绘本搭子已在运行：' + url)
  if (show) await openWindow(url)
}

main().catch(e => {
  console.error('绘本搭子启动失败：' + e.message)
  process.exitCode = 1
})
