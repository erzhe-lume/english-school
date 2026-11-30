import test from 'node:test'
import assert from 'node:assert/strict'
import { formatDuration, levelLabel, masteryBucket, masteryLabel } from '../src/lib/format'

test('formatDuration：秒 / 分钟 / 分秒三档', () => {
  assert.equal(formatDuration(0), '0 秒')
  assert.equal(formatDuration(1000), '1 秒')
  assert.equal(formatDuration(59_000), '59 秒')
  assert.equal(formatDuration(59_999), '59 秒') // 未满一分钟不四舍五入成「1 分钟」
  assert.equal(formatDuration(60_000), '1 分钟')
  assert.equal(formatDuration(90_000), '1 分 30 秒')
  assert.equal(formatDuration(600_000), '10 分钟')
})

test('levelLabel：cet4/cet6 转展示标签，其他值原样大写', () => {
  assert.equal(levelLabel('cet4'), 'CET-4')
  assert.equal(levelLabel('CET6'), 'CET-6')
  assert.equal(levelLabel('cet6'), 'CET-6')
  assert.equal(levelLabel('other'), 'OTHER')
})

test('masteryLabel：十阶箱位按「下次复习有多远」说法一致', () => {
  assert.equal(masteryLabel(0), '待复习')
  assert.equal(masteryLabel(1), '今天')
  assert.equal(masteryLabel(2), '今天')
  assert.equal(masteryLabel(3), '几天内')
  assert.equal(masteryLabel(4), '几天内')
  assert.equal(masteryLabel(5), '一两周')
  assert.equal(masteryLabel(7), '一个月')
  assert.equal(masteryLabel(9), '两个月以上')
  // 越界值不应该跑到 undefined
  assert.equal(masteryLabel(99), '两个月以上')
  assert.equal(masteryLabel(-1), '待复习')
})

test('masteryBucket：十阶压成六个配色桶，和 dashboard 的分桶一致', () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((box) => masteryBucket(box)),
    [0, 1, 1, 2, 2, 3, 3, 4, 4, 5],
  )
  assert.equal(masteryBucket(-3), 0)
  assert.equal(masteryBucket(99), 5)
})
