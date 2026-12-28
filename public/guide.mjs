// 讲稿、家长提示与录音分开处理。编辑后只保留还能与原句准确对应的提示。
export const scriptLines = text => String(text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
export const hasEnglish = text => /[a-z]/i.test(text || '')
export const hasChinese = text => /[\u3400-\u9fff]/.test(text || '')
export const translationFor = (text,zh) => hasEnglish(text) && zh && zh !== text ? zh : ''

// 备课提示和实际发送共用分组规则。能一次写完的绘本无需单独梳理故事。
export function bookBatches(pages, hy4 = false) {
  function split(size) {
    const batches = []
    for (let i = 0; i < pages.length; i += size) batches.push(pages.slice(i, i + size))
    return batches
  }
  const groups = split(hy4 ? (pages.length <= 2 ? 2 : 1) : 4)
  return { groups, scans: groups.length > 1 ? split(hy4 ? 3 : 7) : [] }
}

export const stageTips = [
  ['先听懂故事', '第一次读，沿着故事往下讲。孩子安静看图也可以。', 'story'],
  ['一起找细节', '再读时，留意上次没发现的表情和小动作。', 'detail'],
  ['留一句给孩子', '把熟悉的句子说一半，等孩子用声音、手势或一个词接上。', 'talk'],
  ['换孩子来讲', '请孩子选一个角色，按图复述。你来配音或接下一句。', 'talk'],
]

export function readStage(state, id) {
  const times = (state.history || []).filter(h => h.bookId === id &&
    (h.profileId ? h.profileId === state.activeProfile : h.child === state.name || (!h.child && state.profiles?.length === 1))).length
  return Math.min(3, times)
}

export function pageSource(p) {
  return {
    script: p.line ?? p.script ?? '', original: p.original || '', question: p.question || '',
    yes: p.yes || '', no: p.no || '', bridge: p.bridge || '',
    details: (p.details || []).map(d => Array.isArray(d) ? d[1] : typeof d === 'string' ? d : d.line),
  }
}

export function attachCoach(p) {
  return p.coach ? { ...p.coach, source: pageSource(p) } : undefined
}

function alignCoach(c, p) {
  if (!c?.source || !Array.isArray(c.lines)) return null
  const before = c.source, now = pageSource(p)
  const lines = scriptLines(before.script)
  const result = { ...c, lines: scriptLines(now.script).map((t, i) => {
    const at = lines[i] === t ? i : lines.indexOf(t)
    return at < 0 ? null : c.lines[at]
  }) }
  result.detailZh = now.details.map(t => c.detailZh?.[before.details?.indexOf(t)] || '')
  for (const k of ['original','question','yes','no','bridge']) {
    if (before[k] !== now[k]) result[k + 'Zh'] = ''
  }
  if (before.question !== now.question) {
    for (const k of ['gesture','gestureZh','other','otherZh']) result[k] = ''
  }
  if (lines.join('\n') !== scriptLines(now.script).join('\n')) result.cue = ''
  return result
}

export function effectivePage(b, i, state, e = {}, withSupport = true) {
  const raw = b.pages[i] || {}
  const a = e.rewrite || raw
  const level = e.level ?? (a.generated ? b.level : state.plans?.[b.id]?.level) ?? state.level ?? 1
  const sample = !a.generated && Array.isArray(raw.text)
  const out = {
    ...raw, ...a, ...e, lvl: level,
    title: e.title ?? a.title ?? raw.title ?? '第 ' + (i + 1) + ' 页',
    line: e.text ?? (sample ? raw.text[level] || raw.text[0] : a.script || ''),
    details: e.details ?? a.details ?? raw.details ?? [],
    vocab: e.vocab ?? a.vocab ?? raw.vocab ?? [],
    teachLang: a.teachLang || b.teachLang || 'en',
  }
  // 内置讲稿随难度变化。手写整页和早期书库仍使用按原句对齐的逐句译文。
  if (sample && e.text == null && e.translationsByLevel?.[level])
    out.translations = e.translationsByLevel[level]
  let coach = a.coach
  if (sample) {
    const advanced = state.reply === 2 && raw.advanced
    out.question = e.question ?? (advanced || raw.question)
    const variant = raw.guides?.[level]
    if (variant) {
      const branch = advanced ? raw.advancedReply : null
      out.yes = e.yes ?? branch?.yes ?? raw.yes
      out.no = e.no ?? branch?.no ?? raw.no
      coach = attachCoach({ ...raw, line: raw.text[level], question: advanced || raw.question,
        yes: branch?.yes ?? raw.yes, no: branch?.no ?? raw.no, coach: { ...variant, ...branch } })
    }
  }
  const add = withSupport && raw.support
  // 后续编辑可能把补充的接话写回正文。逐项核对，改一句不会令其余译文一并消失。
  const currentLines = add && new Set(scriptLines(out.line))
  if (add?.source && add.coach && (add.source.script === out.line ||
      (!coach || coach.source?.script !== out.line) && scriptLines(add.source.script).some(t=>currentLines.has(t)))) {
    for (const k of ['question','yes','no','bridge']) {
      if (!out[k] && !add.source[k] && add[k] && !e.omitted?.includes(k)) out[k] = add[k]
    }
    coach = add.coach
  }
  out.coach = alignCoach(coach, out)
  // 手填译文和原句一起保存。改稿、重排或补充讲法后，不把旧译文套给新句子。
  if (Array.isArray(out.translations)) {
    const lines = scriptLines(out.line).map((text,j) => {
      const row = out.coach?.lines[j] || null
      const item = out.translations[j]
      return item?.text === text && typeof item.zh === 'string' ? { ...row, zh:item.zh } : row
    })
    if (lines.some(Boolean)) out.coach = { ...out.coach, lines }
  }
  return out
}

export function needsSupport(p) {
  if (!p.line?.trim()) return false
  const c = p.coach
  if (!c?.how || !c.scene || !c.cue || (p.question && (!c.gesture || !c.other))) return true
  return scriptLines(p.line).some((t,i) => !c.lines[i]?.use ||
    (hasEnglish(t) && (!c.lines[i]?.zh || !c.lines[i]?.easy))) ||
    ['original','question','yes','no','bridge'].some(k => hasEnglish(p[k]) && !c[k + 'Zh']) ||
    (p.details || []).some((d,i) => hasEnglish(d[1]) && !c.detailZh?.[i])
}

export const readingOnly = p => [p.line, p.bridge].filter(Boolean).join('\n').trim()
const numbers = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const tens = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety']
function asNumberWords(value) {
  const n = Number(value)
  if (n<20) return numbers[n]
  return tens[Math.floor(n/10)] + (n%10 ? ' '+numbers[n%10] : '')
}
export const wordsOf = s => (String(s || '').toLowerCase().replaceAll('’', "'")
  .replace(/\b\d{1,2}\b/g,asNumberWords).match(/[a-z]+(?:'[a-z]+)*/g) || [])
// 两个设备离线收藏同一原句时生成相同的条目标识，合并书库时不会插入两条。
export function favoriteCard({bookId,bookName,pageId,text,zh='',easy='',use=''}) {
  const key = JSON.stringify([bookId,pageId,text])
  let a=17, b=31
  for (let i=0;i<key.length;i++) {
    a = (Math.imul(a,31) + key.charCodeAt(i)) >>> 0
    b = (Math.imul(b,131) + key.charCodeAt(i)) >>> 0
  }
  return {id:'f-'+a+'-'+b, bookId,bookName,pageId,text,zh,easy,use}
}
export const hasDirections = s => /[[(（【]\s*(?:pause|point |whisper|wait |gesture|smile|slowly|停顿|指向?|小声|语气|动作|轻声|等待)|(?:家长|提示|旁白|动作|parent|narrator|speaker)\s*[：:]/i.test(s)

const colors = {red:'红',orange:'橙',yellow:'黄',green:'绿',blue:'蓝',pink:'粉',purple:'紫',white:'白',black:'黑',brown:'棕褐',gray:'灰',grey:'灰'}
function colorMismatch(text, zh) {
  if (!zh || !/[红橙黄绿蓝粉紫白黑棕褐灰]/.test(zh)) return false
  const found = wordsOf(text).filter(w=>Object.hasOwn(colors,w))
  return found.length===1 && !Array.from(colors[found[0]]).some(ch=>zh.includes(ch))
}

export function checkGuide(pages) {
  const issues = []
  let prevQuestion = ''
  const seen = new Map()
  for (const [i,p] of pages.entries()) {
    const note = message => issues.push({ i, message })
    if (!p.line?.trim()) { note('还没有讲稿'); continue }
    if (needsSupport(p)) note('还缺译文、讲法或接话')
    if (p.teachLang === 'en' && hasChinese(readingOnly(p))) note('英文朗读中含中文，请确认是否为有意添加')
    if (hasDirections(readingOnly(p))) note('请把表演指示移到家长提示')
    if (/^(?:who|what|where|when|why|how|which)\b/i.test(p.question?.trim()) && /^(?:yes|no)[!,.\s]/i.test(p.yes?.trim()))
      note('这是开放式提问。看看接话能不能直接回应孩子说的内容')
    const q = String(p.question || '').replace(/[^\p{L}\p{N}]/gu,'').toLowerCase()
    if (q && q === prevQuestion) note('与上一页的问题相同，试试换成动作')
    prevQuestion = q
    const lines=scriptLines(p.line)
    if (lines.some(s => wordsOf(s).length > ([5,9,18][p.lvl] || 18))) note('有句子偏长，可以分成两句')
    const c = p.coach
    if (lines.some((t,n)=>colorMismatch(t,c?.lines?.[n]?.zh)) ||
        p.details?.some((d,n)=>colorMismatch(d[1] ?? d.line,c?.detailZh?.[n]) || colorMismatch(d[1] ?? d.line,d[0] ?? d.label)))
      note('中英文颜色可能不一致，请对照画面确认')
    if (c?.review?.trim()) note(c.review.trim())
    if (c?.lines?.some((l,i) => l && hasEnglish(lines[i]) &&
      (hasChinese(l.easy) || hasDirections(l.easy) || !hasEnglish(l.easy)))) note('请确认简易说法可以直接用英语读出来')
    if (c?.characters) {
      for (const name of c.characters) {
        if (!name?.key || !name.spoken) continue
        if (seen.has(name.key) && seen.get(name.key) !== name.spoken) note('同一角色之前叫 ' + seen.get(name.key) + '，本页叫 ' + name.spoken)
        else seen.set(name.key,name.spoken)
      }
    }
    if (i < pages.length-1 && /\b(?:in the end|on the next page (?:we|you)(?:'ll| will) see)\b|下一页(?:就|会)看到|故事的最后/i.test(readingOnly(p))) note('可能提前说出了后面的情节')
  }
  return issues
}

// 按词序对照识别稿，保留重复词。结果是“听到了什么”，不能据此推断音素或口音分数。
export function compareSpeech(original, heard) {
  // 数字与单位、日期、序数可能有多种读法，无法可靠比较时只反馈节奏。
  if (/\d/.test((original+' '+heard).replace(/\b\d{1,2}\b/g,''))) return null
  const a = wordsOf(original).slice(0,160), b = wordsOf(heard).slice(0,240)
  if (!b.length || !a.length) return null
  const dp = Array.from({length:a.length+1}, () => new Uint16Array(b.length+1))
  for (let i=1;i<=a.length;i++) for (let j=1;j<=b.length;j++)
    dp[i][j] = a[i-1] === b[j-1] ? dp[i-1][j-1]+1 : Math.max(dp[i-1][j],dp[i][j-1])
  let i = a.length, j = b.length
  const missed = []
  while (i) {
    if (j && a[i-1] === b[j-1]) {i--;j--}
    else if (j && dp[i][j-1] > dp[i-1][j]) j--
    else missed.unshift(a[--i])
  }
  return { missed, matched: a.length - missed.length, total:a.length, extra:b.length-dp[a.length][b.length] }
}

// 只分析明显有声的片段，剔除首尾空白。无离线识别时不给“发音正确率”。
export function voiceTiming(samples, sampleRate, text) {
  const size = Math.max(1, Math.round(sampleRate * .025))
  let first = -1, last = -1, count = 0
  for (let i=0;i<samples.length;i+=size) {
    let power=0
    for (let j=i;j<Math.min(i+size,samples.length);j++) power+=samples[j]**2
    if (power/size>.000064) {
      if (first<0) first=i
      last=i+size
      count++
    }
  }
  if (count<5) return { audible:false,tip:'声音太轻或太短，请靠近麦克风再读一次。' }
  const seconds=(last-first)/sampleRate, words=wordsOf(text).length
  const pace = words<4 ? '可以先慢听，再回放比较重音。' : seconds<words/3.8 ? '试试分成两小段，放慢一点读。' :
    seconds>words*1.25 ? '试试把相邻的词连起来读。' : '回听时，留意停顿和最后一个词的语气。'
  return { audible:true,tip:'有声片段约 '+seconds.toFixed(1)+' 秒。'+pace+' 本次仅提供节奏提示。' }
}
