import { Router } from 'express'
import { z } from 'zod'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'
import { badRequest, notFound } from '../http'
import type { CustomWordBook, Level, WordSessionItem } from '../../shared/types'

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
  return Boolean(
    db
      .prepare('SELECT 1 FROM words WHERE is_core = 1 AND book = ? LIMIT 1')
      .get(bookId),
  )
}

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
  const findWord = db.prepare('SELECT id FROM words WHERE headword = ? COLLATE NOCASE')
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
  db.transaction(() => {
    db.prepare(`
      INSERT INTO custom_wordbooks (id, user_id, title, description, source, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, user.id, input.title, input.description, input.source, now)
    cleaned.forEach((word, index) => {
      const existing = findWord.get(word.headword) as { id: number } | undefined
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
      }
      const inserted = insertMapping.run(id, wordId, index)
      if (inserted.changes) count += 1
    })
  })()
  if (!count) badRequest('没有可导入的单词')
  const book = listBooks(user.id).find((item) => item.id === id)
  res.status(201).json({ book, imported: count })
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
  db.prepare('DELETE FROM custom_wordbooks WHERE id = ? AND user_id = ?').run(req.params.id, user.id)
  res.status(204).end()
})
