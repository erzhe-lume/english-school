import type { Router } from 'express'

import { currentUser } from '../auth'
import { db } from '../db'
import { badRequest } from '../http'
import { signMediaFile } from '../media-sign'
import { openText } from '../secret-box'
import { listQuery, type UnitRow } from '../mistakes-shared'
import type { MistakeUnit, MistakeUnitQuestion } from '../../shared/types'

/**
 * 错题复习册：按「可复习单元」（= 小节）聚合，而不是一条条孤立的错题。
 * 听力一节 = 一份音频 + 题号目录；阅读一节 = 一篇原文 + 题号目录 ——
 * 这样错题列表才像复习册，点进去能「整篇重做」，而不是零散刷十道。
 */
export function registerMistakesUnits(router: Router): void {
  router.get('/units', (req, res) => {
    const user = currentUser(res)
    const query = listQuery.parse(req.query)
    const rows = db
      .prepare(
        `
        SELECT at.paper_id, p.title AS paper_title,
               q.section_id, s.title AS section_title, s.type AS section_type,
               s.passage, s.passage_title, s.paragraphs_json, s.audio_file,
               q.id AS question_id, q.no, q.stem, q.answer AS correct_answer,
               a.selected, a.checked_at, m.retry_count, m.mastered_at,
               m.note, m.favorited_at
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
        LIMIT 1200
      `,
      )
      .all(user.id, query.q ?? null, query.q ?? null) as UnitRow[]

    const units = new Map<string, MistakeUnit>()
    const seen = new Set<number>()
    for (const row of rows) {
      if (seen.has(row.question_id)) continue
      seen.add(row.question_id)
      const mastered = Boolean(row.mastered_at)
      if (query.type && query.type !== 'all' && row.section_type !== query.type) continue
      if (query.paper && row.paper_id !== query.paper) continue
      if (query.status === 'todo' && mastered) continue
      if (query.status === 'mastered' && !mastered) continue
      if (query.status === 'favorited' && !row.favorited_at) continue

      let unit = units.get(row.section_id)
      if (!unit) {
        let paragraphs: MistakeUnit['paragraphs'] = []
        try {
          paragraphs = JSON.parse(row.paragraphs_json || '[]') as MistakeUnit['paragraphs']
        } catch {
          paragraphs = []
        }
        unit = {
          sectionId: row.section_id,
          sectionType: row.section_type,
          sectionTitle: row.section_title,
          paperId: row.paper_id,
          paperTitle: row.paper_title,
          passageTitle: row.passage_title || '',
          passage: row.passage || '',
          paragraphs,
          audioUrl: row.audio_file ? signMediaFile(row.audio_file, user.id).path : '',
          total: 0,
          todo: 0,
          mastered: 0,
          masteredRate: 0,
          questions: [],
        }
        units.set(row.section_id, unit)
      }
      const question: MistakeUnitQuestion = {
        questionId: row.question_id,
        no: row.no,
        stem: row.stem,
        selected: row.selected,
        correctAnswer: row.correct_answer,
        mastered,
        retryCount: row.retry_count ?? 0,
        note: openText(row.note ?? ''),
        favorited: Boolean(row.favorited_at),
      }
      unit.questions.push(question)
      unit.total += 1
      if (mastered) unit.mastered += 1
      else unit.todo += 1
    }

    const list = [...units.values()]
      .map((unit) => ({
        ...unit,
        // 只此一种量纲：0–1 小数，渲染时再乘 100。别学「有时是 0–1、有时是 0–100」。
        masteredRate: unit.total ? unit.mastered / unit.total : 0,
        questions: unit.questions.sort((a, b) => a.no - b.no),
      }))
      .sort((a, b) => b.todo - a.todo || b.total - a.total)
    res.json({ units: list.slice(0, 60), total: list.length })
  })

  /**
   * 整篇错题一次标记为已掌握。
   *
   * 复习册里一张卡就是一篇：听力错 19 道、回头整套重听完，再一题一题点「掌握」
   * 只是形式主义；这里一次写完整篇，`retry_count` 不动（它记的是真正订正过几次）。
   */
  router.post('/units/:sectionId/mastered', (req, res) => {
    const user = currentUser(res)
    const sectionId = String(req.params.sectionId || '').trim()
    if (!sectionId) badRequest('小节 id 不能为空')

    const rows = db
      .prepare(
        `
        SELECT DISTINCT q.id AS question_id
        FROM answers a
        JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
        JOIN questions q ON q.id = a.question_id
        LEFT JOIN mistake_marks m ON m.question_id = q.id AND m.user_id = at.user_id
        WHERE a.checked_at IS NOT NULL
          AND a.is_correct = 0
          AND a.selected IS NOT NULL
          AND q.section_id = ?
          AND m.mastered_at IS NULL
      `,
      )
      .all(user.id, sectionId) as Array<{ question_id: number }>

    const now = new Date().toISOString()
    const mark = db.prepare(
      `
      INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, mastered_at, updated_at)
      VALUES (?, ?, 0, 'skipped', ?, ?)
      ON CONFLICT (user_id, question_id) DO UPDATE SET
        mastered_at = excluded.mastered_at,
        updated_at = excluded.updated_at
    `,
    )
    const run = db.transaction((ids: number[]) => {
      for (const id of ids) mark.run(user.id, id, now, now)
    })
    run(rows.map((row) => row.question_id))

    res.json({ mastered: rows.length, sectionId })
  })
}
