import { access, mkdtemp, readdir, rm, rmdir, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { delimiter, join, isAbsolute } from 'node:path'
import { homedir, platform, tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { runtimeDefinitions, runtimeById, workBuddyBundleFor, workBuddyBundles } from './runtimes.mjs'
import { packages } from './assistant-packages.mjs'
import { freeEnvironment, freeModelId, freeVisionModels, openCodeIds, readFreeCatalog } from './opencode-free.mjs'

const execute = promisify(execFile)
const isWin = platform() === 'win32'

// Windows 上组件的后台进程有时会长时间占用已清空的工作目录。只延后删除空目录，
// 图片等文件清理失败仍须报告。延后重试不递归，不会删除后来写入的内容。
export async function removeToolTemp(dir) {
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  } catch (e) {
    if (!isWin || e.code !== 'EBUSY' || (await readdir(dir)).length) throw e
    const retry = left => setTimeout(() => {
      rmdir(dir).catch(err => { if (err.code === 'EBUSY' && left > 1) retry(left - 1) })
    }, 5000).unref()
    retry(12)
  }
}

export class ServiceError extends Error {
  constructor(message, stage) {
    super(message)
    if (stage) this.stage = stage
  }
}
// 与独立 CLI 使用同一份用户级登录配置，禁止加载项目指令和钩子。
export const claudeScope = ['--setting-sources', 'user', '--settings', '{"disableAllHooks":true}', '--disable-slash-commands']
export const modelPattern = /^[A-Za-z0-9][A-Za-z0-9_.:/@+-]{0,119}$/
export const automaticModel = name => typeof name === 'string' && /^(auto|default|router|fallback|自动|自动选择)$/i.test(name.trim())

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
  ...new Set([...rawPath.split(delimiter).map(s => isWin ? s.replace(/^"(.*)"$/, '$1') : s), ...extraFolders]
    .filter((s) => s && isAbsolute(s))),
]
safeEnv.PATH = folders.join(delimiter)
if (isWin && safeEnv.Path) safeEnv.Path = safeEnv.PATH

// Windows 的 npm 包装脚本需要 cmd.exe。通过环境变量一次展开路径和参数，
// 避免 shell:true 拼接时丢掉空参数、空格、JSON 引号或再次展开路径中的 %...%。
// 仅用于固定选项、已校验的模型 ID 和本机路径，提示词始终走标准输入。
export function cliCommand(exe, args, options) {
  const settings = { windowsHide: true, env: safeEnv, ...options }
  // 只为已知的 WorkBuddy 随包脚本选择它的专用模块，不修改独立 CLI 的环境。
  if (workBuddyBundleFor(exe)) {
    const env = { ...settings.env, CODEBUDDY_FORCE_LITE_WB_BUNDLE: '1' }
    return [process.execPath, [exe, ...args], { ...settings, env }]
  }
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

function buddyModels(help) {
  const line = help.match(/Currently supported:\s*\(([^)]+)\)/i)?.[1]
  return line ? line.split(',').map(x => x.trim())
    .filter(x => !/^(?:deepseek-v4-pro|minimax-m2|glm-4\.5-air|hy4flash-free)/i.test(x)) : []
}

// 内置脚本只读版本时不加载运行模块。隔离用户配置，用 --help 核对备课所需的参数。
async function probeBundle(entry) {
  const cwd = await mkdtemp(join(tmpdir(), 'studio-buddy-'))
  try {
    const env = {
      ...safeEnv, HOME: cwd, USERPROFILE: cwd, APPDATA: cwd, LOCALAPPDATA: cwd,
      TEMP: cwd, TMP: cwd, CODEBUDDY_HOME: cwd, CODEBUDDY_CONFIG_DIR: cwd, NO_COLOR: '1',
    }
    const { stdout } = await execute(...cliCommand(entry, ['--help'], { cwd, env, timeout: 8000 }))
    const required = ['--print', '--model', '--input-format', '--output-format', 'stream-json',
      '--tools', '--strict-mcp-config', '--setting-sources', '--no-session-persistence']
    return required.every(flag => stdout.includes(flag)) ? { models: buddyModels(stdout) } : null
  } finally {
    await removeToolTemp(cwd)
  }
}

// 同一版本只缓存成功的检查和候选名，不缓存命令原文。并发请求共享一次探测。
const bundleChecks = new Map()
async function checkBundle({ app, entry, module }) {
  try {
    const files = await Promise.all([app.path, entry, module].map(path => stat(path)))
    if (!(isWin ? files[0].isFile() : files[0].isDirectory()) || !files.slice(1).every(file => file.isFile())) return null
    const stamp = files.map(file => file.size + '-' + file.mtimeMs).join('|')
    const last = bundleChecks.get(entry)
    if (last?.stamp === stamp) return last.result
    const result = probeBundle(entry).catch(() => null)
    bundleChecks.set(entry, { stamp, result })
    const info = await result
    if (!info && bundleChecks.get(entry)?.result === result) bundleChecks.delete(entry)
    return info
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
  if (packages[id]?.managed) paths.push(packages[id].managed)
  for (const path of paths) {
    try {
      const file = await stat(path, { bigint: true })
      if (!file.isFile()) continue
      if (!isWin) await access(path, constants.X_OK)
      // Windows 路径可能是短文件名、目录联接或不同大小写。按文件身份排除同名桌面程序。
      if (isWin && runtime.desktopApps?.length) {
        const apps = await Promise.all(runtime.desktopApps.map(app => stat(app.path, { bigint: true }).catch(() => null)))
        if (apps.some(app => app && file.dev === app.dev && file.ino === app.ino)) continue
      }
      return path
    } catch {}
  }
  if (runtime.modelDiscovery === 'buddy') {
    for (const bundle of workBuddyBundles) {
      if (await checkBundle(bundle)) return bundle.entry
    }
  }
  if (isWin && id === 'codex') {
    packagedCodex = await findPackagedCodex()
    return packagedCodex
  }
  return null
}

async function desktopNames(runtime) {
  const names = await Promise.all((runtime.desktopApps || []).map(async ({ name, path }) => {
    try {
      const item = await stat(path)
      if (isWin ? item.isFile() : item.isDirectory()) return name
    } catch {}
  }))
  return [...new Set(names.filter(Boolean))]
}

export async function catalog() {
  const local = await Promise.all(
    Object.entries(tools).map(async ([id, s]) => {
      const [exe, apps] = await Promise.all([executable(id), desktopNames(s)])
      const bundle = workBuddyBundleFor(exe)
      const pkg = packages[id]
      const managed = !!exe && exe === pkg?.managed
      const install = !exe || (id === 'buddy' && bundle)
      const bundled = bundle?.app.name || (id === 'codex' && exe &&
        (exe === packagedCodex || s.extraPaths.includes(exe)) ? (exe.includes('ChatGPT.app/') ? 'ChatGPT' : 'Codex') : undefined)
      return {
        id, name: s.name, models: s.models,
        installed: s.transport === 'desktop-bridge' ? !!apps.length : !!exe,
        availability: exe ? 'cli' : apps.length ? 'desktop-only' : 'missing',
        desktopNames: apps, commands: s.bins, cliName: s.cliName, bundledIn: bundle?.app.name,
        component: managed ? 'managed' : bundled ? 'bundle' : exe ? 'system' : undefined,
        componentApp: bundled,
        downloadSize: install ? pkg?.release?.size : undefined,
        packageVersion: managed || install ? pkg?.release?.version : undefined,
        loginSupported: !!(exe && pkg && !bundle && id !== 'opencode-free'),
        // 已打开的旧后台可能仍在提供新界面。只有支持独立登录目录的版本声明此能力。
        loginQrFolders: id === 'doubao' ? true : undefined,
        authHint: s.authHint, transport: s.transport, imageTransport: s.imageTransport,
      }
    }),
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

// 列举模型和试备课共用同一判断。只返回固定文案，不把账号信息传到页面。
export function doubaoIssue(text) {
  // 组件会在正常结束的回复中夹带订阅链接和账号信息。只提取它明确给出的恢复时间。
  if (/额度已(?:用完|耗尽|用尽)/.test(text)) {
    const time = /预计\s*(0?[1-9]|1[0-2])\s*月\s*(0?[1-9]|[12]\d|3[01])\s*日\s*([01]?\d|2[0-3])[:：]([0-5]\d)\s*恢复/.exec(text.replaceAll('*', ''))
    const scope = /近\s*7\s*天免费额度已/.test(text) ? '近 7 天免费额度' : '可用额度'
    const when = time ? '，预计 ' + time[1] + ' 月 ' + time[2] + ' 日 ' + time[3] + ':' + time[4] + ' 恢复' : ''
    return { status: 'quota_exhausted', message: '豆包工作' + scope + '已用完' + when + '。请等额度恢复后再试，或选择其他助手。' }
  }
  if (/服务配置不一致/.test(text))
    return { status: 'component_conflict', message: '豆包组件与正在运行的服务配置不一致。请等其他任务完成后重新查找。' }
  if (/auth_unavailable|无法访问.{0,22}安全存储/i.test(text))
    return { status: 'storage_error', message: '豆包工作无法访问本机安全存储。请检查系统钥匙串或凭据管理器，再重新查找。' }
  if (/network[ _-]?(?:error|unreachable)|fetch failed|econn|etimedout|enotfound|网络|连接失败|超时/i.test(text))
    return { status: 'network_error', message: '无法连接豆包工作，请检查网络后重新查找。' }
  if (/login[_ -]required|not[_ -]logged|unauthorized|未登录|需要登录|请先登录|登录已(?:过期|失效)|token[_ -]expired|doubao login/i.test(text) ||
      /"(?:logged_?in|authenticated)"\s*:\s*false/i.test(text))
    return { status: 'login_required', message: '豆包工作备课组件还未登录，请返回助手列表扫码授权。', loggedIn: false }
}

// 桌面端和备课组件的登录状态不互相推断。状态核验不会启动扫码。
export async function listDoubaoModels(read, checkImages) {
  let imageTransport
  if (checkImages) {
    try {
      imageTransport = await checkImages()
      if (!imageTransport) return {
        status: 'no_image', loggedIn: null, models: [],
        message: '当前豆包组件无法直接接收书页。可以用客户端讲本页，或换一个助手自动准备整本。',
      }
    } catch (e) {
      const problem = doubaoIssue(e.message) || {
        status: 'image_check_failed', message: '暂时无法检查豆包能否直接接收书页。请稍后重新查找。',
      }
      return { loggedIn: null, models: [], ...problem }
    }
  }
  let loggedIn = null
  const issue = text => {
    const result = (status, message) => ({ status, message, loggedIn, models: [] })
    const auth = doubaoIssue(text)
    if (auth) return { loggedIn, models: [], ...auth }
    if (/timeout|超时/i.test(text)) return result('timeout', '读取豆包模型超时，请稍后重新查找。')
    if (/unknown (option|flag|command)|无法识别参数|不支持此命令/i.test(text))
      return result('unsupported', '当前豆包组件不支持查询模型，请更新后重试。')
    return result('error', '暂时无法读取豆包工作模型，请重新查找。')
  }
  try {
    const state = await read('auth', 'status', '--verify')
    const problem = doubaoIssue(state)
    if (problem) return { loggedIn, models: [], ...problem }
    if (/已登录|logged in|(?:logged_?in|authenticated)"?\s*[:=]\s*true/i.test(state)) loggedIn = true
  } catch (e) {
    const failure = issue(e.message)
    if (['login_required', 'network_error', 'storage_error', 'component_conflict', 'quota_exhausted', 'timeout'].includes(failure.status)) return failure
    // 兼容只有 model list 的旧版组件。
  }
  let raw, result
  try {
    raw = await read('model', 'list', '--json')
    result = JSON.parse(raw)
  } catch (e) { return issue(raw || e.message) }
  const body = result?.result ?? result?.data ?? result
  if (result?.error || result?.is_error || result?.success === false || body?.error) return issue(raw)
  const list = body?.models ?? body
  if (!Array.isArray(list)) return issue(raw)
  const models = new Set(), modelLabels = {}
  for (const item of list) {
    const id = typeof item === 'string' ? item : item?.model_id || item?.modelId || item?.id || item?.name
    if (typeof id !== 'string' || !modelPattern.test(id) || automaticModel(id)) continue
    const name = item.display_name || item.displayName || item.model_name || item.modelName || item.name
    // 豆包的 Auto 选项也有数字 ID，不能把它当成一个固定型号。
    if (automaticModel(name)) continue
    models.add(id)
    if (typeof name === 'string' && name !== id && /^[\p{L}\p{N} ._+()·\/-]{1,80}$/u.test(name))
      modelLabels[id] = name.trim()
    if (models.size === 150) break
  }
  return { models: [...models], modelLabels, loggedIn: models.size ? true : loggedIn,
    imageTransport: typeof imageTransport === 'string' ? imageTransport : undefined,
    status: models.size ? 'ready' : 'unknown',
    message: !models.size ? '豆包工作没有返回可用模型。' : imageTransport === 'attachments' ?
      '豆包会在独立临时目录中读取本次图片，结束后清理。请先用样书试备课。' :
      '已读取豆包工作账号可选的模型，识图能力以试备课为准。' }
}

// 不信任页面、上次试讲或书库里保存的价格。每批发送前重新核实，查不到即停。
export async function requireFreeModel(model, signal) {
  if (!freeModelId(model)) throw new ServiceError('免费备课仅支持列表中的免费模型。', 'account')
  let data
  try {
    data = await readFreeCatalog(signal)
  } catch {
    signal.throwIfAborted()
    throw new ServiceError('免费备课暂时无法核实模型价格，已停止发送。请检查网络后重试。', 'tool')
  }
  if (!freeVisionModels(data).models.includes(model))
    throw new ServiceError('免费备课所选的模型已不在免费识图列表中。请重新查找并选择其他模型。', 'account')
}

async function freeCandidates(exe) {
  const fail = (status, message) => ({ status, message, models: [], detected: false })
  let data, output
  try {
    data = await readFreeCatalog()
  } catch {
    return fail('network_error', '暂时无法核实免费模型。请检查网络后点「重新查找」。')
  }
  // 下载前也可以选模型。下载后只显示当前组件确实列出的型号。
  if (exe) {
    const cwd = await mkdtemp(join(tmpdir(), 'studio-free-'))
    try {
      const result = await execute(...cliCommand(exe, ['models', '--standalone'], {
        cwd, timeout: 30000, env: freeEnvironment(safeEnv, cwd),
      }))
      output = result.stdout
    } catch {
      return fail('unavailable', '无法读取免费备课组件的模型。请稍后重新查找。')
    } finally {
      await removeToolTemp(cwd)
    }
  }
  const list = freeVisionModels(data, output)
  if (!list.models.length) return fail('no_free_models', '暂时没有支持看图的免费模型。请稍后重新查找，或选择其他助手。')
  return { ...list, detected: true, status: 'ready', imageTransport: 'inline', transport: 'acp',
    message: '仅显示当前免费、支持看图的 OpenCode 模型。可用性以试备课为准。' }
}

export async function candidates(id, checkDoubaoImages) {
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
  if (id === 'opencode-free') return freeCandidates(exe)
  if (!exe) throw new ServiceError('未找到可调用的 ' + runtime.name + '，请安装命令行工具并重新检测。', 'tool')
  const bundle = workBuddyBundleFor(exe)
  const cwd = await mkdtemp(join(tmpdir(), 'reading-models-'))
  const outputOf = (e) => [e?.stdout, e?.stderr, e?.message].filter(Boolean).join('\n').trim()
  const classify = (e) => {
    const text = outputOf(e)
    if (e.cause?.killed || e.name === 'TimeoutError')
      return { status: 'timeout', message: '等待 ' + tools[id].name + ' 响应超时，请稍后重新查找。' }
    if (
      /authentication required|please use \/login|not (?:logged|signed|authenticated)|login[ _-]required|doubao login|sign in|oauth|unauthorized|401|登录|credential/i.test(
        text,
      )
    ) {
      if (runtime.modelDiscovery === 'buddy') {
        return {
          status: 'login_required',
          message:
            bundle ? 'WorkBuddy 内置组件尚未授权。可改用独立的 CodeBuddy CLI，需另行登录。' :
              'CodeBuddy CLI 尚未登录。请返回助手列表微信授权，或在终端运行 codebuddy /login。',
        }
      }
      return { status: 'login_required', message: (runtime.authCommand ?
        '请在助手列表登录，或在终端运行 ' + runtime.authCommand + '。' : '请先登录 ' + tools[id].name + '，再重新检测。') }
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
        // 豆包首次查询还要启动本地服务，Windows 实测会超过 15 秒。
        timeout: id === 'doubao' && args[0] === 'model' ? 45000 :
          id === 'agy' && args[0] === 'models' ? 25000 : 10000,
        maxBuffer: 8 * 1024 * 1024,
      }))
      return r.stdout
    } catch (e) {
      const err = new ServiceError(id === 'doubao' && e.killed ? 'timeout' : outputOf(e) || '命令执行失败')
      err.cause = e
      throw err
    }
  }

  let models = [],
    loggedIn = null,
    diagnostic = null
  try {
    if (['codex', 'agy'].includes(runtime.modelDiscovery)) {
      try {
        await read('login', id === 'agy' ? '--status' : 'status')
        loggedIn = true
      } catch (e) {
        const issue = classify(e)
        // 旧版 agy 可能没有登录查询，保留读取模型和试讲的机会。
        if (id !== 'agy' || issue.status !== 'unsupported') diagnostic = issue
        loggedIn = diagnostic?.status === 'login_required' ? false : null
      }
    }
    if (runtime.modelDiscovery === 'codex') {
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
      models = bundle ? (await checkBundle(bundle))?.models || [] : buddyModels(await read('--help'))
    } else if (runtime.modelDiscovery === 'agy' && loggedIn !== false) {
      models = (await read('models'))
        .split('\n')
        .map((l) => l.split(/\s+/)[0])
        .filter((x) => /^(gemini|claude|gpt)-/.test(x))
        .map((s) => s.replace(/-(low|medium|high|xhigh)$/, ''))
    } else if (runtime.modelDiscovery === 'doubao') {
      const info = await listDoubaoModels(read, checkDoubaoImages && (() => checkDoubaoImages(exe, cwd)))
      return { ...info, detected: !!info.models.length, transport: runtime.transport, imageTransport: info.imageTransport || runtime.imageTransport }
    } else if (runtime.modelDiscovery === 'qoder') {
      const raw = await read('--list-models')
      try {
        const r = JSON.parse(raw)
        if (r.error || r.success === false) diagnostic = classify({ message: raw })
        models = (r.result?.models || r.models || r.result || r).map(
          (x) => x.model_id || x.modelId || x.id || x.name || x,
        )
      } catch {
        models = raw
          .split('\n')
          .map((l) => l.trim().split(/\s+/)[0])
          .filter((x) => /^(?:qoder-|qwen|kimi|glm|claude|gemini|gpt-|minimax|deepseek)/i.test(x))
      }
    } else if (runtime.modelDiscovery === 'opencode') {
      models = openCodeIds(await read('models'))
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
    await removeToolTemp(cwd)
  }

  models = [
    ...new Set(
      models.filter((s) => typeof s === 'string' && modelPattern.test(s) && !/^(auto|default|router|fallback)$/i.test(s)),
    ),
  ]
  const detected = !!models.length
  // --help 里的型号只用于首次选择，不能据此判断账号权限或删掉用户验证过的型号。
  const suggested = runtime.modelDiscovery === 'buddy' || runtime.modelDiscovery === 'claude'
  const status = diagnostic?.status || (suggested && detected ? 'suggested' : detected ? 'ready' : 'unknown')
  const fallbackHasModels = tools[id].models.length > 0
  const message =
    diagnostic?.message ||
    (bundle && '使用 ' + bundle.app.name + ' 内置的 CodeBuddy CLI。下列型号来自组件说明，权限需通过试备课确认。') ||
    (runtime.modelDiscovery === 'buddy' && '下列型号来自独立 CodeBuddy CLI 的说明，非账号授权列表。请在助手列表微信登录后试备课。') ||
    (runtime.modelDiscovery === 'claude' && detected
      ? '已检测到 Claude Code CLI，以下为常用视觉候选模型。' + (tools[id].authHint ? ' ' + tools[id].authHint : '')
      : detected
        ? '已读取本机工具提供的候选模型。' + (tools[id].authHint ? ' ' + tools[id].authHint : '')
        : fallbackHasModels
          ? '以下为常用候选模型，也可以选择「输入其他模型 ID」。' + (tools[id].authHint ? ' ' + tools[id].authHint : '')
          : '请按该工具显示的名称填写模型 ID。')

  return {
    models: detected ? models.slice(0, 150) : tools[id].models,
    detected: detected && !suggested,
    loggedIn,
    status,
    message,
    transport: runtime.transport,
    imageTransport: runtime.imageTransport,
  }
}
