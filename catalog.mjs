import { access, mkdtemp, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { delimiter, join, isAbsolute } from 'node:path'
import { homedir, platform, tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { runtimeDefinitions, runtimeById } from './runtimes.mjs'

const execute = promisify(execFile)
const isWin = platform() === 'win32'

export class ServiceError extends Error {
  constructor(message, stage) {
    super(message)
    if (stage) this.stage = stage
  }
}
// 与独立 CLI 使用同一份用户级登录配置，禁止加载项目指令和钩子。
export const claudeScope = ['--setting-sources', 'user', '--settings', '{"disableAllHooks":true}', '--disable-slash-commands']
export const modelPattern = /^[A-Za-z0-9][A-Za-z0-9_.:/@+-]{0,119}$/

const envKeys = [
  'HOME',
  'PATH',
  'Path',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'TEMP',
  'TMP',
  'USER',
  'LOGNAME',
  'USERNAME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'SystemRoot',
  'SYSTEMROOT',
  'ComSpec',
  'COMSPEC',
  'PATHEXT',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'CODEX_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'NPM_CONFIG_USERCONFIG',
  'CODEBUDDY_HOME',
  'CODEBUDDY_CONFIG_DIR',
  'QODER_CONFIG_DIR',
  'ANTHROPIC_CONFIG_DIR',
  'CLAUDE_CONFIG_DIR',
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NO_PROXY',
  'https_proxy',
  'http_proxy',
  'no_proxy',
  'ALL_PROXY',
  'all_proxy',
  'WSS_PROXY',
  'wss_proxy',
  'NODE_EXTRA_CA_CERTS',
]

export const safeEnv = Object.fromEntries(
  envKeys.filter((k) => process.env[k]).map((k) => [k, process.env[k]]),
)

const home = homedir()
const rawPath = safeEnv.PATH || safeEnv.Path || ''
const extraFolders = isWin
  ? [
      join(home, '.local', 'bin'),
      join(home, '.bun', 'bin'),
      join(home, '.opencode', 'bin'),
      join(home, '.qoder', 'bin'),
      join(process.env.APPDATA || join(home, 'AppData', 'Roaming'), 'npm'),
      join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'pnpm'),
      join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Programs', 'Ollama'),
    ]
  : [
      join(home, '.local', 'bin'),
      join(home, '.bun', 'bin'),
      join(home, '.opencode', 'bin'),
      join(home, '.qoder', 'bin'),
      join(home, '.npm-global', 'bin'),
      join(home, '.volta', 'bin'),
      join(home, 'Library', 'pnpm'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
    ]

const folders = [
  ...new Set([...rawPath.split(delimiter), ...extraFolders].filter((s) => s && isAbsolute(s))),
]
safeEnv.PATH = folders.join(delimiter)
if (isWin && safeEnv.Path) safeEnv.Path = safeEnv.PATH

// Windows 的 npm 包装脚本需要 cmd.exe。通过环境变量一次展开路径和参数，
// 避免 shell:true 拼接时丢掉空参数、空格、JSON 引号或再次展开路径中的 %...%。
// 仅用于固定选项、已校验的模型 ID 和本机路径，提示词始终走标准输入。
export function cliCommand(exe, args, options) {
  const settings = { windowsHide: true, env: safeEnv, ...options }
  if (!isWin || !/\.(cmd|bat)$/i.test(exe)) return [exe, args, settings]
  if (/["\0\r\n]/.test(exe)) throw new ServiceError('命令行工具路径无效。', 'tool')
  const quoted = args.map(arg => {
    if (/[\0\r\n]/.test(arg) || (arg.includes('"') && /[&|<>^()]/.test(arg))) {
      throw new ServiceError('命令行工具参数无效。', 'tool')
    }
    return '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, '$&$&') + '"'
  })
  const env = { ...settings.env, STUDIO_CLI_EXE: exe, STUDIO_CLI_ARGS: quoted.join(' ') }
  return [
    safeEnv.ComSpec || 'cmd.exe',
    ['/d', '/v:off', '/s', '/c', '""%STUDIO_CLI_EXE%" %STUDIO_CLI_ARGS%"'],
    { ...settings, env, windowsVerbatimArguments: true },
  ]
}

export const tools = Object.fromEntries(runtimeDefinitions.map((runtime) => [runtime.id, { ...runtime }]))

const api = (name, url, models, format = 'chat') => ({ name, url, models, format })
export const apis = {
  openai: api('OpenAI', 'https://api.openai.com/v1/responses', ['gpt-4.1-mini', 'gpt-4.1', 'gpt-5-mini', 'gpt-5.4'], 'responses'),
  anthropic: api('Anthropic · Claude', 'https://api.anthropic.com/v1/messages', ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'], 'messages'),
  google: api('Google · Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3-flash-preview']),
  ark: api('豆包 · 火山方舟', 'https://ark.cn-beijing.volces.com/api/v3/responses', ['doubao-seed-2-2-turbo-261215', 'doubao-seed-2-0-lite-260215'], 'ark'),
  aliyun: api('通义千问 · 阿里云百炼', 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', ['qwen3-vl-plus', 'qwen3-vl-flash', 'qwen-vl-max']),
  zhipu: api('智谱 GLM', 'https://open.bigmodel.cn/api/paas/v4/chat/completions', ['glm-4.6v', 'glm-4.6v-flash', 'glm-4.5v']),
  moonshot: api('Kimi · 月之暗面', 'https://api.moonshot.cn/v1/chat/completions', ['kimi-k2.5']),
  minimax: api('MiniMax', 'https://api.minimax.cn/v1/chat/completions', ['MiniMax-M4', 'MiniMax-M4-Highspeed', 'MiniMax-M3']),
  deepseek: api('DeepSeek', 'https://api.deepseek.com/chat/completions', ['deepseek-flash']),
  custom: api('其他兼容 OpenAI 的服务 / 本机代理', '', []),
}

// 从资源管理器启动时，PATH 里通常没有商店版 Codex 随包提供的 CLI。
// 只查询当前用户安装的这个包，不依赖带版本号的 WindowsApps 目录。
let packagedCodex
async function findPackagedCodex() {
  if (!safeEnv.SystemRoot) return null
  const shell = join(safeEnv.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  try {
    const { stdout } = await execute(shell, [
      '-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation',
    ], { env: safeEnv, windowsHide: true, timeout: 5000 })
    const root = stdout.trim()
    if (!isAbsolute(root)) return null
    const exe = join(root, 'app', 'resources', 'codex.exe')
    await access(exe, constants.F_OK)
    return exe
  } catch {
    return null
  }
}

export async function executable(id) {
  const runtime = runtimeById[id]
  if (!runtime || runtime.transport === 'desktop-bridge') return null
  const bins = runtime.bins || []
  const suffixes = isWin ? ['.exe', '.cmd', '.bat'] : ['']
  const paths = bins.flatMap((bin) =>
    folders.flatMap((folder) => suffixes.map((ext) => join(folder, bin + ext))),
  )
  if (id === 'codex' && process.env.STORYBOOK_CODEX) paths.unshift(process.env.STORYBOOK_CODEX)
  paths.push(...(runtime.extraPaths || []))
  if (id === 'codex' && packagedCodex) paths.push(packagedCodex)
  const mode = isWin ? constants.F_OK : constants.X_OK
  for (const path of paths) {
    try {
      await access(path, mode)
      return path
    } catch {}
  }
  if (isWin && id === 'codex') {
    packagedCodex = await findPackagedCodex()
    return packagedCodex
  }
  return null
}

async function desktopInstalled(id) {
  const path = runtimeById[id]?.desktopApp
  if (!path) return false
  try {
    await access(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

export async function catalog() {
  const local = await Promise.all(
    Object.entries(tools).map(async ([id, s]) => ({
      id,
      name: s.name,
      models: s.models,
      installed: s.transport === 'desktop-bridge' ? await desktopInstalled(id) : !!(await executable(id)),
      authHint: s.authHint,
      transport: s.transport,
      imageTransport: s.imageTransport,
    })),
  )
  return {
    local,
    api: Object.entries(apis).map(([id, { name, models, url }]) => ({
      id,
      name,
      models,
      domain: url ? new URL(url).host : '',
    })),
  }
}

export async function candidates(id) {
  const runtime = runtimeById[id]
  if (runtime?.transport === 'desktop-bridge') {
    return {
      models: [],
      detected: false,
      loggedIn: null,
      status: 'bridge_unavailable',
      message:
        '绘本搭子无法直接使用 WorkBuddy 桌面端登录。请选择 CodeBuddy CLI 或 API Key。',
    }
  }
  const exe = await executable(id)
  if (!exe) throw new ServiceError('没有找到对应的命令行工具，请安装并登录后重新检测。')
  const cwd = await mkdtemp(join(tmpdir(), 'reading-models-'))
  const outputOf = (e) => [e?.stdout, e?.stderr, e?.message].filter(Boolean).join('\n').trim()
  const classify = (e) => {
    const text = outputOf(e)
    if (
      /authentication required|please use \/login|not logged|login required|sign in|oauth|unauthorized|401|登录|credential/i.test(
        text,
      )
    ) {
      if (id === 'buddy') {
        return {
          status: 'login_required',
          message:
            'CodeBuddy CLI 尚未登录。WorkBuddy 桌面端登录态不会自动传给 CLI，请在终端运行 codebuddy /login 后重新检测，或切换到 API Key。',
        }
      }
      return { status: 'login_required', message: '请先在 ' + tools[id].name + ' 中完成 CLI 登录，再回来重新检测。' }
    }
    if (/fetch failed|econnreset|etimedout|connection refused|network/i.test(text)) {
      return { status: 'network_error', message: tools[id].name + ' 连接模型失败，请检查网络或代理。' }
    }
    if (/unknown option|unexpected argument|unknown flag|unknown command/i.test(text)) {
      return { status: 'unsupported', message: tools[id].name + ' 当前版本不支持读取模型列表，请更新工具后重试。' }
    }
    return { status: 'error', message: tools[id].name + ' 没有读取到可用模型，请检查工具状态后重试。' }
  }

  async function read(...args) {
    try {
      const r = await execute(...cliCommand(exe, args, {
        cwd,
        timeout: 10000,
        maxBuffer: 8 * 1024 * 1024,
      }))
      return r.stdout
    } catch (e) {
      const err = new ServiceError(outputOf(e) || '命令执行失败')
      err.cause = e
      throw err
    }
  }

  let models = [],
    loggedIn = null,
    diagnostic = null
  try {
    if (runtime.modelDiscovery === 'codex') {
      try {
        await read('login', 'status')
        loggedIn = true
      } catch (e) {
        diagnostic = classify(e)
        loggedIn = diagnostic.status === 'login_required' ? false : null
      }
      try {
        const result = JSON.parse(await read('debug', 'models'))
        models = result.models
          .filter((m) => m.visibility !== 'hide' && m.input_modalities?.includes('image'))
          .map((m) => m.slug)
      } catch (e) {
        diagnostic ||= classify(e)
      }
    } else if (runtime.modelDiscovery === 'claude') {
      // Claude Code CLI 不提供公开模型列举子命令；确认可执行并返回官方预设候选，避免误导文案。
      await read('--version')
      models = [...tools[id].models]
      try {
        const state = JSON.parse(await read(...claudeScope, 'auth', 'status', '--json'))
        if (typeof state.loggedIn === 'boolean') loggedIn = state.loggedIn
      } catch (e) {
        try { loggedIn = JSON.parse(e.cause?.stdout).loggedIn === false ? false : null } catch {}
      }
      if (loggedIn === false) diagnostic = { status: 'login_required', message: 'Claude Code 尚未登录。请在终端运行 claude 并完成登录。' }
    } else if (runtime.modelDiscovery === 'gemini') {
      const r = JSON.parse(await read('models', 'list', '--output-format', 'json'))
      models = (r.models || r)
        .map((m) => m.modelId || m.id || m)
        .filter((s) => /^gemini-(?:[2-9]|pro|flash)/.test(s) && !/(audio|embedding|tts|live|image-gen|customtools)/.test(s))
    } else if (runtime.modelDiscovery === 'buddy') {
      const line = (await read('--help')).match(/Currently supported:\s*\(([^)]+)\)/i)?.[1]
      if (line) {
        models = line
          .split(',')
          .map((x) => x.trim())
          .filter((x) => !/^(?:deepseek-v4-pro|minimax-m2|glm-4\.5-air|hy4flash-free)/i.test(x))
      }
    } else if (runtime.modelDiscovery === 'agy') {
      models = (await read('models'))
        .split('\n')
        .map((l) => l.split(/\s+/)[0])
        .filter((x) => /^(gemini|claude|gpt)-/.test(x))
        .map((s) => s.replace(/-(low|medium|high|xhigh)$/, ''))
    } else if (['qoder', 'doubao'].includes(runtime.modelDiscovery)) {
      const raw =
        runtime.modelDiscovery === 'doubao'
          ? await read('model', 'list', '--json')
          : await read('--list-models')
      try {
        const r = JSON.parse(raw)
        models = (r.result?.models || r.models || r.result || r).map(
          (x) => x.model_id || x.modelId || x.id || x.name || x,
        )
      } catch {
        if (runtime.modelDiscovery === 'qoder') {
          models = raw
            .split('\n')
            .map((l) => l.trim().split(/\s+/)[0])
            .filter((x) => /^(?:qoder-|qwen|kimi|glm|claude|gemini|gpt-|minimax|deepseek)/i.test(x))
        }
      }
    } else if (runtime.modelDiscovery === 'opencode') {
      models = (await read('models')).split('\n').filter((x) => x.includes('/'))
    } else if (runtime.modelDiscovery === 'ollama') {
      const endpoint = 'http://127.0.0.1:11434/api/'
      const r = await (await fetch(endpoint + 'tags', { signal: AbortSignal.timeout(3000) })).json()
      models = await Promise.all(
        (r.models || []).slice(0, 60).map(async (x) => {
          const res = await (
            await fetch(endpoint + 'show', {
              method: 'POST',
              body: JSON.stringify({ model: x.name }),
              signal: AbortSignal.timeout(5000),
            })
          ).json()
          return res.capabilities?.includes('vision') && !res.remote_host ? x.name : ''
        }),
      )
    }
  } catch (e) {
    diagnostic ||= classify(e)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }

  models = [
    ...new Set(
      models.filter((s) => typeof s === 'string' && modelPattern.test(s) && !['auto', 'default'].includes(s.toLowerCase())),
    ),
  ]
  const detected = !!models.length
  const status = diagnostic?.status || (detected ? 'ready' : 'unknown')
  const fallbackHasModels = tools[id].models.length > 0
  const message =
    diagnostic?.message ||
    (runtime.modelDiscovery === 'claude' && detected
      ? '已检测到 Claude Code CLI，以下为常用视觉候选模型。' + (tools[id].authHint ? ' ' + tools[id].authHint : '')
      : detected
        ? '已读取本机工具提供的候选模型。' + (tools[id].authHint ? ' ' + tools[id].authHint : '')
        : fallbackHasModels
          ? '以下为常用候选模型，也可以选择「输入其他模型 ID」。' + (tools[id].authHint ? ' ' + tools[id].authHint : '')
          : '请按该工具显示的名称填写模型 ID。')

  return {
    models: detected ? models.slice(0, 150) : tools[id].models,
    detected,
    loggedIn,
    status,
    message,
    transport: runtime.transport,
    imageTransport: runtime.imageTransport,
  }
}
