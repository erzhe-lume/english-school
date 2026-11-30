import { db } from './db'

/**
 * 「这次练习/这次列表查哪本书」的唯一解析入口。
 *
 * 原先 `/words/session` 与 `/words` 各自写了两份一模一样的
 * 「先查 system_wordbooks，再查 custom_wordbooks」，
 * 而且用位置参数拼 SQL（主查询和 COUNT 的参数个数不同，
 * 靠「多传几个 user.id」对齐），加一个 JOIN 就会静默错位。
 * 这里统一成具名占位符 @book。
 */

export type BookKind = 'system' | 'custom'

export interface BookRef {
  id: string
  kind: BookKind
}

export function resolveBook(userId: string, requested: string | null): BookRef | null {
  if (!requested) return null
  const system = db.prepare('SELECT id FROM system_wordbooks WHERE id = ?').get(requested) as
    | { id: string }
    | undefined
  if (system) return { id: system.id, kind: 'system' }
  const custom = db
    .prepare('SELECT id FROM custom_wordbooks WHERE id = ? AND user_id = ?')
    .get(requested, userId) as { id: string } | undefined
  return custom ? { id: custom.id, kind: 'custom' } : null
}

function memberTable(book: BookRef): string {
  return book.kind === 'custom' ? 'wordbook_words' : 'wordbook_membership'
}

/** WHERE 片段：带具名占位符 @book，用 EXISTS 过滤，不影响行数。 */
export function bookExistsFilter(book: BookRef | null): string {
  if (!book) return ''
  return `AND EXISTS (SELECT 1 FROM ${memberTable(book)} wbw WHERE wbw.book_id = @book AND wbw.word_id = w.id)`
}

/** JOIN 片段：需要按词书里的顺序排序时才用。 */
export function bookJoin(book: BookRef | null): string {
  if (!book) return ''
  return `JOIN ${memberTable(book)} book_members ON book_members.word_id = w.id AND book_members.book_id = @book`
}
