#!/usr/bin/env node
/**
 * 用百分百英语的阅读精讲题库补齐 `explanation`（解析）。
 *
 *   cet_train_bank.js    639 题，按题型分类（细节/推理/词义/主旨/态度/例证），
 *                        每题带 `answer_sentence`（定位句）、`keywords`（同义替换拆解）、
 *                        `explanation`（含干扰项点评）、`translation`（句译）
 *   cet_reading2_bank.js 选词填空 26–35 与长篇阅读 36–45 各 1,280 题，每题带 `analysis`
 *
 * 只补空字段，不覆盖已有解析（资料包那份 14 套的解析质量同样合格）。
 *
 * 用法：
 *   node scripts/import-baifenbai-analysis.mjs            # 预演
 *   node scripts/import-baifenbai-analysis.mjs --write    # 写回 data/seed/papers.json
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

/** train bank：按 (paperId, 题号) 索引；passageNum 用于交叉校验。 */
const train = new Map()
for (const level of Object.keys(loadBank('cet_train_bank.js', 'CET_TRAIN_BANK'))) {
  const bank = loadBank('cet_train_bank.js', 'CET_TRAIN_BANK')[level]
  for (const qtype of Object.keys(bank)) {
    for (const item of bank[qtype]) {
      const key = `${pidOf(item)}#${item.qnum}`
      train.set(key, {
        passageNum: Number(item.passageNum) || 0,
        locate: String(item.answer_sentence ?? '').trim(),
        synonyms: String(item.keywords ?? '').trim(),
        why: String(item.explanation ?? '').trim(),
        zh: String(item.translation ?? '').trim(),
        qtype: String(item.qtype ?? qtype).trim(),
      })
    }
  }
}

/** reading2：按 (paperId, Section A|B, 题号) 索引。 */
const reading2 = new Map()
for (const item of loadBank('cet_reading2_bank.js', 'CET_READING2_BANK')) {
  const label = String(item.label ?? '')
  const kind = /长篇|匹配|Section\s*B/i.test(label) ? 'matching' : /选词|Section\s*A/i.test(label) ? 'cloze' : null
  if (!kind) continue
  for (const question of item.questions ?? []) {
    const analysis = String(question.analysis ?? '').trim()
    if (!analysis) continue
    reading2.set(`${pidOf(item)}#${kind}#${Number(question.num ?? question.no)}`, analysis)
  }
}

const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8'))
const stats = { readingLocate: 0, readingWhy: 0, readingZh: 0, readingSynonyms: 0, readingQtype: 0, clozeWhy: 0, matchingWhy: 0 }
const perPaper = new Map()

const ensureExplanation = (question) => {
  if (!question.explanation || typeof question.explanation !== 'object') question.explanation = {}
  return question.explanation
}

for (const paper of papers) {
  let filled = 0
  for (const section of paper.sections) {
    if (section.type !== 'reading' && section.type !== 'cloze' && section.type !== 'matching') continue
    const passageNum = section.id.endsWith('-reading-6') ? 2 : 1
    for (const question of section.questions) {
      const no = Number(question.no)
      if (section.type === 'reading') {
        const entry = train.get(`${paper.id}#${no}`)
        if (!entry) continue
        // 题号 46–50 属第一篇、51–55 属第二篇；题库也带 passageNum，对不上就跳过，避免张冠李戴。
        if (entry.passageNum && entry.passageNum !== passageNum) continue
        const explanation = ensureExplanation(question)
        let touched = false
        if (!explanation.locate && entry.locate) {
          explanation.locate = entry.locate
          stats.readingLocate += 1
          touched = true
        }
        if (!explanation.why && entry.why) {
          explanation.why = entry.why
          stats.readingWhy += 1
          touched = true
        }
        if (!explanation.synonyms && entry.synonyms) {
          explanation.synonyms = entry.synonyms
          stats.readingSynonyms += 1
          touched = true
        }
        if (!explanation.zh && entry.zh) {
          explanation.zh = entry.zh
          stats.readingZh += 1
          touched = true
        }
        if (!explanation.qtype && entry.qtype) {
          explanation.qtype = entry.qtype
          stats.readingQtype += 1
          touched = true
        }
        if (touched) filled += 1
      } else {
        const analysis = reading2.get(`${paper.id}#${section.type}#${no}`)
        if (!analysis) continue
        const explanation = ensureExplanation(question)
        if (explanation.why) continue
        explanation.why = analysis
        if (section.type === 'cloze') stats.clozeWhy += 1
        else stats.matchingWhy += 1
        filled += 1
      }
    }
  }
  if (filled) perPaper.set(paper.id, filled)
}

console.log('补入题数：', perPaper.size, '套')
console.log('统计', JSON.stringify(stats))
const samples = [...perPaper.entries()].slice(0, 8).map(([id, n]) => `${id}:${n}`)
console.log('样例', samples.join(' '))
const totalFilled = Object.values(stats).reduce((sum, value) => sum + value, 0)
console.log('字段总补入', totalFilled)

if (write && totalFilled > 0) {
  fs.copyFileSync(PAPERS, `${PAPERS}.bak-before-analysis`)
  fs.writeFileSync(PAPERS, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log(`写回 ${path.relative(ROOT, PAPERS)}`)
}
