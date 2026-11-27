#!/usr/bin/env node
/**
 * import-audio.mjs —— 把「六级真题资料包」里命名混乱的听力 mp3，整理成 data/audio 下的规范资产
 *
 * 干什么：
 *   1. 递归扫描 SOURCE_ROOT（含大写 .MP3），从文件名/父目录名解析 (year, month, 套号)；
 *   2. 映射成规范名 cet6-YYYY-MM-set-0N.mp3（2026-06 那一套在库里是特例 2026-06-set-01.mp3）；
 *   3. 只复制「目标清单」里真实存在的 paper 所需文件（目标清单由 .tmp/audio-targets.json 给出，
 *      该文件从 server/data/app.db 的 sections.audio_file 生成）；
 *   4. 已存在的同名文件一律跳过、绝不覆盖 → 天然幂等，可以随便重复跑；
 *   5. 产出 .tmp/audio-manifest.json（copied / skipped / extendable）。
 *
 * 用法：
 *   node scripts/import-audio.mjs --dry-run              # 只打印计划，不写盘
 *   node scripts/import-audio.mjs                        # 真复制
 *   node scripts/import-audio.mjs --all                  # 忽略目标清单，把能解析的全部复制
 *   SOURCE_ROOT="D:\path\资料包" DEST=data/audio node scripts/import-audio.mjs
 *   node scripts/import-audio.mjs --targets=.tmp/audio-targets.json --manifest=.tmp/audio-manifest.json
 *
 * 可选参数：--src-root= --dest= --targets= --manifest= --min-mb=1 --all --dry-run --quiet --help
 * 环境变量：SOURCE_ROOT / DEST(或 AUDIO_DEST) / TARGETS_FILE / MANIFEST_FILE
 * 依赖：只用 node:fs / node:path / node:url，无任何第三方包。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(HERE, '..')

// 资料包不在仓库里：优先读 AUDIO_SOURCE / PACK_ROOT，未设置才退回开发机路径
const DEFAULTS = {
  srcRoot:
    process.env.AUDIO_SOURCE ||
    process.env.PACK_ROOT ||
    'D:\\dsh-work\\quark-dl\\英语四六级资料合集（2026年最新）',
  dest: path.join(PROJECT_ROOT, 'data', 'audio'),
  targets: path.join(PROJECT_ROOT, '.tmp', 'audio-targets.json'),
  manifest: path.join(PROJECT_ROOT, '.tmp', 'audio-manifest.json'),
}

/* ══════════════════════════════════════════════════════════════════
 * 0. 参数
 * ══════════════════════════════════════════════════════════════════ */

const HELP = `import-audio.mjs —— 六级听力 mp3 → data/audio 规范命名

  --dry-run            只打印计划，不复制、不写 manifest
  --all                忽略目标清单，复制所有能解析的六级音频
  --src-root=<dir>     资料包根目录（默认 $SOURCE_ROOT 或内置默认值）
  --dest=<dir>         目标目录（默认 data/audio）
  --targets=<file>     目标清单 JSON（默认 .tmp/audio-targets.json）
  --manifest=<file>    产出清单 JSON（默认 .tmp/audio-manifest.json）
  --min-mb=<n>         小于该体积视为残缺并跳过（默认 1）
  --quiet              只输出最终摘要
`

function parseArgs(argv) {
  const o = { dryRun: false, all: false, quiet: false, minMB: 1 }
  for (const raw of argv) {
    const a = raw.trim()
    if (!a) continue
    if (a === '--dry-run') o.dryRun = true
    else if (a === '--all') o.all = true
    else if (a === '--quiet') o.quiet = true
    else if (a === '--help' || a === '-h') o.help = true
    else if (a.startsWith('--src-root=')) o.srcRoot = a.slice('--src-root='.length)
    else if (a.startsWith('--dest=')) o.dest = a.slice('--dest='.length)
    else if (a.startsWith('--targets=')) o.targets = a.slice('--targets='.length)
    else if (a.startsWith('--manifest=')) o.manifest = a.slice('--manifest='.length)
    else if (a.startsWith('--min-mb=')) {
      const n = Number(a.slice('--min-mb='.length))
      if (!Number.isFinite(n) || n < 0) throw new Error(`--min-mb 取值非法: ${a}`)
      o.minMB = n
    } else throw new Error(`未知参数: ${a}（--help 看用法）`)
  }
  const env = process.env
  const pick = (v, ...cands) => {
    for (const c of [v, ...cands]) if (c != null && c !== '') return c
    return undefined
  }
  const abs = (p) => (path.isAbsolute(p) ? path.normalize(p) : path.resolve(PROJECT_ROOT, p))
  o.srcRoot = abs(pick(o.srcRoot, env.SOURCE_ROOT, DEFAULTS.srcRoot))
  o.dest = abs(pick(o.dest, env.DEST, env.AUDIO_DEST, DEFAULTS.dest))
  o.targets = abs(pick(o.targets, env.TARGETS_FILE, DEFAULTS.targets))
  o.manifest = abs(pick(o.manifest, env.MANIFEST_FILE, DEFAULTS.manifest))
  return o
}

/* ══════════════════════════════════════════════════════════════════
 * 1. 文件名解析
 * ══════════════════════════════════════════════════════════════════ */

const CN = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
const toNum = (s) => (/^\d+$/.test(s) ? Number(s) : CN[s] ?? NaN)

/** 去掉【…】【…修订】这类脚注，避免 "【2025.4.17修订】" 里的日期污染解析 */
function cleanName(s) {
  return s
    .replace(/【[^】]*】/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[（(][^）)]*修订[^）)]*[）)]/g, ' ')
}

/** 依次尝试：2024年6月 / 2025年12年(笔误) / 2022.12 / CET6_202406 / 202406（ */
const DATE_PATTERNS = [
  /(20\d{2})\s*年\s*(\d{1,2})\s*月/g,
  /(20\d{2})\s*年\s*(\d{1,2})\s*年/g,
  /(20\d{2})\s*[.\-_/]\s*(\d{1,2})(?!\d)/g,
  /CET\s*[46]?\s*[_-]?\s*(20\d{2})(\d{2})/gi,
  /(20\d{2})(\d{2})\s*[（(]/g,
]

function parseDate(raw) {
  const s = cleanName(raw)
  for (const re of DATE_PATTERNS) {
    for (const m of s.matchAll(new RegExp(re.source, re.flags))) {
      const year = Number(m[1])
      const month = Number(m[2])
      if (year >= 2010 && year <= 2035 && month >= 1 && month <= 12) return { year, month }
    }
  }
  return null
}

/** 全1套 / 3套相同 → all；第1套 / （第一套） / set-2 → one */
function parseSets(raw) {
  const s = cleanName(raw)
  let m
  if ((m = s.match(/(?:全|共)\s*([1-9一二三四五六七八九十])\s*套/))) {
    return { kind: 'all', count: Math.max(1, toNum(m[1]) || 1) }
  }
  if ((m = s.match(/([1-9一二三四五六七八九十])\s*套\s*相同/))) {
    return { kind: 'all', count: Math.max(1, toNum(m[1]) || 1) }
  }
  if ((m = s.match(/第\s*([1-9一二三四五六七八九])\s*套/))) {
    return { kind: 'one', sets: [toNum(m[1])] }
  }
  if ((m = s.match(/[（(]\s*([1-9一二三四五六七八九])\s*套\s*[)）]/))) {
    return { kind: 'one', sets: [toNum(m[1])] }
  }
  if ((m = s.match(/(?:^|[^0-9a-z])set\s*[-_]?0?([1-9])/i))) {
    return { kind: 'one', sets: [Number(m[1])] }
  }
  return null
}

const RANGE_DIR = /\b20\d{2}\s*[-~—至]\s*20\d{2}\b/ // "2016-2025.12六级听力音频" 这种区间目录不作日期来源

/** 从「文件名 → 最近可解析的父目录」里找 (year, month) */
function resolveDate(absPath) {
  const parts = []
  let cur = absPath
  const nameNoExt = path.basename(absPath, path.extname(absPath))
  parts.push({ text: nameNoExt, from: 'filename' })
  cur = path.dirname(cur)
  for (let i = 0; i < 5; i += 1) {
    const base = path.basename(cur)
    if (!base || /^[A-Za-z]:$/.test(base)) break
    if (!RANGE_DIR.test(base)) parts.push({ text: base, from: 'dir' })
    const up = path.dirname(cur)
    if (up === cur) break
    cur = up
  }
  for (const p of parts) {
    const d = parseDate(p.text)
    if (d) return { ...d, from: p.from, token: p.text }
  }
  return null
}

/* ══════════════════════════════════════════════════════════════════
 * 2. 扫描 + 归类
 * ══════════════════════════════════════════════════════════════════ */

function walkMp3(dir, out = []) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walkMp3(p, out)
    else if (e.isFile() && /\.mp3$/i.test(e.name)) out.push(p)
  }
  return out
}

// 注意：「四六级」是合集名，里面含子串「六级」，判定前先把它抹掉，否则四级文件会混进来
const stripMixed = (rel) => rel.replace(/四六级|四、六级|四级六级/g, '\u0000')
const isCet4 = (rel) => {
  const s = stripMixed(rel)
  return /四级/.test(s) || /CET\s*[_-]?4(?![0-9])/i.test(s)
}
const isCet6 = (rel) => {
  const s = stripMixed(rel)
  return /六级/.test(s) || /CET\s*[_-]?6(?![0-9])/i.test(s)
}

/**
 * 优先级越小越优先：
 *   0 = 03、听力音频 / 04、听力音频 目录
 *   1 = 该期真题目录自带的听力子目录（如 "2024年6月六级真题-听力"）
 *   2 = 其他位置
 *   3 = 专项目录 2016-2025.12六级听力音频（文件名最规整，但按要求排在后面）
 *   +10 = "（最新）" 这类重复副本目录
 */
function scorePath(absPath) {
  const segs = absPath.split(/[\\/]/)
  let score = 2
  if (segs.some((s) => /^0\d\s*[、._-]?\s*听力音频$/.test(s))) score = 0
  else if (segs.some((s) => /真题[-_]?听力$|听力音频$|听力$/.test(s))) score = 1
  if (/2016-2025\.12六级听力音频/.test(absPath)) score = Math.max(score, 3)
  if (/（最新）/.test(absPath)) score += 10
  return score
}

const pad2 = (n) => String(n).padStart(2, '0')
const keyOf = (year, month, setNo) => `${year}-${pad2(month)}-${pad2(setNo)}`
const canonicalName = (year, month, setNo) => `cet6-${year}-${pad2(month)}-set-${pad2(setNo)}.mp3`

/** 扫描结果：{ groups: Map<key, cand[]>, anomalies: [] } */
function collect(opts) {
  const files = walkMp3(opts.srcRoot)
  const groups = new Map()
  const skipped = []
  let cet4Count = 0

  for (const abs of files) {
    const rel = path.relative(opts.srcRoot, abs)
    if (isCet4(rel) && !isCet6(rel)) {
      cet4Count += 1
      continue
    }
    if (!isCet6(rel)) {
      skipped.push({ reason: 'not-cet6', srcPath: abs })
      continue
    }

    const base = path.basename(abs, path.extname(abs))
    const date = resolveDate(abs)
    if (!date) {
      skipped.push({ reason: 'unparsed-date', srcPath: abs })
      continue
    }
    // 套号可能在文件名里，也可能在近邻目录名里（如 "2024年6月六级真题-听力"）
    let sets = parseSets(base)
    if (!sets) sets = parseSets(path.basename(path.dirname(abs)))
    if (!sets) {
      skipped.push({ reason: 'unparsed-set', srcPath: abs, note: base })
      continue
    }

    const size = fs.statSync(abs).size
    const setNos = sets.kind === 'all' ? Array.from({ length: sets.count }, (_, i) => i + 1) : sets.sets

    for (const setNo of setNos) {
      const key = keyOf(date.year, date.month, setNo)
      const cand = {
        key,
        year: date.year,
        month: date.month,
        setNo,
        srcPath: abs,
        size,
        score: scorePath(abs),
        multiSet: sets.kind === 'all',
        dateFrom: date.from,
      }
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(cand)
    }
  }

  for (const list of groups.values()) list.sort((a, b) => a.score - b.score || b.size - a.size)
  return { groups, skipped, cet4Count, totalFiles: files.length }
}

/** 同一 key 有多份时选一份：先按目录优先级，再防「同名不同码率」的坑 */
function pickBest(list) {
  const best = list[0]
  const maxSize = Math.max(...list.map((c) => c.size))
  let chosen = best
  let note
  // 首选源若比同 key 最大的一份小 1/3 以上（典型：主目录 64kbps 版 vs 专项 128kbps 版），
  // 换成大的那份，保证听力素材音质/时长完整。
  if (best.size * 1.5 <= maxSize) {
    const alt = list.filter((c) => c.size === maxSize)[0]
    chosen = alt
    note = `preferred(${(best.size / 1048576).toFixed(2)}MB, score=${best.score}) < 2/3 of alternate(${(alt.size / 1048576).toFixed(2)}MB, score=${alt.score}); used the larger file`
  }
  const smaller = list
    .filter((c) => c !== chosen && c.size < chosen.size)
    .map((c) => ({ srcPath: c.srcPath, sizeMB: +(c.size / 1048576).toFixed(2), reason: 'superseded-by-better-source' }))
  return { chosen, note, superseded: smaller }
}

/* ══════════════════════════════════════════════════════════════════
 * 3. 目标清单
 * ══════════════════════════════════════════════════════════════════ */

const NAME_RE = /^(?:cet6-)?(20\d{2})-(\d{2})-set-(\d{2})\.mp3$/i

function parseAudioFileName(name) {
  const m = String(name).match(NAME_RE)
  if (!m) return null
  return { year: Number(m[1]), month: Number(m[2]), setNo: Number(m[3]) }
}

/** 读上一版清单里已记录过的复制结果（用于累加，避免重复跑把映射冲掉） */
function readPrevCopied(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    return Array.isArray(j.copied) ? j.copied : []
  } catch {
    return []
  }
}

function loadTargets(opts) {  if (!fs.existsSync(opts.targets)) return null
  const raw = JSON.parse(fs.readFileSync(opts.targets, 'utf8').replace(/^\uFEFF/, ''))
  const list = Array.isArray(raw) ? raw : raw.targets || []
  const out = []
  for (const item of list) {
    const audioFile = typeof item === 'string' ? item : item.audioFile
    if (!audioFile) continue
    const parsed = parseAudioFileName(audioFile)
    out.push({
      audioFile,
      paperId: (typeof item === 'object' && item.paperId) || null,
      ...(parsed || {}),
    })
  }
  return out
}

/* ══════════════════════════════════════════════════════════════════
 * 4. 主流程
 * ══════════════════════════════════════════════════════════════════ */

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    process.stdout.write(HELP)
    return
  }
  if (!fs.existsSync(opts.srcRoot)) throw new Error(`资料包目录不存在: ${opts.srcRoot}`)

  const targets = opts.all ? null : loadTargets(opts)
  if (!opts.all && !targets) {
    throw new Error(
      `缺少目标清单 ${opts.targets}\n` +
        `  它应当是从库导出的 sections.audio_file 列表；先用 --all 或提供 --targets=<file>。`,
    )
  }
  if (!opts.quiet) console.log(`[scan] ${opts.srcRoot}`)
  const { groups, skipped, cet4Count, totalFiles } = collect(opts)
  if (!opts.quiet) console.log(`[scan] mp3 总数 ${totalFiles}，六级候选 key ${groups.size} 个`)

  const copied = []
  const skippedAll = [...skipped]
  const extendable = []
  const targetKeys = new Set()
  /** key -> 该 key 需要落盘的所有文件名（2026-06 这种一个 key 两个名字的情况都保留） */
  const targetsByKey = new Map()

  if (targets) {
    for (const t of targets) {
      if (!t.year) {
        skippedAll.push({ reason: 'target-unparsed', audioFile: t.audioFile, srcPath: null })
        continue
      }
      const key = keyOf(t.year, t.month, t.setNo)
      targetKeys.add(key)
      if (!targetsByKey.has(key)) targetsByKey.set(key, [])
      const bucket = targetsByKey.get(key)
      if (!bucket.some((b) => b.audioFile === t.audioFile)) bucket.push(t)
    }
  }

  const keys = [...groups.keys()].sort()
  const plan = []
  for (const key of keys) {
    const list = groups.get(key)
    const { chosen, note, superseded } = pickBest(list)
    const want = targetKeys.size > 0 ? targetKeys.has(key) : true
    if (!want) {
      extendable.push({
        year: chosen.year,
        month: chosen.month,
        setNo: chosen.setNo,
        srcPath: chosen.srcPath,
        sizeMB: +(chosen.size / 1048576).toFixed(1),
      })
      continue
    }
    plan.push({ key, chosen, note, superseded })
  }

  // 目标里存在、但源里根本没解析出来的
  if (targets) {
    for (const t of targets) {
      if (!t.year) continue
      const key = keyOf(t.year, t.month, t.setNo)
      if (!groups.has(key)) {
        skippedAll.push({ reason: 'no-source', audioFile: t.audioFile, paperId: t.paperId, srcPath: null })
      }
    }
  }

  fs.mkdirSync(opts.dest, { recursive: true })
  const minBytes = opts.minMB * 1048576

  const doCopy = (chosen, audioFile, paperId, extra = {}) => {
    if (chosen.size < minBytes) {
      skippedAll.push({
        reason: `truncated < ${opts.minMB}MB`,
        srcPath: chosen.srcPath,
        audioFile,
        sizeMB: +(chosen.size / 1048576).toFixed(3),
      })
      return
    }
    const destPath = path.join(opts.dest, audioFile)
    if (fs.existsSync(destPath)) {
      const existing = fs.statSync(destPath).size
      const same = existing === chosen.size
      skippedAll.push({
        reason: same ? 'exists (identical size)' : `exists (different size: ${(existing / 1048576).toFixed(2)}MB)`,
        srcPath: chosen.srcPath,
        destPath,
        audioFile,
      })
      return
    }
    if (opts.dryRun) {
      copied.push({
        audioFile,
        paperId,
        srcPath: chosen.srcPath,
        sizeMB: +(chosen.size / 1048576).toFixed(1),
        ...(extra.note ? { note: extra.note } : {}),
                dryRun: true,
      })
      return
    }
    fs.copyFileSync(chosen.srcPath, destPath)
    const got = fs.statSync(destPath).size
    if (got !== chosen.size) throw new Error(`复制后体积不一致: ${destPath} ${got} != ${chosen.size}`)
    copied.push({
      audioFile,
      paperId,
      srcPath: chosen.srcPath,
      sizeMB: +(chosen.size / 1048576).toFixed(1),
      bytes: chosen.size,
      importedAt: new Date().toISOString(),
      ...(extra.note ? { note: extra.note } : {}),
          })
  }

  for (const item of plan) {
    const bucket = targetsByKey.get(item.key) || []
    const names = bucket.length
      ? bucket.map((t) => ({ audioFile: t.audioFile, paperId: t.paperId || `cet6-${item.key}` }))
      : [{ audioFile: canonicalName(item.chosen.year, item.chosen.month, item.chosen.setNo), paperId: `cet6-${item.key}` }]
    for (const n of names) {
      doCopy(item.chosen, n.audioFile, n.paperId, { note: item.note })
    }
    for (const s of item.superseded) {
      skippedAll.push({ ...s, audioFile: names.map((n) => n.audioFile).join(','), destPath: null })
    }
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    dryRun: opts.dryRun,
    sourceRoot: opts.srcRoot,
    dest: opts.dest,
    targetsFile: opts.all ? null : opts.targets,
    copied: [],
    skipped: skippedAll.sort((a, b) => String(a.reason).localeCompare(String(b.reason))),
    extendable: extendable.sort((a, b) => a.year - b.year || a.month - b.month || a.setNo - b.setNo),
    stats: {},
  }

  // 清单是累加的：重复跑时保留此前那次真实复制留下的记录（只要目标文件还在），
  // 这样 "copied=0 的第二遍" 不会把映射表冲掉。
  const prevCopied = opts.dryRun ? [] : readPrevCopied(opts.manifest)
  const justCopied = new Set(copied.map((c) => c.audioFile))
  const carried = prevCopied.filter((c) => !justCopied.has(c.audioFile) && fs.existsSync(path.join(opts.dest, c.audioFile)))
  manifest.copied = [...carried, ...copied].sort((a, b) => String(a.audioFile).localeCompare(String(b.audioFile)))

  Object.assign(manifest.stats, {
    sourceMp3Total: totalFiles,
    cet4Ignored: cet4Count,
    keysWithSource: groups.size,
    requestedTargets: targets ? targets.length : null,
    copiedTotal: manifest.copied.length,
    copiedThisRun: copied.length,
    skipped: skippedAll.length,
    extendable: extendable.length,
    copiedMB: +manifest.copied.reduce((s, c) => s + (c.sizeMB || 0), 0).toFixed(1),
    extendableMB: +extendable.reduce((s, c) => s + c.sizeMB, 0).toFixed(1),
  })

  if (!opts.dryRun) {
    fs.mkdirSync(path.dirname(opts.manifest), { recursive: true })
    fs.writeFileSync(opts.manifest, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  }

  if (!opts.quiet) {
    console.log('\n复制计划 / 结果：')
    for (const c of copied) {
      console.log(
        `  ${opts.dryRun ? 'DRY ' : 'OK  '} ${c.audioFile}  <= ${path.basename(c.srcPath)}  ${c.sizeMB}MB` +
          (c.note ? `\n        note: ${c.note}` : ''),
      )
    }
    if (skippedAll.length) {
      console.log('\n跳过：')
      for (const s of skippedAll) console.log(`  - [${s.reason}] ${s.srcPath || s.audioFile || ''}`)
    }
    if (extendable.length) {
      console.log(`\n可扩展（库中无对应 paper）：${extendable.length} 个 / ${manifest.stats.extendableMB}MB`)
      for (const e of extendable) {
        console.log(`  + ${e.year}-${pad2(e.month)} set-${pad2(e.setNo)}  ${e.sizeMB}MB  ${path.basename(e.srcPath)}`)
      }
    }
  }
  console.log(
    `\n[${opts.dryRun ? 'dry-run' : 'done'}] copiedThisRun=${copied.length} inManifest=${manifest.stats.copiedTotal} ` +
      `skipped=${skippedAll.length} extendable=${extendable.length} deptMB=${manifest.stats.copiedMB}` +
      (opts.dryRun ? '  (未写盘)' : `  manifest=${opts.manifest}`),
  )
}

try {
  main()
} catch (err) {
  console.error('[import-audio] ' + (err && err.message ? err.message : err))
  process.exitCode = 1
}
