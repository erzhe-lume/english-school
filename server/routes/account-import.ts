import { Router } from 'express'

import { applyAccountBackup, isOurBackup, oversizedField, type BackupShape } from '../account-data'
import { currentUser, requireUser } from '../auth'
import { beginIdempotent, finishIdempotent, idempotencyKeyOf, readIdempotent } from '../idempotency'

/**
 * 备份导入：HTTP 这层只管「是不是我们的文件、有没有超限、这次请求是不是重试」，
 * 真正的清空 + 写入在 `server/account-data.ts` 的一个事务里完成。
 */
export const accountImportRouter = Router()
accountImportRouter.use(requireUser)

accountImportRouter.post('/import', (req, res) => {
  const user = currentUser(res)
  const backup = req.body as BackupShape

  // 同一次导入被重试时（浏览器超时、服务端其实已经提交），直接回上次的结果，
  // 不再写第二遍 —— 否则作答记录会翻倍。
  const idempotencyKey = idempotencyKeyOf(req)
  if (idempotencyKey) {
    const replay = readIdempotent<{ imported: Record<string, number> }>(user.id, idempotencyKey)
    if (replay) {
      res.json({ ...replay, replayed: true })
      return
    }
    beginIdempotent(user.id, idempotencyKey, 'account-import')
  }

  if (!isOurBackup(backup)) {
    res.status(400).json({ error: { code: 'BAD_BACKUP', message: '这不是过线的备份文件' } })
    return
  }

  const oversized = oversizedField(backup)
  if (oversized) {
    res.status(400).json({
      error: {
        code: 'BACKUP_TOO_LARGE',
        message: `备份里的 ${oversized.field} 条数超出上限（${oversized.max}）`,
      },
    })
    return
  }

  const imported = applyAccountBackup(user.id, backup)
  if (idempotencyKey) finishIdempotent(user.id, idempotencyKey, { imported })
  res.json({ imported })
})
