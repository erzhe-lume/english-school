import test from 'node:test'
import assert from 'node:assert/strict'
import { splitEnglishSentences, splitSentenceSpans } from '../shared/sentence'

test('splitEnglishSentences 按句末标点切，并去掉句间空白', () => {
  assert.deepEqual(splitEnglishSentences('This is it. That is it? Those are they!'), [
    'This is it.',
    'That is it?',
    'Those are they!',
  ])
  assert.deepEqual(splitEnglishSentences('It ended.   \n\n   Next one starts.'), ['It ended.', 'Next one starts.'])
  assert.deepEqual(splitEnglishSentences(''), [])
  assert.deepEqual(splitEnglishSentences('   \n  '), [])
})

test('splitEnglishSentences 不切头衔与常见缩写', () => {
  assert.deepEqual(splitEnglishSentences('Mr. Smith met Dr. Brown at the St. Louis office.'), [
    'Mr. Smith met Dr. Brown at the St. Louis office.',
  ])
  assert.deepEqual(splitEnglishSentences('Martin Luther King Jr. said hello. He waved.'), [
    'Martin Luther King Jr. said hello.',
    'He waved.',
  ])
  assert.deepEqual(splitEnglishSentences('See Fig. 3 and the No. 5 bus, etc. Nothing else.'), [
    'See Fig. 3 and the No. 5 bus, etc.',
    'Nothing else.',
  ])
})

test('splitEnglishSentences 不切国名缩写与首字母', () => {
  assert.deepEqual(splitEnglishSentences('U. S. policies have changed since 2008. They spread.'), [
    'U. S. policies have changed since 2008.',
    'They spread.',
  ])
  assert.deepEqual(splitEnglishSentences('The bacteria E. coli are common.'), ['The bacteria E. coli are common.'])
  assert.deepEqual(splitEnglishSentences('The report was written by M. R. Ricci in 2019. It was long.'), [
    'The report was written by M. R. Ricci in 2019.',
    'It was long.',
  ])
  assert.deepEqual(splitEnglishSentences('M.R. Ricci wrote it.'), ['M.R. Ricci wrote it.'])
})

test('splitEnglishSentences 不切小数与域名', () => {
  assert.deepEqual(splitEnglishSentences('It grew 3.5 percent last year. That is a lot.'), [
    'It grew 3.5 percent last year.',
    'That is a lot.',
  ])
  assert.deepEqual(splitEnglishSentences('The company raised $9. 5 million in 2019.'), [
    'The company raised $9. 5 million in 2019.',
  ])
  assert.deepEqual(splitEnglishSentences('Schools like Udemy and Lynda. com offer deals.'), [
    'Schools like Udemy and Lynda. com offer deals.',
  ])
})

test('splitEnglishSentences 认 a.m. / p.m. 可以收句', () => {
  assert.deepEqual(splitEnglishSentences('Dr. Smith arrived at 9 a.m. He was early.'), [
    'Dr. Smith arrived at 9 a.m.',
    'He was early.',
  ])
})

test('splitEnglishSentences 把漏空格的句末切开，缩写与域名仍合着', () => {
  // 原文抽取时把空格丢了（`progress.There's`），仍应是一句一处
  assert.deepEqual(splitEnglishSentences("Small progress.There's a habit that hurts."), [
    'Small progress.',
    "There's a habit that hurts.",
  ])
  assert.deepEqual(splitEnglishSentences('He met Mr.Smith at the U.S.Army base.'), [
    'He met Mr.Smith at the U.S.Army base.',
  ])
  assert.deepEqual(splitEnglishSentences('It ended.Then it began.'), ['It ended.', 'Then it began.'])
  assert.deepEqual(splitEnglishSentences('The firm is Lynda.com and it hires.'), ['The firm is Lynda.com and it hires.'])
})

test('splitEnglishSentences 把收尾引号留在本句', () => {
  assert.deepEqual(splitEnglishSentences('He said, "I believe in it." Then he left.'), [
    'He said, "I believe in it."',
    'Then he left.',
  ])
  // 原文漏空格（`solutions.”In`）也要切开
  assert.deepEqual(splitEnglishSentences('It led to temporary “solutions.”In Nigeria they spend a lot.'), [
    'It led to temporary “solutions.”',
    'In Nigeria they spend a lot.',
  ])
})

test('splitEnglishSentences 把引号后的续写合回同句', () => {
  assert.deepEqual(splitEnglishSentences('"Does nature return by itself?" asks Arnout Asjes in his book.'), [
    '"Does nature return by itself?" asks Arnout Asjes in his book.',
  ])
})

test('splitEnglishSentences 处理省略号与连续标点', () => {
  // 省略号后接大写视为换句；接小写是续写（与 `…" asks Arnout` 同一条规则）
  assert.deepEqual(splitEnglishSentences('I do not know... Maybe he will come. Or not.'), [
    'I do not know...',
    'Maybe he will come.',
    'Or not.',
  ])
  assert.deepEqual(splitEnglishSentences('I do not know... maybe he will come.'), ['I do not know... maybe he will come.'])
  assert.deepEqual(splitEnglishSentences('Really?! Yes.'), ['Really?!', 'Yes.'])
})

test('splitSentenceSpans 的偏移与原文严丝合缝', () => {
  const text = 'A sentence. Another one! Third? Last.'
  const spans = splitSentenceSpans(text)
  assert.equal(spans.length, 4)
  for (const span of spans) {
    assert.equal(text.slice(span.start, span.end), span.text)
    assert.equal(span.text, span.text.trim())
  }
  // 相邻两段之间只能剩空白，否则说明有字被切丢了
  for (let index = 1; index < spans.length; index += 1) {
    assert.match(text.slice(spans[index - 1].end, spans[index].start), /^\s*$/)
  }
  assert.equal(text.slice(0, spans[0].start), '')
  assert.equal(text.slice(spans.at(-1)!.end), '')
})
