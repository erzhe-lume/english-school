#!/usr/bin/env node
/**
 * 用在线题库的干净原文，覆盖「选词填空 / 长篇阅读」里从 PDF 文本层带进来的 OCR 噪声。
 *
 * 背景：`scripts/extract-reading-extras.py` 从真题 PDF 抽正文，PDF 文本层有连字与误识
 * （`fbr` / `jife` / `They511` / `Iife` / 单词粘连 / 页眉残留），连带把题头也带进来。
 * 在线题库（cet_reading2_bank.js）同一套的原文是人工录入的，直接用它换正文：
 * 只替换 passage / paragraphs，题目、答案、词库、解析一律保留原样。
 *
 * 用法：
 *   node scripts/backfill-cloze-passage.mjs           # 预演，列出会改哪些
 *   node scripts/backfill-cloze-passage.mjs --write   # 写回 data/seed/papers.json
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PAPERS = path.join(ROOT, 'data', 'seed', 'papers.json')
const BANK_FILE = path.join(ROOT, 'data', 'source', 'online-bank', 'cet_reading2_bank.js')

const write = process.argv.includes('--write')

const loadBank = () => {
  const text = fs.readFileSync(BANK_FILE, 'utf8')
  const sandbox = {}
  new Function('exports', text.replace('const CET_READING2_BANK =', 'exports.BANK ='))(sandbox)
  return sandbox.BANK
}

const levelOf = (type) => (type === '四级' ? 'cet4' : 'cet6')
const paperIdOf = (item) =>
  `${levelOf(item.type)}-${item.year}-${String(item.month).padStart(2, '0')}-set-${String(item.setNum).padStart(2, '0')}`

const NOISE = /\b(fbr|jife|tbe|lhe|oftbe|wbo|witb|tbat|Iife|itselt)\b|ﬁ|ﬂ|[a-z]{3,}\d{2,}\b|\d{2,}[a-z]{3,}\b|\d{4}\s*年/g

const passageOf = (item) =>
  (item.paras ?? [])
    .join('\n\n')
    .replace(/__\s*(\d{1,2})\s*__/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .trim()

/** 句末切分，保留标点；只用来给「句译」留位置，不改原文。 */
const splitSentences = (text) => {
  const out = []
  const re = /[^.!?]+[.!?]+["')\]]?|[^.!?]+$/g
  let match
  while ((match = re.exec(text)) !== null) {
    const trimmed = match[0].replace(/\s+$/, '')
    if (trimmed.trim()) out.push({ en: trimmed })
  }
  return out
}

const paragraphsOf = (clean) =>
  clean
    .split(/\n{2,}/)
    .map((block) => block.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8'))
const bank = loadBank()
const byId = new Map(papers.map((paper) => [paper.id, { paper }]))

let clozeChanged = 0
let matchingChanged = 0
const log = []

for (const item of bank) {
  const paperId = paperIdOf(item)
  const entry = byId.get(paperId)
  if (!entry) continue
  const kind = item.textNum === 'A' ? 'cloze' : 'matching'
  const section = (entry.paper.sections || []).find((s) => s.type === kind)
  if (!section) continue

  if (kind === 'cloze') {
    const clean = passageOf(item)
    if (!clean || clean.length < 400) continue
    const nos = (section.questions || []).map((q) => Number(q.no)).filter((n) => n > 0)
    const missing = nos.filter((no) => !new RegExp(`(^|[^\\d])${no}([^\\d]|$)`).test(clean))
    if (missing.length) {
      log.push(`skip    ${paperId}  干净原文缺空位 ${missing.join(',')}`)
      continue
    }
    const current = String(section.passage ?? '')
    const currentParagraphs = (section.paragraphs || []).map((p) => p.en).join('\n\n').trim()
    const cleanParagraphs = paragraphsOf(clean).join('\n\n')
    if (clean === current && cleanParagraphs === currentParagraphs) continue
    const before = (current.match(NOISE) || []).length
    const after = (clean.match(NOISE) || []).length
    log.push(`cloze   ${paperId}  ${current.length} → ${clean.length} 字符，噪声 ${before} → ${after}`)
    if (write) {
      section.passage = clean
      // 正文换了，段落与句译必须跟着换，否则界面会拿旧段落的译文配新原文。
      section.paragraphs = paragraphsOf(clean).map((en) => ({ en, zh: '', sentences: splitSentences(en) }))
    }
    clozeChanged += 1
  } else {
    const paras = (item.paras ?? [])
      .map((p) => ({ id: String(p.id), text: String(p.text ?? '').replace(/\s+/g, ' ').trim() }))
      .filter((p) => p.text.length > 0)
    if (paras.length < 10) continue
    const ids = new Set(paras.map((p) => p.id))
    const answers = (section.questions || []).map((q) => String(q.answer || ''))
    const lost = answers.filter((a) => a && !ids.has(a))
    if (lost.length) {
      log.push(`skip    ${paperId}  答案引用了干净原文没有的段落 ${lost.join(',')}`)
      continue
    }
    const currentParas = (section.meta && section.meta.paragraphs) || []
    const currentText = currentParas.map((p) => p.text).join('\n')
    const cleanText = paras.map((p) => p.text).join('\n')
    if (currentText === cleanText) continue
    const before = (currentText.match(NOISE) || []).length
    const after = (cleanText.match(NOISE) || []).length
    log.push(`match   ${paperId}  ${currentParas.length} → ${paras.length} 段，噪声 ${before} → ${after}`)
    if (write) {
      section.meta = { ...(section.meta || {}), paragraphs: paras }
      section.paragraphs = paras.map((p) => ({ en: p.text, zh: '' }))
    }
    matchingChanged += 1
  }
}

for (const line of log) console.log(line)
console.log(`\n选词填空 ${clozeChanged} 节、长篇阅读 ${matchingChanged} 节${write ? ' 已写回' : ' 待写回（加 --write）'}`)

if (write) {
  fs.writeFileSync(PAPERS, JSON.stringify(papers, null, 2) + '\n')
  console.log('已写入 data/seed/papers.json')
}
