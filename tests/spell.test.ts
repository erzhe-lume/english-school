import assert from 'node:assert/strict'
import test from 'node:test'

import {
  backspace,
  hintLetter,
  isSpelled,
  letterCount,
  remainingLetters,
  settle,
  typeLetter,
  typeText,
} from '../src/lib/spell.ts'

const HYPHEN = 'up-to-date'
const SPACE = 'dispose of'
const PLAIN = 'abandon'

test('settle 补上紧跟的非字母位', () => {
  assert.equal(settle(HYPHEN, 'up'), 'up-')
  assert.equal(settle(HYPHEN, 'upt'), 'upt')
  assert.equal(settle(SPACE, 'dispose'), 'dispose ')
  assert.equal(settle(PLAIN, 'ab'), 'ab')
  assert.equal(settle(PLAIN, ''), '')
})

test('带连字符的词能一路敲完', () => {
  let typed = ''
  for (const char of ['u', 'p', 't', 'o', 'd', 'a', 't', 'e']) {
    const step = typeLetter(HYPHEN, typed, char)
    assert.equal(step.ok, true, `敲 ${char} 应该正确（当前 ${typed}）`)
    typed = step.typed
  }
  assert.equal(typed, HYPHEN)
  assert.equal(isSpelled(HYPHEN, typed), true)
})

test('带空格的词能一路敲完', () => {
  let typed = ''
  for (const char of 'disposeof') {
    const step = typeLetter(SPACE, typed, char)
    assert.equal(step.ok, true, `敲 ${char} 应该正确`)
    typed = step.typed
  }
  assert.equal(typed, 'dispose of')
  assert.equal(isSpelled(SPACE, typed), true)
})

test('连字符那一位不接受字母也不会卡住', () => {
  const step = typeLetter(HYPHEN, 'up', 'x')
  assert.equal(step.ok, false)
  assert.equal(step.expected, 't')
  assert.equal(step.typed, 'up-')
})

test('大小写不敏感', () => {
  assert.equal(typeLetter(PLAIN, 'a', 'B').ok, true)
  assert.equal(typeLetter('Abandon', 'a', 'b').ok, true)
})

test('拼完再敲不再推进', () => {
  const step = typeLetter(PLAIN, PLAIN, 'x')
  assert.equal(step.done, true)
  assert.equal(step.typed, PLAIN)
})

test('hintLetter 跳过连字符', () => {
  const step = hintLetter(HYPHEN, 'up')
  assert.equal(step.expected, 't')
  assert.equal(step.typed, 'up-t')
  assert.equal(hintLetter(SPACE, 'dispose').typed, 'dispose o')
})

test('typeText 整段粘贴逐字对齐', () => {
  const whole = typeText(HYPHEN, '', 'uptodate')
  assert.equal(whole.typed, HYPHEN)
  assert.equal(whole.done, true)
  assert.equal(whole.mismatch, null)

  const partial = typeText(HYPHEN, '', 'upxtodate')
  assert.equal(partial.typed, 'up-')
  assert.equal(partial.mismatch, 'x')
  assert.equal(partial.done, false)
})

test('backspace 先退自动补的非字母位', () => {
  assert.equal(backspace(HYPHEN, 'up-', 0), 'u')
  assert.equal(backspace(HYPHEN, 'up-to', 0), 'up-t')
  assert.equal(backspace(PLAIN, 'ab', 0), 'a')
})

test('backspace 不越过 locked', () => {
  assert.equal(backspace(PLAIN, 'ab', 2), 'ab')
  assert.equal(backspace(PLAIN, 'abc', 2), 'ab')
  assert.equal(backspace(HYPHEN, 'up-t', 3), 'up-')
})

test('letterCount 与 remainingLetters 只数字母', () => {
  assert.equal(letterCount(HYPHEN), 8)
  assert.equal(letterCount(SPACE), 9)
  assert.equal(remainingLetters(HYPHEN, 'up'), 6)
  assert.equal(remainingLetters(HYPHEN, HYPHEN), 0)
})
