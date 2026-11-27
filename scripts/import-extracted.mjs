#!/usr/bin/env node
/**
 * Merge the extracted study material (listening transcripts, writing model
 * essays, translation reference versions) into the paper bank.
 *
 * Sources:  data/source/extracted/{listening-transcripts,writing-models,translation-references}.json
 * Targets:  data/seed/papers.json (canonical, rebuilt on first run)
 *           server/data/app.db  (live database)
 *
 *   node scripts/import-extracted.mjs --dry-run
 *   node scripts/import-extracted.mjs
 *   node scripts/import-extracted.mjs --db-only     # skip the seed file
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'data/source/extracted')
const SEED = path.join(ROOT, 'data/seed/papers.json')
const DB_PATH = path.resolve(ROOT, process.env.DB_PATH || 'server/data/app.db')

const dryRun = process.argv.includes('--dry-run')
const dbOnly = process.argv.includes('--db-only')

const readJson = (name) => JSON.parse(fs.readFileSync(path.join(SRC, `${name}.json`), 'utf8'))
const readJsonIfExists = (name) => {
  const file = path.join(SRC, `${name}.json`)
  return fs.existsSync(file) ? readJson(name) : []
}
const dedupeByPaper = (groups) => {
  const seen = new Set()
  const output = []
  for (const item of groups) {
    if (seen.has(item.paperId)) continue
    seen.add(item.paperId)
    output.push(item)
  }
  return output
}
// 2025-06 的两套与 2026-06 第一套只有扫描件，原文是靠 OCR 拿的，单独放一个
// 文件（scripts/import-ocr-transcripts.py 生成），这里按 paperId 合并。
// 四级的三份文件由 scripts/extract-cet4-content.py 生成，字段形状与六级一致。
const ocrTranscripts = readJsonIfExists('listening-transcripts-ocr')
const transcripts = dedupeByPaper([
  ...readJson('listening-transcripts'),
  ...ocrTranscripts,
  ...readJsonIfExists('cet4-listening-transcripts'),
])
const writingModels = dedupeByPaper([
  ...readJson('writing-models'),
  ...readJsonIfExists('cet4-writing-models'),
])
const translationRefs = dedupeByPaper([
  ...readJson('translation-references'),
  ...readJsonIfExists('cet4-translation-references'),
])

const stats = {
  listening: 0,
  listeningOcr: 0,
  listeningMiss: [],
  writing: 0,
  writingPromptFixed: 0,
  translation: 0,
  translationRefFilled: 0,
  translationRefKept: 0,
  passageFixed: 0,
  missingSections: [],
}

/** a translation prompt must be Chinese; the 2021-12 batch is OCR mojibake */
function isMojibake(text) {
  if (!text) return true
  const han = (text.match(/[\u4e00-\u9fff]/g) || []).length
  return han / text.length < 0.3
}

function mergeInto(section, kind, payload, bucket = stats) {
  const meta = section.meta && typeof section.meta === 'object' ? { ...section.meta } : {}
  if (kind === 'listening') {
    if (!payload.groups?.length) return false
    meta.transcripts = payload.groups.map((g) => ({ label: g.label, transcript: g.transcript }))
    meta.transcript = payload.groups
      .map((g) => `${g.label}\n${g.transcript}`)
      .join('\n\n')
    section.meta = meta
    bucket.listening += 1
    if (payload.ocr) bucket.listeningOcr = (bucket.listeningOcr || 0) + 1
    return true
  }
  if (kind === 'writing') {
    if (!payload.model) return false
    meta.model = payload.model
    // The seed bank was hand-curated from the exam PDFs; the extracted prompt
    // carries OCR punctuation drift ("You can make comments. cite examples"),
    // so it is only used to fill a blank / clearly truncated passage.
    if (payload.prompt && (!section.passage || section.passage.length < 60)) {
      section.passage = payload.prompt.replace(/^Directions:\s*/i, '')
      bucket.writingPromptFixed += 1
    }
    section.meta = meta
    bucket.writing += 1
    return true
  }
  if (kind === 'translation') {
    if (!payload.reference) return false
    if (meta.reference) {
      // Keep the existing translation: both versions are accurate, and a stale
      // answer is worse than a consistent one.
      bucket.translationRefKept += 1
    } else {
      meta.reference = payload.reference
      bucket.translationRefFilled += 1
    }
    section.meta = meta
    if (!section.translation) section.translation = payload.reference
    if (payload.sourceZh && isMojibake(section.passage)) {
      section.passage = payload.sourceZh
      bucket.passageFixed += 1
    }
    bucket.translation += 1
    return true
  }
  return false
}

// ─── 1. seed file ────────────────────────────────────────────────────────────
const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const byId = new Map(papers.map((paper) => [paper.id, paper]))
const findSection = (paperId, type) => {
  const paper = byId.get(paperId)
  if (!paper) {
    stats.missingSections.push(`${paperId}#${type}`)
    return null
  }
  const section = paper.sections.find((s) => s.type === type)
  if (!section) stats.missingSections.push(`${paperId}#${type}`)
  return section || null
}

for (const item of transcripts) {
  const section = findSection(item.paperId, 'listening')
  if (section) mergeInto(section, 'listening', item)
  else stats.listeningMiss.push(item.paperId)
}
for (const item of writingModels) {
  const section = findSection(item.paperId, 'writing')
  if (section) mergeInto(section, 'writing', item)
}
for (const item of translationRefs) {
  const section = findSection(item.paperId, 'translation')
  if (section) mergeInto(section, 'translation', item)
}

// ─── 2. database ────────────────────────────────────────────────────────────
if (!fs.existsSync(DB_PATH)) {
  console.error(`[fatal] 数据库不存在：${DB_PATH}`)
  console.error('        better-sqlite3 遇到不存在的路径会新建空库并「成功」返回，' )
  console.error('        这里必须拦住：否则合并结果全落到一个没人用的新库里。')
  process.exit(2)
}
const db = new Database(DB_PATH)
db.pragma('journal_mode = WAL')

const selectSection = db.prepare(
  'SELECT id, type, passage, translation, meta_json FROM sections WHERE paper_id = ? AND type = ?',
)
const updateSection = db.prepare(
  'UPDATE sections SET passage = ?, translation = ?, meta_json = ? WHERE id = ?',
)

const dbStats = {
  listening: 0,
  listeningOcr: 0,
  writing: 0,
  translation: 0,
  writingPromptFixed: 0,
  translationRefFilled: 0,
  translationRefKept: 0,
  passageFixed: 0,
  missing: [],
}
db.transaction(() => {
  for (const item of transcripts) {
    const row = selectSection.get(item.paperId, 'listening')
    if (!row) {
      dbStats.missing.push(`${item.paperId}#listening`)
      continue
    }
    if (dryRun) {
      dbStats.listening += 1
      if (item.ocr) dbStats.listeningOcr += 1
      continue
    }
    const section = {
      passage: row.passage,
      translation: row.translation,
      meta: JSON.parse(row.meta_json || '{}'),
    }
    mergeInto(section, 'listening', item, dbStats)
    updateSection.run(
      section.passage,
      section.translation,
      JSON.stringify(section.meta),
      row.id,
    )
  }
  for (const item of writingModels) {
    const row = selectSection.get(item.paperId, 'writing')
    if (!row) {
      dbStats.missing.push(`${item.paperId}#writing`)
      continue
    }
    if (dryRun) {
      dbStats.writing += 1
      continue
    }
    const section = {
      passage: row.passage,
      translation: row.translation,
      meta: JSON.parse(row.meta_json || '{}'),
    }
    mergeInto(section, 'writing', item, dbStats)
    updateSection.run(
      section.passage,
      section.translation,
      JSON.stringify(section.meta),
      row.id,
    )
  }
  for (const item of translationRefs) {
    const row = selectSection.get(item.paperId, 'translation')
    if (!row) {
      dbStats.missing.push(`${item.paperId}#translation`)
      continue
    }
    if (dryRun) {
      dbStats.translation += 1
      continue
    }
    const section = {
      passage: row.passage,
      translation: row.translation,
      meta: JSON.parse(row.meta_json || '{}'),
    }
    mergeInto(section, 'translation', item, dbStats)
    updateSection.run(
      section.passage,
      section.translation,
      JSON.stringify(section.meta),
      row.id,
    )
  }
})()
db.close()

// ─── 3. persist the seed file ───────────────────────────────────────────────
if (!dryRun && !dbOnly) {
  fs.writeFileSync(SEED, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
}

console.log(JSON.stringify({ dryRun, seed: stats, db: dbStats }, null, 2))



