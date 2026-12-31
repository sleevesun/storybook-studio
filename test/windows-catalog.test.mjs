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
      PATH: [qoder, join(programFiles, 'WorkBuddy', 'resources', 'app.asar.unpacked', 'cli', 'bin'), '"' + bin + '"'].join(';'), STORYBOOK_CODEX: join(bin, 'codex.cmd'),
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
    assert.equal(desktop['workbuddy-desktop'], undefined)
    assert.equal(desktop.workbuddy, undefined)
    assert.deepEqual(desktop.buddy.desktopNames, ['WorkBuddy', 'WorkBuddy AI'])
    assert.deepEqual(desktop.doubao.desktopNames, ['豆包工作'])
    assert.deepEqual(desktop.qoder.desktopNames, ['Qoder'])
    assert.ok(desktop.qoder.downloadSize > 0)
    for (const id of ['buddy', 'doubao', 'qoder']) {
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
    assert.match((await save.json()).error, /Qoder 国际版/)
    assert.equal((await (await fetch(base + '/api/status')).json()).model, 'current')

    // 即使桌面随包脚本在 PATH 中、能列型号，也不能作为独立的备课入口或触发登录。
    const cli = join(programFiles, 'WorkBuddy', 'resources', 'app.asar.unpacked', 'cli')
    await file(join(cli, 'bin', 'codebuddy.cmd'), '@echo off\r\necho Currently supported: (desktop-vl)\r\n')
    await file(join(cli, 'bin', 'codebuddy'), "import('../dist/codebuddy-lite-wb.mjs')")
    await file(join(cli, 'dist', 'codebuddy-lite-wb.mjs'),
      "console.log('--print --model --input-format --output-format stream-json --tools --strict-mcp-config --setting-sources --no-session-persistence Currently supported: (desktop-vl)')")
    assert.equal((await scan()).buddy.availability, 'desktop-only')
    assert.equal(await executable('buddy'), null)
    assert.equal(await executable('workbuddy'), null)
    const c = { provider: 'buddy', model: 'standalone' }
    assert.equal(await runtimeStamp(c), '')
    await assert.rejects(checkTool(c, AbortSignal.timeout(5000)), { stage: 'tool' })
    await file(join(bin, 'codebuddy.cmd'), '@echo off\r\n"' + process.execPath + '" "%~dp0codebuddy.cjs" %*\r\n')
    await file(join(bin, 'codebuddy.cjs'), [
      "if(process.env.CODEBUDDY_FORCE_LITE_WB_BUNDLE)process.exit(1)",
      "if(process.argv.includes('--help'))console.log('Currently supported: (text-only)')",
      "if(process.argv.includes('--version'))console.log('1.0.0')",
      "if(process.argv.includes('--print')){",
      " const input=JSON.parse(require('node:fs').readFileSync(0,'utf8'))",
      " if(input.type==='control_request'&&input.request.subtype==='get_available_models'){",
      "  const availableModels=[{modelId:'standalone'},{modelId:'relay'}]",
      "  const rawModels=[{id:'standalone',name:'Standalone',imageInputMode:'direct',descriptionZh:'private-label'},{id:'relay',supportsImages:true,imageInputMode:'relay'}]",
      "  console.log(JSON.stringify({type:'control_response',response:{request_id:input.request_id,subtype:'success',response:{availableModels,rawModels}}}))",
      " }else console.log(JSON.stringify({type:'result',structured_output:{type:input.type,format:process.argv[process.argv.indexOf('--input-format')+1]}}))",
      "}",
    ].join('\n'))
    const signal = AbortSignal.timeout(10000)
    await checkTool(c, signal)
    const result = await localModel({ images: [], schema: {}, prompt: '测试', signal }, c)
    assert.deepEqual(result, { type: 'user', format: 'stream-json' })
    const before = await runtimeStamp(c)
    assert.ok(before)
    await file(join(cli, 'dist', 'codebuddy-lite-wb.mjs'), "throw Error('unavailable')")
    assert.equal(await runtimeStamp(c), before)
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
    assert.equal(installed.qoder.loginSupported, true)
    assert.equal(installed.qoder.downloadSize, undefined)
    assert.equal(installed.doubao.loginQrFolders, true)
    for (const id of ['buddy', 'doubao', 'qoder']) assert.equal(installed[id].availability, 'cli')
    assert.equal(await executable('buddy'), join(bin, 'codebuddy.cmd'))
    assert.equal(installed.buddy.component, 'system')
    assert.equal(installed.buddy.loginSupported, true)
    const vision = await candidates('buddy')
    assert.deepEqual(vision.models, ['standalone'])
    assert.deepEqual(vision.modelLabels, { standalone: 'Standalone' })
    assert.equal(vision.detected, true)
    assert.equal(vision.loggedIn, null)
    assert.doesNotMatch(JSON.stringify(vision), /relay|private-label/)
    await file(join(bin, 'codebuddy.cjs'), "console.log('Currently supported: (stale-vision)')")
    const outdated = await candidates('buddy')
    assert.deepEqual(outdated.models, [])
    assert.equal(outdated.status, 'unsupported')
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
      "if (args !== 'acp serve --model demo-vision --permission-mode default') process.exit(2)",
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
    const qoderChoice = { provider: 'qoder', model: 'demo-vl' }
    await file(join(bin, 'qodercli.cmd'), '@echo off\r\n"' + process.execPath + '" "%~dp0qodercli.cjs" %*\r\n')
    const qoderScript = (value, name = 'qodercli', model = 'demo-vl') => file(join(bin, name + '.cjs'), [
      "const args=process.argv.slice(2), fs=require('node:fs')",
      "if (args.join(' ')==='status --output json') console.log(JSON.stringify({logged_in:" + value + ",name:'private-only'}))",
      "else if (args[0]==='--list-models') console.log(JSON.stringify({models:['" + model + "']}))",
      "else if (args.includes('-p')) {",
      " const files=args.flatMap((arg,i)=>arg==='--attachment'?[args[i+1]]:[])",
      " const flags=['--no-session-persistence','--strict-mcp-config'].every(arg=>args.includes(arg))",
      " const opt=name=>args[args.indexOf(name)+1]",
      " const secure=flags && opt('--tools')==='' && opt('--permission-mode')==='dont_ask' && opt('--setting-sources')==='project'",
      " const stdin=fs.readFileSync(0,'utf8')",
      " console.log(JSON.stringify({result:JSON.stringify({secure,model:opt('--model'),input:stdin.includes('sample-only')&&!args.join(' ').includes('sample-only'),pages:files.map(p=>fs.readFileSync(p,'utf8'))})}))",
      "} else process.exit(2)",
    ].join('\n'))
    await qoderScript(false)
    assert.equal((await candidates('qoder')).status, 'login_required')
    await assert.rejects(checkAccount(qoderChoice, AbortSignal.timeout(5000)), { stage: 'account', message: /未登录/ })
    await qoderScript(true)
    await checkAccount(qoderChoice, AbortSignal.timeout(5000))
    const available = await candidates('qoder')
    assert.deepEqual(available.models, ['demo-vl'])
    assert.doesNotMatch(JSON.stringify(available), /private-only/)
    const reply = await localModel({ images: [Buffer.from('one'), Buffer.from('two')], prompt: 'sample-only',
      schema: {}, signal: AbortSignal.timeout(5000) }, qoderChoice)
    assert.deepEqual(reply, { secure: true, model: 'demo-vl', input: true, pages: ['one', 'two'] })
    const cnChoice = { provider: 'qoder-cn', model: 'cn-vl' }
    assert.equal(await executable('qoder-cn'), null)
    await file(join(bin, 'qoderclicn.cmd'), '@echo off\r\n"' + process.execPath + '" "%~dp0qoderclicn.cjs" %*\r\n')
    await qoderScript(false, 'qoderclicn', 'cn-vl')
    assert.equal((await candidates('qoder-cn')).status, 'login_required')
    await assert.rejects(checkAccount(cnChoice, AbortSignal.timeout(5000)), { stage: 'account', message: /Qoder 国内版.*未登录/ })
    await qoderScript(true, 'qoderclicn', 'cn-vl')
    await checkAccount(cnChoice, AbortSignal.timeout(5000))
    assert.deepEqual((await candidates('qoder-cn')).models, ['cn-vl'])
    assert.notEqual(await runtimeStamp(cnChoice), await runtimeStamp(qoderChoice))
    const cnResult = await localModel({ images: [Buffer.from('a'), Buffer.from('b')], prompt: 'sample-only',
      schema: {}, signal: AbortSignal.timeout(5000) }, cnChoice)
    assert.deepEqual(cnResult, { secure: true, model: 'cn-vl', input: true, pages: ['a', 'b'] })
    // 实机 1.2.7 在没有可用型号时退出码为 0，只写 stderr。
    await file(join(bin, 'qodercli.cjs'), [
      "if (process.argv[2]==='status') console.log(JSON.stringify({logged_in:true}))",
      "else console.error('Warning: no models available for your account.\\nprivate-only')",
    ].join('\n'))
    const empty = await candidates('qoder')
    assert.equal(empty.status, 'no_models')
    assert.equal(empty.loggedIn, true)
    assert.deepEqual((await candidates('qoder-cn')).models, ['cn-vl'])
    assert.doesNotMatch(JSON.stringify(empty), /private-only/)
    assert.ok(!(await readdir(dir)).some(name => name.startsWith('picture-book-')))
    await rm(join(bin, 'doubao.cmd'))
    const native = join(local, 'doubao_cli', 'app', 'current', 'doubao.exe')
    await file(native)
    assert.equal(await executable('doubao'), native)
    assert.equal((await scan()).doubao.downloadSize, undefined)
  })
