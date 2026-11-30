import { Router } from 'express'

import { currentUser, requireUser } from '../auth'
import { readDashboard } from '../dashboard-data'

/**
 * 首页数据。所有查询与窗口计算在 `server/dashboard-data.ts`，
 * 这里只负责「谁在问、把结果包起来」——路由层保持 4 行，改动都落在可被单测的地方。
 */
export const dashboardRouter = Router()
dashboardRouter.use(requireUser)

dashboardRouter.get('/', (_req, res) => {
  res.json({ dashboard: readDashboard(currentUser(res).id) })
})
