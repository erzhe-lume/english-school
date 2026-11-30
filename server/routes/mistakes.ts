import crypto from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'
import { badRequest, notFound } from '../http'
import { signMediaFile } from '../media-sign'
import { openText, sealText } from '../secret-box'
import type {
  DrillItem,
  DrillVerdict,
  MistakeCollection,
  MistakeItem,
  MistakeUnit,
  MistakeUnitQuestion,
  SectionType,
} from '../../shared/types'

interface MistakeRow {
  attempt_id: string
  paper_id: string
  paper_title: string
  section_id: string
  section_title: string
  section_type: string
  question_id: number
  no: number
  stem: string
  selected: string | null
  correct_answer: string
  uncertain: string | null
  checked_at: string
  retry_count: number | null
  mastered_at: string | null
  note: string | null
  favorited_at: string | null
}

export const mistakesRouter = Router()
mistakesRouter.use(requireUser)

const listQuery = z.object({
  type: z.string().trim().max(20).optional(),
  // 试卷筛选也收到服务端：前端过滤只看得到前 200 条，册子要按整池算。
  paper: z.string().trim().max(80).optional(),
  // 册子里的二次搜索：只搜题干，够用且不会误伤解析里的词。
  q: z.string().trim().max(40).optional(),
  // favorited 是「收藏」筛选：与 todo/mastered 并列，不叠加。
  status: z.enum(['todo', 'mastered', 'favorited', 'all']).default('all'),
})

mistakesRouter.get('/', (req, res) => {
  const user = currentUser(res)
  const query = listQuery.parse(req.query)
  const rows = db
    .prepare(
      `
    SELECT a.attempt_id, at.paper_id, p.title AS paper_title,
           q.section_id, s.title AS section_title, s.type AS section_type,
           q.id AS question_id, q.no, q.stem, q.answer AS correct_answer,
           a.selected, a.uncertain, a.checked_at,
           m.retry_count, m.mastered_at, m.note, m.favorited_at
    FROM answers a
    JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
    JOIN questions q ON q.id = a.question_id
    JOIN sections s ON s.id = q.section_id
    JOIN papers p ON p.id = at.paper_id
    LEFT JOIN mistake_marks m ON m.question_id = q.id AND m.user_id = at.user_id
    WHERE a.checked_at IS NOT NULL
      AND a.is_correct = 0
      AND a.selected IS NOT NULL
      AND (? IS NULL OR q.stem LIKE '%' || ? || '%')
    ORDER BY a.checked_at DESC
    LIMIT 600
  `,
    )
    .all(user.id, query.q ?? null, query.q ?? null) as MistakeRow[]

  const seen = new Set<number>()
  const items: MistakeItem[] = []
  for (const row of rows) {
    if (seen.has(row.question_id)) continue
    seen.add(row.question_id)
    const mastered = Boolean(row.mastered_at)
    if (query.type && row.section_type !== query.type) continue
    if (query.paper && row.paper_id !== query.paper) continue
    if (query.status === 'todo' && mastered) continue
    if (query.status === 'mastered' && !mastered) continue
    if (query.status === 'favorited' && !row.favorited_at) continue
    items.push({
      attemptId: row.attempt_id,
      paperId: row.paper_id,
      paperTitle: row.paper_title,
      sectionId: row.section_id,
      sectionTitle: row.section_title,
      sectionType: row.section_type as MistakeItem['sectionType'],
      questionId: row.question_id,
      no: row.no,
      stem: row.stem,
      selected: row.selected,
      correctAnswer: row.correct_answer,
      uncertain: row.uncertain,
      checkedAt: row.checked_at,
      mastered,
      retryCount: row.retry_count ?? 0,
      note: openText(row.note ?? ''),
      favorited: Boolean(row.favorited_at),
    })
    if (items.length >= 200) break
  }

  // 总数单独查：上面那 400 行是「最近错题」的取样，直接拿 seen.size 当总数，
  // 错题超过 400 条之后就会停在 400 上不再增长。
  const total = (
    db
      .prepare(`
        SELECT COUNT(DISTINCT a.question_id) AS n
        FROM answers a
        JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
        WHERE a.checked_at IS NOT NULL
          AND a.is_correct = 0
          AND a.selected IS NOT NULL
      `)
      .get(user.id) as { n: number }
  ).n

  res.json({ items, total })
})


interface UnitRow {
  paper_id: string
  paper_title: string
  section_id: string
  section_title: string
  section_type: SectionType
  passage: string | null
  passage_title: string | null
  paragraphs_json: string | null
  audio_file: string | null
  question_id: number
  no: number
  stem: string
  selected: string | null
  correct_answer: string
  checked_at: string
  retry_count: number | null
  mastered_at: string | null
  note: string | null
  favorited_at: string | null
}

/**
 * 错题册：按「可复习单元」（= 小节）聚合，而不是一条条孤立的错题。
 * 听力一节 = 一份音频 + 题号目录；阅读一节 = 一篇原文 + 题号目录 ——
 * 这样错题列表才像复习册，点进去能「整篇重做」，而不是零散刷十道。
 */
mistakesRouter.get('/units', (req, res) => {
  const user = currentUser(res)
  const query = listQuery.parse(req.query)
  const rows = db
    .prepare(
      `
      SELECT at.paper_id, p.title AS paper_title,
             q.section_id, s.title AS section_title, s.type AS section_type,
             s.passage, s.passage_title, s.paragraphs_json, s.audio_file,
             q.id AS question_id, q.no, q.stem, q.answer AS correct_answer,
             a.selected, a.checked_at, m.retry_count, m.mastered_at,
             m.note, m.favorited_at
      FROM answers a
      JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
      JOIN questions q ON q.id = a.question_id
      JOIN sections s ON s.id = q.section_id
      JOIN papers p ON p.id = at.paper_id
      LEFT JOIN mistake_marks m ON m.question_id = q.id AND m.user_id = at.user_id
      WHERE a.checked_at IS NOT NULL
        AND a.is_correct = 0
        AND a.selected IS NOT NULL
        AND (? IS NULL OR q.stem LIKE '%' || ? || '%')
      ORDER BY a.checked_at DESC
      LIMIT 1200
    `,
    )
    .all(user.id, query.q ?? null, query.q ?? null) as UnitRow[]

  const units = new Map<string, MistakeUnit>()
  const seen = new Set<number>()
  for (const row of rows) {
    if (seen.has(row.question_id)) continue
    seen.add(row.question_id)
    const mastered = Boolean(row.mastered_at)
    if (query.type && query.type !== 'all' && row.section_type !== query.type) continue
    if (query.paper && row.paper_id !== query.paper) continue
    if (query.status === 'todo' && mastered) continue
    if (query.status === 'mastered' && !mastered) continue
    if (query.status === 'favorited' && !row.favorited_at) continue

    let unit = units.get(row.section_id)
    if (!unit) {
      let paragraphs: MistakeUnit['paragraphs'] = []
      try {
        paragraphs = JSON.parse(row.paragraphs_json || '[]') as MistakeUnit['paragraphs']
      } catch {
        paragraphs = []
      }
      unit = {
        sectionId: row.section_id,
        sectionType: row.section_type,
        sectionTitle: row.section_title,
        paperId: row.paper_id,
        paperTitle: row.paper_title,
        passageTitle: row.passage_title || '',
        passage: row.passage || '',
        paragraphs,
        audioUrl: row.audio_file ? signMediaFile(row.audio_file, user.id).path : '',
        total: 0,
        todo: 0,
        mastered: 0,
        masteredRate: 0,
        questions: [],
      }
      units.set(row.section_id, unit)
    }
    const question: MistakeUnitQuestion = {
      questionId: row.question_id,
      no: row.no,
      stem: row.stem,
      selected: row.selected,
      correctAnswer: row.correct_answer,
      mastered,
      retryCount: row.retry_count ?? 0,
      note: openText(row.note ?? ''),
      favorited: Boolean(row.favorited_at),
    }
    unit.questions.push(question)
    unit.total += 1
    if (mastered) unit.mastered += 1
    else unit.todo += 1
  }

  const list = [...units.values()]
    .map((unit) => ({
      ...unit,
      // 只此一种量纲：0–1 小数，渲染时再乘 100。别学「有时是 0–1、有时是 0–100」。
      masteredRate: unit.total ? unit.mastered / unit.total : 0,
      questions: unit.questions.sort((a, b) => a.no - b.no),
    }))
    .sort((a, b) => b.todo - a.todo || b.total - a.total)
  res.json({ units: list.slice(0, 60), total: list.length })
})

const drillSchema = z.object({
  type: z.string().trim().max(20).optional(),
  sectionId: z.string().trim().max(80).optional(),
  limit: z.number().int().min(1).max(30).default(10),
})

const verdictSchema = z.object({
  selected: z.string().trim().min(1).max(8),
})

interface DrillRow {
  question_id: number
  no: number
  stem: string
  options_json: string
  section_id: string
  section_type: SectionType
  section_title: string
  passage: string
  passage_title: string
  paper_title: string
  answer: string
  explanation_json: string
  retry_count: number | null
  mastered_at: string | null
}

function drillRows(
  userId: string,
  type: string | undefined,
  limit: number,
  sectionId?: string,
): DrillRow[] {
  // 选词填空的题面是「空 + 词库」，没有 A–D 选项，重做页无法按键作答，
  // 所以多取几倍再按「选项 ≥2」过滤，保证组出来的题都能直接点。
  const rows = db
    .prepare(
      `
      SELECT q.id AS question_id, q.no, q.stem, q.options_json,
             q.answer, q.explanation_json,
             s.id AS section_id, s.type AS section_type, s.title AS section_title,
             s.passage, s.passage_title, p.title AS paper_title,
             m.retry_count, m.mastered_at
      FROM answers a
      JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
      JOIN questions q ON q.id = a.question_id
      JOIN sections s ON s.id = q.section_id
      JOIN papers p ON p.id = at.paper_id
      LEFT JOIN mistake_marks m ON m.question_id = q.id AND m.user_id = at.user_id
      WHERE a.checked_at IS NOT NULL
        AND a.is_correct = 0
        AND a.selected IS NOT NULL
        AND m.mastered_at IS NULL
        ${type ? 'AND s.type = ?' : ''}
        AND (? IS NULL OR q.section_id = ?)
      GROUP BY q.id
      ORDER BY MAX(a.checked_at) DESC
      LIMIT ?
    `,
    )
    .all(...[userId, ...(type ? [type] : []), sectionId ?? null, sectionId ?? null, limit * 4]) as DrillRow[]
  return rows
    .filter((row) => {
      try {
        return (JSON.parse(row.options_json || '[]') as unknown[]).length >= 2
      } catch {
        return false
      }
    })
    .slice(0, limit)
}

/** 错题重做：只发题面，不带答案。 */
mistakesRouter.post('/drill', (req, res) => {
  const user = currentUser(res)
  const input = drillSchema.parse(req.body)
  const rows = drillRows(
    user.id,
    input.type === 'all' ? undefined : input.type,
    input.limit,
    input.sectionId,
  )
  const items: DrillItem[] = rows.map((row) => ({
    questionId: row.question_id,
    no: row.no,
    stem: row.stem,
    options: JSON.parse(row.options_json || '[]') as DrillItem['options'],
    sectionType: row.section_type,
    sectionTitle: row.section_title,
    paperTitle: row.paper_title,
    passage: row.passage || '',
    passageTitle: row.passage_title || '',
  }))
  res.json({ items })
})

/** 交一题的答案，返回对错、正确答案与解析，并记账（做对 = 订正完成）。 */
/**
 * 整篇错题一次标记为已掌握。
 *
 * 复习册里一张卡就是一篇：听力错 19 道、回头整套重听完，再一题一题点「掌握」
 * 只是形式主义；这里一次写完整篇，`retry_count` 不动（它记的是真正订正过几次）。
 */
mistakesRouter.post('/units/:sectionId/mastered', (req, res) => {
  const user = currentUser(res)
  const sectionId = String(req.params.sectionId || '').trim()
  if (!sectionId) badRequest('小节 id 不能为空')

  const rows = db
    .prepare(
      `
      SELECT DISTINCT q.id AS question_id
      FROM answers a
      JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
      JOIN questions q ON q.id = a.question_id
      LEFT JOIN mistake_marks m ON m.question_id = q.id AND m.user_id = at.user_id
      WHERE a.checked_at IS NOT NULL
        AND a.is_correct = 0
        AND a.selected IS NOT NULL
        AND q.section_id = ?
        AND m.mastered_at IS NULL
    `,
    )
    .all(user.id, sectionId) as Array<{ question_id: number }>

  const now = new Date().toISOString()
  const mark = db.prepare(
    `
    INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, mastered_at, updated_at)
    VALUES (?, ?, 0, 'skipped', ?, ?)
    ON CONFLICT (user_id, question_id) DO UPDATE SET
      mastered_at = excluded.mastered_at,
      updated_at = excluded.updated_at
  `,
  )
  const run = db.transaction((ids: number[]) => {
    for (const id of ids) mark.run(user.id, id, now, now)
  })
  run(rows.map((row) => row.question_id))

  res.json({ mastered: rows.length, sectionId })
})

mistakesRouter.post('/:questionId/check', (req, res) => {
  const user = currentUser(res)
  const questionId = Number(req.params.questionId)
  if (!Number.isInteger(questionId) || questionId <= 0) badRequest('题号不合法')
  const input = verdictSchema.parse(req.body)
  const row = db
    .prepare(
      `
      SELECT q.id AS question_id, q.answer, q.explanation_json,
             m.retry_count, m.mastered_at
      FROM questions q
      LEFT JOIN mistake_marks m ON m.question_id = q.id AND m.user_id = ?
      WHERE q.id = ?
    `,
    )
    .get(user.id, questionId) as
    | {
        question_id: number
        answer: string
        explanation_json: string
        retry_count: number | null
        mastered_at: string | null
      }
    | undefined
  if (!row) badRequest('这道题不在错题集里')

  const correct = input.selected.trim().toUpperCase() === row.answer.trim().toUpperCase()
  const now = new Date().toISOString()
  const retryCount = (row.retry_count ?? 0) + 1
  const masteredAt = correct ? now : null
  db.prepare(
    `
    INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, mastered_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, question_id) DO UPDATE SET
      retry_count = excluded.retry_count,
      last_result = excluded.last_result,
      mastered_at = excluded.mastered_at,
      updated_at = excluded.updated_at
  `,
  ).run(user.id, questionId, retryCount, correct ? 'correct' : 'wrong', masteredAt, now)

  let explanation: DrillVerdict['explanation'] = null
  try {
    const parsed = JSON.parse(row.explanation_json || '{}') as Record<string, string>
    explanation = {
      why: parsed.why,
      locate: parsed.locate,
      zh: parsed.zh,
      word: parsed.word,
      pos: parsed.pos,
      mean: parsed.mean,
    }
  } catch {
    explanation = null
  }

  const verdict: DrillVerdict = {
    correct,
    answer: row.answer,
    selected: input.selected,
    explanation,
    mastered: correct,
    retryCount,
  }
  res.json({ verdict })
})

const filterSchema = z.object({
  type: z.string().trim().max(20).optional(),
  status: z.enum(['all', 'todo', 'mastered', 'favorited']).default('all'),
  paper: z.string().trim().max(80).optional(),
})

const collectionSchema = z.object({
  title: z.string().trim().min(1, '册子得有个名字').max(40),
  filter: filterSchema,
})

interface CollectionRow {
  id: string
  title: string
  filter_json: string
  updated_at: string
  pinned: number
}

/** 按筛选条件数一遍错题池：册子的「命中 N 题」全靠它，不存题目 id。 */
function countMistakes(userId: string, filter: z.infer<typeof filterSchema>): number {
  const row = db
    .prepare(
      `
      SELECT COUNT(DISTINCT q.id) AS n
      FROM answers a
      JOIN attempts at ON at.id = a.attempt_id AND at.user_id = @userId
      JOIN questions q ON q.id = a.question_id
      JOIN sections s ON s.id = q.section_id
      LEFT JOIN mistake_marks m ON m.question_id = q.id AND m.user_id = at.user_id
      WHERE a.checked_at IS NOT NULL
        AND a.is_correct = 0
        AND a.selected IS NOT NULL
        AND (@type IS NULL OR s.type = @type)
        AND (@paper IS NULL OR at.paper_id = @paper)
        AND (
          @status = 'all'
          OR (@status = 'todo' AND m.mastered_at IS NULL)
          OR (@status = 'mastered' AND m.mastered_at IS NOT NULL)
          OR (@status = 'favorited' AND m.favorited_at IS NOT NULL)
        )
    `,
    )
    .get({
      userId,
      type: filter.type ?? null,
      paper: filter.paper ?? null,
      status: filter.status,
    }) as { n: number } | undefined
  return row?.n ?? 0
}

function toCollection(row: CollectionRow, userId: string): MistakeCollection {
  let filter: z.infer<typeof filterSchema> = { status: 'all' }
  try {
    filter = filterSchema.parse(JSON.parse(row.filter_json || '{}'))
  } catch {
    filter = { status: 'all' }
  }
  return {
    id: row.id,
    title: row.title,
    filter,
    count: countMistakes(userId, filter),
    pinned: Boolean(row.pinned),
    updatedAt: row.updated_at,
  }
}

/** 自定义错题册列表：每本都带上「现在命中多少题」。 */
mistakesRouter.get('/collections', (_req, res) => {
  const user = currentUser(res)
  const rows = db
    .prepare(
      'SELECT id, title, filter_json, updated_at, pinned FROM mistake_collections WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC',
    )
    .all(user.id) as CollectionRow[]
  res.json({ items: rows.map((row) => toCollection(row, user.id)) })
})

mistakesRouter.post('/collections', (req, res) => {
  const user = currentUser(res)
  const input = collectionSchema.parse(req.body)
  const now = new Date().toISOString()
  const id = `col_${crypto.randomUUID().slice(0, 8)}`
  const filterJson = JSON.stringify(input.filter)
  db.prepare(
    'INSERT INTO mistake_collections (id, user_id, title, filter_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, user.id, input.title, filterJson, now, now)
  res.status(201).json({
    item: toCollection(
      { id, title: input.title, filter_json: filterJson, updated_at: now, pinned: 0 },
      user.id,
    ),
  })
})

const pinSchema = z.object({ pinned: z.boolean() })

/** 置顶一本册子。置顶的排前面，其余按最近更新排。 */
mistakesRouter.patch('/collections/:id/pin', (req, res) => {
  const user = currentUser(res)
  const input = pinSchema.parse(req.body)
  const result = db
    .prepare(
      'UPDATE mistake_collections SET pinned = ?, updated_at = updated_at WHERE id = ? AND user_id = ?',
    )
    .run(input.pinned ? 1 : 0, req.params.id, user.id)
  if (result.changes === 0) notFound('没有这本册子')
  const row = db
    .prepare(
      'SELECT id, title, filter_json, updated_at, pinned FROM mistake_collections WHERE id = ? AND user_id = ?',
    )
    .get(req.params.id, user.id) as CollectionRow
  res.json({ item: toCollection(row, user.id) })
})

mistakesRouter.patch('/collections/:id', (req, res) => {
  const user = currentUser(res)
  const input = collectionSchema.parse(req.body)
  const existing = db
    .prepare('SELECT id FROM mistake_collections WHERE id = ? AND user_id = ?')
    .get(req.params.id, user.id) as { id: string } | undefined
  if (!existing) notFound('这本册子不在')
  const now = new Date().toISOString()
  const filterJson = JSON.stringify(input.filter)
  db.prepare(
    'UPDATE mistake_collections SET title = ?, filter_json = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  ).run(input.title, filterJson, now, req.params.id, user.id)
  res.json({
    item: toCollection(
      {
        id: String(req.params.id),
        title: input.title,
        filter_json: filterJson,
        updated_at: now,
        // 保留原来的置顶状态：改名不该把钉子拔了
        pinned: Number(
          (
            db
              .prepare('SELECT pinned FROM mistake_collections WHERE id = ? AND user_id = ?')
              .get(req.params.id, user.id) as { pinned: number } | undefined
          )?.pinned ?? 0,
        ),
      },
      user.id,
    ),
  })
})

mistakesRouter.delete('/collections/:id', (req, res) => {
  const user = currentUser(res)
  db.prepare('DELETE FROM mistake_collections WHERE id = ? AND user_id = ?').run(
    req.params.id,
    user.id,
  )
  res.json({ ok: true })
})

const noteSchema = z.object({ note: z.string().max(500) })
const favoriteSchema = z.object({ favorite: z.boolean() })

/** 错题上的一句话笔记（≤500 字，和对手同一个上限；清空就是删）。 */
mistakesRouter.patch('/:questionId/note', (req, res) => {
  const user = currentUser(res)
  const questionId = Number(req.params.questionId)
  if (!Number.isInteger(questionId) || questionId <= 0) badRequest('题号不合法')
  const input = noteSchema.parse(req.body)
  const note = input.note.trim()
  const now = new Date().toISOString()
  db.prepare(
    `
    INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, note, updated_at)
    VALUES (?, ?, 0, '', ?, ?)
    ON CONFLICT (user_id, question_id) DO UPDATE SET
      note = excluded.note,
      updated_at = excluded.updated_at
  `,
  ).run(user.id, questionId, sealText(note), now)
  res.json({ note })
})

/** 收藏 / 取消收藏。只有一个 favorited_at 字段，不做双字段双写。 */
mistakesRouter.post('/:questionId/favorite', (req, res) => {
  const user = currentUser(res)
  const questionId = Number(req.params.questionId)
  if (!Number.isInteger(questionId) || questionId <= 0) badRequest('题号不合法')
  const input = favoriteSchema.parse(req.body)
  const now = new Date().toISOString()
  db.prepare(
    `
    INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, favorited_at, updated_at)
    VALUES (?, ?, 0, '', ?, ?)
    ON CONFLICT (user_id, question_id) DO UPDATE SET
      favorited_at = excluded.favorited_at,
      updated_at = excluded.updated_at
  `,
  ).run(user.id, questionId, input.favorite ? now : null, now)
  res.json({ favorited: input.favorite })
})

/**
 * 错题本的整体数字：掌握率 + 本周（近 7 天）订正趋势。
 * 口径只有一个：masteredRate 是 0–1 小数。
 */
mistakesRouter.get('/stats', (_req, res) => {
  const user = currentUser(res)
  const marks = db
    .prepare(
      `
      SELECT question_id, mastered_at, retry_count, favorited_at FROM mistake_marks WHERE user_id = ?
    `,
    )
    .all(user.id) as Array<{
    question_id: number
    mastered_at: string | null
    retry_count: number
    favorited_at: string | null
  }>

  const total = (
    db
      .prepare(
        `
        SELECT COUNT(DISTINCT a.question_id) AS n
        FROM answers a
        JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
        WHERE a.checked_at IS NOT NULL AND a.is_correct = 0 AND a.selected IS NOT NULL
      `,
      )
      .get(user.id) as { n: number }
  ).n

  const masteredIds = new Set(marks.filter((row) => row.mastered_at).map((row) => row.question_id))
  const mastered = masteredIds.size
  const series: Array<{ date: string; label: string; count: number }> = []
  const dayMs = 86_400_000
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const fixedRows = db
    .prepare(
      `
      SELECT date(updated_at, 'localtime') AS d, COUNT(*) AS n
      FROM mistake_marks
      WHERE user_id = ? AND retry_count > 0 AND updated_at >= ?
      GROUP BY d
    `,
    )
    .all(user.id, new Date(today.getTime() - 6 * dayMs).toISOString()) as Array<{
    d: string
    n: number
  }>
  const fixedByDay = new Map(fixedRows.map((row) => [row.d, row.n]))

  for (let index = 6; index >= 0; index -= 1) {
    const day = new Date(today.getTime() - index * dayMs)
    const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(
      day.getDate(),
    ).padStart(2, '0')}`
    series.push({
      date: key,
      label: `${day.getMonth() + 1}/${day.getDate()}`,
      count: fixedByDay.get(key) ?? 0,
    })
  }

  res.json({
    stats: {
      total,
      mastered,
      todo: Math.max(0, total - mastered),
      masteredRate: total ? mastered / total : 0,
      weekFixed: series.reduce((sum, point) => sum + point.count, 0),
      weekSeries: series,
    },
  })
})

const masteredSchema = z.object({ mastered: z.boolean() })

/** 手动标记「已掌握 / 重新练」。 */
mistakesRouter.post('/:questionId/mastered', (req, res) => {
  const user = currentUser(res)
  const questionId = Number(req.params.questionId)
  if (!Number.isInteger(questionId) || questionId <= 0) badRequest('题号不合法')
  const input = masteredSchema.parse(req.body)
  const now = new Date().toISOString()
  db.prepare(
    `
    INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, mastered_at, updated_at)
    VALUES (?, ?, 0, 'manual', ?, ?)
    ON CONFLICT (user_id, question_id) DO UPDATE SET
      mastered_at = excluded.mastered_at,
      updated_at = excluded.updated_at
  `,
  ).run(user.id, questionId, input.mastered ? now : null, now)
  res.json({ mastered: input.mastered })
})
