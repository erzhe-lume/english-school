import { Router } from 'express'
import { z } from 'zod'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'
import type { UserSettings } from '../../shared/types'

const settingsSchema = z.object({
  dailyGoal: z
    .number()
    .int()
    .min(0)
    .max(100)
    .refine((value) => value === 0 || value >= 5, '每日目标需为 0（不限）或 5–100'),
})

export const settingsRouter = Router()
settingsRouter.use(requireUser)

settingsRouter.get('/', (_req, res) => {
  const user = currentUser(res)
  const row = db.prepare('SELECT daily_goal FROM users WHERE id = ?').get(user.id) as
    | { daily_goal: number }
    | undefined
  const settings: UserSettings = { dailyGoal: row?.daily_goal ?? 20 }
  res.json({ settings })
})

settingsRouter.put('/', (req, res) => {
  const user = currentUser(res)
  const input = settingsSchema.parse(req.body)
  db.prepare('UPDATE users SET daily_goal = ? WHERE id = ?').run(input.dailyGoal, user.id)
  const settings: UserSettings = { dailyGoal: input.dailyGoal }
  res.json({ settings })
})
