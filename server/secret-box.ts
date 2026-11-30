import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/**
 * 内容加密的最小一层（演示用，不是「端到端」）。
 * 目的：把用户自己写的东西（目前是错题笔记）以密文落库，
 * 这样备份文件或 db 文件被拿走时，读到的是 v1:iv:tag:ct 而不是原文。
 * 密钥和数据库放在同一台机器上——它能挡住「拷走 db」，挡不住「拿到整机」。
 */
const SECRET_FILE = path.join(process.cwd(), 'data', 'content-secret')

function loadSecret(): Buffer {
  const fromEnv = process.env.CONTENT_SECRET?.trim()
  if (fromEnv) return crypto.createHash('sha256').update(fromEnv).digest()
  try {
    const raw = fs.readFileSync(SECRET_FILE, 'utf8').trim()
    if (raw.length >= 32) return Buffer.from(raw, 'hex')
  } catch {
    // 文件不存在就生成一份
  }
  const key = crypto.randomBytes(32)
  try {
    fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true })
    fs.writeFileSync(SECRET_FILE, key.toString('hex'), { mode: 0o600 })
  } catch {
    // 只读文件系统：退化成进程内密钥（重启后旧密文读不出来，但不会崩）
  }
  return key
}

const KEY = loadSecret()
const PREFIX = 'v1:'

export function sealText(plain: string): string {
  if (plain === '') return ''
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv)
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`
}

/** 解不开就返回空串：换过密钥的旧密文不该让整个列表报错。 */
export function openText(payload: string): string {
  if (!payload) return ''
  if (!payload.startsWith(PREFIX)) return payload // 兼容加这一层之前的明文
  const [ivRaw, tagRaw, dataRaw] = payload.slice(PREFIX.length).split(':')
  if (!ivRaw || !tagRaw || !dataRaw) return ''
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivRaw, 'base64url'))
    decipher.setAuthTag(Buffer.from(tagRaw, 'base64url'))
    return Buffer.concat([
      decipher.update(Buffer.from(dataRaw, 'base64url')),
      decipher.final(),
    ]).toString('utf8')
  } catch {
    return ''
  }
}
