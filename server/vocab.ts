import fs from 'node:fs'
import path from 'node:path'
import { ROOT, db } from './db'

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

/**
 * 已退役的词书：早期 db 里有一本「本套核心词」（id 2026-06），是从 2026-06 那一套
 * 阅读的 is_core 词反查出来的 71 个词。它的内容与「全题库高频词」「六级大纲词汇」
 * 高度重叠，用户点名把它从词书列表里删掉 —— 所以这里只留「退役清单」，
 * 由 retireLegacyBooks() 在 seed 时把老库里的行一并清掉。
 */
const RETIRED_BOOKS = ['2026-06', 'all-papers']

/**
 * 「开始学新词」落在哪本书：默认用六级核心 1500 词（高频、体量适中），
 * 用户自己切换过就按 users.active_book 走。默认值同时是 active_book 的兜底。
 */
export const DEFAULT_BOOK = 'cet6-core1500'

/**
 * 「四级高频词」由 scripts/build-frequency-book.mjs 按 128 套真题正文的真实词频生成
 * data/seed/vocab/top-cet4.json（池子取四级核心词表，避免 question/new/study 霸榜）。
 * 六级那本「全题库高频词」已被用户点名删掉，只剩这本四级侧。
 */
const FREQUENCY_CET4_BOOK: VocabBookSpec = {
  id: 'all-papers-cet4',
  title: '四级高频词',
  level: 'cet4',
  kind: 'exam',
  sortOrder: 21,
  source: '真题原文',
  file: 'top-cet4',
}

/**
 * 每本书一个一次性闸门：内容重跑（词频重算、词表更新）之后把对应的 key 删掉再 seed。
 * 不放在 ensureVocab 里按「成员数是否为 0」判断，是因为成员一直在，判断不出内容过期。
 */
const FREQUENCY_BOOKS: Array<{ spec: VocabBookSpec; flag: string }> = [
  { spec: FREQUENCY_CET4_BOOK, flag: 'vocab:all-papers-cet4:top-cet4' },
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
 * 退掉 RETIRED_BOOKS 里列出的词书，并把 active_book 归一。
 *
 * 做四件事：删书（membership 靠外键级联）、删它的隐藏记录、把 `users.active_book`
 * 指向「已不存在的书」的人统一迁到「全题库高频词」、最后清掉「不在任何词书里」的
 * 复习记录 —— 这些词本来就是这本书独有的，留着只会让 SRS 队列指向不存在的书。
 *
 * 归一那一句每轮都跑：老库的 `users.active_book` 是建表时写死的 DEFAULT '2026-06'，
 * 改 ensureColumn 的字符串对已建好的表无效，新游客还会继续落在这个默认值上。
 */
function retireLegacyBooks() {
  const present = db
    .prepare(`SELECT id FROM system_wordbooks WHERE id IN (${RETIRED_BOOKS.map(() => '?').join(', ')})`)
    .all(...RETIRED_BOOKS) as Array<{ id: string }>
  const ids = present.map((row) => row.id)

  db.transaction(() => {
    for (const id of ids) {
      db.prepare('DELETE FROM hidden_system_wordbooks WHERE book_id = ?').run(id)
      db.prepare('DELETE FROM system_wordbooks WHERE id = ?').run(id)
    }
    const moved = db
      .prepare(
        `UPDATE users SET active_book = ?
         WHERE active_book NOT IN (SELECT id FROM system_wordbooks)`,
      )
      .run(DEFAULT_BOOK).changes
    // 只清「这本书独有的词」的复习记录。早先是无条件删除「不在任何系统词书里」的行，
    // 但自建词书（wordbook_words）与生词本里的词本来就不在系统词书 —— 每次启动都会
    // 把它们的 box / due_at / 正确数清零，等于把进度偷偷抹掉。
    db.prepare(
      `DELETE FROM word_reviews
        WHERE word_id NOT IN (SELECT word_id FROM wordbook_membership)
          AND NOT EXISTS (SELECT 1 FROM wordbook_words wbw WHERE wbw.word_id = word_reviews.word_id)
          AND NOT EXISTS (SELECT 1 FROM notebook n WHERE n.user_id = word_reviews.user_id AND n.word_id = word_reviews.word_id)`,
    ).run()
    if (ids.length || moved) {
      console.log(`[db] retired word books: ${ids.join(', ') || 'none'} · active_book 归一 ${moved}`)
    }
  })()
}

/**
 * Import the outline/core word lists that ship in data/seed/vocab/*.json.
 * Idempotent: a book is only imported while it has no membership rows, and every
 * write is INSERT OR IGNORE so an interrupted run can simply be repeated.
 */
export function ensureVocab() {
  retireLegacyBooks()

  const selectWord = db.prepare('SELECT id FROM words WHERE headword = ? COLLATE NOCASE')
  const insertWord = db.prepare(`
    INSERT OR IGNORE INTO words
      (headword, phonetic, pos, meaning_cn, example_en, example_cn, example_form, level, is_core, book)
    VALUES (?, ?, ?, ?, '', '', ?, ?, 1, ?)
  `)
  const insertMember = db.prepare(`
    INSERT OR IGNORE INTO wordbook_membership (book_id, word_id, position) VALUES (?, ?, ?)
  `)

  /** 按给定顺序把词条塞进一本书；已存在的词条复用 id，只补 membership。 */
  const insertWords = (
    spec: VocabBookSpec,
    words: Array<{ headword: string; phonetic?: string; pos?: string; meaningCn: string }>,
  ) => {
    words.forEach((word, index) => {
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
  }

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
    db.transaction(() => insertWords(spec, payload.words))()
    const count = bookWordCount(spec.id)
    upsertSystemBook(spec, count)
    imported.push(`${spec.id}(${count})`)
  }

  ensureFrequencyBook(insertWords)
  if (imported.length) console.log(`[db] imported vocab books: ${imported.join(', ')}`)
  applyPaperExamples()
  normalizeWordLevels()
}

/**
 * 高频词书：一次性的「整本替换」。允许重跑，靠 seed_state 里的指纹挡住重复导入
 * —— membership 已经有几百行，光看「有没有成员」判断不出内容是否过期。
 * 内容真变了（重跑 build-frequency-book），删掉对应指纹再 seed 即可。
 */
function ensureFrequencyBook(
  insertWords: (
    spec: VocabBookSpec,
    words: Array<{ headword: string; phonetic?: string; pos?: string; meaningCn: string }>,
  ) => void,
) {
  for (const { spec, flag } of FREQUENCY_BOOKS) rebuildFrequencyBook(spec, flag, insertWords)
}

function rebuildFrequencyBook(
  spec: VocabBookSpec,
  flag: string,
  insertWords: (
    spec: VocabBookSpec,
    words: Array<{ headword: string; phonetic?: string; pos?: string; meaningCn: string }>,
  ) => void,
) {
  const done =
    (db.prepare('SELECT value FROM seed_state WHERE key = ?').get(flag) as
      | { value: string }
      | undefined)?.value === 'done'
  if (done) {
    upsertSystemBook(spec, bookWordCount(spec.id))
    return
  }
  const file = path.join(ROOT, 'data/seed/vocab', `${spec.file}.json`)
  if (!fs.existsSync(file)) {
    console.warn(`[db] frequency book missing: ${file}`)
    upsertSystemBook(spec, bookWordCount(spec.id))
    return
  }
  const payload = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    words: Array<{ headword: string; phonetic?: string; pos?: string; meaningCn: string }>
  }
  if (!payload.words?.length) {
    upsertSystemBook(spec, bookWordCount(spec.id))
    return
  }
  // 先把书本身写进去：wordbook_membership.book_id 有外键指向 system_wordbooks，
  // 全新库上如果先插 membership 会直接 FOREIGN KEY constraint failed。
  upsertSystemBook(spec, payload.words.length)
  db.transaction(() => {
    // 旧的样本先清掉，再按词频顺序重排——否则新旧混在一起，position 也会撞。
    db.prepare('DELETE FROM wordbook_membership WHERE book_id = ?').run(spec.id)
    insertWords(spec, payload.words)
    db.prepare(
      'INSERT INTO seed_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ).run(flag, 'done')
  })()
  const count = bookWordCount(spec.id)
  upsertSystemBook(spec, count)
  console.log(`[db] rebuilt frequency book ${spec.id}(${count})`)
}

/**
 * 同一个 headword 会同时出现在四级与六级词表里，而 words.level 是单值列，
 * 早先是「最后导入的那本书说了算」——六级词表在后，于是四级词被标成六级。
 * 这里按「能背到它的最低级别」重算：只要在任一四级词书里出现过就是 cet4。
 */
function normalizeWordLevels() {
  const result = db
    .prepare(
      `
      UPDATE words
         SET level = CASE
           WHEN EXISTS (
             SELECT 1
               FROM wordbook_membership m
               JOIN system_wordbooks b ON b.id = m.book_id
              WHERE m.word_id = words.id AND b.level = 'cet4'
           ) THEN 'cet4'
           ELSE 'cet6'
         END
    `,
    )
    .run()
  if (result.changes) console.log(`[db] words.level 重算 ${result.changes} 行`)
}

interface PaperExample {
  en: string
  zh?: string
  source?: string
  form?: string
}

/**
 * 词表本身没有例句，scripts/build-vocab-examples.mjs 从真题正文里按词形
 * 反抽了一句「真实出现过的话」，这里只填补空白，词典原有例句不动。
 * 每次启动都跑一遍也行：命中条件是 example_en = ''，第二次就是空转。
 */
function applyPaperExamples() {
  const files = ['examples.json', 'examples-extra.json'].map((name) =>
    path.join(ROOT, 'data/seed/vocab', name),
  )
  const payloads: Array<Record<string, Record<string, PaperExample>>> = []
  for (const file of files) {
    if (!fs.existsSync(file)) continue
    try {
      payloads.push(JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Record<string, PaperExample>>)
    } catch (error) {
      console.warn(`[db] vocab examples unreadable: ${(error as Error).message}`)
    }
  }
  if (!payloads.length) return
  const update = db.prepare(`
    UPDATE words SET example_en = ?, example_cn = ?, example_form = ?, example_source = ?
    WHERE headword = ? COLLATE NOCASE AND (example_en IS NULL OR example_en = '')
  `)
  // 早先版本只挑「第一次出现」的句子，很多例句只有英文、没有中译。
  // 现在例句生成器优先带中译的句子，这里把「有英文没中文」的旧例句换成新的带译版本。
  const upgrade = db.prepare(`
    UPDATE words SET example_en = ?, example_cn = ?, example_form = ?, example_source = ?
    WHERE headword = ? COLLATE NOCASE
      AND example_en <> ''
      AND (example_cn IS NULL OR example_cn = '')
      AND ? <> ''
  `)
  const stamp = db.prepare(`
    UPDATE words SET example_source = ? WHERE headword = ? COLLATE NOCASE AND example_en = ?
  `)
  let filled = 0
  let upgraded = 0
  db.transaction(() => {
    for (const payload of payloads) {
      for (const examples of Object.values(payload)) {
        for (const [headword, example] of Object.entries(examples)) {
          if (!example?.en) continue
          const result = update.run(
            example.en,
            example.zh || '',
            example.form || headword,
            example.source || '',
            headword,
          )
          filled += result.changes
          if (!result.changes) {
            // 骨架句（非真题）绝不能顶替已有的真题原句：它只是「没别的例句可用」时的兜底，
            // 所以只允许真题/资料原句去升级「有英文没中文」的旧例句。
            const fallback = (example.source || '').startsWith('非真题')
            if (example.zh && !fallback) {
              const changed = upgrade.run(
                example.en,
                example.zh,
                example.form || headword,
                example.source || '',
                headword,
                example.zh,
              )
              upgraded += changed.changes
            } else {
              stamp.run(example.source || '', headword, example.en)
            }
          }
        }
      }
    }
  })()
  if (filled) console.log(`[db] filled ${filled} word examples from papers`)
  if (upgraded) console.log(`[db] upgraded ${upgraded} word examples with a Chinese line`)
}

export function getActiveBook(userId: string): string {
  const row = db.prepare('SELECT active_book FROM users WHERE id = ?').get(userId) as
    | { active_book: string }
    | undefined
  const id = row?.active_book || DEFAULT_BOOK
  // 书被退役（或老库里的默认值指向已删的词书）时回退，别让整个背单词页落在空书上。
  const exists = db.prepare('SELECT 1 FROM system_wordbooks WHERE id = ?').get(id)
  return exists ? id : DEFAULT_BOOK
}

export function setActiveBook(userId: string, bookId: string) {
  db.prepare('UPDATE users SET active_book = ? WHERE id = ?').run(bookId, userId)
}
