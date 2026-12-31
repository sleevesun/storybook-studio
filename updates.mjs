import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import app from './package.json' with { type: 'json' }

const site = 'https://huiben.chordsun.com'
const github = 'https://api.github.com/repos/sleevesun/storybook-studio/releases/tags/'
const releases = 'https://github.com/sleevesun/storybook-studio/releases/'
const maxSize = 512 * 1024 * 1024
const interval = 12 * 60 * 60 * 1000
const stable = v => typeof v === 'string' && /^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(v)
export { stable as isStableVersion }
export class UpdateError extends Error {}

export function isUpgrade(latest, current) {
  if (!stable(latest) || !stable(current)) throw new UpdateError('无法识别正式版本号，请稍后再检查。')
  const next = latest.split('.').map(Number), old = current.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (next[i] !== old[i]) return next[i] > old[i]
  return false
}

async function requestInfo(request, url, signal) {
  return request(url, {
    redirect: 'error', cache: 'no-store', headers: { Accept: 'application/json', 'User-Agent': 'Storybook-Studio' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  })
}

async function readInfo(response, limit = 256 * 1024) {
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel()
    throw new UpdateError('暂时无法获取版本信息，请稍后重试。')
  }
  const buffers = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > limit) throw new UpdateError('版本信息异常，已停止检查。')
    buffers.push(chunk)
  }
  return Buffer.concat(buffers).toString('utf8')
}

// 使用已有的官网只读版本索引。版本、平台和文件名严格匹配，不接受索引或网页指定的下载地址。
export function readRelease(index, current, platform) {
  const version = index?.['dist-tags']?.latest
  if (index?.name !== 'huibendazi' || !stable(version) || index.versions?.[version]?.version !== version)
    throw new UpdateError('官网的版本信息不完整，请稍后再试。')
  if (!isUpgrade(version, current)) return null
  const info = index.studio?.version === version ? index.studio : {}
  const notes = Array.isArray(info.notes)
    ? info.notes.filter(line => typeof line === 'string' && line.trim()).slice(0, 6).map(line => line.slice(0, 180))
    : []
  if (!platform) return { version, notes }
  const file = info.assets?.[platform]
  if (!file || !Number.isSafeInteger(file.bytes) || file.bytes < 1 || file.bytes > maxSize ||
      typeof file.sha256 !== 'string' || !/^[\da-f]{64}$/.test(file.sha256))
    throw new UpdateError('这个机型的新版安装包还没准备好，请稍后再试。')
  const name = 'Storybook-Studio-v' + version + '-' + platform + '.zip'
  return { version, notes, name, size: file.bytes, sha256: file.sha256 }
}

// GitHub API 限流或无法连接时，仍需从同一仓库的最新正式发布独立核对。
// 只允许清单经指定版本跳到 GitHub 附件站，安装包本身始终从官网直连下载。
async function verifyLatestList(request, { name, sha256, version }, signal) {
  const options = { cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) }
  async function location(url) {
    const response = await request(url, { ...options, redirect: 'manual' })
    await response.body?.cancel()
    return response.status === 302 && response.headers.get('location')
  }
  const expected = releases + 'download/v' + version + '/SHA256SUMS.txt'
  if (await location(releases + 'latest/download/SHA256SUMS.txt') !== expected) return false
  const link = await location(expected)
  if (!link) return false
  const target = new URL(link)
  if (target.origin !== 'https://release-assets.githubusercontent.com' || target.username || target.password ||
      !target.pathname.startsWith('/github-production-release-asset/')) return false
  const text = await readInfo(await request(target.href, { ...options, redirect: 'error' }), 16 * 1024)
  const matches = text.split(/\r?\n/).filter(line => line.endsWith('  ' + name))
  return matches.length === 1 && matches[0] === sha256 + '  ' + name
}

async function verifyPublication(request, release, signal) {
  const { name, size, sha256, version } = release
  const tag = 'v' + version
  const response = await requestInfo(request, github + tag, signal).catch(() => null)
  signal.throwIfAborted()
  if (!response || response.status === 429 ||
      (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
    await response?.body?.cancel()
    return verifyLatestList(request, release, signal)
  }
  const published = JSON.parse(await readInfo(response))
  const asset = published?.assets?.find?.(a => a.name === name)
  return published?.tag_name === tag && published.draft === false && published.prerelease === false &&
    asset?.state === 'uploaded' && asset.size === size && asset.digest === 'sha256:' + sha256
}

async function download(request, release, path, signal, report) {
  const { name, size, sha256, version } = release
  const tag = 'v' + version
  const verified = await verifyPublication(request, release, signal).catch(() => {
    throw new UpdateError('暂时连不上 GitHub 核对安装包，请检查网络后重试。')
  })
  if (!verified)
    throw new UpdateError('安装包与正式发布记录不一致，已停止下载。请稍后重新检查。')
  const timeout = AbortSignal.timeout(15 * 60 * 1000)
  const combined = AbortSignal.any([signal, timeout])
  const response = await request(site + '/releases/' + tag + '/' + name, { redirect: 'error', signal: combined })
  if (response.status !== 200 || !response.body) throw new UpdateError('未能下载安装包，请稍后再试。')
  const length = response.headers.get('content-length')
  if (length && Number(length) !== size) {
    await response.body.cancel()
    throw new UpdateError('安装包大小不符，已停止下载。')
  }
  const hash = createHash('sha256')
  let count = 0
  await pipeline(response.body, async function* (source) {
    for await (const chunk of source) {
      count += chunk.length
      if (count > size) throw new UpdateError('安装包超出预计大小，已停止下载。')
      hash.update(chunk)
      report(count)
      yield chunk
    }
  }, createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal: combined })
  if (count !== size || hash.digest('hex') !== sha256)
    throw new UpdateError('安装包校验未通过，当前版本未变。请重新下载。')
}

function explain(e, fallback) {
  if (e instanceof UpdateError) return e.message
  if (['ENOSPC','EDQUOT'].includes(e?.code)) return '磁盘空间不足，请腾出空间再试。'
  if (['EACCES','EPERM','EROFS'].includes(e?.code)) return '无法写入应用所在目录。请把应用移到可写的位置再试。'
  return fallback
}

export function createUpdater({ current = app.version, desktop, request = fetch, cli = app.name === 'huibendazi' } = {}) {
  const channel = desktop ? 'desktop' : cli ? 'cli' : 'source'
  let automatic = channel !== 'source'
  let phase = 'idle', error = '', latest, received = 0, lastCheck = 0, reminder
  let job, folder, result = ''
  function describe() {
    return {
      current, channel, automatic, phase, result, error, checkedAt: lastCheck,
      latest: latest?.version || '', notes: latest?.notes || [], total: latest?.size || 0, received,
      remind: !!latest && (reminder?.version !== latest.version || Date.now() >= reminder.until),
    }
  }
  async function clearFiles() {
    const own = folder
    folder = undefined
    received = 0
    if (own) await rm(own, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
  async function setReminder(shelf, value) {
    if (shelf) await shelf.writeConfig({ updateReminder: value })
    reminder = value
  }
  async function check(signal, shelf, manual = false) {
    phase = 'checking'
    error = ''
    try {
      const index = JSON.parse(await readInfo(await requestInfo(request, site + '/huibendazi', signal)))
      const next = readRelease(index, current, desktop?.platform)
      if (reminder && (manual || next?.version !== reminder.version || Date.now() >= reminder.until))
        await setReminder(shelf, null)
      latest = next
      lastCheck = Date.now()
      phase = latest ? 'available' : 'current'
    } catch (e) {
      error = explain(e, '暂时无法连接官网，请检查网络后重试。')
      phase = latest ? 'available' : 'idle'
    }
  }
  async function getPackage(signal, shelf) {
    phase = 'downloading'
    error = ''
    try {
      if (reminder) await setReminder(shelf, null)
      folder = await mkdtemp(join(tmpdir(), 'huibendazi-download-'))
      await download(request, latest, join(folder, 'update.zip'), signal, n => { received = n })
      signal.throwIfAborted()
      phase = 'ready'
    } catch (e) {
      await clearFiles()
      if (!signal.aborted) error = explain(e, '下载中断，请检查网络后重试。')
      phase = 'available'
    }
  }
  function start(work, ...args) {
    const controller = new AbortController()
    const done = work(controller.signal, ...args).finally(() => { job = null })
    job = { controller, done }
  }
  async function act({ action, version, enabled }, shelf) {
    if (phase === 'installing') throw new UpdateError('正在安装新版，请稍候。')
    if (action === 'receipt') {
      // 只有真正打开工作台的窗口领取一次启动消息，状态探测和托盘检查不消耗它。
      const receipt = { current, result }
      result = ''
      return receipt
    }
    if (action === 'automatic' && channel !== 'source' && typeof enabled === 'boolean') {
      await shelf.writeConfig({ autoCheckUpdates: enabled })
      automatic = enabled
      if (enabled && !job && ['idle', 'current', 'available'].includes(phase)) start(check, shelf)
    } else if (action === 'check' || action === 'auto') {
      if (!job && phase !== 'ready' && (action === 'check' || (automatic && Date.now() - lastCheck >= interval)))
        start(check, shelf, action === 'check')
    } else if (action === 'later' && phase === 'available' && latest?.version === version) {
      await setReminder(shelf, { version, until: Date.now() + interval })
    } else if (desktop && latest && (version === latest.version || (action === 'cancel' && !version))) {
      if (action === 'cancel' && phase === 'downloading') {
        job.controller.abort()
        await job.done
      } else if (action === 'cancel' && ['available', 'ready'].includes(phase)) {
        return describe()
      } else if (action === 'download' && ['downloading', 'ready'].includes(phase)) {
        // 多个窗口或快速连点共用同一次下载，不能让第二次请求打断第一个窗口的进度。
        return describe()
      } else if (action === 'download' && phase === 'available' && !job) start(getPackage, shelf)
      else if (action === 'install' && phase === 'ready' && !job) {
        phase = 'installing'
        error = ''
        try {
          await desktop.install(join(folder, 'update.zip'), latest, shelf)
          await clearFiles()
        } catch (e) {
          await clearFiles()
          error = explain(e, '无法准备新版，当前应用和书库未变。请重新下载。')
          phase = 'available'
        }
      } else throw new UpdateError('请先检查更新并下载匹配的安装包。')
    } else throw new UpdateError('请先检查更新，再从本机工作台操作。')
    return describe()
  }
  return {
    describe, act,
    started(value) { result = value },
    configure(cfg) {
      automatic = channel !== 'source' && cfg.autoCheckUpdates !== false
      const saved = cfg.updateReminder
      reminder = stable(saved?.version) && Number.isSafeInteger(saved.until) &&
        saved.until > Date.now() && saved.until <= Date.now() + interval ? saved : null
    },
    close() {
      if (job) {
        job.controller.abort()
        return job.done
      }
      if (phase !== 'installing') return clearFiles()
    },
  }
}
