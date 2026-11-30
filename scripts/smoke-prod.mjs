#!/usr/bin/env node
/**
 * 生产形态冒烟：缓存头 / 404 语义 / SPA 回退 / 鉴权 cookie / 音频 Range / 跨站拦截 / 健康检查。
 *
 * 用法：
 *   SMOKE_URL=http://127.0.0.1:8787 node scripts/smoke-prod.mjs
 *   SMOKE_URL=https://your.domain node scripts/smoke-prod.mjs
 *
 * 退出码：有任一 FAIL 即 1，可直接放进发版脚本或 CI 的部署后步骤。
 * 注意：会以游客身份建一份作答（服务端会留一条 attempt 记录），验收完可跑
 *       node scripts/clean-guests.ts 之前先看 `--keep` 说明；默认在结束时删除这条作答。
 */
import http from 'node:http'
import https from 'node:https'

const BASE = process.env.SMOKE_URL || 'http://127.0.0.1:8787'
const keep = process.argv.includes('--keep')
const isHttps = BASE.startsWith('https:')
const lib = isHttps ? https : http
const { hostname, port, pathname: basePath } = new URL(BASE)

function request(path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null
    const req = lib.request(
      {
        hostname,
        port: port || (isHttps ? 443 : 80),
        path: basePath.replace(/\/$/, '') + path,
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
      },
    )
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

const results = []
const check = (name, ok, detail = '') => results.push({ name, ok, detail })
const origin = BASE.replace(/\/$/, '')

const page = await request('/index.html')
const html = page.body.toString()
const asset = html.match(/assets\/index-[A-Za-z0-9_-]+\.js/)?.[0]
check('入口 HTML 200', page.status === 200, String(page.status))
check('能读出入口 asset 名', Boolean(asset), asset || '没有匹配')

if (asset) {
  const hit = await request('/' + asset, { headers: { 'Accept-Encoding': 'gzip' } })
  check('asset 200', hit.status === 200, String(hit.status))
  check('asset 带 immutable', /immutable/.test(hit.headers['cache-control'] || ''), hit.headers['cache-control'])
  check('asset 走 gzip', hit.headers['content-encoding'] === 'gzip', `${hit.headers['content-encoding']} ${hit.body.length}B`)

  const miss = await request('/assets/index-DOESNOTEXIST.js')
  check('缺失 asset 404', miss.status === 404, String(miss.status))
  check('缺失 asset 不带缓存头', !/immutable/.test(miss.headers['cache-control'] || ''), miss.headers['cache-control'] || '(none)')
}

const icon = await request('/favicon.ico')
check('缺失的静态文件 404（不回退 HTML）', icon.status === 404, String(icon.status))

const welcome = await request('/welcome')
check('SPA 回退 /welcome 200', welcome.status === 200 && /<div id="root">/.test(welcome.body.toString()), String(welcome.status))

const guest = await request('/api/auth/guest', { method: 'POST', headers: { Origin: origin } })
const cookie = (guest.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ')
check('游客登录拿到 cookie', guest.status >= 200 && guest.status < 300 && cookie.includes('es_session'), String(guest.status))
check('cookie 是 HttpOnly', /HttpOnly/i.test((guest.headers['set-cookie'] || []).join(',')), '')

const attempt = await request('/api/attempts', {
  method: 'POST',
  headers: { Origin: origin, Cookie: cookie },
  body: { paperId: 'cet4-2020-12-set-01', scope: 'full' },
})
const attemptId = JSON.parse(attempt.body.toString()).attemptId
check('建立作答', Boolean(attemptId), attemptId || attempt.body.toString().slice(0, 120))

let audioUrl = ''
if (attemptId) {
  const detail = await request(`/api/attempts/${attemptId}`, { headers: { Cookie: cookie } })
  try {
    const parsed = JSON.parse(detail.body.toString())
    const sections = parsed.attempt?.sections || []
    const listening = sections.find((s) => s.type === 'listening') || {}
    audioUrl = listening.audioUrl || ''
    check('作答详情里带签名音频地址', Boolean(audioUrl), (audioUrl || '(无)').slice(0, 90))
    check('作答是 7 节（scope=full）', sections.length === 7, `${sections.length} 节`)
  } catch (error) {
    check('作答详情能解析', false, String(error))
  }
}

if (audioUrl) {
  const full = await request(audioUrl, { headers: { Cookie: cookie } })
  const total = Number(full.headers['content-length'] || 0)
  check(
    '音频 200 且是 audio/mpeg',
    full.status === 200 && /audio\/mpeg/.test(full.headers['content-type'] || ''),
    `${full.status} ${full.headers['content-type']} ${(total / 1024 / 1024).toFixed(1)}MB`,
  )

  const ranged = await request(audioUrl, { headers: { Cookie: cookie, Range: 'bytes=1024-2047' } })
  const rangeTotal = Number(String(ranged.headers['content-range'] || '').split('/')[1] || 0)
  check('音频 Range 206', ranged.status === 206, String(ranged.status))
  check('Range 返回 1024 字节', ranged.body.length === 1024, String(ranged.body.length))
  check('Content-Range 总长与全量一致', rangeTotal === total, `${rangeTotal} vs ${total}`)

  const forged = await request(audioUrl.replace(/t=[^&]+/, 't=deadbeef'), { headers: { Cookie: cookie } })
  check('篡改票据被拒 403', forged.status === 403, String(forged.status))
}

const csrf = await request('/api/auth/guest', { method: 'POST', headers: { Origin: 'https://evil.example' } })
check('跨站 POST 403', csrf.status === 403, String(csrf.status))

const health = await request('/api/health')
const healthJson = JSON.parse(health.body.toString())
check('health 200 且库可读', health.status === 200 && healthJson.db.readable === true, String(health.status))
check('题库计数 ≥ 128 套', (healthJson.db.counts?.papers || 0) >= 128, String(healthJson.db.counts?.papers))
check('音频文件数 ≥ 120', (healthJson.audio?.files || 0) >= 120, String(healthJson.audio?.files))

if (attemptId && !keep) {
  const dropped = await request(`/api/attempts/${attemptId}`, { method: 'DELETE', headers: { Origin: origin, Cookie: cookie } })
  check('清理验收用的作答', dropped.status === 204 || dropped.status === 200, String(dropped.status))
}

const failed = results.filter((r) => !r.ok)
for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`)
console.log(`\n生产冒烟：${results.length - failed.length}/${results.length} 通过（${BASE}）`)
process.exit(failed.length ? 1 : 0)
