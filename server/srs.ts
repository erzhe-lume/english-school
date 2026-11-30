import { db } from './db'
import { HttpError } from './http'
import { FAST_MS, SLOW_MS, intervalForBox, nextBox } from './srs-schedule'
import type { WordResult, WordReviewResponse } from '../shared/types'

// 纯计算在 server/srs-schedule.ts（有单测），这里转出去方便既有 import 保持不变。
export { intervalForBox, nextBox } from './srs-schedule'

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
  const box = nextBox(
    existing?.box ?? 0,
    result,
    {
      correct: existing?.correct_count ?? 0,
      wrong: existing?.wrong_count ?? 0,
    },
    durationMs,
  )
  // 回忆耗时的判定回给前端：同一句「认识」，快答和慢答的间隔不一样，措辞也得跟着变。
  const recall: WordReviewResponse['recall'] =
    result !== 'known' || !Number.isFinite(durationMs) || durationMs <= 0
      ? 'normal'
      : durationMs <= FAST_MS
        ? 'fast'
        : durationMs >= SLOW_MS
          ? 'slow'
          : 'normal'
  const dueAt = new Date(Date.now() + intervalForBox(box)).toISOString()
  const correctCount = (existing?.correct_count ?? 0) + (result === 'known' ? 1 : 0)
  const wrongCount = (existing?.wrong_count ?? 0) + (result === 'unknown' ? 1 : 0)

  // 排程与流水必须同时落地：只写一半会让「今日学习数」与实际箱位不同步。
  db.transaction(() => {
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
  })()

  return { box, dueAt, correctCount, wrongCount, recall }
}
