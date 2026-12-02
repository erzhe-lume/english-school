// 前端流畅度体检：手机 / 平板 / 桌面三种视口，量加载、长任务、滚动掉帧、点击延迟。
// 手机与平板默认 4 倍 CPU 降速，模拟中端机。
// 跑法：先 npm run dev，再 `npm run audit:flow`（或 node scripts/audit-flow.mjs）
/* global PerformanceObserver */
import { attachSession, findChrome, guestCookie } from './audit-shared.mjs'
import puppeteer from 'puppeteer-core'

const WEB = process.env.AUDIT_WEB || 'http://localhost:5180'
const API = process.env.AUDIT_API || 'http://localhost:8787'

const VIEWPORTS = [
  { name: '手机 390', width: 390, height: 844, dpr: 3, throttle: 4 },
  { name: '平板 1024', width: 1024, height: 768, dpr: 2, throttle: 4 },
  { name: '桌面 1280', width: 1280, height: 900, dpr: 1, throttle: 1 },
]

const PAGES = [
  { name: '开始页', path: '/welcome' },
  { name: '今日', path: '/today' },
  { name: '真题列表', path: '/papers' },
  { name: '单词', path: '/words' },
  { name: '统计', path: '/stats' },
  { name: '练习·听力', practice: 'listening' },
  { name: '练习·仔细阅读', practice: 'reading' },
  { name: '成绩单', result: true },
]

const cookie = await guestCookie(API)
const json = () => ({ 'content-type': 'application/json', cookie })

async function api(method, path, body) {
  const res = await fetch(API + path, { method, headers: json(), body: body ? JSON.stringify(body) : undefined })
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}`)
  return res.json()
}

// 准备两份作答：一份整卷刚建（练习页要从第 1 节开始），一份只做听力后提交（用于成绩单）
const full = await api('POST', '/api/attempts', { paperId: 'cet6-2026-06-set-01', scope: 'full' })
const done = await api('POST', '/api/attempts', { paperId: 'cet6-2026-06-set-01', scope: 'full' })
const doneDetail = await api('GET', `/api/attempts/${done.attemptId}`)
for (const section of doneDetail.attempt.sections) {
  if (section.type !== 'listening') continue
  for (const [index, question] of section.questions.entries()) {
    await api('PUT', `/api/attempts/${done.attemptId}/answers/${question.id}`, {
      selected: question.options[index % 4]?.id ?? 'A',
      uncertain: null,
      timeMs: 800,
    })
  }
  await api('POST', `/api/attempts/${done.attemptId}/sections/${section.id}/submit`)
}

const browser = await puppeteer.launch({
  executablePath: findChrome(),
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  protocolTimeout: 240_000,
})

const rows = []
const problems = []

for (const view of VIEWPORTS) {
  for (const target of PAGES) {
    const page = await browser.newPage()
    const cdp = await page.createCDPSession()
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: view.throttle })
    await page.setViewport({ width: view.width, height: view.height, deviceScaleFactor: view.dpr, isMobile: false })
    await attachSession(page, cookie)

    await page.evaluateOnNewDocument(() => {
      window.__flow = { longTasks: [], shifts: [], shiftSources: [], lcp: 0 }
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__flow.longTasks.push(entry.duration)
      }).observe({ type: 'longtask', buffered: true })
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.hadRecentInput) continue
          window.__flow.shifts.push(entry.value)
          // 记下是什么在动：只看最近三条，够定位就行
          if (entry.value > 0.01 && window.__flow.shiftSources.length < 3) {
            window.__flow.shiftSources.push(
              (entry.sources ?? []).map((source) => {
                const node = source.node
                const cls = node && typeof node.className === 'string' ? node.className.slice(0, 40) : ''
                return `${node?.nodeName ?? '?'}.${cls}@${Math.round(source.startTime ?? 0)}`
              }).join(' '),
            )
          }
        }
      }).observe({ type: 'layout-shift', buffered: true })
      new PerformanceObserver((list) => {
        const entries = list.getEntries()
        window.__flow.lcp = entries[entries.length - 1]?.startTime ?? 0
      }).observe({ type: 'largest-contentful-paint', buffered: true })
    })

    const url = target.practice
      ? `${WEB}/practice/${full.attemptId}`
      : target.result
        ? `${WEB}/result/${done.attemptId}`
        : WEB + target.path

    const started = Date.now()
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.app-shell, .landing, .result-page', { timeout: 20_000 }).catch(() => {})
    const readyMs = Date.now() - started
    await new Promise((resolve) => setTimeout(resolve, 1500))

    if (target.practice === 'reading') {
      const tabs = await page.$$('.section-tab')
      const labels = await page.$$eval('.section-tab', (nodes) => nodes.map((node) => node.textContent ?? ''))
      const index = labels.findIndex((label) => /^Passage/.test(label))
      if (index >= 0) await tabs[index].click()
      await new Promise((resolve) => setTimeout(resolve, 1200))
    }

    // 等字体替换完成再收数：否则字体交换引起的位移会被算成布局抖动，跟应用无关。
    await page.evaluate(() => document.fonts?.ready).catch(() => {})

    const load = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0]
      const flow = window.__flow
      const total = flow.longTasks.reduce((sum, value) => sum + value, 0)
      return {
        dcl: Math.round(nav?.domContentLoadedEventEnd ?? 0),
        nodes: document.querySelectorAll('*').length,
        longTasks: flow.longTasks.length,
        longTaskMs: Math.round(total),
        longestTask: Math.round(Math.max(0, ...flow.longTasks)),
        cls: Number(flow.shifts.reduce((sum, value) => sum + value, 0).toFixed(3)),
        shiftSources: flow.shiftSources.slice(0, 3),
        lcp: Math.round(flow.lcp),
      }
    })

    // 滚动：连续 90 帧，每帧下移 40px，统计帧间隔
    const scroll = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const gaps = []
          let last = performance.now()
          let frames = 0
          const step = () => {
            const now = performance.now()
            if (frames > 0) gaps.push(now - last)
            last = now
            frames += 1
            window.scrollBy(0, 40)
            if (frames < 90) requestAnimationFrame(step)
            else {
              const sorted = [...gaps].sort((a, b) => a - b)
              resolve({
                frames: gaps.length,
                avg: Number((gaps.reduce((sum, value) => sum + value, 0) / gaps.length).toFixed(1)),
                p95: Number((sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(1)),
                max: Number(Math.max(...gaps).toFixed(1)),
                dropped: gaps.filter((gap) => gap > 33.4).length,
              })
            }
          }
          requestAnimationFrame(step)
        }),
    )

    // 点击延迟：点一个 tab（或第一张卡片），取 Event Timing 里的 pointerup 时长当 INP 代理
    const clickTarget = await page.$('.section-tab, .paper-card, .word-card, .btn-primary')
    let inp = 0
    if (clickTarget) {
      await page.evaluate(() => performance.clearResourceTimings())
      await clickTarget.click()
      await new Promise((resolve) => setTimeout(resolve, 600))
      inp = await page.evaluate(() => {
        const events = performance.getEntriesByType('event') ?? []
        const clicks = events.filter((entry) => /pointer|click/.test(entry.name))
        return Math.round(Math.max(0, ...clicks.map((entry) => entry.duration)))
      })
    }

    rows.push({ 视口: view.name, 页面: target.name, 就绪: readyMs, ...load, 滚动: scroll, 点击: inp })

    if (scroll.p95 > 40) problems.push(`${view.name} / ${target.name}：滚动 p95 帧间隔 ${scroll.p95}ms（>40）`)
    if (scroll.dropped > 12) problems.push(`${view.name} / ${target.name}：90 帧里掉帧 ${scroll.dropped} 次`)
    if (load.longTaskMs > 600) problems.push(`${view.name} / ${target.name}：加载期长任务合计 ${load.longTaskMs}ms（>600）`)
    if (inp > 300) problems.push(`${view.name} / ${target.name}：点击到渲染 ${inp}ms（>300）`)
    if (load.cls > 0.1)
      problems.push(
        `${view.name} / ${target.name}：CLS ${load.cls}（>0.1）—— 位移来源 ${load.shiftSources.join(' | ') || '未记录'}`,
      )

    await page.close()
  }
}

await browser.close()
// 清掉探针造的作答（没有 DELETE 路由，直接删库；dev 服务同时开着也没问题，WAL 允许）
const { default: Database } = await import('better-sqlite3')
const db = new Database('server/data/app.db')
for (const id of [full.attemptId, done.attemptId]) db.prepare('DELETE FROM attempts WHERE id = ?').run(id)
db.close()

const header = ['视口', '页面', '就绪', 'DCL', '节点', '长任务', '长任务ms', '最长', 'CLS', 'LCP', 'avg', 'p95', 'max', '掉帧', '点击']
console.log(header.join('\t'))
for (const row of rows) {
  console.log(
    [
      row.视口,
      row.页面,
      row.就绪,
      row.dcl,
      row.nodes,
      row.longTasks,
      row.longTaskMs,
      row.longestTask,
      row.cls,
      row.lcp,
      row.滚动.avg,
      row.滚动.p95,
      row.滚动.max,
      row.滚动.dropped,
      row.点击,
    ].join('\t'),
  )
}
console.log('')
if (problems.length === 0) console.log('流畅度：没有触发阈值的项')
else for (const problem of problems) console.log(' - ' + problem)
