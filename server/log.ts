import crypto from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'

/**
 * 最小的结构化日志：一行一个 JSON，stderr/stdout 直接可被 journald / docker logs 收走。
 *
 * 之所以不引 pino：整个后端只有「请求」和「慢 SQL」两类事件需要记录，
 * 引一个日志库要多一个依赖、多一套配置，而这里 60 行就够。
 *
 * 生产上按 `LOG_LEVEL=info` 跑；排查问题时把 `LOG_LEVEL=debug` 打开能看见
 * 每一笔请求（默认 2xx/3xx 也记 info，但 4xx/5xx 会额外记一条 error）。
 */

type Level = 'debug' | 'info' | 'warn' | 'error'

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 }
const MIN_LEVEL = LEVELS[(process.env.LOG_LEVEL as Level) || 'info'] ?? LEVELS.info

function emit(level: Level, fields: Record<string, unknown>) {
  if (LEVELS[level] < MIN_LEVEL) return
  const line = JSON.stringify({ t: new Date().toISOString(), level, ...fields })
  process.stdout.write(`${line}\n`)
}

export const log = {
  debug: (fields: Record<string, unknown>) => emit('debug', fields),
  info: (fields: Record<string, unknown>) => emit('info', fields),
  warn: (fields: Record<string, unknown>) => emit('warn', fields),
  error: (fields: Record<string, unknown>) => emit('error', fields),
}

/** 请求 id：短的、可读的、能被用户念给客服听（8 位十六进制）。 */
export function newRequestId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 8)
}

/** 把多行 SQL 压成一行并截断 —— 日志里要能定位到是哪条语句，但不需要整条。 */
export function truncateSql(source: string, max = 90): string {
  const flat = source.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

/**
 * 请求日志中间件：给每个请求发一个 id（响应头也带），结束时记一行。
 * 4xx 记 warn、5xx 记 error —— 这样 `journalctl -p err` 就能直接捞到真故障。
 */
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const incoming = (req.get('x-request-id') || '').trim().slice(0, 32)
  const reqId = incoming || newRequestId()
  res.locals.reqId = reqId
  res.setHeader('x-request-id', reqId)
  const startedAt = performance.now()

  const record = (status: number) => {
    const fields = {
      msg: 'request',
      reqId,
      method: req.method,
      path: req.path,
      status,
      ms: Math.round(performance.now() - startedAt),
      userId: (res.locals.user as { id?: string } | undefined)?.id ?? null,
    }
    if (status >= 500) log.error(fields)
    else if (status >= 400) log.warn(fields)
    else log.info(fields)
  }

  res.on('finish', () => {
    // 静态资源不逐条记，否则一次首屏就是 20 行噪音
    if (req.path.startsWith('/assets/') || req.path.startsWith('/icons/')) {
      log.debug({ msg: 'request', reqId, path: req.path, status: res.statusCode })
      return
    }
    record(res.statusCode)
  })
  res.on('close', () => {
    if (res.writableEnded) return
    log.warn({
      msg: 'request-aborted',
      reqId,
      method: req.method,
      path: req.path,
      ms: Math.round(performance.now() - startedAt),
    })
  })
  next()
}
