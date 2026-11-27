import { Router } from 'express'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'

export const accountRouter = Router()
accountRouter.use(requireUser)

accountRouter.get('/export', (_req, res) => {
  const user = currentUser(res)
  const settingsRow = db.prepare('SELECT daily_goal, active_book FROM users WHERE id = ?').get(user.id) as
    | { daily_goal: number; active_book: string }
    | undefined
  const reviews = (db.prepare(`
    SELECT wr.word_id, w.headword, wr.box, wr.due_at, wr.last_result,
           wr.correct_count, wr.wrong_count, wr.updated_at
    FROM word_reviews wr
    JOIN words w ON w.id = wr.word_id
    WHERE wr.user_id = ?
    ORDER BY w.headword COLLATE NOCASE ASC
  `).all(user.id) as Array<Record<string, unknown>>).map((row) => ({
    wordId: row.word_id,
    headword: row.headword,
    box: row.box,
    dueAt: row.due_at,
    lastResult: row.last_result,
    correctCount: row.correct_count,
    wrongCount: row.wrong_count,
    updatedAt: row.updated_at,
  }))
  const logs = (db.prepare(`
    SELECT wl.word_id, w.headword, wl.mode, wl.result, wl.errors,
           wl.duration_ms, wl.created_at
    FROM word_logs wl
    JOIN words w ON w.id = wl.word_id
    WHERE wl.user_id = ?
    ORDER BY wl.created_at ASC
  `).all(user.id) as Array<Record<string, unknown>>).map((row) => ({
    wordId: row.word_id,
    headword: row.headword,
    mode: row.mode,
    result: row.result,
    errors: row.errors,
    durationMs: row.duration_ms,
    createdAt: row.created_at,
  }))
  const notebook = (db.prepare(`
    SELECT n.word_id, w.headword, w.phonetic, w.pos, w.meaning_cn,
           w.example_en, w.example_form,
           n.context_en, n.word_form, n.source_question_id, n.created_at
    FROM notebook n
    JOIN words w ON w.id = n.word_id
    WHERE n.user_id = ?
    ORDER BY n.created_at ASC
  `).all(user.id) as Array<Record<string, unknown>>).map((row) => ({
    wordId: row.word_id,
    headword: row.headword,
    phonetic: row.phonetic,
    pos: row.pos,
    meaningCn: row.meaning_cn,
    exampleEn: row.example_en,
    exampleForm: row.example_form,
    contextEn: row.context_en,
    wordForm: row.word_form,
    sourceQuestionId: row.source_question_id,
    createdAt: row.created_at,
  }))
  const attempts = (db.prepare(`
    SELECT id, paper_id, scope, status, correct_count, total_count, started_at, finished_at
    FROM attempts
    WHERE user_id = ?
    ORDER BY started_at ASC
  `).all(user.id) as Array<Record<string, unknown>>).map((row) => ({
    id: row.id,
    paperId: row.paper_id,
    scope: row.scope,
    status: row.status,
    correctCount: row.correct_count,
    totalCount: row.total_count,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  }))
  const attemptSections = (db.prepare(`
    SELECT asub.attempt_id, asub.section_id, asub.submitted_at,
           asub.correct_count, asub.total_count
    FROM attempt_sections asub
    JOIN attempts at ON at.id = asub.attempt_id AND at.user_id = ?
    ORDER BY asub.attempt_id ASC
  `).all(user.id) as Array<Record<string, unknown>>).map((row) => ({
    attemptId: row.attempt_id,
    sectionId: row.section_id,
    submittedAt: row.submitted_at,
    correctCount: row.correct_count,
    totalCount: row.total_count,
  }))
  const answers = (db.prepare(`
    SELECT a.attempt_id, a.question_id, q.section_id, q.no, q.stem,
           a.selected, a.uncertain, a.is_correct, a.time_ms, a.checked_at
    FROM answers a
    JOIN attempts at ON at.id = a.attempt_id AND at.user_id = ?
    JOIN questions q ON q.id = a.question_id
    ORDER BY a.attempt_id ASC, q.order_no ASC
  `).all(user.id) as Array<Record<string, unknown>>).map((row) => ({
    attemptId: row.attempt_id,
    questionId: row.question_id,
    sectionId: row.section_id,
    no: row.no,
    stem: row.stem,
    selected: row.selected,
    uncertain: row.uncertain,
    isCorrect: row.is_correct,
    timeMs: row.time_ms,
    checkedAt: row.checked_at,
  }))
  const responses = (db.prepare(`
    SELECT r.attempt_id, r.section_id, s.title, r.content, r.word_count, r.self_json, r.updated_at
    FROM responses r
    JOIN attempts at ON at.id = r.attempt_id AND at.user_id = ?
    JOIN sections s ON s.id = r.section_id
    ORDER BY r.attempt_id ASC, s.order_no ASC
  `).all(user.id) as Array<Record<string, unknown>>).map((row) => ({
    attemptId: row.attempt_id,
    sectionId: row.section_id,
    title: row.title,
    content: row.content,
    wordCount: row.word_count,
    selfAssessment: (() => {
      try {
        return row.self_json ? JSON.parse(String(row.self_json)) : null
      } catch {
        return null
      }
    })(),
    updatedAt: row.updated_at,
  }))
  const customBookRows = db.prepare(`
    SELECT id, title, description, source, created_at
    FROM custom_wordbooks
    WHERE user_id = ?
    ORDER BY created_at ASC
  `).all(user.id) as Array<{
    id: string
    title: string
    description: string
    source: string
    created_at: string
  }>
  const customWordRows = db.prepare(`
    SELECT wbw.book_id, wbw.position, w.headword, w.phonetic, w.pos,
           w.meaning_cn, w.example_en, w.example_cn, w.example_form
    FROM wordbook_words wbw
    JOIN custom_wordbooks b ON b.id = wbw.book_id
    JOIN words w ON w.id = wbw.word_id
    WHERE b.user_id = ?
    ORDER BY wbw.book_id ASC, wbw.position ASC
  `).all(user.id) as Array<Record<string, unknown>>
  const customWordbooks = customBookRows.map((book) => ({
    id: book.id,
    title: book.title,
    description: book.description,
    source: book.source,
    createdAt: book.created_at,
    words: customWordRows
      .filter((word) => word.book_id === book.id)
      .map((word) => ({
        headword: word.headword,
        phonetic: word.phonetic,
        pos: word.pos,
        meaningCn: word.meaning_cn,
        exampleEn: word.example_en,
        exampleCn: word.example_cn,
        exampleForm: word.example_form,
      })),
  }))
  const hiddenSystemBooks = (
    db
      .prepare('SELECT book_id FROM hidden_system_wordbooks WHERE user_id = ? ORDER BY created_at ASC')
      .all(user.id) as Array<{ book_id: string }>
  ).map((row) => row.book_id)
  const annotationRows = db.prepare(`
    SELECT target_type, target_id, data_json, updated_at
    FROM annotations
    WHERE user_id = ?
    ORDER BY updated_at ASC
  `).all(user.id) as Array<{
    target_type: string
    target_id: string
    data_json: string
    updated_at: string
  }>
  const annotations = annotationRows.map((row) => {
    let data: unknown = null
    try {
      data = JSON.parse(row.data_json)
    } catch {
      data = row.data_json
    }
    return {
      targetType: row.target_type,
      targetId: row.target_id,
      data,
      updatedAt: row.updated_at,
    }
  })

  res.json({
    app: 'english-school',
    version: 1,
    exportedAt: new Date().toISOString(),
    user: {
      id: user.id,
      email: user.email,
      nickname: user.nickname,
      isGuest: user.isGuest,
    },
    settings: { dailyGoal: settingsRow?.daily_goal ?? 20, activeBook: settingsRow?.active_book ?? '2026-06' },
    wordReviews: reviews,
    wordLogs: logs,
    notebook,
    attempts,
    attemptSections,
    answers,
    responses,
    annotations,
    customWordbooks,
    hiddenSystemBooks,
  })
})

accountRouter.delete('/data', (_req, res) => {
  const user = currentUser(res)
  const before = {
    annotations: (db.prepare('SELECT COUNT(*) AS n FROM annotations WHERE user_id = ?').get(user.id) as { n: number }).n,
    attempts: (db.prepare('SELECT COUNT(*) AS n FROM attempts WHERE user_id = ?').get(user.id) as { n: number }).n,
    wordReviews: (db.prepare('SELECT COUNT(*) AS n FROM word_reviews WHERE user_id = ?').get(user.id) as { n: number }).n,
    wordLogs: (db.prepare('SELECT COUNT(*) AS n FROM word_logs WHERE user_id = ?').get(user.id) as { n: number }).n,
    notebook: (db.prepare('SELECT COUNT(*) AS n FROM notebook WHERE user_id = ?').get(user.id) as { n: number }).n,
  }
  db.transaction(() => {
    db.prepare('DELETE FROM annotations WHERE user_id = ?').run(user.id)
    db.prepare('DELETE FROM attempts WHERE user_id = ?').run(user.id)
    db.prepare('DELETE FROM word_logs WHERE user_id = ?').run(user.id)
    db.prepare('DELETE FROM word_reviews WHERE user_id = ?').run(user.id)
    db.prepare('DELETE FROM notebook WHERE user_id = ?').run(user.id)
  })()
  res.json({ cleared: true, before })
})
