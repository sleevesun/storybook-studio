import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFile, realpath } from 'node:fs/promises'
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { networkInterfaces, platform } from 'node:os'
import { spawn } from 'node:child_process'
import { prepare } from './lessons.mjs'
import { configuration, modelRequest } from './providers.mjs'
import { tools, apis, catalog, candidates, ServiceError, executable } from './catalog.mjs'
import { checkTool as inspectTool, checkAccount as inspectAccount, runtimeStamp as identifyRuntime,
  runReadiness, completeEnglishLesson, matchesLesson } from './readiness.mjs'
import { verifyVision } from './vision.mjs'
import { localEndpoint } from './endpoints.mjs'
import { ShelfError, ShelfConflict, createShelf, formatBookMarkdown, validBookId, validImageFile } from './shelf.mjs'
import { ttsProviders, validateTTSConfig, synthesizeSpeech } from './tts.mjs'
import { qrSvg } from './qr.mjs'

function errorText(e, path) {
  if (e instanceof ServiceError || e instanceof ShelfError) return e.message
  if (e?.code === 'ENOSPC' || e?.code === 'EDQUOT') return '磁盘空间不足，请腾出空间后重新保存。'
  if (['EACCES', 'EPERM', 'EROFS'].includes(e?.code)) return '无法读写本地文件，请检查文件夹权限或文件是否被占用。'
  if (path.startsWith('/api/shelf/') || e?.syscall) return '无法读写本地文件，请检查书库位置和磁盘空间。'
  if (path.startsWith('/api/tts')) return '语音服务暂时不可用，请检查语音设置和网络。'
  if (e?.name === 'TimeoutError') return '服务响应超时，请检查工具的登录状态和网络。'
  if (path === '/api/provider') return '模型检测未完成，请检查模型配置和连接。'
  if (path === '/api/prepare') return '生成未完成，请检查模型连接或稍后重试。'
  return '操作未完成，请重试。'
}

async function rawBody(req, max) {
  let n = 0
  const chunks = []
  for await (const b of req) {
    n += b.length
    if (n > max) throw new ServiceError('文件过大，请减少图片数量再试。')
    chunks.push(b)
  }
  return Buffer.concat(chunks)
}

async function jsonBody(req, max) {
  const buf = await rawBody(req, max)
  try {
    const v = JSON.parse(buf.toString('utf8'))
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch {}
  throw new ServiceError('无法读取请求，请刷新后重试。')
}

const types = {
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  html: 'text/html',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
}

const modelSignature = (c) =>
  c.provider + '|' + c.model + (c.endpoint ? '|' + createHash('sha256').update(c.endpoint).digest('hex').slice(0, 12) : '')

const needsKey = (c) => Boolean(apis[c.provider] && !(c.provider === 'custom' && localEndpoint(c.endpoint)))

const describe = (c, isLocal = true, shelfPath = '') => ({
  app: 'storybook-studio',
  provider: c.provider,
  model: c.model,
  name: (tools[c.provider] || apis[c.provider])?.name || '未选择',
  endpoint: isLocal && c.provider === 'custom' ? c.endpoint : undefined,
  signature: isLocal ? modelSignature(c) : undefined,
  requiresKey: needsKey(c),
  hasKey: Boolean(c.key),
  verification: c.verified ? 'verified' : c.verification || 'untested',
  visionReady: Boolean(c.verified && (!needsKey(c) || c.key)),
  isLocal,
  platform: platform(),
  shelfPath: isLocal ? shelfPath : '',
})

const describeTTS = (c, isLocal = true) => ({
  provider: c.provider,
  name: ttsProviders[c.provider]?.name || ttsProviders.system.name,
  voice: c.voice || '',
  region: c.region || '',
  model: c.model || '',
  endpoint: isLocal ? c.endpoint || '' : undefined,
  requiresKey: Boolean(ttsProviders[c.provider]?.requiresKey),
  hasKey: Boolean(c.key),
  ready: c.provider === 'system' || !ttsProviders[c.provider]?.requiresKey || Boolean(c.key),
  providers: Object.values(ttsProviders),
})

const same = (a, b) =>
  a.provider === b.provider && a.model === b.model && a.endpoint === b.endpoint && a.key === b.key

function lanIPs() {
  const nets = networkInterfaces()
  const ips = []
  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push({ ip: info.address, name })
      }
    }
  }
  // Prefer typical Wi-Fi / LAN subnets (192.168.*, 10.*, 172.16-31.*)
  ips.sort((a, b) => {
    const score = (ip) =>
      ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(?:1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3
    return score(a.ip) - score(b.ip)
  })
  return ips.map((x) => x.ip)
}

function parseCookies(header) {
  const out = {}
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim())
  }
  return out
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''))
  const bb = Buffer.from(String(b || ''))
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

function openFolderInOS(dir) {
  const p = platform()
  if (p === 'darwin') {
    spawn('/usr/bin/open', [dir], { detached: true, stdio: 'ignore' }).unref()
  } else if (p === 'win32') {
    spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  } else {
    spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' }).unref()
  }
}

const pairPageHtml = (error = '') => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
<title>绘本搭子 · 连接电脑书库</title>
<style>
  :root{font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;background:#f8f8f5;color:#2b2a27}
  @media(prefers-color-scheme:dark){:root{background:#1c1c1a;color:#f7f5eb}.card{background:#262624;border-color:#3c3c38}input{background:#1c1c1a;color:#f7f5eb;border-color:#4b4b46}}
  body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px}
  .card{width:min(380px,100%);background:#fff;border:1px solid #e9e8e3;border-radius:20px;padding:28px 24px;box-shadow:0 8px 30px #00000010;text-align:center}
  h1{margin:0 0 8px;font-size:22px}
  p{margin:0 0 20px;font-size:14px;line-height:1.6;color:#676862}
  input{width:100%;box-sizing:border-box;font-size:24px;letter-spacing:.35em;text-align:center;padding:12px 14px;border-radius:12px;border:1px solid #d9d8d0;background:#f8f8f5;margin-bottom:14px}
  button{width:100%;min-height:48px;border:0;border-radius:12px;background:#c9431f;color:#fff;font-size:16px;font-weight:600;cursor:pointer}
  .err{color:#c9431f;font-size:13px;margin-bottom:12px}
</style>
</head>
<body>
  <form class="card" method="POST" action="/api/lan/pair">
    <h1>连接绘本搭子</h1>
    <p>请输入电脑端「手机 / Pad 陪读」界面显示的 6 位配对码，或直接扫描电脑上的二维码。</p>
    ${error ? `<div class="err">${error}</div>` : ''}
    <input name="pin" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" placeholder="000000" required autofocus />
    <button type="submit">进入绘本馆陪读</button>
  </form>
</body>
</html>`

// 使用书库原图核对续跑。浏览器重绘同一张图时，JPEG 编码结果可能有细微差异。
async function shelfImageIds(shelf, data, signal) {
  if (!validBookId(data.bookId) || !data.bookId.startsWith('local-') || !Array.isArray(data.pageIds)) return null
  const book = await shelf.getBook(data.bookId)
  if (!book || book.pages.length !== data.images.length || book.pages.length !== data.pageIds.length) return null
  const ids = []
  for (const [i, page] of book.pages.entries()) {
    signal.throwIfAborted()
    if (page.pageId !== data.pageIds[i]?.[0] || (page.turn || 0) !== data.pageIds[i]?.[1]) {
      throw new ServiceError('书页顺序或方向有变化，请重新打开绘本。')
    }
    if (!page.stored?.file) return null
    const original = await shelf.readPageImage(book.id, page.stored.file)
    if (!original) throw new ServiceError('找不到第 ' + (i + 1) + ' 页原图，请检查本地书库。')
    ids.push(createHash('sha256').update(original.data).digest('hex'))
  }
  return ids
}

export function studio({
  invoke = modelRequest,
  verify = verifyVision,
  checkTool = inspectTool,
  checkAccount = inspectAccount,
  runtimeStamp = identifyRuntime,
  synthesize = synthesizeSpeech,
  initial = { provider: 'codex', model: tools.codex.models[0] },
  shelf: providedShelf,
  shelfDir,
  configDir,
  persistConfig = false,
  lanPort = Number(process.env.LAN_PORT || 47632),
} = {}) {
  const shelf = providedShelf || createShelf({ shelfDir, configDir })
  let config = { ...initial }
  let ttsConfig = { provider: 'system', voice: '', region: '', model: '', endpoint: '', key: '' }
  const verifiedSet = new Set()
  // 旧版 verifiedModels 只证明识图。备课实测单独记录，不复用 API 凭据之间的结论。
  let lessonChecks = [], apiCheck = null, pendingLesson = null
  let task = null

  // LAN companion server state
  let lanServer = null
  let lanPin = String(randomInt(100000, 1000000))
  let lanSession = randomBytes(24).toString('hex')
  let lanActivePort = 0

  async function hydratePersistedConfig() {
    if (!persistConfig) return
    const cfg = await shelf.readConfig()
    verifiedSet.clear()
    apiCheck = null
    lessonChecks = (cfg.lessonChecks || []).filter(r => Object.hasOwn(tools, r.provider))
    // 1.0.0 中跳过检测也写入了通过名单，升级后只信任新版的真实检测结果。
    if (cfg.verificationVersion === 2) {
      for (const sig of cfg.verifiedModels) verifiedSet.add(sig)
    }
    if (Object.hasOwn(ttsProviders, cfg.tts.provider) && (cfg.tts.provider !== 'custom' || cfg.tts.endpoint)) {
      ttsConfig = { ...ttsConfig, ...cfg.tts }
    }
    const choice = cfg.choice || process.env.STUDIO_LEGACY_CHOICE || process.env.STUDIO_CHOICE || ''
    const [provider, model, extra] = choice.split('|')
    if (extra == null && (Object.hasOwn(tools, provider) || Object.hasOwn(apis, provider)) &&
        model && /^[a-zA-Z0-9._:@/+-]+$/.test(model)) {
      config = { provider, model }
      if (provider === 'custom') config.endpoint = cfg.endpoint
      else if (apis[provider]) config.endpoint = apis[provider].url
    }
    const known = verifiedSet.has(modelSignature(config)) || !!(await lastCheck(config))
    config.verified = known
    config.verification = known ? 'verified'
      : cfg.verificationVersion === 2 && ['skipped', 'failed'].includes(cfg.verification) ? cfg.verification : 'untested'
  }

  async function lastCheck(c) {
    if (apis[c.provider]) return same(c, config) ? apiCheck : null
    const record = lessonChecks.find(r => r.provider === c.provider && r.model === c.model)
    return record && record.stamp === await runtimeStamp(c) ? record : null
  }

  async function statusForClient(isLocal) {
    const current = config
    const dir = isLocal ? await shelf.getShelfDir().catch(() => '') : ''
    const status = describe(current, isLocal, dir)
    const check = status.visionReady && await lastCheck(current)
    return { ...status, ready: !!check, checkedAt: check?.checkedAt || null }
  }

  async function checkedCatalog() {
    const list = await catalog()
    await Promise.all(list.local.map(async item => {
      const matches = lessonChecks.filter(r => r.provider === item.id)
      if (matches.length && item.availability === 'cli') {
        const stamp = await runtimeStamp({ provider: item.id })
        item.checked = matches.filter(r => r.stamp === stamp).map(({ model, checkedAt }) => ({ model, checkedAt }))
      }
    }))
    return list
  }

  function recordsWithout(c) {
    return lessonChecks.filter(r => r.provider !== c.provider || r.model !== c.model)
  }

  async function rememberChoice(c, verification, check = null) {
    const next = { ...c, verification, verified: verification === 'verified' }
    const signature = modelSignature(next)
    const updated = new Set(verifiedSet)
    updated.delete(signature)
    if (next.verified) updated.add(signature)
    const verifiedModels = [...updated].slice(-64)
    const checks = recordsWithout(c)
    if (check && tools[c.provider]) checks.push(check)
    const savedChecks = checks.slice(-64)
    if (persistConfig) {
      await shelf.writeConfig({
        choice: next.provider + '|' + next.model,
        endpoint: next.provider === 'custom' ? next.endpoint : '',
        verification,
        verificationVersion: 2,
        verifiedModels,
        lessonChecks: savedChecks,
      })
    }
    verifiedSet.clear()
    for (const sig of verifiedModels) verifiedSet.add(sig)
    lessonChecks = savedChecks
    apiCheck = apis[c.provider] ? check : null
    pendingLesson = null
    config = next
  }

  async function invalidate(candidate, visionPassed = false) {
    // 同一服务的新密钥未通过时，原来正在使用的密钥和状态仍然有效。
    if (apis[candidate.provider] && !same(config, candidate)) return
    lessonChecks = recordsWithout(candidate)
    const sig = modelSignature(candidate)
    if (!visionPassed) verifiedSet.delete(sig)
    if (same(config, candidate)) {
      apiCheck = null
      const state = visionPassed ? 'verified' : 'failed'
      config = { ...config, verified: visionPassed, verification: state }
      await rememberChoice(config, state)
    } else if (persistConfig) {
      await shelf.writeConfig({ verifiedModels: [...verifiedSet], lessonChecks })
    }
  }

  async function runVerification(candidate, signal, report) {
    let check = null
    try {
      if (report) {
        const stamp = await runtimeStamp(candidate)
        await runReadiness({ candidate, signal, invoke, verify, shelf, tool: checkTool, account: checkAccount, report })
        if (!stamp || stamp !== await runtimeStamp(candidate))
          throw new ServiceError('本机工具在检测期间发生了变化，请重新检测。', 'tool')
        check = { provider: candidate.provider, model: candidate.model, stamp, checkedAt: Date.now() }
      } else {
        await verify(request => invoke(request, candidate), signal, candidate)
      }
      signal.throwIfAborted()
    } catch (e) {
      if (!signal.aborted) await invalidate(candidate, e.stage === 'lesson')
      throw e
    }
    await rememberChoice(candidate, 'verified', check)
    if (check) report({ stage: 'lesson', status: 'passed' })
  }

  // 旧版只验过图的模型，正式完成整本英文备课且同一份讲稿确实落盘时也可升级。
  async function confirmLesson(saved) {
    const pending = pendingLesson
    if (!pending || pending.bookId !== saved.id || config !== pending.selected ||
        pending.scope !== shelf.status().shelfId || !matchesLesson(saved, pending.result)) return
    const disk = await shelf.getBook(saved.id)
    const stamp = await runtimeStamp(pending.selected)
    if (!stamp || stamp !== pending.stamp || !matchesLesson(disk, pending.result) ||
        pending !== pendingLesson || config !== pending.selected || task) return
    pendingLesson = null
    const check = { provider: config.provider, model: config.model, checkedAt: Date.now(), stamp }
    if (apis[config.provider]) apiCheck = check
    else {
      lessonChecks = [...recordsWithout(config), check].slice(-64)
      if (persistConfig) await shelf.writeConfig({ lessonChecks })
    }
  }

  function lanInfo() {
    const enabled = Boolean(lanServer && lanActivePort)
    const ips = enabled ? lanIPs() : []
    const urls = ips.map((ip) => `http://${ip}:${lanActivePort}`)
    const primaryUrl = urls[0] ? `${urls[0]}/?pair=${lanPin}` : ''
    return {
      enabled,
      port: lanActivePort,
      pin: enabled ? lanPin : '',
      urls,
      pairUrl: primaryUrl,
      qrSvg: primaryUrl ? qrSvg(primaryUrl) : '',
    }
  }

  async function startLan() {
    if (lanServer) return lanInfo()
    lanPin = String(randomInt(100000, 1000000))
    lanSession = randomBytes(24).toString('hex')
    const srv = createServer((req, res) => handleRequest(req, res, false))
    const tryListen = (port) =>
      new Promise((resolve, reject) => {
        const onErr = (err) => {
          srv.off('listening', onOk)
          reject(err)
        }
        const onOk = () => {
          srv.off('error', onErr)
          resolve(srv.address().port)
        }
        srv.once('error', onErr)
        srv.once('listening', onOk)
        srv.listen(port, '0.0.0.0')
      })
    try {
      lanActivePort = await tryListen(lanPort)
    } catch {
      lanActivePort = await tryListen(0)
    }
    lanServer = srv
    if (persistConfig) await shelf.writeConfig({ lanEnabled: true }).catch(() => {})
    return lanInfo()
  }

  async function stopLan(persist = true) {
    if (lanServer) {
      const srv = lanServer
      lanServer = null
      lanActivePort = 0
      srv.close()
      srv.closeAllConnections?.()
    }
    if (persist && persistConfig) await shelf.writeConfig({ lanEnabled: false }).catch(() => {})
    return lanInfo()
  }

  async function handleRequest(req, res, isLocal) {
    let path = ''
    const localPort = req.socket.localPort
    const base = isLocal ? '127.0.0.1:' + localPort : String(req.headers.host || '')
    const headers = {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'none'; connect-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    }
    function send(status, body, type = 'application/json', extraHeaders = {}) {
      res.writeHead(status, { ...headers, 'Content-Type': type + '; charset=utf-8', ...extraHeaders })
      res.end(Buffer.isBuffer(body) ? body : typeof body === 'string' && type !== 'application/json' ? body : JSON.stringify(body))
    }
    const emit = (event) => {
      if (!res.destroyed) res.write(JSON.stringify(event) + '\n')
    }

    try {
      if (isLocal) {
        if (req.headers.host !== '127.0.0.1:' + localPort || (req.headers['sec-fetch-site'] === 'cross-site' && req.method !== 'GET')) {
          return send(403, { error: '仅限本机工作台。' })
        }
      } else {
        if (!base || !base.endsWith(':' + localPort) || (req.headers['sec-fetch-site'] === 'cross-site' && req.method !== 'GET')) {
          return send(403, { error: '请求来源不受信任。' })
        }
      }

      const urlObj = new URL(req.url, 'http://' + (base || '127.0.0.1'))
      path = urlObj.pathname

      // LAN pairing & cookie authentication
      if (!isLocal) {
        if (req.method === 'GET' && path === '/' && urlObj.searchParams.has('pair')) {
          const pin = urlObj.searchParams.get('pair') || ''
          if (safeEqual(pin, lanPin)) {
            res.writeHead(302, {
              ...headers,
              Location: '/',
              'Set-Cookie': `studio_lan=${lanSession}; HttpOnly; SameSite=Lax; Path=/`,
            })
            return res.end()
          }
          return send(403, pairPageHtml('二维码已过期或配对码不正确，请重新扫描。'), 'text/html')
        }
        if (req.method === 'POST' && path === '/api/lan/pair') {
          const raw = (await rawBody(req, 2048)).toString('utf8')
          let pin = ''
          if (req.headers['content-type']?.includes('application/json')) {
            try {
              pin = String(JSON.parse(raw).pin || '').trim()
            } catch {}
          } else {
            pin = String(new URLSearchParams(raw).get('pin') || '').trim()
          }
          if (!safeEqual(pin, lanPin)) {
            if (req.headers['content-type']?.includes('application/json')) {
              return send(403, { error: '配对码不正确，请核对电脑端显示的 6 位数字。' })
            }
            return send(403, pairPageHtml('配对码不正确，请核对电脑端显示的 6 位数字。'), 'text/html')
          }
          const cookie = `studio_lan=${lanSession}; HttpOnly; SameSite=Lax; Path=/`
          if (req.headers['content-type']?.includes('application/json')) {
            return send(200, { ok: true }, 'application/json', { 'Set-Cookie': cookie })
          }
          res.writeHead(302, { ...headers, Location: '/', 'Set-Cookie': cookie })
          return res.end()
        }
        const cookies = parseCookies(req.headers.cookie)
        const paired = safeEqual(cookies.studio_lan, lanSession)
        if (!paired) {
          if (path === '/' && req.method === 'GET') {
            return send(200, pairPageHtml(), 'text/html')
          }
          if (path === '/favicon.ico') return send(204, '', 'text/plain')
          return send(401, { error: '请先输入电脑端配对码。' })
        }
      }

      // GET routes
      if (req.method === 'GET') {
        if (path === '/api/status') {
          return send(200, await statusForClient(isLocal))
        }
        if (path === '/api/tts/status') {
          return send(200, describeTTS(ttsConfig, isLocal))
        }
        if (path === '/api/lan') {
          if (!isLocal) return send(403, { error: '仅限在电脑端管理手机/Pad 连接。' })
          return send(200, lanInfo())
        }
        if (path === '/api/catalog') {
          if (!isLocal) return send(403, { error: '仅限在电脑端配置备课模型。' })
          return send(200, await checkedCatalog())
        }
        if (path.startsWith('/api/models/')) {
          if (!isLocal) return send(403, { error: '仅限在电脑端检测本机工具。' })
          const id = path.slice('/api/models/'.length)
          if (!Object.hasOwn(tools, id)) return send(404, {})
          return send(200, await candidates(id))
        }
        if (path === '/api/shelf/changes') return send(200, shelf.status())
        if (path === '/api/shelf/snapshot') {
          const snapshot = await shelf.snapshot()
          if (!isLocal) snapshot.folder = ''
          return send(200, snapshot)
        }
        if (path === '/api/shelf/state') {
          return send(200, await shelf.readState())
        }
        if (path === '/api/shelf/books') {
          return send(200, { ...shelf.status(), books: await shelf.listBooks(), folder: isLocal ? await shelf.getShelfDir() : '' })
        }
        if (path.startsWith('/api/shelf/books/') && urlObj.searchParams.has('shelf') &&
            urlObj.searchParams.get('shelf') !== shelf.status().shelfId) return send(409, { error: '书库已切换。' })
        const imgMatch = path.match(/^\/api\/shelf\/books\/([^/]+)\/images\/([^/]+)$/)
        if (imgMatch) {
          const bookId = decodeURIComponent(imgMatch[1])
          const filename = decodeURIComponent(imgMatch[2])
          if (!validBookId(bookId) || !validImageFile(filename)) return send(404, {})
          const img = await shelf.readPageImage(bookId, filename)
          if (!img) return send(404, {})
          res.writeHead(200, {
            ...headers,
            'Content-Type': img.type,
            'Cache-Control': 'private, max-age=3600',
          })
          return res.end(img.data)
        }
        const exportMatch = path.match(/^\/api\/shelf\/books\/([^/]+)\/export$/)
        if (exportMatch) {
          const bookId = decodeURIComponent(exportMatch[1])
          const bookData = await shelf.getBook(bookId)
          if (!bookData) return send(404, { error: '未找到该绘本。' })
          const st = await shelf.readState()
          const md = formatBookMarkdown(bookData, st)
          const safeFile = encodeURIComponent((bookData.name || '绘本讲稿') + '-共读小抄.md')
          return send(200, md, 'text/markdown', {
            'Content-Disposition': `attachment; filename*=UTF-8''${safeFile}`,
          })
        }
        if (path === '/favicon.ico') return send(204, '', 'text/plain')
        const file = path === '/' ? '/index.html' : path
        if (
          !/^\/(?:index\.html|(?:data|app|ai|storage|coach|practice|samples)\.js|(?:style|coach)\.css|(?:state|guide)\.mjs|vendor\/pdf(?:\.worker)?\.mjs|images\/(?:hero|sock[0-5]|bear[0-3])\.jpg)$/.test(
            file,
          )
        ) {
          return send(404, {})
        }
        const buf = await readFile(new URL('./public' + file, import.meta.url))
        return send(200, buf, types[file.split('.').at(-1)])
      }

      // Origin verification for state-changing requests
      if (req.headers.origin !== 'http://' + base) {
        return send(403, { error: '请从工作台内操作。' })
      }

      const scope = req.headers['x-shelf-id']
      if (path.startsWith('/api/shelf/') && path !== '/api/shelf/reveal') {
        if (!isLocal && path !== '/api/shelf/state') return send(403, { error: '请在电脑端管理书库。' })
        if (scope !== shelf.status().shelfId) return send(409, { error: '书库已切换，请重新载入后再操作。' })
      }
      if (path === '/api/shelf/state') {
        if (req.method !== 'PATCH') return send(409, { error: '请刷新工作台后保存，旧版保存方式已停用。' })
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(403, { error: '格式不正确。' })
        const data = await jsonBody(req, 4 * 1024 * 1024)
        const result = await shelf.patchState(data.changes, scope)
        return result.conflict ? send(409, result) : send(200, { ok: true, version: result.version })
      }

      const bookMatch = path.match(/^\/api\/shelf\/books\/([^/]+)$/)
      if (bookMatch) {
        const bookId = decodeURIComponent(bookMatch[1])
        if (!validBookId(bookId)) return send(400, { error: '无效的绘本编号。' })
        if (req.method === 'PUT') {
          if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(403, { error: '格式不正确。' })
          const data = await jsonBody(req, 12 * 1024 * 1024)
          if (data.id !== bookId) return send(400, { error: '绘本编号不匹配。' })
          const { removedPageIds, ...payload } = data
          const saved = await shelf.saveBook(payload, removedPageIds, scope)
          // 模型记录写入失败不能使已落盘的用户讲稿报错。
          if (isLocal && pendingLesson) await confirmLesson(saved).catch(() => {})
          return send(200, { book: saved })
        }
        if (req.method === 'DELETE') {
          if (!isLocal) return send(403, { error: '请在电脑端删除绘本。' })
          const out = await shelf.deleteBook(bookId, req.headers['if-match'] || '', scope)
          return send(200, out)
        }
      }

      const uploadImgMatch = path.match(/^\/api\/shelf\/books\/([^/]+)\/images$/)
      if (uploadImgMatch && req.method === 'POST') {
        const bookId = decodeURIComponent(uploadImgMatch[1])
        if (!validBookId(bookId)) return send(400, { error: '无效的绘本编号。' })
        const contentType = req.headers['content-type']?.split(';')[0] || ''
        if (contentType === 'application/json') {
          const body = await jsonBody(req, 32 * 1024 * 1024)
          const buf = Buffer.from(String(body.data || ''), 'base64')
          const saved = await shelf.savePageImage(bookId, body.type, buf, body.name, scope)
          return send(200, saved)
        }
        const buf = await rawBody(req, 25 * 1024 * 1024)
        const name = decodeURIComponent(String(req.headers['x-file-name'] || ''))
        const saved = await shelf.savePageImage(bookId, contentType, buf, name, scope)
        return send(200, saved)
      }

      if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json') {
        return send(403, { error: '请从工作台内操作。' })
      }

      // TTS synthesis (available to both local and paired LAN devices for bedtime reading!)
      if (path === '/api/tts') {
        const data = await jsonBody(req, 32 * 1024)
        if (ttsConfig.provider === 'system') {
          return send(400, { error: '当前使用设备原生朗读，无需服务端合成。' })
        }
        const selectedVoice = ttsConfig
        const targetShelf = shelf.status().shelfId
        if (scope && scope !== targetShelf) return send(409, { error: '书库已切换，请刷新后重试。' })
        const text = String(data.text || '').trim()
        const speed = Number(data.speed || 1)
        const lang = String(data.lang || 'en-US')
        const bookId = typeof data.bookId === 'string' ? data.bookId : ''
        const cacheKey = shelf.audioKey(selectedVoice, speed, text, lang)
        const cached = await shelf.readAudioCache(bookId, cacheKey)
        if (cached) {
          res.writeHead(200, {
            ...headers,
            'Content-Type': 'audio/mpeg',
            'Cache-Control': 'private, max-age=86400',
            'X-Audio-Cache': 'hit',
          })
          return res.end(cached)
        }
        if (ttsProviders[selectedVoice.provider]?.requiresKey && !selectedVoice.key) {
          return send(400, { error: '这段语音还没有缓存，请先在电脑端填写语音密钥。' })
        }
        const ctrl = new AbortController()
        res.on('close', () => {
          if (!res.writableEnded) ctrl.abort()
        })
        const audio = await synthesize({
          text,
          lang,
          speed,
          config: selectedVoice,
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(30_000)]),
        })
        await shelf.writeAudioCache(bookId, cacheKey, audio, targetShelf).catch(() => {})
        res.writeHead(200, {
          ...headers,
          'Content-Type': 'audio/mpeg',
          'Cache-Control': 'private, max-age=86400',
          'X-Audio-Cache': 'miss',
        })
        return res.end(audio)
      }

      // Host-only endpoints below
      if (!isLocal) {
        return send(403, { error: '此操作仅支持在电脑端执行，手机/Pad 端专注陪读与记录。' })
      }

      if (path === '/api/shelf/reveal') {
        const dir = await shelf.ensureShelf()
        openFolderInOS(dir)
        return send(200, { ok: true, folder: dir })
      }

      if (path === '/api/shelf/folder') {
        const data = await jsonBody(req, 8192)
        if (task) return send(409, { error: '请等当前任务结束后再切换书库。' })
        const dir = await shelf.switchShelfDir(data.path, data.mode || 'open', scope)
        return send(200, { ok: true, folder: dir })
      }

      if (path === '/api/lan') {
        const data = await jsonBody(req, 4096)
        if (data.action === 'rotate' && lanServer) {
          lanPin = String(randomInt(100000, 1000000))
          lanSession = randomBytes(24).toString('hex')
          return send(200, lanInfo())
        }
        const info = data.enabled ? await startLan() : await stopLan()
        return send(200, info)
      }

      if (path === '/api/tts/config') {
        const data = await jsonBody(req, 8192)
        const next = validateTTSConfig(data, ttsConfig)
        if (persistConfig) {
          await shelf.writeConfig({
            tts: {
              provider: next.provider,
              voice: next.voice,
              region: next.region,
              model: next.model,
              endpoint: next.endpoint,
            },
          })
        }
        ttsConfig = next
        return send(200, describeTTS(ttsConfig, isLocal))
      }

      if (task) return send(409, { error: '还有一个任务在进行，请稍后再试。' })
      if (!['/api/provider', '/api/prepare'].includes(path)) return send(404, {})

      const ctrl = new AbortController()
      task = ctrl
      res.on('close', () => {
        if (!res.writableEnded) ctrl.abort()
      })
      try {
        if (path === '/api/provider') {
          const data = await jsonBody(req, 4096)
          const stream = data.stream === true
          if (stream) res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', ...headers })
          let candidate
          try {
            candidate = configuration(data, config)
            if (candidate.provider === 'workbuddy-desktop')
              throw new ServiceError('绘本搭子无法直接使用 WorkBuddy 桌面端登录，请选择 CodeBuddy CLI 或 API Key。', 'tool')
            if (data.skipVerify && !data.test && tools[candidate.provider] && !(await runtimeStamp(candidate))) {
              throw new ServiceError('未找到可调用的 ' + tools[candidate.provider].name + '，请重新检测工具。', 'tool')
            }
          } catch (e) {
            e.stage ||= 'tool'
            throw e
          }
          const check = await lastCheck(candidate)
          if (data.test || (!data.skipVerify && !check)) {
            await runVerification(candidate, ctrl.signal, progress => { if (stream) emit({ check: progress }) })
          } else {
            ctrl.signal.throwIfAborted()
            await rememberChoice(candidate, check ? 'verified' : 'skipped', check)
          }
          const result = await statusForClient(true)
          if (!stream) return send(200, result)
          emit({ result })
          return res.end()
        }

        const data = await jsonBody(req, 80 * 1024 * 1024)
        if (data.provider !== config.provider || data.model !== config.model) {
          return send(409, { error: '模型选择已变化，请刷新后重试。' })
        }
        if ((scope && scope !== shelf.status().shelfId) ||
            (data.signature && data.signature !== modelSignature(config))) {
          return send(409, { error: '模型或书库已更换，请重新载入后再备课。' })
        }
        if (!config.provider || !config.model || (needsKey(config) && !config.key) ||
            (config.provider === 'custom' && !config.endpoint)) {
          throw new ServiceError('请先在模型设置中选择工具或填写 API Key。')
        }
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', ...headers })
        if (!config.verified && config.verification !== 'skipped') {
          emit({ progress: '正在用两张测试图核对 ' + config.model + ' 的识图能力…' })
          await runVerification(config, ctrl.signal)
          emit({ verified: true })
        }
        const selected = config
        pendingLesson = null
        let modelCalled = false
        const call = (request) => { modelCalled = true; return invoke(request, selected) }
        const canConfirm = isLocal && selected.verified && data.mode === 'book' && !data.resume &&
          (!data.teachLang || data.teachLang === 'en') && validBookId(data.bookId)
        const stamp = canConfirm ? await runtimeStamp(selected) : ''
        data.signature = modelSignature(selected)
        const result = await prepare(
          data,
          call,
          (progress, meta) => emit({ progress, meta }),
          ctrl.signal,
          {
            sourceIds: () => shelfImageIds(shelf, data, ctrl.signal),
            onBatch: async (batch) => {
              emit({ batch })
            },
          },
        ).catch(async error => {
          if (!ctrl.signal.aborted && modelCalled && selected.verified && error instanceof ServiceError) {
            const permissionLost = ['tool', 'account', 'vision'].includes(error.stage)
            if (permissionLost || data.mode === 'book') await invalidate(selected, !permissionLost)
          }
          throw error
        })
        if (stamp && modelCalled && completeEnglishLesson(result)) {
          pendingLesson = { selected, result, bookId: data.bookId, stamp, scope: shelf.status().shelfId }
        }
        emit({ result })
        res.end()
      } finally {
        task = null
      }
    } catch (e) {
      if (res.destroyed) return
      const event = { error: errorText(e, path) }
      if (e.stage) event.stage = e.stage
      if (res.headersSent) {
        emit(event)
        res.end()
      } else {
        send(e instanceof ShelfConflict ? 409 : 400, event)
      }
    }
  }

  const server = createServer((req, res) => handleRequest(req, res, true))
  server.shelf = shelf
  server.hydrate = hydratePersistedConfig
  server.startLan = startLan
  server.stopLan = stopLan
  server.shutdown = () => {
    task?.abort()
    stopLan(false).catch(() => {})
    server.close()
    server.closeAllConnections?.()
  }
  return server
}

export async function startStudio({ desktop = false, port = Number(process.env.PORT || 47631), lan = false } = {}) {
  const initial = (await executable('codex'))
    ? { provider: 'codex', model: tools.codex.models[0] }
    : { provider: '', model: '' }
  const server = studio({ initial, persistConfig: true })
  await server.hydrate()
  const cfg = await server.shelf.readConfig()
  // 先确认本机端口归本进程，再开启陪读，避免重复启动时留下第二个服务。
  await once(server.listen(desktop ? 0 : port, '127.0.0.1'), 'listening')
  if (lan || process.env.STUDIO_LAN === '1' || cfg.lanEnabled) {
    await server.startLan().catch(() => {})
  }
  if (desktop) {
    process.stdin.resume()
    process.stdin.on('end', () => server.shutdown())
  }
  process.on('SIGTERM', () => server.shutdown())
  process.on('SIGINT', () => server.shutdown())
  return server
}

if (process.argv[1] && (await realpath(process.argv[1]).catch(() => null)) === fileURLToPath(import.meta.url)) {
  const server = await startStudio({ desktop: process.env.STUDIO_DESKTOP === 'yes' })
  console.log('http://127.0.0.1:' + server.address().port + '/')
}
