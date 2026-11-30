import type { Router } from 'express'
import { z } from 'zod'

import { currentUser } from '../auth'
import { db } from '../db'
import { badRequest } from '../http'
import { sealText } from '../secret-box'
import type { DrillItem, DrillVerdict, SectionType } from '../../shared/types'

const drillSchema = z.object({
  type: z.string().trim().max(20).optional(),
  sectionId: z.string().trim().max(80).optional(),
  limit: z.number().int().min(1).max(30).default(10),
})

const verdictSchema = z.object({
  selected: z.string().trim().min(1).max(8),
})

const noteSchema = z.object({ note: z.string().max(500) })
const favoriteSchema = z.object({ favorite: z.boolean() })
const masteredSchema = z.object({ mastered: z.boolean() })

interface DrillRow {
  question_id: number
  no: number
  stem: string
  options_json: string
  section_id: string
  section_type: SectionType
  section_title: string
  passage: string
  passage_title: string
  paper_title: string
  answer: string
  explanation_json: string
  retry_count: number | null
  mastered_at: string | null
}

function drillRows(
  userId: string,
  type: string | undefined,
  limit: number,
  sectionId?: string,
): DrillRow[] {
  // 选词填空的题面是「空 + 词库」，没有 A–D 选项，重做页无法按键作答，
  // 所以多取几倍再按「选项 ≥2」过滤，保证组出来的题都能直接点。
  const rows = db
    .prepare(
      `
      SELECT q.id AS question_id, q.no, q.stem, q.options_json,
             q.answer, q.explanation_json,
             s.id AS section_id, s.type AS section_type, s.title AS section_title,
             s.passage, s.passage_title, p.title AS paper_title,
             m.retry_count, m.mastered_at
      FROM answers a
      JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
      JOIN questions q ON q.id = a.question_id
      JOIN sections s ON s.id = q.section_id
      JOIN papers p ON p.id = at.paper_id
      LEFT JOIN mistake_marks m ON m.question_id = q.id AND m.user_id = at.user_id
      WHERE a.checked_at IS NOT NULL
        AND a.is_correct = 0
        AND a.selected IS NOT NULL
        AND m.mastered_at IS NULL
        ${type ? 'AND s.type = ?' : ''}
        AND (? IS NULL OR q.section_id = ?)
      GROUP BY q.id
      ORDER BY MAX(a.checked_at) DESC
      LIMIT ?
    `,
    )
    .all(...[userId, ...(type ? [type] : []), sectionId ?? null, sectionId ?? null, limit * 4]) as DrillRow[]
  return rows
    .filter((row) => {
      try {
        return (JSON.parse(row.options_json || '[]') as unknown[]).length >= 2
      } catch {
        return false
      }
    })
    .slice(0, limit)
}

/** 错题重做与逐题操作（判分、笔记、收藏、手动掌握）。 */
export function registerMistakesDrill(router: Router): void {
  /** 错题重做：只发题面，不带答案。 */
  router.post('/drill', (req, res) => {
    const user = currentUser(res)
    const input = drillSchema.parse(req.body)
    const rows = drillRows(
      user.id,
      input.type === 'all' ? undefined : input.type,
      input.limit,
      input.sectionId,
    )
    const items: DrillItem[] = rows.map((row) => ({
      questionId: row.question_id,
      no: row.no,
      stem: row.stem,
      options: JSON.parse(row.options_json || '[]') as DrillItem['options'],
      sectionType: row.section_type,
      sectionTitle: row.section_title,
      paperTitle: row.paper_title,
      passage: row.passage || '',
      passageTitle: row.passage_title || '',
    }))
    res.json({ items })
  })

  /** 交一题的答案，返回对错、正确答案与解析，并记账（做对 = 订正完成）。 */
  router.post('/:questionId/check', (req, res) => {
    const user = currentUser(res)
    const questionId = Number(req.params.questionId)
    if (!Number.isInteger(questionId) || questionId <= 0) badRequest('题号不合法')
    const input = verdictSchema.parse(req.body)
    const row = db
      .prepare(
        `
        SELECT q.id AS question_id, q.answer, q.explanation_json,
               m.retry_count, m.mastered_at
        FROM questions q
        LEFT JOIN mistake_marks m ON m.question_id = q.id AND m.user_id = ?
        WHERE q.id = ?
      `,
      )
      .get(user.id, questionId) as
      | {
          question_id: number
          answer: string
          explanation_json: string
          retry_count: number | null
          mastered_at: string | null
        }
      | undefined
    if (!row) badRequest('这道题不在错题集里')

    const correct = input.selected.trim().toUpperCase() === row.answer.trim().toUpperCase()
    const now = new Date().toISOString()
    const retryCount = (row.retry_count ?? 0) + 1
    const masteredAt = correct ? now : null
    db.prepare(
      `
      INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, mastered_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, question_id) DO UPDATE SET
        retry_count = excluded.retry_count,
        last_result = excluded.last_result,
        mastered_at = excluded.mastered_at,
        updated_at = excluded.updated_at
    `,
    ).run(user.id, questionId, retryCount, correct ? 'correct' : 'wrong', masteredAt, now)

    let explanation: DrillVerdict['explanation'] = null
    try {
      const parsed = JSON.parse(row.explanation_json || '{}') as Record<string, string>
      explanation = {
        why: parsed.why,
        locate: parsed.locate,
        zh: parsed.zh,
        word: parsed.word,
        pos: parsed.pos,
        mean: parsed.mean,
      }
    } catch {
      explanation = null
    }

    const verdict: DrillVerdict = {
      correct,
      answer: row.answer,
      selected: input.selected,
      explanation,
      mastered: correct,
      retryCount,
    }
    res.json({ verdict })
  })

  /** 错题上的一句话笔记（≤500 字，和对手同一个上限；清空就是删）。 */
  router.patch('/:questionId/note', (req, res) => {
    const user = currentUser(res)
    const questionId = Number(req.params.questionId)
    if (!Number.isInteger(questionId) || questionId <= 0) badRequest('题号不合法')
    const input = noteSchema.parse(req.body)
    const note = input.note.trim()
    const now = new Date().toISOString()
    db.prepare(
      `
      INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, note, updated_at)
      VALUES (?, ?, 0, '', ?, ?)
      ON CONFLICT (user_id, question_id) DO UPDATE SET
        note = excluded.note,
        updated_at = excluded.updated_at
    `,
    ).run(user.id, questionId, sealText(note), now)
    res.json({ note })
  })

  /** 收藏 / 取消收藏。只有一个 favorited_at 字段，不做双字段双写。 */
  router.post('/:questionId/favorite', (req, res) => {
    const user = currentUser(res)
    const questionId = Number(req.params.questionId)
    if (!Number.isInteger(questionId) || questionId <= 0) badRequest('题号不合法')
    const input = favoriteSchema.parse(req.body)
    const now = new Date().toISOString()
    db.prepare(
      `
      INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, favorited_at, updated_at)
      VALUES (?, ?, 0, '', ?, ?)
      ON CONFLICT (user_id, question_id) DO UPDATE SET
        favorited_at = excluded.favorited_at,
        updated_at = excluded.updated_at
    `,
    ).run(user.id, questionId, input.favorite ? now : null, now)
    res.json({ favorited: input.favorite })
  })

  /** 手动标记「已掌握 / 重新练」。 */
  router.post('/:questionId/mastered', (req, res) => {
    const user = currentUser(res)
    const questionId = Number(req.params.questionId)
    if (!Number.isInteger(questionId) || questionId <= 0) badRequest('题号不合法')
    const input = masteredSchema.parse(req.body)
    const now = new Date().toISOString()
    db.prepare(
      `
      INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, mastered_at, updated_at)
      VALUES (?, ?, 0, 'manual', ?, ?)
      ON CONFLICT (user_id, question_id) DO UPDATE SET
        mastered_at = excluded.mastered_at,
        updated_at = excluded.updated_at
    `,
    ).run(user.id, questionId, input.mastered ? now : null, now)
    res.json({ mastered: input.mastered })
  })
}
