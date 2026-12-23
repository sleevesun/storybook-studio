import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { join, dirname, posix, win32 } from 'node:path'
import { homedir } from 'node:os'
import { execFile } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

const execute = promisify(execFile)
// 固定到 @bytedance/doubao-cli 2.41.1 随包 artifacts.json。升级时同时核对下载大小、摘要和入口。
const version = '2.41.1'
const releases = {
  'win32-x64': {
    target: 'win-x64', file: 'doubao-cli-2.41.1-win-x64-signed.zip', size: 233288370,
    sha256: 'dbf4681ffd4ec730d30f5932c6283805623a78985bfce2668a84634d9bd12935',
  },
  'darwin-arm64': {
    target: 'darwin-arm64', file: 'doubao-cli-2.41.1-darwin-arm64-signed-signed.tar.gz', size: 66154913,
    sha256: '7f6b9a51be94ab88340c96d124eb11a9013ef2fd02f0fc857232a14e02391dcf',
  },
}

export function doubaoPaths(os, arch, home, local) {
  const win = os === 'win32'
  const path = win ? win32 : posix
  const data = win ? local || path.join(home, 'AppData', 'Local') :
    os === 'darwin' ? path.join(home, 'Library', 'Application Support') : path.join(home, '.local', 'share')
  const binary = win ? 'doubao.exe' : 'doubao'
  const native = path.join(data, 'doubao_cli', 'app', 'current', binary)
  const release = releases[os + '-' + arch]
  if (!release) return { native }
  const root = 'doubao-cli-' + version + '-' + release.target
  const managed = path.join(data, '绘本搭子', 'assistants', root, binary)
  return { native, managed, root, release }
}

export const doubao = doubaoPaths(process.platform, process.arch, homedir(), process.env.LOCALAPPDATA)

// 只从官方固定下载地址收取完整安装包，先校验再解压。外部请求不能指定地址、文件名或可执行程序。
export async function downloadPackage(response, file, release, signal, report) {
  if (!response.ok || !response.body) throw Error('download')
  const hash = createHash('sha256')
  let bytes = 0, progress = -1
  await pipeline(response.body, async function* (source) {
    for await (const chunk of source) {
      bytes += chunk.byteLength
      if (bytes > release.size) throw Error('size')
      hash.update(chunk)
      const percent = Math.floor(100 * bytes / release.size)
      if (percent !== progress) report({ percent: progress = percent })
      yield chunk
    }
  }, createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal })
  if (bytes !== release.size || hash.digest('hex') !== release.sha256) throw Error('checksum')
}

export function checkPackageEntries(list, root) {
  const paths = list.trim().split(/\r?\n/)
  if (!paths.length || paths.some(p => !p.startsWith(root + '/') || /[\\:\0]/.test(p) ||
    p.split('/').some(part => part === '..' || part === '.'))) throw Error('archive')
}

export async function installDoubao(signal, report) {
  const { release, root, managed } = doubao
  if (!release) throw Error('platform')
  const destination = dirname(managed)
  const parent = dirname(destination)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  if (!(await lstat(parent)).isDirectory()) throw Error('folder')
  const tmp = await mkdtemp(join(parent, '.download-'))
  try {
    const file = join(tmp, 'archive')
    const response = await fetch('https://lf-flow-web-cdn.doubao.com/obj/flow-doubao/doubao_cli/' + version + '/' + release.file,
      { signal, redirect: 'error' })
    await downloadPackage(response, file, release, signal, report)
    report({ unpacking: true })
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : '/usr/bin/tar'
    const run = (...args) => execute(tar, args, { signal, windowsHide: true, cwd: tmp, timeout: 120000 })
    checkPackageEntries((await run('-tf', file)).stdout, root)
    if ((await run('-tvf', file)).stdout.trim().split(/\r?\n/).some(line => !/^[-d]/.test(line))) throw Error('entry')
    await run('-xf', file, '-C', tmp)
    const staged = join(tmp, root)
    const manifest = JSON.parse(await readFile(join(staged, 'manifest.json'), 'utf8'))
    if (manifest.schema_version !== 1 || manifest.version !== version || manifest.target !== release.target ||
        manifest.entrypoint !== (process.platform === 'win32' ? 'doubao.exe' : 'doubao') ||
        !(await lstat(join(staged, manifest.entrypoint))).isFile() ||
        !(await lstat(join(staged, 'resources', 'js_app', 'cli-manifest.json'))).isFile()) throw Error('manifest')
    signal.throwIfAborted()
    await rename(staged, destination)
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 5 })
  }
}
