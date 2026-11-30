import { db } from './db'
import { MAX_BOX } from './srs-schedule'

/**
 * 旧阶梯只有 6 阶（10 分钟 → 1/2/4/7/15 天），新阶梯是 10 阶艾宾浩斯曲线
 * （5/30 分钟、12 小时、1/2/4/7/15/30/60 天）。直接用新下标解释旧数据会让
 * 已经背熟的词明天就回来（旧 box=1 是 1 天，新 box=1 变成 30 分钟），
 * 所以这里按「原本该隔多久」重排一次，只做一次。
 */
const LADDER_MAP: Array<[number, number]> = [
  [0, 0], // 10 分钟 → 5 分钟
  [1, 3], // 1 天
  [2, 4], // 2 天
  [3, 5], // 4 天
  [4, 6], // 7 天
  [5, 7], // 15 天
]

const FLAG = 'srs-ladder-v2'

export function migrateSrsLadder() {
  const done = db.prepare('SELECT 1 FROM seed_state WHERE key = ?').get(FLAG)
  if (done) return
  const move = db.prepare('UPDATE word_reviews SET box = ? WHERE box = ?')
  const clamp = db.prepare('UPDATE word_reviews SET box = ? WHERE box > ?')
  const report: string[] = []
  db.transaction(() => {
    for (const [from, to] of LADDER_MAP) {
      const changed = move.run(to, from).changes
      if (changed) report.push(`${from}→${to}:${changed}`)
    }
    // 兜底：历史数据里若有越界箱位，夹回顶端（旧代码曾经写过 box=5 以上吗？没有，但脏数据说不准）
    const fixed = clamp.run(MAX_BOX, MAX_BOX).changes
    if (fixed) report.push(`clamp:${fixed}`)
    db.prepare('INSERT OR REPLACE INTO seed_state (key, value) VALUES (?, ?)').run(FLAG, new Date().toISOString())
  })()
  if (report.length) console.log(`[db] srs ladder migrated — ${report.join(', ')}`)
}
