#!/usr/bin/env node
// 把 data/source/extracted/cet46-papers.json 合并进 data/seed/papers.json。
//
//   node scripts/import-cet46.mjs --dry-run        # 只看会加几套
//   node scripts/import-cet46.mjs                  # 合并（默认丢掉答案少于 40 题的不完整卷）
//   node scripts/import-cet46.mjs --min-answers=0  # 全部合并（含残缺卷）
//   node scripts/import-cet46.mjs --no-audio       # 不处理音频（目前的来源没有音频）
//
// 合并后记得 npm run seed 才会进库。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EXTRACTED = path.join(ROOT, 'data', 'source', 'extracted', 'cet46-papers.json')
const SEED = path.join(ROOT, 'data', 'seed', 'papers.json')

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const minAnswers = Number((args.find((arg) => arg.startsWith('--min-answers=')) || '--min-answers=40').split('=')[1])

function answerCount(paper) {
  return paper.sections.reduce((sum, section) => sum + section.questions.filter((q) => q.answer).length, 0)
}

// 结构体检：缺骨架的「节」不能进库（进去就是一节做不了的题），但不必因此废掉整卷——
// 例如 2016-06 set-02 的写作题干在扫描件里没印，听力/阅读/翻译仍是完整可做的。
function sectionOk(section) {
  const meta = section.meta || {}
  // 有题但一条答案都没有的节，做完了也判不了分，不如不进库
  const questions = section.questions || []
  if (questions.length && !questions.some((q) => q.answer)) return false
  if (section.type === 'cloze') return (meta.bank || []).length >= 10
  if (section.type === 'matching') return (meta.paragraphs || []).length >= 10
  if (section.type === 'reading' || section.type === 'translation') return (section.passage || '').trim().length >= 120
  if (section.type === 'writing') return Boolean((section.passage || '').trim() || (meta.model || '').trim())
  return true
}

function sanitize(paper) {
  const removed = []
  const sections = paper.sections.filter((section) => {
    if (sectionOk(section)) return true
    removed.push(`${section.orderNo}:${section.type}`)
    return false
  })
  return { paper: { ...paper, sections }, removed }
}

function structuralIssues(paper) {
  return paper.sections.filter((section) => !sectionOk(section)).map((section) => `${section.type} 缺骨架`)
}

if (!fs.existsSync(EXTRACTED)) {
  console.error(`[fatal] 缺少 ${path.relative(ROOT, EXTRACTED)}：先跑 python scripts/extract-cet46.py`)
  process.exit(2)
}

const incoming = JSON.parse(fs.readFileSync(EXTRACTED, 'utf8'))
const seed = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const known = new Set(seed.map((paper) => paper.id))

// --update：已在库里但重新抽取后有更新的（例如这次补上 meta.transcripts），
// 用新抽取结果替换内容、保留原来的 orderNo，避免重复导入时永远拿到旧数据。
const update = args.includes('--update')
const updated = []
if (update) {
  for (const paper of incoming) {
    const index = seed.findIndex((item) => item.id === paper.id)
    if (index < 0) continue
    const { paper: clean, removed } = sanitize(paper)
    if (removed.length) console.log(`[warn] ${paper.id} 摘掉骨架缺失的节：${removed.join('、')}`)
    const before = JSON.stringify(seed[index].sections)
    const after = JSON.stringify(clean.sections)
    if (before === after) continue
    // 抽取脚本不产出音频信息：--update 时把库里已有的 audioFile 带过去，
    // 否则每次重抽都会把 B 站补来的音频路径清空。
    const previousAudio = new Map(
      (seed[index].sections || [])
        .filter((section) => section.audioFile)
        .map((section) => [section.type, section.audioFile]),
    )
    for (const section of clean.sections) {
      if (!section.audioFile && previousAudio.has(section.type)) section.audioFile = previousAudio.get(section.type)
    }
    // 同理，正文类内容只补不减：网页版真题（可搜索 PDF）没有听力原文与范文，
    // 而库里可能已经有资料包 OCR 出来的版本，重抽不能把它冲成空。
    const previousMeta = new Map(
      (seed[index].sections || []).map((section) => [section.type, section]),
    )
    for (const section of clean.sections) {
      const before = previousMeta.get(section.type)
      if (!before) continue
      const meta = section.meta ?? (section.meta = {})
      const previousSectionMeta = before.meta ?? {}
      const keepTranscripts =
        Array.isArray(previousSectionMeta.transcripts) && previousSectionMeta.transcripts.length > 0
      if (keepTranscripts && !(Array.isArray(meta.transcripts) && meta.transcripts.length > 0)) {
        meta.transcripts = previousSectionMeta.transcripts
      }
      for (const key of ['transcript', 'transcriptNote', 'model', 'modelZh', 'modelKeyWords', 'reference', 'keyPoints']) {
        const previous = previousSectionMeta[key]
        const filled = Array.isArray(previous) ? previous.length > 0 : Boolean(previous)
        const currentEmpty = Array.isArray(meta[key]) ? meta[key].length === 0 : !meta[key]
        if (filled && currentEmpty) meta[key] = previous
      }
      if (!section.passage && before.passage) section.passage = before.passage
      if (!section.translation && before.translation) section.translation = before.translation
    }
    seed[index] = { ...clean, orderNo: seed[index].orderNo }
    updated.push(paper.id)
  }
}

// --drop-invalid：库里已有的卷如果现在体检不通过（当初按宽标准进来的残卷），直接摘掉，
// 免得「真题页里点进去有一节做不了」这种坏体验留在库里。
const dropped = []
if (args.includes('--drop-invalid')) {
  for (let index = seed.length - 1; index >= 0; index -= 1) {
    const paper = seed[index]
    if (!incoming.some((item) => item.id === paper.id)) continue
    const issues = structuralIssues(paper)
    if (!issues.length) continue
    dropped.push(`${paper.id}（${issues.slice(0, 2).join('、')}）`)
    seed.splice(index, 1)
  }
}

const candidates = incoming.filter((paper) => !known.has(paper.id))
const kept = []
const skipped = []
for (const paper of candidates) {
  const { paper: clean, removed } = sanitize(paper)
  if (removed.length) console.log(`[warn] ${paper.id} 摘掉骨架缺失的节：${removed.join('、')}`)
  const answers = answerCount(clean)
  const total = clean.sections.reduce((sum, section) => sum + section.questions.length, 0)
  if (answers < minAnswers || !clean.sections.length) {
    skipped.push({ id: paper.id, answers, total, reason: removed.length ? `摘节后仅 ${answers} 答案` : '' })
    continue
  }
  kept.push(clean)
}

let nextOrder = seed.reduce((max, paper) => Math.max(max, paper.orderNo || 0), 0) + 1
for (const paper of kept) paper.orderNo = nextOrder++

const merged = [...seed, ...kept].sort((a, b) => (a.orderNo || 0) - (b.orderNo || 0))
const byLevel = merged.reduce((acc, paper) => {
  acc[paper.level] = (acc[paper.level] || 0) + 1
  return acc
}, {})

console.log(
  `候选 ${candidates.length} 套：合并 ${kept.length} 套，跳过 ${skipped.length} 套` +
    (skipped.length ? `（${skipped.map((item) => `${item.id} ${item.answers}/${item.total}${item.reason ? ' ' + item.reason : ''}`).join('、')}）` : ''),
)
if (updated.length) console.log(`按 --update 刷新了 ${updated.length} 套：${updated.join('、')}`)
if (dropped.length) console.log(`按 --drop-invalid 摘掉 ${dropped.length} 套：${dropped.join('、')}`)
console.log(`题库 ${merged.length} 套 ${JSON.stringify(byLevel)}`)

if (dryRun) {
  console.log('[dry-run] 未写入 papers.json')
  process.exit(0)
}

fs.writeFileSync(SEED, `${JSON.stringify(merged, null, 2)}\n`, 'utf8')
console.log(`[ok  ] 写入 ${path.relative(ROOT, SEED)}；接着跑 npm run seed`)
