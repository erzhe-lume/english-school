import test from 'node:test'
import assert from 'node:assert/strict'
import { phoneticLabel } from '../src/lib/wordText'

test('phoneticLabel：数据里的斜杠与方括号都收成一对 /…/', () => {
  assert.equal(phoneticLabel('/əˈbændən/'), '/əˈbændən/')
  assert.equal(phoneticLabel("[di'preʃәn]"), "/di'preʃən/")
  assert.equal(phoneticLabel(''), '')
  assert.equal(phoneticLabel('   '), '')
})

test('phoneticLabel：次重音符被写成句点时不留脏点', () => {
  // 旧数据把 ˌ 写成 .（correlation → `.kɒrә'leiʃәn`），显示成 `/..kɒr…/` 很像出错
  assert.equal(phoneticLabel(".kɒrә'leiʃәn"), "/kɒrə'leiʃən/")
  assert.equal(phoneticLabel('ˌkɒrəˈleɪʃən'), '/ˌkɒrəˈleɪʃən/')
})
