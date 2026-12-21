// 零依赖纯 JS QR Code 生成器（Byte 模式，ECC-L，支持 Version 1–6，最多 134 字节，足够局域网配对链接）。
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++) {
  GF_EXP[i] = x
  GF_LOG[x] = i
  x <<= 1
  if (x & 256) x ^= 0x11d
}
for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGenerator(degree) {
  let poly = [1]
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0)
    const factor = GF_EXP[i]
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], factor)
    }
    poly = next
  }
  return poly
}

function rsEncode(data, ecCount) {
  const gen = rsGenerator(ecCount)
  const res = new Uint8Array(ecCount)
  for (const b of data) {
    const factor = b ^ res[0]
    res.copyWithin(0, 1)
    res[ecCount - 1] = 0
    if (factor !== 0) {
      for (let i = 0; i < ecCount; i++) res[i] ^= gfMul(gen[i + 1], factor)
    }
  }
  return res
}

// [version, totalCodewords, ecPerBlock, blocks, alignmentCenters]
const VERSIONS = [
  null,
  { v: 1, total: 26, ec: 7, blocks: 1, align: [] },
  { v: 2, total: 44, ec: 10, blocks: 1, align: [6, 18] },
  { v: 3, total: 70, ec: 15, blocks: 1, align: [6, 22] },
  { v: 4, total: 100, ec: 20, blocks: 1, align: [6, 26] },
  { v: 5, total: 134, ec: 26, blocks: 1, align: [6, 30] },
  { v: 6, total: 172, ec: 18, blocks: 2, align: [6, 34] },
]

function chooseVersion(byteLen) {
  for (let v = 1; v < VERSIONS.length; v++) {
    const spec = VERSIONS[v]
    const dataCap = spec.total - spec.ec * spec.blocks
    // 4-bit mode + 8-bit length + bytes * 8
    if (byteLen + 2 <= dataCap) return spec
  }
  throw new Error('URL too long for QR')
}

function encodeData(bytes, spec) {
  const dataCap = spec.total - spec.ec * spec.blocks
  const bits = []
  const push = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1)
  }
  push(0b0100, 4) // Byte mode
  push(bytes.length, 8)
  for (const b of bytes) push(b, 8)
  const capBits = dataCap * 8
  push(0, Math.min(4, capBits - bits.length))
  while (bits.length % 8) bits.push(0)
  const data = []
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j]
    data.push(v)
  }
  for (let pad = 0; data.length < dataCap; pad++) data.push(pad % 2 === 0 ? 0xec : 0x11)

  const blockSize = Math.floor(dataCap / spec.blocks)
  const dataBlocks = []
  const ecBlocks = []
  for (let b = 0, off = 0; b < spec.blocks; b++) {
    const slice = data.slice(off, off + blockSize)
    off += blockSize
    dataBlocks.push(slice)
    ecBlocks.push(rsEncode(slice, spec.ec))
  }
  const out = []
  for (let i = 0; i < blockSize; i++) for (const blk of dataBlocks) out.push(blk[i])
  for (let i = 0; i < spec.ec; i++) for (const blk of ecBlocks) out.push(blk[i])
  return out
}

function formatBits(mask) {
  // ECC Level L = 01 (bits 01 + 3-bit mask)
  const data = (0b01 << 3) | mask
  let rem = data << 10
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10)
  }
  return ((data << 10) | rem) ^ 0x5412
}

export function qrMatrix(text) {
  const bytes = Buffer.from(String(text), 'utf8')
  const spec = chooseVersion(bytes.length)
  const size = spec.v * 4 + 17
  const mod = Array.from({ length: size }, () => new Int8Array(size).fill(-1))
  const isFn = Array.from({ length: size }, () => new Uint8Array(size))

  const setFn = (r, c, v) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      mod[r][c] = v ? 1 : 0
      isFn[r][c] = 1
    }
  }

  // Finder patterns + separators
  for (const [fr, fc] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ]) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
        const ring =
          inside &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4))
        setFn(fr + dr, fc + dc, ring ? 1 : 0)
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, i % 2 === 0 ? 1 : 0)
    setFn(i, 6, i % 2 === 0 ? 1 : 0)
  }

  // Alignment patterns
  for (const r of spec.align) {
    for (const c of spec.align) {
      if (isFn[r][c]) continue
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc))
          setFn(r + dr, c + dc, dist !== 1 ? 1 : 0)
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      setFn(8, i, 0)
      setFn(i, 8, 0)
    }
  }
  for (let i = 0; i < 8; i++) {
    setFn(8, size - 1 - i, 0)
    setFn(size - 1 - i, 8, 0)
  }
  setFn(size - 8, 8, 1)

  // Place data bits (mask 0: (r + c) % 2 === 0)
  const codewords = encodeData(bytes, spec)
  const mask = 0
  let bitIdx = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const upward = ((size - 1 - right) >> 1) % 2 === 0
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step
      for (let j = 0; j < 2; j++) {
        const c = right - j
        if (isFn[r][c]) continue
        let bit = 0
        if (bitIdx < codewords.length * 8) {
          bit = (codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1
          bitIdx++
        }
        if ((r + c) % 2 === 0) bit ^= 1
        mod[r][c] = bit
      }
    }
  }

  // Write format info
  const fmt = formatBits(mask)
  for (let i = 0; i <= 5; i++) setFn(8, i, (fmt >>> (14 - i)) & 1)
  setFn(8, 7, (fmt >>> 8) & 1)
  setFn(8, 8, (fmt >>> 7) & 1)
  setFn(7, 8, (fmt >>> 6) & 1)
  for (let i = 9; i < 15; i++) setFn(14 - i, 8, (fmt >>> (14 - i)) & 1)
  for (let i = 0; i < 8; i++) setFn(8, size - 1 - i, (fmt >>> i) & 1)
  for (let i = 0; i < 7; i++) setFn(size - 1 - i, 8, (fmt >>> (14 - i)) & 1)

  return mod
}

export function qrSvg(text, quiet = 3) {
  const m = qrMatrix(text)
  const n = m.length
  const total = n + quiet * 2
  const parts = []
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (m[r][c] === 1) parts.push(`M${c + quiet},${r + quiet}h1v1h-1z`)
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="局域网陪读二维码"><rect width="${total}" height="${total}" fill="#ffffff"/><path fill="#1c1c1a" d="${parts.join('')}"/></svg>`
}
