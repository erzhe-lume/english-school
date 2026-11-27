/**
 * 备份 SQLite 主库。
 *
 * 不能直接 copy 文件：库开着 WAL，直接复制可能拿到「一半事务」的状态。
 * better-sqlite3 的 backup() 走 SQLite 在线备份 API，能拿到一致快照。
 *
 * 用法：
 *   node scripts/backup-db.mjs                 # 备到 backups/，保留最近 7 份
 *   node scripts/backup-db.mjs --keep=14
 *   node scripts/backup-db.mjs --dir=D:/bak    # 备到别处（推荐外盘或网盘同步目录）
 *   node scripts/backup-db.mjs --list          # 只看现有备份
 */
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const ROOT = path.resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const item = args.find((value) => value.startsWith(`--${name}=`))
  return item ? item.slice(name.length + 3) : fallback
}
const keep = Math.max(1, Number(argOf('keep', '7')) || 7)
const backupDir = path.resolve(ROOT, argOf('dir', 'backups'))
const listOnly = args.includes('--list')

const dbPath = path.resolve(ROOT, process.env.DB_PATH || 'server/data/app.db')

function stamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  )
}

function existingBackups() {
  if (!fs.existsSync(backupDir)) return []
  return fs
    .readdirSync(backupDir)
    .filter((name) => /^app-\d{8}-\d{6}\.db$/.test(name))
    .map((name) => {
      const full = path.join(backupDir, name)
      const stat = fs.statSync(full)
      return { name, full, mtime: stat.mtimeMs, size: stat.size }
    })
    .sort((left, right) => right.mtime - left.mtime)
}

async function main() {
  if (!fs.existsSync(dbPath)) {
    console.error(`找不到数据库：${dbPath}`)
    process.exitCode = 1
    return
  }
  if (listOnly) {
    const items = existingBackups()
    if (!items.length) {
      console.log(`还没有备份（目录 ${backupDir}）`)
      return
    }
    for (const item of items) {
      console.log(`${item.name}  ${(item.size / 1024 / 1024).toFixed(1)}MB  ${new Date(item.mtime).toLocaleString('zh-CN')}`)
    }
    return
  }

  fs.mkdirSync(backupDir, { recursive: true })
  const target = path.join(backupDir, `app-${stamp()}.db`)
  const db = new Database(dbPath, { readonly: true })
  try {
    await db.backup(target)
  } finally {
    db.close()
  }
  const sizeMb = (fs.statSync(target).size / 1024 / 1024).toFixed(1)
  console.log(`备份完成：${target}（${sizeMb}MB）`)

  const items = existingBackups()
  for (const stale of items.slice(keep)) {
    fs.rmSync(stale.full, { force: true })
    console.log(`清理旧备份：${stale.name}`)
  }
  console.log(`当前保留 ${Math.min(items.length, keep)} 份（上限 ${keep}，目录 ${backupDir}）`)
}

await main()
