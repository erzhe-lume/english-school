import './env'
import { db, ensureSchema, ensureSeed, ensureVocab } from './db'

ensureSchema()
ensureSeed()
ensureVocab()

const counts = {
  words: (db.prepare('SELECT COUNT(*) AS n FROM words').get() as { n: number }).n,
  papers: (db.prepare('SELECT COUNT(*) AS n FROM papers').get() as { n: number }).n,
  questions: (db.prepare('SELECT COUNT(*) AS n FROM questions').get() as { n: number }).n,
  dictionary: (db.prepare('SELECT COUNT(*) AS n FROM dictionary').get() as { n: number }).n,
  forms: (db.prepare('SELECT COUNT(*) AS n FROM dictionary_forms').get() as { n: number }).n,
  books: (db.prepare('SELECT COUNT(*) AS n FROM system_wordbooks').get() as { n: number }).n,
  memberships: (
    db.prepare('SELECT COUNT(*) AS n FROM wordbook_membership').get() as { n: number }
  ).n,
}

console.log('[seed]', counts)
