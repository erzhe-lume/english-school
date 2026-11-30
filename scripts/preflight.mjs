// 生产环境预检：`npm run deploy:check`。
// 只读不改：检查配置、构建产物、数据与音频是否齐备，任何硬性问题都以非 0 退出。
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const problems = []
const warns = []
const notes = []

const env = process.env
const isProd = env.NODE_ENV === 'production'

function fail(msg) {
  problems.push(msg)
}
function warn(msg) {
  warns.push(msg)
}
function note(msg) {
  notes.push(msg)
}

/* ---------- 1. 运行模式与密钥 ---------- */
if (!isProd) warn('NODE_ENV 不是 production：会话 cookie 不会加 Secure，日志也不会按生产级别收口')

const secret = env.JWT_SECRET || ''
if (!secret) fail('缺少 JWT_SECRET（生产启动会直接抛错）')
else if (secret.length < 32) fail(`JWT_SECRET 只有 ${secret.length} 位，至少要 32 位随机串`)
else if (secret === 'english-school-local-dev-secret' || secret === 'change-me-in-local') fail('JWT_SECRET 还是默认值')
if (secret) note(`JWT_SECRET 长度 ${secret.length}`)

const origin = (env.PUBLIC_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean)
const httpsOrigin = origin.some((o) => o.startsWith('https://'))
if (!origin.length) warn('没设 PUBLIC_ORIGIN：跨站校验只能靠 Host 头，反代改写 Host 时同站请求会被 403')
if (httpsOrigin && env.COOKIE_SECURE !== '1') fail('PUBLIC_ORIGIN 是 https，但 COOKIE_SECURE 不是 1：浏览器不会在跨站请求里带 cookie')
if (!httpsOrigin && env.COOKIE_SECURE === '1') warn('COOKIE_SECURE=1 但 PUBLIC_ORIGIN 不是 https：本地 http 调试会登不上')
if (env.TRUST_PROXY !== '1' && origin.length) warn('放在 Nginx/Caddy 后面却没开 TRUST_PROXY=1：限流会把所有用户算成反代那一个 IP')
if (env.TRUST_PROXY === '1' && !origin.length) warn('开了 TRUST_PROXY=1 但没设 PUBLIC_ORIGIN，确认前面确实有反代，否则 X-Forwarded-For 可伪造')

/* ---------- 2. 构建产物 ---------- */
const distIndex = path.join(ROOT, 'dist/index.html')
if (!fs.existsSync(distIndex)) fail('找不到 dist/index.html：先跑 npm run build')
else {
  const assets = path.join(ROOT, 'dist/assets')
  const files = fs.existsSync(assets) ? fs.readdirSync(assets) : []
  if (files.length < 5) fail(`dist/assets 只有 ${files.length} 个文件，构建像是没跑完`)
  else {
    const bytes = files.reduce((n, f) => n + fs.statSync(path.join(assets, f)).size, 0)
    note(`dist/assets ${files.length} 个文件 / ${(bytes / 1024 / 1024).toFixed(1)} MB`)
  }
  const html = fs.readFileSync(distIndex, 'utf8')
  if (!html.includes('theme-init.js')) warn('dist/index.html 里没有 theme-init.js：首屏会闪一下亮色')
}

/* ---------- 3. 数据库与音频 ---------- */
const dbPath = path.resolve(env.DB_PATH || path.join(ROOT, 'server/data/app.db'))
if (!fs.existsSync(dbPath)) fail(`找不到数据库 ${dbPath}：先跑 npm run seed`)
else {
  const size = fs.statSync(dbPath).size
  note(`数据库 ${(size / 1024 / 1024).toFixed(1)} MB`)
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(dbPath + suffix)) note(`存在 ${path.basename(dbPath)}${suffix}（WAL 模式正常）`)
  }
}

const audioDir = path.resolve(env.AUDIO_DIR || path.join(ROOT, 'data/audio'))
if (!fs.existsSync(audioDir)) fail(`找不到音频目录 ${audioDir}`)
else {
  const mp3 = fs.readdirSync(audioDir).filter((f) => f.endsWith('.mp3'))
  if (!mp3.length) fail(`音频目录 ${audioDir} 里没有 mp3`)
  else note(`听力音频 ${mp3.length} 份`)
  const wordDir = path.join(audioDir, 'words')
  const wordMp3 = fs.existsSync(wordDir) ? fs.readdirSync(wordDir).filter((f) => f.endsWith('.mp3')) : []
  if (!wordMp3.length) warn('没有单词发音文件（data/audio/words）：浏览器会退回设备语音合成，手机上可能没声')
  else note(`单词发音 ${wordMp3.length} 条`)
}

/* ---------- 4. 目录可写 ---------- */
for (const dir of ['server/data', 'backups']) {
  const p = path.join(ROOT, dir)
  if (!fs.existsSync(p)) {
    warn(`目录 ${dir} 不存在（首次运行会自动建，但备份目录建议先建好并指到应用目录之外）`)
    continue
  }
  try {
    fs.accessSync(p, fs.constants.W_OK)
    note(`${dir} 可写`)
  } catch {
    fail(`目录 ${dir} 不可写`)
  }
}

/* ---------- 输出 ---------- */
console.log('过线 · 生产预检')
console.log(`  目录 ${ROOT}`)
console.log(`  模式 ${env.NODE_ENV || '(未设置)'}  端口 ${env.PORT || 8787}  监听 ${env.HOST || '127.0.0.1'}`)
if (origin.length) console.log(`  站点 ${origin.join(', ')}`)
for (const n of notes) console.log(`  · ${n}`)
for (const w of warns) console.log(`  ! ${w}`)
for (const f of problems) console.log(`  ✗ ${f}`)

if (problems.length) {
  console.log(`\n预检失败：${problems.length} 项必须修`)
  process.exit(1)
}
console.log(`\n预检通过${warns.length ? `（${warns.length} 条提醒）` : ''}`)
