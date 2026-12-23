import { spawn, execFile } from 'node:child_process'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { localEndpoint } from './endpoints.mjs'
import { homedir, platform, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { tools, cliCommand, executable, removeToolTemp, ServiceError, safeEnv, claudeScope } from './catalog.mjs'
import { failure, serviceFailure } from './model-errors.mjs'
import { runtimeById } from './runtimes.mjs'

const isWin = platform() === 'win32'

export function jsonResult(value, id) {
  const output = parseResult(value, id)
  if ((output?.error || output?.type === 'error' || output?.status === 'error') && !output.pages) {
    throw serviceFailure(id, JSON.stringify(output.error ?? output)) || new ServiceError('模型服务返回错误，请检查模型和服务状态。')
  }
  return output
}

function parseResult(value, id) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  const s = String(value || '')
    .trim()
    .replace(/^<think>[\s\S]*?<\/think>/i, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  try {
    return JSON.parse(s)
  } catch {}
  const problem = serviceFailure(id, s.split('{', 1)[0])
  if (problem) throw problem
  for (let start = 0; start < s.length; start++) {
    if (s[start] !== '{') continue
    let depth = 0,
      inString = false,
      escaped = false
    for (let i = start; i < s.length; i++) {
      const ch = s[i]
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') {
        inString = true
        continue
      }
      if (ch === '{') depth++
      else if (ch === '}' && !--depth) {
        try {
          return JSON.parse(s.slice(start, i + 1))
        } catch {
          break
        }
      }
    }
  }
  throw new ServiceError('模型没有返回可用的结构化结果，请选择支持图片和 JSON 的模型。')
}

export function requestText({ prompt, schema }) {
  return (
    '严格返回符合此 JSON Schema 的一个 JSON 对象，不要解释、代码块和额外字段。禁止调用任何工具。\n' +
    JSON.stringify(schema) +
    '\n' +
    prompt
  )
}

const maxChars = 12 * 1024 * 1024

export function launch(exe, args, cwd, env, signal, id) {
  signal.throwIfAborted()
  const child = spawn(...cliCommand(exe, args, {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: !isWin,
  }))
  const log = { text: '' }
  child.stderr.setEncoding('utf8').on('data', (s) => {
    log.text = (log.text + s).slice(-2800)
  })
  child.stdin.on('error', () => {})
  let closed = false
  const stop = () => {
    if (closed || !child.pid) return
    if (isWin) {
      try {
        execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => {})
      } catch {
        try {
          child.kill()
        } catch {}
      }
      return
    }
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {}
    setTimeout(() => {
      if (!closed) {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {}
      }
    }, 1300).unref()
  }
  signal.addEventListener('abort', stop, { once: true })
  const end = new Promise((resolve) => {
    child.once('error', () => resolve(-1))
    child.once('close', (code) => {
      closed = true
      signal.removeEventListener('abort', stop)
      resolve(code)
    })
  })
  return { child, stop, end, log, fail: () => failure(id, log.text) }
}

async function printMode(req, c, exe, dir, files) {
  const { provider: id, model } = c
  let args,
    input,
    env = { ...safeEnv }
  if (id === 'codex') {
    await writeFile(join(dir, 'schema.json'), JSON.stringify(req.schema), { mode: 0o600 })
    args = [
      'exec',
      '--ephemeral',
      '--skip-git-repo-check',
      '--ignore-user-config',
      '--sandbox',
      'read-only',
      '-c',
      'web_search="disabled"',
      '-c',
      'project_doc_max_bytes=0',
      '-c',
      'model_reasoning_effort="low"',
      ...[
        'shell_tool',
        'unified_exec',
        'apps',
        'plugins',
        'hooks',
        'image_generation',
        'multi_agent',
        'multi_agent_v2',
        'view_image',
      ].flatMap((v) => ['--disable', v]),
      '--color',
      'never',
      '--model',
      model,
      '--output-schema',
      'schema.json',
      '--output-last-message',
      'out.json',
      ...files.flatMap((path) => ['--image', path]),
      '-',
    ]
    input = req.prompt
  } else if (id === 'qoder') {
    args = [
      '--no-session-persistence',
      '--model',
      model,
      '--tools',
      '',
      '--permission-mode',
      'dont_ask',
      '--output-format',
      'json',
      ...files.flatMap((path) => ['--attachment', path]),
      '-p',
      '只按标准输入中的绘本任务处理附件。',
    ]
    input = requestText(req)
  } else {
    args = [
      '--print',
      '--model',
      model,
      '--verbose',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--tools',
      '',
      '--strict-mcp-config',
      ...(id === 'claude' ? claudeScope : ['--setting-sources', 'project']),
      '--no-session-persistence',
    ]
    if (runtimeById[id].modelDiscovery === 'buddy' && req.onActivity) args.push('--include-partial-messages', '--effort', 'minimal')
    const content = [
      ...req.images.map((b) => ({
        type: 'image',
        source: { type: 'base64', media_type: b[0] === 137 ? 'image/png' : 'image/jpeg', data: b.toString('base64') },
      })),
      { type: 'text', text: requestText(req) },
    ]
    input = JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null }) + '\n'
  }

  const proc = launch(exe, args, dir, env, req.signal, id)
  let stdout = ''
  const collect = (s) => {
    if (stdout.length + s.length > maxChars) proc.stop()
    else stdout += s
  }
  if (runtimeById[id].modelDiscovery === 'buddy' && req.onActivity) {
    const lines = createInterface({ input: proc.child.stdout })
    lines.on('line', (line) => {
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      if (msg.type === 'stream_event') {
        const event = msg.event,
          delta = event?.delta
        if (
          event?.type === 'content_block_delta' &&
          ((delta?.type === 'text_delta' && delta.text) || (delta?.type === 'thinking_delta' && delta.thinking))
        ) {
          req.onActivity(delta.type === 'text_delta' ? 'text' : 'progress')
        }
        return
      }
      if (msg.type === 'assistant' && Array.isArray(msg.message?.content)) {
        msg.message.content = msg.message.content.filter((part) => part.type === 'text' || part.type === 'tool_use')
        collect(JSON.stringify(msg) + '\n')
      } else if (msg.type === 'result') {
        collect(line + '\n')
      }
    })
  } else {
    proc.child.stdout.setEncoding('utf8').on('data', collect)
  }
  proc.child.stdin.end(input)
  const code = await proc.end
  req.signal.throwIfAborted()
  if (code !== 0) throw failure(id, proc.log.text + ' ' + stdout.slice(-2000))
  if (id === 'codex') return jsonResult(await readFile(join(dir, 'out.json'), 'utf8'), id)
  if (id === 'qoder') {
    const v = jsonResult(stdout, id)
    return jsonResult(v.result ?? v.response ?? v, id)
  }
  let result = '',
    answer = '',
    rejected = false
  for (const line of stdout.split('\n')) {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      continue
    }
    if (msg.type === 'assistant') {
      for (const part of msg.message?.content ?? []) {
        if (part.type === 'text') answer += part.text
        if (part.type === 'tool_use') rejected = true
      }
    }
    if (msg.type === 'result') {
      if (msg.is_error) throw failure(id, JSON.stringify([msg.errors, msg.result, msg.errors_info]))
      result = msg.structured_output ?? msg.result
    }
  }
  if (rejected) throw new ServiceError('所选模型需要额外工具才能读取图片，请换用直接支持图片的模型。', 'vision')
  return jsonResult(result || answer, id)
}

// 豆包有些版本可以列出模型，但 ACP 不接收图片。选择卡片时只交换能力，不创建会话。
export function checkDoubaoImages(exe, dir) {
  return acpMode({ signal: AbortSignal.timeout(10000) }, { provider: 'doubao' }, exe, dir, true)
}

// ACP 只向本次会话交付图片块和提示词，拒绝工具、文件系统和终端请求。
async function acpMode(req, c, exe, dir, checkOnly = false) {
  const { provider: id, model } = c
  const env = { ...safeEnv }
  const commands = {
    gemini: ['--acp', '--model', model, '--extensions', 'none', '--allowed-mcp-server-names', '__none__'],
    qwen: ['--acp', '--safe-mode', '--model', model, '--max-tool-calls', '0'],
    doubao: ['acp', 'serve', ...(model ? ['--model', model] : []), '--permission-mode', 'plan'],
    kimi: ['acp'],
    agy: ['acp'],
    opencode: ['acp'],
    buddy: ['--acp', '--model', model, '--permission-mode', 'plan'],
  }
  if (id === 'gemini') {
    const policy = join(dir, 'reading.toml')
    await writeFile(policy, '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n')
    commands.gemini.push('--admin-policy', policy)
  }
  if (id === 'opencode') {
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
      permission: { '*': 'deny' },
      autoupdate: false,
      share: 'disabled',
      model,
    })
  }
  const proc = launch(exe, commands[id], dir, env, req.signal, id)
  const pending = new Map()
  let seq = 0,
    answer = '',
    usedTool = false,
    exited = false
  const send = (m) => {
    if (proc.child.stdin.writable) proc.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  }
  const call = (method, params) =>
    new Promise((resolve, reject) => {
      if (exited) return reject(proc.fail())
      const seqId = ++seq
      pending.set(seqId, { resolve, reject })
      send({ id: seqId, method, params })
    })
  const input = createInterface({ input: proc.child.stdout })
  input.on('line', (s) => {
    let msg
    try {
      msg = JSON.parse(s)
    } catch {
      return
    }
    if (msg.method === 'session/update') {
      const u = msg.params?.update
      if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') answer += u.content.text
      if (u?.sessionUpdate === 'tool_call') {
        usedTool = true
        proc.stop()
      }
      if (answer.length > maxChars) proc.stop()
    } else if (msg.method && msg.id != null) {
      if (msg.method === 'session/request_permission') {
        usedTool = true
        send({ id: msg.id, result: { outcome: { outcome: 'cancelled' } } })
      } else send({ id: msg.id, error: { code: -32601, message: 'Unavailable' } })
    } else if (pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(failure(id, msg.error.message + ' ' + proc.log.text))
      else resolve(msg.result)
    }
  })
  proc.end.then(() => {
    exited = true
    for (const job of pending.values()) job.reject(req.signal.reason || proc.fail())
    pending.clear()
  })
  try {
    const init = await call('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'storybook-studio', version: '1.3.0' },
    })
    const acceptsImages = init.agentCapabilities?.promptCapabilities?.image === true
    if (checkOnly) return acceptsImages
    if (!acceptsImages)
      throw new ServiceError(tools[id].name + ' 未提供直接图片输入，请更新工具或使用视觉 API。', 'vision')
    const session = await call('session/new', { cwd: dir, mcpServers: [] })
    const sessionId = session.sessionId
    const option = session.configOptions?.find((v) => v.category === 'model' || v.id === 'model')
    const current = option?.currentValue ?? session.models?.currentModelId
    if (current !== model) {
      if (option) {
        const res = await call('session/set_config_option', { sessionId, configId: option.id, value: model })
        const selected = res?.configOptions?.find((v) => v.id === option.id)
        if (selected && selected.currentValue !== model)
          throw new ServiceError('工具没有选中指定模型，请核对模型 ID。', 'account')
      } else if (session.models || !commands[id].includes('--model')) {
        const selection = await call('session/set_model', { sessionId, modelId: model })
        const actual = selection?.currentModelId ?? selection?.models?.currentModelId
        if (actual && actual !== model) throw new ServiceError('工具没有选中指定模型，请核对模型 ID。', 'account')
      }
    }
    const blocks = req.images.map((b) => ({
      type: 'image',
      mimeType: b[0] === 137 ? 'image/png' : 'image/jpeg',
      data: b.toString('base64'),
    }))
    blocks.push({ type: 'text', text: requestText(req) })
    const response = await call('session/prompt', { sessionId, prompt: blocks })
    if (usedTool || response.stopReason !== 'end_turn') {
      throw serviceFailure(id, answer.split('{', 1)[0]) || new ServiceError('工具未直接完成图片讲读，已保留原稿。')
    }
    return jsonResult(answer, id)
  } finally {
    proc.child.stdin.end()
    proc.stop()
    await proc.end
  }
}

// 部分用户把 Claude Code 指向本地转发服务。只检查其明确指定的回环地址，不改路由、不发任何请求内容。
export async function checkClaudeEndpoint(signal, dir = safeEnv.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')) {
  let url
  try {
    const target = JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).env?.ANTHROPIC_BASE_URL
    if (typeof target !== 'string' || !localEndpoint(target)) return
    url = new URL(target)
  } catch { return }
  signal.throwIfAborted()
  await new Promise((resolve, reject) => {
    const socket = connect({
      host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80), signal,
    })
    socket.setTimeout(2000, () => { socket.destroy(); resolve() })
    socket.once('connect', () => { socket.destroy(); resolve() })
    socket.once('error', error => {
      if (signal.aborted) reject(signal.reason)
      else if (error.code === 'ECONNREFUSED')
        reject(new ServiceError('Claude Code 设置的本机模型服务拒绝连接。请先启动对应的本机服务，再重新检测。', 'account'))
      else resolve()
    })
  })
}

export async function localModel(req, config) {
  if (config.provider === 'workbuddy-desktop') {
    throw new ServiceError(
      '绘本搭子无法直接使用 WorkBuddy 桌面端登录，请选择 CodeBuddy CLI 或 API Key。', 'tool',
    )
  }
  const exe = await executable(config.provider)
  if (!exe) throw new ServiceError('本机没有找到该工具，请安装后重新检测。', 'tool')
  if (config.provider === 'claude') await checkClaudeEndpoint(req.signal)
  const dir = await mkdtemp(join(tmpdir(), 'picture-book-'))
  try {
    const id = config.provider
    const transport = runtimeById[id]?.transport
    if (['codex-exec', 'qoder-print', 'claude-stream-json'].includes(transport)) {
      const files = []
      if (['codex-exec', 'qoder-print'].includes(transport)) {
        for (const [i, bytes] of req.images.entries()) {
          const file = join(dir, 'page-' + (i + 1) + (bytes[0] === 137 ? '.png' : '.jpg'))
          await writeFile(file, bytes, { mode: 0o600 })
          files.push(file)
        }
      }
      return await printMode(req, config, exe, dir, files)
    }
    return await acpMode(req, config, exe, dir)
  } finally {
    await removeToolTemp(dir)
  }
}
