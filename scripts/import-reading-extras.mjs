#!/usr/bin/env node
/**
 * 把 data/source/extracted/reading-extras.json 里补出来的「选词填空 / 长篇阅读」
 * 合并进 data/seed/papers.json，只补缺的节、不动已有节。
 *
 * 用发：
 *   node scripts/import-reading-extras.mjs            # 预演，只打印
 *   node scripts/import-reading-extras.mjs --write    # 写回 papers.json
 *
 * 约定：
 *   · 答案只从 data/source/extracted/answer-key.json 取（26–35 / 36–45），
 *     10 条答案不齐就整节跳过——宁缺不造。
 *   · 词义/词性用 data/seed/dictionary.json 回填，查不到就留空。
 *   · 插入后按「写作/听力/选词/匹配/阅读×2/翻译」重排 orderNo。
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PAPERS = path.join(ROOT, 'data', 'seed', 'papers.json')
const EXTRAS = path.join(ROOT, 'data', 'source', 'extracted', 'reading-extras.json')
const ANSWER_KEY = path.join(ROOT, 'data', 'source', 'extracted', 'answer-key.json')
const DICTIONARY = path.join(ROOT, 'data', 'seed', 'dictionary.json')

const write = process.argv.includes('--write')
const limitArg = process.argv.find((arg) => arg.startsWith('--limit='))
const limit = limitArg ? Number(limitArg.split('=')[1]) : 0

const readJson = (file, fallback) => {
  if (!fs.existsSync(file)) return fallback
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

const papers = readJson(PAPERS, [])
const extras = readJson(EXTRAS, [])
const answerKey = readJson(ANSWER_KEY, { papers: {} }).papers ?? {}
const dictionary = readJson(DICTIONARY, {}).entries ?? []

const lookup = new Map()
for (const entry of dictionary) {
  const word = String(entry.word ?? entry.headword ?? '').toLowerCase()
  if (!word || lookup.has(word)) continue
  lookup.set(word, {
    pos: String(entry.pos ?? ''),
    mean: String(entry.meaningCn ?? entry.meaning_cn ?? entry.meaning ?? entry.translation ?? '')
      .split('\n')[0]
      .slice(0, 60),
  })
}

const keyOf = (level, year, month, set) =>
  `${level}-${year}-${String(month).padStart(2, '0')}-set-${String(set).padStart(2, '0')}`

const RANK = { writing: 1, listening: 2, cloze: 3, matching: 4, reading: 5, translation: 7 }

const sectionBase = (id, type, title, passageTitle, extra = {}) => ({
  id,
  type,
  orderNo: 0,
  title,
  passageTitle,
  passage: '',
  translation: '',
  paragraphs: [],
  instructions: '',
  audioFile: '',
  durationMin: 10,
  meta: {},
  questions: [],
  ...extra,
})

const buildCloze = (paperId, entry, answers) => {
  const bank = entry.bank.slice(0, 15)
  const section = sectionBase(`${paperId}-cloze`, 'cloze', '选词填空', 'Section A', {
    passage: entry.passage,
    durationMin: 10,
    instructions: '从词库中为每个空选择最合适的单词。',
    meta: { bank },
  })
  section.questions = Array.from({ length: 10 }, (_, index) => {
    const no = 26 + index
    const answer = answers[String(no)] ?? answers[no]
    const word = bank.find((item) => item.id === answer)?.text ?? ''
    const meaning = lookup.get(word.toLowerCase()) ?? { pos: '', mean: '' }
    return {
      no,
      stem: `第 ${no} 空`,
      options: [],
      answer,
      explanation: { word, pos: meaning.pos, mean: meaning.mean, why: '' },
      keyWords: [],
    }
  })
  return section
}

const buildMatching = (paperId, entry, answers) => {
  const paragraphs = entry.paragraphs.slice(0, 15)
  const section = sectionBase(`${paperId}-matching`, 'matching', '长篇阅读', 'Section B', {
    passageTitle: 'Section B',
    durationMin: 15,
    instructions: '把每个句子匹配到对应的段落。一个段落可以重复使用，也可以不用。',
    paragraphs: paragraphs.map((item) => ({ en: item.text, zh: '' })),
    meta: {
      paragraphs,
      intro: entry.intro,
      introZh: '',
    },
  })
  section.questions = entry.statements.slice(0, 10).map((statement) => ({
    no: statement.no,
    stem: statement.text,
    options: [],
    answer: answers[String(statement.no)] ?? answers[statement.no] ?? '',
    explanation: {},
    keyWords: [],
  }))
  return section
}

const reports = []
let touched = 0

for (const paper of papers) {
  if (limit && touched >= limit) break
  const answers = answerKey[paper.id] ?? {}
  const has = (type) => paper.sections.some((section) => section.type === type)
  const candidates = extras.filter((entry) => keyOf(entry.level, entry.year, entry.month, entry.set) === paper.id)

  for (const entry of candidates) {
    if (entry.kind === 'cloze' && !has('cloze')) {
      const missing = []
      for (let no = 26; no <= 35; no += 1) if (!answers[String(no)]) missing.push(no)
      if (entry.bank.length < 10) {
        reports.push(`${paper.id} cloze 跳过：词库只有 ${entry.bank.length} 个`)
        continue
      }
      if (missing.length) {
        reports.push(`${paper.id} cloze 跳过：答案缺 ${missing.length} 条（${missing.slice(0, 3).join(',')}…）`)
        continue
      }
      paper.sections.push(buildCloze(paper.id, entry, answers))
      touched += 1
      reports.push(`${paper.id} + cloze（词库 ${entry.bank.length}，正文 ${entry.passage.length} 字符）`)
    }
    if (entry.kind === 'matching' && !has('matching')) {
      if (entry.paragraphs.length < 10 || entry.statements.length < 10) {
        reports.push(`${paper.id} matching 跳过：段落 ${entry.paragraphs.length} / 陈述 ${entry.statements.length}`)
        continue
      }
      const missing = []
      for (let no = 36; no <= 45; no += 1) if (!answers[String(no)]) missing.push(no)
      if (missing.length > 1) {
        reports.push(`${paper.id} matching 跳过：答案缺 ${missing.length} 条`)
        continue
      }
      paper.sections.push(buildMatching(paper.id, entry, answers))
      touched += 1
      reports.push(`${paper.id} + matching（段落 ${entry.paragraphs.length}，陈述 ${entry.statements.length}）`)
    }
  }

  paper.sections.sort((left, right) => RANK[left.type] - RANK[right.type] || left.id.localeCompare(right.id))
  paper.sections.forEach((section, index) => {
    section.orderNo = index + 1
  })
}

console.log(reports.slice(0, 40).join('\n'))
if (reports.length > 40) console.log(`… 另有 ${reports.length - 40} 条`)
console.log(`共补 ${touched} 节（${write ? '已写回' : '预演'}）`)

if (write && touched) {
  fs.copyFileSync(PAPERS, `${PAPERS}.bak-before-extras`)
  fs.writeFileSync(PAPERS, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log(`写回 ${path.relative(ROOT, PAPERS)}`)
}
