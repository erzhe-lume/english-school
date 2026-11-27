import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { db } from './db'
import { HttpError } from './http'
import type { User } from '../shared/types'

export const SESSION_COOKIE = 'es_session'
const SECRET = process.env.JWT_SECRET || 'english-school-local-dev-secret'
if (
  process.env.NODE_ENV === 'production' &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'change-me-in-local')
) {
  throw new Error('生产环境必须设置非默认的 JWT_SECRET')
}
const MAX_AGE = 30 * 24 * 60 * 60 * 1000

interface UserRow {
  id: string
  email: string | null
  nickname: string
  is_guest: number
}

function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    nickname: row.nickname,
    isGuest: Boolean(row.is_guest),
  }
}

export function setSession(res: Response, userId: string) {
  const token = jwt.sign({ uid: userId }, SECRET, { expiresIn: '30d' })
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === '1',
    maxAge: MAX_AGE,
    path: '/',
  })
}

export function clearSession(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: '/' })
}

export function readSessionUser(req: Request): User | null {
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined
  if (!token) return null
  try {
    const payload = jwt.verify(token, SECRET) as { uid?: string }
    if (!payload.uid) return null
    const row = db
      .prepare('SELECT id, email, nickname, is_guest FROM users WHERE id = ?')
      .get(payload.uid) as UserRow | undefined
    return row ? toUser(row) : null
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
