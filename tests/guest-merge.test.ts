import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 合并游客数据是「不可逆的数据搬迁」，只能拿真库测：
 * 起一个临时 SQLite 文件，跑真实的 ensureSchema 与真实的 SQL，不写任何桩。
 */
const dir = mkdtempSync(join(tmpdir(), 'english-merge-'))
process.env.DB_PATH = join(dir, 'test.db')

const { db } = await import('../server/db')
const { ensureSchema } = await import('../server/schema')
const { cleanGuests, mergeGuestInto } = await import('../server/guest-merge')

ensureSchema()

const now = new Date().toISOString()
const older = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()

const reset = () => {
  for (const table of [
    'word_reviews',
    'word_logs',
    'notebook',
    'mistake_marks',
    'mistake_collections',
    'hidden_system_wordbooks',
    'annotations',
    'attempts',
    'words',
    'papers',
    'users',
  ]) {
    db.prepare(`DELETE FROM ${table}`).run()
  }
}

const addUser = (id: string, isGuest: number, createdAt = now) => {
  db.prepare('INSERT INTO users (id, nickname, is_guest, created_at) VALUES (?, ?, ?, ?)').run(
    id,
    id,
    isGuest,
    createdAt,
  )
}

const addWord = (headword: string) => {
  const result = db
    .prepare('INSERT INTO words (headword, meaning_cn) VALUES (?, ?)')
    .run(headword, `${headword} 的释义`)
  return Number(result.lastInsertRowid)
}

const addPaper = (id: string) => {
  db.prepare('INSERT INTO papers (id, title) VALUES (?, ?)').run(id, id)
}

test('合并：作答、日志、批注、册子、自建词书改归属', () => {
  reset()
  addUser('guest-1', 1)
  addUser('user-1', 0)
  addPaper('p-1')
  const wordId = addWord('abandon')

  db.prepare('INSERT INTO attempts (id, user_id, paper_id, started_at) VALUES (?, ?, ?, ?)').run(
    'a-1',
    'guest-1',
    'p-1',
    now,
  )
  db.prepare(
    'INSERT INTO word_logs (user_id, word_id, mode, result, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run('guest-1', wordId, 'spell', 'known', now)
  db.prepare(
    'INSERT INTO annotations (user_id, target_type, target_id, data_json, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run('guest-1', 'section', 's-1', '{"strokes":[]}', now)
  db.prepare(
    'INSERT INTO mistake_collections (id, user_id, title, filter_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('col-1', 'guest-1', '听力', '{}', now, now)
  db.prepare('INSERT INTO custom_wordbooks (id, user_id, title, created_at) VALUES (?, ?, ?, ?)').run(
    'cb-1',
    'guest-1',
    '我的词',
    now,
  )

  const report = mergeGuestInto('guest-1', 'user-1')

  assert.equal(report.attempts, 1)
  assert.equal(report.words, 1)
  assert.equal(report.collections, 1)
  const owners = {
    attempts: db.prepare('SELECT user_id FROM attempts').get() as { user_id: string },
    logs: db.prepare('SELECT user_id FROM word_logs').get() as { user_id: string },
    annotations: db.prepare('SELECT user_id FROM annotations').get() as { user_id: string },
    collections: db.prepare('SELECT user_id FROM mistake_collections').get() as { user_id: string },
    books: db.prepare('SELECT user_id FROM custom_wordbooks').get() as { user_id: string },
  }
  for (const [name, row] of Object.entries(owners)) assert.equal(row.user_id, 'user-1', name)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?').get('guest-1') as { n: number }).n, 0)
})

test('合并：箱位取大的、到期取早的、对错次数取多的', () => {
  reset()
  addUser('guest-1', 1)
  addUser('user-1', 0)
  const wordId = addWord('abandon')
  const insert = db.prepare(
    'INSERT INTO word_reviews (user_id, word_id, box, due_at, last_result, correct_count, wrong_count, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
  insert.run('guest-1', wordId, 3, '2026-01-05T00:00:00.000Z', 'known', 5, 1, now)
  insert.run('user-1', wordId, 1, '2026-01-01T00:00:00.000Z', 'fuzzy', 2, 4, older)

  mergeGuestInto('guest-1', 'user-1')

  const row = db
    .prepare('SELECT box, due_at, correct_count, wrong_count FROM word_reviews WHERE user_id = ?')
    .get('user-1') as { box: number; due_at: string; correct_count: number; wrong_count: number }
  assert.equal(row.box, 3)
  assert.equal(row.due_at, '2026-01-01T00:00:00.000Z')
  assert.equal(row.correct_count, 5)
  assert.equal(row.wrong_count, 4)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM word_reviews').get() as { n: number }).n, 1)
})

test('合并：生词本补上游客的原句，账号已有原句时不覆盖', () => {
  reset()
  addUser('guest-1', 1)
  addUser('user-1', 0)
  const withContext = addWord('media')
  const withoutContext = addWord('abide')
  db.prepare('INSERT INTO notebook (user_id, word_id, context_en, created_at) VALUES (?, ?, ?, ?)').run(
    'guest-1',
    withContext,
    'The media reported it.',
    now,
  )
  db.prepare('INSERT INTO notebook (user_id, word_id, context_en, created_at) VALUES (?, ?, ?, ?)').run(
    'user-1',
    withContext,
    '',
    now,
  )
  db.prepare('INSERT INTO notebook (user_id, word_id, context_en, created_at) VALUES (?, ?, ?, ?)').run(
    'guest-1',
    withoutContext,
    'I abide by the rules.',
    now,
  )

  mergeGuestInto('guest-1', 'user-1')

  const rows = db
    .prepare('SELECT word_id, context_en FROM notebook WHERE user_id = ? ORDER BY word_id')
    .all('user-1') as Array<{ word_id: number; context_en: string }>
  assert.equal(rows.length, 2)
  assert.equal(rows[0].context_en, 'The media reported it.')
  assert.equal(rows[1].context_en, 'I abide by the rules.')
})

test('合并：错题标记取订正次数多的、笔记取非空的、收藏与掌握时间保留', () => {
  reset()
  addUser('guest-1', 1)
  addUser('user-1', 0)
  const insert = db.prepare(
    'INSERT INTO mistake_marks (user_id, question_id, retry_count, last_result, mastered_at, updated_at, note, favorited_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
  insert.run('guest-1', 11, 4, 'known', null, now, '虚拟语气', older)
  insert.run('user-1', 11, 2, 'wrong', now, older, '', null)

  mergeGuestInto('guest-1', 'user-1')

  const row = db
    .prepare('SELECT retry_count, last_result, mastered_at, note, favorited_at FROM mistake_marks WHERE user_id = ?')
    .get('user-1') as {
    retry_count: number
    last_result: string
    mastered_at: string | null
    note: string
    favorited_at: string | null
  }
  assert.equal(row.retry_count, 4)
  assert.equal(row.last_result, 'known', '更新的那份结果胜出')
  assert.ok(row.mastered_at)
  assert.equal(row.note, '虚拟语气')
  assert.equal(row.favorited_at, older)
})

test('合并：隐藏的系统词书也搬过去', () => {
  reset()
  addUser('guest-1', 1)
  addUser('user-1', 0)
  db.prepare('INSERT INTO hidden_system_wordbooks (user_id, book_id, created_at) VALUES (?, ?, ?)').run(
    'guest-1',
    'cet4-core1500',
    now,
  )

  mergeGuestInto('guest-1', 'user-1')

  const rows = db
    .prepare('SELECT book_id FROM hidden_system_wordbooks WHERE user_id = ?')
    .all('user-1') as Array<{ book_id: string }>
  assert.deepEqual(
    rows.map((row) => row.book_id),
    ['cet4-core1500'],
  )
})

test('合并：同一个 id 不做事；正式账号的东西不会被游客顶掉', () => {
  reset()
  addUser('user-1', 0)
  const wordId = addWord('abandon')
  db.prepare('INSERT INTO word_reviews (user_id, word_id, box, due_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
    'user-1',
    wordId,
    5,
    now,
    now,
  )
  assert.deepEqual(mergeGuestInto('user-1', 'user-1'), {
    attempts: 0,
    reviews: 0,
    notebook: 0,
    notes: 0,
    collections: 0,
    words: 0,
  })
  const row = db.prepare('SELECT box FROM word_reviews WHERE user_id = ?').get('user-1') as { box: number }
  assert.equal(row.box, 5)
})

test('清理游客：只删创建时间早于阈值的，正式账号与活跃游客都不动', () => {
  reset()
  const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString()
  addUser('guest-old', 1, old)
  addUser('guest-new', 1, now)
  addUser('user-1', 0, old)

  const dry = cleanGuests(db, { days: 30, dryRun: true })
  assert.equal(dry.matched, 1)
  assert.equal(dry.removed, 0)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?').get('guest-old') as { n: number }).n, 1)

  const real = cleanGuests(db, { days: 30 })
  assert.equal(real.removed, 1)
  const left = db.prepare('SELECT id FROM users ORDER BY id').all() as Array<{ id: string }>
  assert.deepEqual(
    left.map((row) => row.id),
    ['guest-new', 'user-1'],
  )
})
