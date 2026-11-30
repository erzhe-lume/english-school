/**
 * 听力音频体检：对着 data/audio/inventory.json 逐一核对文件在不在、字节数对不对。
 *
 * 为什么需要它：音频（128 份 / 约 1.74 GB）不进 Git，但题库里 128 个听力小节
 * 是 1:1 指向这些文件的。换一台机器、clone 完就跑 `npm run seed` 的人，
 * 如果不先跑这个脚本，只会看到「听力全 404」而不知道缺的是什么。
 *
 * 用法：
 *   node scripts/audio-check.mjs            # 体检，缺文件时退出码 1
 *   node scripts/audio-check.mjs --quiet    # 只打印结论
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const AUDIO_DIR = process.env.AUDIO_DIR ? path.resolve(process.env.AUDIO_DIR) : path.join(ROOT, 'data', 'audio')
const INVENTORY = path.join(AUDIO_DIR, 'inventory.json')
const quiet = process.argv.includes('--quiet')

if (!fs.existsSync(INVENTORY)) {
  console.error(`✗ 找不到 ${path.relative(ROOT, INVENTORY)}：音频清单本身缺失，无法核对。`)
  process.exit(1)
}

const inventory = JSON.parse(fs.readFileSync(INVENTORY, 'utf8'))
const items = Array.isArray(inventory) ? inventory : (inventory.items ?? [])
const missing = []
const sizeMismatch = []
let totalBytes = 0

for (const item of items) {
  const file = item.file || item.name
  if (!file) continue
  const full = path.join(AUDIO_DIR, file)
  if (!fs.existsSync(full)) {
    missing.push(file)
    continue
  }
  const stat = fs.statSync(full)
  totalBytes += stat.size
  const expected = Number(item.bytes ?? item.size ?? 0)
  if (expected > 0 && Math.abs(stat.size - expected) > 1024) {
    sizeMismatch.push(`${file}（清单 ${expected} B，磁盘 ${stat.size} B）`)
  }
}

const human = `${(totalBytes / 1024 / 1024 / 1024).toFixed(2)} GB`
if (!quiet) {
  console.log(`音频目录：${AUDIO_DIR}`)
  console.log(`清单条目：${items.length}  磁盘命中：${items.length - missing.length}  合计 ${human}`.replace(/\u3000/g, " "))
}

if (missing.length) {
  console.error(`✗ 缺 ${missing.length} 份音频（听力小节会 404）：`)
  for (const file of missing.slice(0, 10)) console.error(`    ${file}`)
  if (missing.length > 10) console.error(`    …还有 ${missing.length - 10} 份`)
  console.error('  取回方式二选一：')
  console.error('    npm run fetch:bfb:audio     # 从在线题库逐组下载并合成整卷 mp3')
  console.error('    AUDIO_DIR=<资料盘路径> npm start   # 或直接指向已有音频目录')
  process.exit(1)
}

if (sizeMismatch.length) {
  console.error(`✗ ${sizeMismatch.length} 份音频字节数与清单不符：`)
  for (const line of sizeMismatch.slice(0, 10)) console.error(`    ${line}`)
  process.exit(1)
}

console.log(`✓ ${items.length} 份音频齐全，合计 ${human}`)
