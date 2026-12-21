import { spawn, execFile } from 'node:child_process'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { platform, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { tools, executable, ServiceError, safeEnv } from './catalog.mjs'
import { runtimeById } from './runtimes.mjs'

const isWin = platform() === 'win32'

function failure(id, text) {
  const name = tools[id].name
  if (/fetch failed|econnreset|etimedout|connection refused/i.test(text))
    return new ServiceError(name + ' 连接模型失败，请检查网络或代理。')
  if (/quota|usage limit|limit reached|429|余额|额度用完/i.test(text))
    return new ServiceError(name + ' 额度不足或过于频繁，请稍后再试。')
  if (id === 'buddy' && /authentication required|please use \/login|unauthorized|401/i.test(text))
    return new ServiceError(
      'CodeBuddy CLI 尚未登录。WorkBuddy 桌面端登录态不会自动传给 CLI，请在终端运行 codebuddy /login 后重新检测，或切换到 API Key。',
    )
  if (id === 'workbuddy-desktop')
    return new ServiceError(
      'WorkBuddy 桌面端暂未提供给第三方应用调用的公开模型桥接，请选择 CodeBuddy CLI 或 API Key。',
    )
  if (/login|not logged|authenticat|sign in|oauth|unauthorized|401|登录|credential/i.test(text)) {
    const command = runtimeById[id]?.authCommand
    return new ServiceError(
      '请先在 ' + name + ' 中完成 CLI 登录' + (command ? '，可在终端运行 ' + command : '') + '，再回来检测。',
    )
  }
  if (/unknown option|unexpected argument|unknown flag|unknown command/i.test(text))
    return new ServiceError(name + ' 当前版本不支持这个调用方式，请更新工具。')
  if (/model not found|unknown model|invalid model|model.*not (available|supported)|image.*not supported|unsupported.*image/i.test(text))
    return new ServiceError(name + ' 无法使用所选模型或图片输入，请换一个视觉模型。')
  return new ServiceError(name + ' 没有完成请求，请检查登录状态、模型权限和网络。')
}

export function jsonResult(value) {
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

function launch(exe, args, cwd, env, signal, id) {
  signal.throwIfAborted()
  const useShell = isWin && /\.(cmd|bat)$/i.test(exe)
  const child = spawn(exe, args, {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: !isWin,
    shell: useShell,
    windowsHide: true,
  })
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
      '--setting-sources',
      'project',
      '--no-session-persistence',
    ]
    if (id === 'buddy' && req.onActivity) args.push('--include-partial-messages', '--effort', 'low')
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
  if (id === 'buddy' && req.onActivity) {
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
          req.onActivity()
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
  if (id === 'codex') return jsonResult(await readFile(join(dir, 'out.json'), 'utf8'))
  if (id === 'qoder') {
    const v = jsonResult(stdout)
    return jsonResult(v.result ?? v.response ?? v)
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
      if (msg.is_error) throw failure(id, JSON.stringify(msg.errors || msg.result || msg.errors_info))
      result = msg.structured_output ?? msg.result
    }
  }
  if (rejected) throw new ServiceError('所选模型需要额外工具才能读取图片，请换用直接支持图片的模型。')
  return jsonResult(result || answer)
}

// ACP 只向本次会话交付图片块和提示词，拒绝工具、文件系统和终端请求。
async function acpMode(req, c, exe, dir) {
  const { provider: id, model } = c
  const env = { ...safeEnv }
  const commands = {
    gemini: ['--acp', '--model', model, '--extensions', 'none', '--allowed-mcp-server-names', '__none__'],
    qwen: ['--acp', '--safe-mode', '--model', model, '--max-tool-calls', '0'],
    doubao: ['acp', 'serve', '--model', model, '--permission-mode', 'plan'],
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
      clientInfo: { name: 'storybook-studio', version: '1.0.0' },
    })
    if (init.agentCapabilities?.promptCapabilities?.image !== true)
      throw new ServiceError(tools[id].name + ' 未提供直接图片输入，请更新工具或使用视觉 API。')
    const session = await call('session/new', { cwd: dir, mcpServers: [] })
    const sessionId = session.sessionId
    const option = session.configOptions?.find((v) => v.category === 'model' || v.id === 'model')
    const current = option?.currentValue ?? session.models?.currentModelId
    if (current !== model) {
      if (option) {
        const res = await call('session/set_config_option', { sessionId, configId: option.id, value: model })
        const selected = res?.configOptions?.find((v) => v.id === option.id)
        if (selected && selected.currentValue !== model)
          throw new ServiceError('工具没有选中指定模型，请核对模型 ID。')
      } else if (session.models || !commands[id].includes('--model')) {
        await call('session/set_model', { sessionId, modelId: model })
      }
    }
    const blocks = req.images.map((b) => ({
      type: 'image',
      mimeType: b[0] === 137 ? 'image/png' : 'image/jpeg',
      data: b.toString('base64'),
    }))
    blocks.push({ type: 'text', text: requestText(req) })
    const response = await call('session/prompt', { sessionId, prompt: blocks })
    if (usedTool || response.stopReason !== 'end_turn')
      throw new ServiceError('工具未直接完成图片讲读，已保留原稿。')
    if (/quota|usage limit|limit reached|individual quota|余额|额度用完/i.test(answer)) throw failure(id, answer)
    return jsonResult(answer)
  } finally {
    proc.child.stdin.end()
    proc.stop()
    await proc.end
  }
}

export async function localModel(req, config) {
  if (config.provider === 'workbuddy-desktop') {
    throw new ServiceError(
      'WorkBuddy 桌面端暂未提供给第三方应用调用的公开模型桥接，请选择 CodeBuddy CLI 或 API Key。',
    )
  }
  const exe = await executable(config.provider)
  if (!exe) throw new ServiceError('本机没有找到该工具，请安装后重新检测。')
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
    await rm(dir, { recursive: true, force: true })
  }
}
