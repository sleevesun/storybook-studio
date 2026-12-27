// 预习卡从当前生效的讲稿取得，收藏独立留存原句，可回到调序后的书页。
let practice = null, recording = null
function practiceCards(b) {
  const cards = []
  b.pages.forEach((p,i) => {
    const v = page(i,b)
    const add=(slot,text,zh,use,easy='')=>{
      if (!stateTools.hasEnglish(text)) return
      cards.push({ bookId:b.id, bookName:b.name, pageId:stateTools.pageId(p,i), slot,
        text, zh:zh || '', easy, use:use || '', focus:false })
    }
    const c=v.coach
    stateTools.scriptLines(v.line).forEach((text,j) => {
      const t = c?.lines[j]
      add(j,text,t?.zh,t?.use,t?.easy)
    })
    for(const [j,[label,t]] of (v.details || []).entries())
      add('detail'+j,t,c?.detailZh?.[j],label ? '指给孩子看 · '+label : c?.how)
    if(v.question) {
      add('question',v.question,c?.questionZh,'问完停一停。孩子指图、做动作或用中文回答都可以。')
      add('gesture',c?.gesture,c?.gestureZh,'孩子指图或做动作时，顺着他的反应说。')
      add('yes',v.yes,c?.yesZh,'孩子说出一个词时，用这句接着讲。')
      add('no',v.no,c?.noZh,'孩子没回应时，你来示范，接着往下讲。')
      add('other',c?.other,c?.otherZh,'孩子有不同想法时，先听听他的说法。')
    }
    add('bridge',v.bridge,c?.bridgeZh,v.hint || c?.how)
    add('original',v.original,c?.originalZh,'绘本原文')
    if (!v.line?.trim() && v.original) {
      const originals = stateTools.scriptLines(v.original)
      if (originals.length > 1) originals.forEach((text,j) => add('original'+j,text,'','绘本原文'))
    }
  })
  for (const [i,x] of (b.family?.life || []).entries()) {
    if (!stateTools.hasEnglish(x.phrase)) continue
    const card = cards.find(c => c.text === x.phrase)
    if (card) {
      card.focus = true
      card.lifeIndex = i
      if (x.use && x.use !== card.use) card.use = card.use ? card.use + '\n生活里　' + x.use : x.use
    }
    else cards.push({bookId:b.id,bookName:b.name,pageId:'',text:x.phrase,zh:x.zh || '',use:x.use || '',easy:'',
      focus:true,lifeIndex:i})
  }
  if (!cards.some(c => c.focus)) for (const c of cards)
    c.focus = (b.words || []).some(w=>c.text.toLowerCase().includes(w.toLowerCase()))
  return cards
}
const sameCard = (a,b) => a.bookId === b.bookId && a.pageId === b.pageId && a.text === b.text
function toggleFavoriteCard(card) {
  const saved = state.favorites.some(item => sameCard(item,card))
  if (saved) state.favorites = state.favorites.filter(item => !sameCard(item,card))
  else state.favorites.push(stateTools.favoriteCard(card))
  save(true)
  syncFavoriteButtons()
  return !saved
}
function cardLocation(c) {
  const b = books.find(b=>b.id===c.bookId)
  const i = b?.pages.findIndex((p,i)=>stateTools.pageId(p,i)===c.pageId) ?? -1
  return { b,i }
}
function openPractice(kind,n=0) {
  stopSound()
  const favorites = kind === 'favorites'
  if (n === 'original0' && stateTools.scriptLines(page().original).length === 1) n = 'original'
  const all = favorites ? [...state.favorites].reverse() : practiceCards(book)
  const i = all.findIndex(c => kind === 'learn' ? c.pageId === stateTools.pageId(book.pages[idx],idx) && c.slot === n :
    kind === 'life' ? c.lifeIndex === n : c.focus)
  if ((kind==='learn' || kind==='life') && i<0) return notice('这句已变更，请回到书页重新选择。')
  const focus = !favorites && kind === 'practice' && all.some(c=>c.focus)
  const single = kind === 'learn' || kind === 'life'
  const previous = favorites && panel === 'practice' ? practice : null
  const cards = single ? [all[i]] : focus ? all.filter(c=>c.focus) : all
  const guide = panel === 'outline' ? { top:$('.body')?.scrollTop || 0, action:kind === 'life' ? 'life:'+n : 'practice' } : null
  practice = { all, cards, at:0, focus, favorites, single, previous, guide, recall:false }
  drawPractice()
}
function returnToGuide(guide) {
  outline()
  if ($('dialog .body')) $('dialog .body').scrollTop = guide.top
  $('dialog [data-do="' + guide.action + '"]')?.focus({ preventScroll:true })
}
function backToPractice() {
  const previous = practice?.previous
  if (!previous) return
  releaseRecording()
  stopSound()
  practice = previous
  drawPractice()
  $('[data-do="train:favorites"]')?.focus({ preventScroll:true })
}
function drawPractice() {
  const s = practice, c = s.cards[s.at]
  const title = s.favorites ? '常用表达' : s.single ? '练习这句' : '家长预习'
  if (!c) {
    popup('practice',title,'<p>'+(s.favorites?'点讲稿中英文句子旁的爱心，就能把它收藏到这里。':'这本书还没有可练习的英文讲稿。')+'</p>')
    return
  }
  const {b,i} = cardLocation(c)
  const marked = state.favorites.some(v=>sameCard(c,v))
  const canRecord = Boolean(window.isSecureContext && window.MediaRecorder && window.navigator?.mediaDevices?.getUserMedia)
  const hidden = s.recall && c.zh && !s.revealed
  const rows = s.cards.map((v,n) => [n,(n+1)+' · '+(s.recall && v.zh?v.zh:v.text).slice(0,46)])
  const button = (id,t,cls='chip',disable=false) => btn('train:'+id,t,cls,'',disable?'disabled':'')
  const card = '<section class="training"><div class="row wrapRow">' +
    (s.favorites ? '' : (!s.single && s.all.some(c=>c.focus) ? button('focus',s.focus?'看全部句子':'只练重点'):'')+
      button('favorites',icon('Heart',15)+'常用表达'))+'<div class="grow"></div>' +
    button('star',icon('Heart',16)+(marked?'已收藏':'收藏'),marked?'chip activeChip':'chip')+'</div>' +
    '<div class="practiceSource">'+esc(b?.name || c.bookName)+(i>=0?' · 第 '+(i+1)+' 页':c.pageId?' · 原页已移除':' · 生活表达') +
    (i>=0 ? button('source','回到书页','textLink'):'')+'</div>' +
    '<div class="practiceCard">'+(hidden?'<p class="targetPhrase">'+esc(c.zh)+'</p>'+button('reveal','看看英文','primary'):
      spokenPhrase('practiceplay',c.text,c.zh,'','targetPhrase') +
      (c.use?'<p class="parentCue">'+esc(c.use)+'</p>':'') +
      (c.easy && c.easy!==c.text ? '<div class="easyLine">也可以说 '+lineAction('easyPractice',c.easy,c.easy)+'</div>':''))+
    '<div class="row wrapRow">'+(hidden ? button('play',icon('Volume2',16)+'听示范') : '')+button('slow',icon('Volume2',16)+'慢速听') +
    (c.zh ? button('recall',s.recall?'结束回忆':'看中文想英文'):'')+'</div></div>' +
    '<div class="practiceAudio">'+ (canRecord ? button('record','开始跟读','ghost')+
      '<small>最长 15 秒。仅在设备上处理，换句或关闭即丢弃录音。</small>':
      '<small>当前环境无法使用麦克风。可先听慢速示范，再到电脑端跟读。</small>')+
    '</div><div id="feedback" role="status" aria-live="polite"></div>' +
    (s.single ? '' : '<div class="row practiceNav">'+button('prev','上一句','ghost',!s.at)+
    '<select id="cardPick" aria-label="选择练习句子">'+opt(rows,s.at)+'</select>'+
    button('next','下一句','primary',s.at===s.cards.length-1)+'</div>')+'</section>'
  popup('practice',s.single ? title : title+' · '+(s.at+1)+' / '+s.cards.length,card)
  const picker = $('#cardPick')
  if (picker) picker.onchange=()=>selectCard(+picker.value)
}
function selectCard(index) {
  if (!practice?.cards[index]) return
  releaseRecording()
  stopSound()
  practice.at = index
  practice.revealed = false
  drawPractice()
}
function updatePracticeAudio() {
  const buttons = [
    ['play','听示范','停止示范',speakId === 'practiceplay'],
    ['slow','慢速听','停止',speakId === 'practiceslow'],
    ['replay','回听录音','暂停回听',recording?.player?.paused === false],
  ]
  for (const [action,idleText,playingText,active] of buttons) {
    const b=$('[data-do="train:'+action+'"]')
    if (!b) continue
    b.setAttribute('aria-pressed', String(active))
    b.innerHTML = icon(active ? (action==='replay' ? 'Pause' : 'Stop') : 'Volume2',16) + (active ? playingText : idleText)
  }
}
async function trainingAction(action) {
  if (action === 'back') return backToPractice()
  const s = practice, c = s?.cards[s.at]
  if (!c) return
  if (action === 'record') {
    if (recording?.busy) return finishRecording(recording)
    releaseRecording()
    return startRecording(c)
  }
  if (action === 'replay') {
    if (recording?.player) {
      const player = recording.player
      if (!player.paused) return player.pause()
      player.currentTime=0
      await player.play().catch(()=>notice('这段录音暂时无法播放，请再试一次。'))
    }
    return
  }
  if (action==='prev' || action==='next') return selectCard(s.at+(action==='next'?1:-1))
  if (recording?.busy) return notice('请先结束跟读，或切换到其他句子。')
  recording?.player?.pause()
  if (action === 'meaning' && c.zh) {
    const {b,i} = cardLocation(c)
    // 收藏保留原句，改稿后按原句和译文同时匹配，避免误用同位置的新录音。
    const lines = i < 0 ? [] : stateTools.scriptLines(page(i,b).line)
    const row = i < 0 ? null : narrationPage(i,b,true,true).find(r =>
      r.role.startsWith('zh') && r.text === c.zh && lines[+r.role.slice(2)] === c.text)
    return speak('practiceplayZh',c.zh,'zh-CN',state.speed,{bookId:b?.id || '',unit:row?.unit})
  }
  if (action === 'play' || action === 'slow') {
    const {b,i} = cardLocation(c)
    const role = Number.isInteger(c.slot) ? 'line'+c.slot : c.slot
    const row = i < 0 ? null : narrationPage(i,b).find(r=>r.text === c.text && (!role || r.role === role))
    const speed = action==='slow' ? .65 : state.parentLevel===0 ? Math.min(.85,state.speed) : state.speed
    return speak('practice'+action,c.text,row?.lang || detectTextLang(c.text),speed,{
      unit:row?.unit,bookId:b?.id || '',recordedRate:state.speed,
    })
  }
  releaseRecording()
  if (action === 'favorites') return openPractice('favorites')
  if (action === 'source') {
    const {b,i}=cardLocation(c)
    if (!b || i<0) return notice('原书页已移除，仍可练习这句话。')
    closeModal(true)
    if (b === book && (view === 'read' || (view === 'work' && idx === i))) {
      if (idx !== i) go(i)
      return
    }
    book=b;tab=0;view='work';setPage(i);variant='A';render(true)
    return
  }
  if (action==='star') {
    if (!toggleFavoriteCard(c) && s.favorites) {
      s.cards.splice(s.at,1)
      s.at=Math.max(0,Math.min(s.cards.length-1,s.at))
    }
  } else if (action==='focus') {
    s.focus=!s.focus
    s.cards=s.focus?s.all.filter(c=>c.focus):s.all
    s.at=0;s.revealed=false
  } else if (action==='recall') { s.recall=!s.recall; s.revealed=false }
  else if (action==='reveal') s.revealed=true
  drawPractice()
}
function endPractice() {
  releaseRecording()
  stopSound()
  practice=null
}
function releaseRecording() {
  const r = recording
  if (!r) return
  recording=null
  clearTimeout(r.timer)
  if (r.recorder?.state === 'recording') r.recorder.stop()
  r.stream?.getTracks().forEach(t=>t.stop())
  try { r.recognition?.abort() } catch { /* 已由系统结束。 */ }
  if (r.native) nativeCall('cancelSpeech').catch(()=>{})
  r.player?.pause()
  if (r.url) URL.revokeObjectURL(r.url)
}
function recordStatus(t) {
  const el=$('#feedback')
  if (el) el.textContent=t
}
function setRecordButton(label,busy=false) {
  const b=$('[data-do="train:record"]')
  if (b) { b.disabled=busy; b.textContent=label }
}
async function startRecording(card) {
  stopSound()
  const r = recording={card, busy:true, parts:[], transcript:''}
  setRecordButton('等待麦克风…',true)
  recordStatus('等待允许使用麦克风。')
  r.timer=setTimeout(()=>{
    if (recording===r) recordError('等待麦克风超时。确认权限后可以再试一次。')
  },30000)
  try {
    const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false})
    if (recording!==r) {stream.getTracks().forEach(t=>t.stop());return}
    clearTimeout(r.timer)
    r.stream=stream
    r.recorder=new MediaRecorder(stream)
    r.recorder.ondataavailable=e=>{if(e.data.size)r.parts.push(e.data)}
    r.recorder.onstop=()=>{if(recording===r)analyzeRecording(r)}
    r.recorder.onerror=()=>{if(recording===r)recordError('录音中断，请再试一次。')}
    r.recorder.start()
    if (!nativeBridge) startLocalRecognition(r)
    setRecordButton('结束跟读')
    recordStatus('正在听，请读上面的英文。')
    r.timer=setTimeout(()=>finishRecording(r),15000)
  } catch(e) {
    if (recording===r) recordError(e.name==='NotAllowedError'?'未允许使用麦克风，仍可听示范和练习回忆。':'未能开始录音，请检查麦克风是否可用。')
  }
}
function recordError(message) {
  releaseRecording()
  setRecordButton('开始跟读')
  recordStatus(message)
}
function startLocalRecognition(r) {
  const Recognizer=window.SpeechRecognition || window.webkitSpeechRecognition
  if (!Recognizer || !('processLocally' in Recognizer.prototype)) return
  try {
    const recog=r.recognition=new Recognizer()
    recog.processLocally=true
    if (recog.processLocally!==true) return
    recog.lang='en-US'
    recog.interimResults=true
    recog.onresult=e=>{r.transcript=Array.from(e.results,x=>x[0].transcript).join(' ')}
    r.recognized=new Promise(resolve=>{recog.onend=recog.onerror=resolve})
    recog.start()
  } catch { r.recognition=null }
}
function finishRecording(r) {
  if (recording!==r || r.recorder?.state!=='recording') return
  clearTimeout(r.timer)
  setRecordButton('正在听辨…',true)
  r.recorder.stop()
  r.stream.getTracks().forEach(t=>t.stop())
  try { r.recognition?.stop() } catch { /* 已由系统结束。 */ }
}
function pcm16(samples) {
  const bytes=new Uint8Array(samples.length*2), view=new DataView(bytes.buffer)
  for (let i=0;i<samples.length;i++) view.setInt16(i*2,Math.min(32767,Math.max(-32768,samples[i]*32767)),true)
  let raw=''
  for (let i=0;i<bytes.length;i+=8192) raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(raw)
}
async function analyzeRecording(r) {
  if (recording!==r) return
  const blob=new Blob(r.parts,{type:r.recorder.mimeType})
  if (!blob.size) return recordError('没有收到声音，请再读一次。')
  r.url=URL.createObjectURL(blob)
  r.player=new Audio(r.url)
  r.player.onplay=r.player.onpause=r.player.onended=()=>{ if (recording===r) updatePracticeAudio() }
  recordStatus('正在设备上听辨…')
  let summary='这次没有听清。请对照示范回听自己的录音。'
  try {
    const ctx=new OfflineAudioContext(1,16000,16000)
    const buffer=await ctx.decodeAudioData(await blob.arrayBuffer())
    if (recording!==r) return
    const samples=buffer.getChannelData(0)
    const timing=stateTools.voiceTiming(samples,buffer.sampleRate,r.card.text)
    summary=timing.tip
    if (timing.audible) {
      if (nativeBridge) {
        r.native=true
        const result=await nativeCall('recognizeSpeech',{pcm:pcm16(samples)})
        r.transcript=result?.text || ''
        const explanation={
          unavailable:'本机离线英语识别暂不可用。', waiting:'还在等待语音识别授权，允许后可再试。',
          denied:'未允许语音识别。', timeout:'本次听辨超时。',
        }[result?.status]
        if (explanation) summary=explanation+summary
      } else if (r.recognized) await Promise.race([r.recognized,new Promise(resolve=>setTimeout(resolve,1600))])
    } else r.transcript=''
  } catch { /* 解码或本机听辨不可用时始终保留回听。 */ }
  if (recording!==r) return
  const cmp=stateTools.compareSpeech(r.card.text,r.transcript)
  const tip=!cmp ? summary :
    cmp.missed.length ? '以下词没有听清，可以点词慢听，再读一次。' :
    cmp.extra ? '目标词都听到了。试试只读原句，留意停顿。' : '每个词都听到了。再试试模仿示范的语气。'
  $('#feedback').innerHTML='<p>'+esc(tip)+'</p>' +
    (cmp?'<small>本机听到的是 “'+esc(r.transcript)+'”。识别可能有误，仅供跟读参考。</small>':'')+
    '<div class="row wrapRow">'+(cmp?.missed.slice(0,6).map((w,i)=>lineAction('missed'+i,w,w)).join('')||'')+
    btn('train:replay',icon('Volume2',16)+'回听录音','chip')+'</div>'
  r.busy=false
  const b=$('[data-do="train:record"]')
  if (b) {b.textContent='再读一次';b.disabled=false}
}
window.addEventListener('pagehide',releaseRecording)
document.addEventListener('visibilitychange',()=>{
  if (!document.hidden) return
  if (recording?.busy) recordError('跟读已中断，返回后可以重新录制。')
  else recording?.player?.pause()
})
