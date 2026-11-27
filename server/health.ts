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
  return { file, sizeBytes, walBytes, readable }
}

function audioInfo() {
  const dir = path.resolve(
    process.env.AUDIO_DIR ||
      (fs.existsSync(path.join(ROOT, 'data/audio')) ? path.join(ROOT, 'data/audio') : 'D:/下载/changku/六级/听力音频'),
  )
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
  return { dir, exists, files, bytes }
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
