import { Router } from 'express'
import { z } from 'zod'
import { db, getActiveBook } from '../db'
import { bookExistsFilter, bookJoin, resolveBook } from '../book-scope'
import { currentUser, requireUser } from '../auth'
import { badRequest, HttpError } from '../http'
import { browseDictionary, dictionaryDetail, lookupWord, reverseLookup } from '../dictionary'
import { reviewWord } from '../srs'
import { reviewQuota } from '../word-quota'
import type { Level, WordEntry, WordSessionItem } from '../../shared/types'

interface WordRow {
  id: number
  headword: string
  phonetic: string
  pos: string
  meaning_cn: string
  example_en: string
  example_cn: string
  example_form: string
  example_source?: string
  level: Level
  is_core: number
  book: string
  box?: number | null
  due_at?: string | null
  in_notebook?: number
  notebook_context?: string | null
  notebook_form?: string | null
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

function sessionItem(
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

const sessionQuerySchema = z.object({
  level: z.enum(['cet4', 'cet6']).default('cet6'),
  deck: z.enum(['core', 'notebook', 'all']).default('core'),
  book: z.string().trim().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

const reviewSchema = z.object({
  result: z.enum(['known', 'fuzzy', 'unknown']),
  mode: z.enum(['spell', 'recall']).default('spell'),
  errors: z.number().int().min(0).max(99).default(0),
  durationMs: z
    .number()
    .int()
    .min(0)
    .max(10 * 60 * 1000)
    .default(0),
})

export const wordsRouter = Router()
wordsRouter.use(requireUser)

wordsRouter.get('/session', (req, res) => {
  const user = currentUser(res)
  const query = sessionQuerySchema.parse(req.query)
  const now = new Date().toISOString()
  const settingsRow = db.prepare('SELECT daily_goal FROM users WHERE id = ?').get(user.id) as
    { daily_goal: number } | undefined
  const configuredLimit = settingsRow?.daily_goal ?? 20
  // 0 means unlimited; use a high internal cap so a session can drain the whole deck.
  const limit = query.limit ?? (configuredLimit > 0 ? configuredLimit : 100000)
  const requestedBook = query.book ?? getActiveBook(user.id)
  const book = resolveBook(user.id, requestedBook)
  const bookId = book?.id ?? null
  const bookFilter = bookExistsFilter(book)
  // 生词本是另一条入库路径：加进生词本的词可能不属于当前词书，
  // 只按 membership 筛会让「昨天加进来的 5 个词」今天在复习队列里完全看不到。
  // 到期查询与新词查询都用这一版：membership 命中，或者它在生词本里。
  const bookOrNotebook = bookId
    ? `AND (${bookFilter.replace(/^AND /, '')} OR n.word_id IS NOT NULL)`
    : ''
  const notebookOnly = query.deck === 'notebook'
  const coreOnly = query.deck === 'core'
  const scope = notebookOnly
    ? 'AND n.word_id IS NOT NULL'
    : coreOnly
      ? bookId
        ? ''
        : 'AND w.is_core = 1'
      : bookId
        ? ''
        : 'AND (w.is_core = 1 OR n.word_id IS NOT NULL)'
  const quota = reviewQuota(user.id)
  // 指定了词书时，归属由 membership 决定；`words.level` 只是「最低所属级别」的归一结果，
  // 再拿它筛一遍会把「六级书里、四级大纲也收」的词从复习队列里漏掉（实测 2026-06 的 71 个词
  // 有 32 个被归一成 cet4，六级用户就再也见不到它们）。
  const levelFilter = bookId ? '' : 'AND w.level = @level'
  // 到期复习一天最多 DUE_DAILY_CAP 个：攒了几百个到期词时，剩下那批顺延到明天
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
    db
      .prepare(`SELECT COUNT(*) AS n ${dueWhere}`)
      .get({ userId: user.id, now, level: query.level, book: bookId }) as { n: number }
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
          .all({ userId: user.id, now, level: query.level, book: bookId, limit: dueLimit }) as WordRow[])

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
          .all({ userId: user.id, level: query.level, book: bookId, limit: remaining }) as WordRow[])

  const used = dueRows.length + newRows.length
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
          .all({ userId: user.id, now, level: query.level, limit: limit - used }) as WordRow[])
      : []

  res.json({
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
  })
})

wordsRouter.get('/dict/lookup', (req, res) => {
  const user = currentUser(res)
  const q = String(req.query.q || '').trim()
  if (!q) badRequest('缺少要查询的单词')
  const entry = lookupWord(user.id, q)
  // 查不到不是错误：词典没收的词很常见（缩写、专名、变形），
  // 回 200 + entry: null 让前端在卡片里显示「词典暂未收录这个词」，不制造一条红色 404。
  res.json({ entry })
})

// 中 -> 英反查：写作/翻译时先有中文再找词。只读释义匹配，不建词条。
wordsRouter.get('/dict/reverse', (req, res) => {
  const q = String(req.query.q || '').trim()
  if (!q) {
    res.json({ items: [] })
    return
  }
  res.json({ items: reverseLookup(q, 12) })
})
// 词典页：可以查所有词（含只在词书里、不在 ECDICT 的词），按首字母与级别过滤。
wordsRouter.get('/dict/entries', (req, res) => {
  const raw = String(req.query.level || 'all')
  const level = raw === 'cet4' || raw === 'cet6' || raw === 'general' ? raw : 'all'
  const page = browseDictionary({
    q: String(req.query.q || ''),
    level,
    letter: String(req.query.letter || ''),
    offset: Number(req.query.offset || 0),
    limit: Number(req.query.limit || 40),
  })
  res.json(page)
})

wordsRouter.get('/dict/entries/:headword', (req, res) => {
  const entry = dictionaryDetail(req.params.headword)
  if (!entry) {
    res.status(404).json({ error: '词典里没有这个词' })
    return
  }
  res.json({ entry })
})
// 选项「逐词对照」：一次问一批词的中文，避免选项里每个词都单独发一次查词请求。
// 只查词典表，不建词条、不写库——它只是给阅读时的辅助，不是查词动作本身。
wordsRouter.get('/gloss', (req, res) => {
  const raw = String(req.query.words || '')
  const words = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, 16)
  if (!words.length) {
    res.json({ items: [] })
    return
  }
  const dict = db.prepare(
    'SELECT word, phonetic, pos, meaning_cn FROM dictionary WHERE word = ? COLLATE NOCASE LIMIT 1',
  )
  const core = db.prepare(
    'SELECT headword, phonetic, pos, meaning_cn FROM words WHERE headword = ? COLLATE NOCASE LIMIT 1',
  )
  const items = words.map((word) => {
    const dictRow = dict.get(word) as
      { word: string; phonetic: string | null; pos: string | null; meaning_cn: string | null } | undefined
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
      { headword: string; phonetic: string | null; pos: string | null; meaning_cn: string | null } | undefined
    return {
      word: coreRow?.headword ?? word,
      phonetic: coreRow?.phonetic || '',
      pos: coreRow?.pos || '',
      meaningCn: coreRow?.meaning_cn || '',
      found: Boolean(coreRow?.meaning_cn),
    }
  })
  res.json({ items })
})

const listQuerySchema = z.object({
  level: z.enum(['cet4', 'cet6']).default('cet6'),
  deck: z.enum(['core', 'notebook', 'all']).default('core'),
  book: z.string().trim().max(60).optional(),
  q: z.string().trim().max(80).default(''),
  offset: z.coerce.number().int().min(0).max(50000).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(200),
})

wordsRouter.get('/', (req, res) => {
  const user = currentUser(res)
  const query = listQuerySchema.parse(req.query)
  const requestedBook =
    query.deck === 'notebook' ? (query.book ?? null) : (query.book ?? getActiveBook(user.id))
  const book = resolveBook(user.id, requestedBook)
  const bookId = book?.id ?? null
  const memberJoin = bookJoin(book)
  const deckFilter =
    query.deck === 'notebook' ? 'AND n.word_id IS NOT NULL' : bookId ? '' : 'AND w.is_core = 1'
  const searchFilter = query.q
    ? `AND (w.headword LIKE @like ESCAPE '\\' OR w.meaning_cn LIKE @like ESCAPE '\\')`
    : ''
  const like = `%${query.q.replace(/[%_]/g, (m) => `\\${m}`)}%`
  const order = bookId
    ? 'ORDER BY book_members.position ASC, w.headword COLLATE NOCASE ASC'
    : 'ORDER BY w.headword COLLATE NOCASE ASC'
  // 具名参数：COUNT 查询用不到 limit/offset，多传也不会报错；
  // 位置参数那套「靠多传两个 user.id 对齐」的写法加一个 JOIN 就会静默错位。
  const params = {
    userId: user.id,
    level: query.level,
    book: bookId,
    like,
    limit: query.limit,
    offset: query.offset,
  }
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
  res.json({
    book: bookId,
    total,
    offset: query.offset,
    limit: query.limit,
    items: rows.map((row) => sessionItem(row, !row.due_at && !row.box, false, bookId ?? undefined)),
  })
})

wordsRouter.post('/:id/review', (req, res) => {
  const user = currentUser(res)
  const wordId = Number(req.params.id)
  if (!Number.isInteger(wordId)) throw new HttpError(400, 'BAD_REQUEST', '单词 ID 不正确')
  const input = reviewSchema.parse(req.body)
  const result = reviewWord(user.id, wordId, input.result, input.mode, input.errors, input.durationMs)
  res.json(result)
})
