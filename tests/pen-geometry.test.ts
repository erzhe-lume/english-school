import test from 'node:test'
import assert from 'node:assert/strict'
import { clampPoint, strokeNear } from '../src/lib/pen-geometry'

test('clampPoint：视口坐标转成本地 0–1 归一化坐标', () => {
  const rect = { left: 100, top: 50, width: 200, height: 100 }
  assert.deepEqual(clampPoint(100, 50, rect), { x: 0, y: 0 })
  assert.deepEqual(clampPoint(200, 100, rect), { x: 0.5, y: 0.5 })
  assert.deepEqual(clampPoint(300, 150, rect), { x: 1, y: 1 })
})

test('clampPoint：超出容器时夹到边界（手滑出画布不该产生负数坐标）', () => {
  const rect = { left: 100, top: 50, width: 200, height: 100 }
  assert.deepEqual(clampPoint(20, 10, rect), { x: 0, y: 0 })
  assert.deepEqual(clampPoint(900, 400, rect), { x: 1, y: 1 })
})

test('clampPoint：容器没布局或坐标非法时返回 null', () => {
  assert.equal(clampPoint(10, 10, { left: 0, top: 0, width: 0, height: 100 }), null)
  assert.equal(clampPoint(10, 10, { left: 0, top: 0, width: 100, height: 0 }), null)
  assert.equal(clampPoint(Number.NaN, 10, { left: 0, top: 0, width: 100, height: 100 }), null)
  assert.equal(clampPoint(10, Infinity, { left: 0, top: 0, width: 100, height: 100 }), null)
})

test('strokeNear：阈值内命中，阈值外不命中', () => {
  const stroke: Array<[number, number]> = [
    [0.5, 0.5],
    [0.52, 0.5],
  ]
  // 容器 1000×1000 时，归一点差 0.01 = 10px
  assert.equal(strokeNear(stroke, 0.5, 0.5, 1000, 1000, 13), true)
  assert.equal(strokeNear(stroke, 0.51, 0.5, 1000, 1000, 13), true)
  assert.equal(strokeNear(stroke, 0.6, 0.5, 1000, 1000, 13), false)
  assert.equal(strokeNear(stroke, 0.5, 0.9, 1000, 1000, 13), false)
})

test('strokeNear：阈值按像素算，宽高不等时仍按真实像素距离', () => {
  const stroke: Array<[number, number]> = [[0.5, 0.5]]
  // 1000×200 的容器里，纵向 0.05 = 10px（在 13px 内），横向 0.05 = 50px（在外）
  assert.equal(strokeNear(stroke, 0.5, 0.55, 1000, 200, 13), true)
  assert.equal(strokeNear(stroke, 0.55, 0.5, 1000, 200, 13), false)
})

test('strokeNear：空笔画与零尺寸容器不命中', () => {
  assert.equal(strokeNear([], 0.5, 0.5, 1000, 1000, 13), false)
  assert.equal(strokeNear([[0.5, 0.5]], 0.5, 0.5, 0, 0, 13), false)
})
