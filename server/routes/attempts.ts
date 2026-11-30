import { Router } from 'express'
import { z } from 'zod'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'
import { HttpError, notFound } from '../http'
import { scopeSchema, sectionTypes } from '../scopes'
import { isSelectionCorrect } from '../scoring'
import {
  buildAttemptDetail,
  finishIfComplete,
  getAnswers,
  getAttempt,
  getPaper,
  getQuestions,
  getSectionsForScope,
  resultSummary,
  type AttemptRow,
  type AttemptSectionRow,
  type SectionRow,
} from '../paper-data'
import type { AttemptHistoryItem, SectionType } from '../../shared/types'

const answerSchema = z.object({
  selected: z.string().regex(/^[A-P]$/).nullable().default(null),
  uncertain: z.string().regex(/^[A-P]$/).nullable().default(null),
  timeMs: z.number().int().min(0).max(30 * 60 * 1000).default(0),
})

const responseSchema = z.object({
  content: z.string().max(30000).default(''),
})

const createAttemptSchema = z.object({
  paperId: z.string().trim().min(1),
  scope: scopeSchema(),
})

export const attemptsRouter = Router()
attemptsRouter.use(requireUser)

attemptsRouter.post('/', (req, res) => {
  const user = currentUser(res)
  const input = createAttemptSchema.parse(req.body)
  getPaper(input.paperId)
  const sections = getSectionsForScope(input.paperId, input.scope)
  if (!sections.length) throw new HttpError(400, 'NO_SECTIONS', '这份试卷没有该分类内容')
  const existing = db
    .prepare(
      "SELECT * FROM attempts WHERE user_id = ? AND paper_id = ? AND scope = ? AND status = 'in_progress' ORDER BY started_at DESC LIMIT 1",
    )
    .get(user.id, input.paperId, input.scope) as AttemptRow | undefined
  if (existing) {
    res.json({ attemptId: existing.id, resumed: true })
    return
  }
  const id = crypto.randomUUID()
  db.prepare(`
    INSERT INTO attempts (id, user_id, paper_id, scope, status, correct_count, total_count, started_at, finished_at)
    VALUES (?, ?, ?, ?, 'in_progress', 0, 0, ?, NULL)
  `).run(id, user.id, input.paperId, input.scope, new Date().toISOString())
  res.status(201).json({ attemptId: id, resumed: false })
})

attemptsRouter.get('/', (req, res) => {
  const user = currentUser(res)
  const rows = db
    .prepare(`
      SELECT a.*, p.title AS paper_title
      FROM attempts a JOIN papers p ON p.id = a.paper_id
      WHERE a.user_id = ?
      ORDER BY a.started_at DESC
      LIMIT 30
    `)
    .all(user.id) as Array<AttemptRow & { paper_title: string }>
  // 「继续上次」需要知道停在哪一节：光有 status 只能告诉用户「没做完」。
  // 两条聚合都必须限定在本人 / 本页这几套卷上：原来是无条件全表 GROUP BY，
  // 用户越多、试卷越多，这条 GET /attempts 就越慢，而它每次打开今日页都会跑。
  const submittedRows = db
    .prepare(
      `SELECT s.attempt_id, COUNT(*) AS n
       FROM attempt_sections s JOIN attempts a ON a.id = s.attempt_id
       WHERE a.user_id = ?
       GROUP BY s.attempt_id`,
    )
    .all(user.id) as Array<{ attempt_id: string; n: number }>
  const submittedMap = new Map(submittedRows.map((row) => [row.attempt_id, row.n]))
  const paperIds = [...new Set(rows.map((row) => row.paper_id))]
  const sectionRows = paperIds.length
    ? (db
        .prepare(
          `SELECT paper_id, COUNT(*) AS n FROM sections
           WHERE paper_id IN (${paperIds.map(() => '?').join(', ')})
           GROUP BY paper_id`,
        )
        .all(...paperIds) as Array<{ paper_id: string; n: number }>)
    : []
  const sectionMap = new Map(sectionRows.map((row) => [row.paper_id, row.n]))
  const items: AttemptHistoryItem[] = rows.map((row) => ({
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
  res.json({ items })
})

attemptsRouter.get('/:id/result', (req, res) => {
  const user = currentUser(res)
  const attempt = getAttempt(req.params.id, user.id)
  res.json({ result: resultSummary(attempt) })
})

attemptsRouter.get('/:id', (req, res) => {
  const user = currentUser(res)
  const attempt = getAttempt(req.params.id, user.id)
  res.json({ attempt: buildAttemptDetail(attempt) })
})

attemptsRouter.put('/:id/answers/:questionId', (req, res) => {
  const user = currentUser(res)
  const attempt = getAttempt(req.params.id, user.id)
  if (attempt.status === 'finished') {
    throw new HttpError(409, 'ATTEMPT_FINISHED', '本次作答已经结束')
  }
  const questionId = Number(req.params.questionId)
  if (!Number.isInteger(questionId)) throw new HttpError(400, 'BAD_REQUEST', '题目 ID 不正确')
  const input = answerSchema.parse(req.body)

  const question = db
    .prepare(`
      SELECT q.id, q.section_id, s.type AS section_type FROM questions q
      JOIN sections s ON s.id = q.section_id
      WHERE q.id = ? AND s.paper_id = ?
    `)
    .get(questionId, attempt.paper_id) as
    | { id: number; section_id: string; section_type: SectionType }
    | undefined
  if (!question) notFound('题目不属于这份试卷')
  // 只校验「属于本卷」不够：本次作答若只做了阅读，就不能顺手把听力节的题写进去。
  if (!sectionTypes(attempt.scope).includes(question.section_type)) {
    throw new HttpError(400, 'OUT_OF_SCOPE', '这道题不在本次作答的题型范围内')
  }

  const submitted = db
    .prepare('SELECT 1 FROM attempt_sections WHERE attempt_id = ? AND section_id = ?')
    .get(attempt.id, question.section_id)
  if (submitted) throw new HttpError(409, 'SECTION_SUBMITTED', '本节已经提交，不能再修改')

  if (input.uncertain && input.uncertain !== input.selected) {
    throw new HttpError(400, 'BAD_REQUEST', '不确定标记必须跟随当前选中的选项')
  }

  db.prepare(`
    INSERT INTO answers (attempt_id, question_id, selected, uncertain, is_correct, time_ms, checked_at)
    VALUES (?, ?, ?, ?, NULL, ?, NULL)
    ON CONFLICT (attempt_id, question_id) DO UPDATE SET
      selected = excluded.selected,
      uncertain = excluded.uncertain,
      -- 提交本节时前端会补发一遍全节答案（不带计时），这里取较大值，
      -- 否则「已累计 42 秒」会被一次补发覆盖成 0。
      time_ms = MAX(answers.time_ms, excluded.time_ms)
  `).run(attempt.id, questionId, input.selected, input.uncertain, input.timeMs)

  res.json({ saved: true, selected: input.selected, uncertain: input.uncertain })
})

attemptsRouter.put('/:id/sections/:sectionId/response', (req, res) => {
  const user = currentUser(res)
  const attempt = getAttempt(req.params.id, user.id)
  if (attempt.status === 'finished') throw new HttpError(409, 'ATTEMPT_FINISHED', '本次作答已经结束')
  const input = responseSchema.parse(req.body)
  const section = db
    .prepare("SELECT * FROM sections WHERE id = ? AND paper_id = ? AND type IN ('writing', 'translation')")
    .get(req.params.sectionId, attempt.paper_id) as SectionRow | undefined
  if (!section) notFound('主观题小节不存在')
  if (!sectionTypes(attempt.scope).includes(section.type as SectionType)) {
    throw new HttpError(400, 'OUT_OF_SCOPE', '这一节不在本次作答的题型范围内')
  }
  const submitted = db
    .prepare('SELECT 1 FROM attempt_sections WHERE attempt_id = ? AND section_id = ?')
    .get(attempt.id, section.id)
  if (submitted) throw new HttpError(409, 'SECTION_SUBMITTED', '本节已经提交，不能再修改')
  const wordCount = (input.content.match(/[A-Za-z]+(?:['-][A-Za-z]+)*/g) || []).length
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO responses (attempt_id, section_id, content, word_count, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (attempt_id, section_id) DO UPDATE SET
      content = excluded.content,
      word_count = excluded.word_count,
      updated_at = excluded.updated_at
  `).run(attempt.id, section.id, input.content, wordCount, now)
  res.json({ saved: true, content: input.content, wordCount, updatedAt: now })
})

const selfAssessmentSchema = z.object({
  scores: z.record(z.number().int().min(1).max(5)),
  note: z.string().max(500).default(''),
})

attemptsRouter.put('/:id/sections/:sectionId/self-assessment', (req, res) => {
  const user = currentUser(res)
  const attempt = getAttempt(req.params.id, user.id)
  const input = selfAssessmentSchema.parse(req.body)
  const section = db
    .prepare("SELECT * FROM sections WHERE id = ? AND paper_id = ? AND type IN ('writing', 'translation')")
    .get(req.params.sectionId, attempt.paper_id) as SectionRow | undefined
  if (!section) notFound('主观题小节不存在')
  const submitted = db
    .prepare('SELECT 1 FROM attempt_sections WHERE attempt_id = ? AND section_id = ?')
    .get(attempt.id, section.id)
  if (!submitted) throw new HttpError(409, 'SECTION_NOT_SUBMITTED', '提交后才能自评')
  const now = new Date().toISOString()
  const saved = JSON.stringify(input)
  db.prepare(`
    INSERT INTO responses (attempt_id, section_id, content, word_count, self_json, updated_at)
    VALUES (?, ?, '', 0, ?, ?)
    ON CONFLICT (attempt_id, section_id) DO UPDATE SET
      self_json = excluded.self_json,
      updated_at = excluded.updated_at
  `).run(attempt.id, section.id, saved, now)
  res.json({ selfAssessment: { ...input, updatedAt: now } })
})

attemptsRouter.post('/:id/sections/:sectionId/submit', (req, res) => {
  const user = currentUser(res)
  const attempt = getAttempt(req.params.id, user.id)
  const section = db
    .prepare('SELECT * FROM sections WHERE id = ? AND paper_id = ?')
    .get(req.params.sectionId, attempt.paper_id) as SectionRow | undefined
  if (!section) notFound('本节不属于这份试卷')
  const types = sectionTypes(attempt.scope)
  if (!types.includes(section.type)) throw new HttpError(400, 'BAD_SECTION', '本节不属于本次作答范围')

  const already = db
    .prepare('SELECT * FROM attempt_sections WHERE attempt_id = ? AND section_id = ?')
    .get(attempt.id, section.id) as AttemptSectionRow | undefined
  if (!already) {
    if (attempt.status === 'finished') {
      throw new HttpError(409, 'ATTEMPT_FINISHED', '本次作答已经结束')
    }
    const now = new Date().toISOString()
    if (section.type === 'writing' || section.type === 'translation') {
      db.transaction(() => {
        db.prepare(`
          INSERT OR IGNORE INTO responses (attempt_id, section_id, content, word_count, updated_at)
          VALUES (?, ?, '', 0, ?)
        `).run(attempt.id, section.id, now)
        db.prepare(`
          INSERT INTO attempt_sections (attempt_id, section_id, submitted_at, correct_count, total_count)
          VALUES (?, ?, ?, 0, 0)
        `).run(attempt.id, section.id, now)
      })()
    } else {
      const questions = getQuestions(section.id)
      const answers = getAnswers(attempt.id)
      let correctCount = 0
      db.transaction(() => {
        for (const question of questions) {
          const answer = answers.get(question.id)
          const selected = answer?.selected ?? null
          const uncertain = answer?.uncertain ?? null
          const isCorrect = isSelectionCorrect(selected, question.answer)
          if (isCorrect) correctCount += 1
          db.prepare(`
            INSERT INTO answers (attempt_id, question_id, selected, uncertain, is_correct, time_ms, checked_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (attempt_id, question_id) DO UPDATE SET
              is_correct = excluded.is_correct,
              checked_at = excluded.checked_at
          `).run(
            attempt.id,
            question.id,
            selected,
            uncertain,
            isCorrect ? 1 : 0,
            answer?.time_ms ?? 0,
            now,
          )
        }
        db.prepare(`
          INSERT INTO attempt_sections (attempt_id, section_id, submitted_at, correct_count, total_count)
          VALUES (?, ?, ?, ?, ?)
        `).run(attempt.id, section.id, now, correctCount, questions.length)
      })()
    }
  }

  const refreshed = getAttempt(attempt.id, user.id)
  finishIfComplete(refreshed)
  const detail = buildAttemptDetail(getAttempt(attempt.id, user.id))
  const resultSection = detail.sections.find((item) => item.id === section.id)
  res.json({ section: resultSection })
})

attemptsRouter.post('/:id/finish', (req, res) => {
  const user = currentUser(res)
  const attempt = getAttempt(req.params.id, user.id)
  finishIfComplete(attempt)
  const refreshed = getAttempt(req.params.id, user.id)
  if (refreshed.status !== 'finished') {
    throw new HttpError(400, 'SECTIONS_REMAIN', '还有小节未提交')
  }
  res.json({ result: resultSummary(refreshed) })
})
