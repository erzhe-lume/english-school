/**
 * 备份的**导入与清空**：校验记录上限、重映射题库 id、整份事务写入。
 *
 * 这是全项目最容易造成不可逆损失的一条路径（导错 = 作答翻倍或清空），
 * 所以写入前后都在同一个事务里，并且只接受自家格式。
 */
import { db } from './db'
import { MAX_BOX } from './srs-schedule'
import { asArray, text, integer, stamp, stampOrNull } from './account-shared'
import type { BackupShape, ImportedCounts } from './account-shared'

export function applyAccountBackup(userId: string, backup: BackupShape): ImportedCounts {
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
  const imported: ImportedCounts = {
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

  // 预编译语句：放在事务外，循环里只 run/get，不再反复解析 SQL。
  const clearAnnotations = db.prepare('DELETE FROM annotations WHERE user_id = ?')
  const clearAttempts = db.prepare('DELETE FROM attempts WHERE user_id = ?')
  const clearLogs = db.prepare('DELETE FROM word_logs WHERE user_id = ?')
  const clearReviews = db.prepare('DELETE FROM word_reviews WHERE user_id = ?')
  const clearNotebook = db.prepare('DELETE FROM notebook WHERE user_id = ?')
  const clearBooks = db.prepare('DELETE FROM custom_wordbooks WHERE user_id = ?')
  const clearHidden = db.prepare('DELETE FROM hidden_system_wordbooks WHERE user_id = ?')
  const setDailyGoal = db.prepare('UPDATE users SET daily_goal = ? WHERE id = ?')
  const systemBookExists = db.prepare('SELECT 1 FROM system_wordbooks WHERE id = ?')
  const setActiveBook = db.prepare('UPDATE users SET active_book = ? WHERE id = ?')
  const insertReview = db.prepare(`
        INSERT OR REPLACE INTO word_reviews
          (user_id, word_id, box, due_at, last_result, correct_count, wrong_count, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
  const insertLog = db.prepare(`
        INSERT INTO word_logs (user_id, word_id, mode, result, errors, duration_ms, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
  const questionExists = db.prepare('SELECT 1 FROM questions WHERE id = ?')
  const insertNotebook = db.prepare(`
        INSERT OR REPLACE INTO notebook
          (user_id, word_id, context_en, word_form, source_question_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
  const insertBook = db.prepare(`
        INSERT INTO custom_wordbooks (id, user_id, title, description, source, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
  const insertBookWord = db.prepare(`
          INSERT OR IGNORE INTO wordbook_words (book_id, word_id, position)
          VALUES (?, ?, ?)
        `)
  const insertHidden = db.prepare(`
        INSERT OR IGNORE INTO hidden_system_wordbooks (user_id, book_id, created_at)
        VALUES (?, ?, ?)
      `)
  const paperExists = db.prepare('SELECT 1 FROM papers WHERE id = ?')
  const insertAttempt = db.prepare(`
        INSERT INTO attempts
          (id, user_id, paper_id, scope, status, correct_count, total_count, started_at, finished_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
  const sectionExists = db.prepare('SELECT 1 FROM sections WHERE id = ?')
  const insertAttemptSection = db.prepare(`
        INSERT OR IGNORE INTO attempt_sections
          (attempt_id, section_id, submitted_at, correct_count, total_count)
        VALUES (?, ?, ?, ?, ?)
      `)
  const insertAnswer = db.prepare(`
        INSERT OR IGNORE INTO answers
          (attempt_id, question_id, selected, uncertain, is_correct, time_ms, checked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
  const insertResponse = db.prepare(`
        INSERT OR REPLACE INTO responses
          (attempt_id, section_id, content, word_count, self_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
  const insertAnnotation = db.prepare(`
        INSERT OR REPLACE INTO annotations
          (user_id, target_type, target_id, data_json, updated_at)
        VALUES (?, ?, ?, ?, ?)
      `)

  db.transaction(() => {
    clearAnnotations.run(userId)
    clearAttempts.run(userId)
    clearLogs.run(userId)
    clearReviews.run(userId)
    clearNotebook.run(userId)
    clearBooks.run(userId)
    clearHidden.run(userId)

    const backupSettings = backup.settings as Record<string, unknown> | undefined
    const dailyGoal = integer(backupSettings?.dailyGoal, -1)
    if (dailyGoal === 0 || (dailyGoal >= 5 && dailyGoal <= 100)) {
      setDailyGoal.run(dailyGoal, userId)
    }

    // 当前词书也随备份一起恢复；但只在书仍存在时写入，避免旧备份里的书 id 指向已删除的词书。
    const activeBook = typeof backupSettings?.activeBook === 'string' ? backupSettings.activeBook.trim() : ''
    if (activeBook && systemBookExists.get(activeBook)) setActiveBook.run(activeBook, userId)

    for (const review of wordReviews) {
      const id = wordId(review)
      if (!id) continue
      insertReview.run(
        userId,
        id,
        Math.min(MAX_BOX, Math.max(0, integer(review.box))),
        stamp(review.dueAt, now),
        text(review.lastResult) || null,
        Math.max(0, integer(review.correctCount)),
        Math.max(0, integer(review.wrongCount)),
        stamp(review.updatedAt, now),
      )
      imported.wordReviews += 1
    }

    for (const log of wordLogs) {
      const id = wordId(log)
      if (!id) continue
      insertLog.run(
        userId,
        id,
        text(log.mode, 'spell'),
        text(log.result, 'known'),
        Math.max(0, integer(log.errors)),
        Math.max(0, integer(log.durationMs)),
        stamp(log.createdAt, now),
      )
      imported.wordLogs += 1
    }

    for (const item of notebook) {
      const id = wordId(item)
      if (!id) continue
      const requestedQuestion = integer(item.sourceQuestionId, 0)
      const sourceQuestionId = requestedQuestion && questionExists.get(requestedQuestion) ? requestedQuestion : null
      insertNotebook.run(
        userId,
        id,
        text(item.contextEn),
        text(item.wordForm || item.exampleForm || item.headword),
        sourceQuestionId,
        stamp(item.createdAt, now),
      )
      imported.notebook += 1
    }

    for (const book of customWordbooks) {
      const title = text(book.title).trim()
      if (!title) continue
      const bookId = crypto.randomUUID()
      insertBook.run(bookId, userId, title, text(book.description), text(book.source), stamp(book.createdAt, now))
      asArray(book.words).forEach((word, index) => {
        const id = wordId(word, '', 'custom')
        if (!id) return
        insertBookWord.run(bookId, id, index)
      })
      imported.customWordbooks += 1
    }

    for (const bookId of hiddenSystemBooks) {
      if (!systemBookExists.get(bookId)) continue
      insertHidden.run(userId, bookId, now)
      imported.hiddenSystemBooks += 1
    }

    const attemptIdMap = new Map<string, string>()
    for (const attempt of attempts) {
      const oldId = text(attempt.id)
      const paperId = text(attempt.paperId)
      const scope = text(attempt.scope, 'reading')
      if (!oldId || !paperId || !paperExists.get(paperId)) continue
      if (!['reading', 'listening', 'writing', 'translation', 'full'].includes(scope)) continue
      const newId = crypto.randomUUID()
      const status = attempt.status === 'finished' ? 'finished' : 'in_progress'
      insertAttempt.run(
        newId,
        userId,
        paperId,
        scope,
        status,
        Math.max(0, integer(attempt.correctCount)),
        Math.max(0, integer(attempt.totalCount)),
        stamp(attempt.startedAt, now),
        status === 'finished' ? stamp(attempt.finishedAt, now) : null,
      )
      attemptIdMap.set(oldId, newId)
      imported.attempts += 1
    }

    for (const section of attemptSections) {
      const attemptId = attemptIdMap.get(text(section.attemptId))
      const sectionId = text(section.sectionId)
      if (!attemptId || !sectionId || !sectionExists.get(sectionId)) continue
      insertAttemptSection.run(
        attemptId,
        sectionId,
        stamp(section.submittedAt, now),
        Math.max(0, integer(section.correctCount)),
        Math.max(0, integer(section.totalCount)),
      )
    }

    for (const answer of answers) {
      const attemptId = attemptIdMap.get(text(answer.attemptId))
      const questionId = integer(answer.questionId, 0)
      if (!attemptId || !questionId || !questionExists.get(questionId)) continue
      insertAnswer.run(
        attemptId,
        questionId,
        text(answer.selected) || null,
        text(answer.uncertain) || null,
        answer.isCorrect === null || answer.isCorrect === undefined ? null : answer.isCorrect ? 1 : 0,
        Math.max(0, integer(answer.timeMs)),
        stampOrNull(answer.checkedAt),
      )
      imported.answers += 1
    }

    for (const response of responses) {
      const attemptId = attemptIdMap.get(text(response.attemptId))
      const sectionId = text(response.sectionId)
      if (!attemptId || !sectionId || !sectionExists.get(sectionId)) continue
      const self =
        response.selfAssessment && typeof response.selfAssessment === 'object'
          ? JSON.stringify(response.selfAssessment)
          : '{}'
      insertResponse.run(
        attemptId,
        sectionId,
        text(response.content),
        Math.max(0, integer(response.wordCount)),
        self,
        stamp(response.updatedAt, now),
      )
      imported.responses += 1
    }

    for (const annotation of annotations) {
      const targetType = text(annotation.targetType)
      const targetId = text(annotation.targetId)
      if (!['section', 'question'].includes(targetType) || !targetId) continue
      insertAnnotation.run(
        userId,
        targetType,
        targetId,
        JSON.stringify(annotation.data ?? {}),
        stamp(annotation.updatedAt, now),
      )
      imported.annotations += 1
    }
  })()

  return imported
}

/** 清空账号里的学习数据（保留账号本身）。返回清空前的条数，便于界面回显。 */

export function clearAccountData(userId: string) {
  const count = (table: string) =>
    (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).get(userId) as { n: number }).n
  const before = {
    annotations: count('annotations'),
    attempts: count('attempts'),
    wordReviews: count('word_reviews'),
    wordLogs: count('word_logs'),
    notebook: count('notebook'),
  }
  db.transaction(() => {
    db.prepare('DELETE FROM annotations WHERE user_id = ?').run(userId)
    db.prepare('DELETE FROM attempts WHERE user_id = ?').run(userId)
    db.prepare('DELETE FROM word_logs WHERE user_id = ?').run(userId)
    db.prepare('DELETE FROM word_reviews WHERE user_id = ?').run(userId)
    db.prepare('DELETE FROM notebook WHERE user_id = ?').run(userId)
  })()
  return before
}
