import './isolated-shelf.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

test('豆包附件模式通过真实子进程和本机 HTTP 接口验证试讲、保存、正式备课与权限边界', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-附件 测试-'))
  const win = process.platform === 'win32'
  const exe = join(root, win ? 'doubao.cmd' : 'doubao')
  const log = join(root, 'requests.jsonl')
  // 批处理文件里不嵌中文路径，避免 cmd.exe 按当前代码页误读。
  const script = '#!/usr/bin/env node\nprocess.argv.splice(2, 0, ' + JSON.stringify(log) + ')\n' +
    'import(' + JSON.stringify(new URL('./doubao-fixture.mjs', import.meta.url).href) + ')\n'
  if (win) await writeFile(exe, '@echo off\r\n"' + process.execPath + '" "%~dp0mock.cjs" %*\r\n')
  await writeFile(win ? join(root, 'mock.cjs') : exe, script, { mode: 0o700 })
  const oldPath = process.env.PATH
  process.env.PATH = root + delimiter + oldPath
  t.after(async () => {
    process.env.PATH = oldPath
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  })
  const { executable } = await import('../catalog.mjs')
  assert.equal(await executable('doubao'), exe, '只允许启动测试组件')
  const { studio } = await import('../server.mjs')
  const { localModel, jsonResult } = await import('../local-cli.mjs')
  const { card } = await import('../vision.mjs')
  const server = studio({ configDir: root, shelfDir: join(root, 'books'), persistConfig: true })
  await server.hydrate()
  await once(server.listen(0, '127.0.0.1'), 'listening')
  t.after(() => server.shutdown())
  const url = 'http://127.0.0.1:' + server.address().port
  const get = async path => (await fetch(url + '/api/' + path)).json()
  const post = async (path, data) => {
    const r = await fetch(url + '/api/' + path, { method: 'POST',
      headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    return (await r.text()).trim().split('\n').map(line => JSON.parse(line))
  }
  const choice = { provider: 'doubao', model: 'seed-2-2-preview' }
  const request = (model, signal = AbortSignal.timeout(10000)) => localModel({
    images: [card('2014'), card('9142')], schema: {}, prompt: '检查', signal,
  }, { provider: 'doubao', model })

  await t.test('只查询能力和账号时不给模型发送图片，不把有数字编号的 Auto 当成固定模型', async () => {
    const models = await get('models/doubao')
    assert.equal(models.status, 'ready')
    assert.equal(models.imageTransport, 'attachments')
    assert.deepEqual(models.models, ['seed-2-2-preview', 'seed-lite-7b'])
    assert.equal(models.modelLabels[choice.model], '豆包 2.2 Turbo')
    await assert.rejects(access(log), { code: 'ENOENT' })
  })
  await t.test('用收到的临时 PNG 读随机数字，核对两页试讲和读回，再准备两页正式讲稿', async () => {
    const events = await post('provider', { ...choice, stream: true, test: true })
    assert.equal(events.at(-1).result?.ready, true, events.at(-1).error)
    assert.deepEqual(events.filter(e => e.check?.status === 'passed').map(e => e.check.stage),
      ['tool', 'account', 'vision', 'lesson'])
    assert.equal(events.find(e => e.check?.sample).check.sample.length, 2)
    assert.deepEqual(await server.shelf.listBooks(), [])
    const images = await Promise.all([1, 2].map(async i => 'data:image/jpeg;base64,' +
      await readFile(new URL('../public/images/bear' + i + '.jpg', import.meta.url), 'base64')))
    const result = (await post('prepare', { ...choice, mode: 'book', title: '附件测试', images,
      ageMonths: 42, level: 1, parentLevel: 0, reply: 0, style: 'story', teachLang: 'en' })).at(-1)
    assert.equal(result.result?.pages.length, 2, result.error)
    assert.equal(result.result.pages[1].coach.lines[0].zh, '看小熊。')
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(s => JSON.parse(s))
    assert.deepEqual(calls.map(c => c.files), [
      ['page-1.png', 'page-2.png'], ['page-1.jpg', 'page-2.jpg'], ['page-1.jpg', 'page-2.jpg'],
    ])
    assert.ok(calls.every(c => c.model === choice.model))
    assert.equal(new Set(calls.map(c => c.dir)).size, 3)
    await server.hydrate()
    assert.equal((await get('status')).ready, true)
  })
  await t.test('多批书页分别核对附件，第二批沿用全书页码', async () => {
    const images = await Promise.all([0, 1, 2, 3, 0].map(async i => 'data:image/jpeg;base64,' +
      await readFile(new URL('../public/images/bear' + i + '.jpg', import.meta.url), 'base64')))
    const events = await post('prepare', { ...choice, mode: 'book', title: '分批测试', images,
      ageMonths: 42, level: 1, parentLevel: 0, reply: 0, style: 'story', teachLang: 'en' })
    const end = events.at(-1)
    assert.deepEqual(end.result?.pages.map(p => p.number), [1, 2, 3, 4, 5], end.error)
    const calls = (await readFile(log, 'utf8')).trim().split('\n').slice(-3).map(s => JSON.parse(s))
    assert.deepEqual(calls.map(c => c.files.length), [5, 4, 1])
    assert.equal(new Set(calls.map(c => c.dir)).size, 3)
  })
  await t.test('额度在识图或试讲时用完都给出恢复时间，不泄露回复内容或覆盖原助手', async () => {
    for (const model of ['quota', 'quota-lesson']) {
      const events = await post('provider', { ...choice, model, stream: true, test: true })
      const error = events.at(-1)
      assert.equal(error.stage, 'account')
      assert.match(error.error, /近 7 天免费额度已用完.*12 月 31 日 07:23 恢复/)
      assert.doesNotMatch(error.error, /private-only/)
      const current = await get('status')
      assert.equal(current.model, choice.model)
      assert.equal(current.ready, true)
    }
  })
  const calls = async () => (await readFile(log, 'utf8')).trim().split('\n').map(s => JSON.parse(s))
  await t.test('Flash 根据会话支持的档位调低推理强度，确认型号和权限后才写入图片', async () => {
    for (const model of ['ds-flash', 'kimi-flash', 'no-low']) {
      assert.deepEqual(await request(model), { first: '2014', second: '9142' })
      assert.equal((await calls()).at(-1).effort, model === 'no-low' ? 'high' : 'low')
    }
    const before = (await calls()).length
    await assert.rejects(request('effort-mismatch'), /推理强度/)
    await assert.rejects(request('effort-permission'), /权限|逐次审批/)
    await assert.rejects(request('wrong-dir'), /目录/)
    assert.equal((await calls()).length, before)
  })
  await t.test('样书两页读完后仍拦截计划写入、空路径、其他工具和额外权限，保留识图通过及首条原因', async () => {
    for (const [model, reason] of [
      ['plan-write', /写入计划文件/], ['empty-path', /缺少图片路径/],
      ['other-tool', /读图以外的工具/], ['permission-lesson', /请求额外权限/], ['wrong-session', /会话不匹配/],
    ]) {
      const before = (await calls()).length
      const events = await post('provider', { ...choice, model, stream: true, test: true })
      assert.ok(events.some(e => e.check?.stage === 'vision' && e.check.status === 'passed'))
      const error = events.at(-1)
      assert.equal(error.stage, 'lesson', error.error)
      assert.match(error.error, reason)
      assert.match(error.error, /已核对 2\/2 张图片/)
      assert.doesNotMatch(error.error, /private-only|\.plans|picture-book-|\.jpg|\.png/)
      assert.equal((await calls()).length, before + 2)
      assert.equal((await get('status')).model, choice.model)
    }
  })
  await t.test('豆包讲稿外层格式不完整时不截取嵌套片段，也不自动再发一次样书', async () => {
    const before = (await calls()).length
    const events = await post('provider', { ...choice, model: 'broken-lesson', stream: true, test: true })
    assert.equal(events.at(-1).stage, 'lesson')
    assert.match(events.at(-1).error, /豆包工作返回的内容格式不完整/)
    assert.doesNotMatch(events.at(-1).error, /private-only/)
    assert.equal((await calls()).length, before + 2)
    assert.equal((await get('status')).model, choice.model)
    const ok = { pages: [{ number: 1, script: 'Here is a } character.' }] }
    assert.deepEqual(jsonResult('讲稿\n' + JSON.stringify(ok) + '\n结束', 'doubao'), ok)
    assert.throws(() => jsonResult('{"pages":[{"number":1}', 'doubao'), /格式不完整/)
    assert.throws(() => jsonResult('{"pages":[]} {"pages":[]}', 'doubao'), /格式不完整/)
  })
  await t.test('额外权限、外部路径、非读图工具、漏读书页和错误模式均不能通过', async () => {
    for (const model of ['permission', 'filesystem', 'command', 'outside', 'partial', 'change-mode', 'change-model', 'change-permissions'])
      await assert.rejects(request(model), { stage: 'vision', message: /未读全|未授予额外权限/ })
    await assert.rejects(request('wrong-model'), { stage: 'account', message: /没有选中/ })
    await assert.rejects(request('9'), { stage: 'account', message: /自动路由/ })
    await assert.rejects(request('unsafe-permissions'), { stage: 'tool', message: /逐次审批/ })
    await assert.rejects(request('unsafe-mode'), { stage: 'tool', message: /逐次审批/ })
    assert.deepEqual(await request('inline'), { inline: true })
    for (const row of (await readFile(log, 'utf8')).trim().split('\n'))
      await assert.rejects(access(JSON.parse(row).dir), { code: 'ENOENT' })
  })
  await t.test('用户在读图中途取消后，停止组件并清理图片和本次目录', async () => {
    const control = new AbortController()
    const signal = AbortSignal.any([control.signal, AbortSignal.timeout(10000)])
    const stopped = assert.rejects(request('waiting', signal), { name: 'AbortError' })
    let last
    try {
      do {
        await delay(30, undefined, { signal })
        last = JSON.parse((await readFile(log, 'utf8')).trim().split('\n').at(-1))
      } while (last.model !== 'waiting')
      await access(join(last.dir, 'page-2.png'))
    } finally {
      control.abort()
      await stopped
    }
    await assert.rejects(access(last.dir), { code: 'ENOENT' })
  })
})
