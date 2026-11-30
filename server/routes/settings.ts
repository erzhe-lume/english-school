import { Router } from 'express'
import { z } from 'zod'
import { currentUser, requireUser } from '../auth'
import { db, getActiveBook } from '../db'
import { badRequest } from '../http'
import type { UserSettings } from '../../shared/types'

const settingsSchema = z
  .object({
    dailyGoal: z
      .number()
      .int()
      .min(0)
      .max(100)
      .refine((value) => value === 0 || value >= 5, '每日目标需为 0（不限）或 5–100'),
    activeBook: z.string().trim().min(1).max(80),
    examDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$|^$/, '考试日期用 YYYY-MM-DD，留空表示清除'),
    reviewCap: z
      .number()
      .int()
      .min(10)
      .max(200)
      .refine((value) => value >= 10, '复习配额至少 10 个，最多 200 个'),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, '没有需要更新的设置')

function readSettings(userId: string): UserSettings {
  const row = db.prepare('SELECT daily_goal, exam_date, review_cap FROM users WHERE id = ?').get(userId) as
    | { daily_goal: number; exam_date: string; review_cap: number }
    | undefined
  return {
    dailyGoal: row?.daily_goal ?? 20,
    activeBook: getActiveBook(userId),
    examDate: row?.exam_date ?? '',
    reviewCap: row?.review_cap ?? 60,
  }
}

export const settingsRouter = Router()
settingsRouter.use(requireUser)

settingsRouter.get('/', (_req, res) => {
  res.json({ settings: readSettings(currentUser(res).id) })
})

settingsRouter.put('/', (req, res) => {
  const user = currentUser(res)
  const input = settingsSchema.parse(req.body)
  if (input.dailyGoal !== undefined) {
    db.prepare('UPDATE users SET daily_goal = ? WHERE id = ?').run(input.dailyGoal, user.id)
  }
  if (input.examDate !== undefined) {
    db.prepare('UPDATE users SET exam_date = ? WHERE id = ?').run(input.examDate, user.id)
  }
  if (input.reviewCap !== undefined) {
    db.prepare('UPDATE users SET review_cap = ? WHERE id = ?').run(input.reviewCap, user.id)
  }
  if (input.activeBook !== undefined) {
    const book = db
      .prepare('SELECT id FROM system_wordbooks WHERE id = ?')
      .get(input.activeBook) as { id: string } | undefined
    if (!book) badRequest('词书不存在')
    db.prepare('UPDATE users SET active_book = ? WHERE id = ?').run(input.activeBook, user.id)
  }
  res.json({ settings: readSettings(user.id) })
})

settingsRouter.get('/books', (_req, res) => {
  const rows = db
    .prepare('SELECT id, title FROM system_wordbooks ORDER BY sort_order ASC, id ASC')
    .all() as Array<{ id: string; title: string }>
  res.json({ items: rows })
})
