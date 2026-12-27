import test from 'node:test'
import assert from 'node:assert/strict'
import { shapeSpeech, speechWave } from '../public/intonation.mjs'

const rate = 24000
// 三段不同音高的有声信号，之间有短停顿。用过零点独立测量起伏，避开段落首尾。
function phrase() {
  const samples = new Float32Array(3 * rate)
  for (const [i, hz] of [120, 160, 210].entries()) {
    for (let j = 0; j < rate * .8; j++)
      samples[i * rate + j] = .48 * Math.sin(2 * Math.PI * hz * j / rate)
  }
  return samples
}
function frequency(samples, i) {
  let count = 0
  const start = i * rate + rate * .15
  for (let j = start; j < start + rate / 2; j++)
    if (samples[j] <= 0 && samples[j + 1] > 0) count++
  return 2 * count
}
const spread = samples => frequency(samples, 2) - frequency(samples, 0)

test('语气收敛和增强改变音高起伏，中文保留更多声调，时长和停顿不变', () => {
  const input = phrase()
  const calm = shapeSpeech(input, 0)
  const mild = shapeSpeech(input, 25)
  const chinese = shapeSpeech(input, 0, true)
  const lively = shapeSpeech(input, 100)
  assert.ok(spread(calm) < spread(mild) && spread(mild) < spread(input))
  assert.ok(spread(calm) < spread(chinese) && spread(chinese) < spread(input))
  assert.ok(spread(lively) > spread(input))
  for (const out of [calm, mild, chinese, lively]) {
    assert.equal(out.length, input.length)
    assert.ok(out.every(x => Number.isFinite(x) && Math.abs(x) < 1))
    assert.ok(Math.abs(frequency(out, 1) - 160) <= 2)
    assert.ok(out.subarray(rate * .85, rate * .95).every(x => x === 0))
  }
  assert.deepEqual(input, phrase())
})

test('中性档、短音和静音保留原音，结果可以按 24 kHz 单声道解码', () => {
  const input = phrase()
  assert.equal(shapeSpeech(input, 50), input)
  for (const samples of [new Float32Array(rate), input.slice(0, 500)]) {
    assert.deepEqual(shapeSpeech(samples, 100), samples)
  }
  const wave = Buffer.from(speechWave(input))
  assert.equal(wave.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wave.readUInt16LE(22), 1)
  assert.equal(wave.readUInt32LE(24), rate)
  assert.equal(wave.readUInt16LE(34), 16)
  assert.equal(wave.readUInt32LE(40), input.length * 2)
  assert.equal(wave.length, 44 + input.length * 2)
})
