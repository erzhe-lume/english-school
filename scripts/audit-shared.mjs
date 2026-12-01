// 前端体检脚本共用的小工具：Chrome 路径、双端口地址、游客会话、报告落盘。
// 用法：`npm run audit:frontend` 等（需要 `npm run dev` 起着：5180 前端 + 8787 API）。
import fs from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'

export const WEB = process.env.AUDIT_WEB || 'http://localhost:5180'
export const API = process.env.AUDIT_API || 'http://localhost:8787'
export const PAPER = process.env.AUDIT_PAPER || 'cet4-2020-12-set-01'
export const OUT_DIR = process.env.AUDIT_OUT_DIR || '.tmp'

const CANDIDATES = [
  process.env.AUDIT_CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean)

export function findChrome() {
  const hit = CANDIDATES.find((p) => fs.existsSync(p))
  if (!hit) {
    console.error('找不到 Chrome。用 AUDIT_CHROME=/path/to/chrome 指定一个。')
    process.exit(2)
  }
  return hit
}

export async function launch() {
  return puppeteer.launch({
    executablePath: findChrome(),
    headless: 'new',
    protocolTimeout: 240_000,
    args: ['--no-sandbox'],
  })
}

export async function api(pathname, init = {}, cookie) {
  const response = await fetch(API + pathname, {
    ...init,
    headers: { origin: WEB, ...(cookie ? { cookie } : {}), ...(init.headers || {}) },
  })
  if (!response.ok) throw new Error(`${pathname} → ${response.status}`)
  return response
}

const COOKIE_FILE = path.join(OUT_DIR, 'audit-cookie.txt')

async function cookieWorks(cookie) {
  try {
    const response = await fetch(API + '/api/dashboard', { headers: { cookie, origin: WEB } })
    return response.ok
  } catch {
    return false
  }
}

/**
 * 建一个游客会话，返回 cookie 字符串。
 * 顺序：AUDIT_COOKIE → 本地缓存的 cookie（还有效就用）→ 现建一个（会被 30 次/小时限流）。
 */
export async function guestCookie() {
  if (process.env.AUDIT_COOKIE) return process.env.AUDIT_COOKIE
  if (fs.existsSync(COOKIE_FILE)) {
    const cached = fs.readFileSync(COOKIE_FILE, 'utf8').trim()
    if (cached && (await cookieWorks(cached))) return cached
  }
  let response
  try {
    response = await api('/api/auth/guest', { method: 'POST' })
  } catch (error) {
    throw new Error(`${String(error.message)}。游客创建被限流时，先重启 API（限流计数在内存里），或用 AUDIT_COOKIE=<cookie> 复用已有会话。`)
  }
  const raw = response.headers.getSetCookie?.()[0] || response.headers.get('set-cookie')
  if (!raw) throw new Error('游客登录没有下发 cookie')
  const cookie = raw.split(';')[0]
  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(COOKIE_FILE, cookie)
  return cookie
}

/** 建一份七节的作答，练习页/取词探针需要 attemptId 与签名音频。 */
export async function guestAttempt(cookie) {
  const response = await api(
    '/api/attempts',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paperId: PAPER, scope: 'full' }) },
    cookie,
  )
  return response.json()
}

/** 把 cookie 注入新页面；同时把「已进过开始页」标记写进 localStorage。 */
export async function attachSession(page, cookie) {
  const [name, value] = cookie.split('=')
  await page.setCookie({ name, value, domain: new URL(WEB).hostname, path: '/' })
  await page.evaluateOnNewDocument(() => localStorage.setItem('es:entered', '1'))
}

export function writeReport(name, data) {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  const file = path.join(OUT_DIR, name)
  fs.writeFileSync(file, JSON.stringify(data, null, 1))
  return file
}

/** 有问题就把退出码置 1 —— 这样能进 CI，也能一眼看出这次体检是不是干净。 */
export function finish(problems, message) {
  console.log(message)
  process.exitCode = problems > 0 ? 1 : 0
}
