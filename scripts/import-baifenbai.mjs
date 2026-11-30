#!/usr/bin/env node
/**
 * 把「百分百英语」（baifenbai.xyz）导出的题库数据并进 data/seed/papers.json。
 *
 * 数据来源：站点静态文件 `data/cet_listening_bank.js` 与 `data/cet_readings.js`
 *（文件头自述「数据来源：过级鸭导出」）。只取听力与仔细阅读两个题型，
 * 因为这两块带答案、带中文解析、带听力原文（中英对照）。
 *
 * 规则：
 *  - 只补不减：已有题干/选项/答案/原文一律不覆盖，除非目标是空值；
 *  - 缺听力小节的卷（多为第三套）按站点数据补一整节，并在 meta.transcriptNote 里
 *    注明「与第 N 套共用」的来源；
 *  - 阅读只补答案与空缺的题干/选项，不替换已有正文。
 *
 * 用法：
 *   node scripts/import-baifenbai.mjs            # 只报告
 *   node scripts/import-baifenbai.mjs --write    # 写回 data/seed/papers.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SEED = path.join(ROOT, 'data', 'seed', 'papers.json')
const CANDIDATES = [
  path.join(ROOT, '.tmp', 'online-bank'),
  path.join(ROOT, 'data', 'source', 'online-bank'),
]

const args = new Set(process.argv.slice(2))
const WRITE = args.has('--write')
const CREATE = args.has('--create')

const LISTENING_ORDER = ['Section A', 'Section B', 'Section C']
const TYPE_ORDER = ['writing', 'listening', 'cloze', 'matching', 'reading', 'translation']

function readData(file) {
  for (const dir of CANDIDATES) {
    const full = path.join(dir, file)
    if (!fs.existsSync(full)) continue
    const raw = fs.readFileSync(full, 'utf8')
    const start = raw.indexOf('[')
    const end = raw.lastIndexOf(']')
    if (start < 0 || end < start) throw new Error(`${file} 里找不到数组`)
    return JSON.parse(raw.slice(start, end + 1))
  }
  throw new Error(`找不到 ${file}：先跑 node scripts/fetch-baifenbai.mjs`)
}

function levelOf(type) {
  return type === '四级' ? 'cet4' : 'cet6'
}

function paperId(level, year, month, setNo) {
  return `${level}-${year}-${String(month).padStart(2, '0')}-set-${String(setNo).padStart(2, '0')}`
}

function segmentsToText(segments) {
  return (segments || [])
    .map((seg) => String(seg.en || '').trim())
    .filter(Boolean)
    .join(' ')
}

function segmentsToZh(segments) {
  return (segments || [])
    .map((seg) => String(seg.zh || '').trim())
    .filter(Boolean)
    .join('')
}

const ORDINALS = ['One', 'Two', 'Three', 'Four']

/** 按 kind 归类成英文小节名，同类按出现顺序编号（Conversation One / Passage Two …） */
function groupLabel(group, counters) {
  const kind = String(group.kind || '').trim()
  const nums = group.nums || []
  const from = nums.length ? String(nums[0]) : ''
  const to = nums.length ? String(nums[nums.length - 1]) : ''
  let family = ''
  if (kind.includes('新闻')) family = 'News Report'
  else if (kind.includes('对话')) family = 'Conversation'
  else if (kind.includes('篇章') || kind.includes('短文')) family = 'Passage'
  else if (kind.includes('讲座') || kind.includes('讲话') || kind.includes('报道')) family = 'Recording'

  if (family) {
    const used = counters.get(family) || 0
    counters.set(family, used + 1)
    const ordinal = ORDINALS[used] || String(used + 1)
    return from && to ? `${family} ${ordinal}（${from}-${to}）` : `${family} ${ordinal}`
  }
  const base = kind || group.section || 'Group'
  return from && to ? `${base}（${from}-${to}）` : base
}

function buildListeningSection(paper, set) {
  const groups = set.groups || []
  const questions = []
  const transcripts = []
  const bounds = []
  const reused = new Set()
  const counters = new Map()

  groups.forEach((rawGroup) => {
    const label = groupLabel(rawGroup, counters)
    const nums = (rawGroup.nums || []).map(Number).filter((n) => Number.isFinite(n))
    for (const extra of rawGroup.questions || []) {
      questions.push({
        no: String(extra.num),
        stem: String(extra.stem || '').trim(),
        options: (extra.options || []).map((text, i) => ({
          id: String.fromCharCode(65 + i),
          text: String(text || '').trim(),
        })),
        answer: String(extra.answer || '').trim().toUpperCase(),
        explanation: extra.analysis ? { why: String(extra.analysis).trim() } : {},
        keyWords: [],
        groupLabel: rawGroup.section || '',
      })
    }
    const text = segmentsToText(rawGroup.transcript)
    if (text) transcripts.push({ label, transcript: text })
    if (nums.length) bounds.push({ label: rawGroup.section || label, from: String(nums[0]), to: String(nums[nums.length - 1]) })
    const tag = String(rawGroup.reused || '').trim()
    if (tag) reused.add(tag)
  })

  const existing = (paper.sections || []).find((s) => s.type === 'listening')
  const note = reused.size
    ? `这套的听力与第二套共用（题目、音频、原文相同），来源标注：${[...reused][0]}。`
    : ''

  const section = existing || {
    id: `${paper.id}-listening`,
    type: 'listening',
    orderNo: 2,
    title: 'Listening Comprehension',
    passageTitle: '',
    passage: '',
    translation: '',
    paragraphs: [],
    instructions: '听力部分。每题只能听两遍，先看选项再听。',
    audioFile: '',
    durationMin: 30,
    meta: {},
    questions: [],
  }
  const meta = section.meta || {}
  const fromSite = transcripts.length > 0
  const canRewrite = !(meta.transcripts || []).length || meta.transcriptSource === 'baifenbai' || Boolean(meta.sourceLabel)
  if (fromSite && canRewrite) {
    meta.transcripts = transcripts
    meta.transcript = transcripts.map((t) => t.transcript).join('\n\n')
    meta.transcriptSource = 'baifenbai'
  }
  // 中文对照独立判断：原文可能来自资料包（英文更好，不该覆盖），但站点独有的中译仍然值得补。
  const zh = groups.map((g) => segmentsToZh(g.transcript)).filter(Boolean).join('\n\n')
  if (zh && (canRewrite || !meta.transcriptZh)) meta.transcriptZh = zh
  if (!(meta.groups || []).length && bounds.length) {
    meta.groups = LISTENING_ORDER.map((label) => bounds.find((b) => b.label === label)).filter(Boolean)
    if (!meta.groups.length) meta.groups = bounds
  }
  if (note && !meta.transcriptNote) meta.transcriptNote = note
  if (set.label) meta.sourceLabel = String(set.label)
  section.meta = meta

  if (!(section.questions || []).length) {
    section.questions = questions
  } else {
    // 已有题目：只补空答案与空解析
    const byNo = new Map(section.questions.map((q) => [String(q.no), q]))
    for (const q of questions) {
      const target = byNo.get(q.no)
      if (!target) continue
      if (!target.answer) target.answer = q.answer
      if (!target.stem && q.stem) target.stem = q.stem
      if ((!target.options || !target.options.length) && q.options.length) target.options = q.options
      if (!target.explanation || !Object.keys(target.explanation).length) target.explanation = q.explanation
      if (!Array.isArray(target.keyWords)) target.keyWords = []
      if (!target.groupLabel && q.groupLabel) target.groupLabel = q.groupLabel
    }
  }

  return { section, created: !existing, questionCount: section.questions.length, transcripts: (section.meta.transcripts || []).length }
}

function renumber(paper) {
  const counters = new Map()
  for (const section of paper.sections || []) {
    const index = TYPE_ORDER.indexOf(section.type)
    const bucket = index < 0 ? 99 : index
    const used = (counters.get(bucket) || 0) + 1
    counters.set(bucket, used)
    section.orderNo = bucket + (section.type === 'reading' ? used - 1 : 0)
  }
  paper.sections.sort((a, b) => a.orderNo - b.orderNo)
  paper.sections.forEach((section, i) => {
    section.orderNo = i + 1
  })
}

function buildReadingSection(id, item, orderNo) {
  return {
    id: `${id}-reading-${orderNo - 1}`,
    type: 'reading',
    orderNo,
    title: 'Reading Comprehension',
    passageTitle: '',
    passage: String(item.content || '').trim(),
    translation: '',
    paragraphs: [],
    instructions: '仔细阅读。读文章，回答后面的问题。',
    audioFile: '',
    durationMin: 40,
    meta: {},
    questions: (item.questions || []).map((q, index) => ({
      no: String(q.num ?? index + 1),
      stem: String(q.stem || '').trim(),
      options: (q.options || []).map((text, i) => ({ id: String.fromCharCode(65 + i), text: String(text || '').trim() })),
      answer: String((item.answers || [])[index] || q.answer || '').trim().toUpperCase(),
      explanation: {},
      keyWords: [],
      groupLabel: '',
    })),
  }
}

function makePaper(level, year, month, setNo) {
  const id = paperId(level, year, month, setNo)
  const levelLabel = level === 'cet4' ? '四级' : '六级'
  return {
    id,
    title: `${year}年${month}月 ${levelLabel}真题 · 第${setNo}套`,
    level,
    year,
    month,
    setNo,
    sourceNote: `${year}年${month}月 ${levelLabel}真题 · 第${setNo}套`,
    durationMin: 130,
    orderNo: 0,
    sections: [],
  }
}

function sortPapers(list) {
  list.sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year
    if (a.month !== b.month) return b.month - a.month
    if (a.level !== b.level) return a.level === 'cet6' ? -1 : 1
    return a.setNo - b.setNo
  })
  list.forEach((paper, index) => {
    paper.orderNo = index + 1
  })
}

const listening = readData('cet_listening_bank.js')
const readings = readData('cet_readings.js')
const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const byId = new Map(papers.map((p) => [p.id, p]))

let listeningFilled = 0
let listeningCreated = 0
let answerFilled = 0
let readingAnswered = 0
let readingCreated = 0
const missingPapers = []
const createdPapers = []

for (const set of listening) {
  const level = levelOf(set.type)
  const id = paperId(level, set.year, set.month, set.setNum)
  let paper = byId.get(id)
  if (!paper) {
    if (!CREATE) {
      missingPapers.push(id)
      continue
    }
    paper = makePaper(level, set.year, set.month, set.setNum)
    byId.set(id, paper)
    papers.push(paper)
    createdPapers.push(id)
  }
  const before = (paper.sections || []).find((s) => s.type === 'listening')
  const beforeAnswers = before ? (before.questions || []).filter((q) => q.answer).length : 0
  const result = buildListeningSection(paper, set)
  if (result.created) {
    paper.sections.push(result.section)
    renumber(paper)
    listeningCreated += 1
  } else {
    listeningFilled += 1
  }
  const after = (paper.sections || []).find((s) => s.type === 'listening')
  const afterAnswers = after ? (after.questions || []).filter((q) => q.answer).length : 0
  answerFilled += Math.max(0, afterAnswers - beforeAnswers)
}

// 阅读：按 (level, year, month, set, passageNum) 对应 reading 小节的顺序
const readingBuckets = new Map()
for (const item of readings) {
  const level = levelOf(item.type)
  const id = paperId(level, item.year, item.month, item.setNum)
  if (!byId.has(id)) continue
  const key = `${id}#${item.passageNum}`
  readingBuckets.set(key, item)
}
for (const [key, item] of readingBuckets) {
  const [id, passageNo] = key.split('#')
  const paper = byId.get(id)
  if (!paper) continue
  const list = (paper.sections || []).filter((s) => s.type === 'reading')
  let section = list[Number(passageNo) - 1]
  if (!section) {
    if (!CREATE) continue
    section = buildReadingSection(id, item, 3 + Number(passageNo) - 1)
    paper.sections.push(section)
    renumber(paper)
    readingCreated += 1
    continue
  }
  const answers = item.answers || []
  section.questions = section.questions || []
  section.questions.forEach((q, i) => {
    if (!q.answer && answers[i]) {
      q.answer = answers[i]
      readingAnswered += 1
    }
  })
}

if (CREATE) sortPapers(papers)

console.log(`听力：补满 ${listeningFilled} 套、新建 ${listeningCreated} 节、新增答案 ${answerFilled} 条`)
console.log(`阅读：补答案 ${readingAnswered} 条、新建 ${readingCreated} 节`)
console.log(`新建整套：${createdPapers.length}${createdPapers.length ? ` -> ${createdPapers.slice(0, 10).join(', ')}${createdPapers.length > 10 ? ' …' : ''}` : ''}`)
if (missingPapers.length) {
  console.log(`站点有、我们没建卷的（${missingPapers.length}）：${missingPapers.slice(0, 12).join(', ')}${missingPapers.length > 12 ? ' …' : ''}`)
}
if (WRITE) {
  fs.writeFileSync(SEED, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log(`已写入 ${path.relative(ROOT, SEED)}（${papers.length} 套）`)
} else {
  console.log('（未写入，加 --write 落盘）')
}
