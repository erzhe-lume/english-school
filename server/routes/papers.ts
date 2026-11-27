import { Router } from 'express'
import { z } from 'zod'
import { db } from '../db'
import { currentUser, requireUser } from '../auth'
import { HttpError, notFound } from '../http'
import { SCOPE_DURATION, SCOPE_TYPES, isScope, placeholders, sectionTypes } from '../scopes'
import { isSelectionCorrect, normalizeOption, tallyQuadrants, type QuadrantTally } from '../scoring'
import type {
  AttemptBrief,
  AttemptDetail,
  AttemptHistoryItem,
  OptionId,
  PaperDetail,
  QuestionPractice,
  ResultSummary,
  Scope,
  SectionPractice,
  SectionType,
} from '../../shared/types'

interface PaperRow {
  id: string
  title: string
  level: 'cet4' | 'cet6'
  source_note: string
  duration_min: number
  order_no: number
}

interface SectionRow {
  id: string
  paper_id: string
  order_no: number
  title: string
  passage_title: string
  passage: string
  translation: string
  paragraphs_json: string
  instructions: string
  type: SectionType
  audio_file: string
  duration_min: number
  meta_json: string
}

interface QuestionRow {
  id: number
  section_id: string
  order_no: number
  no: number
  stem: string
  options_json: string
  answer: string
  explanation_json: string
  key_words_json: string
  group_label: string
}

interface AttemptRow {
  id: string
  user_id: string
  paper_id: string
  scope: Scope
  status: 'in_progress' | 'finished'
  correct_count: number
  total_count: number
  started_at: string
  finished_at: string | null
}

interface AnswerRow {
  question_id: number
  selected: string | null
  uncertain: string | null
  is_correct: number | null
  time_ms: number
  checked_at: string | null
}

interface AttemptSectionRow {
  section_id: string
  submitted_at: string
  correct_count: number
  total_count: number
}

interface ResponseRow {
  section_id: string
  content: string
  word_count: number
  self_json: string
  updated_at: string
}

// 答案解析/选项/关键词都是历史导入的文本列：一行脏 JSON 不该让整卷 500。
// 与 sectionParagraphs / parseSelfAssessment 保持同一处理口径：坏数据退回空值。
function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    const parsed = JSON.parse(raw) as T
    return parsed ?? fallback
  } catch {
    return fallback
  }
}

function optionId(value: string | null | undefined): OptionId | null {
  // 归一化逻辑（去空格、转大写、A–P 白名单）在 server/scoring.ts，单测覆盖。
  return normalizeOption(value) as OptionId | null
}

function getPaper(paperId: string): PaperRow {
  const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(paperId) as PaperRow | undefined
  if (!paper) notFound('试卷不存在')
  return paper
}

function getSectionsForScope(paperId: string, scope: Scope): SectionRow[] {
  const types = sectionTypes(scope)
  const marks = placeholders(types.length)
  return db
    .prepare(
      `SELECT * FROM sections WHERE paper_id = ? AND type IN (${marks}) ORDER BY order_no ASC`,
    )
    .all(paperId, ...types) as SectionRow[]
}

function getQuestions(sectionId: string): QuestionRow[] {
  return db
    .prepare('SELECT * FROM questions WHERE section_id = ? ORDER BY order_no ASC')
    .all(sectionId) as QuestionRow[]
}

function getAttempt(attemptId: string, userId: string): AttemptRow {
  const attempt = db
    .prepare('SELECT * FROM attempts WHERE id = ? AND user_id = ?')
    .get(attemptId, userId) as AttemptRow | undefined
  if (!attempt) notFound('作答记录不存在')
  return attempt
}

function getAttemptSections(attemptId: string): Map<string, AttemptSectionRow> {
  const rows = db
    .prepare('SELECT * FROM attempt_sections WHERE attempt_id = ?')
    .all(attemptId) as AttemptSectionRow[]
  return new Map(rows.map((row) => [row.section_id, row]))
}

function getAnswers(attemptId: string): Map<number, AnswerRow> {
  const rows = db
    .prepare(
      'SELECT question_id, selected, uncertain, is_correct, time_ms, checked_at FROM answers WHERE attempt_id = ?',
    )
    .all(attemptId) as AnswerRow[]
  return new Map(rows.map((row) => [row.question_id, row]))
}

function getResponses(attemptId: string): Map<string, ResponseRow> {
  const rows = db
    .prepare('SELECT section_id, content, word_count, self_json, updated_at FROM responses WHERE attempt_id = ?')
    .all(attemptId) as ResponseRow[]
  return new Map(rows.map((row) => [row.section_id, row]))
}

function countScopeSections(paperId: string, scope: Scope): number {
  const types = sectionTypes(scope)
  const marks = placeholders(types.length)
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM sections WHERE paper_id = ? AND type IN (${marks})`,
      )
      .get(paperId, ...types) as { n: number }
  ).n
}

function attemptBrief(attempt: AttemptRow): AttemptBrief {
  const summary = db
    .prepare(`
      SELECT COALESCE(SUM(correct_count), 0) AS correct,
             COALESCE(SUM(total_count), 0) AS total,
             COUNT(*) AS submitted
      FROM attempt_sections WHERE attempt_id = ?
    `)
    .get(attempt.id) as { correct: number; total: number; submitted: number }
  return {
    id: attempt.id,
    status: attempt.status,
    correctCount: attempt.status === 'finished' ? attempt.correct_count : summary.correct,
    totalCount: attempt.status === 'finished' ? attempt.total_count : summary.total,
    submittedSections: summary.submitted,
    sectionCount: countScopeSections(attempt.paper_id, attempt.scope),
    startedAt: attempt.started_at,
    finishedAt: attempt.finished_at,
  }
}

function latestAttempt(userId: string, paperId: string, scope: Scope): AttemptRow | null {
  return (
    (db
      .prepare(
        'SELECT * FROM attempts WHERE user_id = ? AND paper_id = ? AND scope = ? ORDER BY started_at DESC LIMIT 1',
      )
      .get(userId, paperId, scope) as AttemptRow | undefined) ?? null
  )
}

function sectionParagraphs(section: SectionRow): Array<{ en: string; zh: string }> {
  try {
    const parsed = JSON.parse(section.paragraphs_json || '[]') as Array<{ en: string; zh: string }>
    if (Array.isArray(parsed) && parsed.length) return parsed
  } catch {
    // fallback
  }
  if (section.type !== 'reading') return []
  const english = section.passage.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)
  const chinese = (section.translation || '')
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
  return english.map((text, index) => ({ en: text, zh: chinese[index] || '' }))
}

function buildQuestion(
  row: QuestionRow,
  answer: AnswerRow | undefined,
  checked: boolean,
): QuestionPractice {
  const base: QuestionPractice = {
    id: row.id,
    no: row.no,
    stem: row.stem,
    options: parseJson<QuestionPractice['options']>(row.options_json, []),
    groupLabel: row.group_label || '',
    selected: optionId(answer?.selected),
    uncertain: optionId(answer?.uncertain),
    checked,
    isCorrect: checked ? Boolean(answer?.is_correct) : null,
    timeMs: answer?.time_ms ?? 0,
  }
  if (!checked) return base
  return {
    ...base,
    correctAnswer: row.answer as OptionId,
    explanation: parseJson<QuestionPractice['explanation'] | undefined>(row.explanation_json, undefined),
    keyWords: parseJson<string[]>(row.key_words_json, []),
  }
}

function parseSelfAssessment(response: ResponseRow | undefined): SectionPractice['selfAssessment'] {
  if (!response?.self_json) return null
  try {
    const parsed = JSON.parse(response.self_json) as { scores?: Record<string, number>; note?: string }
    if (!parsed.scores || typeof parsed.scores !== 'object') return null
    return {
      scores: parsed.scores,
      note: parsed.note || '',
      updatedAt: response.updated_at,
    }
  } catch {
    return null
  }
}

function buildSection(
  section: SectionRow,
  answerMap: Map<number, AnswerRow>,
  submittedMap: Map<string, AttemptSectionRow>,
  responseMap: Map<string, ResponseRow>,
): SectionPractice {
  const submittedRow = submittedMap.get(section.id)
  const submitted = Boolean(submittedRow)
  const questions = getQuestions(section.id).map((question) =>
    buildQuestion(question, answerMap.get(question.id), submitted),
  )
  const response = responseMap.get(section.id)
  let meta: SectionPractice['meta'] = {}
  try {
    meta = JSON.parse(section.meta_json || '{}') as SectionPractice['meta']
  } catch {
    meta = {}
  }
  return {
    id: section.id,
    orderNo: section.order_no,
    type: section.type,
    title: section.title,
    passageTitle: section.passage_title,
    passage: section.passage,
    paragraphs: sectionParagraphs(section),
    translation: section.translation,
    instructions: section.instructions,
    audioFile: section.audio_file || '',
    durationMin: section.duration_min || SCOPE_DURATION.reading,
    meta,
    submitted,
    correctCount: submittedRow?.correct_count ?? 0,
    totalCount: submittedRow?.total_count ?? (section.type === 'writing' || section.type === 'translation' ? 0 : questions.length),
    questions,
    response: response?.content,
    wordCount: response?.word_count ?? 0,
    selfAssessment: parseSelfAssessment(response),
  }
}

function buildAttemptDetail(attempt: AttemptRow): AttemptDetail {
  const paper = getPaper(attempt.paper_id)
  const sections = getSectionsForScope(attempt.paper_id, attempt.scope)
  const answerMap = getAnswers(attempt.id)
  const submittedMap = getAttemptSections(attempt.id)
  const responseMap = getResponses(attempt.id)
  return {
    id: attempt.id,
    paperId: paper.id,
    paperTitle: paper.title,
    level: paper.level,
    scope: attempt.scope,
    // scope 来自历史数据，脏值会让倒计时变 NaN，这里退回默认时长
    durationMin: isScope(attempt.scope) ? SCOPE_DURATION[attempt.scope] : SCOPE_DURATION.reading,
    status: attempt.status,
    startedAt: attempt.started_at,
    finishedAt: attempt.finished_at,
    sections: sections.map((section) =>
      buildSection(section, answerMap, submittedMap, responseMap),
    ),
  }
}

function sumQuadrants(sections: SectionPractice[]): QuadrantTally {
  const items = sections
    .filter((section) => section.submitted)
    .flatMap((section) =>
      section.questions.map((question) => ({
        selected: question.selected,
        uncertain: question.uncertain,
        isCorrect: question.isCorrect,
      })),
    )
  // 计数逻辑在 server/scoring.ts（tallyQuadrants），这里只负责挑出「已提交小节」的题。
  return tallyQuadrants(items)
}

function resultSummary(attempt: AttemptRow): ResultSummary {
  const detail = buildAttemptDetail(attempt)
  const { quadrants, correct, total } = sumQuadrants(detail.sections)
  return {
    attemptId: attempt.id,
    paperId: attempt.paper_id,
    paperTitle: detail.paperTitle,
    scope: attempt.scope,
    status: attempt.status,
    startedAt: attempt.started_at,
    finishedAt: attempt.finished_at,
    correctCount: correct,
    totalCount: total,
    submittedSections: detail.sections.filter((section) => section.submitted).length,
    sectionCount: detail.sections.length,
    quadrants,
    sections: detail.sections.map((section) => ({
      id: section.id,
      orderNo: section.orderNo,
      type: section.type,
      title: section.title,
      submitted: section.submitted,
      correctCount: section.correctCount,
      totalCount: section.totalCount,
      questions: section.questions,
      response: section.response,
      wordCount: section.wordCount,
      selfAssessment: section.selfAssessment,
    })),
  }
}

function finishIfComplete(attempt: AttemptRow) {
  const sectionCount = countScopeSections(attempt.paper_id, attempt.scope)
  const summary = db
    .prepare(`
      SELECT COALESCE(SUM(correct_count), 0) AS correct,
             COALESCE(SUM(total_count), 0) AS total,
             COUNT(*) AS submitted
      FROM attempt_sections WHERE attempt_id = ?
    `)
    .get(attempt.id) as { correct: number; total: number; submitted: number }
  if (summary.submitted >= sectionCount && attempt.status !== 'finished') {
    db.prepare(
      'UPDATE attempts SET status = ?, correct_count = ?, total_count = ?, finished_at = ? WHERE id = ?',
    ).run('finished', summary.correct, summary.total, new Date().toISOString(), attempt.id)
  }
}


const answerSchema = z.object({
  selected: z.string().regex(/^[A-P]$/).nullable().default(null),
  uncertain: z.string().regex(/^[A-P]$/).nullable().default(null),
  timeMs: z.number().int().min(0).max(30 * 60 * 1000).default(0),
})

const responseSchema = z.object({
  content: z.string().max(30000).default(''),
})

const SCOPE_KEYS = Object.keys(SCOPE_TYPES) as [Scope, ...Scope[]]

/** scope 的合法值只有一处定义（server/scopes.ts），这里只负责校验与默认值。 */
function scopeSchema() {
  return z.enum(SCOPE_KEYS).default('reading')
}

const createAttemptSchema = z.object({
  paperId: z.string().trim().min(1),
  scope: scopeSchema(),
})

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
  const items: AttemptHistoryItem[] = rows.map((row) => ({
    id: row.id,
    paperId: row.paper_id,
    paperTitle: row.paper_title,
    status: row.status,
    correctCount: row.correct_count,
    totalCount: row.total_count,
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
      time_ms = excluded.time_ms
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
