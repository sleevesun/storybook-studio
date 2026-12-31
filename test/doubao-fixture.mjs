// 只在隔离的测试目录内模拟豆包 2.41.1 的命令与 ACP 消息，不连接真实账号。
import assert from 'node:assert/strict'
import { appendFileSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { readDigits, sampleLesson } from './guide-fixtures.mjs'

const [log, ...args] = process.argv.slice(2)
const command = args.join(' ')
const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : ''
const send = obj => console.log(JSON.stringify({ jsonrpc: '2.0', ...obj }))
const sessionId = 'test'
const update = data => send({ method: 'session/update', params: { sessionId, update: data } })
const text = text => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
const quota = '近 7 天免费额度已用完，预计12月31日 07:23 恢复。private-only'
const record = value => appendFileSync(log, JSON.stringify(value) + '\n')

function lessonFor(text, count) {
  const numbers = JSON.parse(text.split('\n').at(-1)).输入页码
  assert.equal(numbers.length, count)
  if (text.includes('"observation"'))
    return { pages: numbers.map(number => ({ number, original: '', observation: '小熊躲在伞下。' })) }
  const lesson = sampleLesson()
  const pages = numbers.map(number => ({ ...lesson.pages[0], number }))
  return numbers[0] === 1 ? { ...lesson, pages } : { pages }
}

if (command === '--version') console.log('doubao 2.41.1')
else if (command === 'auth status --verify') console.log('已登录')
else if (command === 'model list --json') console.log(JSON.stringify({ is_error: false, result: { models: [
  { id: '9', name: 'Auto', is_default: true },
  { id: 'seed-2-2-preview', name: '豆包 2.2 Turbo' },
  { id: 'seed-lite-7b', name: '豆包 2.1 Lite' },
] } }))
else if (log) {
  assert.ok(command.startsWith('acp serve ') && command.includes('--permission-mode default'))
  const flash = ['ds-flash', 'kimi-flash', 'no-low', 'effort-mismatch', 'effort-permission'].includes(model)
  const display = model === 'ds-flash' ? 'DeepSeek V4.1 Flash' : flash ? 'Kimi K3.2 Flash' : model
  let effort = model === 'ds-flash' ? 'low' : 'high'
  const options = () => [
    { id: 'model', currentValue: model === 'wrong-model' ? '9' : model,
      options: [{ value: '9', name: 'Auto' }, { value: model, name: display }] },
    { id: '_permissions', currentValue: model === 'unsafe-permissions' ? 'always_allow' : 'ask_always' },
    ...flash ? [{ id: 'effort', currentValue: effort,
      options: (model === 'no-low' ? ['high'] : ['low', 'high']).map(value => ({ value })) }] : [],
  ]
  const input = createInterface({ input: process.stdin })
  for await (const line of input) {
    const { id, method, params, result } = JSON.parse(line)
    if (!method) {
      if (result) assert.equal(result.outcome?.outcome, 'cancelled')
      continue
    }
    if (method === 'initialize') {
      assert.equal(params.clientCapabilities.terminal, false)
      assert.deepEqual(params.clientCapabilities.fs, { readTextFile: false, writeTextFile: false })
      send({ id, result: {
        protocolVersion: 1, agentInfo: { name: 'doubao', version: '2.41.1' },
        agentCapabilities: { promptCapabilities: model === 'inline' ? { image: true } : {} },
      } })
    } else if (method === 'session/new') {
      assert.deepEqual(params.mcpServers, [])
      assert.equal(params.cwd, process.cwd())
      assert.deepEqual(readdirSync('.'), [])
      send({ id, result: {
        sessionId, modes: { currentModeId: model === 'unsafe-mode' ? 'plan' : 'default' },
        configOptions: options(), _meta: { cwd: model === 'wrong-dir' ? 'private-only' : params.cwd },
      } })
    } else if (method === 'session/set_config_option') {
      assert.deepEqual(params, { sessionId, configId: 'effort', value: 'low' })
      assert.equal(effort, 'high')
      assert.notEqual(model, 'no-low')
      assert.deepEqual(readdirSync('.'), [])
      if (model !== 'effort-mismatch') effort = 'low'
      const configOptions = options()
      if (model === 'effort-permission') configOptions[1].currentValue = 'always_allow'
      update({ sessionUpdate: 'config_option_update', configOptions })
      send({ id, result: { configOptions } })
    } else {
      assert.equal(method, 'session/prompt')
      assert.equal(params.sessionId, sessionId)
      const files = readdirSync('.').sort()
      record({ dir: process.cwd(), model, files, effort })
      if (model === 'waiting') continue
      if (model === 'inline') {
        assert.equal(params.prompt[0].type, 'image')
        assert.match(params.prompt.at(-1).text, /禁止调用任何工具/)
        assert.deepEqual(files, [])
        text('{"inline":true}')
      } else {
        assert.equal(params.prompt.length, 1)
        assert.equal(params.prompt[0].type, 'text')
        assert.doesNotMatch(params.prompt[0].text, /禁止调用任何工具|，不用任何工具|，不调用工具/)
        const images = files.map(file => {
          assert.ok(params.prompt[0].text.includes('@' + file))
          return readFileSync(file)
        })
        const vision = files[0].endsWith('.png')
        if (model === 'quota' || (model === 'quota-lesson' && !vision)) text(quota)
        else if (model === 'permission') send({ method: 'session/request_permission', id: 200, params: { sessionId } })
        else if (model === 'filesystem') send({ method: 'fs/read_text_file', id: 201, params: { sessionId, path: 'private-only' } })
        else if (model === 'change-mode') update({ sessionUpdate: 'current_mode_update', currentModeId: 'plan' })
        else if (model === 'change-model') update({ sessionUpdate: 'config_option_update', configOptions: [{ id: 'model', currentValue: '9' }] })
        else if (model === 'change-permissions') update({ sessionUpdate: 'config_option_update', configOptions: [{ id: '_permissions', currentValue: 'always_allow' }] })
        else {
          for (const [i, file] of files.entries()) {
            if (model === 'partial' && i === 1) continue
            const kind = model === 'command' ? 'execute' : 'read'
            const call = { kind, toolCallId: String(i) }
            update({ ...call, sessionUpdate: 'tool_call', status: 'in_progress', locations: [] })
            const path = join(process.cwd(), model === 'outside' ? '../private-only' : file)
            update({ ...call, sessionUpdate: 'tool_call_update', status: 'completed', locations: [{ path }] })
          }
          if (!vision) {
            const extra = { sessionUpdate: 'tool_call', toolCallId: 'extra', title: 'private-only', status: 'pending' }
            if (model === 'plan-write') {
              update({ ...extra, kind: 'edit', rawInput: { content: 'private-only' },
                locations: [{ path: join(process.cwd(), '.plans', 'private-only.md') }] })
              // 即使后续还有其他异常事件，首个明确原因仍应保留。
              update({ ...extra, kind: 'other', locations: [] })
            }
            if (model === 'empty-path') update({ ...extra, kind: 'read', status: 'completed', locations: [{ path: '' }] })
            if (model === 'other-tool') update({ ...extra, kind: 'other', status: 'completed', locations: [] })
            if (model === 'permission-lesson') send({ method: 'session/request_permission', id: 203, params: { sessionId } })
            if (model === 'wrong-session') send({ method: 'session/update', params: { sessionId: 'private-only', update: extra } })
          }
          const [first, second] = vision ? images.map(readDigits) : []
          const answer = JSON.stringify(vision ? { first, second } : lessonFor(params.prompt[0].text, images.length))
          if (!vision && model === 'broken-lesson') {
            // 外层格式错误，仍有可独立解析的 family 和第一页对象。
            text('{"family":{"opening":"private-only"},"pages":[{"number":1},"coach":{}}]}')
          } else {
            text(answer.slice(0, 18))
            text(answer.slice(18))
          }
        }
      }
      send({ id, result: { stopReason: 'end_turn' } })
    }
  }
}
