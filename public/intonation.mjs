// 仅处理合成语音。以 24 kHz 单声道分析有声段，按基音周期重叠相加（TD-PSOLA）。
// 不改动句子长度、停顿与音频缓存。中性档在解码前直接走原来的播放路径。
const rate = 24000
const hop = 144 // 每 6 ms 分析一次
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

function pitchTrack(input) {
  // 降采样只用于找周期，最终合成使用原始采样点。约 70–430 Hz。
  const reduced = new Float32Array(Math.floor(input.length / 4))
  for (let j = 0; j < reduced.length; j++) {
    const i = 4 * j
    reduced[j] = (input[i] + input[i + 1] + input[i + 2] + input[i + 3]) * .25
  }
  const period = new Float32Array(Math.floor(input.length / hop))
  const level = new Float32Array(period.length)
  const scores = new Float32Array(88)
  for (let frame = 0; frame < period.length; frame++) {
    const middle = frame * hop / 4
    if (middle < 132 || middle + 132 >= reduced.length) continue
    let power = 0
    for (let i = middle - 65; i < middle + 65; i++) power += reduced[i] ** 2
    level[frame] = Math.sqrt(power / 130)
    if (level[frame] < .004) continue
    let best = 0
    for (let lag = 13; lag < scores.length; lag++) {
      const start = middle - 72 - (lag >> 1)
      let xy = 0, xx = 0, yy = 0
      for (let i = start; i < start + 144; i++) {
        const x = reduced[i], y = reduced[i + lag]
        xy += x * y
        xx += x * x
        yy += y * y
      }
      const score = xy / Math.sqrt(xx * yy + 1e-15)
      scores[lag] = score
      if (score > best) best = score
    }
    // 优先选择第一个可靠的峰，避免把相隔两三个周期的相似波形当成低音。
    for (let lag = 14; lag <= 86; lag++) {
      const a = scores[lag - 1], b = scores[lag], c = scores[lag + 1]
      if (b < .64 || b < best - .105 || b < a || b <= c) continue
      period[frame] = 4 * (lag + .5 * (a - c) / (a + c - 2 * b))
      break
    }
  }
  return { period, level }
}

function markPulses(input, track, first, end) {
  // 从本段内最清晰的脉冲出发，向前后搜索相邻周期里同一相位的峰。
  let seed = first * hop
  for (let t = seed + 1; t < end * hop; t++) {
    if (Math.abs(input[t]) > Math.abs(input[seed])) seed = t
  }
  function walk(direction) {
    const points = []
    let current = seed
    while (true) {
      const p = track[clamp(Math.round(current / hop), first, end - 1)]
      const expected = current + Math.round(direction * p)
      if (expected < first * hop || expected >= end * hop) break
      const delta = Math.round(p * .12)
      let best = -1, pulse = expected
      for (let shift = -delta; shift <= delta; shift++) {
        let a = 0, b = 0, dot = 0
        for (let j = -32; j <= 32; j += 2) {
          const x = input[current + j], y = input[expected + shift + j]
          dot += x * y
          a += x * x
          b += y * y
        }
        const similarity = dot / Math.sqrt(a * b + 1e-15) - .08 * (shift / delta) ** 2
        if (similarity > best) {
          pulse = expected + shift
          best = similarity
        }
      }
      points.push(pulse)
      current = pulse
    }
    return points
  }
  return [...walk(-1).reverse(), seed, ...walk(1)]
}

function reshape(input, result, track, start, end, reference, amount, limit) {
  const marks = markPulses(input, track, start, end)
  if (marks.length < 6) return
  const from = marks[0], to = marks.at(-1)
  const sum = new Float32Array(to - from + 1)
  const weight = new Float32Array(sum.length)
  let source = 0, time = from
  while (time <= to) {
    while (source + 1 < marks.length && (marks[source] + marks[source + 1]) / 2 <= time) source++
    const pulse = marks[source]
    const p = track[clamp(Math.round(time / hop), start, end - 1)]
    // 以本句基音中位数为中心缩放音高起伏，保留说话人的音区。中文限制更小，保留声调。
    const shift = clamp(Math.log2(p / reference) * amount, -limit, limit)
    const target = Math.round(time)
    const left = source ? pulse - marks[source - 1] : p
    const right = source < marks.length - 1 ? marks[source + 1] - pulse : p
    for (let j = Math.max(from - target, -Math.floor(left)); j <= Math.min(to - target, right); j++) {
      const gain = .5 + .5 * Math.cos(Math.PI * j / (j < 0 ? left : right))
      const k = target + j - from
      sum[k] += gain * input[pulse + j]
      weight[k] += gain
    }
    time += p * 2 ** shift
  }
  const fade = Math.min((to - from) / 3, rate * .012)
  for (let i = 0; i < sum.length; i++) {
    const mix = Math.min(1, i / fade, (to - from - i) / fade)
    if (weight[i] > .1) result[from + i] = input[from + i] * (1 - mix) + sum[i] / weight[i] * mix
  }
}

export function shapeSpeech(input, intensity, chinese = false) {
  if (intensity === 50 || input.length < 1200 || !Number.isFinite(intensity)) return input
  const strength = clamp((intensity - 50) / 50, -1, 1)
  const { period, level } = pitchTrack(input)
  const voiced = period.filter(p => p > 0).sort()
  if (voiced.length < 7) return input
  const median = voiced[voiced.length >> 1]
  const result = input.slice()
  const amount = strength * (chinese ? .24 : strength < 0 ? .53 : .36)
  const limit = (chinese ? 1.45 : 2.8) / 12
  // 清音和不稳定片段原样保留，不在呼吸、辅音或停顿两侧拼接。
  for (let i = 0; i < period.length; ) {
    if (!period[i]) { i++; continue }
    const first = i++
    while (i < period.length && period[i] && Math.abs(Math.log2(period[i] / period[i - 1])) < .24) i++
    if (i - first >= 8) reshape(input, result, period, first, i, median, amount, limit)
  }
  // 顺着音节包络适度收敛或加强重读，静音不抬噪，保留原来的峰值余量。
  const levels = level.filter((value, i) => period[i] && value > 0).sort()
  const middle = levels[levels.length >> 1]
  let gain = 1, peak = 0
  for (let i = 0; i < result.length; i += hop) {
    const rms = level[Math.min(level.length - 1, i / hop)]
    const target = rms > .004 ? clamp((rms / middle) ** (.25 * strength), .78, 1.22) : 1
    const step = (target - gain) * .22 / hop
    for (let j = i; j < Math.min(i + hop, result.length); j++) {
      gain += step
      result[j] *= gain
      peak = Math.max(peak, Math.abs(result[j]))
    }
  }
  if (peak > .99) {
    for (let j = 0; j < result.length; j++) result[j] *= .99 / peak
  }
  return result
}

export function speechWave(samples) {
  const bytes = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(bytes)
  const tag = (i, s) => { for (let j = 0; j < s.length; j++) view.setUint8(i + j, s.charCodeAt(j)) }
  tag(0, 'RIFF')
  view.setUint32(4, bytes.byteLength - 8, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++)
    view.setInt16(44 + 2 * i, Math.round(clamp(samples[i], -1, 1) * 32767), true)
  return bytes
}

if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
  globalThis.onmessage = ({ data }) => {
    const wav = speechWave(shapeSpeech(data.samples, data.intensity, data.chinese))
    globalThis.postMessage(wav, [wav])
  }
}
