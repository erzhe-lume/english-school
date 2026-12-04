import test from 'node:test'
import assert from 'node:assert/strict'
import { isSelectionCorrect, normalizeOption, tallyQuadrants } from '../server/scoring'

test('normalizeOption：去空格、转大写、只认 A–R', () => {
  assert.equal(normalizeOption('a'), 'A')
  assert.equal(normalizeOption('  c '), 'C')
  assert.equal(normalizeOption('P'), 'P')
  // 长篇阅读（matching）有 17–18 个段落，答案会到 Q / R；原先只认到 P，
  // 选 Q/R 直接 400、交卷按未答判错。
  assert.equal(normalizeOption('Q'), 'Q')
  assert.equal(normalizeOption(' r '), 'R')
  assert.equal(normalizeOption(''), null)
  assert.equal(normalizeOption('AB'), null)
  assert.equal(normalizeOption('S'), null)
  assert.equal(normalizeOption('1'), null)
  assert.equal(normalizeOption(null), null)
  assert.equal(normalizeOption(undefined), null)
  assert.equal(normalizeOption(3), null)
})

test('isSelectionCorrect：大小写与空格不敏感，空选永远算错', () => {
  assert.equal(isSelectionCorrect('a', 'A'), true)
  assert.equal(isSelectionCorrect(' B ', 'b'), true)
  assert.equal(isSelectionCorrect('A', 'B'), false)
  assert.equal(isSelectionCorrect(null, 'A'), false)
  assert.equal(isSelectionCorrect('', 'A'), false)
  assert.equal(isSelectionCorrect('A', null), false)
  assert.equal(isSelectionCorrect(null, null), false)
  // 空答案与空选中不能因为「两边都是 null」而被判成答对
  assert.equal(isSelectionCorrect(undefined, undefined), false)
})

test('tallyQuadrants：五个桶各归各位', () => {
  const result = tallyQuadrants([
    { selected: 'A', uncertain: null, isCorrect: true }, // 自信正确
    { selected: 'A', uncertain: 'A', isCorrect: true }, // 蒙对（标了不确定）
    { selected: 'B', uncertain: null, isCorrect: false }, // 自信错
    { selected: 'C', uncertain: 'C', isCorrect: false }, // 不确定地错
    { selected: null, uncertain: null, isCorrect: null }, // 未作答
  ])
  assert.deepEqual(result.quadrants, {
    confidentCorrect: 1,
    uncertainCorrect: 1,
    confidentWrong: 1,
    uncertainWrong: 1,
    unanswered: 1,
  })
  assert.equal(result.correct, 2)
  assert.equal(result.total, 5)
})

test('tallyQuadrants：不确定标记与选中项不同则视为没标', () => {
  const result = tallyQuadrants([{ selected: 'A', uncertain: 'C', isCorrect: true }])
  assert.equal(result.quadrants.confidentCorrect, 1)
  assert.equal(result.quadrants.uncertainCorrect, 0)
})

test('tallyQuadrants：空列表与全空作答', () => {
  assert.deepEqual(tallyQuadrants([]), {
    quadrants: {
      confidentCorrect: 0,
      uncertainCorrect: 0,
      confidentWrong: 0,
      uncertainWrong: 0,
      unanswered: 0,
    },
    correct: 0,
    total: 0,
  })
  const blanks = tallyQuadrants([
    { selected: null, uncertain: null, isCorrect: null },
    { selected: null, uncertain: null, isCorrect: false },
  ])
  // 没选中一律记「未作答」，不因为历史 is_correct 落库值而被算进错题
  assert.equal(blanks.quadrants.unanswered, 2)
  assert.equal(blanks.correct, 0)
  assert.equal(blanks.total, 2)
})
