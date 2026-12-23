import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { once } from 'node:events'

test('Windows 本机工具区分桌面程序、可调用的 CLI 和缺失项，重新检测能反映安装变化',
  { skip: process.platform !== 'win32' }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'studio-工具检测-'))
    const programFiles = join(dir, 'Program Files')
    const x86 = join(dir, 'Program Files (x86)')
    const local = join(dir, 'Local')
    const bin = join(dir, 'bin')
    const qoder = join(local, 'Programs', 'Qoder')
    const env = {
      ProgramFiles: programFiles, ProgramW6432: programFiles, 'ProgramFiles(x86)': x86,
      USERPROFILE: dir, LOCALAPPDATA: local, APPDATA: join(dir, 'Roaming'),
      PATH: [qoder, '"' + bin + '"'].join(';'), STORYBOOK_CODEX: join(bin, 'codex.cmd'),
      STUDIO_CONFIG_DIR: join(dir, 'config'), TEMP: dir, TMP: dir,
    }
    const old = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
    t.after(async () => {
      for (const [key, value] of Object.entries(old)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
      await rm(dir, { recursive: true, force: true, maxRetries: 5 })
    })
    Object.assign(process.env, env)
    async function file(path, text = '') {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, text)
    }
    await file(env.STORYBOOK_CODEX)
    await file(join(qoder, 'Qoder.exe'))
    await file(join(local, 'DoubaoWork', 'Application', 'DoubaoWork.exe'))
    await file(join(programFiles, 'WorkBuddy', 'WorkBuddy.exe'))
    await file(join(x86, 'WorkBuddyAI', 'WorkBuddyAI.exe'))
    await mkdir(join(bin, 'kimi.exe')) // 目录不能充当可执行文件
    const { executable, candidates } = await import('../catalog.mjs')
    const { checkTool, checkAccount, runtimeStamp } = await import('../readiness.mjs')
    const { localModel } = await import('../local-cli.mjs')
    const { studio } = await import('../server.mjs')
    const server = studio({ initial: { provider: 'codex', model: 'current' } })
    await once(server.listen(0, '127.0.0.1'), 'listening')
    t.after(() => server.shutdown())
    const base = 'http://127.0.0.1:' + server.address().port
    async function scan() {
      const r = await fetch(base + '/api/catalog')
      assert.equal(r.status, 200)
      const { local } = await r.json()
      assert.ok(!JSON.stringify(local).includes('studio-工具检测-'))
      return Object.fromEntries(local.map(item => [item.id, item]))
    }
    const desktop = await scan()
    assert.equal(desktop['workbuddy-desktop'].installed, true)
    assert.deepEqual(desktop.buddy.desktopNames, ['WorkBuddy', 'WorkBuddy AI'])
    assert.deepEqual(desktop.doubao.desktopNames, ['豆包工作'])
    assert.deepEqual(desktop.qoder.desktopNames, ['Qoder'])
    for (const id of ['buddy', 'workbuddy', 'doubao', 'qoder']) {
      assert.equal(desktop[id].availability, 'desktop-only', id)
      assert.equal(desktop[id].installed, false)
      assert.equal(await executable(id), null)
    }
    assert.equal(desktop.kimi.availability, 'missing')
    assert.equal(desktop.codex.availability, 'cli')
    const save = await fetch(base + '/api/provider', {
      method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'qoder', model: 'test', skipVerify: true }),
    })
    assert.equal(save.status, 400)
    assert.match((await save.json()).error, /Qoder CLI/)
    assert.equal((await (await fetch(base + '/api/status')).json()).model, 'current')

    // --version 可以独立成功，实际加载模块时仍可能失败。
    const cli = join(programFiles, 'WorkBuddy', 'resources', 'app.asar.unpacked', 'cli')
    const entry = join(cli, 'bin', 'codebuddy')
    const bundle = join(cli, 'dist', 'codebuddy-lite-wb.mjs')
    const launcher = [
      "if (process.argv.includes('--version')) console.log('1.0')",
      "else if (process.env.CODEBUDDY_FORCE_LITE_WB_BUNDLE !== '1') process.exit(2)",
      "else import('../dist/codebuddy-lite-wb.mjs')",
    ].join('\n')
    const help = '--print --model --input-format --output-format stream-json --tools --strict-mcp-config --setting-sources --no-session-persistence'
    await file(entry, launcher)
    assert.equal((await scan()).buddy.availability, 'desktop-only')
    await file(bundle, "console.log('Only a desktop launcher')")
    assert.equal((await scan()).buddy.availability, 'desktop-only')
    await file(bundle, [
      "import { readFileSync } from 'node:fs'",
      "if (process.argv.includes('--help')) console.log('" + help + " Currently supported: (auto, demo-vision)')",
      "else if (process.argv.includes('--print')) {",
      "  const input = JSON.parse(readFileSync(0, 'utf8'))",
      "  console.log(JSON.stringify({type:'result', structured_output:{type:input.type, format:process.argv[process.argv.indexOf('--input-format')+1]}}))",
      "}",
    ].join('\n'))
    const ready = await scan()
    assert.equal(ready.buddy.availability, 'cli')
    assert.equal(ready.buddy.bundledIn, 'WorkBuddy')
    assert.equal(ready.workbuddy.bundledIn, 'WorkBuddy')
    assert.deepEqual((await candidates('workbuddy')).models, ['demo-vision'])
    assert.equal(ready.buddy.checked, undefined)
    assert.deepEqual((await candidates('buddy')).models, ['demo-vision'])
    const signal = AbortSignal.timeout(10000)
    const c = { provider: 'buddy', model: 'demo-vision' }
    await checkTool(c, signal)
    const result = await localModel({ images: [], schema: {}, prompt: '测试', signal }, c)
    assert.deepEqual(result, { type: 'user', format: 'stream-json' })
    const before = await runtimeStamp(c)
    assert.ok(before)
    await file(bundle, "console.log('" + help + "')")
    assert.notEqual(await runtimeStamp(c), before)
    // 第一个内置入口损坏，自动尝试另一套安装。独立 CLI 始终优先。
    const alternate = join(x86, 'WorkBuddyAI', 'resources', 'app.asar.unpacked', 'cli')
    await file(bundle, "throw Error('Cannot load module')")
    await file(join(alternate, 'bin', 'codebuddy'), launcher)
    await file(join(alternate, 'dist', 'codebuddy-lite-wb.mjs'), "console.log('" + help + "')")
    assert.equal((await scan()).buddy.bundledIn, 'WorkBuddy AI')
    await file(join(bin, 'codebuddy.cmd'), '@echo off\r\nif defined CODEBUDDY_FORCE_LITE_WB_BUNDLE exit /b 1\r\necho Currently supported: (standalone)\r\n')
    await file(join(bin, 'qodercli.exe'))
    await file(join(bin, 'doubao.cmd'), '@echo off\r\n"' + process.execPath + '" "%~dp0doubao.cjs" %*\r\n')
    // 主进程退出后，Windows 上的辅助进程仍会短暂占用工作目录。
    await file(join(bin, 'doubao.cjs'), [
      "const { spawn } = require('node:child_process')",
      "if (process.argv.slice(2).join(' ') !== 'model list --json') process.exit(2)",
      "spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 280)'], { stdio: 'ignore', windowsHide: true }).unref()",
      "console.log(JSON.stringify({error:'login_required'}))",
      "process.exitCode = 4",
    ].join('\n'))
    const installed = await scan()
    assert.equal(installed.doubao.loginQrFolders, true)
    for (const id of ['buddy', 'doubao', 'qoder']) assert.equal(installed[id].availability, 'cli')
    assert.equal(await executable('buddy'), join(bin, 'codebuddy.cmd'))
    assert.equal(await executable('workbuddy'), join(alternate, 'bin', 'codebuddy'))
    assert.equal(installed.workbuddy.bundledIn, 'WorkBuddy AI')
    assert.deepEqual((await candidates('buddy')).models, ['standalone'])
    assert.ok(!installed.buddy.bundledIn)
    const needsLogin = await candidates('doubao')
    assert.equal(needsLogin.status, 'login_required')
    assert.equal(needsLogin.loggedIn, false)
    assert.ok(!(await readdir(dir)).some(name => name.startsWith('reading-models-')))

    // 列出型号后授权也可能过期。先核验备课组件本身，避免误报为不能识图。
    const choice = { provider: 'doubao', model: 'demo-vision' }
    await file(join(bin, 'doubao.cjs'), [
      "if (process.argv.slice(2).join(' ') !== 'auth status --verify') process.exit(1)",
      "console.error(JSON.stringify({error:'login_required'}))",
      "process.exitCode = 4",
    ].join('\n'))
    await assert.rejects(checkAccount(choice, AbortSignal.timeout(5000)), { stage: 'account', message: /扫码/ })
    await file(join(bin, 'doubao.cjs'), [
      "const args=process.argv.slice(2).join(' ')",
      "if (args === 'auth status --verify') { console.log('已登录');process.exit(0) }",
      "if (args !== 'acp serve --model demo-vision --permission-mode plan') process.exit(2)",
      "const input=require('node:readline').createInterface({input:process.stdin})",
      "input.on('line', line=>{",
      " const req=JSON.parse(line)",
      " if(req.method!=='initialize'||req.params.clientCapabilities.terminal) process.exit(3)",
      " console.log(JSON.stringify({jsonrpc:'2.0',id:req.id,result:{agentCapabilities:{promptCapabilities:{}}}}))",
      "})",
    ].join('\n'))
    await checkAccount(choice, AbortSignal.timeout(5000))
    await assert.rejects(localModel({ images: [Buffer.from('sample')], prompt: '示例', schema: {},
      signal: AbortSignal.timeout(5000) }, choice), { stage: 'vision', message: /未提供直接图片输入/ })
    await rm(join(bin, 'qodercli.exe'))
    assert.equal((await scan()).qoder.availability, 'desktop-only')
    await rm(join(bin, 'doubao.cmd'))
    const native = join(local, 'doubao_cli', 'app', 'current', 'doubao.exe')
    await file(native)
    assert.equal(await executable('doubao'), native)
    assert.equal((await scan()).doubao.downloadSize, undefined)
  })
