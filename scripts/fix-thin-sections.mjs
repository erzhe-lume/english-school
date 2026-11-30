#!/usr/bin/env node
/** 修补「题数不足」的两节：补上站点题库里有、我们缺的那几道题。 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PAPERS = path.join(ROOT, 'data', 'seed', 'papers.json')
const DIR = path.join(ROOT, 'data', 'source', 'online-bank')
const write = process.argv.includes('--write')

const load = (file, variable) => {
  const text = fs.readFileSync(path.join(DIR, file), 'utf8')
  const sandbox = {}
  new Function('exports', text.replace(new RegExp(`const\\s+${variable}\\s*=`), 'exports.BANK ='))(sandbox)
  return sandbox.BANK
}
const pidOf = (item) =>
  `${item.type === '四级' ? 'cet4' : 'cet6'}-${item.year}-${String(item.month).padStart(2, '0')}-set-${String(item.setNum).padStart(2, '0')}`

const listening = new Map()
for (const item of load('cet_listening_bank.js', 'CET_LISTENING_BANK')) {
  const rows = []
  for (const group of item.groups ?? []) {
    for (const question of group.questions ?? []) rows.push(question)
  }
  listening.set(pidOf(item), rows)
}

const statements = new Map()
for (const item of load('cet_reading2_bank.js', 'CET_READING2_BANK')) {
  const label = String(item.label ?? '')
  if (!/长篇|匹配|Section\s*B/i.test(label)) continue
  statements.set(pidOf(item), item.questions ?? [])
}

const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8'))
const report = []

for (const paper of papers) {
  for (const section of paper.sections) {
    const have = new Set(section.questions.map((question) => Number(question.no)))
    if (section.type === 'listening') {
      const rows = listening.get(paper.id)
      if (rows) {
        for (const row of rows) {
          const no = Number(row.num)
          if (have.has(no) || !Array.isArray(row.options) || row.options.length < 4) continue
          section.questions.push({
            no: String(no),
            stem: String(row.stem ?? ''),
            options: row.options.slice(0, 4).map((text, index) => ({ id: 'ABCD'[index], text })),
            answer: String(row.answer ?? ''),
            explanation: row.analysis ? { zh: String(row.analysis).slice(0, 400) } : {},
            keyWords: [],
            groupLabel: '',
          })
          have.add(no)
          report.push(`${paper.id} 听力补题 ${no}`)
        }
      }
      // 第三套与第一套共用听力：站点自己也缺同一道题时，从同场第一套借。
      if (section.questions.length < 25 && paper.id.endsWith('-set-03')) {
        const siblingId = paper.id.replace(/-set-03$/, '-set-01')
        const sibling = papers.find((item) => item.id === siblingId)
        const donor = sibling?.sections.find((item) => item.type === 'listening')
        for (const question of donor?.questions ?? []) {
          const no = Number(question.no)
          if (have.has(no) || (question.options ?? []).length < 4) continue
          section.questions.push({ ...question, no: String(no) })
          have.add(no)
          report.push(`${paper.id} 听力从 ${siblingId} 借题 ${no}`)
        }
      }
    }
    if (section.type === 'matching') {
      const rows = statements.get(paper.id)
      if (!rows) continue
      for (const row of rows) {
        const no = Number(row.num ?? row.no)
        if (have.has(no) || !row.stem) continue
        section.questions.push({
          no: String(no),
          stem: String(row.stem),
          options: [],
          answer: String(row.answer ?? ''),
          explanation: row.analysis ? { why: String(row.analysis) } : {},
          keyWords: [],
          groupLabel: '',
        })
        have.add(no)
        report.push(`${paper.id} 长篇补陈述 ${no}`)
      }
    }
    section.questions.sort((left, right) => Number(left.no) - Number(right.no))
  }
}

console.log(report.join('\n') || '无需修补')
if (write && report.length) {
  fs.copyFileSync(PAPERS, `${PAPERS}.bak-before-thin-fix`)
  fs.writeFileSync(PAPERS, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log(`写回 ${path.relative(ROOT, PAPERS)}`)
}
