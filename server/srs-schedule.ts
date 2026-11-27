/**
 * 记忆排程的纯计算部分。抽出来是为了能单测：箱位与间隔一旦算错，
 * 表现是「单词永远在复习 / 永远不再出现」，肉眼很难发现。
 * 落库（word_reviews / word_logs）仍在 server/srs.ts。
 */
import type { WordResult } from '../shared/types'

const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE

/** 箱位 0–5 对应的复习间隔：10 分钟 → 1 天 → 2 天 → 4 天 → 7 天 → 15 天。 */
export const INTERVALS = [10 * MINUTE, DAY, 2 * DAY, 4 * DAY, 7 * DAY, 15 * DAY] as const

export const MAX_BOX = INTERVALS.length - 1

/** 越界箱位一律夹到 0–MAX_BOX，避免脏数据让间隔变成 undefined 变成 NaN 时间。 */
export function intervalForBox(box: number): number {
  const safe = Number.isFinite(box) ? Math.round(box) : 0
  return INTERVALS[Math.max(0, Math.min(MAX_BOX, safe))]
}

/** 认识→升一箱（封顶 5）；模糊→原地不动；不认识→回到 0 箱重新开始。 */
export function nextBox(currentBox: number, result: WordResult): number {
  const base = Number.isFinite(currentBox) ? Math.max(0, Math.min(MAX_BOX, Math.round(currentBox))) : 0
  if (result === 'known') return Math.min(MAX_BOX, base + 1)
  if (result === 'fuzzy') return base
  return 0
}
