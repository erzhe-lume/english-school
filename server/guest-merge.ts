import type { Database as SqliteDatabase } from 'better-sqlite3'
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

/**
 * 清理长期不活跃的游客账号。
 *
 * 游客能完整用（做题、背词），但绝大多数人试一下就不回来了。`users` 里堆几千个
 * 空壳会让「注册用户数」这类统计彻底失真，也让备份文件虚胖。只删 `is_guest = 1`
 * 且创建超过 N 天的账号，级联删掉它们的作答、生词、笔记；正式账号一律不碰。
 *
 * 用 `created_at` 而不是「最后活跃时间」：游客表没有 updated_at，而 `created_at`
 * 已经足够回答「这是不是一次性的试用」。真要更精确，得先加一列再迁移。
 */
export function cleanGuests(
  database: SqliteDatabase = db,
  options: { days?: number; dryRun?: boolean } = {},
): { matched: number; removed: number } {
  const days = Math.max(1, Math.round(options.days ?? 30))
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const rows = database
    .prepare('SELECT id FROM users WHERE is_guest = 1 AND created_at < ?')
    .all(cutoff) as Array<{ id: string }>
  if (options.dryRun) return { matched: rows.length, removed: 0 }
  const remove = database.transaction((ids: string[]) => {
    const statement = database.prepare('DELETE FROM users WHERE id = ? AND is_guest = 1')
    for (const id of ids) statement.run(id)
  })
  remove(rows.map((row) => row.id))
  return { matched: rows.length, removed: rows.length }
}
