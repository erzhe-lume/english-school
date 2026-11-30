#!/usr/bin/env node
/**
 * 给听力原文补逐句时间戳（点句跳转 / 两句循环要用）。
 *
 * 百分百英语的听力题库里，每段原文本来是 `[{t0, t1, en, zh}]` 的逐句结构，
 * 但 t0/t1 是「相对本组音频」的秒数，而我们合成了一个整卷 mp3 —— 所以这里
 * 用 `.tmp/bfb-audio/<卷>/01.mp3…` 里缓存的各组音频跑 ffprobe 拿到时长，
 * 累加成绝对偏移，再写进 `meta.transcripts[i].segments`。
 *
 * 组音频来自 `npm run fetch:bfb:audio` 的缓存；没有缓存的卷（音频来自资料包或
 * B 站）直接跳过 —— 它们的原文没有时间信息，点了也没法跳。
 *
 * 用法：
 *   node scripts/import-listening-timestamps.mjs            # 预演
 *   node scripts/import-listening-timestamps.mjs --write    # 写回 data/seed/papers.json
 *   node scripts/import-listening-timestamps.mjs --paper cet6-2024-06-set-01
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const SEED = path.join(ROOT, 'data', 'seed', 'papers.json')
const BANK = path.join(ROOT, 'data', 'source', 'online-bank', 'cet_listening_bank.js')
const CACHE = path.join(ROOT, '.tmp', 'bfb-audio')
const write = process.argv.includes('--write')
const onlyIndex = process.argv.indexOf('--paper')
const only = onlyIndex > -1 ? process.argv[onlyIndex + 1] : null

const loadBank = () => {
  const text = fs.readFileSync(BANK, 'utf8')
  const sandbox = {}
  new Function('exports', text.replace(/const\s+CET_LISTENING_BANK\s*=/, 'exports.BANK ='))(sandbox)
  return sandbox.BANK
}

const paperIdOf = (set) =>
  `${set.type === '四级' ? 'cet4' : 'cet6'}-${set.year}-${String(set.month).padStart(2, '0')}-set-${String(set.setNum).padStart(2, '0')}`

const probeMs = (file) => {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], {
    encoding: 'utf8',
  })
  return Math.round(Number.parseFloat(out.trim()) * 1000)
}

const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const bank = loadBank()
const setById = new Map(bank.map((set) => [paperIdOf(set), set]))

let updated = 0
let skipped = 0
let sentences = 0
const problems = []

for (const paper of papers) {
  if (only && paper.id !== only) continue
  const section = (paper.sections || []).find((item) => item.type === 'listening')
  if (!section) continue
  const set = setById.get(paper.id)
  const groups = (set?.groups || []).filter((group) => group.audio && Array.isArray(group.transcript) && group.transcript.length)
  if (!groups.length) {
    skipped += 1
    continue
  }
  const dir = path.join(CACHE, paper.id)
  if (!fs.existsSync(dir)) {
    skipped += 1
    problems.push(`${paper.id} 无组音频缓存`)
    continue
  }

  const transcripts = section.meta?.transcripts ?? []
  if (transcripts.length !== groups.length) {
    problems.push(`${paper.id} 组数不一致（原文 ${transcripts.length} / 题库 ${groups.length}）`)
    skipped += 1
    continue
  }

  let offset = 0
  const next = []
  let mismatch = false
  for (const [index, group] of groups.entries()) {
    const file = path.join(dir, `${String(index + 1).padStart(2, '0')}.mp3`)
    if (!fs.existsSync(file)) {
      problems.push(`${paper.id} 缺第 ${index + 1} 组音频文件`)
      mismatch = true
      break
    }
    const duration = probeMs(file)
    const segments = group.transcript
      .map((line) => ({
        t0: offset + Math.round(Number(line.t0 ?? 0) * 1000),
        t1: offset + Math.round(Number(line.t1 ?? line.t0 ?? 0) * 1000),
        en: String(line.en ?? '').trim(),
        zh: String(line.zh ?? '').trim(),
      }))
      .filter((line) => line.en)
    next.push({
      ...transcripts[index],
      startMs: offset,
      endMs: offset + duration,
      segments,
    })
    sentences += segments.length
    offset += duration
  }
  if (mismatch) {
    skipped += 1
    continue
  }

  const totalMs = section.meta?.durationMs ?? null
  if (totalMs && Math.abs(offset - totalMs) > 3000) {
    problems.push(`${paper.id} 组时长合计 ${Math.round(offset / 1000)}s 与整卷 ${Math.round(totalMs / 1000)}s 差得多`)
  }

  section.meta = { ...(section.meta ?? {}), transcripts: next }
  updated += 1
}

console.log(`补时间戳：${updated} 套，跳过 ${skipped} 套，句子 ${sentences} 条`)
for (const problem of problems.slice(0, 10)) console.log('  ·', problem)
if (problems.length > 10) console.log(`  · …共 ${problems.length} 条问题`)

if (write && updated) {
  fs.copyFileSync(SEED, `${SEED}.bak-before-timestamps`)
  fs.writeFileSync(SEED, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log(`写回 ${path.relative(ROOT, SEED)}`)
}
