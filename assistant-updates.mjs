import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { isQoder, qoderChannels, releases } from './assistant-releases.mjs'
import { isStableVersion, isUpgrade } from './updates.mjs'

const names = { buddy: '@tencent-ai/codebuddy-code', doubao: '@bytedance/doubao-cli', qoder: '@qoder-ai/qodercli' }
export const supportsUpdates = id => isQoder(id) || (typeof id === 'string' && Object.hasOwn(names, id))
const registry = 'https://registry.npmjs.org/'
const requireValid = ok => { if (!ok) throw Error('manifest') }

// 只在用户点「检查更新」时请求小型清单。版本和地址都由本机校验，不执行安装脚本。
async function metadata(request, url, signal) {
  const r = await request(url, { signal, cache: 'no-store', redirect: 'error' })
  if (r.status !== 200 || !r.body) {
    await r.body?.cancel()
    throw Error('metadata')
  }
  const chunks = []
  let size = 0
  for await (const chunk of r.body) {
    size += chunk.length
    requireValid(size <= 512 * 1024)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// 豆包把平台清单放在很小的 npm 包内。校验整个包后只在内存里读取这一份普通文件。
function doubaoManifest(bytes, integrity) {
  requireValid('sha512-' + createHash('sha512').update(bytes).digest('base64') === integrity)
  const tar = gunzipSync(bytes, { maxOutputLength: 2 * 1024 * 1024 })
  let manifest
  for (let pos = 0; pos + 512 <= tar.length && tar[pos];) {
    const name = tar.toString('utf8', pos, pos + 100).split('\0')[0]
    const octal = tar.toString('ascii', pos + 124, pos + 136).replace(/[\0 ]+$/, '')
    requireValid(/^[0-7]+$/.test(octal))
    const size = parseInt(octal, 8)
    const start = pos + 512
    requireValid(start + size <= tar.length)
    if (name === 'package/artifacts.json') {
      requireValid(!manifest && [0, 48].includes(tar[pos + 156]) && !tar[pos + 345])
      manifest = JSON.parse(tar.toString('utf8', start, start + size))
    }
    pos = start + Math.ceil(size / 512) * 512
  }
  return manifest
}

export async function latestAssistantRelease(id, platform, cancel, request = fetch) {
  cancel.throwIfAborted()
  const pin = supportsUpdates(id) && releases[id]?.[platform]
  requireValid(pin?.url && pin.sha256)
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(30000)])
  const read = url => metadata(request, url, signal)
  const json = async url => JSON.parse((await read(url)).toString('utf8'))
  const cn = id === 'qoder-cn'
  const info = await json(cn ? qoderChannels[id].base + '/channels/manifest.json' : registry + names[id] + '/latest')
  const version = cn ? info.latest : info.version
  const { dist } = info
  requireValid((cn || info.name === names[id]) && isStableVersion(version))
  if (version === pin.version) return pin
  requireValid(isUpgrade(version, pin.version))

  // 限制为打包时核对过的主机、目录和平台文件名。即使远端清单包含不同的 URL 也不跟随。
  const url = pin.url.replaceAll(pin.version, version)
  const root = pin.root?.replace(pin.version, version)
  let sha256
  if (id === 'buddy') {
    const folder = url.slice(0, url.lastIndexOf('/') + 1)
    const rows = (await read(folder + 'checksums.txt')).toString('utf8').split(/\r?\n/)
      .filter(line => line.endsWith('  ' + url.slice(folder.length)))
    requireValid(rows.length === 1)
    sha256 = rows[0].slice(0, 64)
    requireValid(rows[0] === sha256 + '  ' + url.slice(folder.length))
  } else if (isQoder(id)) {
    const [os, arch] = platform.split('-')
    const manifest = await json(qoderChannels[id].base + '/channels/' + version + '/manifest.json')
    requireValid(manifest.latest === version && Array.isArray(manifest.files))
    const matches = manifest.files.filter(file => file.url === url &&
      file.os === (os === 'win32' ? 'windows' : os) && file.arch === (arch === 'x64' ? 'amd64' : arch))
    requireValid(matches.length === 1)
    const file = matches[0]
    if (os === 'win32' && file.min_windows_build != null)
      requireValid(Number.isSafeInteger(file.min_windows_build) && file.min_windows_build <= 17763)
    sha256 = file.sha256
  } else {
    const archive = registry + names.doubao + '/-/doubao-cli-' + version + '.tgz'
    requireValid(dist?.tarball === archive)
    const manifest = doubaoManifest(await read(archive), dist.integrity)
    const file = manifest?.platforms?.[platform]
    requireValid(manifest?.version === version && file?.url === url && file.root === root)
    sha256 = file.sha256
  }
  requireValid(typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256))
  const head = await request(url, { method: 'HEAD', signal, cache: 'no-store', redirect: 'error' })
  const size = Number(head.headers.get('content-length'))
  requireValid(head.status === 200 && Number.isSafeInteger(size) && size > 0 && size <= 512 * 1024 * 1024)
  return { version, url, size, sha256, ...(root ? { root } : {}) }
}
