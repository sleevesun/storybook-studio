import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buddyBundle, macApps } from '../runtimes.mjs'
import { checkPackageEntries, packagePaths, downloadPackage } from '../assistant-packages.mjs'
import { listDoubaoModels } from '../catalog.mjs'
import { checkDoubaoImages } from '../local-cli.mjs'
import { serviceFailure } from '../model-errors.mjs'
import { canSetup, loginBuddy, loginDoubao, loginImage, loginInBrowser } from '../assistant-setup.mjs'

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-助手 测试-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

test('豆包先检查能否直接传图，不创建会话、发送文件或向不支持传图的组件请求登录', async t => {
  const dir = await scratch(t)
  for (const image of [undefined, false, true]) {
    const log = join(dir, 'methods-' + image)
    const exe = await helper(dir, 'doubao' + image, [
      'if(process.argv.slice(2).join(" ")!=="acp serve --permission-mode plan") process.exit(1)',
      'require("node:readline").createInterface({input:process.stdin}).on("line", line=>{',
      ' const {id,method,params}=JSON.parse(line)',
      ' require("node:fs").appendFileSync(' + JSON.stringify(log) + ', method + "\\n")',
      ' if(params.clientCapabilities.terminal || Object.values(params.clientCapabilities.fs).some(Boolean)) process.exit(2)',
      ' console.log(JSON.stringify({jsonrpc:"2.0",id,result:{agentCapabilities:{promptCapabilities:' + JSON.stringify({ image }) + '}}}))',
      '})',
    ].join('\n'))
    const reads = []
    const info = await listDoubaoModels(async (...args) => {
      reads.push(args.join(' '))
      return 'login_required'
    }, () => checkDoubaoImages(exe, dir))
    assert.equal(await readFile(log, 'utf8'), 'initialize\n')
    assert.deepEqual(reads, image ? ['auth status --verify'] : [])
    assert.equal(info.status, image ? 'login_required' : 'no_image')
    assert.equal(info.loggedIn, image ? false : null)
    assert.deepEqual(info.models, [])
  }
})

test('另一份豆包组件正在使用不同配置时不引导重复扫码、不强制停止已有任务', async t => {
  const dir = await scratch(t)
  const exe = await helper(dir, 'conflict', 'console.error("服务配置不一致。private-only"); process.exitCode = 7')
  const read = () => assert.fail('不应继续查询账号和模型')
  const result = await listDoubaoModels(read, () => checkDoubaoImages(exe, dir))
  assert.equal(result.status, 'component_conflict')
  assert.equal(result.loggedIn, null)
  assert.doesNotMatch(result.message, /private-only|扫码|停止/)
  const unknown = await listDoubaoModels(read, () => { throw Error('private-only') })
  assert.equal(unknown.status, 'image_check_failed')
  assert.doesNotMatch(unknown.message, /private-only/)
})

test('豆包只核验已有授权，未登录和网络失败分开提示，不自动发起扫码', async () => {
  for (const [reason, status] of [['login_required: 未登录', 'login_required'],
    ['auth_unavailable: 无法访问用于保存设备身份的安全存储，尝试 doubao login', 'storage_error'],
    ['网络连接失败，无法验证登录状态', 'network_error']]) {
    const calls = []
    const result = await listDoubaoModels(async (...args) => {
      calls.push(args.join(' '))
      throw Error(reason)
    })
    assert.deepEqual(calls, ['auth status --verify'])
    assert.equal(result.status, status)
    assert.equal(result.loggedIn, status === 'login_required' ? false : null)
    assert.deepEqual(result.models, [])
  }
})

test('豆包明确返回未授权时不再查询模型，已登录但读取失败时不要求重复扫码', async () => {
  for (const response of ['{"loggedIn":false}', '{"authenticated":false}', '登录已失效', 'token expired']) {
    const calls = []
    const info = await listDoubaoModels(async (...args) => {
      calls.push(args)
      return response
    })
    assert.equal(info.status, 'login_required')
    assert.equal(info.loggedIn, false)
    assert.equal(calls.length, 1)
  }
  const offline = await listDoubaoModels(async arg => {
    if (arg === 'auth') return '已登录'
    throw Error('ETIMEDOUT')
  })
  assert.equal(offline.loggedIn, true)
  assert.equal(offline.status, 'network_error')
  const unsupported = await listDoubaoModels(async arg => {
    if (arg === 'auth') return '已登录'
    throw Error('unknown command: model')
  })
  assert.equal(unsupported.status, 'unsupported')
  assert.equal(unsupported.loggedIn, true)
  const slow = await listDoubaoModels(async arg => {
    if (arg === 'auth') return '已登录'
    throw Error('timeout')
  })
  assert.equal(slow.loggedIn, true)
  assert.equal(slow.status, 'timeout')
})

test('豆包额度提示只提取恢复时间，不能显示账号和链接或让用户反复授权', async () => {
  const notice = '近 7 天免费额度已用完，预计 **12月31日 07:23** 恢复。private-only https://invalid.example'
  const failure = serviceFailure('doubao', notice)
  assert.equal(failure.stage, 'account')
  assert.match(failure.message, /12 月 31 日 07:23 恢复/)
  assert.doesNotMatch(failure.message, /private-only|http|登录|扫码/)
  const info = await listDoubaoModels(async arg => arg === 'auth' ? '已登录' :
    JSON.stringify({ is_error: true, result: notice }))
  assert.equal(info.status, 'quota_exhausted')
  assert.equal(info.message, failure.message)
  assert.equal(info.loggedIn, true)
  assert.doesNotMatch(serviceFailure('doubao', '额度已用完，预计13月99日 32:77 恢复').message, /13月|32:77/)
})

test('豆包授权后列出账号模型，保留展示名和实际型号，过滤无效项且不转发账号资料', async () => {
  const calls = []
  const info = await listDoubaoModels(async (...args) => {
    calls.push(args.join(' '))
    if (args[0] === 'auth') return '已登录 private-account'
    return JSON.stringify({ data: { models: [
      { model_id: 'd-vl', model_name: '绘本阅读', account: 'private-account' },
      { modelId: 'd-text', displayName: '豆包通用' }, 'd-vl', 'auto', 'bad id', null,
    ] } })
  })
  assert.deepEqual(calls, ['auth status --verify', 'model list --json'])
  assert.equal(info.loggedIn, true)
  assert.deepEqual(info.models, ['d-vl', 'd-text'])
  assert.deepEqual(info.modelLabels, { 'd-vl': '绘本阅读', 'd-text': '豆包通用' })
  assert.ok(!JSON.stringify(info).includes('private-account'))
  const late = await listDoubaoModels(async arg => arg === 'auth' ? '已登录' :
    '{"error":{"code":"login_required"},"models":["stale"]}')
  assert.equal(late.status, 'login_required')
  assert.deepEqual(late.models, [])
  const old = await listDoubaoModels(async arg => {
    if (arg === 'auth') throw Error('unknown option --verify')
    return '{"result":{"models":[{"id":"only"}]}}'
  })
  assert.deepEqual(old.models, ['only'])
  const empty = await listDoubaoModels(async arg => arg === 'auth' ? '已登录' : '{"models":[]}')
  assert.equal(empty.loggedIn, true)
  assert.equal(empty.status, 'unknown')
})

test('Mac 能查找个人和共享应用，内置工具路径与桌面应用区分开', () => {
  const apps = macApps('/Users/家 长', 'WorkBuddy AI', 'WorkBuddy AI', 'WorkBuddyAI')
  assert.equal(apps.length, 4)
  assert.equal(apps[0].path, '/Applications/WorkBuddy AI.app')
  const bundle = buddyBundle(apps[2], 'darwin')
  const root = '/Users/家 长/Applications/WorkBuddy AI.app/Contents/Resources/app.asar.unpacked/cli'
  assert.equal(bundle.entry, root + '/bin/codebuddy')
  assert.equal(bundle.module, root + '/dist/codebuddy-lite-wb.mjs')
  assert.equal(macApps('/Users/parent', '豆包工作', 'DoubaoWork')[1].path, '/Users/parent/Applications/DoubaoWork.app')
  const mac = packagePaths('doubao', 'darwin', 'arm64', '/Users/测试')
  assert.equal(mac.native, '/Users/测试/Library/Application Support/doubao_cli/app/current/doubao')
  assert.ok(mac.managed.endsWith('darwin-arm64/doubao'))
  const win = packagePaths('doubao', 'win32', 'x64', 'C:\\demo', 'D:\\Local')
  assert.equal(win.native, 'D:\\Local\\doubao_cli\\app\\current\\doubao.exe')
  assert.ok(win.managed.endsWith('win-x64\\doubao.exe'))
  for (const [os, arch] of [['win32', 'arm64'], ['darwin', 'x64'], ['linux', 'arm64']])
    assert.equal(packagePaths('doubao', os, arch, '/home').release, undefined)
})

test('组件下载只接受完整且校验通过的内容，取消、中断、越界文件不进入安装', async t => {
  const dir = await scratch(t)
  const content = Buffer.from('示例安装包')
  const release = { size: content.length, sha256: createHash('sha256').update(content).digest('hex') }
  const progress = []
  const download = (name, bytes, signal = AbortSignal.timeout(3000)) =>
    downloadPackage(new Response(bytes), join(dir, name), release, signal, p => progress.push(p.percent))
  await download('ok', content)
  assert.deepEqual(await readFile(join(dir, 'ok')), content)
  assert.equal(progress.at(-1), 100)
  await assert.rejects(download('small', content.subarray(1)), /checksum/)
  await assert.rejects(download('wrong', Buffer.alloc(content.length)), /checksum/)
  await assert.rejects(download('large', Buffer.alloc(content.length + 1)), /size/)
  await assert.rejects(download('abort', content, AbortSignal.abort()), { name: 'AbortError' })
  checkPackageEntries('demo/\ndemo/manifest.json\ndemo/folder/tool', 'demo')
  for (const name of ['demo/../other', 'demo-2/file', '/demo/file', 'demo/b\\other', 'demo/a:extra', 'other'])
    assert.throws(() => checkPackageEntries(name, 'demo'))
})

async function helper(dir, name, text) {
  const file = join(dir, name)
  if (process.platform === 'win32') {
    await writeFile(file + '.cjs', text)
    await writeFile(file + '.cmd', '@echo off\r\n"' + process.execPath + '" "%~dp0' + name + '.cjs" %*\r\n')
    return file + '.cmd'
  }
  await writeFile(file, '#!/usr/bin/env node\n' + text, { mode: 0o700 })
  return file
}

test('豆包 Windows 组件在登录目录下一层写图，只读取本次目录且拒绝跳转到外部', async t => {
  const dir = await scratch(t)
  const session = join(dir, 'this-login')
  const nested = join(session, 'generated')
  const previous = join(dir, 'earlier-login')
  const deep = join(nested, 'extra')
  const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  await mkdir(deep, { recursive: true })
  await mkdir(previous)
  await writeFile(join(previous, 'scan.png'), Buffer.from(pixel, 'base64'))
  await writeFile(join(deep, 'hidden.png'), Buffer.from(pixel, 'base64'))
  await symlink(previous, join(session, 'outside'), process.platform === 'win32' ? 'junction' : 'dir')
  await writeFile(join(nested, 'incomplete.png'), 'not ready')
  assert.equal(await loginImage(session), undefined)
  await writeFile(join(nested, 'scan.PNG'), Buffer.from(pixel, 'base64'))
  assert.equal(await loginImage(session), 'data:image/png;base64,' + pixel)
})

test('扫码只传回本次隔离目录生成的二维码，不信任登录进程输出的路径', async t => {
  const dir = await scratch(t)
  const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  const path = join(dir, 'session.txt')
  const fixture = await helper(dir, 'mocklogin', [
    'const fs = require("node:fs"), os = require("node:os")',
    'if (process.argv.slice(2).join(" ") !== "login --qr=png") process.exit(1)',
    'fs.writeFileSync(' + JSON.stringify(path) + ', process.cwd())',
    'fs.writeFileSync("invalid.png","not a PNG")',
    'console.log("ignored private auth metadata ../other.png")',
    'fs.mkdirSync("session-dir")',
    'fs.writeFileSync("session-dir/scan.png",Buffer.from("' + pixel + '","base64"))',
    'setTimeout(()=>process.exit(0), 900)',
  ].join('\n'))
  const events = []
  await loginDoubao(fixture, AbortSignal.timeout(5000), item => events.push(item))
  assert.deepEqual(events, [{ qr: 'data:image/png;base64,' + pixel }])
  const folder = await readFile(path, 'utf8')
  await assert.rejects(readFile(join(folder, 'session-dir', 'scan.png')), { code: 'ENOENT' })
})

test('扫码途中取消会停止登录，清除本次二维码和整个临时目录', async t => {
  const dir = await scratch(t)
  const path = join(dir, 'session.txt')
  const exe = await helper(dir, 'cancel', [
    'const fs = require("node:fs")',
    'fs.writeFileSync(' + JSON.stringify(path) + ', process.cwd())',
    'fs.writeFileSync("scan.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64"))',
    'setTimeout(()=>process.exit(1), 15000)',
  ].join('\n'))
  const cancel = new AbortController()
  let shown = 0
  await assert.rejects(loginDoubao(exe, AbortSignal.any([cancel.signal, AbortSignal.timeout(5000)]), event => {
    assert.ok(event.qr)
    shown++
    cancel.abort()
  }), { name: 'AbortError' })
  assert.equal(shown, 1)
  await assert.rejects(readFile(await readFile(path, 'utf8')), { code: 'ENOENT' })
})

test('CodeBuddy 拒绝思考强度时提示换模型，不误报账号、网络或回显服务原文', () => {
  for (const id of ['buddy', 'workbuddy']) {
    const err = serviceFailure(id, '400 模型不支持该思考强度 private-only')
    assert.match(err.message, /不支持当前的推理设置/)
    assert.doesNotMatch(err.message, /网络|授权|登录|private-only/)
  }
})

test('CodeBuddy 仅在声明微信授权时发出授权请求，不向工具发起会话、备课或文件访问', async t => {
  const dir = await scratch(t)
  for (const allowed of [false, true]) {
    const log = join(dir, 'methods-' + allowed)
    const exe = await helper(dir, 'auth' + allowed, [
      'const fs = require("node:fs"), input = require("node:readline").createInterface({input:process.stdin})',
      'input.on("line", line => {',
      'const req=JSON.parse(line)',
      'fs.appendFileSync(' + JSON.stringify(log) + ',req.method+" "+(req.params.methodId||"")+"\\n")',
      'const result=req.method==="initialize"?{authMethods:[{id:"internal",name:"' + (allowed ? 'WeChat' : 'Other') + '"}]}:{}',
      'console.log(JSON.stringify({jsonrpc:"2.0",id:req.id,result}))',
      '})',
    ].join('\n'))
    const result = loginBuddy(exe, AbortSignal.timeout(6000))
    if (allowed) await result
    else await assert.rejects(result, /authorize/)
    assert.equal(await readFile(log, 'utf8'), 'initialize \n' + (allowed ? 'authenticate internal\n' : ''))
  }
})

test('一键安装使用平台对应的官方签名包清单，独立组件位于应用目录而非系统路径', async t => {
  const dir = await scratch(t)
  for (const [id, host] of [
    ['codex', 'registry.npmjs.org'], ['agy', 'storage.googleapis.com'],
    ['buddy', 'acc-1258344699.cos.accelerate.myqcloud.com'], ['doubao', 'lf-flow-web-cdn.doubao.com'],
  ]) {
    for (const action of ['install', 'login']) assert.equal(canSetup(id, action), true)
    for (const os of ['darwin', 'win32']) for (const arch of ['arm64', 'x64']) {
      // 模拟目标平台的路径，不能让运行测试的操作系统决定分隔符。
      const pkg = packagePaths(id, os, arch, '/home', null, os === 'darwin' ? '/Users/测试/App Space' : 'D:\\App Space')
      const supported = id === 'doubao' ? (os === 'darwin') === (arch === 'arm64') :
        !(id === 'buddy' && os === 'win32' && arch === 'arm64')
      assert.equal(Boolean(pkg.managed), supported)
      if (!supported) continue
      const { release, managed, entry } = pkg
      assert.ok(managed.startsWith(os === 'darwin' ? '/Users/测试/App Space/assistants/' : 'D:\\App Space\\assistants\\'))
      assert.ok(managed.endsWith(entry))
      assert.equal(entry.endsWith('.exe'), os === 'win32')
      assert.equal(new URL(release.url).origin, 'https://' + host)
      assert.ok(release.size > 0 && Number.isSafeInteger(release.size))
      if (release.sha512) assert.match(release.sha512, /^[a-f0-9]{128}$/)
      else assert.match(release.sha256, /^[a-f0-9]{64}$/)
    }
  }
  for (const id of ['workbuddy', 'workbuddy-desktop', null, ['codex'], 'custom', 'constructor'])
    assert.equal(canSetup(id, 'install'), false)
  const bytes = Buffer.from('sample')
  const release = { size: bytes.length, sha512: createHash('sha512').update(bytes).digest('hex') }
  await downloadPackage(new Response(bytes), join(dir, 'ok'), release, AbortSignal.timeout(2000), () => {})
  await assert.rejects(downloadPackage(new Response(Buffer.from('broken')), join(dir, 'bad'), release,
    AbortSignal.timeout(2000), () => {}), /checksum/)
  checkPackageEntries('vendor/test\ncodebuddy', 'vendor', 'codebuddy')
  checkPackageEntries('antigravity', undefined, 'antigravity')
  for (const path of ['other', 'vendor/../test', 'codebuddy/extra', 'codebuddy.exe', '/vendor/test'])
    assert.throws(() => checkPackageEntries(path, 'vendor', 'codebuddy'))
})

test('Codex 和 Antigravity 浏览器授权完成后重查同一组件，失败不返回登录页面或账号信息', async t => {
  const dir = await scratch(t)
  for (const id of ['codex', 'agy']) for (const success of [true, false]) {
    const file = join(dir, id + success + '.log')
    const mock = await helper(dir, id + success, [
      'const args=process.argv.slice(2).join(" ")',
      'require("node:fs").appendFileSync(' + JSON.stringify(file) + ',args+"\\n")',
      'console.error("sensitive example value")',
      'if (args !== "login") process.exit(' + (success ? 0 : 1) + ')',
    ].join('\n'))
    const result = loginInBrowser(id, mock, AbortSignal.timeout(5000))
    if (success) await result
    else await assert.rejects(result, { message: 'login' })
    assert.equal(await readFile(file, 'utf8'), 'login\nlogin ' + (id === 'agy' ? '--status' : 'status') + '\n')
  }
})
