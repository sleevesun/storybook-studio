import { createServer } from 'node:http'
import { readFile, realpath } from 'node:fs/promises'
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { networkInterfaces, platform } from 'node:os'
import { spawn } from 'node:child_process'
import { prepare } from './lessons.mjs'
import { configuration, modelRequest } from './providers.mjs'
import { tools, apis, catalog, candidates, ServiceError, executable } from './catalog.mjs'
import { verifyVision } from './vision.mjs'
import { createShelf, formatBookMarkdown, validBookId, validImageFile } from './shelf.mjs'
import { ttsProviders, validateTTSConfig, synthesizeSpeech } from './tts.mjs'
import { qrSvg } from './qr.mjs'

const errorText = (e) =>
  e instanceof ServiceError
    ? e.message
    : e?.name === 'TimeoutError'
      ? '服务响应超时，请检查工具的登录状态和网络。'
      : '生成未完成，请检查模型连接或稍后重试。原来的讲稿已保留。'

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

const describe = (c, isLocal = true, shelfPath = '') => ({
  app: 'storybook-studio',
  provider: c.provider,
  model: c.model,
  name: (tools[c.provider] || apis[c.provider])?.name || '未选择',
  endpoint: c.provider === 'custom' ? c.endpoint : undefined,
  requiresKey: Boolean(apis[c.provider] && !(c.provider === 'custom' && /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])/i.test(c.endpoint || ''))),
  hasKey: Boolean(c.key),
  ready: Boolean(c.verified),
  isLocal,
  platform: platform(),
  shelfPath: isLocal ? shelfPath : '',
})

const describeTTS = (c) => ({
  provider: c.provider,
  name: ttsProviders[c.provider]?.name || ttsProviders.system.name,
  voice: c.voice || '',
  region: c.region || '',
  model: c.model || '',
  endpoint: c.endpoint || '',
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

export function studio({
  invoke = modelRequest,
  verify = verifyVision,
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
  let task = null

  // LAN companion server state
  let lanServer = null
  let lanPin = String(randomInt(100000, 1000000))
  let lanSession = randomBytes(24).toString('hex')
  let lanActivePort = 0

  async function hydratePersistedConfig() {
    if (!persistConfig) return
    const cfg = await shelf.readConfig()
    for (const sig of cfg.verifiedModels || []) verifiedSet.add(sig)
    if (cfg.tts && Object.hasOwn(ttsProviders, cfg.tts.provider)) {
      ttsConfig = { ...ttsConfig, ...cfg.tts }
    }
    if (!process.env.STUDIO_CHOICE && cfg.choice) {
      const saved = cfg.choice.split('|')
      if (
        saved.length === 2 &&
        (Object.hasOwn(tools, saved[0]) || Object.hasOwn(apis, saved[0])) &&
        /^[a-zA-Z0-9._:@/+-]+$/.test(saved[1])
      ) {
        config.provider = saved[0]
        config.model = saved[1]
      }
    }
    if (config.provider && config.model && verifiedSet.has(modelSignature(config))) {
      // Only mark ready if key not required (keys aren't persisted across restarts)
      if (!apis[config.provider]) config.verified = true
    }
  }

  async function markVerified(c) {
    if (!persistConfig) return
    verifiedSet.add(modelSignature(c))
    await shelf.writeConfig({
      choice: c.provider + '|' + c.model,
      verifiedModels: [...verifiedSet].slice(-64),
    })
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
      const path = urlObj.pathname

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
          const dir = isLocal ? await shelf.getShelfDir().catch(() => '') : ''
          return send(200, describe(config, isLocal, dir))
        }
        if (path === '/api/tts/status') {
          return send(200, describeTTS(ttsConfig))
        }
        if (path === '/api/lan') {
          if (!isLocal) return send(403, { error: '仅限在电脑端管理手机/Pad 连接。' })
          return send(200, lanInfo())
        }
        if (path === '/api/catalog') {
          if (!isLocal) return send(403, { error: '仅限在电脑端配置备课模型。' })
          return send(200, await catalog())
        }
        if (path.startsWith('/api/models/')) {
          if (!isLocal) return send(403, { error: '仅限在电脑端检测本机工具。' })
          const id = path.slice('/api/models/'.length)
          if (!Object.hasOwn(tools, id)) return send(404, {})
          return send(200, await candidates(id))
        }
        if (path === '/api/shelf/state') {
          return send(200, await shelf.readState())
        }
        if (path === '/api/shelf/books') {
          return send(200, { books: await shelf.listBooks(), folder: isLocal ? await shelf.getShelfDir() : '' })
        }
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
          !/^\/(?:index\.html|(?:data|app|ai|storage)\.js|style\.css|vendor\/pdf(?:\.worker)?\.mjs|images\/(?:hero|sock[0-5]|bear[0-3])\.jpg)$/.test(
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

      // Shelf write routes (PUT / DELETE / POST image)
      if (path === '/api/shelf/state' && req.method === 'PUT') {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(403, { error: '格式不正确。' })
        const data = await jsonBody(req, 4 * 1024 * 1024)
        await shelf.writeState(data)
        return send(200, { ok: true })
      }

      const bookMatch = path.match(/^\/api\/shelf\/books\/([^/]+)$/)
      if (bookMatch) {
        const bookId = decodeURIComponent(bookMatch[1])
        if (!validBookId(bookId)) return send(400, { error: '无效的绘本编号。' })
        if (req.method === 'PUT') {
          if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(403, { error: '格式不正确。' })
          const data = await jsonBody(req, 12 * 1024 * 1024)
          if (data.id !== bookId) return send(400, { error: '绘本编号不匹配。' })
          const saved = await shelf.saveBook(data)
          return send(200, { book: saved })
        }
        if (req.method === 'DELETE') {
          if (!isLocal) return send(403, { error: '请在电脑端删除绘本。' })
          const out = await shelf.deleteBook(bookId)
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
          const saved = await shelf.savePageImage(bookId, body.type, buf, body.name)
          return send(200, saved)
        }
        const buf = await rawBody(req, 25 * 1024 * 1024)
        const name = decodeURIComponent(String(req.headers['x-file-name'] || ''))
        const saved = await shelf.savePageImage(bookId, contentType, buf, name)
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
        if (ttsProviders[ttsConfig.provider]?.requiresKey && !ttsConfig.key) {
          return send(400, { error: '请先在电脑端「设置 → 语音合成」中填写密钥。' })
        }
        const text = String(data.text || '').trim()
        const speed = Number(data.speed || 1)
        const lang = String(data.lang || 'en-US')
        const bookId = typeof data.bookId === 'string' ? data.bookId : ''
        const cacheKey = shelf.audioKey(ttsConfig.provider, ttsConfig.voice, speed, text)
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
        const ctrl = new AbortController()
        res.on('close', () => {
          if (!res.writableEnded) ctrl.abort()
        })
        const audio = await synthesize({
          text,
          lang,
          speed,
          config: ttsConfig,
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(30_000)]),
        })
        await shelf.writeAudioCache(bookId, cacheKey, audio).catch(() => {})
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
        const dir = await shelf.switchShelfDir(data.path, data.mode || 'open')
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
        ttsConfig = next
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
        return send(200, describeTTS(ttsConfig))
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
          const candidate = configuration(data, config)
          const sig = modelSignature(candidate)
          const alreadyVerified =
            (same(config, candidate) && config.verified) || (!data.test && verifiedSet.has(sig))
          if (!alreadyVerified || data.test) {
            if (!data.skipVerify) {
              await verify((request) => invoke(request, candidate), ctrl.signal)
              ctrl.signal.throwIfAborted()
            }
            config = { ...candidate, verified: true }
            await markVerified(config)
          } else {
            config = { ...candidate, verified: true }
          }
          const dir = await shelf.getShelfDir().catch(() => '')
          return send(200, describe(config, true, dir))
        }

        const data = await jsonBody(req, 80 * 1024 * 1024)
        if (data.provider !== config.provider || data.model !== config.model) {
          return send(409, { error: '模型选择已变化，请刷新后重试。' })
        }
        const selected = config
        const needKey = Boolean(
          apis[selected.provider] &&
            !(selected.provider === 'custom' && /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])/i.test(selected.endpoint || '')),
        )
        if (!selected.provider || !selected.model || (needKey && !selected.key)) {
          throw new ServiceError('请先在模型设置中选择工具或填写 API Key。')
        }
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', ...headers })
        const call = (request) => invoke(request, selected)
        if (!selected.verified) {
          emit({ progress: '正在用两张测试图核对 ' + selected.model + ' 的识图能力…' })
          await verify(call, ctrl.signal)
          ctrl.signal.throwIfAborted()
          selected.verified = true
          await markVerified(selected)
          emit({ verified: true })
        }
        const result = await prepare(
          data,
          call,
          (progress, meta) => emit({ progress, meta }),
          ctrl.signal,
          {
            onBatch: async (batch) => {
              emit({ batch })
            },
          },
        )
        emit({ result })
        res.end()
      } finally {
        task = null
      }
    } catch (e) {
      if (res.destroyed) return
      const event = { error: errorText(e) }
      if (res.headersSent) {
        emit(event)
        res.end()
      } else {
        send(400, event)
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

if (process.argv[1] && (await realpath(process.argv[1]).catch(() => null)) === fileURLToPath(import.meta.url)) {
  const desktop = process.env.STUDIO_DESKTOP === 'yes'
  const port = desktop ? 0 : Number(process.env.PORT || 47631)
  const initial = (await executable('codex'))
    ? { provider: 'codex', model: tools.codex.models[0] }
    : { provider: '', model: '' }
  const saved = process.env.STUDIO_CHOICE?.split('|')
  if (
    saved?.length === 2 &&
    (Object.hasOwn(tools, saved[0]) || Object.hasOwn(apis, saved[0])) &&
    /^[a-zA-Z0-9._:@/+-]+$/.test(saved[1])
  ) {
    initial.provider = saved[0]
    initial.model = saved[1]
  }
  const server = studio({ initial, persistConfig: true })
  await server.hydrate()
  const cfg = await server.shelf.readConfig()
  if (process.env.STUDIO_LAN === '1' || cfg.lanEnabled) {
    await server.startLan().catch(() => {})
  }
  server.listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port + '/'))
  if (desktop) {
    process.stdin.resume()
    process.stdin.on('end', () => server.shutdown())
  }
  process.on('SIGTERM', () => server.shutdown())
  process.on('SIGINT', () => server.shutdown())
}
