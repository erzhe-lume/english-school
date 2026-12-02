/**
 * 压测：读混合爬坡 + 真实写链路 + 错误路径。
 *
 * 用法（先起好被测服务，最省事的是生产构建）：
 *   npm run build
 *   PORT=4300 NODE_ENV=production JWT_SECRET=… PUBLIC_ORIGIN=http://127.0.0.1:4300 node scripts/start-prod.mjs
 *   LOADTEST_BASE=http://127.0.0.1:4300 npm run loadtest
 *
 * 可调环境变量：
 *   LOADTEST_BASE       被测地址，默认 http://127.0.0.1:8787
 *   LOADTEST_STAGES     读并发档位，默认 8,24,48,96
 *   LOADTEST_SECONDS    每档秒数，默认 12
 *   LOADTEST_WRITE      写链路并发，默认 12
 *   LOADTEST_WRITE_SECONDS 写链路秒数，默认 15
 *   LOADTEST_GUESTS     游客会话数（会被缓存复用），默认 8
 *
 * 它只发 GET/PUT/POST 到公开接口，不碰数据库；想清场就删 .tmp/loadtest-sessions.json。
 * 并发爬坡里每个端点都能看到 ok / bad / rps / p50 / p95 / p99 —— bad 非 0 就是真问题。
 */

import http from 'node:http'
import fs from 'node:fs'

const BASE = process.env.STRESS_BASE || 'http://127.0.0.1:4300'
const HOST = new URL(BASE).hostname
const PORT = Number(new URL(BASE).port || 80)
const agent = new http.Agent({ keepAlive: true, maxSockets: 256, maxFreeSockets: 64 })

function request(method, path, { cookie, body, timeout = 20000 } = {}) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body))
    const headers = { accept: 'application/json' }
    if (cookie) headers.cookie = cookie
    if (payload) { headers['content-type'] = 'application/json'; headers['content-length'] = String(payload.length) }
    const started = process.hrtime.bigint()
    const req = http.request({ host: HOST, port: PORT, method, path, headers, agent }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const ms = Number(process.hrtime.bigint() - started) / 1e6
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try { json = text ? JSON.parse(text) : null } catch { /* 非 JSON */ }
        resolve({ status: res.statusCode || 0, ms, json, bytes: text.length, setCookie: res.headers['set-cookie'] })
      })
    })
    req.on('error', (err) => resolve({ status: 0, ms: Number(process.hrtime.bigint() - started) / 1e6, json: null, bytes: 0, error: err.code || err.message }))
    req.setTimeout(timeout, () => req.destroy(new Error('TIMEOUT')))
    if (payload) req.write(payload)
    req.end()
  })
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0)

class Collector {
  constructor() { this.rows = new Map() }
  add(name, r) {
    let row = this.rows.get(name)
    if (!row) { row = { name, n: 0, ok: 0, bad: 0, statuses: new Map(), lat: [], samples: [] }; this.rows.set(name, row) }
    row.n += 1
    if (r.status >= 200 && r.status < 400) row.ok += 1
    else { row.bad += 1; if (row.samples.length < 2) row.samples.push(`${r.status} ${r.error || String(JSON.stringify(r.json ?? null)).slice(0, 120)}`) }
    row.statuses.set(String(r.status), (row.statuses.get(String(r.status)) || 0) + 1)
    if (r.ms !== undefined) row.lat.push(r.ms)
  }
  report(seconds) {
    let total = 0
    for (const row of this.rows.values()) {
      total += row.n
      const s = [...row.lat].sort((a, b) => a - b)
      const f = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0).toFixed(1).padStart(7)
      const line = row.name.padEnd(38).slice(0, 38) + String(row.n).padStart(6) + String(row.ok).padStart(7) + String(row.bad).padStart(6) +
        f(row.n / seconds) + f(pct(s, 0.5)) + f(pct(s, 0.95)) + f(pct(s, 0.99)) + f(s[s.length - 1])
      console.log('  ' + line)
      if (row.bad) console.log('      ↳ ' + [...row.statuses.entries()].map(([k, v]) => `${k}×${v}`).join(' ') + '  ' + row.samples.join(' | '))
    }
    return total
  }
}

async function runStage({ label, seconds, concurrency, task }) {
  console.log(`\n▶ ${label} 并发 ${concurrency} ${seconds}s`)
  console.log('  ' + 'endpoint'.padEnd(38) + '     n' + '     ok' + '   bad' + '    rps' + '    p50' + '    p95' + '    p99' + '    max')
  const collector = new Collector()
  const until = Date.now() + seconds * 1000
  const vus = Array.from({ length: concurrency }, (_, i) => (async () => {
    let k = i
    while (Date.now() < until) {
      // task 返回 [名字, Promise]，这里必须先把 Promise 等出来，否则就是空转
      const [name, pending] = await task(k++)
      collector.add(name, await pending)
    }
  })())
  await new Promise((r) => setTimeout(r, seconds * 1000))
  await Promise.allSettled(vus)
  const total = collector.report(seconds)
  return { total, rps: total / seconds }
}

/* ---------- 会话池 ---------- */
const sessions = []
const SESSION_FILE = '.tmp/loadtest-sessions.json'
const cached = fs.existsSync(SESSION_FILE) ? JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')) : []
const guestCount = Math.max(0, Number(process.env.LOADTEST_GUESTS || 8) - cached.length)
for (const item of cached) sessions.push(item)
for (let i = 0; i < guestCount; i += 1) {
  const r = await request('POST', '/api/auth/guest')
  if (r.status !== 201) { console.log('guest 失败', r.status, JSON.stringify(r.json)); break }
  sessions.push({ cookie: String(r.setCookie?.[0] || '').split(';')[0], userId: r.json.user.id })
}
if (sessions.length) fs.writeFileSync(SESSION_FILE, JSON.stringify(sessions, null, 2), 'utf8')
console.log(`会话池 ${sessions.length} 个游客：${sessions.map((s) => s.userId.slice(0, 8)).join(' ')}`)

const papers = await request('GET', '/api/papers?scope=reading', { cookie: sessions[0].cookie })
const paperList = papers.json.items
const paperId = paperList[0].id
const health0 = (await request('GET', '/api/health')).json
console.log('试题', papers.json.items.length, '套；库', JSON.stringify(health0.db.counts), '内存', health0.memoryMb, 'MB')

const words = ['abandon', 'bargain', 'campaign', 'declare', 'efficient', 'fragile']
const readTask = (i) => {
  const s = sessions[i % sessions.length]
  switch (i % 8) {
    case 0: return ['GET /api/health', request('GET', '/api/health')]
    case 1: return ['GET /api/papers?scope=reading', request('GET', '/api/papers?scope=reading', { cookie: s.cookie })]
    case 2: return ['GET /api/papers/:id', request('GET', `/api/papers/${paperId}`, { cookie: s.cookie })]
    case 3: return ['GET /api/papers/groups', request('GET', '/api/papers/groups', { cookie: s.cookie })]
    case 4: return ['GET /api/words/dict/lookup', request('GET', `/api/words/dict/lookup?q=${words[i % words.length]}`, { cookie: s.cookie })]
    case 5: return ['GET /api/dashboard', request('GET', '/api/dashboard', { cookie: s.cookie })]
    case 6: return ['GET /api/attempts', request('GET', '/api/attempts', { cookie: s.cookie })]
    default: return ['GET /api/words/session', request('GET', '/api/words/session?deck=all&mode=spell&limit=20', { cookie: s.cookie })]
  }
}

let attemptsMade = 0
let createdCount = 0
let resumedCount = 0
const stepStatus = new Map()

function noteStep(name, r) {
  const key = name + ' → ' + r.status
  stepStatus.set(key, (stepStatus.get(key) || 0) + 1)
}

// 写链路 v2：每次换 (试卷 × scope)，让 POST /api/attempts 真的新建。
// 第一版固定同一份卷，服务端 resumed=true 直接复用，等于在反复读。
const SCOPES = ['reading', 'listening', 'writing', 'translation', 'full']
const writeCursor = new Map()

const writeTask = async (i) => {
  const seat = i % sessions.length
  const s = sessions[seat]
  const n = seat * 100000 + (writeCursor.get(seat) || 0)
  writeCursor.set(seat, (writeCursor.get(seat) || 0) + 1)
  const paper = paperList[n % paperList.length]
  const scope = SCOPES[Math.floor(n / paperList.length) % SCOPES.length]

  const t0 = process.hrtime.bigint()
  const created = await request('POST', '/api/attempts', { cookie: s.cookie, body: { paperId: paper.id, scope } })
  noteStep('create', created)
  const attemptId = created.json?.attemptId
  if (!attemptId) {
    return ['写：建卷→作答→交节→结果', { status: created.status || 500, ms: 0, bytes: 0, json: { step: 'create', status: created.status } }]
  }
  attemptsMade += 1
  if (created.json.resumed) resumedCount += 1
  else createdCount += 1

  const detail = await request('GET', '/api/attempts/' + attemptId, { cookie: s.cookie })
  noteStep('detail', detail)
  const sections = detail.json?.attempt?.sections ?? []
  const section = sections.find((x) => (x.questions ?? []).some((q) => (q.options ?? []).length)) || sections[0]

  let answered = 0
  let submitStatus = 0
  let resultStatus = 0
  if (section) {
    for (const q of (section.questions ?? []).slice(0, 3)) {
      const body = (q.options ?? []).length
        ? { selected: q.options[0].key }
        : { selected: '压测用的一段作答文字，只为量写入与加密的耗时，不参与评分。' }
      const put = await request('PUT', '/api/attempts/' + attemptId + '/answers/' + q.id, { cookie: s.cookie, body })
      noteStep('answer', put)
      if (put.status === 200 || put.status === 201) answered += 1
    }
    const submitted = await request('POST', '/api/attempts/' + attemptId + '/sections/' + section.id + '/submit', { cookie: s.cookie, body: {} })
    noteStep('submit', submitted)
    submitStatus = submitted.status
    const result = await request('GET', '/api/attempts/' + attemptId + '/result', { cookie: s.cookie })
    noteStep('result', result)
    resultStatus = result.status
  }

  const ok = created.status === 201 && detail.status === 200 && (submitStatus === 200 || submitStatus === 409) && (resultStatus === 200 || resultStatus === 400)
  return ['写：建卷→作答→交节→结果', {
    status: ok ? 200 : Math.max(created.status, detail.status, submitStatus, resultStatus) || 500,
    ms: Number(process.hrtime.bigint() - t0) / 1e6,
    bytes: 0,
    json: { paper: paper.id, scope, answered, submit: submitStatus, result: resultStatus },
  }]
}


console.log('\n=== 一、读负载爬坡 ===')
for (const c of (process.env.LOADTEST_STAGES || '8,24,48,96').split(',').map(Number)) {
  await runStage({ label: `读混合 ×${c}`, seconds: Number(process.env.LOADTEST_SECONDS || 12), concurrency: c, task: readTask })
}

console.log('\n=== 二、写负载（真实作答链路）===')
await runStage({ label: '写链路', seconds: Number(process.env.LOADTEST_WRITE_SECONDS || 15), concurrency: Number(process.env.LOADTEST_WRITE || 12), task: writeTask })
console.log('写链路完整跑完', attemptsMade, '次建卷：新建', createdCount, '次，复用', resumedCount, '次')
for (const [key, value] of [...stepStatus.entries()].sort()) {
  console.log('  ' + key.padEnd(22) + value)
}

const health1 = (await request('GET', '/api/health')).json
console.log('\n结束后：uptime', health1.uptimeSeconds, 's 内存', health1.memoryMb, 'MB attempts', health1.db.counts.attempts, ' users', health1.db.counts.users)
console.log('CLEANUP_USERS ' + sessions.map((s) => s.userId).join(','))
agent.destroy()

