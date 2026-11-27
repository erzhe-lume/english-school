/**
 * 把四级真题听力音频从资料包复制到 data/audio/，并把文件名写回 data/seed/papers.json。
 *
 *   node scripts/import-cet4-audio.mjs            # 复制 + 写回 seed
 *   node scripts/import-cet4-audio.mjs --dry-run  # 只报告
 *
 * 之前 scripts/import-audio.mjs 只处理六级（cet6-*）。四级的源文件名是中文散名，
 * 没法靠规则推导，所以这里用显式映射表：一条记录对应一套卷的 listening 小节。
 * 复制是幂等且不覆盖的——目标已存在就跳过。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACK_ROOT =
  process.env.CET4_PACK ||
  process.env.PACK_ROOT ||
  'D:/dsh-work/quark-dl/英语四六级资料合集（2026年最新）'
const SOURCE_ROOT = path.join(
  PACK_ROOT,
  '【1】四六级真题及答案（2015.6-2026.6）',
  '四级真题及答案（2015.6-2026.6）',
  '【1】2015-2025年12月四级真题+听力+答案合集',
)
const AUDIO_DIR = path.join(ROOT, 'data/audio')
const SEED = path.join(ROOT, 'data/seed/papers.json')
const dryRun = process.argv.includes('--dry-run')

if (!fs.existsSync(SOURCE_ROOT)) {
  console.error(`[fatal] 四级资料目录不存在：${SOURCE_ROOT}`)
  console.error('        设置环境变量 CET4_PACK 指向「英语四六级资料合集」根目录后重试。')
  process.exit(2)
}

/** paperId → 资料包内的相对路径（相对 SOURCE_ROOT） */
const MAPPING = {
  'cet4-2022-06-set-01': '2022年06月CET4真题+解析+听力/04、听力音频/2022年06月四级听力（全1套）.mp3',
  'cet4-2022-09-set-01': '2022年09月CET4真题+解析+听力/04、听力音频/2022年09月四级听力（全1套）.mp3',
  'cet4-2022-12-set-01': '2022年12月CET4真题+解析+听力/04、听力音频/2022.12四级真题第1套听力.mp3',
  'cet4-2022-12-set-02': '2022年12月CET4真题+解析+听力/04、听力音频/2022.12四级真题第2套听力.mp3',
  'cet4-2023-03-set-01': '2023年03月CET真题+解析+听力/04、听力音频/2023年03月四级真题（3套相同）听力音频.mp3',
  'cet4-2023-06-set-01': '2023年06月CET4真题+解析+听力/04、听力音频/2023.06四级真题第1套听力音频.mp3',
  'cet4-2023-06-set-02': '2023年06月CET4真题+解析+听力/04、听力音频/2023.06四级真题第2套听力音频.mp3',
  'cet4-2024-06-set-01': '2024年06月CET4真题+解析+听力/2024年06月CET4/2024年6月四级真题-听力/2024年6月四级真题（第1套）.mp3',
  'cet4-2024-06-set-02': '2024年06月CET4真题+解析+听力/2024年06月CET4/2024年6月四级真题-听力/2024年6月四级真题（第2套）.mp3',
}

if (!fs.existsSync(AUDIO_DIR) && !dryRun) fs.mkdirSync(AUDIO_DIR, { recursive: true })

const seed = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const byId = new Map(seed.map((paper) => [paper.id, paper]))

const copied = []
const skipped = []
// seed 是否需要回写：与「有没有真的复制文件」分开算
let mutated = false
const missing = []

for (const [paperId, relative] of Object.entries(MAPPING)) {
  const paper = byId.get(paperId)
  if (!paper) {
    missing.push({ paperId, reason: 'seed 里没有这套卷' })
    continue
  }
  const sections = (paper.sections ?? []).filter((section) => section.type === 'listening')
  if (sections.length === 0) {
    missing.push({ paperId, reason: '这套卷没有 listening 小节' })
    continue
  }

  const from = path.join(SOURCE_ROOT, relative)
  if (!fs.existsSync(from)) {
    missing.push({ paperId, reason: `源文件不存在: ${relative}` })
    continue
  }

  const target = `${paperId}.mp3`
  const to = path.join(AUDIO_DIR, target)
  for (const section of sections) {
    if (section.audioFile !== target) {
      section.audioFile = target
      mutated = true
    }
  }

  if (fs.existsSync(to)) {
    skipped.push({ target, bytes: fs.statSync(to).size })
    continue
  }
  if (!dryRun) fs.copyFileSync(from, to)
  mutated = true
  copied.push({ target, source: relative, bytes: fs.statSync(from).size })
}

// 顺带统计：仍然没有音频的听力小节（源里没提供）
const noAudio = []
for (const paper of seed) {
  for (const section of paper.sections ?? []) {
    if (section.type === 'listening' && !section.audioFile) {
      noAudio.push(`${paper.id}/${section.id}`)
    }
  }
}

// 与「是否复制文件」解耦：mp3 早已存在时 copied 为空，但 seed 仍可能缺 audioFile。
if (!dryRun && (copied.length > 0 || mutated)) {
  fs.writeFileSync(SEED, `${JSON.stringify(seed, null, 2)}\n`, 'utf8')
}

console.log(
  JSON.stringify(
    {
      dryRun,
      copied: copied.length,
      skipped: skipped.length,
      missing,
      copiedBytes: copied.reduce((sum, item) => sum + item.bytes, 0),
      listeningWithoutAudio: noAudio,
      copiedList: copied.map((item) => `${item.target} (${(item.bytes / 1024 / 1024).toFixed(1)} MB)`),
    },
    null,
    2,
  ),
)
