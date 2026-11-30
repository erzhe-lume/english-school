import { db } from './db'
import { SCOPE_DURATION, sectionTypes } from './scopes'
import { placeholders } from './scopes'
import type { AttemptRow, PaperRow } from './paper-data'
import type { Scope, SectionType } from '../shared/types'

/**
 * 真题列表的批量读模型。
 *
 * 列表页曾经是「每卷 6–8 次查询」的 N+1（32 卷 ≈ 200 次同步 SQLite 调用，
 * 实测 p95 400–500ms）。这里改成固定的几条聚合查询：
 * 1 次取卷子 + 1 次取每卷的节数与音频数 + 1 次取每卷客观题数 +
 * 1 次取本人每卷最近一次作答 + 1 次取这些作答的小节汇总。
 */

export interface PaperListItem {
  id: string
  title: string
  level: string
  sourceNote: string
  durationMin: number
  questionCount: number
  sectionCount: number
  hasListening: boolean
  hasAudio: boolean
  lastAttempt: {
    id: string
    status: string
    correctCount: number
    totalCount: number
    submittedSections: number
    sectionCount: number
    startedAt: string
    finishedAt: string | null
  } | null
}

export function listPapers(userId: string, scope: Scope): PaperListItem[] {
  const types: SectionType[] = sectionTypes(scope)
  const marks = placeholders(types.length)

  const papers = db
    .prepare(
      `
      SELECT DISTINCT p.* FROM papers p
      JOIN sections s ON s.paper_id = p.id
      WHERE s.type IN (${marks})
      ORDER BY p.order_no ASC
    `,
    )
    .all(...types) as PaperRow[]

  const sectionStats = new Map(
    (
      db
        .prepare(
          `
          SELECT s.paper_id AS paperId,
                 COUNT(*) AS sectionCount,
                 SUM(CASE WHEN s.type = 'listening' THEN 1 ELSE 0 END) AS listeningCount,
                 SUM(CASE WHEN s.type = 'listening' AND s.audio_file IS NOT NULL AND s.audio_file <> ''
                          THEN 1 ELSE 0 END) AS audioCount
          FROM sections s
          WHERE s.type IN (${marks})
          GROUP BY s.paper_id
        `,
        )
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
        .prepare(
          `
          SELECT s.paper_id AS paperId, COUNT(q.id) AS questionCount
          FROM sections s
          JOIN questions q ON q.section_id = s.id
          WHERE s.type IN (${marks})
            AND s.type NOT IN ('writing', 'translation')
          GROUP BY s.paper_id
        `,
        )
        .all(...types) as Array<{ paperId: string; questionCount: number }>
    ).map((row) => [row.paperId, row.questionCount]),
  )

  const attemptRows = db
    .prepare(
      `
      SELECT * FROM (
        SELECT a.*, ROW_NUMBER() OVER (PARTITION BY a.paper_id ORDER BY a.started_at DESC) AS rn
        FROM attempts a
        WHERE a.user_id = ? AND a.scope = ?
      ) WHERE rn = 1
    `,
    )
    .all(userId, scope) as AttemptRow[]
  const attemptByPaper = new Map(attemptRows.map((row) => [row.paper_id, row]))

  const attemptSummaries = new Map<string, { correct: number; total: number; submitted: number }>()
  if (attemptRows.length) {
    const ids = attemptRows.map((row) => row.id)
    const rows = db
      .prepare(
        `
        SELECT attempt_id AS attemptId,
               COALESCE(SUM(correct_count), 0) AS correct,
               COALESCE(SUM(total_count), 0) AS total,
               COUNT(*) AS submitted
        FROM attempt_sections
        WHERE attempt_id IN (${ids.map(() => '?').join(', ')})
        GROUP BY attempt_id
      `,
      )
      .all(...ids) as Array<{ attemptId: string; correct: number; total: number; submitted: number }>
    for (const row of rows) attemptSummaries.set(row.attemptId, row)
  }

  return papers.map((paper) => {
    const stats = sectionStats.get(paper.id)
    const attempt = attemptByPaper.get(paper.id) ?? null
    const summary = attempt ? attemptSummaries.get(attempt.id) : undefined
    const sectionCount = stats?.sectionCount ?? 0
    return {
      id: paper.id,
      title: paper.title,
      level: paper.level,
      sourceNote: paper.source_note,
      durationMin: SCOPE_DURATION[scope],
      questionCount: questionStats.get(paper.id) ?? 0,
      sectionCount,
      hasListening: (stats?.listeningCount ?? 0) > 0,
      hasAudio: (stats?.audioCount ?? 0) > 0,
      lastAttempt: attempt
        ? {
            id: attempt.id,
            status: attempt.status,
            // 已结卷用库里存的总分；未结卷用各节已提交部分的合计，
            // 否则「做了三节」会显示成 0/N，看起来像没做。
            correctCount: attempt.status === 'finished' ? attempt.correct_count : (summary?.correct ?? 0),
            totalCount: attempt.status === 'finished' ? attempt.total_count : (summary?.total ?? 0),
            submittedSections: summary?.submitted ?? 0,
            sectionCount,
            startedAt: attempt.started_at,
            finishedAt: attempt.finished_at,
          }
        : null,
    }
  })
}
