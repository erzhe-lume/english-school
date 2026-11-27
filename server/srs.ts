import { db } from './db'
import { HttpError } from './http'
import type { WordResult, WordReviewResponse } from '../shared/types'

const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE
const INTERVALS = [10 * MINUTE, DAY, 2 * DAY, 4 * DAY, 7 * DAY, 15 * DAY]

export function intervalForBox(box: number): number {
  return INTERVALS[Math.max(0, Math.min(5, box))]
}

export function nextBox(currentBox: number, result: WordResult): number {
  if (result === 'known') return Math.min(5, currentBox + 1)
  if (result === 'fuzzy') return currentBox
  return 0
}

interface ReviewRow {
  box: number
  correct_count: number
  wrong_count: number
}

export function reviewWord(
  userId: string,
  wordId: number,
  result: WordResult,
  mode: string,
  errors: number,
  durationMs: number,
): WordReviewResponse {
  const word = db.prepare('SELECT id FROM words WHERE id = ?').get(wordId)
  if (!word) throw new HttpError(404, 'WORD_NOT_FOUND', '单词不存在')

  const existing = db
    .prepare('SELECT box, correct_count, wrong_count FROM word_reviews WHERE user_id = ? AND word_id = ?')
    .get(userId, wordId) as ReviewRow | undefined
  const box = nextBox(existing?.box ?? 0, result)
  const dueAt = new Date(Date.now() + intervalForBox(box)).toISOString()
  const correctCount = (existing?.correct_count ?? 0) + (result === 'known' ? 1 : 0)
  const wrongCount = (existing?.wrong_count ?? 0) + (result === 'unknown' ? 1 : 0)

  db.prepare(`
    INSERT INTO word_reviews (user_id, word_id, box, due_at, last_result, correct_count, wrong_count, updated_at)
    VALUES (@userId, @wordId, @box, @dueAt, @result, @correctCount, @wrongCount, @now)
    ON CONFLICT (user_id, word_id) DO UPDATE SET
      box = excluded.box,
      due_at = excluded.due_at,
      last_result = excluded.last_result,
      correct_count = excluded.correct_count,
      wrong_count = excluded.wrong_count,
      updated_at = excluded.updated_at
  `).run({
    userId,
    wordId,
    box,
    dueAt,
    result,
    correctCount,
    wrongCount,
    now: new Date().toISOString(),
  })

  db.prepare(`
    INSERT INTO word_logs (user_id, word_id, mode, result, errors, duration_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, wordId, mode, result, errors, durationMs, new Date().toISOString())

  return { box, dueAt, correctCount, wrongCount }
}
