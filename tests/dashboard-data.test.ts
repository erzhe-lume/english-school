import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

/**
 * 空账号的首页契约。
 *
 * 这一组断言的价值不在「能跑通」，而在「新用户不该看到 NaN / undefined / 空数组长度不齐」：
 * 趋势必须正好 30 个点（少一天，折线就缺一截）、本周必须 7 个点、掌握度必须 6 段，
 * 而且配额要说得出「今天还能做几个」。
 *
 * 用真库（临时文件）而不是桩：SQL 里的 `date(x,'localtime')`、`LEFT JOIN` 行为
 * 只有真 SQLite 能验证，桩会让这两处永远测不到。
 */
test('空账号的首页数据是完整的零值形状', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'english-dashboard-'))
  process.env.DB_PATH = path.join(dir, 'test.db')

  const { db, ensureSchema } = await import('../server/db')
  ensureSchema()

  db.prepare(
    'INSERT INTO users (id, email, nickname, is_guest, daily_goal, created_at) VALUES (?, ?, ?, 0, 20, ?)',
  ).run('u-empty', 'empty@example.com', '空账号', new Date().toISOString())

  const { readDashboard } = await import('../server/dashboard-data')
  const data = readDashboard('u-empty')

  assert.equal(data.trend.length, 30, '趋势正好 30 天')
  assert.equal(data.week.length, 7, '本周正好 7 天')
  assert.equal(data.mastery.length, 6, '掌握度六段')
  assert.deepEqual(
    data.trend.map((point) => point.questions),
    Array(30).fill(0),
    '没有作答时趋势全是 0',
  )
  assert.equal(data.trend[0].learned, 0)
  assert.equal(data.streak, 0)
  assert.equal(data.dueWords, 0)
  assert.equal(data.newWords, 0)
  assert.equal(data.notebookCount, 0)
  assert.equal(data.todayWords, 0)
  assert.equal(data.dailyGoal, 20)
  assert.equal(data.library.total, 0)
  assert.equal(data.lastAttempt, null)
  assert.equal(data.wordBook, null)
  assert.deepEqual(data.papers.byType, [])
  assert.equal(data.papers.finishedAttempts, 0)
  assert.equal(data.papers.averageAccuracy, 0)
  assert.equal(data.papers.quadrants.unanswered, 0)
  assert.equal(data.reviewQuota.cap, 60, '配额默认 60')
  assert.equal(data.reviewQuota.dueTotal, 0)
  assert.equal(data.reviewQuota.deferred, 0)
  assert.ok(data.reviewQuota.remaining > 0, '空账号今天还能复习')

  db.close()
})
