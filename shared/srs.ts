/**
 * 记忆排程的纯计算部分。抽出来有两个原因：
 * 1) 能单测：箱位与间隔一旦算错，表现是「单词永远在复习 / 永远不再出现」，肉眼很难发现；
 * 2) 前后端共用：词卡要显示「第几阶 / 下次什么时候」，不能各自再抄一份常量。
 * 落库（word_reviews / word_logs）仍在 server/srs.ts。
 *
 * 阶梯按艾宾浩斯遗忘曲线的形状排：先密集（分钟级），再拉开（天级），
 * 后期翻倍增长（30 → 60 天）。曲线本身是 R = e^(-t/S)，
 * 这里用「答对一次就延长下一次间隔」来实现 S 的抬升，比固定日程表更贴近真实消退速度。
 */
import type { WordResult } from './types'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** 十阶：5 分钟 → 30 分钟 → 12 小时 → 1/2/4/7/15/30/60 天。 */
export const INTERVALS = [
  5 * MINUTE,
  30 * MINUTE,
  12 * HOUR,
  DAY,
  2 * DAY,
  4 * DAY,
  7 * DAY,
  15 * DAY,
  30 * DAY,
  60 * DAY,
] as const

export const MAX_BOX = INTERVALS.length - 1

/** 连续答对到这个次数之后，每答对一次多跳一阶：曲线已经压平，没必要再走满十步。 */
export const EASE_AFTER = 3

/**
 * 回忆耗时的两条线（毫秒）。
 * 为什么它算证据：同一句「认识」，2 秒答出来是从记忆里取的，12 秒答出来常常是现场推理
 * 或靠排除凑的 —— 后者没有巩固，把间隔放大反而更早忘。所以快答多给一阶，慢答不给这阶。
 */
export const FAST_MS = 3500
export const SLOW_MS = 9000

export interface ReviewHistory {
  correct: number
  wrong: number
}

/** 越界箱位一律夹到 0–MAX_BOX，避免脏数据让间隔变成 undefined 变成 NaN 时间。 */
export function intervalForBox(box: number): number {
  const safe = Number.isFinite(box) ? Math.round(box) : 0
  return INTERVALS[Math.max(0, Math.min(MAX_BOX, safe))]
}

function clampBox(box: number): number {
  return Number.isFinite(box) ? Math.max(0, Math.min(MAX_BOX, Math.round(box))) : 0
}

/**
 * 认识 → 升一阶；连续答对 3 次以上、且没错过 → 升两阶；模糊 → 原地；
 * 不认识 → 回到第 0 阶（5 分钟后重来，当天就会再见到）。
 *
 * recallMs 是这一张卡从出现到评分之间花的时间（没传就当不限速）。
 * 快答（≤ FAST_MS）多升一阶，慢答（≥ SLOW_MS）扣掉这一阶 —— 慢答等于「还没到条件反射」，
 * 升上去只会把遗忘点往后推，回头全变成「背过又忘」。模糊/不认识不吃这个修正：
 * 它们本来就表示没记住，不需要再往下压。
 */
export function nextBox(
  currentBox: number,
  result: WordResult,
  history?: ReviewHistory,
  recallMs?: number,
): number {
  const base = clampBox(currentBox)
  if (result === 'known') {
    const stable = history ? history.correct + 1 >= EASE_AFTER && history.wrong === 0 : false
    let gain = stable ? 2 : 1
    if (Number.isFinite(recallMs) && (recallMs as number) > 0) {
      if ((recallMs as number) <= FAST_MS) gain += 1
      else if ((recallMs as number) >= SLOW_MS) gain -= 1
    }
    return clampBox(base + gain)
  }
  if (result === 'fuzzy') return base
  return 0
}

/** 把间隔说成人话：给词卡和复习结果用。 */
export function describeInterval(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0
  if (safe < HOUR) {
    const minutes = Math.max(1, Math.round(safe / MINUTE))
    return `${minutes} 分钟后`
  }
  if (safe < DAY) {
    const hours = Math.max(1, Math.round(safe / HOUR))
    return `${hours} 小时后`
  }
  const days = Math.max(1, Math.round(safe / DAY))
  return `${days} 天后`
}

/** 这一阶对应「下次隔多久」。 */
export function describeBox(box: number): string {
  return describeInterval(intervalForBox(box))
}
