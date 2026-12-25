import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { buildCli } from '../website/cli.mjs'

test('命令行安装只需要官网索引和带完整性校验的安装包，启动器可复用已有工作台', async t => {
  const dir = await mkdtemp(join(tmpdir(), '绘本搭子 npm-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const { registry, command } = await buildCli(dir, pkg)
  const index = JSON.parse(await readFile(join(dir, command), 'utf8'))
  const { dist } = index.versions[index['dist-tags'].latest]
  const tarball = new URL(dist.tarball)
  assert.equal(tarball.origin, registry)
  const bytes = await readFile(join(dir, tarball.pathname))
  const host = createServer((req, res) => {
    if (req.url === '/' + command) return res.end(JSON.stringify(index))
    if (req.url === tarball.pathname) return res.end(bytes)
    if (req.url === '/api/status') return res.end(JSON.stringify({ app: 'storybook-studio', isLocal: true }))
    res.writeHead(404).end()
  })
  await once(host.listen(0, '127.0.0.1'), 'listening')
  t.after(() => host.close())
  const port = host.address().port
  const origin = 'http://127.0.0.1:' + port
  dist.tarball = origin + tarball.pathname
  const opts = {
    cwd: dir, windowsHide: true, timeout: 30000,
    env: { ...process.env, STUDIO_CONFIG_DIR: dir, STUDIO_SHELF_DIR: join(dir, '书库'), STUDIO_LAN: '0',
      npm_config_cache: join(dir, 'cache'), npm_config_fetch_retries: '0', npm_config_update_notifier: 'false' },
  }
  const exec = promisify(execFile)
  const win = process.platform === 'win32'
  const run = (name, ...args) => win
    ? exec('cmd.exe', ['/d', '/c', name + '.cmd', ...args], opts)
    : exec(name, args, opts)
  const source = ['--registry=' + origin, command + '@latest']
  assert.equal((await run('npx', '-y', ...source, '--version')).stdout.trim(), pkg.version)
  // 把全局安装目标限制在临时目录，验证终端实际使用的入口文件。
  await run('npm', 'install', '-g', '--prefix=installed', ...source)
  const bin = win ? join('installed', command) : join('installed', 'bin', command)
  assert.match((await run(bin, '--no-browser', '--port', String(port))).stdout, /已在运行/)
  await assert.rejects(run(bin, '--port', '65536'), e => e.code === 1 && e.stderr.includes('65535'))
})
