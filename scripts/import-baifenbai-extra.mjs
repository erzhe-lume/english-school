#!/usr/bin/env node
/**
 * 用百分百英语的写作 / 翻译题库补齐仍缺的两节：
 *   data/source/online-bank/cet_writing_bank.js       140 套（题目 + 范文 + 中译 + 解析）
 *   data/source/online-bank/cet_translation_bank.js   140 套（中文原文 + 参考译文 + 词汇/衔接要点）
 *
 * 用法：
 *   node scripts/import-baifenbai-extra.mjs            # 预演
 *   node scripts/import-baifenbai-extra.mjs --write    # 写回 data/seed/papers.json
 *
 * 只补缺的节；已有写作/翻译节一律不覆盖（人工精校过的范文优先）。
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PAPERS = path.join(ROOT, 'data', 'seed', 'papers.json')
const DIR = path.join(ROOT, 'data', 'source', 'online-bank')

const write = process.argv.includes('--write')

const loadBank = (file, variable) => {
  const text = fs.readFileSync(path.join(DIR, file), 'utf8')
  const sandbox = {}
  new Function('exports', text.replace(`const ${variable} =`, 'exports.BANK ='))(sandbox)
  return sandbox.BANK
}

const writing = loadBank('cet_writing_bank.js', 'CET_WRITING_BANK')
const translation = loadBank('cet_translation_bank.js', 'CET_TRANSLATION_BANK')

const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8'))
const byId = new Map(papers.map((paper) => [paper.id, paper]))
const RANK = { writing: 1, listening: 2, cloze: 3, matching: 4, reading: 5, translation: 7 }
const paperIdOf = (item) =>
  `${item.type === '四级' ? 'cet4' : 'cet6'}-${item.year}-${String(item.month).padStart(2, '0')}-set-${String(item.setNum).padStart(2, '0')}`

const reports = []
let touched = 0

const base = (paperId, type, title, passageTitle, passage, durationMin, meta) => ({
  id: `${paperId}-${type}`,
  type,
  orderNo: 0,
  title,
  passageTitle,
  passage,
  translation: '',
  paragraphs: [],
  instructions: '',
  audioFile: '',
  durationMin,
  meta,
  questions: [],
})

for (const item of writing) {
  const paperId = paperIdOf(item)
  const paper = byId.get(paperId)
  if (!paper || !item.essay) continue
  if (paper.sections.some((section) => section.type === 'writing')) continue
  const section = base(
    paperId,
    'writing',
    '写作',
    'Writing',
    String(item.directions ?? '').trim(),
    30,
    {
      title: String(item.topic ?? ''),
      opening: '',
      materials: [],
      model: String(item.essay).trim(),
      modelZh: String(item.zhEssay ?? '').trim(),
      modelKeyWords: [],
    },
  )
  paper.sections.push(section)
  touched += 1
  reports.push(`${paperId} + writing（范文 ${section.meta.model.length} 字符，中译 ${section.meta.modelZh.length}）`)
}

for (const item of translation) {
  const paperId = paperIdOf(item)
  const paper = byId.get(paperId)
  if (!paper || !item.passageZh || !item.ref) continue
  if (paper.sections.some((section) => section.type === 'translation')) continue
  const section = base(
    paperId,
    'translation',
    '翻译',
    'Translation',
    String(item.passageZh).trim(),
    30,
    {
      reference: String(item.ref).trim(),
      keyPoints: Array.isArray(item.glossary) ? item.glossary.slice(0, 8) : [],
    },
  )
  section.translation = String(item.ref).trim()
  paper.sections.push(section)
  touched += 1
  reports.push(`${paperId} + translation（原文 ${section.passage.length} 字符，译文 ${section.translation.length}）`)
}

for (const paper of papers) {
  paper.sections.sort((left, right) => RANK[left.type] - RANK[right.type] || left.id.localeCompare(right.id))
  paper.sections.forEach((section, index) => {
    section.orderNo = index + 1
  })
}

console.log(reports.join('\n'))
console.log(`共补 ${touched} 节（${write ? '已写回' : '预演'}）`)

if (write && touched) {
  fs.copyFileSync(PAPERS, `${PAPERS}.bak-before-extra`)
  fs.writeFileSync(PAPERS, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log(`写回 ${path.relative(ROOT, PAPERS)}`)
}
