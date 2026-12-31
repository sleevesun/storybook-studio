import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { releases } from '../assistant-releases.mjs'
import { writeFile, readFile, readdir, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { canSetup, setupAssistant } from '../assistant-setup.mjs'
import { managedPackage, packages } from '../assistant-packages.mjs'
import { executable } from '../catalog.mjs'
import { latestAssistantRelease } from '../assistant-updates.mjs'

const npm = { buddy: '@tencent-ai/codebuddy-code', doubao: '@bytedance/doubao-cli', qoder: '@qoder-ai/qodercli' }
const supported = [...Object.keys(npm), 'qoder-cn']
const cnChannel = 'https://static.qoder.com.cn/qoder-cli-cn/channels/'
const latest = '12.10.3'
const sha256 = '1a'.repeat(32)
const bytes = 100000000

// 只提供元数据文件，不依赖 npm、当前系统或实际安装的助手。
function artifacts(data) {
  const content = Buffer.from(JSON.stringify(data))
  const header = Buffer.alloc(512)
  header.write('package/artifacts.json')
  header.write(content.length.toString(8).padStart(11, '0'), 124)
  header.write('0', 156)
  return gzipSync(Buffer.concat([header, content, Buffer.alloc(1536)]))
}

function channel(id, platform, cause) {
  const pin = releases[id][platform]
  const url = pin.url.replaceAll(pin.version, latest)
  const root = pin.root?.replace(pin.version, latest)
  const file = cause === 'redirect' ? 'https://invalid.example/cli.zip' : url
  const pack = artifacts({ version: latest, platforms: { [platform]: { url: file, sha256, root } } })
  const dist = { tarball: 'https://registry.npmjs.org/@bytedance/doubao-cli/-/doubao-cli-' + latest + '.tgz',
    integrity: 'sha512-' + createHash('sha512').update(cause === 'integrity' ? 'invalid' : pack).digest('base64') }
  const requests = []
  async function request(target, init) {
    assert.equal(init.redirect, 'error')
    requests.push([target, init.method || 'GET'])
    if (id === 'qoder-cn' && target === cnChannel + 'manifest.json')
      return Response.json({ latest: cause === 'version' ? '12.10.3/../test' : latest })
    if (id !== 'qoder-cn' && target === 'https://registry.npmjs.org/' + npm[id] + '/latest')
      return Response.json({ name: npm[id], version: cause === 'version' ? '12.10.3/../test' : latest, dist })
    if (init.method === 'HEAD') {
      assert.equal(target, url)
      return new Response(null, { headers: { 'content-length': String(cause === 'size' ? 1024 ** 3 : bytes) } })
    }
    if (id === 'buddy') {
      assert.equal(target, url.slice(0, url.lastIndexOf('/') + 1) + 'checksums.txt')
      const line = sha256 + '  ' + url.split('/').at(-1) + '\n'
      return new Response(cause === 'duplicate' ? line + line : line)
    }
    if (id === 'qoder' || id === 'qoder-cn') {
      const channel = id === 'qoder-cn' ? cnChannel : 'https://qoder-ide.oss-accelerate.aliyuncs.com/qodercli/channels/'
      assert.equal(target, channel + latest + '/manifest.json')
      const [os, arch] = platform.split('-')
      return Response.json({ latest, files: [{ os: os === 'win32' ? 'windows' : os,
        arch: arch === 'x64' ? 'amd64' : arch, url: file, sha256 }] })
    }
    assert.equal(target, dist.tarball)
    return new Response(pack)
  }
  return { request, pin, url, root, requests }
}

test('各助手按官方正式版查询当前平台的包和校验值，检查时不下载可执行文件', async () => {
  for (const id of supported) for (const platform of Object.keys(releases[id])) {
    const { request, pin, url, root, requests } = channel(id, platform)
    const info = await latestAssistantRelease(id, platform, AbortSignal.timeout(5000), request)
    assert.deepEqual(info, { version: latest, url, sha256, size: bytes, ...(root ? { root } : {}) })
    assert.notEqual(info.version, pin.version)
    assert.deepEqual(requests.filter(row => row[0] === url), [[url, 'HEAD']])
  }
})

test('拒绝异常版本、清单冲突、来源更换、超大文件和被篡改的豆包清单', async () => {
  for (const [id, cause] of [['buddy', 'duplicate'], ['buddy', 'version'], ['qoder', 'size'],
    ['qoder', 'redirect'], ['qoder-cn', 'version'], ['qoder-cn', 'size'], ['qoder-cn', 'redirect'], ['doubao', 'redirect'], ['doubao', 'integrity']]) {
    const { request } = channel(id, 'win32-x64', cause)
    await assert.rejects(latestAssistantRelease(id, 'win32-x64', AbortSignal.timeout(2000), request), /manifest/)
  }
  for (const id of supported) {
    const pin = releases[id]['win32-x64']
    const read = version => latestAssistantRelease(id, 'win32-x64', AbortSignal.timeout(2000),
      async () => Response.json(id === 'qoder-cn' ? { latest: version } : { name: npm[id], version }))
    assert.deepEqual(await read(pin.version), pin)
    for (const version of ['0.0.1', '9.1.0-rc', null, ['9.0.0']]) await assert.rejects(read(version), /manifest/)
    await assert.rejects(latestAssistantRelease(id, 'linux-x64', AbortSignal.timeout(2000)), /manifest/)
    await assert.rejects(latestAssistantRelease(id, 'win32-x64', AbortSignal.abort(),
      async () => { throw Error('不应发请求') }), { name: 'AbortError' })
  }
})

test('升级只允许受支持的独立组件，安装后优先用应用内版本，旧记录不能指定任意路径', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-active-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const action of ['check-update', 'update']) {
    for (const id of supported) assert.ok(canSetup(id, action))
    for (const id of ['workbuddy', 'codex', 'agy', 'opencode-free', '__proto__']) assert.ok(!canSetup(id, action))
  }
  const original = packages.buddy
  t.after(() => { packages.buddy = original })
  const platform = process.platform + '-' + process.arch
  const entry = process.platform === 'win32' ? 'codebuddy.exe' : 'codebuddy'
  const legacy = join(dir, 'buddy-2.191.6-' + platform)
  const location = join(dir, 'buddy-2.192.0-' + platform)
  packages.buddy = { managed: join(location, entry), destination: location, entry, release: releases.buddy['win32-x64'] }
  await mkdir(legacy)
  await writeFile(join(legacy, entry), 'old', { mode: 0o700 })
  assert.equal((await managedPackage('buddy')).version, '2.191.6')
  const version = '3.0.1', slot = '12'.repeat(8)
  const next = join(dir, 'buddy-' + version + '-' + platform + '-' + slot)
  await mkdir(next)
  await writeFile(join(next, entry), 'new', { mode: 0o700 })
  const receipt = join(dir, 'buddy-' + platform + '.json')
  for (const invalid of [{ version: '../3', slot }, { version, slot: '../evil' }, { version, slot: '34'.repeat(8) }]) {
    await writeFile(receipt, JSON.stringify(invalid))
    assert.equal((await managedPackage('buddy')).version, '2.191.6')
  }
  await writeFile(receipt, JSON.stringify({ version, slot }))
  assert.equal((await managedPackage('buddy')).version, version)
  assert.equal(await executable('buddy'), join(next, entry))
})

test('检查后才能更新，避免静默降级，错误和中途取消时继续使用原版本', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-upgrade-'))
  const id = 'qoder', platform = process.platform + '-' + process.arch
  const oldPkg = packages[id], oldPin = releases[id][platform]
  t.after(async () => {
    packages[id] = oldPkg
    if (oldPin) releases[id][platform] = oldPin
    else delete releases[id][platform]
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  })
  // 用临时目录、只回答 --version 的脚本和内存响应模拟发布，禁止调用本机账号或服务。
  const pin = releases[id][platform] = { ...releases[id]['win32-x64'], version: latest }
  const win = process.platform === 'win32'
  const entry = win ? 'qodercli.cmd' : 'qodercli'
  const slot = '42'.repeat(8)
  const folder = join(dir, [id, '1.1.1', platform, slot].join('-'))
  const file = join(folder, entry)
  const record = join(dir, id + '-' + platform + '.json')
  const original = JSON.stringify({ version: '1.1.1', slot })
  await mkdir(folder)
  await writeFile(record, original)
  const setVersion = version => writeFile(file, win ?
    '@echo off\r\nif not "%~1"=="--version" exit /b 2\r\necho ' + version + '\r\n' :
    '#!/bin/sh\n[ "$1" = "--version" ] || exit 2\necho ' + version + '\n', { mode: 0o700 })
  packages[id] = { release: pin, destination: join(dir, 'base'), entry }
  await setVersion('1.1.1')
  let downloads = 0, controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.redirect, 'error')
    if (url === 'https://registry.npmjs.org/' + npm[id] + '/latest') return Response.json({ name: npm[id], version: latest })
    assert.equal(url, pin.url)
    downloads++
    return new Response('invalid')
  })
  const check = () => setupAssistant(id, 'check-update', controller.signal, () => {})
  const update = (version = latest, report = () => {}) => setupAssistant(id, 'update', controller.signal, report, version)
  await assert.rejects(update(), /重新检查/)
  const preview = await check()
  assert.deepEqual(preview, { version: latest, available: true, size: pin.size, currentVersion: '1.1.1', repair: false })
  assert.doesNotMatch(JSON.stringify(preview), /https|sha256|qodercli|studio-upgrade/)
  await assert.rejects(update('1.1.2'), /重新检查/)
  assert.equal(downloads, 0)
  await assert.rejects(update(), /校验未通过.*原组件/)
  await assert.rejects(update(latest, event => { if (event.percent != null) controller.abort() }), { name: 'AbortError' })
  assert.equal(await readFile(record, 'utf8'), original)
  assert.equal(await executable(id), file)
  assert.equal((await readdir(dir)).length, 2)
  controller = new AbortController()
  await setVersion('13.0.0')
  assert.equal((await update()).changed, false)
  assert.equal((await check()).available, false)
  await setVersion(latest)
  assert.equal((await check()).available, false)
  assert.equal(downloads, 2)
})
