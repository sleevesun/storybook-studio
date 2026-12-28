// 只在打包的启动器中加载。网页不能选择程序路径、文件名、下载地址或启动参数。
import { execFile, fork, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { UpdateError } from '../updates.mjs'
import app from '../package.json' with { type: 'json' }

const execute = promisify(execFile)
const here = fileURLToPath(import.meta.url)
const run = (exe, args, cwd) => execute(exe, args, { cwd, windowsHide: true, timeout: 90000 })
const exists = path => lstat(path).catch(e => { if (e.code !== 'ENOENT') throw e })
const inside = (root, path) => {
  const part = relative(root, path)
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
}

function layout(base, mac, name) {
  return mac
    ? { files: [name], resources: join(base, name, 'Contents', 'Resources'), program: join(base, name) }
    : { files: ['resources', '绘本搭子.exe'], resources: join(base, 'resources'), program: join(base, '绘本搭子.exe') }
}

// Windows 进程刚退出时，启动器或安全软件可能短暂占用文件。
async function move(from, to) {
  for (let i = 0; ; i++) {
    try { return await rename(from, to) }
    catch (e) {
      if (process.platform !== 'win32' || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code) || i >= 20) throw e
      await wait(200)
    }
  }
}

// 切换前先保留原版。在 Windows 上只移动两个随应用发布的项目，保留同目录下的其他文件。
export async function replaceProgram({ base, stage, mac, name }, launch) {
  const { files } = layout(base, mac, name)
  const backup = join(stage, 'previous')
  const undo = []
  await mkdir(backup)
  try {
    for (const file of files) {
      const current = join(base, file)
      const previous = join(backup, file)
      const incoming = join(stage, 'next', mac ? '绘本搭子.app' : '绘本搭子', ...(mac ? [] : [file]))
      await move(current, previous)
      undo.push(() => move(previous, current))
      await move(incoming, current)
      undo.push(() => move(current, incoming))
    }
    await launch()
  } catch (e) {
    for (const restore of undo.reverse()) await restore()
    throw e
  }
  await rm(backup, { recursive: true, force: true, maxRetries: 4 }).catch(() => {})
}

async function verifyArchive(file, release) {
  const info = await lstat(file)
  const fail = () => new UpdateError('下载的文件已变更，请重新下载。')
  if (!info.isFile() || info.size !== release.size) throw fail()
  const hash = createHash('sha256')
  for await (const part of createReadStream(file)) hash.update(part)
  if (hash.digest('hex') !== release.sha256) throw fail()
}

async function unpackMac(archive, root, stage) {
  // “文稿”等同步目录会给新建的 .app 附加 FinderInfo。先在本机临时目录严格校验原包，
  // 再把已验证的应用放到安装盘上。跨卷复制还要逐文件比对。
  const clean = await mkdtemp(join(tmpdir(), 'huibendazi-verify-'))
  try {
    const source = join(clean, '绘本搭子.app')
    await run('/usr/bin/ditto', ['-x', '-k', archive, clean], stage)
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', source], stage)
    await mkdir(dirname(root))
    try {
      await rename(source, root)
    } catch (e) {
      if (e.code !== 'EXDEV') throw e
      await run('/usr/bin/ditto', [source, root], stage)
      await run('/usr/bin/diff', ['-qr', source, root], stage)
    }
    await run('/usr/bin/codesign', ['--verify', '--deep', root], stage)
  } finally {
    await rm(clean, { recursive: true, force: true, maxRetries: 3 })
  }
}

export async function unpack(file, release, { stage, mac }) {
  // 将副本放在安装目录同一卷的独占暂存区。重启前再次校验落盘内容。
  const archive = join(stage, 'update.zip')
  await copyFile(file, archive)
  await verifyArchive(archive, release)
  const next = join(stage, 'next')
  const root = join(next, mac ? '绘本搭子.app' : '绘本搭子')
  const resources = mac ? join(root, 'Contents', 'Resources') : join(root, 'resources')
  const runtime = mac ? join(root, 'Contents', 'MacOS', 'node') : join(resources, 'runtime', 'node.exe')
  if (mac) {
    await unpackMac(archive, root, stage)
    const plist = join(root, 'Contents', 'Info.plist')
    const field = async key => (await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist], stage)).stdout.trim()
    if (await field('CFBundleIdentifier') !== 'studio.huibendazi.mac' ||
        await field('CFBundleShortVersionString') !== release.version || await field('CFBundleExecutable') !== 'Reader')
      throw new UpdateError('应用标识或版本不匹配，未安装。')
  } else {
    const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    await run(shell, ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; " +
      "[IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $PWD 'update.zip'),(Join-Path $PWD 'next'))"], stage)
    if (!(await lstat(join(root, '绘本搭子.exe'))).isFile()) throw new UpdateError('启动器不完整，请重新下载。')
  }
  await unlink(archive)
  const info = JSON.parse(await readFile(join(resources, 'package.json'), 'utf8'))
  if (info.name !== app.name || info.version !== release.version || !(await lstat(resources)).isDirectory() ||
      !(await lstat(root)).isDirectory() || !(await lstat(runtime)).isFile())
    throw new UpdateError('安装包不是对应的绘本搭子版本，未安装。')
  // 用户已点安装。先加载新服务并确认内置运行时能运行，再让原版退出。
  const { stdout } = await run(runtime, ['--input-type=module', '-e', 'await import("./server.mjs"); console.log(process.arch)'], resources)
  if (stdout.trim() !== process.arch) throw new UpdateError('处理器架构不匹配，未安装。')
}

async function handoff(plan) {
  // Windows 正在运行的 exe 不能被替换。让独立的临时运行时接管，退出后再切换。
  const execPath = plan.mac ? process.execPath : join(plan.stage, 'runner.exe')
  if (!plan.mac) await copyFile(process.execPath, execPath)
  const worker = fork(here, ['--apply'], {
    cwd: plan.stage, execPath, detached: true, stdio: 'ignore', execArgv: [],
  })
  try {
    const exited = once(worker, 'exit').then(() => false)
    const reply = signal => Promise.race([once(worker, 'message', { signal }).then(([value]) => value), exited])
    if (await reply(AbortSignal.timeout(12000)) !== 'ready') throw new UpdateError('无法启动更新程序，请重试。')
    // Mac 可以在旧进程运行时移动整个应用包。确认替换成功才退出，避免拒绝写入时关掉原窗口。
    const moved = plan.mac && reply()
    await new Promise((ok, fail) => worker.send({ ...plan, server: process.pid, launcher: process.ppid },
      e => e ? fail(e) : ok()))
    if (plan.mac && await moved !== 'swapped')
      throw new UpdateError('无法替换当前应用。请将绘本搭子移到可写的“应用程序”文件夹后重试。')
    worker.unref()
  } finally {
    if (worker.connected) worker.disconnect()
  }
}

function alive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code !== 'ESRCH' }
}

async function reopen(plan, failed) {
  const { base, name, mac, stage } = plan
  const { program } = layout(base, mac, name)
  const receipt = basename(stage) + (failed ? '-failed' : '')
  const env = { STUDIO_UPDATE_RETURN: receipt }
  let child
  if (mac) {
    // 只有隔离配置的开发副本需要继续沿用隔离目录。
    for (const k of ['STUDIO_CONFIG_DIR', 'STUDIO_SHELF_DIR']) if (process.env[k]) env[k] = process.env[k]
    const args = Object.entries(env).flatMap(([k,v]) => ['--env', k + '=' + v])
    await run('/usr/bin/open', ['-n', ...args, program], base)
  } else {
    child = spawn(program, [], { cwd: base, detached: true, stdio: 'ignore', env: { ...process.env, ...env } })
    await once(child, 'spawn')
    child.unref()
  }
  const marker = join(stage, failed ? 'restored' : 'started')
  for (let i = 0; i < 320; i++) {
    if (child && child.exitCode != null) break
    if ((await exists(marker))?.isFile()) {
      const version = await readFile(marker, 'utf8')
      if (version === (failed ? app.version : plan.version)) return
    }
    await wait(125)
  }
  throw Error('新版未能启动')
}

async function waitForExit({ server, launcher }) {
  for (let i = 0; i < 200; i++) {
    if (!alive(server) && !alive(launcher)) return true
    await wait(100)
  }
  return false
}

async function apply(plan) {
  const { stage, mac } = plan
  let restarting = !mac
  if (!mac && !await waitForExit(plan)) {
    await rm(join(stage, 'next'), { recursive: true, force: true })
    return
  }
  try {
    await replaceProgram(plan, async () => {
      if (mac) {
        await new Promise((ok, fail) => process.send('swapped', e => e ? fail(e) : ok()))
        restarting = true
        if (!await waitForExit(plan)) throw Error('原应用仍在运行')
      }
      await reopen(plan, false)
    })
  } catch {
    if (!restarting) {
      if (process.connected) process.send('blocked')
      return
    }
    // 恢复不完整时保留原版备份，绝不清理未成功回滚的程序。
    const previous = join(stage, 'previous')
    if ((await readdir(previous)).length) return
    if (!alive(plan.launcher) && !alive(plan.server)) await reopen(plan, true)
    await rmdir(previous)
  }
  await rm(join(stage, 'next'), { recursive: true, force: true, maxRetries: 3 })
  for (const file of ['started', 'restored']) {
    if (await exists(join(stage, file))) await unlink(join(stage, file))
  }
  if (plan.mac) await rmdir(stage).catch(() => {})
}

// 只有应用自己的安装目录且确实使用内置 Node 时，才提供重启安装。
export function desktopInstaller() {
  const mac = process.platform === 'darwin'
  if ((!mac && process.platform !== 'win32') || !['arm64','x64'].includes(process.arch)) return
  const resources = resolve(dirname(here), '..')
  const bundle = resolve(resources, '../..')
  const name = basename(bundle)
  const base = mac ? dirname(bundle) : dirname(resources)
  const info = layout(base, mac, name)
  const runtime = mac ? join(bundle, 'Contents', 'MacOS', 'node') : join(info.resources, 'runtime', 'node.exe')
  if (relative(info.resources, resources) || relative(runtime, process.execPath) || (mac && !name.endsWith('.app'))) return
  return {
    platform: (mac ? 'macOS-' : 'Windows-') + process.arch,
    async install(file, release, shelf) {
      if (mac && base.includes('/AppTranslocation/'))
        throw new UpdateError('请先把绘本搭子移到“应用程序”文件夹，再打开更新。')
      const paths = [shelf.configDir, await shelf.getShelfDir()]
      for (const file of info.files) {
        const target = join(base, file)
        const current = await lstat(target)
        if (current.isSymbolicLink() || current.isDirectory() !== (mac || file === 'resources'))
          throw new UpdateError('应用目录不完整或包含替身，未安装。')
        for (const path of paths) if (inside(target, path) || inside(target, await realpath(path).catch(() => path)))
          throw new UpdateError('书库或设置在应用程序内部，请先移到应用外再更新。')
      }
      const stage = await mkdtemp(join(base, '.studio-update-'))
      const plan = { base, name, mac, stage, version: release.version }
      try {
        await unpack(file, release, plan)
        await handoff(plan)
      } catch (e) {
        const backup = join(stage, 'previous')
        if (!(await exists(backup)) || !(await readdir(backup)).length)
          await rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
        throw e
      }
    },
    async started() {
      const match = /^(\.studio-update-[a-zA-Z0-9]{6})(-failed)?$/.exec(process.env.STUDIO_UPDATE_RETURN || '')
      delete process.env.STUDIO_UPDATE_RETURN
      if (!match) return ''
      const stage = join(base, match[1])
      if (!(await exists(stage))?.isDirectory()) return ''
      const result = match[2] ? 'restored' : 'updated'
      await writeFile(join(stage, match[2] ? 'restored' : 'started'), app.version, { flag: 'wx' })
      if (!mac) {
        // 协助已完成的更新程序清理它自身的临时副本，不删除其他目录或文件。
        const runner = join(stage, 'runner.exe')
        const clean = async () => {
          for (let i = 0; i < 45; i++) {
            await wait(1000)
            try { await unlink(runner); break } catch (e) { if (e.code === 'ENOENT') break }
          }
          await rmdir(stage).catch(() => {})
        }
        clean().catch(() => {})
      }
      return result
    },
  }
}

if (process.send && process.argv[2] === '--apply' && !relative(process.argv[1], here)) {
  process.once('message', plan => apply(plan).catch(() => { process.exitCode = 1 }))
  process.send('ready')
}
