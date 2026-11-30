import { z } from 'zod'
import type { Scope, SectionType } from '../shared/types'

/**
 * 一次作答包含哪些题型、给多少分钟。
 *
 * 这几个表原先写死在 `server/routes/papers.ts` 里，但答题范围会被两处用到：
 * 一是出题/判分（papers.ts），二是首页「上次练习」的进度分母（dashboard.ts）。
 * 两处各写一份必然会漂移，所以单独提出来。
 */
export const SCOPE_TYPES: Record<Scope, SectionType[]> = {
  reading: ['cloze', 'matching', 'reading'],
  listening: ['listening'],
  writing: ['writing'],
  translation: ['translation'],
  full: ['writing', 'listening', 'cloze', 'matching', 'reading', 'translation'],
}

export const SCOPE_DURATION: Record<Scope, number> = {
  reading: 40,
  listening: 30,
  writing: 30,
  translation: 30,
  full: 130,
}

export function sectionTypes(scope: Scope): SectionType[] {
  return SCOPE_TYPES[scope]
}

export function scopeDuration(scope: Scope): number {
  return SCOPE_DURATION[scope]
}

export function isScope(value: unknown): value is Scope {
  return typeof value === 'string' && value in SCOPE_TYPES
}

/** `${',?' * n}` — 给 `IN (...)` 拼占位符用。 */
export function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ')
}

/** scope 的合法值只有这一处定义；路由里写 `isScope()` 或 `scopeSchema()` 都取它。 */
export const SCOPE_KEYS = Object.keys(SCOPE_TYPES) as [Scope, ...Scope[]]

/** 查询串/请求体里的 scope：缺省按阅读练，非法值直接 400（zod 负责）。 */
export function scopeSchema() {
  return z.enum(SCOPE_KEYS).default('reading')
}
