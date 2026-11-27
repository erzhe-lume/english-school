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
  ensureColumn('responses', 'self_json', "TEXT NOT NULL DEFAULT '{}'")
}

function readSeed(name: string) {
  const file = path.join(ROOT, 'data/seed', name)
  if (!fs.existsSync(file)) {
    throw new Error(`Seed file missing: ${file}. Run "node scripts/build-seed.mjs" first.`)
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'))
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
  const needPapers = paperCount === 0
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
    INSERT OR IGNORE INTO papers (id, title, level, year, month, set_no, source_note, duration_min, order_no)
    VALUES (@id, @title, @level, @year, @month, @setNo, @sourceNote, @durationMin, @orderNo)
  `)
  const insertSection = db.prepare(`
    INSERT OR IGNORE INTO sections
      (id, paper_id, order_no, title, passage_title, passage, translation, paragraphs_json, instructions, type, audio_file, duration_min, meta_json)
    VALUES
      (@id, @paperId, @orderNo, @title, @passageTitle, @passage, @translation, @paragraphsJson, @instructions, @type, @audioFile, @durationMin, @metaJson)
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

ensureSchema()
ensureSeed()
ensureExtraWords()
