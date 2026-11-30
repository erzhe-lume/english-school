import type { Router } from 'express'
import { z } from 'zod'

import { currentUser } from '../auth'
import { badRequest, notFound } from '../http'
import {
  createCollection,
  deleteCollection,
  listCollections,
  setCollectionPinned,
  updateCollection,
} from '../mistakes-collections-data'

const filterSchema = z.object({
  type: z.string().trim().max(20).optional(),
  status: z.enum(['all', 'todo', 'mastered', 'favorited']).optional(),
  paper: z.string().trim().max(80).optional(),
})

const collectionSchema = z.object({
  title: z.string().trim().min(1).max(40),
  filter: filterSchema,
})

const pinSchema = z.object({ pinned: z.boolean() })

/** 自定义错题册：存条件、算命中、置顶。 */
export function registerMistakesCollections(router: Router): void {
  router.get('/collections', (_req, res) => {
    res.json({ items: listCollections(currentUser(res).id) })
  })

  router.post('/collections', (req, res) => {
    const user = currentUser(res)
    res.status(201).json({ item: createCollection(user.id, collectionSchema.parse(req.body)) })
  })

  router.patch('/collections/:id/pin', (req, res) => {
    const user = currentUser(res)
    const input = pinSchema.parse(req.body)
    const item = setCollectionPinned(user.id, String(req.params.id), input.pinned)
    if (!item) notFound('没有这本册子')
    res.json({ item })
  })

  router.patch('/collections/:id', (req, res) => {
    const user = currentUser(res)
    const item = updateCollection(user.id, String(req.params.id), collectionSchema.parse(req.body))
    if (!item) notFound('没有这本册子')
    res.json({ item })
  })

  router.delete('/collections/:id', (req, res) => {
    const user = currentUser(res)
    const id = String(req.params.id || '').trim()
    if (!id) badRequest('册子 id 不能为空')
    if (!deleteCollection(user.id, id)) notFound('没有这本册子')
    res.json({ removed: id })
  })
}
