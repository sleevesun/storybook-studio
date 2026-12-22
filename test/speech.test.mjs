import './isolated-shelf.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createShelf } from '../shelf.mjs'
import { createSpeechService } from '../speech/service.mjs'
import { synthesizeSpeech, selectSpeech, validateTTSConfig } from '../tts.mjs'

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'storybook-voices-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const shelf = createShelf({ configDir: dir, shelfDir: join(dir, 'books') })
  await shelf.ensureShelf()
  const calls = []
  const runtime = {
    status: () => ({ qwen: { installed: true }, edge: { installed: false } }),
    close() {},
  }
  const create = () =>
    createSpeechService(
      shelf,
      async (options) => {
        calls.push(options)
        return Buffer.from('sample-' + calls.length)
      },
      true,
      runtime,
    )
  const api = create()
  const request = { local: true, signal: new AbortController().signal, scope: shelf.status().shelfId }
  return { api, create, calls, shelf, request }
}

const line = {
  bookId: 'sock',
  text: 'Can you see the boot?',
  lang: 'en-US',
  unit: 'sock-page-2:line0',
  speed: 1,
}
const key = 'not-a-real-credential'
test('在保存之前试听指定的中英文音色。试听不切换引擎、不写入书库和配置', async (t) => {
  const { api, calls, shelf, request } = await fixture(t)
  const config = { provider: 'mimo', style: 'bedtime', key, voice: 'Mia', voiceZh: '茉莉' }
  for (const lang of ['en-US', 'zh-CN']) {
    const r = await api.speak({ ...line, lang, config }, { ...request, preview: true })
    assert.equal(r.cache, 'preview')
    assert.equal(r.playbackRate, 0.88)
  }
  assert.deepEqual(
    calls.map((c) => c.config.voice),
    ['Mia', '茉莉'],
  )
  assert.match(calls[1].text, /雨靴/)
  assert.equal(api.describe(true).provider, 'system')
  assert.equal((await shelf.readConfig()).tts.provider, 'system')
  const settings = await api.configure(config)
  assert.equal(settings.style, 'bedtime')
  assert.ok(!JSON.stringify(settings).includes(key))
  assert.ok(!(await readFile(join(shelf.configDir, 'config.json'), 'utf8')).includes(key))
  assert.equal(api.describe(false).packs, undefined)
  await assert.rejects(api.speak(line, { ...request, local: false, preview: true }))
  await assert.rejects(api.configure({ provider: 'edge' }), /准备/)
  assert.equal(api.describe(true).provider, 'mimo')
})

test('手填音色按语言试听，保存时检查两栏，不会将空栏替换为另一语言或默认音色', async (t) => {
  const { api, calls, request } = await fixture(t)
  const preview = (lang, config) => api.speak({ lang, config }, { ...request, preview: true })
  const cn = { provider: 'breeze', key, voice: '', voiceZh: 'voc_moon' }
  const en = { provider: 'breeze', key, voice: 'voc_sun', voiceZh: '' }
  await preview('zh-CN', cn)
  await preview('en-US', en)
  assert.deepEqual(calls.map(c => c.config.voice), ['voc_moon', 'voc_sun'])
  await assert.rejects(preview('en-US', cn), /英文音色/)
  await assert.rejects(preview('zh-CN', en), /中文音色/)
  await assert.rejects(api.configure(cn), /英文音色/)
  await assert.rejects(api.configure(en), /中文音色/)
  await assert.rejects(api.configure({ ...en, voiceZh: undefined }), /中文音色/)
  await assert.rejects(preview('en-US', { provider: 'openai', key, voice: '' }), /英文音色/)
  await assert.rejects(api.configure({ provider: 'azure', key, region: 'eastasia', voiceZh: ' ' }), /中文音色/)
  assert.equal(calls.length, 2)
  assert.equal(api.describe(true).provider, 'system')
  const saved = await api.configure({ ...en, voiceZh: cn.voiceZh })
  assert.equal(saved.voice, 'voc_sun')
  assert.equal(saved.voiceZh, 'voc_moon')
})

test('整本生成可续做；重做仅覆盖当前书页的指定一句，失败和取消不会替换旧音频', async (t) => {
  const { api, calls, request, shelf, create } = await fixture(t)
  const { revision } = await api.configure({ provider: 'qwen', style: 'repeat' })
  const other = { ...line, unit: 'sock-page-3:line0' }
  const translated = { ...line, text: '你看到雨靴了吗？', lang: 'zh-CN' }
  const plan = [line, other, translated]
  assert.deepEqual((await api.check('sock', plan, revision)).found, [false, false, false])
  for (const item of plan) await api.speak({ ...item, prepare: true }, request)
  assert.deepEqual((await api.check('sock', plan, revision)).found, [true, true, true])
  assert.deepEqual(
    calls.map((i) => i.config.voice),
    ['Ryan', 'Vivian'],
  )
  assert.equal((await api.speak(line, request)).playbackRate, 0.75)
  await api.speak({ ...line, force: true, prepare: true }, request)
  assert.equal(String((await api.speak(line, request)).audio), 'sample-3')
  assert.equal(String((await api.speak(other, request)).audio), 'sample-1')
  const original = shelf.writeAudioCache
  shelf.writeAudioCache = async () => {
    throw Error('disk full')
  }
  await assert.rejects(api.speak({ ...line, force: true }, request), /disk full/)
  shelf.writeAudioCache = original
  await assert.rejects(api.speak({ ...line, force: true }, { ...request, signal: AbortSignal.abort() }))
  const after = create()
  after.hydrate((await shelf.readConfig()).tts)
  assert.equal(after.describe(true).voiceZh, 'Vivian')
  assert.equal(after.describe(true).style, 'repeat')
  assert.equal(String((await after.speak(line, request)).audio), 'sample-3')
  assert.equal((await after.speak({ ...line, speed: 0.87 }, request)).cache, 'hit')
  await assert.rejects(after.speak({ ...line, force: true }, { ...request, local: false }))
  await api.configure({ provider: 'qwen', style: 'bedtime' })
  await assert.rejects(api.speak({ ...line, revision }, request), /设置已变化/)
  assert.equal((await api.speak(line, request)).cache, 'miss')
})

test('小米和 BreezeBlue 适配各自的鉴权、风格、音色及音频格式，拒绝空包和错误页', async (t) => {
  const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(600)])
  let reply
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, ...options, body: JSON.parse(options.body) })
    return reply
  })
  const input = (id) => ({
    ...line,
    ...selectSpeech(
      validateTTSConfig({
        provider: id,
        ...(id === 'breeze' ? { voice: 'voc_sun', voiceZh: 'voc_moon' } : {}),
        style: 'playful',
        key,
      }),
      line.lang,
      1,
    ),
  })
  reply = Response.json({ choices: [{ message: { audio: { data: mp3.toString('base64') } } }] })
  assert.deepEqual(await synthesizeSpeech(input('mimo')), mp3)
  assert.equal(requests[0].headers['api-key'], key)
  assert.equal(requests[0].body.audio.voice, 'Chloe')
  assert.equal(requests[0].body.messages.at(-1).content, line.text)
  assert.equal(requests[0].body.messages.at(-1).role, 'assistant')
  assert.equal(requests[0].redirect, 'error')
  reply = new Response(mp3)
  assert.deepEqual(await synthesizeSpeech(input('breeze')), mp3)
  assert.match(requests[1].url, /\/text-to-speech\/voc_sun\?output_format=mp3$/)
  assert.equal(requests[1].headers['xi-api-key'], key)
  assert.equal(requests[1].body.language_code, 'en')
  assert.ok(requests[1].body.instructions)
  reply = new Response('html')
  await assert.rejects(synthesizeSpeech(input('breeze')), /MP3/)
  reply = Response.json({ choices: [] })
  await assert.rejects(synthesizeSpeech(input('mimo')), /未返回音频/)
  reply = new Response(null, { status: 429 })
  await assert.rejects(synthesizeSpeech(input('breeze')), /额度/)
  assert.throws(() => validateTTSConfig({ provider: 'breeze', voice: '../', key }))
  assert.throws(() => validateTTSConfig({ provider: 'mimo' }, { provider: 'azure', key }))
})
