#!/usr/bin/env node
/**
 * 种子数据的结构体检：不连库，直接读 data/seed/papers.json。
 *
 * 起因：题库里出现过「答案字母不在选项里」的题（cloze 的 bank 删掉一个词后
 * 没重排字母，answer 还指着 I/O），这种题学生怎么做都是错的，而且不报错。
 * 这里把「答案能不能落在一个真实存在的选项上」变成一条可跑的断言。
 *
 * 用法：
 *   node scripts/validate-seed.mjs          # 只报告，发现问题退出码 1
 *   node scripts/validate-seed.mjs --quiet  # 只打印汇总
 */
import fs from 'node:fs'
import path from 'node:path'

const SEED = path.resolve('data/seed/papers.json')
const quiet = process.argv.includes('--quiet')

const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const problems = []
const stats = {
  papers: 0,
  sections: 0,
  questions: 0,
  clozeBad: 0,
  matchingBad: 0,
  choiceBad: 0,
  duplicateQid: 0,
  emptyWhy: 0,
  whySameAsZh: 0,
  gluedPos: 0,
  missingAudio: 0,
}

const letterIds = (list) =>
  new Set((list || []).map((item) => String(item?.id ?? item?.label ?? '').trim().toUpperCase()).filter(Boolean))

const audioCache = new Map()
const audioExists = (file) => {
  if (!file) return false
  if (!audioCache.has(file)) {
    audioCache.set(file, fs.existsSync(path.join('data/audio', file)) || fs.existsSync(path.join('data/audio', file + '.mp3')))
  }
  return audioCache.get(file)
}

for (const paper of papers) {
  stats.papers += 1
  const seenQid = new Set()
  for (const section of paper.sections || []) {
    stats.sections += 1
    const meta = section.meta || {}
    const type = section.type
    const bankIds = letterIds(meta.bank)
    const paraIds = letterIds(meta.paragraphs)
    if (type === 'listening' && section.audioFile && !audioExists(section.audioFile)) {
      stats.missingAudio += 1
      problems.push(`[${paper.id}] ${section.id} 听力音频缺失：${section.audioFile}`)
    }
    const groups = [
      ...(section.questions || []).map((q) => ({ q, label: q.groupLabel || '' })),
      ...(meta.groups || []).flatMap((g) => (g.questions || []).map((q) => ({ q, label: g.label || '' }))),
    ]
    for (const { q, label } of groups) {
      stats.questions += 1
      // 种子里题目没有数据库 id（入库时才分配），只能按「小节 + 题号」查重。
      const dupKey = `${section.id}|${label}|${q.no}`
      if (seenQid.has(dupKey)) {
        stats.duplicateQid += 1
        problems.push(`[${paper.id}] 同一小节同一题号重复：${dupKey}`)
      }
      seenQid.add(dupKey)
      const answer = String(q.answer ?? '').trim().toUpperCase()
      const where = `${paper.id} / ${section.id} / q${q.id}${label ? ' (' + label + ')' : ''}`
      if (type === 'cloze') {
        if (answer && bankIds.size && !bankIds.has(answer)) {
          stats.clozeBad += 1
          problems.push(`${where} 答案 ${answer} 不在词库里（bank 最大 ${[...bankIds].pop()}）`)
        }
      } else if (type === 'matching') {
        if (answer && paraIds.size && !paraIds.has(answer)) {
          stats.matchingBad += 1
          problems.push(`${where} 答案 ${answer} 不在段落里（段落最大 ${[...paraIds].pop()}）`)
        }
      } else {
        const optIds = letterIds(q.options)
        if (answer && optIds.size && !optIds.has(answer)) {
          stats.choiceBad += 1
          problems.push(`${where} 答案 ${answer} 不在选项里（选项 ${[...optIds].join('')}）`)
        }
      }
      const exp = q.explanation || {}
      const hasWhy = typeof exp.why === 'string' && exp.why.trim()
      const hasZh = typeof exp.zh === 'string' && exp.zh.trim()
      if (!hasWhy && !hasZh) stats.emptyWhy += 1
      if (hasWhy && hasZh && exp.why.trim() === exp.zh.trim()) stats.whySameAsZh += 1
      if (hasZh && /\p{L}\.(?=\p{L}\.)/u.test(exp.zh) === false && /onn\b|\b\w{3,}\.\w+\./u.test(exp.zh)) stats.gluedPos += 1
    }
  }
}

const bad = stats.clozeBad + stats.matchingBad + stats.choiceBad + stats.duplicateQid
if (!quiet) {
  const head = problems.slice(0, 40)
  for (const line of head) console.log('  ✗ ' + line)
  if (problems.length > head.length) console.log(`  … 还有 ${problems.length - head.length} 条`)
}

console.log('')
console.log(`套卷 ${stats.papers} / 小节 ${stats.sections} / 题目 ${stats.questions}`)
console.log(`答案对不上：cloze ${stats.clozeBad} / matching ${stats.matchingBad} / 选择 ${stats.choiceBad} / 题号重复 ${stats.duplicateQid}`)
console.log(`解析为空 ${stats.emptyWhy} / why 与 zh 完全相同 ${stats.whySameAsZh} / pos 粘连粗估 ${stats.gluedPos} / 缺音频 ${stats.missingAudio}`)
if (bad === 0) console.log('结构体检：通过')
else console.log(`结构体检：${bad} 处需要修`)
process.exit(bad === 0 ? 0 : 1)
