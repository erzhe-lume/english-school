import { Router } from 'express'
import { z } from 'zod'

import { currentUser, requireUser } from '../auth'
import { badRequest, conflict, notFound, rejected } from '../http'
import { scopeSchema, sectionTypes } from '../scopes'
import {
  buildAttemptDetail,
  finishIfComplete,
  getAttempt,
  getPaper,
  getSectionsForScope,
  resultSummary,
} from '../paper-data'
import {
  countWords,
  findInProgressAttempt,
  findPaperSection,
  findQuestionInPaper,
  findSectionSubmittedRow,
  findSubjectiveSection,
  insertAttempt,
  isSectionSubmitted,
  listAttemptHistory,
  saveAnswer,
  saveResponse,
  saveSelfAssessment,
} from '../attempt-data'
import { submitSectionData } from '../attempt-submit'

// 选项标识 A–R：单选是 A–D，matching（信息匹配）小节最多有 17–18 个段落，
// 答案会一直用到 Q/R。早先只放行到 P，选 Q/R 的题 PUT 直接 400、交卷按未答判错。
const answerSchema = z.object({
  selected: z.string().regex(/^[A-R]$/).nullable().default(null),
  uncertain: z.string().regex(/^[A-R]$/).nullable().default(null),
  timeMs: z.number().int().min(0).max(30 * 60 * 1000).default(0),
})

const responseSchema = z.object({
  content: z.string().max(30000).default(''),
})

const selfAssessmentSchema = z.object({
  scores: z.record(z.number().int().min(1).max(5)),
  note: z.string().max(500).default(''),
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
  if (!getSectionsForScope(input.paperId, input.scope).length) {
    rejected('NO_SECTIONS', '这份试卷没有该分类内容')
  }
  // 同一套卷 + 同一范围只续用一份「未完成」的作答：否则连点两次「开始」
  // 会留下两条并行的作答，答案各写一半。
  const existing = findInProgressAttempt(user.id, input.paperId, input.scope)
  if (existing) {
    res.json({ attemptId: existing.id, resumed: true })
    return
  }
  res.status(201).json({ attemptId: insertAttempt(user.id, input.paperId, input.scope), resumed: false })
})

attemptsRouter.get('/', (_req, res) => {
  res.json({ items: listAttemptHistory(currentUser(res).id) })
})

attemptsRouter.get('/:id/result', (req, res) => {
  const attempt = getAttempt(req.params.id, currentUser(res).id)
  res.json({ result: resultSummary(attempt) })
})

attemptsRouter.get('/:id', (req, res) => {
  const attempt = getAttempt(req.params.id, currentUser(res).id)
  res.json({ attempt: buildAttemptDetail(attempt) })
})

attemptsRouter.put('/:id/answers/:questionId', (req, res) => {
  const attempt = getAttempt(req.params.id, currentUser(res).id)
  if (attempt.status === 'finished') conflict('ATTEMPT_FINISHED', '本次作答已经结束')
  const questionId = Number(req.params.questionId)
  if (!Number.isInteger(questionId)) badRequest('题目 ID 不正确')
  const input = answerSchema.parse(req.body)

  const question = findQuestionInPaper(questionId, attempt.paper_id)
  if (!question) notFound('题目不属于这份试卷')
  // 只校验「属于本卷」不够：本次作答若只做了阅读，就不能顺手把听力节的题写进去。
  if (!sectionTypes(attempt.scope).includes(question.section_type)) {
    rejected('OUT_OF_SCOPE', '这道题不在本次作答的题型范围内')
  }
  if (isSectionSubmitted(attempt.id, question.section_id)) {
    conflict('SECTION_SUBMITTED', '本节已经提交，不能再修改')
  }
  if (input.uncertain && input.uncertain !== input.selected) {
    badRequest('不确定标记必须跟随当前选中的选项')
  }

  saveAnswer(attempt.id, questionId, input)
  res.json({ saved: true, selected: input.selected, uncertain: input.uncertain })
})

attemptsRouter.put('/:id/sections/:sectionId/response', (req, res) => {
  const attempt = getAttempt(req.params.id, currentUser(res).id)
  if (attempt.status === 'finished') conflict('ATTEMPT_FINISHED', '本次作答已经结束')
  const input = responseSchema.parse(req.body)
  const section = findSubjectiveSection(req.params.sectionId, attempt.paper_id)
  if (!section) notFound('主观题小节不存在')
  if (!sectionTypes(attempt.scope).includes(section.type)) {
    rejected('OUT_OF_SCOPE', '这一节不在本次作答的题型范围内')
  }
  if (isSectionSubmitted(attempt.id, section.id)) conflict('SECTION_SUBMITTED', '本节已经提交，不能再修改')
  const wordCount = countWords(input.content)
  const updatedAt = saveResponse(attempt.id, section.id, input.content, wordCount)
  res.json({ saved: true, content: input.content, wordCount, updatedAt })
})

attemptsRouter.put('/:id/sections/:sectionId/self-assessment', (req, res) => {
  const attempt = getAttempt(req.params.id, currentUser(res).id)
  const input = selfAssessmentSchema.parse(req.body)
  const section = findSubjectiveSection(req.params.sectionId, attempt.paper_id)
  if (!section) notFound('主观题小节不存在')
  if (!isSectionSubmitted(attempt.id, section.id)) {
    conflict('SECTION_NOT_SUBMITTED', '提交后才能自评')
  }
  const updatedAt = saveSelfAssessment(attempt.id, section.id, input)
  res.json({ selfAssessment: { ...input, updatedAt } })
})

attemptsRouter.post('/:id/sections/:sectionId/submit', (req, res) => {
  const user = currentUser(res)
  const attempt = getAttempt(req.params.id, user.id)
  const section = findPaperSection(req.params.sectionId, attempt.paper_id)
  if (!section) notFound('本节不属于这份试卷')
  if (!sectionTypes(attempt.scope).includes(section.type)) {
    rejected('BAD_SECTION', '本节不属于本次作答范围')
  }

  if (!findSectionSubmittedRow(attempt.id, section.id)) {
    if (attempt.status === 'finished') conflict('ATTEMPT_FINISHED', '本次作答已经结束')
    submitSectionData(attempt.id, section, new Date().toISOString())
  }

  // 全卷做完就自动结卷：前端不必再调一次 /finish，也不会出现「都提交了还停在 in_progress」。
  finishIfComplete(getAttempt(attempt.id, user.id))
  const detail = buildAttemptDetail(getAttempt(attempt.id, user.id))
  res.json({ section: detail.sections.find((item) => item.id === section.id) })
})

attemptsRouter.post('/:id/finish', (req, res) => {
  const user = currentUser(res)
  finishIfComplete(getAttempt(req.params.id, user.id))
  const refreshed = getAttempt(req.params.id, user.id)
  if (refreshed.status !== 'finished') {
    rejected('SECTIONS_REMAIN', '还有小节未提交')
  }
  res.json({ result: resultSummary(refreshed) })
})
