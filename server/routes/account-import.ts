import { Router } from 'express'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'
import { MAX_BOX } from '../srs-schedule'
import { beginIdempotent, finishIdempotent, idempotencyKeyOf, readIdempotent } from '../idempotency'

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

/**
 * 时间戳只接受能被 Date 解析的字符串。
 * 备份文件是用户上传的，一个乱写的 started_at 会让 ORDER BY started_at 与
 * 连续打卡统计错乱，所以解析不了就退回当前时间。
 */
function stamp(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const parsed = Date.parse(value)
  if (Number.isNaN(parsed)) return fallback
  return new Date(parsed).toISOString()
}

function stampOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString()
}
/** 单类记录上限：备份是 10MB 的 JSON，没有上限就能一次灌进几万行。 */
const MAX_RECORDS = {
  attempts: 2000,
  answers: 60000,
  wordReviews: 20000,
  wordLogs: 60000,
  notebook: 20000,
  annotations: 5000,
  customWordbooks: 200,
}

export const accountImportRouter = Router()
accountImportRouter.use(requireUser)

accountImportRouter.post('/import', (req, res) => {
  const user = currentUser(res)
  const backup = req.body as Record<string, unknown>
  // 同一次导入被重试时（浏览器 15 秒超时、服务端其实已经提交），直接回上次的结果，
  // 不再写第二遍 —— 否则作答记录会翻倍。
  const idempotencyKey = idempotencyKeyOf(req)
  if (idempotencyKey) {
    const replay = readIdempotent<{ imported: Record<string, number> }>(user.id, idempotencyKey)
    if (replay) {
      res.json({ ...replay, replayed: true })
      return
    }
    beginIdempotent(user.id, idempotencyKey, 'account-import')
  }
  if (!backup || backup.app !== 'english-school' || Number(backup.version) !== 1) {
    res.status(400).json({ error: { code: 'BAD_BACKUP', message: '这不是过线的备份文件' } })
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
  const oversized = Object.entries(MAX_RECORDS).find(([key, max]) => {
    const list = key === 'hiddenSystemBooks' ? hiddenSystemBooks : asArray(backup[key])
    return list.length > max
  })
  if (oversized) {
    res.status(400).json({
      error: {
        code: 'BACKUP_TOO_LARGE',
        message: `备份里的 ${oversized[0]} 条数超出上限（${oversized[1]}）`,
      },
    })
    return
  }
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

  // 预编译语句：放在事务外，循环里只 run/get，不再反复解析 SQL。
  const stmt27 = db.prepare('DELETE FROM annotations WHERE user_id = ?')
  const stmt26 = db.prepare('DELETE FROM attempts WHERE user_id = ?')
  const stmt25 = db.prepare('DELETE FROM word_logs WHERE user_id = ?')
  const stmt24 = db.prepare('DELETE FROM word_reviews WHERE user_id = ?')
  const stmt23 = db.prepare('DELETE FROM notebook WHERE user_id = ?')
  const stmt22 = db.prepare('DELETE FROM custom_wordbooks WHERE user_id = ?')
  const stmt21 = db.prepare('DELETE FROM hidden_system_wordbooks WHERE user_id = ?')
  const stmt20 = db.prepare('UPDATE users SET daily_goal = ? WHERE id = ?')
  const stmt19 = db.prepare('SELECT 1 FROM system_wordbooks WHERE id = ?')
  const stmt18 = db.prepare('UPDATE users SET active_book = ? WHERE id = ?')
  const stmt17 = db.prepare(`
        INSERT OR REPLACE INTO word_reviews
          (user_id, word_id, box, due_at, last_result, correct_count, wrong_count, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
  const stmt16 = db.prepare(`
        INSERT INTO word_logs (user_id, word_id, mode, result, errors, duration_ms, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
  const stmt15 = db.prepare('SELECT 1 FROM questions WHERE id = ?')
  const stmt14 = db.prepare(`
        INSERT OR REPLACE INTO notebook
          (user_id, word_id, context_en, word_form, source_question_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
  const stmt13 = db.prepare(`
        INSERT INTO custom_wordbooks (id, user_id, title, description, source, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
  const stmt12 = db.prepare(`
          INSERT OR IGNORE INTO wordbook_words (book_id, word_id, position)
          VALUES (?, ?, ?)
        `)
  const stmt11 = db.prepare('SELECT 1 FROM system_wordbooks WHERE id = ?')
  const stmt10 = db.prepare(`
        INSERT OR IGNORE INTO hidden_system_wordbooks (user_id, book_id, created_at)
        VALUES (?, ?, ?)
      `)
  const stmt09 = db.prepare('SELECT 1 FROM papers WHERE id = ?')
  const stmt08 = db.prepare(`
        INSERT INTO attempts
          (id, user_id, paper_id, scope, status, correct_count, total_count, started_at, finished_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
  const stmt07 = db.prepare('SELECT 1 FROM sections WHERE id = ?')
  const stmt06 = db.prepare(`
        INSERT OR IGNORE INTO attempt_sections
          (attempt_id, section_id, submitted_at, correct_count, total_count)
        VALUES (?, ?, ?, ?, ?)
      `)
  const stmt05 = db.prepare('SELECT 1 FROM questions WHERE id = ?')
  const stmt04 = db.prepare(`
        INSERT OR IGNORE INTO answers
          (attempt_id, question_id, selected, uncertain, is_correct, time_ms, checked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
  const stmt03 = db.prepare('SELECT 1 FROM sections WHERE id = ?')
  const stmt02 = db.prepare(`
        INSERT OR REPLACE INTO responses
          (attempt_id, section_id, content, word_count, self_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
  const stmt01 = db.prepare(`
        INSERT OR REPLACE INTO annotations
          (user_id, target_type, target_id, data_json, updated_at)
        VALUES (?, ?, ?, ?, ?)
      `)
  db.transaction(() => {
    stmt27.run(user.id)
    stmt26.run(user.id)
    stmt25.run(user.id)
    stmt24.run(user.id)
    stmt23.run(user.id)
    stmt22.run(user.id)
    stmt21.run(user.id)

    const backupSettings = backup.settings as Record<string, unknown> | undefined
    const dailyGoal = integer(backupSettings?.dailyGoal, -1)
    if (dailyGoal === 0 || (dailyGoal >= 5 && dailyGoal <= 100)) {
      stmt20.run(dailyGoal, user.id)
    }

    // 当前词书也随备份一起恢复；但只在书仍存在时写入，避免旧备份里的书 id 指向已删除的词书。
    const activeBook = typeof backupSettings?.activeBook === 'string' ? backupSettings.activeBook.trim() : ''
    if (activeBook) {
      const known = stmt19.get(activeBook)
      if (known) stmt18.run(activeBook, user.id)
    }

    for (const review of wordReviews) {
      const id = wordId(review)
      if (!id) continue
      stmt17.run(
        user.id,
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
      stmt16.run(
        user.id,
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
      const sourceQuestionId = requestedQuestion && stmt15.get(requestedQuestion) ? requestedQuestion : null
      stmt14.run(
        user.id,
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
      stmt13.run(
        bookId,
        user.id,
        title,
        text(book.description),
        text(book.source),
        stamp(book.createdAt, now),
      )
      const words = asArray(book.words)
      words.forEach((word, index) => {
        const id = wordId(word, '', 'custom')
        if (!id) return
        stmt12.run(bookId, id, index)
      })
      imported.customWordbooks += 1
    }

    const systemBookExists = stmt11
    for (const bookId of hiddenSystemBooks) {
      if (!systemBookExists.get(bookId)) continue
      stmt10.run(user.id, bookId, now)
      imported.hiddenSystemBooks += 1
    }

    const attemptIdMap = new Map<string, string>()
    for (const attempt of attempts) {
      const oldId = text(attempt.id)
      const paperId = text(attempt.paperId)
      const scope = text(attempt.scope, 'reading')
      if (!oldId || !paperId || !stmt09.get(paperId)) continue
      if (!['reading', 'listening', 'writing', 'translation', 'full'].includes(scope)) continue
      const newId = crypto.randomUUID()
      const status = attempt.status === 'finished' ? 'finished' : 'in_progress'
      stmt08.run(
        newId,
        user.id,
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
      if (!attemptId || !sectionId || !stmt07.get(sectionId)) continue
      stmt06.run(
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
      if (!attemptId || !questionId || !stmt05.get(questionId)) continue
      stmt04.run(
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
      if (!attemptId || !sectionId || !stmt03.get(sectionId)) continue
      const self =
        response.selfAssessment && typeof response.selfAssessment === 'object'
          ? JSON.stringify(response.selfAssessment)
          : '{}'
      stmt02.run(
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
      stmt01.run(
        user.id,
        targetType,
        targetId,
        JSON.stringify(annotation.data ?? {}),
        stamp(annotation.updatedAt, now),
      )
      imported.annotations += 1
    }
  })()

  if (idempotencyKey) finishIdempotent(user.id, idempotencyKey, { imported })
  res.json({ imported })
})
