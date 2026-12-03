import fs from 'node:fs'
import path from 'node:path'
import { ROOT, db } from './db'

function readSeed(name: string) {
  const file = path.join(ROOT, 'data/seed', name)
  if (!fs.existsSync(file)) {
    throw new Error(`Seed file missing: ${file}. Run "node scripts/build-seed.mjs" first.`)
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function seedFingerprint(relative: string): string {
  const file = path.join(ROOT, 'data/seed', relative)
  if (!fs.existsSync(file)) return 'missing'
  const stat = fs.statSync(file)
  return `${stat.size}:${Math.round(stat.mtimeMs)}`
}

function readSeedState(key: string): string | null {
  const row = db.prepare('SELECT value FROM seed_state WHERE key = ?').get(key) as
    | { value: string }
    | undefined
  return row?.value ?? null
}

function writeSeedState(key: string, value: string) {
  db.prepare(
    'INSERT INTO seed_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value)
}

// 下线清理：种子文件里已经删掉的卷（源文件残缺、体检不通过被摘掉的那套），
// 库里不该继续留着——否则真题页会点进一套「有一节做不了」的卷。
// 有作答记录的卷不删（删了会连带把用户的历史成绩级联清掉），只提示。
// 注意：必须独立于 needPapers 判断——指纹没变时 ensureSeed 会提前返回，
// 那时仍然要把这类残卷清掉。
export function pruneStalePapers() {
  const papers = readSeed('papers.json') as Array<{ id: string }>
  const ids = papers.map((paper) => paper.id)
  if (!ids.length) return
  const stale = db
    .prepare(
      `SELECT p.id AS id, (SELECT COUNT(*) FROM attempts a WHERE a.paper_id = p.id) AS attempts
         FROM papers p
        WHERE p.id NOT IN (${ids.map(() => '?').join(', ')})`,
    )
    .all(...ids) as Array<{ id: string; attempts: number }>
  for (const row of stale) {
    if (row.attempts > 0) {
      console.warn(`[db] 种子已不含 ${row.id}，但库里有 ${row.attempts} 次作答记录，保留不动`)
      continue
    }
    db.prepare('DELETE FROM papers WHERE id = ?').run(row.id)
    console.log(`[db] 已下线 ${row.id}（种子文件里不再包含）`)
  }
}

export function ensureSeed() {
  const wordCount = (db.prepare('SELECT COUNT(*) AS n FROM words').get() as { n: number }).n
  const paperCount = (db.prepare('SELECT COUNT(*) AS n FROM papers').get() as { n: number }).n
  const dictionaryCount = (
    db.prepare('SELECT COUNT(*) AS n FROM dictionary').get() as { n: number }
  ).n
  const formCount = (
    db.prepare('SELECT COUNT(*) AS n FROM dictionary_forms').get() as { n: number }
  ).n

  const needWords = wordCount === 0
  // 题库按文件指纹判断：papers.json 改过就重新同步，而不是只在空库时导入一次。
  const paperFingerprint = seedFingerprint('papers.json')
  const needPapers = paperCount === 0 || readSeedState('papers') !== paperFingerprint
  // 词典也按文件指纹同步：词表扩了（比如补进真题里出现的词）就要重新灌，
  // 否则只靠「空库才导」会永远停在旧词表上（交接文档 §110 的坑）。
  const dictionaryFingerprint = seedFingerprint('dictionary.json')
  const needDictionary =
    dictionaryCount === 0 || formCount === 0 || readSeedState('dictionary') !== dictionaryFingerprint
  pruneStalePapers()
  if (!needWords && !needPapers && !needDictionary) return

  const words = needWords
    ? (readSeed('words.json') as Array<{
        headword: string
        phonetic?: string
        pos: string
        meaningCn: string
        exampleEn: string
        exampleCn: string
        exampleForm?: string
        level: string
      }>)
    : []
  const papers = needPapers
    ? (readSeed('papers.json') as Array<{
        id: string
        title: string
        level: string
        year: number
        month: number
        setNo: number
        sourceNote: string
        durationMin: number
        orderNo: number
        sections: Array<{
          id: string
          orderNo: number
          title: string
          passageTitle: string
          passage: string
          translation: string
          paragraphs: Array<{ en: string; zh: string }>
          instructions: string
          type?: string
          audioFile?: string
          durationMin?: number
          meta?: object
          questions: Array<{
            no: number
            stem: string
            options: Array<{ id: string; text: string }>
            answer: string
            explanation: object
            keyWords: string[]
            groupLabel?: string
          }>
        }>
      }>)
    : []
  const dictionary = needDictionary
    ? (readSeed('dictionary.json') as {
        entries: Array<{
          word: string
          phonetic: string
          pos: string
          meaning: string
          translation: string
          tag: string
        }>
        forms: Record<string, string>
      })
    : { entries: [], forms: {} }

  const insertWord = db.prepare(`
    INSERT OR IGNORE INTO words
      (headword, phonetic, pos, meaning_cn, example_en, example_cn, example_form, level, is_core, book)
    VALUES
      (@headword, @phonetic, @pos, @meaningCn, @exampleEn, @exampleCn, @exampleForm, @level, 1, @book)
  `)
  const insertPaper = db.prepare(`
    INSERT INTO papers (id, title, level, year, month, set_no, source_note, duration_min, order_no)
    VALUES (@id, @title, @level, @year, @month, @setNo, @sourceNote, @durationMin, @orderNo)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      level = excluded.level,
      year = excluded.year,
      month = excluded.month,
      set_no = excluded.set_no,
      source_note = excluded.source_note,
      duration_min = excluded.duration_min,
      order_no = excluded.order_no
  `)
  const insertSection = db.prepare(`
    INSERT INTO sections
      (id, paper_id, order_no, title, passage_title, passage, translation, paragraphs_json, instructions, type, audio_file, duration_min, meta_json)
    VALUES
      (@id, @paperId, @orderNo, @title, @passageTitle, @passage, @translation, @paragraphsJson, @instructions, @type, @audioFile, @durationMin, @metaJson)
    ON CONFLICT(id) DO UPDATE SET
      paper_id = excluded.paper_id,
      order_no = excluded.order_no,
      title = excluded.title,
      passage_title = excluded.passage_title,
      passage = excluded.passage,
      translation = excluded.translation,
      paragraphs_json = excluded.paragraphs_json,
      instructions = excluded.instructions,
      type = excluded.type,
      audio_file = excluded.audio_file,
      duration_min = excluded.duration_min,
      meta_json = excluded.meta_json
  `)
  // 题目按 (section_id, no) 唯一：种子是题面（题干/选项/答案/解析）的唯一真相，
  // 所以重复灌库时要更新内容，否则回填过的选项/答案永远进不了库。
  // 注意不能改 id —— answers 表按 question_id 关联着用户的作答。
  const insertQuestion = db.prepare(`
    INSERT INTO questions (section_id, order_no, no, stem, options_json, answer, explanation_json, key_words_json, group_label)
    VALUES (@sectionId, @orderNo, @no, @stem, @optionsJson, @answer, @explanationJson, @keyWordsJson, @groupLabel)
    ON CONFLICT (section_id, no) DO UPDATE SET
      order_no = excluded.order_no,
      stem = excluded.stem,
      options_json = excluded.options_json,
      answer = excluded.answer,
      explanation_json = excluded.explanation_json,
      key_words_json = excluded.key_words_json,
      group_label = excluded.group_label
  `)
  const insertDictionary = db.prepare(`
    INSERT OR IGNORE INTO dictionary (word, phonetic, pos, meaning_cn, translation, tag)
    VALUES (@word, @phonetic, @pos, @meaning, @translation, @tag)
  `)
  const insertForm = db.prepare(`
    INSERT OR IGNORE INTO dictionary_forms (form, base) VALUES (?, ?)
  `)

  db.transaction(() => {
    if (needDictionary) {
      // 整表替换：词表是对齐种子的一份快照，留着旧行会让「已删掉的词」永远查得到。
      db.prepare('DELETE FROM dictionary_forms').run()
      db.prepare('DELETE FROM dictionary').run()
      for (const entry of dictionary.entries) insertDictionary.run(entry)
      const entryKeys = new Map(
        dictionary.entries.map((entry) => [entry.word.toLowerCase(), entry.word]),
      )
      for (const [form, base] of Object.entries(dictionary.forms)) {
        const actualBase = entryKeys.get(base.toLowerCase())
        if (actualBase) insertForm.run(form, actualBase)
      }
    }
    if (needWords) {
      for (const word of words) {
        insertWord.run({
          phonetic: '',
          exampleForm: word.headword,
          book: '2026-06',
          ...word,
        })
      }
    }
    if (needPapers) {
      for (const paper of papers) {
        insertPaper.run(paper)
        // 重新抽取时会有「整节被摘掉」或「节的顺序变了」的情况：
        // 先把种子里已经没有的节删掉，否则 (paper_id, order_no) 唯一约束会撞上旧行。
        const keep = paper.sections.map((section) => section.id)
        db.prepare(
          `DELETE FROM sections WHERE paper_id = ? AND id NOT IN (${keep.map(() => '?').join(', ') || "''"})`,
        ).run(paper.id, ...keep)
        // 换位冲突：旧行还占着新顺序里的号（A 要从 1→2，而 B 此刻仍是 2），
        // 逐条 upsert 会撞 (paper_id, order_no) 唯一键。先把留下的节整体挪走，
        // 后面 upsert 再把它们写回 1..N。
        db.prepare('UPDATE sections SET order_no = order_no + 1000 WHERE paper_id = ?').run(paper.id)
        paper.sections.forEach((section, sectionIndex) => {
          insertSection.run({
            ...section,
            paperId: paper.id,
            orderNo: section.orderNo ?? sectionIndex + 1,
            paragraphsJson: JSON.stringify(section.paragraphs || []),
            type: section.type || 'reading',
            audioFile: section.audioFile || '',
            durationMin: section.durationMin || 0,
            metaJson: JSON.stringify(section.meta || {}),
          })
          section.questions.forEach((question, questionIndex) => {
            insertQuestion.run({
              sectionId: section.id,
              orderNo: questionIndex + 1,
              no: question.no,
              stem: question.stem,
              optionsJson: JSON.stringify(question.options),
              answer: question.answer,
              explanationJson: JSON.stringify(question.explanation ?? {}),
              keyWordsJson: JSON.stringify(question.keyWords ?? []),
              groupLabel: question.groupLabel || '',
            })
          })
        })
      }
    }
    if (needDictionary) writeSeedState('dictionary', dictionaryFingerprint)
    if (needPapers) writeSeedState('papers', paperFingerprint)

  })()

  console.log(
    `[db] seeded ${words.length} words, ${papers.length} papers, ${dictionary.entries.length} dictionary entries`,
  )
}

export function ensureExtraWords() {
  const file = path.join(ROOT, 'data/seed/words-extra.json')
  if (!fs.existsSync(file)) return
  const extra = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{
    headword: string
    phonetic?: string
    pos: string
    meaningCn: string
    exampleEn: string
    exampleCn?: string
    exampleForm?: string
    book?: string
  }>
  if (!extra.length) return
  const existing = db.prepare('SELECT id, is_core, book FROM words WHERE headword = ? COLLATE NOCASE')
  const insert = db.prepare(`
    INSERT OR IGNORE INTO words
      (headword, phonetic, pos, meaning_cn, example_en, example_cn, example_form, level, is_core, book)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'cet6', 1, ?)
  `)
  const updateExtra = db.prepare(`
    UPDATE words SET
      phonetic = ?,
      pos = ?,
      meaning_cn = ?,
      example_en = ?,
      example_cn = ?,
      example_form = ?,
      book = ?
    WHERE id = ? AND book = 'all-papers'
  `)
  const promote = db.prepare(`
    UPDATE words SET
      is_core = 1,
      book = ?,
      phonetic = CASE WHEN phonetic = '' THEN ? ELSE phonetic END,
      pos = CASE WHEN pos = '' THEN ? ELSE pos END,
      meaning_cn = CASE WHEN meaning_cn = '' THEN ? ELSE meaning_cn END,
      example_en = CASE WHEN example_en = '' THEN ? ELSE example_en END,
      example_form = CASE WHEN example_form = '' THEN ? ELSE example_form END
    WHERE id = ? AND is_core = 0
  `)
  let inserted = 0
  db.transaction(() => {
    for (const word of extra) {
      const row = existing.get(word.headword) as
        | { id: number; is_core: number; book: string }
        | undefined
      const book = word.book || 'all-papers'
      if (row) {
        if (!row.is_core) {
          promote.run(
            book,
            word.phonetic || '',
            word.pos,
            word.meaningCn,
            word.exampleEn,
            word.exampleForm || word.headword,
            row.id,
          )
        } else if (row.book === 'all-papers') {
          updateExtra.run(
            word.phonetic || '',
            word.pos,
            word.meaningCn,
            word.exampleEn,
            word.exampleCn || '',
            word.exampleForm || word.headword,
            book,
            row.id,
          )
        }
        continue
      }
      insert.run(
        word.headword,
        word.phonetic || '',
        word.pos,
        word.meaningCn,
        word.exampleEn,
        word.exampleCn || '',
        word.exampleForm || word.headword,
        book,
      )
      inserted += 1
    }
  })()
  if (inserted) console.log(`[db] added ${inserted} extra core words`)
}
