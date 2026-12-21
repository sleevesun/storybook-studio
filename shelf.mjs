import {
  access,
  cp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { createHash, randomBytes } from 'node:crypto'
import { homedir, platform } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'

export const imageFormats = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
  'image/avif': 'avif',
}

export const extToMime = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  avif: 'image/avif',
}

export const validBookId = (id) =>
  typeof id === 'string' && /^(?:sock|bear|local-[0-9]{1,20})$/.test(id)

export const validImageFile = (name) =>
  typeof name === 'string' &&
  /^(?:[0-9]{3}|p-[a-z0-9]{4,32})\.(?:jpg|jpeg|png|gif|webp|heic|bmp|tiff|avif)$/i.test(name)

export function defaultConfigDir() {
  if (process.env.STUDIO_CONFIG_DIR) return resolve(process.env.STUDIO_CONFIG_DIR)
  const home = homedir()
  if (platform() === 'darwin') return join(home, 'Library', 'Application Support', '绘本搭子')
  if (platform() === 'win32') {
    const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming')
    return join(appData, '绘本搭子')
  }
  const xdg = process.env.XDG_DATA_HOME || join(home, '.local', 'share')
  return join(xdg, '绘本搭子')
}

export function defaultShelfDir() {
  if (process.env.STUDIO_SHELF_DIR) return resolve(process.env.STUDIO_SHELF_DIR)
  return join(defaultConfigDir(), '绘本馆')
}

async function exists(p) {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

async function atomicWrite(file, content) {
  await mkdir(resolve(file, '..'), { recursive: true })
  const tmp = file + '.tmp-' + process.pid + '-' + randomBytes(4).toString('hex')
  await writeFile(tmp, content)
  try {
    await rename(tmp, file)
  } catch (err) {
    // Windows rename over existing file can occasionally fail if target is briefly locked
    if (platform() === 'win32') {
      try {
        await rm(file, { force: true })
        await rename(tmp, file)
        return
      } catch {}
    }
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

function inside(parent, target) {
  const base = resolve(parent)
  const full = resolve(target)
  const sep = base.endsWith('/') || base.endsWith('\\') ? '' : platform() === 'win32' ? '\\' : '/'
  return full === base || full.startsWith(base + sep)
}

export function createShelf(options = {}) {
  const configDir = resolve(options.configDir || defaultConfigDir())
  const configFile = join(configDir, 'config.json')
  const fixedShelfDir = options.shelfDir ? resolve(options.shelfDir) : null
  let configCache = null

  async function readConfig() {
    if (configCache) return configCache
    let data = {}
    if (await exists(configFile)) {
      try {
        const parsed = JSON.parse(await readFile(configFile, 'utf8'))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed
      } catch {}
    }
    configCache = {
      shelfDir: typeof data.shelfDir === 'string' && data.shelfDir ? data.shelfDir : '',
      choice: typeof data.choice === 'string' ? data.choice : '',
      verifiedModels: Array.isArray(data.verifiedModels)
        ? data.verifiedModels.filter((x) => typeof x === 'string').slice(0, 64)
        : [],
      lanEnabled: Boolean(data.lanEnabled),
      tts:
        data.tts && typeof data.tts === 'object' && !Array.isArray(data.tts)
          ? {
              provider: typeof data.tts.provider === 'string' ? data.tts.provider : 'system',
              voice: typeof data.tts.voice === 'string' ? data.tts.voice : '',
              region: typeof data.tts.region === 'string' ? data.tts.region : '',
              model: typeof data.tts.model === 'string' ? data.tts.model : '',
              endpoint: typeof data.tts.endpoint === 'string' ? data.tts.endpoint : '',
            }
          : { provider: 'system', voice: '', region: '', model: '', endpoint: '' },
    }
    return configCache
  }

  async function writeConfig(patch) {
    const next = { ...(await readConfig()), ...patch }
    configCache = next
    await atomicWrite(configFile, JSON.stringify(next, null, 2))
    return next
  }

  async function getShelfDir() {
    if (fixedShelfDir) return fixedShelfDir
    if (process.env.STUDIO_SHELF_DIR) return resolve(process.env.STUDIO_SHELF_DIR)
    const cfg = await readConfig()
    if (cfg.shelfDir) return resolve(cfg.shelfDir)
    return defaultShelfDir()
  }

  async function ensureShelf() {
    const dir = await getShelfDir()
    await mkdir(dir, { recursive: true })
    return dir
  }

  async function readState() {
    const dir = await ensureShelf()
    const file = join(dir, '偏好与笔记.json')
    if (!(await exists(file))) return {}
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'))
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }

  async function writeState(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new Error('无效的状态数据')
    }
    const dir = await ensureShelf()
    const file = join(dir, '偏好与笔记.json')
    await atomicWrite(file, JSON.stringify(state))
    return true
  }

  function pageImageFilename(page, index) {
    if (page?.stored?.file && validImageFile(page.stored.file)) return page.stored.file
    if (page?.stored?.ext) {
      const ext = String(page.stored.ext).toLowerCase()
      if (extToMime[ext]) return String(index + 1).padStart(3, '0') + '.' + ext
    }
    return null
  }

  function hydrateBookForClient(raw) {
    const b = structuredClone(raw)
    if (!Array.isArray(b.pages)) return null
    b.pages = b.pages.map((p, index) => {
      const page = { ...p }
      delete page.src
      delete page.file
      const filename = pageImageFilename(page, index)
      if (filename) {
        const ext = extname(filename).slice(1).toLowerCase()
        page.stored = {
          file: filename,
          ext,
          type: page.stored?.type || extToMime[ext] || 'image/jpeg',
        }
        page.src = `/api/shelf/books/${encodeURIComponent(b.id)}/images/${encodeURIComponent(filename)}`
      }
      return page
    })
    return b
  }

  async function listBooks() {
    const dir = await ensureShelf()
    let entries = []
    try {
      entries = await readdir(dir)
    } catch {
      return []
    }
    entries.sort()
    const result = []
    for (const id of entries) {
      if (!validBookId(id)) continue
      const bookFile = join(dir, id, '讲稿.json')
      if (!inside(dir, bookFile) || !(await exists(bookFile))) continue
      try {
        const parsed = JSON.parse(await readFile(bookFile, 'utf8'))
        if (!parsed || parsed.id !== id || !Array.isArray(parsed.pages) || !parsed.pages.length) continue
        const hydrated = hydrateBookForClient(parsed)
        if (hydrated) result.push(hydrated)
      } catch {}
    }
    return result
  }

  async function getBook(id) {
    if (!validBookId(id)) return null
    const dir = await ensureShelf()
    const bookFile = join(dir, id, '讲稿.json')
    if (!inside(dir, bookFile) || !(await exists(bookFile))) return null
    try {
      const parsed = JSON.parse(await readFile(bookFile, 'utf8'))
      return hydrateBookForClient(parsed)
    } catch {
      return null
    }
  }

  async function saveBook(book) {
    if (!book || !validBookId(book.id) || !Array.isArray(book.pages) || !book.pages.length) {
      throw new Error('绘本数据格式无效')
    }
    const dir = await ensureShelf()
    const bookDir = join(dir, book.id)
    if (!inside(dir, bookDir)) throw new Error('无效的绘本路径')
    await mkdir(bookDir, { recursive: true })

    // Persist clean book JSON without transient blob/api src fields, ensuring stored.file is preserved
    const cleanPages = book.pages.map((p, index) => {
      const { src, file, ...rest } = p
      const filename = pageImageFilename(p, index)
      if (filename) {
        const ext = extname(filename).slice(1).toLowerCase()
        rest.stored = {
          file: filename,
          ext,
          type: p.stored?.type || extToMime[ext] || 'image/jpeg',
        }
      }
      return rest
    })

    const cover = Number.isInteger(book.cover)
      ? Math.max(0, Math.min(book.cover, cleanPages.length - 1))
      : 0

    const payload = { ...book, cover, pages: cleanPages }
    await atomicWrite(join(bookDir, '讲稿.json'), JSON.stringify(payload))

    // Clean up orphaned image files that are no longer referenced by any page
    const referenced = new Set(cleanPages.map((p) => p.stored?.file).filter(Boolean))
    try {
      const files = await readdir(bookDir)
      for (const f of files) {
        if (validImageFile(f) && !referenced.has(f)) {
          await rm(join(bookDir, f), { force: true }).catch(() => {})
        }
      }
    } catch {}

    return hydrateBookForClient(payload)
  }

  async function savePageImage(bookId, mimeType, buffer, originalName = '') {
    if (!validBookId(bookId)) throw new Error('无效的绘本编号')
    if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 25 * 1024 * 1024) {
      throw new Error('图片大小超出限制')
    }
    const normalizedType = String(mimeType || '').toLowerCase().trim()
    let ext = imageFormats[normalizedType]
    if (!ext && originalName) {
      const candidate = extname(originalName).slice(1).toLowerCase()
      if (extToMime[candidate]) ext = candidate === 'jpeg' ? 'jpg' : candidate
    }
    if (!ext) throw new Error('暂不支持该图片格式，请使用 JPG、PNG 或 WebP。')
    const dir = await ensureShelf()
    const bookDir = join(dir, bookId)
    if (!inside(dir, bookDir)) throw new Error('无效的绘本路径')
    await mkdir(bookDir, { recursive: true })
    const filename = `p-${Date.now().toString(36)}${randomBytes(3).toString('hex')}.${ext}`
    const target = join(bookDir, filename)
    await atomicWrite(target, buffer)
    const resolvedType = extToMime[ext] || 'image/jpeg'
    return {
      file: filename,
      ext,
      type: resolvedType,
      url: `/api/shelf/books/${encodeURIComponent(bookId)}/images/${encodeURIComponent(filename)}`,
    }
  }

  async function readPageImage(bookId, filename) {
    if (!validBookId(bookId) || !validImageFile(filename)) return null
    const dir = await ensureShelf()
    const target = join(dir, bookId, filename)
    if (!inside(dir, target) || !(await exists(target))) return null
    const data = await readFile(target)
    const ext = extname(filename).slice(1).toLowerCase()
    return { data, type: extToMime[ext] || 'application/octet-stream' }
  }

  async function deleteBook(bookId) {
    if (!validBookId(bookId) || bookId === 'sock' || bookId === 'bear') {
      throw new Error('示例绘本不可删除，仅支持删除自行导入的绘本。')
    }
    const dir = await ensureShelf()
    const bookDir = join(dir, bookId)
    if (!inside(dir, bookDir)) throw new Error('无效的绘本路径')
    if (await exists(bookDir)) {
      await rm(bookDir, { recursive: true, force: true })
    }
    // Also clean orphan entries in 偏好与笔记.json
    const st = await readState()
    let changed = false
    if (st.pos && Object.hasOwn(st.pos, bookId)) {
      delete st.pos[bookId]
      changed = true
    }
    if (st.plans && Object.hasOwn(st.plans, bookId)) {
      delete st.plans[bookId]
      changed = true
    }
    if (st.edits && typeof st.edits === 'object') {
      const prefix = bookId + '-'
      for (const k of Object.keys(st.edits)) {
        if (k.startsWith(prefix)) {
          delete st.edits[k]
          changed = true
        }
      }
    }
    if (st.currentBook === bookId) {
      delete st.currentBook
      changed = true
    }
    if (changed) await writeState(st)
    return { deleted: bookId, state: st }
  }

  async function switchShelfDir(targetInput, mode = 'open') {
    if (fixedShelfDir) throw new Error('当前运行模式固定了书库目录。')
    const raw = String(targetInput || '').trim()
    if (!raw) throw new Error('请填写有效的文件夹路径。')
    const source = resolve(await ensureShelf())
    const target = resolve(raw)

    if (mode === 'open') {
      let info
      try {
        info = await stat(target)
      } catch {
        throw new Error('找不到该文件夹，请检查路径是否存在。')
      }
      if (!info.isDirectory()) throw new Error('所选路径不是文件夹。')
      await writeConfig({ shelfDir: target })
      return target
    }

    if (mode === 'copy') {
      const dest = basename(target) === '绘本搭子书库' ? target : join(target, '绘本搭子书库')
      if (inside(source, dest)) {
        throw new Error('目标文件夹位于原书库内部，请选择其他位置。')
      }
      if (await exists(dest)) {
        throw new Error('这里已有「绘本搭子书库」。若要直接使用已有书库，请选择「切换到已有书库」。')
      }
      await cp(source, dest, { recursive: true })
      await writeConfig({ shelfDir: dest })
      return dest
    }

    throw new Error('不支持的书库切换方式。')
  }

  function audioKey(provider, voice, speed, text) {
    return createHash('sha256')
      .update([provider, voice, Number(speed || 1).toFixed(2), text].join('\0'))
      .digest('hex')
      .slice(0, 24)
  }

  async function readAudioCache(bookId, key) {
    if (!/^[a-f0-9]{16,64}$/.test(key)) return null
    const dir = await ensureShelf()
    const base = validBookId(bookId) ? join(dir, bookId, 'audio') : join(dir, '_audio')
    const file = join(base, key + '.mp3')
    if (!inside(dir, file) || !(await exists(file))) return null
    return readFile(file)
  }

  async function writeAudioCache(bookId, key, buffer) {
    if (!/^[a-f0-9]{16,64}$/.test(key) || !Buffer.isBuffer(buffer) || !buffer.length) return
    const dir = await ensureShelf()
    const base = validBookId(bookId) ? join(dir, bookId, 'audio') : join(dir, '_audio')
    const file = join(base, key + '.mp3')
    if (!inside(dir, file)) return
    await atomicWrite(file, buffer)
  }

  return {
    configDir,
    readConfig,
    writeConfig,
    getShelfDir,
    ensureShelf,
    readState,
    writeState,
    listBooks,
    getBook,
    saveBook,
    savePageImage,
    readPageImage,
    deleteBook,
    switchShelfDir,
    audioKey,
    readAudioCache,
    writeAudioCache,
  }
}

export function formatBookMarkdown(book, state = {}) {
  const lines = []
  lines.push(`# ${book.name}`)
  if (book.en) lines.push(`> ${book.en}`)
  lines.push('')
  lines.push(`- 原文语言：${book.lang || '未标注'}`)
  lines.push(`- 总页数：${book.pages.length} 页`)
  if (book.summary) {
    lines.push('')
    lines.push('## 全书导读')
    lines.push(book.summary)
  }
  if (book.goal) {
    lines.push('')
    lines.push('### 这次可以这样讲')
    lines.push(book.goal)
  }
  if (Array.isArray(book.words) && book.words.length) {
    lines.push('')
    lines.push('### 重复句型')
    for (const w of book.words) lines.push(`- ${w}`)
  }
  if (Array.isArray(book.beats) && book.beats.length) {
    lines.push('')
    lines.push('### 故事脉络')
    for (const [i, title, tip] of book.beats) {
      lines.push(`- 第 ${i + 1} 页 · **${title}**：${tip}`)
    }
  }
  lines.push('')
  lines.push('## 逐页讲稿')
  const edits = state?.edits || {}
  book.pages.forEach((rawPage, i) => {
    const e = edits[`${book.id}-${i}`] || {}
    const active = e.rewrite || rawPage
    const title = e.title || active.title || rawPage.title || `第 ${i + 1} 页`
    const original = e.original ?? active.original ?? rawPage.original ?? ''
    const script =
      e.text ??
      (active.generated
        ? active.script
        : Array.isArray(rawPage.text)
          ? rawPage.text[e.level ?? state?.level ?? 1] || rawPage.text[0] || ''
          : '')
    const bridge = e.bridge ?? active.bridge ?? rawPage.bridge ?? ''
    const hint = e.hint ?? active.hint ?? rawPage.hint ?? ''
    const details = e.details ?? active.details ?? rawPage.details ?? []
    const question = e.question ?? active.question ?? rawPage.question ?? ''
    const yes = e.yes ?? active.yes ?? rawPage.yes ?? ''
    const no = e.no ?? active.no ?? rawPage.no ?? ''
    const vocab = e.vocab ?? active.vocab ?? rawPage.vocab ?? []
    const note = e.note || ''

    lines.push('')
    lines.push(`### 第 ${i + 1} 页 · ${title}`)
    if (original) {
      lines.push('')
      lines.push(`**绘本原文**：${original.replace(/\n+/g, ' / ')}`)
    }
    if (script) {
      lines.push('')
      lines.push('**讲稿**：')
      lines.push(script)
    }
    if (Array.isArray(vocab) && vocab.length) {
      lines.push('')
      lines.push('**重点词句**：')
      for (const v of vocab) {
        const word = typeof v === 'string' ? v : v.word
        const phonetic = v?.phonetic ? ` \`${v.phonetic}\`` : ''
        const meaning = v?.meaning ? ` — ${v.meaning}` : ''
        if (word) lines.push(`- **${word}**${phonetic}${meaning}`)
      }
    }
    if (bridge || hint) {
      lines.push('')
      lines.push(`**翻页提示**：${bridge}${hint ? `（${hint}）` : ''}`)
    }
    if (Array.isArray(details) && details.length) {
      lines.push('')
      lines.push('**画面细节**：')
      for (const item of details) {
        const [zh, en] = Array.isArray(item) ? item : [item.label, item.line]
        if (zh || en) lines.push(`- ${zh}：${en}`)
      }
    }
    if (question) {
      lines.push('')
      lines.push(`**亲子互动**：${question}`)
      if (yes) lines.push(`  - 有回应：${yes}`)
      if (no) lines.push(`  - 没回应：${no}`)
    }
    if (note) {
      lines.push('')
      lines.push(`**我的笔记**：${note}`)
    }
  })
  return lines.join('\n') + '\n'
}
