
/**
 * 账号备份的**公共部分**：格式标识、记录上限、字段清洗工具。
 *
 *
 * 这三件事原来是 `server/routes/account.ts` 与 `account-import.ts` 里的 50 条内联 SQL：
 * 路由文件既管 HTTP、又管备份格式、又管「哪个 id 还存在于题库里」的校验。
 * 备份是最容易造成不可逆损失的一条路径（导错了会把作答翻倍或清空），
 * 所以把它整段搬到这里，路由只剩「校验请求 / 记幂等 / 返回结果」。
 */

export function asArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    : []
}

export function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

export function integer(value: unknown, fallback = 0): number {
  const number = Number(value)
  return Number.isFinite(number) ? Math.trunc(number) : fallback
}

/**
 * 时间戳只接受能被 Date 解析的字符串。
 * 备份文件是用户上传的，一个乱写的 started_at 会让 ORDER BY started_at 与
 * 连续打卡统计错乱，所以解析不了就退回当前时间。
 */
export function stamp(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const parsed = Date.parse(value)
  if (Number.isNaN(parsed)) return fallback
  return new Date(parsed).toISOString()
}

export function stampOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString()
}

/** 单类记录上限：备份是 10MB 的 JSON，没有上限就能一次灌进几万行。 */
const MAX_RECORDS: Record<string, number> = {
  attempts: 2000,
  answers: 60000,
  wordReviews: 20000,
  wordLogs: 60000,
  notebook: 20000,
  annotations: 5000,
  customWordbooks: 200,
}

/**
 * 备份文件的格式标识（写进 JSON 的 app 字段）。
 * 品牌在 v0.63 改成了「过线 / The Line」，但**这个值不能动**：
 * 改了就认不出用户手里的老备份，导入会直接拒绝。
 * 用户看到的文件名已经换成 the-line-backup-<日期>.json（见 src/pages/MePage.tsx）。
 */
export const BACKUP_APP = 'english-school'
export const BACKUP_VERSION = 1

export interface BackupShape {
  app?: unknown
  version?: unknown
  settings?: unknown
  attempts?: unknown
  attemptSections?: unknown
  answers?: unknown
  responses?: unknown
  wordReviews?: unknown
  wordLogs?: unknown
  notebook?: unknown
  annotations?: unknown
  customWordbooks?: unknown
  hiddenSystemBooks?: unknown
}

export type ImportedCounts = {
  attempts: number
  answers: number
  responses: number
  wordReviews: number
  wordLogs: number
  notebook: number
  annotations: number
  customWordbooks: number
  hiddenSystemBooks: number
}

/** 备份文件是不是我们自己的格式。 */
export function isOurBackup(backup: BackupShape | null | undefined): boolean {
  return Boolean(backup) && backup?.app === BACKUP_APP && Number(backup?.version) === BACKUP_VERSION
}

/** 某一类记录的条数超标时返回 { field, max }，用于 400 响应。 */
export function oversizedField(backup: BackupShape): { field: string; max: number } | null {
  for (const [field, max] of Object.entries(MAX_RECORDS)) {
    if (asArray(backup[field as keyof BackupShape]).length > max) return { field, max }
  }
  return null
}

/** 导出：把当前用户的东西整理成一份可以原样导回去的 JSON。 */
