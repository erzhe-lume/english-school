import { db, getActiveBook } from './db'
import { bookExistsFilter, bookJoin, resolveBook } from './book-scope'
import { reviewQuota } from './word-quota'
import type { WordEntry, WordSessionItem } from '../shared/types'
import type { WordRow } from './rows'

/**
 * 单词队列与词表的数据访问。
 *
 * 这一块是整个项目里参数最绕的 SQL：到期词、新词、生词本兜底三条查询共用
 * 「级别 / 词书 / 生词本」三段可拼接条件，早先散在路由里时，改一处条件
 * 很容易只改到其中两条（出现过「到期队列看不见生词本里的词」的问题）。
 * 现在三段条件在 `buildScope()` 里只写一次，三条查询各自拼接。
 */

export interface SessionQuery {
  level: 'cet4' | 'cet6'
  deck: 'core' | 'notebook' | 'all'
  book?: string
  limit?: number
}

export interface ListQuery {
  level: 'cet4' | 'cet6'
  deck: 'core' | 'notebook' | 'all'
  book?: string
  q: string
  offset: number
  limit: number
}

function baseWord(row: WordRow, bookOverride?: string): WordEntry {
  return {
    id: row.id,
    headword: row.headword,
    phonetic: row.phonetic,
    pos: row.pos,
    meaningCn: row.meaning_cn,
    exampleEn: row.example_en,
    exampleCn: row.example_cn,
    exampleForm: row.example_form || row.headword,
    exampleSource: row.example_source || '',
    level: row.level,
    book: bookOverride || row.book || '2026-06',
  }
}

/**
 * 词条 → 练习卡。
 *
 * 生词本模式（`useNotebookContext`）下用用户存的**原句**顶掉词典例句：
 * 「在真题里见过它」比「词典给的例句」更有记忆价值，所以原句在时连出处都清空
 * —— 那句原句不是词典例句，不能标成「真题原句 · …」。
 */
export function sessionItem(
  row: WordRow,
  isNew: boolean,
  useNotebookContext = false,
  bookOverride?: string,
): WordSessionItem {
  const notebookContext = useNotebookContext ? (row.notebook_context || '').trim() : ''
  return {
    ...baseWord(row, bookOverride),
    exampleEn: notebookContext || row.example_en,
    exampleCn: notebookContext ? '' : row.example_cn,
    exampleForm: (useNotebookContext ? row.notebook_form || '' : '') || row.example_form || row.headword,
    exampleSource: notebookContext ? '' : row.example_source || '',
    box: row.box ?? 0,
    dueAt: row.due_at ?? null,
    isNew,
    inNotebook: Boolean(row.in_notebook),
  }
}

function buildScope(deck: SessionQuery['deck'], bookId: string | null): string {
  if (deck === 'notebook') return 'AND n.word_id IS NOT NULL'
  if (deck === 'core') return bookId ? '' : 'AND w.is_core = 1'
  return bookId ? '' : 'AND (w.is_core = 1 OR n.word_id IS NOT NULL)'
}

export interface WordSessionPage {
  items: WordSessionItem[]
  book: string | null
  dueCount: number
  newCount: number
  quota: { cap: number; reviewed: number; remaining: number; dueTotal: number; deferred: number }
}

export function readWordSession(userId: string, query: SessionQuery): WordSessionPage {
  const now = new Date().toISOString()
  const settingsRow = db.prepare('SELECT daily_goal FROM users WHERE id = ?').get(userId) as
    | { daily_goal: number }
    | undefined
  const configuredLimit = settingsRow?.daily_goal ?? 20
  // 0 表示不限；内部用一个高上限，让一次会话能把整本词书过完。
  const limit = query.limit ?? (configuredLimit > 0 ? configuredLimit : 100000)
  const requestedBook = query.book ?? getActiveBook(userId)
  const book = resolveBook(userId, requestedBook)
  const bookId = book?.id ?? null
  const bookFilter = bookExistsFilter(book)
  const bookOrNotebook = bookId ? `AND (${bookFilter.replace(/^AND /, '')} OR n.word_id IS NOT NULL)` : ''
  const scope = buildScope(query.deck, bookId)
  const notebookOnly = query.deck === 'notebook'
  const quota = reviewQuota(userId)
  // 指定词书时归属由 membership 决定；`words.level` 只是「最低所属级别」的归一结果，
  // 再拿它筛一遍会把「六级书里、四级大纲也收」的词从队列里漏掉
  // （实测 2026-06 的 71 个词有 32 个被归一成 cet4，六级用户就再也见不到它们）。
  const levelFilter = bookId ? '' : 'AND w.level = @level'
  // 到期复习一天最多 cap 个：攒了几百个到期词时，剩下那批顺延到明天
  // （due_at 不动，明天还是「到期」，只是今天不推给用户）。
  const dueLimit = Math.min(limit, quota.remaining)

  const dueWhere = `
      FROM word_reviews wr
      JOIN words w ON w.id = wr.word_id
      LEFT JOIN notebook n ON n.user_id = wr.user_id AND n.word_id = w.id
      WHERE wr.user_id = @userId
        AND wr.due_at <= @now
        ${levelFilter}
        ${scope}
        ${bookOrNotebook}`
  const dueTotal = (
    db.prepare(`SELECT COUNT(*) AS n ${dueWhere}`).get({
      userId,
      now,
      level: query.level,
      book: bookId,
    }) as { n: number }
  ).n

  const dueRows =
    dueLimit === 0
      ? []
      : (db
          .prepare(
            `
      SELECT w.*, wr.box, wr.due_at,
             n.context_en AS notebook_context, n.word_form AS notebook_form,
             CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
      ${dueWhere}
      ORDER BY wr.due_at ASC
      LIMIT @limit
    `,
          )
          .all({ userId, now, level: query.level, book: bookId, limit: dueLimit }) as WordRow[])

  const remaining = Math.max(0, limit - dueRows.length)
  const newRows =
    remaining === 0
      ? []
      : (db
          .prepare(
            `
            SELECT w.*, 0 AS box, NULL AS due_at,
                   n.context_en AS notebook_context, n.word_form AS notebook_form,
                   CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
            FROM words w
            LEFT JOIN notebook n ON n.user_id = @userId AND n.word_id = w.id
            WHERE 1 = 1
              ${levelFilter}
              ${bookOrNotebook}
              AND NOT EXISTS (
                SELECT 1 FROM word_reviews wr WHERE wr.user_id = @userId AND wr.word_id = w.id
              )
              ${scope}
            ORDER BY w.id ASC
            LIMIT @limit
          `,
          )
          .all({ userId, level: query.level, book: bookId, limit: remaining }) as WordRow[])

  const used = dueRows.length + newRows.length
  // 生词本模式补位：到期词没凑满时，把「还没到期」的生词也放进来，
  // 否则用户点开「生词本」复习看到的是空页。
  const futureRows =
    notebookOnly && used < limit
      ? (db
          .prepare(
            `
            SELECT w.*, wr.box, wr.due_at,
                   n.context_en AS notebook_context, n.word_form AS notebook_form,
                   1 AS in_notebook
            FROM notebook n
            JOIN words w ON w.id = n.word_id
            JOIN word_reviews wr ON wr.user_id = n.user_id AND wr.word_id = n.word_id
            WHERE n.user_id = @userId AND wr.due_at > @now
              AND w.level = @level
            ORDER BY wr.due_at ASC
            LIMIT @limit
          `,
          )
          .all({ userId, now, level: query.level, limit: limit - used }) as WordRow[])
      : []

  return {
    items: [
      ...dueRows.map((row) => sessionItem(row, false, notebookOnly, bookId ?? undefined)),
      ...newRows.map((row) => sessionItem(row, true, notebookOnly, bookId ?? undefined)),
      ...futureRows.map((row) => sessionItem(row, false, notebookOnly, bookId ?? undefined)),
    ],
    book: bookId,
    dueCount: dueRows.length,
    newCount: newRows.length,
    quota: {
      cap: quota.cap,
      reviewed: quota.reviewed,
      remaining: Math.max(0, quota.remaining - dueRows.length),
      dueTotal,
      deferred: Math.max(0, dueTotal - dueRows.length),
    },
  }
}

export interface WordListPage {
  book: string | null
  total: number
  offset: number
  limit: number
  items: WordSessionItem[]
}

export function listWords(userId: string, query: ListQuery): WordListPage {
  const requestedBook =
    query.deck === 'notebook' ? (query.book ?? null) : (query.book ?? getActiveBook(userId))
  const book = resolveBook(userId, requestedBook)
  const bookId = book?.id ?? null
  const memberJoin = bookJoin(book)
  const deckFilter = query.deck === 'notebook' ? 'AND n.word_id IS NOT NULL' : bookId ? '' : 'AND w.is_core = 1'
  const searchFilter = query.q
    ? `AND (w.headword LIKE @like ESCAPE '\\' OR w.meaning_cn LIKE @like ESCAPE '\\')`
    : ''
  const like = `%${query.q.replace(/[%_]/g, (match) => `\\${match}`)}%`
  const order = bookId
    ? 'ORDER BY book_members.position ASC, w.headword COLLATE NOCASE ASC'
    : 'ORDER BY w.headword COLLATE NOCASE ASC'
  // 具名参数：COUNT 查询用不到 limit/offset，多传也不会报错；
  // 位置参数那套「靠多传两个 user.id 对齐」的写法加一个 JOIN 就会静默错位。
  const params = { userId, level: query.level, book: bookId, like, limit: query.limit, offset: query.offset }
  const rows = db
    .prepare(
      `
      SELECT w.*, wr.box, wr.due_at,
             CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
      FROM words w
      ${memberJoin}
      LEFT JOIN word_reviews wr ON wr.user_id = @userId AND wr.word_id = w.id
      LEFT JOIN notebook n ON n.user_id = @userId AND n.word_id = w.id
      WHERE w.level = @level
        ${deckFilter}
        ${searchFilter}
      ${order}
      LIMIT @limit OFFSET @offset
    `,
    )
    .all(params) as WordRow[]
  const total = (
    db
      .prepare(
        `
        SELECT COUNT(*) AS n
        FROM words w
        ${memberJoin}
        LEFT JOIN notebook n ON n.user_id = @userId AND n.word_id = w.id
        WHERE w.level = @level
          ${deckFilter}
          ${searchFilter}
      `,
      )
      .get(params) as { n: number }
  ).n
  return {
    book: bookId,
    total,
    offset: query.offset,
    limit: query.limit,
    items: rows.map((row) => sessionItem(row, !row.due_at && !row.box, false, bookId ?? undefined)),
  }
}

export interface GlossItem {
  word: string
  phonetic: string
  pos: string
  meaningCn: string
  found: boolean
}

/**
 * 一次问一批词的中文（选项里的词逐个查太费请求）。
 * 只读，不建词条：它服务于「读题时顺手看眼选项」，不是查词动作本身。
 */
export function glossWords(words: string[]): GlossItem[] {
  const dict = db.prepare(
    'SELECT word, phonetic, pos, meaning_cn FROM dictionary WHERE word = ? COLLATE NOCASE LIMIT 1',
  )
  const core = db.prepare(
    'SELECT headword, phonetic, pos, meaning_cn FROM words WHERE headword = ? COLLATE NOCASE LIMIT 1',
  )
  return words.map((word) => {
    const dictRow = dict.get(word) as
      | { word: string; phonetic: string | null; pos: string | null; meaning_cn: string | null }
      | undefined
    if (dictRow) {
      return {
        word: dictRow.word,
        phonetic: dictRow.phonetic || '',
        pos: dictRow.pos || '',
        meaningCn: dictRow.meaning_cn || '',
        found: Boolean(dictRow.meaning_cn),
      }
    }
    const coreRow = core.get(word) as
      | { headword: string; phonetic: string | null; pos: string | null; meaning_cn: string | null }
      | undefined
    return {
      word: coreRow?.headword ?? word,
      phonetic: coreRow?.phonetic || '',
      pos: coreRow?.pos || '',
      meaningCn: coreRow?.meaning_cn || '',
      found: Boolean(coreRow?.meaning_cn),
    }
  })
}
