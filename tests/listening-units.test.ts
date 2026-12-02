import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildUnits,
  cleanLabel,
  kindOf,
  rangeOfLabel,
  splitTranscriptSentences,
} from '../src/lib/listening-units'
import type { SectionPractice, TranscriptGroup } from '../shared/types'

const group = (label: string, extra: Partial<TranscriptGroup> = {}): TranscriptGroup => ({
  label,
  transcript: `${label} text`,
  ...extra,
})

const section = (over: Partial<SectionPractice> = {}): SectionPractice =>
  ({
    id: 'cet6-2024-06-set-01-listening',
    type: 'listening',
    title: '听力理解',
    orderNo: 2,
    submitted: false,
    durationMin: 30,
    questions: [],
    paragraphs: [],
    meta: {},
    ...over,
  }) as unknown as SectionPractice

const question = (no: number) => ({ id: `q${no}`, no }) as unknown as SectionPractice['questions'][number]

test('rangeOfLabel 认全角半角与各种连接符', () => {
  assert.deepEqual(rangeOfLabel('Conversation One（1-4）'), { from: 1, to: 4 })
  assert.deepEqual(rangeOfLabel('Passage Two (12-15)'), { from: 12, to: 15 })
  assert.deepEqual(rangeOfLabel('Recording Three（22~25）'), { from: 22, to: 25 })
  assert.deepEqual(rangeOfLabel('Lecture One（16至18）'), { from: 16, to: 18 })
  assert.deepEqual(rangeOfLabel('Conversation One（5–8）'), { from: 5, to: 8 })
})

test('rangeOfLabel 对缺区间、倒序、非数字都返回 null', () => {
  assert.equal(rangeOfLabel('Conversation One'), null)
  assert.equal(rangeOfLabel('Conversation One（9-4）'), null)
  assert.equal(rangeOfLabel('Conversation One（a-b）'), null)
  assert.equal(rangeOfLabel(''), null)
})

test('cleanLabel 只切掉末尾的题号区间', () => {
  assert.equal(cleanLabel('Conversation One（1-4）'), 'Conversation One')
  assert.equal(cleanLabel('Passage Two (12-15) '), 'Passage Two')
  assert.equal(cleanLabel('News Report One'), 'News Report One')
  assert.equal(cleanLabel('Section A（1-8）extra'), 'Section A（1-8）extra')
})

test('splitTranscriptSentences 合并空白并按句末标点切分', () => {
  const text = 'M:  Hello   there.  W: Hi!\n\nM: Bye?  '
  assert.deepEqual(splitTranscriptSentences(text), ['M: Hello there.', 'W: Hi!', 'M: Bye?'])
  assert.deepEqual(splitTranscriptSentences(''), [])
  assert.deepEqual(splitTranscriptSentences('   '), [])
})

test('splitTranscriptSentences 与精读用同一套规则：缩写和小数不切', () => {
  const text = 'W: Dr. Smith wrote about the U.S. Army. M: It grew 3.5 times. W: Yes.'
  assert.deepEqual(splitTranscriptSentences(text), [
    'W: Dr. Smith wrote about the U.S. Army.',
    'M: It grew 3.5 times.',
    'W: Yes.',
  ])
})

test('kindOf 按组名给出英文种类', () => {
  assert.equal(kindOf('Conversation One'), 'CONVERSATION')
  assert.equal(kindOf('Passage Two'), 'PASSAGE')
  assert.equal(kindOf('Recording Three'), 'LECTURE')
  assert.equal(kindOf('Lecture One'), 'LECTURE')
  assert.equal(kindOf('News Report One'), 'NEWS')
  assert.equal(kindOf('Section A'), 'SECTION')
})

test('buildUnits：组名带区间时一段一张卡，题目按题号分区', () => {
  const s = section({ questions: [1, 2, 3, 4, 5, 6].map(question) })
  const units = buildUnits(s, [
    group('Conversation One（1-4）', { startMs: 0, endMs: 1000 }),
    group('Passage One（5-6）', { startMs: 1000, endMs: 2000 }),
  ])
  assert.equal(units.length, 2)
  assert.equal(units[0].label, 'Conversation One')
  assert.equal(units[0].from, 1)
  assert.equal(units[0].to, 4)
  assert.deepEqual(units[0].questions.map((item) => item.no), [1, 2, 3, 4])
  assert.deepEqual(units[1].questions.map((item) => item.no), [5, 6])
  assert.equal(units[1].startMs, 1000)
})

test('buildUnits：区间之间有空档时不会把题目重复分给两组', () => {
  const s = section({ questions: [1, 2, 3, 4, 9, 10].map(question) })
  const units = buildUnits(s, [group('A（1-4）'), group('B（5-8）'), group('C（9-10）')])
  const assigned = units.flatMap((unit) => unit.questions.map((item) => item.no))
  assert.deepEqual(assigned, [1, 2, 3, 4, 9, 10])
  assert.equal(units[1].questions.length, 0)
})

test('buildUnits：没有区间时退回 meta.groups，原文按 2/2/其余 挂到三段', () => {
  const s = section({
    questions: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(question),
    meta: {
      groups: [
        { label: 'Section A', from: 1, to: 8 },
        { label: 'Section B', from: 9, to: 15 },
        { label: 'Section C', from: 16, to: 25 },
      ],
    },
  })
  const transcripts = [
    group('Conversation One'),
    group('Conversation Two'),
    group('Passage One'),
    group('Passage Two'),
    group('Recording One'),
    group('Recording Two'),
    group('Recording Three'),
  ]
  const units = buildUnits(s, transcripts)
  assert.equal(units.length, 3)
  assert.deepEqual(units.map((unit) => unit.transcripts.length), [2, 2, 3])
  assert.equal(units[0].label, 'Section A')
  assert.deepEqual(units[0].questions.map((item) => item.no), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(units[2].questions.length, 0)
})

test('buildUnits：既没有区间也没有 meta.groups 时整节算一个单元', () => {
  const s = section({ questions: [1, 2].map(question) })
  const units = buildUnits(s, [group('原文')])
  assert.equal(units.length, 1)
  assert.equal(units[0].key, 'unit-all')
  assert.equal(units[0].from, 1)
  assert.equal(units[0].to, 2)
  assert.equal(units[0].transcripts.length, 1)
})

test('buildUnits：完全没有原文时不抛错', () => {
  const units = buildUnits(section({ questions: [1].map(question) }), [])
  assert.equal(units.length, 1)
  assert.equal(units[0].transcripts.length, 0)
  assert.equal(units[0].startMs, undefined)
})
