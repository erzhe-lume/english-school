/**
 * 写译的「陪练」：把参考译文按句对齐，把学生作文按结构体检。
 *
 * 这一层只做纯规则，不联网、不调模型：
 * - 译文对齐用 Gale-Church 那套思路的简化版（1:1 / 1:2 / 2:1 允许合并），
 *   因为中英句数天然对不齐（中文多短句、英文多从句），硬按句号切必然错位。
 * - 作文体检只看「结构上能自动发现的问题」：字数、句长、重复用词、衔接词、标点，
 *   不评价观点，也不假装打分。
 */

const ZH_BREAK = /(?<=[。！？；!?;])/
const EN_BREAK = /(?<=[.!?])\s+/

function splitZh(text: string): string[] {
  return text
    .replace(/\s*\n+\s*/g, '')
    .split(ZH_BREAK)
    .map((part) => part.trim())
    .filter((part) => part.length >= 4)
}

function splitEn(text: string): string[] {
  return text
    .replace(/\s*\n+\s*/g, ' ')
    .trim()
    .split(EN_BREAK)
    .map((part) => part.trim())
    .filter((part) => part.length >= 8)
}

export interface TranslationPair {
  zh: string
  en: string
}

/**
 * 兜底对齐：按「中文累计字长占比」切英文句子。
 *
 * 只保证两件事——中文句子按顺序全部出现、英文句子既不重复也不遗漏；
 * 具体哪句配哪句是估算，界面上本来就标着「逐句对照，仅供参考」。
 */
function proportionPairs(zh: string[], en: string[]): TranslationPair[] {
  const totalZh = zh.reduce((sum, line) => sum + line.length, 0) || 1
  const pairs: TranslationPair[] = []
  let zhDone = 0
  let enCursor = 0
  for (let index = 0; index < zh.length; index += 1) {
    zhDone += zh[index].length
    const remainingZh = zh.length - index - 1
    const remainingEn = en.length - enCursor
    // 后面每个中文句子至少留一句英文，避免前面把英文吃光。
    const quota = Math.round((en.length * zhDone) / totalZh)
    const take =
      index === zh.length - 1 ? remainingEn : Math.min(Math.max(1, quota), Math.max(1, remainingEn - remainingZh))
    const slice = en.slice(enCursor, enCursor + take)
    enCursor += slice.length
    pairs.push({ zh: zh[index], en: slice.join(' ') })
  }
  if (enCursor < en.length) {
    // 最后一步切得保守时可能剩几尾句，并到最后一段，不丢内容。
    const last = pairs[pairs.length - 1]
    last.en = `${last.en} ${en.slice(enCursor).join(' ')}`.trim()
  }
  return pairs
}

/**
 * 把中文原文与英文参考译文按句配对。
 * 句数相等直接一一对应；不相等时用长度比例做单调对齐，允许 1:2 / 2:1 合并，
 * 句数差超过两倍时 1:2 / 2:1 走不到终点，改按字长比例硬分块，绝不丢内容。
 */
export function pairTranslation(source: string, reference: string): TranslationPair[] {
  const zh = splitZh(source)
  const en = splitEn(reference)
  if (!zh.length || !en.length) return []
  if (zh.length === en.length) return zh.map((line, index) => ({ zh: line, en: en[index] }))

  const totalZh = zh.join('').length
  const totalEn = en.join('').length
  const ratio = totalEn / Math.max(1, totalZh)
  const n = zh.length
  const m = en.length
  const cost = (i: number, j: number, k: number, r: number) => {
    const zhLen = zh.slice(i, i + k).join('').length
    const enLen = en.slice(j, j + r).join(' ').length
    return Math.abs(enLen - zhLen * ratio)
  }
  const INF = Number.POSITIVE_INFINITY
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(INF))
  const step: Array<Array<[number, number]>> = Array.from({ length: n + 1 }, () =>
    new Array<[number, number]>(m + 1).fill([0, 0]),
  )
  best[0][0] = 0
  for (let i = 0; i <= n; i += 1) {
    for (let j = 0; j <= m; j += 1) {
      if (best[i][j] === INF) continue
      const moves: Array<[number, number]> = [
        [1, 1],
        [1, 2],
        [2, 1],
      ]
      for (const [k, r] of moves) {
        const ni = i + k
        const nj = j + r
        if (ni > n || nj > m) continue
        const next = best[i][j] + cost(i, j, k, r)
        if (next < best[ni][nj]) {
          best[ni][nj] = next
          step[ni][nj] = [k, r]
        }
      }
    }
  }
  if (best[n][m] === INF) return proportionPairs(zh, en)

  const pairs: TranslationPair[] = []
  let i = n
  let j = m
  while (i > 0 || j > 0) {
    const [k, r] = step[i][j]
    if (!k && !r) break
    pairs.push({
      zh: zh.slice(i - k, i).join(''),
      en: en.slice(j - r, j).join(' '),
    })
    i -= k
    j -= r
  }
  return pairs.reverse()
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'of', 'to', 'in', 'on', 'at', 'for', 'with',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'do', 'does', 'did', 'have', 'has',
  'had', 'it', 'its', 'this', 'that', 'these', 'those', 'we', 'you', 'they', 'he', 'she', 'i',
  'my', 'our', 'your', 'their', 'his', 'her', 'not', 'no', 'as', 'by', 'from', 'so', 'than',
  'more', 'most', 'can', 'could', 'would', 'should', 'will', 'may', 'might', 'must', 'there',
  'their', 'them', 'also', 'very', 'such', 'into', 'about', 'which', 'who', 'what', 'when',
])

const CONTRAST = ['however', 'although', 'though', 'while', 'whereas', 'yet', 'but', 'despite', 'nevertheless']
const CAUSE = ['because', 'since', 'therefore', 'thus', 'consequently', 'as a result', 'due to']
const ADD = ['moreover', 'furthermore', 'besides', 'in addition', 'additionally', 'what is more']

export interface WritingFlag {
  level: 'info' | 'warn'
  text: string
}

export interface WritingCheck {
  words: number
  sentences: number
  paragraphs: number
  avgSentence: number
  longSentences: number
  repeated: Array<{ word: string; count: number }>
  connectives: string[]
  flags: WritingFlag[]
}

/** 作文结构体检：只报「自动能确认」的问题。 */
export function checkWriting(text: string): WritingCheck {
  const clean = text.replace(/\r/g, '').trim()
  const wordList = clean.match(/[A-Za-z][A-Za-z'’-]*/g) || []
  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
  const paragraphs = clean.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)
  const lengths = sentences.map((sentence) => (sentence.match(/[A-Za-z][A-Za-z'’-]*/g) || []).length)
  const words = wordList.length
  const longSentences = lengths.filter((len) => len > 34).length

  const counts = new Map<string, number>()
  for (const raw of wordList) {
    const word = raw.toLowerCase().replace(/[’']s$/, '')
    if (word.length < 4 || STOPWORDS.has(word)) continue
    counts.set(word, (counts.get(word) || 0) + 1)
  }
  const repeated = [...counts.entries()]
    .filter(([, count]) => count >= 4)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([word, count]) => ({ word, count }))

  const lower = clean.toLowerCase()
  const hit = (list: string[]) => list.filter((word) => new RegExp(`\\b${word}\\b`).test(lower))
  const connectives = [...hit(CONTRAST).map((w) => `转折 ${w}`), ...hit(CAUSE).map((w) => `因果 ${w}`), ...hit(ADD).map((w) => `递进 ${w}`)]

  const flags: WritingFlag[] = []
  if (words < 120) flags.push({ level: 'warn', text: `只有 ${words} 词，六级作文一般要 150 词以上` })
  if (!paragraphs.length) flags.push({ level: 'warn', text: '还没开始写' })
  else if (paragraphs.length < 3) flags.push({ level: 'info', text: `分了 ${paragraphs.length} 段，常见结构是「引入—论述—结论」三段` })
  if (longSentences > 0) flags.push({ level: 'info', text: `${longSentences} 句超过 34 词，读起来容易断气，可以拆句` })
  if (repeated.length) {
    flags.push({
      level: 'info',
      text: `重复用词：${repeated.map((item) => `${item.word}×${item.count}`).join('、')}，换同义说法更像高级表达`,
    })
  }
  if (hit(CONTRAST).length === 0) flags.push({ level: 'info', text: '没有转折/让步衔接（however / although / while）' })
  const lastSentence = sentences.at(-1) || ''
  if (clean && !/[.!?]$/.test(lastSentence)) flags.push({ level: 'warn', text: '最后一句没有句末标点' })

  return {
    words,
    sentences: sentences.length,
    paragraphs: paragraphs.length,
    avgSentence: sentences.length ? Math.round((words / sentences.length) * 10) / 10 : 0,
    longSentences,
    repeated,
    connectives,
    flags,
  }
}
