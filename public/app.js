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

// 部分进度只重试写书，最终稿还需在写书成功后同步本次讲法。
const unsaved = new Map()
const params = new URLSearchParams(location.search),
  modes = { A: '图文对照', B: '全书长卷', C: '故事分镜' }

const examples = structuredClone(books)
let state = null
const positionOf = (b) => stateTools.position(b, state.pos[b.id])

const age = () =>
  state.age + ' 岁' + (+state.months === 6 ? '半' : state.months ? ' ' + state.months + ' 个月' : '')

let variant = 'A'
let view = params.get('view') === 'library' ? 'library' : 'work',
  book = books.find((b) => b.id === params.get('book')) || books[0],
  idx = 0,
  tab = 0,
  timer,
  speakId = '',
  utter = null,
  audioEl = null,
  audioUrl = '',
  ttsAbort = null,
  autoReadTimer = null,
  continuous = false,
  readerOrigin = null,
  panel = '',
  modalDirty = false,
  lastEdit = null,
  readMore = '',
  zoom = 1,
  draft = null,
  profileDraft = null,
  initialFields = '',
  returnFromEdit = null,
  manageDraft = null,
  fileTargetMode = 'upload',
  pendingFiles = 0

const pageKey = (i = idx, b = book) => stateTools.editKey(b, i)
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
  return stateTools.effectivePage(b, i, state, edit(i,b))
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
  const name = stateTools.sampleImages[b.id]?.[safeIdx]
  if (!name) return '<span class="art"></span>'
  return `<span role="img" aria-label="${esc(p.title || b.name)}" class="art ${extra}" style="background-image:var(--${name})"></span>`
}

function renderHeader() {
  return `<header><div class="top wrap"><div class="brand">${logo}<span>绘本搭子</span></div>
 <nav aria-label="主导航">${btn('library', icon('LibraryBig', 19) + '<span>绘本馆</span>', view === 'library' ? 'active' : '', '', view === 'library' ? 'aria-current="page"' : '')}${btn('work', icon('BookOpen', 19) + '<span>' + (provider.isLocal ? '备课台' : '讲稿') + '</span>', view === 'work' ? 'active' : '', '', view === 'work' ? 'aria-current="page"' : '')}</nav>
 <div class="grow"></div>
 <span id="jobSlot">${jobBadge()}</span>
 ${serviceButton()}
 ${provider.isLocal ? ib('lan', 'QrCode', '手机和平板陪读', 20, 'lanBtn') : ''}
 ${ib('settings', 'Settings', '设置', 20, 'settings')}
 <span class="divider"></span>${btn('profile', '<span class="avatar" aria-hidden="true"></span><span class="name">' + esc(state.name) + '</span><span class="age">' + age() + '</span>' + icon('ChevronDown', 15), 'profile', '家庭档案')}</div></header>`
}

function titlebar() {
  const hasResume = hasProgress(book) && !unsaved.has(book.id)
  const sample = !book.custom && state.pos[book.id] == null
  return `<section class="bar"><div class="nameRow">${ib('library', 'ArrowLeft', '返回绘本馆', 21, 'back')}<h1 title="${esc(book.name)}">${esc(book.name)}</h1>
 ${sample ? '<span class="sampleLabel">示例绘本</span>' : ''}<span class="saved">${icon(savedLabel() === '已保存' ? 'CircleCheck' : 'Info', 15)}${savedLabel()}</span></div>${layoutPicker()}<div class="row actions">
 ${provider.isLocal && book.custom ? btn('manage:' + books.indexOf(book), icon('Layers', 17) + '<span>书页</span>', 'ghost manageBtn', '管理书页（排序、删页、补页、设封面）') : ''}
 ${provider.isLocal ? btn('plan:' + books.indexOf(book), icon('Sparkles', 17) + '<span>' + (hasResume ? '续跑备课' : '整本备课') + '</span>', 'ghost prepareBtn', '整本备课') : ''}
 ${provider.isLocal ? btn('bookaudio',icon('FileAudio',17)+'<span>生成音频</span>', 'ghost bookAudioBtn','提前生成整本音频') : ''}
 ${btn('practice', icon('BookOpenText',17)+'<span><span class="wideOnly">家长</span>预习</span>','ghost','家长预习')}
 ${btn('outline', icon('LibraryBig', 18) + '<span><span class="wideOnly">全书</span>导读</span>', 'ghost', '全书导读')}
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
  const active = speakId === id && !continuous
  const title = active
    ? '停止朗读'
    : '朗读' + (id === 'original' ? '原文' : id === 'all' ? '本页讲稿' : '这句话')
  return btn(
    'speak:' + id,
    icon(active ? 'Stop' : 'Volume2', 18) +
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


function renderVocab(vocab) {
  if (!Array.isArray(vocab) || !vocab.length) return ''
  return `<div class="vocabBox"><h3>${icon('Languages', 16)}重点词句（点按发音）</h3><div class="vocabList">${vocab
    .map((v, i) => {
      const w = typeof v === 'string' ? v : v.word || ''
      const ph = v?.phonetic ? `<span class="phonetic">${esc(v.phonetic)}</span>` : ''
      const mean = v?.meaning ? `<span class="meaning">${esc(v.meaning)}</span>` : ''
      if (!w) return ''
      const active = speakId === 'vocab' + i
      const name = '朗读' + (detectTextLang(w) === 'zh-CN' ? '中文' : '英文') + '，' + w
      return btn('speakline:vocab' + i, icon(active ? 'Stop' : 'Volume2', 15) + '<b>' + esc(w) + '</b>' + ph + mean,
        'vocabPill' + (active ? ' playing' : ''), name, 'data-text="' + esc(w) + '" aria-pressed="' + active + '"')
    })
    .join('')}</div></div>`
}

function content(p) {
  if (tab === 3) {
    return `<div class="notes"><h2>${icon('NotebookPen')}第 ${idx + 1} 页笔记</h2><textarea id="note" placeholder="写下你想补充的表达，或孩子喜欢的细节…" maxlength="3500">${esc(p.note)}</textarea><small id="notestatus">${p.note ? savedLabel() : '输入后自动保存'}</small></div>`
  }
  if (book.custom && !p.generated && !p.details?.length && !p.question && tab !== 0) {
    return (
      '<div class="empty">' +
      icon(tab === 1 ? 'ImagePlus' : 'MessageCircleQuestion', 32) +
      '<h2>为这一页补充' +
      tabs[tab] +
      '</h2><p>' + (provider.isLocal ? '整本备课后会自动生成，也可点击本页编辑自行填写。' : '可在电脑上生成整本讲稿，也可以在这里编辑本页。') + '</p><div class="row">' +
      btn('edit', '编辑本页', 'ghost') +
      btn('tab:3', '写笔记', 'ghost') +
      '</div></div>'
    )
  }
  if (tab === 1) return p.details?.length ? pageDetails(p) :
    '<div class="empty"><p>本页还没有画面细节。</p>' + btn('edit','手动添加','ghost') + '</div>'
  if (tab === 2) return p.question ? pageInteraction(p) :
    '<div class="empty"><p>本页还没有互动问题。</p>' + btn('edit','手动添加','ghost') + '</div>'
  const blank = !p.line.trim(), mode = currentHelp()
  const title = p.teachLang === 'zh' ? '亲子讲稿' : p.teachLang === 'bilingual' ? '双语讲稿' : '英文讲稿'
  const orig = !p.original && (p.generated || book.lang === '无字') ? '' :
    '<details class="sourceText"><summary>绘本原文</summary>' +
    (p.original ? spokenPhrase('original',p.original,p.coach?.originalZh,'learn:original') : '<p>还没有填写原文</p>') + '</details>'
  const body = blank ? '<div class="empty"><p>' + (provider.isLocal ? '可以生成整本讲稿，或先手写这一页。' : '请在电脑上打开这本书，点「整本备课」。也可以在这里先手写这一页。') + '</p>' +
    (provider.isLocal ? primary('plan:'+books.indexOf(book),'整本备课','Sparkles'):'') +
    (provider.isLocal ? btn('clientPage', '用其他 AI 帮我写', 'chip') : '') +
    btn('edit','手写本页','chip') + '</div>' :
    (mode==='full' ? parentCue(p):'') + guidedLines(p) +
    (['full','pair'].includes(mode) && p.question ? '<details class="inlineTalk"><summary>邀请孩子参与</summary>'+pageInteraction(p)+'</details>' : '') +
    bridgeBox(p) + (mode==='full' || mode==='pair' ? renderVocab(p.vocab):'')
  return '<div class="script"><div class="row scriptHead"><h2>'+icon('Sparkles',17)+title+'</h2><div class="grow"></div>' +
    (blank?'':helpSelect(p)+playBtn('all','读本页')) + ib('edit','SquarePen','编辑本页讲稿、细节与互动',18,'edit') +
    '</div>' + (!blank && stateTools.needsSupport(p) ? assistButton(book,idx):'') + body + '</div>' + orig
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
     : '<small class="sub">点句子听发音</small>'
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
          `role="tab" id="sheetTab${i}" aria-controls="current" aria-selected="${tab === i}" tabindex="${tab === i ? 0 : -1}"`,
        ),
    )
    .join('')}</div><div class="panelBody fade" id="current" role="tabpanel" aria-labelledby="sheetTab${tab}">${content(page())}</div>${tab === 0 ? toolbox() : ''}</section>`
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
      return `<article id="story${i}">${btn('open:' + i, art(book, i), 'crop', '打开第 ' + (i + 1) + ' 页')}<div><h3>${i + 1} · ${esc(p.title)}</h3>${shortPreview(p,true)}<small>${esc(p.bridge)}</small><div class="row">${btn('open:' + i, (provider.isLocal ? '本页备课' : '本页讲稿') + icon('ArrowUpRight', 16), 'chip')}${ib('edit:' + i, 'PenLine', '编辑讲稿')}</div></div></article>`
    })
    .join('')}</div></div>`
}

function VariantC() {
  return `<div class="grid storyboard">${book.pages
    .map((s, i) => {
      const p = page(i)
      return `<article class="scene ${i === idx ? 'chosen' : ''}">${btn('open:' + i, art(book, i) + '<b>' + (i + 1) + ' · ' + esc(p.title) + '</b>' + shortPreview(p,false), 'cardMain', '打开第 ' + (i + 1) + ' 页')}<div class="row">${btn('open:' + i, (provider.isLocal ? '本页备课' : '本页讲稿') + icon('ArrowUpRight', 15), 'chip')}${ib('edit:' + i, 'PenLine', '编辑讲稿')}</div></article>`
    })
    .join('')}</div>`
}

function layoutPicker() {
  return (
    '<div class="layouts" role="group" aria-label="讲稿布局">' +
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
  ${btn('favorites', icon('Heart',17)+'<span>常用表达</span>','ghost','常用表达')}
  ${btn('history', icon('Calendar', 17) + '<span><span class="wideOnly">查看</span>共读记录' + (totalReads ? '<span class="wideOnly"> (' + totalReads + ')</span>' : '') + '</span>', 'ghost', '查看共读记录')}
  ${provider.isLocal ? primary('upload', '添加绘本', 'Plus') : ''}
  </div></section>
  <div class="grid shelves">${books
    .map((b, i) => {
      const count = readCountFor(b.id)
      const statusText = unsaved.has(b.id) ? '讲稿未保存' : hasProgress(b)
        ? '备课待续（已存 ' + (b.prepResume.pages?.length || 0) + ' 页）'
        : state.pos[b.id] != null
          ? '上次读到第 ' + (positionOf(b) + 1) + ' 页'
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
            ${btn('book:' + i, provider.isLocal ? '打开备课' : '查看讲稿', 'chip')}
            ${positionOf(b) > 0 ? btn('restart:' + i, '从头读', 'chip') : ''}
            ${btn('readbook:' + i, icon('Play', 13) + '陪读', 'chip accentChip')}
            <div class="grow"></div>
            ${btn('export:' + i, provider.isLocal ? icon('Printer',15) : '导出', provider.isLocal ? 'iconbtn' : 'chip exportBtn', '导出或打印讲稿')}
            ${provider.isLocal && b.custom ? ib('editmeta:' + i, 'SquarePen', '编辑书名、语言和封面', 16) : ''}
            ${provider.isLocal && b.custom ? ib('delbook:' + i, 'Trash2', '删除这本绘本', 16, 'dangerIcon') : ''}
          </div>
        </div>
      </article>`
    })
    .join('')}${provider.isLocal ? btn('upload', icon('ImagePlus', 32) + '<span>添加图片或 PDF</span>', 'add') : ''}</div>`
}

function hasScript(p) {
  return !!(p.line?.trim() || p.original?.trim())
}

function emptyReadingPage() {
  const next = book.pages.findIndex((_, i) => i > idx && hasScript(page(i)))
  return '<div class="pictureOnly"><h2>看图讲故事</h2><p>第 ' + (idx + 1) + ' 页还没有讲稿。' +
    (provider.isLocal ? '可以直接翻页，也可以先把这页写好。' : '可以继续翻页，或在电脑上补充讲稿。') +
    '</p><div class="row wrapRow">' +
    (provider.isLocal ? primary('edit', '手写本页', 'SquarePen') + btn('plan:' + books.indexOf(book), '生成整本讲稿', 'chip') : '') +
    (next >= 0 ? btn('continueat:' + next, '从第 ' + (next + 1) + ' 页继续朗读', 'chip') : '') +
    '</div></div>'
}

function reader() {
  const a = arrows(), p = page(), mode = currentHelp()
  const full = mode === 'full', pair = mode === 'pair' || full
  const allowOriginal = p.original && p.line.trim() && pair
  const readable = hasScript(p)
  const extra = (id,text) => btn('extra:'+id,text+icon(readMore===id?'Minus':'Plus',14),'chip','','aria-expanded="'+(readMore===id)+'"')
  const items = (pair && p.question ? extra('ask','亲子互动'):'') + (pair && p.vocab?.length ? extra('vocab','重点词句'):'') +
    (pair && p.details?.length ? extra('detail','画面细节'):'')
  const extraContent = readMore === 'ask' && pair ? pageInteraction(p) :
    readMore === 'vocab' && pair ? renderVocab(p.vocab) : readMore === 'detail' && pair ? pageDetails(p):''
  return '<div class="reader" style="--scale:'+state.font+'"><div class="readbar">'+
    btn('exit',icon('ChevronLeft')+'<span>退出陪读</span>','readExit','退出陪读')+'<b>'+esc(book.name)+'</b><span class="readPosition">'+(idx+1)+' / '+book.pages.length+'</span><div class="row">'+
    (allowOriginal ? btn('toggleorig',icon('BookOpen',17)+'<span>原文</span>','chip compactChip'+(state.showOriginal?' activeChip':''),'显示或隐藏原文','aria-pressed="'+state.showOriginal+'"'):'')+
    ib('size','ALargeSmall','调整字号',21)+(readable ? helpSelect(p) : '')+'</div></div>'+
    '<main data-swipe><div class="readpic">'+btn('zoom',art(book,idx),'expand','放大书页')+'</div><article>'+
    (full ? rereadCue(p) + parentCue(p):'') +
    (allowOriginal && state.showOriginal ? '<div class="readOriginal"><small>绘本原文</small>'+
      spokenPhrase('original',p.original,p.coach?.originalZh,'learn:original')+'</div>':'')+
    (readable ? guidedLines(p,true) : emptyReadingPage()) + (items?'<div class="row wrapRow">'+items+'</div>':'') +
    (extraContent?'<div class="more">'+extraContent+'</div>':'') + bridgeBox(p,mode) +
    (full && p.note ? '<p class="mynote">'+esc(p.note)+'</p>':'') +
    '</article></main><footer>'+a[0]+
    (readable ? '<div class="row readControls">'+playBtn('all','读本页')+
      btn('autoread',icon(continuous?'Stop':'Play',16)+'<span>'+(continuous?'停止':'连读')+'</span>',
        'chip'+(continuous?' playing':''),continuous?'停止连续朗读':'连续朗读并自动翻页','aria-pressed="'+continuous+'"')+'</div>' : '')+
    (idx<book.pages.length-1 ? a[1]:btn('finish','打卡','primary','读完了，完成打卡'))+'</footer></div>'
}

function render(reset = false) {
  document.documentElement.dataset.theme = state.theme
  document.documentElement.dataset.client = provider.isLocal ? 'desktop' : 'companion'
  document.title =
    (view === 'library' ? '绘本馆' : book.name + ' · ' + (view === 'read' ? '陪读' : provider.isLocal ? '备课台' : '讲稿')) +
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
  continuous = false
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
    const active = speakId === id && !continuous
    b.classList.toggle('playing', active)
    b.setAttribute('aria-pressed', String(active))
    b.setAttribute(
      'aria-label',
      active ? '停止朗读' : '朗读' + (id === 'original' ? '原文' : id === 'all' ? '本页讲稿' : '这句话'),
    )
    b.title = b.getAttribute('aria-label')
    const svg = b.querySelector('svg')
    if (svg) svg.innerHTML = glyphs[active ? 'Stop' : 'Volume2'] || ''
    const sp = b.querySelector('span[data-lbl]')
    if (sp) sp.textContent = active ? '停止' : sp.dataset.lbl
  })
  const next = $('[data-do="autoread"]')
  if (next) {
    next.classList.toggle('playing', continuous)
    next.setAttribute('aria-pressed', String(continuous))
    next.title = continuous ? '停止连续朗读' : '连续朗读并自动翻页'
    next.setAttribute('aria-label', next.title)
    next.querySelector('svg').innerHTML = glyphs[continuous ? 'Stop' : 'Play']
    next.querySelector('span').textContent = continuous ? '停止' : '连读'
  }
  document.querySelectorAll('[data-do^="speakline:"]').forEach((b) => {
    const id = b.dataset.do.slice(10)
    b.classList.toggle('speakingLine', speakId === id)
    b.classList.toggle('playing', speakId === id)
    b.setAttribute('aria-pressed',String(speakId === id))
    if (b.title) {
      b.dataset.idleTitle ??= b.title
      b.title = speakId === id ? '停止朗读，' + b.dataset.text : b.dataset.idleTitle
      b.setAttribute('aria-label', b.title)
    }
    const svg = b.querySelector('svg')
    if (svg) svg.innerHTML = glyphs[speakId === id ? 'Stop' : 'Volume2'] || ''
  })
  if (panel === 'practice') updatePracticeAudio()
  if (panel === 'bookAudio') updateBookPlay()
  if (!speakId) highlightSpokenLine()
}

function detectTextLang(text, fallback = 'en-US') {
  const s = String(text || '')
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length
  if (cjk > 0 && cjk / Math.max(1, s.replace(/\s/g, '').length) > 0.25) return 'zh-CN'
  return fallback
}

function readContinuously() {
  return speak('all', null, null, state.speed, { continuous:true })
}

function onSpeechComplete(finishedId) {
  continuous = continuous && finishedId === 'all' && view === 'read' && idx < book.pages.length - 1
  speakId = ''
  utter = null
  audioEl = null
  updatePlay()
  if (!continuous) return
  autoReadTimer = setTimeout(() => {
    autoReadTimer = null
    if (!continuous || view !== 'read' || modal.open) return stopSound()
    go(idx + 1)
    if (hasScript(page())) readContinuously()
    else $('.pictureOnly')?.scrollIntoView({ block: 'nearest' })
  }, 1050)
}

function hideDiscard() {
  const warning = $('#discardConfirm')
  if (warning) warning.hidden = true
}

function closeModal(force = false, sample = null) {
  if (!force) {
    if ($('#dialogform')?.inert || switchingShelf) return notice('正在保存，请稍候。')
    if (panel === 'practice' && practice?.previous) return backToPractice()
    if (panel === 'progress' && job) {
      // 绝不因误点遮罩或 Esc 中止正在进行的生成！改为提示或后台收起
      const bar = $('#cancelJobConfirm')
      if (bar) {
        bar.hidden = false
        bar.scrollIntoView({ block: 'nearest' })
      }
      return
    }
    const needsConfirm = modalDirty || (panel === 'upload' && (draft?.pages?.length || pendingFiles))
    if (needsConfirm) {
      const warn = $('#discardConfirm')
      if (warn) {
        if ($('#removeChild')) $('#removeChild').hidden = true
        warn.querySelector('span').textContent = sample ?
          '放弃当前导入内容，打开《' + sample.name + '》？' : panel === 'settings' ?
            '放弃未应用的朗读服务设置？已保存的语速和外观会保留。' : '当前有未保存内容，确定要放弃吗？'
        const discard = warn.querySelector('[data-do^="forceclose"]')
        discard.dataset.do = sample ? 'forceclose:' + books.indexOf(sample) : 'forceclose'
        discard.textContent = sample ? '放弃并打开' : '确认放弃'
        warn.hidden = false
        warn.scrollIntoView({ block: 'nearest' })
        warn.querySelector('[data-do="keepediting"]')?.focus({ preventScroll: true })
        return
      }
    }
  }
  const restore = force ? null : panel === 'settings' ? returnToPrep :
    panel === 'clientPage' ? clientDraft?.restore : panel === 'edit' ? returnFromEdit :
    panel === 'preview' ? preview?.restore :
    panel === 'practice' && practice?.guide ? returnToGuide.bind(null, practice.guide) : null
  if (panel === 'edit') returnFromEdit = null
  if (panel === 'clientPage') endClientPage()
  if (panel === 'practice') endPractice()
  if (panel === 'settings') {
    returnToPrep = null
    testController?.abort()
    testController = null
    speechPaneCleanup?.()
    speechPaneCleanup = null
  }
  if (panel === 'bookAudio') {
    stopBookAudio?.()
    stopBookAudio = null
  }
  if (panel === 'preview') {
    preview = null
    refreshJobBadge()
  }
  if (panel === 'zoom') zoom = 1
  if (panel === 'profile') profileDraft = null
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
  clearTimeout(prepLimitTimer)
  if (modal.contains($('#toast'))) document.body.appendChild($('#toast'))
  panel = ''
  modal.close()
  modal.innerHTML = ''
  restore?.()
}

let prepLimitTimer
function popup(type, title, body, ok, wide = false) {
  if (modal.contains($('#toast'))) document.body.appendChild($('#toast'))
  if (panel === 'practice' && type !== 'practice') endPractice()
  panel = type
  modalDirty = false
  modal.className = wide ? 'wide' : ''
  modal.setAttribute('aria-labelledby', 'modalTitle')
  const dismiss = type === 'practice' && practice?.previous
    ? btn('train:back', icon('ChevronLeft',15) + (practice.previous.single ? '返回练习' : '返回预习'), 'chip')
    : type === 'practice' && practice?.guide
      ? btn('close', icon('ChevronLeft',15) + '返回导读', 'chip')
      : ib('close', 'X', '关闭')
  modal.innerHTML = `<form id="dialogform"><div class="modalhd"><h2 id="modalTitle">${esc(title)}</h2>${dismiss}</div><div class="body">${body}<div id="discardConfirm" class="confirmBar" hidden><span>当前有未保存内容，确定要放弃吗？</span><div class="row">${btn('keepediting', '继续编辑', 'chip')}${btn('forceclose', '确认放弃', 'primary compactBtn')}</div></div></div>${ok ? '<div class="modalft">' + btn('close', '取消', 'ghost') + '<button type="submit" class="primary">' + ok + '</button></div>' : ''}</form>`
  if (!modal.open) modal.showModal()
  const form = $('#dialogform')
  initialFields = form && ['upload', 'editmeta', 'finish', 'edit', 'clientPage'].includes(type)
    ? JSON.stringify([...new FormData(form)]) : ''
  clearTimeout(prepLimitTimer)
  const limit = $('#prepLimit')
  if (limit) {
    const actions = modal.querySelectorAll('button[type="submit"], [data-do^="resumebook:"]')
    for (const action of actions) action.disabled = true
    // 仅恢复当前表单的操作，不重建表单或自动发送书页。
    prepLimitTimer = setTimeout(() => {
      if (!limit.isConnected) return
      limit.remove()
      for (const action of actions) action.disabled = false
      refreshBadge()
    }, provider.freeLimit.retryAt - Date.now())
  }
}

function profileValues() {
  const { profiles, activeProfile, parentLevel } = state
  return { profiles, activeProfile, parentLevel }
}

function updateProfileDraft(fields) {
  const child = profileDraft.profiles.find(p => p.id === profileDraft.activeProfile)
  Object.assign(child, {
    name: fields.name.trim(), age: +fields.age, months: +fields.months,
    level: +fields.level, reply: +fields.reply,
  })
  if (fields.parentLevel != null) profileDraft.parentLevel = +fields.parentLevel
  modalDirty = JSON.stringify(profileDraft) !== JSON.stringify(profileValues())
}

function profile() {
  profileDraft ??= structuredClone(profileValues())
  const { profiles, activeProfile, parentLevel } = profileDraft
  const active = profiles.find(p => p.id === activeProfile)
  const chips =
    '<div class="profileStrip">' +
    profiles
      .map((p) =>
        btn(
          'pickprofile:' + p.id,
          esc(p.name) + ' · ' + p.age + '岁',
          'chip' + (p.id === active.id ? ' activeChip' : ''),
          '切换到 ' + p.name,
          'aria-pressed="' + (p.id === active.id) + '"',
        ),
      )
      .join('') +
    btn('addprofile', icon('UserPlus', 14) + '添加孩子', 'chip') +
    '</div>'
  popup(
    'profile',
    '家庭档案',
    '<h3>家长英语</h3>' + parentSelect(parentLevel) + '<h3>孩子的听说能力</h3>' + chips +
      label('昵称', '<input name="name" maxlength="8" required value="' + esc(active.name) + '">') +
      `<div class="field" role="group" aria-label="孩子年龄"><span>年龄</span><div class="row"><select name="age" aria-label="年龄（岁）">${opt(
          Array.from({ length: 13 }, (_, i) => [i, i + ' 岁']),
          active.age,
        )}</select><select name="months" aria-label="年龄（月）">${opt(
          Array.from({ length: 12 }, (_, i) => [i, i + ' 个月']),
          active.months,
        )}</select></div></div>` +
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
      '<div class="row wrapRow"><p class="sub grow">保存后，备课会使用当前选中的孩子档案。</p>' +
      (profiles.length > 1 ? btn('delprofile', '移除此档案', 'chip dangerChip') : '') +
      '</div><div class="confirmBar" id="removeChild" hidden><span>保存时移除「' + esc(active.name) + '」的档案？共读记录会保留。</span>' +
      '<div class="row">' + btn('keepchild','保留','chip') + btn('removechild','确认移除','chip dangerChip') + '</div></div>',
    '保存档案',
  )
  modalDirty = JSON.stringify(profileDraft) !== JSON.stringify(profileValues())
}

function editPage(restore = null) {
  returnFromEdit = restore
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
  if (unsaved.has(books[i]?.id)) return notice('请先重试保存这本书的讲稿。')
  const b = books[i],
    pre = b.prepResume?.plan || state.plans[b.id] || {}
  closeModal(true)
  const resumeReady = hasProgress(b)
  popup(
    'plan',
    '整本备课',
    `<input type="hidden" value="${i}" name="book">
 <div class="summary prepare">${art(b, b.cover)}<div><h2>${esc(b.name)}</h2><small>${esc(b.lang)}绘本 · ${b.pages.length} 页</small><p>给 ${esc(state.name)} · ${age()} 讲故事</p>${bookPrepHint(b.pages)}</div></div>
 ${prepLimitHint()}
 ${
   resumeReady
     ? `<div class="resumeBanner"><span>已保存 ${b.prepResume.pages?.length || 0} / ${b.pages.length} 页讲稿。</span>${
         resumeMatches(b, pre)
           ? btn('resumebook:' + i, '按上次讲法继续', 'primary compactBtn')
           : '<span>备课助手、家庭档案或共读进度已变化。恢复原设置可继续，也可按当前设置重新生成。</span>'
       }</div>`
     : b.prepResume && !resumeReady
       ? '<p class="sub">旧版进度缺少家长讲法，请重新生成。完成前会保留原讲稿。</p>'
       : ''
 }
 <div class="general">
 ${label(
   '英文难度',
   '<select name="level">' +
     opt(
       [
         ['auto', '跟随孩子 · ' + ['启蒙', '基础', '进阶'][state.level]],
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
 ${parentSelect()} ${stageCard(b)} ${assistButton(b)}
 <div class="approaches"><h3>这次想怎么讲？</h3>${[
   ['story', '先讲故事', '跟着情节走，在翻页前留一点悬念。'],
   ['detail', '多看画面', '每页多讲一个动作、表情或物品。'],
   ['talk', '邀请孩子互动', '在故事中加一句孩子能参与的提问。'],
 ]
   .map(
     ([val, t, d]) =>
       `<label><input type="radio" name="style" value="${val}" ${(resumeReady ? pre.style : stageFor(b)[2]) === val ? 'checked' : ''}><span>${t}<small>${d}</small></span></label>`,
   )
   .join('')}</div>
 ${label('补充要求（选填）', '<textarea maxlength="400" rows="2" name="preference" placeholder="比如，重点讲角色的心情，多用重复句。">' + esc(pre.preference) + '</textarea>')}
 ${scopeHint({ showLimit: false })}<p class="sub">每批完成后自动保存进度。手动编辑与笔记会保留。</p>`,
    canPrepare() ? (resumeReady ? '重新生成 ' : '生成 ') + b.pages.length + ' 页讲稿' : '下一步，选择助手',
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
    <p class="sub">保存后，书名、原文语言和封面会同步到其他设备。</p>`,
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
  return '<div class="printDoc"><h1>'+esc(b.name)+' · 亲子共读小抄</h1>' +
    stateTools.handout(b,state).map(section=>'<section class="printPage"><table><colgroup><col><col><col></colgroup>'+
      '<thead><tr><th colspan="3">'+esc(section.title)+'</th></tr></thead><tbody>'+
      section.rows.map(([k,t,zh])=>'<tr><th scope="row">'+esc(k)+'</th>'+
        (zh && zh!==t?'<td>'+esc(t)+'</td><td class="pZh">'+esc(zh)+'</td>':'<td colspan="2">'+esc(t)+'</td>')+
      '</tr>').join('')+'</tbody></table></section>').join('')+'</div>'
}

function exportBookModal(i) {
  const b = books[i]
  if (!b) return
  popup(
    'export',
    '导出 / 打印共读小抄',
    `<div class="summary prepare">${art(b, b.cover)}<div><h3>${esc(b.name)}</h3><small>${b.pages.length} 页 · 含全书导读、逐页讲稿、生词、细节、互动与笔记</small></div></div>
    <div class="exportActions">
      ${btn('printbook:' + i, icon('Printer', 18) + '<span>打印或存成 PDF</span>', 'primary')}
      ${btn('downloadmd:' + i, icon('Download', 18) + '<span>下载可编辑讲稿（Markdown）</span>', 'ghost')}
    </div>`,
    null,
  )
}

function finishBookModal() {
  popup(
    'finish',
    '读完啦！记录本次共读',
    `<div class="summary prepare">${art(book, book.cover)}<div><h3>${esc(book.name)}</h3><small>与 ${esc(state.name)} 完成了全部 ${book.pages.length} 页共读</small></div></div>
    ${familyBlock(book,true,false)}
    ${label('留一句共读小记（选填）', '<textarea name="memo" rows="2" maxlength="200" placeholder="比如：超喜欢泡泡澡那页，自己跟读了 Never mind！"></textarea>')}
    <p class="sub">打卡后可在绘本馆查看共读记录，下次从第 1 页开始。</p>`,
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
    : '<div class="empty">' + icon('Calendar', 32) + '<p>还没有共读打卡记录。陪读到最后一页，点「打卡」并确认即可记录。</p></div>'
  popup('history', '共读记录（累计 ' + list.length + ' 次）', body, null, true)
}

function upload() {
  fileTargetMode = 'upload'
  draft = { id: 'local-' + Date.now(), name: '', lang: '中文', pages: [] }
  popup(
    'upload',
    '添加绘本',
    `<div class="uploadBox">${btn('files', icon('Images', 23) + '选择图片或 PDF', 'ghost')}<small>支持多张书页或整本 PDF，也可直接拖入（最多 64 页）</small></div>
 <div id="importProgress" role="status" aria-live="polite" class="importNote" hidden></div>
 <div id="sampleChoice"><h3>打开书架上的示例绘本</h3><div class="row">${books
   .filter(b => !b.custom)
   .map(b =>
     btn(
       'sample:' + books.indexOf(b),
       art(b, b.cover) +
         '<span>' +
         esc(b.name) +
         '<small>打开示例 · ' +
         esc(b.lang) +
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
  if ($('#dialogform')?.inert) return notice('正在保存，请稍候。')
  hideDiscard()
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
    markFormChanges({ target:$('#uploadName') })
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

function markFormChanges(e) {
  const form = e.target.form
  if (!form) return
  // Esc 将焦点移到确认条时，文本框失焦会再发一次 change，不能因此收回确认。
  if (e.type === 'input') hideDiscard()
  if (panel === 'profile') {
    const fields = Object.fromEntries(new FormData(form))
    updateProfileDraft(fields)
    const name = fields.name.trim() || '未命名'
    const chip = form.querySelector('.profileStrip [aria-pressed="true"]')
    if (chip) {
      chip.textContent = name + ' · ' + fields.age + '岁'
      chip.title = '切换到 ' + name
      chip.setAttribute('aria-label', chip.title)
    }
    $('#removeChild span').textContent = '保存时移除「' + name + '」的档案？共读记录会保留。'
    $('#removeChild').hidden = true
  } else if (initialFields) {
    modalDirty = JSON.stringify([...new FormData(form)]) !== initialFields
  } else if (panel === 'manage') modalDirty = true
}
modal.addEventListener('input', markFormChanges)
modal.addEventListener('change', markFormChanges)

function loadSnapshot(data, background = false) {
  const previousPage = background && view === 'read' && pageKey()
  if (!savedState && !provider.isLocal && !params.has('book') && !params.has('view') && !params.has('variant')) {
    view = 'library'
  }
  const switching = Boolean(shelfId && data.shelfId !== shelfId)
  if (switching) {
    stopSound()
    lastEdit = preview = retry = null
    tab = 0
    readMore = ''
    view = 'library'
  }
  const oldId = book.id
  shelfId = data.shelfId
  shelfVersion = data.version
  syncConflict = null
  reloadReason = ''
  provider.shelfPath = data.folder || ''
  state = data.state
  savedState = structuredClone(state)
  if (!background || switching) {
    const layout = !switching && params.get('variant')
    variant = Object.hasOwn(modes, layout) ? layout : Object.hasOwn(modes, state.layout) ? state.layout : 'A'
  }
  books.splice(0, books.length, ...structuredClone(examples))
  for (const item of data.books) {
    const b = bindImages(item, shelfId)
    const builtin = books.find((entry) => entry.id === b.id)
    if (builtin) Object.assign(builtin, b)
    else books.push(b)
  }
  const id = switching ? state.currentBook : background ? oldId : params.get('book') || state.currentBook
  book = books.find((b) => b.id === id) || books[0]
  if (background && oldId !== book.id) view = 'library'
  idx = positionOf(book)
  const pageChanged = previousPage && previousPage !== pageKey()
  if (pageChanged) readMore = ''
  if (lastEdit && lastEdit.key !== pageKey()) lastEdit = null
  markPersistence('saved')
  render(pageChanged)
}

async function reloadShelfFromDisk() {
  try {
    const data = await readShelf()
    loadSnapshot(data)
    return data
  } catch (e) {
    markPersistence('failed', e.message || '无法读取书库，请检查存储位置。')
    throw e
  }
}

let checkingShelf = false
function canRefreshShelf() {
  return !document.hidden && !modal.open && !job && !preview && !switchingShelf && !writingBooks &&
    !speakId && !autoReadTimer && companionIssue !== 'pair' && !unsaved.size && !saving &&
    saveStatus === 'saved' && document.activeElement?.id !== 'note'
}

// 空闲时只读取版本号，已有输入、对话框和正在播放的句子不被远程更新打断。
async function refreshCompanion() {
  if (checkingShelf || !canRefreshShelf()) return
  checkingShelf = true
  const scope = shelfId, revision = shelfVersion
  try {
    const r = await fetch('/api/shelf/changes')
    checkPairing(r)
    if (!r.ok) throw Error('请重新连接电脑端书库')
    const latest = await r.json()
    if (latest.speechRevision && latest.speechRevision !== ttsState.revision) {
      const voice = await fetch('/api/tts/status')
      if (voice.ok && canRefreshShelf()) ttsState = { ...ttsState, ...(await voice.json()) }
    }
    if (latest.shelfId === scope && latest.version === revision) return
    const data = await readShelf()
    if (canRefreshShelf() && shelfId === scope && shelfVersion === revision) {
      loadSnapshot(data, true)
    }
  } catch {
    if (companionIssue !== 'pair') setCompanionIssue('offline')
  } finally {
    checkingShelf = false
  }
}

async function restoreBooks() {
  try {
    stateTools = await import('./state.mjs')
    state ||= stateTools.normalizeState()
    await Promise.all([statusRequest, ttsStatusRequest])
    if (!provider.app) await refreshProvider()
    const data = await reloadShelfFromDisk()
    if (provider.isLocal && data.defaultShelf && books.length <= 2) {
      // 旧浏览器书籍只迁入默认书库一次，不会因为打开空目录而重复搬入。
      const flag = 'picture-book-studio:imported'
      let imported = false
      try { imported = localStorage.getItem(flag) === 'yes' } catch {}
      if (!imported) {
        const legacy = await readLegacyIndexedDB()
        let migrated = 0
        for (const b of legacy) {
          if (!b?.id || books.some((x) => x.id === b.id)) continue
          const saved = await saveShelfBook(b)
          books.push(saved)
          migrated++
        }
        try { localStorage.setItem(flag, 'yes') } catch {}
        if (migrated) {
          render()
          notice('已从旧版浏览器迁入 ' + migrated + ' 本绘本')
        }
      }
    }
  } catch (e) {
    if (!savedState) root.innerHTML = '<main class="wrap workspace"><p>书库暂时无法打开。</p>' +
      (provider.isLocal ? btn('settings:library', '检查书库位置', 'ghost') : '<p>请检查电脑端是否开启陪读，以及手机连接是否正常。</p>') + '</main>'
    markPersistence('failed', e.message || '无法读取本机书库。')
  }
}

function setPage(i) {
  stopSound()
  idx = Math.max(0, Math.min(i, book.pages.length - 1))
  state.pos[book.id] = stateTools.pageId(book.pages[idx], idx)
  state.currentBook = book.id
  save()
  readMore = ''
}

function go(i) {
  setPage(i)
  render(view === 'read')
  if (view === 'work' && variant === 'A' && window.scrollY > 120) window.scrollTo({ top: 0 })
}

function startReading(target = book, fromStart = false) {
  // 备课台保留进入时的书页。绘本馆和其他设备继续使用最近的阅读进度。
  readerOrigin = { view, key: pageKey(), scroll: window.scrollY || 0, tab, panelScroll: $('#current')?.scrollTop || 0 }
  const start = fromStart ? 0 : view === 'work' && target === book ? idx : positionOf(target)
  if (target !== book) tab = 0
  book = target
  view = 'read'
  if (fromStart) setPage(start)
  else {
    stopSound()
    idx = start
    readMore = ''
    if (provider.isLocal && state.currentBook !== target.id) {
      state.currentBook = target.id
      save()
    }
  }
  render(true)
}

function exitReading() {
  stopSound()
  const origin = readerOrigin
  readerOrigin = null
  view = origin?.view || 'work'
  if (view === 'work' && origin) {
    const original = book.pages.findIndex((_, i) => pageKey(i) === origin.key)
    if (original >= 0) idx = original
    tab = origin.tab
  }
  render()
  window.scrollTo(0, origin?.scroll || 0)
  if (view === 'work' && origin?.key === pageKey() && $('#current')) $('#current').scrollTop = origin.panelScroll
  const back = view === 'library' ? $('[data-do="readbook:' + books.indexOf(book) + '"]') : $('[data-do="read"]')
  back?.focus({ preventScroll:true })
  if (view === 'library') back?.closest('.shelf')?.scrollIntoView({ block:'nearest' })
}

function openBook(b) {
  stopSound()
  book = b
  tab = 0
  view = 'work'
  idx = positionOf(b)
  state.currentBook = b.id
  save()
  render(true)
}

modal.addEventListener('submit', async (e) => {
  e.preventDefault()
  if (e.target.inert) return
  const form = new FormData(e.target),
    f = Object.fromEntries(form),
    kind = panel
  e.target.inert = true
  try {
    await submitForm(kind, f)
  } finally {
    e.target.inert = false
  }
})

async function submitForm(kind, f) {
  if (kind === 'settings') return
  if (kind === 'reconnect') return reconnectCompanion(f.pin)
  if (kind === 'assist') {
    const b = books[+f.book]
    return prepareBook(b, { assist:true, only:f.only == null ? null : +f.only, level:b.level ?? 'auto',
      style:state.plans[b.id]?.style || 'story', teachLang:b.teachLang || 'en' })
  }
  if (kind === 'clientPage') return previewClientPage(f.reply)
  if (kind === 'preview') return applyPage()
  if (kind === 'plan') return prepareBook(books[+f.book], f, false, false)
  if (kind === 'adjust') return prepareBook(book, f, true, false)

  if (kind === 'profile') {
    if (!f.name.trim()) return notice('请填写昵称')
    updateProfileDraft(f)
    if (profileDraft.parentLevel !== state.parentLevel) state.helpMode = 'auto'
    Object.assign(state, profileDraft)
    stateTools.syncProfiles(state)
  } else if (kind === 'edit') {
    if (!f.text.trim()) return notice('请先写一段讲稿')
    remember()
    const prior = page()
    const spoken = Object.fromEntries(['question','yes','no','bridge'].map(k =>
      [k,(f[k] ?? prior[k] ?? '').trim()]))
    // 原本没写的接话可以补齐，家长主动删掉的要一直留空，直到手动重新填入。
    const omitted = Object.keys(spoken).filter(k => !spoken[k] && (prior[k] || edit().omitted?.includes(k)))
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
      title: f.title?.trim() || prior.title,
      original: f.original ?? '',
      text: f.text.trim(),
      hint: f.hint ?? '',
      details: parsedDetails.length ? parsedDetails : prior.details,
      ...spoken, omitted,
    })
  } else if (kind === 'editmeta') {
    const b = books[+f.index]
    if (!b || !f.name.trim()) return notice('请填写书名')
    const next = { ...b, name: f.name.trim(), lang: f.lang, cover: Math.max(0, Math.min(+f.cover || 0, b.pages.length - 1)) }
    try {
      const saved = await saveShelfBook(next)
      replaceBook(b, saved)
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
      const res = await deleteShelfBook(b)
      books.splice(i, 1)
      if (res.state) {
        state = stateTools.normalizeState(res.state, books)
        savedState = structuredClone(state)
        lastEdit = null
      }
      if (book.id === b.id) {
        book = books[0]
        idx = positionOf(book)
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
      const selected = stateTools.pageId(b.pages[idx], idx)
      const kept = new Set(nextBook.pages.map((p) => p.pageId))
      const removed = b.pages.map((p) => p.pageId).filter((id) => !kept.has(id))
      if (!(await flushState())) throw Error(saveError || '笔记未保存，请重试。')
      const saved = await saveShelfBook(nextBook, removed)
      replaceBook(b, saved)
      lastEdit = null
      const nextIndex = b.pages.findIndex((p) => p.pageId === selected)
      idx = nextIndex >= 0 ? nextIndex : Math.min(idx, b.pages.length - 1)
      state.pos[b.id] = b.pages[idx].pageId
      const confirmed = await save(true)
      closeModal(true)
      render()
      if (confirmed) notice('书页改动已保存')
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
      id: 'read-' + Date.now() + '-' + Math.random().toString(36).slice(2),
      bookId: book.id,
      bookName: book.name,
      child: state.name,
      profileId: state.activeProfile,
      date: stamp,
      note: String(f.memo || '').trim().slice(0, 200),
    })
    setPage(0)
    const confirmed = await save(true)
    closeModal(true)
    readerOrigin = null
    view = 'library'
    render(true)
    if (confirmed) notice('已打卡！累计共读 ' + readCountFor(book.id) + ' 次')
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
      id: draft.id,
      name: f.name.trim(),
      lang: f.lang,
      custom: true,
      cover: 0,
      pages: draft.pages.map((p, pi) => ({ ...p, title: '第 ' + (pi + 1) + ' 页' })),
    }
    try {
      const saved = await saveShelfBook(b)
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

  const confirmed = await save(true)
  closeModal(true)
  render()
  if (confirmed) notice('已保存到书库')
}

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

document.addEventListener('click', async (e) => {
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

  if (['manage','upload'].includes(panel) && !['close','forceclose'].includes(a)) hideDiscard()
  if (a === 'speakline' && recording?.busy) return notice('结束跟读后再听示范。')
  if (a === 'speakline') recording?.player?.pause()
  if (a !== 'speak' && a !== 'speakline' && a !== 'autoread' && !(a==='train' && ['play','slow'].includes(v)) && (speakId || autoReadTimer)) stopSound()

  if (['manage', 'delbook', 'editmeta'].includes(a) &&
      (jobInfo?.book === books[i] || preview?.target === books[i] || unsaved.has(books[i]?.id))) {
    return notice('请先完成这本书的备课或保存讲稿。')
  }

  switch (a) {
    case 'answer':
      toggleAnswer(b,v)
      break
    case 'assist': {
      const [bi,only] = v.split(':')
      confirmAssist(books[+bi],only==null ? null : +only)
      break
    }
    case 'learn':
      openPractice(a,Number.isInteger(i)?i:v)
      break
    case 'practice':
    case 'favorites':
    case 'life':
      openPractice(a,i)
      break
    case 'train':
      await trainingAction(v)
      break
    case 'reviewreload':
      reviewReload()
      break
    case 'confirmreload':
      await reloadLatest()
      break
    case 'resolve':
      showConflicts()
      break
    case 'keeplocal':
    case 'keepremote':
      await resolveConflicts(a === 'keeplocal')
      break
    case 'resave':
      if (!savedState) return restoreBooks()
      if (await retryWrites()) {
        if (panel === 'failed') closeModal(true)
        render()
        notice('已保存到书库')
      }
      break
    case 'reconnect':
      popup('reconnect', '重新连接电脑书库',
        label('输入电脑端显示的 6 位配对码',
          '<input name="pin" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" autofocus required>'),
        '重新配对')
      break
    case 'showpreview':
      showPreview()
      break
    case 'work':
    case 'library':
      view = a
      render(true)
      break
    case 'book':
      openBook(books[i])
      break
    case 'restart':
    case 'readbook':
      startReading(books[i], a === 'restart')
      break
    case 'sample':
      if (modalDirty || draft?.pages.length || pendingFiles) {
        closeModal(false, books[i])
      } else {
        closeModal(true)
        openBook(books[i])
      }
      break
    case 'close':
      closeModal(false)
      break
    case 'forceclose':
      if (panel === 'settings' || panel === 'clientPage' || panel === 'edit') {
        modalDirty = false
        closeModal(false)
        break
      }
      closeModal(true)
      if (v && books[i]) openBook(books[i])
      break
    case 'keepediting':
      hideDiscard()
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
      }
      closeModal(true)
      refreshJobBadge()
      break
    case 'read':
      startReading()
      break
    case 'exit':
      exitReading()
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
      if (continuous) stopSound()
      else await readContinuously()
      break
    case 'continueat':
      go(i)
      await readContinuously()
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
      $('#sheetTab' + tab)?.focus({ preventScroll:true })
      break
    case 'profile':
      profile()
      break
    case 'pickprofile':
    case 'addprofile': {
      if (profileDraft.profiles.some(p => !p.name)) {
        $('dialog [name="name"]')?.focus()
        return notice('请先填写昵称')
      }
      if (a === 'addprofile') {
        const id = 'p-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
        profileDraft.profiles.push({ id, name: '新宝贝', age: 3, months: 0, level: 1, reply: 0 })
        profileDraft.activeProfile = id
      } else profileDraft.activeProfile = v
      profile()
      if (a === 'addprofile') $('dialog [name="name"]')?.select()
      else $('dialog [aria-pressed="true"]')?.focus({ preventScroll:true })
      break
    }
    case 'delprofile':
    case 'keepchild':
      hideDiscard()
      $('#removeChild').hidden = a === 'keepchild'
      if (a === 'delprofile') $('#removeChild').scrollIntoView({ block:'nearest' })
      break
    case 'removechild':
      if (profileDraft.profiles.length > 1) {
        profileDraft.profiles = profileDraft.profiles.filter(p => p.id !== profileDraft.activeProfile)
        profileDraft.activeProfile = profileDraft.profiles[0].id
        profile()
      }
      break
    case 'listenbook':
      closeModal(true)
      startReading()
      if (idx !== i) go(i)
      await readContinuously()
      break
    case 'bookaudio':
      await openBookAudio()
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
      if (v === 'practiceplay' || v === 'practiceplayZh') return trainingAction(v === 'practiceplay' ? 'play' : 'meaning')
      speak(v, b.dataset.text || '', b.dataset.lang || null, v.startsWith('missed') ? .65 : state.speed)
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
    case 'clientPage':
      await openClientPage()
      break
    case 'adjust':
      adjust()
      break
    case 'easy':
    case 'fun':
    case 'ask':
      adjust(a)
      break
    case 'undo':
      if (lastEdit && lastEdit.key === pageKey()) {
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
      if (nativeBridge) {
        try { await nativeCall('printSheet') } catch { notice('未能打开打印面板，请重试或导出文档。') }
      } else window.print()
      break
    }
    case 'downloadmd': {
      if (!(await flushState()) || unsaved.has(books[i]?.id)) return notice('请先保存当前修改再导出。')
      const target = books[i]
      if (!target) break
      if (target.custom) {
        const aLink = document.createElement('a')
        aLink.href = `/api/shelf/books/${encodeURIComponent(target.id)}/export?shelf=${shelfId}`
        aLink.download = `${target.name}-共读小抄.md`
        aLink.click()
      } else {
        const text = stateTools.formatBookMarkdown(target,state)
        if (nativeBridge) {
          const saved = await nativeCall('saveSheet',{ text, title:target.name }).catch(()=>false)
          closeModal(true)
          if (saved) notice('共读小抄已保存')
          break
        }
        const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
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
        if (manageDraft.cover > i) manageDraft.cover--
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
    exitReading()
    return
  }
  if (e.target.closest('[role="tab"]') && ['Home','End'].includes(e.key)) {
    e.preventDefault()
    stopSound()
    tab = e.key === 'Home' ? 0 : tabs.length - 1
    updatePanel()
    $('#sheetTab' + tab)?.focus({ preventScroll:true })
    return
  }
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || view === 'library') return
  e.preventDefault()
  stopSound()
  const dir = e.key === 'ArrowLeft' ? -1 : 1
  if (!e.shiftKey && e.target.closest('[role="tab"]')) {
    tab = (tab + dir + tabs.length) % tabs.length
    updatePanel()
    $('[data-do="tab:' + tab + '"]')?.focus()
  } else if (e.shiftKey && view === 'work') cycle(dir)
  else if (view === 'read' || variant === 'A') go(idx + dir)
  else {
    go(idx + dir)
    if (variant === 'B') $('#story' + idx)?.scrollIntoView({ block: 'nearest' })
  }
})

let touch
root.addEventListener('touchcancel', () => { touch = null }, { passive: true })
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
      if (e.cancelable) e.preventDefault()
      go(idx + (dx < 0 ? 1 : -1))
    }
  },
  { passive: false },
)

// Warm up system speech voice list asynchronously (Chrome/Safari/Edge populate voices async)
if (window.speechSynthesis) {
  window.speechSynthesis.getVoices?.()
  window.speechSynthesis.onvoiceschanged = refreshVoiceOptions
}

function closeWarning() {
  if (writingBooks || switchingShelf || deviceStyleWrite) return '正在写入书库，建议等保存完成后再退出。'
  if (unsaved.size || (savedState && saveStatus !== 'saved')) return '有修改未能写入书库，请返回工作台重试保存。'
  if (job) return '备课还在进行。退出后只保留已保存的进度。'
  if (testController) return '正在设置备课助手。退出会中断这次操作。'
  if (modalDirty || preview || draft?.pages?.length || pendingFiles) return '还有未确认的修改，退出后这些内容将丢失。'
  return ''
}

async function prepareForClose() {
  if (savedState) {
    await Promise.race([Promise.all([flushState(), deviceStyleWrite]), new Promise((resolve) => setTimeout(resolve, 5000))])
  }
  // Mac 关闭主窗口会结束本机服务。Windows 只关闭浏览器时仍可继续陪读。
  const warning = closeWarning()
  if (!provider.isLocal) return warning
  // USB 独立于局域网，其他窗口也能改变连接。退出前向本机确认一次。
  const links = await fetch('/api/lan', { signal: AbortSignal.timeout(1500) })
    .then(r => r.ok ? r.json() : null).catch(() => null)
  if (links && !links.enabled && !links.android?.enabled) return warning
  const message = links ? '手机陪读已开启。退出会断开手机和平板的连接。如需继续陪读，请返回工作台并最小化窗口。'
    : '暂时无法确认手机陪读状态。退出可能会断开手机和平板的连接。'
  return [warning, message].filter(Boolean).join('\n')
}

window.addEventListener('focus', refreshCompanion)
window.addEventListener('pagehide', flushState)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopSound()
    stopPreview()
    flushState()
  }
  else refreshCompanion()
})
window.addEventListener('beforeunload', (e) => {
  if (closeWarning()) {
    e.preventDefault()
    e.returnValue = ''
  }
})
setInterval(refreshCompanion, 3000)
restoreBooks()
