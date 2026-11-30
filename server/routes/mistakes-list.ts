import type { Router } from 'express'

import { currentUser } from '../auth'
import { db } from '../db'
import { openText } from '../secret-box'
import { listQuery, type MistakeRow } from '../mistakes-shared'
import type { MistakeItem } from '../../shared/types'

/**
 * 错题清单与整体数字。
 *
 * 清单只取最近 600 行做「最近错题」的取样（前端一次渲染 200 条就够），
 * 但**总数单独查一次**：拿取样结果当总数，错题超过 600 条之后就会停在 600 上。
 */
export function registerMistakesList(router: Router): void {
  router.get('/', (req, res) => {
    const user = currentUser(res)
    const query = listQuery.parse(req.query)
    const rows = db
      .prepare(
        `
      SELECT a.attempt_id, at.paper_id, p.title AS paper_title,
             q.section_id, s.title AS section_title, s.type AS section_type,
             q.id AS question_id, q.no, q.stem, q.answer AS correct_answer,
             a.selected, a.uncertain, a.checked_at,
             m.retry_count, m.mastered_at, m.note, m.favorited_at
      FROM answers a
      JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
      JOIN questions q ON q.id = a.question_id
      JOIN sections s ON s.id = q.section_id
      JOIN papers p ON p.id = at.paper_id
      LEFT JOIN mistake_marks m ON m.question_id = q.id AND m.user_id = at.user_id
      WHERE a.checked_at IS NOT NULL
        AND a.is_correct = 0
        AND a.selected IS NOT NULL
        AND (? IS NULL OR q.stem LIKE '%' || ? || '%')
      ORDER BY a.checked_at DESC
      LIMIT 600
    `,
      )
      .all(user.id, query.q ?? null, query.q ?? null) as MistakeRow[]

    const seen = new Set<number>()
    const items: MistakeItem[] = []
    for (const row of rows) {
      if (seen.has(row.question_id)) continue
      seen.add(row.question_id)
      const mastered = Boolean(row.mastered_at)
      if (query.type && row.section_type !== query.type) continue
      if (query.paper && row.paper_id !== query.paper) continue
      if (query.status === 'todo' && mastered) continue
      if (query.status === 'mastered' && !mastered) continue
      if (query.status === 'favorited' && !row.favorited_at) continue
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
        mastered,
        retryCount: row.retry_count ?? 0,
        note: openText(row.note ?? ''),
        favorited: Boolean(row.favorited_at),
      })
      if (items.length >= 200) break
    }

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

  /**
   * 错题本的整体数字：掌握率 + 本周（近 7 天）订正趋势。
   * 口径只有一个：masteredRate 是 0–1 小数。
   */
  router.get('/stats', (_req, res) => {
    const user = currentUser(res)
    const marks = db
      .prepare(
        `SELECT question_id, mastered_at, retry_count, favorited_at FROM mistake_marks WHERE user_id = ?`,
      )
      .all(user.id) as Array<{
      question_id: number
      mastered_at: string | null
      retry_count: number
      favorited_at: string | null
    }>

    const total = (
      db
        .prepare(
          `
          SELECT COUNT(DISTINCT a.question_id) AS n
          FROM answers a
          JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
          WHERE a.checked_at IS NOT NULL AND a.is_correct = 0 AND a.selected IS NOT NULL
        `,
        )
        .get(user.id) as { n: number }
    ).n

    const masteredIds = new Set(marks.filter((row) => row.mastered_at).map((row) => row.question_id))
    const mastered = masteredIds.size
    const series: Array<{ date: string; label: string; count: number }> = []
    const dayMs = 86_400_000
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    const fixedRows = db
      .prepare(
        `
        SELECT date(updated_at, 'localtime') AS d, COUNT(*) AS n
        FROM mistake_marks
        WHERE user_id = ? AND retry_count > 0 AND updated_at >= ?
        GROUP BY d
      `,
      )
      .all(user.id, new Date(today.getTime() - 6 * dayMs).toISOString()) as Array<{
      d: string
      n: number
    }>
    const fixedByDay = new Map(fixedRows.map((row) => [row.d, row.n]))

    for (let index = 6; index >= 0; index -= 1) {
      const day = new Date(today.getTime() - index * dayMs)
      const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(
        day.getDate(),
      ).padStart(2, '0')}`
      series.push({
        date: key,
        label: `${day.getMonth() + 1}/${day.getDate()}`,
        count: fixedByDay.get(key) ?? 0,
      })
    }

    res.json({
      stats: {
        total,
        mastered,
        todo: Math.max(0, total - mastered),
        masteredRate: total ? mastered / total : 0,
        weekFixed: series.reduce((sum, point) => sum + point.count, 0),
        weekSeries: series,
      },
    })
  })
}
