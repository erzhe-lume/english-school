import { db } from './db'

/**
 * 复习日配额。
 *
 * 为什么要有：排程按 due_at 自然堆积，一周不看就会攒出几百个到期词。
 * 如果一次全推给学生，实际结果不是「复习了 200 个」，而是「点了 30 个就关了」——
 * 配额的作用是把「今天该做多少」变成一个能完成的数量，剩下的顺延到明天。
 * 新词仍按 settings 里的 daily_goal 控制，这里只管「到期复习」这一路。
 */
export const DUE_DAILY_CAP = 60

/** 本地时区的今天零点（不是 UTC，否则国区用户会在早上 8 点换日）。 */
export function startOfToday(now: Date = new Date()): Date {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  return start
}

/** 今天已经复习过多少个不同的词（同一个词重复评只算一个）。 */
export function reviewedToday(userId: string, now: Date = new Date()): number {
  const row = db
    .prepare(
      'SELECT COUNT(DISTINCT word_id) AS n FROM word_logs WHERE user_id = ? AND created_at >= ?',
    )
    .get(userId, startOfToday(now).toISOString()) as { n: number } | undefined
  return row?.n ?? 0
}

/** 用户自己定的日配额；没设过就是 DUE_DAILY_CAP。夹在 10–200 之间，避免误填一个 0 把复习关掉。 */
export function reviewCap(userId: string): number {
  const row = db.prepare('SELECT review_cap FROM users WHERE id = ?').get(userId) as
    | { review_cap: number }
    | undefined
  const value = row?.review_cap ?? DUE_DAILY_CAP
  if (!Number.isFinite(value)) return DUE_DAILY_CAP
  return Math.max(10, Math.min(200, Math.round(value)))
}

export interface ReviewQuota {
  cap: number
  reviewed: number
  remaining: number
}

export function reviewQuota(userId: string, now: Date = new Date()): ReviewQuota {
  const cap = reviewCap(userId)
  const reviewed = reviewedToday(userId, now)
  return { cap, reviewed, remaining: Math.max(0, cap - reviewed) }
}
