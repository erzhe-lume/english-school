/**
 * 日期窗口计算（纯函数，不碰数据库、不碰时区库）。
 *
 * 为什么单独成文件：首页的「本周 / 近 30 天 / 连续天」全部建立在「本地零点」上。
 * 以前这段逻辑长在 `routes/dashboard.ts` 的 handler 里，只能靠端到端断言间接验证；
 * 抽出来之后可以直接断言「跨月」「跨年」「断一天」这些边界。
 *
 * 一个刻意的选择：全部用本地时区。用 UTC 会让国区用户在早上 8 点换日，
 * 「今天复习了 20 个词」会在早饭时突然归零。
 */

export function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** `2026-11-30` 这种本地日期键，与 SQLite 的 `date(x,'localtime')` 对齐。 */
export function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 当天本地零点。 */
export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0)
}

/** 相对某天平移 N 天，仍然落在本地零点（自动处理跨月、跨年、夏令时）。 */
export function shiftDay(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 0, 0, 0, 0)
}

/** 今天写「今天」，其余写「日一二三四五六」。 */
export function weekdayLabel(date: Date, todayKey: string): string {
  if (localDayKey(date) === todayKey) return '今天'
  return '日一二三四五六'[date.getDay()]
}

/**
 * 连续打卡天数：从今天往回数；今天还没做题时，允许从昨天往回数
 * （否则每天零点一过，界面上刚攒起来的「连续 12 天」会先闪成 0）。
 */
export function computeStreak(days: Set<string>, now: Date = new Date()): number {
  if (days.size === 0) return 0
  let cursor = startOfLocalDay(now)
  if (!days.has(localDayKey(cursor))) {
    cursor = shiftDay(cursor, -1)
    if (!days.has(localDayKey(cursor))) return 0
  }
  let streak = 0
  while (days.has(localDayKey(cursor))) {
    streak += 1
    cursor = shiftDay(cursor, -1)
  }
  return streak
}
