/**
 * 健康检查数据。上线之后最想知道的是「库还在不在、音频挂没挂」，
 * 而不是收到一个永远为 true 的 {ok:true}。
 * 计数走 60 秒缓存：健康检查会被探针高频调用，不该每次都全表 COUNT。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { db } from './db'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')

let cachedAt = 0
let cachedCounts: Record<string, number> = {}

/** 1.3 GB 的音频目录每次健康检查都 readdir + stat 一遍太贵（探针几秒一次），也缓存 60 秒。 */
let audioCachedAt = 0
let audioCached: { exists: boolean; files: number; bytes: number } = { exists: false, files: 0, bytes: 0 }

function safeCount(sql: string): number {
  try {
    const row = db.prepare(sql).get() as { n: number } | undefined
    return row?.n ?? 0
  } catch {
    return -1
  }
}

function counts(): Record<string, number> {
  if (Date.now() - cachedAt < 60_000) return cachedCounts
  cachedCounts = {
    papers: safeCount('SELECT COUNT(*) AS n FROM papers'),
    questions: safeCount('SELECT COUNT(*) AS n FROM questions'),
    words: safeCount('SELECT COUNT(*) AS n FROM words'),
    systemWordbooks: safeCount('SELECT COUNT(*) AS n FROM system_wordbooks'),
    attempts: safeCount('SELECT COUNT(*) AS n FROM attempts'),
    users: safeCount('SELECT COUNT(*) AS n FROM users'),
    // 解析覆盖：客观题里有多少带「为什么」、多少带「定位句」、多少是自动匹配
    withWhy: safeCount(
      "SELECT COUNT(*) AS n FROM questions WHERE json_extract(explanation_json, '$.why') IS NOT NULL AND json_extract(explanation_json, '$.why') <> ''",
    ),
    withLocate: safeCount(
      "SELECT COUNT(*) AS n FROM questions WHERE json_extract(explanation_json, '$.locate') IS NOT NULL AND json_extract(explanation_json, '$.locate') <> ''",
    ),
    autoLocate: safeCount("SELECT COUNT(*) AS n FROM questions WHERE json_extract(explanation_json, '$.auto') = 1"),
  }
  cachedAt = Date.now()
  return cachedCounts
}

function dbInfo() {
  const file = path.resolve(ROOT, process.env.DB_PATH || 'server/data/app.db')
  let sizeBytes = 0
  let walBytes = 0
  try {
    sizeBytes = fs.statSync(file).size
  } catch {
    sizeBytes = 0
  }
  try {
    walBytes = fs.statSync(`${file}-wal`).size
  } catch {
    walBytes = 0
  }
  let readable = true
  try {
    db.prepare('SELECT 1').get()
  } catch {
    readable = false
  }
  // 不返回绝对路径：/api/health 在线上是公开接口，暴露 /srv/the-line 这种目录
  // 等于给扫描器递路线图。要排查目录就 SSH 上去看。
  return { sizeBytes, walBytes, readable }
}

function audioInfo() {
  if (Date.now() - audioCachedAt < 60_000) return audioCached
  // 与 server/index.ts 保持同一口径：环境变量优先，否则项目内 data/audio。
  // 不要再回退到某台机器的外盘路径——监控会照着这个目录报数，回退到错目录等于报错数。
  const dir = path.resolve(process.env.AUDIO_DIR || path.join(ROOT, 'data/audio'))
  let files = 0
  let bytes = 0
  let exists = false
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
    exists = true
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.mp3')) continue
      files += 1
      try {
        bytes += fs.statSync(path.join(dir, entry.name)).size
      } catch {
        /* 读不到就算 0，别让健康检查挂掉 */
      }
    }
  } catch {
    exists = false
  }
  audioCached = { exists, files, bytes }
  audioCachedAt = Date.now()
  return audioCached
}

export function healthSnapshot(version: string) {
  const dbState = dbInfo()
  return {
    ok: dbState.readable,
    service: 'english-school-api',
    version,
    uptimeSeconds: Math.round(process.uptime()),
    db: { ...dbState, counts: counts() },
    audio: audioInfo(),
    memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
  }
}
