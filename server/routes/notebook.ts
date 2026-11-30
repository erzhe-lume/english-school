import { Router } from 'express'
import { z } from 'zod'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'
import { HttpError, notFound } from '../http'
import { ensureWordForLookup, lookupWord } from '../dictionary'
import type { Level, NotebookItem } from '../../shared/types'

interface NotebookRow {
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
  book: string
  context_en: string
  source_question_id: number | null
  source_no: number | null
  source_paper_id: string | null
  source_paper_title: string | null
  box: number | null
  due_at: string | null
  created_at: string
}

function mapItem(row: NotebookRow): NotebookItem {
  return {
    id: row.id,
    headword: row.headword,
    phonetic: row.phonetic,
    pos: row.pos,
    meaningCn: row.meaning_cn,
    exampleEn: row.example_en,
    exampleCn: row.example_cn,
    exampleForm: row.example_form || row.headword,
    exampleSource: row.context_en ? '' : row.example_source || '',
    level: row.level,
    book: row.book || '2026-06',
    contextEn: row.context_en,
    sourceQuestionId: row.source_question_id,
    sourceQuestionNo: row.source_no,
    sourcePaperId: row.source_paper_id,
    sourcePaperTitle: row.source_paper_title,
    box: row.box ?? 0,
    dueAt: row.due_at,
    createdAt: row.created_at,
  }
}

const addSchema = z.object({
  headword: z.string().trim().min(1).max(80),
  form: z.string().trim().max(80).optional(),
  contextEn: z.string().trim().max(1200).default(''),
  questionId: z.number().int().positive().nullable().optional(),
})

const selectSql = `
  SELECT w.id, w.headword, w.phonetic, w.pos, w.meaning_cn,
         w.example_en, w.example_cn, w.example_form, w.level, w.book,
         n.context_en, n.source_question_id, n.created_at,
         q.no AS source_no,
         p.id AS source_paper_id, p.title AS source_paper_title,
         wr.box, wr.due_at
  FROM notebook n
  JOIN words w ON w.id = n.word_id
  LEFT JOIN word_reviews wr ON wr.user_id = n.user_id AND wr.word_id = n.word_id
  LEFT JOIN questions q ON q.id = n.source_question_id
  LEFT JOIN sections s ON s.id = q.section_id
  LEFT JOIN papers p ON p.id = s.paper_id
  WHERE n.user_id = ?
`

export const notebookRouter = Router()
notebookRouter.use(requireUser)

notebookRouter.get('/', (req, res) => {
  const user = currentUser(res)
  const q = String(req.query.q || '').trim()
  // 生词本跨级别：默认「全部」，只有明确传 cet4/cet6 才过滤。
  // 以前默认 cet6，四级词存进去了却永远不显示。
  const levelParam = String(req.query.level || 'all')
  const level = levelParam === 'cet4' || levelParam === 'cet6' ? levelParam : null
  const params: Array<string | number> = [user.id]
  let sql = selectSql
  if (level) {
    sql += ' AND w.level = ?'
    params.push(level)
  }
  if (q) {
    sql += ' AND (w.headword LIKE ? OR w.meaning_cn LIKE ? OR n.context_en LIKE ?)'
    params.push(`%${q}%`, `%${q}%`, `%${q}%`)
  }
  sql += ' ORDER BY n.created_at DESC LIMIT 300'
  const rows = db.prepare(sql).all(...params) as NotebookRow[]
  res.json({ items: rows.map(mapItem) })
})

notebookRouter.post('/', (req, res) => {
  const user = currentUser(res)
  const input = addSchema.parse(req.body)
  const lookup = lookupWord(user.id, input.headword)
  if (!lookup) notFound('词典暂未收录这个词，无法加入生词本')
  if (input.questionId) {
    const question = db.prepare('SELECT id FROM questions WHERE id = ?').get(input.questionId)
    if (!question) throw new HttpError(400, 'BAD_REQUEST', '题目不存在')
  }

  const word = ensureWordForLookup(
    user.id,
    lookup,
    input.contextEn,
    input.form || lookup.matchedForm || lookup.headword,
  )
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO notebook (user_id, word_id, context_en, word_form, source_question_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, word_id) DO UPDATE SET
      context_en = excluded.context_en,
      word_form = excluded.word_form,
      source_question_id = excluded.source_question_id,
      created_at = excluded.created_at
  `).run(
    user.id,
    word.id,
    input.contextEn,
    input.form || lookup.matchedForm || lookup.headword,
    input.questionId ?? null,
    now,
  )

  db.prepare(`
    INSERT OR IGNORE INTO word_reviews
      (user_id, word_id, box, due_at, last_result, correct_count, wrong_count, updated_at)
    VALUES (?, ?, 0, ?, NULL, 0, 0, ?)
  `).run(user.id, word.id, now, now)

  // 加入生词本就意味着“现在要复习”，即使这个词之前已经排到未来。
  db.prepare(`
    UPDATE word_reviews SET due_at = ?, updated_at = ?
    WHERE user_id = ? AND word_id = ? AND due_at > ?
  `).run(now, now, user.id, word.id, now)

  const row = db
    .prepare(`${selectSql} AND n.word_id = ?`)
    .get(user.id, word.id) as NotebookRow
  res.status(201).json({ item: mapItem(row) })
})

notebookRouter.delete('/:wordId', (req, res) => {
  const user = currentUser(res)
  const wordId = Number(req.params.wordId)
  if (!Number.isInteger(wordId)) throw new HttpError(400, 'BAD_REQUEST', '单词 ID 不正确')
  const result = db
    .prepare('DELETE FROM notebook WHERE user_id = ? AND word_id = ?')
    .run(user.id, wordId)
  if (result.changes === 0) notFound('生词本里没有这个词')
  res.status(204).end()
})
