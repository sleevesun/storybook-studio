import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, readFile, statfs, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, delimiter } from 'node:path'
import { createInterface } from 'node:readline'
import { ServiceError } from '../catalog.mjs'

const assets = JSON.parse(readFileSync(new URL('uv.json', import.meta.url)))
const pack = JSON.parse(readFileSync(new URL('qwen.json', import.meta.url)))
const dir = import.meta.dirname
const win = process.platform === 'win32'
const macMLX = process.platform === 'darwin' && process.arch === 'arm64'
const compiler = win ? 'uv.exe' : 'uv'
const supported = (id) => id === 'edge' || (id === 'qwen' && macMLX)
const packs = {
  edge: ['edge-tts==7.4.2'],
  qwen: ['mlx-audio==0.6.13', 'mlx==0.33.0', 'lameenc==1.8.1', 'transformers==5.27.1'],
}

function environment(root) {
  const vars = [
    'PATH',
    'HOME',
    'USER',
    'LANG',
    'TMPDIR',
    'TEMP',
    'TMP',
    'SystemRoot',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'http_proxy',
    'https_proxy',
    'no_proxy',
    'SSL_CERT_FILE',
  ]
  return {
    ...Object.fromEntries(vars.filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
    UV_NO_CONFIG: '1',
    UV_NO_PROGRESS: '1',
    UV_HTTP_TIMEOUT: '180',
    UV_HTTP_RETRIES: '4',
    UV_CACHE_DIR: join(root, 'cache'),
    UV_PYTHON_INSTALL_DIR: join(root, 'python'),
    UV_PYTHON_BIN_DIR: join(root, 'bin'),
    UV_PYTHON_INSTALL_REGISTRY: '0',
    HF_HOME: join(root, 'hf'),
    HF_HUB_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1',
    HF_HUB_DISABLE_TELEMETRY: '1',
    TOKENIZERS_PARALLELISM: 'false',
    XDG_CACHE_HOME: join(root, 'other'),
  }
}

function command(exe, args, env, signal, line) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      env,
      signal,
      windowsHide: true,
      stdio: ['ignore', line ? 'pipe' : 'ignore', 'ignore'],
    })
    if (line) createInterface({ input: child.stdout }).on('line', line)
    child.once('error', reject)
    child.once('close', (code) => (code === 0 ? resolve() : reject(Error('setup'))))
  })
}

// Bootstrap only on explicit install. The archive is pinned and checked before extraction.
async function findUV(root, env, signal) {
  const bundled = join(root, 'uv-0.11.5.data', 'scripts', compiler)
  const paths = [
    join(homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...(env.PATH || '').split(delimiter).filter(Boolean),
  ]
  const found = [bundled, ...paths.map((p) => join(p, compiler))].find((p) =>
    statSync(p, { throwIfNoEntry: false })?.isFile(),
  )
  if (found) return found
  const origin = assets[process.platform + '-' + process.arch]
  if (!origin) throw new ServiceError('这台电脑需要先安装 uv，或选择设备语音。')
  const archive = join(root, 'uv-0.11.5.zip')
  const tool = (name) =>
    win ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', name + '.exe') : '/usr/bin/' + name
  await command(
    tool('curl'),
    ['-q', '--fail', '--silent', '--retry', '3', '--max-time', '600', '--output', archive, origin.url],
    env,
    signal,
  )
  if (
    createHash('sha256')
      .update(await readFile(archive))
      .digest('hex') !== origin.sha256
  ) {
    throw new ServiceError('安装工具校验失败，请重新下载。')
  }
  await command(tool('tar'), ['-xf', archive, '-C', root, 'uv-0.11.5.data/scripts/' + compiler], env, signal)
  return bundled
}

export function createVoiceRuntime(configDir) {
  const root = join(configDir, 'voices', 'v1')
  const model = join(root, 'Qwen3-TTS-12Hz-0.6B-CustomVoice-4bit')
  const env = environment(root)
  const python = (id) => join(root, id, ...(win ? ['Scripts', 'python.exe'] : ['bin', 'python']))
  const ready = (id) =>
    supported(id) &&
    existsSync(join(root, id, '.ready')) &&
    existsSync(python(id)) &&
    (id !== 'qwen' ||
      Object.entries(pack.files).every(
        ([file, [size]]) => statSync(join(model, file), { throwIfNoEntry: false })?.size === size,
      ))
  let active = null,
    job = null,
    worker = null,
    idle = null,
    queue = Promise.resolve(),
    closed = false
  const progress = {}
  function status() {
    return Object.fromEntries(
      ['qwen', 'edge'].map((id) => [
        id,
        {
          supported: supported(id),
          installed: ready(id),
          running: active?.id === id,
          ...progress[id],
        },
      ]),
    )
  }
  async function install(id, signal) {
    progress[id] = { message: '正在准备语音组件…' }
    await mkdir(root, { recursive: true, mode: 0o700 })
    const space = await statfs(root)
    if (space.bavail * space.bsize < (id === 'qwen' ? 4.5e9 : 3e8)) {
      throw new ServiceError(
        id === 'qwen' ? '请先留出 4.5 GB 空间用于下载和校验。' : '请先留出 300 MB 空间。',
      )
    }
    const uv = await findUV(root, env, signal)
    if (!existsSync(python(id))) {
      await command(uv, ['venv', '--no-project', '--python', '3.12', join(root, id)], env, signal)
    }
    progress[id] = { message: '正在安装朗读组件，首次使用需要几分钟…' }
    await command(
      uv,
      ['pip', 'install', '--python', python(id), '--only-binary', ':all:', ...packs[id]],
      env,
      signal,
    )
    await command(
      python(id),
      ['-I', '-B', join(dir, 'worker.py'), id === 'qwen' ? 'check-mlx' : 'check', model],
      env,
      signal,
    )
    if (id === 'qwen') {
      progress[id] = { message: '正在连接语音包下载服务…' }
      await command(python(id), ['-I', '-B', '-u', join(dir, 'download.py'), model], env, signal, (line) => {
        try {
          const { downloaded, total } = JSON.parse(line)
          progress[id] = {
            downloaded,
            total,
            message: downloaded === total ? '正在校验语音包…' : '正在下载离线语音包',
          }
        } catch {}
      })
    }
    signal.throwIfAborted()
    await writeFile(join(root, id, '.ready'), packs[id].join('\n'))
    progress[id] = { message: '已准备好，可以试听了。' }
  }
  function setup(id, cancel = false) {
    if (!supported(id)) throw new ServiceError('这台电脑暂不支持该语音包，可以选用在线或设备语音。')
    if (cancel) {
      if (active?.id === id) active.controller.abort()
    } else if (active && active.id !== id) {
      throw new ServiceError('正在准备另一种语音，请等它完成后再试。')
    } else if (!active && !ready(id)) {
      const controller = new AbortController()
      active = { id, controller }
      job = install(id, controller.signal)
        .catch((e) => {
          if (controller.signal.aborted) progress[id] = { message: '下载已暂停，再次下载可继续。' }
          else
            progress[id] = {
              error:
                e instanceof ServiceError
                  ? e.message
                  : e?.code === 'ENOSPC'
                    ? '磁盘空间不足，请清理后继续。'
                    : '语音组件未安装完成，请检查网络和磁盘空间后继续下载。',
            }
        })
        .finally(() => {
          active = null
        })
    }
    return status()
  }

  function stop() {
    clearTimeout(idle)
    worker?.child.kill()
    worker = null
  }
  function run(id, item, signal) {
    signal.throwIfAborted()
    if (closed || !ready(id)) throw new ServiceError('请先在电脑端的语音设置中下载朗读组件。')
    clearTimeout(idle)
    if (worker?.id !== id) {
      stop()
      const child = spawn(python(id), ['-I', '-B', '-u', join(dir, 'worker.py'), id, model], {
        cwd: root,
        env,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      })
      const session = { id, child, lines: createInterface({ input: child.stdout }) }
      worker = session
      const failed = () => {
        if (worker === session) worker = null
        session.fail?.()
      }
      child.once('close', failed)
      child.once('error', failed)
      child.stdin.on('error', failed)
    }
    const session = worker
    return new Promise((resolve, reject) => {
      const finish = (e, audio) => {
        session.fail = null
        session.lines.off('line', receive)
        signal.removeEventListener('abort', cancel)
        if (worker === session) idle = setTimeout(stop, 180_000).unref()
        if (e) reject(e)
        else resolve(audio)
      }
      const cancel = () => {
        stop()
        finish(signal.reason)
      }
      const receive = (line) => {
        if (line.startsWith('!') || line.length < 500) return session.fail?.()
        finish(null, Buffer.from(line, 'base64'))
      }
      session.fail = () =>
        finish(
          new ServiceError(
            id === 'edge'
              ? '微软在线朗读暂时不可用，请检查网络或改用离线语音。'
              : '千问未能合成这一句，请重试或检查离线语音包。',
          ),
        )
      signal.addEventListener('abort', cancel, { once: true })
      session.lines.once('line', receive)
      session.child.stdin.write(JSON.stringify(item) + '\n')
    })
  }
  return {
    status,
    setup,
    wait: () => job,
    speak(id, item, signal) {
      const request = queue.then(() => run(id, item, signal))
      queue = request.catch(() => {})
      return request
    },
    close() {
      closed = true
      active?.controller.abort()
      stop()
    },
  }
}
