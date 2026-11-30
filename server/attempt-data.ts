import { db } from './db'
import type { AttemptRow, AttemptSectionRow, SectionRow } from './paper-data'
import type { AttemptHistoryItem, SectionType, Scope } from '../shared/types'

/**
 * 作答（attempt）相关的数据访问。
 *
 * 这里只做「查出什么/写进什么」，不判断能不能做：
 * 「已结束的作答不能再改」这类规则属于路由层，
 * 「本节提交时怎么判分」属于 `attempt-submit.ts`。
 */

export function findInProgressAttempt(
  userId: string,
  paperId: string,
  scope: Scope,
): AttemptRow | undefined {
  return db
    .prepare(
      "SELECT * FROM attempts WHERE user_id = ? AND paper_id = ? AND scope = ? AND status = 'in_progress' ORDER BY started_at DESC LIMIT 1",
    )
    .get(userId, paperId, scope) as AttemptRow | undefined
}

export function insertAttempt(userId: string, paperId: string, scope: Scope): string {
  const id = crypto.randomUUID()
  db.prepare(
    `
    INSERT INTO attempts (id, user_id, paper_id, scope, status, correct_count, total_count, started_at, finished_at)
    VALUES (?, ?, ?, ?, 'in_progress', 0, 0, ?, NULL)
  `,
  ).run(id, userId, paperId, scope, new Date().toISOString())
  return id
}

/**
 * 最近 30 次作答，附带「已提交几节 / 一共几节」。
 *
 * 两条聚合都必须限定在本人 / 本页这几套卷上：早先是无条件全表 GROUP BY，
 * 用户和卷子一多，这条每次打开今日页都会跑的查询就越来越慢。
 */
export function listAttemptHistory(userId: string): AttemptHistoryItem[] {
  const rows = db
    .prepare(
      `
      SELECT a.*, p.title AS paper_title
      FROM attempts a JOIN papers p ON p.id = a.paper_id
      WHERE a.user_id = ?
      ORDER BY a.started_at DESC
      LIMIT 30
    `,
    )
    .all(userId) as Array<AttemptRow & { paper_title: string }>
  if (!rows.length) return []

  const submittedRows = db
    .prepare(
      `SELECT s.attempt_id, COUNT(*) AS n
       FROM attempt_sections s JOIN attempts a ON a.id = s.attempt_id
       WHERE a.user_id = ?
       GROUP BY s.attempt_id`,
    )
    .all(userId) as Array<{ attempt_id: string; n: number }>
  const submittedMap = new Map(submittedRows.map((row) => [row.attempt_id, row.n]))

  const paperIds = [...new Set(rows.map((row) => row.paper_id))]
  const sectionRows = db
    .prepare(
      `SELECT paper_id, COUNT(*) AS n FROM sections
       WHERE paper_id IN (${paperIds.map(() => '?').join(', ')})
       GROUP BY paper_id`,
    )
    .all(...paperIds) as Array<{ paper_id: string; n: number }>
  const sectionMap = new Map(sectionRows.map((row) => [row.paper_id, row.n]))

  return rows.map((row) => ({
    id: row.id,
    paperId: row.paper_id,
    paperTitle: row.paper_title,
    scope: row.scope,
    status: row.status,
    correctCount: row.correct_count,
    totalCount: row.total_count,
    submittedSections: submittedMap.get(row.id) ?? 0,
    sectionCount: sectionMap.get(row.paper_id) ?? 0,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  }))
}

export interface QuestionRef {
  id: number
  section_id: string
  section_type: SectionType
}

export function findQuestionInPaper(questionId: number, paperId: string): QuestionRef | undefined {
  return db
    .prepare(
      `
      SELECT q.id, q.section_id, s.type AS section_type FROM questions q
      JOIN sections s ON s.id = q.section_id
      WHERE q.id = ? AND s.paper_id = ?
    `,
    )
    .get(questionId, paperId) as QuestionRef | undefined
}

export function isSectionSubmitted(attemptId: string, sectionId: string): boolean {
  return Boolean(
    db.prepare('SELECT 1 FROM attempt_sections WHERE attempt_id = ? AND section_id = ?').get(attemptId, sectionId),
  )
}

export function findSectionSubmittedRow(attemptId: string, sectionId: string): AttemptSectionRow | undefined {
  return db
    .prepare('SELECT * FROM attempt_sections WHERE attempt_id = ? AND section_id = ?')
    .get(attemptId, sectionId) as AttemptSectionRow | undefined
}

export function saveAnswer(
  attemptId: string,
  questionId: number,
  input: { selected: string | null; uncertain: string | null; timeMs: number },
): void {
  db.prepare(
    `
    INSERT INTO answers (attempt_id, question_id, selected, uncertain, is_correct, time_ms, checked_at)
    VALUES (?, ?, ?, ?, NULL, ?, NULL)
    ON CONFLICT (attempt_id, question_id) DO UPDATE SET
      selected = excluded.selected,
      uncertain = excluded.uncertain,
      -- 提交本节时前端会补发一遍全节答案（不带计时），这里取较大值，
      -- 否则「已累计 42 秒」会被一次补发覆盖成 0。
      time_ms = MAX(answers.time_ms, excluded.time_ms)
  `,
  ).run(attemptId, questionId, input.selected, input.uncertain, input.timeMs)
}

/** 主观题小节（writing / translation），其它类型不算。 */
export function findSubjectiveSection(sectionId: string, paperId: string): SectionRow | undefined {
  return db
    .prepare("SELECT * FROM sections WHERE id = ? AND paper_id = ? AND type IN ('writing', 'translation')")
    .get(sectionId, paperId) as SectionRow | undefined
}

export function findPaperSection(sectionId: string, paperId: string): SectionRow | undefined {
  return db.prepare('SELECT * FROM sections WHERE id = ? AND paper_id = ?').get(sectionId, paperId) as
    | SectionRow
    | undefined
}

export function countWords(content: string): number {
  return (content.match(/[A-Za-z]+(?:['-][A-Za-z]+)*/g) || []).length
}

export function saveResponse(
  attemptId: string,
  sectionId: string,
  content: string,
  wordCount: number,
): string {
  const now = new Date().toISOString()
  db.prepare(
    `
    INSERT INTO responses (attempt_id, section_id, content, word_count, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (attempt_id, section_id) DO UPDATE SET
      content = excluded.content,
      word_count = excluded.word_count,
      updated_at = excluded.updated_at
  `,
  ).run(attemptId, sectionId, content, wordCount, now)
  return now
}

export function saveSelfAssessment(attemptId: string, sectionId: string, payload: unknown): string {
  const now = new Date().toISOString()
  db.prepare(
    `
    INSERT INTO responses (attempt_id, section_id, content, word_count, self_json, updated_at)
    VALUES (?, ?, '', 0, ?, ?)
    ON CONFLICT (attempt_id, section_id) DO UPDATE SET
      self_json = excluded.self_json,
      updated_at = excluded.updated_at
  `,
  ).run(attemptId, sectionId, JSON.stringify(payload), now)
  return now
}
