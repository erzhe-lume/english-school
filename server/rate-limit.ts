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
