import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const DB_PATH = path.resolve(ROOT, process.env.DB_PATH || 'server/data/app.db')

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true })

export const db = new Database(DB_PATH)
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')
// 默认 busy_timeout 是 0：一旦有第二个连接（另一个进程、或 dev 时的 seed 脚本）在写，
// 立即抛 SQLITE_BUSY。5 秒足够覆盖绝大多数并发窗口。
db.pragma('busy_timeout = 5000')
// WAL 下 synchronous=NORMAL 不会在崩溃时损坏库，只可能丢最后一个事务，比默认 FULL 快得多。
db.pragma('synchronous = NORMAL')

export function ensureSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      password_hash TEXT,
      nickname TEXT NOT NULL,
      is_guest INTEGER NOT NULL DEFAULT 1,
      daily_goal INTEGER NOT NULL DEFAULT 20,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS words (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      headword TEXT NOT NULL UNIQUE COLLATE NOCASE,
      phonetic TEXT NOT NULL DEFAULT '',
      pos TEXT NOT NULL DEFAULT '',
      meaning_cn TEXT NOT NULL,
      example_en TEXT NOT NULL DEFAULT '',
      example_cn TEXT NOT NULL DEFAULT '',
      example_form TEXT NOT NULL DEFAULT '',
      level TEXT NOT NULL DEFAULT 'cet6',
      is_core INTEGER NOT NULL DEFAULT 1,
      book TEXT NOT NULL DEFAULT '2026-06'
    );

    CREATE TABLE IF NOT EXISTS system_wordbooks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      level TEXT NOT NULL DEFAULT 'cet6',
      kind TEXT NOT NULL DEFAULT 'exam',
      sort_order INTEGER NOT NULL DEFAULT 100,
      source TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS seed_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wordbook_membership (
      book_id TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (book_id, word_id),
      FOREIGN KEY (book_id) REFERENCES system_wordbooks(id) ON DELETE CASCADE,
      FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_wbm_book ON wordbook_membership (book_id, position);
    CREATE INDEX IF NOT EXISTS idx_wbm_word ON wordbook_membership (word_id);

    CREATE TABLE IF NOT EXISTS custom_wordbooks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wordbook_words (
      book_id TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (book_id, word_id),
      FOREIGN KEY (book_id) REFERENCES custom_wordbooks(id) ON DELETE CASCADE,
      FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_wordbook_words_book ON wordbook_words (book_id, position);

    CREATE TABLE IF NOT EXISTS hidden_system_wordbooks (
      user_id TEXT NOT NULL,
      book_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, book_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS dictionary (
      word TEXT PRIMARY KEY COLLATE NOCASE,
      phonetic TEXT NOT NULL DEFAULT '',
      pos TEXT NOT NULL DEFAULT '',
      meaning_cn TEXT NOT NULL,
      translation TEXT NOT NULL DEFAULT '',
      tag TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS dictionary_forms (
      form TEXT PRIMARY KEY COLLATE NOCASE,
      base TEXT NOT NULL COLLATE NOCASE,
      FOREIGN KEY (base) REFERENCES dictionary(word) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_dictionary_forms_base ON dictionary_forms (base);

    CREATE TABLE IF NOT EXISTS word_reviews (
      user_id TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      box INTEGER NOT NULL DEFAULT 0,
      due_at TEXT NOT NULL,
      last_result TEXT,
      correct_count INTEGER NOT NULL DEFAULT 0,
      wrong_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, word_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_word_reviews_due ON word_reviews (user_id, due_at);

    CREATE TABLE IF NOT EXISTS word_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      mode TEXT NOT NULL,
      result TEXT NOT NULL,
      errors INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_word_logs_user_time ON word_logs (user_id, created_at);

    CREATE TABLE IF NOT EXISTS notebook (
      user_id TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      context_en TEXT NOT NULL DEFAULT '',
      word_form TEXT NOT NULL DEFAULT '',
      source_question_id INTEGER,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, word_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS papers (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'cet6',
      year INTEGER,
      month INTEGER,
      set_no INTEGER,
      source_note TEXT NOT NULL DEFAULT '',
      duration_min INTEGER NOT NULL DEFAULT 12,
      order_no INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sections (
      id TEXT PRIMARY KEY,
      paper_id TEXT NOT NULL,
      order_no INTEGER NOT NULL,
      title TEXT NOT NULL,
      passage_title TEXT NOT NULL,
      passage TEXT NOT NULL,
      translation TEXT NOT NULL DEFAULT '',
      paragraphs_json TEXT NOT NULL DEFAULT '[]',
      instructions TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'reading',
      audio_file TEXT NOT NULL DEFAULT '',
      duration_min INTEGER NOT NULL DEFAULT 0,
      meta_json TEXT NOT NULL DEFAULT '{}',
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE,
      UNIQUE (paper_id, order_no)
    );

    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      section_id TEXT NOT NULL,
      order_no INTEGER NOT NULL,
      no INTEGER NOT NULL,
      stem TEXT NOT NULL,
      options_json TEXT NOT NULL,
      answer TEXT NOT NULL,
      explanation_json TEXT NOT NULL DEFAULT '{}',
      key_words_json TEXT NOT NULL DEFAULT '[]',
      group_label TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
      UNIQUE (section_id, no)
    );
    CREATE INDEX IF NOT EXISTS idx_questions_section ON questions (section_id, order_no);

    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      paper_id TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'reading',
      status TEXT NOT NULL DEFAULT 'in_progress',
      correct_count INTEGER NOT NULL DEFAULT 0,
      total_count INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts (user_id, started_at);

    CREATE TABLE IF NOT EXISTS attempt_sections (
      attempt_id TEXT NOT NULL,
      section_id TEXT NOT NULL,
      submitted_at TEXT NOT NULL,
      correct_count INTEGER NOT NULL DEFAULT 0,
      total_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (attempt_id, section_id),
      FOREIGN KEY (attempt_id) REFERENCES attempts(id) ON DELETE CASCADE,
      FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS answers (
      attempt_id TEXT NOT NULL,
      question_id INTEGER NOT NULL,
      selected TEXT,
      uncertain TEXT,
      is_correct INTEGER,
      time_ms INTEGER NOT NULL DEFAULT 0,
      checked_at TEXT,
      PRIMARY KEY (attempt_id, question_id),
      FOREIGN KEY (attempt_id) REFERENCES attempts(id) ON DELETE CASCADE,
      FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
    );
    -- 统计页按「本次作答 + 批改时间」取数，没有这条索引会退化成全表扫。
    -- 必须放在 answers 建表之后：全新库执行到这一行时表还不存在，会报 no such table。
    CREATE INDEX IF NOT EXISTS idx_answers_attempt ON answers (attempt_id, checked_at);

    CREATE TABLE IF NOT EXISTS responses (
      attempt_id TEXT NOT NULL,
      section_id TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      word_count INTEGER NOT NULL DEFAULT 0,
      self_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (attempt_id, section_id),
      FOREIGN KEY (attempt_id) REFERENCES attempts(id) ON DELETE CASCADE,
      FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS annotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      data_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      UNIQUE (user_id, target_type, target_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `)

  // Lightweight migrations for databases created before the dictionary/paragraph work.
  const columns = (table: string) =>
    new Set(
      (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
        (row) => row.name,
      ),
    )
  const ensureColumn = (table: string, column: string, definition: string) => {
    if (!columns(table).has(column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
    }
  }
  ensureColumn('words', 'phonetic', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('words', 'example_form', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('words', 'is_core', 'INTEGER NOT NULL DEFAULT 1')
  ensureColumn('words', 'book', "TEXT NOT NULL DEFAULT '2026-06'")
  ensureColumn('sections', 'paragraphs_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn('sections', 'type', "TEXT NOT NULL DEFAULT 'reading'")
  ensureColumn('sections', 'audio_file', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('sections', 'duration_min', 'INTEGER NOT NULL DEFAULT 0')
  ensureColumn('sections', 'meta_json', "TEXT NOT NULL DEFAULT '{}'")
  ensureColumn('questions', 'group_label', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('attempts', 'scope', "TEXT NOT NULL DEFAULT 'reading'")
  ensureColumn('notebook', 'word_form', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('users', 'daily_goal', 'INTEGER NOT NULL DEFAULT 20')
  ensureColumn('users', 'active_book', "TEXT NOT NULL DEFAULT '2026-06'")
  ensureColumn('responses', 'self_json', "TEXT NOT NULL DEFAULT '{}'")
}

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
  const needDictionary = dictionaryCount === 0 || formCount === 0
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
  const insertQuestion = db.prepare(`
    INSERT OR IGNORE INTO questions (section_id, order_no, no, stem, options_json, answer, explanation_json, key_words_json, group_label)
    VALUES (@sectionId, @orderNo, @no, @stem, @optionsJson, @answer, @explanationJson, @keyWordsJson, @groupLabel)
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
              explanationJson: JSON.stringify(question.explanation),
              keyWordsJson: JSON.stringify(question.keyWords),
              groupLabel: question.groupLabel || '',
            })
          })
        })
      }
    }
    if (needPapers) writeSeedState('papers', paperFingerprint)
  })()

  console.log(
    `[db] seeded ${words.length} words, ${papers.length} papers, ${dictionary.entries.length} dictionary entries`,
  )
}

function ensureExtraWords() {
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

interface VocabBookSpec {
  id: string
  title: string
  level: string
  kind: string
  sortOrder: number
  source: string
  subtitle?: string
  file?: string
}

const LEGACY_BOOKS: VocabBookSpec[] = [
  {
    id: '2026-06',
    title: '本套核心词',
    subtitle: '2026-06 · 三套阅读',
    level: 'cet6',
    kind: 'exam',
    sortOrder: 10,
    source: '真题原文',
  },
  {
    id: 'all-papers',
    title: '全题库高频词',
    subtitle: '2021–2026 · 32 套真题',
    level: 'cet6',
    kind: 'exam',
    sortOrder: 20,
    source: '真题原文',
  },
]

const VOCAB_BOOKS: VocabBookSpec[] = [
  {
    id: 'cet6-outline',
    title: '六级大纲词汇',
    level: 'cet6',
    kind: 'outline',
    sortOrder: 30,
    source: '2026 版大纲词表',
    file: 'cet6-outline',
  },
  {
    id: 'cet4-outline',
    title: '四级大纲词汇',
    level: 'cet4',
    kind: 'outline',
    sortOrder: 40,
    source: '2026 版大纲词表',
    file: 'cet4-outline',
  },
  {
    id: 'cet6-core1500',
    title: '六级核心 1500 词',
    subtitle: '2026-12 · 高频核心',
    level: 'cet6',
    kind: 'core',
    sortOrder: 50,
    source: '2026 核心词表',
    file: 'cet6-core1500',
  },
  {
    id: 'cet4-core1500',
    title: '四级核心词表',
    subtitle: '2026-12 · 高频核心',
    level: 'cet4',
    kind: 'core',
    sortOrder: 60,
    source: '2026 核心词表',
    file: 'cet4-core1500',
  },
]

function bookWordCount(bookId: string): number {
  return (
    db.prepare('SELECT COUNT(*) AS n FROM wordbook_membership WHERE book_id = ?').get(bookId) as {
      n: number
    }
  ).n
}

function upsertSystemBook(spec: VocabBookSpec, count: number) {
  const subtitle = spec.subtitle || `${spec.source} · ${count} 词`
  db.prepare(`
    INSERT INTO system_wordbooks (id, title, subtitle, level, kind, sort_order, source)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      subtitle = excluded.subtitle,
      level = excluded.level,
      kind = excluded.kind,
      sort_order = excluded.sort_order,
      source = excluded.source
  `).run(spec.id, spec.title, subtitle, spec.level, spec.kind, spec.sortOrder, spec.source)
}

/**
 * Import the outline/core word lists that ship in data/seed/vocab/*.json.
 * Idempotent: a book is only imported while it has no membership rows, and every
 * write is INSERT OR IGNORE so an interrupted run can simply be repeated.
 */
export function ensureVocab() {
  const linkLegacy = () => {
    const link = db.prepare(`
      INSERT OR IGNORE INTO wordbook_membership (book_id, word_id, position)
      SELECT ?, id, ROW_NUMBER() OVER (ORDER BY id) - 1
      FROM words WHERE is_core = 1 AND book = ?
    `)
    for (const spec of LEGACY_BOOKS) {
      upsertSystemBook(spec, bookWordCount(spec.id))
      if (bookWordCount(spec.id) === 0) link.run(spec.id, spec.id)
      upsertSystemBook(spec, bookWordCount(spec.id))
    }
  }
  linkLegacy()

  const selectWord = db.prepare('SELECT id FROM words WHERE headword = ? COLLATE NOCASE')
  const insertWord = db.prepare(`
    INSERT OR IGNORE INTO words
      (headword, phonetic, pos, meaning_cn, example_en, example_cn, example_form, level, is_core, book)
    VALUES (?, ?, ?, ?, '', '', ?, ?, 1, ?)
  `)
  const insertMember = db.prepare(`
    INSERT OR IGNORE INTO wordbook_membership (book_id, word_id, position) VALUES (?, ?, ?)
  `)

  const imported: string[] = []
  for (const spec of VOCAB_BOOKS) {
    if (bookWordCount(spec.id) > 0) {
      upsertSystemBook(spec, bookWordCount(spec.id))
      continue
    }
    const file = path.join(ROOT, 'data/seed/vocab', `${spec.file}.json`)
    if (!fs.existsSync(file)) {
      console.warn(`[db] vocab seed missing: ${file}`)
      continue
    }
    const payload = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      words: Array<{ headword: string; phonetic?: string; pos?: string; meaningCn: string }>
    }
    if (!payload.words?.length) continue
    upsertSystemBook(spec, payload.words.length)
    db.transaction(() => {
      payload.words.forEach((word, index) => {
        const headword = word.headword.trim()
        if (!headword) return
        const existing = selectWord.get(headword) as { id: number } | undefined
        let wordId = existing?.id
        if (!wordId) {
          const result = insertWord.run(
            headword,
            word.phonetic || '',
            word.pos || '',
            word.meaningCn || '—',
            headword,
            spec.level,
            spec.id,
          )
          wordId = Number(result.lastInsertRowid)
        }
        insertMember.run(spec.id, wordId, index)
      })
    })()
    const count = bookWordCount(spec.id)
    upsertSystemBook(spec, count)
    imported.push(`${spec.id}(${count})`)
  }
  if (imported.length) console.log(`[db] imported vocab books: ${imported.join(', ')}`)
}

export function getActiveBook(userId: string): string {
  const row = db.prepare('SELECT active_book FROM users WHERE id = ?').get(userId) as
    | { active_book: string }
    | undefined
  return row?.active_book || '2026-06'
}

export function setActiveBook(userId: string, bookId: string) {
  db.prepare('UPDATE users SET active_book = ? WHERE id = ?').run(bookId, userId)
}

ensureSchema()
ensureSeed()
ensureExtraWords()
ensureVocab()
