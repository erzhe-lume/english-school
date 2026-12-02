#!/usr/bin/env tsx
/**
 * 给正文补「段落结构」。
 *
 * 现状（2026-11 实测）：仔细阅读只有 42/256 节、选词填空 21/128 节带 `paragraphs`，
 * 其余只有一整串 `passage` 文本 —— 于是没有段号、不能按段对照、也没法挂句级中文。
 * 在线题库里这两类都有干净的分段源：
 *
 *   cet_readings.js      `content` 用空行分段（`\n\n`），一篇一段落
 *   cet_reading2_bank.js 选词填空 `paras` 是字符串数组
 *
 * 本脚本只做一件事：`paragraphs` 为空时按源分段补齐 `[{ en }]`，并把句子切好
 * （`sentences: [{ en }]`，`en` 一律取原文切片，保证 PassageText 的 indexOf 命中）。
 * 不动 `passage`、不动已有段落、不动中文（中文由 inject-sentence-zh.mjs 负责）。
 *
 * 句切分走 `shared/sentence.ts`（能认缩写、小数、域名、人名首字母）。
 * 2026-12 之前这里是裸正则 `/[^.!?]+/`，切出过 `U. S.` / `Lynda. com` 这种碎句。
 *
 *   npx tsx scripts/structure-passages.ts           # 预演
 *   npx tsx scripts/structure-passages.ts --write
 */
import fs from 'node:fs'
import path from 'node:path'
import { splitEnglishSentences } from '../shared/sentence'

const ROOT = path.resolve(import.meta.dirname, '..')
const PAPERS = path.join(ROOT, 'data', 'seed', 'papers.json')
const DIR = path.join(ROOT, 'data', 'source', 'online-bank')
const write = process.argv.includes('--write')

interface BankItem {
  type?: string
  year?: number
  month?: number
  setNum?: number
  passageNum?: number
  content?: string
  label?: string
  paras?: Array<string | { id?: string; text?: string }>
}

const loadBank = (file: string, variable: string): BankItem[] => {
  const text = fs.readFileSync(path.join(DIR, file), 'utf8')
  const sandbox: { BANK?: BankItem[] } = {}
  new Function('exports', text.replace(new RegExp(`const\\s+${variable}\\s*=`), 'exports.BANK ='))(sandbox)
  return sandbox.BANK ?? []
}

const pidOf = (item: BankItem): string =>
  `${item.type === '四级' ? 'cet4' : 'cet6'}-${item.year}-${String(item.month).padStart(2, '0')}-set-${String(item.setNum).padStart(2, '0')}`

/** `Directions: …` 之类的指令行不是正文。 */
const isInstruction = (line: string): boolean => /^(Directions?|注意|Section\s+[A-C])\b/i.test(line.trim())

const splitSentences = (text: string): Array<{ en: string }> => splitEnglishSentences(text).map((en) => ({ en }))

interface Paragraph {
  id?: string
  en: string
  sentences: Array<{ en: string }>
}

const paragraphsFromText = (text: unknown): Paragraph[] =>
  String(text ?? '')
    .split(/\n{2,}/)
    .map((part) => part.replace(/\s*\n\s*/g, ' ').trim())
    .filter((part) => part && !isInstruction(part))
    .map((en) => ({ en, sentences: splitSentences(en) }))

// —— 建索引 ——
const readings = new Map<string, string>()
for (const item of loadBank('cet_readings.js', 'CET_READINGS')) {
  const key = `${pidOf(item)}#${Number(item.passageNum) || 1}`
  readings.set(key, String(item.content ?? ''))
}

const clozeParas = new Map<string, Array<string | { id?: string; text?: string }>>()
const matchingParas = new Map<string, Array<string | { id?: string; text?: string }>>()
for (const item of loadBank('cet_reading2_bank.js', 'CET_READING2_BANK')) {
  const label = String(item.label ?? '')
  const kind = /长篇|匹配|Section\s*B/i.test(label) ? 'matching' : /选词|Section\s*A/i.test(label) ? 'cloze' : null
  if (!kind) continue
  const target = kind === 'cloze' ? clozeParas : matchingParas
  target.set(pidOf(item), item.paras ?? [])
}

interface Section {
  id?: string
  type?: string
  paragraphs?: Paragraph[]
}

const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8')) as Array<{ id?: string; sections?: Section[] }>
const stats = {
  readingFilled: 0,
  clozeFilled: 0,
  matchingFilled: 0,
  stillEmpty: { reading: 0, cloze: 0, matching: 0 },
  paragraphs: 0,
}

for (const paper of papers) {
  for (const section of paper.sections || []) {
    if (!['reading', 'cloze', 'matching'].includes(String(section.type))) continue
    if (Array.isArray(section.paragraphs) && section.paragraphs.length) continue

    if (section.type === 'reading') {
      const passageNum = String(section.id ?? '').endsWith('-reading-6') ? 2 : 1
      const content = readings.get(`${paper.id}#${passageNum}`)
      const paragraphs = paragraphsFromText(content)
      if (paragraphs.length >= 2) {
        section.paragraphs = paragraphs
        stats.readingFilled += 1
        stats.paragraphs += paragraphs.length
      } else {
        stats.stillEmpty.reading += 1
      }
      continue
    }

    if (section.type === 'cloze') {
      const paras = clozeParas.get(String(paper.id)) ?? []
      const paragraphs = paragraphsFromText(paras.join('\n\n'))
      if (paragraphs.length >= 2) {
        section.paragraphs = paragraphs
        stats.clozeFilled += 1
        stats.paragraphs += paragraphs.length
      } else {
        stats.stillEmpty.cloze += 1
      }
      continue
    }

    const paras = matchingParas.get(String(paper.id)) ?? []
    const paragraphs = paras
      .map((item) => (typeof item === 'string' ? { en: item } : { en: String(item.text ?? '') }))
      .map((item) => ({ en: item.en, sentences: splitSentences(item.en) }))
      .filter((item) => item.en.trim())
    if (paragraphs.length >= 2) {
      section.paragraphs = paragraphs
      stats.matchingFilled += 1
      stats.paragraphs += paragraphs.length
    } else {
      stats.stillEmpty.matching += 1
    }
  }
}

console.log('段落结构：', JSON.stringify(stats))
if (write) {
  fs.writeFileSync(PAPERS, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log('已写入', PAPERS)
} else {
  console.log('（预演，未写入；加 --write 落盘）')
}
