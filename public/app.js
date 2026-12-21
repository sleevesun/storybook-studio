const $ = (s) => document.querySelector(s),
  root = $('#app'),
  modal = $('#modal')

const esc = (x) =>
  String(x ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

const icon = (n, s = 18) =>
  '<svg aria-hidden="true" width="' +
  s +
  '" height="' +
  s +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">' +
  (glyphs[n] || '') +
  '</svg>'

const btn = (act, html, cl = '', title = '', other = '') =>
  `<button type="button" class="${cl}" data-do="${act}" ${title ? 'title="' + esc(title) + '" aria-label="' + esc(title) + '"' : ''} ${other}>${html}</button>`

const ib = (act, name, title, size = 19, cl = '', extra = '') =>
  btn(act, icon(name, size), 'iconbtn ' + cl, title, extra)

const primary = (act, text, ic) => btn(act, (ic ? icon(ic) : '') + text, 'primary')

const opt = (options, value) =>
  options
    .map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(value) ? 'selected' : ''}>${esc(t)}</option>`)
    .join('')

const label = (text, control) => '<label class="field"><span>' + text + '</span>' + control + '</label>'

const logo = `<svg viewBox="0 0 48 44" width="42" height="40" aria-hidden="true"><path fill="#FFBD53" d="M24 11Q25 3 35 2Q34 11 24 11"/><path fill="#FF8959" d="M21 11Q21 4 13 4Q13 11 21 11"/><path fill="#F5633D" d="M23 15C19 11 10 9 4 10Q1 10 1 13L3 34Q3 37 6 37Q16 37 22 41L24 42 26 41Q32 37 42 37Q45 37 45 34L47 13Q47 10 44 10C38 9 29 11 25 15Z"/><g fill="white"><ellipse cx="15" cy="23.2" rx="1.85" ry="2.55"/><ellipse cx="33" cy="23.2" rx="1.85" ry="2.55"/></g><path stroke="#fff" stroke-width="2.3" stroke-linecap="round" fill="none" d="M20 27Q24 32 28 27"/></svg>`

const unsaved = new Set()
const params = new URLSearchParams(location.search),
  modes = { A: '图文对照', B: '全书长卷', C: '故事分镜' }

let state = {
  name: '朵朵',
  age: 3,
  months: 6,
  level: 1,
  reply: 0,
  profiles: [],
  activeProfile: '',
  speed: 0.87,
  theme: 'auto',
  ttsVoice: '',
  showOriginal: true,
  autoRead: false,
  edits: {},
  pos: { sock: 4 },
  font: 1,
  show: true,
  plans: {},
  history: [],
}

const key = 'picture-book-studio:v1'
let local = true
try {
  Object.assign(state, initialState(key))
} catch {
  local = false
}

function syncProfiles() {
  if (!Array.isArray(state.profiles) || !state.profiles.length) {
    state.profiles = [
      {
        id: 'p-default',
        name: state.name || '朵朵',
        age: Number(state.age ?? 3),
        months: Number(state.months ?? 6),
        level: Number(state.level ?? 1),
        reply: Number(state.reply ?? 0),
      },
    ]
    state.activeProfile = 'p-default'
  }
  const active = state.profiles.find((p) => p.id === state.activeProfile) || state.profiles[0]
  state.activeProfile = active.id
  state.name = active.name
  state.age = active.age
  state.months = active.months
  state.level = active.level
  state.reply = active.reply
}
syncProfiles()

function save(immediate = false) {
  try {
    localStorage.setItem(key, JSON.stringify(state))
  } catch {}
  persistServerState(state, immediate)
    .then(() => {
      local = true
    })
    .catch(() => {
      local = false
    })
}

const age = () =>
  state.age + ' 岁' + (+state.months === 6 ? '半' : state.months ? ' ' + state.months + ' 个月' : '')

let variant = Object.hasOwn(modes, params.get('variant')) ? params.get('variant') : state.layout || 'A'
let view = params.get('view') === 'library' ? 'library' : 'work',
  book = books.find((b) => b.id === params.get('book')) || books[0],
  idx = state.pos[book.id] ?? 0,
  tab = 0,
  timer,
  speakId = '',
  utter = null,
  audioEl = null,
  audioUrl = '',
  ttsAbort = null,
  autoReadTimer = null,
  panel = '',
  modalDirty = false,
  lastEdit = null,
  readMore = '',
  zoom = 1,
  draft = null,
  manageDraft = null,
  fileTargetMode = 'upload',
  pendingFiles = 0

const pageKey = (i = idx, b = book) => b.id + '-' + i
const edit = (i = idx, b = book) => state.edits[pageKey(i, b)] || {}

function hasPageOverride(i = idx, b = book) {
  const e = edit(i, b)
  return Boolean(
    e.rewrite || e.text != null || e.original != null || e.bridge != null || e.hint != null || e.title != null || e.details != null || e.question != null,
  )
}

function change(fields, i = idx) {
  state.edits[pageKey(i)] = { ...edit(i), ...fields }
  save()
}

function page(i = idx, b = book) {
  const p = b.pages[i] || { title: '', original: '', text: ['', '', ''], details: [], hint: '', bridge: '' },
    e = edit(i, b),
    plan = state.plans[b.id] || {},
    lvl = e.level ?? plan.level ?? state.level
  const active = e.rewrite ?? p
  if (active.generated) {
    return {
      ...p,
      ...active,
      ...e,
      title: e.title ?? active.title ?? p.title ?? `第 ${i + 1} 页`,
      line: e.text ?? active.script ?? '',
      details: e.details ?? active.details ?? p.details ?? [],
      vocab: e.vocab ?? active.vocab ?? p.vocab ?? [],
      question: e.question ?? active.question ?? p.question ?? '',
      yes: e.yes ?? active.yes ?? p.yes ?? '',
      no: e.no ?? active.no ?? p.no ?? '',
      lvl: e.level ?? b.level ?? state.level,
      generated: true,
    }
  }
  const question = e.question ?? (state.reply === 2 ? p.advanced : p.question)
  const line = e.text ?? (Array.isArray(p.text) ? p.text[lvl] || p.text[0] || '' : '')
  return {
    ...p,
    ...e,
    title: e.title ?? p.title ?? `第 ${i + 1} 页`,
    line,
    question: question || '',
    details: e.details ?? p.details ?? [],
    vocab: e.vocab ?? p.vocab ?? [],
    yes:
      e.yes ??
      (state.reply === 2
        ? 'That’s an idea! Let’s look together.'
        : state.reply === 1
          ? 'You said it! ' + (p.yes || '')
          : p.yes || ''),
    no: e.no ?? p.no ?? '',
    lvl,
  }
}

function notice(s) {
  let t = $('#toast')
  if (modal.open) modal.appendChild(t)
  else document.body.appendChild(t)
  t.textContent = s
  t.classList.add('visible')
  clearTimeout(timer)
  timer = setTimeout(() => t.classList.remove('visible'), 2800)
}

function art(b, i, extra = '') {
  const safeIdx = Math.max(0, Math.min(i || 0, (b.pages?.length || 1) - 1))
  const p = b.pages[safeIdx]
  if (!p) return '<span class="art"></span>'
  if (p.src) {
    return `<span class="art custom ${extra}"><img src="${esc(p.src)}" alt="${esc(p.title || b.name)}" loading="lazy" style="transform:rotate(${Number(p.turn) || 0}deg)"></span>`
  }
  let n = b.id === 'sock' && safeIdx > 4 ? safeIdx - 1 : safeIdx
  const hero = b.id === 'sock' && safeIdx === 4
  return `<span role="img" aria-label="${esc(p.title || b.name)}" class="art ${extra}" style="background-image:var(--${hero ? 'hero' : b.id + n})"></span>`
}

function renderHeader() {
  return `<header><div class="top wrap"><div class="brand">${logo}<span>绘本搭子</span></div>
 <nav aria-label="主导航">${btn('library', icon('LibraryBig', 19) + '<span>绘本馆</span>', view === 'library' ? 'active' : '', '', view === 'library' ? 'aria-current="page"' : '')}${btn('work', icon('BookOpen', 19) + '<span>备课台</span>', view === 'work' ? 'active' : '', '', view === 'work' ? 'aria-current="page"' : '')}</nav>
 <div class="grow"></div>
 <span id="jobSlot">${jobBadge()}</span>
 ${serviceButton()}
 ${provider.isLocal ? ib('lan', 'QrCode', '手机 / Pad 局域网陪读', 20, 'lanBtn') : ''}
 ${ib('settings', 'Settings', '设置', 20, 'settings')}
 <span class="divider"></span>${btn('profile', '<span class="avatar" aria-hidden="true"></span><span class="name">' + esc(state.name) + '</span><span class="age">' + age() + '</span>' + icon('ChevronDown', 15), 'profile', '孩子档案')}</div></header>`
}

function titlebar() {
  const hasResume = Boolean(book.prepResume && !book.generated)
  return `<section class="bar"><div class="nameRow">${ib('library', 'ArrowLeft', '返回绘本馆', 21, 'back')}<h1>${esc(book.name)}</h1>
 <span class="saved">${icon(local && !unsaved.has(book.id) ? 'CircleCheck' : 'Info', 15)}${local && !unsaved.has(book.id) ? '已保存' : '仅本次有效'}</span></div>${layoutPicker()}<div class="row actions">
 ${provider.isLocal && book.custom ? btn('manage:' + books.indexOf(book), icon('Layers', 17) + '<span>书页</span>', 'ghost manageBtn', '管理书页（排序、删页、补页、设封面）') : ''}
 ${provider.isLocal ? btn('plan:' + books.indexOf(book), icon('Sparkles', 17) + '<span>' + (hasResume ? '续跑备课' : '整本备课') + '</span>', 'ghost prepareBtn', '整本备课') : ''}
 ${btn('outline', icon('BookOpenText', 18) + '<span>全书导读</span>', 'ghost', '全书导读')}
 ${btn('read', icon('Play', 16) + '开始陪读', 'primary start')}</div></section>`
}

const arrows = (i = idx) => [
  ib('prev', 'ChevronLeft', '上一页', 21, 'step', i === 0 ? 'disabled' : ''),
  ib('next', 'ChevronRight', '下一页', 21, 'step', i === book.pages.length - 1 ? 'disabled' : ''),
]

function rail() {
  const a = arrows()
  return `<div class="rail">${a[0]}<div class="thumbs ${book.pages.length > 7 ? 'many' : ''}">${book.pages
    .map((p, i) => {
      const title = page(i).title || p.title || `第 ${i + 1} 页`
      return btn(
        'page:' + i,
        art(book, i) + '<span>' + (i + 1) + '</span>',
        'thumb' + (i === idx ? ' chosen' : ''),
        '第 ' + (i + 1) + ' 页 · ' + title,
        i === idx ? 'aria-current="page"' : '',
      )
    })
    .join('')}</div>${a[1]}</div>`
}

function stage() {
  return `<div class="stage"><div class="picture" data-swipe>${btn('zoom', art(book, idx), 'expand', '放大当前书页')}<span class="count">${idx + 1} <i>/</i> ${book.pages.length}</span>${ib('zoom', 'Maximize2', '查看大图', 17, 'max')}</div>${rail()}</div>`
}

const tabs = ['本页讲稿', '画面细节', '亲子互动', '我的笔记']

const playBtn = (id, labelText = '', cl = '') => {
  const active = speakId === id
  const title = active
    ? '停止朗读'
    : '朗读' + (id === 'original' ? '原文' : id === 'all' ? '本页讲稿' : '这句话')
  return btn(
    'speak:' + id,
    icon(active ? 'Pause' : 'Volume2', 18) +
      (labelText ? '<span data-lbl="' + esc(labelText) + '">' + (active ? '停止' : labelText) + '</span>' : ''),
    'listen ' + cl + (active ? ' playing' : ''),
    title,
    `aria-pressed="${active}"`,
  )
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function english(text, words = book?.words) {
  const safe = esc(text)
  const list = Array.isArray(words) && words.length
    ? words
        .map((w) => String(w || '').trim())
        .filter((w) => w.length >= 2)
        .flatMap((w) => {
          const stripped = w.replace(/[.!?。！？]+$/g, '').trim()
          return stripped && stripped !== w ? [w, stripped] : [w]
        })
    : []
  if (!list.length) return safe
  const unique = [...new Set(list)].sort((a, b) => b.length - a.length)
  const pattern = new RegExp('(' + unique.map((w) => escapeRegExp(esc(w))).join('|') + ')', 'gi')
  return safe.replace(pattern, '<mark>$1</mark>')
}

function renderClickableLines(text, prefix = 'line', cls = 'lineBtn') {
  const rawLines = String(text || '').split('\n')
  let lineNo = 0
  return rawLines
    .map((line) => {
      const trimmed = line.trim()
      if (!trimmed) return '<div class="lineGap" aria-hidden="true"></div>'
      const id = prefix + lineNo++
      const active = speakId === id
      return `<button type="button" class="${cls}${active ? ' speakingLine' : ''}" data-do="speakline:${id}" data-text="${esc(trimmed)}" title="点击朗读这一句">${english(trimmed)}</button>`
    })
    .join('')
}

function renderVocab(vocab) {
  if (!Array.isArray(vocab) || !vocab.length) return ''
  return `<div class="vocabBox"><h3>${icon('Languages', 16)}重点词句（点按发音）</h3><div class="vocabList">${vocab
    .map((v, i) => {
      const w = typeof v === 'string' ? v : v.word || ''
      const ph = v?.phonetic ? `<span class="phonetic">${esc(v.phonetic)}</span>` : ''
      const mean = v?.meaning ? `<span class="meaning">${esc(v.meaning)}</span>` : ''
      if (!w) return ''
      return `<button type="button" class="vocabPill${speakId === 'vocab' + i ? ' playing' : ''}" data-do="speakline:vocab${i}" data-text="${esc(w)}" title="点按听发音"><b>${esc(w)}</b>${ph}${mean}</button>`
    })
    .join('')}</div></div>`
}

function content(p) {
  if (tab === 3) {
    return `<div class="notes"><h2>${icon('NotebookPen')}第 ${idx + 1} 页笔记</h2><textarea id="note" placeholder="写下你想补充的表达，或孩子喜欢的细节…" maxlength="3500">${esc(p.note)}</textarea><small id="notestatus">${p.note && local ? '已保存在本机' : '输入后自动保存'}</small></div>`
  }
  if (book.custom && !p.generated && !p.details?.length && !p.question && tab !== 0) {
    return (
      '<div class="empty">' +
      icon(tab === 1 ? 'ImagePlus' : 'MessageCircleQuestion', 32) +
      '<h2>为这一页补充' +
      tabs[tab] +
      '</h2><p>整本备课后会自动生成，也可点击本页编辑自行填写。</p><div class="row">' +
      btn('edit', '编辑本页', 'ghost') +
      btn('tab:3', '写笔记', 'ghost') +
      '</div></div>'
    )
  }
  if (tab === 1) {
    return p.details?.length
      ? `<div class="details">${p.details
          .map(
            ([zh, en], i) =>
              `<div><section><small>${esc(zh)}</small><p lang="en">${esc(en)}</p></section>${playBtn('detail' + i)}</div>`,
          )
          .join('')}</div>`
      : `<div class="empty"><p>本页还没有画面细节。</p>${btn('edit', '手动添加', 'ghost')}</div>`
  }
  if (tab === 2) {
    const replyLabel = p.generated
      ? '孩子有回应时顺着接话'
      : state.reply === 2
        ? '孩子说出了自己的想法'
        : state.reply === 1
          ? '孩子说了一个英文单词'
          : '孩子指对了或用中文回答'
    return p.question
      ? `<div class="interaction"><h2>${icon('MessageCircle', 18)}试着问一问 ${playBtn('question')}</h2><p lang="en" class="question">${esc(p.question)}</p>${[
          [replyLabel, p.yes],
          ['孩子没回应，示范给孩子看', p.no],
        ]
          .map(
            ([zh, en], i) =>
              `<section><small>${zh}</small><div><p lang="en">${esc(en)}</p>${playBtn(i ? 'no' : 'yes')}</div></section>`,
          )
          .join('')}</div>`
      : `<div class="empty"><p>本页还没有设置亲子互动问题。</p>${btn('edit', '手动添加', 'ghost')}</div>`
  }
  const blank = !p.line.trim()
  const scriptLabel = (book.teachLang === 'zh' ? '亲子讲稿' : book.teachLang === 'bilingual' ? '双语讲稿' : '英文讲稿')
  return `<div class="original" ${!p.original && (p.generated || book.lang === '无字') ? 'hidden' : ''}><h2>${icon('BookOpen', 18)}绘本原文</h2><div><p lang="${book.lang === '中文' ? 'zh' : 'en'}">${esc(p.original || (p.generated ? '本页没有可辨认的文字' : '还没有填写原文'))}</p>${p.original ? playBtn('original') : ''}</div></div>
 <div class="script"><div class="row"><h2>${icon('Sparkles', 18)}${scriptLabel}</h2><div class="grow"></div>${blank ? '' : playBtn('all', '试听')}${ib('edit', 'SquarePen', '编辑本页讲稿、细节与互动', 18, 'edit')}</div>
 ${
   blank
     ? '<div class="empty"><p>可以生成整本讲稿，或先手写这一页。</p>' +
       (provider.isLocal ? primary('plan:' + books.indexOf(book), '整本备课', 'Sparkles') : '') +
       btn('edit', '手写本页', 'chip') +
       '</div>'
     : '<div class="lines" lang="' + (book.teachLang === 'zh' ? 'zh-CN' : 'en') + '">' + renderClickableLines(p.line, 'wline', 'lineBtn') + '</div>'
 }</div>
 ${renderVocab(p.vocab)}
 ${p.bridge || p.hint ? `<div class="hint"><h3>${icon('Lightbulb', 17)}${idx === book.pages.length - 1 ? '读完以后' : '翻页提示'}</h3><p lang="en">${esc(p.bridge)}</p><div>${esc(p.hint)}</div></div>` : ''}`
}

function toolbox() {
  const canRestore = Boolean(book.pages[idx]?.generated && hasPageOverride())
  return `<div class="tools">
 ${lastEdit?.key === pageKey() ? btn('undo', icon('Undo2', 16) + '撤销', 'chip') : ''}
 ${canRestore ? btn('resetpage', icon('RotateCcw', 15) + '恢复生成稿', 'chip', '清除本页手动覆盖，恢复整本生成的版本') : ''}
 ${
   provider.isLocal
     ? btn('adjust', icon('WandSparkles', 16) + 'AI 改写', 'tune') +
       btn('easy', page().lvl === 0 ? '改难一点' : '改简单点', 'chip', '打开 AI 改写并预填难度调整') +
       btn('fun', '更生动', 'chip', '打开 AI 改写并预填拟声与动作要求') +
       btn('ask', '加互动', 'chip', '打开 AI 改写并预填互动问题')
     : '<small class="sub">点按任意一句即可跟读</small>'
 }
 ${ib('copy', 'Copy', '复制本页讲稿', 17, 'copy')}</div>`
}

function panelUI() {
  return `<section class="sheet"><div class="tabs" role="tablist" aria-label="本页内容切换">${tabs
    .map(
      (name, i) =>
        btn(
          'tab:' + i,
          name + (i === 3 && edit().note ? '<i></i>' : ''),
          tab === i ? 'active' : '',
          '',
          `role="tab" aria-selected="${tab === i}"`,
        ),
    )
    .join('')}</div><div class="panelBody fade" id="current" role="tabpanel">${content(page())}</div>${tab === 0 ? toolbox() : ''}</section>`
}

function VariantA() {
  return '<div class="desk">' + stage() + panelUI() + '</div>'
}

function VariantB() {
  return `<div class="flow"><aside aria-label="全书目录"><h2>全书目录</h2>${book.pages
    .map((s, i) => btn('jump:' + i, '<span>' + (i + 1) + '</span>' + esc(page(i).title), i === idx ? 'selected' : ''))
    .join('')}</aside><div>${book.pages
    .map((s, i) => {
      const p = page(i)
      return `<article id="story${i}">${btn('open:' + i, art(book, i), 'crop', '打开第 ' + (i + 1) + ' 页')}<div><h3>${i + 1} · ${esc(p.title)}</h3><p lang="en">${esc(p.line || '点击编辑讲稿')}</p><small>${esc(p.bridge)}</small><div class="row">${btn('open:' + i, '本页备课' + icon('ArrowUpRight', 16), 'chip')}${ib('edit:' + i, 'PenLine', '编辑讲稿')}</div></div></article>`
    })
    .join('')}</div></div>`
}

function VariantC() {
  return `<div class="grid storyboard">${book.pages
    .map((s, i) => {
      const p = page(i)
      return `<article class="scene ${i === idx ? 'chosen' : ''}">${btn('open:' + i, art(book, i) + '<b>' + (i + 1) + ' · ' + esc(p.title) + '</b><p>' + esc((p.line || '').split('\n')[0] || '写下本页讲稿') + '</p>', 'cardMain', '打开第 ' + (i + 1) + ' 页')}<div class="row">${btn('open:' + i, '本页备课' + icon('ArrowUpRight', 15), 'chip')}${ib('edit:' + i, 'PenLine', '编辑讲稿')}</div></article>`
    })
    .join('')}</div>`
}

function layoutPicker() {
  return (
    '<div class="layouts" role="group" aria-label="备课布局">' +
    Object.entries(modes)
      .map(([v, t]) =>
        btn(
          'layout:' + v,
          icon({ A: 'Columns2', B: 'GalleryVerticalEnd', C: 'LayoutGrid' }[v], 16) + '<span>' + t + '</span>',
          v === variant ? 'on' : '',
          t,
          'aria-pressed="' + (variant === v) + '"',
        ),
      )
      .join('') +
    '</div>'
  )
}

function readCountFor(bookId) {
  return (state.history || []).filter((h) => h.bookId === bookId).length
}

function library() {
  const totalReads = (state.history || []).length
  return `<section class="bar"><h1>我的绘本馆</h1><div class="row actions">
  ${btn('history', icon('Calendar', 17) + '<span>共读记录' + (totalReads ? ' (' + totalReads + ')' : '') + '</span>', 'ghost', '查看共读打卡记录')}
  ${provider.isLocal ? primary('upload', '添加绘本', 'Plus') : ''}
  </div></section>
  <div class="grid shelves">${books
    .map((b, i) => {
      const count = readCountFor(b.id)
      const statusText = b.prepResume
        ? '备课待续（已存 ' + (b.prepResume.pages?.length || 0) + ' 页）'
        : state.pos[b.id] != null
          ? '上次读到第 ' + (state.pos[b.id] + 1) + ' 页'
          : b.custom
            ? '已导入'
            : '示例绘本'
      return `<article class="shelf">
        <button type="button" class="shelfMain" data-do="book:${i}" aria-label="打开绘本《${esc(b.name)}》">
          ${art(b, b.cover)}
        </button>
        <div class="shelfInfo">
          <div class="shelfHead">
            <h2 data-do="book:${i}" class="shelfTitle">${esc(b.name)}</h2>
            ${count ? `<span class="readTag" title="已共读 ${count} 次">${icon('Star', 12)}${count}次</span>` : ''}
          </div>
          <small>${esc(b.lang)}绘本 · ${b.pages.length} 页 · ${statusText}</small>
          <div class="shelfActions">
            ${btn('book:' + i, '打开备课', 'chip')}
            ${btn('readbook:' + i, icon('Play', 13) + '陪读', 'chip accentChip')}
            <div class="grow"></div>
            ${btn('export:' + i, icon('Printer', 15), 'iconbtn', '导出 / 打印小抄')}
            ${provider.isLocal && b.custom ? ib('editmeta:' + i, 'SquarePen', '编辑书名、语言和封面', 16) : ''}
            ${provider.isLocal && b.custom ? ib('delbook:' + i, 'Trash2', '删除这本绘本', 16, 'dangerIcon') : ''}
          </div>
        </div>
      </article>`
    })
    .join('')}${provider.isLocal ? btn('upload', icon('ImagePlus', 32) + '<span>添加图片或 PDF</span>', 'add') : ''}</div>`
}

function reader() {
  const a = arrows(),
    p = page()
  const hasOriginal = Boolean(p.original && p.original.trim())
  const hasVocab = Boolean(p.vocab && p.vocab.length)
  return `<div class="reader" style="--scale:${state.font}"><div class="readbar">${btn('exit', icon('ChevronLeft') + '<span>退出陪读</span>', 'readExit')}<b>${esc(book.name)}</b><div class="row">
  ${hasOriginal ? btn('toggleorig', icon('BookOpen', 17) + '<span>原文</span>', 'chip compactChip' + (state.showOriginal ? ' activeChip' : ''), state.showOriginal ? '隐藏绘本原文' : '显示绘本原文', `aria-pressed="${Boolean(state.showOriginal)}"`) : ''}
  ${btn('autoread', icon('SkipForward', 16) + '<span>连读</span>', 'chip compactChip' + (state.autoRead ? ' activeChip' : ''), state.autoRead ? '关闭自动连读翻页' : '开启自动连读翻页', `aria-pressed="${Boolean(state.autoRead)}"`)}
  ${ib('size', 'ALargeSmall', '调整字号', 21)}
  ${ib('hide', state.show ? 'Eye' : 'EyeOff', state.show ? '隐藏中文提示' : '显示中文提示', 20)}
  ${playBtn('all')}</div></div>
 <main data-swipe><div class="readpic">${btn('zoom', art(book, idx), 'expand', '放大书页')}</div>
 <article>
 ${hasOriginal && state.showOriginal ? `<div class="readOriginal"><small>绘本原文</small><p lang="${book.lang === '中文' ? 'zh' : 'en'}">${esc(p.original)}</p></div>` : ''}
 <div lang="${book.teachLang === 'zh' ? 'zh-CN' : 'en'}" class="readtext">${renderClickableLines(p.line || p.original || '…', 'rline', 'readLineBtn')}</div>
 ${p.bridge ? `<p class="bridge" lang="en">${esc(p.bridge)}</p>` : ''}
 ${
   state.show
     ? (p.hint ? '<small class="readHint">' + esc(p.hint) + '</small>' : '') +
       (p.note ? '<p class="mynote">' + esc(p.note) + '</p>' : '') +
       '<div class="row wrapRow">' +
       (hasVocab
         ? btn(
             'extra:vocab',
             '重点词句 ' + icon(readMore === 'vocab' ? 'Minus' : 'Plus', 14),
             'chip',
             '',
             `aria-expanded="${readMore === 'vocab'}"`,
           )
         : '') +
       (p.details?.length
         ? btn(
             'extra:detail',
             '画面细节 ' + icon(readMore === 'detail' ? 'Minus' : 'Plus', 14),
             'chip',
             '',
             `aria-expanded="${readMore === 'detail'}"`,
           )
         : '') +
       (p.question
         ? btn(
             'extra:ask',
             '亲子互动 ' + icon(readMore === 'ask' ? 'Minus' : 'Plus', 14),
             'chip',
             '',
             `aria-expanded="${readMore === 'ask'}"`,
           )
         : '') +
       '</div>' +
       (readMore
         ? '<div class="more">' +
           (readMore === 'ask'
             ? '<b>' + esc(p.question) + '</b><p>有回应　' + esc(p.yes) + '</p><p>没回应　' + esc(p.no) + '</p>'
             : readMore === 'vocab'
               ? renderVocab(p.vocab)
               : p.details.map(([k, t]) => '<p><strong>' + esc(k) + '</strong>　' + esc(t) + '</p>').join('')) +
           '</div>'
         : '')
     : ''
 }</article></main>
 <footer>${a[0]}<span>${idx + 1} / ${book.pages.length}</span>${idx < book.pages.length - 1 ? a[1] : btn('finish', '读完了 · 打卡', 'primary')}</footer></div>`
}

function render(reset = false) {
  document.documentElement.dataset.theme = state.theme
  document.title =
    (view === 'library' ? '绘本馆' : book.name + ' · ' + (view === 'read' ? '陪读' : '备课台')) +
    ' · 绘本搭子'
  root.innerHTML =
    view === 'read'
      ? reader()
      : renderHeader() +
        '<main class="wrap workspace">' +
        (view === 'library'
          ? library()
          : titlebar() + { A: VariantA, B: VariantB, C: VariantC }[variant]()) +
        '</main>'
  if (reset) window.scrollTo(0, 0)
  const thumb = $('.thumb.chosen'),
    railEl = $('.thumbs')
  if (thumb && railEl) railEl.scrollLeft = thumb.offsetLeft - (railEl.clientWidth - thumb.offsetWidth) / 2
}

function updatePanel() {
  if ($('.sheet')) $('.sheet').outerHTML = panelUI()
  else render()
}

function switchLayout(v) {
  variant = v
  state.layout = v
  save()
  try {
    const u = new URL(location.href)
    u.searchParams.set('variant', v)
    history.replaceState(null, '', u)
  } catch {}
  render(true)
}

function stopSound() {
  if (autoReadTimer) {
    clearTimeout(autoReadTimer)
    autoReadTimer = null
  }
  if (ttsAbort) {
    ttsAbort.abort()
    ttsAbort = null
  }
  if (audioEl) {
    audioEl.onended = audioEl.onerror = null
    audioEl.pause()
    audioEl = null
  }
  if (audioUrl) {
    URL.revokeObjectURL(audioUrl)
    audioUrl = ''
  }
  if (utter) {
    utter.onend = utter.onerror = null
    window.speechSynthesis?.cancel()
    utter = null
  }
  speakId = ''
  updatePlay()
}

// 原地更新播放按钮状态，不替换 DOM 节点，保证键盘焦点不丢失！
function updatePlay() {
  document.querySelectorAll('[data-do^="speak:"]').forEach((b) => {
    const id = b.dataset.do.slice(6)
    const active = speakId === id
    b.classList.toggle('playing', active)
    b.setAttribute('aria-pressed', String(active))
    b.setAttribute(
      'aria-label',
      active ? '停止朗读' : '朗读' + (id === 'original' ? '原文' : id === 'all' ? '本页讲稿' : '这句话'),
    )
    b.title = b.getAttribute('aria-label')
    const svg = b.querySelector('svg')
    if (svg) svg.innerHTML = glyphs[active ? 'Pause' : 'Volume2'] || ''
    const sp = b.querySelector('span[data-lbl]')
    if (sp) sp.textContent = active ? '停止' : sp.dataset.lbl
  })
  document.querySelectorAll('[data-do^="speakline:"]').forEach((b) => {
    const id = b.dataset.do.slice(10)
    b.classList.toggle('speakingLine', speakId === id)
    b.classList.toggle('playing', speakId === id)
  })
}

function detectTextLang(text, fallback = 'en-US') {
  const s = String(text || '')
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length
  if (cjk > 0 && cjk / Math.max(1, s.replace(/\s/g, '').length) > 0.25) return 'zh-CN'
  return fallback
}

function onSpeechComplete(finishedId) {
  const shouldAutoNext =
    finishedId === 'all' && view === 'read' && state.autoRead && idx < book.pages.length - 1
  speakId = ''
  utter = null
  audioEl = null
  updatePlay()
  if (shouldAutoNext) {
    autoReadTimer = setTimeout(() => {
      autoReadTimer = null
      if (view === 'read' && state.autoRead && idx < book.pages.length - 1) {
        go(idx + 1)
        speak('all')
      }
    }, 1050)
  }
}

async function speak(id, customText = null, customLang = null) {
  const prev = speakId
  stopSound()
  if (prev === id) return
  const p = page()
  const text =
    customText != null
      ? customText
      : id === 'all'
        ? [p.line, view === 'read' ? p.bridge : ''].filter(Boolean).join('\n')
        : id.startsWith('detail')
          ? p.details[+id.slice(6)]?.[1]
          : p[id]
  if (!text?.trim()) return notice('先为这一页写一段讲稿')

  const defaultLang = id === 'original' && book.lang === '中文' ? 'zh-CN' : 'en-US'
  const lang = customLang || detectTextLang(text, defaultLang)
  speakId = id
  updatePlay()

  // 优先走已配置的高拟真服务端 TTS（自动命中本地书库 MP3 缓存）
  if (ttsState.provider !== 'system' && ttsState.ready) {
    const ac = new AbortController()
    ttsAbort = ac
    try {
      const blob = await requestServerTTS(text, lang, state.speed, book?.id || '', ac.signal)
      if (ac.signal.aborted || speakId !== id) return
      audioUrl = URL.createObjectURL(blob)
      audioEl = new Audio(audioUrl)
      audioEl.onended = () => onSpeechComplete(id)
      audioEl.onerror = () => {
        stopSound()
        notice('音频播放失败，已切换为系统语音')
      }
      await audioEl.play()
      return
    } catch (err) {
      if (ac.signal.aborted) return
      notice((err.message || '高拟真语音暂不可用') + '，已自动回退设备语音')
    } finally {
      if (ttsAbort === ac) ttsAbort = null
    }
  }

  // 回退：智能优选设备与 Edge 自然语音
  if (!window.speechSynthesis) {
    speakId = ''
    updatePlay()
    return notice('当前浏览器不支持语音朗读')
  }
  utter = new SpeechSynthesisUtterance(text)
  const chosenVoice = pickBestSystemVoice(lang)
  if (chosenVoice) {
    utter.voice = chosenVoice
    utter.lang = chosenVoice.lang
  } else {
    utter.lang = lang
  }
  utter.rate = +state.speed || 0.87
  utter.onend = () => onSpeechComplete(id)
  utter.onerror = () => {
    speakId = ''
    utter = null
    updatePlay()
    notice('朗读暂不可用，请检查设备语音设置')
  }
  speechSynthesis.speak(utter)
}

function closeModal(force = false) {
  if (!force) {
    if (panel === 'progress' && job) {
      // 绝不因误点遮罩或 Esc 中止正在进行的生成！改为提示或后台收起
      const bar = $('#cancelJobConfirm')
      if (bar) {
        bar.hidden = false
        bar.scrollIntoView({ block: 'nearest' })
      }
      return
    }
    const needsConfirm =
      (panel === 'upload' && (draft?.pages?.length || pendingFiles)) ||
      ((panel === 'edit' || panel === 'manage') && modalDirty)
    if (needsConfirm) {
      const warn = $('#discardConfirm')
      if (warn) {
        warn.hidden = false
        warn.scrollIntoView({ block: 'nearest' })
        return
      }
    }
  }
  if (panel === 'settings') testController?.abort()
  if (panel === 'preview') preview = null
  if (panel === 'zoom') zoom = 1
  if (panel === 'upload') {
    draft?.pages.forEach((p) => {
      if (p.src?.startsWith('blob:')) URL.revokeObjectURL(p.src)
    })
    draft = null
  }
  if (panel === 'manage') {
    manageDraft?.pages.forEach((p) => {
      if (p.src?.startsWith('blob:')) URL.revokeObjectURL(p.src)
    })
    manageDraft = null
  }
  modalDirty = false
  if (modal.contains($('#toast'))) document.body.appendChild($('#toast'))
  panel = ''
  modal.close()
  modal.innerHTML = ''
}

function popup(type, title, body, ok, wide = false) {
  panel = type
  modalDirty = false
  modal.className = wide ? 'wide' : ''
  modal.setAttribute('aria-labelledby', 'modalTitle')
  modal.innerHTML = `<form id="dialogform"><div class="modalhd"><h2 id="modalTitle">${esc(title)}</h2>${ib('close', 'X', '关闭')}</div><div class="body">${body}<div id="discardConfirm" class="confirmBar" hidden><span>当前有未保存内容，确定要放弃吗？</span><div class="row">${btn('keepediting', '继续编辑', 'chip')}${btn('forceclose', '确认放弃', 'primary compactBtn')}</div></div></div>${ok ? '<div class="modalft">' + btn('close', '取消', 'ghost') + '<button type="submit" class="primary">' + ok + '</button></div>' : ''}</form>`
  if (!modal.open) modal.showModal()
}

function profile() {
  syncProfiles()
  const active = state.profiles.find((p) => p.id === state.activeProfile) || state.profiles[0]
  const chips =
    '<div class="profileStrip">' +
    state.profiles
      .map((p) =>
        btn(
          'pickprofile:' + p.id,
          esc(p.name) + ' · ' + p.age + '岁',
          'chip' + (p.id === active.id ? ' activeChip' : ''),
          '切换到 ' + p.name,
        ),
      )
      .join('') +
    btn('addprofile', icon('UserPlus', 14) + '添加孩子', 'chip') +
    '</div>'
  popup(
    'profile',
    '孩子档案',
    chips +
      label('昵称', '<input name="name" maxlength="8" required value="' + esc(active.name) + '">') +
      label(
        '年龄',
        `<div class="row"><select name="age">${opt(
          Array.from({ length: 13 }, (_, i) => [i, i + ' 岁']),
          active.age,
        )}</select><select name="months">${opt(
          Array.from({ length: 12 }, (_, i) => [i, i + ' 个月']),
          active.months,
        )}</select></div>`,
      ) +
      label(
        '现在能听懂什么？',
        '<select name="level">' +
          opt(
            [
              [0, '熟悉的单词和简单指令'],
              [1, '日常短句和简单问题'],
              [2, '有前后情节的小故事'],
            ],
            active.level,
          ) +
          '</select>',
      ) +
      label(
        '通常会怎么回应？',
        '<select name="reply">' +
          opt(
            [
              [0, '用手指，或用中文回答'],
              [1, '会说几个英语单词'],
              [2, '可以尝试用英文短句回答'],
            ],
            active.reply,
          ) +
          '</select>',
      ) +
      '<div class="row wrapRow"><p class="sub grow">生成时会按所选孩子的年龄和听说水平调整。</p>' +
      (state.profiles.length > 1 ? btn('delprofile:' + active.id, '删除此档案', 'chip dangerChip') : '') +
      '</div>',
    '保存档案',
  )
}

function editPage() {
  const p = page()
  const detailsText = (p.details || []).map(([zh, en]) => `${zh} | ${en}`).join('\n')
  popup(
    'edit',
    '编辑第 ' + (idx + 1) + ' 页',
    label('本页小标题', '<input name="title" maxlength="60" value="' + esc(p.title) + '">') +
      label(
        '绘本原文',
        '<textarea name="original" rows="2" maxlength="1400">' + esc(p.original) + '</textarea>',
      ) +
      label(
        '讲稿正文',
        '<textarea name="text" rows="5" maxlength="4000" required lang="en">' + esc(p.line) + '</textarea>',
      ) +
      label(
        idx === book.pages.length - 1 ? '读完以后' : '翻页提示',
        '<textarea rows="2" name="bridge" maxlength="800">' + esc(p.bridge) + '</textarea>',
      ) +
      label('给自己的提醒', '<input name="hint" maxlength="400" value="' + esc(p.hint) + '">') +
      '<details class="prefs"><summary>画面细节与亲子互动（可选编辑）</summary>' +
      label(
        '画面细节（每行一条：中文提示 | 英文句子）',
        '<textarea name="detailsRaw" rows="3" maxlength="2000" placeholder="例如：小黄鸭 | A yellow duck is waiting.">' +
          esc(detailsText) +
          '</textarea>',
      ) +
      label('亲子互动提问', '<input name="question" maxlength="400" value="' + esc(p.question) + '">') +
      label('孩子有回应时接话', '<input name="yes" maxlength="400" value="' + esc(p.yes) + '">') +
      label('孩子没回应时示范', '<input name="no" maxlength="400" value="' + esc(p.no) + '">') +
      '</details>',
    '保存修改',
    true,
  )
}

function remember() {
  lastEdit = { key: pageKey(), entry: { ...edit() } }
}

function big() {
  panel = 'zoom'
  modal.className = 'zoom'
  modal.setAttribute('aria-labelledby', 'zoomTitle')
  zoom = 1
  modal.innerHTML =
    '<div class="zoomtop"><b id="zoomTitle">' +
    esc(book.name) +
    ' · ' +
    (idx + 1) +
    ' / ' +
    book.pages.length +
    '</b><div class="grow"></div>' +
    ib('forceclose', 'X', '关闭大图', 23) +
    '</div><div class="zoomarea">' +
    art(book, idx) +
    '</div><div class="zoomft">' +
    ib('zoomout', 'ZoomOut', '缩小') +
    '<span id="pct">100%</span>' +
    ib('zoomin', 'ZoomIn', '放大') +
    '</div>'
  if (!modal.open) modal.showModal()
}

function shiftZoom(incr) {
  zoom = Math.max(1, Math.min(3, zoom + incr))
  const box = $('.zoomarea'),
    img = box.firstElementChild
  img.style.width = zoom * 100 + '%'
  img.style.height = zoom * 100 + '%'
  box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2
  box.scrollTop = (box.scrollHeight - box.clientHeight) / 2
  $('#pct').textContent = Math.round(zoom * 100) + '%'
}

function prepPlan(i) {
  if (!provider.isLocal) return notice('整本备课请在电脑端操作。')
  const b = books[i],
    pre = state.plans[b.id] || {}
  closeModal(true)
  const resumeReady = Boolean(b.prepResume && (b.prepResume.pages?.length || b.prepResume.facts?.length))
  popup(
    'plan',
    '整本备课',
    `<input type="hidden" value="${i}" name="book">
 <div class="summary prepare">${art(b, b.cover)}<div><h2>${esc(b.name)}</h2><small>${esc(b.lang)}绘本 · ${b.pages.length} 页</small><p>给 ${esc(state.name)} · ${age()} 讲故事</p></div></div>
 ${
   resumeReady
     ? `<div class="resumeBanner"><span>检测到上次未完成的备课进度（已保存 ${b.prepResume.pages?.length || 0} / ${b.pages.length} 页）</span>${btn('resumebook:' + i, '直接从断点继续', 'primary compactBtn')}</div>`
     : ''
 }
 <div class="general">
 ${label(
   '英文难度',
   '<select name="level">' +
     opt(
       [
         ['auto', '跟随档案 · ' + ['启蒙', '基础', '进阶'][state.level]],
         [0, '启蒙 · 单词和短句'],
         [1, '基础 · 简单问答'],
         [2, '进阶 · 完整情节'],
       ],
       pre.level ?? 'auto',
     ) +
     '</select>',
 )}
 ${label(
   '讲读语言',
   '<select name="teachLang">' +
     opt(
       [
         ['en', '英文口语讲读'],
         ['bilingual', '中英双语讲读'],
         ['zh', '中文亲子共读'],
       ],
       pre.teachLang || b.teachLang || 'en',
     ) +
     '</select>',
 )}
 </div>
 <div class="approaches"><h3>这次想怎么讲？</h3>${[
   ['story', '先讲故事', '跟着情节走，在翻页前留一点悬念。'],
   ['detail', '多看画面', '每页多讲一个动作、表情或物品。'],
   ['talk', '邀请孩子互动', '在故事中加一句孩子能参与的提问。'],
 ]
   .map(
     ([val, t, d]) =>
       `<label><input type="radio" name="style" value="${val}" ${(pre.style || 'story') === val ? 'checked' : ''}><span>${t}<small>${d}</small></span></label>`,
   )
   .join('')}</div>
 ${label('补充要求（选填）', '<textarea maxlength="400" rows="2" name="preference" placeholder="比如，重点讲角色的心情，多用重复句。">' + esc(pre.preference) + '</textarea>')}
 ${scopeHint()}<p class="sub">每完成一批自动落盘；手动编辑与笔记保留，随时可单页恢复生成稿。</p>`,
    '生成 ' + b.pages.length + ' 页讲稿',
  )
}

function editBookMeta(i) {
  const b = books[i]
  if (!b || !b.custom) return
  popup(
    'editmeta',
    '编辑绘本信息',
    `<input type="hidden" name="index" value="${i}">
    ${label('书名', '<input name="name" maxlength="60" required value="' + esc(b.name) + '">')}
    ${label('原文语言', '<select name="lang">' + opt([['中文', '中文'], ['英文', '英文'], ['无字', '无字']], b.lang || '中文') + '</select>')}
    ${label('封面页', '<select name="cover">' + opt(b.pages.map((p, pi) => [pi, `第 ${pi + 1} 页 · ${page(pi, b).title}`]), b.cover || 0) + '</select>')}
    <p class="sub">修改书名、原文语言或封面会立即保存到本地书库，所有设备同步生效。</p>`,
    '保存信息',
  )
}

function deleteBookPrompt(i) {
  const b = books[i]
  if (!b || !b.custom) return
  popup(
    'delbook',
    '删除绘本',
    `<input type="hidden" name="index" value="${i}">
    <div class="summary prepare">${art(b, b.cover)}<div><h3>${esc(b.name)}</h3><small>${b.pages.length} 页 · ${esc(b.lang)}绘本</small><p class="warn">删除后会一并移除本地书库中该书的图片、讲稿和笔记，无法撤销。</p></div></div>`,
    '确认永久删除',
  )
}

function managePages(i) {
  const b = books[i]
  if (!b || !b.custom) return
  fileTargetMode = 'manage'
  manageDraft = {
    index: i,
    bookId: b.id,
    cover: b.cover || 0,
    pages: b.pages.map((p) => ({ ...p })),
  }
  popup(
    'manage',
    '管理书页 · ' + b.name,
    `<div class="uploadBox compactUpload">${btn('files', icon('ImagePlus', 20) + '补充图片或 PDF', 'ghost')}<small>可新增书页、删除空白/版权页、旋转方向、调整顺序或设为封面（最多 64 页）</small></div>
    <div id="importProgress" role="status" aria-live="polite" class="importNote" hidden></div>
    <div id="manageQueue"></div>`,
    '保存书页改动',
    true,
  )
  refreshManageQueue()
}

function refreshManageQueue() {
  if (!manageDraft || !$('#manageQueue')) return
  $('#manageQueue').innerHTML = manageDraft.pages
    .map((p, i) => {
      const isCover = manageDraft.cover === i
      return `<div class="queueRow">
        ${art({ id: manageDraft.bookId, pages: manageDraft.pages }, i)}
        <div class="queueMeta"><b>第 ${i + 1} 页</b><small>${esc(p.title || '书页')}</small></div>
        <div class="grow"></div>
        ${btn('mcover:' + i, isCover ? '当前封面' : '设为封面', 'chip compactChip' + (isCover ? ' activeChip' : ''))}
        ${ib('mup:' + i, 'ArrowUp', '上移', 17, '', i ? '' : 'disabled')}
        ${ib('mdown:' + i, 'ArrowDown', '下移', 17, '', i === manageDraft.pages.length - 1 ? 'disabled' : '')}
        ${ib('mrot:' + i, 'RotateCw', '旋转 90°', 17)}
        ${ib('mdel:' + i, 'Trash2', '删除此页', 17, 'dangerIcon', manageDraft.pages.length <= 1 ? 'disabled' : '')}
      </div>`
    })
    .join('')
  const submit = $('dialog button[type=submit]')
  if (submit) submit.disabled = !manageDraft.pages.length || !!pendingFiles
}

function buildPrintHtml(b) {
  const escHtml = esc
  const rows = b.pages
    .map((_, i) => {
      const p = page(i, b)
      return `<section class="printPage">
        <h3>第 ${i + 1} 页 · ${escHtml(p.title)}</h3>
        ${p.original ? `<p class="pOrig"><strong>原文：</strong>${escHtml(p.original)}</p>` : ''}
        <p class="pScript">${escHtml(p.line).replaceAll('\n', '<br>')}</p>
        ${p.vocab?.length ? `<p class="pMeta"><strong>词句：</strong>${p.vocab.map((v) => `${escHtml(v.word)}${v.phonetic ? ' ' + escHtml(v.phonetic) : ''}（${escHtml(v.meaning)}）`).join('；')}</p>` : ''}
        ${p.bridge || p.hint ? `<p class="pMeta"><strong>翻页提示：</strong>${escHtml(p.bridge)} ${p.hint ? '— ' + escHtml(p.hint) : ''}</p>` : ''}
        ${p.question ? `<p class="pMeta"><strong>互动提问：</strong>${escHtml(p.question)}（有回应：${escHtml(p.yes)}｜没回应：${escHtml(p.no)}）</p>` : ''}
        ${p.note ? `<p class="pMeta"><strong>笔记：</strong>${escHtml(p.note)}</p>` : ''}
      </section>`
    })
    .join('')
  return `<div class="printDoc">
    <h1>${escHtml(b.name)} · 亲子共读小抄</h1>
    <p class="pSummary">${escHtml(b.summary || '')}</p>
    ${b.goal ? `<p class="pMeta"><strong>共读目标：</strong>${escHtml(b.goal)}</p>` : ''}
    ${b.words?.length ? `<p class="pMeta"><strong>重复句型：</strong>${b.words.map(escHtml).join(' ｜ ')}</p>` : ''}
    ${rows}
  </div>`
}

function exportBookModal(i) {
  const b = books[i]
  if (!b) return
  popup(
    'export',
    '导出 / 打印共读小抄',
    `<div class="summary prepare">${art(b, b.cover)}<div><h3>${esc(b.name)}</h3><small>${b.pages.length} 页 · 含全书导读、逐页讲稿、生词、细节、互动与笔记</small></div></div>
    <div class="exportActions">
      ${btn('printbook:' + i, icon('Printer', 18) + '<span>打印 / 另存为 PDF</span>', 'primary')}
      ${btn('downloadmd:' + i, icon('Download', 18) + '<span>下载 Markdown 文档</span>', 'ghost')}
    </div>`,
    null,
  )
}

function finishBookModal() {
  popup(
    'finish',
    '读完啦！记录本次共读',
    `<div class="summary prepare">${art(book, book.cover)}<div><h3>${esc(book.name)}</h3><small>与 ${esc(state.name)} 完成了全部 ${book.pages.length} 页共读</small></div></div>
    ${label('留一句共读小记（选填）', '<textarea name="memo" rows="2" maxlength="200" placeholder="比如：超喜欢泡泡澡那页，自己跟读了 Never mind！"></textarea>')}
    <p class="sub">保存后会记入「共读记录」，下次打开默认从第 1 页开始。</p>`,
    '完成打卡',
  )
}

function historyModal() {
  const list = [...(state.history || [])].reverse()
  const body = list.length
    ? `<div class="historyList">${list
        .map(
          (h, revIdx) => `<div class="historyRow">
            <div><b>${esc(h.bookName)}</b><small>${esc(h.date)}${h.child ? ' · ' + esc(h.child) : ''}</small>${h.note ? '<p>' + esc(h.note) + '</p>' : ''}</div>
            ${ib('delhist:' + (state.history.length - 1 - revIdx), 'X', '删除这条记录', 15)}
          </div>`,
        )
        .join('')}</div>`
    : '<div class="empty">' + icon('Calendar', 32) + '<p>还没有共读打卡记录。在「陪读模式」翻到最后一页点击「读完了 · 打卡」即可自动记录。</p></div>'
  popup('history', '共读记录（累计 ' + list.length + ' 次）', body, null, true)
}

function upload() {
  fileTargetMode = 'upload'
  draft = { name: '', lang: '中文', pages: [] }
  popup(
    'upload',
    '添加绘本',
    `<div class="uploadBox">${btn('files', icon('Images', 23) + '选择图片或 PDF', 'ghost')}<small>支持多张书页或整本 PDF，也可直接拖入（最多 64 页）</small></div>
 <div id="importProgress" role="status" aria-live="polite" class="importNote" hidden></div>
 <div id="sampleChoice"><h3>或选择示例书</h3><div class="row">${books
   .slice(0, 2)
   .map((b, i) =>
     btn(
       'plan:' + i,
       art(b, b.cover) +
         '<span>' +
         b.name +
         '<small>' +
         b.lang +
         ' · ' +
         b.pages.length +
         ' 页</small></span>' +
         icon('ChevronRight', 14),
       'trybook',
     ),
   )
   .join('')}</div></div>
 ${label('书名', '<input id="uploadName" name="name" placeholder="给这本书起个名字（选文件后可自动填写）" required maxlength="60">')}
 ${label(
   '原文语言',
   '<select id="uploadLang" name="lang">' +
     opt(
       [
         ['中文', '中文'],
         ['英文', '英文'],
         ['无字', '无字'],
       ],
       '中文',
     ) +
     '</select>',
 )}
 <div id="queue"></div><p class="sub">先保存到本机书库。导入后随时可修改书名、语言和增删书页。</p>`,
    '保存并选择讲法',
    true,
  )
  refreshQueue()
}

function refreshQueue() {
  if (!draft || !$('#queue')) return
  $('#sampleChoice').hidden = !!draft.pages.length || !!pendingFiles
  $('#queue').innerHTML = draft.pages
    .map(
      (p, i) =>
        `<div class="queueRow">${art(draft, i)}<b>第 ${i + 1} 页</b><div class="grow"></div>${ib('up:' + i, 'ArrowUp', '上移', 17, '', i ? '' : 'disabled')}${ib('down:' + i, 'ArrowDown', '下移', 17, '', i === draft.pages.length - 1 ? 'disabled' : '')}${ib('rotate:' + i, 'RotateCw', '旋转', 17)}${ib('remove:' + i, 'X', '移出待选图片', 17)}</div>`,
    )
    .join('')
  const submit = $('dialog button[type=submit]')
  if (submit) submit.disabled = !draft.pages.length || !!pendingFiles
}

const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')

function guessBookMeta(filename) {
  const clean = String(filename || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .slice(0, 60)
  if (!clean) return null
  const cjk = (clean.match(/[\u4e00-\u9fff]/g) || []).length
  const latin = (clean.match(/[a-zA-Z]/g) || []).length
  const lang = latin > cjk * 2 ? '英文' : cjk > 0 ? '中文' : ''
  return { name: clean, lang }
}

// 复用单个 canvas 并及时回收 PDF.js 文档内存，实时显示页码进度，按剩余容量截断
async function pdfPages(file, maxRemaining, onProgress) {
  const pdfjs = await import('/vendor/pdf.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.mjs'
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  const pdf = await loadingTask.promise
  const canvas = document.createElement('canvas')
  const pages = []
  try {
    const total = Math.min(pdf.numPages, maxRemaining)
    for (let n = 1; n <= total; n++) {
      onProgress?.(`正在转换 PDF：第 ${n} / ${total} 页…`)
      const pdfPage = await pdf.getPage(n)
      try {
        const raw = pdfPage.getViewport({ scale: 1 })
        const scale = Math.min(2, 1600 / Math.max(raw.width, raw.height))
        const viewport = pdfPage.getViewport({ scale })
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        await pdfPage.render({ canvasContext: ctx, viewport }).promise
        const blob = await new Promise((resolve, reject) =>
          canvas.toBlob((value) => (value ? resolve(value) : reject(Error('PDF 页面无法转换'))), 'image/jpeg', 0.9),
        )
        pages.push(
          new File(
            [blob],
            file.name.replace(/\.pdf$/i, '') + '-' + String(n).padStart(3, '0') + '.jpg',
            { type: 'image/jpeg' },
          ),
        )
      } finally {
        pdfPage.cleanup?.()
      }
    }
    if (pdf.numPages > total) {
      notice(`这本 PDF 共 ${pdf.numPages} 页，按每本 64 页上限导入了前 ${total} 页。`)
    }
    return pages
  } finally {
    canvas.width = canvas.height = 1
    await pdf.destroy?.().catch(() => {})
  }
}

async function importFiles(files) {
  const isManage = fileTargetMode === 'manage'
  const target = isManage ? manageDraft : draft
  if (!target) return
  const noteEl = $('#importProgress')
  const setNote = (txt) => {
    if (!noteEl) return
    noteEl.hidden = !txt
    noteEl.textContent = txt || ''
  }

  // 自动根据文件名预填书名与语言（仅新建导入且未填写时）
  if (!isManage && files.length && $('#uploadName') && !$('#uploadName').value.trim()) {
    const guess = guessBookMeta(files[0].name)
    if (guess?.name) $('#uploadName').value = guess.name
    if (guess?.lang && $('#uploadLang')) $('#uploadLang').value = guess.lang
  }

  pendingFiles++
  if (isManage) refreshManageQueue()
  else refreshQueue()
  try {
    for (const file of files) {
      if (target !== (isManage ? manageDraft : draft)) break
      const remaining = 64 - target.pages.length
      if (remaining <= 0) {
        notice('每本最多 64 页，已达上限。')
        break
      }
      let imageFiles
      try {
        imageFiles = isPdf(file) ? await pdfPages(file, remaining, setNote) : [file]
      } catch {
        notice('PDF 无法读取，请换一个文件重试。')
        continue
      }
      for (const imageFile of imageFiles) {
        if (target.pages.length >= 64) {
          notice('每本最多导入 64 张，可以分册导入。')
          break
        }
        const mime = resolveImageMime(imageFile)
        if (!mime) {
          notice('暂不支持该图片格式，请选择 JPG、PNG 或 WebP。')
          continue
        }
        const normalizedFile =
          imageFile.type === mime ? imageFile : new File([imageFile], imageFile.name, { type: mime })
        const src = URL.createObjectURL(normalizedFile)
        const img = new Image()
        img.src = src
        try {
          await img.decode()
          if (target !== (isManage ? manageDraft : draft)) {
            URL.revokeObjectURL(src)
            break
          }
          target.pages.push({
            file: normalizedFile,
            src,
            turn: 0,
            title: '第 ' + (target.pages.length + 1) + ' 页',
            original: '',
            text: ['', '', ''],
            details: [],
            vocab: [],
            hint: '',
            bridge: '',
          })
          if (isManage) modalDirty = true
        } catch {
          URL.revokeObjectURL(src)
          notice('有图片无法打开，请选择 JPG 或 PNG 图片')
        }
      }
    }
  } finally {
    setNote('')
    pendingFiles--
    if (isManage) refreshManageQueue()
    else refreshQueue()
  }
}

$('#files').onchange = (e) => {
  const files = Array.from(e.target.files)
  e.target.value = ''
  importFiles(files)
}

modal.ondragover = (e) => e.preventDefault()
modal.ondrop = (e) => {
  e.preventDefault()
  if (panel === 'upload' || panel === 'manage') importFiles(Array.from(e.dataTransfer.files))
}

modal.addEventListener('input', () => {
  if (panel === 'edit' || panel === 'manage') modalDirty = true
})

async function reloadShelfFromDisk() {
  try {
    const [srvState, shelfData] = await Promise.all([fetchServerState(), fetchShelfBooks()])
    if (srvState && Object.keys(srvState).length) {
      Object.assign(state, srvState)
      syncProfiles()
    }
    if (shelfData.folder) provider.shelfPath = shelfData.folder
    // Reset custom books list while preserving built-ins
    books.splice(2)
    for (const b of shelfData.books || []) {
      const builtIn = books.find((entry) => entry.id === b.id)
      if (builtIn) Object.assign(builtIn, b)
      else books.push(b)
    }
    const id = params.get('book') || state.currentBook
    book = books.find((b) => b.id === id) || books[0]
    idx = Math.max(0, Math.min(state.pos[book.id] ?? 0, book.pages.length - 1))
    local = true
  } catch {
    notice('无法读取本机书库，请检查存储位置。')
  }
  render()
}

async function restoreBooks() {
  await Promise.all([statusRequest, ttsStatusRequest])
  await reloadShelfFromDisk()
  // 如果当前书库为空且旧浏览器 IndexedDB 有历史书，自动静默迁入统一书库
  if (provider.isLocal && books.length <= 2) {
    const legacy = await readLegacyIndexedDB()
    if (legacy.length) {
      let migrated = 0
      for (const b of legacy) {
        if (!b?.id || books.some((x) => x.id === b.id)) continue
        try {
          const saved = await saveShelfBook(b)
          books.push(saved)
          migrated++
        } catch {}
      }
      if (migrated) {
        render()
        notice(`已自动将旧浏览器里的 ${migrated} 本绘本迁入统一本地书库`)
      }
    }
  }
}

function setPage(i) {
  stopSound()
  idx = Math.max(0, Math.min(i, book.pages.length - 1))
  state.pos[book.id] = idx
  state.currentBook = book.id
  save()
  readMore = ''
}

function go(i) {
  setPage(i)
  render(view === 'read')
  if (view === 'work' && variant === 'A' && window.scrollY > 120) window.scrollTo({ top: 0 })
}

function openBook(b) {
  book = b
  tab = 0
  view = 'work'
  setPage(state.pos[b.id] ?? 0)
  render(true)
}

modal.addEventListener('submit', async (e) => {
  e.preventDefault()
  const form = new FormData(e.target),
    f = Object.fromEntries(form),
    kind = panel

  if (kind === 'preview') return applyPage()
  if (kind === 'plan') return prepareBook(books[+f.book], f, false, false)
  if (kind === 'adjust') return prepareBook(book, f, true, false)

  if (kind === 'profile') {
    if (!f.name.trim()) return notice('请填写昵称')
    syncProfiles()
    const active = state.profiles.find((p) => p.id === state.activeProfile) || state.profiles[0]
    Object.assign(active, {
      name: f.name.trim(),
      age: +f.age,
      months: +f.months,
      level: +f.level,
      reply: +f.reply,
    })
    syncProfiles()
  } else if (kind === 'edit') {
    if (!f.text.trim()) return notice('请先写一段讲稿')
    remember()
    const parsedDetails = String(f.detailsRaw || '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const sep = line.includes('|') ? '|' : line.includes('｜') ? '｜' : line.includes('：') ? '：' : ':'
        const cut = line.indexOf(sep)
        return cut > 0 ? [line.slice(0, cut).trim(), line.slice(cut + 1).trim()] : ['画面细节', line]
      })
    change({
      title: f.title?.trim() || page().title,
      original: f.original ?? '',
      text: f.text.trim(),
      bridge: f.bridge ?? '',
      hint: f.hint ?? '',
      details: parsedDetails.length ? parsedDetails : page().details,
      question: f.question ?? page().question,
      yes: f.yes ?? page().yes,
      no: f.no ?? page().no,
    })
  } else if (kind === 'editmeta') {
    const b = books[+f.index]
    if (!b || !f.name.trim()) return notice('请填写书名')
    b.name = f.name.trim()
    b.lang = f.lang
    b.cover = Math.max(0, Math.min(+f.cover || 0, b.pages.length - 1))
    try {
      const saved = await saveShelfBook(b)
      Object.assign(b, saved)
      closeModal(true)
      render()
      notice('绘本信息已更新')
    } catch (err) {
      notice(err.message)
    }
    return
  } else if (kind === 'delbook') {
    const i = +f.index
    const b = books[i]
    if (!b || !b.custom) return
    try {
      const res = await deleteShelfBook(b.id)
      books.splice(i, 1)
      if (res.state) {
        Object.assign(state, res.state)
        syncProfiles()
      }
      if (book.id === b.id) {
        book = books[0]
        idx = state.pos[book.id] ?? 0
        view = 'library'
      }
      closeModal(true)
      render(true)
      notice('已删除《' + b.name + '》')
    } catch (err) {
      notice(err.message)
    }
    return
  } else if (kind === 'manage') {
    if (!manageDraft?.pages.length || pendingFiles) return
    const b = books[manageDraft.index]
    if (!b) return
    const submitBtn = $('dialog button[type=submit]')
    if (submitBtn) {
      submitBtn.disabled = true
      submitBtn.textContent = '正在保存…'
    }
    try {
      const nextBook = {
        ...b,
        cover: Math.max(0, Math.min(manageDraft.cover, manageDraft.pages.length - 1)),
        pages: manageDraft.pages.map((p, pi) => ({
          ...p,
          number: pi + 1,
          title: p.title || '第 ' + (pi + 1) + ' 页',
        })),
      }
      const saved = await saveShelfBook(nextBook)
      Object.assign(b, saved)
      idx = Math.max(0, Math.min(idx, b.pages.length - 1))
      state.pos[b.id] = idx
      save()
      closeModal(true)
      render()
      notice('书页改动已保存')
    } catch (err) {
      notice(err.message)
      if (submitBtn) {
        submitBtn.disabled = false
        submitBtn.textContent = '保存书页改动'
      }
    }
    return
  } else if (kind === 'finish') {
    const today = new Date()
    const stamp =
      today.getFullYear() +
      '-' +
      String(today.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(today.getDate()).padStart(2, '0')
    state.history = Array.isArray(state.history) ? state.history : []
    state.history.push({
      bookId: book.id,
      bookName: book.name,
      child: state.name,
      date: stamp,
      note: String(f.memo || '').trim().slice(0, 200),
    })
    setPage(0)
    save(true)
    closeModal(true)
    view = 'library'
    render(true)
    notice('已打卡！累计共读 ' + readCountFor(book.id) + ' 次')
    return
  } else if (kind === 'upload') {
    if (!draft?.pages.length || pendingFiles) return
    if (!f.name.trim()) return notice('请填写书名')
    const submitBtn = $('dialog button[type=submit]')
    if (submitBtn) {
      submitBtn.disabled = true
      submitBtn.textContent = '正在保存到书库…'
    }
    const b = {
      id: 'local-' + Date.now(),
      name: f.name.trim(),
      lang: f.lang,
      custom: true,
      cover: 0,
      pages: draft.pages.map((p, pi) => ({ ...p, title: '第 ' + (pi + 1) + ' 页' })),
    }
    try {
      const saved = await saveShelfBook(b)
      draft = null
      closeModal(true)
      books.push(saved)
      openBook(saved)
      if (saved === book && !modal.open && view === 'work') prepPlan(books.indexOf(saved))
    } catch (err) {
      if (submitBtn) {
        submitBtn.disabled = false
        submitBtn.textContent = '保存并选择讲法'
      }
      notice(err.message || '图片保存失败，请检查存储空间。')
    }
    return
  }

  save(true)
  closeModal(true)
  render()
  notice(local ? '已保存在本机' : '本次修改仅在当前页面有效')
})

modal.addEventListener('cancel', (e) => {
  e.preventDefault()
  closeModal(false)
})

modal.addEventListener('click', (e) => {
  if (e.target === modal && panel !== 'zoom') {
    const r = modal.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      closeModal(false)
    }
  }
})

root.oninput = (e) => {
  if (e.target.id === 'note') {
    change({ note: e.target.value })
    $('#notestatus').textContent = local ? '已保存在本机' : '仅本次有效'
  }
}

async function copyText() {
  const t = [page().line, page().bridge].join('\n\n').trim()
  if (!t) return notice('本页还没有讲稿')
  try {
    await navigator.clipboard.writeText(t)
    notice('讲稿已复制')
  } catch {
    popup('copy', '复制讲稿', '<textarea rows="9" readonly>' + esc(t) + '</textarea>')
    $('dialog textarea').select()
  }
}

function cycle(n) {
  switchLayout(Object.keys(modes)[(Object.keys(modes).indexOf(variant) + n + 3) % 3])
}

document.addEventListener('click', (e) => {
  const titleEl = e.target.closest('.shelfTitle[data-do]')
  if (titleEl) {
    const idxBook = +titleEl.dataset.do.split(':')[1]
    if (books[idxBook]) openBook(books[idxBook])
    return
  }
  const b = e.target.closest('button[data-do]')
  if (!b || b.disabled) return
  const parts = b.dataset.do.split(':')
  const a = parts[0],
    v = parts.slice(1).join(':'),
    i = +v

  if (a !== 'speak' && a !== 'speakline' && speakId) stopSound()

  switch (a) {
    case 'work':
    case 'library':
      view = a
      render(true)
      break
    case 'book':
      openBook(books[i])
      break
    case 'readbook':
      book = books[i]
      view = 'read'
      idx = Math.max(0, Math.min(state.pos[book.id] ?? 0, book.pages.length - 1))
      readMore = ''
      render(true)
      break
    case 'close':
      closeModal(false)
      break
    case 'forceclose':
      closeModal(true)
      break
    case 'keepediting':
      if ($('#discardConfirm')) $('#discardConfirm').hidden = true
      break
    case 'bgjob':
      closeModal(true)
      refreshJobBadge()
      notice('备课已在后台继续，点击顶栏进度条可随时查看')
      break
    case 'showjob':
      reopenProgress()
      break
    case 'askcanceljob':
      if ($('#cancelJobConfirm')) $('#cancelJobConfirm').hidden = false
      break
    case 'keepjob':
      if ($('#cancelJobConfirm')) $('#cancelJobConfirm').hidden = true
      break
    case 'abortjob':
      if (job) {
        job.abort()
        job = null
        jobInfo = null
      }
      closeModal(true)
      refreshJobBadge()
      break
    case 'read':
      view = 'read'
      readMore = ''
      render(true)
      break
    case 'exit':
      view = 'work'
      render(true)
      break
    case 'finish':
      finishBookModal()
      break
    case 'history':
      historyModal()
      break
    case 'delhist':
      if (Array.isArray(state.history) && state.history[i]) {
        state.history.splice(i, 1)
        save(true)
        historyModal()
        if (view === 'library') render()
      }
      break
    case 'extra':
      readMore = readMore === v ? '' : v
      render()
      if (readMore) $('.more')?.scrollIntoView({ block: 'nearest' })
      break
    case 'toggleorig':
      state.showOriginal = !state.showOriginal
      save()
      render()
      break
    case 'autoread':
      state.autoRead = !state.autoRead
      save()
      render()
      notice(state.autoRead ? '已开启自动连读翻页，点朗读即可自动往后读' : '已关闭自动连读')
      break
    case 'hide':
      state.show = !state.show
      save()
      render()
      break
    case 'size':
      state.font = state.font === 1 ? 1.2 : state.font === 1.2 ? 1.4 : state.font === 1.4 ? 0.85 : 1
      save()
      render()
      notice('字号 ' + Math.round(state.font * 100) + '%')
      break
    case 'prev':
    case 'next':
      go(idx + (a === 'prev' ? -1 : 1))
      break
    case 'page':
      go(i)
      break
    case 'jump':
      setPage(i)
      render()
      $('#story' + i)?.scrollIntoView({ block: 'start' })
      break
    case 'goto':
      closeModal(true)
    case 'open':
      tab = 0
      setPage(i)
      switchLayout('A')
      break
    case 'layout':
      switchLayout(v)
      break
    case 'retry':
      if (retry) retry(v === 'resume')
      break
    case 'resumebook': {
      const targetBook = books[i]
      const plan = targetBook?.prepResume?.plan || { level: 'auto', style: 'story', teachLang: targetBook?.teachLang || 'en', preference: '' }
      if (targetBook) prepareBook(targetBook, plan, false, true)
      break
    }
    case 'tab':
      tab = i
      updatePanel()
      break
    case 'profile':
      profile()
      break
    case 'pickprofile':
      state.activeProfile = v
      syncProfiles()
      save()
      profile()
      render()
      break
    case 'addprofile': {
      const newId = 'p-' + Date.now()
      state.profiles.push({ id: newId, name: '新宝贝', age: 3, months: 0, level: 1, reply: 0 })
      state.activeProfile = newId
      syncProfiles()
      save()
      profile()
      break
    }
    case 'delprofile':
      if (state.profiles.length > 1) {
        state.profiles = state.profiles.filter((p) => p.id !== v)
        state.activeProfile = state.profiles[0].id
        syncProfiles()
        save()
        profile()
        render()
      }
      break
    case 'settings':
      settings(v || 'model')
      break
    case 'lan':
      settings('library')
      break
    case 'outline':
      outline()
      break
    case 'copy':
      copyText()
      break
    case 'zoom':
      big()
      break
    case 'zoomin':
    case 'zoomout':
      shiftZoom(a === 'zoomin' ? 0.5 : -0.5)
      break
    case 'speak':
      speak(v)
      break
    case 'speakline':
      speak(v, b.dataset.text || '')
      break
    case 'edit':
      if (v) setPage(i)
      editPage()
      break
    case 'resetpage': {
      remember()
      const noteOnly = edit().note ? { note: edit().note } : {}
      if (Object.keys(noteOnly).length) state.edits[pageKey()] = noteOnly
      else delete state.edits[pageKey()]
      save()
      updatePanel()
      notice('已恢复本页为整本生成稿（笔记已保留）')
      break
    }
    case 'adjust':
      adjust()
      break
    case 'easy':
    case 'fun':
    case 'ask':
      adjust(a)
      break
    case 'undo':
      if (lastEdit) {
        state.edits[lastEdit.key] = { ...lastEdit.entry, note: edit().note }
        lastEdit = null
        save()
        updatePanel()
        notice('已撤销修改')
      }
      break
    case 'plan':
      prepPlan(i)
      break
    case 'editmeta':
      editBookMeta(i)
      break
    case 'delbook':
      deleteBookPrompt(i)
      break
    case 'manage':
      managePages(i)
      break
    case 'export':
      exportBookModal(i)
      break
    case 'printbook': {
      const target = books[i]
      if (!target) break
      closeModal(true)
      const sheet = $('#printSheet')
      sheet.innerHTML = buildPrintHtml(target)
      window.print()
      break
    }
    case 'downloadmd': {
      const target = books[i]
      if (!target) break
      if (target.custom) {
        const aLink = document.createElement('a')
        aLink.href = `/api/shelf/books/${encodeURIComponent(target.id)}/export`
        aLink.download = `${target.name}-共读小抄.md`
        aLink.click()
      } else {
        const lines = [`# ${target.name}`, '', target.summary || '', '']
        target.pages.forEach((_, pi) => {
          const p = page(pi, target)
          lines.push(`## 第 ${pi + 1} 页 · ${p.title}`, '', p.original ? `**原文**：${p.original}` : '', p.line, '', p.bridge ? `> ${p.bridge}` : '', '')
        })
        const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const aLink = document.createElement('a')
        aLink.href = url
        aLink.download = `${target.name}-共读小抄.md`
        aLink.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
      closeModal(true)
      notice('共读小抄已开始下载')
      break
    }
    case 'upload':
      upload()
      break
    case 'files':
      $('#files').click()
      break
    case 'rotate':
      draft.pages[i].turn = (draft.pages[i].turn + 90) % 360
      refreshQueue()
      break
    case 'remove': {
      const [removed] = draft.pages.splice(i, 1)
      if (removed?.src?.startsWith('blob:')) URL.revokeObjectURL(removed.src)
      refreshQueue()
      break
    }
    case 'up':
    case 'down':
      draft.pages.splice(i + (a === 'up' ? -1 : 1), 0, draft.pages.splice(i, 1)[0])
      refreshQueue()
      break
    case 'mcover':
      manageDraft.cover = i
      modalDirty = true
      refreshManageQueue()
      break
    case 'mrot':
      manageDraft.pages[i].turn = ((manageDraft.pages[i].turn || 0) + 90) % 360
      modalDirty = true
      refreshManageQueue()
      break
    case 'mdel':
      if (manageDraft.pages.length > 1) {
        const [removed] = manageDraft.pages.splice(i, 1)
        if (removed?.src?.startsWith('blob:')) URL.revokeObjectURL(removed.src)
        if (manageDraft.cover >= manageDraft.pages.length) manageDraft.cover = manageDraft.pages.length - 1
        modalDirty = true
        refreshManageQueue()
      }
      break
    case 'mup':
    case 'mdown': {
      const nextI = i + (a === 'mup' ? -1 : 1)
      const [moved] = manageDraft.pages.splice(i, 1)
      manageDraft.pages.splice(nextI, 0, moved)
      if (manageDraft.cover === i) manageDraft.cover = nextI
      else if (manageDraft.cover === nextI) manageDraft.cover = i
      modalDirty = true
      refreshManageQueue()
      break
    }
  }
})

document.addEventListener('keydown', (e) => {
  if (
    modal.open ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.target.closest('input, textarea, select, [contenteditable]')
  )
    return
  if (e.key === 'Escape' && view === 'read') {
    stopSound()
    view = 'work'
    render(true)
    return
  }
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || view === 'library') return
  e.preventDefault()
  stopSound()
  const dir = e.key === 'ArrowLeft' ? -1 : 1
  if (e.shiftKey) cycle(dir)
  else if (view === 'read' || variant === 'A') go(idx + dir)
  else {
    go(idx + dir)
    if (variant === 'B') $('#story' + idx)?.scrollIntoView({ block: 'nearest' })
  }
})

let touch
root.addEventListener(
  'touchstart',
  (e) => {
    touch = e.touches.length === 1 && e.target.closest('[data-swipe]') ? e.touches[0] : null
  },
  { passive: true },
)
root.addEventListener(
  'touchend',
  (e) => {
    if (!touch) return
    const dx = e.changedTouches[0].clientX - touch.clientX,
      dy = e.changedTouches[0].clientY - touch.clientY
    touch = null
    if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      e.preventDefault()
      go(idx + (dx < 0 ? 1 : -1))
    }
  },
  { passive: false },
)

// Warm up system speech voice list asynchronously (Chrome/Safari/Edge populate voices async)
if (window.speechSynthesis) {
  window.speechSynthesis.getVoices?.()
  window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices?.()
}

restoreBooks()
