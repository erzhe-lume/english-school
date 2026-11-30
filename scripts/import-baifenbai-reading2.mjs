#!/usr/bin/env node
/**
 * 用百分百英语的 Part III 题库（data/source/online-bank/cet_reading2_bank.js）
 * 补齐仍然缺的「选词填空（Section A）」与「长篇阅读（Section B）」节。
 *
 * 用法：
 *   node scripts/import-baifenbai-reading2.mjs            # 预演
 *   node scripts/import-baifenbai-reading2.mjs --write    # 写回 data/seed/papers.json
 *
 * 说明：
 *   · 该库 256 条 = 四级/六级 × A/B × 64 套，题面、答案、中文解析齐全（来源「过级鸭」）。
 *   · 只补缺的节，已有节一律不动；`__26__` 占位改写成裸数字 26（与既有卷面一致）。
 *   · 插入后按「写作/听力/选词/匹配/阅读×2/翻译」重排 orderNo。
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PAPERS = path.join(ROOT, 'data', 'seed', 'papers.json')
const BANK_FILE = path.join(ROOT, 'data', 'source', 'online-bank', 'cet_reading2_bank.js')
const DICTIONARY = path.join(ROOT, 'data', 'seed', 'dictionary.json')

const write = process.argv.includes('--write')

const loadBank = () => {
  const text = fs.readFileSync(BANK_FILE, 'utf8')
  const sandbox = {}
  // 站点文件是 `const CET_READING2_BANK = [...]`，在沙箱里求值即可
  new Function('exports', text.replace('const CET_READING2_BANK =', 'exports.BANK ='))(sandbox)
  return sandbox.BANK
}

const dictionary = fs.existsSync(DICTIONARY)
  ? JSON.parse(fs.readFileSync(DICTIONARY, 'utf8')).entries ?? []
  : []
const lookup = new Map()
for (const entry of dictionary) {
  const word = String(entry.word ?? '').toLowerCase()
  if (!word || lookup.has(word)) continue
  const meaning = String(entry.meaning ?? entry.translation ?? '').split('\n')[0].slice(0, 60)
  lookup.set(word, { pos: String(entry.pos ?? ''), mean: meaning })
}

const RANK = { writing: 1, listening: 2, cloze: 3, matching: 4, reading: 5, translation: 7 }
const levelOf = (type) => (type === '四级' ? 'cet4' : 'cet6')
const paperIdOf = (item) =>
  `${levelOf(item.type)}-${item.year}-${String(item.month).padStart(2, '0')}-set-${String(item.setNum).padStart(2, '0')}`

const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8'))
const bank = loadBank()
const byId = new Map(papers.map((paper) => [paper.id, paper]))
const reports = []
let touched = 0

const buildCloze = (paperId, item) => {
  const paragraphText = (item.paras ?? []).join('\n\n')
  const passage = paragraphText.replace(/__\s*(\d{1,2})\s*__/g, '$1').replace(/[ \t]+/g, ' ').trim()
  const choices = (item.bank ?? []).map((choice) => ({ id: choice.letter, text: choice.word }))
  const section = {
    id: `${paperId}-cloze`,
    type: 'cloze',
    orderNo: 0,
    title: '选词填空',
    passageTitle: 'Section A',
    passage,
    translation: '',
    paragraphs: [],
    instructions: '从词库中为每个空选择最合适的单词。',
    audioFile: '',
    durationMin: 10,
    meta: { bank: choices },
    questions: [],
  }
  section.questions = (item.questions ?? []).map((question) => {
    const word = question.word ?? choices.find((choice) => choice.id === question.answer)?.text ?? ''
    const meaning = lookup.get(String(word).toLowerCase()) ?? { pos: '', mean: '' }
    return {
      no: Number(question.num),
      stem: `第 ${question.num} 空`,
      options: [],
      answer: question.answer,
      explanation: {
        word,
        pos: meaning.pos,
        mean: meaning.mean,
        why: String(question.analysis ?? '').slice(0, 600),
      },
      keyWords: [],
    }
  })
  return section
}

const buildMatching = (paperId, item) => {
  const paragraphs = (item.paras ?? []).map((paragraph) => ({
    id: String(paragraph.id),
    text: String(paragraph.text ?? '').replace(/\s+/g, ' ').trim(),
  }))
  const section = {
    id: `${paperId}-matching`,
    type: 'matching',
    orderNo: 0,
    title: '长篇阅读',
    passageTitle: 'Section B',
    passage: '',
    translation: '',
    paragraphs: paragraphs.map((paragraph) => ({ en: paragraph.text, zh: '' })),
    instructions: '把每个句子匹配到对应的段落。一个段落可以重复使用，也可以不用。',
    audioFile: '',
    durationMin: 15,
    meta: { paragraphs, intro: String(item.title ?? ''), introZh: '' },
    questions: [],
  }
  section.questions = (item.questions ?? []).map((question) => ({
    no: Number(question.num),
    stem: String(question.stem ?? ''),
    options: [],
    answer: String(question.answer ?? ''),
    explanation: { why: String(question.analysis ?? '').slice(0, 400) },
    keyWords: [],
  }))
  return section
}

for (const item of bank) {
  const paperId = paperIdOf(item)
  const paper = byId.get(paperId)
  if (!paper) continue
  const kind = item.textNum === 'A' ? 'cloze' : 'matching'
  if (paper.sections.some((section) => section.type === kind)) continue

  if (kind === 'cloze') {
    const section = buildCloze(paperId, item)
    if (section.meta.bank.length < 10 || section.questions.length < 10) {
      reports.push(`${paperId} cloze 跳过：词库 ${section.meta.bank.length} / 题 ${section.questions.length}`)
      continue
    }
    if (section.questions.some((question) => !question.answer)) {
      reports.push(`${paperId} cloze 跳过：答案不全`)
      continue
    }
    paper.sections.push(section)
    reports.push(`${paperId} + cloze（词库 ${section.meta.bank.length}，正文 ${section.passage.length}，答案解析 ${section.questions.filter((q) => q.explanation.why).length}/10）`)
  } else {
    const section = buildMatching(paperId, item)
    if (section.meta.paragraphs.length < 10 || section.questions.length < 10) {
      reports.push(`${paperId} matching 跳过：段落 ${section.meta.paragraphs.length} / 题 ${section.questions.length}`)
      continue
    }
    if (section.questions.some((question) => !question.answer)) {
      reports.push(`${paperId} matching 跳过：答案不全`)
      continue
    }
    paper.sections.push(section)
    reports.push(`${paperId} + matching（段落 ${section.meta.paragraphs.length}，陈述 ${section.questions.length}）`)
  }
  touched += 1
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
  fs.copyFileSync(PAPERS, `${PAPERS}.bak-before-reading2`)
  fs.writeFileSync(PAPERS, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log(`写回 ${path.relative(ROOT, PAPERS)}`)
}
