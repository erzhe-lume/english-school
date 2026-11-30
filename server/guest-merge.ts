import { db } from './db'

export interface MergeReport {
  attempts: number
  reviews: number
  notebook: number
  notes: number
  collections: number
  words: number
}

/**
 * 把游客积累的东西并进正式账号。
 *
 * 为什么需要：游客能完整用（做题、背词、加生词、写笔记），一旦登录，那些进度
 * 属于另一个 user_id。不搬过去就等于「越用越亏」——用得越久，注册时丢得越多。
 *
 * 冲突处理只认「保留信息更多的那一份」：箱位取大的、订正次数取多的、笔记取非空的，
 * 其余（attempts / 日志 / 批注 / 册子）直接改归属，它们的 id 本来就唯一。
 */
export function mergeGuestInto(guestId: string, userId: string): MergeReport {
  if (guestId === userId) {
    return { attempts: 0, reviews: 0, notebook: 0, notes: 0, collections: 0, words: 0 }
  }

  const report: MergeReport = {
    attempts: 0,
    reviews: 0,
    notebook: 0,
    notes: 0,
    collections: 0,
    words: 0,
  }

  const merge = db.transaction(() => {
    report.attempts = db
      .prepare('UPDATE attempts SET user_id = ? WHERE user_id = ?')
      .run(userId, guestId).changes
    report.words = db
      .prepare('UPDATE word_logs SET user_id = ? WHERE user_id = ?')
      .run(userId, guestId).changes

    // 无唯一键冲突的直接改归属
    db.prepare('UPDATE custom_wordbooks SET user_id = ? WHERE user_id = ?').run(userId, guestId)
    db.prepare('UPDATE annotations SET user_id = ? WHERE user_id = ?').run(userId, guestId)
    report.collections = db
      .prepare('UPDATE mistake_collections SET user_id = ? WHERE user_id = ?')
      .run(userId, guestId).changes

    // 有复合主键的：先合并进账号那一份，再删游客那份
    db.prepare(
      `INSERT INTO hidden_system_wordbooks (user_id, book_id, created_at)
       SELECT ?, book_id, created_at FROM hidden_system_wordbooks WHERE user_id = ?
       ON CONFLICT (user_id, book_id) DO NOTHING`,
    ).run(userId, guestId)

    db.prepare(
      `INSERT INTO word_reviews (user_id, word_id, box, due_at, last_result, correct_count, wrong_count, updated_at)
       SELECT ?, word_id, box, due_at, last_result, correct_count, wrong_count, updated_at
       FROM word_reviews WHERE user_id = ?
       ON CONFLICT (user_id, word_id) DO UPDATE SET
         box = MAX(word_reviews.box, excluded.box),
         due_at = MIN(word_reviews.due_at, excluded.due_at),
         correct_count = MAX(word_reviews.correct_count, excluded.correct_count),
         wrong_count = MAX(word_reviews.wrong_count, excluded.wrong_count),
         updated_at = MAX(word_reviews.updated_at, excluded.updated_at)`,
    ).run(userId, guestId)

    db.prepare(
      `INSERT INTO notebook (user_id, word_id, context_en, word_form, source_question_id, created_at)
       SELECT ?, word_id, context_en, word_form, source_question_id, created_at
       FROM notebook WHERE user_id = ?
       ON CONFLICT (user_id, word_id) DO UPDATE SET
         context_en = CASE
           WHEN notebook.context_en = '' THEN excluded.context_en
           ELSE notebook.context_en
         END`,
    ).run(userId, guestId)

    db.prepare(
      `INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, mastered_at, updated_at, note, favorited_at)
       SELECT ?, question_id, retry_count, last_result, mastered_at, updated_at, note, favorited_at
       FROM mistake_marks WHERE user_id = ?
       ON CONFLICT (user_id, question_id) DO UPDATE SET
         retry_count = MAX(mistake_marks.retry_count, excluded.retry_count),
         last_result = CASE
           WHEN excluded.updated_at > mistake_marks.updated_at THEN excluded.last_result
           ELSE mistake_marks.last_result
         END,
         mastered_at = COALESCE(mistake_marks.mastered_at, excluded.mastered_at),
         note = CASE WHEN mistake_marks.note = '' THEN excluded.note ELSE mistake_marks.note END,
         favorited_at = COALESCE(mistake_marks.favorited_at, excluded.favorited_at),
         updated_at = MAX(mistake_marks.updated_at, excluded.updated_at)`,
    ).run(userId, guestId)

    report.reviews = db
      .prepare('DELETE FROM word_reviews WHERE user_id = ?')
      .run(guestId).changes
    report.notebook = db.prepare('DELETE FROM notebook WHERE user_id = ?').run(guestId).changes
    report.notes = db.prepare('DELETE FROM mistake_marks WHERE user_id = ?').run(guestId).changes
    db.prepare('DELETE FROM hidden_system_wordbooks WHERE user_id = ?').run(guestId)
    db.prepare('DELETE FROM idempotency_keys WHERE user_id = ?').run(guestId)
    // 游客账号本身没有密码，合并完就删掉，免得 users 表里堆一堆空壳
    db.prepare('DELETE FROM users WHERE id = ? AND is_guest = 1').run(guestId)
  })

  merge()
  return report
}
