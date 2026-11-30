/**
 * 把 `data/source/extracted/listening-extra.json` 里补出来的听力原文写回种子。
 *
 * 这几套（2016-12、2019-06）站点和资料包都没有结构化原文，只能从 OCR 过的
 * 「听力原文」PDF 里抽；同一场的第三套复用第一套音频，所以原文也一起继承。
 *
 *   node scripts/import-listening-extra.mjs           # 预演
 *   node scripts/import-listening-extra.mjs --write   # 写回 data/seed/papers.json
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const SEED = path.join(ROOT, 'data', 'seed', 'papers.json')
const SRC = path.join(ROOT, 'data', 'source', 'extracted', 'listening-extra.json')
const WRITE = process.argv.includes('--write')

const extra = JSON.parse(fs.readFileSync(SRC, 'utf8'))
const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const byId = new Map(papers.map((paper) => [paper.id, paper]))

/** 同场第三套与第一套共用音频，原文也跟着复制。 */
function aliasFor(paperId) {
  const match = paperId.match(/^(cet[46]-\d{4}-\d{2})-set-01$/)
  return match ? `${match[1]}-set-03` : null
}

let written = 0
const report = []
for (const [paperId, groups] of Object.entries(extra)) {
  const targets = [paperId, aliasFor(paperId)].filter(Boolean)
  for (const targetId of targets) {
    const paper = byId.get(targetId)
    if (!paper) {
      report.push(`${targetId}：种子没有这套`)
      continue
    }
    const section = (paper.sections || []).find((item) => item.type === 'listening')
    if (!section) {
      report.push(`${targetId}：没有听力小节`)
      continue
    }
    section.meta ||= {}
    const current = Array.isArray(section.meta.transcripts) ? section.meta.transcripts : []
    if (current.length > 0) {
      report.push(`${targetId}：已有 ${current.length} 组原文，跳过`)
      continue
    }
    const transcripts = groups.map((group) => ({ label: group.label, transcript: group.transcript }))
    section.meta.transcripts = transcripts
    section.meta.transcriptSource = 'ocr'
    written += 1
    report.push(`${targetId}：写入 ${transcripts.length} 组 / ${sumLength(transcripts)} 字符`)
  }
}

function sumLength(list) {
  return list.reduce((total, item) => total + item.transcript.length, 0)
}

for (const line of report) console.log(line)
if (WRITE) {
  fs.writeFileSync(SEED, `${JSON.stringify(papers, null, 2)}\n`)
  console.log(`已写入 ${SEED}：${written} 节`)
} else {
  console.log('（预演）加 --write 才写回种子')
}
