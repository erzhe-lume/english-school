import test from 'node:test'
import assert from 'node:assert/strict'

import { wordAudioUrl, wordSlug } from '../src/lib/word-audio'

test('单词会拼出录音地址', () => {
  assert.equal(wordAudioUrl('abandon'), '/api/words/audio/abandon')
  assert.equal(wordAudioUrl('  Abandon '), '/api/words/audio/abandon')
})

test('连字符词与生成脚本用同一套 slug', () => {
  // scripts/build-word-audio.ps1 把 brand-new 落成 brand_new.mp3
  assert.equal(wordAudioUrl('brand-new'), '/api/words/audio/brand_new')
  assert.equal(wordAudioUrl('up-to-date'), '/api/words/audio/up_to_date')
  assert.equal(wordSlug('World-Wide'), 'world_wide')
})

test('短语不拼地址，直接交给系统合成', () => {
  // 之前的 bug：up to date 会被拼成 uptodate，每次点喇叭都白打一个 404 请求
  assert.equal(wordAudioUrl('up to date'), '')
  assert.equal(wordAudioUrl('dispose of'), '')
  assert.equal(wordAudioUrl(''), '')
})

test('纯符号与过长输入不拼地址', () => {
  assert.equal(wordAudioUrl('123'), '')
  assert.equal(wordAudioUrl('!!!'), '')
  assert.equal(wordSlug("don't"), 'don_t')
})
