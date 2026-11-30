import bcrypt from 'bcryptjs'
import { Router } from 'express'
import { z } from 'zod'
import { db } from '../db'
import {
  bumpTokenVersion,
  clearSession,
  createGuest,
  optionalUser,
  readSessionUser,
  setSession,
} from '../auth'
import { mergeGuestInto } from '../guest-merge'
import { asyncHandler, HttpError } from '../http'
import { authRateLimit, guestRateLimit } from '../rate-limit'
import type { User } from '../../shared/types'

interface UserRow {
  id: string
  email: string | null
  nickname: string
  is_guest: number
}

const registerSchema = z.object({
  email: z.string().trim().email('请输入有效邮箱').max(120),
  password: z.string().min(8, '密码至少 8 位').max(100),
  nickname: z.string().trim().min(1, '请填写昵称').max(20),
})

const loginSchema = z.object({
  email: z.string().trim().email('请输入有效邮箱').max(120),
  password: z.string().min(1, '请输入密码').max(100),
})

function rowToUser(row: UserRow): User {
  return { id: row.id, email: row.email, nickname: row.nickname, isGuest: Boolean(row.is_guest) }
}

export const authRouter = Router()

// 「我是谁」是探针不是受保护资源：未登录返回 200 + user:null，
// 前端据此决定要不要建游客。返回 401 会让每次首屏在控制台留一条红色的失败请求。
authRouter.get('/me', (req, res) => {
  const user = optionalUser(req, res)
  res.json({ user: user ?? null })
})

authRouter.post('/guest', guestRateLimit, (req, res) => {
  const existing = optionalUser(req, res)
  if (existing) {
    res.json({ user: existing })
    return
  }
  const user = createGuest()
  setSession(res, user.id)
  res.status(201).json({ user })
})

authRouter.post(
  '/register',
  authRateLimit,
  asyncHandler(async (req, res) => {
    const input = registerSchema.parse(req.body)
    const email = input.email.toLowerCase()
    const current = readSessionUser(req)
    if (current && !current.isGuest) {
      throw new HttpError(409, 'ALREADY_REGISTERED', '当前账号已注册')
    }
    const existing = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(email) as
      | { id: string }
      | undefined
    if (existing && existing.id !== current?.id) {
      throw new HttpError(409, 'EMAIL_TAKEN', '这个邮箱已经注册过了')
    }

    const passwordHash = await bcrypt.hash(input.password, 10)
    const now = new Date().toISOString()
    let userId: string

    if (current?.isGuest) {
      db.prepare(
        'UPDATE users SET email = ?, password_hash = ?, nickname = ?, is_guest = 0 WHERE id = ?',
      ).run(email, passwordHash, input.nickname, current.id)
      userId = current.id
    } else {
      userId = crypto.randomUUID()
      db.prepare(
        'INSERT INTO users (id, email, password_hash, nickname, is_guest, created_at) VALUES (?, ?, ?, ?, 0, ?)',
      ).run(userId, email, passwordHash, input.nickname, now)
    }

    setSession(res, userId)
    const row = db
      .prepare('SELECT id, email, nickname, is_guest FROM users WHERE id = ?')
      .get(userId) as UserRow
    res.status(201).json({ user: rowToUser(row) })
  }),
)

authRouter.post(
  '/login',
  authRateLimit,
  asyncHandler(async (req, res) => {
    const input = loginSchema.parse(req.body)
    const email = input.email.toLowerCase()
    const row = db
      .prepare('SELECT id, email, nickname, is_guest, password_hash FROM users WHERE lower(email) = ?')
      .get(email) as (UserRow & { password_hash: string | null }) | undefined
    if (!row || !row.password_hash) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确')
    }
    const valid = await bcrypt.compare(input.password, row.password_hash)
    if (!valid) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确')
    }
    // 游客期做过的题、背过的词、写的笔记，登录时并进这个账号。
    const current = readSessionUser(req)
    const merged = current?.isGuest && current.id !== row.id ? mergeGuestInto(current.id, row.id) : null
    setSession(res, row.id)
    res.json({ user: rowToUser(row), merged })
  }),
)

// 「退出所有设备」：把令牌版本 +1，别的设备下次请求就 401。
authRouter.post('/logout-all', (req, res) => {
  const user = readSessionUser(req)
  if (user) bumpTokenVersion(user.id)
  clearSession(res)
  res.status(204).end()
})

authRouter.post('/logout', (_req, res) => {
  clearSession(res)
  res.status(204).end()
})
