import { Router } from 'express'

import { buildAccountBackup, clearAccountData } from '../account-data'
import { currentUser, requireUser } from '../auth'

export const accountRouter = Router()
accountRouter.use(requireUser)

accountRouter.get('/export', (_req, res) => {
  const user = currentUser(res)
  res.json(buildAccountBackup(user.id, user))
})

accountRouter.delete('/data', (_req, res) => {
  const user = currentUser(res)
  res.json({ cleared: true, before: clearAccountData(user.id) })
})
