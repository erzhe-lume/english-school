/**
 * 客观题评分与四象限统计。原先这段逻辑内联在 server/routes/papers.ts 里，
 * 一是没法单测（评分错了只有人工点完一套题才会发现），二是「交卷」和
 * 「逐题保存」两处各写一遍判断，容易只改一处。
 */
import type { Quadrants } from '../shared/types'

/** 选项标识：A–R。单选只用到 A–D，matching 小节段落多，答案会到 Q/R —— 限到 P 会把这类题判成未答。 */
export function normalizeOption(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().toUpperCase()
  return /^[A-R]$/.test(trimmed) ? trimmed : null
}

/** 答案比对：两边都先归一化，避免 'a'/'A' 与前后空格造成的误判。 */
export function isSelectionCorrect(selected: string | null | undefined, answer: string | null | undefined): boolean {
  const left = normalizeOption(selected)
  const right = normalizeOption(answer)
  return Boolean(left) && left === right
}

export interface QuadrantInput {
  selected: string | null
  uncertain: string | null
  isCorrect: boolean | null
}

export interface QuadrantTally {
  quadrants: Quadrants
  correct: number
  total: number
}

/**
 * 四象限：答对且没标不确定＝自信正确；答对但标了不确定＝蒙对；
 * 答错分「自信错」与「不确定地错」；没选＝未作答。
 * 不确定标记只有一个值，跟当前选中项相同即视为「标了」。
 */
export function tallyQuadrants(items: ReadonlyArray<QuadrantInput>): QuadrantTally {
  const quadrants: Quadrants = {
    confidentCorrect: 0,
    uncertainCorrect: 0,
    confidentWrong: 0,
    uncertainWrong: 0,
    unanswered: 0,
  }
  let correct = 0
  let total = 0
  for (const item of items) {
    total += 1
    if (!item.selected) {
      quadrants.unanswered += 1
      continue
    }
    const marked = item.uncertain === item.selected
    if (item.isCorrect) {
      correct += 1
      if (marked) quadrants.uncertainCorrect += 1
      else quadrants.confidentCorrect += 1
    } else if (marked) {
      quadrants.uncertainWrong += 1
    } else {
      quadrants.confidentWrong += 1
    }
  }
  return { quadrants, correct, total }
}
