// 对比度体检：日/夜两套主题 × 7 个代表页，按 WCAG 算文字与背景的对比度
// （正文 4.5:1，大字 ≥18.66px 或 ≥14px 加粗按 3:1）。
// 跑法：`npm run audit:contrast`
import { attachSession, guestAttempt, guestCookie, launch, WEB, writeReport, finish } from './audit-shared.mjs'

const cookie = await guestCookie()
const made = await guestAttempt(cookie)

const PAGES = [
  ['开始页', '/welcome'],
  ['今日', '/today'],
  ['真题', '/papers'],
  ['练习', `/practice/${made.attemptId}`],
  ['单词', '/words'],
  ['词典', '/dictionary'],
  ['统计', '/stats'],
  ['我的', '/me'],
]

const browser = await launch()
const out = []
for (const theme of ['day', 'night']) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1440, height: 900 })
  await attachSession(page, cookie)
  await page.evaluateOnNewDocument((t) => localStorage.setItem('es:theme', t), theme)
  for (const [name, route] of PAGES) {
    await page.goto(WEB + route, { waitUntil: 'networkidle2' })
    await new Promise((r) => setTimeout(r, 800))
    const bad = await page.evaluate(() => {
      const parse = (s) => {
        const m = s.match(/rgba?\(([^)]+)\)/)
        if (!m) return null
        const p = m[1].split(',').map(Number)
        return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }
      }
      const lum = ({ r, g, b }) => {
        const f = (c) => {
          c /= 255
          return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
      }
      const ratio = (a, b) => {
        const l1 = lum(a)
        const l2 = lum(b)
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
      }
      const bgOf = (el) => {
        let node = el
        while (node && node !== document.documentElement) {
          const bg = parse(getComputedStyle(node).backgroundColor)
          if (bg && bg.a > 0.85) return bg
          node = node.parentElement
        }
        const bodyBg = parse(getComputedStyle(document.body).backgroundColor)
        return bodyBg && bodyBg.a > 0.85 ? bodyBg : { r: 255, g: 255, b: 255, a: 1 }
      }
      const rows = []
      for (const el of document.querySelectorAll('body *')) {
        const text = (el.textContent || '').trim()
        if (!text || el.children.length) continue
        const rect = el.getBoundingClientRect()
        if (rect.width < 4 || rect.height < 4) continue
        const cs = getComputedStyle(el)
        if (cs.visibility === 'hidden' || cs.opacity === '0' || cs.display === 'none') continue
        const fg = parse(cs.color)
        if (!fg) continue
        const bg = bgOf(el)
        const cr = ratio(fg, bg)
        const size = parseFloat(cs.fontSize)
        const large = size >= 18.66 || (size >= 14 && Number(cs.fontWeight) >= 700)
        const need = large ? 3 : 4.5
        if (cr < need) {
          rows.push({
            t: text.slice(0, 16),
            cr: Math.round(cr * 100) / 100,
            size,
            cls: `${el.tagName}.${String(el.className).slice(0, 24)}`,
            fg: cs.color,
            bg: `rgb(${bg.r},${bg.g},${bg.b})`,
          })
        }
      }
      return rows.sort((a, b) => a.cr - b.cr).slice(0, 8)
    })
    if (bad.length) out.push({ theme, name, path: route, bad })
  }
  await page.close()
}
await browser.close()

const file = writeReport('contrast-audit.json', out)
console.log(out.length ? JSON.stringify(out, null, 1).slice(0, 6000) : '对比度没有不达标项')
console.log(`报告：${file}`)
finish(out.length, `对比度：${out.length} 处不达标`)
