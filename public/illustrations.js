const storyArt = (() => {
  const doodle = (content, view = '0 0 64 64', cl = '') =>
    `<svg viewBox="${view}" aria-hidden="true" class="${cl}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${content}</svg>`
  const umbrella = doodle(
    `<g transform="rotate(21 33 33)" stroke-width="2.8" stroke="#203555"><path d="M31 4v46q1 13-9 7c-2-1-2-4-2-6"/><path fill="#ffce3f" d="M4 34C6 2 54-3 59 32q-7-6-14 0-7-7-14 0-7-7-14 1-6-6-13 1Z"/>
<path d="M17 29q2-15 14-22 10 4 13 21" stroke-width="1.6"/><path d="m4 14-2 6m56-14-2 6m2 30-1 6M9 43v4" stroke="#3369af" stroke-width="3"/></g>`,
    '0 0 66 66',
    'emblem'
  )
  const redSock = doodle(
    `<g stroke-width="2.7" stroke="#293b4d" transform="rotate(18 32 34)"><path d="M18 10l25 1-2 25 10 6C64 51 49 64 36 58L14 47Z" fill="#ef5a3d"/><path d="M17 19l25 1m-25 5 24 1" stroke="#fff3ce" stroke-width="3.5"/><path d="M44 58q-2-11 9-13M17 37q11 3 7 13"/></g><path d="m48 6 3-4m0 11 7-1M10 23l-6-4" stroke-width="3.2"/>`,
    '0 0 64 64',
    'emblem'
  )
  const wagon = doodle(
    `<g stroke="#243956" stroke-width="2.7" transform="rotate(-8 32 32)">
<path d="M20 36 7 17m-3 2 7-5"/><path fill="#ed5542" d="M16 25h44l-4 19H20Z"/>
<path d="M23 30h28" stroke="#ffb89a" stroke-width="2.2"/><circle cx="27" cy="49" r="7" fill="#ffcf46"/><circle cx="49" cy="49" r="7" fill="#ffcf46"/><path d="M27 49h.1m22 0h.1" stroke-width="4"/>
<path d="m25 15-2-6m9 6 3-9m4 13 6-4" stroke="#467bb1"/></g>`,
    '0 0 64 64',
    'emblem'
  )
  const leafBoat = doodle(
    `<g stroke="#263951" stroke-width="2.5">
<path fill="#f86540" d="M7 23q9 5 16 4l-3-12 12 7 7-15 5 14 12-4-5 12 9-3Q47 52 23 43Q12 39 7 23Z"/>
<path d="M14 31q18 10 40-1M35 36l4-19m-2 12-9-5m8 9 11-7" stroke-width="1.9"/>
<path d="M5 48q6 4 13 0t13 0 13 0 13 0M18 56q7-3 13 0t13 0" stroke="#3979b2" stroke-width="2.9"/></g>`,
    '0 0 64 64',
    'emblem'
  )
  const rabbit = doodle(
    `<g stroke="#253c50" stroke-width="2.3">
<path d="M32 57C13 25 26 10 38 23c6 7 10 22 11 26 3-14 5-36 15-38 15-3 11 26-1 43 25 11 22 34 4 41H29C4 86 16 63 32 57Z" fill="#fffdf4"/>
<path d="m32 31 8 19m25-28-8 26" stroke="#ffc4ac" stroke-width="4"/>
<path d="M29 70v3m27-5v3" stroke-width="4.5"/><path d="M36 76q3 4 6 0 4 4 7-1m-9-2 4-.5" stroke-width="2"/>
<path d="M21 77h4m36-2h5" stroke="#ff9b73" stroke-width="4"/>
<path d="m65 89 23-36 7 4-23 35-9 4Z" fill="#ffbb30"/><path d="m84 58 8 5m-26 23 7 6M88 53q6-11 11-4 2 1-4 8" fill="#ef7656"/>
<path d="M10 96q40-12 84-5"/>
<path d="M23 92c-2-8 12-10 12-2 1 6-11 8-12 2Zm40-5c-1-7 11-10 13-2 2 7-11 10-13 2Z" fill="#fffdf4"/>
<path stroke-width="2.6" d="M9 57q-5-3-7-2m12-5-5-8m72-9 5-6" /></g>`,
    '0 0 103 103',
    'rabbit'
  )
  const sun = doodle(
    `<path stroke-width="2.5" d="M31 2v7m2 44-1 8M4 33l7-1m42-1h7M11 13l6 5m30 29 6 5M13 51l4-5m29-29 5-5"/><path fill="#ffd457" stroke-width="2" d="M50 32Q49 54 28 49C8 46 7 17 29 14Q49 11 50 32Z"/><path stroke-width="2.6" d="M24 28v2m14-2v2m-11 6q5 7 10 0"/>`,
    '0 0 64 64',
    'emblem'
  )
  const pencilMark = doodle(
    `<path fill="currentColor" stroke="none" d="M1 7.7Q18 .9 61 1.7L58 3C78 2 97 2 100 5c-12 0-23 .2-34 1.4q-6 .4-17 .1Q22 7.6 4 10L8 8l-7 1z"/>`,
    '0 0 100 11',
    'swash'
  )
  const ring = `<svg aria-hidden="true" viewBox="0 0 180 145" preserveAspectRatio="none"><path d="M145 22C96-11 5 12 7 76 8 156 173 161 172 67 171 22 97-4 57 19" fill="none" stroke-width="4" stroke="currentColor" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`
  const pine =
    'M0-82Q-1-71-9-59L-5-61Q-8-53-14-49L-11-50-15-45-7-47Q-11-37-21-32L-15-34-19-28-10-31Q-12-24-23-16L-18-17-25-11Q-17-10-4-14L-3 2 3 2 4-14Q13-11 23-11L17-16 22-15Q12-23 10-31L18-29 14-34 20-32Q11-39 8-47L16-45 10-51 14-50Q8-57 5-62L9-60Q3-69 0-82Z'
  function grove(seed, count, left, right, base, slope, size) {
    return Array.from({ length: count }, (_, i) => {
      const noise = (i * i * 7 + seed * 43 + i * 53) % 29
      const x = left + ((right - left) * i) / count,
        y = base + slope * (x - left) + noise * 0.75
      const factor = size * (0.55 + noise / 32)
      return `<use href="#pine" transform="translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${factor.toFixed(2)})"/>`
    }).join('')
  }
  const stageStars = [
    [114, 292, 0.74],
    [235, 167, 1],
    [321, 487, 0.64],
    [164, 603, 0.82],
    [1335, 183, 0.53],
    [109, 661, 0.5],
    [1130, 100, 0.62],
    [423, 82, 0.44],
  ]
  const stars = (points) =>
    points
      .map(
        ([x, y, s]) =>
          `<path transform="translate(${x},${y}) scale(${s})" d="M0-14Q1-2 10 0 0 2 0 14-1 2-10 0-1-2 0-14Z"/>`
      )
      .join('')
  const nightSky = `<svg class="sky" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
<defs><path id="pine" d="${pine}"/></defs>
<g fill="#ffe7aa">${Array.from({ length: 96 }, (_, i) => {
    const x = (i * 877 + 53) % 1427,
      y = ((i * 1177 + i * i * 65) % 809) + 39,
      s = (i % 5) * 0.27 + 0.58
    return `<circle cx="${x}" cy="${y}" r="${s}" opacity="${0.24 + (i % 7) * 0.077}"/>`
  }).join('')}
${stars(stageStars)}
<path d="M1210 134c-24 3-42 30-28 56 13 25 52 24 64-2-30 6-52-25-36-54Z" fill="#ffe4a4"/>
</g>
<g stroke="#84a2c8" opacity=".41" stroke-width="1.6" stroke-linecap="round">
<path d="M76 380q11-6 23-5c10-14 20-15 30-13 17-32 69-27 79 4 15-4 23 2 32 9l24 1-143 5m-64 10 103-3M1107 215l57-2c4-18 25-18 32-12 16-37 64-25 68-3 11-4 26-3 30 9l56 2m-155 12 110-6"/>
</g>
<g fill="#263f60"><path d="M0 699Q192 619 423 756T803 803Q945 735 1162 718T1440 638V900H0Z"/>${grove(1, 28, -10, 309, 685, 0.06, 0.4)}${grove(8, 30, 1150, 1470, 735, -0.26, 0.42)}</g>
<path d="M0 727C144 671 262 750 341 794Q531 904 740 865C978 794 1085 855 1440 703V900H0Z" fill="#1c3351"/>
<g fill="#10213b">${grove(3, 14, 0, 321, 730, 0.45, 1.5)}${grove(4, 13, 1130, 1470, 837, -0.53, 1.7)}
<path d="M0 691Q212 727 317 829T878 906Q1218 849 1440 657V900H0Z"/></g>
</svg>
<svg class="small-sky sky" viewBox="0 0 390 844" preserveAspectRatio="none" fill="none" aria-hidden="true">
<g fill="#ffe7aa">${stars([
    [48, 119, 0.58],
    [132, 75, 0.32],
    [241, 128, 0.52],
    [359, 153, 0.52],
    [62, 481, 0.34],
    [313, 458, 0.33],
  ])}
<path d="M307 76c-27 4-31 40-6 46 12 4 24-4 28-13-17 4-32-13-22-33Z" fill="#ffe4a4"/></g>
<g stroke="#89a5bf" stroke-width="1.3" opacity=".46" stroke-linecap="round"><path d="M262 127l22-4q4-9 16-5 7-14 22-13 15 1 18 13 9-3 17 2l17 1-37 4M42 146l36-2q5-12 15-9 10-21 27-12 7 3 9 11 12-7 21 4l20 2-53 4"/></g>
<g fill="#10213b">${grove(3, 9, -1, 100, 752, 0.56, 0.84)}${grove(8, 8, 300, 397, 800, -0.83, 0.96)}<path d="M0 726Q170 826 262 797T390 703V844H0Z"/></g>
</svg>`
  // 坐标为原图上的百分比。圈选目标跟着原图等比缩放，不受窗口尺寸影响。
  const targets = {
    bear0: [
      ['Bear', '小熊', 37, 47, 23, 32],
      ['umbrella', '雨伞', 36, 75, 12, 29],
      ['rain', '雨', 79, 33, 26, 27],
    ],
    bear1: [
      ['Bunny', '小兔', 85, 59, 15, 22],
      ['ears', '耳朵', 85, 56, 17, 13],
      ['path', '小路', 63, 74, 26, 12],
    ],
    bear2: [
      ['Bunny', '小兔', 66, 69, 31, 48],
      ['umbrella', '雨伞', 50, 22, 71, 39],
      ['bear', '小熊', 36, 50, 34, 39],
    ],
    bear3: [
      ['rainbow', '彩虹', 62, 19, 62, 30],
      ['Bunny', '小兔', 63, 59, 17, 32],
      ['sun', '太阳', 81, 22, 17, 23],
    ],
    train0: [
      ['moon', '月亮', 74, 10, 8, 12],
      ['Mia', '米娅', 80, 38, 28, 37],
      ['Teddy', '玩具熊', 17, 75, 23, 30],
      ['Duck', '小黄鸭', 35, 81, 14, 16],
    ],
    train1: [
      ['wagon', '小拖车', 59, 75, 32, 24],
      ['Mia', '米娅', 27, 23, 33, 37],
      ['Puppy', '小狗', 85, 68, 25, 32],
      ['wheels', '车轮', 65, 79, 22, 15],
    ],
    train2: [
      ['Teddy', '玩具熊', 28, 53, 25, 40],
      ['bow', '蝴蝶结', 29, 59, 14, 11],
      ['Mia', '米娅', 57, 26, 35, 38],
    ],
    train3: [
      ['Duck', '小黄鸭', 38, 57, 13, 19],
      ['Teddy', '玩具熊', 23, 54, 22, 39],
      ['Puppy', '小狗', 84, 74, 23, 24],
      ['sock', '袜子', 71, 89, 17, 12],
    ],
    train4: [
      ['Puppy', '小狗', 30, 42, 36, 33],
      ['sock', '袜子', 42, 65, 16, 30],
      ['Mia', '米娅', 79, 26, 31, 38],
      ['tail', '尾巴', 13, 30, 16, 25],
    ],
    train5: [
      ['toy box', '玩具箱', 22, 67, 40, 37],
      ['Teddy', '玩具熊', 9, 45, 16, 20],
      ['Duck', '小黄鸭', 21, 48, 11, 12],
      ['sock', '袜子', 50, 76, 10, 17],
      ['Puppy', '小狗', 74, 65, 22, 25],
    ],
    train6: [
      ['Puppy', '小狗', 70, 67, 37, 24],
      ['basket', '篮子', 70, 78, 55, 34],
      ['Mia', '米娅', 36, 25, 25, 23],
      ['sock', '袜子', 66, 79, 18, 11],
      ['moon', '月亮', 78, 11, 8, 13],
    ],
    leaf0: [
      ['Snail', '蜗牛', 19, 71, 22, 23],
      ['daisies', '雏菊', 88, 44, 23, 24],
      ['puddle', '水坑', 55, 74, 44, 30],
      ['Bear', '小熊', 23, 32, 30, 42],
    ],
    leaf1: [
      ['Bunny', '小兔', 71, 39, 25, 36],
      ['leaf', '叶子', 46, 76, 49, 27],
      ['Snail', '蜗牛', 46, 71, 19, 20],
      ['Bear', '小熊', 33, 28, 39, 42],
    ],
    leaf2: [
      ['leaf', '叶子', 32, 57, 61, 33],
      ['rock', '石头', 85, 51, 28, 44],
      ['Snail', '蜗牛', 42, 43, 35, 38],
    ],
    leaf3: [
      ['Bear', '小熊', 23, 32, 34, 43],
      ['Bunny', '小兔', 46, 37, 23, 41],
      ['boat', '小船', 77, 64, 40, 24],
      ['petals', '花瓣', 78, 47, 38, 12],
      ['rock', '石头', 29, 75, 20, 13],
    ],
    leaf4: [
      ['Snail', '蜗牛', 74, 55, 25, 28],
      ['daisies', '雏菊', 81, 29, 36, 27],
      ['Bear', '小熊', 21, 25, 17, 27],
      ['Bunny', '小兔', 32, 30, 10, 20],
      ['feelers', '触角', 68, 45, 10, 11],
    ],
    sock0: [
      ['Mia', '米娅', 76, 33, 27, 39],
      ['sun', '阳光', 27, 18, 22, 28],
      ['arms', '手臂', 71, 25, 49, 34],
    ],
    sock1: [
      ['sock', '袜子', 78, 59, 21, 52],
      ['foot', '脚', 42, 82, 23, 22],
      ['Mia', '米娅', 37, 36, 36, 49],
    ],
    sock2: [
      ['ball', '球', 58, 59, 20, 23],
      ['bear', '小熊', 84, 51, 24, 31],
      ['car', '小汽车', 72, 69, 24, 19],
      ['rocket', '火箭', 68, 45, 13, 24],
      ['box', '玩具箱', 60, 65, 77, 58],
    ],
    sock3: [
      ['curtain', '窗帘', 24, 48, 39, 79],
      ['Mia', '米娅', 58, 40, 27, 42],
    ],
    hero: [
      ['bed', '床', 83, 41, 32, 50],
      ['red', '红色', 86, 86, 13, 11],
      ['basket', '篮子', 82, 85, 34, 28],
      ['Mia', '米娅', 50, 54, 30, 36],
    ],
    sock4: [
      ['puppy', '小狗', 75, 52, 45, 49],
      ['sock', '袜子', 72, 78, 27, 23],
      ['paw', '爪子', 83, 70, 16, 17],
      ['dog', '小狗', 75, 52, 45, 49],
    ],
    sock5: [
      ['socks', '袜子', 49, 76, 38, 32],
      ['Puppy', '小狗', 64, 46, 33, 45],
      ['Mia', '米娅', 38, 24, 31, 38],
      ['toes', '脚趾', 50, 83, 28, 17],
    ],
  }
  for (const b of books) {
    b.pages.forEach((p, i) => {
      if (p.points) targets[b.id + i] = p.points
    })
  }
  Object.assign(glyphs, {
    Panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M13 4v16"/>',
    Headphones:
      '<path d="M3 16v-4a9 9 0 1 1 18 0v4M3 14a2 2 0 0 1 2-2h2v8H5a2 2 0 0 1-2-2Zm18 0a2 2 0 0 0-2-2h-2v8h2a2 2 0 0 0 2-2Z"/>',
    X: '<path d="M6 6l12 12M18 6 6 18"/>',
    Menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    Focus:
      '<circle cx="12" cy="12" r="3"/><path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3m0 6v3a2 2 0 0 1-2 2h-3m-6 0H6a2 2 0 0 1-2-2v-3"/>',
    Chat: '<path d="M20 11c0 4.4-3.7 8-8.4 8a10 10 0 0 1-3.8-.8L3 20l1.3-4.7A7.6 7.6 0 0 1 3 11a8.5 8.5 0 0 1 17 0Z"/><path d="M8.5 11h.1m3 0h.1m3 0h.1" stroke-width="2.3"/>',
    Bookmark: '<path d="M6 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4-6 4Z"/>',
    Rotate: '<path d="M3 11a9 9 0 1 1 3 8M3 5v6h6"/>',
    Film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16m10-16v16M3 9h4m10 0h4M3 15h4m10 0h4M7 12h10"/>',
    Back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
    Text: '<path d="M3 6h18M3 12h18M3 18h10"/>',
    SkipBack: '<path d="M5 5v14"/><path d="M19 5 9 12l10 7Z" fill="currentColor"/>',
    Skip: '<path d="M19 5v14"/><path d="m5 5 10 7-10 7Z" fill="currentColor"/>',
    MoonStar: '<path d="M20.8 13.7A9 9 0 0 1 10.3 3.2a9 9 0 1 0 10.5 10.5Z"/><path d="M17 3v5m-2.5-2.5h5"/>',
  })

  const emblem = body => doodle(
    '<g stroke="#243956" stroke-width="2.6">' + body + '</g>', '0 0 64 64', 'emblem'
  )
  const bookMarks = {
    bear: umbrella, sock: redSock, train: wagon, leaf: leafBoat,
    bubble: emblem(`<circle cx="23" cy="37" r="19" fill="#a8e4ff"/><circle cx="46" cy="16" r="11" fill="#f8b2ae"/>
      <circle cx="54" cy="43" r="5" fill="#ffdc67"/><path d="M10 36q0-10 11-12m20-8q0-4 4-5" stroke="white" stroke-width="4"/>`),
    quilt: emblem(`<g transform="rotate(-10 32 32)"><rect x="9" y="8" width="46" height="48" rx="9" fill="#72ace3"/>
      <path d="m31 17 5 10 11 1-8 8 3 11-11-5-9 5 2-11-8-8 11-2Z" fill="#ffda60"/>
      <path d="M16 14h32v36H16Z" stroke="#fff5d7" stroke-width="2" stroke-dasharray="3 5"/></g>`),
    moon: emblem(`<path d="M33 4a15 15 0 1 0 12 19Q27 27 33 4Z" fill="#ffcb3b"/>
      <path d="M5 33q4 24 26 24t28-24Z" fill="#5d9bcc"/><path d="M12 41q6 4 13 0t13 0 13 0" stroke="#edf6ff"/>
      <path d="M51 9v9m-5-4h10M7 17v6m-3-3h6" stroke="#eea524"/>`),
    cake: emblem(`<path d="M9 24q0-9 23-9t23 9v22c-2 13-46 13-46 0Z" fill="#b1dbf1"/>
      <path d="M9 32c5 10 14 9 15 1 4 13 13 8 15-1 4 9 12 6 16-1v-8c0-12-46-12-46 0Z" fill="#fffef5"/>
      <g fill="#f25641"><circle cx="20" cy="17" r="6"/><circle cx="38" cy="11" r="6"/><circle cx="41" cy="23" r="6"/></g>`),
    ball: emblem(`<circle cx="32" cy="32" r="26" fill="#ffce46"/>
      <path d="M9 20q22 17 38-9A26 26 0 0 0 9 20Z" fill="#559fd2"/>
      <path d="M6 35q30 16 50-12a26 26 0 1 1-50 12Z" fill="#fa6a4e"/><path d="M16 19q4-5 9-6" stroke="white" stroke-width="3"/>`),
    flower: emblem(`<path d="M33 31q-4 17 3 29m-2-6q-23 1-23-15 15-1 23 15Zm-1-6q4-14 21-14-4 13-21 14Z" fill="#67bb88"/>
      <g fill="#f77c52"><path d="M20 28q13-23 23 0 4 10-11 7-16 4-12-7Z"/><ellipse cx="15" cy="18" rx="4" ry="6"/><ellipse cx="26" cy="10" rx="4" ry="6"/>
      <ellipse cx="39" cy="10" rx="4" ry="6"/><ellipse cx="50" cy="18" rx="4" ry="6"/></g>`),
    drum: emblem(`<path d="M9 27q22-9 46 0l-4 24q-18 10-38 0Z" fill="#65acd7"/>
      <ellipse cx="32" cy="27" rx="23" ry="5" fill="#fffdf3"/><path d="M15 35q17 6 35 0M16 46q16 6 32 0" stroke="#fffdf3"/>
      <path d="M29 17C16 29 6 10 14 7q6-3 14 4l25 3v6Z" fill="#ffca77"/><path d="m6 12-3-4m6 15-6 1m28-2 4-1"/>`),
    shadow: emblem(`<path d="M43 30q17-9 14 2-5 28-36 22C8 51 3 40 17 31 6 11 34-1 39 17q3 7-2 12Z" fill="#ffda4c"/>
      <path d="M13 20 3 24q2 5 13 5Z" fill="#f67443"/><path d="M22 17v1" stroke-width="5"/><path d="M23 39q14 14 22-3-11 6-15 1" fill="#ffb12d"/>`),
    letter: emblem(`<path d="M25 25q-2 23-19 34m12-11Q39 50 40 39q-10-4-22 9Z" fill="#81c28b"/>
      <path d="m10 30 31-11m-30-2 28 15M20 10l10 28M15 36l20-25" stroke="#5789ad"/><circle cx="25" cy="24" r="6" fill="#ffcc54"/>
      <path d="m46 20 8-9m-4-4 4 4 5 1M42 35l12-4m-3-6 3 6 5 3"/>`),
    lights: emblem(`<g transform="rotate(28 32 32)"><path d="M34 16q6-9 10-9m-13 8q-1-9-8-10"/>
      <circle cx="32" cy="43" r="13" fill="#ffdc49"/><path d="M32 22C0 8 0 56 21 37Zm0 0c31-15 32 34 11 15Z" fill="#b2e5f3"/>
      <circle cx="32" cy="21" r="8" fill="#334e67"/></g><path d="m7 51 6-2m3 11 3-5m9 5 1-4" stroke="#eca429" stroke-width="3"/>`),
    hide: emblem(`<path d="M25 40C5 2 26-7 33 33 39-5 61 4 42 40" fill="#fffdf7"/>
      <path d="m21 17 6 16m17-15-5 14" stroke="#ffae9d" stroke-width="4"/>
      <path d="M12 36h37c17 0 17 20 0 20H12Z" fill="#da9259"/>
      <ellipse cx="13" cy="46" rx="9" ry="10" fill="#ffdb92"/><path d="M15 43q-7 0-3 6m15-7h13m-5 7h16" stroke-width="2"/>`),
    echo: emblem(`<path d="m4 53 19-34 12 17L46 24l15 29Z" fill="#78aad8"/>
      <path d="m14 35 9-16 11 16-8-3-4 5-3-5Zm22 0 10-11 9 14-8-3-4 4Z" fill="#fffdf5" stroke-width="2"/>
      <path d="M8 13q6 3 3 8m1-15q10 4 7 12m21-9q8 3 6 9m1-14q9 3 7 14" stroke="#f37345" stroke-width="3.3"/>`),
  }
  return { bookMarks, rabbit, sun, pencilMark, ring, nightSky, targets }
})()
