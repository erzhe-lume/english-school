import { db } from './db'
import { notFound } from './http'
import { SCOPE_DURATION, isScope, placeholders, sectionTypes } from './scopes'
import { signMediaFile } from './media-sign'
import { estimateScore } from './score'
import { normalizeOption, tallyQuadrants, type QuadrantTally } from './scoring'
import type {
  AttemptBrief,
  AttemptDetail,
  OptionId,
  QuestionPractice,
  ResultSummary,
  Scope,
  SectionPractice,
  SectionType,
} from '../shared/types'

/**
 * 试卷与作答的「读模型」：所有跨路由复用的行类型、SQL 查询与组装函数都在这里。
 * 路由层只做参数校验与响应包装，不再自己拼 SQL —— 原先这些全挤在 routes/papers.ts
 * 里（762 行），列表接口的聚合、作答组装和提交逻辑互相穿插，改一处容易漏另一处。
 */


export interface PaperRow {
  id: string
  title: string
  level: 'cet4' | 'cet6'
  source_note: string
  duration_min: number
  order_no: number
}

export interface SectionRow {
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

export interface QuestionRow {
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

export interface AttemptRow {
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

export interface AnswerRow {
  question_id: number
  selected: string | null
  uncertain: string | null
  is_correct: number | null
  time_ms: number
  checked_at: string | null
}

export interface AttemptSectionRow {
  section_id: string
  submitted_at: string
  correct_count: number
  total_count: number
}

export interface ResponseRow {
  section_id: string
  content: string
  word_count: number
  self_json: string
  updated_at: string
}

// 答案解析/选项/关键词都是历史导入的文本列：一行脏 JSON 不该让整卷 500。
// 与 sectionParagraphs / parseSelfAssessment 保持同一处理口径：坏数据退回空值。
export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    const parsed = JSON.parse(raw) as T
    return parsed ?? fallback
  } catch {
    return fallback
  }
}

export function optionId(value: string | null | undefined): OptionId | null {
  // 归一化逻辑（去空格、转大写、A–P 白名单）在 server/scoring.ts，单测覆盖。
  return normalizeOption(value) as OptionId | null
}

export function getPaper(paperId: string): PaperRow {
  const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(paperId) as PaperRow | undefined
  if (!paper) notFound('试卷不存在')
  return paper
}

export function getSectionsForScope(paperId: string, scope: Scope): SectionRow[] {
  const types = sectionTypes(scope)
  const marks = placeholders(types.length)
  return db
    .prepare(
      `SELECT * FROM sections WHERE paper_id = ? AND type IN (${marks}) ORDER BY order_no ASC`,
    )
    .all(paperId, ...types) as SectionRow[]
}

export function getQuestions(sectionId: string): QuestionRow[] {
  return db
    .prepare('SELECT * FROM questions WHERE section_id = ? ORDER BY order_no ASC')
    .all(sectionId) as QuestionRow[]
}

export function getAttempt(attemptId: string, userId: string): AttemptRow {
  const attempt = db
    .prepare('SELECT * FROM attempts WHERE id = ? AND user_id = ?')
    .get(attemptId, userId) as AttemptRow | undefined
  if (!attempt) notFound('作答记录不存在')
  return attempt
}

export function getAttemptSections(attemptId: string): Map<string, AttemptSectionRow> {
  const rows = db
    .prepare('SELECT * FROM attempt_sections WHERE attempt_id = ?')
    .all(attemptId) as AttemptSectionRow[]
  return new Map(rows.map((row) => [row.section_id, row]))
}

export function getAnswers(attemptId: string): Map<number, AnswerRow> {
  const rows = db
    .prepare(
      'SELECT question_id, selected, uncertain, is_correct, time_ms, checked_at FROM answers WHERE attempt_id = ?',
    )
    .all(attemptId) as AnswerRow[]
  return new Map(rows.map((row) => [row.question_id, row]))
}

export function getResponses(attemptId: string): Map<string, ResponseRow> {
  const rows = db
    .prepare('SELECT section_id, content, word_count, self_json, updated_at FROM responses WHERE attempt_id = ?')
    .all(attemptId) as ResponseRow[]
  return new Map(rows.map((row) => [row.section_id, row]))
}

export function countScopeSections(paperId: string, scope: Scope): number {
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

export function attemptBrief(attempt: AttemptRow): AttemptBrief {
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

export function latestAttempt(userId: string, paperId: string, scope: Scope): AttemptRow | null {
  return (
    (db
      .prepare(
        'SELECT * FROM attempts WHERE user_id = ? AND paper_id = ? AND scope = ? ORDER BY started_at DESC LIMIT 1',
      )
      .get(userId, paperId, scope) as AttemptRow | undefined) ?? null
  )
}

export function sectionParagraphs(section: SectionRow): Array<{ en: string; zh: string }> {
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

export function buildQuestion(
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

export function parseSelfAssessment(response: ResponseRow | undefined): SectionPractice['selfAssessment'] {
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

export function buildSection(
  section: SectionRow,
  answerMap: Map<number, AnswerRow>,
  submittedMap: Map<string, AttemptSectionRow>,
  responseMap: Map<string, ResponseRow>,
  userId: string,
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
    audioUrl: section.audio_file ? signMediaFile(section.audio_file, userId).path : '',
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

export function buildAttemptDetail(attempt: AttemptRow): AttemptDetail {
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
      buildSection(section, answerMap, submittedMap, responseMap, attempt.user_id),
    ),
  }
}

export function sumQuadrants(sections: SectionPractice[]): QuadrantTally {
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

/** 把若干小节按题型合成一个「正确数 / 总数」，供估分使用。 */
function partOf(sections: SectionPractice[], match: (type: SectionType) => boolean) {
  let correct = 0
  let total = 0
  for (const section of sections) {
    if (!match(section.type)) continue
    correct += section.correctCount
    total += section.totalCount
  }
  return { correct, total }
}

export function resultSummary(attempt: AttemptRow): ResultSummary {
  const detail = buildAttemptDetail(attempt)
  const { quadrants, correct, total } = sumQuadrants(detail.sections)
  const score = estimateScore({
    listening: partOf(detail.sections, (type) => type === 'listening'),
    reading: partOf(detail.sections, (type) => type === 'cloze' || type === 'matching' || type === 'reading'),
    selfScores: detail.sections
      .filter((section) => section.type === 'writing' || section.type === 'translation')
      .flatMap((section) => Object.values(section.selfAssessment?.scores ?? {})),
  })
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
    score,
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

export function finishIfComplete(attempt: AttemptRow) {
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
