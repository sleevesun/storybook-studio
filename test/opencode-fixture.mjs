// 只模拟官方组件在隔离会话里可见的消息，不调用真实服务。
import assert from 'node:assert/strict'
import { appendFileSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createInterface } from 'node:readline'
import { readDigits, sampleLesson } from './guide-fixtures.mjs'

const [log, ...args] = process.argv.slice(2)
const command = args.join(' ')
const config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT || '{}')
const model = config.model
if (command === '--version') console.log('opencode v2.6.7')
else if (command === 'models --standalone') {
  assert.equal(relative(realpathSync(process.env.HOME), process.cwd()), '')
  process.stdout.write('opencode/deepseek-v4.1-flash-free\r\nopencode/paid\r\nother/mock-free\r\n')
} else {
  assert.equal(command, 'acp')
  assert.notEqual(relative(realpathSync(process.env.HOME), process.cwd()), '')
  assert.equal(process.env.USERPROFILE, process.env.HOME)
  assert.equal(process.env.XDG_DATA_HOME, join(process.env.HOME, 'data'))
  assert.equal(relative(realpathSync(process.env.TEMP), process.cwd()), '')
  assert.equal(process.env.TMPDIR, process.env.TEMP)
  assert.equal(process.env.TMP, process.env.TEMP)
  assert.equal(config.username, 'Reader')
  assert.equal(process.env.OPENCODE_DISABLE_AGENTS_MD, '1')
  assert.equal(process.env.OPENCODE_API_KEY, undefined)
  assert.equal(config.small_model, model)
  assert.equal(config.share, 'disabled')
  assert.deepEqual(config.permissions, [{ action: '*', resource: '*', effect: 'deny' }])
  const sessionId = 'trial'
  const send = msg => console.log(JSON.stringify({ jsonrpc: '2.0', ...msg }))
  const update = update => send({ method: 'session/update', params: { sessionId, update } })
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line)
    if (method === 'initialize') {
      assert.equal(params.clientCapabilities.terminal, false)
      send({ id, result: { agentCapabilities: { promptCapabilities: { image: true } } } })
    } else if (method === 'session/new') {
      assert.deepEqual(params.mcpServers, [])
      send({ id, result: { sessionId, configOptions: [{ id: 'model',
        currentValue: model.includes('/wrong-') ? 'opencode/paid' : model.includes('/missing-') ? null : model,
        options: model.includes('/unlisted-') ? [] : [{ value: model }],
      }] } })
    } else {
      assert.equal(method, 'session/prompt')
      assert.equal(params.sessionId, sessionId)
      appendFileSync(log, JSON.stringify({ dir: process.cwd(), home: process.env.HOME, model }) + '\n')
      if (model.includes('/quota-')) {
        send({ id, error: { code: -32603, message: 'Internal error', data: { details: '429 quota private-only' } } })
        continue
      }
      const retry = { attempt: 1, nextRetryAt: new Date(Date.now() + 10000).toISOString(),
        error: { status: 429, message: 'private-only' } }
      if (model.includes('/limited-') || model.includes('/delayed-')) {
        const error = { code: -32603, message: 'Free usage limit reached private-only',
          data: { status: 429, retryAfterMs: 4065000 } }
        if (model.includes('/limited-')) send({ id, error })
        else update({ sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': { ...retry, error } } })
        continue
      }
      if (model.includes('/interrupted-')) {
        send({ id, result: { stopReason: 'cancelled', _meta: { 'opencode/retry': retry } } })
        continue
      }
      update({ sessionUpdate: 'session_info_update',
        _meta: { 'opencode/retry': model.includes('/retry-') ? retry : null } })
      update({ sessionUpdate: 'usage_update', used: 22, size: 10000,
        cost: { amount: model.includes('/cost-') ? 0.01 : 0, currency: 'USD' } })
      if (model.includes('/unknown-')) {
        send({ id, error: { code: -32603, message: 'private-only' } })
        continue
      }
      if (model.includes('/changed-')) update({ sessionUpdate: 'config_option_update',
        configOptions: [{ id: 'model', currentValue: 'opencode/paid' }] })
      if (model.includes('/tool-')) update({ sessionUpdate: 'tool_call', toolCallId: 'extra' })
      const images = params.prompt.slice(0, -1)
      assert.ok(images.every(image => image.type === 'image'))
      assert.match(params.prompt.at(-1).text, /禁止调用任何工具/)
      const vision = images[0].mimeType === 'image/png'
      const [first, second] = vision ? images.map(image => readDigits(Buffer.from(image.data, 'base64'))) : []
      const text = JSON.stringify(vision ? { first, second } : sampleLesson())
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
      send({ id, result: { stopReason: 'end_turn' } })
    }
  }
}
