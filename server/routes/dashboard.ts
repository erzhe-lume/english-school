import { Router } from 'express'
import { currentUser, requireUser } from '../auth'
import { db } from '../db'
import type { DashboardData, OptionId, Quadrants, WeekPoint } from '../../shared/types'

function pad(value: number) {
  return String(value).padStart(2, '0')
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0)
}

function shiftDay(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 0, 0, 0, 0)
}

function weekdayLabel(date: Date, todayKey: string): string {
  if (localDayKey(date) === todayKey) return '今天'
  return '日一二三四五六'[date.getDay()]
}

function computeStreak(days: Set<string>): number {
  if (days.size === 0) return 0
  const today = startOfLocalDay(new Date())
  let cursor = today
  if (!days.has(localDayKey(cursor))) {
    cursor = shiftDay(cursor, -1)
    if (!days.has(localDayKey(cursor))) return 0
  }
  let streak = 0
  while (days.has(localDayKey(cursor))) {
    streak += 1
    cursor = shiftDay(cursor, -1)
  }
  return streak
}

function emptyQuadrants(): Quadrants {
  return {
    confidentCorrect: 0,
    uncertainCorrect: 0,
    confidentWrong: 0,
    uncertainWrong: 0,
    unanswered: 0,
  }
}

export const dashboardRouter = Router()
dashboardRouter.use(requireUser)

dashboardRouter.get('/', (_req, res) => {
  const user = currentUser(res)
  const now = new Date()
  const nowIso = now.toISOString()
  const todayStart = startOfLocalDay(now)
  const weekStart = shiftDay(todayStart, -6)
  const todayKey = localDayKey(now)

  const dueWords = (
    db
      .prepare(`
        SELECT COUNT(*) AS n
        FROM word_reviews wr
        JOIN words w ON w.id = wr.word_id
        LEFT JOIN notebook n ON n.user_id = wr.user_id AND n.word_id = w.id
        WHERE wr.user_id = ? AND wr.due_at <= ?
          AND (w.is_core = 1 OR n.word_id IS NOT NULL)
      `)
      .get(user.id, nowIso) as { n: number }
  ).n
  const coreDueWords = (
    db
      .prepare(`
        SELECT COUNT(*) AS n
        FROM word_reviews wr
        JOIN words w ON w.id = wr.word_id
        WHERE wr.user_id = ? AND wr.due_at <= ? AND w.is_core = 1
      `)
      .get(user.id, nowIso) as { n: number }
  ).n
  const newWords = (
    db
      .prepare(`
        SELECT COUNT(*) AS n FROM words w
        WHERE w.is_core = 1
          AND NOT EXISTS (
            SELECT 1 FROM word_reviews wr WHERE wr.user_id = ? AND wr.word_id = w.id
          )
      `)
      .get(user.id) as { n: number }
  ).n
  const notebookCount = (
    db.prepare('SELECT COUNT(*) AS n FROM notebook WHERE user_id = ?').get(user.id) as { n: number }
  ).n
  const todayWords = (
    db
      .prepare(
        'SELECT COUNT(*) AS n FROM word_logs WHERE user_id = ? AND created_at >= ? AND created_at < ?',
      )
      .get(user.id, todayStart.toISOString(), shiftDay(todayStart, 1).toISOString()) as { n: number }
  ).n

  const wordDayRows = db
    .prepare(`
      SELECT date(created_at, 'localtime') AS day, COUNT(*) AS n
      FROM word_logs WHERE user_id = ? AND created_at >= ?
      GROUP BY day
    `)
    .all(user.id, weekStart.toISOString()) as Array<{ day: string; n: number }>
  const questionDayRows = db
    .prepare(`
      SELECT date(a.checked_at, 'localtime') AS day, COUNT(*) AS n
      FROM answers a
      JOIN attempts att ON att.id = a.attempt_id
      WHERE att.user_id = ? AND a.checked_at IS NOT NULL AND a.checked_at >= ?
      GROUP BY day
    `)
    .all(user.id, weekStart.toISOString()) as Array<{ day: string; n: number }>
  const wordByDay = new Map(wordDayRows.map((row) => [row.day, row.n]))
  const questionByDay = new Map(questionDayRows.map((row) => [row.day, row.n]))
  const week: WeekPoint[] = Array.from({ length: 7 }, (_, index) => {
    const date = shiftDay(weekStart, index)
    const key = localDayKey(date)
    return {
      date: key,
      label: weekdayLabel(date, todayKey),
      words: wordByDay.get(key) ?? 0,
      questions: questionByDay.get(key) ?? 0,
    }
  })

  const streakRows = db
    .prepare(`
      SELECT DISTINCT day FROM (
        SELECT date(created_at, 'localtime') AS day FROM word_logs WHERE user_id = ?
        UNION
        SELECT date(a.checked_at, 'localtime') AS day
        FROM answers a JOIN attempts att ON att.id = a.attempt_id
        WHERE att.user_id = ? AND a.checked_at IS NOT NULL
      )
    `)
    .all(user.id, user.id) as Array<{ day: string }>
  const streak = computeStreak(new Set(streakRows.map((row) => row.day)))

  const mastery = [0, 0, 0, 0, 0, 0]
  const masteryRows = db
    .prepare('SELECT box, COUNT(*) AS n FROM word_reviews WHERE user_id = ? GROUP BY box')
    .all(user.id) as Array<{ box: number; n: number }>
  for (const row of masteryRows) {
    if (row.box >= 0 && row.box <= 5) mastery[row.box] = row.n
  }

  const lastAttemptRow = db
    .prepare(`
      SELECT a.id, a.paper_id, p.title AS paper_title, a.scope, a.status, a.correct_count, a.total_count,
             a.started_at, a.finished_at,
             (SELECT COUNT(*) FROM answers an WHERE an.attempt_id = a.id AND an.selected IS NOT NULL) AS answered_count,
             (SELECT COUNT(*) FROM questions q JOIN sections s ON s.id = q.section_id WHERE s.paper_id = a.paper_id) AS question_count
      FROM attempts a JOIN papers p ON p.id = a.paper_id
      WHERE a.user_id = ?
      ORDER BY a.started_at DESC
      LIMIT 1
    `)
    .get(user.id) as
    | {
        id: string
        paper_id: string
        paper_title: string
        scope: 'reading' | 'listening' | 'writing' | 'translation' | 'full'
        status: 'in_progress' | 'finished'
        correct_count: number
        total_count: number
        answered_count: number
        question_count: number
        started_at: string
        finished_at: string | null
      }
    | undefined

  const finishedAttempts = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM attempts WHERE user_id = ? AND status = 'finished'",
      )
      .get(user.id) as { n: number }
  ).n
  const accuracyRow = db
    .prepare(`
      SELECT AVG(CAST(correct_count AS REAL) / total_count) AS avg
      FROM attempts
      WHERE user_id = ? AND status = 'finished' AND total_count > 0
    `)
    .get(user.id) as { avg: number | null }

  const quadrantRows = db
    .prepare(`
      SELECT a.selected, a.uncertain, a.is_correct
      FROM answers a
      JOIN attempts att ON att.id = a.attempt_id
      WHERE att.user_id = ? AND att.status = 'finished' AND a.checked_at IS NOT NULL
    `)
    .all(user.id) as Array<{
    selected: OptionId | null
    uncertain: OptionId | null
    is_correct: number | null
  }>
  const quadrants = emptyQuadrants()
  for (const row of quadrantRows) {
    if (!row.selected) quadrants.unanswered += 1
    else if (row.is_correct) {
      if (row.uncertain === row.selected) quadrants.uncertainCorrect += 1
      else quadrants.confidentCorrect += 1
    } else if (row.uncertain === row.selected) {
      quadrants.uncertainWrong += 1
    } else {
      quadrants.confidentWrong += 1
    }
  }

  const settingsRow = db.prepare('SELECT daily_goal FROM users WHERE id = ?').get(user.id) as { daily_goal: number } | undefined

  const data: DashboardData = {
    dueWords,
    coreDueWords,
    newWords,
    notebookCount,
    todayWords,
    dailyGoal: settingsRow?.daily_goal ?? 20,
    streak,
    mastery,
    week,
    lastAttempt: lastAttemptRow
      ? {
          id: lastAttemptRow.id,
          paperId: lastAttemptRow.paper_id,
          paperTitle: lastAttemptRow.paper_title,
          scope: lastAttemptRow.scope,
          status: lastAttemptRow.status,
          correctCount: lastAttemptRow.correct_count,
          totalCount: lastAttemptRow.total_count,
          answeredCount: lastAttemptRow.answered_count,
          questionCount: lastAttemptRow.question_count,
          startedAt: lastAttemptRow.started_at,
          finishedAt: lastAttemptRow.finished_at,
        }
      : null,
    papers: {
      finishedAttempts,
      averageAccuracy: accuracyRow.avg ? Math.round(accuracyRow.avg * 100) : 0,
      quadrants,
    },
  }
  res.json({ dashboard: data })
})
