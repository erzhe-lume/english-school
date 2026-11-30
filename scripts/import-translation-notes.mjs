// 把在线题库里的「翻译讲评」搬进 seed：
//   meta.glossary  逐句用词/译法点评（数组，每条一段话）
//   meta.scoring   { cohesion, global, tense } 三段评分要点
// 只填空、不覆盖；papers.json 改动后 seed_state 的指纹会自己失效。
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const BANK = path.join(ROOT, 'data', 'source', 'online-bank', 'cet_translation_bank.js')
const SEED = path.join(ROOT, 'data', 'seed', 'papers.json')
const WRITE = process.argv.includes('--write')

const LEVEL = { 四级: 'cet4', 六级: 'cet6' }

function loadBank() {
  const source = fs.readFileSync(BANK, 'utf8')
  const start = source.indexOf('=')
  return JSON.parse(source.slice(start + 1).trim().replace(/;$/, ''))
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function main() {
  const bank = loadBank()
  const index = new Map()
  for (const item of bank) {
    const level = LEVEL[item.type]
    if (!level) continue
    const key = `${level}-${item.year}-${String(item.month).padStart(2, '0')}-set-${String(item.setNum).padStart(2, '0')}`
    index.set(key, item)
  }

  const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
  let filled = 0
  let skipped = 0
  for (const paper of papers) {
    const entry = index.get(paper.id)
    const section = (paper.sections || []).find((s) => s.type === 'translation')
    if (!entry || !section) {
      skipped += 1
      continue
    }
    const meta = section.meta || (section.meta = {})
    let changed = false

    const glossary = (entry.glossary || []).map(text).filter(Boolean)
    if (glossary.length && !(Array.isArray(meta.glossary) && meta.glossary.length)) {
      meta.glossary = glossary
      changed = true
    }

    const scoring = {
      cohesion: text(entry.cohesion),
      global: text(entry.global),
      tense: text(entry.tense),
    }
    const hasScoring = scoring.cohesion || scoring.global || scoring.tense
    if (hasScoring && !(meta.scoring && (meta.scoring.cohesion || meta.scoring.global || meta.scoring.tense))) {
      meta.scoring = scoring
      changed = true
    }

    if (changed) filled += 1
    else skipped += 1
  }

  console.log(`题库条目 ${bank.length}，映射 ${index.size} 套`)
  console.log(`补入讲评的卷子 ${filled}，跳过 ${skipped}`)
  if (!WRITE) {
    console.log('（预演，加 --write 落盘）')
    return
  }
  fs.writeFileSync(SEED, `${JSON.stringify(papers, null, 2)}\n`)
  console.log('已写入 data/seed/papers.json（记得 npm run seed）')
}

main()
