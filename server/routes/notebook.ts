import { Router } from 'express'
import { z } from 'zod'

import { currentUser, requireUser } from '../auth'
import { ensureWordForLookup, lookupWord } from '../dictionary'
import { badRequest, notFound } from '../http'
import { addToNotebook, listNotebook, questionExists, removeFromNotebook } from '../notebook-data'

const addSchema = z.object({
  headword: z.string().trim().min(1).max(80),
  form: z.string().trim().max(80).optional(),
  contextEn: z.string().trim().max(1200).default(''),
  questionId: z.number().int().positive().nullable().optional(),
})

export const notebookRouter = Router()
notebookRouter.use(requireUser)

notebookRouter.get('/', (req, res) => {
  const user = currentUser(res)
  const levelParam = String(req.query.level || 'all')
  const level = levelParam === 'cet4' || levelParam === 'cet6' ? levelParam : null
  res.json({ items: listNotebook(user.id, { q: String(req.query.q || '').trim(), level }) })
})

notebookRouter.post('/', (req, res) => {
  const user = currentUser(res)
  const input = addSchema.parse(req.body)
  const lookup = lookupWord(user.id, input.headword)
  if (!lookup) notFound('词典暂未收录这个词，无法加入生词本')
  if (input.questionId && !questionExists(input.questionId)) badRequest('题目不存在')

  const form = input.form || lookup.matchedForm || lookup.headword
  const word = ensureWordForLookup(user.id, lookup, input.contextEn, form)
  res.status(201).json({
    item: addToNotebook(user.id, word.id, { contextEn: input.contextEn, form, questionId: input.questionId ?? null }),
  })
})

notebookRouter.delete('/:wordId', (req, res) => {
  const user = currentUser(res)
  const wordId = Number(req.params.wordId)
  if (!Number.isInteger(wordId)) badRequest('单词 ID 不正确')
  if (!removeFromNotebook(user.id, wordId)) notFound('生词本里没有这个词')
  res.status(204).end()
})
