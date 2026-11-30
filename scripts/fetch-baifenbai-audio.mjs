#!/usr/bin/env node
/**
 * 从「百分百英语」（baifenbai.xyz）补齐听力音频。
 *
 * 站点把音频按「小节 group」切好，路径写在数据文件的 `audio` 字段里，
 * 前端经 `/media/listening/<路径>` 取（支持 Range）。本脚本逐组合并成一份
 * `<paperId>.mp3` 落到 data/audio/，并写回 seed 的 audioFile。
 *
 * 用法：
 *   node scripts/fetch-baifenbai-audio.mjs --dry-run          # 看要下哪些
 *   node scripts/fetch-baifenbai-audio.mjs --limit 3          # 先试 3 套
 *   node scripts/fetch-baifenbai-audio.mjs --all --apply      # 全量下载并写回 seed
 *   node scripts/fetch-baifenbai-audio.mjs --paper cet4-2020-12-set-01 --force
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SEED = path.join(ROOT, 'data', 'seed', 'papers.json')
const AUDIO_DIR = path.join(ROOT, 'data', 'audio')
const TMP = path.join(ROOT, '.tmp', 'bfb-audio')
const INVENTORY = path.join(AUDIO_DIR, 'inventory.json')
const DATA_DIRS = [path.join(ROOT, '.tmp', 'online-bank'), path.join(ROOT, 'data', 'source', 'online-bank')]
const BASE = 'https://baifenbai.xyz/media/listening/'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(name)
const value = (name, fallback = '') => {
  const index = argv.indexOf(name)
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback
}

const DRY = flag('--dry-run')
const APPLY = flag('--apply')
const FORCE = flag('--force')
const ONLY = value('--paper')
const LIMIT = Number(value('--limit', '0'))

function readListeningBank() {
  for (const dir of DATA_DIRS) {
    const full = path.join(dir, 'cet_listening_bank.js')
    if (!fs.existsSync(full)) continue
    const raw = fs.readFileSync(full, 'utf8')
    return JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1))
  }
  throw new Error('找不到 cet_listening_bank.js：先跑 node scripts/fetch-baifenbai.mjs')
}

function paperIdOf(set) {
  const level = set.type === '四级' ? 'cet4' : 'cet6'
  return `${level}-${set.year}-${String(set.month).padStart(2, '0')}-set-${String(set.setNum).padStart(2, '0')}`
}

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, { encoding: 'utf8', ...options })
  if (result.error) throw result.error
  return result
}

function probeDuration(file) {
  const result = run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
  const seconds = Number(String(result.stdout || '').trim())
  return Number.isFinite(seconds) ? seconds : 0
}

async function download(url, target) {
  const response = await fetch(url, { headers: { 'user-agent': UA, referer: 'https://baifenbai.xyz/' } })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length < 8192) throw new Error(`响应太小（${buffer.length} 字节）`)
  fs.writeFileSync(target, buffer)
  return buffer.length
}

function sha16(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16)
}

function rebuildInventory(extraByFile) {
  const files = fs
    .readdirSync(AUDIO_DIR)
    .filter((name) => /\.mp3$/i.test(name))
    .sort()
  const items = files.map((name) => {
    const full = path.join(AUDIO_DIR, name)
    const stat = fs.statSync(full)
    const extra = extraByFile.get(name) || {}
    return {
      file: name,
      paperId: name.replace(/\.mp3$/i, ''),
      bytes: stat.size,
      sha256: sha16(full),
      ...extra,
    }
  })
  const byHash = new Map()
  for (const item of items) byHash.set(item.sha256, (byHash.get(item.sha256) || 0) + 1)
  const duplicates = [...byHash.entries()].filter(([, n]) => n > 1).map(([hash]) => hash)
  const payload = {
    note: '听力音频清单。文件不入 Git（.gitignore），用 npm run seed:audio / fetch:bili / fetch:bfb:audio 重新获取。',
    count: items.length,
    uniqueCount: items.length - duplicates.length,
    duplicates,
    items,
  }
  fs.writeFileSync(INVENTORY, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return payload
}

const bank = readListeningBank()
const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const byId = new Map(papers.map((paper) => [paper.id, paper]))
const setById = new Map(bank.map((set) => [paperIdOf(set), set]))

const inventory = fs.existsSync(INVENTORY) ? JSON.parse(fs.readFileSync(INVENTORY, 'utf8')) : { items: [] }
const extraByFile = new Map()
for (const item of inventory.items || []) {
  const rest = { ...item }
  delete rest.file
  delete rest.paperId
  delete rest.bytes
  delete rest.sha256
  extraByFile.set(item.file, rest)
}

const queue = []
for (const paper of papers) {
  const section = (paper.sections || []).find((s) => s.type === 'listening')
  if (!section) continue
  if (section.audioFile && !FORCE) continue
  const set = setById.get(paper.id)
  if (!set) continue
  const groups = (set.groups || []).filter((g) => g.audio)
  if (!groups.length) continue
  queue.push({ paper, section, set, groups })
}

if (ONLY) {
  const index = queue.findIndex((entry) => entry.paper.id === ONLY)
  const targeted = queue.filter((entry) => entry.paper.id === ONLY)
  if (!targeted.length) {
    const paper = byId.get(ONLY)
    console.log(`[info] ${ONLY} 不在待办里（${paper ? (paper.sections || []).find((s) => s.type === 'listening')?.audioFile ? '已有音频，加 --force 覆盖' : '没有听力小节' : '种子库里没有这套'}）`)
    process.exit(0)
  }
  queue.splice(0, queue.length, ...targeted)
  void index
}
if (LIMIT > 0) queue.splice(LIMIT)

console.log(`待补音频：${queue.length} 套`)
if (DRY) {
  for (const entry of queue.slice(0, 12)) {
    console.log(`  ${entry.paper.id}  ${entry.groups.length} 组  ${entry.groups[0].audio}`)
  }
  if (queue.length > 12) console.log('  …')
  process.exit(0)
}

fs.mkdirSync(TMP, { recursive: true })
fs.mkdirSync(AUDIO_DIR, { recursive: true })

let done = 0
let failed = 0
let bytes = 0
for (const entry of queue) {
  const { paper, section, groups } = entry
  const workDir = path.join(TMP, paper.id)
  fs.mkdirSync(workDir, { recursive: true })
  const parts = []
  let ok = true
  for (const [index, group] of groups.entries()) {
    const name = `${String(index + 1).padStart(2, '0')}.mp3`
    const target = path.join(workDir, name)
    if (!fs.existsSync(target) || fs.statSync(target).size < 8192) {
      const url = BASE + encodeURIComponent(group.audio)
      try {
        await download(url, target)
      } catch (error) {
        console.log(`[warn] ${paper.id} 第 ${index + 1} 组下载失败：${error.message}`)
        ok = false
        break
      }
    }
    parts.push(target)
  }
  if (!ok) {
    failed += 1
    continue
  }

  const listFile = path.join(workDir, 'list.txt')
  fs.writeFileSync(listFile, parts.map((part) => `file '${part.replace(/'/g, "'\\''")}'`).join('\n'), 'utf8')
  const out = path.join(AUDIO_DIR, `${paper.id}.mp3`)
  const copy = run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', out])
  if (copy.status !== 0) {
    const encode = run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c:a', 'libmp3lame', '-b:a', '128k', out])
    if (encode.status !== 0) {
      console.log(`[warn] ${paper.id} 合并失败：${String(copy.stderr || encode.stderr).slice(0, 200)}`)
      failed += 1
      continue
    }
  }
  const size = fs.statSync(out).size
  const seconds = probeDuration(out)
  bytes += size
  done += 1
  extraByFile.set(`${paper.id}.mp3`, { source: 'group', durationMs: Math.round(seconds * 1000) })
  if (APPLY) section.audioFile = `${paper.id}.mp3`
  console.log(`[ok] ${paper.id}  ${(size / 1024 / 1024).toFixed(1)} MB  ${Math.round(seconds / 60)} 分钟`)
  if (!APPLY) console.log('     （未写回 seed：加 --apply）')
}

if (APPLY && done) {
  fs.writeFileSync(SEED, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log(`已写回 ${path.relative(ROOT, SEED)} 的 audioFile`)
}
const payload = rebuildInventory(extraByFile)
console.log(`完成 ${done} 套、失败 ${failed} 套、新增 ${(bytes / 1024 / 1024).toFixed(1)} MB；清单 ${payload.count} 份 / 不同内容 ${payload.uniqueCount} 份`)
