// 全站体检：16 条路由 × 3 种视口，查横向溢出、控制台错误、失败请求、点按目标、
// 字号下限、图片 alt、无名控件、重复 id、标题跳级。
// 跑法：`npm run audit:frontend`（需要 npm run dev 起着）。
import { attachSession, guestAttempt, guestCookie, launch, WEB, writeReport, finish } from './audit-shared.mjs'

const cookie = await guestCookie()
const made = await guestAttempt(cookie)
const attemptId = made.attemptId

const ROUTES = [
  ['开始页', '/welcome'],
  ['今日', '/today'],
  ['真题列表', '/papers'],
  ['真题详情', `/papers/${process.env.AUDIT_PAPER || 'cet4-2020-12-set-01'}`],
  ['练习', `/practice/${attemptId}`],
  ['单词', '/words'],
  ['单词会话', '/words/session'],
  ['词书详情', '/words/books/cet4-core1500'],
  ['词典', '/dictionary'],
  ['生词本', '/notebook'],
  ['错题', '/mistakes'],
  ['错题练习', '/mistakes/drill'],
  ['统计', '/stats'],
  ['我的', '/me'],
  ['登录', '/login'],
  ['不存在', '/no-such-page'],
]

const VIEWPORTS = [
  ['desktop', 1440, 900],
  ['tablet', 834, 1112],
  ['phone', 390, 844],
]

const MIN_FONT = Number(process.env.AUDIT_MIN_FONT || 11)
const MIN_TAP = Number(process.env.AUDIT_MIN_TAP || 40)

const browser = await launch()
const report = []
for (const [label, width, height] of VIEWPORTS) {
  const page = await browser.newPage()
  await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: false })
  await attachSession(page, cookie)
  const consoleErrors = []
  const failed = []
  const http4xx = []
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 160))
  })
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + String(e).slice(0, 160)))
  page.on('requestfailed', (r) => {
    const reason = r.failure()?.errorText || ''
    // 预取请求在跳转时被取消（net::ERR_ABORTED）只出现在网络面板，不影响播放，当作噪音。
    if (reason.includes('ERR_ABORTED')) return
    failed.push(`${r.url().replace(WEB, '')} ${reason}`)
  })
  page.on('response', (r) => {
    const status = r.status()
    if (status >= 400 && !r.url().includes('favicon')) http4xx.push(`${status} ${r.url().replace(WEB, '')}`)
  })

  for (const [name, route] of ROUTES) {
    consoleErrors.length = 0
    failed.length = 0
    http4xx.length = 0
    await page.goto(WEB + route, { waitUntil: 'networkidle2', timeout: 30_000 }).catch((e) => consoleErrors.push('goto: ' + String(e).slice(0, 80)))
    await new Promise((r) => setTimeout(r, 900))
    const metrics = await page.evaluate((minTap) => {
      const vw = document.documentElement.clientWidth
      const all = [...document.querySelectorAll('body *')]
      const overflowX = all
        .filter((el) => {
          const rect = el.getBoundingClientRect()
          return rect.width > 0 && rect.right - vw > 2 && getComputedStyle(el).position !== 'fixed'
        })
        .slice(0, 5)
        .map((el) => `${el.tagName}.${String(el.className).slice(0, 28)}`)
      const smallTargets = [...document.querySelectorAll('a, button, input, select, textarea, [role=button]')]
        .filter((el) => {
          const rect = el.getBoundingClientRect()
          if (rect.width <= 0 || rect.height <= 0) return false
          const cs = getComputedStyle(el)
          if (cs.visibility === 'hidden' || cs.display === 'none') return false
          // 词典 A–Z 字母条有意保留 32×34（26 个字母要在 390 宽里排一行），不算问题。
          if (el.classList.contains('skip-link') || el.classList.contains('dict-letter')) return false
          return rect.height < minTap || rect.width < minTap
        })
        .map((el) => `${el.tagName}.${String(el.className).slice(0, 24)}`)
      const textEls = all.filter((el) => {
        if (!(el.textContent || '').trim() || el.children.length > 0) return false
        const rect = el.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0
      })
      const sizes = textEls.map((el) => parseFloat(getComputedStyle(el).fontSize)).filter((n) => Number.isFinite(n))
      const minSize = sizes.length ? Math.min(...sizes) : null
      const tinyText = textEls
        .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 11)
        .slice(0, 4)
        .map((el) => `${(el.textContent || '').trim().slice(0, 12)}@${getComputedStyle(el).fontSize}`)
      const imgNoAlt = [...document.querySelectorAll('img')].filter((i) => !i.hasAttribute('alt')).length
      const controlNoName = [...document.querySelectorAll('input, select, textarea')].filter((c) => {
        if (c.type === 'hidden' || c.hidden || c.hasAttribute('aria-hidden')) return false
        const id = c.id
        const hasLabel = id && document.querySelector(`label[for="${id}"]`)
        return !hasLabel && !c.getAttribute('aria-label') && !c.getAttribute('aria-labelledby') && !c.closest('label') && !c.placeholder
      }).length
      const dupIds = (() => {
        const seen = new Map()
        for (const el of document.querySelectorAll('[id]')) seen.set(el.id, (seen.get(el.id) || 0) + 1)
        return [...seen].filter(([, count]) => count > 1).map(([id]) => id).slice(0, 4)
      })()
      const headings = [...document.querySelectorAll('h1,h2,h3,h4')].map((el) => Number(el.tagName[1]))
      let jump = null
      for (let i = 1; i < headings.length; i++) {
        if (headings[i] - headings[i - 1] > 1) {
          jump = `${headings[i - 1]}→${headings[i]}`
          break
        }
      }
      return {
        vw,
        scrollW: document.documentElement.scrollWidth,
        docH: document.body.scrollHeight,
        overflowX,
        small: smallTargets.length,
        smallSample: smallTargets.slice(0, 4),
        minSize,
        tinyText,
        imgNoAlt,
        controlNoName,
        dupIds,
        jump,
        h1: document.querySelectorAll('h1').length,
      }
    }, MIN_TAP)
    report.push({
      vp: label,
      name,
      path: route,
      ...metrics,
      consoleErrors: [...new Set(consoleErrors)].slice(0, 3),
      failed: [...new Set(failed)].slice(0, 3),
      http4xx: [...new Set(http4xx)].slice(0, 3),
    })
  }
  await page.close()
}
await browser.close()

const file = writeReport('frontend-audit.json', report)
const bad = report.filter(
  (r) =>
    r.scrollW > r.vw + 1 ||
    r.consoleErrors.length ||
    r.failed.length ||
    r.http4xx.length ||
    (r.vp === 'phone' && r.minSize && r.minSize < MIN_FONT) ||
    r.controlNoName ||
    r.dupIds.length ||
    r.jump,
)
console.log(`报告：${file}`)
for (const r of bad) {
  console.log(`\n[${r.vp}] ${r.name} ${r.path}`)
  if (r.scrollW > r.vw + 1) console.log(`  横向溢出 ${r.scrollW} > ${r.vw}  例：${r.overflowX.join(' | ')}`)
  if (r.consoleErrors.length) console.log('  控制台：' + r.consoleErrors.join(' | '))
  if (r.failed.length) console.log('  请求失败：' + r.failed.join(' | '))
  if (r.http4xx.length) console.log('  HTTP：' + r.http4xx.join(' | '))
  if (r.controlNoName) console.log('  无名控件：' + r.controlNoName)
  if (r.dupIds.length) console.log('  重复 id：' + r.dupIds.join(','))
  if (r.jump) console.log('  标题跳级：' + r.jump)
  if (r.minSize && r.minSize < MIN_FONT) console.log(`  最小字号 ${r.minSize}px  例：${r.tinyText.join(' | ')}`)
}
finish(bad.length, `体检 ${report.length} 组，有问题 ${bad.length} 组`)
