import './env'
import cookieParser from 'cookie-parser'
import express from 'express'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bootstrap, db } from './db'
import { healthSnapshot } from './health'
import { cacheHeaders, compression } from './compress'
import { sameOriginOnly } from './csrf'
import { requestLogger } from './log'
import { verifyMediaFile } from './media-sign'
import { readSessionUser } from './auth'
import { writeRateLimit } from './rate-limit'
import { errorHandler } from './http'
import { authRouter } from './routes/auth'
import { wordsRouter } from './routes/words'
import { notebookRouter } from './routes/notebook'
import { papersRouter } from './routes/papers'
import { attemptsRouter } from './routes/attempts'
import { annotationsRouter } from './routes/annotations'
import { dashboardRouter } from './routes/dashboard'
import { settingsRouter } from './routes/settings'
import { accountRouter } from './routes/account'
import { accountImportRouter } from './routes/account-import'
import { mistakesRouter } from './routes/mistakes'
import { wordbooksRouter } from './routes/wordbooks'

// 建库、灌种子、同步词书：入口处一次性完成（原先藏在 db.ts 的 import 副作用里）。
bootstrap()


const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const APP_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version?: string }
    return pkg.version || '0.0.0'
  } catch {
    return '0.0.0'
  }
})()
const PORT = Number(process.env.PORT || 8787)
// 默认只监听本机；手机要在同一 Wi-Fi 下打开时，用 HOST=0.0.0.0 启动。
const HOST = process.env.HOST?.trim() || '127.0.0.1'
const BUNDLED_AUDIO_DIR = path.join(ROOT, 'data/audio')
// 音频默认就放在仓库内 data/audio（`npm run seed:audio` 生成）。
// 不再猜开发机的外盘路径：猜错的代价是启动时静默指向一个不存在的目录，
// 用户在页面上只会看到「音频加载失败」。
const AUDIO_DIR = path.resolve(process.env.AUDIO_DIR || BUNDLED_AUDIO_DIR)
// 单词发音是另一批小文件（scripts/build-word-audio.ps1 生成），跟着音频目录走
const WORD_AUDIO_DIR = path.join(AUDIO_DIR, 'words')

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false)
const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self'",
  // 主题引导脚本已挪到 public/theme-init.js，所以这里不再需要 'unsafe-inline'；
  // style-src 仍保留它，因为组件里大量用 style={{…}} 写宽度/进度。
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
  "font-src 'self' data:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'same-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Content-Security-Policy', CSP)
  next()
})
app.use(requestLogger)
// 非安全方法先过同源校验，再解析 body：跨站请求不该浪费一次 10MB 的解析
app.use(sameOriginOnly)
app.use(compression)
app.use(cacheHeaders)
app.use(express.json({ limit: '10mb' }))
app.use(cookieParser())

app.get('/api/health', (_req, res) => {
  const snapshot = healthSnapshot(APP_VERSION)
  res.status(snapshot.ok ? 200 : 503).json(snapshot)
})

app.get('/api/media/listening/:file', (req, res) => {
  const fileName = path.basename(req.params.file)
  if (!fileName || fileName !== req.params.file) {
    res.status(400).json({ error: { code: 'BAD_FILE', message: '音频文件名不正确' } })
    return
  }
  // 票据绑到用户：同一条链接换个会话取不走（12 小时内转发也无效）。
  const sessionUser = readSessionUser(req)
  const check = verifyMediaFile(
    fileName,
    String(req.query.t || ''),
    String(req.query.e || ''),
    sessionUser?.id || '',
  )
  if (!check.ok) {
    const message =
      check.reason === 'expired' ? '音频链接已过期，刷新页面重新获取' : '音频链接无效，请从练习页打开'
    res.status(403).json({ error: { code: 'MEDIA_TOKEN_INVALID', message } })
    return
  }
  const fullPath = path.resolve(AUDIO_DIR, fileName)
  if (!fullPath.startsWith(AUDIO_DIR + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: { code: 'AUDIO_NOT_FOUND', message: '听力音频不存在' } })
    return
  }
  res.sendFile(fullPath)
})

/**
 * 单词发音：预生成的 mp3（`scripts/build-word-audio.ps1` 用本地语音合成批量产）。
 * 公开、长缓存 —— 一个单词的读音不敏感，且手机每次开词卡都要用。
 * 这里刻意不套 HMAC 票据：它是词典数据，不是要保护的试卷音频。
 */
app.get('/api/words/audio/:file', (req, res) => {
  const slug = String(req.params.file || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
  // 没有录音不是错误：204 让浏览器安静地退回系统合成，也免得被
  // 「运行期间无失败请求」这类端到端检查当成 404 噪音。
  if (!slug || slug.length > 40) {
    res.status(204).end()
    return
  }
  const fullPath = path.join(WORD_AUDIO_DIR, `${slug}.mp3`)
  if (!fs.existsSync(fullPath)) {
    res.status(204).end()
    return
  }
  // 覆盖 compress.ts 给 /api/* 设的 no-store：录音内容不会变
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  res.sendFile(fullPath)
})

// 写接口总闸：只拦 POST/PUT/PATCH/DELETE，按会话限 120 次/分钟（读接口不碰）。
app.use('/api', writeRateLimit)
app.use('/api/auth', authRouter)
app.use('/api/words', wordsRouter)
app.use('/api/notebook', notebookRouter)
app.use('/api/papers', papersRouter)
app.use('/api/attempts', attemptsRouter)
app.use('/api/annotations', annotationsRouter)
app.use('/api/dashboard', dashboardRouter)
app.use('/api/settings', settingsRouter)
app.use('/api/account', accountRouter)
app.use('/api/account', accountImportRouter)
app.use('/api/mistakes', mistakesRouter)
app.use('/api/wordbooks', wordbooksRouter)

app.use('/api', (_req, res) => {
  res.status(404).json({ error: { code: 'API_NOT_FOUND', message: '接口不存在' } })
})

const dist = path.join(ROOT, 'dist')
if (fs.existsSync(path.join(dist, 'index.html'))) {
  // /assets/* 必须自己判 404：落进下面的 SPA 回退会「把 index.html 当 JS 发」，
  // 还带着 immutable 缓存头 —— 发版后拿到旧 index.html 的浏览器会把 HTML 缓存成
  // 一年的 JS，之后整站白屏且清缓存才能救。文件名带 hash，找不到就是找不到。
  app.use(
    '/assets',
    express.static(path.join(dist, 'assets'), {
      immutable: true,
      maxAge: '365d',
    }),
  )
  // 落空就是真没有：不交给 SPA 回退，也不带缓存头。
  app.use('/assets', (_req, res) => {
    res.status(404).json({ error: { code: 'ASSET_NOT_FOUND', message: '没有这个资源文件' } })
  })
  // 赞赏码是可选资源：没放图时给 204，别让 <img> 每进一次开始页就留一条 404。
  // 和 /api/words/audio/:file 的约定一致 —— 客户端靠 onError 显示占位。
  app.get('/donate-qr.png', (_req, res) => {
    const file = path.join(dist, 'donate-qr.png')
    if (fs.existsSync(file)) res.sendFile(file)
    else res.status(204).end()
  })
  app.use(express.static(dist))
  app.get('*', (req, res) => {
    // 带扩展名的路径不做 SPA 回退（/favicon.ico、/robots.txt 之类），否则会拿到 HTML
    if (path.extname(req.path)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: '没有这个文件' } })
      return
    }
    res.sendFile(path.join(dist, 'index.html'))
  })
}

app.use(errorHandler)

const server = app.listen(PORT, HOST, () => {
  console.log(`[api] http://localhost:${PORT}`)
  if (HOST === '0.0.0.0') {
    const lan: string[] = []
    for (const info of Object.values(os.networkInterfaces()).flat()) {
      if (!info || info.family !== 'IPv4' || info.internal) continue
      lan.push(`http://${info.address}:${PORT}`)
    }
    console.log(`[api] 局域网访问：${lan.length ? lan.join('  ') : '没找到内网地址'}`)
    console.log('[api] 手机与电脑需同一个 Wi-Fi；iOS 上「添加到主屏幕」后即可全屏打开。')
  }
  if (!fs.existsSync(AUDIO_DIR)) {
    console.warn(`[api] 听力音频目录不存在：${AUDIO_DIR}（听力小节会 404，可用 AUDIO_DIR 指定）`)
  }
})

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[api] 端口 ${PORT} 已被占用：换一个 PORT，或先停掉占用它的进程。`)
    process.exit(1)
  }
  throw error
})

/**
 * 优雅退出：先停止接新连接，再关掉数据库。
 *
 * SQLite 用 WAL 模式，进程被直接杀掉时 -wal 文件会留着不收尾；
 * `db.close()` 才会做一次 checkpoint。Ctrl+C 是本地开发最常见的停法。
 */
let closing = false
function shutdown(signal: string) {
  if (closing) return
  closing = true
  console.log(`[api] 收到 ${signal}，正在关闭…`)
  server.close(() => {
    try {
      db.close()
    } catch {
      // 已经关掉了就算了。
    }
    process.exit(0)
  })
  // 有长连接（音频播放）时 server.close 会一直等，5 秒后强制退出。
  setTimeout(() => {
    try {
      db.close()
    } catch {
      // ignore
    }
    process.exit(0)
  }, 5000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

// 进程级兜底：把「谁抛的、抛在哪」写进日志，再决定生死。
// 不在这里 process.exit：Node 默认行为仍然是退出，但至少日志先落地。
process.on('uncaughtException', (error) => {
  console.error('[api] 未捕获异常：', error)
})
process.on('unhandledRejection', (reason) => {
  console.error('[api] 未处理的 Promise 拒绝：', reason)
})
