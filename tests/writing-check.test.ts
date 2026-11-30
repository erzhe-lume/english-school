import assert from 'node:assert/strict'
import test from 'node:test'

import { checkWriting, pairTranslation } from '../src/lib/writingCheck'
import { scoreWriting, topicOverlap, writingFeedback } from '../src/lib/rubric'

/**
 * 写作体检与三维参考分是纯规则函数，出错时用户看到的是「莫名其妙的一段评语」，
 * 而不是报错 —— 所以这层必须有测试盯着阈值与文案分支。
 */

const GOOD_ESSAY = `Nowadays, whether college students should take part-time jobs has aroused wide discussion.
Some people believe that working part-time helps students gain practical experience, while others worry that it may distract them from study.
From my point of view, the benefits outweigh the drawbacks, although a balance must be kept.
First of all, a part-time job teaches students how to manage their time and money, which is rarely covered in class.
Moreover, it gives them a chance to meet people outside campus and to learn how to cooperate with others.
Therefore, as long as students do not let work take over their study, taking a part-time job is a sensible choice.`

test('checkWriting 数词、数句、数段', () => {
  const check = checkWriting(GOOD_ESSAY)
  assert.equal(check.paragraphs, 1)
  assert.ok(check.words > 90, `词数应大于 90，实际 ${check.words}`)
  assert.equal(check.sentences, 6)
  assert.ok(check.avgSentence > 10 && check.avgSentence < 40)
})

test('checkWriting 对空输入不崩', () => {
  const check = checkWriting('')
  assert.equal(check.words, 0)
  assert.equal(check.sentences, 0)
  assert.equal(check.paragraphs, 0)
  assert.ok(check.flags.some((flag) => flag.text.includes('词')))
})

test('checkWriting 抓长句与重复实词', () => {
  const longOne = `${'Students '.repeat(24)}should manage their time carefully because the final examination is coming soon and every minute counts for them.`
  const check = checkWriting(longOne)
  assert.ok(check.longSentences >= 1, `应识别出长句，实际 ${check.longSentences}`)
  const repeated = checkWriting(`${'practice '.repeat(6)}makes perfect. Practice every day and practice with purpose.`)
  assert.ok(
    repeated.repeated.some((item) => item.word === 'practice' && item.count >= 4),
    `应识别出重复的 practice，实际 ${JSON.stringify(repeated.repeated)}`,
  )
})

test('checkWriting 识别衔接词，缺转折时给出提示', () => {
  const withContrast = checkWriting(`${GOOD_ESSAY}\nHowever, everything has two sides.`)
  // connectives 是「转折 however」这种带类别的短语，不是裸词
  assert.ok(withContrast.connectives.some((item) => item.includes('however')), JSON.stringify(withContrast.connectives))
  const flat = checkWriting('I like reading. Reading is good. I read every day. Books are my friends. I learn a lot.')
  assert.ok(flat.flags.some((flag) => flag.text.includes('转折') || flag.text.includes('衔接')))
})

test('checkWriting 词数与段数不足都进 flags', () => {
  const short = checkWriting('English is useful for us.')
  assert.ok(short.flags.some((flag) => flag.level === 'warn' && flag.text.includes('词')))
  assert.ok(short.flags.some((flag) => flag.text.includes('段')))
})

test('writingFeedback 按级别给不同词数目标', () => {
  const check = checkWriting(GOOD_ESSAY)
  const cet4 = writingFeedback(check, 'cet4')
  const cet6 = writingFeedback(check, 'cet6')
  assert.ok(cet4.length > 0 && cet6.length > 0)
  // 六级要求更高：同一篇在四级可能已经够长，在六级仍可能被提示加长
  const cet6HasLength = cet6.some((item) => item.text.includes('词'))
  assert.ok(cet6HasLength || cet6.every((item) => item.tone === 'good'))
})

test('scoreWriting 三维都在 1–5，总分不超过 15', () => {
  const score = scoreWriting(checkWriting(GOOD_ESSAY), 'cet6')
  assert.equal(score.dimensions.length, 3)
  assert.equal(score.max, 15)
  assert.ok(score.total > 0 && score.total <= 15)
  for (const dimension of score.dimensions) {
    assert.ok(dimension.score >= 1 && dimension.score <= 5, `${dimension.label} 分数越界：${dimension.score}`)
    assert.ok(dimension.anchor.length > 0, `${dimension.label} 缺锚点文案`)
  }
  assert.ok(score.disclaimer.includes('不是阅卷'))
})

test('scoreWriting 对烂作文给低分而不是报错', () => {
  const score = scoreWriting(checkWriting('I like English.'), 'cet4')
  assert.ok(score.total <= 9, `空短作文总分应偏低，实际 ${score.total}`)
})

test('topicOverlap 能看出跑题', () => {
  const onTopic = topicOverlap(GOOD_ESSAY, 'Should college students take part-time jobs?')
  const offTopic = topicOverlap(GOOD_ESSAY, 'The influence of climate change on coastal cities')
  assert.ok(onTopic.hits.length > 0, `切题时应命中主题词，实际主题词 ${JSON.stringify(onTopic.topicWords)}`)
  assert.ok(onTopic.hits.length > offTopic.hits.length, `切题命中应更多：${onTopic.hits.length} vs ${offTopic.hits.length}`)
  assert.equal(onTopic.offTopic, false)
  assert.equal(offTopic.offTopic, true, '跑题时 offTopic 应为 true')
})

test('pairTranslation 与写作体检互不干扰（同一段中英各半）', () => {
  const pairs = pairTranslation('中国茶文化历史悠久。如今，越来越多的人喜欢喝茶。', 'Chinese tea culture has a long history. Today more and more people enjoy tea.')
  assert.equal(pairs.length, 2)
  assert.ok(pairs[0].en.toLowerCase().includes('tea'))
})
