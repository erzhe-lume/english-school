/**
 * 解析兜底（不调用任何模型）：用词面重合度在原文里找「答案句」，作为定位句写进 explanation。
 *
 * 背景：库里有 801 道客观题没有 `why`（cet4 阅读 410 / cet6 阅读 289 / cet6 听力 102），
 * 这些卷子的解析源（`cet_readings.js`）本身只有题干与选项，没有解析文本。
 *
 * 做法：把正确选项里的实词与原文逐句做词面重合比对，取分数最高、且明显领先次优的一句，
 * 作为「定位句」写回 `explanation.locate`，并生成一句说明 `explanation.why`，打上 `auto: true`。
 * 阈值卡得比较死（≥3 个实词、领先 1.5 倍），宁可留空也不给错的定位 —— 没有把握的题保持原样。
 *
 * 用法：node scripts/backfill-auto-explanations.mjs [--write] [--limit N] [--verbose]
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const SEED = path.join(ROOT, 'data', 'seed', 'papers.json')
const WRITE = process.argv.includes('--write')
const VERBOSE = process.argv.includes('--verbose')
const limitArg = process.argv.indexOf('--limit')
const LIMIT = limitArg > 0 ? Number(process.argv[limitArg + 1]) : Infinity

const STOPWORDS = new Set(
  `a an the and or but if while because so that this that these those it its they them their he she his her you your we our
  of to in on at by for with from as is are was were be been being do does did done have has had not no nor can could may
  might must shall should will would about into over under than then there here what which who whom whose when where why how
  all any both each few more most other some such only own same too very just also even still yet not up down out off again
  further once during before after above below between through against before during without within across per via`
    .split(/\s+/)
    .filter(Boolean),
)

const wordOf = (text) =>
  String(text || '')
    .toLowerCase()
    .replace(/[^a-z\u4e00-\u9fa5'’-]+/g, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^[-']+|[-']+$/g, ''))
    .filter(Boolean)

const STEM_SUFFIX = [
  ['ically', ''],
  ['ations', ''],
  ['ation', ''],
  ['ments', ''],
  ['ment', ''],
  ['ings', ''],
  ['ing', ''],
  ['ies', 'y'],
  ['ied', 'y'],
  ['es', ''],
  ['ed', ''],
  ['ly', ''],
  ['s', ''],
]

/** 极简词干：只处理最常见的屈折后缀，够用于「同一词不同形」的对齐。 */
function stem(word) {
  if (word.length <= 4) return word
  for (const [suffix, replacement] of STEM_SUFFIX) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
      return word.slice(0, word.length - suffix.length) + replacement
    }
  }
  return word
}

function contentWords(text) {
  return [...new Set(wordOf(text).filter((word) => !STOPWORDS.has(word) && word.length > 2).map(stem))]
}

function splitSentences(text) {
  return String(text || '')
    .split(/(?<=[.!?])\s+(?=[A-Z"“'‘(])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 24)
}

function bestSentence(optionText, sentences) {
  const wanted = contentWords(optionText)
  if (wanted.length === 0) return null
  const scored = sentences
    .map((sentence, index) => {
      const have = new Set(contentWords(sentence))
      let hits = 0
      for (const word of wanted) if (have.has(word)) hits += 1
      return { sentence, index, hits }
    })
    .sort((a, b) => b.hits - a.hits)
  const best = scored[0]
  const second = scored[1]
  if (!best || best.hits < 3) return null
  if (second && best.hits < second.hits * 1.5) return null
  return { ...best, wanted: wanted.length }
}

/**
 * 推理题的兜底匹配：题面与原文常常一个实词都不重合（「What can be inferred ... ?」），
 * 只看正确选项又容易撞上干扰项也会提到的词。这里要求「题面」与「正确选项」各有着落：
 * 命中句必须至少含 1 个题面实词 + 2 个正确选项实词，且全篇只有这一句达标 ——
 * 宁可继续留空，也不把「看起来差不多」的句子标成定位句。
 */
function bestSentenceMixed(stem, optionText, sentences) {
  const fromStem = contentWords(stem)
  const fromOption = contentWords(optionText)
  if (!fromOption.length) return null
  const scored = []
  for (let index = 0; index < sentences.length; index += 1) {
    const have = new Set(contentWords(sentences[index]))
    let stemHits = 0
    let optionHits = 0
    for (const word of fromStem) if (have.has(word)) stemHits += 1
    for (const word of fromOption) if (have.has(word)) optionHits += 1
    if (stemHits >= 1 && optionHits >= 2) scored.push({ index, stemHits, optionHits })
  }
  if (scored.length !== 1) return null
  const only = scored[0]
  const sentence = sentences[only.index]
  // 断行留下的半截句（「cheaply-an」）和被截断的碎片不能当定位句。
  if (sentence.trim().length < 40 || /[-–—]$/.test(sentence.trim())) return null
  return { sentence, index: only.index, hits: only.stemHits + only.optionHits }
}

const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const stats = { scanned: 0, skippedHasWhy: 0, noOptions: 0, noText: 0, weakMatch: 0, filled: 0, byType: {} }
const samples = []

for (const paper of papers.papers ?? papers) {
  for (const section of paper.sections ?? []) {
    const type = section.type
    if (!['reading', 'cloze', 'matching', 'listening'].includes(type)) continue

    // 收集这一节的「句池」：听力用逐句原文，阅读类用段落/正文
    let sentences = []
    if (type === 'listening') {
      for (const group of section.meta?.transcripts ?? []) {
        for (const segment of group.segments ?? []) {
          const text = String(segment.en || '').trim()
          if (text.length >= 24) sentences.push({ sentence: text, zh: segment.zh || '' })
        }
        if (!group.segments?.length && group.transcript) {
          for (const sentence of splitSentences(group.transcript)) sentences.push({ sentence, zh: '' })
        }
      }
    } else {
      const paragraphs = (section.paragraphs ?? []).filter((pair) => (pair.en || '').trim())
      const source = paragraphs.length
        ? paragraphs.map((pair) => pair.en).join('\n\n')
        : String(section.passage || '')
      sentences = splitSentences(source).map((sentence) => ({ sentence, zh: '' }))
    }
    if (sentences.length === 0) {
      stats.noText += 1
      continue
    }

    for (const question of section.questions ?? []) {
      if (stats.filled >= LIMIT) break
      stats.scanned += 1
      const explanation = question.explanation ?? {}
      if ((explanation.why || '').trim() || (explanation.locate || '').trim()) {
        stats.skippedHasWhy += 1
        continue
      }
      const options = (question.options ?? []).map((option) => ({
        id: String(option.id),
        text: String(option.text || ''),
      }))
      if (options.length < 2) {
        stats.noOptions += 1
        continue
      }
      const answer = String(question.answer || '').trim()
      const correct = options.find((option) => option.id === answer) ?? options[0]
      const sentenceTexts = sentences.map((item) => item.sentence)
      const direct = bestSentence(correct.text, sentenceTexts)
      const mixed = direct ? null : bestSentenceMixed(String(question.stem || ''), correct.text, sentenceTexts)
      const hit = direct ?? mixed
      if (!hit) {
        stats.weakMatch += 1
        continue
      }
      if (!direct) stats.filledByStem = (stats.filledByStem ?? 0) + 1
      const source = sentences[hit.index]
      question.explanation = {
        ...explanation,
        locate: source.sentence,
        why:
          type === 'listening'
            ? `正确答案 ${correct.id}。听力原文里这一段对应：${source.sentence}`
            : `正确答案 ${correct.id}。原文中对应的一句：${source.sentence}`,
        auto: true,
      }
      stats.filled += 1
      stats.byType[type] = (stats.byType[type] ?? 0) + 1
      if (samples.length < 6) {
        samples.push({ sectionId: section.id, no: question.no, answer: correct.id, locate: source.sentence.slice(0, 120) })
      }
    }
  }
}

console.log('扫描结果：')
for (const [key, value] of Object.entries(stats)) {
  if (key === 'byType') continue
  console.log(`  ${key}: ${value}`)
}
console.log('  按题型补入：', JSON.stringify(stats.byType))
if (VERBOSE) {
  for (const sample of samples) console.log('  样例', JSON.stringify(sample))
}

if (WRITE && stats.filled > 0) {
  fs.writeFileSync(SEED, `${JSON.stringify(papers, null, 2)}\n`)
  console.log(`\n已写回 ${path.relative(ROOT, SEED)}（${stats.filled} 条）`)
} else if (!WRITE) {
  console.log('\n（预演，未写文件；加 --write 落盘）')
}
