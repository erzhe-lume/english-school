import { db } from './db'
import type { LookupEntry } from '../shared/types'

interface DictionaryRow {
  word: string
  phonetic: string
  pos: string
  meaning_cn: string
  translation: string
  tag: string
}

interface CoreWordRow {
  id: number
  headword: string
  phonetic: string
  pos: string
  meaning_cn: string
  in_notebook: number
}

const CONTRACTIONS: Record<string, string> = {
  "doesn't": 'does',
  "don't": 'do',
  "didn't": 'do',
  "isn't": 'is',
  "aren't": 'are',
  "wasn't": 'was',
  "weren't": 'were',
  "won't": 'will',
  "can't": 'can',
  "couldn't": 'could',
  "shouldn't": 'should',
  "wouldn't": 'would',
  "hasn't": 'has',
  "haven't": 'have',
  "hadn't": 'had',
  "it's": 'it',
  "that's": 'that',
  "there's": 'there',
  "what's": 'what',
  "who's": 'who',
  "he's": 'he',
  "she's": 'she',
  "we're": 'we',
  "they're": 'they',
  "you're": 'you',
  "i'm": 'i',
  "i've": 'i',
  "we've": 'we',
  "they've": 'they',
  "you've": 'you',
  "i'll": 'i',
  "we'll": 'we',
  "they'll": 'they',
  "you'll": 'you',
  "let's": 'let',
}

function basicNormalize(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/^[^a-z]+|[^a-z']+$/g, '')
    .trim()
}

export function normalizeLookup(raw: string): string {
  let word = basicNormalize(raw)
  if (!word) return ''
  word = word.replace(/'s$/, '')
  word = word.replace(/s'$/, 's')
  word = word.replace(/'$/, '')
  if (CONTRACTIONS[word]) return CONTRACTIONS[word]
  if (word.endsWith("n't")) {
    const base = word.slice(0, -3)
    if (base) return CONTRACTIONS[`${base}n't`] || base
  }
  word = word.replace(/'(re|ve|ll|d|m)$/, '')
  return word
}

function candidates(raw: string): string[] {
  const word = normalizeLookup(raw)
  if (!word) return []
  const out = new Set<string>([word])
  const add = (value: string) => {
    const normalized = basicNormalize(value)
    if (normalized) out.add(normalized)
  }
  if (word.endsWith('ies')) add(word.slice(0, -3) + 'y')
  if (word.endsWith('es')) add(word.slice(0, -2))
  if (word.endsWith('s')) add(word.slice(0, -1))
  if (word.endsWith('ed')) {
    add(word.slice(0, -2))
    add(word.slice(0, -1))
  }
  if (word.endsWith('ing')) {
    add(word.slice(0, -3))
    add(word.slice(0, -3) + 'e')
  }
  if (word.endsWith('ly')) add(word.slice(0, -2))
  if (word.includes('-')) {
    for (const part of word.split('-')) if (part.length > 1) add(part)
  }
  return [...out]
}

function dictionaryEntry(word: string): DictionaryRow | null {
  return (
    (db
      .prepare(
        'SELECT word, phonetic, pos, meaning_cn, translation, tag FROM dictionary WHERE word = ? COLLATE NOCASE',
      )
      .get(word) as DictionaryRow | undefined) ?? null
  )
}

function dictionaryBaseForForm(form: string): string | null {
  const row = db
    .prepare('SELECT base FROM dictionary_forms WHERE form = ? COLLATE NOCASE')
    .get(form) as { base: string } | undefined
  return row?.base ?? null
}

export function coreWordForUser(userId: string, headword: string): CoreWordRow | null {
  return (
    (db
      .prepare(`
        SELECT w.id, w.headword, w.phonetic, w.pos, w.meaning_cn,
               CASE WHEN n.word_id IS NULL THEN 0 ELSE 1 END AS in_notebook
        FROM words w
        LEFT JOIN notebook n ON n.user_id = ? AND n.word_id = w.id
        WHERE w.headword = ? COLLATE NOCASE
        LIMIT 1
      `)
      .get(userId, headword) as CoreWordRow | undefined) ?? null
  )
}

export function lookupWord(userId: string, raw: string): LookupEntry | null {
  const matchedForm = basicNormalize(raw)
  if (!matchedForm) return null

  // Exact entries win (media, means, etc. can be words in their own right).
  const exactWord = normalizeLookup(raw)
  const exactDict = exactWord ? dictionaryEntry(exactWord) : null
  if (exactDict) return buildLookup(userId, exactDict, raw, matchedForm)
  const exactCore = exactWord ? coreWordForUser(userId, exactWord) : null
  if (exactCore) {
    return {
      headword: exactCore.headword,
      matchedForm,
      phonetic: exactCore.phonetic,
      pos: exactCore.pos,
      meaningCn: exactCore.meaning_cn,
      translation: exactCore.meaning_cn,
      tags: '',
      wordId: exactCore.id,
      inNotebook: Boolean(exactCore.in_notebook),
      isCore: true,
    }
  }

  const candidateList = candidates(raw)
  for (const candidate of candidateList) {
    const base = dictionaryBaseForForm(candidate)
    if (base) {
      const dict = dictionaryEntry(base) || dictionaryEntry(candidate)
      if (dict) return buildLookup(userId, dict, raw, matchedForm)
    }
    const dict = dictionaryEntry(candidate)
    if (dict) return buildLookup(userId, dict, raw, matchedForm)
    const core = coreWordForUser(userId, candidate)
    if (core) {
      return {
        headword: core.headword,
        matchedForm,
        phonetic: core.phonetic,
        pos: core.pos,
        meaningCn: core.meaning_cn,
        translation: core.meaning_cn,
        tags: '',
        wordId: core.id,
        inNotebook: Boolean(core.in_notebook),
        isCore: true,
      }
    }
  }
  return null
}

function buildLookup(
  userId: string,
  dict: DictionaryRow,
  raw: string,
  matchedForm: string,
): LookupEntry {
  const core = coreWordForUser(userId, dict.word)
  return {
    headword: dict.word,
    matchedForm,
    phonetic: dict.phonetic || core?.phonetic || '',
    pos: dict.pos || core?.pos || '',
    meaningCn: dict.meaning_cn || core?.meaning_cn || '',
    translation: dict.translation || dict.meaning_cn || core?.meaning_cn || '',
    tags: dict.tag || '',
    wordId: core?.id ?? null,
    inNotebook: Boolean(core?.in_notebook),
    isCore: Boolean(core),
  }
}

export function ensureWordForLookup(
  userId: string,
  lookup: LookupEntry,
  contextEn: string,
  form: string,
): { id: number; headword: string } {
  if (lookup.wordId) {
    return { id: lookup.wordId, headword: lookup.headword }
  }
  const existing = coreWordForUser(userId, lookup.headword)
  if (existing) return { id: existing.id, headword: existing.headword }

  const now = new Date().toISOString()
  const info = db
    .prepare(`
      INSERT INTO words
        (headword, phonetic, pos, meaning_cn, example_en, example_cn, example_form, level, is_core)
      VALUES (?, ?, ?, ?, ?, '', ?, 'cet6', 0)
    `)
    .run(
      lookup.headword,
      lookup.phonetic,
      lookup.pos,
      lookup.meaningCn,
      contextEn.slice(0, 1200),
      form || lookup.headword,
    )
  return { id: Number(info.lastInsertRowid), headword: lookup.headword }
}
