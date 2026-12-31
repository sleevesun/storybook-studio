// 普通模式只展示用户能操作的助手。正在查看的行、待试讲的型号与服务端的生效记录相互独立。
function visibleAssistants(items, selected, current, expanded) {
  const first = current.model && current.provider
  const priority = item => {
    if (item.id === first) return -2
    if (item.checked?.length) return -1
    const index = guidedBrands.indexOf(item.id)
    return index < 0 ? guidedBrands.length : index
  }
  const others = items.filter(item => !freeAssistant(item))
  const pinned = others.filter(item => item.id === first || item.id === selected?.id || guidedBrands.includes(item.id))
  const shown = expanded ? others : [...pinned, ...others.filter(item => !pinned.includes(item))].slice(0, Math.max(4, pinned.length))
  const free = items.find(freeAssistant)
  if (free) shown.push(free)
  return shown.sort((a, b) => priority(a) - priority(b) || items.indexOf(a) - items.indexOf(b))
}

function assistantLogo(id) {
  const marks = {
    agy: '<defs><linearGradient id="assistantAgy" x1="0" y1="1" x2=".8" y2=".15"><stop stop-color="#22b8d7"/><stop offset=".48" stop-color="#4e7bfc"/><stop offset=".73" stop-color="#9953e8"/><stop offset="1" stop-color="#ed7564"/></linearGradient></defs><path fill="url(#assistantAgy)" d="M1.6 25.6C9.2 17.8 8.7 3.8 16 3.8c7.2 0 6.8 14 14.3 21.8 1.1 1.2-.2 2.4-1.4 1.8C22.8 24.4 20.6 15 16 15S9.3 24.3 3.1 27.4c-1.4.6-2.6-.6-1.5-1.8Z"/>',
    buddy: '<rect x="2" y="2" width="28" height="28" rx="9" fill="#0ab486"/><path d="M6.5 14.5c3.1-7 10.7-5.3 12.5 1l1.2 3.2c1.2 3.4 4.9 2.9 6.3-.5M25.5 11c-3.5-1.1-5 1.4-5.6 3.2M7.4 20.6c1.7 2.8 5 3.3 6.6-.5l.9-2.3" fill="none" stroke="white" stroke-width="3.1" stroke-linecap="round"/>',
    doubao: '<defs><linearGradient id="assistantDoubao" x2=".7" y2="1"><stop stop-color="#76c8ff"/><stop offset="1" stop-color="#5252db"/></linearGradient></defs><circle cx="16" cy="16" r="14" fill="url(#assistantDoubao)"/><path d="M6.8 16c0-5 4-8.3 9.2-8.3S25.2 11 25.2 16c0 5.2-4.3 8.2-9.5 8.2l-5 2 .8-3C8.6 21.8 6.8 19.3 6.8 16Z" fill="white"/><path d="M12.6 14.8V17m6.8-2.2V17" stroke="#4355ba" stroke-width="2.5" stroke-linecap="round"/>',
    qoder: '<path d="M3 10.5 16 3l13 7.5v11L16 29 3 21.5Z" fill="#29332f" stroke="#83958e" stroke-width=".65"/><path d="M11.4 17c0-6.7 9.7-6.7 9.7 0 0 6.6-9.7 6.6-9.7 0Z" fill="none" stroke="#bcf485" stroke-width="2.6"/><path d="m18 19 4.6 4.1" stroke="#bcf485" stroke-width="2.6" stroke-linecap="round"/>',
    codex: '<rect width="28" height="28" x="2" y="2" rx="8" fill="#337bc8"/><path d="m9 11 5 5-5 5m7 0h7" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  }
  if (id === 'qoder-cn') id = 'qoder'
  if (Object.hasOwn(marks, id)) return '<svg class="assistantLogo" viewBox="0 0 32 32" aria-hidden="true">' + marks[id] + '</svg>'
  return '<span class="assistantLogo otherLogo">' + icon(id === 'opencode-free' ? 'Sparkles' : 'LayoutGrid', 18) + '</span>'
}

function assistantModelLabel(model, info) {
  const labels = info?.modelLabels || {}
  const title = Object.hasOwn(labels, model) && labels[model]
  if (!title) {
    if (/^hy[34]$/i.test(model)) return model.toUpperCase()
    const brand = /^(gemini|claude|kimi|gpt|glm|qwen|minimax|deepseek)-(.+)$/i.exec(model)
    if (!brand) return model
    const names = { gemini: 'Gemini', claude: 'Claude', kimi: 'Kimi', gpt: 'GPT', glm: 'GLM',
      qwen: 'Qwen', minimax: 'MiniMax', deepseek: 'DeepSeek' }
    return names[brand[1].toLowerCase()] + ' ' + brand[2].split('-').map(part =>
      part.charAt(0).toUpperCase() + part.slice(1)).join(' ')
  }
  return info.models?.some(id => id !== model && labels[id] === title) ? title + ' (' + model + ')' : title
}

function activeAssistant(entry, current, info) {
  if (!entry || entry.id !== current.provider || !current.model || current.loginRequired || !assistantReady(current)) return false
  // 临时读不到型号不等于切换。只有明确的授权、型号和组件失效才取消使用标记。
  return ['正在使用', '需要检查', '连接中断', '检查超时', '检查未完成'].includes(assistantState(entry, current, info))
}

// “正在使用”必须同时匹配助手和型号。只有试讲通过或复用仍有效的记录才会改变它。
function assistantRowState(entry, current, info, draft, existing = false) {
  const saved = entry.availability === 'saved'
  const installed = entry.availability === 'cli' || saved
  const choice = assistantModelChoices(entry, info, current, draft)
  const model = choice?.value || ''
  const status = assistantState(entry, current, info)
  const same = entry.id === current.provider && !!current.model
  const pending = same && !!model && current.model !== model
  const active = activeAssistant(entry, current, info) && !pending
  const checked = !!model && (active || entry.checked?.some(record => record.model === model))
  const restore = pending && choice.names.includes(current.model)
  const result = { installed, choice, model, status, active, restore }
  if (!info && !saved && (installed || needsFreeDownload(entry))) {
    const lazy = freeAssistant(entry)
    return { ...result, choice: null, status: active ? '已验证' : lazy ? '免登录' : status,
      placeholder: lazy ? '选择免费模型' : '正在读取…', action: active ? 'active' : lazy ? 'models' : 'loading' }
  }
  const guide = assistantGuide(entry, info || {}, current, model, existing)
  if (info?.status === 'no_models' && info.loggedIn === true && installed)
    return { ...result, status: '已登录', placeholder: choice.placeholder, action: 'details' }
  if (guide?.action === 'install') return { ...result, placeholder: '安装并登录后可选', action: 'install' }
  if (guide?.action === 'login') return { ...result, choice: null, placeholder: '登录后可选', action: 'login' }
  if (guide) return { ...result, placeholder: choice?.placeholder || '暂不可用', action: 'details' }
  if (active) return { ...result, status: '已验证', action: 'active' }
  if (checked) return { ...result, status: '已验证', action: 'use' }
  const state = ['免费额度受限', '部分模型受限', '需换模型'].includes(status) ? status :
    same && !pending && current.verification === 'expired' ? '需重新试讲' :
    freeAssistant(entry) ? '免登录' : '待试备课'
  return { ...result, status: state, action: 'trial' }
}

function assistantRow(entry, current, results, { drafts, updates, selected, existing, failures } = {}) {
  const info = results.get(entry.id)
  const row = assistantRowState(entry, current, info, drafts?.get(entry.id), existing?.has(entry.id))
  const failed = row.action === 'trial' && failures?.get(entry.id) === row.model
  const id = esc(entry.id)
  const name = assistantName(entry.id, entry.bundledIn)
  const update = updates?.get(entry.id)
  const version = row.installed ? update?.currentVersion || entry.packageVersion || entry.version : ''
  const caption = freeAssistant(entry) && !row.status.includes('受限') ? '额度有限' : version
  const control = (action, label, kind = '') => '<button type="button" class="assistantAction ' + kind +
    '" data-action="' + action + '" aria-describedby="assistant-name-' + id + '">' + label + '</button>'
  const login = entry.id === 'buddy' ? '微信登录' : entry.id === 'doubao' ? '扫码登录' : '登录'
  const actions = {
    active: icon('Check', 14) + '正在使用', use: '切换使用', login, install: icon('Download', 15) + '安装',
    trial: freeAssistant(entry) ? '免费试讲' : '试备课并使用', details: '查看详情', models: '查看模型',
  }
  const label = model => assistantModelLabel(model, info) + (freeLimit(info, model) ? ' · 稍后再试' : '')
  const picker = row.choice?.value
    ? '<select data-model="' + id + '" aria-label="' + esc(name) + ' 备课模型" title="' + esc(label(row.model)) + '">' +
      opt(row.choice.names.map(model => [model, label(model)]), row.model) + '</select>'
    : '<span class="assistantPlaceholder">' + esc(row.placeholder || '暂不可用') + '</span>'
  const action = row.action === 'loading' ? '<span class="assistantLoading">检查中…</span>' :
    control(row.action, actions[row.action], row.action === 'trial' ? 'mainAction' : row.action === 'active' ? 'activeAssistant' : '')
  const offer = update?.available && componentInfo(entry, update)
  const extra = offer ? control('update', esc(offer.label), 'updateLink') : ''
  return '<div class="assistantRow' + (row.active ? ' isCurrent' : '') + '">' +
    '<button type="button" class="assistantName" data-action="details" aria-expanded="' + (selected?.id === entry.id) + '">' +
    assistantLogo(entry.id) + '<span><strong id="assistant-name-' + id + '">' + esc(name) + '</strong>' +
    (caption ? '<small>' + esc(caption) + '</small>' : '') + '</span></button>' +
    '<div class="assistantState' + (failed ? ' failed' : row.status === '已验证' ? ' passed' : '') + '">' +
    (failed ? '试讲未通过' : esc(row.status)) + '</div>' +
    '<div class="assistantModel">' + picker + '</div><div class="assistantActions">' + action + '</div></div>' +
    (extra || row.restore || update?.error ? '<div class="assistantNotice">' +
      (update?.error ? '<span>' + esc(update.error) + '</span>' : '') + extra +
      (row.restore && activeAssistant(entry, current, info)
        ? '<span class="pendingModel">仍在使用 ' + esc(assistantModelLabel(current.model, info)) + '</span>' : '') +
      (row.restore ? control('restore', '恢复原模型', 'restoreModel') : '') + '</div>' : '')
}

function assistantList(items, selected, current, results, expanded, options = {}) {
  const visible = visibleAssistants(items, selected, current, expanded)
  const group = (title, entries) => {
    if (!entries.length) return ''
    return '<section class="assistantGroup" aria-label="' + title + '"><div class="assistantColumns"><h3>' +
      title + ' · ' + entries.length + '</h3><span>状态</span><span>备课模型</span><span>操作</span></div>' +
      '<ul class="assistantList">' + entries.map(entry => '<li data-assistant="' + esc(entry.id) + '">' +
        assistantRow(entry, current, results, { ...options, selected }) + '</li>').join('') + '</ul></section>'
  }
  const more = items.length - visibleAssistants(items, selected, current, false).length
  return group('已接入', visible.filter(entry => entry.availability === 'saved')) +
    group('已安装', visible.filter(entry => entry.availability === 'cli')) +
    group('未安装', visible.filter(entry => !['saved', 'cli'].includes(entry.availability))) +
    (more > 0 || expanded ? '<button type="button" class="assistantMore" aria-expanded="' + expanded + '">' +
      (expanded ? '收起列表' : '查看其他助手（' + more + '）') + icon('ChevronDown', 15) + '</button>' : '')
}
