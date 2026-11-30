/**
 * 卷面小节标题归一：
 * 1) 早期从 docx/PDF 入库的卷子 title 是英文（Reading · Section C、Writing…），
 *    这里统一成中文，结果页的小节列表不再中英混排；
 * 2) 214 个仔细阅读小节的 passageTitle 是空串，练习页顶部 H2 和 tab 标签因此都空着
 *    （tab 只剩一个 "0 / 5"）。按卷内顺序补成 Passage One / Passage Two。
 *
 * 只改 data/seed/papers.json，幂等；改完 npm run seed 才会进库。
 */
import fs from 'node:fs'

const SEED = 'data/seed/papers.json'

const TITLE_MAP = {
  Writing: '写作',
  'Listening Comprehension': '听力理解',
  Listening: '听力理解',
  'Reading Comprehension': '仔细阅读',
  'Reading · Section A': '选词填空',
  'Reading · Section B': '长篇阅读',
  'Reading · Section C': '仔细阅读',
  Translation: '翻译',
  'Section A': '选词填空',
  'Section B': '长篇阅读',
  'Section C': '仔细阅读',
}

const FALLBACK_PASSAGE = {
  cloze: 'Section A',
  matching: 'Section B',
  writing: 'Writing',
  listening: 'Listening',
  translation: 'Translation',
}

const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
let titleFixed = 0
let passageFixed = 0

for (const paper of papers) {
  const readingOrdinal = new Map()
  let readingSeen = 0
  for (const section of paper.sections || []) {
    if (section.type === 'reading') readingSeen += 1
    const translated = TITLE_MAP[section.title]
    if (translated && translated !== section.title) {
      section.title = translated
      titleFixed += 1
    }
    if (section.type === 'reading') {
      readingOrdinal.set(section.id, readingSeen)
    }
  }
  for (const section of paper.sections || []) {
    const current = String(section.passageTitle || '').trim()
    if (current) continue
    if (section.type === 'reading') {
      const ordinal = readingOrdinal.get(section.id) || 1
      section.passageTitle = ordinal === 1 ? 'Passage One' : `Passage ${ordinal === 2 ? 'Two' : ordinal}`
      passageFixed += 1
    } else if (FALLBACK_PASSAGE[section.type]) {
      section.passageTitle = FALLBACK_PASSAGE[section.type]
      passageFixed += 1
    }
  }
}

fs.writeFileSync(SEED, `${JSON.stringify(papers, null, 2)}\n`)
console.log(`小节标题：改 ${titleFixed} 处；passageTitle：补 ${passageFixed} 处`)
