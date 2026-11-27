import { Router } from 'express'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'

function asArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    : []
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function integer(value: unknown, fallback = 0): number {
  const number = Number(value)
  return Number.isFinite(number) ? Math.trunc(number) : fallback
}

export const accountImportRouter = Router()
accountImportRouter.use(requireUser)

accountImportRouter.post('/import', (req, res) => {
  const user = currentUser(res)
  const backup = req.body as Record<string, unknown>
  if (!backup || backup.app !== 'english-school' || Number(backup.version) !== 1) {
    res.status(400).json({ error: { code: 'BAD_BACKUP', message: '这不是英语学校的备份文件' } })
    return
  }
  const attempts = asArray(backup.attempts)
  const attemptSections = asArray(backup.attemptSections)
  const answers = asArray(backup.answers)
  const responses = asArray(backup.responses)
  const wordReviews = asArray(backup.wordReviews)
  const wordLogs = asArray(backup.wordLogs)
  const notebook = asArray(backup.notebook)
  const annotations = asArray(backup.annotations)
  const customWordbooks = asArray(backup.customWordbooks)
  const hiddenSystemBooks = Array.isArray(backup.hiddenSystemBooks)
    ? backup.hiddenSystemBooks.filter((item): item is string => typeof item === 'string')
    : []
  const now = new Date().toISOString()
  const imported = {
    attempts: 0,
    answers: 0,
    responses: 0,
    wordReviews: 0,
    wordLogs: 0,
    notebook: 0,
    annotations: 0,
    customWordbooks: 0,
    hiddenSystemBooks: 0,
  }
  const findWord = db.prepare('SELECT id FROM words WHERE headword = ? COLLATE NOCASE')
  const insertWord = db.prepare(`
    INSERT INTO words
      (headword, phonetic, pos, meaning_cn, example_en, example_cn, example_form, level, is_core, book)
    VALUES (?, ?, ?, ?, '', ?, ?, 'cet6', 0, ?)
  `)
  const wordId = (entry: Record<string, unknown>, meaningFallback = '', book = 'notebook') => {
    const headword = text(entry.headword).trim()
    if (!headword) return null
    const row = findWord.get(headword) as { id: number } | undefined
    if (row) return row.id
    const info = insertWord.run(
      headword,
      text(entry.phonetic),
      text(entry.pos),
      text(entry.meaningCn, meaningFallback || '—'),
      text(entry.exampleEn),
      text(entry.exampleForm, headword),
      book,
    )
    return Number(info.lastInsertRowid)
  }

  db.transaction(() => {
    db.prepare('DELETE FROM annotations WHERE user_id = ?').run(user.id)
    db.prepare('DELETE FROM attempts WHERE user_id = ?').run(user.id)
    db.prepare('DELETE FROM word_logs WHERE user_id = ?').run(user.id)
    db.prepare('DELETE FROM word_reviews WHERE user_id = ?').run(user.id)
    db.prepare('DELETE FROM notebook WHERE user_id = ?').run(user.id)
    db.prepare('DELETE FROM custom_wordbooks WHERE user_id = ?').run(user.id)
    db.prepare('DELETE FROM hidden_system_wordbooks WHERE user_id = ?').run(user.id)

    const backupSettings = backup.settings as Record<string, unknown> | undefined
    const dailyGoal = integer(backupSettings?.dailyGoal, -1)
    if (dailyGoal === 0 || (dailyGoal >= 5 && dailyGoal <= 100)) {
      db.prepare('UPDATE users SET daily_goal = ? WHERE id = ?').run(dailyGoal, user.id)
    }

    for (const review of wordReviews) {
      const id = wordId(review)
      if (!id) continue
      db.prepare(`
        INSERT OR REPLACE INTO word_reviews
          (user_id, word_id, box, due_at, last_result, correct_count, wrong_count, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        user.id,
        id,
        Math.min(5, Math.max(0, integer(review.box))),
        text(review.dueAt, now),
        text(review.lastResult) || null,
        Math.max(0, integer(review.correctCount)),
        Math.max(0, integer(review.wrongCount)),
        text(review.updatedAt, now),
      )
      imported.wordReviews += 1
    }

    for (const log of wordLogs) {
      const id = wordId(log)
      if (!id) continue
      db.prepare(`
        INSERT INTO word_logs (user_id, word_id, mode, result, errors, duration_ms, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        user.id,
        id,
        text(log.mode, 'spell'),
        text(log.result, 'known'),
        Math.max(0, integer(log.errors)),
        Math.max(0, integer(log.durationMs)),
        text(log.createdAt, now),
      )
      imported.wordLogs += 1
    }

    for (const item of notebook) {
      const id = wordId(item)
      if (!id) continue
      const requestedQuestion = integer(item.sourceQuestionId, 0)
      const sourceQuestionId =
        requestedQuestion && db.prepare('SELECT 1 FROM questions WHERE id = ?').get(requestedQuestion)
          ? requestedQuestion
          : null
      db.prepare(`
        INSERT OR REPLACE INTO notebook
          (user_id, word_id, context_en, word_form, source_question_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        user.id,
        id,
        text(item.contextEn),
        text(item.wordForm || item.exampleForm || item.headword),
        sourceQuestionId,
        text(item.createdAt, now),
      )
      imported.notebook += 1
    }

    for (const book of customWordbooks) {
      const title = text(book.title).trim()
      if (!title) continue
      const bookId = crypto.randomUUID()
      db.prepare(`
        INSERT INTO custom_wordbooks (id, user_id, title, description, source, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        bookId,
        user.id,
        title,
        text(book.description),
        text(book.source),
        text(book.createdAt, now),
      )
      const words = asArray(book.words)
      words.forEach((word, index) => {
        const id = wordId(word, '', 'custom')
        if (!id) return
        db.prepare(`
          INSERT OR IGNORE INTO wordbook_words (book_id, word_id, position)
          VALUES (?, ?, ?)
        `).run(bookId, id, index)
      })
      imported.customWordbooks += 1
    }

    const systemBookExists = db.prepare(
      'SELECT 1 FROM words WHERE is_core = 1 AND book = ? LIMIT 1',
    )
    for (const bookId of hiddenSystemBooks) {
      if (!systemBookExists.get(bookId)) continue
      db.prepare(`
        INSERT OR IGNORE INTO hidden_system_wordbooks (user_id, book_id, created_at)
        VALUES (?, ?, ?)
      `).run(user.id, bookId, now)
      imported.hiddenSystemBooks += 1
    }

    const attemptIdMap = new Map<string, string>()
    for (const attempt of attempts) {
      const oldId = text(attempt.id)
      const paperId = text(attempt.paperId)
      const scope = text(attempt.scope, 'reading')
      if (!oldId || !paperId || !db.prepare('SELECT 1 FROM papers WHERE id = ?').get(paperId)) continue
      if (!['reading', 'listening', 'writing', 'translation', 'full'].includes(scope)) continue
      const newId = crypto.randomUUID()
      const status = attempt.status === 'finished' ? 'finished' : 'in_progress'
      db.prepare(`
        INSERT INTO attempts
          (id, user_id, paper_id, scope, status, correct_count, total_count, started_at, finished_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        newId,
        user.id,
        paperId,
        scope,
        status,
        Math.max(0, integer(attempt.correctCount)),
        Math.max(0, integer(attempt.totalCount)),
        text(attempt.startedAt, now),
        status === 'finished' ? text(attempt.finishedAt, now) : null,
      )
      attemptIdMap.set(oldId, newId)
      imported.attempts += 1
    }

    for (const section of attemptSections) {
      const attemptId = attemptIdMap.get(text(section.attemptId))
      const sectionId = text(section.sectionId)
      if (!attemptId || !sectionId || !db.prepare('SELECT 1 FROM sections WHERE id = ?').get(sectionId)) continue
      db.prepare(`
        INSERT OR IGNORE INTO attempt_sections
          (attempt_id, section_id, submitted_at, correct_count, total_count)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        attemptId,
        sectionId,
        text(section.submittedAt, now),
        Math.max(0, integer(section.correctCount)),
        Math.max(0, integer(section.totalCount)),
      )
    }

    for (const answer of answers) {
      const attemptId = attemptIdMap.get(text(answer.attemptId))
      const questionId = integer(answer.questionId, 0)
      if (!attemptId || !questionId || !db.prepare('SELECT 1 FROM questions WHERE id = ?').get(questionId)) continue
      db.prepare(`
        INSERT OR IGNORE INTO answers
          (attempt_id, question_id, selected, uncertain, is_correct, time_ms, checked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        attemptId,
        questionId,
        text(answer.selected) || null,
        text(answer.uncertain) || null,
        answer.isCorrect === null || answer.isCorrect === undefined ? null : answer.isCorrect ? 1 : 0,
        Math.max(0, integer(answer.timeMs)),
        text(answer.checkedAt) || null,
      )
      imported.answers += 1
    }

    for (const response of responses) {
      const attemptId = attemptIdMap.get(text(response.attemptId))
      const sectionId = text(response.sectionId)
      if (!attemptId || !sectionId || !db.prepare('SELECT 1 FROM sections WHERE id = ?').get(sectionId)) continue
      const self =
        response.selfAssessment && typeof response.selfAssessment === 'object'
          ? JSON.stringify(response.selfAssessment)
          : '{}'
      db.prepare(`
        INSERT OR REPLACE INTO responses
          (attempt_id, section_id, content, word_count, self_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        attemptId,
        sectionId,
        text(response.content),
        Math.max(0, integer(response.wordCount)),
        self,
        text(response.updatedAt, now),
      )
      imported.responses += 1
    }

    for (const annotation of annotations) {
      const targetType = text(annotation.targetType)
      const targetId = text(annotation.targetId)
      if (!['section', 'question'].includes(targetType) || !targetId) continue
      db.prepare(`
        INSERT OR REPLACE INTO annotations
          (user_id, target_type, target_id, data_json, updated_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        user.id,
        targetType,
        targetId,
        JSON.stringify(annotation.data ?? {}),
        text(annotation.updatedAt, now),
      )
      imported.annotations += 1
    }
  })()

  res.json({ imported })
})
