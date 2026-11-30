/**
 * 拼写练习的字符推进规则。
 *
 * 词表里有 `up-to-date`、`well-off`、`dispose of` 这类带连字符/空格的词，
 * 但屏幕键盘只给 26 个字母。以前的实现直接拿 `word[typed.length]` 当期望字符，
 * 光标走到 `-` 或空格那一位就永远对不上，这个词就练不完了。
 *
 * 规则：非字母位自动填好、不计入错误；退格时先退自动填的部分。
 */

const LETTER = /[a-z]/i

export function isLetterChar(char: string): boolean {
  return LETTER.test(char)
}

/** 词里第 index 位是否要用户自己敲。 */
export function isTypeable(word: string, index: number): boolean {
  return index >= 0 && index < word.length && isLetterChar(word[index])
}

/** 把 typed 后面紧跟的非字母位（连字符、空格、撇号）补进去，typed 永远是 word 的前缀。 */
export function settle(word: string, typed: string): string {
  let result = typed
  while (result.length < word.length && !isLetterChar(word[result.length])) {
    result += word[result.length]
  }
  return result
}

/** 所有字母都敲完了（自动补的连字符/空格不算）。 */
export function isSpelled(word: string, typed: string): boolean {
  return settle(word, typed).length >= word.length
}

export type SpellStep = {
  /** 推进后的输入（非字母位已自动补齐） */
  typed: string
  /** 这次输入是否正确 */
  ok: boolean
  /** 期望的字母（没得敲了就是 null） */
  expected: string | null
  /** 是否已拼完 */
  done: boolean
}

/** 敲一个字母。 */
export function typeLetter(word: string, typed: string, letter: string): SpellStep {
  const settled = settle(word, typed)
  if (settled.length >= word.length) {
    return { typed: settled, ok: false, expected: null, done: true }
  }
  const expected = word[settled.length]
  if (letter.toLowerCase() !== expected.toLowerCase()) {
    return { typed: settled, ok: false, expected, done: false }
  }
  const next = settle(word, settled + expected)
  return { typed: next, ok: true, expected, done: next.length >= word.length }
}

/** 提示下一个字母（跳过它前面的连字符/空格）。 */
export function hintLetter(word: string, typed: string): SpellStep {
  const settled = settle(word, typed)
  if (settled.length >= word.length) {
    return { typed: settled, ok: true, expected: null, done: true }
  }
  const expected = word[settled.length]
  const next = settle(word, settled + expected)
  return { typed: next, ok: true, expected, done: next.length >= word.length }
}

/** 整段输入（粘贴/输入法）逐字对齐，遇到第一个对不上的就停。 */
export function typeText(word: string, typed: string, text: string): SpellStep & { mismatch: string | null } {
  let current = settle(word, typed)
  let mismatch: string | null = null
  for (const char of Array.from(text)) {
    if (!isLetterChar(char)) continue
    if (current.length >= word.length) break
    const step = typeLetter(word, current, char)
    if (!step.ok) {
      mismatch = char
      break
    }
    current = step.typed
  }
  const done = current.length >= word.length
  const expected = done ? null : word[current.length]
  return { typed: current, ok: mismatch === null, expected, done, mismatch }
}

/**
 * 退格：先退掉自动补上的连字符/空格，再退一个字母；不超过 locked（提示已给的位数）。
 * `locked` 记的是「已经替你填了多少个字符」，含自动补的非字母位。
 */
export function backspace(word: string, typed: string, locked: number): string {
  let next = typed
  while (next.length > 0 && !isLetterChar(next[next.length - 1])) next = next.slice(0, -1)
  if (next.length <= locked) return settle(word, next)
  return settle(word, next.slice(0, -1))
}

/** 还剩几个字母要敲（用于进度文案）。 */
export function remainingLetters(word: string, typed: string): number {
  const settled = settle(word, typed)
  let count = 0
  for (let i = settled.length; i < word.length; i += 1) if (isLetterChar(word[i])) count += 1
  return count
}

/** 单词里需要用户自己敲的字母总数。 */
export function letterCount(word: string): number {
  return Array.from(word).filter(isLetterChar).length
}
