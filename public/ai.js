let provider = {
    provider: '',
    model: '',
    name: '选择模型',
    ready: false,
    isLocal: true,
    platform: '',
    shelfPath: '',
  },
  ttsState = {
    provider: 'system',
    name: '设备与浏览器语音（免费免配置）',
    voice: '',
    region: '',
    model: '',
    endpoint: '',
    requiresKey: false,
    hasKey: false,
    ready: true,
    providers: [],
  },
  lanState = { enabled: false, port: 0, pin: '', urls: [], pairUrl: '', qrSvg: '' },
  job = null,
  jobInfo = null,
  preview = null,
  testController = null

const statusRequest = fetch('/api/status')
  .then((r) => r.json())
  .then((data) => {
    provider = { ...provider, ...data }
    refreshBadge()
  })
  .catch(() => {})

const ttsStatusRequest = fetch('/api/tts/status')
  .then((r) => r.json())
  .then((data) => {
    ttsState = { ...ttsState, ...data }
  })
  .catch(() => {})

function providerName() {
  return provider.model ? provider.name + ' · ' + provider.model : '选择模型'
}

function serviceButton() {
  if (!provider.isLocal) {
    return (
      '<span class="lanChip" title="已连接电脑书库，进度与笔记实时同步">' +
      icon('Wifi', 15) +
      '<span>陪读同步中</span></span>'
    )
  }
  return btn(
    'settings:model',
    '<i></i><span>' + esc(provider.model || '选择模型') + '</span>' + icon('ChevronDown', 14),
    'serviceBadge' + (provider.ready ? ' checked' : ''),
    providerName() + ' · ' + (provider.ready ? '已通过识图检测' : '模型设置'),
  )
}

function jobBadge() {
  if (!job || !jobInfo) return ''
  return btn(
    'showjob',
    '<span class="dotSpin" aria-hidden="true"></span><span>备课中 ' +
      Math.round(jobInfo.percent || 0) +
      '%</span>',
    'jobBadge',
    '查看备课进度',
  )
}

function refreshBadge() {
  const button = document.querySelector('.serviceBadge, .lanChip')
  if (button) button.outerHTML = serviceButton()
  refreshJobBadge()
}

function refreshJobBadge() {
  const host = document.getElementById('jobSlot')
  if (host) host.innerHTML = jobBadge()
}

const scopeHint = () =>
  '<p class="sub privacy">' +
  icon('Info', 15) +
  '<span>' +
  esc(providerName()) +
  (provider.provider === 'ollama'
    ? ' 在本机离线处理。'
    : ' 处理书页、讲稿、年龄和英语水平，不发送档案昵称和笔记。') +
  (!provider.ready ? ' 首次使用会先用两张测试图检查识图能力（通过后会记住）。' : '') +
  '</span></p>'

function listSystemVoices() {
  if (!window.speechSynthesis?.getVoices) return []
  const raw = speechSynthesis.getVoices() || []
  const score = (v) => {
    const n = (v.name || '').toLowerCase()
    let s = 0
    if (/natural|online/.test(n)) s += 50
    if (/enhanced|premium|siri/.test(n)) s += 40
    if (/samantha|daniel|serena|karen|moira|tessa|ava|allison|zoe|aria|jenny|sonia|ryan|guy/.test(n)) s += 25
    if (/google/.test(n)) s += 20
    if (/compact|novelty|whisper|albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|wobble|zarvox/.test(n))
      s -= 40
    if (v.lang?.startsWith('en-GB') || v.lang?.startsWith('en-US')) s += 10
    return s
  }
  return raw
    .filter((v) => /^(en|zh)/i.test(v.lang || ''))
    .sort((a, b) => score(b) - score(a) || a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name))
}

function pickBestSystemVoice(lang = 'en-US') {
  const voices = listSystemVoices()
  if (!voices.length) return null
  if (lang.startsWith('en') && state.ttsVoice) {
    const exact = voices.find((v) => v.voiceURI === state.ttsVoice || v.name === state.ttsVoice)
    if (exact) return exact
  }
  const prefix = lang.slice(0, 2).toLowerCase()
  const exactLang = voices.find((v) => v.lang?.toLowerCase() === lang.toLowerCase())
  if (exactLang) return exactLang
  return voices.find((v) => v.lang?.toLowerCase().startsWith(prefix)) || null
}

async function requestServerTTS(text, lang, speed, bookId, signal) {
  const r = await fetch('/api/tts', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, lang, speed, bookId }),
  })
  if (!r.ok) {
    let msg = '语音合成失败'
    try {
      msg = (await r.json()).error || msg
    } catch {}
    throw Error(msg)
  }
  return r.blob()
}

async function settings(initialTab = 'model') {
  await Promise.all([statusRequest, ttsStatusRequest])
  if (modal.open) closeModal(true)
  const localHost = provider.isLocal !== false
  let activeTab = !localHost ? 'audio' : ['model', 'audio', 'library'].includes(initialTab) ? initialTab : 'model'

  const tabItems = localHost
    ? [
        ['model', 'Sparkles', '备课模型'],
        ['audio', 'Volume2', '语音与外观'],
        ['library', 'QrCode', '书库与陪读'],
      ]
    : [['audio', 'Volume2', '语音与外观']]

  popup(
    'settings',
    '工作台设置',
    `<div class="settingsTabs" role="tablist" aria-label="设置分类">${tabItems
      .map(
        ([id, ic, title]) =>
          `<button type="button" role="tab" data-stab="${id}" aria-selected="${id === activeTab}" class="${id === activeTab ? 'on' : ''}">${icon(ic, 16)}<span>${title}</span></button>`,
      )
      .join('')}</div>
     <div id="stab-model" class="stabPane" ${activeTab === 'model' ? '' : 'hidden'}></div>
     <div id="stab-audio" class="stabPane" ${activeTab === 'audio' ? '' : 'hidden'}></div>
     <div id="stab-library" class="stabPane" ${activeTab === 'library' ? '' : 'hidden'}></div>`,
    null,
    true,
  )

  const tabBtns = [...modal.querySelectorAll('[data-stab]')]
  function switchTab(id) {
    activeTab = id
    for (const b of tabBtns) {
      const on = b.dataset.stab === id
      b.classList.toggle('on', on)
      b.setAttribute('aria-selected', String(on))
    }
    for (const pid of ['model', 'audio', 'library']) {
      const el = $('#stab-' + pid)
      if (el) el.hidden = pid !== id
    }
  }
  tabBtns.forEach((b) => (b.onclick = () => switchTab(b.dataset.stab)))

  // ========== Tab 1: 备课模型（仅电脑端） ==========
  if (localHost) {
    const paneModel = $('#stab-model')
    paneModel.innerHTML = `<div class="prefHead"><h3>${icon('Sparkles', 18)}AI 备课模型</h3><button id="rescan" type="button" class="chip">${icon('RefreshCw', 14)}重新检测工具</button></div>
      <div class="sourceTabs" role="tablist" aria-label="模型来源"><button type="button" role="tab" data-source="local" aria-selected="true">${icon('Monitor', 16)}本机工具</button><button type="button" role="tab" data-source="api" aria-selected="false">${icon('LockKeyhole', 16)}API Key / 本机代理</button></div>
      <section id="pickArea"><small>正在查找本机工具…</small></section>
      <div role="status" aria-live="polite" id="testStatus"></div>
      <div class="row endRow">
        <button type="button" id="probe" class="chip" hidden>${icon('ScanLine', 16)}重新检测识图</button>
        <div class="grow"></div>
        <button type="button" id="saveModelBtn" class="primary">检测并使用</button>
      </div>`

    const pickArea = $('#pickArea')
    const metric = $('#testStatus')
    const saveBtn = $('#saveModelBtn')
    const probeBtn = $('#probe')
    const sourceBtns = [...paneModel.querySelectorAll('[data-source]')]
    let registry = null
    let source = provider.requiresKey || provider.provider === 'custom' ? 'api' : 'local'
    let generation = 0

    function setMetric(txt, cls = '') {
      metric.className = cls
      metric.textContent = txt
    }

    function readModelForm() {
      const prov = $('#source')?.value || ''
      const choice = $('#modelChoice')?.value || ''
      const manual = $('#manual input')?.value?.trim() || ''
      const secret = $('#secret')?.value?.trim() || ''
      const endpoint = $('#endpointInput')?.value?.trim() || ''
      const skipVerify = Boolean($('#skipVerify')?.checked)
      return {
        provider: prov,
        model: choice === 'manual' ? manual : choice,
        key: secret,
        endpoint,
        skipVerify,
      }
    }

    function describeSelection() {
      const f = readModelForm()
      const same =
        f.provider === provider.provider &&
        f.model === provider.model &&
        !f.key &&
        (!f.endpoint || f.endpoint === provider.endpoint)
      const isLocalProxy =
        f.provider === 'custom' && /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])/i.test(f.endpoint)
      const needKey = source === 'api' && !isLocalProxy
      saveBtn.disabled = false
      if (same && provider.ready && (!needKey || provider.hasKey)) {
        saveBtn.textContent = '已启用当前模型'
        setMetric('已通过双图识图检测（结果已保存在本机，重启无需重测）。', 'good')
      } else if (same && needKey && !provider.hasKey) {
        saveBtn.textContent = f.skipVerify ? '保存并使用' : '检测并使用'
        setMetric('上次使用了 API Key 模式，出于安全密钥未落盘，请重新填写本次使用的 API Key。')
      } else {
        saveBtn.textContent = f.skipVerify ? '跳过检测并使用' : '检测并使用'
        setMetric(
          f.skipVerify
            ? '将直接启用该模型，不发送测试图；若模型不支持看图，备课时仍会报错。'
            : '启用前会发送两张随机数字图核对识图能力，通过后本机记住，后续免测。',
        )
      }
      probeBtn.hidden = !(same && (!needKey || provider.hasKey))
    }

    function fillModels(entry, names, explanation) {
      if (!modal.open || panel !== 'settings') return
      const chosen = provider.provider === entry.id ? provider.model : ''
      const models = [...new Set([...names, ...(chosen ? [chosen] : [])])]
      const pick = $('#modelChoice')
      if (!pick) return
      pick.disabled = false
      pick.innerHTML = opt(
        [...models.map((v) => [v, v]), ['manual', '输入其他模型 ID…']],
        chosen || models[0] || 'manual',
      )
      $('#modelOrigin').textContent = explanation
      const update = () => {
        $('#manual').hidden = pick.value !== 'manual'
        describeSelection()
      }
      pick.onchange = update
      update()
    }

    async function chooseSource() {
      const id = $('#source').value
      const entry = registry[source].find((x) => x.id === id)
      const call = ++generation
      const same = id === provider.provider
      const manual = source === 'api' && id === 'custom'
      const secret =
        source === 'api'
          ? label(
              manual ? 'API Key（本机代理如无需鉴权可留空）' : 'API Key',
              '<input name="secret" id="secret" type="password" autocomplete="off" spellcheck="false" placeholder="' +
                (same && provider.hasKey ? '留空沿用本次密钥' : '仅本次运行使用，不写入书库') +
                '">',
            )
          : ''
      $('#modelArea').innerHTML = `
        ${
          manual
            ? label(
                '接口地址（支持 HTTPS 及本机 http://127.0.0.1 代理）',
                '<input id="endpointInput" name="endpoint" autocomplete="off" placeholder="https://…/v1/chat/completions 或 http://127.0.0.1:8317/v1" value="' +
                  esc(same ? provider.endpoint : '') +
                  '">',
              )
            : ''
        }
        ${label('模型', '<select id="modelChoice" name="choice" disabled><option>正在读取可用模型…</option></select>')}
        <div id="manual" hidden><input name="manual" placeholder="输入支持看图的模型 ID" maxlength="120" spellcheck="false"></div>
        <small id="modelOrigin"></small>${secret}
        <label class="tick smallTick"><input type="checkbox" id="skipVerify"><span>已确认该模型支持看图，跳过双图测试</span></label>`
      setMetric('')
      saveBtn.disabled = true
      probeBtn.hidden = true
      $('#modelArea').oninput = (e) => {
        if (['INPUT', 'SELECT'].includes(e.target.tagName) && !$('#modelChoice').disabled) describeSelection()
      }
      $('#modelArea').onchange = (e) => {
        if (e.target.id === 'skipVerify') describeSelection()
      }
      if (source === 'api') {
        fillModels(
          entry,
          entry.models,
          manual
            ? '支持填写 /v1 或完整 /chat/completions 地址，兼容 CLIProxyAPI、LM Studio、Azure 等接口。'
            : entry.domain + ' · 仅发送到该服务的官方接口',
        )
        return
      }
      try {
        const res = await fetch('/api/models/' + id)
        const info = await res.json()
        if (call !== generation || !modal.open || panel !== 'settings') return
        if (!res.ok) throw Error(info.error)
        fillModels(
          entry,
          info.models,
          info.message ||
            (info.loggedIn === false
              ? '尚未登录，请先登录再检测。'
              : info.detected
                ? '候选列表来自本机工具，实际识图能力以检测为准。'
                : info.models.length
                  ? '以下为候选型号，需用当前账号进行识图检测。'
                  : '请按该工具显示的名称填写模型 ID。'),
        )
      } catch {
        if (call === generation && modal.open && panel === 'settings') {
          fillModels(entry, entry.models, '暂时没有读取到模型列表，可直接选择候选或手动输入模型 ID。')
        }
      }
    }

    function drawSource(id) {
      generation++
      for (const b of sourceBtns) {
        const on = b.dataset.source === source
        b.classList.toggle('on', on)
        b.setAttribute('aria-selected', String(on))
      }
      const all = registry[source]
      const items = all.filter((x) => source === 'api' || x.installed)
      const selected = items.find((x) => x.id === id) || items.find((x) => x.id === provider.provider) || items[0]
      const rest = all.filter((x) => !items.includes(x))
      pickArea.innerHTML = selected
        ? label(
            source === 'api' ? '服务商' : '已检测到的本机工具',
            '<select id="source" name="provider">' + opt(items.map((x) => [x.id, x.name]), selected.id) + '</select>',
          ) + '<div id="modelArea"></div>'
        : '<p class="sub">本机未检测到已安装的命令行工具，切换到「API Key / 本机代理」即可继续使用。</p>'
      if (rest.length) {
        pickArea.insertAdjacentHTML(
          'beforeend',
          '<details class="absent"><summary>未检测到的工具（' +
            rest.length +
            '）</summary><p>' +
            rest.map((x) => esc(x.name)).join('、') +
            '</p></details>',
        )
      }
      if (!selected) {
        saveBtn.disabled = true
        setMetric('')
        return
      }
      $('#source').onchange = chooseSource
      chooseSource()
    }

    async function scan(first) {
      const current = $('#source')?.value
      saveBtn.disabled = true
      const n = ++generation
      try {
        const r = await fetch('/api/catalog')
        registry = await r.json()
        if (!modal.open || panel !== 'settings' || generation !== n) return
        if (first && !registry.local.some((x) => x.installed)) source = 'api'
        drawSource(current)
      } catch {
        if (modal.open && panel === 'settings') setMetric('没有连接到本机服务，请重新启动绘本搭子。', 'bad')
      }
    }

    async function submitModel(forceTest = false) {
      if (testController || saveBtn.disabled) return
      const f = readModelForm()
      if (!f.provider) return
      const control = new AbortController()
      testController = control
      const controls = [...paneModel.querySelectorAll('input, select, button')]
      controls.forEach((el) => (el.disabled = true))
      saveBtn.textContent = f.skipVerify && !forceTest ? '正在保存…' : '正在检测…'
      setMetric(
        f.skipVerify && !forceTest
          ? '正在切换模型配置…'
          : '正在检查两张测试图，取消不会更换当前模型。',
        'checking',
      )
      try {
        const res = await fetch('/api/provider', {
          method: 'POST',
          signal: control.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: f.provider,
            model: f.model,
            key: f.key,
            endpoint: f.endpoint,
            test: forceTest,
            skipVerify: f.skipVerify && !forceTest,
          }),
        })
        const r = await res.json()
        if (!res.ok) throw Error(r.error || '模型检测未通过。')
        provider = { ...provider, ...r }
        refreshBadge()
        setMetric('已切换为 ' + providerName() + '，后续启动将记住此配置。', 'good')
        notice('备课模型已更新')
      } catch (e) {
        if (!control.signal.aborted) {
          setMetric(e instanceof TypeError ? '本机服务连接中断。' : e.message, 'bad')
        }
      } finally {
        testController = null
        controls.forEach((el) => (el.disabled = false))
        describeSelection()
      }
    }

    sourceBtns.forEach((b) => {
      b.onclick = () => {
        if (registry && source !== b.dataset.source) {
          source = b.dataset.source
          drawSource()
        }
      }
    })
    $('#rescan').onclick = () => scan(false)
    saveBtn.onclick = () => submitModel(false)
    probeBtn.onclick = () => submitModel(true)
    scan(true)
  }

  // ========== Tab 2: 语音与外观（完全独立，即时保存！） ==========
  const paneAudio = $('#stab-audio')
  const voices = listSystemVoices()
  const voiceOpts = [
    ['', '自动优选清晰英语音色（推荐）'],
    ...voices
      .filter((v) => v.lang.toLowerCase().startsWith('en'))
      .slice(0, 45)
      .map((v) => [
        v.voiceURI || v.name,
        `${v.name} (${v.lang})${/natural|online|enhanced|premium|siri/i.test(v.name) ? ' ★自然' : ''}`,
      ]),
  ]

  const ttsEngineSection = localHost
    ? `<div class="sectionCard">
        <h3>${icon('Headphones', 17)}高拟真语音合成（可选，生成后自动缓存供手机/Pad 复播）</h3>
        <small class="sub">默认使用免费的系统/Edge 语音；若想所有设备统一高质量人声，可接入官方微软 Azure Speech（每月 50 万字免费额度）、OpenAI TTS 或本机开源 Kokoro/Piper。</small>
        ${label(
          '语音引擎',
          '<select id="ttsProvider">' +
            opt(
              (ttsState.providers || []).map((p) => [p.id, p.name]),
              ttsState.provider,
            ) +
            '</select>',
        )}
        <div id="ttsConfigArea"></div>
        <div role="status" aria-live="polite" id="ttsStatus"></div>
        <div class="row endRow">
          <button type="button" id="ttsTestBtn" class="chip">${icon('Volume2', 15)}试听一句</button>
          <div class="grow"></div>
          <button type="button" id="ttsSaveBtn" class="primary">保存语音引擎</button>
        </div>
      </div>`
    : `<div class="sectionCard">
        <h3>${icon('Wifi', 17)}手机 / Pad 陪读模式</h3>
        <p class="sub">当前已连接电脑书库：${
          ttsState.provider !== 'system' && ttsState.ready
            ? '优先播放电脑端缓存的高清人声（' + esc(ttsState.name) + '）'
            : '使用当前设备自带语音朗读'
        }。</p>
      </div>`

  paneAudio.innerHTML = `<div class="general">
      ${label('外观主题', '<select id="themeSelect">' + opt([['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']], state.theme) + '</select>')}
      ${label('朗读语速', '<select id="speedSelect">' + opt([[0.7, '慢速 (0.7×)'], [0.87, '稍慢 (0.87×)'], [1, '正常 (1.0×)'], [1.15, '稍快 (1.15×)']], state.speed) + '</select>')}
    </div>
    <div id="sysVoiceWrap">${label('设备默认英语音色（本机/Edge 免费）', '<select id="sysVoiceSelect">' + opt(voiceOpts, state.ttsVoice || '') + '</select>')}</div>
    ${ttsEngineSection}`

  // 即时保存外观、语速、设备音色 — 永不被模型校验阻断！
  $('#themeSelect').onchange = (e) => {
    state.theme = e.target.value
    document.documentElement.dataset.theme = state.theme
    save()
    notice('外观已切换')
  }
  $('#speedSelect').onchange = (e) => {
    state.speed = +e.target.value
    save()
    notice('朗读语速已保存')
  }
  $('#sysVoiceSelect').onchange = (e) => {
    state.ttsVoice = e.target.value
    save()
    notice('设备音色已保存')
  }

  if (localHost && $('#ttsProvider')) {
    const ttsArea = $('#ttsConfigArea')
    const ttsMsg = $('#ttsStatus')
    const setTtsMsg = (txt, cls = '') => {
      ttsMsg.className = cls
      ttsMsg.textContent = txt
    }
    function renderTTSFields() {
      const pid = $('#ttsProvider').value
      const meta = (ttsState.providers || []).find((p) => p.id === pid)
      if (!meta || pid === 'system') {
        ttsArea.innerHTML =
          '<p class="sub">' +
          esc(meta?.note || '直接使用设备原生或 Edge 浏览器自然语音。') +
          ' 在 Windows / Mac 的 Edge 浏览器中打开时，可免费直接使用微软 Online Natural 语音。</p>'
        return
      }
      const same = pid === ttsState.provider
      const voiceSel = meta.voices?.length
        ? label(
            '音色',
            '<select id="ttsVoicePick">' +
              opt(
                [...meta.voices.map((v) => [v.id, v.label]), ['__custom__', '手动输入其他音色 ID…']],
                meta.voices.some((v) => v.id === (same ? ttsState.voice : ''))
                  ? ttsState.voice
                  : same && ttsState.voice
                    ? '__custom__'
                    : meta.voices[0].id,
              ) +
              '</select>',
          ) +
          '<input id="ttsVoiceManual" placeholder="输入音色名称" value="' +
          esc(same ? ttsState.voice : '') +
          '" ' +
          (same && ttsState.voice && !meta.voices.some((v) => v.id === ttsState.voice) ? '' : 'hidden') +
          '>'
        : label('音色名称', '<input id="ttsVoiceManual" placeholder="如 af_heart / alloy" value="' + esc(same ? ttsState.voice : '') + '">')

      const regionField =
        pid === 'azure'
          ? label(
              'Azure 服务区域（Region）',
              '<input id="ttsRegion" placeholder="例如 eastasia / eastus / southeastasia" value="' +
                esc(same ? ttsState.region : 'eastasia') +
                '">',
            )
          : ''
      const modelField =
        pid === 'openai' || pid === 'custom'
          ? label(
              '语音模型',
              '<input id="ttsModel" placeholder="' +
                (pid === 'openai' ? 'gpt-4o-mini-tts' : 'kokoro') +
                '" value="' +
                esc(same && ttsState.model ? ttsState.model : meta.models?.[0] || '') +
                '">',
            )
          : ''
      const endpointField =
        pid === 'custom'
          ? label(
              '兼容接口地址（支持本机 http://127.0.0.1）',
              '<input id="ttsEndpoint" placeholder="http://127.0.0.1:8880/v1/audio/speech" value="' +
                esc(same ? ttsState.endpoint : '') +
                '">',
            )
          : ''
      const keyField = label(
        pid === 'custom' ? 'API Key（本机开源语音可留空）' : 'API Key（仅本次运行有效，不写入书库）',
        '<input id="ttsKey" type="password" autocomplete="off" placeholder="' +
          (same && ttsState.hasKey ? '留空沿用本次密钥' : '填写语音服务密钥') +
          '">',
      )
      ttsArea.innerHTML = `<p class="sub">${esc(meta.note)}</p>${endpointField}${regionField}${modelField}${voiceSel}${keyField}`
      const vp = $('#ttsVoicePick')
      if (vp) {
        vp.onchange = () => {
          $('#ttsVoiceManual').hidden = vp.value !== '__custom__'
        }
      }
    }
    $('#ttsProvider').onchange = renderTTSFields
    renderTTSFields()

    $('#ttsSaveBtn').onclick = async () => {
      const pid = $('#ttsProvider').value
      const vp = $('#ttsVoicePick')
      const voice =
        pid === 'system'
          ? state.ttsVoice || ''
          : vp && vp.value !== '__custom__'
            ? vp.value
            : $('#ttsVoiceManual')?.value?.trim() || ''
      const payload = {
        provider: pid,
        voice,
        region: $('#ttsRegion')?.value?.trim() || '',
        model: $('#ttsModel')?.value?.trim() || '',
        endpoint: $('#ttsEndpoint')?.value?.trim() || '',
        key: $('#ttsKey')?.value?.trim() || '',
      }
      try {
        const r = await fetch('/api/tts/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        const data = await r.json()
        if (!r.ok) throw Error(data.error || '保存失败')
        ttsState = { ...ttsState, ...data }
        setTtsMsg('已启用：' + ttsState.name + (ttsState.voice ? ' · ' + ttsState.voice : ''), 'good')
        notice('语音引擎已更新')
      } catch (e) {
        setTtsMsg(e.message, 'bad')
      }
    }

    $('#ttsTestBtn').onclick = () => {
      speak('sample', 'Look! There is a little puddle on the floor. Let us read together!', 'en-US')
    }
  }

  // ========== Tab 3: 书库与手机/Pad 局域网陪读（仅电脑端） ==========
  if (localHost) {
    const paneLib = $('#stab-library')
    paneLib.innerHTML = `<div class="sectionCard">
        <div class="prefHead">
          <h3>${icon('QrCode', 18)}手机 / Pad 局域网陪读</h3>
          <button type="button" id="lanToggle" class="chip">读取中…</button>
        </div>
        <p class="sub">开启后，同一 Wi-Fi 下的手机或 iPad 扫码即可同步本机绘本馆、听读与进度，适合睡前拿着平板陪读。手机端不可修改模型或密钥。</p>
        <div id="lanBody"></div>
      </div>
      <div class="folder">
        <h3>${icon('LibraryBig', 18)}本地书库位置（Mac / Windows 通用）</h3>
        <p id="folderLocation">${esc(provider.shelfPath || '正在读取…')}</p>
        <div class="row">
          <button type="button" class="chip" id="revealShelf">${icon('FolderOpen', 15)}打开文件夹</button>
          <button type="button" class="chip" id="openExistingShelf">${icon('HardDrive', 15)}切换到已有书库</button>
          <button type="button" class="chip" id="copyShelf">${icon('Copy', 15)}复制到新位置</button>
        </div>
        <div id="folderInputWrap" hidden></div>
      </div>`

    async function renderLan() {
      try {
        const r = await fetch('/api/lan')
        lanState = await r.json()
      } catch {}
      const btnToggle = $('#lanToggle')
      const body = $('#lanBody')
      if (!btnToggle || !body) return
      btnToggle.textContent = lanState.enabled ? '关闭局域网陪读' : '开启手机/Pad 陪读'
      btnToggle.className = lanState.enabled ? 'chip dangerChip' : 'primary compactBtn'
      if (!lanState.enabled) {
        body.innerHTML = '<small class="sub">当前仅限本机（127.0.0.1）访问。</small>'
        return
      }
      body.innerHTML = lanState.urls.length
        ? `<div class="lanGrid">
            <div class="qrBox">${lanState.qrSvg}</div>
            <div class="lanMeta">
              <div class="pinBadge">配对码：<strong>${esc(lanState.pin)}</strong></div>
              <p class="sub">手机/iPad 相机扫码直达，或在浏览器输入：</p>
              <div class="lanUrls">${lanState.urls.map((u) => `<code>${esc(u)}</code>`).join('')}</div>
              <div class="row"><button type="button" id="copyLanUrl" class="chip">${icon('Copy', 14)}复制地址</button><button type="button" id="rotatePin" class="chip">${icon('RefreshCw', 14)}刷新配对码</button></div>
            </div>
          </div>`
        : '<p class="warn">已开启服务（端口 ' + lanState.port + '），但未检测到局域网 Wi-Fi IP，请确认电脑已连接 Wi-Fi。</p>'

      if ($('#copyLanUrl')) {
        $('#copyLanUrl').onclick = async () => {
          try {
            await navigator.clipboard.writeText(lanState.pairUrl || lanState.urls[0])
            notice('陪读链接已复制')
          } catch {
            notice('请手动复制上方链接')
          }
        }
      }
      if ($('#rotatePin')) {
        $('#rotatePin').onclick = async () => {
          const r = await fetch('/api/lan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'rotate' }),
          })
          if (r.ok) {
            lanState = await r.json()
            renderLan()
            notice('已刷新配对码，旧设备需重新扫码')
          }
        }
      }
    }

    $('#lanToggle').onclick = async () => {
      try {
        const r = await fetch('/api/lan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: !lanState.enabled }),
        })
        if (!r.ok) throw Error('切换失败')
        lanState = await r.json()
        renderLan()
        notice(lanState.enabled ? '已开启手机/Pad 局域网陪读' : '已关闭局域网陪读')
      } catch (e) {
        notice(e.message)
      }
    }
    renderLan()

    $('#revealShelf').onclick = () => revealShelfFolder().catch((e) => notice(e.message))

    async function handleFolderChange(mode) {
      const title = mode === 'open' ? '选择已有的「绘本馆 / 绘本搭子书库」文件夹' : '选择要复制书库到的目标位置'
      const picked = await pickFolderPath(title)
      if (picked) {
        try {
          const dir = await switchShelfFolder(picked, mode)
          provider.shelfPath = dir
          $('#folderLocation').textContent = dir
          await reloadShelfFromDisk()
          notice(mode === 'open' ? '已切换到所选书库' : '已复制并切换到新书库')
        } catch (e) {
          notice(e.message)
        }
        return
      }
      // Browser / Windows path input fallback
      const box = $('#folderInputWrap')
      box.hidden = false
      box.innerHTML = `<div class="folderPrompt">
        <label class="field"><span>${mode === 'open' ? '输入已有书库文件夹的完整路径' : '输入目标文件夹的完整路径（将在其下新建「绘本搭子书库」）'}</span>
          <input id="folderPathInput" placeholder="${provider.platform === 'win32' ? '例如 D:\\Books\\绘本搭子书库' : '例如 /Users/你的用户名/Documents/绘本搭子书库'}" value="${esc(provider.shelfPath || '')}">
        </label>
        <div class="row endRow"><button type="button" id="cancelFolderInput" class="ghost">取消</button><button type="button" id="confirmFolderInput" class="primary">${mode === 'open' ? '切换书库' : '复制并切换'}</button></div>
      </div>`
      $('#cancelFolderInput').onclick = () => {
        box.hidden = true
      }
      $('#confirmFolderInput').onclick = async () => {
        const p = $('#folderPathInput').value.trim()
        if (!p) return notice('请输入文件夹路径')
        try {
          const dir = await switchShelfFolder(p, mode)
          provider.shelfPath = dir
          $('#folderLocation').textContent = dir
          box.hidden = true
          await reloadShelfFromDisk()
          notice(mode === 'open' ? '已切换到所选书库' : '已复制并切换到新书库')
        } catch (e) {
          notice(e.message)
        }
      }
    }

    $('#openExistingShelf').onclick = () => handleFolderChange('open')
    $('#copyShelf').onclick = () => handleFolderChange('copy')
  }
}

function outline() {
  const b = book
  const guide = b.summary
    ? `<div class="summary">${art(b, b.cover)}<div><h2>${esc(b.name)}</h2>${b.en ? '<small>' + esc(b.en) + '</small>' : ''}<p>${esc(b.summary)}</p></div></div>
 <div class="hint"><h3>${icon('Lightbulb', 17)}这次可以这样讲</h3><div>${esc(b.goal)}</div></div>
 <h3>故事脉络</h3><div class="beats">${(b.beats || []).map(([i, t, d]) => btn('goto:' + i, '<span>' + (i + 1) + '</span><div><b>' + esc(t) + '</b><small>' + esc(d) + '</small></div>' + icon('ChevronRight', 17))).join('')}</div>
 <h3>重复句型</h3><p class="phrases">${(b.words || []).map(esc).join('　 ')}</p>`
    : '<p class="sub">生成全书讲稿后，这里会显示故事线索、讲述建议和常用句型。</p><div class="miniGrid">' +
      b.pages.map((p, i) => btn('goto:' + i, art(b, i) + '第 ' + (i + 1) + ' 页', 'mini')).join('') +
      '</div>'
  popup(
    'outline',
    '全书导读',
    guide +
      '<div class="row wrapRow">' +
      (provider.isLocal ? btn('plan:' + books.indexOf(b), icon('Sparkles') + '整本备课', 'ghost') : '') +
      btn('export:' + books.indexOf(b), icon('Printer') + '导出 / 打印小抄', 'ghost') +
      '</div>',
    null,
    true,
  )
}

function adjust(action = '') {
  if (!provider.isLocal) return notice('AI 改写请在电脑端操作，手机端专注陪读与记录。')
  const p = page()
  const advice = {
    easy: p.lvl === 0 ? '可以多说一句完整的短句。' : '简化句子，多用熟悉的单词。',
    fun: '加上适合这个画面的拟声词和节奏，让孩子跟着做动作。',
    ask: '加一个孩子能参与的问题，用动作回应也可以。',
  }
  const level = action === 'easy' ? (p.lvl === 0 ? 1 : 0) : p.lvl
  const pre = state.plans[book.id] || {}
  popup(
    'adjust',
    'AI 改写第 ' + (idx + 1) + ' 页',
    label(
      '英文难度',
      '<select name="level">' +
        opt(
          [
            [0, '启蒙 · 单词和短句'],
            [1, '基础 · 简单问答'],
            [2, '进阶 · 完整情节'],
          ],
          level,
        ) +
        '</select>',
    ) +
      label(
        '讲读语言',
        '<select name="teachLang">' +
          opt(
            [
              ['en', '英文口语讲读'],
              ['bilingual', '中英双语讲读'],
              ['zh', '中文亲子共读'],
            ],
            pre.teachLang || book.teachLang || 'en',
          ) +
          '</select>',
      ) +
      label(
        '希望怎么讲？',
        '<textarea name="preference" maxlength="400" rows="3" placeholder="比如，重点讲小狗的动作，翻页前留一点悬念">' +
          esc(advice[action]) +
          '</textarea>',
      ) +
      '<label class="tick"><input type="checkbox" name="talk" ' +
      (action === 'ask' ? 'checked' : '') +
      '><span>在讲稿里加入互动</span></label>' +
      scopeHint(),
    '生成改写预览',
  )
}

function sourceFor(b, i) {
  if (b.pages[i].src) return b.pages[i].src
  const n = b.id === 'sock' && i === 4 ? 'hero' : b.id + (b.id === 'sock' && i > 4 ? i - 1 : i)
  return '/images/' + n + '.jpg'
}

// 发送前按用户确定的方向重绘并缩小书页，保留用于本机阅读的原图。
async function imageForModel(b, i) {
  const image = new Image()
  image.src = sourceFor(b, i)
  await image.decode()
  const turn = b.pages[i].turn || 0
  const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
  const w = Math.round(image.naturalWidth * scale),
    h = Math.round(image.naturalHeight * scale)
  const canvas = document.createElement('canvas')
  canvas.width = turn % 180 ? h : w
  canvas.height = turn % 180 ? w : h
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate((turn * Math.PI) / 180)
  ctx.drawImage(image, -w / 2, -h / 2, w, h)
  const result = canvas.toDataURL('image/jpeg', 0.86)
  canvas.width = canvas.height = 1
  return result
}

async function generate(payload, signal, { onProgress, onBatch }) {
  const r = await fetch('/api/prepare', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!r.ok) throw Error((await r.json()).error || '服务暂时不可用，请稍后重试。')
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = '',
    output
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    pending += value
    const lines = pending.split('\n')
    pending = lines.pop()
    for (const line of lines) {
      if (!line.trim()) continue
      const event = JSON.parse(line)
      if (event.error) throw Error(event.error)
      if (event.verified) {
        provider.ready = true
        refreshBadge()
      }
      if (event.progress) onProgress?.(event.progress, event.meta)
      if (event.batch) await onBatch?.(event.batch)
      if (event.result) output = event.result
    }
  }
  if (!output) throw Error('连接中断，请检查本机服务后重试。')
  return output
}

const fromModel = (p) => ({
  ...p,
  details: (p.details || []).map((d) => (Array.isArray(d) ? d : [d.label, d.line])),
  vocab: Array.isArray(p.vocab) ? p.vocab : [],
  generated: true,
})

function applyPage() {
  if (!preview) return
  const { data, level } = preview
  const keepOrig = Boolean($('#keepOrigCheck')?.checked)
  const currentOriginal = page().original || ''
  remember()
  const rewritten = fromModel(data)
  if (keepOrig) rewritten.original = currentOriginal
  change({
    rewrite: rewritten,
    title: data.title,
    text: data.script,
    original: keepOrig ? currentOriginal : data.original,
    bridge: data.bridge,
    hint: data.hint,
    details: rewritten.details,
    vocab: rewritten.vocab,
    question: data.question,
    yes: data.yes,
    no: data.no,
    level,
  })
  preview = null
  closeModal(true)
  render()
  notice('新讲稿已应用到本页，可随时撤销或恢复整本生成稿。')
}

function renderProgressDialog() {
  if (!jobInfo) return
  const pct = Math.max(4, Math.min(100, Math.round(jobInfo.percent || 0)))
  popup(
    'progress',
    jobInfo.single ? '正在改写本页' : '正在准备整本讲稿',
    '<div class="progress">' +
      art(jobInfo.book, jobInfo.coverIdx) +
      '<h3>' +
      esc(jobInfo.book.name) +
      '</h3>' +
      '<div class="progressBar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' +
      pct +
      '"><div id="progressFill" style="width:' +
      pct +
      '%"></div></div>' +
      '<div id="progress" role="status" aria-live="polite">' +
      esc(jobInfo.text) +
      '</div>' +
      '<small id="progressSub">' +
      esc(jobInfo.sub || '每完成一批自动保存进度，点「后台继续」可边等边看其他绘本。') +
      '</small>' +
      '<div class="row wrapRow" id="progressActions">' +
      btn('bgjob', '后台继续', 'ghost') +
      btn('askcanceljob', '取消生成', 'ghost dangerGhost') +
      '</div>' +
      '<div id="cancelJobConfirm" class="confirmBar" hidden><span>确定取消生成？已保存的批次仍会保留。</span><div class="row">' +
      btn('keepjob', '继续生成', 'chip') +
      btn('abortjob', '确认取消', 'primary compactBtn') +
      '</div></div></div>',
  )
}

function reopenProgress() {
  if (job && jobInfo) renderProgressDialog()
}

let retry = null

async function prepareBook(b, f, single = false, useResume = false) {
  if (!provider.isLocal) return notice('备课生成请在电脑端操作。')
  if (job) {
    reopenProgress()
    return notice('当前已有备课任务正在进行')
  }
  await statusRequest
  if (!provider.provider || !provider.model || (provider.requiresKey && !provider.hasKey)) {
    closeModal(true)
    await settings('model')
    notice('请先选择并配置可用的备课模型。')
    return
  }
  closeModal(true)
  const controller = new AbortController(),
    signal = controller.signal
  job = controller
  const level = f.level === 'auto' ? state.level : Number(f.level)
  const teachLang = f.teachLang || b.teachLang || 'en'
  const currentIndex = b === book ? idx : 0
  const resumeState = !single && useResume && b.prepResume ? b.prepResume : null
  const input = {
    provider: provider.provider,
    model: provider.model,
    mode: single ? 'page' : 'book',
    title: b.name,
    language: b.lang,
    teachLang,
    level,
    ageMonths: state.age * 12 + state.months,
    reply: state.reply,
    style: single ? (f.talk ? 'talk' : 'story') : f.style,
    preference: f.preference || '',
    total: b.pages.length,
    images: [],
    originals: [],
    resume: resumeState || undefined,
  }
  const steps = single ? [currentIndex] : b.pages.map((_, i) => i)
  if (single) {
    Object.assign(input, {
      number: idx + 1,
      current: page().line,
      previous: idx ? page(idx - 1).line : '',
      next: idx < b.pages.length - 1 ? page(idx + 1).line : '',
      summary: b.summary,
    })
  }

  // Track partial results so mid-run failures preserve every completed batch
  let partialFacts = Array.isArray(resumeState?.facts) ? [...resumeState.facts] : []
  let partialOutline = resumeState?.outline ? { ...resumeState.outline } : null
  const partialPages = new Map()
  if (Array.isArray(resumeState?.pages)) {
    for (const p of resumeState.pages) partialPages.set(p.number, p)
  }

  jobInfo = {
    book: b,
    coverIdx: steps[0],
    single,
    text: '正在整理书页图片…',
    sub: single ? '取消会保留原稿。' : '每完成一批会自动落盘，失败可从断点继续。',
    percent: 5,
    donePages: partialPages.size,
    totalPages: b.pages.length,
  }
  renderProgressDialog()
  refreshJobBadge()

  const update = (msg, meta) => {
    if (signal.aborted || !jobInfo) return
    jobInfo.text = msg
    if (meta && meta.total) {
      const basePct = 10 + Math.round((meta.done / meta.total) * 85)
      jobInfo.percent = Math.max(jobInfo.percent, Math.min(96, basePct))
    }
    if (panel === 'progress') {
      if ($('#progress')) $('#progress').textContent = msg
      if ($('#progressFill')) $('#progressFill').style.width = Math.max(4, Math.round(jobInfo.percent)) + '%'
      if ($('#progressSub') && jobInfo.donePages > 0 && !single) {
        $('#progressSub').textContent = `已自动保存 ${jobInfo.donePages} / ${b.pages.length} 页 · 点「后台继续」不耽误看其他绘本`
      }
    }
    refreshJobBadge()
  }

  try {
    if (steps.length > 64) throw Error('一本最多处理 64 张书页，请分册导入。')
    let bytes = 0
    for (let si = 0; si < steps.length; si++) {
      const i = steps[si]
      signal.throwIfAborted()
      const src = await imageForModel(b, i)
      bytes += src.length
      if (bytes > 79 * 1024 * 1024) throw Error('图片合计太大，请把这本书分成两次导入。')
      input.images.push(src)
      input.originals.push(state.edits[b.id + '-' + i]?.original ?? b.pages[i].original ?? '')
      jobInfo.percent = Math.max(5, Math.round(((si + 1) / steps.length) * 10))
      if (panel === 'progress' && $('#progressFill')) $('#progressFill').style.width = jobInfo.percent + '%'
    }
    update('正在连接 ' + providerName() + '…')

    const data = await generate(input, signal, {
      onProgress: update,
      onBatch: async (batch) => {
        if (single) return
        if (batch.kind === 'facts') {
          partialFacts = batch.facts
        } else if (batch.kind === 'pages') {
          partialOutline = batch.outline
          for (const p of batch.pages) partialPages.set(p.number, p)
          jobInfo.donePages = partialPages.size
          // Incremental disk save!
          const mergedPages = b.pages.map((orig, idxPage) => {
            const gen = partialPages.get(idxPage + 1)
            return gen ? { ...orig, ...fromModel(gen) } : orig
          })
          const partialBook = {
            ...b,
            summary: partialOutline.summary,
            goal: partialOutline.goal,
            words: partialOutline.words,
            teachLang,
            level,
            beats: partialOutline.beats.map((t) => [t.number - 1, t.title, t.tip]),
            pages: mergedPages,
            prepResume: {
              facts: partialFacts,
              outline: partialOutline,
              pages: [...partialPages.values()],
              plan: { level: f.level, style: f.style, teachLang, preference: f.preference || '' },
            },
          }
          Object.assign(b, partialBook)
          try {
            const savedBook = await saveShelfBook(partialBook)
            Object.assign(b, savedBook)
            unsaved.delete(b.id)
          } catch {
            unsaved.add(b.id)
          }
        }
      },
    })

    signal.throwIfAborted()
    job = null
    jobInfo = null
    refreshJobBadge()
    if (panel === 'progress') closeModal(true)

    if (single) {
      const v = data.pages[0]
      const currentOriginal = page().original || ''
      const origChanged = Boolean(currentOriginal && v.original && currentOriginal.trim() !== v.original.trim())
      preview = { data: v, level }
      popup(
        'preview',
        '第 ' + (idx + 1) + ' 页 · 新讲稿预览',
        '<div class="compare"><small>当前讲稿</small><p>' +
          esc(page().line || '未填写') +
          '</p><h3>' +
          icon('Sparkles') +
          '改写后（' +
          esc(v.title) +
          '）</h3><p lang="en">' +
          english(v.script) +
          '</p>' +
          (v.vocab?.length
            ? '<div class="vocabRow">' +
              v.vocab
                .map((x) => `<span class="vocabChip"><b>${esc(x.word)}</b> ${esc(x.meaning)}</span>`)
                .join('') +
              '</div>'
            : '') +
          '<div class="hint"><p>' +
          esc(v.bridge) +
          '</p><div>' +
          esc(v.hint) +
          '</div></div>' +
          '<small class="sub">同步更新：' +
          (v.details?.length || 0) +
          ' 条画面细节、亲子互动提问（' +
          esc(v.question) +
          '）</small>' +
          (origChanged
            ? '<label class="tick smallTick"><input type="checkbox" id="keepOrigCheck" checked><span>保留我现有的绘本原文（避免覆盖手动校对）</span></label>'
            : '') +
          '</div>',
        '使用新讲稿',
        true,
      )
      return
    }

    const next = {
      ...b,
      summary: data.summary,
      goal: data.goal,
      words: data.words,
      teachLang,
      generated: true,
      level,
      beats: data.beats.map((t) => [t.number - 1, t.title, t.tip]),
      pages: b.pages.map((p, i) => ({ ...p, ...fromModel(data.pages[i]) })),
    }
    delete next.prepResume

    let saved = true
    try {
      const persisted = await saveShelfBook(next)
      Object.assign(b, persisted)
      unsaved.delete(b.id)
    } catch {
      Object.assign(b, next)
      unsaved.add(b.id)
      saved = false
    }
    state.plans[b.id] = {
      level: f.level === 'auto' ? null : level,
      style: f.style,
      teachLang,
      preference: f.preference || '',
    }
    save()
    lastEdit = null
    tab = 0
    if (b === book || view === 'work') {
      book = b
      view = 'work'
      setPage(currentIndex)
    }
    render()
    notice(
      saved
        ? '已完成「' + b.name + '」全部 ' + b.pages.length + ' 页讲稿，手动编辑与笔记已保留。'
        : '无法写入本机，讲稿仅在本次打开时有效。',
    )
  } catch (e) {
    if (signal.aborted) {
      job = null
      jobInfo = null
      refreshJobBadge()
      if (partialPages.size > 0 && !single) {
        notice(`已取消，但前 ${partialPages.size} 页已自动保存，稍后可断点续跑。`)
        render()
      }
      return
    }
    job = null
    jobInfo = null
    refreshJobBadge()
    if (panel === 'progress') closeModal(true)
    const hasPartial = !single && (partialPages.size > 0 || partialFacts.length > 0)
    if (hasPartial) {
      b.prepResume = {
        facts: partialFacts,
        outline: partialOutline,
        pages: [...partialPages.values()],
        plan: { level: f.level, style: f.style, teachLang, preference: f.preference || '' },
      }
      saveShelfBook(b).catch(() => {})
    }
    retry = (resumeFlag) => prepareBook(b, f, single, Boolean(resumeFlag))
    popup(
      'failed',
      '这次生成未完全结束',
      '<p class="sub">' +
        esc(e instanceof TypeError ? '请检查本机服务是否正在运行，并确认图片可以打开。' : e.message) +
        '</p>' +
        (hasPartial
          ? '<p><strong>好消息：</strong>已完成的部分进度（已保存 ' +
            partialPages.size +
            ' / ' +
            b.pages.length +
            ' 页' +
            (partialFacts.length ? '、全书梳理 ' + partialFacts.length + ' 页' : '') +
            '）已安全落盘，无需从头重来。</p>'
          : '<p>原来的书页、讲稿和笔记都完好保留。</p>') +
        '<div class="row wrapRow">' +
        btn('close', '返回备课台', 'ghost') +
        (hasPartial ? primary('retry:resume', '从断点继续', 'SkipForward') : '') +
        btn('retry:fresh', hasPartial ? '重新从头生成' : '再试一次', hasPartial ? 'ghost' : 'primary') +
        '</div>',
    )
  } finally {
    if (job === controller) {
      job = null
      jobInfo = null
      refreshJobBadge()
    }
  }
}
