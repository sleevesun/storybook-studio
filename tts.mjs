import { ServiceError } from './catalog.mjs'
import { safeEndpoint } from './endpoints.mjs'

const onlineVoices = [
  ['en-GB-SoniaNeural', 'Sonia · 英式女声'],
  ['en-US-JennyNeural', 'Jenny · 美式女声'],
  ['en-US-AnaNeural', 'Ana · 美式童声'],
  ['en-US-AriaNeural', 'Aria · 美式女声'],
  ['en-GB-RyanNeural', 'Ryan · 英式男声'],
  ['zh-CN-XiaoxiaoNeural', '晓晓 · 普通话'],
  ['zh-CN-YunxiNeural', '云希 · 普通话'],
].map(([id, label]) => ({ id, label, lang: id.slice(0, 5) }))

// Edge 和 Azure 的英式音色名称不同，Azure 保留既有选项和缓存。
const edgeVoices = [
  { id: 'en-GB-HollieNeural', label: 'Hollie · 英式女声', lang: 'en-GB' },
  { id: 'en-GB-OliverNeural', label: 'Oliver · 英式男声', lang: 'en-GB' },
  { id: 'en-US-EmmaNeural', label: 'Emma · 美式女声', lang: 'en-US' },
  ...onlineVoices.filter((v) => v.lang !== 'en-GB'),
]

const preset = (english, chinese) =>
  [english, chinese].flatMap((voices, i) =>
    Object.entries(voices).map(([id, label]) => ({ id, label, lang: i ? 'zh-CN' : 'en-US' })),
  )

export const speechStyles = {
  natural: {
    label: '自然讲述',
    rate: 1,
    en: 'Warm, natural picture book narration.',
    zh: '温暖自然地讲绘本。',
  },
  playful: {
    label: '夸张互动',
    rate: 1.06,
    en: 'Read playfully with lively emphasis and curious questions.',
    zh: '活泼地和小朋友互动，强调拟声词和疑问句。',
  },
  bedtime: {
    label: '睡前故事',
    rate: 0.88,
    en: 'Read gently like a cozy bedtime story.',
    zh: '轻柔放松，像在床边讲睡前故事。',
  },
  repeat: {
    label: '慢速跟读',
    rate: 0.75,
    en: 'Read each word clearly for a young child to repeat.',
    zh: '清楚地慢读，方便小朋友模仿。',
  },
}

export const ttsProviders = {
  qwen: {
    id: 'qwen',
    name: '千问 · 离线朗读',
    requiresKey: false,
    managed: true,
    models: ['Qwen3-TTS-12Hz-0.6B-CustomVoice-4bit'],
    voices: preset(
      { Ryan: 'Ryan · 英文男声', Aiden: 'Aiden · 美式男声' },
      { Vivian: 'Vivian · 明快女声', Serena: 'Serena · 轻柔女声' },
    ),
    note: '在这台 Mac 上合成，讲稿不上传。语音包约 1.7 GB，首次使用还需安装运行组件。',
  },
  edge: {
    id: 'edge',
    name: '微软 Edge · 在线朗读',
    requiresKey: false,
    managed: true,
    models: ['edge-tts-7.4.2'],
    voices: edgeVoices,
    note: '通过第三方 edge-tts 连接微软，免密钥。朗读文字会发给微软，需要联网。',
  },
  mimo: {
    id: 'mimo',
    name: '小米 MiMo',
    requiresKey: true,
    models: ['mimo-v2.5-tts'],
    voices: preset(
      { Chloe: 'Chloe · 轻柔女声', Mia: 'Mia · 活泼女声', Dean: 'Dean · 温和男声', Milo: 'Milo · 少年音' },
      { 茉莉: '茉莉 · 知性女声', 冰糖: '冰糖 · 活泼女声', 白桦: '白桦 · 成熟男声', 苏打: '苏打 · 阳光男声' },
    ),
    note: '填写小米 MiMo 的语音密钥。朗读文字会发给小米，按账户额度计费。',
  },
  breeze: {
    id: 'breeze',
    name: 'BreezeBlue',
    requiresKey: true,
    models: ['breeze-tts-2'],
    voices: [],
    note: '可先填一个音色 ID 试听。保存时请填好两栏，中英文可用同一个 ID。朗读文字会发给 BreezeBlue，消耗账户积分。',
  },
  system: {
    id: 'system',
    name: '设备语音',
    requiresKey: false,
    voices: [],
    models: [],
    note: '可用音色由设备和浏览器提供。Edge 的在线自然语音需要联网。',
  },
  azure: {
    id: 'azure',
    name: '微软 Azure Speech',
    requiresKey: true,
    models: ['neural'],
    voices: onlineVoices,
    note: '填写 Azure Speech 密钥和所在区域。生成后自动缓存，播放已有缓存时无需再次合成。',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI TTS',
    requiresKey: true,
    models: ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd'],
    voices: [
      { id: 'coral', label: 'Coral · 温暖清晰（讲绘本推荐）', lang: 'en-US' },
      { id: 'nova', label: 'Nova · 明快亲切', lang: 'en-US' },
      { id: 'shimmer', label: 'Shimmer · 柔和舒缓', lang: 'en-US' },
      { id: 'sage', label: 'Sage · 沉稳自然', lang: 'en-US' },
      { id: 'alloy', label: 'Alloy · 中性标准', lang: 'en-US' },
    ],
    note: '调用 OpenAI 语音接口并在书库中缓存 MP3。切换模型、语速或音色会重新合成。',
  },
  custom: {
    id: 'custom',
    name: '自定义 / 本地开源 TTS（兼容 /audio/speech）',
    requiresKey: false,
    models: ['kokoro', 'tts-1'],
    voices: [
      { id: 'af_heart', label: 'af_heart（Kokoro 推荐女声）', lang: 'en-US' },
      { id: 'bf_emma', label: 'bf_emma（Kokoro 英音女声）', lang: 'en-GB' },
      { id: 'af_bella', label: 'af_bella（Kokoro 柔和女声）', lang: 'en-US' },
      { id: 'alloy', label: 'alloy（OpenAI 兼容默认）', lang: 'en-US' },
    ],
    note: '支持本机开源语音（如 Kokoro-FastAPI http://127.0.0.1:8880/v1/audio/speech）或其他兼容接口，API Key 本地可选。',
  },
}

export function validateTTSConfig(data, current = {}, previewLang = '') {
  const provider = String(data?.provider || 'system').trim()
  if (!Object.hasOwn(ttsProviders, provider)) {
    throw new ServiceError('请选择有效的语音引擎。')
  }
  const style =
    typeof data?.style === 'string' && Object.hasOwn(speechStyles, data.style) ? data.style : 'natural'
  if (provider === 'system') {
    return {
      provider: 'system',
      style,
      voiceZh: '',
      voice: String(data?.voice || '')
        .trim()
        .slice(0, 120),
      region: '',
      model: '',
      endpoint: '',
      key: '',
    }
  }
  const meta = ttsProviders[provider]
  // 旧配置可以省略音色。用户主动清空手填栏时，不能用其他音色代读。
  const voice = String(data?.voice ?? meta.voices[0]?.id ?? '').trim()
  const defaultZh = meta.voices.find(v => v.lang.startsWith('zh'))?.id ?? (provider === 'breeze' ? '' : voice)
  const voiceZh = String(data?.voiceZh ?? defaultZh).trim()
  const selected = [
    ['en', '英文', voice],
    ['zh', '中文', voiceZh],
  ].filter(([lang]) => !previewLang || lang === (previewLang === 'zh-CN' ? 'zh' : 'en'))
  for (const [lang, label, id] of selected) {
    if (!id) throw new ServiceError('请选择或填写' + label + '音色。')
    if (id.length > 120 || (provider === 'breeze' && !/^[\w-]+$/.test(id)))
      throw new ServiceError('请填写有效的' + label + '音色 ID。')
    if ((meta.managed || provider === 'mimo') && !meta.voices.some(v => v.lang.startsWith(lang) && v.id === id))
      throw new ServiceError('请选择有效的' + label + '音色。')
  }
  const model = String(data?.model || meta.models[0] || '')
    .trim()
    .slice(0, 120)
  const rawKey = typeof data?.key === 'string' ? data.key.trim() : ''

  if (provider === 'qwen' || provider === 'edge' || provider === 'mimo' || provider === 'breeze') {
    const key = meta.requiresKey ? rawKey || (current.provider === provider ? current.key : '') : ''
    if (meta.requiresKey && !/^\S{8,512}$/.test(key || ''))
      throw new ServiceError('请填写有效的语音服务密钥。')
    return { provider, voice, voiceZh, style, region: '', model: meta.models[0], endpoint: '', key }
  }

  if (provider === 'azure') {
    const region = String(data?.region || '')
      .trim()
      .toLowerCase()
    if (!/^[a-z0-9-]{2,40}$/.test(region)) {
      throw new ServiceError('请填写有效的 Azure 区域代码，例如 eastasia 或 eastus。')
    }
    const key = rawKey || (current.provider === 'azure' && current.region === region ? current.key : '')
    if (!key || !/^\S{8,512}$/.test(key)) {
      throw new ServiceError('请填写 Azure Speech 的 API Key。')
    }
    return { provider, voice, voiceZh, style, region, model: 'neural', endpoint: '', key }
  }

  if (provider === 'openai') {
    const key = rawKey || (current.provider === 'openai' ? current.key : '')
    if (!key || !/^\S{8,512}$/.test(key)) {
      throw new ServiceError('请填写 OpenAI API Key。')
    }
    return {
      provider,
      voice,
      voiceZh,
      style,
      region: '',
      model: model || 'gpt-4o-mini-tts',
      endpoint: '',
      key,
    }
  }

  // custom OpenAI-compatible /audio/speech (supports local http://127.0.0.1 or https://)
  let url
  try {
    url = new URL(String(data?.endpoint || '').trim())
  } catch {
    throw new ServiceError('请填写有效的语音接口地址，例如 http://127.0.0.1:8880/v1/audio/speech。')
  }
  if (!safeEndpoint(url.href)) {
    throw new ServiceError(
      '远程语音接口请使用 HTTPS。地址只支持 api-version 版本参数，密钥请填入 API Key 栏。',
    )
  }
  if (url.pathname.endsWith('/v1') || url.pathname.endsWith('/v1/')) {
    url.pathname = url.pathname.replace(/\/+$/, '') + '/audio/speech'
  }
  const key = rawKey || (current.provider === 'custom' && current.endpoint === url.href ? current.key : '')
  return { provider, voice, voiceZh, style, region: '', model: model || 'kokoro', endpoint: url.href, key }
}

const escXml = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')

export function selectSpeech(config, lang, speed) {
  const style = speechStyles[config.style] || speechStyles.natural
  const rate = Math.min(1.5, Math.max(0.5, Math.round(speed * style.rate * 100) / 100))
  const voice = lang.startsWith('zh') ? config.voiceZh || config.voice : config.voice
  // These APIs return normal-speed MP3. The player changes tempo while preserving pitch.
  const inPlayer = ['qwen', 'mimo', 'breeze'].includes(config.provider)
  return { config: { ...config, voice }, speed: inPlayer ? 1 : rate, playbackRate: inPlayer ? rate : 1 }
}

async function cloudVoice(config, text, lang, signal) {
  const style = speechStyles[config.style] || speechStyles.natural
  const zh = lang.startsWith('zh')
  const instructions = zh ? style.zh : style.en
  const mimo = config.provider === 'mimo'
  const url = mimo
    ? 'https://api.xiaomimimo.com/v1/chat/completions'
    : 'https://api.breeze.blue/v1/text-to-speech/' + encodeURIComponent(config.voice) + '?output_format=mp3'
  const body = mimo
    ? {
        model: config.model,
        messages: [
          { role: 'user', content: instructions },
          { role: 'assistant', content: text },
        ],
        audio: { format: 'mp3', voice: config.voice },
        stream: false,
      }
    : {
        text,
        model_id: config.model,
        language_code: zh ? 'zh' : 'en',
        instructions,
      }
  const res = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { 'Content-Type': 'application/json', [mimo ? 'api-key' : 'xi-api-key']: config.key },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    await res.body?.cancel?.()
    if ([401, 403].includes(res.status)) throw new ServiceError('语音密钥无效或当前账户没有权限。')
    if ([402, 429].includes(res.status)) throw new ServiceError('语音额度不足或请求过快，请检查账户后再试。')
    throw new ServiceError('语音服务返回 ' + res.status + '，请检查音色和账户权限。')
  }
  if (!mimo) return Buffer.from(await res.arrayBuffer())
  const data = (await res.json()).choices?.[0]?.message?.audio?.data
  if (typeof data !== 'string') throw new ServiceError('小米未返回音频，请检查语音模型权限。')
  return Buffer.from(data, 'base64')
}

export async function synthesizeSpeech(request) {
  const bytes = await renderMP3(request)
  if (
    bytes.length < 512 ||
    (bytes.toString('ascii', 0, 3) !== 'ID3' && !(bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))
  ) {
    throw new ServiceError('语音服务没有返回 MP3，已保留原来的朗读。')
  }
  return bytes
}

async function renderMP3({ text, lang = 'en-US', speed = 1, config, signal, runtime }) {
  const clean = String(text || '')
    .trim()
    .slice(0, 4000)
  if (!clean) throw new ServiceError('没有可朗读的文本。')
  const rate = Math.max(0.5, Math.min(1.5, Number(speed) || 1))

  if (config.provider === 'mimo' || config.provider === 'breeze')
    return cloudVoice(config, clean, lang, signal)
  if (ttsProviders[config.provider]?.managed) {
    return runtime.speak(
      config.provider,
      { text: clean, lang, speed: rate, voice: config.voice, style: config.style },
      signal,
    )
  }
  if (config.provider === 'azure') {
    const url = `https://${config.region}.tts.speech.microsoft.com/cognitiveservices/v1`
    const voiceName = config.voice || (lang.startsWith('zh') ? 'zh-CN-XiaoxiaoNeural' : 'en-US-JennyNeural')
    const voiceLang = voiceName.split('-').slice(0, 2).join('-') || lang
    const pct = Math.round((rate - 1) * 100)
    const rateAttr = (pct >= 0 ? '+' : '') + pct + '%'
    const ssml = `<speak version='1.0' xml:lang='${escXml(voiceLang)}'><voice name='${escXml(voiceName)}'><prosody rate='${rateAttr}'>${escXml(clean)}</prosody></voice></speak>`
    let res
    try {
      res = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: {
          'Ocp-Apim-Subscription-Key': config.key,
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
          'User-Agent': 'StorybookStudio/1.3',
        },
        body: ssml,
      })
    } catch {
      throw new ServiceError('连接微软 Azure 语音服务失败，请检查网络和区域设置。')
    }
    if (!res.ok) {
      await res.body?.cancel?.()
      const msg =
        res.status === 401 || res.status === 403
          ? 'Azure Speech 密钥或区域无效。'
          : res.status === 429
            ? 'Azure Speech 请求频繁或本月免费额度已用完。'
            : `Azure Speech 返回 ${res.status}。`
      throw new ServiceError(msg)
    }
    return Buffer.from(await res.arrayBuffer())
  }

  const endpoint = config.provider === 'openai' ? 'https://api.openai.com/v1/audio/speech' : config.endpoint
  const headers = { 'Content-Type': 'application/json' }
  if (config.key) headers.Authorization = 'Bearer ' + config.key
  let res
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers,
      body: JSON.stringify({
        ...(config.provider === 'openai' && config.model === 'gpt-4o-mini-tts' && config.style !== 'natural'
          ? { instructions: speechStyles[config.style]?.[lang.startsWith('zh') ? 'zh' : 'en'] }
          : {}),
        model: config.model || 'gpt-4o-mini-tts',
        voice: config.voice || 'coral',
        input: clean,
        speed: rate,
        response_format: 'mp3',
      }),
    })
  } catch {
    throw new ServiceError('连接语音合成服务失败，请检查地址和网络。')
  }
  if (!res.ok) {
    await res.body?.cancel?.()
    throw new ServiceError(
      res.status === 401
        ? '语音服务 API Key 无效。'
        : res.status === 429
          ? '语音服务额度不足或请求过于频繁。'
          : `语音服务返回 ${res.status}，请检查模型和音色名称。`,
    )
  }
  return Buffer.from(await res.arrayBuffer())
}
