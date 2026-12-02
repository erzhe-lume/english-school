// 手机点按目标体检：九个主要页面里小于 40px 的可点元素 + Tab 焦点是否可见。
// 跑法：`npm run audit:tap`
import { attachSession, guestCookie, launch, WEB, writeReport, finish } from './audit-shared.mjs'

const cookie = await guestCookie()
const PAGES = [
  ['开始页', '/welcome'],
  ['今日', '/today'],
  ['真题', '/papers'],
  ['单词', '/words'],
  ['词典', '/dictionary'],
  ['统计', '/stats'],
  ['我的', '/me'],
  ['错题', '/mistakes'],
  ['生词本', '/notebook'],
  ['登录', '/login'],
]

const MIN_TAP = Number(process.env.AUDIT_MIN_TAP || 40)
const browser = await launch()
const page = await browser.newPage()
await page.setViewport({ width: 390, height: 844, isMobile: false })
await attachSession(page, cookie)

const rows = []
for (const [name, route] of PAGES) {
  await page.goto(WEB + route, { waitUntil: 'networkidle2' })
  await new Promise((r) => setTimeout(r, 700))
  const res = await page.evaluate((minTap) => {
    const selector = 'a, button, select, input:not([type=hidden]), textarea, [role=button], [role=radio], [role=tab]'
    const small = []
    for (const el of document.querySelectorAll(selector)) {
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) continue
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || cs.display === 'none') continue
      // 跳转链接与词典 A–Z 字母条是有意的例外：前者是 80×40 的合规元素，后面 26 个字母要在 390 宽里排一行。
      if (el.classList.contains('skip-link') || el.classList.contains('dict-letter')) continue
      if (rect.height < minTap || rect.width < minTap) {
        small.push(`${el.tagName}.${String(el.className).slice(0, 22)}@${Math.round(rect.width)}x${Math.round(rect.height)}`)
      }
    }
    return { count: small.length, sample: small.slice(0, 6) }
  }, MIN_TAP)
  rows.push({ name, ...res })
}

// 键盘焦点可见性：Tab 前 10 个
await page.goto(WEB + '/papers', { waitUntil: 'networkidle2' })
const focus = []
for (let i = 0; i < 10; i++) {
  await page.keyboard.press('Tab')
  focus.push(
    await page.evaluate(() => {
      const el = document.activeElement
      if (!el || el === document.body) return null
      const cs = getComputedStyle(el)
      return { tag: el.tagName, cls: String(el.className).slice(0, 20), outline: `${cs.outlineStyle} ${cs.outlineWidth}`, shadow: cs.boxShadow.slice(0, 24) }
    }),
  )
}
await browser.close()

const file = writeReport('tap-audit.json', { rows, focus: focus.filter(Boolean) })
const bad = rows.filter((r) => r.count > 0)
for (const row of bad) console.log(`${row.name}：${row.count} 个  ${row.sample.join(' | ')}`)
const noFocus = focus.filter((item) => item && item.outline.startsWith('none'))
console.log(bad.length ? '' : PAGES.length + ' 页没有小于 ' + MIN_TAP + 'px 的目标')
console.log(`焦点样式：${JSON.stringify(focus.filter(Boolean).slice(0, 6))}`)
console.log(`报告：${file}`)
finish(bad.length + (noFocus.length ? 1 : 0), `点按目标：${bad.length} 页有问题`)
