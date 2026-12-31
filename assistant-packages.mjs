import { createHash, randomBytes } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { access, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join, dirname, posix, win32 } from 'node:path'
import { homedir, release as osRelease, tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { isQoder, qoderChannels, releases } from './assistant-releases.mjs'
import { supportsUpdates } from './assistant-updates.mjs'
import { isStableVersion } from './updates.mjs'

const execute = promisify(execFile)
const system = process.platform
const machine = process.arch
const local = process.env.LOCALAPPDATA

// 复用已有豆包组件的存放位置。其他工具也只装到绘本搭子自己的版本目录，不触碰系统 PATH。
export function packagePaths(id, os, arch, home, localData, config) {
  const win = os === 'win32'
  const path = win ? win32 : posix
  const data = win ? localData || path.join(home, 'AppData', 'Local') :
    os === 'darwin' ? path.join(home, 'Library', 'Application Support') : path.join(home, '.local', 'share')
  const binary = (qoderChannels[id]?.binary || { buddy: 'codebuddy', 'opencode-free': 'opencode' }[id] || id) + (win ? '.exe' : '')
  const native = id === 'doubao' ? path.join(data, 'doubao_cli', 'app', 'current', binary) : undefined
  const release = releases[id]?.[os + '-' + arch]
  if (!release) return { native }
  const root = release.root || [id, release.version, os, arch].join('-')
  const target = (arch === 'arm64' ? 'aarch64' : 'x86_64') + (win ? '-pc-windows-msvc' : '-apple-darwin')
  const entry = id === 'codex' ? path.join('package', 'vendor', target, 'bin', binary) :
    id === 'opencode-free' ? path.join('package', 'bin', binary) : binary
  const destination = path.join(config || path.join(data, '绘本搭子'), 'assistants', root)
  return { native, managed: path.join(destination, entry), release, destination, entry }
}

export const packages = Object.fromEntries(Object.keys(releases).map(id =>
  [id, packagePaths(id, system, machine, homedir(), local, process.env.STUDIO_CONFIG_DIR)]))
// 旧版 Windows 需要另外的兼容包，仍可使用用户已有的工具。
if (system === 'win32' && Number(osRelease().split('.')[2]) < 17763) {
  for (const id of Object.keys(qoderChannels)) packages[id] = {}
}

// 旧版直接按固定版本名安装。新版本单独放置，只有校验、启动检查全部通过后才切换记录。
const platform = system + '-' + machine
const previousVersions = { buddy: '2.191.6', doubao: '2.41.1', qoder: '1.2.6' }
const receipt = (parent, id) => join(parent, id + '-' + platform + '.json')
const slotDir = (parent, id, version, slot) => join(parent, [id, version, platform, slot].join('-'))

async function validEntry(destination, entry) {
  if (!(await lstat(destination)).isDirectory()) throw Error('folder')
  const exe = join(destination, entry)
  const info = await lstat(exe)
  if (!info.isFile() || info.nlink !== 1 || !info.size) throw Error('entry')
  await access(exe, system === 'win32' ? constants.F_OK : constants.X_OK)
  return exe
}

export async function managedPackage(id) {
  const pkg = packages[id]
  if (!pkg?.release) return
  if (!supportsUpdates(id)) return { managed: pkg.managed, version: pkg.release.version }
  const parent = dirname(pkg.destination)
  if (!await lstat(parent).then(s => s.isDirectory(), () => false)) return
  // 记录中不接受路径、URL 或可执行文件名。每次查询都读取当前选择，其他窗口也能看见更新。
  try {
    const file = receipt(parent, id)
    const info = await lstat(file)
    if (info.isFile() && info.size <= 256) {
      const { version, slot } = JSON.parse(await readFile(file, 'utf8'))
      if (isStableVersion(version) && typeof slot === 'string' && /^[a-f0-9]{16}$/.test(slot)) {
        const managed = await validEntry(slotDir(parent, id, version, slot), pkg.entry)
        return { managed, version, active: true }
      }
    }
  } catch {}
  for (const version of [pkg.release.version, previousVersions[id]].filter(Boolean)) {
    const root = pkg.release.root?.replace(pkg.release.version, version) || [id, version, platform].join('-')
    try {
      const managed = await validEntry(join(parent, root), pkg.entry)
      return { managed, version }
    } catch {}
  }
}

// 仅运行 --version，使用空白用户目录，避免触发登录、加载项目或向页面返回原始输出。
export async function cliVersion(exe, signal, command = (path, args, options) => [path, args, options]) {
  signal.throwIfAborted()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'studio-version-')))
  try {
    const env = { HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home,
      CODEBUDDY_HOME: home, CODEBUDDY_CONFIG_DIR: home, QODER_CONFIG_DIR: home, QODERCN_CONFIG_DIR: home,
      XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, XDG_CACHE_HOME: home, PATH: process.env.PATH }
    if (system === 'win32') {
      Object.assign(env, { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, USERNAME: process.env.USERNAME,
        HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2),
        LOCALAPPDATA: join(home, 'AppData', 'Local'), APPDATA: join(home, 'AppData', 'Roaming') })
      await mkdir(env.LOCALAPPDATA, { recursive: true })
      await mkdir(env.APPDATA, { recursive: true })
    }
    const { stdout } = await execute(...command(exe, ['--version'], {
      cwd: home, env, windowsHide: true, timeout: 20000, signal, maxBuffer: 65536,
    }))
    const match = /^(?:(?:codebuddy(?: code)?|doubao|qoder(?: ?cli)?(?: ?cn)?)\s+)?v?(\d+\.\d+\.\d+)(?:\s+\([^\r\n]*\))?$/i.exec(stdout.trim())
    if (!isStableVersion(match?.[1])) throw Error('version')
    return match[1]
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 5 })
  }
}

// 只收取已核对的完整版本，先校验再解压。外部请求不能指定地址、文件名或可执行程序。
export async function downloadPackage(response, file, release, signal, report, idle) {
  if (!response.ok || !response.body) throw Error('download')
  const algorithm = release.sha512 ? 'sha512' : 'sha256'
  const hash = createHash(algorithm)
  let bytes = 0, progress = -1
  await pipeline(response.body, async function* (source) {
    for await (const chunk of source) {
      idle?.refresh()
      bytes += chunk.byteLength
      if (bytes > release.size) throw Error('size')
      hash.update(chunk)
      const percent = Math.floor(100 * bytes / release.size)
      if (percent !== progress) report({ percent: progress = percent })
      yield chunk
    }
  }, createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal })
  if (bytes !== release.size || hash.digest('hex') !== release[algorithm]) throw Error('checksum')
}

// 网络停滞时从同一官方地址重试一次。用户取消、磁盘和校验错误均不重试。
async function fetchArchive(id, tmp, release, signal, report) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    const file = join(tmp, 'archive-' + attempt)
    const stalled = new AbortController()
    const idle = id === 'opencode-free' || supportsUpdates(id) ? setTimeout(() => stalled.abort(), 45000) : null
    const active = idle ? AbortSignal.any([signal, stalled.signal]) : signal
    try {
      const response = await fetch(release.url, { signal: active, redirect: 'error' })
      await downloadPackage(response, file, release, active, report, idle)
      return file
    } catch (error) {
      signal.throwIfAborted()
      if (!idle || attempt || (!stalled.signal.aborted && !(error instanceof TypeError))) throw error
      report({ retrying: true })
    } finally {
      clearTimeout(idle)
    }
  }
}

export function checkPackageEntries(list, root, entry) {
  const paths = list.trimEnd().split(/\r?\n/)
  if (paths.some(p => !(root && p.startsWith(root + '/')) && p !== entry ||
    /[\\:\0]/.test(p) || p.split('/').some(part => part === '..' || part === '.'))) throw Error('archive')
}

// Qoder 在归档根目录打包，macOS 还带 ./ 和 AppleDouble。只接受固定的文件名。
export function checkQoderEntries(list, entry) {
  const mac = entry === 'qodercli' || entry === 'qoderclicn'
  const allowed = new Set([entry, 'LICENSE', 'NOTICE', 'PDF-THIRD-PARTY-NOTICES.txt', 'THIRD-PARTY-LICENSES'])
  if (mac) allowed.add('._' + entry)
  const seen = new Set()
  for (const path of list.replace(/\r?\n$/, '').split(/\r?\n/)) {
    const name = mac && path.startsWith('./') ? path.slice(2) : path
    if (seen.has(name) || (!allowed.has(name) && !(mac && path === './'))) throw Error('archive')
    seen.add(name)
  }
  if (!seen.has(entry)) throw Error('entry')
}

async function unpack(id, file, stage, release, entry, signal) {
  const win = system === 'win32'
  if (id === 'agy' && win) {
    await rename(file, join(stage, entry))
    return stage
  }
  const tar = win ? join(process.env.SystemRoot, 'System32', 'tar.exe') : '/usr/bin/tar'
  const run = (...args) => execute(tar, args, { signal, windowsHide: true, cwd: stage, timeout: 120000 })
  const root = { codex: 'package', 'opencode-free': 'package', buddy: 'vendor', doubao: release.root }[id]
  const single = { agy: 'antigravity', buddy: entry }[id]
  const list = (await run('-tf', file)).stdout
  if (isQoder(id)) checkQoderEntries(list, entry)
  else checkPackageEntries(list, root, single)
  if ((await run('-tvf', file)).stdout.trim().split(/\r?\n/).some(line => !/^[-d]/.test(line))) throw Error('entry')
  await run('-xf', file, '-C', stage, ...(id === 'opencode-free' ? [entry.split(win32.sep).join('/')] : []))
  if (id === 'agy') await rename(join(stage, single), join(stage, entry))
  if (id !== 'doubao') return stage
  const folder = join(stage, root)
  const manifest = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'))
  if (manifest.schema_version !== 1 || manifest.version !== release.version ||
      manifest.target !== (win ? 'win-x64' : 'darwin-arm64') || manifest.entrypoint !== entry ||
      !(await lstat(join(folder, 'resources', 'js_app', 'cli-manifest.json'))).isFile()) throw Error('manifest')
  return folder
}

export async function installPackage(id, signal, report, release = packages[id]?.release) {
  const pkg = packages[id]
  if (!pkg?.release || !release || !isStableVersion(release.version)) throw Error('platform')
  const { entry } = pkg
  const parent = dirname(pkg.destination)
  const slot = supportsUpdates(id) ? randomBytes(8).toString('hex') : null
  const destination = slot ? slotDir(parent, id, release.version, slot) : pkg.destination
  await mkdir(parent, { recursive: true, mode: 0o700 })
  if (!(await lstat(parent)).isDirectory()) throw Error('folder')
  const tmp = await mkdtemp(join(parent, '.download-'))
  try {
    const file = await fetchArchive(id, tmp, release, signal, report)
    report({ unpacking: true })
    const stage = join(tmp, 'stage')
    await mkdir(stage, { mode: 0o700 })
    const source = await unpack(id, file, stage, release, entry, signal)
    const exe = await validEntry(source, entry)
    if (slot) {
      report({ verifying: true })
      try {
        if (await cliVersion(exe, signal) !== release.version) throw Error('version')
      } catch {
        signal.throwIfAborted()
        throw Error('version')
      }
      await writeFile(join(tmp, 'active.json'), JSON.stringify({ version: release.version, slot }),
        { flag: 'wx', mode: 0o600 })
    }
    // Windows 安全扫描有时会短暂占用刚解压的文件。只重试同一份已校验的组件。
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted()
      try {
        await rename(source, destination)
        break
      } catch (error) {
        if (system !== 'win32' || attempt >= 4 || !['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error
        await wait(250 * (attempt + 1), null, { signal })
      }
    }
    if (slot) {
      try {
        signal.throwIfAborted()
        await rename(join(tmp, 'active.json'), receipt(parent, id))
      } catch (error) {
        await rm(destination, { recursive: true, force: true, maxRetries: 5 })
        throw error
      }
      return { changed: true, version: release.version }
    }
  } finally {
    // 成功切换后，临时压缩包被系统扫描占用也不能把更新误报成失败。
    await rm(tmp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
  }
}
