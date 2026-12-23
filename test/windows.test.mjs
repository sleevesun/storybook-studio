import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const windows = { skip: process.platform !== 'win32' }

test('托盘管理的工作台可重复打开，退出时只关闭自己启动的服务和陪读端口', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-免安装 测试-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const host = createServer()
  await once(host.listen(0, '127.0.0.1'), 'listening')
  const port = host.address().port
  await new Promise(done => host.close(done))
  const url = 'http://127.0.0.1:' + port
  const launcher = fileURLToPath(new URL('../desktop/windows.mjs', import.meta.url))
  const options = {
    cwd: dir, windowsHide: true, timeout: 15000,
    env: { ...process.env, PORT: String(port), LAN_PORT: '0', STUDIO_LAN: '1', STUDIO_NO_BROWSER: '1',
      STUDIO_SHELF_DIR: join(dir, '书库'), STUDIO_CONFIG_DIR: dir, STUDIO_CHOICE: '', STUDIO_LEGACY_CHOICE: '' },
  }
  const child = spawn(process.execPath, [launcher, '--tray'], options)
  const closed = once(child, 'close')
  try {
    assert.equal(String((await once(child.stdout, 'data'))[0]).trim(), 'ready')
    const get = path => fetch(url + '/api/' + path).then(r => r.json())
    assert.equal((await get('status')).provider, '')
    const lan = await get('lan')
    assert.ok(lan.enabled && lan.port && lan.port !== port)
    const second = await promisify(execFile)(process.execPath, [launcher, '--tray'], options)
    assert.equal(second.stdout.trim(), 'reused')
    assert.equal((await get('lan')).port, lan.port)
    assert.equal((await get('status')).isLocal, true)
    child.stdin.end()
    assert.equal((await closed)[0], 0)
    await assert.rejects(fetch(url + '/api/status'))
    await assert.rejects(fetch('http://127.0.0.1:' + lan.port + '/'))
  } finally {
    child.stdin.end()
    await closed
  }
})

test('Windows 启动器只复用本机绘本服务，端口无效或被其他程序占用时及时退出', windows, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-launch-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let status = { app: 'storybook-studio', isLocal: true }
  const host = createServer((req, res) => {
    res.writeHead(req.url === '/api/status' ? 200 : 404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(status))
  })
  await once(host.listen(0, '127.0.0.1'), 'listening')
  t.after(() => host.close())
  const launch = (port = host.address().port) => promisify(execFile)(
    process.env.ComSpec, ['/d', '/s', '/c', '"启动绘本搭子.bat"'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, PORT: String(port), STUDIO_NO_BROWSER: '1', STUDIO_CONFIG_DIR: dir, STUDIO_LAN: '0' },
      windowsHide: true, windowsVerbatimArguments: true, timeout: 8000,
    })
  const result = await launch()
  assert.match(result.stdout, /已在运行/)
  assert.equal(result.stderr, '')
  status = { description: 'storybook-studio' }
  await assert.rejects(launch(), e => e.code === 1 && e.stderr.includes('已被占用'))
  await assert.rejects(launch(65536), e => e.code === 1 && e.stderr.includes('65535'))
})

test('Windows 批处理工具在含空格的路径中能查模型、检测并传递图片、空参数和 JSON', windows, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-cli-'))
  const bin = join(dir, '本机工具 & 测试 (CLI)')
  const temp = join(dir, '书页 临时目录 %PATH%')
  await mkdir(bin)
  await mkdir(temp)
  const env = {
    PATH: bin + ';' + dirname(process.execPath),
    TEMP: temp, TMP: temp, CLAUDE_CONFIG_DIR: dir, STORYBOOK_CODEX: join(bin, 'codex.cmd'),
  }
  const original = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  t.after(async () => {
    for (const [key, value] of Object.entries(original)) {
      if (value == null) delete process.env[key]
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true })
  })
  Object.assign(process.env, env)
  const wrapper = '@echo off\r\n"' + process.execPath + '" "%~dp0fixture.cjs" %*\r\n'
  await writeFile(env.STORYBOOK_CODEX, wrapper)
  await writeFile(join(bin, 'claude.bat'), wrapper)
  await writeFile(join(bin, 'fixture.cjs'), `
    const fs = require('node:fs')
    const args = process.argv.slice(2)
    const after = key => args[args.indexOf(key) + 1]
    const emit = result => console.log(JSON.stringify(result))
    if (args[0] === '--version' || args[0] === 'login') console.log('OK')
    else if (args[0] === 'debug') emit({ models: [{ slug: 'demo', input_modalities: ['image'] }] })
    else if (args[0] === 'exec') {
      fs.writeFileSync(after('--output-last-message'), JSON.stringify({
        image: fs.readFileSync(after('--image'), 'utf8'), prompt: fs.readFileSync(0, 'utf8'),
        search: after('-c'),
      }))
    } else {
      const hooks = JSON.parse(after('--settings')).disableAllHooks
      if (args.includes('auth')) emit({ loggedIn: hooks })
      else emit({ type: 'result', structured_output: { hooks, tools: after('--tools') } })
    }
  `)
  // 工具列表按进程启动环境初始化，先设置临时 PATH，避免调用用户的 CLI。
  const { candidates, executable } = await import('../catalog.mjs')
  const { checkTool, checkAccount } = await import('../readiness.mjs')
  const { localModel } = await import('../local-cli.mjs')
  const signal = AbortSignal.timeout(15000)
  const req = { images: [Buffer.from('page')], schema: {}, prompt: '只读取测试页', signal }
  for (const provider of ['codex', 'claude']) {
    assert.equal(dirname(await executable(provider)), bin)
    const model = { provider, model: 'demo' }
    await checkTool(model, signal)
    await checkAccount(model, signal)
    const info = await candidates(provider)
    assert.equal(info.loggedIn, true)
    if (provider === 'codex') assert.deepEqual(info.models, ['demo'])
    const result = await localModel(req, model)
    assert.deepEqual(result, provider === 'codex'
      ? { image: 'page', prompt: req.prompt, search: 'web_search="disabled"' }
      : { hooks: true, tools: '' })
  }
  assert.deepEqual(await readdir(temp), [])
})
