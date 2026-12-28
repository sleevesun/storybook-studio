// 工作台使用书库里当前生效的书页、讲稿和阅读进度。指图与字幕选择只在当前页面生效。
const pressed = (yes) => `aria-pressed="${!!yes}"`
const tool = (act, symbol, title, cl = '', size = 20, extra = '') =>
  btn(act, icon(symbol, size), 'icon-btn ' + cl, title, extra)
const bookMark = (b) => storyArt.bookMarks[b.id] || storyArt.sun
const pageName = (i, b = book) =>
  edit(i, b).title || edit(i, b).rewrite?.title || b.pages[i]?.title || `第 ${i + 1} 页`
const pictureName = (i = idx, b = book) => !b.pages[i]?.src && stateTools.sampleImages[b.id]?.[i]
const pagePoints = () => storyArt.targets[pictureName()] || []
const modeName = (key) => (key === 'A' && !provider.isLocal ? '跨页讲稿' : modes[key])
const canUseSampleLevels = (p) =>
  !p.generated && !edit().rewrite && edit().text == null && Array.isArray(book.pages[idx].text)
const levelNames = ['启蒙', '基础', '进阶']
const mainLinks = () => [
  ['library', '绘本馆', 'LibraryBig'],
  ['work', provider.isLocal ? '备课台' : '讲稿', 'BookOpen'],
  ['favorites', '常用表达', 'Heart'],
  ['history', '共读记录', 'Calendar'],
]

function pageImage(b, i, cl = '', eager = false) {
  const p = b.pages[i]
  const src = p?.src || (pictureName(i, b) ? `images/${pictureName(i, b)}.jpg` : '')
  if (!src) return '<span class="empty-art">暂无图片</span>'
  const turn = Number(p.turn) || 0
  const flip = Math.abs(turn % 180) === 90
  return `<img class="${cl}${flip ? ' quarter-turn' : ''}" src="${esc(src)}" alt="${esc(pageName(i, b))}" draggable="false"
    ${turn ? `style="rotate:${turn}deg"` : ''} ${eager ? 'fetchpriority="high"' : 'loading="lazy"'}>`
}

function renderHeader() {
  const nav = mainLinks()
    .map(([id, name, key]) =>
      btn(
        id,
        icon(key, 19) + `<span>${name}${id === view ? storyArt.pencilMark : ''}</span>`,
        'nav-link',
        '',
        id === view ? 'aria-current="page"' : ''
      )
    )
    .join('')
  return `<header class="mast"><div class="wrap mast-inner">
    ${btn('library', logo + '<span>绘本搭子</span>', 'logo', '绘本搭子 · 回到绘本馆')}
    <nav aria-label="主导航">${nav}</nav>
    <div class="utilities">
      <span id="jobSlot">${jobBadge()}</span>
      ${provider.isLocal ? '<span id="versionSlot">' + updateBadge() + '</span>' : ''}
      ${serviceButton()}
      ${provider.isLocal ? tool('lan', 'QrCode', '手机和平板陪读', 'lanBtn') : ''}
      ${tool('settings', 'Settings', '设置', 'settings')}
      <span class="division"></span>
      ${btn('profile', `<span class="avatar" aria-hidden="true"><img src="images/sock0.jpg" alt=""></span><span class="profile-name">${esc(state.name)}</span>${icon('ChevronDown', 15)}`, 'profile', '家庭档案 · ' + state.name + ' · ' + age())}
      ${tool('menu', 'Menu', '打开导航', 'mobile-menu', 24, 'aria-haspopup="dialog"')}
    </div>
  </div></header>`
}

const readButton = () =>
  btn(
    'read',
    icon('Play', 17) + `<span>${variant === 'C' ? `从第 ${idx + 1} 页陪读` : '开始陪读'}</span>`,
    'primary play'
  )
const moreTools = () =>
  tool(
    'tools',
    'Ellipsis',
    provider.isLocal ? '更多备课操作' : '更多操作',
    'more-tools',
    23,
    'aria-haspopup="dialog"'
  )
function titlebar() {
  const sample = !book.custom && state.pos[book.id] == null
  return `<div class="work-title">
    <div class="book-identity">
      ${tool('library', 'Back', '返回绘本馆', 'return', 23)}
      <div class="title-art"><h1 title="${esc(book.name)}">${esc(book.name)}</h1>${bookMark(book)}</div>
      ${btn(
        'layouts',
        icon({ A: 'Panel', B: 'GalleryVerticalEnd', C: 'LayoutGrid' }[variant], 17) +
          `<span>${modeName(variant)}</span>` +
          icon('ChevronDown', 14),
        'layout',
        '切换布局 · ' + modeName(variant),
        'aria-haspopup="dialog"'
      )}
      ${sample ? '<span class="sampleLabel">示例绘本</span>' : ''}
    </div>
    <div class="book-actions">
      ${provider.isLocal ? btn('plan:' + books.indexOf(book), icon('Sparkles', 17) + (hasProgress(book) && !unsaved.has(book.id) ? '续跑备课' : '整本备课'), 'link-btn prepareBtn') : ''}
      ${btn('outline', icon('BookOpenText', 19) + '<span>全书导读</span>', 'link-btn')}
      ${btn('practice', icon('Headphones', 19) + '<span>家长预习</span>', 'link-btn')}
      ${moreTools()}${readButton()}
    </div>
  </div>`
}

const menuItem = (act, label, symbol, active = false) =>
  btn(
    act,
    icon(symbol, 19) + `<span>${esc(label)}</span>` + (active ? icon('Check', 18) : ''),
    'menu-item',
    '',
    active ? 'aria-current="true"' : ''
  )
const menuGroup = (html) => `<div class="menu-group">${html}</div>`

function navMenu() {
  popup(
    'menu',
    '绘本搭子',
    menuGroup(
      mainLinks()
        .map(([act, name, key]) => menuItem(act, name, key, act === view))
        .join('') + (view === 'work' ? menuItem('tools', '本书工具', 'Ellipsis') : '')
    ) +
      menuGroup(
        (provider.isLocal ? menuItem('lan', '手机和平板陪读', 'QrCode') : '') +
          menuItem('settings', '设置', 'Settings') +
          menuItem('profile', '家庭档案', 'Heart')
      ) +
      `<div class="menu-status">${serviceButton()}${jobBadge()}</div>`
  )
}

function workMenu() {
  const i = books.indexOf(book)
  popup(
    'tools',
    book.name,
    menuGroup(
      menuItem('outline', '全书导读', 'BookOpenText') +
        menuItem('practice', '家长预习', 'Headphones') +
        menuItem('pages', '书页总览', 'Images') +
        menuItem('export:' + i, provider.isLocal ? '导出或打印讲稿' : '导出讲稿', 'Printer')
    ) +
      (provider.isLocal
        ? menuGroup(
            menuItem(
              'plan:' + i,
              hasProgress(book) && !unsaved.has(book.id) ? '续跑备课' : '整本备课',
              'Sparkles'
            ) +
              menuItem('bookaudio', '生成整本音频', 'FileAudio') +
              (book.custom ? menuItem('manage:' + i, '管理书页', 'Layers') : '') +
              menuItem('settings:model', '备课助手', 'Settings')
          )
        : '') +
      `<div class="menu-status"><span class="saved">${icon(savedLabel() === '已保存' ? 'CircleCheck' : 'Info', 15)}${savedLabel()}</span></div>`
  )
}

function layoutPicker() {
  popup(
    'layouts',
    '切换布局',
    menuGroup(
      menuItem('layout:A', modeName('A'), 'Panel', variant === 'A') +
        menuItem('read', '星夜陪读', 'MoonStar') +
        menuItem('layout:C', modes.C, 'LayoutGrid', variant === 'C') +
        menuItem('layout:B', modes.B, 'GalleryVerticalEnd', variant === 'B')
    )
  )
}

function pageChooser(cl) {
  const label = `${idx + 1} / ${book.pages.length}`
  return btn('pages', label + icon('ChevronDown', 14), cl, label + '，选择书页', 'aria-haspopup="dialog"')
}
function pageOverview() {
  popup(
    'pages',
    '书页总览',
    `<div class="page-overview">${book.pages
      .map((p, i) =>
        btn(
          'page:' + i,
          `<div class="overview-image">${pageImage(book, i)}</div><span>${i + 1} · ${esc(pageName(i))}</span>`,
          'overview-page',
          `${i + 1} · ${pageName(i)}，切换到第 ${i + 1} 页`,
          i === idx ? 'aria-current="page"' : ''
        )
      )
      .join('')}</div>`,
    null,
    true
  )
  const active = $('.overview-page[aria-current]')
  active?.scrollIntoView({ block: 'nearest' })
  active?.focus({ preventScroll: true })
}

function manageShelfBook(i) {
  const b = books[i]
  popup(
    'shelfActions',
    b.name,
    menuGroup(
      (positionOf(b) > 0 ? menuItem('restart:' + i, '从头读', 'Rotate') : '') +
        menuItem('export:' + i, provider.isLocal ? '导出或打印讲稿' : '导出讲稿', 'Printer') +
        (provider.isLocal && b.custom
          ? menuItem('editmeta:' + i, '编辑书名、语言和封面', 'SquarePen') +
            menuItem('manage:' + i, '管理书页', 'Layers') +
            menuItem('delbook:' + i, '删除这本绘本', 'Trash2')
          : '')
    )
  )
}

let libraryFilter = 'all'
function library() {
  const series = { mia: '米娅和小狗', forest: '小熊和小兔' }
  const mine = books.filter(b => b.custom)
  const samples = books.filter(b => !b.custom)
  const filters = [['all', '全部'], ...(mine.length ? [['mine','我导入的']] : []), ...Object.entries(series)]
  if (!filters.some(([id]) => id === libraryFilter)) libraryFilter = 'all'
  const visible = libraryFilter === 'all' ? [...mine, ...samples] : libraryFilter === 'mine' ? mine :
    samples.filter(b => b.series === libraryFilter)
  return `<section class="library"><div class="shelf-title"><h1>我的绘本馆</h1>
    ${provider.isLocal ? primary('upload', '添加绘本', 'Plus') : ''}</div>
    <div class="shelf-filters" role="group" aria-label="筛选绘本">${filters.map(([id, label]) =>
      btn('series:' + id, label, '', '', pressed(libraryFilter === id))).join('')}</div>
    <div class="shelves">${visible
      .map((b, order) => {
        const i = books.indexOf(b)
        const count = readCountFor(b.id)
        const resume = positionOf(b) > 0
        const status = unsaved.has(b.id)
          ? '讲稿未保存'
          : hasProgress(b)
            ? `备课待续，已存 ${b.prepResume.pages?.length || 0} 页`
            : state.pos[b.id] != null
              ? `上次读到第 ${positionOf(b) + 1} 页`
              : b.custom
                ? '已导入'
                : '示例绘本 · 第 ' + (samples.filter(x => x.series === b.series).indexOf(b) + 1) + ' 集'
        const cover = Math.max(0, Math.min(Number(b.cover) || 0, b.pages.length - 1))
        return `<article class="shelf">
        <label class="cover" for="prepare-${i}" title="打开《${esc(b.name)}》">${pageImage(b, cover, '', order < 3)}<span class="shelf-arrow">${icon('ArrowUpRight', 21)}</span></label>
        <div class="book-desc"><div class="row-between"><h2><label class="book-name" for="prepare-${i}">${esc(b.name)}</label></h2>${bookMark(b)}</div>
          <p>${esc(b.lang)}绘本 · ${b.pages.length} 页 · ${status}${count ? ' · 共读 ' + count + ' 次' : ''}</p>
          <div class="shelf-actions">
            ${btn('book:' + i, icon('BookOpen', 18) + (provider.isLocal ? '打开备课' : '查看讲稿'), 'secondary', '', `id="prepare-${i}"`)}
            ${btn('readbook:' + i, icon('Play', 14) + (resume ? '继续陪读' : '开始陪读'), 'primary')}
            ${tool('shelfActions:' + i, 'Ellipsis', `更多操作 · ${b.name}`, '', 21, 'aria-haspopup="dialog"')}
          </div>
        </div>
      </article>`
      })
      .join(
        ''
      )}${provider.isLocal ? btn('upload', icon('ImagePlus', 32) + '<span>添加图片或 PDF</span>', 'new-book') : ''}</div>
  </section>`
}

let pointed = -1,
  showPins = false
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
function artLabels(index = pointed) {
  const point = pagePoints()[index]
  if (!point) return ''
  const [en, cn, x, y, w, h] = point
  return `<div class="spot" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%">${storyArt.ring}</div>
    <div class="word-tag" style="left:${Math.min(77, Math.max(23, x))}%;top:${y < 54 ? Math.min(81, y + h / 2 + 8) : Math.max(16, y - h / 2 - 7)}%"><strong lang="en">${esc(en)}</strong>${esc(cn)}</div>`
}
function pins() {
  // 一些画面中有重叠的物件，数字放在不相互遮挡的位置，指图圈仍按原区域绘制。
  const positions = {
    train1: [[50, 70], [27, 23], [82, 62], [66, 80]],
    train2: [[28, 46], [29, 65], [57, 26]],
    train3: [[41, 57], [21, 51], [83, 68], [65, 86]],
    train5: [[20, 66], [9, 43], [26, 47], [50, 74], [74, 65]],
    train6: [[76, 63], [52, 80], [36, 25], [67, 79], [78, 13]],
    leaf1: [[71, 39], [30, 79], [49, 69], [33, 28]],
    leaf2: [[23, 63], [85, 51], [44, 41]],
    leaf4: [[78, 58], [81, 28], [18, 24], [35, 30], [67, 42]],
    bear1: [
      [87, 65],
      [80, 46],
      [57, 76],
    ],
    sock0: [
      [82, 36],
      [27, 18],
      [58, 25],
    ],
    sock2: [
      [54, 60],
      [86, 47],
      [73, 71],
      [67, 37],
      [33, 78],
    ],
    hero: [
      [82, 43],
      [86, 86],
      [70, 80],
      [49, 54],
    ],
    sock4: [[74, 48], [65, 79], [85, 70], null],
    sock5: [
      [37, 74],
      [64, 46],
      [38, 24],
      [60, 83],
    ],
  }[pictureName()]
  return pagePoints()
    .map(([en, cn, cx, cy], i) => {
      if (positions?.[i] === null) return ''
      const [x, y] = positions?.[i] || [cx, cy]
      return btn(
        'point:' + i,
        `<span>${i + 1}</span>`,
        'pin',
        `第 ${i + 1} 个，指认 ${en}，${cn}`,
        `data-anchor="${x},${y}" style="left:${x}%;top:${y}%"`
      )
    })
    .join('')
}

function illustration(where) {
  return `<div class="artframe ${where} ${book.custom ? 'user-page' : ''} ${pictureName() === 'hero' ? 'bottom-target' : ''}" data-swipe>
    ${btn('zoom', `<span class="painting">${pageImage(book, idx, '', true)}</span>`, 'open-image', '放大书页，' + pageName(idx))}
    <div class="annotation" aria-hidden="true">${artLabels()}</div>
    ${where === 'page-art' ? `<div class="place"><b>${idx + 1}</b><span>/</span>${book.pages.length}</div>` : ''}
    <div class="pic-tools">
      ${pagePoints().length ? tool('pins', 'Focus', '看图认词', 'over-pic', 19, pressed(showPins)) : ''}
      ${tool('zoom', 'Maximize2', '查看大图', 'over-pic', 19)}
    </div>
    <div class="pins">${showPins ? pins() : ''}</div>
  </div>`
}

function showTarget(n, commit = false) {
  const box = $('.annotation')
  if (commit) pointed = n
  if (!box) return
  if (box.dataset.which !== String(n)) {
    box.innerHTML = artLabels(n)
    box.dataset.which = String(n)
  }
  if (commit)
    document
      .querySelectorAll('.word')
      .forEach((el) => el.setAttribute('aria-pressed', String(+el.dataset.do.split(':')[1] === n)))
}
// 只挪动编号，不改变单词对应的指图范围。小屏幕还要给页码和工具按钮留位置。
function placePins() {
  const area = $('.artframe .pins')
  if (!area?.offsetWidth || !showPins) return
  const { offsetWidth: width, offsetHeight: height } = area
  const avoid = Array.from(area.parentElement.querySelectorAll('.place,.pic-tools'), el =>
    [el.offsetLeft, el.offsetTop, el.offsetLeft + el.offsetWidth, el.offsetTop + el.offsetHeight])
  const placed = []
  for (const pin of area.children) {
    const [px, py] = pin.dataset.anchor.split(',').map(Number)
    const x = px * width / 100, y = py * height / 100
    let best = null
    // 由近及远，优先放在原图物件上。
    for (let d = 0; d < 100 && !best; d += 6) {
      for (let a = 0; a < 16; a++) {
        const left = x + Math.cos(a * Math.PI / 8) * d
        const top = y + Math.sin(a * Math.PI / 8) * d
        if (left < 21 || left > width - 21 || top < 21 || top > height - 21) continue
        if (avoid.some(([l,t,r,b]) => left > l-22 && left < r+22 && top > t-22 && top < b+22)) continue
        if (placed.some(([u,v]) => Math.hypot(left-u,top-v) < 44)) continue
        best = [left, top]
        break
      }
    }
    const hit = best || [x,y]
    placed.push(hit)
    pin.style.left = hit[0] + 'px'
    pin.style.top = hit[1] + 'px'
  }
}

function setPins(visible) {
  showPins = visible
  showTarget(-1, true)
  const overlay = $('.pins')
  if (overlay) overlay.innerHTML = visible ? pins() : ''
  if (visible) placePins()
  $('[data-do="pins"]')?.setAttribute('aria-pressed', String(visible))
}
function pointWord(n) {
  const target = pagePoints()[n]
  if (!target) return
  if (showPins) {
    const fromPin = document.activeElement?.classList.contains('pin')
    setPins(false)
    if (fromPin) $('[data-do="pins"]')?.focus({ preventScroll: true })
  }
  if (pointed === n) {
    showTarget(-1, true)
    return
  }
  showTarget(n, true)
  const frame = $('.artframe')
  if (frame && frame.getBoundingClientRect().bottom < window.innerHeight * 0.2)
    frame.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'instant' : 'smooth' })
  speak('word' + n, target[0], 'en-US')
}

function markedWords(text) {
  const choices = pagePoints()
  if (!choices.length) return english(text)
  const pattern = new RegExp('\\b(' + choices.map((x) => escapeRegExp(x[0])).join('|') + ')\\b([,.;:?!…’]*)', 'gi')
  let cursor = 0,
    result = ''
  for (const hit of text.matchAll(pattern)) {
    const [, word, trailing] = hit
    const n = choices.findIndex((x) => x[0].toLowerCase() === word.toLowerCase())
    const button = btn('word:' + n, esc(word), 'word', `${word}，在图中找${choices[n][1]}`, pressed(pointed === n))
    result += esc(text.slice(cursor, hit.index)) + `<span class="word-unit">${button}${esc(trailing)}</span>`
    cursor = hit.index + hit[0].length
  }
  return result + esc(text.slice(cursor))
}

function step(d) {
  const back = d < 0
  return tool(
    back ? 'prev' : 'next',
    back ? 'ChevronLeft' : 'ChevronRight',
    back ? '上一页' : '下一页',
    'step',
    22,
    book.pages[idx + d] ? '' : 'disabled'
  )
}
function stage() {
  const thumbs = book.pages
    .map((p, i) =>
      btn(
        'page:' + i,
        pageImage(book, i) + `<span>${i + 1}</span>`,
        'thumb',
        `第 ${i + 1} 页 · ${pageName(i)}`,
        i === idx ? 'aria-current="page"' : ''
      )
    )
    .join('')
  return `<section class="stage" aria-label="绘本原图">${illustration('page-art')}<div class="strip">
    ${step(-1)}<div class="thumb-list" role="group" aria-label="书页缩略图">${thumbs}</div>${step(1)}
  </div></section>`
}

function VariantA() {
  return `<div class="spread">${stage()}${panelUI()}</div>
    <div class="phone-bottom">${step(-1)}${pageChooser('phone-page')}${step(1)}<div class="flex"></div>${moreTools()}${readButton()}</div>`
}

function panelUI() {
  const tabIcons = ['BookOpen', 'Eye', 'Chat', 'PenLine']
  const headings = tabs
    .map((label, i) =>
      btn(
        'tab:' + i,
        `${icon(tabIcons[i], 18)}<span>${label}${i === 3 && edit().note ? '<i class="note-dot"></i>' : ''}</span>${i === tab ? storyArt.pencilMark : ''}`,
        'sheet-tab',
        '',
        `role="tab" id="sheetTab${i}" aria-controls="current" aria-selected="${tab === i}" tabindex="${tab === i ? 0 : -1}"`
      )
    )
    .join('')
  return `<section class="panel" aria-label="讲稿和提示">
    <div class="script-tabs" role="tablist" aria-label="本页内容切换">${headings}</div>
    <div class="panel-body" id="current" role="tabpanel" aria-labelledby="sheetTab${tab}">${content(page())}</div>
    ${tab === 0 ? toolbox() : ''}
  </section>`
}

function favoriteText(text, saved) {
  return `${saved ? '取消收藏' : '收藏'}，${text}`
}
function isFavorite(text) {
  const id = stateTools.pageId(book.pages[idx], idx)
  return state.favorites.some((c) => c.bookId === book.id && c.pageId === id && c.text === text)
}
function syncFavoriteButtons() {
  document.querySelectorAll('.pair .collect').forEach((b) => {
    const text = b.dataset.text
    const selected = isFavorite(text)
    b.setAttribute('aria-pressed', String(selected))
    b.title = favoriteText(text, selected)
    b.setAttribute('aria-label', b.title)
  })
}
function collectLine(n) {
  const id = stateTools.pageId(book.pages[idx], idx)
  const card = practiceCards(book).find((c) => c.pageId === id && c.slot === n)
  if (card) toggleFavoriteCard(card)
}
function voiceAttrs(key, text, lang) {
  return `lang="${lang}" data-text="${esc(text)}" data-lang="${lang}" ${pressed(speakId === key)}`
}
function scriptPair(text, i, zh) {
  const lang = detectTextLang(text)
  const key = 'wline' + i
  const favorite = isFavorite(text)
  return `<div class="pair">
    ${tool('speakline:' + key, speakId === key ? 'Stop' : 'Volume2', `朗读${lang === 'zh-CN' ? '中文' : '英文'}，${text}`, 'line-speaker', 18, voiceAttrs(key, text, lang))}
    <div class="sentence">
      <span class="en" lang="${lang}" data-play="${key}">${markedWords(text)}</span>
      ${showTranslations() && stateTools.translationFor(text, zh) ? btn('speakline:zh' + i, esc(zh), 'zh', '朗读中文，' + zh, voiceAttrs('zh' + i, zh, 'zh-CN')) : ''}
    </div>
    ${
      stateTools.hasEnglish(text)
        ? `<div class="line-actions">
      ${tool('collect:' + i, 'Heart', favoriteText(text, favorite), 'collect', 18, pressed(favorite) + ` data-text="${esc(text)}"`)}
      ${tool('learn:' + i, 'Mic', '练习，' + text, 'line-learn', 15)}
    </div>`
        : ''
    }
  </div>`
}

function switchZh() {
  return btn(
    'translation',
    '译文<span class="toggle"></span>',
    'switch',
    '显示或隐藏译文',
    pressed(showTranslations())
  )
}
function scriptTools(p) {
  const label = canUseSampleLevels(p)
    ? (levelNames[p.lvl] || '基础') + '讲法'
    : helpChoices(p).find(([k]) => k === currentHelp())?.[1]
  const lines = stateTools.scriptLines(p.line)
  const hasZh = p.coach?.lines?.some((row, i) => stateTools.translationFor(lines[i], row?.zh))
  return `<div class="script-tools">
    <div class="script-switches">
      ${btn('scriptOptions', esc(label) + icon('ChevronDown', 14), 'text-choice', '讲法和显示方式 · ' + label, 'aria-haspopup="dialog"')}
      ${hasZh && currentHelp() !== 'cue' ? switchZh() : ''}
    </div>
    <div class="edit-tools">
      ${playBtn('all', '试听', 'sound link-btn')}
      ${tool('edit', 'PenLine', '编辑本页讲稿、细节与互动', 'edit', 18)}
    </div>
  </div>`
}
function howTo(p) {
  const how = p.coach?.how || p.hint
  if (!how) return ''
  return `<aside class="tip"><div class="tip-icon">${icon('Lightbulb', 21)}</div>
    <div><h3>这样讲${unitButton(p.coach?.how ? 'how' : 'hint', how, '听中文讲法')}</h3><p>${esc(how)}</p></div>
    ${storyArt.rabbit}</aside>`
}
function optionChips(act, choices, selected) {
  return `<div class="choices">${choices.map(([key, text]) => btn(`${act}:${key}`, esc(text), 'chip', '', pressed(key === selected))).join('')}</div>`
}
function displayOptions() {
  const p = page()
  popup(
    'scriptOptions',
    '讲法和显示方式',
    (canUseSampleLevels(p)
      ? `<h3>本页讲法</h3>${optionChips(
          'level',
          levelNames.map((name, i) => [i, name]),
          p.lvl
        )}`
      : '') + `<h3>讲稿显示</h3>${optionChips('help', helpChoices(p), currentHelp())}`
  )
}

// 读到哪里和翻看到了哪张分镜分开处理。只有点选目录或开始陪读才记录起点。
function VariantC() {
  const number = (i) => String(i + 1).padStart(2, '0')
  const index = book.pages
    .map(
      (p, i) =>
        `<li>${btn(
          'locate:' + i,
          `<b>${number(i)}</b><span>${esc(pageName(i))}</span>`,
          'index-row',
          `${number(i)} ${pageName(i)}，设为陪读起点`,
          pressed(i === idx) + (i === idx ? ' aria-current="step"' : '')
        )}</li>`
    )
    .join('')
  const scenes = book.pages
    .map((_, i) => {
      const p = page(i)
      const hint = p.coach?.how || p.hint || p.note || ''
      const line = p.bridge || stateTools.scriptLines(p.line || p.original || '')[0]
      const title = pageName(i)
      return `<article class="scene${i === idx ? ' current start-page' : ''}" id="scene-${i}">
      ${btn(
        'open:' + i,
        `${pageImage(book, i, '', i < 2)}<span class="number">${number(i)}</span><span class="arrow-open">${icon('ArrowUpRight', 20)}</span>`,
        'scene-image',
        `${number(i)} · ${title}，打开第 ${i + 1} 页`,
        `id="prepare-page-${i}"`
      )}
      <div class="scene-title"><h2><label class="scene-name" for="prepare-page-${i}">${esc(title)}</label></h2>
        ${tool('readAt:' + i, 'Play', `从第 ${i + 1} 页陪读`, 'scene-start', 15)}</div>
      ${hint ? `<p class="director">${esc(hint)}</p>` : ''}
      <div class="scene-tools">${
        line
          ? btn(
              'speakline:tease' + i,
              icon('Volume2', 17) + `<span lang="${detectTextLang(line)}">${esc(line)}</span>`,
              'tease',
              `试听第 ${i + 1} 页的${p.bridge ? '翻页提示' : '第一句'}，${line}`,
              voiceAttrs('tease' + i, line, detectTextLang(line))
            )
          : ''
      }
        ${tool('edit:' + i, 'PenLine', '编辑第 ' + (i + 1) + ' 页讲稿', 'scene-edit', 17)}
      </div>
    </article>`
    })
    .join('')
  return `<div class="board">
    <aside class="index" aria-label="故事线">
      <div class="bound"><h2>故事线</h2><span>${book.pages.length} 页</span></div>
      <ol>${index}</ol>
      ${btn('pages', icon('Images', 17) + '书页总览', 'guide-index')}${readButton()}
    </aside>
    <div class="story-cards">${scenes}</div>
  </div>`
}

function positionRail(row) {
  if (!row) return
  const item = row.parentNode,
    rail = item.parentNode
  if (
    rail.scrollWidth > rail.clientWidth &&
    (item.offsetLeft < rail.scrollLeft || item.offsetLeft + item.offsetWidth > rail.scrollLeft + rail.clientWidth)
  )
    rail.scrollLeft = item.offsetLeft + (item.offsetWidth - rail.clientWidth) / 2
  if (
    rail.scrollHeight > rail.clientHeight &&
    (item.offsetTop < rail.scrollTop || item.offsetTop + item.offsetHeight > rail.scrollTop + rail.clientHeight)
  )
    rail.scrollTop = item.offsetTop + (item.offsetHeight - rail.clientHeight) / 2
}
function markScene(i) {
  const row = $(`.index-row[data-do="locate:${i}"]`)
  if (!row || row.hasAttribute('aria-current')) return
  $('.index-row[aria-current]')?.removeAttribute('aria-current')
  $('.scene.current')?.classList.remove('current')
  row.setAttribute('aria-current', 'step')
  $('#scene-' + i).classList.add('current')
  positionRail(row)
}
function locateScene(i, animated = false) {
  const el = $('#scene-' + i)
  if (!el) return
  const rect = el.getBoundingClientRect()
  const top = $('.work-title').offsetHeight + (window.innerWidth <= 760 ? $('.index').offsetHeight + 9 : 14)
  if (rect.top < top || rect.bottom > window.innerHeight) {
    window.scrollTo({
      top: window.scrollY + rect.top - top,
      behavior: animated && !reducedMotion() ? 'smooth' : 'instant',
    })
  }
  markScene(i)
  positionRail($('.index-row[aria-current]'))
}
function chooseScene(i) {
  if (!book.pages[i]) return
  setPage(i)
  $('.scene.start-page')?.classList.remove('start-page')
  $('#scene-' + i)?.classList.add('start-page')
  $('.index-row[aria-pressed=true]')?.setAttribute('aria-pressed', 'false')
  $(`.index-row[data-do="locate:${i}"]`)?.setAttribute('aria-pressed', 'true')
  document.querySelectorAll('.play[data-do="read"] span').forEach((el) => {
    el.textContent = `从第 ${i + 1} 页陪读`
  })
  locateScene(i, true)
}
let sceneFrame
function requestScenes() {
  if (view !== 'work' || variant !== 'C' || sceneFrame || modal.open) return
  sceneFrame = window.requestAnimationFrame(() => {
    sceneFrame = 0
    const edge = $(window.innerWidth <= 760 ? '.index' : '.work-title')
    if (!edge || variant !== 'C' || view !== 'work') return
    const top = edge.getBoundingClientRect().bottom
    let best = 0,
      visible = -1
    document.querySelectorAll('.scene-image').forEach((el, i) => {
      const r = el.getBoundingClientRect()
      const h = Math.min(window.innerHeight, r.bottom) - Math.max(top, r.top)
      if (h > best + 0.5 || (h > 0 && i === idx && h >= best - 0.5)) {
        best = h
        visible = i
      }
    })
    if (visible >= 0) markScene(visible)
  })
}
function alignPage() {
  if (view !== 'work') return
  if (variant === 'C') return locateScene(idx)
  if (variant === 'B') return $('#story' + idx)?.scrollIntoView({ block: 'nearest' })
  const thumb = $('.thumb[aria-current]'),
    rail = $('.thumb-list')
  if (thumb && rail) {
    if (rail.scrollWidth > rail.clientWidth)
      rail.scrollLeft = thumb.offsetLeft + (thumb.offsetWidth - rail.clientWidth) / 2
    if (rail.scrollHeight > rail.clientHeight)
      rail.scrollTop = thumb.offsetTop + (thumb.offsetHeight - rail.clientHeight) / 2
  }
}

// 星夜陪读直接使用音频缓存的逐句单元，翻页句也能独立重听。
let lyric = 0,
  readDisplay = 'single',
  revealCue = false,
  pageEnded = false
function resetCaption() {
  lyric = 0
  revealCue = pageEnded = false
}
function captionRows() {
  const p = page()
  return hasScript(p)
    ? narrationPage(idx, book).map((row, i) => {
        const zh = row.role === 'bridge' ? p.coach?.bridgeZh : p.coach?.lines?.[i]?.zh
        return {
          ...row,
          key: row.role === 'bridge' ? 'bridge' : 'r' + row.role,
          zh: showTranslations() && stateTools.translationFor(row.text, zh) ? zh : '',
        }
      })
    : []
}
function captions(rows) {
  if (!rows.length) return `<div class="captions" data-swipe>${emptyReadingPage()}</div>`
  const current = rows[lyric]
  const cue = readDisplay === 'cue' ? page().coach?.cue || pageName(idx) : ''
  if (readDisplay === 'all')
    return `<div class="captions all-lines" data-swipe>${rows
      .map(({ text, lang, key, zh }, i) =>
        btn(
          'speakline:' + key,
          `<span class="en" lang="${lang}">${esc(text)}</span>${zh ? `<span class="cn-caption">${esc(zh)}</span>` : ''}`,
          'all-line',
          '朗读，' + text + (zh ? ' ' + zh : ''),
          `${voiceAttrs(key, text, lang)} data-lyric="${i}" ${i === lyric ? 'aria-current="step"' : ''}`
        )
      )
      .join('')}</div>`
  const dotRow = rows
    .map(({ text }, i) =>
      btn(
        'chooseLine:' + i,
        '<i></i>',
        'lyric-dot',
        `第 ${i + 1} 句，共 ${rows.length} 句，${text}`,
        i === lyric ? 'aria-current="step"' : ''
      )
    )
    .join('')
  const line = cue
    ? `<div class="cue-key">${esc(cue)}</div>` +
      btn('reveal', revealCue ? esc(current.text) : '看讲稿', 'cn-caption', '显示或隐藏当前句', pressed(revealCue))
    : `<div class="en" lang="${current.lang}">${markedWords(current.text)}</div>` +
      (current.zh
        ? btn(
            'speakline:zh' + lyric,
            esc(current.zh),
            'cn-caption',
            '朗读中文，' + current.zh,
            voiceAttrs('zh' + lyric, current.zh, 'zh-CN')
          )
        : '')
  return `<div class="captions" data-swipe><div class="line-window">
    <div class="line-switch">
      ${tool('lyric:-1', 'ChevronLeft', '上一句', 'lyric-step', 21, !idx && !lyric ? 'disabled' : '')}
      <div class="caption-words" aria-live="polite" aria-atomic="true">${line}</div>
      ${tool('lyric:1', 'ChevronRight', '下一句', 'lyric-step', 21, idx === book.pages.length - 1 && lyric === rows.length - 1 ? 'disabled' : '')}
    </div>
    <div class="dots" role="group" aria-label="本页句子">${dotRow}</div>
  </div></div>`
}
function focusAction(act) {
  if (!act) return
  const el = [...document.querySelectorAll('[data-do]')].find(
    (b) => b.dataset.do === act && !b.disabled && b.getClientRects().length
  )
  el?.focus({ preventScroll: true })
}
function scrollCaption() {
  const active = $('.all-lines [aria-current]') || $('.dots [aria-current]')
  if (!active) return
  const box = active.parentNode
  if (box.scrollWidth > box.clientWidth)
    box.scrollLeft = active.offsetLeft + (active.offsetWidth - box.clientWidth) / 2
  if (box.scrollHeight > box.clientHeight)
    box.scrollTop = active.offsetTop + (active.offsetHeight - box.clientHeight) / 2
}
function updateCaption(focus = '') {
  const el = $('.captions')
  if (!el) return
  const rows = captionRows()
  if (readDisplay === 'all') {
    $('.all-lines [aria-current]')?.removeAttribute('aria-current')
    $(`.all-line[data-lyric="${lyric}"]`)?.setAttribute('aria-current', 'step')
  } else {
    el.outerHTML = captions(rows)
  }
  scrollCaption()
  focusAction(focus)
}
function syncCaption(role) {
  if (view !== 'read' || !role) return
  const n = role === 'bridge' ? captionRows().length - 1 : Number(role.slice(4))
  if (Number.isInteger(n) && n >= 0 && n !== lyric) {
    lyric = n
    revealCue = false
    setPins(false)
    updateCaption()
  }
}
function chooseLine(n, focus = '') {
  const rows = captionRows()
  stopSound()
  if (n < 0 || n >= rows.length) {
    const target = idx + (n < 0 ? -1 : 1)
    if (!book.pages[target]) return
    setPage(target)
    if (n < 0) lyric = Math.max(0, captionRows().length - 1)
    render(true)
    focusAction(focus)
    return
  }
  lyric = n
  revealCue = pageEnded = false
  setPins(false)
  updateCaption(focus)
}
function playFromCaption(auto = false) {
  if (pageEnded) chooseLine(0)
  return speak('all', null, null, state.speed, { continuous: auto, start: lyric })
}
function replayCaption() {
  const row = captionRows()[lyric]
  if (row) return speak('replay', row.text, row.lang, state.speed, { unit: row.unit })
}
// 手机与电脑可以各用一种布局。切换时只改变画面与控件，不重建播放器。
let readLayout = 'side', chromeTimer, companionLayout
const pictureView = () => view === 'read' && readLayout === 'picture'

function initialReadLayout() {
  if (provider.isLocal) return state.readerLayout === 'picture' ? 'picture' : 'side'
  try { companionLayout ??= localStorage.getItem('studio.device.readerLayout') } catch {}
  return companionLayout === 'picture' ? 'picture' : 'side'
}

function pictureControls(show) {
  clearTimeout(chromeTimer)
  const data = document.documentElement.dataset
  if (!pictureView()) {
    delete data.controls
    return
  }
  data.controls = show ? 'shown' : 'hidden'
  const picture = $('.night-art .open-image')
  picture?.setAttribute('aria-label', show ? '隐藏陪读工具' : '显示陪读工具')
  if (show) {
    chromeTimer = setTimeout(() => {
      if (!pictureView() || modal.open || $('.night-head :focus-visible, .player :focus-visible')) return
      pictureControls(false)
    }, 2600)
  }
}

function sizeNightPage(img) {
  if (!img?.naturalWidth || !img.naturalHeight) return
  const frame = img.closest('.night-art')
  if (!frame) return
  const aspect = img.naturalWidth / img.naturalHeight
  frame.style.setProperty('--page-ratio',img.classList.contains('quarter-turn') ? 1/aspect : aspect)
}

function syncReadLayout(changed = false) {
  const data = document.documentElement.dataset
  if (view !== 'read') {
    delete data.reading
    return pictureControls(false)
  }
  const pure = pictureView()
  const keepHidden = !changed && pure && data.controls === 'hidden'
  data.reading = readLayout
  const pageButton = $('.night-art .open-image')
  if (pageButton) {
    pageButton.dataset.do = pure ? 'toggleChrome' : 'zoom'
    pageButton.title = pure ? '' : '放大书页，' + pageName(idx)
    pageButton.setAttribute('aria-label',pageButton.title)
    sizeNightPage(pageButton.querySelector('.painting img'))
  }
  const action = $('.view-switch')
  if (action) {
    const name = pure ? '显示讲稿' : '纯画面'
    action.innerHTML = icon(pure?'Panel':'Expand',18) + `<span>${name}</span>`
    action.title = pure ? '显示讲稿，切换到图文陪读' : '切换到纯画面，隐藏讲稿'
    action.setAttribute('aria-label',action.title)
  }
  pictureControls(!keepHidden)
  if (!pure) scrollCaption()
}

function setReadLayout(value) {
  if (view !== 'read' || !['picture','side'].includes(value)) return
  if (provider.isLocal) {
    state.readerLayout = value
    save()
  } else {
    companionLayout = value
    try { localStorage.setItem('studio.device.readerLayout', value) } catch {}
  }
  if (value === readLayout) return
  setPins(false)
  readLayout = value
  syncReadLayout(true)
}

function bindReadingView() {
  root.addEventListener('load', e => {
    if (view==='read' && e.target.matches('.night-art .painting img')) sizeNightPage(e.target)
  }, true)
  root.addEventListener('pointermove',e => {
    if (pictureView() && e.pointerType==='mouse' && !modal.open) pictureControls(true)
  },{passive:true})
  root.addEventListener('focusin',e=>{
    if (pictureView() && e.target.closest('.night-head,.player')) pictureControls(true)
  })
  root.addEventListener('focusout',e=>{
    if (pictureView() && e.target.closest('.night-head,.player')) pictureControls(true)
  })
}

function reader() {
  const rows = captionRows()
  lyric = Math.max(0, Math.min(lyric, rows.length - 1))
  const last = idx === book.pages.length - 1
  const tempo = btn(
    'tempo',
    tempoText(state.speed),
    'tempo',
    `${tempoText(state.speed)}，调整语速和语气`,
    'aria-haspopup="dialog"'
  )
  return `${storyArt.nightSky}<header class="night-head">
    <div class="night-back">${btn('exit', icon('ChevronLeft', 22) + '<span>退出陪读</span>', 'exit', '退出陪读')}${rows.length ? tempo : ''}</div>
    <div class="night-title"><h1 title="${esc(book.name)}">${esc(book.name)}</h1>${pageChooser('position')}</div>
    <div class="night-options">${btn('readerLayout','','view-switch')}${tool('readChat', 'Chat', '亲子互动和讲法', '', 21)}${tool('readOptions', 'ALargeSmall', '陪读设置', '', 23)}</div>
  </header>
  <main class="cinema" style="--scale:${Number(state.font) || 1}">
    <div class="screen">${illustration('night-art')}</div>
    ${captions(rows)}
  </main>
  <footer class="player">
    <div class="night-pages">${btn('prev', icon('ChevronLeft', 21) + '<span class="page-label">上一页</span><span class="page-short">上页</span>', 'night-step', '', !idx ? 'disabled' : '')}</div>
    ${
      rows.length
        ? `<div class="controls">
      ${tempo}
      ${tool('replay', 'Rotate', '重听本句', 'replay', 21, 'aria-pressed="false"')}
      ${tool('speak:all', 'Play', '从这句读到本页结束', 'listen-page', 24, 'aria-pressed="false"')}
      ${btn('autoread', icon(continuous ? 'Stop' : 'BookOpen', 17) + `<span>${continuous ? '停止' : '连读'}</span>`, 'continuous', continuous ? '停止连续朗读' : '连读并自动翻页', pressed(continuous))}
    </div>`
        : ''
    }
    <div class="night-pages">${last ? btn('finish', '读完打卡' + icon('Check', 18), 'primary finish') : btn('next', '<span class="page-label">下一页</span><span class="page-short">下页</span>' + icon('ChevronRight', 21), 'night-step', '')}</div>
  </footer>`
}

function readingOptions() {
  const p = page()
  const modes = [
    ['single', '逐句看'],
    ['all', '看整页'],
    ['cue', '只看提词'],
  ]
  popup(
    'readOptions',
    '陪读设置',
    '<h3>画面布局</h3>' +
      optionChips('readerLayout', [['side','图文陪读'],['picture','纯画面']], readLayout) +
      (pictureView() ? '' : '<h3>讲稿显示</h3>' +
      optionChips('display', modes, readDisplay) +
      '<h3>字号</h3>' +
      optionChips(
        'font',
        stateTools.fontOptions,
        state.font
      )) +
      '<div class="read-switches">' +
      (!pictureView() && readDisplay !== 'cue' && p.coach?.lines?.some((row) => row?.zh) ? switchZh() : '') +
      (p.original && p.line.trim()
        ? btn(
            'toggleorig',
            '互动时显示原文<span class="toggle"></span>',
            'switch',
            '',
            pressed(state.showOriginal)
          )
        : '') +
      '</div>' +
      menuItem('settings:audio', '语音设置', 'Volume2')
  )
}
function readingExtras(next = '') {
  const p = page()
  const items = [
    ['ask', '亲子互动', p.question],
    ['detail', '画面细节', p.details?.length],
    ['vocab', '重点词句', p.vocab?.length],
    ['guide', '讲法与笔记', true],
  ].filter(([, , valid]) => valid)
  readMore = items.some(([key]) => key === next) ? next : items[0][0]
  const extra =
    readMore === 'ask'
      ? pageInteraction(p)
      : readMore === 'detail'
        ? pageDetails(p)
        : readMore === 'vocab'
          ? renderVocab(p.vocab)
          : rereadCue(p) + parentCue(p) + bridgeBox(p, 'full') + pageNotes(p)
  const original =
    state.showOriginal && p.original && p.line.trim()
      ? '<div class="readOriginal"><small>绘本原文</small>' +
        spokenPhrase('original', p.original, p.coach?.originalZh, 'learn:original') +
        '</div>'
      : ''
  popup(
    'readChat',
    `第 ${idx + 1} 页`,
    optionChips('extra', items, readMore) + '<div class="more">' + extra + '</div>' + original
  )
}

// 拖动时只移动前后两张图片。松手后从当前位置继续，不在每个触控事件里重排页面。
function turnPicture(prev, direction, drag) {
  const picture = $('.open-image')
  if (!picture) return
  prev.style.transform = ''
  prev.className = 'outgoing'
  prev.setAttribute('aria-hidden', 'true')
  picture.style.setProperty('--start', (drag ? direction * 100 + drag : direction * 6) + '%')
  picture.style.setProperty('--drag', drag + '%')
  picture.style.setProperty('--leave', (drag ? direction * -100 : direction * -4) + '%')
  picture.style.setProperty('--opacity', drag ? 1 : 0)
  const clear = () => {
    prev.remove()
    picture.classList.remove('turning')
  }
  prev.addEventListener('animationend', clear, { once: true })
  prev.addEventListener('animationcancel', clear, { once: true })
  picture.prepend(prev)
  picture.classList.add('turning')
}
function releaseSwipe(old) {
  if (!old?.picture) return
  old.picture.classList.remove('dragging')
  old.art.style.transform = ''
  if (old.peek) {
    const node = old.peek
    node.addEventListener('transitionend', () => node.remove(), { once: true })
    node.addEventListener('transitioncancel', () => node.remove(), { once: true })
    node.style.transform = `translateX(${old.dir * 100}%)`
    // 同一帧就取消手势时浏览器不会创建过渡，也不会派发结束事件。
    if (!node.getAnimations().length) node.remove()
  }
}
function bindWorkbench() {
  bindReadingView()
  window.addEventListener('scroll', requestScenes, { passive: true })
  window.addEventListener('resize', () => {
    requestScenes()
    if (view === 'work' && variant === 'A') alignPage()
    if (view === 'read') scrollCaption()
    if (showPins) placePins()
  })
  root.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return
    const word = e.target.closest('.word')
    if (word) showTarget(+word.dataset.do.split(':')[1])
  })
  root.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'mouse' && e.target.closest('.word')) showTarget(pointed)
  })
  root.addEventListener('focusin', (e) => {
    if (e.target.matches('.word:focus-visible')) showTarget(+e.target.dataset.do.split(':')[1])
  })
  root.addEventListener('focusout', (e) => {
    if (e.target.matches('.word')) showTarget(pointed)
  })
  let gesture
  root.addEventListener(
    'touchstart',
    (e) => {
      releaseSwipe(gesture)
      gesture = null
      const el = e.target.closest('[data-swipe]')
      if (!el || e.touches.length !== 1 || e.target.closest('.pic-tools,.pins,.dots')?.nodeType) return
      const { clientX: x, clientY: y } = e.touches[0]
      const picture = el.querySelector?.('.open-image')
      const art = picture?.querySelector('.painting')
      picture?.querySelector('.peek')?.remove()
      gesture = { x, y, el, picture, art, width: el.clientWidth, caption: el.classList?.contains('captions') }
    },
    { passive: true }
  )
  root.addEventListener(
    'touchmove',
    (e) => {
      const g = gesture
      if (!g?.picture || reducedMotion() || e.touches.length !== 1 || !g.picture.isConnected) return
      const dx = e.touches[0].clientX - g.x,
        dy = e.touches[0].clientY - g.y
      if (!g.dir && (Math.abs(dx) < 8 || Math.abs(dy) > 0.7 * Math.abs(dx))) return
      const d = dx < 0 ? 1 : -1
      if (g.dir !== d) {
        g.dir = d
        g.peek?.remove()
        g.peek = null
        g.picture.classList.add('dragging')
        if (book.pages[idx + d]) {
          g.peek = document.createElement('span')
          g.peek.className = 'peek'
          g.peek.setAttribute('aria-hidden', 'true')
          g.peek.innerHTML = pageImage(book, idx + d, '', true)
          g.picture.append(g.peek)
        }
      }
      g.drag = Math.min(98, Math.max(-98, (dx / g.width) * 100)) * (g.peek ? 1 : 0.1)
      g.art.style.transform = `translateX(${g.drag}%)`
      if (g.peek) g.peek.style.transform = `translateX(${g.drag + d * 100}%)`
    },
    { passive: true }
  )
  root.addEventListener(
    'touchcancel',
    () => {
      releaseSwipe(gesture)
      gesture = null
    },
    { passive: true }
  )
  root.addEventListener(
    'touchend',
    (e) => {
      const old = gesture
      gesture = null
      if (!old || old.el.isConnected === false || !e.changedTouches.length || e.touches?.length) return
      const dx = e.changedTouches[0].clientX - old.x,
        dy = e.changedTouches[0].clientY - old.y
      if (Math.abs(dx) < 46 || Math.abs(dy) > 0.63 * Math.abs(dx)) return releaseSwipe(old)
      if (e.cancelable) e.preventDefault()
      const d = dx < 0 ? 1 : -1
      if (old.caption && hasScript(page())) chooseLine(lyric + d)
      else if (book.pages[idx + d]) go(idx + d, old.drag || 0)
      else releaseSwipe(old)
    },
    { passive: false }
  )
}

function bookNotes() {
  const notes = book.pages
    .map((_, i) => {
      const note = edit(i).note?.trim()
      return note
        ? btn(
            'notePage:' + i,
            `<span><b>${i + 1} · ${esc(pageName(i))}</b><small>${esc(note)}</small></span>` +
              icon('ChevronRight', 18),
            'menu-item note-item',
            '',
            i === idx ? 'aria-current="page"' : ''
          )
        : ''
    })
    .join('')
  popup('bookNotes', '这本书的笔记', menuGroup(notes))
}

function editorLine(text = '', zh = '', i = 0) {
  return `<div class="edit-line">
    <span class="edit-number">${i + 1}</span>
    <div>
      <textarea rows="1" name="text" maxlength="4000" placeholder="讲稿" aria-label="第 ${i + 1} 句讲稿">${esc(text)}</textarea>
      <textarea rows="1" name="zh" maxlength="1200" placeholder="中文译文（可选）" aria-label="第 ${i + 1} 句译文">${esc(zh)}</textarea>
    </div>
    ${ib('removeLine', 'Minus', '移除第 ' + (i + 1) + ' 句', 17)}
  </div>`
}
function scriptEditor(p) {
  const lines = stateTools.scriptLines(p.line)
  return `<section class="script-editor"><h3>讲稿正文</h3><div id="editLines">
    ${(lines.length ? lines : ['']).map((t, i) => editorLine(t, p.coach?.lines[i]?.zh, i)).join('')}
    </div>${btn('addLine', icon('Plus', 16) + '添加一句', 'textLink add-line')}</section>`
}
function fitEditorField(field) {
  field.style.height = 'auto'
  field.style.height = field.scrollHeight + 2 + 'px'
}
function refreshEditor() {
  const rows = document.querySelectorAll('.edit-line')
  rows.forEach((row, i) => {
    const n = '第 ' + (i + 1) + ' 句'
    row.querySelector('.edit-number').textContent = i + 1
    const remove = row.querySelector('button')
    remove.title = '移除' + n
    remove.setAttribute('aria-label', remove.title)
    remove.disabled = rows.length === 1
    row.querySelectorAll('textarea').forEach((field) => {
      field.setAttribute('aria-label', n + (field.name === 'text' ? '讲稿' : '译文'))
      fitEditorField(field)
    })
  })
}
function changeEditorLines(remove) {
  const list = $('#editLines')
  const target = remove?.closest('.edit-line')
  let next
  if (target) {
    if (list.children.length === 1) return
    next = target.nextElementSibling || target.previousElementSibling
    target.remove()
  } else {
    list.insertAdjacentHTML('beforeend', editorLine())
    next = list.lastElementChild
  }
  refreshEditor()
  markFormChanges({ target: next.querySelector('textarea'), type: 'change' })
  next.querySelector('textarea').focus()
}
function editFieldInput(field) {
  const row = field.closest('.edit-line')
  if (!row) return
  if (field.name === 'text') {
    const zh = row.querySelector('[name=zh]')
    if (!zh.dataset.typed && zh.defaultValue) {
      const changed = field.value.trim() !== field.defaultValue.trim()
      zh.value = changed ? '' : zh.defaultValue
      zh.placeholder = changed ? '原句有变化，可补充新译文' : '中文译文（可选）'
      fitEditorField(zh)
    }
  } else field.dataset.typed = 'true'
  fitEditorField(field)
}
function readEditedLines(f, prior) {
  const rows = document.querySelectorAll('.edit-line')
  if (!rows.length) return true
  const text = [],
    translations = []
  for (const row of rows) {
    const en = row.querySelector('[name=text]'),
      meaning = row.querySelector('[name=zh]')
    const zh = meaning.value.trim(),
      lines = stateTools.scriptLines(en.value)
    if (zh && lines.length !== 1) {
      notice(lines.length ? '一条译文对应一句讲稿，请把多句分开填写。' : '有译文的行还缺讲稿。')
      return false
    }
    for (const line of lines) {
      const original = prior?.find((item) => item?.text === line && item.zh === zh)
      const manual = meaning.dataset.typed || original || (zh !== meaning.defaultValue.trim() && zh)
      text.push(line)
      translations.push(manual ? { text: line, zh } : null)
    }
  }
  f.text = text.join('\n')
  if (f.text.length > 4000) {
    notice('本页讲稿超过 4000 字，请精简后保存。')
    return false
  }
  if (translations.some(Boolean) || prior) f.translations = translations
  return true
}
