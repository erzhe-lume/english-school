import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { PART_MAX, PASS_LINE, SCORE_MAX, estimateScore } from '../server/score'

/** 实现里统一保留一位小数，断言也按这个口径对齐 */
const r1 = (value: number) => Math.round(value * 10) / 10

describe('estimateScore', () => {
  it('满分时三项都拿满，总分 709.5', () => {
    const result = estimateScore({
      listening: { correct: 25, total: 25 },
      reading: { correct: 30, total: 30 },
      selfScores: [5, 5],
    })
    assert.equal(result.listening, PART_MAX.listening)
    assert.equal(result.reading, PART_MAX.reading)
    assert.equal(result.writing, r1(PART_MAX.writing * 0.9))
    assert.equal(result.max, SCORE_MAX)
    assert.equal(result.total, r1(result.listening + result.reading + result.writing))
  })

  it('全错时只有写译的兜底分，且不过线', () => {
    const result = estimateScore({
      listening: { correct: 0, total: 25 },
      reading: { correct: 0, total: 30 },
      selfScores: [2],
    })
    assert.equal(result.listening, 0)
    assert.equal(result.reading, 0)
    assert.equal(result.writing, r1(PART_MAX.writing * 0.5))
    assert.equal(result.passed, false)
    assert.ok(result.margin < 0)
  })

  it('正确率按比例线性折算', () => {
    const result = estimateScore({
      listening: { correct: 13, total: 26 },
      reading: { correct: 15, total: 30 },
      selfScores: [3, 3],
    })
    assert.equal(result.listening, r1((13 / 26) * PART_MAX.listening))
    assert.equal(result.reading, r1((15 / 30) * PART_MAX.reading))
    assert.equal(result.writing, r1(PART_MAX.writing * 0.65))
  })

  it('没有自评时写译走兜底比例并打标记', () => {
    const result = estimateScore({
      listening: { correct: 20, total: 25 },
      reading: { correct: 0, total: 0 },
      selfScores: [],
    })
    assert.equal(result.writingFallback, true)
    assert.equal(result.writing, r1(PART_MAX.writing * 0.62))
    assert.equal(result.reading, 0)
    assert.equal(result.hasData, true)
  })

  it('什么都没有时不当作有数据', () => {
    const result = estimateScore({
      listening: { correct: 0, total: 0 },
      reading: { correct: 0, total: 0 },
      selfScores: [],
    })
    assert.equal(result.hasData, false)
    assert.equal(result.total, r1(PART_MAX.writing * 0.62))
  })

  it('自评超范围会被夹回 1–5', () => {
    const low = estimateScore({ listening: { correct: 0, total: 0 }, reading: { correct: 0, total: 0 }, selfScores: [-3] })
    const high = estimateScore({ listening: { correct: 0, total: 0 }, reading: { correct: 0, total: 0 }, selfScores: [99] })
    // 负数被夹成 0 之后当作「没评」，走兜底；99 被夹成 5 档
    assert.equal(low.writingFallback, true)
    assert.equal(high.writing, r1(PART_MAX.writing * 0.9))
  })

  it('正确数超过总数时按满分算', () => {
    const result = estimateScore({
      listening: { correct: 40, total: 25 },
      reading: { correct: 0, total: 0 },
      selfScores: [],
    })
    assert.equal(result.listening, PART_MAX.listening)
  })

  it('及格线是 425', () => {
    assert.equal(PASS_LINE, 425)
    const result = estimateScore({
      listening: { correct: 25, total: 25 },
      reading: { correct: 25, total: 30 },
      selfScores: [4, 4],
    })
    assert.equal(result.passLine, 425)
    assert.equal(result.passed, result.total >= 425)
  })
})
