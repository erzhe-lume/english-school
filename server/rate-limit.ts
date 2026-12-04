import { createHash } from 'node:crypto'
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
 * 上限按小时计，正常用户（清 cookie、换设备、换浏览器）碰不到。
 *
 * 30 → 5 的原因：2026-12-04 有个无头浏览器从单个 IP 打了两千多条请求，
 * 一次建了 5 个游客身份轮着用。正常人的上限是「白天在公司、晚上在家、
 * 手机再加一个」，一小时 3 次封顶，5 次留了余量。
 * key 是「IP + 路径」，所以同一个人换设备不会互相挤。
 *
 * `GUEST_RATE_LIMIT_MAX` 只给自动化用：`scripts/api-test.mjs` 一轮要建十几个游客，
 * 5 次的阈值会让它跑到第 19 组就 429（真用户碰不到这个量）。
 */
export const guestRateLimit = createRateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.GUEST_RATE_LIMIT_MAX) > 0 ? Number(process.env.GUEST_RATE_LIMIT_MAX) : 5,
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

/**
 * IP 维度的写总量兜底。
 *
 * 会话桶挡不住「换游客身份继续刷」—— 每换一个游客就是新 cookie、新桶，
 * 2026-12-04 那个脚本正是这么绕的（5 个游客轮着建attempt）。
 * 这一层按 IP 计，与身份无关，10 分钟 150 次。
 * 正常人 10 分钟最多做 3 套题（每套约 30 次写），150 留了五倍余量。
 */
const writeIpBuckets = new Map<string, Bucket>()

export function writeRateLimit(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next()
    return
  }
  // 路由还没走到 requireUser，这里拿不到 req.user；用会话 cookie 当身份，
  // 每个游客/账号一个桶（同一个人的连点才计入），拿不到再退回 IP。
  // 不能拿 cookie 的前 24 个字符当身份：签到过的会话是 JWT，头部恒为
  // 「eyJhbGciOiJIUzI1NiIsInR5」，全站会共用一个桶 —— 第 121 次写入起所有人都 429，
  // 作答与草稿的 keepalive 补发也被一起挡掉。取整串哈希，才是一人一桶。
  const session = String((req as Request & { cookies?: Record<string, string> }).cookies?.es_session || '')
  const who = session
    ? `s:${createHash('sha256').update(session).digest('hex').slice(0, 16)}`
    : `ip:${req.ip || 'local'}`
  const key = `${who}:write`
  const now = Date.now()

  // —— 第一层：IP 总量（与身份无关，挡「换号继续刷」）——
  const ipKey = `ip:${req.ip || 'local'}:write10m`
  const ipBucket = writeIpBuckets.get(ipKey)
  if (!ipBucket || ipBucket.resetAt <= now) {
    writeIpBuckets.set(ipKey, { count: 1, resetAt: now + 10 * 60_000 })
  } else {
    ipBucket.count += 1
    if (ipBucket.count > 150) {
      const retryAfter = Math.max(1, Math.ceil((ipBucket.resetAt - now) / 1000))
      res.setHeader('Retry-After', String(retryAfter))
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: '这个网络的操作太频繁，请稍后再试。' },
      })
      return
    }
  }
  if (writeIpBuckets.size > 5000) {
    for (const [bucketKey, bucket] of writeIpBuckets) {
      if (bucket.resetAt <= now) writeIpBuckets.delete(bucketKey)
    }
  }

  // —— 第二层：会话桶（同一个人的连点）——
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
