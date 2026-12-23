import { apis, doubaoAuthIssue, ServiceError, tools } from './catalog.mjs'
import { runtimeById } from './runtimes.mjs'

// 供应商可能用正常结束的文本消息报告账号错误。只返回固定文案，不回显命令输出或服务响应。
export function serviceFailure(id, value) {
  const text = String(value || '').slice(0, 6000)
  const name = tools[id]?.name || apis[id]?.name || '模型服务'
  const account = message => new ServiceError(name + ' ' + message, 'account')
  if (id === 'doubao') {
    const issue = doubaoAuthIssue(text)
    if (issue) return new ServiceError(issue.message, 'account')
  }
  if (/service (?:has been|is) disabled (?:in|for|on) (?:this|your|the) account|account (?:has been |is )?(?:suspended|disabled|deactivated)|账号.{0,10}(?:已停用|被停用|已封禁)|服务已被停用/i.test(text))
    return account('已为当前账号停用这项服务。请在服务商处查看账号状态，或选择其他可用模型。')
  if (/quota|usage limit|limit reached|rate[ _-]?limit|\b429\b|余额不足|额度用完/i.test(text))
    return account('额度不足或请求过于频繁，请检查用量或稍后再试。')
  if (/unknown option|unexpected argument|unknown flag|unknown command|unrecognized option/i.test(text))
    return new ServiceError(name + ' 当前版本不支持这个调用方式，请更新工具。', 'tool')
  if (/image.{0,32}(?:not supported|unsupported)|(?:unsupported|not support).{0,24}image|不支持图片/i.test(text))
    return new ServiceError(name + ' 无法直接读取图片，请换用支持识图的模型。', 'vision')
  if (/model not found|unknown model|invalid model|model.{0,80}not (?:available|supported|found)|no access to.{0,32}model|permission_denied|access denied|forbidden|\b403\b|模型.{0,12}(?:无权限|不可用)/i.test(text))
    return account('无法使用所选模型，请核对模型名称和账号权限。')
  if (/\b401\b|not (?:logged|signed) in|authentication (?:required|failed|error)|please (?:use |run )?\/?login|login required|please sign in|unauthorized|invalid (?:api key|credentials)|invalid_api_key|(?:oauth|token|credentials).{0,24}(?:expired|invalid)|尚未登录|需要登录|请先登录|登录已过期/i.test(text)) {
    if (id === 'buddy' || id === 'workbuddy') return account('未通过授权。桌面端和命令行分别登录。请使用独立的 CodeBuddy CLI 运行 codebuddy /login 后重试。')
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
