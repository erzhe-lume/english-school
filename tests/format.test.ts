import test from 'node:test'
import assert from 'node:assert/strict'
import { formatDuration, levelLabel, masteryLabel } from '../src/lib/format'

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

test('masteryLabel：六个箱位各有说法', () => {
  assert.equal(masteryLabel(0), '待复习')
  assert.equal(masteryLabel(1), '刚记住')
  assert.equal(masteryLabel(2), '有印象')
  assert.equal(masteryLabel(3), '较熟')
  assert.equal(masteryLabel(4), '熟')
  assert.equal(masteryLabel(5), '很熟')
  // 越界值不应该跑到 undefined
  assert.equal(masteryLabel(9), '很熟')
  assert.equal(masteryLabel(-1), '待复习')
})
