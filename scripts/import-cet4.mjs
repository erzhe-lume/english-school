/**
 * Merge the CET-4 papers extracted from the docx source into the seed bank.
 *
 *   node scripts/import-cet4.mjs            # write data/seed/papers.json
 *   node scripts/import-cet4.mjs --dry-run  # report only
 *
 * 只负责「把 cet4-papers.json 里的卷追加进 data/seed/papers.json」，
 * 不碰数据库：入库统一走 npm run seed（papers.json 指纹变了才会重灌）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'data/source/extracted/cet4-papers.json')
const SEED = path.join(ROOT, 'data/seed/papers.json')
const dryRun = process.argv.includes('--dry-run')

const cet4 = JSON.parse(fs.readFileSync(SRC, 'utf8'))
const seed = JSON.parse(fs.readFileSync(SEED, 'utf8'))

if (!Array.isArray(cet4)) throw new Error('cet4-papers.json 顶层应当是数组')

const known = new Set(seed.map((paper) => paper.id))
const incoming = cet4.filter((paper) => paper && paper.id && !known.has(paper.id))
const skipped = cet4.filter((paper) => known.has(paper.id)).map((paper) => paper.id)

let nextOrder = seed.reduce((max, paper) => Math.max(max, Number(paper.orderNo) || 0), 0) + 1
for (const paper of incoming) {
  paper.orderNo = nextOrder
  nextOrder += 1
}

const merged = [...seed, ...incoming].sort((a, b) => (a.orderNo ?? 0) - (b.orderNo ?? 0))

const stats = {
  cet4Source: cet4.length,
  added: incoming.length,
  skipped,
  seedBefore: seed.length,
  seedAfter: merged.length,
  sections: merged.reduce((sum, paper) => sum + (paper.sections?.length ?? 0), 0),
  questions: merged.reduce(
    (sum, paper) => sum + (paper.sections ?? []).reduce((n, section) => n + (section.questions?.length ?? 0), 0),
    0,
  ),
  answered: merged.reduce(
    (sum, paper) =>
      sum +
      (paper.sections ?? []).reduce(
        (n, section) => n + (section.questions ?? []).filter((question) => question.answer).length,
        0,
      ),
    0,
  ),
  levels: merged.reduce((acc, paper) => {
    acc[paper.level] = (acc[paper.level] ?? 0) + 1
    return acc
  }, {}),
}

if (!dryRun) {
  fs.writeFileSync(SEED, `${JSON.stringify(merged, null, 2)}\n`, 'utf8')
}

console.log(JSON.stringify({ dryRun, ...stats }, null, 2))
