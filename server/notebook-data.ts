import { db } from './db'
import type { NotebookRow } from './rows'
import type { Level, NotebookItem } from '../shared/types'

/**
 * 生词本的数据访问。
 *
 * 查询模板（`selectSql`）在这里定义而不是留在路由里：列表与「新增后回查」用的是
 * 同一个 JOIN 形状，两处各写一遍迟早会漂移（少一个 LEFT JOIN 就会让新加的词
 * 在「刚加入」的响应里缺出处）。
 */

const selectSql = `
  SELECT w.id, w.headword, w.phonetic, w.pos, w.meaning_cn,
         w.example_en, w.example_cn, w.example_form, w.level, w.book,
         n.context_en, n.source_question_id, n.created_at,
         q.no AS source_no,
         p.id AS source_paper_id, p.title AS source_paper_title,
         wr.box, wr.due_at
  FROM notebook n
  JOIN words w ON w.id = n.word_id
  LEFT JOIN word_reviews wr ON wr.user_id = n.user_id AND wr.word_id = n.word_id
  LEFT JOIN questions q ON q.id = n.source_question_id
  LEFT JOIN sections s ON s.id = q.section_id
  LEFT JOIN papers p ON p.id = s.paper_id
`

export function mapNotebookItem(row: NotebookRow): NotebookItem {
  return {
    id: row.id,
    headword: row.headword,
    phonetic: row.phonetic,
    pos: row.pos,
    meaningCn: row.meaning_cn,
    exampleEn: row.example_en,
    exampleCn: row.example_cn,
    exampleForm: row.example_form || row.headword,
    // 有原句时不再显示词典例句，出处也就无从谈起 —— 空字符串让前端不渲染「真题原句」。
    exampleSource: row.context_en ? '' : row.example_source || '',
    level: row.level,
    book: row.book || '2026-06',
    contextEn: row.context_en,
    sourceQuestionId: row.source_question_id,
    sourceQuestionNo: row.source_no,
    sourcePaperId: row.source_paper_id,
    sourcePaperTitle: row.source_paper_title,
    box: row.box ?? 0,
    dueAt: row.due_at,
    createdAt: row.created_at,
  }
}

export function listNotebook(userId: string, params: { q: string; level: Level | null }): NotebookItem[] {
  const filters: string[] = []
  const bindings: Array<string | number> = [userId]
  // 生词本跨级别：默认「全部」，只有明确传 cet4/cet6 才过滤。
  // 以前默认 cet6，四级词存进去了却永远不显示。
  if (params.level) {
    filters.push('AND w.level = ?')
    bindings.push(params.level)
  }
  if (params.q) {
    filters.push('AND (w.headword LIKE ? OR w.meaning_cn LIKE ? OR n.context_en LIKE ?)')
    bindings.push(`%${params.q}%`, `%${params.q}%`, `%${params.q}%`)
  }
  const rows = db
    .prepare(`${selectSql} WHERE n.user_id = ? ${filters.join(' ')} ORDER BY n.created_at DESC LIMIT 300`)
    .all(...bindings) as NotebookRow[]
  return rows.map(mapNotebookItem)
}

/**
 * 把词写进生词本，并保证它「现在就要复习」。
 *
 * 三件事必须一起做：入本、建/保 review 行、把已排到未来的 due_at 拉回现在。
 * 少最后一步的话，用户在词表里点「加入生词本」后当天在复习队列里看不到它。
 */
export function addToNotebook(
  userId: string,
  wordId: number,
  input: { contextEn: string; form: string; questionId: number | null },
): NotebookItem {
  const now = new Date().toISOString()
  db.transaction(() => {
    db.prepare(
      `
      INSERT INTO notebook (user_id, word_id, context_en, word_form, source_question_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, word_id) DO UPDATE SET
        context_en = excluded.context_en,
        word_form = excluded.word_form,
        source_question_id = excluded.source_question_id,
        created_at = excluded.created_at
    `,
    ).run(userId, wordId, input.contextEn, input.form, input.questionId, now)

    db.prepare(
      `
      INSERT OR IGNORE INTO word_reviews
        (user_id, word_id, box, due_at, last_result, correct_count, wrong_count, updated_at)
      VALUES (?, ?, 0, ?, NULL, 0, 0, ?)
    `,
    ).run(userId, wordId, now, now)

    db.prepare(
      'UPDATE word_reviews SET due_at = ?, updated_at = ? WHERE user_id = ? AND word_id = ? AND due_at > ?',
    ).run(now, now, userId, wordId, now)
  })()

  const row = db.prepare(`${selectSql} WHERE n.user_id = ? AND n.word_id = ?`).get(userId, wordId) as NotebookRow
  return mapNotebookItem(row)
}

export function removeFromNotebook(userId: string, wordId: number): boolean {
  return db.prepare('DELETE FROM notebook WHERE user_id = ? AND word_id = ?').run(userId, wordId).changes > 0
}

export function questionExists(questionId: number): boolean {
  return Boolean(db.prepare('SELECT 1 FROM questions WHERE id = ?').get(questionId))
}
