/**
 * 四六级 710 分制估分。
 *
 * 官方分项满分：听力 248.5（35%）/ 阅读 248.5（35%）/ 写作 106.5 + 翻译 106.5（合 213，30%），
 * 三项相加正好 710。早先这里写的是 106.25 × 2 = 212.5，导致 SCORE_MAX 只有 709.5，
 * 界面又用 Math.round 显示成 710，两头对不上，2026-12-01 一并改正。
 *
 * 我们没有官方的「原始分 → 报道分」常模，所以按「本项正确率 × 本项满分」线性折算，
 * 写作与翻译用自评档位（1–5）折成比例。误差主要来自写译，界面上按 ±20 分标注。
 *
 * 纯函数，便于单测；不碰数据库。
 */

export const PART_MAX = { listening: 248.5, reading: 248.5, writing: 213 } as const
export const SCORE_MAX = PART_MAX.listening + PART_MAX.reading + PART_MAX.writing
export const PASS_LINE = 425

/** 自评 1–5 档对应的得分比例（够档 3 分 ≈ 65%）。 */
const SELF_RATIO = [0, 0.35, 0.5, 0.65, 0.8, 0.9] as const
/** 没有自评时的兜底比例：假设「基本写满、没有大错」。 */
const FALLBACK_RATIO = 0.62

export interface ScorePart {
  correct: number
  total: number
}

export interface ScoreInput {
  listening: ScorePart
  reading: ScorePart
  /** 写作与翻译的自评档位（1–5），缺省表示没评。 */
  selfScores: number[]
}

export interface ScoreEstimate {
  /** 各项报道分（一位小数） */
  listening: number
  reading: number
  writing: number
  total: number
  max: number
  passLine: number
  margin: number
  passed: boolean
  /** 写译是不是用了兜底比例（没有自评） */
  writingFallback: boolean
  /** 有作答的部分有没有数据（全空时界面上不展示估分） */
  hasData: boolean
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const round1 = (value: number) => Math.round(value * 10) / 10

const partScore = (part: ScorePart, max: number): number => {
  if (!part.total || part.total <= 0) return 0
  const correct = clamp(part.correct, 0, part.total)
  return (correct / part.total) * max
}

export function estimateScore(input: ScoreInput): ScoreEstimate {
  const listening = partScore(input.listening, PART_MAX.listening)
  const reading = partScore(input.reading, PART_MAX.reading)

  const scored = input.selfScores.map((value) => clamp(Math.round(value), 0, 5)).filter((value) => value > 0)
  const writingFallback = scored.length === 0
  const ratio = writingFallback
    ? FALLBACK_RATIO
    : scored.reduce((sum, value) => sum + SELF_RATIO[value], 0) / scored.length
  const writing = ratio * PART_MAX.writing

  const total = round1(listening + reading + writing)
  const hasData = Boolean(input.listening.total || input.reading.total || scored.length)

  return {
    listening: round1(listening),
    reading: round1(reading),
    writing: round1(writing),
    total,
    max: SCORE_MAX,
    passLine: PASS_LINE,
    margin: round1(total - PASS_LINE),
    passed: total >= PASS_LINE,
    writingFallback,
    hasData,
  }
}
