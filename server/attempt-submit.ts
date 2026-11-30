import { db } from './db'
import { getAnswers, getQuestions, type SectionRow } from './paper-data'
import { isSelectionCorrect } from './scoring'

/**
 * 提交一节的判定逻辑。
 *
 * 客观题：把该节每道题都落一次 `is_correct`（没作答的题也要落，`selected = null`
 * 视为未答、判错），再写入 `attempt_sections` 的分数；整个过程一个事务，
 * 中途失败不会留下「这节算了一半分」的状态。
 *
 * 主观题：只补一条空的 `responses` 记录（有草稿就保留），分数由用户自评 +
 * 规则体检给出，不在这里算。
 */
export interface SubmitResult {
  correctCount: number
  totalCount: number
}

export function submitSectionData(
  attemptId: string,
  section: SectionRow,
  submittedAt: string,
): SubmitResult {
  if (section.type === 'writing' || section.type === 'translation') {
    db.transaction(() => {
      db.prepare(
        `
        INSERT OR IGNORE INTO responses (attempt_id, section_id, content, word_count, updated_at)
        VALUES (?, ?, '', 0, ?)
      `,
      ).run(attemptId, section.id, submittedAt)
      db.prepare(
        `
        INSERT INTO attempt_sections (attempt_id, section_id, submitted_at, correct_count, total_count)
        VALUES (?, ?, ?, 0, 0)
      `,
      ).run(attemptId, section.id, submittedAt)
    })()
    return { correctCount: 0, totalCount: 0 }
  }

  const questions = getQuestions(section.id)
  const answers = getAnswers(attemptId)
  let correctCount = 0
  const upsert = db.prepare(
    `
    INSERT INTO answers (attempt_id, question_id, selected, uncertain, is_correct, time_ms, checked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (attempt_id, question_id) DO UPDATE SET
      is_correct = excluded.is_correct,
      checked_at = excluded.checked_at
  `,
  )

  db.transaction(() => {
    for (const question of questions) {
      const answer = answers.get(question.id)
      const selected = answer?.selected ?? null
      const uncertain = answer?.uncertain ?? null
      const isCorrect = isSelectionCorrect(selected, question.answer)
      if (isCorrect) correctCount += 1
      upsert.run(
        attemptId,
        question.id,
        selected,
        uncertain,
        isCorrect ? 1 : 0,
        answer?.time_ms ?? 0,
        submittedAt,
      )
    }
    db.prepare(
      `
      INSERT INTO attempt_sections (attempt_id, section_id, submitted_at, correct_count, total_count)
      VALUES (?, ?, ?, ?, ?)
    `,
    ).run(attemptId, section.id, submittedAt, correctCount, questions.length)
  })()

  return { correctCount, totalCount: questions.length }
}
