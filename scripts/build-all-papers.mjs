import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = process.env.CET6_SOURCE || 'D:/下载/changku/六级'
const DUMP_DIR = path.join(SOURCE, '_work/dump')
const ANS_DIR = path.join(SOURCE, '_work/ans')
const AUDIO_DIR = path.join(SOURCE, '听力音频')
const WRITING_JS = path.join(SOURCE, '_answers/writing.js')
const TRANSLATION_JS = path.join(SOURCE, '_answers/translation.js')
const OUT = path.join(ROOT, 'data/seed/papers.json')

const SET_LABELS = { 1: '第一套', 2: '第二套', 3: '第三套' }
const MANUAL_PARAGRAPH_GROUPS = {
  '2026-6-1-1': [[1], [2, 3], [4], [5]],
  '2026-6-1-2': [[1], [2], [3], [4, 5], [6], [7, 8], [9], [10], [11]],
}
const MANUAL_CLOZE_GROUPS = {
  '2021-12-2': [[1], [2], [3, 4]],
  '2021-12-3': [[1], [2], [3, 4]],
}
const MANUAL_CLOZE_TRANSLATIONS = {
  '2026-6-1': [
    '州立法机构面前摆着两项提案，意在为不断上涨的房租设定一些限制——一些议员称，房租上涨正在推高无家可归者的比例。',
    '这两项提案对租金涨幅设定上限，在多数情况下使该州房东的涨租幅度不得超过通货膨胀率。房龄不足十年的建筑、公共住房、超出日常维护范围的改造，以及因经济困难而获准的豁免，都属于例外情形。',
    '在2020年的一项研究中，美国政府问责局的研究人员估计，房租每上涨100美元，就与无家可归者比例上升9%相关联。',
    '房租上涨对某些人口群体（如少数族裔）的负面影响更为严重。',
    '众议员亚历克斯·拉梅尔解释了为何他认为这类立法如此重要，并讲述了一位在社区中艰难度日的选民的故事。',
    '拉梅尔指出了两位数涨幅的房租所带来的毁灭性影响，并说他是在与贝灵厄姆一位年轻人交谈之后，才决定提出这项立法的。“他刚从西华盛顿大学毕业，刚刚找到一份新工作，”拉梅尔说，“他却要离开我们的社区，因为房东通知他，房租每月要涨600美元。”',
    '华盛顿州租赁住房协会反对这项立法。该协会断言，这一政策实际上并不能解决房租问题。',
    '它反而会惩罚小房东，让富裕的租房者轻易获得廉价住房。',
    '“房租管制政策在本县每一个已经实施的地方都失败了。它没有在任何地方解决过一个住房问题。而且在决定谁能享受房租管制带来的好处时，它也不分贫富，”租赁住房联盟的切斯特·鲍德温说。',
  ],
}

function readJsArray(file, variable) {
  if (!fs.existsSync(file)) return []
  const code = fs.readFileSync(file, 'utf8')
  const context = {}
  vm.createContext(context)
  try {
    vm.runInContext(`${code};globalThis.__DATA__=${variable};`, context, { timeout: 2000 })
    return Array.isArray(context.__DATA__) ? context.__DATA__ : []
  } catch {
    return []
  }
}

const writingData = readJsArray(WRITING_JS, 'WRITING_EXAMS')
const translationData = readJsArray(TRANSLATION_JS, 'TRANSLATION_DATA')
const writingByKey = new Map()
for (const item of writingData) {
  const month = Number(String(item.period).replace(/[^0-9]/g, ''))
  const setNo = Object.entries(SET_LABELS).find(([, label]) => label === item.set)?.[0]
  if (month && setNo) writingByKey.set(`${item.year}-${month}-${setNo}`, item)
}
const translationByKey = new Map()
for (const item of translationData) {
  const month = Number(String(item.period).replace(/[^0-9]/g, ''))
  const setNo = Object.entries(SET_LABELS).find(([, label]) => label === item.set)?.[0]
  if (month && setNo) translationByKey.set(`${item.year}-${month}-${setNo}`, item)
}

const audioByKey = new Map()
if (fs.existsSync(AUDIO_DIR)) {
  for (const fileName of fs.readdirSync(AUDIO_DIR)) {
    const match = fileName.match(/(\d{4})-(\d{2})-set-(\d+)/i)
    if (match) {
      audioByKey.set(`${Number(match[1])}-${Number(match[2])}-${Number(match[3])}`, fileName)
    }
  }
}

function linesOf(file) {
  return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n')
}

function findParts(lines) {
  const starts = []
  lines.forEach((line, index) => {
    if (/^####\s*PART/i.test(line)) starts.push(index)
  })
  return starts.map((start, index) => {
    const end = index + 1 < starts.length ? starts[index + 1] : lines.length
    return { heading: lines[start], lines: lines.slice(start + 1, end) }
  })
}

function partContent(parts, pattern) {
  return parts.find((part) => pattern.test(part.heading))?.lines || []
}

function parseAnswerLine(lines, label, from, to) {
  const regex = new RegExp(`-\\s*${label}\\s+${from}-${to}:\\s*([^\\s]+)`, 'i')
  for (const line of lines) {
    const match = line.match(regex)
    if (match) {
      const raw = match[1].trim()
      if (!raw || raw.length < to - from + 1 || raw.includes('?')) return null
      return raw.slice(0, to - from + 1).split('')
    }
  }
  return null
}

function splitSections(lines) {
  const starts = []
  lines.forEach((line, index) => {
    const match = line.match(/^###\s*SECTION\s*([ABC])/i)
    if (match) starts.push({ index, label: match[1].toUpperCase(), heading: line })
  })
  return starts.map((start, index) => ({
    ...start,
    lines: lines.slice(start.index + 1, index + 1 < starts.length ? starts[index + 1].index : lines.length),
  }))
}

function cleanLine(line) {
  return line.replace(/^\s*\[[A-Z-]+\]\s*/, '').replace(/\s+$/g, '').trim()
}

function parseOptions(lines) {
  const options = []
  let current = null
  for (const line of lines) {
    const match = line.match(/^\s*([A-D])[.)]\s*(.*)$/)
    if (match) {
      if (current) options.push(current)
      current = { id: match[1], text: match[2].trim() }
    } else if (current) {
      const text = line.trim()
      if (text && !text.startsWith('[') && !/^###|^####/.test(text)) current.text += ` ${text}`
    }
  }
  if (current) options.push(current)
  return options
}

function parseListening(lines, answers) {
  if (!answers) return null
  const sections = splitSections(lines)
  const questions = []
  const groups = []
  for (const section of sections) {
    let current = null
    const groupQuestions = []
    for (const line of section.lines) {
      const start = line.match(/^\[S(\d+)\]\s*(.*)$/)
      if (start) {
        if (current) questions.push(current)
        current = {
          no: Number(start[1]),
          stem: start[2].trim(),
          options: [],
          groupLabel: `Section ${section.label}`,
        }
        groupQuestions.push(current)
        continue
      }
      if (!current) continue
      const option = line.match(/^\s*([A-D])[.)]\s*(.*)$/)
      if (option) {
        current.options.push({ id: option[1], text: option[2].trim() })
      } else if (current.options.length === 0) {
        const text = line.trim()
        if (text && !text.startsWith('[') && !/^###|^####/.test(text)) current.stem += ` ${text}`
      } else if (line.trim() && !/^\[|^###|^####/.test(line.trim())) {
        current.options[current.options.length - 1].text += ` ${line.trim()}`
      }
    }
    if (current) questions.push(current)
    if (groupQuestions.length) {
      groups.push({
        label: `Section ${section.label}`,
        from: groupQuestions[0].no,
        to: groupQuestions[groupQuestions.length - 1].no,
      })
    }
  }
  if (questions.length < 25) return null
  for (const question of questions) {
    const answer = answers[question.no - 1]
    if (!answer) return null
    question.answer = answer
  }
  const instructions =
    lines.find((line) => /^\[DIR\]/.test(line))?.replace(/^\[DIR\]\s*/, '').trim() || ''
  return { questions, groups, instructions }
}

function parseWriting(lines) {
  const dir = lines.find((line) => /^\[DIR\]/.test(line))
  const prompt = dir ? dir.replace(/^\[DIR\]\s*/, '').trim() : ''
  const materials = lines
    .filter((line) => /^\[P-\]/.test(line))
    .map(cleanLine)
    .filter(Boolean)
  if (!prompt) return null
  return { prompt, materials }
}

function parseTranslation(lines) {
  const paragraphs = lines.filter((line) => /^\[P-\]/.test(line)).map(cleanLine).filter(Boolean)
  if (!paragraphs.length) return null
  return { original: paragraphs.join('\n\n') }
}

function parseBank(lines) {
  const bankIndex = lines.findIndex((line) => /^\[BANK\]/.test(line))
  if (bankIndex < 0) return null
  const text = lines
    .slice(bankIndex)
    .map((line) => line.replace(/^\[[A-Z-]+\]\s*/, ''))
    .join(' ')
  const bank = new Map()
  const regex = /(?:^|\s)([A-O0])\s*[.)]\s*([A-Za-z][A-Za-z'-]*)/g
  let match
  while ((match = regex.exec(text))) {
    const letter = match[1] === '0' ? 'O' : match[1]
    if (!bank.has(letter)) bank.set(letter, match[2])
  }
  if (bank.size < 15) return null
  return [...bank.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, textValue]) => ({ id, text: textValue }))
}

function parseCloze(section, ans) {
  if (!ans || !ans.cloze || !ans.cloze.answers) return null
  const answers = ans.cloze.answers
  const bank = parseBank(section.lines)
  if (!bank) return null
  const bankIndex = section.lines.findIndex((line) => /^\[BANK\]/.test(line))
  const passageLines = section.lines
    .slice(0, bankIndex >= 0 ? bankIndex : undefined)
    .filter((line) => /^\[P-\]/.test(line))
    .map(cleanLine)
    .filter((line) => line && !/^Directions?/i.test(line))
  const passage = passageLines.join('\n\n')
  if (!passage) return null
  const questions = []
  for (let no = 26; no <= 35; no += 1) {
    const answer = answers[String(no)]
    if (!answer || !bank.some((option) => option.id === answer)) return null
    questions.push({
      no,
      stem: `第 ${no} 空`,
      options: [],
      answer,
      explanation: ans.cloze.explain?.[String(no)] || {},
      keyWords: [],
    })
  }
  return {
    passage,
    passageLines,
    bank,
    questions,
    translation: ans.cloze.translation || '',
  }
}

function parseMatching(section, ans) {
  if (!ans || !ans.matching || !ans.matching.answers) return null
  const paragraphs = []
  const statements = []
  let current = null
  const intro = []
  for (const line of section.lines) {
    const para = line.match(/^\[P([A-Z])\]\s*(.*)$/)
    if (para) {
      paragraphs.push({ id: para[1], text: para[2].trim() })
      continue
    }
    const statement = line.match(/^\[S(\d+)\]\s*(.*)$/)
    if (statement) {
      if (current) statements.push(current)
      current = { no: Number(statement[1]), stem: statement[2].trim() }
      continue
    }
    if (current && line.trim() && !/^\[|^###|^####/.test(line.trim())) {
      current.stem += ` ${line.trim()}`
    } else if (!current && /^\[P-\]/.test(line)) {
      intro.push(cleanLine(line))
    }
  }
  if (current) statements.push(current)
  const validStatements = statements.filter((statement) => statement.no >= 36 && statement.no <= 45)
  if (paragraphs.length < 10 || validStatements.length !== 10) return null
  const questions = []
  for (const statement of validStatements) {
    const answer = ans.matching.answers[String(statement.no)]
    if (!answer || !paragraphs.some((paragraph) => paragraph.id === answer)) return null
    questions.push({
      ...statement,
      options: [],
      answer,
      explanation: ans.matching.explain?.[String(statement.no)] || {},
      keyWords: [],
    })
  }
  return {
    paragraphs,
    intro: intro.join(' ').trim(),
    questions,
    translation: ans.matching.translation || '',
  }
}

function splitReadingPassages(lines) {
  const starts = []
  lines.forEach((line, index) => {
    if (/^\[TITLE\]\s*Passage/i.test(line)) starts.push(index)
  })
  return starts.map((start, index) => ({
    title: lines[start].replace(/^\[TITLE\]\s*/, '').trim(),
    lines: lines.slice(start + 1, index + 1 < starts.length ? starts[index + 1] : lines.length),
  }))
}

function splitMergedReadingLines(lines) {
  const output = []
  for (const line of lines) {
    const merged = line.match(/^(\s*[A-D][.)]\s*.*?)\s+(\d{2})[,.]\s+([A-Z].*)$/)
    if (merged && Number(merged[2]) >= 1 && Number(merged[2]) <= 55) {
      output.push(merged[1])
      output.push(`[S${merged[2]}] ${merged[3]}`)
    } else {
      output.push(line)
    }
  }
  return output
}

function parseReadingQuestionLines(lines) {
  const paragraphs = []
  const questions = []
  let current = null
  for (const line of splitMergedReadingLines(lines)) {
    if (/^\[P-\]/.test(line)) {
      const text = cleanLine(line)
      if (text && !/^Questions?\s+\d+/i.test(text)) paragraphs.push(text)
      continue
    }
    const start = line.match(/^\[S(\d+)\]\s*(.*)$/)
    if (start) {
      if (current) questions.push(current)
      current = { no: Number(start[1]), stem: start[2].trim(), options: [] }
      continue
    }
    if (!current) continue
    const option = line.match(/^\s*([A-D])[.)]\s*(.*)$/)
    if (option) {
      current.options.push({ id: option[1], text: option[2].trim() })
    } else if (current.options.length === 0) {
      const text = line.trim()
      if (text && !/^\[|^###|^####/.test(text)) current.stem += ` ${text}`
    } else if (line.trim() && !/^\[|^###|^####/.test(line.trim())) {
      current.options[current.options.length - 1].text += ` ${line.trim()}`
    }
  }
  if (current) questions.push(current)
  return { paragraphs, questions }
}

const EN_SENTENCE_SEGMENTER = new Intl.Segmenter('en', { granularity: 'sentence' })
const EN_ABBREVIATION = /(?:\b(?:Mr|Mrs|Ms|Dr|St|No|vs|etc|Prof|Jr|Sr|[A-Z])\.)$/
const ZH_SPLIT_MARKERS = ['；', '——', '，其中', '，远高于', '，而', '，并']

function splitEnglishSentences(text) {
  const parts = [...EN_SENTENCE_SEGMENTER.segment(text)]
    .map((part) => part.segment.trim())
    .filter(Boolean)
  const merged = []
  for (let index = 0; index < parts.length; index += 1) {
    let current = parts[index]
    while (
      index + 1 < parts.length &&
      (EN_ABBREVIATION.test(current) ||
        /^\d+\.$/.test(current) ||
        /^[a-z]/.test(parts[index + 1]))
    ) {
      current = `${current} ${parts[++index]}`
    }
    merged.push(current)
  }
  return merged
}

function splitChineseSentences(text) {
  const base = String(text || '')
    .split(/(?<=[。！？])/)
    .map((part) => part.trim())
    .filter(Boolean)
  const pieces = []
  for (const part of base) {
    pieces.push(
      ...part
        .split(/(?<=，”[^“”]{0,16}说，)(?=“)/)
        .map((piece) => piece.trim())
        .filter(Boolean),
    )
  }
  const merged = []
  for (const piece of pieces) {
    if (merged.length && /^[”’"）]+$/.test(piece)) {
      merged[merged.length - 1] += piece
    } else {
      merged.push(piece)
    }
  }
  return merged
}

function splitChineseToCount(sentences, target) {
  const list = [...sentences]
  while (list.length < target) {
    let bestIndex = -1
    let bestPosition = Infinity
    let bestMarker = ''
    for (let index = 0; index < list.length; index += 1) {
      for (const marker of ZH_SPLIT_MARKERS) {
        const position = list[index].indexOf(marker)
        if (position < 0 || position + marker.length >= list[index].length) continue
        const rank = ZH_SPLIT_MARKERS.indexOf(marker)
        const currentRank = bestMarker ? ZH_SPLIT_MARKERS.indexOf(bestMarker) : 99
        if (rank < currentRank || (rank === currentRank && position < bestPosition)) {
          bestIndex = index
          bestPosition = position
          bestMarker = marker
        }
      }
    }
    if (bestIndex < 0) break
    const segment = list[bestIndex]
    const position = segment.indexOf(bestMarker)
    const left = segment.slice(0, position + bestMarker.length).trim()
    const right = segment.slice(position + bestMarker.length).trim()
    if (!left || !right) break
    list.splice(bestIndex, 1, left, right)
  }
  return list
}

function cleanClozeText(text) {
  let cleaned = String(text || '').replace(/\s+/g, ' ').trim()
  const start = cleaned.indexOf('(1t if we wear')
  const end = cleaned.indexOf('favorites-thus', start)
  if (start >= 0 && end >= 0) {
    cleaned =
      cleaned.slice(0, start) +
      "if we wear the same clothes—even if they're our favorites—thus" +
      cleaned.slice(end + 'favorites-thus'.length)
  }
  return cleaned
}

function buildSentencePairs(en, zh) {
  const english = splitEnglishSentences(en)
  let chinese = splitChineseSentences(zh)
  if (chinese.length < english.length) {
    chinese = splitChineseToCount(chinese, english.length)
  }
  if (!english.length || english.length !== chinese.length) return []
  return english.map((sentence, index) => ({ en: sentence, zh: chinese[index] }))
}


function withSentencePairs(pair) {
  const sentences = buildSentencePairs(pair.en, pair.zh)
  return sentences.length ? { ...pair, sentences } : pair
}

function buildMatchingParagraphs(paragraphs, translation, intro) {
  const segments = String(translation || '')
    .split(/\n{2,}/)
    .map((segment) => segment.trim())
    .filter(Boolean)
  const labels = new Map()
  const unlabeled = []
  for (const segment of segments) {
    const match = segment.match(/^\s*(?:【\s*([A-Z])\s*】|([A-Z])\s*[：:]|([A-Z])\s+)([\s\S]*)$/)
    if (match) {
      const id = match[1] || match[2] || match[3]
      const text = (match[4] || '').trim()
      if (text) labels.set(id, text)
    } else {
      unlabeled.push(segment)
    }
  }
  const missing = paragraphs.filter((paragraph) => !labels.has(paragraph.id)).length
  let introZh = ''
  if (intro && labels.size && unlabeled.length > missing) {
    introZh = unlabeled.shift() || ''
  }
  const remaining = [...unlabeled]
  const pairs = paragraphs.map((paragraph) => {
    let zh = labels.get(paragraph.id) || ''
    if (!zh && remaining.length) zh = remaining.shift() || ''
    return withSentencePairs({ en: paragraph.text, zh })
  })
  return { pairs, introZh }
}

function alignParagraphs(enParagraphs, zhText, manualGroups) {
  let zhParagraphs = String(zhText || '')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
  let groups = manualGroups
    ? manualGroups.map((group) => [...group])
    : enParagraphs.map((_, index) => [index + 1])

  if (!manualGroups) {
    // Merge page-break continuations: a paragraph starting with a lowercase letter
    // usually continues the previous paragraph.
    const merged = []
    for (let index = 0; index < enParagraphs.length; index += 1) {
      if (merged.length && /^[a-z]/.test(enParagraphs[index])) {
        merged[merged.length - 1].push(index + 1)
      } else {
        merged.push([index + 1])
      }
    }
    groups = merged
  }

  while (groups.length > zhParagraphs.length && groups.length > 1) {
    // Deterministic fallback for the few OCR page-break mismatches.
    let bestIndex = 0
    let bestLength = Infinity
    for (let index = 0; index < groups.length - 1; index += 1) {
      const length = groups[index].reduce((sum, no) => sum + (enParagraphs[no - 1]?.length || 0), 0)
      if (length < bestLength) {
        bestLength = length
        bestIndex = index
      }
    }
    groups.splice(bestIndex, 2, [...groups[bestIndex], ...groups[bestIndex + 1]])
  }
  if (groups.length < zhParagraphs.length) {
    zhParagraphs = zhParagraphs.slice(0, groups.length)
  }
  return groups.map((group, index) => ({
    en: group.map((no) => enParagraphs[no - 1] || '').join('\n\n'),
    zh: zhParagraphs[index] || '',
  }))
}

function parseReading(section, ans, groupsKey) {
  if (!ans) return null
  const passages = splitReadingPassages(section.lines)
  if (passages.length < 2) return null
  const result = []
  passages.slice(0, 2).forEach((passage, index) => {
    const data = index === 0 ? ans.reading1 : ans.reading2
    if (!data) return
    const parsed = parseReadingQuestionLines(passage.lines)
    if (parsed.questions.length !== 5 || parsed.paragraphs.length < 1) return
    const questions = []
    for (const question of parsed.questions) {
      const answer = data.answers?.[String(question.no)]
      if (!answer) return
      questions.push({
        ...question,
        answer,
        explanation: data.explain?.[String(question.no)] || {},
        keyWords: [],
      })
    }
    const manual = MANUAL_PARAGRAPH_GROUPS[`${groupsKey}-${index + 1}`]
    result.push({
      title: passage.title,
      passage: parsed.paragraphs.join('\n\n'),
      paragraphs: alignParagraphs(parsed.paragraphs, data.translation || '', manual).map(withSentencePairs),
      translation: data.translation || '',
      questions,
    })
  })
  return result.length === 2 ? result : null
}

function parsePaper(fileName) {
  const idPart = fileName.replace('.txt', '')
  const dateMatch = idPart.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!dateMatch) return null
  const year = Number(dateMatch[1])
  const month = Number(dateMatch[2])
  const setNo = Number(dateMatch[3])
  if (idPart === '2022-06-03') return null
  const lines = linesOf(path.join(DUMP_DIR, fileName))
  const parts = findParts(lines)
  const writing = parseWriting(partContent(parts, /Writing/i))
  const listeningPart = partContent(parts, /Listening/i)
  const readingPart = partContent(parts, /Reading/i)
  const translation = parseTranslation(partContent(parts, /Translation/i))
  const clozeAnsPath = path.join(ANS_DIR, year === 2026 ? `2026-06-set-0${setNo}.json` : `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}.json`)
  const ans = fs.existsSync(clozeAnsPath) ? JSON.parse(fs.readFileSync(clozeAnsPath, 'utf8')) : null
  const answersListening = parseAnswerLine(lines, 'listening', 1, 25)
  const readingSections = splitSections(readingPart)
  const cloze = readingSections.find((section) => section.label === 'A')
  const matching = readingSections.find((section) => section.label === 'B')
  const careful = readingSections.find((section) => section.label === 'C')
  const parsedCloze = cloze ? parseCloze(cloze, ans) : null
  const parsedMatching = matching ? parseMatching(matching, ans) : null
  const parsedReading = careful ? parseReading(careful, ans, `${year}-${month}-${setNo}`) : null
  const listening = parseListening(listeningPart, answersListening)
  const audioFile = audioByKey.get(`${year}-${month}-${setNo}`) || ''
  const writingExtra = writingByKey.get(`${year}-${month}-${setNo}`)
  const translationExtra = translationByKey.get(`${year}-${month}-${setNo}`)

  const paperId = `cet6-${year}-${String(month).padStart(2, '0')}-set-0${setNo}`
  const sections = []
  if (writing) {
    sections.push({
      id: `${paperId}-writing`,
      type: 'writing',
      orderNo: 1,
      title: '写作',
      passageTitle: 'Writing',
      passage: writing.prompt,
      translation: '',
      paragraphs: [],
      instructions: '按题目要求写一篇短文，完成后提交。',
      audioFile: '',
      durationMin: 30,
      meta: {
        title: writingExtra?.title || '',
        opening: writingExtra?.opening || '',
        materials: writing.materials || [],
      },
      questions: [],
    })
  }
  if (listening && audioFile) {
    sections.push({
      id: `${paperId}-listening`,
      type: 'listening',
      orderNo: 2,
      title: '听力理解',
      passageTitle: 'Listening',
      passage: '',
      translation: '',
      paragraphs: [],
      instructions: listening.instructions,
      audioFile,
      durationMin: 30,
      meta: { groups: listening.groups },
      questions: listening.questions.map((question) => ({
        no: question.no,
        stem: question.stem,
        options: question.options,
        answer: question.answer,
        explanation: {},
        keyWords: [],
        groupLabel: question.groupLabel,
      })),
    })
  }
  if (parsedCloze) {
    const clozeKey = `${year}-${month}-${setNo}`
    const clozeTranslation =
      MANUAL_CLOZE_TRANSLATIONS[clozeKey]?.join('\n\n') || parsedCloze.translation
    const clozeParagraphs = alignParagraphs(
      parsedCloze.passageLines,
      clozeTranslation,
      MANUAL_CLOZE_GROUPS[clozeKey],
    ).map((pair) => {
      const en = cleanClozeText(pair.en)
      const sentences = buildSentencePairs(en, pair.zh)
      return sentences.length ? { ...pair, en, sentences } : { ...pair, en }
    })
    sections.push({
      id: `${paperId}-cloze`,
      type: 'cloze',
      orderNo: 3,
      title: '选词填空',
      passageTitle: 'Section A',
      passage: parsedCloze.passage,
      translation: parsedCloze.translation,
      paragraphs: clozeParagraphs,
      instructions: '从词库中为每个空选择最合适的单词。',
      audioFile: '',
      durationMin: 10,
      meta: { bank: parsedCloze.bank },
      questions: parsedCloze.questions,
    })
  }
  if (parsedMatching) {
    const matchingParagraphs = buildMatchingParagraphs(
      parsedMatching.paragraphs,
      parsedMatching.translation,
      parsedMatching.intro,
    )
    sections.push({
      id: `${paperId}-matching`,
      type: 'matching',
      orderNo: 4,
      title: '长篇阅读',
      passageTitle: 'Section B',
      passage: parsedMatching.intro,
      translation: parsedMatching.translation,
      paragraphs: matchingParagraphs.pairs,
      instructions: '为每句陈述选出对应的段落字母。',
      audioFile: '',
      durationMin: 15,
      meta: {
        paragraphs: parsedMatching.paragraphs,
        intro: parsedMatching.intro,
        introZh: matchingParagraphs.introZh,
      },
      questions: parsedMatching.questions,
    })
  }
  if (parsedReading) {
    parsedReading.forEach((passage, index) => {
      sections.push({
        id: `${paperId}-reading${index + 1}`,
        type: 'reading',
        orderNo: 5 + index,
        title: `仔细阅读 · ${passage.title}`,
        passageTitle: passage.title,
        passage: passage.passage,
        translation: passage.translation,
        paragraphs: passage.paragraphs,
        instructions: `阅读文章，回答第 ${passage.questions[0].no}–${passage.questions[passage.questions.length - 1].no} 题。${passage.missing ? ' 原文有一题选项缺失，已跳过。' : ''}`,
        audioFile: '',
        durationMin: index === 0 ? 8 : 7,
        meta: {},
        questions: passage.questions,
      })
    })
  }
  if (translation) {
    sections.push({
      id: `${paperId}-translation`,
      type: 'translation',
      orderNo: 7,
      title: '翻译',
      passageTitle: 'Translation',
      passage: translation.original,
      translation: '',
      paragraphs: [],
      instructions: '把下面的中文段落翻译成英文，完成后提交。',
      audioFile: '',
      durationMin: 30,
      meta: {
        reference: translationExtra?.reference || '',
        keyPoints: translationExtra?.keypoints || [],
      },
      questions: [],
    })
  }
  if (!sections.length) return null

  return {
    id: paperId,
    title: `${year}年${month}月 六级真题 · 第${setNo}套`,
    level: 'cet6',
    year,
    month,
    setNo,
    sourceNote: `${year}年${month}月大学英语六级真题（第${setNo}套）· 本地资料，仅作个人练习`,
    durationMin: 130,
    sections,
  }
}

const files = fs.readdirSync(DUMP_DIR).filter((file) => file.endsWith('.txt')).sort().reverse()
const papers = []
for (const file of files) {
  try {
    const paper = parsePaper(file)
    if (paper) papers.push(paper)
  } catch (error) {
    console.warn(`skip ${file}: ${error.message}`)
  }
}
papers.sort((a, b) => b.year - a.year || b.month - a.month || a.setNo - b.setNo)
const paper1202 = papers.find((paper) => paper.id === 'cet6-2021-12-set-02')
const paper1203 = papers.find((paper) => paper.id === 'cet6-2021-12-set-03')
if (paper1202 && paper1203 && !paper1203.sections.some((section) => section.type === 'cloze')) {
  const source = paper1202.sections.find((section) => section.type === 'cloze')
  if (source) {
    const clone = JSON.parse(JSON.stringify(source))
    clone.id = `${paper1203.id}-cloze`
    clone.orderNo = 3
    clone.instructions = '本套选词填空与第二套相同，直接使用第二套原题。'
    paper1203.sections.push(clone)
    paper1203.sections.sort((a, b) => a.orderNo - b.orderNo)
  }
}
papers.forEach((paper, index) => {
  paper.orderNo = index + 1
})

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, JSON.stringify(papers, null, 2) + '\n', 'utf8')
const stats = {
  papers: papers.length,
  sections: papers.reduce((sum, paper) => sum + paper.sections.length, 0),
  questions: papers.reduce(
    (sum, paper) => sum + paper.sections.reduce((n, section) => n + section.questions.length, 0),
    0,
  ),
  listening: papers.filter((paper) => paper.sections.some((section) => section.type === 'listening')).length,
  reading: papers.filter((paper) => paper.sections.some((section) => ['cloze', 'matching', 'reading'].includes(section.type))).length,
  cloze: papers.filter((paper) => paper.sections.some((section) => section.type === 'cloze')).length,
  matching: papers.filter((paper) => paper.sections.some((section) => section.type === 'matching')).length,
  writing: papers.filter((paper) => paper.sections.some((section) => section.type === 'writing')).length,
  translation: papers.filter((paper) => paper.sections.some((section) => section.type === 'translation')).length,
  bytes: fs.statSync(OUT).size,
}
console.log(stats)
for (const paper of papers) {
  console.log(
    paper.id,
    paper.sections.map((section) => `${section.type}(${section.questions.length})`).join('+'),
  )
}
