import { db, ensureSchema, ensureSeed } from './db'

ensureSchema()
ensureSeed()

const counts = {
  words: (db.prepare('SELECT COUNT(*) AS n FROM words').get() as { n: number }).n,
  papers: (db.prepare('SELECT COUNT(*) AS n FROM papers').get() as { n: number }).n,
  questions: (db.prepare('SELECT COUNT(*) AS n FROM questions').get() as { n: number }).n,
  dictionary: (db.prepare('SELECT COUNT(*) AS n FROM dictionary').get() as { n: number }).n,
  forms: (db.prepare('SELECT COUNT(*) AS n FROM dictionary_forms').get() as { n: number }).n,
}

console.log('[seed]', counts)
