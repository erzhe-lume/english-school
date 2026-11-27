import test from 'node:test'
import assert from 'node:assert/strict'
import { INTERVALS, MAX_BOX, intervalForBox, nextBox } from '../server/srs-schedule'

const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE

test('INTERVALS：六档间隔从 10 分钟到 15 天', () => {
  assert.equal(INTERVALS.length, 6)
  assert.equal(INTERVALS[0], 10 * MINUTE)
  assert.equal(INTERVALS[1], DAY)
  assert.equal(INTERVALS[5], 15 * DAY)
  assert.equal(MAX_BOX, 5)
})

test('intervalForBox：越界箱位夹到两端，不返回 undefined', () => {
  assert.equal(intervalForBox(0), 10 * MINUTE)
  assert.equal(intervalForBox(3), 4 * DAY)
  assert.equal(intervalForBox(5), 15 * DAY)
  assert.equal(intervalForBox(99), 15 * DAY)
  assert.equal(intervalForBox(-3), 10 * MINUTE)
  assert.equal(intervalForBox(Number.NaN), 10 * MINUTE)
  // 每个箱位的间隔必须严格递增，否则「越熟越早复习」
  for (let box = 1; box <= MAX_BOX; box += 1) {
    assert.ok(intervalForBox(box) > intervalForBox(box - 1), `box ${box} 的间隔应大于 box ${box - 1}`)
  }
})

test('nextBox：认识的升一箱，封顶 5', () => {
  assert.equal(nextBox(0, 'known'), 1)
  assert.equal(nextBox(4, 'known'), 5)
  assert.equal(nextBox(5, 'known'), 5)
})

test('nextBox：模糊原地不动', () => {
  assert.equal(nextBox(0, 'fuzzy'), 0)
  assert.equal(nextBox(3, 'fuzzy'), 3)
  assert.equal(nextBox(5, 'fuzzy'), 5)
})

test('nextBox：不认识归零重新开始', () => {
  assert.equal(nextBox(0, 'unknown'), 0)
  assert.equal(nextBox(4, 'unknown'), 0)
  assert.equal(nextBox(5, 'unknown'), 0)
})

test('nextBox：脏箱位先夹进合法区间再算', () => {
  assert.equal(nextBox(-4, 'known'), 1)
  assert.equal(nextBox(99, 'known'), 5)
  assert.equal(nextBox(Number.NaN, 'fuzzy'), 0)
})
