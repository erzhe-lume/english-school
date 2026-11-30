function toDate(value: string | null): Date | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export function formatDate(value: string | null): string {
  const date = toDate(value)
  if (!date) return '—'
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

export function formatDuration(ms: number): string {
  if (!ms) return '0 秒'
  const totalSeconds = Math.floor(ms / 1000)
  if (totalSeconds < 60) return `${totalSeconds} 秒`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`
}

export function dueLabel(value: string | null): string {
  const date = toDate(value)
  if (!date) return '未安排'
  const diff = date.getTime() - Date.now()
  if (diff <= 0) return '现在'
  const minutes = Math.round(diff / 60000)
  if (minutes < 60) return `${minutes} 分钟后`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时后`
  const days = Math.round(hours / 24)
  return `${days} 天后`
}

/** 十阶箱位压成六段（0 待复习 / 1 今天 / 2 几天内 / 3 一两周 / 4 一个月 / 5 两个月以上），配合 badge 配色。 */
export function masteryBucket(box: number): number {
  if (box <= 0) return 0
  return Math.min(5, Math.ceil(box / 2))
}

/** 十阶艾宾浩斯箱位 → 下次复习的远近（与 dashboard 的六段分桶一致）。 */
export function masteryLabel(box: number): string {
  if (box <= 0) return '待复习'
  if (box <= 2) return '今天'
  if (box <= 4) return '几天内'
  if (box <= 6) return '一两周'
  if (box <= 8) return '一个月'
  return '两个月以上'
}

export function localTodayLabel(): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(new Date())
}
/** 把 level 值转成展示用的标签：cet4 → CET-4，cet6 → CET-6。 */
export function levelLabel(level: string): string {
  const match = /^cet([46])$/i.exec(level)
  return match ? `CET-${match[1]}` : level.toUpperCase()
}
