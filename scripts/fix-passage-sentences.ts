#!/usr/bin/env tsx
/**
 * 重切精读正文（阅读 / 选词 / 长篇，共 256 节）的句子，并把已有中文按区间搬过去。
 *
 * 背景：这 256 节的 `sentences[]` 是 `structure-passages.mjs` 用裸正则切的，只认标点不认词，
 * 于是 `U. S.`、`$9. 5`、`Lynda. com`、`Jr.` 这类地方被切成了两句（实测 13,876 句里
 * 239 处可疑边界）。那批句子已经译过中文，直接重切会把 8,907 条句译丢掉 ——
 * 所以这里不做重译，改做「按区间搬中文」：
 *
 *   1. 旧句的 `en` 当年就是从 `paragraphs[].en` 里切下来的（只去了首尾空白），
 *      于是用游标在 `para.en` 里 `indexOf` 就能还原每个旧句的 [start, end)；
 *   2. 用 `shared/sentence.ts` 重新切一遍，拿到新句的 [start, end)；
 *   3. 每条旧中文挂到**重叠最多**的那条新句上（只挂一次，不重复、不丢），
 *      新句由两条旧句合并而来时，两段中文按原顺序直接连写；
 *   4. 还原不了区间（`indexOf` 落空）的段落整段跳过，保持原样并计数 —— 宁可不动也不猜。
 *
 *   npx tsx scripts/fix-passage-sentences.ts            # 预演：只报数、看样本
 *   npx tsx scripts/fix-passage-sentences.ts --write    # 备份后写回 papers.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { splitSentenceSpans } from '../shared/sentence'

interface SentencePair {
  en: string
  zh?: string
}

interface Paragraph {
  en?: string
  sentences?: SentencePair[]
}

interface Section {
  type?: string
  paragraphs?: Paragraph[]
}

interface Paper {
  id?: string
  sections?: Section[]
}

const ROOT = path.resolve(import.meta.dirname, '..')
const PAPERS = path.join(ROOT, 'data', 'seed', 'papers.json')
const BACKUP = `${PAPERS}.bak-before-resplit`
const TARGET_TYPES = new Set(['reading', 'cloze', 'matching'])
const write = process.argv.includes('--write')

/** 判可疑边界的口径与量化探针保持一致，便于前后对比。 */
const ABBR_END = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|Inc|Ltd|Co|Corp|No|Fig|al|e\.g|i\.e|a\.m|p\.m)\.$/i

interface Stats {
  sections: number
  paragraphs: number
  sentences: number
  withZh: number
  suspect: number
  abbrEnd: number
  lowerStart: number
  tinyFrag: number
}

const emptyStats = (): Stats => ({
  sections: 0,
  paragraphs: 0,
  sentences: 0,
  withZh: 0,
  suspect: 0,
  abbrEnd: 0,
  lowerStart: 0,
  tinyFrag: 0,
})

function scan(list: SentencePair[]): Stats {
  const stats = emptyStats()
  list.forEach((item, index) => {
    const en = String(item.en || '')
    stats.sentences += 1
    if ((item.zh || '').trim()) stats.withZh += 1
    const next = list[index + 1] ? String(list[index + 1].en || '') : ''
    const abbr = ABBR_END.test(en.trim())
    const lower = Boolean(next) && /^[a-z(]/.test(next.trim())
    const tiny = en.trim().length < 12
    if (abbr) stats.abbrEnd += 1
    if (lower) stats.lowerStart += 1
    if (tiny) stats.tinyFrag += 1
    if (abbr || lower || tiny) stats.suspect += 1
  })
  return stats
}

interface Remap {
  sentences: SentencePair[]
  /** 找不到重叠区间、只能丢弃的中文条数 */
  orphanZh: number
  /** 旧句在 para.en 里还原失败（整段不动） */
  failed: boolean
}

function remapParagraph(paragraph: Paragraph): Remap {
  const en = String(paragraph.en || '')
  const old = paragraph.sentences || []
  const spans = splitSentenceSpans(en)
  if (!en.trim() || !spans.length) return { sentences: old, orphanZh: 0, failed: true }

  // 1) 还原旧句区间：旧句按文档顺序排列，游标只往后走
  const located: Array<{ start: number; end: number; zh: string; source: string }> = []
  let cursor = 0
  for (const item of old) {
    const text = String(item.en || '')
    if (!text) continue
    const at = en.indexOf(text, cursor)
    if (at < 0) return { sentences: old, orphanZh: 0, failed: true }
    located.push({
      start: at,
      end: at + text.length,
      zh: String(item.zh || '').trim(),
      source: String(item.zhSource || ''),
    })
    cursor = at + text.length
  }

  // 2) 每条旧中文挂到重叠最多的新句上；同一句里字面重复的译文只留一次
  //    （不同句之间保留原样：那属于源数据的老问题，本轮只改切分）
  const buckets: Array<Array<{ zh: string; source: string }>> = spans.map(() => [])
  let orphanZh = 0
  for (const item of located) {
    if (!item.zh) continue
    let best = -1
    let bestOverlap = 0
    spans.forEach((span, index) => {
      const overlap = Math.min(item.end, span.end) - Math.max(item.start, span.start)
      if (overlap > bestOverlap) {
        best = index
        bestOverlap = overlap
      }
    })
    if (best < 0) {
      orphanZh += 1
      continue
    }
    const key = item.zh.replace(/\s+/g, '')
    if (buckets[best].some((kept) => kept.zh.replace(/\s+/g, '') === key)) continue
    buckets[best].push({ zh: item.zh, source: item.source })
  }

  const sentences = spans.map((span, index) => {
    const pieces = buckets[index]
    if (!pieces.length) return { en: span.text }
    const zh = pieces.map((piece) => piece.zh).join('')
    // 合并来的句子可能拼了两三个来源：全相同时照抄，混了就按「AI 译」标
    // （llm 是后来补的那批，比机器译可读；混标成 llm 也不会谎称是人工）
    const sources = [...new Set(pieces.map((piece) => piece.source).filter(Boolean))]
    const raw = sources.length === 1 ? sources[0] : sources.length > 1 ? 'llm' : ''
    const source: SentencePair['zhSource'] = raw === 'mt' || raw === 'llm' ? raw : undefined
    return source ? { en: span.text, zh, zhSource: source } : { en: span.text, zh }
  })
  return { sentences, orphanZh, failed: false }
}

const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8')) as Paper[]

const before = emptyStats()
const after = emptyStats()
const samples: string[] = []
let changed = 0
let failed = 0
let orphanZh = 0

for (const paper of papers) {
  for (const section of paper.sections || []) {
    if (!section.type || !TARGET_TYPES.has(section.type)) continue
    const paragraphs = section.paragraphs || []
    if (!paragraphs.length) continue
    before.sections += 1
    after.sections += 1
    for (const paragraph of paragraphs) {
      const list = paragraph.sentences || []
      if (!list.length) continue
      const oldStats = scan(list)
      before.paragraphs += 1
      before.sentences += oldStats.sentences
      before.withZh += oldStats.withZh
      before.suspect += oldStats.suspect
      before.abbrEnd += oldStats.abbrEnd
      before.lowerStart += oldStats.lowerStart
      before.tinyFrag += oldStats.tinyFrag

      const result = remapParagraph(paragraph)
      if (result.failed) {
        failed += 1
        const keep = scan(list)
        after.paragraphs += 1
        after.sentences += keep.sentences
        after.withZh += keep.withZh
        after.suspect += keep.suspect
        after.abbrEnd += keep.abbrEnd
        after.lowerStart += keep.lowerStart
        after.tinyFrag += keep.tinyFrag
        continue
      }

      const newStats = scan(result.sentences)
      after.paragraphs += 1
      after.sentences += newStats.sentences
      after.withZh += newStats.withZh
      after.suspect += newStats.suspect
      after.abbrEnd += newStats.abbrEnd
      after.lowerStart += newStats.lowerStart
      after.tinyFrag += newStats.tinyFrag
      orphanZh += result.orphanZh

      if (result.sentences.length !== list.length) changed += 1
      if (samples.length < 6 && result.sentences.length < list.length) {
        samples.push(
          [
            `旧（${list.length} 句）: ${list.map((item) => item.en).join(' | ').slice(0, 260)}`,
            `新（${result.sentences.length} 句）: ${result.sentences.map((item) => item.en).join(' | ').slice(0, 260)}`,
            `中文: ${list.map((item) => item.zh || '—').join('｜').slice(0, 200)}`,
            `搬后: ${result.sentences.map((item) => item.zh || '—').join('｜').slice(0, 200)}`,
          ].join('\n   '),
        )
      }

      paragraph.sentences = result.sentences
    }
  }
}

const fmt = (label: string, stats: Stats): string =>
  `${label}: 节 ${stats.sections} / 段 ${stats.paragraphs} / 句 ${stats.sentences} / 有中文 ${stats.withZh} / 可疑 ${stats.suspect}（缩写 ${stats.abbrEnd}、小写起头 ${stats.lowerStart}、碎片 ${stats.tinyFrag}）`

console.log(fmt('切分前', before))
console.log(fmt('切分后', after))
console.log(`句子数变化的段落: ${changed}；还原失败（保持原样）: ${failed}；丢弃中文: ${orphanZh}`)
if (samples.length) console.log('\n--- 样本 ---\n' + samples.map((sample) => ' - ' + sample).join('\n'))

if (!write) {
  console.log('\n（预演，未写入；加 --write 落盘）')
} else {
  fs.copyFileSync(PAPERS, BACKUP)
  console.log(`\n已备份 → ${path.relative(ROOT, BACKUP)}`)
  fs.writeFileSync(PAPERS, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log('已写入', path.relative(ROOT, PAPERS))
}
