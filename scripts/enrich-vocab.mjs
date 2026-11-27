#!/usr/bin/env node
/**
 * Enrich the imported vocabulary books (cet4/cet6 outline + core lists) with the
 * richer phonetic / part-of-speech / definition data that already lives in the
 * local dictionary table.
 *
 * The .xls / .pdf word lists only carry terse glosses ("低估"), while the
 * dictionary has 11k+ entries with phonetics, POS and full definitions. This
 * script fills the gaps in place, without touching words that already have good
 * data (e.g. the exam-paper vocabulary which carries example sentences).
 *
 *   node scripts/enrich-vocab.mjs --dry-run
 *   node scripts/enrich-vocab.mjs
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DB_PATH = path.resolve(ROOT, process.env.DB_PATH || 'server/data/app.db')
const dryRun = process.argv.includes('--dry-run')
const SHORT = 8

const BOOKS = ['cet6-outline', 'cet4-outline', 'cet6-core1500', 'cet4-core1500']

const db = new Database(DB_PATH)
db.pragma('journal_mode = WAL')

const rows = db
  .prepare(
    `SELECT w.id, w.headword, w.phonetic, w.pos, w.meaning_cn, d.phonetic AS d_phonetic,
            d.pos AS d_pos, d.meaning_cn AS d_meaning
     FROM words w
     JOIN dictionary d ON d.word = w.headword COLLATE NOCASE
     WHERE w.book IN (${BOOKS.map(() => '?').join(', ')})`,
  )
  .all(...BOOKS)

const plan = []
function normalizePhonetic(value) {
  const text = (value || '').trim()
  if (!text) return ''
  if (/^[/[]/.test(text)) return text
  return `/${text}/`
}

for (const row of rows) {
  const phonetic = row.phonetic || normalizePhonetic(row.d_phonetic)
  const pos = row.pos || row.d_pos || ''
  const meaning =
    !row.meaning_cn || row.meaning_cn.length <= SHORT ? row.d_meaning || row.meaning_cn : row.meaning_cn
  if (
    phonetic === row.phonetic &&
    pos === row.pos &&
    meaning === row.meaning_cn
  ) {
    continue
  }
  plan.push({ id: row.id, headword: row.headword, phonetic, pos, meaning })
}

console.log(`matched in dictionary: ${rows.length}`)
console.log(`rows to enrich: ${plan.length}`)
for (const item of plan.slice(0, 8)) {
  console.log(`  ${item.headword.padEnd(16)} ${item.phonetic.padEnd(14)} ${item.meaning.slice(0, 48)}`)
}

if (!dryRun && plan.length) {
  const update = db.prepare(
    'UPDATE words SET phonetic = ?, pos = ?, meaning_cn = ? WHERE id = ?',
  )
  db.transaction(() => {
    for (const item of plan) update.run(item.phonetic, item.pos, item.meaning, item.id)
  })()
  const touched = db
    .prepare(
      `SELECT COUNT(*) AS n FROM words WHERE book IN (${BOOKS.map(() => '?').join(', ')}) AND phonetic <> ''`,
    )
    .get(...BOOKS)
  console.log(`applied. vocab words with phonetic now: ${touched.n}`)
} else if (dryRun) {
  console.log('dry run — nothing written')
}
db.close()
