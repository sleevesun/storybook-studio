// 地址会保存在本机。除 Azure 的版本号外，参数必须通过专门的配置项传入。
export function safeEndpoint(raw) {
  if (!raw) return ''
  try {
    const url = new URL(raw)
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return ''
    if (url.username || url.password || url.hash) return ''
    if (url.search && !/^\?api-version=\d{4}-\d{2}-\d{2}(-preview)?$/.test(url.search)) return ''
    return url.href
  } catch {
    return ''
  }
}

export function localEndpoint(raw) {
  return Boolean(safeEndpoint(raw)) && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(raw).hostname)
}
