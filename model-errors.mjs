import { isQoder } from './assistant-releases.mjs'
import { apis, doubaoIssue, planIssue, qoderIssue, ServiceError, tools } from './catalog.mjs'
import { runtimeById } from './runtimes.mjs'

// 临时限流不改变已验证过的识图、讲稿和保存能力。
function freeQuotaIssue(message) {
  return Object.assign(new ServiceError(message, 'account'), { freeQuota: true })
}

// OpenCode 会把相对等待时长放在 ACP 错误数据中。只读数值，绝不展示服务原文或链接。
export function freeRateLimit(error, now = Date.now()) {
  const data = error?.data ?? error
  const delay = data?.retryAfterMs
  if (data?.status !== 429 || !Number.isSafeInteger(delay) || delay <= 0 || delay > 2_147_483_647) return null
  const retryAt = now + delay
  // 向上取到整分钟，避免家长按提示时间操作仍被限流。
  const time = new Date(Math.ceil(retryAt / 60000) * 60000)
  const pad = n => String(n).padStart(2, '0')
  const when = (time.getMonth() + 1) + ' 月 ' + time.getDate() + ' 日 ' + pad(time.getHours()) + ':' + pad(time.getMinutes())
  const exhausted = data.type === 'provider.free-limit' ||
    [error.message, data.message].some(text => typeof text === 'string' && /free usage limit reached/i.test(text))
  const reason = exhausted ? '免费额度已用完' : '免费额度暂时受限'
  const issue = freeQuotaIssue('OpenCode ' + reason + '，建议 ' + when + ' 后再试。不会自动改用付费模型。')
  issue.retryAt = retryAt
  return issue
}

// 供应商可能用正常结束的文本消息报告账号错误。只返回固定文案，不回显命令输出或服务响应。
export function serviceFailure(id, value) {
  const text = String(value || '').slice(0, 6000)
  const name = ({ buddy: 'WorkBuddy', doubao: '豆包工作' })[id] || tools[id]?.name || apis[id]?.name || '模型服务'
  const account = message => new ServiceError(name + ' ' + message, 'account')
  if (id === 'opencode-free') {
    if (/provider\.free-limit|free usage limit reached/i.test(text))
      return freeQuotaIssue('OpenCode 免费额度已用完，请稍后再试或选择其他助手。不会自动改用付费模型。')
    if (/quota|usage limit|limit reached|rate[ _-]?limit|too many requests|credits? (?:exhausted|depleted)|\b(?:402|429)\b|额度|频繁|余额不足/i.test(text))
      return freeQuotaIssue('OpenCode 免费额度暂时受限，请稍后再试或换个免费模型。不会自动改用付费模型。')
    if (/\b(?:401|403|404)\b|denied|forbidden|unauthori[sz]ed|authenticat|login|sign[ -]?in|not (?:available|found)|invalid model|unknown model|not (?:logged|signed) in|invalid[_ ]api[_ ]key|credentials|token.{0,24}(?:expired|invalid)|登录|授权/i.test(text))
      return new ServiceError('免费试用暂时无法使用这个模型。请改选其他免费模型或助手。', 'account')
  }
  if (id === 'doubao') {
    const issue = doubaoIssue(text)
    if (issue) return new ServiceError(issue.message, issue.status === 'component_conflict' ? 'tool' : 'account')
  }
  if (id === 'buddy') {
    const plan = planIssue(text)
    if (plan) return account(plan.message)
  }
  if (isQoder(id)) {
    const issue = qoderIssue(text, id)
    if (issue) return new ServiceError(issue.message, ['login_required', 'plan_restricted', 'no_models'].includes(issue.status) ? 'account' : 'tool')
  }
  if (/service (?:has been|is) disabled (?:in|for|on) (?:this|your|the) account|account (?:has been |is )?(?:suspended|disabled|deactivated)|账号.{0,10}(?:已停用|被停用|已封禁)|服务已被停用/i.test(text))
    return account('已为当前账号停用这项服务。请在服务商处查看账号状态，或选择其他可用模型。')
  if (/quota|usage limit|limit reached|rate[ _-]?limit|\b429\b|余额不足|(?:额度|积分)已?(?:用完|耗尽|不足)|insufficient credits|credits? (?:exhausted|depleted)/i.test(text))
    return account('额度不足或请求过于频繁，请检查用量或稍后再试。')
  if (/unknown option|unexpected argument|unknown flag|unknown command|unrecognized option/i.test(text))
    return new ServiceError(name + ' 当前版本不支持这个调用方式，请更新工具。', 'tool')
  if (id === 'buddy' && /模型不支持该思考强度|模型不支援該思考強度|(?:reasoning[_ ]effort|effort level).{0,90}not supported/i.test(text))
    return new ServiceError(name + ' 所选模型不支持当前的推理设置，请改用其他模型。')
  if (/image.{0,32}(?:not supported|unsupported)|(?:unsupported|not support).{0,24}image|不支持图片/i.test(text))
    return new ServiceError(name + ' 无法直接读取图片，请换用支持识图的模型。', 'vision')
  if (/model not found|unknown model|invalid model|model.{0,80}not (?:available|supported|found)|no access to.{0,32}model|permission_denied|access denied|forbidden|\b403\b|模型.{0,12}(?:无权限|不可用)/i.test(text))
    return account('无法使用所选模型，请核对模型名称和账号权限。')
  if (/\b401\b|not (?:logged|signed) in|not authenticated|authentication (?:required|failed|error)|please (?:use |run )?\/?login|login required|please sign in|unauthorized|invalid (?:api key|credentials)|invalid_api_key|(?:oauth|token|credentials).{0,24}(?:expired|invalid)|尚未登录|需要登录|请先登录|登录已过期/i.test(text)) {
    if (id === 'buddy') return account('未通过授权。请在助手列表点击「微信登录」。')
    if (isQoder(id) || id === 'doubao') return account('未通过授权，请在助手列表重新登录。')
    if (apis[id]) return account('未通过授权，请检查 API Key。')
    const command = runtimeById[id]?.authCommand
    return account('未通过授权。请' + (command ? '在终端运行 ' + command + ' 完成登录。' : '重新登录该工具。'))
  }
  if (/fetch failed|econnreset|etimedout|econnrefused|connection refused|enotfound|network is unreachable|network error/i.test(text))
    return new ServiceError(name + ' 连接失败，请检查网络或代理。', 'tool')
  return null
}

export function failure(id, text) {
  return serviceFailure(id, text) || new ServiceError((tools[id]?.name || '模型服务') + ' 没有完成请求，请检查服务状态与网络。')
}
