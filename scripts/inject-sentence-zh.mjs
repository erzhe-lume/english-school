/**
 * 给仔细阅读的正文补「句级中文」。
 *
 * 题库的阅读精讲里每条题都带 `answer_sentence`（定位句）与 `translation`（该句的中译），
 * 我们已经把两者分别写进 `explanation.locate` 与 `explanation.zh`。这里把中译挂回正文：
 * 找到定位句在段落里的位置，切出句子，把中译写到那一句上 —— 学生点那一句（或划选）
 * 就能看到中文，而不是整段都没有中文。
 *
 * 只补空、只在能精确定位（定位句能在段落里找到）时写；段落正文本身一个字都不改，
 * `sentences[].en` 直接取 `paragraph.en.slice()`，保证 PassageText 的 indexOf 命中。
 *
 *   node scripts/inject-sentence-zh.mjs           # 预演
 *   node scripts/inject-sentence-zh.mjs --write   # 落 papers.json
 */
import fs from 'node:fs'
import path from 'node:path'

const PAPERS = path.resolve('data/seed/papers.json')
const write = process.argv.includes('--write')
const normalize = (text) =>
  String(text || '')
    .replace(/[\u2018\u2019\u201c\u201d]/g, (char) => (char === '\u2018' || char === '\u2019' ? "'" : '"'))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/** 句末切分：保留标点，返回 { text, start } 便于按原文切片。 */
function splitSentences(text) {
  const out = []
  const re = /[^.!?]+[.!?]+["')\]]?|[^.!?]+$/g
  let match
  while ((match = re.exec(text)) !== null) {
    const raw = match[0]
    const trimmed = raw.replace(/\s+$/, '')
    if (!trimmed.trim()) continue
    out.push({ text: trimmed, start: match.index })
  }
  return out
}

const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8'))
const stats = { sections: 0, questions: 0, sentences: 0, paragraphsSplit: 0, missing: 0 }

for (const paper of papers) {
  for (const section of paper.sections || []) {
    if (section.type !== 'reading') continue
    const paragraphs = section.paragraphs || []
    if (!paragraphs.length) continue
    let touched = 0
    for (const question of section.questions || []) {
      const locate = normalize(question.explanation?.locate)
      const zh = String(question.explanation?.zh || '').trim()
      if (!locate || !zh) continue
      for (const paragraph of paragraphs) {
        const en = String(paragraph.en || '')
        if (!en) continue
        if (!normalize(en).includes(locate)) continue
        // 段落还没切句：整段切开，句子 en 严格取原文切片
        if (!Array.isArray(paragraph.sentences) || !paragraph.sentences.length) {
          paragraph.sentences = splitSentences(en).map((item) => ({ en: item.text }))
          stats.paragraphsSplit += 1
        }
        const hit = paragraph.sentences.find(
          (sentence) => normalize(sentence.en).includes(locate) || locate.includes(normalize(sentence.en)),
        )
        if (!hit) {
          stats.missing += 1
          break
        }
        if (!hit.zh) {
          hit.zh = zh
          stats.sentences += 1
          touched += 1
        }
        break
      }
    }
    if (touched) {
      stats.sections += 1
      stats.questions += touched
    }
  }
}

console.log('句级中文：', JSON.stringify(stats))
if (write) {
  fs.writeFileSync(PAPERS, `${JSON.stringify(papers)}\n`, 'utf8')
  console.log('已写入', PAPERS)
} else {
  console.log('（预演，未写入；加 --write 落盘）')
}
