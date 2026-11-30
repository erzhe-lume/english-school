import { Router } from 'express'
import { z } from 'zod'

import { currentUser, requireUser } from '../auth'
import { notFound } from '../http'
import { listPaperGroups } from '../paper-groups'
import { listPapers } from '../paper-list'
import { SCOPE_DURATION, scopeSchema } from '../scopes'
import { attemptBrief, getPaper, getQuestions, getSectionsForScope, latestAttempt } from '../paper-data'
import type { PaperDetail } from '../../shared/types'

export const papersRouter = Router()
papersRouter.use(requireUser)

papersRouter.get('/', (req, res) => {
  const user = currentUser(res)
  const scope = scopeSchema().parse(req.query.scope)
  res.json({ items: listPapers(user.id, scope) })
})

/** 组卷视图：一场考试一套算一个单元，带上「缺哪种题型」。 */
papersRouter.get('/groups', (req, res) => {
  const level = z.enum(['cet4', 'cet6', 'all']).catch('all').parse(req.query.level)
  const groups = listPaperGroups(level)
  res.json({ groups, total: groups.length, complete: groups.filter((group) => group.complete).length })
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
    questionCount:
      section.type === 'writing' || section.type === 'translation' ? 0 : getQuestions(section.id).length,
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
