// 本机 Agent 适配器注册表（跨 macOS / Windows / Linux）。
// 每个运行时只声明发现方式和传输协议，调用循环由 local-cli.mjs 统一处理。
import { dirname, isAbsolute, join } from 'node:path'
import { homedir, platform } from 'node:os'

const isWin = platform() === 'win32'
const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
const windowsRoots = isWin ? [...new Set([
  join(localAppData, 'Programs'), programFiles, process.env.ProgramW6432, process.env['ProgramFiles(x86)'],
].filter(root => root && isAbsolute(root)))] : []

// 桌面程序只用于识别安装状态，不能当作同名 CLI 启动。
const winApps = (name, ...parts) => windowsRoots.map(root => ({ name, path: join(root, ...parts) }))
const workBuddyApps = isWin ? [
  ...winApps('WorkBuddy', 'WorkBuddy', 'WorkBuddy.exe'),
  ...winApps('WorkBuddy AI', 'WorkBuddyAI', 'WorkBuddyAI.exe'),
] : [{ name: 'WorkBuddy', path: '/Applications/WorkBuddy.app' }]
export const workBuddyBundles = isWin ? workBuddyApps.map(app => {
  const root = join(dirname(app.path), 'resources', 'app.asar.unpacked', 'cli')
  return {
    app, entry: join(root, 'bin', 'codebuddy'), module: join(root, 'dist', 'codebuddy-lite-wb.mjs'),
  }
}) : []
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
    authHint: '使用 Codex CLI 的登录态。可以在终端运行 codex login 检查。',
    authCommand: 'codex login',
    extraPaths: isWin
      ? [join(localAppData, 'Programs', 'Codex', 'resources', 'codex.exe')]
      : ['/Applications/Codex.app/Contents/Resources/codex'],
  }),
  define('claude', 'Claude Code', ['claude'], ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'], {
    transport: 'claude-stream-json',
    modelDiscovery: 'claude',
    imageTransport: 'inline',
    authHint: '使用 Claude Code CLI 的登录态。若尚未登录，可在终端运行 claude 完成授权。',
    authCommand: 'claude',
  }),
  define('gemini', 'Gemini CLI', ['gemini'], ['gemini-3-flash-preview', 'gemini-2.5-pro', 'gemini-2.5-flash'], {
    modelDiscovery: 'gemini',
    imageTransport: 'acp',
    authHint: '使用 Gemini CLI 的登录态。首次使用请在终端完成 Gemini 登录。',
    authCommand: 'gemini',
  }),
  // CodeBuddy CLI 采用 Claude Code 兼容的 stream-json。WorkBuddy 桌面端是独立入口。
  define('buddy', 'CodeBuddy CLI', ['codebuddy', 'cbc'], ['glm-5.4', 'kimi-k3.1-pro', 'minimax-m4'], {
    transport: 'claude-stream-json',
    modelDiscovery: 'buddy',
    imageTransport: 'inline',
    authHint: 'CodeBuddy CLI 使用独立登录态。请在终端运行 codebuddy /login。',
    authCommand: 'codebuddy /login',
    desktopApps: workBuddyApps,
    extraPaths: isWin
      ? workBuddyBundles.flatMap(({ entry }) => [entry + '.cmd', entry + '.exe'])
      : ['/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/bin/codebuddy'],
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
    desktopApps: isWin ? [
      { name: '豆包工作', path: join(localAppData, 'DoubaoWork', 'Application', 'DoubaoWork.exe') },
      ...winApps('豆包工作', 'DoubaoWork', 'Application', 'DoubaoWork.exe'),
      ...winApps('豆包工作', 'DoubaoWork', 'DoubaoWork.exe'),
    ] : [],
  }),
  define('qwen', '通义千问 · Qwen Code', ['qwen'], ['qwen3-vl-plus', 'qwen3-vl-flash', 'qwen3.6-plus'], {
    cliName: 'Qwen Code',
    modelDiscovery: 'qwen',
    desktopApps: winApps('通义千问', 'Qwen', 'Qwen.exe'),
  }),
  define('qoder', 'Qoder CLI', ['qodercli', 'qoder'], [], {
    transport: 'qoder-print',
    modelDiscovery: 'qoder',
    imageTransport: 'file',
    desktopApps: winApps('Qoder', 'Qoder', 'Qoder.exe'),
  }),
  define('kimi', 'Kimi Code', ['kimi'], ['kimi-k2.5'], {
    desktopApps: winApps('Kimi', 'Kimi', 'Kimi.exe'),
  }),
  define('agy', 'Antigravity', ['agy'], [], {
    modelDiscovery: 'agy',
    imageTransport: 'acp',
    authHint: '使用 Antigravity CLI 的登录态。首次使用请在终端完成登录。',
    authCommand: 'agy login',
    desktopApps: winApps('Antigravity', 'Antigravity', 'Antigravity.exe'),
  }),
  define('opencode', 'OpenCode', ['opencode'], [], {
    modelDiscovery: 'opencode',
    desktopApps: winApps('OpenCode', 'OpenCode', 'OpenCode.exe'),
  }),
  define('ollama', 'Ollama · 本机模型', ['ollama'], [], {
    cliName: 'Ollama CLI',
    modelDiscovery: 'ollama',
    imageTransport: 'local',
    desktopApps: winApps('Ollama', 'Ollama', 'ollama app.exe'),
    extraPaths: isWin
      ? windowsRoots.map(root => join(root, 'Ollama', 'ollama.exe'))
      : ['/Applications/Ollama.app/Contents/Resources/ollama'],
  }),
]

export const runtimeById = Object.fromEntries(runtimeDefinitions.map((runtime) => [runtime.id, runtime]))
