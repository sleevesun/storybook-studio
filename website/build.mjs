import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, copyFile, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildCli } from './cli.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(here, '..')
const { version, engines, releaseNotes } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('请使用正式版版本号。')
const tag = 'v' + version
const source = resolve(process.argv[2] || join(root, 'dist', tag))
const release = 'https://github.com/sleevesun/storybook-studio/releases'
const sums = await readFile(join(source, 'SHA256SUMS.txt'), 'utf8')

// 只发布固定清单内的文件，绝不把整个 dist、书库或调试资料复制进网站。
const packages = {
  apple: 'macOS-arm64',
  intel: 'macOS-x64',
  win: 'Windows-x64',
  arm: 'Windows-arm64',
}
const values = { tag, notes: release + '/tag/' + tag }
const verified = []
const assets = {}
const dist = join(root, 'dist')
await mkdir(dist, { recursive: true })
const output = await mkdtemp(join(dist, 'website-' + tag + '-'))
const destination = join(output, 'releases', tag)
await mkdir(destination, { recursive: true })
for (const [key, platform] of Object.entries(packages)) {
  const name = 'Storybook-Studio-' + tag + '-' + platform + '.zip'
  const bytes = await readFile(join(source, name))
  const checksum = createHash('sha256').update(bytes).digest('hex') + '  ' + name
  if (!sums.split(/\r?\n/).includes(checksum)) throw Error('校验未通过，停止构建：' + name)
  await writeFile(join(destination, name), bytes)
  verified.push(checksum)
  assets[platform] = { bytes: bytes.length, sha256: checksum.slice(0, 64) }
  values[key] = 'releases/' + tag + '/' + name
  values[key + 'GitHub'] = release + '/download/' + tag + '/' + name
  values[key + 'Size'] = (bytes.length / 1e6).toFixed(1) + ' MB'
}
await writeFile(join(destination, 'SHA256SUMS.txt'), verified.join('\n') + '\n')
Object.assign(values, await buildCli(output, { version, engines, studio: { version, notes: releaseNotes, assets } }))
await mkdir(join(output, 'assets'))
for (const name of [
  'site.css',
  'site.js',
  'assets/logo.svg',
  'assets/bear3.webp',
  'assets/sock5.webp',
  'assets/bear-desktop.webp',
  'assets/bear-phone.webp',
  'assets/bear-desktop.jpg',
  'assets/bear-phone.jpg',
]) {
  await copyFile(join(here, name), join(output, name))
}
const html = await readFile(join(here, 'index.html'), 'utf8')
const page = html.replace(/{{(\w+)}}/g, (_, key) => {
  if (!Object.hasOwn(values, key)) throw Error('未知下载项：' + key)
  return values[key]
})
await writeFile(join(output, 'index.html'), page)
console.log(output)
