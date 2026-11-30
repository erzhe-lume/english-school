import type { ParagraphPair } from '../../shared/types'

/**
 * 一段正文的中文对照到底有没有，要分三态说清楚：
 * - locked：还没提交，先说「提交后才能看」；
 * - ready：过半的段落（或句子）都有中文，可以给按钮；
 * - partial：有一点中文（比如只到句级的 1–3 句），够不上整篇，但给了就该让学生看到；
 * - missing：一句中文都没有，按钮不亮，并老实说明。
 *
 * 以前三节各写一套判定：仔细阅读要求过半、长篇只看 `introZh` 就敢亮灯、
 * 选词干脆一个字都不说，于是同一张卷子在三个页面得到三种说法。
 */
export type TranslationState = 'locked' | 'ready' | 'partial' | 'missing'

export interface TranslationCoverage {
  state: TranslationState
  /** 有中文的段落数 / 句子数（取决于调用方给的粒度）。 */
  translated: number
  /** 参与计算的总数。 */
  total: number
  /** 是否至少有一处中文（决定提示语能不能提「划选看中文」）。 */
  hasAny: boolean
  /** 三态里 ready 只需要「过半 + 至少 3 处」。 */
  threshold: number
}

export function translationCoverage(
  paragraphs: ParagraphPair[],
  submitted: boolean,
  unit: 'paragraph' | 'sentence' = 'paragraph',
): TranslationCoverage {
  let translated = 0
  let total = 0
  if (unit === 'paragraph') {
    total = paragraphs.length
    // 段级中文没有、但这一段里至少有一句带中文时也算「有」：
    // 题库里 158 个阅读小节的译文只到句子粒度（来自逐题解析的句译）。
    translated = paragraphs.filter(
      (paragraph) =>
        (paragraph.zh || '').trim().length > 0 ||
        (paragraph.sentences || []).some((sentence) => (sentence.zh || '').trim().length > 0),
    ).length
  } else {
    for (const paragraph of paragraphs) {
      const sentences = paragraph.sentences || []
      if (!sentences.length) continue
      total += sentences.length
      translated += sentences.filter((sentence) => (sentence.zh || '').trim().length > 0).length
    }
  }
  const threshold = Math.max(3, Math.ceil(total * 0.5))
  // 三态要写全：一处中文都没有才是 missing；有中文但够不上「过半」的，
  // 是 partial —— 题库里 158 个阅读节只有 1–3 句的句译，按 missing 处理
  // 会把本来能看的中文说成「没有提供」，这正是学生反馈「翻译都没了」的地方。
  let state: TranslationState = 'locked'
  if (submitted) {
    if (translated === 0) state = 'missing'
    else if (translated >= threshold) state = 'ready'
    else state = 'partial'
  }
  return { state, translated, total, hasAny: translated > 0, threshold }
}

/** 阅读类三节共用的空状态文案：缺译文时不要承诺做不到的事。 */
export function translationHint(coverage: TranslationCoverage, noun = '段落译文'): string {
  if (coverage.state === 'locked') return `提交本节后才能看${noun === '中文对照' ? '句译' : '段译'}`
  if (coverage.state === 'ready') return `精读 · ${noun === '中文对照' ? '句译' : '段译'}`
  if (coverage.state === 'partial') {
    return `这套卷子只有 ${coverage.translated} 处${noun}，点开就是这些`
  }
  return `这套卷子没有提供${noun}`
}
