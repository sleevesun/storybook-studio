import { randomUUID } from 'node:crypto'
import { ServiceError } from '../catalog.mjs'
import { selectSpeech, speechStyles, ttsProviders, validateTTSConfig } from '../tts.mjs'
import { createVoiceRuntime } from './runtime.mjs'

const sample = {
  en: "Look at that little yellow boot! Who left it in the grass? Let's follow the footprints.",
  zh: '快看，那只黄色的小雨靴！谁把它留在草丛里了？我们跟着脚印去找找吧。',
}

export function createSpeechService(
  shelf,
  synthesize,
  persist,
  runtime = createVoiceRuntime(shelf.configDir),
) {
  let current = validateTTSConfig({ provider: 'system' })
  let revision = randomUUID()
  const controllers = new Set()
  const busy = new Set()

  function hydrate(saved) {
    if (Object.hasOwn(ttsProviders, saved?.provider) && (saved.provider !== 'custom' || saved.endpoint)) {
      current = {
        ...current,
        ...saved,
        key: '',
        style: Object.hasOwn(speechStyles, saved.style) ? saved.style : 'natural',
      }
    }
  }

  function describe(local) {
    const packs = runtime.status()
    const meta = ttsProviders[current.provider]
    const { provider, voice, voiceZh, style, region, model, endpoint, key } = current
    return {
      provider,
      voice,
      voiceZh,
      style,
      model,
      revision,
      name: meta.name,
      requiresKey: meta.requiresKey,
      ready: meta.managed ? packs[provider].installed : !meta.requiresKey || !!key,
      styles: speechStyles,
      samples: sample,
      ...(local ? { region, endpoint, hasKey: !!key, packs, providers: Object.values(ttsProviders) } : {}),
    }
  }

  async function configure(data) {
    const next = validateTTSConfig(data, current)
    if (ttsProviders[next.provider].managed && !runtime.status()[next.provider].installed) {
      throw new ServiceError('请先准备好语音组件，再启用此音色。')
    }
    const { key, ...preferences } = next
    if (persist) await shelf.writeConfig({ tts: preferences })
    current = next
    revision = randomUUID()
    return describe(true)
  }

  function resolve(data, config) {
    const lang = data.lang === 'zh-CN' ? 'zh-CN' : data.lang === 'en-GB' ? 'en-GB' : 'en-US'
    const text = typeof data.text === 'string' ? data.text.trim() : ''
    if (!text || text.length > 4000) throw new ServiceError('每段朗读文字需在 1 至 4000 字符之间。')
    const selection = selectSpeech(config, lang, Number(data.speed) || 1)
    const key = (unit) => shelf.audioKey(selection.config, selection.speed, text, lang, unit)
    const unit = typeof data.unit === 'string' && /^[a-zA-Z0-9:._-]{1,140}$/.test(data.unit) ? data.unit : ''
    return { ...selection, text, lang, key: key(''), override: unit ? key(unit) : '' }
  }

  async function check(bookId, items, expected) {
    if (expected && expected !== revision) throw new ServiceError('语音设置已变化，请重新打开「生成音频」。')
    if (!Array.isArray(items) || items.length > 120) throw new ServiceError('请分批检查语音。')
    const found = await Promise.all(
      items.map(async (data) => {
        const { key, override } = resolve(data, current)
        return !!(
          (override && (await shelf.hasAudioCache(bookId, override))) ||
          (await shelf.hasAudioCache(bookId, key))
        )
      }),
    )
    return { found, revision }
  }

  async function speak(data, { local, preview, scope, signal }) {
    const { bookId = '', force, prepare } = data
    if (typeof bookId !== 'string') throw new ServiceError('缺少绘本信息。')
    if (!local && (preview || force || prepare)) throw new ServiceError('仅电脑端可管理语音。')
    if (!preview && data.revision && data.revision !== revision)
      throw new ServiceError('语音设置已变化，请重新打开「生成音频」。')
    const base = preview ? validateTTSConfig(data.config, current, data.lang || 'en-US') : current
    if (base.provider === 'system') throw new ServiceError('当前使用设备朗读，请先切换到可生成文件的语音。')
    const selected = resolve(
      preview ? { ...data, text: sample[data.lang === 'zh-CN' ? 'zh' : 'en'] } : data,
      base,
    )
    const { config, lang, text, speed, key, override, playbackRate } = selected
    if (!preview && !force) {
      const audio =
        (override && (await shelf.readAudioCache(bookId, override))) ||
        (await shelf.readAudioCache(bookId, key))
      if (audio?.length) return { audio, cache: 'hit', playbackRate }
    }
    if (ttsProviders[config.provider].requiresKey && !config.key) {
      throw new ServiceError('这段语音还没有缓存，请先在电脑端填写语音密钥。')
    }
    const destination = force && override ? override : key
    const token = [scope, bookId, destination].join('|')
    if (busy.has(token)) throw new ServiceError('这一句正在合成，请稍后再试。')
    if (controllers.size >= 8) throw new ServiceError('等待朗读的内容太多，请稍候再试。')
    const timer = AbortSignal.timeout(config.provider === 'qwen' ? 150000 : 45000)
    const close = new AbortController()
    const cancel = AbortSignal.any([timer, signal, close.signal])
    cancel.throwIfAborted()
    busy.add(token)
    controllers.add(close)
    try {
      const audio = await synthesize({ text, lang, speed, config, runtime, signal: cancel })
      cancel.throwIfAborted()
      if (!audio?.length) throw new ServiceError('没有收到有效音频，已保留原来的朗读。')
      if (!preview) {
        if (current !== base) throw new ServiceError('语音设置已更改，请重新生成。')
        try {
          await shelf.writeAudioCache(bookId, destination, audio, scope)
        } catch (e) {
          if (force || prepare || scope !== shelf.status().shelfId) throw e
          return { audio, cache: 'unsaved', playbackRate }
        }
      }
      return { audio, cache: preview ? 'preview' : 'miss', playbackRate }
    } catch (e) {
      if (timer.aborted) throw new ServiceError('合成时间过长，请缩短这一句或重试。')
      throw e
    } finally {
      busy.delete(token)
      controllers.delete(close)
    }
  }

  return {
    hydrate,
    describe,
    configure,
    check,
    speak,
    get busy() {
      return busy.size > 0 || Object.values(runtime.status()).some(pack => pack.running)
    },
    get revision() {
      return revision
    },
    setup: (id, cancel) => runtime.setup(id, cancel),
    close() {
      for (const ctrl of controllers) ctrl.abort()
      runtime.close()
    },
  }
}
