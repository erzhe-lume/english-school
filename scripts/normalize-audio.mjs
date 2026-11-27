/**
 * 把 2026-06 那套听力音频的命名收口成规范名，并生成音频清单。
 *
 * 背景：早先为了对上库里 sections.audio_file 的字面值，复制过一份去前缀的
 * `2026-06-set-01.mp3`，于是目录里出现两份字节完全相同的文件。
 * 从这版起统一用 `cet6-YYYY-MM-set-0N.mp3`，去前缀副本删掉。
 *
 * 用法：
 *   node scripts/normalize-audio.mjs --dry-run
 *   node scripts/normalize-audio.mjs
 */
import Database from 'better-sqlite3'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const AUDIO_DIR = path.join(ROOT, 'data/audio')
const SEED = path.join(ROOT, 'data/seed/papers.json')
const DB_PATH = process.env.DB_PATH
  ? path.resolve(ROOT, process.env.DB_PATH)
  : path.join(ROOT, 'server/data/app.db')
const dryRun = process.argv.includes('--dry-run')

/** 旧名 → 规范名。只处理明确有前缀差异的，不做模糊猜测。 */
const RENAMES = new Map([['2026-06-set-01.mp3', 'cet6-2026-06-set-01.mp3']])

const toCanonical = (name) => RENAMES.get(name) || name

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

function normalizeSeed() {
  const raw = fs.readFileSync(SEED, 'utf8')
  const data = JSON.parse(raw)
  let changed = 0
  for (const paper of data) {
    for (const section of paper.sections || []) {
      if (!section.audioFile) continue
      const next = toCanonical(section.audioFile)
      if (next !== section.audioFile) {
        section.audioFile = next
        changed += 1
      }
    }
  }
  if (changed && !dryRun) {
    fs.writeFileSync(SEED, `${JSON.stringify(data, null, 2)}\n`)
  }
  return changed
}

function normalizeDb() {
  const db = new Database(DB_PATH)
  let changed = 0
  const tx = db.transaction(() => {
    for (const [from, to] of RENAMES) {
      const info = db.prepare('UPDATE sections SET audio_file = ? WHERE audio_file = ?').run(to, from)
      changed += info.changes
    }
  })
  if (!dryRun) tx()
  db.close()
  return changed
}

/** 清单入库（Git 跟踪），新克隆的人能据此知道缺哪些文件、从哪来。 */
function writeInventory() {
  const files = fs
    .readdirSync(AUDIO_DIR)
    .filter((name) => name.toLowerCase().endsWith('.mp3'))
    .sort()
  const items = files.map((name) => {
    const filePath = path.join(AUDIO_DIR, name)
    const stat = fs.statSync(filePath)
    const match = /^cet([46])-(\d{4})-(\d{2})-set-(\d{2})\.mp3$/i.exec(name)
    return {
      file: name,
      level: match ? `cet${match[1]}` : null,
      paperId: match ? `cet${match[1]}-${match[2]}-${match[3]}-set-${match[4]}` : null,
      bytes: stat.size,
      sha256: sha256(filePath).slice(0, 16),
    }
  })
  const duplicates = Object.entries(
    items.reduce((acc, item) => {
      acc[item.sha256] = acc[item.sha256] || []
      acc[item.sha256].push(item.file)
      return acc
    }, {}),
  )
    .filter(([, list]) => list.length > 1)
    .map(([hash, list]) => ({ sha256: hash, files: list }))
  const payload = {
    note: '音频不入库（版权与体积），本清单用于核对缺哪些文件；详见 README.md。',
    count: items.length,
    uniqueCount: items.length - duplicates.reduce((acc, item) => acc + item.files.length - 1, 0),
    duplicates,
    items,
  }
  if (!dryRun) {
    fs.writeFileSync(path.join(AUDIO_DIR, 'inventory.json'), `${JSON.stringify(payload, null, 2)}\n`)
  }
  return payload
}

const seedChanged = normalizeSeed()
const dbChanged = normalizeDb()
const removed = []
for (const [from, to] of RENAMES) {
  const fromPath = path.join(AUDIO_DIR, from)
  const toPath = path.join(AUDIO_DIR, to)
  if (!fs.existsSync(fromPath)) continue
  if (!fs.existsSync(toPath) || sha256(fromPath) !== sha256(toPath)) {
    console.warn(`跳过 ${from}：目标 ${to} 不存在或内容不同，需人工确认。`)
    continue
  }
  if (!dryRun) fs.rmSync(fromPath)
  removed.push(from)
}
const inventory = writeInventory()
console.log(
  `${dryRun ? '[dry-run] ' : ''}seed 改 ${seedChanged} 处，库改 ${dbChanged} 行，删除重复 ${removed.length} 个；` +
    `清单 ${inventory.count} 个文件 / ${inventory.uniqueCount} 份不同内容，重复组 ${inventory.duplicates.length}。`,
)
