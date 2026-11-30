import test from 'node:test'
import assert from 'node:assert/strict'

import {
  computeStreak,
  localDayKey,
  pad,
  shiftDay,
  startOfLocalDay,
  weekdayLabel,
} from '../shared/day'

test('pad 补到两位', () => {
  assert.equal(pad(3), '03')
  assert.equal(pad(12), '12')
})

test('localDayKey 用本地日期、月份与日都补零', () => {
  assert.equal(localDayKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05')
  assert.equal(localDayKey(new Date(2026, 10, 30, 0, 1)), '2026-11-30')
})

test('startOfLocalDay 落在本地零点', () => {
  const start = startOfLocalDay(new Date(2026, 10, 30, 21, 7, 43, 250))
  assert.equal(start.getHours(), 0)
  assert.equal(start.getMinutes(), 0)
  assert.equal(start.getSeconds(), 0)
  assert.equal(start.getMilliseconds(), 0)
  assert.equal(localDayKey(start), '2026-11-30')
})

test('shiftDay 能跨月与跨年', () => {
  assert.equal(localDayKey(shiftDay(new Date(2026, 2, 1), -1)), '2026-02-28')
  assert.equal(localDayKey(shiftDay(new Date(2026, 0, 1), -1)), '2025-12-31')
  assert.equal(localDayKey(shiftDay(new Date(2026, 11, 31), 1)), '2027-01-01')
  // 闰年 2 月
  assert.equal(localDayKey(shiftDay(new Date(2028, 2, 1), -1)), '2028-02-29')
})

test('weekdayLabel 今天写「今天」，其余写星期几', () => {
  const today = new Date(2026, 10, 30) // 2026-11-30 是周一
  assert.equal(weekdayLabel(today, '2026-11-30'), '今天')
  assert.equal(weekdayLabel(today, '2026-11-29'), '一')
  assert.equal(weekdayLabel(new Date(2026, 11, 6), '2026-11-30'), '日')
})

test('computeStreak 从今天往回数，允许从昨天起算', () => {
  const now = new Date(2026, 10, 30, 9, 0)
  assert.equal(computeStreak(new Set(), now), 0)
  assert.equal(computeStreak(new Set(['2026-11-30']), now), 1)
  assert.equal(computeStreak(new Set(['2026-11-30', '2026-11-29', '2026-11-28']), now), 3)
  // 今天还没做题：从昨天开始算，不能显示 0
  assert.equal(computeStreak(new Set(['2026-11-29', '2026-11-28']), now), 2)
  // 断了一天就归零
  assert.equal(computeStreak(new Set(['2026-11-28', '2026-11-27']), now), 0)
})
