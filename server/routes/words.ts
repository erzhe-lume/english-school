import { Router } from 'express'
import { z } from 'zod'
import { db, getActiveBook } from '../db'
import { currentUser, requireUser } from '../auth'
import { badRequest, HttpError, notFound } from '../http'
import { lookupWord } from '../dictionary'
import { reviewWord } from '../srs'
import type { Level, WordEntry, WordSessionItem } from '../../shared/types'

interface WordRow {
  id: number
  headword: string
  phonetic: string
  pos: string
  meaning_cn: string
  example_en: string
  example_cn: string
  example_form: string
  level: Level
  is_core: number
  book: string
  box?: number | null
  due_at?: string | null
  in_notebook?: number
  notebook_context?: string | null
  notebook_form?: string | null
}

function baseWord(row: WordRow, bookOverride?: string): WordEntry {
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
    book: bookOverride || row.book || '2026-06',
  }
}

function sessionItem(
  row: WordRow,
  isNew: boolean,
  useNotebookContext = false,
  bookOverride?: string,
): WordSessionItem {
  const notebookContext = useNotebookContext ? (row.notebook_context || '').trim() : ''
  return {
    ...baseWord(row, bookOverride),
    exampleEn: notebookContext || row.example_en,
    exampleCn: notebookContext ? '' : row.example_cn,
    exampleForm:
      (useNotebookContext ? row.notebook_form || '' : '') ||
      row.example_form ||
      row.headword,
    box: row.box ?? 0,
    dueAt: row.due_at ?? null,
    isNew,
    inNotebook: Boolean(row.in_notebook),
  }
}

const sessionQuerySchema = z.object({
  level: z.enum(['cet4', 'cet6']).default('cet6'),
  deck: z.enum(['core', 'notebook', 'all']).default('core'),
  book: z.string().trim().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

const reviewSchema = z.object({
  result: z.enum(['known', 'fuzzy', 'unknown']),
  mode: z.enum(['spell', 'recall']).default('spell'),
  errors: z.number().int().min(0).max(99).default(0),
  durationMs: z.number().int().min(0).max(10 * 60 * 1000).default(0),
})

export const wordsRouter = Router()
wordsRouter.use(requireUser)

wordsRouter.get('/session', (req, res) => {
  const user = currentUser(res)
  const query = sessionQuerySchema.parse(req.query)
  const now = new Date().toISOString()
  const settingsRow = db.prepare('SELECT daily_goal FROM users WHERE id = ?').get(user.id) as
    | { daily_goal: number }
    | undefined
  const configuredLimit = settingsRow?.daily_goal ?? 20
  // 0 means unlimited; use a high internal cap so a session can drain the whole deck.
  const limit = query.limit ?? (configuredLimit > 0 ? configuredLimit : 100000)
  const requestedBook = query.book ?? getActiveBook(user.id)
  const systemBook = requestedBook
    ? (db.prepare('SELECT id FROM system_wordbooks WHERE id = ?').get(requestedBook) as
        | { id: string }
        | undefined)
    : undefined
  const customBook = requestedBook && !systemBook
    ? (db
        .prepare('SELECT id FROM custom_wordbooks WHERE id = ? AND user_id = ?')
        .get(requestedBook, user.id) as { id: string } | undefined)
    : undefined
  const bookId = systemBook?.id ?? customBook?.id ?? null
  const bookFilter = !bookId
    ? ''
    : customBook
      ? 'AND EXISTS (SELECT 1 FROM wordbook_words wbw WHERE wbw.book_id = ? AND wbw.word_id = w.id)'
      : 'AND EXISTS (SELECT 1 FROM wordbook_membership wbw WHERE wbw.book_id = ? AND wbw.word_id = w.id)'
  const bookValue = bookId ? [bookId] : []
  const notebookOnly = query.deck === 'notebook'
  const coreOnly = query.deck === 'core'
  const scope = notebookOnly
    ? 'AND n.word_id IS NOT NULL'
    : coreOnly
      ? bookId
        ? ''
        : 'AND w.is_core = 1'
      : bookId
        ? ''
        : 'AND (w.is_core = 1 OR n.word_id IS NOT NULL)'
  const dueLimit = limit

  const dueRows = db
    .prepare(`
      SELECT w.*, wr.box, wr.due_at,
             n.context_en AS notebook_context, n.word_form AS notebook_form,
             CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
      FROM word_reviews wr
      JOIN words w ON w.id = wr.word_id
      LEFT JOIN notebook n ON n.user_id = wr.user_id AND n.word_id = w.id
      WHERE wr.user_id = ?
        AND wr.due_at <= ?
        AND w.level = ?
        ${scope}
        ${bookFilter}
      ORDER BY wr.due_at ASC
      LIMIT ?
    `)
    .all(user.id, now, query.level, ...bookValue, dueLimit) as WordRow[]

  const remaining = Math.max(0, limit - dueRows.length)
  const newRows =
    remaining === 0
      ? []
      : (db
          .prepare(`
            SELECT w.*, 0 AS box, NULL AS due_at,
                   n.context_en AS notebook_context, n.word_form AS notebook_form,
                   CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
            FROM words w
            LEFT JOIN notebook n ON n.user_id = ? AND n.word_id = w.id
            WHERE w.level = ?
              ${bookFilter}
              AND NOT EXISTS (
                SELECT 1 FROM word_reviews wr WHERE wr.user_id = ? AND wr.word_id = w.id
              )
              ${scope}
            ORDER BY w.id ASC
            LIMIT ?
          `)
          .all(user.id, query.level, ...bookValue, user.id, remaining) as WordRow[])

  const used = dueRows.length + newRows.length
  const futureRows =
    notebookOnly && used < limit
      ? (db
          .prepare(`
            SELECT w.*, wr.box, wr.due_at,
                   n.context_en AS notebook_context, n.word_form AS notebook_form,
                   1 AS in_notebook
            FROM notebook n
            JOIN words w ON w.id = n.word_id
            JOIN word_reviews wr ON wr.user_id = n.user_id AND wr.word_id = n.word_id
            WHERE n.user_id = ? AND wr.due_at > ?
              AND w.level = ?
            ORDER BY wr.due_at ASC
            LIMIT ?
          `)
          .all(user.id, now, query.level, limit - used) as WordRow[])
      : []

  res.json({
    items: [
      ...dueRows.map((row) => sessionItem(row, false, notebookOnly, bookId ?? undefined)),
      ...newRows.map((row) => sessionItem(row, true, notebookOnly, bookId ?? undefined)),
      ...futureRows.map((row) => sessionItem(row, false, notebookOnly, bookId ?? undefined)),
    ],
    book: bookId,
    dueCount: dueRows.length,
    newCount: newRows.length,
  })
})

wordsRouter.get('/dict/lookup', (req, res) => {
  const user = currentUser(res)
  const q = String(req.query.q || '').trim()
  if (!q) badRequest('缺少要查询的单词')
  const entry = lookupWord(user.id, q)
  if (!entry) notFound('词典暂未收录这个词')
  res.json({ entry })
})

const listQuerySchema = z.object({
  level: z.enum(['cet4', 'cet6']).default('cet6'),
  deck: z.enum(['core', 'notebook', 'all']).default('core'),
  book: z.string().trim().max(60).optional(),
  q: z.string().trim().max(80).default(''),
  offset: z.coerce.number().int().min(0).max(50000).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(200),
})

wordsRouter.get('/', (req, res) => {
  const user = currentUser(res)
  const query = listQuerySchema.parse(req.query)
  const requestedBook =
    query.deck === 'notebook' ? query.book ?? null : query.book ?? getActiveBook(user.id)
  const systemBook = requestedBook
    ? (db.prepare('SELECT id FROM system_wordbooks WHERE id = ?').get(requestedBook) as
        | { id: string }
        | undefined)
    : undefined
  const customBook =
    requestedBook && !systemBook
      ? (db
          .prepare('SELECT id FROM custom_wordbooks WHERE id = ? AND user_id = ?')
          .get(requestedBook, user.id) as { id: string } | undefined)
      : undefined
  const bookId = systemBook?.id ?? customBook?.id ?? null
  const memberJoin = !bookId
    ? ''
    : customBook
      ? `JOIN wordbook_words book_members ON book_members.word_id = w.id AND book_members.book_id = ?`
      : `JOIN wordbook_membership book_members ON book_members.word_id = w.id AND book_members.book_id = ?`
  const bookParams = bookId ? [bookId] : []
  const deckFilter =
    query.deck === 'notebook' ? 'AND n.word_id IS NOT NULL' : bookId ? '' : 'AND w.is_core = 1'
  const searchFilter = query.q ? `AND (w.headword LIKE ? ESCAPE '\\' OR w.meaning_cn LIKE ? ESCAPE '\\')` : ''
  const like = `%${query.q.replace(/[%_]/g, (m) => `\\${m}`)}%`
  const searchParams = query.q ? [like, like] : []
  const order = bookId ? 'ORDER BY book_members.position ASC, w.headword COLLATE NOCASE ASC' : 'ORDER BY w.headword COLLATE NOCASE ASC'
  const rows = db
    .prepare(`
      SELECT w.*, wr.box, wr.due_at,
             CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
      FROM words w
      ${memberJoin}
      LEFT JOIN word_reviews wr ON wr.user_id = ? AND wr.word_id = w.id
      LEFT JOIN notebook n ON n.user_id = ? AND n.word_id = w.id
      WHERE w.level = ?
        ${deckFilter}
        ${searchFilter}
      ${order}
      LIMIT ? OFFSET ?
    `)
    .all(
      ...bookParams,
      user.id,
      user.id,
      query.level,
      ...searchParams,
      query.limit,
      query.offset,
    ) as WordRow[]
  const total = (
    db
      .prepare(`
        SELECT COUNT(*) AS n
        FROM words w
        ${memberJoin}
        LEFT JOIN notebook n ON n.user_id = ? AND n.word_id = w.id
        WHERE w.level = ?
          ${deckFilter}
          ${searchFilter}
      `)
      .get(...bookParams, user.id, query.level, ...searchParams) as { n: number }
  ).n
  res.json({
    book: bookId,
    total,
    offset: query.offset,
    limit: query.limit,
    items: rows.map((row) => sessionItem(row, !row.due_at && !row.box, false, bookId ?? undefined)),
  })
})

wordsRouter.post('/:id/review', (req, res) => {
  const user = currentUser(res)
  const wordId = Number(req.params.id)
  if (!Number.isInteger(wordId)) throw new HttpError(400, 'BAD_REQUEST', '单词 ID 不正确')
  const input = reviewSchema.parse(req.body)
  const result = reviewWord(user.id, wordId, input.result, input.mode, input.errors, input.durationMs)
  res.json(result)
})
