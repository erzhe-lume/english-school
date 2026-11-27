import { Router } from 'express'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'
import type { MistakeItem } from '../../shared/types'

interface MistakeRow {
  attempt_id: string
  paper_id: string
  paper_title: string
  section_id: string
  section_title: string
  section_type: string
  question_id: number
  no: number
  stem: string
  selected: string | null
  correct_answer: string
  uncertain: string | null
  checked_at: string
}

export const mistakesRouter = Router()
mistakesRouter.use(requireUser)

mistakesRouter.get('/', (_req, res) => {
  const user = currentUser(res)
  const rows = db.prepare(`
    SELECT a.attempt_id, at.paper_id, p.title AS paper_title,
           q.section_id, s.title AS section_title, s.type AS section_type,
           q.id AS question_id, q.no, q.stem, q.answer AS correct_answer,
           a.selected, a.uncertain, a.checked_at
    FROM answers a
    JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
    JOIN questions q ON q.id = a.question_id
    JOIN sections s ON s.id = q.section_id
    JOIN papers p ON p.id = at.paper_id
    WHERE a.checked_at IS NOT NULL
      AND a.is_correct = 0
      AND a.selected IS NOT NULL
    ORDER BY a.checked_at DESC
    LIMIT 400
  `).all(user.id) as MistakeRow[]

  const seen = new Set<number>()
  const items: MistakeItem[] = []
  for (const row of rows) {
    if (seen.has(row.question_id)) continue
    seen.add(row.question_id)
    items.push({
      attemptId: row.attempt_id,
      paperId: row.paper_id,
      paperTitle: row.paper_title,
      sectionId: row.section_id,
      sectionTitle: row.section_title,
      sectionType: row.section_type as MistakeItem['sectionType'],
      questionId: row.question_id,
      no: row.no,
      stem: row.stem,
      selected: row.selected,
      correctAnswer: row.correct_answer,
      uncertain: row.uncertain,
      checkedAt: row.checked_at,
    })
    if (items.length >= 200) break
  }

  // 总数单独查：上面那 400 行是「最近错题」的取样，直接拿 seen.size 当总数，
  // 错题超过 400 条之后就会停在 400 上不再增长。
  const total = (
    db
      .prepare(`
        SELECT COUNT(DISTINCT a.question_id) AS n
        FROM answers a
        JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
        WHERE a.checked_at IS NOT NULL
          AND a.is_correct = 0
          AND a.selected IS NOT NULL
      `)
      .get(user.id) as { n: number }
  ).n

  res.json({ items, total })
})
