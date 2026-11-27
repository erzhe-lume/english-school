import cookieParser from 'cookie-parser'
import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import './db'
import { errorHandler } from './http'
import { authRouter } from './routes/auth'
import { wordsRouter } from './routes/words'
import { notebookRouter } from './routes/notebook'
import { attemptsRouter, papersRouter } from './routes/papers'
import { annotationsRouter } from './routes/annotations'
import { dashboardRouter } from './routes/dashboard'
import { settingsRouter } from './routes/settings'
import { accountRouter } from './routes/account'
import { accountImportRouter } from './routes/account-import'
import { mistakesRouter } from './routes/mistakes'
import { wordbooksRouter } from './routes/wordbooks'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const PORT = Number(process.env.PORT || 8787)
const AUDIO_DIR = path.resolve(
  process.env.AUDIO_DIR || 'D:/下载/changku/六级/听力音频',
)

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'same-origin')
  next()
})
app.use(express.json({ limit: '10mb' }))
app.use(cookieParser())

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'english-school-api' })
})

app.get('/api/media/listening/:file', (req, res) => {
  const fileName = path.basename(req.params.file)
  if (!fileName || fileName !== req.params.file) {
    res.status(400).json({ error: { code: 'BAD_FILE', message: '音频文件名不正确' } })
    return
  }
  const fullPath = path.resolve(AUDIO_DIR, fileName)
  if (!fullPath.startsWith(AUDIO_DIR + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: { code: 'AUDIO_NOT_FOUND', message: '听力音频不存在' } })
    return
  }
  res.sendFile(fullPath)
})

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
  app.use(express.static(dist))
  app.get('*', (_req, res) => {
    res.sendFile(path.join(dist, 'index.html'))
  })
}

app.use(errorHandler)

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[api] http://localhost:${PORT}`)
})
