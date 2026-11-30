import crypto from 'node:crypto'

import { db } from './db'
import type { MistakeCollection, MistakeCollectionFilter } from '../shared/types'

/**
 * 自定义错题册的数据访问。
 *
 * 册子存的是**筛选条件**而不是题目 id —— 错题池天天在变，存 id 的册子会越来越旧；
 * 存条件的册子永远等于「按这个条件筛出来的错题」。
 */

interface CollectionRow {
  id: string
  title: string
  filter_json: string
  pinned: number
  updated_at: string
}

const SELECT_COLUMNS = 'id, title, filter_json, pinned, updated_at'

export function countMistakes(userId: string, filter: MistakeCollectionFilter): number {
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
        AND (@status IS NULL
             OR (@status = 'todo' AND m.mastered_at IS NULL)
             OR (@status = 'mastered' AND m.mastered_at IS NOT NULL)
             OR (@status = 'favorited' AND m.favorited_at IS NOT NULL))
    `,
    )
    .get({
      userId,
      type: filter.type ?? null,
      paper: filter.paper ?? null,
      status: filter.status && filter.status !== 'all' ? filter.status : null,
    }) as { n: number }
  return row.n
}

function toCollection(row: CollectionRow, userId: string): MistakeCollection {
  let filter: MistakeCollectionFilter = {}
  try {
    filter = JSON.parse(row.filter_json || '{}') as MistakeCollectionFilter
  } catch {
    // 手改过库或旧格式：解析失败就当「空条件」，不让一个坏册子把整页 500 掉。
    filter = {}
  }
  return {
    id: row.id,
    title: row.title,
    filter,
    pinned: Boolean(row.pinned),
    count: countMistakes(userId, filter),
    updatedAt: row.updated_at,
  }
}

function readOne(id: string): CollectionRow {
  return db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM mistake_collections WHERE id = ?`)
    .get(id) as CollectionRow
}

export function listCollections(userId: string): MistakeCollection[] {
  const rows = db
    .prepare(
      `SELECT ${SELECT_COLUMNS} FROM mistake_collections
       WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC`,
    )
    .all(userId) as CollectionRow[]
  return rows.map((row) => toCollection(row, userId))
}

export function createCollection(
  userId: string,
  input: { title: string; filter: MistakeCollectionFilter },
): MistakeCollection {
  const id = `col_${crypto.randomBytes(4).toString('hex')}`
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO mistake_collections (id, user_id, title, filter_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, input.title, JSON.stringify(input.filter), now, now)
  return toCollection(readOne(id), userId)
}

/** 置顶 / 取消置顶。返回 false 表示这本册子不属于此人。 */
export function setCollectionPinned(userId: string, id: string, pinned: boolean): MistakeCollection | null {
  const result = db
    .prepare('UPDATE mistake_collections SET pinned = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(pinned ? 1 : 0, new Date().toISOString(), id, userId)
  if (!result.changes) return null
  return toCollection(readOne(id), userId)
}

export function updateCollection(
  userId: string,
  id: string,
  input: { title: string; filter: MistakeCollectionFilter },
): MistakeCollection | null {
  const current = db
    .prepare('SELECT id FROM mistake_collections WHERE id = ? AND user_id = ?')
    .get(id, userId) as { id: string } | undefined
  if (!current) return null
  // 改名不动 pinned：改个标题不该把钉子拔了。
  db.prepare('UPDATE mistake_collections SET title = ?, filter_json = ?, updated_at = ? WHERE id = ?').run(
    input.title,
    JSON.stringify(input.filter),
    new Date().toISOString(),
    current.id,
  )
  return toCollection(readOne(current.id), userId)
}

export function deleteCollection(userId: string, id: string): boolean {
  return db.prepare('DELETE FROM mistake_collections WHERE id = ? AND user_id = ?').run(id, userId).changes > 0
}
