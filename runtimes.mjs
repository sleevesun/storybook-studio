// 本机 Agent 适配器注册表（跨 macOS / Windows / Linux）。
// 每个运行时只声明发现方式和传输协议，调用循环由 local-cli.mjs 统一处理。
import { join } from 'node:path'
import { homedir, platform } from 'node:os'

const isWin = platform() === 'win32'
const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
const programFiles = process.env.ProgramFiles || 'C:\\Program Files'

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
    extraPaths: isWin
      ? [
          join(localAppData, 'Programs', 'WorkBuddy', 'resources', 'app.asar.unpacked', 'cli', 'bin', 'codebuddy.cmd'),
          join(localAppData, 'Programs', 'WorkBuddy', 'resources', 'app.asar.unpacked', 'cli', 'bin', 'codebuddy.exe'),
        ]
      : ['/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/bin/codebuddy'],
  }),
  define('workbuddy-desktop', 'WorkBuddy 桌面端', [], [], {
    transport: 'desktop-bridge',
    modelDiscovery: 'desktop',
    imageTransport: 'none',
    desktopApp: isWin
      ? join(localAppData, 'Programs', 'WorkBuddy', 'WorkBuddy.exe')
      : '/Applications/WorkBuddy.app',
    authHint: '绘本搭子无法直接使用桌面端登录。请单独登录 CodeBuddy CLI。',
  }),
  define('doubao', '豆包工作 · Doubao CLI', ['doubao'], [], { modelDiscovery: 'doubao' }),
  define('qwen', '通义千问 · Qwen Code', ['qwen'], ['qwen3-vl-plus', 'qwen3-vl-flash', 'qwen3.6-plus'], {
    modelDiscovery: 'qwen',
  }),
  define('qoder', 'Qoder CLI', ['qoder', 'qodercli'], [], {
    transport: 'qoder-print',
    modelDiscovery: 'qoder',
    imageTransport: 'file',
  }),
  define('kimi', 'Kimi Code', ['kimi'], ['kimi-k2.5'], { modelDiscovery: 'fallback' }),
  define('agy', 'Antigravity', ['agy'], [], {
    modelDiscovery: 'agy',
    imageTransport: 'acp',
    authHint: '使用 Antigravity CLI 的登录态。首次使用请在终端完成登录。',
    authCommand: 'agy login',
  }),
  define('opencode', 'OpenCode', ['opencode'], [], { modelDiscovery: 'opencode' }),
  define('ollama', 'Ollama · 本机模型', ['ollama'], [], {
    modelDiscovery: 'ollama',
    imageTransport: 'local',
    extraPaths: isWin
      ? [join(localAppData, 'Programs', 'Ollama', 'ollama.exe'), join(programFiles, 'Ollama', 'ollama.exe')]
      : ['/Applications/Ollama.app/Contents/Resources/ollama'],
  }),
]

export const runtimeById = Object.fromEntries(runtimeDefinitions.map((runtime) => [runtime.id, runtime]))
