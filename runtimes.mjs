// 本机 Agent 适配器注册表（跨 macOS / Windows / Linux）。
// 每个运行时只声明发现方式和传输协议，调用循环由 local-cli.mjs 统一处理。
import { isAbsolute, join, posix, win32 } from 'node:path'
import { homedir, platform } from 'node:os'
import { packages } from './assistant-packages.mjs'

const isWin = platform() === 'win32'
const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
const windowsRoots = isWin ? [...new Set([
  join(localAppData, 'Programs'), programFiles, process.env.ProgramW6432, process.env['ProgramFiles(x86)'],
].filter(root => root && isAbsolute(root)))] : []

// 桌面程序只用于识别安装状态，不能当作同名 CLI 启动。
const winApps = (name, ...parts) => windowsRoots.map(root => ({ name, path: join(root, ...parts) }))
// Mac 同时支持为所有用户安装和只安装在个人的应用程序目录。
export function macApps(home, name, ...bundles) {
  return ['/Applications', posix.join(home, 'Applications')].flatMap(root =>
    bundles.map(bundle => ({ name, path: posix.join(root, bundle + '.app') })))
}
const mac = (name, ...bundles) => platform() === 'darwin' ? macApps(homedir(), name, ...bundles) : []
const macTools = (name, tool) => mac(name, name).map(app => join(app.path, 'Contents', 'Resources', tool))
const workBuddyApps = isWin ? [
  ...winApps('WorkBuddy', 'WorkBuddy', 'WorkBuddy.exe'),
  ...winApps('WorkBuddy AI', 'WorkBuddyAI', 'WorkBuddyAI.exe'),
] : [...mac('WorkBuddy', 'WorkBuddy'), ...mac('WorkBuddy AI', 'WorkBuddy AI', 'WorkBuddyAI')]
export function buddyBundle(app, os) {
  const path = os === 'win32' ? win32 : posix
  const resources = os === 'win32' ? path.join(path.dirname(app.path), 'resources')
    : path.join(app.path, 'Contents', 'Resources')
  const root = path.join(resources, 'app.asar.unpacked', 'cli')
  return {
    app, entry: path.join(root, 'bin', 'codebuddy'), module: path.join(root, 'dist', 'codebuddy-lite-wb.mjs'),
  }
}
export const workBuddyBundles = workBuddyApps.map(app => buddyBundle(app, platform()))
export const workBuddyBundleFor = exe => workBuddyBundles.find(bundle => bundle.entry === exe)

const define = (id, name, bins, models, options = {}) => ({
  id,
  name,
  bins,
  models,
  transport: 'acp',
  modelDiscovery: 'fallback',
  imageTransport: 'probe',
  authHint: '',
  ...options,
})

export const runtimeDefinitions = [
  define('codex', 'Codex', ['codex'], ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-5.4'], {
    transport: 'codex-exec',
    modelDiscovery: 'codex',
    imageTransport: 'file',
    authHint: '使用 Codex CLI 的登录状态。可用 codex login status 检查。',
    authCommand: 'codex login',
    desktopApps: isWin ? winApps('Codex', 'Codex', 'Codex.exe') : mac('Codex', 'Codex'),
    extraPaths: isWin
      ? [join(localAppData, 'Programs', 'Codex', 'resources', 'codex.exe')]
      : ['Codex', 'ChatGPT'].flatMap(name => [
          ...macTools(name, 'codex'), ...macTools(name, 'codex-cli/bin/codex'),
        ]),
  }),
  define('claude', 'Claude Code', ['claude'], ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'], {
    transport: 'claude-stream-json',
    modelDiscovery: 'claude',
    imageTransport: 'inline',
    authHint: '使用 Claude Code CLI 的登录态。若尚未登录，可在终端运行 claude 完成授权。',
    authCommand: 'claude',
    desktopApps: isWin ? winApps('Claude', 'Claude', 'Claude.exe') : mac('Claude', 'Claude'),
  }),
  define('gemini', 'Gemini CLI', ['gemini'], ['gemini-3-flash-preview', 'gemini-2.5-pro', 'gemini-2.5-flash'], {
    modelDiscovery: 'gemini',
    imageTransport: 'acp',
    authHint: '使用 Gemini CLI 的登录态。首次使用请在终端完成 Gemini 登录。',
    authCommand: 'gemini',
  }),
  // 明确选择 WorkBuddy 时只使用通过检查的内置入口。旧 buddy 配置继续沿用原查找顺序。
  define('workbuddy', 'WorkBuddy', [], [], {
    transport: 'claude-stream-json',
    modelDiscovery: 'buddy',
    imageTransport: 'inline',
    desktopApps: workBuddyApps,
    authHint: '使用 WorkBuddy 随附的 CodeBuddy 组件，账号授权以试备课结果为准。',
  }),
  define('buddy', 'CodeBuddy CLI', ['codebuddy', 'cbc'], ['glm-5.4', 'kimi-k3.1-pro', 'minimax-m4'], {
    transport: 'claude-stream-json',
    modelDiscovery: 'buddy',
    imageTransport: 'inline',
    authHint: 'CodeBuddy CLI 使用独立登录态。请在终端运行 codebuddy /login。',
    authCommand: 'codebuddy /login',
    desktopApps: workBuddyApps,
    extraPaths: isWin
      ? workBuddyBundles.flatMap(({ entry }) => [entry + '.cmd', entry + '.exe'])
      : [],
  }),
  define('workbuddy-desktop', 'WorkBuddy 桌面端', [], [], {
    transport: 'desktop-bridge',
    modelDiscovery: 'desktop',
    imageTransport: 'none',
    desktopApps: workBuddyApps,
    authHint: '绘本搭子无法直接使用桌面端登录。请单独登录 CodeBuddy CLI。',
  }),
  define('doubao', '豆包工作 · Doubao CLI', ['doubao'], [], {
    cliName: 'Doubao CLI',
    modelDiscovery: 'doubao',
    authCommand: 'doubao login',
    extraPaths: [packages.doubao.native],
    desktopApps: isWin ? [
      { name: '豆包工作', path: join(localAppData, 'DoubaoWork', 'Application', 'DoubaoWork.exe') },
      ...winApps('豆包工作', 'DoubaoWork', 'Application', 'DoubaoWork.exe'),
      ...winApps('豆包工作', 'DoubaoWork', 'DoubaoWork.exe'),
    ] : mac('豆包工作', 'DoubaoWork', 'Doubao Work', '豆包工作'),
  }),
  define('qwen', '通义千问 · Qwen Code', ['qwen'], ['qwen3-vl-plus', 'qwen3-vl-flash', 'qwen3.6-plus'], {
    cliName: 'Qwen Code',
    modelDiscovery: 'qwen',
    desktopApps: isWin ? winApps('通义千问', 'Qwen', 'Qwen.exe') : mac('通义千问', 'Qwen', '千问', '通义千问'),
  }),
  define('qoder', 'Qoder CLI', ['qodercli', 'qoder'], [], {
    transport: 'qoder-print',
    modelDiscovery: 'qoder',
    imageTransport: 'file',
    desktopApps: isWin ? winApps('Qoder', 'Qoder', 'Qoder.exe') : mac('Qoder', 'Qoder'),
  }),
  define('kimi', 'Kimi Code', ['kimi'], ['kimi-k2.5'], {
    desktopApps: isWin ? winApps('Kimi', 'Kimi', 'Kimi.exe') : mac('Kimi', 'Kimi'),
  }),
  define('agy', 'Antigravity', ['agy'], [], {
    modelDiscovery: 'agy',
    imageTransport: 'acp',
    authHint: '使用 Antigravity CLI 的登录状态。可用 agy login --status 检查。',
    authCommand: 'agy login',
    desktopApps: isWin ? winApps('Antigravity', 'Antigravity', 'Antigravity.exe') : mac('Antigravity', 'Antigravity', 'Antigravity IDE'),
  }),
  // 免费入口只使用应用校验过的组件，不复用个人 OpenCode 的账号和插件。
  define('opencode-free', '免费备课', [], [], {
    modelDiscovery: 'opencode-free',
    imageTransport: 'inline',
  }),
  define('opencode', 'OpenCode', ['opencode'], [], {
    modelDiscovery: 'opencode',
    desktopApps: isWin ? winApps('OpenCode', 'OpenCode', 'OpenCode.exe') : mac('OpenCode', 'OpenCode'),
  }),
  define('ollama', 'Ollama · 本机模型', ['ollama'], [], {
    cliName: 'Ollama CLI',
    modelDiscovery: 'ollama',
    imageTransport: 'local',
    desktopApps: isWin ? winApps('Ollama', 'Ollama', 'ollama app.exe') : mac('Ollama', 'Ollama'),
    extraPaths: isWin
      ? windowsRoots.map(root => join(root, 'Ollama', 'ollama.exe'))
      : macTools('Ollama', 'ollama'),
  }),
]

export const runtimeById = Object.fromEntries(runtimeDefinitions.map((runtime) => [runtime.id, runtime]))
