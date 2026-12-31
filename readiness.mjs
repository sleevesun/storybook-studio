import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { isDeepStrictEqual, promisify } from 'node:util'
import { apis, claudeScope, cliCommand, doubaoIssue, executable, qoderIssue, qoderLoggedIn, qoderStatusArgs, removeToolTemp, ServiceError, tools, safeEnv } from './catalog.mjs'
import { isQoder, qoderChannels } from './assistant-releases.mjs'
import { freeEnvironment } from './opencode-free.mjs'
import { serviceFailure } from './model-errors.mjs'
import { prepare } from './lessons.mjs'
import { createShelf } from './shelf.mjs'
import { attachCoach, hasEnglish, scriptLines } from './public/guide.mjs'

const run = promisify(execFile)

// 用当前可执行文件的指纹识别工具更新，不把本机路径、凭据或模型回复写入设置。
export async function runtimeStamp(c) {
  if (apis[c.provider]) return 'session'
  const exe = await executable(c.provider)
  if (!exe) return ''
  try {
    const file = await stat(exe)
    const parts = [exe, file.size, file.mtimeMs]
    return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 20)
  } catch { return '' }
}

async function inspect(id, args, signal, stage) {
  const exe = await executable(id)
  if (!exe) throw new ServiceError('没有找到 ' + tools[id].name + '，请安装后重新检测。', 'tool')
  const cwd = await mkdtemp(join(tmpdir(), 'storybook-check-'))
  try {
    const { stdout } = await run(...cliCommand(exe, args, {
      cwd, signal, timeout: 15000, maxBuffer: 512 * 1024,
      env: id === 'opencode-free' ? freeEnvironment(safeEnv, cwd) : safeEnv,
    }))
    return stdout
  } catch (e) {
    signal.throwIfAborted()
    if (stage === 'account' && id === 'claude') {
      try { if (JSON.parse(e.stdout).loggedIn === false) return e.stdout } catch {}
    }
    const output = [e.stderr, e.stdout].join('\n')
    // 旧组件没有独立的授权查询，仍交由后续的模型请求确认。
    if (stage === 'account' && ['agy', 'doubao'].includes(id) && /unknown (option|flag|command)|无法识别参数|不支持此命令/i.test(output)) return ''
    const problem = serviceFailure(id, output)
    if (problem) throw problem
    if (e.killed) throw new ServiceError(tools[id].name + ' 检测超时，请确认工具能正常启动。', stage)
    throw new ServiceError(tools[id].name + (stage === 'tool' ? ' 无法启动，请更新或重新安装。' : ' 无法确认登录状态，请在工具中检查授权。'), stage)
  } finally {
    await removeToolTemp(cwd)
  }
}

export async function checkTool(c, signal) {
  if (apis[c.provider]) return
  await inspect(c.provider, ['--version'], signal, 'tool')
}

export async function checkAccount(c, signal) {
  if (c.provider === 'codex') await inspect('codex', ['login', 'status'], signal, 'account')
  if (c.provider === 'agy') await inspect('agy', ['login', '--status'], signal, 'account')
  if (isQoder(c.provider)) {
    const name = qoderChannels[c.provider].name
    const raw = await inspect(c.provider, qoderStatusArgs, signal, 'account')
    const loggedIn = qoderLoggedIn(raw)
    if (loggedIn === false) throw new ServiceError(name + ' 尚未登录，请先登录再试讲。', 'account')
    if (loggedIn === null) throw new ServiceError(qoderIssue(raw, c.provider)?.message || '无法确认 ' + name + ' 的登录状态，请重新查找。', 'account')
  }
  if (c.provider === 'doubao') {
    const state = await inspect('doubao', ['auth', 'status', '--verify'], signal, 'account')
    const problem = doubaoIssue(state)
    if (problem) throw new ServiceError(problem.message, problem.status === 'component_conflict' ? 'tool' : 'account')
  }
  if (c.provider === 'claude') {
    const raw = await inspect('claude', [...claudeScope, 'auth', 'status', '--json'], signal, 'account')
    let loggedIn
    try { loggedIn = JSON.parse(raw).loggedIn } catch {}
    if (loggedIn === false) throw new ServiceError('Claude Code 尚未登录。请在终端运行 claude 并完成登录。', 'account')
  }
  // 所有工具还要用选定的模型实际请求。只有识图请求获得回复才算服务授权通过。
}

export function completeEnglishLesson(result) {
  return !!result?.pages?.length && result.pages.every(p =>
    scriptLines(p.script).every(hasEnglish) && [p.question, p.yes, p.no, p.bridge, p.coach.gesture, p.coach.other,
      ...p.details.map(d => d.line)].every(hasEnglish))
}

export function matchesLesson(book, lesson) {
  if (!book || book.prepResume || book.pages.length !== lesson.pages.length ||
      !isDeepStrictEqual(book.family, lesson.family) || book.summary !== lesson.summary || book.goal !== lesson.goal ||
      !isDeepStrictEqual(book.words, lesson.words) ||
      !isDeepStrictEqual(book.beats, lesson.beats.map(b => [b.number - 1, b.title, b.tip]))) return false
  return lesson.pages.every((p, i) => {
    const saved = book.pages[i]
    return ['script', 'question', 'yes', 'no', 'bridge'].every(k => saved[k] === p[k]) &&
      isDeepStrictEqual(saved.details, p.details.map(d => [d.label, d.line])) &&
      Object.entries(p.coach).every(([key, value]) => isDeepStrictEqual(saved.coach?.[key], value))
  })
}

async function roundTrip(shelf, images, lesson, signal) {
  const root = await shelf.getShelfDir()
  await mkdir(root, { recursive: true })
  const dir = await mkdtemp(join(root, '.lesson-check-'))
  try {
    const temp = createShelf({ shelfDir: dir, configDir: dir })
    const id = 'local-1', pages = []
    for (const [i, page] of lesson.pages.entries()) {
      signal.throwIfAborted()
      const stored = await temp.savePageImage(id, 'image/jpeg', images[i])
      pages.push({
        ...page, stored, pageId: 'test-' + i, generated: true, teachLang: 'en',
        coach: attachCoach(page), details: page.details.map(d => [d.label, d.line]),
      })
    }
    signal.throwIfAborted()
    await temp.saveBook({ ...lesson, id, pages, name: '试备课', teachLang: 'en', generated: true,
      beats: lesson.beats.map(b => [b.number - 1, b.title, b.tip]) })
    const saved = await temp.getBook(id)
    if (!matchesLesson(saved, lesson)) throw new ServiceError('试讲稿读回后不完整，请检查书库。', 'lesson')
    for (const [i, p] of saved.pages.entries()) {
      const file = await temp.readPageImage(id, p.stored.file)
      if (!file?.data.equals(images[i])) throw new ServiceError('测试书页未能完整保存，请检查书库。', 'lesson')
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// 用正式的 prepare 和书库写入路径。测试书页随应用发布，不读取用户的书或家庭资料。
export async function runReadiness({ candidate, signal, invoke, verify, shelf, tool, account, report }) {
  let stage = 'tool'
  const show = (name, status, detail) => {
    signal.throwIfAborted()
    report({ stage: name, status, detail })
  }
  const running = (name, detail) => {
    stage = name
    show(name, 'running', detail)
  }
  const passed = name => show(name, 'passed')
  const call = request => invoke(request, candidate)
  try {
    const api = !!apis[candidate.provider]
    running('tool', api ? '核对接口地址和请求格式' : '启动本机工具')
    await tool(candidate, signal)
    if (!api) passed('tool')
    running('account', candidate.provider === 'opencode-free' ? '核对免费模型和服务状态' :
      api ? '使用测试图确认接口和授权' : '检查登录与模型使用权限')
    await account(candidate, signal)
    let received = false
    const accepted = () => {
      if (received) return
      received = true
      if (api) passed('tool')
      passed('account')
      running('vision', '核对两张测试图中的数字')
    }
    // 共用一次真实请求，避免为不支持独立登录查询的工具额外消耗一次额度。
    running('vision', '正在请求所选模型识别两张测试图')
    try {
      await verify(async request => {
        const result = await call(request)
        accepted()
        return result
      }, signal, candidate)
      accepted()
    } catch (error) {
      if (error.stage === 'vision' && /没有正确读出/.test(error.message)) accepted()
      else if (api && error.stage === 'account') passed('tool')
      throw error
    }
    passed('vision')
    running('lesson', '正在为两页样书编写中英讲稿和家长提示')
    const images = await Promise.all([1, 2].map(n => readFile(new URL('./public/images/bear' + n + '.jpg', import.meta.url))))
    const lesson = await prepare({
      provider: candidate.provider, model: candidate.model, mode: 'book', title: '试讲绘本',
      images: images.map(b => 'data:image/jpeg;base64,' + b.toString('base64')),
      ageMonths: 42, level: 1, parentLevel: 0, reply: 0, style: 'story', teachLang: 'en',
    }, call, progress => running('lesson', progress), signal)
    if (!completeEnglishLesson(lesson)) throw new ServiceError('试讲稿缺少英文台词，请重试或换一个模型。', 'lesson')
    running('lesson', '正在保存并重新打开试讲稿')
    try {
      await roundTrip(shelf, images, lesson, signal)
    } catch (e) {
      signal.throwIfAborted()
      if (e instanceof ServiceError) throw e
      throw new ServiceError('试讲稿已生成，但无法保存或读回。请检查本地书库的写入权限和剩余空间。', 'lesson')
    }
    signal.throwIfAborted()
    // 仅返回家长能直接核对的样书内容，不把助手的完整响应或试讲稿写入配置。
    return lesson.pages.map(p => ({
      lines: scriptLines(p.script).map((en, i) => ({ en, zh: p.coach.lines[i].zh })),
      how: p.coach.how, question: p.question, questionZh: p.coach.questionZh,
    }))
  } catch (error) {
    signal.throwIfAborted()
    // 样书附件检查失败不改变已通过的数字识图结果。账号、额度和工具故障保留原阶段。
    if (!error.stage || (stage === 'lesson' && error.doubaoAttachment)) error.stage = stage
    throw error
  }
}
