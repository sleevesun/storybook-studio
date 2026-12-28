import { spawn } from 'node:child_process'
import { once } from 'node:events'

async function alreadyRunning(url) {
  try {
    const res = await fetch(url + 'api/status', { redirect: 'error', signal: AbortSignal.timeout(2000) })
    const status = res.ok && await res.json()
    return status.app === 'storybook-studio' && status.isLocal === true
  } catch {
    return false
  }
}

export async function parseOptions(extra) {
  if (Number(process.versions.node.split('.')[0]) < 22) {
    throw Error('请安装 Node.js 22 或更新版本：https://nodejs.org/')
  }
  const { parseArgs } = await import('node:util')
  const { values } = parseArgs({ options: {
    port: { type: 'string' }, lan: { type: 'boolean' }, 'no-browser': { type: 'boolean' }, ...extra,
  } })
  return values
}

export async function startLocal(values) {
  const port = Number(values.port ?? process.env.PORT ?? 47631)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('端口必须是 1 到 65535 之间的整数。')
  const url = 'http://127.0.0.1:' + port + '/'
  const { startStudio } = await import('../server.mjs')
  let server
  try {
    server = await startStudio({ port, lan: values.lan, tray: values.tray === true && process.platform === 'win32' })
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e
    if (!(await alreadyRunning(url))) throw Error('端口 ' + port + ' 已被占用，请用 --port 指定其他端口。')
  }
  const show = !values['no-browser'] && process.env.STUDIO_NO_BROWSER !== '1'
  if (!values.tray) {
    if (server) {
      console.log('绘本搭子已启动：' + url)
      console.log('请保留此窗口，按 Ctrl+C 停止服务。')
    } else console.log('绘本搭子已在运行：' + url)
  }
  return { server, url, show }
}

export async function openExternal(exe, args) {
  const child = spawn(exe, args, { detached: true, stdio: 'ignore' })
  await once(child, 'spawn')
  child.unref()
}
