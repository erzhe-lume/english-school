#!/usr/bin/env node
/**
 * 回填：用百分百英语的三个题库补齐「已有节里的空字段」（不是补节）。
 *
 *   · 听力：`options` 少于 4 个的题（早期从 PDF 抽时选项没抓全）→ 用听力库的
 *     `questions[].options[4] + stem + answer + analysis` 回填；
 *   · 写作：`meta.model` 为空的 → 回填范文 `essay` 与中译 `zhEssay`，题干为空时用 `directions`；
 *   · 翻译：`meta.reference` 为空的 → 回填参考译文 `ref` 与 `translation` 列。
 *
 * 只填空字段，不覆盖已有内容。用法：
 *   node scripts/backfill-baifenbai.mjs            # 预演
 *   node scripts/backfill-baifenbai.mjs --write    # 写回 data/seed/papers.json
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
  new Function('exports', text.replace(new RegExp(`const\\s+${variable}\\s*=`), 'exports.BANK ='))(sandbox)
  return sandbox.BANK
}

const pidOf = (item) =>
  `${item.type === '四级' ? 'cet4' : 'cet6'}-${item.year}-${String(item.month).padStart(2, '0')}-set-${String(item.setNum).padStart(2, '0')}`

const listening = new Map()
for (const item of loadBank('cet_listening_bank.js', 'CET_LISTENING_BANK')) {
  const byNumber = new Map()
  for (const group of item.groups ?? []) {
    for (const question of group.questions ?? []) byNumber.set(Number(question.num), question)
  }
  listening.set(pidOf(item), byNumber)
}

const writing = new Map()
for (const item of loadBank('cet_writing_bank.js', 'CET_WRITING_BANK')) {
  if (item.essay) writing.set(pidOf(item), item)
}

const translation = new Map()
for (const item of loadBank('cet_translation_bank.js', 'CET_TRANSLATION_BANK')) {
  if (item.ref) translation.set(pidOf(item), item)
}

/** Section A（选词填空 26–35）/ Section B（长篇阅读 36–45）的答案表。 */
const readings = new Map()
for (const item of loadBank('cet_reading2_bank.js', 'CET_READING2_BANK')) {
  const label = String(item.label ?? '')
  const kind = /长篇|匹配|Section\s*B/i.test(label) ? 'matching' : /选词|Section\s*A/i.test(label) ? 'cloze' : null
  if (!kind) continue
  const answers = new Map()
  for (const question of item.questions ?? []) {
    if (question.answer) answers.set(Number(question.num ?? question.no), String(question.answer).trim())
  }
  if (!answers.size) continue
  const key = pidOf(item)
  const bucket = readings.get(key) ?? {}
  bucket[kind] = answers
  readings.set(key, bucket)
}

const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8'))
const stats = { options: 0, stems: 0, answers: 0, models: 0, refs: 0, prompts: 0 }
const reports = []

for (const paper of papers) {
  for (const section of paper.sections) {
    if (section.type === 'listening') {
      const bank = listening.get(paper.id)
      if (!bank) continue
      let filled = 0
      for (const question of section.questions) {
        const source = bank.get(Number(question.no))
        if (!source) continue
        const options = Array.isArray(question.options) ? question.options : []
        if (options.length < 4 && Array.isArray(source.options) && source.options.length >= 4) {
          question.options = source.options.slice(0, 4).map((text, index) => ({ id: 'ABCD'[index], text }))
          stats.options += 1
          filled += 1
        }
        if (!String(question.stem ?? '').trim() && source.stem) {
          question.stem = source.stem
          stats.stems += 1
        }
        if (!String(question.answer ?? '').trim() && source.answer) {
          question.answer = source.answer
          stats.answers += 1
        }
        if (source.analysis && !String(question.explanation?.stemZh ?? '').trim()) {
          question.explanation = { ...(question.explanation ?? {}), zh: String(source.analysis).slice(0, 400) }
        }
      }
      if (filled) reports.push(`${paper.id} 听力补选项 ${filled} 题`)
    }

    if (section.type === 'cloze' || section.type === 'matching') {
      const bank = readings.get(paper.id)?.[section.type]
      if (!bank) continue
      let filled = 0
      for (const question of section.questions) {
        if (String(question.answer ?? '').trim()) continue
        const answer = bank.get(Number(question.no))
        if (!answer) continue
        question.answer = answer
        filled += 1
      }
      if (filled) {
        stats.answers += filled
        reports.push(`${paper.id} ${section.type} 补答案 ${filled} 条`)
      }
    }

    if (section.type === 'writing') {
      const source = writing.get(paper.id)
      if (!source) continue
      if (!String(section.meta?.model ?? '').trim()) {
        section.meta = { ...(section.meta ?? {}), model: String(source.essay).trim() }
        if (source.zhEssay && !String(section.meta.modelZh ?? '').trim()) section.meta.modelZh = String(source.zhEssay).trim()
        stats.models += 1
        reports.push(`${paper.id} 写作补范文 ${String(source.essay).trim().length} 字符`)
      }
      if (!String(section.passage ?? '').trim() && source.directions) {
        section.passage = String(source.directions).trim()
        stats.prompts += 1
      }
      if (!String(section.meta?.title ?? '').trim() && source.topic) {
        section.meta = { ...(section.meta ?? {}), title: String(source.topic) }
      }
    }

    if (section.type === 'translation') {
      const source = translation.get(paper.id)
      if (!source) continue
      if (!String(section.meta?.reference ?? '').trim()) {
        section.meta = { ...(section.meta ?? {}), reference: String(source.ref).trim() }
        stats.refs += 1
        reports.push(`${paper.id} 翻译补译文 ${String(source.ref).trim().length} 字符`)
      }
      if (!String(section.translation ?? '').trim()) section.translation = String(source.ref).trim()
      if (!String(section.passage ?? '').trim() && source.passageZh) section.passage = String(source.passageZh).trim()
    }
  }
}

console.log(reports.slice(0, 30).join('\n'))
if (reports.length > 30) console.log(`… 另有 ${reports.length - 30} 条`)
console.log('回填统计', JSON.stringify(stats))

if (write && Object.values(stats).some((value) => value > 0)) {
  fs.copyFileSync(PAPERS, `${PAPERS}.bak-before-backfill`)
  fs.writeFileSync(PAPERS, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log(`写回 ${path.relative(ROOT, PAPERS)}`)
}
