import { Router } from 'express'
import { z } from 'zod'
import { currentUser, requireUser } from '../auth'
import { db, getActiveBook, setActiveBook } from '../db'
import { beginIdempotent, finishIdempotent, idempotencyKeyOf, readIdempotent } from '../idempotency'
import { badRequest, notFound } from '../http'
import type {
  CustomWordBook,
  Level,
  SystemWordBook,
  WordBookKind,
  WordSessionItem,
} from '../../shared/types'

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

interface CustomWordRow {
  id: number
  headword: string
  phonetic: string
  pos: string
  meaning_cn: string
  example_en: string
  example_cn: string
  example_form: string
  example_source?: string
  level: Level
  book?: string | null
  box?: number | null
  due_at?: string | null
  in_notebook?: number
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

function mapWord(row: CustomWordRow, bookId: string): WordSessionItem {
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

const importSchema = z.object({
  title: z.string().trim().min(1).max(60),
  description: z.string().trim().max(200).default(''),
  source: z.string().trim().max(160).default(''),
  words: z
    .array(
      z.object({
        headword: z.string().trim().min(1).max(80),
        meaningCn: z.string().trim().max(300).default(''),
        phonetic: z.string().trim().max(80).default(''),
        pos: z.string().trim().max(30).default(''),
        exampleEn: z.string().trim().max(1200).default(''),
        exampleCn: z.string().trim().max(1200).default(''),
      }),
    )
    .min(1)
    .max(5000),
})

const hideSystemSchema = z.object({
  bookId: z.string().trim().min(1).max(80),
})

export const wordbooksRouter = Router()
wordbooksRouter.use(requireUser)

function listBooks(userId: string): CustomWordBook[] {
  const now = new Date().toISOString()
  const rows = db.prepare(`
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
  `).all(now, userId) as BookRow[]
  return rows.map(mapSummary)
}

function listHiddenSystemBooks(userId: string): string[] {
  const rows = db
    .prepare(
      'SELECT book_id FROM hidden_system_wordbooks WHERE user_id = ? ORDER BY created_at ASC',
    )
    .all(userId) as Array<{ book_id: string }>
  return rows.map((row) => row.book_id)
}

function isSystemBook(bookId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM system_wordbooks WHERE id = ?').get(bookId))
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

function listSystemBooks(userId: string): SystemWordBook[] {
  const now = new Date().toISOString()
  const activeBook = getActiveBook(userId)
  const hidden = new Set(listHiddenSystemBooks(userId))
  const rows = db.prepare(`
    SELECT b.id, b.title, b.subtitle, b.level, b.kind, b.sort_order, b.source,
           COUNT(m.word_id) AS word_count,
           COALESCE(SUM(CASE WHEN wr.word_id IS NOT NULL AND wr.due_at <= ? THEN 1 ELSE 0 END), 0) AS due_count,
           COALESCE(SUM(CASE WHEN wr.word_id IS NULL THEN 1 ELSE 0 END), 0) AS new_count
    FROM system_wordbooks b
    LEFT JOIN wordbook_membership m ON m.book_id = b.id
    LEFT JOIN word_reviews wr ON wr.user_id = ? AND wr.word_id = m.word_id
    GROUP BY b.id
    ORDER BY b.sort_order ASC, b.id ASC
  `).all(now, userId) as SystemBookRow[]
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

wordbooksRouter.get('/system', (_req, res) => {
  const user = currentUser(res)
  res.json({ items: listSystemBooks(user.id) })
})

const systemPageSchema = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  q: z.string().trim().max(80).default(''),
})

wordbooksRouter.get('/system/:id', (req, res) => {
  const user = currentUser(res)
  const book = db
    .prepare('SELECT id, title, subtitle FROM system_wordbooks WHERE id = ?')
    .get(req.params.id) as { id: string; title: string; subtitle: string } | undefined
  if (!book) notFound('词书不存在')
  const query = systemPageSchema.parse(req.query)
  const hasQuery = query.q.length > 0
  const like = `%${query.q.replace(/[%_]/g, (m) => `\\${m}`)}%`
  // 具名参数：过去主查询与 count 查询靠「多两个 user.id」的位置关系共享一个数组
  // （params.slice(2)），谁给主查询再加一个 JOIN 参数就会静默把 total 算成 0。
  const filter = hasQuery
    ? `AND (w.headword LIKE @like ESCAPE '\\' OR w.meaning_cn LIKE @like ESCAPE '\\')`
    : ''
  const binder: Record<string, string | number> = hasQuery
    ? { userId: user.id, bookId: book.id, like }
    : { userId: user.id, bookId: book.id }
  const rows = db.prepare(`
    SELECT w.*, wr.box, wr.due_at,
           CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
    FROM wordbook_membership wbw
    JOIN words w ON w.id = wbw.word_id
    LEFT JOIN word_reviews wr ON wr.user_id = @userId AND wr.word_id = w.id
    LEFT JOIN notebook n ON n.user_id = @userId AND n.word_id = w.id
    WHERE wbw.book_id = @bookId ${filter}
    ORDER BY wbw.position ASC, w.headword COLLATE NOCASE ASC
    LIMIT @limit OFFSET @offset
  `).all({ ...binder, limit: query.limit, offset: query.offset }) as CustomWordRow[]
  const total = (
    db.prepare(`
      SELECT COUNT(*) AS n
      FROM wordbook_membership wbw
      JOIN words w ON w.id = wbw.word_id
      WHERE wbw.book_id = @bookId ${filter}
    `).get(binder) as { n: number }
  ).n
  res.json({
    book: { id: book.id, title: book.title, subtitle: book.subtitle },
    total,
    offset: query.offset,
    limit: query.limit,
    words: rows.map((row) => mapWord(row, book.id)),
  })
})

wordbooksRouter.post('/system/:id/active', (req, res) => {
  const user = currentUser(res)
  if (!isSystemBook(req.params.id)) notFound('词书不存在')
  // 设为当前词书的同时取消隐藏：不然会出现「正在学的书在自己的列表里看不到」。
  db.transaction(() => {
    setActiveBook(user.id, req.params.id)
    db.prepare('DELETE FROM hidden_system_wordbooks WHERE user_id = ? AND book_id = ?').run(
      user.id,
      req.params.id,
    )
  })()
  res.json({ activeBook: req.params.id })
})

wordbooksRouter.get('/', (_req, res) => {
  const user = currentUser(res)
  res.json({
    items: listBooks(user.id),
    hiddenSystem: listHiddenSystemBooks(user.id),
  })
})

wordbooksRouter.post('/hidden', (req, res) => {
  const user = currentUser(res)
  const { bookId } = hideSystemSchema.parse(req.body)
  if (!isSystemBook(bookId)) notFound('本地词书不存在')
  if (getActiveBook(user.id) === bookId) {
    badRequest('不能隐藏正在使用的词书，请先切换到其他词书')
  }
  db.prepare(`
    INSERT OR IGNORE INTO hidden_system_wordbooks (user_id, book_id, created_at)
    VALUES (?, ?, ?)
  `).run(user.id, bookId, new Date().toISOString())
  res.status(204).end()
})

wordbooksRouter.delete('/hidden/:bookId', (req, res) => {
  const user = currentUser(res)
  db.prepare('DELETE FROM hidden_system_wordbooks WHERE user_id = ? AND book_id = ?').run(
    user.id,
    req.params.bookId,
  )
  res.status(204).end()
})

wordbooksRouter.post('/import', (req, res) => {
  // 词书导入同样是「浏览器超时、服务端其实已经写进去了」的高危场景，走同一套幂等键。
  const idempotencyKey = idempotencyKeyOf(req)
  if (idempotencyKey) {
    const replay = readIdempotent<{ book: CustomWordBook; imported: number; skipped: number }>(
      currentUser(res).id,
      idempotencyKey,
    )
    if (replay) {
      res.status(200).json({ ...replay, replayed: true })
      return
    }
    beginIdempotent(currentUser(res).id, idempotencyKey, 'wordbooks-import')
  }
  const user = currentUser(res)
  const input = importSchema.parse(req.body)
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
  const findWord = db
    .prepare('SELECT id, phonetic, pos, meaning_cn, example_en, example_cn FROM words WHERE headword = ? COLLATE NOCASE')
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
    db.prepare(`
      INSERT INTO custom_wordbooks (id, user_id, title, description, source, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, user.id, input.title, input.description, input.source, now)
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
        // 词条已存在时不能把用户这次导入的释义/例句丢掉：只在原字段为空时补齐。
        fillWord.run(
          word.phonetic,
          word.pos,
          word.meaningCn || null,
          word.exampleEn,
          word.exampleCn,
          wordId,
        )
      }
      const inserted = insertMapping.run(id, wordId, index)
      if (inserted.changes) count += 1
      else skipped += 1
    })
    // 校验必须留在事务内：抛出即 ROLLBACK，不会留下一本 0 词的空书。
    if (!count) badRequest('没有可导入的单词：这些词都已在本书或库里')
  })()
  const book = listBooks(user.id).find((item) => item.id === id)
  if (idempotencyKey) finishIdempotent(currentUser(res).id, idempotencyKey, { book, imported: count, skipped })
  res.status(201).json({ book, imported: count, skipped })
})

wordbooksRouter.get('/:id', (req, res) => {
  const user = currentUser(res)
  const book = listBooks(user.id).find((item) => item.id === req.params.id)
  if (!book) notFound('词书不存在')
  const rows = db.prepare(`
    SELECT w.*, wr.box, wr.due_at,
           CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
    FROM wordbook_words wbw
    JOIN words w ON w.id = wbw.word_id
    LEFT JOIN word_reviews wr ON wr.user_id = ? AND wr.word_id = w.id
    LEFT JOIN notebook n ON n.user_id = ? AND n.word_id = w.id
    WHERE wbw.book_id = ?
    ORDER BY wbw.position ASC, w.headword COLLATE NOCASE ASC
  `).all(user.id, user.id, book.id) as CustomWordRow[]
  res.json({ book, words: rows.map((row) => mapWord(row, book.id)) })
})

wordbooksRouter.delete('/:id', (req, res) => {
  const user = currentUser(res)
  const book = db
    .prepare('SELECT id FROM custom_wordbooks WHERE id = ? AND user_id = ?')
    .get(req.params.id, user.id)
  if (!book) notFound('词书不存在')
  // 删掉词书本身，同时清理它留下、又没被任何地方引用的自定义词条。
  // 只删真正没人用的行：还在别的词书、生词本或复习记录里的词条必须留着。
  db.transaction(() => {
    db.prepare('DELETE FROM custom_wordbooks WHERE id = ? AND user_id = ?').run(
      req.params.id,
      user.id,
    )
    db.prepare(`
      DELETE FROM words
      WHERE book = 'custom'
        AND NOT EXISTS (SELECT 1 FROM wordbook_words wbw WHERE wbw.word_id = words.id)
        AND NOT EXISTS (SELECT 1 FROM wordbook_membership m WHERE m.word_id = words.id)
        AND NOT EXISTS (SELECT 1 FROM notebook n WHERE n.word_id = words.id)
        AND NOT EXISTS (SELECT 1 FROM word_reviews wr WHERE wr.word_id = words.id)
    `).run()
  })()
  res.status(204).end()
})
