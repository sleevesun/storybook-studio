// 同一份讲稿的四种呈现。切换只改变家长眼前的提示，朗读始终使用正文。
const parentOptions = [
  [0,'请逐句带我讲'], [1,'我能照读，想学怎么接话'],
  [2,'我会简单交流，想讲得更自然'], [3,'我能自由讲，给我提词就好'],
]
const helpOptions = [['full','详细指导'],['pair','中英对照'],['plain','纯英文'],['cue','提词模式']]
function parentSelect() {
  return label('我用英语讲故事时', '<select name="parentLevel">' + opt(parentOptions,state.parentLevel) + '</select>')
}
function currentHelp() {
  return state.helpMode === 'auto' ? helpOptions[state.parentLevel]?.[0] || 'full' : state.helpMode
}
function helpSelect(p) {
  const names = helpOptions.map(([k,t]) => [k, k === 'plain' && p.teachLang !== 'en' ? '只看讲稿' : t])
  return '<select class="helpSelect" aria-label="家长提示" data-help>' + opt(names,currentHelp()) + '</select>'
}
document.addEventListener('change', ev => {
  if (!ev.target.matches?.('[data-help]')) return
  state.helpMode = ev.target.value
  readMore = ''
  save()
  render()
  $('[data-help]')?.focus({ preventScroll:true })
})
const stageFor = b => stateTools.stageTips[stateTools.readStage(state,b.id)]
const translated = (text,zh) => stateTools.translationFor(text,zh) ? '<small class="translation">' + esc(zh) + '</small>' : ''
function parentCue(p) {
  const c = p.coach
  if (!c) return ''
  return '<div class="parentCue">' + unitButton('how',c.how,'听中文讲法') + (c.scene ? '<b>' + esc(c.scene) + '</b>' : '') + esc(c.how) + '</div>'
}
function rereadCue(p) {
  const stage = stateTools.readStage(state,book.id)
  if (!stage) return idx===0 ? stageCard(book) : ''
  let tip
  if (stage === 1 && p.details?.length) {
    const [label] = p.details[0]
    if (label) tip = '这次试试找一找「'+label+'」。等孩子指给你看，再展开画面细节。'
  } else if (stage === 2) {
    const lines = stateTools.scriptLines(p.line)
    const text = lines.find(t => stateTools.wordsOf(t).length>=3 && /[a-z]+[.!…]*$/i.test(t))
    if (text) tip = '试着说 “'+text.replace(/[a-z’'-]+[.!…]*$/i,'…')+'” 停一下。孩子没有接，你就把最后一个词说出来。'
    else if (p.question) tip = '试试下面的亲子互动。孩子说中文或只做动作，你也可以接着讲。'
  } else if (stage === 3 && p.coach?.cue) {
    tip = '先让孩子按图讲。需要帮忙时，按这个顺序提醒他。'+p.coach.cue
  }
  return tip ? '<div class="stageSuggestion"><b>'+esc(stateTools.stageTips[stage][0])+'</b>　'+esc(tip)+'</div>' :
    idx===0 ? stageCard(book) : ''
}
function lineAction(id,text,labelText = '',cl = 'chip') {
  return text ? btn('speakline:'+id,icon('Volume2',16) + (labelText ? esc(labelText) : ''),cl,
    '听示范 · ' + text, 'data-text="'+esc(text)+'"') : ''
}
function phraseActions(key,text,custom=false) {
  const play = custom ? lineAction('reply'+key,text) : playBtn(key)
  if (!stateTools.hasEnglish(text)) return play
  return '<span class="phraseActions">'+play+ib('learn:'+key,'Headphones','预习或收藏这句',16,'phraseLearn')+'</span>'
}
function cueCard(p) {
  return '<div class="prompter"><b>' + esc(p.coach?.cue || p.title) + '</b><p>' +
    esc(p.hint || p.coach?.how || '') + '</p>' + (p.vocab || []).slice(0,3).map((v,i) =>
      lineAction('cue'+i,v.word || v,v.word || v)).join(' ') + '</div>'
}
function guidedLines(p, reading = false, mode = currentHelp()) {
  if (mode === 'cue') return cueCard(p)
  const lineClass = reading ? 'readLineBtn' : 'lineBtn'
  return '<div class="' + (reading ? 'readtext' : 'lines') + ' guidedLines">' +
    stateTools.scriptLines(p.line || (reading && p.original)).map((t,i) => {
      const key = (reading ? 'rline' : 'wline') + i
      const row = p.coach?.lines[i]
      const show = mode === 'full' || mode === 'pair'
      const learn = p.line && stateTools.hasEnglish(t)
      return '<div class="phraseRow"><div>' +
        btn('speakline:'+key,english(t),lineClass + (speakId === key ? ' speakingLine':''),'点击朗读这一句',
          'lang="'+detectTextLang(t)+'" data-text="'+esc(t)+'"') +
        (show && stateTools.translationFor(t,row?.zh) ? '<div class="spokenTranslation">' +
          translated(t,row.zh) + unitButton('zh'+i,row.zh,'听中文释义') + '</div>' : '') + '</div>' +
        (learn ? ib('learn:'+i,'Headphones','单句释义、简易说法与跟读',17,'phraseLearn') : '') + '</div>'
    }).join('') + '</div>'
}
function pageInteraction(p,show=true) {
  if (!p.question) return ''
  const c = p.coach
  const choices = [
    ['gesture','指图或做动作',c?.gesture], ['yes','用中文或英文回答',p.yes],
    ['no','孩子没回应',p.no], ['other','有不同想法',c?.other],
  ].filter(r=>r[2])
  return '<div class="talkBox"><div class="questionRow"><div><b>' + esc(p.question) + '</b>' +
    (show ? translated(p.question,c?.questionZh):'') + '</div>' + phraseActions('question',p.question) + '</div>' +
    (show && choices.length ? '<p class="sub">停一下。看看孩子的反应，挑一句接着讲。</p>':'') +
    '<div class="choices">' + choices.map(([k,label])=>btn('answer:'+k, label,'chip','','aria-pressed="false"')).join('') +
    '</div><div class="nextLine" aria-live="polite">' +
    choices.map(([k,,t])=>'<div data-reply="'+k+'" hidden><div><b>' + esc(t) + '</b>' +
      (show ? translated(t,c?.[k+'Zh']):'') + '</div>' + phraseActions(k,t,true) + '</div>').join('') + '</div></div>'
}
function toggleAnswer(target,key) {
  const box = target.closest('.talkBox')
  if (!box) return
  const close = target.getAttribute('aria-pressed') === 'true'
  box.querySelectorAll('[data-do^="answer:"]').forEach(b=>b.setAttribute('aria-pressed',String(!close && b===target)))
  box.querySelectorAll('[data-reply]').forEach(el=>{el.hidden = close || el.dataset.reply !== key})
  if (!close) box.querySelector('.nextLine').scrollIntoView({block:'nearest'})
}
function bridgeBox(p, mode = currentHelp()) {
  if (mode === 'cue' || (!p.bridge && !(p.hint && mode === 'full'))) return ''
  if (mode === 'plain') return p.bridge ? '<p class="bridge">'+esc(p.bridge)+'</p>' : ''
  return '<div class="hint turnCue"><h3>'+icon('Lightbulb',16)+(idx === book.pages.length-1 ? '读完以后' : '翻页前')+'</h3>' +
    (p.hint && mode === 'full' ? '<div>'+esc(p.hint)+unitButton('hint',p.hint,'听家长提示')+'</div>':'') +
    (p.bridge ? '<div class="questionRow"><div><p lang="'+detectTextLang(p.bridge)+'">'+esc(p.bridge)+'</p>'+
      translated(p.bridge,p.coach?.bridgeZh)+'</div>'+phraseActions('bridge',p.bridge)+'</div>' : '') + '</div>'
}
function pageDetails(p) {
  return '<div class="details">' + p.details.map(([k,t],i) =>
    '<div><section><small>'+esc(k)+'</small><p lang="'+detectTextLang(t)+'">'+esc(t)+'</p>' +
    translated(t,p.coach?.detailZh?.[i]) + '</section>' + phraseActions('detail'+i,t) + '</div>').join('') + '</div>'
}
function assistPages(b,only) {
  const list = b.pages.map((_,i)=>i).filter(i => (only == null || i === only) && stateTools.needsSupport(page(i,b)))
  if (!list.length && !b.family && only == null) {
    const at = b.pages.findIndex((_,i)=>page(i,b).line?.trim())
    if (at >= 0) list.push(at)
  }
  return list
}
function hasProgress(b) {
  const cp = b.prepResume
  return Boolean(cp?.fingerprint && cp.parentLevel != null && (cp.pages?.length || cp.facts?.length))
}
function assistButton(b,only) {
  if (!provider.isLocal || hasProgress(b)) return ''
  const list = assistPages(b,only)
  return list.length ? btn('assist:'+books.indexOf(b)+(only==null?'':':'+only),
    icon('Languages',15)+(only==null?'补充译文和讲法 · '+list.length+' 页':'补充本页译文和讲法'),'chip assistBtn'):''
}
function confirmAssist(b,only) {
  const list = assistPages(b,only)
  if (!list.length) return notice('暂时没有缺失的讲法。')
  popup('assist','补充译文和讲法',
    '<input type="hidden" name="book" value="'+books.indexOf(b)+'">' +
    (only!=null?'<input type="hidden" name="only" value="'+only+'">':'') +
    '<p>将为《'+esc(b.name)+'》的 '+list.length+' 页补充逐句中文、动作和接话。保留原稿、手改内容、笔记与阅读记录。</p>' +
    '<p class="sub">会使用这些页的图片、当前讲稿和全书情节线索。每批完成后保存，未写讲稿的空白页会跳过。</p>' + scopeHint(),canPrepare() ? '开始补充' : '选择备课助手')
}
function stageCard(b) {
  const [title,tip] = stageFor(b)
  return '<div class="stageSuggestion"><b>'+esc(title)+'</b>　'+esc(tip)+'</div>'
}
function familyBlock(b,after=false,canPractice=true) {
  const f = b.family
  if (!f) return ''
  const row = (title,text) => text?'<div><strong>'+title+'</strong><p>'+esc(text)+'</p></div>':''
  if (!after) return '<div class="familyText">' + row('从这里开场',f.opening)+row('语气与节奏',f.rhythm)+row('家长留意',f.caution)+'</div>'
  return '<div class="familyText">'+row('一起玩',f.game)+row('下次再读',f.reread) + '</div>' +
    (f.life?.length ? '<h3>把这几句带到生活里</h3>' + f.life.map((x,i) =>
      '<div class="lifePhrase"><div><b>'+esc(x.phrase)+'</b>'+translated(x.phrase,x.zh)+'<p class="sub">'+esc(x.use)+'</p></div>'+
      lineAction('life'+i,x.phrase)+ (canPractice && stateTools.hasEnglish(x.phrase) ? ib('life:'+i,'Heart','练习或收藏这句',17):'') + '</div>').join('') : '')
}
const checkBook = b => stateTools.checkGuide(b.pages.map((_,i)=>page(i,b)))
function checkNotice(b) {
  const count = checkBook(b).length
  return count ? '全书导读中有 '+count+' 处建议看看。' : ''
}
function guideChecks(b) {
  const issues = checkBook(b)
  return '<details class="checks"><summary>讲稿检查 · '+(issues.length ? issues.length+' 处建议看看':'未发现明显问题')+'</summary>' +
    '<p class="sub">检查逐句对照、重复提问、句长、角色称呼与提前揭晓的线索。请对照原图确认讲法。</p>' +
    issues.map(x=>btn('goto:'+x.i,'第 '+(x.i+1)+' 页　'+esc(x.message),'chip')).join('')+'</details>'
}
function shortPreview(p,long) {
  const mode=currentHelp(), c=p.coach
  if (mode === 'cue' && c) return '<p>'+esc(c.cue)+'</p>'
  return stateTools.scriptLines(p.line || '写下本页讲稿').slice(0,long?undefined:1).map((t,i)=>
    '<p>'+esc(t)+'</p>'+(mode==='plain'?'':translated(t,c?.lines[i]?.zh))).join('')
}
