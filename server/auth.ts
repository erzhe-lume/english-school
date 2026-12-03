import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { db } from './db'
import { HttpError } from './http'
import type { User } from '../shared/types'

export const SESSION_COOKIE = 'es_session'
const DEV_DEFAULT_SECRET = 'english-school-local-dev-secret'
const SECRET = process.env.JWT_SECRET || DEV_DEFAULT_SECRET
if (process.env.NODE_ENV === 'production') {
  // 只拦「缺失」和「change-me」是不够的：代码里的开发默认值同样能被猜中，
  // 用它签出来的 cookie 可以在生产环境里伪造任意用户。
  const secret = process.env.JWT_SECRET
  if (!secret || secret === 'change-me-in-local' || secret === DEV_DEFAULT_SECRET) {
    throw new Error('生产环境必须设置非默认的 JWT_SECRET（不能用开发默认值）')
  }
  if (secret.length < 24) {
    throw new Error('生产环境的 JWT_SECRET 太短，至少 24 个字符')
  }
}
const MAX_AGE = 30 * 24 * 60 * 60 * 1000

interface UserRow {
  id: string
  email: string | null
  nickname: string
  is_guest: number
  token_version: number
}

function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    nickname: row.nickname,
    isGuest: Boolean(row.is_guest),
  }
}

/** 读当前令牌版本；账号不存在时按 0 处理（新注册的账号就是 0）。 */
function tokenVersionOf(userId: string): number {
  const row = db.prepare('SELECT token_version FROM users WHERE id = ?').get(userId) as
    | { token_version: number }
    | undefined
  return row?.token_version ?? 0
}

export function setSession(res: Response, userId: string) {
  // 把版本号签进 token：只要库里 +1，所有旧 cookie 立刻失效（「退出所有设备」）。
  const token = jwt.sign({ uid: userId, v: tokenVersionOf(userId) }, SECRET, { expiresIn: '30d' })
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === '1',
    maxAge: MAX_AGE,
    path: '/',
  })
}

/**
 * 让这个账号所有已签发的会话失效（改密码、「退出所有设备」时调用）。
 * 返回新版本号，调用方可以据此重新签发当前设备的 cookie。
 */
export function bumpTokenVersion(userId: string): number {
  db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(userId)
  return tokenVersionOf(userId)
}

export function clearSession(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: '/' })
}

export function readSessionUser(req: Request): User | null {
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined
  if (!token) return null
  try {
    const payload = jwt.verify(token, SECRET) as { uid?: string; v?: number }
    if (!payload.uid) return null
    const row = db
      .prepare('SELECT id, email, nickname, is_guest, token_version FROM users WHERE id = ?')
      .get(payload.uid) as UserRow | undefined
    if (!row) return null
    // 升级前签发的 token 没有 v 字段，按 0 处理：只要账号没被 +1 就继续有效。
    if ((payload.v ?? 0) !== row.token_version) return null
    return toUser(row)
  } catch {
    return null
  }
}

export function optionalUser(req: Request, res: Response): User | null {
  const user = readSessionUser(req)
  if (user) res.locals.user = user
  return user
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  const user = optionalUser(req, res)
  if (!user) {
    next(new HttpError(401, 'UNAUTHENTICATED', '请先建立会话'))
    return
  }
  next()
}

export function currentUser(res: Response): User {
  const user = res.locals.user as User | undefined
  if (!user) throw new HttpError(401, 'UNAUTHENTICATED', '请先建立会话')
  return user
}

export function createGuest(): User {
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  db.prepare(
    'INSERT INTO users (id, email, password_hash, nickname, is_guest, created_at) VALUES (?, NULL, NULL, ?, 1, ?)',
  ).run(id, '游客', now)
  return { id, email: null, nickname: '游客', isGuest: true }
}
