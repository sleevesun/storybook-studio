import { inflateSync } from 'node:zlib'
import { candidates } from '../catalog.mjs'
import { card } from '../vision.mjs'

// 从实际发出的 PNG 读数，模拟服务拿不到请求里的预期数字。
export function readDigits(png) {
  const rows = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))
  function glyph(buf, i) {
    let pixels = ''
    for (let y = 0; y < 7; y++) for (let x = 0; x < 5; x++)
      pixels += buf[(45 + y * 20) * 491 + 43 + i * 112 + x * 16] === 0 ? '1' : '0'
    return pixels
  }
  const known = new Map()
  for (const digit of '01249') {
    const example = card(digit.repeat(4))
    known.set(glyph(inflateSync(example.subarray(41, 41 + example.readUInt32BE(33))), 0), digit)
  }
  return [0, 1, 2, 3].map(i => known.get(glyph(rows, i))).join('')
}

export const family = {
  opening:'一起找熊。', rhythm:'先慢后快。', caution:'别急着给答案。', reread:'交换角色。', game:'轮流模仿小熊的动作。',
  life:[{phrase:'Look at the bear.',zh:'看小熊。',use:'看到小熊玩偶时说。'}],
}
export function coach(text='看小熊。') {
  return {
    scene:'小熊藏在伞下。', how:'指向伞边，停一下。',cue:'伞边 → 小熊',originalZh:'小熊',
    lines:[{zh:text,use:'找小熊时说。',easy:'Look!'}],detailZh:['一只熊。'],
    questionZh:'小熊在哪里？',yesZh:'看到了！',noZh:'就在这里。',bridgeZh:'还有呢？',
    gesture:'A tiny bear!',gestureZh:'一只小熊！',other:'Let’s look over there.',otherZh:'我们去那边看看。',characters:[],review:'',
  }
}

export const sampleLesson = () => ({
  summary: '找小熊。', goal: '找一找。', beats: [{ number: 1, title: '小熊', tip: '指一指。' }], words: ['Bear'], family,
  pages: [1, 2].map(number => ({
    number, original: '', title: '小熊', script: 'Look at the bear.', coach: coach(),
    question: 'Where is the bear?', yes: 'There!', no: 'Here!', bridge: 'What else?',
    details: [{ label: '小熊', line: 'A tiny bear.' }], hint: '指着小熊。', vocab: [],
  })),
})

export const stubRuntime = {
  checkTool: async () => {}, checkAccount: async () => {}, runtimeStamp: async () => 'test1',
  discoverModels: async (id, checkImages) => id === 'buddy'
    ? { detected: true, models: ['hy4std', 'hy4flash', 'other', 'vision-one', 'cannot-read'] }
    : candidates(id, checkImages),
}
