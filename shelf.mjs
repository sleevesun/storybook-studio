import {
  access,
  cp,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { createHash, randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { applyChanges, StateConflict, InvalidChange, pageId, editKey, normalizeState, migratePages, sampleImages } from './public/state.mjs'
import { safeEndpoint } from './endpoints.mjs'
import { homedir, platform } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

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
  typeof id === 'string' && (Object.hasOwn(sampleImages, id) || /^local-[0-9]{1,20}$/.test(id))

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

export function defaultShelfDir(configDir = defaultConfigDir()) {
  return resolve(process.env.STUDIO_SHELF_DIR || process.env.STUDIO_LEGACY_SHELF || join(configDir, '绘本馆'))
}

async function exists(p) {
  try {
    await access(p)
    return true
  } catch (e) {
    if (e.code === 'ENOENT') return false
    throw e
  }
}

export class ShelfError extends Error {}
export class ShelfConflict extends ShelfError {}

// 只替换一次完整写好的文件。Windows 文件占用时原件一直留在原处。
export async function atomicWrite(file, content) {
  await mkdir(resolve(file, '..'), { recursive: true })
  const tmp = file + '.tmp-' + process.pid + '-' + randomBytes(4).toString('hex')
  try {
    await writeFile(tmp, content, { flush: true })
    for (let i = 0; ; i++) {
      try {
        await rename(tmp, file)
        return
      } catch (e) {
        if (platform() !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code) || i >= 3) throw e
        await delay(50 * (i + 1))
      }
    }
  } finally {
    await rm(tmp, { force: true }).catch(() => {})
  }
}

// 桌面版与浏览器版可以分别启动服务，共用书库时也必须串行执行读改写。
async function locked(dir, work) {
  await mkdir(dir, { recursive: true })
  const path = join(dir, '.studio-write.lock')
  let handle
  for (let i = 0; !handle; i++) {
    try {
      handle = await open(path, 'wx')
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      if (i >= 100) throw new ShelfError('另一个窗口正在写入书库，请稍后重试。')
      if (i === 0) {
        const pid = Number(await readFile(path, 'utf8').catch(() => ''))
        if (Number.isSafeInteger(pid) && pid > 0) {
          try {
            process.kill(pid, 0)
          } catch (err) {
            if (err.code === 'ESRCH') await rm(path, { force: true })
          }
        }
      }
      await delay(30)
    }
  }
  try {
    await handle.writeFile(String(process.pid))
    return await work()
  } finally {
    await handle.close()
    await rm(path, { force: true })
  }
}

async function readObject(path, label) {
  try {
    const data = JSON.parse(await readFile(path, 'utf8'))
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch (e) {
    if (e.code === 'ENOENT') return null
    if (!(e instanceof SyntaxError)) throw e
  }
  throw new ShelfError(label + '无法读取，已保留原文件。请检查文件或从备份恢复。')
}

function inside(parent, target) {
  const path = relative(parent, target)
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

// 目标可以尚未创建，沿已有父目录解析 Windows 目录联接和符号链接。
async function existingAncestor(path) {
  for (;;) {
    try {
      return await realpath(path)
    } catch (e) {
      const parent = dirname(path)
      if (e.code !== 'ENOENT' || parent === path) throw e
      path = parent
    }
  }
}

export function createShelf(options = {}) {
  const configDir = resolve(options.configDir || defaultConfigDir())
  const configFile = join(configDir, 'config.json')
  const fixedShelfDir = options.shelfDir ? resolve(options.shelfDir) : null
  let activeDir = fixedShelfDir
  let queue = Promise.resolve()
  let scope = randomBytes(12).toString('hex')
  let version = 0

  function serial(operation) {
    const next = queue.then(operation)
    queue = next.catch(() => {})
    return next
  }

  function checkScope(expected) {
    if (expected != null && expected !== scope) {
      throw new ShelfConflict('书库已切换，请重新载入后再操作。')
    }
  }

  function mutate(expected, operation) {
    return serial(async () => {
      checkScope(expected)
      const result = await locked(await getShelfDir(), operation)
      version++
      return result
    })
  }

  async function readConfig() {
    const data = (await readObject(configFile, '工作台设置')) || {}
    return {
      endpoint: safeEndpoint(data.endpoint),
      verification: ['verified', 'skipped', 'failed', 'expired'].includes(data.verification) ? data.verification : 'untested',
      verificationVersion: data.verificationVersion,
      lessonChecks: Array.isArray(data.lessonChecks) ? data.lessonChecks
        .filter(r => r && typeof r.provider === 'string' && typeof r.model === 'string' &&
          /^[a-z-]{1,32}$/.test(r.provider) && /^[a-zA-Z0-9][a-zA-Z0-9._:@/+-]{0,119}$/.test(r.model) &&
          typeof r.stamp === 'string' && /^[a-z0-9]{1,64}$/.test(r.stamp) &&
          Number.isSafeInteger(r.checkedAt) && r.checkedAt > 0 && r.checkedAt <= Date.now())
        .slice(-64).map(({ provider, model, stamp, checkedAt }) => ({ provider, model, stamp, checkedAt })) : [],
      shelfDir: typeof data.shelfDir === 'string' && data.shelfDir ? data.shelfDir : '',
      choice: typeof data.choice === 'string' ? data.choice : '',
      verifiedModels: Array.isArray(data.verifiedModels)
        ? data.verifiedModels.filter((x) => typeof x === 'string').slice(0, 64)
        : [],
      lanEnabled: Boolean(data.lanEnabled),
      autoCheckUpdates: data.autoCheckUpdates !== false,
      updateReminder: typeof data.updateReminder?.version === 'string' && Number.isSafeInteger(data.updateReminder.until)
        ? { version: data.updateReminder.version, until: data.updateReminder.until } : null,
      tts:
        data.tts && typeof data.tts === 'object' && !Array.isArray(data.tts)
          ? {
              provider: typeof data.tts.provider === 'string' ? data.tts.provider : 'system',
              style: typeof data.tts.style === 'string' ? data.tts.style : 'natural',
              voiceZh: typeof data.tts.voiceZh === 'string' ? data.tts.voiceZh : '',
              voice: typeof data.tts.voice === 'string' ? data.tts.voice : '',
              region: typeof data.tts.region === 'string' ? data.tts.region : '',
              model: typeof data.tts.model === 'string' ? data.tts.model : '',
              endpoint: safeEndpoint(data.tts.endpoint),
            }
          : { provider: 'system', voice: '', region: '', model: '', endpoint: '' },
    }
  }

  async function writeConfig(patch) {
    return locked(configDir, async () => {
      const next = { ...(await readConfig()), ...patch }
      await atomicWrite(configFile, JSON.stringify(next, null, 2))
      return next
    })
  }

  async function getShelfDir() {
    if (!activeDir) {
      const cfg = await readConfig()
      activeDir = resolve(cfg.shelfDir || defaultShelfDir(configDir))
    }
    return activeDir
  }

  async function ensureShelf() {
    const dir = await getShelfDir()
    await mkdir(dir, { recursive: true })
    return dir
  }

  function checkState(state) {
    const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
    if (!record(state) ||
        ['edits', 'pos', 'plans'].some((k) => k in state && !record(state[k])) ||
        ['history', 'profiles', 'favorites'].some((k) => k in state && (!Array.isArray(state[k]) || !state[k].every(record))) ||
        !Object.values(state.edits || {}).every(record)) {
      throw new ShelfError('偏好与笔记格式不完整，已保留原文件。请检查文件或从备份恢复。')
    }
  }

  async function readState(dir = null) {
    dir ||= await ensureShelf()
    const state = (await readObject(join(dir, '偏好与笔记.json'), '偏好与笔记')) || {}
    checkState(state)
    return state
  }

  async function writeState(state) {
    checkState(state)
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
    b.revision = createHash('sha256').update(JSON.stringify(raw)).digest('hex')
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
      page.pageId = pageId(page, index)
      return page
    })
    return b
  }

  async function listBooks(dir = null) {
    dir ||= await ensureShelf()
    const entries = (await readdir(dir)).filter(validBookId).sort()
    const result = []
    for (const id of entries) {
      const b = await getBook(id, dir)
      if (b) result.push(b)
    }
    return result
  }

  async function getBook(id, dir = null) {
    if (!validBookId(id)) return null
    dir ||= await ensureShelf()
    const raw = await readObject(join(dir, id, '讲稿.json'), '绘本讲稿')
    if (!raw) return null
    if (raw.id !== id || !Array.isArray(raw.pages) || !raw.pages.length) {
      throw new ShelfError('绘本讲稿格式不完整，请检查书库中的文件。')
    }
    return hydrateBookForClient(raw)
  }

  async function snapshot() {
    const folder = await ensureShelf()
    const books = await listBooks(folder)
    const state = normalizeState(await readState(), books)
    return { shelfId: scope, version, folder, books, state, defaultShelf: folder === join(configDir, '绘本馆') }
  }

  async function patchState(changes) {
    if (!Array.isArray(changes)) throw new ShelfError('修改记录无法读取，请重新打开书库。')
    // 只读取本次操作涉及的绘本，翻页与笔记更新无需遍历整个书库。
    const books = new Map()
    for (const op of changes) {
      if (!Array.isArray(op?.path)) throw new ShelfError('修改记录格式不正确。')
      const [group, key] = op.path
      const id = group === 'edits' ? /^(local-\d+)-/.exec(key)?.[1] : ['pos', 'plans'].includes(group) ? key : null
      if (typeof id !== 'string' || !id.startsWith('local-')) continue
      if (!books.has(id)) books.set(id, await getBook(id))
      const b = books.get(id)
      if (!b || (group === 'edits' && !b.pages.some((p, i) => editKey(b, i) === key)) ||
          (group === 'pos' && op.value !== undefined && !b.pages.some((p) => p.pageId === op.value))) {
        throw new ShelfConflict('这本书或书页已变更，请保留草稿并重新载入书库。')
      }
    }
    const current = normalizeState(await readState(), books.values())
    let next
    try {
      next = applyChanges(current, changes)
    } catch (e) {
      if (e instanceof StateConflict) return { conflict: true, state: current, error: e.message }
      if (e instanceof InvalidChange) throw new ShelfError('修改记录格式不正确，请重新打开书库。')
      throw e
    }
    await writeState(next)
    return { version: version + 1 }
  }

  async function saveBook(book, removed = []) {
    if (!book || !validBookId(book.id) || !Array.isArray(book.pages) || !book.pages.length) {
      throw new ShelfError('绘本数据格式无效')
    }
    const dir = await ensureShelf()
    const bookDir = join(dir, book.id)
    if (!inside(dir, bookDir)) throw new ShelfError('无效的绘本路径')
    const previous = await getBook(book.id)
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
      rest.pageId = pageId(rest, index)
      return rest
    })

    const cover = Number.isInteger(book.cover)
      ? Math.max(0, Math.min(book.cover, cleanPages.length - 1))
      : 0

    const payload = { ...book, cover, pages: cleanPages }
    delete payload.revision
    if ((previous?.revision || '') !== (book.revision || '')) {
      // 上次写入成功、响应丢失时，同一份讲稿可以安全重试。
      if (previous && previous.revision === hydrateBookForClient(payload).revision) return previous
      throw new ShelfConflict('这本书已在其他窗口更新，请重新载入后再修改。')
    }
    const ids = new Set(cleanPages.map((p) => p.pageId))
    if (ids.size !== cleanPages.length || [...ids].some((id) => !/^[a-zA-Z][\w.-]{0,100}$/.test(id))) {
      throw new ShelfError('书页编号重复或无效，请重新选择图片。')
    }
    const dropped = (previous?.pages || []).filter((p) => !ids.has(p.pageId))
    if (dropped.some((p) => !Array.isArray(removed) || !removed.includes(p.pageId))) {
      throw new ShelfConflict('书页数量已变化，请在书页管理中确认要移除的页面。')
    }
    const prior = new Map(previous?.pages.map((p) => [p.pageId, p]) || [])
    for (const p of cleanPages) {
      const old = prior.get(p.pageId)
      if (old && old.stored?.file !== p.stored?.file) throw new ShelfConflict('书页图片已变更，请重新载入。')
      if (!old && p.stored?.file && !(await exists(join(bookDir, p.stored.file)))) {
        throw new ShelfError('找不到书页图片，请重新导入。')
      }
    }
    if (previous) {
      const changed = cleanPages.length !== previous.pages.length || cleanPages.some((p, i) =>
        p.pageId !== previous.pages[i]?.pageId || (p.turn || 0) !== (previous.pages[i]?.turn || 0))
      if (changed || previous.name !== book.name || previous.lang !== book.lang) delete payload.prepResume
      if (changed) {
        // 先固化旧书页的身份。即使下一步写书失败，原书与已迁移的笔记仍然对应。
        const state = await readState()
        const before = JSON.stringify(state)
        migratePages(state, previous)
        if (JSON.stringify(state) !== before) await writeState(state)
        if (previous.beats) {
          const newOrder = new Map(cleanPages.map((p, i) => [p.pageId, i]))
          payload.beats = previous.beats
            .map(([i, ...rest]) => [newOrder.get(previous.pages[i]?.pageId), ...rest])
            .filter(([i]) => i != null).sort((a, b) => a[0] - b[0])
        }
      }
    }
    await atomicWrite(join(bookDir, '讲稿.json'), JSON.stringify(payload))

    // 仅清理由本次书页管理明确删除、且已提交的旧图片。不能清扫其他窗口的新上传。
    const keep = new Set(cleanPages.map((p) => p.stored?.file))
    for (const p of dropped) {
      const file = p.stored?.file
      if (validImageFile(file) && !keep.has(file)) await rm(join(bookDir, file), { force: true }).catch(() => {})
    }
    return hydrateBookForClient(payload)
  }

  async function savePageImage(bookId, mimeType, buffer, originalName = '') {
    if (!validBookId(bookId)) throw new ShelfError('无效的绘本编号')
    if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 25 * 1024 * 1024) {
      throw new ShelfError('图片大小超出限制')
    }
    const normalizedType = String(mimeType || '').toLowerCase().trim()
    let ext = imageFormats[normalizedType]
    if (!ext && originalName) {
      const candidate = extname(originalName).slice(1).toLowerCase()
      if (extToMime[candidate]) ext = candidate === 'jpeg' ? 'jpg' : candidate
    }
    if (!ext) throw new ShelfError('暂不支持该图片格式，请使用 JPG、PNG 或 WebP。')
    const dir = await ensureShelf()
    const bookDir = join(dir, bookId)
    if (!inside(dir, bookDir)) throw new ShelfError('无效的绘本路径')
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

  async function deleteBook(bookId, revision) {
    if (!validBookId(bookId) || Object.hasOwn(sampleImages, bookId)) {
      throw new ShelfError('示例绘本不可删除，仅支持删除自行导入的绘本。')
    }
    const dir = await ensureShelf()
    const bookDir = join(dir, bookId)
    if (!inside(dir, bookDir)) throw new ShelfError('无效的绘本路径')
    const previous = await getBook(bookId)
    if (revision != null && previous?.revision !== revision) throw new ShelfConflict('这本书已发生变化，请重新载入后确认。')
    const st = await readState()
    if (await exists(bookDir)) {
      await rm(bookDir, { recursive: true, force: true })
    }
    // Also clean orphan entries in 偏好与笔记.json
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
    if (fixedShelfDir) throw new ShelfError('当前运行模式固定了书库目录。')
    let raw = String(targetInput || '').trim()
    if (platform() === 'win32') {
      raw = raw.replace(/^"(.*)"$/, '$1')
      if (raw && (!/^(?:[a-z]:[\\/]|[\\/]{2})/i.test(raw) || raw.includes('"'))) {
        throw new ShelfError('请填写文件夹的完整路径，例如 D:\\Books\\绘本搭子书库。')
      }
    }
    if (!raw) throw new ShelfError('请填写有效的文件夹路径。')
    const target = resolve(raw)

    if (mode === 'open') {
      let info
      try {
        info = await stat(target)
      } catch (err) {
        if (!['ENOENT', 'ENOTDIR'].includes(err.code)) throw err
        throw new ShelfError('找不到该文件夹，请检查路径是否存在。')
      }
      if (!info.isDirectory()) throw new ShelfError('所选路径不是文件夹。')
      return activate(target)
    }

    if (mode === 'copy') {
      const source = resolve(await ensureShelf())
      const dest = basename(target) === '绘本搭子书库' ? target : join(target, '绘本搭子书库')
      if (inside(source, dest) || inside(await realpath(source), await existingAncestor(dest))) {
        throw new ShelfError('目标文件夹位于原书库内部，请选择其他位置。')
      }
      if (await exists(dest)) {
        throw new ShelfError('这里已有「绘本搭子书库」。若要直接使用已有书库，请选择「切换到已有书库」。')
      }
      await locked(source, () => cp(source, dest, {
        recursive: true, errorOnExist: true, force: false,
        filter: (path) => basename(path) !== '.studio-write.lock' && !/\.tmp-\d+-[0-9a-f]+$/.test(path),
      }))
      return activate(dest)
    }

    throw new ShelfError('不支持的书库切换方式。')
  }

  async function activate(target) {
    await readState(target)
    await listBooks(target)
    await writeConfig({ shelfDir: target })
    activeDir = target
    scope = randomBytes(12).toString('hex')
    version++
    return target
  }

  function audioKey({ provider, voice, model, endpoint, region, style }, speed, text, lang, unit = '') {
    // Retain the previous hash for ordinary playback and existing cached books.
    const fields = [provider, model, endpoint, region, voice, lang, Number(speed || 1), text]
    if (style && style !== 'natural') fields.push('style=' + style)
    if (unit) fields.push('unit=' + unit)
    return createHash('sha256')
      .update(fields.join('\0'))
      .digest('hex')
      .slice(0, 24)
  }

  function audioFile(dir, bookId, key) {
    if (!/^[a-f0-9]{16,64}$/.test(key)) throw new ShelfError('无效的语音标识。')
    const base = validBookId(bookId) ? join(dir, bookId, 'audio') : join(dir, '_audio')
    return join(base,key + '.mp3')
  }

  async function hasAudioCache(bookId, key) {
    const file = audioFile(await ensureShelf(), bookId, key)
    return stat(file).then(info => info.isFile() && info.size > 0, () => false)
  }

  async function readAudioCache(bookId, key) {
    const file = audioFile(await ensureShelf(), bookId, key)
    return readFile(file).catch(e => {
      if (e.code === 'ENOENT') return null
      throw e
    })
  }

  async function writeAudioCache(bookId, key, buffer) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new ShelfError('没有可保存的朗读音频。')
    await atomicWrite(audioFile(await ensureShelf(),bookId,key),buffer)
  }

  return {
    configDir,
    readConfig,
    writeConfig,
    getShelfDir,
    ensureShelf,
    readState,
    writeState: (data) => mutate(null, () => writeState(data)),
    patchState: (changes, expected) => mutate(expected, () => patchState(changes)),
    snapshot: () => serial(snapshot),
    status: () => ({ shelfId: scope, version }),
    listBooks,
    getBook,
    saveBook: (book, removed, expected) => mutate(expected, () => saveBook(book, removed)),
    savePageImage: (id, type, buf, name, expected) => mutate(expected, () => savePageImage(id, type, buf, name)),
    readPageImage,
    deleteBook: (id, revision, expected) => mutate(expected, () => deleteBook(id, revision)),
    switchShelfDir: (path, mode, expected) => serial(() => {
      checkScope(expected)
      return switchShelfDir(path, mode)
    }),
    audioKey,
    hasAudioCache,
    readAudioCache,
    writeAudioCache: (id, key, audio, expected) => serial(() => {
      checkScope(expected)
      return writeAudioCache(id, key, audio)
    }),
  }
}
export { formatBookMarkdown } from './public/state.mjs'
