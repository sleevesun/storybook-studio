import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buddyBundle, macApps } from '../runtimes.mjs'
import { checkPackageEntries, doubaoPaths, downloadPackage } from '../doubao.mjs'
import { listDoubaoModels } from '../catalog.mjs'
import { loginBuddy, loginDoubao, loginImage } from '../assistant-setup.mjs'

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-助手 测试-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

test('豆包只核验已有授权，未登录和网络失败分开提示，不自动发起扫码', async () => {
  for (const [reason, status] of [['login_required: 未登录', 'login_required'],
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
  const mac = doubaoPaths('darwin', 'arm64', '/Users/测试')
  assert.equal(mac.native, '/Users/测试/Library/Application Support/doubao_cli/app/current/doubao')
  assert.ok(mac.managed.endsWith('darwin-arm64/doubao'))
  const win = doubaoPaths('win32', 'x64', 'C:\\demo', 'D:\\Local')
  assert.equal(win.native, 'D:\\Local\\doubao_cli\\app\\current\\doubao.exe')
  assert.ok(win.managed.endsWith('win-x64\\doubao.exe'))
  for (const [os, arch] of [['win32', 'arm64'], ['darwin', 'x64'], ['linux', 'arm64']])
    assert.equal(doubaoPaths(os, arch, '/home').release, undefined)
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
