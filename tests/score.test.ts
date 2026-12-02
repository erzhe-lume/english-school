import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { PART_MAX, PASS_LINE, SCORE_MAX, estimateScore } from '../server/score'

/** 实现里统一保留一位小数，断言也按这个口径对齐 */
const r1 = (value: number) => Math.round(value * 10) / 10

describe('estimateScore', () => {
  it('三项满分相加正好 710', () => {
    assert.equal(PART_MAX.listening + PART_MAX.reading + PART_MAX.writing, SCORE_MAX)
    assert.equal(SCORE_MAX, 710)
  })

  it('满分时三项都拿满，总分会到 710 附近（写译封顶 90%）', () => {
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

  it('分项没有题时该分项是 0，但另一项有数据仍算有数据', () => {
    const result = estimateScore({
      listening: { correct: 0, total: 0 },
      reading: { correct: 10, total: 10 },
      selfScores: [],
    })
    assert.equal(result.listening, 0)
    assert.equal(result.reading, PART_MAX.reading)
    assert.equal(result.hasData, true)
    assert.equal(result.writingFallback, true)
  })

  it('什么都没做时 hasData 为 false，写译按兜底比例算但界面不会展示', () => {
    const result = estimateScore({
      listening: { correct: 0, total: 0 },
      reading: { correct: 0, total: 0 },
      selfScores: [],
    })
    assert.equal(result.hasData, false)
    assert.equal(result.total, r1(PART_MAX.writing * 0.62))
    assert.equal(result.passed, false)
    assert.ok(result.margin < 0)
  })

  it('自评 0 和 6 会被夹紧：0 等于没评，6 按 5 档算', () => {
    const zero = estimateScore({
      listening: { correct: 0, total: 25 },
      reading: { correct: 0, total: 30 },
      selfScores: [0],
    })
    assert.equal(zero.writingFallback, true)
    const high = estimateScore({
      listening: { correct: 0, total: 25 },
      reading: { correct: 0, total: 30 },
      selfScores: [6],
    })
    assert.equal(high.writing, r1(PART_MAX.writing * 0.9))
    assert.equal(high.writingFallback, false)
  })

  it('做对题数超过总题数时按满分夹紧', () => {
    const result = estimateScore({
      listening: { correct: 99, total: 25 },
      reading: { correct: 30, total: 30 },
      selfScores: [5, 5],
    })
    assert.equal(result.listening, PART_MAX.listening)
    assert.equal(result.total, r1(PART_MAX.listening + PART_MAX.reading + PART_MAX.writing * 0.9))
  })

  it('margin 和 passed 在 425 两侧都对得上', () => {
    const below = estimateScore({
      listening: { correct: 10, total: 25 },
      reading: { correct: 10, total: 30 },
      selfScores: [3],
    })
    assert.equal(below.passed, false)
    assert.equal(below.margin, r1(below.total - 425))
    assert.ok(below.margin < 0)

    const above = estimateScore({
      listening: { correct: 24, total: 25 },
      reading: { correct: 29, total: 30 },
      selfScores: [5, 5],
    })
    assert.equal(above.passed, true)
    assert.ok(above.margin > 0)
    assert.equal(above.margin, r1(above.total - 425))
  })

  it('只交了阅读部分时，听力按 0 计入而不是被当成满分', () => {
    const result = estimateScore({
      listening: { correct: 0, total: 25 },
      reading: { correct: 30, total: 30 },
      selfScores: [],
    })
    assert.equal(result.listening, 0)
    assert.equal(result.reading, PART_MAX.reading)
  })
})
