// 两件容易被漏的事：`prefers-reduced-motion` 是否真的把动画关掉、
// 练习页七个 section 在 390 宽下有没有横向溢出。
// 跑法：`npm run audit:motion`
import { attachSession, guestAttempt, guestCookie, launch, WEB, writeReport, finish } from './audit-shared.mjs'

const cookie = await guestCookie()
const made = await guestAttempt(cookie)
const browser = await launch()
const problems = []

// 1) 减少动效：开始页应当直接可见、印章动画为 none
const rm = await browser.newPage()
await rm.setViewport({ width: 1440, height: 900 })
await rm.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
await rm.goto(WEB + '/welcome', { waitUntil: 'networkidle2' })
await new Promise((r) => setTimeout(r, 1200))
const motion = await rm.evaluate(() => {
  const board = document.querySelector('.landing-board')
  const line = document.querySelector('.landing-line')
  const seal = document.querySelector('.landing-seal')
  return {
    board: board ? getComputedStyle(board).opacity : 'n/a',
    h1: line ? getComputedStyle(line).clipPath : 'n/a',
    anim: seal ? getComputedStyle(seal).animationName : 'n/a',
  }
})
if (motion.board !== '1') problems.push(`reduced-motion 下开始页 opacity=${motion.board}`)
if (motion.h1 !== 'none') problems.push(`reduced-motion 下标题仍有 clip-path=${motion.h1}`)
if (motion.anim !== 'none') problems.push(`reduced-motion 下印章仍在动：${motion.anim}`)

// 2) 练习页各节的横向溢出（正文长词、选项、表格）
const page = await browser.newPage()
await page.setViewport({ width: 390, height: 844, isMobile: false })
await attachSession(page, cookie)
await page.goto(`${WEB}/practice/${made.attemptId}`, { waitUntil: 'networkidle2' })
await new Promise((r) => setTimeout(r, 1200))
const tabCount = await page.evaluate(() => document.querySelectorAll('.section-tab').length)
const perSection = []
for (let i = 0; i < tabCount; i++) {
  await page.evaluate((idx) => document.querySelectorAll('.section-tab')[idx].click(), i)
  await new Promise((r) => setTimeout(r, 600))
  const info = await page.evaluate(() => {
    const doc = document.documentElement
    const overflowing = [...document.querySelectorAll('.passage-body, .option-text, .cloze-sentence-en, .listen-unit, .study-card, .card')]
      .filter((el) => el.scrollWidth > el.clientWidth + 2)
      .map((el) => `${el.tagName}.${String(el.className).slice(0, 24)} ${el.scrollWidth}>${el.clientWidth}`)
    return { doc: doc.scrollWidth, vw: doc.clientWidth, overflowing: overflowing.slice(0, 5) }
  })
  perSection.push({ index: i, ...info })
  if (info.doc > info.vw + 1) problems.push(`第 ${i + 1} 节整页横向溢出 ${info.doc} > ${info.vw}`)
  if (info.overflowing.length) problems.push(`第 ${i + 1} 节元素溢出：${info.overflowing.join(' | ')}`)
}
await browser.close()

const file = writeReport('motion-audit.json', { motion, sections: perSection })
console.log('减少动效：' + JSON.stringify(motion))
console.log('练习各节：' + JSON.stringify(perSection))
console.log(`报告：${file}`)
for (const problem of problems) console.log(' - ' + problem)
finish(problems.length, problems.length ? `发现 ${problems.length} 处问题` : '动效与横向溢出都正常')
