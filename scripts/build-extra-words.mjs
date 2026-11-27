import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const PAPERS_PATH = path.join(ROOT, 'data/seed/papers.json')
const DICTIONARY_PATH = path.join(ROOT, 'data/seed/dictionary.json')
const WORDS_PATH = path.join(ROOT, 'data/seed/words.json')
const OUT_PATH = path.join(ROOT, 'data/seed/words-extra.json')
const LIMIT = Number(process.env.EXTRA_WORDS || 200)

const STOP_WORDS = new Set(
  'a an the and or but if of to in on at for with by from as is are was were be been being it its this that these those they them their we our you your he she his her i me my not no do does did have has had can could should would may might must will shall about into over under than then there here what which who whom whose when where why how all any both each few more most other some such only own same so too very just also'.split(
    /\s+/,
  ),
)

function splitSentences(text) {
  return String(text || '')
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
}

function cleanMeaning(entry) {
  const source = String(entry.meaning || entry.translation || '')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '')
  const lines = source
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const line = lines.find((item) => /[\u4e00-\u9fff]/.test(item)) || ''
  const cleaned = line
    .replace(/^[a-z]+\.\s*/i, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return ''
  if (/过去式|过去分词|复数|第三人称|缩写|变体/.test(cleaned)) return ''
  return cleaned
    .split(/[;；]/)
    .slice(0, 2)
    .join('；')
    .slice(0, 90)
}

function contentPos(entry, translation) {
  const pos = String(entry.pos || '').split(/\s+/)[0]
  if (/^(n|v|vt|vi|adj|adv|a)\.?$/i.test(pos)) return pos
  const match = String(translation || '').match(/^(n|v|vt|vi|adj|adv|a)\./i)
  return match ? match[0] : ''
}

const papers = JSON.parse(fs.readFileSync(PAPERS_PATH, 'utf8'))
const dictionary = JSON.parse(fs.readFileSync(DICTIONARY_PATH, 'utf8'))
const coreWords = JSON.parse(fs.readFileSync(WORDS_PATH, 'utf8'))
const coreSet = new Set(coreWords.map((word) => word.headword.toLowerCase()))
const entries = new Map(dictionary.entries.map((entry) => [entry.word.toLowerCase(), entry]))

const candidates = new Map()

for (const paper of papers) {
  const sentences = []
  for (const section of paper.sections) {
    if (!['reading', 'matching'].includes(section.type)) continue
    if (section.passage) sentences.push(...splitSentences(section.passage))
    for (const paragraph of section.paragraphs || []) {
      if (paragraph.en) sentences.push(...splitSentences(paragraph.en))
    }
    for (const paragraph of section.meta?.paragraphs || []) {
      if (paragraph.text) sentences.push(...splitSentences(paragraph.text))
    }
  }

  for (const sentence of sentences) {
    if (sentence.length < 30 || sentence.length > 220) continue
    if (!/^[A-Z0-9“‘\"'(]/.test(sentence)) continue
    if ((sentence.match(/[“”]/g) || []).length % 2 !== 0) continue
    if (/[[\]]/.test(sentence)) continue
    const tokens = sentence.match(/[A-Za-z][A-Za-z'’-]*/g) || []
    for (const raw of tokens) {
      const lower = raw.toLowerCase().replace(/’/g, "'")
      if (raw !== lower) continue
      if (!/^[a-z][a-z'’-]*$/.test(lower) || lower.length < 4 || lower.length > 18) continue
      const entry = entries.get(lower)
      if (!entry) continue
      const tags = String(entry.tag || '').split(/\s+/)
      if (!tags.includes('cet6') || tags.includes('cet4') || tags.includes('gk') || tags.includes('zk')) {
        continue
      }
      if (coreSet.has(lower) || STOP_WORDS.has(lower)) continue
      const meaning = cleanMeaning(entry)
      if (!meaning) continue
      const pos = contentPos(entry, entry.translation)
      if (!pos) continue
      const current = candidates.get(lower) || {
        count: 0,
        example: sentence,
        meaning,
        pos,
        phonetic: entry.phonetic || '',
      }
      current.count += 1
      if (sentence.length < current.example.length) current.example = sentence
      candidates.set(lower, current)
    }
  }
}

const selected = [...candidates.entries()]
  .filter(([, candidate]) => candidate.count >= 2)
  .sort(([wordA, a], [wordB, b]) => b.count - a.count || wordA.localeCompare(wordB))
  .slice(0, LIMIT)
  .map(([word, candidate]) => ({
    headword: word,
    pos: candidate.pos,
    meaningCn: candidate.meaning,
    exampleEn: candidate.example,
    exampleCn: '',
    level: 'cet6',
    phonetic: candidate.phonetic,
    exampleForm: word,
    book: 'all-papers',
  }))

fs.writeFileSync(OUT_PATH, JSON.stringify(selected, null, 2) + '\n')
console.log(
  JSON.stringify(
    {
      sourcePapers: papers.length,
      candidates: candidates.size,
      selected: selected.length,
      path: OUT_PATH,
      sample: selected.slice(0, 8).map((word) => word.headword),
    },
    null,
    2,
  ),
)
