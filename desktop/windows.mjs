import { openExternal, parseOptions, startLocal } from './launch.mjs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

async function openWindow(url) {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
  const browsers = roots.filter(Boolean).map(dir => join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  for (const exe of [...browsers, 'msedge.exe', 'explorer.exe']) {
    try {
      const args = exe === 'explorer.exe' ? [url] : ['--app=' + url]
      await openExternal(exe, args)
      return
    } catch {}
  }
  console.warn('未能自动打开浏览器，请在浏览器中访问上方地址。')
}

async function main() {
  const values = await parseOptions({ tray: { type: 'boolean' } })
  const reopening = values.tray && !!process.env.STUDIO_UPDATE_RETURN
  const { server, url, show } = await startLocal(values)
  if (values.tray) {
    // 托盘只控制自己启动的服务。再次双击应用仅打开窗口，不接管已运行的实例。
    if (server) {
      const control = createInterface({ input: process.stdin })
      control.on('line', line => { if (show && line === 'open') openWindow(url) })
      control.once('close', () => server.shutdown())
    }
    console.log(server ? 'ready' : 'reused')
  }
  // 原窗口会自行重载并领取更新提示。若安装时已关掉窗口，托盘再打开一次。
  if (show && reopening && server) {
    const timer = setTimeout(() => {
      if (server.hasUpdateResult()) openWindow(url)
    }, 12000)
    server.once('close', () => clearTimeout(timer))
  } else if (show) await openWindow(url)
}

main().catch(e => {
  console.error('绘本搭子启动失败：' + e.message)
  process.exitCode = 1
})
