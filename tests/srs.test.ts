import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FAST_MS,
  INTERVALS,
  MAX_BOX,
  SLOW_MS,
  describeBox,
  describeInterval,
  intervalForBox,
  nextBox,
} from '../shared/srs'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

test('INTERVALS：十阶艾宾浩斯阶梯，5 分钟到 60 天', () => {
  assert.equal(INTERVALS.length, 10)
  assert.equal(INTERVALS[0], 5 * MINUTE)
  assert.equal(INTERVALS[1], 30 * MINUTE)
  assert.equal(INTERVALS[2], 12 * HOUR)
  assert.equal(INTERVALS[3], DAY)
  assert.equal(INTERVALS[9], 60 * DAY)
  assert.equal(MAX_BOX, 9)
})

test('intervalForBox：越界箱位夹到两端，不返回 undefined', () => {
  assert.equal(intervalForBox(0), 5 * MINUTE)
  assert.equal(intervalForBox(4), 2 * DAY)
  assert.equal(intervalForBox(9), 60 * DAY)
  assert.equal(intervalForBox(99), 60 * DAY)
  assert.equal(intervalForBox(-3), 5 * MINUTE)
  assert.equal(intervalForBox(Number.NaN), 5 * MINUTE)
  // 严格递增，否则会出现「越熟越早复习」
  for (let box = 1; box <= MAX_BOX; box += 1) {
    assert.ok(intervalForBox(box) > intervalForBox(box - 1), `box ${box} 的间隔应大于 box ${box - 1}`)
  }
  // 曲线形状：前几天拉得快，后期翻倍
  assert.ok(intervalForBox(1) / intervalForBox(0) >= 2)
  assert.equal(intervalForBox(9) / intervalForBox(8), 2)
})

test('nextBox：认识升一阶，封顶九阶', () => {
  assert.equal(nextBox(0, 'known'), 1)
  assert.equal(nextBox(8, 'known'), 9)
  assert.equal(nextBox(9, 'known'), 9)
})

test('nextBox：连续答对三次且没记错，一次跳两阶', () => {
  assert.equal(nextBox(0, 'known', { correct: 3, wrong: 0 }), 2)
  assert.equal(nextBox(3, 'known', { correct: 5, wrong: 0 }), 5)
  assert.equal(nextBox(8, 'known', { correct: 9, wrong: 0 }), 9)
  // 记错过就不再加速，老老实实一阶一阶走
  assert.equal(nextBox(3, 'known', { correct: 9, wrong: 1 }), 4)
  assert.equal(nextBox(0, 'known', { correct: 1, wrong: 0 }), 1)
})

test('nextBox：模糊原地不动', () => {
  assert.equal(nextBox(0, 'fuzzy'), 0)
  assert.equal(nextBox(3, 'fuzzy'), 3)
  assert.equal(nextBox(9, 'fuzzy'), 9)
  assert.equal(nextBox(4, 'fuzzy', { correct: 9, wrong: 0 }), 4)
})

test('nextBox：不认识归零，当天 5 分钟后重来', () => {
  assert.equal(nextBox(0, 'unknown'), 0)
  assert.equal(nextBox(4, 'unknown'), 0)
  assert.equal(nextBox(9, 'unknown'), 0)
})

test('nextBox：脏箱位先夹进合法区间再算', () => {
  assert.equal(nextBox(-4, 'known'), 1)
  assert.equal(nextBox(99, 'known'), 9)
  assert.equal(nextBox(Number.NaN, 'fuzzy'), 0)
})

test('nextBox：回忆耗时参与调速 —— 快答多升一阶', () => {
  assert.ok(FAST_MS < SLOW_MS)
  // 秒答：比常规多走一阶
  assert.equal(nextBox(0, 'known', undefined, FAST_MS), 2)
  assert.equal(nextBox(0, 'known', undefined, 1200), 2)
  // 已经在高位就只到顶，不会溢出
  assert.equal(nextBox(9, 'known', undefined, 1200), 9)
  assert.equal(nextBox(MAX_BOX - 1, 'known', undefined, 1200), MAX_BOX)
  // 连对加速与快答叠加：2 + 1
  assert.equal(nextBox(0, 'known', { correct: 3, wrong: 0 }, 1200), 3)
})

test('nextBox：想太久这一阶不升（但也不会倒退）', () => {
  // 慢答把「升一阶」抵掉，等于原地：这正是「背过又忘」的来源，宁可不升
  assert.equal(nextBox(0, 'known', undefined, SLOW_MS), 0)
  assert.equal(nextBox(4, 'known', undefined, 30_000), 4)
  // 连对加速也会被抵掉一阶，而不是直接归零
  assert.equal(nextBox(0, 'known', { correct: 3, wrong: 0 }, SLOW_MS), 1)
  // 恰好卡在线上算慢答；比 FAST_MS 慢一点的中间档仍是常规
  assert.equal(nextBox(0, 'known', undefined, SLOW_MS - 1), 1)
  assert.equal(nextBox(0, 'known', undefined, FAST_MS + 1), 1)
})

test('nextBox：模糊与不认识不吃耗时修正', () => {
  assert.equal(nextBox(3, 'fuzzy', undefined, 500), 3)
  assert.equal(nextBox(3, 'fuzzy', undefined, 30_000), 3)
  assert.equal(nextBox(5, 'unknown', undefined, 500), 0)
  assert.equal(nextBox(5, 'unknown', undefined, 30_000), 0)
  // 没传耗时（老客户端 / 数据缺失）等同于不限速
  assert.equal(nextBox(0, 'known'), 1)
  assert.equal(nextBox(0, 'known', undefined, 0), 1)
})

test('describeInterval：间隔说成人话', () => {
  assert.equal(describeInterval(5 * MINUTE), '5 分钟后')
  assert.equal(describeInterval(30 * MINUTE), '30 分钟后')
  assert.equal(describeInterval(12 * HOUR), '12 小时后')
  assert.equal(describeInterval(DAY), '1 天后')
  assert.equal(describeInterval(60 * DAY), '60 天后')
  assert.equal(describeInterval(0), '1 分钟后')
  assert.equal(describeBox(0), '5 分钟后')
  assert.equal(describeBox(MAX_BOX), '60 天后')
})
