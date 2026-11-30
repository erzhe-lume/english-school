import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/**
 * 听力音频的短期签名。
 *
 * 之前 `/api/media/listening/:file` 谁都能取：文件名是
 * `cet6-2026-06-set-01.mp3` 这种可枚举的规则串，1.74 GB 音频等于公开下载。
 * 现在每次下发小节时签一个短期票据（默认 12 小时），过期即失效；
 * 浏览器端 `<audio>` 的 Range 请求带同一个 query，所以拖动进度条不受影响。
 */

const ROOT = process.cwd()
const SECRET_FILE = path.join(ROOT, 'data', 'media-secret')

function loadSecret(): string {
  const fromEnv = (process.env.MEDIA_SECRET || '').trim()
  if (fromEnv) return fromEnv
  try {
    const saved = fs.readFileSync(SECRET_FILE, 'utf8').trim()
    if (saved) return saved
  } catch {
    // 首次启动还没有这个文件，落到下面生成
  }
  const fresh = crypto.randomBytes(32).toString('hex')
  try {
    fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true })
    fs.writeFileSync(SECRET_FILE, fresh, { mode: 0o600 })
  } catch {
    // 只读文件系统下退化成进程内密钥：重启后旧链接失效，但不影响功能
  }
  return fresh
}

const SECRET = loadSecret()

/** 票据有效期：12 小时够练完一整天的听力，又不至于被转发出去长期可用。 */
export const MEDIA_TTL_MS = 12 * 60 * 60 * 1000

/** 票据同时绑文件与用户：换个会话或换台设备都取不走。 */
function digest(file: string, userId: string, expiresAt: number): string {
  return crypto
    .createHmac('sha256', SECRET)
    .update(`${file}:${userId}:${expiresAt}`)
    .digest('hex')
    .slice(0, 32)
}

export function signMediaFile(
  file: string,
  userId: string,
  now = Date.now(),
): { path: string; expiresAt: number } {
  const expiresAt = now + MEDIA_TTL_MS
  const token = digest(file, userId, expiresAt)
  return { path: `/api/media/listening/${encodeURIComponent(file)}?e=${expiresAt}&t=${token}`, expiresAt }
}

export type MediaCheck = { ok: true } | { ok: false; reason: 'missing' | 'expired' | 'bad' }

export function verifyMediaFile(
  file: string,
  token: string,
  expiresAtRaw: string,
  userId: string,
  now = Date.now(),
): MediaCheck {
  const expiresAt = Number(expiresAtRaw)
  if (!token || !Number.isFinite(expiresAt) || expiresAt <= 0) return { ok: false, reason: 'missing' }
  if (expiresAt <= now) return { ok: false, reason: 'expired' }
  const expected = digest(file, userId, expiresAt)
  const a = Buffer.from(token)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'bad' }
  return { ok: true }
}
