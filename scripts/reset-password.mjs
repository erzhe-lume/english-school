#!/usr/bin/env node
/**
 * 忘记密码的兜底工具。
 *
 * 本地部署没有邮件找回，唯一的出路以前是清库 —— 代价太大：错题、复习进度、批注全没了。
 * 这个脚本只改一行 password_hash，其他数据一概不碰。
 *
 * 用法：
 *   npm run reset:password -- --list-users
 *   npm run reset:password -- --email me@example.com            # 生成随机密码并打印
 *   npm run reset:password -- --email me@example.com --password 'NewPass123'
 *
 * 注意：脚本直接读写数据库文件，服务可以开着（WAL 模式支持并发写），
 * 但重置后对方已经登录的会话仍然有效 —— 想让旧会话立刻失效，重启一次服务并更换 JWT_SECRET。
 */
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import bcrypt from 'bcryptjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = process.env.DB_PATH || path.join(here, '..', 'server', 'data', 'app.db')

function parseArgs(argv) {
  const args = { listUsers: false, email: '', password: '', db: DB_PATH }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--list-users') args.listUsers = true
    else if (token === '--email') args.email = (argv[++i] || '').trim()
    else if (token === '--password') args.password = argv[++i] || ''
    else if (token === '--db') args.db = argv[++i] || DB_PATH
    else if (token === '--help' || token === '-h') args.help = true
    else throw new Error(`看不懂这个参数：${token}`)
  }
  return args
}

function randomPassword() {
  // 去掉容易看错的 0/O/1/l/I，12 位足够本地用
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < 12; i += 1) out += alphabet[crypto.randomInt(alphabet.length)]
  return out
}

const USAGE = `用法：
  node scripts/reset-password.mjs --list-users
  node scripts/reset-password.mjs --email <邮箱>                 生成随机密码
  node scripts/reset-password.mjs --email <邮箱> --password <新密码>
可选：--db <数据库路径>（默认 server/data/app.db）`

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log(USAGE)
    return
  }

  const db = new Database(args.db)
  db.pragma('journal_mode = WAL')

  const users = db
    .prepare(
      `SELECT id, email, nickname, is_guest, password_hash, created_at
       FROM users
       WHERE email IS NOT NULL
       ORDER BY created_at ASC`,
    )
    .all()

  if (args.listUsers) {
    if (users.length === 0) {
      console.log('库里还没有注册账号（只有游客）。')
      return
    }
    console.log(`共 ${users.length} 个注册账号：`)
    for (const row of users) {
      const pw = row.password_hash ? '已设密码' : '无密码'
      console.log(`  ${row.email}  ·  ${row.nickname}  ·  ${pw}  ·  注册于 ${row.created_at}`)
    }
    return
  }

  if (!args.email) {
    console.error('缺少 --email。先跑 --list-users 看看有哪些账号。\n')
    console.error(USAGE)
    process.exitCode = 1
    return
  }

  const target = users.find((row) => (row.email || '').toLowerCase() === args.email.toLowerCase())
  if (!target) {
    console.error(`没有这个邮箱：${args.email}`)
    console.error(`现有账号：${users.map((row) => row.email).join(' / ') || '（无）'}`)
    process.exitCode = 1
    return
  }

  const password = args.password || randomPassword()
  if (password.length < 8) {
    console.error('密码至少 8 位（与注册接口的校验保持一致）。')
    process.exitCode = 1
    return
  }

  // 与 server/auth.ts 保持一致：bcryptjs、cost 10
  const hash = bcrypt.hashSync(password, 10)
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, target.id)
  console.log(`已重置 ${target.email} 的密码。`)
  if (!args.password) console.log(`新密码：${password}`)
  console.log('已登录的会话仍然有效；要立刻踢下线，重启服务并更换 JWT_SECRET。')
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
