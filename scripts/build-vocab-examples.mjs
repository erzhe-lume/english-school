/**
 * 从真题正文里给词表反抽例句。
 *
 * 词表（data/seed/vocab/*.json）只有词条与词义，例句全是空的；而题库里
 * 已经有带中译的逐句语料（阅读段落 sentences[]、听力逐句 segments[]），
 * 正好可以给每个词配一句「真题里真实出现过」的例句。
 *
 * 输出 data/seed/vocab/examples.json，由 server/vocab.ts 在导入词书时回填，
 * 只填空着的 example_en，不覆盖词典原本的例句。
 *
 *   node scripts/build-vocab-examples.mjs            # 写入
 *   node scripts/build-vocab-examples.mjs --dry-run  # 只看统计
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PAPERS = path.join(ROOT, 'data/seed/papers.json')
const VOCAB_DIR = path.join(ROOT, 'data/seed/vocab')
const OUT = path.join(VOCAB_DIR, 'examples.json')
const DRY = process.argv.includes('--dry-run')

const BOOKS = ['cet4-outline', 'cet6-outline', 'cet4-core1500', 'cet6-core1500']

const MIN_CHARS = 28
const MAX_CHARS = 240
const SKIP = /(__|\bQuestions? \d|\bSection [ABC]\b|\bPassage (One|Two|Three|Four)\b|第\s*\d+\s*空)/i

/** 句子里含有这些片段就说明是题目说明或占位，不适合当例句。 */
function usable(en) {
  const text = en.trim()
  if (text.length < MIN_CHARS || text.length > MAX_CHARS) return false
  if (SKIP.test(text)) return false
  const words = text.split(/\s+/).length
  return words >= 6 && words <= 45
}

function splitSentences(text) {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])["')\]]?\s+(?=[A-Z"“(])/)
    .map((part) => part.trim())
    .filter(Boolean)
}

const TYPE_LABEL = {
  listening: '听力',
  cloze: '选词填空',
  matching: '长篇阅读',
  reading: '仔细阅读',
  writing: '写作',
  translation: '翻译',
}

function paperLabel(paper) {
  const level = paper.level === 'cet4' ? '四级' : '六级'
  const month = paper.month ? `${paper.month}月` : ''
  return `${paper.year}年${month}${level}第${paper.setNo ?? 1}套`
}

/** 把一套卷子里所有能当例句的句子摊平。 */
function collectCorpus(papers) {
  const out = []
  const push = (en, zh, source, kind) => {
    const text = (en || '').replace(/\s+/g, ' ').trim()
    if (!usable(text)) return
    out.push({ en: text, zh: (zh || '').replace(/\s+/g, ' ').trim(), source, kind })
  }

  for (const paper of papers) {
    const label = paperLabel(paper)
    for (const section of paper.sections || []) {
      const source = `${label} · ${TYPE_LABEL[section.type] || section.title || section.type}`
      for (const paragraph of section.paragraphs || []) {
        const pairs = Array.isArray(paragraph.sentences) ? paragraph.sentences : []
        if (pairs.length) {
          for (const pair of pairs) push(pair.en, pair.zh, source, section.type)
          continue
        }
        for (const sentence of splitSentences(paragraph.en || '')) push(sentence, '', source, section.type)
      }
      for (const group of section.meta?.transcripts || []) {
        const segments = Array.isArray(group.segments) ? group.segments : []
        if (segments.length) {
          for (const line of segments) push(line.en, line.zh, source, 'listening')
          continue
        }
        for (const sentence of splitSentences(group.transcript || '')) push(sentence, '', source, 'listening')
      }
      if (!(section.paragraphs || []).length && section.passage) {
        for (const sentence of splitSentences(section.passage)) push(sentence, '', source, section.type)
      }
      for (const question of section.questions || []) {
        if (!question.stem || /第\s*\d+\s*空/.test(question.stem)) continue
        for (const sentence of splitSentences(question.stem)) push(sentence, '', source, 'question')
      }
    }
  }
  return out
}

const IRREGULAR = new Map([
  ['be', ['is', 'are', 'was', 'were', 'been', 'being']],
  ['have', ['has', 'had', 'having']],
  ['do', ['does', 'did', 'done', 'doing']],
  ['go', ['goes', 'went', 'gone', 'going']],
  ['make', ['makes', 'made', 'making']],
  ['take', ['takes', 'took', 'taken', 'taking']],
  ['come', ['comes', 'came', 'coming']],
  ['see', ['sees', 'saw', 'seen', 'seeing']],
  ['get', ['gets', 'got', 'gotten', 'getting']],
  ['give', ['gives', 'gave', 'given', 'giving']],
  ['find', ['finds', 'found', 'finding']],
  ['think', ['thinks', 'thought', 'thinking']],
  ['know', ['knows', 'knew', 'known', 'knowing']],
  ['say', ['says', 'said', 'saying']],
  ['become', ['becomes', 'became', 'becoming']],
  ['begin', ['begins', 'began', 'begun', 'beginning']],
  ['bring', ['brings', 'brought', 'bringing']],
  ['buy', ['buys', 'bought', 'buying']],
  ['choose', ['chooses', 'chose', 'chosen', 'choosing']],
  ['child', ['children']],
  ['man', ['men']],
  ['woman', ['women']],
  ['person', ['people']],
  ['life', ['lives']],
  ['foot', ['feet']],
])

/** 词形候选：原形 + 常见屈折，够覆盖真题里的实际写法。 */
function forms(word) {
  const base = word.toLowerCase()
  const list = new Set([base, `${base}s`, `${base}es`, `${base}ed`, `${base}d`, `${base}ing`])
  if (/[^aeiou]y$/.test(base)) {
    const stem = base.slice(0, -1)
    list.add(`${stem}ies`)
    list.add(`${stem}ied`)
    list.add(`${stem}ying`)
  }
  if (/e$/.test(base)) {
    const stem = base.slice(0, -1)
    list.add(`${stem}ing`)
    list.add(`${stem}ed`)
  }
  if (/[^aeiou][aeiou][^aeiouwxy]$/.test(base)) {
    const last = base.at(-1)
    list.add(`${base}${last}ed`)
    list.add(`${base}${last}ing`)
  }
  for (const extra of IRREGULAR.get(base) || []) list.add(extra)
  return [...list]
}

/**
 * 每个词在语料里第一次出现的位置。为了一次扫描解决全部词表，
 * 先给每个 token 建「最早出现的句子下标」，再按候选词形查表。
 */
function buildIndex(corpus) {
  const any = new Map()
  const withZh = new Map()
  corpus.forEach((item, order) => {
    const tokens = item.en.toLowerCase().match(/[a-z][a-z'-]*/g) || []
    for (const token of tokens) {
      const clean = token.replace(/^'+|'+$/g, '')
      if (!clean) continue
      if (!any.has(clean)) any.set(clean, order)
      if (item.zh && !withZh.has(clean)) withZh.set(clean, order)
    }
  })
  return { any, withZh }
}

function pickExample(index, corpus, headword) {
  let best = -1
  let bestForm = headword
  // 先找带中译的句子：例句下面配一句中文，记词才不是靠猜。
  for (const form of forms(headword)) {
    const order = index.withZh.get(form)
    if (order === undefined) continue
    if (best < 0 || order < best) {
      best = order
      bestForm = form
    }
  }
  if (best < 0) {
    for (const form of forms(headword)) {
      const order = index.any.get(form)
      if (order === undefined) continue
      if (best < 0 || order < best) {
        best = order
        bestForm = form
      }
    }
  }
  if (best < 0) return null
  const hit = corpus[best]
  return { en: hit.en, zh: hit.zh, source: hit.source, form: bestForm }
}

function main() {
  const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8'))
  // 新卷优先：同一句话里出现过的词，例句更贴近当前考试。
  papers.sort((a, b) => (b.year - a.year) || (b.month - a.month) || (a.setNo - b.setNo))
  const corpus = collectCorpus(papers)
  const index = buildIndex(corpus)
  console.log(`语料 ${corpus.length} 句（带中译 ${corpus.filter((s) => s.zh).length} 句），来源 ${papers.length} 套`)

  const payload = {}
  let total = 0
  for (const book of BOOKS) {
    const file = path.join(VOCAB_DIR, `${book}.json`)
    if (!fs.existsSync(file)) {
      console.log(`跳过 ${book}：没有 ${path.relative(ROOT, file)}`)
      continue
    }
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    const words = data.words || []
    const examples = {}
    let withZh = 0
    for (const word of words) {
      if (word.exampleEn) continue
      const hit = pickExample(index, corpus, word.headword)
      if (!hit) continue
      examples[word.headword.toLowerCase()] = hit
      if (hit.zh) withZh += 1
    }
    payload[book] = examples
    total += Object.keys(examples).length
    console.log(
      `${book.padEnd(14)} ${String(words.length).padStart(5)} 词 → 例句 ${String(Object.keys(examples).length).padStart(5)}` +
        `（含中译 ${withZh}）`,
    )
  }

  if (DRY) {
    console.log('\n--dry-run：没有写文件')
    return
  }
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 0) + '\n', 'utf8')
  const bytes = fs.statSync(OUT).size
  console.log(`\n写入 ${path.relative(ROOT, OUT)}：${total} 条例句 / ${(bytes / 1024).toFixed(0)} KB`)
}

main()
