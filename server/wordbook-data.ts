import crypto from 'node:crypto'

import { db, getActiveBook, setActiveBook } from './db'
import { badRequest } from './http'
import type { WordbookWordRow } from './rows'
import type { CustomWordBook, Level, SystemWordBook, WordBookKind, WordSessionItem } from '../shared/types'

/**
 * 词书的数据访问：系统词书、自建词书、隐藏与切换、导入与删除。
 *
 * 这些函数原来全在 `server/routes/wordbooks.ts` 里，一个文件同时负责
 * 「HTTP 参数 → SQL → 响应形状」三件事。搬出来之后路由只剩两件事：
 * 校验输入（zod 在路由层）、把领域对象直接 `res.json`。
 *
 * 约定：查到就是对象，查不到就返回 `null`/`undefined`，**不在这里抛 404**
 * —— 状态码属于 HTTP 层。
 */

interface BookRow {
  id: string
  title: string
  description: string
  source: string
  created_at: string
  word_count: number
  due_count: number
  new_count: number
}

interface SystemBookRow {
  id: string
  title: string
  subtitle: string
  level: Level
  kind: WordBookKind
  sort_order: number
  source: string
  word_count: number
  due_count: number
  new_count: number
}

function mapSummary(row: BookRow): CustomWordBook {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    source: row.source,
    createdAt: row.created_at,
    wordCount: row.word_count,
    dueCount: row.due_count,
    newCount: row.new_count,
  }
}

function mapWord(row: WordbookWordRow, bookId: string): WordSessionItem {
  return {
    id: row.id,
    headword: row.headword,
    phonetic: row.phonetic,
    pos: row.pos,
    meaningCn: row.meaning_cn,
    exampleEn: row.example_en,
    exampleCn: row.example_cn,
    exampleForm: row.example_form || row.headword,
    exampleSource: row.example_source || '',
    level: row.level,
    book: bookId,
    box: row.box ?? 0,
    dueAt: row.due_at ?? null,
    isNew: !row.due_at && !row.box,
    inNotebook: Boolean(row.in_notebook),
  }
}

export function listCustomBooks(userId: string): CustomWordBook[] {
  const now = new Date().toISOString()
  const rows = db
    .prepare(
      `
    SELECT b.id, b.title, b.description, b.source, b.created_at,
           COUNT(wbw.word_id) AS word_count,
           COALESCE(SUM(CASE WHEN wr.word_id IS NOT NULL AND wr.due_at <= ? THEN 1 ELSE 0 END), 0) AS due_count,
           COALESCE(SUM(CASE WHEN wr.word_id IS NULL THEN 1 ELSE 0 END), 0) AS new_count
    FROM custom_wordbooks b
    LEFT JOIN wordbook_words wbw ON wbw.book_id = b.id
    LEFT JOIN word_reviews wr ON wr.user_id = b.user_id AND wr.word_id = wbw.word_id
    WHERE b.user_id = ?
    GROUP BY b.id
    ORDER BY b.created_at ASC
  `,
    )
    .all(now, userId) as BookRow[]
  return rows.map(mapSummary)
}

export function listHiddenSystemBooks(userId: string): string[] {
  const rows = db
    .prepare('SELECT book_id FROM hidden_system_wordbooks WHERE user_id = ? ORDER BY created_at ASC')
    .all(userId) as Array<{ book_id: string }>
  return rows.map((row) => row.book_id)
}

export function isSystemBook(bookId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM system_wordbooks WHERE id = ?').get(bookId))
}

export function listSystemBooks(userId: string): SystemWordBook[] {
  const now = new Date().toISOString()
  const activeBook = getActiveBook(userId)
  const hidden = new Set(listHiddenSystemBooks(userId))
  const rows = db
    .prepare(
      `
    SELECT b.id, b.title, b.subtitle, b.level, b.kind, b.sort_order, b.source,
           COUNT(m.word_id) AS word_count,
           COALESCE(SUM(CASE WHEN wr.word_id IS NOT NULL AND wr.due_at <= ? THEN 1 ELSE 0 END), 0) AS due_count,
           COALESCE(SUM(CASE WHEN wr.word_id IS NULL THEN 1 ELSE 0 END), 0) AS new_count
    FROM system_wordbooks b
    LEFT JOIN wordbook_membership m ON m.book_id = b.id
    LEFT JOIN word_reviews wr ON wr.user_id = ? AND wr.word_id = m.word_id
    GROUP BY b.id
    ORDER BY b.sort_order ASC, b.id ASC
  `,
    )
    .all(now, userId) as SystemBookRow[]
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    level: row.level,
    kind: row.kind,
    sortOrder: row.sort_order,
    source: row.source,
    wordCount: row.word_count,
    dueCount: row.due_count,
    newCount: row.new_count,
    hidden: hidden.has(row.id),
    active: row.id === activeBook,
  }))
}

export interface SystemBookPage {
  book: { id: string; title: string; subtitle: string }
  total: number
  offset: number
  limit: number
  words: WordSessionItem[]
}

/** 一本系统词书的一页词条。词书不存在返回 null（路由负责 404）。 */
export function readSystemBookPage(
  userId: string,
  bookId: string,
  params: { offset: number; limit: number; q: string },
): SystemBookPage | null {
  const book = db
    .prepare('SELECT id, title, subtitle FROM system_wordbooks WHERE id = ?')
    .get(bookId) as { id: string; title: string; subtitle: string } | undefined
  if (!book) return null

  const hasQuery = params.q.length > 0
  const like = `%${params.q.replace(/[%_]/g, (match) => `\\${match}`)}%`
  // 具名参数：过去主查询与 count 查询靠「多两个 user.id」的位置关系共享一个数组
  // （params.slice(2)），谁给主查询再加一个 JOIN 参数就会静默把 total 算成 0。
  const filter = hasQuery
    ? `AND (w.headword LIKE @like ESCAPE '\\' OR w.meaning_cn LIKE @like ESCAPE '\\')`
    : ''
  const binder: Record<string, string | number> = hasQuery
    ? { userId, bookId: book.id, like }
    : { userId, bookId: book.id }
  const rows = db
    .prepare(
      `
    SELECT w.*, wr.box, wr.due_at,
           CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
    FROM wordbook_membership wbw
    JOIN words w ON w.id = wbw.word_id
    LEFT JOIN word_reviews wr ON wr.user_id = @userId AND wr.word_id = w.id
    LEFT JOIN notebook n ON n.user_id = @userId AND n.word_id = w.id
    WHERE wbw.book_id = @bookId ${filter}
    ORDER BY wbw.position ASC, w.headword COLLATE NOCASE ASC
    LIMIT @limit OFFSET @offset
  `,
    )
    .all({ ...binder, limit: params.limit, offset: params.offset }) as WordbookWordRow[]
  const total = (
    db
      .prepare(
        `
      SELECT COUNT(*) AS n
      FROM wordbook_membership wbw
      JOIN words w ON w.id = wbw.word_id
      WHERE wbw.book_id = @bookId ${filter}
    `,
      )
      .get(binder) as { n: number }
  ).n

  return {
    book,
    total,
    offset: params.offset,
    limit: params.limit,
    words: rows.map((row) => mapWord(row, book.id)),
  }
}

/** 设为当前词书的同时取消隐藏：不然会出现「正在学的书在自己的列表里看不到」。 */
export function activateSystemBook(userId: string, bookId: string): void {
  db.transaction(() => {
    setActiveBook(userId, bookId)
    db.prepare('DELETE FROM hidden_system_wordbooks WHERE user_id = ? AND book_id = ?').run(userId, bookId)
  })()
}

export function hideSystemBook(userId: string, bookId: string): void {
  db.prepare(
    `
    INSERT OR IGNORE INTO hidden_system_wordbooks (user_id, book_id, created_at)
    VALUES (?, ?, ?)
  `,
  ).run(userId, bookId, new Date().toISOString())
}

export function unhideSystemBook(userId: string, bookId: string): void {
  db.prepare('DELETE FROM hidden_system_wordbooks WHERE user_id = ? AND book_id = ?').run(userId, bookId)
}

/**
 * 真删本地词书：除了从列表里藏起来，还清掉这本书在**本人**身上的复习记录。
 *
 * 词表本身是全局共享的（`wordbook_membership` 只有 book_id + word_id，没有 user_id），
 * 所以删一本词书不能真从库里抹掉那些词 —— 别人还在用。能动的只有「我的进度」：
 * 复习记录删掉之后，这本书的词回到「没学过」，重新加回来是干净的一张白纸。
 *
 * 正在学的那本不许删（前端也会拦），否则会掉进「当前词书不存在」的空状态。
 */
export function deleteSystemBook(userId: string, bookId: string): boolean {
  if (!isSystemBook(bookId)) return false
  if (getActiveBook(userId) === bookId) return false
  db.transaction(() => {
    hideSystemBook(userId, bookId)
    db.prepare(
      `
      DELETE FROM word_reviews
      WHERE user_id = ?
        AND word_id IN (SELECT word_id FROM wordbook_membership WHERE book_id = ?)
    `,
    ).run(userId, bookId)
  })()
  return true
}

export function findCustomBook(userId: string, bookId: string): CustomWordBook | undefined {
  return listCustomBooks(userId).find((item) => item.id === bookId)
}

export function readCustomBookWords(userId: string, bookId: string): WordSessionItem[] {
  const rows = db
    .prepare(
      `
    SELECT w.*, wr.box, wr.due_at,
           CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
    FROM wordbook_words wbw
    JOIN words w ON w.id = wbw.word_id
    LEFT JOIN word_reviews wr ON wr.user_id = ? AND wr.word_id = w.id
    LEFT JOIN notebook n ON n.user_id = ? AND n.word_id = w.id
    WHERE wbw.book_id = ?
    ORDER BY wbw.position ASC, w.headword COLLATE NOCASE ASC
  `,
    )
    .all(userId, userId, bookId) as WordbookWordRow[]
  return rows.map((row) => mapWord(row, bookId))
}

export interface WordbookImportInput {
  title: string
  description: string
  source: string
  words: Array<{
    headword: string
    meaningCn: string
    phonetic: string
    pos: string
    exampleEn: string
    exampleCn: string
  }>
}

/**
 * 新建一本自建词书并灌词。
 *
 * 词条已存在时**只补空字段**：用户这次导入的释义/例句不能覆盖库里更完整的释义。
 * 「一个词都没写进去」必须抛错并回滚，否则会留一本 0 词的空书。
 */
export function createCustomBook(
  userId: string,
  input: WordbookImportInput,
): { book: CustomWordBook | undefined; imported: number; skipped: number } {
  const cleaned = input.words
    .map((word) => ({
      headword: word.headword.replace(/\s+/g, ' ').trim(),
      meaningCn: word.meaningCn.trim(),
      phonetic: word.phonetic.trim(),
      pos: word.pos.trim(),
      exampleEn: word.exampleEn.trim(),
      exampleCn: word.exampleCn.trim(),
    }))
    .filter((word) => /[A-Za-z]/.test(word.headword))
  if (!cleaned.length) badRequest('词书里没有可用的英文单词')

  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  const findWord = db.prepare(
    'SELECT id, phonetic, pos, meaning_cn, example_en, example_cn FROM words WHERE headword = ? COLLATE NOCASE',
  )
  const fillWord = db.prepare(`
    UPDATE words SET
      phonetic = CASE WHEN COALESCE(phonetic, '') = '' THEN ? ELSE phonetic END,
      pos = CASE WHEN COALESCE(pos, '') = '' THEN ? ELSE pos END,
      meaning_cn = CASE WHEN COALESCE(meaning_cn, '') IN ('', '—') THEN ? ELSE meaning_cn END,
      example_en = CASE WHEN COALESCE(example_en, '') = '' THEN ? ELSE example_en END,
      example_cn = CASE WHEN COALESCE(example_cn, '') = '' THEN ? ELSE example_cn END
    WHERE id = ?
  `)
  const insertWord = db.prepare(`
    INSERT INTO words
      (headword, phonetic, pos, meaning_cn, example_en, example_cn, example_form, level, is_core, book)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'cet6', 0, 'custom')
  `)
  const insertMapping = db.prepare(`
    INSERT OR IGNORE INTO wordbook_words (book_id, word_id, position)
    VALUES (?, ?, ?)
  `)
  let count = 0
  let skipped = 0

  db.transaction(() => {
    db.prepare(
      `
      INSERT INTO custom_wordbooks (id, user_id, title, description, source, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
    ).run(id, userId, input.title, input.description, input.source, now)
    cleaned.forEach((word, index) => {
      const existing = findWord.get(word.headword) as
        | {
            id: number
            phonetic: string | null
            pos: string | null
            meaning_cn: string | null
            example_en: string | null
            example_cn: string | null
          }
        | undefined
      let wordId = existing?.id
      if (!wordId) {
        const result = insertWord.run(
          word.headword,
          word.phonetic,
          word.pos,
          word.meaningCn || '—',
          word.exampleEn,
          word.exampleCn,
          word.headword,
        )
        wordId = Number(result.lastInsertRowid)
      } else {
        fillWord.run(word.phonetic, word.pos, word.meaningCn || null, word.exampleEn, word.exampleCn, wordId)
      }
      const inserted = insertMapping.run(id, wordId, index)
      if (inserted.changes) count += 1
      else skipped += 1
    })
    // 校验必须留在事务内：抛出即 ROLLBACK，不会留下一本 0 词的空书。
    if (!count) badRequest('没有可导入的单词：这些词都已在本书或库里')
  })()

  return { book: findCustomBook(userId, id), imported: count, skipped }
}

/** 删词书，同时清理它留下、又没被任何地方引用的自定义词条。 */
export function deleteCustomBook(userId: string, bookId: string): boolean {
  const book = db.prepare('SELECT id FROM custom_wordbooks WHERE id = ? AND user_id = ?').get(bookId, userId)
  if (!book) return false
  db.transaction(() => {
    // 先按住在这本书里的词，把「我的进度」清掉，再删书和孤儿词。
    db.prepare(
      `
      DELETE FROM word_reviews
      WHERE user_id = ?
        AND word_id IN (SELECT word_id FROM wordbook_words WHERE book_id = ?)
    `,
    ).run(userId, bookId)
    db.prepare('DELETE FROM custom_wordbooks WHERE id = ? AND user_id = ?').run(bookId, userId)
    // 只删真正没人用的行：还在别的词书、生词本或复习记录里的词条必须留着。
    db.prepare(
      `
      DELETE FROM words
      WHERE book = 'custom'
        AND NOT EXISTS (SELECT 1 FROM wordbook_words wbw WHERE wbw.word_id = words.id)
        AND NOT EXISTS (SELECT 1 FROM wordbook_membership m WHERE m.word_id = words.id)
        AND NOT EXISTS (SELECT 1 FROM notebook n WHERE n.word_id = words.id)
        AND NOT EXISTS (SELECT 1 FROM word_reviews wr WHERE wr.word_id = words.id)
    `,
    ).run()
  })()
  return true
}
