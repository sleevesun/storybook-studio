import { ServiceError } from './catalog.mjs'

export const ttsProviders = {
  system: {
    id: 'system',
    name: '设备与浏览器语音（免费免配置）',
    requiresKey: false,
    voices: [],
    models: [],
    note: '直接使用当前设备的系统或 Edge 自然语音，完全免费，零配置。',
  },
  azure: {
    id: 'azure',
    name: '微软 Azure Speech（官方免费额度 50 万字/月）',
    requiresKey: true,
    models: ['neural'],
    voices: [
      { id: 'en-US-JennyNeural', label: 'Jenny · 美式自然女声（温暖讲故事）', lang: 'en-US' },
      { id: 'en-GB-SoniaNeural', label: 'Sonia · 英式自然女声（原版英音推荐）', lang: 'en-GB' },
      { id: 'en-US-AnaNeural', label: 'Ana · 美式童声（适合亲子互动）', lang: 'en-US' },
      { id: 'en-US-AriaNeural', label: 'Aria · 美式清亮女声', lang: 'en-US' },
      { id: 'en-GB-RyanNeural', label: 'Ryan · 英式温暖男声', lang: 'en-GB' },
      { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 中文自然女声', lang: 'zh-CN' },
    ],
    note: '使用你自己的 Azure Speech 密钥与区域（如 eastasia / eastus），生成后自动缓存在本地书库，多设备复播不再重复计费。',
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
    note: '调用 OpenAI 官方语音接口并本地缓存 MP3，一本 14 页绘本仅需几分钱，重复陪读免费。',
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

const isLocalHost = (hostname) =>
  hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]'

export function validateTTSConfig(data, current = {}) {
  const provider = String(data?.provider || 'system').trim()
  if (!Object.hasOwn(ttsProviders, provider)) {
    throw new ServiceError('请选择有效的语音引擎。')
  }
  if (provider === 'system') {
    return { provider: 'system', voice: String(data?.voice || '').trim().slice(0, 120), region: '', model: '', endpoint: '', key: '' }
  }
  const meta = ttsProviders[provider]
  const voice = String(data?.voice || meta.voices[0]?.id || '').trim().slice(0, 120)
  if (!voice) throw new ServiceError('请选择或填写一个语音音色。')
  const model = String(data?.model || meta.models[0] || '').trim().slice(0, 120)
  const rawKey = typeof data?.key === 'string' ? data.key.trim() : ''

  if (provider === 'azure') {
    const region = String(data?.region || '').trim().toLowerCase()
    if (!/^[a-z0-9-]{2,40}$/.test(region)) {
      throw new ServiceError('请填写有效的 Azure 区域代码，例如 eastasia 或 eastus。')
    }
    const key = rawKey || (current.provider === 'azure' && current.region === region ? current.key : '')
    if (!key || !/^\S{8,512}$/.test(key)) {
      throw new ServiceError('请填写 Azure Speech 的 API Key。')
    }
    return { provider, voice, region, model: 'neural', endpoint: '', key }
  }

  if (provider === 'openai') {
    const key = rawKey || (current.provider === 'openai' ? current.key : '')
    if (!key || !/^\S{8,512}$/.test(key)) {
      throw new ServiceError('请填写 OpenAI API Key。')
    }
    return { provider, voice, region: '', model: model || 'gpt-4o-mini-tts', endpoint: '', key }
  }

  // custom OpenAI-compatible /audio/speech (supports local http://127.0.0.1 or https://)
  let url
  try {
    url = new URL(String(data?.endpoint || '').trim())
  } catch {
    throw new ServiceError('请填写有效的语音接口地址，例如 http://127.0.0.1:8880/v1/audio/speech。')
  }
  const local = isLocalHost(url.hostname)
  if ((!local && url.protocol !== 'https:') || (local && !['http:', 'https:'].includes(url.protocol))) {
    throw new ServiceError('远程语音接口必须使用 HTTPS，本机代理支持 HTTP。')
  }
  if (url.username || url.password || url.hash) {
    throw new ServiceError('不要在接口地址中嵌入密钥。')
  }
  if (url.pathname.endsWith('/v1') || url.pathname.endsWith('/v1/')) {
    url.pathname = url.pathname.replace(/\/+$/, '') + '/audio/speech'
  }
  const key = rawKey || (current.provider === 'custom' && current.endpoint === url.href ? current.key : '')
  return { provider, voice, region: '', model: model || 'kokoro', endpoint: url.href, key }
}

const escXml = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')

export async function synthesizeSpeech({ text, lang = 'en-US', speed = 1, config, signal }) {
  const clean = String(text || '').trim().slice(0, 4000)
  if (!clean) throw new ServiceError('没有可朗读的文本。')
  const rate = Math.max(0.5, Math.min(1.5, Number(speed) || 1))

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
          'User-Agent': 'StorybookStudio/1.0',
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

  const endpoint =
    config.provider === 'openai' ? 'https://api.openai.com/v1/audio/speech' : config.endpoint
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
