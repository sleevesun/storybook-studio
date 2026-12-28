export * from './guide.mjs'
// 展示、备课和断点校验共用示例书的原图顺序。
const numbered = (id, count) => Array.from({ length: count }, (_, i) => id + i)
export const sampleImages = {
  sock: ['sock0', 'sock1', 'sock2', 'sock3', 'hero', 'sock4', 'sock5'],
  bear: ['bear0', 'bear1', 'bear2', 'bear3'],
  train: ['train0', 'train1', 'train2', 'train3', 'train4', 'train5', 'train6'],
  leaf: ['leaf0', 'leaf1', 'leaf2', 'leaf3', 'leaf4'],
  bubble: numbered('bubble', 7),
  quilt: numbered('quilt', 7),
  moon: numbered('moon', 5),
  cake: numbered('cake', 5),
  ball: numbered('ball', 7),
  flower: numbered('flower', 7),
  drum: numbered('drum', 7),
  shadow: numbered('shadow', 7),
  letter: numbered('letter', 5),
  lights: numbered('lights', 5),
  hide: numbered('hide', 5),
  echo: numbered('echo', 5),
}

// 浏览器与本机服务共用同一套书页标识和增量合并规则。
export const pageId = (page, index) =>
  page?.pageId || (page?.stored?.file ? 'img-' + page.stored.file : 'page-' + index)
export const editKey = (book, i) => book.id + '-' + pageId(book.pages[i], i)

export function position(book, saved) {
  const i = Number.isInteger(saved) ? saved : book.pages.findIndex((p, j) => pageId(p, j) === saved)
  return Math.max(0, Math.min(i, book.pages.length - 1))
}

// 调序前先把旧版按页码保存的笔记、阅读位置绑定到原图。
export function migratePages(state, book) {
  const old = state.pos?.[book.id]
  if (Number.isInteger(old) && book.pages[old]) state.pos[book.id] = pageId(book.pages[old], old)
  if (!state.edits) return
  book.pages.forEach((_, i) => {
    const key = book.id + '-' + i
    if (!Object.hasOwn(state.edits, key)) return
    const dest = editKey(book, i)
    state.edits[dest] = { ...state.edits[key], ...state.edits[dest] }
    delete state.edits[key]
  })
}

const defaultChild = { name: '小绵', age: 3, months: 6, level: 1, reply: 0 }
const profileMax = { age: 12, months: 11, level: 2, reply: 2 }
const validName = name => typeof name === 'string' && !!name.trim() && name.length <= 8
const validChildNumber = (key, n) => Number.isInteger(n) && n >= 0 && n <= profileMax[key]
const validChild = child => validName(child?.name) &&
  Object.keys(profileMax).every(key => validChildNumber(key, child[key]))
const validId = key => typeof key === 'string' && /^[\w.-]{1,160}$/.test(key) && !Object.hasOwn(Object.prototype, key)
export const fontOptions = [[0.85, '小'], [1, '标准'], [1.2, '大'], [1.4, '特大']]
const validFont = n => fontOptions.some(([size]) => n === size)

// 早期书库只有顶层的孩子信息。保留已有档案的标识和有效字段，补齐损坏或缺失的值。
function readProfiles(raw) {
  const children = Array.isArray(raw.profiles) ? raw.profiles.filter(p => validId(p?.id)) : []
  if (!children.length) {
    const { name, age, months, level, reply } = raw
    children.push({ id: 'p-default', name, age, months, level, reply })
  }
  return children.map(child => {
    const restored = { ...child, name: validName(child.name) ? child.name.trim() : defaultChild.name }
    for (const key of Object.keys(profileMax)) {
      const n = typeof child[key] === 'string' && /^\d+$/.test(child[key]) ? Number(child[key]) : child[key]
      restored[key] = validChildNumber(key, n) ? n : defaultChild[key]
    }
    return restored
  })
}

export function syncProfiles(state) {
  const active = state.profiles.find((p) => p.id === state.activeProfile) || state.profiles[0]
  state.activeProfile = active.id
  for (const field of ['name', 'age', 'months', 'level', 'reply']) state[field] = active[field]
}

// 语速与语气都是播放偏好，调节它们不应改写已生成的讲稿。
export const speedRange = { min: 0.5, max: 1.5, step: 0.01 }
export const validSpeed = v => Number.isFinite(v) && v >= speedRange.min && v <= speedRange.max
// 朗读风格也会改变实际速度。试听、合成与播放中调整都按同一规则取值。
export const speechRate = (speed, multiplier = 1) =>
  Math.min(speedRange.max, Math.max(speedRange.min, Math.round(speed * multiplier * 100) / 100))
export const validIntensity = v => Number.isInteger(v) && v >= 0 && v <= 100
const validLayout = v => v === 'side' || v === 'picture'

export function normalizeState(raw = {}, books = []) {
  const state = {
    theme: 'auto', ttsVoice: '', ttsVoiceZh: '', showOriginal: true, autoRead: false,
    show: true, edits: {}, pos: {}, plans: {}, history: [],
    parentLevel: 0, helpMode: raw.show === false ? 'plain' : 'auto', favorites: [],
    ...structuredClone(raw),
    profiles: readProfiles(raw),
    font: validFont(raw.font) ? raw.font : 1,
    speed: validSpeed(raw.speed) ? Math.round(raw.speed * 100) / 100 : 0.87,
    intensity: validIntensity(raw.intensity) ? raw.intensity : 50,
    readerLayout: validLayout(raw.readerLayout) ? raw.readerLayout : 'side',
  }
  syncProfiles(state)
  state.history = (state.history || []).map((h, i) => ({ ...h, id: h.id || 'old-' + i }))
  for (const b of books) migratePages(state, b)
  // 示例书页不允许调序，旧书库中可能还没有对应的讲稿文件。
  for (const id of Object.keys(sampleImages)) {
    const keys = Object.keys(state.edits).filter((k) => k.startsWith(id + '-') && /^\d+$/.test(k.slice(id.length + 1)))
    for (const key of keys) {
      const dest = id + '-page-' + key.slice(id.length + 1)
      state.edits[dest] = { ...state.edits[key], ...state.edits[dest] }
      delete state.edits[key]
    }
    if (Number.isInteger(state.pos[id])) state.pos[id] = 'page-' + state.pos[id]
  }
  return state
}

const fields = new Set([
  'activeProfile', 'speed', 'intensity', 'readerLayout', 'theme', 'ttsVoice', 'ttsVoiceZh', 'showOriginal', 'autoRead',
  'font', 'show', 'layout', 'currentBook', 'parentLevel', 'helpMode',
])
const lists = new Set(['history', 'profiles', 'favorites'])
const maps = new Set(['pos', 'plans'])
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const keysOf = (a, b) => new Set([...Object.keys(a), ...Object.keys(b)])

// 只上传确实改动的字段。每一项同时带上编辑前的值，防止覆盖别人刚写的内容。
export function changesBetween(base, draft) {
  const changes = []
  const diff = (path, before, value) => {
    if (!equal(before, value)) changes.push({ path, before, value })
  }
  for (const k of fields) diff([k], base[k], draft[k])
  for (const k of maps) {
    for (const id of keysOf(base[k], draft[k])) diff([k, id], base[k][id], draft[k][id])
  }
  for (const key of keysOf(base.edits, draft.edits)) {
    const a = base.edits[key] || {}, b = draft.edits[key] || {}
    for (const field of keysOf(a, b)) diff(['edits', key, field], a[field], b[field])
  }
  for (const k of lists) {
    const a = Object.fromEntries(base[k].map((x) => [x.id, x]))
    const b = Object.fromEntries(draft[k].map((x) => [x.id, x]))
    for (const id of keysOf(a, b)) diff([k, id], a[id], b[id])
  }
  return changes
}

export class StateConflict extends Error {}
export class InvalidChange extends Error {}

export function applyChanges(current, changes, check = true) {
  const next = structuredClone(current)
  if (!Array.isArray(changes)) throw new InvalidChange()
  for (const change of changes) {
    const { path, before, value } = change || {}
    if (!Array.isArray(path) || !path.every(validId)) throw new InvalidChange()
    const [k, id, field] = path
    if (k === 'speed' && !validSpeed(value)) throw new InvalidChange()
    if (k === 'intensity' && !validIntensity(value)) throw new InvalidChange()
    if (k === 'readerLayout' && !validLayout(value)) throw new InvalidChange()
    if (k === 'font' && !validFont(value)) throw new InvalidChange()
    if (k === 'activeProfile' && !validId(value)) throw new InvalidChange()
    if (k === 'profiles' && value !== undefined && !validChild(value)) throw new InvalidChange()
    if (k === 'parentLevel' && ![0,1,2,3].includes(value)) throw new InvalidChange()
    if (k === 'helpMode' && !['auto','full','pair','plain','cue'].includes(value)) throw new InvalidChange()
    if (k === 'favorites' && value !== undefined &&
        (typeof value?.text !== 'string' || !value.text.trim() || value.text.length > 6000 ||
        ['zh','use','easy','bookName','bookId','pageId'].some(key => typeof value[key] !== 'string'))) throw new InvalidChange()
    let target, prop
    if (k === 'edits' && path.length === 3) {
      target = next.edits[id] ??= {}
      prop = field
    } else if (maps.has(k) && path.length === 2) {
      target = next[k]
      prop = id
    } else if (lists.has(k) && path.length === 2) {
      target = next[k]
      prop = target.findIndex((item) => item.id === id)
      if (value !== undefined && value?.id !== id) throw new InvalidChange()
    } else if (fields.has(k) && path.length === 1) {
      target = next
      prop = k
    } else throw new InvalidChange()
    const actual = target[prop]
    if (equal(actual, value)) continue
    // 翻页只更新该书的进度。笔记、手改讲稿、档案等冲突需由用户决定。
    if (check && !fields.has(k) && k !== 'pos' && !equal(actual, before)) {
      throw new StateConflict('另一台设备修改了同一处内容。请选择要保留的版本。')
    }
    if (value === undefined) {
      if (lists.has(k)) target.splice(prop, 1)
      else delete target[prop]
      if (k === 'edits' && !Object.keys(target).length) delete next.edits[id]
    } else if (prop === -1) target.push(value)
    else target[prop] = value
  }
  if (!next.profiles.some(child => child.id === next.activeProfile))
    throw new StateConflict('孩子档案已更新，请重新读取。')
  syncProfiles(next)
  return next
}

import { effectivePage, scriptLines, stageTips, readStage, translationFor } from './guide.mjs'

// 打印、浏览器下载及本机服务导出都从同一份生效内容生成，包含家长手改与笔记。
export function handout(book, state={}) {
  const family=book.family || {}
  const sections=[]
  const add=(title,rows) => sections.push({title,rows:rows.filter(row=>row[1]).map(([k,t,zh])=>[k,t,translationFor(t,zh)])})
  const stage=stageTips[readStage(state,book.id)]
  add('全书导读',[
    ['原文语言',book.lang],['总页数',book.pages.length+' 页'],['故事梗概',book.summary],
    [stage[0],stage[1]],['这次可以这样讲',book.goal],['开场',family.opening],
    ['语气与节奏',family.rhythm],['留意',family.caution],
    ...(book.beats||[]).map(([i,t,tip])=>['第 '+(i+1)+' 页 · '+t,tip]),
    ['重复句型',book.words?.join('  /  ')],
  ])
  book.pages.forEach((raw,i)=>{
    const e=state.edits?.[editKey(book,i)] || state.edits?.[book.id+'-'+i] || {}
    const p=effectivePage(book,i,state,e), c=p.coach || {}
    add('第 '+(i+1)+' 页 · '+p.title,[
      ['绘本原文',p.original,c.originalZh],['看画面',c.scene],['怎么讲',c.how],['提词',c.cue],
      ...scriptLines(p.line).map((t,n)=>[n===0?'讲稿':'',t,c.lines?.[n]?.zh]),
      ...(p.vocab||[]).map(x=>['重点词句',typeof x==='string'?x:[x.word,x.phonetic,x.meaning].filter(Boolean).join(' ')]),
      ...(p.details||[]).map((d,n)=>[d[0] || d.label,d[1] || d.line,c.detailZh?.[n]]),
      ...(p.question ? [['邀请孩子',p.question,c.questionZh],['指图或做动作',c.gesture,c.gestureZh],
        ['孩子回答了',p.yes,c.yesZh],['没回应',p.no,c.noZh],['有不同想法',c.other,c.otherZh]] : []),
      ['家长提醒',p.hint],[i===book.pages.length-1?'读完以后':'翻页前',p.bridge,c.bridgeZh],['我的笔记',p.note],
    ])
  })
  if (book.family) add('读完一起玩',[
    ['家庭游戏',family.game],['下次再读',family.reread],
    ...(family.life||[]).map(({phrase,zh,use})=>[use,phrase,zh]),
  ])
  return sections
}
export function formatBookMarkdown(book,state={}) {
  const clean = t=>String(t||'').replace(/</g,'&lt;').replace(/!\[/g,'!\\[')
  const lines=['# '+clean(book.name),book.en?'> '+clean(book.en):'']
  for (const section of handout(book,state)) {
    lines.push('','## '+clean(section.title))
    for (const [k,t,zh] of section.rows) lines.push('',
      (k?'**'+clean(k)+'**　':'')+clean(t)+(zh && zh!==t?'  \n'+clean(zh):''))
  }
  return lines.join('\n')+'\n'
}
