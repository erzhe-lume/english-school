import { Router } from 'express'
import { z } from 'zod'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'
import { notFound } from '../http'
import { listPaperGroups } from '../paper-groups'
import { SCOPE_DURATION, placeholders, scopeSchema, sectionTypes } from '../scopes'
import {
  attemptBrief,
  getPaper,
  getQuestions,
  getSectionsForScope,
  latestAttempt,
  type AttemptRow,
  type PaperRow,
} from '../paper-data'
import type { PaperDetail } from '../../shared/types'

export const papersRouter = Router()
papersRouter.use(requireUser)

papersRouter.get('/', (req, res) => {
  const user = currentUser(res)
  const scope = scopeSchema().parse(req.query.scope)
  const types = sectionTypes(scope)
  const marks = placeholders(types.length)
  const papers = db
    .prepare(`
      SELECT DISTINCT p.* FROM papers p
      JOIN sections s ON s.paper_id = p.id
      WHERE s.type IN (${marks})
      ORDER BY p.order_no ASC
    `)
    .all(...types) as PaperRow[]

  // 列表页曾经是「每卷 6–8 次查询」的 N+1（32 卷 ≈ 200 次同步 SQLite 调用，
  // 实测 p95 400–500ms）。这里改成三条聚合查询 + 一次方法，结果完全一致。
  const sectionStats = new Map(
    (
      db
        .prepare(`
          SELECT s.paper_id AS paperId,
                 COUNT(*) AS sectionCount,
                 SUM(CASE WHEN s.type = 'listening' THEN 1 ELSE 0 END) AS listeningCount,
                 SUM(CASE WHEN s.type = 'listening' AND s.audio_file IS NOT NULL AND s.audio_file <> ''
                          THEN 1 ELSE 0 END) AS audioCount
          FROM sections s
          WHERE s.type IN (${marks})
          GROUP BY s.paper_id
        `)
        .all(...types) as Array<{
        paperId: string
        sectionCount: number
        listeningCount: number
        audioCount: number
      }>
    ).map((row) => [row.paperId, row]),
  )

  const questionStats = new Map(
    (
      db
        .prepare(`
          SELECT s.paper_id AS paperId, COUNT(q.id) AS questionCount
          FROM sections s
          JOIN questions q ON q.section_id = s.id
          WHERE s.type IN (${marks})
            AND s.type NOT IN ('writing', 'translation')
          GROUP BY s.paper_id
        `)
        .all(...types) as Array<{ paperId: string; questionCount: number }>
    ).map((row) => [row.paperId, row.questionCount]),
  )

  const attemptRows = db
    .prepare(`
      SELECT * FROM (
        SELECT a.*, ROW_NUMBER() OVER (PARTITION BY a.paper_id ORDER BY a.started_at DESC) AS rn
        FROM attempts a
        WHERE a.user_id = ? AND a.scope = ?
      ) WHERE rn = 1
    `)
    .all(user.id, scope) as AttemptRow[]
  const attemptByPaper = new Map(attemptRows.map((row) => [row.paper_id, row]))
  const attemptSummaries = new Map<
    string,
    { correct: number; total: number; submitted: number }
  >()
  if (attemptRows.length) {
    const ids = attemptRows.map((row) => row.id)
    const rows = db
      .prepare(`
        SELECT attempt_id AS attemptId,
               COALESCE(SUM(correct_count), 0) AS correct,
               COALESCE(SUM(total_count), 0) AS total,
               COUNT(*) AS submitted
        FROM attempt_sections
        WHERE attempt_id IN (${ids.map(() => '?').join(', ')})
        GROUP BY attempt_id
      `)
      .all(...ids) as Array<{
      attemptId: string
      correct: number
      total: number
      submitted: number
    }>
    for (const row of rows) attemptSummaries.set(row.attemptId, row)
  }

  const items = papers.map((paper) => {
    const stats = sectionStats.get(paper.id)
    const attempt = attemptByPaper.get(paper.id) ?? null
    const summary = attempt ? attemptSummaries.get(attempt.id) : undefined
    return {
      id: paper.id,
      title: paper.title,
      level: paper.level,
      sourceNote: paper.source_note,
      durationMin: SCOPE_DURATION[scope],
      questionCount: questionStats.get(paper.id) ?? 0,
      sectionCount: stats?.sectionCount ?? 0,
      hasListening: (stats?.listeningCount ?? 0) > 0,
      hasAudio: (stats?.audioCount ?? 0) > 0,
      lastAttempt: attempt
        ? {
            id: attempt.id,
            status: attempt.status,
            correctCount:
              attempt.status === 'finished' ? attempt.correct_count : (summary?.correct ?? 0),
            totalCount: attempt.status === 'finished' ? attempt.total_count : (summary?.total ?? 0),
            submittedSections: summary?.submitted ?? 0,
            sectionCount: stats?.sectionCount ?? 0,
            startedAt: attempt.started_at,
            finishedAt: attempt.finished_at,
          }
        : null,
    }
  })
  res.json({ items })
})

/** 组卷视图：一场考试一套算一个单元，带上「缺哪种题型」。 */
papersRouter.get('/groups', (req, res) => {
  const level = z.enum(['cet4', 'cet6', 'all']).catch('all').parse(req.query.level)
  const groups = listPaperGroups(level)
  res.json({
    groups,
    total: groups.length,
    complete: groups.filter((group) => group.complete).length,
  })
})

papersRouter.get('/:id', (req, res) => {
  const user = currentUser(res)
  const scope = scopeSchema().parse(req.query.scope)
  const paper = getPaper(req.params.id)
  const sections = getSectionsForScope(paper.id, scope)
  if (!sections.length) notFound('这份试卷没有该分类内容')
  const sectionInfos = sections.map((section) => ({
    id: section.id,
    orderNo: section.order_no,
    type: section.type,
    title: section.title,
    passageTitle: section.passage_title,
    passage: section.passage,
    instructions: section.instructions,
    durationMin: section.duration_min,
    questionCount: section.type === 'writing' || section.type === 'translation'
      ? 0
      : getQuestions(section.id).length,
  }))
  const attempt = latestAttempt(user.id, paper.id, scope)
  const detail: PaperDetail = {
    id: paper.id,
    title: paper.title,
    level: paper.level,
    sourceNote: paper.source_note,
    durationMin: SCOPE_DURATION[scope],
    questionCount: sectionInfos.reduce((sum, section) => sum + section.questionCount, 0),
    sectionCount: sectionInfos.length,
    hasListening: sections.some((section) => section.type === 'listening'),
    hasAudio: sections.some((section) => section.type === 'listening' && section.audio_file),
    sections: sectionInfos,
    lastAttempt: attempt ? attemptBrief(attempt) : null,
  }
  res.json({ paper: detail })
})
