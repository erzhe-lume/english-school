import { Router } from 'express'
import { z } from 'zod'

import { currentUser, requireUser } from '../auth'
import { getActiveBook } from '../db'
import { badRequest, notFound } from '../http'
import { beginIdempotent, finishIdempotent, idempotencyKeyOf, readIdempotent } from '../idempotency'
import {
  activateSystemBook,
  createCustomBook,
  deleteCustomBook,
  deleteSystemBook,
  findCustomBook,
  hideSystemBook,
  isSystemBook,
  listCustomBooks,
  listHiddenSystemBooks,
  listSystemBooks,
  readCustomBookWords,
  readSystemBookPage,
  unhideSystemBook,
} from '../wordbook-data'
import type { CustomWordBook } from '../../shared/types'

const systemPageSchema = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  q: z.string().trim().max(80).default(''),
})

const importSchema = z.object({
  title: z.string().trim().min(1).max(60),
  description: z.string().trim().max(200).default(''),
  source: z.string().trim().max(160).default(''),
  words: z
    .array(
      z.object({
        headword: z.string().trim().min(1).max(80),
        meaningCn: z.string().trim().max(300).default(''),
        phonetic: z.string().trim().max(80).default(''),
        pos: z.string().trim().max(30).default(''),
        exampleEn: z.string().trim().max(1200).default(''),
        exampleCn: z.string().trim().max(1200).default(''),
      }),
    )
    .min(1)
    .max(5000),
})

const hideSystemSchema = z.object({
  bookId: z.string().trim().min(1).max(80),
})

export const wordbooksRouter = Router()
wordbooksRouter.use(requireUser)

wordbooksRouter.get('/system', (_req, res) => {
  const user = currentUser(res)
  res.json({ items: listSystemBooks(user.id) })
})

wordbooksRouter.get('/system/:id', (req, res) => {
  const user = currentUser(res)
  const page = readSystemBookPage(user.id, req.params.id, systemPageSchema.parse(req.query))
  if (!page) notFound('词书不存在')
  res.json(page)
})

wordbooksRouter.post('/system/:id/active', (req, res) => {
  const user = currentUser(res)
  if (!isSystemBook(req.params.id)) notFound('词书不存在')
  activateSystemBook(user.id, req.params.id)
  res.json({ activeBook: req.params.id })
})

wordbooksRouter.get('/', (_req, res) => {
  const user = currentUser(res)
  res.json({ items: listCustomBooks(user.id), hiddenSystem: listHiddenSystemBooks(user.id) })
})

wordbooksRouter.post('/hidden', (req, res) => {
  const user = currentUser(res)
  const { bookId } = hideSystemSchema.parse(req.body)
  if (!isSystemBook(bookId)) notFound('本地词书不存在')
  if (getActiveBook(user.id) === bookId) {
    badRequest('不能隐藏正在使用的词书，请先切换到其他词书')
  }
  hideSystemBook(user.id, bookId)
  res.status(204).end()
})

wordbooksRouter.delete('/hidden/:bookId', (req, res) => {
  const user = currentUser(res)
  unhideSystemBook(user.id, req.params.bookId)
  res.status(204).end()
})

/**
 * 删本地词书。跟 `/hidden` 的区别是它连「我的复习记录」一起清掉：
 * 用户点删除，期望的是这本书真的没了，而不是换个地方躺着等恢复。
 */
wordbooksRouter.delete('/system/:id', (req, res) => {
  const user = currentUser(res)
  const bookId = req.params.id
  if (!isSystemBook(bookId)) notFound('本地词书不存在')
  if (getActiveBook(user.id) === bookId) {
    badRequest('正在使用的词书不能删除，请先切换到其他词书')
  }
  deleteSystemBook(user.id, bookId)
  res.status(204).end()
})

wordbooksRouter.post('/import', (req, res) => {
  const user = currentUser(res)
  // 词书导入同样是「浏览器超时、服务端其实已经写进去了」的高危场景，走同一套幂等键。
  const idempotencyKey = idempotencyKeyOf(req)
  if (idempotencyKey) {
    const replay = readIdempotent<{ book: CustomWordBook; imported: number; skipped: number }>(
      user.id,
      idempotencyKey,
    )
    if (replay) {
      res.status(200).json({ ...replay, replayed: true })
      return
    }
    beginIdempotent(user.id, idempotencyKey, 'wordbooks-import')
  }

  const result = createCustomBook(user.id, importSchema.parse(req.body))
  if (idempotencyKey) finishIdempotent(user.id, idempotencyKey, result)
  res.status(201).json(result)
})

wordbooksRouter.get('/:id', (req, res) => {
  const user = currentUser(res)
  const book = findCustomBook(user.id, req.params.id)
  if (!book) notFound('词书不存在')
  res.json({ book, words: readCustomBookWords(user.id, book.id) })
})

wordbooksRouter.delete('/:id', (req, res) => {
  const user = currentUser(res)
  if (!deleteCustomBook(user.id, req.params.id)) notFound('词书不存在')
  res.status(204).end()
})
