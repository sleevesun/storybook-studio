import { serviceFailure } from './model-errors.mjs'
import { apis, tools, ServiceError, modelPattern } from './catalog.mjs'
import { localModel, requestText, jsonResult } from './local-cli.mjs'
import { safeEndpoint, localEndpoint } from './endpoints.mjs'
import { freeModelId } from './opencode-free.mjs'
export { ServiceError }

export function configuration(data, current = {}) {
  const id = data.provider
  if (!Object.hasOwn(tools, id) && !Object.hasOwn(apis, id)) throw new ServiceError('请选择可用的服务。')
  const model = String(data.model ?? '').trim()
  if (id === 'opencode-free') {
    if (!freeModelId(model)) throw new ServiceError('请选择列表中的免费模型。', 'account')
    if (data.skipVerify) throw new ServiceError('免费试用需要先通过试备课。', 'tool')
  }
  if (!modelPattern.test(model) || /^(?:auto|default|fallback|router)$/i.test(model)) {
    throw new ServiceError('请指定一个模型 ID，不能使用自动路由。')
  }
  if (Object.hasOwn(tools, id)) return { provider: id, model }
  let endpoint = apis[id].url
  let localCustom = false
  if (id === 'custom') {
    let url
    try {
      url = new URL(String(data.endpoint || '').trim())
    } catch {
      throw new ServiceError('请输入兼容接口的完整地址，例如 https://…/v1/chat/completions 或 http://127.0.0.1:…/v1/chat/completions。')
    }
    if (!safeEndpoint(url.href)) {
      throw new ServiceError('远程接口请使用 HTTPS。地址只支持 api-version 版本参数，密钥请填入 API Key 栏。')
    }
    localCustom = localEndpoint(url.href)
    if (/\/v1\/?$/i.test(url.pathname)) {
      url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions'
    }
    if (!url.pathname.endsWith('/chat/completions')) {
      throw new ServiceError('请使用以 /chat/completions 或 /v1 结尾的兼容接口地址。')
    }
    endpoint = url.href
  }
  const key =
    data.key || (id === current.provider && endpoint === current.endpoint ? current.key : null)
  if (!localCustom && (typeof key !== 'string' || !/^\S{8,512}$/.test(key))) {
    throw new ServiceError('请填写所选服务的 API Key。', 'account')
  }
  if (localCustom && key && (typeof key !== 'string' || !/^\S{1,512}$/.test(key))) {
    throw new ServiceError('API Key 格式不正确。', 'account')
  }
  return { provider: id, model, endpoint, key: key || '' }
}

const mime = (b) => (b[0] === 137 ? 'image/png' : 'image/jpeg')
const uri = (b) => 'data:' + mime(b) + ';base64,' + b.toString('base64')
const imagesForMessages = (images) =>
  images.map((b) => ({
    type: 'image',
    source: { type: 'base64', media_type: mime(b), data: b.toString('base64') },
  }))
const messages = ({ images, prompt }) => [
  {
    role: 'user',
    content: [
      { type: 'input_text', text: prompt },
      ...images.map((b) => ({ type: 'input_image', image_url: uri(b) })),
    ],
  },
]

function extractTextContent(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

async function send(url, body, headers, signal, id) {
  const service = apis[id]?.name || tools[id]?.name || '模型服务'
  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    signal.throwIfAborted()
    throw new ServiceError(
      url.startsWith('http://127.0.0.1:11434')
        ? '请启动 Ollama 并下载视觉模型。'
        : '连接失败，请检查网络和服务地址。', 'tool',
    )
  }
  let raw
  try {
    raw = await res.text()
  } catch {
    signal.throwIfAborted()
    throw new ServiceError(service + ' 连接中断，请检查网络后重试。', 'tool')
  }
  if (!res.ok) {
    const explicit = serviceFailure(id, raw)
    if (explicit && /停用/.test(explicit.message)) throw explicit
    if (explicit?.stage === 'vision' && res.status === 400) throw explicit
    const message = {
      401: 'API Key 无效或已过期。',
      402: '账号额度不足，请检查当前服务的用量。',
      403: '账号没有使用该模型的权限。',
      404: '接口地址或模型 ID 不存在。',
      413: '图片太大，请减少图片数量或压缩图片。',
      429: '调用过于频繁或额度不足。',
    }[res.status] || (res.status >= 500 ? '服务暂时不可用，请稍后重试。' : '请求参数或图片格式不被服务接受。')
    const stage = [401, 402, 403, 404, 429].includes(res.status) ? 'account' : res.status === 413 ? 'vision' : 'tool'
    throw new ServiceError(service + ' 返回 ' + res.status + '。' + message, stage)
  }
  let data
  try { data = JSON.parse(raw) } catch {
    throw serviceFailure(id, raw) || new ServiceError(service + ' 没有返回有效的 JSON，请检查接口地址和响应格式。', 'tool')
  }
  if (!data || typeof data !== 'object' || data.error || data.type === 'error') {
    throw serviceFailure(id, JSON.stringify(data?.error ?? data)) ||
      new ServiceError(service + ' 返回错误，请检查接口地址、模型名称和服务状态。', 'tool')
  }
  return data
}

export async function openAIModel(req, config) {
  const data = await send(
    apis.openai.url,
    {
      model: config.model,
      store: false,
      input: messages(req),
      text: { format: { type: 'json_schema', name: 'reading_guide', strict: true, schema: req.schema } },
    },
    { Authorization: 'Bearer ' + config.key },
    req.signal,
    'openai',
  )
  const result = data.output?.flatMap((m) => m.content || []).find((c) => c.type === 'output_text')
  if (!result?.text || data.status !== 'completed') throw new ServiceError('模型未返回完整讲稿，请重试。')
  return jsonResult(result.text, 'openai')
}

export async function apiModel(req, config) {
  const { provider, model, key } = config
  if (provider === 'openai') return openAIModel(req, config)
  const format = apis[provider].format
  const prompt = requestText(req)
  const headers = key ? { Authorization: 'Bearer ' + key } : {}
  if (format === 'messages') {
    const body = {
      model,
      max_tokens: 8192,
      messages: [{ role: 'user', content: [...imagesForMessages(req.images), { type: 'text', text: prompt }] }],
    }
    const data = await send(
      apis.anthropic.url,
      body,
      { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      req.signal,
      'anthropic',
    )
    return jsonResult(data.content?.find((v) => v.type === 'text')?.text, provider)
  }
  if (format === 'ark') {
    const data = await send(
      apis.ark.url,
      { model, input: messages({ ...req, prompt }), store: false },
      headers,
      req.signal,
      'ark',
    )
    return jsonResult(data.output?.flatMap((m) => m.content || []).find((c) => c.type === 'output_text')?.text, provider)
  }
  const content = [
    ...req.images.map((b) => ({ type: 'image_url', image_url: { url: uri(b) } })),
    { type: 'text', text: prompt },
  ]
  const body = { model, max_tokens: 8192, messages: [{ role: 'user', content }] }
  const data = await send(
    apis[provider].url || config.endpoint,
    body,
    headers,
    req.signal,
    provider,
  )
  return jsonResult(extractTextContent(data.choices?.[0]?.message?.content), provider)
}

export async function modelRequest(req, config) {
  if (config.provider === 'ollama') {
    const endpoint = 'http://127.0.0.1:11434/api/'
    const info = await send(endpoint + 'show', { model: config.model }, {}, req.signal, 'ollama')
    if (info.remote_host || !info.capabilities?.includes('vision')) {
      throw new ServiceError('请选择已下载到本机、支持视觉的 Ollama 模型。', 'vision')
    }
    const response = await send(
      endpoint + 'chat',
      {
        model: config.model,
        format: req.schema,
        stream: false,
        messages: [{ role: 'user', content: req.prompt, images: req.images.map((b) => b.toString('base64')) }],
      },
      {},
      req.signal,
      'ollama',
    )
    return jsonResult(response.message?.content, 'ollama')
  }
  return Object.hasOwn(tools, config.provider) ? localModel(req, config) : apiModel(req, config)
}
