import { Router } from 'express'
import { z } from 'zod'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'
import { HttpError } from '../http'
import type { AnnotationDoc, AnnotationResponse } from '../../shared/types'

const targetSchema = z.enum(['section', 'question'])
const strokeSchema = z.object({
  id: z.string().max(80),
  tool: z.enum(['pen', 'highlighter', 'eraser']),
  color: z.string().max(30),
  width: z.number().min(0).max(50),
  points: z.array(z.array(z.number())).max(5000),
})
const docSchema = z.object({
  version: z.literal(1),
  size: z.object({ w: z.number(), h: z.number() }),
  strokes: z.array(strokeSchema).max(800),
})
const saveSchema = z.object({ data: docSchema })

function parseDoc(raw: string | undefined): AnnotationDoc | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as AnnotationDoc
  } catch {
    return null
  }
}

export const annotationsRouter = Router()
annotationsRouter.use(requireUser)

/** targetId 是「小节 id」或「题目 id」，都远短于 120；超长说明是垃圾请求。 */
function readTargetId(value: unknown): string {
  const id = String(value ?? '').trim()
  if (!id) throw new HttpError(400, 'BAD_REQUEST', '缺少 targetId')
  if (id.length > 120) throw new HttpError(400, 'BAD_REQUEST', 'targetId 过长')
  return id
}

annotationsRouter.get('/', (req, res) => {
  const user = currentUser(res)
  const targetType = targetSchema.parse(req.query.targetType)
  const targetId = readTargetId(req.query.targetId)
  const row = db
    .prepare(
      'SELECT data_json, updated_at FROM annotations WHERE user_id = ? AND target_type = ? AND target_id = ?',
    )
    .get(user.id, targetType, targetId) as { data_json: string; updated_at: string } | undefined
  const response: AnnotationResponse = {
    data: parseDoc(row?.data_json),
    updatedAt: row?.updated_at ?? null,
  }
  res.json(response)
})

annotationsRouter.put('/:targetType/:targetId', (req, res) => {
  const user = currentUser(res)
  const targetType = targetSchema.parse(req.params.targetType)
  const targetId = readTargetId(req.params.targetId)
  const input = saveSchema.parse(req.body)
  const dataJson = JSON.stringify(input.data)
  if (Buffer.byteLength(dataJson, 'utf8') > 200 * 1024) {
    throw new HttpError(413, 'ANNOTATION_TOO_LARGE', '批注数据超过 200KB')
  }
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO annotations (user_id, target_type, target_id, data_json, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (user_id, target_type, target_id) DO UPDATE SET
      data_json = excluded.data_json,
      updated_at = excluded.updated_at
  `).run(user.id, targetType, targetId, dataJson, now)
  res.json({ saved: true, updatedAt: now })
})

annotationsRouter.delete('/:targetType/:targetId', (req, res) => {
  const user = currentUser(res)
  const targetType = targetSchema.parse(req.params.targetType)
  const targetId = readTargetId(req.params.targetId)
  db.prepare(
    'DELETE FROM annotations WHERE user_id = ? AND target_type = ? AND target_id = ?',
  ).run(user.id, targetType, targetId)
  res.status(204).end()
})
