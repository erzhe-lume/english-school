import { Router } from 'express'
import { z } from 'zod'

import { currentUser, requireUser } from '../auth'
import { listBookOptions, readSettings, updateSettings } from '../settings-data'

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

export const settingsRouter = Router()
settingsRouter.use(requireUser)

settingsRouter.get('/', (_req, res) => {
  res.json({ settings: readSettings(currentUser(res).id) })
})

settingsRouter.put('/', (req, res) => {
  const user = currentUser(res)
  res.json({ settings: updateSettings(user.id, settingsSchema.parse(req.body)) })
})

settingsRouter.get('/books', (_req, res) => {
  res.json({ items: listBookOptions() })
})
