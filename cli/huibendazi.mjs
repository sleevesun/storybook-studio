#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { openExternal, parseOptions, startLocal } from '../desktop/launch.mjs'

async function main() {
  const values = await parseOptions({
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
  })
  if (values.version) {
    const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
    console.log(version)
    return
  }
  if (values.help) {
    console.log([
      '绘本搭子 · 在本机启动备课台，按 Ctrl+C 停止。',
      '',
      '用法：huibendazi [选项]',
      '  --port <端口>   指定本机端口，默认 47631',
      '  --no-browser    仅显示访问地址，不打开浏览器',
      '  --lan           开启同一 Wi-Fi 下的手机陪读',
      '  -v, --version   查看版本',
      '  -h, --help      显示帮助',
    ].join('\n'))
    return
  }
  const { url, show } = await startLocal(values)
  if (!show) return
  const opener = {
    darwin: '/usr/bin/open',
    win32: join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'),
  }[process.platform] || 'xdg-open'
  try {
    await openExternal(opener, [url])
  } catch {
    console.warn('未能自动打开浏览器，请在浏览器中访问上方地址。')
  }
}

main().catch(e => {
  console.error('绘本搭子启动失败：' + e.message)
  process.exitCode = 1
})
