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

async function refreshProvider() {
  try {
    const r = await fetch('/api/status')
    if (!r.ok) throw Error()
    provider = await r.json()
  } catch {
    provider.visionReady = provider.ready = false
  }
  refreshBadge()
}
const statusRequest = refreshProvider()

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
      '<span class="lanChip" title="已连接电脑书库，空闲时自动同步进度与笔记">' +
      icon('Wifi', 15) +
      '<span>陪读同步中</span></span>'
    )
  }
  return btn(
    'settings:model',
    '<i></i><span>' + esc(provider.model || '选择模型') + '</span>' + icon('ChevronDown', 14),
    'serviceBadge' + (provider.ready ? ' checked' : ''),
    providerName() + ' · ' + (provider.ready ? '实测可备课' : provider.visionReady ? '已识图，待试备课' : '模型设置'),
  )
}

function jobBadge() {
  if (preview) return btn('showpreview', icon('Sparkles', 14) + '<span>查看改写</span>', 'jobBadge','查看改写')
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
    : ' 处理书页、讲稿、年龄、听说水平和家长讲读偏好，不发送档案昵称、收藏、笔记和录音。') +
  (provider.verification === 'skipped' ? ' 已跳过模型检测。' : !provider.visionReady ? ' 备课前会先用两张测试图检查识图能力。' : '') +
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

function refreshVoiceOptions() {
  const select = $('#sysVoiceSelect')
  if (!select) return
  const voices = listSystemVoices().filter(v => /^en(?:-|$)/i.test(v.lang))
  const choices = voices.map(v => [
    v.voiceURI || v.name,
    `${v.name} (${v.lang})${/natural|enhanced|premium|siri/i.test(v.name) ? ' ★自然' : ''}`,
  ])
  select.innerHTML = opt([['', '自动选择英语音色'], ...choices], state.ttsVoice || '')
  const hint = $('#sysVoiceHint')
  hint.hidden = voices.length > 0
  hint.textContent = '浏览器暂未列出英语音色，将尝试使用默认语音。' +
    (provider.isLocal && provider.platform === 'win32' ? '如试听无声，请检查 Windows 的英语语音包。' : '')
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
    headers: shelfHeaders(),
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

function localToolGroups(entries) {
  // 桌面端的信息随对应 CLI 展示。保留旧接口中的 WorkBuddy 记录，但不重复计数。
  const groups = { cli: [], desktop: [], missing: [] }
  for (const entry of entries) {
    if (entry.transport === 'desktop-bridge') continue
    if (entry.availability === 'cli') groups.cli.push(entry)
    else if (entry.availability === 'desktop-only') groups.desktop.push(entry)
    else groups.missing.push(entry)
  }
  return groups
}

function localToolDetails({ cli, desktop, missing }) {
  const names = entry => esc(entry.desktopNames.join('、'))
  const cliName = entry => esc(entry.cliName || entry.name)
  const paired = cli.filter(entry => entry.desktopNames.length).map(entry =>
    '<p>已识别 ' + names(entry) + '，可选择 ' + cliName(entry) + '。</p>').join('')
  const pending = desktop.length ? '<details class="absent"><summary>已安装桌面端，缺少 CLI（' +
    desktop.length + '）<span>' + desktop.map(names).join('、') + '</span></summary>' +
    '<ul>' + desktop.map(entry => '<li>' + names(entry) + ' 需要 ' + cliName(entry) +
      '（<code>' + entry.commands.map(esc).join('</code> 或 <code>') + '</code>）</li>').join('') + '</ul>' +
    '<p>请安装对应的命令行工具并点击「重新检测工具」。若修改过 PATH，请重启绘本搭子。</p></details>' : ''
  const absent = missing.length ? '<details class="absent"><summary>未检测到的工具（' +
    missing.length + '）</summary><p>' + missing.map(entry => esc(entry.name)).join('、') + '</p></details>' : ''
  return paired || pending || absent ? '<div class="toolDiscovery">' + paired + pending + absent + '</div>' : ''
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
      <ol id="modelChecks" aria-label="备课能力检测" hidden></ol>
      <div role="status" aria-live="polite" id="testStatus"></div>
      <div class="row endRow">
        <button type="button" id="probe" class="chip" hidden>${icon('ScanLine', 16)}重新实测</button>
        <button type="button" id="stopProbe" class="chip" hidden>停止检测</button>
        <span id="checkElapsed" hidden></span>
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

    const stages = ['tool', 'account', 'vision', 'lesson']
    const rail = $('#modelChecks')
    const stopBtn = $('#stopProbe')
    const elapsed = $('#checkElapsed')
    const stageNames = () => [source === 'api' ? '接口' : '工具', $('#source')?.value === 'ollama' ? '服务' : '账号', '识图', '试备课']
    const progressLabels = { pending: '待检测', running: '检测中', passed: '已通过', failed: '未通过' }
    function drawChecks(states = {}) {
      rail.hidden = false
      const labels = stageNames()
      rail.innerHTML = stages.map((key, i) => {
        const value = states[key] || 'pending'
        const mark = value === 'passed' ? '✓' : value === 'failed' ? '!' : i + 1
        return '<li data-check="' + key + '" data-status="' + value + '" aria-label="' + labels[i] + '，' +
          progressLabels[value] + '"><b aria-hidden="true">' + mark + '</b><span>' + labels[i] + '</span></li>'
      }).join('')
    }

    function currentForm(f) {
      return f.provider === provider.provider && f.model === provider.model && !f.key &&
        (f.provider !== 'custom' || f.endpoint === provider.endpoint)
    }

    function checkedAt(f) {
      if (source === 'api') return currentForm(f) && provider.ready ? provider.checkedAt : 0
      const entry = registry.local.find(item => item.id === f.provider)
      return entry?.checked?.find(r => r.model === f.model)?.checkedAt || 0
    }

    function describeSelection() {
      if (testController || !$('#modelChoice') || $('#modelChoice').disabled) return
      const f = readModelForm()
      const same = currentForm(f)
      const checked = checkedAt(f)
      const skip = $('#skipVerify')
      const current = same && !!checked
      $('#modelOrigin').hidden = !!checked
      skip.closest('label').hidden = !!checked
      if (checked) skip.checked = false
      saveBtn.disabled = !f.model
      probeBtn.hidden = !checked
      const all = Object.fromEntries(stages.map(k => [k, 'passed']))
      drawChecks(checked ? all : same && provider.visionReady ? { vision: 'passed' } : {})
      saveBtn.textContent = current ? '完成' : checked ? '使用此模型' : f.skipVerify ? '跳过检测并使用' : '检测并使用'
      if (checked) {
        const date = new Date(checked).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
        setMetric('实测可备课 · ' + date + ' 已验证中英讲稿、家长提示和保存功能。' +
          (source === 'api' ? '仅本次运行有效。' : ''), 'good')
      } else if (f.skipVerify) {
        setMetric('直接使用所选模型。不会发送测试图，也不会标记为实测通过。')
      } else if (same && provider.visionReady) {
        setMetric('已通过识图。将用两页样书试讲并验证保存功能，可能需要几分钟并消耗模型额度。')
      } else {
        const help = same && provider.verification === 'failed' ? '上次检测未通过。' :
          same && provider.verification === 'skipped' ? '当前模型跳过了检测。' : ''
        setMetric(help + '用两张数字图和两页样书试讲，不读取你的书库内容。可能需要几分钟，并消耗模型额度。')
      }
    }

    function modelOptions(entry, names, chosen) {
      const passed = source === 'local' ? (entry.checked || []).map(r => r.model) : []
      const others = [...new Set([...names, ...(chosen && chosen !== 'manual' ? [chosen] : [])])].filter(id => !passed.includes(id))
      const selected = chosen || passed[0] || others[0] || 'manual'
      const options = others.map(id => [id, id])
      const group = passed.length
        ? '<optgroup label="实测可备课">' + opt(passed.map(id => [id, '✓ ' + id]), selected) + '</optgroup>' : ''
      return group + (group && options.length ? '<optgroup label="其他候选">' + opt(options, selected) + '</optgroup>' :
        opt(options, selected)) + opt([['manual', '输入其他模型 ID…']], selected)
    }

    function toolLabel(entry) {
      const count = entry.checked?.length
      const origin = entry.bundledIn ? '（内置）' : ''
      return entry.name + origin + (count ? ' · ' + count + ' 个模型实测可备课' : '')
    }

    function updateChecked(f, time) {
      const entry = registry.local.find(r => r.id === f.provider)
      if (!entry || !pickArea.isConnected || source !== 'local') return
      entry.checked = (entry.checked || []).filter(r => r.model !== f.model)
      if (time) entry.checked.unshift({ model: f.model, checkedAt: time })
      const tool = $('#source').selectedOptions[0]
      if (tool) tool.textContent = toolLabel(entry)
      const pick = $('#modelChoice')
      if (pick) {
        const keep = time ? f.model : pick.value
        const names = [...pick.options].map(o => o.value).filter(v => v !== 'manual')
        pick.innerHTML = modelOptions(entry, names, keep)
        $('#manual').hidden = keep !== 'manual'
      }
    }

    function fillModels(entry, names, explanation) {
      if (!modal.open || panel !== 'settings' || !pickArea.isConnected) return
      const chosen = provider.provider === entry.id ? provider.model : ''
      const pick = $('#modelChoice')
      if (!pick) return
      pick.disabled = false
      pick.innerHTML = modelOptions(entry, names, chosen)
      $('#modelOrigin').textContent = explanation
      const update = () => {
        $('#manual').hidden = pick.value !== 'manual'
        describeSelection()
      }
      pick.onchange = () => { $('#skipVerify').checked = false; update() }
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
        <label class="tick smallTick"><input type="checkbox" id="skipVerify"><span>跳过检测，直接使用这个模型</span></label>`
      setMetric('')
      rail.hidden = true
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
        if (call !== generation || !modal.open || panel !== 'settings' || !pickArea.isConnected) return
        if (!res.ok && info.stage === 'tool') {
          $('#modelChoice').innerHTML = '<option>工具不可用</option>'
          $('#skipVerify').closest('label').hidden = true
          setMetric(info.error, 'bad')
          return
        }
        if (!res.ok) throw Error(info.error)
        if (info.loggedIn === false || info.status === 'login_required') {
          entry.checked = []
          $('#source').selectedOptions[0].textContent = toolLabel(entry)
        }
        fillModels(
          entry,
          info.models,
          info.message ||
            (info.loggedIn === false
              ? '尚未登录，请先登录再检测。'
              : info.detected
                ? '候选来自本机工具，只有通过试备课的模型会标记为可用。'
                : info.models.length
                  ? '以下为候选型号，请用当前账号试备课。'
                  : '请按该工具显示的名称填写模型 ID。'),
        )
      } catch {
        if (call === generation && modal.open && panel === 'settings' && pickArea.isConnected) {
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
      const groups = source === 'local' ? localToolGroups(registry.local) : null
      pickArea.dataset.source = source
      const items = groups ? groups.cli
        .sort((a, b) => Number(!!b.checked?.length) - Number(!!a.checked?.length))
        : registry.api
      const selected = items.find((x) => x.id === id) || items.find((x) => x.id === provider.provider) || items[0]
      pickArea.innerHTML = selected
        ? label(
            groups ? '可调用的命令行工具（' + items.length + '）' : '服务商',
            '<select id="source" name="provider">' + opt(items.map((x) => [x.id, toolLabel(x)]), selected.id) + '</select>',
          ) + '<div id="modelArea"></div>'
        : '<p class="sub">暂未找到可调用的命令行工具。也可以切换到「API Key / 本机代理」。</p>'
      if (groups) pickArea.insertAdjacentHTML('beforeend', localToolDetails(groups))
      saveBtn.hidden = !selected
      if (!selected) {
        rail.hidden = probeBtn.hidden = true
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
      probeBtn.hidden = true
      const n = ++generation
      const rescan = $('#rescan')
      rescan.disabled = true
      pickArea.setAttribute('aria-busy', 'true')
      try {
        const r = await fetch('/api/catalog')
        if (!r.ok) throw Error()
        const list = await r.json()
        if (!modal.open || panel !== 'settings' || generation !== n || !pickArea.isConnected) return
        registry = list
        if (first && registry.local.every(x => x.availability === 'missing')) source = 'api'
        drawSource(current)
      } catch {
        if (generation === n && pickArea.isConnected) {
          pickArea.innerHTML = ''
          registry = null
          rail.hidden = saveBtn.hidden = true
          setMetric('没有连接到本机服务，请启动绘本搭子后重新检测工具。', 'bad')
        }
      } finally {
        rescan.disabled = false
        pickArea.removeAttribute('aria-busy')
      }
    }

    async function submitModel(forceTest = false) {
      if (testController || (saveBtn.disabled && !forceTest)) return
      const f = readModelForm()
      if (!f.provider || !f.model || $('#modelChoice').disabled) return
      if (!forceTest && currentForm(f) && checkedAt(f)) return closeModal(true)
      const control = new AbortController()
      testController = control
      const testing = forceTest || (!f.skipVerify && !checkedAt(f))
      const states = {}
      const controls = [...paneModel.querySelectorAll('input, select, button')].filter(el => el !== stopBtn)
      controls.forEach(el => { el.disabled = true })
      probeBtn.hidden = true
      stopBtn.hidden = !testing
      stopBtn.disabled = false
      stopBtn.onclick = () => {
        stopBtn.disabled = true
        control.abort()
      }
      const started = Date.now()
      const tick = () => { elapsed.textContent = Math.floor((Date.now() - started) / 1000) + ' 秒' }
      elapsed.hidden = !testing
      tick()
      const timer = testing ? setInterval(tick, 1000) : null
      if (testing) drawChecks()
      saveBtn.textContent = testing ? '正在检测…' : '正在启用…'
      setMetric(testing ? '正在连接所选模型…' : '正在保存模型设置…', 'checking')
      let failure = '', stopped = false
      try {
        const response = await fetch('/api/provider', {
          method: 'POST',
          signal: control.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...f, test: testing, stream: true, skipVerify: f.skipVerify && !forceTest }),
        })
        const result = await readModelStream(response, event => {
          if (!event.check) return
          const { stage, status, detail } = event.check
          states[stage] = status
          drawChecks(states)
          if (detail) setMetric(detail, 'checking')
        })
        provider = result
        refreshBadge()
        if (!pickArea.isConnected) return
        updateChecked(f, result.checkedAt)
        if ($('#secret')) {
          $('#secret').value = ''
          if (result.hasKey) $('#secret').placeholder = '留空沿用本次密钥'
        }
        $('#skipVerify').checked = false
        if ($('#endpointInput')) $('#endpointInput').value = result.endpoint || ''
        notice(result.ready ? '已启用 ' + result.model : '已跳过检测并使用 ' + result.model)
      } catch (e) {
        stopped = control.signal.aborted
        if (!stopped) {
          const failed = stages.indexOf(e.stage)
          if (failed >= 0) {
            for (const key of stages) if (states[key] === 'running' || stages.indexOf(key) > failed) delete states[key]
            states[e.stage] = 'failed'
            updateChecked(f, null)
          }
          failure = (failed >= 0 ? stageNames()[failed] + '未通过。' : '') +
            (e instanceof TypeError ? '本机服务连接中断。' : e.message)
        }
        await refreshProvider()
      } finally {
        clearInterval(timer)
        if (testController === control) testController = null
        controls.forEach(el => { el.disabled = false })
        if (modal.open && panel === 'settings' && pickArea.isConnected) {
          elapsed.hidden = stopBtn.hidden = true
          describeSelection()
          if (failure) {
            drawChecks(states)
            setMetric(failure, 'bad')
          }
          if (stopped) setMetric('已停止检测，保留之前的模型设置。')
          if (!$('#stab-model').hidden) metric.scrollIntoView({ block: 'nearest' })
        }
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
  const ttsEngineSection = localHost
    ? `<div class="sectionCard">
        <h3>${icon('Headphones', 17)}高拟真语音合成（可选，生成后自动缓存供手机/Pad 复播）</h3>
        <small class="sub">默认使用设备语音。可接入 Azure Speech、OpenAI TTS 或本机语音服务，让手机和电脑使用同一音色。</small>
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
          ttsState.provider !== 'system'
            ? '优先播放电脑端缓存的高清人声（' + esc(ttsState.name) + '），无法播放时使用设备语音'
            : '使用当前设备自带语音朗读'
        }。</p>
      </div>`

  paneAudio.innerHTML = `<div class="general">
      ${label('外观主题', '<select id="themeSelect">' + opt([['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']], state.theme) + '</select>')}
      ${label('朗读语速', '<select id="speedSelect">' + opt([[0.7, '慢速 (0.7×)'], [0.87, '稍慢 (0.87×)'], [1, '正常 (1.0×)'], [1.15, '稍快 (1.15×)']], state.speed) + '</select>')}
    </div>
    <div id="sysVoiceWrap">${label('设备英语音色', '<select id="sysVoiceSelect" aria-describedby="sysVoiceHint"></select>')}
      <small class="sub" id="sysVoiceHint" hidden></small></div>
    ${ttsEngineSection}`
  refreshVoiceOptions()

  // 即时保存外观、语速、设备音色 — 永不被模型校验阻断！
  $('#themeSelect').onchange = (e) => {
    state.theme = e.target.value
    document.documentElement.dataset.theme = state.theme
    save()
    notice('外观已切换')
  }
  $('#speedSelect').onchange = async (e) => {
    state.speed = +e.target.value
    if (await save(true)) notice('朗读语速已保存')
  }
  $('#sysVoiceSelect').onchange = async (e) => {
    state.ttsVoice = e.target.value
    if (await save(true)) notice('设备音色已保存')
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
          esc(meta?.note || '直接使用设备或浏览器提供的语音。') + '</p>'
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
      const cacheHint = same && !ttsState.ready ? ' 已缓存的语音仍可播放。生成新语音前，请重新填写密钥。' : ''
      ttsArea.innerHTML = `<p class="sub">${esc(meta.note + cacheHint)}</p>${endpointField}${regionField}${modelField}${voiceSel}${keyField}`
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
        if ($('#ttsKey')) $('#ttsKey').value = ''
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
          await switchShelfFolder(picked, mode)
          closeModal(true)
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
          await switchShelfFolder(p, mode)
          closeModal(true)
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
    stageCard(b) + guide + familyBlock(b) + familyBlock(b,true) + guideChecks(b) +
      '<div class="row wrapRow">' + assistButton(b) +
      btn('practice',icon('Headphones',16)+'家长预习','ghost') +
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
    headers: shelfHeaders(),
    body: JSON.stringify(payload),
  })
  return readModelStream(r, async event => {
    if (event.verified) {
      provider.visionReady = true
      provider.verification = 'verified'
      refreshBadge()
    }
    if (event.progress) onProgress?.(event.progress, event.meta)
    if (event.batch) await onBatch?.(event.batch)
  })
}

async function readModelStream(r, onEvent) {
  if (!r.ok) {
    const info = await r.json()
    throw Object.assign(Error(info.error || '服务暂时不可用，请稍后重试。'), { stage: info.stage })
  }
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = '', output
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    pending += value
    const lines = pending.split('\n')
    pending = lines.pop()
    for (const line of lines) {
      if (!line.trim()) continue
      const event = JSON.parse(line)
      if (event.error) throw Object.assign(Error(event.error), { stage: event.stage })
      await onEvent(event)
      if (event.result) output = event.result
    }
  }
  if (!output) throw Error('连接中断，请检查本机服务后重试。')
  return output
}

const fromModel = (p) => ({
  ...p,
  coach: stateTools.attachCoach(p),
  details: (p.details || []).map((d) => (Array.isArray(d) ? d : [d.label, d.line])),
  vocab: Array.isArray(p.vocab) ? p.vocab : [],
  generated: true,
})

function previewIndex() {
  if (!preview || preview.shelfId !== shelfId || !books.includes(preview.target) ||
      preview.revision !== preview.target.revision) return -1
  return preview.target.pages.findIndex((_, i) => pageKey(i, preview.target) === preview.key)
}

function showPreview() {
  const i = previewIndex()
  if (i < 0) {
    preview = null
    refreshJobBadge()
    return notice('原书页已发生变化，请重新改写。')
  }
  if (modal.open) return
  const { target, data: v } = preview
  if (book !== target || idx !== i || view !== 'work') {
    book = target
    tab = 0
    view = 'work'
    setPage(i)
    render(true)
  }
  const currentOriginal = page().original || ''
  const origChanged = Boolean(currentOriginal && currentOriginal.trim() !== (v.original || '').trim())
  popup(
    'preview',
    '《' + book.name + '》第 ' + (idx + 1) + ' 页 · 新讲稿预览',
    '<div class="compare"><small>当前讲稿</small><p>' +
      esc(page().line || '未填写') +
      '</p><h3>' +
      icon('Sparkles') +
      '改写后（' +
      esc(v.title) +
      '）</h3><p lang="en">' +
      english(v.script) +
      '</p><p>' + esc(v.coach.lines.map(l => l.zh).join('\n')) +
      '</p><div class="parentCue">' + esc(v.coach.how) + '</div>' +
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
}

async function applyPage() {
  if (!preview || preview.target !== book || previewIndex() !== idx) {
    closeModal(true)
    return notice('原书页已发生变化，未应用改写。')
  }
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
  if (await save(true)) notice('新讲稿已应用到本页，可随时撤销或恢复整本生成稿。')
}

function renderProgressDialog() {
  if (!jobInfo) return
  const pct = Math.max(4, Math.min(100, Math.round(jobInfo.percent || 0)))
  popup(
    'progress',
    jobInfo.assist ? '正在补充译文和讲法' : jobInfo.single ? '正在改写本页' : '正在准备整本讲稿',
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

function resumeMatches(b, plan) {
  const cp = b.prepResume
  return Boolean(cp?.fingerprint && cp.parentLevel === state.parentLevel &&
    cp.stage === stateTools.readStage(state,b.id) && cp.signature === provider.signature &&
    cp.plan?.style === plan.style && cp.plan?.teachLang === (plan.teachLang || b.teachLang || 'en') &&
    cp.plan?.preference === (plan.preference || '') &&
    cp.profileId === state.activeProfile && cp.ageMonths === state.age * 12 + state.months &&
    cp.level === (plan.level === 'auto' ? state.level : Number(plan.level)) && cp.reply === state.reply)
}

async function prepareBook(b, f, single = false, useResume = false) {
  if (!provider.isLocal) return notice('备课生成请在电脑端操作。')
  if (!b || !books.includes(b) || switchingShelf) return notice('请重新打开绘本。')
  if (preview) return notice('请先查看顶栏的改写结果。')
  if (job) return notice('当前已有备课任务正在进行。')
  if (unsaved.has(b.id)) return notice('这本书有尚未保存的讲稿，请先重试保存。')
  const assist = Boolean(f.assist)
  if (assist && hasProgress(b)) return notice('请先完成已开始的整本备课，再补充讲法。')
  const currentIndex = b === book ? idx : 0
  const steps = assist ? assistPages(b,f.only) : single ? [currentIndex] : b.pages.map((_, i) => i)
  if (!steps.length) return notice('暂时没有需要补充的讲稿。')
  if (!provider.provider || !provider.model || (provider.requiresKey && !provider.hasKey)) {
    closeModal(true)
    await settings('model')
    notice('请先选择并配置可用的备课模型。')
    return
  }
  if (useResume && !resumeMatches(b, f)) {
    prepPlan(books.indexOf(b))
    return notice('模型、讲法或孩子档案已变化，请恢复原设置或重新生成。')
  }
  if (!assist && !single && f.parentLevel != null && +f.parentLevel !== state.parentLevel) {
    state.parentLevel = +f.parentLevel
    state.helpMode = 'auto'
    save()
  }
  closeModal(true)
  const controller = new AbortController(),
    signal = controller.signal
  job = controller
  const level = f.level === 'auto' ? state.level : Number(f.level)
  const teachLang = f.teachLang || b.teachLang || 'en'
  const targetKey = pageKey(currentIndex, b)
  const resumeState = !single && useResume && b.prepResume ? b.prepResume : null
  const input = {
    provider: provider.provider,
    model: provider.model,
    signature: provider.signature,
    bookId: b.id,
    profileId: state.activeProfile,
    pageIds: b.pages.map((p, i) => [stateTools.pageId(p, i), p.turn || 0]),
    mode: assist ? 'assist' : single ? 'page' : 'book',
    parentLevel: state.parentLevel,
    stage: stateTools.readStage(state, b.id),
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
  if (assist) {
    input.sources = steps.map(i => ({ number: i+1, ...stateTools.pageSource(page(i,b)) }))
    input.needGuide = !b.family
    input.summary = b.summary
    input.story = b.pages.map((_, i) => [page(i,b).title, page(i,b).line.slice(0,120)].filter(Boolean).join(' '))
  }
  if (single) {
    Object.assign(input, {
      number: idx + 1,
      current: page().line,
      previous: idx ? page(idx - 1).line : '',
      next: idx < b.pages.length - 1 ? page(idx + 1).line : '',
      summary: b.summary,
    })
  }

  const originalTexts = steps.map((i) => edit(i, b).original ?? b.pages[i].original ?? '')
  const plan = { level: f.level, style: f.style, teachLang, preference: f.preference || '' }
  // 在最终提交前单独保存进度，原书页与上一次完整讲稿保持不变。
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
    assist,
    text: '正在整理书页图片…',
    sub: assist ? '只补充缺失的内容，原讲稿和笔记会保留。' : single ? '取消会保留原稿。' : '每批完成后自动保存，中断后可以继续。',
    percent: 5,
    donePages: partialPages.size,
    totalPages: steps.length,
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
        $('#progressSub').textContent = '已自动保存 ' + jobInfo.donePages + ' / ' + steps.length + ' 页 · 可在后台继续'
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
      input.originals.push(originalTexts[si])
      jobInfo.percent = Math.max(5, Math.round(((si + 1) / steps.length) * 10))
      if (panel === 'progress' && $('#progressFill')) $('#progressFill').style.width = jobInfo.percent + '%'
    }
    update('正在连接 ' + providerName() + '…')

    const data = await generate(input, signal, {
      onProgress: update,
      onBatch: async (batch) => {
        if (single) return
        signal.throwIfAborted()
        if (assist && batch.kind === 'assist') {
          const next = { ...b, pages: [...b.pages] }
          if (batch.outline) {
            const g = batch.outline
            next.family = g.family
            next.summary ||= g.summary
            next.goal ||= g.goal
            if (!next.beats?.length) next.beats = g.beats.map(t => [t.number-1,t.title,t.tip])
            if (!next.words?.length) next.words = g.words
          }
          for (const row of batch.pages) {
            const i = row.number-1, old = input.sources.find(s => s.number === row.number)
            const { number, ...source } = old
            if (JSON.stringify(stateTools.pageSource(page(i,b))) !== JSON.stringify(source))
              throw Error('第 ' + (i+1) + ' 页讲稿已变更，请按当前内容重新补充。')
            const edits = edit(i,b)
            const baseline = stateTools.pageSource(stateTools.effectivePage(b,i,state,edits,false))
            const coach = stateTools.attachCoach({ ...source, ...row })
            next.pages[i] = { ...b.pages[i], support: { ...row, source:baseline, coach } }
          }
          try {
            replaceBook(b, await saveShelfBook(next))
            jobInfo.donePages += batch.pages.length
          } catch (e) {
            replaceBook(b, next)
            unsaved.set(b.id, null)
            refreshSaveStatus()
            throw e
          }
          return
        }
        if (batch.kind === 'facts') partialFacts = batch.facts
        else if (batch.kind === 'pages') {
          partialOutline = batch.outline
          for (const p of batch.pages) partialPages.set(p.number, p)
        } else return
        b.prepResume = {
          fingerprint: batch.fingerprint, signature: input.signature, model: input.model,
          parentLevel: input.parentLevel, stage: input.stage,
          profileId: input.profileId, ageMonths: input.ageMonths, level, reply: input.reply, plan,
          facts: partialFacts, outline: partialOutline, pages: [...partialPages.values()],
        }
        try {
          const saved = await saveShelfBook(b)
          replaceBook(b, saved)
          jobInfo.donePages = partialPages.size
        } catch (e) {
          unsaved.set(b.id, null)
          refreshSaveStatus()
          throw e
        }
      },
    })

    signal.throwIfAborted()
    if (assist) {
      if (panel === 'progress') closeModal(true)
      if (!modal.open && document.activeElement?.id !== 'note') render()
      notice('已补充 ' + steps.length + ' 页译文和讲法，原讲稿已保留。'+checkNotice(b))
      return
    }
    if (single) {
      preview = { target: b, key: targetKey, revision: b.revision, shelfId, data: { ...data.pages[0], teachLang }, level }
      if (panel === 'progress') closeModal(true)
      if (!modal.open && view === 'work' && book === b && idx === currentIndex) showPreview()
      else notice('《' + b.name + '》第 ' + (currentIndex + 1) + ' 页已改写，可从顶栏查看。')
      return
    }

    const next = {
      ...b,
      summary: data.summary,
      goal: data.goal,
      family: data.family,
      words: data.words,
      teachLang,
      generated: true,
      level,
      beats: data.beats.map((t) => [t.number - 1, t.title, t.tip]),
      pages: b.pages.map(({support, ...p}, i) => ({
        ...p, ...fromModel(data.pages[i]), teachLang, original: data.pages[i].original || p.original || '',
      })),
    }
    delete next.prepResume
    const completedPlan = { ...plan, level: f.level === 'auto' ? null : level }

    try {
      replaceBook(b, await saveShelfBook(next))
      unsaved.delete(b.id)
    } catch (e) {
      replaceBook(b, next)
      unsaved.set(b.id, completedPlan)
      refreshSaveStatus()
      throw e
    }
    if (!provider.ready) await refreshProvider()
    state.plans[b.id] = completedPlan
    const saved = await save(true)
    if (panel === 'progress') closeModal(true)
    if (b === book) lastEdit = null
    if (!modal.open && (view === 'library' || (b === book && view === 'work' && document.activeElement?.id !== 'note'))) render()
    if (saved) notice('已完成《' + b.name + '》全部 ' + b.pages.length + ' 页讲稿，手动编辑与笔记已保留。'+checkNotice(b))
  } catch (e) {
    const wasCancelled = signal.aborted
    if (!wasCancelled) controller.abort()
    if (panel === 'progress') closeModal(true)
    const pending = unsaved.has(b.id)
    const cp = single || assist ? null : b.prepResume
    if (assist && !modal.open && document.activeElement?.id !== 'note') render()
    const progress = assist ? '已补充 ' + jobInfo.donePages + ' 页，再试时会跳过已完成的页面。' :
      cp?.fingerprint ? '已保存 ' + (cp.pages?.length || 0) + ' 页讲稿、' + (cp.facts?.length || 0) + ' 页画面线索。' : ''
    const failedWrite = reloadReason ? '为保留书库中的新版本，本次讲稿尚未写入。' : '写入书库失败。请保持窗口打开，重试保存。'
    if (wasCancelled) {
      notice(pending ? failedWrite : '已取消。' + progress)
      return
    }
    await refreshProvider()
    const message = e instanceof TypeError ? '本机服务连接中断，请检查连接。' : e.message
    if (modal.open || (b !== book && single)) {
      notice('《' + b.name + '》' + (pending ? failedWrite : message))
      return
    }
    const mayResume = cp && resumeMatches(b, f) && !message.includes('无法沿用')
    retry = (resumeFlag) => prepareBook(b, f, single, Boolean(resumeFlag))
    popup(
      'failed',
      pending ? '讲稿尚未保存' : '这次生成未完成',
      '<p class="sub">' + esc(message) + '</p>' +
      (pending ? '<p>' + failedWrite + '</p>' : '<p>' + esc(progress || '原来的书页、讲稿和笔记都还在。') + '</p>') +
      '<div class="row wrapRow">' + btn('close', '返回备课台', 'ghost') +
      (pending ? (reloadReason ? primary('reviewreload', '查看更新') : primary('resave', '重试保存')) :
        (mayResume ? primary('retry:resume', '从断点继续', 'SkipForward') : '') +
        btn('retry:fresh', cp ? '重新从头生成' : '再试一次', mayResume ? 'ghost' : 'primary')) +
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
