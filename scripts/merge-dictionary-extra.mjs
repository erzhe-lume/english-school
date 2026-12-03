import fs from 'node:fs'

// 把 data/seed/dictionary-extra.json 合进 data/seed/dictionary.json。
// 有这两个文件是因为 ECDICT 只收「考试tagged」的词，help / woman / heard 这类
// 高频词反而查不到（交接文档 §110）；extras 用来补 ECDICT 没有、但真题里出现的词。
const dictPath = 'data/seed/dictionary.json'
const extraPath = 'data/seed/dictionary-extra.json'
const dict = JSON.parse(fs.readFileSync(dictPath, 'utf8'))
const extra = JSON.parse(fs.readFileSync(extraPath, 'utf8'))
const byWord = new Map(dict.entries.map((e) => [e.word.toLowerCase(), e]))
let added = 0
let updated = 0
for (const entry of extra.entries) {
  const key = entry.word.toLowerCase()
  const existing = byWord.get(key)
  if (existing) {
    // 只补缺，不覆盖：ECDICT 对 online / app / won 这些词的释义更准，
    // extras 的作用是「词典没有的补进来」，不是改写已有条目。
    updated += 1
  } else {
    dict.entries.push(entry)
    byWord.set(key, entry)
    added += 1
  }
}
const forms = { ...dict.forms }
for (const entry of extra.entries) {
  const key = entry.word.toLowerCase()
  for (const form of [entry.word, key]) {
    if (form !== key && byWord.has(key)) forms[form] = key
  }
}
dict.forms = forms
dict.entries = dict.entries.sort((a, b) => a.word.localeCompare(b.word))
dict.generatedAt = new Date().toISOString().slice(0, 10)
fs.writeFileSync(dictPath, JSON.stringify(dict, null, 2) + '\n', 'utf8')
console.log(JSON.stringify({ entries: dict.entries.length, forms: Object.keys(dict.forms).length, added, updated }))
