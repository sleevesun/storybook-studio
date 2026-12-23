import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, open, readdir, readFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

// 与 Mac 构建使用同版 Node。只打包运行时和许可，不需要 npm、全局安装或管理员权限。
const version = '24.24.0'
const digests = {
  x64: '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
  arm64: 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f',
}
const arch = process.argv[2] || process.arch
if (process.platform !== 'win32' || !Object.hasOwn(digests, arch)) throw Error('请在 Windows 上构建 x64 或 arm64 版本。')
const project = fileURLToPath(new URL('../', import.meta.url))
const dist = join(project, 'dist')
const cache = resolve(process.env.STUDIO_CACHE || join(tmpdir(), 'huibendazi-build'))
const runtime = 'node-v' + version + '-win-' + arch
const archive = join(cache, runtime + '.zip')
const system = process.env.SystemRoot
const tar = join(system, 'System32', 'tar.exe')
const powershell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const csc = join(system, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const execute = promisify(execFile)
const run = (file, args, cwd) => execute(file, args, { cwd, windowsHide: true, timeout: 120000 })

async function sha256(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

// 交叉打包时无法直接执行另一种架构的运行时，读取 PE 文件头确认实际目标。
async function checkRuntime(file) {
  const handle = await open(file)
  try {
    const header = Buffer.alloc(4096)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    const offset = header.readUInt32LE(0x3c)
    const machine = arch === 'arm64' ? 0xaa64 : 0x8664
    if (header.readUInt16LE(0) !== 0x5a4d || offset + 6 > bytesRead ||
        header.readUInt32LE(offset) !== 0x4550 || header.readUInt16LE(offset + 4) !== machine)
      throw Error('运行环境架构与安装包不一致。')
  } finally {
    await handle.close()
  }
}

async function getRuntime() {
  await mkdir(cache, { recursive: true })
  if (await sha256(archive).catch(() => '') === digests[arch]) return
  const temp = await mkdtemp(join(cache, 'runtime-'))
  try {
    const file = join(temp, 'node.zip')
    const response = await fetch('https://nodejs.org/dist/v' + version + '/' + runtime + '.zip',
      { redirect: 'error', signal: AbortSignal.timeout(240000) })
    if (!response.ok || !response.body) throw Error('下载 Node 运行环境失败。')
    await pipeline(response.body, createWriteStream(file, { flags: 'wx' }))
    if (await sha256(file) !== digests[arch]) throw Error('运行环境校验未通过。')
    await rename(file, archive)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

await getRuntime()
await mkdir(dist, { recursive: true })
const stage = await mkdtemp(join(dist, '.windows-'))
const folder = '绘本搭子'
const app = join(stage, folder)
const resources = join(app, 'resources')
const zip = '绘本搭子-Windows-' + arch + '.zip'
try {
  await mkdir(join(resources, 'runtime'), { recursive: true })
  await run(tar, ['-xf', archive, runtime + '/node.exe', runtime + '/LICENSE'], stage)
  for (const file of ['node.exe', 'LICENSE']) await rename(join(stage, runtime, file), join(resources, 'runtime', file))
  await checkRuntime(join(resources, 'runtime', 'node.exe'))
  const files = await readFile(join(project, 'desktop', 'resources.txt'), 'utf8')
  for (const file of ['desktop/windows.mjs', ...files.trim().split(/\r?\n/)]) {
    const target = join(resources, file)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(join(project, file), target)
  }
  await run(csc, ['/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/codepage:65001', '/utf8output',
    '/win32icon:' + join(project, 'desktop', 'Reading.ico'), '/out:' + join(app, '绘本搭子.exe'),
    join(project, 'desktop', 'WindowsLauncher.cs')], project)
  // Windows 自带 tar 默认使用本机代码页。明确选择 UTF-8，其他语言的系统解压后也保留中文文件名。
  await run(tar, ['-acf', zip, '--options', 'zip:hdrcharset=UTF-8', folder], stage)
  const check = join(stage, 'check')
  // 用另一种解压器核对文件名。未标记 UTF-8 的条目按西文代码页读取，避免本机中文环境掩盖乱码。
  await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    "$zip = (Get-ChildItem -LiteralPath . -Filter '*.zip' -File).FullName",
    "[IO.Compression.ZipFile]::ExtractToDirectory($zip, (Join-Path $PWD 'check'), [Text.Encoding]::GetEncoding(437))",
  ].join('; ')], stage)
  for (const path of await readdir(app, { recursive: true, withFileTypes: true })) {
    if (!path.isFile()) continue
    const original = join(path.parentPath, path.name)
    const verified = join(check, folder, original.slice(app.length + 1))
    if (await sha256(original) !== await sha256(verified)) throw Error('解压校验失败：' + path.name)
  }
  await rename(join(stage, zip), join(dist, zip))
  console.log('已构建并逐个校验 dist/' + zip)
} finally {
  await rm(stage, { recursive: true, force: true, maxRetries: 3 })
}
