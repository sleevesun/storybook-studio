// 设备偏好即时保存，切换服务必须单独确认。试听只使用表单值。
let previewAudio = null,
  speechPaneCleanup = null,
  deviceStyleWrite = null

// 设备音色由各自的系统提供。陪读设备只在当前浏览器保存选择，禁用本地存储时仍可在本页使用。
const companionVoices = new Map()
function deviceVoice(key) {
  if (!provider.isLocal) {
    if (companionVoices.has(key)) return companionVoices.get(key)
    try { return localStorage.getItem('studio.device.' + key) ?? state?.[key] } catch {}
  }
  return state?.[key]
}

function rememberCompanionVoice(key, value) {
  companionVoices.set(key, value)
  try { localStorage.setItem('studio.device.' + key, value) } catch {}
}

function refreshVoiceOptions() {
  const voices = listSystemVoices()
  for (const [selector, hintId, lang, name, key] of [
    ['#sysVoiceSelect', '#sysVoiceHint', 'en', '英语', 'ttsVoice'],
    ['#sysVoiceZh', '#sysVoiceZhHint', 'zh', '中文', 'ttsVoiceZh'],
  ]) {
    const select = $(selector)
    if (!select) continue
    const choices = voices
      .filter((v) => v.lang?.toLowerCase().startsWith(lang))
      .map((v) => [
        v.voiceURI || v.name,
        v.name + ' (' + v.lang + ')' + (/natural|enhanced|premium|siri/i.test(v.name) ? ' ★自然' : ''),
      ])
    const wanted = select.dataset?.pending ?? (deviceVoice(key) || '')
    select.innerHTML = opt([['', '自动选择' + name + '音色'], ...choices], wanted)
    select.onchange = () => {
      select.dataset.pending = select.value
    }
    const hint = $(hintId)
    if (!hint) continue
    hint.hidden = choices.length > 0
    hint.textContent =
      '浏览器暂未列出' +
      name +
      '音色，将尝试使用默认语音。' +
      (provider.isLocal && provider.platform === 'win32'
        ? '如试听无声，请检查 Windows 的' + name + '语音包。'
        : '')
  }
}

function pickBestSystemVoice(lang = 'en-US', preferred, localOnly = false) {
  const prefix = lang.slice(0, 2).toLowerCase()
  const voices = listSystemVoices().filter((v) => v.lang?.toLowerCase().startsWith(prefix) && (!localOnly || v.localService === true))
  const wanted = preferred ?? deviceVoice(prefix === 'zh' ? 'ttsVoiceZh' : 'ttsVoice')
  return (
    (wanted && voices.find((v) => v.voiceURI === wanted || v.name === wanted)) ||
    voices.find((v) => v.lang?.toLowerCase() === lang.toLowerCase()) ||
    voices[0] ||
    null
  )
}

async function speechRequest(route, body, signal, scope = shelfId) {
  const res = await fetch('/api/tts' + route, {
    method: 'POST',
    headers: shelfHeaders(scope),
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    checkPairing(res)
    const msg = await res.json().catch(() => ({}))
    throw Error(msg.error || '语音服务暂时不可用')
  }
  return res
}

async function requestServerTTS(text, lang, speed, bookId, signal, options = {}) {
  const { config, scope, ...extra } = options
  const res = await speechRequest(
    config ? '/preview' : '',
    { text, lang, speed, bookId, config, ...extra },
    signal,
    scope,
  )
  if (res.headers.get('X-Audio-Cache') === 'unsaved') notice('音频可以播放，但未能存入书库。')
  const blob = await res.blob()
  blob.playbackRate = Number(res.headers.get('X-Playback-Rate')) || 1
  return blob
}

// 只在本机处理播放副本，调整强度时不请求重新合成，也不影响已保存的整本音频。
let speechDecoder, toneFallbackShown = false
async function expressAudio(blob, lang, signal) {
  const strength = state.intensity ?? 50
  if (strength === 50 || signal.aborted) return blob
  try {
    speechDecoder ??= new OfflineAudioContext(1, 1, 24000)
    const decoded = await speechDecoder.decodeAudioData(await blob.arrayBuffer())
    signal.throwIfAborted()
    const samples = decoded.getChannelData(0).slice()
    for (let ch=1; ch<decoded.numberOfChannels; ch++) {
      const other = decoded.getChannelData(ch)
      for (let i=0; i<samples.length; i++) samples[i] += (other[i]-samples[i])/(ch+1)
    }
    const task = new Worker('/intonation.mjs', {type:'module'})
    let cancel
    try {
      const pcm = await new Promise((resolve, reject) => {
        cancel = () => reject(signal.reason)
        signal.addEventListener('abort',cancel,{once:true})
        task.onmessage = e => resolve(e.data)
        task.onerror = task.onmessageerror = reject
        task.postMessage({ samples, intensity:strength, chinese:lang.startsWith('zh') },[samples.buffer])
      })
      return new Blob([pcm],{type:'audio/wav'})
    } finally {
      signal.removeEventListener('abort',cancel)
      task.terminate()
    }
  } catch (err) {
    if (signal.aborted) throw err
    if (!toneFallbackShown) notice('当前设备无法调整语气，已播放原声。')
    toneFallbackShown = true
    return blob
  }
}

function stopPreview() {
  const item = previewAudio
  if (!item) return
  previewAudio = null
  item.controller.abort()
  if (item.utter) {
    item.utter.onend = item.utter.onerror = null
    window.speechSynthesis?.cancel()
  }
  if (item.audio) {
    item.audio.onended = item.audio.onerror = null
    item.audio.pause()
    URL.revokeObjectURL(item.audio.src)
  }
  item.button.innerHTML = item.original
  item.button.setAttribute('aria-pressed', 'false')
  item.button.classList.remove('playing')
}

function applyDeviceTone(utterance, speed, style) {
  const rate = ttsState.styles?.[style]?.rate || 1
  utterance.rate = stateTools.speechRate(Number(speed) || 0.87, rate)
  // 系统语音没有可编辑的音频流。按句型调节音调，保留系统自己的发音。
  const base = style === 'playful' ? 1.12 : style === 'bedtime' ? .92 : 1
  const emphasis = /[?!？！]/.test(utterance.text) ? .14 : .065
  utterance.pitch = base + emphasis * ((state.intensity ?? 50) - 50) / 50
}

async function audition(button, lang, config, say, samples) {
  const toggle = previewAudio?.button === button
  stopPreview()
  if (toggle) return
  stopSound()
  const cn = lang === 'zh-CN'
  const speed = state.speed
  const item = { button, original: button.innerHTML, controller: new AbortController() }
  previewAudio = item
  const finish = (error) => {
    if (previewAudio !== item) return
    stopPreview()
    if (error) say(error, 'bad')
  }
  const playing = () => {
    button.innerHTML = icon('Stop', 15) + '停止'
  }
  say('')
  button.setAttribute('aria-pressed', 'true')
  button.classList.add('playing')
  button.innerHTML = '<i class="dotSpin"></i>停止'
  try {
    if (config.provider === 'system') {
      if (!window.speechSynthesis) throw Error('设备不支持朗读。')
      const sample = ttsState.samples?.[cn ? 'zh' : 'en'] || (cn ? '我们一起读故事吧。' : "Let's read a story together.")
      const u = (item.utter = new SpeechSynthesisUtterance(sample))
      const voice = pickBestSystemVoice(lang, cn ? config.voiceZh : config.voice)
      if (voice) u.voice = voice
      u.lang = voice?.lang || lang
      applyDeviceTone(u, speed, config.style)
      u.onend = () => finish()
      u.onerror = () => finish('设备未能播放，请检查系统语音包。')
      playing()
      speechSynthesis.speak(u)
      return
    }
    // 千问每次采样会有差异。比较语速和语气时始终用同一段示例录音。
    const key = config.provider === 'qwen' ? [lang,cn ? config.voiceZh : config.voice,config.style].join('/') : ''
    const cached = key && samples?.get(key)
    const signal = item.controller.signal
    const blob = cached || await requestServerTTS('', lang, speed, '', signal, { config })
    if (previewAudio !== item) return
    if (key && !cached) samples?.set(key,blob)
    const adjusted = await expressAudio(blob,lang,signal)
    if (previewAudio !== item) return
    const audio = (item.audio = new Audio(URL.createObjectURL(adjusted)))
    audio.playbackRate = cached ? stateTools.speechRate(speed, ttsState.styles?.[config.style]?.rate) : blob.playbackRate
    audio.onended = () => finish()
    audio.onerror = () => finish('音频无法播放，请换一个音色。')
    playing()
    await audio.play()
  } catch (e) {
    finish(e.message || '试听未完成，请重试。')
  }
}

const voiceServiceName = (id, name) => id === 'custom' ? '自定义朗读服务' : name

// 速度和语气在绘本馆中即时保存。完整语音设置与陪读浮层共用这两个控件。
const speedPresets = [.7, .87, 1, 1.15, 1.25, 1.5]
const tempoText = value => `${Number(value.toFixed(2))}×`

function tuningPanel() {
  const range = (key, title, min, max, step, minus, plus, ticks) => {
    const value = key === 'speed' ? tempoText(state.speed) : state.intensity
    const button = (direction, symbol, name) => `<button type="button" class="tune-step" data-adjust="${direction}" aria-label="${name}" title="${name}">${icon(symbol,16)}</button>`
    return `<div class="tune-range" data-tuning="${key}">
      <div class="tune-heading"><label for="${key}Select">${title}</label>
        <output for="${key}Select">${value}</output></div>
      <div class="tune-track">
        ${button(-1,'Minus',minus)}
        <input type="range" id="${key}Select" min="${min}" max="${max}" step="${step}" value="${state[key]}">
        ${button(1,'Plus',plus)}
      </div>
      <div class="tune-ticks">${ticks.map(([n,name])=>
        `<button type="button" data-preset="${n}" aria-pressed="${n===state[key]}">${name}</button>`
      ).join('')}</div>
    </div>`
  }
  const {min,max,step} = stateTools.speedRange
  return `<div class="tuning-panel">
    ${range('speed','朗读语速',min,max,step,'减慢 0.01 倍','加快 0.01 倍',speedPresets.map(n=>[n,tempoText(n)]))}
    ${range('intensity','语气强度',0,100,5,'减弱语气','增强语气',[[0,'更克制'],[50,'原声'],[100,'更生动']])}
  </div>`
}

function showTuning() {
  for (const el of document.querySelectorAll('[data-tuning]')) {
    const key = el.dataset.tuning
    const n = state[key]
    const slider = el.querySelector('input')
    const value = key === 'speed' ? tempoText(n) : String(n)
    slider.value = String(n)
    slider.setAttribute('aria-valuetext', key === 'speed' ? `${n} 倍` : n === 50 ? '50，原声' : `${n}，${n<50?'更克制':'更生动'}`)
    slider.style.setProperty('--fill', `${(n-slider.min)/(slider.max-slider.min)*100}%`)
    el.querySelector('output').textContent = value
    el.querySelector('[data-adjust="-1"]').disabled = n <= +slider.min
    el.querySelector('[data-adjust="1"]').disabled = n >= +slider.max
    for (const b of el.querySelectorAll('[data-preset]')) b.setAttribute('aria-pressed',String(+b.dataset.preset===n))
  }
  for (const b of document.querySelectorAll('.tempo')) {
    b.textContent = tempoText(state.speed)
    b.title = `${b.textContent}，调整语速和语气`
    b.setAttribute('aria-label', b.title)
  }
}

function setTuning(key,value,immediate=true) {
  if (key === 'speed' && stateTools.validSpeed(value)) state.speed = Math.round(value*100)/100
  else if (key === 'intensity' && stateTools.validIntensity(value)) state.intensity=value
  else return
  showTuning()
  if (key === 'speed' && view === 'read' && audioEl?.rateForSpeed)
    audioEl.playbackRate = audioEl.rateForSpeed(state.speed)
  save(immediate)
}

function bindTuning(onChange) {
  showTuning()
  for (const row of document.querySelectorAll('[data-tuning]')) {
    const slider = row.querySelector('input')
    const key = row.dataset.tuning
    const update = (value,immediate) => {
      stopPreview()
      setTuning(key,value,immediate)
      onChange?.()
    }
    slider.oninput = () => update(+slider.value,false)
    slider.onchange = () => update(+slider.value,true)
    for (const b of row.querySelectorAll('button')) {
      b.onclick = () => {
        if (b.dataset.preset) slider.value = b.dataset.preset
        else if (+b.dataset.adjust < 0) slider.stepDown()
        else slider.stepUp()
        update(+slider.value,true)
      }
    }
  }
}

function openTempo() {
  popup('tempo','语速和语气',tuningPanel())
  bindTuning()
}
function setupSpeechSettings(local) {
  const pane = $('#stab-audio')
  const samples = new Map()
  let poll,
    disposed = false,
    style = ttsState.style || 'natural'
  const engines = ttsState.providers.filter(
    (p) => ttsState.packs?.[p.id]?.supported !== false || p.id === ttsState.provider,
  )
  const device = `<div id="sysVoiceWrap" class="voicePair">
    <div>${label('设备英语音色', '<select id="sysVoiceSelect" aria-describedby="sysVoiceHint"></select>')}
    <small class="sub" id="sysVoiceHint" hidden></small></div>
    <div>${label('设备中文音色', '<select id="sysVoiceZh" aria-describedby="sysVoiceZhHint"></select>')}
    <small class="sub" id="sysVoiceZhHint" hidden></small></div></div>`
  const canListen = !!window.speechSynthesis?.speak && typeof SpeechSynthesisUtterance === 'function'
  const previews = `<button type="button" class="chip" id="ttsTestBtn">${icon('Volume2', 15)}试听英文</button>
    <button type="button" class="chip" id="ttsTestZh">${icon('Volume2', 15)}试听中文</button>`
  const initial = { speed:state.speed, intensity:state.intensity, style, voice:deviceVoice('ttsVoice') || '', voiceZh:deviceVoice('ttsVoiceZh') || '' }
  const appearance = `<div class="voiceAppearance">
    ${label(
      '外观',
      '<select id="themeSelect">' +
        opt(
          [
            ['auto', '跟随系统'],
            ['light', '浅色'],
            ['dark', '深色'],
          ],
          state.theme,
        ) +
        '</select>',
    )}
  </div>`
  pane.innerHTML =
    local && engines.length
      ? `<div class="voiceEditor">
    ${label(
      '朗读服务',
      '<select id="ttsProvider">' +
        opt(
          engines.map((p) => [p.id, voiceServiceName(p.id, p.name)]),
          ttsState.provider,
        ) +
        '</select>',
    )}
    <p class="sub" id="voiceNote"></p>
    <div id="voiceInstaller" hidden></div>
    <div id="ttsConfigArea"></div>${device}
    <div class="voiceModes" role="group" aria-label="朗读风格">
      ${Object.entries(ttsState.styles || {})
        .map(
          ([id, item]) =>
            `<button type="button" data-tone="${id}" aria-pressed="${id === style}">${esc(item.label)}</button>`,
        )
        .join('')}
    </div>
    ${tuningPanel()}
    <div id="ttsStatus" role="status"></div>
    <div class="voiceFooter">
      ${previews}
      <button type="button" class="chip" id="undoVoice" hidden>撤销调整</button>
      <button type="button" class="primary" id="ttsSaveBtn">应用朗读服务</button>
    </div></div>${appearance}`
      : `<p class="sub">${local ? '未能获取朗读服务，请重新打开设置。' : ttsState.provider === 'system'
        ? (canListen ? '这里选择的音色只用于这台设备。' : '当前浏览器不支持设备朗读，请用系统浏览器打开，或在电脑上准备整本音频。')
        : '优先使用电脑上的' + esc(voiceServiceName(ttsState.provider, ttsState.name)) + '。' + (canListen ? '下方可试听这台设备的备用音色。' : '')}</p>
        ${canListen ? device : ''}${tuningPanel()}
        ${canListen ? '<div class="voiceFooter devicePreview">' + previews + '</div><div id="ttsStatus" role="status"></div>' : ''}
        ${appearance}
        ${local ? '' : '<p class="companionHelp">' + icon('Monitor', 18) + '<span>在电脑上选择备课助手并生成讲稿。手机和平板无需安装助手，保持电脑开启即可陪读。</span></p>'}`
  refreshVoiceOptions()
  $('#themeSelect').onchange = (e) => {
    state.theme = e.target.value
    document.documentElement.dataset.theme = state.theme
    save()
  }
  if (!local || !engines.length) {
    bindTuning()
    if (!canListen) return
    speechPaneCleanup = stopPreview
    const status = $('#ttsStatus')
    const preview = (button, lang) => audition(button, lang, {
      provider: 'system', style, voice: $('#sysVoiceSelect').value, voiceZh: $('#sysVoiceZh').value,
    }, (msg, cls = '') => { status.textContent = msg; status.className = cls })
    $('#ttsTestBtn').onclick = e => preview(e.currentTarget, 'en-US')
    $('#ttsTestZh').onclick = e => preview(e.currentTarget, 'zh-CN')
    for (const [id, key] of [
      ['#sysVoiceSelect', 'ttsVoice'],
      ['#sysVoiceZh', 'ttsVoiceZh'],
    ]) {
      $(id).addEventListener('change', (e) => {
        stopPreview()
        status.textContent = ''
        if (!local) return rememberCompanionVoice(key, e.target.value)
        state[key] = e.target.value
        save()
      })
    }
    return
  }
  const select = $('#ttsProvider'),
    area = $('#ttsConfigArea'),
    status = $('#ttsStatus')
  const install = $('#voiceInstaller'),
    saveButton = $('#ttsSaveBtn')
  const undoButton = $('#undoVoice')
  const isDevice = () => select.value === 'system' && ttsState.provider === 'system'
  bindTuning(updateUndo)
  const playEnglish = $('#ttsTestBtn'),
    playChinese = $('#ttsTestZh')
  const say = (msg, cls = '') => {
    status.textContent = msg
    status.className = cls
  }
  speechPaneCleanup = () => {
    disposed = true
    clearTimeout(poll)
    stopPreview()
  }
  function displayPack() {
    clearTimeout(poll)
    const id = select.value,
      pack = ttsState.packs?.[id]
    const needed = !!pack && !pack.installed
    saveButton.disabled = playEnglish.disabled = playChinese.disabled = needed
    install.hidden = !needed
    if (!needed) return
    if (!pack.supported) {
      install.textContent = '此语音包需要 Apple 芯片的 Mac。请选择其他朗读服务。'
      return
    }
    const message =
      pack.error ||
      pack.message ||
      (id === 'qwen' ? '首次安装请预留 4.5 GB 空间。' : '首次使用需准备在线朗读组件。')
    const pct = pack.total ? Math.floor((pack.downloaded / pack.total) * 100) : null
    install.innerHTML = `<div role="status">${esc(message)}${pct == null ? '' : ' · ' + pct + '%'}
      ${pack.running ? '<progress ' + (pct == null ? '' : 'value="' + pct + '"') + ' max="100"></progress>' : ''}</div>
      <button type="button" class="chip">${icon(pack.running ? 'Pause' : 'Download', 15)}
      ${pack.running ? '暂停' : pack.error || pack.message ? '继续下载' : id === 'qwen' ? '下载语音包' : '准备组件'}</button>`
    install.querySelector('button').onclick = async (e) => {
      e.currentTarget.disabled = true
      clearTimeout(poll)
      try {
        const res = await speechRequest('/setup', { provider: id, cancel: pack.running })
        ttsState.packs = await res.json()
        if (!disposed) displayPack()
      } catch (err) {
        say(err.message, 'bad')
        if (!disposed) displayPack()
      }
    }
    if (pack.running)
      poll = setTimeout(async () => {
        try {
          const res = await fetch('/api/tts/status')
          if (!res.ok) throw Error()
          ttsState.packs = (await res.json()).packs
          if (disposed || select.value !== id) return
          if (ttsState.packs[id].installed) say('已准备好，请试听并应用朗读服务。', 'good')
          displayPack()
        } catch {
          if (!disposed) say('进度更新中断，请重新打开设置。', 'bad')
        }
      }, 1100)
  }
  function field(meta, zh, same) {
    const custom = !meta.managed && meta.id !== 'mimo'
    const choices = meta.voices
      .filter((v) => meta.id === 'custom' || meta.id === 'openai' || v.lang.startsWith(zh ? 'zh' : 'en'))
      .map((v) => [v.id, v.label])
    const current = same ? (zh ? ttsState.voiceZh : ttsState.voice) : ''
    const title = zh ? '中文音色' : '英文音色'
    const value = current || choices[0]?.[0] || ''
    const manual = custom && (!choices.length || !choices.some((v) => v[0] === value))
    const suffix = zh ? 'Zh' : ''
    const input = `<input id="ttsVoiceManual${suffix}" aria-label="${title} ID" placeholder="输入音色 ID" maxlength="120" value="${esc(current)}" ${manual ? '' : 'hidden'}>`
    if (!choices.length) return label(title + ' ID', input)
    if (custom) choices.push(['__custom__', '手动填写…'])
    return (
      '<div>' +
      label(
        title,
        '<select id="ttsVoicePick' +
          suffix +
          '">' +
          opt(choices, manual ? '__custom__' : value) +
          '</select>',
      ) +
      (custom ? input : '') +
      '</div>'
    )
  }
  function draw() {
    stopPreview()
    say('')
    const id = select.value,
      meta = engines.find((p) => p.id === id),
      same = id === ttsState.provider
    const system = id === 'system'
    $('#sysVoiceWrap').hidden = !system
    saveButton.hidden = isDevice()
    updateUndo()
    updateTones()
    const missing = meta.requiresKey && (!same || !ttsState.ready)
    const advanced = meta.requiresKey || id === 'custom'
    $('#voiceNote').textContent = isDevice() ? '音色、朗读风格、语速和语气自动保存。' :
      advanced ? (missing ? '请先打开高级设置连接此服务。已有音频仍可播放。' : '') +
        '朗读文字将交给' + voiceServiceName(id, meta.name) + '处理，可能消耗账号额度。' :
      (ttsState.packs?.[id]?.installed && id === 'qwen'
        ? '已准备好。文字在本机合成，断网也能用。'
        : meta.note)
    const input = (title, selector, placeholder, value = '', type = 'text') =>
      label(
        title,
        `<input id="${selector}" type="${type}" autocomplete="off" placeholder="${esc(placeholder)}" value="${esc(value)}">`,
      )
    const key =
      meta.requiresKey || id === 'custom'
        ? input(
            id === 'custom' ? 'API Key（可选）' : 'API Key',
            'ttsKey',
            same && ttsState.hasKey ? '留空沿用当前密钥' : '仅本次运行有效',
            '',
            'password',
          )
        : ''
    const region =
      id === 'azure' ? input('服务区域', 'ttsRegion', '例如 eastasia', same ? ttsState.region : '') : ''
    const model = ['custom', 'openai'].includes(id)
      ? input('语音模型', 'ttsModel', '模型名称', same ? ttsState.model : meta.models[0])
      : ''
    const url =
      id === 'custom'
        ? input(
            '语音接口地址',
            'ttsEndpoint',
            'http://127.0.0.1:8880/v1/audio/speech',
            same ? ttsState.endpoint : '',
          )
        : ''
    const voices = system ? '' : '<div class="voicePair">' + field(meta, false, same) + field(meta, true, same) + '</div>'
    const manualVoices = !meta.voices.length
    area.innerHTML = (advanced ? '<details class="voiceAdvanced"><summary>高级设置</summary><div><p class="sub">' +
      esc(meta.note) + '</p>' + url + '<div class="' + (region || model ? 'voicePair' : '') + '">' +
      region + model + key + '</div>' + (manualVoices ? voices : '') + '</div></details>' : '') +
      (manualVoices ? '' : voices)
    for (const suffix of ['', 'Zh']) {
      const picker = $('#ttsVoicePick' + suffix),
        manual = $('#ttsVoiceManual' + suffix)
      if (picker && manual)
        picker.onchange = () => {
          manual.hidden = picker.value !== '__custom__'
        }
    }
    displayPack()
  }
  const read = (id) => $(id)?.value?.trim() || ''
  function payload() {
    const voice = (suffix) => {
      if (select.value === 'system') return read(suffix ? '#sysVoiceZh' : '#sysVoiceSelect')
      const option = read('#ttsVoicePick' + suffix)
      return option && option !== '__custom__' ? option : read('#ttsVoiceManual' + suffix)
    }
    return {
      provider: select.value,
      voice: voice(''),
      voiceZh: voice('Zh'),
      style,
      region: read('#ttsRegion'),
      key: read('#ttsKey'),
      model: read('#ttsModel'),
      endpoint: read('#ttsEndpoint'),
    }
  }
  function updateTones() {
    pane.querySelectorAll('[data-tone]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tone === style)))
  }
  function updateUndo() {
    const changed = isDevice() && (style !== initial.style ||
      (deviceVoice('ttsVoice') || '') !== initial.voice || (deviceVoice('ttsVoiceZh') || '') !== initial.voiceZh)
    undoButton.hidden = !changed && state.speed === initial.speed && state.intensity === initial.intensity
    undoButton.textContent = isDevice() ? '撤销调整' : '撤销微调'
  }
  let savedTone = initial.style
  function writeDeviceStyle() {
    if (style === ttsState.style) return
    const data = payload()
    ttsState.style = style
    // 按点按顺序写入。旧请求的结果不覆盖新选择，最后一次失败时恢复到已确认的风格。
    const write = Promise.resolve(deviceStyleWrite).then(async () => {
      const response = await speechRequest('/config', data)
      const saved = await response.json()
      savedTone = saved.style
      ttsState = { ...saved, style:ttsState.style }
    }).catch(async () => {
      const status = await fetch('/api/tts/status').then(r => r.ok ? r.json() : null).catch(() => null)
      if (status) savedTone = status.style
      if (write !== deviceStyleWrite) return
      ttsState = status || { ...ttsState, style:savedTone }
      if (!disposed && isDevice()) {
        style = savedTone
        updateTones()
        updateUndo()
      }
      if (savedTone !== data.style) notice('朗读风格未能保存，请重试。')
    }).finally(() => {
      if (write === deviceStyleWrite) deviceStyleWrite = null
    })
    deviceStyleWrite = write
  }
  async function saveDevice(onlyTuning = false) {
    stopPreview()
    if (!onlyTuning && !isDevice()) {
      modalDirty = true
      say('点「应用朗读服务」后生效。')
      return
    }
    if (!onlyTuning) {
      for (const [id, key] of [['#sysVoiceSelect','ttsVoice'], ['#sysVoiceZh','ttsVoiceZh']]) {
        const value = $(id).dataset.pending
        if (value != null) state[key] = value
      }
      writeDeviceStyle()
    }
    updateUndo()
    const [ok] = await Promise.all([save(true), deviceStyleWrite])
    if (!disposed && !ok) say('未能保存设备偏好，请重试。', 'bad')
    return ok
  }
  undoButton.onclick = async () => {
    state.speed = initial.speed
    state.intensity = initial.intensity
    showTuning()
    const device = isDevice()
    if (device) {
      style = initial.style
      updateTones()
      for (const [id, value] of [['#sysVoiceSelect',initial.voice], ['#sysVoiceZh',initial.voiceZh]]) {
        $(id).dataset.pending = value
        $(id).value = value
      }
    }
    const ok = await saveDevice(!device)
    if (ok && !disposed && undoButton.hidden && device === isDevice() && (!device || savedTone === initial.style))
      say(device ? '已恢复本次调整前的设置。' : '已恢复原来的语速和语气。')
  }
  select.onchange = () => {
    style = ttsState.style || 'natural'
    modalDirty = select.value !== ttsState.provider
    draw()
  }
  for (const id of ['#sysVoiceSelect','#sysVoiceZh']) {
    $(id).addEventListener('change', e => {
      e.target.dataset.pending = e.target.value
      saveDevice()
    })
  }
  pane.addEventListener('input', e => {
    stopPreview()
    if (area.contains(e.target)) modalDirty = true
    say('')
  })
  pane.querySelectorAll('[data-tone]').forEach(el => {
    el.onclick = () => {
      if (style === el.dataset.tone) return
      style = el.dataset.tone
      updateTones()
      saveDevice()
    }
  })
  function needsConnection() {
    const details = area.querySelector('.voiceAdvanced')
    if (!details || details.open) return false
    const meta = engines.find(p => p.id === select.value)
    const missing = (meta.requiresKey && !(select.value === ttsState.provider && ttsState.hasKey) && !read('#ttsKey')) ||
      (select.value === 'custom' && !read('#ttsEndpoint')) || (select.value === 'azure' && !read('#ttsRegion'))
    if (!missing) return false
    details.open = true
    details.querySelector('input:not([hidden])')?.focus()
    say('请先完成朗读服务的连接设置。')
    return true
  }
  playEnglish.onclick = () => { if (!needsConnection()) return audition(playEnglish, 'en-US', payload(), say, samples) }
  playChinese.onclick = () => { if (!needsConnection()) return audition(playChinese, 'zh-CN', payload(), say, samples) }
  saveButton.onclick = async () => {
    if (needsConnection()) return
    stopPreview()
    const data = payload()
    saveButton.disabled = true
    const form = $('#dialogform')
    form.inert = true
    try {
      await deviceStyleWrite
      const r = await speechRequest('/config', data)
      ttsState = await r.json()
      modalDirty = false
      savedTone = ttsState.style
      let voiceSaved = true
      if (data.provider === 'system') {
        state.ttsVoice = data.voice
        state.ttsVoiceZh = data.voiceZh
        voiceSaved = await save(true)
      }
      if (!disposed) {
        Object.assign(initial, { style, voice:state.ttsVoice, voiceZh:state.ttsVoiceZh })
        draw()
        if (voiceSaved) say('已启用' + voiceServiceName(ttsState.provider, ttsState.name), 'good')
        else say('已切换到设备语音，但音色还没保存。请关闭设置后重试保存。', 'bad')
      }
    } catch (err) {
      say(err.message, 'bad')
    } finally {
      form.inert = false
      if (!disposed) displayPack()
    }
  }
  draw()
}

// 单句、整页连读、整本预生成共用同一份书页清单。重做只覆盖本页的那一行。
function narrationPage(i, b, withBridge = true, withNotes = false) {
  const p = page(i, b),
    lines = [],
    prefix = pageKey(i, b) + ':'
  const add = (role, label, text, lang) => {
    if (!text?.trim()) return
    lines.push({
      page: i,
      role,
      label,
      unit: prefix + role,
      text: text.trim(),
      lang: lang || detectTextLang(text),
    })
  }
  stateTools.scriptLines(p.line?.trim() || p.original).forEach((line, j) => {
    add('line' + j, '讲稿', line)
    const zh = p.coach?.lines?.[j]?.zh
    if (withNotes && stateTools.translationFor(line, zh)) add('zh' + j, '释义', zh, 'zh-CN')
  })
  if (withBridge) add('bridge', '翻页', p.bridge)
  if (withNotes) {
    add('how', '讲法', p.coach?.how, 'zh-CN')
    add('hint', '提示', p.hint, 'zh-CN')
  }
  return lines
}

function speechUnit(id) {
  if (/^[wr]line\d+$/.test(id)) return pageKey() + ':' + id.slice(1)
  if (/^(bridge|how|hint|zh\d+)$/.test(id)) return pageKey() + ':' + id
  return ''
}

function unitButton(id, text, title) {
  return text
    ? btn(
        'speakline:' + id,
        icon('Volume2', 14),
        'unitVoice',
        title + '，' + text,
        'data-text="' + esc(text) + '" data-lang="zh-CN" aria-pressed="false"',
      )
    : ''
}

function highlightSpokenLine(role = '') {
  document.querySelectorAll('.currentNarration').forEach((el) => {
    el.classList.remove('currentNarration')
    el.removeAttribute('aria-current')
  })
  if (!role) return
  if (view === 'read') {
    syncCaption(role)
    return
  }
  const key = role === 'bridge' ? role : 'w' + role
  const el = $('[data-do="speakline:' + key + '"]')
  if (el) {
    el.classList.add('currentNarration')
    el.setAttribute('aria-current', 'true')
    if (!modal.open) el.closest('.pair')?.scrollIntoView({ block: 'nearest' })
  }
}

async function speak(id, customText = null, customLang = null, rate = state.speed, source = {}) {
  const same = speakId === id && continuous === Boolean(source.continuous)
  stopSound()
  if (same) return
  const p = page()
  const text = customText ?? (id.startsWith('detail') ? p.details[+id.slice(6)]?.[1] : p[id])
  const fallback = id === 'original' && book.lang === '中文' ? 'zh-CN' : 'en-US'
  const items =
    id === 'all' && customText == null
      ? narrationPage(idx, book, view === 'read').slice(source.start || 0)
      : text?.trim()
        ? [{ text, lang: customLang || detectTextLang(text, fallback), unit: source.unit || speechUnit(id) }]
        : []
  if (!items.length) return notice('先为这一页写一段讲稿')
  if (view === 'read' && !modal.open) $('#toast').classList.remove('visible')
  const controller = (ttsAbort = new AbortController())
  const { signal } = controller
  const scope = shelfId,
    bookId = source.bookId ?? book.id
  // 预习慢听复用原书的发音，避免再请求服务和覆盖重做的句子。
  const recordedRate = source.recordedRate || rate
  const liveRate = () => view === 'read' && !source.recordedRate ? state.speed : rate
  const { style = 'natural', provider: engine, revision, requiresKey, ready } = ttsState
  const device = engine === 'system'
  let current = 0,
    nextAudio = null
  const load = (row) =>
    requestServerTTS(row.text, row.lang, recordedRate, bookId, signal, { unit: row.unit, scope, revision })
  continuous = Boolean(source.continuous)
  speakId = id
  updatePlay()
  // 老版整页朗读只保存一个文件。重启后未填密钥时，保留这类书的离线回放。
  if (id === 'all' && !source.start && requiresKey && !ready && items.length > 1 && items.length < 120 && provider.isLocal) {
    const joined = [p.line, view === 'read' && p.bridge].filter(Boolean).join('\n')
    if (joined && joined.length <= 4000) {
      const old = { text: joined, lang: detectTextLang(joined) }
      try {
        const res = await speechRequest(
          '/check',
          { bookId, revision, items: [old, ...items].map((row) => ({ ...row, speed: rate })) },
          signal,
          scope,
        )
        const {
          found: [pageHit, ...lines],
        } = await res.json()
        if (pageHit && !lines.some(Boolean)) items.splice(0, items.length, old)
      } catch {
        /* 仍可逐句朗读。 */
      }
      if (signal.aborted) return
    }
  }
  const finishLine = () => {
    if (signal.aborted) return
    if (audioUrl) URL.revokeObjectURL(audioUrl)
    audioUrl = ''
    audioEl = null
    utter = null
    if (++current === items.length) {
      ttsAbort = null
      return onSpeechComplete(id)
    }
    const gap = { natural: 180, playful: 250, bedtime: 500, repeat: 1600 }[style] || 180
    autoReadTimer = setTimeout(() => {
      autoReadTimer = null
      if (!signal.aborted) play()
    }, gap)
  }
  function useDevice(item) {
    if (signal.aborted) return
    if (!window.speechSynthesis?.speak || typeof SpeechSynthesisUtterance !== 'function') {
      stopSound()
      return notice('当前浏览器不支持设备朗读')
    }
    const choice = pickBestSystemVoice(item.lang, undefined, engine === 'qwen')
    if (engine === 'qwen' && !choice) {
      stopSound()
      return notice('千问合成失败，设备也没有可用的本地音色。请重试或切换朗读服务。')
    }
    const next = (utter = new SpeechSynthesisUtterance(item.text))
    if (choice) next.voice = choice
    next.lang = choice?.lang || item.lang
    applyDeviceTone(next, liveRate(), style)
    next.onend = finishLine
    next.onerror = () => {
      if (!signal.aborted) {
        stopSound()
        notice('请检查设备语音设置。')
      }
    }
    speechSynthesis.speak(next)
  }
  async function play() {
    const item = items[current]
    if (id === 'all') highlightSpokenLine(item.role)
    if (device) return useDevice(item)
    let failed = false
    function fallbackToDevice(message) {
      if (failed || signal.aborted) return
      failed = true
      if (audioEl) {
        audioEl.onended = audioEl.onerror = null
        audioEl.pause()
        audioEl = null
      }
      if (audioUrl) URL.revokeObjectURL(audioUrl)
      audioUrl = ''
      notice((message || '音频无法播放') + ' 正在使用设备语音。')
      useDevice(item)
    }
    try {
      const buffered = nextAudio
      nextAudio = null
      const blob = buffered ? await buffered : await load(item)
      if (blob instanceof Error) throw blob
      if (signal.aborted) return
      const adjusted = await expressAudio(blob,item.lang,signal)
      if (signal.aborted) return
      audioUrl = URL.createObjectURL(adjusted)
      const player = (audioEl = new Audio(audioUrl))
      // 部分服务把语速直接合成在录音里，另一些交给播放器。按实际倍率的比值调节二者。
      const multiplier = ttsState.styles?.[style]?.rate
      const original = stateTools.speechRate(recordedRate, multiplier)
      const base = blob.playbackRate || 1
      player.rateForSpeed = speed => base * stateTools.speechRate(speed, multiplier) / original
      player.playbackRate = player.rateForSpeed(liveRate())
      player.onended = finishLine
      player.onerror = () => fallbackToDevice()
      await player.play()
      // 连读只预取紧接着的一句。切换书页、停止或关闭窗口都会取消。
      if (!signal.aborted && !failed && items[current + 1]) {
        nextAudio = load(items[current + 1]).catch((error) => error)
      }
    } catch (err) {
      fallbackToDevice(err.message)
    }
  }
  return play()
}

function updateBookPlay() {
  document.querySelectorAll('[data-book-unit]').forEach((button) => {
    const active = speakId === 'bookLine' + button.dataset.bookUnit
    button.setAttribute('aria-pressed', String(active))
    button.classList.toggle('playing', active)
    const svg = button.querySelector('svg')
    if (svg) svg.innerHTML = glyphs[active ? 'Stop' : 'Volume2']
    button.setAttribute('aria-label', (active ? '停止朗读，' : '朗读') + button.dataset.label)
  })
}

let stopBookAudio = null
async function openBookAudio(at = idx, withNotes = false) {
  stopSound()
  const b = book,
    scope = shelfId
  await ttsStatusRequest
  if (!provider.isLocal || b !== book || scope !== shelfId) return
  const first = b.pages.findIndex((_,i) => hasScript(page(i,b)))
  if (first < 0) {
    popup('bookAudio', '提前生成整本音频',
      '<p>这本书还没有讲稿。写好讲稿后，就可以朗读或生成音频。</p><div class="row wrapRow">' +
      primary('edit', '手写本页', 'SquarePen') + btn('plan:' + books.indexOf(b), '生成整本讲稿', 'chip') + '</div>')
    return
  }
  if (ttsState.provider === 'system') {
    const next = b.pages.findIndex((_,i) => i >= at && hasScript(page(i,b)))
    const start = next < 0 ? first : next
    const listen = primary('listenbook:'+start,
      start === idx ? '从本页连续朗读' : '从第 '+(start+1)+' 页连续朗读', 'Play')
    popup(
      'bookAudio',
      '提前生成整本音频',
      '<p>现在可以用设备语音直接听。如需提前保存音频，请选择支持生成音频的朗读服务。</p><div class="row wrapRow">' +
      listen + btn('settings:audio', '选择朗读服务', 'ghost') + '</div>',
      null,
    )
    return
  }
  let pageChange = 0,
    list = [],
    controller,
    busy = false,
    disposed = false,
    checking = false
  const speed = state.speed,
    revision = ttsState.revision
  const prepared = new Set()
  const localOnly = ttsState.provider === 'qwen'
  popup(
    'bookAudio',
    '提前生成整本音频',
    `<div class="narration">
    <div class="narrationTop">
      <div><strong>${esc(b.name)}</strong><small>${esc(voiceServiceName(ttsState.provider, ttsState.name))} · ${esc(ttsState.styles?.[ttsState.style]?.label || '自然讲述')}</small></div>
      ${ib('settings:audio', 'Settings', '调整朗读设置', 18)}
    </div>
    <div class="voiceOverview">
      <div class="row"><strong id="voiceCount"></strong><span id="voiceTime"></span></div>
      <progress id="voiceProgress" value="0" max="1"></progress>
      <label><input type="checkbox" id="voiceNotes"> 同时准备中文释义和家长提示</label>
      <small id="voiceCost"></small>
      <button type="button" class="primary" id="startAudio" disabled>检查已保存的语音…</button>
      <div id="audioMessage" role="status"></div>
    </div>
    <div class="narrationPages">
      <button type="button" id="audioPrev" aria-label="上一页">${icon('ChevronLeft', 18)}</button>
      <select id="audioPage" aria-label="查看书页">${opt(
        b.pages.map((_, i) => [i, '第 ' + (i + 1) + ' 页 · ' + (page(i, b).title || '讲稿')]),
        at,
      )}</select>
      <button type="button" id="audioNext" aria-label="下一页">${icon('ChevronRight', 18)}</button>
    </div>
    <div id="audioSentences"></div>
  </div>`,
    null,
    true,
  )
  const start = $('#startAudio'),
    notes = $('#voiceNotes'),
    choices = $('#audioPage')
  const message = $('#audioMessage')
  function say(text, bad = false) {
    message.textContent = text
    message.classList.toggle('bad', bad)
  }
  stopBookAudio = () => {
    disposed = true
    controller?.abort()
    stopSound()
  }
  function renderLines() {
    choices.value = String(at)
    $('#audioPrev').disabled = at === 0
    $('#audioNext').disabled = at === b.pages.length - 1
    const rows = list.filter((r) => r.page === at)
    const box = $('#audioSentences')
    box.innerHTML =
      rows
        .map((row, i) => {
          const exists = prepared.has(row.unit)
          return `<div class="audioSentence">
        <span class="audioRole ${exists ? 'done' : ''}">${exists ? icon('CircleCheck', 14) : ''}${row.label}</span>
        ${exists ? `<button type="button" class="audioPlay" data-audio-play="${i}" data-book-unit="${esc(row.unit)}" data-label="${row.lang === 'zh-CN' ? '中文' : '英文'}，${esc(row.text)}" ${busy ? 'disabled' : ''}>
          ${icon('Volume2', 17)}<span lang="${row.lang}">${esc(row.text)}</span></button>` :
          `<span lang="${row.lang}">${esc(row.text)}</span>`}
        <button type="button" class="chip" data-audio-make="${i}" aria-label="${exists ? '重做' : '生成'}音频，${esc(row.text)}" ${busy || checking ? 'disabled' : ''}>${exists ? '重做' : '生成'}</button>
      </div>`
        })
        .join('') || '<p class="sub">本页还没有可朗读的内容。</p>'
    updateBookPlay()
    box.querySelectorAll('[data-audio-play]').forEach(
      (el) =>
        (el.onclick = () => {
          const row = rows[+el.dataset.audioPlay]
          speak('bookLine' + row.unit, row.text, row.lang, speed, row)
        }),
    )
    box
      .querySelectorAll('[data-audio-make]')
      .forEach((el) => (el.onclick = () => generate([rows[+el.dataset.audioMake]], true)))
  }
  function update() {
    const left = list.length - prepared.size
    $('#voiceCount').textContent = '已准备 ' + prepared.size + ' / ' + list.length + ' 段'
    $('#voiceProgress').max = list.length || 1
    $('#voiceProgress').value = prepared.size
    $('#voiceTime').textContent = b.pages.length + ' 页'
    const characters = list.reduce((n, r) => n + (prepared.has(r.unit) ? 0 : r.text.length), 0)
    $('#voiceCost').textContent = !list.length
      ? '请先准备讲稿。'
      : !left
        ? '已存入本地书库。可以逐句播放或重做。'
        : localOnly
          ? '在这台电脑上合成。关闭会暂停，已完成的内容会保留。'
          : '将向所选服务发送约 ' +
            characters +
            ' 个字符。' +
            (ttsState.provider === 'edge' ? '需要联网。' : '可能消耗服务额度。') +
            ' 已有音频会保留。'
    notes.disabled = busy || checking
    start.disabled = checking || !list.length
    start.textContent = checking
      ? '正在检查已有语音…'
      : busy
        ? '暂停生成'
        : !list.length
          ? '暂无讲稿'
          : !left
            ? '开始陪读'
            : prepared.size
              ? '继续生成剩余 ' + left + ' 段'
              : '生成整本音频'
    renderLines()
  }
  const payload = (r) => ({ text: r.text, unit: r.unit, speed, lang: r.lang })
  async function inspect() {
    stopSound()
    controller?.abort()
    controller = new AbortController()
    list = b.pages.flatMap((_, i) => narrationPage(i, b, true, notes.checked))
    prepared.clear()
    say('')
    checking = true
    update()
    try {
      for (let offset = 0; offset < list.length; offset += 80) {
        const part = list.slice(offset, offset + 80)
        const r = await speechRequest(
          '/check',
          { bookId: b.id, revision, items: part.map(payload) },
          controller.signal,
          scope,
        )
        const { found } = await r.json()
        if (disposed) return
        found.forEach((hit, i) => {
          if (hit) prepared.add(part[i].unit)
        })
      }
    } catch (err) {
      if (!disposed) say(err.message, true)
    } finally {
      if (!disposed) {
        checking = false
        update()
      }
    }
  }
  async function generate(rows, single = false) {
    if (busy || checking || !rows.length) return
    stopSound()
    busy = true
    const startedOn = pageChange
    controller = new AbortController()
    const { signal } = controller
    update()
    try {
      for (const row of rows) {
        say('正在合成第 ' + (row.page + 1) + ' 页 · ' + row.label)
        await speechRequest(
          '',
          { bookId: b.id, revision, ...payload(row), prepare: true, force: single && prepared.has(row.unit) },
          signal,
          scope,
        )
        if (disposed || signal.aborted) break
        prepared.add(row.unit)
        update()
      }
      if (disposed) return
      if (signal.aborted) return say('已暂停，完成的语音仍可播放。')
      if (!single) return say('已准备好整本朗读。')
      const r = rows[0]
      // 切换书页后只保存，即使回来也不再自动播放旧请求。
      if (startedOn !== pageChange) return say('已保存第 ' + (r.page + 1) + ' 页的语音。')
      say('已保存，正在播放这段语音。')
      await speak('bookLine' + r.unit, r.text, r.lang, speed, r)
    } catch (err) {
      if (!disposed)
        say(
          signal.aborted ? '已暂停，完成的语音仍可播放。' : err.message + ' 已有语音会保留。',
          !signal.aborted,
        )
    } finally {
      busy = false
      if (!disposed) update()
    }
  }
  start.onclick = () => {
    if (busy) return controller.abort()
    const missing = list.filter((r) => !prepared.has(r.unit))
    if (missing.length) return generate(missing)
    closeModal(true)
    startReading()
  }
  notes.checked = withNotes
  notes.onchange = inspect
  const show = (n) => {
    stopSound()
    pageChange++
    if (!busy) say('')
    at = n
    renderLines()
  }
  choices.onchange = () => show(+choices.value)
  $('#audioPrev').onclick = () => show(at - 1)
  $('#audioNext').onclick = () => show(at + 1)
  await inspect()
}
