/**
 * 英文断句（纯函数，不碰数据、不碰文件）。
 *
 * 为什么单独成文件：这套切分以前有两份拷贝 —— `scripts/structure-passages.mjs`
 * 用裸正则 `/[^.!?]+[.!?]+["')\]]?|[^.!?]+$/g`（2026-12 已换成这个模块），
 * `src/lib/listening-units.ts` 用 `(?<=[.!?])\s+` 前瞻（听力原文，另有一套空白折叠规则，
 * 暂时各管各的）。前者的毛病是**只认标点不认词**：
 *
 *   `…and U. S.` | `policies that…`      国名缩写被空格劈开
 *   `$9.` | `5 million`                  小数被当成句号
 *   `…like Udemy and Lynda.` | `com …`   域名被切开
 *   `Martin Luther King Jr.` | `said, “I…` 头衔缩写
 *   `His.` | `students are developing…`  OCR 把句号塞进短片段
 *
 * 那 13,876 句精读正文就是这么切出来的（512 节 / 3,989 段，239 处可疑边界）。
 * 现在统一到这里来切，两个调用方（脚本与运行时）共用一套判断。
 *
 * 两条设计原则：
 *   1. **宁可合并，不可切错**。切错会拆断句子、把 `zh` 配错位置；合并只是句子长一点。
 *   2. **偏移必须可信**。`splitSentenceSpans` 返回的 start/end 是对传入原文的下标，
 *      `text.slice(start, end) === span.text` 恒成立 —— 精读靠 `indexOf` 定位句子，
 *      偏移漂了就点不中词。
 */

export interface SentenceSpan {
  /** 句首在原文里的下标（已跳过前导空白） */
  start: number
  /** 句尾在原文里的下标（不含尾随空白） */
  end: number
  /** 原文切片，等价于 `text.slice(start, end)` */
  text: string
}

/** 句末点号后面跟着的收尾符号，跟着本句走（`"Go."` 的引号不算下一句）。 */
const CLOSERS = `"'\u201d\u2019)]}\u300d\u300f`

/** 句末点号本身。连写（`...`、`?!`）在扫描时并成一处。 */
const TERMINATORS = '.!?'

/** 下一句的开头：大写字母、数字，或开引号/开括号。 */
const STARTERS = /[A-Z0-9"'“‘([]/

/**
 * 头衔与人名前缀：后面**永远**跟着名字（大写），所以一律不切。
 * 与下一节那张表分开，是因为它们的下一句也常以大写开头，不能靠大小写分辨。
 */
const HONORIFICS = new Set([
  'mr', 'mrs', 'ms', 'messrs', 'dr', 'prof', 'rev', 'hon', 'gen', 'col', 'sgt', 'capt', 'lt',
  'jr', 'sr', 'st', 'mt',
])

/**
 * 普通缩写：后面跟小写或数字时是本句续写（`Fig. 3`、`p. 12`、`Jan. 5`），
 * 跟大写时多半真的换句了（`…, etc. Nothing else.`）。
 *
 * 只收「在 CET 正文里真的会出现」的那些；像 `e.g.` `i.e.` 靠「点前是单字母」的规则就挡住了。
 */
const ABBREVIATIONS = new Set([
  // 拉丁与常见缩写
  'vs', 'etc', 'al', 'approx', 'cf', 'ca', 'viz',
  // 编号与引用
  'fig', 'figs', 'no', 'nos', 'vol', 'vols', 'ch', 'chs', 'sec', 'secs', 'pp', 'p',
  // 机构与地名
  'inc', 'ltd', 'co', 'corp', 'univ', 'dept', 'depts', 'ave', 'blvd', 'rd', 'sq',
  // 月份与星期
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'mon', 'tue', 'tues', 'wed', 'thu', 'thur', 'thurs', 'fri', 'sat', 'sun',
  // 计量
  'min', 'max', 'hr', 'hrs', 'kg', 'km', 'cm', 'ft', 'oz', 'lb', 'lbs',
])

/** 点号前面那串连续的字母数字（不含点号本身）。`Jr.` 取 `Jr`，`1970s.` 取 `1970s`。 */
function wordBefore(text: string, at: number): { word: string; start: number } {
  let start = at
  while (start > 0 && /[A-Za-z0-9]/.test(text[start - 1])) start -= 1
  return { word: text.slice(start, at), start }
}

/**
 * 点号前面是不是一个「缩写式的点串」，以及它的成色。
 *
 * `a.m` → 2 段小写，`U.S` → 2 段全大写，`M.R` → 2 段全大写；`M` / `E` / `S` 这种孤立首字母 → 1 段。
 * 区别在于能不能收句：`at 9 a.m. He was early.` 该切；
 * `M.R. Ricci`、`the U.S. Army` 里的点不该切 —— 全大写的人名/国名前缀一律合着。
 */
function initialismBefore(text: string, at: number): { segments: number; upper: boolean } {
  const window = text.slice(Math.max(0, at - 16), at)
  const matched = /(?:[A-Za-z]\.)*[A-Za-z]$/.exec(window)
  if (!matched) return { segments: 1, upper: false }
  const token = matched[0]
  return { segments: token.split('.').length, upper: /^[A-Z.]+$/.test(token) }
}

/**
 * 这个点号是不是句末。
 *
 * @param at   点号在原文里的下标
 * @param next 点号之后第一个非空白字符的下标
 */
function dotEndsSentence(text: string, at: number, next: number): boolean {
  const before = text[at - 1] ?? ''
  const right = text[at + 1] ?? ''
  const following = text[next] ?? ''

  // 3.5 这种小数点；`$9.` + `5 million` 这种被空格劈开的小数 / 千分位
  if (/\d/.test(before) && (/\d/.test(right) || /\d/.test(following))) return false
  // `Lynda.com`、`U.S.A`：点两边紧贴字母，是词内点
  if (/[A-Za-z]/.test(before) && /[A-Za-z]/.test(right)) return false

  const { word, start } = wordBefore(text, at)
  // 孤立单字母：`U. S.`、`M. R. Ricci`、`E. coli` 一律当缩写；但 `a.m.` `U.S.` 这种
  // 带点的缩写可以是句尾（`at 9 a.m. He was early.`），交给后面的 STARTERS 判
  const alone = word.length === 1 && /[A-Za-z]/.test(word) && (start === 0 || !/[A-Za-z0-9]/.test(text[start - 1]))
  if (alone) {
    const info = initialismBefore(text, at)
    return info.segments > 1 && !info.upper
  }

  const lower = word.toLowerCase()
  if (HONORIFICS.has(lower)) return false
  // 普通缩写：下一句是大写就当收句（`…, etc. Nothing else.`），否则是本句续写（`Fig. 3`）
  if (ABBREVIATIONS.has(lower)) return /[A-Z]/.test(following)
  return true
}

/**
 * 点号后面**没有空白**、但下一个字符是大写时的判断（原文漏空格的那一类）。
 *
 * 走到这里说明点号前后都是字母数字，`Lynda.com` 那种域名已经被大小写挡在外面，
 * 于是只剩三种可能：小数（`3.5`）、缩写（`Mr.Smith` / `U.S.Army`）、漏空格的真句末。
 */
function dotEndsSentenceTight(text: string, at: number): boolean {
  const before = text[at - 1] ?? ''
  const right = text[at + 1] ?? ''
  if (/\d/.test(before) && /\d/.test(right)) return false

  const { word, start } = wordBefore(text, at)
  const alone = word.length === 1 && /[A-Za-z]/.test(word) && (start === 0 || !/[A-Za-z0-9]/.test(text[start - 1]))
  if (alone) {
    const info = initialismBefore(text, at)
    return info.segments > 1 && !info.upper
  }

  const lower = word.toLowerCase()
  if (HONORIFICS.has(lower)) return false
  if (ABBREVIATIONS.has(lower)) return false
  return true
}

/**
 * 点号之后是不是真的换了一句。
 *
 * @param at  句末标点本身的下标
 * @param end 句末标点（含连写与收尾引号）之后的下标
 */
function isBoundary(text: string, at: number, end: number, hadCloser: boolean): boolean {
  if (end >= text.length) return true

  if (!/\s/.test(text[end])) {
    // 句末标点后面直接贴字母：`3.5`、`U.S.A`、`Lynda.com` 都是词内点，不切；
    // 但原文漏空格时（`17%.At`）、以及先收了引号再贴大写（`solutions.”In`）得切，
    // 靠「点前不是字母数字」和「收过引号」分辨
    if (!STARTERS.test(text[end])) return false
    const before = text[at - 1] ?? ''
    if (hadCloser || !/[A-Za-z0-9]/.test(before)) return true
    // 贴着一个词收尾、后面又直接跟大写：`progress.There's` 这种原文漏空格要切开，
    // 但域名（`Lynda.com`，小写追随，上面 STARTERS 已经挡掉）、小数与缩写（`Mr.Smith`、
    // `U.S.Army`）仍按词内点处理
    return text[at] === '.' ? dotEndsSentenceTight(text, at) : true
  }

  let next = end
  while (next < text.length && /\s/.test(text[next])) next += 1
  if (next >= text.length) return true

  if (text[at] === '.' && !dotEndsSentence(text, at, next)) return false
  // 下一句必须由大写、数字或开引号开始；小写一律当同句续写（`…" asks Arnout`）
  return STARTERS.test(text[next])
}

/**
 * 把一段英文切成句子，返回**带偏移**的切片。
 *
 * 返回区间只覆盖非空白的正文：句子之间的空白与换行既不属于前一句也不属于后一句，
 * 所以把所有 `[start, end)` 按顺序拼回去，恰是原文去掉段间空白的样子。
 *
 * @example
 * splitSentenceSpans('He met Dr. Smith. Then he left.')
 * // → [{start:0,end:18,text:'He met Dr. Smith.'}, {start:19,end:34,text:'Then he left.'}]
 */
export function splitSentenceSpans(text: string): SentenceSpan[] {
  const spans: SentenceSpan[] = []
  let start = 0

  const cut = (end: number): void => {
    const slice = text.slice(start, end)
    const head = slice.length - slice.trimStart().length
    const tail = slice.trimEnd().length
    if (tail > head) spans.push({ start: start + head, end: start + tail, text: text.slice(start + head, start + tail) })
    start = end
  }

  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (!TERMINATORS.includes(char)) {
      index += 1
      continue
    }

    let end = index + 1
    while (end < text.length && TERMINATORS.includes(text[end])) end += 1
    const afterTerminators = end
    while (end < text.length && CLOSERS.includes(text[end])) end += 1

    if (isBoundary(text, index, end, end > afterTerminators)) cut(end)
    index = end
  }
  cut(text.length)
  return spans
}

/** 只要句子文本时的简写。 */
export function splitEnglishSentences(text: string): string[] {
  return splitSentenceSpans(text).map((span) => span.text)
}
