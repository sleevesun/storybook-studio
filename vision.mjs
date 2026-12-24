import { randomInt } from 'node:crypto'
import { deflateSync, crc32 } from 'node:zlib'
import { ServiceError } from './catalog.mjs'

// 编号仅写在本地生成的测试图中，避免猜中提示词或使用真实书页。
// 5×7 字形比 3×5 更容易被不同视觉模型稳定识别，测试图仍然只在本机生成。
const glyph = [
  '11111 10001 10001 10001 10001 10001 11111',
  '00100 01100 00100 00100 00100 00100 01110',
  '11111 00001 00001 11111 10000 10000 11111',
  '11111 00001 00001 11111 00001 00001 11111',
  '10001 10001 10001 11111 00001 00001 00001',
  '11111 10000 10000 11111 00001 00001 11111',
  '11111 10000 10000 11111 10001 10001 11111',
  '11111 00001 00010 00100 01000 01000 01000',
  '11111 10001 10001 11111 10001 10001 11111',
  '11111 10001 10001 11111 00001 00001 11111',
].map((s) => s.replaceAll(' ', ''))

function u32(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
function chunk(name, bytes) {
  const data = Buffer.concat([Buffer.from(name), bytes])
  return Buffer.concat([u32(bytes.length), data, u32(crc32(data))])
}
function testNumber() {
  const digits = '01249'
  let value = digits[1 + randomInt(digits.length - 1)]
  for (let i = 1; i < 4; i++) value += digits[randomInt(digits.length)]
  return value
}
export function card(value) {
  const width = 490,
    height = 210,
    raw = Buffer.alloc((width + 1) * height, 255)
  for (let y = 0; y < height; y++) raw[y * (width + 1)] = 0
  for (const [i, n] of [...value].entries()) {
    for (let y = 0; y < 140; y++) {
      for (let x = 0; x < 80; x++) {
        if (glyph[n][Math.floor(y / 20) * 5 + Math.floor(x / 16)] === '1') {
          raw[(35 + y) * (width + 1) + 34 + i * 112 + x] = 0
        }
      }
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', Buffer.concat([u32(width), u32(height), Buffer.from([8, 0, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
export async function verifyVision(call, signal, candidate = {}) {
  const numbers = [testNumber(), testNumber()]
  while (numbers[1] === numbers[0]) numbers[1] = testNumber()
  const hy4 = ['buddy', 'workbuddy'].includes(candidate.provider) && /^hy4/i.test(candidate.model)
  const watch = new AbortController()
  const combined = AbortSignal.any([signal, watch.signal])
  const stop = message => watch.abort(new ServiceError(message, 'vision'))
  let idle
  const reset = () => {
    if (combined.aborted) return
    clearTimeout(idle)
    idle = setTimeout(() => stop('识图请求连续 90 秒没有新输出，请检查网络和模型服务后重试。'), 90_000)
  }
  // HY4 使用和正式备课相同的简短推理与增量通道。只有实际内容可以续期。
  const limit = hy4 ? setTimeout(() => stop('识图超时，已达到 4 分钟上限，请稍后重试。'), 240_000) : null
  reset()
  let result
  try {
    combined.throwIfAborted()
    result = await call({
      images: numbers.map(card),
      signal: combined,
      onActivity: hy4 ? reset : undefined,
      prompt:
        '两张图片上各有一个四位数，数字是大号黑色 5×7 字形。直接从左至右读图，把第一张的四位数填入 first，第二张填入 second。只能返回 JSON 对象，值为字符串，作答时不调用工具。看不到就填空字符串。',
      schema: {
        type: 'object',
        properties: { first: { type: 'string' }, second: { type: 'string' } },
        required: ['first', 'second'],
        additionalProperties: false,
      },
    })
    combined.throwIfAborted()
  } catch (error) {
    combined.throwIfAborted()
    throw error
  } finally {
    clearTimeout(idle)
    clearTimeout(limit)
  }
  if (String(result?.first) !== numbers[0] || String(result?.second) !== numbers[1]) {
    throw new ServiceError('没有正确读出两张测试图。可以重试或换用支持直接看图的模型。', 'vision')
  }
}
