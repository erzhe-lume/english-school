import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

/* 极简 PNG 生成器：纯 zlib + CRC32，不引第三方库。
   图形是一本翻开的书：纸色圆角页 + 左侧朱砂书脊 + 三条灰色横线。
   缩小到 32px 仍然能读成「一本书」，不会糊成色块。 */

const PAPER = [245, 240, 230]
const PAGE = [250, 246, 238]
const VERMILION = [180, 67, 47]
const LINE = [196, 186, 170]

function crc32(buf) {
  let table = crc32.table
  if (!table) {
    table = crc32.table = new Uint32Array(256)
    for (let i = 0; i < 256; i += 1) {
      let value = i
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
      table[i] = value >>> 0
    }
  }
  let crc = 0xffffffff
  for (const byte of buf) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])))
  return Buffer.concat([length, typeBuf, data, crc])
}

function png(width, height, draw) {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 3 + 1)
    raw[rowStart] = 0
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = draw(x, y)
      const offset = rowStart + 1 + x * 3
      raw[offset] = r
      raw[offset + 1] = g
      raw[offset + 2] = b
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function rounded(x, y, left, top, w, h, r) {
  if (x < left || y < top || x >= left + w || y >= top + h) return false
  const cx = Math.min(Math.max(x, left + r), left + w - r)
  const cy = Math.min(Math.max(y, top + r), top + h - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

function makeIcon(size, padding) {
  const pad = Math.round(size * padding)
  const inner = size - pad * 2
  const radius = inner * 0.16
  const spineW = Math.round(inner * 0.15)
  const spineR = Math.max(2, Math.round(radius * 0.55))
  const lines = [0.34, 0.5, 0.66]
  const lineX0 = pad + spineW + inner * 0.1
  const lineX1 = pad + inner * 0.84
  const lineH = Math.max(2, Math.round(inner * 0.028))

  return png(size, size, (x, y) => {
    if (!rounded(x, y, pad, pad, inner, inner, radius)) return PAPER
    if (rounded(x, y, pad, pad, spineW + spineR, inner, spineR)) return VERMILION
    for (const pos of lines) {
      const top = Math.round(pad + inner * pos - lineH / 2)
      if (rounded(x, y, lineX0, top, lineX1 - lineX0, lineH, lineH / 2)) return LINE
    }
    return PAGE
  })
}

const dir = path.join('.', 'public', 'icons')
fs.mkdirSync(dir, { recursive: true })

for (const [name, size, padding] of [
  ['icon-192.png', 192, 0.05],
  ['icon-512.png', 512, 0.05],
  ['icon-maskable-512.png', 512, 0.12],
  ['apple-touch-icon.png', 180, 0.05],
]) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, makeIcon(size, padding))
  console.log(`${file} ${fs.statSync(file).size} B`)
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="过线">
  <rect width="512" height="512" fill="#f5f0e6"/>
  <rect x="25" y="25" width="462" height="462" rx="74" fill="#faf6ee"/>
  <rect x="25" y="25" width="98" height="462" rx="34" fill="#b4432f"/>
  <g fill="#c4baaa">
    <rect x="160" y="166" width="264" height="14" rx="7"/>
    <rect x="160" y="249" width="264" height="14" rx="7"/>
    <rect x="160" y="332" width="196" height="14" rx="7"/>
  </g>
</svg>
`
fs.writeFileSync(path.join(dir, 'icon.svg'), svg)
console.log(`${path.join(dir, 'icon.svg')} ${Buffer.byteLength(svg)} B`)
