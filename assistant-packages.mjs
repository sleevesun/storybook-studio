import { createHash } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { access, lstat, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { join, dirname, posix, win32 } from 'node:path'
import { homedir } from 'node:os'
import { execFile } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { releases } from './assistant-releases.mjs'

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
  const binary = (id === 'buddy' ? 'codebuddy' : id === 'opencode-free' ? 'opencode' : id) + (win ? '.exe' : '')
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

// 只收取完整的固定版本，先校验再解压。外部请求不能指定地址、文件名或可执行程序。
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
    const idle = id === 'opencode-free' ? setTimeout(() => stalled.abort(), 45000) : null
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
  checkPackageEntries((await run('-tf', file)).stdout, root, single)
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

export async function installPackage(id, signal, report) {
  const { release, destination, entry } = packages[id] || {}
  if (!release) throw Error('platform')
  const parent = dirname(destination)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  if (!(await lstat(parent)).isDirectory()) throw Error('folder')
  const tmp = await mkdtemp(join(parent, '.download-'))
  try {
    const file = await fetchArchive(id, tmp, release, signal, report)
    report({ unpacking: true })
    const stage = join(tmp, 'stage')
    await mkdir(stage, { mode: 0o700 })
    const source = await unpack(id, file, stage, release, entry, signal)
    const exe = join(source, entry)
    const info = await lstat(exe)
    if (!info.isFile() || info.nlink !== 1 || !info.size) throw Error('entry')
    await access(exe, system === 'win32' ? constants.F_OK : constants.X_OK)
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
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 5 })
  }
}
