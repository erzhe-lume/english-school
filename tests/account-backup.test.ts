import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 备份导入是「会清空再写入」的不可逆路径，只能拿真库测：
 * 临时 SQLite + 真实 ensureSchema + 真实 SQL，一行桩都不写。
 */
const dir = mkdtempSync(join(tmpdir(), 'english-backup-'))
process.env.DB_PATH = join(dir, 'test.db')

const { db } = await import('../server/db')
const { ensureSchema } = await import('../server/schema')
const { applyAccountBackup, buildAccountBackup, clearAccountData, isOurBackup, oversizedField } = await import(
  '../server/account-data'
)

ensureSchema()

const now = new Date().toISOString()

const reset = () => {
  for (const table of [
    'answers',
    'attempt_sections',
    'responses',
    'attempts',
    'notebook',
    'word_logs',
    'word_reviews',
    'annotations',
    'custom_wordbooks',
    'hidden_system_wordbooks',
    'questions',
    'sections',
    'papers',
    'words',
    'users',
  ]) {
    db.prepare(`DELETE FROM ${table}`).run()
  }
}

const addUser = (id: string) => {
  db.prepare('INSERT INTO users (id, nickname, is_guest, created_at) VALUES (?, ?, 1, ?)').run(id, id, now)
}

/** 造一套最小的试卷骨架：papers → sections → questions。 */
const addPaper = (paperId: string, sectionId: string, questionIds: number[]) => {
  db.prepare('INSERT INTO papers (id, title) VALUES (?, ?)').run(paperId, paperId)
  db.prepare(
    "INSERT INTO sections (id, paper_id, type, title, passage_title, passage, order_no) VALUES (?, ?, ?, ?, '', '', ?)",
  ).run(sectionId, paperId, 'reading', '仔细阅读', 1)
  for (const id of questionIds) {
    db.prepare(
      'INSERT INTO questions (id, section_id, no, stem, options_json, answer, order_no) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(id, sectionId, id, `第 ${id} 题`, '[]', 'A', id)
  }
}

const makeBackup = (questionId: number, attemptId = 'old-attempt') => ({
  app: 'english-school',
  version: 1,
  settings: { dailyGoal: 30 },
  attempts: [
    {
      id: attemptId,
      paperId: 'p1',
      scope: 'reading',
      status: 'finished',
      correctCount: 1,
      totalCount: 1,
      startedAt: now,
      finishedAt: now,
    },
  ],
  attemptSections: [{ attemptId, sectionId: 's1', submittedAt: now, correctCount: 1, totalCount: 1 }],
  answers: [
    {
      attemptId,
      questionId,
      selected: 'A',
      uncertain: null,
      isCorrect: true,
      timeMs: 4200,
      checkedAt: now,
    },
  ],
  responses: [],
  wordReviews: [],
  wordLogs: [],
  notebook: [],
  annotations: [],
  customWordbooks: [],
  hiddenSystemBooks: [],
})

/** answers / attempt_sections 没有 user_id，只能经 attempts 关联。 */
const countRows = (table: string, userId: string) => {
  const sql =
    table === 'answers'
      ? 'SELECT COUNT(*) AS n FROM answers a JOIN attempts t ON t.id = a.attempt_id WHERE t.user_id = ?'
      : `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`
  return (db.prepare(sql).get(userId) as { n: number }).n
}

test('备份格式识别与超限判断只看形状', () => {
  assert.equal(isOurBackup(makeBackup(1)), true)
  assert.equal(isOurBackup({ app: 'english-school', version: 2 }), false)
  assert.equal(isOurBackup({ app: 'other', version: 1 }), false)
  assert.equal(oversizedField(makeBackup(1)), null)
  const huge = { ...makeBackup(1), answers: new Array(60_001).fill({}) }
  assert.deepEqual(oversizedField(huge), { field: 'answers', max: 60_000 })
})

test('同一份备份连导两次不会把作答翻倍', () => {
  reset()
  addUser('u1')
  addPaper('p1', 's1', [101])
  const backup = makeBackup(101)

  const first = applyAccountBackup('u1', backup)
  const second = applyAccountBackup('u1', backup)

  assert.equal(first.answers, 1)
  assert.equal(second.answers, 1)
  assert.equal(countRows('attempts', 'u1'), 1)
  assert.equal(countRows('answers', 'u1'), 1)
})

test('作答挂在新生成的 attempt 上，旧 attemptId 不会被沿用', () => {
  reset()
  addUser('u1')
  addPaper('p1', 's1', [101])
  applyAccountBackup('u1', makeBackup(101, 'old-attempt'))

  const attempt = db.prepare('SELECT id FROM attempts WHERE user_id = ?').get('u1') as { id: string }
  assert.notEqual(attempt.id, 'old-attempt')
  assert.match(attempt.id, /^[0-9a-f-]{36}$/)

  const answer = db.prepare('SELECT attempt_id, question_id, is_correct, time_ms FROM answers').get() as {
    attempt_id: string
    question_id: number
    is_correct: number
    time_ms: number
  }
  assert.equal(answer.attempt_id, attempt.id)
  assert.equal(answer.question_id, 101)
  assert.equal(answer.is_correct, 1)
  assert.equal(answer.time_ms, 4200)
})

test('题库里不存在的题被跳过，不会写半条记录', () => {
  reset()
  addUser('u1')
  addPaper('p1', 's1', [101])
  const imported = applyAccountBackup('u1', makeBackup(999_999))

  assert.equal(imported.attempts, 1)
  assert.equal(imported.answers, 0)
  assert.equal(countRows('answers', 'u1'), 0)
})

test('备份里没有的题单不会被造出来，导出能原样导回', () => {
  reset()
  addUser('u1')
  addPaper('p1', 's1', [101])
  applyAccountBackup('u1', makeBackup(101))

  const exported = buildAccountBackup('u1', {
    id: 'u1',
    email: null,
    nickname: 'u1',
    isGuest: true,
  })
  assert.equal(exported.attempts.length, 1)
  assert.equal(exported.answers.length, 1)
  assert.equal(exported.settings.dailyGoal, 30)

  // 导回自己：仍然是 1 条作答（先清空再写）
  const again = applyAccountBackup('u1', exported)
  assert.equal(again.answers, 1)
  assert.equal(countRows('answers', 'u1'), 1)
})

test('清空账号数据只清学习记录，账号还在', () => {
  reset()
  addUser('u1')
  addPaper('p1', 's1', [101])
  applyAccountBackup('u1', makeBackup(101))

  const before = clearAccountData('u1')
  assert.equal(before.attempts, 1)
  assert.equal(countRows('attempts', 'u1'), 0)
  assert.equal(countRows('answers', 'u1'), 0)
  const still = db.prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?').get('u1') as { n: number }
  assert.equal(still.n, 1)
})
