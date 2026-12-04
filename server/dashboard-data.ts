/**
 * 首页数据读模型：把「查询 + 窗口计算 + DTO 组装」从路由里拿出来。
 *
 * 为什么值得单独一个文件：`routes/dashboard.ts` 曾经是一个 440 行的 handler，
 * 里面 10 条 SQL 和 6 段窗口计算贴着响应组装写在一起，改一个字段就看不清另外九个。
 * 抽出来之后路由只剩 4 行，而这里的每一段都能被单测直接调用（见
 * `tests/dashboard-data.test.ts` 的空账号契约）。
 */
import { db, getActiveBook } from './db'
import { reviewQuota as readReviewQuota } from './word-quota'
import { sectionTypes } from './scopes'
import {
  computeStreak,
  localDayKey,
  shiftDay,
  startOfLocalDay,
  weekdayLabel,
} from '../shared/day'
import type {
  DashboardData,
  OptionId,
  Quadrants,
  Scope,
  SectionType,
  TrendPoint,
  TypeStat,
  WeekPoint,
} from '../shared/types'

const TYPE_LABEL: Record<SectionType, string> = {
  listening: '听力',
  cloze: '选词填空',
  matching: '长篇阅读',
  reading: '仔细阅读',
  writing: '写作',
  translation: '翻译',
}

const TYPE_ORDER: SectionType[] = [
  'listening',
  'cloze',
  'matching',
  'reading',
  'writing',
  'translation',
]

/** 十阶艾宾浩斯箱位压成六段展示：待复习 / 今天 / 几天内 / 一两周 / 一个月 / 两个月以上 */
const MASTERY_BUCKET = [0, 1, 1, 2, 2, 3, 3, 4, 4, 5]

const TREND_DAYS = 30

function emptyQuadrants(): Quadrants {
  return {
    confidentCorrect: 0,
    uncertainCorrect: 0,
    confidentWrong: 0,
    uncertainWrong: 0,
    unanswered: 0,
  }
}

function count(sql: string, ...params: unknown[]): number {
  return (db.prepare(sql).get(...params) as { n: number }).n
}

export function readDashboard(userId: string): DashboardData {
  const now = new Date()
  const nowIso = now.toISOString()
  const todayStart = startOfLocalDay(now)
  const weekStart = shiftDay(todayStart, -6)
  const todayKey = localDayKey(now)
  const activeBook = getActiveBook(userId)

  const dueWords = count(
    `SELECT COUNT(*) AS n
       FROM word_reviews wr
       JOIN words w ON w.id = wr.word_id
       LEFT JOIN wordbook_membership m ON m.word_id = w.id AND m.book_id = ?
       LEFT JOIN notebook n ON n.user_id = wr.user_id AND n.word_id = w.id
      WHERE wr.user_id = ? AND wr.due_at <= ?
        AND (m.word_id IS NOT NULL OR n.word_id IS NOT NULL)`,
    activeBook,
    userId,
    nowIso,
  )
  const coreDueWords = count(
    `SELECT COUNT(*) AS n
       FROM word_reviews wr
       JOIN words w ON w.id = wr.word_id
       JOIN wordbook_membership m ON m.word_id = w.id AND m.book_id = ?
      WHERE wr.user_id = ? AND wr.due_at <= ?`,
    activeBook,
    userId,
    nowIso,
  )
  const newWords = count(
    `SELECT COUNT(*) AS n
       FROM words w
      WHERE (
          EXISTS (SELECT 1 FROM wordbook_membership m WHERE m.book_id = ? AND m.word_id = w.id)
          OR EXISTS (SELECT 1 FROM notebook n WHERE n.user_id = ? AND n.word_id = w.id)
        )
        AND NOT EXISTS (SELECT 1 FROM word_reviews wr WHERE wr.user_id = ? AND wr.word_id = w.id)`,
    activeBook,
    userId,
    userId,
  )
  const notebookCount = count('SELECT COUNT(*) AS n FROM notebook WHERE user_id = ?', userId)
  const todayWords = count(
    'SELECT COUNT(*) AS n FROM word_logs WHERE user_id = ? AND created_at >= ? AND created_at < ?',
    userId,
    todayStart.toISOString(),
    shiftDay(todayStart, 1).toISOString(),
  )

  // —— 本周 7 天：词量 + 题量
  const wordDayRows = db
    .prepare(
      `SELECT date(created_at, 'localtime') AS day, COUNT(*) AS n
         FROM word_logs WHERE user_id = ? AND created_at >= ?
        GROUP BY day`,
    )
    .all(userId, weekStart.toISOString()) as Array<{ day: string; n: number }>
  const questionDayRows = db
    .prepare(
      `SELECT date(a.checked_at, 'localtime') AS day, COUNT(*) AS n
         FROM answers a
         JOIN attempts att ON att.id = a.attempt_id
        WHERE att.user_id = ? AND a.checked_at IS NOT NULL AND a.selected IS NOT NULL AND a.checked_at >= ?
        GROUP BY day`,
    )
    .all(userId, weekStart.toISOString()) as Array<{ day: string; n: number }>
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

  // —— 连续天数：背单词与做题都算「来过」
  const streakRows = db
    .prepare(
      `SELECT DISTINCT day FROM (
         SELECT date(created_at, 'localtime') AS day FROM word_logs WHERE user_id = ?
         UNION
         SELECT date(a.checked_at, 'localtime') AS day
           FROM answers a JOIN attempts att ON att.id = a.attempt_id
          WHERE att.user_id = ? AND a.checked_at IS NOT NULL
       )`,
    )
    .all(userId, userId) as Array<{ day: string }>
  const streak = computeStreak(new Set(streakRows.map((row) => row.day)), now)

  // —— 掌握度分布
  const mastery = [0, 0, 0, 0, 0, 0]
  const masteryRows = db
    .prepare('SELECT box, COUNT(*) AS n FROM word_reviews WHERE user_id = ? GROUP BY box')
    .all(userId) as Array<{ box: number; n: number }>
  for (const row of masteryRows) {
    const index = MASTERY_BUCKET[Math.max(0, Math.min(MASTERY_BUCKET.length - 1, row.box))]
    mastery[index] += row.n
  }

  // —— 最近一次作答
  const lastAttemptRow = db
    .prepare(
      `SELECT a.id, a.paper_id, p.title AS paper_title, a.scope, a.status,
              a.correct_count, a.total_count, a.started_at, a.finished_at,
              (SELECT COUNT(*) FROM answers an WHERE an.attempt_id = a.id AND an.selected IS NOT NULL) AS answered_count
         FROM attempts a JOIN papers p ON p.id = a.paper_id
        WHERE a.user_id = ?
        ORDER BY a.started_at DESC
        LIMIT 1`,
    )
    .get(userId) as
    | {
        id: string
        paper_id: string
        paper_title: string
        scope: Scope
        status: 'in_progress' | 'finished'
        correct_count: number
        total_count: number
        answered_count: number
        started_at: string
        finished_at: string | null
      }
    | undefined

  // 进度分母跟着本次作答的范围走：只做阅读的那次，分母是阅读题数而不是整卷题数。
  const lastAttemptQuestionCount = lastAttemptRow
    ? count(
        `SELECT COUNT(*) AS n
           FROM questions q
           JOIN sections s ON s.id = q.section_id
          WHERE s.paper_id = ? AND s.type IN (${sectionTypes(lastAttemptRow.scope).map(() => '?').join(', ')})`,
        lastAttemptRow.paper_id,
        ...sectionTypes(lastAttemptRow.scope),
      )
    : 0

  const finishedAttempts = count(
    "SELECT COUNT(*) AS n FROM attempts WHERE user_id = ? AND status = 'finished'",
    userId,
  )
  const accuracyRow = db
    .prepare(
      `SELECT AVG(CAST(correct_count AS REAL) / total_count) AS avg
         FROM attempts
        WHERE user_id = ? AND status = 'finished' AND total_count > 0`,
    )
    .get(userId) as { avg: number | null }

  // —— 信心四象限
  const quadrantRows = db
    .prepare(
      `SELECT a.selected, a.uncertain, a.is_correct
         FROM answers a
         JOIN attempts att ON att.id = a.attempt_id
        WHERE att.user_id = ? AND att.status = 'finished' AND a.checked_at IS NOT NULL`,
    )
    .all(userId) as Array<{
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

  const settingsRow = db.prepare('SELECT daily_goal FROM users WHERE id = ?').get(userId) as
    | { daily_goal: number }
    | undefined
  const bookRow = db
    .prepare(
      `SELECT b.id, b.title,
              (SELECT COUNT(*) FROM wordbook_membership m WHERE m.book_id = b.id) AS total,
              (SELECT COUNT(*) FROM wordbook_membership m
                 JOIN word_reviews wr ON wr.word_id = m.word_id AND wr.user_id = ?
                WHERE m.book_id = b.id) AS learned
         FROM system_wordbooks b WHERE b.id = ?`,
    )
    .get(userId, activeBook) as
    | { id: string; title: string; total: number; learned: number }
    | undefined

  // —— 题型诊断：正确率 + 平均每题用时（未作答不计入分母）
  const typeRows = db
    .prepare(
      `SELECT s.type AS type,
              COUNT(*) AS total,
              SUM(CASE WHEN a.is_correct = 1 THEN 1 ELSE 0 END) AS correct,
              AVG(CASE WHEN a.time_ms > 0 THEN a.time_ms END) AS avg_ms
         FROM answers a
         JOIN questions q ON q.id = a.question_id
         JOIN sections s ON s.id = q.section_id
        WHERE a.attempt_id IN (SELECT id FROM attempts WHERE user_id = ?)
          AND a.checked_at IS NOT NULL
          AND a.selected IS NOT NULL
        GROUP BY s.type`,
    )
    .all(userId) as Array<{ type: SectionType; total: number; correct: number; avg_ms: number | null }>

  const typeMap = new Map(typeRows.map((row) => [row.type, row]))
  const byType: TypeStat[] = TYPE_ORDER.filter((type) => typeMap.has(type)).map((type) => {
    const row = typeMap.get(type) as { total: number; correct: number; avg_ms: number | null }
    return {
      type,
      label: TYPE_LABEL[type],
      total: row.total,
      correct: row.correct,
      accuracy: row.total ? Math.round((row.correct / row.total) * 100) : 0,
      avgSeconds: row.avg_ms ? Math.round(row.avg_ms / 1000) : 0,
    }
  })

  // —— 题库规模：前端不再硬编码「128 套」，加四级或补卷后文案自动跟上
  const libraryRows = db.prepare('SELECT level, COUNT(*) AS n FROM papers GROUP BY level').all() as Array<{
    level: string
    n: number
  }>
  const library = { total: 0, cet6: 0, cet4: 0 }
  for (const row of libraryRows) {
    library.total += row.n
    if (row.level === 'cet6') library.cet6 += row.n
    else if (row.level === 'cet4') library.cet4 += row.n
  }

  const examDate = (
    db.prepare('SELECT exam_date FROM users WHERE id = ?').get(userId) as
      | { exam_date: string }
      | undefined
  )?.exam_date
  let exam: DashboardData['exam'] = null
  if (examDate) {
    const target = new Date(`${examDate}T00:00:00`)
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    exam = { date: examDate, daysLeft: Math.round((target.getTime() - midnight.getTime()) / 86_400_000) }
  }

  // —— 近 30 天趋势：正确率折线 + 累计词汇量。「今天页」回答「现在怎么样」，
  // 这两条序列回答「这一个月有没有往前走」。
  const trendStart = shiftDay(todayStart, -(TREND_DAYS - 1))
  const trendQuestionRows = db
    .prepare(
      `SELECT date(a.checked_at, 'localtime') AS day,
              COUNT(*) AS total,
              SUM(CASE WHEN a.is_correct = 1 THEN 1 ELSE 0 END) AS correct
         FROM answers a
         JOIN attempts att ON att.id = a.attempt_id
        WHERE att.user_id = ? AND a.checked_at IS NOT NULL AND a.checked_at >= ?
        GROUP BY day`,
    )
    .all(userId, trendStart.toISOString()) as Array<{ day: string; total: number; correct: number }>
  const trendQuestionMap = new Map(trendQuestionRows.map((row) => [row.day, row]))
  const firstSeenRows = db
    .prepare(
      `SELECT date(created_at, 'localtime') AS day, COUNT(*) AS n
         FROM (SELECT word_id, MIN(created_at) AS created_at FROM word_logs WHERE user_id = ? GROUP BY word_id)
        GROUP BY day`,
    )
    .all(userId) as Array<{ day: string; n: number }>
  const trendStartKey = localDayKey(trendStart)
  let learnedSoFar = 0
  const learnedByDay = new Map<string, number>()
  for (const row of firstSeenRows) {
    if (row.day < trendStartKey) learnedSoFar += row.n
    else learnedByDay.set(row.day, row.n)
  }
  const trend: TrendPoint[] = Array.from({ length: TREND_DAYS }, (_, index) => {
    const date = shiftDay(trendStart, index)
    const key = localDayKey(date)
    const questions = trendQuestionMap.get(key)
    learnedSoFar += learnedByDay.get(key) ?? 0
    return {
      date: key,
      label: `${date.getMonth() + 1}/${date.getDate()}`,
      questions: questions?.total ?? 0,
      correct: questions?.correct ?? 0,
      accuracy: questions?.total ? Math.round(((questions.correct ?? 0) / questions.total) * 100) : 0,
      learned: learnedSoFar,
    }
  })

  const quota = readReviewQuota(userId)
  return {
    exam,
    dueWords,
    coreDueWords,
    newWords,
    notebookCount,
    todayWords,
    dailyGoal: settingsRow?.daily_goal ?? 20,
    // 今日待复习是「到期集合」与「日配额」的交集：界面因此能说
    // 「今天做 60 个，剩下 140 个排到明天」，而不是丢一个 200 的数字给学生。
    // dueTotal 用 dueWords：默认会话也会把生词本里的到期词放进来，两处口径必须一致。
    reviewQuota: {
      cap: quota.cap,
      reviewed: quota.reviewed,
      remaining: Math.max(0, quota.remaining),
      dueTotal: dueWords,
      deferred: Math.max(0, dueWords - quota.remaining),
    },
    wordBook: bookRow
      ? {
          id: bookRow.id,
          title: bookRow.title,
          total: bookRow.total,
          learned: bookRow.learned,
          due: coreDueWords,
          fresh: newWords,
        }
      : null,
    streak,
    mastery,
    week,
    trend,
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
          questionCount: lastAttemptQuestionCount,
          startedAt: lastAttemptRow.started_at,
          finishedAt: lastAttemptRow.finished_at,
        }
      : null,
    library,
    papers: {
      finishedAttempts,
      averageAccuracy: accuracyRow.avg ? Math.round(accuracyRow.avg * 100) : 0,
      quadrants,
      byType,
    },
  }
}
