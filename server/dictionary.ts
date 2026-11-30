import { db } from './db'
import type { LookupEntry } from '../shared/types'

interface DictionaryRow {
  word: string
  phonetic: string
  pos: string
  meaning_cn: string
  translation: string
  tag: string
}

interface CoreWordRow {
  id: number
  headword: string
  phonetic: string
  pos: string
  meaning_cn: string
  in_notebook: number
}

const CONTRACTIONS: Record<string, string> = {
  "doesn't": 'does',
  "don't": 'do',
  "didn't": 'do',
  "isn't": 'is',
  "aren't": 'are',
  "wasn't": 'was',
  "weren't": 'were',
  "won't": 'will',
  "can't": 'can',
  "couldn't": 'could',
  "shouldn't": 'should',
  "wouldn't": 'would',
  "hasn't": 'has',
  "haven't": 'have',
  "hadn't": 'had',
  "it's": 'it',
  "that's": 'that',
  "there's": 'there',
  "what's": 'what',
  "who's": 'who',
  "he's": 'he',
  "she's": 'she',
  "we're": 'we',
  "they're": 'they',
  "you're": 'you',
  "i'm": 'i',
  "i've": 'i',
  "we've": 'we',
  "they've": 'they',
  "you've": 'you',
  "i'll": 'i',
  "we'll": 'we',
  "they'll": 'they',
  "you'll": 'you',
  "let's": 'let',
}

function basicNormalize(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/^[^a-z]+|[^a-z']+$/g, '')
    .trim()
}

export function normalizeLookup(raw: string): string {
  let word = basicNormalize(raw)
  if (!word) return ''
  word = word.replace(/'s$/, '')
  word = word.replace(/s'$/, 's')
  word = word.replace(/'$/, '')
  if (CONTRACTIONS[word]) return CONTRACTIONS[word]
  if (word.endsWith("n't")) {
    const base = word.slice(0, -3)
    if (base) return CONTRACTIONS[`${base}n't`] || base
  }
  word = word.replace(/'(re|ve|ll|d|m)$/, '')
  return word
}

function candidates(raw: string): string[] {
  const word = normalizeLookup(raw)
  if (!word) return []
  const out = new Set<string>([word])
  const add = (value: string) => {
    const normalized = basicNormalize(value)
    if (normalized) out.add(normalized)
  }
  if (word.endsWith('ies')) add(word.slice(0, -3) + 'y')
  if (word.endsWith('es')) add(word.slice(0, -2))
  if (word.endsWith('s')) add(word.slice(0, -1))
  if (word.endsWith('ed')) {
    add(word.slice(0, -2))
    add(word.slice(0, -1))
  }
  if (word.endsWith('ing')) {
    add(word.slice(0, -3))
    add(word.slice(0, -3) + 'e')
  }
  if (word.endsWith('ly')) add(word.slice(0, -2))
  if (word.includes('-')) {
    for (const part of word.split('-')) if (part.length > 1) add(part)
  }
  return [...out]
}

function dictionaryEntry(word: string): DictionaryRow | null {
  return (
    (db
      .prepare(
        'SELECT word, phonetic, pos, meaning_cn, translation, tag FROM dictionary WHERE word = ? COLLATE NOCASE',
      )
      .get(word) as DictionaryRow | undefined) ?? null
  )
}

function dictionaryBaseForForm(form: string): string | null {
  const row = db
    .prepare('SELECT base FROM dictionary_forms WHERE form = ? COLLATE NOCASE')
    .get(form) as { base: string } | undefined
  return row?.base ?? null
}

export function coreWordForUser(userId: string, headword: string): CoreWordRow | null {
  return (
    (db
      .prepare(`
        SELECT w.id, w.headword, w.phonetic, w.pos, w.meaning_cn,
               CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
        FROM words w
        LEFT JOIN notebook n ON n.user_id = ? AND n.word_id = w.id
        WHERE w.headword = ? COLLATE NOCASE
        LIMIT 1
      `)
      .get(userId, headword) as CoreWordRow | undefined) ?? null
  )
}

export function lookupWord(userId: string, raw: string): LookupEntry | null {
  const matchedForm = basicNormalize(raw)
  if (!matchedForm) return null

  // Exact entries win (media, means, etc. can be words in their own right).
  const exactWord = normalizeLookup(raw)
  const exactDict = exactWord ? dictionaryEntry(exactWord) : null
  if (exactDict) return buildLookup(userId, exactDict, raw, matchedForm)
  const exactCore = exactWord ? coreWordForUser(userId, exactWord) : null
  if (exactCore) {
    return {
      headword: exactCore.headword,
      matchedForm,
      phonetic: exactCore.phonetic,
      pos: exactCore.pos,
      meaningCn: exactCore.meaning_cn,
      translation: exactCore.meaning_cn,
      tags: '',
      wordId: exactCore.id,
      inNotebook: Boolean(exactCore.in_notebook),
      isCore: true,
    }
  }

  const candidateList = candidates(raw)
  for (const candidate of candidateList) {
    const base = dictionaryBaseForForm(candidate)
    if (base) {
      const dict = dictionaryEntry(base) || dictionaryEntry(candidate)
      if (dict) return buildLookup(userId, dict, raw, matchedForm)
    }
    const dict = dictionaryEntry(candidate)
    if (dict) return buildLookup(userId, dict, raw, matchedForm)
    const core = coreWordForUser(userId, candidate)
    if (core) {
      return {
        headword: core.headword,
        matchedForm,
        phonetic: core.phonetic,
        pos: core.pos,
        meaningCn: core.meaning_cn,
        translation: core.meaning_cn,
        tags: '',
        wordId: core.id,
        inNotebook: Boolean(core.in_notebook),
        isCore: true,
      }
    }
  }
  return null
}

function buildLookup(
  userId: string,
  dict: DictionaryRow,
  raw: string,
  matchedForm: string,
): LookupEntry {
  const core = coreWordForUser(userId, dict.word)
  return {
    headword: dict.word,
    matchedForm,
    phonetic: dict.phonetic || core?.phonetic || '',
    pos: dict.pos || core?.pos || '',
    meaningCn: dict.meaning_cn || core?.meaning_cn || '',
    translation: dict.translation || dict.meaning_cn || core?.meaning_cn || '',
    tags: dict.tag || '',
    wordId: core?.id ?? null,
    inNotebook: Boolean(core?.in_notebook),
    isCore: Boolean(core),
  }
}

/**
 * 中 → 英反查：学生写译文时卡在「天宫空间站怎么翻」，而 /dict/lookup 只认英文词条。
 * 这里按释义做子串匹配，只读不写库，也不建词条 —— 它是写作/翻译时的辅助。
 * 结果按词条长度升序（短的更可能是基础词），核心词表优先于词典表。
 */
export interface ReverseEntry {
  headword: string
  pos: string
  meaningCn: string
  core: boolean
}

export function reverseLookup(raw: string, limit = 12): ReverseEntry[] {
  const query = raw.trim()
  if (!query) return []
  const needle = `%${query.replace(/[\\%_]/g, (mark) => `\\${mark}`)}%`
  const fromWords = db
    .prepare(`
      SELECT headword, pos, meaning_cn FROM words
      WHERE meaning_cn LIKE ? ESCAPE '\\'
      ORDER BY length(headword), headword
      LIMIT ?
    `)
    .all(needle, limit) as Array<{ headword: string; pos: string; meaning_cn: string }>
  const fromDict = db
    .prepare(`
      SELECT word AS headword, pos, meaning_cn FROM dictionary
      WHERE meaning_cn LIKE ? ESCAPE '\\'
      ORDER BY length(word), word
      LIMIT ?
    `)
    .all(needle, limit) as Array<{ headword: string; pos: string; meaning_cn: string }>

  const merged: ReverseEntry[] = []
  const seen = new Set<string>()
  for (const row of fromWords) {
    const key = row.headword.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    merged.push({ headword: row.headword, pos: row.pos, meaningCn: row.meaning_cn, core: true })
  }
  for (const row of fromDict) {
    const key = row.headword.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    merged.push({ headword: row.headword, pos: row.pos, meaningCn: row.meaning_cn, core: false })
  }
  return merged.slice(0, limit)
}

export type DictionaryLevel = 'cet4' | 'cet6' | 'general'

export interface DictionaryItem {
  headword: string
  phonetic: string
  pos: string
  meaningCn: string
  tags: string
  /**
   * 这个词属于哪一级：四级 / 六级 / 通用。
   * 一个词只归一级 —— 出现在任一本四级词书里算四级，只在六级词书里算六级，
   * 两边都没有（大部分托福/雅思词、专名）算通用。这样「筛四级」出来的每个词
   * 都是真的四级词，不会和六级互相覆盖。
   */
  level: DictionaryLevel
  /** 是否在核心词表里（能直接背、能看例句） */
  core: boolean
}

/**
 * 重建词典浏览索引：把 dictionary（11,237 条）与 words（词书里的 5,954 条）
 * 合成一张表，并把「一个词属于哪一级」一次算好。
 *
 * 为什么不是查询时现算：级别要看 `wordbook_membership`，按词 JOIN 的代价是
 * 每页扫十几万行，翻页会明显变慢；而级别只随词书变动，seed 时重算一次就够。
 * 幂等：整表重建。
 */
export function refreshDictionaryIndex(force = false): {
  total: number
  byLevel: Record<string, number>
} {
  // 整表重建有成本（一万多行 + 两次带 EXISTS 关联的 INSERT），启动时不该每次都跑。
  // 用「词条数 + 词典数 + 归属数 + 词书数」当签名：任一处变了就重建，否则只报数。
  const sig = [
    (db.prepare('SELECT COUNT(*) AS n FROM words').get() as { n: number }).n,
    (db.prepare('SELECT COUNT(*) AS n FROM dictionary').get() as { n: number }).n,
    (db.prepare('SELECT COUNT(*) AS n FROM wordbook_membership').get() as { n: number }).n,
    (db.prepare('SELECT COUNT(*) AS n FROM system_wordbooks').get() as { n: number }).n,
    (db.prepare('SELECT COUNT(*) AS n FROM dictionary_index').get() as { n: number }).n,
  ].join(':')
  const stored = (
    db.prepare("SELECT value FROM seed_state WHERE key = 'dictionary-index'").get() as
      | { value: string }
      | undefined
  )?.value
  if (!force && stored === sig) {
    return countByLevel()
  }

  const levelOf = `
    CASE
      WHEN EXISTS (
        SELECT 1 FROM wordbook_membership m
          JOIN system_wordbooks b ON b.id = m.book_id
         WHERE m.word_id = w.id AND b.level = 'cet4'
      ) THEN 'cet4'
      WHEN EXISTS (
        SELECT 1 FROM wordbook_membership m
          JOIN system_wordbooks b ON b.id = m.book_id
         WHERE m.word_id = w.id AND b.level = 'cet6'
      ) THEN 'cet6'
      -- 没有词书归属的词（查词时被 ensureWordForLookup 现建的那些）退回 ECDICT 的 tag，
      -- 否则它们会在词典里显示成「通用」，跟真正的大纲外词混在一起。
      WHEN EXISTS (
        SELECT 1 FROM dictionary d WHERE d.word = w.headword COLLATE NOCASE AND d.tag LIKE '%cet4%'
      ) THEN 'cet4'
      WHEN EXISTS (
        SELECT 1 FROM dictionary d WHERE d.word = w.headword COLLATE NOCASE AND d.tag LIKE '%cet6%'
      ) THEN 'cet6'
      ELSE 'general'
    END`
  db.transaction(() => {
    db.prepare('DELETE FROM dictionary_index').run()
    db.prepare(
      `INSERT INTO dictionary_index (word, phonetic, pos, meaning_cn, tag, level, core, has_example)
       SELECT w.headword, w.phonetic, w.pos, w.meaning_cn,
              COALESCE((SELECT d.tag FROM dictionary d WHERE d.word = w.headword COLLATE NOCASE LIMIT 1), ''),
              ${levelOf}, 1,
              CASE WHEN w.example_en <> '' THEN 1 ELSE 0 END
         FROM words w`,
    ).run()
    db.prepare(
      `INSERT INTO dictionary_index (word, phonetic, pos, meaning_cn, tag, level, core, has_example)
       SELECT d.word, d.phonetic, d.pos, d.meaning_cn, d.tag, 'general', 0, 0
         FROM dictionary d
        WHERE NOT EXISTS (SELECT 1 FROM words w WHERE w.headword = d.word COLLATE NOCASE)`,
    ).run()
    db.prepare(
      "INSERT INTO seed_state (key, value) VALUES ('dictionary-index', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(sig)
  })()
  return countByLevel()
}

function countByLevel(): { total: number; byLevel: Record<string, number> } {
  const rows = db
    .prepare('SELECT level, COUNT(*) AS n FROM dictionary_index GROUP BY level')
    .all() as Array<{ level: string; n: number }>
  const byLevel: Record<string, number> = {}
  for (const row of rows) byLevel[row.level] = row.n
  const total = rows.reduce((sum, row) => sum + row.n, 0)
  return { total, byLevel }
}

export interface DictionaryPage {
  items: DictionaryItem[]
  total: number
  offset: number
  limit: number
}

/**
 * 词典页：可以查「所有词」—— 词书里的词（hello 这种只在词书、不在词典表里的也在）
 * 与 ECDICT 的 11,237 条合并；可以按首字母、按级别（四级/六级/通用）过滤，或直接搜。
 */
export function browseDictionary(params: {
  q?: string
  level?: 'all' | DictionaryLevel
  letter?: string
  offset?: number
  limit?: number
}): DictionaryPage {
  const limit = Math.min(200, Math.max(1, params.limit ?? 40))
  const offset = Math.max(0, params.offset ?? 0)
  const query = (params.q || '').trim()
  const level = params.level || 'all'
  const letter = (params.letter || '').trim().toLowerCase()

  const where: string[] = []
  const args: Array<string | number> = []
  if (query) {
    where.push("(word LIKE ? ESCAPE '\\' OR meaning_cn LIKE ? ESCAPE '\\')")
    const needle = `%${query.replace(/[\\%_]/g, (mark) => `\\${mark}`)}%`
    args.push(needle, needle)
  }
  if (letter && /^[a-z]$/.test(letter)) {
    where.push('word GLOB ?')
    args.push(`${letter}*`)
  }
  if (level !== 'all') {
    where.push('level = ?')
    args.push(level)
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''

  const total = (
    db.prepare(`SELECT COUNT(*) AS n FROM dictionary_index ${clause}`).get(...args) as { n: number }
  ).n
  const rows = db
    .prepare(
      `SELECT word, phonetic, pos, meaning_cn, tag, level, core, has_example
         FROM dictionary_index ${clause}
        ORDER BY word COLLATE NOCASE
        LIMIT ? OFFSET ?`,
    )
    .all(...args, limit, offset) as Array<{
    word: string
    phonetic: string
    pos: string
    meaning_cn: string
    tag: string
    level: DictionaryLevel
    core: number
    has_example: number
  }>

  return {
    items: rows.map((row) => ({
      headword: row.word,
      phonetic: row.phonetic,
      pos: row.pos,
      meaningCn: row.meaning_cn,
      tags: row.tag || '',
      level: row.level,
      core: Boolean(row.core),
    })),
    total,
    offset,
    limit,
  }
}

/** 词典页里点开某个词时，把例句一起带上（有真题原句就先给真题原句）。 */
export function dictionaryDetail(headword: string): (DictionaryItem & { exampleEn: string; exampleCn: string; exampleSource: string }) | null {
  const row = dictionaryEntry(headword)
  const core = (
    db
      .prepare(
        `SELECT headword, phonetic, pos, meaning_cn, example_en, example_cn, example_source
           FROM words WHERE headword = ? COLLATE NOCASE LIMIT 1`,
      )
      .get(headword) as
      | {
          headword: string
          phonetic: string
          pos: string
          meaning_cn: string
          example_en: string
          example_cn: string
          example_source: string
        }
      | undefined
  )
  if (!row && !core) return null
  const indexed = db
    .prepare('SELECT level FROM dictionary_index WHERE word = ? COLLATE NOCASE')
    .get(row?.word ?? core!.headword) as { level: DictionaryLevel } | undefined
  return {
    headword: row?.word ?? core!.headword,
    phonetic: row?.phonetic || core?.phonetic || '',
    pos: row?.pos || core?.pos || '',
    meaningCn: row?.meaning_cn || core?.meaning_cn || '',
    tags: row?.tag || '',
    level: indexed?.level ?? 'general',
    core: Boolean(core),
    exampleEn: core?.example_en || '',
    exampleCn: core?.example_cn || '',
    exampleSource: core?.example_source || '',
  }
}

export function ensureWordForLookup(
  userId: string,
  lookup: LookupEntry,
  contextEn: string,
  form: string,
): { id: number; headword: string } {
  if (lookup.wordId) {
    return { id: lookup.wordId, headword: lookup.headword }
  }
  const existing = coreWordForUser(userId, lookup.headword)
  if (existing) return { id: existing.id, headword: existing.headword }

  const info = db
    .prepare(`
      INSERT INTO words
        (headword, phonetic, pos, meaning_cn, example_en, example_cn, example_form, level, is_core)
      VALUES (?, ?, ?, ?, ?, '', ?, 'cet6', 0)
    `)
    .run(
      lookup.headword,
      lookup.phonetic,
      lookup.pos,
      lookup.meaningCn,
      contextEn.slice(0, 1200),
      form || lookup.headword,
    )
  return { id: Number(info.lastInsertRowid), headword: lookup.headword }
}
