// 直接按产品和模型选择，接入方式、手填型号和密钥留在高级设置里。
const assistantLabels = {
  workbuddy: 'WorkBuddy', buddy: 'CodeBuddy', doubao: '豆包工作', codex: 'Codex',
  claude: 'Claude', gemini: 'Gemini', qwen: '通义千问', qoder: 'Qoder', kimi: 'Kimi',
  agy: 'Antigravity', 'opencode-free': '免费试用', opencode: 'OpenCode（个人）', ollama: 'Ollama', custom: '自定义服务',
  openai: 'OpenAI', anthropic: 'Claude', google: 'Gemini', ark: '豆包 · 火山方舟',
  aliyun: '通义千问 · 百炼', moonshot: 'Kimi', zhipu: '智谱', minimax: 'MiniMax', deepseek: 'DeepSeek',
}

function assistantName(id, bundledIn) {
  return bundledIn || assistantLabels[id] || '备课助手'
}

const commonAssistants = ['agy', 'codex', 'workbuddy', 'doubao']
const standaloneSetup = ['codex', 'agy', 'buddy', 'doubao', 'opencode-free']
const freeAssistant = entry => entry?.id === 'opencode-free'
const needsFreeDownload = entry => freeAssistant(entry) && entry.availability !== 'cli' && !!entry.downloadSize
function freeLimit(info, model) {
  const limit = info?.limits?.[model]
  return limit?.retryAt > Date.now() ? limit : null
}
const isWorkBuddy = entry => entry.id === 'workbuddy' || !!entry.bundledIn
const imageCheckFailed = info => ['image_check_failed', 'component_conflict'].includes(info.status)

function installationGuide(entry) {
  const name = assistantName(entry.id)
  const mb = Math.ceil(entry.downloadSize / 1000000)
  const desktop = entry.availability === 'desktop-only' ? '已找到桌面客户端，还缺备课组件。' : ''
  if (!mb) return { text: desktop + '本机暂不支持直接安装。请展开「连接方式与手动安装」查看官方指南。' }
  return { text: desktop + '从官网下载 ' + name + ' 组件（约 ' + mb + ' MB），只装到绘本搭子目录。安装后再登录并试备课。',
    action: 'install' }
}

// 桌面端的内置入口和独立 CodeBuddy 是两种选择，安装或切换都由用户明确发起。
function codeBuddyAlternative(entry, buddy, issue) {
  const why = issue || (entry.availability === 'missing' ? '没有找到 WorkBuddy。' :
    '没有找到兼容的 WorkBuddy 内置组件。')
  if (buddy?.availability === 'cli' && !buddy.bundledIn) {
    const next = buddy.checked?.length ? '独立的 CodeBuddy 已通过试备课，可以直接选择。' :
      '本机已安装独立的 CodeBuddy。已登录可直接试备课，首次使用请用微信授权。'
    return { text: why + next, action: 'chooseBuddy' }
  }
  if (buddy?.downloadSize)
    return { text: why + '可从腾讯下载独立的 CodeBuddy（约 ' + Math.ceil(buddy.downloadSize / 1000000) +
      ' MB），只装到绘本搭子目录，需单独登录。', action: 'installBuddy' }
  return { text: why + '可在官网安装或更新 WorkBuddy 后重新查找，也可按下方指南单独安装 CodeBuddy。', action: 'workbuddy' }
}

const commandGuides = {
  codex: { name: 'Codex CLI', use: 'codex exec', login: 'codex login', npm: '@openai/codex',
    docs: 'https://developers.openai.com/codex/cli/' },
  agy: { name: 'Antigravity CLI', use: 'agy acp', login: 'agy login',
    docs: 'https://antigravity.google/docs/getting-started/?tab=cli' },
  buddy: { name: 'CodeBuddy CLI', use: 'codebuddy --print', login: 'codebuddy /login', npm: '@tencent-ai/codebuddy-code',
    docs: 'https://www.codebuddy.cn/docs/cli/installation' },
  doubao: { name: 'Doubao CLI', use: 'doubao acp serve', login: 'doubao login', npm: '@bytedance/doubao-cli --foreground-scripts',
    docs: 'https://www.npmjs.com/package/@bytedance/doubao-cli' },
}
const officialLink = (title, url) => '<a class="officialLink" href="' + esc(url) +
  '" target="_blank" rel="noopener noreferrer">' + esc(title) + icon('ArrowUpRight', 15) + '</a>'
function clientLink(id) {
  if (id === 'workbuddy') return officialLink('WorkBuddy 客户端下载', 'https://www.workbuddy.cn/')
  if (id === 'doubao') return officialLink('豆包工作客户端下载', 'https://www.doubao.com/work')
  return ''
}

function assistantDetails(entry, platform) {
  if (!entry || entry.availability === 'saved') return ''
  if (freeAssistant(entry)) return '<details class="assistantDetails"><summary>免费模型与隐私</summary>' +
    '<p>通过 OpenCode 在线处理，免登录。免费型号、额度和可用地区会变化。部分模型可能保留输入用于改进服务，请勿上传含私人信息的书页。</p>' +
    '<p>组件只装在绘本搭子目录，与个人账号分开。额度用完会停下，不会自动切换到付费模型。</p>' +
    officialLink('查看模型和数据使用说明', 'https://opencode.ai/docs/console/models/') + '</details>'
  const work = isWorkBuddy(entry)
  const id = work ? 'buddy' : entry.id
  const guide = commandGuides[id]
  if (!guide) return ''
  const installed = entry.availability === 'cli'
  const origin = !installed ? '自动备课需要' : entry.component === 'managed' ? '使用绘本搭子安装的' :
    work || entry.componentApp ? '使用 ' + esc(entry.componentApp || entry.bundledIn || 'WorkBuddy') + ' 内置的' : '使用本机的'
  const version = entry.component === 'managed' && entry.packageVersion ? ' ' + esc(entry.packageVersion) : ''
  const about = work ? '安装或更新 WorkBuddy 后可重新查找内置组件。独立 CodeBuddy 有自己的授权，登录它不会给内置组件授权。' :
    id === 'doubao' ? '优先直接传图。兼容版本也可以用内置读图功能读取本次生成的临时图片，结束后清理。豆包客户端、组件和火山方舟 API 分别授权。' :
    id === 'buddy' ? '独立组件单独登录，不读取 WorkBuddy 的对话。' : '自动备课使用命令行工具的登录状态，无需打开桌面客户端。'
  const terminal = platform === 'win32' ? 'PowerShell' : '终端'
  const command = (label, text) => '<div class="assistantCommand"><span>' + label + '</span><code>' + esc(text) +
    '</code><button type="button" class="chip" aria-label="复制' + label + '命令">复制</button></div>'
  const manual = guide.npm ? command('安装', 'npm install -g ' + guide.npm) :
    command('安装', platform === 'win32' ? 'irm https://antigravity.google/cli/install.ps1 | iex' :
      'curl -fsSL https://antigravity.google/cli/install.sh | bash')
  return '<details class="assistantDetails"><summary>连接方式与手动安装</summary>' +
    '<p>' + origin + ' ' + guide.name + version + '（<code>' + guide.use + '</code>）。' + about + '</p>' +
    '<p>手动安装' + (work ? '独立 CodeBuddy' : '') + '时，' + (guide.npm ? '先准备 Node.js 和 npm，' : '先核对官方脚本，') +
    '在' + terminal + (id === 'doubao' ? '安装，点「重新查找」。扫码登录后选择模型试备课。' :
      '依次运行以下命令。已有独立工具可跳过安装。登录后点「重新查找」。') + '</p>' +
    manual + command('登录', guide.login) +
    clientLink(work ? 'workbuddy' : id) +
    officialLink(guide.name + ' 官方指南', guide.docs) + '</details>'
}

function assistantChoices(registry, current) {
  const selected = current.model ? current.provider : ''
  const buddy = registry.local.find(x => x.id === 'buddy')
  const work = registry.local.find(x => x.id === 'workbuddy')
  // 旧配置的 buddy 可回退到内置入口。两个名字指向同一入口时只显示一份，保留原验证记录。
  const legacyBundle = buddy?.bundledIn && (selected === 'buddy' ||
    (selected !== 'workbuddy' && buddy.checked?.length && !work?.checked?.length))
  const items = registry.local.filter(x => {
    if (x.transport === 'desktop-bridge') return false
    if (freeAssistant(x)) return x.availability === 'cli' || !!x.downloadSize || selected === x.id
    if (x.id === 'workbuddy' && legacyBundle) return false
    if (x.id === 'buddy' && work && (x.bundledIn || x.availability !== 'cli') && !legacyBundle && selected !== 'buddy') return false
    return x.availability !== 'missing' || x.id === selected || commonAssistants.includes(x.id)
  })
  const saved = registry.api.find(x => x.id === selected)
  if (saved) items.push({ ...saved, availability: 'saved' })
  // 保留已有选择。优先展示通过试讲、已安装的助手，免费试用留在首屏作为备选。
  const installedCommon = items.some(x => x.availability === 'cli' &&
    (isWorkBuddy(x) || commonAssistants.includes(x.id)))
  const rank = entry => {
    if (entry.id === selected) return -1
    if (freeAssistant(entry)) return 7
    if (entry.checked?.length) return entry.id === 'agy' ? 0 : 1
    const order = commonAssistants.indexOf(isWorkBuddy(entry) ? 'workbuddy' : entry.id)
    if (entry.availability === 'cli') return order !== -1 ? 2 + order : installedCommon ? 16 : 5
    if (entry.id === 'agy' && entry.downloadSize) return 6
    return order === -1 ? 17 : (entry.availability === 'desktop-only' ? 8 : 12) + order
  }
  return items.sort((a, b) => rank(a) - rank(b))
}

const isLessonModel = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:/@+-]{0,119}$/.test(id) &&
  !/^(?:auto|default|fallback|router)$/i.test(id) && !/(?:embedding|image-gen|tts|audio-only)/i.test(id)

function assistantModel(entry, names, current) {
  if (entry.id === current.provider && current.model &&
      (current.verification !== 'expired' || !names.length || names.includes(current.model))) return current.model
  const passed = [...(entry.checked || [])].sort((a, b) => b.checkedAt - a.checkedAt)
  if (passed.length) return passed[0].model
  // 候选名称只用于决定首次试讲顺序，不代表已经验证成功。
  const candidates = names.filter(isLessonModel)
  if (freeAssistant(entry)) return candidates[0] || ''
  if (entry.id === 'doubao' && candidates.includes('seed-2-2-preview')) return 'seed-2-2-preview'
  return candidates.find(id => /(?:vision|(?:^|[-_.])vl(?:[-_.]|$)|multimodal|^glm-\d+(?:\.\d+)?v\b)/i.test(id)) || candidates[0] || ''
}

function assistantModelChoices(entry, info = {}, current, draft) {
  if (!['cli', 'saved'].includes(entry.availability) && !needsFreeDownload(entry)) return null
  const empty = placeholder => ({ names: [], value: '', placeholder })
  const state = assistantState(entry, current, info)
  if (state === '无法直接传图' || imageCheckFailed(info)) return null
  if (state === '需要登录' || state === '未获授权') return empty('登录后可选择模型')
  if (state === '需要重启') return empty('重启绘本搭子后可连接')
  if (state === '登录待确认') return empty('确认登录后读取模型')
  if (state === '需重新连接') return empty('重新连接后可选择模型')
  if (['连接中断', '检查超时', '检查未完成', '需要检查', '未读取模型', '存储不可用'].includes(state)) return empty('暂时无法读取模型')
  // 账号返回了明确列表时，不能把已移除的型号或上一个账号的试讲记录补回列表。
  const saved = entry.availability === 'saved'
  const exact = !saved && (info.detected || entry.id === 'doubao' || freeAssistant(entry))
  const listed = saved ? entry.models : info.models
  const active = current.provider === entry.id && (saved || current.verification !== 'expired') ? current.model : ''
  const checked = entry.checked || []
  const names = [...new Set([...(listed || []), ...(exact ? [] : [active, ...checked.map(r => r.model)])].filter(isLessonModel))]
  if (!names.length) return empty('暂无可用模型')
  const value = names.includes(draft) ? draft : assistantModel(
    { ...entry, checked: checked.filter(r => names.includes(r.model)) }, names, names.includes(active) ? current : {})
  return { names, value }
}

async function discoverAssistant(id, request = fetch) {
  try {
    const response = await request('/api/models/' + id)
    const info = await response.json()
    if (response.ok && Array.isArray(info?.models)) return info
    // 旧工作台在 Windows 上清理临时文件失败时会返回 400，覆盖实际的登录检查结果。
    if (response.status === 400 && /^无法读写本地文件/.test(info?.error))
      return { status: 'local_error', models: [] }
  } catch {}
  return { status: 'unavailable', models: [] }
}

// CLI 帮助只列出候选模型，不能覆盖本次登录或试讲收到的账号结果。
function discoveryWithLogin(entry, info, previous, action) {
  if (info.status !== 'suggested' || info.loggedIn != null) return info
  if (action !== 'login' && previous?.status === 'login_required') return previous
  if (entry.id === 'buddy' && !entry.bundledIn && (action === 'login' || previous?.loggedIn === true))
    return { ...info, loggedIn: true }
  return info
}

function assistantState(entry, current, info = {}) {
  if (freeAssistant(entry)) {
    if (info.status === 'no_free_models') return '暂无免费模型'
    const limited = info.models?.filter(id => freeLimit(info, id)).length
    if (limited && (!current.ready || current.provider !== entry.id || freeLimit(info, current.model)))
      return limited === info.models.length ? '免费额度受限' : '部分模型受限'
    if (needsFreeDownload(entry) && (!info.status || info.status === 'ready')) return '免登录 · 首次需下载'
  }
  if (info.status === 'quota_exhausted') return '额度已用完'
  if (info.status === 'no_image') return '无法直接传图'
  if (imageCheckFailed(info)) return '传图待检查'
  if (entry.id === 'doubao' && !entry.downloadSize && ['desktop-only', 'missing'].includes(entry.availability)) return '手动讲读'
  if (entry.id === 'doubao' && entry.availability === 'cli' && !entry.loginQrFolders &&
      current.platform === 'win32' && current.isLocal &&
      (info.status === 'local_error' || info.status === 'login_required' || info.loggedIn === false)) return '需要重启'
  if (info.loggedIn === false || info.status === 'login_required') return isWorkBuddy(entry) ? '未获授权' : '需要登录'
  if (info.status === 'storage_error') return '存储不可用'
  if (info.status === 'network_error') return '连接中断'
  if (info.status === 'timeout') return '检查超时'
  if (info.status === 'unavailable') return '需要检查'
  if (entry.id === 'agy' && info.status === 'error' && !info.models?.length) return '需要检查'
  if (entry.availability === 'missing') return entry.downloadSize ? '可安装' : '未找到'
  if (entry.availability === 'desktop-only') return '需安装组件'
  if (info.status === 'local_error')
    return entry.id === 'doubao' && entry.availability === 'cli' ? '登录待确认' : '检查未完成'
  if (entry.id === 'doubao' && entry.availability === 'cli' &&
      (['error', 'unsupported', 'unknown'].includes(info.status) || (info.models && !info.models.length))) return '未读取模型'
  if (entry.availability === 'saved' && current.requiresKey && !current.hasKey) return '需重新连接'
  if (current.provider === entry.id && current.model && info.detected && info.models &&
      !info.models.includes(current.model)) return '需换模型'
  if (current.provider === entry.id && current.model) {
    if (current.freeLimit?.retryAt > Date.now()) return '免费额度受限'
    return assistantReady(current) ? '正在使用' : '待试备课'
  }
  if (entry.checked?.length) return '已通过试备课'
  if (freeAssistant(entry)) return '免登录 · 待试备课'
  if (info.loggedIn === true) return '已登录 · 待试讲'
  if (isWorkBuddy(entry) || entry.id === 'buddy') return '授权待确认'
  return '已找到'
}

function assistantList(items, selected, current, results, expanded) {
  const free = items.find(freeAssistant)
  const limit = free ? 5 : 4
  const others = items.filter(x => x !== free)
  const subset = expanded ? others : others.slice(0, 4)
  if (!expanded && !freeAssistant(selected) && !subset.some(x => x.id === selected.id)) subset[subset.length - 1] = selected
  if (free) subset.splice(items[0] === free ? 0 : 4, 0, free)
  const cards = subset.map(entry => {
    const status = assistantState(entry, current, results.get(entry.id))
    const checked = status === '正在使用' || status === '已通过试备课'
    const showLimit = freeAssistant(entry) && !status.includes('受限')
    return '<button type="button" class="assistantChoice" data-assistant="' + esc(entry.id) +
      '" aria-pressed="' + (entry.id === selected.id) + '"><span><strong>' +
      esc(assistantName(entry.id, entry.bundledIn)) + (showLimit ? '<em>额度有限</em>' : '') +
      '</strong><small' + (checked ? ' class="passed"' : '') + '>' +
      status + '</small></span><i aria-hidden="true">' + icon('Check', 14) + '</i></button>'
  }).join('')
  return '<div class="assistantList" role="group" aria-label="备课助手">' + cards + '</div>' +
    (items.length > limit ? '<button type="button" class="assistantMore" aria-expanded="' + expanded + '">' +
      (expanded ? '收起列表' : '查看其他助手（' + (items.length - limit) + '）') + icon('ChevronDown', 15) + '</button>' : '')
}

function trialPreview(sample) {
  if (!Array.isArray(sample) || sample.length !== 2) return ''
  return '<details class="trialSample"><summary>查看两页试讲稿</summary>' + sample.map((p, i) =>
    '<article><img src="/images/bear' + (i + 1) + '.jpg" alt="试讲第 ' + (i + 1) + ' 页"><div>' +
    p.lines.map(l => '<p lang="en">' + esc(l.en) + '</p><p class="trialZh">' + esc(l.zh) + '</p>').join('') +
    '<p class="trialTip">' + esc(p.how) + '</p><p lang="en">' + esc(p.question) + '</p>' +
    '<p class="trialZh">' + esc(p.questionZh) + '</p></div></article>').join('') + '</details>'
}

const doubaoQuota = message => /^豆包工作(?:近 7 天免费|可用)额度已用完/.test(message)
const freeQuota = message => /^OpenCode 免费额度/.test(message)
const freeExhausted = message => /^OpenCode 免费额度已用完/.test(message)

function assistantProblem(stage, message) {
  if (doubaoQuota(message) || freeQuota(message) || /^免费试用/.test(message)) return message
  if (/未读全本次图片|无法核对读取的图片|没有进入只读模式/.test(message)) return message
  if (/服务配置不一致/.test(message)) return '豆包的另一个组件正在运行。请等其他任务完成后重新查找。'
  if (/^(上次试备课记录已失效|备课助手已变化)/.test(message)) return message
  if (/额度|频繁|用量/.test(message)) return '助手的使用额度不足或请求太频繁。请稍后重试，或换一个助手。'
  if (/停用|封禁/.test(message)) return '账号已停用这项服务，请检查账号状态或换一个助手。'
  if (/网络|超时|连接中断|连接失败/.test(message)) return '连接中断了。请检查电脑网络和助手是否正常运行，再试一次。'
  if (/写入|保存|读回|书库|磁盘/.test(message)) return '没能保存并重新打开试讲稿。请检查书库能否写入，以及电脑的剩余空间。'
  if (/不支持当前的推理设置/.test(message)) return '这个模型不支持当前的生成设置，请换个模型再试。'
  if (/无法使用所选模型|没有选中指定模型/.test(message)) return '当前账号无法使用这个模型。请换个模型再试。'
  if (/登录|授权|认证|API Key|密钥/.test(message)) return '需要重新登录或授权。完成后请重新查找助手。'
  if (stage === 'account') return '当前账号无法使用这项服务。请检查使用权限，或换一个助手。'
  if (stage === 'tool') return '没有连上助手。请确认已安装最新版本，然后重新查找。'
  if (stage === 'vision' && /未提供直接图片输入/.test(message))
    return '这个助手的备课组件暂时不能接收图片。请更新组件或换一个助手，无需重复登录。'
  if (stage === 'vision') return '助手没能读对两张测试图。请换一个支持看图的助手或模型再试。'
  if (stage === 'lesson') return '试讲稿内容不完整。可以再试一次，或换一个助手。'
  if (/还有一个任务/.test(message)) return '电脑上还有任务正在进行，请稍后再试。'
  return '助手暂时没有完成试备课，请稍后重试或换一个助手。'
}

function assistantGuide(entry, info, current, model, buddy) {
  const name = assistantName(entry.id, entry.bundledIn)
  const state = assistantState(entry, current, info)
  const isWork = isWorkBuddy(entry)
  if (freeAssistant(entry)) {
    const limit = freeLimit(info, model)
    // OpenCode 的免费额度可能由多个型号共用。明确用完时先提供其他助手，型号仍可手动选择。
    if (limit) return { text: limit.message, retryAt: limit.retryAt,
      action: !freeExhausted(limit.message) && info.models?.some(id => !freeLimit(info, id)) ? 'chooseModel' : 'alternative' }
    if (!needsFreeDownload(entry) && entry.availability !== 'cli')
      return { text: '这台电脑暂时无法安装免费试用组件，请选择其他助手。' }
    if (!model) return { text: info.message || (info.status === 'no_free_models' ?
      '暂时没有可用的免费模型，请稍后重新查找。' : '未能读取免费模型。请检查网络后点「重新查找」。') }
    return null
  }
  if (state === '额度已用完') return { text: info.message, action: 'alternative' }
  if (imageCheckFailed(info)) return { text: info.status === 'component_conflict' ?
    '另一个豆包组件正在运行，暂时无法检查传图。' : '暂时无法检查豆包能否直接接收书页。', action: 'client' }
  if (state === '无法直接传图' || state === '手动讲读') return {
    text: state === '无法直接传图' ? '当前豆包组件无法直接接收书页。' : '用豆包客户端讲一页，无需安装备课组件。',
    action: 'client',
  }
  if (state === '需重新连接') return { text: '这项服务的授权仅在本次运行期间有效。请在高级设置中重新连接，或选择其他助手。', action: 'advanced' }
  if (state === '未获授权') return codeBuddyAlternative(entry, buddy, 'WorkBuddy 内置组件未获授权。')
  if (state === '存储不可用') return { text: '豆包工作无法访问本机安全存储。请检查系统钥匙串或凭据管理器后重新查找，无需重复扫码。' }
  if (['需安装组件', '未找到', '可安装'].includes(state)) {
    if (isWork) return codeBuddyAlternative(entry, buddy)
    if (standaloneSetup.includes(entry.id)) return installationGuide(entry)
    const found = state === '需安装组件'
    return { text: (found ? '已找到 ' + name + '，还缺少备课组件。' : '没有找到原来的 ' + name + '。') +
      '可以换一个助手，或在高级设置中查看所需组件。', action: 'advanced' }
  }
  if (state === '需要登录') {
    if (entry.id === 'doubao') return { text: '豆包工作客户端和备课组件分别登录。扫码授权后自动读取可选模型。', action: 'login' }
    if (entry.loginSupported && ['codex', 'agy'].includes(entry.id))
      return { text: '请在浏览器登录 ' + name + ' 的备课组件。登录完成后，这里会自动更新。', action: 'login' }
    if (entry.id === 'buddy') return { text: 'CodeBuddy 需要单独授权。请在它打开的页面用微信登录，完成后回来试备课。', action: 'login' }
    return { text: '请先在电脑上登录 ' + name + ' 的备课组件，再点「重新查找」。', action: 'advanced' }
  }
  if (state === '需要重启') return {
    text: '旧版绘本搭子仍在后台运行，无法显示授权二维码。请完全退出绘本搭子再打开新版，豆包工作客户端可保持登录。',
    action: 'alternative',
  }
  if (state === '登录待确认') return {
    text: '客户端和备课组件分别登录。工作台未能读取登录状态。首次使用请扫码登录。若已扫码确认，无需重复扫码，请完全退出绘本搭子后打开新版。',
    action: 'login',
  }
  if (state === '未读取模型') return {
    text: info.status === 'unsupported' ? '当前豆包组件不支持读取模型列表。请更新组件或换一个助手。' :
      '豆包工作没有返回可用模型。请点「重新查找」，或选择其他助手。无需重复扫码。',
  }
  if (state === '检查未完成')
    return { text: '电脑暂时无法读写 ' + name + ' 的检查文件。请稍后点「重新查找」，或重新打开绘本搭子。' }
  if (state === '需要检查')
    return { text: '工作台未能检查 ' + name + '。请点「重新查找」，或重新打开绘本搭子。' }
  if (state === '连接中断')
    return { text: '没有连上 ' + name + '。请检查网络和助手是否正常运行，然后点「重新查找」。' }
  if (state === '检查超时')
    return { text: '等待 ' + name + ' 响应超时。请检查网络后点「重新查找」，无需重新安装。' }
  if (!model) {
    if (isWork) return codeBuddyAlternative(entry, buddy, 'WorkBuddy 内置组件未提供备课模型。')
    if (entry.id === 'doubao') return { text: '暂时没有找到可以备课的模型。请重新查找或换一个助手。' }
    return { text: '暂时没有找到支持看图的选项。请在助手里确认权限后重新查找，或选择其他助手。', action: 'advanced' }
  }
  return null
}

let provider = {
    provider: '',
    model: '',
    name: '选择备课助手',
    ready: false,
    isLocal: false,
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
  job = null,
  jobInfo = null,
  preview = null,
  testController = null,
  returnToPrep = null

async function providerStatus() {
  const r = await fetch('/api/status')
  if (!r.ok) throw Error()
  return r.json()
}

async function refreshProvider() {
  try {
    provider = await providerStatus()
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
  return provider.model ? assistantName(provider.provider, provider.bundledIn) : '选择备课助手'
}

function assistantReady(current) {
  return current.ready || (current.visionReady && current.checkedAt && current.freeLimit?.retryAt <= Date.now())
}

function canPrepare() {
  // 等待额度期间仍保留原讲法和已验证的模型，按钮和发送前的检查单独处理等待时间。
  if (provider.provider === 'opencode-free' && !provider.ready && !(provider.checkedAt && provider.freeLimit)) return false
  return provider.provider && provider.model && !provider.loginRequired && (!provider.requiresKey || provider.hasKey) &&
    (provider.visionReady || provider.verification === 'skipped')
}

function serviceButton() {
  if (!provider.isLocal) {
    const issue = companionIssue === 'pair' ? '等待重新配对' : companionIssue ? '等待重新连接' : ''
    return (
      '<span class="lanChip' + (issue ? ' disconnected' : '') + '" title="' + (issue || '已连接电脑书库，空闲时自动同步进度与笔记') + '">' +
      icon('Wifi', 15) +
      '<span>' + (issue || '陪读同步中') + '</span></span>'
    )
  }
  return btn(
    'settings:model',
    '<i></i><span>' + esc(providerName()) + '</span>' + icon('ChevronDown', 14),
    'serviceBadge' + (assistantReady(provider) ? ' checked' : ''),
    providerName() + (provider.loginRequired ? ' · 需要登录' : provider.freeLimit?.retryAt > Date.now() ? ' · 免费额度受限' :
      assistantReady(provider) ? ' · 已通过试备课' : provider.model ? ' · 待试备课' : ''),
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

function bookPrepHint(pages) {
  if (provider.provider !== 'opencode-free' || !canPrepare()) return ''
  const { groups, scans } = stateTools.bookBatches(pages)
  return scans.length ? '<p>全书分 ' + (groups.length + scans.length) +
    ' 批处理。免费额度用完会暂停，恢复后可继续。</p>' : ''
}

const prepLimitHint = () => canPrepare() && provider.freeLimit?.retryAt > Date.now()
  ? '<p id="prepLimit" class="warn">' + esc(provider.freeLimit.message) + '</p>' : ''

const scopeHint = ({ showLimit = true } = {}) =>
  '<div class="prepAssistant">' +
  (canPrepare() ? btn('settings:model', icon('Sparkles', 16) + esc(providerName()) + icon('ChevronRight', 15), 'chip') : '') +
  (showLimit ? prepLimitHint() : '') +
  (!canPrepare() ? '<p class="sub">' +
    (provider.verification === 'expired' ? '助手有变化，请重新试备课。' : '下一步选择助手，确认后才会发送书页。') +
    '讲读要求会保留。</p>' :
  '<p class="sub privacy">' +
  icon('Info', 15) +
  '<span>' +
  (provider.provider === 'opencode-free' ? 'OpenCode 免费模型在线' : esc(providerName())) +
  (provider.provider === 'ollama'
    ? ' 在本机离线处理。'
    : '处理书页、讲稿、年龄、听说水平和家长讲读偏好，不发送档案昵称、收藏、笔记和录音。') +
  (provider.provider === 'opencode-free' ? (esc(provider.dataNotice || '部分免费模型可能保留输入。') + '请勿上传含私人信息的书页。') : '') +
  (provider.verification === 'skipped' ? ' 已跳过试备课。' : '') +
  '</span></p>') + '</div>'

// 配置助手时只在当前窗口暂存讲读要求。回来后重建表单，重新判断能否续写，绝不自动发送书页。
function capturePrep() {
  if (!['plan', 'adjust', 'assist'].includes(panel)) return null
  const form = $('#dialogform')
  if (!form) return null
  const draft = Object.fromEntries(new FormData(form))
  const kind = panel, target = kind === 'adjust' ? book : books[+draft.book], scope = shelfId
  const pageIndex = idx
  const restore = () => {
    if (scope !== shelfId || !books.includes(target) || (kind === 'adjust' && (book !== target || idx !== pageIndex))) return
    if (kind === 'plan') prepPlan(books.indexOf(target))
    if (kind === 'adjust') adjust()
    if (kind === 'assist') confirmAssist(target, draft.only == null ? null : +draft.only)
    if (panel !== kind) return
    const fields = $('#dialogform').elements
    for (const key of ['level', 'teachLang', 'style', 'parentLevel', 'preference']) {
      if (fields[key] && draft[key] != null) fields[key].value = draft[key]
    }
    if (fields.talk) fields.talk.checked = !!draft.talk
    $('#dialogform button[type="submit"]')?.focus()
  }
  restore.dirty = form.prepInitial !== JSON.stringify(draft)
  return restore
}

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

function localToolGroups(entries) {
  // 桌面端的信息随对应 CLI 展示。保留旧接口中的 WorkBuddy 记录，但不重复计数。
  const groups = { cli: [], desktop: [], missing: [] }
  for (const entry of entries) {
    if (entry.transport === 'desktop-bridge') continue
    if (freeAssistant(entry) && entry.availability !== 'cli') continue
    if (entry.id === 'workbuddy' && entry.availability !== 'cli') continue
    if (entry.id === 'workbuddy' && entries.some(x => x.id === 'buddy' && x.bundledIn) && provider.provider === 'buddy') continue
    if (entry.id === 'buddy' && entry.bundledIn && entries.some(x => x.id === 'workbuddy') && provider.provider !== 'buddy') continue
    if (entry.availability === 'cli') groups.cli.push(entry)
    else if (entry.availability === 'desktop-only') groups.desktop.push(entry)
    else groups.missing.push(entry)
  }
  return groups
}

function localToolDetails({ cli, desktop, missing }) {
  const names = entry => esc(entry.desktopNames.join('、'))
  const cliName = entry => esc(entry.cliName || entry.name)
  const paired = cli.filter(entry => entry.desktopNames.length && entry.id === 'buddy' && !entry.bundledIn).map(entry =>
    '<p>已识别 ' + names(entry) + '。独立的 CodeBuddy CLI 需单独授权。</p>').join('')
  const pending = desktop.length ? '<details class="absent"><summary>已安装桌面端，缺少 CLI（' +
    desktop.length + '）<span>' + desktop.map(names).join('、') + '</span></summary>' +
    '<ul>' + desktop.map(entry => '<li>' + names(entry) + ' 需要 ' + cliName(entry) +
      '（<code>' + entry.commands.map(esc).join('</code> 或 <code>') + '</code>）</li>').join('') + '</ul>' +
    '<p>请安装对应的命令行工具并点击「重新查找」。若修改过 PATH，请重启绘本搭子。</p></details>' : ''
  const absent = missing.length ? '<details class="absent"><summary>未检测到的工具（' +
    missing.length + '）</summary><p>' + missing.map(entry => esc(entry.name)).join('、') + '</p></details>' : ''
  return paired || pending || absent ? '<div class="toolDiscovery">' + paired + pending + absent + '</div>' : ''
}

async function settings(initialTab = 'model') {
  await Promise.all([statusRequest, ttsStatusRequest, deviceStyleWrite])
  const manualTarget = ['work','read'].includes(view) && !['bookAudio','assist'].includes(panel) &&
    (panel !== 'plan' || books[+$('#dialogform').elements.book.value] === book)
  const audioTarget = panel === 'bookAudio' ? book : null
  const audioPage = Number($('#audioPage')?.value ?? idx)
  const audioNotes = $('#voiceNotes')?.checked
  const restore = audioTarget ? () => { if (book === audioTarget) openBookAudio(audioPage, audioNotes) } : capturePrep()
  if (modal.open) closeModal(true)
  returnToPrep = restore
  const localHost = provider.isLocal !== false
  let activeTab = !localHost ? 'audio' : ['model', 'audio', 'library', 'updates'].includes(initialTab) ? initialTab : 'model'

  const tabItems = localHost
    ? [
        ['model', 'Sparkles', '备课助手'],
        ['audio', 'Volume2', '语音与外观'],
        ['library', 'QrCode', '书库与陪读'],
        ['updates', 'RefreshCw', '软件更新'],
      ]
    : []

  popup(
    'settings',
    localHost ? '工作台设置' : '陪读设置',
    `<div class="settingsTabs" role="tablist" aria-label="设置分类" ${localHost ? '' : 'hidden'}>${tabItems
      .map(
        ([id, ic, title]) =>
          `<button type="button" role="tab" data-stab="${id}" aria-selected="${id === activeTab}" class="${id === activeTab ? 'on' : ''}">${icon(ic, 16)}<span>${title}</span></button>`,
      )
      .join('')}</div>
     <div id="stab-model" class="stabPane" ${activeTab === 'model' ? '' : 'hidden'}></div>
     <div id="stab-audio" class="stabPane" ${activeTab === 'audio' ? '' : 'hidden'}></div>
     <div id="stab-library" class="stabPane" ${activeTab === 'library' ? '' : 'hidden'}></div>
     ${localHost ? '<div id="stab-updates" class="stabPane" ' + (activeTab === 'updates' ? '' : 'hidden') + '></div>' : ''}`,
    null,
    true,
  )

  const tabBtns = [...modal.querySelectorAll('[data-stab]')]
  let startScan, loadLan
  function switchTab(id) {
    if (activeTab === 'audio' && id !== 'audio') stopPreview()
    activeTab = id
    for (const b of tabBtns) {
      const on = b.dataset.stab === id
      b.classList.toggle('on', on)
      b.setAttribute('aria-selected', String(on))
      b.tabIndex = on ? 0 : -1
    }
    for (const [pid] of tabItems) {
      const el = $('#stab-' + pid)
      if (el) el.hidden = pid !== id
    }
    if (id === 'model' && startScan) {
      startScan()
      startScan = null
    }
    if (id === 'library') loadLan?.()
    if (id === 'updates') syncUpdates()
    else $('#restartWarning')?.remove()
  }
  tabBtns.forEach((b, index) => {
    const id = b.dataset.stab
    b.onclick = () => switchTab(id)
    b.tabIndex = activeTab === id ? 0 : -1
    b.id = 'tab-' + id
    b.setAttribute('aria-controls', 'stab-' + id)
    const pane = $('#stab-' + id)
    pane.setAttribute('role', 'tabpanel')
    pane.setAttribute('aria-labelledby', b.id)
    b.onkeydown = event => {
      const count = tabBtns.length
      const next = { ArrowRight: (index + 1) % count, ArrowLeft: (index + count - 1) % count,
        Home: 0, End: count - 1 }[event.key]
      if (next == null) return
      event.preventDefault()
      tabBtns[next].click()
      tabBtns[next].focus()
    }
  })

  // ========== Tab 1: 备课助手（仅电脑端） ==========
  if (localHost) {
    const paneModel = $('#stab-model')
    paneModel.innerHTML = `<div class="prefHead"><h3 id="assistantHeading">选择备课助手</h3><button id="rescan" type="button" class="chip">${icon('RefreshCw', 14)}重新查找</button></div>
      <section id="assistantArea"></section>
      <details id="guidedPicker" hidden><summary>更换备课模型</summary><select id="guidedModel" aria-label="备课模型" aria-describedby="testStatus"></select></details>
      <div id="advancedModel" hidden>
        <div class="sourceTabs" role="tablist" aria-label="模型来源"><button type="button" role="tab" data-source="local" aria-selected="true">${icon('Monitor', 16)}本机工具</button><button type="button" role="tab" data-source="api" aria-selected="false">${icon('LockKeyhole', 16)}API Key / 本机代理</button></div>
        <section id="pickArea"></section>
      </div>
      <ol id="modelChecks" aria-label="备课能力检测" hidden></ol>
      <div role="status" aria-live="polite" id="testStatus"></div>
      <div id="trialResult" hidden></div>
      <div id="assistantHelp" hidden></div>
      <div id="loginImage" hidden></div>
      <div class="row endRow">
        <button type="button" id="advancedToggle" class="modeSwitch" aria-controls="advancedModel" aria-expanded="false" disabled>${icon('SlidersHorizontal', 16)}高级设置</button>
        <div class="grow"></div>
        <div id="assistantExtras" hidden></div>
        <button type="button" id="probe" class="chip" hidden>重新试备课</button>
        <button type="button" id="stopProbe" class="chip" hidden>停止检测</button>
        <span id="checkElapsed" hidden></span>
        <button type="button" id="saveModelBtn" class="primary" hidden>试备课并使用</button>
      </div>`

    const pickArea = $('#pickArea')
    const assistantArea = $('#assistantArea')
    const extras = $('#assistantExtras')
    const help = $('#assistantHelp')
    const canUseClient = () => !advanced && !returnToPrep && view === 'work' && book?.pages[idx]
    function renderHelp(entry) {
      help.innerHTML = assistantDetails(entry, provider.platform)
      help.hidden = !help.innerHTML
      if (!help.hidden && canUseClient() && !freeAssistant(entry)) {
        help.insertAdjacentHTML('beforeend', btn('clientPage', '用其他 AI 帮我写', 'modeSwitch'))
      }
      for (const button of help.querySelectorAll('.assistantCommand button')) {
        button.onclick = async () => {
          const code = button.previousElementSibling
          try {
            await navigator.clipboard.writeText(code.textContent)
            button.textContent = '已复制'
            setTimeout(() => { button.textContent = '复制' }, 1600)
          } catch {
            const range = document.createRange()
            range.selectNodeContents(code)
            const selection = window.getSelection()
            selection.removeAllRanges()
            selection.addRange(range)
            notice('已选中命令，请手动复制。')
          }
        }
      }
    }
    const loginImage = $('#loginImage')
    const toggle = $('#advancedToggle')
    const results = new Map()
    const picker = $('#guidedPicker')
    const modelSelect = $('#guidedModel')
    const modelDrafts = new Map()
    let advanced = false, expanded = false, selected, guidedModel = ''
    const metric = $('#testStatus')
    const trialResult = $('#trialResult')
    const samples = new Map()
    const saveBtn = $('#saveModelBtn')
    const probeBtn = $('#probe')
    const sourceBtns = [...paneModel.querySelectorAll('[data-source]')]
    let registry = null
    let source = provider.requiresKey || provider.provider === 'custom' ? 'api' : 'local'
    let generation = 0
    let retryTimer
    modal.addEventListener('close', () => clearTimeout(retryTimer), { once: true })

    function setMetric(txt, cls = '') {
      clearTimeout(retryTimer)
      metric.className = cls
      // 窄屏可能截断下拉框中的型号后缀，试讲前单独展示留存说明。
      const form = (selected || advanced) && (cls === 'good' || (!cls && txt)) && readModelForm()
      const dataNotice = form?.provider === 'opencode-free' && results.get(form.provider)?.modelNotices?.[form.model]
      metric.textContent = txt + (dataNotice || '')
      const example = cls === 'good' && samples.get(checkedAt(readModelForm()))
      trialResult.innerHTML = example ? trialPreview(example) : ''
      trialResult.hidden = !trialResult.innerHTML
    }

    function readModelForm() {
      if (!advanced) return {
        provider: selected.id, model: guidedModel, key: '', skipVerify: false,
        endpoint: selected.id === 'custom' ? provider.endpoint : '',
      }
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
    const stageNames = () => {
      const id = advanced ? $('#source')?.value : selected?.id
      return [advanced ? (source === 'api' ? '接口' : '工具') : '连接',
        id === 'opencode-free' ? '模型' : id === 'ollama' ? '服务' : '账号', '识图', '试备课']
    }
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
      if (!advanced) return describeAssistant()
      if (testController || !$('#modelChoice') || $('#modelChoice').disabled) return
      const f = readModelForm()
      const same = currentForm(f)
      const checked = checkedAt(f)
      const skip = $('#skipVerify')
      const current = same && !!checked
      saveBtn.hidden = false
      $('#modelOrigin').hidden = !!checked
      skip.closest('label').hidden = !!checked || f.provider === 'opencode-free'
      if (checked || f.provider === 'opencode-free') skip.checked = false
      const limit = freeLimit(results.get(f.provider), f.model)
      if (limit) return showGuide({ text: limit.message, retryAt: limit.retryAt })
      saveBtn.disabled = !f.model
      probeBtn.hidden = !checked
      const all = Object.fromEntries(stages.map(k => [k, 'passed']))
      drawChecks(checked ? all : same && provider.visionReady ? { vision: 'passed' } : {})
      saveBtn.textContent = current ? (returnToPrep ? '返回备课' : '完成') : checked ? '使用此模型' : f.skipVerify ? '跳过检测并使用' : '检测并使用'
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

    function showGettingStarted(items) {
      ++generation
      selected = null
      guidedModel = ''
      picker.hidden = extras.hidden = rail.hidden = saveBtn.hidden = probeBtn.hidden = help.hidden = true
      saveBtn.disabled = true
      const free = items.find(freeAssistant)
      const existing = items.find(item => !freeAssistant(item))
      const action = (id, title, detail) =>
        '<button type="button" class="startOption" data-start="' + id + '"><span><strong>' + title +
        '</strong><small>' + detail + '</small></span>' + icon('ChevronRight',17) + '</button>'
      $('#assistantHeading').textContent = '想怎么准备讲稿？'
      assistantArea.innerHTML = '<div class="startOptions">' +
        (free ? action('free','免费试讲', '免登录，使用测试图和样书。' + (needsFreeDownload(free) ? '需先下载组件，' : '') + '额度有限。') : '') +
        (existing ? action('existing','使用已有助手','查看这台电脑上的助手，登录后先试讲。') : '') +
        (manualTarget ? action('manual','手写本页','自己写或粘贴讲稿，无需登录。') : '') + '</div>'
      setMetric('')
      assistantArea.querySelectorAll('[data-start]').forEach(button => {
        button.onclick = () => {
          if (button.dataset.start === 'manual') {
            const restore = returnToPrep
            closeModal(true)
            editPage(restore)
            return
          }
          chooseAssistant(button.dataset.start === 'free' ? free.id : existing.id)
          assistantArea.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true })
        }
      })
    }

    function renderChoices() {
      $('#assistantHeading').textContent = '选择备课助手'
      const focused = assistantArea.contains(document.activeElement) && document.activeElement.dataset.assistant
      const items = assistantChoices(registry, provider)
      const offerStart = !provider.model && !items.some(item => item.checked?.length)
      assistantArea.innerHTML = (offerStart ? '<button class="modeSwitch" type="button" data-start-back>' +
        icon('ChevronLeft', 16) + '返回讲稿准备方式</button>' : '') + assistantList(items, selected, provider, results, expanded)
      const back = assistantArea.querySelector('[data-start-back]')
      if (back) back.onclick = () => {
        if (testController) return
        showGettingStarted(items)
        assistantArea.querySelector('[data-start]')?.focus()
      }
      for (const button of assistantArea.querySelectorAll('[data-assistant]')) {
        if (button.dataset.assistant === focused) button.focus({ preventScroll: true })
        button.onclick = () => {
          if (button.dataset.assistant === selected.id) return
          chooseAssistant(button.dataset.assistant)
          assistantArea.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true })
        }
      }
      const more = assistantArea.querySelector('.assistantMore')
      if (more) more.onclick = () => {
        expanded = !expanded
        renderChoices()
        assistantArea.querySelector('.assistantMore')?.focus({ preventScroll: true })
      }
    }

    function renderModelChoices(info) {
      const choice = assistantModelChoices(selected, info, provider, modelDrafts.get(selected.id))
      picker.hidden = !choice?.value
      guidedModel = choice?.value || ''
      modelSelect.disabled = !guidedModel
      if (!choice) return
      if (!guidedModel) {
        modelSelect.innerHTML = opt([['', choice.placeholder]], '')
        return
      }
      const labels = info.modelLabels || {}
      const labelFor = id => Object.hasOwn(labels, id) && labels[id] || id
      const names = choice.names.map(labelFor)
      const options = choice.names.map(id => {
        const title = labelFor(id)
        const name = names.indexOf(title) !== names.lastIndexOf(title) ? title + ' (' + id + ')' : title
        const active = provider.provider === selected.id && provider.model === id && assistantReady(provider)
        const passed = selected.checked?.some(record => record.model === id)
        if (freeLimit(info, id)) return [id, name + ' · 稍后再试']
        return [id, name + (active ? ' · 正在使用' : passed ? ' · 已通过试备课' : '')]
      })
      modelSelect.innerHTML = opt(options, guidedModel)
    }

    modelSelect.onchange = () => {
      if (advanced || testController || modelSelect.disabled || !modelSelect.value) return
      modelDrafts.set(selected.id, modelSelect.value)
      describeAssistant()
    }

    function offerModelPicker() {
      extras.hidden = false
      extras.innerHTML = '<button type="button" class="chip">' + (freeAssistant(selected) ? '换个免费模型' : '换个模型') + '</button>'
      extras.querySelector('button').onclick = () => {
        picker.open = true
        modelSelect.focus()
        modelSelect.scrollIntoView({ block: 'nearest' })
        try { modelSelect.showPicker?.() } catch {}
      }
    }

    function showGuide(guide) {
      rail.hidden = probeBtn.hidden = saveBtn.hidden = true
      saveBtn.disabled = true
      setMetric(guide.text, guide.retryAt ? 'bad' : '')
      // 等待结束只恢复按钮，不代替家长重新开始试讲。
      if (guide.retryAt) retryTimer = setTimeout(() => {
        if (!modal.open || !pickArea.isConnected || testController) return
        if (!advanced) renderChoices()
        describeSelection()
      }, guide.retryAt - Date.now())
      extras.hidden = !guide.action
      if (guide.action === 'chooseModel') return offerModelPicker()
      if (guide.action === 'client') {
        if (canUseClient()) {
          help.querySelector('.modeSwitch')?.remove()
          setMetric(guide.text + (imageCheckFailed(results.get(selected.id) || {}) ?
            '可以先请其他 AI 写这一页，或稍后点「重新查找」。' : '把图片和讲读要求复制到客户端即可。整本自动备课请换一个助手。'))
          extras.innerHTML = btn('clientPage', '用其他 AI 帮我写', 'primary')
          return
        }
        setMetric(guide.text + '打开书页后，点「AI 改写 → 用其他 AI 帮我写」。自动准备整本请换一个助手。')
      }
      if (guide.action === 'alternative' || guide.action === 'client') {
        const another = assistantChoices(registry, provider).find(item => item.availability === 'cli' &&
          item.id !== selected.id && results.get(item.id)?.status !== 'no_image')
        if (!another) { extras.hidden = true; return }
        extras.innerHTML = '<button type="button" class="chip">查看 ' +
          esc(assistantName(another.id, another.bundledIn)) + ' 模型</button>'
        extras.querySelector('button').onclick = () => chooseAssistant(another.id)
      } else if (guide.action === 'chooseBuddy') {
        extras.innerHTML = '<button type="button" class="primary">选择 CodeBuddy</button>'
        extras.querySelector('button').onclick = () => chooseAssistant('buddy')
      } else if (guide.action === 'workbuddy') {
        extras.innerHTML = clientLink('workbuddy')
      } else if (guide.action === 'installBuddy' || guide.action === 'install' || guide.action === 'login') {
        const target = guide.action === 'installBuddy' ? 'buddy' : selected.id
        const login = guide.action === 'login'
        const caption = !login ? icon('Download', 17) + '下载并安装 ' + assistantName(target) :
          target === 'buddy' ? '微信登录 CodeBuddy' : target === 'doubao' ? icon('QrCode', 17) + '扫码登录豆包' :
          '登录 ' + assistantName(target)
        extras.innerHTML = '<button type="button" class="primary">' + caption + '</button>'
        extras.querySelector('button').onclick = () => runSetup(login ? 'login' : 'install', target)
      } else if (guide.action === 'advanced') {
        // 高级设置按钮始终可见，避免同时出现两个相同的入口。
        extras.hidden = true
      }
    }

    async function runSetup(action, target = selected?.id, trialModel) {
      if (testController || !standaloneSetup.includes(target) || advanced) return
      const name = assistantName(target)
      const control = testController = new AbortController()
      const installing = action === 'install'
      const controls = [...paneModel.querySelectorAll('button,select')].filter(el => !el.disabled && el !== stopBtn)
      controls.forEach(el => { el.disabled = true })
      stopBtn.hidden = stopBtn.disabled = false
      stopBtn.textContent = installing ? '取消安装' : '取消登录'
      stopBtn.onclick = () => { stopBtn.disabled = true; control.abort() }
      setMetric(installing ? '正在连接 ' + name + ' 下载服务…' :
        target === 'buddy' ? '请在腾讯页面用微信扫码，并在手机上确认登录。登录页约 5 分钟内有效。' :
        target === 'doubao' ? '正在获取登录二维码…' : '请在浏览器中完成 ' + name + ' 登录…', 'checking')
      if (trialModel) saveBtn.hidden = true
      extras.hidden = true
      extras.innerHTML = ''
      stopBtn.focus({ preventScroll: true })
      let done = false
      try {
        const response = await fetch('/api/assistant/setup', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: control.signal,
          body: JSON.stringify({ provider: target, action, confirm: true }),
        })
        await readModelStream(response, event => {
          if (control.signal.aborted || !extras.isConnected) return
          if (target === 'doubao' && !installing && event.qr?.startsWith('data:image/png;base64,')) {
            setMetric('请用手机扫码完成豆包登录。请勿分享二维码。')
            loginImage.hidden = false
            loginImage.innerHTML = '<img class="loginQR" alt="豆包登录二维码">'
            loginImage.querySelector('img').src = event.qr
            // 图片已预留正方形空间。矮窗口同时露出二维码和下方的取消按钮。
            if (!paneModel.hidden) stopBtn.scrollIntoView({ block: 'end' })
          } else if (event.retrying) setMetric('下载中断，正在重新连接…', 'checking')
          else if (event.unpacking) setMetric('校验通过，正在安装到本机…', 'checking')
          else if (event.percent != null) setMetric('正在下载 ' + name + ' 组件 · ' + event.percent + '%', 'checking')
        })
        control.signal.throwIfAborted()
        done = true
      } catch (e) {
        if (assistantArea.isConnected) {
          describeAssistant()
          setMetric(control.signal.aborted ? (installing ? '已取消安装。' : '已取消登录。') :
            (e instanceof TypeError ? '电脑连接中断，请重新查找。' : e.message), control.signal.aborted ? '' : 'bad')
        }
      } finally {
        loginImage.hidden = true
        loginImage.innerHTML = ''
        if (testController === control) testController = null
        controls.forEach(el => { el.disabled = false })
        stopBtn.hidden = true
        stopBtn.textContent = '停止检测'
        if (done && assistantArea.isConnected) {
          extras.hidden = true
          extras.innerHTML = ''
          scan(action, target, trialModel)
        } else if (assistantArea.isConnected && !paneModel.hidden) {
          extras.querySelector('button')?.focus()
        }
      }
    }

    function describeAssistant() {
      if (!selected || advanced || !assistantArea.isConnected) return
      const info = results.get(selected.id) || {}
      renderModelChoices(info)
      extras.innerHTML = ''
      extras.hidden = true
      const guide = assistantGuide(selected, info, provider, guidedModel, registry.local.find(x => x.id === 'buddy'))
      if (guide) return showGuide(guide)
      const f = readModelForm()
      const checked = checkedAt(f)
      const current = currentForm(f)
      saveBtn.hidden = saveBtn.disabled = false
      probeBtn.hidden = !checked
      saveBtn.textContent = checked ? (current ? (returnToPrep ? '返回备课' : '完成') : '使用这个模型') : '试备课并使用'
      drawChecks(checked ? Object.fromEntries(stages.map(k => [k, 'passed'])) :
        current && provider.visionReady ? { vision: 'passed' } : {})
      if (checked) {
        const date = new Date(checked).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
        setMetric(date + ' 已通过试备课，能看图、写双语讲稿并保存。' + (source === 'api' ? '本次运行期间有效。' : ''), 'good')
      } else {
        const intro = assistantState(selected, provider, info) === '需换模型' ? '原模型不在当前列表中，请重新选择。' :
          selected.id === provider.provider && provider.verification === 'expired' ? '助手有变化，请重新试备课。' :
          current && provider.verification === 'failed' ? '上次检测未通过。' :
          current && provider.verification === 'skipped' ? '之前跳过了检测。' : ''
        if (freeAssistant(selected)) {
          const download = needsFreeDownload(selected)
          saveBtn.textContent = download ? '下载并免费试讲' : '免费试讲并使用'
          rail.hidden = download
          const size = download ? '首次下载约 ' + Math.ceil(selected.downloadSize / 1000000) + ' MB。' : ''
          setMetric(intro + size + '仅发送两张测试图和两页样书给 OpenCode，通过后启用。免费额度有限，整本备课可能中途暂停。')
          return
        }
        const route = info.imageTransport === 'attachments' ? '豆包会读取本次临时图片，结束后清理。' :
          isWorkBuddy(selected) ? '将用 WorkBuddy 内置组件试讲，确认账号权限。' :
          selected.id === 'buddy' ? (info.loggedIn ? '微信登录成功。' : '首次使用请先微信登录，已登录可直接试讲。') : ''
        setMetric(intro + route + '用两张测试图和两页样书试讲，不会发送你的绘本。' +
          (selected.id === 'ollama' ? '在这台电脑上完成。' : '会使用助手额度。') + '通过后自动启用。')
        if (selected.id === 'buddy' && !selected.bundledIn && info.loggedIn == null) {
          extras.hidden = false
          extras.innerHTML = '<button type="button" class="chip">微信登录</button>'
          extras.querySelector('button').onclick = () => runSetup('login')
        }
      }
    }

    function recordDiscovery(entry, result, action) {
      const info = discoveryWithLogin(entry, result, results.get(entry.id), action)
      results.set(entry.id, info)
      if (freeAssistant(entry) && provider.provider === entry.id &&
          (info.status === 'no_free_models' || (info.detected && !info.models.includes(provider.model)))) {
        provider = { ...provider, ready: false, visionReady: false, verification: 'expired' }
        refreshBadge()
      }
      if (info.detected && Array.isArray(info.models)) {
        if (!info.models.includes(modelDrafts.get(entry.id))) modelDrafts.delete(entry.id)
        if (entry.checked) entry.checked = entry.checked.filter(record => info.models.includes(record.model))
      }
      if (info.loggedIn === false || info.status === 'login_required' || info.status === 'no_image') {
        modelDrafts.delete(entry.id)
        entry.checked = []
        if (provider.provider === entry.id) {
          provider = { ...provider, loginRequired: info.status !== 'no_image', visionReady: false, ready: false,
            verification: info.status === 'no_image' ? 'failed' : provider.verification }
          refreshBadge()
        }
      }
    }

    async function chooseAssistant(id, setupAction, trialModel) {
      const n = ++generation
      const items = assistantChoices(registry, provider)
      selected = items.find(x => x.id === id) || items[0]
      renderHelp(selected)
      picker.open = false
      guidedModel = ''
      picker.hidden = true
      extras.hidden = rail.hidden = saveBtn.hidden = probeBtn.hidden = true
      saveBtn.disabled = true
      if (!selected) {
        assistantArea.innerHTML = ''
        return setMetric('电脑上还没有可用的助手。安装后请点「重新查找」，也可以打开高级设置。')
      }
      source = selected.availability === 'saved' ? 'api' : 'local'
      renderChoices()
      if (selected.availability === 'cli' || needsFreeDownload(selected)) {
        setMetric(freeAssistant(selected) ? '正在查找免费且能看图的模型…' :
          selected.id === 'doubao' ? '正在检查豆包工作并读取模型，首次连接可能需要几十秒…' :
          '正在检查 ' + assistantName(selected.id, selected.bundledIn) + '…', 'checking')
        const info = await discoverAssistant(selected.id)
        if (n !== generation || !assistantArea.isConnected) return
        recordDiscovery(selected, info, setupAction)
        renderChoices()
      }
      describeAssistant()
      if (trialModel && freeAssistant(selected) && !paneModel.hidden) {
        // 只延续用户明确发起的那一次下载和试讲。安装期间型号下架或切换了助手就停下。
        if (selected.availability === 'cli' && trialModel === guidedModel && !saveBtn.disabled)
          return submitModel(true)
        if (guidedModel) setMetric('免费模型列表已变化，未开始试讲。请重新选择模型。', 'bad')
      }
      if (setupAction && !paneModel.hidden) {
        const next = guidedModel ? picker.querySelector('summary') : extras.querySelector('button')
        next?.focus()
        next?.scrollIntoView({ block: 'nearest' })
      }
    }

    function switchMode() {
      if (!registry || testController) return
      const id = advanced ? $('#source')?.value : selected?.id
      advanced = !advanced
      $('#advancedModel').hidden = !advanced
      assistantArea.hidden = advanced
      picker.hidden = true
      extras.hidden = true
      toggle.setAttribute('aria-expanded', String(advanced))
      toggle.innerHTML = advanced ? icon('ArrowLeft', 16) + '返回助手列表' : icon('SlidersHorizontal', 16) + '高级设置'
      $('#assistantHeading').textContent = advanced ? '高级设置' : '选择备课助手'
      if (advanced) {
        if (!registry.local.some(x => x.availability === 'cli') && !selected?.desktopNames?.length) source = 'api'
        drawSource(id)
      } else {
        pickArea.innerHTML = ''
        chooseAssistant(id)
      }
      $('#assistantHeading').scrollIntoView({ block: 'nearest' })
    }

    function modelOptions(entry, names, chosen) {
      if (freeAssistant(entry)) {
        const labels = results.get(entry.id)?.modelLabels || {}
        return opt(names.map(id => [id, labels[id] || id]), names.includes(chosen) ? chosen : names[0])
      }
      const passed = source === 'local' ? (entry.checked || []).map(r => r.model) : []
      const others = [...new Set([...names, ...(chosen && chosen !== 'manual' ? [chosen] : [])])].filter(id => !passed.includes(id))
      const selected = chosen || passed[0] || others[0] || 'manual'
      const labels = results.get(entry.id)?.modelLabels || {}
      const title = id => Object.hasOwn(labels, id) ? labels[id] + ' (' + id + ')' : id
      const options = others.map(id => [id, title(id)])
      const group = passed.length
        ? '<optgroup label="实测可备课">' + opt(passed.map(id => [id, '✓ ' + title(id)]), selected) + '</optgroup>' : ''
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
      if (!advanced) return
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
      const draft = modelDrafts.get(entry.id)
      const exact = results.get(entry.id)?.detected
      const chosen = draft && (names.includes(draft) || entry.checked?.some(r => r.model === draft)) ? draft :
        provider.provider === entry.id && (!exact || names.includes(provider.model)) ? provider.model : ''
      const pick = $('#modelChoice')
      if (!pick) return
      pick.disabled = false
      pick.innerHTML = modelOptions(entry, names, chosen)
      $('#modelOrigin').textContent = explanation
      const update = () => {
        $('#manual').hidden = pick.value !== 'manual'
        describeSelection()
      }
      pick.onchange = () => {
        if (pick.value !== 'manual') modelDrafts.set(entry.id, pick.value)
        $('#skipVerify').checked = false
        update()
      }
      update()
    }

    async function chooseSource() {
      const id = $('#source').value
      const entry = registry[source].find((x) => x.id === id)
      renderHelp(source === 'local' ? entry : null)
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
        <label class="tick smallTick"${freeAssistant(entry) ? ' hidden' : ''}><input type="checkbox" id="skipVerify"><span>跳过检测，直接使用这个模型</span></label>`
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
        recordDiscovery(entry, info)
        $('#source').selectedOptions[0].textContent = toolLabel(entry)
        if (['no_image', 'quota_exhausted'].includes(info.status) || imageCheckFailed(info) ||
            (freeAssistant(entry) && !info.models?.length)) {
          $('#modelChoice').innerHTML = '<option>' + assistantState(entry, provider, info) + '</option>'
          $('#skipVerify').closest('label').hidden = true
          saveBtn.hidden = true
          setMetric(info.message, 'bad')
          return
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
          if (freeAssistant(entry)) {
            $('#modelChoice').innerHTML = '<option>暂时无法读取免费模型</option>'
            $('#skipVerify').closest('label').hidden = saveBtn.hidden = true
            return setMetric('请检查网络后重新查找免费模型。', 'bad')
          }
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
        renderHelp(null)
        rail.hidden = probeBtn.hidden = true
        saveBtn.disabled = true
        setMetric('')
        return
      }
      $('#source').onchange = chooseSource
      chooseSource()
    }

    async function scan(setupAction, target, trialModel) {
      const current = target || (advanced ? $('#source')?.value : selected?.id)
      help.hidden = true
      picker.hidden = true
      saveBtn.disabled = toggle.disabled = true
      probeBtn.hidden = rail.hidden = extras.hidden = saveBtn.hidden = true
      const n = ++generation
      const rescan = $('#rescan')
      rescan.disabled = true
      const area = advanced ? pickArea : assistantArea
      area.inert = true
      setMetric('正在查找电脑上的助手…', 'checking')
      area.setAttribute('aria-busy', 'true')
      try {
        // 登录或安装后重新读取当前服务和验证记录，避免沿用上次扫描时的授权状态。
        const [r, latest] = await Promise.all([fetch('/api/catalog'), providerStatus()])
        if (!r.ok || !latest.isLocal) throw Error()
        const list = await r.json()
        if (!modal.open || panel !== 'settings' || generation !== n || !pickArea.isConnected) return
        provider = latest
        refreshBadge()
        registry = list
        results.clear()
        toggle.disabled = false
        const items = assistantChoices(list, latest)
        if (advanced) drawSource(current)
        else if (!current && !latest.model && !items.some(item => item.checked?.length) && items.length)
          showGettingStarted(items)
        else chooseAssistant(current, setupAction, trialModel)
      } catch {
        if (generation === n && pickArea.isConnected) {
          area.innerHTML = ''
          registry = null
          rail.hidden = saveBtn.hidden = true
          setMetric('没有连接到电脑服务，请启动绘本搭子后重新查找。', 'bad')
        }
      } finally {
        rescan.disabled = false
        area.inert = false
        area.removeAttribute('aria-busy')
      }
    }

    async function submitModel(forceTest = false) {
      if (testController || (saveBtn.disabled && !forceTest)) return
      const f = readModelForm()
      if (!f.provider || !f.model || (advanced && $('#modelChoice').disabled)) return
      if (!advanced && needsFreeDownload(selected)) {
        modelDrafts.set(f.provider, f.model)
        return runSetup('install', f.provider, f.model)
      }
      if (!forceTest && currentForm(f) && checkedAt(f)) return closeModal()
      const control = new AbortController()
      testController = control
      const testing = forceTest || (!f.skipVerify && !checkedAt(f))
      const states = {}
      const controls = [...paneModel.querySelectorAll('input, select, button')].filter(el => el !== stopBtn && !el.disabled)
      controls.forEach(el => { el.disabled = true })
      probeBtn.hidden = true
      extras.hidden = true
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
      setMetric(testing ? '正在连接备课助手…' : '正在保存助手设置…', 'checking')
      let failure = '', stopped = false, retryModel = false, noImageInput = false, sample
      try {
        const response = await fetch('/api/provider', {
          method: 'POST',
          signal: control.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...f, test: testing, stream: true, skipVerify: f.skipVerify && !forceTest,
            useChecked: !testing && !f.skipVerify }),
        })
        const result = await readModelStream(response, event => {
          if (!event.check || !pickArea.isConnected || control.signal.aborted) return
          const { stage, status, detail } = event.check
          if (stage === 'lesson' && status === 'passed') sample = event.check.sample
          states[stage] = status
          drawChecks(states)
          if (detail) setMetric(advanced ? detail : ({
            tool: '正在连接助手…', account: f.provider === 'opencode-free' ? '正在核对免费模型…' : '正在确认账号授权…',
            vision: '正在核对两张测试图…',
            lesson: detail.includes('保存') ? '正在检查讲稿能否保存并重新打开…' : '正在为两页样书编写讲稿和家长提示…',
          })[stage], 'checking')
        })
        if (!pickArea.isConnected) return
        provider = result
        if (sample && result.ready) samples.set(result.checkedAt, sample)
        refreshBadge()
        modelDrafts.set(f.provider, f.model)
        updateChecked(f, result.checkedAt)
        if (!advanced) renderChoices()
        if ($('#secret')) {
          $('#secret').value = ''
          if (result.hasKey) $('#secret').placeholder = '留空沿用本次密钥'
        }
        if ($('#skipVerify')) $('#skipVerify').checked = false
        if ($('#endpointInput')) $('#endpointInput').value = result.endpoint || ''
        notice((result.ready ? '已启用 ' : '已跳过检测并使用 ') + providerName())
      } catch (e) {
        stopped = control.signal.aborted
        if (!stopped) {
          const failed = stages.indexOf(e.stage)
          if (failed >= 0) {
            for (const key of stages) if (states[key] === 'running' || stages.indexOf(key) > failed) delete states[key]
            states[e.stage] = 'failed'
            if (!freeQuota(e.message)) updateChecked(f, null)
          }
          const reason = e instanceof TypeError ? '本机服务连接中断。' : e.message
          if (f.provider === 'opencode-free' && e.retryAt > Date.now()) {
            const info = results.get(f.provider) || {}
            const limits = { ...info.limits, [f.model]: { retryAt: e.retryAt, message: reason } }
            results.set(f.provider, { ...info, limits })
          }
          noImageInput = e.stage === 'vision' && reason.includes('未提供直接图片输入')
          retryModel = e.stage === 'vision' || e.stage === 'lesson' || freeQuota(reason) ||
            /无法使用所选模型|没有选中指定模型|其他免费模型/.test(reason)
          failure = advanced ? (failed >= 0 ? stageNames()[failed] + '未通过。' : '') + reason :
            assistantProblem(e.stage, reason)
          if (source === 'local' && e.stage === 'account' && /未通过授权|未登录|登录已过期|需要登录|未获授权/.test(reason)) {
            const entry = registry.local.find(item => item.id === f.provider)
            if (entry) recordDiscovery(entry, { status: 'login_required', loggedIn: false })
          }
          if (!advanced && f.provider === 'doubao' && reason.includes('安全存储'))
            recordDiscovery(selected, { status: 'storage_error' })
          if (!advanced && f.provider === 'doubao' && doubaoQuota(reason))
            recordDiscovery(selected, { ...results.get(f.provider), status: 'quota_exhausted', message: reason })
          if (!advanced && e.stage === 'tool' && reason.includes('记录已失效')) selected.checked = []
        }
        await refreshProvider()
      } finally {
        clearInterval(timer)
        if (testController === control) testController = null
        controls.forEach(el => { el.disabled = false })
        if (modal.open && panel === 'settings' && pickArea.isConnected) {
          elapsed.hidden = stopBtn.hidden = true
          if (!advanced) renderChoices()
          describeSelection()
          if (failure && !freeLimit(results.get(f.provider), f.model)) {
            const guide = !advanced && assistantGuide(selected, results.get(f.provider) || {}, provider, guidedModel,
              registry.local.find(x => x.id === 'buddy'))
            if (guide) showGuide(guide)
            else if (!advanced && (noImageInput || freeExhausted(failure))) {
              showGuide({ text: failure + ' 本次未切换助手。', action: 'alternative' })
              metric.className = 'bad'
            } else {
              drawChecks(states)
              setMetric(failure + (advanced ? '' : ' 本次未切换助手。'), 'bad')
              if (!advanced && modelSelect.options.length > 1 && retryModel) offerModelPicker()
            }
          }
          if (stopped) setMetric('已停止检测，保留之前的助手设置。')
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
    toggle.onclick = switchMode
    $('#rescan').onclick = () => scan()
    saveBtn.onclick = () => submitModel(false)
    probeBtn.onclick = () => {
      if (advanced) return submitModel(true)
      probeBtn.hidden = true
      setMetric('将重新用测试图和两页样书试讲。' + (selected.id === 'ollama' ? '' :
        freeAssistant(selected) ? '这会使用所选模型的免费额度。' : '这会使用助手额度。'))
      extras.hidden = false
      extras.innerHTML = '<button type="button" class="chip">确认重新试备课</button>'
      extras.querySelector('button').onclick = () => submitModel(true)
    }
    if (activeTab === 'model') scan()
    else startScan = scan
  }

  setupSpeechSettings(localHost)

  // ========== Tab 3: 书库与陪读（仅电脑端） ==========
  if (localHost) {
    const paneLib = $('#stab-library')
    paneLib.innerHTML = `<div class="sectionCard">
        <div class="prefHead">
          <h3>${icon('QrCode', 18)}手机和平板陪读</h3>
          <button type="button" id="lanToggle" class="chip" disabled>读取中…</button>
        </div>
        <p class="sub">手机或平板连上同一 Wi-Fi，用相机扫码就能看讲稿、听读和写笔记。陪读时请保持电脑唤醒，${provider.platform === 'darwin' ? '可以最小化或隐藏窗口，请勿退出绘本搭子。' : '请勿退出绘本搭子。'}</p>
        <div id="lanBody"></div>
        <div id="lanConfirm" class="confirmBar" hidden></div>
      </div>
      <div class="sectionCard" id="androidCard" hidden>
        <div class="prefHead">
          <h3>${icon('Smartphone', 18)}安卓 USB 陪读</h3>
          <button type="button" id="androidToggle" class="chip">连接安卓手机</button>
        </div>
        <div id="androidStatus" role="status"></div>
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

    const androidToggle = $('#androidToggle')
    const androidStatus = $('#androidStatus')
    let androidTimer, androidState
    // 只在连接窗口可见时读取手机状态，不重复生成 Wi-Fi 二维码。
    async function checkAndroid() {
      const previous = androidState
      if (!paneLib.isConnected || !previous?.enabled) return
      if (!paneLib.hidden && !document.hidden && !androidToggle.disabled) {
        const current = await fetch('/api/android').then(r => r.ok ? r.json() : null).catch(() => null)
        if (!paneLib.isConnected || previous !== androidState) return
        if (current && !androidToggle.disabled && JSON.stringify(current) !== JSON.stringify(previous)) {
          return showAndroid(current)
        }
      }
      androidTimer = setTimeout(checkAndroid, 2500)
    }

    function showAndroid(status) {
      clearTimeout(androidTimer)
      androidState = status
      $('#androidCard').hidden = false
      androidToggle.textContent = status.enabled ? '断开 USB' : '连接安卓手机'
      androidToggle.className = status.enabled ? 'chip dangerChip' : 'chip accentChip'
      if (!status.enabled) {
        androidStatus.innerHTML = '<p class="sub">用数据线连接手机并允许 USB 调试，无需开启局域网陪读。</p>'
        return
      }
      androidStatus.innerHTML = status.waiting ? '<p class="sub">等待原手机重新接入，请保留手机上的陪读页面。</p>'
        : status.paired ? '<p class="sub">手机已配对，可以开始陪读。</p>'
        : `<div class="pinBadge">在手机浏览器输入配对码<strong>${esc(status.pin)}</strong></div>`
      androidTimer = setTimeout(checkAndroid, 2500)
    }

    androidToggle.onclick = async () => {
      const enabled = !androidState.enabled
      androidToggle.disabled = true
      androidToggle.textContent = enabled ? '正在连接…' : '正在断开…'
      try {
        const r = await fetch('/api/android', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
        })
        const data = await r.json()
        if (!r.ok) throw Error(data.error)
        showAndroid(data.android)
      } catch (error) {
        androidStatus.textContent = error instanceof TypeError ? '无法连接本机工作台，请重试。' : error.message
        androidToggle.textContent = enabled ? '连接安卓手机' : '断开 USB'
      } finally {
        androidToggle.disabled = false
      }
    }

    const toggleLan = $('#lanToggle')
    const body = $('#lanBody')
    let loading = false, index = 0
    const confirmDisconnect = (text, label, accept) => {
      const bar = $('#lanConfirm')
      bar.innerHTML = '<span>' + text + '</span><div class="row wrapRow"><button type="button" class="chip">取消</button>' +
        '<button type="button" class="primary compactBtn">' + label + '</button></div>'
      bar.hidden = false
      const back = document.activeElement
      const [cancel, confirm] = bar.querySelectorAll('button')
      cancel.onclick = () => { bar.hidden = true; back?.focus() }
      confirm.onclick = accept
      cancel.focus()
    }

    function showLan(info) {
      const { enabled, urls, pin, qrSvg, addressIndex } = info
      index = addressIndex || 0
      const url = urls[index]
      toggleLan.textContent = enabled ? '关闭陪读' : '开启手机陪读'
      toggleLan.className = enabled ? 'chip dangerChip' : 'primary compactBtn'
      toggleLan.onclick = () => enabled
        ? confirmDisconnect('关闭后，手机和平板将无法继续同步。请先保存笔记。', '确认关闭', () => loadLan({ enabled: false }))
        : loadLan({ enabled: true })
      if (!enabled) {
        body.innerHTML = '<small class="sub">局域网陪读已关闭。</small>'
        return
      }
      const multiple = urls.length > 1 && addressIndex != null
      body.innerHTML = `<div class="lanGrid">
        ${url ? '<div class="qrBox">' + qrSvg + '</div>' : ''}
        <div class="lanMeta">
          <div class="pinBadge">配对码 <strong>${esc(pin)}</strong></div>
          ${url ? `<p class="sub">也可以在手机浏览器打开下方地址，输入配对码。</p>
            <code class="lanUrl">${esc(url)}</code>` :
            '<p class="warn">还没找到可扫码的地址。请把电脑连上家里的网络，再重新查找。安卓手机已通过连接工具打开陪读页的，可以直接输入配对码。</p>'}
          <div class="row wrapRow">
            ${url ? '<button type="button" id="copyLanUrl" class="chip">' + icon('Copy', 14) + '复制地址</button>' : ''}
            <button type="button" id="rotatePin" class="chip">${icon('RefreshCw', 14)}刷新配对码</button>
          </div>
        </div>
      </div>
      <div class="lanHelp">
        ${url ? '<p class="sub">扫码打不开？请确认手机和电脑在同一网络，避免使用访客 Wi-Fi。</p>' : ''}
        <button type="button" class="chip" id="changeLan">${multiple ? '换个地址扫码（' + (index + 1) + '/' + urls.length + '）' : '重新查找地址'}</button>
      </div>`
      if (url) $('#copyLanUrl').onclick = async () => {
        try {
          // 复制的是界面上的普通地址，避免把配对码一同放入剪贴板。
          await navigator.clipboard.writeText(url)
          notice('地址已复制。请在手机上打开后输入配对码。')
        } catch {
          notice('请手动复制上方地址。')
        }
      }
      $('#rotatePin').onclick = () => confirmDisconnect('刷新后，已连接的设备都要重新配对。请先保存笔记。',
        '确认刷新', () => loadLan({ action: 'rotate', index }))
      $('#changeLan').onclick = () => loadLan(null, multiple ? (index + 1) % urls.length : 0)
    }

    loadLan = async (change, next) => {
      if (loading) return
      loading = toggleLan.disabled = body.inert = true
      $('#lanConfirm').hidden = true
      const switched = next != null
      try {
        const r = change ? await fetch('/api/lan', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change),
        }) : await fetch('/api/lan?index=' + (next ?? index))
        if (!r.ok) throw Error()
        const info = await r.json()
        if (!body.isConnected) return
        showLan(info)
        if (info.android && !androidToggle.disabled) showAndroid(info.android)
        if (change) notice(change.action === 'rotate' ? '已刷新配对码，请重新配对。' :
          info.enabled ? '已开启手机陪读' : '已关闭手机陪读')
        else if (switched && info.urls.length) notice('请扫描当前二维码。')
      } catch {
        if (!body.isConnected) return
        body.innerHTML = '<p class="warn">暂时无法读取陪读状态。请检查电脑上的绘本搭子是否正在运行。</p>'
        toggleLan.textContent = '重试'
        toggleLan.className = 'chip'
        toggleLan.onclick = () => loadLan()
      } finally {
        loading = toggleLan.disabled = body.inert = false
        if (body.isConnected && switched) $('#changeLan')?.focus({ preventScroll: true })
      }
    }
    if (activeTab === 'library') loadLan()
    paintUpdates()
    if (activeTab === 'updates') syncUpdates()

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
      btn('practice',icon('BookOpenText',16)+'家长预习','ghost') +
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
      scopeHint() +
      btn('clientPage', icon('Copy', 16) + '用其他 AI 帮我写', 'modeSwitch'),
    canPrepare() ? '生成改写预览' : '下一步，选择助手',
  )
}

function sourceFor(b, i) {
  if (b.pages[i].src) return b.pages[i].src
  const name = stateTools.sampleImages[b.id]?.[i]
  if (!name) throw Error('找不到第 ' + (i + 1) + ' 页原图，请检查本地书库。')
  return '/images/' + name + '.jpg'
}

// 发送前按用户确定的方向重绘并缩小书页，保留用于本机阅读的原图。
async function pageCanvas(b, i) {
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
  return canvas
}

async function imageForModel(b, i) {
  const canvas = await pageCanvas(b, i)
  const result = canvas.toDataURL('image/jpeg', 0.86)
  canvas.width = canvas.height = 1
  return result
}

let clientDraft = null

async function requestClientPage(action, item, options) {
  const r = await fetch('/api/assistant/page', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, number: item.index + 1, total: item.target.pages.length, teachLang: item.teachLang, ...options }),
  })
  const result = await r.json()
  if (!r.ok) throw Object.assign(Error(result.error || '请检查讲稿内容。'), { repair: result.repair })
  return result
}

function sameClientPage(item) {
  return item && item === clientDraft && panel === 'clientPage' && item.shelfId === shelfId &&
    book === item.target && books.includes(book) && item.revision === book.revision &&
    idx === item.index && pageKey() === item.key && item.turn === book.pages[idx].turn &&
    item.before === JSON.stringify(edit()) && !switchingShelf && !job && !preview && !unsaved.has(book.id)
}

function endClientPage() {
  if (clientDraft?.url) URL.revokeObjectURL(clientDraft.url)
  clientDraft = null
}

async function openClientPage(resume = null) {
  if (!provider.isLocal || view !== 'work' || !book || testController || switchingShelf || clientDraft) return
  if (job || preview || unsaved.has(book.id)) return notice('请先完成当前备课或保存讲稿。')
  const draft = resume?.item.draft || (panel === 'adjust' ? Object.fromEntries(new FormData($('#dialogform'))) : {})
  const item = resume?.item || {
    target: book, index: idx, key: pageKey(), turn: book.pages[idx].turn, before: JSON.stringify(edit()),
    revision: book.revision, shelfId, draft, restore: capturePrep(),
    level: Number(draft.level ?? page().lvl), teachLang: draft.teachLang || page().teachLang || 'en',
  }
  if (modal.open) closeModal(true)
  clientDraft = item
  popup('clientPage', '用其他 AI 帮我写 · 第 ' + (idx + 1) + ' 页',
    '<div class="clientPage"><img alt="当前书页" id="clientPicture" hidden><div><h3>' +
      esc(book.name) + '</h3><p class="sub">' + esc(['启蒙', '基础', '进阶'][item.level]) + ' · ' +
      esc(({ en: '英文口语', bilingual: '中英双语', zh: '中文共读' })[item.teachLang]) + '</p>' +
      '<a class="officialLink" id="clientDownload" hidden>保存书页图片</a></div></div>' +
    '<div class="clientStep"><h3>先把书页和要求发给助手</h3>' +
      '<p class="sub">打开 WorkBuddy、豆包工作或其他能看图的客户端。先复制书页并粘贴，再把讲读要求粘贴到同一条消息里，确认后发送。</p>' +
      '<details class="assistantDetails"><summary>还没有客户端？</summary>' +
      '<p>任选一个，从官网下载安装，登录后新建对话。已有新版豆包电脑版也可以直接使用。</p>' +
      clientLink('workbuddy') + clientLink('doubao') + '</details>' +
      '<div class="row"><button type="button" class="chip" id="copyPage" disabled>① 复制书页</button>' +
      '<button type="button" class="chip" id="copyPrompt" disabled>② 复制讲读要求</button></div>' +
      '<details class="assistantDetails"><summary>查看讲读要求</summary><textarea id="clientPrompt" readonly rows="5"></textarea></details></div>' +
    label('③ 粘贴助手回复', '<textarea name="reply" required rows="4" maxlength="60000" spellcheck="false" placeholder="在这里粘贴完整回复，先预览再使用"></textarea>') +
    '<p class="sub" role="status" id="clientNotice">正在准备书页…</p>' +
    '<div class="clientStep" id="clientFix" hidden><div class="row">' +
      '<button type="button" class="chip" id="copyRepair">复制修正要求</button>' +
      '<button type="button" class="chip" id="usePlainReply">当作手写稿</button></div>' +
      '<details class="assistantDetails"><summary>查看修正要求和格式说明</summary><textarea id="clientRepair" readonly rows="4"></textarea></details></div>', '预览讲稿')
  const status = $('#clientNotice')
  const submit = $('#dialogform button[type="submit"]')
  const fix = $('#clientFix')
  const copyText = (field, message, done) => async e => {
    const button = e.currentTarget
    try {
      await navigator.clipboard.writeText(field.value)
      button.textContent = done
      status.textContent = message
    } catch {
      field.closest('details').open = true
      field.select()
      status.textContent = '已选中要求，请手动复制。'
    }
  }
  $('#copyRepair').onclick = copyText($('#clientRepair'), '修正要求已复制，请发回刚才的对话。', '已复制修正要求')
  const reply = $('#dialogform [name=reply]')
  if (resume) {
    reply.value = resume.reply
    if (resume.repair) {
      $('#clientRepair').value = resume.repair
      fix.hidden = false
    }
    modalDirty = true
    reply.scrollIntoView({ block:'nearest' })
  }
  $('#usePlainReply').onclick = () => {
    if (!sameClientPage(item)) return notice('原稿已变化，请保留回复并重新打开本页。')
    const script = reply.value.trim()
    if (!script || script.length > 4000) return notice('手写稿限 1 至 4000 字，请选出想读的部分。')
    previewReply(item, reply.value, { script }, true, $('#clientRepair').value)
  }
  submit.disabled = true
  $('#dialogform [name=reply]').oninput = () => {
    if (status.className !== 'clientError') return
    fix.hidden = true
    status.className = 'sub'
    status.textContent = '预览后可以选择是否使用新讲稿。'
  }
  try {
    // 预览返回复用同一书页和讲读要求，避免重复取图或把旧回复应用到新页。
    const [image, { prompt }] = item.context ??= await Promise.all([
      pageCanvas(book, idx).then(canvas => new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
          canvas.width = canvas.height = 1
          blob ? resolve(blob) : reject(Error('未能准备书页图片。'))
        }, 'image/png')
      })),
      requestClientPage('prompt', item, { level: item.level, talk: !!draft.talk, preference: draft.preference }),
    ])
    if (!sameClientPage(item)) {
      status.textContent = '书页或讲稿已变化，请重新打开本页。'
      return
    }
    item.url = URL.createObjectURL(image)
    const link = $('#clientDownload'), picture = $('#clientPicture')
    picture.src = link.href = item.url
    link.download = '绘本第' + (item.index + 1) + '页.png'
    picture.hidden = link.hidden = false
    const field = $('#clientPrompt'), copyPage = $('#copyPage'), copyPrompt = $('#copyPrompt')
    field.value = prompt
    copyPage.disabled = copyPrompt.disabled = submit.disabled = false
    status.textContent = resume?.repair ? '可以直接按手写稿预览，也可以换成助手的新回复。' :
      '由你在客户端发送。绘本搭子只在本机检查回复，不会自动替换原稿。'
    copyPage.onclick = async () => {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })])
        copyPage.textContent = '✓ 已复制书页'
        status.textContent = '书页已复制。先粘贴到助手，再回来复制讲读要求。'
      } catch {
        status.textContent = '这台电脑无法直接复制图片。请点「保存书页图片」，再把图片添加到客户端。'
      }
    }
    copyPrompt.onclick = copyText(field, '讲读要求已复制。请和书页一起发送，收到回复后粘贴到这里。', '✓ 已复制要求')
  } catch {
    status.textContent = '无法准备书页或讲读要求，请检查本机服务和原图后重试。'
  }
}

function previewReply(item, reply, data, manual = false, repair = '') {
  closeModal(true)
  preview = { target:item.target, key:item.key, revision:item.revision, shelfId:item.shelfId,
    data:{ ...data, teachLang:item.teachLang }, level:item.level, manual,
    restore:() => openClientPage({ reply, item, repair }) }
  showPreview()
}

async function previewClientPage(reply) {
  const item = clientDraft
  const stale = () => notice('书页或原稿已有变化，请重新打开本页。未应用修改。')
  if (!sameClientPage(item)) return stale()
  const input = $('#dialogform [name=reply]'), submit = $('#dialogform button[type="submit"]')
  if (submit.disabled) return
  submit.disabled = true
  try {
    const { page } = await requestClientPage('preview', item, { reply })
    if (clientDraft !== item || input.value !== reply) return
    if (!sameClientPage(item)) return stale()
    previewReply(item, reply, page)
  } catch (e) {
    if (clientDraft !== item || input.value !== reply) return
    const status = $('#clientNotice')
    status.textContent = e.repair ? '没能识别讲稿。可以复制修正要求发回原对话，或把这段文字当作手写稿预览。' :
      e instanceof TypeError ? '无法连接本机服务。请保留回复，稍后再试。' : e.message
    status.className = 'clientError'
    $('#clientRepair').value = e.repair || ''
    $('#clientFix').hidden = !e.repair
    const target = e.repair ? $('#clientFix') : status
    target.scrollIntoView({ block: 'nearest' })
  } finally {
    if (item === clientDraft) submit.disabled = false
  }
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
  const problem = info => Object.assign(Error(info.error || '服务暂时不可用，请稍后重试。'),
    { stage: info.stage, retryAt: info.retryAt })
  if (!r.ok) {
    const info = await r.json()
    throw problem(info)
  }
  // 一些内嵌浏览器仅提供 TextDecoder。跨数据块保留未读完的中文字符和事件。
  const reader = r.body.getReader()
  const decoder = new TextDecoder()
  let pending = '', output
  for (;;) {
    const { done, value } = await reader.read()
    pending += decoder.decode(value, { stream: !done })
    const lines = pending.split('\n')
    pending = done ? '' : lines.pop()
    for (const line of lines) {
      if (!line.trim()) continue
      const event = JSON.parse(line)
      if (event.error) throw problem(event)
      await onEvent(event)
      if (event.result) output = event.result
    }
    if (done) break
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
  if (preview.manual) {
    popup('preview', '第 ' + (i+1) + ' 页 · 手写稿预览',
      '<div class="compare"><small>当前讲稿</small><p>' + esc(page().line || '未填写') +
      '</p><h3>手写稿</h3><p>' + esc(v.script) + '</p></div>' +
      '<p class="sub">只替换本页讲稿正文，保留绘本原文、笔记和互动。取消可继续编辑回复。</p>',
      '使用手写稿', true)
    return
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
  if (preview.manual) {
    change({ text:data.script })
    closeModal(true)
    render()
    if (await save(true)) notice('手写稿已保存，可撤销。')
    return
  }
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
  if (!canPrepare()) {
    await settings('model')
    return
  }
  // 在读入书页和关闭表单前核对选择。另一扇工作台也可以更换助手。
  const previous = provider, form = $('#dialogform'), previousPanel = panel
  const latest = await providerStatus().catch(() => null)
  if (form !== $('#dialogform') || previousPanel !== panel || provider !== previous || job ||
      switchingShelf || !books.includes(b) || (single && (book !== b || idx !== currentIndex))) return
  if (!latest?.isLocal) return notice('暂时连不上电脑工作台。讲读要求已保留，请稍后重试。')
  provider = latest
  refreshBadge()
  if (latest.freeLimit && latest.signature === previous.signature) return notice(latest.freeLimit.message)
  if (latest.signature !== previous.signature || (previous.ready && !latest.ready) || !canPrepare()) {
    await settings('model')
    return notice('备课助手有变化，请重新确认。没有发送书页。')
  }
  if (useResume && !resumeMatches(b, f)) {
    prepPlan(books.indexOf(b))
    return notice('备课助手、讲法或孩子档案已变化，请恢复原设置或重新生成。')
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
      onProgress: (text, meta) => update(text.replace(/^hy4\S*\s+正在/i, '正在'), meta),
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
    const serviceIssue = ['tool', 'account', 'vision'].includes(e.stage) ||
      /CLI|命令行|API Key|终端运行|模型 ID|ACP|JSON/.test(e.message)
    const message = e instanceof TypeError ? '本机服务连接中断，请检查连接。' :
      serviceIssue ? assistantProblem(e.stage, e.message) : e.message.replace(/^hy4\S*\s+正在/i, '正在')
    if (modal.open || (b !== book && single)) {
      notice('《' + b.name + '》' + (pending ? failedWrite : message))
      return
    }
    const quota = doubaoQuota(message) || freeQuota(message)
    const mayResume = cp && resumeMatches(b, f) && !message.includes('无法沿用')
    retry = (resumeFlag) => prepareBook(b, f, single, Boolean(resumeFlag))
    popup(
      'failed',
      pending ? '讲稿尚未保存' : '这次生成未完成',
      '<p class="sub">' + esc(message) + '</p>' +
      (pending ? '<p>' + failedWrite + '</p>' : '<p>' + esc(progress || '原来的书页、讲稿和笔记都还在。') +
        (mayResume && freeQuota(message) ? '额度恢复后，回到「整本备课」点「按上次讲法继续」。换助手需要从头生成。' : '') + '</p>') +
      '<div class="row wrapRow">' + btn('close', '返回备课台', 'ghost') +
      (serviceIssue && !pending ? quota ? primary('settings:model', freeQuota(message) && !freeExhausted(message) ? '选择其他模型' : '选择其他助手') :
        btn('settings:model', '检查备课助手', 'ghost') : '') +
      (pending ? (reloadReason ? primary('reviewreload', '查看更新') : primary('resave', '重试保存')) :
        quota ? '' :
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
