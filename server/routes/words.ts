import { Router } from 'express'
import { z } from 'zod'

import { currentUser, requireUser } from '../auth'
import { browseDictionary, dictionaryDetail, lookupWord, reverseLookup } from '../dictionary'
import { badRequest } from '../http'
import { reviewWord } from '../srs'
import { glossWords, listWords, readWordSession } from '../word-data'

const sessionQuerySchema = z.object({
  level: z.enum(['cet4', 'cet6']).default('cet6'),
  deck: z.enum(['core', 'notebook', 'all']).default('core'),
  book: z.string().trim().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

const listQuerySchema = z.object({
  level: z.enum(['cet4', 'cet6']).default('cet6'),
  deck: z.enum(['core', 'notebook', 'all']).default('core'),
  book: z.string().trim().max(60).optional(),
  q: z.string().trim().max(80).default(''),
  offset: z.coerce.number().int().min(0).max(50000).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(200),
})

const reviewSchema = z.object({
  result: z.enum(['known', 'fuzzy', 'unknown']),
  mode: z.enum(['spell', 'recall']).default('spell'),
  errors: z.number().int().min(0).max(99).default(0),
  durationMs: z.number().int().min(0).max(10 * 60 * 1000).default(0),
})

export const wordsRouter = Router()
wordsRouter.use(requireUser)

wordsRouter.get('/session', (req, res) => {
  const user = currentUser(res)
  res.json(readWordSession(user.id, sessionQuerySchema.parse(req.query)))
})

wordsRouter.get('/dict/lookup', (req, res) => {
  const user = currentUser(res)
  const q = String(req.query.q || '').trim()
  if (!q) badRequest('缺少要查询的单词')
  // 查不到不是错误：缩写、专名、变形词词典本来就常缺，
  // 回 200 + entry: null，前端在卡片里显示「词典暂未收录这个词」，不制造一条红色 404。
  res.json({ entry: lookupWord(user.id, q) })
})

// 中 → 英反查：写作/翻译时先有中文再找词。只读释义匹配，不建词条。
wordsRouter.get('/dict/reverse', (req, res) => {
  const q = String(req.query.q || '').trim()
  res.json({ items: q ? reverseLookup(q, 12) : [] })
})

// 词典页：可以查所有词（含只在词书里、不在 ECDICT 的词），按首字母与级别过滤。
wordsRouter.get('/dict/entries', (req, res) => {
  const raw = String(req.query.level || 'all')
  const level = raw === 'cet4' || raw === 'cet6' || raw === 'general' ? raw : 'all'
  res.json(
    browseDictionary({
      q: String(req.query.q || ''),
      level,
      letter: String(req.query.letter || ''),
      offset: Number(req.query.offset || 0),
      limit: Number(req.query.limit || 40),
    }),
  )
})

wordsRouter.get('/dict/entries/:headword', (req, res) => {
  const entry = dictionaryDetail(req.params.headword)
  if (!entry) {
    res.status(404).json({ error: '词典里没有这个词' })
    return
  }
  res.json({ entry })
})

wordsRouter.get('/gloss', (req, res) => {
  const words = String(req.query.words || '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, 16)
  res.json({ items: words.length ? glossWords(words) : [] })
})

wordsRouter.get('/', (req, res) => {
  const user = currentUser(res)
  res.json(listWords(user.id, listQuerySchema.parse(req.query)))
})

wordsRouter.post('/:id/review', (req, res) => {
  const user = currentUser(res)
  const wordId = Number(req.params.id)
  if (!Number.isInteger(wordId)) badRequest('单词 ID 不正确')
  const input = reviewSchema.parse(req.body)
  res.json(reviewWord(user.id, wordId, input.result, input.mode, input.errors, input.durationMs))
})
