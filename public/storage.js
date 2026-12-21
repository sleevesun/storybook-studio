// 跨平台统一本地书库存储层：Mac 桌面版、Windows、浏览器及局域网手机/Pad 全部读写同一套本机服务书库。
// 图片通过按需 URL (/api/shelf/books/:id/images/:file) 加载，彻底消除启动全量 Base64 内存占用。
const nativeBridge = window.webkit?.messageHandlers?.shelf || null
const nativeCall = (op, args = {}) =>
  nativeBridge ? nativeBridge.postMessage({ op, ...args }) : Promise.reject(Error('no-bridge'))

const formats = {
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

const extFormats = {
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

function resolveImageMime(file) {
  const t = String(file?.type || '').toLowerCase().trim()
  if (Object.hasOwn(formats, t)) return t
  const ext = String(file?.name || '').split('.').pop()?.toLowerCase()
  if (ext && Object.hasOwn(extFormats, ext)) return extFormats[ext]
  return ''
}

function initialState(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}')
  } catch {
    return {}
  }
}

async function fetchServerState() {
  const r = await fetch('/api/shelf/state')
  if (!r.ok) throw Error('无法读取偏好与笔记')
  return r.json()
}

let stateTimer = null
let pendingStateData = null

function persistServerState(data, immediate = false) {
  pendingStateData = data
  if (stateTimer) {
    clearTimeout(stateTimer)
    stateTimer = null
  }
  const flush = async () => {
    const payload = pendingStateData
    if (!payload) return
    pendingStateData = null
    const r = await fetch('/api/shelf/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!r.ok) throw Error('保存失败')
  }
  if (immediate) return flush()
  return new Promise((resolve, reject) => {
    stateTimer = setTimeout(() => {
      stateTimer = null
      flush().then(resolve, reject)
    }, 180)
  })
}

async function fetchShelfBooks() {
  const r = await fetch('/api/shelf/books')
  if (!r.ok) throw Error('无法读取本地书库')
  return r.json()
}

async function uploadImageToShelf(bookId, file) {
  const mime = resolveImageMime(file)
  if (!mime) throw Error('请使用 JPG、PNG、WebP 或其他支持的图片格式。')
  const r = await fetch(`/api/shelf/books/${encodeURIComponent(bookId)}/images`, {
    method: 'POST',
    headers: {
      'Content-Type': mime,
      'X-File-Name': encodeURIComponent(file.name || 'page.' + formats[mime]),
    },
    body: file,
  })
  const data = await r.json()
  if (!r.ok) throw Error(data.error || '图片上传失败')
  return data
}

async function saveShelfBook(item) {
  const pages = []
  for (const p of item.pages) {
    const { file, src, ...fields } = p
    if (file && !p.stored?.file) {
      const uploaded = await uploadImageToShelf(item.id, file)
      fields.stored = { file: uploaded.file, ext: uploaded.ext, type: uploaded.type }
      p.stored = fields.stored
      if (p.src && p.src.startsWith('blob:')) URL.revokeObjectURL(p.src)
      p.src = uploaded.url
      delete p.file
    }
    pages.push(fields)
  }
  const payload = { ...item, pages }
  const r = await fetch(`/api/shelf/books/${encodeURIComponent(item.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = await r.json()
  if (!r.ok) throw Error(data.error || '保存绘本失败')
  return data.book
}

async function deleteShelfBook(bookId) {
  const r = await fetch(`/api/shelf/books/${encodeURIComponent(bookId)}`, { method: 'DELETE' })
  const data = await r.json()
  if (!r.ok) throw Error(data.error || '删除绘本失败')
  return data
}

async function revealShelfFolder() {
  const r = await fetch('/api/shelf/reveal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) throw Error('无法打开书库文件夹')
}

async function switchShelfFolder(path, mode = 'open') {
  const r = await fetch('/api/shelf/folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, mode }),
  })
  const data = await r.json()
  if (!r.ok) throw Error(data.error || '切换书库失败')
  return data.folder
}

async function pickFolderPath(title = '选择书库文件夹') {
  if (nativeBridge) {
    return nativeCall('pickFolder', { title })
  }
  return null
}

// 兼容旧版浏览器 IndexedDB 书库的一次性检测与迁移读取
function readLegacyIndexedDB() {
  return new Promise((resolve) => {
    if (!window.indexedDB) return resolve([])
    try {
      const req = indexedDB.open('picture-book-studio', 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('books')) {
          req.result.createObjectStore('books', { keyPath: 'id' })
        }
      }
      req.onerror = () => resolve([])
      req.onsuccess = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('books')) {
          db.close()
          return resolve([])
        }
        const tx = db.transaction('books', 'readonly')
        const q = tx.objectStore('books').getAll()
        tx.oncomplete = () => {
          db.close()
          resolve(q.result || [])
        }
        tx.onerror = () => {
          db.close()
          resolve([])
        }
      }
    } catch {
      resolve([])
    }
  })
}
