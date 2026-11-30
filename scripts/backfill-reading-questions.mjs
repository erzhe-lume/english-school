#!/usr/bin/env node
/**
 * 用百分百英语的细读/长篇题库补齐本地试卷里「有答案但没有题干/选项」的题。
 *
 * 背景：`scripts/extract-cet46.py` 解析某些 PDF 版式时会漏掉题干与 A–D 选项，
 * 结果卷面上出现「空白题干 + 0 个选项」的死题（作答页只能看到四个空按钮）。
 * 站点题库 `cet_readings.js`（仔细阅读，256 篇）与 `cet_reading2_bank.js`
 * （选词填空 + 长篇阅读，256 节）都带完整题干，正好用来补。
 *
 * 原则：**只补空，不覆盖**。已有题干/选项/答案一律不动，避免把人工校对过的内容冲掉。
 *
 * 用法：
 *   node scripts/backfill-reading-questions.mjs            # 预览
 *   node scripts/backfill-reading-questions.mjs --write    # 写回 data/seed/papers.json
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const ROOT = path.resolve(import.meta.dirname, '..')
const SEED = path.join(ROOT, 'data/seed/papers.json')
const SRC_DIR = path.join(ROOT, 'data/source/online-bank')

const loadBank = (file) => {
  const src = fs.readFileSync(path.join(SRC_DIR, file), 'utf8')
  const name = (src.match(/^\s*(?:const|let|var)\s+(\w+)\s*=/m) || [])[1]
  if (!name) throw new Error(`找不到变量声明：${file}`)
  const sandbox = {}
  vm.createContext(sandbox)
  vm.runInContext(`${src}\n;globalThis.__OUT = ${name};`, sandbox)
  return sandbox.__OUT
}

const LEVEL_LABEL = { cet6: '六级', cet4: '四级' }
const keyOf = (item) => `${item.type}|${item.year}|${item.month}|${item.setNum}`
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O']

const readings = loadBank('cet_readings.js')
const reading2 = loadBank('cet_reading2_bank.js')

/** 仔细阅读：passageNum 1 → 46–50，passageNum 2 → 51–55 */
const readingIndex = new Map()
for (const item of readings) {
  const key = `${keyOf(item)}|${item.passageNum}`
  const map = new Map()
  for (const q of item.questions || []) map.set(Number(q.num), q)
  readingIndex.set(key, map)
}

/** 长篇阅读：陈述按题号索引；选词填空：空号按题号索引 */
const matchingIndex = new Map()
for (const item of reading2) {
  const label = String(item.label || '')
  const kind = label.includes('长篇阅读') ? 'matching' : label.includes('选词填空') ? 'cloze' : ''
  if (!kind) continue
  const map = new Map()
  for (const q of item.questions || []) map.set(Number(q.num ?? q.no), q)
  matchingIndex.set(`${keyOf(item)}|${kind}`, map)
}

const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const stats = { stem: 0, options: 0, answer: 0, untouched: 0 }
const touched = []

const fillOptions = (question, source) => {
  const options = Array.isArray(question.options) ? question.options : []
  if (options.length >= 4) return 0
  const bankOptions = Array.isArray(source.options) ? source.options : []
  if (bankOptions.length < 2) return 0
  const next = bankOptions.map((text, index) => ({ id: LETTERS[index], text: String(text).trim() })).filter((o) => o.text)
  if (next.length <= options.length) return 0
  question.options = next
  return next.length - options.length
}

for (const paper of papers) {
  const level = LEVEL_LABEL[paper.level]
  if (!level) continue
  const base = `${level}|${paper.year}|${paper.month}|${paper.setNo}`

  for (const section of paper.sections || []) {
    const isMatching = section.type === 'matching'
    const isReading = section.type === 'reading'
    if (!isMatching && !isReading) continue

    for (const question of section.questions || []) {
      const no = Number(question.no)
      let source = null
      if (isMatching) {
        source = matchingIndex.get(`${base}|matching`)?.get(no) ?? null
      } else {
        const passageNum = no <= 50 ? 1 : 2
        source = readingIndex.get(`${base}|${passageNum}`)?.get(no) ?? null
      }
      if (!source) continue

      let changed = false
      if (!String(question.stem || '').trim() && String(source.stem || '').trim()) {
        question.stem = String(source.stem).trim()
        stats.stem += 1
        changed = true
      }
      const added = fillOptions(question, source)
      if (added) {
        stats.options += added
        changed = true
      }
      if (!String(question.answer || '').trim() && String(source.answer || '').trim()) {
        question.answer = String(source.answer).trim().toUpperCase()
        stats.answer += 1
        changed = true
      }
      if (changed) touched.push(`${paper.id}/${section.type}#${no}`)
      else stats.untouched += 1
    }
  }
}

console.log('补齐题干', stats.stem, '｜补齐选项', stats.options, '个｜补齐答案', stats.answer, '｜无需改动', stats.untouched)
if (touched.length) console.log('涉及题号：', touched.slice(0, 20).join(', '), touched.length > 20 ? `… 共 ${touched.length}` : '')

if (process.argv.includes('--write')) {
  fs.writeFileSync(SEED, JSON.stringify(papers, null, 2) + '\n', 'utf8')
  console.log('已写回', path.relative(ROOT, SEED))
}
