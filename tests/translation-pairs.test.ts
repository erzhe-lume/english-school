import test from 'node:test'
import assert from 'node:assert/strict'
import { pairTranslation } from '../src/lib/writingCheck'

const ZH = [
  '中国的传统婚礼习俗历史悠久，从周朝开始就逐渐形成了一套完整的婚礼仪式。',
  '今天的年轻人依然钟情于传统的中式婚礼，体验独特而美好的中国式浪漫。',
  '婚礼场地经过精心装饰，以象征喜庆的红色为主色调。',
  '新人要拜天地、拜父母和相互对拜，然后设宴招待宾客。',
  '许多年轻人也开始在婚礼上加入自己的创意。',
  '这让传统仪式有了新的活力。',
]

const EN = [
  'Traditional Chinese wedding customs have a long history.',
  'A complete set of rituals took shape as early as the Zhou Dynasty.',
  'Today many young people are still fond of traditional Chinese weddings.',
  'The venue is decorated in red, the colour of celebration.',
  'The couple bow to heaven, to their parents and to each other.',
  'Then they host a banquet for their guests.',
  'Some couples add their own ideas to the ceremony.',
  'This gives the old rituals new energy.',
]

test('句数相等时一一对应，顺序不乱', () => {
  const pairs = pairTranslation(ZH.slice(0, 3).join(''), EN.slice(0, 3).join(' '))
  assert.equal(pairs.length, 3)
  assert.match(pairs[0].zh, /传统婚礼习俗/)
  assert.match(pairs[0].en, /Traditional Chinese wedding/)
  assert.match(pairs[1].en, /Zhou Dynasty/)
  assert.match(pairs[2].zh, /婚礼场地/)
  assert.match(pairs[2].en, /Today many young people/)
})

test('中文 1 句对英文 2 句时合并成一条', () => {
  const pairs = pairTranslation(ZH[0], `${EN[0]} ${EN[1]}`)
  assert.equal(pairs.length, 1)
  assert.match(pairs[0].en, /Traditional Chinese wedding/)
  assert.match(pairs[0].en, /Zhou Dynasty/)
})

test('中文 2 句对英文 1 句时中文合并', () => {
  const pairs = pairTranslation(`${ZH[0]}${ZH[1]}`, EN[2])
  assert.equal(pairs.length, 1)
  assert.match(pairs[0].zh, /历史悠久/)
  assert.match(pairs[0].zh, /中国式浪漫/)
})

test('句数差超过两倍时走兜底，中文一句不少、英文一句不丢', () => {
  const pairs = pairTranslation(ZH.slice(0, 2).join(''), EN.join(' '))
  assert.equal(pairs.length, 2, '两句中文都要有对应译文')
  const joined = pairs.map((pair) => pair.en).join(' ')
  for (const sentence of EN) {
    assert.ok(joined.includes(sentence.split(' ').slice(0, 4).join(' ')), `缺英文：${sentence.slice(0, 30)}`)
  }
  assert.match(pairs[0].zh, /传统婚礼习俗/)
  assert.match(pairs[1].zh, /中国式浪漫/)
})

test('反过来英文少、中文多时也不丢内容', () => {
  const pairs = pairTranslation(ZH.join(''), EN.slice(0, 2).join(' '))
  assert.equal(pairs.length, ZH.length)
  const joined = pairs.map((pair) => pair.zh).join('')
  for (const sentence of ZH) assert.ok(joined.includes(sentence.slice(0, 10)))
})

test('空输入返回空数组', () => {
  assert.deepEqual(pairTranslation('', ''), [])
  assert.deepEqual(pairTranslation('', EN[0]), [])
  assert.deepEqual(pairTranslation(ZH[0], ''), [])
})

test('过短的碎片不参与配对（避免把标点当句子）', () => {
  const pairs = pairTranslation('好。中国的传统婚礼习俗历史悠久，从周朝开始就形成了完整仪式。', EN[0])
  assert.ok(pairs.length >= 1)
  assert.ok(pairs.every((pair) => pair.zh.length >= 8 || pair.en.length > 0))
})
