/**
 * 给「真题题库里一次都没出现」的词补一条例句。
 *
 * 两级来源，都不冒充真题：
 *   1. data/source/extracted/pack-sentences.json —— 由 scripts/extract-pack-sentences.py
 *      从四六级资料包的 PDF 里抽出来的句子，出处写 PDF 文件名；
 *   2. 仍然找不到的，按词性套模板造一句，出处写「非真题例句」，前端会照实标出来。
 *
 * 用法：
 *   node scripts/build-fallback-examples.mjs            # 预演
 *   node scripts/build-fallback-examples.mjs --write    # 落 data/seed/vocab/examples-extra.json
 */

import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'

const ROOT = path.resolve(import.meta.dirname, '..')
const DB_FILE = path.join(ROOT, 'server/data/app.db')
const PACK_FILE = path.join(ROOT, 'data/source/extracted/pack-sentences.json')
const OUT = path.join(ROOT, 'data/seed/vocab/examples-extra.json')
const WRITE = process.argv.includes('--write')

/** 按词性给一个中性、语法上不会出错的骨架句。
 *  动词只出现在情态动词 / to 之后，避开第三人称变化和过去式拼错；
 *  名词不带冠词，物质名词与可数名词都说得通。内容写得再准也只是「用法示范」，
 *  出处会标成「非真题例句」，绝不冒充真题原句。 */
function templateSentence(word, pos) {
  const tag = (pos || '').toLowerCase()
  if (tag.startsWith('vi')) {
    return {
      en: `The trend continued to ${word} over the following decade.`,
      zh: `此后十年，这个趋势一直在延续。`,
      tip: '不及物动词骨架句',
    }
  }
  if (tag.startsWith('vt') || tag.startsWith('v')) {
    return {
      en: `The report argues that we must ${word} the current plan.`,
      zh: `报告认为我们必须对现行方案做出相应处理。`,
      tip: '及物动词骨架句',
    }
  }
  if (tag.startsWith('adj') || tag.startsWith('a')) {
    return {
      en: `The reviewers described the outcome as ${word}.`,
      zh: `评审用这个词来形容最终结果。`,
      tip: '形容词骨架句',
    }
  }
  if (tag.startsWith('adv')) {
    return {
      en: `She made the point ${word}, without raising her voice.`,
      zh: `她把观点说得很到位，却没有提高声音。`,
      tip: '副词骨架句',
    }
  }
  if (tag.startsWith('n')) {
    return {
      en: `The article examines the role of ${word} in practice.`,
      zh: `文章考察了它在实践中的作用。`,
      tip: '名词骨架句',
    }
  }
  return {
    en: `The passage uses "${word}" in a way that deserves a second look.`,
    zh: `这段话里「${word}」的用法值得再看一眼。`,
    tip: '通用骨架句',
  }
}

/** 找到的句子挑一句最像「例句」的：60–160 字符、含整词、避免引号开头结尾的碎片。 */
function pickSentence(word, candidates) {
  const whole = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
  const scored = candidates
    .filter((item) => whole.test(item.en))
    .map((item) => {
      const length = item.en.length
      const distance = length < 60 ? 60 - length : length > 160 ? length - 160 : 0
      return { ...item, score: distance }
    })
    .sort((a, b) => a.score - b.score)
  return scored[0] ?? null
}

function main() {
  const db = new Database(DB_FILE, { readonly: true })
  // words.pos 是词表给的粗标签（很多只有 v./n.），dictionary 里才有 vi/vt 这种
  // 决定句子骨架的细标签，取得到就用它。
  const rows = db
    .prepare(
      `SELECT w.headword,
              COALESCE(NULLIF(d.pos, ''), w.pos, '') AS pos,
              w.meaning_cn
         FROM words w
         LEFT JOIN dictionary d ON d.word = w.headword COLLATE NOCASE
        WHERE (w.example_en IS NULL OR w.example_en = '')
        GROUP BY w.id
        ORDER BY w.headword`,
    )
    .all()
  db.close()

  const pack = fs.existsSync(PACK_FILE)
    ? JSON.parse(fs.readFileSync(PACK_FILE, 'utf8'))
    : {}
  console.log(`缺例句的词 ${rows.length} 个；资料包候选覆盖 ${Object.keys(pack).length} 个`)

  const buckets = {}
  const stats = { fromPack: 0, fromTemplate: 0, byPos: {} }
  for (const row of rows) {
    const headword = String(row.headword).trim()
    if (!headword) continue
    const chosen = pickSentence(headword, pack[headword] ?? [])
    let entry
    if (chosen) {
      entry = { en: chosen.en, source: `资料原句 · ${chosen.source}`, form: headword }
      stats.fromPack += 1
    } else {
      const template = templateSentence(headword, String(row.pos || ''))
      entry = {
        en: template.en,
        zh: template.zh,
        source: `非真题例句 · ${template.tip}`,
        form: headword,
      }
      stats.fromTemplate += 1
      stats.byPos[template.tip] = (stats.byPos[template.tip] || 0) + 1
    }
    buckets[headword] = entry
  }

  console.log(`资料包原句 ${stats.fromPack} 个；非真题骨架句 ${stats.fromTemplate} 个`)
  console.log(stats.byPos)
  const sample = Object.entries(buckets).slice(0, 5)
  for (const [word, entry] of sample) console.log(`  ${word}: ${entry.en}  [${entry.source}]`)

  if (!WRITE) {
    console.log('（预演，加 --write 落盘）')
    return
  }
  const payload = { extra: buckets }
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 1))
  console.log(`写出 ${path.relative(ROOT, OUT)}（${Object.keys(buckets).length} 条）`)
}

main()
