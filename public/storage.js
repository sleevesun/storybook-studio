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

let stateTools, shelfId = '', shelfVersion = -1
let savedState = null, stateTimer = null, saving = null, syncConflict = null
let saveStatus = 'loading', saveError = '', reloadReason = '', switchingShelf = false
let companionIssue = ''
let writingBooks = 0
// 同一份草稿可能多次提交。保留上传结果直到用户关闭草稿，失败时预览仍可用。
const uploadedFiles = new WeakMap()

function shelfHeaders(scope = shelfId) {
  return { 'Content-Type': 'application/json', 'X-Shelf-Id': scope }
}

function setCompanionIssue(issue) {
  if (provider.isLocal || issue === companionIssue) return
  companionIssue = issue
  refreshBadge()
  refreshSaveStatus()
}

function checkPairing(response) {
  if (response.status === 401) setCompanionIssue('pair')
  else if (companionIssue === 'offline' && (response.ok || response.status === 409)) setCompanionIssue('')
}

async function readShelf() {
  const r = await fetch('/api/shelf/snapshot')
  checkPairing(r)
  const data = await r.json()
  if (!r.ok) throw Error(data.error || '无法读取本机书库。')
  return data
}

function savedLabel() {
  if (unsaved.has(book.id)) return '讲稿未保存'
  if (saveStatus === 'pending') return '保存中…'
  if (saveStatus === 'failed') return '未保存'
  return saveStatus === 'saved' ? '已保存' : '正在读取…'
}

function refreshSaveStatus() {
  const text = savedLabel()
  const badge = $('.saved')
  if (badge) badge.innerHTML = icon(text === '已保存' ? 'CircleCheck' : 'Info', 15) + text
  const note = $('#notestatus')
  if (note) note.textContent = saveStatus === 'saved' ? '已保存到书库' : saveStatus === 'pending' ? '保存中…' : '未保存，请重试'
  const banner = $('#saveWarning')
  if (!banner) return
  banner.hidden = !companionIssue && !saveError && !unsaved.size && !reloadReason
  if (banner.hidden) return
  if (companionIssue === 'pair') {
    const message = saveStatus === 'saved' ? '与电脑的配对已失效。' : '配对已失效，修改暂存本页。'
    banner.innerHTML = '<span>' + message + '</span>' + btn('reconnect', '重新配对', 'chip compactChip')
    return
  }
  if (companionIssue === 'offline' && !saveError && !reloadReason) {
    banner.textContent = '电脑连接已断开，正在重连…'
    return
  }
  const [action, title] = reloadReason ? ['reviewreload', '查看更新']
    : syncConflict ? ['resolve', '查看冲突'] : ['resave', '重试保存']
  banner.innerHTML = '<span>' + esc(reloadReason || saveError || '讲稿还没有写入书库，请在关闭前重试。') + '</span>' +
    btn(action, title, 'chip compactChip')
}

// 留在原页完成配对，旧稿仍按原书库标识和编辑前的值检查冲突。
async function reconnectCompanion(pin) {
  if (companionIssue !== 'pair' || provider.isLocal) return
  try {
    const response = await fetch('/api/lan/pair', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }),
    })
    if (!response.ok) return notice((await response.json()).error || '配对失败，请重试。')
  } catch {
    return notice('无法连接电脑，请检查陪读服务和网络。')
  }
  await saving
  closeModal(true)
  setCompanionIssue('')
  if (!savedState) return restoreBooks()
  if (await flushState()) {
    await refreshCompanion()
    if (!companionIssue) notice('已重新连接电脑书库')
  }
}

function replaceBook(item, saved) {
  if (!Object.hasOwn(saved, 'prepResume')) delete item.prepResume
  Object.assign(item, saved)
}

async function retryWrites() {
  if (!(await flushState())) return false
  try {
    for (const [id, plan] of unsaved) {
      const item = books.find((entry) => entry.id === id)
      if (!item || jobInfo?.book === item) return false
      replaceBook(item, await saveShelfBook(item))
      if (plan) state.plans[id] = plan
      unsaved.delete(id)
    }
    return flushState()
  } catch (e) {
    markPersistence('failed', e.message)
    return false
  }
}

function markPersistence(status, message = '') {
  saveStatus = status
  saveError = message
  refreshSaveStatus()
}

function save(immediate = false) {
  if (!savedState || switchingShelf || syncConflict) return Promise.resolve(false)
  clearTimeout(stateTimer)
  markPersistence('pending')
  if (immediate) return flushState()
  stateTimer = setTimeout(flushState, 180)
}

// 同一时刻只写一批。等待服务器确认期间继续输入的内容会进入下一批。
function flushState() {
  clearTimeout(stateTimer)
  if (!savedState || syncConflict) return Promise.resolve(false)
  if (saving) return saving
  const scope = shelfId
  saving = (async () => {
    try {
      while (scope === shelfId) {
        const sent = structuredClone(state)
        const changes = stateTools.changesBetween(savedState, sent)
        if (!changes.length) {
          markPersistence('saved')
          return true
        }
        if (companionIssue === 'pair') throw Error('请重新配对后保存。')
        const body = JSON.stringify({ changes })
        const r = await fetch('/api/shelf/state', {
          method: 'PATCH', headers: shelfHeaders(scope), body,
          keepalive: new Blob([body]).size < 60000,
        })
        const data = await r.json()
        if (scope !== shelfId) return false
        checkPairing(r)
        if (!r.ok) {
          if (data.conflict && data.state) syncConflict = stateTools.normalizeState(data.state, books)
          else if (r.status === 409) reloadReason = data.error
          throw Error(data.error || '无法保存修改，请检查书库后重试。')
        }
        savedState = sent
        if (data.version === shelfVersion + 1) shelfVersion = data.version
      }
    } catch (e) {
      if (scope === shelfId) {
        const disconnected = e.name === 'TypeError'
        if (disconnected && companionIssue !== 'pair') setCompanionIssue('offline')
        markPersistence('failed', disconnected ? '书库连接已中断，修改尚未保存。' : e.message)
        if (modal.open) notice(saveError)
      }
    }
    return false
  })().finally(() => { saving = null })
  return saving
}

function shelfWriteError(response, message) {
  if (response.status === 409) {
    reloadReason = message
    refreshSaveStatus()
  }
  return Error(message)
}

// 当原书页已移除或书库已切换，不能把旧稿强制写进新位置。
function reviewReload() {
  if (!reloadReason) return
  if (job || preview || saving || writingBooks) return notice('请先处理正在进行的任务。')
  const changes = stateTools.changesBetween(savedState, state)
  const drafts = []
  for (const { path, value } of changes) {
    if (path[0] === 'edits' && typeof value === 'string' && value) drafts.push(value)
    if (path[0] === 'history' && value?.note) drafts.push(value.note)
  }
  for (const b of books.filter((item) => unsaved.has(item.id))) {
    drafts.push('《' + b.name + '》')
    const cp = b.prepResume
    if (cp) for (const [n, original, text] of cp.facts || []) drafts.push('第 ' + n + ' 页 ' + [original, text].filter(Boolean).join('\n'))
    for (const [i, p] of (cp?.pages || b.pages).entries()) {
      drafts.push('第 ' + (p.number || i + 1) + ' 页\n' +
        [p.title, p.original, p.script, p.hint, p.bridge, p.question, p.yes, p.no].filter(Boolean).join('\n'))
    }
  }
  const pending = changes.length || unsaved.size
  popup('reload', '书库已更新', '<p>' + esc(reloadReason) + '</p>' +
    (pending ? '<p class="warn">重新载入将放弃当前窗口尚未保存的修改。</p>' : '') +
    (drafts.length ? '<label class="field">可先复制以下文字留存<textarea rows="7" readonly>' +
      esc(drafts.join('\n\n')) + '</textarea></label>' : '') +
    '<div class="row wrapRow">' + btn('close', '返回工作台', 'ghost') +
    btn('confirmreload', pending ? '放弃修改并载入' : '重新载入', 'ghost') + '</div>')
}

async function reloadLatest() {
  if (panel !== 'reload' || !reloadReason || switchingShelf || job || saving || writingBooks) return
  switchingShelf = true
  try {
    const data = await readShelf()
    clearTimeout(stateTimer)
    unsaved.clear()
    lastEdit = retry = null
    closeModal(true)
    loadSnapshot(data, true)
  } catch (e) {
    notice(e.message || '书库读取失败，请稍后重试。')
  } finally {
    switchingShelf = false
  }
}

function showConflicts() {
  if (!syncConflict) return
  const conflicts = conflictingChanges()
  const format = (v) => esc(typeof v === 'string' ? v : JSON.stringify(v) ?? '已移除')
  popup('conflict', '同一处内容有两个版本',
    conflicts.map(({ value, remote }) =>
      '<div class="hint conflictText"><strong>当前设备</strong><p>' + format(value) +
      '</p><strong>书库中的新版本</strong><p>' + format(remote) + '</p></div>').join('') +
    '<div class="row wrapRow">' + btn('keepremote', '保留书库版本', 'ghost') +
    primary('keeplocal', '保留当前设备版本') + '</div>')
}

function conflictingChanges() {
  const items = []
  for (const op of stateTools.changesBetween(savedState, state)) {
    try {
      stateTools.applyChanges(syncConflict, [op])
    } catch {
      const [k, id, field] = op.path
      const remote = field ? syncConflict[k][id]?.[field]
        : Array.isArray(syncConflict[k]) ? syncConflict[k].find((v) => v.id === id) : syncConflict[k][id]
      items.push({ ...op, remote })
    }
  }
  return items
}

async function resolveConflicts(keepLocal) {
  if (!syncConflict) return
  const conflicts = new Set(conflictingChanges().map((x) => JSON.stringify(x.path)))
  const edits = stateTools.changesBetween(savedState, state)
    .filter((op) => keepLocal || !conflicts.has(JSON.stringify(op.path)))
  state = stateTools.applyChanges(syncConflict, edits, false)
  savedState = syncConflict
  syncConflict = null
  closeModal(true)
  render()
  if (await save(true)) notice('已保存所选版本')
}

async function uploadImageToShelf(bookId, file, scope) {
  const mime = resolveImageMime(file)
  if (!mime) throw Error('请使用 JPG、PNG、WebP 或其他支持的图片格式。')
  const r = await fetch(`/api/shelf/books/${encodeURIComponent(bookId)}/images`, {
    method: 'POST',
    headers: {
      'X-Shelf-Id': scope,
      'Content-Type': mime,
      'X-File-Name': encodeURIComponent(file.name || 'page.' + formats[mime]),
    },
    body: file,
  })
  const data = await r.json()
  if (!r.ok) throw shelfWriteError(r, data.error || '图片上传失败')
  return data
}

async function saveShelfBook(item, removedPageIds = []) {
  writingBooks++
  try {
    return await writeShelfBook(item, removedPageIds)
  } finally {
    writingBooks--
  }
}

async function writeShelfBook(item, removedPageIds) {
  const scope = shelfId
  if (!scope || switchingShelf) throw Error('请等书库读取完成后再保存。')
  const payload = { ...item, pages: [], removedPageIds }
  for (const { file, src, ...fields } of item.pages) {
    if (file && !fields.stored?.file) {
      let upload = uploadedFiles.get(file)
      if (!upload || upload.scope !== scope || upload.id !== item.id) {
        const { file: name, ext, type } = await uploadImageToShelf(item.id, file, scope)
        upload = { scope, id: item.id, stored: { file: name, ext, type } }
        uploadedFiles.set(file, upload)
      }
      fields.stored = upload.stored
    }
    payload.pages.push(fields)
  }
  const r = await fetch(`/api/shelf/books/${encodeURIComponent(item.id)}`, {
    method: 'PUT',
    headers: shelfHeaders(scope),
    body: JSON.stringify(payload),
  })
  const data = await r.json()
  if (!r.ok) throw shelfWriteError(r, data.error || '保存绘本失败')
  if (scope !== shelfId) throw Error('书库已变化，请重新载入。')
  return bindImages(data.book, scope)
}

function bindImages(item, scope) {
  for (const p of item.pages) {
    if (p.src?.startsWith('/api/shelf/')) p.src = p.src.split('?')[0] + '?shelf=' + scope
  }
  return item
}

async function deleteShelfBook(item) {
  if (!(await flushState())) throw Error(saveError || '还有修改没有保存。')
  const bookId = item.id
  const r = await fetch(`/api/shelf/books/${encodeURIComponent(bookId)}`, { method: 'DELETE', headers: { ...shelfHeaders(), 'If-Match': item.revision } })
  const data = await r.json()
  if (!r.ok) throw shelfWriteError(r, data.error || '删除绘本失败')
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
  if (switchingShelf || writingBooks || job || preview || unsaved.size) throw Error('请先处理未完成的备课或未保存的讲稿。')
  if (savedState && !(await flushState())) throw Error(saveError || '请先保存当前修改。')
  switchingShelf = true
  try {
    const r = await fetch('/api/shelf/folder', {
      method: 'POST', headers: shelfHeaders(shelfId || (await (await fetch('/api/shelf/changes')).json()).shelfId), body: JSON.stringify({ path, mode }),
    })
    const data = await r.json()
    if (!r.ok) throw Error(data.error || '切换书库失败')
    await reloadShelfFromDisk()
    return data.folder
  } finally {
    switchingShelf = false
  }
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
