import type { NextFunction, Request, Response } from 'express'

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()

export function createRateLimit(options: {
  windowMs: number
  max: number
  message: string
}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now()
    const key = `${req.ip || 'local'}:${req.path}`
    const current = buckets.get(key)
    if (!current || current.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs })
      next()
      return
    }
    current.count += 1
    if (current.count > options.max) {
      const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1000))
      res.setHeader('Retry-After', String(retryAfter))
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: options.message,
        },
      })
      return
    }
    if (buckets.size > 2000) {
      for (const [bucketKey, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(bucketKey)
      }
    }
    next()
  }
}

export const authRateLimit = createRateLimit({
  windowMs: 10 * 60 * 1000,
  max: 12,
  message: '登录/注册尝试太频繁，请十分钟后再试。',
})

/**
 * 游客账号是「无凭证可创造」的资源：不设限的话，一个脚本就能把 users 表刷满。
 * 上限按小时计，正常用户（清 cookie、换设备）碰不到。
 */
export const guestRateLimit = createRateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  message: '创建游客账号太频繁，请稍后再试。',
})

/**
 * 写接口的总闸：读接口不碰，写接口按「用户 + 分钟」限。
 *
 * 之前只有 auth 三条路由设了限，`POST /api/words/:id/review`、`/api/notebook`、
 * `/api/annotations` 这些游客也能无限调用 —— 一个脚本就能把 word_logs 刷满。
 * 120 次/分钟是正常作答绝对碰不到的量（连点选项也就几十次），但能把循环刷压住。
 */
const writeBuckets = new Map<string, Bucket>()

export function writeRateLimit(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next()
    return
  }
  // 路由还没走到 requireUser，这里拿不到 req.user；用会话 cookie 当身份，
  // 每个游客/账号一个桶（同一个人的连点才计入），拿不到再退回 IP。
  const session = String((req as Request & { cookies?: Record<string, string> }).cookies?.es_session || '')
  const who = session ? `s:${session.slice(0, 24)}` : `ip:${req.ip || 'local'}`
  const key = `${who}:write`
  const now = Date.now()
  const current = writeBuckets.get(key)
  if (!current || current.resetAt <= now) {
    writeBuckets.set(key, { count: 1, resetAt: now + 60_000 })
    next()
    return
  }
  current.count += 1
  if (current.count > 120) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil((current.resetAt - now) / 1000))))
    res.status(429).json({
      error: { code: 'RATE_LIMITED', message: '操作太频繁，请稍后再试。' },
    })
    return
  }
  if (writeBuckets.size > 5000) {
    for (const [bucketKey, bucket] of writeBuckets) {
      if (bucket.resetAt <= now) writeBuckets.delete(bucketKey)
    }
  }
  next()
}
