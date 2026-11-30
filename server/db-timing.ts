import { log, truncateSql } from './log'

/**
 * 给 better-sqlite3 的 `prepare()` 套一层计时。
 *
 * 为什么在这里做：`db.prepare()` 是唯一的入口（全仓 267 处），
 * 把计时套在入口上，所有数据模块都不用改一行；而「慢查询」这件事
 * 恰恰只在真实数据量下才暴露，不可能靠读代码看出来。
 *
 * 只记录超过阈值的语句（默认 200ms，`SLOW_SQL_MS` 可调），
 * 正常情况下每条 SQL 只多两次 `performance.now()`。
 */
const SLOW_MS = Number(process.env.SLOW_SQL_MS ?? 200)

type StatementLike = Record<string, unknown> & { source?: string }

export function instrumentDatabase<T extends { prepare: (source: string) => unknown }>(database: T): void {
  const original = database.prepare.bind(database)

  const wrapped = (source: string) => {
    const statement = original(source) as StatementLike
    if (!statement || typeof statement !== 'object') return statement

    for (const method of ['get', 'all', 'run', 'iterate'] as const) {
      const originalMethod = statement[method]
      if (typeof originalMethod !== 'function') continue
      statement[method] = function timed(this: unknown, ...args: unknown[]) {
        const startedAt = performance.now()
        try {
          return (originalMethod as (...params: unknown[]) => unknown).apply(this, args)
        } finally {
          const ms = performance.now() - startedAt
          if (ms >= SLOW_MS) {
            log.warn({ msg: 'slow-sql', ms: Math.round(ms), sql: truncateSql(source) })
          }
        }
      }
    }
    return statement
  }

  database.prepare = wrapped as T['prepare']
}
