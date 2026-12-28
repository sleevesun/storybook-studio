import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const root = fileURLToPath(new URL('../', import.meta.url))
const registry = 'https://huiben.chordsun.com'
const name = 'huibendazi'
const entry = 'cli/huibendazi.mjs'

export async function buildCli(output, { version, engines, studio }) {
  const stage = await mkdtemp(join(tmpdir(), 'huibendazi-'))
  try {
    const manifest = { name, version, private: true, type: 'module', engines, bin: { [name]: entry } }
    await writeFile(join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
    const files = await readFile(join(root, 'desktop/resources.txt'), 'utf8')
    for (const file of [entry, 'desktop/launch.mjs', ...files.trim().split(/\r?\n/)]) {
      if (file === 'package.json' || file === 'desktop/install-update.mjs') continue
      const target = join(stage, file)
      await mkdir(dirname(target), { recursive: true })
      await copyFile(join(root, file), target)
    }

    // 仅打包临时目录中的运行文件，不执行安装脚本，也不向公共仓库发布。
    const args = ['pack', '--offline', '--ignore-scripts', '--silent']
    const windows = process.platform === 'win32'
    await promisify(execFile)(windows ? 'cmd.exe' : 'npm', windows ? ['/d', '/c', 'npm.cmd', ...args] : args,
      { cwd: stage, windowsHide: true })
    const filename = name + '-' + version + '.tgz'
    const bytes = await readFile(join(stage, filename))
    const directory = join(output, 'releases', 'cli')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, filename), bytes)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    await writeFile(join(directory, filename + '.sha256'), sha256 + '  ' + filename + '\n')

    // npm 只需一个只读的包索引。压缩包与索引同源，客户端下载后按完整性字段校验。
    const dist = {
      tarball: registry + '/releases/cli/' + filename,
      integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
    }
    const index = { name, studio, 'dist-tags': { latest: version }, versions: { [version]: { ...manifest, dist } } }
    await writeFile(join(output, name), JSON.stringify(index) + '\n')
    return { registry, command: name, cliChecksum: dist.tarball + '.sha256' }
  } finally {
    await rm(stage, { recursive: true, force: true, maxRetries: 3 })
  }
}
