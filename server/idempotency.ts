import type { Request } from 'express'
import { db } from './db'

/**
 * 幂等键：给「一次导入」这种会被重试的长请求一个服务端认识的名字。
 *
 * 为什么需要它：`AbortController` 只断开浏览器这一侧，Express 端的
 * better-sqlite3 事务是同步的，会一直跑完并提交。用户在 15 秒超时后点重试，
 * 服务端就真的再导入一遍 —— 作答记录翻倍，复习计划也跟着乱。
 *
 * 约定：浏览器为「这一次导入意图」生成一个键（选好文件时生成，重试复用，
 * 成功后作废），同一个键第二次到达时直接返回第一次的结果。
 */

/** 键只保留一天：足够覆盖「超时后重试」这个窗口，又不会无限堆积。 */
const KEY_TTL_MS = 24 * 60 * 60 * 1000

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/

export function idempotencyKeyOf(req: Request): string | undefined {
  const raw = req.get('x-idempotency-key')
  if (!raw) return undefined
  const key = raw.trim()
  return KEY_PATTERN.test(key) ? key : undefined
}

export function readIdempotent<T>(userId: string, key: string): T | null {
  const row = db
    .prepare("SELECT body_json FROM idempotency_keys WHERE user_id = ? AND key = ? AND status = 'done'")
    .get(userId, key) as { body_json: string } | undefined
  if (!row) return null
  try {
    return JSON.parse(row.body_json) as T
  } catch {
    return null
  }
}

/** 开工前落一行 pending：万一进程中途崩掉，这一行还在，日志与排查都有据可依。 */
export function beginIdempotent(userId: string, key: string, route: string): void {
  const now = Date.now()
  db.prepare('DELETE FROM idempotency_keys WHERE created_at < ?').run(new Date(now - KEY_TTL_MS).toISOString())
  db.prepare(
    `INSERT INTO idempotency_keys (user_id, key, route, status, body_json, created_at)
     VALUES (?, ?, ?, 'pending', '', ?)
     ON CONFLICT (user_id, key) DO UPDATE SET route = excluded.route, status = 'pending'`,
  ).run(userId, key, route, new Date(now).toISOString())
}

export function finishIdempotent(userId: string, key: string, value: unknown): void {
  db.prepare("UPDATE idempotency_keys SET status = 'done', body_json = ? WHERE user_id = ? AND key = ?").run(
    JSON.stringify(value ?? null),
    userId,
    key,
  )
}
