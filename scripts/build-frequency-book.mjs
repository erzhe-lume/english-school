/**
 * 按真题真实词频重建「全题库高频词」词书。
 *
 * 旧词书是早期手工抽的 200 个词（source: 真题原文），既没有频次依据，也不够用。
 * 这里把 7,040 道题摊成句子语料（正文段落、听力原文、题干、选项、写作/翻译题干），
 * 按「词形归并后的出现次数」排序，取前 800 个「大纲内的实词」。
 *
 * 输出：data/seed/vocab/top800.json（book/level/words[]，附 count 与 papers 供核对）
 */
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'

const ROOT = path.resolve(import.meta.dirname, '..')
const PAPERS = path.join(ROOT, 'data/seed/papers.json')
const LIMIT = Number(process.argv.find((arg) => arg.startsWith('--limit='))?.split('=')[1] || 800)
const WRITE = process.argv.includes('--write')

const IRREGULAR = new Map([
  ['be', ['is', 'are', 'was', 'were', 'been', 'being']],
  ['have', ['has', 'had', 'having']],
  ['do', ['does', 'did', 'done', 'doing']],
  ['go', ['goes', 'went', 'gone', 'going']],
  ['make', ['makes', 'made', 'making']],
  ['take', ['takes', 'took', 'taken', 'taking']],
  ['come', ['comes', 'came', 'coming']],
  ['see', ['sees', 'saw', 'seen', 'seeing']],
  ['get', ['gets', 'got', 'gotten', 'getting']],
  ['give', ['gives', 'gave', 'given', 'giving']],
  ['find', ['finds', 'found', 'finding']],
  ['think', ['thinks', 'thought', 'thinking']],
  ['know', ['knows', 'knew', 'known', 'knowing']],
  ['say', ['says', 'said', 'saying']],
  ['become', ['becomes', 'became', 'becoming']],
  ['begin', ['begins', 'began', 'begun', 'beginning']],
  ['bring', ['brings', 'brought', 'bringing']],
  ['buy', ['buys', 'bought', 'buying']],
  ['choose', ['chooses', 'chose', 'chosen', 'choosing']],
  ['child', ['children']],
  ['man', ['men']],
  ['woman', ['women']],
  ['person', ['people']],
  ['life', ['lives']],
  ['foot', ['feet']],
  ['grow', ['grows', 'grew', 'grown', 'growing']],
  ['lead', ['leads', 'led', 'leading']],
  ['rise', ['rises', 'rose', 'risen', 'rising']],
  ['seek', ['seeks', 'sought', 'seeking']],
  ['sell', ['sells', 'sold', 'selling']],
  ['send', ['sends', 'sent', 'sending']],
  ['speak', ['speaks', 'spoke', 'spoken', 'speaking']],
  ['spend', ['spends', 'spent', 'spending']],
  ['teach', ['teaches', 'taught', 'teaching']],
  ['tell', ['tells', 'told', 'telling']],
  ['write', ['writes', 'wrote', 'written', 'writing']],
  ['pay', ['pays', 'paid', 'paying']],
  ['meet', ['meets', 'met', 'meeting']],
  ['feel', ['feels', 'felt', 'feeling']],
  ['keep', ['keeps', 'kept', 'keeping']],
  ['hold', ['holds', 'held', 'holding']],
  ['lose', ['loses', 'lost', 'losing']],
  ['win', ['wins', 'won', 'winning']],
  ['build', ['builds', 'built', 'building']],
  ['drive', ['drives', 'drove', 'driven', 'driving']],
  ['run', ['runs', 'ran', 'running']],
  ['eat', ['eats', 'ate', 'eaten', 'eating']],
  ['fall', ['falls', 'fell', 'fallen', 'falling']],
  ['hear', ['hears', 'heard', 'hearing']],
])

/** 功能词不进高频书：它们是语法，不是要背的词。 */
const STOPWORDS = new Set(
  `a an the and or but if while because although though since unless until when where what which who whom whose why how
   i you he she it we they me him her us them my your his its our their mine yours ours theirs this that these those
   am is are was were be been being do does did done have has had having will would shall should can could may might must
   not no nor so than then there here also only very too just more most much many few some any all both each other another
   such own same as at by for from in into of off on onto out over per to up upon with within without about above across
   after against along among around before behind below beneath beside between beyond during except inside near outside past
   through throughout till toward under underneath until via etc vs e g ie eg one two three four five six seven eight nine ten
   first second third mr mrs ms dr ok okay yes yeah oh ah well now even still yet again ever never always often sometimes
   world people time year day way thing life man woman child part place work case point fact lot kind sort number
   said says say get got make made take taken go went come came know knew think thought see seen look looked`
    .split(/\s+/)
    .filter(Boolean),
)

function forms(word) {
  const base = word.toLowerCase()
  const list = new Set([base, `${base}s`, `${base}es`, `${base}ed`, `${base}d`, `${base}ing`])
  if (/[^aeiou]y$/.test(base)) {
    const stem = base.slice(0, -1)
    list.add(`${stem}ies`)
    list.add(`${stem}ied`)
    list.add(`${stem}ying`)
  }
  // 只有词干还站得住（≥3 个字母）才去掉词尾 e：否则 bee → being、die → ding 这种假词形会把
  // 别的词的出现次数算到它头上（being 1699 次全算给 bee，真凶就是这个）。
  if (/e$/.test(base) && base.length >= 4) {
    const stem = base.slice(0, -1)
    list.add(`${stem}ing`)
    list.add(`${stem}ed`)
  }
  if (/[^aeiou][aeiou][^aeiouwxy]$/.test(base)) {
    const last = base.at(-1)
    list.add(`${base}${last}ed`)
    list.add(`${base}${last}ing`)
  }
  for (const extra of IRREGULAR.get(base) || []) list.add(extra)
  return [...list]
}

/** 同一个词形可能对应多个词条（found 既是 find 的过去式也是动词原形），
 *  先认「长得一模一样」的那个，再退到前缀最长（编辑距离最近）的。 */
function resolve(headwordSet, token) {
  if (headwordSet.has(token)) return token
  let best = ''
  for (const candidate of headwordSet) {
    let common = 0
    while (
      common < candidate.length &&
      common < token.length &&
      candidate[common] === token[common]
    ) {
      common += 1
    }
    if (common > best.length) best = candidate
  }
  return best || null
}

/** 一套卷的一段正文/一段原文/一道题都算一份文档，用来算「出现在多少套卷里」。 */
function collectDocs(papers) {
  const docs = []
  const push = (paperId, text) => {
    const body = String(text || '').trim()
    if (body.length < 20) return
    docs.push({ paperId, text: body })
  }
  for (const paper of papers) {
    for (const section of paper.sections || []) {
      const meta = section.meta || {}
      for (const paragraph of section.paragraphs || []) {
        push(paper.id, paragraph.en)
        for (const sentence of paragraph.sentences || []) push(paper.id, sentence.en)
      }
      if (section.passage) push(paper.id, section.passage)
      for (const group of meta.transcripts || []) {
        for (const segment of group.segments || []) push(paper.id, segment.en)
        if (!group.segments?.length && group.transcript) push(paper.id, group.transcript)
      }
      for (const question of section.questions || []) {
        push(paper.id, question.stem)
        for (const option of question.options || []) push(paper.id, option.text)
      }
      if (meta.model) push(paper.id, meta.model)
      if (meta.reference) push(paper.id, meta.reference)
    }
  }
  return docs
}

function main() {
  const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8'))
  const db = new Database(path.join(ROOT, 'server/data/app.db'), { readonly: true })
  const rows = db
    .prepare("SELECT word, phonetic, pos, meaning_cn, tag FROM dictionary WHERE word GLOB '[a-z]*'")
    .all()
  db.close()

  const outline = (file) =>
    new Set(
      JSON.parse(fs.readFileSync(path.join(ROOT, 'data/seed/vocab', file), 'utf8')).words.map((item) =>
        String(item.headword).trim().toLowerCase(),
      ),
    )
  const cet4Outline = outline('cet4-outline.json')
  const cet6Outline = outline('cet6-outline.json')
  const cet4Core = outline('cet4-core1500.json')
  const docs = collectDocs(papers)

  // 两本书的口径不一样，但用的是同一份语料与同一套词形归并：
  // - 六级书只收「六级大纲有、四级大纲没有」：四级大纲已经有一整本 cet4-outline，
  //   高频书再收 research / human / social 这类基础词，等于把名额浪费在学生早认识的地方。
  // - 四级书不能按大纲全量排（question / new / study 会霸榜，背了等于没背），
  //   池子取四级核心词表（1,643 个精心选过的中高频词），再按真题频次排序取前 800。
  book({
    tag: 'all-papers',
    level: 'cet6',
    out: 'top800.json',
    note: (n) => `按 128 套真题正文词频选出前 ${n} 个六级大纲词；count 为出现次数，papers 为覆盖套数`,
    keep: (headword) => cet6Outline.has(headword) && !cet4Outline.has(headword),
  })
  book({
    tag: 'all-papers-cet4',
    level: 'cet4',
    out: 'top-cet4.json',
    note: (n) =>
      `按 128 套真题正文词频，从四级核心词表里选出前 ${n} 个；count 为出现次数，papers 为覆盖套数`,
    keep: (headword) => cet4Outline.has(headword) && cet4Core.has(headword),
  })

  function book({ tag, level, out, note, keep }) {
    const entries = []
    const formIndex = new Map()
    for (const row of rows) {
      const headword = String(row.word || '').trim().toLowerCase()
      if (!headword || headword.length < 3) continue
      if (!keep(headword)) continue
      if (STOPWORDS.has(headword)) continue
      entries.push(row)
      for (const form of forms(headword)) {
        if (!formIndex.has(form)) formIndex.set(form, new Set())
        formIndex.get(form).add(headword)
      }
    }

    const counts = new Map()
    const docSets = new Map()
    let tokens = 0
    for (const doc of docs) {
      const seen = new Set()
      for (const raw of doc.text.toLowerCase().match(/[a-z][a-z'’-]*/g) || []) {
        const token = raw.replace(/^['’-]+|['’-]+$/g, '')
        if (!token) continue
        tokens += 1
        const headword = formIndex.has(token) ? resolve(formIndex.get(token), token) : null
        if (!headword) continue
        counts.set(headword, (counts.get(headword) || 0) + 1)
        if (!seen.has(headword)) {
          seen.add(headword)
          if (!docSets.has(headword)) docSets.set(headword, new Set())
          docSets.get(headword).add(doc.paperId)
        }
      }
    }

    const ranked = entries
      .map((row) => {
        const headword = String(row.word).trim().toLowerCase()
        return {
          headword,
          phonetic: row.phonetic || '',
          pos: row.pos || '',
          meaningCn: row.meaning_cn || '—',
          count: counts.get(headword) || 0,
          papers: docSets.get(headword)?.size || 0,
        }
      })
      .filter((item) => item.count > 0)
      .sort(
        (a, b) => b.count - a.count || b.papers - a.papers || a.headword.localeCompare(b.headword),
      )

    // 只收在真题里真见过多次的词：count < 3 的多是某个专有名词顺带出现的形态变化，
    // 塞进词书只会让「高频」名不副实。
    const strong = ranked.filter((item) => item.count >= 3)
    const chosen = strong.slice(0, LIMIT)
    console.log(
      `\n[${tag}] 语料 ${docs.length} 段 / ${tokens} 词次；候选 ${ranked.length} 个（count ≥ 3 的 ${strong.length} 个），取前 ${chosen.length}`,
    )
    console.log(
      `[${tag}] 频次区间：${chosen[0]?.count} → ${chosen.at(-1)?.count}；覆盖套数：${chosen[0]?.papers} → ${chosen.at(-1)?.papers}`,
    )
    console.log(
      `[${tag}] 样例：${chosen
        .slice(0, 8)
        .map((item) => `${item.headword}(${item.count}/${item.papers}套)`)
        .join('、')}`,
    )
    const missingExample = chosen.filter((item) => !hasExample(item.headword))
    console.log(`[${tag}] 其中 ${missingExample.length} 个词需要额外例句来源`)
    const bands = [100, 50, 20, 10, 5, 3]
    console.log(
      `[${tag}] 分档：${bands
        .map((band) => `≥${band} ${ranked.filter((item) => item.count >= band).length} 个`)
        .join(' / ')}`,
    )

    if (!WRITE) {
      console.log('（预演，加 --write 落盘）')
      return
    }
    const payload = {
      book: tag,
      level,
      note: note(chosen.length),
      words: chosen.map(({ headword, phonetic, pos, meaningCn, count, papers: paperCount }) => ({
        headword,
        phonetic,
        pos,
        meaningCn,
        count,
        papers: paperCount,
      })),
    }
    const target = path.join(ROOT, 'data/seed/vocab', out)
    fs.writeFileSync(target, JSON.stringify(payload, null, 1))
    console.log(`写出 ${path.relative(ROOT, target)}`)
  }

  function hasExample(headword) {
    const file = path.join(ROOT, 'data/seed/vocab/examples.json')
    if (!fs.existsSync(file)) return true
    const payloadExamples = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const bucket of Object.values(payloadExamples)) {
      if (bucket[headword]?.en) return true
    }
    return false
  }
}

main()
